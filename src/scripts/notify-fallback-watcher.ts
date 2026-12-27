#!/usr/bin/env node

import { existsSync, watch as watchDirectory, type FSWatcher } from 'fs';
import { appendFile, mkdir, open, readFile, readdir, rename, rm, stat, unlink, writeFile } from 'fs/promises';
import { spawn, type ChildProcess } from 'child_process';
import { dirname, join, resolve } from 'path';
import { homedir } from 'os';
import { StringDecoder } from 'string_decoder';
import { spawnPlatformCommandSync } from '../utils/platform-command.js';
import { drainPendingTeamDispatch } from './notify-hook/team-dispatch.js';
import {
  maybeAutoNudge,
  isDeepInterviewInputLockActive,
  isDeepInterviewStateActive,
  loadAutoNudgeConfig,
  normalizeAutoNudgeSignatureText,
  resolveAutoNudgeSignature,
} from './notify-hook/auto-nudge.js';
import {
  readScopedJsonIfExists,
  resolveScopedStateDirsForSession,
} from './notify-hook/state-io.js';
import {
  checkWorkerPanesAlive,
  isLeaderStale,
  maybeNudgeTeamLeader,
  resolveLeaderStalenessThresholdMs,
} from './notify-hook/team-leader-nudge.js';
import { DEFAULT_MARKER, isPaneRunningShell } from './tmux-hook-engine.js';
import { shellEscapeSingle } from '../hud/tmux.js';
import { normalizeTmuxLiteralLinebreaks } from '../utils/tmux-literal.js';
import { isTerminalPhase } from './notify-hook/utils.js';
import { enableReadOnlyProcessObservationCache, isSessionStale, isSessionStateAuthoritativeForCwd, readSessionState, type SessionState } from '../hooks/session.js';
import {
  DEFAULT_SUBAGENT_ACTIVE_WINDOW_MS,
  readSubagentSessionSummary,
} from '../subagents/tracker.js';
import { listNotifyCanonicalActiveTeams } from './notify-hook/active-team.js';
import { sameFilePath } from '../utils/paths.js';
import { getBaseStateDir, validateSessionId } from '../mcp/state-paths.js';
import { TEAM_NAME_SAFE_PATTERN } from '../team/contracts.js';
import type { TeamPhaseState } from '../team/state.js';
import { shouldContinueRun } from '../runtime/run-loop.js';
import { deliverNotifyFallback, compactNotifyFallbackDeliveries, NOTIFY_FALLBACK_LEASE_MS } from './notify-fallback-delivery.js';
import { OMX_RALPH_PANE_OWNER_OPTION } from '../state/mode-state-context.js';
import { readProcessStartIdentity } from '../state/process-identity.js';
import {
  publishWatcherPidFile,
  removeWatcherPidFileIfUnchanged,
  watcherProcessMatches,
  type WatcherPidRecord,
} from '../state/watcher-pid.js';

function argValue(name: string, fallback = ''): string {
  const idx = process.argv.indexOf(name);
  if (idx < 0 || idx + 1 >= process.argv.length) return fallback;
  return process.argv[idx + 1];
}

function asNumber(value: string | number | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function safeString(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

function normalizeValidSessionId(value: unknown): string {
  const trimmed = safeString(value).trim();
  if (!trimmed) return '';
  try {
    return validateSessionId(trimmed) ?? '';
  } catch {
    return '';
  }
}

function normalizeValidTeamName(value: unknown): string {
  const trimmed = safeString(value).trim();
  return TEAM_NAME_SAFE_PATTERN.test(trimmed) ? trimmed : '';
}

function parsePositivePid(value: unknown): number | null {
  if (typeof value === 'number') return Number.isSafeInteger(value) && value > 0 ? value : null;
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!/^[1-9][0-9]*$/.test(trimmed)) return null;
  const pid = Number(trimmed);
  return Number.isSafeInteger(pid) && pid > 0 ? pid : null;
}

function parseIsoMillis(value: string | null | undefined): number | null {
  const parsed = Date.parse(safeString(value).trim());
  return Number.isFinite(parsed) ? parsed : null;
}

function isPidAlive(pid: number): boolean {
  if (!Number.isFinite(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error !== null && typeof error === 'object' && (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

let atomicJsonWriteCounter = 0;

async function writeJsonObjectAtomically(path: string, value: unknown): Promise<void> {
  const tempPath = `${path}.${process.pid}.${Date.now()}.${++atomicJsonWriteCounter}.tmp`;
  try {
    await writeFile(tempPath, JSON.stringify(value, null, 2));
    await rename(tempPath, path);
  } catch (error) {
    await rm(tempPath, { force: true }).catch(() => {});
    throw error;
  }
}

async function waitForPidExit(pid: number, timeoutMs = 3000, stepMs = 50): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!isPidAlive(pid)) return true;
    await sleep(stepMs);
  }
  return !isPidAlive(pid);
}

const cwd = resolve(argValue('--cwd', process.cwd()));
const notifyScript = resolve(argValue('--notify-script', join(cwd, 'dist', 'scripts', 'notify-hook.js')));
const runOnce = process.argv.includes('--once');
const authorityOnly = process.argv.includes('--authority-only');
// Keep fallback control-plane ticks comfortably below the default dispatch
// ack budget so leaderless team dispatch + stale-alert recovery do not feel
// laggy between native notify-hook turns.
const pollMs = Math.max(50, asNumber(argValue('--poll-ms', '250'), 250));
const idleMaxPollMs = Math.max(
  pollMs,
  asNumber(argValue('--idle-max-poll-ms', process.env.OMX_NOTIFY_FALLBACK_IDLE_MAX_POLL_MS || '1000'), 1000),
);
// Directory events are primary; this repairs missed events and date-directory changes.
const rolloutDiscoveryIntervalMs = Math.max(
  pollMs,
  asNumber(argValue('--discovery-interval-ms', '60000'), 60_000),
);
const rolloutDiscoveryNamedEventCooldownMs = 250;
const rolloutDiscoveryFilenameLessEventCooldownMs = 5_000;
const trackedFileFilenameLessEventCooldownMs = 1_000;
// File events are also primary; this catches changes if the OS watcher drops one.
const trackedFileReconcileIntervalMs = 30_000;
const rolloutWatcherRetryIntervalMs = 5_000;
const parentPid = Math.trunc(asNumber(argValue('--parent-pid', String(process.ppid || 0)), process.ppid || 0));
const startedAt = Date.now();
const fileWindowMs = runOnce ? 15000 : 30000;
const defaultMaxLifetimeMs = 6 * 60 * 60 * 1000;
const requestedMaxLifetimeMs = asNumber(
  argValue('--max-lifetime-ms', process.env.OMX_NOTIFY_FALLBACK_MAX_LIFETIME_MS || String(defaultMaxLifetimeMs)),
  defaultMaxLifetimeMs,
);
const configuredMaxLifetimeMs = Number.isSafeInteger(requestedMaxLifetimeMs) && requestedMaxLifetimeMs > 0
  ? requestedMaxLifetimeMs
  : defaultMaxLifetimeMs;
const maxLifetimeMs = runOnce ? 0 : Math.max(pollMs, configuredMaxLifetimeMs);
const authorityLifetimeMs = runOnce
  ? NOTIFY_FALLBACK_LEASE_MS
  : Math.min(Math.max(pollMs, configuredMaxLifetimeMs), 24 * 60 * 60 * 1000);
const authorityDeadlineAtMs = startedAt + authorityLifetimeMs;

const runtimeRoot = resolve(process.env.OMX_ROOT || process.env.OMX_STATE_ROOT || cwd);
const omxDir = join(runtimeRoot, '.omx');
const logsDir = join(omxDir, 'logs');
const stateDir = getBaseStateDir(cwd);
const watcherStateDir = stateDir;
const statePath = join(watcherStateDir, 'notify-fallback-state.json');
const pidFilePath = resolve(argValue('--pid-file', join(watcherStateDir, 'notify-fallback.pid')));
const launcherManagedPidFile = process.argv.includes('--launcher-managed-pid-file');
let standalonePidRecord: string | undefined;
const logPath = join(logsDir, `notify-fallback-${new Date().toISOString().split('T')[0]}.jsonl`);
const logRotatePath = `${logPath}.1`;
const logLockPath = `${logPath}.lock`;
const defaultMaxLogBytes = 10 * 1024 * 1024;
const maxLogBytes = Math.max(
  0,
  asNumber(argValue('--log-max-bytes', process.env.OMX_NOTIFY_FALLBACK_LOG_MAX_BYTES || String(defaultMaxLogBytes)), defaultMaxLogBytes),
);
const ralphSteerTimestampPath = join(stateDir, 'ralph-last-steer-at');
const ralphSteerLockPath = join(stateDir, 'ralph-continue-steer.lock');
const watcherOwnerToken = `${process.pid}-${startedAt}-${Math.random().toString(36).slice(2, 10)}`;
const RALPH_CONTINUE_TEXT = 'Ralph loop active continue';
const RALPH_CONTINUE_CADENCE_MS = 60_000;
const RALPH_STEER_LOCK_STALE_MS = 30_000;
const RALPH_TERMINAL_PHASES = new Set(['blocked_on_user', 'complete', 'failed', 'cancelled']);
const RALPH_STARTING_PHASE_TIMEOUT_MS = RALPH_CONTINUE_CADENCE_MS * 2;
const QUIET_ONCE_EVENT_TYPES = new Set(['watcher_start', 'watcher_once_complete']);

interface WatcherFileMeta {
  threadId: string;
  offset: number;
  size: number;
  partial: string;
  decoder: StringDecoder;
}

interface RalphContinueSteerState {
  enabled: boolean;
  cadence_ms: number;
  message: string;
  active: boolean;
  last_state_check_at: string | null;
  last_sent_at: string;
  cooldown_anchor_at: string;
  last_reason: string;
  last_error: string | null;
  state_path: string;
  pane_id: string;
  pane_current_command: string;
  pane_start_command: string;
  current_phase: string;
  subagent_session_id: string;
  active_subagent_thread_ids: string[];
  shared_timestamp_path: string;
  shared_last_sent_at: string;
  singleton_lock_path: string;
}

interface PidFileRecord extends WatcherPidRecord {
  parent_pid?: number;
  cwd?: string;
  max_lifetime_ms?: number;
  owner_token?: string;
}

interface RalphSteerLockRecord {
  pid: number;
  acquired_at: string;
}

interface DispatchDrainState {
  leader_only: boolean;
  last_tick_at: string | null;
  last_result: unknown;
  last_error: string | null;
}

interface LeaderNudgeState {
  enabled: boolean;
  leader_only: boolean;
  stale_threshold_ms: number | null;
  precomputed_leader_stale: boolean | null;
  last_tick_at: string | null;
  last_error: string | null;
}

interface ParentGuardState {
  reason: string;
  state_path: string;
  current_phase: string;
  team_name?: string;
  pane_count?: number;
}

interface AuthorityBackoffState {
  active: boolean;
  reason: string;
  primary_pid: number | null;
  primary_last_tick_at: string;
  freshness_ms: number | null;
  threshold_ms: number | null;
}

interface ActiveTeamResult {
  active: boolean;
  reason: string;
  path: string;
  state: Record<string, unknown> | null;
  team_name: string;
  pane_count: number;
  tmux_session?: string;
  team_config_path?: string;
  team_config?: Record<string, unknown> | null;
  team_phase_path?: string;
  team_phase_state?: TeamPhaseState | Record<string, unknown> | null;
}

interface FallbackAutoNudgeState {
  enabled: boolean;
  stall_ms: number;
  last_tick_at: string | null;
  last_turn_at: string;
  last_turn_count: number | null;
  last_message: string;
  last_reason: string;
  last_error: string | null;
  last_nudged_signature: string;
  last_nudged_at: string;
}

interface AdaptivePollState {
  enabled: boolean;
  base_ms: number;
  max_ms: number;
  current_ms: number;
  idle_streak: number;
  last_tick_at: string | null;
  last_activity_at: string | null;
  last_activity_reason: string;
}

interface CycleActivitySummary {
  active: boolean;
  reason: string;
  interactive_suppressed?: boolean;
}

const fileState = new Map<string, WatcherFileMeta>();
const seenTurnKeys = new Set<string>();
let rolloutDiscoveryScanCount = 0;
let lastRolloutDiscoveryAt: string | null = null;
let lastRolloutDiscoveryAtMs = 0;
let rolloutDiscoveryPending = true;
let rolloutDiscoveryPendingAtMs = 0;
let includeRecentRolloutEventsOnNextDiscovery = false;
let lastTrackedFileReconcileAtMs = startedAt;
let trackedFileCheckCount = 0;
let rolloutDirectoryFilenameLessEventCount = 0;
let lastFilenameLessFileCheckAtMs = 0;
const dirtyTrackedFiles = new Set<string>();
const knownRolloutPaths = new Set<string>();
const newRolloutPaths = new Set<string>();
const filenameLessDirtyDirectories = new Set<string>();
const rolloutDirectoryWatchers = new Map<string, FSWatcher>();
const rolloutDirectoryWatchErrors = new Map<string, string>();
let rolloutDirectoryWatcherRetryAtMs = 0;
let stopping = false;
let shutdownPromise: Promise<void> | null = null;
let activeNotifyHookChild: ChildProcess | null = null;
let activeNotifyHookClose: Promise<{ status: number | null; signal: string | null }> | null = null;
let activeNotifyHookTermination: Promise<boolean> | null = null;
let activeDeliveryPromise: Promise<unknown> | null = null;
async function terminateActiveNotifyHookChild(): Promise<boolean> {
  if (activeNotifyHookTermination) return activeNotifyHookTermination;
  const child = activeNotifyHookChild;
  const close = activeNotifyHookClose;
  if (!child || !close) return true;
  activeNotifyHookTermination = (async () => {
    child.kill('SIGTERM');
    const termResult = await Promise.race([close.then(() => true), sleep(1_000).then(() => false)]);
    if (termResult) return true;
    child.kill('SIGKILL');
    return Promise.race([close.then(() => true), sleep(2_000).then(() => false)]);
  })();
  try {
    return await activeNotifyHookTermination;
  } finally {
    activeNotifyHookTermination = null;
  }
}
const dispatchTickMax = Math.max(1, asNumber(argValue('--dispatch-max-per-tick', '5'), 5));
let dispatchDrainRuns = 0;
let lastDispatchDrain: DispatchDrainState = {
  leader_only: safeString(process.env.OMX_TEAM_WORKER || '').trim() === '',
  last_tick_at: null,
  last_result: null,
  last_error: null,
};
let leaderNudgeRuns = 0;
let lastLeaderNudge: LeaderNudgeState = {
  enabled: true,
  leader_only: safeString(process.env.OMX_TEAM_WORKER || '').trim() === '',
  stale_threshold_ms: null,
  precomputed_leader_stale: null,
  last_tick_at: null,
  last_error: null,
};
let lastRalphContinueSteer: RalphContinueSteerState = {
  enabled: true,
  cadence_ms: RALPH_CONTINUE_CADENCE_MS,
  message: RALPH_CONTINUE_TEXT,
  active: false,
  last_state_check_at: null,
  last_sent_at: '',
  cooldown_anchor_at: '',
  last_reason: 'init',
  last_error: null,
  state_path: '',
  pane_id: '',
  pane_current_command: '',
  pane_start_command: '',
  current_phase: '',
  subagent_session_id: '',
  active_subagent_thread_ids: [],
  shared_timestamp_path: ralphSteerTimestampPath,
  shared_last_sent_at: '',
  singleton_lock_path: ralphSteerLockPath,
};
let lastParentGuard: ParentGuardState = {
  reason: '',
  state_path: '',
  current_phase: '',
};
let lastAuthorityBackoff: AuthorityBackoffState = {
  active: false,
  reason: '',
  primary_pid: null,
  primary_last_tick_at: '',
  freshness_ms: null,
  threshold_ms: null,
};
const AUTO_NUDGE_STALL_MS = Math.max(
  pollMs,
  asNumber(process.env.OMX_NOTIFY_FALLBACK_AUTO_NUDGE_STALL_MS || '5000', 5000),
);
// A declined turn is re-checked after this long: pane readiness and nudge TTL are transient.
const AUTO_NUDGE_TURN_RECHECK_MS = 60_000;
let evaluatedAutoNudgeTurn: { key: string; reason: string; at: number } | null = null;
let lastFallbackAutoNudge: FallbackAutoNudgeState = {
  enabled: true,
  stall_ms: AUTO_NUDGE_STALL_MS,
  last_tick_at: null,
  last_turn_at: '',
  last_turn_count: null,
  last_message: '',
  last_reason: 'init',
  last_error: null,
  last_nudged_signature: '',
  last_nudged_at: '',
};
const DELIVERY_COMPACTION_INTERVAL_MS = 60 * 60 * 1000;
let lastDeliveryCompactionAt = 0;
let adaptivePollState: AdaptivePollState = {
  enabled: true,
  base_ms: pollMs,
  max_ms: idleMaxPollMs,
  current_ms: pollMs,
  idle_streak: 0,
  last_tick_at: null,
  last_activity_at: null,
  last_activity_reason: 'init',
};

function shouldSuppressEventLog(event: Record<string, unknown>): boolean {
  const eventType = safeString(event.type).trim();
  return runOnce && QUIET_ONCE_EVENT_TYPES.has(eventType);
}

async function acquireLogLock(timeoutMs = 1000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      await mkdir(logLockPath, { recursive: false });
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException | null)?.code !== 'EEXIST') return false;
      const lockStat = await stat(logLockPath).catch(() => null);
      if (lockStat && Date.now() - lockStat.mtimeMs > 5000) {
        await rm(logLockPath, { recursive: true, force: true }).catch(() => {});
        continue;
      }
      await sleep(10);
    }
  }
  return false;
}

