import assert from 'node:assert/strict';
import { existsSync, realpathSync } from 'node:fs';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir as osTmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { describe, it } from 'node:test';
import { spawn } from 'node:child_process';
import { isHookPluginFeatureEnabled, dispatchHookEvent } from '../dispatcher.js';
import { buildHookEvent } from '../events.js';

const tmpdir = (): string => realpathSync(osTmpdir());

function processExists(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function waitForProcessExit(pid: number, timeoutMs = 2_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!processExists(pid)) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  assert.fail(`process ${pid} should exit before timeout`);
}

describe('isHookPluginFeatureEnabled', () => {
  it('returns true when OMX_HOOK_PLUGINS=1', () => {
    assert.equal(isHookPluginFeatureEnabled({ OMX_HOOK_PLUGINS: '1' }), true);
  });

  it('returns true when env var is missing', () => {
    assert.equal(isHookPluginFeatureEnabled({}), true);
  });

  it('returns false for "0"', () => {
    assert.equal(isHookPluginFeatureEnabled({ OMX_HOOK_PLUGINS: '0' }), false);
  });
});

describe('dispatchHookEvent', () => {
  it('returns disabled summary when plugins are disabled', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-dispatch-'));
    try {
      const event = buildHookEvent('session-start');
      const result = await dispatchHookEvent(event, {
        cwd,
        env: {},
        enabled: false,
      });

      assert.equal(result.enabled, false);
      assert.equal(result.reason, 'disabled');
      assert.equal(result.event, 'session-start');
      assert.equal(result.plugin_count, 0);
      assert.deepEqual(result.results, []);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('leaves the ledger untouched when discovery finds no plugins and allows a later delivery', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-dispatch-'));
    try {
      const event = buildHookEvent('session-start', { session_id: 'empty-session' });
      const stateRoot = join(cwd, 'state');
      const options = { cwd, stateRoot, env: {} };
      const result = await dispatchHookEvent(event, options);

      assert.equal(result.enabled, true);
      assert.equal(result.reason, 'ok');
      assert.equal(result.plugin_count, 0);
      assert.deepEqual(result.results, []);
      assert.equal(existsSync(stateRoot), false);

      const dir = join(cwd, '.omx', 'hooks');
      const runsPath = join(cwd, 'plugin-runs.txt');
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, 'counter.mjs'), `import { appendFileSync } from 'node:fs';
export function onHookEvent() { appendFileSync(${JSON.stringify(runsPath)}, 'ran\\n'); }
`);
      const replay = await dispatchHookEvent(event, options);
      assert.equal(replay.results[0]?.ok, true);
      assert.equal(await readFile(runsPath, 'utf8'), 'ran\n');
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('reports invalid_export for plugins without onHookEvent', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-dispatch-'));
    try {
      const dir = join(cwd, '.omx', 'hooks');
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, 'bad.mjs'), 'export const x = 1;');

      const event = buildHookEvent('session-start');
      const result = await dispatchHookEvent(event, {
        cwd,
        env: { OMX_HOOK_PLUGINS: '1' },
      });

      assert.equal(result.enabled, true);
      assert.equal(result.plugin_count, 1);
      assert.equal(result.results.length, 1);
      assert.equal(result.results[0].ok, false);
      assert.equal(result.results[0].status, 'invalid_export');
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('dispatches valid plugins successfully', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-dispatch-'));
    try {
      const dir = join(cwd, '.omx', 'hooks');
      await mkdir(dir, { recursive: true });
      await writeFile(
        join(dir, 'good.mjs'),
        'export async function onHookEvent(event, sdk) { await sdk.state.write("ran", true); }',
      );

      const event = buildHookEvent('session-start');
      const result = await dispatchHookEvent(event, {
        cwd,
        env: { ...process.env, OMX_HOOK_PLUGINS: '1' },
      });

      assert.equal(result.enabled, true);
      assert.equal(result.plugin_count, 1);
      assert.equal(result.results.length, 1);
      assert.equal(result.results[0].ok, true);
      assert.equal(result.results[0].plugin, 'good');
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('applies NODE_OPTIONS preloads only to the plugin runner', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-dispatch-preload-'));
    try {
      const dir = join(cwd, '.omx', 'hooks');
      await mkdir(dir, { recursive: true });
      await writeFile(
        join(cwd, 'runner-preload.cjs'),
        "require('node:fs').appendFileSync('preload-pids', process.pid + '\\n');",
      );
      await writeFile(
        join(dir, 'record-pid.mjs'),
        `import { writeFileSync } from 'node:fs';
export function onHookEvent() { writeFileSync('runner.pid', String(process.pid)); }`,
      );

      const result = await dispatchHookEvent(buildHookEvent('pre-tool-use'), {
        cwd,
        enabled: true,
        env: { NODE_OPTIONS: '--require=./runner-preload.cjs' },
      });

      assert.equal(result.results[0]?.status, 'ok');
      assert.equal(
        (await readFile(join(cwd, 'preload-pids'), 'utf8')).trim(),
        await readFile(join(cwd, 'runner.pid'), 'utf8'),
      );
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('forwards explicit stateRoot through the plugin runner to HUD reads', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-dispatch-root-source-'));
    const stateRoot = await mkdtemp(join(tmpdir(), 'omx-dispatch-root-authority-'));
    try {
      const dir = join(cwd, '.omx', 'hooks');
      const sessionDir = join(stateRoot, 'sessions', 'sess-dispatch');
      await mkdir(dir, { recursive: true });
      await mkdir(sessionDir, { recursive: true });
      await writeFile(join(stateRoot, 'session.json'), JSON.stringify({ session_id: 'sess-dispatch', cwd, state_root: stateRoot }));
      await writeFile(join(sessionDir, 'hud-state.json'), JSON.stringify({ turn_count: 7 }));
      await writeFile(
        join(dir, 'root-reader.mjs'),
        `import { writeFile } from 'node:fs/promises';
export async function onHookEvent(event, sdk) {
  const hud = await sdk.omx.hud.read();
  await writeFile(process.env.OMX_TEST_DISPATCH_OUTPUT, JSON.stringify(hud));
}`,
      );
      const outputPath = join(cwd, 'dispatch-output.json');

      const result = await dispatchHookEvent(buildHookEvent('session-start'), {
        cwd,
        stateRoot,
        env: { ...process.env, OMX_HOOK_PLUGINS: '1', OMX_TEST_DISPATCH_OUTPUT: outputPath },
      });

      assert.equal(result.results[0]?.ok, true);
      assert.deepEqual(JSON.parse(await readFile(outputPath, 'utf8')), { turn_count: 7 });
    } finally {
      await rm(cwd, { recursive: true, force: true });
      await rm(stateRoot, { recursive: true, force: true });
    }
  });

  it('resolves plugin authority from options.env instead of ambient process.env', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-dispatch-env-source-'));
    const stateRoot = await mkdtemp(join(tmpdir(), 'omx-dispatch-env-authority-'));
    const ambientRoot = await mkdtemp(join(tmpdir(), 'omx-dispatch-env-ambient-'));
    const previousTeamRoot = process.env.OMX_TEAM_STATE_ROOT;
    const previousAllowlist = process.env.OMX_MCP_WORKDIR_ROOTS;
    try {
      process.env.OMX_TEAM_STATE_ROOT = ambientRoot;
      process.env.OMX_MCP_WORKDIR_ROOTS = ambientRoot;
      const dir = join(cwd, '.omx', 'hooks');
      const sessionDir = join(stateRoot, 'sessions', 'sess-env');
      await mkdir(dir, { recursive: true });
      await mkdir(sessionDir, { recursive: true });
      await writeFile(join(stateRoot, 'session.json'), JSON.stringify({ session_id: 'sess-env', cwd, state_root: stateRoot }));
      await writeFile(join(sessionDir, 'hud-state.json'), JSON.stringify({ turn_count: 8 }));
      await writeFile(
        join(dir, 'env-root-reader.mjs'),
        `import { writeFile } from 'node:fs/promises';
export async function onHookEvent(event, sdk) {
  await writeFile(process.env.OMX_TEST_DISPATCH_OUTPUT, JSON.stringify(await sdk.omx.hud.read()));
}`,
      );
      const outputPath = join(cwd, 'dispatch-output.json');
      const result = await dispatchHookEvent(buildHookEvent('session-start', { session_id: 'sess-env' }), {
        cwd,
        env: {
          ...process.env,
          OMX_TEAM_STATE_ROOT: stateRoot,
          OMX_MCP_WORKDIR_ROOTS: [cwd, stateRoot].join(delimiter),
          OMX_HOOK_PLUGINS: '1',
          OMX_TEST_DISPATCH_OUTPUT: outputPath,
        },
      });

      assert.equal(result.results[0]?.ok, true);
      assert.deepEqual(JSON.parse(await readFile(outputPath, 'utf8')), { turn_count: 8 });
    } finally {
      if (previousTeamRoot === undefined) delete process.env.OMX_TEAM_STATE_ROOT;
      else process.env.OMX_TEAM_STATE_ROOT = previousTeamRoot;
      if (previousAllowlist === undefined) delete process.env.OMX_MCP_WORKDIR_ROOTS;
      else process.env.OMX_MCP_WORKDIR_ROOTS = previousAllowlist;
      await rm(cwd, { recursive: true, force: true });
      await rm(stateRoot, { recursive: true, force: true });
      await rm(ambientRoot, { recursive: true, force: true });
    }
  });

  it('returns null HUD state through the runner when the default state root is absent', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-dispatch-missing-root-'));
    try {
      const dir = join(cwd, '.omx', 'hooks');
      await mkdir(dir, { recursive: true });
      await writeFile(
        join(dir, 'missing-root-reader.mjs'),
        `import { writeFile } from 'node:fs/promises';
export async function onHookEvent(event, sdk) {
  const hud = await sdk.omx.hud.read();
  await writeFile(process.env.OMX_TEST_DISPATCH_OUTPUT, JSON.stringify(hud));
}`,
      );
      const outputPath = join(cwd, 'dispatch-output.json');

      const result = await dispatchHookEvent(buildHookEvent('session-start'), {
        cwd,
        env: { ...process.env, OMX_HOOK_PLUGINS: '1', OMX_TEST_DISPATCH_OUTPUT: outputPath },
      });

      assert.equal(result.results[0]?.ok, true);
      assert.equal(JSON.parse(await readFile(outputPath, 'utf8')), null);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('does not execute plugin top-level code in the parent process', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-dispatch-'));
    try {
      const dir = join(cwd, '.omx', 'hooks');
      await mkdir(dir, { recursive: true });
      await writeFile(
        join(dir, 'top-level-side-effect.mjs'),
        `import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
appendFileSync(join(process.cwd(), '.omx', 'top-level-pids.log'), String(process.pid) + '\\n');
export async function onHookEvent() {}
`,
      );

      const event = buildHookEvent('session-start');
      const result = await dispatchHookEvent(event, {
        cwd,
        env: { ...process.env, OMX_HOOK_PLUGINS: '1' },
      });

      assert.equal(result.enabled, true);
      assert.equal(result.results.length, 1);
      assert.equal(result.results[0].ok, true);

      const pids = (await readFile(join(cwd, '.omx', 'top-level-pids.log'), 'utf-8'))
        .trim()
        .split('\n')
        .filter(Boolean);
      assert.equal(pids.length, 1);
      assert.notEqual(pids[0], String(process.pid));
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('respects explicit enabled=true option', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-dispatch-'));
    try {
      const event = buildHookEvent('session-start');
      const result = await dispatchHookEvent(event, {
        cwd,
        env: {},
        enabled: true,
      });

      assert.equal(result.enabled, true);
      assert.equal(result.plugin_count, 0);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('includes source from event in summary', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-dispatch-'));
    try {
      const event = buildHookEvent('needs-input');
      const result = await dispatchHookEvent(event, {
        cwd,
      });

      assert.equal(result.source, 'derived');
      assert.equal(result.event, 'needs-input');
      assert.equal(result.enabled, true);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('disables side effects for team workers by default', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-dispatch-'));
    try {
      const dir = join(cwd, '.omx', 'hooks');
      await mkdir(dir, { recursive: true });
      await writeFile(
        join(dir, 'se-test.mjs'),
        `export async function onHookEvent(event, sdk) {
          const result = await sdk.tmux.sendKeys({ text: 'hello' });
          await sdk.state.write('send_result', result.reason);
        }`,
      );

      const event = buildHookEvent('session-start');
      const result = await dispatchHookEvent(event, {
        cwd,
        env: { ...process.env, OMX_HOOK_PLUGINS: '1', OMX_TEAM_WORKER: 'worker-1' },
      });

      assert.equal(result.enabled, true);
      assert.equal(result.results.length, 1);
      assert.equal(result.results[0].ok, true);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('returns timeout promptly when plugin ignores SIGTERM', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-dispatch-'));
    try {
      const dir = join(cwd, '.omx', 'hooks');
      await mkdir(dir, { recursive: true });
      const pidFile = join(cwd, 'plugin-runner.pid');
      await writeFile(
        join(dir, 'ignore-sigterm.mjs'),
        `import { writeFileSync } from 'node:fs';
        export async function onHookEvent() {
          process.on('SIGTERM', () => {});
          writeFileSync(process.env.OMX_TEST_PLUGIN_PID_FILE, String(process.pid));
          setInterval(() => {}, 60_000);
          await new Promise(() => {});
        }`,
      );

      const event = buildHookEvent('session-start');
      const timeoutMs = 1_000;
      const startedAt = Date.now();
      const result = await dispatchHookEvent(event, {
        cwd,
        timeoutMs,
        env: { ...process.env, OMX_HOOK_PLUGINS: '1', OMX_TEST_PLUGIN_PID_FILE: pidFile },
      });
      const elapsedMs = Date.now() - startedAt;
      const pid = Number(await readFile(pidFile, 'utf8'));

      assert.equal(result.enabled, true);
      assert.equal(result.plugin_count, 1);
      assert.equal(result.results.length, 1);
      assert.equal(result.results[0].ok, false);
      assert.equal(result.results[0].status, 'timeout');
      assert.ok(elapsedMs < timeoutMs + 1_000, `dispatch should timeout promptly (elapsed=${elapsedMs}ms)`);
      if (process.platform === 'win32') {
        await waitForProcessExit(pid);
      } else {
        assert.equal(processExists(pid), false, 'the runner should be reaped before dispatch returns');
      }
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('dispatches concurrent native keyword events with the same fingerprint just once', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-dispatch-dedupe-'));
    const stateRoot = await mkdtemp(join(tmpdir(), 'omx-dispatch-dedupe-root-'));
    try {
      const dir = join(cwd, '.omx', 'hooks');
      await mkdir(dir, { recursive: true });
      const runsPath = join(cwd, 'plugin-runs.txt');
      await writeFile(join(dir, 'counter.mjs'), `import { appendFileSync } from 'node:fs';
export function onHookEvent() { appendFileSync(${JSON.stringify(runsPath)}, 'ran\\n'); }
`);

      const event = buildHookEvent('keyword-detector', {
        source: 'native',
        session_id: 'sess-1',
        thread_id: 'thread-1',
        turn_id: 'turn-1',
        context: { phase: 'prompt-submitted', marker: 'same-turn' },
      });

      const options = { cwd, stateRoot, env: {} };
      const concurrent = await Promise.all([
        dispatchHookEvent(event, options),
        dispatchHookEvent(event, options),
      ]);
      const replay = await dispatchHookEvent(event, options);

      assert.equal(await readFile(runsPath, 'utf8'), 'ran\n');
      assert.deepEqual(concurrent.map(({ reason }) => reason).sort(), ['deduped', 'ok']);
      assert.equal(concurrent.flatMap(({ results }) => results).filter(({ ok }) => ok).length, 1);
      assert.equal(replay.reason, 'deduped');
      assert.deepEqual(replay.results, []);
      assert.equal(existsSync(join(stateRoot, 'sessions', 'sess-1', 'lifecycle-notif-state.json')), true);
      assert.equal(existsSync(join(cwd, '.omx', 'state', 'sessions', 'sess-1', 'lifecycle-notif-state.json')), false);
    } finally {
      await rm(cwd, { recursive: true, force: true });
      await rm(stateRoot, { recursive: true, force: true });
    }
  });

  it('dispatches same-name native events for different sessions, turns, and contexts concurrently', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-dispatch-distinct-native-'));
    try {
      const dir = join(cwd, '.omx', 'hooks');
      const runsPath = join(cwd, 'plugin-runs.jsonl');
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, 'counter.mjs'), `import { appendFileSync } from 'node:fs';
export function onHookEvent(event) {
  const record = [event.session_id, event.turn_id, event.context.marker];
  appendFileSync(${JSON.stringify(runsPath)}, JSON.stringify(record) + '\\n');
}
`);
      // Dotted session IDs share the same fallback receipt file.
      const event = buildHookEvent('keyword-detector', {
        session_id: 'sess.one',
        thread_id: 'thread-1',
        turn_id: 'turn-1',
        context: { marker: 'first' },
      });
      const variants = [
        event,
        { ...event, session_id: 'sess.two' },
        { ...event, turn_id: 'turn-2' },
        { ...event, context: { marker: 'second' } },
      ];
      const options = { cwd, stateRoot: join(cwd, 'state'), env: {} };
      const results = await Promise.all(variants.map((variant) => dispatchHookEvent(variant, options)));
      assert.deepEqual(results.map(({ results }) => results[0]?.ok), [true, true, true, true]);
      const replay = await dispatchHookEvent(event, options);
      assert.equal(replay.reason, 'deduped');
      assert.deepEqual((await readFile(runsPath, 'utf8')).trim().split('\n').sort(), [
        '["sess.one","turn-1","first"]',
        '["sess.one","turn-1","second"]',
        '["sess.one","turn-2","first"]',
        '["sess.two","turn-1","first"]',
      ]);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('skips native plugin execution when a healthy ledger stays locked past the claim timeout', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-dispatch-contended-claim-'));
    try {
      const dir = join(cwd, '.omx', 'hooks');
      const runsPath = join(cwd, 'plugin-runs.txt');
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, 'counter.mjs'), `import { appendFileSync } from 'node:fs';
export function onHookEvent() { appendFileSync(${JSON.stringify(runsPath)}, 'ran\\n'); }
`);
      const event = buildHookEvent('keyword-detector', {
        session_id: 'contended-session',
        turn_id: 'turn-1',
      });
      const stateRoot = join(cwd, 'state');
      const options = { cwd, stateRoot, env: {} };
      assert.equal((await dispatchHookEvent(event, options)).results[0]?.ok, true);

      const receiptPath = join(stateRoot, 'sessions', 'contended-session', 'lifecycle-notif-state.json');
      // The sync lock cannot span an await, so hold it from a child process.
      const trackerUrl = new URL('../../../subagents/tracker.js', import.meta.url).href;
      const holder = spawn(process.execPath, ['--input-type=module', '-e', `
        import { withCrossProcessFileLockSync } from ${JSON.stringify(trackerUrl)};
        withCrossProcessFileLockSync(${JSON.stringify(receiptPath)}, () => {
          process.stdout.write('locked\\n');
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 6000);
        });
      `], { stdio: ['ignore', 'pipe', 'inherit'] });
      await new Promise<void>((resolve, reject) => {
        holder.once('error', reject);
        holder.once('exit', (code, signal) => reject(new Error(`lock holder exited before ready: ${code ?? signal}`)));
        holder.stdout.once('data', () => resolve());
      });
      let replay;
      try {
        replay = await dispatchHookEvent(event, options);
      } finally {
        const exited = new Promise((resolve) => holder.once('exit', resolve));
        holder.kill();
        await exited;
      }
      assert.equal(replay.reason, 'dedupe_unavailable');
      assert.deepEqual(replay.results, []);
      assert.equal(await readFile(runsPath, 'utf8'), 'ran\n');

      const nextTurn = await dispatchHookEvent({ ...event, turn_id: 'turn-2' }, options);
      assert.equal(nextTurn.results[0]?.ok, true);
      assert.equal(await readFile(runsPath, 'utf8'), 'ran\nran\n');
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  for (const eventName of ['keyword-detector', 'subagent-stop']) {
    it(`retries ${eventName} after all plugins fail and dedupes after success`, async () => {
      const cwd = await mkdtemp(join(tmpdir(), 'omx-dispatch-claim-failure-'));
      try {
        const dir = join(cwd, '.omx', 'hooks');
        const runsPath = join(cwd, 'plugin-runs.txt');
        await mkdir(dir, { recursive: true });
        await writeFile(join(dir, 'counter.mjs'), `import { appendFileSync, existsSync } from 'node:fs';
export function onHookEvent() {
  const runsPath = ${JSON.stringify(runsPath)};
  const firstAttempt = !existsSync(runsPath);
  appendFileSync(runsPath, 'ran\\n');
  if (firstAttempt) throw new Error('dispatch failed');
}
`);
        const event = buildHookEvent(eventName, {
          session_id: 'sess-claim-failure',
          thread_id: 'thread-1',
          turn_id: 'turn-1',
        });
        const options = { cwd, stateRoot: join(cwd, 'state'), env: {} };
        const first = await dispatchHookEvent(event, options);
        assert.equal(first.results[0]?.ok, false);
        assert.equal(await readFile(runsPath, 'utf8'), 'ran\n');

        const retry = await dispatchHookEvent(event, options);
        assert.equal(retry.results[0]?.ok, true);
        assert.equal((await dispatchHookEvent(event, options)).reason, 'deduped');
        assert.equal(await readFile(runsPath, 'utf8'), 'ran\nran\n');
      } finally {
        await rm(cwd, { recursive: true, force: true });
      }
    });
  }

  it('dedupes child completions across child and parent session aliases', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-dispatch-child-alias-dedupe-'));
    const stateRoot = await mkdtemp(join(tmpdir(), 'omx-dispatch-child-alias-root-'));
    const runsPath = join(cwd, 'plugin-runs.txt');
    try {
      const dir = join(cwd, '.omx', 'hooks');
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, 'successful.mjs'), `import { appendFileSync } from 'node:fs';
export async function onHookEvent() { appendFileSync(process.env.OMX_TEST_PLUGIN_RUNS, 'ran\\n'); }
`);
      const options = {
        cwd,
        stateRoot,
        env: { ...process.env, OMX_HOOK_PLUGINS: '1', OMX_TEST_PLUGIN_RUNS: runsPath },
      };
      const legacyChildStop = buildHookEvent('stop', {
        source: 'native',
        session_id: 'child-1',
        thread_id: 'child-1',
        turn_id: 'turn-1',
        context: { is_subagent_stop: true },
      });
      const nativeSubagentStop = buildHookEvent('subagent-stop', {
        source: 'native',
        session_id: 'parent-session',
        thread_id: 'child-1',
        turn_id: 'turn-1',
        context: {},
      });

      const concurrent = await Promise.all([
        dispatchHookEvent(legacyChildStop, options),
        dispatchHookEvent(nativeSubagentStop, options),
      ]);

      assert.deepEqual(concurrent.map(({ reason }) => reason).sort(), ['deduped', 'ok']);
      assert.equal(concurrent.flatMap(({ results }) => results).filter(({ ok }) => ok).length, 1);
      assert.equal((await readFile(runsPath, 'utf8')).trim().split('\n').length, 1);
    } finally {
      await rm(cwd, { recursive: true, force: true });
      await rm(stateRoot, { recursive: true, force: true });
    }
  });

  it('keeps a successful child completion deduped when dispatch logging fails', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-dispatch-claim-log-failure-'));
    const stateRoot = await mkdtemp(join(tmpdir(), 'omx-dispatch-claim-log-failure-root-'));
    const runsPath = join(cwd, 'plugin-runs.txt');
    try {
      const dir = join(cwd, '.omx', 'hooks');
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, 'successful.mjs'), `import { appendFileSync } from 'node:fs';
export async function onHookEvent() { appendFileSync(process.env.OMX_TEST_PLUGIN_RUNS, 'ran\\n'); }
`);
      await writeFile(join(cwd, '.omx', 'logs'), 'not a directory');
      const event = buildHookEvent('subagent-stop', {
        source: 'native',
        session_id: 'sess-claim-log-failure',
        thread_id: 'child-1',
        turn_id: 'turn-1',
        context: {},
      });
      const options = {
        cwd,
        stateRoot,
        env: { ...process.env, OMX_HOOK_PLUGINS: '1', OMX_TEST_PLUGIN_RUNS: runsPath },
      };

      await assert.rejects(dispatchHookEvent(event, options), /EEXIST|ENOTDIR/);
      assert.equal((await readFile(runsPath, 'utf8')).trim().split('\n').length, 1);
      await assert.rejects(dispatchHookEvent(event, options), /EEXIST|ENOTDIR/);
      assert.equal((await readFile(runsPath, 'utf8')).trim().split('\n').length, 1);
    } finally {
      await rm(cwd, { recursive: true, force: true });
      await rm(stateRoot, { recursive: true, force: true });
    }
  });

  it('blocks child plugin side effects when the persisted receipt bucket is invalid', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-dispatch-invalid-hook-state-'));
    const stateRoot = await mkdtemp(join(tmpdir(), 'omx-dispatch-invalid-hook-state-root-'));
    const sessionId = 'sess-invalid-hook-state';
    const childId = 'child-1';
    const receiptPath = join(stateRoot, 'sessions', childId, 'lifecycle-notif-state.json');
    const receiptContents = JSON.stringify({ hookEvents: [] });
    const runsPath = join(cwd, 'plugin-runs.txt');
    try {
      const dir = join(cwd, '.omx', 'hooks');
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, 'should-not-run.mjs'), `import { writeFileSync } from 'node:fs';
export async function onHookEvent() { writeFileSync(${JSON.stringify(runsPath)}, 'ran'); }
`);
      await mkdir(join(stateRoot, 'sessions', childId), { recursive: true });
      await writeFile(receiptPath, receiptContents);
      const result = await dispatchHookEvent(buildHookEvent('subagent-stop', {
        source: 'native',
        session_id: sessionId,
        thread_id: childId,
        turn_id: 'turn-1',
        context: {},
      }), {
        cwd,
        stateRoot,
        env: { ...process.env, OMX_HOOK_PLUGINS: '1' },
      });

      assert.equal(result.reason, 'dedupe_unavailable');
      assert.deepEqual(result.results, []);
      assert.equal(existsSync(runsPath), false);
      assert.equal(await readFile(receiptPath, 'utf8'), receiptContents);
    } finally {
      await rm(cwd, { recursive: true, force: true });
      await rm(stateRoot, { recursive: true, force: true });
    }
  });
});
