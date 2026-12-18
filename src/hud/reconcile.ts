import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { readAllState, readHudConfig } from './state.js';
import { getHudRenderMaxLines } from './render.js';
import { HUD_TMUX_HEIGHT_LINES, isTmuxWindowTooCrampedForHudSplit } from './constants.js';
import {
  buildHudWatchCommand,
  boundHudHeight,
  createHudWatchPane,
  findLegacyFocusedHudWatchPaneIds,
  findHudWatchPaneIds,
  hasHudLeaderPaneAssignment,
  hasValidHudOwnerMarker,
  isHudWatchPane,
  killTmuxPane,
  killTmuxPaneIfCurrent,
  listCurrentWindowPanes,
  parseCanonicalTmuxPaneId,
  readHudLeaderOwnerIdentity,
  readCurrentWindowSize,
  readHudPaneOwner,
  registerHudResizeHook,
  unregisterHudResizeHook,
  resizeTmuxPane,
  resizeTmuxPaneIfCurrent,
  type HudTmuxMutationAuthority,
  type HudPaneOwner,
  type TmuxPaneSnapshot,
} from './tmux.js';
import { getBaseStateDir, readCanonicalSessionBindingSnapshot } from '../mcp/state-paths.js';
import { resolveOmxCliEntryPath } from '../utils/paths.js';

export const OMX_TMUX_HUD_OWNER_ENV = 'OMX_TMUX_HUD_OWNER';

export type HudLayoutAssessment =
  | { status: 'healthy'; reason: 'verified' }
  | { status: 'repair_needed'; reason: 'missing_hud' | 'duplicate_hud' | 'stale_hud' | 'orphaned_hud' | 'misplaced_hud' | 'height_mismatch' }
  | { status: 'unknown'; reason: 'invalid_identity' | 'incomplete_snapshot' | 'incomplete_geometry' };

/** 只使用经过 tmux 快照校验的 pane 数据判断 HUD 布局。 */
export function assessOwnedHudLayout(
  panes: TmuxPaneSnapshot[],
  leaderPaneId: string,
  hudPaneId: string,
  sessionId: string,
  desiredHeight: number,
): HudLayoutAssessment {
  if (!parseCanonicalTmuxPaneId(leaderPaneId) || !parseCanonicalTmuxPaneId(hudPaneId) || !sessionId.trim()) {
    return { status: 'unknown', reason: 'invalid_identity' };
  }
  if (panes.length === 0) return { status: 'unknown', reason: 'incomplete_snapshot' };
  const leader = panes.find(pane => pane.paneId === leaderPaneId);
  if (!leader || leader.paneDead || isHudWatchPane(leader)) {
    return { status: 'unknown', reason: 'incomplete_snapshot' };
  }
  const hud = panes.find(pane => pane.paneId === hudPaneId);
  const owned = findHudWatchPaneIds(panes, leaderPaneId, { sessionId, leaderPaneId });
  const legacy = findLegacyFocusedHudWatchPaneIds(panes, leaderPaneId);
  if (owned.length + legacy.length > 1) return { status: 'repair_needed', reason: 'duplicate_hud' };
  const stale = panes.some(pane => isHudWatchPane(pane)
    && readHudPaneOwner(pane).leaderPaneId === leaderPaneId
    && readHudPaneOwner(pane).sessionId !== sessionId);
  if (stale) return { status: 'repair_needed', reason: 'stale_hud' };
  const liveLeaders = new Set(panes.filter(pane => !isHudWatchPane(pane) && !pane.paneDead)
    .map(pane => pane.paneId));
  const orphaned = panes.some(pane => {
    if (!isHudWatchPane(pane)) return false;
    const owner = readHudPaneOwner(pane);
    return owner.sessionId === sessionId && owner.leaderPaneId && !liveLeaders.has(owner.leaderPaneId);
  });
  if (orphaned) return { status: 'repair_needed', reason: 'orphaned_hud' };
  if (!hud) return { status: 'repair_needed', reason: 'missing_hud' };
  if (owned.length !== 1 || owned[0] !== hudPaneId) return { status: 'repair_needed', reason: 'misplaced_hud' };
  if (
    [leader, hud].some(pane => pane.paneDead || !pane.panePid
      || pane.paneLeft === undefined || pane.paneTop === undefined
      || pane.paneWidth === undefined || pane.paneHeight === undefined
      || pane.paneBottom === undefined || pane.windowWidth === undefined
      || pane.windowHeight === undefined)
  ) return { status: 'unknown', reason: 'incomplete_geometry' };
  if (needsHudTopologyRecreate(hud, leader)) return { status: 'repair_needed', reason: 'misplaced_hud' };
  if (hud.paneHeight !== desiredHeight) return { status: 'repair_needed', reason: 'height_mismatch' };
  return { status: 'healthy', reason: 'verified' };
}

function isExplicitOmxOwnedTmuxEnv(env: NodeJS.ProcessEnv): boolean {
  return env[OMX_TMUX_HUD_OWNER_ENV] === '1';
}