async function releaseLogLock(): Promise<void> {
  await rm(logLockPath, { recursive: true, force: true }).catch(() => {});
}

async function rotateLogIfNeeded(nextEntryBytes: number): Promise<void> {
  if (maxLogBytes <= 0) return;
  const currentStat = await stat(logPath).catch(() => null);
  if (!currentStat || currentStat.size + nextEntryBytes <= maxLogBytes) return;
  await unlink(logRotatePath).catch(() => {});
  await rename(logPath, logRotatePath).catch(() => {});
}

async function eventLog(event: Record<string, unknown>): Promise<void> {
  if (shouldSuppressEventLog(event)) return;
  const line = `${JSON.stringify({ timestamp: new Date().toISOString(), ...event })}\n`;
  await mkdir(dirname(logPath), { recursive: true }).catch(() => {});
  const locked = await acquireLogLock();
  if (!locked) return;
  try {
    await rotateLogIfNeeded(Buffer.byteLength(line));
    await appendFile(logPath, line);
  } catch {
    // best effort only
  } finally {
    await releaseLogLock();
  }
}

function shouldLogLeaderNudgeTick(reason: string): boolean {
  return reason === 'leader_nudge_checked' || reason === 'leader_nudge_failed';
}

function nextIdlePollMs(currentMs: number): number {
  return Math.min(idleMaxPollMs, Math.max(pollMs, currentMs * 2));
}

function updateAdaptivePollState(summary: CycleActivitySummary): number {
  const nowIso = new Date().toISOString();
  if (summary.active) {
    adaptivePollState = {
      ...adaptivePollState,
      enabled: true,
      base_ms: pollMs,
      max_ms: idleMaxPollMs,
      current_ms: pollMs,
      idle_streak: 0,
      last_tick_at: nowIso,
      last_activity_at: nowIso,
      last_activity_reason: summary.reason,
    };
    return adaptivePollState.current_ms;
  }

  const nextMs = nextIdlePollMs(adaptivePollState.current_ms);
  adaptivePollState = {
    ...adaptivePollState,
    enabled: true,
    base_ms: pollMs,
    max_ms: idleMaxPollMs,
    current_ms: nextMs,
    idle_streak: adaptivePollState.idle_streak + 1,
    last_tick_at: nowIso,
    last_activity_reason: summary.reason,
  };
  return adaptivePollState.current_ms;
}

function shouldLogDispatchDrainTick(result: unknown): boolean {
  if (!result || typeof result !== 'object') return false;
  const record = result as Record<string, unknown>;
  const processed = asNumber(record.processed as string | number | undefined, 0);
  const activeSkipped = asNumber(record.active_skipped as string | number | undefined, 0);
  const failed = asNumber(record.failed as string | number | undefined, 0);
  // Ignored terminal/foreign-transport entries are steady-state idleness;
  // only skipped work that can still be dispatched keeps the watcher active.
  if (processed > 0 || activeSkipped > 0 || failed > 0) return true;
  const reason = safeString(record.reason).trim();
  return reason !== '' && reason !== 'worker_context';
}

function normalizeRalphContinueSteerState(raw: Record<string, unknown> | null | undefined): RalphContinueSteerState {
  if (!raw || typeof raw !== 'object') return { ...lastRalphContinueSteer };
  return {
    enabled: raw.enabled !== false,
    cadence_ms: Number.isFinite(raw.cadence_ms) && (raw.cadence_ms as number) > 0 ? raw.cadence_ms as number : RALPH_CONTINUE_CADENCE_MS,
    message: safeString(raw.message) || RALPH_CONTINUE_TEXT,
    active: raw.active === true,
    last_state_check_at: safeString(raw.last_state_check_at) || null,
    last_sent_at: safeString(raw.last_sent_at),
    cooldown_anchor_at: safeString(raw.cooldown_anchor_at),
    last_reason: safeString(raw.last_reason) || 'init',
    last_error: safeString(raw.last_error) || null,
    state_path: safeString(raw.state_path),
    pane_id: safeString(raw.pane_id),
    pane_current_command: safeString(raw.pane_current_command),
    pane_start_command: safeString(raw.pane_start_command),
    current_phase: safeString(raw.current_phase),
    subagent_session_id: safeString(raw.subagent_session_id),
    active_subagent_thread_ids: Array.isArray(raw.active_subagent_thread_ids)
      ? raw.active_subagent_thread_ids.map((value) => safeString(value).trim()).filter(Boolean)
      : [],
    shared_timestamp_path: safeString(raw.shared_timestamp_path) || ralphSteerTimestampPath,
    shared_last_sent_at: safeString(raw.shared_last_sent_at),
    singleton_lock_path: safeString(raw.singleton_lock_path) || ralphSteerLockPath,
  };
}

function hasRalphTerminalState(raw: Record<string, unknown> | null | undefined): boolean {
  if (!raw || typeof raw !== 'object') return true;
  if (raw.active !== true) return true;
  if (!shouldContinueRun(raw)) return true;
  const phase = safeString(raw.current_phase).trim().toLowerCase();
  if (phase && RALPH_TERMINAL_PHASES.has(phase)) return true;
  if (isStaleRalphStartingPhase(raw)) return true;
  if (safeString(raw.completed_at).trim()) return true;
  return false;
}

function isStaleRalphStartingPhase(raw: Record<string, unknown>): boolean {
  const phase = safeString(raw.current_phase).trim().toLowerCase();
  if (phase !== 'starting') return false;
  const reference = parseIsoMillis(safeString(raw.last_turn_at)) ?? parseIsoMillis(safeString(raw.started_at));
  if (reference === null) return false;
  return Date.now() - reference > RALPH_STARTING_PHASE_TIMEOUT_MS;
}

async function loadPersistedWatcherState(): Promise<void> {
  const persisted = await readFile(statePath, 'utf-8')
    .then((content) => JSON.parse(content) as Record<string, unknown>)
    .catch(() => null);
  lastRalphContinueSteer = normalizeRalphContinueSteerState(persisted?.ralph_continue_steer as Record<string, unknown> | null | undefined);
  const persistedAutoNudge = persisted?.fallback_auto_nudge as Record<string, unknown> | null | undefined;
  if (persistedAutoNudge && typeof persistedAutoNudge === 'object') {
    lastFallbackAutoNudge = {
      enabled: persistedAutoNudge.enabled !== false,
      stall_ms: Number.isFinite(persistedAutoNudge.stall_ms) && (persistedAutoNudge.stall_ms as number) > 0
        ? persistedAutoNudge.stall_ms as number
        : AUTO_NUDGE_STALL_MS,
      last_tick_at: safeString(persistedAutoNudge.last_tick_at) || null,
      last_turn_at: safeString(persistedAutoNudge.last_turn_at),
      last_turn_count: Number.isFinite(persistedAutoNudge.last_turn_count) ? persistedAutoNudge.last_turn_count as number : null,
      last_message: safeString(persistedAutoNudge.last_message),
      last_reason: safeString(persistedAutoNudge.last_reason) || 'init',
      last_error: safeString(persistedAutoNudge.last_error) || null,
      last_nudged_signature: safeString(persistedAutoNudge.last_nudged_signature),
      last_nudged_at: safeString(persistedAutoNudge.last_nudged_at),
    };
  }
  const persistedAdaptivePoll = persisted?.adaptive_poll as Record<string, unknown> | null | undefined;
  if (persistedAdaptivePoll && typeof persistedAdaptivePoll === 'object') {
    adaptivePollState = {
      enabled: persistedAdaptivePoll.enabled !== false,
      base_ms: pollMs,
      max_ms: idleMaxPollMs,
      current_ms: Math.min(idleMaxPollMs, Math.max(pollMs, asNumber(persistedAdaptivePoll.current_ms as string | number | undefined, pollMs))),
      idle_streak: Math.max(0, Math.trunc(asNumber(persistedAdaptivePoll.idle_streak as string | number | undefined, 0))),
      last_tick_at: safeString(persistedAdaptivePoll.last_tick_at) || null,
      last_activity_at: safeString(persistedAdaptivePoll.last_activity_at) || null,
      last_activity_reason: safeString(persistedAdaptivePoll.last_activity_reason) || 'init',
    };
  }
}

