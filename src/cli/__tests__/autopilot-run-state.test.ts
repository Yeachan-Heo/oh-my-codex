import assert from 'node:assert/strict';
import { chmod, link, lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { executeStateOperation } from '../../state/operations.js';
import { __setWritableStateScopeTestHooksForTests, resolveWritableStateScope } from '../../mcp/state-paths.js';
import { autopilotCommand } from '../autopilot.js';
import { recordSkillActivation } from '../../hooks/keyword-detector.js';
import { dispatchCodexNativeHook } from '../../scripts/codex-native-hook.js';
import { cancelModesForTest } from '../index.js';

const sessionId = 'autopilot-local';
const seed = {
  phase_cycle: ['deep-interview', 'ralplan', 'ultragoal'],
  handoff_artifacts: { deep_interview: null, ralplan: null, ultragoal: null },
  return_to_ralplan_reason: null,
};

function scope(cwd: string) {
  return { mode: 'autopilot', session_id: sessionId, workingDirectory: cwd };
}

async function readState(path: string): Promise<Record<string, unknown>> {
  return JSON.parse(await readFile(path, 'utf8'));
}

async function withSummaryFault(inject: () => Promise<void>, check: () => Promise<void>) {
  __setWritableStateScopeTestHooksForTests({
    beforeScopeRevalidation: async event => {
      if (event.site === 'run-state.mode-sync') await inject();
    },
  });
  try {
    await check();
  } finally {
    __setWritableStateScopeTestHooksForTests({});
  }
}

async function fixture(test: (cwd: string, dir: string) => Promise<void>) {
  const cwd = await mkdtemp(join(tmpdir(), 'omx-cancel-run-'));
  const base = join(cwd, '.omx', 'state');
  const dir = join(base, 'sessions', sessionId);
  const selectors = ['OMX_TEAM_STATE_ROOT', 'OMX_STATE_ROOT', 'OMX_ROOT', 'OMX_SESSION_ID',
    'CODEX_SESSION_ID', 'CODEX_THREAD_ID', 'OMX_TEAM_WORKER'];
  const original = new Map(selectors.map(name => [name, process.env[name]]));
  try {
    for (const name of selectors) delete process.env[name];
    process.env.OMX_TEAM_STATE_ROOT = base;
    await mkdir(dir, { recursive: true });
    const owner = { session_id: sessionId, native_session_id: sessionId, cwd };
    await writeFile(join(base, 'session.json'), JSON.stringify({ ...owner, state_root: base }));
    await writeFile(join(dir, 'session-owner.json'), JSON.stringify(owner));
    for (const id of [sessionId, undefined]) {
      const scope = await resolveWritableStateScope(cwd, id);
      assert.equal(scope.stateDir, dir);
      assert.equal(scope.sessionId, sessionId);
    }
    await autopilotCommand(['start', '--task', 'Reconcile inventory', '--session', sessionId], {
      cwd: () => cwd, stdout: () => {},
    });
    await test(cwd, dir);
  } finally {
    for (const [name, value] of original) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    await rm(cwd, { recursive: true, force: true });
  }
}

async function cancel(cwd: string, route: 'state' | 'cli') {
  if (route === 'state') {
    const result = await executeStateOperation('state_write', {
      ...scope(cwd),
      active: false, current_phase: 'cancelled',
    });
    assert.ok(!result.isError, JSON.stringify(result.payload));
  } else {
    const prior = process.exitCode;
    await cancelModesForTest(cwd, [], {});
    assert.equal(process.exitCode, prior);
  }
}

const supportsPinnedSummary = process.platform === 'darwin' || process.platform === 'linux';

describe('Autopilot run summary', () => {
  for (const [record, text, title] of [
    ['active', '$code-review', 'repairs inactive detail without changing the run ID'],
    ['cancelled', '$code-review', 'refuses a supervised repair of a cancelled run'],
    ['other', '$code-review', 'leaves a different run untouched during supervised repair'],
    ['other', 'continue', 'keeps the original run during a bare continuation repair'],
  ] as const) {
    it(title, () => fixture(async (cwd, dir) => {
      const path = join(dir, 'autopilot-state.json');
      const summary = join(dir, 'run-state.json');
      const mirror = join(dir, 'skill-active-state.json');
      const original = await readState(path);
      const skill = await readState(mirror);
      const entries = skill.active_skills as Record<string, unknown>[];
      await writeFile(mirror, JSON.stringify({ ...skill, phase: 'ultragoal',
        active_skills: entries.map(entry => ({ ...entry, phase: 'ultragoal' })) }));
      const stale = JSON.stringify({ ...original, active: false, current_phase: 'ultragoal',
        started_at: record === 'other' ? ` ${original.started_at} ` : original.started_at });
      await writeFile(path, stale);
      const terminal = JSON.stringify({ ...(await readState(summary)), active: false,
        started_at: record === 'other' ? '2000-01-01T00:00:00Z' : original.started_at,
        current_phase: 'cancelled', outcome: 'cancelled', lifecycle_outcome: 'userinterlude' });
      if (record !== 'active') await writeFile(summary, terminal);
      const next = await recordSkillActivation({
        stateDir: join(cwd, '.omx', 'state'), sourceCwd: cwd,
        text, sessionId, threadId: sessionId, turnId: 'repair',
      });
      if (record === 'cancelled') {
        assert.equal(next, null);
        const progress = await executeStateOperation('state_write', {
          ...scope(cwd), active: true, current_phase: 'code-review',
        });
        assert.equal(progress.isError, true);
        assert.equal(await readFile(path, 'utf8'), stale);
        assert.equal(await readFile(summary, 'utf8'), terminal);
        return;
      }
      const phase = text === 'continue' ? 'ultragoal' : 'code-review';
      assert.equal(next?.skill, 'autopilot');
      assert.equal(next.phase, phase);
      const repaired = await readState(path);
      assert.equal(repaired.active, true);
      assert.equal(repaired.started_at, original.started_at);
      assert.equal(repaired.current_phase, phase);
      const current = await readState(mirror);
      assert.equal(current.phase, phase);
      assert.equal(current.activated_at, skill.activated_at);
      assert.deepEqual((current.active_skills as Record<string, unknown>[]).map(entry => entry.phase), [phase]);
      if (record === 'active') assert.equal((await readState(summary)).started_at, original.started_at);
      else assert.equal(await readFile(summary, 'utf8'), terminal);
    }));
  }

  it('reports unreadable cancellation evidence without changing the inactive run', () => fixture(async (cwd, dir) => {
    const path = join(dir, 'autopilot-state.json');
    const mirror = join(dir, 'skill-active-state.json');
    const skill = await readFile(mirror, 'utf8');
    const stale = JSON.stringify({ ...(await readState(path)), active: false });
    await writeFile(path, stale);
    const summary = join(dir, 'run-state.json');
    const original = await readFile(summary, 'utf8');
    await writeFile(summary, '{');
    const next = await recordSkillActivation({
      stateDir: join(cwd, '.omx', 'state'), sourceCwd: cwd, text: '$code-review', sessionId,
    });
    assert.match(next?.transition_error ?? '', /run summary/i);
    assert.equal(await readFile(summary, 'utf8'), '{');
    // Native owner preflight requires valid JSON. Exceed the replay reader's size limit.
    const oversized = original + ' '.repeat(8 * 1024 * 1024);
    await writeFile(summary, oversized);
    for (const prompt of ['$code-review', 'continue']) {
      const result = await dispatchCodexNativeHook({
        hook_event_name: 'UserPromptSubmit', cwd, thread_id: sessionId,
        turn_id: 'unreadable-' + prompt, prompt,
      }, { cwd });
      assert.match(result.skillState?.transition_error ?? '', /run summary/i);
      const output = result.outputJson as { hookSpecificOutput?: { additionalContext?: string } };
      const message = output?.hookSpecificOutput?.additionalContext ?? '';
      assert.match(message, /run summary/i);
      assert.doesNotMatch(message, /continued active workflow/);
    }
    assert.equal(await readFile(path, 'utf8'), stale);
    assert.equal(await readFile(mirror, 'utf8'), skill);
    assert.ok((await readFile(summary, 'utf8')) === oversized);
  }));

  it('rejects a conflicting start and assigns an ID when inactive detail has only whitespace', () => fixture(async (cwd, dir) => {
    const path = join(dir, 'autopilot-state.json');
    const stale = { ...(await readState(path)), active: false };
    const progress = { ...scope(cwd), active: true, current_phase: 'code-review' };
    await writeFile(path, JSON.stringify(stale));
    assert.equal((await executeStateOperation('state_write', { ...progress, started_at: 'not-a-date' })).isError, true);
    assert.deepEqual(await readState(path), stale);
    await rm(join(dir, 'run-state.json'));
    await writeFile(path, JSON.stringify({ ...stale, started_at: 'not-a-date' }));
    assert.equal((await executeStateOperation('state_write', { ...progress, started_at: 'not-a-date' })).isError, true);
    assert.equal((await readState(path)).active, false);
    await writeFile(path, JSON.stringify({ ...stale, started_at: '   ' }));
    assert.ok(!(await executeStateOperation('state_write', progress)).isError);
    assert.ok(Number.isFinite(Date.parse(String((await readState(path)).started_at))));
  }));

  it('preserves the supervisor mode across conflicting nested updates', () => fixture(async (cwd, dir) => {
    const path = join(dir, 'autopilot-state.json');
    for (const mode of ['ralplan', null]) {
      const update = await executeStateOperation('state_write', { ...scope(cwd), state: { mode, iteration: 2 } });
      assert.ok(!update.isError, JSON.stringify(update.payload));
      assert.equal((await readState(path)).mode, 'autopilot');
    }
    await cancel(cwd, 'cli');
    assert.equal((await readState(path)).current_phase, 'cancelled');
  }));

  it('keeps a cancel terminal across partial, aliased and nested updates', async () => {
    for (const stop of [{ current_phase: 'cancelled' }, { currentPhase: 'canceled' }, { run_outcome: 'cancelled' }]) {
      await fixture(async (cwd, dir) => {
        const args = scope(cwd);
        const write = (update: Record<string, unknown>) => executeStateOperation('state_write', { ...args, ...update });
        assert.ok(!(await write({ active: false, ...stop })).isError);
        const path = join(dir, 'autopilot-state.json');
        const before = await readFile(path, 'utf8');
        for (const fields of [{ current_phase: 'ralplan' }, { state: { iteration: 2 } },
          { active: true, current_phase: 'ralplan' }]) {
          assert.equal((await write(fields)).isError, true);
          assert.equal(await readFile(path, 'utf8'), before);
        }
      });
    }
  });

  it('does not infer a restart from progress without active after clear', () => fixture(async (cwd, dir) => {
    const args = scope(cwd);
    await cancel(cwd, 'cli');
    assert.ok(!(await executeStateOperation('state_clear', args)).isError);
    for (const fields of [{ iteration: 2 }, { state: { currentPhase: 'ralplan' } }]) {
      assert.equal((await executeStateOperation('state_write', { ...args, ...fields })).isError, true);
      await assert.rejects(readFile(join(dir, 'autopilot-state.json')), { code: 'ENOENT' });
    }
  }));

  it('rejects a retained generation after clear even if the old summary still says active', () => fixture(async (cwd, dir) => {
    const args = scope(cwd);
    const path = join(dir, 'run-state.json');
    const prior = await readFile(path, 'utf8');
    await cancel(cwd, 'state');
    assert.ok(!(await executeStateOperation('state_clear', args)).isError);
    // Model Windows and older builds that do not refresh the summary.
    await writeFile(path, prior);
    const replay = await executeStateOperation('state_write', {
      ...args, active: true, current_phase: 'deep-interview', started_at: JSON.parse(prior).started_at, state: seed,
    });
    assert.equal(replay.isError, true);
    assert.equal(await readFile(path, 'utf8'), prior);
    await assert.rejects(readFile(join(dir, 'autopilot-state.json')), { code: 'ENOENT' });
  }));

  for (const text of ['continue', '$ralplan continue', '$autoresearch compare these examples']) {
    it(`does not republish Autopilot when cancellation wins before ${text}`, () => fixture(async (cwd, dir) => {
      let cancelled = false;
      const next = await recordSkillActivation({
        stateDir: join(cwd, '.omx', 'state'), sourceCwd: cwd,
        text, sessionId, threadId: sessionId, turnId: 'delayed',
      }, {
        beforeAutopilotLease: async () => {
          await cancel(cwd, 'cli');
          cancelled = true;
        },
      });
      assert.equal(cancelled, true);
      assert.ok(!next?.active || next.skill !== 'autopilot');
      const files = ['autopilot-state.json', 'skill-active-state.json'];
      if (supportsPinnedSummary) files.push('run-state.json');
      for (const file of files) {
        assert.equal((await readState(join(dir, file))).active, false);
      }
    }));
  }

  it('keeps an active legacy handoff when a stale completion time remains', () => fixture(async (cwd, dir) => {
    const path = join(dir, 'autopilot-state.json');
    const first = await readState(path);
    const handoff = { path: '.omx/plans/approved.md' };
    await writeFile(path, JSON.stringify({ ...first, current_phase: 'ultragoal',
      completed_at: '2000-01-01T00:00:00Z', state: { handoff_artifacts: { ralplan: handoff } } }));
    const next = await recordSkillActivation({
      stateDir: join(cwd, '.omx', 'state'), sourceCwd: cwd,
      text: 'continue', sessionId, threadId: sessionId, turnId: 'legacy',
    });
    assert.equal(next?.active, true);
    const current = await readState(path);
    assert.equal(current.started_at, first.started_at);
    assert.equal(current.current_phase, 'ultragoal');
    assert.deepEqual((current.state as { handoff_artifacts: { ralplan: unknown } }).handoff_artifacts.ralplan, handoff);
  }));

  it('respects legacy cancellation when the summary still says active', () => fixture(async (cwd, dir) => {
    const path = join(dir, 'autopilot-state.json');
    const summary = join(dir, 'run-state.json');
    const stale = JSON.stringify({ ...(await readState(path)), active: false });
    const terminal = JSON.stringify({ ...(await readState(summary)), active: true, outcome: 'cancelled' });
    await writeFile(path, stale);
    await writeFile(summary, terminal);
    const progress = await executeStateOperation('state_write', { ...scope(cwd), active: true, iteration: 2 });
    assert.equal(progress.isError, true);
    assert.equal(await readFile(path, 'utf8'), stale);
    assert.equal(await readFile(summary, 'utf8'), terminal);
  }));

  it('keeps an already active supervisor on the same run during continuation', () => fixture(async (cwd, dir) => {
    const path = join(dir, 'autopilot-state.json');
    const first = await readState(path);
    const next = await recordSkillActivation({
      stateDir: join(cwd, '.omx', 'state'), sourceCwd: cwd,
      text: 'continue', sessionId, threadId: sessionId, turnId: 'continuation',
    });
    assert.equal(next?.active, true);
    assert.equal((await readState(path)).started_at, first.started_at);
  }));
});

describe('Descriptor-backed Autopilot summary refresh', { skip: !supportsPinnedSummary }, () => {
  it('rejects a linked primary before any cancellation write or rollback', () => fixture(async (cwd, dir) => {
    const primary = join(dir, 'autopilot-state.json');
    const alias = join(cwd, 'alias');
    const original = await readFile(primary, 'utf8');
    await link(primary, alias);
    const prior = process.exitCode;
    try {
      let reachedCommit = false;
      await cancelModesForTest(cwd, [], {
        writeFailureMode: 'skill-active', afterOpen: async () => { reachedCommit = true; },
      });
      assert.equal(process.exitCode, 1);
      assert.equal(reachedCommit, false);
      assert.equal(await readFile(primary, 'utf8'), original);
      assert.equal(await readFile(alias, 'utf8'), original);
    } finally {
      process.exitCode = prior;
    }
  }));

  it('does not reactivate a cancelled supervisor with delayed progress or its previous start ID', () => fixture(async (cwd, dir) => {
    await cancel(cwd, 'cli');
    const path = join(dir, 'autopilot-state.json');
    const cancelled = await readFile(path, 'utf8');
    for (const fields of [{}, { state: { ...seed, handoff_artifacts: {} } },
      { started_at: JSON.parse(cancelled).started_at, state: seed },
      { started_at: '2000-01-01T00:00:00Z' }]) {
      const retry = await executeStateOperation('state_write', {
        ...scope(cwd), active: true,
        current_phase: 'deep-interview', ...fields,
      });
      assert.equal(retry.isError, true);
      assert.equal(await readFile(path, 'utf8'), cancelled);
    }
  }));

  it('keeps same-run cancellation evidence across an iteration-only update', () => fixture(async (cwd, dir) => {
    const path = join(dir, 'run-state.json');
    const terminal = JSON.stringify({ ...(await readState(path)), active: false,
      current_phase: 'cancelled', outcome: 'cancelled', lifecycle_outcome: 'userinterlude' });
    await writeFile(path, terminal);
    const update = await executeStateOperation('state_write', {
      ...scope(cwd), iteration: 2,
    });
    assert.ok(!update.isError);
    assert.equal((await readState(join(dir, 'autopilot-state.json'))).iteration, 2);
    assert.equal(await readFile(path, 'utf8'), terminal);
  }));

  it('distinguishes valid successor evidence from linked or contradictory primary records', () => fixture(async (cwd, dir) => {
    const path = join(dir, 'autopilot-state.json');
    const current = await readState(path);
    await rm(join(cwd, '.omx', 'state', 'skill-active-state.json'), { force: true });
    await writeFile(join(dir, 'run-state.json'), JSON.stringify({ mode: 'autopilot', active: false,
      started_at: '2099-01-01T01:02:03Z', outcome: 'cancelled' }));
    for (const kind of ['conflict', 'alias', 'current']) {
      await rm(path);
      if (kind === 'alias') {
        const target = join(cwd, 'untrusted');
        await writeFile(target, JSON.stringify(current));
        await symlink(target, path);
      } else {
        await writeFile(path, JSON.stringify(kind === 'current' ? current : {
          ...current, owner_omx_session_id: sessionId, session_id: 'other',
        }));
      }
      const stop = await dispatchCodexNativeHook({
        hook_event_name: 'Stop', cwd, session_id: sessionId, thread_id: sessionId,
        turn_id: kind, last_assistant_message: 'Still busy.',
      }, { cwd });
      assert.equal(stop.outputJson?.decision, kind === 'current' ? 'block' : undefined);
    }
  }));

  for (const method of ['keyword', 'clear and write']) {
    it(`does not let a prior cancellation suppress Stop after a new ${method} start`, () => fixture(async (cwd, dir) => {
      await cancel(cwd, 'state');
      const args = scope(cwd);
      // The next start can have an earlier wall-clock timestamp.
      const future = await executeStateOperation('state_write', {
        ...args, active: true, currentPhase: 'deep-interview', state: seed, started_at: '2099-01-01T01:02:03Z',
      });
      assert.ok(!future.isError);
      await cancel(cwd, 'state');
      assert.equal((await readState(join(dir, 'run-state.json'))).started_at, '2099-01-01T01:02:03Z');
      if (method === 'keyword') {
        const activated = await recordSkillActivation({
          stateDir: join(cwd, '.omx', 'state'), sourceCwd: cwd,
          text: '$autopilot build the next example', sessionId, threadId: sessionId,
          turnId: 'fresh', nowIso: new Date().toISOString(),
        });
        assert.equal(activated?.skill, 'autopilot');
      } else {
        assert.ok(!(await executeStateOperation('state_clear', args)).isError);
        const started = await executeStateOperation('state_write', {
          ...args, active: true, current_phase: 'deep-interview', iteration: 1,
          state: seed,
        });
        assert.ok(!started.isError, JSON.stringify(started.payload));
      }
      const current = await readState(join(dir, 'autopilot-state.json'));
      assert.equal(current.active, true);
      const run = await readState(join(dir, 'run-state.json'));
      assert.equal(run.active, true);
      assert.equal(run.started_at, current.started_at);
      // Test the session-only Stop path. An inactive root skill is a
      // separate, intentional reason to allow Stop regardless of the run.
      await rm(join(cwd, '.omx', 'state', 'skill-active-state.json'), { force: true });
      const stop = await dispatchCodexNativeHook({
        hook_event_name: 'Stop', cwd, session_id: sessionId, thread_id: sessionId,
        turn_id: 'fresh', last_assistant_message: 'Starting the next example.',
      }, { cwd });
      assert.equal(stop.outputJson?.decision, 'block');
    }));
  }

  it('can cancel even when the summary file is read-only', () => fixture(async (cwd, dir) => {
    const summary = join(dir, 'run-state.json');
    await chmod(summary, 0o444);
    const prior = process.exitCode;
    try {
      await cancel(cwd, 'cli');
      assert.equal((await readState(join(dir, 'autopilot-state.json'))).active, false);
      assert.equal((await readState(join(dir, 'skill-active-state.json'))).active, false);
      assert.equal((await readState(summary)).active, false);
    } finally {
      process.exitCode = prior;
    }
  }));

  it('finishes keyword activation when the summary is unreadable', {
    skip: process.getuid?.() === 0 || process.platform === 'win32',
  }, async () => {
    await fixture(async (cwd, dir) => {
      await cancel(cwd, 'state');
      const summary = join(dir, 'run-state.json');
      await chmod(summary, 0);
      try {
        const keyword = await recordSkillActivation({
          stateDir: join(cwd, '.omx', 'state'), sourceCwd: cwd,
          text: '$autopilot new test', sessionId, threadId: sessionId, turnId: 'new',
        });
        for (const file of ['autopilot-state.json', 'skill-active-state.json']) {
          assert.equal((await readState(join(dir, file))).active, true);
        }
        assert.equal(keyword?.active, true);
        assert.equal(typeof keyword?.run_state_warning, 'string');
      } finally {
        await chmod(summary, 0o600);
      }
      // Restore read access to the old cancellation. It must not suppress
      // the active successor when Stop relies on session-only evidence.
      assert.equal((await readState(summary)).active, false);
      await rm(join(cwd, '.omx', 'state', 'skill-active-state.json'), { force: true });
      const stop = await dispatchCodexNativeHook({
        hook_event_name: 'Stop', cwd, session_id: sessionId, thread_id: sessionId,
        turn_id: 'new', last_assistant_message: 'Working on the new task.',
      }, { cwd });
      assert.equal(stop.outputJson?.decision, 'block');
    });
  });

  it('does not claim a different terminal summary on ordinary progress', () => fixture(async (cwd, dir) => {
    const path = join(dir, 'run-state.json');
    const other = JSON.stringify({ version: 1, mode: 'autopilot', active: false,
      started_at: '2026-01-01T00:00:00Z', outcome: 'cancelled' });
    await writeFile(path, other);
    const progress = await executeStateOperation('state_write', {
      ...scope(cwd), iteration: 2,
    });
    assert.ok(!progress.isError);
    assert.equal(await readFile(path, 'utf8'), other);
    const replay = await executeStateOperation('state_write', {
      ...scope(cwd),
      active: true, current_phase: 'deep-interview', state: seed,
    });
    assert.ok(!replay.isError);
    assert.equal(await readFile(path, 'utf8'), other);
  }));

  it('replaces a legacy active summary only when its primary predecessor was cancelled', () => fixture(async (cwd, dir) => {
    const path = join(dir, 'run-state.json');
    const old = await readFile(path, 'utf8');
    await cancel(cwd, 'state');
    await writeFile(path, old);
    const start = {
      ...scope(cwd),
      active: true, current_phase: 'deep-interview', task_description: 'New run',
      state: seed,
    };
    await withSummaryFault(async () => { throw new Error('retry legacy projection'); }, async () => {
      const interrupted = await executeStateOperation('state_write', start);
      assert.equal(interrupted.isError, true);
      assert.equal(await readFile(path, 'utf8'), old);
    });
    const newRun = await executeStateOperation('state_write', start);
    assert.ok(!newRun.isError);
    const summary = await readState(path);
    assert.equal(summary.task_description, 'New run');
    assert.notEqual(summary.started_at, JSON.parse(old).started_at);
  }));

  it('isolates the test fixture and restores the caller environment', async () => {
    const outside = await mkdtemp(join(tmpdir(), 'omx-other-root-'));
    const original = process.env.OMX_TEAM_STATE_ROOT;
    try {
      process.env.OMX_TEAM_STATE_ROOT = outside;
      await fixture(async cwd => cancel(cwd, 'state'));
      assert.equal(process.env.OMX_TEAM_STATE_ROOT, outside);
      assert.deepEqual(await readdir(outside), []);
    } finally {
      if (original === undefined) delete process.env.OMX_TEAM_STATE_ROOT;
      else process.env.OMX_TEAM_STATE_ROOT = original;
      await rm(outside, { recursive: true, force: true });
    }
  });

  it('preserves a foreign summary installed during primary cancellation', () => fixture(async (cwd, dir) => {
    const path = join(dir, 'run-state.json');
    const primary = join(dir, 'autopilot-state.json');
    const newer = JSON.stringify({ version: 1, mode: 'ralplan', active: true });
    const previous = process.exitCode;
    try {
      await cancelModesForTest(cwd, [], {
        afterOpen: async () => {
          await writeFile(path + '.new', newer);
          await rename(path + '.new', path);
        },
      });
      assert.equal(process.exitCode, previous);
    } finally {
      process.exitCode = previous;
    }
    assert.equal((await readState(primary)).active, false);
    assert.equal(await readFile(path, 'utf8'), newer);
  }));

  it('rejects contradictory owners before changing any state', () => fixture(async (cwd, dir) => {
    const primary = join(dir, 'autopilot-state.json');
    const before = await readFile(primary, 'utf8');
    const wrong = { owner_omx_session_id: 'foreign' };
    for (const fields of [wrong, { state: wrong }]) {
      const result = await executeStateOperation('state_write', {
        ...scope(cwd), ...fields,
      });
      assert.equal(result.isError, true);
      assert.equal(await readFile(primary, 'utf8'), before);
    }
  }));

  it('replaces its own terminal summary on an explicit successor start', () => fixture(async (cwd, dir) => {
    await cancel(cwd, 'state');
    const nextStart = '2030-01-01T01:02:03Z';
    const result = await executeStateOperation('state_write', {
      ...scope(cwd), started_at: nextStart,
      active: true, current_phase: 'deep-interview', task_description: 'Second run', state: seed,
    });
    assert.ok(!result.isError, JSON.stringify(result.payload));
    const summary = await readState(join(dir, 'run-state.json'));
    assert.equal(summary.active, true);
    assert.equal(summary.started_at, nextStart);
    assert.equal(summary.outcome, 'continue');
    assert.equal(summary.completed_at, undefined);
    const primary = await readState(join(dir, 'autopilot-state.json'));
    assert.equal(primary.completed_at, undefined);
    assert.equal(primary.lifecycle_outcome, undefined);
    assert.equal(primary.run_outcome, 'continue');
  }));

  it('preserves a replacement summary and finishes canonical cleanup on a late refresh conflict', () => fixture(async (cwd, dir) => {
    const summary = join(dir, 'run-state.json');
    const unrelated = JSON.stringify({ version: 1, mode: 'ralplan', active: true });
    await withSummaryFault(async () => {
      await writeFile(summary + '.new', unrelated);
      await rename(summary + '.new', summary);
    }, async () => {
      const result = await executeStateOperation('state_write', {
        ...scope(cwd),
        active: false, current_phase: 'cancelled',
      });
      assert.equal(result.isError, true);
      assert.equal(await readFile(summary, 'utf8'), unrelated);
      for (const file of ['autopilot-state.json', 'skill-active-state.json']) {
        assert.equal((await readState(join(dir, file))).active, false);
      }
      assert.match(JSON.stringify(result.payload), /committed/i);
    });
  }));

  it('rejects a replayed start ID during progress and after clearing a cancelled primary', () => fixture(async (cwd, dir) => {
    const path = join(dir, 'autopilot-state.json');
    const before = await readFile(path, 'utf8');
    const args = scope(cwd);
    const replay = { ...args, active: true, current_phase: 'deep-interview', started_at: '2000-01-01T00:00:00Z' };
    assert.equal((await executeStateOperation('state_write', replay)).isError, true);
    const lateCancel = { ...replay, active: false, current_phase: 'cancelled' };
    assert.equal((await executeStateOperation('state_write', lateCancel)).isError, true);
    assert.equal((await executeStateOperation('state_write', { ...args, state: lateCancel })).isError, true);
    assert.equal(await readFile(path, 'utf8'), before);
    await cancel(cwd, 'state');
    assert.ok(!(await executeStateOperation('state_clear', args)).isError);
    const evidence = join(dir, 'run-state.json');
    const cancelled = await readFile(evidence, 'utf8');
    const original = JSON.parse(before).started_at;
    const duplicate = { ...replay, started_at: original, state: seed };
    for (const input of [duplicate, { ...args, state: { ...seed, active: true,
      current_phase: 'deep-interview', started_at: original } }]) {
      assert.equal((await executeStateOperation('state_write', input)).isError, true);
      await assert.rejects(readFile(path), { code: 'ENOENT' });
      assert.equal(await readFile(evidence, 'utf8'), cancelled);
      assert.equal((await readState(join(dir, 'skill-active-state.json'))).active, false);
    }
    assert.equal((await executeStateOperation('state_write', replay)).isError, true);
    const restart = await executeStateOperation('state_write', {
      ...args, state: { ...seed, current_phase: 'deep-interview', active: true },
    });
    assert.ok(!restart.isError, JSON.stringify(restart.payload));
    assert.equal((await readState(join(dir, 'run-state.json'))).active, true);
  }));

  it('assigns a distinct generated start even in the exact millisecond retained after clear', async t => {
    await fixture(async (cwd, dir) => {
      const args = scope(cwd);
      await cancel(cwd, 'state');
      assert.ok(!(await executeStateOperation('state_clear', args)).isError);
      const path = join(dir, 'run-state.json');
      const previous = (await readState(path)).started_at;
      assert.ok(typeof previous === 'string');
      t.mock.timers.enable({ apis: ['Date'], now: Date.parse(previous) });
      try {
        const result = await executeStateOperation('state_write', {
          ...args, active: true, current_phase: 'deep-interview', state: seed,
        });
        assert.ok(!result.isError, JSON.stringify(result.payload));
      } finally {
        t.mock.timers.reset();
      }
      const current = await readState(path);
      assert.notEqual(current.started_at, previous);
      assert.equal(current.active, true);
    });
  });

  it('refreshes progress without making a new run or modifying an unrelated root', () => fixture(async (cwd, dir) => {
    const summary = join(dir, 'run-state.json');
    const original = await readFile(summary, 'utf8');
    const root = join(cwd, '.omx', 'state', 'run-state.json');
    await writeFile(root, original);
    const result = await executeStateOperation('state_write', {
      mode: 'autopilot', active: true, current_phase: 'deep-interview', iteration: 2,
      session_id: sessionId, workingDirectory: cwd,
    });
    assert.ok(!result.isError);
    const run = await readState(summary);
    assert.equal(run.iteration, 2);
    assert.equal(run.active, true);
    assert.equal(run.started_at, JSON.parse(original).started_at);
    assert.equal(await readFile(root, 'utf8'), original);
    await rm(summary);
    await cancel(cwd, 'state');
    await assert.rejects(readFile(summary), { code: 'ENOENT' });
  }));

  it('accepts an explicit fresh seed after clear even if the old summary cannot be read', {
    skip: process.getuid?.() === 0,
  }, async () => {
    await fixture(async (cwd, dir) => {
      const args = scope(cwd);
      await cancel(cwd, 'state');
      assert.ok(!(await executeStateOperation('state_clear', args)).isError);
      const summary = join(dir, 'run-state.json');
      await chmod(summary, 0);
      try {
        const input = { ...args, active: true, current_phase: 'deep-interview' };
        assert.equal((await executeStateOperation('state_write', input)).isError, true);
        const result = await executeStateOperation('state_write', { ...input, state: seed });
        assert.equal(result.isError, true);
        assert.match(JSON.stringify(result.payload), /committed.*summary refresh failed/i);
        for (const file of ['autopilot-state.json', 'skill-active-state.json']) {
          assert.equal((await readState(join(dir, file))).active, true);
        }
      } finally {
        await chmod(summary, 0o600);
      }
      const resumed = await readState(join(dir, 'autopilot-state.json'));
      await withSummaryFault(async () => { throw new Error('publication interrupted'); }, async () => {
        const interrupted = await executeStateOperation('state_write', {
          ...args, active: true, current_phase: 'deep-interview', state: seed,
        });
        assert.equal(interrupted.isError, true);
        assert.match(JSON.stringify(interrupted.payload), /publication interrupted/);
        assert.equal((await readState(summary)).active, false);
      });
      const retry = await executeStateOperation('state_write', {
        ...args, active: true, current_phase: 'deep-interview', state: seed,
      });
      assert.ok(!retry.isError);
      const restored = await readState(summary);
      assert.equal(restored.started_at, resumed.started_at);
      assert.equal(restored.active, true);
      assert.equal((await readState(join(dir, 'autopilot-state.json'))).run_summary_retry, undefined);
    });
  });

  it('retains a retry after an initial late publication fault with a readable predecessor', () => fixture(async (cwd, dir) => {
    await cancel(cwd, 'state');
    const args = { ...scope(cwd), active: true,
      current_phase: 'deep-interview', state: seed };
    await withSummaryFault(async () => { throw new Error('late fault'); }, async () => {
      const first = await executeStateOperation('state_write', args);
      assert.equal(first.isError, true);
      assert.match(JSON.stringify(first.payload), /committed.*late fault/);
    });
    assert.ok(!(await executeStateOperation('state_write', args)).isError);
    const primary = await readState(join(dir, 'autopilot-state.json'));
    const run = await readState(join(dir, 'run-state.json'));
    assert.equal(run.started_at, primary.started_at);
    assert.equal(run.active, true);
    assert.equal(primary.run_summary_retry, undefined);
  }));

  it('refuses a retry after another terminal generation replaces the intended predecessor', () => fixture(async (cwd, dir) => {
    const args = { ...scope(cwd),
      active: true, current_phase: 'deep-interview', state: seed };
    await cancel(cwd, 'state');
    const file = join(dir, 'run-state.json');
    const replacement = JSON.stringify({ ...(await readState(file)), started_at: '2035-01-02T03:04:05Z' });
    await withSummaryFault(async () => {
      await writeFile(file + '.next', replacement);
      await rename(file + '.next', file);
    }, async () => {
      assert.equal((await executeStateOperation('state_write', args)).isError, true);
    });
    const retry = await executeStateOperation('state_write', args);
    assert.equal(retry.isError, true);
    assert.match(JSON.stringify(retry.payload), /replaced before recovery/);
    assert.equal(await readFile(file, 'utf8'), replacement);
    const progress = await executeStateOperation('state_write', {
      ...scope(cwd), iteration: 2,
    });
    assert.ok(!progress.isError, JSON.stringify(progress.payload));
    assert.equal((await readState(join(dir, 'autopilot-state.json'))).iteration, 2);
    assert.equal(await readFile(file, 'utf8'), replacement);
    const path = join(dir, 'autopilot-state.json');
    await writeFile(path, JSON.stringify({ ...(await readState(path)), active: false }));
    const repair = await executeStateOperation('state_write', { ...scope(cwd), active: true, iteration: 3 });
    assert.ok(!repair.isError, JSON.stringify(repair.payload));
    assert.equal((await readState(path)).iteration, 3);
    assert.equal(await readFile(file, 'utf8'), replacement);
  }));

  it('rolls back primary cancellation before touching the summary on a skill write failure', () => fixture(async (cwd, dir) => {
    const files = ['autopilot-state.json', 'run-state.json', 'skill-active-state.json'];
    const snapshot = () => Promise.all(files.map(file => readFile(join(dir, file), 'utf8')));
    const before = await snapshot();
    const previous = process.exitCode;
    try {
      await cancelModesForTest(cwd, [], { writeFailureMode: 'skill-active' });
      assert.equal(process.exitCode, 1);
    } finally {
      process.exitCode = previous;
    }
    assert.deepEqual(await snapshot(), before);
  }));

  for (const route of ['state', 'cli'] as const) {
    it(`${route} cancellation leaves a matching terminal run in the exact session`, () => fixture(async (cwd, dir) => {
      const other = join(dir, '..', 'unrelated');
      await mkdir(other);
      const original = await readFile(join(dir, 'run-state.json'), 'utf8');
      await writeFile(join(other, 'run-state.json'), original);
      await cancel(cwd, route);
      const mode = await readState(join(dir, 'autopilot-state.json'));
      const run = await readState(join(dir, 'run-state.json'));
      assert.equal(mode.active, false);
      assert.equal(mode.run_outcome, 'cancelled');
      assert.equal(run.active, false);
      assert.equal(run.current_phase, 'cancelled');
      assert.equal(run.outcome, 'cancelled');
      assert.equal(run.lifecycle_outcome, 'userinterlude');
      assert.equal(run.started_at, JSON.parse(original).started_at);
      assert.equal(run.completed_at, mode.completed_at);
      assert.equal(await readFile(join(other, 'run-state.json'), 'utf8'), original);
    }));

    it(`${route} leaves another run and links alone`, async () => {
      for (const variant of ['foreign-mode', 'foreign-owner', 'other-start', 'hardlink', 'symlink']) {
        await fixture(async (cwd, dir) => {
          const path = join(dir, 'run-state.json');
          const original = await readState(path);
          if (variant === 'foreign-mode') original.mode = 'ralplan';
          if (variant === 'foreign-owner') original.owner_omx_session_id = 'someone-else';
          if (variant === 'other-start') original.started_at = '2026-01-01T00:00:00Z';
          const bytes = JSON.stringify(original);
          const target = join(cwd, 'untouched');
          await writeFile(target, bytes);
          await rm(path);
          if (variant === 'symlink') await symlink(target, path);
          else if (variant === 'hardlink') await link(target, path);
          else await writeFile(path, bytes);
          const initial = await lstat(path);
          await cancel(cwd, route);
          const final = await lstat(path);
          assert.deepEqual([final.dev, final.ino, final.nlink, final.isSymbolicLink()],
            [initial.dev, initial.ino, initial.nlink, initial.isSymbolicLink()]);
          assert.equal(await readFile(target, 'utf8'), bytes);
          assert.equal(await readFile(path, 'utf8'), bytes);
          assert.equal((await readState(join(dir, 'autopilot-state.json'))).active, false);
          if (variant === 'other-start') {
            const primary = join(dir, 'autopilot-state.json');
            const before = await readFile(primary, 'utf8');
            const repeat = { active: false, current_phase: 'cancelled', started_at: original.started_at };
            for (const fields of [repeat, { state: repeat }]) {
              const result = await executeStateOperation('state_write', {
                ...scope(cwd), ...fields,
              });
              assert.equal(result.isError, true);
              assert.equal(await readFile(primary, 'utf8'), before);
              assert.equal(await readFile(path, 'utf8'), bytes);
            }
          }
        });
      }
    });
  }
});
