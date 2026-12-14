import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';

import { getRunContinuationSnapshot, shouldContinueRun } from '../run-loop.js';
import { buildRunState, syncRunStateFromModeState, type RunState } from '../run-state.js';

function toContinuationState(state: RunState): Record<string, unknown> {
  return { ...state };
}

describe('run state sync', () => {
  it('preserves canonical askuserQuestion lifecycle while keeping legacy blocked_on_user outcome', () => {
    const state = buildRunState(
      {
        mode: 'deep-interview',
        active: false,
        run_outcome: 'blocked_on_user',
        lifecycle_outcome: 'askuserQuestion',
      },
      null,
      '2026-04-19T00:00:00.000Z',
    );

    assert.equal(state.outcome, 'blocked_on_user');
    assert.equal(state.lifecycle_outcome, 'askuserQuestion');
  });

  it('writes canonical askuserQuestion lifecycle to run-state.json during sync', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-run-state-'));
    try {
      const synced = await syncRunStateFromModeState(
        {
          mode: 'deep-interview',
          active: false,
          run_outcome: 'blocked_on_user',
          lifecycle_outcome: 'askuserQuestion',
        },
        wd,
      );

      const persisted = JSON.parse(
        await readFile(join(wd, '.omx', 'state', 'run-state.json'), 'utf-8'),
      ) as typeof synced;

      assert.equal(synced.outcome, 'blocked_on_user');
      assert.equal(synced.lifecycle_outcome, 'askuserQuestion');
      assert.equal(persisted.lifecycle_outcome, 'askuserQuestion');
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('clears stale terminal lifecycle_outcome when a new active run starts', () => {
    const previous = buildRunState(
      {
        mode: 'ralplan',
        active: false,
        current_phase: 'complete',
        run_outcome: 'finish',
        lifecycle_outcome: 'finished',
      },
      null,
      '2026-04-19T00:00:00.000Z',
    );

    const next = buildRunState(
      {
        mode: 'ralph',
        active: true,
        current_phase: 'starting',
        started_at: '2026-04-20T00:00:00.000Z',
      },
      previous,
      '2026-04-20T00:00:00.000Z',
    );

    assert.equal(next.active, true);
    assert.equal(next.outcome, 'continue');
    assert.equal(next.lifecycle_outcome, undefined);
    assert.equal(next.completed_at, undefined);
    assert.deepEqual(getRunContinuationSnapshot(toContinuationState(next)), {
      outcome: 'continue',
      lifecycleOutcome: undefined,
      terminal: false,
      phase: 'starting',
    });
    assert.equal(shouldContinueRun(toContinuationState(next)), true);
  });

  it('clears stale askuserQuestion lifecycle_outcome when the same mode resumes active', () => {
    const paused = buildRunState(
      {
        mode: 'deep-interview',
        active: false,
        run_outcome: 'blocked_on_user',
        lifecycle_outcome: 'askuserQuestion',
      },
      null,
      '2026-04-19T00:00:00.000Z',
    );

    const resumed = buildRunState(
      {
        mode: 'deep-interview',
        active: true,
        current_phase: 'interviewing',
      },
      paused,
      '2026-04-20T00:00:00.000Z',
    );

    assert.equal(resumed.lifecycle_outcome, undefined);
    assert.equal(shouldContinueRun(toContinuationState(resumed)), true);
  });

  it('still infers askuserQuestion for an active run with pending question_enforcement', () => {
    const state = buildRunState(
      {
        mode: 'deep-interview',
        active: true,
        current_phase: 'interviewing',
        question_enforcement: {
          obligation_id: 'q-1',
          status: 'pending',
        },
      },
      null,
      '2026-04-20T00:00:00.000Z',
    );

    assert.equal(state.active, true);
    assert.equal(state.outcome, 'continue');
    assert.equal(state.lifecycle_outcome, 'askuserQuestion');
    assert.equal(getRunContinuationSnapshot(toContinuationState(state))?.terminal, true);
  });

  it('only inherits existing lifecycle_outcome for compatible same-mode terminal updates', () => {
    const previous = buildRunState(
      {
        mode: 'deep-interview',
        active: false,
        run_outcome: 'blocked_on_user',
        lifecycle_outcome: 'askuserQuestion',
      },
      null,
      '2026-04-19T00:00:00.000Z',
    );

    const nonTerminalProgress = buildRunState(
      {
        mode: 'deep-interview',
        current_phase: 'executing',
      },
      previous,
      '2026-04-20T00:00:00.000Z',
    );
    assert.equal(nonTerminalProgress.outcome, 'progress');
    assert.equal(nonTerminalProgress.lifecycle_outcome, undefined);

    const incompatibleOutcome = buildRunState(
      {
        mode: 'deep-interview',
        error: 'unexpected failure',
      },
      previous,
      '2026-04-20T00:00:00.000Z',
    );
    assert.equal(incompatibleOutcome.outcome, 'failed');
    assert.equal(incompatibleOutcome.lifecycle_outcome, undefined);

    const differentModeTerminal = buildRunState(
      {
        mode: 'ralph',
        outcome: 'blocked_on_user',
      },
      previous,
      '2026-04-20T00:00:00.000Z',
    );
    assert.equal(differentModeTerminal.outcome, 'blocked_on_user');
    assert.equal(differentModeTerminal.lifecycle_outcome, undefined);

    const compatibleSameMode = buildRunState(
      {
        mode: 'deep-interview',
        outcome: 'blocked_on_user',
      },
      previous,
      '2026-04-20T00:00:00.000Z',
    );
    assert.equal(compatibleSameMode.outcome, 'blocked_on_user');
    assert.equal(compatibleSameMode.lifecycle_outcome, 'askuserQuestion');
  });

  it('clears persisted terminal lifecycle_outcome in run-state.json when syncing a subsequent active mode', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-run-state-'));
    const targetPath = join(wd, '.omx', 'state', 'run-state.json');
    try {
      await syncRunStateFromModeState(
        {
          mode: 'ralplan',
          active: false,
          current_phase: 'complete',
          run_outcome: 'finish',
          lifecycle_outcome: 'finished',
        },
        wd,
        undefined,
        { targetPath },
      );

      const synced = await syncRunStateFromModeState(
        {
          mode: 'ralph',
          active: true,
          current_phase: 'starting',
          started_at: '2026-04-20T00:00:00.000Z',
        },
        wd,
        undefined,
        { targetPath },
      );

      const persisted = JSON.parse(
        await readFile(targetPath, 'utf-8'),
      ) as typeof synced;

      assert.equal(synced.lifecycle_outcome, undefined);
      assert.equal('lifecycle_outcome' in persisted, false);
      assert.equal(shouldContinueRun(toContinuationState(persisted)), true);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });
});