interface CycleSessionScope {
  session: SessionState | null;
  scopedDirs: string[];
}

async function resolveCycleSessionScope(): Promise<CycleSessionScope> {
  const session = await readSessionState(cwd).catch(() => null);
  return {
    session,
    scopedDirs: resolveScopedStateDirsForSession(stateDir, session),
  };
}

interface CycleHudState {
  scoped: Record<string, unknown> | null;
  forLeader: Record<string, unknown> | null;
}

async function resolveCycleHudState(cycleScope?: CycleSessionScope): Promise<CycleHudState | undefined> {
  if (!cycleScope) return undefined;
  const scoped = await readScopedJsonIfExists(
    stateDir,
    'hud-state.json',
    undefined,
    null,
    { candidateDirs: cycleScope.scopedDirs },
  ) as Record<string, unknown> | null;
  if (scoped !== null) return { scoped, forLeader: scoped };
  const rootHudPath = join(stateDir, 'hud-state.json');
  if (!existsSync(rootHudPath)) return { scoped: null, forLeader: null };
  const root = await readFile(rootHudPath, 'utf-8')
    .then((content) => JSON.parse(content) as Record<string, unknown>)
    .catch(() => null);
  return { scoped: null, forLeader: root };
}

interface ActiveModeResult {
  active: boolean;
  reason: string;
  path: string;
  state: Record<string, unknown> | null;
}

async function resolveActiveModeState(mode: string, cycleScope?: CycleSessionScope): Promise<ActiveModeResult> {
  const candidateDirs: string[] = [];
  let currentSessionId = '';
  let currentSessionIsLive = false;
  const session = cycleScope ? cycleScope.session : await readSessionState(cwd);
  if (session?.session_id) {
    if (isSessionStateAuthoritativeForCwd(session, cwd)) {
      currentSessionId = normalizeValidSessionId(session.session_id);
      currentSessionIsLive = currentSessionId !== '' && !isSessionStale(session);
    }
    if (currentSessionId && currentSessionIsLive) {
      candidateDirs.push(join(stateDir, 'sessions', currentSessionId));
    }
  }
  if (!candidateDirs.includes(stateDir)) candidateDirs.push(stateDir);

  for (const dir of candidateDirs) {
    if (mode === 'ralph' && dir === stateDir && currentSessionId) {
      return {
        active: false,
        reason: currentSessionIsLive ? 'blocked_by_current_session' : 'stale_current_session',
        path: '',
        state: null,
      };
    }

    const path = join(dir, `${mode}-state.json`);
    if (!existsSync(path)) continue;
    const parsed = await readFile(path, 'utf-8')
      .then((content) => JSON.parse(content) as Record<string, unknown>)
      .catch(() => null);
    if (!parsed || typeof parsed !== 'object') continue;
    if (mode === 'ralph' && dir !== stateDir && isStaleRalphStartingPhase(parsed)) {
      return {
        active: false,
        reason: 'starting_stale',
        path,
        state: parsed,
      };
    }
    if (hasRalphTerminalState(parsed)) {
      return {
        active: false,
        reason: 'terminal',
        path,
        state: parsed,
      };
    }
    return {
      active: true,
      reason: 'active',
      path,
      state: parsed,
    };
  }

  return {
    active: false,
    reason: 'cleared',
    path: '',
    state: null,
  };
}

async function resolveActiveRalphState(cycleScope?: CycleSessionScope): Promise<ActiveModeResult> {
  return resolveActiveModeState('ralph', cycleScope);
}

const ACTIVE_TEAM_PANE_PROBE_CACHE_TTL_MS = 5_000;
const activeTeamPaneProbeCache = new Map<string, { checkedAt: number; status: { alive: boolean; paneCount: number } }>();

async function probeActiveTeamPaneStatus(
  tmuxSession: string,
  workerPaneIds: string[],
): Promise<{ alive: boolean; paneCount: number }> {
  const key = `${tmuxSession}\0${workerPaneIds.join('\0')}`;
  const now = Date.now();
  for (const [cachedKey, entry] of activeTeamPaneProbeCache) {
    if (now - entry.checkedAt >= ACTIVE_TEAM_PANE_PROBE_CACHE_TTL_MS) activeTeamPaneProbeCache.delete(cachedKey);
  }
  const cached = activeTeamPaneProbeCache.get(key);
  if (cached) return cached.status;
  const status = await checkWorkerPanesAlive(tmuxSession, workerPaneIds as any);
  activeTeamPaneProbeCache.set(key, { checkedAt: Date.now(), status });
  return status;
}

async function resolveActiveTeamState(cycleScope?: CycleSessionScope): Promise<ActiveTeamResult> {
  const candidateDirs: string[] = [];
  let currentSessionId = '';
  let currentSessionIsLive = false;
  const session = cycleScope ? cycleScope.session : await readSessionState(cwd);
  if (session?.session_id) {
    currentSessionId = normalizeValidSessionId(session.session_id);
    currentSessionIsLive = currentSessionId !== '' && !isSessionStale(session);
    if (currentSessionId && currentSessionIsLive) {
      candidateDirs.push(join(stateDir, 'sessions', currentSessionId));
    }
  }
  if (!candidateDirs.includes(stateDir)) candidateDirs.push(stateDir);

  for (const dir of candidateDirs) {
    if (dir === stateDir && currentSessionId) {
      continue;
    }

    const path = join(dir, 'team-state.json');
    if (!existsSync(path)) continue;
    const parsed = await readFile(path, 'utf-8')
      .then((content) => JSON.parse(content) as Record<string, unknown>)
      .catch(() => null);
    if (!parsed || typeof parsed !== 'object' || parsed.active !== true) continue;

    const teamName = normalizeValidTeamName(parsed.team_name);
    if (!teamName) continue;

    const teamConfigDir = join(stateDir, 'team', teamName);
    const phasePath = join(teamConfigDir, 'phase.json');
    const phaseState = existsSync(phasePath)
      ? await readFile(phasePath, 'utf-8')
        .then((content) => JSON.parse(content) as Record<string, unknown>)
        .catch(() => null)
      : null;
    const phase = safeString(phaseState?.current_phase).trim();
    if (phase && isTerminalPhase(phase)) continue;

    const manifestPath = join(teamConfigDir, 'manifest.v2.json');
    const configPath = join(teamConfigDir, 'config.json');
    const teamConfigPath = existsSync(manifestPath) ? manifestPath : configPath;
    const teamConfig = existsSync(teamConfigPath)
      ? await readFile(teamConfigPath, 'utf-8')
        .then((content) => JSON.parse(content) as Record<string, unknown>)
        .catch(() => null)
      : null;
    const tmuxSession = safeString(teamConfig?.tmux_session).trim();
    if (!tmuxSession) continue;

    const workers = Array.isArray(teamConfig?.workers) ? teamConfig.workers as Array<Record<string, unknown>> : [];
    const workerPaneIds: string[] = workers
      .map((worker) => safeString(worker?.pane_id).trim())
      .filter(Boolean);
    const paneStatus = await probeActiveTeamPaneStatus(tmuxSession, workerPaneIds);
    if (!paneStatus.alive) continue;

    return {
      active: true,
      reason: 'active',
      path,
      state: parsed,
      team_name: teamName,
      pane_count: paneStatus.paneCount,
      tmux_session: tmuxSession,
      team_config_path: teamConfigPath,
      team_config: teamConfig,
      team_phase_path: phasePath,
      team_phase_state: phaseState,
    };
  }

  const canonicalFallbackTeams = await listNotifyCanonicalActiveTeams(cwd, currentSessionId).catch(() => []);
  for (const team of canonicalFallbackTeams) {
    const teamName = normalizeValidTeamName(team.teamName);
    if (!teamName) continue;
    const teamConfigDir = join(stateDir, 'team', teamName);
    const manifestPath = join(teamConfigDir, 'manifest.v2.json');
    const configPath = join(teamConfigDir, 'config.json');
    const teamConfigPath = existsSync(manifestPath) ? manifestPath : configPath;
    const teamConfig = existsSync(teamConfigPath)
      ? await readFile(teamConfigPath, 'utf-8')
        .then((content) => JSON.parse(content) as Record<string, unknown>)
        .catch(() => null)
      : null;
    const tmuxSession = safeString(teamConfig?.tmux_session).trim();
    if (!tmuxSession) continue;

    const workers = Array.isArray(teamConfig?.workers) ? teamConfig.workers as Array<Record<string, unknown>> : [];
    const workerPaneIds: string[] = workers
      .map((worker) => safeString(worker?.pane_id).trim())
      .filter(Boolean);
    const paneStatus = await probeActiveTeamPaneStatus(tmuxSession, workerPaneIds);
    if (!paneStatus.alive) continue;

    return {
      active: true,
      reason: team.source,
      path: team.path,
      state: {
        active: true,
        team_name: teamName,
        current_phase: team.phase,
      },
      team_name: teamName,
      pane_count: paneStatus.paneCount,
      tmux_session: tmuxSession,
      team_phase_path: join(stateDir, 'team', teamName, 'phase.json'),
      team_phase_state: team.phaseState,
    };
  }

  if (currentSessionId) {
    return {
      active: false,
      reason: currentSessionIsLive ? 'blocked_by_current_session' : 'stale_current_session',
      path: '',
      state: null,
      team_name: '',
      pane_count: 0,
    };
  }

  return {
    active: false,
    reason: 'cleared',
    path: '',
    state: null,
    team_name: '',
    pane_count: 0,
  };
}

interface RalphContinuePaneBinding {
  paneId: string;
  panePid: number;
  sessionName: string;
  sessionId: string;
  windowId: string;
  paneOwnerId: string;
  paneCurrentCommand: string;
  paneStartCommand: string;
}

function isSafeRalphAuthorityValue(value: string): boolean {
  return /^[A-Za-z0-9_./:+@%=-]+(?: [A-Za-z0-9_./:+@%=-]+)*$/.test(value);
}

function parseRalphContinuePaneBinding(state: Record<string, unknown> | null): RalphContinuePaneBinding | null {
  const paneId = safeString(state?.tmux_pane_id).trim();
  const panePid = parsePositivePid(state?.tmux_pane_pid);
  const sessionName = safeString(state?.tmux_session_name).trim();
  const sessionId = safeString(state?.tmux_session_id).trim();
  const windowId = safeString(state?.tmux_window_id).trim();
  const paneOwnerId = safeString(state?.tmux_pane_owner_id).trim();
  const paneCurrentCommand = safeString(state?.tmux_pane_current_command).trim();
  const paneStartCommand = safeString(state?.tmux_pane_start_command).trim();
  if (!/^%[0-9]+$/.test(paneId) || panePid === null || !sessionName || !/^\$[0-9]+$/.test(sessionId)
    || !/^@[0-9]+$/.test(windowId) || !paneOwnerId) return null;
  if (!isSafeRalphAuthorityValue(sessionName) || !isSafeRalphAuthorityValue(paneOwnerId)
    || !isSafeRalphAuthorityValue(paneCurrentCommand) || !isSafeRalphAuthorityValue(paneStartCommand)
    || isPaneRunningShell(paneCurrentCommand)) return null;
  if (paneOwnerId.startsWith('team:')) return null;
  return { paneId, panePid, sessionName, sessionId, windowId, paneOwnerId, paneCurrentCommand, paneStartCommand };
}

function ralphInputAuthorityCondition(binding: RalphContinuePaneBinding): string {
  return `#{&&:#{==:#{pane_id},${binding.paneId}},#{&&:#{==:#{pane_dead},0},#{&&:#{==:#{pane_pid},${binding.panePid}},#{&&:#{==:#{session_name},${binding.sessionName}},#{&&:#{==:#{session_id},${binding.sessionId}},#{&&:#{==:#{window_id},${binding.windowId}},#{&&:#{==:#{${OMX_RALPH_PANE_OWNER_OPTION}},${binding.paneOwnerId}},#{&&:#{==:#{pane_current_command},${binding.paneCurrentCommand}},#{==:#{pane_start_command},${binding.paneStartCommand}}}}}}}}}}`;
}

