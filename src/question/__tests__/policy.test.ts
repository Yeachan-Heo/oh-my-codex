import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { AUTOPILOT_DEEP_INTERVIEW_QUESTION_OWNER_ENV } from '../autopilot-wait.js';
import { readFile } from 'node:fs/promises';
import { evaluateQuestionPolicy } from '../policy.js';
import { readQuestionEvents } from '../events.js';
import { createQuestionRecord, submitQuestionAnswerById } from '../state.js';

const tempDirs: string[] = [];
const originalOmxRoot = process.env.OMX_ROOT;
const originalOmxStateRoot = process.env.OMX_STATE_ROOT;
const originalOmxTeamStateRoot = process.env.OMX_TEAM_STATE_ROOT;

async function makeRepo(): Promise<string> {
  const cwd = await mkdtemp(join(tmpdir(), 'omx-question-policy-'));
  tempDirs.push(cwd);
  process.env.OMX_ROOT = cwd;
  delete process.env.OMX_STATE_ROOT;
  delete process.env.OMX_TEAM_STATE_ROOT;
  await mkdir(join(cwd, '.omx', 'state'), { recursive: true });
  return cwd;
}

after(async () => {
  if (originalOmxRoot === undefined) delete process.env.OMX_ROOT;
  else process.env.OMX_ROOT = originalOmxRoot;
  if (originalOmxStateRoot === undefined) delete process.env.OMX_STATE_ROOT;
  else process.env.OMX_STATE_ROOT = originalOmxStateRoot;
  if (originalOmxTeamStateRoot === undefined) delete process.env.OMX_TEAM_STATE_ROOT;
  else process.env.OMX_TEAM_STATE_ROOT = originalOmxTeamStateRoot;
  await Promise.all(tempDirs.splice(0).map((dir) => import('node:fs/promises').then(({ rm }) => rm(dir, { recursive: true, force: true }))));
});

