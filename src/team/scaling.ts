/**
 * Dynamic worker scaling for team mode — Phase 1: Manual Scaling.
 *
 * Provides scale_up (add workers mid-session) and scale_down (drain + remove idle workers).
 * Gated behind the OMX_TEAM_SCALING_ENABLED environment variable.
 *
 * Key design decisions:
 * - Monotonic worker index counter (next_worker_index in config) ensures unique names
 * - File-based scaling lock prevents concurrent scale operations
 * - Worker-published idle/done status for graceful scale_down
 */

import { randomUUID } from 'crypto';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'path';
import { mkdir, readFile, realpath, rm, writeFile } from 'fs/promises';
import { existsSync } from 'fs';
import { readMultiplexerConfig } from '../config/multiplexer.js';
import {
  HerdrError,
  ensureHerdrServer,
  herdrWorkspaceIdFromPaneId,
  isHerdrBinaryCallable,
  isHerdrPaneId,
  isHerdrWorkerAlive,
  resolveHerdrBinary,
  spawnOneHerdrWorker,
  submitToHerdrWorker,
  teardownHerdrWorker,
  type HerdrWorkerSpawnPlan,
} from './herdr-session.js';
import {
  sanitizeTeamName,
  isTmuxAvailable,
  waitForWorkerReady,
  dismissTrustPromptIfPresent,
  isWorkerAlive,
  buildWorkerProcessLaunchSpec,
  buildWorkerStartupCommand,
  trustWorkerMiseConfigIfAvailable,
  writeWorkerStartupScriptCommand,
  resolveTeamWorkerCliForResolvedLaunchArgs,
  assertTeamWorkerCliPolicyCompatibility,
  readPaneTeamOwnerTagResult,
  teardownWorkerPanes,
  type TeamWorkerCli,
} from './tmux-session.js';
import { readExactPaneProofSync } from './exact-pane.js';
import { spawnSync } from 'child_process';
import {
  teamReadConfig as readTeamConfig,
  teamSaveConfig as saveTeamConfig,
  teamWriteWorkerIdentity as writeWorkerIdentity,
  teamReadManifest as readTeamManifestV2,
  teamNormalizePolicy as normalizeTeamPolicy,
  teamReadWorkerStatus as readWorkerStatus,
  teamWithScalingLock as withScalingLock,
  teamWithTaskMembershipBarrier as withTaskMembershipBarrier,
  recoverTeamMembershipTaskTransaction,
  commitTeamMembershipTaskTransaction,
  finalizeTeamMembershipTaskTransaction,
  writeAtomic,
  teamRemoveDurableFile as removeDurableFile,
  teamAppendEvent as appendTeamEvent,
  teamCreateTask as createStateTask,
  teamListTasks as listTasks,
  teamReadTask as readTask,
  teamMarkDispatchRequestNotified as markDispatchRequestNotified,
  teamReadDispatchRequest as readDispatchRequest,
  teamTransitionDispatchRequest as transitionDispatchRequest,
  teamRemoveDispatchRequestsForWorkers as removeDispatchRequestsForWorkers,
  type TeamConfig,
  type TeamTask,
  type WorkerInfo,
} from './team-ops.js';
import {
  queueInboxInstruction,
  waitForDispatchReceipt,
  type DispatchOutcome,
} from './mcp-comm.js';
import {
  generateInitialInbox,
  buildTriggerDirective,
  writeWorkerRoleInstructionsFile,
  writeWorkerWorktreeRootAgentsFile,
  removeWorkerWorktreeRootAgentsFile,
  writeWorkerExperimentSessionContextFile,
} from './worker-bootstrap.js';
import {
  OMX_BYPASS_DEFAULT_SYSTEM_PROMPT_ENV,
  OMX_TEAM_WORKER_PROMPT_EXPERIMENT_ENV,
  resolveWorkerPromptExperiment,
} from './worker-prompt-experiment.js';
import { buildTeamWorkerGoalInstruction } from './goal-workflow.js';
import { loadRolePrompt } from './role-router.js';
import { composeRoleInstructionsForRole } from '../agents/native-config.js';
import { codexPromptsDir } from '../utils/paths.js';
import { readDirectiveLines } from '../utils/directives.js';
import { normalizeTmuxLiteralLinebreaks } from '../utils/tmux-literal.js';
import { resolveCodexHomeForChildExport, resolveCodexHomeForLaunch } from '../cli/codex-home.js';
import {
  parseTeamWorkerLaunchArgs,
  resolveTeamWorkerLaunchArgs,
  resolveAgentDefaultModel,
  resolveAgentReasoningEffort,
  shouldHonorAgentRoleModel,
  TEAM_WORKER_INHERITED_MODEL_ENV,
  type TeamReasoningEffort,
} from './model-contract.js';
import { resolveCanonicalTeamStateRoot } from './state-root.js';
import {
  archiveIgnoredCompletionEvidence,
  ensureWorktree,
  planWorktreeTarget,
  rollbackProvisionedWorktrees,
  type EnsureWorktreeResult,
  type PlannedWorktreeTarget,
  type WorktreeMode,
} from './worktree.js';
import { withTaskClaimLock } from './state/locks.js';

import {
  buildApprovedTeamHandoffSection,
  resolvePersistedApprovedTeamExecutionContinuityState,
  type PersistedApprovedTeamExecutionContinuityState,
} from './approved-execution.js';
import {
  readPersistedTeamUltragoalContext,
  renderLeaderOwnedUltragoalContextSection,
} from './ultragoal-context.js';

const TASK_CLAIM_LOCK_STALE_MS = 5 * 60 * 1000;

async function withTaskClaimLocks<T>(
  teamName: string,
  taskIds: readonly string[],
  cwd: string,
  fn: () => Promise<T>,
): Promise<T> {
  const uniqueTaskIds = [...new Set(taskIds)].sort((left, right) => Number(left) - Number(right));
  const teamDir = (name: string, lockCwd: string) => join(resolveCanonicalTeamStateRoot(lockCwd), 'team', name);
  const locks = {
    teamDir,
    taskClaimLockDir: (name: string, taskId: string, lockCwd: string) => (
      join(teamDir(name, lockCwd), 'claims', `task-${taskId}.lock`)
    ),
    mailboxLockDir: (name: string, workerName: string, lockCwd: string) => (
      join(teamDir(name, lockCwd), 'mailbox', `.lock-${workerName}`)
    ),
  };
  const acquire = async (index: number): Promise<T> => {
    if (index >= uniqueTaskIds.length) return await fn();
    const taskId = uniqueTaskIds[index]!;
    const locked = await withTaskClaimLock(
      teamName,
      taskId,
      cwd,
      TASK_CLAIM_LOCK_STALE_MS,
      locks,
      async () => await acquire(index + 1),
    );
    if (!locked.ok) throw new Error(`Timed out acquiring task claim lock for ${teamName}/${taskId}`);
    return locked.value;
  };
  return await acquire(0);
}

// ── Environment gate ──────────────────────────────────────────────────────────

const OMX_TEAM_SCALING_ENABLED_ENV = 'OMX_TEAM_SCALING_ENABLED';
const WORKTREE_TRIGGER_STATE_ROOT = '$OMX_TEAM_STATE_ROOT';

export function isScalingEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = env[OMX_TEAM_SCALING_ENABLED_ENV];
  if (!raw) return false;
  const normalized = raw.trim().toLowerCase();
  return ['1', 'true', 'yes', 'on', 'enabled'].includes(normalized);
}

type ScalePaneInstance = {
  paneId: string;
  pid: number;
  sessionName: string;
  sessionId: string;
  windowId: string;
  teamOwnerId: string;
};

type ScaleUpWorkerInfo = WorkerInfo & {
  /** tmux-only pane identities; herdr workers are addressed by pane_id. */
  session_id?: string;
  window_id?: string;
};

const SCALE_PANE_INSTANCE_FORMAT = '#{pane_id}\t#{pane_pid}\t#{session_name}\t#{session_id}\t#{window_id}\t#{@omx_team_pane_owner_id}';
const SCALE_SPLIT_RECEIPT_FORMAT = '#{pane_id}\t#{pane_pid}\t#{session_name}\t#{session_id}\t#{window_id}';

type ScalePaneBirth = Omit<ScalePaneInstance, 'teamOwnerId'>;

function scaleTransactionReceipt(): string {
  return `omx-scale-${randomUUID()}`;
}

function hasExactScaleReceipt(stdout: string, receipt: string): boolean {
  return stdout === `${receipt}\n` || stdout === `${receipt}\r\n`;
}

function runScalePaneTransaction(
  pane: ScalePaneInstance,
  effect: string,
  receipt: string = scaleTransactionReceipt(),
): boolean {
  const result = spawnSync('tmux', [
    'if-shell', '-F', '-t', pane.paneId, buildScalePaneAuthorityCondition(pane),
    `${effect} ; display-message -p ${quoteTmuxCommand(receipt)}`,
    "display-message -p ''",
  ], { encoding: 'utf-8' });
  return result.status === 0 && hasExactScaleReceipt(result.stdout || '', receipt);
}

function tagScalePaneWithAuthority(pane: ScalePaneBirth, teamOwnerId: string): ScalePaneInstance | null {
  const comparisons = [
    ['pane_id', pane.paneId],
    ['pane_pid', String(pane.pid)],
    ['session_name', pane.sessionName],
    ['session_id', pane.sessionId],
    ['window_id', pane.windowId],
  ].map(([field, expected]) => `#{==:#{${field}},${expected}}`);
  const condition = comparisons.reduce((combined, comparison) => `#{&&:${combined},${comparison}}`);
  const receipt = scaleTransactionReceipt();
  const result = spawnSync('tmux', [
    'if-shell', '-F', '-t', pane.paneId, condition,
    `set-option -p -t ${pane.paneId} @omx_team_pane_owner_id ${quoteTmuxCommand(teamOwnerId)} ; display-message -p ${quoteTmuxCommand(receipt)}`,
    "display-message -p ''",
  ], { encoding: 'utf-8' });
  if (result.status !== 0 || !hasExactScaleReceipt(result.stdout || '', receipt)) return null;
  return { ...pane, teamOwnerId };
}

function killScalePaneWithAuthority(pane: ScalePaneInstance): boolean {
  return runScalePaneTransaction(pane, `kill-pane -t ${pane.paneId}`);
}

function parseScalePaneInstance(value: string): ScalePaneInstance | null {
  const fields = value.trim().split('\t');
  if (fields.length !== 6) return null;
  const [paneId, pidText, sessionName, sessionId, windowId, teamOwnerId] = fields;
  const pid = Number(pidText);
  if (!/^%[0-9]+$/.test(paneId) || !Number.isSafeInteger(pid) || pid <= 0
    || !sessionName || !/^\$[0-9]+$/.test(sessionId) || !/^@[0-9]+$/.test(windowId) || !teamOwnerId) return null;
  return { paneId, pid, sessionName, sessionId, windowId, teamOwnerId };
}

function readScalePaneInstance(paneId: string): ScalePaneInstance | null {
  const result = spawnSync('tmux', ['display-message', '-p', '-t', paneId, SCALE_PANE_INSTANCE_FORMAT], { encoding: 'utf-8' });
  return result.status === 0 ? parseScalePaneInstance(result.stdout || '') : null;
}