async function emitRalphContinueSteer(binding: RalphContinuePaneBinding, message: string): Promise<void> {
  const markedText = `${normalizeTmuxLiteralLinebreaks(message)} ${DEFAULT_MARKER}`;
  const sendKeys = (args: string[], failure: string): void => {
    const receipt = `__omx_ralph_input_${Math.random().toString(36).slice(2)}__`;
    // Single quotes protect the guarded payload; `--` keeps option-like text
    // from being parsed as send-keys flags. A literal `;` starts the receipt
    // command in tmux command-string parsing (escaped `\;` is not a separator).
    const success = `${args.map(shellEscapeSingle).join(' ')} ; display-message -p ${receipt}`;
    const denied = 'display-message -p __omx_ralph_input_denied__';
    const { result } = spawnPlatformCommandSync(
      'tmux',
      ['if-shell', '-F', '-t', binding.paneId, ralphInputAuthorityCondition(binding), success, denied],
      { encoding: 'utf-8' },
    );
    if (result.error) throw new Error(result.error.message);
    if (result.status !== 0 || safeString(result.stdout).trim() !== receipt) {
      throw new Error((result.stderr || result.stdout || '').trim() || failure);
    }
  };
  sendKeys(['send-keys', '-t', binding.paneId, '-l', '--', markedText], 'tmux send-keys failed');
  await sleep(100);
  sendKeys(['send-keys', '-t', binding.paneId, 'C-m'], 'tmux send-keys C-m failed');
  await sleep(100);
  sendKeys(['send-keys', '-t', binding.paneId, 'C-m'], 'tmux send-keys C-m failed');
}

async function readRalphSteerTimestamp(): Promise<string> {
  return readFile(ralphSteerTimestampPath, 'utf-8')
    .then((content) => safeString(content).trim())
    .catch(() => '');
}

async function writeRalphSteerTimestamp(nowIso: string): Promise<void> {
  await mkdir(dirname(ralphSteerTimestampPath), { recursive: true }).catch(() => {});
  const tempPath = `${ralphSteerTimestampPath}.${process.pid}.tmp`;
  await writeFile(tempPath, `${nowIso}\n`, 'utf-8');
  await rename(tempPath, ralphSteerTimestampPath);
}

async function readRalphSteerLock(path: string): Promise<RalphSteerLockRecord | null> {
  const raw = await readFile(path, 'utf-8').catch(() => '');
  if (!raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const pid = parsePositivePid(parsed.pid);
    const acquiredAt = safeString(parsed.acquired_at).trim();
    if (pid === null || !acquiredAt) return null;
    return { pid, acquired_at: acquiredAt };
  } catch {
    return null;
  }
}

const RALPH_STEER_LOCK_MAX_RETRIES = 5;

async function withRalphSteerLock<T>(task: () => Promise<T>): Promise<T | null> {
  await mkdir(dirname(ralphSteerLockPath), { recursive: true }).catch(() => {});

  let acquired = false;
  for (let attempt = 0; attempt < RALPH_STEER_LOCK_MAX_RETRIES; attempt++) {
    let handle;
    try {
      handle = await open(ralphSteerLockPath, 'wx');
      const payload: RalphSteerLockRecord = {
        pid: process.pid,
        acquired_at: new Date().toISOString(),
      };
      await handle.writeFile(JSON.stringify(payload, null, 2));
      acquired = true;
      break;
    } catch (error) {
      const code = error !== null && typeof error === 'object' ? (error as NodeJS.ErrnoException).code : '';
      if (code !== 'EEXIST') throw error;
      const existing = await readRalphSteerLock(ralphSteerLockPath);
      const lockAgeMs = parseIsoMillis(existing?.acquired_at) ?? 0;
      const stale = existing !== null
        && (!isPidAlive(existing.pid) || (lockAgeMs > 0 && Date.now() - lockAgeMs > RALPH_STEER_LOCK_STALE_MS));
      if (stale) {
        await unlink(ralphSteerLockPath).catch(() => {});
        continue;
      }
      lastRalphContinueSteer.last_reason = 'global_lock_busy';
      return null;
    } finally {
      await handle?.close().catch(() => {});
    }
  }

  if (!acquired) {
    lastRalphContinueSteer.last_reason = 'global_lock_exhausted';
    return null;
  }

  try {
    return await task();
  } finally {
    const existing = await readRalphSteerLock(ralphSteerLockPath);
    if (existing?.pid === process.pid) {
      await unlink(ralphSteerLockPath).catch(() => {});
    }
  }
}

interface RalphProgressGateResult {
  allow: boolean;
  reason: string;
  progress_at: string;
  subagent_session_id?: string;
  active_subagent_thread_ids?: string[];
}

async function readRalphProgressGate(
  activeRalphState: Record<string, unknown> | null,
  now: number,
): Promise<RalphProgressGateResult> {
  const subagentSessionId = safeString(activeRalphState?.owner_codex_session_id).trim();
  if (subagentSessionId) {
    const summary = await readSubagentSessionSummary(cwd, subagentSessionId, {
      now: new Date(now),
      activeWindowMs: DEFAULT_SUBAGENT_ACTIVE_WINDOW_MS,
    });
    if ((summary?.activeSubagentThreadIds.length ?? 0) > 0) {
      return {
        allow: false,
        reason: 'subagents_active',
        progress_at: '',
        subagent_session_id: subagentSessionId,
        active_subagent_thread_ids: summary?.activeSubagentThreadIds ?? [],
      };
    }
  }

  const hudState = await readScopedJsonIfExists(stateDir, 'hud-state.json', undefined, null);
  if (!hudState || typeof hudState !== 'object') {
    return { allow: false, reason: 'progress_missing', progress_at: '', subagent_session_id: subagentSessionId };
  }

  const progressAt = safeString(hudState.last_progress_at).trim();
  if (!progressAt) {
    return { allow: false, reason: 'progress_missing', progress_at: '', subagent_session_id: subagentSessionId };
  }

  const progressMs = parseIsoMillis(progressAt);
  if (progressMs === null) {
    return { allow: false, reason: 'progress_invalid', progress_at: progressAt, subagent_session_id: subagentSessionId };
  }

  if (now - progressMs < RALPH_CONTINUE_CADENCE_MS) {
    return { allow: false, reason: 'progress_fresh', progress_at: progressAt, subagent_session_id: subagentSessionId };
  }

  return { allow: true, reason: 'progress_stale', progress_at: progressAt, subagent_session_id: subagentSessionId };
}

function shouldSkipRalphContinue(now: number, candidateIso: string): { skip: boolean; reason: string; anchorMs: number; anchorIso: string } {
  const sharedMs = parseIsoMillis(candidateIso);
  const localMs = parseIsoMillis(lastRalphContinueSteer.last_sent_at);
  const startupAnchorIso = lastRalphContinueSteer.cooldown_anchor_at;
  const startupAnchorMs = parseIsoMillis(startupAnchorIso);
  const startupCooldown = sharedMs === null && localMs === null && startupAnchorMs !== null;
  const anchorMs = sharedMs ?? localMs ?? startupAnchorMs ?? 0;
  const anchorIso = sharedMs !== null
    ? candidateIso
    : (localMs !== null ? lastRalphContinueSteer.last_sent_at : startupAnchorIso);
  return {
    skip: anchorMs > 0 && now - anchorMs < RALPH_CONTINUE_CADENCE_MS,
    reason: startupCooldown ? 'startup_cooldown' : (sharedMs !== null ? 'global_cooldown' : 'cooldown'),
    anchorMs,
    anchorIso,
  };
}

function parsePidFileRecord(raw: string): PidFileRecord | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    const pid = parsePositivePid(parsed.pid);
    if (pid === null) return null;
    return {
      pid,
      parent_pid: parsePositivePid(parsed.parent_pid) ?? undefined,
      cwd: safeString(parsed.cwd) || undefined,
      started_at: safeString(parsed.started_at) || undefined,
      launch_lineage_token: safeString(parsed.launch_lineage_token) || undefined,
      process_start_identity: safeString(parsed.process_start_identity) || undefined,
      max_lifetime_ms: asNumber(parsed.max_lifetime_ms as string | number | undefined, 0) || undefined,
      owner_token: safeString(parsed.owner_token) || undefined,
    };
  } catch {
    const pid = parsePositivePid(trimmed);
    return pid === null ? null : { pid };
  }
}

async function readPidFileRecord(path: string): Promise<PidFileRecord | null> {
  return parsePidFileRecord(await readFile(path, 'utf-8').catch(() => ''));
}

function createAuthorityBackoffState(
  reason: string,
  overrides: Partial<AuthorityBackoffState> = {},
): AuthorityBackoffState {
  return {
    active: false,
    reason,
    primary_pid: null,
    primary_last_tick_at: '',
    freshness_ms: null,
    threshold_ms: null,
    ...overrides,
  };
}

function latestWatcherTickIso(state: Record<string, unknown> | null): string {
  if (!state || typeof state !== 'object') return '';
  const candidates = [
    safeString((state.dispatch_drain as Record<string, unknown> | undefined)?.last_tick_at),
    safeString((state.leader_nudge as Record<string, unknown> | undefined)?.last_tick_at),
    safeString((state.fallback_auto_nudge as Record<string, unknown> | undefined)?.last_tick_at),
    safeString((state.ralph_continue_steer as Record<string, unknown> | undefined)?.last_state_check_at),
  ]
    .map((value) => value.trim())
    .filter(Boolean);
  let latestIso = '';
  let latestMs = -1;
  for (const candidate of candidates) {
    const parsed = parseIsoMillis(candidate);
    if (parsed === null || parsed <= latestMs) continue;
    latestMs = parsed;
    latestIso = candidate;
  }
  return latestIso;
}

async function resolveAuthorityPrimaryWatcherHealth(now = Date.now()): Promise<AuthorityBackoffState> {
  if (!authorityOnly) return createAuthorityBackoffState('not_authority');

  const existingRecord = await readPidFileRecord(pidFilePath).catch(() => null);
  if (!existingRecord) return createAuthorityBackoffState('pid_missing');
  if (existingRecord.cwd && !sameFilePath(existingRecord.cwd, cwd)) return createAuthorityBackoffState('cwd_mismatch');
  if (!isPidAlive(existingRecord.pid)) {
    return createAuthorityBackoffState('pid_stale', {
      primary_pid: existingRecord.pid,
    });
  }

  const persistedState = await readJsonObject(statePath);
  if (!persistedState) {
    return createAuthorityBackoffState('state_missing', {
      primary_pid: existingRecord.pid,
    });
  }

  const persistedPid = Math.trunc(asNumber(persistedState.pid as string | number | undefined, 0));
  if (persistedPid > 0 && persistedPid !== existingRecord.pid) {
    return createAuthorityBackoffState('state_pid_mismatch', {
      primary_pid: existingRecord.pid,
    });
  }

  const lastTickAt = latestWatcherTickIso(persistedState);
  if (!lastTickAt) {
    return createAuthorityBackoffState('tick_missing', {
      primary_pid: existingRecord.pid,
    });
  }

  const lastTickMs = parseIsoMillis(lastTickAt);
  // Idle adaptive polling stretches the primary's cycle up to effective_poll_ms;
  // judging freshness by the base poll interval marks a healthy idle watcher stale.
  const primaryPollMs = Math.max(50, asNumber(
    (persistedState.effective_poll_ms ?? persistedState.poll_ms) as string | number | undefined,
    250,
  ));
  const thresholdMs = Math.max(1_000, primaryPollMs * 4);
  if (lastTickMs === null) {
    return createAuthorityBackoffState('tick_invalid', {
      primary_pid: existingRecord.pid,
      primary_last_tick_at: lastTickAt,
      threshold_ms: thresholdMs,
    });
  }

  const freshnessMs = now - lastTickMs;
  if (freshnessMs > thresholdMs) {
    return {
      active: false,
      reason: 'tick_stale',
      primary_pid: existingRecord.pid,
      primary_last_tick_at: lastTickAt,
      freshness_ms: freshnessMs,
      threshold_ms: thresholdMs,
    };
  }

  return {
    active: true,
    reason: 'primary_watcher_healthy',
    primary_pid: existingRecord.pid,
    primary_last_tick_at: lastTickAt,
    freshness_ms: freshnessMs,
    threshold_ms: thresholdMs,
  };
}

