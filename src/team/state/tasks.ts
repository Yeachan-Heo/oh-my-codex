import { validateCompletionEvidence } from '../completion-evidence.js';
import { randomUUID } from 'crypto';
import { join } from 'path';
import { existsSync } from 'fs';
import { readFile, readdir, lstat } from 'fs/promises';
import { parseValidatedTaskIdArray, type TeamTaskStatus } from '../contracts.js';
import type {
  TeamTask,
  TeamTaskCoordinationComplianceEvidence,
  TeamTaskDelegationComplianceEvidence,
  TeamTaskV2,
  TaskReadiness,
  ClaimTaskResult,
  TransitionTaskResult,
  ReleaseTaskClaimResult,
  RenewTaskClaimResult,
  ReclaimTaskResult,
  TeamMonitorSnapshotState,
} from './types.js';

interface TaskReadDeps {
  readTask: (teamName: string, taskId: string, cwd: string) => Promise<TeamTask | null>;
}

function isClaimLeaseExpired(claim: TeamTask['claim'] | undefined | null, now: Date = new Date()): boolean {
  if (!claim?.leased_until) return false;
  return new Date(claim.leased_until) <= now;
}

export async function computeTaskReadiness(
  teamName: string,
  taskId: string,
  cwd: string,
  deps: TaskReadDeps,
): Promise<TaskReadiness> {
  const task = await deps.readTask(teamName, taskId, cwd);
  if (!task) return { ready: false, reason: 'blocked_dependency', dependencies: [] };

  const depIds = parseValidatedTaskIdArray(task.depends_on ?? task.blocked_by ?? [], `Task ${teamName}/${taskId} dependencies`);
  if (depIds.length === 0) return { ready: true };

  const depTasks = await Promise.all(depIds.map((depId) => deps.readTask(teamName, depId, cwd)));
  const incomplete = depIds.filter((_, idx) => depTasks[idx]?.status !== 'completed');
  if (incomplete.length > 0) return { ready: false, reason: 'blocked_dependency', dependencies: incomplete };

  return { ready: true };
}

interface ClaimTaskDeps extends TaskReadDeps {
  teamName: string;
  cwd: string;
  readTeamConfig: (teamName: string, cwd: string) => Promise<{ workers: Array<{ name: string; working_dir?: string; worktree_path?: string }> } | null>;
  withTaskClaimLock: <T>(teamName: string, taskId: string, cwd: string, fn: () => Promise<T>) => Promise<{ ok: true; value: T } | { ok: false }>;
  normalizeTask: (task: TeamTask) => TeamTaskV2;
  isTerminalTaskStatus: (status: TeamTaskStatus) => boolean;
  taskFilePath: (teamName: string, taskId: string, cwd: string) => string;
  writeAtomic: (path: string, data: string) => Promise<void>;
  persistTaskOwnership: (task: TeamTaskV2) => Promise<void>;
}

