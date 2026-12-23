import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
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
});