async function runRalphContinueSteerTick(cycleScope?: CycleSessionScope): Promise<void> {
  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const activeRalph = await resolveActiveRalphState(cycleScope);
  const activePaneId = safeString(activeRalph.state?.tmux_pane_id).trim();
  lastRalphContinueSteer = {
    ...lastRalphContinueSteer,
    active: activeRalph.active,
    current_phase: safeString(activeRalph.state?.current_phase),
    last_state_check_at: nowIso,
    last_reason: activeRalph.reason,
    last_error: null,
    state_path: activeRalph.path,
    pane_id: activePaneId,
    pane_current_command: '',
    pane_start_command: '',
    subagent_session_id: safeString(activeRalph.state?.owner_codex_session_id).trim(),
    active_subagent_thread_ids: [],
    shared_timestamp_path: ralphSteerTimestampPath,
    singleton_lock_path: ralphSteerLockPath,
  };

  if (!activeRalph.active) {
    if (activeRalph.reason === 'starting_stale') {
      lastRalphContinueSteer.last_reason = 'starting_stale';
    }
    return;
  }

  const sharedBeforeLock = await readRalphSteerTimestamp();
  lastRalphContinueSteer.shared_last_sent_at = sharedBeforeLock;
  const initialCooldown = shouldSkipRalphContinue(now, sharedBeforeLock);
  if (initialCooldown.skip) {
    lastRalphContinueSteer.last_reason = initialCooldown.reason;
    if (!sharedBeforeLock && initialCooldown.reason === 'startup_cooldown') {
      lastRalphContinueSteer.cooldown_anchor_at = initialCooldown.anchorIso;
    }
    return;
  }

  // Read-only progress gating does not need the cross-watcher send lock.
  // Checking it first avoids creating and unlinking the lock every idle tick
  // while a fresh HUD progress signal already rules out a steer.
  const progressBeforeLock = await readRalphProgressGate(activeRalph.state, Date.now());
  if (!progressBeforeLock.allow) {
    lastRalphContinueSteer.last_reason = progressBeforeLock.reason;
    lastRalphContinueSteer.subagent_session_id = progressBeforeLock.subagent_session_id ?? lastRalphContinueSteer.subagent_session_id;
    lastRalphContinueSteer.active_subagent_thread_ids = progressBeforeLock.active_subagent_thread_ids ?? [];
    return;
  }

  const outcome = await withRalphSteerLock(async () => {
    const sharedLastSentAt = await readRalphSteerTimestamp();
    lastRalphContinueSteer.shared_last_sent_at = sharedLastSentAt;
    const cooldown = shouldSkipRalphContinue(Date.now(), sharedLastSentAt);
    if (cooldown.skip) {
      lastRalphContinueSteer.last_reason = cooldown.reason;
      if (!sharedLastSentAt && cooldown.reason === 'startup_cooldown') {
        lastRalphContinueSteer.cooldown_anchor_at = cooldown.anchorIso;
      }
      return { sent: false, skipped: true };
    }

    const progressGate = await readRalphProgressGate(activeRalph.state, Date.now());
    if (!progressGate.allow) {
      lastRalphContinueSteer.last_reason = progressGate.reason;
      lastRalphContinueSteer.subagent_session_id = progressGate.subagent_session_id ?? lastRalphContinueSteer.subagent_session_id;
      lastRalphContinueSteer.active_subagent_thread_ids = progressGate.active_subagent_thread_ids ?? [];
      return { sent: false, skipped: true };
    }

    const binding = parseRalphContinuePaneBinding(activeRalph.state);
    if (!binding) {
      lastRalphContinueSteer.last_reason = 'pane_binding_missing';
      lastRalphContinueSteer.pane_id = '';
      return { sent: false, skipped: true };
    }
    lastRalphContinueSteer.pane_id = binding.paneId;
    lastRalphContinueSteer.pane_current_command = binding.paneCurrentCommand;
    lastRalphContinueSteer.pane_start_command = binding.paneStartCommand;
    await emitRalphContinueSteer(binding, RALPH_CONTINUE_TEXT);
    await writeRalphSteerTimestamp(nowIso);
    lastRalphContinueSteer.last_sent_at = nowIso;
    lastRalphContinueSteer.shared_last_sent_at = nowIso;
    lastRalphContinueSteer.cooldown_anchor_at = nowIso;
    lastRalphContinueSteer.last_reason = 'sent';
    await eventLog({
      type: 'ralph_continue_steer',
      reason: 'sent',
      pane_id: binding.paneId,
      state_path: activeRalph.path,
      current_phase: safeString(activeRalph.state?.current_phase) || null,
      cadence_ms: RALPH_CONTINUE_CADENCE_MS,
      message: RALPH_CONTINUE_TEXT,
      shared_timestamp_path: ralphSteerTimestampPath,
    });
    return { sent: true, skipped: false };
  });

  if (outcome === null) {
    lastRalphContinueSteer.shared_last_sent_at = await readRalphSteerTimestamp();
  }
}

async function runRalphWatcherBehaviorTick(cycleScope?: CycleSessionScope): Promise<void> {
  try {
    await runRalphContinueSteerTick(cycleScope);
  } catch (error) {
    const message = error instanceof Error ? error.message : safeString(error);
    lastRalphContinueSteer = {
      ...lastRalphContinueSteer,
      last_reason: 'send_failed',
      last_error: message || 'unknown_error',
    };
    await eventLog({
      type: 'ralph_continue_steer',
      reason: 'send_failed',
      pane_id: lastRalphContinueSteer.pane_id || null,
      state_path: lastRalphContinueSteer.state_path || null,
      current_phase: lastRalphContinueSteer.current_phase || null,
      error: lastRalphContinueSteer.last_error,
    });
  }
}

async function registerPidFile(): Promise<boolean> {
  // The launcher publishes and removes the record for a bound watcher.
  if (runOnce || launcherManagedPidFile) return true;
  await mkdir(dirname(pidFilePath), { recursive: true }).catch(() => {});

  const previous = await readFile(pidFilePath, 'utf-8').catch(() => null);
  const existingRecord = parsePidFileRecord(previous ?? '');
  const observedBirth = existingRecord?.process_start_identity
    ? await readProcessStartIdentity(existingRecord.pid)
    : null;
  const matchesBirth = observedBirth !== null && observedBirth === existingRecord?.process_start_identity;
  if (existingRecord?.launch_lineage_token) {
    // Standalone launches leave live or unobservable bound watchers to their owner.
    if (matchesBirth || (observedBirth === null && isPidAlive(existingRecord.pid))) return false;
  } else if (existingRecord && existingRecord.pid !== process.pid && matchesBirth) {
    const existingPid = existingRecord.pid;
    try {
      process.kill(existingPid, 'SIGTERM');
      const exitedGracefully = await waitForPidExit(existingPid);
      let forced = false;
      if (!exitedGracefully && await watcherProcessMatches(existingRecord)) {
        forced = true;
        process.kill(existingPid, 'SIGKILL');
        await waitForPidExit(existingPid, 1000, 25);
      }
      await eventLog({
        type: 'watcher_stale_pid_reaped',
        stale_pid: existingPid,
        pid_file: pidFilePath,
        forced,
      });
    } catch (error) {
      await eventLog({
        type: 'watcher_stale_pid_reap_failed',
        stale_pid: existingPid,
        pid_file: pidFilePath,
        error: error instanceof Error ? error.message : safeString(error),
      });
    }
  }

  const record: PidFileRecord = {
    pid: process.pid,
    parent_pid: parentPid,
    cwd,
    started_at: new Date(startedAt).toISOString(),
    max_lifetime_ms: maxLifetimeMs,
    owner_token: watcherOwnerToken,
    process_start_identity: await readProcessStartIdentity(process.pid),
  };
  const bytes = JSON.stringify(record, null, 2);
  try {
    if (!publishWatcherPidFile(pidFilePath, bytes, previous)) return false;
    standalonePidRecord = bytes;
  } catch (error) {
    await eventLog({ type: 'watcher_error', reason: 'pid_file_write_failed', error: String(error) });
  }
  return true;
}

async function removePidFileIfOwned(): Promise<void> {
  if (!standalonePidRecord) return;
  try {
    removeWatcherPidFileIfUnchanged(pidFilePath, standalonePidRecord);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      await eventLog({ type: 'watcher_error', reason: 'pid_file_remove_failed', error: String(error) });
    }
  }
}

function parentIsGone(): boolean {
  if (!Number.isFinite(parentPid) || parentPid <= 0) return false;
  if (parentPid === process.pid) return false;
  return !isPidAlive(parentPid);
}

async function writeState(extra: Record<string, unknown> = {}): Promise<void> {
  await mkdir(watcherStateDir, { recursive: true }).catch(() => {});
  const state = {
    pid: process.pid,
    parent_pid: parentPid,
    started_at: new Date(startedAt).toISOString(),
    cwd,
    notify_script: notifyScript,
    authority_only: authorityOnly,
    poll_ms: pollMs,
    effective_poll_ms: adaptivePollState.current_ms,
    idle_max_poll_ms: idleMaxPollMs,
    pid_file: runOnce ? null : pidFilePath,
    max_lifetime_ms: maxLifetimeMs,
    tracked_files: fileState.size,
    tracked_file_checks: trackedFileCheckCount,
    tracked_file_reconcile_interval_ms: trackedFileReconcileIntervalMs,
    seen_turns: seenTurnKeys.size,
    rollout_discovery: {
      interval_ms: rolloutDiscoveryIntervalMs,
      scan_count: rolloutDiscoveryScanCount,
      last_scan_at: lastRolloutDiscoveryAt,
      watching_directories: rolloutDirectoryWatchers.size,
      filename_less_events: rolloutDirectoryFilenameLessEventCount,
      watcher_retry_interval_ms: rolloutWatcherRetryIntervalMs,
      watcher_errors: Array.from(rolloutDirectoryWatchErrors, ([directory, error]) => ({ directory, error })),
    },
    dispatch_drain: {
      enabled: true,
      max_per_tick: dispatchTickMax,
      run_count: dispatchDrainRuns,
      ...lastDispatchDrain,
    },
    leader_nudge: {
      ...lastLeaderNudge,
      enabled: true,
      run_count: leaderNudgeRuns,
    },
    ralph_continue_steer: {
      ...lastRalphContinueSteer,
      enabled: true,
      cadence_ms: RALPH_CONTINUE_CADENCE_MS,
      message: RALPH_CONTINUE_TEXT,
    },
    fallback_auto_nudge: {
      ...lastFallbackAutoNudge,
      enabled: true,
      stall_ms: AUTO_NUDGE_STALL_MS,
    },
    authority_backoff: lastAuthorityBackoff,
    adaptive_poll: {
      ...adaptivePollState,
      enabled: true,
      base_ms: pollMs,
      max_ms: idleMaxPollMs,
    },
    ...extra,
  };
  await writeJsonObjectAtomically(statePath, state).catch(() => {});
}

async function writeAuthorityBackoffState(): Promise<void> {
  await mkdir(stateDir, { recursive: true }).catch(() => {});
  const existing = await readJsonObject(statePath);
  const state = existing && typeof existing === 'object'
    ? { ...existing, authority_backoff: lastAuthorityBackoff }
    : { authority_backoff: lastAuthorityBackoff };
  await writeJsonObjectAtomically(statePath, state).catch(() => {});
}

async function readJsonObject(path: string): Promise<Record<string, unknown> | null> {
  return readFile(path, 'utf-8')
    .then((content) => JSON.parse(content) as Record<string, unknown>)
    .catch(() => null);
}

async function readAutoNudgeCount(): Promise<number> {
  const parsed = await readScopedJsonIfExists(stateDir, 'auto-nudge-state.json', undefined, null);
  return Math.max(0, Math.trunc(asNumber(parsed?.nudgeCount as string | number | undefined, 0)));
}

async function readAutoNudgeState(): Promise<Record<string, unknown> | null> {
  return readScopedJsonIfExists(stateDir, 'auto-nudge-state.json', undefined, null);
}

