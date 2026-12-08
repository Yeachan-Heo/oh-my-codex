import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { TeamConfig, TeamEvent, TeamTask } from './types.js';
import { isWakeableTeamEventType } from '../contracts.js';
import { readMonitorSnapshot, teamEventLogPath } from '../state.js';
import { appendTeamEventRecord } from './event-log.js';

type TeamEventInput = Omit<TeamEvent, 'event_id' | 'created_at' | 'team'>;

async function appendEvent(path: string, teamName: string, event: TeamEventInput): Promise<TeamEvent> {
  const full = {
    ...event,
    event_id: randomUUID(),
    team: teamName,
    created_at: new Date().toISOString(),
  } as TeamEvent;
  await mkdir(dirname(path), { recursive: true });
  await appendTeamEventRecord(path, full);
  return full;
}

export async function appendTeamEvent(teamName: string, event: TeamEventInput, cwd: string): Promise<TeamEvent> {
  return await appendEvent(teamEventLogPath(teamName, cwd), teamName, event);
}
interface TeamEventReadOptions {
  afterEventId?: string;
  wakeableOnly?: boolean;
  type?: TeamEvent['type'] | 'worker_idle';
  worker?: string;
  taskId?: string;
}

function asWorkerState(value: unknown): TeamEvent['state'] | undefined {
  return typeof value === 'string'
    && ['idle', 'working', 'blocked', 'done', 'failed', 'draining', 'unknown'].includes(value)
    ? value as TeamEvent['state']
    : undefined;
}

function normalizeRawTeamEvent(raw: unknown): TeamEvent | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Record<string, unknown>;
  const eventId = typeof value.event_id === 'string' ? value.event_id.trim() : '';
  const team = typeof value.team === 'string' ? value.team.trim() : '';
  const type = typeof value.type === 'string' ? value.type.trim() : '';
  const worker = typeof value.worker === 'string' ? value.worker.trim() : '';
  const createdAt = typeof value.created_at === 'string' ? value.created_at.trim() : '';
  if (!eventId || !team || !type || !worker || !createdAt) return null;

  if (type === 'worker_idle') {
    return {
      ...(value as TeamEvent),
      event_id: eventId,
      team,
      type: 'worker_state_changed',
      source_type: 'worker_idle',
      worker,
      state: 'idle',
      prev_state: asWorkerState(value.prev_state),
      created_at: createdAt,
    };
  }

  return {
    ...(value as TeamEvent),
    event_id: eventId,
    team,
    type: type as TeamEvent['type'],
    worker,
    task_id: typeof value.task_id === 'string' ? value.task_id : undefined,
    message_id: typeof value.message_id === 'string' || value.message_id === null ? value.message_id as string | null : undefined,
    reason: typeof value.reason === 'string' ? value.reason : undefined,
    state: asWorkerState(value.state),
    prev_state: asWorkerState(value.prev_state),
    worker_count: typeof value.worker_count === 'number' ? value.worker_count : undefined,
    to_worker: typeof value.to_worker === 'string' ? value.to_worker : undefined,
    source_type: typeof value.source_type === 'string' ? value.source_type : undefined,
    created_at: createdAt,
  };
}

function parseTeamEventLine(line: string): TeamEvent | null {
  if (!line.trim()) return null;
  try {
    return normalizeRawTeamEvent(JSON.parse(line));
  } catch {
    return null;
  }
}

const LEGACY_EVENT_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** The caller holds the Team task/membership barrier for the current config and task records. */
export async function publishTerminalTaskEvents(
  teamName: string,
  cwd: string,
  config: Pick<TeamConfig, 'created_at' | 'team_instance_id'>,
  tasks: TeamTask[],
): Promise<void> {
  const terminalTasks = tasks.flatMap((task) => {
    if (task.status !== 'completed' && task.status !== 'failed') return [];
    const terminalTime = Date.parse(task.completed_at ?? '');
    const needsPriorStatus = task.terminal_version === undefined && !Number.isFinite(terminalTime);
    // Old records have no frozen version. Keep their repair key stable across metadata edits.
    const version = task.terminal_version ?? `legacy:${Number.isFinite(terminalTime) ? task.completed_at : task.created_at}`;
    const type = task.status === 'completed' ? 'task_completed' as const : 'task_failed' as const;
    return [{ task, terminalTime, needsPriorStatus, version, type }];
  });
  const previous = terminalTasks.some(({ needsPriorStatus }) => needsPriorStatus)
    ? await readMonitorSnapshot(teamName, cwd, { forUpdate: true })
    : null;
  const candidates = terminalTasks.filter(({ task, needsPriorStatus }) => {
    if (!needsPriorStatus) return true;
    const previousStatus = previous?.taskStatusById[task.id];
    return previousStatus !== undefined && previousStatus !== task.status;
  });
  if (candidates.length === 0) return;

  const path = teamEventLogPath(teamName, cwd);
  // A failed journal read cannot establish that a transition's event is missing.
  const raw = await readFile(path, 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return '';
    throw error;
  });
  const teamInstance = config.team_instance_id ?? `legacy:${config.created_at}`;
  const published = new Set<string>();
  const legacyPublishedAt = new Map<string, number>();
  for (const line of raw.split('\n')) {
    const event = parseTeamEventLine(line);
    if (event?.team !== teamName || !event.task_id || (event.type !== 'task_completed' && event.type !== 'task_failed')) continue;
    const eventInstance = event.metadata?.team_instance_id;
    const eventVersion = event.metadata?.terminal_task_version;
    if (eventInstance === teamInstance && (typeof eventVersion === 'number' || typeof eventVersion === 'string')) {
      published.add(JSON.stringify([event.type, event.task_id, eventVersion]));
    } else if (eventInstance === undefined && eventVersion === undefined && LEGACY_EVENT_UUID.test(event.event_id)) {
      const timestamp = Date.parse(event.created_at);
      if (!Number.isFinite(timestamp)) continue;
      const key = JSON.stringify([event.type, event.task_id, event.worker]);
      legacyPublishedAt.set(key, Math.max(timestamp, legacyPublishedAt.get(key) ?? -Infinity));
    }
  }

  const teamCreatedAt = Date.parse(config.created_at);
  for (const { task, terminalTime, version, type } of candidates) {
    const key = JSON.stringify([type, task.id, version]);
    if (published.has(key)) continue;
    const worker = task.owner || 'unknown';
    const legacyTimestamp = legacyPublishedAt.get(JSON.stringify([type, task.id, worker]));
    if (task.terminal_version === undefined && legacyTimestamp !== undefined) {
      const creationTime = Math.max(teamCreatedAt, Date.parse(task.created_at));
      // The old completion marker can corroborate a log record when the task has no terminal time.
      const markedCompletion = type === 'task_completed' && previous?.completedEventTaskIds?.[task.id] === true;
      if (legacyTimestamp >= creationTime
        && (Number.isFinite(terminalTime) ? legacyTimestamp >= terminalTime : markedCompletion)) continue;
    }
    await appendEvent(path, teamName, {
      type,
      worker,
      task_id: task.id,
      message_id: null,
      reason: type === 'task_failed' ? task.error || 'task_failed' : undefined,
      metadata: { team_instance_id: teamInstance, terminal_task_version: version },
    });
    published.add(key);
  }
}

