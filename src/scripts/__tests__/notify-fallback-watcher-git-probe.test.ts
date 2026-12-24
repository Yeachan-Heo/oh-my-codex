import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const watcherScript = new URL('../../../dist/scripts/notify-fallback-watcher.js', import.meta.url).pathname;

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

describe('notify-fallback watcher leader activity probes', () => {
  it('skips branch git probes while the leader HUD turn is fresh', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-fallback-leader-git-probe-'));
    const tempHome = await mkdtemp(join(tmpdir(), 'omx-fallback-leader-git-probe-home-'));
    const fakeBinDir = join(wd, 'fakebin');
    const gitLog = join(wd, 'git.log');
    const stateDir = join(wd, '.omx', 'state');
    const teamDir = join(stateDir, 'team', 'alpha');

    try {
      await mkdir(join(teamDir, 'workers', 'w1'), { recursive: true });
      await mkdir(join(teamDir, 'tasks'), { recursive: true });
      await mkdir(fakeBinDir, { recursive: true });

      const fakeTmux = join(fakeBinDir, 'tmux');
      await writeFile(fakeTmux, '#!/bin/sh\necho "%7 99999"\necho "%1 1234"\n');
      await chmod(fakeTmux, 0o755);
      const fakeGit = join(fakeBinDir, 'git');
      await writeFile(fakeGit, [
        '#!/bin/sh',
        'printf \'%s\\n\' "$*" >> "$OMX_TEST_FAKE_GIT_LOG"',
        'case "$*" in',
        '  "rev-parse --git-dir") echo ".git" ;;',
        '  "symbolic-ref --quiet --short HEAD") echo "dev" ;;',
        '  "rev-parse --git-path logs/HEAD") echo ".git/logs/HEAD" ;;',
        '  "rev-parse --git-path logs/refs/heads/dev") echo ".git/logs/refs/heads/dev" ;;',
        '  "show -s --format=%ct HEAD") echo "1798114000" ;;',
        '  *) echo "" ;;',
        'esac',
        '',
      ].join('\n'));
      await chmod(fakeGit, 0o755);
      const fakeNotifyHook = join(fakeBinDir, 'notify-hook.js');
      await writeFile(fakeNotifyHook, '// no-op\n');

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
          fakeNotifyHook,
          '--once',
        ],
        {
          cwd: wd,
          encoding: 'utf-8',
          timeout: 15_000,
          env: buildCleanNotifyEnv({
            HOME: tempHome,
            PATH: `${fakeBinDir}:${process.env.PATH || ''}`,
            OMX_TEST_FAKE_GIT_LOG: gitLog,
          }),
        },
      );
      assert.equal(result.status, 0, result.stderr || result.stdout);
      assert.equal(await readFile(gitLog, 'utf-8').catch(() => ''), '');
    } finally {
      await rm(wd, { recursive: true, force: true });
      await rm(tempHome, { recursive: true, force: true });
    }
  });
});