export function resolveHudStateRootEnv(cwd: string, env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const stateRootEnv = { ...env };
  // Root overrides are relative to the reconcile cwd, matching the watcher.
  for (const key of ['OMX_TEAM_STATE_ROOT', 'OMX_ROOT', 'OMX_STATE_ROOT']) {
    const root = stateRootEnv[key]?.trim();
    if (root) stateRootEnv[key] = resolve(cwd, root);
  }
  return stateRootEnv;
}

export async function expandHudSessionAliases(
  cwd: string,
  env: NodeJS.ProcessEnv,
  knownSessionIds: ReadonlySet<string>,
): Promise<string[]> {
  const binding = await readCanonicalSessionBindingSnapshot(cwd, resolveHudStateRootEnv(cwd, env)).catch(() => null);
  const bindingAliases = binding?.state
    ? Object.values(binding.verifiedAliases).filter((alias): alias is string => Boolean(alias))
    : [];
  const bindsKnownSession = bindingAliases.some((alias) => knownSessionIds.has(alias));
  if (
    !binding
    || !bindsKnownSession
    || (binding.status !== 'usable' && binding.status !== 'stale-dead' && binding.status !== 'identity-indeterminate')
  ) {
    return [];
  }
  return bindingAliases.filter((alias) => !knownSessionIds.has(alias));
}

/**
 * Kill HUD watch panes that belong to the *current* session but whose owning
 * leader pane is no longer alive in this window.
 *
 * When a leader pane is destroyed (e.g. during a `team` setup/teardown cycle that
 * tears down the leader REPL pane), its owner-tagged HUD panes are left pointing at
 * the dead leader id. They are matched by neither `findHudWatchPaneIds` — whose
 * owner check requires the recorded leader to equal the current pane — nor
 * `findLegacyFocusedHudWatchPaneIds`, which only adopts HUD panes that *lack* owner
 * metadata. So the reconcile below sees "no HUD", recreates one, and repeats on
 * every prompt submit until the window degenerates into a column of stacked HUD
 * strips with no leader or worker panes left.
 *
 * The reap is intentionally scoped to the current session: HUD panes owned by other
 * sessions (whose leader may legitimately live in a different tmux window we cannot
 * see from this window's pane list) are never touched.
 */
function reapOrphanedSessionHudPanes(
  panes: TmuxPaneSnapshot[],
  opts: {
    sessionId: string | undefined;
    sessionIds?: string[];
    currentPaneId: string | undefined;
    killPane: (paneId: string) => boolean;
  },
): string[] {
  const { sessionId, currentPaneId, killPane } = opts;
  const sameSessionIds = new Set(
    [sessionId, ...(opts.sessionIds ?? [])]
      .map((candidate) => candidate?.trim() ?? '')
      .filter((candidate) => candidate !== ''),
  );
  if (sameSessionIds.size === 0) return [];
  // A recorded leader only counts as "live" if it exists in this window, is not
  // itself a HUD watcher, and is not a dead pane retained by remain-on-exit.
  // Without the HUD exclusion, an orphan whose recorded leader is *another HUD
  // pane* would be preserved here; that referenced HUD could be reaped on a later
  // iteration, leaving a dangling orphan that still never matches the real
  // current pane — so the all-HUD-strip state is only partially cleaned.
  const liveNonHudPaneIds = new Set(
    panes.filter((pane) => !isHudWatchPane(pane) && pane.paneDead !== true).map((pane) => pane.paneId),
  );
  const reaped: string[] = [];
  for (const pane of panes) {
    if (!isHudWatchPane(pane)) continue;
    const owner = readHudPaneOwner(pane);
    // Reclaim HUDs that belong to this session, plus explicitly owned HUDs
    // with no session identity and no live leader: no session can match or
    // reconcile them, so leaving them behind duplicates the HUD.
    const ownerMatchesSession = Boolean(owner.sessionId && sameSessionIds.has(owner.sessionId));
    const hasLeaderAssignment = hasHudLeaderPaneAssignment(pane);
    const sessionlessOwnedOrphan = !owner.sessionId
      && hasValidHudOwnerMarker(pane)
      && (!hasLeaderAssignment
        || (owner.leaderPaneId !== undefined && !liveNonHudPaneIds.has(owner.leaderPaneId)));
    if (!ownerMatchesSession && !sessionlessOwnedOrphan) continue;
    // A watcher that exited while remain-on-exit retained its pane is not live.
    if (pane.paneDead === true) {
      if (killPane(pane.paneId)) reaped.push(pane.paneId);
      continue;
    }
    if (!owner.leaderPaneId) {
      // An explicitly owned HUD without a leader identity cannot be matched or
      // reconciled; clean it up so a fresh HUD can replace it.
      if (hasValidHudOwnerMarker(pane) && killPane(pane.paneId)) reaped.push(pane.paneId);
      continue;
    }
    // Keep HUDs whose leader is the current pane or another live non-HUD leader pane.
    if (owner.leaderPaneId === currentPaneId || liveNonHudPaneIds.has(owner.leaderPaneId)) continue;
    if (killPane(pane.paneId)) reaped.push(pane.paneId);
  }
  return reaped;
}

