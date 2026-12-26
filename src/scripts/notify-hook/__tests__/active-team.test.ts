import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { listNotifyCanonicalActiveTeams } from '../active-team.js';

async function writeJson(path: string, value: unknown): Promise<void> {
  await mkdir(join(path, '..'), { recursive: true });
  await writeFile(path, JSON.stringify(value, null, 2));
}

describe('notify canonical active-team discovery', () => {
  it('lists canonical teams by session without acquiring membership locks', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-notify-active-team-'));
    const stateDir = join(cwd, '.omx', 'state');
    const teamDir = join(stateDir, 'team', 'alpha');
    try {
      await writeJson(join(teamDir, 'manifest.v2.json'), {
        schema_version: 2,
        name: 'alpha',
        task: 'inspect',
        agent_type: 'executor',
        worker_launch_mode: 'interactive',
        lifecycle_profile: 'default',
        worker_count: 1,
        next_task_id: 1,
        tmux_session: 'team-alpha',
        leader_pane_id: '%1',
        leader_pane_pid: 1234,
        hud_pane_id: null,
        hud_pane_pid: null,
        resize_hook_name: null,
        resize_hook_target: null,
        leader: { session_id: 'sess-alpha' },
        workers: [{ name: 'w1', pane_id: '%7' }],
        policy: {},
        permissions_snapshot: {},
        created_at: new Date().toISOString(),
      });
      await writeJson(join(teamDir, 'phase.json'), {
        current_phase: 'executing',
        updated_at: new Date().toISOString(),
      });

      const teams = await listNotifyCanonicalActiveTeams(cwd, 'sess-alpha');
      assert.deepEqual(teams.map((team) => ({
        teamName: team.teamName,
        phase: team.phase,
        ownerSessionId: team.ownerSessionId,
        source: team.source,
      })), [{
        teamName: 'alpha',
        phase: 'executing',
        ownerSessionId: 'sess-alpha',
        source: 'canonical_fallback',
      }]);
      await assert.rejects(
        stat(join(stateDir, '.team-locks')),
        (error: NodeJS.ErrnoException) => error.code === 'ENOENT',
      );
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('preserves the full phase document including terminal_epoch in canonical fallback results', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-notify-active-team-terminal-epoch-'));
    const teamDir = join(cwd, '.omx', 'state', 'team', 'alpha');
    try {
      const now = new Date().toISOString();
      await writeJson(join(teamDir, 'manifest.v2.json'), {
        schema_version: 2,
        name: 'alpha',
        task: 'inspect',
        agent_type: 'executor',
        worker_launch_mode: 'interactive',
        lifecycle_profile: 'default',
        worker_count: 1,
        next_task_id: 1,
        tmux_session: 'team-alpha',
        leader_pane_id: '%1',
        leader_pane_pid: 1234,
        hud_pane_id: null,
        hud_pane_pid: null,
        resize_hook_name: null,
        resize_hook_target: null,
        leader: { session_id: 'sess-alpha' },
        workers: [{ name: 'w1', pane_id: '%7' }],
        policy: {},
        permissions_snapshot: {},
        created_at: now,
      });
      await writeJson(join(teamDir, 'phase.json'), {
        current_phase: 'team-exec',
        updated_at: now,
        transitions: [],
        terminal_epoch: now,
        terminal_reason: 'shutdown_gate_passed',
      });

      const teams = await listNotifyCanonicalActiveTeams(cwd, 'sess-alpha');
      assert.equal(teams.length, 1);
      const phaseState = (teams[0] as {
        phaseState?: { terminal_epoch?: string; terminal_reason?: string };
      }).phaseState;
      assert.equal(phaseState?.terminal_epoch, now);
      assert.equal(phaseState?.terminal_reason, 'shutdown_gate_passed');
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
});
