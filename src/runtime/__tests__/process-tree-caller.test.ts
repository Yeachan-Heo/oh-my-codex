import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { isLive, readProcessStat } from './process-liveness.js';
import type { ProcessTreeRunOptions, ProcessTreeRunResult } from '../process-tree.js';

const execFileAsync = promisify(execFile);
const helperUrl = new URL('../process-tree.js', import.meta.url);
const callerSource = (handler: string, afterResult = '') => `
  import { runProcessTreeWithTimeout } from ${JSON.stringify(helperUrl.href)};
  const [options, ...args] = process.argv.slice(1);
  // A caller with its own handler decides how to terminate.
  ${handler}
  const started = performance.now();
  const result = await runProcessTreeWithTimeout(process.execPath, args, {
    ...JSON.parse(options), cleanupOnParentExit: true,
  });
  ${afterResult}
  console.log(JSON.stringify({
    result, elapsedMs: Math.round(performance.now() - started),
    completedAt: String(process.hrtime.bigint()),
  }));
`;
const caller = callerSource("process.on('SIGINT', () => {});");
// One-shot handler: it is removed once it fires, but the caller still owns the signal.
const onceCaller = callerSource(
  "process.once('SIGINT', () => {});",
  "await new Promise((resolve) => setTimeout(resolve, 200));",
);

const descendant = `
  const { readFileSync, renameSync, writeFileSync } = require('node:fs');
  process.on('SIGTERM', () => writeFileSync('term-received', ''));
  process.on('SIGINT', () => {});
  setTimeout(() => {}, 30_000);
  writeFileSync('descendant.tmp', readFileSync('/proc/self/stat'));
  renameSync('descendant.tmp', 'descendant.stat');
`;

const wrapper = String.raw`
  import { spawn } from 'node:child_process';
  import { existsSync, readFileSync, writeFileSync } from 'node:fs';
  import { setTimeout as delay } from 'node:timers/promises';
  const mode = process.argv[1];
  const callerPid = process.ppid;
  writeFileSync('wrapper.stat', readFileSync('/proc/self/stat'));
  const child = spawn(process.execPath, ['-e', ${JSON.stringify(descendant)}], {
    stdio: mode === 'inherited' ? 'inherit' : 'ignore',
  });
  child.unref();
  while (!existsSync('descendant.stat')) await delay(5);
  writeFileSync(1, 'wrapper stdout\n');
  writeFileSync(2, 'wrapper stderr\n');
  writeFileSync('ready-at', String(process.hrtime.bigint()));
  if (mode === 'cancel' && callerPid > 1 && process.ppid === callerPid) {
    process.kill(callerPid, 'SIGINT');
  }
  if (mode === 'timeout' || mode === 'cancel') await delay(30_000);
  if (mode === 'inherited') process.exitCode = 7;
`;

async function callHelper(args: string[], options: ProcessTreeRunOptions, cwd?: string, source = caller) {
  const { stdout, stderr } = await execFileAsync(process.execPath, [
    '--input-type=module', '-e', source, '--', JSON.stringify(options), ...args,
  ], { cwd, timeout: 10_000, killSignal: 'SIGKILL' });
  assert.equal(stderr, '');
  return JSON.parse(stdout) as { result: ProcessTreeRunResult; elapsedMs: number; completedAt: string };
}

type ProcessStat = NonNullable<ReturnType<typeof readProcessStat>>;

function fixtureState(original: ProcessStat): string | undefined {
  const current = readProcessStat(`/proc/${original.pid}/stat`);
  if (current?.startTicks === original.startTicks
    && current.pgid === original.pgid && current.session === original.session) return current.state;
  return undefined;
}

function cleanFixtureGroup(root: string): void {
  const leader = readProcessStat(join(root, 'wrapper.stat'));
  if (!leader || leader.pgid !== leader.pid || leader.session !== leader.pid) return;
  const child = readProcessStat(join(root, 'descendant.stat'));
  const hasLiveMember = [leader, child].some((member) =>
    member && member.pgid === leader.pgid && member.session === leader.session && isLive(fixtureState(member)));
  if (!hasLiveMember) return;
  try {
    process.kill(-leader.pgid, 'SIGKILL');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
  }
}