export function reapStaleCurrentLeaderHudPanes(
  panes: TmuxPaneSnapshot[],
  opts: {
    sessionIds: string[];
    currentPaneId: string | undefined;
    killPane: (paneId: string) => boolean;
  },
): string[] {
  const { currentPaneId, killPane } = opts;
  if (!currentPaneId) return [];
  const currentSessionIds = new Set(opts.sessionIds.map((sessionId) => sessionId.trim()).filter(Boolean));
  if (currentSessionIds.size === 0) return [];

  const reaped: string[] = [];
  for (const pane of panes) {
    if (!isHudWatchPane(pane)) continue;
    const owner = readHudPaneOwner(pane);
    if (owner.leaderPaneId !== currentPaneId) continue;
    if (!hasValidHudOwnerMarker(pane)) continue;
    // A session-less owned HUD on this leader cannot be adopted by the current
    // session (hudPaneMatchesOwner requires both tags), so leaving it behind
    // would duplicate the HUD after recreate.
    if (owner.sessionId && currentSessionIds.has(owner.sessionId)) continue;
    if (killPane(pane.paneId)) reaped.push(pane.paneId);
  }
  return reaped;
}

export interface ReconcileHudForPromptSubmitResult {
  status:
    | 'skipped_not_tmux'
    | 'skipped_no_entry'
    | 'skipped_not_omx_owned_tmux'
    | 'skipped_no_session_id'
    | 'skipped_window_too_cramped'
    | 'skipped_stale_leader_pane'
    | 'unchanged'
    | 'resized'
    | 'recreated'
    | 'replaced_duplicates'
    | 'skipped_concurrent'
    | 'failed';
  paneId: string | null;
  desiredHeight: number | null;
  duplicateCount: number;
}

export interface ReconcileHudForPromptSubmitDeps {
  env?: NodeJS.ProcessEnv;
  sessionId?: string;
  sessionIds?: string[];
  listCurrentWindowPanes?: (currentPaneId?: string) => TmuxPaneSnapshot[];
  createHudWatchPane?: (
    cwd: string,
    hudCmd: string,
    options?: { heightLines?: number; fullWidth?: boolean; targetPaneId?: string },
  ) => string | null;
  killTmuxPane?: (paneId: string) => boolean;
  resizeTmuxPane?: (paneId: string, heightLines: number) => boolean;
  readHudConfig?: typeof readHudConfig;
  readAllState?: typeof readAllState;
  resolveOmxCliEntryPath?: typeof resolveOmxCliEntryPath;
  registerHudResizeHook?: (
    hudPaneId: string,
    leaderPaneId: string | undefined,
    heightLines: number,
    options?: { cwd?: string; env?: NodeJS.ProcessEnv },
  ) => boolean;
  unregisterHudResizeHook?: (leaderPaneId: string | undefined) => boolean;
  readCurrentWindowSize?: (currentPaneId?: string) => { width: number | null; height: number | null };
  nowMs?: () => number;
  isProcessLive?: (pid: number) => boolean | null;
  readHudLeaderOwnerIdentity?: typeof readHudLeaderOwnerIdentity;
}

function ensureHudResizeHook(
  hudPaneId: string,
  leaderPaneId: string | undefined,
  desiredHeight: number,
  cwd: string,
  deps: ReconcileHudForPromptSubmitDeps,
): void {
  try {
    (deps.registerHudResizeHook ?? registerHudResizeHook)(hudPaneId, leaderPaneId, desiredHeight, {
      cwd,
      env: deps.env ?? process.env,
    });
  } catch {
    // Non-critical — hook registration failure does not break HUD lifecycle.
  }
}

function rearmHudResizeHookAfterConcurrentSkip(
  cwd: string,
  currentPaneId: string | undefined,
  owner: HudPaneOwner,
  listPanes: (currentPaneId?: string) => TmuxPaneSnapshot[],
  deps: ReconcileHudForPromptSubmitDeps,
): void {
  if (!currentPaneId) return;
  try {
    const panes = listPanes(currentPaneId);
    const hudPaneIds = [
      ...findHudWatchPaneIds(panes, currentPaneId, owner),
      ...findLegacyFocusedHudWatchPaneIds(panes, currentPaneId),
    ];
    const hudPane = panes.find((pane) => pane.paneId === hudPaneIds[0]);
    if (!hudPane) return;
    ensureHudResizeHook(
      hudPane.paneId,
      currentPaneId,
      hudPane.paneHeight ?? HUD_TMUX_HEIGHT_LINES,
      cwd,
      deps,
    );
  } catch {
    // Best effort: a concurrent reconciliation still owns the mutation lock.
  }
}

