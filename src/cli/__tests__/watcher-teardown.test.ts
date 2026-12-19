import assert from 'node:assert/strict';
import childProcess, { type ChildProcess, type SpawnOptions } from 'node:child_process';
import { once } from 'node:events';
import { writeFileSync } from 'node:fs';
import fsPromises from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { mkdir, mkdtemp, readFile, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, delimiter, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { postLaunch, preLaunch, resolveNotifyFallbackWatcherScript, resolveNotifyHookScript } from '../index.js';
import {
  closeLaunchSessionBindingOnce,
  establishLaunchSessionBinding,
  finalizeBoundOnce,
  readSessionState,
  readSessionStateFromContext,
} from '../../hooks/session.js';
import { readProcessStartIdentity } from '../../state/process-identity.js';

const watchers = [
  { script: 'notify-fallback-watcher.js', pidFile: 'notify-fallback.pid', stateFile: 'notify-fallback-state.json' },
  { script: 'hook-derived-watcher.js', pidFile: 'hook-derived-watcher.pid', stateFile: 'hook-derived-watcher-state.json' },
] as const;

const unixOnly = { skip: process.platform === 'win32' };
const linuxOnly = { skip: process.platform !== 'linux' };

interface RunningWatcher {
  script: string;
  child: ChildProcess;
  pid: number;
  path: string;
  bytes: string;
}

async function watcherFixture(t: TestContext) {
  const cwd = await mkdtemp(join(tmpdir(), 'omx-watcher-teardown-'));
  const bin = join(cwd, 'bin');
  const codexHome = join(cwd, 'codex');
  const latest = new Map<string, ChildProcess>();
  const children: ChildProcess[] = [];
  const signaled: number[] = [];
  const beforeSignal = new Map<number, () => void>();
  const originalEnv = process.env;
  const kill = process.kill.bind(process);
  t.after(async () => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
    process.env = originalEnv;
    await Promise.all(children.map(async (child) => {
      if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
      child.ref();
      const exited = once(child, 'exit');
      child.kill('SIGKILL');
      await exited;
    }));
    await rm(cwd, { recursive: true, force: true });
  });
  await mkdir(bin);
  await mkdir(join(codexHome, 'sessions'), { recursive: true });
  await writeFile(join(bin, 'tmux'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  // The real launch/exit cleanup must not see processes outside this fixture.
  await writeFile(join(bin, 'ps'), `#!/bin/sh
if [ "$1" = -p ] || [ "$1 $2 $3" = "-o lstart= -p" ]; then
  exec /bin/ps "$@"
fi
`, { mode: 0o755 });
  process.env = {
    PATH: bin + delimiter + originalEnv.PATH,
    HOME: cwd,
    CODEX_HOME: codexHome,
    OMX_NOTIFY_FALLBACK: '1',
    OMX_HOOK_DERIVED_SIGNALS: '1',
  };

  const spawn = childProcess.spawn;
  t.mock.method(childProcess, 'spawn', (command: string, args: string[], options: SpawnOptions) => {
    const child = spawn(command, args, options);
    const script = basename(args?.[0] ?? '');
    if (watchers.some((watcher) => watcher.script === script) && !args.includes('--once')) {
      latest.set(script, child);
      children.push(child);
    }
    return child;
  });
  syncBuiltinESMExports();
  const ownsPid = (pid: number) => children.some((child) => child.pid === pid);
  const recordSignal = (pid: number, signal: NodeJS.Signals | number) => {
    assert.ok(ownsPid(pid), 'signal must target a test child');
    assert.equal(signal, 'SIGTERM');
    signaled.push(pid);
    beforeSignal.get(pid)?.();
  };
  t.mock.method(process, 'kill', (pid: number, signal: NodeJS.Signals | number = 'SIGTERM') => {
    if (signal !== 0) recordSignal(pid, signal);
    return kill(pid, signal);
  });
  const childKill = childProcess.ChildProcess.prototype.kill;
  t.mock.method(childProcess.ChildProcess.prototype, 'kill', function (this: ChildProcess, signal: NodeJS.Signals | number = 'SIGTERM') {
    assert.ok(this.pid);
    recordSignal(this.pid, signal);
    return childKill.call(this, signal);
  });
  async function launch(sessionId: string) {
    latest.clear();
    const { binding } = await preLaunch(cwd, sessionId);
    t.after(() => closeLaunchSessionBindingOnce(binding));
    const running = await Promise.all(watchers.map(async ({ script, stateFile, pidFile }) => {
      const child = latest.get(script);
      assert.ok(child?.pid, script);
      const stateRoot = binding.canonicalRealpath;
      await waitForWatcher(join(stateRoot, stateFile), child);
      const path = join(stateRoot, pidFile);
      const bytes = await readFile(path, 'utf-8');
      assert.equal(JSON.parse(bytes).pid, child.pid);
      return { script, child, pid: child.pid, path, bytes };
    }));
    return { binding, running };
  }

  return { cwd, launch, signaled, beforeSignal, ownsPid };
}

async function waitForWatcher(path: string, child: ChildProcess): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    assert.equal(child.exitCode, null);
    assert.equal(child.signalCode, null);
    const state = await readFile(path, 'utf-8')
      .then((bytes) => JSON.parse(bytes) as { pid: number })
      .catch(() => null);
    if (state?.pid === child.pid) return;
    await delay(20);
  }
  assert.fail(`watcher did not write ${path}`);
}

