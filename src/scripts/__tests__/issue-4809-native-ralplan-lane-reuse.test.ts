import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { ralplanCommand } from '../../cli/ralplan.js';
import { writeSessionStart } from '../../hooks/session.js';
import { executeStateOperation } from '../../state/operations.js';
import { readSubagentTrackingState } from '../../subagents/tracker.js';
import { dispatchCodexNativeHook } from '../codex-native-hook.js';

const CANONICAL_SESSION = 'omx-autopilot-ralplan-session';
const OTHER_SESSION = 'omx-autopilot-other-session';
const NATIVE_ROOT = 'codex-autopilot-ralplan-root';
const ARCHITECT_A = 'codex-architect-a';
const ARCHITECT_B = 'codex-architect-b';
const CRITIC_A = 'codex-critic-a';
const CRITIC_B = 'codex-critic-b';
const REVIEW_CONTINUATION_MARKER = 'OMX-RALPLAN-REVIEW-CONTINUATION';

async function writeJson(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(value, null, 2));
}

async function writeAgentTranscript(
  cwd: string,
  childId: string,
  filename: string,
  role: 'architect' | 'critic',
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

async function readHookLogs(cwd: string): Promise<Record<string, unknown>[]> {
  const logsDir = join(cwd, '.omx', 'logs');
  if (!existsSync(logsDir)) return [];
  const records: Record<string, unknown>[] = [];
  for (const name of (await readdir(logsDir)).filter((entry) => /^omx-.*\.jsonl$/.test(entry))) {
    const content = await readFile(join(logsDir, name), 'utf8');
    for (const line of content.trim().split('\n').filter(Boolean)) {
      records.push(JSON.parse(line) as Record<string, unknown>);
    }
  }
  return records;
}

async function readRalplanState(cwd: string): Promise<Record<string, unknown>> {
  return JSON.parse(
    await readFile(join(cwd, '.omx', 'state', 'sessions', CANONICAL_SESSION, 'ralplan-state.json'), 'utf8'),
  ) as Record<string, unknown>;
}

function dispatchDecisions(state: Awaited<ReturnType<typeof readSubagentTrackingState>>): Record<string, unknown>[] {
  const decisions = state.sessions[CANONICAL_SESSION]?.ralplan_dispatch?.decisions;
  return (decisions ?? []) as unknown as Record<string, unknown>[];
}

function assertDispatchMetadataPresent(serialized: string): void {
  for (const token of [
    'dispatch',
    'dispatch_path',
    'prior_child_id',
    'resulting_child_id',
    'review_cycle',
    'continuation_capability',
    'continuation_attempted',
    'reason_code',
  ]) {
    assert.equal(serialized.includes(token), true, `expected dispatch metadata token: ${token}`);
  }
}

function assertNoPrivatePromptText(serialized: string, privatePrompts: readonly string[]): void {
  for (const prompt of privatePrompts) {
    assert.equal(serialized.includes(prompt), false, `private prompt leaked: ${prompt}`);
  }
}

describe('#4809 native Ralplan Architect lane dispatch', () => {
  let cwd: string;
  const originalEnv = {
    OMX_ROOT: process.env.OMX_ROOT,
    OMX_STATE_ROOT: process.env.OMX_STATE_ROOT,
    OMX_TEAM_STATE_ROOT: process.env.OMX_TEAM_STATE_ROOT,
    OMX_SESSION_ID: process.env.OMX_SESSION_ID,
    CODEX_HOME: process.env.CODEX_HOME,
  };

  beforeEach(async () => {
    cwd = await mkdtemp(join(tmpdir(), 'omx-issue-4809-native-ralplan-'));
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

  async function setupRalplanFixture(options: { autopilot?: boolean } = {}): Promise<void> {
    const { autopilot = true } = options;
    await writeSessionStart(cwd, CANONICAL_SESSION, {
      nativeSessionId: NATIVE_ROOT,
      pid: process.pid,
    });

    const stdout: string[] = [];
    const stderr: string[] = [];
    await ralplanCommand(
      ['start', '--task', 'native ralplan review loop', '--session', CANONICAL_SESSION, '--json'],
      {
        cwd: () => cwd,
        stdout: (line) => stdout.push(line),
        stderr: (line) => stderr.push(line),
      },
    );
    const output = JSON.parse(stdout[0] ?? '{}') as { state?: Record<string, unknown>; instruction?: string };
    assert.equal(stderr.length, 0);
    assert.match(String(output.instruction), /Planner first.*Architect approval second.*Critic approval third/s);
    assert.equal(output.state?.active, true);
    assert.equal(output.state?.mode, 'ralplan');

    if (autopilot) {
      await writeJson(join(cwd, '.omx', 'state', 'sessions', CANONICAL_SESSION, 'autopilot-state.json'), {
        active: true,
        mode: 'autopilot',
        current_phase: 'ralplan',
        phase_cycle: ['deep-interview', 'ralplan', 'ultragoal'],
        handoff_artifacts: { deep_interview: 'requirements.md', ralplan: null, ultragoal: null },
        session_id: CANONICAL_SESSION,
        thread_id: NATIVE_ROOT,
      });
    }
  }

  async function startAgentChild(
    childId: string,
    transcriptPath: string,
    turnId: string,
    role: 'architect' | 'critic' = 'architect',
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
    role: 'architect' | 'critic' = 'architect',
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

  async function writeRalplanReplacementReason(
    role: 'architect' | 'critic',
    reasonCode: 'requirements_changed' | 'continuation_unavailable',
  ): Promise<void> {
    const response = await executeStateOperation('state_write', {
      workingDirectory: cwd,
      session_id: CANONICAL_SESSION,
      mode: 'ralplan',
      new_lane_reason: { role, reason_code: reasonCode },
    });
    assert.notEqual(response.isError, true, JSON.stringify(response.payload));
  }

  it('keeps the same Architect child across a second non-approve review via followup_task and records a continue decision', async () => {
    await setupRalplanFixture();
    const transcriptA = await writeAgentTranscript(cwd, ARCHITECT_A, 'architect-a.jsonl', 'architect');

    const firstSpawn = await dispatchCodexNativeHook({
      hook_event_name: 'PreToolUse',
      cwd,
      session_id: NATIVE_ROOT,
      thread_id: NATIVE_ROOT,
      tool_name: 'collaboration.spawn_agent',
      tool_input: { agent_role: 'architect', prompt: 'PRIVATE_ITERATION_1_PROMPT' },
    }, { cwd });
    assert.equal(firstSpawn.outputJson, null);
    await startAgentChild(ARCHITECT_A, transcriptA, 'architect-turn-1');
    await stopAgentChild(ARCHITECT_A, 'architect-turn-1');

    const firstState = await readSubagentTrackingState(cwd);
    const firstThread = firstState.sessions[CANONICAL_SESSION]?.threads[ARCHITECT_A];
    assert.equal(firstThread?.mode, 'architect');
    assert.equal(firstThread?.status, 'closed');
    assert.ok(firstThread?.completed_at);

    const followup = await dispatchCodexNativeHook({
      hook_event_name: 'PreToolUse',
      cwd,
      session_id: NATIVE_ROOT,
      thread_id: NATIVE_ROOT,
      tool_name: 'collaboration.followup_task',
      tool_input: { target: ARCHITECT_A, message: 'PRIVATE_ITERATION_2_PROMPT' },
    }, { cwd });
    assert.equal(followup.outputJson, null);

    // Codex does not emit SubagentStart again for a continued child; the next
    // child-scoped hook activity reopens the same tracked thread.
    const childActivity = await dispatchCodexNativeHook({
      hook_event_name: 'PreToolUse',
      cwd,
      session_id: NATIVE_ROOT,
      thread_id: NATIVE_ROOT,
      agent_id: ARCHITECT_A,
      agent_type: 'architect',
      tool_name: 'Read',
      transcript_path: transcriptA,
      turn_id: 'architect-turn-2',
    }, { cwd });
    assert.equal(childActivity.outputJson, null);

    const secondState = await readSubagentTrackingState(cwd);
    const session = secondState.sessions[CANONICAL_SESSION];
    const resumed = session?.threads[ARCHITECT_A];
    assert.ok(resumed);
    assert.equal(resumed.mode, 'architect');
    assert.equal(resumed.completed_at, undefined);
    assert.equal(resumed.status, undefined);
    assert.equal(resumed.last_turn_id, 'architect-turn-2');
    assert.equal(resumed.turn_count, 2);
    assert.deepEqual(
      Object.values(session?.threads ?? {})
        .filter((thread) => thread.kind === 'subagent')
        .map((thread) => thread.thread_id),
      [ARCHITECT_A],
    );

    const decisions = dispatchDecisions(secondState);
    assert.equal(decisions.length, 2);
    assert.equal(decisions[0]?.action, 'spawn');
    assert.equal(decisions[0]?.role, 'architect');
    assert.equal(decisions[0]?.prior_child_id, 'unknown');
    assert.equal(decisions[0]?.resulting_child_id, ARCHITECT_A);
    assert.equal(decisions[1]?.action, 'continue');
    assert.equal(decisions[1]?.dispatch_path, 'native-skill');
    assert.equal(decisions[1]?.role, 'architect');
    assert.equal(decisions[1]?.prior_child_id, ARCHITECT_A);
    assert.equal(decisions[1]?.resulting_child_id, ARCHITECT_A);
    assert.equal(decisions[1]?.review_cycle, 'unknown');
    assert.equal(decisions[1]?.continuation_capability, 'available');
    assert.equal(decisions[1]?.continuation_attempted, true);
    assert.equal(decisions[1]?.reason_code, 'unknown');
    assert.equal(decisions[1]?.prior_child_completion, 'completed');

    const logs = await readHookLogs(cwd);
    assert.ok(logs.some((entry) => entry.event === 'ralplan_dispatch_decision' && entry.action === 'continue'));
    assert.ok(logs.some((entry) => entry.event === 'ralplan_dispatch_child_correlated' && entry.resulting_child_id === ARCHITECT_A));
    const serialized = JSON.stringify({ tracker: secondState, logs, ralplanState: await readRalplanState(cwd) });
    assertDispatchMetadataPresent(serialized);
    assertNoPrivatePromptText(serialized, ['PRIVATE_ITERATION_1_PROMPT', 'PRIVATE_ITERATION_2_PROMPT']);
  });

  it('records a first Architect spawn on the standalone Ralplan path and correlates its child id on SubagentStart', async () => {
    await setupRalplanFixture({ autopilot: false });
    const transcriptA = await writeAgentTranscript(cwd, ARCHITECT_A, 'architect-a.jsonl', 'architect');

    const spawn = await dispatchCodexNativeHook({
      hook_event_name: 'PreToolUse',
      cwd,
      session_id: NATIVE_ROOT,
      thread_id: NATIVE_ROOT,
      tool_name: 'collaboration.spawn_agent',
      available_tools: ['multi_agent_v1.send_input'],
      tool_input: { agent_type: 'architect', prompt: 'PRIVATE_FIRST_SPAWN_PROMPT' },
    }, { cwd });
    assert.equal(spawn.outputJson, null);

    const pending = await readSubagentTrackingState(cwd);
    const pendingDecision = dispatchDecisions(pending)[0];
    assert.ok(pendingDecision);
    assert.equal(pendingDecision.action, 'spawn');
    assert.equal(pendingDecision.dispatch_path, 'native-skill');
    assert.equal(pendingDecision.role, 'architect');
    assert.equal(pendingDecision.prior_child_id, 'unknown');
    assert.equal(pendingDecision.resulting_child_id, 'unknown');
    assert.equal(pendingDecision.review_cycle, 'unknown');
    assert.equal(pendingDecision.continuation_capability, 'available');
    assert.equal(pendingDecision.continuation_attempted, false);
    assert.equal(pendingDecision.reason_code, 'unknown');
    assert.equal(pendingDecision.child_completion, 'unknown');
    assert.equal(pendingDecision.child_verdict, 'unknown');

    await startAgentChild(ARCHITECT_A, transcriptA, 'architect-turn-1');
    const correlated = await readSubagentTrackingState(cwd);
    assert.equal(dispatchDecisions(correlated)[0]?.resulting_child_id, ARCHITECT_A);
    assert.ok(dispatchDecisions(correlated)[0]?.correlated_at);

    await stopAgentChild(ARCHITECT_A, 'architect-turn-1');
    const completed = await readSubagentTrackingState(cwd);
    assert.equal(dispatchDecisions(completed)[0]?.child_completion, 'completed');

    const logs = await readHookLogs(cwd);
    const serialized = JSON.stringify({ tracker: completed, logs });
    assertDispatchMetadataPresent(serialized);
    assertNoPrivatePromptText(serialized, ['PRIVATE_FIRST_SPAWN_PROMPT']);
  });

  it('emits a visible non-blocking advisory for an unexplained replacement Architect and records the replacement decision', async () => {
    await setupRalplanFixture();
    const transcriptA = await writeAgentTranscript(cwd, ARCHITECT_A, 'architect-a.jsonl', 'architect');
    const transcriptB = await writeAgentTranscript(cwd, ARCHITECT_B, 'architect-b.jsonl', 'architect');

    const firstSpawn = await dispatchCodexNativeHook({
      hook_event_name: 'PreToolUse',
      cwd,
      session_id: NATIVE_ROOT,
      thread_id: NATIVE_ROOT,
      tool_name: 'collaboration.spawn_agent',
      tool_input: { agent_role: 'architect', prompt: 'PRIVATE_REPLACEMENT_PROMPT_1' },
    }, { cwd });
    assert.equal(firstSpawn.outputJson, null);
    await startAgentChild(ARCHITECT_A, transcriptA, 'architect-turn-1');
    await stopAgentChild(ARCHITECT_A, 'architect-turn-1');

    const replacementSpawn = await dispatchCodexNativeHook({
      hook_event_name: 'PreToolUse',
      cwd,
      session_id: NATIVE_ROOT,
      thread_id: NATIVE_ROOT,
      tool_name: 'collaboration.spawn_agent',
      tool_input: { agent_role: 'architect', prompt: 'PRIVATE_REPLACEMENT_PROMPT_2' },
    }, { cwd });
    assert.ok(replacementSpawn.outputJson);
    const advisory = String(replacementSpawn.outputJson.systemMessage);
    assert.match(advisory, new RegExp(ARCHITECT_A));
    assert.match(advisory, /followup_task/);
    assert.match(advisory, /new_lane_reason/);
    assert.match(advisory, /non-blocking/i);
    assert.doesNotMatch(advisory, /proves? compliance|compliant re-review/i);
    assert.equal(replacementSpawn.outputJson.decision, undefined);
    assert.equal((replacementSpawn.outputJson.hookSpecificOutput as Record<string, unknown>).permissionDecision, undefined);
    assert.equal(
      (replacementSpawn.outputJson.hookSpecificOutput as Record<string, unknown>).additionalContext,
      advisory,
    );

    const beforeStart = await readSubagentTrackingState(cwd);
    const pendingReplacement = dispatchDecisions(beforeStart)[1];
    assert.equal(pendingReplacement?.action, 'spawn');
    assert.equal(pendingReplacement?.prior_child_id, ARCHITECT_A);
    assert.equal(pendingReplacement?.resulting_child_id, 'unknown');
    assert.equal(pendingReplacement?.reason_code, 'unknown');
    assert.equal(pendingReplacement?.prior_child_completion, 'completed');

    await startAgentChild(ARCHITECT_B, transcriptB, 'architect-turn-1');
    await stopAgentChild(ARCHITECT_B, 'architect-turn-1');

    const tracker = await readSubagentTrackingState(cwd);
    const session = tracker.sessions[CANONICAL_SESSION];
    const architectThreads = Object.values(session?.threads ?? {})
      .filter((thread) => thread.kind === 'subagent' && thread.mode === 'architect')
      .map((thread) => thread.thread_id)
      .sort();
    assert.deepEqual(architectThreads, [ARCHITECT_A, ARCHITECT_B].sort());
    assert.ok(session?.threads[ARCHITECT_A]?.completed_at);
    assert.ok(session?.threads[ARCHITECT_B]?.completed_at);
    assert.equal(session?.threads[ARCHITECT_A]?.direct_child_root_id, NATIVE_ROOT);
    assert.equal(session?.threads[ARCHITECT_B]?.direct_child_root_id, NATIVE_ROOT);

    const decisions = dispatchDecisions(tracker);
    assert.equal(decisions.length, 2);
    assert.equal(decisions[1]?.resulting_child_id, ARCHITECT_B);
    assert.equal(decisions[1]?.child_completion, 'completed');

    const logs = await readHookLogs(cwd);
    const serialized = JSON.stringify({ tracker, logs, ralplanState: await readRalplanState(cwd) });
    assertDispatchMetadataPresent(serialized);
    assertNoPrivatePromptText(serialized, ['PRIVATE_REPLACEMENT_PROMPT_1', 'PRIVATE_REPLACEMENT_PROMPT_2']);
  });

  it('suppresses the advisory when the leader records requirements_changed for a Critic replacement and starts a new review cycle without erasing lineage', async () => {
    await setupRalplanFixture();
    const transcriptA = await writeAgentTranscript(cwd, CRITIC_A, 'critic-a.jsonl', 'critic');
    const transcriptB = await writeAgentTranscript(cwd, CRITIC_B, 'critic-b.jsonl', 'critic');

    const firstSpawn = await dispatchCodexNativeHook({
      hook_event_name: 'PreToolUse',
      cwd,
      session_id: NATIVE_ROOT,
      thread_id: NATIVE_ROOT,
      tool_name: 'collaboration.spawn_agent',
      tool_input: { agent_type: 'critic', prompt: 'PRIVATE_CRITIC_PROMPT_1' },
    }, { cwd });
    assert.equal(firstSpawn.outputJson, null);
    await startAgentChild(CRITIC_A, transcriptA, 'critic-turn-1', 'critic');
    await stopAgentChild(CRITIC_A, 'critic-turn-1', 'critic');

    await writeRalplanReplacementReason('critic', 'requirements_changed');

    const replacementSpawn = await dispatchCodexNativeHook({
      hook_event_name: 'PreToolUse',
      cwd,
      session_id: NATIVE_ROOT,
      thread_id: NATIVE_ROOT,
      tool_name: 'collaboration.spawn_agent',
      tool_input: { agent_type: 'critic', prompt: 'PRIVATE_CRITIC_PROMPT_2' },
    }, { cwd });
    assert.equal(replacementSpawn.outputJson, null);

    await startAgentChild(CRITIC_B, transcriptB, 'critic-turn-1', 'critic');
    await stopAgentChild(CRITIC_B, 'critic-turn-1', 'critic');

    const tracker = await readSubagentTrackingState(cwd);
    const decisions = dispatchDecisions(tracker);
    assert.equal(decisions.length, 2);
    assert.equal(decisions[0]?.role, 'critic');
    assert.equal(decisions[0]?.resulting_child_id, CRITIC_A);
    assert.equal(decisions[1]?.role, 'critic');
    assert.equal(decisions[1]?.prior_child_id, CRITIC_A);
    assert.equal(decisions[1]?.resulting_child_id, CRITIC_B);
    assert.equal(decisions[1]?.reason_code, 'requirements_changed');
    assert.equal(decisions[1]?.review_cycle, 1);
    assert.equal(tracker.sessions[CANONICAL_SESSION]?.ralplan_dispatch?.review_cycle, 1);

    const state = await readRalplanState(cwd);
    assert.equal(state.active, true);
    assert.equal(state.mode, 'ralplan');
    assert.equal(state.new_lane_reason ?? null, null);

    const logs = await readHookLogs(cwd);
    const serialized = JSON.stringify({ tracker, logs, ralplanState: state });
    assertDispatchMetadataPresent(serialized);
    assert.equal(serialized.includes('requirements_changed'), true);
    assertNoPrivatePromptText(serialized, ['PRIVATE_CRITIC_PROMPT_1', 'PRIVATE_CRITIC_PROMPT_2']);
  });

  it('records continuation_unavailable when explicit capability evidence reports native subagents unsupported and a replacement reason is supplied', async () => {
    await setupRalplanFixture();
    const transcriptA = await writeAgentTranscript(cwd, ARCHITECT_A, 'architect-a.jsonl', 'architect');

    const firstSpawn = await dispatchCodexNativeHook({
      hook_event_name: 'PreToolUse',
      cwd,
      session_id: NATIVE_ROOT,
      thread_id: NATIVE_ROOT,
      tool_name: 'collaboration.spawn_agent',
      tool_input: { agent_role: 'architect', prompt: 'PRIVATE_UNAVAILABLE_PROMPT_1' },
    }, { cwd });
    assert.equal(firstSpawn.outputJson, null);
    await startAgentChild(ARCHITECT_A, transcriptA, 'architect-turn-1');
    await stopAgentChild(ARCHITECT_A, 'architect-turn-1');

    await writeRalplanReplacementReason('architect', 'continuation_unavailable');

    const replacementSpawn = await dispatchCodexNativeHook({
      hook_event_name: 'PreToolUse',
      cwd,
      session_id: NATIVE_ROOT,
      thread_id: NATIVE_ROOT,
      tool_name: 'collaboration.spawn_agent',
      tool_input: { agent_role: 'architect', prompt: 'PRIVATE_UNAVAILABLE_PROMPT_2' },
      omx_runtime_capabilities: { native_subagents: false },
    }, { cwd });
    assert.equal(replacementSpawn.outputJson, null);

    const tracker = await readSubagentTrackingState(cwd);
    const decisions = dispatchDecisions(tracker);
    assert.equal(decisions.length, 2);
    assert.equal(decisions[1]?.reason_code, 'continuation_unavailable');
    assert.equal(decisions[1]?.continuation_capability, 'unavailable');
    assert.equal(decisions[1]?.prior_child_id, ARCHITECT_A);

    const logs = await readHookLogs(cwd);
    const serialized = JSON.stringify({ tracker, logs });
    assertDispatchMetadataPresent(serialized);
    assertNoPrivatePromptText(serialized, ['PRIVATE_UNAVAILABLE_PROMPT_1', 'PRIVATE_UNAVAILABLE_PROMPT_2']);
  });

  it('treats opaque, missing, and Planner roles as non-target roles without a false replacement warning', async () => {
    await setupRalplanFixture();
    const transcriptA = await writeAgentTranscript(cwd, ARCHITECT_A, 'architect-a.jsonl', 'architect');

    const firstSpawn = await dispatchCodexNativeHook({
      hook_event_name: 'PreToolUse',
      cwd,
      session_id: NATIVE_ROOT,
      thread_id: NATIVE_ROOT,
      tool_name: 'collaboration.spawn_agent',
      tool_input: { agent_role: 'architect', prompt: 'PRIVATE_OPAQUE_PROMPT_0' },
    }, { cwd });
    assert.equal(firstSpawn.outputJson, null);
    await startAgentChild(ARCHITECT_A, transcriptA, 'architect-turn-1');
    await stopAgentChild(ARCHITECT_A, 'architect-turn-1');

    for (const toolInput of [
      { agent_role: 'opaque', prompt: 'PRIVATE_OPAQUE_PROMPT_1' },
      { prompt: 'PRIVATE_MISSING_ROLE_PROMPT_2' },
      { agent_type: 'planner', prompt: 'PRIVATE_PLANNER_PROMPT_3' },
    ]) {
      const result = await dispatchCodexNativeHook({
        hook_event_name: 'PreToolUse',
        cwd,
        session_id: NATIVE_ROOT,
        thread_id: NATIVE_ROOT,
        tool_name: 'collaboration.spawn_agent',
        tool_input: toolInput,
      }, { cwd });
      assert.equal(result.outputJson, null, JSON.stringify(toolInput));
    }

    const tracker = await readSubagentTrackingState(cwd);
    assert.equal(dispatchDecisions(tracker).length, 1);
    const logs = await readHookLogs(cwd);
    const serialized = JSON.stringify({ tracker, logs });
    assertNoPrivatePromptText(serialized, [
      'PRIVATE_OPAQUE_PROMPT_0',
      'PRIVATE_OPAQUE_PROMPT_1',
      'PRIVATE_MISSING_ROLE_PROMPT_2',
      'PRIVATE_PLANNER_PROMPT_3',
    ]);
  });

  it('produces no dispatch output or telemetry for a non-Ralplan spawn', async () => {
    await writeSessionStart(cwd, CANONICAL_SESSION, {
      nativeSessionId: NATIVE_ROOT,
      pid: process.pid,
    });

    const spawn = await dispatchCodexNativeHook({
      hook_event_name: 'PreToolUse',
      cwd,
      session_id: NATIVE_ROOT,
      thread_id: NATIVE_ROOT,
      tool_name: 'collaboration.spawn_agent',
      tool_input: { agent_role: 'architect', prompt: 'PRIVATE_NON_RALPLAN_PROMPT' },
    }, { cwd });
    assert.equal(spawn.outputJson, null);

    const tracker = await readSubagentTrackingState(cwd);
    assert.equal(tracker.sessions[CANONICAL_SESSION]?.ralplan_dispatch, undefined);
    const logs = await readHookLogs(cwd);
    assert.equal(logs.some((entry) => String(entry.event ?? '').startsWith('ralplan_dispatch')), false);
    const serialized = JSON.stringify({ tracker, logs });
    assertNoPrivatePromptText(serialized, ['PRIVATE_NON_RALPLAN_PROMPT']);
  });

  it('audits only direct next-review assignments to an exact tracked child and leaves outcome unknown', async () => {
    await setupRalplanFixture({ autopilot: false });
    const transcript = await writeAgentTranscript(cwd, ARCHITECT_A, 'architect-send-input.jsonl', 'architect');
    await dispatchCodexNativeHook({
      hook_event_name: 'PreToolUse', cwd, session_id: NATIVE_ROOT, thread_id: NATIVE_ROOT,
      tool_name: 'collaboration.spawn_agent', tool_input: { agent_role: 'architect', prompt: 'PRIVATE_SEND_INPUT_SPAWN' },
    }, { cwd });
    await startAgentChild(ARCHITECT_A, transcript, 'architect-send-input-turn');

    const sendInput = async (message: string, extra: Record<string, unknown> = {}, toolUseId = 'send-input-review') => dispatchCodexNativeHook({
      hook_event_name: 'PreToolUse', cwd, session_id: NATIVE_ROOT, thread_id: NATIVE_ROOT,
      tool_name: 'multi_agent_v1send_input',
      tool_use_id: toolUseId,
      tool_input: { target: ARCHITECT_A, message, ...extra },
    }, { cwd });

    const approvalQuestion = `${REVIEW_CONTINUATION_MARKER}\nCould you please review the updated plan? Return APPROVE or ITERATE.`;
    await sendInput(approvalQuestion);
    let decisions = dispatchDecisions(await readSubagentTrackingState(cwd));
    assert.equal(decisions.length, 2);
    assert.equal(decisions[1]?.action, 'continue');
    assert.equal(decisions[1]?.role, 'architect');
    assert.equal(decisions[1]?.prior_child_id, ARCHITECT_A);
    assert.equal(decisions[1]?.continuation_capability, 'available');
    assert.equal(decisions[1]?.resulting_child_id, 'unknown');
    assert.equal(decisions[1]?.child_completion, 'unknown');
    assert.equal(decisions[1]?.child_verdict, 'unknown');

    await dispatchCodexNativeHook({
      hook_event_name: 'PostToolUse', cwd, session_id: NATIVE_ROOT, thread_id: NATIVE_ROOT,
      tool_name: 'multi_agent_v1send_input', tool_use_id: 'send-input-review',
      tool_input: { target: ARCHITECT_A, message: approvalQuestion },
      tool_response: { success: true },
    }, { cwd });
    decisions = dispatchDecisions(await readSubagentTrackingState(cwd));
    assert.equal(decisions[1]?.child_completion, 'unknown');
    assert.equal(decisions[1]?.child_verdict, 'unknown');

    const failedReview = `${REVIEW_CONTINUATION_MARKER}\nPlease review the current plan.`;
    await sendInput(failedReview, {}, 'send-input-failed');
    await dispatchCodexNativeHook({
      hook_event_name: 'PostToolUse', cwd, session_id: NATIVE_ROOT, thread_id: NATIVE_ROOT,
      tool_name: 'multi_agent_v1.send_input', tool_use_id: 'send-input-failed',
      tool_input: { target: ARCHITECT_A, message: failedReview },
      tool_response: { error: 'delivery failed' },
    }, { cwd });
    decisions = dispatchDecisions(await readSubagentTrackingState(cwd));
    assert.equal(decisions[2]?.continuation_failed, true);
    assert.equal(decisions[2]?.child_completion, 'unknown');
    assert.equal(decisions[2]?.child_verdict, 'unknown');

    await sendInput(`${REVIEW_CONTINUATION_MARKER}\nI addressed your findings. Please re-review the revised plan and return a verdict.`, {}, 'send-input-addressed-findings');
    await sendInput(`${REVIEW_CONTINUATION_MARKER}\nRevision 2 is ready. Please review the revised plan.`, {}, 'send-input-revision-ready');
    await sendInput(`${REVIEW_CONTINUATION_MARKER}\nPlease re-review the implementation plan.`, {}, 'send-input-re-review');
    await sendInput(`${REVIEW_CONTINUATION_MARKER}\nPlease re-review the plan. Never mind the formatting nits; focus on rollback.`, {}, 'send-input-focus-rollback');
    await sendInput(`${REVIEW_CONTINUATION_MARKER}\nPlease re-review the plan. Never mind that formatting nit; focus on rollback.`, {}, 'send-input-focus-rollback-specific-nit');
    await sendInput(`${REVIEW_CONTINUATION_MARKER}\nPlease review the plan. Don't focus on formatting; review architecture.`, {}, 'send-input-focus-architecture');
    await sendInput(`${REVIEW_CONTINUATION_MARKER}\nPlease review the plan. Never mind the review order; focus on the substance.`, {}, 'send-input-focus-substance');
    await sendInput(`${REVIEW_CONTINUATION_MARKER}\nContinue the existing whole-plan Architect lane and re-review iteration 5 now.`, {}, 'send-input-iteration-five');
    await sendInput(`${REVIEW_CONTINUATION_MARKER}\nPlease re-review iteration 5 now.`, {}, 'send-input-re-review-iteration-five');
    await sendInput(`${REVIEW_CONTINUATION_MARKER}\nReview the updated plan.`, {}, 'send-input-direct-plan-review');
    await sendInput(`${REVIEW_CONTINUATION_MARKER}\nCan you review the current plan?`, {}, 'send-input-question-plan-review');
    await sendInput(`${REVIEW_CONTINUATION_MARKER}\nWhat is the review status of the plan? Please review the updated draft.`, {}, 'send-input-status-question-then-review');
    await sendInput(`${REVIEW_CONTINUATION_MARKER}\nReview iteration.`, {}, 'send-input-un-numbered-iteration-review');
    await sendInput(`${REVIEW_CONTINUATION_MARKER}\nPlease re-review the PRD.`, {}, 'send-input-prd-review');
    await sendInput(`${REVIEW_CONTINUATION_MARKER}\nReview the spec.`, {}, 'send-input-spec-review');
    await sendInput(`${REVIEW_CONTINUATION_MARKER}\nRe-review the draft.`, {}, 'send-input-draft-review');
    await sendInput(`${REVIEW_CONTINUATION_MARKER}\nPlease review the plan. What should I adjust? Current status: draft. Do not edit or implement anything yet; don't summarize logs.`, {}, 'send-input-benign-question-constraint');
    await sendInput(`${REVIEW_CONTINUATION_MARKER}\nPlease review the plan if you have time. The appendix has a hypothetical example.`, {}, 'send-input-benign-condition-hypothetical');
    await sendInput(`${REVIEW_CONTINUATION_MARKER}\nPlease review the plan. No further review is necessary on formatting; focus on rollback.`, {}, 'send-input-limit-formatting-review-rollback');
    await sendInput(`${REVIEW_CONTINUATION_MARKER}\nPlease review the plan. Do not review formatting; focus on rollback.`, {}, 'send-input-exclude-formatting');
    await sendInput(`${REVIEW_CONTINUATION_MARKER}\nPlease review the plan. Do not review the plan's formatting; focus on rollback.`, {}, 'send-input-exclude-plan-formatting');
    await sendInput(`${REVIEW_CONTINUATION_MARKER}\nPlease review the plan. Do not review the plan format; focus on rollback.`, {}, 'send-input-exclude-plan-format');
    await sendInput(`${REVIEW_CONTINUATION_MARKER}\nPlease review the plan. Do not review the plan formatting; focus on rollback.`, {}, 'send-input-exclude-plan-formatting-bare');
    await sendInput(`${REVIEW_CONTINUATION_MARKER}\nPlease review the plan. Do not review the plan layout; focus on rollback.`, {}, 'send-input-exclude-plan-layout');
    await sendInput(`${REVIEW_CONTINUATION_MARKER}\nPlease review the plan. No need to review formatting; focus on rollback.`, {}, 'send-input-no-need-review-formatting');
    await sendInput(`${REVIEW_CONTINUATION_MARKER}\nPlease re-review .omx/plans/auth.md.`, {}, 'send-input-review-file-path');
    await sendInput(`${REVIEW_CONTINUATION_MARKER}\nPlease review:\nThe updated plan is below.`, {}, 'send-input-review-newline');
    await sendInput(`${REVIEW_CONTINUATION_MARKER}\nPlease review the revised plan and return APPROVE or ITERATE.\n\n# Revised plan\n1. Add a cancellation test with input "Cancel it."`, {}, 'send-input-review-plan-with-cancel-quoted-in-body');
    await sendInput(`${REVIEW_CONTINUATION_MARKER}\n# Updated plan\n1. Add a rollback gate\n\nPlease review the plan and return APPROVE or ITERATE.`, {}, 'send-input-review-task-after-plan');
    await sendInput(`${REVIEW_CONTINUATION_MARKER}\nPlease review this updated plan.\n\n# Updated plan\n1. Add a rollback gate`, {}, 'send-input-review-this-updated-plan');
    await sendInput(`${REVIEW_CONTINUATION_MARKER}\nPlease review that updated plan.\n\n# Updated plan\n1. Add a rollback gate`, {}, 'send-input-review-that-updated-plan');
    await sendInput(`${REVIEW_CONTINUATION_MARKER}\nReview task: Please re-review the updated plan.`, {}, 'send-input-review-task-prefixed-command');
    await sendInput(`${REVIEW_CONTINUATION_MARKER}\n# Updated plan\n1. Add a rollback gate\n\nReview task: The updated plan needs architectural review.`, {}, 'send-input-review-task-after-plan-heading');
    await sendInput(`${REVIEW_CONTINUATION_MARKER}\n# Updated plan\n1. Add a rollback gate\n\n- Please review the plan and return APPROVE or ITERATE.`, {}, 'send-input-review-bulleted-after-plan-heading');
    await sendInput(`${REVIEW_CONTINUATION_MARKER}\n# Updated plan\n1. Add a rollback gate\n\nPlease re-review it and return APPROVE or ITERATE.`, {}, 'send-input-review-attached-plan-pronoun');
    await sendInput(`${REVIEW_CONTINUATION_MARKER}\nPlease review the plan and verify users can cancel it.`, {}, 'send-input-review-plan-cancel-criterion');
    await sendInput(`${REVIEW_CONTINUATION_MARKER}\nPlease evaluate the updated plan and return APPROVE or ITERATE.`, {}, 'send-input-evaluate-updated-plan');
    await sendInput(`${REVIEW_CONTINUATION_MARKER}\nPlease evaluate the plan and verify users can cancel it.`, {}, 'send-input-evaluate-plan-cancel-criterion');
    await sendInput(`${REVIEW_CONTINUATION_MARKER}\nPlease evaluate the updated plan. Don't evaluate formatting; focus on architecture.`, {}, 'send-input-evaluate-exclude-formatting');
    await sendInput(`${REVIEW_CONTINUATION_MARKER}\nIf you need more context, ask me; please review the plan.`, {}, 'send-input-independent-review-after-condition');
    decisions = dispatchDecisions(await readSubagentTrackingState(cwd));
    assert.equal(decisions.length, 43);
    assert.deepEqual(decisions.slice(-40).map((decision) => decision?.decision_id), [
      'send-input-addressed-findings',
      'send-input-revision-ready',
      'send-input-re-review',
      'send-input-focus-rollback',
      'send-input-focus-rollback-specific-nit',
      'send-input-focus-architecture',
      'send-input-focus-substance',
      'send-input-iteration-five',
      'send-input-re-review-iteration-five',
      'send-input-direct-plan-review',
      'send-input-question-plan-review',
      'send-input-status-question-then-review',
      'send-input-un-numbered-iteration-review',
      'send-input-prd-review',
      'send-input-spec-review',
      'send-input-draft-review',
      'send-input-benign-question-constraint',
      'send-input-benign-condition-hypothetical',
      'send-input-limit-formatting-review-rollback',
      'send-input-exclude-formatting',
      'send-input-exclude-plan-formatting',
      'send-input-exclude-plan-format',
      'send-input-exclude-plan-formatting-bare',
      'send-input-exclude-plan-layout',
      'send-input-no-need-review-formatting',
      'send-input-review-file-path',
      'send-input-review-newline',
      'send-input-review-plan-with-cancel-quoted-in-body',
      'send-input-review-task-after-plan',
      'send-input-review-this-updated-plan',
      'send-input-review-that-updated-plan',
      'send-input-review-task-prefixed-command',
      'send-input-review-task-after-plan-heading',
      'send-input-review-bulleted-after-plan-heading',
      'send-input-review-attached-plan-pronoun',
      'send-input-review-plan-cancel-criterion',
      'send-input-evaluate-updated-plan',
      'send-input-evaluate-plan-cancel-criterion',
      'send-input-evaluate-exclude-formatting',
      'send-input-independent-review-after-condition',
    ]);
    for (const decision of decisions.slice(-40)) {
      assert.equal(decision?.action, 'continue');
      assert.equal(decision?.role, 'architect');
    }

    await dispatchCodexNativeHook({
      hook_event_name: 'PreToolUse', cwd, session_id: NATIVE_ROOT, thread_id: NATIVE_ROOT,
      tool_name: 'multi_agent_v1.send_input', tool_use_id: 'send-input-items-review',
      tool_input: { target: ARCHITECT_A, items: [
        { type: 'text', text: `${REVIEW_CONTINUATION_MARKER}\nReview task:` },
        { type: 'text', text: 'the updated plan.' },
      ] },
    }, { cwd });
    decisions = dispatchDecisions(await readSubagentTrackingState(cwd));
    assert.equal(decisions.length, 44);
    assert.equal(decisions[43]?.decision_id, 'send-input-items-review');
    assert.equal(decisions[43]?.action, 'continue');
    assert.equal(decisions[43]?.role, 'architect');

    await stopAgentChild(ARCHITECT_A, 'architect-send-input-turn');
    decisions = dispatchDecisions(await readSubagentTrackingState(cwd));
    assert.equal(decisions[1]?.child_completion, 'unknown');
    assert.equal(decisions[1]?.child_verdict, 'unknown');
    assert.equal(decisions[2]?.child_completion, 'unknown');
    assert.equal(decisions[2]?.child_verdict, 'unknown');

    const logs = await readHookLogs(cwd);
    assert.ok(logs.some((entry) => entry.event === 'ralplan_dispatch_decision'
      && entry.tool_name === 'multi_agent_v1.send_input'));
  });

  it('fails closed for unrelated, ambiguous, negated, conditional, interrupted, mismatched, or untracked send_input', async () => {
    await setupRalplanFixture({ autopilot: false });
    const transcript = await writeAgentTranscript(cwd, ARCHITECT_A, 'architect-send-input-reject.jsonl', 'architect');
    await dispatchCodexNativeHook({
      hook_event_name: 'PreToolUse', cwd, session_id: NATIVE_ROOT, thread_id: NATIVE_ROOT,
      tool_name: 'collaboration.spawn_agent', tool_input: { agent_role: 'architect', prompt: 'PRIVATE_SEND_INPUT_REJECT_SPAWN' },
    }, { cwd });
    await startAgentChild(ARCHITECT_A, transcript, 'architect-send-input-reject-turn');

    let attemptId = 0;
    const attempt = (toolInput: Record<string, unknown>) => dispatchCodexNativeHook({
      hook_event_name: 'PreToolUse', cwd, session_id: NATIVE_ROOT, thread_id: NATIVE_ROOT,
      tool_name: 'multi_agent_v1.send_input', available_tools: ['multi_agent_v1.send_input'],
      tool_use_id: `send-input-rejected-${++attemptId}`,
      tool_input: toolInput,
    }, { cwd });
    const rejected: Record<string, unknown>[] = [
      { target: ARCHITECT_A, message: REVIEW_CONTINUATION_MARKER },
      { target: ARCHITECT_A, message: `${REVIEW_CONTINUATION_MARKER}\nDo not review the plan.` },
      { target: ARCHITECT_A, message: `${REVIEW_CONTINUATION_MARKER}\nPlease review the plan. Don’t do that.` },
      { target: ARCHITECT_A, message: `${REVIEW_CONTINUATION_MARKER}\nPlease review the plan. Don’t review the request; summarize instead.` },
      { target: ARCHITECT_A, message: `${REVIEW_CONTINUATION_MARKER}\nPlease review the plan. Don’t review this request; summarize instead.` },
      { target: ARCHITECT_A, message: `${REVIEW_CONTINUATION_MARKER}\nPlease review the plan. Don’t review; summarize instead.` },
      { target: ARCHITECT_A, message: `${REVIEW_CONTINUATION_MARKER}\nPlease review the plan. Don’t review, just summarize.` },
      { target: ARCHITECT_A, message: `${REVIEW_CONTINUATION_MARKER}\nPlease review the plan. Don’t review anything; just summarize.` },
      { target: ARCHITECT_A, message: `${REVIEW_CONTINUATION_MARKER}\nPlease evaluate the plan. Don't evaluate it.` },
      { target: ARCHITECT_A, message: `${REVIEW_CONTINUATION_MARKER}\nPlease evaluate the plan. No need to evaluate it.` },
      { target: ARCHITECT_A, message: `${REVIEW_CONTINUATION_MARKER}\nPlease evaluate the plan. Don't evaluate at all.` },
      { target: ARCHITECT_A, message: `${REVIEW_CONTINUATION_MARKER}\nPlease evaluate the updated plan, but don't evaluate it.` },
      { target: ARCHITECT_A, message: `${REVIEW_CONTINUATION_MARKER}\nPlease evaluate the updated plan and don't evaluate it.` },
      { target: ARCHITECT_A, message: `${REVIEW_CONTINUATION_MARKER}\nIf you review the plan, return APPROVE.` },
      { target: ARCHITECT_A, message: `${REVIEW_CONTINUATION_MARKER}\nIf you evaluate the plan, return APPROVE or ITERATE.` },
      { target: ARCHITECT_A, message: `${REVIEW_CONTINUATION_MARKER}\nPlease review the plan only after I confirm.` },
      { target: ARCHITECT_A, message: `${REVIEW_CONTINUATION_MARKER}\nPlease review the plan. Don’t review.` },
      { target: ARCHITECT_A, message: `${REVIEW_CONTINUATION_MARKER}\nPlease review the plan. Don’t review at all.` },
      { target: ARCHITECT_A, message: `${REVIEW_CONTINUATION_MARKER}\nI don't want you to review the plan; just summarize it.` },
      { target: ARCHITECT_A, message: `${REVIEW_CONTINUATION_MARKER}\nPlease review the plan. Actually, don't.` },
      { target: ARCHITECT_A, message: `${REVIEW_CONTINUATION_MARKER}\nPlease review the plan. Actually, don't; just summarize it instead.` },
      { target: ARCHITECT_A, message: `${REVIEW_CONTINUATION_MARKER}\nPlease review the plan. Actually, don't—just summarize it instead.` },
      { target: ARCHITECT_A, message: `${REVIEW_CONTINUATION_MARKER}\nPlease review the plan. Actually, don't. Just summarize it instead.` },
      { target: ARCHITECT_A, message: `${REVIEW_CONTINUATION_MARKER}\nPlease review the plan. Do not.` },
      { target: ARCHITECT_A, message: `${REVIEW_CONTINUATION_MARKER}\nPlease review the plan. No, that’s okay.` },
      { target: ARCHITECT_A, message: `${REVIEW_CONTINUATION_MARKER}\nPlease review the plan. Cancel it.` },
      { target: ARCHITECT_A, message: `${REVIEW_CONTINUATION_MARKER}\nPlease review the plan.\n\nCancel it.` },
      { target: ARCHITECT_A, message: `${REVIEW_CONTINUATION_MARKER}\nPlease review the plan.\n- Cancel it.` },
      { target: ARCHITECT_A, message: `${REVIEW_CONTINUATION_MARKER}\nPlease review the revised plan and return APPROVE or ITERATE.\n\n# Revised plan\n1. Add a cancellation test with input "Cancel it."\n\nCancel it.` },
      { target: ARCHITECT_A, message: `${REVIEW_CONTINUATION_MARKER}\nPlease review the revised plan and return APPROVE or ITERATE.\n\n# Revised plan\n1. Add a cancellation test with input "Cancel it."\nCancel it.` },
      { target: ARCHITECT_A, message: `${REVIEW_CONTINUATION_MARKER}\nPlease review the revised plan and return APPROVE or ITERATE.\n\n# Revised plan\n1. Add a cancellation test with input "Cancel it."\n\n- Cancel it.` },
      { target: ARCHITECT_A, message: `${REVIEW_CONTINUATION_MARKER}\nContinue here and report current status only.` },
      { target: ARCHITECT_A, message: `${REVIEW_CONTINUATION_MARKER}\nWhat is the status of the plan?` },
      { target: ARCHITECT_A, message: `${REVIEW_CONTINUATION_MARKER}\nWhat is the review status of the plan?` },
      { target: ARCHITECT_A, message: `${REVIEW_CONTINUATION_MARKER}\nWhat is the review status of the plan today?` },
      { target: ARCHITECT_A, message: `${REVIEW_CONTINUATION_MARKER}\nWhat's the review status of the plan?` },
      { target: ARCHITECT_A, message: `${REVIEW_CONTINUATION_MARKER}\nWhat's the review status of the plan? Please let me know.` },
      { target: ARCHITECT_A, message: `${REVIEW_CONTINUATION_MARKER}\nReview task: What's the review status of the plan?` },
      { target: ARCHITECT_A, message: `${REVIEW_CONTINUATION_MARKER}\nReview task: What's the review status of the draft?` },
      { target: ARCHITECT_A, message: `${REVIEW_CONTINUATION_MARKER}\nReview task: What's the review status of the draft? Please let me know.` },
      { target: ARCHITECT_A, message: `${REVIEW_CONTINUATION_MARKER}\nReview task: What's the status of the plan? Please let me know.` },
      { target: ARCHITECT_A, message: `${REVIEW_CONTINUATION_MARKER}\n# Updated plan\n1. Add a rollback gate\n\nReview task: The updated plan status is unclear.` },
      { target: ARCHITECT_A, message: `${REVIEW_CONTINUATION_MARKER}\nReview task: Could you tell me the review status of the draft? Please let me know.` },
      { target: ARCHITECT_A, message: `${REVIEW_CONTINUATION_MARKER}\nPlease review the plan. No further review is necessary.` },
      { target: ARCHITECT_A, message: `${REVIEW_CONTINUATION_MARKER}\nPlease review the plan. No further review is necessary, thanks.` },
      { target: ARCHITECT_A, message: `${REVIEW_CONTINUATION_MARKER}\nPlease review the plan. No additional review is needed.` },
      { target: ARCHITECT_A, message: `${REVIEW_CONTINUATION_MARKER}\nPlease review status.` },
      { target: ARCHITECT_A, message: `${REVIEW_CONTINUATION_MARKER}\nPlease review the plan status only.` },
      { target: ARCHITECT_A, message: `${REVIEW_CONTINUATION_MARKER}\nPlease evaluate the plan status only.` },
      { target: ARCHITECT_A, message: `${REVIEW_CONTINUATION_MARKER}\nPlease review the status of the plan and report status only.` },
      { target: ARCHITECT_A, message: `${REVIEW_CONTINUATION_MARKER}\nPlease review the current status of the plan and report status only.` },
      { target: ARCHITECT_A, message: `${REVIEW_CONTINUATION_MARKER}\nPlease review the plan’s current status only.` },
      { target: ARCHITECT_A, message: `${REVIEW_CONTINUATION_MARKER}\nPlease review the plan’s current status and report status only.` },
      { target: ARCHITECT_A, message: `${REVIEW_CONTINUATION_MARKER}\nCancel that request.` },
      { target: ARCHITECT_A, message: 'Please review the revised plan.' },
      { target: ARCHITECT_A, message: 'Please review the plan only after I confirm.' },
      { target: ARCHITECT_A, message: 'Please review the plan. Please do not review it.' },
      { target: ARCHITECT_A, message: 'Please review the plan. Scratch that.' },
      { target: ARCHITECT_A, message: 'Please review the plan summary email.' },
      { target: ARCHITECT_A, message: `Please review the implementation plan.\n${REVIEW_CONTINUATION_MARKER}` },
      { target: ARCHITECT_A, message: 'Please summarize the plan.' },
      { target: ARCHITECT_A, message: 'The plan needs review.' },
      { target: ARCHITECT_A, message: 'Do not review the plan.' },
      { target: ARCHITECT_A, message: 'If you review the plan, return APPROVE.' },
      { target: ARCHITECT_A, message: 'If anything else is needed, ask me. Please review the plan.' },
      { target: ARCHITECT_A, message: 'Please review the plan.', interrupt: true },
      { target: ARCHITECT_A, message: 'Please review the plan hypothetically.' },
      { target: ARCHITECT_A, message: 'Please review the plan. No, just summarize it.' },
      { target: ARCHITECT_A, message: 'Please review the plan. No need to re-review it.' },
      { target: ARCHITECT_A, message: 'Please review the plan. No further review is necessary.' },
      { target: ARCHITECT_A, message: 'Please review the plan. No additional review is needed.' },
      { target: ARCHITECT_A, message: 'Please review the plan. Ignore that request.' },
      { target: ARCHITECT_A, message: 'Please review the plan. Cancel that request.' },
      { target: ARCHITECT_A, message: "Please review the plan. Actually, don't review it." },
      { target: ARCHITECT_A, message: 'Please review the plan. Disregard that request.' },
      { target: ARCHITECT_A, message: 'Please review the plan. I withdraw that request.' },
      { target: ARCHITECT_A, message: 'Please review the plan. I changed my mind.' },
      { target: ARCHITECT_A, message: `${REVIEW_CONTINUATION_MARKER}\nPlease review the plan. Never mind.` },
      { target: ARCHITECT_A, message: `${REVIEW_CONTINUATION_MARKER}\nPlease review the plan. Never mind the review.` },
      { target: ARCHITECT_A, message: 'Please review the plan. I’m only quoting the prior request.' },
      { target: ARCHITECT_A, message: 'Please review the plan. Hold off for now.' },
      { target: ARCHITECT_A, message: 'Please review the plan. No, that’s okay.' },
      { target: ARCHITECT_A, message: 'Please review the plan. Don’t do that.' },
      { target: ARCHITECT_A, message: 'Please review the plan. That wasn’t an instruction.' },
      { target: ARCHITECT_A, message: "Please review the plan. That wasn't an instruction." },
      { target: ARCHITECT_A, message: `${REVIEW_CONTINUATION_MARKER}\n# Updated plan\n1. Add a rollback gate\n\nWhat is the status of it?` },
      { target: ARCHITECT_A, message: `${REVIEW_CONTINUATION_MARKER}\n# Updated plan\n1. Add a rollback gate\n\nIf you review it, return APPROVE or ITERATE.` },
      { target: ARCHITECT_A, message: `${REVIEW_CONTINUATION_MARKER}\n# Updated plan\n1. Add a rollback gate\n\nPlease review it. Scratch that.` },
      { target: ARCHITECT_A, items: [
        { type: 'text', text: 'Please review' },
        { type: 'image', text: 'the plan.' },
      ] },
      { target: ARCHITECT_A, message: 'Could you please review the updated plan? Any thoughts?' },
      { target: ARCHITECT_A, message: 'Could you please review the updated plan? Would you summarize it?' },
      { target: ARCHITECT_A, message: 'Critic, review the plan.' },
      { target: 'untracked-child', message: 'Please review the plan.' },
    ];
    for (const toolInput of rejected) {
      await attempt(toolInput);
      assert.equal(dispatchDecisions(await readSubagentTrackingState(cwd)).length, 1);
    }
    await dispatchCodexNativeHook({
      hook_event_name: 'PreToolUse', cwd, session_id: NATIVE_ROOT, thread_id: NATIVE_ROOT,
      tool_use_id: 'send-input-marked-with-id',
      tool_name: 'multi_agent_v1send_input', available_tools: ['multi_agent_v1send_input'],
      tool_input: { target: ARCHITECT_A, message: `${REVIEW_CONTINUATION_MARKER}\nPlease review the plan.` },
    }, { cwd });
    const accepted = dispatchDecisions(await readSubagentTrackingState(cwd));
    assert.equal(accepted.length, 2);
    assert.equal(accepted[1]?.role, 'architect');
    assert.equal(accepted[1]?.child_completion, 'unknown');
    assert.equal(accepted[1]?.child_verdict, 'unknown');
  });

  it('does not continue send_input to a child tracked only in another session', async () => {
    await setupRalplanFixture({ autopilot: false });
    const transcript = await writeAgentTranscript(cwd, ARCHITECT_A, 'architect-send-input-other-session.jsonl', 'architect');
    await dispatchCodexNativeHook({
      hook_event_name: 'PreToolUse', cwd, session_id: NATIVE_ROOT, thread_id: NATIVE_ROOT,
      tool_name: 'collaboration.spawn_agent', tool_input: { agent_role: 'architect', prompt: 'PRIVATE_SEND_INPUT_OTHER_SESSION_SPAWN' },
    }, { cwd });
    await startAgentChild(ARCHITECT_A, transcript, 'architect-send-input-other-session-turn');

    const trackerPath = join(cwd, '.omx', 'state', 'subagent-tracking.json');
    const tracker = await readSubagentTrackingState(cwd);
    const canonical = tracker.sessions[CANONICAL_SESSION];
    assert.ok(canonical);
    assert.ok(canonical.threads[ARCHITECT_A]);
    delete tracker.sessions[CANONICAL_SESSION];
    canonical.session_id = OTHER_SESSION;
    tracker.sessions[OTHER_SESSION] = canonical;
    await writeJson(trackerPath, tracker);

    await dispatchCodexNativeHook({
      hook_event_name: 'PreToolUse', cwd, session_id: NATIVE_ROOT, thread_id: NATIVE_ROOT,
      tool_name: 'multi_agent_v1.send_input', tool_input: { target: ARCHITECT_A, message: 'Please review the plan.' },
    }, { cwd });
    const updated = await readSubagentTrackingState(cwd);
    assert.equal(dispatchDecisions(updated).length, 0);
  });

  it('rejects marked send_input when the tracked child spawn predates the current Ralplan run', async () => {
    await setupRalplanFixture({ autopilot: false });
    const transcript = await writeAgentTranscript(cwd, ARCHITECT_A, 'architect-send-input-stale-run.jsonl', 'architect');
    await dispatchCodexNativeHook({
      hook_event_name: 'PreToolUse', cwd, session_id: NATIVE_ROOT, thread_id: NATIVE_ROOT,
      tool_name: 'collaboration.spawn_agent', tool_input: { agent_role: 'architect', prompt: 'PRIVATE_SEND_INPUT_STALE_RUN_SPAWN' },
    }, { cwd });
    await startAgentChild(ARCHITECT_A, transcript, 'architect-send-input-stale-run-turn');

    const statePath = join(cwd, '.omx', 'state', 'sessions', CANONICAL_SESSION, 'ralplan-state.json');
    const ralplanState = await readRalplanState(cwd);
    const runStartedAt = Date.parse(String(ralplanState.started_at));
    assert.ok(Number.isFinite(runStartedAt));
    await writeJson(statePath, { ...ralplanState, started_at: new Date(runStartedAt + 60_000).toISOString() });

    const attempt = (toolUseId: string) => dispatchCodexNativeHook({
      hook_event_name: 'PreToolUse', cwd, session_id: NATIVE_ROOT, thread_id: NATIVE_ROOT,
      tool_name: 'multi_agent_v1.send_input', tool_use_id: toolUseId,
      tool_input: { target: ARCHITECT_A, message: `${REVIEW_CONTINUATION_MARKER}\nReview the current plan.` },
    }, { cwd });
    await attempt('send-input-stale-run');
    assert.equal(dispatchDecisions(await readSubagentTrackingState(cwd)).length, 1);

    await writeJson(statePath, { ...ralplanState, started_at: 'not-a-timestamp' });
    await attempt('send-input-invalid-run-start');
    assert.equal(dispatchDecisions(await readSubagentTrackingState(cwd)).length, 1);
  });

  it('resolves a flattened V1 resume_agent target from its documented id field', async () => {
    await setupRalplanFixture({ autopilot: false });
    const transcript = await writeAgentTranscript(cwd, ARCHITECT_A, 'architect-resume-agent.jsonl', 'architect');
    await dispatchCodexNativeHook({
      hook_event_name: 'PreToolUse', cwd, session_id: NATIVE_ROOT, thread_id: NATIVE_ROOT,
      tool_name: 'collaboration.spawn_agent', tool_input: { agent_type: 'architect', prompt: 'PRIVATE_RESUME_AGENT_SPAWN' },
    }, { cwd });
    await startAgentChild(ARCHITECT_A, transcript, 'architect-resume-agent-turn');
    await stopAgentChild(ARCHITECT_A, 'architect-resume-agent-turn');

    await dispatchCodexNativeHook({
      hook_event_name: 'PreToolUse', cwd, session_id: NATIVE_ROOT, thread_id: NATIVE_ROOT,
      tool_name: 'multi_agent_v1resume_agent', tool_input: { id: ARCHITECT_A },
    }, { cwd });
    const decisions = dispatchDecisions(await readSubagentTrackingState(cwd));
    assert.equal(decisions.length, 2);
    assert.equal(decisions[1]?.action, 'continue');
    assert.equal(decisions[1]?.role, 'architect');
    assert.equal(decisions[1]?.prior_child_id, ARCHITECT_A);
  });
});
