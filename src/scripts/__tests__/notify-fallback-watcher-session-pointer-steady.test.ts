import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';
import { defaultProcessInspectionProvider } from '../../hooks/session.js';

const watcherScript = new URL('../../../dist/scripts/notify-fallback-watcher.js', import.meta.url).pathname;
const notifyHook = new URL('../../../dist/scripts/notify-hook.js', import.meta.url).pathname;

function buildCleanNotifyEnv(overrides: Record<string, string> = {}): NodeJS.ProcessEnv {
  return {
    ...process.env,
    OMX_TEAM_WORKER: '',
    OMX_TEAM_INTERNAL_WORKER: '',
    OMX_TEAM_STATE_ROOT: '',
    OMX_TEAM_LEADER_CWD: '',
    OMX_MODEL_INSTRUCTIONS_FILE: '',
    OMX_ROOT: '',
    OMX_STATE_ROOT: '',
    OMX_SOURCE_CWD: '',
    OMX_STARTUP_CWD: '',
    OMX_SESSION_ID: '',
    CODEX_SESSION_ID: '',
    TMUX: '',
    TMUX_PANE: '',
    ...overrides,
  };
}

async function writeJson(path: string, value: unknown): Promise<void> {
  await mkdir(join(path, '..'), { recursive: true });
  await writeFile(path, JSON.stringify(value, null, 2));
}

async function writeReadTracePreload(preloadPath: string): Promise<void> {
  await writeFile(preloadPath, [
    "import { appendFileSync } from 'node:fs';",
    "import fsp from 'node:fs/promises';",
    "import { syncBuiltinESMExports } from 'node:module';",
    "const logPath = process.env.OMX_TEST_READ_LOG || '';",
    "const original = fsp.readFile;",
    "fsp.readFile = function patchedReadFile(path, ...args) {",
    '  if (logPath) appendFileSync(logPath, `${String(path)}\n`);',
    '  return original.call(this, path, ...args);',
    '};',
    'syncBuiltinESMExports();',
    '',
  ].join('\n'));
}

function liveTestSessionState(cwd: string, sessionId: string): Record<string, unknown> {
  const observation = defaultProcessInspectionProvider.observeProcess(process.pid, process.platform);
  assert.equal(observation.kind, 'identity', `expected process identity for pid ${process.pid}`);
  return {
    session_id: sessionId,
    cwd,
    pid: process.pid,
    platform: process.platform,
    identity_schema_version: 2,
    process_identity: observation.identity,
  };
}

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(predicate: () => Promise<boolean>, timeoutMs = 4000, stepMs = 25): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await sleep(stepMs);
  }
  throw new Error(`waitFor timed out after ${timeoutMs}ms`);
}

function isPidAlive(pid: number | undefined): boolean {
  if (!pid || !Number.isFinite(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function waitForExit(child: ReturnType<typeof spawn>, timeoutMs = 4000): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()));
  const timedOut = await Promise.race([
    exited.then(() => false),
    sleep(timeoutMs).then(() => true),
  ]);
  if (timedOut) throw new Error(`process ${child.pid ?? 'unknown'} did not exit within ${timeoutMs}ms`);
}