export async function claimTask(
  taskId: string,
  workerName: string,
  expectedVersion: number | null,
  deps: ClaimTaskDeps,
): Promise<ClaimTaskResult> {

  const existing = await deps.readTask(deps.teamName, taskId, deps.cwd);
  if (!existing) return { ok: false, error: 'task_not_found' };

  const readiness = await computeTaskReadiness(deps.teamName, taskId, deps.cwd, deps);
  if (!readiness.ready) return { ok: false, error: 'blocked_dependency', dependencies: readiness.dependencies };

  const lock = await deps.withTaskClaimLock(deps.teamName, taskId, deps.cwd, async () => {
    const current = await deps.readTask(deps.teamName, taskId, deps.cwd);
    if (!current) return { ok: false as const, error: 'task_not_found' as const };

    const v = deps.normalizeTask(current);
    if (expectedVersion !== null && v.version !== expectedVersion) return { ok: false as const, error: 'claim_conflict' as const };

    const readinessAfterLock = await computeTaskReadiness(deps.teamName, taskId, deps.cwd, deps);
    if (!readinessAfterLock.ready) return { ok: false as const, error: 'blocked_dependency' as const, dependencies: readinessAfterLock.dependencies };

    const cfg = await deps.readTeamConfig(deps.teamName, deps.cwd);
    if (!cfg || !cfg.workers.some((worker) => worker.name === workerName)) {
      return { ok: false as const, error: 'worker_not_found' as const };
    }

    if (deps.isTerminalTaskStatus(v.status)) return { ok: false as const, error: 'already_terminal' as const };
    if (v.status === 'in_progress') {
      if (!isClaimLeaseExpired(v.claim)) return { ok: false as const, error: 'claim_conflict' as const };
      v.owner = undefined;
      v.claim = undefined;
      v.status = 'pending';
    }

    if (v.status === 'pending' || v.status === 'blocked') {
      if (v.claim) {
        if (!isClaimLeaseExpired(v.claim)) return { ok: false as const, error: 'claim_conflict' as const };
        v.claim = undefined;
      }
      if (v.owner && v.owner != workerName) return { ok: false as const, error: 'claim_conflict' as const };
      if (v.owner === workerName || !v.owner) v.owner = undefined;
    }

    const claimToken = randomUUID();
    const updated: TeamTaskV2 = {
      ...v,
      status: 'in_progress',
      owner: workerName,
      claim: { owner: workerName, token: claimToken, claimed_at: new Date().toISOString(), leased_until: new Date(Date.now() + 15 * 60 * 1000).toISOString() },
      version: v.version + 1,
    };

    await deps.persistTaskOwnership(updated);
    return { ok: true as const, task: updated, claimToken };
  });

  if (!lock.ok) return { ok: false, error: 'claim_conflict' };
  return lock.value;
}

export async function renewTaskClaim(
  taskId: string,
  workerName: string,
  claimToken: string,
  deps: ClaimTaskDeps,
): Promise<RenewTaskClaimResult> {
  const lock = await deps.withTaskClaimLock(deps.teamName, taskId, deps.cwd, async () => {
    const current = await deps.readTask(deps.teamName, taskId, deps.cwd);
    if (!current) return { ok: false as const, error: 'task_not_found' as const };
    const task = deps.normalizeTask(current);
    if (deps.isTerminalTaskStatus(task.status)) return { ok: false as const, error: 'already_terminal' as const };
    const config = await deps.readTeamConfig(deps.teamName, deps.cwd);
    if (!config?.workers.some((worker) => worker.name === workerName)) {
      return { ok: false as const, error: 'worker_not_found' as const };
    }
    if (task.status !== 'in_progress' || task.owner !== workerName || task.claim?.owner !== workerName || task.claim.token !== claimToken) {
      return { ok: false as const, error: 'claim_conflict' as const };
    }
    const now = Date.now();
    if (!(Date.parse(task.claim.leased_until) > now)) return { ok: false as const, error: 'lease_expired' as const };
    const updated: TeamTaskV2 = {
      ...task,
      claim: { ...task.claim, leased_until: new Date(Math.max(Date.parse(task.claim.leased_until), now + 15 * 60 * 1000)).toISOString() },
      version: task.version + 1,
    };
    await deps.writeAtomic(deps.taskFilePath(deps.teamName, taskId, deps.cwd), JSON.stringify(updated, null, 2));
    return { ok: true as const, task: updated };
  });
  return lock.ok ? lock.value : { ok: false, error: 'claim_conflict' };
}

