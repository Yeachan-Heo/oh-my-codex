import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs, { appendFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, test, type TestContext } from 'node:test';
import { monitorTeam } from '../runtime.js';
import { emitTeamNudgeEvent } from '../../scripts/notify-hook/team-leader-nudge.js';
import {
  appendTeamEvent, claimTask, cleanupTeamState, createTask, initTeamState,
  readMonitorSnapshot, readTask, teamEventLogPath, transitionTaskStatus, updateTask,
  writeMonitorSnapshot, writeWorkerStatus, type TeamEvent,
} from '../state.js';
import { readTeamEvents, waitForTeamEvent } from '../state/events.js';

const team = 'terminal-events';
const worker = 'worker-1';
const { appendFile: append, readFile: read, writeFile: write } = fs;

afterEach(() => {
  fs.appendFile = append;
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
    await emitTeamNudgeEvent(cwd, team, 'fixture nudge', 'done-review-or-shutdown', new Date().toISOString());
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