async function assertRunning(watchers: RunningWatcher[]) {
  for (const { child, pid, path, bytes } of watchers) {
    assert.equal(child.exitCode, null);
    assert.equal(child.signalCode, null);
    assert.equal(process.kill(pid, 0), true);
    assert.equal(await readFile(path, 'utf-8'), bytes);
  }
}

async function assertStopped(watchers: RunningWatcher[]) {
  for (const { child } of watchers) {
    child.ref();
    const deadline = Date.now() + 5_000;
    while (child.exitCode === null && child.signalCode === null && Date.now() < deadline) {
      await delay(20);
    }
    assert.equal(child.exitCode, 0, 'watcher should finish its SIGTERM shutdown');
    assert.equal(child.signalCode, null);
  }
}

test('postLaunch leaves both watchers from the successor launch running', unixOnly, async (t) => {
  const { cwd, launch, signaled } = await watcherFixture(t);
  const first = await establishLaunchSessionBinding(cwd, 'launch-a');
  assert.equal(first.kind, 'committed-released');
  let successor: RunningWatcher[] = [];
  await postLaunch(cwd, 'launch-a', first.binding, undefined, false, undefined, async () => {
    assert.equal(await readSessionState(cwd), null);
    successor = (await launch('launch-b')).running;
  });
  assert.equal((await readSessionState(cwd))?.session_id, 'launch-b');
  const outcome = await Promise.all(successor.map(async ({ script, pid, path, bytes }) => {
    const record = await readFile(path, 'utf-8').catch(() => null);
    return {
      script,
      sigterm: signaled.includes(pid),
      pidRecordPreserved: record === bytes,
    };
  }));
  t.diagnostic(JSON.stringify({ currentSession: 'launch-b', watchers: outcome }));
  assert.deepEqual(outcome, watchers.map(({ script }) => ({ script, sigterm: false, pidRecordPreserved: true })));
  await assertRunning(successor);
});

test('postLaunch stops its own watchers after a successor publishes replacement records', unixOnly, async (t) => {
  const { cwd, launch, signaled } = await watcherFixture(t);
  const first = await launch('launch-a');
  let successor: RunningWatcher[] = [];
  await postLaunch(cwd, 'launch-a', first.binding, undefined, false, undefined, async () => {
    // Leave A's processes running so this checks A's teardown independently of startup reaping.
    await Promise.all(first.running.map(({ path }) => unlink(path)));
    successor = (await launch('launch-b')).running;
    assert.deepEqual(signaled, []);
  });
  assert.deepEqual(signaled, first.running.map(({ pid }) => pid));
  await assertStopped(first.running);
  await assertRunning(successor);
});