it('lets an independent caller exit without a grace delay for a normal command', async (t) => {
  const { result, elapsedMs } = await callHelper(['-e', 'console.log("done");'], { sigkillGraceMs: 20_000 });
  t.diagnostic(`helper elapsed ${elapsedMs}ms, caller exited successfully`);
  assert.equal(result.status, 0);
  assert.equal(result.signal, null);
  assert.equal(result.timedOut, false);
  assert.equal(result.stdout, 'done\n');
});

it('does not re-raise a signal the caller handled with process.once', { skip: process.platform !== 'linux' }, async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'omx-process-tree-caller-'));
  t.after(() => {
    try {
      cleanFixtureGroup(root);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
  const { result } = await callHelper(
    ['--input-type=module', '-e', wrapper, '--', 'cancel'], { timeoutMs: 5_000, sigkillGraceMs: 500 }, root, onceCaller,
  );
  assert.equal(result.signal, 'SIGINT');
});

const cases = [
  { mode: 'ignored', timeoutMs: 2_000, graceMs: 2_200, status: 0, signal: null },
  { mode: 'inherited', timeoutMs: 5_000, graceMs: 500, status: 7, signal: null },
  { mode: 'timeout', timeoutMs: 2_000, graceMs: 500, status: null, signal: 'SIGTERM' },
  { mode: 'cancel', timeoutMs: 5_000, graceMs: 500, status: null, signal: 'SIGINT' },
] as const;

for (const { mode, timeoutMs, graceMs, status, signal } of cases) {
  it(`cleans up TERM-resistant descendants in an independent caller (${mode})`, { skip: process.platform !== 'linux' }, async (t) => {
    const root = mkdtempSync(join(tmpdir(), 'omx-process-tree-caller-'));
    t.after(() => {
      try {
        cleanFixtureGroup(root);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    });

    const { result, elapsedMs, completedAt } = await callHelper(
      ['--input-type=module', '-e', wrapper, '--', mode], { timeoutMs, sigkillGraceMs: graceMs }, root,
    );

    const leader = readProcessStat(join(root, 'wrapper.stat'));
    const child = readProcessStat(join(root, 'descendant.stat'));
    assert.ok(leader && child, 'both fixture processes reached their readiness marker');
    assert.equal(leader.pgid, leader.pid);
    assert.equal(leader.session, leader.pid);
    assert.equal(child.pgid, leader.pgid);
    assert.equal(child.session, leader.session);
    const atExit = fixtureState(child);
    let afterExit = atExit;
    const deadline = performance.now() + 500;
    while (isLive(afterExit) && performance.now() < deadline) {
      await delay(10);
      afterExit = fixtureState(child);
    }
    t.diagnostic(JSON.stringify({
      elapsedMs, graceMs, pgid: leader.pgid, session: leader.session, pid: child.pid,
      startTicks: child.startTicks, atExit: atExit ?? 'gone', afterExit: afterExit ?? 'gone',
    }));
    assert.ok(!isLive(afterExit), `fixture descendant still live after caller exit (state ${afterExit})`);
    assert.equal(result.status, status);
    assert.equal(result.signal, signal);
    assert.equal(result.timedOut, mode === 'timeout');
    assert.equal(result.stdout, 'wrapper stdout\n');
    assert.equal(result.stderr, 'wrapper stderr\n');
    if (mode === 'cancel') {
      assert.ok(existsSync(join(root, 'term-received')), 'descendant received SIGTERM after cancellation');
    }
    if (mode === 'ignored') {
      const readyAt = BigInt(readFileSync(join(root, 'ready-at'), 'utf8'));
      const elapsedSinceWrapperReady = Number(BigInt(completedAt) - readyAt) / 1e6;
      assert.ok(elapsedSinceWrapperReady >= graceMs - 25, 'helper resolved before cleanup grace elapsed');
    }
  });
}