function hasCompleteGeometry(pane: TmuxPaneSnapshot): boolean {
  return (
    typeof pane.paneLeft === 'number'
    && typeof pane.paneWidth === 'number'
    && typeof pane.paneBottom === 'number'
    && typeof pane.windowWidth === 'number'
    && typeof pane.windowHeight === 'number'
  );
}

export function needsHudTopologyRecreate(pane: TmuxPaneSnapshot, leaderPane?: TmuxPaneSnapshot): boolean {
  if (!hasCompleteGeometry(pane)) return false;
  const expectedLeft = typeof leaderPane?.paneLeft === 'number' ? leaderPane.paneLeft : 0;
  const expectedWidth = typeof leaderPane?.paneWidth === 'number' ? leaderPane.paneWidth : pane.windowWidth;
  const spansExpectedWidth = pane.paneLeft === expectedLeft && pane.paneWidth === expectedWidth;
  if (typeof pane.paneTop === 'number' && typeof leaderPane?.paneBottom === 'number') {
    const sitsImmediatelyBelowLeader = pane.paneTop === leaderPane.paneBottom + 2;
    return !spansExpectedWidth || !sitsImmediatelyBelowLeader;
  }
  const touchesWindowBottom = pane.paneBottom === (pane.windowHeight ?? 0) - 1;
  return !spansExpectedWidth || !touchesWindowBottom;
}

function needsHudHeightResize(pane: TmuxPaneSnapshot, desiredHeight: number): boolean {
  return typeof pane.paneHeight !== 'number' || pane.paneHeight !== desiredHeight;
}

function planOwnedHudPaneDedupe(
  panes: TmuxPaneSnapshot[],
  currentPaneId: string | undefined,
  owner: HudPaneOwner,
  preferredPaneId: string,
): { paneId: string; duplicatePaneIds: string[] } {
  const ownedPaneIds = [
    ...findHudWatchPaneIds(panes, currentPaneId, owner),
    ...findLegacyFocusedHudWatchPaneIds(panes, currentPaneId),
  ].filter((paneId, index, paneIds) => paneIds.indexOf(paneId) === index);
  const keeperPaneId = ownedPaneIds.includes(preferredPaneId)
    ? preferredPaneId
    : (ownedPaneIds[0] ?? preferredPaneId);

  return {
    paneId: keeperPaneId,
    duplicatePaneIds: ownedPaneIds.filter((paneId) => paneId !== keeperPaneId),
  };
}

const HUD_RECONCILE_LOCK_STALE_MS = 10_000;
const HUD_RECONCILE_LOCK_RETRY_MS = 50;
const HUD_RECONCILE_LOCK_WAIT_MS = 2_000;

interface HudReconcileLock {
  path: string;
  token: string;
}

interface HudReconcileLockOwner {
  token?: unknown;
  pid?: unknown;
  acquired_at?: unknown;
}

function parseIsoMs(value: unknown): number | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function defaultIsProcessLive(pid: number): boolean | null {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException | null)?.code;
    if (code === 'ESRCH') return false;
    if (code === 'EPERM') return true;
    return null;
  }
}

async function readHudReconcileLockOwner(lockPath: string): Promise<HudReconcileLockOwner | null> {
  return readFile(join(lockPath, 'owner.json'), 'utf-8')
    .then((content) => JSON.parse(content) as HudReconcileLockOwner)
    .catch(() => null);
}

async function tryCreateHudReconcileLock(lockPath: string, nowMs: number): Promise<HudReconcileLock | null> {
  const token = randomUUID();
  let createdDir = false;
  try {
    await mkdir(lockPath, { recursive: false });
    createdDir = true;
    await writeFile(join(lockPath, 'owner.json'), JSON.stringify({
      token,
      pid: process.pid,
      acquired_at: new Date(nowMs).toISOString(),
    }, null, 2));
    return { path: lockPath, token };
  } catch {
    if (createdDir) await rm(lockPath, { recursive: true, force: true }).catch(() => {});
    return null;
  }
}

async function restoreMovedLock(fromPath: string, toPath: string): Promise<void> {
  const restored = await rename(fromPath, toPath).then(() => true).catch(() => false);
  if (!restored) await rm(fromPath, { recursive: true, force: true }).catch(() => {});
}

