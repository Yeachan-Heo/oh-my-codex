import { createHash, randomBytes } from 'crypto';


import { join, resolve, dirname } from 'path';
import { existsSync, appendFileSync, mkdirSync, readFileSync } from 'fs';

import { mkdir, readdir, readFile, rm, writeFile, lstat, link, rename } from 'fs/promises';
import { performance } from 'perf_hooks';
import { spawn, spawnSync, type ChildProcessByStdio } from 'child_process';
import type { Writable } from 'stream';
import { isDeepStrictEqual } from 'node:util';
import {
  sanitizeTeamName,
  isTmuxAvailable,
  hasCurrentTmuxClientContext,
  createTeamSession,
  CreateTeamSessionPartialError,
  buildWorkerProcessLaunchSpec,
  scrubTeamWorkerHudOwnershipEnv,
  resolveTeamWorkerCli,
  resolveTeamWorkerCliForResolvedLaunchArgs,
  assertTeamWorkerCliPolicyCompatibility,
  type TeamWorkerCli,
  resolveTeamWorkerLaunchMode,
  type TeamSession,
  waitForWorkerReady,
  waitForWorkerReadyAsync,
  waitForWorkerReadyDetailedAsync,
  dismissTrustPromptIfPresent,
  evaluateStartupDirectTriggerSafety,
  sendToWorker,
  sendToWorkerStdin,
  isWorkerAlive,
  isWorkerPaneOpen,
  paneHasOmxInstanceTag,
  readPaneTeamOwnerTagResult,
  restoreStandaloneHudPane,
  finalizeRestoredHudCleanupDebtSync,
  reconcileRestoredHudCleanupDebtSync,
  teardownWorkerPanes,
  unregisterResizeHook,
  queryDetachedTeamSession,
  requestDetachedTeamSessionDestroy,
  queryDetachedSessionLeaderBinding,
  listPaneIds,
  listTeamSessions,
  resolveSharedSessionShutdownTopology,
} from './tmux-session.js';
import {
  createHerdrTeam,
  destroyHerdrTeam,
  herdrWorkspaceIdFromPaneId,
  interruptHerdrWorker,
  isHerdrBinaryCallable,
  isHerdrWorkerAlive,
  submitToHerdrWorker,
  teardownHerdrWorker,
  type HerdrWorkerSpawnPlan,
} from './herdr-session.js';
import { readExactPaneProofSync, readExactPaneProofsSync, type ExactPaneProof } from './exact-pane.js';
import { reconcileScaleDownCleanupDebt } from './scaling.js';
import {
  teamInit as initTeamState,
  DEFAULT_MAX_WORKERS,
  teamReadConfig as readTeamConfig,
  teamReadConfigSnapshot as readTeamConfigSnapshot,
  teamWriteWorkerIdentity as writeWorkerIdentity,
  teamReadWorkerHeartbeat as readWorkerHeartbeat,
  teamReadWorkerStatus as readWorkerStatus,
  teamWriteWorkerInbox as writeWorkerInbox,
  teamCreateTask as createStateTask,
  teamReadTask as readTask,
  teamListTasks as listTasks,
  teamListTasksSnapshot as listTasksSnapshot,
  teamUpdateTask as updateTask,
  teamReadManifest as readTeamManifestV2,
  teamReadManifestSnapshot as readTeamManifestV2Snapshot,
  teamNormalizeGovernance as normalizeTeamGovernance,
  teamNormalizePolicy as normalizeTeamPolicy,
  teamClaimTask as claimTask,
  teamReleaseTaskClaim as releaseTaskClaim,
  teamReclaimExpiredTaskClaim as reclaimExpiredTaskClaim,
  teamAppendEvent as appendTeamEvent,
  teamReadTaskApproval as readTaskApproval,
  teamListMailbox as listMailboxMessages,
  teamMarkMessageDelivered as markMessageDelivered,
  teamMarkMessageNotified as markMessageNotified,
  teamRetireMailboxMessages as retireTeamMailboxMessages,
  teamEnqueueDispatchRequest as enqueueDispatchRequest,
  teamMarkDispatchRequestNotified as markDispatchRequestNotified,
  teamTransitionDispatchRequest as transitionDispatchRequest,
  teamReadDispatchRequest as readDispatchRequest,
  teamListDispatchRequests as listDispatchRequests,
  teamRemoveDispatchRequestsForWorkers as removeDispatchRequestsForWorkers,
  teamCleanup as cleanupTeamState,
  teamSaveConfig as saveTeamConfig,
  teamWriteShutdownRequest as writeShutdownRequest,
  teamReadShutdownAck as readShutdownAck,
  teamReadMonitorSnapshot as readMonitorSnapshot,
  teamWriteMonitorSnapshot as writeMonitorSnapshot,
  teamReadPhase as readTeamPhaseState,
  teamWritePhase as writeTeamPhaseState,
  teamWriteWorkerStatus as writeWorkerStatus,
  writeAtomic,
  teamWithTaskMembershipBarrier as withTeamTaskMembershipBarrier,
  teamRemoveDurableFile as removeDurableFile,
  type TeamConfig,
  type WorkerInfo,
  type WorkerHeartbeat,
  type WorkerStatus,
  type TeamTask,
  type TeamMonitorSnapshotState,
  type TeamPhaseState,
  type TeamWorkerIntegrationState,
  type TeamGovernance,
  type TeamPolicy,
  type TeamDispatchRequest,
} from './team-ops.js';
import { discardTeamNoticesForTeam } from './notice-ledger.js';
import {
  commitTeamMembershipTaskTransaction,
  teamContinuationRequiredDiagnostic,
  writeTeamManifestV2 as writeTeamManifestV2State,
} from './state.js';
import { publishTerminalTaskEvents } from './state/events.js';
import {
  queueInboxNotification,
  queueDirectMailboxMessage,
  queueBroadcastMailboxMessage,
  waitForDispatchReceipt,
  type DispatchOutcome,
} from './mcp-comm.js';
import { appendTeamDeliveryLogForCwd } from './delivery-log.js';
import type { TeamReminderIntent } from './reminder-intents.js';
import {
  remapRepoAwareDecompositionMetadataToCreatedTasks,
  type TeamDecompositionMetadata,
} from './repo-aware-decomposition.js';
import {
  generateWorkerOverlay,
  writeTeamWorkerInstructionsFile,
  removeTeamWorkerInstructionsFile,
  writeWorkerWorktreeRootAgentsFile,
  removeWorkerWorktreeRootAgentsFile,
  generateInitialInbox,
  generateTaskAssignmentInbox,
  generateShutdownInbox,
  buildTriggerDirective,
  buildMailboxTriggerDirective,
  buildLeaderMailboxTriggerDirective,
  writeWorkerRoleInstructionsFile,
} from './worker-bootstrap.js';
import { buildTeamWorkerGoalInstruction } from './goal-workflow.js';
import { synthesizeDelegationPlan } from './delegation-policy.js';
import { coordinationPlansEqual, synthesizeCoordinationPlan, synthesizeCoordinationPlans } from './coordination-protocol.js';
import { loadRolePrompt } from './role-router.js';
import { composeRoleInstructionsForRole } from '../agents/native-config.js';
import { codexPromptsDir } from '../utils/paths.js';
import { readDirectiveLines } from '../utils/directives.js';
import { isTerminalPhase, type TeamPhase, type TerminalPhase } from './orchestrator.js';
import {
  resolveTeamWorkerLaunchDiagnostics,
  TEAM_LOW_COMPLEXITY_DEFAULT_MODEL,
  TEAM_WORKER_INHERITED_MODEL_ENV,
  parseTeamWorkerLaunchArgs,
  resolveAgentDefaultModel,
  resolveAgentReasoningEffort,
  shouldHonorAgentRoleModel,
  type TeamReasoningEffort,
} from './model-contract.js';
import { resolveCanonicalTeamStateRoot } from './state-root.js';
import { buildInternalTeamName, resolveTeamIdentityScope, resolveTeamNameForCurrentContext } from './team-identity.js';
import { inferPhaseTargetFromTaskCounts, reconcilePhaseStateForMonitor } from './phase-controller.js';
import { getTeamTmuxSessions } from '../notifications/tmux.js';
import { hasStructuredVerificationEvidence } from '../verification/verifier.js';
import { buildRebalanceDecisions } from './rebalance-policy.js';
import { getStatePath } from '../mcp/state-paths.js';
import { readModeState, updateModeState } from '../modes/base.js';
import { resolveWorktreeToolContext, worktreeToolContextEnv } from '../utils/worktree-tool-context.js';

export { resolveTeamWorkerCliForResolvedLaunchArgs };
import {
  buildApprovedTeamHandoffSection,
  buildApprovedTeamExecutionBinding,
  normalizeApprovedTeamExecutionBinding,
  readApprovedTeamExecutionHintOutcomeFromBinding,
  resolvePersistedApprovedTeamExecutionContinuityState,
  writePersistedApprovedTeamExecutionBinding,
  type ApprovedTeamExecutionBinding,
} from './approved-execution.js';
import {
  readPersistedTeamUltragoalContext,
  renderLeaderOwnedUltragoalContextSection,
  resolveLeaderOwnedUltragoalContextOutcome,
  writePersistedTeamUltragoalContext,
} from './ultragoal-context.js';
import {
  appendTeamCommitHygieneEntries,
  buildTeamCommitHygieneContext,
  resolveTeamCommitHygieneArtifactCwd,
  writeTeamCommitHygieneContext,
  type TeamCommitHygieneArtifactPaths,
  type TeamOperationalCommitEntry,
} from './commit-hygiene.js';
import {
  classifyRecordedIdentity,
  defaultProcessInspectionProvider,
  type IdentityClassification,
  type ProcessIdentity as SharedProcessIdentity,
} from '../hooks/session.js';

import {
  archiveIgnoredCompletionEvidence,
  assertCleanLeaderWorkspaceForWorkerWorktrees,
  ensureWorktree,
  isGitRepository,
  isWorktreeDirty,
  planWorktreeTarget,
  removeWorktreeForce,
  rollbackProvisionedWorktrees,
  replaySubmoduleRecovery,
  type EnsureWorktreeResult,
  type WorktreeMode,
} from './worktree.js';
import {
  cleanupOmxMcpProcesses,
  findLaunchSafeCleanupCandidates,
  type CleanupResult,
} from '../cli/cleanup.js';

function joinContextSections(...sections: Array<string | undefined>): string | undefined {
  const present = sections.filter((section): section is string => Boolean(section?.trim()));
  return present.length > 0 ? present.join('\n\n') : undefined;
}

/** Snapshot of the team state at a point in time */
export interface TeamSnapshot {
  teamName: string;
  phase: TeamPhase | TerminalPhase;
  workers: Array<{
    name: string;
    alive: boolean;
    status: WorkerStatus;
    heartbeat: WorkerHeartbeat | null;
    assignedTasks: string[];
    turnsWithoutProgress: number;
  }>;
  tasks: {
    total: number;
    pending: number;
    blocked: number;
    in_progress: number;
    completed: number;
    failed: number;
    items: TeamTask[];
  };
  allTasksTerminal: boolean;
  deadWorkers: string[];
  nonReportingWorkers: string[];
  recommendations: string[];
  performance?: {
    list_tasks_ms: number;
    worker_scan_ms: number;
    mailbox_delivery_ms: number;
    total_ms: number;
    updated_at: string;
  };
}

async function syncRootTeamModeStateForMonitor(
  teamName: string,
  phaseState: TeamPhaseState,
  hasDeliveryDebt: boolean,
  cwd: string,
): Promise<void> {
  const phase = phaseState.current_phase;
  const terminal = isTerminalPhase(phase);
  if (!terminal && (!hasDeliveryDebt || phaseState.terminal_epoch)) return;

  try {
    const localStatePath = join(resolve(cwd), '.omx', 'state', 'team-state.json');
    const localTeamState = existsSync(localStatePath)
      ? JSON.parse(await readFile(localStatePath, 'utf-8')) as Record<string, unknown>
      : null;
    const teamState = localTeamState ?? await readModeState('team', cwd);
    if (!teamState) return;

    const stateTeamName = typeof teamState.team_name === 'string' ? teamState.team_name.trim() : '';
    if (stateTeamName && stateTeamName !== teamName) return;
    if (!terminal) {
      if (stateTeamName !== teamName || teamState.active !== false
        || teamState.current_phase !== 'complete' || teamState.terminal_epoch) return;
      const updates = { active: true, current_phase: phase, completed_at: undefined };
      if (localTeamState) {
        await writeFile(localStatePath, JSON.stringify({ ...localTeamState, ...updates }, null, 2), 'utf-8');
      } else {
        await updateModeState('team', updates, cwd);
      }
      return;
    }

    const alreadySynced = teamState.active === false
      && teamState.current_phase === phase
      && typeof teamState.completed_at === 'string'
      && teamState.completed_at.length > 0;
    if (alreadySynced) return;

    const updates: Record<string, unknown> = {
      active: false,
      current_phase: phase,
      team_name: teamName,
    };
    if (typeof teamState.completed_at !== 'string' || !teamState.completed_at) {
      updates.completed_at = new Date().toISOString();
    }

    if (localTeamState) {
      await writeFile(localStatePath, JSON.stringify({ ...localTeamState, ...updates }, null, 2), 'utf-8');
    } else {
      await updateModeState('team', updates, cwd);
    }
  } catch {
    // Best-effort compatibility sync only.
  }
}

function matchesTeamModeStateForShutdown(
  state: Record<string, unknown> | null,
  teamName: string,
): boolean {
  const stateTeamName = typeof state?.team_name === 'string' ? state.team_name.trim() : '';
  return !stateTeamName || stateTeamName === teamName;
}

async function syncExactTeamModeStateOnShutdown(
  teamName: string,
  cwd: string,
  sessionId?: string,
): Promise<void> {
  const path = getStatePath('team', cwd, sessionId);
  if (!existsSync(path)) return;

  try {
    const parsed = JSON.parse(await readFile(path, 'utf-8')) as Record<string, unknown>;
    if (!matchesTeamModeStateForShutdown(parsed, teamName)) return;

    const next = {
      ...parsed,
      active: false,
      current_phase: 'cancelled',
      completed_at:
        typeof parsed.completed_at === 'string' && parsed.completed_at.trim().length > 0
          ? parsed.completed_at
          : new Date().toISOString(),
      team_name: teamName,
    };
    await writeFile(path, JSON.stringify(next, null, 2));
  } catch {
    // Best-effort compatibility sync only.
  }
}

async function syncTeamModeStateOnShutdown(
  teamName: string,
  cwd: string,
  leaderSessionId?: string,
): Promise<void> {
  await syncExactTeamModeStateOnShutdown(teamName, cwd);
  const normalizedLeaderSessionId = typeof leaderSessionId === 'string' ? leaderSessionId.trim() : '';
  if (normalizedLeaderSessionId) {
    await syncExactTeamModeStateOnShutdown(teamName, cwd, normalizedLeaderSessionId);
  }
}

async function mutateShutdownConfig(
  config: TeamConfig,
  cwd: string,
  mutate: (current: TeamConfig) => void,
): Promise<TeamConfig> {
  return await withTeamTaskMembershipBarrier(config.name, cwd, async () => {
    const current = await readTeamConfig(config.name, cwd);
    if (!current) throw new Error(`shutdown_config_missing:${config.name}`);
    const baseGeneration = current.config_generation ?? 0;
    const teamRoot = join(current.team_state_root ?? resolveCanonicalTeamStateRoot(cwd), 'team', current.name);
    const [currentConfigBytes, currentManifestBytes] = await Promise.all([
      readFile(join(teamRoot, 'config.json'), 'utf8'),
      existsSync(join(teamRoot, 'manifest.v2.json')) ? readFile(join(teamRoot, 'manifest.v2.json'), 'utf8') : null,
    ]);
    mutate(current);
    const currentManifest = currentManifestBytes === null ? null : JSON.parse(currentManifestBytes) as Record<string, unknown>;
    await commitTeamMembershipTaskTransaction(current.name, cwd, {
      baseGeneration,
      tasks: [],
      config: { oldBytes: currentConfigBytes, newBytes: JSON.stringify(current, null, 2) },
      manifest: {
        oldBytes: currentManifestBytes,
        newBytes: currentManifest === null ? null : JSON.stringify({
          ...currentManifest,
          // The v2 manifest is what readTeamConfig returns, so worker pane/pid
          // changes made by a shutdown mutation must land there too.
          workers: current.workers,
          hud_pane_id: current.hud_pane_id,
          hud_pane_pid: current.hud_pane_pid,
          resize_hook_name: current.resize_hook_name,
          resize_hook_target: current.resize_hook_target,
          startup_cleanup_panes: current.startup_cleanup_panes,
        }, null, 2),
      },
    });
    const committed = await readTeamConfig(current.name, cwd);
    if (!committed) throw new Error(`shutdown_config_missing_after_commit:${current.name}`);
    return committed;
  });
}

export async function reconcileStartupCleanupPanes(
  config: TeamConfig,
  cwd: string,
): Promise<TeamConfig> {
  const cleanupPanes = config.startup_cleanup_panes ?? [];
  if (cleanupPanes.length === 0) return config;

  const teamPaneOwnerId = config.tmux_pane_owner_id?.trim() ?? '';
  if (!teamPaneOwnerId) throw new Error('startup_cleanup_pane_owner_unavailable:missing_team_owner_id');

  const resolvedPaneIds = new Set<string>();
  const expectedPanePids: Record<string, number> = {};
  for (const cleanupPane of cleanupPanes) {
    if (cleanupPane.pane_id === config.leader_pane_id || cleanupPane.pane_id === config.hud_pane_id) {
      throw new Error(`startup_cleanup_pane_target_invalid:${cleanupPane.pane_id}`);
    }
    const proof = readExactPaneProofSync(cleanupPane.pane_id);
    if (proof.status === 'gone') {
      resolvedPaneIds.add(cleanupPane.pane_id);
      continue;
    }
    if (proof.status === 'unavailable') {
      assertPaneTeardownProofsAvailable('startup_cleanup', [proof]);
      continue;
    }
    if (cleanupPane.pid === null) {
      throw new Error(`startup_cleanup_pane_pid_missing:${cleanupPane.pane_id}`);
    }
    if (proof.pid !== cleanupPane.pid) {
      throw new Error(`startup_cleanup_pane_identity_changed:${cleanupPane.pane_id}`);
    }
    const owner = readPaneTeamOwnerTagResult(cleanupPane.pane_id);
    if (owner.status === 'error') {
      throw new Error(`startup_cleanup_pane_owner_unavailable:${cleanupPane.pane_id}:${owner.error}`);
    }
    if (owner.status !== 'value' || owner.value !== teamPaneOwnerId) {
      throw new Error(`startup_cleanup_pane_owner_changed:${cleanupPane.pane_id}`);
    }
    expectedPanePids[cleanupPane.pane_id] = cleanupPane.pid;
  }

  const livePaneIds = Object.keys(expectedPanePids);
  if (livePaneIds.length > 0) {
    const teardown = await teardownWorkerPanes(livePaneIds, {
      leaderPaneId: config.leader_pane_id,
      hudPaneId: config.hud_pane_id,
      expectedPanePids,
      authorizePaneKill: (paneId, proof) => {
        if (expectedPanePids[paneId] !== proof.pid) return false;
        const owner = readPaneTeamOwnerTagResult(paneId);
        return owner.status === 'value' && owner.value === teamPaneOwnerId;
      },
    });
    assertPaneTeardownProofsAvailable('startup_cleanup', teardown.proofUnavailable);
    for (const paneId of teardown.killedPaneIds) resolvedPaneIds.add(paneId);
  }

  const nextConfig = await mutateShutdownConfig(config, cwd, (current) => {
    const unresolved = (current.startup_cleanup_panes ?? [])
      .filter((cleanupPane) => !resolvedPaneIds.has(cleanupPane.pane_id));
    current.startup_cleanup_panes = unresolved.length > 0 ? unresolved : undefined;
  });
  if ((nextConfig.startup_cleanup_panes?.length ?? 0) > 0) {
    throw new Error(`startup_cleanup_pane_teardown_failed:${nextConfig.startup_cleanup_panes!.map((pane) => pane.pane_id).join(',')}`);
  }
  return nextConfig;
}

async function assertTeamStartupIsNonDestructive(
  teamName: string,
  cwd: string,
  leaderSessionId: string,
): Promise<void> {
  const activeTeams = await findActiveTeams(cwd, leaderSessionId);
  if (activeTeams.length > 0) {
    throw new Error(`leader_session_conflict: active team exists (${activeTeams.join(', ')})`);
  }

  const [existingConfig, existingManifest, existingPhase] = await Promise.all([
    readTeamConfig(teamName, cwd),
    readTeamManifestV2(teamName, cwd),
    readTeamPhaseState(teamName, cwd),
  ]);

  if (!existingConfig && !existingManifest) return;

  const currentPhase = existingPhase?.current_phase;
  if (currentPhase && isTerminalPhase(currentPhase)) return;

  const tmuxSession = existingConfig?.tmux_session ?? existingManifest?.tmux_session ?? `omx-team-${teamName}`;
  const renderedPhase = currentPhase ?? 'team-exec';
  throw new Error(
    `team_name_conflict: active team state already exists for "${teamName}" (phase: ${renderedPhase}, tmux: ${tmuxSession}). `
    + `Use "omx team status ${teamName}", "omx team resume ${teamName}", or "omx team shutdown ${teamName}" instead of launching a duplicate team.`,
  );
}

/** Runtime handle returned by startTeam */
export interface TeamRuntime {
  teamName: string;
  sanitizedName: string;
  sessionName: string;
  config: TeamConfig;
  cwd: string;
}

interface ShutdownOptions {
  force?: boolean;
  confirmIssues?: boolean;
}

export interface TeamShutdownSummary {
  commitHygieneArtifacts: TeamCommitHygieneArtifactPaths | null;
  /** Whether shutdown acted on a canonical team config that existed when the operation began. */
  configExisted: boolean;
}
let terminalEpochStartedHookForTest: ((teamName: string, cwd: string, phase: TeamPhaseState) => Promise<void>) | null = null;

export function setTerminalEpochStartedHookForTest(
  hook: ((teamName: string, cwd: string, phase: TeamPhaseState) => Promise<void>) | null,
): void {
  terminalEpochStartedHookForTest = hook;
}

let mailboxDeliveryAfterPhase1HookForTest: ((teamName: string, cwd: string) => void | Promise<void>) | null = null;

export function setMailboxDeliveryAfterPhase1HookForTest(
  hook: ((teamName: string, cwd: string) => void | Promise<void>) | null,
): void {
  mailboxDeliveryAfterPhase1HookForTest = hook;
}

let mailboxDeliveryAfterEnqueueHookForTest: ((teamName: string, cwd: string) => void | Promise<void>) | null = null;

export function setMailboxDeliveryAfterEnqueueHookForTest(
  hook: ((teamName: string, cwd: string) => void | Promise<void>) | null,
): void {
  mailboxDeliveryAfterEnqueueHookForTest = hook;
}


export function applyCreatedInteractiveSessionToConfig(
  config: TeamConfig,
  createdSession: TeamSession,
  workerPaneIds: Array<string | undefined>,
): void {
  config.tmux_session = createdSession.name;
  config.tmux_session_id = createdSession.tmuxSessionId;
  config.tmux_session_created = createdSession.tmuxSessionCreated;
  config.leader_pane_id = createdSession.leaderPaneId;
  config.hud_pane_id = createdSession.hudPaneId;
  config.leader_pane_pid = typeof createdSession.leaderPanePid === 'number' && Number.isSafeInteger(createdSession.leaderPanePid) && createdSession.leaderPanePid > 0
    ? createdSession.leaderPanePid
    : null;
  config.hud_pane_pid = typeof createdSession.hudPanePid === 'number' && Number.isSafeInteger(createdSession.hudPanePid) && createdSession.hudPanePid > 0
    ? createdSession.hudPanePid
    : null;
  config.tmux_pane_owner_id = createdSession.teamPaneOwnerId;
  config.resize_hook_name = createdSession.resizeHookName;
  config.resize_hook_target = createdSession.resizeHookTarget;
  config.startup_cleanup_panes = createdSession.startupCleanupPanes
    ?.map(({ paneId, panePid }) => ({ pane_id: paneId, pid: panePid }))
    .filter(({ pane_id }) => /^%[0-9]+$/.test(pane_id));
  const paneIdsByIndex = createdSession.workerPaneIdsByIndex;
  const panePidsByIndex = createdSession.workerPanePidsByIndex;
  if (paneIdsByIndex) {
    for (let i = 0; i < paneIdsByIndex.length; i++) {
      const paneId = paneIdsByIndex[i];
      if (!paneId) continue;
      workerPaneIds[i] = paneId;
      if (config.workers[i]) {
        config.workers[i].pane_id = paneId;
        const panePid = panePidsByIndex?.[i];
        if (typeof panePid === 'number' && Number.isSafeInteger(panePid) && panePid > 0) config.workers[i].pid = panePid;

      }
    }
    return;
  }

  for (let i = 0; i < createdSession.workerPaneIds.length; i++) {
    const paneId = createdSession.workerPaneIds[i];
    workerPaneIds[i] = paneId;
    if (config.workers[i]) {
      config.workers[i].pane_id = paneId;
      const panePid = createdSession.workerPanePidsByIndex?.[i];
      if (typeof panePid === 'number' && Number.isSafeInteger(panePid) && panePid > 0) config.workers[i].pid = panePid;
    }
  }
}

function collectShutdownPaneIds(params: {
  config: TeamConfig;
  candidatePaneIds?: string[];
  includePersistedWorkerPaneIds?: boolean;
  restoredStandaloneHudPaneId?: string | null;
  leaderPaneId?: string | null;
  hudPaneId?: string | null;
}): string[] {
  const {
    config,
    candidatePaneIds = [],
    includePersistedWorkerPaneIds = true,
    restoredStandaloneHudPaneId = null,
    leaderPaneId = config.leader_pane_id,
    hudPaneId = config.hud_pane_id,
  } = params;
  const excludedPaneIds = new Set(
    [
      leaderPaneId,
      hudPaneId,
      restoredStandaloneHudPaneId,
    ].filter((paneId): paneId is string => typeof paneId === 'string' && paneId.trim().startsWith('%')),
  );

  const paneIds = new Set<string>();
  for (const paneId of [
    ...(includePersistedWorkerPaneIds ? config.workers.map((worker) => worker.pane_id) : []),
    ...candidatePaneIds,
  ]) {
    if (typeof paneId !== 'string') continue;
    const normalized = paneId.trim();
    if (!normalized.startsWith('%')) continue;
    if (excludedPaneIds.has(normalized)) continue;
    paneIds.add(normalized);
  }

  return [...paneIds];
}

function collectAuthorizedSharedSessionWorkerPaneIds(
  paneIds: readonly string[],
  teamPaneOwnerId: string,
  canonicalWorkerPaneIds: ReadonlySet<string>,
  initiallyTaggedWorkerPaneIds?: ReadonlySet<string>,
  authorizedTaggedWorkerPaneIds?: Set<string>,
): string[] {
  const expectedOwnerId = teamPaneOwnerId.trim();
  if (!expectedOwnerId && paneIds.length > 0) {
    throw new Error('shutdown_shared_session_worker_owner_unavailable:missing_team_owner_id');
  }

  const authorized = new Set<string>();
  for (const paneId of paneIds) {
    const owner = readPaneTeamOwnerTagResult(paneId);
    if (initiallyTaggedWorkerPaneIds?.has(paneId)
      && (owner.status !== 'value' || owner.value !== expectedOwnerId)) {
      throw new Error(`shutdown_shared_session_worker_owner_changed:${paneId}`);
    }
    if (owner.status === 'error') {
      // A read failure is authority ambiguity only for an explicit persisted
      // worker that topology independently identifies as a worker candidate.
      if (canonicalWorkerPaneIds.has(paneId)) {
        throw new Error(`shutdown_shared_session_worker_owner_unavailable:${paneId}:${owner.error}`);
      }
      continue;
    }
    if (owner.status === 'value') {
      if (owner.value === expectedOwnerId) {
        authorized.add(paneId);
        authorizedTaggedWorkerPaneIds?.add(paneId);
      } else if (canonicalWorkerPaneIds.has(paneId)) {
        throw new Error(`shutdown_shared_session_worker_owner_changed:${paneId}`);
      }
      continue;
    }
    if (canonicalWorkerPaneIds.has(paneId)) {
      throw new Error(`shutdown_shared_session_worker_owner_changed:${paneId}`);
    }
  }
  return [...authorized];
}


function isSharedSessionHudPaneReclaimable(params: {
  paneId: string;
  persistedHudPaneId: string | null;
  leaderOwnedHudPaneIds: string[];
  teamPaneOwnerId: string;
  onOwnerReadError?: (paneId: string, error: string) => void;
}): boolean {
  const { paneId, persistedHudPaneId, leaderOwnedHudPaneIds, teamPaneOwnerId, onOwnerReadError } = params;
  const expectedOwnerId = teamPaneOwnerId.trim();
  if (!expectedOwnerId) return false;
  const owner = readPaneTeamOwnerTagResult(paneId);
  if (owner.status === 'value') return owner.value === expectedOwnerId;
  if (paneId !== persistedHudPaneId) return false;
  if (owner.status === 'missing') return leaderOwnedHudPaneIds.includes(paneId);
  onOwnerReadError?.(paneId, owner.error);
  return false;
}

function isTrustedSharedSessionLeaderPaneForHudRestore(params: {
  paneId: string | null;
  teamPaneOwnerId: string;
  legacyInstanceId: string;
}): boolean {
  const { paneId, teamPaneOwnerId, legacyInstanceId } = params;
  if (!paneId) return false;
  const expectedOwnerId = teamPaneOwnerId.trim();
  if (expectedOwnerId) {
    const owner = readPaneTeamOwnerTagResult(paneId);
    if (owner.status === 'value') return owner.value === expectedOwnerId;
    if (owner.status === 'error') return false;
  }
  return paneHasOmxInstanceTag(paneId, legacyInstanceId);
}

export function shouldPrekillInteractiveShutdownProcessTrees(sessionName: string): boolean {
  // Shared-window tmux sessions can expose overlapping ancestry around the
  // invoking leader client. Rely on pane-targeted teardown there so shutdown
  // does not signal the leader while tearing down worker panes.
  if (sessionName.includes(':')) return false;

  // Detached session teardown still benefits from process-tree prekill,
  // including native Windows prompt-worker ancestry where pane-targeted
  // teardown alone is insufficient.
  return true;
}

function canonicalDetachedStateRoot(config: TeamConfig | null, cwd: string): string {
  return resolve(config?.team_state_root ?? resolveCanonicalTeamStateRoot(cwd));
}

function detachedSessionDestroyReceiptPath(teamName: string, cwd: string, config?: TeamConfig | null): string {
  return join(canonicalDetachedStateRoot(config ?? null, cwd), 'team', teamName, '.detached-session-destroy-receipt.json');
}

function detachedConfigIdentity(teamName: string, cwd: string, config: TeamConfig): string | null {
  const ownerId = typeof config.tmux_pane_owner_id === 'string' ? config.tmux_pane_owner_id.trim() : '';
  const paneId = typeof config.leader_pane_id === 'string' ? config.leader_pane_id.trim() : '';
  const panePid = config.leader_pane_pid;
  if (config.name !== teamName || !config.created_at || !config.tmux_session || !ownerId || !/^%[0-9]+$/.test(paneId)
    || typeof panePid !== 'number' || !Number.isSafeInteger(panePid) || panePid <= 0) return null;
  // Bind the durable bytes of both canonical files, not only authorization
  // fields. A worker/membership mutation invalidates a published receipt.
  try {
    const teamRoot = join(canonicalDetachedStateRoot(config, cwd), 'team', teamName);
    const configBytes = readFileSync(join(teamRoot, 'config.json'), 'utf8');
    const manifestBytes = readFileSync(join(teamRoot, 'manifest.v2.json'), 'utf8');
    const parsedConfig = JSON.parse(configBytes) as { config_generation?: unknown };
    const parsedManifest = JSON.parse(manifestBytes) as { config_generation?: unknown };
    if (!Number.isSafeInteger(parsedConfig.config_generation)
      || !Number.isSafeInteger(parsedManifest.config_generation)
      || parsedConfig.config_generation !== parsedManifest.config_generation) return null;
    return createHash('sha256').update(JSON.stringify({
      version: 2,
      team_name: teamName,
      state_root: canonicalDetachedStateRoot(config, cwd),
      config_bytes: configBytes,
      manifest_bytes: manifestBytes,
    })).digest('hex');
  } catch {
    return null;
  }

}


type DetachedSessionDestroyReceipt = {
  schema_version: 2;
  schema: 'omx.detached_session_destroy.v2';
  operation: 'detached_session_destroy';
  status: 'intent' | 'accepted';
  team_name: string;
  state_root: string;
  config_identity_version: 2;

  config_identity_digest: string;
  session_name: string;
  session_id: string;
  session_created: string;
  leader_pane_id: string;
  leader_pane_pid: number;
  owner_id: string;
};

/** Deterministic test seam for mutations after durable intent publication. */
let detachedSessionDestroyAfterJournalHook: (() => void | Promise<void>) | null = null;

export function setDetachedSessionDestroyAfterJournalHookForTest(
  hook: (() => void | Promise<void>) | null,
): void {
  detachedSessionDestroyAfterJournalHook = hook;
}

function isDetachedSessionDestroyReceipt(value: unknown): value is DetachedSessionDestroyReceipt {
  if (!value || typeof value !== 'object') return false;
  const receipt = value as Record<string, unknown>;
  return receipt.schema_version === 2 && receipt.schema === 'omx.detached_session_destroy.v2'
    && receipt.operation === 'detached_session_destroy' && (receipt.status === 'intent' || receipt.status === 'accepted')
    && typeof receipt.team_name === 'string' && receipt.team_name.length > 0
    && typeof receipt.state_root === 'string' && receipt.state_root.length > 0 && resolve(receipt.state_root) === receipt.state_root
    && receipt.config_identity_version === 2 && typeof receipt.config_identity_digest === 'string' && /^[a-f0-9]{64}$/.test(receipt.config_identity_digest)

    && typeof receipt.session_name === 'string' && receipt.session_name.length > 0 && !receipt.session_name.includes(':')
    && typeof receipt.session_id === 'string' && receipt.session_id.length > 0 && !/\s/.test(receipt.session_id)
    && typeof receipt.session_created === 'string' && /^[0-9]+$/.test(receipt.session_created)
    && typeof receipt.leader_pane_id === 'string' && /^%[0-9]+$/.test(receipt.leader_pane_id)
    && typeof receipt.leader_pane_pid === 'number' && Number.isSafeInteger(receipt.leader_pane_pid) && receipt.leader_pane_pid > 0
    && typeof receipt.owner_id === 'string' && receipt.owner_id.length > 0;
}

async function readDetachedSessionDestroyReceipt(teamName: string, cwd: string, config: TeamConfig | null): Promise<DetachedSessionDestroyReceipt | null> {
  const path = detachedSessionDestroyReceiptPath(teamName, cwd, config);
  if (!existsSync(path)) return null;
  try {
    const parsed = JSON.parse(await readFile(path, 'utf-8')) as unknown;
    if (!isDetachedSessionDestroyReceipt(parsed) || parsed.team_name !== teamName || parsed.state_root !== canonicalDetachedStateRoot(config, cwd)) throw new Error('invalid receipt');
    return parsed;
  } catch {
    throw new Error(`detached_session_destroy_receipt_malformed:${config?.tmux_session || 'missing_session'}`);
  }
}

async function writeDetachedSessionDestroyReceipt(teamName: string, cwd: string, config: TeamConfig | null, receipt: DetachedSessionDestroyReceipt): Promise<void> {
  await writeAtomic(detachedSessionDestroyReceiptPath(teamName, cwd, config), `${JSON.stringify(receipt, null, 2)}\n`);
}

function validateDetachedReceiptConfig(teamName: string, cwd: string, config: TeamConfig, receipt: DetachedSessionDestroyReceipt): void {
  if (receipt.team_name !== teamName || receipt.state_root !== canonicalDetachedStateRoot(config, cwd)
    || receipt.config_identity_version !== 2 || detachedConfigIdentity(teamName, cwd, config) !== receipt.config_identity_digest

    || config.tmux_session !== receipt.session_name || config.tmux_session_id !== receipt.session_id
    || config.tmux_session_created !== receipt.session_created || config.leader_pane_id !== receipt.leader_pane_id
    || config.leader_pane_pid !== receipt.leader_pane_pid || config.tmux_pane_owner_id !== receipt.owner_id) {
    throw new Error(`detached_session_destroy_receipt_config_mismatch:${receipt.session_name}`);
  }
}

function assertDetachedSessionDestroyAuthority(receipt: DetachedSessionDestroyReceipt): void {
  const expected = { sessionId: receipt.session_id, sessionCreated: receipt.session_created };
  const query = queryDetachedTeamSession(receipt.session_name, expected);
  if (query.status !== 'exact'
    || !queryDetachedSessionLeaderBinding(receipt.leader_pane_id, receipt.leader_pane_pid, receipt.session_name, expected)) {
    throw new Error(`detached_session_destroy_authorization_unavailable:${receipt.session_name}`);
  }
  const proof = readExactPaneProofSync(receipt.leader_pane_id);
  if (proof.status !== 'live' || proof.pid !== receipt.leader_pane_pid) throw new Error(`detached_session_destroy_authorization_unavailable:${receipt.session_name}`);
  const owner = readPaneTeamOwnerTagResult(proof.paneId);
  if (owner.status !== 'value' || owner.value !== receipt.owner_id) throw new Error(`detached_session_destroy_authorization_unavailable:${receipt.session_name}`);
}

function requestDetachedSessionDestroyAtFinalSink(receipt: DetachedSessionDestroyReceipt): boolean {
  return requestDetachedTeamSessionDestroy(receipt.session_name, {
    sessionId: receipt.session_id,
    sessionCreated: receipt.session_created,
    leaderPaneId: receipt.leader_pane_id,
    leaderPanePid: receipt.leader_pane_pid,
    ownerId: receipt.owner_id,
  });
}


async function withDetachedSessionDestroyLock<T>(teamName: string, cwd: string, fn: () => Promise<T>): Promise<T> {
  return await withTeamTaskMembershipBarrier(teamName, cwd, fn);
}

async function convergeDetachedSessionDestroyReceiptUnlocked(teamName: string, cwd: string, config: TeamConfig | null, receipt: DetachedSessionDestroyReceipt): Promise<boolean> {
  const query = queryDetachedTeamSession(receipt.session_name, { sessionId: receipt.session_id, sessionCreated: receipt.session_created });
  if (query.status === 'unavailable' || query.status === 'replacement') throw new Error(`detached_session_destroy_unresolved:${receipt.session_name}`);
  if (query.status === 'absent') {
    if (config) {
      validateDetachedReceiptConfig(teamName, cwd, config, receipt);
      // Keep the receipt-bound config unchanged until terminal state cleanup.
    } else if (receipt.status !== 'accepted') {
      throw new Error(`detached_session_destroy_authorization_unavailable:${receipt.session_name}`);
    }
    return true;
  }
  if (!config) throw new Error(`detached_session_destroy_authorization_unavailable:${receipt.session_name}`);
  validateDetachedReceiptConfig(teamName, cwd, config, receipt);
  assertDetachedSessionDestroyAuthority(receipt);
  if (!requestDetachedSessionDestroyAtFinalSink(receipt)) {
    throw new Error(`detached_session_destroy_unresolved:${receipt.session_name}`);
  }

  await writeDetachedSessionDestroyReceipt(teamName, cwd, config, { ...receipt, status: 'accepted' });
  return await convergeDetachedSessionDestroyReceiptUnlocked(teamName, cwd, config, { ...receipt, status: 'accepted' });
}

async function reconcileDetachedSessionDestroyReceipt(teamName: string, cwd: string, config: TeamConfig | null): Promise<boolean> {
  return await withDetachedSessionDestroyLock(teamName, cwd, async () => {
    const canonical = await readTeamConfig(teamName, cwd);
    const receipt = await readDetachedSessionDestroyReceipt(teamName, cwd, canonical ?? config);
    if (!receipt) return false;
    if (!canonical) {
      // Name/file presence is not authority. Accepted absence requires a
      // successfully parsed current canonical generation.
      throw new Error(`detached_session_destroy_authorization_unavailable:${receipt.session_name}`);
    }

    return await convergeDetachedSessionDestroyReceiptUnlocked(teamName, cwd, canonical, receipt);
  });
}

async function destroyConfiguredDetachedTeamSession(teamName: string, cwd: string, config: TeamConfig): Promise<void> {
  if (!config.tmux_session) return;
  if (config.worker_launch_mode === 'herdr') {
    // Herdr teams have no tmux session authority to converge; the workspace
    // itself is the session.
    const firstHerdrPane = config.workers
      .map((worker) => worker.pane_id)
      .find((paneId): paneId is string => typeof paneId === 'string' && paneId !== '');
    if (firstHerdrPane) {
      await destroyHerdrTeam(herdrWorkspaceIdFromPaneId(firstHerdrPane));
    }
    return;
  }
  await withDetachedSessionDestroyLock(teamName, cwd, async () => {
    const canonical = await readTeamConfig(teamName, cwd);
    if (!canonical) throw new Error(`detached_session_destroy_authorization_unavailable:${config.tmux_session}`);
    const existing = await readDetachedSessionDestroyReceipt(teamName, cwd, canonical);
    if (existing) {
      await convergeDetachedSessionDestroyReceiptUnlocked(teamName, cwd, canonical, existing);
      return;
    }
    const sessionName = canonical.tmux_session;
    const sessionId = typeof canonical.tmux_session_id === 'string' ? canonical.tmux_session_id : '';
    const sessionCreated = typeof canonical.tmux_session_created === 'string' ? canonical.tmux_session_created : '';
    const digest = detachedConfigIdentity(teamName, cwd, canonical);
    const ownerId = typeof canonical.tmux_pane_owner_id === 'string' ? canonical.tmux_pane_owner_id.trim() : '';
    const leaderPaneId = typeof canonical.leader_pane_id === 'string' ? canonical.leader_pane_id.trim() : '';
    const leaderPanePid = canonical.leader_pane_pid;
    if (!digest || !sessionName || !/^\$[0-9]+$/.test(sessionId) || !/^[0-9]+$/.test(sessionCreated) || !ownerId || !/^%[0-9]+$/.test(leaderPaneId)
      || typeof leaderPanePid !== 'number' || !Number.isSafeInteger(leaderPanePid) || leaderPanePid <= 0) {
      throw new Error(`detached_session_destroy_authorization_unavailable:${sessionName || 'missing_session'}`);
    }
    const receipt: DetachedSessionDestroyReceipt = {
      schema_version: 2, schema: 'omx.detached_session_destroy.v2', operation: 'detached_session_destroy', status: 'intent',
      team_name: teamName, state_root: canonicalDetachedStateRoot(canonical, cwd), config_identity_version: 2, config_identity_digest: digest,
      session_name: sessionName, session_id: sessionId, session_created: sessionCreated,
      leader_pane_id: leaderPaneId, leader_pane_pid: leaderPanePid, owner_id: ownerId,
    };
    assertDetachedSessionDestroyAuthority(receipt);
    await writeDetachedSessionDestroyReceipt(teamName, cwd, canonical, receipt);
    const afterJournalHook = detachedSessionDestroyAfterJournalHook;
    detachedSessionDestroyAfterJournalHook = null;
    await afterJournalHook?.();
    const current = await readTeamConfig(teamName, cwd);
    if (!current) throw new Error(`detached_session_destroy_authorization_unavailable:${sessionName}`);
    validateDetachedReceiptConfig(teamName, cwd, current, receipt);
    assertDetachedSessionDestroyAuthority(receipt);
    if (!requestDetachedSessionDestroyAtFinalSink(receipt)) {
      throw new Error(`detached_session_destroy_unresolved:${sessionName}`);
    }
    await writeDetachedSessionDestroyReceipt(teamName, cwd, current, { ...receipt, status: 'accepted' });
    await convergeDetachedSessionDestroyReceiptUnlocked(teamName, cwd, current, { ...receipt, status: 'accepted' });
  });
}

interface UnavailablePaneProof {
  paneId: string;
  reason: Extract<ExactPaneProof, { status: 'unavailable' }>['reason'];
  detail?: string;
}

function assertPaneTeardownProofsAvailable(
  operation: string,
  unavailableProofs: readonly UnavailablePaneProof[],
): void {
  if (unavailableProofs.length === 0) return;
  const detail = unavailableProofs
    .map((proof) => `${proof.paneId}:${proof.reason}${proof.detail ? `:${proof.detail}` : ''}`)
    .join(',');
  throw new Error(`${operation}_pane_proof_unavailable:${detail}`);
}

export function rethrowStartupRollbackProofDebt(
  operation: string,
  error: Error,
  unavailableProofs: readonly UnavailablePaneProof[],
): void {
  try {
    assertPaneTeardownProofsAvailable(operation, unavailableProofs);
  } catch (proofError) {
    const proofMessage = proofError instanceof Error ? proofError.message : String(proofError);
    throw new Error(`${proofMessage} (during ${operation} of: ${error.message})`, { cause: error });
  }
}

export async function cleanupTeamWorkerLaunchOrphanedMcpProcesses(
  dependencies: {
    cleanup?: () => Promise<CleanupResult>;
    writeWarning?: (message: string) => void;
  } = {},
): Promise<void> {
  const cleanup = dependencies.cleanup ?? (() =>
    cleanupOmxMcpProcesses([], {
      selectCandidates: findLaunchSafeCleanupCandidates,
      writeLine: () => {},
    }));
  const writeWarning = dependencies.writeWarning ?? ((message: string) => process.stderr.write(`${message}\n`));

  try {
    const result = await cleanup();
    if (result.failedPids.length > 0) {
      writeWarning(
        `[team/runtime] Failed to reap ${result.failedPids.length} orphaned OMX MCP process(es); continuing worker launch.`,
      );
    }
  } catch (err) {
    writeWarning(`[team/runtime] pre-launch MCP cleanup failed: ${err}; continuing worker launch.`);
  }
}

async function logRuntimeDispatchOutcome(params: {
  cwd: string;
  teamName: string;
  workerName: string;
  requestId?: string;
  messageId?: string;
  intent?: TeamDispatchRequest['intent'];
  outcome: DispatchOutcome;
  source?: string;
}): Promise<void> {
  const { cwd, teamName, workerName, requestId, messageId, intent, outcome, source = 'team.runtime' } = params;
  await appendTeamDeliveryLogForCwd(cwd, {
    event: 'dispatch_result',
    source,
    team: teamName,
    request_id: requestId,
    message_id: messageId,
    to_worker: workerName,
    intent,
    transport: outcome.transport,
    result: outcome.ok ? 'confirmed' : 'failed',
    reason: outcome.reason,
  });
}

async function logStartupTiming(params: {
  cwd: string;
  teamName: string;
  workerName: string;
  event: string;
  paneId?: string;
  elapsedMs?: number;
  reason?: string;
  requestId?: string;
  transport?: DispatchOutcome['transport'];
}): Promise<void> {
  const { cwd, teamName, workerName, event, paneId, elapsedMs, reason, requestId, transport } = params;
  await appendTeamDeliveryLogForCwd(cwd, {
    event: 'startup_timing',
    source: 'team.runtime',
    team: teamName,
    to_worker: workerName,
    startup_event: event,
    pane_id: paneId,
    elapsed_ms: typeof elapsedMs === 'number' ? Math.round(elapsedMs) : undefined,
    reason,
    request_id: requestId,
    transport,
  });
}

function collectProvisionedShutdownWorktrees(config: TeamConfig): EnsureWorktreeResult[] {
  const seenWorktreePaths = new Set<string>();
  const worktrees: EnsureWorktreeResult[] = [];

  for (const worker of config.workers) {
    if (worker.worktree_created !== true) continue;
    if (worker.worktree_detached !== true) continue;
    if (!worker.worktree_repo_root || !worker.worktree_path) continue;
    if (!existsSync(worker.worktree_path)) continue;

    const worktreePath = resolve(worker.worktree_path);
    if (seenWorktreePaths.has(worktreePath)) continue;
    seenWorktreePaths.add(worktreePath);

    worktrees.push({
      enabled: true,
      repoRoot: worker.worktree_repo_root,
      worktreePath,
      detached: true,
      branchName: null,
      created: true,
      reused: false,
      createdBranch: false,
    });
  }

  return worktrees;
}

interface CommandResult {
  ok: boolean;
  stdout: string;
  stderr: string;
  exitCode: number | null;
}

interface WorkerShutdownMergeReport {
  workerName: string;
  worktreePath: string;
  reportPath: string;
  sourceRef: string | null;
  syntheticCommit: string | null;
  diffText: string;
  summaryText: string | null;
  mergeOutcome: 'merged' | 'conflict' | 'noop' | 'skipped';
  mergeDetail: string;
  leaderHeadBefore: string | null;
  leaderHeadAfter: string | null;
}

function runCommand(command: string, args: string[], cwd: string): CommandResult {
  const result = spawnSync(command, args, {
    cwd,
    encoding: 'utf-8',
      windowsHide: true,
    });
  return {
    ok: result.status === 0,
    stdout: (result.stdout || '').trim(),
    stderr: (result.stderr || '').trim(),
    exitCode: result.status,
  };
}

function runGitCommand(repoRoot: string, args: string[], cwd: string = repoRoot): CommandResult {
  return runCommand('git', args, cwd);
}

function getWorktreeDiffText(worktreePath: string): string {
  const staged = runGitCommand(worktreePath, ['diff', '--cached', '--stat', '--patch'], worktreePath);
  if (staged.ok && staged.stdout) return staged.stdout;

  const unstaged = runGitCommand(worktreePath, ['diff', '--stat', '--patch'], worktreePath);
  if (unstaged.ok && unstaged.stdout) return unstaged.stdout;

  const againstHead = runGitCommand(worktreePath, ['diff', 'HEAD', '--stat', '--patch'], worktreePath);
  if (againstHead.ok && againstHead.stdout) return againstHead.stdout;

  return '';
}

function summarizeWorktreeDiffWithSparkShell(worktreePath: string): string | null {
  const shellCommand = `git diff --cached --stat --patch || git diff --stat --patch || git diff HEAD --stat --patch`;
  const result = runCommand('omx', ['sparkshell', 'sh', '-lc', shellCommand], worktreePath);
  if (!result.ok || !result.stdout) return null;
  return result.stdout;
}

function resolveWorkerHead(worktreePath: string): string | null {
  const head = runGitCommand(worktreePath, ['rev-parse', 'HEAD'], worktreePath);
  return head.ok && head.stdout ? head.stdout : null;
}

function resolveLeaderHead(repoRoot: string, leaderCwd: string): string | null {
  const head = runGitCommand(repoRoot, ['rev-parse', 'HEAD'], leaderCwd);
  return head.ok && head.stdout ? head.stdout : null;
}

function listCommitRange(repoRoot: string, baseRef: string, headRef: string, cwd: string): string[] {
  if (!baseRef || !headRef || baseRef === headRef) return [];
  const range = runGitCommand(repoRoot, ['rev-list', '--reverse', `${baseRef}..${headRef}`], cwd);
  if (!range.ok || !range.stdout) return [];
  return range.stdout.split('\n').map((line) => line.trim()).filter(Boolean);
}

function listConflictFiles(repoRoot: string, cwd: string): string[] {
  const result = runGitCommand(repoRoot, ['diff', '--name-only', '--diff-filter=U'], cwd);
  if (!result.ok || !result.stdout) return [];
  return result.stdout.split('\n').map((line) => line.trim()).filter(Boolean);
}

async function appendIntegrationEvent(
  teamName: string,
  type: 'worker_cherry_pick_detected' | 'worker_cherry_pick_applied' | 'worker_cherry_pick_conflict' | 'worker_rebase_applied' | 'worker_rebase_conflict' | 'worker_auto_commit' | 'worker_merge_applied' | 'worker_merge_conflict' | 'worker_integration_failed' | 'worker_cross_rebase_applied' | 'worker_cross_rebase_conflict' | 'worker_cross_rebase_skipped',
  worker: WorkerInfo,
  metadata: Record<string, unknown>,
  cwd: string,
): Promise<void> {
  await appendTeamEvent(teamName, {
    type,
    worker: worker.name,
    task_id: worker.assigned_tasks[0],
    reason: typeof metadata.summary === 'string' ? metadata.summary : undefined,
    metadata,
  }, cwd);
}

async function sendIntegrationMessageToLeader(
  teamName: string,
  worker: WorkerInfo,
  body: string,
  cwd: string,
): Promise<void> {
  await sendWorkerMessage(teamName, worker.name, 'leader-fixed', body, cwd).catch(() => {});
}

function leaderHeadAdvanced(before: string, after: string | null): after is string {
  return typeof after === 'string' && after.length > 0 && after !== before;
}

async function recordIntegrationFailure(
  teamName: string,
  worker: WorkerInfo,
  state: TeamWorkerIntegrationState,
  details: {
    operation: 'merge' | 'cherry-pick';
    sourceCommit: string;
    leaderHeadBefore: string;
    leaderHeadAfter: string | null;
    worktreePath: string;
  },
  cwd: string,
): Promise<void> {
  const leaderHeadAfter = details.leaderHeadAfter ?? details.leaderHeadBefore;
  const sourceShort = details.sourceCommit.slice(0, 12);
  const leaderShort = details.leaderHeadBefore.slice(0, 12);
  state.last_leader_head = leaderHeadAfter;
  state.status = 'integration_failed';
  state.conflict_commit = details.sourceCommit;
  state.conflict_files = undefined;
  state.updated_at = new Date().toISOString();
  await appendIntegrationEvent(teamName, 'worker_integration_failed', worker, {
    worker_name: worker.name,
    operation: details.operation,
    source_commit: details.sourceCommit,
    leader_head_before: details.leaderHeadBefore,
    leader_head_after: leaderHeadAfter,
    worktree_path: details.worktreePath,
    summary: `${details.operation} for ${worker.name} reported success but leader HEAD did not advance`,
  }, cwd);
  appendIntegrationReport(teamName, {
    workerName: worker.name,
    operation: details.operation,
    files: [],
    detail: `${details.operation} reported success for ${sourceShort}, but leader HEAD did not advance from ${leaderShort}; not marking worker as integrated.`,
  }, cwd);
  await sendIntegrationMessageToLeader(
    teamName,
    worker,
    `INTEGRATION FAILED: ${details.operation} for ${worker.name} reported success, but leader HEAD stayed at ${leaderShort}. Not emitting INTEGRATED; retry or inspect leader branch state before continuing.`,
    cwd,
  );
}

async function emitCanonicalWorkerEvent(
  cwd: string,
  eventName: 'worker.assigned' | 'worker.stalled' | 'worker.recovered',
  context: Record<string, unknown>,
): Promise<void> {
  try {
    const { buildNativeHookEvent } = await import('../hooks/extensibility/events.js');
    const { dispatchHookEvent } = await import('../hooks/extensibility/dispatcher.js');
    const event = buildNativeHookEvent(eventName, {
      normalized_event: eventName,
      scope: 'team-runtime',
      ...context,
    });
    await dispatchHookEvent(event, { cwd });
  } catch {
    // best effort only
  }
}

function appendIntegrationReport(
  teamName: string,
  entry: {
    workerName: string;
    operation: 'merge' | 'cherry-pick' | 'rebase';
    files: string[];
    detail: string;
  },
  cwd: string,
): void {
  const teamStateRoot = resolveCanonicalTeamStateRoot(cwd);
  const reportPath = join(teamStateRoot, 'team', teamName, 'integration-report.md');
  const dir = dirname(reportPath);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });

  const timestamp = new Date().toISOString();
  const line = `- [${timestamp}] ${entry.workerName}: ${entry.operation} on files: ${entry.files.join(', ') || 'unknown'}. ${entry.detail}\n`;

  appendFileSync(reportPath, existsSync(reportPath) ? line : `# Integration Report\n\n${line}`);
}

function leaderContainsCommit(repoRoot: string, cwd: string, commit: string): boolean {
  return runGitCommand(repoRoot, ['merge-base', '--is-ancestor', commit, 'HEAD'], cwd).ok;
}

function gitOperationError(repoRoot: string, cwd: string): Error | null {
  const gitDir = runGitCommand(repoRoot, ['rev-parse', '--absolute-git-dir'], cwd);
  if (!gitDir.ok || !gitDir.stdout) return new Error(`git_operation_state_unavailable:${cwd}`);
  for (const marker of ['rebase-merge', 'rebase-apply', 'MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'sequencer', 'BISECT_START']) {
    if (existsSync(join(gitDir.stdout, marker))) return new Error(`git_operation_in_progress:${cwd}:${marker}. Finish or abort it manually before retrying.`);
  }
  return null;
}

function assertNoActiveGitOperation(repoRoot: string, cwd: string): void {
  const error = gitOperationError(repoRoot, cwd);
  if (error) throw error;
}

function assertShutdownGitOperationsIdle(config: TeamConfig, cwd: string): void {
  if (config.workers.some((worker) => worker.worktree_repo_root && worker.worktree_path) && isGitRepository(cwd)) {
    assertNoActiveGitOperation(cwd, cwd);
  }
  for (const worker of config.workers) {
    if (!worker.worktree_repo_root || !worker.worktree_path || !existsSync(worker.worktree_path)) continue;
    assertNoActiveGitOperation(worker.worktree_repo_root, worker.worktree_path);
  }
}

function abortOwnedIntegration(repoRoot: string, cwd: string, operation: 'merge' | 'cherry-pick', sourceCommit: string): void {
  const marker = operation === 'merge' ? 'MERGE_HEAD' : 'CHERRY_PICK_HEAD';
  const head = runGitCommand(repoRoot, ['rev-parse', '--verify', '--quiet', marker], cwd);
  if (head.ok && head.stdout === sourceCommit) runGitCommand(repoRoot, [operation, '--abort'], cwd);
}

async function readVerifiedWorkerHandoff(teamName: string, worker: WorkerInfo, cwd: string): Promise<string | null> {
  const status = await readWorkerStatus(teamName, worker.name, cwd);
  if (status.state !== 'idle' && status.state !== 'done') return null;
  const tasks = await listTasks(teamName, cwd);
  const taskIds = new Set([
    ...worker.assigned_tasks,
    ...(status.current_task_id ? [status.current_task_id] : []),
    ...tasks.filter((task) => task.owner === worker.name || task.claim?.owner === worker.name).map((task) => task.id),
  ]);
  // Historical research is exempt, but cannot authorize publication on its own.
  const associatedTasks = [...taskIds].map((id) => tasks.find((task) => task.id === id));
  if (!associatedTasks.length || !associatedTasks.every((task) => task?.owner === worker.name
    && task.status === 'completed' && !task.claim)) return null;
  const workerHead = resolveWorkerHead(resolve(worker.worktree_path!));
  return associatedTasks.some((task) => task?.requires_code_change === true
    && task.verified_head === workerHead && hasStructuredVerificationEvidence(task.result)) ? workerHead : null;
}

interface WorkerIntegrationParams {
  teamName: string;
  config: TeamConfig;
  previous: TeamMonitorSnapshotState | null;
  cwd: string;
}

function workerIntegrationProgress(state: TeamWorkerIntegrationState | undefined): TeamWorkerIntegrationState | undefined {
  return state && { ...state, last_leader_head: undefined, rebase_error: undefined, updated_at: undefined };
}

function isWorkerOperationObservation(
  state: TeamWorkerIntegrationState | undefined,
  before: TeamWorkerIntegrationState | undefined,
): boolean {
  if (state?.status !== 'rebase_conflict' || state.pending_rebase_leader_head) return false;
  const observed = workerIntegrationProgress(state);
  const starting = workerIntegrationProgress(before);
  return (Object.keys(state) as Array<keyof TeamWorkerIntegrationState>).every((field) =>
    field === 'status' || isDeepStrictEqual(observed?.[field], starting?.[field]),
  );
}

function mergeWorkerIntegrationStates(
  previous: TeamMonitorSnapshotState | null,
  next: Record<string, TeamWorkerIntegrationState>,
  latest: TeamMonitorSnapshotState | null,
): Record<string, TeamWorkerIntegrationState> {
  const merged = { ...latest?.integrationByWorker };
  for (const [worker, state] of Object.entries(next)) {
    const before = previous?.integrationByWorker?.[worker];
    const current = merged[worker];
    const startingProgress = workerIntegrationProgress(before);
    const progressChanged = !isDeepStrictEqual(workerIntegrationProgress(state), startingProgress);
    // A diagnostic-only write also requires its starting message to be current.
    const diagnosticChanged = state.rebase_error !== before?.rebase_error && current?.rebase_error === before?.rebase_error;
    if (!progressChanged && !diagnosticChanged) continue;

    // The live Git check handles an operation observation while progress stays mergeable.
    if (isDeepStrictEqual(workerIntegrationProgress(current), startingProgress)
      || (progressChanged && isWorkerOperationObservation(current, before) && !isWorkerOperationObservation(state, before))) {
      merged[worker] = state;
    }
  }
  return merged;
}

function hasWorkerIntegrationBlocker(state: TeamWorkerIntegrationState | undefined): boolean {
  return state?.status === 'cherry_pick_conflict'
    || state?.status === 'integration_failed'
    || state?.status === 'rebase_conflict'
    || Boolean(state?.pending_rebase_leader_head);
}

function canSaveConfirmedDelivery(
  before: TeamWorkerIntegrationState | undefined,
  stored: TeamWorkerIntegrationState,
  sourceCommit: string,
  leaderCommit: string,
  cwd: string,
): boolean {
  const storedSource = stored.last_integrated_head;
  const storedDelivery = stored.delivery_leader_commit;
  const priorDelivery = before?.delivery_leader_commit;
  if (storedSource === before?.last_integrated_head && storedDelivery === priorDelivery) return true;

  if (storedSource === undefined && storedDelivery === undefined) {
    // A cleared pair can be replaced after Git confirms the starting delivery is unreachable.
    return Boolean(priorDelivery
      && runGitCommand(cwd, ['merge-base', '--is-ancestor', priorDelivery, 'HEAD']).exitCode === 1);
  }

  // A confirmed descendant can advance a prefix on both sides of the receipt.
  return Boolean(storedSource && storedDelivery && storedSource !== sourceCommit
    && runGitCommand(cwd, ['merge-base', '--is-ancestor', storedSource, sourceCommit]).ok
    && runGitCommand(cwd, ['merge-base', '--is-ancestor', storedDelivery, leaderCommit]).ok);
}

async function integrateWorkerCommitsIntoLeader(params: WorkerIntegrationParams): Promise<Record<string, TeamWorkerIntegrationState>> {
  const { teamName, config, previous, cwd } = params;
  const next = structuredClone(previous?.integrationByWorker ?? {});
  const entries: TeamOperationalCommitEntry[] = [];
  let finished = false;
  try {
    try {
      const result = await applyWorkerIntegrations(params, next, entries);
      finished = true;
      return result;
    } finally {
      if (entries.length > 0) await appendTeamCommitHygieneEntries(teamName, entries, resolveTeamCommitHygieneArtifactCwd(config, cwd));
    }
  } finally {
    // Commit receipts must survive failures in the rest of monitorTeam; idle polls need no extra write.
    if (!finished || entries.length > 0) {
      await withTeamTaskMembershipBarrier(teamName, cwd, async () => {
        const current = await readTeamConfig(teamName, cwd);
        if (!current || current.created_at !== config.created_at || current.team_instance_id !== config.team_instance_id) return;
        const latest = await readMonitorSnapshot(teamName, cwd, { forUpdate: true });
        const snapshot = latest ?? previous ?? {
          taskStatusById: {}, workerAliveByName: {}, workerStateByName: {}, workerTurnCountByName: {},
          workerTaskIdByName: {}, mailboxNotifiedByMessageId: {},
        };
        const integrationByWorker = mergeWorkerIntegrationStates(previous, next, latest);
        const appliedDeliveries = entries.filter((entry) => entry.status === 'applied'
          && (entry.operation === 'integration_cherry_pick' || entry.operation === 'integration_merge'));
        for (const worker of new Set(appliedDeliveries.map((entry) => entry.worker_name))) {
          const before = previous?.integrationByWorker?.[worker];
          const stored = latest?.integrationByWorker?.[worker];
          const delivered = next[worker];
          const sourceCommit = delivered.last_integrated_head;
          const leaderCommit = delivered.delivery_leader_commit;
          const workerDeliveries = appliedDeliveries.filter((entry) => entry.worker_name === worker);
          if (!stored || !sourceCommit || !leaderCommit
            || !workerDeliveries.some((entry) => entry.source_commit === sourceCommit && entry.operational_commit === leaderCommit)
            || !canSaveConfirmedDelivery(before, stored, sourceCommit, leaderCommit, cwd)
            || !leaderContainsCommit(cwd, cwd, leaderCommit)) continue;

          const observedHead = stored.last_seen_head;
          // A retry can conflict on an already delivered prefix after the worker advances.
          const redundantConflict = stored.status === 'cherry_pick_conflict' && observedHead
            && workerDeliveries.some((entry) => entry.source_commit === stored.conflict_commit
              && entry.operational_commit && leaderContainsCommit(cwd, cwd, entry.operational_commit))
            && runGitCommand(cwd, ['merge-base', '--is-ancestor', sourceCommit, observedHead]).ok;
          // Persist Git evidence independently of unresolved concurrent blockers.
          const merged = integrationByWorker[worker];
          const details = hasWorkerIntegrationBlocker(merged) && !redundantConflict ? merged : delivered;
          integrationByWorker[worker] = {
            ...details,
            last_integrated_head: sourceCommit,
            delivery_leader_commit: leaderCommit,
            last_seen_head: redundantConflict ? observedHead : details.last_seen_head,
          };
        }
        await writeMonitorSnapshot(teamName, { ...snapshot, integrationByWorker }, cwd);
      });
    }
  }
}

async function applyWorkerIntegrations(
  params: WorkerIntegrationParams,
  next: Record<string, TeamWorkerIntegrationState>,
  commitHygieneEntries: TeamOperationalCommitEntry[],
): Promise<Record<string, TeamWorkerIntegrationState>> {
  const { teamName, config, cwd } = params;
  const leaderHeadAtCycleStart = resolveLeaderHead(resolve(config.workers[0]?.worktree_repo_root ?? cwd), cwd);
  const integratedWorkerNames = new Set<string>();

  // ── Phase B: Integrate worker commits to leader (hybrid strategy) ──
  for (const worker of config.workers) {
    if (!worker.worktree_repo_root || !worker.worktree_path || !existsSync(worker.worktree_path)) continue;
    const repoRoot = resolve(worker.worktree_repo_root);
    const worktreePath = resolve(worker.worktree_path);
    const previousState = next[worker.name] ?? {};
    const blocker = gitOperationError(repoRoot, worktreePath);
    if (blocker) {
      next[worker.name] = {
        ...previousState, status: 'rebase_conflict',
        rebase_error: blocker.message,
      };
      continue;
    }
    if (previousState.pending_rebase_leader_head) {
      if (previousState.delivery_leader_commit && leaderContainsCommit(repoRoot, cwd, previousState.delivery_leader_commit)) continue;
      const workerStatus = await readWorkerStatus(teamName, worker.name, cwd);
      if (workerStatus.state !== 'idle' && workerStatus.state !== 'done') continue;
      const status = runGitCommand(repoRoot, ['status', '--porcelain', '--untracked-files=all', '--ignore-submodules=none'], worktreePath);
      if (!status.ok || status.stdout.trim()
        || !previousState.last_integrated_head || resolveWorkerHead(worktreePath) !== previousState.last_integrated_head) continue;
      // Redeliver only the clean original source after its recorded delivery disappeared.
      next[worker.name] = {
        ...previousState, last_integrated_head: undefined, delivery_leader_commit: undefined,
        pending_rebase_leader_head: undefined, rebase_error: undefined,
        conflict_commit: undefined, conflict_files: undefined, status: 'idle',
      };
    }
    const verifiedHead = await readVerifiedWorkerHandoff(teamName, worker, cwd);
    if (!verifiedHead) continue;
    const clean = runGitCommand(resolve(worker.worktree_repo_root), ['status', '--porcelain', '--untracked-files=all', '--ignore-submodules=none'], resolve(worker.worktree_path));
    if (!clean.ok || clean.stdout.trim()) continue;
    const leaderHead = resolveLeaderHead(repoRoot, cwd);
    const workerHead = resolveWorkerHead(worktreePath);
    const state: TeamWorkerIntegrationState = { ...next[worker.name], last_leader_head: leaderHead ?? previousState.last_leader_head };
    next[worker.name] = state;
    if (!workerHead || workerHead !== verifiedHead || !leaderHead) {
      next[worker.name] = state;
      continue;
    }

    // A source baseline is reusable only while its actual leader delivery survives.
    if (!state.delivery_leader_commit || !leaderContainsCommit(repoRoot, cwd, state.delivery_leader_commit)) {
      state.last_integrated_head = undefined;
      state.delivery_leader_commit = undefined;
    }
    state.last_seen_head = workerHead;
    const alreadyMerged = runGitCommand(repoRoot, ['merge-base', '--is-ancestor', workerHead, 'HEAD'], cwd).ok;
    if (alreadyMerged) {
      Object.assign(state, { last_integrated_head: workerHead, delivery_leader_commit: workerHead });
      state.status = 'idle';
      state.rebase_error = undefined;
      state.conflict_commit = undefined;
      state.conflict_files = undefined;
      state.updated_at = new Date().toISOString();
      integratedWorkerNames.add(worker.name);
      next[worker.name] = state;
      continue;
    }

    // Determine if worker is cleanly ahead of leader (merge) or diverged (cherry-pick)
    const workerIsAheadOfLeader = runGitCommand(repoRoot, ['merge-base', '--is-ancestor', leaderHead, workerHead], cwd).ok;

    if (workerIsAheadOfLeader) {
      // Publish the immutable verified commit without choosing sides on conflicts.
      const branchRef = verifiedHead;
      assertNoActiveGitOperation(repoRoot, cwd);
      const merge = runGitCommand(repoRoot, ['merge', '--no-ff', '-m', `omx(team): merge ${worker.name}`, branchRef], cwd);

      if (merge.ok) {
        const newLeaderHead = resolveLeaderHead(repoRoot, cwd) ?? leaderHead;
        const workerIntegrated = leaderContainsCommit(repoRoot, cwd, workerHead);
        if (!leaderHeadAdvanced(leaderHead, newLeaderHead)) {
          await recordIntegrationFailure(teamName, worker, state, {
            operation: 'merge',
            sourceCommit: workerHead,
            leaderHeadBefore: leaderHead,
            leaderHeadAfter: newLeaderHead,
            worktreePath,
          }, cwd);
        } else if (workerIntegrated) {
          state.last_integrated_head = workerHead;
          state.delivery_leader_commit = newLeaderHead;
          state.last_leader_head = newLeaderHead;
          state.status = 'integrated';
          state.conflict_commit = undefined;
          state.conflict_files = undefined;
          state.updated_at = new Date().toISOString();
          integratedWorkerNames.add(worker.name);
          await appendIntegrationEvent(teamName, 'worker_merge_applied', worker, {
            worker_name: worker.name,
            worker_head: workerHead,
            leader_head_before: leaderHead,
            leader_head_after: newLeaderHead,
            worktree_path: worktreePath,
            summary: `merged ${worker.name} into leader via --no-ff`,
          }, cwd);
          await sendIntegrationMessageToLeader(teamName, worker, `INTEGRATED: merged ${worker.name} (${workerHead.slice(0, 12)}) into leader HEAD ${newLeaderHead.slice(0, 12)} via merge --no-ff.`, cwd);
          commitHygieneEntries.push({
            recorded_at: new Date().toISOString(),
            operation: 'integration_merge',
            worker_name: worker.name,
            task_id: worker.assigned_tasks[0],
            status: 'applied',
            operational_commit: newLeaderHead,
            source_commit: workerHead,
            leader_head_before: leaderHead,
            leader_head_after: newLeaderHead,
            worktree_path: worktreePath,
            detail: 'Leader created a runtime merge commit to integrate worker history.',
          });
        } else {
          state.last_leader_head = newLeaderHead;
          state.status = 'idle';
          state.updated_at = new Date().toISOString();
          appendIntegrationReport(teamName, {
            workerName: worker.name,
            operation: 'merge',
            files: [],
            detail: `merge reported success but leader HEAD did not advance cleanly (leader_before=${leaderHead.slice(0, 12)}, leader_after=${newLeaderHead.slice(0, 12)}, worker_integrated=${workerIntegrated}, merge_ref=${branchRef}).`,
          }, cwd);
          await sendIntegrationMessageToLeader(teamName, worker, `INTEGRATION NO-OP: merge for ${worker.name} using ${branchRef.slice(0, 12)} reported success but leader HEAD stayed ${newLeaderHead.slice(0, 12)}. Inspect ${worktreePath}.`, cwd);
          commitHygieneEntries.push({
            recorded_at: new Date().toISOString(),
            operation: 'integration_merge',
            worker_name: worker.name,
            task_id: worker.assigned_tasks[0],
            status: 'skipped',
            operational_commit: newLeaderHead,
            source_commit: workerHead,
            leader_head_before: leaderHead,
            leader_head_after: newLeaderHead,
            worktree_path: worktreePath,
            detail: 'Merge command reported success but leader HEAD did not advance or contain the worker commit; runtime refused to report false integration.',
          });
        }
      } else {
        // Abort without changing either side; leave resolution to the leader.
        const conflictFiles = listConflictFiles(repoRoot, cwd);
        abortOwnedIntegration(repoRoot, cwd, 'merge', branchRef);
        state.status = 'cherry_pick_conflict';
        state.conflict_commit = workerHead;
        state.conflict_files = conflictFiles;
        state.updated_at = new Date().toISOString();
        await appendIntegrationEvent(teamName, 'worker_merge_conflict', worker, {
          worker_name: worker.name,
          worker_head: workerHead,
          leader_head: leaderHead,
          worktree_path: worktreePath,
          conflict_files: conflictFiles,
          stderr: merge.stderr || merge.stdout,
          summary: `merge conflict for ${worker.name} (aborted; manual resolution required)`,
        }, cwd);
        appendIntegrationReport(teamName, {
          workerName: worker.name,
          operation: 'merge',
          files: conflictFiles,
          detail: `merge --no-ff failed; aborted; originals preserved. stderr: ${(merge.stderr || '').slice(0, 200)}`,
        }, cwd);
        await sendIntegrationMessageToLeader(teamName, worker, `INTEGRATION CONFLICT: ${worker.name}'s merge was aborted on files: ${conflictFiles.join(', ') || 'unknown'}. Leader and worker originals are preserved. Resolve the conflict in ${worktreePath} before retrying integration.`, cwd);
      }
    } else {
      // Diverged → cherry-pick individual commits without choosing conflict sides
      const baseline = state.last_integrated_head && runGitCommand(repoRoot, ['rev-parse', '--verify', state.last_integrated_head], worktreePath).ok
        ? state.last_integrated_head
        : leaderHead;
      const commits = listCommitRange(repoRoot, baseline, workerHead, worktreePath);
      if (commits.length === 0) {
        if (state.last_integrated_head === workerHead) integratedWorkerNames.add(worker.name);
        next[worker.name] = state;
        continue;
      }

      let allPicked = true;
      for (const commit of commits) {
        await appendIntegrationEvent(teamName, 'worker_cherry_pick_detected', worker, {
          worker_name: worker.name,
          worker_head: workerHead,
          commit,
          leader_head: resolveLeaderHead(repoRoot, cwd),
          worktree_path: worktreePath,
          summary: `detected worker commit ${commit.slice(0, 12)}`,
        }, cwd);

        assertNoActiveGitOperation(repoRoot, cwd);
        const pick = runGitCommand(repoRoot, ['cherry-pick', '--allow-empty', commit], cwd);
        if (!pick.ok) {
          // Abort this commit and stop; do not rebase unintegrated changes.
          const conflictFiles = listConflictFiles(repoRoot, cwd);
          abortOwnedIntegration(repoRoot, cwd, 'cherry-pick', commit);
          state.status = 'cherry_pick_conflict';
          state.conflict_commit = commit;
          state.conflict_files = conflictFiles;
          state.updated_at = new Date().toISOString();
          await appendIntegrationEvent(teamName, 'worker_cherry_pick_conflict', worker, {
            worker_name: worker.name,
            commit,
            leader_head: leaderHead,
            worktree_path: worktreePath,
            conflict_files: conflictFiles,
            stderr: pick.stderr || pick.stdout,
            summary: `cherry-pick conflict for ${worker.name} at ${commit.slice(0, 12)} (aborted; manual resolution required)`,
          }, cwd);
          appendIntegrationReport(teamName, {
            workerName: worker.name,
            operation: 'cherry-pick',
            files: conflictFiles,
            detail: `cherry-pick ${commit.slice(0, 12)} failed; aborted; originals preserved. stderr: ${(pick.stderr || '').slice(0, 200)}`,
          }, cwd);
          await sendIntegrationMessageToLeader(teamName, worker, `INTEGRATION CONFLICT: ${worker.name}'s cherry-pick ${commit.slice(0, 12)} was aborted on files: ${conflictFiles.join(', ') || 'unknown'}. Leader and worker originals are preserved. Resolve the conflict in ${worktreePath} before retrying integration.`, cwd);
          allPicked = false;
          break;
        }

        const newLeaderHead = resolveLeaderHead(repoRoot, cwd) ?? leaderHead;
        if (!leaderHeadAdvanced(leaderHead, newLeaderHead)) {
          await recordIntegrationFailure(teamName, worker, state, {
            operation: 'cherry-pick',
            sourceCommit: commit,
            leaderHeadBefore: leaderHead,
            leaderHeadAfter: newLeaderHead,
            worktreePath,
          }, cwd);
          allPicked = false;
          break;
        }

        state.last_integrated_head = commit;
        state.delivery_leader_commit = newLeaderHead;
        state.last_leader_head = newLeaderHead;
        state.status = 'integrated';
        state.conflict_commit = undefined;
        state.conflict_files = undefined;
        state.updated_at = new Date().toISOString();
        commitHygieneEntries.push({
          recorded_at: new Date().toISOString(),
          operation: 'integration_cherry_pick',
          worker_name: worker.name,
          task_id: worker.assigned_tasks[0],
          status: 'applied',
          operational_commit: newLeaderHead,
          source_commit: commit,
          leader_head_before: leaderHead,
          leader_head_after: newLeaderHead,
          worktree_path: worktreePath,
          detail: 'Leader created a runtime cherry-pick commit while integrating diverged worker history.',
        });
        await appendIntegrationEvent(teamName, 'worker_cherry_pick_applied', worker, {
          worker_name: worker.name,
          commit,
          leader_head_before: leaderHead,
          leader_head_after: newLeaderHead,
          worktree_path: worktreePath,
          summary: `cherry-picked ${commit.slice(0, 12)} from ${worker.name}`,
        }, cwd);
        await sendIntegrationMessageToLeader(teamName, worker, `INTEGRATED: cherry-picked ${commit.slice(0, 12)} from ${worker.name} into leader HEAD ${newLeaderHead.slice(0, 12)}.`, cwd);
      }

      if (allPicked) {
        integratedWorkerNames.add(worker.name);
      }
    }

    next[worker.name] = state;
  }

  // ── Phase C: Cross-worker rebase (ready workers onto new leader) ──
  const newLeaderHead = resolveLeaderHead(resolve(config.workers[0]?.worktree_repo_root ?? cwd), cwd);
  if (newLeaderHead) {
    for (const worker of config.workers) {
      const state = next[worker.name] ?? {};
      const leaderAdvanced = leaderHeadAtCycleStart && newLeaderHead !== leaderHeadAtCycleStart;
      if (!leaderAdvanced && !state.pending_rebase_leader_head) continue;
      if (!worker.worktree_repo_root || !worker.worktree_path || !existsSync(worker.worktree_path)) continue;
      // Never rewrite worker history while its source delivery is unresolved.
      if (state.status === 'cherry_pick_conflict' || state.status === 'integration_failed'
        || (!integratedWorkerNames.has(worker.name) && !state.pending_rebase_leader_head)) {
        await appendIntegrationEvent(teamName, 'worker_cross_rebase_skipped', worker, {
          worker_name: worker.name,
          reason: 'unintegrated_changes',
          leader_head: newLeaderHead,
          worktree_path: resolve(worker.worktree_path),
          summary: `skipped cross-rebase for ${worker.name} (unintegrated changes; resolve integration first)`,
        }, cwd);
        continue;
      }

      const repoRoot = resolve(worker.worktree_repo_root);
      const worktreePath = resolve(worker.worktree_path);
      const sourceHead = resolveWorkerHead(worktreePath);
      const sourceDelivered = sourceHead && (leaderContainsCommit(repoRoot, cwd, sourceHead)
        || (state.last_integrated_head === sourceHead && state.delivery_leader_commit
          && leaderContainsCommit(repoRoot, cwd, state.delivery_leader_commit)));
      if (!sourceDelivered) continue;

      const workerStatus = await readWorkerStatus(teamName, worker.name, cwd);
      const verifiedHead = await readVerifiedWorkerHandoff(teamName, worker, cwd);
      if (!verifiedHead) {
        await appendIntegrationEvent(teamName, 'worker_cross_rebase_skipped', worker, {
          worker_name: worker.name,
          worker_state: workerStatus.state,
          leader_head: newLeaderHead,
          worktree_path: worktreePath,
          summary: `skipped cross-rebase for ${worker.name} (state: ${workerStatus.state})`,
        }, cwd);
        continue;
      }

      const blocker = gitOperationError(repoRoot, worktreePath);
      if (blocker) {
        next[worker.name] = {
          ...state, status: 'rebase_conflict',
          pending_rebase_leader_head: newLeaderHead, rebase_error: blocker.message,
        };
        continue;
      }
      // Never rebase a dirty or unreadable worktree.
      const statusCheck = runGitCommand(repoRoot, ['status', '--porcelain', '--untracked-files=all', '--ignore-submodules=none'], worktreePath);
      if (!statusCheck.ok || statusCheck.stdout.trim()) {
        await appendIntegrationEvent(teamName, 'worker_cross_rebase_skipped', worker, {
          worker_name: worker.name,
          reason: 'dirty_worktree',
          leader_head: newLeaderHead,
          worktree_path: worktreePath,
          summary: `skipped cross-rebase for ${worker.name} (dirty worktree)`,
        }, cwd);
        continue;
      }

      // Rebase without silently dropping conflicting worker changes.
      const workerHeadBeforeRebase = resolveWorkerHead(worktreePath);
      if (workerHeadBeforeRebase !== verifiedHead) continue;
      const rebase = runGitCommand(repoRoot, ['rebase', newLeaderHead], worktreePath);
      if (rebase.ok) {
        const workerHeadAfterRebase = resolveWorkerHead(worktreePath);
        state.last_rebased_leader_head = newLeaderHead;
        state.pending_rebase_leader_head = undefined;
        state.rebase_error = undefined;
        state.status = 'idle';
        state.conflict_commit = undefined;
        state.conflict_files = undefined;
        state.updated_at = new Date().toISOString();
        next[worker.name] = state;
        await appendIntegrationEvent(teamName, 'worker_cross_rebase_applied', worker, {
          worker_name: worker.name,
          leader_head: newLeaderHead,
          worktree_path: worktreePath,
          summary: `cross-rebased ${worker.name} onto ${newLeaderHead.slice(0, 12)}`,
        }, cwd);
        commitHygieneEntries.push({
          recorded_at: new Date().toISOString(),
          operation: 'cross_rebase',
          worker_name: worker.name,
          task_id: worker.assigned_tasks[0],
          status: 'applied',
          operational_commit: workerHeadAfterRebase,
          leader_head_after: newLeaderHead,
          worker_head_before: workerHeadBeforeRebase,
          worker_head_after: workerHeadAfterRebase,
          worktree_path: worktreePath,
          detail: 'Runtime rebase rewrote worker history onto the updated leader head.',
        });
      } else {
        // Rebase failed — abort to restore worktree, log for retry next cycle
        const conflictFiles = listConflictFiles(repoRoot, worktreePath);
        const abortResult = runGitCommand(repoRoot, ['rebase', '--abort'], worktreePath);
        state.status = 'rebase_conflict';
        state.pending_rebase_leader_head = newLeaderHead;
        state.rebase_error = `${rebase.stderr || rebase.stdout}; abort: ${abortResult.ok ? 'ok' : abortResult.stderr || abortResult.stdout}`;
        state.conflict_commit = workerHeadBeforeRebase ?? undefined;
        state.conflict_files = conflictFiles;
        state.updated_at = new Date().toISOString();
        next[worker.name] = state;
        await appendIntegrationEvent(teamName, 'worker_cross_rebase_conflict', worker, {
          worker_name: worker.name,
          leader_head: newLeaderHead,
          worktree_path: worktreePath,
          conflict_files: conflictFiles,
          stderr: rebase.stderr || rebase.stdout,
          abort_ok: abortResult.ok,
          abort_stderr: abortResult.stderr,
          summary: `cross-rebase conflict for ${worker.name} onto ${newLeaderHead.slice(0, 12)} (abort ${abortResult.ok ? 'succeeded' : 'failed'}, will retry)`,
        }, cwd);
        appendIntegrationReport(teamName, {
          workerName: worker.name,
          operation: 'rebase',
          files: conflictFiles,
          detail: `rebase onto ${newLeaderHead.slice(0, 12)} failed; abort ${abortResult.ok ? 'succeeded' : 'failed'}. Will retry next cycle. ${state.rebase_error}`,
        }, cwd);
        await sendIntegrationMessageToLeader(teamName, worker, `REBASE CONFLICT: ${worker.name}'s rebase onto ${newLeaderHead.slice(0, 12)} was aborted on files: ${conflictFiles.join(', ') || 'unknown'}. Original worker HEAD is preserved. Resolve the conflict in ${worktreePath} before retrying.`, cwd);
      }
    }
  }

  return next;
}

function renderWorktreeMergeReport(report: WorkerShutdownMergeReport): string {
  const lines = [
    `# Worker ${report.workerName} shutdown report`,
    '',
    `- worktree: ${report.worktreePath}`,
    `- report_path: ${report.reportPath}`,
    `- source_ref: ${report.sourceRef ?? 'none'}`,
    `- synthetic_commit: ${report.syntheticCommit ?? 'none'}`,
    `- merge_outcome: ${report.mergeOutcome}`,
    `- merge_detail: ${report.mergeDetail}`,
    `- leader_head_before: ${report.leaderHeadBefore ?? 'none'}`,
    `- leader_head_after: ${report.leaderHeadAfter ?? 'none'}`,
    '',
    '## Summary',
    report.summaryText ?? 'sparkshell summary unavailable; using raw diff fallback.',
    '',
    '## Diff',
    report.diffText || '(no diff output)',
    '',
  ];
  return lines.join('\n');
}

async function shutdownReportPaths(repoRoot: string, worktreePath: string): Promise<{ report: string; receipt: string }> {
  const report = join(worktreePath, '.omx', 'diff.md');
  for (const path of [dirname(report), report]) {
    const stat = await lstat(path).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
    if (stat && (stat.isSymbolicLink() || (path === report ? !stat.isFile() : !stat.isDirectory()))) {
      throw new Error(`shutdown_report_unsafe_path:${path}`);
    }
  }
  const gitPath = runGitCommand(repoRoot, ['rev-parse', '--git-path', 'omx-shutdown-report.sha256'], worktreePath);
  if (!gitPath.ok || !gitPath.stdout) throw new Error(`shutdown_report_receipt_path_failed:${worktreePath}`);
  return { report, receipt: resolve(worktreePath, gitPath.stdout) };
}

// Check if a report file is tracked in HEAD, handling case-variant paths on case-insensitive filesystems (P2 4359325739).
async function isReportTrackedInHead(repoRoot: string, worktreePath: string): Promise<boolean> {
  // Use ls-tree to list all tracked files and match case-insensitively.
  const result = runGitCommand(repoRoot, ['ls-tree', '--name-only', '-r', 'HEAD', '.omx'], worktreePath);
  if (!result.ok) throw new Error(`worktree_ls_tree_failed:${worktreePath}:${result.stderr}`);
  if (!result.stdout) return false;
  // Case-insensitive match for diff.md under .omx directory.
  return result.stdout.split('\n').some(line => line.toLowerCase() === '.omx/diff.md');
}

// Check if a report file is tracked in the index, handling case-variant paths on case-insensitive filesystems.
async function isReportTrackedInIndex(repoRoot: string, worktreePath: string): Promise<boolean> {
  // Use :(icase) pathspec for case-insensitive matching in ls-files.
  const result = runGitCommand(repoRoot, ['ls-files', '--', ':(icase).omx/diff.md'], worktreePath);
  if (!result.ok) throw new Error(`worktree_ls_files_failed:${worktreePath}:${result.stderr}`);
  return !!result.stdout;
}

async function removeGeneratedShutdownReport(repoRoot: string, worktreePath: string): Promise<void> {
  const paths = await shutdownReportPaths(repoRoot, worktreePath);
  const inHead = await isReportTrackedInHead(repoRoot, worktreePath);
  if (inHead) return;
  const receipt = await readFile(paths.receipt, 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (!receipt) return;
  const contents = await readFile(paths.report).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  // Accept legacy hash receipts; new receipts also bind ownership to the published inode.
  const proof = receipt.trim().startsWith('{') ? JSON.parse(receipt) as { hash: string; dev: number; ino: number } : null;
  const stat = contents && proof ? await lstat(paths.report) : null;
  const owned = !proof || (stat?.dev === proof.dev && stat?.ino === proof.ino);
  if (contents && owned && createHash('sha256').update(contents).digest('hex') === (proof?.hash ?? receipt.trim())) {
    // Atomically move the report out of the worktree before deletion to prevent race conditions.
    // If the file is replaced between validation and deletion, we want to delete the object
    // that was actually validated, not a newly written file.
    // Use a unique path with high probability of no collision to avoid clobbering user files.
    const uniqueId = randomBytes(8).toString('hex');
    const quarantine = `${paths.report}.quarantine-${uniqueId}`;
    await rename(paths.report, quarantine).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
    });
    // P2 #4364260554: Revalidate the quarantined object before deletion.
    // A watcher may have replaced the file between the rename and the rm.
    // Validate the moved file to ensure we delete the expected content, not a replacement.
    if (existsSync(quarantine) && proof) {
      try {
        const movedStat = await lstat(quarantine);
        const movedContents = await readFile(quarantine);
        const movedOwned = movedStat.dev === proof.dev && movedStat.ino === proof.ino;
        const movedHash = createHash('sha256').update(movedContents).digest('hex');
        // Always delete the quarantine file to keep worktree clean.
        // Log a warning if the content doesn't match the validated original,
        // indicating a file replacement between validation and move.
        if (!movedOwned || movedHash !== proof.hash) {
          process.stderr.write(`[team/runtime] WARNING: shutdown report content mismatch after move. Expected hash ${proof.hash}, got ${movedHash}. File ownership: expected ino ${proof.ino}, got ${movedStat.ino}. This may indicate file replacement after validation.\n`);
        }
      } catch (error) {
        process.stderr.write(`[team/runtime] failed to validate quarantine ${quarantine}: ${String(error)}\n`);
      }
    }
    // Delete quarantine to keep worktree clean (required for preservation check).
    // Validation warnings above provide evidence of any unexpected content.
    await rm(quarantine).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
    });
  }
}

async function writeShutdownReport(repoRoot: string, worktreePath: string, content: string): Promise<void> {
  const paths = await shutdownReportPaths(repoRoot, worktreePath);
  const inHead = await isReportTrackedInHead(repoRoot, worktreePath);
  const inIndex = await isReportTrackedInIndex(repoRoot, worktreePath);
  if (inHead || inIndex) return;
  if (existsSync(paths.report)) return;
  // Stage outside the checkout, then publish complete bytes only after durable provenance exists.
  const staged = `${paths.receipt}.content`;
  await writeAtomic(staged, content);
  const stat = await lstat(staged);
  await writeAtomic(paths.receipt, JSON.stringify({
    hash: createHash('sha256').update(content).digest('hex'), dev: stat.dev, ino: stat.ino,
  }));
  await mkdir(dirname(paths.report), { recursive: true });
  try {
    // Cross-device links fail closed: the report remains available in Git metadata and stdout.
    await link(staged, paths.report);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return;
    throw error;
  }
}

async function prepareShutdownMergeReport(
  worker: WorkerInfo,
  leaderCwd: string,
): Promise<WorkerShutdownMergeReport | null> {
  if (!worker.worktree_repo_root || !worker.worktree_path || !existsSync(worker.worktree_path)) {
    return null;
  }

  const worktreePath = resolve(worker.worktree_path);
  const repoRoot = resolve(worker.worktree_repo_root);
  assertNoActiveGitOperation(repoRoot, worktreePath);
  await removeGeneratedShutdownReport(repoRoot, worktreePath);
  
  // Replay any pending submodule recovery journals before any git operations.
  // If the process was killed after moving submodules but before creating placeholders,
  // the recovery.json files persist and must be replayed to restore the checkouts.
  const recoverySucceeded = await replaySubmoduleRecovery(worktreePath, repoRoot).catch((error) => {
    process.stderr.write(`[team/runtime] submodule recovery failed: ${String(error)}\n`);
    return false; // Recovery encountered an error
  });
  if (!recoverySucceeded) {
    throw new Error(`submodule_recovery_unresolved:${worktreePath}:aborting shutdown to preserve recovery state`);
  }
  
  const statusBefore = runGitCommand(repoRoot, ['status', '--porcelain'], worktreePath);
  if (!statusBefore.ok) throw new Error(`worktree_status_failed:${worktreePath}:${statusBefore.stderr}`);
  const hadChanges = statusBefore.stdout.length > 0;

  let syntheticCommit: string | null = null;
  if (hadChanges) {
    const addResult = runGitCommand(repoRoot, ['add', '-A'], worktreePath);
    if (!addResult.ok) {
      return {
        workerName: worker.name,
        worktreePath,
        reportPath: join(worktreePath, '.omx', 'diff.md'),
        sourceRef: null,
        syntheticCommit: null,
        diffText: getWorktreeDiffText(worktreePath),
        summaryText: null,
        mergeOutcome: 'skipped',
        mergeDetail: addResult.stderr || 'git add -A failed',
        leaderHeadBefore: resolveLeaderHead(repoRoot, leaderCwd),
        leaderHeadAfter: resolveLeaderHead(repoRoot, leaderCwd),
      };
    }
    // Check if there's anything to commit using git diff --cached --quiet
    const diffCachedResult = runGitCommand(repoRoot, ['diff', '--cached', '--quiet'], worktreePath);
    const hasChanges = !diffCachedResult.ok; // exit code 0 means no changes, 1 means changes exist
    
    if (hasChanges) {
      const commitResult = runGitCommand(
        repoRoot,
        ['commit', '--no-verify', '-m', `omx(team): checkpoint ${worker.name} shutdown changes`],
        worktreePath,
      );
      if (commitResult.ok) {
        const revParse = runGitCommand(repoRoot, ['rev-parse', 'HEAD'], worktreePath);
        syntheticCommit = revParse.ok && revParse.stdout ? revParse.stdout : null;
      } else {
        return {
          workerName: worker.name,
          worktreePath,
          reportPath: join(worktreePath, '.omx', 'diff.md'),
          sourceRef: null,
          syntheticCommit: null,
          diffText: getWorktreeDiffText(worktreePath),
          summaryText: null,
          mergeOutcome: 'skipped',
          mergeDetail: commitResult.stderr || 'git commit failed',
          leaderHeadBefore: resolveLeaderHead(repoRoot, leaderCwd),
          leaderHeadAfter: resolveLeaderHead(repoRoot, leaderCwd),
        };
      }
    }
  }

  const sourceRefResult = runGitCommand(repoRoot, ['rev-parse', 'HEAD'], worktreePath);
  const sourceRef = sourceRefResult.ok && sourceRefResult.stdout ? sourceRefResult.stdout : null;
  const diffText = getWorktreeDiffText(worktreePath);
  const summaryText = summarizeWorktreeDiffWithSparkShell(worktreePath);
  const reportPath = join(worktreePath, '.omx', 'diff.md');
  const leaderHeadBefore = resolveLeaderHead(repoRoot, leaderCwd);

  let mergeOutcome: WorkerShutdownMergeReport['mergeOutcome'] = 'skipped';
  let mergeDetail = 'worktree merge skipped';
  let leaderHeadAfter = leaderHeadBefore;
  if (sourceRef) {
    const alreadyMerged = runGitCommand(repoRoot, ['merge-base', '--is-ancestor', sourceRef, 'HEAD'], leaderCwd);
    if (alreadyMerged.ok) {
      mergeOutcome = 'noop';
      mergeDetail = 'source already reachable from leader HEAD';
    } else {
      assertNoActiveGitOperation(repoRoot, leaderCwd);
      const mergeResult = runGitCommand(repoRoot, ['merge', '--no-ff', '--no-edit', sourceRef], leaderCwd);
      if (mergeResult.ok) {
        mergeOutcome = 'merged';
        mergeDetail = mergeResult.stdout || 'merged successfully';
        leaderHeadAfter = resolveLeaderHead(repoRoot, leaderCwd) ?? leaderHeadBefore;
      } else {
        mergeOutcome = 'conflict';
        mergeDetail = mergeResult.stderr || mergeResult.stdout || 'merge failed';
        abortOwnedIntegration(repoRoot, leaderCwd, 'merge', sourceRef);
        leaderHeadAfter = resolveLeaderHead(repoRoot, leaderCwd) ?? leaderHeadBefore;
      }
    }
  }

  const report: WorkerShutdownMergeReport = {
    workerName: worker.name,
    worktreePath,
    reportPath,
    sourceRef,
    syntheticCommit,
    diffText,
    summaryText,
    mergeOutcome,
    mergeDetail,
    leaderHeadBefore,
    leaderHeadAfter,
  };

  // Report I/O must not erase completed Git operations from the commit ledger.
  await writeShutdownReport(repoRoot, worktreePath, renderWorktreeMergeReport(report)).catch((error) => {
    process.stderr.write(`[team/runtime] shutdown report failed: ${String(error)}\n`);
  });
  process.stdout.write(`${renderWorktreeMergeReport(report)}\n`);
  return report;
}

async function prepareWorkerWorktreeShutdownReports(config: TeamConfig, leaderCwd: string): Promise<WorkerShutdownMergeReport[]> {
  const reports: WorkerShutdownMergeReport[] = []
  for (const worker of config.workers) {
    if (!worker.worktree_path || !worker.worktree_repo_root) continue;
    try {
      const report = await prepareShutdownMergeReport(worker, leaderCwd);
      if (report) reports.push(report);
    } catch (error) {
      const worktreePath = resolve(worker.worktree_path);
      const repoRoot = resolve(worker.worktree_repo_root);
      const reportPath = join(worktreePath, '.omx', 'diff.md');
      const fallback = [
        `# Worker ${worker.name} shutdown report`,
        '',
        `- worktree: ${worktreePath}`,
        `- report_path: ${reportPath}`,
        '- merge_outcome: skipped',
        `- merge_detail: ${String(error)}`,
        '',
      ].join('\n');
      await writeShutdownReport(repoRoot, worktreePath, fallback).catch(() => {});
      process.stdout.write(`${fallback}\n`);
    }
  }
  return reports
}

export interface StaleTeamSummary {
  teamName: string;
  worktreePaths: string[];
  statePath: string;
  hasDirtyWorktrees: boolean;
}

export interface TeamStartOptions {
  codexHomeOverride?: string;
  worktreeMode?: WorktreeMode;
  decompositionMetadata?: TeamDecompositionMetadata;
  confirmStaleCleanup?: (summary: StaleTeamSummary) => Promise<boolean>;
  cleanupLaunchOrphanedMcpProcesses?: () => Promise<CleanupResult>;
  writeCleanupWarning?: (message: string) => void;
  approvedExecution?: ApprovedTeamExecutionBinding | null;
}

interface ShutdownGateCounts {
  total: number;
  pending: number;
  blocked: number;
  in_progress: number;
  completed: number;
  failed: number;
  allowed: boolean;
}

interface ShutdownClassification {
  gate: ShutdownGateCounts;
  dirtyWorkers: string[];
  requiresIssueConfirmation: boolean;
  useCleanFastPath: boolean;
}

function listDirtyShutdownWorkers(config: TeamConfig): string[] {
  const dirtyWorkers: string[] = [];
  for (const worker of config.workers) {
    if (!worker.worktree_repo_root || !worker.worktree_path || !existsSync(worker.worktree_path)) continue;
    const worktreePath = resolve(worker.worktree_path);
    const repoRoot = resolve(worker.worktree_repo_root);
    const status = runGitCommand(repoRoot, ['status', '--porcelain'], worktreePath);
    if (!status.ok || status.stdout.trim().length > 0) {
      dirtyWorkers.push(worker.name);
    }
  }
  return dirtyWorkers;
}

async function classifyShutdown(params: {
  teamName: string;
  cwd: string;
  config: TeamConfig;
  governance: TeamGovernance;
  confirmIssues: boolean;
}): Promise<ShutdownClassification> {
  const { teamName, cwd, config, governance, confirmIssues } = params;
  const allTasks = await listTasks(teamName, cwd);
  const gate: ShutdownGateCounts = {
    total: allTasks.length,
    pending: allTasks.filter((t) => t.status === 'pending').length,
    blocked: allTasks.filter((t) => t.status === 'blocked').length,
    in_progress: allTasks.filter((t) => t.status === 'in_progress').length,
    completed: allTasks.filter((t) => t.status === 'completed').length,
    failed: allTasks.filter((t) => t.status === 'failed').length,
    allowed: false,
  };

  const dirtyWorkers = listDirtyShutdownWorkers(config);
  const hasBlockingBacklog = gate.pending > 0 || gate.blocked > 0 || gate.in_progress > 0;
  const requiresIssueConfirmation = gate.failed > 0 && dirtyWorkers.length === 0 && !confirmIssues;
  gate.allowed = governance.cleanup_requires_all_workers_inactive !== true
    || (!hasBlockingBacklog && !requiresIssueConfirmation);

  return {
    gate,
    dirtyWorkers,
    requiresIssueConfirmation,
    useCleanFastPath: dirtyWorkers.length === 0 && !hasBlockingBacklog && (gate.failed === 0 || confirmIssues),
  };
}

function resolveEffectiveTeamWorktreeMode(
  leaderCwd: string,
  requestedMode: WorktreeMode | undefined,
): WorktreeMode {
  if (!isGitRepository(leaderCwd)) {
    return { enabled: false };
  }

  if (requestedMode?.enabled) return requestedMode;

  try {
    const probe = planWorktreeTarget({
      cwd: leaderCwd,
      scope: 'team',
      mode: { enabled: true, detached: true, name: null },
      teamName: 'probe',
      workerName: 'worker-1',
    });
    if (probe.enabled) {
      return { enabled: true, detached: true, name: null };
    }
  } catch {
    // Non-git directories should keep legacy single-workspace behavior.
  }

  return { enabled: false };
}

function isExplicitUltragoalLinkedTeam(task: string, approvedExecution: unknown, selectedApprovedExecutionHint: unknown): boolean {
  const approvedHaystack = [
    JSON.stringify(approvedExecution ?? {}),
    JSON.stringify(selectedApprovedExecutionHint ?? {}),
  ].join('\n');
  if (/(?:ultragoal|\.omx\/ultragoal)/i.test(approvedHaystack)) return true;
  return /(?:\.omx\/ultragoal|ultragoal\s+(?:goal|plan|checkpoint)|goal\s+G\d{3}|\bG\d{3}[-\w]*\b)/i.test(task);
}

async function writeTeamPreflightContextPacket(params: {
  teamName: string;
  displayName: string;
  teamStateRoot: string;
  leaderCwd: string;
  task: string;
  workerCount: number;
  workerBootstrapPlans: Array<{
    workerName: string;
    workerRole: string;
    workerTasks: TeamTask[];
  }>;
  approvedExecution: ApprovedTeamExecutionBinding | null;
  ultragoalOutcome: {
    status: string;
    context?: { activeGoalId?: string; activeGoalTitle?: string } | null;
    warning?: { message?: string } | null;
  };
}): Promise<string> {
  const packetPath = join(params.teamStateRoot, 'team', params.teamName, 'preflight-context.json');
  const packet = {
    schema_version: 1,
    created_at: new Date().toISOString(),
    team_id: params.teamName,
    display_name: params.displayName,
    leader_cwd: params.leaderCwd,
    task: params.task,
    worker_count: params.workerCount,
    worker_allocation: params.workerBootstrapPlans.map((plan) => ({
      worker: plan.workerName,
      role: plan.workerRole,
      task_ids: plan.workerTasks.map((task) => task.id),
      task_subjects: plan.workerTasks.map((task) => task.subject),
    })),
    approved_execution: params.approvedExecution
      ? {
        prd_path: params.approvedExecution.prd_path,
        task: params.approvedExecution.task,
      }
      : null,
    ultragoal: {
      status: params.ultragoalOutcome.status,
      active_goal_id: params.ultragoalOutcome.context?.activeGoalId ?? null,
      active_goal_title: params.ultragoalOutcome.context?.activeGoalTitle ?? null,
      warning: params.ultragoalOutcome.warning?.message ?? null,
    },
    verification_checklist: [
      'collect worker evidence before leader checkpoint',
      'run targeted verification for changed files',
      'leader performs any Ultragoal checkpoint from fresh get_goal evidence',
    ],
    prohibitions: [
      'workers_must_not_mutate_ultragoal',
      'workers_must_not_checkpoint_ultragoal',
    ],
    resume_instructions: [
      `After compaction, reload ${packetPath}`,
      'Verify the active Ultragoal goal still matches this packet before checkpointing.',
      'Resume Team monitoring with omx team status before dispatching follow-up work.',
    ],
  };
  await mkdir(dirname(packetPath), { recursive: true });
  await writeFile(packetPath, `${JSON.stringify(packet, null, 2)}\n`, 'utf-8');
  return packetPath;
}

const MODEL_INSTRUCTIONS_FILE_ENV = 'OMX_MODEL_INSTRUCTIONS_FILE';
const TEAM_STATE_ROOT_ENV = 'OMX_TEAM_STATE_ROOT';
const TEAM_LEADER_CWD_ENV = 'OMX_TEAM_LEADER_CWD';
const WORKTREE_TRIGGER_STATE_ROOT = '$OMX_TEAM_STATE_ROOT';
const STARTUP_EVIDENCE_TIMEOUT_MS = 15_000;
const STARTUP_EVIDENCE_POLL_MS = 100;
const STARTUP_EVIDENCE_LAUNCH_TIMEOUT_MS = 45_000;
const STARTUP_TIMING_LOG_VERSION = 1;

type StartupTimingPhase =
  | 'startup_direct_bypass'
  | 'split_returned'
  | 'identity_written'
  | 'ready_wait_start'
  | 'ready_wait_end'
  | 'dispatch_queued'
  | 'hook_receipt'
  | 'direct_fallback'
  | 'startup_evidence';

interface StartupTimingEvent {
  phase: StartupTimingPhase;
  at: string;
  elapsed_ms: number;
  worker?: string;
  pane_id?: string;
  ok?: boolean;
  reason?: string;
  transport?: string;
  request_id?: string;
}

interface StartupTimingRecorder {
  mark: (phase: StartupTimingPhase, details?: Omit<StartupTimingEvent, 'phase' | 'at' | 'elapsed_ms'>) => void;
  flush: () => Promise<void>;
}

export function teamStartupTimingPath(teamName: string, cwd: string): string {
  return join(resolveCanonicalTeamStateRoot(cwd), 'team', teamName, 'startup-timing.json');
}

export function teamRuntimeTeamsRoot(cwd: string): string {
  return join(resolveCanonicalTeamStateRoot(cwd), 'team');
}

export function teamRuntimeTeamRoot(teamName: string, cwd: string): string {
  return join(teamRuntimeTeamsRoot(cwd), teamName);
}

export function teamRuntimeSessionPath(cwd: string): string {
  return join(resolveCanonicalTeamStateRoot(cwd), 'session.json');
}

function createStartupTimingRecorder(teamName: string, cwd: string): StartupTimingRecorder {
  const startedAt = performance.now();
  const events: StartupTimingEvent[] = [];
  return {
    mark: (phase, details = {}) => {
      events.push({
        phase,
        at: new Date().toISOString(),
        elapsed_ms: Math.round((performance.now() - startedAt) * 1000) / 1000,
        ...details,
      });
    },
    flush: async () => {
      const timingPath = teamStartupTimingPath(teamName, cwd);
      await writeAtomic(
        timingPath,
        JSON.stringify({ schema_version: STARTUP_TIMING_LOG_VERSION, team_name: teamName, events }, null, 2),
      ).catch(() => {});
      for (const event of events) {
        await appendTeamDeliveryLogForCwd(cwd, {
          event: 'dispatch_result',
          source: 'team.runtime.startup-timing',
          team: teamName,
          result: event.ok === false ? 'failed' : 'ok',
          phase: event.phase,
          elapsed_ms: event.elapsed_ms,
          to_worker: event.worker,
          pane_id: event.pane_id,
          reason: event.reason,
          transport: event.transport,
          request_id: event.request_id,
        });
      }
    },
  };
}


interface PromptWorkerHandle {
  child: ChildProcessByStdio<Writable, null, null>;
  pid: number;
  processGroupId: number | null;
}

const promptWorkerRegistry = new Map<string, Map<string, PromptWorkerHandle>>();
const previousModelInstructionsFileByTeam = new Map<string, string | undefined>();
const PROMPT_WORKER_SIGTERM_WAIT_MS = 3_000;
const PROMPT_WORKER_SIGKILL_WAIT_MS = 2_000;
const PROMPT_WORKER_EXIT_POLL_MS = 100;
const STARTUP_DISPATCH_RETRIES = 3;
const STARTUP_DISPATCH_RETRY_DELAY_S = 3;
const PROMPT_MODE_CODEX_UNSUPPORTED_REASON = 'prompt_mode_codex_requires_tty';
// Test-only escape hatch for fake prompt workers that intentionally do not require a real TTY.
const PROMPT_MODE_CODEX_TEST_ALLOW_ENV = 'OMX_TEST_ALLOW_NONTTY_CODEX_PROMPT';

function resolveInstructionStateRoot(worktreePath?: string | null): string | undefined {
  return worktreePath ? WORKTREE_TRIGGER_STATE_ROOT : undefined;
}

function assertPromptModeWorkerCliSupported(
  workerCliPlan: readonly TeamWorkerCli[],
  env: NodeJS.ProcessEnv = process.env,
): void {
  if (
    workerCliPlan.some((workerCli) => workerCli === 'codex')
    && env[PROMPT_MODE_CODEX_TEST_ALLOW_ENV] !== '1'
  ) {
    throw new Error(
      `${PROMPT_MODE_CODEX_UNSUPPORTED_REASON}: Codex prompt workers require a terminal; use interactive team mode or set OMX_TEAM_WORKER_CLI=claude/gemini for prompt-mode teammates.`,
    );
  }
}

function resolveWorkerReadyTimeoutMs(env: NodeJS.ProcessEnv): number {
  const raw = env.OMX_TEAM_READY_TIMEOUT_MS;
  const parsed = Number.parseInt(String(raw ?? ''), 10);
  if (Number.isFinite(parsed) && parsed >= 0) return Math.floor(parsed);
  return 45_000;
}

function resolveWorkerStartupEvidenceTimeoutMs(
  env: NodeJS.ProcessEnv,
  workerReadyTimeoutMs: number,
): number {
  const raw = Number.parseInt(String(env.OMX_TEAM_STARTUP_EVIDENCE_TIMEOUT_MS ?? ''), 10);
  if (Number.isFinite(raw) && raw >= 0) return Math.floor(raw);
  return Math.max(
    STARTUP_EVIDENCE_TIMEOUT_MS,
    Math.min(workerReadyTimeoutMs, STARTUP_EVIDENCE_LAUNCH_TIMEOUT_MS),
  );
}

function resolveStartupDispatchRetries(env: NodeJS.ProcessEnv): number {
  const parsed = Number.parseInt(String(env.OMX_TEAM_STARTUP_DISPATCH_RETRIES ?? ''), 10);
  if (!Number.isFinite(parsed)) return STARTUP_DISPATCH_RETRIES;
  return Math.max(1, Math.min(STARTUP_DISPATCH_RETRIES, Math.floor(parsed)));
}

function resolveStartupDispatchRetryDelayS(env: NodeJS.ProcessEnv): number {
  const parsed = Number.parseInt(String(env.OMX_TEAM_STARTUP_DISPATCH_RETRY_DELAY_MS ?? ''), 10);
  if (!Number.isFinite(parsed)) return STARTUP_DISPATCH_RETRY_DELAY_S;
  return Math.max(0, Math.min(STARTUP_DISPATCH_RETRY_DELAY_S, Math.floor(parsed) / 1000));
}

function parseTeamWorkerContext(raw: string | undefined): { teamName: string; workerName: string } | null {
  if (typeof raw !== 'string' || raw.trim() === '') return null;
  const [teamName, workerName] = raw.trim().split('/');
  if (!teamName || !workerName) return null;
  return { teamName, workerName };
}

function resolveManifestLookupCwds(cwd: string): string[] {
  const candidates = new Set<string>([resolve(cwd)]);
  const leaderCwd = process.env[TEAM_LEADER_CWD_ENV];
  if (typeof leaderCwd === 'string' && leaderCwd.trim() !== '') {
    candidates.add(resolve(leaderCwd));
  }

  const teamStateRoot = process.env[TEAM_STATE_ROOT_ENV];
  if (typeof teamStateRoot === 'string' && teamStateRoot.trim() !== '') {
    candidates.add(resolve(teamStateRoot, '..', '..'));
  }

  return [...candidates];
}

function resolveGovernancePolicy(
  governance: TeamGovernance | null | undefined,
  legacyPolicy?: Partial<TeamGovernance> | null | undefined,
): TeamGovernance {
  return normalizeTeamGovernance(governance, legacyPolicy);
}

async function assertNestedTeamAllowed(cwd: string): Promise<void> {
  const workerContext = parseTeamWorkerContext(process.env.OMX_TEAM_INTERNAL_WORKER || process.env.OMX_TEAM_WORKER);
  if (!workerContext) return;

  for (const candidateCwd of resolveManifestLookupCwds(cwd)) {
    const manifest = await readTeamManifestV2(workerContext.teamName, candidateCwd);
    const governance = resolveGovernancePolicy(manifest?.governance);
    if (governance.nested_teams_allowed) return;
    if (manifest) break;
  }

  throw new Error('nested_team_disallowed');
}

type WorkerStartupEvidence = 'task_claim' | 'worker_progress' | 'leader_ack' | 'ready_prompt' | 'none';

function resolveStartupEvidenceStateRoots(cwd: string): string[] {
  return [...new Set([
    resolve(cwd, '.omx', 'state'),
    resolveCanonicalTeamStateRoot(cwd),
  ])];
}

async function readStartupEvidenceWorkerStatus(
  stateRoot: string,
  teamName: string,
  workerName: string,
): Promise<Partial<WorkerStatus>> {
  try {
    const raw = await readFile(
      join(stateRoot, 'team', teamName, 'workers', workerName, 'status.json'),
      'utf-8',
    );
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return {};
    return parsed as Partial<WorkerStatus>;
  } catch {
    return {};
  }
}

async function readStartupEvidenceTeamCreatedAt(
  stateRoot: string,
  teamName: string,
): Promise<number | null> {
  try {
    const raw = await readFile(join(stateRoot, 'team', teamName, 'config.json'), 'utf-8');
    const parsed = JSON.parse(raw) as unknown;
    const createdAt = parsed && typeof parsed === 'object'
      ? (parsed as { created_at?: unknown }).created_at
      : null;
    if (typeof createdAt !== 'string') return null;
    const timestamp = Date.parse(createdAt);
    return Number.isFinite(timestamp) ? timestamp : null;
  } catch {
    return null;
  }
}

async function hasStartupEvidenceLeaderAck(
  stateRoot: string,
  teamName: string,
  workerName: string,
): Promise<boolean> {
  try {
    const raw = await readFile(
      join(stateRoot, 'team', teamName, 'mailbox', 'leader-fixed.json'),
      'utf-8',
    );
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return false;
    const messages = (parsed as { messages?: unknown }).messages;
    if (!Array.isArray(messages)) return false;
    const teamCreatedAt = await readStartupEvidenceTeamCreatedAt(stateRoot, teamName);
    return messages.some((message) => {
      if (!message || typeof message !== 'object') return false;
      if ((message as { from_worker?: unknown }).from_worker !== workerName) return false;
      if (teamCreatedAt === null) return true;
      const createdAt = (message as { created_at?: unknown }).created_at;
      return typeof createdAt === 'string'
        && Number.isFinite(Date.parse(createdAt))
        && Date.parse(createdAt) >= teamCreatedAt;
    });
  } catch {
    return false;
  }
}

async function readWorkerStartupEvidence(
  teamName: string,
  workerName: string,
  cwd: string,
): Promise<WorkerStartupEvidence> {
  const stateRoots = resolveStartupEvidenceStateRoots(cwd);
  for (const stateRoot of stateRoots) {
    const status = await readStartupEvidenceWorkerStatus(stateRoot, teamName, workerName);
    if (typeof status.current_task_id === 'string' && status.current_task_id.trim() !== '') {
      return 'task_claim';
    }
  }
  for (const stateRoot of stateRoots) {
    const status = await readStartupEvidenceWorkerStatus(stateRoot, teamName, workerName);
    if (status.state === 'working' || status.state === 'blocked' || status.state === 'done' || status.state === 'failed') {
      return 'worker_progress';
    }
  }
  for (const stateRoot of stateRoots) {
    if (await hasStartupEvidenceLeaderAck(stateRoot, teamName, workerName)) {
      return 'leader_ack';
    }
  }
  return 'none';
}

function doesStartupEvidenceSettle(
  workerCli: TeamWorkerCli,
  evidence: WorkerStartupEvidence,
): boolean {
  if (evidence === 'none') return false;
  if (workerCli === 'codex' && evidence === 'leader_ack') return false;
  return true;
}

export async function waitForWorkerStartupEvidence(params: {
  teamName: string;
  workerName: string;
  workerCli: TeamWorkerCli;
  cwd: string;
  timeoutMs?: number;
  pollMs?: number;
}): Promise<WorkerStartupEvidence> {
  const timeoutMs = Math.max(0, Math.floor(params.timeoutMs ?? STARTUP_EVIDENCE_TIMEOUT_MS));
  const pollMs = Math.max(25, Math.floor(params.pollMs ?? STARTUP_EVIDENCE_POLL_MS));
  const deadline = Date.now() + timeoutMs;

  while (true) {
    const evidence = await readWorkerStartupEvidence(params.teamName, params.workerName, params.cwd);
    if (doesStartupEvidenceSettle(params.workerCli, evidence)) return evidence;
    if (Date.now() >= deadline) return 'none';
    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }
}

export async function waitForClaudeStartupEvidence(params: {
  teamName: string;
  workerName: string;
  cwd: string;
  timeoutMs?: number;
  pollMs?: number;
}): Promise<WorkerStartupEvidence> {
  return await waitForWorkerStartupEvidence({ ...params, workerCli: 'claude' });
}

function shouldSkipWorkerReadyWait(env: NodeJS.ProcessEnv): boolean {
  return env.OMX_TEAM_SKIP_READY_WAIT === '1';
}

function isStartupEvidenceMissingReason(reason: string): boolean {
  const normalized = reason.trim().toLowerCase();
  return normalized.includes('ready_prompt_timeout')
    || normalized.includes('no_evidence')
    || normalized.includes('fallback_attempted_but_unconfirmed');
}

function isStartupIncompatibleReason(reason: string): boolean {
  return reason.trim() === 'codex_bypass_mdm_incompatible';
}

async function recordRecoverableStartupIssue(params: {
  teamName: string;
  workerName: string;
  taskIds: string[];
  reason: string;
  cwd: string;
}): Promise<void> {
  const { teamName, workerName, taskIds, reason, cwd } = params;
  const updatedAt = new Date().toISOString();
  const currentTaskId = isStartupEvidenceMissingReason(reason) || isStartupIncompatibleReason(reason) ? undefined : taskIds[0];
  await writeWorkerStatus(
    teamName,
    workerName,
    {
      state: 'unknown',
      current_task_id: currentTaskId,
      reason,
      updated_at: updatedAt,
    },
    cwd,
  ).catch(() => {});
  await appendTeamEvent(
    teamName,
    {
      type: 'worker_state_changed',
      worker: workerName,
      state: 'unknown',
      prev_state: 'unknown',
      task_id: taskIds[0],
      reason,
    },
    cwd,
  ).catch(() => {});
}

async function recordPromptStartupWorkerStopped(params: {
  teamName: string;
  workerName: string;
  taskIds: string[];
  reason: string;
  cwd: string;
}): Promise<void> {
  const { teamName, workerName, taskIds, reason, cwd } = params;
  const updatedAt = new Date().toISOString();
  await writeWorkerStatus(
    teamName,
    workerName,
    {
      state: 'failed',
      current_task_id: taskIds[0],
      reason,
      updated_at: updatedAt,
    },
    cwd,
  ).catch(() => {});
  await appendTeamEvent(
    teamName,
    {
      type: 'worker_stopped',
      worker: workerName,
      task_id: taskIds[0],
      reason,
    },
    cwd,
  ).catch(() => {});
}

function setTeamModelInstructionsFile(teamName: string, filePath: string): void {
  if (!previousModelInstructionsFileByTeam.has(teamName)) {
    previousModelInstructionsFileByTeam.set(teamName, process.env[MODEL_INSTRUCTIONS_FILE_ENV]);
  }
  process.env[MODEL_INSTRUCTIONS_FILE_ENV] = filePath;
}

function restoreTeamModelInstructionsFile(teamName: string): void {
  if (!previousModelInstructionsFileByTeam.has(teamName)) return;

  const previous = previousModelInstructionsFileByTeam.get(teamName);
  previousModelInstructionsFileByTeam.delete(teamName);

  if (typeof previous === 'string') {
    process.env[MODEL_INSTRUCTIONS_FILE_ENV] = previous;
    return;
  }
  delete process.env[MODEL_INSTRUCTIONS_FILE_ENV];
}

function registerPromptWorkerHandle(
  teamName: string,
  workerName: string,
  child: ChildProcessByStdio<Writable, null, null>,
): void {
  const { pid } = child;
  if (!Number.isFinite(pid) || (pid ?? 0) < 1) {
    throw new Error(`failed to spawn prompt worker process for ${workerName}`);
  }
  const processPid = pid as number;
  const existingTeamHandles = promptWorkerRegistry.get(teamName) ?? new Map<string, PromptWorkerHandle>();
  existingTeamHandles.set(workerName, {
    child,
    pid: processPid,
    processGroupId: process.platform !== 'win32' ? processPid : null,
  });
  promptWorkerRegistry.set(teamName, existingTeamHandles);

  child.on('exit', () => {
    const teamHandles = promptWorkerRegistry.get(teamName);
    if (!teamHandles) return;
    const handle = teamHandles.get(workerName);
    if (handle?.processGroupId && probeProcessGroupLiveness(handle.processGroupId) !== 'gone') {
      return;
    }
    teamHandles.delete(workerName);
    if (teamHandles.size === 0) promptWorkerRegistry.delete(teamName);
  });
}

function getPromptWorkerHandle(teamName: string, workerName: string): PromptWorkerHandle | null {
  return promptWorkerRegistry.get(teamName)?.get(workerName) ?? null;
}

function removePromptWorkerHandle(teamName: string, workerName: string): void {
  const teamHandles = promptWorkerRegistry.get(teamName);
  if (!teamHandles) return;
  teamHandles.delete(workerName);
  if (teamHandles.size === 0) promptWorkerRegistry.delete(teamName);
}

function probePidLiveness(pid: number): 'alive' | 'gone' | 'unknown' {
  if (!Number.isFinite(pid) || pid <= 0) return 'gone';
  try {
    process.kill(pid, 0);
    return 'alive';
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ESRCH') return 'gone';
    process.stderr.write(`[team/runtime] operation failed: ${err}\n`);
    return 'unknown';
  }
}

function isPidAlive(pid: number): boolean {
  return probePidLiveness(pid) === 'alive';
}

function isPidGone(pid: number): boolean {
  return probePidLiveness(pid) === 'gone';
}

interface TrackedProcessRecordV2 {
  pid: number;
  process_identity: SharedProcessIdentity;
}

// V1 (legacy, read-only): Linux-only.
type TrackedProcessRecordV1 = { pid: number; start_time: string };
type TrackedProcessRecord = TrackedProcessRecordV1 | TrackedProcessRecordV2;

async function captureProcessIdentity(pid: number): Promise<TrackedProcessRecordV2 | null> {
  if (!Number.isSafeInteger(pid) || pid <= 0) return null;
  const observation = defaultProcessInspectionProvider.observeProcess(pid, process.platform);
  if (observation.kind !== 'identity') return null;
  return { pid, process_identity: observation.identity };
}

async function captureProcessIdentities(pids: readonly number[]): Promise<TrackedProcessRecordV2[] | null> {
  const identities = await Promise.all([...new Set(pids)].map((pid) => captureProcessIdentity(pid)));
  return identities.every((identity): identity is TrackedProcessRecordV2 => identity !== null) ? identities : null;
}

async function probeProcessIdentity(identity: TrackedProcessRecord): Promise<'gone' | 'same' | 'reused_or_unknown'> {
  const recorded: SharedProcessIdentity = 'process_identity' in identity
    ? identity.process_identity
    : { platform: 'linux', birth: identity.start_time };
  const runtimePlatform = 'process_identity' in identity
    ? identity.process_identity.platform
    : 'linux'; // V1 is always Linux.
  if (runtimePlatform !== process.platform && 'process_identity' in identity) {
    return 'reused_or_unknown';
  }
  const classification: IdentityClassification = classifyRecordedIdentity(
    recorded,
    process.platform,
    defaultProcessInspectionProvider,
    identity.pid,
  );
  switch (classification.status) {
    case 'match': return 'same';
    case 'gone': return 'gone';
    case 'birth-mismatch': return 'reused_or_unknown';
    case 'identity-unavailable': return 'reused_or_unknown';
  }
}


function probeProcessGroupLiveness(processGroupId: number): 'alive' | 'gone' | 'unknown' {
  if (process.platform === 'win32') return 'gone';
  if (!Number.isFinite(processGroupId) || processGroupId <= 0) return 'gone';
  try {
    process.kill(-processGroupId, 0);
    return 'alive';
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ESRCH') return 'gone';
    process.stderr.write(`[team/runtime] operation failed: ${err}\n`);
    return 'unknown';
  }
}


interface PromptWorkerTeardownResult {
  terminated: boolean;
  forcedKill: boolean;
  pid: number | null;
  error?: string;
}

interface ProcessTreeEntry {
  pid: number;
  ppid: number;
}

function listProcessTreeEntries(): ProcessTreeEntry[] {
  if (process.platform === 'win32') return [];
  const result = spawnSync('ps', ['axww', '-o', 'pid=,ppid='], {
    encoding: 'utf-8',
    windowsHide: true,
  });
  if (result.status !== 0 || typeof result.stdout !== 'string') return [];

  return result.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const match = line.match(/^(\d+)\s+(\d+)$/);
      if (!match) return null;
      const pid = Number.parseInt(match[1], 10);
      const ppid = Number.parseInt(match[2], 10);
      if (!Number.isFinite(pid) || pid <= 0) return null;
      if (!Number.isFinite(ppid) || ppid < 0) return null;
      return { pid, ppid } satisfies ProcessTreeEntry;
    })
    .filter((entry): entry is ProcessTreeEntry => entry !== null);
}

function collectProcessTreePids(rootPid: number): number[] {
  if (!Number.isFinite(rootPid) || rootPid <= 0) return [];

  const childrenByPid = new Map<number, number[]>();
  for (const entry of listProcessTreeEntries()) {
    const siblings = childrenByPid.get(entry.ppid) ?? [];
    siblings.push(entry.pid);
    childrenByPid.set(entry.ppid, siblings);
  }

  const ordered: number[] = [];
  const stack = [rootPid];
  const seen = new Set<number>();
  while (stack.length > 0) {
    const pid = stack.pop()!;
    if (seen.has(pid)) continue;
    seen.add(pid);
    ordered.push(pid);
    for (const childPid of childrenByPid.get(pid) ?? []) {
      if (!seen.has(childPid)) stack.push(childPid);
    }
  }

  return ordered.reverse();
}

async function waitForTrackedPidsExit(pids: readonly number[], timeoutMs: number): Promise<boolean> {
  const tracked = [...new Set(pids.filter((pid) => Number.isFinite(pid) && pid > 0))];
  if (tracked.length === 0) return true;

  const deadline = Date.now() + Math.max(0, timeoutMs);
  while (Date.now() < deadline) {
    if (tracked.every(isPidGone)) return true;
    await new Promise((resolve) => setTimeout(resolve, PROMPT_WORKER_EXIT_POLL_MS));
  }

  return tracked.every(isPidGone);
}

async function terminateTrackedProcessTree(
  rootPid: number,
  processGroupId: number | null = null,
  graceMs: number = PROMPT_WORKER_SIGTERM_WAIT_MS,
  killWaitMs: number = PROMPT_WORKER_SIGKILL_WAIT_MS,
): Promise<{ terminated: boolean; forcedKill: boolean; trackedPids: number[] }> {
  if (processGroupId && process.platform !== 'win32') {
    const trackedPids = collectProcessTreePids(rootPid);
    try {
      process.kill(-processGroupId, 'SIGTERM');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ESRCH') {
        process.stderr.write(`[team/runtime] operation failed: ${err}\n`);
      }
    }
    for (const pid of trackedPids) {
      if (pid === rootPid) continue;
      try {
        process.kill(pid, 'SIGTERM');
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'ESRCH') {
          process.stderr.write(`[team/runtime] operation failed: ${err}\n`);
        }
      }
    }

    const groupDeadline = Date.now() + Math.max(0, graceMs);
    while (Date.now() < groupDeadline) {
      const groupGone = probeProcessGroupLiveness(processGroupId) === 'gone';
      const descendantsGone = trackedPids.every(isPidGone);
      if (groupGone && descendantsGone) {
        return { terminated: true, forcedKill: false, trackedPids };
      }
      await new Promise((resolve) => setTimeout(resolve, PROMPT_WORKER_EXIT_POLL_MS));
    }

    try {
      process.kill(-processGroupId, 'SIGKILL');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ESRCH') {
        process.stderr.write(`[team/runtime] operation failed: ${err}\n`);
      }
    }
    for (const pid of trackedPids) {
      if (!isPidAlive(pid)) continue;
      try {
        process.kill(pid, 'SIGKILL');
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'ESRCH') {
          process.stderr.write(`[team/runtime] operation failed: ${err}\n`);
        }
      }
    }

    const killDeadline = Date.now() + Math.max(0, killWaitMs);
    while (Date.now() < killDeadline) {
      const groupGone = probeProcessGroupLiveness(processGroupId) === 'gone';
      const descendantsGone = trackedPids.every(isPidGone);
      if (groupGone && descendantsGone) {
        return { terminated: true, forcedKill: true, trackedPids };
      }
      await new Promise((resolve) => setTimeout(resolve, PROMPT_WORKER_EXIT_POLL_MS));
    }

    return {
      terminated: probeProcessGroupLiveness(processGroupId) === 'gone' && trackedPids.every(isPidGone),
      forcedKill: true,
      trackedPids,
    };
  }

  const trackedPids = collectProcessTreePids(rootPid);
  if (trackedPids.length === 0) {
    return {
      terminated: isPidGone(rootPid),
      forcedKill: false,
      trackedPids: [],
    };
  }

  for (const pid of trackedPids) {
    try {
      process.kill(pid, 'SIGTERM');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ESRCH') {
        process.stderr.write(`[team/runtime] operation failed: ${err}\n`);
      }
    }
  }

  if (await waitForTrackedPidsExit(trackedPids, graceMs)) {
    return { terminated: true, forcedKill: false, trackedPids };
  }

  for (const pid of trackedPids) {
    if (!isPidAlive(pid)) continue;
    try {
      process.kill(pid, 'SIGKILL');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ESRCH') {
        process.stderr.write(`[team/runtime] operation failed: ${err}\n`);
      }
    }
  }

  return {
    terminated: await waitForTrackedPidsExit(trackedPids, killWaitMs),
    forcedKill: true,
    trackedPids,
  };
}

type ExactPaneUnavailableProof = Extract<ExactPaneProof, { status: 'unavailable' }>;

type ExactPaneProcessTreeTeardown = {
  terminated: boolean;
  stopped: boolean;
  trackedPids: number[];
  authorizedPanePid?: number;
  proofUnavailable?: ExactPaneUnavailableProof;
  trackedProcessIdentities?: TrackedProcessRecord[];

};

type ExactPaneProcessProbe =
  | { status: 'alive' | 'gone' | 'stopped' | 'unknown' }
  | { status: 'unavailable'; proof: ExactPaneUnavailableProof };

/**
 * Every operating-system effect attributed to an explicit pane must re-read
 * the pane's global row immediately before that effect. A changed/dead row is
 * not a fallback opportunity: it stops this pane's process-tree teardown.
 */
function reproveExactPaneAfterProcessEsrcH(
  paneId: string,
): ExactPaneProcessProbe {
  const proof = readExactPaneProofSync(paneId);
  if (proof.status === 'unavailable') return { status: 'unavailable', proof };
  if (proof.status === 'gone') return { status: 'gone' };
  // ESRCH establishes only that the process was absent. A still-live pane row
  // is not authority to advance the pane lifecycle without an absent reproof.
  return { status: 'stopped' };
}

function signalExactPaneProcess(
  paneId: string,
  authorizedPanePid: number,
  pid: number,
  signal: NodeJS.Signals,
): ExactPaneProcessProbe {
  const proof = readExactPaneProofSync(paneId);
  if (proof.status === 'unavailable') return { status: 'unavailable', proof };
  if (proof.status === 'live' && proof.pid !== authorizedPanePid) return { status: 'stopped' };
  if (proof.status === 'gone') return { status: 'stopped' };
  try {
    process.kill(pid, signal);
    return { status: 'alive' };
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ESRCH'
      ? reproveExactPaneAfterProcessEsrcH(paneId)
      : { status: 'unknown' };
  }
}

function probeExactPaneProcess(
  paneId: string,
  authorizedPanePid: number,
  pid: number,
): ExactPaneProcessProbe {
  const proof = readExactPaneProofSync(paneId);
  if (proof.status === 'unavailable') return { status: 'unavailable', proof };
  if (proof.status === 'live' && proof.pid !== authorizedPanePid) return { status: 'stopped' };
  try {
    process.kill(pid, 0);
    return proof.status === 'gone' ? { status: 'stopped' } : { status: 'alive' };
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ESRCH'
      ? reproveExactPaneAfterProcessEsrcH(paneId)
      : { status: 'unknown' };
  }
}

async function waitForExactPaneTrackedPidsExit(
  paneId: string,
  authorizedPanePid: number,
  pids: readonly number[],
  timeoutMs: number,
): Promise<ExactPaneProcessTreeTeardown> {
  const trackedPids = [...pids];
  const deadline = Date.now() + Math.max(0, timeoutMs);
  do {
    let anyAlive = false;
    for (const pid of trackedPids) {
      const probe = probeExactPaneProcess(paneId, authorizedPanePid, pid);
      if (probe.status === 'unavailable') return { terminated: false, stopped: true, trackedPids, authorizedPanePid, proofUnavailable: probe.proof };
      if (probe.status === 'stopped') return { terminated: false, stopped: true, trackedPids, authorizedPanePid };
      if (probe.status === 'unknown') return { terminated: false, stopped: true, trackedPids, authorizedPanePid };
      if (probe.status === 'alive') anyAlive = true;
    }
    if (!anyAlive) return { terminated: true, stopped: false, trackedPids, authorizedPanePid };
    if (Date.now() >= deadline) break;
    await new Promise((resolve) => setTimeout(resolve, PROMPT_WORKER_EXIT_POLL_MS));
  } while (Date.now() < deadline);

  for (const pid of trackedPids) {
    const probe = probeExactPaneProcess(paneId, authorizedPanePid, pid);
    if (probe.status === 'unavailable') return { terminated: false, stopped: true, trackedPids, authorizedPanePid, proofUnavailable: probe.proof };
    if (probe.status === 'stopped' || probe.status === 'unknown') return { terminated: false, stopped: true, trackedPids, authorizedPanePid };
    if (probe.status === 'alive') return { terminated: false, stopped: false, trackedPids, authorizedPanePid };
  }
  return { terminated: true, stopped: false, trackedPids, authorizedPanePid };
}

async function terminateExactPaneProcessTree(
  paneId: string,
  expectedPanePid?: number,
  graceMs: number = PROMPT_WORKER_SIGTERM_WAIT_MS,
  killWaitMs: number = PROMPT_WORKER_SIGKILL_WAIT_MS,
  authorizePaneEffect?: (paneId: string, pid: number) => boolean,
): Promise<ExactPaneProcessTreeTeardown> {
  const authorization = readExactPaneProofSync(paneId);
  if (authorization.status === 'unavailable') return { terminated: false, stopped: true, trackedPids: [], proofUnavailable: authorization };
  if (authorization.status === 'gone') return { terminated: true, stopped: true, trackedPids: [] };
  if (typeof expectedPanePid === 'number' && authorization.pid !== expectedPanePid) {
    return { terminated: false, stopped: true, trackedPids: [], authorizedPanePid: authorization.pid, proofUnavailable: {
      status: 'unavailable', paneId, reason: 'pane_pid_changed', detail: `expected ${expectedPanePid}, got ${authorization.pid}`,
    } };
  }
  if (authorizePaneEffect && !authorizePaneEffect(paneId, authorization.pid)) {
    return {
      terminated: false,
      stopped: true,
      trackedPids: [],
      authorizedPanePid: authorization.pid,
      proofUnavailable: {
        status: 'unavailable',
        paneId,
        reason: 'pane_pid_changed',
        detail: 'pane owner authorization changed',
      },
    };
  }


  const trackedPids = collectProcessTreePids(authorization.pid);
  if (trackedPids.length === 0) return { terminated: true, stopped: false, trackedPids, authorizedPanePid: authorization.pid };
  // Birth evidence is mandatory for descendant signals. A pane's pinned PID
  // authorizes its root process, but a numeric descendant PID is never enough:
  // its /proc start time must still match immediately before each signal.
  const trackedProcessIdentities = await captureProcessIdentities(trackedPids) ?? undefined;
  const trackedProcessIdentityByPid = new Map(
    (trackedProcessIdentities ?? []).map((identity) => [identity.pid, identity]),
  );
  const revalidateDescendantIdentity = async (pid: number): Promise<boolean> => {
    if (pid === authorization.pid) return true;
    const identity = trackedProcessIdentityByPid.get(pid);
    return identity !== undefined && (await probeProcessIdentity(identity)) === 'same';
  };
  for (const pid of trackedPids) {
    if (authorizePaneEffect && !authorizePaneEffect(paneId, authorization.pid)) {
      return {
        terminated: false,
        stopped: true,
        trackedPids,
        trackedProcessIdentities,
        authorizedPanePid: authorization.pid,
        proofUnavailable: {
          status: 'unavailable',
          paneId,
          reason: 'pane_pid_changed',
          detail: 'pane owner authorization changed',
        },
      };
    }
    if (!await revalidateDescendantIdentity(pid)) {
      return { terminated: false, stopped: true, trackedPids, trackedProcessIdentities, authorizedPanePid: authorization.pid };
    }

    const signal = signalExactPaneProcess(paneId, authorization.pid, pid, 'SIGTERM');
    if (signal.status === 'unavailable') return { terminated: false, stopped: true, trackedPids, trackedProcessIdentities, authorizedPanePid: authorization.pid, proofUnavailable: signal.proof };
    if (signal.status === 'stopped' || signal.status === 'unknown') return { terminated: false, stopped: true, trackedPids, trackedProcessIdentities, authorizedPanePid: authorization.pid };
  }
  const graceful = await waitForExactPaneTrackedPidsExit(paneId, authorization.pid, trackedPids, graceMs);
  if (graceful.terminated || graceful.stopped) return { ...graceful, trackedProcessIdentities };
  for (const pid of trackedPids) {
    const probe = probeExactPaneProcess(paneId, authorization.pid, pid);
    if (probe.status === 'unavailable') return { terminated: false, stopped: true, trackedPids, trackedProcessIdentities, authorizedPanePid: authorization.pid, proofUnavailable: probe.proof };
    if (probe.status === 'stopped') return { terminated: false, stopped: true, trackedPids, trackedProcessIdentities, authorizedPanePid: authorization.pid };
    if (probe.status === 'gone') continue;
    if (authorizePaneEffect && !authorizePaneEffect(paneId, authorization.pid)) {
      return {
        terminated: false,
        stopped: true,
        trackedPids,
        trackedProcessIdentities,
        authorizedPanePid: authorization.pid,
        proofUnavailable: {
          status: 'unavailable',
          paneId,
          reason: 'pane_pid_changed',
          detail: 'pane owner authorization changed',
        },
      };
    }
    if (!await revalidateDescendantIdentity(pid)) {
      return { terminated: false, stopped: true, trackedPids, trackedProcessIdentities, authorizedPanePid: authorization.pid };
    }
    const signal = signalExactPaneProcess(paneId, authorization.pid, pid, 'SIGKILL');
    if (signal.status === 'unavailable') return { terminated: false, stopped: true, trackedPids, trackedProcessIdentities, authorizedPanePid: authorization.pid, proofUnavailable: signal.proof };
    if (signal.status === 'stopped' || signal.status === 'unknown') return { terminated: false, stopped: true, trackedPids, trackedProcessIdentities, authorizedPanePid: authorization.pid };
  }
  return { ...(await waitForExactPaneTrackedPidsExit(paneId, authorization.pid, trackedPids, killWaitMs)), trackedProcessIdentities };
}

type GonePaneDescendantCleanupDebtEntry =
  | {
    pane_id: string;
    authorized_pane_pid: number;
    tracked_processes: TrackedProcessRecord[];

    evidence: string;
  }
  | {
    pane_id: string;
    authorized_pane_pid: number;
    tracked_pids: number[];
    tracked_processes?: TrackedProcessRecord[];

    evidence: 'process_identity_unavailable';
  };

type GonePaneDescendantCleanupDebt = {
  schema_version: 1;
  operation: 'gone_pane_descendant_cleanup';
  entries: GonePaneDescendantCleanupDebtEntry[];
};

function gonePaneDescendantCleanupDebtPath(teamName: string, cwd: string, config?: TeamConfig): string {
  const stateRoot = config?.team_state_root ?? resolveCanonicalTeamStateRoot(resolve(cwd));
  return join(stateRoot, 'team', teamName, '.gone-pane-descendant-cleanup-debt.json');
}

function trackedPidsFromGonePaneDebtEntry(entry: GonePaneDescendantCleanupDebtEntry): number[] {
  return 'tracked_pids' in entry
    ? entry.tracked_pids
    : entry.tracked_processes.map((identity) => identity.pid);
}

async function persistGonePaneDescendantCleanupDebt(params: {
  teamName: string;
  cwd: string;
  config: TeamConfig;
  paneId: string;
  teardown: ExactPaneProcessTreeTeardown;
}): Promise<void> {
  const { teamName, cwd, config, paneId, teardown } = params;
  const unresolvedTrackedPids = teardown.trackedPids.filter((pid) => probePidLiveness(pid) !== 'gone');
  if (unresolvedTrackedPids.length === 0 || typeof teardown.authorizedPanePid !== 'number') return;
  const liveTrackedProcesses = (teardown.trackedProcessIdentities ?? []).filter((identity) => (
    unresolvedTrackedPids.includes(identity.pid)
  ));
  const debtPath = gonePaneDescendantCleanupDebtPath(teamName, cwd, config);
  let prior: GonePaneDescendantCleanupDebt = { schema_version: 1, operation: 'gone_pane_descendant_cleanup', entries: [] };
  try {
    prior = JSON.parse(await readFile(debtPath, 'utf8')) as GonePaneDescendantCleanupDebt;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error('gone_pane_descendant_cleanup_debt_unreadable');
  }
  if (!isValidGonePaneDescendantCleanupDebt(prior)) throw new Error('gone_pane_descendant_cleanup_debt_malformed');

  const priorEntry = prior.entries.find((entry) => entry.pane_id === paneId);
  const entries = prior.entries.filter((entry) => entry.pane_id !== paneId);
  if (liveTrackedProcesses.length !== unresolvedTrackedPids.length) {
    const priorIdentities = priorEntry?.tracked_processes ?? [];

    const identitiesByPid = new Map(priorIdentities.map((identity) => [identity.pid, identity]));
    for (const identity of liveTrackedProcesses) {
      if (!identitiesByPid.has(identity.pid)) identitiesByPid.set(identity.pid, identity);
    }
    entries.push({
      pane_id: paneId,
      authorized_pane_pid: teardown.authorizedPanePid,
      tracked_pids: [...new Set([...(priorEntry ? trackedPidsFromGonePaneDebtEntry(priorEntry) : []), ...unresolvedTrackedPids])],
      ...(identitiesByPid.size > 0 ? { tracked_processes: [...identitiesByPid.values()] } : {}),
      evidence: 'process_identity_unavailable',
    });
  } else {
    entries.push({
      pane_id: paneId,
      authorized_pane_pid: teardown.authorizedPanePid,
      tracked_processes: liveTrackedProcesses,
      evidence: teardown.proofUnavailable
        ? `${teardown.proofUnavailable.reason}:${teardown.proofUnavailable.detail ?? ''}`
        : 'pane_authority_lost_during_descendant_teardown',
    });
  }
  await writeAtomic(debtPath, JSON.stringify({ schema_version: 1, operation: 'gone_pane_descendant_cleanup', entries }, null, 2));
}

const TRACKED_PROCESS_PLATFORMS = new Set<NodeJS.Platform>([
  'aix', 'android', 'darwin', 'freebsd', 'haiku', 'linux', 'openbsd', 'sunos', 'win32', 'cygwin', 'netbsd',
]);
const TRACKED_PROCESS_BIRTH_PATTERN = /^\d+(?:\.\d+)?$/;
const TRACKED_PROCESS_CMDLINE_HASH_PATTERN = /^[a-f0-9]{64}$/;

function isValidSharedProcessIdentity(value: unknown): value is SharedProcessIdentity {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const identity = value as Partial<SharedProcessIdentity>;
  if (Object.keys(identity).some((key) => key !== 'platform' && key !== 'birth' && key !== 'cmdline_hash')) return false;
  return typeof identity.platform === 'string'
    && TRACKED_PROCESS_PLATFORMS.has(identity.platform as NodeJS.Platform)
    && typeof identity.birth === 'string'
    && TRACKED_PROCESS_BIRTH_PATTERN.test(identity.birth)
    && (identity.cmdline_hash === undefined
      || typeof identity.cmdline_hash === 'string' && TRACKED_PROCESS_CMDLINE_HASH_PATTERN.test(identity.cmdline_hash));
}

function isValidProcessIdentity(value: unknown): value is TrackedProcessRecord {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const candidate = value as {
    pid?: unknown;
    start_time?: unknown;
    process_identity?: unknown;
  };
  if (!Number.isSafeInteger(candidate.pid) || (candidate.pid as number) <= 0) return false;
  if ('process_identity' in candidate) return isValidSharedProcessIdentity(candidate.process_identity);
  return typeof candidate.start_time === 'string' && /^[0-9]+$/.test(candidate.start_time);
}


function isValidGonePaneDescendantCleanupDebt(value: unknown): value is GonePaneDescendantCleanupDebt {
  if (typeof value !== 'object' || value === null) return false;
  const debt = value as Partial<GonePaneDescendantCleanupDebt>;
  if (debt.schema_version !== 1 || debt.operation !== 'gone_pane_descendant_cleanup' || !Array.isArray(debt.entries)) return false;
  if (new Set(debt.entries.map((entry) => (entry as { pane_id?: unknown })?.pane_id)).size !== debt.entries.length) return false;
  return debt.entries.every((entry) => {
    if (typeof entry !== 'object' || entry === null) return false;
    const candidate = entry as {
      pane_id?: unknown;
      authorized_pane_pid?: unknown;
      evidence?: unknown;
      tracked_pids?: unknown;
      tracked_processes?: unknown;
    };
    if (typeof candidate.pane_id !== 'string' || !/^%[0-9]+$/.test(candidate.pane_id)
      || !Number.isSafeInteger(candidate.authorized_pane_pid)
      || (candidate.authorized_pane_pid as number) <= 0) return false;
    if (candidate.evidence === 'process_identity_unavailable') {
      const trackedPids = candidate.tracked_pids as number[];
      if (!Array.isArray(candidate.tracked_pids) || candidate.tracked_pids.length === 0
        || trackedPids.some((pid) => !Number.isSafeInteger(pid) || pid <= 0)
        || new Set(trackedPids).size !== trackedPids.length) return false;
      if (candidate.tracked_processes === undefined) return true;
      if (!Array.isArray(candidate.tracked_processes) || !candidate.tracked_processes.every(isValidProcessIdentity)) return false;
      const trackedProcesses = candidate.tracked_processes as TrackedProcessRecord[];

      return trackedProcesses.every((identity) => trackedPids.includes(identity.pid))
        && new Set(trackedProcesses.map((identity) => identity.pid)).size === trackedProcesses.length;
    }
    if (typeof candidate.evidence !== 'string' || candidate.evidence.length === 0
      || candidate.tracked_pids !== undefined
      || !Array.isArray(candidate.tracked_processes) || candidate.tracked_processes.length === 0
      || !candidate.tracked_processes.every(isValidProcessIdentity)) return false;
    const trackedProcesses = candidate.tracked_processes as TrackedProcessRecord[];

    return new Set(trackedProcesses.map((identity) => identity.pid)).size === trackedProcesses.length;

  });
}

async function reconcileGonePaneDescendantCleanupDebt(teamName: string, cwd: string, config?: TeamConfig): Promise<void> {
  const debtPath = gonePaneDescendantCleanupDebtPath(teamName, cwd, config);
  if (!existsSync(debtPath)) return;
  let debt: GonePaneDescendantCleanupDebt;
  try {
    debt = JSON.parse(await readFile(debtPath, 'utf8')) as GonePaneDescendantCleanupDebt;
  } catch {
    throw new Error('gone_pane_descendant_cleanup_debt_unreadable');
  }
  if (!isValidGonePaneDescendantCleanupDebt(debt)) throw new Error('gone_pane_descendant_cleanup_debt_malformed');
  const unresolved: GonePaneDescendantCleanupDebtEntry[] = [];
  for (const entry of debt.entries) {
    if ('tracked_pids' in entry) {
      const trackedProcesses = entry.tracked_processes ?? [];
      const knownIdentities = new Map<number, TrackedProcessRecord>(
        trackedProcesses.map((identity) => [identity.pid, identity]),
      );
      const states: Array<'gone' | 'same' | 'reused_or_unknown'> = await Promise.all(entry.tracked_pids.map((pid: number) => {
        const identity = knownIdentities.get(pid);
        return identity ? probeProcessIdentity(identity) : Promise.resolve(
          probePidLiveness(pid) === 'gone' ? 'gone' as const : 'reused_or_unknown' as const,
        );
      }));
      if (states.some((state: string) => state !== 'gone')) unresolved.push(entry);
      continue;
    }
    const states: Array<'gone' | 'same' | 'reused_or_unknown'> = await Promise.all(entry.tracked_processes.map(probeProcessIdentity));
    if (states.some((state: string) => state !== 'gone')) unresolved.push(entry);
  }
  if (unresolved.length === 0) {
    await removeDurableFile(debtPath);
    return;
  }
  await writeAtomic(debtPath, JSON.stringify({ ...debt, entries: unresolved }, null, 2));
  throw new Error(`gone_pane_descendant_cleanup_debt_unresolved:${unresolved.map((entry) => entry.pane_id).join(',')}`);
}

async function teardownPromptWorker(
  teamName: string,
  workerName: string,
  fallbackPid: number | undefined,
  cwd: string,
  context: 'startup_rollback' | 'shutdown',
): Promise<PromptWorkerTeardownResult> {
  const handle = getPromptWorkerHandle(teamName, workerName);
  const handlePid = handle?.pid;
  const processGroupId = handle?.processGroupId ?? null;
  const pid = (typeof handlePid === 'number' && Number.isFinite(handlePid))
    ? handlePid
    : (Number.isFinite(fallbackPid) && (fallbackPid ?? 0) > 0 ? (fallbackPid as number) : null);

  if (pid === null && processGroupId === null) {
    removePromptWorkerHandle(teamName, workerName);
    return { terminated: true, forcedKill: false, pid: null };
  }

  const teardown = await terminateTrackedProcessTree(pid ?? 0, processGroupId);
  const processGone = processGroupId
    ? probeProcessGroupLiveness(processGroupId) === 'gone'
    : isPidGone(pid!);
  if (teardown.terminated && processGone) {
    removePromptWorkerHandle(teamName, workerName);
    return { terminated: true, forcedKill: teardown.forcedKill, pid };
  }

  await appendTeamEvent(
    teamName,
    {
      type: 'worker_stopped',
      worker: workerName,
      reason: `prompt_force_kill:${context}:pid=${pid}`,
    },
    cwd,
  ).catch(() => {});
  await appendTeamEvent(
    teamName,
    {
      type: 'worker_stopped',
      worker: workerName,
      reason: `prompt_teardown_failed:${context}:pid=${pid}`,
    },
    cwd,
  ).catch(() => {});
  return {
    terminated: false,
    forcedKill: teardown.forcedKill,
    pid,
    error: 'still_alive_after_sigkill',
  };
}

function isPromptWorkerAlive(config: TeamConfig, worker: WorkerInfo): boolean {
  const handle = getPromptWorkerHandle(config.name, worker.name);
  if (handle?.child.exitCode === null && !handle.child.killed) return true;
  if (handle?.processGroupId && probeProcessGroupLiveness(handle.processGroupId) !== 'gone') return true;
  if (process.platform !== 'win32' && probeProcessGroupLiveness(worker.pid as number) !== 'gone') return true;
  return probePidLiveness(worker.pid as number) !== 'gone';
}

export { TEAM_LOW_COMPLEXITY_DEFAULT_MODEL };

export { resolveCanonicalTeamStateRoot };

function spawnPromptWorker(
  teamName: string,
  workerName: string,
  workerIndex: number,
  workerCwd: string,
  launchArgs: string[],
  workerEnv: Record<string, string>,
  workerCli: 'codex' | 'claude' | 'gemini',
  initialPrompt?: string,
  workerRole?: string,
): ChildProcessByStdio<Writable, null, null> {
  const processSpec = buildWorkerProcessLaunchSpec(
    teamName,
    workerIndex,
    launchArgs,
    workerCwd,
    workerEnv,
    workerCli,
    initialPrompt,
    workerRole,
  );
  const childEnv = scrubTeamWorkerHudOwnershipEnv({ ...process.env, ...processSpec.env });
  // Prompt workers are external CLI processes, not in-process runtime code.
  // Keeping c8's NODE_V8_COVERAGE in their environment makes coverage runs
  // track long-lived fake worker descendants and can keep node --test alive
  // after the runtime test itself has completed.
  delete childEnv.NODE_V8_COVERAGE;

  const child = spawn(
    processSpec.command,
    processSpec.args,
    {
      cwd: workerCwd,
      detached: process.platform !== 'win32',
      env: childEnv,
      stdio: ['pipe', 'ignore', 'ignore'],
    },
  );
  registerPromptWorkerHandle(teamName, workerName, child);
  return child;
}

export function resolveWorkerLaunchArgsFromEnv(
  env: NodeJS.ProcessEnv,
  agentType: string,
  inheritedLeaderModel?: string,
  preferredReasoning?: TeamReasoningEffort,
  workerCliOverride?: TeamWorkerCli,
): string[] {
  const inheritedFromEnv = typeof env[TEAM_WORKER_INHERITED_MODEL_ENV] === 'string'
    ? env[TEAM_WORKER_INHERITED_MODEL_ENV]?.trim()
    : undefined;
  const effectiveInheritedModel = typeof inheritedLeaderModel === 'string' && inheritedLeaderModel.trim() !== ''
    ? inheritedLeaderModel.trim()
    : inheritedFromEnv;
  const inheritedArgs = effectiveInheritedModel
    ? ['--model', effectiveInheritedModel]
    : [];
  const fallbackModel = resolveAgentDefaultModel(agentType, env.CODEX_HOME);
  const diagnostics = resolveTeamWorkerLaunchDiagnostics({
    existingRaw: env.OMX_TEAM_WORKER_LAUNCH_ARGS,
    inheritedArgs,
    fallbackModel,
    preferredReasoning,
    honorRoleModel: shouldHonorAgentRoleModel(agentType, env.CODEX_HOME),
    requestedAgentType: agentType,
  });

  const resolved = diagnostics.actualLaunchArgs;
  const resolvedModel = diagnostics.actualModel ?? diagnostics.requestedDefaultModel ?? 'default';
  const thinkingLevel = diagnostics.actualReasoning ?? 'none';
  const source = diagnostics.reasoningSource === 'none'
    ? 'none/default-none'
    : diagnostics.reasoningSource;
  const modelSource = diagnostics.modelSource;
  const inheritedParentModel = diagnostics.inheritedParentModel ? 'yes' : 'no';
  const requestedRole = diagnostics.requestedAgentType ?? 'unknown';
  const requestedDefaultModel = diagnostics.requestedDefaultModel ?? 'none';
  const requestedDefaultReasoning = diagnostics.requestedDefaultReasoning ?? 'none';
  const effectiveWorkerCli = workerCliOverride ?? resolveEffectiveWorkerCliForStartupLog(resolved, env);
  if (effectiveWorkerCli === 'claude') {
    console.log('[omx:team] worker startup resolution: model=claude source=local-settings');
  } else if (effectiveWorkerCli === 'gemini') {
    console.log('[omx:team] worker startup resolution: model=gemini source=local-settings');
  } else {
    console.log(`[omx:team] worker startup resolution: requested_role=${requestedRole} requested_default_model=${requestedDefaultModel} requested_default_reasoning=${requestedDefaultReasoning} actual_model=${resolvedModel} thinking_level=${thinkingLevel} model_source=${modelSource} reasoning_source=${source} inherited_parent_model=${inheritedParentModel}`);
  }

  return resolved;
}

function resolveEffectiveWorkerCliForStartupLog(
  resolvedLaunchArgs: string[],
  env: NodeJS.ProcessEnv,
): 'codex' | 'claude' | 'gemini' {
  const rawCliMap = String(env.OMX_TEAM_WORKER_CLI_MAP ?? '').trim();
  if (rawCliMap !== '') {
    const entries = rawCliMap
      .split(',')
      .map((entry) => entry.trim().toLowerCase())
      .filter((entry) => entry.length > 0);
    if (entries.length > 0) {
      const autoCli = resolveTeamWorkerCli(resolvedLaunchArgs, {
        ...env,
        OMX_TEAM_WORKER_CLI: 'auto',
      });
      const resolvedMap = entries.map((entry): 'codex' | 'claude' | 'gemini' | null => {
        if (entry === 'auto') return autoCli;
        if (entry === 'codex' || entry === 'claude' || entry === 'gemini') return entry;
        return null;
      });
      if (resolvedMap.every((entry) => entry === 'claude')) return 'claude';
      if (resolvedMap.every((entry) => entry === 'gemini')) return 'gemini';
      if (resolvedMap.some((entry) => entry === 'codex')) return 'codex';
    }
  }

  return resolveTeamWorkerCli(resolvedLaunchArgs, env);
}

interface WorkerLaunchPolicyPlan {
  readonly workerName: string;
  readonly workerRole: string;
  readonly taskRoles: readonly string[];
  readonly preferredReasoning: TeamReasoningEffort | undefined;
  readonly workerLaunchArgs: readonly string[];
  readonly workerCli: TeamWorkerCli;
}

function buildWorkerLaunchPolicyPlan(params: {
  workerCount: number;
  tasks: ReadonlyArray<{ owner?: string; role?: string }>;
  agentType: string;
  launchEnv: NodeJS.ProcessEnv;
  codexHomeOverride?: string;
}): readonly WorkerLaunchPolicyPlan[] {
  const plans: WorkerLaunchPolicyPlan[] = [];

  for (let workerIndex = 1; workerIndex <= params.workerCount; workerIndex++) {
    const workerName = `worker-${workerIndex}`;
    const taskRoles = params.tasks
      .filter((task) => task.owner === workerName)
      .map((task) => task.role)
      .filter((role): role is string => Boolean(role));
    const uniqueTaskRoles = [...new Set(taskRoles)];
    const workerRole = taskRoles.length > 0 && uniqueTaskRoles.length === 1
      ? taskRoles[0]!
      : params.agentType;
    const preferredReasoning = resolveAgentReasoningEffort(workerRole, params.codexHomeOverride)
      ?? resolveAgentReasoningEffort(params.agentType, params.codexHomeOverride);
    const workerLaunchArgs = resolveWorkerLaunchArgsFromEnv(
      params.launchEnv,
      workerRole,
      undefined,
      preferredReasoning,
    );
    const workerCli = resolveTeamWorkerCliForResolvedLaunchArgs(
      workerIndex,
      params.workerCount,
      workerLaunchArgs,
      params.launchEnv,
    );

    plans.push(Object.freeze({
      workerName,
      workerRole,
      taskRoles: Object.freeze(uniqueTaskRoles),
      preferredReasoning,
      workerLaunchArgs: Object.freeze([...workerLaunchArgs]),
      workerCli,
    }));
  }

  return Object.freeze(plans);
}


async function writeDecompositionArtifacts(
  teamName: string,
  cwd: string,
  metadata: TeamDecompositionMetadata,
): Promise<void> {
  const root = join(resolveCanonicalTeamStateRoot(cwd), 'team', teamName);
  await mkdir(root, { recursive: true });
  await writeFile(join(root, 'decomposition-report.json'), JSON.stringify(metadata, null, 2), 'utf8');

  const manifest = await readTeamManifestV2(teamName, cwd);
  if (manifest) {
    await writeTeamManifestV2State({ ...manifest, team_decomposition: { ...metadata } }, cwd);
  }
}

/**
 * Start a new team: init state, create tmux session, bootstrap workers.
 */

export type StartupAttemptResult =
  | { ok: true; workerIndex: number; workerName: string }
  | { ok: false; workerIndex: number; workerName: string; error: Error };

export interface StartupAttemptDescriptor {
  workerIndex: number;
  workerName: string;
  attempt: Promise<StartupAttemptResult>;
}

export async function settleStartupAttemptResults(
  attempts: readonly StartupAttemptDescriptor[],
): Promise<StartupAttemptResult[]> {
  const settled = await Promise.allSettled(attempts.map((attempt) => attempt.attempt));
  return settled.map((result, index) => {
    if (result.status === 'fulfilled') return result.value;
    const descriptor = attempts[index];
    const workerIndex = descriptor?.workerIndex ?? index + 1;
    const workerName = descriptor?.workerName ?? `worker-${workerIndex}`;
    const error = result.reason instanceof Error ? result.reason : new Error(String(result.reason));
    return { ok: false, workerIndex, workerName, error };
  });
}


export async function startTeam(
  teamName: string,
  task: string,
  agentType: string,
  workerCount: number,
  tasks: Array<{ subject: string; description: string; owner?: string; blocked_by?: string[]; depends_on?: string[]; symbolic_depends_on?: string[]; role?: string; delegation?: TeamTask['delegation']; coordination?: TeamTask['coordination']; requires_code_change?: boolean; filePaths?: string[]; domains?: string[]; lane?: string; allocation_reason?: string; symbolic_id?: string }>,
  cwd: string,
  options: TeamStartOptions = {},
): Promise<TeamRuntime> {
  const leaderCwd = resolve(cwd);
  const codexHomeOverride = typeof options.codexHomeOverride === 'string' && options.codexHomeOverride.trim() !== ''
    ? options.codexHomeOverride.trim()
    : (typeof process.env.CODEX_HOME === 'string' && process.env.CODEX_HOME.trim() !== ''
        ? process.env.CODEX_HOME.trim()
        : undefined);
  const launchEnv = {
    ...process.env,
    ...(codexHomeOverride ? { CODEX_HOME: codexHomeOverride } : {}),
  };
  const workerLaunchMode = resolveTeamWorkerLaunchMode(launchEnv);
  // Issue #3629: codexHomeOverride may be undefined for project-scope
  // leaders — teamCommand exports only child-exportable homes. Workers then
  // resolve project scope (and credential provenance) in their own process.
  // Model/reasoning lookups fall back to env.CODEX_HOME (explicit) or the
  // default Codex home, matching what a standalone worker launch would read.

  await assertNestedTeamAllowed(leaderCwd);
  const effectiveWorktreeMode = resolveEffectiveTeamWorktreeMode(leaderCwd, options.worktreeMode);
  const displayName = sanitizeTeamName(teamName);
  const displayMode = workerLaunchMode === 'interactive' ? 'split_pane' : 'auto';
  const rawIdentityScope = resolveTeamIdentityScope(launchEnv);
  const resolvedLeaderSessionId = await resolveLeaderSessionId(leaderCwd, launchEnv);
  const identityScope = rawIdentityScope.source === 'run-id'
    ? (resolvedLeaderSessionId
      ? { ...rawIdentityScope, sessionId: resolvedLeaderSessionId, runId: '' }
      : {
        ...rawIdentityScope,
        // Prompt-mode starts can run outside tmux/native session metadata. A fresh
        // random run id would give every start a new leader identity and bypass
        // one-active-team protection, so scope that fallback to the leader cwd.
        runId: `cwd:${leaderCwd}`,
      })
    : rawIdentityScope;
  const sanitized = buildInternalTeamName(displayName, identityScope);
  const leaderSessionId = identityScope.sessionId || identityScope.paneId || identityScope.tmuxTarget || identityScope.runId;
  const existingStartupConfig = await readTeamConfig(sanitized, leaderCwd);
  await reconcileGonePaneDescendantCleanupDebt(sanitized, leaderCwd, existingStartupConfig ?? undefined);

  await assertTeamStartupIsNonDestructive(sanitized, leaderCwd, leaderSessionId);
  if (displayName !== sanitized) {
    await assertTeamStartupIsNonDestructive(displayName, leaderCwd, leaderSessionId);
  }

  const teamStateRoot = resolveCanonicalTeamStateRoot(leaderCwd);
  const requestedApprovedExecution = normalizeApprovedTeamExecutionBinding(options.approvedExecution);
  const requestedApprovedExecutionOutcome = requestedApprovedExecution
    ? readApprovedTeamExecutionHintOutcomeFromBinding(leaderCwd, requestedApprovedExecution)
    : null;
  if (requestedApprovedExecution && requestedApprovedExecutionOutcome?.status === 'ambiguous') {
    throw new Error(
      `approved_execution_binding_ambiguous:${requestedApprovedExecution.prd_path}:${requestedApprovedExecution.task}`,
    );
  }
  const selectedApprovedExecutionHint = requestedApprovedExecutionOutcome?.status === 'resolved'
    ? requestedApprovedExecutionOutcome.approvedHint
    : null;
  if (requestedApprovedExecution && !selectedApprovedExecutionHint) {
    throw new Error(
      `approved_execution_binding_stale:${requestedApprovedExecution.prd_path}:${requestedApprovedExecution.task}`,
    );
  }
  const approvedExecution = selectedApprovedExecutionHint
    ? buildApprovedTeamExecutionBinding(selectedApprovedExecutionHint)
    : null;
  const explicitUltragoalLinkedTeam = isExplicitUltragoalLinkedTeam(
    task,
    requestedApprovedExecution ?? approvedExecution,
    selectedApprovedExecutionHint,
  );
  const ultragoalOutcome = await resolveLeaderOwnedUltragoalContextOutcome(leaderCwd);
  if (explicitUltragoalLinkedTeam && ultragoalOutcome.status !== 'valid') {
    throw new Error(`invalid_ultragoal_team_context:${ultragoalOutcome.warning?.message ?? ultragoalOutcome.status}`);
  }
  const ultragoalContext = ultragoalOutcome.status === 'valid' ? ultragoalOutcome.context : null;
  const approvedContextSection = joinContextSections(
    buildApprovedTeamHandoffSection(selectedApprovedExecutionHint),
    renderLeaderOwnedUltragoalContextSection(ultragoalContext),
  );
  const activeWorktreeMode: 'detached' | 'named' | null =
    effectiveWorktreeMode.enabled
      ? (effectiveWorktreeMode.detached ? 'detached' : 'named')
      : null;
  const workspaceMode: 'single' | 'worktree' = activeWorktreeMode ? 'worktree' : 'single';
  const workerWorkspaceByName = new Map<string, {
    cwd: string;
    worktreeRepoRoot?: string;
    worktreePath?: string;
    worktreeBranch?: string;
    worktreeDetached?: boolean;
    worktreeCreated?: boolean;
  }>();
  const provisionedWorktrees: Array<EnsureWorktreeResult | { enabled: false }> = [];
  for (let i = 1; i <= workerCount; i++) {
    workerWorkspaceByName.set(`worker-${i}`, { cwd: leaderCwd });
  }
  if (activeWorktreeMode) {
    assertCleanLeaderWorkspaceForWorkerWorktrees(leaderCwd);
  }

  const workerLaunchPolicyPlan = buildWorkerLaunchPolicyPlan({
    workerCount,
    tasks,
    agentType,
    launchEnv,
    codexHomeOverride,
  });
  for (const workerLaunchPolicy of workerLaunchPolicyPlan) {
    assertTeamWorkerCliPolicyCompatibility(
      workerLaunchPolicy.workerCli,
      [...workerLaunchPolicy.workerLaunchArgs],
    );
  }
  if (workerLaunchMode === 'prompt') {
    assertPromptModeWorkerCliSupported(
      workerLaunchPolicyPlan.map((workerLaunchPolicy) => workerLaunchPolicy.workerCli),
      launchEnv,
    );
  }
  if (workerLaunchMode === 'herdr') {
    if (!(await isHerdrBinaryCallable())) {
      throw new Error('Team mode herdr backend requires the herdr binary. Install from https://herdr.dev (curl -fsSL https://herdr.dev/install.sh | sh, or brew install herdr) and retry.');
    }
  } else if (workerLaunchMode === 'interactive') {
    if (!isTmuxAvailable()) {
      throw new Error('Team mode requires tmux. Install with: apt install tmux / brew install tmux');
    }
    if (!hasCurrentTmuxClientContext()) {
      throw new Error('Team mode requires running inside tmux current leader pane');
    }
  }

  await detectAndCleanStaleTeam(sanitized, leaderCwd, workerCount, options.confirmStaleCleanup);

  if (activeWorktreeMode) {
    for (let i = 1; i <= workerCount; i++) {
      const workerName = `worker-${i}`;
      const planned = planWorktreeTarget({
        cwd: leaderCwd,
        scope: 'team',
        mode: effectiveWorktreeMode,
        teamName: sanitized,
        workerName,
      });
      const ensured = ensureWorktree(planned);
      provisionedWorktrees.push(ensured);
      if (ensured.enabled) {
        workerWorkspaceByName.set(workerName, {
          cwd: ensured.worktreePath,
          worktreeRepoRoot: ensured.repoRoot,
          worktreePath: ensured.worktreePath,
          worktreeBranch: ensured.branchName ?? undefined,
          worktreeDetached: ensured.detached,
          worktreeCreated: ensured.created,
        });
      }
    }
  }

  // 2. Team name is already sanitized above.
  let sessionName = `omx-team-${sanitized}`;
  const overlay = generateWorkerOverlay(sanitized);
  let workerInstructionsPath: string | null = null;
  let sessionCreated = false;
  const createdWorkerPaneIds: string[] = [];
  let createdLeaderPaneId: string | undefined;
  // A returned interactive session has successfully tagged these panes. Rollback
  // must retain that ownership authorization through its final kill proof.
  const startupTaggedPaneOwnerIds = new Map<string, string>();
  const authorizeStartupRollbackPaneEffect = (paneId: string): boolean => {
    const expectedOwnerId = startupTaggedPaneOwnerIds.get(paneId);
    if (!expectedOwnerId) return true;
    const currentOwner = readPaneTeamOwnerTagResult(paneId);
    return currentOwner.status === 'value' && currentOwner.value === expectedOwnerId;
  };


  let config: TeamConfig | null = null;
  // Only transport/debt fields belong to startup after workers can execute.
  const persistStartupTransport = async (): Promise<void> => {
    const startup = config;
    if (!startup) throw new Error(`team_config_missing:${sanitized}`);
    config = await withTeamTaskMembershipBarrier(sanitized, leaderCwd, async () => {
      const current = await readTeamConfig(sanitized, leaderCwd);
      if (!current) throw new Error(`team_config_missing:${sanitized}`);
      current.tmux_session = startup.tmux_session;
      current.tmux_session_id = startup.tmux_session_id;
      current.tmux_session_created = startup.tmux_session_created;
      current.tmux_pane_owner_id = startup.tmux_pane_owner_id;
      current.leader_pane_id = startup.leader_pane_id;
      current.leader_pane_pid = startup.leader_pane_pid;
      current.hud_pane_id = startup.hud_pane_id;
      current.hud_pane_pid = startup.hud_pane_pid;
      current.resize_hook_name = startup.resize_hook_name;
      current.resize_hook_target = startup.resize_hook_target;
      current.startup_cleanup_panes = startup.startup_cleanup_panes;
      current.workers = current.workers.flatMap((worker) => {
        const transport = startup.workers.find((candidate) => candidate.name === worker.name);
        return transport ? [{ ...worker, pane_id: transport.pane_id, pid: transport.pid }]
          : worker.index <= workerCount ? [] : [worker];
      });
      current.worker_count = current.workers.length;
      await saveTeamConfig(current, leaderCwd);
      return current;
    });
  };
  const workerPaneIds = Array.from({ length: workerCount }, () => undefined as string | undefined);
  const workerReadyTimeoutMs = resolveWorkerReadyTimeoutMs(launchEnv);
  const workerStartupEvidenceTimeoutMs = resolveWorkerStartupEvidenceTimeoutMs(
    launchEnv,
    workerReadyTimeoutMs,
  );
  const startupDispatchRetries = resolveStartupDispatchRetries(launchEnv);
  const startupRetryDelayS = resolveStartupDispatchRetryDelayS(launchEnv);
  const skipWorkerReadyWait = shouldSkipWorkerReadyWait(launchEnv);

  try {
    // 3. Init state directory + config
    config = await initTeamState(
      sanitized,
      task,
      agentType,
      workerCount,
      leaderCwd,
      DEFAULT_MAX_WORKERS,
      {
        ...launchEnv,
        OMX_SESSION_ID: leaderSessionId,
        OMX_TEAM_DISPLAY_MODE: displayMode,
        OMX_TEAM_WORKER_LAUNCH_MODE: workerLaunchMode,
      },
      {
        leader_cwd: leaderCwd,
        team_state_root: teamStateRoot,
        workspace_mode: workspaceMode,
        display_name: displayName,
        requested_name: displayName,
        identity_source: identityScope.source,
        worktree_mode: effectiveWorktreeMode,
      },
      'default',
    );
    if (!config) {
      throw new Error('failed to initialize team config');
    }
    config.leader_cwd = leaderCwd;
    config.team_state_root = teamStateRoot;
    config.workspace_mode = workspaceMode;
    config.display_name = displayName;
    config.requested_name = displayName;
    config.identity_source = identityScope.source;
    config.worktree_mode = effectiveWorktreeMode;
    await writePersistedApprovedTeamExecutionBinding(
      sanitized,
      leaderCwd,
      approvedExecution,
      teamStateRoot,
    );
    await writePersistedTeamUltragoalContext(
      sanitized,
      leaderCwd,
      ultragoalContext,
      teamStateRoot,
    );

    // 4. Create tasks. Repo-aware DAG dependencies are symbolic until the
    // state layer returns concrete task IDs, so create those tasks dependency
    // free and patch runtime dependency fields after ID assignment.
    const coordinationPlans = synthesizeCoordinationPlans(tasks.map((task) => ({
      ...task,
      depends_on: task.depends_on ?? task.blocked_by ?? task.symbolic_depends_on,
    })));
    const createdTasks: TeamTask[] = [];
    for (const [taskIndex, t] of tasks.entries()) {
      const hasSymbolicDagIdentity = Boolean(t.symbolic_id);
      const created = await createStateTask(sanitized, {
        subject: t.subject,
        description: t.description,
        status: 'pending',
        owner: t.owner,
        blocked_by: hasSymbolicDagIdentity ? undefined : t.blocked_by ?? t.depends_on,
        depends_on: hasSymbolicDagIdentity ? undefined : t.depends_on ?? t.blocked_by,
        role: t.role,
        delegation: t.delegation ?? synthesizeDelegationPlan(t),
        coordination: t.coordination
          ? { ...t.coordination, source: 'explicit' }
          : coordinationPlans[taskIndex] ?? synthesizeCoordinationPlan(t),
        requires_code_change: t.requires_code_change,
        filePaths: t.filePaths,
        domains: t.domains,
        lane: t.lane,
        allocation_reason: t.allocation_reason,
      }, leaderCwd);
      createdTasks.push(created);
    }

    const effectiveDecompositionMetadata = options.decompositionMetadata
      ? remapRepoAwareDecompositionMetadataToCreatedTasks(options.decompositionMetadata, tasks, createdTasks)
      : undefined;
    const nodeIdToTaskId = effectiveDecompositionMetadata?.node_id_to_task_id ?? {};
    for (let index = 0; index < tasks.length; index += 1) {
      const planned = tasks[index];
      if (!planned?.symbolic_id) continue;
      const created = createdTasks[index];
      if (!created) continue;
      const symbolicDeps = planned.symbolic_depends_on
        ?? effectiveDecompositionMetadata?.node_dependencies?.[planned.symbolic_id]
        ?? [];
      const concreteDeps = symbolicDeps.map((dep) => nodeIdToTaskId[dep]).filter(Boolean);
      if (concreteDeps.length === 0) continue;
      await updateTask(sanitized, created.id, {
        blocked_by: concreteDeps,
        depends_on: concreteDeps,
      }, leaderCwd);
    }

    // 5. Write team-scoped worker instructions file only for single-workspace mode.
    if (workspaceMode !== 'worktree') {
      workerInstructionsPath = await writeTeamWorkerInstructionsFile(sanitized, leaderCwd, overlay);
      setTeamModelInstructionsFile(sanitized, workerInstructionsPath);
    }

    const allTasks = await listTasks(sanitized, leaderCwd);
    if (effectiveDecompositionMetadata) {
      await writeDecompositionArtifacts(sanitized, leaderCwd, effectiveDecompositionMetadata);
    }
    const workerBootstrapPlans = [] as Array<{
      workerName: string;
      workerWorkspace: {
        cwd: string;
        worktreeRepoRoot?: string;
        worktreePath?: string;
        worktreeBranch?: string;
        worktreeDetached?: boolean;
        worktreeCreated?: boolean;
      };
      workerTasks: TeamTask[];
      workerRole: string;
      rolePromptContent: string | null;
      instructionsFilePath: string;
      inbox: string;
      trigger: string;
      triggerIntent: TeamReminderIntent;
      initialPrompt?: string;
      workerLaunchArgs: readonly string[];
      workerCli: TeamWorkerCli;
      toolContext: ReturnType<typeof resolveWorktreeToolContext>;
    }>;

    for (let i = 1; i <= workerCount; i++) {
      const workerLaunchPolicy = workerLaunchPolicyPlan[i - 1];
      if (!workerLaunchPolicy) {
        throw new Error(`missing worker launch policy for worker-${i}`);
      }
      const workerName = workerLaunchPolicy.workerName;
      const workerWorkspace = workerWorkspaceByName.get(workerName) ?? { cwd: leaderCwd };
      const workerTasks = allTasks.filter(t => t.owner === workerName);
      const runtimeRole = workerLaunchPolicy.workerRole;
      const rawRolePromptContent = await loadRolePrompt(runtimeRole, join(leaderCwd, '.codex', 'prompts'))
        ?? await loadRolePrompt(runtimeRole, codexPromptsDir());
      const workerLaunchArgs = workerLaunchPolicy.workerLaunchArgs;
      const workerCli = workerLaunchPolicy.workerCli;
      const resolvedWorkerModel = parseTeamWorkerLaunchArgs([...workerLaunchArgs]).modelOverride ?? undefined;
      const rolePromptContent = rawRolePromptContent
        ? composeRoleInstructionsForRole(runtimeRole, rawRolePromptContent, resolvedWorkerModel)
        : null;
      const workerWorktreePath = workerWorkspace.worktreePath ?? undefined;
      const toolContext = resolveWorktreeToolContext({
        cwd: workerWorkspace.cwd,
        scope: 'team',
        repoRoot: workerWorkspace.worktreeRepoRoot ?? leaderCwd,
        worktreeRoot: workerWorkspace.worktreePath ?? workerWorkspace.cwd,
        env: launchEnv,
      });
      const fallbackInstructionsPath = workerInstructionsPath ?? join(leaderCwd, 'AGENTS.md');
      const instructionsFilePath = workerWorktreePath
        ? await writeWorkerWorktreeRootAgentsFile({
          teamName: sanitized,
          workerName,
          workerRole: runtimeRole,
          rolePromptContent: rolePromptContent ?? "",
          teamStateRoot,
          leaderCwd,
          worktreePath: workerWorktreePath,
          toolContext,
        })
        : rolePromptContent
          ? await writeWorkerRoleInstructionsFile(sanitized, workerName, leaderCwd, fallbackInstructionsPath, runtimeRole, rolePromptContent)
          : fallbackInstructionsPath;
      const inbox = generateInitialInbox(workerName, sanitized, agentType, workerTasks, {
        teamStateRoot,
        leaderCwd,
        workerRole: runtimeRole,
        rolePromptContent: rawRolePromptContent ?? undefined,
        worktreeRootAgentsCanonical: Boolean(workerWorkspace.worktreePath),
        taskHints: effectiveDecompositionMetadata?.task_hints,
        standingDirectives: (await readDirectiveLines(leaderCwd)).join('\n'),
        approvedContextSection,
        approvedContextSummary: approvedContextSection
          ? undefined
          : effectiveDecompositionMetadata?.approved_context_summary,
        workerGoalInstruction: buildTeamWorkerGoalInstruction(sanitized, workerName, workerTasks, { teamStateRoot }),
      });
      const triggerDirective = buildTriggerDirective(
        workerName,
        sanitized,
        resolveInstructionStateRoot(workerWorkspace.worktreePath),
      );
      const trigger = triggerDirective.text;
      const initialPrompt = workerCli === 'gemini' ? trigger : undefined;
      if (initialPrompt) {
        await writeWorkerInbox(sanitized, workerName, inbox, leaderCwd);
      }
      workerBootstrapPlans.push({
        workerName,
        workerWorkspace,
        workerTasks,
        workerRole: runtimeRole,
        rolePromptContent,
        instructionsFilePath,
        inbox,
        trigger,
        triggerIntent: triggerDirective.intent,
        initialPrompt,
        workerLaunchArgs,
        workerCli,
        toolContext,
      });
    }

    const workerStartups = workerBootstrapPlans.map((plan) => {
      const env: Record<string, string> = {
        [TEAM_STATE_ROOT_ENV]: teamStateRoot,
        [TEAM_LEADER_CWD_ENV]: leaderCwd,
        [MODEL_INSTRUCTIONS_FILE_ENV]: plan.instructionsFilePath,
        OMX_TEAM_DISPLAY_NAME: displayName,
        // Issue #3629: prompt-mode workers are direct codex children and do
        // read this CODEX_HOME. It is the child-export value: unset for
        // project-scope leaders (codex then uses the caller's own home, the
        // same credentials a plain `codex` run would use) and explicit
        // CODEX_HOME passthrough otherwise.
        ...(codexHomeOverride ? { CODEX_HOME: codexHomeOverride } : {}),
        ...worktreeToolContextEnv(plan.toolContext),
      };
      if (plan.workerWorkspace.worktreePath) {
        env.OMX_TEAM_WORKTREE_PATH = plan.workerWorkspace.worktreePath;
      }
      if (plan.workerWorkspace.worktreeBranch) {
        env.OMX_TEAM_WORKTREE_BRANCH = plan.workerWorkspace.worktreeBranch;
      }
      if (typeof plan.workerWorkspace.worktreeDetached === 'boolean') {
        env.OMX_TEAM_WORKTREE_DETACHED = plan.workerWorkspace.worktreeDetached ? '1' : '0';
      }
      return {
        cwd: plan.workerWorkspace.cwd,
        env,
        initialPrompt: plan.initialPrompt,
        launchArgs: [...plan.workerLaunchArgs],
        workerCli: plan.workerCli,
        workerRole: plan.workerRole,
      };
    });


    const materializeWorkerStartupIdentity = async (
      bootstrapPlan: typeof workerBootstrapPlans[number],
      workerIndex: number,
      paneId: string | undefined,
    ): Promise<void> => {
      const workerWorkspace = bootstrapPlan.workerWorkspace;
      const identity: WorkerInfo = {
        name: bootstrapPlan.workerName,
        index: workerIndex,
        role: bootstrapPlan.workerRole,
        worker_cli: bootstrapPlan.workerCli,
        assigned_tasks: config?.workers[workerIndex - 1]?.assigned_tasks ?? [],
        working_dir: workerWorkspace.cwd,
        worktree_repo_root: workerWorkspace.worktreeRepoRoot,
        worktree_path: workerWorkspace.worktreePath,
        worktree_branch: workerWorkspace.worktreeBranch,
        worktree_detached: workerWorkspace.worktreeDetached,
        worktree_created: workerWorkspace.worktreeCreated,
        team_state_root: teamStateRoot,
      };

      const persistedPanePid = config?.workers[workerIndex - 1]?.pid;
      if (workerLaunchMode === 'interactive' && paneId) {
        if (typeof persistedPanePid !== 'number' || !Number.isSafeInteger(persistedPanePid) || persistedPanePid <= 0) {
          throw new Error(`startup_worker_pane_pid_unavailable:${paneId}`);
        }
        const paneProof = readExactPaneProofSync(paneId);
        if (paneProof.status !== 'live' || paneProof.pid !== persistedPanePid) {
          throw new Error(`startup_worker_pane_identity_changed:${paneId}`);
        }
        identity.pid = persistedPanePid;
      } else if (typeof persistedPanePid === 'number') {
        identity.pid = persistedPanePid;
      }

      if (paneId) identity.pane_id = paneId;

      if (config?.workers[workerIndex - 1]) {
        config.workers[workerIndex - 1].pid = identity.pid;
        config.workers[workerIndex - 1].pane_id = paneId;
        config.workers[workerIndex - 1].role = bootstrapPlan.workerRole;
        config.workers[workerIndex - 1].worker_cli = bootstrapPlan.workerCli;
        config.workers[workerIndex - 1].working_dir = workerWorkspace.cwd;
        config.workers[workerIndex - 1].worktree_repo_root = workerWorkspace.worktreeRepoRoot;
        config.workers[workerIndex - 1].worktree_path = workerWorkspace.worktreePath;
        config.workers[workerIndex - 1].worktree_branch = workerWorkspace.worktreeBranch;
        config.workers[workerIndex - 1].worktree_detached = workerWorkspace.worktreeDetached;
        config.workers[workerIndex - 1].worktree_created = workerWorkspace.worktreeCreated;
        config.workers[workerIndex - 1].team_state_root = teamStateRoot;
      }

      await writeWorkerIdentity(sanitized, bootstrapPlan.workerName, identity, leaderCwd);
    };

    // 6. Create worker runtime (interactive tmux panes or prompt-mode child processes)
    await writeTeamPreflightContextPacket({
      teamName: sanitized,
      displayName,
      teamStateRoot,
      leaderCwd,
      task,
      workerCount,
      workerBootstrapPlans,
      approvedExecution,
      ultragoalOutcome,
    });
    await cleanupTeamWorkerLaunchOrphanedMcpProcesses({
      cleanup: options.cleanupLaunchOrphanedMcpProcesses,
      writeWarning: options.writeCleanupWarning,
    });
    const startupTiming = createStartupTimingRecorder(sanitized, leaderCwd);
    // For herdr mode, all workers are ready after createHerdrTeam returns.
    // For interactive/prompt modes, readiness is determined per-worker.
    let herdrTeamReady = false;
    let workerStartupArgs: ReadonlyArray<ReadonlyArray<string>> | undefined;

    // Initial prompts can execute during pane/process creation, before it returns.
    config = await withTeamTaskMembershipBarrier(sanitized, leaderCwd, async () => {
      const current = await readTeamConfig(sanitized, leaderCwd);
      if (!current) throw new Error(`team_config_missing:${sanitized}`);
      config = current;
      const startupTasks = await listTasks(sanitized, leaderCwd);
      for (let i = 1; i <= workerCount; i++) {
        const plan = workerBootstrapPlans[i - 1]!;
        current.workers[i - 1]!.assigned_tasks = startupTasks
          .filter((task) => task.owner === plan.workerName).map((task) => task.id);
        await materializeWorkerStartupIdentity(plan, i, undefined);
        await writeWorkerInbox(sanitized, plan.workerName, plan.inbox, leaderCwd);
      }
      await saveTeamConfig(current, leaderCwd);
      return current;
    });

    if (workerLaunchMode === 'interactive') {
      const createdSession = createTeamSession(
        sanitized,
        workerCount,
        leaderCwd,
        Array.from(workerLaunchPolicyPlan[0]?.workerLaunchArgs ?? []),
        workerStartups,
        { ownerSessionId: leaderSessionId, teamPaneOwnerId: config.tmux_pane_owner_id },
      );
      sessionName = createdSession.name;
      sessionCreated = true;
      createdWorkerPaneIds.push(...createdSession.workerPaneIds);
      createdLeaderPaneId = createdSession.leaderPaneId;
      applyCreatedInteractiveSessionToConfig(config, createdSession, workerPaneIds);
      workerStartupArgs = createdSession.workerStartupArgs;
      const createdOwnerId = typeof createdSession.teamPaneOwnerId === 'string'
        ? createdSession.teamPaneOwnerId.trim()
        : '';
      if (createdOwnerId) {
        for (const paneId of [
          createdSession.leaderPaneId,
          ...createdSession.workerPaneIds,
          createdSession.hudPaneId,
        ]) {
          if (typeof paneId === 'string' && paneId.trim().startsWith('%')) {
            startupTaggedPaneOwnerIds.set(paneId, createdOwnerId);
          }
        }
      }

      for (const [index, paneId] of createdSession.workerPaneIds.entries()) {
        startupTiming.mark('split_returned', { worker: `worker-${index + 1}`, pane_id: paneId });
      }
    } else if (workerLaunchMode === 'herdr') {
      const herdrPlans: HerdrWorkerSpawnPlan[] = [];
      for (let i = 1; i <= workerCount; i++) {
        const startup = workerStartups[i - 1];
        const workerLaunchPolicy = workerLaunchPolicyPlan[i - 1];
        if (!startup || !workerLaunchPolicy) {
          throw new Error(`missing worker launch plan for worker-${i}`);
        }
        const spec = buildWorkerProcessLaunchSpec(
          sanitized,
          i,
          startup.launchArgs,
          startup.cwd,
          startup.env,
          startup.workerCli,
          startup.initialPrompt,
          startup.workerRole,
        );
        herdrPlans.push({
          kind: spec.workerCli,
          agentArgs: spec.args,
          env: spec.env,
          cwd: startup.cwd,
          initialPrompt: startup.initialPrompt,
        });
      }
      const herdrTeam = await createHerdrTeam(sanitized, leaderCwd, herdrPlans, { env: launchEnv });
      // createHerdrTeam returns only after every agent reached an idle,
      // promptable state (agent-start readiness + settle polling): that is
      // the herdr equivalent of observing a ready prompt in a tmux pane.
      herdrTeamReady = true;
      sessionName = herdrTeam.name;
      sessionCreated = true;
      config.tmux_session = herdrTeam.name;
      config.leader_pane_id = null;
      config.hud_pane_id = null;
      config.leader_pane_pid = null;
      config.hud_pane_pid = null;
      config.resize_hook_name = null;
      config.resize_hook_target = null;
      for (const worker of herdrTeam.workers) {
        if (config.workers[worker.index - 1]) {
          config.workers[worker.index - 1].pane_id = worker.paneId;
          config.workers[worker.index - 1].pid = undefined;
        }
        workerPaneIds[worker.index - 1] = worker.paneId;
        createdWorkerPaneIds.push(worker.paneId);
        startupTiming.mark('split_returned', { worker: `worker-${worker.index}`, pane_id: worker.paneId });
      }
    } else {
      config.tmux_session = `prompt-${sanitized}`;
      config.leader_pane_id = null;
      config.hud_pane_id = null;
      config.leader_pane_pid = null;
      config.hud_pane_pid = null;
      config.resize_hook_name = null;
      config.resize_hook_target = null;
      for (let i = 1; i <= workerCount; i++) {
        const startup = workerStartups[i - 1];
        const workerLaunchPolicy = workerLaunchPolicyPlan[i - 1];
        if (!startup || !workerLaunchPolicy) {
          throw new Error(`missing worker launch plan for worker-${i}`);
        }
        const child = spawnPromptWorker(
          sanitized,
          workerLaunchPolicy.workerName,
          i,
          startup.cwd,
          startup.launchArgs,
          startup.env,
          startup.workerCli,
          startup.initialPrompt,
          startup.workerRole,
        );
        if (config.workers[i - 1]) {
          config.workers[i - 1].pid = child.pid;
        }
      }
    }

    await persistStartupTransport();

    // Refresh transport identities only; a running worker may already have a follow-up inbox.
    for (let i = 1; i <= workerCount; i++) {
      const bootstrapPlan = workerBootstrapPlans[i - 1];
      if (!bootstrapPlan) {
        throw new Error(`missing bootstrap plan for worker-${i}`);
      }
      await materializeWorkerStartupIdentity(bootstrapPlan, i, workerPaneIds[i - 1]);
      startupTiming.mark('identity_written', { worker: bootstrapPlan.workerName, pane_id: workerPaneIds[i - 1] });
    }

    // 7. Start all safe per-worker readiness/dispatch attempts concurrently.
    // Pane creation and worktree provisioning above remain dependency-bound and
    // ordered; readiness polling and startup dispatch must not let worker-1
    // block later workers from receiving their own startup attempts.
    const manifest = await readTeamManifestV2(sanitized, leaderCwd);
    const dispatchPolicy = resolveDispatchPolicy(manifest?.policy, workerLaunchMode);
    const runWorkerStartupAttempt = async (workerIndex: number): Promise<StartupAttemptResult> => {
      const bootstrapPlan = workerBootstrapPlans[workerIndex - 1];
      if (!bootstrapPlan) {
        return {
          ok: false,
          workerIndex,
          workerName: `worker-${workerIndex}`,
          error: new Error(`missing bootstrap plan for worker-${workerIndex}`),
        };
      }

      // Each worker has its own readiness state; don't leak evidence from other workers.
      let startupReadyPromptObserved = herdrTeamReady || workerLaunchMode === 'herdr';

      const workerName = bootstrapPlan.workerName;
      const paneId = workerPaneIds[workerIndex - 1];
      const workerTasks = bootstrapPlan.workerTasks;
      const trigger = bootstrapPlan.trigger;
      const triggerIntent = bootstrapPlan.triggerIntent;
      const initialPrompt = bootstrapPlan.initialPrompt;
      const startupStartedAt = performance.now();

      const taskRoles = workerLaunchPolicyPlan[workerIndex - 1]?.taskRoles ?? [];
      if (taskRoles.length > 1) {
        console.log(`[omx:team] ${workerName}: mixed task roles [${taskRoles.join(', ')}], falling back to ${agentType}`);
      }


      const startupDirectOutcome = workerLaunchMode === 'interactive' && !initialPrompt
        ? await attemptStartupDirectTrigger({
          teamName: sanitized,
          config: config!,
          workerName,
          workerIndex,
          paneId,
          workerCli: bootstrapPlan.workerCli,
          finalArgs: workerStartupArgs?.[workerIndex - 1],
          triggerMessage: trigger,
          intent: triggerIntent,
          taskIds: workerTasks.map((task) => task.id),
          cwd: leaderCwd,
          timing: startupTiming,
        })
        : null;
      if (startupDirectOutcome?.reason === 'codex_bypass_mdm_incompatible') {
        await recordRecoverableStartupIssue({
          teamName: sanitized,
          workerName,
          taskIds: workerTasks.map((task) => task.id),
          reason: startupDirectOutcome.reason,
          cwd: leaderCwd,
        });
        return {
          ok: false,
          workerIndex,
          workerName,
          error: new Error(`worker_startup_incompatible:${workerName}:${startupDirectOutcome.reason}`),
        };
      }

      if (workerLaunchMode === 'interactive' && !skipWorkerReadyWait && !initialPrompt && !startupDirectOutcome?.ok) {
        startupTiming.mark('ready_wait_start', { worker: workerName, pane_id: paneId });
        let readinessIncompatibility: string | null = null;
        const ready = await waitForWorkerReadyDetailedAsync(sessionName, workerIndex, workerReadyTimeoutMs, paneId, config!.workers[workerIndex - 1]?.pid, config!.tmux_pane_owner_id ?? undefined, config!.hud_pane_id ?? undefined, {
          workerCli: bootstrapPlan.workerCli,
          finalArgs: workerStartupArgs?.[workerIndex - 1],
          onIncompatible: (reason) => { readinessIncompatibility = reason; },
        });
        startupTiming.mark('ready_wait_end', { worker: workerName, pane_id: paneId, ok: ready });
        if (readinessIncompatibility) {
          await recordRecoverableStartupIssue({
            teamName: sanitized,
            workerName,
            taskIds: workerTasks.map((task) => task.id),
            reason: readinessIncompatibility,
            cwd: leaderCwd,
          });
          return {
            ok: false,
            workerIndex,
            workerName,
            error: new Error(`worker_startup_incompatible:${workerName}:${readinessIncompatibility}`),
          };
        }
        if (!ready) {
          const workerAlive = isWorkerPaneOpen(
            sessionName,
            workerIndex,
            paneId,
            config!.workers[workerIndex - 1]?.pid,
            config!.tmux_pane_owner_id ?? undefined,
            config!.hud_pane_id ?? undefined,
          );
          if (workerAlive) {
            await recordRecoverableStartupIssue({
              teamName: sanitized,
              workerName,
              taskIds: workerTasks.map((task) => task.id),
              reason: 'ready_prompt_timeout',
              cwd: leaderCwd,
            });
          } else {
            return {
              ok: false,
              workerIndex,
              workerName,
              error: new Error(`Worker ${workerName} did not become ready in tmux session ${sessionName}`),
            };
          }
        } else {
          startupReadyPromptObserved = true;
        }
      }

      let dispatchOutcome: DispatchOutcome = initialPrompt
        ? { ok: true, transport: 'none', reason: 'startup_prompt_delivered_at_launch' }
        : (startupDirectOutcome ?? { ok: false, transport: 'none', reason: 'not_attempted' });
      if (!initialPrompt && !startupDirectOutcome?.ok) {
        for (let attempt = 1; attempt <= startupDispatchRetries; attempt++) {
          dispatchOutcome = await dispatchCriticalInboxInstruction({
            teamName: sanitized,
            config: config!,
            workerName,
            workerIndex,
            paneId,
            workerCli: bootstrapPlan.workerCli,
            triggerMessage: trigger,
            intent: triggerIntent,
            cwd: leaderCwd,
            dispatchPolicy,
            inboxCorrelationKey: `startup:${workerName}`,
            requireWorkerStartupEvidence: true,
            startupEvidenceTimeoutMs: workerStartupEvidenceTimeoutMs,
            startupReadyPromptObserved,
            startupTiming,
          });
          await logStartupTiming({
            cwd: leaderCwd,
            teamName: sanitized,
            workerName,
            event: dispatchOutcome.ok ? 'startup_evidence' : 'startup_attempt_failed',
            paneId,
            elapsedMs: performance.now() - startupStartedAt,
            reason: dispatchOutcome.reason,
            requestId: dispatchOutcome.request_id,
            transport: dispatchOutcome.transport,
          }).catch(() => {});
          if (dispatchOutcome.ok) break;
          if (attempt < startupDispatchRetries) {
            if (workerLaunchMode === 'interactive') {
              if (dismissTrustPromptIfPresent(sessionName, workerIndex, paneId, config!.workers[workerIndex - 1]?.pid, config!.tmux_pane_owner_id ?? undefined, config!.hud_pane_id ?? undefined)) {
                await waitForWorkerReadyAsync(sessionName, workerIndex, workerReadyTimeoutMs, paneId, config!.workers[workerIndex - 1]?.pid, config!.tmux_pane_owner_id ?? undefined, config!.hud_pane_id ?? undefined);
              } else {
                await new Promise((resolve) => setTimeout(resolve, Math.max(0, startupRetryDelayS * 1000)));
              }
            } else {
              await new Promise((resolve) => setTimeout(resolve, Math.max(0, startupRetryDelayS * 1000)));
            }
          }
        }
      }

      if (!dispatchOutcome.ok) {
        const workerAlive = workerLaunchMode === 'prompt'
          ? isPromptWorkerAlive(config!, config!.workers[workerIndex - 1]!)
          : isWorkerPaneOpen(
            sessionName,
            workerIndex,
            paneId,
            config!.workers[workerIndex - 1]?.pid,
            config!.tmux_pane_owner_id ?? undefined,
            config!.hud_pane_id ?? undefined,
          );
        if (workerLaunchMode === 'prompt' && !workerAlive) {
          await recordPromptStartupWorkerStopped({
            teamName: sanitized,
            workerName,
            taskIds: workerTasks.map((task) => task.id),
            reason: dispatchOutcome.reason,
            cwd: leaderCwd,
          });
          return { ok: true, workerIndex, workerName };
        }
        return {
          ok: false,
          workerIndex,
          workerName,
          error: new Error(`worker_notify_failed:${workerName}:${dispatchOutcome.reason}`),
        };
      }

      return { ok: true, workerIndex, workerName };
    };

    const startupAttemptResults = await settleStartupAttemptResults(
      Array.from({ length: workerCount }, (_, index) => {
        const workerIndex = index + 1;
        const bootstrapPlan = workerBootstrapPlans[index];
        const workerName = bootstrapPlan?.workerName ?? `worker-${workerIndex}`;
        return {
          workerIndex,
          workerName,
          attempt: runWorkerStartupAttempt(workerIndex),
        };
      }),
    );
    const firstStartupError = startupAttemptResults
      .filter((result): result is Extract<StartupAttemptResult, { ok: false }> => !result.ok)
      .sort((a, b) => a.workerIndex - b.workerIndex)[0];
    if (firstStartupError) {
      throw firstStartupError.error;
    }
    // Startup attempts only read config; workers may have changed canonical task assignments meanwhile.
    config = await readTeamConfig(sanitized, leaderCwd);
    if (!config) throw new Error(`team_config_missing:${sanitized}`);
    await startupTiming.flush();

    return {
      teamName: sanitized,
      sanitizedName: sanitized,
      sessionName,
      config,
      cwd: leaderCwd,
    };
  } catch (error) {
    const rollbackErrors: string[] = [];
    let preserveRollbackState = false;
    if (error instanceof CreateTeamSessionPartialError && config) {
      const partialSession = error.partialSession;
      sessionName = partialSession.name;
      sessionCreated = true;
      createdWorkerPaneIds.push(...partialSession.workerPaneIds);
      createdLeaderPaneId = partialSession.leaderPaneId;
      applyCreatedInteractiveSessionToConfig(config, partialSession, workerPaneIds);
      await persistStartupTransport();
      const cleanupDebt = [
        ...error.cleanupErrors,
        ...error.proofUnavailable.map((proof) => `pane_proof_unavailable:${proof.paneId}:${proof.reason}`),
      ];
      if (cleanupDebt.length > 0) {
        await appendTeamEvent(sanitized, {
          type: 'team_leader_nudge',
          worker: 'leader-fixed',
          reason: `startup_create_session_cleanup_debt:${cleanupDebt.join(';')}; retry preserved session resources`,
        }, leaderCwd).catch(() => {});
      }
      // CreateTeamSessionPartialError means create-time teardown did not reach a
      // proven-gone state. Preserve its config, hook registration, state and
      // worktrees exactly as saved above for a later retry; generic rollback
      // would otherwise destroy the retry evidence.
      // Surface the proof debt without hiding the actionable original startup
      // failure carried by CreateTeamSessionPartialError.
      rethrowStartupRollbackProofDebt('startup_rollback', error, error.proofUnavailable);
      throw error;
    }
    if (config && error instanceof Error && error.message.startsWith('startup_worker_pane_identity_changed:')) {
      const startupCleanupDebt = config.workers.flatMap((worker) => {
        if (!worker.pane_id || typeof worker.pid !== 'number' || !Number.isSafeInteger(worker.pid) || worker.pid <= 0) return [];
        const proof = readExactPaneProofSync(worker.pane_id);
        return proof.status === 'live' && proof.pid !== worker.pid
          ? [{ status: 'unavailable' as const, paneId: worker.pane_id, reason: 'pane_pid_changed' as const, detail: `expected ${worker.pid}, got ${proof.pid}` }]
          : [];
      });
      if (startupCleanupDebt.length > 0) {
        await persistStartupTransport();
        await appendTeamEvent(sanitized, {
          type: 'team_leader_nudge',
          worker: 'leader-fixed',
          reason: `startup_worker_pane_cleanup_debt:${startupCleanupDebt.map((proof) => `${proof.paneId}:${proof.reason}`).join(',')}; retry preserved session resources`,
        }, leaderCwd).catch(() => {});
        assertPaneTeardownProofsAvailable('startup_rollback', startupCleanupDebt);
      }
    }


    if (sessionCreated) {
      if (config?.resize_hook_name && config.resize_hook_target) {
        try {
          const unregistered = unregisterResizeHook(config.resize_hook_target, config.resize_hook_name);
          if (!unregistered) {
            rollbackErrors.push('unregisterResizeHook: returned false');
          }
        } catch (cleanupError) {
          rollbackErrors.push(`unregisterResizeHook: ${String(cleanupError)}`);
        }
      }

      // In split-pane topology, we must not kill the entire tmux session; kill only created panes.
      if (sessionName.includes(':')) {
        const paneProcessProofUnavailable: ExactPaneUnavailableProof[] = [];
        for (const paneId of createdWorkerPaneIds) {
          const teardown = await terminateExactPaneProcessTree(
            paneId,
            config?.workers.find((worker) => worker.pane_id === paneId)?.pid,
            undefined,
            undefined,
            authorizeStartupRollbackPaneEffect,
          );
          if (teardown.proofUnavailable) {
            if (config) await persistGonePaneDescendantCleanupDebt({ teamName: sanitized, cwd: leaderCwd, config, paneId, teardown });
            paneProcessProofUnavailable.push(teardown.proofUnavailable);
            break;
          }
          if (!teardown.terminated && teardown.stopped) {
            if (config) await persistGonePaneDescendantCleanupDebt({ teamName: sanitized, cwd: leaderCwd, config, paneId, teardown });
            paneProcessProofUnavailable.push({
              status: 'unavailable',
              paneId,
              reason: 'pane_proof_lost_during_process_teardown',
              detail: 'exact pane authority was lost before the tracked process tree was resolved',
            });
            break;
          }
        }

        if (paneProcessProofUnavailable.length > 0) {
          if (config) await persistStartupTransport();
          assertPaneTeardownProofsAvailable('startup_rollback', paneProcessProofUnavailable);
        }
        const rollbackPanePids = Object.fromEntries((config?.workers ?? [])
          .filter((worker) => typeof worker.pane_id === 'string' && typeof worker.pid === 'number')
          .map((worker) => [worker.pane_id as string, worker.pid as number]));
        if (config?.hud_pane_id && typeof config.hud_pane_pid === 'number') {
          rollbackPanePids[config.hud_pane_id] = config.hud_pane_pid;
        }
        const rollbackPaneIds = [
          ...createdWorkerPaneIds,
          ...(config?.hud_pane_id && typeof config.hud_pane_pid === 'number' ? [config.hud_pane_id] : []),
        ].filter((paneId): paneId is string => typeof paneId === 'string' && paneId.trim().startsWith('%'));
        const rollbackPaneTeardown = await teardownWorkerPanes(rollbackPaneIds, {
          leaderPaneId: createdLeaderPaneId,
          expectedPanePids: rollbackPanePids,
          authorizePaneKill: (paneId) => authorizeStartupRollbackPaneEffect(paneId),
        });
        const resolvedRollbackPaneIds = new Set([
          ...rollbackPaneTeardown.provenGonePaneIds,
          ...rollbackPaneTeardown.killedPaneIds,
        ]);
        if (config && (rollbackPaneTeardown.proofUnavailable.length > 0 || rollbackPaneTeardown.kill.failed > 0)) {
          config.workers = config.workers.filter((worker) => !worker.pane_id || !resolvedRollbackPaneIds.has(worker.pane_id));
          config.worker_count = config.workers.length;
          if (config.hud_pane_id && resolvedRollbackPaneIds.has(config.hud_pane_id)) {
            config.hud_pane_id = null;
            config.hud_pane_pid = null;
          }
        }
        if (rollbackPaneTeardown.proofUnavailable.length > 0) {
          if (config) {
            try {
              await persistStartupTransport();
            } catch (cleanupError) {
              rollbackErrors.push(`saveTeamConfig(preserve rollback state): ${String(cleanupError)}`);
            }
          }
          assertPaneTeardownProofsAvailable('startup_rollback', rollbackPaneTeardown.proofUnavailable);
        }
        if (rollbackPaneTeardown.kill.failed > 0) {
          if (config) await persistStartupTransport();
          const originalMessage = error instanceof Error ? error.message : String(error);
          throw new Error(`${originalMessage}; rollback encountered errors: paneTeardown:${rollbackPaneTeardown.kill.failedPaneIds.join(',')}`);
        }
      } else {
        try {
          if (!config) throw new Error('detached_session_destroy_authorization_unavailable:missing_config');
          await destroyConfiguredDetachedTeamSession(sanitized, leaderCwd, config);
        } catch (cleanupError) {
          preserveRollbackState = true;
          rollbackErrors.push(`destroyTeamSession: ${String(cleanupError)}`);
        }
      }
    }
    if (workerLaunchMode === 'prompt' && config) {
      const promptTeardownFailures: string[] = [];
      for (const worker of config.workers) {
        const teardown = await teardownPromptWorker(
          sanitized,
          worker.name,
          worker.pid as number | undefined,
          leaderCwd,
          'startup_rollback',
        );
        if (!teardown.terminated) {
          promptTeardownFailures.push(`${worker.name}:${teardown.error || 'unknown_error'}`);
        }
      }
      if (promptTeardownFailures.length > 0) {
        rollbackErrors.push(`promptTeardown:${promptTeardownFailures.join(',')}`);
      }
    }

    if (config) {
      for (const worker of config.workers) {
        if (!worker.worktree_path || !worker.team_state_root) continue;
        try {
          await removeWorkerWorktreeRootAgentsFile(
            sanitized,
            worker.name,
            worker.team_state_root,
            worker.worktree_path,
          );
        } catch (cleanupError) {
          rollbackErrors.push(`removeWorkerWorktreeRootAgentsFile(${worker.name}): ${String(cleanupError)}`);
        }
      }
    }
    if (workerInstructionsPath) {
      try {
        await removeTeamWorkerInstructionsFile(sanitized, leaderCwd);
      } catch (cleanupError) {
        rollbackErrors.push(`removeTeamWorkerInstructionsFile: ${String(cleanupError)}`);
      }
    }
    restoreTeamModelInstructionsFile(sanitized);

    let descendantCleanupDebtUnresolved = false;
    try {
      await reconcileGonePaneDescendantCleanupDebt(sanitized, leaderCwd, config ?? undefined);
    } catch (cleanupError) {
      descendantCleanupDebtUnresolved = true;
      rollbackErrors.push(`reconcileGonePaneDescendantCleanupDebt: ${String(cleanupError)}`);
    }
    if (!descendantCleanupDebtUnresolved && !preserveRollbackState) {
      try {
        await cleanupTeamState(sanitized, leaderCwd);
      } catch (cleanupError) {
        rollbackErrors.push(`cleanupTeamState: ${String(cleanupError)}`);
      }
    }

    if (provisionedWorktrees.length > 0) {
      try {
        await rollbackProvisionedWorktrees(provisionedWorktrees, {
          skipBranchDeletion: false,
        });
      } catch (cleanupError) {
        rollbackErrors.push(`rollbackProvisionedWorktrees: ${String(cleanupError)}`);
      }
    }

    if (rollbackErrors.length > 0) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`${message}; rollback encountered errors: ${rollbackErrors.join(' | ')}`);
    }

    throw error;
  }
}

function monitorMembership(config: TeamConfig) {
  const { created_at, team_instance_id, worker_launch_mode, tmux_session, tmux_session_id, tmux_pane_owner_id, hud_pane_id, workers } = config;
  return {
    created_at, team_instance_id, worker_launch_mode, tmux_session, tmux_session_id, tmux_pane_owner_id, hud_pane_id,
    // Task assignment can bump the config generation without invalidating worker observations.
    workers: workers.map(({ assigned_tasks: _assignedTasks, ...worker }) => worker),
  };
}

/**
 * Monitor team state by polling files. Returns a snapshot.
 */
export async function monitorTeam(
  teamName: string,
  cwd: string,
  options: { readOnly?: boolean } = {},
): Promise<TeamSnapshot | null> {
  const sanitized = resolveTeamNameForCurrentContext(teamName, cwd);
  const observation = {
    readOnly: options.readOnly === true,
    monitorStartMs: performance.now(),
    taskActionRecommendations: new Set<string>(),
  };
  while (true) {
    const snapshot = await monitorTeamSnapshot(sanitized, cwd, observation);
    if (snapshot !== 'rescan') return snapshot;
  }
}

async function monitorTeamSnapshot(
  sanitized: string,
  cwd: string,
  { readOnly, monitorStartMs, taskActionRecommendations }: {
    readOnly: boolean;
    monitorStartMs: number;
    taskActionRecommendations: Set<string>;
  },
): Promise<TeamSnapshot | null | 'rescan'> {
  const config = readOnly
    ? await readTeamConfigSnapshot(sanitized, cwd)
    : await readTeamConfig(sanitized, cwd);
  if (!config) return null;
  const manifest = readOnly
    ? await readTeamManifestV2Snapshot(sanitized, cwd)
    : await readTeamManifestV2(sanitized, cwd);
  const dispatchPolicy = resolveDispatchPolicy(manifest?.policy, config.worker_launch_mode);
  const previousSnapshot = await readMonitorSnapshot(sanitized, cwd);

  const sessionName = config.tmux_session;
  const listTasksStartMs = performance.now();
  const allTasks = readOnly
    ? await listTasksSnapshot(sanitized, cwd)
    : await listTasks(sanitized, cwd);
  let listTasksMs = performance.now() - listTasksStartMs;

  const reclaimedTaskIds: string[] = [];
  const expiredUnreclaimedTaskIds: string[] = [];
  for (const task of allTasks) {
    if (task.status !== 'in_progress' || !task.claim?.leased_until) continue;
    if (new Date(task.claim.leased_until) > new Date()) continue;
    if (readOnly) {
      expiredUnreclaimedTaskIds.push(task.id);
      continue;
    }
    const reclaimed = await reclaimExpiredTaskClaim(sanitized, task.id, cwd);
    if (reclaimed.ok && reclaimed.reclaimed) reclaimedTaskIds.push(task.id);
  }
  const scannedTasks = !readOnly && reclaimedTaskIds.length > 0 ? await listTasks(sanitized, cwd) : allTasks;
  const taskById = new Map(scannedTasks.map((task) => [task.id, task] as const));
  const inProgressByOwner = new Map<string, TeamTask[]>();
  for (const task of scannedTasks) {
    if (task.status !== 'in_progress' || !task.owner) continue;
    const existing = inProgressByOwner.get(task.owner) || [];
    existing.push(task);
    inProgressByOwner.set(task.owner, existing);
  }

  const workers: TeamSnapshot['workers'] = [];
  const deadWorkers: string[] = [];
  const nonReportingWorkers: string[] = [];
  const recommendations: string[] = [];

  const workerScanStartMs = performance.now();
  const workerSignals = await Promise.all(
    config.workers.map(async (worker) => {
      const alive = await isTeamWorkerAliveForMode(config, sessionName, worker);
      const [status, heartbeat] = await Promise.all([
        readWorkerStatus(sanitized, worker.name, cwd),
        readWorkerHeartbeat(sanitized, worker.name, cwd),
      ]);
      return { worker, alive, status, heartbeat };
    })
  );
  const workerScanMs = performance.now() - workerScanStartMs;

  for (const { worker: w, alive, status, heartbeat } of workerSignals) {
    const currentTask = status.current_task_id ? taskById.get(status.current_task_id) ?? null : null;
    const previousTurns = previousSnapshot ? (previousSnapshot.workerTurnCountByName[w.name] ?? 0) : null;
    const previousTaskId = previousSnapshot?.workerTaskIdByName[w.name] ?? '';
    const currentTaskId = status.current_task_id ?? '';
    const turnsWithoutProgress =
      heartbeat &&
      previousTurns !== null &&
      status.state === 'working' &&
      currentTask &&
      (currentTask.status === 'pending' || currentTask.status === 'in_progress') &&
      currentTaskId !== '' &&
      previousTaskId === currentTaskId
        ? Math.max(0, heartbeat.turn_count - previousTurns)
        : 0;

    workers.push({
      name: w.name,
      alive,
      status,
      heartbeat,
      assignedTasks: w.assigned_tasks,
      turnsWithoutProgress,
    });

    if (!alive) {
      deadWorkers.push(w.name);
      // Find in-progress tasks owned by this dead worker
      const deadWorkerTasks = inProgressByOwner.get(w.name) || [];
      for (const t of deadWorkerTasks) {
        recommendations.push(`Reassign task-${t.id} from dead ${w.name}`);
      }
    }

    if (alive && turnsWithoutProgress > 5) {
      nonReportingWorkers.push(w.name);
      recommendations.push(`Send reminder to non-reporting ${w.name}`);
    }
  }

  for (const taskId of reclaimedTaskIds) {
    taskActionRecommendations.add(`Reclaimed expired claim for task-${taskId}`);
  }
  for (const taskId of expiredUnreclaimedTaskIds) {
    recommendations.push(`Expired claim remains unreclaimed for task-${taskId}`);
  }
  const rebalanceDecisions = buildRebalanceDecisions({
    tasks: scannedTasks,
    workers: workers.map((worker) => ({
      name: worker.name,
      role: config.workers.find((entry) => entry.name === worker.name)?.role,
      alive: worker.alive,
      status: worker.status,
    })),
    reclaimedTaskIds,
  });

  for (const decision of rebalanceDecisions) {
    if (decision.type === 'assign' && decision.taskId && decision.workerName) {
      if (readOnly) {
        recommendations.push(`Would assign task-${decision.taskId} to ${decision.workerName}: ${decision.reason}`);
        continue;
      }
      try {
        await assignTask(sanitized, decision.workerName, decision.taskId, cwd);
        taskActionRecommendations.add(`Assigned task-${decision.taskId} to ${decision.workerName}: ${decision.reason}`);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        taskActionRecommendations.add(`Unable to assign task-${decision.taskId} to ${decision.workerName}: ${message}`);
      }
    } else {
      recommendations.push(decision.reason);
    }
  }

  recommendations.push(...taskActionRecommendations);

  const integrationByWorker = readOnly
    ? (previousSnapshot?.integrationByWorker ?? {})
    : await integrateWorkerCommitsIntoLeader({
        teamName: sanitized,
        config,
        previous: previousSnapshot,
        cwd,
      });
  const deliveryWorkers = config.workers.filter((worker) => worker.worktree_path && worker.worktree_repo_root);
  const deliveryRecommendations: string[] = [];
  let integrationPending = false;
  let integrationFailed = false;
  for (const worker of deliveryWorkers) {
    const delivery = integrationByWorker[worker.name];
    if (hasWorkerIntegrationBlocker(delivery)) {
      integrationFailed = true;
      deliveryRecommendations.push(`Integration unresolved for ${worker.name}; resolve delivery failure before terminal success`);
      continue;
    }
    if (gitOperationError(worker.worktree_repo_root!, worker.worktree_path!)) {
      integrationFailed = true;
      deliveryRecommendations.push(`Integration unresolved for ${worker.name}; unfinished Git operation or unavailable state preserved before terminal success`);
      continue;
    }
    const workerHead = resolveWorkerHead(worker.worktree_path!);
    const status = runGitCommand(worker.worktree_repo_root!, ['--no-optional-locks', 'status', '--porcelain', '--untracked-files=all', '--ignore-submodules=none'], worker.worktree_path!);
    const contained = workerHead && leaderContainsCommit(worker.worktree_repo_root!, cwd, workerHead);
    const delivered = workerHead && delivery?.last_integrated_head === workerHead
      && delivery.delivery_leader_commit && leaderContainsCommit(worker.worktree_repo_root!, cwd, delivery.delivery_leader_commit);
    if (!workerHead || !status.ok || status.stdout.trim() || (!contained && !delivered)) {
      integrationPending = true;
      deliveryRecommendations.push(`Integration pending for ${worker.name}; verify code delivery before terminal success`);
    }
  }

  const reconcileMonitorPhase = async (taskView: TeamTask[]) => {
    const taskCounts = {
      total: taskView.length,
      pending: taskView.filter(t => t.status === 'pending').length,
      blocked: taskView.filter(t => t.status === 'blocked').length,
      in_progress: taskView.filter(t => t.status === 'in_progress').length,
      completed: taskView.filter(t => t.status === 'completed').length,
      failed: taskView.filter(t => t.status === 'failed').length,
    };
    const verificationPendingTasks = taskView.filter(
      (task) => task.status === 'completed'
        && task.requires_code_change === true
        && !hasStructuredVerificationEvidence(task.result),
    );
    const allTasksTerminal = taskCounts.pending === 0 && taskCounts.blocked === 0 && taskCounts.in_progress === 0;
    const allWorkersDead = workers.length > 0 && deadWorkers.length === workers.length;
    const allWorkersDeadWithWork = allWorkersDead && !allTasksTerminal;
    const deadWorkerStall = config.worker_launch_mode !== 'interactive' && allWorkersDeadWithWork;
    const deliveryCanDecidePhase = allTasksTerminal && taskCounts.failed === 0 && deliveryWorkers.length > 0;
    const persistedPhase = await readTeamPhaseState(sanitized, cwd);
    // Liveness and Git checks can decide the outcome, including in the CLI poll.
    if (!readOnly && !persistedPhase?.terminal_epoch && (allWorkersDeadWithWork || deliveryCanDecidePhase)
      && !isDeepStrictEqual(scannedTasks, taskView)) {
      return 'rescan' as const;
    }
    const targetPhase = deadWorkerStall
      ? 'failed'
      : inferPhaseTargetFromTaskCounts(taskCounts, {
        verificationPending: verificationPendingTasks.length > 0 || integrationPending,
      });
    const deliveryBlocked = integrationFailed && (targetPhase === 'complete' || targetPhase === 'team-verify');
    const phaseState = reconcilePhaseStateForMonitor(persistedPhase, deliveryBlocked ? 'team-fix' : targetPhase);
    if (!readOnly) {
      await writeTeamPhaseState(sanitized, phaseState, cwd);
      await syncRootTeamModeStateForMonitor(sanitized, phaseState, integrationPending || integrationFailed, cwd);
    }
    return { phaseState, taskView, taskCounts, allTasksTerminal, deadWorkerStall, verificationPendingTasks };
  };
  // Task mutations and shutdown's terminal epoch share this barrier.
  const phaseSnapshot = readOnly
    ? await reconcileMonitorPhase(scannedTasks)
    : await withTeamTaskMembershipBarrier(sanitized, cwd, async () => {
      const current = await readTeamConfig(sanitized, cwd);
      if (!current) return null;
      if (!isDeepStrictEqual(monitorMembership(config), monitorMembership(current))) return 'rescan' as const;
      const rereadStartMs = performance.now();
      const tasks = await listTasks(sanitized, cwd);
      listTasksMs += performance.now() - rereadStartMs;
      return await reconcileMonitorPhase(tasks);
    });
  if (phaseSnapshot === null || phaseSnapshot === 'rescan') return phaseSnapshot;
  const { phaseState, taskView, taskCounts, allTasksTerminal, deadWorkerStall, verificationPendingTasks } = phaseSnapshot;
  const phase = phaseState.current_phase;

  for (const task of verificationPendingTasks) {
    recommendations.push(`Verification evidence missing for task-${task.id}; require structured PASS/FAIL evidence before terminal success`);
  }
  recommendations.push(...deliveryRecommendations);
  if (deadWorkerStall) {
    recommendations.push('All workers are dead while work remains; mark the team failed or restart with fresh workers.');
  }

  if (!readOnly) {
    await emitMonitorWorkerEvents(sanitized, workers, previousSnapshot, config.worker_launch_mode, cwd);
  }
  const mailboxDeliveryStartMs = performance.now();
  const mailboxNotifiedByMessageId = phaseState.terminal_epoch
    ? {}
    : readOnly
      ? (previousSnapshot?.mailboxNotifiedByMessageId ?? {})
      : await deliverPendingMailboxMessages(
        sanitized,
        config,
        workers,
        previousSnapshot?.mailboxNotifiedByMessageId ?? {},
        dispatchPolicy,
        cwd,
      );
  const mailboxDeliveryMs = performance.now() - mailboxDeliveryStartMs;

  // Prune ephemeral status messages from leader mailbox (TTL: 60s)
  if (!readOnly) {
    try {
      const leaderMailbox = await listMailboxMessages(sanitized, 'leader-fixed', cwd);
      const now = Date.now();
      for (const msg of leaderMailbox) {
        if (msg.from_worker === 'system' && msg.created_at) {
          const age = now - new Date(msg.created_at).getTime();
          if (age > 60_000) {
            await markMessageDelivered(sanitized, 'leader-fixed', msg.message_id, cwd);
          }
        }
      }
    } catch (err) {
      process.stderr.write(`[team/runtime] operation failed: ${err}\n`);
    }
  }

  const updatedAt = new Date().toISOString();
  const totalMs = performance.now() - monitorStartMs;
  if (!readOnly) await withTeamTaskMembershipBarrier(sanitized, cwd, async () => {
    const current = await readTeamConfig(sanitized, cwd);
    if (!current || current.created_at !== config.created_at || current.team_instance_id !== config.team_instance_id) return;
    // Another poll can advance the snapshot after this poll reads the phase's tasks.
    const snapshotTasks = await listTasks(sanitized, cwd);
    await publishTerminalTaskEvents(sanitized, cwd, current, snapshotTasks);
    const latest = await readMonitorSnapshot(sanitized, cwd, { forUpdate: true });
    await writeMonitorSnapshot(
      sanitized,
      {
        taskStatusById: Object.fromEntries(snapshotTasks.map((t) => [t.id, t.status])),
        workerAliveByName: Object.fromEntries(workers.map((w) => [w.name, w.alive])),
        workerStateByName: Object.fromEntries(workers.map((w) => [w.name, w.status.state])),
        workerTurnCountByName: Object.fromEntries(workers.map((w) => [w.name, w.heartbeat?.turn_count ?? 0])),
        workerTaskIdByName: Object.fromEntries(workers.map((w) => [w.name, w.status.current_task_id ?? ''])),
        mailboxNotifiedByMessageId,
        integrationByWorker: mergeWorkerIntegrationStates(previousSnapshot, integrationByWorker, latest),
        monitorTimings: {
          list_tasks_ms: Number(listTasksMs.toFixed(2)),
          worker_scan_ms: Number(workerScanMs.toFixed(2)),
          mailbox_delivery_ms: Number(mailboxDeliveryMs.toFixed(2)),
          total_ms: Number(totalMs.toFixed(2)),
          updated_at: updatedAt,
        },
      },
      cwd
    );
  });

  return {
    teamName: sanitized,
    phase,
    workers,
    tasks: {
      ...taskCounts,
      items: taskView,
    },
    allTasksTerminal,
    deadWorkers,
    nonReportingWorkers,
    recommendations,
    performance: {
      list_tasks_ms: Number(listTasksMs.toFixed(2)),
      worker_scan_ms: Number(workerScanMs.toFixed(2)),
      mailbox_delivery_ms: Number(mailboxDeliveryMs.toFixed(2)),
      total_ms: Number(totalMs.toFixed(2)),
      updated_at: updatedAt,
    },
  };
}

/**
 * Assign a task to a worker by writing inbox and sending trigger.
 */
export async function assignTask(
  teamName: string,
  workerName: string,
  taskId: string,
  cwd: string,
): Promise<void> {
  const sanitized = sanitizeTeamName(teamName);
  return await withTeamTaskMembershipBarrier(sanitized, cwd, async () => {
    const phaseState = await readTeamPhaseState(sanitized, cwd);
    if (phaseState?.terminal_epoch || (phaseState && isTerminalPhase(phaseState.current_phase))) {
      throw new Error(teamContinuationRequiredDiagnostic(phaseState));
    }
    const task = await readTask(sanitized, taskId, cwd);
    if (!task) throw new Error(`Task ${taskId} not found`);
  const manifest = await readTeamManifestV2(sanitized, cwd);
  const governance = resolveGovernancePolicy(manifest?.governance);

  if (governance.delegation_only && workerName === 'leader-fixed') {
    throw new Error('delegation_only_violation');
  }

  if (governance.plan_approval_required && task.requires_code_change === true) {
    const approved = await isTaskApprovedForExecution(sanitized, taskId, cwd);
    if (!approved) {
      throw new Error('plan_approval_required');
    }
  }
  const config = await readTeamConfig(sanitized, cwd);
  if (!config) throw new Error(`Team ${sanitized} not found`);
  const workerInfo = config.workers.find(w => w.name === workerName);
  if (!workerInfo) throw new Error(`Worker ${workerName} not found in team`);
  const dispatchPolicy = resolveDispatchPolicy(manifest?.policy, config.worker_launch_mode);

  const outstandingTask = (await listTasks(sanitized, cwd)).find((current) =>
    current.id !== taskId && current.owner === workerName
    && (current.status === 'pending' || current.status === 'in_progress'));
  if (outstandingTask) {
    throw new Error(`Worker ${workerName} already owns outstanding task ${outstandingTask.id}`);
  }

  const claim = await claimTask(sanitized, taskId, workerName, task.version ?? 1, cwd);
  if (!claim.ok) {
    if (claim.error === 'blocked_dependency') {
      throw new Error(`blocked_dependency:${(claim.dependencies ?? []).join(',')}`);
    }
    throw new Error(claim.error);
  }

  try {
    // Retry dispatch up to 2 times to handle trust prompts during assignment (fixes #393).
    const approvedExecutionState = await resolvePersistedApprovedTeamExecutionContinuityState(
      sanitized,
      config.leader_cwd ?? cwd,
      config.team_state_root ?? resolveCanonicalTeamStateRoot(config.leader_cwd ?? cwd),
    );
    const persistedUltragoalContext = await readPersistedTeamUltragoalContext(
      sanitized,
      config.leader_cwd ?? cwd,
      config.team_state_root ?? resolveCanonicalTeamStateRoot(config.leader_cwd ?? cwd),
    );
    const approvedContextSection = joinContextSections(
      approvedExecutionState.status === 'valid'
        ? buildApprovedTeamHandoffSection(approvedExecutionState.approvedHint)
        : undefined,
      renderLeaderOwnedUltragoalContextSection(persistedUltragoalContext),
    );
    const currentTasks = await listTasks(sanitized, cwd);
    const currentCoordinationPlan = currentTasks.length > 0
      ? synthesizeCoordinationPlans(currentTasks).find((_, index) => currentTasks[index]?.id === task.id) ?? synthesizeCoordinationPlan(task)
      : synthesizeCoordinationPlan(task);
    const hasCurrentCoordination = task.coordination?.source === 'explicit' || coordinationPlansEqual(task.coordination, currentCoordinationPlan);
    const taskForInbox = task.delegation && hasCurrentCoordination
      ? claim.task
      : (await updateTask(sanitized, taskId, {
          delegation: task.delegation ?? synthesizeDelegationPlan(task),
          coordination: task.coordination?.source === 'explicit' ? task.coordination : currentCoordinationPlan,
        }, cwd)) ?? claim.task;
    // Re-read on every assignment so directives added mid-run reach active workers.
    const standingDirectives = (await readDirectiveLines(cwd)).join('\n');
    const inbox = generateTaskAssignmentInbox(workerName, sanitized, taskForInbox, { approvedContextSection, standingDirectives });
    const maxAssignRetries = 2;
    const assignRetryDelayS = 2;
    let outcome: DispatchOutcome = { ok: false, transport: 'none', reason: 'not_attempted' };
    const triggerDirective = buildTriggerDirective(
      workerName,
      sanitized,
      resolveInstructionStateRoot(workerInfo.worktree_path),
    );
    for (let attempt = 1; attempt <= maxAssignRetries; attempt++) {
      await writeWorkerInbox(sanitized, workerName, inbox, cwd);
      outcome = await dispatchCriticalInboxInstruction({
        teamName: sanitized,
        config,
        workerName,
        workerIndex: workerInfo.index,
        paneId: workerInfo.pane_id,
        triggerMessage: triggerDirective.text,
        intent: triggerDirective.intent,
        cwd,
        dispatchPolicy,
        inboxCorrelationKey: `assign:${taskId}:${workerName}`,
      });
      if (outcome.ok) break;
      if (attempt < maxAssignRetries && config.worker_launch_mode === 'interactive' && config.tmux_session) {
        if (dismissTrustPromptIfPresent(config.tmux_session, workerInfo.index, workerInfo.pane_id, workerInfo.pid, config.tmux_pane_owner_id ?? undefined, config.hud_pane_id ?? undefined)) {
          waitForWorkerReady(
            config.tmux_session,
            workerInfo.index,
            resolveWorkerReadyTimeoutMs(process.env),
            workerInfo.pane_id,
            workerInfo.pid,
            config.tmux_pane_owner_id ?? undefined,
            config.hud_pane_id ?? undefined,
          );
        } else {
          await new Promise<void>(r => setTimeout(r, assignRetryDelayS * 1000));
        }
      }
    }
    if (!outcome.ok) {
      throw new Error('worker_notify_failed');
    }
  } catch (error) {
    // Roll back claim to avoid stuck in_progress tasks on any post-claim dispatch failure.
    const released = await releaseTaskClaim(sanitized, taskId, claim.claimToken, workerName, cwd);

    const reason = error instanceof Error && error.message.trim() !== ''
      ? error.message
      : 'worker_assignment_failed';

    try {
      await writeWorkerInbox(
        sanitized,
        workerName,
        `# Assignment Cancelled\n\nTask ${taskId} was not dispatched due to ${reason}.\nDo not execute this task from prior inbox content.`,
        cwd,
      );
    } catch (err) {
      process.stderr.write(`[team/runtime] operation failed: ${err}\n`);
      // best effort
    }

    if (!released.ok) {
      throw new Error(`${reason}:${released.error}`);
    }

    if (reason === 'worker_notify_failed') throw new Error('worker_notify_failed');
    throw new Error(`worker_assignment_failed:${reason}`);
  }
  });
}

/**
 * Reassign a task from one worker to another.
 */
export async function reassignTask(
  teamName: string,
  taskId: string,
  _fromWorker: string,
  toWorker: string,
  cwd: string,
): Promise<void> {
  await assignTask(teamName, toWorker, taskId, cwd);
}

function resolveCommitHygieneArtifactTeamNames(config: TeamConfig, internalTeamName: string): string[] {
  const names: string[] = [];
  for (const value of [config.requested_name, config.display_name, internalTeamName]) {
    if (typeof value !== 'string' || value.trim() === '') continue;
    try {
      const sanitized = sanitizeTeamName(value);
      if (!names.includes(sanitized)) names.push(sanitized);
    } catch {
      // Persisted display/request names are best-effort aliases. If an older
      // state file contains an invalid value, fall back to the internal name.
    }
  }
  if (!names.includes(internalTeamName)) names.push(internalTeamName);
  return names;
}

/**
 * Graceful shutdown: send shutdown inbox to all workers, wait, force kill, cleanup.
 */
export async function shutdownTeam(teamName: string, cwd: string, options: ShutdownOptions = {}): Promise<TeamShutdownSummary> {
  const force = options.force === true;
  const confirmIssues = options.confirmIssues === true;
  let skipWorkerAcks = false;
  const sanitized = resolveTeamNameForCurrentContext(teamName, cwd);
  let config = await readTeamConfig(sanitized, cwd);
  if (!config) {
    await reconcileDetachedSessionDestroyReceipt(sanitized, cwd, null);
    await reconcileGonePaneDescendantCleanupDebt(sanitized, cwd);
    // A missing config is not authority over a conventionally named tmux
    // session. It may be another team's or a recycled user session.
    await cleanupTeamState(sanitized, cwd);
    await syncTeamModeStateOnShutdown(sanitized, cwd);
    restoreTeamModelInstructionsFile(sanitized);
    return { commitHygieneArtifacts: null, configExisted: false };
  }
  // Reconcile accepted detached-session destruction before any other shutdown
  // effect. A receipt is the only durable authority across the kill/query crash
  // window and is deliberately fail-closed on malformed or unavailable input.
  const detachedSessionDestroyed = await reconcileDetachedSessionDestroyReceipt(sanitized, cwd, config);
  config = await readTeamConfig(sanitized, cwd);
  if (!config) throw new Error(`shutdown_config_missing_after_detached_reconciliation:${sanitized}`);
  config = await reconcileStartupCleanupPanes(config, cwd);
  const restoredHudDebtRoot = join(config.team_state_root ?? resolveCanonicalTeamStateRoot(cwd), 'team', sanitized);
  const configuredRestoredHudPaneId = typeof config.hud_pane_id === 'string' && /^%[0-9]+$/.test(config.hud_pane_id)
    ? config.hud_pane_id
    : null;
  const configuredRestoredHudPanePid = typeof config.hud_pane_pid === 'number'
    && Number.isSafeInteger(config.hud_pane_pid)
    && config.hud_pane_pid > 0
    ? config.hud_pane_pid
    : null;
  if (configuredRestoredHudPaneId && configuredRestoredHudPanePid) {
    try {
      // A restored-HUD debt is finalized only when this canonical config
      // transaction records its exact frozen pane identity. A stale config may
      // point to a different HUD after a crash, so replay the pinned debt
      // rather than treating that mismatch as successful finalization.
      finalizeRestoredHudCleanupDebtSync(
        cwd,
        configuredRestoredHudPaneId,
        configuredRestoredHudPanePid,
        restoredHudDebtRoot,
        true,
      );
    } catch (error) {
      if (!(error instanceof Error) || !error.message.startsWith('restored_hud_cleanup_debt_unresolved:')) {
        throw error;
      }
      // The config identity is not the debt identity. Remove it durably before
      // replaying the pinned obligation: a later detached-session teardown must
      // not treat a live, same-PID/owner non-HUD pane as the restored HUD.
      config = await mutateShutdownConfig(config, cwd, (current) => {
        current.hud_pane_id = null;
        current.hud_pane_pid = undefined;
      });

      reconcileRestoredHudCleanupDebtSync(cwd, restoredHudDebtRoot);
    }
  } else {
    reconcileRestoredHudCleanupDebtSync(cwd, restoredHudDebtRoot);
  }
  const priorScaleDownCleanup = await reconcileScaleDownCleanupDebt(sanitized, cwd, config);
  if (!priorScaleDownCleanup.ok) throw new Error(priorScaleDownCleanup.error);
  await reconcileGonePaneDescendantCleanupDebt(sanitized, cwd, config);
  const manifest = await readTeamManifestV2(sanitized, cwd);
  const leaderSessionId = typeof manifest?.leader?.session_id === 'string'
    ? manifest.leader.session_id.trim()
    : '';
  const governance = resolveGovernancePolicy(
    manifest?.governance,
    manifest?.policy as Partial<TeamGovernance> | undefined,
  );

  const classification = await withTeamTaskMembershipBarrier(sanitized, cwd, async () => {
    if (!force) assertShutdownGitOperationsIdle(config!, cwd);
    const current = await classifyShutdown({
      teamName: sanitized,
      cwd,
      config: config!,
      governance,
      confirmIssues,
    });
    const { gate, requiresIssueConfirmation } = current;

    if (!force && !gate.allowed) {
      if (requiresIssueConfirmation) {
        throw new Error(
          `shutdown_confirm_issues_required:failed=${gate.failed}:rerun=omx team shutdown ${sanitized} --confirm-issues`,
        );
      }
      throw new Error(
        `shutdown_gate_blocked:pending=${gate.pending},blocked=${gate.blocked},in_progress=${gate.in_progress},failed=${gate.failed}`,
      );
    }

    const now = new Date().toISOString();
    const existingPhase = await readTeamPhaseState(sanitized, cwd);
    const terminalReason = force ? 'forced_shutdown' : 'shutdown_gate_passed';
    await writeTeamPhaseState(sanitized, {
      current_phase: existingPhase?.current_phase ?? 'team-exec',
      max_fix_attempts: existingPhase?.max_fix_attempts ?? 3,
      current_fix_attempt: existingPhase?.current_fix_attempt ?? 0,
      transitions: existingPhase?.transitions ?? [],
      updated_at: now,
      terminal_epoch: existingPhase?.terminal_epoch ?? now,
      terminal_reason: existingPhase?.terminal_reason ?? terminalReason,
      final_task_counts: {
        total: gate.total,
        pending: gate.pending,
        blocked: gate.blocked,
        in_progress: gate.in_progress,
        completed: gate.completed,
        failed: gate.failed,
      },
    }, cwd);
    return current;
  });
  const terminalPhase = await readTeamPhaseState(sanitized, cwd);
  if (terminalPhase && terminalEpochStartedHookForTest) {
    await terminalEpochStartedHookForTest(sanitized, cwd, terminalPhase);
  }
  const { gate, dirtyWorkers, useCleanFastPath } = classification;

  await appendTeamEvent(
    sanitized,
    {
      type: force ? 'shutdown_gate_forced' : 'shutdown_gate',
      worker: 'leader-fixed',
      reason: force
        ? `force_bypass total=${gate.total} pending=${gate.pending} blocked=${gate.blocked} in_progress=${gate.in_progress} completed=${gate.completed} failed=${gate.failed}`
        : `allowed=${gate.allowed} total=${gate.total} pending=${gate.pending} blocked=${gate.blocked} in_progress=${gate.in_progress} completed=${gate.completed} failed=${gate.failed} cleanup_requires_all_workers_inactive=${governance.cleanup_requires_all_workers_inactive} dirty_workers=${dirtyWorkers.join('|') || 'none'} confirm_issues=${confirmIssues} clean_fast_path=${useCleanFastPath}`,
    },
    cwd,
  ).catch(() => {});

  if (force || detachedSessionDestroyed) {
    // Explicit force means teardown now. Do not spend the graceful ack window
    // waiting for interactive panes or prompt workers that will be killed below.
    skipWorkerAcks = true;
  } else {
    skipWorkerAcks = useCleanFastPath;
  }

  const sessionName = config.tmux_session;
  const sharedSessionTopology = config.worker_launch_mode === 'interactive' && sessionName.includes(':')
    ? resolveSharedSessionShutdownTopology(sessionName, config.leader_pane_id, sanitized)
    : null;
  if (sharedSessionTopology?.status === 'unavailable') {
    throw new Error(`shutdown_shared_session_topology_unavailable:${sharedSessionTopology.detail}`);
  }
  if (typeof config.hud_pane_id === 'string' && /^%[0-9]+$/.test(config.hud_pane_id)
    && typeof config.hud_pane_pid === 'number' && Number.isSafeInteger(config.hud_pane_pid) && config.hud_pane_pid > 0) {
    const persistedHudProof = readExactPaneProofSync(config.hud_pane_id);
    if (persistedHudProof.status === 'live' && persistedHudProof.pid !== config.hud_pane_pid) {
      throw new Error(`shutdown_shared_session_HUD_pane_identity_changed:${config.hud_pane_id}`);
    }
  }
  const dispatchPolicy = resolveDispatchPolicy(manifest?.policy, config.worker_launch_mode);
  const shutdownRequestTimes = new Map<string, string>();

  if (!skipWorkerAcks) {
    // 1. Send shutdown inbox to each worker
    for (const w of config.workers) {
      try {
        const requestedAt = new Date().toISOString();
        await writeShutdownRequest(sanitized, w.name, 'leader-fixed', cwd);
        shutdownRequestTimes.set(w.name, requestedAt);
        const triggerDirective = buildTriggerDirective(
          w.name,
          sanitized,
          resolveInstructionStateRoot(w.worktree_path),
        );
        await writeWorkerInbox(sanitized, w.name, generateShutdownInbox(sanitized, w.name), cwd);
        await dispatchCriticalInboxInstruction({
          teamName: sanitized,
          config,
          workerName: w.name,
          workerIndex: w.index,
          paneId: w.pane_id,
          triggerMessage: triggerDirective.text,
          intent: triggerDirective.intent,
          cwd,
          dispatchPolicy,
          inboxCorrelationKey: `shutdown:${w.name}`,
        });
      } catch (err) {
        process.stderr.write(`[team/runtime] operation failed: ${err}\n`);
      }
    }

    // 2. Wait up to 15s for workers to exit and collect acks
    const deadline = Date.now() + 15_000;
    const rejected: Array<{ worker: string; reason: string }> = [];
    const ackedWorkers = new Set<string>();
    while (Date.now() < deadline) {
      for (const w of config.workers) {
        const ack = await readShutdownAck(sanitized, w.name, cwd, shutdownRequestTimes.get(w.name));
        if (ack && !ackedWorkers.has(w.name)) {
          ackedWorkers.add(w.name);
          await appendTeamEvent(sanitized, {
            type: 'shutdown_ack',
            worker: w.name,
            reason: ack.status === 'reject' ? `reject:${ack.reason || 'no_reason'}` : 'accept',
          }, cwd);
        }
        if (ack?.status === 'reject') {
          if (!rejected.some((r) => r.worker === w.name)) {
            rejected.push({ worker: w.name, reason: ack.reason || 'no_reason' });
          }
        }
      }
      if (rejected.length > 0 && !force) {
        const detail = rejected.map(r => `${r.worker}:${r.reason}`).join(',');
        throw new Error(`shutdown_rejected:${detail}`);
      }

      const anyAliveSignals = await Promise.all(
        config!.workers.map((w) => isTeamWorkerAliveForMode(config!, sessionName, w)),
      );
      const anyAlive = anyAliveSignals.some(Boolean);
      if (!anyAlive) break;
      // Sleep 2s
      await new Promise(resolve => setTimeout(resolve, 2000));
    }

    const anyAliveAfterWaitSignals = await Promise.all(
      config!.workers.map((w) => isTeamWorkerAliveForMode(config!, sessionName, w)),
    );
    const anyAliveAfterWait = anyAliveAfterWaitSignals.some(Boolean);
    if (anyAliveAfterWait && !force) {
      // Workers may have accepted shutdown but not exited (Codex TUI requires explicit exit).
      // In this case, proceed to force kill panes (next step) rather than failing and leaving state around.
    }
  }

  // 3. Force kill remaining workers
  const leaderPaneId = config.leader_pane_id;
  const hudPaneId = config.hud_pane_id;
  const leaderPanePid = config.leader_pane_pid;
  const hudPanePid = config.hud_pane_pid;
  if (config.worker_launch_mode === 'interactive' && !detachedSessionDestroyed) {

    const effectiveLeaderPaneId = sharedSessionTopology?.status === 'available'
      ? sharedSessionTopology.leaderPaneId
      : leaderPaneId;

    const tmuxPaneOwnerId = typeof config.tmux_pane_owner_id === 'string' ? config.tmux_pane_owner_id.trim() : '';
    const ownerReadWarnings = new Set<string>();
    const warnOwnerReadError = (kind: string, paneId: string, error: string): void => {
      const key = `${kind}:${paneId}:${error}`;
      if (ownerReadWarnings.has(key)) return;
      ownerReadWarnings.add(key);
      console.warn(`[team shutdown] ${sanitized}: skipped shared-session ${kind} ${paneId} because team owner tag could not be read: ${error}`);
    };
    const trustedHudRestoreLeaderPaneId = sharedSessionTopology
      ? (isTrustedSharedSessionLeaderPaneForHudRestore({
        paneId: effectiveLeaderPaneId,
        teamPaneOwnerId: tmuxPaneOwnerId,
        legacyInstanceId: leaderSessionId,
      }) ? effectiveLeaderPaneId : null)
      : effectiveLeaderPaneId;
    const reclaimableHudPaneIds = sharedSessionTopology
      ? sharedSessionTopology.hudPaneIds.filter((paneId) => isSharedSessionHudPaneReclaimable({
        paneId,
        persistedHudPaneId: hudPaneId,
        leaderOwnedHudPaneIds: sharedSessionTopology.leaderOwnedHudPaneIds,
        teamPaneOwnerId: tmuxPaneOwnerId,
        onOwnerReadError: (candidateHudPaneId, error) => {
          warnOwnerReadError('HUD pane', candidateHudPaneId, error);
        },
      }))
      : (hudPaneId ? [hudPaneId] : []);
    const effectiveHudPaneId = reclaimableHudPaneIds[0] ?? null;
    const explicitPersistedWorkerPaneIds = new Set(config.workers
      .map((worker) => (typeof worker.pane_id === 'string' ? worker.pane_id.trim() : ''))
      .filter((paneId) => /^%[0-9]+$/.test(paneId))
      .filter((paneId) => paneId !== leaderPaneId && paneId !== hudPaneId));
    // Every persisted worker pane is a canonical shutdown member. Command markers
    // only discover additional candidates; they cannot erase canonical membership.
    const canonicalExplicitWorkerPaneIds = new Set(explicitPersistedWorkerPaneIds);
    const initiallyTaggedWorkerPaneIds = new Set<string>();
    const authorizedDiscoveredWorkerPaneIds = sharedSessionTopology
      ? collectAuthorizedSharedSessionWorkerPaneIds(
        [...new Set([
          ...canonicalExplicitWorkerPaneIds,
          ...sharedSessionTopology.teamWorkerPaneIds,
        ])],
        tmuxPaneOwnerId,
        canonicalExplicitWorkerPaneIds,
        undefined,
        initiallyTaggedWorkerPaneIds,
      )
      : (sessionName ? listPaneIds(sessionName) : []);
    const excludedSharedWorkerPaneIds = new Set(
      [effectiveLeaderPaneId, effectiveHudPaneId]
        .filter((paneId): paneId is string => typeof paneId === 'string' && /^%[0-9]+$/.test(paneId)),
    );
    const sharedWorkerPaneIds = [...new Set(authorizedDiscoveredWorkerPaneIds)];
    if (sharedSessionTopology && sharedWorkerPaneIds.some((paneId) => excludedSharedWorkerPaneIds.has(paneId))) {
      throw new Error(`shutdown_shared_session_worker_target_invalid:${sharedWorkerPaneIds.filter((paneId) => excludedSharedWorkerPaneIds.has(paneId)).join(',')}`);
    }
    // Freeze this union before any shared-session topology effect. HUD teardown
    // and restoration must never cause later worker target rediscovery.
    const shutdownPaneIds = sharedSessionTopology
      ? sharedWorkerPaneIds
      : collectShutdownPaneIds({
        config,
        candidatePaneIds: authorizedDiscoveredWorkerPaneIds,
        leaderPaneId: effectiveLeaderPaneId,
        hudPaneId: effectiveHudPaneId,
      });
    const canonicalWorkerPaneIds = [...shutdownPaneIds];
    const expectedSharedWorkerPanePids = new Map<string, number>();
    const prekillResolvedWorkerPaneIds = new Set<string>();
    type FrozenSharedPaneAuthorization = {
      paneId: string;
      pid: number;
      owner: string | null;
    };
    const freezeSharedPaneAuthorization = (
      paneId: string,
      kind: 'HUD pane' | 'restore leader pane',
      expectedPid?: number | null,
    ): FrozenSharedPaneAuthorization => {
      const proof = readExactPaneProofSync(paneId);
      if (proof.status !== 'live') {
        throw new Error(`shutdown_shared_session_${kind.replaceAll(' ', '_')}_proof_unavailable:${paneId}`);
      }
      if (typeof expectedPid === 'number') {
        if (!Number.isSafeInteger(expectedPid) || expectedPid <= 0) {
          throw new Error(`shutdown_shared_session_${kind.replaceAll(' ', '_')}_pid_missing:${paneId}`);
        }
        if (proof.pid !== expectedPid) {
          throw new Error(`shutdown_shared_session_${kind.replaceAll(' ', '_')}_identity_changed:${paneId}`);
        }
      }
      const owner = readPaneTeamOwnerTagResult(paneId);
      if (owner.status === 'error') {
        throw new Error(`shutdown_shared_session_${kind.replaceAll(' ', '_')}_owner_unavailable:${paneId}:${owner.error}`);
      }
      if (owner.status !== 'value' || !tmuxPaneOwnerId || owner.value !== tmuxPaneOwnerId) {
        throw new Error(`shutdown_shared_session_${kind.replaceAll(' ', '_')}_owner_changed:${paneId}`);
      }
      return { paneId, pid: proof.pid, owner: owner.value };
    };
    const assertSharedPaneAuthorizationContinuous = (
      authorization: FrozenSharedPaneAuthorization,
      kind: 'HUD pane' | 'restore leader pane',
    ): void => {
      const scope = sharedSessionTopology ? 'shared_session' : 'detached_session';
      const proof = readExactPaneProofSync(authorization.paneId);
      if (proof.status !== 'live' || proof.pid !== authorization.pid) {
        throw new Error(`shutdown_${scope}_${kind.replaceAll(' ', '_')}_identity_changed:${authorization.paneId}`);
      }
      const owner = readPaneTeamOwnerTagResult(authorization.paneId);
      if (owner.status === 'error') {
        throw new Error(`shutdown_${scope}_${kind.replaceAll(' ', '_')}_owner_unavailable:${authorization.paneId}:${owner.error}`);
      }
      const currentOwner = owner.status === 'value' ? owner.value : null;
      if (currentOwner !== authorization.owner) {
        throw new Error(`shutdown_${scope}_${kind.replaceAll(' ', '_')}_owner_changed:${authorization.paneId}`);
      }
    };
    const persistedHudPaneId = typeof hudPaneId === 'string' && /^%[0-9]+$/.test(hudPaneId)
      ? hudPaneId
      : null;
    const persistedLeaderPaneId = typeof leaderPaneId === 'string' && /^%[0-9]+$/.test(leaderPaneId)
      ? leaderPaneId
      : null;
    if (persistedHudPaneId && effectiveHudPaneId === persistedHudPaneId && (typeof hudPanePid !== 'number' || !Number.isSafeInteger(hudPanePid) || hudPanePid <= 0)) {
      const scope = sharedSessionTopology ? 'shared_session' : 'detached_session';
      throw new Error(`shutdown_${scope}_HUD_pane_pid_missing:${effectiveHudPaneId}`);
    }
    const frozenHudAuthorization = effectiveHudPaneId
      ? (sharedSessionTopology
        ? freezeSharedPaneAuthorization(
          effectiveHudPaneId,
          'HUD pane',
          effectiveHudPaneId === persistedHudPaneId ? hudPanePid : undefined,
        )
        : (() => {
          if (!persistedHudPaneId || effectiveHudPaneId !== persistedHudPaneId || !tmuxPaneOwnerId
            || typeof hudPanePid !== 'number' || !Number.isSafeInteger(hudPanePid) || hudPanePid <= 0) {
            throw new Error(`shutdown_detached_session_HUD_pane_authorization_unavailable:${effectiveHudPaneId}`);
          }
          const proof = readExactPaneProofSync(effectiveHudPaneId);
          if (proof.status !== 'live' || proof.pid !== hudPanePid) {
            throw new Error(`shutdown_detached_session_HUD_pane_identity_changed:${effectiveHudPaneId}`);
          }
          const owner = readPaneTeamOwnerTagResult(proof.paneId);
          if (owner.status !== 'value' || owner.value !== tmuxPaneOwnerId) {
            throw new Error(`shutdown_detached_session_HUD_pane_owner_changed:${effectiveHudPaneId}`);
          }
          const finalProof = readExactPaneProofSync(proof.paneId);
          if (finalProof.status !== 'live' || finalProof.pid !== hudPanePid) {
            throw new Error(`shutdown_detached_session_HUD_pane_identity_changed:${effectiveHudPaneId}`);
          }
          return { paneId: finalProof.paneId, pid: hudPanePid, owner: tmuxPaneOwnerId };
        })())
      : null;
    if (persistedLeaderPaneId && trustedHudRestoreLeaderPaneId === persistedLeaderPaneId && (typeof leaderPanePid !== 'number' || !Number.isSafeInteger(leaderPanePid) || leaderPanePid <= 0)) {
      throw new Error(`shutdown_shared_session_restore_leader_pane_pid_missing:${trustedHudRestoreLeaderPaneId}`);
    }
    const frozenRestoreLeaderAuthorization = sharedSessionTopology && trustedHudRestoreLeaderPaneId
      ? freezeSharedPaneAuthorization(
        trustedHudRestoreLeaderPaneId,
        'restore leader pane',
        trustedHudRestoreLeaderPaneId === persistedLeaderPaneId ? leaderPanePid : undefined,
      )
      : null;

    const assertCompleteSharedWorkerPaneProofs = (allowResolvedGone = false): void => {

      const unavailable = readExactPaneProofsSync(canonicalWorkerPaneIds).flatMap((proof) => {
        if (proof.status !== 'live') {
          if (allowResolvedGone && proof.status === 'gone' && prekillResolvedWorkerPaneIds.has(proof.paneId)) return [];
          return proof.status === 'unavailable'
            ? [proof]
            : [{ status: 'unavailable' as const, paneId: proof.paneId, reason: 'pane_proof_lost_during_process_teardown' as const }];
        }


        const persistedPid = config!.workers.find((worker) => worker.pane_id?.trim() === proof.paneId)?.pid;
        if (canonicalExplicitWorkerPaneIds.has(proof.paneId)
          && (typeof persistedPid !== 'number' || !Number.isSafeInteger(persistedPid) || persistedPid <= 0)) {
          return [{ status: 'unavailable' as const, paneId: proof.paneId, reason: 'pane_pid_changed' as const, detail: 'canonical persisted pane PID is missing' }];
        }
        const expectedPid = typeof persistedPid === 'number' ? persistedPid : expectedSharedWorkerPanePids.get(proof.paneId);
        if (typeof expectedPid === 'number' && proof.pid !== expectedPid) {
          return [{ status: 'unavailable' as const, paneId: proof.paneId, reason: 'pane_pid_changed' as const, detail: `expected ${expectedPid}, got ${proof.pid}` }];
        }
        expectedSharedWorkerPanePids.set(proof.paneId, proof.pid);
        return [];
      });
      assertPaneTeardownProofsAvailable('shutdown', unavailable);
    };
    const frozenSharedWorkerOwnerIds = new Map<string, string>();
    if (sharedSessionTopology) {
      assertCompleteSharedWorkerPaneProofs();
      for (const paneId of canonicalWorkerPaneIds) {
        const owner = readPaneTeamOwnerTagResult(paneId);
        if (owner.status === 'error') {
          throw new Error(`shutdown_shared_session_worker_owner_unavailable:${paneId}:${owner.error}`);
        }
        if (owner.status !== 'value' || !tmuxPaneOwnerId || owner.value !== tmuxPaneOwnerId) {
          throw new Error(`shutdown_shared_session_worker_owner_changed:${paneId}`);
        }
        frozenSharedWorkerOwnerIds.set(paneId, owner.value);
      }
    }
    const authorizeFrozenSharedWorkerProcessSignal = (paneId: string, panePid: number): boolean => {
      const expectedPid = expectedSharedWorkerPanePids.get(paneId)
        ?? config!.workers.find((worker) => worker.pane_id === paneId)?.pid;
      if (expectedPid !== panePid) return false;
      if (sharedSessionTopology && frozenSharedWorkerOwnerIds.has(paneId)) {
        const expectedOwner = frozenSharedWorkerOwnerIds.get(paneId);
        const owner = readPaneTeamOwnerTagResult(paneId);
        return owner.status === 'value' && owner.value === expectedOwner && expectedOwner === tmuxPaneOwnerId;
      }
      const owner = readPaneTeamOwnerTagResult(paneId);
      return owner.status === 'value' && owner.value === tmuxPaneOwnerId;
    };

    if (shouldPrekillInteractiveShutdownProcessTrees(sessionName)) {
      const paneProcessProofUnavailable: ExactPaneUnavailableProof[] = [];
      for (const paneId of shutdownPaneIds) {
        const teardown = await terminateExactPaneProcessTree(
          paneId,
          config.workers.find((worker) => worker.pane_id === paneId)?.pid ?? expectedSharedWorkerPanePids.get(paneId),
          undefined,
          undefined,
          authorizeFrozenSharedWorkerProcessSignal,
        );
        if (teardown.proofUnavailable) {
          await persistGonePaneDescendantCleanupDebt({ teamName: sanitized, cwd, config, paneId, teardown });
          paneProcessProofUnavailable.push(teardown.proofUnavailable);
          break;
        }
        if (!teardown.terminated && teardown.stopped) {
          await persistGonePaneDescendantCleanupDebt({ teamName: sanitized, cwd, config, paneId, teardown });
          paneProcessProofUnavailable.push({
            status: 'unavailable',
            paneId,
            reason: 'pane_proof_lost_during_process_teardown',
            detail: 'exact pane authority was lost before the tracked process tree was resolved',
          });
          break;
        }
        if (teardown.terminated && readExactPaneProofSync(paneId).status === 'gone') {
          prekillResolvedWorkerPaneIds.add(paneId);
          config = await mutateShutdownConfig(config, cwd, (current) => {
            for (const worker of current.workers) {
              if (worker.pane_id === paneId) {
                worker.pane_id = undefined;
                worker.pid = undefined;
              }
            }
          });
        }


      }
      if (paneProcessProofUnavailable.length > 0) {
        assertPaneTeardownProofsAvailable('shutdown', paneProcessProofUnavailable);
      }

    }

    // Revalidate ownership of the frozen discovered members, then re-prove the
    // frozen complete worker set in one snapshot immediately before the first
    // HUD topology effect. This never admits a newly discovered pane.
    if (sharedSessionTopology) {
      const reauthorizedDiscoveredWorkerPaneIds = collectAuthorizedSharedSessionWorkerPaneIds(
        authorizedDiscoveredWorkerPaneIds,
        tmuxPaneOwnerId,
        canonicalExplicitWorkerPaneIds,
        initiallyTaggedWorkerPaneIds,
      );

      if (reauthorizedDiscoveredWorkerPaneIds.length !== authorizedDiscoveredWorkerPaneIds.length
        || reauthorizedDiscoveredWorkerPaneIds.some((paneId) => !authorizedDiscoveredWorkerPaneIds.includes(paneId))) {
        throw new Error('shutdown_shared_session_worker_owner_changed');
      }
      assertCompleteSharedWorkerPaneProofs(true);

    }

    let restoredHudPaneId: string | null = null;
    if (effectiveHudPaneId) {
      // Confirm restoration authority before removing the shared HUD, then
      // check it again immediately before the split below.
      if (sessionName.includes(':') && frozenRestoreLeaderAuthorization) {
        assertSharedPaneAuthorizationContinuous(frozenRestoreLeaderAuthorization, 'restore leader pane');
      }
      if (frozenHudAuthorization) {
        assertSharedPaneAuthorizationContinuous(frozenHudAuthorization, 'HUD pane');
      }
      const hudTeardown = await teardownWorkerPanes([effectiveHudPaneId], {
        leaderPaneId: effectiveLeaderPaneId,
        expectedPanePids: frozenHudAuthorization
          ? { [frozenHudAuthorization.paneId]: frozenHudAuthorization.pid }
          : undefined,
        authorizePaneKill: frozenHudAuthorization
          ? () => {
            assertSharedPaneAuthorizationContinuous(frozenHudAuthorization, 'HUD pane');
            return true;
          }
          : undefined,
      });
      assertPaneTeardownProofsAvailable('shutdown', hudTeardown.proofUnavailable);
      if (hudTeardown.kill.failed > 0) {
        throw new Error(`shutdown_pane_teardown_failed:${hudTeardown.kill.failedPaneIds.join(',')}`);
      }

      config = await mutateShutdownConfig(config, cwd, (current) => {
        current.hud_pane_id = null;
        current.hud_pane_pid = undefined;
      });

      if (sessionName.includes(':')) {
        if (frozenRestoreLeaderAuthorization) {
          assertSharedPaneAuthorizationContinuous(frozenRestoreLeaderAuthorization, 'restore leader pane');
        }
        restoredHudPaneId = restoreStandaloneHudPane(trustedHudRestoreLeaderPaneId, cwd, {
          sessionId: leaderSessionId,
          expectedLeaderPanePid: frozenRestoreLeaderAuthorization?.pid,
          expectedLeaderPaneOwnerId: tmuxPaneOwnerId,
          stateRoot: join(config.team_state_root ?? resolveCanonicalTeamStateRoot(cwd), 'team', sanitized),
          assertLeaderPaneAuthorization: frozenRestoreLeaderAuthorization
            ? () => assertSharedPaneAuthorizationContinuous(frozenRestoreLeaderAuthorization, 'restore leader pane')
            : undefined,
        });
        if (!restoredHudPaneId) {
          const reason = trustedHudRestoreLeaderPaneId
            ? 'failed to restore standalone HUD pane'
            : 'skipped standalone HUD restore because leader pane ownership could not be verified';
          console.warn(`[team shutdown] ${sanitized}: ${reason}`);
        }
      }
      if (restoredHudPaneId) {
        const restoredHudProof = readExactPaneProofSync(restoredHudPaneId);
        if (restoredHudProof.status !== 'live') {
          throw new Error(`shutdown_restored_hud_pane_proof_unavailable:${restoredHudPaneId}`);
        }
        config = await mutateShutdownConfig(config, cwd, (current) => {
          current.hud_pane_id = restoredHudPaneId;
          current.hud_pane_pid = restoredHudProof.pid;
        });

        finalizeRestoredHudCleanupDebtSync(
          cwd,
          restoredHudPaneId,
          restoredHudProof.pid,
          join(config.team_state_root ?? resolveCanonicalTeamStateRoot(cwd), 'team', sanitized),
          true,
        );
      }
    }

    let resizeHookWarning: string | null = null;
    if (config.resize_hook_name && config.resize_hook_target) {
      const resizeHookName = config.resize_hook_name;
      const unregistered = unregisterResizeHook(config.resize_hook_target, resizeHookName);
      if (!unregistered && isTmuxAvailable()) {
        const baseSession = sessionName.split(':')[0];
        const teamSessions = listTeamSessions();
        if (teamSessions === null || teamSessions.includes(baseSession)) {
          resizeHookWarning = `failed to unregister resize hook ${resizeHookName}`;
        }
      }

    }
    if (resizeHookWarning) {
      console.warn(`[team shutdown] ${sanitized}: ${resizeHookWarning}; continuing teardown`);
    }
    const workerTeardown = await teardownWorkerPanes(
      shutdownPaneIds.filter((paneId) => !prekillResolvedWorkerPaneIds.has(paneId)),
      {
        leaderPaneId: effectiveLeaderPaneId,
        hudPaneId: restoredHudPaneId ?? effectiveHudPaneId,
        expectedPanePids: {
          ...Object.fromEntries(expectedSharedWorkerPanePids),
          ...Object.fromEntries(config.workers
            .filter((worker) => typeof worker.pane_id === 'string' && typeof worker.pid === 'number')
            .map((worker) => [worker.pane_id as string, worker.pid as number])),
        },
        authorizePaneKill: sharedSessionTopology
          ? (paneId) => {
            const expectedOwner = frozenSharedWorkerOwnerIds.get(paneId);
            if (expectedOwner === undefined) return false;
            const currentOwner = readPaneTeamOwnerTagResult(paneId);
            return currentOwner.status === 'value'
              && currentOwner.value === expectedOwner
              && expectedOwner === tmuxPaneOwnerId;
          }
          : undefined,
      },
    );
    const goneWorkerPaneIds = new Set([...prekillResolvedWorkerPaneIds, ...workerTeardown.provenGonePaneIds, ...workerTeardown.killedPaneIds]);
    if (goneWorkerPaneIds.size > 0 || (workerTeardown.proofUnavailable.length === 0 && workerTeardown.kill.failed === 0)) {
      config = await mutateShutdownConfig(config, cwd, (current) => {
        current.resize_hook_name = null;
        current.resize_hook_target = null;
        if (!restoredHudPaneId) {
          current.hud_pane_id = null;
          current.hud_pane_pid = undefined;
        }
        for (const worker of current.workers) {
          if (worker.pane_id && goneWorkerPaneIds.has(worker.pane_id)) {
            worker.pane_id = undefined;
            worker.pid = undefined;
          }
        }
      });
    }
    assertPaneTeardownProofsAvailable('shutdown', workerTeardown.proofUnavailable);
    if (workerTeardown.kill.failed > 0) {
      throw new Error(`shutdown_pane_teardown_failed:${workerTeardown.kill.failedPaneIds.join(',')}`);
    }
  } else if (config.worker_launch_mode === 'herdr') {
    const herdrTeardownFailures: string[] = [];
    let herdrWorkspaceClosed = false;
    for (const w of config.workers) {
      if (typeof w.pane_id !== 'string' || w.pane_id === '') continue;
      try {
        await interruptHerdrWorker(w.pane_id);
      } catch {
        // Best-effort interrupt: teardown below still removes the pane.
      }
      try {
        await teardownHerdrWorker(w.pane_id);
      } catch (error) {
        herdrTeardownFailures.push(`${w.name}:${error instanceof Error ? error.message : String(error)}`);
      }
    }
    const firstHerdrPane = config.workers
      .map((w) => w.pane_id)
      .find((paneId): paneId is string => typeof paneId === 'string' && paneId !== '');
    if (firstHerdrPane) {
      try {
        await destroyHerdrTeam(herdrWorkspaceIdFromPaneId(firstHerdrPane));
        herdrWorkspaceClosed = true;
      } catch (error) {
        herdrTeardownFailures.push(`workspace:${error instanceof Error ? error.message : String(error)}`);
      }
    }
    if (herdrTeardownFailures.length > 0 && !herdrWorkspaceClosed) {
      throw new Error(`shutdown_herdr_teardown_failed:${herdrTeardownFailures.join(',')}`);
    }
    if (herdrTeardownFailures.length > 0 && herdrWorkspaceClosed) {
      console.warn(`[team shutdown] ${sanitized}: herdr pane teardown issues: ${herdrTeardownFailures.join(',')}`);
    }
  } else if (config.worker_launch_mode === 'prompt') {
    const promptTeardownFailures: string[] = [];
    const promptTeardownResults: Map<string, { terminated: boolean }> = new Map();
    for (const w of config.workers) {
      const teardown = await teardownPromptWorker(
        sanitized,
        w.name,
        w.pid as number | undefined,
        cwd,
        'shutdown',
      );
      promptTeardownResults.set(w.name, { terminated: teardown.terminated });
      if (!teardown.terminated) {
        promptTeardownFailures.push(`${w.name}:${teardown.error || 'unknown_error'}`);
      }
    }
    // Persist successful prompt teardowns before aborting on failures (P1 4361203081).
    // This ensures a retry never signals a reused PID for successfully terminated workers.
    config = await mutateShutdownConfig(config, cwd, (current) => {
      for (const worker of current.workers) {
        const teardownResult = promptTeardownResults.get(worker.name);
        if (teardownResult?.terminated) {
          worker.pid = undefined;
        }
      }
    });
    if (promptTeardownFailures.length > 0) {
      throw new Error(`shutdown_prompt_teardown_failed:${promptTeardownFailures.join(',')}`);
    }
  }

  assertShutdownGitOperationsIdle(config, cwd);
  const shutdownReports = await prepareWorkerWorktreeShutdownReports(config, cwd);
  const provisionedWorktrees = collectProvisionedShutdownWorktrees(config);

  const commitHygieneEntries: TeamOperationalCommitEntry[] = [];
  for (const report of shutdownReports) {
    const worker = config.workers.find((entry) => entry.name === report.workerName);
    if (report.syntheticCommit) {
      commitHygieneEntries.push({
        recorded_at: new Date().toISOString(),
        operation: 'shutdown_checkpoint',
        worker_name: report.workerName,
        task_id: worker?.assigned_tasks[0],
        status: 'applied',
        operational_commit: report.syntheticCommit,
        source_commit: report.sourceRef,
        worktree_path: report.worktreePath,
        report_path: report.reportPath,
        detail: 'Runtime created a shutdown checkpoint commit to preserve worker worktree changes.',
      });
    }

    if (report.sourceRef && report.mergeOutcome !== 'skipped') {
      commitHygieneEntries.push({
        recorded_at: new Date().toISOString(),
        operation: 'shutdown_merge',
        worker_name: report.workerName,
        task_id: worker?.assigned_tasks[0],
        status: report.mergeOutcome === 'merged' ? 'applied' : report.mergeOutcome,
        operational_commit: report.mergeOutcome === 'merged' ? report.leaderHeadAfter : null,
        source_commit: report.sourceRef,
        leader_head_before: report.leaderHeadBefore,
        leader_head_after: report.leaderHeadAfter,
        worktree_path: report.worktreePath,
        report_path: report.reportPath,
        detail: report.mergeDetail,
      });
    }
  }

  const artifactCwd = resolveTeamCommitHygieneArtifactCwd(config, cwd);
  const taskView = await listTasks(sanitized, cwd)
  const internalLedger = await appendTeamCommitHygieneEntries(sanitized, commitHygieneEntries, artifactCwd)
  const commitHygieneArtifactTeamNames = resolveCommitHygieneArtifactTeamNames(config, sanitized);
  let commitHygieneArtifacts: TeamCommitHygieneArtifactPaths | null = null;
  for (const artifactTeamName of commitHygieneArtifactTeamNames) {
    const ledger = artifactTeamName === sanitized
      ? internalLedger
      : await appendTeamCommitHygieneEntries(artifactTeamName, internalLedger.entries, artifactCwd)
    const commitHygieneContext = buildTeamCommitHygieneContext({
      teamName: artifactTeamName,
      tasks: taskView,
      ledger,
    })
    const writtenArtifacts = await writeTeamCommitHygieneContext(artifactTeamName, commitHygieneContext, artifactCwd)
    commitHygieneArtifacts ??= writtenArtifacts
  }

  // Force stops workers; it is not permission to discard work that failed to save.
  for (const worktree of provisionedWorktrees) {
    const report = shutdownReports.find((entry) => entry.worktreePath === worktree.worktreePath);
    if (!report?.sourceRef || (report.mergeOutcome !== 'merged' && report.mergeOutcome !== 'noop')) {
      throw new Error(`shutdown_worktree_preservation_failed:${worktree.worktreePath}:${report?.mergeDetail ?? 'shutdown report unavailable'}; worktree and team state retained`);
    }
  }

  // 5. Remove worker worktree-root instructions and team-scoped fallback instructions.
  for (const worker of config.workers) {
    if (!worker.worktree_path || !worker.team_state_root) continue;
    try {
      await removeWorkerWorktreeRootAgentsFile(
        sanitized,
        worker.name,
        worker.team_state_root,
        worker.worktree_path,
      );
    } catch (err) {
      process.stderr.write(`[team/runtime] operation failed: ${err}\n`);
    }
  }
  try {
    await removeTeamWorkerInstructionsFile(sanitized, cwd);
  } catch (err) {
    process.stderr.write(`[team/runtime] operation failed: ${err}\n`);
  }
  restoreTeamModelInstructionsFile(sanitized);

  const cleanupErrors: string[] = [];
  for (const worktree of provisionedWorktrees) {
    const head = runGitCommand(worktree.repoRoot, ['rev-parse', 'HEAD'], worktree.worktreePath);
    const saved = head.ok && runGitCommand(worktree.repoRoot, ['merge-base', '--is-ancestor', head.stdout, 'HEAD'], cwd).ok;
    await removeGeneratedShutdownReport(worktree.repoRoot, worktree.worktreePath);
    await archiveIgnoredCompletionEvidence(worktree.worktreePath);
    const status = runGitCommand(worktree.repoRoot, ['status', '--porcelain', '--untracked-files=all', '--ignored', '--ignore-submodules=none'], worktree.worktreePath);
    if (!saved || !status.ok || status.stdout) {
      throw new Error(`shutdown_worktree_preservation_failed:${worktree.worktreePath}:worktree changed or could not be verified; worktree and team state retained`);
    }
  }
  if (provisionedWorktrees.length > 0) {
    assertShutdownGitOperationsIdle(config, cwd);
    // Keep recovery state if removal itself fails, including after a partial cleanup.
    await rollbackProvisionedWorktrees(provisionedWorktrees, {
      force: false,
      skipBranchDeletion: false,
    });
  }

  // Preserve detached-session authority for retries until worktrees are saved and removed.
  if (config.worker_launch_mode === 'interactive' && !detachedSessionDestroyed && !sessionName.includes(':')) {
    await destroyConfiguredDetachedTeamSession(sanitized, cwd, config);
  }

  // 7. Retire Team-scoped global projections before deleting the exact state
  // that proves their ownership. Hold the Team barrier across retirement and
  // deletion so a concurrent send cannot publish after the final scan.
  await withTeamTaskMembershipBarrier(sanitized, cwd, async () => {
    const terminalProjectionErrors: string[] = [];
    const terminalTargets = new Set(['leader-fixed', ...config.workers.map((worker) => worker.name)]);
    try {
      for (const request of await listDispatchRequests(sanitized, cwd)) terminalTargets.add(request.to_worker);
      await removeDispatchRequestsForWorkers(sanitized, [...terminalTargets], cwd);
    } catch (err) {
      terminalProjectionErrors.push(`removeDispatchRequestsForWorkers: ${String(err)}`);
    }
    try {
      await retireTeamMailboxMessages(sanitized, [...terminalTargets], cwd);
    } catch (err) {
      terminalProjectionErrors.push(`retireTeamMailboxMessages: ${String(err)}`);
    }
    try {
      await discardTeamNoticesForTeam(config.team_state_root ?? resolveCanonicalTeamStateRoot(cwd), sanitized);
    } catch (err) {
      terminalProjectionErrors.push(`discardTeamNoticesForTeam: ${String(err)}`);
    }
    cleanupErrors.push(...terminalProjectionErrors);

    // 8. Cleanup exact Team state only after its global projections are retired.
    let teamStateCleaned = false;
    if (terminalProjectionErrors.length === 0) {
      try {
        await cleanupTeamState(sanitized, cwd);
        teamStateCleaned = true;
      } catch (err) {
        cleanupErrors.push(`cleanupTeamState: ${String(err)}`);
      }
    }
    if (teamStateCleaned) {
      await syncTeamModeStateOnShutdown(sanitized, cwd, leaderSessionId);
    }
  });

  if (cleanupErrors.length > 0) {
    throw new Error(cleanupErrors.join(' | '));
  }

  return { commitHygieneArtifacts, configExisted: true };
}

/**
 * Resume monitoring an existing team.
 */
export async function resumeTeam(teamName: string, cwd: string): Promise<TeamRuntime | null> {
  const sanitized = resolveTeamNameForCurrentContext(teamName, cwd);
  const config = await readTeamConfig(sanitized, cwd);
  if (!config) return null;
  config.lifecycle_profile = 'default';
  const leaderCwd = config.leader_cwd ?? cwd;
  const approvedExecutionState = await resolvePersistedApprovedTeamExecutionContinuityState(
    sanitized,
    leaderCwd,
    config.team_state_root ?? resolveCanonicalTeamStateRoot(leaderCwd),
  );
  if (approvedExecutionState.status === 'malformed') {
    throw new Error(`approved_execution_binding_malformed:${sanitized}`);
  }
  if (approvedExecutionState.status === 'ambiguous') {
    throw new Error(
      `approved_execution_binding_ambiguous:${approvedExecutionState.binding.prd_path}:${approvedExecutionState.binding.task}`,
    );
  }
  if (approvedExecutionState.status === 'stale') {
    throw new Error(
      `approved_execution_binding_stale:${approvedExecutionState.binding.prd_path}:${approvedExecutionState.binding.task}`,
    );
  }
  if (config.worker_launch_mode === 'herdr') {
    const aliveSignals = await Promise.all(
      config.workers
        .filter((worker) => typeof worker.pane_id === 'string' && worker.pane_id !== '')
        .map((worker) => isHerdrWorkerAlive(worker.pane_id as string)),
    );
    if (!aliveSignals.some(Boolean)) return null;
  } else if (config.worker_launch_mode === 'prompt') {
    const handleTeamConfig = { ...config, name: sanitized };
    const hasLivePromptWorker = config.workers.some((worker) => isPromptWorkerAlive(handleTeamConfig, worker));
    if (!hasLivePromptWorker) return null;

    const missingHandles = config.workers
      .filter((worker) => {
        if (!Number.isFinite(worker.pid) || (worker.pid ?? 0) <= 0) return false;
        return probePidLiveness(worker.pid as number) !== 'gone';
      })
      .filter((worker) => !getPromptWorkerHandle(sanitized, worker.name));
    if (missingHandles.length > 0) {
      const detail = missingHandles.map((worker) => `${worker.name}:${worker.pid ?? 'unknown'}`).join(',');
      await appendTeamEvent(
        sanitized,
        {
          type: 'worker_stopped',
          worker: 'leader-fixed',
          reason: `prompt_resume_unavailable:missing_handle:${detail}`,
        },
        cwd,
      ).catch(() => {});
      return null;
    }
  } else {
    // Check if tmux session still exists
    const baseSession = config.tmux_session.split(':')[0];
    const teamSessions = getTeamTmuxSessions(sanitized);
    if (!teamSessions.includes(baseSession)) return null;
  }

  return {
    teamName: sanitized,
    sanitizedName: sanitized,
    sessionName: config.tmux_session,
    config,
    cwd,
  };
}

async function findActiveTeams(cwd: string, leaderSessionId: string): Promise<string[]> {
  const root = teamRuntimeTeamsRoot(cwd);
  if (!existsSync(root)) return [];
  const listedSessions = listTeamSessions();
  const sessions = listedSessions !== null ? new Set(listedSessions) : null;

  const entries = await readdir(root, { withFileTypes: true });
  const active: string[] = [];
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    const teamName = e.name;
    const cfg = await readTeamConfig(teamName, cwd);
    const manifest = await readTeamManifestV2(teamName, cwd);
    const governance = resolveGovernancePolicy(manifest?.governance);
    if (governance.one_team_per_leader_session === false) continue;
    const workerLaunchMode = cfg?.worker_launch_mode
      ?? manifest?.policy?.worker_launch_mode
      ?? 'interactive';
    const tmuxSession = (manifest?.tmux_session || cfg?.tmux_session || `omx-team-${teamName}`).split(':')[0];
    if (leaderSessionId) {
      const ownerSessionId = manifest?.leader?.session_id?.trim() ?? '';
      if (ownerSessionId && ownerSessionId !== leaderSessionId) continue;
    }
    if (workerLaunchMode === 'prompt') {
      if ((cfg?.workers ?? []).some((worker) => isPromptWorkerAlive(cfg!, worker))) {
        active.push(teamName);
      }
      continue;
    }
    if (workerLaunchMode === 'herdr') {
      const herdrAlive = await Promise.all(
        (cfg?.workers ?? [])
          .filter((worker) => typeof worker.pane_id === 'string' && worker.pane_id !== '')
          .map((worker) => isHerdrWorkerAlive(worker.pane_id as string)),
      );
      if (herdrAlive.some(Boolean)) {
        active.push(teamName);
      }
      continue;
    }
    if (sessions === null) {
      // An interactive (tmux) team exists but tmux cannot be queried.
      throw new Error('tmux_session_query_unavailable');
    }
    if (sessions.has(tmuxSession)) active.push(teamName);
  }
  return active;
}

async function detectAndCleanStaleTeam(
  teamName: string,
  leaderCwd: string,
  workerCount: number,
  confirmFn?: (summary: StaleTeamSummary) => Promise<boolean>,
): Promise<void> {
  const stateDir = teamRuntimeTeamRoot(teamName, leaderCwd);
  if (!existsSync(stateDir)) return;

  const existingConfig = await readTeamConfig(teamName, leaderCwd);
  if (existingConfig?.worker_launch_mode === 'herdr') {
    // Herdr teams have no tmux session; liveness comes from their panes.
    const herdrAlive = await Promise.all(
      (existingConfig.workers ?? [])
        .filter((worker) => typeof worker.pane_id === 'string' && worker.pane_id !== '')
        .map((worker) => isHerdrWorkerAlive(worker.pane_id as string)),
    );
    if (herdrAlive.some(Boolean)) return;
  } else {
    const listedSessions = listTeamSessions();
    if (listedSessions === null) return;
    const sessions = new Set(listedSessions);
    if (sessions.has(`omx-team-${teamName}`)) return;
  }

  const repoRootResult = spawnSync('git', ['rev-parse', '--show-toplevel'], {
    cwd: leaderCwd, encoding: 'utf-8', windowsHide: true,
  });
  if (repoRootResult.status !== 0) return;
  const repoRoot = repoRootResult.stdout.trim();

  const worktreePaths: string[] = [];
  for (let i = 1; i <= workerCount; i++) {
    const wtPath = join(repoRoot, '.omx', 'team', teamName, 'worktrees', `worker-${i}`);
    if (existsSync(wtPath)) worktreePaths.push(wtPath);
  }

  if (worktreePaths.length === 0) {
    await cleanupTeamState(teamName, leaderCwd);
    return;
  }

  const hasDirtyWorktrees = worktreePaths.some((p) => {
    try { return isWorktreeDirty(p); } catch { return false; }
  });

  const summary: StaleTeamSummary = { teamName, worktreePaths, statePath: stateDir, hasDirtyWorktrees };

  if (!confirmFn) {
    throw new Error(
      `stale_team_artifacts:${teamName}:${worktreePaths.length}_worktrees:` +
      'pass_confirmStaleCleanup_or_manually_remove',
    );
  }

  const confirmed = await confirmFn(summary);
  if (!confirmed) {
    throw new Error(
      `stale_team_cleanup_declined:${teamName}:` +
      'manually_remove_worktrees_and_state_before_retrying',
    );
  }

  for (const wtPath of worktreePaths) {
    await removeWorktreeForce(repoRoot, wtPath);
  }
  await cleanupTeamState(teamName, leaderCwd);
}

async function resolveLeaderSessionId(cwd: string, env: NodeJS.ProcessEnv = process.env): Promise<string> {
  const fromEnv = env.OMX_SESSION_ID || env.CODEX_SESSION_ID || env.SESSION_ID;
  if (fromEnv && fromEnv.trim() !== '') return fromEnv.trim();

  const p = teamRuntimeSessionPath(cwd);
  if (!existsSync(p)) return '';
  try {
    const raw = await readFile(p, 'utf-8');
    const parsed = JSON.parse(raw) as { session_id?: unknown };
    if (typeof parsed.session_id === 'string' && parsed.session_id.trim() !== '') return parsed.session_id.trim();
  } catch (err) {
    process.stderr.write(`[team/runtime] operation failed: ${err}\n`);
    return '';
  }
  return '';
}

async function isTaskApprovedForExecution(teamName: string, taskId: string, cwd: string): Promise<boolean> {
  const record = await readTaskApproval(teamName, taskId, cwd);
  return record?.status === 'approved';
}

async function emitMonitorWorkerEvents(
  teamName: string,
  workers: TeamSnapshot['workers'],
  previous: TeamMonitorSnapshotState | null,
  workerLaunchMode: TeamConfig['worker_launch_mode'],
  cwd: string,
): Promise<void> {
  for (const worker of workers) {
    const prevAlive = previous?.workerAliveByName[worker.name];
    const shouldEmitInitialPromptWorkerStop = workerLaunchMode === 'prompt' && prevAlive === undefined;
    if ((prevAlive === true || shouldEmitInitialPromptWorkerStop) && worker.alive === false) {
      await appendTeamEvent(
        teamName,
        {
          type: 'worker_stopped',
          worker: worker.name,
          task_id: worker.status.current_task_id,
          message_id: null,
          reason: worker.status.reason,
        },
        cwd
      );
       await emitCanonicalWorkerEvent(cwd, 'worker.stalled', {
        worker: worker.name,
        task_id: worker.status.current_task_id,
        reason: worker.status.reason || 'worker_stopped',
        status: 'worker.stalled',
      });
    }

    const prevState = previous?.workerStateByName[worker.name];
    if (prevState && prevState !== worker.status.state) {
      await appendTeamEvent(
        teamName,
        {
          type: 'worker_state_changed',
          worker: worker.name,
          task_id: worker.status.current_task_id,
          message_id: null,
          reason: worker.status.reason,
          state: worker.status.state,
          prev_state: prevState,
        },
        cwd
      );
       if (worker.status.state === 'working' && (prevState === 'blocked' || prevState === 'failed' || prevState === 'unknown')) {
        await emitCanonicalWorkerEvent(cwd, 'worker.recovered', {
          worker: worker.name,
          task_id: worker.status.current_task_id,
          reason: worker.status.reason || `state_transition:${prevState}->${worker.status.state}`,
          recovery: 'state_transition',
          status: 'worker.recovered',
        });
      }
    }

    if (prevState && prevState !== 'idle' && worker.status.state === 'idle') {
      await appendTeamEvent(
        teamName,
        {
          type: 'worker_idle',
          worker: worker.name,
          task_id: worker.status.current_task_id,
          message_id: null,
          reason: undefined,
          prev_state: prevState,
          state: 'idle',
          source_type: 'worker_idle',
        },
        cwd
      );
    }
  }
}

/** Backend-aware worker liveness: prompt children, herdr panes, or tmux panes. */
async function isTeamWorkerAliveForMode(
  config: TeamConfig,
  sessionName: string,
  worker: TeamConfig['workers'][number],
): Promise<boolean> {
  if (config.worker_launch_mode === 'prompt') {
    return isPromptWorkerAlive(config, worker);
  }
  if (config.worker_launch_mode === 'herdr') {
    if (typeof worker.pane_id !== 'string' || worker.pane_id === '') return false;
    return isHerdrWorkerAlive(worker.pane_id);
  }
  return isWorkerAlive(sessionName, worker.index, worker.pane_id, worker.pid, config.tmux_pane_owner_id ?? undefined, config.hud_pane_id ?? undefined);
}

async function notifyWorkerOutcome(config: TeamConfig, workerIndex: number, message: string, workerPaneId?: string): Promise<DispatchOutcome> {
  const worker = config.workers.find((candidate) => candidate.index === workerIndex);
  if (!worker) return { ok: false, transport: 'none', reason: 'worker_not_found' };

  if (config.worker_launch_mode === 'herdr') {
    if (typeof worker.pane_id !== 'string' || worker.pane_id === '') {
      return { ok: false, transport: 'herdr_prompt', reason: 'herdr_pane_id_missing' };
    }
    try {
      await submitToHerdrWorker(worker.pane_id, message);
      return { ok: true, transport: 'herdr_prompt', reason: 'herdr_prompt_sent' };
    } catch (error) {
      return {
        ok: false,
        transport: 'herdr_prompt',
        reason: `herdr_prompt_failed:${error instanceof Error ? error.message : String(error)}`,
      };
    }
  }

  if (config.worker_launch_mode === 'prompt') {
    const handle = getPromptWorkerHandle(config.name, worker.name);
    if (!handle) return { ok: false, transport: 'prompt_stdin', reason: 'prompt_worker_handle_missing' };
    try {
      sendToWorkerStdin(handle.child.stdin, message);
      return { ok: true, transport: 'prompt_stdin', reason: 'prompt_stdin_sent' };
    } catch (error) {
      return {
        ok: false,
        transport: 'prompt_stdin',
        reason: `prompt_stdin_failed:${error instanceof Error ? error.message : String(error)}`,
      };
    }
  }

  if (!config.tmux_session || !isTmuxAvailable()) {
    return { ok: false, transport: 'tmux_send_keys', reason: 'tmux_unavailable' };
  }
  try {
    await sendToWorker(config.tmux_session, workerIndex, message, workerPaneId, worker.worker_cli, worker.pid ?? undefined, config.tmux_pane_owner_id ?? undefined, config.hud_pane_id ?? undefined);
    return { ok: true, transport: 'tmux_send_keys', reason: 'tmux_send_keys_sent' };
  } catch (error) {
    return {
      ok: false,
      transport: 'tmux_send_keys',
      reason: `tmux_send_keys_failed:${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

function resolveDispatchPolicy(
  manifestPolicy: TeamPolicy | null | undefined,
  workerLaunchMode: TeamConfig['worker_launch_mode'],
): TeamPolicy {
  return normalizeTeamPolicy(manifestPolicy, {
    display_mode: manifestPolicy?.display_mode === 'split_pane' ? 'split_pane' : 'auto',
    worker_launch_mode: workerLaunchMode,
  });
}

function isLeaderPaneMissingMailboxPersistedOutcome(params: {
  workerName: string;
  paneId?: string;
  outcome: DispatchOutcome;
}): boolean {
  const { workerName, paneId, outcome } = params;
  return workerName === 'leader-fixed'
    && !paneId
    && outcome.ok
    && outcome.reason === 'leader_pane_missing_mailbox_persisted';
}

async function markDispatchRequestLeaderPaneMissingDeferred(params: {
  teamName: string;
  requestId: string;
  messageId?: string;
  cwd: string;
}): Promise<void> {
  const { teamName, requestId, messageId, cwd } = params;
  const current = await readDispatchRequest(teamName, requestId, cwd);
  if (!current) return;
  if (current.status !== 'pending') return;

  await transitionDispatchRequest(
    teamName,
    requestId,
    current.status,
    current.status,
    {
      message_id: messageId ?? current.message_id,
      last_reason: 'leader_pane_missing_deferred',
    },
    cwd,
  ).catch(() => {});
}


async function attemptStartupDirectTrigger(params: {
  teamName: string;
  config: TeamConfig;
  workerName: string;
  workerIndex: number;
  paneId?: string;
  workerCli?: TeamWorkerCli;
  finalArgs?: readonly string[];
  triggerMessage: string;
  intent?: TeamReminderIntent;
  taskIds: string[];
  cwd: string;
  timing: StartupTimingRecorder;
}): Promise<DispatchOutcome | null> {
  const {
    teamName,
    config,
    workerName,
    workerIndex,
    paneId,
    workerCli,
    finalArgs,
    triggerMessage,
    intent,
    taskIds,
    cwd,
    timing,
  } = params;

  const safety = await evaluateStartupDirectTriggerSafety(config.tmux_session, workerIndex, paneId, workerCli, finalArgs);
  if (!safety.safe) {
    timing.mark('startup_direct_bypass', {
      worker: workerName,
      pane_id: paneId,
      ok: false,
      reason: `startup_direct_unsafe:${safety.reason}`,
    });
    if (safety.reason === 'codex_bypass_mdm_incompatible') {
      return { ok: false, transport: 'none', reason: safety.reason };
    }
    return null;
  }

  const queued = await queueInboxNotification({
    teamName,
    workerName,
    workerIndex,
    paneId,
    triggerMessage,
    intent,
    cwd,
    transportPreference: 'transport_direct',
    fallbackAllowed: false,
    inboxCorrelationKey: `startup-direct:${workerName}`,
    notify: (_target, message) => notifyWorkerOutcome(config, workerIndex, message, paneId),
  });
  timing.mark('dispatch_queued', {
    worker: workerName,
    pane_id: paneId,
    ok: queued.ok,
    reason: queued.reason,
    transport: queued.transport,
    request_id: queued.request_id,
  });
  timing.mark('direct_fallback', {
    worker: workerName,
    pane_id: paneId,
    ok: queued.ok,
    reason: queued.ok ? `startup_direct_trigger_sent:${safety.reason}` : queued.reason,
    transport: queued.transport,
    request_id: queued.request_id,
  });
  if (!queued.ok) return queued;

  const effectiveWorkerCli = workerCli ?? 'codex';
  const workerStartupEvidence = await waitForWorkerStartupEvidence({
    teamName,
    workerName,
    workerCli: effectiveWorkerCli,
    cwd,
    timeoutMs: 0,
    pollMs: STARTUP_EVIDENCE_POLL_MS,
  });
  timing.mark('startup_evidence', {
    worker: workerName,
    pane_id: paneId,
    ok: workerStartupEvidence !== 'none',
    reason: workerStartupEvidence,
    transport: queued.transport,
    request_id: queued.request_id,
  });

  const reason = workerStartupEvidence === 'none'
    ? `${effectiveWorkerCli}_startup_direct_no_evidence:${safety.reason}`
    : `startup_direct_trigger_sent:${safety.reason}`;
  if ((effectiveWorkerCli === 'codex' || effectiveWorkerCli === 'claude') && workerStartupEvidence === 'none') {
    await recordRecoverableStartupIssue({
      teamName,
      workerName,
      taskIds,
      reason,
      cwd,
    });
    return {
      ...queued,
      ok: false,
      reason,
    };
  }

  return {
    ...queued,
    reason,
  };
}

async function dispatchCriticalInboxInstruction(params: {
  teamName: string;
  config: TeamConfig;
  workerName: string;
  workerIndex: number;
  paneId?: string;
  workerCli?: TeamWorkerCli;
  triggerMessage: string;
  intent?: TeamReminderIntent;
  cwd: string;
  dispatchPolicy: TeamPolicy;
  inboxCorrelationKey: string;
  requireWorkerStartupEvidence?: boolean;
  startupEvidenceTimeoutMs?: number;
  startupReadyPromptObserved?: boolean;
  startupTiming?: StartupTimingRecorder;
}): Promise<DispatchOutcome> {
  const {
    teamName,
    config,
    workerName,
    workerIndex,
    paneId,
    workerCli,
    triggerMessage,
    intent,
    cwd,
    dispatchPolicy,
    inboxCorrelationKey,
    requireWorkerStartupEvidence,
    startupEvidenceTimeoutMs,
    startupReadyPromptObserved = false,
    startupTiming,
  } = params;
  const noteTiming = (phase: StartupTimingPhase, details?: Omit<StartupTimingEvent, 'phase' | 'at' | 'elapsed_ms'>) => {
    startupTiming?.mark(phase, { worker: workerName, pane_id: paneId, ...details });
  };

  if (config.worker_launch_mode === 'prompt') {
    return await queueInboxNotification({
      teamName,
      workerName,
      workerIndex,
      paneId,
      triggerMessage,
      intent,
      cwd,
      transportPreference: 'prompt_stdin',
      fallbackAllowed: false,
      inboxCorrelationKey,
      notify: (_target, message) => notifyWorkerOutcome(config, workerIndex, message, paneId),
    });
  }

  if (dispatchPolicy.dispatch_mode === 'transport_direct') {
    return await queueInboxNotification({
      teamName,
      workerName,
      workerIndex,
      paneId,
      triggerMessage,
      intent,
      cwd,
      transportPreference: 'transport_direct',
      fallbackAllowed: false,
      inboxCorrelationKey,
      notify: (_target, message) => notifyWorkerOutcome(config, workerIndex, message, paneId),
    });
  }

  const queued = await queueInboxNotification({
    teamName,
    workerName,
    workerIndex,
    paneId,
    triggerMessage,
    intent,
    cwd,
    transportPreference: 'hook_preferred_with_fallback',
    fallbackAllowed: true,
    inboxCorrelationKey,
    notify: () => ({ ok: true, transport: 'hook', reason: 'queued_for_hook_dispatch' }),
  });
  noteTiming('dispatch_queued', {
    ok: queued.ok,
    reason: queued.reason,
    transport: queued.transport,
    request_id: queued.request_id,
  });

  if (!queued.request_id) return { ...queued, ok: false, reason: 'dispatch_request_missing_id' };

  const receipt = await waitForDispatchReceipt(teamName, queued.request_id, cwd, {
    timeoutMs: dispatchPolicy.dispatch_ack_timeout_ms,
    pollMs: 50,
  });
  if (receipt) {
    noteTiming('hook_receipt', {
      ok: receipt.status === 'delivered' || receipt.status === 'notified',
      reason: receipt.status,
      transport: 'hook',
      request_id: queued.request_id,
    });
  }
  if (receipt?.status === 'delivered') {
    return { ok: true, transport: 'hook', reason: 'hook_receipt_delivered', request_id: queued.request_id };
  }
  const requiresObservedStartupEvidence = requireWorkerStartupEvidence === true
    && (workerCli === 'claude' || workerCli === 'codex');
  let startupEvidence: WorkerStartupEvidence = 'none';
  if (receipt?.status === 'notified') {
    if (!requiresObservedStartupEvidence) {
      return { ok: true, transport: 'hook', reason: 'hook_receipt_notified', request_id: queued.request_id };
    }
    if (startupReadyPromptObserved) {
      return {
        ok: true,
        transport: 'hook',
        reason: 'hook_receipt_notified_with_ready_prompt',
        request_id: queued.request_id,
      };
    }
    startupEvidence = await waitForWorkerStartupEvidence({
      teamName,
      workerName,
      workerCli,
      cwd,
      timeoutMs: startupEvidenceTimeoutMs,
    });
    noteTiming('startup_evidence', {
      ok: startupEvidence !== 'none',
      reason: startupEvidence,
      transport: 'hook',
      request_id: queued.request_id,
    });
    if (startupEvidence !== 'none') {
      return {
        ok: true,
        transport: 'hook',
        reason: `hook_receipt_notified_with_${startupEvidence}`,
        request_id: queued.request_id,
      };
    }
  }
  if (receipt?.status === 'failed') {
    const fallback = await notifyWorkerOutcome(config, workerIndex, triggerMessage, paneId);
    if (fallback.ok) {
      const fallbackStartupEvidence = startupReadyPromptObserved
        ? 'ready_prompt'
        : await waitForRequiredStartupEvidenceAfterDirectFallback({
          requireWorkerStartupEvidence,
          workerCli,
          teamName,
          workerName,
          cwd,
          timeoutMs: startupEvidenceTimeoutMs,
        });
      noteTiming('startup_evidence', {
        ok: fallbackStartupEvidence !== 'none',
        reason: fallbackStartupEvidence,
        transport: fallback.transport,
        request_id: queued.request_id,
      });
      if (requiresObservedStartupEvidence && fallbackStartupEvidence === 'none') {
        await transitionDispatchRequest(
          teamName,
          queued.request_id,
          'failed',
          'failed',
          { last_reason: `${workerCli}_startup_no_evidence_after_fallback:${fallback.reason}` },
          cwd,
        ).catch(() => {});
        return {
          ok: false,
          transport: fallback.transport,
          reason: `${workerCli}_startup_no_evidence_after_fallback:${fallback.reason}`,
          request_id: queued.request_id,
        };
      }
      const current = await readDispatchRequest(teamName, queued.request_id, cwd);
      if (current) {
        await transitionDispatchRequest(
          teamName,
          queued.request_id,
          current.status,
          'failed',
          { last_reason: `fallback_confirmed_after_failed_receipt:${fallback.reason}` },
          cwd,
        ).catch(() => {});
      }
      return {
        ok: true,
        transport: fallback.transport,
        reason: `fallback_confirmed_after_failed_receipt:${fallback.reason}`,
        request_id: queued.request_id,
      };
    }
    await transitionDispatchRequest(
      teamName,
      queued.request_id,
      receipt.status,
      'failed',
      { last_reason: `fallback_attempted_but_unconfirmed:${fallback.reason}` },
      cwd,
    ).catch(() => {});
    return {
      ok: false,
      transport: fallback.transport,
      reason: `fallback_attempted_but_unconfirmed:${fallback.reason}`,
      request_id: queued.request_id,
    };
  }

  const fallback = await notifyWorkerOutcome(config, workerIndex, triggerMessage, paneId);
  noteTiming('direct_fallback', {
    ok: fallback.ok,
    reason: fallback.reason,
    transport: fallback.transport,
    request_id: queued.request_id,
  });
  const startupFallbackLabel = receipt?.status === 'notified' && requiresObservedStartupEvidence
    ? `${workerCli}_startup_no_evidence`
    : null;
  const fallbackFailureReason = startupFallbackLabel
    ? `${startupFallbackLabel}_fallback_failed:${fallback.reason}`
    : `fallback_attempted_but_unconfirmed:${fallback.reason}`;
  if (fallback.ok) {
    const fallbackStartupEvidence = startupReadyPromptObserved
      ? 'ready_prompt'
      : await waitForRequiredStartupEvidenceAfterDirectFallback({
        requireWorkerStartupEvidence,
        workerCli,
        teamName,
        workerName,
        cwd,
        timeoutMs: startupEvidenceTimeoutMs,
      });
    noteTiming('startup_evidence', {
      ok: fallbackStartupEvidence !== 'none',
      reason: fallbackStartupEvidence,
      transport: fallback.transport,
      request_id: queued.request_id,
    });
    if (requiresObservedStartupEvidence && fallbackStartupEvidence === 'none') {
      const current = await readDispatchRequest(teamName, queued.request_id, cwd);
      if (current && current.status !== 'failed') {
        await transitionDispatchRequest(
          teamName,
          queued.request_id,
          current.status,
          'failed',
          { last_reason: `${workerCli}_startup_no_evidence_after_fallback:${fallback.reason}` },
          cwd,
        ).catch(() => {});
      }
      return {
        ok: false,
        transport: fallback.transport,
        reason: `${workerCli}_startup_no_evidence_after_fallback:${fallback.reason}`,
        request_id: queued.request_id,
      };
    }
    const marked = await markDispatchRequestNotified(
      teamName,
      queued.request_id,
      { last_reason: `fallback_confirmed:${fallback.reason}` },
      cwd,
    );
    if (!marked) {
      const current = await readDispatchRequest(teamName, queued.request_id, cwd);
      if (current) {
        await transitionDispatchRequest(
          teamName,
          queued.request_id,
          current.status,
          'failed',
          { last_reason: `fallback_confirmed_after_failed_receipt:${fallback.reason}` },
          cwd,
        ).catch(() => {});
      }
    }
    return {
      ok: true,
      transport: fallback.transport,
      reason: startupFallbackLabel
        ? `${startupFallbackLabel}_fallback_confirmed:${fallback.reason}`
        : `hook_timeout_fallback_confirmed:${fallback.reason}`,
      request_id: queued.request_id,
    };
  }

  const current = await readDispatchRequest(teamName, queued.request_id, cwd);
  if (current && current.status !== 'failed') {
    await transitionDispatchRequest(
      teamName,
      queued.request_id,
      current.status,
      'failed',
      { last_reason: fallbackFailureReason },
      cwd,
    ).catch(() => {});
  }
  return {
    ok: false,
    transport: fallback.transport,
    reason: fallbackFailureReason,
    request_id: queued.request_id,
  };
}

async function waitForRequiredStartupEvidenceAfterDirectFallback(params: {
  requireWorkerStartupEvidence?: boolean;
  workerCli?: TeamWorkerCli;
  teamName: string;
  workerName: string;
  cwd: string;
  timeoutMs?: number;
}): Promise<WorkerStartupEvidence> {
  const {
    requireWorkerStartupEvidence,
    workerCli,
    teamName,
    workerName,
    cwd,
    timeoutMs,
  } = params;
  const requiresObservedStartupEvidence = requireWorkerStartupEvidence === true
    && (workerCli === 'claude' || workerCli === 'codex');
  if (!requiresObservedStartupEvidence || !workerCli) {
    return 'none';
  }
  return await waitForWorkerStartupEvidence({
    teamName,
    workerName,
    workerCli,
    cwd,
    timeoutMs,
  });
}

async function finalizeHookPreferredMailboxDispatch(params: {
  teamName: string;
  requestId: string;
  workerName: string;
  workerIndex?: number;
  paneId?: string;
  messageId: string;
  triggerMessage: string;
  intent?: TeamDispatchRequest['intent'];
  config: TeamConfig;
  dispatchPolicy: TeamPolicy;
  cwd: string;
  fallbackNotify?: () => DispatchOutcome | Promise<DispatchOutcome>;
}): Promise<DispatchOutcome> {
  const {
    teamName,
    requestId,
    workerName,
    workerIndex,
    paneId,
    messageId,
    triggerMessage,
    intent,
    config,
    dispatchPolicy,
    cwd,
    fallbackNotify,
  } = params;
  const receipt = await waitForDispatchReceipt(teamName, requestId, cwd, {
    timeoutMs: dispatchPolicy.dispatch_ack_timeout_ms,
    pollMs: 50,
  });
  if (receipt && (receipt.status === 'notified' || receipt.status === 'delivered')) {
    await markMessageNotified(teamName, workerName, messageId, cwd).catch(() => false);
    const outcome = { ok: true, transport: 'hook', reason: `hook_receipt_${receipt.status}`, request_id: requestId, message_id: messageId } as const;
    await logRuntimeDispatchOutcome({ cwd, teamName, workerName, requestId, messageId, intent, outcome });
    return outcome;
  }

  const fallback: DispatchOutcome = fallbackNotify
    ? await fallbackNotify()
    : (typeof workerIndex === 'number'
      ? await notifyWorkerOutcome(config, workerIndex, triggerMessage, paneId)
      : { ok: false, transport: 'none', reason: 'missing_worker_index' });
  if (receipt?.status === 'failed') {
    if (fallback.ok) {
      await markMessageNotified(teamName, workerName, messageId, cwd).catch(() => false);
      const current = await readDispatchRequest(teamName, requestId, cwd);
      if (current) {
        await transitionDispatchRequest(
          teamName,
          requestId,
          current.status,
          'failed',
          { message_id: messageId, last_reason: `fallback_confirmed_after_failed_receipt:${fallback.reason}` },
          cwd,
        ).catch(() => null);
      }
      const outcome = {
        ok: true,
        transport: fallback.transport,
        reason: `fallback_confirmed_after_failed_receipt:${fallback.reason}`,
        request_id: requestId,
        message_id: messageId,
      } as const;
      await logRuntimeDispatchOutcome({ cwd, teamName, workerName, requestId, messageId, intent, outcome });
      return outcome;
    }
    await transitionDispatchRequest(
      teamName,
      requestId,
      'failed',
      'failed',
      { message_id: messageId, last_reason: `fallback_attempted_but_unconfirmed:${fallback.reason}` },
      cwd,
    ).catch(() => {});
    const outcome = {
      ok: false,
      transport: fallback.transport,
      reason: `fallback_attempted_but_unconfirmed:${fallback.reason}`,
      request_id: requestId,
      message_id: messageId,
    } as const;
    await logRuntimeDispatchOutcome({ cwd, teamName, workerName, requestId, messageId, intent, outcome });
    return outcome;
  }

  if (fallback.ok) {
    if (isLeaderPaneMissingMailboxPersistedOutcome({ workerName, paneId, outcome: fallback })) {
      await markDispatchRequestLeaderPaneMissingDeferred({
        teamName,
        requestId,
        messageId,
        cwd,
      });
      const outcome = {
        ok: true,
        transport: fallback.transport,
        reason: 'leader_pane_missing_mailbox_persisted',
        request_id: requestId,
        message_id: messageId,
      } as const;
      await logRuntimeDispatchOutcome({ cwd, teamName, workerName, requestId, messageId, intent, outcome });
      return outcome;
    }

    await markMessageNotified(teamName, workerName, messageId, cwd).catch(() => false);
    const marked = await markDispatchRequestNotified(
      teamName,
      requestId,
      { message_id: messageId, last_reason: `fallback_confirmed:${fallback.reason}` },
      cwd,
    );
    if (!marked) {
      const current = await readDispatchRequest(teamName, requestId, cwd);
      if (current) {
        await transitionDispatchRequest(
          teamName,
          requestId,
          current.status,
          'failed',
          { message_id: messageId, last_reason: `fallback_confirmed_after_failed_receipt:${fallback.reason}` },
          cwd,
        ).catch(() => {});
      }
    }
    const outcome = {
      ok: true,
      transport: fallback.transport,
      reason: `hook_timeout_fallback_confirmed:${fallback.reason}`,
      request_id: requestId,
      message_id: messageId,
    } as const;
    await logRuntimeDispatchOutcome({ cwd, teamName, workerName, requestId, messageId, intent, outcome });
    return outcome;
  }

  const current = await readDispatchRequest(teamName, requestId, cwd);
  if (current) {
    await transitionDispatchRequest(
      teamName,
      requestId,
      current.status,
      'failed',
      { message_id: messageId, last_reason: `fallback_attempted_but_unconfirmed:${fallback.reason}` },
      cwd,
    ).catch(() => {});
  }
  const outcome = {
    ok: false,
    transport: fallback.transport,
    reason: `fallback_attempted_but_unconfirmed:${fallback.reason}`,
    request_id: requestId,
    message_id: messageId,
  } as const;
  await logRuntimeDispatchOutcome({ cwd, teamName, workerName, requestId, messageId, intent, outcome });
  return outcome;
}

async function notifyLeaderAsync(config: TeamConfig, message: string, cwd: string): Promise<DispatchOutcome> {
  // Canonical leader delivery is durable mailbox persistence plus HUD-owned
  // authority processing. Team runtime must not directly inject into the
  // leader pane from this fallback path.
  const { notifyLeaderMailboxAsync } = await import('./tmux-session.js');
  const persisted = await notifyLeaderMailboxAsync(config.name, 'system', message, cwd);
  if (!persisted) {
    return { ok: false, transport: 'mailbox', reason: 'leader_mailbox_notify_failed' };
  }
  if (!config.leader_pane_id) {
    return { ok: true, transport: 'mailbox', reason: 'leader_pane_missing_mailbox_persisted' };
  }
  return { ok: true, transport: 'mailbox', reason: 'leader_mailbox_notified' };
}

async function deliverPendingMailboxMessages(
  teamName: string,
  config: TeamConfig,
  workers: TeamSnapshot['workers'],
  previousNotifications: Record<string, string>,
  dispatchPolicy: TeamPolicy,
  cwd: string,
): Promise<Record<string, string>> {
  const nextNotifications: Record<string, string> = {};
  const pendingIdsAcrossTeam = new Set<string>();
  // Collect enqueued requests: request ID => { workerName, workerInfo, messageId }
  const enqueuedRequests: Array<{ workerName: string; workerInfo: WorkerInfo; messageId: string; requestId: string }> = [];

  // Phase 1+1.5: Identify, re-validate, and enqueue unnotified messages inside the barrier.
  // The structure is: Phase 1 discovery → test hook → Phase 1.5 re-validation/enqueue
  // This ensures the hook runs after initial discovery but before the final validation step.
  await withTeamTaskMembershipBarrier(teamName, cwd, async () => {
    // Phase 1: Discover pending messages across all workers.
    type DiscoveredWorkerData = {
      worker: typeof workers[number];
      workerInfo: WorkerInfo;
      pending: Awaited<ReturnType<typeof listMailboxMessages>>;
      unnotified: Awaited<ReturnType<typeof listMailboxMessages>>;
    };
    const discoveredByWorker = new Map<string, DiscoveredWorkerData>();
    
    for (const worker of workers) {
      const workerInfo = config.workers.find((w) => w.name === worker.name);
      if (!workerInfo) continue;
      const mailbox = await listMailboxMessages(teamName, worker.name, cwd);
      const pending = mailbox.filter((m) => !m.delivered_at);
      if (pending.length === 0) continue;

      const pendingIds = pending.map((m) => m.message_id);
      for (const id of pendingIds) pendingIdsAcrossTeam.add(id);

      // Preserve already-tracked notification timestamps in the next snapshot.
      for (const msg of pending) {
        nextNotifications[msg.message_id] = msg.notified_at || previousNotifications[msg.message_id] || '';
      }

      // Only notify for messages that have never been successfully notified.
      // Using a message-ID set prevents re-notification on every monitor poll
      // (issue #116). A message is considered notified when either:
      //   - notified_at is set in the mailbox file (persisted by markMessageNotified), or
      //   - the message_id exists in previousNotifications from the last snapshot.
      // Both checks use Boolean() so an empty-string value is treated as unnotified.
      const unnotified = pending.filter(
        (m) => !m.notified_at && !previousNotifications[m.message_id],
      );
      if (unnotified.length === 0) continue;
      if (!worker.alive) continue;

      discoveredByWorker.set(worker.name, { worker, workerInfo, pending, unnotified });
    }
    
    // Test hook: allow injecting operations between Phase 1 (discovery) and Phase 1.5 (re-validation/enqueue).
    // This enables testing that the Phase 1.5 re-validation prevents stale enqueues.
    const hook = mailboxDeliveryAfterPhase1HookForTest;
    if (hook) {
      await hook(teamName, cwd);
    }
    
    // Phase 1.5: Re-validate and enqueue unnotified messages.
    // Must run after the test hook so we can detect changes (e.g., marks-as-delivered) from the hook.
    for (const { worker, workerInfo, unnotified } of discoveredByWorker.values()) {
      for (const msg of unnotified) {
        // Re-validate that the message is still unnotified inside the barrier,
        // since an acknowledgement (send-side operation) could have raced and
        // marked it delivered after the initial discovery, or the test hook could have changed state.
        const currentMailbox = await listMailboxMessages(teamName, worker.name, cwd);
        const currentMsg = currentMailbox.find((m) => m.message_id === msg.message_id);
        if (!currentMsg || currentMsg.delivered_at) {
          // Message was acked after our discovery; skip it.
          continue;
        }
        
        // Phase 1.5 final check: Re-validate one final time that the message is still undelivered,
        // since an ack could land between the previous check and this enqueue.
        const preEnqueueMailbox = await listMailboxMessages(teamName, worker.name, cwd);
        const preEnqueueMsg = preEnqueueMailbox.find((m) => m.message_id === currentMsg.message_id);
        if (!preEnqueueMsg || preEnqueueMsg.delivered_at) {
          // Message was acked; skip enqueue.
          continue;
        }
        
        const triggerDirective = buildMailboxTriggerDirective(
          worker.name,
          teamName,
          1,
          resolveInstructionStateRoot(workerInfo.worktree_path),
        );
        const transportPreference = resolveWorkerMailboxTransportPreference(config, dispatchPolicy);
        const queued = await enqueueDispatchRequest(
          teamName,
          {
            kind: 'mailbox',
            to_worker: worker.name,
            worker_index: workerInfo.index,
            pane_id: workerInfo.pane_id,
            trigger_message: triggerDirective.text,
            intent: triggerDirective.intent,
            message_id: currentMsg.message_id,
            transport_preference: transportPreference,
            fallback_allowed: transportPreference === 'hook_preferred_with_fallback',
          },
          cwd,
        );
        enqueuedRequests.push({
          workerName: worker.name,
          workerInfo,
          messageId: currentMsg.message_id,
          requestId: queued.request.request_id,
        });
      }
    }
  });

  // Test hook: allow injecting operations after Phase 1.5 enqueue and before Phase 2 finalization.
  const enqueueHook = mailboxDeliveryAfterEnqueueHookForTest;
  if (enqueueHook) {
    await enqueueHook(teamName, cwd);
  }

  // Phase 2: Finalize and notify outside the barrier to avoid holding the lock
  // during slow operations like waitForDispatchReceipt.
  for (const { workerName, workerInfo, messageId, requestId } of enqueuedRequests) {
    const outcome = await finalizeDispatchedMailboxMessage({
      teamName,
      workerName,
      workerInfo,
      messageId,
      requestId,
      config,
      dispatchPolicy,
      cwd,
    });
    if (outcome.ok) {
      nextNotifications[messageId] = new Date().toISOString();
    }
  }

  const pruned: Record<string, string> = {};
  for (const [messageId, ts] of Object.entries(nextNotifications)) {
    if (pendingIdsAcrossTeam.has(messageId) && ts) pruned[messageId] = ts;
  }
  return pruned;
}

type RuntimeMailboxTransportPreference = 'prompt_stdin' | 'transport_direct' | 'hook_preferred_with_fallback';

function resolveWorkerMailboxTransportPreference(
  config: TeamConfig,
  dispatchPolicy: TeamPolicy,
): RuntimeMailboxTransportPreference {
  return config.worker_launch_mode === 'prompt'
    ? 'prompt_stdin'
    : (dispatchPolicy.dispatch_mode === 'transport_direct' ? 'transport_direct' : 'hook_preferred_with_fallback');
}

function resolveLeaderMailboxTransportPreference(
  dispatchPolicy: TeamPolicy,
): Exclude<RuntimeMailboxTransportPreference, 'prompt_stdin'> {
  return dispatchPolicy.dispatch_mode === 'transport_direct' ? 'transport_direct' : 'hook_preferred_with_fallback';
}

function isExistingMailboxNotificationOutcome(outcome: DispatchOutcome): boolean {
  return outcome.ok && outcome.reason === 'existing_message_already_notified';
}

async function finalizeDispatchedMailboxMessage(params: {
  teamName: string;
  workerName: string;
  workerInfo: WorkerInfo;
  messageId: string;
  requestId: string;
  config: TeamConfig;
  dispatchPolicy: TeamPolicy;
  cwd: string;
}): Promise<DispatchOutcome> {
  const { teamName, workerName, workerInfo, messageId, requestId, config, dispatchPolicy, cwd } = params;
  const triggerDirective = buildMailboxTriggerDirective(
    workerName,
    teamName,
    1,
    resolveInstructionStateRoot(workerInfo.worktree_path),
  );
  const transportPreference = resolveWorkerMailboxTransportPreference(config, dispatchPolicy);

  if (transportPreference === 'hook_preferred_with_fallback') {
    return await finalizeQueuedMailboxDispatch({
      queuedOutcome: {
        ok: true,
        transport: 'hook',
        reason: 'queued_for_hook_dispatch',
        request_id: requestId,
        message_id: messageId,
      },
      transportPreference,
      teamName,
      workerName,
      workerIndex: workerInfo.index,
      paneId: workerInfo.pane_id,
      messageId,
      triggerMessage: triggerDirective.text,
      intent: triggerDirective.intent,
      config,
      dispatchPolicy,
      cwd,
    });
  }

  // Re-read the dispatch request to check if it was delivered after Phase 1.5 enqueue.
  // An acknowledgement in prompt mode or transport_direct can land immediately after Phase 1.5
  // and mark the request delivered before this finalization runs.
  let currentRequest;
  try {
    currentRequest = await readDispatchRequest(teamName, requestId, cwd);
  } catch (e) {
    // Dispatch snapshot is unreadable/malformed; return failure so the message can be retried.
    // Do not mark as notified, so the next monitor pass will attempt delivery again.
    return { ok: false, transport: 'mailbox', reason: 'dispatch_request_read_failed', request_id: requestId, message_id: messageId };
  }
  
  if (currentRequest === null) {
    // Request is missing from the snapshot. Check if the mailbox message was delivered externally.
    const mailboxMessages = await listMailboxMessages(teamName, workerName, cwd);
    const mailboxMsg = mailboxMessages.find(m => m.message_id === messageId);
    if (!mailboxMsg?.delivered_at) {
      // Message is not marked delivered in the mailbox either, so we need to retry.
      return { ok: false, transport: 'mailbox', reason: 'dispatch_request_missing', request_id: requestId, message_id: messageId };
    }
    // Message was delivered externally, skip notification.
    return { ok: true, transport: 'mailbox', reason: 'stale_after_acknowledgement', request_id: requestId, message_id: messageId };
  }

  if (currentRequest.status === 'delivered') {
    // Message was already delivered by an intervening acknowledgement.
    return { ok: true, transport: 'mailbox', reason: 'stale_after_acknowledgement', request_id: requestId, message_id: messageId };
  }

  const direct = await notifyWorkerOutcome(config, workerInfo.index, triggerDirective.text, workerInfo.pane_id);
  const outcome: DispatchOutcome = { ...direct, request_id: requestId, message_id: messageId };
  if (outcome.ok) {
    await markMessageNotified(teamName, workerName, messageId, cwd).catch(() => false);
    await markDispatchRequestNotified(
      teamName,
      requestId,
      { message_id: messageId, last_reason: outcome.reason },
      cwd,
    ).catch(() => null);
  }
  await logRuntimeDispatchOutcome({
    cwd,
    teamName,
    workerName,
    requestId,
    messageId,
    outcome,
  });
  return outcome;
}


async function finalizeQueuedMailboxDispatch(params: {
  queuedOutcome: DispatchOutcome;
  transportPreference: RuntimeMailboxTransportPreference;
  teamName: string;
  workerName: string;
  workerIndex?: number;
  paneId?: string;
  messageId?: string;
  triggerMessage: string;
  intent?: TeamDispatchRequest['intent'];
  config: TeamConfig;
  dispatchPolicy: TeamPolicy;
  cwd: string;
  fallbackNotify?: () => DispatchOutcome | Promise<DispatchOutcome>;
}): Promise<DispatchOutcome> {
  const {
    queuedOutcome,
    transportPreference,
    teamName,
    workerName,
    workerIndex,
    paneId,
    messageId,
    triggerMessage,
    intent,
    config,
    dispatchPolicy,
    cwd,
    fallbackNotify,
  } = params;

  if (transportPreference !== 'hook_preferred_with_fallback') {
    return queuedOutcome;
  }
  if (isExistingMailboxNotificationOutcome(queuedOutcome)) {
    return queuedOutcome;
  }
  if (!queuedOutcome.request_id || !messageId) {
    return { ...queuedOutcome, ok: false, reason: 'dispatch_request_missing_id' };
  }

  return await finalizeHookPreferredMailboxDispatch({
    teamName,
    requestId: queuedOutcome.request_id,
    workerName,
    workerIndex,
    paneId,
    messageId,
    triggerMessage,
    intent,
    config,
    dispatchPolicy,
    cwd,
    fallbackNotify,
  });
}

async function sendLeaderMailboxMessage(params: {
  teamName: string;
  fromWorker: string;
  body: string;
  config: TeamConfig;
  dispatchPolicy: TeamPolicy;
  cwd: string;
}): Promise<DispatchOutcome> {
  const { teamName, fromWorker, body, config, dispatchPolicy, cwd } = params;
  const triggerDirective = buildLeaderMailboxTriggerDirective(
    teamName,
    fromWorker,
    config.team_state_root || undefined,
  );
  const transportPreference = resolveLeaderMailboxTransportPreference(dispatchPolicy);
  const queuedOutcome = await queueDirectMailboxMessage({
    teamName,
    fromWorker,
    toWorker: 'leader-fixed',
    toPaneId: config.leader_pane_id ?? undefined,
    body,
    triggerMessage: triggerDirective.text,
    intent: triggerDirective.intent,
    cwd,
    transportPreference,
    fallbackAllowed: transportPreference === 'hook_preferred_with_fallback',
    notify: async (_target, message) => {
      if (transportPreference === 'hook_preferred_with_fallback') {
        return { ok: true, transport: 'hook', reason: 'queued_for_hook_dispatch' };
      }
      if (!config.leader_pane_id) {
        return { ok: false, transport: 'mailbox', reason: 'leader_pane_missing_transport_direct_failed' };
      }
      return await notifyLeaderAsync(config, message, cwd);
    },
  });

  if (
    !isExistingMailboxNotificationOutcome(queuedOutcome)
    && transportPreference === 'hook_preferred_with_fallback'
    && !config.leader_pane_id
  ) {
    if (queuedOutcome.request_id) {
      await markDispatchRequestLeaderPaneMissingDeferred({
        teamName,
        requestId: queuedOutcome.request_id,
        messageId: queuedOutcome.message_id,
        cwd,
      });
    }
    const deferredOutcome: DispatchOutcome = {
      ...queuedOutcome,
      ok: true,
      transport: 'mailbox',
      reason: 'leader_pane_missing_mailbox_persisted',
    };
    await logRuntimeDispatchOutcome({
      cwd,
      teamName,
      workerName: 'leader-fixed',
      requestId: deferredOutcome.request_id,
      messageId: deferredOutcome.message_id,
      intent: triggerDirective.intent,
      outcome: deferredOutcome,
    });
    return deferredOutcome;
  }

  if (
    !isExistingMailboxNotificationOutcome(queuedOutcome)
    && transportPreference === 'transport_direct'
    && !config.leader_pane_id
  ) {
    const failedOutcome: DispatchOutcome = {
      ...queuedOutcome,
      ok: false,
      transport: 'mailbox',
      reason: 'leader_pane_missing_transport_direct_failed',
    };
    await logRuntimeDispatchOutcome({
      cwd,
      teamName,
      workerName: 'leader-fixed',
      requestId: failedOutcome.request_id,
      messageId: failedOutcome.message_id,
      intent: triggerDirective.intent,
      outcome: failedOutcome,
    });
    return failedOutcome;
  }

  const canLeaderFallbackDirectly = Boolean(config.leader_pane_id) && isTmuxAvailable();
  return await finalizeQueuedMailboxDispatch({
    queuedOutcome,
    transportPreference: canLeaderFallbackDirectly ? transportPreference : 'transport_direct',
    teamName,
    workerName: 'leader-fixed',
    paneId: config.leader_pane_id ?? undefined,
    messageId: queuedOutcome.message_id,
    triggerMessage: triggerDirective.text,
    intent: triggerDirective.intent,
    config,
    dispatchPolicy,
    cwd,
    fallbackNotify: async () => await notifyLeaderAsync(config, triggerDirective.text, cwd),
  });
}

async function sendRecipientMailboxMessage(params: {
  teamName: string;
  fromWorker: string;
  toWorker: string;
  body: string;
  config: TeamConfig;
  dispatchPolicy: TeamPolicy;
  cwd: string;
}): Promise<DispatchOutcome> {
  const { teamName, fromWorker, toWorker, body, config, dispatchPolicy, cwd } = params;
  const recipient = config.workers.find((worker) => worker.name === toWorker);
  if (!recipient) throw new Error(`Worker ${toWorker} not found in team`);

  const triggerDirective = buildMailboxTriggerDirective(
    toWorker,
    teamName,
    1,
    resolveInstructionStateRoot(recipient.worktree_path),
  );
  const transportPreference = resolveWorkerMailboxTransportPreference(config, dispatchPolicy);
  const queuedOutcome = await queueDirectMailboxMessage({
    teamName,
    fromWorker,
    toWorker,
    toWorkerIndex: recipient.index,
    toPaneId: recipient.pane_id,
    body,
    triggerMessage: triggerDirective.text,
    intent: triggerDirective.intent,
    cwd,
    transportPreference,
    fallbackAllowed: transportPreference === 'hook_preferred_with_fallback',
    notify: async (_target, message) => (
      transportPreference === 'hook_preferred_with_fallback'
        ? { ok: true, transport: 'hook', reason: 'queued_for_hook_dispatch' }
        : await notifyWorkerOutcome(config, recipient.index, message, recipient.pane_id)
    ),
  });

  return await finalizeQueuedMailboxDispatch({
    queuedOutcome,
    transportPreference,
    teamName,
    workerName: recipient.name,
    workerIndex: recipient.index,
    paneId: recipient.pane_id,
    messageId: queuedOutcome.message_id,
    triggerMessage: triggerDirective.text,
    intent: triggerDirective.intent,
    config,
    dispatchPolicy,
    cwd,
  });
}

async function finalizeBroadcastMailboxOutcomes(params: {
  teamName: string;
  outcomes: DispatchOutcome[];
  transportPreference: RuntimeMailboxTransportPreference;
  config: TeamConfig;
  dispatchPolicy: TeamPolicy;
  cwd: string;
}): Promise<DispatchOutcome[]> {
  const { teamName, outcomes, transportPreference, config, dispatchPolicy, cwd } = params;
  if (transportPreference !== 'hook_preferred_with_fallback') {
    return outcomes;
  }

  const finalizedOutcomes: DispatchOutcome[] = [];
  for (const outcome of outcomes) {
    const target = outcome.to_worker
      ? (config.workers.find((worker) => worker.name === outcome.to_worker) ?? null)
      : null;
    if (!target) {
      finalizedOutcomes.push({ ...outcome, ok: false, reason: 'missing_worker_index' });
      continue;
    }
    const triggerDirective = buildMailboxTriggerDirective(
      target.name,
      teamName,
      1,
      resolveInstructionStateRoot(target.worktree_path),
    );
    finalizedOutcomes.push(await finalizeQueuedMailboxDispatch({
      queuedOutcome: outcome,
      transportPreference,
      teamName,
      workerName: target.name,
      workerIndex: target.index,
      paneId: target.pane_id,
      messageId: outcome.message_id,
      triggerMessage: triggerDirective.text,
      intent: triggerDirective.intent,
      config,
      dispatchPolicy,
      cwd,
    }));
  }

  return finalizedOutcomes;
}

export async function sendWorkerMessage(
  teamName: string,
  fromWorker: string,
  toWorker: string,
  body: string,
  cwd: string,
): Promise<DispatchOutcome> {
  const sanitized = sanitizeTeamName(teamName);
  const config = await readTeamConfig(sanitized, cwd);
  if (!config) throw new Error(`Team ${sanitized} not found`);
  const manifest = await readTeamManifestV2(sanitized, cwd);
  const dispatchPolicy = resolveDispatchPolicy(manifest?.policy, config.worker_launch_mode);

  if (toWorker === 'leader-fixed') {
    const finalOutcome = await sendLeaderMailboxMessage({
      teamName: sanitized,
      fromWorker,
      body,
      config,
      dispatchPolicy,
      cwd,
    });
    if (!finalOutcome.ok) throw new Error(`mailbox_notify_failed:${finalOutcome.reason}`);
    return finalOutcome;
  }

  const finalOutcome = await sendRecipientMailboxMessage({
    teamName: sanitized,
    fromWorker,
    toWorker,
    body,
    config,
    dispatchPolicy,
    cwd,
  });
  if (!finalOutcome.ok) throw new Error(`mailbox_notify_failed:${finalOutcome.reason}`);
  return finalOutcome;
}

export async function broadcastWorkerMessage(
  teamName: string,
  fromWorker: string,
  body: string,
  cwd: string,
): Promise<void> {
  const sanitized = sanitizeTeamName(teamName);
  const config = await readTeamConfig(sanitized, cwd);
  if (!config) throw new Error(`Team ${sanitized} not found`);
  const manifest = await readTeamManifestV2(sanitized, cwd);
  const dispatchPolicy = resolveDispatchPolicy(manifest?.policy, config.worker_launch_mode);
  const transportPreference = resolveWorkerMailboxTransportPreference(config, dispatchPolicy);

  const outcomes = await queueBroadcastMailboxMessage({
    teamName: sanitized,
    fromWorker,
    recipients: config.workers.map((w) => ({ workerName: w.name, workerIndex: w.index, paneId: w.pane_id })),
    body,
    cwd,
    triggerFor: (workerName) => buildMailboxTriggerDirective(
      workerName,
      sanitized,
      1,
      resolveInstructionStateRoot(config.workers.find((worker) => worker.name === workerName)?.worktree_path),
    ).text,
    intentFor: () => 'pending-mailbox-review',
    transportPreference,
    fallbackAllowed: transportPreference === 'hook_preferred_with_fallback',
    notify: async (target, message) =>
      transportPreference === 'hook_preferred_with_fallback'
        ? { ok: true, transport: 'hook', reason: 'queued_for_hook_dispatch' }
        : (typeof target.workerIndex === 'number'
        ? await notifyWorkerOutcome(config, target.workerIndex, message, target.paneId)
        : { ok: false, transport: 'none', reason: 'missing_worker_index' }),
  });
  const results = await finalizeBroadcastMailboxOutcomes({
    teamName: sanitized,
    outcomes,
    transportPreference,
    config,
    dispatchPolicy,
    cwd,
  });
  if (results.some((result) => !result.ok)) {
    const firstFailure = results.find((result) => !result.ok);
    throw new Error(`mailbox_notify_failed:${firstFailure?.reason ?? 'unknown'}`);
  }
}