async function runFallbackAutoNudgeTick(
  cycleScope?: CycleSessionScope,
  preComputedHudState?: Record<string, unknown> | null,
): Promise<void> {
  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const hudState = preComputedHudState !== undefined
    ? preComputedHudState
    : await readScopedJsonIfExists(
      stateDir,
      'hud-state.json',
      undefined,
      null,
      cycleScope ? { candidateDirs: cycleScope.scopedDirs } : {},
    );

  lastFallbackAutoNudge = {
    ...lastFallbackAutoNudge,
    enabled: true,
    stall_ms: AUTO_NUDGE_STALL_MS,
    last_tick_at: nowIso,
    last_error: null,
  };

  if (!hudState) {
    lastFallbackAutoNudge.last_reason = 'hud_state_missing';
    return;
  }

  const lastTurnAt = safeString(hudState.last_turn_at);
  const turnCount = Number.isFinite(hudState.turn_count) ? hudState.turn_count as number : null;
  const lastMessage = safeString(hudState.last_agent_output || hudState.last_agent_message || '');
  const lastTurnMs = parseIsoMillis(lastTurnAt);

  lastFallbackAutoNudge.last_turn_at = lastTurnAt;
  lastFallbackAutoNudge.last_turn_count = turnCount;
  lastFallbackAutoNudge.last_message = lastMessage.slice(0, 400);

  if (!lastTurnAt || lastTurnMs === null || turnCount === null || turnCount < 1) {
    lastFallbackAutoNudge.last_reason = 'hud_state_incomplete';
    return;
  }
  if (!lastMessage.trim()) {
    lastFallbackAutoNudge.last_reason = 'no_last_message';
    return;
  }
  if (now - lastTurnMs < AUTO_NUDGE_STALL_MS) {
    lastFallbackAutoNudge.last_reason = 'recent_turn_activity';
    return;
  }

  // maybeAutoNudge probes tmux/git via ~10 child processes; re-check an unchanged hud turn at most once a minute.
  const turnKey = `${turnCount}|${lastTurnAt}`;
  if (
    evaluatedAutoNudgeTurn?.key === turnKey
    && (evaluatedAutoNudgeTurn.reason === 'already_nudged_for_signature'
      || Date.now() - evaluatedAutoNudgeTurn.at < AUTO_NUDGE_TURN_RECHECK_MS)
  ) {
    lastFallbackAutoNudge.last_reason = evaluatedAutoNudgeTurn.reason;
    return;
  }

  const signature = await resolveAutoNudgeSignature(stateDir, {
    type: 'agent-turn-complete',
    cwd,
    source: 'notify-fallback-watcher-stall',
    'thread-id': 'notify-fallback-watcher-stall',
    'turn-id': `stalled-turn-${turnCount}`,
    'input-messages': ['[notify-fallback] synthesized from stalled hud-state'],
    'last-assistant-message': lastMessage,
  }, lastMessage);
  const persistedAutoNudgeState = await readAutoNudgeState();
  const semanticSignature = normalizeAutoNudgeSignatureText(lastMessage);
  if (signature && safeString(persistedAutoNudgeState?.lastSignature) === signature) {
    // Reuse the existing already-nudged result for this exact turn instead of
    // repeating scoped state/config reads on every idle watcher tick.
    evaluatedAutoNudgeTurn = { key: turnKey, reason: 'already_nudged_for_signature', at: Date.now() };
    lastFallbackAutoNudge.last_reason = 'already_nudged_for_signature';
    lastFallbackAutoNudge.last_nudged_signature = signature;
    return;
  }
  const autoNudgeConfig = await loadAutoNudgeConfig();
  const lastNudgeAtMs = parseIsoMillis(safeString(persistedAutoNudgeState?.lastNudgeAt));
  if (
    semanticSignature
    && safeString(persistedAutoNudgeState?.lastSemanticSignature) === semanticSignature
    && autoNudgeConfig.ttlMs > 0
    && lastNudgeAtMs !== null
    && (now - lastNudgeAtMs) < autoNudgeConfig.ttlMs
  ) {
    lastFallbackAutoNudge.last_reason = 'ttl_active';
    lastFallbackAutoNudge.last_nudged_signature = signature;
    return;
  }

  const beforeCount = await readAutoNudgeCount();
  if (preComputedHudState !== undefined) {
    // The leader nudge tick can finish a leader turn while we hold the shared
    // cycle snapshot. Re-read once right before the side-effecting nudge so a
    // turn completed mid-tick is not mistaken for a stalled turn.
    const latestHudState = await readScopedJsonIfExists(
      stateDir,
      'hud-state.json',
      undefined,
      null,
      cycleScope ? { candidateDirs: cycleScope.scopedDirs } : {},
    ) as Record<string, unknown> | null;
    const latestLastTurnAt = safeString(latestHudState?.last_turn_at);
    const latestTurnCount = Number.isFinite(latestHudState?.turn_count)
      ? latestHudState?.turn_count as number
      : null;
    if (!latestHudState || latestLastTurnAt !== lastTurnAt || latestTurnCount !== turnCount) {
      lastFallbackAutoNudge.last_reason = 'hud_state_changed';
      return;
    }
  }
  evaluatedAutoNudgeTurn = { key: turnKey, reason: 'eligible_but_not_sent', at: Date.now() };
  await maybeAutoNudge({
    cwd,
    stateDir,
    logsDir,
    payload: {
      type: 'agent-turn-complete',
      cwd,
      source: 'notify-fallback-watcher-stall',
      'thread-id': 'notify-fallback-watcher-stall',
      'turn-id': `stalled-turn-${turnCount}`,
      'input-messages': ['[notify-fallback] synthesized from stalled hud-state'],
      'last-assistant-message': lastMessage,
    },
  });
  const afterCount = await readAutoNudgeCount();

  if (afterCount > beforeCount) {
    evaluatedAutoNudgeTurn = { key: turnKey, reason: 'already_nudged_for_signature', at: Date.now() };
    lastFallbackAutoNudge.last_nudged_signature = signature;
    lastFallbackAutoNudge.last_nudged_at = nowIso;
    lastFallbackAutoNudge.last_reason = 'sent';
    await eventLog({
      type: 'fallback_auto_nudge_tick',
      reason: 'sent',
      turn_count: turnCount,
      last_turn_at: lastTurnAt,
      stall_ms: AUTO_NUDGE_STALL_MS,
    });
    return;
  }

  lastFallbackAutoNudge.last_reason = 'eligible_but_not_sent';
}

async function requestShutdown(reason: string, signal: string | null = null): Promise<void> {
  if (shutdownPromise) return shutdownPromise;
  stopping = true;
  closeRolloutDirectoryWatchers();
  shutdownPromise = (async () => {
    await terminateActiveNotifyHookChild();
    await activeDeliveryPromise?.catch(() => undefined);
    await writeState({ stop_reason: reason, stop_signal: signal, stopping: true });
    await eventLog({
      type: 'watcher_stop',
      signal,
      reason,
      parent_pid: parentPid,
      pid_file: runOnce ? null : pidFilePath,
    });
    await removePidFileIfOwned();
    process.exit(0);
  })();
  return shutdownPromise;
}

async function enforceLifecycleGuards(): Promise<boolean> {
  if (runOnce) return false;
  if (parentIsGone()) {
    const activeRalph = await resolveActiveRalphState();
    if (activeRalph.active) {
      const currentPhase = safeString(activeRalph.state?.current_phase);
      const nextParentGuard: ParentGuardState = {
        reason: 'parent_gone_deferred_for_active_ralph',
        state_path: activeRalph.path,
        current_phase: currentPhase,
      };
      if (
        lastParentGuard.reason !== nextParentGuard.reason
        || lastParentGuard.state_path !== nextParentGuard.state_path
        || lastParentGuard.current_phase !== nextParentGuard.current_phase
        || lastParentGuard.team_name !== nextParentGuard.team_name
        || lastParentGuard.pane_count !== nextParentGuard.pane_count
      ) {
        await eventLog({
          type: 'watcher_parent_guard',
          reason: nextParentGuard.reason,
          state_path: nextParentGuard.state_path,
          current_phase: currentPhase || null,
        });
        lastParentGuard = nextParentGuard;
      }
      return false;
    }

    const activeTeam = await resolveActiveTeamState();
    if (activeTeam.active) {
      const currentPhase = safeString(activeTeam.state?.current_phase);
      const nextParentGuard: ParentGuardState = {
        reason: 'parent_gone_deferred_for_active_team',
        state_path: activeTeam.path,
        current_phase: currentPhase,
        team_name: activeTeam.team_name,
        pane_count: activeTeam.pane_count,
      };
      if (
        lastParentGuard.reason !== nextParentGuard.reason
        || lastParentGuard.state_path !== nextParentGuard.state_path
        || lastParentGuard.current_phase !== nextParentGuard.current_phase
        || lastParentGuard.team_name !== nextParentGuard.team_name
        || lastParentGuard.pane_count !== nextParentGuard.pane_count
      ) {
        await eventLog({
          type: 'watcher_parent_guard',
          reason: nextParentGuard.reason,
          state_path: nextParentGuard.state_path,
          current_phase: currentPhase || null,
          team_name: activeTeam.team_name,
          pane_count: activeTeam.pane_count,
        });
        lastParentGuard = nextParentGuard;
      }
      return false;
    }

    lastParentGuard = { reason: '', state_path: '', current_phase: '' };
    await requestShutdown('parent_gone');
    return true;
  }
  if (maxLifetimeMs > 0 && Date.now() - startedAt >= maxLifetimeMs) {
    await requestShutdown('max_lifetime_exceeded');
    return true;
  }
  return false;
}

function sessionDirs(): string[] {
  const now = new Date();
  const today = join(
    homedir(),
    '.codex',
    'sessions',
    String(now.getUTCFullYear()),
    String(now.getUTCMonth() + 1).padStart(2, '0'),
    String(now.getUTCDate()).padStart(2, '0')
  );
  const yesterdayDate = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const yesterday = join(
    homedir(),
    '.codex',
    'sessions',
    String(yesterdayDate.getUTCFullYear()),
    String(yesterdayDate.getUTCMonth() + 1).padStart(2, '0'),
    String(yesterdayDate.getUTCDate()).padStart(2, '0')
  );
  return Array.from(new Set([today, yesterday]));
}

function markTrackedFilesInDirectoryDirty(dir: string): void {
  for (const path of fileState.keys()) {
    if (dirname(path) === dir) dirtyTrackedFiles.add(path);
  }
}

function requestRolloutDiscoveryAfter(delayMs: number): void {
  const requestedAtMs = Date.now() + delayMs;
  if (!rolloutDiscoveryPending || rolloutDiscoveryPendingAtMs === 0) {
    rolloutDiscoveryPendingAtMs = requestedAtMs;
  } else {
    rolloutDiscoveryPendingAtMs = Math.min(rolloutDiscoveryPendingAtMs, requestedAtMs);
  }
  rolloutDiscoveryPending = true;
}

function flushFilenameLessDirtyDirectories(now: number): boolean {
  if (filenameLessDirtyDirectories.size === 0
    || now - lastFilenameLessFileCheckAtMs < trackedFileFilenameLessEventCooldownMs) return false;
  for (const dir of filenameLessDirtyDirectories) markTrackedFilesInDirectoryDirty(dir);
  filenameLessDirtyDirectories.clear();
  lastFilenameLessFileCheckAtMs = now;
  return true;
}

function handleRolloutDirectoryEvent(dir: string, filename: string | Buffer | null): void {
  const name = filename?.toString();
  if (!name) {
    rolloutDirectoryFilenameLessEventCount += 1;
    includeRecentRolloutEventsOnNextDiscovery = true;
    filenameLessDirtyDirectories.add(dir);
    const now = Date.now();
    flushFilenameLessDirtyDirectories(now);
    requestRolloutDiscoveryAfter(rolloutDiscoveryFilenameLessEventCooldownMs);
    return;
  }
  if (!name.startsWith('rollout-') || !name.endsWith('.jsonl')) return;

  const path = join(dir, name);
  if (fileState.has(path)) {
    dirtyTrackedFiles.add(path);
    return;
  }
  if (knownRolloutPaths.has(path)) return;
  newRolloutPaths.add(path);
  requestRolloutDiscoveryAfter(rolloutDiscoveryNamedEventCooldownMs);
}

function recordRolloutDirectoryWatchError(dir: string, error: unknown): void {
  const message = error instanceof Error ? error.message : safeString(error);
  rolloutDirectoryWatchErrors.set(dir, (message || 'unknown watch error').slice(0, 240));
  rolloutDirectoryWatcherRetryAtMs = Date.now() + rolloutWatcherRetryIntervalMs;
  includeRecentRolloutEventsOnNextDiscovery = true;
}

function refreshRolloutDirectoryWatchers(): void {
  const isInitialDiscovery = rolloutDiscoveryScanCount === 0;
  const wantedDirs = new Set(sessionDirs());
  const existingDirs = new Set(Array.from(wantedDirs).filter((dir) => existsSync(dir)));
  for (const [dir, watcher] of rolloutDirectoryWatchers) {
    if (existingDirs.has(dir)) continue;
    watcher.close();
    rolloutDirectoryWatchers.delete(dir);
  }
  for (const dir of rolloutDirectoryWatchErrors.keys()) {
    if (!existingDirs.has(dir)) rolloutDirectoryWatchErrors.delete(dir);
  }
  if (rolloutDirectoryWatchErrors.size === 0) rolloutDirectoryWatcherRetryAtMs = 0;

  for (const dir of existingDirs) {
    if (rolloutDirectoryWatchers.has(dir)) continue;
    const recovering = rolloutDirectoryWatchErrors.has(dir);
    try {
      const watcher = watchDirectory(dir, { persistent: false }, (_eventType, filename) => {
        handleRolloutDirectoryEvent(dir, filename);
      });
      watcher.on('error', (error) => {
        if (rolloutDirectoryWatchers.get(dir) !== watcher) return;
        rolloutDirectoryWatchers.delete(dir);
        watcher.close();
        recordRolloutDirectoryWatchError(dir, error);
        requestRolloutDiscoveryAfter(0);
        lastTrackedFileReconcileAtMs = 0;
      });
      rolloutDirectoryWatchers.set(dir, watcher);
      rolloutDirectoryWatchErrors.delete(dir);
      if (!isInitialDiscovery) includeRecentRolloutEventsOnNextDiscovery = true;
      if (recovering) {
        requestRolloutDiscoveryAfter(0);
        lastTrackedFileReconcileAtMs = 0;
      }
    } catch (error) {
      recordRolloutDirectoryWatchError(dir, error);
    }
  }
  if (rolloutDirectoryWatchErrors.size === 0) rolloutDirectoryWatcherRetryAtMs = 0;
}