describe('notify-fallback watcher session pointer steady state', () => {
  it('reads session.json once per idle watcher cycle', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-fallback-session-pointer-'));
    const tempHome = await mkdtemp(join(tmpdir(), 'omx-fallback-session-pointer-home-'));
    const stateDir = join(wd, '.omx', 'state');
    const readLog = join(wd, 'reads.log');
    const preloadPath = join(wd, 'read-preload.mjs');
    const watcherStatePath = join(stateDir, 'notify-fallback-state.json');
    let child: ReturnType<typeof spawn> | undefined;

    try {
      await mkdir(join(wd, '.omx', 'logs'), { recursive: true });
      await mkdir(join(stateDir, 'sessions', 'sess-steady'), { recursive: true });
      await writeFile(
        join(stateDir, 'session.json'),
        JSON.stringify({ session_id: 'sess-steady', cwd: wd }, null, 2),
      );
      await writeReadTracePreload(preloadPath);

      const priorNodeOptions = process.env.NODE_OPTIONS?.trim();
      child = spawn(
        process.execPath,
        [
          watcherScript,
          '--cwd', wd,
          '--notify-script', notifyHook,
          '--poll-ms', '50',
          '--idle-max-poll-ms', '50',
          '--parent-pid', String(process.pid),
          '--max-lifetime-ms', '10000',
        ],
        {
          cwd: wd,
          stdio: 'ignore',
          env: buildCleanNotifyEnv({
            HOME: tempHome,
            NODE_OPTIONS: `${priorNodeOptions ? `${priorNodeOptions} ` : ''}--import=${pathToFileURL(preloadPath).href}`,
            OMX_TEST_READ_LOG: readLog,
          }),
        },
      );

      await waitFor(async () => {
        try {
          const watcherState = JSON.parse(await readFile(watcherStatePath, 'utf-8'));
          return (watcherState.adaptive_poll?.idle_streak ?? 0) >= 5;
        } catch {
          return false;
        }
      });

      const watcherState = JSON.parse(await readFile(watcherStatePath, 'utf-8'));
      const idleCycles = watcherState.adaptive_poll?.idle_streak ?? 0;
      const reads = (await readFile(readLog, 'utf-8')).split('\n').filter(Boolean);
      const sessionReads = reads.filter((path) => path.endsWith(join('state', 'session.json')));
      assert.ok(
        sessionReads.length <= idleCycles + 2,
        `idle watcher cycles should read session.json once per cycle; got ${sessionReads.length} reads for ${idleCycles} cycles`,
      );
    } finally {
      if (child && isPidAlive(child.pid)) {
        child.kill('SIGTERM');
        await waitForExit(child, 4000).catch(() => {});
      }
      await rm(wd, { recursive: true, force: true });
      await rm(tempHome, { recursive: true, force: true });
    }
  });

  it('reads session.json once per idle active-team watcher cycle', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-fallback-session-pointer-team-'));
    const tempHome = await mkdtemp(join(tmpdir(), 'omx-fallback-session-pointer-team-home-'));
    const fakeBinDir = join(wd, 'fakebin');
    const stateDir = join(wd, '.omx', 'state');
    const teamDir = join(stateDir, 'team', 'alpha');
    const readLog = join(wd, 'reads.log');
    const preloadPath = join(wd, 'read-preload.mjs');
    const watcherStatePath = join(stateDir, 'notify-fallback-state.json');
    let child: ReturnType<typeof spawn> | undefined;

    try {
      await mkdir(join(wd, '.omx', 'logs'), { recursive: true });
      await mkdir(join(stateDir, 'sessions', 'sess-steady'), { recursive: true });
      await mkdir(join(teamDir, 'workers', 'w1'), { recursive: true });
      await mkdir(join(teamDir, 'tasks'), { recursive: true });
      await mkdir(fakeBinDir, { recursive: true });
      const fakeTmux = join(fakeBinDir, 'tmux');
      await writeFile(fakeTmux, '#!/bin/sh\necho "%7 99999"\necho "%1 1234"\n');
      await chmod(fakeTmux, 0o755);
      const fakeGit = join(fakeBinDir, 'git');
      await writeFile(fakeGit, '#!/bin/sh\nexit 0\n');
      await chmod(fakeGit, 0o755);

      const now = new Date().toISOString();
      await writeJson(join(stateDir, 'session.json'), liveTestSessionState(wd, 'sess-steady'));
      await writeJson(join(stateDir, 'sessions', 'sess-steady', 'team-state.json'), {
        active: true,
        team_name: 'alpha',
        current_phase: 'executing',
      });
      await writeJson(join(teamDir, 'phase.json'), { current_phase: 'executing', updated_at: now });
      await writeJson(join(teamDir, 'manifest.v2.json'), {
        tmux_session: 'team-sess:0',
        leader_pane_id: '%1',
        leader_pane_pid: 1234,
        tmux_pane_owner_id: 'owner1',
        leader: { session_id: 'sess-steady' },
        workers: [{ name: 'w1', pane_id: '%7' }],
      });
      await writeJson(join(teamDir, 'workers', 'w1', 'status.json'), {
        state: 'running',
        current_task_id: '1',
      });
      await writeJson(join(stateDir, 'sessions', 'sess-steady', 'hud-state.json'), {
        last_turn_at: now,
        turn_count: 1,
        last_agent_output: 'hello',
      });
      await writeReadTracePreload(preloadPath);

      const priorNodeOptions = process.env.NODE_OPTIONS?.trim();
      child = spawn(
        process.execPath,
        [
          watcherScript,
          '--cwd', wd,
          '--notify-script', notifyHook,
          '--poll-ms', '50',
          '--idle-max-poll-ms', '50',
          '--parent-pid', String(process.pid),
          '--max-lifetime-ms', '10000',
        ],
        {
          cwd: wd,
          stdio: 'ignore',
          env: buildCleanNotifyEnv({
            HOME: tempHome,
            PATH: `${fakeBinDir}:${process.env.PATH || ''}`,
            NODE_OPTIONS: `${priorNodeOptions ? `${priorNodeOptions} ` : ''}--import=${pathToFileURL(preloadPath).href}`,
            OMX_TEST_READ_LOG: readLog,
          }),
        },
      );

      await waitFor(async () => {
        try {
          const watcherState = JSON.parse(await readFile(watcherStatePath, 'utf-8'));
          return (watcherState.adaptive_poll?.idle_streak ?? 0) >= 5;
        } catch {
          return false;
        }
      });

      const watcherState = JSON.parse(await readFile(watcherStatePath, 'utf-8'));
      const idleCycles = watcherState.adaptive_poll?.idle_streak ?? 0;
      assert.equal(watcherState.leader_nudge?.last_error, null, 'active team fixture should reach leader nudge evaluation');
      const reads = (await readFile(readLog, 'utf-8')).split('\n').filter(Boolean);
      const sessionReads = reads.filter((path) => path.endsWith(join('state', 'session.json')));
      assert.ok(
        sessionReads.length <= idleCycles + 2,
        `idle active-team watcher cycles should read session.json once per cycle; got ${sessionReads.length} reads for ${idleCycles} cycles`,
      );
    } finally {
      if (child && isPidAlive(child.pid)) {
        child.kill('SIGTERM');
        await waitForExit(child, 4000).catch(() => {});
      }
      await rm(wd, { recursive: true, force: true });
      await rm(tempHome, { recursive: true, force: true });
    }
  });
});
