import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { ralplanCommand } from '../../cli/ralplan.js';
import { writeSessionStart } from '../../hooks/session.js';
import { cancelMode, updateModeState } from '../../modes/base.js';
import { executeStateOperation } from '../../state/operations.js';
import { activateOrResumeRalplanAdvisory } from '../../ralplan/advisory-activation.js';
import { cancelRalplanConsensus } from '../../ralplan/runtime.js';
import {
  readSubagentTrackingState,
  recordRalplanDispatchDecision,
  recordSubagentTurnForSession,
} from '../../subagents/tracker.js';
import { dispatchCodexNativeHook } from '../codex-native-hook.js';

const CANONICAL_SESSION = 'omx-issue-5001-ralplan-session';
const NATIVE_ROOT = 'codex-issue-5001-root';
const ARCHITECT_A = 'codex-issue-5001-architect-a';
const ARCHITECT_B = 'codex-issue-5001-architect-b';
const ARCHITECT_C = 'codex-issue-5001-architect-c';
const CRITIC_A = 'codex-issue-5001-critic-a';
const CRITIC_B = 'codex-issue-5001-critic-b';
const UNRELATED_ARCHITECT = 'codex-issue-5001-unrelated-architect';

type ReviewerRole = 'architect' | 'critic';

async function writeAgentTranscript(
  cwd: string,
  childId: string,
  filename: string,
  role: ReviewerRole = 'architect',
): Promise<string> {
  const transcriptPath = join(cwd, filename);
  await writeFile(
    transcriptPath,
    `${JSON.stringify({
      type: 'session_meta',
      payload: {
        id: childId,
        session_id: NATIVE_ROOT,
        source: {
          subagent: {
            thread_spawn: {
              parent_thread_id: NATIVE_ROOT,
              agent_nickname: role === 'architect' ? 'Architect' : 'Critic',
              agent_role: role,
            },
          },
        },
      },
    })}\n`,
  );
  return transcriptPath;
}

async function readRalplanState(cwd: string): Promise<Record<string, unknown>> {
  return JSON.parse(
    await readFile(join(cwd, '.omx', 'state', 'sessions', CANONICAL_SESSION, 'ralplan-state.json'), 'utf8'),
  ) as Record<string, unknown>;
}

function dispatchDecisions(state: Awaited<ReturnType<typeof readSubagentTrackingState>>): Record<string, unknown>[] {
  return (state.sessions[CANONICAL_SESSION]?.ralplan_dispatch?.decisions ?? []) as unknown as Record<string, unknown>[];
}

