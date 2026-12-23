/**
 * OMX HUD - CLI entry point
 *
 * Usage:
 *   omx hud              Show current HUD state
 *   omx hud --watch      Poll every 1s with terminal clear
 *   omx hud --json       Output raw state as JSON
 *   omx hud --preset=X   Use preset: minimal, focused, full
 *   omx hud --tmux       Open HUD in a tmux split pane (auto-detects orientation)
 *   omx hud --reconcile-tmux
 */

import { execFileSync } from 'child_process';
import { existsSync, readlinkSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { getBaseStateDir } from '../mcp/state-paths.js';
import { enableReadOnlyProcessObservationCache } from '../hooks/session.js';
import { readAllState, readHudConfig, readHudLayoutProjection } from './state.js';
import { getHudRenderMaxLines, renderHud } from './render.js';
import type { HudFlags, HudPreset, HudRenderContext, ResolvedHudConfig } from './types.js';
import {
  HUD_TMUX_HEIGHT_LINES,
  HUD_TMUX_ULTRAGOAL_HEIGHT_LINES,
  HUD_WATCH_REPAIR_TIMEOUT_MS,
} from './constants.js';
import { spawnReconcileWithTimeout } from './spawn-reconcile-with-timeout.js';
import { sleep } from '../utils/sleep.js';
import { runHudAuthorityTick } from './authority.js';
import { isHudWatchSessionAttached } from './session-attached.js';
import { closeOwnedHudPane, createHudOwnerAliveProbe } from './watch-owner.js';
import { resolveOmxCliEntryPath } from '../utils/paths.js';
import {
  killTmuxPane,
  boundHudHeight,
  listCurrentWindowPanes,
  findHudWatchPaneIds,
  OMX_TMUX_HUD_LEADER_PANE_ENV,
  readActiveTmuxPaneId,
  registerHudResizeHook,
  isHudOwnerCurrent,
  clearTmuxPaneHistory,
  clearTmuxPaneHistoryIfCurrent,
  isHudWatchPane,
  resizeTmuxPane,
  resizeTmuxPaneIfCurrent,
  readHudHookHealth,
  readHudLeaderOwnerIdentity,
  reapDeadHudPanes,
  type ReadHudHookHealthInput,
  type HudHookHealth,
} from './tmux.js';
import { OMX_TMUX_HUD_OWNER_ENV, assessOwnedHudLayout, expandHudSessionAliases, needsHudTopologyRecreate, reapStaleCurrentLeaderHudPanes, reconcileHudForPromptSubmit, resolveHudStateRootEnv } from './reconcile.js';
import { buildHudRuntimeEnv, parseCanonicalTmuxPaneId } from './tmux.js';

export const HUD_USAGE = [
  'Usage:',
  '  omx hud              Show current HUD state',
  '  omx hud --watch      Poll every 1s with terminal clear',
  '  omx hud --json       Output raw state as JSON',
  '  omx hud --preset=X   Use preset: minimal, focused, full',
  '  omx hud --tmux       Open HUD in a tmux split pane (auto-detects orientation)',
  '  omx hud --reconcile-tmux [--reconcile-timeout-ms=N]',
].join('\n');

function parseReconcileTimeoutMs(args: string[]): number | null | undefined {
  const timeoutArgs = args.filter((arg) => arg.startsWith('--reconcile-timeout-ms='));
  if (timeoutArgs.length === 0) return undefined;
  if (timeoutArgs.length !== 1) return null;

  const rawTimeout = timeoutArgs[0]!.slice('--reconcile-timeout-ms='.length);
  if (!/^[1-9]\d*$/.test(rawTimeout)) return null;
  const timeoutMs = Number(rawTimeout);
  return Number.isSafeInteger(timeoutMs) && timeoutMs <= 2_147_483_647 ? timeoutMs : null;
}

type SleepFn = (ms: number, signal?: AbortSignal) => Promise<void>;

export async function watchRenderLoop(
  render: () => Promise<void>,
  options: {
    intervalMs?: number;
    signal?: AbortSignal;
    onError?: (error: unknown) => void;
    sleepFn?: SleepFn;
  } = {},
): Promise<void> {
  const intervalMs = Math.max(0, options.intervalMs ?? 1000);
  const sleepFn = options.sleepFn ?? sleep;
  const signal = options.signal;

  while (!signal?.aborted) {
    const startedAt = Date.now();
    try {
      await render();
    } catch (error) {
      options.onError?.(error);
    }

    if (signal?.aborted) return;
    const elapsedMs = Date.now() - startedAt;
    await sleepFn(Math.max(0, intervalMs - elapsedMs), signal).catch(() => {});
  }
}

interface RunWatchModeDependencies {
  isTTY: boolean;
  env: NodeJS.ProcessEnv;
  resolveWatchCwdFn: (launchCwd: string) => string;
  readAllStateFn: (cwd: string, config?: ResolvedHudConfig) => Promise<HudRenderContext>;
  readHudConfigFn: (cwd: string) => Promise<ResolvedHudConfig>;
  renderHudFn: (ctx: HudRenderContext, preset: HudPreset, options?: { maxWidth?: number; maxLines?: number }) => string;
  runAuthorityTickFn: (options: { cwd: string }) => Promise<void>;
  resizeTmuxPaneFn: (paneId: string, heightLines: number) => boolean;
  listCurrentWindowPanesFn: (paneId?: string) => ReturnType<typeof listCurrentWindowPanes>;
  clearTmuxPaneHistoryFn: (paneId: string) => boolean;
  registerHudResizeHookFn: (hudPaneId: string, leaderPaneId: string | undefined, heightLines: number) => boolean;
  isHudOwnerCurrentFn: (leaderPaneId: string, ownerId: string) => boolean;
  readHudLayoutProjectionFn: typeof readHudLayoutProjection;
  readHudHookHealthFn: (input: ReadHudHookHealthInput) => HudHookHealth;
  readHudLeaderOwnerFn: (leaderPaneId: string, ownerId: string) => 'current' | 'mismatch' | 'unknown';
  reconcileTmuxHudFn: (cwd: string, leaderPanePid?: string) => Promise<void | boolean>;
  repairTimeoutMs: number;
  writeStdout: (text: string) => void;
  writeStderr: (text: string) => void;
  registerSigint: (handler: () => void) => void | (() => void);
  setIntervalFn: (handler: () => void, intervalMs: number) => ReturnType<typeof setInterval>;
  clearIntervalFn: (timer: ReturnType<typeof setInterval>) => void;
  isSessionAttachedFn: () => boolean;
  isOwnerAliveFn: (cwd: string, observedPanes?: ReturnType<typeof listCurrentWindowPanes>) => Promise<boolean>;
  closeOwnedPaneFn: () => void;
}

export interface ResolveHudWatchCwdDependencies {
  getCwd?: () => string;
  realpath?: (path: string) => string;
  readProcCwd?: () => string | null | undefined;
}

function safeCallString(fn: () => string | null | undefined): string | null {
  try {
    const value = fn();
    return typeof value === 'string' && value.trim() ? value.trim() : null;
  } catch {
    return null;
  }
}

function defaultProcCwd(): string | null {
  if (process.platform === 'win32') return null;
  return safeCallString(() => readlinkSync('/proc/self/cwd'));
}

function isDeletedCwdMarkerText(path: string | null): boolean {
  return Boolean(path && /(?:^|\s)\(deleted\)\s*$/.test(path.trim()));
}

/**
 * Resolve the cwd a long-running HUD watch should read on this frame.
 *
 * tmux launches HUD with both a real cwd and a shell PWD string. If that
 * directory is later renamed and the original pathname is reused by a fresh
 * OMX run, the old HUD process can keep reading the reused launch path and
 * display the new run's state. Compare the launch path to the process' live
 * cwd inode/path each tick; when they diverge, follow the live cwd instead of
 * the stale launch path.
 */
export function resolveHudWatchCwd(
  launchCwd: string,
  deps: ResolveHudWatchCwdDependencies = {},
): string {
  const getCwd = deps.getCwd ?? (() => process.cwd());
  const realpath = deps.realpath ?? ((path: string) => realpathSync.native(path));
  const readProcCwd = deps.readProcCwd ?? defaultProcCwd;

  const processCwd = safeCallString(getCwd);
  const launchPath = launchCwd.trim() || processCwd || launchCwd;
  const livePath = safeCallString(readProcCwd) || processCwd;
  if (!livePath) return launchPath;
  const liveMarkerMayBeProcDeleted = isDeletedCwdMarkerText(livePath) && !isDeletedCwdMarkerText(launchPath) && processCwd !== livePath;
  if (liveMarkerMayBeProcDeleted) {
    const processReal = processCwd ? safeCallString(() => realpath(processCwd)) : null;
    const markerReal = safeCallString(() => realpath(livePath));
    if (!processReal || !markerReal || processReal !== markerReal) return launchPath;
  }

  const launchReal = safeCallString(() => realpath(launchPath));
  const liveReal = safeCallString(() => realpath(livePath));
  if (launchReal && liveReal && launchReal !== liveReal) return livePath;
  if (!launchReal && liveReal) return livePath;
  if (launchReal && !liveReal && livePath !== launchPath) return livePath;
  return launchPath;
}

function reconcileRunningHudPaneHeight(
  desiredHeight: number,
  leaderPanePid: string | undefined,
  hudPanePid: string | undefined,
  cwd: string,
  dependencies: Pick<RunWatchModeDependencies, 'env' | 'resizeTmuxPaneFn' | 'registerHudResizeHookFn' | 'isHudOwnerCurrentFn'>,
  useInjectedMutationFns: boolean,
): boolean {
  if (!dependencies.env.TMUX || dependencies.env[OMX_TMUX_HUD_OWNER_ENV] !== '1') return false;
  const hudPaneId = dependencies.env.TMUX_PANE?.trim();
  if (!hudPaneId?.startsWith('%')) return false;
  const leaderPaneId = dependencies.env[OMX_TMUX_HUD_LEADER_PANE_ENV]?.trim() || undefined;
  if (!leaderPaneId) return false;
  if (!dependencies.env.OMX_SESSION_ID) {
    return false;
  }
  if (useInjectedMutationFns) {
    if (!dependencies.isHudOwnerCurrentFn(leaderPaneId, dependencies.env.OMX_SESSION_ID)) return false;
    if (!dependencies.resizeTmuxPaneFn(hudPaneId, desiredHeight)) return false;
    return dependencies.registerHudResizeHookFn(hudPaneId, leaderPaneId, desiredHeight);
  }
  if (!leaderPanePid || !hudPanePid) return false;
  const authority = { leaderPaneId, leaderPanePid, ownerId: dependencies.env.OMX_SESSION_ID };
  if (!resizeTmuxPaneIfCurrent(hudPaneId, hudPanePid, desiredHeight, authority)) return false;
  return registerHudResizeHook(hudPaneId, leaderPaneId, desiredHeight, {
    cwd,
    env: { ...dependencies.env, OMX_HUD_WATCH_REPAIR: '1', OMX_HUD_WATCH_LEADER_PID: leaderPanePid },
  });
}

/**
 * Backward-compatible watch mode runner used by tests.
 */
export async function runWatchMode(
  cwd: string,
  flags: HudFlags,
  deps: Partial<RunWatchModeDependencies> = {},
): Promise<void> {
  if (!flags.watch) return;

  // Enable read-only process observation cache for HUD watch process.
  enableReadOnlyProcessObservationCache();

  const repairController = new AbortController();
  const dependencies: RunWatchModeDependencies = {
    isTTY: deps.isTTY ?? Boolean(process.stdout.isTTY),
    env: deps.env ?? process.env,
    resolveWatchCwdFn: deps.resolveWatchCwdFn ?? ((launchCwd) => resolveHudWatchCwd(launchCwd)),
    readAllStateFn: deps.readAllStateFn ?? readAllState,
    readHudConfigFn: deps.readHudConfigFn ?? readHudConfig,
    renderHudFn: deps.renderHudFn ?? renderHud,
    runAuthorityTickFn: deps.runAuthorityTickFn ?? (async ({ cwd: authorityCwd }) => {
      await runHudAuthorityTick({ cwd: authorityCwd });
    }),
    resizeTmuxPaneFn: deps.resizeTmuxPaneFn ?? resizeTmuxPane,
    listCurrentWindowPanesFn: deps.listCurrentWindowPanesFn
      ?? (paneId => listCurrentWindowPanes(undefined, paneId, { includeSessionAttached: true })),
    clearTmuxPaneHistoryFn: deps.clearTmuxPaneHistoryFn ?? clearTmuxPaneHistory,
    registerHudResizeHookFn: deps.registerHudResizeHookFn ?? registerHudResizeHook,
    isHudOwnerCurrentFn: deps.isHudOwnerCurrentFn
      ?? (deps.registerHudResizeHookFn ? () => true : isHudOwnerCurrent),
    readHudLayoutProjectionFn: deps.readHudLayoutProjectionFn ?? readHudLayoutProjection,
    readHudHookHealthFn: deps.readHudHookHealthFn ?? readHudHookHealth,
    readHudLeaderOwnerFn: deps.readHudLeaderOwnerFn ?? readHudLeaderOwnerIdentity,
    repairTimeoutMs: deps.repairTimeoutMs ?? HUD_WATCH_REPAIR_TIMEOUT_MS,
    reconcileTmuxHudFn: deps.reconcileTmuxHudFn ?? (async (reconcileCwd, leaderPanePid) => {
      const leaderPaneId = dependencies.env[OMX_TMUX_HUD_LEADER_PANE_ENV]?.trim();
      if (!leaderPaneId?.startsWith('%') || !leaderPanePid) return false;
      const omxEntry = resolveOmxCliEntryPath({
        cwd: reconcileCwd,
        env: {
          ...dependencies.env,
          TMUX_PANE: leaderPaneId,
        },
      });
      if (!omxEntry) return false;
      // Spawn the reconcile process with timeout and process tree kill handling.
      // The helper uses an unreferenced timer to avoid keeping the watcher alive,
      // and kills the process group on POSIX / process tree on Windows.
      return spawnReconcileWithTimeout({
        omxBinary: omxEntry,
        cwd: reconcileCwd,
        env: dependencies.env,
        timeoutMs: dependencies.repairTimeoutMs,
        signal: repairController.signal,
        leaderPaneId,
        leaderPanePid,
      });
    }),
    writeStdout: deps.writeStdout ?? ((text: string) => process.stdout.write(text)),
    writeStderr: deps.writeStderr ?? ((text: string) => process.stderr.write(text)),
    registerSigint: deps.registerSigint ?? ((handler: () => void) => {
      process.on('SIGINT', handler);
      return () => process.off('SIGINT', handler);
    }),
    setIntervalFn: deps.setIntervalFn ?? ((handler: () => void, intervalMs: number) => setInterval(handler, intervalMs)),
    clearIntervalFn: deps.clearIntervalFn ?? ((timer: ReturnType<typeof setInterval>) => clearInterval(timer)),
    isSessionAttachedFn: deps.isSessionAttachedFn ?? (() => isHudWatchSessionAttached({ env: dependencies.env })),
    isOwnerAliveFn: deps.isOwnerAliveFn ?? createHudOwnerAliveProbe(deps.env ?? process.env),
    closeOwnedPaneFn: deps.closeOwnedPaneFn ?? (() => closeOwnedHudPane(dependencies.env)),
  };
  dependencies.env = { ...dependencies.env };
  const paneOwnerSessionId = dependencies.env.OMX_SESSION_ID?.trim();
  const useInjectedMutationFns = Boolean(deps.resizeTmuxPaneFn || deps.registerHudResizeHookFn);

  if (!dependencies.isTTY && !dependencies.env.CI) {
    dependencies.writeStderr('HUD watch mode requires a TTY\n');
    process.exitCode = 1;
    return;
  }

  dependencies.writeStdout('\x1b[?25l');

  let firstRender = true;
  let inFlight = false;
  let queued = false;
  let stopped = false;
  let timer: ReturnType<typeof setInterval> | undefined;
  let lastDesiredHeight: number | undefined;
  let lastPublishedLine: string | undefined;
  const invalidateLine = () => { lastPublishedLine = undefined; };
  let resolveDone: () => void = () => {};
  const done = new Promise<void>((resolve) => {
    resolveDone = resolve;
  });

  let unregisterSigint: void | (() => void);
  let repairInFlight = false;
  let repairDirty = false;
  let lastRepairFingerprint = '';
  let retryAt = 0;
  let retryIndex = 0;
  let nextAuthorityAt = 0;
  let lastHealthyPaneFingerprint = '';
  let lastHealthyProbeTime = 0;
  let cachedLeaderOwner: 'current' | 'mismatch' | 'unknown' | undefined;
  let cachedLeaderOwnerProbe: {
    fingerprint: string;
    owner: 'current' | 'mismatch' | 'unknown';
    checkedAt: number;
  } | undefined;
  let cachedHookHealth: HudHookHealth | undefined;
  let aliasOwnerResolutionAttempted = false;
  type LeaderOwnerProbe = { status: 'current' | 'mismatch' | 'unknown'; ownerId: string | undefined };
  const probeLeaderOwner = (
    leaderPaneId: string | undefined,
    expectedOwnerId: string | undefined,
    frameCwd: string,
  ): LeaderOwnerProbe | Promise<LeaderOwnerProbe> => {
    if (!leaderPaneId) {
      return {
        status: dependencies.readHudLeaderOwnerFn('', expectedOwnerId ?? ''),
        ownerId: expectedOwnerId,
      };
    }
    const primary = dependencies.readHudLeaderOwnerFn(leaderPaneId, expectedOwnerId ?? '');
    if (primary !== 'mismatch' || aliasOwnerResolutionAttempted || !expectedOwnerId) {
      return { status: primary, ownerId: expectedOwnerId };
    }
    let sessionBindingPath = '';
    try {
      sessionBindingPath = join(
        getBaseStateDir(frameCwd, resolveHudStateRootEnv(frameCwd, dependencies.env)),
        'session.json',
      );
    } catch {
      return { status: primary, ownerId: expectedOwnerId };
    }
    if (!existsSync(sessionBindingPath)) {
      return { status: primary, ownerId: expectedOwnerId };
    }
    aliasOwnerResolutionAttempted = true;
    return (async (): Promise<LeaderOwnerProbe> => {
      const aliases = await expandHudSessionAliases(frameCwd, dependencies.env, new Set([expectedOwnerId]))
        .catch(() => []);
      for (const alias of aliases) {
        const status = dependencies.readHudLeaderOwnerFn(leaderPaneId, alias);
        if (status === 'current') {
          dependencies.env.OMX_SESSION_ID = alias;
          return { status, ownerId: alias };
        }
      }
      return { status: primary, ownerId: expectedOwnerId };
    })();
  };
  const authorityIntervalMs = 5000;
  const retryDelaysMs = [1000, 2000, 4000, 8000, 16000, 30000];
  const scheduleRetry = () => {
    retryAt = Date.now() + retryDelaysMs[Math.min(retryIndex, retryDelaysMs.length - 1)]!;
    retryIndex += 1;
  };
  const stop = () => {
    if (stopped) return;
    stopped = true;
    // Detached repairs don't receive terminal signals, and their unreferenced
    // timeout disappears when the watcher exits, including on owner loss.
    repairController.abort();
    if (timer) dependencies.clearIntervalFn(timer);
    process.stdout.off('resize', invalidateLine);
    unregisterSigint?.();
    unregisterSigint = undefined;
    dependencies.writeStdout('\x1b[?25h\x1b[2J\x1b[H');
    resolveDone();
  };

  const renderTick = async () => {
    if (stopped) return;
    if (inFlight) {
      queued = true;
      return;
    }
    inFlight = true;
    let renderedThisTick: 'rendered' | 'suppressed' | 'stopped' = 'suppressed';
    try {
      const frameCwd = dependencies.resolveWatchCwdFn(cwd);
      // Use the same exact identity as the liveness probe; trimming a malformed
      // target would allow repairs even though that probe cannot track it.
      const leaderPaneId = parseCanonicalTmuxPaneId(dependencies.env[OMX_TMUX_HUD_LEADER_PANE_ENV]) ?? undefined;
      const ownerId = paneOwnerSessionId;
      let leaderOwnerId = dependencies.env.OMX_SESSION_ID?.trim();
      const hudPaneId = parseCanonicalTmuxPaneId(dependencies.env.TMUX_PANE) ?? undefined;
      const markedOwned = Boolean(dependencies.env.TMUX && dependencies.env[OMX_TMUX_HUD_OWNER_ENV] === '1');
      const ownedWatcher = markedOwned && Boolean(leaderPaneId && leaderPaneId !== hudPaneId);
      const ownedHudPane = ownedWatcher && Boolean(hudPaneId);
      // The default pane snapshot already includes session attachment, so the
      // owned watch path avoids a separate `tmux display-message` probe per
      // tick. An injected attachment probe or a snapshot without the field
      // still uses the explicit probe.
      const panes = ownedHudPane && leaderPaneId
        ? dependencies.listCurrentWindowPanesFn(leaderPaneId) : [];
      // Pass the owned pane snapshot to the default owner-liveness probe so it
      // can reuse observed live panes instead of running `list-panes -a`.
      // SIGINT can stop the watcher while a frame read is pending.
      const ownerAlive = await dependencies.isOwnerAliveFn(frameCwd, panes);
      if (stopped) return;
      if (!ownerAlive) {
        renderedThisTick = 'stopped';
        stop();
        dependencies.closeOwnedPaneFn();
        return;
      }
      const authorityDueAtStart = Date.now() >= nextAuthorityAt;
      let ownerProbedThisTick = false;
      let exactOwner: 'current' | 'mismatch' | 'unknown' = 'current';
      if (ownedWatcher) {
        if (
          cachedLeaderOwnerProbe
          && cachedLeaderOwnerProbe.owner === 'current'
          && (Date.now() - cachedLeaderOwnerProbe.checkedAt < authorityIntervalMs || authorityDueAtStart)
        ) {
          // On an authority tick the post-frame liveness recheck refreshes
          // ownership after the state/layout reads; do not probe twice here.
          // Do not cache unknown ownership: a recovered owner must be able to
          // restore the HUD on the next tick.
          exactOwner = cachedLeaderOwnerProbe.owner;
        } else {
          const probed = probeLeaderOwner(leaderPaneId, leaderOwnerId, frameCwd);
          const probe = probed instanceof Promise ? await probed : probed;
          exactOwner = probe.status;
          leaderOwnerId = probe.ownerId;
          ownerProbedThisTick = true;
        }
      }
      if (exactOwner === 'mismatch') {
        renderedThisTick = 'stopped';
        stop();
        dependencies.closeOwnedPaneFn();
        return;
      }
      const observedAttached = ownedHudPane
        ? panes.find(pane => pane.paneId === hudPaneId)?.sessionAttached
        : undefined;
      // A detached session has no client to receive stdout, so skip the
      // render-only work (state reads with git subprocess spawns, tmux height
      // reconciliation, stdout writes) while still running the authority
      // tick below. Fail-open: an unknown attachment answer renders.
      // (closes #3577)
      let attached = true;
      if (!deps.isSessionAttachedFn && typeof observedAttached === 'boolean') {
        attached = observedAttached;
      } else {
        try {
          attached = dependencies.isSessionAttachedFn();
        } catch {
          // Fail-open: an unknown attachment answer renders.
          attached = true;
        }
      }
      if (!attached) invalidateLine();
      let desiredHeight: number;
      let ctx: HudRenderContext | undefined;
      let preset: HudPreset | undefined;
      if (firstRender || attached) {
        const config = await dependencies.readHudConfigFn(frameCwd);
        if (stopped) return;
        ctx = await dependencies.readAllStateFn(frameCwd, config);
        if (stopped) return;
        preset = flags.preset ?? config.preset;
        desiredHeight = getHudRenderMaxLines(ctx);
      } else if (ownedHudPane) {
        const layout = await dependencies.readHudLayoutProjectionFn(frameCwd);
        if (stopped) return;
        desiredHeight = (layout.ultragoalActive ? HUD_TMUX_ULTRAGOAL_HEIGHT_LINES : HUD_TMUX_HEIGHT_LINES)
          + layout.teamWorkerCount + (layout.nativeAgentCount ?? 0);
      } else {
        desiredHeight = HUD_TMUX_HEIGHT_LINES;
      }
      const maxLines = ownedHudPane
        ? boundHudHeight(desiredHeight, panes, leaderPaneId, hudPaneId)
        : Math.min(desiredHeight, process.stdout.rows || desiredHeight);
      const assessment = ownedHudPane
        ? assessOwnedHudLayout(panes, leaderPaneId ?? '', hudPaneId ?? '', ownerId ?? '', maxLines)
        : null;
      const leaderPane = panes.find(pane => pane.paneId === leaderPaneId);
      const currentHudPane = panes.find(pane => pane.paneId === hudPaneId);

      // Optimize per-tick spawns: skip redundant tmux probes when layout and hook health are stable.
      // Compute pane fingerprint to detect layout changes without expensive tmux execs.
      const currentPaneFingerprint = panes.length > 0
        ? JSON.stringify(panes.map(pane => [pane.paneId, pane.panePid, pane.paneLeft, pane.paneTop, pane.paneWidth, pane.paneHeight]))
        : '';
      const now = Date.now();
      if (
        ownedWatcher
        && !ownerProbedThisTick
        && currentPaneFingerprint
        && cachedLeaderOwnerProbe?.fingerprint !== currentPaneFingerprint
      ) {
        const probed = probeLeaderOwner(leaderPaneId, leaderOwnerId, frameCwd);
        const probe = probed instanceof Promise ? await probed : probed;
        exactOwner = probe.status;
        leaderOwnerId = probe.ownerId;
        ownerProbedThisTick = true;
        if (exactOwner === 'mismatch') {
          renderedThisTick = 'stopped';
          stop();
          dependencies.closeOwnedPaneFn();
          return;
        }
      }
      if (ownedWatcher && ownerProbedThisTick && currentPaneFingerprint) {
        cachedLeaderOwnerProbe = {
          fingerprint: currentPaneFingerprint,
          owner: exactOwner,
          checkedAt: now,
        };
      }
      const canSkipHealthProbes = ownedHudPane
        && currentPaneFingerprint === lastHealthyPaneFingerprint
        && now - lastHealthyProbeTime < authorityIntervalMs
        && cachedLeaderOwner !== undefined
        && cachedHookHealth !== undefined;

      const hookHealth = assessment && (assessment.status === 'healthy' || assessment.reason === 'height_mismatch')
        && leaderPane?.panePid && currentHudPane?.panePid
        && leaderPane.sessionId && leaderPane.windowId
        ? canSkipHealthProbes ? cachedHookHealth
        : dependencies.readHudHookHealthFn({
          leaderPaneId: leaderPane.paneId,
          leaderPanePid: leaderPane.panePid,
          hudPaneId: currentHudPane.paneId,
          hudPanePid: currentHudPane.panePid,
          sessionId: leaderPane.sessionId,
          windowId: leaderPane.windowId,
          heightLines: currentHudPane.paneHeight ?? maxLines,
          cwd: frameCwd,
          env: dependencies.env,
        })
        : assessment ? 'unknown' : null;
      // State/layout reads can outlive a handoff even when geometry is healthy.
      // Recheck before authority work or repairs, but never promote an unknown
      // initial identity to mutation authority within the same frame.
      const authorityDue = Date.now() >= nextAuthorityAt;
      if (ownedWatcher && hookHealth !== 'owner_mismatch' && (authorityDue || repairInFlight
        || assessment?.status === 'repair_needed' || hookHealth === 'repair_needed')) {
        // A dead session can still have a matching tmux owner option. Reuse this
        // tick's validated pane snapshot for the tmux half of the check; the
        // probe still re-reads session owner state.
        const stillAlive = await dependencies.isOwnerAliveFn(frameCwd, panes);
        if (stopped) return;
        let frameOwner: 'current' | 'mismatch' | 'unknown' = 'mismatch';
        if (stillAlive) {
          const probed = probeLeaderOwner(leaderPaneId, leaderOwnerId, frameCwd);
          const probe = probed instanceof Promise ? await probed : probed;
          frameOwner = probe.status;
          leaderOwnerId = probe.ownerId;
        }
        if (stopped) return;
        if (frameOwner !== 'current') exactOwner = frameOwner;
        if (currentPaneFingerprint) {
          cachedLeaderOwnerProbe = {
            fingerprint: currentPaneFingerprint,
            owner: frameOwner,
            checkedAt: Date.now(),
          };
        }
      }
      if (hookHealth === 'owner_mismatch' || exactOwner === 'mismatch') {
        renderedThisTick = 'stopped';
        stop();
        dependencies.closeOwnedPaneFn();
        return;
      }
      if (exactOwner === 'current' && ownedHudPane && !currentHudPane && leaderPane && leaderPaneId && ownerId && hudPaneId) {
        const ownWindowPane = dependencies.listCurrentWindowPanesFn(hudPaneId)
          .find(pane => pane.paneId === hudPaneId);
        const displacedToOtherWindow = ownWindowPane?.sessionId && ownWindowPane.windowId
          && leaderPane.sessionId && leaderPane.windowId
          && (ownWindowPane.sessionId !== leaderPane.sessionId || ownWindowPane.windowId !== leaderPane.windowId);
        const replacements = findHudWatchPaneIds(panes, leaderPaneId, { sessionId: ownerId, leaderPaneId })
          .filter(paneId => paneId !== hudPaneId);
        if (displacedToOtherWindow && replacements.length === 1) {
          const replacement = panes.find(pane => pane.paneId === replacements[0]);
          const replacementAssessment = assessOwnedHudLayout(panes, leaderPaneId, replacements[0]!, ownerId, maxLines);
          if (replacement && replacementAssessment.status === 'healthy'
            && leaderPane.panePid && leaderPane.sessionId && leaderPane.windowId && replacement.panePid) {
            const replacementHealth = dependencies.readHudHookHealthFn({
              leaderPaneId, leaderPanePid: leaderPane.panePid,
              hudPaneId: replacement.paneId, hudPanePid: replacement.panePid,
              sessionId: leaderPane.sessionId, windowId: leaderPane.windowId,
              heightLines: maxLines, cwd: frameCwd, env: dependencies.env,
            });
            if (replacementHealth === 'healthy' || replacementHealth === 'owner_mismatch') {
              renderedThisTick = 'stopped';
              stop();
              dependencies.closeOwnedPaneFn();
              return;
            }
          }
        }
      }
      let needsRepair = assessment?.status === 'repair_needed' && assessment.reason !== 'height_mismatch';
      if (assessment?.reason === 'height_mismatch' && hookHealth === 'repair_needed') needsRepair = true;
      if (assessment?.status === 'healthy' && hookHealth === 'repair_needed') needsRepair = true;
      if (assessment?.status === 'healthy' && hookHealth === 'healthy') {
        lastRepairFingerprint = '';
        retryAt = 0;
        retryIndex = 0;
        // Cache pane state and probe results for redundant-probe skipping on next tick.
        lastHealthyPaneFingerprint = currentPaneFingerprint;
        if (!canSkipHealthProbes) lastHealthyProbeTime = now;
        cachedLeaderOwner = exactOwner;
        cachedHookHealth = hookHealth;
      } else if (assessment?.status !== 'healthy' || (hookHealth !== null && hookHealth !== 'healthy')) {
        // Clear cache when layout or hook health is not healthy.
        lastHealthyPaneFingerprint = '';
        cachedLeaderOwner = undefined;
        cachedHookHealth = undefined;
      }
      // A failed direct resize escalates to repair. Don't retry that same
      // mutation while its fallback is running or backing off.
      const fingerprint = needsRepair || assessment?.reason === 'height_mismatch'
        ? JSON.stringify([assessment?.reason, maxLines, currentPaneFingerprint, hookHealth])
        : '';
      const resizeDue = exactOwner === 'current' && assessment?.reason === 'height_mismatch'
        && hookHealth === 'healthy' && !repairInFlight
        && (fingerprint !== lastRepairFingerprint || now >= retryAt);
      if (resizeDue && !ctx
        && !reconcileRunningHudPaneHeight(maxLines, leaderPane?.panePid, currentHudPane?.panePid,
          frameCwd, dependencies, useInjectedMutationFns)) {
        needsRepair = true;
      }
      if (ctx && preset) {
        const line = dependencies.renderHudFn(ctx, preset, {
          maxWidth: process.stdout.columns ?? undefined,
          maxLines,
        });
        // A persistent mismatch alone is not a transition. Don't blank the
        // screen every tick while ownership or hook health is uncertain.
        const changingHeight = maxLines !== lastDesiredHeight || resizeDue;
        const clearFrame = ownedHudPane && changingHeight
          ? '\x1b[3J\x1b[2J\x1b[H'
          : '\x1b[2J\x1b[H';
        // Skip only redundant terminal writes, never layout or authority checks.
        // Suppressing duplicate stdout writes doesn't require leader mutation authority.
        const reusable = markedOwned && hudPaneId && attached && process.stdout.isTTY;
        if (changingHeight) {
          // Clear before a pane resize so tmux cannot reflow stale HUD rows
          // into visible output or scrollback while changing the pane height.
          dependencies.writeStdout(clearFrame);
          if (resizeDue) {
            if (reconcileRunningHudPaneHeight(maxLines, leaderPane?.panePid, currentHudPane?.panePid,
              frameCwd, dependencies, useInjectedMutationFns)) {
              if (hudPaneId) {
                if (useInjectedMutationFns) dependencies.clearTmuxPaneHistoryFn(hudPaneId);
                else if (leaderPane?.panePid && currentHudPane?.panePid && ownerId && leaderPaneId) {
                  clearTmuxPaneHistoryIfCurrent(hudPaneId, currentHudPane.panePid,
                    { leaderPaneId, leaderPanePid: leaderPane.panePid, ownerId: leaderOwnerId ?? '' });
                }
              }
            } else {
              needsRepair = true;
            }
          }
          lastDesiredHeight = maxLines;
          dependencies.writeStdout(`\x1b[H${line}\x1b[K\x1b[J`);
        } else if (!reusable || line !== lastPublishedLine) {
          // Overwrite a single status line before erasing its stale tail. Multiline
          // frames still need a pre-clear for rows that shrink before a newline.
          const prefix = line.includes('\n') ? clearFrame : '\x1b[H';
          dependencies.writeStdout(`${prefix}${line}\x1b[K\x1b[J`);
        }
        lastPublishedLine = reusable ? line : undefined;
        firstRender = false;
        renderedThisTick = 'rendered';
      }
      // A successful command doesn't guarantee the height stuck (e.g. a
      // layout hook can undo it). Only a healthy observation resets backoff.
      if (resizeDue && !needsRepair) {
        if (fingerprint !== lastRepairFingerprint) retryIndex = 0;
        lastRepairFingerprint = fingerprint;
        scheduleRetry();
      } else if (ownedHudPane && exactOwner === 'current' && needsRepair) {
        if (fingerprint !== lastRepairFingerprint) {
          retryAt = 0;
          retryIndex = 0;
        }
        if (repairInFlight) {
          repairDirty = true;
        } else if (Date.now() >= retryAt) {
          repairInFlight = true;
          lastRepairFingerprint = fingerprint;
          void dependencies.reconcileTmuxHudFn(frameCwd, leaderPane?.panePid).then(scheduleRetry, scheduleRetry).finally(() => {
            repairInFlight = false;
            if (!stopped && repairDirty) {
              repairDirty = false;
              void renderTick();
            }
          });
        }
      }
      if (authorityDue) {
        nextAuthorityAt = Date.now() + authorityIntervalMs;
        try {
          await dependencies.runAuthorityTickFn({ cwd: frameCwd });
        } catch (authorityError) {
          if (stopped) return;
          const message = authorityError instanceof Error ? authorityError.message : String(authorityError);
          dependencies.writeStderr(`HUD watch authority tick failed: ${message}\n`);
          invalidateLine(); // stderr can scroll the HUD off the shared terminal.
        }
      }
    } catch (error) {
      if (stopped) return;
      const message = error instanceof Error ? error.message : String(error);
      dependencies.writeStderr(`HUD watch render failed: ${message}\n`);
      process.exitCode = 1;
      renderedThisTick = 'stopped';
      stop();
    } finally {
      if (renderedThisTick !== 'stopped') inFlight = false;
    }

    if (renderedThisTick === 'stopped') return;
    if (queued) {
      queued = false;
      await renderTick();
    }
  };

  unregisterSigint = dependencies.registerSigint(stop);
  process.stdout.on('resize', invalidateLine);
  timer = dependencies.setIntervalFn(() => {
    void renderTick();
  }, 1000);

  // Like interval ticks, a pending first frame must not block SIGINT shutdown.
  void renderTick();
  await done;
}

function parseHudPreset(value: string | undefined): HudPreset | undefined {
  if (value === 'minimal' || value === 'focused' || value === 'full') {
    return value;
  }
  return undefined;
}

function parseFlags(args: string[]): HudFlags {
  const flags: HudFlags = { watch: false, json: false, tmux: false };

  for (const arg of args) {
    if (arg === '--watch' || arg === '-w') {
      flags.watch = true;
    } else if (arg === '--json') {
      flags.json = true;
    } else if (arg === '--tmux') {
      flags.tmux = true;
    } else if (arg.startsWith('--preset=')) {
      const preset = parseHudPreset(arg.slice('--preset='.length));
      if (preset) {
        flags.preset = preset;
      }
    }
  }

  return flags;
}

async function renderOnce(cwd: string, flags: HudFlags): Promise<void> {
  const config = await readHudConfig(cwd);
  const ctx = await readAllState(cwd, config);

  const preset = flags.preset ?? config.preset;

  if (flags.json) {
    console.log(JSON.stringify(ctx, null, 2));
    return;
  }

  console.log(renderHud(ctx, preset, {
    maxWidth: process.stdout.columns ?? undefined,
    maxLines: getHudRenderMaxLines(ctx),
  }));
}

export async function hudCommand(
  args: string[],
  deps: {
    cwd?: string;
    env?: NodeJS.ProcessEnv;
    omxEntryPath?: string;
    reconcileHudForPromptSubmit?: typeof reconcileHudForPromptSubmit;
    spawnReconcileWithTimeoutFn?: typeof spawnReconcileWithTimeout;
  } = {},
): Promise<void> {
  if (args[0] === '--help' || args[0] === '-h') {
    console.log(HUD_USAGE);
    return;
  }

  const flags = parseFlags(args);
  const cwd = deps.cwd ?? process.cwd();

  if (args.includes('--reconcile-tmux')) {
    const timeoutMs = parseReconcileTimeoutMs(args);
    if (timeoutMs !== undefined) {
      if (timeoutMs === null) {
        process.exitCode = 1;
        return;
      }

      const env = deps.env ?? process.env;
      const omxEntryPath = deps.omxEntryPath ?? resolveOmxCliEntryPath({ cwd, env });
      if (!omxEntryPath) {
        process.exitCode = 1;
        return;
      }

      const completed = await (deps.spawnReconcileWithTimeoutFn ?? spawnReconcileWithTimeout)({
        omxBinary: omxEntryPath,
        cwd,
        env,
        timeoutMs,
        leaderPaneId: env.TMUX_PANE,
        leaderPanePid: env.OMX_HUD_WATCH_LEADER_PID,
        keepAlive: true,
      });
      if (!completed) process.exitCode = 1;
      return;
    }

    const result = await (deps.reconcileHudForPromptSubmit ?? reconcileHudForPromptSubmit)(cwd);
    if (result.status === 'failed') {
      process.exitCode = 1;
    }
    return;
  }

  if (flags.tmux) {
    await launchTmuxPane(cwd, flags);
    return;
  }

  if (!flags.watch) {
    await renderOnce(cwd, flags);
    return;
  }

  await runWatchMode(cwd, flags);
}

/** Shell-escape a string using single-quote wrapping (POSIX-safe). */
export function shellEscape(s: string): string {
  return "'" + s.replace(/'/g, "'\\''") + "'";
}

/**
 * Build the argument array for `execFileSync('tmux', args)`.
 *
 * By returning an argv array instead of a shell command string, `cwd` is
 * passed as a literal argument to tmux (no shell expansion).  `omxBin` is
 * shell-escaped inside the command string that tmux will execute in a shell.
 */
export function buildTmuxSplitArgs(
  cwd: string,
  omxBin: string,
  preset?: string,
  sessionId?: string,
  omxRoot?: string,
  leaderPaneId?: string,
  heightLines?: number,
  rootEnv?: Parameters<typeof buildHudRuntimeEnv>[0],
): string[] {
  // Defense-in-depth: keep preset constrained even if this helper is reused.
  const safePreset = parseHudPreset(preset);
  const presetArg = safePreset ? ` --preset=${safePreset}` : '';
  const envAssignments = Object.entries(buildHudRuntimeEnv({
    sessionId,
    leaderPaneId,
    omxRoot,
    ...(rootEnv ?? {}),
  }).env).map(([key, value]) => `${key}=${key === OMX_TMUX_HUD_OWNER_ENV ? value : shellEscape(value)}`);
  const envPrefix = envAssignments.length > 0 ? `env ${envAssignments.join(' ')} ` : '';
  const cmd = `exec ${envPrefix}${shellEscape(process.execPath)} ${shellEscape(omxBin)} hud --watch${presetArg}`;
  const height = Number.isFinite(heightLines) && (heightLines ?? 0) > 0
    ? Math.floor(heightLines ?? HUD_TMUX_HEIGHT_LINES)
    : HUD_TMUX_HEIGHT_LINES;
  return [
    'split-window',
    '-v',
    '-l',
    String(height),
    ...(leaderPaneId ? ['-t', leaderPaneId] : []),
    '-d',
    '-c',
    cwd,
    cmd,
  ];
}

async function launchTmuxPane(cwd: string, flags: HudFlags): Promise<void> {
  // Check if we're inside tmux
  if (!process.env.TMUX) {
    console.error('Not inside a tmux session. Start tmux first, then run: omx hud --tmux');
    process.exit(1);
  }

  const omxBin = resolveOmxCliEntryPath();
  if (!omxBin) {
    console.error('Failed to resolve OMX launcher path for tmux HUD startup.');
    process.exit(1);
  }
  const envPaneId = process.env.TMUX_PANE?.trim();
  const currentPaneId = envPaneId || readActiveTmuxPaneId() || undefined;
  const leaderPaneId = currentPaneId;
  const sessionId = process.env.OMX_SESSION_ID?.trim() || undefined;
  const sessionIds = sessionId ? [sessionId] : [];
  if (sessionId) {
    const knownSessionIds = new Set(sessionIds);
    for (const alias of await expandHudSessionAliases(cwd, process.env, knownSessionIds)) {
      knownSessionIds.add(alias);
      sessionIds.push(alias);
    }
  }
  const resolveHookOwnerId = (leader: string | undefined): string | undefined => {
    if (!leader || sessionIds.length <= 1) return sessionId;
    return sessionIds.find(alias => readHudLeaderOwnerIdentity(leader, alias) === 'current') ?? sessionId;
  };
  const panelSnapshot = listCurrentWindowPanes(undefined, leaderPaneId);
  const { reaped: reapedHudPaneIds } = reapDeadHudPanes(panelSnapshot, {
    killPane: paneId => killTmuxPane(paneId),
  });
  const livePanes = reapedHudPaneIds.length > 0
    ? panelSnapshot.filter(pane => !reapedHudPaneIds.includes(pane.paneId))
    : panelSnapshot;
  const staleHudPaneIds = reapStaleCurrentLeaderHudPanes(livePanes, {
    sessionIds,
    currentPaneId: leaderPaneId,
    killPane: paneId => killTmuxPane(paneId),
  });
  const panes = staleHudPaneIds.length > 0
    ? livePanes.filter(pane => !staleHudPaneIds.includes(pane.paneId))
    : livePanes;
  const existingHudPaneIds = leaderPaneId || sessionId
    ? findHudWatchPaneIds(panes, leaderPaneId, {
        ...(sessionId ? { sessionId, sessionIds } : {}),
        ...(leaderPaneId ? { leaderPaneId } : {}),
      })
    : [];
  const leaderPane = panes.find(pane => pane.paneId === leaderPaneId);
  const keeperPaneId = panes.find(pane => existingHudPaneIds.includes(pane.paneId)
    && !needsHudTopologyRecreate(pane, leaderPane))?.paneId;
  const duplicatePaneIds = existingHudPaneIds.filter(paneId => paneId !== keeperPaneId);
  for (const paneId of duplicatePaneIds) {
    killTmuxPane(paneId);
  }
  if (keeperPaneId) {
    const config = await readHudConfig(cwd);
    const ctx = await readAllState(cwd, config);
    const desiredHeight = boundHudHeight(getHudRenderMaxLines(ctx), listCurrentWindowPanes(undefined, leaderPaneId), leaderPaneId, keeperPaneId);
    resizeTmuxPane(keeperPaneId, desiredHeight);
    if (leaderPaneId) {
      const ownerId = resolveHookOwnerId(leaderPaneId);
      registerHudResizeHook(keeperPaneId, leaderPaneId, desiredHeight, {
        cwd,
        ...(ownerId ? { env: { ...process.env, OMX_SESSION_ID: ownerId } } : {}),
      });
    }
    console.log(duplicatePaneIds.length > 0
      ? 'HUD already running in tmux pane. Removed duplicate HUD panes and reused existing HUD pane.'
      : 'HUD already running in tmux pane. Reused existing HUD pane.');
    return;
  }

  const config = await readHudConfig(cwd);
  const ctx = await readAllState(cwd, config);
  const panesBeforeSplit = listCurrentWindowPanes(undefined, leaderPaneId);
  const panesBeforeSplitIds = new Set(panesBeforeSplit.map((pane) => pane.paneId));
  const desiredHeight = boundHudHeight(getHudRenderMaxLines(ctx), panesBeforeSplit, leaderPaneId);
  const args = buildTmuxSplitArgs(
    cwd,
    omxBin,
    flags.preset,
    process.env.OMX_SESSION_ID,
    process.env.OMX_ROOT,
    currentPaneId,
    desiredHeight,
    {
      omxStateRoot: process.env.OMX_STATE_ROOT,
      omxTeamStateRoot: process.env.OMX_TEAM_STATE_ROOT,
    },
  );

  try {
    // Split bottom pane at the shared HUD height, running omx hud --watch.
    // execFileSync bypasses the shell – cwd and omxBin cannot inject commands.
    execFileSync('tmux', args, { stdio: 'inherit' });
    if (leaderPaneId) {
      const newPanes = listCurrentWindowPanes(undefined, leaderPaneId)
        .filter((pane) => !panesBeforeSplitIds.has(pane.paneId));
      const newPane = newPanes.find((pane) => isHudWatchPane(pane)) ?? newPanes[0];
      if (newPane) {
        const ownerId = resolveHookOwnerId(leaderPaneId);
        registerHudResizeHook(newPane.paneId, leaderPaneId, desiredHeight, {
          cwd,
          ...(ownerId ? { env: { ...process.env, OMX_SESSION_ID: ownerId } } : {}),
        });
      }
    }
    console.log('HUD launched in tmux pane below. Close with: Ctrl+C in that pane, or `tmux kill-pane -t bottom`');
  } catch {
    console.error('Failed to create tmux split. Ensure tmux is available.');
    process.exit(1);
  }
}