function extractDelegationComplianceEvidence(
  task: TeamTaskV2,
  terminalData: { result?: string; error?: string } | undefined,
): TeamTaskDelegationComplianceEvidence | null {
  const plan = task.delegation;
  if (!plan || plan.mode === 'none') return null;
  if (plan.mode === 'optional' && plan.required_parallel_probe !== true) return null;

  const result = typeof terminalData?.result === 'string' ? terminalData.result : '';
  const spawnMatch = result.match(/^\s*Subagent spawn evidence:\s*(.+)$/im);
  if (spawnMatch?.[1]?.trim()) {
    const detail = spawnMatch[1].trim();
    if (!/^none\b|^0\b/i.test(detail)) {
      return { status: 'spawned', source: 'terminal_result', detail, recorded_at: new Date().toISOString() };
    }
  }

  if (plan.skip_allowed_reason_required === true) {
    const skipMatch = result.match(/^\s*Subagent skip reason:\s*(.+)$/im);
    if (skipMatch?.[1]?.trim()) {
      return { status: 'skipped', source: 'terminal_result', detail: skipMatch[1].trim(), recorded_at: new Date().toISOString() };
    }
  }

  return null;
}

function requiresDelegationComplianceEvidence(task: TeamTaskV2): boolean {
  const plan = task.delegation;
  return !!plan && (plan.mode === 'auto' || plan.mode === 'required' || plan.required_parallel_probe === true);
}

function extractCoordinationComplianceEvidence(
  task: TeamTaskV2,
  terminalData: { result?: string; error?: string } | undefined,
): TeamTaskCoordinationComplianceEvidence | null {
  if (task.coordination?.mode !== 'coordinated') return null;

  const result = typeof terminalData?.result === 'string' ? terminalData.result : '';
  const checkedMatch = result.match(/^\s*Coordination protocol:\s*coordinated\s*[-:]\s*(.+)$/im);
  if (checkedMatch?.[1]?.trim()) {
    return { status: 'checked', source: 'terminal_result', detail: checkedMatch[1].trim(), recorded_at: new Date().toISOString() };
  }

  const noBoundaryMatch = result.match(/^\s*Coordination protocol:\s*no boundary handoff(?: remained)?\s*[-:]\s*(.+)$/im);
  if (noBoundaryMatch?.[1]?.trim()) {
    return { status: 'no_boundary_handoff', source: 'terminal_result', detail: noBoundaryMatch[1].trim(), recorded_at: new Date().toISOString() };
  }

  return null;
}

function requiresCoordinationComplianceEvidence(task: TeamTaskV2): boolean {
  return task.coordination?.mode === 'coordinated';
}

interface TransitionDeps extends ClaimTaskDeps {
  evidenceCwd: string;
  canTransitionTaskStatus: (from: TeamTaskStatus, to: TeamTaskStatus) => boolean;
  appendTeamEvent: (
    teamName: string,
    event: {
      type: 'task_completed' | 'task_failed';
      worker: string;
      task_id?: string;
      message_id?: string | null;
      reason?: string;
    },
    cwd: string,
  ) => Promise<unknown>;
  readMonitorSnapshot: (teamName: string, cwd: string) => Promise<TeamMonitorSnapshotState | null>;
  writeMonitorSnapshot: (teamName: string, snapshot: TeamMonitorSnapshotState, cwd: string) => Promise<void>;
}