describe('#5001 native Ralplan reviewer replacement handoff enforcement', () => {
  let cwd: string;
  const originalEnv = {
    OMX_ROOT: process.env.OMX_ROOT,
    OMX_STATE_ROOT: process.env.OMX_STATE_ROOT,
    OMX_TEAM_STATE_ROOT: process.env.OMX_TEAM_STATE_ROOT,
    OMX_SESSION_ID: process.env.OMX_SESSION_ID,
    CODEX_HOME: process.env.CODEX_HOME,
  };

  beforeEach(async () => {
    cwd = await mkdtemp(join(tmpdir(), 'omx-issue-5001-native-ralplan-'));
    process.env.OMX_ROOT = cwd;
    delete process.env.OMX_STATE_ROOT;
    delete process.env.OMX_TEAM_STATE_ROOT;
    delete process.env.OMX_SESSION_ID;
    process.env.CODEX_HOME = join(cwd, 'codex-home');
    await mkdir(process.env.CODEX_HOME, { recursive: true });
  });

  afterEach(async () => {
    for (const [key, value] of Object.entries(originalEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await rm(cwd, { recursive: true, force: true });
  });

  async function setupRalplanFixture(): Promise<void> {
    await writeSessionStart(cwd, CANONICAL_SESSION, {
      nativeSessionId: NATIVE_ROOT,
      pid: process.pid,
    });
    const stdout: string[] = [];
    const stderr: string[] = [];
    await ralplanCommand(
      ['start', '--task', 'native ralplan reviewer replacement handoff', '--session', CANONICAL_SESSION, '--json'],
      {
        cwd: () => cwd,
        stdout: (line) => stdout.push(line),
        stderr: (line) => stderr.push(line),
      },
    );
    assert.equal(stderr.length, 0);
  }

  async function spawnReviewer(role: ReviewerRole, prompt: string, toolUseId: string): Promise<void> {
    const result = await dispatchCodexNativeHook({
      hook_event_name: 'PreToolUse',
      cwd,
      session_id: NATIVE_ROOT,
      thread_id: NATIVE_ROOT,
      tool_use_id: toolUseId,
      tool_name: 'collaboration.spawn_agent',
      tool_input: { agent_role: role, prompt },
    }, { cwd });
    assert.equal(result.outputJson?.decision, undefined);
  }

  async function spawnArchitect(prompt: string, toolUseId: string): Promise<void> {
    await spawnReviewer('architect', prompt, toolUseId);
  }

  async function startAgentChild(
    childId: string,
    transcriptPath: string,
    turnId: string,
    role: ReviewerRole = 'architect',
  ): Promise<void> {
    const result = await dispatchCodexNativeHook({
      hook_event_name: 'SubagentStart',
      cwd,
      session_id: NATIVE_ROOT,
      thread_id: NATIVE_ROOT,
      agent_id: childId,
      agent_type: role,
      transcript_path: transcriptPath,
      turn_id: turnId,
    }, { cwd });
    assert.equal(result.outputJson, null);
  }

  async function stopAgentChild(
    childId: string,
    turnId: string,
    role: ReviewerRole = 'architect',
  ): Promise<void> {
    const result = await dispatchCodexNativeHook({
      hook_event_name: 'SubagentStop',
      cwd,
      session_id: NATIVE_ROOT,
      thread_id: NATIVE_ROOT,
      agent_id: childId,
      agent_type: role,
      turn_id: turnId,
      last_assistant_message: 'ITERATE: plan needs another review iteration',
    }, { cwd });
    assert.equal(result.outputJson, null);
  }

  function continuationPayload(target: string, toolUseId: string): Record<string, unknown> {
    return {
      hook_event_name: 'PreToolUse',
      cwd,
      session_id: NATIVE_ROOT,
      thread_id: NATIVE_ROOT,
      tool_use_id: toolUseId,
      tool_name: 'collaboration.followup_task',
      tool_input: { target, message: 'PRIVATE_CONTINUE_PROMPT' },
    };
  }

  async function continueArchitect(target: string, toolUseId: string): Promise<void> {
    const result = await dispatchCodexNativeHook(continuationPayload(target, toolUseId), { cwd });
    assert.equal(result.outputJson?.decision, undefined);
  }

  async function sendInputReview(target: string, message: string, toolUseId?: string): Promise<void> {
    const result = await dispatchCodexNativeHook({
      hook_event_name: 'PreToolUse',
      cwd,
      session_id: NATIVE_ROOT,
      thread_id: NATIVE_ROOT,
      ...(toolUseId ? { tool_use_id: toolUseId } : {}),
      tool_name: 'multi_agent_v1.send_input',
      tool_input: { target, message },
    }, { cwd });
    assert.equal(result.outputJson?.decision, undefined);
  }

  async function failContinueArchitect(target: string, toolUseId: string): Promise<void> {
    const payload = continuationPayload(target, toolUseId);
    const pre = await dispatchCodexNativeHook(payload, { cwd });
    assert.equal(pre.outputJson?.decision, undefined);
    const post = await dispatchCodexNativeHook({
      ...payload,
      hook_event_name: 'PostToolUse',
      tool_response: { success: false, error: 'unknown tool: collaboration.followup_task is unavailable' },
    }, { cwd });
    assert.equal(post.outputJson?.decision, undefined);
  }

  async function writeReplacementReason(
    reasonCode: 'requirements_changed' | 'continuation_unavailable',
    role: ReviewerRole = 'architect',
  ): Promise<void> {
    const response = await executeStateOperation('state_write', {
      workingDirectory: cwd,
      session_id: CANONICAL_SESSION,
      mode: 'ralplan',
      new_lane_reason: { role, reason_code: reasonCode },
    });
    assert.notEqual(response.isError, true, JSON.stringify(response.payload));
  }

  async function writeTerminalHandoff(threadId: string): Promise<Awaited<ReturnType<typeof executeStateOperation>>> {
    return executeStateOperation('state_write', {
      workingDirectory: cwd,
      session_id: CANONICAL_SESSION,
      mode: 'ralplan',
      active: false,
      current_phase: 'complete',
      state: {
        ralplan_consensus_gate: {
          complete: true,
          ralplan_architect_review: {
            agent_role: 'architect',
            verdict: 'approve',
            session_id: CANONICAL_SESSION,
            thread_id: threadId,
            review_cycle: 1,
            sequence_index: 1,
          },
          ralplan_critic_review: {
            agent_role: 'critic',
            verdict: 'approve',
            session_id: CANONICAL_SESSION,
            thread_id: 'critic-thread',
            review_cycle: 1,
            sequence_index: 2,
          },
        },
        ralplan_execution_handoff: {
          authorized: true,
          reason: 'reviews approved',
          authorized_at: '2026-12-27T00:00:00.000Z',
          session_id: CANONICAL_SESSION,
          review_cycle: 1,
          source: 'user',
        },
        review_history: [{
          iteration: 1,
          architect_review: {
            agent_role: 'architect',
            thread_id: threadId,
            verdict: 'approve',
            review_iteration: 1,
          },
          critic_review: {
            agent_role: 'critic',
            thread_id: 'critic-thread',
            verdict: 'approve',
            review_iteration: 1,
          },
        }],
      },
    });
  }

  it('rejects a terminal Ralplan handoff after an unexplained reviewer replacement', async () => {
    await setupRalplanFixture();
    const transcriptA = await writeAgentTranscript(cwd, ARCHITECT_A, 'architect-a.jsonl');
    const transcriptB = await writeAgentTranscript(cwd, ARCHITECT_B, 'architect-b.jsonl');

    await spawnArchitect('PRIVATE_FIRST_PROMPT', 'spawn-first');
    await startAgentChild(ARCHITECT_A, transcriptA, 'architect-turn-1');
    await stopAgentChild(ARCHITECT_A, 'architect-turn-1');

    await spawnArchitect('PRIVATE_REPLACEMENT_PROMPT', 'spawn-replacement');
    await startAgentChild(ARCHITECT_B, transcriptB, 'architect-turn-2');
    await stopAgentChild(ARCHITECT_B, 'architect-turn-2');

    const decisions = dispatchDecisions(await readSubagentTrackingState(cwd));
    assert.equal(decisions.length, 2);
    assert.equal(decisions[1]?.prior_child_id, ARCHITECT_A);
    assert.equal(decisions[1]?.resulting_child_id, ARCHITECT_B);
    assert.equal(decisions[1]?.reason_code, 'unknown');

    const idlessMarkedRequest = 'OMX-RALPLAN-REVIEW-CONTINUATION\nPlease review the plan.';
    await sendInputReview(ARCHITECT_A, idlessMarkedRequest);
    await dispatchCodexNativeHook({
      hook_event_name: 'PostToolUse',
      cwd,
      session_id: NATIVE_ROOT,
      thread_id: NATIVE_ROOT,
      tool_name: 'multi_agent_v1.send_input',
      tool_input: { target: ARCHITECT_A, message: idlessMarkedRequest },
      tool_response: { success: false, error: 'delivery failed' },
    }, { cwd });
    assert.equal(dispatchDecisions(await readSubagentTrackingState(cwd)).length, 2);
    await sendInputReview(
      ARCHITECT_A,
      'OMX-RALPLAN-REVIEW-CONTINUATION\nPlease review the plan. Don’t do that.',
      'marked-negated-review',
    );
    assert.equal(dispatchDecisions(await readSubagentTrackingState(cwd)).length, 2);
    await sendInputReview(
      ARCHITECT_A,
      'OMX-RALPLAN-REVIEW-CONTINUATION\nPlease review the plan. Actually, don\'t.',
      'marked-bare-negation',
    );
    assert.equal(dispatchDecisions(await readSubagentTrackingState(cwd)).length, 2);
    await sendInputReview(
      ARCHITECT_A,
      'OMX-RALPLAN-REVIEW-CONTINUATION\nPlease review the plan. Actually, don\'t. Just summarize it instead.',
      'marked-bare-negation-followed-by-text',
    );
    assert.equal(dispatchDecisions(await readSubagentTrackingState(cwd)).length, 2);
    await sendInputReview(
      ARCHITECT_A,
      'OMX-RALPLAN-REVIEW-CONTINUATION\nPlease review the plan. No, that’s okay.',
      'marked-no-thats-okay',
    );
    assert.equal(dispatchDecisions(await readSubagentTrackingState(cwd)).length, 2);
    await sendInputReview(
      ARCHITECT_A,
      'OMX-RALPLAN-REVIEW-CONTINUATION\nContinue and report current status only.',
      'marked-status-only',
    );
    assert.equal(dispatchDecisions(await readSubagentTrackingState(cwd)).length, 2);
    await sendInputReview(
      ARCHITECT_A,
      'OMX-RALPLAN-REVIEW-CONTINUATION\nCancel that request.',
      'marked-cancel-request',
    );
    assert.equal(dispatchDecisions(await readSubagentTrackingState(cwd)).length, 2);

    const response = await writeTerminalHandoff(ARCHITECT_B);
    assert.equal(response.isError, true, 'unexplained reviewer replacement must not produce a compliant handoff');
    assert.match(JSON.stringify(response.payload), /architect/i);
    assert.match(JSON.stringify(response.payload), /new_lane_reason/);
    assert.match(JSON.stringify(response.payload), /requirements_changed|continuation_unavailable/);
    const state = await readRalplanState(cwd);
    assert.equal(state.active, true);
    assert.notEqual(state.current_phase, 'complete');

    await assert.rejects(
      () => updateModeState('ralplan', { active: false, current_phase: 'complete' }, cwd, CANONICAL_SESSION),
      /new_lane_reason/,
    );
    const afterUpdate = await readRalplanState(cwd);
    assert.equal(afterUpdate.active, true);

    await sendInputReview(
      ARCHITECT_A,
      'OMX-RALPLAN-REVIEW-CONTINUATION\nCould you please review the updated plan? Return APPROVE or ITERATE.',
      'marked-current-run-review',
    );
    const continued = dispatchDecisions(await readSubagentTrackingState(cwd));
    assert.equal(continued.length, 3);
    assert.equal(continued[2]?.action, 'continue');
    assert.equal(continued[2]?.prior_child_id, ARCHITECT_A);
    const continuedHandoff = await writeTerminalHandoff(ARCHITECT_B);
    assert.notEqual(continuedHandoff.isError, true, JSON.stringify(continuedHandoff.payload));
    assert.equal((await readRalplanState(cwd)).active, false);
  });

  it('allows a justified reviewer replacement to hand off', async () => {
    await setupRalplanFixture();
    const transcriptA = await writeAgentTranscript(cwd, ARCHITECT_A, 'justified-a.jsonl');
    const transcriptB = await writeAgentTranscript(cwd, ARCHITECT_B, 'justified-b.jsonl');

    await spawnArchitect('PRIVATE_JUSTIFIED_FIRST_PROMPT', 'justified-first');
    await startAgentChild(ARCHITECT_A, transcriptA, 'justified-turn-1');
    await stopAgentChild(ARCHITECT_A, 'justified-turn-1');

    await writeReplacementReason('continuation_unavailable');
    await spawnArchitect('PRIVATE_JUSTIFIED_REPLACEMENT_PROMPT', 'justified-replacement');
    await startAgentChild(ARCHITECT_B, transcriptB, 'justified-turn-2');
    await stopAgentChild(ARCHITECT_B, 'justified-turn-2');

    const replacementResponse = await writeTerminalHandoff(ARCHITECT_B);
    assert.notEqual(replacementResponse.isError, true, JSON.stringify(replacementResponse.payload));
    assert.equal((await readRalplanState(cwd)).active, false);
  });

  it('allows a fresh first reviewer review to hand off', async () => {
    await setupRalplanFixture();
    const transcriptA = await writeAgentTranscript(cwd, ARCHITECT_A, 'fresh-a.jsonl');

    await spawnArchitect('PRIVATE_FRESH_FIRST_PROMPT', 'fresh-first');
    await startAgentChild(ARCHITECT_A, transcriptA, 'fresh-turn-1');
    await stopAgentChild(ARCHITECT_A, 'fresh-turn-1');

    const response = await writeTerminalHandoff(ARCHITECT_A);
    assert.notEqual(response.isError, true, JSON.stringify(response.payload));
    assert.equal((await readRalplanState(cwd)).active, false);
  });

  it('rejects an Autopilot ralplan-to-ultragoal handoff after an unexplained reviewer replacement', async () => {
    await setupRalplanFixture();
    await mkdir(join(cwd, '.omx', 'plans'), { recursive: true });
    await writeFile(join(cwd, '.omx', 'plans', 'handoff-plan.md'), '# Plan\n');
    await mkdir(join(cwd, '.omx', 'state', 'sessions', CANONICAL_SESSION), { recursive: true });
    await writeFile(
      join(cwd, '.omx', 'state', 'sessions', CANONICAL_SESSION, 'autopilot-state.json'),
      JSON.stringify({
        active: true,
        mode: 'autopilot',
        current_phase: 'ralplan',
        session_id: CANONICAL_SESSION,
        workingDirectory: cwd,
        review_cycle: 1,
      }, null, 2),
    );
    const transcriptA = await writeAgentTranscript(cwd, ARCHITECT_A, 'autopilot-a.jsonl');
    const transcriptB = await writeAgentTranscript(cwd, ARCHITECT_B, 'autopilot-b.jsonl');

    await spawnArchitect('PRIVATE_AUTOPILOT_FIRST_PROMPT', 'autopilot-first');
    await startAgentChild(ARCHITECT_A, transcriptA, 'autopilot-turn-1');
    await stopAgentChild(ARCHITECT_A, 'autopilot-turn-1');
    await spawnArchitect('PRIVATE_AUTOPILOT_REPLACEMENT_PROMPT', 'autopilot-replacement');
    await startAgentChild(ARCHITECT_B, transcriptB, 'autopilot-turn-2');
    await stopAgentChild(ARCHITECT_B, 'autopilot-turn-2');

    const response = await executeStateOperation('state_write', {
      workingDirectory: cwd,
      session_id: CANONICAL_SESSION,
      mode: 'autopilot',
      active: true,
      current_phase: 'ultragoal',
      state: {
        handoff_artifacts: { ralplan: { plan_path: '.omx/plans/handoff-plan.md' } },
        ralplan_consensus_gate: {
          complete: true,
          ralplan_architect_review: {
            agent_role: 'architect',
            verdict: 'approve',
            session_id: CANONICAL_SESSION,
            thread_id: ARCHITECT_B,
            review_cycle: 1,
            sequence_index: 1,
          },
          ralplan_critic_review: {
            agent_role: 'critic',
            verdict: 'approve',
            session_id: CANONICAL_SESSION,
            thread_id: 'critic-thread',
            review_cycle: 1,
            sequence_index: 2,
          },
        },
        ralplan_execution_handoff: {
          authorized: true,
          reason: 'reviews approved',
          authorized_at: '2026-12-27T00:00:00.000Z',
          session_id: CANONICAL_SESSION,
          review_cycle: 1,
          source: 'autopilot',
        },
      },
    });
    assert.equal(response.isError, true);
    assert.match(JSON.stringify(response.payload), /architect/i);
    assert.match(JSON.stringify(response.payload), /new_lane_reason/);
    const autopilotState = JSON.parse(
      await readFile(join(cwd, '.omx', 'state', 'sessions', CANONICAL_SESSION, 'autopilot-state.json'), 'utf8'),
    ) as Record<string, unknown>;
    assert.equal(autopilotState.current_phase, 'ralplan');
  });

  it('clears the handoff rejection after continuing the original reviewer lane', async () => {
    await setupRalplanFixture();
    const transcriptA = await writeAgentTranscript(cwd, ARCHITECT_A, 'continue-a.jsonl');
    const transcriptB = await writeAgentTranscript(cwd, ARCHITECT_B, 'continue-b.jsonl');

    await spawnArchitect('PRIVATE_CONTINUE_FIRST_PROMPT', 'continue-first');
    await startAgentChild(ARCHITECT_A, transcriptA, 'continue-turn-1');
    await stopAgentChild(ARCHITECT_A, 'continue-turn-1');
    await spawnArchitect('PRIVATE_CONTINUE_REPLACEMENT_PROMPT', 'continue-replacement');
    await startAgentChild(ARCHITECT_B, transcriptB, 'continue-turn-2');
    await stopAgentChild(ARCHITECT_B, 'continue-turn-2');

    await continueArchitect(ARCHITECT_A, 'continue-original');
    const decisions = dispatchDecisions(await readSubagentTrackingState(cwd));
    assert.equal(decisions[2]?.action, 'continue');
    assert.equal(decisions[2]?.prior_child_id, ARCHITECT_A);
    assert.equal(decisions[2]?.resulting_child_id, ARCHITECT_A);

    const response = await writeTerminalHandoff(ARCHITECT_A);
    assert.notEqual(response.isError, true, JSON.stringify(response.payload));
    assert.equal((await readRalplanState(cwd)).active, false);
  });

  it('clears the handoff rejection after a later justified reviewer replacement', async () => {
    await setupRalplanFixture();
    const transcriptA = await writeAgentTranscript(cwd, ARCHITECT_A, 'later-justified-a.jsonl');
    const transcriptB = await writeAgentTranscript(cwd, ARCHITECT_B, 'later-justified-b.jsonl');
    const transcriptC = await writeAgentTranscript(cwd, ARCHITECT_C, 'later-justified-c.jsonl');

    await spawnArchitect('PRIVATE_LATER_JUSTIFIED_FIRST_PROMPT', 'later-justified-first');
    await startAgentChild(ARCHITECT_A, transcriptA, 'later-justified-turn-1');
    await stopAgentChild(ARCHITECT_A, 'later-justified-turn-1');
    await spawnArchitect('PRIVATE_LATER_JUSTIFIED_REPLACEMENT_PROMPT', 'later-justified-replacement');
    await startAgentChild(ARCHITECT_B, transcriptB, 'later-justified-turn-2');
    await stopAgentChild(ARCHITECT_B, 'later-justified-turn-2');

    await writeReplacementReason('continuation_unavailable');
    await spawnArchitect('PRIVATE_LATER_JUSTIFIED_THIRD_PROMPT', 'later-justified-third');
    await startAgentChild(ARCHITECT_C, transcriptC, 'later-justified-turn-3');
    await stopAgentChild(ARCHITECT_C, 'later-justified-turn-3');

    const decisions = dispatchDecisions(await readSubagentTrackingState(cwd));
    assert.equal(decisions.length, 3);
    assert.equal(decisions[2]?.role, 'architect');
    assert.equal(decisions[2]?.reason_code, 'continuation_unavailable');

    const response = await writeTerminalHandoff(ARCHITECT_C);
    assert.notEqual(response.isError, true, JSON.stringify(response.payload));
    assert.equal((await readRalplanState(cwd)).active, false);
  });

  it('clears the handoff rejection when the structured reason is recorded', async () => {
    await setupRalplanFixture();
    const transcriptA = await writeAgentTranscript(cwd, ARCHITECT_A, 'recorded-reason-a.jsonl');
    const transcriptB = await writeAgentTranscript(cwd, ARCHITECT_B, 'recorded-reason-b.jsonl');

    await spawnArchitect('PRIVATE_RECORDED_REASON_FIRST_PROMPT', 'recorded-reason-first');
    await startAgentChild(ARCHITECT_A, transcriptA, 'recorded-reason-turn-1');
    await stopAgentChild(ARCHITECT_A, 'recorded-reason-turn-1');
    await spawnArchitect('PRIVATE_RECORDED_REASON_REPLACEMENT_PROMPT', 'recorded-reason-replacement');
    await startAgentChild(ARCHITECT_B, transcriptB, 'recorded-reason-turn-2');
    await stopAgentChild(ARCHITECT_B, 'recorded-reason-turn-2');

    await writeReplacementReason('requirements_changed');

    const response = await writeTerminalHandoff(ARCHITECT_B);
    assert.notEqual(response.isError, true, JSON.stringify(response.payload));
    assert.equal((await readRalplanState(cwd)).active, false);
  });

  it('allows advisory Ralplan cancellation after an unexplained reviewer replacement', async () => {
    await writeSessionStart(cwd, CANONICAL_SESSION, {
      nativeSessionId: NATIVE_ROOT,
      pid: process.pid,
    });
    const sessionDir = join(cwd, '.omx', 'state', 'sessions', CANONICAL_SESSION);
    await mkdir(sessionDir, { recursive: true });
    const { activation } = await activateOrResumeRalplanAdvisory({
      cwd,
      sessionId: CANONICAL_SESSION,
      rootThreadId: NATIVE_ROOT,
      activationTurnId: 'advisory-turn-a',
      generationId: 'advisory-generation-a',
      prompt: '$ralplan --advisory reviewer replacement cancellation',
      producer: 'native',
      threadKind: 'root-or-drift',
    });
    await writeFile(
      join(sessionDir, 'ralplan-state.json'),
      JSON.stringify({
        active: true,
        mode: 'ralplan',
        current_phase: 'planning',
        iteration: 1,
        started_at: '2026-12-01T00:00:00.000Z',
        session_id: CANONICAL_SESSION,
        thread_id: NATIVE_ROOT,
        turn_id: 'advisory-turn-a',
        workflow_variant: 'advisory',
        advisory_generation_id: activation.generation_id,
        execution_handoff_authorized: false,
        host_verified: false,
        planning_complete: false,
      }, null, 2),
    );
    const baseDecision = {
      dispatch_path: 'native-skill' as const,
      role: 'architect' as const,
      review_cycle: 1,
      continuation_capability: 'unknown' as const,
      continuation_attempted: false,
      reason_code: 'unknown' as const,
      prior_child_completion: 'completed' as const,
      prior_child_verdict: 'unknown' as const,
      child_completion: 'unknown' as const,
      child_verdict: 'unknown' as const,
    };
    await recordRalplanDispatchDecision(cwd, {
      sessionId: CANONICAL_SESSION,
      reviewCycle: 1,
      decision: {
        ...baseDecision,
        decision_id: 'advisory-spawn-first',
        timestamp: '2026-12-27T00:00:01.000Z',
        action: 'spawn',
        prior_child_id: 'unknown',
        resulting_child_id: ARCHITECT_A,
      },
    });
    await recordRalplanDispatchDecision(cwd, {
      sessionId: CANONICAL_SESSION,
      reviewCycle: 1,
      decision: {
        ...baseDecision,
        decision_id: 'advisory-spawn-replacement',
        timestamp: '2026-12-27T00:00:02.000Z',
        action: 'spawn',
        prior_child_id: ARCHITECT_A,
        resulting_child_id: ARCHITECT_B,
      },
    });

    const decisions = dispatchDecisions(await readSubagentTrackingState(cwd));
    assert.equal(decisions.length, 2);
    assert.equal(decisions[1]?.prior_child_id, ARCHITECT_A);
    assert.equal(decisions[1]?.reason_code, 'unknown');

    assert.equal(await cancelRalplanConsensus(cwd, CANONICAL_SESSION), true);
    const state = await readRalplanState(cwd);
    assert.equal(state.active, false);
    assert.equal(state.current_phase, 'cancelled');
  });

  async function recordUnexplainedReplacement(): Promise<void> {
    const transcriptA = await writeAgentTranscript(cwd, ARCHITECT_A, 'closeout-a.jsonl');
    const transcriptB = await writeAgentTranscript(cwd, ARCHITECT_B, 'closeout-b.jsonl');

    await spawnArchitect('PRIVATE_CLOSEOUT_FIRST_PROMPT', 'closeout-first');
    await startAgentChild(ARCHITECT_A, transcriptA, 'closeout-turn-1');
    await stopAgentChild(ARCHITECT_A, 'closeout-turn-1');
    await spawnArchitect('PRIVATE_CLOSEOUT_REPLACEMENT_PROMPT', 'closeout-replacement');
    await startAgentChild(ARCHITECT_B, transcriptB, 'closeout-turn-2');
    await stopAgentChild(ARCHITECT_B, 'closeout-turn-2');

    const decisions = dispatchDecisions(await readSubagentTrackingState(cwd));
    assert.equal(decisions.length, 2);
    assert.equal(decisions[1]?.prior_child_id, ARCHITECT_A);
    assert.equal(decisions[1]?.resulting_child_id, ARCHITECT_B);
    assert.equal(decisions[1]?.reason_code, 'unknown');
  }

  async function retainRalplanApprovalFields(): Promise<void> {
    const state = await readRalplanState(cwd);
    const gate = state.ralplan_consensus_gate && typeof state.ralplan_consensus_gate === 'object' && !Array.isArray(state.ralplan_consensus_gate)
      ? state.ralplan_consensus_gate as Record<string, unknown>
      : {};
    const execution = state.ralplan_execution_handoff && typeof state.ralplan_execution_handoff === 'object' && !Array.isArray(state.ralplan_execution_handoff)
      ? state.ralplan_execution_handoff as Record<string, unknown>
      : {};
    await writeFile(
      join(cwd, '.omx', 'state', 'sessions', CANONICAL_SESSION, 'ralplan-state.json'),
      JSON.stringify({
        ...state,
        ralplan_consensus_gate: { ...gate, complete: true },
        ralplan_execution_handoff: { ...execution, authorized: true },
      }, null, 2),
    );
  }

  it('allows non-advisory Ralplan cancellation with retained approval after an unexplained replacement', async () => {
    await setupRalplanFixture();
    await recordUnexplainedReplacement();
    await retainRalplanApprovalFields();

    assert.equal(await cancelRalplanConsensus(cwd, CANONICAL_SESSION), true);
    const state = await readRalplanState(cwd);
    assert.equal(state.active, false);
    assert.equal(state.current_phase, 'cancelled');
  });

  it('allows cancelMode to close out Ralplan with retained approval after an unexplained replacement', async () => {
    await setupRalplanFixture();
    await recordUnexplainedReplacement();
    await retainRalplanApprovalFields();

    await cancelMode('ralplan', cwd);
    const state = await readRalplanState(cwd);
    assert.equal(state.active, false);
    assert.equal(state.current_phase, 'cancelled');
  });

  it('allows Ralplan failed closeout with retained approval after an unexplained replacement', async () => {
    await setupRalplanFixture();
    await recordUnexplainedReplacement();
    await retainRalplanApprovalFields();

    await updateModeState('ralplan', {
      active: false,
      current_phase: 'failed',
      completed_at: new Date().toISOString(),
    }, cwd, CANONICAL_SESSION);
    const state = await readRalplanState(cwd);
    assert.equal(state.active, false);
    assert.equal(state.current_phase, 'failed');
  });

  it('allows Autopilot cancellation with retained approval after an unexplained replacement', async () => {
    await setupRalplanFixture();
    await recordUnexplainedReplacement();
    await mkdir(join(cwd, '.omx', 'state', 'sessions', CANONICAL_SESSION), { recursive: true });
    const autopilotPath = join(cwd, '.omx', 'state', 'sessions', CANONICAL_SESSION, 'autopilot-state.json');
    await writeFile(
      autopilotPath,
      JSON.stringify({
        active: true,
        mode: 'autopilot',
        current_phase: 'ralplan',
        started_at: '2026-12-27T00:00:00.000Z',
        session_id: CANONICAL_SESSION,
        workingDirectory: cwd,
        ralplan_consensus_gate: { complete: true },
        ralplan_execution_handoff: { authorized: true },
      }, null, 2),
    );

    await updateModeState('autopilot', {
      active: false,
      current_phase: 'cancelled',
      completed_at: new Date().toISOString(),
    }, cwd, CANONICAL_SESSION);
    const autopilotState = JSON.parse(await readFile(autopilotPath, 'utf8')) as Record<string, unknown>;
    assert.equal(autopilotState.active, false);
    assert.equal(autopilotState.current_phase, 'cancelled');
  });

  it('does not clear the rejection when continuing an unrelated reviewer lane', async () => {
    await setupRalplanFixture();
    await recordSubagentTurnForSession(cwd, {
      sessionId: 'other-ralplan-session',
      threadId: UNRELATED_ARCHITECT,
      kind: 'subagent',
      role: 'architect',
      mode: 'architect',
      timestamp: new Date().toISOString(),
    });
    const transcriptA = await writeAgentTranscript(cwd, ARCHITECT_A, 'unrelated-continue-a.jsonl');
    const transcriptB = await writeAgentTranscript(cwd, ARCHITECT_B, 'unrelated-continue-b.jsonl');

    await spawnArchitect('PRIVATE_UNRELATED_CONTINUE_FIRST_PROMPT', 'unrelated-continue-first');
    await startAgentChild(ARCHITECT_A, transcriptA, 'unrelated-continue-turn-1');
    await stopAgentChild(ARCHITECT_A, 'unrelated-continue-turn-1');
    await spawnArchitect('PRIVATE_UNRELATED_CONTINUE_REPLACEMENT_PROMPT', 'unrelated-continue-replacement');
    await startAgentChild(ARCHITECT_B, transcriptB, 'unrelated-continue-turn-2');
    await stopAgentChild(ARCHITECT_B, 'unrelated-continue-turn-2');

    await continueArchitect(UNRELATED_ARCHITECT, 'continue-unrelated-tool');
    const decisions = dispatchDecisions(await readSubagentTrackingState(cwd));
    assert.equal(decisions[2]?.action, 'continue');
    assert.equal(decisions[2]?.resulting_child_id, UNRELATED_ARCHITECT);

    const rejected = await writeTerminalHandoff(ARCHITECT_A);
    assert.equal(rejected.isError, true, 'continuing an unrelated lane must not reconcile the replacement');
    assert.match(JSON.stringify(rejected.payload), /new_lane_reason/);

    await continueArchitect(ARCHITECT_A, 'continue-original-tool');
    const response = await writeTerminalHandoff(ARCHITECT_A);
    assert.notEqual(response.isError, true, JSON.stringify(response.payload));
    assert.equal((await readRalplanState(cwd)).active, false);
  });

  it('does not clear the rejection when continuing the original lane fails', async () => {
    await setupRalplanFixture();
    const transcriptA = await writeAgentTranscript(cwd, ARCHITECT_A, 'failed-continue-a.jsonl');
    const transcriptB = await writeAgentTranscript(cwd, ARCHITECT_B, 'failed-continue-b.jsonl');

    await spawnArchitect('PRIVATE_FAILED_CONTINUE_FIRST_PROMPT', 'failed-continue-first');
    await startAgentChild(ARCHITECT_A, transcriptA, 'failed-continue-turn-1');
    await stopAgentChild(ARCHITECT_A, 'failed-continue-turn-1');
    await spawnArchitect('PRIVATE_FAILED_CONTINUE_REPLACEMENT_PROMPT', 'failed-continue-replacement');
    await startAgentChild(ARCHITECT_B, transcriptB, 'failed-continue-turn-2');
    await stopAgentChild(ARCHITECT_B, 'failed-continue-turn-2');

    await failContinueArchitect(ARCHITECT_A, 'failed-continue-tool');
    const decisions = dispatchDecisions(await readSubagentTrackingState(cwd));
    assert.equal(decisions[2]?.action, 'continue');
    assert.equal(decisions[2]?.continuation_failed, true);

    const rejected = await writeTerminalHandoff(ARCHITECT_A);
    assert.equal(rejected.isError, true, 'a failed continuation must not reconcile the replacement');
    assert.match(JSON.stringify(rejected.payload), /new_lane_reason/);

    await continueArchitect(ARCHITECT_A, 'successful-continue-tool');
    const response = await writeTerminalHandoff(ARCHITECT_A);
    assert.notEqual(response.isError, true, JSON.stringify(response.payload));
    assert.equal((await readRalplanState(cwd)).active, false);
  });

  it('persists role-scoped structured corrections for both reviewers', async () => {
    await setupRalplanFixture();
    const architectA = await writeAgentTranscript(cwd, ARCHITECT_A, 'scoped-architect-a.jsonl');
    const architectB = await writeAgentTranscript(cwd, ARCHITECT_B, 'scoped-architect-b.jsonl');
    const criticA = await writeAgentTranscript(cwd, CRITIC_A, 'scoped-critic-a.jsonl', 'critic');
    const criticB = await writeAgentTranscript(cwd, CRITIC_B, 'scoped-critic-b.jsonl', 'critic');

    await spawnArchitect('PRIVATE_SCOPED_ARCHITECT_FIRST_PROMPT', 'scoped-architect-first');
    await startAgentChild(ARCHITECT_A, architectA, 'scoped-architect-turn-1');
    await stopAgentChild(ARCHITECT_A, 'scoped-architect-turn-1');
    await spawnArchitect('PRIVATE_SCOPED_ARCHITECT_REPLACEMENT_PROMPT', 'scoped-architect-replacement');
    await startAgentChild(ARCHITECT_B, architectB, 'scoped-architect-turn-2');
    await stopAgentChild(ARCHITECT_B, 'scoped-architect-turn-2');
    await spawnReviewer('critic', 'PRIVATE_SCOPED_CRITIC_FIRST_PROMPT', 'scoped-critic-first');
    await startAgentChild(CRITIC_A, criticA, 'scoped-critic-turn-1', 'critic');
    await stopAgentChild(CRITIC_A, 'scoped-critic-turn-1', 'critic');
    await spawnReviewer('critic', 'PRIVATE_SCOPED_CRITIC_REPLACEMENT_PROMPT', 'scoped-critic-replacement');
    await startAgentChild(CRITIC_B, criticB, 'scoped-critic-turn-2', 'critic');
    await stopAgentChild(CRITIC_B, 'scoped-critic-turn-2', 'critic');

    const before = dispatchDecisions(await readSubagentTrackingState(cwd));
    assert.equal(before.length, 4);
    assert.equal(before[1]?.role, 'architect');
    assert.equal(before[3]?.role, 'critic');

    await writeReplacementReason('continuation_unavailable', 'architect');
    await writeReplacementReason('requirements_changed', 'critic');
    const after = dispatchDecisions(await readSubagentTrackingState(cwd));
    assert.equal(after[1]?.reconciled_reason_code, 'continuation_unavailable');
    assert.equal(after[3]?.reconciled_reason_code, 'requirements_changed');

    const response = await writeTerminalHandoff(ARCHITECT_B);
    assert.notEqual(response.isError, true, JSON.stringify(response.payload));
    assert.equal((await readRalplanState(cwd)).active, false);
  });

  it('uses the restarted Ralplan start for Autopilot handoff validation', async () => {
    await setupRalplanFixture();
    await mkdir(join(cwd, '.omx', 'plans'), { recursive: true });
    await writeFile(join(cwd, '.omx', 'plans', 'handoff-plan.md'), '# Plan\n');
    const sessionDir = join(cwd, '.omx', 'state', 'sessions', CANONICAL_SESSION);
    await writeFile(
      join(sessionDir, 'autopilot-state.json'),
      JSON.stringify({
        active: true,
        mode: 'autopilot',
        current_phase: 'ralplan',
        started_at: '2026-01-01T00:00:00.000Z',
        session_id: CANONICAL_SESSION,
        workingDirectory: cwd,
        review_cycle: 1,
      }, null, 2),
    );
    const transcriptA = await writeAgentTranscript(cwd, ARCHITECT_A, 'restarted-a.jsonl');
    const transcriptB = await writeAgentTranscript(cwd, ARCHITECT_B, 'restarted-b.jsonl');

    await spawnArchitect('PRIVATE_RESTARTED_FIRST_PROMPT', 'restarted-first');
    await startAgentChild(ARCHITECT_A, transcriptA, 'restarted-turn-1');
    await stopAgentChild(ARCHITECT_A, 'restarted-turn-1');
    await spawnArchitect('PRIVATE_RESTARTED_REPLACEMENT_PROMPT', 'restarted-replacement');
    await startAgentChild(ARCHITECT_B, transcriptB, 'restarted-turn-2');
    await stopAgentChild(ARCHITECT_B, 'restarted-turn-2');

    const ralplanState = await readRalplanState(cwd);
    await writeFile(
      join(sessionDir, 'ralplan-state.json'),
      JSON.stringify({
        ...ralplanState,
        started_at: new Date(Date.now() + 60_000).toISOString(),
      }, null, 2),
    );

    const ralplanHandoff = await writeTerminalHandoff(ARCHITECT_B);
    assert.notEqual(ralplanHandoff.isError, true, JSON.stringify(ralplanHandoff.payload));

    const response = await executeStateOperation('state_write', {
      workingDirectory: cwd,
      session_id: CANONICAL_SESSION,
      mode: 'autopilot',
      active: true,
      current_phase: 'ultragoal',
      state: {
        handoff_artifacts: { ralplan: { plan_path: '.omx/plans/handoff-plan.md' } },
        ralplan_consensus_gate: {
          complete: true,
          ralplan_architect_review: {
            agent_role: 'architect',
            verdict: 'approve',
            session_id: CANONICAL_SESSION,
            thread_id: ARCHITECT_B,
            review_cycle: 1,
            sequence_index: 1,
          },
          ralplan_critic_review: {
            agent_role: 'critic',
            verdict: 'approve',
            session_id: CANONICAL_SESSION,
            thread_id: 'critic-thread',
            review_cycle: 1,
            sequence_index: 2,
          },
        },
        ralplan_execution_handoff: {
          authorized: true,
          reason: 'reviews approved',
          authorized_at: '2026-12-27T00:00:00.000Z',
          session_id: CANONICAL_SESSION,
          review_cycle: 1,
          source: 'autopilot',
        },
      },
    });
    assert.notEqual(response.isError, true, JSON.stringify(response.payload));
    const autopilotState = JSON.parse(
      await readFile(join(sessionDir, 'autopilot-state.json'), 'utf8'),
    ) as Record<string, unknown>;
    assert.equal(autopilotState.current_phase, 'ultragoal');
  });
});