function retryFailedRolloutDirectoryWatchersIfDue(now: number): void {
  if (rolloutDirectoryWatchErrors.size === 0 || now < rolloutDirectoryWatcherRetryAtMs) return;
  rolloutDirectoryWatcherRetryAtMs = now + rolloutWatcherRetryIntervalMs;
  refreshRolloutDirectoryWatchers();
}

function closeRolloutDirectoryWatchers(): void {
  for (const watcher of rolloutDirectoryWatchers.values()) watcher.close();
  rolloutDirectoryWatchers.clear();
}

async function readFirstLine(path: string): Promise<string> {
  const content = await readFile(path, 'utf-8');
  const idx = content.indexOf('\n');
  return idx >= 0 ? content.slice(0, idx) : content;
}

function parseSessionMeta(line: string): { threadId: string; cwd: string } | null {
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(line) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (!parsed || parsed.type !== 'session_meta' || !parsed.payload) return null;
  const payload = parsed.payload as Record<string, unknown>;
  const threadId = safeString(payload.id);
  if (!threadId) return null;
  return { threadId, cwd: safeString(payload.cwd) };
}

async function discoverRolloutFiles(): Promise<string[]> {
  rolloutDiscoveryScanCount += 1;
  lastRolloutDiscoveryAt = new Date().toISOString();
  const discovered: string[] = [];
  for (const dir of sessionDirs()) {
    if (!existsSync(dir)) continue;
    const names = await readdir(dir).catch(() => [] as string[]);
    for (const name of names) {
      if (!name.startsWith('rollout-') || !name.endsWith('.jsonl')) continue;
      const path = join(dir, name);
      const st = await stat(path).catch(() => null);
      if (!st) continue;
      if (st.mtimeMs < startedAt - fileWindowMs) continue;
      discovered.push(path);
    }
  }
  discovered.sort();
  return discovered;
}

function turnKey(threadId: string, turnId: string): string {
  return `${threadId || 'no-thread'}|${turnId || 'no-turn'}`;
}

async function buildNotifyPayload(threadId: string, turnId: string, lastMessage: string): Promise<Record<string, unknown>> {
  const session = await readSessionState(cwd).catch(() => null);
  const payloadSessionId = normalizeValidSessionId(session?.session_id) || threadId;
  return {
    type: 'agent-turn-complete',
    cwd,
    session_id: payloadSessionId,
    'thread-id': threadId,
    'turn-id': turnId,
    'input-messages': ['[notify-fallback] synthesized from rollout task_complete'],
    'last-assistant-message': lastMessage || '',
    source: 'notify-fallback-watcher',
  };
}

async function invokeNotifyHook(payload: Record<string, unknown>): Promise<{ spawned: boolean; childPid?: number; status?: number | null; signal?: string | null; error?: unknown; timedOut?: boolean; authorityDeadline?: boolean; terminationUnconfirmed?: boolean }> {
  return new Promise((resolveInvoke) => {
    let settled = false;
    let spawned = false;
    let timedOut = false;
    let deadlineTimedOut = false;
    const child = spawn(process.execPath, [notifyScript, JSON.stringify(payload)], {
      cwd,
      stdio: 'ignore',
      env: { ...process.env, OMX_NOTIFY_HOOK_TRUSTED_MANAGED_CWD: cwd },
      windowsHide: true,
    });
    const close = new Promise<{ status: number | null; signal: string | null }>((resolveClose) => {
      child.once('close', (status, signal) => resolveClose({ status, signal }));
    });
    activeNotifyHookChild = child;
    activeNotifyHookClose = close;
    const finish = (result: { spawned: boolean; childPid?: number; status?: number | null; signal?: string | null; error?: unknown; timedOut?: boolean; authorityDeadline?: boolean; terminationUnconfirmed?: boolean }) => {
      if (settled) return;
      settled = true;
      clearTimeout(hookTimeout);
      clearTimeout(deadlineTimeout);
      if (activeNotifyHookChild === child) {
        activeNotifyHookChild = null;
        activeNotifyHookClose = null;
        activeNotifyHookTermination = null;
      }
      resolveInvoke(result);
    };
    const stopForTimeout = async (isDeadline: boolean) => {
      if (settled) return;
      if (isDeadline) deadlineTimedOut = true;
      else timedOut = true;
      const confirmed = await terminateActiveNotifyHookChild();
      const closed = await Promise.race([close, sleep(2_000).then(() => null)]);
      finish({ spawned: true, childPid: child.pid, status: closed?.status ?? null, signal: closed?.signal ?? null, timedOut, authorityDeadline: deadlineTimedOut, terminationUnconfirmed: !confirmed || closed === null, error: isDeadline ? new Error('authority_deadline') : new Error('hook_timeout') });
    };
    const hookTimeout = setTimeout(() => { void stopForTimeout(false); }, 10_000);
    const deadlineTimeout = setTimeout(() => { void stopForTimeout(true); }, Math.max(0, authorityDeadlineAtMs - Date.now()));
    child.once('error', (error) => finish({ spawned, childPid: child.pid, error }));
    child.once('spawn', () => { spawned = true; });
    void close.then(({ status, signal }) => finish({ spawned, childPid: child.pid, status, signal }));
  });
}

async function processLine(meta: WatcherFileMeta, line: string, filePath: string): Promise<void> {
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(line) as Record<string, unknown>;
  } catch {
    return;
  }

  if (!parsed || parsed.type !== 'event_msg' || !parsed.payload) return;
  if ((parsed.payload as Record<string, unknown>).type !== 'task_complete') return;
  const turnId = safeString((parsed.payload as Record<string, unknown>).turn_id);
  const evtTs = Date.parse(safeString(parsed.timestamp));
  const key = turnKey(meta.threadId, turnId);
  if (!turnId || !Number.isFinite(evtTs) || evtTs > Date.now() + 5 * 60 * 1000 || evtTs < startedAt - 3000) {
    seenTurnKeys.add(key);
    return;
  }
  if (seenTurnKeys.has(key)) return;
  const payload = await buildNotifyPayload(
    meta.threadId,
    turnId,
    safeString((parsed.payload as Record<string, unknown>).last_agent_message),
  );
  let spawnResult: Awaited<ReturnType<typeof invokeNotifyHook>> | undefined;
  const deliveryPromise = deliverNotifyFallback({
    stateDir,
    threadId: meta.threadId,
    turnId,
    eventTimestampMs: evtTs,
    rolloutPath: filePath,
    watcherMode: runOnce ? 'once' : 'persistent',
    deadlineAtMs: authorityDeadlineAtMs,
    stopping: () => stopping,
    spawnHook: async () => {
      spawnResult = await invokeNotifyHook(payload);
      return spawnResult;
    },
  });
  activeDeliveryPromise = deliveryPromise;
  const result = await deliveryPromise.finally(() => {
    if (activeDeliveryPromise === deliveryPromise) activeDeliveryPromise = null;
  });
  if (result.kind === 'retry_eligible' && !stopping && Date.now() + 250 < authorityDeadlineAtMs) {
    await sleep(250);
    await processLine(meta, line, filePath);
    return;
  }
  seenTurnKeys.add(key);
  if (result.kind !== 'acquired_effect') {
    await eventLog({ type: 'fallback_notify_claim', thread_id: meta.threadId, turn_id: turnId, file: filePath, reason: 'reason' in result ? result.reason : result.kind, attempt: 'attempt' in result ? result.attempt : undefined });
  }
  if (spawnResult?.spawned) {
    await eventLog({
      type: 'fallback_notify',
      ok: spawnResult.status === 0,
      thread_id: meta.threadId,
      turn_id: turnId,
      file: filePath,
      reason: spawnResult.status === 0 ? 'sent' : 'notify_hook_failed',
      error: spawnResult.status === 0 ? undefined : String(spawnResult.error || '').slice(0, 240),
    });
  }
}

async function ensureTrackedFiles(includeRecentEvents = false): Promise<void> {
  const files = await discoverRolloutFiles();
  for (const path of files) {
    if (fileState.has(path) || knownRolloutPaths.has(path)) continue;
    const line = await readFirstLine(path).catch(() => '');
    const sessionMeta = parseSessionMeta(line);
    if (!sessionMeta) continue;
    const fileStat = await stat(path).catch(() => null);
    if (!fileStat) continue;
    knownRolloutPaths.add(path);
    if (sessionMeta.cwd !== cwd) {
      newRolloutPaths.delete(path);
      continue;
    }
    const size = fileStat.size || 0;
    // Later scans may recover rollouts whose filesystem event was dropped.
    const replayRecentEvents = runOnce
      || includeRecentEvents
      || rolloutDiscoveryScanCount > 1
      || newRolloutPaths.has(path);
    const offset = replayRecentEvents ? 0 : size;
    fileState.set(path, { threadId: sessionMeta.threadId, offset, size, partial: '', decoder: new StringDecoder('utf8') });
    if (replayRecentEvents) dirtyTrackedFiles.add(path);
    newRolloutPaths.delete(path);
  }
}

async function ensureTrackedFilesWhenDue(): Promise<void> {
  const now = Date.now();
  if (!runOnce) retryFailedRolloutDirectoryWatchersIfDue(now);
  const reconciliationDue = now - lastRolloutDiscoveryAtMs >= rolloutDiscoveryIntervalMs;
  const eventScanDue = rolloutDiscoveryPending && now >= rolloutDiscoveryPendingAtMs;
  if (!reconciliationDue && !eventScanDue) return;
  rolloutDiscoveryPending = false;
  rolloutDiscoveryPendingAtMs = 0;
  lastRolloutDiscoveryAtMs = now;
  if (!runOnce) refreshRolloutDirectoryWatchers();
  const includeRecentEvents = includeRecentRolloutEventsOnNextDiscovery;
  includeRecentRolloutEventsOnNextDiscovery = false;
  await ensureTrackedFiles(includeRecentEvents);
}

function splitBufferedLines(partial: string, delta: string): { lines: string[]; partial: string } {
  const merged = partial + delta;
  const lines = merged.split('\n');
  return {
    lines,
    partial: lines.pop() || '',
  };
}

async function readFileDelta(
  path: string,
  offset: number,
  currentSize: number,
): Promise<{ bytes: Buffer; nextOffset: number }> {
  const length = currentSize - offset;
  if (length <= 0) return { bytes: Buffer.alloc(0), nextOffset: offset };
  const handle = await open(path, 'r');
  try {
    const buffer = Buffer.allocUnsafe(length);
    let totalBytesRead = 0;
    while (totalBytesRead < length) {
      const { bytesRead } = await handle.read(
        buffer,
        totalBytesRead,
        length - totalBytesRead,
        offset + totalBytesRead,
      );
      if (bytesRead === 0) break;
      totalBytesRead += bytesRead;
    }
    return {
      bytes: buffer.subarray(0, totalBytesRead),
      nextOffset: offset + totalBytesRead,
    };
  } finally {
    await handle.close().catch(() => {});
  }
}

async function pollFiles(): Promise<number> {
  let processedCount = 0;
  flushFilenameLessDirtyDirectories(Date.now());
  const reconcileDue = runOnce || Date.now() - lastTrackedFileReconcileAtMs >= trackedFileReconcileIntervalMs;
  const pathsToCheck = reconcileDue ? new Set(fileState.keys()) : new Set(dirtyTrackedFiles);
  if (reconcileDue && !runOnce) lastTrackedFileReconcileAtMs = Date.now();

  for (const path of pathsToCheck) {
    dirtyTrackedFiles.delete(path);
    const meta = fileState.get(path);
    if (!meta) continue;
    trackedFileCheckCount += 1;
    const fileStat = await stat(path).catch(() => null);
    if (!fileStat) continue;
    const currentSize = fileStat.size || 0;
    if (currentSize < meta.offset) {
      meta.offset = 0;
      meta.partial = '';
      meta.decoder = new StringDecoder('utf8');
    }
    if (currentSize <= meta.offset) continue;
    const read = await readFileDelta(path, meta.offset, currentSize).catch(() => null);
    if (!read || read.bytes.length === 0) continue;
    const { bytes, nextOffset } = read;
    meta.offset = nextOffset;
    const delta = meta.decoder.write(bytes);
    if (!delta) continue;
    const buffered = splitBufferedLines(meta.partial, delta);
    const lines = buffered.lines;
    meta.partial = buffered.partial;
    for (const line of lines) {
      if (!line.trim()) continue;
      await processLine(meta, line, path);
      processedCount += 1;
    }
  }
  return processedCount;
}