async function acquireHudReconcileLock(
  lockPath: string,
  nowMs: number,
  staleMs: number,
  isProcessLive: (pid: number) => boolean | null,
): Promise<HudReconcileLock | null> {
  const created = await tryCreateHudReconcileLock(lockPath, nowMs);
  if (created) return created;

  const observedOwner = await readHudReconcileLockOwner(lockPath);
  const lockStat = await stat(lockPath).catch(() => null);
  if (!lockStat) return null;

  const ownerPid = typeof observedOwner?.pid === 'number' && Number.isInteger(observedOwner.pid) && observedOwner.pid > 0
    ? observedOwner.pid
    : null;
  const ownerAcquiredMs = parseIsoMs(observedOwner?.acquired_at);
  const lockAgeMs = ownerAcquiredMs === null ? nowMs - lockStat.mtimeMs : nowMs - ownerAcquiredMs;
  if (lockAgeMs <= staleMs) return null;

  if (ownerPid !== null) {
    const liveness = isProcessLive(ownerPid);
    if (liveness !== false) return null;
  }

  const reapPath = `${lockPath}.stale.${process.pid}.${nowMs}.${randomUUID()}`;
  try {
    await rename(lockPath, reapPath);
  } catch {
    return null;
  }

  const reapedOwner = await readHudReconcileLockOwner(reapPath);
  const reapedStat = await stat(reapPath).catch(() => null);
  const reapedOwnerAcquiredMs = parseIsoMs(reapedOwner?.acquired_at);
  const reapedAgeMs = reapedOwnerAcquiredMs === null && reapedStat
    ? nowMs - reapedStat.mtimeMs
    : reapedOwnerAcquiredMs === null ? 0 : nowMs - reapedOwnerAcquiredMs;
  const reapedObservedLock = observedOwner?.token === reapedOwner?.token
    && reapedStat?.mtimeMs === lockStat.mtimeMs
    && reapedAgeMs > staleMs;

  if (!reapedObservedLock) {
    await restoreMovedLock(reapPath, lockPath);
    return null;
  }

  await rm(reapPath, { recursive: true, force: true }).catch(() => {});
  return tryCreateHudReconcileLock(lockPath, nowMs);
}

async function isFreshHudReconcileLock(
  lockPath: string,
  nowMs: number,
  staleMs: number,
): Promise<boolean> {
  const owner = await readHudReconcileLockOwner(lockPath);
  const lockStat = await stat(lockPath).catch(() => null);
  if (!lockStat) return true;
  const acquiredMs = parseIsoMs(owner?.acquired_at);
  const ageMs = acquiredMs === null ? nowMs - lockStat.mtimeMs : nowMs - acquiredMs;
  return ageMs <= staleMs;
}

async function waitForHudReconcileLock(
  lockPath: string,
  nowMs: () => number,
  staleMs: number,
  isProcessLive: (pid: number) => boolean | null,
): Promise<HudReconcileLock | null> {
  const attempts = Math.ceil(HUD_RECONCILE_LOCK_WAIT_MS / HUD_RECONCILE_LOCK_RETRY_MS) + 1;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const observedNow = nowMs();
    const lock = await acquireHudReconcileLock(lockPath, observedNow, staleMs, isProcessLive);
    if (lock) return lock;
    if (!(await isFreshHudReconcileLock(lockPath, observedNow, staleMs))) return null;
    if (attempt < attempts - 1) await sleep(HUD_RECONCILE_LOCK_RETRY_MS);
  }
  return null;
}

async function releaseHudReconcileLock(lock: HudReconcileLock): Promise<void> {
  const releasePath = `${lock.path}.release.${process.pid}.${Date.now()}.${lock.token}`;
  try {
    await rename(lock.path, releasePath);
  } catch {
    return;
  }

  const releaseOwner = await readHudReconcileLockOwner(releasePath);
  if (releaseOwner?.token === lock.token) {
    await rm(releasePath, { recursive: true, force: true }).catch(() => {});
    return;
  }

  await restoreMovedLock(releasePath, lock.path);
}


