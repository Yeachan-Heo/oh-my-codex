import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it, type TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import type { HookPluginDispatchResult } from '../types.js';

const dispatcherUrl = new URL('../dispatcher.js', import.meta.url).href;
const eventsUrl = new URL('../events.js', import.meta.url).href;
const caller = `
  import { dispatchHookEvent } from ${JSON.stringify(dispatcherUrl)};
  import { buildHookEvent } from ${JSON.stringify(eventsUrl)};
  if (process.argv[2] === 'win32' && process.platform !== 'win32') {
    Object.defineProperty(process, 'platform', { value: 'win32' });
  }
  const started = performance.now();
  const { results: [result] } = await dispatchHookEvent(buildHookEvent('pre-tool-use'), {
    cwd: process.cwd(), enabled: true, env: {}, timeoutMs: Number(process.argv[1]),
  });
  console.log(JSON.stringify({
    result, returnedAt: String(process.hrtime.bigint()), elapsedMs: performance.now() - started,
  }));
`;

const heartbeat = String.raw`
  import { spawn } from 'node:child_process';
  import { appendFileSync, existsSync, writeFileSync } from 'node:fs';
  import { fileURLToPath } from 'node:url';
  const mode = process.argv[2];
  appendFileSync('fixture.pids', process.pid + '\n');
  if (['ignore-term', 'runner-exits', 'inherits-stdio'].includes(mode)) {
    process.on('SIGTERM', () => writeFileSync('descendant.term', String(process.hrtime.bigint())));
  }
  const beat = () => {
    if (!existsSync('fixture-active')) process.exit(0);
    appendFileSync(mode === 'grandchild' ? 'intermediate-heartbeats' : 'heartbeats', process.hrtime.bigint() + '\n');
  };
  beat();
  if (mode === 'grandchild') {
    writeFileSync('intermediate.ready', String(process.pid));
    spawn(process.execPath, [fileURLToPath(import.meta.url), 'child'], { stdio: 'ignore' });
  } else {
    writeFileSync('descendant.ready', String(process.ppid));
  }
  setInterval(beat, 20);
  setTimeout(() => process.exit(0), 10_000).unref();
`;

const plugin = `
  import { spawn } from 'node:child_process';
  import { existsSync, readFileSync, writeFileSync } from 'node:fs';
  import { setTimeout as delay } from 'node:timers/promises';
  export async function onHookEvent(event) {
    if (event.event !== 'pre-tool-use') throw new Error('missing event request');
    const mode = readFileSync('mode', 'utf8');
    writeFileSync('runner.ready', String(process.pid));
    process.on('exit', (code) => {
      writeFileSync('runner.exited', JSON.stringify({ code, at: String(process.hrtime.bigint()) }));
    });
    if (mode === 'ignore-term') process.on('SIGTERM', () => {});
    if (mode === 'runner-exits') process.on('SIGTERM', () => process.exit(0));
    spawn(process.execPath, ['heartbeat.mjs', mode], {
      detached: mode === 'detached',
      stdio: ['inherits-stdio', 'detached'].includes(mode) ? 'inherit' : 'ignore',
    });
    if (['inherits-stdio', 'detached', 'normal'].includes(mode)) {
      while (existsSync('fixture-active') && !existsSync('descendant.ready')) await delay(10);
      console.log('plugin stdout');
      console.error('plugin stderr');
      return;
    }
    setTimeout(() => process.exit(1), 10_000).unref();
    while (existsSync('fixture-active')) await delay(20);
  }
`;

async function readFixturePids(cwd: string): Promise<number[]> {
  const pids = new Set<number>();
  for (const file of ['fixture.pids', 'runner.ready', 'intermediate.ready', 'descendant.ready']) {
    try {
      const text = await readFile(join(cwd, file), 'utf8');
      for (const value of text.trim().split(/\s+/)) {
        const pid = Number(value);
        if (Number.isInteger(pid) && pid > 0) pids.add(pid);
      }
    } catch {
      // Missing files just mean that fixture process never started.
    }
  }
  return [...pids];
}

function isProcessRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

async function waitForFixtureExit(cwd: string): Promise<void> {
  const alive = async () => (await readFixturePids(cwd)).filter(isProcessRunning);
  const deadline = performance.now() + 2_000;
  while (performance.now() < deadline) {
    if ((await alive()).length === 0) return;
    await delay(10);
  }
  for (const pid of await alive()) {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // Ignore processes that exited between the check and the kill.
    }
  }
  const killDeadline = performance.now() + 1_000;
  while (performance.now() < killDeadline) {
    if ((await alive()).length === 0) return;
    await delay(10);
  }
}