async function runLeaderNudgeTick(
  cycleScope?: CycleSessionScope,
  preComputedRootDeepInterviewActive?: boolean,
  preComputedHudState?: Record<string, unknown> | null,
): Promise<boolean> {
  const startedIso = new Date().toISOString();
  const leaderOnly = safeString(process.env.OMX_TEAM_WORKER || '').trim() === '';
  const staleThresholdMs = resolveLeaderStalenessThresholdMs();

  if (!leaderOnly) {
    leaderNudgeRuns += 1;
    lastLeaderNudge = {
      enabled: true,
      leader_only: false,
      stale_threshold_ms: staleThresholdMs,
      precomputed_leader_stale: null,
      last_tick_at: startedIso,
      last_error: 'worker_context',
    };
    return false;
  }

  const activeTeam = await resolveActiveTeamState(cycleScope);
  if (!activeTeam.active) {
    leaderNudgeRuns += 1;
    lastLeaderNudge = {
      enabled: true,
      leader_only: true,
      stale_threshold_ms: staleThresholdMs,
      precomputed_leader_stale: false,
      last_tick_at: startedIso,
      last_error: `inactive_team:${activeTeam.reason}`,
    };
    return false;
  }

  try {
    const preComputedLeaderStale = await isLeaderStale(
      stateDir,
      staleThresholdMs,
      Date.now(),
      cycleScope?.scopedDirs,
      preComputedHudState,
    );
    await maybeNudgeTeamLeader({
      cwd,
      stateDir,
      logsDir,
      preComputedLeaderStale,
      ...(cycleScope ? {
        preComputedSessionState: cycleScope.session,
        preComputedScopedStateDirs: cycleScope.scopedDirs,
      } : {}),
      ...(typeof preComputedRootDeepInterviewActive === 'boolean' ? { preComputedRootDeepInterviewActive } : {}),
      ...(activeTeam.path && activeTeam.state
        ? {
          preComputedActiveTeamState: {
            path: activeTeam.path,
            state: activeTeam.state,
            ...(activeTeam.team_config_path ? { teamConfigPath: activeTeam.team_config_path } : {}),
            ...(activeTeam.team_config !== undefined ? { teamConfig: activeTeam.team_config } : {}),
            ...(activeTeam.team_phase_path ? {
              teamPhasePath: activeTeam.team_phase_path,
              teamPhaseState: activeTeam.team_phase_state ?? null,
            } : {}),
          },
        }
        : {}),
      preComputedWorkerPaneStatus: activeTeam.tmux_session
        ? {
          teamName: activeTeam.team_name,
          tmuxSession: activeTeam.tmux_session,
          alive: true,
          paneCount: activeTeam.pane_count,
        }
        : undefined,
      allowFreshMailboxNudges: false,
      source: 'notify_fallback_watcher',
    });
    leaderNudgeRuns += 1;
    lastLeaderNudge = {
      enabled: true,
      leader_only: true,
      stale_threshold_ms: staleThresholdMs,
      precomputed_leader_stale: preComputedLeaderStale,
      last_tick_at: startedIso,
      last_error: null,
    };
    const reason = preComputedLeaderStale ? 'leader_nudge_checked' : 'leader_nudge_skipped_not_stale';
    if (shouldLogLeaderNudgeTick(reason)) {
      await eventLog({
        type: 'leader_nudge_tick',
        leader_only: true,
        run_count: leaderNudgeRuns,
        stale_threshold_ms: staleThresholdMs,
        precomputed_leader_stale: preComputedLeaderStale,
        reason,
      });
    }
    return preComputedLeaderStale;
  } catch (err) {
    leaderNudgeRuns += 1;
    lastLeaderNudge = {
      enabled: true,
      leader_only: true,
      stale_threshold_ms: staleThresholdMs,
      precomputed_leader_stale: null,
      last_tick_at: startedIso,
      last_error: err instanceof Error ? err.message : safeString(err),
    };
    await eventLog({
      type: 'leader_nudge_tick',
      leader_only: true,
      run_count: leaderNudgeRuns,
      stale_threshold_ms: staleThresholdMs,
      reason: 'leader_nudge_failed',
      error: lastLeaderNudge.last_error,
    });
    return true;
  }
}

async function runDispatchDrainTick(): Promise<boolean> {
  const startedIso = new Date().toISOString();
  try {
    const result = await drainPendingTeamDispatch({ cwd, stateDir, logsDir, maxPerTick: dispatchTickMax } as any);
    dispatchDrainRuns += 1;
    lastDispatchDrain = {
      leader_only: safeString(process.env.OMX_TEAM_WORKER || '').trim() === '',
      last_tick_at: startedIso,
      last_result: result,
      last_error: null,
    };
    if (shouldLogDispatchDrainTick(result)) {
      await eventLog({
        type: 'dispatch_drain_tick',
        leader_only: lastDispatchDrain.leader_only,
        dispatch_max_per_tick: dispatchTickMax,
        run_count: dispatchDrainRuns,
        ...(result && typeof result === 'object' ? result as Record<string, unknown> : {}),
      });
    }
    return shouldLogDispatchDrainTick(result);
  } catch (err) {
    dispatchDrainRuns += 1;
    lastDispatchDrain = {
      leader_only: safeString(process.env.OMX_TEAM_WORKER || '').trim() === '',
      last_tick_at: startedIso,
      last_result: null,
      last_error: err instanceof Error ? err.message : safeString(err),
    };
    await eventLog({
      type: 'dispatch_drain_tick',
      leader_only: lastDispatchDrain.leader_only,
      dispatch_max_per_tick: dispatchTickMax,
      run_count: dispatchDrainRuns,
      reason: 'dispatch_drain_failed',
      error: lastDispatchDrain.last_error,
    });
    return true;
  }
}

interface InteractiveFallbackGate {
  suppressed: boolean;
  rootDeepInterviewStateActive: boolean;
}

async function resolveInteractiveFallbackGate(cycleScope?: CycleSessionScope): Promise<InteractiveFallbackGate> {
  const [rootDeepInterviewStateActive, deepInterviewInputLockActive] = await Promise.all([
    isDeepInterviewStateActive(stateDir, undefined),
    isDeepInterviewInputLockActive(
      stateDir,
      undefined,
      cycleScope ? { candidateDirs: cycleScope.scopedDirs } : undefined,
    ),
  ]);
  return {
    suppressed: rootDeepInterviewStateActive || deepInterviewInputLockActive,
    rootDeepInterviewStateActive,
  };
}

async function pumpTeamControlPlaneTick(cycleScope?: CycleSessionScope): Promise<CycleActivitySummary> {
  const dispatchActive = await runDispatchDrainTick();
  const interactiveGate = await resolveInteractiveFallbackGate(cycleScope);
  if (interactiveGate.suppressed) {
    return {
      active: dispatchActive,
      reason: dispatchActive ? 'dispatch_drain' : 'deep_interview_locked',
      interactive_suppressed: true,
    };
  }
  const cycleHudState = await resolveCycleHudState(cycleScope);
  const leaderActive = await runLeaderNudgeTick(
    cycleScope,
    interactiveGate.rootDeepInterviewStateActive,
    cycleHudState?.forLeader,
  );
  await runFallbackAutoNudgeTick(cycleScope, cycleHudState?.scoped);
  const autoNudgeActive = lastFallbackAutoNudge.last_reason === 'sent';
  if (dispatchActive) return { active: true, reason: 'dispatch_drain' };
  if (leaderActive) return { active: true, reason: 'leader_nudge' };
  if (autoNudgeActive) return { active: true, reason: 'fallback_auto_nudge' };
  return { active: false, reason: lastFallbackAutoNudge.last_reason || 'control_plane_idle' };
}


async function compactNotifyFallbackDeliveriesWhenDue(): Promise<void> {
  const now = Date.now();
  if (lastDeliveryCompactionAt > 0 && now - lastDeliveryCompactionAt < DELIVERY_COMPACTION_INTERVAL_MS) return;
  lastDeliveryCompactionAt = now;
  await compactNotifyFallbackDeliveries(stateDir).catch(async (error) => {
    await eventLog({ type: 'fallback_notify_claim', reason: 'compaction_io_skip', error: error instanceof Error ? error.message : String(error) });
  });
}

async function runWatcherCycle(): Promise<number> {
  await compactNotifyFallbackDeliveriesWhenDue();
  let processedRolloutCount = 0;
  if (authorityOnly) {
    const authorityBackoff = await resolveAuthorityPrimaryWatcherHealth();
    lastAuthorityBackoff = authorityBackoff;
    if (authorityBackoff.active) {
      await writeAuthorityBackoffState();
      return processedRolloutCount;
    }
  } else {
    lastAuthorityBackoff = createAuthorityBackoffState('');
  }
  if (!authorityOnly) {
    await ensureTrackedFilesWhenDue();
    processedRolloutCount = await pollFiles();
  }
  const cycleScope = await resolveCycleSessionScope();
  const controlPlaneSummary = await pumpTeamControlPlaneTick(cycleScope);
  if (!authorityOnly && !controlPlaneSummary.interactive_suppressed) {
    await runRalphWatcherBehaviorTick(cycleScope);
  }
  const ralphActive = lastRalphContinueSteer.last_reason === 'sent';
  const summary: CycleActivitySummary = processedRolloutCount > 0
    ? { active: true, reason: 'rollout_event' }
    : controlPlaneSummary.active
      ? controlPlaneSummary
      : ralphActive
        ? { active: true, reason: 'ralph_continue_steer' }
        : { active: false, reason: controlPlaneSummary.reason || lastRalphContinueSteer.last_reason || 'idle' };
  const nextDelayMs = updateAdaptivePollState(summary);
  await writeState({ last_cycle_activity: summary.reason });
  return nextDelayMs;
}

async function tick(): Promise<void> {
  if (stopping) return;
  if (await enforceLifecycleGuards()) return;
  const nextDelayMs = await runWatcherCycle();
  if (await enforceLifecycleGuards()) return;
  setTimeout(() => {
    void tick();
  }, nextDelayMs);
}

function shutdown(signal: string): void {
  void requestShutdown('signal', signal);
}

async function main(): Promise<void> {
  if (process.env.NODE_ENV === 'test' && process.env.OMX_NOTIFY_FALLBACK_TEST_FATAL === '1') {
    throw new Error('test fatal notify fallback failure');
  }
  // This process only classifies session liveness while polling; reuse matching
  // process observations across ticks like the HUD watch path instead of
  // re-running platform process-identity probes every cycle.
  enableReadOnlyProcessObservationCache();
  await mkdir(logsDir, { recursive: true }).catch(() => {});
  await mkdir(stateDir, { recursive: true }).catch(() => {});
  if (!existsSync(notifyScript)) {
    const reason = `notify script missing: ${notifyScript}`;
    await eventLog({ type: 'watcher_error', reason: 'notify_script_missing', notify_script: notifyScript });
    process.stderr.write(`notify-fallback-watcher: ${reason}\n`);
    process.exit(1);
  }

  if (!await registerPidFile()) return;
  await loadPersistedWatcherState();
  if (!(runOnce && authorityOnly)) {
    await eventLog({
      type: 'watcher_start',
      cwd,
      notify_script: notifyScript,
      authority_only: authorityOnly,
      poll_ms: pollMs,
      effective_poll_ms: adaptivePollState.current_ms,
      idle_max_poll_ms: idleMaxPollMs,
      once: runOnce,
      parent_pid: parentPid,
      pid_file: runOnce ? null : pidFilePath,
      max_lifetime_ms: maxLifetimeMs,
    });
  }
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGHUP', () => shutdown('SIGHUP'));

  if (await enforceLifecycleGuards()) return;

  if (runOnce) {
    await runWatcherCycle();
    if (!authorityOnly) {
      await eventLog({ type: 'watcher_once_complete', authority_only: authorityOnly, seen_turns: seenTurnKeys.size });
    }
    process.exit(0);
  }

  await tick();
}

main().catch(async (err) => {
  await mkdir(dirname(logPath), { recursive: true }).catch(() => {});
  const message = err instanceof Error ? err.message : safeString(err);
  await eventLog({
    type: 'watcher_error',
    reason: 'fatal',
    error: message,
  });
  process.stderr.write(`notify-fallback-watcher: fatal: ${message || 'unknown error'}\n`);
  process.exit(1);
});
