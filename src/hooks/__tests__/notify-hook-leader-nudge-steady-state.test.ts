import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { maybeNudgeTeamLeader, setLeaderNudgeTestHooksForTests } from '../../scripts/notify-hook/team-leader-nudge.js';

async function writeJson(path: string, value: unknown): Promise<void> {
  await mkdir(join(path, '..'), { recursive: true });
  await writeFile(path, JSON.stringify(value, null, 2));
}

async function withCleanNotifyEnv(run: () => Promise<void>): Promise<void> {
  const keys = [
    'OMX_TEAM_WORKER',
    'OMX_TEAM_INTERNAL_WORKER',
    'OMX_TEAM_STATE_ROOT',
    'OMX_TEAM_LEADER_CWD',
    'OMX_ROOT',
    'OMX_STATE_ROOT',
    'OMX_SESSION_ID',
    'CODEX_SESSION_ID',
    'SESSION_ID',
  ];
  const previous = new Map<string, string | undefined>();
  for (const key of keys) {
    previous.set(key, process.env[key]);
    process.env[key] = '';
  }
  try {
    await run();
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

describe('notify-hook leader nudge steady-state bookkeeping', () => {
  it('does not rewrite unchanged leader-attention and nudge-state files on every tick', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-leader-nudge-steady-'));
    try {
      await withCleanNotifyEnv(async () => {
        const stateDir = join(cwd, '.omx', 'state');
        const logsDir = join(cwd, '.omx', 'logs');
        const teamName = 'alpha';
        const teamDir = join(stateDir, 'team', teamName);
        const workerDir = join(teamDir, 'workers', 'w1');
        const now = new Date().toISOString();

        await mkdir(join(teamDir, 'tasks'), { recursive: true });
        await mkdir(workerDir, { recursive: true });
        await mkdir(logsDir, { recursive: true });
        await writeJson(join(stateDir, 'session.json'), { session_id: 'sess1' });
        await writeJson(join(stateDir, 'team-state.json'), {
          active: true,
          team_name: teamName,
          current_phase: 'team-exec',
        });
        await writeJson(join(stateDir, 'hud-state.json'), {
          last_turn_at: now,
          turn_count: 1,
        });
        await writeJson(join(teamDir, 'phase.json'), {
          current_phase: 'team-exec',
          updated_at: now,
          transitions: [],
        });
        await writeJson(join(teamDir, 'manifest.v2.json'), {
          tmux_session: `${teamName}:0`,
          leader_pane_id: '%1',
          leader_pane_pid: 1234,
          tmux_pane_owner_id: `team:${teamName}`,
          leader: { session_id: 'sess1' },
          workers: [{ name: 'w1', pane_id: '%7' }],
        });
        await writeJson(join(workerDir, 'status.json'), {
          state: 'running',
          current_task_id: '1',
          updated_at: now,
        });

        let writes = 0;
        setLeaderNudgeTestHooksForTests({
          beforeLeaderAttentionRename: () => { writes += 1; },
          beforeGlobalNudgeStateRename: () => { writes += 1; },
        });
        try {
          const args = {
            cwd,
            stateDir,
            logsDir,
            preComputedLeaderStale: false,
            allowFreshMailboxNudges: false,
            source: 'notify_fallback_watcher',
            preComputedWorkerPaneStatus: {
              teamName,
              tmuxSession: `${teamName}:0`,
              alive: true,
              paneCount: 1,
            },
          };
          await maybeNudgeTeamLeader(args);
          assert.equal(writes, 2, 'first tick persists initial attention and nudge state');
          writes = 0;
          await maybeNudgeTeamLeader(args);
          assert.equal(writes, 0, 'unchanged steady-state tick must not rewrite bookkeeping files');
        } finally {
          setLeaderNudgeTestHooksForTests();
        }
      });
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
});
