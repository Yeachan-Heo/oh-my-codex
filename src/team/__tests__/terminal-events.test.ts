import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs, { appendFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, test, type TestContext } from 'node:test';
import { monitorTeam } from '../runtime.js';
import { emitTeamNudgeEvent } from '../../scripts/notify-hook/team-leader-nudge.js';
import { getBaseStateDir } from '../../mcp/state-paths.js';
import {
  appendTeamEvent, claimTask, cleanupTeamState, createTask, initTeamState,
  readMonitorSnapshot, readTask, teamEventLogPath, transitionTaskStatus, updateTask,
  withTeamTaskBarrier, writeMonitorSnapshot, writeWorkerStatus, type TeamEvent,
} from '../state.js';
import { readTeamEvents, waitForTeamEvent } from '../state/events.js';

const team = 'terminal-events';
const worker = 'worker-1';
const { appendFile: append, readdir, readFile: read, writeFile: write } = fs;

afterEach(() => {
  fs.appendFile = append;
  fs.readdir = readdir;
  fs.readFile = read;
  fs.writeFile = write;
  syncBuiltinESMExports();
});

async function setup(t: TestContext): Promise<string> {
  const cwd = await mkdtemp(join(tmpdir(), 'omx-terminal-events-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  await initTeamState(team, 'Event recovery', 'executor', 1, cwd);
  return cwd;
}

function taskPath(cwd: string, taskId: string): string {
  return join(dirname(dirname(teamEventLogPath(team, cwd))), 'tasks', `task-${taskId}.json`);
}

async function startTask(cwd: string) {
  const task = await createTask(team, { subject: 'Task', description: 'Test', status: 'pending' }, cwd);
  const claim = await claimTask(team, task.id, worker, task.version, cwd);
  assert.ok(claim.ok);
  return claim;
}

function interruptAppend(cwd: string, taskId: string, status: 'failed' | 'completed', partial?: 'truncated' | 'without-newline') {
  const error = Object.assign(new Error('event append failed'), { code: 'EIO' });
  const path = teamEventLogPath(team, cwd);
  let interrupted = false;
  fs.appendFile = async (file, data, options) => {
    if (!interrupted && file === path && typeof data === 'string' && data.includes(`"type":"task_${status}"`)) {
      interrupted = true;
      const stored = JSON.parse(await readFile(taskPath(cwd, taskId), 'utf8'));
      assert.equal(stored.status, status);
      if (partial === 'truncated') await append(file, data.slice(0, data.indexOf('"event_id"') + 10), options);
      if (partial === 'without-newline') await append(file, data.trimEnd(), options);
      throw error;
    }
    await append(file, data, options);
  };
  syncBuiltinESMExports();
  return error;
}

function interruptSnapshotRead(cwd: string, attempt: number) {
  const path = join(dirname(dirname(teamEventLogPath(team, cwd))), 'monitor-snapshot.json');
  const fault = Object.assign(new Error('monitor snapshot read failed'), { code: 'EIO' });
  let reads = 0;
  fs.readFile = (async (...args: Parameters<typeof read>) => {
    if (args[0] === path && ++reads === attempt) throw fault;
    return await read(...args);
  }) as typeof fs.readFile;
  syncBuiltinESMExports();
  return { fault, interrupted: () => reads >= attempt };
}

async function logRows(cwd: string): Promise<TeamEvent[]> {
  const raw = await readFile(teamEventLogPath(team, cwd), 'utf8');
  return raw.split('\n').flatMap((line) => {
    try {
      return [JSON.parse(line) as TeamEvent];
    } catch {
      return [];
    }
  });
}

async function cursorEvent(cwd: string) {
  return await appendTeamEvent(team, { type: 'worker_state_changed', worker, state: 'working' }, cwd);
}

function pauseAtWorkerStateEvent(cwd: string) {
  // Worker events are emitted after the phase read, outside the task barrier.
  const path = teamEventLogPath(team, cwd);
  let signalPaused!: () => void;
  let resume!: () => void;
  const paused = new Promise<void>((resolve) => { signalPaused = resolve; });
  const resumePoll = new Promise<void>((resolve) => { resume = resolve; });
  let didPause = false;
  fs.appendFile = async (file, data, options) => {
    if (!didPause && file === path && typeof data === 'string' && data.includes('"type":"worker_state_changed"')) {
      didPause = true;
      signalPaused();
      await resumePoll;
    }
    await append(file, data, options);
  };
  syncBuiltinESMExports();
  return { paused, resume };
}

test('monitor timings include final reconciliation and stop before the snapshot write', async (t) => {
  const cwd = await setup(t);
  const { task, claimToken } = await startTask(cwd);
  assert.ok((await transitionTaskStatus(team, task.id, 'in_progress', 'failed', claimToken, cwd)).ok);

  const eventPath = teamEventLogPath(team, cwd);
  const teamRoot = dirname(dirname(eventPath));
  const tasksDir = join(teamRoot, 'tasks');
  const snapshotTempPrefix = `${join(teamRoot, 'monitor-snapshot.json')}.tmp.`;
  const taskScanMs = 10;
  const eventReadMs = 100;
  const snapshotWriteMs = 1_000;
  let nowMs = 0;
  t.mock.method(performance, 'now', () => nowMs);
  fs.readdir = (async (...args: Parameters<typeof readdir>) => {
    if (args[0] === tasksDir) nowMs += taskScanMs;
    return await readdir(...args);
  }) as typeof fs.readdir;
  fs.readFile = (async (...args: Parameters<typeof read>) => {
    if (args[0] === eventPath) nowMs += eventReadMs;
    return await read(...args);
  }) as typeof fs.readFile;
  fs.writeFile = async (file, data, options) => {
    if (typeof file === 'string' && file.startsWith(snapshotTempPrefix)) nowMs += snapshotWriteMs;
    await write(file, data, options);
  };
  syncBuiltinESMExports();

  const writable = await monitorTeam(team, cwd);
  const persisted = await readMonitorSnapshot(team, cwd);
  assert.equal(writable?.performance?.list_tasks_ms, 3 * taskScanMs);
  assert.equal(writable?.performance?.total_ms, 3 * taskScanMs + eventReadMs);
  assert.deepEqual(persisted?.monitorTimings, writable?.performance);
  assert.equal(nowMs, 3 * taskScanMs + eventReadMs + snapshotWriteMs);

  const readOnlyStartMs = nowMs;
  const readOnly = await monitorTeam(team, cwd, { readOnly: true });
  assert.equal(readOnly?.performance?.list_tasks_ms, taskScanMs);
  assert.equal(readOnly?.performance?.total_ms, taskScanMs);
  assert.equal(nowMs - readOnlyStartMs, taskScanMs);
  assert.deepEqual(await readMonitorSnapshot(team, cwd), persisted);
});

test('failed task append failure is repaired once by concurrent monitors without a snapshot', async (t) => {
  const cwd = await setup(t);
  const { task, claimToken } = await startTask(cwd);
  const { event_id: cursor } = await cursorEvent(cwd);
  const waiting = waitForTeamEvent(team, cwd, { afterEventId: cursor, type: 'task_failed', taskId: task.id, timeoutMs: 3_000, pollMs: 25 });
  t.after(async () => { await waiting; });
  const fault = interruptAppend(cwd, task.id, 'failed');
  const finish = () => transitionTaskStatus(team, task.id, 'in_progress', 'failed', claimToken, cwd, { error: 'worker failed' });
  await assert.rejects(finish, fault);
  const persisted = await readTask(team, task.id, cwd);
  assert.equal(persisted?.status, 'failed');
  assert.equal(persisted?.version, task.version + 1);
  assert.equal(persisted?.claim, undefined);
  assert.deepEqual(await finish(), { ok: false, error: 'already_terminal' });

  assert.equal((await monitorTeam(team, cwd, { readOnly: true }))?.tasks.failed, 1);
  assert.deepEqual((await logRows(cwd)).map((event) => event.event_id), [cursor]);
  await Promise.all([monitorTeam(team, cwd), monitorTeam(team, cwd), monitorTeam(team, cwd)]);
  const observed = await waiting;
  assert.equal(observed.status, 'event');
  assert.equal(observed.event?.type, 'task_failed');
  assert.equal(observed.event?.task_id, task.id);
  assert.equal(observed.event?.worker, worker);
  assert.equal(observed.event?.reason, 'worker failed');
  assert.equal(observed.cursor, observed.event?.event_id);
  assert.deepEqual(await finish(), { ok: false, error: 'already_terminal' });
  await monitorTeam(team, cwd);
  assert.deepEqual((await logRows(cwd)).filter((event) => event.type === 'task_failed').map((event) => event.event_id), [observed.cursor]);
  assert.deepEqual(await readTask(team, task.id, cwd), persisted);
});

test('completion remains published across a failed monitor snapshot write', async (t) => {
  const cwd = await setup(t);
  const { task, claimToken } = await startTask(cwd);
  await monitorTeam(team, cwd);
  const { event_id: cursor } = await cursorEvent(cwd);
  const type = 'task_completed';
  const waiting = waitForTeamEvent(team, cwd, { afterEventId: cursor, type, taskId: task.id, timeoutMs: 3_000, pollMs: 25 });
  t.after(async () => { await waiting; });
  const fault = Object.assign(new Error('monitor snapshot write failed'), { code: 'EIO' });
  const snapshotPrefix = join(dirname(dirname(teamEventLogPath(team, cwd))), 'monitor-snapshot.json.tmp.');
  let interrupted = false;
  fs.writeFile = async (file, data, options) => {
    if (!interrupted && typeof file === 'string' && file.startsWith(snapshotPrefix)) {
      interrupted = true;
      assert.equal((await logRows(cwd)).filter((event) => event.type === type).length, 1);
      throw fault;
    }
    await write(file, data, options);
  };
  syncBuiltinESMExports();

  const captureFault = (error: unknown) => {
    assert.equal(error, fault);
    return null;
  };
  const finish = () => transitionTaskStatus(team, task.id, 'in_progress', 'completed', claimToken, cwd);
  const transition = await finish().catch(captureFault);
  const polled = await monitorTeam(team, cwd).catch(captureFault);
  await monitorTeam(team, cwd);
  const observed = await waiting;
  assert.equal(observed.status, 'event');
  assert.equal(observed.event?.type, type);
  assert.equal(observed.event?.task_id, task.id);
  assert.deepEqual((await logRows(cwd)).filter((event) => event.type === type).map((event) => event.event_id), [observed.cursor]);
  assert.equal(interrupted, true);
  assert.equal(transition?.ok, true);
  assert.equal(polled, null);
  assert.deepEqual(await finish(), { ok: false, error: 'already_terminal' });
});

test('terminal version survives metadata changes and advances after a reopen', async (t) => {
  const cwd = await setup(t);
  const { task, claimToken } = await startTask(cwd);
  const first = await transitionTaskStatus(team, task.id, 'in_progress', 'completed', claimToken, cwd);
  assert.ok(first.ok);
  const edit = await updateTask(team, task.id, { description: 'Edited' }, cwd);
  assert.equal(edit?.version, first.task.version + 1);
  await monitorTeam(team, cwd);
  const initial = await readTeamEvents(team, cwd, { type: 'task_completed', taskId: task.id });
  assert.equal(initial.length, 1);

  await updateTask(team, task.id, { status: 'pending' }, cwd);
  const secondClaim = await claimTask(team, task.id, worker, null, cwd);
  assert.ok(secondClaim.ok);
  const second = await transitionTaskStatus(team, task.id, 'in_progress', 'completed', secondClaim.claimToken, cwd);
  assert.ok(second.ok);
  await monitorTeam(team, cwd);
  const published = await readTeamEvents(team, cwd, { type: 'task_completed', taskId: task.id });
  assert.deepEqual(published.map((event) => event.metadata?.terminal_task_version), [first.task.version, second.task.version]);
  assert.equal(new Set(published.map((event) => event.event_id)).size, 2);
});

test('reopening publishes a terminal record whose first event append failed', async (t) => {
  const cwd = await setup(t);
  const { task, claimToken } = await startTask(cwd);
  const { event_id: cursor } = await cursorEvent(cwd);
  await assert.rejects(
    () => transitionTaskStatus(team, task.id, 'in_progress', 'failed', claimToken, cwd, { error: 'first attempt failed' }),
    interruptAppend(cwd, task.id, 'failed'),
  );
  assert.equal((await updateTask(team, task.id, { status: 'pending' }, cwd))?.status, 'pending');
  const observed = await waitForTeamEvent(team, cwd, {
    afterEventId: cursor, type: 'task_failed', taskId: task.id, timeoutMs: 500,
  });
  assert.equal(observed.status, 'event');
  assert.equal(observed.event?.reason, 'first attempt failed');

  const secondClaim = await claimTask(team, task.id, worker, null, cwd);
  assert.ok(secondClaim.ok);
  const second = await transitionTaskStatus(team, task.id, 'in_progress', 'completed', secondClaim.claimToken, cwd);
  assert.ok(second.ok);
  await monitorTeam(team, cwd);
  const published = (await logRows(cwd)).filter((event) => event.task_id === task.id);
  assert.deepEqual(published.map((event) => event.type), ['task_failed', 'task_completed']);
  assert.deepEqual(published.map((event) => event.metadata?.terminal_task_version), [task.version + 1, second.task.version]);
});

test('reopening an observed legacy completion publishes it for waiters', { timeout: 15_000 }, async (t) => {
  const cwd = await setup(t);
  const { task } = await startTask(cwd);
  await writeWorkerStatus(team, worker, { state: 'working', updated_at: new Date().toISOString() }, cwd);
  await monitorTeam(team, cwd);
  assert.equal((await readMonitorSnapshot(team, cwd))?.taskStatusById[task.id], 'in_progress');
  await writeFile(taskPath(cwd, task.id), JSON.stringify({
    ...task, status: 'completed', claim: undefined, version: task.version + 1,
  }));
  await writeWorkerStatus(team, worker, { state: 'done', updated_at: new Date().toISOString() }, cwd);
  const { event_id: cursor } = await cursorEvent(cwd);
  const waiting = waitForTeamEvent(team, cwd, {
    afterEventId: cursor, type: 'task_completed', taskId: task.id, timeoutMs: 3_000, pollMs: 25,
  });
  t.after(async () => { await waiting; });

  const path = teamEventLogPath(team, cwd);
  let reopened = false;
  fs.appendFile = async (file, data, options) => {
    if (!reopened && file === path && typeof data === 'string' && data.includes('"type":"worker_state_changed"')) {
      // This append runs after the phase read and before the final snapshot barrier.
      reopened = true;
      assert.equal((await updateTask(team, task.id, { status: 'pending' }, cwd))?.status, 'pending');
    }
    await append(file, data, options);
  };
  syncBuiltinESMExports();
  assert.equal((await monitorTeam(team, cwd))?.tasks.completed, 1);
  assert.equal(reopened, true);
  await monitorTeam(team, cwd);

  const observed = await waiting;
  const published = await readTeamEvents(team, cwd, { type: 'task_completed', taskId: task.id });
  assert.deepEqual({ status: observed.status, count: published.length }, { status: 'event', count: 1 });
  assert.equal(observed.cursor, published[0].event_id);
});

test('reused team and task IDs with the same version have separate terminal events', async (t) => {
  const cwd = await setup(t);
  const first = await startTask(cwd);
  const finish = ({ task, claimToken }: Awaited<ReturnType<typeof startTask>>) =>
    transitionTaskStatus(team, task.id, 'in_progress', 'completed', claimToken, cwd);
  assert.ok((await finish(first)).ok);
  const path = teamEventLogPath(team, cwd);
  const archived = await readFile(path);
  const [oldEvent] = await logRows(cwd);
  assert.ok(oldEvent);
  await cleanupTeamState(team, cwd);
  await initTeamState(team, 'New instance', 'executor', 1, cwd);
  const second = await startTask(cwd);
  assert.equal(second.task.id, first.task.id);
  assert.equal(second.task.version, first.task.version);
  await writeFile(path, archived);
  await assert.rejects(() => finish(second), interruptAppend(cwd, second.task.id, 'completed'));
  await monitorTeam(team, cwd);
  const observed = await waitForTeamEvent(team, cwd, {
    afterEventId: oldEvent.event_id, timeoutMs: 500, type: 'task_completed', taskId: second.task.id,
  });
  assert.equal(observed.status, 'event');
  assert.equal(observed.event?.metadata?.terminal_task_version, oldEvent.metadata?.terminal_task_version);
  assert.notEqual(observed.event?.metadata?.team_instance_id, oldEvent.metadata?.team_instance_id);
  assert.deepEqual((await logRows(cwd)).map((event) => event.event_id), [oldEvent.event_id, observed.cursor]);
});

test('legacy UUID events qualify by terminal time and remain readable as cursors', async (t) => {
  const cwd = await setup(t);
  const root = dirname(dirname(teamEventLogPath(team, cwd)));
  for (const file of ['config.json', 'manifest.v2.json']) {
    const path = join(root, file);
    const legacyConfig = JSON.parse(await readFile(path, 'utf8'));
    delete legacyConfig.team_instance_id;
    await writeFile(path, JSON.stringify(legacyConfig));
  }
  const complete = await startTask(cwd);
  const failure = await startTask(cwd);
  const observedChange = await startTask(cwd);
  const historical = await createTask(team, { subject: 'Historical', description: 'Test', status: 'completed' }, cwd);
  await monitorTeam(team, cwd);
  const snapshot = await readMonitorSnapshot(team, cwd);
  assert.ok(snapshot);
  await writeMonitorSnapshot(team, { ...snapshot, completedEventTaskIds: { [observedChange.task.id]: true } }, cwd);
  const completionTime = new Date(Date.parse(complete.task.created_at) + 1_000).toISOString();
  const failureTime = new Date(Date.parse(failure.task.created_at) + 1_000).toISOString();
  await writeFile(taskPath(cwd, complete.task.id), JSON.stringify({
    ...complete.task, status: 'completed', claim: undefined, completed_at: completionTime, version: complete.task.version + 1,
  }));
  await writeFile(taskPath(cwd, failure.task.id), JSON.stringify({
    ...failure.task, status: 'failed', claim: undefined, completed_at: failureTime, version: failure.task.version + 1,
  }));
  await writeFile(taskPath(cwd, observedChange.task.id), JSON.stringify({
    ...observedChange.task, status: 'completed', claim: undefined, version: observedChange.task.version + 1,
  }));
  const stale = { event_id: randomUUID(), team, type: 'task_failed', worker, task_id: failure.task.id, created_at: failure.task.created_at };
  const legacy = { event_id: randomUUID(), team, type: 'task_completed', worker, task_id: complete.task.id, created_at: completionTime };
  await appendFile(teamEventLogPath(team, cwd), `${JSON.stringify(stale)}\n${JSON.stringify(legacy)}`);
  await monitorTeam(team, cwd);
  await monitorTeam(team, cwd);
  const published = await logRows(cwd);
  assert.deepEqual(published.filter((event) => event.type === 'task_completed').map((event) => event.task_id),
    [complete.task.id, observedChange.task.id]);
  assert.deepEqual(published.find((event) => event.event_id === legacy.event_id), legacy);
  assert.ok(published.every((event) => event.task_id !== historical.id));
  const observed = await waitForTeamEvent(team, cwd, { afterEventId: legacy.event_id, type: 'task_failed', taskId: failure.task.id, timeoutMs: 500 });
  assert.equal(observed.status, 'event');
  assert.deepEqual(published.filter((event) => event.type === 'task_failed').map((event) => event.event_id), [stale.event_id, observed.cursor]);
});

for (const scenario of ['marked', 'unmarked', 'predates-task'] as const) {
  test(`legacy completion without a terminal timestamp handles ${scenario} UUID evidence`, async (t) => {
    const cwd = await setup(t);
    const { task } = await startTask(cwd);
    await monitorTeam(team, cwd);
    const snapshot = await readMonitorSnapshot(team, cwd);
    assert.equal(snapshot?.taskStatusById[task.id], 'in_progress');
    if (scenario !== 'unmarked') {
      await writeMonitorSnapshot(team, { ...snapshot, completedEventTaskIds: { [task.id]: true } }, cwd);
    }
    await writeFile(taskPath(cwd, task.id), JSON.stringify({
      ...task, status: 'completed', claim: undefined, version: task.version + 1,
    }));
    const legacy = {
      event_id: randomUUID(), team, type: 'task_completed', worker, task_id: task.id,
      created_at: scenario === 'predates-task'
        ? new Date(Date.parse(task.created_at) - 1).toISOString()
        : new Date().toISOString(),
    };
    await appendFile(teamEventLogPath(team, cwd), `${JSON.stringify(legacy)}\n`);

    await monitorTeam(team, cwd);
    await monitorTeam(team, cwd);
    const published = (await logRows(cwd)).filter((event) => event.type === 'task_completed');
    assert.deepEqual(published[0], legacy);
    assert.equal(published.length, scenario === 'marked' ? 1 : 2);
  });
}

test('an unreadable event log leaves publication for a later monitor pass', async (t) => {
  const cwd = await setup(t);
  const { task, claimToken } = await startTask(cwd);
  assert.ok((await transitionTaskStatus(team, task.id, 'in_progress', 'completed', claimToken, cwd)).ok);
  const before = await logRows(cwd);
  assert.equal(before.length, 1);
  const path = teamEventLogPath(team, cwd);
  const fault = Object.assign(new Error('event log unreadable'), { code: 'EIO' });
  fs.readFile = (async (...args: Parameters<typeof read>) => {
    if (args[0] === path) throw fault;
    return await read(...args);
  }) as typeof fs.readFile;
  syncBuiltinESMExports();
  await assert.rejects(() => monitorTeam(team, cwd), fault);
  fs.readFile = read;
  syncBuiltinESMExports();
  await monitorTeam(team, cwd);
  assert.deepEqual(await logRows(cwd), before);
});

test('a failed final snapshot read preserves a legacy completion for retry', { timeout: 15_000 }, async (t) => {
  const cwd = await setup(t);
  const { task } = await startTask(cwd);
  await monitorTeam(team, cwd);
  assert.equal((await readMonitorSnapshot(team, cwd))?.taskStatusById[task.id], 'in_progress');
  await writeFile(taskPath(cwd, task.id), JSON.stringify({
    ...task, status: 'completed', claim: undefined, version: task.version + 1,
  }));
  const { event_id: cursor } = await cursorEvent(cwd);
  const waiting = waitForTeamEvent(team, cwd, {
    afterEventId: cursor, type: 'task_completed', taskId: task.id, timeoutMs: 3_000, pollMs: 25,
  });
  t.after(async () => { await waiting; });

  const { fault, interrupted } = interruptSnapshotRead(cwd, 2);
  await monitorTeam(team, cwd).catch(async (error: unknown) => {
    assert.equal(error, fault);
    assert.equal((await readMonitorSnapshot(team, cwd))?.taskStatusById[task.id], 'in_progress');
  });
  assert.ok(interrupted());
  await monitorTeam(team, cwd);
  await monitorTeam(team, cwd);

  const observed = await waiting;
  const published = await readTeamEvents(team, cwd, { type: 'task_completed', taskId: task.id });
  assert.deepEqual({ status: observed.status, count: published.length }, { status: 'event', count: 1 });
  assert.equal(observed.cursor, published[0].event_id);
});

test('a failed snapshot read leaves a legacy completion available to reopen', async (t) => {
  const cwd = await setup(t);
  const { task } = await startTask(cwd);
  await monitorTeam(team, cwd);
  await writeFile(taskPath(cwd, task.id), JSON.stringify({
    ...task, status: 'completed', claim: undefined, version: task.version + 1,
  }));
  const { event_id: cursor } = await cursorEvent(cwd);
  const { fault } = interruptSnapshotRead(cwd, 1);
  const reopen = () => updateTask(team, task.id, { status: 'pending' }, cwd);
  const query = { type: 'task_completed', taskId: task.id } as const;

  await assert.rejects(reopen, fault);
  assert.equal((await readTask(team, task.id, cwd))?.status, 'completed');
  assert.deepEqual(await readTeamEvents(team, cwd, query), []);
  assert.equal((await reopen())?.status, 'pending');
  const observed = await waitForTeamEvent(team, cwd, { ...query, afterEventId: cursor, timeoutMs: 500 });
  assert.equal(observed.status, 'event');
  await monitorTeam(team, cwd);
  assert.deepEqual((await readTeamEvents(team, cwd, query)).map((event) => event.event_id), [observed.cursor]);
});

test('monitor repairs a legacy completion using a snapshot written during its worker scan', { timeout: 15_000 }, async (t) => {
  const cwd = await setup(t);
  const task = await createTask(team, { subject: 'Legacy task', description: 'Test', status: 'pending' }, cwd);
  await writeWorkerStatus(team, worker, { state: 'working', updated_at: new Date().toISOString() }, cwd);
  const statusPath = join(dirname(dirname(teamEventLogPath(team, cwd))), 'workers', worker, 'status.json');
  let signalPaused!: () => void;
  let resume!: () => void;
  const paused = new Promise<void>((resolve) => { signalPaused = resolve; });
  const resumeScan = new Promise<void>((resolve) => { resume = resolve; });
  let scanning = false;
  fs.readFile = (async (...args: Parameters<typeof read>) => {
    if (!scanning && args[0] === statusPath) {
      scanning = true;
      signalPaused();
      await resumeScan;
    }
    return await read(...args);
  }) as typeof fs.readFile;
  syncBuiltinESMExports();
  const delayed = monitorTeam(team, cwd);
  try {
    await Promise.race([paused, delayed.then(() => assert.fail('monitor never reached the worker scan'))]);
    await monitorTeam(team, cwd);
    assert.equal((await readMonitorSnapshot(team, cwd))?.taskStatusById[task.id], 'pending');
    await writeFile(taskPath(cwd, task.id), JSON.stringify({ ...task, status: 'completed', version: 2, owner: worker }));
  } finally {
    resume();
    await delayed;
  }

  await monitorTeam(team, cwd);
  const published = await logRows(cwd);
  assert.deepEqual(published.filter((event) => event.type === 'task_completed').map((event) => event.task_id), [task.id]);
});

test('monitor preserves a marked legacy completion across overlapping polls', { timeout: 15_000 }, async (t) => {
  const cwd = await setup(t);
  const { task } = await startTask(cwd);
  await writeWorkerStatus(team, worker, { state: 'working', updated_at: new Date().toISOString() }, cwd);
  await monitorTeam(team, cwd);
  const snapshot = await readMonitorSnapshot(team, cwd);
  assert.equal(snapshot?.taskStatusById[task.id], 'in_progress');
  await writeWorkerStatus(team, worker, { state: 'done', updated_at: new Date().toISOString() }, cwd);

  const { paused, resume } = pauseAtWorkerStateEvent(cwd);
  const delayed = monitorTeam(team, cwd);
  const completions = () => readTeamEvents(team, cwd, { type: 'task_completed', taskId: task.id });
  let legacyId: string;
  try {
    await Promise.race([paused, delayed.then(() => assert.fail('monitor never reached the worker event append'))]);
    await writeFile(taskPath(cwd, task.id), JSON.stringify({
      ...task, status: 'completed', claim: undefined, version: task.version + 1,
    }));
    const legacy = await appendTeamEvent(team, { type: 'task_completed', worker, task_id: task.id }, cwd);
    legacyId = legacy.event_id;
    await writeMonitorSnapshot(team, { ...snapshot, completedEventTaskIds: { [task.id]: true } }, cwd);
    assert.equal((await monitorTeam(team, cwd))?.tasks.completed, 1);
    assert.deepEqual((await completions()).map((event) => event.event_id), [legacyId]);
  } finally {
    resume();
    await delayed;
  }

  assert.equal((await delayed)?.tasks.completed, 0);
  await monitorTeam(team, cwd);
  assert.deepEqual((await completions()).map((event) => event.event_id), [legacyId]);
});

test('monitor preserves a delivery receipt written after its phase read', { timeout: 15_000 }, async (t) => {
  const cwd = await setup(t);
  await writeWorkerStatus(team, worker, { state: 'working', updated_at: new Date().toISOString() }, cwd);
  await monitorTeam(team, cwd);
  await writeWorkerStatus(team, worker, { state: 'done', updated_at: new Date().toISOString() }, cwd);

  const sourceSha = 'a'.repeat(40);
  const deliverySha = 'b'.repeat(40);
  const readReceipt = async () => {
    const delivery = (await readMonitorSnapshot(team, cwd))?.integrationByWorker?.[worker];
    return [delivery?.last_integrated_head, delivery?.delivery_leader_commit];
  };
  const { paused, resume } = pauseAtWorkerStateEvent(cwd);
  const delayed = monitorTeam(team, cwd);
  try {
    await Promise.race([paused, delayed.then(() => assert.fail('monitor never reached the worker event append'))]);
    await withTeamTaskBarrier(team, cwd, async () => {
      const snapshot = await readMonitorSnapshot(team, cwd, { forUpdate: true });
      assert.ok(snapshot);
      assert.equal(snapshot.integrationByWorker?.[worker], undefined);
      await writeMonitorSnapshot(team, {
        ...snapshot,
        integrationByWorker: {
          [worker]: { status: 'integrated', last_integrated_head: sourceSha, delivery_leader_commit: deliverySha },
        },
      }, cwd);
    });
    assert.deepEqual(await readReceipt(), [sourceSha, deliverySha], 'receipt is readable while monitor is paused');
  } finally {
    resume();
    await delayed;
  }

  assert.deepEqual(await readReceipt(), [sourceSha, deliverySha], 'receipt survives the resumed monitor');
});

for (const partial of ['truncated', 'without-newline'] as const) {
  test(`terminal event recovery preserves the log after an append leaves a ${partial} record`, async (t) => {
    const cwd = await setup(t);
    const { task, claimToken } = await startTask(cwd);
    const { event_id: cursor } = await cursorEvent(cwd);
    const fault = interruptAppend(cwd, task.id, 'completed', partial);
    const type = 'task_completed';
    await assert.rejects(() => transitionTaskStatus(team, task.id, 'in_progress', 'completed', claimToken, cwd), fault);
    const before = await readTeamEvents(team, cwd, { type, taskId: task.id });
    assert.equal(before.length, partial === 'truncated' ? 0 : 1);
    // Hook and state writers can both append before the next monitor pass.
    await emitTeamNudgeEvent(getBaseStateDir(cwd), team, 'fixture nudge', 'done-review-or-shutdown', new Date().toISOString());
    const ordinary = await cursorEvent(cwd);
    assert.deepEqual(await readTeamEvents(team, cwd, { type, taskId: task.id }), before);
    const [nudge] = await readTeamEvents(team, cwd, { afterEventId: cursor, type: 'team_leader_nudge' });
    assert.ok(nudge);
    await monitorTeam(team, cwd);
    await monitorTeam(team, cwd);
    const observed = await waitForTeamEvent(team, cwd, { afterEventId: cursor, type, taskId: task.id, timeoutMs: 500 });
    assert.equal(observed.status, 'event');
    if (before[0]) assert.equal(observed.cursor, before[0].event_id);
    const next = await cursorEvent(cwd);
    const trailing = before[0] ? [nudge.event_id, ordinary.event_id, next.event_id] : [next.event_id];
    assert.deepEqual((await readTeamEvents(team, cwd, { afterEventId: observed.cursor })).map((event) => event.event_id), trailing);
    assert.deepEqual((await logRows(cwd)).filter((event) => event.type === type).map((event) => event.event_id), [observed.cursor]);
  });
}