export async function transitionTaskStatus(
  taskId: string,
  from: TeamTaskStatus,
  to: TeamTaskStatus,
  claimToken: string,
  terminalData: { result?: string; error?: string } | undefined,
  deps: TransitionDeps,
): Promise<TransitionTaskResult> {
  if (!deps.canTransitionTaskStatus(from, to)) return { ok: false, error: 'invalid_transition' };

  const lock = await deps.withTaskClaimLock(deps.teamName, taskId, deps.cwd, async () => {
    const current = await deps.readTask(deps.teamName, taskId, deps.cwd);
    if (!current) return { ok: false as const, error: 'task_not_found' as const };

    const v = deps.normalizeTask(current);
    if (deps.isTerminalTaskStatus(v.status)) return { ok: false as const, error: 'already_terminal' as const };
    if (!deps.canTransitionTaskStatus(v.status, to)) return { ok: false as const, error: 'invalid_transition' as const };
    if (v.status !== from) return { ok: false as const, error: 'invalid_transition' as const };

    if (!v.owner || !v.claim || v.claim.owner !== v.owner || v.claim.token !== claimToken) {
      return { ok: false as const, error: 'claim_conflict' as const };
    }
    if (new Date(v.claim.leased_until) <= new Date()) return { ok: false as const, error: 'lease_expired' as const };

    const normalizedResult = typeof terminalData?.result === 'string' ? terminalData.result : undefined;
    const normalizedError = typeof terminalData?.error === 'string' ? terminalData.error : undefined;
    const delegationCompliance = to === 'completed'
      ? extractDelegationComplianceEvidence(v, terminalData)
      : null;
    const coordinationCompliance = to === 'completed'
      ? extractCoordinationComplianceEvidence(v, terminalData)
      : null;
    if (to === 'completed' && requiresDelegationComplianceEvidence(v) && !delegationCompliance) {
      return { ok: false as const, error: 'missing_delegation_compliance_evidence' as const };
    }
    if (to === 'completed' && requiresCoordinationComplianceEvidence(v) && !coordinationCompliance) {
      return { ok: false as const, error: 'missing_coordination_compliance_evidence' as const };
    }

    let verifiedHead: string | undefined;
    if (to === 'completed' && v.requires_code_change === true) {
      try {
        const config = await deps.readTeamConfig(deps.teamName, deps.cwd);
        const worker = config?.workers.find((worker) => worker.name === v.owner);
        const evidenceCwd = worker?.worktree_path || worker?.working_dir || deps.evidenceCwd;
        verifiedHead = await validateCompletionEvidence(evidenceCwd, deps.teamName, v, normalizedResult);
      } catch (error) {
        return { ok: false as const, error: 'invalid_completion_evidence' as const,
          reason: error instanceof Error ? error.message : String(error) };
      }
    }

    const updated: TeamTaskV2 = {
      ...v,
      status: to,
      verified_head: verifiedHead,
      completed_at: new Date().toISOString(),
      result: to === 'completed' ? normalizedResult : undefined,
      error: to === 'failed' ? normalizedError : undefined,
      delegation_compliance: to === 'completed' ? delegationCompliance ?? v.delegation_compliance : v.delegation_compliance,
      coordination_compliance: to === 'completed' ? coordinationCompliance ?? v.coordination_compliance : v.coordination_compliance,
      claim: undefined,
      version: v.version + 1,
    };
    await deps.writeAtomic(deps.taskFilePath(deps.teamName, taskId, deps.cwd), JSON.stringify(updated, null, 2));

    if (to === 'completed') {
      await deps.appendTeamEvent(
        deps.teamName,
        { type: 'task_completed', worker: updated.owner || 'unknown', task_id: updated.id, message_id: null, reason: undefined },
        deps.cwd,
      );
    } else if (to === 'failed') {
      await deps.appendTeamEvent(
        deps.teamName,
        { type: 'task_failed', worker: updated.owner || 'unknown', task_id: updated.id, message_id: null, reason: updated.error || 'task_failed' },
        deps.cwd,
      );
    }

    return { ok: true as const, task: updated };
  });

  if (!lock.ok) return { ok: false, error: 'claim_conflict' };

  if (to === 'completed' && lock.value.ok) {
    const existing = await deps.readMonitorSnapshot(deps.teamName, deps.cwd);
    const updated: TeamMonitorSnapshotState = existing
      ? { ...existing, completedEventTaskIds: { ...(existing.completedEventTaskIds ?? {}), [taskId]: true } }
      : {
          taskStatusById: {},
          workerAliveByName: {},
          workerStateByName: {},
          workerTurnCountByName: {},
          workerTaskIdByName: {},
          mailboxNotifiedByMessageId: {},
          completedEventTaskIds: { [taskId]: true },
        };
    await deps.writeMonitorSnapshot(deps.teamName, updated, deps.cwd);
  }

  return lock.value;
}

interface ReleaseDeps extends ClaimTaskDeps {}

