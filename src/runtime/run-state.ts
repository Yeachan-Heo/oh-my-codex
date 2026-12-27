import { constants, existsSync } from 'node:fs';
import { lstat, mkdir, open, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { getStateFilePath, resolveStateScope, type BeforeWritableCommit } from '../mcp/state-paths.js';
import {
  classifyRunOutcome,
  compatibilityRunOutcomeFromTerminalLifecycleOutcome,
  inferTerminalLifecycleOutcome,
  isTerminalRunOutcome,
  normalizeTerminalLifecycleOutcome,
  normalizeRunOutcome,
  type RunOutcome,
  type TerminalLifecycleOutcome,
} from './run-outcome.js';

import { withModeBindingOwnerTransaction } from '../state/mode-binding-lease.js';
import { pinAtomicFile } from '../state/pinned-atomic-file.js';
import { sessionOwnerFileIdentityMatches } from '../hooks/session.js';

const RUN_STATE_FILENAME = 'run-state.json';

export interface RunStateLike {
  active?: unknown;
  mode?: unknown;
  current_phase?: unknown;
  task_description?: unknown;
  started_at?: unknown;
  completed_at?: unknown;
  iteration?: unknown;
  max_iterations?: unknown;
  error?: unknown;
  outcome?: unknown;
  run_outcome?: unknown;
  lifecycle_outcome?: unknown;
  terminal_outcome?: unknown;
  question_enforcement?: unknown;
  owner_omx_session_id?: unknown;
  [key: string]: unknown;
}

export interface RunState {
  version: 1;
  mode: string;
  active: boolean;
  outcome: RunOutcome;
  lifecycle_outcome?: TerminalLifecycleOutcome;
  updated_at: string;
  current_phase?: string;
  task_description?: string;
  started_at?: string;
  completed_at?: string;
  iteration?: number;
  max_iterations?: number;
  error?: string;
  owner_omx_session_id?: string;
}

function optionalString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

function optionalFiniteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function terminalOutcomeFromPhase(phase: string | undefined): RunOutcome | null {
  if (!phase) return null;
  const normalized = normalizeRunOutcome(phase).outcome;
  return normalized && isTerminalRunOutcome(normalized) ? normalized : null;
}

export function deriveRunOutcomeFromModeState(state: RunStateLike): RunOutcome {
  if (state.active === true) return 'continue';

  const lifecycleOutcome = inferTerminalLifecycleOutcome(state as Record<string, unknown>, {
    includeQuestionEnforcement: true,
  });
  if (lifecycleOutcome) return compatibilityRunOutcomeFromTerminalLifecycleOutcome(lifecycleOutcome);

  const explicitOutcome = normalizeRunOutcome(state.outcome ?? state.run_outcome).outcome;
  if (explicitOutcome) return explicitOutcome;

  const phaseOutcome = terminalOutcomeFromPhase(optionalString(state.current_phase));
  if (phaseOutcome) return phaseOutcome;

  if (optionalString(state.error)) return 'failed';
  if (optionalString(state.completed_at)) return 'finish';

  return classifyRunOutcome(state.current_phase);
}

export function buildRunState(
  state: RunStateLike,
  existing?: Partial<RunState> | null,
  nowIso: string = new Date().toISOString(),
): RunState {
  const active = state.active === true;
  const outcome = deriveRunOutcomeFromModeState(state);
  const mode = optionalString(state.mode) ?? optionalString(existing?.mode) ?? 'unknown';
  const existingMode = optionalString(existing?.mode);
  const sameModeExisting = !existingMode || existingMode === mode;
  const existingLifecycleOutcome = !active && isTerminalRunOutcome(outcome) && sameModeExisting
    ? normalizeTerminalLifecycleOutcome(existing?.lifecycle_outcome).outcome
    : undefined;
  const lifecycleOutcome = normalizeTerminalLifecycleOutcome(
    state.lifecycle_outcome ?? state.terminal_outcome,
  ).outcome ?? inferTerminalLifecycleOutcome(state as Record<string, unknown>, {
    includeQuestionEnforcement: true,
  }) ?? (
    existingLifecycleOutcome
    && compatibilityRunOutcomeFromTerminalLifecycleOutcome(existingLifecycleOutcome) === outcome
      ? existingLifecycleOutcome
      : undefined
  );
  const next: RunState = {
    version: 1,
    mode,
    active,
    outcome,
    updated_at: nowIso,
  };

  if (lifecycleOutcome) next.lifecycle_outcome = lifecycleOutcome;

  const currentPhase = optionalString(state.current_phase);
  if (currentPhase) next.current_phase = currentPhase;

  const taskDescription = optionalString(state.task_description);
  if (taskDescription) next.task_description = taskDescription;

  const startedAt = optionalString(state.started_at) ?? optionalString(existing?.started_at);
  if (startedAt) next.started_at = startedAt;

  const completedAt = active
    ? undefined
    : optionalString(state.completed_at)
      ?? (isTerminalRunOutcome(outcome) ? optionalString(existing?.completed_at) ?? nowIso : undefined);
  if (completedAt) next.completed_at = completedAt;

  const iteration = optionalFiniteNumber(state.iteration);
  if (iteration !== undefined) next.iteration = iteration;

  const maxIterations = optionalFiniteNumber(state.max_iterations);
  if (maxIterations !== undefined) next.max_iterations = maxIterations;

  const error = optionalString(state.error);
  if (error) next.error = error;

  const ownerSessionId = optionalString(state.owner_omx_session_id);
  if (ownerSessionId) next.owner_omx_session_id = ownerSessionId;

  return next;
}

function getRunStatePath(workingDirectory?: string, sessionId?: string): string {
  return getStateFilePath(RUN_STATE_FILENAME, workingDirectory, sessionId);
}

async function writeAtomicFile(path: string, data: string): Promise<void> {
  const tmpPath = `${path}.tmp.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}`;
  await writeFile(tmpPath, data, 'utf-8');
  try {
    await rename(tmpPath, path);
  } catch (error) {
    await unlink(tmpPath).catch(() => {});
    throw error;
  }
}

async function readRunStateAtPath(path: string): Promise<RunState | null> {
  if (!existsSync(path)) return null;

  try {
    return JSON.parse(await readFile(path, 'utf-8')) as RunState;
  } catch {
    return null;
  }
}

export async function readRunState(
  workingDirectory?: string,
  explicitSessionId?: string,
): Promise<RunState | null> {
  const scope = await resolveStateScope(workingDirectory, explicitSessionId);
  return readRunStateAtPath(getRunStatePath(workingDirectory, scope.sessionId));
}

function isAutopilotSummary(value: RunStateLike | null, sessionId?: string): value is RunStateLike {
  return value?.version === 1 && value.mode === 'autopilot'
    && (value.owner_omx_session_id === undefined || value.owner_omx_session_id === sessionId)
    && (value.session_id === undefined || value.session_id === sessionId)
    && value.owner_codex_session_id === undefined;
}

function summaryVersion(info: Awaited<ReturnType<typeof lstat>>): string {
  return [info.dev, info.ino, info.size, info.mtimeMs].join(':');
}

/** Identify the file a retry may refresh even when its contents are temporarily unreadable. */
export async function captureAutopilotSummary(stateDir: string, primary: RunStateLike) {
  if (process.platform !== 'darwin' && process.platform !== 'linux') return undefined;
  try {
    const info = await lstat(join(stateDir, RUN_STATE_FILENAME));
    if (!info.isFile() || info.nlink !== 1) return undefined;
    return {
      version: summaryVersion(info),
      retired: primary.active === false && primary.mode === 'autopilot' ? optionalString(primary.started_at) : undefined,
    };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    return undefined;
  }
}

async function withAutopilotSummary<T>(
  path: string, sessionId: string | undefined,
  use: (previous: RunStateLike, pinned: Awaited<ReturnType<typeof pinAtomicFile>>, version: string) => Promise<T>,
): Promise<T | undefined> {
  if (!existsSync(path)) return;
  // Refresh requires both cross-process ownership and descriptor-relative
  // replacement. Never fall back to an unprotected path-based replacement.
  if (process.platform !== 'darwin' && process.platform !== 'linux') return;
  return withModeBindingOwnerTransaction(path, async () => {
    const visible = await lstat(path).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
    if (!visible?.isFile() || visible.nlink !== 1) return;
    const pinned = await pinAtomicFile(path);
    try {
      const bytes = pinned.bytes;
      if (!bytes) return;
      const confirmed = await lstat(path);
      if (!confirmed.isFile() || confirmed.nlink !== 1 || summaryVersion(confirmed) !== summaryVersion(visible)
        || confirmed.size !== bytes.length) throw new Error('Autopilot summary changed during capture');
      let previous: RunStateLike;
      try {
        previous = JSON.parse(bytes.toString('utf8'));
      } catch (error) {
        if (error instanceof SyntaxError) return;
        throw error;
      }
      if (!isAutopilotSummary(previous, sessionId)) return;
      return await use(previous, pinned, summaryVersion(confirmed));
    } finally {
      await pinned.close();
    }
  });
}

// A legacy summary can retain an active flag alongside a committed cancellation.
function hasStoppedAutopilotRun(state: RunStateLike): boolean {
  return state.active === false || inferTerminalLifecycleOutcome(state) === 'userinterlude'
    || normalizeRunOutcome(state.outcome).outcome === 'cancelled';
}

/** Replay validation is read-only, including on platforms without pinned replacement. */
export async function readAutopilotRunIdentity(stateDir: string, sessionId?: string) {
  const path = join(stateDir, RUN_STATE_FILENAME);
  if (!existsSync(path)) return undefined;
  const visible = await lstat(path);
  if (!visible.isFile() || visible.nlink !== 1) return undefined;
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const opened = await handle.stat();
    if (!opened.isFile() || opened.nlink !== 1 || !sessionOwnerFileIdentityMatches(visible, opened)
      || opened.size <= 0 || opened.size > 8 * 1024 * 1024) throw new Error('Unverifiable previous run summary');
    const buffer = Buffer.alloc(opened.size);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    const current = await lstat(path);
    if (bytesRead !== opened.size || current.nlink !== 1 || !current.isFile()
      || !sessionOwnerFileIdentityMatches(current, opened) || current.size !== opened.size
      || current.mtimeMs !== opened.mtimeMs) throw new Error('Previous run summary changed');
    const prior = JSON.parse(buffer.toString('utf8'));
    if (!isAutopilotSummary(prior, sessionId) || typeof prior.active !== 'boolean') return undefined;
    return { startedAt: optionalString(prior.started_at), stopped: hasStoppedAutopilotRun(prior) };
  } finally {
    await handle.close();
  }
}

