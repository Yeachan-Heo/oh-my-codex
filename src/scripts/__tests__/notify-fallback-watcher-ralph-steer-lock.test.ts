import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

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

describe('notify-fallback watcher Ralph steer lock', () => {
  it('skips the global steer lock while fresh HUD progress already suppresses a send', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-fallback-ralph-fresh-lock-'));
    const tempHome = await mkdtemp(join(tmpdir(), 'omx-fallback-ralph-fresh-lock-home-'));
    const stateDir = join(wd, '.omx', 'state');
    const statePath = join(stateDir, 'notify-fallback-state.json');
    const lockPath = join(stateDir, 'ralph-continue-steer.lock');
    try {
      await mkdir(stateDir, { recursive: true });
      await writeFile(join(stateDir, 'ralph-state.json'), JSON.stringify({
        active: true,
        current_phase: 'executing',
        tmux_pane_id: '%42',
        tmux_pane_pid: 4242,
        tmux_session_name: 'session-test',
        tmux_session_id: '$7',
        tmux_window_id: '@9',
        tmux_pane_owner_id: 'ralph:owner',
        tmux_pane_current_command: 'codex',
        tmux_pane_start_command: 'codex',
      }, null, 2));
      await writeFile(join(stateDir, 'hud-state.json'), JSON.stringify({
        last_progress_at: new Date(Date.now() - 5_000).toISOString(),
      }, null, 2));
      await writeFile(statePath, JSON.stringify({
        ralph_continue_steer: {
          last_sent_at: new Date(Date.now() - 61_000).toISOString(),
        },
      }, null, 2));
      // A live lock proves this cycle must not contend for the singleton lock
      // when fresh progress already rules out sending.
      const liveLock = JSON.stringify({
        pid: process.pid,
        acquired_at: new Date().toISOString(),
      }, null, 2);
      await writeFile(lockPath, liveLock);

      const result = spawnSync(
        process.execPath,
        [watcherScript, '--once', '--cwd', wd, '--notify-script', notifyHook, '--poll-ms', '50'],
        {
          cwd: wd,
          encoding: 'utf-8',
          timeout: 15_000,
          env: buildCleanNotifyEnv({ HOME: tempHome }),
        },
      );
      assert.equal(result.status, 0, result.stderr || result.stdout);

      const watcherState = JSON.parse(await readFile(statePath, 'utf-8'));
      assert.equal(
        watcherState.ralph_continue_steer?.last_reason,
        'progress_fresh',
        'fresh HUD progress should skip the send loop before acquiring the global steer lock',
      );
      assert.equal(
        await readFile(lockPath, 'utf-8'),
        liveLock,
        'the live lock owned by another process must be left untouched',
      );
    } finally {
      await rm(wd, { recursive: true, force: true });
      await rm(tempHome, { recursive: true, force: true });
    }
  });
});