async function createFixture(t: TestContext, source: string): Promise<string> {
  const cwd = await mkdtemp(join(tmpdir(), 'omx-dispatch-caller-'));
  t.after(async () => {
    // Removing fixture-active also stops the fixture processes in a failing run.
    await rm(join(cwd, 'fixture-active'), { force: true });
    await waitForFixtureExit(cwd);
    await rm(cwd, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  });
  await mkdir(join(cwd, '.omx', 'hooks'), { recursive: true });
  await writeFile(join(cwd, '.omx', 'hooks', 'fixture.mjs'), source);
  await writeFile(join(cwd, 'fixture-active'), '');
  return cwd;
}

async function createProcessFixture(t: TestContext, mode: string): Promise<string> {
  const cwd = await createFixture(t, plugin);
  await writeFile(join(cwd, 'mode'), mode);
  await writeFile(join(cwd, 'heartbeat.mjs'), heartbeat);
  return cwd;
}

function spawnCaller(cwd: string, timeoutMs: number, platform = process.platform) {
  return spawn(process.execPath, [
    '--input-type=module', '-e', caller, '--', String(timeoutMs), platform,
  ], {
    cwd,
    detached: process.platform !== 'win32',
    stdio: ['ignore', 'pipe', 'pipe'],
    signal: AbortSignal.timeout(5_000),
    killSignal: 'SIGKILL',
  });
}

async function callDispatcher(cwd: string, timeoutMs: number, platform = process.platform) {
  const child = spawnCaller(cwd, timeoutMs, platform);
  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => { stdout += chunk; });
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => { stderr += chunk; });
  const [code, signal] = await once(child, 'close');
  const closedAt = process.hrtime.bigint();
  assert.equal(code, 0, `caller exited with ${signal ?? code}: ${stderr}`);
  assert.equal(stderr, '');
  const result = JSON.parse(stdout) as { result: HookPluginDispatchResult; returnedAt: string; elapsedMs: number };
  return { ...result, closedAt };
}

async function readHeartbeats(cwd: string, file = 'heartbeats'): Promise<bigint[]> {
  const text = await readFile(join(cwd, file), 'utf8');
  return text.trim().split('\n').map((line) => BigInt(line));
}

async function readRunnerExit(cwd: string): Promise<{ code: number; at: string }> {
  return JSON.parse(await readFile(join(cwd, 'runner.exited'), 'utf8'));
}

for (const mode of ['child', 'grandchild', 'ignore-term', 'runner-exits', 'inherits-stdio']) {
  it(`cleans up a timed-out hook in an independent caller (${mode})`, { skip: process.platform === 'win32' }, async (t) => {
    const cwd = await createProcessFixture(t, mode);

    const timeoutMs = 1_000;
    const { result, returnedAt, elapsedMs } = await callDispatcher(cwd, timeoutMs);
    const parent = await readFile(join(cwd, 'descendant.ready'), 'utf8');
    const parentFile = mode === 'grandchild' ? 'intermediate.ready' : 'runner.ready';
    assert.equal(parent, await readFile(join(cwd, parentFile), 'utf8'), 'the expected descendant started');
    assert.equal(result.status, 'timeout');
    assert.equal(result.reason, 'timeout');
    assert.equal(result.ok, false);
    assert.ok(elapsedMs >= timeoutMs - 10 && elapsedMs < 2_000, `dispatch returned in ${Math.round(elapsedMs)}ms`);
    t.diagnostic(`dispatch returned in ${Math.round(elapsedMs)}ms with a ${timeoutMs}ms timeout`);

    // Sample after several heartbeat intervals, using the caller's return timestamp.
    await delay(150);
    const beats = await readHeartbeats(cwd);
    assert.ok(beats.length >= 2, 'the descendant was writing heartbeats before timeout');
    const lastBeat = beats[beats.length - 1];
    assert.ok(lastBeat <= BigInt(returnedAt), 'heartbeats stopped before dispatch returned');
    if (mode === 'grandchild') {
      const intermediateBeats = await readHeartbeats(cwd, 'intermediate-heartbeats');
      assert.ok(intermediateBeats.every((beat) => beat <= BigInt(returnedAt)), 'the intermediate process also stopped');
    }
    if (['ignore-term', 'runner-exits', 'inherits-stdio'].includes(mode)) {
      const receivedTermAt = BigInt(await readFile(join(cwd, 'descendant.term'), 'utf8'));
      assert.ok(lastBeat > receivedTermAt, 'the descendant continued after receiving TERM');
      if (mode !== 'ignore-term') {
        const runnerExitAt = BigInt((await readRunnerExit(cwd)).at);
        assert.ok(lastBeat > runnerExitAt, 'the descendant outlived the runner');
        if (mode === 'inherits-stdio') {
          assert.ok(runnerExitAt < receivedTermAt, 'the runner had already exited while the child held its pipes');
        }
      }
    }
  });
}

