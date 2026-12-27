import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { ralplanCommand } from '../../cli/ralplan.js';
import { writeSessionStart } from '../../hooks/session.js';
import { readSubagentTrackingState, recordSubagentTurnForSession } from '../../subagents/tracker.js';
import { dispatchCodexNativeHook } from '../codex-native-hook.js';

const CANONICAL_SESSION = 'omx-issue-5003-ralplan-session';
const NATIVE_ROOT = 'codex-issue-5003-ralplan-root';
const ARCHITECT_A = 'codex-issue-5003-architect-a';
const CRITIC_A = 'codex-issue-5003-critic-a';
const OTHER_SESSION = 'omx-issue-5003-other-session';
const CROSS_SESSION_CHILD = 'codex-issue-5003-cross-session-architect';
const UNSPAWNED_CHILD = 'codex-issue-5003-unspawned-architect';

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

function dispatchDecisions(state: Awaited<ReturnType<typeof readSubagentTrackingState>>): Record<string, unknown>[] {
  const decisions = state.sessions[CANONICAL_SESSION]?.ralplan_dispatch?.decisions;
  return (decisions ?? []) as unknown as Record<string, unknown>[];
}

describe('#5003 Ralplan V1 send_input continuation', () => {
  let cwd: string;
  const originalEnv = {
    OMX_ROOT: process.env.OMX_ROOT,
    OMX_STATE_ROOT: process.env.OMX_STATE_ROOT,
    OMX_TEAM_STATE_ROOT: process.env.OMX_TEAM_STATE_ROOT,
    OMX_SESSION_ID: process.env.OMX_SESSION_ID,
    CODEX_HOME: process.env.CODEX_HOME,
  };

  beforeEach(async () => {
    cwd = await mkdtemp(join(tmpdir(), 'omx-issue-5003-'));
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
      ['start', '--task', 'native ralplan send_input continuity', '--session', CANONICAL_SESSION, '--json'],
      {
        cwd: () => cwd,
        stdout: (line) => stdout.push(line),
        stderr: (line) => stderr.push(line),
      },
    );
    assert.equal(stderr.length, 0);
    const state = JSON.parse(stdout[0] ?? '{}') as { state?: Record<string, unknown> };
    assert.equal(state.state?.active, true);
    assert.equal(state.state?.mode, 'ralplan');
  }

  async function spawnAndCompleteRole(
    childId: string,
    role: 'architect' | 'critic',
  ): Promise<void> {
    const transcriptPath = await writeAgentTranscript(cwd, childId, `${childId}.jsonl`, role);
    const spawn = await dispatchCodexNativeHook({
      hook_event_name: 'PreToolUse',
      cwd,
      session_id: NATIVE_ROOT,
      thread_id: NATIVE_ROOT,
      tool_name: 'collaboration.spawn_agent',
      tool_use_id: `spawn-${childId}`,
      tool_input: { agent_role: role, prompt: `PRIVATE_SPAWN_PROMPT_${childId}` },
    }, { cwd });
    assert.equal(spawn.outputJson, null);

    const started = await dispatchCodexNativeHook({
      hook_event_name: 'SubagentStart',
      cwd,
      session_id: NATIVE_ROOT,
      thread_id: NATIVE_ROOT,
      agent_id: childId,
      agent_type: role,
      transcript_path: transcriptPath,
      turn_id: `start-${childId}`,
    }, { cwd });
    assert.equal(started.outputJson, null);

    const stopped = await dispatchCodexNativeHook({
      hook_event_name: 'SubagentStop',
      cwd,
      session_id: NATIVE_ROOT,
      thread_id: NATIVE_ROOT,
      agent_id: childId,
      agent_type: role,
      turn_id: `stop-${childId}`,
      last_assistant_message: 'ITERATE: plan needs another review iteration',
    }, { cwd });
    assert.equal(stopped.outputJson, null);
  }

  function sendInputPayload(input: {
    toolName?: string;
    toolUseId: string;
    toolInput: Record<string, unknown>;
  }): Parameters<typeof dispatchCodexNativeHook>[0] {
    return {
      hook_event_name: 'PreToolUse',
      cwd,
      session_id: NATIVE_ROOT,
      thread_id: NATIVE_ROOT,
      turn_id: `turn-${input.toolUseId}`,
      tool_name: input.toolName ?? 'multi_agent_v1.send_input',
      tool_use_id: input.toolUseId,
      tool_input: input.toolInput,
    };
  }

  it('records a verified V1 send_input review assignment as reviewer continuation', async () => {
    await setupRalplanFixture();
    await spawnAndCompleteRole(ARCHITECT_A, 'architect');

    const message = 'PRIVATE_VERIFIED_REVIEW_ASSIGNMENT: please re-review the revised plan and return APPROVE, ITERATE, or REJECT.';
    const result = await dispatchCodexNativeHook(sendInputPayload({
      toolUseId: 'verified-send-input',
      toolInput: { target: ARCHITECT_A, message },
    }), { cwd });
    assert.equal(result.outputJson, null);

    const tracker = await readSubagentTrackingState(cwd);
    const decisions = dispatchDecisions(tracker);
    assert.equal(decisions.length, 2);
    assert.equal(decisions[1]?.action, 'continue');
    assert.equal(decisions[1]?.role, 'architect');
    assert.equal(decisions[1]?.prior_child_id, ARCHITECT_A);
    assert.equal(decisions[1]?.resulting_child_id, ARCHITECT_A);
    assert.equal(decisions[1]?.continuation_capability, 'available');
    assert.equal(decisions[1]?.continuation_attempted, true);
    assert.equal(decisions[1]?.prior_child_completion, 'completed');
    assert.equal(decisions[1]?.child_completion, 'unknown');
    // Message delivery proves an attempted continuation, not a reviewer verdict.
    assert.equal(decisions[1]?.child_verdict, 'unknown');
    assert.equal(decisions[1]?.prior_child_verdict, 'unknown');

    const logs = await readHookLogs(cwd);
    assert.ok(logs.some((entry) => entry.event === 'ralplan_dispatch_decision' && entry.action === 'continue'));
    assert.equal(JSON.stringify({ tracker, logs }).includes(message), false);
  });

  it('accepts a verified V1 send_input review assignment delivered through items', async () => {
    await setupRalplanFixture();
    await spawnAndCompleteRole(CRITIC_A, 'critic');

    const result = await dispatchCodexNativeHook(sendInputPayload({
      toolUseId: 'verified-send-input-items',
      toolInput: {
        target: CRITIC_A,
        items: [{ type: 'text', text: 'Please review the revised plan against the quality criteria and return APPROVE or ITERATE.' }],
      },
    }), { cwd });
    assert.equal(result.outputJson, null);

    const decisions = dispatchDecisions(await readSubagentTrackingState(cwd));
    assert.equal(decisions.length, 2);
    assert.equal(decisions[1]?.action, 'continue');
    assert.equal(decisions[1]?.role, 'critic');
    assert.equal(decisions[1]?.prior_child_id, CRITIC_A);
    assert.equal(decisions[1]?.resulting_child_id, CRITIC_A);
  });

  it('does not classify unrelated V1 send_input traffic as continuation', async () => {
    await setupRalplanFixture();
    await spawnAndCompleteRole(ARCHITECT_A, 'architect');

    for (const [toolName, message] of [
      ['multi_agent_v1.send_input', 'Please check the logs and summarize status.'],
      ['collaboration.send_input', 'PRIVATE_SEND_INPUT_NON_REVIEW_MESSAGE'],
    ] as const) {
      const result = await dispatchCodexNativeHook(sendInputPayload({
        toolName,
        toolUseId: `unrelated-${toolName}`,
        toolInput: { target: ARCHITECT_A, message },
      }), { cwd });
      assert.equal(result.outputJson, null);
    }

    const decisions = dispatchDecisions(await readSubagentTrackingState(cwd));
    assert.equal(decisions.length, 1);
    assert.equal(decisions.some((entry) => entry.action === 'continue'), false);
    const logs = await readHookLogs(cwd);
    assert.equal(logs.some((entry) => entry.event === 'ralplan_dispatch_decision' && entry.action === 'continue'), false);

    const replacement = await dispatchCodexNativeHook({
      hook_event_name: 'PreToolUse',
      cwd,
      session_id: NATIVE_ROOT,
      thread_id: NATIVE_ROOT,
      tool_name: 'collaboration.spawn_agent',
      tool_use_id: 'unrelated-replacement',
      tool_input: { agent_role: 'architect', prompt: 'PRIVATE_UNRELATED_REPLACEMENT' },
    }, { cwd });
    assert.match(String(replacement.outputJson?.systemMessage ?? ''), new RegExp(ARCHITECT_A));
    const afterReplacement = dispatchDecisions(await readSubagentTrackingState(cwd));
    assert.equal(afterReplacement[1]?.action, 'spawn');
    assert.equal(afterReplacement[1]?.continuation_attempted, false);
  });

  it('treats ambiguous V1 send_input calls as insufficient continuation evidence', async () => {
    await setupRalplanFixture();
    await spawnAndCompleteRole(ARCHITECT_A, 'architect');

    const cases: Array<Record<string, unknown>> = [
      // Review verb without a concrete review assignment.
      { target: ARCHITECT_A, message: 'Review it.' },
      // Interrupt redirects the current turn instead of assigning the next review.
      {
        target: ARCHITECT_A,
        message: 'Please re-review the revised plan and return APPROVE or ITERATE.',
        interrupt: true,
      },
      // Negated review request.
      { target: ARCHITECT_A, message: 'Do not review the plan right now.' },
      // Missing message/items, missing target, and unknown target.
      { target: ARCHITECT_A },
      { message: 'Please review the revised plan and return APPROVE or ITERATE.' },
      { target: 'unknown-child', message: 'Please review the revised plan and return APPROVE or ITERATE.' },
      // Review assignment mismatched to the verified target lane.
      { target: ARCHITECT_A, message: 'As Critic, review the revised plan and return APPROVE or ITERATE.' },
    ];

    for (const [index, toolInput] of cases.entries()) {
      const result = await dispatchCodexNativeHook(sendInputPayload({
        toolUseId: `ambiguous-${index}`,
        toolInput,
      }), { cwd });
      assert.equal(result.outputJson, null, JSON.stringify(toolInput));
    }

    const decisions = dispatchDecisions(await readSubagentTrackingState(cwd));
    assert.equal(decisions.length, 1);
    const logs = await readHookLogs(cwd);
    assert.equal(logs.some((entry) => entry.event === 'ralplan_dispatch_decision' && entry.action === 'continue'), false);
  });

  it('rejects negated V1 send_input review assignments across recognized review verbs', async () => {
    await setupRalplanFixture();
    await spawnAndCompleteRole(ARCHITECT_A, 'architect');

    const negatedMessages = [
      'Please do not re-review the revised plan.',
      'Please do not evaluate the revised plan.',
      "Please don't review the revised plan.",
      'Please do not review the revised plan.',
      'Please do not assess the revised plan.',
      'Please do not reassess the revised plan.',
      "Please don't re-evaluate the revised plan.",
      'Please never re-review the revised plan.',
    ];

    for (const [index, message] of negatedMessages.entries()) {
      const result = await dispatchCodexNativeHook(sendInputPayload({
        toolUseId: `negated-assignment-${index}`,
        toolInput: { target: ARCHITECT_A, message },
      }), { cwd });
      assert.equal(result.outputJson, null, message);
    }

    const decisions = dispatchDecisions(await readSubagentTrackingState(cwd));
    assert.equal(decisions.length, 1);
    assert.equal(decisions.some((entry) => entry.action === 'continue'), false);
    const logs = await readHookLogs(cwd);
    assert.equal(logs.some((entry) => entry.event === 'ralplan_dispatch_decision' && entry.action === 'continue'), false);

    const replacement = await dispatchCodexNativeHook({
      hook_event_name: 'PreToolUse',
      cwd,
      session_id: NATIVE_ROOT,
      thread_id: NATIVE_ROOT,
      tool_name: 'collaboration.spawn_agent',
      tool_use_id: 'negated-replacement',
      tool_input: { agent_role: 'architect', prompt: 'PRIVATE_NEGATED_REPLACEMENT' },
    }, { cwd });
    assert.match(String(replacement.outputJson?.systemMessage ?? ''), new RegExp(ARCHITECT_A));
    const afterReplacement = dispatchDecisions(await readSubagentTrackingState(cwd));
    assert.equal(afterReplacement[1]?.action, 'spawn');
    assert.equal(afterReplacement[1]?.continuation_attempted, false);
  });

  it('recognizes flattened V1 send_input and resume_agent hook names', async () => {
    await setupRalplanFixture();
    await spawnAndCompleteRole(ARCHITECT_A, 'architect');
    await spawnAndCompleteRole(CRITIC_A, 'critic');

    const sendInput = await dispatchCodexNativeHook(sendInputPayload({
      toolName: 'multi_agent_v1send_input',
      toolUseId: 'flattened-send-input',
      toolInput: {
        target: ARCHITECT_A,
        message: 'Please re-review the revised plan and return APPROVE or ITERATE.',
      },
    }), { cwd });
    assert.equal(sendInput.outputJson, null);

    const resume = await dispatchCodexNativeHook({
      hook_event_name: 'PreToolUse',
      cwd,
      session_id: NATIVE_ROOT,
      thread_id: NATIVE_ROOT,
      tool_name: 'multi_agent_v1resume_agent',
      tool_use_id: 'flattened-resume',
      tool_input: { id: CRITIC_A },
    }, { cwd });
    assert.equal(resume.outputJson, null);

    const decisions = dispatchDecisions(await readSubagentTrackingState(cwd));
    const sendInputDecision = decisions.find((entry) => entry.decision_id === 'flattened-send-input');
    assert.equal(sendInputDecision?.action, 'continue');
    assert.equal(sendInputDecision?.role, 'architect');
    assert.equal(sendInputDecision?.prior_child_id, ARCHITECT_A);
    assert.equal(sendInputDecision?.resulting_child_id, ARCHITECT_A);
    const resumeDecision = decisions.find((entry) => entry.decision_id === 'flattened-resume');
    assert.equal(resumeDecision?.action, 'continue');
    assert.equal(resumeDecision?.role, 'critic');
    assert.equal(resumeDecision?.prior_child_id, CRITIC_A);
  });

  it('aligns continuation capability detection with exposed V1 send_input', async () => {
    await setupRalplanFixture();
    await spawnAndCompleteRole(ARCHITECT_A, 'architect');

    const replacement = await dispatchCodexNativeHook({
      hook_event_name: 'PreToolUse',
      cwd,
      session_id: NATIVE_ROOT,
      thread_id: NATIVE_ROOT,
      tool_name: 'collaboration.spawn_agent',
      tool_use_id: 'capability-send-input',
      available_tools: ['multi_agent_v1.spawn_agent', 'multi_agent_v1.send_input'],
      tool_input: { agent_role: 'architect', prompt: 'PRIVATE_CAPABILITY_REPLACEMENT' },
    }, { cwd });
    assert.ok(replacement.outputJson);
    const decisions = dispatchDecisions(await readSubagentTrackingState(cwd));
    assert.equal(decisions[1]?.action, 'spawn');
    assert.equal(decisions[1]?.continuation_capability, 'available');
    assert.equal(decisions[1]?.prior_child_id, ARCHITECT_A);
  });

  it('keeps V2 followup_task and V1 resume_agent continuation behavior intact', async () => {
    await setupRalplanFixture();
    await spawnAndCompleteRole(ARCHITECT_A, 'architect');
    await spawnAndCompleteRole(CRITIC_A, 'critic');

    const followup = await dispatchCodexNativeHook({
      hook_event_name: 'PreToolUse',
      cwd,
      session_id: NATIVE_ROOT,
      thread_id: NATIVE_ROOT,
      tool_name: 'collaboration.followup_task',
      tool_use_id: 'followup-continue',
      tool_input: { target: ARCHITECT_A, message: 'PRIVATE_FOLLOWUP_CONTINUE' },
    }, { cwd });
    assert.equal(followup.outputJson, null);

    const resume = await dispatchCodexNativeHook({
      hook_event_name: 'PreToolUse',
      cwd,
      session_id: NATIVE_ROOT,
      thread_id: NATIVE_ROOT,
      tool_name: 'multi_agent_v1.resume_agent',
      tool_use_id: 'resume-continue',
      tool_input: { id: CRITIC_A },
    }, { cwd });
    assert.equal(resume.outputJson, null);

    const decisions = dispatchDecisions(await readSubagentTrackingState(cwd));
    const followupDecision = decisions.find((entry) => entry.decision_id === 'followup-continue');
    assert.equal(followupDecision?.action, 'continue');
    assert.equal(followupDecision?.role, 'architect');
    assert.equal(followupDecision?.prior_child_id, ARCHITECT_A);
    const resumeDecision = decisions.find((entry) => entry.decision_id === 'resume-continue');
    assert.equal(resumeDecision?.action, 'continue');
    assert.equal(resumeDecision?.role, 'critic');
    assert.equal(resumeDecision?.prior_child_id, CRITIC_A);
  });

  it('rejects descriptive V1 send_input traffic that does not assign the next review', async () => {
    await setupRalplanFixture();
    await spawnAndCompleteRole(ARCHITECT_A, 'architect');

    const descriptiveMessages = [
      'Please note that the plan needs review.',
      'Please summarize the previous review of the revised plan and return the summary.',
    ];
    for (const [index, message] of descriptiveMessages.entries()) {
      const result = await dispatchCodexNativeHook(sendInputPayload({
        toolUseId: `descriptive-traffic-${index}`,
        toolInput: { target: ARCHITECT_A, message },
      }), { cwd });
      assert.equal(result.outputJson, null, message);
    }

    const decisions = dispatchDecisions(await readSubagentTrackingState(cwd));
    assert.equal(decisions.length, 1);
    assert.equal(decisions.some((entry) => entry.action === 'continue'), false);
    const logs = await readHookLogs(cwd);
    assert.equal(logs.some((entry) => entry.event === 'ralplan_dispatch_decision' && entry.action === 'continue'), false);

    const replacement = await dispatchCodexNativeHook({
      hook_event_name: 'PreToolUse',
      cwd,
      session_id: NATIVE_ROOT,
      thread_id: NATIVE_ROOT,
      tool_name: 'collaboration.spawn_agent',
      tool_use_id: 'descriptive-replacement',
      tool_input: { agent_role: 'architect', prompt: 'PRIVATE_DESCRIPTIVE_REPLACEMENT' },
    }, { cwd });
    assert.match(String(replacement.outputJson?.systemMessage ?? ''), new RegExp(ARCHITECT_A));
    const afterReplacement = dispatchDecisions(await readSubagentTrackingState(cwd));
    assert.equal(afterReplacement[1]?.action, 'spawn');
    assert.equal(afterReplacement[1]?.continuation_attempted, false);
  });

  it('rejects V1 send_input assignments explicitly addressed to the other reviewer role', async () => {
    await setupRalplanFixture();
    await spawnAndCompleteRole(ARCHITECT_A, 'architect');
    await spawnAndCompleteRole(CRITIC_A, 'critic');

    const conflictingRoleMessages: Array<{ target: string; message: string }> = [
      {
        target: ARCHITECT_A,
        message: 'Please have the Critic review the revised plan and return APPROVE or ITERATE.',
      },
      {
        target: ARCHITECT_A,
        message: 'Please ask the Critic to review the revised plan and return APPROVE or ITERATE.',
      },
      {
        target: ARCHITECT_A,
        message: 'Critic: please review the revised plan and return APPROVE or ITERATE.',
      },
      {
        target: ARCHITECT_A,
        message: 'To the Critic: please review the revised plan and return APPROVE or ITERATE.',
      },
      {
        target: CRITIC_A,
        message: 'Please have the Architect review the revised plan and return APPROVE or ITERATE.',
      },
    ];
    for (const [index, payload] of conflictingRoleMessages.entries()) {
      const result = await dispatchCodexNativeHook(sendInputPayload({
        toolUseId: `conflicting-role-${index}`,
        toolInput: payload,
      }), { cwd });
      assert.equal(result.outputJson, null, payload.message);
    }

    const decisions = dispatchDecisions(await readSubagentTrackingState(cwd));
    assert.equal(decisions.length, 2);
    assert.equal(decisions.some((entry) => entry.action === 'continue'), false);
    const logs = await readHookLogs(cwd);
    assert.equal(logs.some((entry) => entry.event === 'ralplan_dispatch_decision' && entry.action === 'continue'), false);
  });

  it('accepts explicit addressee forms that match the tracked reviewer role', async () => {
    await setupRalplanFixture();
    await spawnAndCompleteRole(CRITIC_A, 'critic');

    const message = 'Please have the Critic review the revised plan and return APPROVE or ITERATE.';
    const result = await dispatchCodexNativeHook(sendInputPayload({
      toolUseId: 'matching-addressee',
      toolInput: { target: CRITIC_A, message },
    }), { cwd });
    assert.equal(result.outputJson, null);

    const decisions = dispatchDecisions(await readSubagentTrackingState(cwd));
    assert.equal(decisions.length, 2);
    assert.equal(decisions[1]?.action, 'continue');
    assert.equal(decisions[1]?.role, 'critic');
    assert.equal(decisions[1]?.prior_child_id, CRITIC_A);
    assert.equal(decisions[1]?.resulting_child_id, CRITIC_A);
  });

  it('rejects conflicting continuation target aliases', async () => {
    await setupRalplanFixture();
    await spawnAndCompleteRole(ARCHITECT_A, 'architect');
    await spawnAndCompleteRole(CRITIC_A, 'critic');

    const reviewMessage = 'Please review the revised plan and return APPROVE or ITERATE.';
    const conflictingInputs: Array<{ toolName?: string; toolInput: Record<string, unknown> }> = [
      {
        toolInput: { target: ARCHITECT_A, id: CRITIC_A, message: reviewMessage },
      },
      {
        toolInput: { target: CRITIC_A, agent_id: ARCHITECT_A, message: reviewMessage },
      },
      {
        toolInput: { target: ARCHITECT_A, thread_id: 'unknown-child', message: reviewMessage },
      },
      {
        toolName: 'collaboration.followup_task',
        toolInput: { target: ARCHITECT_A, id: CRITIC_A, message: 'PRIVATE_FOLLOWUP_CONFLICT' },
      },
    ];
    for (const [index, input] of conflictingInputs.entries()) {
      const result = await dispatchCodexNativeHook(sendInputPayload({
        toolName: input.toolName,
        toolUseId: `conflicting-target-${index}`,
        toolInput: input.toolInput,
      }), { cwd });
      assert.equal(result.outputJson, null, JSON.stringify(input.toolInput));
    }

    const decisions = dispatchDecisions(await readSubagentTrackingState(cwd));
    assert.equal(decisions.length, 2);
    assert.equal(decisions.some((entry) => entry.action === 'continue'), false);
    const logs = await readHookLogs(cwd);
    assert.equal(logs.some((entry) => entry.event === 'ralplan_dispatch_decision' && entry.action === 'continue'), false);
  });

  it('accepts continuation when target aliases identify the same tracked child', async () => {
    await setupRalplanFixture();
    await spawnAndCompleteRole(ARCHITECT_A, 'architect');

    const result = await dispatchCodexNativeHook(sendInputPayload({
      toolUseId: 'matching-target-aliases',
      toolInput: {
        target: ARCHITECT_A,
        id: ARCHITECT_A,
        message: 'Please review the revised plan and return APPROVE or ITERATE.',
      },
    }), { cwd });
    assert.equal(result.outputJson, null);

    const decisions = dispatchDecisions(await readSubagentTrackingState(cwd));
    assert.equal(decisions.length, 2);
    assert.equal(decisions[1]?.action, 'continue');
    assert.equal(decisions[1]?.role, 'architect');
    assert.equal(decisions[1]?.prior_child_id, ARCHITECT_A);
    assert.equal(decisions[1]?.resulting_child_id, ARCHITECT_A);
  });

  it('rejects nominal, descriptive, and reported V1 send_input review prose', async () => {
    await setupRalplanFixture();
    await spawnAndCompleteRole(ARCHITECT_A, 'architect');

    const proseMessages = [
      'Evaluation of the revised plan is complete.',
      'Verdict for the revised plan: APPROVE.',
      'Review of the revised plan is complete. Please wait for further instructions.',
      'Please review the logs for errors; the plan review is already complete.',
      'The prior note said: “Please review the revised plan and return APPROVE or ITERATE.”',
      'The prior note said: Please review the revised plan and return APPROVE or ITERATE.',
      'The previous instruction reported that you should review the revised plan.',
    ];
    for (const [index, message] of proseMessages.entries()) {
      const result = await dispatchCodexNativeHook(sendInputPayload({
        toolUseId: `prose-send-input-${index}`,
        toolInput: { target: ARCHITECT_A, message },
      }), { cwd });
      assert.equal(result.outputJson, null, message);
    }

    const decisions = dispatchDecisions(await readSubagentTrackingState(cwd));
    assert.equal(decisions.length, 1);
    assert.equal(decisions.some((entry) => entry.action === 'continue'), false);
    const logs = await readHookLogs(cwd);
    assert.equal(logs.some((entry) => entry.event === 'ralplan_dispatch_decision' && entry.action === 'continue'), false);
  });

  it('rejects V1 send_input review directives whose plan target belongs to a later clause', async () => {
    await setupRalplanFixture();
    await spawnAndCompleteRole(ARCHITECT_A, 'architect');

    const laterClauseMessages = [
      'Please review the logs for errors and check whether the plan review is complete.',
      'Please review the logs for errors but note that the plan review is already complete.',
      'Please evaluate the logs then check whether the plan was revised.',
      'Please assess the logs while the plan review remains pending.',
      'Please review the logs because the plan review is late.',
      'Please review the logs so the plan review can proceed.',
      'Please review the logs or check whether the plan review is complete.',
    ];
    for (const [index, message] of laterClauseMessages.entries()) {
      const result = await dispatchCodexNativeHook(sendInputPayload({
        toolUseId: `later-clause-send-input-${index}`,
        toolInput: { target: ARCHITECT_A, message },
      }), { cwd });
      assert.equal(result.outputJson, null, message);
    }

    const decisions = dispatchDecisions(await readSubagentTrackingState(cwd));
    assert.equal(decisions.length, 1);
    assert.equal(decisions.some((entry) => entry.action === 'continue'), false);
    const logs = await readHookLogs(cwd);
    assert.equal(logs.some((entry) => entry.event === 'ralplan_dispatch_decision' && entry.action === 'continue'), false);
  });

  it('rejects hypothetical, exemplifying, reported, prior-note, and blockquoted V1 send_input review directives', async () => {
    await setupRalplanFixture();
    await spawnAndCompleteRole(ARCHITECT_A, 'architect');

    const framedMessages = [
      'If the tests fail, please review the revised plan.',
      'For example, please review the revised plan.',
      'Suppose I later write: please review the revised plan.',
      'The Critic asked me: please review the revised plan.',
      'The prior note said the following.\nPlease review the revised plan.',
      '> Please review the revised plan',
    ];
    for (const [index, message] of framedMessages.entries()) {
      const result = await dispatchCodexNativeHook(sendInputPayload({
        toolUseId: `framed-send-input-${index}`,
        toolInput: { target: ARCHITECT_A, message },
      }), { cwd });
      assert.equal(result.outputJson, null, message);
    }

    const decisions = dispatchDecisions(await readSubagentTrackingState(cwd));
    assert.equal(decisions.length, 1);
    assert.equal(decisions.some((entry) => entry.action === 'continue'), false);
    const logs = await readHookLogs(cwd);
    assert.equal(logs.some((entry) => entry.event === 'ralplan_dispatch_decision' && entry.action === 'continue'), false);
  });

  it('accepts unambiguous V1 send_input review directives across contextual lead-ins', async () => {
    await setupRalplanFixture();
    await spawnAndCompleteRole(ARCHITECT_A, 'architect');

    const acceptedMessages = [
      'Please review the revised plan and return APPROVE or ITERATE.',
      'As the Critic noted earlier, please re-review the revised plan and return APPROVE.',
      'The Critic said the draft was thin, so please review the revised plan.',
    ];
    for (const [index, message] of acceptedMessages.entries()) {
      const result = await dispatchCodexNativeHook(sendInputPayload({
        toolUseId: `contextual-send-input-${index}`,
        toolInput: { target: ARCHITECT_A, message },
      }), { cwd });
      assert.equal(result.outputJson, null, message);
    }

    const decisions = dispatchDecisions(await readSubagentTrackingState(cwd));
    assert.equal(decisions.length, 1 + acceptedMessages.length);
    for (const [index] of acceptedMessages.entries()) {
      const decision = decisions[1 + index];
      assert.equal(decision?.decision_id, `contextual-send-input-${index}`);
      assert.equal(decision?.action, 'continue');
      assert.equal(decision?.role, 'architect');
      assert.equal(decision?.prior_child_id, ARCHITECT_A);
    }
  });

  it('accepts coordinated noun objects and verdict-return instructions in V1 send_input review directives', async () => {
    await setupRalplanFixture();
    await spawnAndCompleteRole(ARCHITECT_A, 'architect');

    const acceptedMessages = [
      'Please re-review and return APPROVE or ITERATE.',
      'Please review the changes and the revised plan.',
      'Please review the risks and acceptance criteria.',
      'Please re-review the updated file and return your verdict.',
      'Please review the revised plan and return APPROVE.',
    ];
    for (const [index, message] of acceptedMessages.entries()) {
      const result = await dispatchCodexNativeHook(sendInputPayload({
        toolUseId: `coordinated-send-input-${index}`,
        toolInput: { target: ARCHITECT_A, message },
      }), { cwd });
      assert.equal(result.outputJson, null, message);
    }

    const decisions = dispatchDecisions(await readSubagentTrackingState(cwd));
    assert.equal(decisions.length, 1 + acceptedMessages.length);
    for (const [index] of acceptedMessages.entries()) {
      const decision = decisions[1 + index];
      assert.equal(decision?.decision_id, `coordinated-send-input-${index}`);
      assert.equal(decision?.action, 'continue');
      assert.equal(decision?.role, 'architect');
      assert.equal(decision?.prior_child_id, ARCHITECT_A);
    }
  });

  it('accepts an incidental opposite-role mention when it is not the directive addressee', async () => {
    await setupRalplanFixture();
    await spawnAndCompleteRole(ARCHITECT_A, 'architect');

    const result = await dispatchCodexNativeHook(sendInputPayload({
      toolUseId: 'incidental-role-mention',
      toolInput: {
        target: ARCHITECT_A,
        message: 'As the Critic noted earlier, please re-review the revised plan and return APPROVE or ITERATE.',
      },
    }), { cwd });
    assert.equal(result.outputJson, null);

    const decisions = dispatchDecisions(await readSubagentTrackingState(cwd));
    assert.equal(decisions.length, 2);
    assert.equal(decisions[1]?.action, 'continue');
    assert.equal(decisions[1]?.role, 'architect');
    assert.equal(decisions[1]?.prior_child_id, ARCHITECT_A);
    assert.equal(decisions[1]?.resulting_child_id, ARCHITECT_A);
  });

  it('validates every populated target alias across tool_input and toolInput containers', async () => {
    await setupRalplanFixture();
    await spawnAndCompleteRole(ARCHITECT_A, 'architect');
    await spawnAndCompleteRole(CRITIC_A, 'critic');

    const reviewMessage = 'Please review the revised plan and return APPROVE or ITERATE.';
    const rejectedToolInputs: Array<Record<string, unknown>> = [
      { target: ARCHITECT_A, id: 42, message: reviewMessage },
      { target: ARCHITECT_A, thread_id: '', message: reviewMessage },
      { target: null, message: reviewMessage },
    ];
    for (const [index, toolInput] of rejectedToolInputs.entries()) {
      const result = await dispatchCodexNativeHook(sendInputPayload({
        toolUseId: `malformed-alias-${index}`,
        toolInput,
      }), { cwd });
      assert.equal(result.outputJson, null, JSON.stringify(toolInput));
    }
    const rejectedPayloads: Array<Record<string, unknown>> = [
      {
        ...sendInputPayload({
          toolUseId: 'cross-container-conflict',
          toolInput: { target: ARCHITECT_A, message: reviewMessage },
        }),
        toolInput: { id: CRITIC_A },
      },
      {
        ...sendInputPayload({
          toolUseId: 'cross-container-malformed',
          toolInput: { target: ARCHITECT_A, message: reviewMessage },
        }),
        toolInput: { id: 42 },
      },
      {
        ...sendInputPayload({
          toolUseId: 'cross-container-empty',
          toolInput: { target: ARCHITECT_A, message: reviewMessage },
        }),
        toolInput: { id: '  ' },
      },
    ];
    for (const payload of rejectedPayloads) {
      const result = await dispatchCodexNativeHook(payload as Parameters<typeof dispatchCodexNativeHook>[0], { cwd });
      assert.equal(result.outputJson, null, JSON.stringify(payload));
    }

    let decisions = dispatchDecisions(await readSubagentTrackingState(cwd));
    assert.equal(decisions.length, 2);
    assert.equal(decisions.some((entry) => entry.action === 'continue'), false);

    const accepted = await dispatchCodexNativeHook({
      ...sendInputPayload({
        toolUseId: 'cross-container-same-child',
        toolInput: { target: ARCHITECT_A, message: reviewMessage },
      }),
      toolInput: { id: ARCHITECT_A },
    }, { cwd });
    assert.equal(accepted.outputJson, null);
    decisions = dispatchDecisions(await readSubagentTrackingState(cwd));
    assert.equal(decisions.length, 3);
    assert.equal(decisions[2]?.action, 'continue');
    assert.equal(decisions[2]?.role, 'architect');
  });

  it('rejects supplied V1 send_input roles that are malformed or conflict with the tracked child', async () => {
    await setupRalplanFixture();
    await spawnAndCompleteRole(ARCHITECT_A, 'architect');

    const message = 'Please review the revised plan and return APPROVE or ITERATE.';
    const rejectedToolInputs: Array<Record<string, unknown>> = [
      { target: ARCHITECT_A, agent_role: 'critic', message },
      { target: ARCHITECT_A, agent_role: 42, message },
      { target: ARCHITECT_A, agent_role: '', message },
      { target: ARCHITECT_A, agent_role: 'planner', message },
      { target: ARCHITECT_A, agent_role: 'architect', agentType: 'critic', message },
    ];
    for (const [index, toolInput] of rejectedToolInputs.entries()) {
      const result = await dispatchCodexNativeHook(sendInputPayload({
        toolUseId: `conflicting-supplied-role-${index}`,
        toolInput,
      }), { cwd });
      assert.equal(result.outputJson, null, JSON.stringify(toolInput));
    }
    const crossContainerConflict = await dispatchCodexNativeHook({
      ...sendInputPayload({
        toolUseId: 'cross-container-role-conflict',
        toolInput: { target: ARCHITECT_A, agent_role: 'architect', message },
      }),
      toolInput: { agentType: 'critic' },
    }, { cwd });
    assert.equal(crossContainerConflict.outputJson, null);

    let decisions = dispatchDecisions(await readSubagentTrackingState(cwd));
    assert.equal(decisions.length, 1);
    assert.equal(decisions.some((entry) => entry.action === 'continue'), false);

    const accepted = await dispatchCodexNativeHook(sendInputPayload({
      toolUseId: 'matching-supplied-role',
      toolInput: { target: ARCHITECT_A, agent_role: 'architect', message },
    }), { cwd });
    assert.equal(accepted.outputJson, null);
    decisions = dispatchDecisions(await readSubagentTrackingState(cwd));
    assert.equal(decisions.length, 2);
    assert.equal(decisions[1]?.action, 'continue');
    assert.equal(decisions[1]?.role, 'architect');
  });

  it('rejects V1 send_input continuation for a child outside the active session or Ralplan run', async () => {
    await setupRalplanFixture();
    await spawnAndCompleteRole(ARCHITECT_A, 'architect');
    await recordSubagentTurnForSession(cwd, {
      sessionId: OTHER_SESSION,
      threadId: CROSS_SESSION_CHILD,
      kind: 'subagent',
      role: 'architect',
      mode: 'architect',
      timestamp: new Date().toISOString(),
    });
    await recordSubagentTurnForSession(cwd, {
      sessionId: CANONICAL_SESSION,
      threadId: UNSPAWNED_CHILD,
      kind: 'subagent',
      role: 'architect',
      mode: 'architect',
      timestamp: new Date().toISOString(),
    });

    const message = 'Please review the revised plan and return APPROVE or ITERATE.';
    for (const [index, target] of [CROSS_SESSION_CHILD, UNSPAWNED_CHILD].entries()) {
      const result = await dispatchCodexNativeHook(sendInputPayload({
        toolUseId: `unbound-target-${index}`,
        toolInput: { target, message },
      }), { cwd });
      assert.equal(result.outputJson, null, target);
    }

    const ralplanStatePath = join(cwd, '.omx', 'state', 'sessions', CANONICAL_SESSION, 'ralplan-state.json');
    const ralplanState = JSON.parse(await readFile(ralplanStatePath, 'utf8')) as Record<string, unknown>;
    await writeFile(
      ralplanStatePath,
      JSON.stringify({
        ...ralplanState,
        started_at: new Date(Date.now() + 60_000).toISOString(),
      }, null, 2),
    );
    const staleRun = await dispatchCodexNativeHook(sendInputPayload({
      toolUseId: 'stale-run-target',
      toolInput: { target: ARCHITECT_A, message },
    }), { cwd });
    assert.equal(staleRun.outputJson, null);

    const decisions = dispatchDecisions(await readSubagentTrackingState(cwd));
    assert.equal(decisions.length, 1);
    assert.equal(decisions.some((entry) => entry.action === 'continue'), false);
  });

  it('keeps prior-cycle completion and verdict out of a new V1 send_input continuation', async () => {
    await setupRalplanFixture();
    await spawnAndCompleteRole(ARCHITECT_A, 'architect');

    const ralplanStatePath = join(cwd, '.omx', 'state', 'sessions', CANONICAL_SESSION, 'ralplan-state.json');
    const ralplanState = JSON.parse(await readFile(ralplanStatePath, 'utf8')) as Record<string, unknown>;
    await writeFile(
      ralplanStatePath,
      JSON.stringify({
        ...ralplanState,
        review_history: [{
          iteration: 1,
          architect_review: {
            agent_role: 'architect',
            thread_id: ARCHITECT_A,
            verdict: 'approve',
            review_iteration: 1,
          },
        }],
      }, null, 2),
    );

    const result = await dispatchCodexNativeHook(sendInputPayload({
      toolUseId: 'continuation-after-approve',
      toolInput: {
        target: ARCHITECT_A,
        message: 'Please re-review the revised plan and return APPROVE or ITERATE.',
      },
    }), { cwd });
    assert.equal(result.outputJson, null);

    const decisions = dispatchDecisions(await readSubagentTrackingState(cwd));
    assert.equal(decisions.length, 2);
    assert.equal(decisions[1]?.action, 'continue');
    assert.equal(decisions[1]?.prior_child_completion, 'completed');
    assert.equal(decisions[1]?.prior_child_verdict, 'approve');
    assert.equal(decisions[1]?.child_completion, 'unknown');
    assert.equal(decisions[1]?.child_verdict, 'unknown');
  });
});