export async function releaseTaskClaim(
  taskId: string,
  claimToken: string,
  _workerName: string,
  deps: ReleaseDeps,
): Promise<ReleaseTaskClaimResult> {
  const lock = await deps.withTaskClaimLock(deps.teamName, taskId, deps.cwd, async () => {
    const current = await deps.readTask(deps.teamName, taskId, deps.cwd);
    if (!current) return { ok: false as const, error: 'task_not_found' as const };

    const v = deps.normalizeTask(current);
    if (v.status === 'pending' && !v.claim && !v.owner) return { ok: true as const, task: v };
    if (v.status === 'completed' || v.status === 'failed') return { ok: false as const, error: 'already_terminal' as const };

    if (!v.owner || !v.claim || v.claim.owner !== v.owner || v.claim.token !== claimToken) {
      return { ok: false as const, error: 'claim_conflict' as const };
    }
    if (new Date(v.claim.leased_until) <= new Date()) return { ok: false as const, error: 'lease_expired' as const };

    const updated: TeamTaskV2 = {
      ...v,
      status: 'pending',
      owner: undefined,
      claim: undefined,
      version: v.version + 1,
    };
    await deps.persistTaskOwnership(updated);
    return { ok: true as const, task: updated };
  });

  if (!lock.ok) return { ok: false, error: 'claim_conflict' };
  return lock.value;
}


export async function reclaimExpiredTaskClaim(
  taskId: string,
  deps: ReleaseDeps,
): Promise<ReclaimTaskResult> {
  const lock = await deps.withTaskClaimLock(deps.teamName, taskId, deps.cwd, async () => {
    const current = await deps.readTask(deps.teamName, taskId, deps.cwd);
    if (!current) return { ok: false as const, error: 'task_not_found' as const };

    const v = deps.normalizeTask(current);
    if (v.status === 'completed' || v.status === 'failed') return { ok: false as const, error: 'already_terminal' as const };
    if (v.status !== 'in_progress' || !v.claim) return { ok: true as const, task: v, reclaimed: false };
    if (!isClaimLeaseExpired(v.claim)) return { ok: false as const, error: 'lease_active' as const };

    const updated: TeamTaskV2 = {
      ...v,
      status: 'pending',
      owner: undefined,
      claim: undefined,
      version: v.version + 1,
    };
    await deps.persistTaskOwnership(updated);
    return { ok: true as const, task: updated, reclaimed: true };
  });

  if (!lock.ok) return { ok: false, error: 'claim_conflict' };
  return lock.value;
}

export async function listTasks(
  teamName: string,
  cwd: string,
  deps: {
    teamDir: (teamName: string, cwd: string) => string;
    isTeamTask: (value: unknown) => value is TeamTask;
    normalizeTask: (task: TeamTask) => TeamTaskV2;
  },
): Promise<TeamTask[]> {
  const root = deps.teamDir(teamName, cwd);
  const tasksRoot = join(root, 'tasks');
  try {
    const stat = await lstat(tasksRoot);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('not_regular_directory');
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === 'ENOENT' && !existsSync(root)) return [];
    throw new Error(`team_task_read_failed:${teamName}/tasks`, { cause });
  }

  const entries = await readdir(tasksRoot, { withFileTypes: true });
  const matched = entries.flatMap((entry) => {
    const match = /^task-(\d+)\.json$/.exec(entry.name);
    if (!match) return [];
    if (!entry.isFile()) throw new Error(`team_task_read_failed:${teamName}/${entry.name}:not_regular_file`);
    return [{ id: match[1], fileName: entry.name }];
  });

  const loaded = await Promise.all(
    matched.map(async ({ id, fileName }) => {
      try {
        const raw = await readFile(join(tasksRoot, fileName), 'utf8');
        const parsed = JSON.parse(raw) as unknown;
        if (!deps.isTeamTask(parsed)) throw new Error('invalid_task_shape');
        const normalized = deps.normalizeTask(parsed);
        if (normalized.id !== id) throw new Error('task_id_mismatch');
        return normalized;
      } catch (cause) {
        throw new Error(`team_task_read_failed:${teamName}/${fileName}`, { cause });
      }
    }),
  );

  return loaded.sort((a, b) => Number(a.id) - Number(b.id));
}