it('leaves an unrelated process running during hook timeout cleanup', { skip: process.platform === 'win32' }, async (t) => {
  const cwd = await createProcessFixture(t, 'child');
  const unrelated = spawn(process.execPath, ['-e', 'console.log("ready"); setTimeout(() => {}, 10_000);'], {
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  const closed = once(unrelated, 'close');
  t.after(async () => {
    unrelated.kill('SIGKILL');
    await closed;
  });
  const [ready] = await once(unrelated.stdout, 'data', { signal: AbortSignal.timeout(3_000) });
  assert.equal(ready.toString().trim(), 'ready');

  const { result } = await callDispatcher(cwd, 1_000);
  assert.equal(result.status, 'timeout');
  assert.equal(unrelated.exitCode, null);
  assert.equal(unrelated.signalCode, null);
});

it('returns with inherited pipes held by a process outside the runner group', { skip: process.platform === 'win32' }, async (t) => {
  const cwd = await createProcessFixture(t, 'detached');
  const { result, returnedAt, elapsedMs } = await callDispatcher(cwd, 1_000);
  assert.equal(result.status, 'timeout');
  assert.ok(elapsedMs < 2_000, `dispatch returned in ${Math.round(elapsedMs)}ms`);
  await delay(150);
  const beats = await readHeartbeats(cwd);
  assert.ok(beats.some((beat) => beat > BigInt(returnedAt)), 'the detached worker survived');
});

it('cleans up the active runner group when the caller is interrupted', { skip: process.platform === 'win32' }, async (t) => {
  const cwd = await createProcessFixture(t, 'ignore-term');
  const child = spawnCaller(cwd, 4_000);
  child.stdout.resume();
  child.stderr.resume();
  const closed = once(child, 'close');
  // Avoid an unhandled rejection while waiting for the fixture's readiness.
  void closed.catch(() => {});
  const ready = join(cwd, 'descendant.ready');
  const readyDeadline = performance.now() + 3_000;
  while (!existsSync(ready) && performance.now() < readyDeadline) await delay(10);
  assert.ok(existsSync(ready), 'the descendant started');
  assert.ok(child.pid);
  process.kill(-child.pid, 'SIGINT');
  assert.deepEqual(await closed, [null, 'SIGINT']);

  const term = join(cwd, 'descendant.term');
  const termDeadline = performance.now() + 500;
  while (!existsSync(term) && performance.now() < termDeadline) await delay(10);
  assert.ok(existsSync(term), 'the group received TERM after caller exit');
  await delay(400);
  const count = (await readHeartbeats(cwd)).length;
  await delay(150);
  assert.equal((await readHeartbeats(cwd)).length, count, 'the TERM-resistant descendant stopped');
});

it('preserves direct runner timeout in the Windows branch', async (t) => {
  const cwd = await createProcessFixture(t, 'child');
  const { result, returnedAt } = await callDispatcher(cwd, 1_000, 'win32');
  assert.equal(result.status, 'timeout');
  const runnerPid = Number(await readFile(join(cwd, 'runner.ready'), 'utf8'));
  assert.throws(() => process.kill(runnerPid, 0), { code: 'ESRCH' });
  const beats = await readHeartbeats(cwd);
  assert.ok(beats.some((beat) => beat > BigInt(returnedAt)), 'the direct kill did not signal the descendant');
  t.diagnostic(process.platform === 'win32' ? 'native Windows' : 'Windows branch selected on POSIX');
});

it('still times out when the active runner closes both output streams', { skip: process.platform === 'win32' }, async (t) => {
  const cwd = await createFixture(t, `
    import { writeFileSync } from 'node:fs';
    import { setTimeout as delay } from 'node:timers/promises';
    export async function onHookEvent() {
      process.stdout.end();
      process.stderr.end();
      writeFileSync('runner.ready', String(process.pid));
      await delay(3_000);
      process.exit(0);
    }
  `);
  const { result, elapsedMs } = await callDispatcher(cwd, 1_000);
  assert.ok(await readFile(join(cwd, 'runner.ready'), 'utf8'), 'the runner reached the fixture');
  assert.equal(result.status, 'timeout');
  assert.ok(elapsedMs < 2_000, `dispatch returned in ${Math.round(elapsedMs)}ms`);
});

it('returns normal plugin output without waiting for the timeout cleanup grace', async (t) => {
  const cwd = await createProcessFixture(t, 'normal');
  const { result, returnedAt, closedAt } = await callDispatcher(cwd, 5_000);
  const exited = await readRunnerExit(cwd);
  assert.equal(exited.code, 0);
  assert.equal(result.ok, true);
  assert.equal(result.status, 'ok');
  assert.equal(result.reason, 'ok');
  const afterExitMs = Number(closedAt - BigInt(exited.at)) / 1e6;
  assert.ok(afterExitMs < 250, `the normal caller closed ${afterExitMs}ms after runner exit`);
  t.diagnostic(`normal caller closed ${afterExitMs.toFixed(1)}ms after runner exit`);
  await delay(150);
  const beats = await readHeartbeats(cwd);
  assert.ok(beats.some((beat) => beat > BigInt(returnedAt)), 'the child continued after successful dispatch');
});

for (const [label, terminate] of [
  ['exits', 'process.exit(7)'],
  ['is terminated by a signal', 'process.kill(process.pid, "SIGTERM")'],
]) {
  it(`preserves runner stderr when a plugin ${label} without a result`, async (t) => {
    const cwd = await createFixture(t, `
      import { writeSync } from 'node:fs';
      export function onHookEvent() {
        writeSync(2, 'plugin exited early');
        ${terminate};
      }
    `);
    const { result } = await callDispatcher(cwd, 5_000);
    assert.equal(result.ok, false);
    assert.equal(result.status, 'error');
    assert.equal(result.reason, 'plugin_error');
    assert.equal(result.error, 'plugin exited early');
  });
}