function quoteTmuxCommand(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

function buildScalePaneAuthorityCondition(instance: ScalePaneInstance): string {
  const comparisons = [
    ['pane_id', instance.paneId],
    ['pane_pid', String(instance.pid)],
    ['session_name', instance.sessionName],
    ['session_id', instance.sessionId],
    ['window_id', instance.windowId],
    ['@omx_team_pane_owner_id', instance.teamOwnerId],
  ].map(([field, expected]) => `#{==:#{${field}},${expected}}`);
  return comparisons.reduce((condition, comparison) => `#{&&:${condition},${comparison}}`);
}

function splitWorkerPaneWithScaleAuthority(
  source: ScalePaneInstance,
  splitDirection: string,
  workerCwd: string,
  command: string,
): ScalePaneBirth | null {
  const receipt = scaleTransactionReceipt();
  const splitCommand = [
    'split-window', splitDirection, '-t', source.paneId, '-d', '-P', '-F', `${SCALE_SPLIT_RECEIPT_FORMAT}\t${receipt}`,
    '-c', workerCwd, command,
  ].map(quoteTmuxCommand).join(' ');
  const result = spawnSync('tmux', [
    'if-shell', '-F', '-t', source.paneId, buildScalePaneAuthorityCondition(source), splitCommand, "display-message -p ''",
  ], { encoding: 'utf-8' });
  if (result.status !== 0) return null;
  const fields = (result.stdout || '').replace(/\r?\n$/, '').split('\t');
  if (fields.length !== 6 || fields[5] !== receipt) return null;
  const [paneId, pidText, sessionName, sessionId, windowId] = fields;
  const pid = Number(pidText);
  if (!/^%[0-9]+$/.test(paneId) || !Number.isSafeInteger(pid) || pid <= 0
    || !sessionName || !sessionId || !/^\$[0-9]+$/.test(sessionId) || !/^@[0-9]+$/.test(windowId)) return null;
  return { paneId, pid, sessionName, sessionId, windowId };
}


function assertScalingEnabled(env: NodeJS.ProcessEnv = process.env): void {
  if (!isScalingEnabled(env)) {
    throw new Error(
      `Dynamic scaling is disabled. Set ${OMX_TEAM_SCALING_ENABLED_ENV}=1 to enable.`,
    );
  }
}

function joinContextSections(...sections: Array<string | undefined>): string | undefined {
  const present = sections.filter((section): section is string => Boolean(section?.trim()));
  return present.length > 0 ? present.join('\n\n') : undefined;
}

// ── Result types ──────────────────────────────────────────────────────────────

export interface ScaleUpResult {
  ok: true;
  addedWorkers: WorkerInfo[];
  newWorkerCount: number;
  nextWorkerIndex: number;
}

export interface ScaleDownResult {
  ok: true;
  removedWorkers: string[];
  newWorkerCount: number;
}

export interface ScaleError {
  ok: false;
  error: string;
}

type ScaleUpTaskInput = {
  subject: string;
  description: string;
  owner?: string;
  blocked_by?: string[];
  role?: string;
};

interface ScaleUpWorkerLaunchPlan {
  readonly workerIndex: number;
  readonly workerName: string;
  readonly runtimeRole: string;
  readonly workerLaunchArgs: string[];
  readonly workerCli: TeamWorkerCli;
  readonly mixedTaskRoles: readonly string[];
}

function buildScaleUpWorkerLaunchPlans(params: {
  count: number;
  nextWorkerIndex: number;
  agentType: string;
  existingTasks: readonly Pick<TeamTask, 'owner' | 'role'>[];
  incomingTasks: readonly ScaleUpTaskInput[];
  launchEnv: NodeJS.ProcessEnv;
  codexHomeOverride?: string;
}): readonly ScaleUpWorkerLaunchPlan[] {
  const taskAssignments = [...params.existingTasks, ...params.incomingTasks];
  const plans: ScaleUpWorkerLaunchPlan[] = [];

  for (let offset = 0; offset < params.count; offset += 1) {
    const workerIndex = params.nextWorkerIndex + offset;
    const workerName = `worker-${workerIndex}`;
    const workerTaskRoles = taskAssignments
      .filter((task) => task.owner === workerName)
      .map((task) => task.role)
      .filter((role): role is string => Boolean(role));
    const uniqueTaskRoles = new Set(workerTaskRoles);
    const runtimeRole = workerTaskRoles.length > 0 && uniqueTaskRoles.size === 1
      ? workerTaskRoles[0]!
      : params.agentType;
    const preferredReasoning = resolveAgentReasoningEffort(runtimeRole, params.codexHomeOverride)
      ?? resolveAgentReasoningEffort(params.agentType, params.codexHomeOverride);
    const workerLaunchArgs = resolveWorkerLaunchArgsForScaling(
      params.launchEnv,
      runtimeRole,
      preferredReasoning,
      params.codexHomeOverride,
    );
    const workerCli = resolveTeamWorkerCliForResolvedLaunchArgs(
      offset + 1,
      params.count,
      workerLaunchArgs,
      params.launchEnv,
    );
    assertTeamWorkerCliPolicyCompatibility(workerCli, workerLaunchArgs);
    const immutableWorkerLaunchArgs = [...workerLaunchArgs];
    Object.freeze(immutableWorkerLaunchArgs);
    plans.push(Object.freeze({
      workerIndex,
      workerName,
      runtimeRole,
      workerLaunchArgs: immutableWorkerLaunchArgs,
      workerCli,
      mixedTaskRoles: Object.freeze([...uniqueTaskRoles]),
    }));
  }

  return Object.freeze(plans);
}

function resolveInstructionStateRoot(worktreePath?: string | null): string | undefined {
  return worktreePath ? WORKTREE_TRIGGER_STATE_ROOT : undefined;
}

function hasScaleUpFailureInjection(env: NodeJS.ProcessEnv, phase: string): boolean {
  return env.OMX_TEAM_SCALE_UP_INJECT_FAILURE?.split(',').map((value) => value.trim()).includes(phase) ?? false;
}

function throwIfScaleUpFailureInjected(env: NodeJS.ProcessEnv, phase: string): void {
  if (hasScaleUpFailureInjection(env, phase)) {
    throw new Error(`injected_scale_up_failure:${phase}`);
  }
}

function recoverCreatedWorktreeAfterEnsureFailure(
  plan: PlannedWorktreeTarget,
  worktreePathExistedBeforeEnsure: boolean,
  branchExistedBeforeEnsure: boolean,
): EnsureWorktreeResult | null {
  if (worktreePathExistedBeforeEnsure || !existsSync(plan.worktreePath)) return null;

  const commonDir = spawnSync('git', ['rev-parse', '--git-common-dir'], {
    cwd: plan.worktreePath,
    encoding: 'utf-8',
    windowsHide: true,
  });
  const repoCommonDir = spawnSync('git', ['rev-parse', '--git-common-dir'], {
    cwd: plan.repoRoot,
    encoding: 'utf-8',
    windowsHide: true,
  });
  if (
    commonDir.status !== 0
    || repoCommonDir.status !== 0
    || resolve(plan.worktreePath, (commonDir.stdout || '').trim())
      !== resolve(plan.repoRoot, (repoCommonDir.stdout || '').trim())
  ) {
    return null;
  }

  if (plan.branchName) {
    const branch = spawnSync('git', ['symbolic-ref', '-q', 'HEAD'], {
      cwd: plan.worktreePath,
      encoding: 'utf-8',
      windowsHide: true,
    });
    if (branch.status !== 0 || (branch.stdout || '').trim() !== `refs/heads/${plan.branchName}`) return null;
  } else {
    const head = spawnSync('git', ['rev-parse', 'HEAD'], {
      cwd: plan.worktreePath,
      encoding: 'utf-8',
      windowsHide: true,
    });
    const branch = spawnSync('git', ['symbolic-ref', '-q', 'HEAD'], {
      cwd: plan.worktreePath,
      encoding: 'utf-8',
      windowsHide: true,
    });
    if (head.status !== 0 || branch.status === 0 || (head.stdout || '').trim() !== plan.baseRef) return null;
  }

  return {
    enabled: true,
    repoRoot: plan.repoRoot,
    worktreePath: plan.worktreePath,
    detached: plan.detached,
    branchName: plan.branchName,
    created: true,
    reused: false,
    createdBranch: Boolean(plan.branchName && !branchExistedBeforeEnsure),
  };
}

interface ScaleUpApprovedExecutionGate {
  ok: true;
  approvedContextSection?: string;
}

function assertUnreachableApprovedExecutionState(state: never): never {
  throw new Error(`unreachable_scale_up_approved_execution_state:${JSON.stringify(state)}`);
}

function resolveScaleUpApprovedExecutionGate(
  teamName: string,
  approvedExecutionState: PersistedApprovedTeamExecutionContinuityState,
): ScaleUpApprovedExecutionGate | ScaleError {
  switch (approvedExecutionState.status) {
    case 'missing':
      return { ok: true };
    case 'malformed':
      return { ok: false, error: `approved_execution_binding_malformed:${teamName}` };
    case 'ambiguous':
      return {
        ok: false,
        error: `approved_execution_binding_ambiguous:${approvedExecutionState.binding.prd_path}:${approvedExecutionState.binding.task}`,
      };
    case 'stale':
      return {
        ok: false,
        error: `approved_execution_binding_stale:${approvedExecutionState.binding.prd_path}:${approvedExecutionState.binding.task}`,
      };
    case 'valid':
      return {
        ok: true,
        approvedContextSection: buildApprovedTeamHandoffSection(approvedExecutionState.approvedHint),
      };
    default:
      return assertUnreachableApprovedExecutionState(approvedExecutionState);
  }
}

function resolveLegacyScaledTeamWorktreeMode(config: Pick<TeamConfig, 'name' | 'workspace_mode' | 'worktree_mode' | 'workers'>): WorktreeMode {
  if (config.worktree_mode) return config.worktree_mode;
  if (config.workspace_mode !== 'worktree') return { enabled: false };

  const workersWithMetadata = config.workers.filter((worker) =>
    worker.worktree_path || worker.worktree_branch || typeof worker.worktree_detached === 'boolean',
  );
  if (workersWithMetadata.length === 0) {
    throw new Error(`scale_up_missing_team_worktree_contract:${config.name}`);
  }

  if (workersWithMetadata.some((worker) => worker.worktree_detached === true)) {
    return { enabled: true, detached: true, name: null };
  }

  const branchPrefixes = new Set(
    workersWithMetadata
      .map((worker) => worker.worktree_branch?.trim())
      .filter((branch): branch is string => Boolean(branch))
      .map((branch) => {
        const match = /^(.*)\/worker-\d+$/.exec(branch);
        return match?.[1]?.trim() || '';
      })
      .filter(Boolean),
  );

  if (branchPrefixes.size === 1) {
    return { enabled: true, detached: false, name: [...branchPrefixes][0] };
  }

  throw new Error(`scale_up_missing_team_worktree_contract:${config.name}`);
}

function resolveScaleUpWorktreeMode(config: TeamConfig): WorktreeMode {
  if (config.workspace_mode !== 'worktree') return { enabled: false };
  try {
    return resolveLegacyScaledTeamWorktreeMode(config);
  } catch (error) {
    if (error instanceof Error && error.message === `scale_up_missing_team_worktree_contract:${config.name}`) {
      return { enabled: true, detached: true, name: null };
    }
    throw error;
  }
}

export async function notifyWorkerPaneOutcome(
  sessionName: string,
  message: string,
  paneId?: string,
  expectedPanePid?: number,
  expectedTeamOwnerId?: string,
  expectedSessionId?: string,
  expectedWindowId?: string,
): Promise<DispatchOutcome> {
  try {
    if (!paneId || !expectedPanePid || !expectedTeamOwnerId || !expectedSessionId || !expectedWindowId) {
      throw new Error(`scale_up_final_send_authority_missing:${paneId ?? 'unknown'}`);
    }
    const pane: ScalePaneInstance = {
      paneId,
      pid: expectedPanePid,
      sessionName,
      sessionId: expectedSessionId,
      windowId: expectedWindowId,
      teamOwnerId: expectedTeamOwnerId,
    };
    if (!runScalePaneTransaction(
      pane,
      `send-keys -t ${paneId} -l -- ${quoteTmuxCommand(normalizeTmuxLiteralLinebreaks(message))} ; send-keys -t ${paneId} Enter`,
    )) {
      throw new Error(`scale_up_final_send_authority_lost:${paneId}`);
    }
    return { ok: true, transport: 'tmux_send_keys', reason: 'tmux_send_keys_sent' };
  } catch (error) {
    return {
      ok: false,
      transport: 'tmux_send_keys',
      reason: `tmux_send_keys_failed:${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

// ── Scale Up ──────────────────────────────────────────────────────────────────

/**
 * Add workers to a running team mid-session.
 *
 * Acquires the file-based scaling lock, reads the current config,
 * validates capacity, creates new tmux panes, and bootstraps workers.
 */
export async function scaleUp(
  teamName: string,
  count: number,
  agentType: string,
  tasks: ScaleUpTaskInput[],
  cwd: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<ScaleUpResult | ScaleError> {
  assertScalingEnabled(env);

  if (!Number.isInteger(count) || count < 1) {
    return { ok: false, error: `count must be a positive integer (got ${count})` };
  }

  const sanitized = sanitizeTeamName(teamName);
  const leaderCwd = resolve(cwd);

  // Try to read team config early to use its persisted backend instead of env backend.
  // If team doesn't exist yet, we'll validate backends based on env and fail later with
  // a clearer "Team not found" message in the locking phase.
  const existingConfig = await readTeamConfig(sanitized, leaderCwd).catch(() => null);
  const backend = existingConfig?.worker_launch_mode === 'herdr' ? 'herdr' : readMultiplexerConfig({ env }).backend;
  if (backend === 'herdr' && !(await isHerdrBinaryCallable(resolveHerdrBinary(env), env))) {
    return {
      ok: false,
      error: 'herdr backend is selected but the herdr binary is not callable. Install from https://herdr.dev and retry.',
    };
  }
  if (backend !== 'herdr' && !isTmuxAvailable()) {
    return { ok: false, error: 'tmux is not available' };
  }

  return await withScalingLock(sanitized, leaderCwd, async (): Promise<ScaleUpResult | ScaleError> => {
    return await withTaskMembershipBarrier(sanitized, leaderCwd, async () => {
    const config = await readTeamConfig(sanitized, leaderCwd);
    if (!config) {
      return { ok: false, error: `Team ${sanitized} not found` };
    }
    const originalConfig = JSON.parse(JSON.stringify(config)) as TeamConfig;
    const configPath = join(resolveCanonicalTeamStateRoot(leaderCwd), 'team', sanitized, 'config.json');
    const manifestPath = join(resolveCanonicalTeamStateRoot(leaderCwd), 'team', sanitized, 'manifest.v2.json');
    const originalManifestBytes = existsSync(manifestPath) ? await readFile(manifestPath, 'utf8') : null;

    const maxWorkers = config.max_workers;
    const currentCount = config.workers.length;
    if (currentCount + count > maxWorkers) {
      return {
        ok: false,
        error: `Cannot add ${count} workers: would exceed max_workers (${currentCount} + ${count} > ${maxWorkers})`,
      };
    }

    const teamStateRoot = config.team_state_root ?? resolveCanonicalTeamStateRoot(leaderCwd);
    // Issue #3629: keep the project-derived home for the leader-side
    // resolution pass (model/reasoning overrides in <project>/.codex), but
    // export only a child-safe value into the worker env. Project-scope
    // workers re-resolve scope and credential provenance in their own
    // process instead of inheriting an unauthenticated CODEX_HOME.
    const codexHomeForResolution = resolveCodexHomeForLaunch(leaderCwd, env);
    const codexHomeOverride = resolveCodexHomeForChildExport(env);
    const launchEnv = codexHomeForResolution
      ? { ...env, CODEX_HOME: codexHomeForResolution }
      : env;
    const workerPromptExperiment = resolveWorkerPromptExperiment(launchEnv);
    // Build and validate every launch plan before any task, directory, worktree,
    // pane, process, or config mutation. The plan is the sole source of launch
    // policy; later task materialization must not alter it.
    const initialNextIndex = config.next_worker_index ?? (currentCount + 1);
    let workerLaunchPlans: readonly ScaleUpWorkerLaunchPlan[];
    try {
      const existingTasks = await listTasks(sanitized, leaderCwd);
      workerLaunchPlans = buildScaleUpWorkerLaunchPlans({
        count,
        nextWorkerIndex: initialNextIndex,
        agentType,
        existingTasks,
        incomingTasks: tasks,
        launchEnv,
        codexHomeOverride: codexHomeForResolution,
      });
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
    let nextIndex = initialNextIndex;
    const sessionName = config.tmux_session;
    const manifest = await readTeamManifestV2(sanitized, leaderCwd);
    const dispatchPolicy = normalizeTeamPolicy(manifest?.policy, {
      display_mode: manifest?.policy?.display_mode === 'split_pane' ? 'split_pane' : 'auto',
      worker_launch_mode: config.worker_launch_mode,
    });
    const approvedExecutionState = await resolvePersistedApprovedTeamExecutionContinuityState(
      sanitized,
      config.leader_cwd ?? leaderCwd,
      config.team_state_root ?? teamStateRoot,
    );
    const approvedExecutionGate = resolveScaleUpApprovedExecutionGate(
      sanitized,
      approvedExecutionState,
    );
    if (!approvedExecutionGate.ok) {
      return approvedExecutionGate;
    }
    const persistedUltragoalContext = await readPersistedTeamUltragoalContext(
      sanitized,
      config.leader_cwd ?? leaderCwd,
      config.team_state_root ?? teamStateRoot,
    );
    const approvedContextSection = joinContextSections(
      approvedExecutionGate.approvedContextSection,
      renderLeaderOwnedUltragoalContextSection(persistedUltragoalContext),
    );
    // Herdr teams scale inside the existing workspace: no tmux split target,
    // owner tag, or pane-PID proof applies (herdr pane ids are never reused,
    // so the recorded pane id is itself the stable address).
    const herdrBackend = config.worker_launch_mode === 'herdr';
    const herdrWorkspacePane = herdrBackend
      ? config.workers.find((worker) => typeof worker.pane_id === 'string' && isHerdrPaneId(worker.pane_id))
      : undefined;
    const herdrWorkspaceId = herdrWorkspacePane?.pane_id
      ? herdrWorkspaceIdFromPaneId(herdrWorkspacePane.pane_id as string)
      : null;
    if (herdrBackend && !herdrWorkspaceId) {
      return {
        ok: false,
        error: `scale_up_herdr_workspace_unavailable:${sanitized}:no worker pane id to derive the herdr workspace from`,
      };
    }
    if (herdrBackend) {
      try {
        await ensureHerdrServer({ env: launchEnv });
      } catch (error) {
        return {
          ok: false,
          error: `scale_up_herdr_server_unavailable:${sanitized}:${error instanceof Error ? error.message : String(error)}`,
        };
      }
    }
    const initialSplitTargetCandidate = config.workers[config.workers.length - 1];
    const initialSplitTargetWorker = initialSplitTargetCandidate?.pane_id?.trim()
      ? initialSplitTargetCandidate
      : undefined;
    const initialSplitTarget = initialSplitTargetWorker?.pane_id ?? config.leader_pane_id ?? '';
    if (!herdrBackend) {
    const initialSplitTargetOwnerId = typeof config.tmux_pane_owner_id === 'string'
      ? config.tmux_pane_owner_id.trim()
      : '';
    if (!initialSplitTargetOwnerId) {
      return {
        ok: false,
        error: `scale_up_split_target_owner_unavailable:${initialSplitTarget}`,
      };
    }
    let initialExpectedSplitTargetPid = initialSplitTargetWorker
      ? initialSplitTargetWorker.pid
      : config.leader_pane_pid;
    if (
      typeof initialExpectedSplitTargetPid !== 'number'
      || !Number.isSafeInteger(initialExpectedSplitTargetPid)
      || initialExpectedSplitTargetPid <= 0
    ) {
      // Legacy configs may lack a persisted PID, but the persisted pane ID and
      // canonical owner remain mandatory. Pin only the exact live pane proven
      // from one global snapshot, then re-prove it after reading the owner tag
      // so a recycled pane ID cannot be backfilled.
      const migrationProof = readExactPaneProofSync(initialSplitTarget);
      if (migrationProof.status !== 'live') {
        return {
          ok: false,
          error: `scale_up_split_target_proof_unavailable:${initialSplitTarget}:${migrationProof.reason}`,
        };
      }
      const migrationOwner = readPaneTeamOwnerTagResult(migrationProof.paneId);
      if (migrationOwner.status !== 'value' || migrationOwner.value !== initialSplitTargetOwnerId) {
        return {
          ok: false,
          error: `scale_up_split_target_owner_changed:${migrationProof.paneId}`,
        };
      }
      const finalMigrationProof = readExactPaneProofSync(migrationProof.paneId);
      if (finalMigrationProof.status !== 'live') {
        return {
          ok: false,
          error: `scale_up_split_target_proof_unavailable:${migrationProof.paneId}:${finalMigrationProof.reason}`,
        };
      }
      if (finalMigrationProof.pid !== migrationProof.pid) {
        return {
          ok: false,
          error: `scale_up_split_target_pid_changed:${migrationProof.paneId}:${migrationProof.pid}:${finalMigrationProof.pid}`,
        };
      }
      if (initialSplitTargetWorker) {
        initialSplitTargetWorker.pid = finalMigrationProof.pid;
      } else {
        config.leader_pane_pid = finalMigrationProof.pid;
      }
      try {
        await saveTeamConfig(config, leaderCwd);
      } catch (error) {
        return {
          ok: false,
          error: `scale_up_split_target_pid_persistence_failed:${initialSplitTarget}:${error instanceof Error ? error.message : String(error)}`,
        };
      }
      Object.assign(originalConfig, JSON.parse(JSON.stringify(config)) as TeamConfig);
      initialExpectedSplitTargetPid = finalMigrationProof.pid;
    }
    const initialSplitTargetProof = readExactPaneProofSync(initialSplitTarget);
    if (initialSplitTargetProof.status !== 'live') {
      return {
        ok: false,
        error: `scale_up_split_target_proof_unavailable:${initialSplitTarget}:${initialSplitTargetProof.reason}`,
      };
    }
    if (initialSplitTargetProof.pid !== initialExpectedSplitTargetPid) {
      return {
        ok: false,
        error: `scale_up_split_target_pid_changed:${initialSplitTarget}:${initialExpectedSplitTargetPid}:${initialSplitTargetProof.pid}`,
      };
    }
    }

    const effectiveWorktreeMode = config.worktree_mode ?? resolveScaleUpWorktreeMode(config);
    if (!config.worktree_mode && effectiveWorktreeMode.enabled) {
      config.worktree_mode = effectiveWorktreeMode;
    }

    const addedWorkers: WorkerInfo[] = [];
    // A scale-up pane becomes killable during rollback only after its exact
    // process identity was pinned and, when Team ownership is configured, its
    // owner tag command completed. A returned pane ID alone is cleanup debt,
    // never authority to affect a potentially recycled pane.
    const rollbackTaggedPaneOwnerIds = new Map<string, string>();

    const createdTaskIds: string[] = [];

    const provisionedWorktrees: EnsureWorktreeResult[] = [];
    const preparedWorkerDirectoryOwner = new Map<string, string>();
    const preparedStartupScriptOwner = new Map<string, string>();
    const runtimeDirectoryPath = join(teamStateRoot, 'team', sanitized, 'runtime');
    const runtimeDirectoryExisted = existsSync(runtimeDirectoryPath);
    const rollbackScaleUp = async (
      error: string,
      context: { paneId?: string; worker?: WorkerInfo; workerName?: string; worktreePath?: string } = {},
    ): Promise<ScaleError> => {
      const rollbackWorkers = [...new Map(
        [...addedWorkers, context.worker]
          .filter((worker): worker is WorkerInfo => Boolean(worker))
          .map((worker): [string, WorkerInfo] => [worker.name, worker]),
      ).values()];
      const rollbackWorkerNames = new Set(rollbackWorkers.map((worker) => worker.name));

      // Persist every concrete rollback worker before pane teardown. If the
      // process exits after this point, canonical config/manifest state still
      // identifies each live pane and its retryable resources.
      try {
        await withTaskMembershipBarrier(sanitized, leaderCwd, async () => {
          await recoverTeamMembershipTaskTransaction(sanitized, leaderCwd);
          const currentConfigBytes = await readFile(configPath, 'utf8');
          const currentManifestBytes = existsSync(manifestPath) ? await readFile(manifestPath, 'utf8') : null;
          const currentConfig = JSON.parse(currentConfigBytes) as TeamConfig;
          const trackedByName = new Map(currentConfig.workers.map((worker) => [worker.name, worker]));
          for (const worker of rollbackWorkers) trackedByName.set(worker.name, worker);
          const trackedConfig: TeamConfig = {
            ...currentConfig,
            workers: [...trackedByName.values()],
            worker_count: trackedByName.size,
            next_worker_index: Math.max(
              currentConfig.next_worker_index ?? (currentConfig.workers.length + 1),
              ...rollbackWorkers.map((worker) => worker.index + 1),
            ),
          };
          const trackedManifestBytes = currentManifestBytes === null
            ? null
            : JSON.stringify({
              ...(JSON.parse(currentManifestBytes) as Record<string, unknown>),
              workers: trackedConfig.workers,
              worker_count: trackedConfig.worker_count,
              next_worker_index: trackedConfig.next_worker_index,
            }, null, 2);
          await commitTeamMembershipTaskTransaction(sanitized, leaderCwd, {
            baseGeneration: currentConfig.config_generation ?? 0,
            tasks: [],
            config: { oldBytes: currentConfigBytes, newBytes: JSON.stringify(trackedConfig, null, 2) },
            manifest: { oldBytes: currentManifestBytes, newBytes: trackedManifestBytes },
            recoverToNewOnFailure: true,
          });
          const verified = await readTeamConfig(sanitized, leaderCwd);
          if (!verified || rollbackWorkers.some((worker) => !verified.workers.some((entry) => entry.name === worker.name && entry.pane_id === worker.pane_id))) {
            throw new Error('canonical_scale_up_rollback_tracking_verification_failed');
          }
          Object.assign(config, verified);
        });
      } catch (trackingError) {
        return { ok: false, error: `scale_up_rollback_membership_persistence_failed:${String(trackingError)}` };
      }

      const cleanupDebt: string[] = [];
      try {
        await removeDispatchRequestsForWorkers(sanitized, [...rollbackWorkerNames], leaderCwd);
      } catch (rollbackError) {
        cleanupDebt.push(`authoritative_dispatch_cleanup_failed:${String(rollbackError)}`);
      }
      const rollbackPaneIds = [...new Set([
        ...rollbackWorkers.map((worker) => worker.pane_id),
        context.paneId,
      ].filter((paneId): paneId is string => typeof paneId === 'string'
        && (paneId.trim().startsWith('%') || isHerdrPaneId(paneId.trim()))))];
      const resolvedPaneIds = new Set<string>();
      const unresolvedPaneIds = new Set<string>();
      // Herdr pane ids are unique for the pane's whole lifetime (never
      // recycled), so the recorded id is itself teardown authority — close the
      // pane directly; a pane_not_found answer proves it is already gone.
      for (const paneId of rollbackPaneIds.filter((paneId) => isHerdrPaneId(paneId))) {
        try {
          await teardownHerdrWorker(paneId, { env });
          resolvedPaneIds.add(paneId);
        } catch (error) {
          if (error instanceof HerdrError && error.code === 'pane_not_found') {
            resolvedPaneIds.add(paneId);
            continue;
          }
          unresolvedPaneIds.add(paneId);
          cleanupDebt.push(`herdr_pane_teardown_failed:${paneId}:${error instanceof Error ? error.message : String(error)}`);
        }
      }
      const tmuxRollbackPaneIds = rollbackPaneIds.filter((paneId) => paneId.startsWith('%'));
      const requiredTeamOwnerId = config.tmux_pane_owner_id?.trim();
      const authorizedRollbackPaneIds = new Set<string>();
      const rollbackInstances = new Map<string, ScalePaneInstance>();
      for (const paneId of tmuxRollbackPaneIds) {
        const matchingWorkers = rollbackWorkers.filter((worker) => worker.pane_id === paneId);
        const worker = matchingWorkers.length === 1 ? matchingWorkers[0] : undefined;
        const expectedPanePid = worker?.pid;
        if (!worker || typeof expectedPanePid !== 'number' || !Number.isInteger(expectedPanePid) || expectedPanePid <= 0) {
          unresolvedPaneIds.add(paneId);
          cleanupDebt.push(`pane_pid_unpinned:${paneId}`);
          continue;
        }
        if (requiredTeamOwnerId && rollbackTaggedPaneOwnerIds.get(paneId) !== requiredTeamOwnerId) {
          unresolvedPaneIds.add(paneId);
          cleanupDebt.push(`pane_owner_unverified:${paneId}`);
          continue;
        }
        const expectedWindowId = (worker as WorkerInfo & { window_id?: unknown }).window_id;
        const expectedSessionId = (worker as WorkerInfo & { session_id?: unknown }).session_id;
        if (typeof expectedWindowId !== 'string' || !/^@[0-9]+$/.test(expectedWindowId)
          || typeof expectedSessionId !== 'string' || expectedSessionId.trim() === '') {
          unresolvedPaneIds.add(paneId);
          cleanupDebt.push(`pane_window_unpinned:${paneId}`);
          continue;
        }
        const rollbackInstance = readScalePaneInstance(paneId);
        if (!rollbackInstance
          || rollbackInstance.pid !== expectedPanePid
          || rollbackInstance.sessionName !== config.tmux_session
          || rollbackInstance.sessionId !== expectedSessionId
          || rollbackInstance.windowId !== expectedWindowId
          || (requiredTeamOwnerId && rollbackInstance.teamOwnerId !== requiredTeamOwnerId)) {
          unresolvedPaneIds.add(paneId);
          cleanupDebt.push(`pane_window_authority_lost:${paneId}`);
          continue;
        }
        rollbackInstances.set(paneId, rollbackInstance);
        authorizedRollbackPaneIds.add(paneId);
      }
      for (const paneId of authorizedRollbackPaneIds) {
        const instance = rollbackInstances.get(paneId);
        if (!instance || !killScalePaneWithAuthority(instance)) {
          unresolvedPaneIds.add(paneId);
          cleanupDebt.push(`pane_teardown_authority_lost:${paneId}`);
          continue;
        }
        resolvedPaneIds.add(paneId);
      }

      const unresolvedWorkerNames = new Set(rollbackWorkers
        .filter((worker) => typeof worker.pane_id === 'string' && unresolvedPaneIds.has(worker.pane_id))
        .map((worker) => worker.name));
      if (context.workerName && context.paneId && unresolvedPaneIds.has(context.paneId)) {
        unresolvedWorkerNames.add(context.workerName);
      }
      try {
        await withTaskMembershipBarrier(sanitized, leaderCwd, async () => {
          await recoverTeamMembershipTaskTransaction(sanitized, leaderCwd);
          const currentConfigBytes = await readFile(configPath, 'utf8');
          const currentConfig = JSON.parse(currentConfigBytes) as TeamConfig;
          const currentManifestBytes = existsSync(manifestPath) ? await readFile(manifestPath, 'utf8') : null;
          const retainedWorkers = rollbackWorkers.filter((worker) => unresolvedWorkerNames.has(worker.name));
          const desiredByName = new Map(originalConfig.workers.map((worker) => [worker.name, worker]));
          for (const worker of retainedWorkers) desiredByName.set(worker.name, worker);
          const desiredConfig: TeamConfig = {
            ...originalConfig,
            workers: [...desiredByName.values()],
            worker_count: desiredByName.size,
            next_worker_index: Math.max(
              originalConfig.next_worker_index ?? (originalConfig.workers.length + 1),
              ...retainedWorkers.map((worker) => worker.index + 1),
            ),
          };
          const desiredManifestBytes = originalManifestBytes === null
            ? null
            : JSON.stringify({
              ...(JSON.parse(originalManifestBytes) as Record<string, unknown>),
              workers: desiredConfig.workers,
              worker_count: desiredConfig.worker_count,
              next_worker_index: desiredConfig.next_worker_index,
            }, null, 2);
          const taskChanges = [];
          for (const taskId of createdTaskIds) {
            const taskPath = join(teamStateRoot, 'team', sanitized, 'tasks', `task-${taskId}.json`);
            const task = await readTask(sanitized, taskId, leaderCwd);
            taskChanges.push({
              taskId,
              oldBytes: existsSync(taskPath) ? await readFile(taskPath, 'utf8') : null,
              newBytes: task && unresolvedWorkerNames.has(task.owner ?? '')
                ? JSON.stringify(task, null, 2)
                : null,
            });
          }
          await commitTeamMembershipTaskTransaction(sanitized, leaderCwd, {
            baseGeneration: currentConfig.config_generation ?? 0,
            tasks: taskChanges,
            config: { oldBytes: currentConfigBytes, newBytes: JSON.stringify(desiredConfig, null, 2) },
            manifest: { oldBytes: currentManifestBytes, newBytes: desiredManifestBytes },
            recoverToNewOnFailure: true,
            retainJournalOnSuccess: true,
            failRollbackPersistence: hasScaleUpFailureInjection(env, 'rollback-membership-persistence'),
            failRollbackPersistenceAfter: hasScaleUpFailureInjection(env, 'rollback-membership-config-persistence')
              ? 'config'
              : hasScaleUpFailureInjection(env, 'rollback-membership-manifest-persistence')
                ? 'manifest'
                : undefined,
          });
          const verified = JSON.parse(await readFile(configPath, 'utf8')) as TeamConfig;
          if (!verified || retainedWorkers.some((worker) => !verified.workers.some((entry) => entry.name === worker.name && entry.pane_id === worker.pane_id))) {
            throw new Error('canonical_scale_up_rollback_membership_verification_failed');
          }
          if (verified.workers.some((worker) => rollbackWorkerNames.has(worker.name) && !unresolvedWorkerNames.has(worker.name))) {
            throw new Error('canonical_scale_up_rollback_resolved_membership_verification_failed');
          }
          await finalizeTeamMembershipTaskTransaction(sanitized, leaderCwd);
          Object.assign(config, verified);
        });
      } catch (rollbackError) {
        const journalPath = join(teamStateRoot, 'team', sanitized, '.membership-task-transaction.json');
        const suffix = existsSync(journalPath) ? String(rollbackError) : `no_recoverable_journal:${String(rollbackError)}`;
        return { ok: false, error: `scale_up_rollback_membership_persistence_failed:${suffix}` };
      }
      const cleanupWorkerNames = new Set([
        ...rollbackWorkers
          .filter((worker) => typeof worker.pane_id !== 'string' || resolvedPaneIds.has(worker.pane_id))
          .map((worker) => worker.name),
        ...(context.workerName && !unresolvedWorkerNames.has(context.workerName) ? [context.workerName] : []),
      ]);
      try {
        for (const taskId of createdTaskIds) {
          const task = await readTask(sanitized, taskId, leaderCwd);
          if (task && unresolvedWorkerNames.has(task.owner ?? '')) continue;
          await rm(join(teamStateRoot, 'team', sanitized, 'tasks', `task-${taskId}.json`), { force: true });
        }
        await Promise.all([...cleanupWorkerNames].map(async (workerName) => {
          await rm(join(teamStateRoot, 'team', sanitized, 'workers', workerName), { recursive: true, force: true });
        }));
        for (const taskId of createdTaskIds) {
          const task = await readTask(sanitized, taskId, leaderCwd);
          if (task && unresolvedWorkerNames.has(task.owner ?? '')) continue;
          if (task) throw new Error(`canonical_scale_up_rollback_task_verification_failed:${taskId}`);
        }
        for (const workerName of cleanupWorkerNames) {
          if (existsSync(join(teamStateRoot, 'team', sanitized, 'workers', workerName))) {
            throw new Error(`canonical_scale_up_rollback_worker_verification_failed:${workerName}`);
          }
        }
      } catch (rollbackError) {
        cleanupDebt.push(`canonical_cleanup_failed:${String(rollbackError)}`);
      }

      try {
        const contextWorkerName = context.worker?.name ?? context.workerName;
        const contextWorktreePath = context.worker?.worktree_path ?? context.worktreePath;
        if (contextWorkerName && contextWorktreePath && !unresolvedWorkerNames.has(contextWorkerName)) {
          await removeWorkerWorktreeRootAgentsFile(sanitized, contextWorkerName, teamStateRoot, contextWorktreePath);
        }
        const unresolvedWorktreePaths = new Set(rollbackWorkers
          .filter((worker) => unresolvedWorkerNames.has(worker.name) && typeof worker.worktree_path === 'string')
          .map((worker) => resolve(worker.worktree_path as string)));
        await rollbackProvisionedWorktrees(provisionedWorktrees.filter((worktree) => !unresolvedWorktreePaths.has(resolve(worktree.worktreePath))));
        await Promise.all([...preparedWorkerDirectoryOwner.entries()]
          .filter(([, workerName]) => !unresolvedWorkerNames.has(workerName))
          .map(async ([workerDirPath]) => {
            await rm(workerDirPath, { recursive: true, force: true });
          }));
        await Promise.all([...preparedStartupScriptOwner.entries()]
          .filter(([, workerName]) => !unresolvedWorkerNames.has(workerName))
          .map(async ([startupScriptPath]) => {
            await rm(startupScriptPath, { force: true });
          }));
        if (!runtimeDirectoryExisted && unresolvedWorkerNames.size === 0) await rm(runtimeDirectoryPath, { recursive: true, force: true });
      } catch (cleanupError) {
        cleanupDebt.push(`resource_cleanup_failed:${String(cleanupError)}`);
      }
      if (cleanupDebt.length > 0) {
        const reason = `scale_up_rollback_cleanup_debt:${cleanupDebt.join(';')}; retry cleanup for [${[...rollbackWorkerNames].join(',')}]`;
        try {
          await appendTeamEvent(sanitized, { type: 'team_leader_nudge', worker: 'leader-fixed', reason }, leaderCwd);
        } catch (eventError) {
          cleanupDebt.push(`cleanup_debt_event_failed:${String(eventError)}`);
        }
        return { ok: false, error: `scale_up_rollback_cleanup_debt:${cleanupDebt.join(';')}` };
      }
      return { ok: false, error };
    };

    // Persist incoming tasks only after launch policy is frozen; the resulting
    // task listing is used for inbox and task materialization, never launch policy.
    let materializedTasks: TeamTask[];
    try {
      for (const task of tasks) {
        const createdTask = await createStateTask(sanitized, {
          subject: task.subject,
          description: task.description,
          status: 'pending',
          owner: task.owner,
          blocked_by: task.blocked_by,
          role: task.role,
        }, leaderCwd);
        createdTaskIds.push(createdTask.id);
      }
      materializedTasks = await listTasks(sanitized, leaderCwd);
    } catch (error) {
      return await rollbackScaleUp(
        `scale_up_task_materialization_failed:${error instanceof Error ? error.message : String(error)}`,
      );
    }

    for (const workerLaunchPlan of workerLaunchPlans) {
      const {
        workerIndex,
        workerName,
        runtimeRole,
        workerLaunchArgs,
        workerCli,
      } = workerLaunchPlan;
      // Freeze the split target and its identity before preparing any artifacts.
      // Later proof must establish that this exact pane process still owns the
      // target; a recycled pane ID must never become split authority. Herdr
      // teams skip this: workers spawn as new tabs pinned to the workspace id,
      // not splits of an existing tmux pane.
      let splitTarget = '';
      let expectedSplitTargetPid: number | undefined;
      let expectedSplitTargetOwnerId = '';
      let splitDirection = '-v';
      if (!herdrBackend) {
        const splitTargetCandidate = config.workers[config.workers.length - 1];
        const splitTargetWorker = splitTargetCandidate?.pane_id?.trim() ? splitTargetCandidate : undefined;
        splitTarget = splitTargetWorker?.pane_id ?? config.leader_pane_id ?? '';
        expectedSplitTargetPid = (splitTargetWorker
          ? splitTargetWorker.pid
          : config.leader_pane_pid) ?? undefined;
        expectedSplitTargetOwnerId = typeof config.tmux_pane_owner_id === 'string'
          ? config.tmux_pane_owner_id.trim()
          : '';
        if (
          typeof expectedSplitTargetPid !== 'number'
          || !Number.isSafeInteger(expectedSplitTargetPid)
          || expectedSplitTargetPid <= 0
        ) {
          return await rollbackScaleUp(`scale_up_split_target_pid_missing:${splitTarget}`);
        }
        if (!expectedSplitTargetOwnerId) {
          return await rollbackScaleUp(`scale_up_split_target_owner_unavailable:${splitTarget}`);
        }
        splitDirection = splitTarget === (config.leader_pane_id ?? '') ? '-h' : '-v';
      }

      nextIndex = workerIndex + 1;
      if (workerLaunchPlan.mixedTaskRoles.length > 1) {
        console.log(`[omx:scaling] ${workerName}: mixed task roles [${workerLaunchPlan.mixedTaskRoles.join(', ')}], falling back to ${agentType}`);
      }

      // Prepare every pre-pane artifact under the rollback boundary. A pane is
      // not required for ownership: workerName and any created worktree are
      // sufficient for rollback to clean a failed preparation.
      const workerDirPath = join(leaderCwd, '.omx', 'state', 'team', sanitized, 'workers', workerName);
      const startupScriptPath = join(
        teamStateRoot,
        'team',
        sanitized,
        'runtime',
        `worker-${workerIndex}-startup.sh`,
      );
      let workerWorkspace: EnsureWorktreeResult | null = null;
      let workerCwd = leaderCwd;
      let cmd: string;
      let extraEnv: Record<string, string> = {};
      let rawRolePromptContent: string | null = null;
      try {
        preparedWorkerDirectoryOwner.set(workerDirPath, workerName);
        await mkdir(workerDirPath, { recursive: true });

        if (effectiveWorktreeMode.enabled) {
          const worktreePlan = planWorktreeTarget({
            cwd: leaderCwd,
            scope: 'team',
            mode: effectiveWorktreeMode,
            teamName: sanitized,
            workerName,
          });
          if (!worktreePlan.enabled) throw new Error(`worktree_not_planned:${workerName}`);
          const worktreePathExistedBeforeEnsure = existsSync(worktreePlan.worktreePath);
          const branchExistedBeforeEnsure = worktreePlan.branchName
            ? spawnSync('git', ['show-ref', '--verify', '--quiet', `refs/heads/${worktreePlan.branchName}`], {
                cwd: worktreePlan.repoRoot,
                encoding: 'utf-8',
                windowsHide: true,
              }).status === 0
            : false;
          try {
            const ensuredWorkspace = ensureWorktree(worktreePlan);
            throwIfScaleUpFailureInjected(env, 'worktree-ensure-post-create');
            if (!ensuredWorkspace.enabled) throw new Error(`worktree_not_provisioned:${workerName}`);
            workerWorkspace = ensuredWorkspace;
          } catch (error) {
            const recoveredWorkspace = recoverCreatedWorktreeAfterEnsureFailure(
              worktreePlan,
              worktreePathExistedBeforeEnsure,
              branchExistedBeforeEnsure,
            );
            if (recoveredWorkspace) {
              workerWorkspace = recoveredWorkspace;
              provisionedWorktrees.push(recoveredWorkspace);
            }
            throw error;
          }
          if (!workerWorkspace) throw new Error(`worktree_not_provisioned:${workerName}`);
          provisionedWorktrees.push(workerWorkspace);
          throwIfScaleUpFailureInjected(env, 'worktree-post-create');
          workerCwd = workerWorkspace.worktreePath;
        }

        rawRolePromptContent = await loadRolePrompt(runtimeRole, join(leaderCwd, '.codex', 'prompts'))
          ?? await loadRolePrompt(runtimeRole, codexPromptsDir());
        const resolvedWorkerModel = parseTeamWorkerLaunchArgs(workerLaunchArgs).modelOverride ?? undefined;
        const rolePromptContent = rawRolePromptContent
          ? composeRoleInstructionsForRole(runtimeRole, rawRolePromptContent, resolvedWorkerModel)
          : null;
        const teamInstructionsPath = join(teamStateRoot, 'team', sanitized, 'worker-agents.md');
        const instructionsFilePath = workerPromptExperiment
          ? await writeWorkerExperimentSessionContextFile({
              variant: workerPromptExperiment,
              teamName: sanitized,
              workerName,
              workerRole: runtimeRole,
              rolePromptContent: rolePromptContent ?? '',
              teamStateRoot,
              leaderCwd,
              ...(workerWorkspace ? { worktreePath: workerWorkspace.worktreePath } : {}),
            })
          : workerWorkspace
            ? await writeWorkerWorktreeRootAgentsFile({
                teamName: sanitized,
                workerName,
                workerRole: runtimeRole,
                rolePromptContent: rolePromptContent ?? '',
                teamStateRoot,
                leaderCwd,
                worktreePath: workerWorkspace.worktreePath,
              })
            : rolePromptContent
              ? await writeWorkerRoleInstructionsFile(sanitized, workerName, leaderCwd, teamInstructionsPath, runtimeRole, rolePromptContent)
              : teamInstructionsPath;
        extraEnv = {
          OMX_TEAM_STATE_ROOT: teamStateRoot,
          OMX_TEAM_LEADER_CWD: leaderCwd,
          ...(workerPromptExperiment
            ? {
                [OMX_BYPASS_DEFAULT_SYSTEM_PROMPT_ENV]: '0',
                [OMX_TEAM_WORKER_PROMPT_EXPERIMENT_ENV]: workerPromptExperiment,
              }
            : { OMX_MODEL_INSTRUCTIONS_FILE: instructionsFilePath }),
          ...(codexHomeOverride ? { CODEX_HOME: codexHomeOverride } : {}),
        };
        if (workerWorkspace) {
          extraEnv.OMX_TEAM_WORKTREE_PATH = workerWorkspace.worktreePath;
          if (workerWorkspace.branchName) {
            extraEnv.OMX_TEAM_WORKTREE_BRANCH = workerWorkspace.branchName;
          }
          extraEnv.OMX_TEAM_WORKTREE_DETACHED = workerWorkspace.detached ? '1' : '0';
        }
        trustWorkerMiseConfigIfAvailable(workerCwd);
        if (herdrBackend) {
          // Herdr workers launch through `agent start` in a fresh tab — the
          // tmux startup script never runs there, so skip writing it.
          cmd = '';
        } else {
          preparedStartupScriptOwner.set(startupScriptPath, workerName);
          const startupCommand = writeWorkerStartupScriptCommand(
            sanitized,
            workerIndex,
            workerLaunchArgs,
            workerCwd,
            extraEnv,
            workerCli,
            undefined,
            runtimeRole,
          );
          cmd = startupCommand ?? buildWorkerStartupCommand(
            sanitized,
            workerIndex,
            workerLaunchArgs,
            workerCwd,
            extraEnv,
            workerCli,
            undefined,
            runtimeRole,
          );
        }
      } catch (error) {
        return await rollbackScaleUp(
          `scale_up_worker_preparation_failed:${workerName}:${error instanceof Error ? error.message : String(error)}`,
          { workerName, worktreePath: workerWorkspace?.worktreePath },
        );
      }

      let paneId: string;
      let workerInfo: ScaleUpWorkerInfo;
      if (herdrBackend) {
        // Spawn one tab + agent in the live team workspace. The spawn helper
        // proves the agent promptable (first-run trust dialogs dismissed) and
        // closes its own pane on failure, so a failed spawn is pure rollback.
        let spawned;
        try {
          const spec = buildWorkerProcessLaunchSpec(
            sanitized,
            workerIndex,
            workerLaunchArgs,
            workerCwd,
            extraEnv,
            workerCli,
          );
          const herdrSpawnPlan: HerdrWorkerSpawnPlan = {
            kind: spec.workerCli,
            agentArgs: spec.args,
            env: spec.env,
            cwd: workerCwd,
          };
          spawned = await spawnOneHerdrWorker(sanitized, herdrWorkspaceId!, workerIndex, herdrSpawnPlan, { env: launchEnv });
        } catch (error) {
          return await rollbackScaleUp(
            `scale_up_herdr_spawn_failed:${workerName}:${error instanceof Error ? error.message : String(error)}`,
            { workerName, worktreePath: workerWorkspace?.worktreePath },
          );
        }
        paneId = spawned.paneId;
        workerInfo = {
          name: workerName,
          index: workerIndex,
          role: runtimeRole,
          worker_cli: workerCli,
          assigned_tasks: [],
          pid: undefined,
          pane_id: paneId,
          working_dir: workerCwd,
          worktree_repo_root: workerWorkspace ? workerWorkspace.repoRoot : undefined,
          worktree_path: workerWorkspace ? workerWorkspace.worktreePath : undefined,
          worktree_branch: workerWorkspace ? (workerWorkspace.branchName ?? undefined) : undefined,
          worktree_detached: workerWorkspace ? workerWorkspace.detached : undefined,
          worktree_created: workerWorkspace ? workerWorkspace.created : undefined,
          team_state_root: teamStateRoot,
        };
      } else {
        // Freeze and validate the full source-pane incarnation. The server owns
        // the final comparison and split, so a recycled pane ID cannot become a
        // split target between client-side proof and the topology mutation.
        const splitTargetProof = readExactPaneProofSync(splitTarget);
        const splitTargetInstance = splitTargetProof.status === 'live'
          ? readScalePaneInstance(splitTargetProof.paneId)
          : null;
        if (!splitTargetInstance) {
          return await rollbackScaleUp(
            `scale_up_split_target_proof_unavailable:${splitTarget}`,
            { workerName, worktreePath: workerWorkspace?.worktreePath },
          );
        }
        if (splitTargetInstance.pid !== expectedSplitTargetPid) {
          return await rollbackScaleUp(
            `scale_up_split_target_pid_changed:${splitTarget}:${expectedSplitTargetPid}:${splitTargetInstance.pid}`,
            { workerName, worktreePath: workerWorkspace?.worktreePath },
          );
        }
        if (splitTargetInstance.sessionName !== sessionName
          || (config.tmux_session_id && splitTargetInstance.sessionId !== config.tmux_session_id)
          || splitTargetInstance.teamOwnerId !== expectedSplitTargetOwnerId) {
          return await rollbackScaleUp(
            `scale_up_split_target_authority_changed:${splitTargetInstance.paneId}`,
            { workerName, worktreePath: workerWorkspace?.worktreePath },
          );
        }

        const createdPane = splitWorkerPaneWithScaleAuthority(
          splitTargetInstance,
          splitDirection,
          workerCwd,
          cmd,
        );
        if (!createdPane) {
          return await rollbackScaleUp(
            `scale_up_split_target_authority_lost:${splitTargetInstance.paneId}`,
            { workerName, worktreePath: workerWorkspace?.worktreePath },
          );
        }
        paneId = createdPane.paneId;
        workerInfo = {
          name: workerName,
          index: workerIndex,
          role: runtimeRole,
          worker_cli: workerCli,
          assigned_tasks: [],
          pid: createdPane.pid,
          pane_id: paneId,
          session_id: createdPane.sessionId,
          window_id: createdPane.windowId,
          working_dir: workerCwd,
          worktree_repo_root: workerWorkspace ? workerWorkspace.repoRoot : undefined,
          worktree_path: workerWorkspace ? workerWorkspace.worktreePath : undefined,
          worktree_branch: workerWorkspace ? (workerWorkspace.branchName ?? undefined) : undefined,
          worktree_detached: workerWorkspace ? workerWorkspace.detached : undefined,
          worktree_created: workerWorkspace ? workerWorkspace.created : undefined,
          team_state_root: teamStateRoot,
        };
        const taggedPane = config.tmux_pane_owner_id
          ? tagScalePaneWithAuthority(createdPane, config.tmux_pane_owner_id.trim())
          : null;
        if (!taggedPane) {
          return await rollbackScaleUp(`scale_up_created_pane_owner_tag_authority_lost:${paneId}`, { paneId, worker: workerInfo });
        }
        rollbackTaggedPaneOwnerIds.set(paneId, taggedPane.teamOwnerId);
      }

      // Intentionally avoid forcing `select-layout tiled` here.
      // Tiled relayout reflows leader/HUD panes and breaks team window layout.

      try {


      await writeWorkerIdentity(sanitized, workerName, workerInfo, leaderCwd);
      throwIfScaleUpFailureInjected(env, 'identity');


      // Wait for worker readiness. Herdr spawn already proves the agent
      // promptable (agent-start readiness + settle polling), so the tmux
      // ready-wait does not apply.
      const readyTimeoutMs = resolveWorkerReadyTimeoutMs(env);
      const skipReadyWait = env.OMX_TEAM_SKIP_READY_WAIT === '1' || herdrBackend;
      if (!skipReadyWait) {
        const ready = waitForWorkerReady(sessionName, workerIndex, readyTimeoutMs, paneId, workerInfo.pid, config.tmux_pane_owner_id ?? undefined, config.hud_pane_id ?? undefined);
        if (!ready) {
          console.log(`[omx:scaling] Warning: worker ${workerName} did not become ready within timeout`);
        }
      }

      // Backend-aware pane notification: herdr prompts the pane's agent,
      // tmux proves session/window authority and sends keys.
      const notifyPane = async (message: string): Promise<DispatchOutcome> => {
        if (herdrBackend) {
          try {
            await submitToHerdrWorker(paneId, message, { env: launchEnv });
            return { ok: true, transport: 'herdr_prompt', reason: 'herdr_prompt_sent' };
          } catch (error) {
            return {
              ok: false,
              transport: 'herdr_prompt',
              reason: `herdr_prompt_failed:${error instanceof Error ? error.message : String(error)}`,
            };
          }
        }
        return await notifyWorkerPaneOutcome(sessionName, message, paneId, workerInfo.pid, config.tmux_pane_owner_id ?? undefined, workerInfo.session_id, workerInfo.window_id);
      };

      // Get assigned tasks for this worker
      const workerTasks = materializedTasks.filter(t => t.owner === workerName);

      const inbox = generateInitialInbox(workerName, sanitized, agentType, workerTasks, {
        teamStateRoot,
        leaderCwd,
        workerRole: runtimeRole,
        rolePromptContent: rawRolePromptContent ?? undefined,
        worktreeRootAgentsCanonical: Boolean(workerWorkspace?.worktreePath),
        standingDirectives: (await readDirectiveLines(leaderCwd)).join('\n'),
        approvedContextSection,
        workerGoalInstruction: buildTeamWorkerGoalInstruction(sanitized, workerName, workerTasks, { teamStateRoot }),
      });
      throwIfScaleUpFailureInjected(env, 'inbox');


      const triggerDirective = buildTriggerDirective(
        workerName,
        sanitized,
        resolveInstructionStateRoot(workerInfo.worktree_path),
      );
      const queued = await queueInboxInstruction({
        teamName: sanitized,
        workerName,
        workerIndex,
        paneId,
        inbox,
        triggerMessage: triggerDirective.text,
        intent: triggerDirective.intent,
        cwd: leaderCwd,
        transportPreference: dispatchPolicy.dispatch_mode,
        fallbackAllowed: true,
        inboxCorrelationKey: `scale_up:${workerName}`,
        notify: async (_target, message) => {
          if (dispatchPolicy.dispatch_mode === 'hook_preferred_with_fallback') {
            return { ok: true, transport: 'hook', reason: 'queued_for_hook_dispatch' };
          }
          return await notifyPane(message);
        },
      });
      let outcome = queued;
      if (dispatchPolicy.dispatch_mode === 'hook_preferred_with_fallback' && queued.request_id) {
        const receipt = await waitForDispatchReceipt(sanitized, queued.request_id, leaderCwd, {
          timeoutMs: dispatchPolicy.dispatch_ack_timeout_ms,
          pollMs: 50,
        });
        if (receipt && (receipt.status === 'notified' || receipt.status === 'delivered')) {
          outcome = { ok: true, transport: 'hook', reason: `hook_receipt_${receipt.status}`, request_id: queued.request_id };
        } else {
          const fallback = await notifyPane(triggerDirective.text);
          if (receipt?.status === 'failed') {
            if (fallback.ok) {
              await transitionDispatchRequest(
                sanitized,
                queued.request_id,
                'failed',
                'failed',
                { last_reason: `fallback_confirmed_after_failed_receipt:${fallback.reason}` },
                leaderCwd,
              ).catch(() => {});
              outcome = {
                ok: true,
                transport: fallback.transport,
                reason: `fallback_confirmed_after_failed_receipt:${fallback.reason}`,
                request_id: queued.request_id,
              };
            } else {
              await transitionDispatchRequest(
                sanitized,
                queued.request_id,
                'failed',
                'failed',
                { last_reason: `fallback_attempted_but_unconfirmed:${fallback.reason}` },
                leaderCwd,
              ).catch(() => {});
              outcome = {
                ok: false,
                transport: fallback.transport,
                reason: `fallback_attempted_but_unconfirmed:${fallback.reason}`,
                request_id: queued.request_id,
              };
            }
          } else if (fallback.ok) {
            const marked = await markDispatchRequestNotified(
              sanitized,
              queued.request_id,
              { last_reason: `fallback_confirmed:${fallback.reason}` },
              leaderCwd,
            );
            if (!marked) {
              await transitionDispatchRequest(
                sanitized,
                queued.request_id,
                'failed',
                'failed',
                { last_reason: `fallback_confirmed_after_failed_receipt:${fallback.reason}` },
                leaderCwd,
              ).catch(() => {});
            }
            outcome = {
              ok: true,
              transport: fallback.transport,
              reason: `hook_timeout_fallback_confirmed:${fallback.reason}`,
              request_id: queued.request_id,
            };
          } else {
            const current = await readDispatchRequest(sanitized, queued.request_id, leaderCwd);
            if (current) {
              await transitionDispatchRequest(
                sanitized,
                queued.request_id,
                current.status,
                'failed',
                { last_reason: `fallback_attempted_but_unconfirmed:${fallback.reason}` },
                leaderCwd,
              ).catch(() => {});
            }
            outcome = {
              ok: false,
              transport: fallback.transport,
              reason: `fallback_attempted_but_unconfirmed:${fallback.reason}`,
              request_id: queued.request_id,
            };
          }
        }
      }
      // Retry dispatch once if a trust prompt is blocking the worker pane (fixes #393).
      // Herdr spawns dismiss trust dialogs during agent start, so the retry is tmux-only.
      if (!outcome.ok && !herdrBackend && dismissTrustPromptIfPresent(sessionName, workerIndex, paneId, workerInfo.pid, config.tmux_pane_owner_id ?? undefined, config.hud_pane_id ?? undefined)) {
        waitForWorkerReady(sessionName, workerIndex, readyTimeoutMs, paneId, workerInfo.pid, config.tmux_pane_owner_id ?? undefined, config.hud_pane_id ?? undefined);
        const retry = await notifyPane(triggerDirective.text);
        if (retry.ok) {
          outcome = retry;
        }
      }
      if (!outcome.ok) {
        return await rollbackScaleUp(`scale_up_dispatch_failed:${workerName}:${outcome.reason}`, {
          paneId,
          worker: workerInfo,
        });
      }
      throwIfScaleUpFailureInjected(env, 'post-dispatch-rollback');

      addedWorkers.push(workerInfo);
      config.workers.push(workerInfo);
      config.worker_count = config.workers.length;
      config.next_worker_index = nextIndex;
      throwIfScaleUpFailureInjected(env, 'config');

      await saveTeamConfig(config, leaderCwd);
      throwIfScaleUpFailureInjected(env, 'finalization');
      } catch (error) {
        return await rollbackScaleUp(
          `scale_up_worker_materialization_failed:${workerName}:${error instanceof Error ? error.message : String(error)}`,
          { paneId, worker: workerInfo },
        );
      }
    }

    try {
      await appendTeamEvent(sanitized, {
        type: 'team_leader_nudge',
        worker: 'leader-fixed',
        reason: `scale_up: added ${count} worker(s), new count=${config.worker_count}`,
      }, leaderCwd);
    } catch (error) {
      return await rollbackScaleUp(
        `scale_up_finalization_failed:${error instanceof Error ? error.message : String(error)}`,
      );
    }

    return {
      ok: true,
      addedWorkers,
      newWorkerCount: config.worker_count,
      nextWorkerIndex: nextIndex,
    };
    });
  });
}

// ── Scale Down ────────────────────────────────────────────────────────────────

export interface ScaleDownOptions {
  /** Worker names to remove. If empty, removes idle workers up to `count`. */
  workerNames?: string[];
  /** Number of idle workers to remove (used when workerNames is not specified). */
  count?: number;
  /** Force kill without waiting for drain. Default: false. */
  force?: boolean;
  /** Drain timeout in milliseconds. Default: 30000. */
  drainTimeoutMs?: number;
}

interface ScaleDownCleanupDebtPane {
  name?: string;
  index?: number;
  pane_id: string;
  pid: number | null;
}

interface ScaleDownCleanupDebtResource {
  name: string;
  worktree_path?: string;
  worktree_repo_root?: string;
  worktree_branch?: string;
  worktree_detached?: boolean;
  worktree_created?: boolean;
  team_state_root?: string;
}

interface ScaleDownCleanupDebt {
  schema_version: 1;
  operation: 'scale_down';
  status: string;
  created_at?: string;
  updated_at?: string;
  workers?: ScaleDownCleanupDebtPane[];
  unresolved_panes?: ScaleDownCleanupDebtPane[];
  resource_workers?: ScaleDownCleanupDebtResource[];
  reasons?: string[];
  removed_worker_names?: string[];
  force?: boolean;
}

interface PathContainmentSemantics {
  relative(from: string, to: string): string;
  isAbsolute(path: string): boolean;
  sep: string;
}

export function isSameOrInsidePath(
  path: string,
  root: string,
  pathSemantics: PathContainmentSemantics = { relative, isAbsolute, sep },
): boolean {
  const relativePath = pathSemantics.relative(root, path);
  return relativePath === ''
    || (!pathSemantics.isAbsolute(relativePath)
      && relativePath !== '..'
      && !relativePath.startsWith(`..${pathSemantics.sep}`));
}

async function assertExistingPathParentContained(path: string, root: string): Promise<void> {
  const canonicalRoot = await realpath(root);
  let candidate = resolve(path);
  while (!existsSync(candidate)) {
    const parent = dirname(candidate);
    if (parent === candidate) throw new Error(`scale_down_cleanup_debt_path_missing_parent:${path}`);
    candidate = parent;
  }
  const canonicalExistingPath = await realpath(candidate);
  if (!isSameOrInsidePath(canonicalExistingPath, canonicalRoot)) {
    throw new Error(`scale_down_cleanup_debt_path_escape:${path}`);
  }
}

async function validateScaleDownCleanupResources(
  teamName: string,
  leaderCwd: string,
  teamStateRoot: string,
  workers: readonly ScaleDownCleanupDebtResource[],
): Promise<void> {
  const canonicalLeaderCwd = await realpath(leaderCwd);
  let repoRoot = canonicalLeaderCwd;
  const repoRootResult = spawnSync('git', ['rev-parse', '--show-toplevel'], {
    cwd: leaderCwd,
    encoding: 'utf-8',
    windowsHide: true,
  });
  const reportedRepoRoot = (repoRootResult.stdout || '').trim();
  if (repoRootResult.status === 0 && reportedRepoRoot) {
    repoRoot = await realpath(resolve(reportedRepoRoot));
  }
  const canonicalTeamStateRoot = await realpath(resolve(teamStateRoot));
  const expectedWorkerRoot = join(canonicalTeamStateRoot, 'team', teamName, 'workers');

  for (const worker of workers) {
    const expectedWorkerDirectory = join(expectedWorkerRoot, worker.name);
    await assertExistingPathParentContained(expectedWorkerDirectory, canonicalTeamStateRoot);
    if (worker.team_state_root !== undefined
      && (!isAbsolute(worker.team_state_root) || worker.team_state_root !== resolve(worker.team_state_root)
        || resolve(worker.team_state_root) !== canonicalTeamStateRoot)) {
      throw new Error(`scale_down_cleanup_debt_invalid_team_state_root:${worker.name}`);
    }
    if (worker.worktree_path === undefined) {
      if (worker.worktree_repo_root !== undefined || worker.worktree_branch !== undefined
        || worker.worktree_detached !== undefined || worker.worktree_created !== undefined) {
        throw new Error(`scale_down_cleanup_debt_invalid_worktree_metadata:${worker.name}`);
      }
      continue;
    }

    const expectedWorktreePath = join(repoRoot, '.omx', 'team', teamName, 'worktrees', worker.name);
    if (!isAbsolute(worker.worktree_path) || worker.worktree_path !== resolve(worker.worktree_path)
      || resolve(worker.worktree_path) !== expectedWorktreePath
      || (worker.worktree_repo_root !== undefined && (
        !isAbsolute(worker.worktree_repo_root)
        || worker.worktree_repo_root !== resolve(worker.worktree_repo_root)
        || resolve(worker.worktree_repo_root) !== repoRoot
      ))
      || (worker.worktree_detached !== undefined && typeof worker.worktree_detached !== 'boolean')
      || (worker.worktree_created !== undefined && typeof worker.worktree_created !== 'boolean')
      || (worker.worktree_created === true && (
        typeof worker.worktree_repo_root !== 'string' || typeof worker.worktree_detached !== 'boolean'
      ))) {
      throw new Error(`scale_down_cleanup_debt_invalid_worktree_target:${worker.name}`);
    }
    await assertExistingPathParentContained(expectedWorktreePath, repoRoot);
    if (existsSync(expectedWorktreePath) && await realpath(expectedWorktreePath) !== expectedWorktreePath) {
      throw new Error(`scale_down_cleanup_debt_worktree_symlink:${worker.name}`);
    }
  }
}

async function assertScaleDownWorktreesPreserved(
  workers: readonly ScaleDownCleanupDebtResource[],
  leaderCwd: string,
): Promise<void> {
  for (const worker of workers) {
    if (!worker.worktree_path || !existsSync(worker.worktree_path)) continue;
    const git = (args: string[], cwd = worker.worktree_path!) => spawnSync('git', args, {
      cwd, encoding: 'utf8', windowsHide: true,
    });
    // ORIG_HEAD and COMMIT_EDITMSG survive completed operations; only active state vetoes removal.
    if (['rebase-merge', 'rebase-apply', 'MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'sequencer', 'BISECT_START'].some((marker) => {
      const path = git(['rev-parse', '--git-path', marker]);
      return path.status !== 0 || !path.stdout.trim()
        || existsSync(resolve(worker.worktree_path!, path.stdout.trim()));
    })) {
      throw new Error(`scale_down_worktree_not_preserved:${worker.name}`);
    }
    await archiveIgnoredCompletionEvidence(worker.worktree_path);
    const head = git(['rev-parse', 'HEAD']);
    const status = git(['status', '--porcelain', '--untracked-files=all', '--ignored', '--ignore-submodules=none']);
    if (head.status !== 0 || status.status !== 0 || status.stdout.trim()
      || git(['merge-base', '--is-ancestor', head.stdout.trim(), 'HEAD'], leaderCwd).status !== 0) {
      throw new Error(`scale_down_worktree_not_preserved:${worker.name}`);
    }
  }
}

async function cleanupScaleDownResources(
  teamName: string,
  teamStateRoot: string,
  workers: readonly ScaleDownCleanupDebtResource[],
  leaderCwd: string,
  force: boolean,
): Promise<void> {
  if (!force) await assertScaleDownWorktreesPreserved(workers, leaderCwd);
  for (const worker of workers) {
    // An absent exact worktree means a prior cleanup completed before crashing.
    // Do not replay a restoration or git removal against a replacement path.
    if (worker.worktree_path && existsSync(worker.worktree_path)) {
      await removeWorkerWorktreeRootAgentsFile(
        teamName,
        worker.name,
        worker.team_state_root ?? teamStateRoot,
        worker.worktree_path,
      );
    }
  }
  const worktrees: EnsureWorktreeResult[] = workers
    .filter((worker): worker is ScaleDownCleanupDebtResource & {
      worktree_path: string;
      worktree_repo_root: string;
      worktree_detached: boolean;
      worktree_created: true;
    } => worker.worktree_created === true
      && typeof worker.worktree_path === 'string'
      && existsSync(worker.worktree_path)
      && typeof worker.worktree_repo_root === 'string'
      && typeof worker.worktree_detached === 'boolean')
    .map((worker) => ({
      enabled: true,
      repoRoot: worker.worktree_repo_root,
      worktreePath: worker.worktree_path,
      detached: worker.worktree_detached,
      branchName: worker.worktree_branch ?? null,
      created: true,
      reused: false,
      // Membership records do not establish branch ownership. Preserve a named
      // branch rather than deleting one that may have predated this worker.
      createdBranch: false,
    }));
  if (worktrees.length > 0) await rollbackProvisionedWorktrees(worktrees, { force });
  await Promise.all(workers.map(async (worker) => {
    await rm(join(teamStateRoot, 'team', teamName, 'workers', worker.name), { recursive: true, force: true });
  }));
}

function asScaleDownDebtResources(
  debt: ScaleDownCleanupDebt,
  removedWorkerNames: readonly string[],
): ScaleDownCleanupDebtResource[] | null {
  const resources = debt.resource_workers;
  if (!Array.isArray(resources) || resources.length !== removedWorkerNames.length) return null;
  const expected = new Set(removedWorkerNames);
  const seen = new Set<string>();
  for (const worker of resources) {
    if (!worker || typeof worker.name !== 'string' || !expected.has(worker.name) || seen.has(worker.name)
      || (worker.worktree_path !== undefined && typeof worker.worktree_path !== 'string')
      || (worker.worktree_repo_root !== undefined && typeof worker.worktree_repo_root !== 'string')
      || (worker.worktree_branch !== undefined && typeof worker.worktree_branch !== 'string')
      || (worker.worktree_detached !== undefined && typeof worker.worktree_detached !== 'boolean')
      || (worker.worktree_created !== undefined && typeof worker.worktree_created !== 'boolean')
      || (worker.team_state_root !== undefined && typeof worker.team_state_root !== 'string')) return null;
    seen.add(worker.name);
  }
  return resources;
}

function asScaleDownDebtPanes(
  debt: ScaleDownCleanupDebt,
  removedWorkerNames: readonly string[],
  resources: readonly ScaleDownCleanupDebtResource[],
  leaderPaneId: string | null | undefined,
  hudPaneId: string | null | undefined,
): ScaleDownCleanupDebtPane[] | null {
  const workers = debt.workers;
  const unresolved = debt.unresolved_panes;
  if (!Array.isArray(workers) || (unresolved !== undefined && !Array.isArray(unresolved))) return null;

  const expectedNames = new Set(removedWorkerNames);
  const resourceNames = new Set(resources.map((resource) => resource.name));
  const canonicalByName = new Map<string, ScaleDownCleanupDebtPane>();
  const allPaneIds = new Set<string>();
  const normalizedLeaderPaneId = typeof leaderPaneId === 'string' ? leaderPaneId.trim() : '';
  const normalizedHudPaneId = typeof hudPaneId === 'string' ? hudPaneId.trim() : '';
  const validate = (pane: ScaleDownCleanupDebtPane, requireCanonicalMatch: boolean): boolean => {
    if (!pane || typeof pane.name !== 'string' || !expectedNames.has(pane.name) || !resourceNames.has(pane.name)
      || typeof pane.index !== 'number' || !Number.isInteger(pane.index) || pane.index <= 0
      || pane.index !== Number(pane.name.slice('worker-'.length))
      || typeof pane.pane_id !== 'string'
      || !(/^%\d+$/.test(pane.pane_id) || isHerdrPaneId(pane.pane_id))
      || pane.pane_id === normalizedLeaderPaneId || pane.pane_id === normalizedHudPaneId
      // Herdr records carry no pane PID (ids are never reused, so there is
      // nothing to pin); tmux records keep the positive-PID invariant.
      || (isHerdrPaneId(pane.pane_id)
        ? pane.pid !== null
        : (pane.pid !== null && (!Number.isSafeInteger(pane.pid) || pane.pid <= 0)))) return false;
    const canonical = canonicalByName.get(pane.name);
    if (requireCanonicalMatch) {
      return canonical !== undefined
        && canonical.index === pane.index
        && canonical.pane_id === pane.pane_id
        && canonical.pid === pane.pid;
    }
    if (canonical !== undefined || allPaneIds.has(pane.pane_id)) return false;
    canonicalByName.set(pane.name, pane);
    allPaneIds.add(pane.pane_id);
    return true;
  };

  for (const worker of workers) {
    if (!validate(worker, false)) return null;
  }
  const unresolvedNames = new Set<string>();
  const unresolvedPaneIds = new Set<string>();
  for (const pane of unresolved ?? []) {
    if (unresolvedNames.has(pane.name ?? '') || unresolvedPaneIds.has(pane.pane_id)
      || !validate(pane, true)) return null;
    unresolvedNames.add(pane.name!);
    unresolvedPaneIds.add(pane.pane_id);
  }
  return unresolved && unresolved.length > 0 ? unresolved : workers;
}

async function hasMatchingScaleDownDebtWorkerIdentity(
  teamStateRoot: string,
  teamName: string,
  pane: ScaleDownCleanupDebtPane,
): Promise<boolean> {
  try {
    const identity = JSON.parse(await readFile(
      join(teamStateRoot, 'team', teamName, 'workers', pane.name ?? '', 'identity.json'),
      'utf8',
    )) as Partial<WorkerInfo>;
    return identity.name === pane.name
      && identity.index === pane.index
      && identity.pane_id === pane.pane_id
      && identity.pid === pane.pid;
  } catch {
    return false;
  }
}

export async function reconcileScaleDownCleanupDebt(
  teamName: string,
  cwd: string,
  _callerConfig: TeamConfig,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const sanitized = sanitizeTeamName(teamName);
  const leaderCwd = resolve(cwd);
  return await withTaskMembershipBarrier(sanitized, leaderCwd, async () => {
    await recoverTeamMembershipTaskTransaction(sanitized, leaderCwd);
    // Authorization is derived only from the canonical state observed under the
    // membership barrier; callers may hold a stale pre-transaction config.
    const config = await readTeamConfig(sanitized, leaderCwd);
    if (!config) return { ok: false, error: `Team ${sanitized} not found` };
    const teamStateRoot = config.team_state_root ?? resolveCanonicalTeamStateRoot(leaderCwd);
    const cleanupDebtPath = join(teamStateRoot, 'team', sanitized, '.scale-down-cleanup-debt.json');
    if (!existsSync(cleanupDebtPath)) return { ok: true };

    let debt: ScaleDownCleanupDebt;
    try {
      debt = JSON.parse(await readFile(cleanupDebtPath, 'utf8')) as ScaleDownCleanupDebt;
    } catch (error) {
      return { ok: false, error: `scale_down_cleanup_debt_unreadable:${String(error)}` };
    }
    if (debt.schema_version !== 1 || debt.operation !== 'scale_down'
      || (debt.force !== undefined && typeof debt.force !== 'boolean')) {
      return { ok: false, error: 'scale_down_cleanup_debt_malformed' };
    }
    const removedWorkerNames = Array.isArray(debt.removed_worker_names)
      ? debt.removed_worker_names
      : (Array.isArray(debt.workers) ? debt.workers.map((worker) => worker?.name).filter((name): name is string => typeof name === 'string') : []);
    if (removedWorkerNames.length === 0
      || removedWorkerNames.some((name) => !/^worker-\d+$/.test(name))
      || new Set(removedWorkerNames).size !== removedWorkerNames.length) {
      return { ok: false, error: 'scale_down_cleanup_debt_malformed' };
    }
    const resources = asScaleDownDebtResources(debt, removedWorkerNames);
    if (!resources) return { ok: false, error: 'scale_down_cleanup_debt_malformed' };
    try {
      await validateScaleDownCleanupResources(sanitized, leaderCwd, teamStateRoot, resources);
    } catch {
      return { ok: false, error: 'scale_down_cleanup_debt_malformed' };
    }
    const panes = asScaleDownDebtPanes(
      debt,
      removedWorkerNames,
      resources,
      config.leader_pane_id,
      config.hud_pane_id,
    );
    // Validate all journal bindings before classifying or mutating recovery state.
    // A journal is evidence, never authority to target an arbitrary global pane.
    if (!panes) return { ok: false, error: 'scale_down_cleanup_debt_malformed' };
    const stillCanonical = removedWorkerNames.filter((name) => config.workers.some((worker) => worker.name === name));
    // A pre-commit journal is not authorization to kill or remove anything.
    if (stillCanonical.length === removedWorkerNames.length) {
      await removeDurableFile(cleanupDebtPath);
      return { ok: true };
    }
    if (stillCanonical.length > 0) return { ok: false, error: 'scale_down_cleanup_debt_membership_inconsistent' };
    // A cleanup journal may never reuse a pane identity held by a worker that
    // survived the committed membership update. This is checked before any
    // liveness or owner probes so malformed debt cannot cause a tmux effect.
    const survivingWorkers = config.workers.filter((worker) => !removedWorkerNames.includes(worker.name));
    if (panes.some((pane) => survivingWorkers.some((worker) => (
      worker.pane_id === pane.pane_id
      || (pane.pid !== null && worker.pid === pane.pid)
    )))) {
      return { ok: false, error: 'scale_down_cleanup_debt_malformed' };
    }
    const resolvedPaneIds = new Set<string>();
    const reasons: string[] = [];
    const expectedOwnerId = typeof config.tmux_pane_owner_id === 'string'
      ? config.tmux_pane_owner_id.trim()
      : '';
    for (const pane of panes) {
      // Herdr pane ids are unique for the pane's whole lifetime: the committed
      // debt record is itself teardown authority, and a pane_not_found answer
      // proves convergence. No tmux PID/owner proof applies.
      if (isHerdrPaneId(pane.pane_id)) {
        try {
          await teardownHerdrWorker(pane.pane_id);
          resolvedPaneIds.add(pane.pane_id);
        } catch (error) {
          if (error instanceof HerdrError && error.code === 'pane_not_found') {
            resolvedPaneIds.add(pane.pane_id);
          } else {
            reasons.push(`${pane.pane_id}:herdr_teardown_failed:${error instanceof Error ? error.message : String(error)}`);
          }
        }
        continue;
      }
      // Legacy PID-less records can establish convergence from an authoritative
      // global absence/dead proof, but can never authorize a live-pane effect.
      const freshProof = readExactPaneProofSync(pane.pane_id);
      if (freshProof.status === 'gone') {
        resolvedPaneIds.add(pane.pane_id);
        continue;
      }
      if (freshProof.status === 'unavailable') {
        reasons.push(`${pane.pane_id}:${freshProof.reason}`);
        continue;
      }
      if (pane.pid === null) {
        reasons.push(`${pane.pane_id}:legacy_pid_missing_live`);
        continue;
      }
      if (freshProof.pid !== pane.pid) {
        reasons.push(`${pane.pane_id}:pane_pid_changed`);
        continue;
      }
      // A live debt pane must remain bound to the removed worker's recorded
      // identity; the team-wide owner token alone only proves team membership.
      if (!await hasMatchingScaleDownDebtWorkerIdentity(teamStateRoot, sanitized, pane)) {
        reasons.push(`${pane.pane_id}:worker_identity_unavailable`);
        continue;
      }
      // Owner reads are authoritative only for this canonical Team token. Missing,
      // mismatched, and unavailable tags all fail closed for a live pane effect.
      if (!expectedOwnerId) {
        reasons.push(`${pane.pane_id}:team_owner_unavailable`);
        continue;
      }
      const owner = readPaneTeamOwnerTagResult(pane.pane_id);
      if (owner.status === 'error') {
        reasons.push(`${pane.pane_id}:team_owner_unavailable`);
        continue;
      }
      if (owner.status !== 'value' || owner.value !== expectedOwnerId) {
        reasons.push(`${pane.pane_id}:team_owner_mismatch`);
        continue;
      }
      // teardownWorkerPanes re-proves this exact pane immediately before the kill
      // and pins the same durable PID through the kill confirmation.
      const teardown = await teardownWorkerPanes([pane.pane_id], {
        leaderPaneId: config.leader_pane_id,
        hudPaneId: config.hud_pane_id,
        expectedPanePids: { [pane.pane_id]: pane.pid },
        authorizePaneKill: (paneId) => {
          const currentOwner = readPaneTeamOwnerTagResult(paneId);
          return currentOwner.status === 'value' && currentOwner.value === expectedOwnerId;
        },
      });
      if (teardown.provenGonePaneIds.includes(pane.pane_id) || teardown.killedPaneIds.includes(pane.pane_id)) {
        resolvedPaneIds.add(pane.pane_id);
        continue;
      }
      reasons.push(...teardown.proofUnavailable.map((proof) => `${proof.paneId}:${proof.reason}`));
      reasons.push(...teardown.kill.failedPaneIds.map((paneId) => `${paneId}:kill_failed`));
      if (teardown.proofUnavailable.length === 0 && teardown.kill.failedPaneIds.length === 0) {
        reasons.push(`${pane.pane_id}:teardown_unresolved`);
      }
    }
    const unresolvedPanes = panes.filter((pane) => !resolvedPaneIds.has(pane.pane_id));
    if (unresolvedPanes.length > 0) {
      await writeAtomic(cleanupDebtPath, JSON.stringify({
        ...debt,
        status: 'unresolved',
        updated_at: new Date().toISOString(),
        unresolved_panes: unresolvedPanes,
        reasons,
      }, null, 2));
      return { ok: false, error: `scale_down_cleanup_debt_unresolved:${unresolvedPanes.map((pane) => pane.pane_id).join(',')}` };
    }
    try {
      await cleanupScaleDownResources(sanitized, teamStateRoot, resources, leaderCwd, debt.force === true);
    } catch (error) {
      await writeAtomic(cleanupDebtPath, JSON.stringify({
        ...debt,
        status: 'resource_cleanup_pending',
        updated_at: new Date().toISOString(),
        unresolved_panes: [],
        reasons: [`resource_cleanup_failed:${String(error)}`],
      }, null, 2));
      return { ok: false, error: `scale_down_cleanup_debt_resource_cleanup_failed:${String(error)}` };
    }
    await removeDurableFile(cleanupDebtPath);
    return { ok: true };
  });
}


/**
 * Remove workers from a running team.
 *
 * Waits for targeted workers to publish idle/done (unless forced), then removes
 * tmux panes and updates config without mutating worker-owned status files.
 */
export async function scaleDown(
  teamName: string,
  cwd: string,
  options: ScaleDownOptions = {},
  env: NodeJS.ProcessEnv = process.env,
): Promise<ScaleDownResult | ScaleError> {
  assertScalingEnabled(env);

  const sanitized = sanitizeTeamName(teamName);
  const leaderCwd = resolve(cwd);
  const force = options.force === true;
  const drainTimeoutMs = options.drainTimeoutMs ?? 30_000;
  if (!Number.isFinite(drainTimeoutMs) || drainTimeoutMs < 0) {
    return { ok: false, error: 'drainTimeoutMs must be a non-negative finite number' };
  }

  return await withScalingLock(sanitized, leaderCwd, async (): Promise<ScaleDownResult | ScaleError> => {
    const config = await withTaskMembershipBarrier(sanitized, leaderCwd, async () => {
      await recoverTeamMembershipTaskTransaction(sanitized, leaderCwd);
      return await readTeamConfig(sanitized, leaderCwd);
    });
    if (!config) {
      return { ok: false, error: `Team ${sanitized} not found` };
    }
    let teamStateRoot = config.team_state_root ?? resolveCanonicalTeamStateRoot(leaderCwd);
    const priorCleanup = await reconcileScaleDownCleanupDebt(sanitized, leaderCwd, config);
    if (!priorCleanup.ok) return priorCleanup;

    // Determine which workers to remove
    let targetWorkers: WorkerInfo[];
    if (options.workerNames && options.workerNames.length > 0) {
      targetWorkers = [];
      for (const name of options.workerNames) {
        const w = config.workers.find(w => w.name === name);
        if (!w) {
          return { ok: false, error: `Worker ${name} not found in team ${sanitized}` };
        }
        targetWorkers.push(w);
      }
    } else {
      const count = options.count ?? 1;
      if (!Number.isInteger(count) || count < 1) {
        return { ok: false, error: `count must be a positive integer (got ${count})` };
      }
      // Find idle workers to remove
      const idleWorkers: WorkerInfo[] = [];
      for (const w of config.workers) {
        const status = await readWorkerStatus(sanitized, w.name, leaderCwd);
        if (status.state === 'idle' || status.state === 'done') {
          idleWorkers.push(w);
        }
      }
      if (idleWorkers.length < count && !force) {
        return {
          ok: false,
          error: `Not enough idle workers to remove: found ${idleWorkers.length}, requested ${count}. Use force=true to remove busy workers.`,
        };
      }
      targetWorkers = idleWorkers.slice(0, count);
      if (force && targetWorkers.length < count) {
        // Add non-idle workers if force is enabled
        const remaining = count - targetWorkers.length;
        const targetNames = new Set(targetWorkers.map(w => w.name));
        const nonIdle = config.workers.filter(w => !targetNames.has(w.name));
        targetWorkers.push(...nonIdle.slice(0, remaining));
      }
    }

    if (targetWorkers.length === 0) {
      return { ok: false, error: 'No workers selected for removal' };
    }

    // Minimum worker guard: must keep at least 1 worker
    if (config.workers.length - targetWorkers.length < 1) {
      return { ok: false, error: 'Cannot remove all workers — at least 1 must remain' };
    }

    const removedNames: string[] = [];
    if (!force) {
      const deadline = Date.now() + drainTimeoutMs;
      while (true) {
        const statuses = await Promise.all(targetWorkers.map((w) => readWorkerStatus(sanitized, w.name, leaderCwd)));
        if (statuses.every((status) => status.state === 'idle' || status.state === 'done')) break;
        // A dead process cannot acknowledge a drain; liveness never authorizes removal.
        const alive = await Promise.all(targetWorkers.map((worker, index) => {
          if (statuses[index]!.state === 'idle' || statuses[index]!.state === 'done' || !worker.pane_id) return true;
          return isHerdrPaneId(worker.pane_id)
            ? isHerdrWorkerAlive(worker.pane_id, { env })
            : isWorkerAlive(config.tmux_session, worker.index, worker.pane_id, worker.pid,
              config.tmux_pane_owner_id ?? undefined, config.hud_pane_id ?? undefined);
        }));
        if (alive.some((value) => !value) || Date.now() >= deadline) {
          return { ok: false, error: 'scale_down_drain_timeout' };
        }
        await new Promise((resolve) => setTimeout(resolve, Math.min(100, Math.max(0, deadline - Date.now()))));
      }
    }

    // Phase 3: acquire the membership barrier and task claim locks before any
    // pane effect. The barrier and locks remain held through the canonical
    // snapshot, exact pane teardown, and forward-recoverable commit.
    let removableWorkers = targetWorkers;
    let removableWorkerNames = new Set(removableWorkers.map((worker) => worker.name));
    let teardownFailure: ScaleError | null = null;
    try {
      await withTaskMembershipBarrier(sanitized, leaderCwd, async () => {
        await recoverTeamMembershipTaskTransaction(sanitized, leaderCwd);
        const authoritativeConfig = await readTeamConfig(sanitized, leaderCwd);
        if (!authoritativeConfig) throw new Error('canonical_scale_down_config_missing');
        const authoritativeWorkers = removableWorkers.map((worker) => authoritativeConfig.workers.find((candidate) => candidate.name === worker.name));
        if (authoritativeWorkers.some((worker): worker is undefined => !worker)) {
          throw new Error('canonical_scale_down_membership_changed');
        }
        // Capture targets from the canonical generation while the membership
        // authority is held; no caller-owned worker record authorizes a pane effect.
        removableWorkers = authoritativeWorkers as WorkerInfo[];
        removableWorkerNames = new Set(removableWorkers.map((worker) => worker.name));
        teamStateRoot = authoritativeConfig.team_state_root ?? resolveCanonicalTeamStateRoot(leaderCwd);
        Object.assign(config, authoritativeConfig);
        const candidateTaskIds = (await listTasks(sanitized, leaderCwd))
          .filter((task) => task.status !== 'completed' && task.status !== 'failed')
          .map((task) => task.id);
        await withTaskClaimLocks(sanitized, candidateTaskIds, leaderCwd, async () => {
          const lockedTasks = await listTasks(sanitized, leaderCwd);
          if (!force) {
            const statuses = await Promise.all(removableWorkers.map((w) => readWorkerStatus(sanitized, w.name, leaderCwd)));
            if (!statuses.every((status) => status.state === 'idle' || status.state === 'done')) {
              throw new Error('scale_down_worker_not_drained');
            }
            if (lockedTasks.some((task) => task.status !== 'completed' && task.status !== 'failed'
              && (removableWorkerNames.has(task.owner ?? '') || removableWorkerNames.has(task.claim?.owner ?? '')))) {
              throw new Error('scale_down_worker_has_active_tasks');
            }
            await assertScaleDownWorktreesPreserved(removableWorkers, leaderCwd);
          }
          const configPath = join(teamStateRoot, 'team', sanitized, 'config.json');
          const configSnapshot = await readFile(configPath);
          const manifestPath = join(teamStateRoot, 'team', sanitized, 'manifest.v2.json');
          const manifestSnapshot = existsSync(manifestPath) ? await readFile(manifestPath) : null;
          const reconciledTasks = lockedTasks.filter((task) => task.status !== 'completed' && task.status !== 'failed'
            && (removableWorkerNames.has(task.owner ?? '') || removableWorkerNames.has(task.claim?.owner ?? '')));
          const taskSnapshots = new Map<string, Buffer>();
          for (const task of reconciledTasks) {
            taskSnapshots.set(task.id, await readFile(join(teamStateRoot, 'team', sanitized, 'tasks', `task-${task.id}.json`)));
          }
          const postSnapshotMarker = env.OMX_TEAM_SCALE_DOWN_POST_SNAPSHOT_MARKER;
          if (postSnapshotMarker) await writeFile(postSnapshotMarker, 'snapshot-held\n');
          const boundaryHoldMs = Number.parseInt(env.OMX_TEAM_SCALE_DOWN_BOUNDARY_HOLD_MS ?? '', 10);
          if (Number.isFinite(boundaryHoldMs) && boundaryHoldMs > 0) await new Promise((resolve) => setTimeout(resolve, boundaryHoldMs));

          const currentConfig = JSON.parse(configSnapshot.toString('utf8')) as TeamConfig;
          const nextConfig: TeamConfig = {
            ...currentConfig,
            workers: currentConfig.workers.filter((worker) => !removableWorkerNames.has(worker.name)),
          };
          nextConfig.worker_count = nextConfig.workers.length;
          const nextManifest = manifestSnapshot
            ? JSON.stringify({
              ...(JSON.parse(manifestSnapshot.toString('utf8')) as Record<string, unknown>),
              workers: nextConfig.workers,
              worker_count: nextConfig.worker_count,
            }, null, 2)
            : null;
          const membershipTransaction = {
            baseGeneration: currentConfig.config_generation ?? 0,
            tasks: reconciledTasks.map((task) => ({
              taskId: task.id,
              oldBytes: taskSnapshots.get(task.id)?.toString('utf8') ?? null,
              newBytes: JSON.stringify({
                ...task,
                owner: undefined,
                claim: undefined,
                status: task.status === 'in_progress' ? 'pending' : task.status,
                version: Math.max(1, task.version ?? 1) + 1,
              } satisfies TeamTask, null, 2),
            })),
            config: {
              oldBytes: configSnapshot.toString('utf8'),
              newBytes: JSON.stringify(nextConfig, null, 2),
            },
            manifest: {
              oldBytes: manifestSnapshot?.toString('utf8') ?? null,
              newBytes: nextManifest,
            },
            interruptAfterFirstTaskWrite: env.OMX_TEAM_SCALE_DOWN_INJECT_FAILURE === 'after-first-task-write',
            failRollbackPersistence: env.OMX_TEAM_SCALE_DOWN_INJECT_FAILURE === 'rollback-persistence-failure',
            recoverToNewOnFailure: true,
          };
          const cleanupDebtPath = join(teamStateRoot, 'team', sanitized, '.scale-down-cleanup-debt.json');
          const cleanupDebtBase = {
            schema_version: 1,
            operation: 'scale_down',
            force,
            status: 'pending_teardown',
            created_at: new Date().toISOString(),
            removed_worker_names: removableWorkers.map((worker) => worker.name),
            workers: removableWorkers
              .filter((worker): worker is WorkerInfo & { pane_id: string } => (
                typeof worker.pane_id === 'string'
                && (/^%\d+$/.test(worker.pane_id) || isHerdrPaneId(worker.pane_id))
              ))
              .map((worker) => ({
                name: worker.name,
                index: worker.index,
                pane_id: worker.pane_id,
                pid: worker.pid ?? null,
              })),
            resource_workers: removableWorkers.map((worker) => ({
              name: worker.name,
              worktree_path: worker.worktree_path,
              worktree_repo_root: worker.worktree_repo_root,
              worktree_branch: worker.worktree_branch,
              worktree_detached: worker.worktree_detached,
              worktree_created: worker.worktree_created,
              team_state_root: worker.team_state_root,
            })),
          };
          await writeAtomic(cleanupDebtPath, JSON.stringify(cleanupDebtBase, null, 2));
          await commitTeamMembershipTaskTransaction(sanitized, leaderCwd, membershipTransaction);
          const committed = await readTeamConfig(sanitized, leaderCwd);
          if (!committed || committed.workers.some((worker) => removableWorkerNames.has(worker.name))) {
            throw new Error('canonical_scale_down_config_verification_failed');
          }
          config.workers = committed.workers;
          config.worker_count = committed.worker_count;
          for (const task of reconciledTasks) {
            const reconciled = await readTask(sanitized, task.id, leaderCwd);
            if (reconciled && (removableWorkerNames.has(reconciled.owner ?? '') || removableWorkerNames.has(reconciled.claim?.owner ?? ''))) {
              throw new Error(`canonical_scale_down_task_verification_failed:${task.id}`);
            }
          }

          // Herdr panes close directly: ids are never reused, so the recorded
          // pane id is itself teardown authority and a pane_not_found answer
          // proves the pane is already gone.
          const herdrPaneWorkers = removableWorkers.filter((worker): worker is WorkerInfo & {
            pane_id: string;
          } => (
            typeof worker.pane_id === 'string' && isHerdrPaneId(worker.pane_id)
          ));
          const herdrResolvedPaneIds = new Set<string>();
          const herdrProofDebt: string[] = [];
          for (const worker of herdrPaneWorkers) {
            try {
              await teardownHerdrWorker(worker.pane_id, { env });
              herdrResolvedPaneIds.add(worker.pane_id);
            } catch (error) {
              if (error instanceof HerdrError && error.code === 'pane_not_found') {
                herdrResolvedPaneIds.add(worker.pane_id);
                continue;
              }
              herdrProofDebt.push(`${worker.pane_id}:herdr_teardown_failed:${error instanceof Error ? error.message : String(error)}`);
            }
          }

          // PID-less rollback records are cleanup debt, not effect authority. A
          // fresh gone proof may resolve one, but a live or unavailable proof
          // must remain debt rather than letting teardown adopt its current PID.
          const pinnedPaneWorkers = removableWorkers.filter((worker): worker is WorkerInfo & {
            pane_id: string;
            pid: number;
          } => (
            typeof worker.pane_id === 'string'
            && /^%\d+$/.test(worker.pane_id)
            && typeof worker.pid === 'number'
            && Number.isSafeInteger(worker.pid)
            && worker.pid > 0
          ));
          const unpinnedPaneWorkers = removableWorkers.filter((worker) => (
            typeof worker.pane_id === 'string'
            && /^%\d+$/.test(worker.pane_id)
            && !pinnedPaneWorkers.some((pinnedWorker) => pinnedWorker.name === worker.name)
          ));
          const unpinnedResolvedPaneIds = new Set<string>();
          const unpinnedProofDebt: string[] = [];
          for (const worker of unpinnedPaneWorkers) {
            const proof = readExactPaneProofSync(worker.pane_id!);
            if (proof.status === 'gone') {
              unpinnedResolvedPaneIds.add(worker.pane_id!);
            } else if (proof.status === 'unavailable') {
              unpinnedProofDebt.push(`${worker.pane_id}:${proof.reason}`);
            } else {
              unpinnedProofDebt.push(`${worker.pane_id}:legacy_pid_missing_live`);
            }
          }
          const targetPaneIds = pinnedPaneWorkers.map((worker) => worker.pane_id);
          const expectedScaleDownOwnerId = typeof config.tmux_pane_owner_id === 'string'
            ? config.tmux_pane_owner_id.trim()
            : '';
          const paneTeardown = await teardownWorkerPanes(targetPaneIds, {
            leaderPaneId: config.leader_pane_id,
            hudPaneId: config.hud_pane_id,
            expectedPanePids: Object.fromEntries(pinnedPaneWorkers.map((worker) => [worker.pane_id, worker.pid])),
            authorizePaneKill: (paneId) => {
              const currentOwner = readPaneTeamOwnerTagResult(paneId);
              return Boolean(expectedScaleDownOwnerId)
                && currentOwner.status === 'value'
                && currentOwner.value === expectedScaleDownOwnerId;
            },
          });
          const resolvedPaneIds = new Set([
            ...herdrResolvedPaneIds,
            ...unpinnedResolvedPaneIds,
            ...paneTeardown.provenGonePaneIds,
            ...paneTeardown.killedPaneIds,
          ]);
          const unresolvedWorkers = removableWorkers.filter((worker) => (
            typeof worker.pane_id === 'string' && !resolvedPaneIds.has(worker.pane_id)
          ));
          if (unresolvedWorkers.length > 0) {
            const proofDebt = [
              ...herdrProofDebt,
              ...unpinnedProofDebt,
              ...paneTeardown.proofUnavailable.map((proof) => `${proof.paneId}:${proof.reason}`),
            ];
            const killDebt = paneTeardown.kill.failedPaneIds.map((paneId) => `${paneId}:kill_failed`);
            await writeAtomic(cleanupDebtPath, JSON.stringify({
              ...cleanupDebtBase,
              status: 'unresolved',
              updated_at: new Date().toISOString(),
              unresolved_panes: unresolvedWorkers.map((worker) => ({
                name: worker.name,
                index: worker.index,
                pane_id: worker.pane_id,
                pid: worker.pid ?? null,
              })),
              reasons: [...proofDebt, ...killDebt],
            }, null, 2));
            if (paneTeardown.proofUnavailable.length > 0) {
              teardownFailure = { ok: false, error: `scale_down_pane_proof_unavailable:${proofDebt.join(',')}` };
              return;
            }
            const unresolvedDebt = unresolvedWorkers
              .map((worker) => `pane_teardown_unresolved:${worker.pane_id}`)
              .join(';');
            const failedDebt = paneTeardown.kill.failedPaneIds.length > 0
              ? `pane_teardown_failed:${paneTeardown.kill.failedPaneIds.join(',')};`
              : '';
            teardownFailure = { ok: false, error: `scale_down_cleanup_debt:${failedDebt}${unresolvedDebt}` };
            return;
          }
          await writeAtomic(cleanupDebtPath, JSON.stringify({
            ...cleanupDebtBase,
            status: 'resource_cleanup_pending',
            updated_at: new Date().toISOString(),
            unresolved_panes: [],
          }, null, 2));
        });
      });
    } catch (error) {
      return { ok: false, error: `scale_down_task_reconciliation_failed:${String(error)}` };
    }
    if (teardownFailure) return teardownFailure;
    targetWorkers = removableWorkers;

    // Resource cleanup remains represented by the committed debt until every
    // worker directory, status, generated AGENTS file, and provisioned worktree
    // has converged. Reconciliation reacquires authority before consuming it.
    removedNames.push(...targetWorkers.map((worker) => worker.name));
    const resourceCleanup = await reconcileScaleDownCleanupDebt(sanitized, leaderCwd, config);
    if (!resourceCleanup.ok) return resourceCleanup;
    const reason = `scale_down: removed ${removedNames.length} worker(s) [${removedNames.join(', ')}], new count=${config.worker_count}`;
    try {
      await appendTeamEvent(sanitized, { type: 'team_leader_nudge', worker: 'leader-fixed', reason }, leaderCwd);
    } catch {
      // The cleanup transaction has already converged; event delivery is advisory.
    }
    return { ok: true, removedWorkers: removedNames, newWorkerCount: config.worker_count };
  });
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function resolveWorkerReadyTimeoutMs(env: NodeJS.ProcessEnv): number {
  const raw = env.OMX_TEAM_READY_TIMEOUT_MS;
  const parsed = Number.parseInt(String(raw ?? ''), 10);
  if (Number.isFinite(parsed) && parsed >= 5_000) return parsed;
  return 45_000;
}

function resolveWorkerLaunchArgsForScaling(
  env: NodeJS.ProcessEnv,
  agentType: string,
  preferredReasoning?: TeamReasoningEffort,
  codexHomeOverride?: string,
): string[] {
  const inheritedLeaderModel = typeof env[TEAM_WORKER_INHERITED_MODEL_ENV] === 'string'
    ? env[TEAM_WORKER_INHERITED_MODEL_ENV]?.trim()
    : undefined;
  const inheritedArgs = inheritedLeaderModel ? ['--model', inheritedLeaderModel] : [];
  const fallbackModel = resolveAgentDefaultModel(agentType, codexHomeOverride ?? env.CODEX_HOME);

  return resolveTeamWorkerLaunchArgs({
    existingRaw: env.OMX_TEAM_WORKER_LAUNCH_ARGS,
    inheritedArgs,
    fallbackModel,
    preferredReasoning,
    honorRoleModel: shouldHonorAgentRoleModel(agentType, codexHomeOverride),
  });
}
