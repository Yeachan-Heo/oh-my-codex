import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { drainPendingTeamDispatch } from '../notify-hook/team-dispatch.js';

describe('team dispatch idle team preflight', () => {
  it('does not create a dispatch lock or directory for a team with no requests', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-team-dispatch-idle-'));
    const previousWorker = process.env.OMX_TEAM_WORKER;
    delete process.env.OMX_TEAM_WORKER;
    try {
      const teamDir = join(cwd, '.omx', 'state', 'team', 'idle');
      await mkdir(teamDir, { recursive: true });
      await writeFile(join(teamDir, 'manifest.v2.json'), JSON.stringify({ tmux_session: 'idle:0' }));

      const result = await drainPendingTeamDispatch({
        cwd,
        maxPerTick: 5,
        injector: async () => {
          throw new Error('injector must not run without a pending request');
        },
      });

      assert.deepEqual(result, { processed: 0, skipped: 0, failed: 0 });
      assert.equal(
        existsSync(join(teamDir, 'dispatch')),
        false,
        'an idle team must not get a dispatch directory created by the per-tick lock',
      );
    } finally {
      if (typeof previousWorker === 'string') process.env.OMX_TEAM_WORKER = previousWorker;
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('leaves the dispatch directory untouched for non-pending requests and preserves the skip count', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-team-dispatch-terminal-'));
    const previousWorker = process.env.OMX_TEAM_WORKER;
    delete process.env.OMX_TEAM_WORKER;
    try {
      const teamDir = join(cwd, '.omx', 'state', 'team', 'done');
      const dispatchDir = join(teamDir, 'dispatch');
      await mkdir(dispatchDir, { recursive: true });
      await writeFile(join(teamDir, 'config.json'), JSON.stringify({ tmux_session: 'done:0' }));
      await writeFile(
        join(dispatchDir, 'requests.json'),
        JSON.stringify([
          {
            request_id: 'req-done',
            kind: 'mailbox',
            team_name: 'done',
            trigger_message: 'check mailbox',
            to_worker: 'worker-1',
            status: 'delivered',
            message_id: 'msg-done',
          },
        ]),
      );
      const oldTime = new Date('2000-01-01T00:00:00.000Z');
      await utimes(dispatchDir, oldTime, oldTime);
      const before = await stat(dispatchDir);

      const result = await drainPendingTeamDispatch({
        cwd,
        maxPerTick: 5,
        injector: async () => {
          throw new Error('injector must not run without a pending request');
        },
      });

      assert.deepEqual(result, { processed: 0, skipped: 1, failed: 0 });
      const after = await stat(dispatchDir);
      assert.equal(after.mtimeMs, before.mtimeMs, 'an idle team must not churn the dispatch lock directory');
    } finally {
      if (typeof previousWorker === 'string') process.env.OMX_TEAM_WORKER = previousWorker;
      await rm(cwd, { recursive: true, force: true });
    }
  });
});