// reconcileHudForPromptSubmit skips layout mutations when the tmux snapshot is untrusted or the leader pane is stale.
export async function reconcileHudForPromptSubmit(
  cwd: string,
  deps: ReconcileHudForPromptSubmitDeps = {},
): Promise<ReconcileHudForPromptSubmitResult> {
  const env = deps.env ?? process.env;
  if (!env.TMUX) {
    return {
      status: 'skipped_not_tmux',
      paneId: null,
      desiredHeight: null,
      duplicateCount: 0,
    };
  }

  if (!isExplicitOmxOwnedTmuxEnv(env)) {
    return {
      status: 'skipped_not_omx_owned_tmux',
      paneId: null,
      desiredHeight: null,
      duplicateCount: 0,
    };
  }

  const resolveOmxCliEntryPathFn = deps.resolveOmxCliEntryPath ?? resolveOmxCliEntryPath;
  const omxBin = resolveOmxCliEntryPathFn();
  if (!omxBin) {
    return {
      status: 'skipped_no_entry',
      paneId: null,
      desiredHeight: null,
      duplicateCount: 0,
    };
  }

  const listPanes = deps.listCurrentWindowPanes ?? ((paneId) => listCurrentWindowPanes(undefined, paneId));
  const createPaneRaw = deps.createHudWatchPane ?? ((hudCwd, hudCmd, options) => createHudWatchPane(hudCwd, hudCmd, {
    ...options, ...(watchRepair && mutationAuthority ? { authority: mutationAuthority } : {}),
  }));
  const killPaneRaw = deps.killTmuxPane ?? ((paneId) => killTmuxPane(paneId));
  const resizePaneRaw = deps.resizeTmuxPane ?? ((paneId, lines) => resizeTmuxPane(paneId, lines));
  const currentPaneId = env.TMUX_PANE?.trim();
  const resolvedSessionId = deps.sessionId?.trim() || env.OMX_SESSION_ID?.trim() || undefined;
  const watchRepair = env.OMX_HUD_WATCH_REPAIR === '1';
  const expectedLeaderPid = env.OMX_HUD_WATCH_LEADER_PID?.trim();
  const mutationAuthority: HudTmuxMutationAuthority | null = watchRepair && currentPaneId && expectedLeaderPid && resolvedSessionId
    ? { leaderPaneId: currentPaneId, leaderPanePid: expectedLeaderPid, ownerId: resolvedSessionId }
    : null;
  const watchRepairAuthorized = (): boolean => {
    if (!watchRepair) return true;
    if (!currentPaneId || !resolvedSessionId || !expectedLeaderPid || !/^[1-9][0-9]*$/.test(expectedLeaderPid)) return false;
    if ((deps.readHudLeaderOwnerIdentity ?? readHudLeaderOwnerIdentity)(currentPaneId, resolvedSessionId) !== 'current') return false;
    return listPanes(currentPaneId).some(pane => pane.paneId === currentPaneId
      && pane.panePid === expectedLeaderPid && !pane.paneDead && !isHudWatchPane(pane));
  };
  const createPane: typeof createPaneRaw = (hudCwd, hudCmd, options) => watchRepairAuthorized()
    ? createPaneRaw(hudCwd, hudCmd, options) : null;
  const killPane: typeof killPaneRaw = paneId => {
    if (!watchRepairAuthorized()) return false;
    if (!watchRepair || deps.killTmuxPane) return killPaneRaw(paneId);
    const targetPid = listPanes(currentPaneId).find(pane => pane.paneId === paneId)?.panePid;
    return targetPid && mutationAuthority ? killTmuxPaneIfCurrent(paneId, targetPid, mutationAuthority) : false;
  };
  const resizePane: typeof resizePaneRaw = (paneId, lines) => {
    if (!watchRepairAuthorized()) return false;
    if (!watchRepair || deps.resizeTmuxPane) return resizePaneRaw(paneId, lines);
    const targetPid = listPanes(currentPaneId).find(pane => pane.paneId === paneId)?.panePid;
    return targetPid && mutationAuthority ? resizeTmuxPaneIfCurrent(paneId, targetPid, lines, mutationAuthority) : false;
  };
  const equivalentSessionIds = [
    resolvedSessionId,
    env.OMX_SESSION_ID?.trim(),
    ...(deps.sessionIds ?? []),
  ]
    .map((sessionId) => sessionId?.trim() ?? '')
    .filter((sessionId, index, sessionIds) => sessionId !== '' && sessionIds.indexOf(sessionId) === index);
  const owner = {
    sessionId: resolvedSessionId,
    sessionIds: equivalentSessionIds,
    leaderPaneId: currentPaneId,
  };

  // Layout-change hooks for every OMX pane in a window may fire together. Keep
  // tmux layout mutations serialized, but wait briefly for a fresh holder so a
  // neighboring leader's one-shot hook does not get dropped as concurrent.
  const stateRootEnv = resolveHudStateRootEnv(cwd, env);
  const lockPath = join(getBaseStateDir(cwd, stateRootEnv), 'hud-reconcile.lock');
  const lockDirReady = await mkdir(dirname(lockPath), { recursive: true }).then(() => true).catch(() => false);
  const lock = lockDirReady
    ? await waitForHudReconcileLock(
      lockPath,
      deps.nowMs ?? Date.now,
      HUD_RECONCILE_LOCK_STALE_MS,
      deps.isProcessLive ?? defaultIsProcessLive,
    )
    : null;
  if (lockDirReady && !lock) {
    if (watchRepairAuthorized()) rearmHudResizeHookAfterConcurrentSkip(cwd, currentPaneId, owner, listPanes, deps);
    return {
      status: 'skipped_concurrent',
      paneId: null,
      desiredHeight: null,
      duplicateCount: 0,
    };
  }

  try {
  let panes = listPanes(currentPaneId);

  // Layout hooks can outlive a Team leader pane while tmux is rebuilding the
  // window. An empty snapshot is also untrusted because a live tmux window always
  // contains at least one pane. Never mutate the layout unless this scoped
  // snapshot proves that the captured leader is live; the next live leader hook
  // will reconcile the current topology.
  if (currentPaneId) {
    const leaderPane = panes.find((pane) => pane.paneId === currentPaneId);
    const leaderPaneIsMissing = leaderPane === undefined;
    const leaderPaneIsDead = leaderPane?.paneDead === true;
    if (panes.length === 0 || leaderPaneIsMissing || leaderPaneIsDead) {
      return {
        status: 'skipped_stale_leader_pane',
        paneId: null,
        desiredHeight: null,
        duplicateCount: 0,
      };
    }
  }
  if (!watchRepairAuthorized()) {
    return { status: 'skipped_stale_leader_pane', paneId: null, desiredHeight: null, duplicateCount: 0 };
  }

  // Watcher self-repair passes only OMX_SESSION_ID, not the verified alias list
  // from the session binding. Resolve aliases before reaping or matching so a
  // HUD tagged with a native Codex alias is neither reaped as stale nor duplicated.
  const knownSessionIds = new Set(equivalentSessionIds);
  const hasUnmatchedOwnedHudSession = panes.some((pane) => {
    if (!isHudWatchPane(pane) || !hasValidHudOwnerMarker(pane)) return false;
    const paneOwner = readHudPaneOwner(pane);
    return Boolean(paneOwner.sessionId) && !knownSessionIds.has(paneOwner.sessionId!);
  });
  if (hasUnmatchedOwnedHudSession) {
    for (const alias of await expandHudSessionAliases(cwd, stateRootEnv, knownSessionIds)) {
      knownSessionIds.add(alias);
      equivalentSessionIds.push(alias);
    }
  }

  // Reclaim orphaned HUD panes left behind by a destroyed leader before deciding
  // whether a HUD already exists; otherwise dead-leader HUDs accumulate one per
  // prompt submit and the window fills with stacked HUD strips.
  const reapedOrphanPaneIds = reapOrphanedSessionHudPanes(panes, {
    sessionId: resolvedSessionId,
    sessionIds: equivalentSessionIds,
    currentPaneId,
    killPane,
  });
  if (reapedOrphanPaneIds.length > 0) {
    const reapedPaneIdSet = new Set(reapedOrphanPaneIds);
    panes = panes.filter((pane) => !reapedPaneIdSet.has(pane.paneId));
  }

  // A Codex self-update can restart/resume the leader in the same tmux pane with
  // a new OMX session id while the old HUD watcher stays alive. That stale HUD
  // still names the current leader pane, but with the previous session id, so it
  // does not match same-owner dedupe and the next launch would create a second HUD
  // beside it. Reap only HUDs tied to this exact leader pane; neighboring panes'
  // HUDs remain isolated by leaderPaneId.
  const reapedStaleLeaderPaneIds = reapStaleCurrentLeaderHudPanes(panes, {
    sessionIds: equivalentSessionIds,
    currentPaneId,
    killPane,
  });
  if (reapedStaleLeaderPaneIds.length > 0) {
    const reapedPaneIdSet = new Set(reapedStaleLeaderPaneIds);
    panes = panes.filter((pane) => !reapedPaneIdSet.has(pane.paneId));
  }
  const reapedHudPaneIds = new Set([...reapedOrphanPaneIds, ...reapedStaleLeaderPaneIds]);

  const hudPaneIds = [
    ...findHudWatchPaneIds(panes, currentPaneId, owner),
    ...findLegacyFocusedHudWatchPaneIds(panes, currentPaneId),
  ].filter((paneId, index, paneIds) => paneIds.indexOf(paneId) === index);
  const duplicateCount = Math.max(0, hudPaneIds.length - 1);
  const readHudConfigFn = deps.readHudConfig ?? readHudConfig;
  const hudConfig = await readHudConfigFn(cwd).catch(() => null);
  const readAllStateFn = deps.readAllState ?? readAllState;
  const hudState = hudConfig ? await readAllStateFn(cwd, hudConfig).catch(() => null) : null;
  const requestedHeight = hudState ? getHudRenderMaxLines(hudState) : HUD_TMUX_HEIGHT_LINES;
  let desiredHeight = boundHudHeight(requestedHeight, panes, currentPaneId);
  const preset = hudConfig?.preset;
  const hudCmd = buildHudWatchCommand(omxBin, preset, resolvedSessionId, env.OMX_ROOT, currentPaneId, {
    omxStateRoot: env.OMX_STATE_ROOT,
    omxTeamStateRoot: env.OMX_TEAM_STATE_ROOT,
  });
  const leaderPane = currentPaneId
    ? panes.find((pane) => pane.paneId === currentPaneId && !isHudWatchPane(pane))
    : undefined;

  const singleHudPane = hudPaneIds.length === 1
    ? panes.find((pane) => pane.paneId === hudPaneIds[0])
    : undefined;
  if (singleHudPane && !needsHudTopologyRecreate(singleHudPane, leaderPane)) {
    desiredHeight = boundHudHeight(requestedHeight, panes, currentPaneId, singleHudPane.paneId);
    const shouldResize = needsHudHeightResize(singleHudPane, desiredHeight);
    const resized = shouldResize ? resizePane(singleHudPane.paneId, desiredHeight) : true;
    if (resized && watchRepairAuthorized()) ensureHudResizeHook(singleHudPane.paneId, currentPaneId, desiredHeight, cwd, deps);
    return {
      status: resized ? (shouldResize ? 'resized' : 'unchanged') : 'failed',
      paneId: singleHudPane.paneId,
      desiredHeight,
      duplicateCount,
    };
  }

  if (hudPaneIds.length > 1) {
    const hudPanes = hudPaneIds
      .map((paneId) => panes.find((pane) => pane.paneId === paneId))
      .filter((pane): pane is TmuxPaneSnapshot => Boolean(pane));
    const keeperPane = hudPanes.find((pane) => !needsHudTopologyRecreate(pane, leaderPane));

    if (keeperPane) {
      for (const paneId of hudPaneIds.filter((paneId) => paneId !== keeperPane.paneId)) {
        killPane(paneId);
      }
      desiredHeight = boundHudHeight(requestedHeight, listPanes(currentPaneId), currentPaneId, keeperPane.paneId);
      const resized = resizePane(keeperPane.paneId, desiredHeight);
      if (resized && watchRepairAuthorized()) ensureHudResizeHook(keeperPane.paneId, currentPaneId, desiredHeight, cwd, deps);
      return {
        status: resized ? 'replaced_duplicates' : 'failed',
        paneId: keeperPane.paneId,
        desiredHeight,
        duplicateCount,
      };
    }
  }
  const createFullWidth = hudPaneIds
    .map((paneId) => panes.find((pane) => pane.paneId === paneId))
    .some((pane) => Boolean(pane && needsHudTopologyRecreate(pane, leaderPane)))
    && !leaderPane;

  if (!resolvedSessionId) {
    return {
      status: 'skipped_no_session_id',
      paneId: null,
      desiredHeight,
      duplicateCount,
    };
  }

  // When there is no existing HUD pane to keep/recreate, this reconcile would
  // create a fresh HUD split. Mirror the launch-time guard: if the current tmux
  // window is too short, skip the split so the first prompt submit cannot
  // recreate the cramped, unreadable 2-line HUD the launch path already
  // declined to add. Default behavior is preserved for normal/unknown heights.
  // (closes #2754)
  if (hudPaneIds.length === 0 && (deps.readCurrentWindowSize || !deps.listCurrentWindowPanes)) {
    const readWindowSize = deps.readCurrentWindowSize ?? ((paneId) => readCurrentWindowSize(undefined, paneId));
    const windowHeight = readWindowSize(currentPaneId).height;
    if (isTmuxWindowTooCrampedForHudSplit(windowHeight)) {
      return {
        status: 'skipped_window_too_cramped',
        paneId: null,
        desiredHeight,
        duplicateCount,
      };
    }
  }

  const unregisterHook = deps.unregisterHudResizeHook ?? unregisterHudResizeHook;
  if (!watchRepairAuthorized()) {
    return { status: 'skipped_stale_leader_pane', paneId: null, desiredHeight, duplicateCount };
  }
  if (watchRepair && !deps.unregisterHudResizeHook) {
    if (!mutationAuthority || !unregisterHudResizeHook(currentPaneId, mutationAuthority)) {
      return { status: 'failed', paneId: null, desiredHeight, duplicateCount };
    }
  } else {
    unregisterHook(currentPaneId);
  }

  const createOptions: { heightLines: number; fullWidth?: boolean; targetPaneId?: string } = {
    heightLines: desiredHeight,
    targetPaneId: currentPaneId,
  };
  if (createFullWidth) createOptions.fullWidth = true;
  const paneId = createPane(cwd, hudCmd, createOptions);
  if (!paneId) {
    return {
      status: 'failed',
      paneId: null,
      desiredHeight,
      duplicateCount,
    };
  }

  const removedHudPaneIds = new Set<string>();
  for (const oldPaneId of hudPaneIds) {
    if (oldPaneId !== paneId && killPane(oldPaneId)) removedHudPaneIds.add(oldPaneId);
  }
  if (removedHudPaneIds.size > 0) desiredHeight = boundHudHeight(requestedHeight, listPanes(currentPaneId), currentPaneId, paneId);

  // A launch-path restore and prompt-submit reconciliation can both observe
  // "no HUD" before either split-window has materialized. Re-scan after create
  // and collapse same-owner panes so the second creator cleans up the race
  // instead of leaving a duplicate HUD in the user window.
  const postCreate = planOwnedHudPaneDedupe(
    listPanes(currentPaneId).filter((pane) => !removedHudPaneIds.has(pane.paneId) && !reapedHudPaneIds.has(pane.paneId)),
    currentPaneId,
    owner,
    paneId,
  );
  for (const duplicatePaneId of postCreate.duplicatePaneIds) {
    killPane(duplicatePaneId);
  }
  const resized = resizePane(postCreate.paneId, desiredHeight);
  if (!resized) {
    return {
      status: 'failed',
      paneId: postCreate.paneId,
      desiredHeight,
      duplicateCount: postCreate.duplicatePaneIds.length,
    };
  }
  if (watchRepairAuthorized()) ensureHudResizeHook(postCreate.paneId, currentPaneId, desiredHeight, cwd, deps);

  return {
    status: postCreate.duplicatePaneIds.length > 0 || hudPaneIds.length > 1 ? 'replaced_duplicates' : 'recreated',
    paneId: postCreate.paneId,
    desiredHeight,
    duplicateCount: postCreate.duplicatePaneIds.length,
  };
  } finally {
    if (lock) await releaseHudReconcileLock(lock);
  }
}