/** Inactive detail can be stale. Repair only the same run, before any child writes. */
export async function canResumeAutopilot(
  stateDir: string, primary: RunStateLike | null, sessionId?: string,
): Promise<boolean> {
  if (primary?.active === true) return true;
  if (primary && (primary.current_phase === 'cleared' || optionalString(primary.completed_at)
    || inferTerminalLifecycleOutcome(primary) === 'userinterlude'
    || terminalOutcomeFromPhase(optionalString(primary.current_phase)))) return false;
  const start = optionalString(primary?.started_at);
  if (start && !Number.isFinite(Date.parse(start))) return false;
  const previous = await readAutopilotRunIdentity(stateDir, sessionId);
  if (!previous) return true;
  if (!previous.startedAt) return !previous.stopped;
  return !!start && (previous.startedAt !== start || !previous.stopped);
}

/**
 * Bring an existing supervisor summary up to date while the caller owns the
 * primary Autopilot lease. Every mode that publishes a summary takes the
 * shared run-state lease last. Only a later, explicit start can supersede
 * the same session's terminal record. Never displace another active run.
 * Return true only after the matching summary is published.
 */
export async function refreshAutopilotRunState(
  stateDir: string, state: RunStateLike, sessionId: string | undefined,
  beforeCommit: BeforeWritableCommit, predecessor?: RunStateLike | null, activation?: 'start' | 'retry',
): Promise<boolean | undefined> {
  const path = join(stateDir, RUN_STATE_FILENAME);
  const started = optionalString(state.started_at);
  if (!started || state.mode !== 'autopilot') return;
  if ((state.owner_omx_session_id !== undefined && state.owner_omx_session_id !== sessionId)
    || (state.session_id !== undefined && state.session_id !== sessionId)) return;
  return withAutopilotSummary(path, sessionId, async (previous, pinned, version) => {
    const priorStart = optionalString(previous.started_at);
    if (!priorStart) return;
    if (priorStart === started && state.active === true && hasStoppedAutopilotRun(previous)) return;
    // A continuation may repair stale detail, but only an explicit start
    // or a retry of that start may replace a different run.
    if (priorStart !== started) {
      if (!activation || state.active !== true) return;
      const original = optionalString(predecessor?.started_at);
      if (activation === 'start' && (predecessor?.active === true || original === started)) return;
      const retry = state.run_summary_retry as { version?: string; retired?: string } | undefined;
      if (retry && retry.version !== version) {
        throw new Error('Autopilot summary was replaced before recovery');
      }
      // Older releases could leave the retired supervisor's summary active.
      const retired = activation === 'retry' ? optionalString(retry?.retired)
        : predecessor?.mode === 'autopilot' && predecessor.active === false ? original : undefined;
      if (previous.active !== false && retired !== priorStart) return;
    }
    const owner = previous.owner_omx_session_id ?? state.owner_omx_session_id;
    const next = buildRunState({ ...state, owner_omx_session_id: owner });
    const payload = JSON.stringify(next, null, 2);
    await beforeCommit({ site: 'run-state.mode-sync', kind: 'write', path });
    await pinned.replace(Buffer.from(payload));
    return true;
  });
}

export async function syncRunStateFromModeState(
  state: RunStateLike,
  workingDirectory?: string,
  explicitSessionId?: string,
  options: { beforeCommit?: BeforeWritableCommit; targetPath?: string } = {},
): Promise<RunState> {
  const scope = options.targetPath ? undefined : await resolveStateScope(workingDirectory, explicitSessionId);
  const path = options.targetPath ?? getRunStatePath(workingDirectory, scope!.sessionId);
  await mkdir(options.targetPath ? dirname(path) : scope!.stateDir, { recursive: true });

  return withModeBindingOwnerTransaction(path, async () => {
    const next = buildRunState(state, await readRunStateAtPath(path));
    await options.beforeCommit?.({ site: 'run-state.mode-sync', kind: 'write', path });
    await writeAtomicFile(path, JSON.stringify(next, null, 2));
    return next;
  });
}