test('a fresh PID record from a superseded launch does not suppress the new watcher', unixOnly, async (t) => {
  const { cwd, launch, signaled } = await watcherFixture(t);
  const first = await launch('launch-a');
  process.env.OMX_NOTIFY_FALLBACK_REAP_GRACE_MS = '60000';
  let successor: RunningWatcher[] = [];
  await postLaunch(cwd, 'launch-a', first.binding, undefined, false, undefined, async () => {
    successor = (await launch('launch-b')).running;
    assert.deepEqual(signaled, first.running.map(({ pid }) => pid));
  });
  await assertStopped(first.running);
  await assertRunning(successor);
});

test('independent live bindings in the same cwd keep their own watcher records', unixOnly, async (t) => {
  const { cwd, launch, signaled } = await watcherFixture(t);
  process.env.OMX_TEAM_STATE_ROOT = join(cwd, 'state-a');
  const first = await launch('launch-a');
  process.env.OMX_TEAM_STATE_ROOT = join(cwd, 'state-b');
  const second = await launch('launch-b');

  assert.deepEqual(signaled, []);
  assert.equal((await readSessionStateFromContext(first.binding.context))?.session_id, 'launch-a');
  assert.equal((await readSessionStateFromContext(second.binding.context))?.session_id, 'launch-b');
  await assertRunning(first.running);
  await assertRunning(second.running);
});

test('teardown preserves a PID record replaced while signaling the original process', unixOnly, async (t) => {
  const { cwd, launch, beforeSignal } = await watcherFixture(t);
  const first = await launch('launch-a');
  const replacements = first.running.map(({ pid, path, bytes }) => {
    const replacement = JSON.stringify({ ...JSON.parse(bytes), launch_lineage_token: 'replacement-launch' });
    beforeSignal.set(pid, () => writeFileSync(path, replacement));
    return { path, replacement };
  });
  await postLaunch(cwd, 'launch-a', first.binding);
  await assertStopped(first.running);
  for (const { path, replacement } of replacements) {
    assert.equal(await readFile(path, 'utf-8'), replacement);
  }
});

test('teardown skips signaling when the captured PID reports a different birth identity', linuxOnly, async (t) => {
  const { cwd, launch, signaled } = await watcherFixture(t);
  const first = await launch('launch-a');
  const read = fsPromises.readFile;
  await postLaunch(cwd, 'launch-a', first.binding, undefined, false, undefined, () => {
    t.mock.method(fsPromises, 'readFile', (path: unknown, ...args: unknown[]) => (
      path === '/proc/sys/kernel/random/boot_id'
        ? Promise.resolve('simulated-other-boot')
        : Reflect.apply(read, fsPromises, [path, ...args])
    ));
    syncBuiltinESMExports();
  });
  assert.deepEqual(signaled, []);
  for (const { pid, path } of first.running) {
    assert.equal(process.kill(pid, 0), true);
    await assert.rejects(readFile(path, 'utf-8'), { code: 'ENOENT' });
  }
});

test('teardown can stop its own child if birth evidence was unavailable at launch', linuxOnly, async (t) => {
  const { cwd, launch, signaled, ownsPid } = await watcherFixture(t);
  const read = fsPromises.readFile;
  t.mock.method(fsPromises, 'readFile', (path: unknown, ...args: unknown[]) => {
    const procStat = typeof path === 'string' ? /^\/proc\/(\d+)\/stat$/.exec(path) : null;
    if (procStat && ownsPid(Number(procStat[1]))) {
      return Promise.reject(Object.assign(new Error('fixture: proc stat unavailable'), { code: 'EACCES' }));
    }
    return Reflect.apply(read, fsPromises, [path, ...args]);
  });
  syncBuiltinESMExports();

  const { binding, running } = await launch('launch-a');
  for (const { bytes } of running) assert.equal(JSON.parse(bytes).process_start_identity, null);
  await postLaunch(cwd, 'launch-a', binding);
  await assertStopped(running);
  assert.deepEqual(signaled, running.map(({ pid }) => pid));
  for (const { path } of running) {
    await assert.rejects(readFile(path, 'utf-8'), { code: 'ENOENT' });
  }
});