describe('evaluateQuestionPolicy', { concurrency: false }, () => {
  it('allows non-team leader sessions with no blocked modes', { concurrency: false }, async () => {
    const cwd = await makeRepo();
    await writeFile(join(cwd, '.omx', 'state', 'session.json'), JSON.stringify({ session_id: 'sess-1' }));
    const result = await evaluateQuestionPolicy({ cwd, explicitSessionId: 'sess-1', env: { ...process.env, OMX_TEAM_WORKER: '' } });
    assert.equal(result.allowed, true);
  });

  it('blocks worker contexts immediately', { concurrency: false }, async () => {
    const cwd = await makeRepo();
    const result = await evaluateQuestionPolicy({ cwd, explicitSessionId: 'sess-1', env: { ...process.env, OMX_TEAM_WORKER: 'demo/worker-1' } });
    assert.equal(result.allowed, false);
    assert.equal(result.code, 'worker_blocked');
    assert.equal(result.fallbackAllowed, false);
  });

  it('blocks canonical active team ownership for the current session', { concurrency: false }, async () => {
    const cwd = await makeRepo();
    const teamRoot = join(cwd, '.omx', 'state', 'team', 'alpha');
    await mkdir(teamRoot, { recursive: true });
    await writeFile(join(teamRoot, 'manifest.v2.json'), JSON.stringify({
      schema_version: 2,
      name: 'alpha',
      task: 'demo',
      leader: { session_id: 'sess-team', worker_id: 'leader-fixed', role: 'coordinator' },
      policy: { display_mode: 'auto', worker_launch_mode: 'interactive', dispatch_mode: 'hook_preferred_with_fallback', dispatch_ack_timeout_ms: 2000 },
      governance: { approvals: 'leader', merge_strategy: 'sequential' },
      lifecycle_profile: 'default',
      permissions_snapshot: { sandbox_mode: 'workspace-write', approval_policy: 'never' },
      tmux_session: 'alpha:0',
      worker_count: 1,
      workers: [],
      next_task_id: 1,
      created_at: new Date().toISOString(),
      leader_pane_id: null,
      hud_pane_id: null,
      resize_hook_name: null,
      resize_hook_target: null,
    }));
    await writeFile(join(teamRoot, 'phase.json'), JSON.stringify({ current_phase: 'team-exec', max_fix_attempts: 3, current_fix_attempt: 0, transitions: [], updated_at: new Date().toISOString() }));
    await writeFile(join(cwd, '.omx', 'state', 'session.json'), JSON.stringify({ session_id: 'sess-team' }));
    const result = await evaluateQuestionPolicy({ cwd, explicitSessionId: 'sess-team', env: { ...process.env, OMX_TEAM_WORKER: '' } });
    assert.equal(result.allowed, false);
    assert.equal(result.code, 'team_blocked');
    assert.equal(result.fallbackAllowed, false);
  });

  it('blocks active execution-like workflows for the current session', { concurrency: false }, async () => {
    const cwd = await makeRepo();
    const sessionDir = join(cwd, '.omx', 'state', 'sessions', 'sess-ralph');
    await mkdir(sessionDir, { recursive: true });
    await writeFile(join(sessionDir, 'ralph-state.json'), JSON.stringify({ mode: 'ralph', active: true }));
    await writeFile(join(cwd, '.omx', 'state', 'session.json'), JSON.stringify({ session_id: 'sess-ralph' }));
    const result = await evaluateQuestionPolicy({ cwd, explicitSessionId: 'sess-ralph', env: { ...process.env, OMX_TEAM_WORKER: '' } });
    assert.equal(result.allowed, false);
    assert.equal(result.code, 'active_execution_mode_blocked');
    assert.equal(result.fallbackAllowed, false);
  });

  it('does not falsely block from another session team state', { concurrency: false }, async () => {
    const cwd = await makeRepo();
    const teamRoot = join(cwd, '.omx', 'state', 'team', 'beta');
    await mkdir(teamRoot, { recursive: true });
    await writeFile(join(teamRoot, 'manifest.v2.json'), JSON.stringify({
      schema_version: 2,
      name: 'beta',
      task: 'demo',
      leader: { session_id: 'sess-other', worker_id: 'leader-fixed', role: 'coordinator' },
      policy: { display_mode: 'auto', worker_launch_mode: 'interactive', dispatch_mode: 'hook_preferred_with_fallback', dispatch_ack_timeout_ms: 2000 },
      governance: { approvals: 'leader', merge_strategy: 'sequential' },
      lifecycle_profile: 'default',
      permissions_snapshot: { sandbox_mode: 'workspace-write', approval_policy: 'never' },
      tmux_session: 'beta:0',
      worker_count: 1,
      workers: [],
      next_task_id: 1,
      created_at: new Date().toISOString(),
      leader_pane_id: null,
      hud_pane_id: null,
      resize_hook_name: null,
      resize_hook_target: null,
    }));
    await writeFile(join(teamRoot, 'phase.json'), JSON.stringify({ current_phase: 'team-exec', max_fix_attempts: 3, current_fix_attempt: 0, transitions: [], updated_at: new Date().toISOString() }));
    const result = await evaluateQuestionPolicy({ cwd, explicitSessionId: 'sess-main', env: { ...process.env, OMX_TEAM_WORKER: '' } });
    assert.equal(result.allowed, true);
  });

  it('allows deep-interview state when no execution-like workflow is active', { concurrency: false }, async () => {
    const cwd = await makeRepo();
    const sessionDir = join(cwd, '.omx', 'state', 'sessions', 'sess-di');
    await mkdir(sessionDir, { recursive: true });
    await writeFile(join(sessionDir, 'deep-interview-state.json'), JSON.stringify({ mode: 'deep-interview', active: true }));
    const result = await evaluateQuestionPolicy({ cwd, explicitSessionId: 'sess-di', env: { ...process.env, OMX_TEAM_WORKER: '' } });
    assert.equal(result.allowed, true);
    assert.equal(result.fallbackAllowed, true);
  });
});

