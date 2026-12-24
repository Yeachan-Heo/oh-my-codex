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

async function writeJson(path: string, value: unknown): Promise<void> {
  await mkdir(join(path, '..'), { recursive: true });
  await writeFile(path, JSON.stringify(value, null, 2));
}

describe('notify-fallback watcher authority primary health', () => {
  it('honors the adaptive effective poll interval before calling an idle primary watcher stale', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-fallback-authority-idle-poll-'));
    const tempHome = await mkdtemp(join(tmpdir(), 'omx-fallback-authority-idle-poll-home-'));
    try {
      const stateDir = join(wd, '.omx', 'state');
      const now = Date.now();
      const lastTickAt = new Date(now - 1_500).toISOString();

      await writeJson(join(stateDir, 'notify-fallback.pid'), {
        pid: process.pid,
        cwd: wd,
        started_at: new Date(now - 60_000).toISOString(),
      });
      await writeJson(join(stateDir, 'notify-fallback-state.json'), {
        pid: process.pid,
        parent_pid: process.pid,
        started_at: new Date(now - 60_000).toISOString(),
        cwd: wd,
        authority_only: false,
        poll_ms: 250,
        effective_poll_ms: 1_000,
        idle_max_poll_ms: 1_000,
        dispatch_drain: { last_tick_at: lastTickAt, run_count: 41 },
        leader_nudge: { last_tick_at: lastTickAt, run_count: 17 },
        fallback_auto_nudge: { last_tick_at: lastTickAt },
        adaptive_poll: {
          enabled: true,
          base_ms: 250,
          max_ms: 1_000,
          current_ms: 1_000,
          idle_streak: 4,
        },
      });

      const result = spawnSync(
        process.execPath,
        [
          watcherScript,
          '--once',
          '--authority-only',
          '--cwd',
          wd,
          '--notify-script',
          notifyHook,
          '--poll-ms',
          '50',
        ],
        {
          cwd: wd,
          encoding: 'utf-8',
          timeout: 15_000,
          env: buildCleanNotifyEnv({ HOME: tempHome }),
        },
      );
      assert.equal(result.status, 0, result.stderr || result.stdout);

      const watcherState = JSON.parse(await readFile(join(stateDir, 'notify-fallback-state.json'), 'utf-8'));
      assert.equal(watcherState.authority_backoff?.active, true, 'idle primary watcher is still healthy within its effective poll interval');
      assert.equal(watcherState.authority_backoff?.reason, 'primary_watcher_healthy');
      assert.equal(watcherState.authority_backoff?.primary_pid, process.pid);
      assert.equal(watcherState.authority_backoff?.threshold_ms, 4_000);
      assert.equal(watcherState.pid, process.pid, 'authority backoff must not overwrite primary watcher ownership');
      assert.equal(watcherState.authority_only, false, 'authority backoff must not replace the primary watcher with the authority process');
      assert.equal(watcherState.dispatch_drain?.run_count, 41, 'authority backoff must not run or overwrite primary control-plane ticks');
      assert.equal(watcherState.leader_nudge?.run_count, 17);
    } finally {
      await rm(wd, { recursive: true, force: true });
      await rm(tempHome, { recursive: true, force: true });
    }
  });
});