for (const kind of ['legacy records', 'reused PIDs'] as const) {
  test(`startup and teardown do not signal processes referenced by ${kind}`, unixOnly, async (t) => {
    const { cwd, launch, signaled } = await watcherFixture(t);
    const first = await launch('launch-a');
    assert.equal((await finalizeBoundOnce(first.binding, 'test-handoff')).finalized, true);
    const previous = await Promise.all(first.running.map(async (watcher, index) => {
      const { pid, path, bytes } = watcher;
      const started_at = '2000-01-01T00:00:00.000Z';
      // Reuse the numeric PID of a live fixture child, with birth evidence for a previous process.
      const record = kind === 'reused PIDs'
        ? JSON.stringify({ ...JSON.parse(bytes), started_at, process_start_identity: 'previous-process-birth' })
        : index === 0 ? String(pid) : JSON.stringify({ pid, started_at });
      await writeFile(path, record);
      return { ...watcher, bytes: record };
    }));

    const unstarted = await establishLaunchSessionBinding(cwd, 'no-watchers');
    assert.equal(unstarted.kind, 'committed-released');
    await postLaunch(cwd, 'no-watchers', unstarted.binding);
    await assertRunning(previous);

    const successor = await launch('launch-b');
    assert.deepEqual(signaled, []);
    await assertRunning(successor.running);
    for (const { pid } of previous) assert.equal(process.kill(pid, 0), true);
  });
}

test('teardown of the current launch stops its watchers and removes its PID records', unixOnly, async (t) => {
  const { cwd, launch, signaled } = await watcherFixture(t);
  const { binding, running } = await launch('launch-a');
  for (const { pid, bytes } of running) {
    const record = JSON.parse(bytes);
    const processIdentity = await readProcessStartIdentity(pid);
    assert.ok(processIdentity);
    assert.equal(record.process_start_identity, processIdentity);
    assert.equal(record.session_id, binding.canonicalSessionId);
    assert.equal(record.launch_lineage_token, binding.launchLineageToken);
  }
  await postLaunch(cwd, 'launch-a', binding);
  await assertStopped(running);
  assert.deepEqual(signaled, running.map(({ pid }) => pid));
  for (const { path } of running) {
    await assert.rejects(readFile(path, 'utf-8'), { code: 'ENOENT' });
  }
});

test('a standalone notify watcher can reclaim a stale bound record while retaining a live owner', unixOnly, async (t) => {
  const { cwd, launch } = await watcherFixture(t);
  const { running } = await launch('launch-a');
  const [fallback] = running;
  const startStandalone = () => childProcess.spawn(process.execPath, [
    resolveNotifyFallbackWatcherScript(), '--cwd', cwd, '--notify-script', resolveNotifyHookScript(),
  ], { cwd, stdio: 'ignore' });

  const competing = startStandalone();
  assert.deepEqual(await once(competing, 'exit'), [0, null]);
  await assertRunning(running);

  await writeFile(fallback.path, JSON.stringify({
    ...JSON.parse(fallback.bytes),
    process_start_identity: 'previous-process-birth',
  }));
  const replacement = startStandalone();
  await waitForWatcher(join(cwd, '.omx', 'state', watchers[0].stateFile), replacement);
  assert.equal(JSON.parse(await readFile(fallback.path, 'utf-8')).pid, replacement.pid);
  assert.equal(process.kill(fallback.pid, 0), true);
});