describe('evaluateQuestionPolicy autopilot deep-interview wait', { concurrency: false }, () => {
  it('allows a deep-interview question to start while autopilot is in its deep-interview phase', { concurrency: false }, async () => {
    const cwd = await makeRepo();
    const sessionDir = join(cwd, '.omx', 'state', 'sessions', 'sess-auto-start');
    await mkdir(sessionDir, { recursive: true });
    await writeFile(join(sessionDir, 'autopilot-state.json'), JSON.stringify({
      mode: 'autopilot',
      active: true,
      current_phase: 'deep-interview',
    }, null, 2));
    await writeFile(join(sessionDir, 'skill-active-state.json'), JSON.stringify({
      active: true,
      skill: 'autopilot',
      phase: 'deep-interview',
      active_skills: [{ skill: 'autopilot', phase: 'deep-interview', active: true, session_id: 'sess-auto-start' }],
      session_id: 'sess-auto-start',
    }, null, 2));

    const allowed = await evaluateQuestionPolicy({
      cwd,
      explicitSessionId: 'sess-auto-start',
      questionSource: 'deep-interview',
      env: { ...process.env, OMX_TEAM_WORKER: '' },
    });
    assert.equal(allowed.allowed, true);

    const unrelatedSource = await evaluateQuestionPolicy({
      cwd,
      explicitSessionId: 'sess-auto-start',
      questionSource: 'implementation',
      env: { ...process.env, OMX_TEAM_WORKER: '' },
    });
    assert.equal(unrelatedSource.allowed, false);
    assert.equal(unrelatedSource.code, 'active_execution_mode_blocked');
  });

  it('blocks duplicate deep-interview questions while autopilot is already waiting', { concurrency: false }, async () => {
    const cwd = await makeRepo();
    const sessionDir = join(cwd, '.omx', 'state', 'sessions', 'sess-auto');
    await mkdir(sessionDir, { recursive: true });
    await writeFile(join(sessionDir, 'autopilot-state.json'), JSON.stringify({
      mode: 'autopilot',
      active: true,
      current_phase: 'waiting-for-user',
      run_outcome: 'blocked_on_user',
      lifecycle_outcome: 'askuserQuestion',
      state: {
        deep_interview_question: {
          status: 'waiting_for_user',
          source: 'omx-question',
          obligation_id: 'obligation-1',
          previous_phase: 'deep-interview',
        },
      },
    }, null, 2));
    await writeFile(join(sessionDir, 'skill-active-state.json'), JSON.stringify({
      active: true,
      skill: 'autopilot',
      phase: 'deep-interview',
      active_skills: [{ skill: 'autopilot', phase: 'deep-interview', active: true, session_id: 'sess-auto' }],
      session_id: 'sess-auto',
    }, null, 2));

    await writeFile(join(cwd, '.omx', 'state', 'session.json'), JSON.stringify({ session_id: 'sess-auto' }));
    const duplicateQuestion = await evaluateQuestionPolicy({
      cwd,
      explicitSessionId: 'sess-auto',
      questionSource: 'deep-interview',
      env: { ...process.env, OMX_TEAM_WORKER: '' },
    });
    assert.equal(duplicateQuestion.allowed, false);
    assert.equal(duplicateQuestion.code, 'active_execution_mode_blocked');

    const owningQuestion = await evaluateQuestionPolicy({
      cwd,
      explicitSessionId: 'sess-auto',
      questionSource: 'deep-interview',
      env: {
        ...process.env,
        OMX_TEAM_WORKER: '',
        [AUTOPILOT_DEEP_INTERVIEW_QUESTION_OWNER_ENV]: 'obligation-1',
      },
    });
    assert.equal(owningQuestion.allowed, true);

    const wrongOwnerQuestion = await evaluateQuestionPolicy({
      cwd,
      explicitSessionId: 'sess-auto',
      questionSource: 'deep-interview',
      env: {
        ...process.env,
        OMX_TEAM_WORKER: '',
        [AUTOPILOT_DEEP_INTERVIEW_QUESTION_OWNER_ENV]: 'obligation-other',
      },
    });
    assert.equal(wrongOwnerQuestion.allowed, false);
    assert.equal(wrongOwnerQuestion.code, 'active_execution_mode_blocked');

    const unrelatedSource = await evaluateQuestionPolicy({
      cwd,
      explicitSessionId: 'sess-auto',
      questionSource: 'implementation',
      env: { ...process.env, OMX_TEAM_WORKER: '' },
    });
    assert.equal(unrelatedSource.allowed, false);
    assert.equal(unrelatedSource.code, 'active_execution_mode_blocked');

    await writeFile(join(sessionDir, 'ralph-state.json'), JSON.stringify({ mode: 'ralph', active: true }));
    const unrelatedMode = await evaluateQuestionPolicy({
      cwd,
      explicitSessionId: 'sess-auto',
      questionSource: 'deep-interview',
      env: { ...process.env, OMX_TEAM_WORKER: '' },
    });
    assert.equal(unrelatedMode.allowed, false);
    assert.equal(unrelatedMode.code, 'active_execution_mode_blocked');
  });

  it('rejects malformed autopilot waits that are not for the deep-interview child phase', { concurrency: false }, async () => {
    const cwd = await makeRepo();
    const sessionDir = join(cwd, '.omx', 'state', 'sessions', 'sess-auto-ralplan-wait');
    await mkdir(sessionDir, { recursive: true });
    await writeFile(join(sessionDir, 'autopilot-state.json'), JSON.stringify({
      mode: 'autopilot',
      active: true,
      current_phase: 'waiting-for-user',
      run_outcome: 'blocked_on_user',
      lifecycle_outcome: 'askuserQuestion',
      state: {
        deep_interview_question: {
          status: 'waiting_for_user',
          source: 'omx-question',
          obligation_id: 'obligation-ralplan',
          previous_phase: 'ralplan',
        },
      },
    }, null, 2));
    await writeFile(join(sessionDir, 'skill-active-state.json'), JSON.stringify({
      active: true,
      skill: 'autopilot',
      phase: 'ralplan',
      active_skills: [{ skill: 'autopilot', phase: 'ralplan', active: true, session_id: 'sess-auto-ralplan-wait' }],
      session_id: 'sess-auto-ralplan-wait',
    }, null, 2));

    const result = await evaluateQuestionPolicy({
      cwd,
      explicitSessionId: 'sess-auto-ralplan-wait',
      questionSource: 'deep-interview',
      env: { ...process.env, OMX_TEAM_WORKER: '' },
    });

    assert.equal(result.allowed, false);
    assert.equal(result.code, 'active_execution_mode_blocked');
  });

  it('reconciles an answered deep-interview question and resolves stale autopilot wait before rejecting retries', { concurrency: false }, async () => {
    const cwd = await makeRepo();
    const sessionId = 'sess-reconcile';
    const sessionDir = join(cwd, '.omx', 'state', 'sessions', sessionId);
    await mkdir(sessionDir, { recursive: true });
    const requestedAt = '2027-01-02T10:00:00.000Z';
    await writeFile(join(sessionDir, 'autopilot-state.json'), JSON.stringify({
      mode: 'autopilot',
      active: true,
      current_phase: 'waiting-for-user',
      run_outcome: 'blocked_on_user',
      lifecycle_outcome: 'askuserQuestion',
      state: {
        deep_interview_question: {
          status: 'waiting_for_user',
          source: 'omx-question',
          obligation_id: 'obligation-stale-1',
          previous_phase: 'deep-interview',
          requested_at: requestedAt,
        },
      },
    }));
    await writeFile(join(sessionDir, 'deep-interview-state.json'), JSON.stringify({
      active: false,
      question_enforcement: {
        obligation_id: 'obligation-stale-1',
        source: 'omx-question',
        status: 'pending',
        lifecycle_outcome: 'askuserQuestion',
        requested_at: requestedAt,
      },
    }));

    // Simulate an answered question record whose process was interrupted before resolving the wait or emitting the answer event.
    const created = await createQuestionRecord(
      cwd,
      {
        question: 'Which database should we target?',
        options: [{ label: 'SQLite', value: 'sqlite' }],
        source: 'deep-interview',
        allow_other: false,
        other_label: 'Other',
        multi_select: false,
      },
      sessionId,
      new Date('2027-01-02T10:00:05.000Z'),
      { emitEvent: true },
    );
    await submitQuestionAnswerById(
      cwd,
      created.record.question_id,
      { answer: { kind: 'option', value: 'sqlite', selected_labels: ['SQLite'], selected_values: ['sqlite'] } },
      { sessionId },
    );
    // Remove the answer event to mirror an interrupted answer flow that left only the creation event.
    const eventsPath = join(cwd, '.omx', 'state', 'question-events.jsonl');
    const rawEvents = (await readFile(eventsPath, 'utf-8')).split(/\r?\n/).filter((line) => line && !line.includes('question-answered'));
    await writeFile(eventsPath, `${rawEvents.join('\n')}\n`);

    const decision = await evaluateQuestionPolicy({
      cwd,
      explicitSessionId: sessionId,
      questionSource: 'deep-interview',
      env: { ...process.env, OMX_TEAM_WORKER: '' },
    });
    assert.equal(decision.allowed, true);

    const autopilotState = JSON.parse(await readFile(join(sessionDir, 'autopilot-state.json'), 'utf-8'));
    assert.equal(autopilotState.current_phase, 'deep-interview');
    assert.equal(autopilotState.state.deep_interview_question.status, 'satisfied');
    assert.equal(autopilotState.state.deep_interview_question.question_id, created.record.question_id);

    const deepInterviewState = JSON.parse(await readFile(join(sessionDir, 'deep-interview-state.json'), 'utf-8'));
    assert.equal(deepInterviewState.question_enforcement.status, 'satisfied');
    assert.equal(deepInterviewState.question_enforcement.question_id, created.record.question_id);

    const events = await readQuestionEvents(cwd);
    const answeredEvents = events.filter((e) => e.type === 'question-answered' && e.question_id === created.record.question_id);
    assert.equal(answeredEvents.length, 1);
  });

  it('keeps duplicate protection and returns actionable error when pending wait has no matching answered record', { concurrency: false }, async () => {
    const cwd = await makeRepo();
    const sessionId = 'sess-still-pending';
    const sessionDir = join(cwd, '.omx', 'state', 'sessions', sessionId);
    await mkdir(sessionDir, { recursive: true });
    await writeFile(join(sessionDir, 'autopilot-state.json'), JSON.stringify({
      mode: 'autopilot',
      active: true,
      current_phase: 'waiting-for-user',
      run_outcome: 'blocked_on_user',
      lifecycle_outcome: 'askuserQuestion',
      state: {
        deep_interview_question: {
          status: 'waiting_for_user',
          source: 'omx-question',
          obligation_id: 'obligation-live-1',
          previous_phase: 'deep-interview',
          requested_at: '2027-01-02T11:00:00.000Z',
        },
      },
    }));
    // An older answered record from before requested_at must not satisfy the newer wait.
    const earlier = await createQuestionRecord(
      cwd,
      {
        question: 'Earlier question?',
        options: [{ label: 'Yes', value: 'yes' }],
        source: 'deep-interview',
        allow_other: false,
        other_label: 'Other',
        multi_select: false,
      },
      sessionId,
      new Date('2027-01-02T10:00:00.000Z'),
    );
    await submitQuestionAnswerById(
      cwd,
      earlier.record.question_id,
      { answer: { kind: 'option', value: 'yes', selected_labels: ['Yes'], selected_values: ['yes'] } },
      { sessionId },
    );

    const decision = await evaluateQuestionPolicy({
      cwd,
      explicitSessionId: sessionId,
      questionSource: 'deep-interview',
      env: { ...process.env, OMX_TEAM_WORKER: '' },
    });
    assert.equal(decision.allowed, false);
    assert.equal(decision.code, 'active_execution_mode_blocked');
    assert.match(decision.message ?? '', /obligation-live-1/);
    assert.doesNotMatch(decision.message ?? '', /OMX_AUTOPILOT_DEEP_INTERVIEW_QUESTION_OBLIGATION_ID/);
  });

  it('reconciles stale wait even when matching owner obligation ID is set in env', { concurrency: false }, async () => {
    const cwd = await makeRepo();
    const sessionId = 'sess-reconcile-owner';
    const sessionDir = join(cwd, '.omx', 'state', 'sessions', sessionId);
    await mkdir(sessionDir, { recursive: true });
    await writeFile(join(sessionDir, 'autopilot-state.json'), JSON.stringify({
      mode: 'autopilot',
      active: true,
      current_phase: 'waiting-for-user',
      run_outcome: 'blocked_on_user',
      lifecycle_outcome: 'askuserQuestion',
      state: {
        deep_interview_question: {
          status: 'waiting_for_user',
          source: 'omx-question',
          obligation_id: 'obligation-owner-1',
          previous_phase: 'deep-interview',
          requested_at: '2027-01-02T10:00:00.000Z',
        },
      },
    }));
    const created = await createQuestionRecord(
      cwd,
      {
        question: 'Choose a database?',
        options: [{ label: 'Postgres', value: 'postgres' }],
        source: 'deep-interview',
        allow_other: false,
        other_label: 'Other',
        multi_select: false,
      },
      sessionId,
      new Date('2027-01-02T10:01:00.000Z'),
    );
    await submitQuestionAnswerById(
      cwd,
      created.record.question_id,
      { answer: { kind: 'option', value: 'postgres', selected_labels: ['Postgres'], selected_values: ['postgres'] } },
      { sessionId },
    );
    const eventsPath = join(cwd, '.omx', 'state', 'question-events.jsonl');
    const rawEvents = (await readFile(eventsPath, 'utf-8')).split(/\r?\n/).filter((line) => line && !line.includes('question-answered'));
    await writeFile(eventsPath, `${rawEvents.join('\n')}\n`);

    const decision = await evaluateQuestionPolicy({
      cwd,
      explicitSessionId: sessionId,
      questionSource: 'deep-interview',
      env: {
        ...process.env,
        OMX_TEAM_WORKER: '',
        [AUTOPILOT_DEEP_INTERVIEW_QUESTION_OWNER_ENV]: 'obligation-owner-1',
      },
    });
    assert.equal(decision.allowed, true);

    const autopilotState = JSON.parse(await readFile(join(sessionDir, 'autopilot-state.json'), 'utf-8'));
    assert.equal(autopilotState.state.deep_interview_question.status, 'satisfied');

    const events = await readQuestionEvents(cwd);
    const answeredEvents = events.filter((e) => e.type === 'question-answered' && e.question_id === created.record.question_id);
    assert.equal(answeredEvents.length, 1);
  });

  it('includes open question ID without leaking owner env var when question is still open', { concurrency: false }, async () => {
    const cwd = await makeRepo();
    const sessionId = 'sess-open-question';
    const sessionDir = join(cwd, '.omx', 'state', 'sessions', sessionId);
    await mkdir(sessionDir, { recursive: true });
    await writeFile(join(sessionDir, 'autopilot-state.json'), JSON.stringify({
      mode: 'autopilot',
      active: true,
      current_phase: 'waiting-for-user',
      run_outcome: 'blocked_on_user',
      lifecycle_outcome: 'askuserQuestion',
      state: {
        deep_interview_question: {
          status: 'waiting_for_user',
          source: 'omx-question',
          obligation_id: 'obligation-open-1',
          previous_phase: 'deep-interview',
          requested_at: '2027-01-02T11:00:00.000Z',
        },
      },
    }));
    const open = await createQuestionRecord(
      cwd,
      {
        question: 'Still waiting?',
        options: [{ label: 'Yes', value: 'yes' }],
        source: 'deep-interview',
        allow_other: false,
        other_label: 'Other',
        multi_select: false,
      },
      sessionId,
      new Date('2027-01-02T11:00:30.000Z'),
    );

    const decision = await evaluateQuestionPolicy({
      cwd,
      explicitSessionId: sessionId,
      questionSource: 'deep-interview',
      env: { ...process.env, OMX_TEAM_WORKER: '' },
    });
    assert.equal(decision.allowed, false);
    assert.equal(decision.code, 'active_execution_mode_blocked');
    assert.match(decision.message ?? '', /obligation-open-1/);
    assert.match(decision.message ?? '', new RegExp(open.record.question_id));
    assert.match(decision.message ?? '', /user still needs to answer the open question/);
    assert.doesNotMatch(decision.message ?? '', /--answer-question-id/);
    assert.doesNotMatch(decision.message ?? '', /OMX_AUTOPILOT_DEEP_INTERVIEW_QUESTION_OBLIGATION_ID/);
  });

  it('ignores open questions created before pending wait requested_at', { concurrency: false }, async () => {
    const cwd = await makeRepo();
    const sessionId = 'sess-older-open-question';
    const sessionDir = join(cwd, '.omx', 'state', 'sessions', sessionId);
    await mkdir(sessionDir, { recursive: true });
    await writeFile(join(sessionDir, 'autopilot-state.json'), JSON.stringify({
      mode: 'autopilot',
      active: true,
      current_phase: 'waiting-for-user',
      run_outcome: 'blocked_on_user',
      lifecycle_outcome: 'askuserQuestion',
      state: {
        deep_interview_question: {
          status: 'waiting_for_user',
          source: 'omx-question',
          obligation_id: 'obligation-new-10am',
          previous_phase: 'deep-interview',
          requested_at: '2027-01-02T10:00:00.000Z',
        },
      },
    }));
    const earlierOpen = await createQuestionRecord(
      cwd,
      {
        question: 'Older open question from 09:00?',
        options: [{ label: 'Yes', value: 'yes' }],
        source: 'deep-interview',
        allow_other: false,
        other_label: 'Other',
        multi_select: false,
      },
      sessionId,
      new Date('2027-01-02T09:00:00.000Z'),
    );

    const decision = await evaluateQuestionPolicy({
      cwd,
      explicitSessionId: sessionId,
      questionSource: 'deep-interview',
      env: { ...process.env, OMX_TEAM_WORKER: '' },
    });
    assert.equal(decision.allowed, false);
    assert.equal(decision.code, 'active_execution_mode_blocked');
    assert.match(decision.message ?? '', /obligation-new-10am/);
    assert.doesNotMatch(decision.message ?? '', new RegExp(earlierOpen.record.question_id));
  });

  it('stays blocked when pending wait lacks requested_at and has no exact question_id', { concurrency: false }, async () => {
    const cwd = await makeRepo();
    const sessionId = 'sess-missing-requested-at';
    const sessionDir = join(cwd, '.omx', 'state', 'sessions', sessionId);
    await mkdir(sessionDir, { recursive: true });
    await writeFile(join(sessionDir, 'autopilot-state.json'), JSON.stringify({
      mode: 'autopilot',
      active: true,
      current_phase: 'waiting-for-user',
      run_outcome: 'blocked_on_user',
      lifecycle_outcome: 'askuserQuestion',
      state: {
        deep_interview_question: {
          status: 'waiting_for_user',
          source: 'omx-question',
          obligation_id: 'obligation-no-ts',
          previous_phase: 'deep-interview',
        },
      },
    }));
    const olderAnswered = await createQuestionRecord(
      cwd,
      {
        question: 'Previous session question?',
        options: [{ label: 'Yes', value: 'yes' }],
        source: 'deep-interview',
        allow_other: false,
        other_label: 'Other',
        multi_select: false,
      },
      sessionId,
      new Date('2027-01-02T08:00:00.000Z'),
    );
    await submitQuestionAnswerById(
      cwd,
      olderAnswered.record.question_id,
      { answer: { kind: 'option', value: 'yes', selected_labels: ['Yes'], selected_values: ['yes'] } },
      { sessionId },
    );

    const decision = await evaluateQuestionPolicy({
      cwd,
      explicitSessionId: sessionId,
      questionSource: 'deep-interview',
      env: { ...process.env, OMX_TEAM_WORKER: '' },
    });
    assert.equal(decision.allowed, false);
    assert.equal(decision.code, 'active_execution_mode_blocked');
    assert.match(decision.message ?? '', /obligation-no-ts/);
  });
});
