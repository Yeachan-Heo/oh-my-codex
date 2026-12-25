import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';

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

describe('notify-fallback watcher team pane probes', () => {
  it('checks worker panes once per active-team cycle', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-fallback-team-pane-probe-'));
    const tempHome = await mkdtemp(join(tmpdir(), 'omx-fallback-team-pane-probe-home-'));
    const fakeBinDir = join(wd, 'fakebin');
    const probeLog = join(wd, 'probe.log');
    const stateDir = join(wd, '.omx', 'state');
    const teamDir = join(stateDir, 'team', 'alpha');

    try {
      await mkdir(join(teamDir, 'workers', 'w1'), { recursive: true });
      await mkdir(join(teamDir, 'tasks'), { recursive: true });
      await mkdir(fakeBinDir, { recursive: true });

      const fakeTmux = join(fakeBinDir, 'tmux');
      await writeFile(fakeTmux, [
        '#!/bin/sh',
        `echo "tmux $*" >> "${probeLog}"`,
        'echo "%7 99999"',
        'echo "%1 1234"',
        '',
      ].join('\n'));
      await chmod(fakeTmux, 0o755);
      const fakeGit = join(fakeBinDir, 'git');
      await writeFile(fakeGit, '#!/bin/sh\nexit 0\n');
      await chmod(fakeGit, 0o755);

      const now = new Date().toISOString();
      await writeJson(join(stateDir, 'team-state.json'), {
        active: true,
        team_name: 'alpha',
        current_phase: 'executing',
      });
      await writeJson(join(teamDir, 'phase.json'), {
        current_phase: 'executing',
        updated_at: now,
      });
      await writeJson(join(teamDir, 'manifest.v2.json'), {
        tmux_session: 'team-sess:0',
        leader_pane_id: '%1',
        leader_pane_pid: 1234,
        tmux_pane_owner_id: 'owner1',
        leader: { session_id: 'sess1' },
        workers: [{ name: 'w1', pane_id: '%7' }],
      });
      await writeJson(join(teamDir, 'workers', 'w1', 'status.json'), {
        state: 'running',
        current_task_id: '1',
      });
      await writeJson(join(stateDir, 'hud-state.json'), {
        last_turn_at: now,
        turn_count: 1,
        last_agent_output: 'hello',
      });

      const result = spawnSync(
        process.execPath,
        [
          watcherScript,
          '--cwd',
          wd,
          '--notify-script',
          notifyHook,
          '--once',
        ],
        {
          cwd: wd,
          encoding: 'utf-8',
          timeout: 15_000,
          env: buildCleanNotifyEnv({
            HOME: tempHome,
            PATH: `${fakeBinDir}:${process.env.PATH || ''}`,
          }),
        },
      );
      assert.equal(result.status, 0, result.stderr || result.stdout);

      const attention = JSON.parse(await readFile(join(teamDir, 'leader-attention.json'), 'utf-8'));
      assert.equal(attention.team_name, 'alpha');

      const listPaneProbes = (await readFile(probeLog, 'utf-8'))
        .split('\n')
        .filter((line) => line.startsWith('tmux list-panes '));
      assert.equal(listPaneProbes.length, 1);
    } finally {
      await rm(wd, { recursive: true, force: true });
      await rm(tempHome, { recursive: true, force: true });
    }
  });

  it('reuses the worker pane probe across idle active-team cycles', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-fallback-team-pane-probe-idle-'));
    const tempHome = await mkdtemp(join(tmpdir(), 'omx-fallback-team-pane-probe-idle-home-'));
    const fakeBinDir = join(wd, 'fakebin');
    const probeLog = join(wd, 'probe.log');
    const stateDir = join(wd, '.omx', 'state');
    const teamDir = join(stateDir, 'team', 'alpha');
    const watcherStatePath = join(stateDir, 'notify-fallback-state.json');
    let child: ReturnType<typeof spawn> | undefined;

    try {
      await mkdir(join(teamDir, 'workers', 'w1'), { recursive: true });
      await mkdir(join(teamDir, 'tasks'), { recursive: true });
      await mkdir(fakeBinDir, { recursive: true });
      await mkdir(join(wd, '.omx', 'logs'), { recursive: true });

      const fakeTmux = join(fakeBinDir, 'tmux');
      await writeFile(fakeTmux, [
        '#!/bin/sh',
        `echo "tmux $*" >> "${probeLog}"`,
        'echo "%7 99999"',
        'echo "%1 1234"',
        '',
      ].join('\n'));
      await chmod(fakeTmux, 0o755);
      const fakeGit = join(fakeBinDir, 'git');
      await writeFile(fakeGit, '#!/bin/sh\nexit 0\n');
      await chmod(fakeGit, 0o755);

      const now = new Date().toISOString();
      await writeJson(join(stateDir, 'team-state.json'), {
        active: true,
        team_name: 'alpha',
        current_phase: 'executing',
      });
      await writeJson(join(teamDir, 'phase.json'), {
        current_phase: 'executing',
        updated_at: now,
      });
      await writeJson(join(teamDir, 'manifest.v2.json'), {
        tmux_session: 'team-sess:0',
        leader_pane_id: '%1',
        leader_pane_pid: 1234,
        tmux_pane_owner_id: 'owner1',
        leader: { session_id: 'sess1' },
        workers: [{ name: 'w1', pane_id: '%7' }],
      });
      await writeJson(join(teamDir, 'workers', 'w1', 'status.json'), {
        state: 'running',
        current_task_id: '1',
      });
      await writeJson(join(stateDir, 'hud-state.json'), {
        last_turn_at: now,
        turn_count: 1,
        last_agent_output: 'hello',
      });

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
          }),
        },
      );

      await waitFor(async () => {
        try {
          const watcherState = JSON.parse(await readFile(watcherStatePath, 'utf-8'));
          return (watcherState.adaptive_poll?.idle_streak ?? 0) >= 6;
        } catch {
          return false;
        }
      });

      const listPaneProbes = (await readFile(probeLog, 'utf-8'))
        .split('\n')
        .filter((line) => line.startsWith('tmux list-panes '));
      assert.ok(
        listPaneProbes.length <= 2,
        `reused pane probe should not spawn tmux every idle cycle; got ${listPaneProbes.length} probes over >=6 idle cycles`,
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

  it('checks runtime authority files at most once per idle active-team cycle', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-fallback-team-authority-steady-'));
    const tempHome = await mkdtemp(join(tmpdir(), 'omx-fallback-team-authority-steady-home-'));
    const fakeBinDir = join(wd, 'fakebin');
    const stateDir = join(wd, '.omx', 'state');
    const teamDir = join(stateDir, 'team', 'alpha');
    const watcherStatePath = join(stateDir, 'notify-fallback-state.json');
    const existsLog = join(wd, 'exists.log');
    const preloadPath = join(wd, 'exists-preload.mjs');
    let child: ReturnType<typeof spawn> | undefined;

    try {
      await mkdir(join(teamDir, 'workers', 'w1'), { recursive: true });
      await mkdir(join(teamDir, 'tasks'), { recursive: true });
      await mkdir(fakeBinDir, { recursive: true });
      await mkdir(join(wd, '.omx', 'logs'), { recursive: true });

      const fakeTmux = join(fakeBinDir, 'tmux');
      await writeFile(fakeTmux, [
        '#!/bin/sh',
        'echo "%7 99999"',
        'echo "%1 1234"',
        '',
      ].join('\n'));
      await chmod(fakeTmux, 0o755);
      const fakeGit = join(fakeBinDir, 'git');
      await writeFile(fakeGit, '#!/bin/sh\nexit 0\n');
      await chmod(fakeGit, 0o755);

      const now = new Date().toISOString();
      await writeJson(join(stateDir, 'team-state.json'), {
        active: true,
        team_name: 'alpha',
        current_phase: 'executing',
      });
      await writeJson(join(teamDir, 'phase.json'), {
        current_phase: 'executing',
        updated_at: now,
      });
      await writeJson(join(teamDir, 'manifest.v2.json'), {
        tmux_session: 'team-sess:0',
        leader_pane_id: '%1',
        leader_pane_pid: 1234,
        tmux_pane_owner_id: 'owner1',
        leader: { session_id: 'sess1' },
        workers: [{ name: 'w1', pane_id: '%7' }],
      });
      await writeJson(join(teamDir, 'workers', 'w1', 'status.json'), {
        state: 'running',
        current_task_id: '1',
      });
      await writeJson(join(stateDir, 'hud-state.json'), {
        last_turn_at: now,
        turn_count: 1,
        last_agent_output: 'hello',
      });
      await writeFile(preloadPath, [
        "import { appendFileSync } from 'node:fs';",
        "import fs from 'node:fs';",
        "import { syncBuiltinESMExports } from 'node:module';",
        "const logPath = process.env.OMX_TEST_EXISTS_LOG || '';",
        "const original = fs.existsSync;",
        "fs.existsSync = function patchedExistsSync(path) {",
        '  if (logPath && String(path).includes(\'.omx\')) appendFileSync(logPath, `${String(path)}\\n`);',
        "  return original.call(this, path);",
        "};",
        "syncBuiltinESMExports();",
        '',
      ].join('\n'));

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
            OMX_TEST_EXISTS_LOG: existsLog,
          }),
        },
      );

      await waitFor(async () => {
        try {
          const watcherState = JSON.parse(await readFile(watcherStatePath, 'utf-8'));
          return (watcherState.adaptive_poll?.idle_streak ?? 0) >= 6;
        } catch {
          return false;
        }
      });

      const watcherState = JSON.parse(await readFile(watcherStatePath, 'utf-8'));
      const idleCycles = watcherState.adaptive_poll?.idle_streak ?? 0;
      const existsChecks = (await readFile(existsLog, 'utf-8')).split('\n').filter(Boolean);
      for (const fileName of ['events.json', 'snapshot.json', 'mailbox.json', 'dispatch-seen.json']) {
        const suffix = join('state', fileName);
        const count = existsChecks.filter((path) => path.endsWith(suffix)).length;
        assert.ok(
          count <= idleCycles + 2,
          `idle active-team cycles should check ${fileName} at most once per cycle; got ${count} checks for ${idleCycles} cycles`,
        );
      }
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