function isDuplicateNormalizedEvent(previous: TeamEvent | null, current: TeamEvent): boolean {
  if (!previous) return false;
  if (previous.type !== 'worker_state_changed' || current.type !== 'worker_state_changed') return false;
  return previous.team === current.team
    && previous.worker === current.worker
    && previous.task_id === current.task_id
    && previous.state === current.state
    && previous.prev_state === current.prev_state
    && current.source_type === 'worker_idle';
}

function matchesEventType(event: TeamEvent, type: TeamEventReadOptions['type']): boolean {
  if (!type) return true;
  if (event.type === type) return true;
  return type === 'worker_idle' && event.source_type === 'worker_idle';
}

function matchesEventQuery(event: TeamEvent, opts: TeamEventReadOptions): boolean {
  if (!matchesEventType(event, opts.type)) return false;
  if (opts.worker && event.worker !== opts.worker) return false;
  if (opts.taskId && event.task_id !== opts.taskId) return false;
  return true;
}

export async function readTeamEvents(
  teamName: string,
  cwd: string,
  opts: TeamEventReadOptions = {},
): Promise<TeamEvent[]> {
  const path = teamEventLogPath(teamName, cwd);
  if (!existsSync(path)) return [];

  const raw = await readFile(path, 'utf-8').catch(() => '');
  if (!raw.trim()) return [];

  const events: TeamEvent[] = [];
  let started = !opts.afterEventId;
  let previous: TeamEvent | null = null;

  for (const line of raw.split('\n')) {
    const normalized = parseTeamEventLine(line);
    if (!normalized) continue;
    if (!started) {
      if (normalized.event_id === opts.afterEventId) started = true;
      continue;
    }
    if (isDuplicateNormalizedEvent(previous, normalized)) continue;
    previous = normalized;
    if (opts.wakeableOnly && !isWakeableTeamEventType(normalized.type)) continue;
    if (!matchesEventQuery(normalized, opts)) continue;
    events.push(normalized);
  }

  return events;
}

export async function getLatestTeamEventCursor(teamName: string, cwd: string): Promise<string> {
  const events = await readTeamEvents(teamName, cwd);
  return events.at(-1)?.event_id ?? '';
}

export async function waitForTeamEvent(
  teamName: string,
  cwd: string,
  opts: {
    afterEventId?: string;
    timeoutMs: number;
    pollMs?: number;
    wakeableOnly?: boolean;
    type?: TeamEvent['type'] | 'worker_idle';
    worker?: string;
    taskId?: string;
  },
): Promise<{ status: 'event' | 'timeout'; event?: TeamEvent; cursor: string }> {
  const deadline = Date.now() + Math.max(0, Math.floor(opts.timeoutMs));
  let pollMs = Math.max(25, Math.floor(opts.pollMs ?? 100));
  const baseline = opts.afterEventId ?? await getLatestTeamEventCursor(teamName, cwd);

  while (Date.now() <= deadline) {
    const events = await readTeamEvents(teamName, cwd, {
      afterEventId: baseline,
      wakeableOnly: opts.wakeableOnly !== false,
      type: opts.type,
      worker: opts.worker,
      taskId: opts.taskId,
    });
    const event = events[0];
    if (event) {
      return { status: 'event', event, cursor: event.event_id };
    }
    await new Promise((resolve) => setTimeout(resolve, pollMs));
    pollMs = Math.min(Math.floor(pollMs * 1.5), 500);
  }

  return { status: 'timeout', cursor: baseline };
}
