import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { ralplanCommand } from '../../cli/ralplan.js';
import { writeSessionStart } from '../../hooks/session.js';
import { startMode, updateModeState } from '../../modes/base.js';
import { readSubagentTrackingState, recordRalplanDispatchDecision } from '../../subagents/tracker.js';
import { dispatchCodexNativeHook } from '../codex-native-hook.js';

const CANONICAL_SESSION = 'omx-autopilot-ralplan-e2e-session';
const NATIVE_ROOT = 'codex-autopilot-ralplan-e2e-root';
const ARCHITECT_A = 'codex-e2e-architect-a';
const ARCHITECT_B = 'codex-e2e-architect-b';
const ARCHITECT_C = 'codex-e2e-architect-c';
const CRITIC_A = 'codex-e2e-critic-a';
const CRITIC_B = 'codex-e2e-critic-b';
const CRITIC_C = 'codex-e2e-critic-c';

const HOOK_CLI = join(process.cwd(), 'dist', 'scripts', 'codex-native-hook.js');
const OMX_CLI = join(process.cwd(), 'dist', 'cli', 'omx.js');

function isolatedEnv(cwd: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  env.OMX_ROOT = cwd;
  delete env.OMX_STATE_ROOT;
  delete env.OMX_TEAM_STATE_ROOT;
  delete env.OMX_SESSION_ID;
  env.CODEX_HOME = join(cwd, 'codex-home');
  return env;
}

async function writeJson(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(value, null, 2));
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

async function readAllLogText(cwd: string): Promise<string> {
  const logsDir = join(cwd, '.omx', 'logs');
  if (!existsSync(logsDir)) return '';
  const chunks: string[] = [];
  for (const name of await readdir(logsDir)) {
    const path = join(logsDir, name);
    try {
      chunks.push(await readFile(path, 'utf8'));
    } catch {
      // Ignore non-file log entries.
    }
  }
  return chunks.join('\n');
}

async function readRalplanState(cwd: string): Promise<Record<string, unknown> & { new_lane_reason?: Record<string, unknown> | null }> {
  return JSON.parse(
    await readFile(join(cwd, '.omx', 'state', 'sessions', CANONICAL_SESSION, 'ralplan-state.json'), 'utf8'),
  ) as Record<string, unknown> & { new_lane_reason?: Record<string, unknown> | null };
}

function dispatchDecisions(state: Awaited<ReturnType<typeof readSubagentTrackingState>>): Record<string, unknown>[] {
  return (state.sessions[CANONICAL_SESSION]?.ralplan_dispatch?.decisions ?? []) as unknown as Record<string, unknown>[];
}

function assertNoPrivateText(serialized: string, privateTexts: readonly string[]): void {
  for (const text of privateTexts) {
    assert.equal(serialized.includes(text), false, `private prompt/message leaked: ${text}`);
  }
}

describe('#4809 wave 3 Autopilot-to-Ralplan native e2e', () => {
  let cwd: string;
  const originalEnv = {
    OMX_ROOT: process.env.OMX_ROOT,
    OMX_STATE_ROOT: process.env.OMX_STATE_ROOT,
    OMX_TEAM_STATE_ROOT: process.env.OMX_TEAM_STATE_ROOT,
    OMX_SESSION_ID: process.env.OMX_SESSION_ID,
    CODEX_HOME: process.env.CODEX_HOME,
  };

  beforeEach(async () => {
    cwd = await mkdtemp(join(tmpdir(), 'omx-issue-4809-e2e-'));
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

  function hook(payload: Record<string, unknown>, targetCwd = cwd): Record<string, unknown> {
    const result = spawnSync(process.execPath, [HOOK_CLI], {
      cwd: targetCwd,
      env: isolatedEnv(targetCwd),
      input: JSON.stringify(payload),
      encoding: 'utf8',
      maxBuffer: 1024 * 1024,
    });
    assert.equal(result.status, 0, `hook failed: ${result.stderr}\n${result.stdout}`);
    const output = result.stdout.trim();
    assert.ok(output.length > 0, 'hook should emit JSON output');
    return JSON.parse(output) as Record<string, unknown>;
  }

  function omxStateWrite(input: Record<string, unknown>, targetCwd = cwd): Record<string, unknown> {
    const result = spawnSync(process.execPath, [
      OMX_CLI,
      'state',
      'write',
      '--input',
      JSON.stringify(input),
      '--json',
    ], {
      cwd: targetCwd,
      env: isolatedEnv(targetCwd),
      encoding: 'utf8',
    });
    assert.equal(result.status, 0, `omx state write failed: ${result.stderr}\n${result.stdout}`);
    return JSON.parse(result.stdout.trim()) as Record<string, unknown>;
  }

  async function setupAutopilotRalplan(): Promise<void> {
    await writeSessionStart(cwd, CANONICAL_SESSION, {
      nativeSessionId: NATIVE_ROOT,
      pid: process.pid,
    });
    await startMode('autopilot', 'autopilot supervised planning', 3, cwd, CANONICAL_SESSION);
    await updateModeState('autopilot', {
      current_phase: 'ralplan',
      phase_cycle: ['deep-interview', 'ralplan', 'ultragoal'],
      handoff_artifacts: { deep_interview: 'requirements.md', ralplan: null, ultragoal: null },
    }, cwd, CANONICAL_SESSION);

    const stdout: string[] = [];
    const stderr: string[] = [];
    await ralplanCommand(
      ['start', '--task', 'native autopilot ralplan review loop', '--session', CANONICAL_SESSION, '--json'],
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
    omxStateWrite({ mode: 'ralplan', iteration: 1 });
  }

  async function writeAgentTranscript(
    childId: string,
    filename: string,
    role: 'architect' | 'critic',
    targetCwd = cwd,
  ): Promise<string> {
    const transcriptPath = join(targetCwd, filename);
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
                agent_path: `/${role}`,
              },
            },
          },
        },
      })}\n`,
    );
    return transcriptPath;
  }

  function spawnPayload(input: {
    role: string;
    prompt: string;
    toolName?: string;
    toolUseId: string;
    turnId: string;
  }): Record<string, unknown> {
    return {
      hook_event_name: 'PreToolUse',
      cwd,
      session_id: NATIVE_ROOT,
      thread_id: NATIVE_ROOT,
      turn_id: input.turnId,
      tool_name: input.toolName ?? 'collaboration.spawn_agent',
      tool_use_id: input.toolUseId,
      tool_input: { agent_role: input.role, prompt: input.prompt },
    };
  }

  function continuationPayload(input: {
    toolName?: string;
    toolUseId: string;
    target: string;
    message: string;
    turnId: string;
  }): Record<string, unknown> {
    return {
      hook_event_name: 'PreToolUse',
      cwd,
      session_id: NATIVE_ROOT,
      thread_id: NATIVE_ROOT,
      turn_id: input.turnId,
      tool_name: input.toolName ?? 'collaboration.followup_task',
      tool_use_id: input.toolUseId,
      tool_input: { target: input.target, message: input.message },
    };
  }

  function startAgent(input: {
    childId: string;
    role: 'architect' | 'critic';
    transcriptPath: string;
    turnId: string;
  }): void {
    const output = hook({
      hook_event_name: 'SubagentStart',
      cwd,
      session_id: NATIVE_ROOT,
      thread_id: NATIVE_ROOT,
      agent_id: input.childId,
      agent_type: input.role,
      transcript_path: input.transcriptPath,
      turn_id: input.turnId,
    });
    assert.deepEqual(output, {});
  }

  function childActivity(input: {
    childId: string;
    role: 'architect' | 'critic';
    transcriptPath: string;
    turnId: string;
  }): void {
    const output = hook({
      hook_event_name: 'PreToolUse',
      cwd,
      session_id: NATIVE_ROOT,
      thread_id: NATIVE_ROOT,
      agent_id: input.childId,
      agent_type: input.role,
      transcript_path: input.transcriptPath,
      turn_id: input.turnId,
      tool_name: 'Read',
      tool_use_id: `tool-activity-${input.childId}-${input.turnId}`,
      tool_input: { file_path: join(cwd, 'plan.md') },
    });
    assert.deepEqual(output, {});
  }

  function stopAgent(input: {
    childId: string;
    role?: 'architect' | 'critic';
    turnId: string;
    message?: string;
  }): void {
    const output = hook({
      hook_event_name: 'SubagentStop',
      cwd,
      session_id: NATIVE_ROOT,
      thread_id: NATIVE_ROOT,
      agent_id: input.childId,
      ...(input.role ? { agent_type: input.role } : {}),
      turn_id: input.turnId,
      last_assistant_message: input.message ?? 'ITERATE: another review pass is needed',
    });
    assert.deepEqual(output, {});
  }

  function writeReviewHistory(entries: Record<string, unknown>[]): void {
    omxStateWrite({ mode: 'ralplan', review_history: entries });
  }

  it('drives three+ non-approve Autopilot/Ralplan iterations through the built hook with lane reuse, replacements, cycles, verdict correlation, and privacy', async () => {
    await setupAutopilotRalplan();
    const transcriptA = await writeAgentTranscript(ARCHITECT_A, 'e2e-architect-a.jsonl', 'architect');
    const transcriptB = await writeAgentTranscript(ARCHITECT_B, 'e2e-architect-b.jsonl', 'architect');
    const transcriptC = await writeAgentTranscript(ARCHITECT_C, 'e2e-architect-c.jsonl', 'architect');
    const transcriptCriticA = await writeAgentTranscript(CRITIC_A, 'e2e-critic-a.jsonl', 'critic');
    const transcriptCriticB = await writeAgentTranscript(CRITIC_B, 'e2e-critic-b.jsonl', 'critic');
    const transcriptCriticC = await writeAgentTranscript(CRITIC_C, 'e2e-critic-c.jsonl', 'critic');

    const privateTexts = [
      'PRIVATE_E2E_ARCH_1_PROMPT',
      'PRIVATE_E2E_CRITIC_1_PROMPT',
      'PRIVATE_E2E_PLANNER_PROMPT',
      'PRIVATE_E2E_GATE_PROMPT',
      'PRIVATE_E2E_READ_PROMPT',
      'PRIVATE_E2E_ARCH_2_MESSAGE',
      'PRIVATE_E2E_CRITIC_2_MESSAGE',
      'PRIVATE_E2E_ARCH_FAILED_CONTINUATION_MESSAGE',
      'PRIVATE_E2E_ARCH_B_PROMPT',
      'PRIVATE_E2E_CRITIC_B_PROMPT',
      'PRIVATE_E2E_ARCH_C_PROMPT',
      'PRIVATE_E2E_CRITIC_C_PROMPT',
      'PRIVATE_E2E_STOP_MESSAGE',
    ];

    const reviewHistory: Record<string, unknown>[] = [];

    // Iteration 1: first Architect/Critic spawns.
    const archSpawn1 = hook(spawnPayload({
      role: 'architect',
      prompt: 'PRIVATE_E2E_ARCH_1_PROMPT',
      toolUseId: 'tool-arch-spawn-1',
      turnId: 'turn-arch-1',
    }));
    assert.deepEqual(archSpawn1, {});
    startAgent({ childId: ARCHITECT_A, role: 'architect', transcriptPath: transcriptA, turnId: 'arch-start-1' });
    reviewHistory.push({
      iteration: 1,
      architect_review: { agent_role: 'architect', thread_id: ARCHITECT_A, verdict: 'iterate', review_iteration: 1 },
      critic_review: null,
    });
    writeReviewHistory(reviewHistory);
    stopAgent({ childId: ARCHITECT_A, role: 'architect', turnId: 'arch-1-stop', message: 'PRIVATE_E2E_STOP_MESSAGE' });

    const criticSpawn1 = hook(spawnPayload({
      role: 'critic',
      prompt: 'PRIVATE_E2E_CRITIC_1_PROMPT',
      toolName: 'collaborationspawn_agent',
      toolUseId: 'tool-critic-spawn-1',
      turnId: 'turn-critic-1',
    }));
    assert.deepEqual(criticSpawn1, {});
    startAgent({ childId: CRITIC_A, role: 'critic', transcriptPath: transcriptCriticA, turnId: 'critic-start-1' });
    reviewHistory[0]!.critic_review = {
      agent_role: 'critic',
      thread_id: CRITIC_A,
      verdict: 'iterate',
      review_iteration: 1,
    };
    writeReviewHistory(reviewHistory);
    stopAgent({ childId: CRITIC_A, role: 'critic', turnId: 'critic-1-stop' });

    let tracker = await readSubagentTrackingState(cwd);
    let decisions = dispatchDecisions(tracker);
    assert.equal(decisions.length, 2);
    assert.equal(decisions[0]?.resulting_child_id, ARCHITECT_A);
    assert.equal(decisions[0]?.child_completion, 'completed');
    assert.equal(decisions[0]?.child_verdict, 'iterate');
    assert.equal(decisions[1]?.resulting_child_id, CRITIC_A);
    assert.equal(decisions[1]?.child_completion, 'completed');
    assert.equal(decisions[1]?.child_verdict, 'iterate');

    // Planner, quality-gate, and unrelated tool spawns/tools add no dispatch
    // output, decision, or log noise while Ralplan is active.
    const logCountBeforeNoise = (await readHookLogs(cwd)).filter(
      (entry) => String(entry.event ?? '').startsWith('ralplan_dispatch'),
    ).length;
    assert.deepEqual(hook(spawnPayload({
      role: 'planner',
      prompt: 'PRIVATE_E2E_PLANNER_PROMPT',
      toolUseId: 'tool-planner-noise',
      turnId: 'turn-planner-noise',
    })), {});
    assert.deepEqual(hook(spawnPayload({
      role: 'quality-reviewer',
      prompt: 'PRIVATE_E2E_GATE_PROMPT',
      toolUseId: 'tool-gate-noise',
      turnId: 'turn-gate-noise',
    })), {});
    assert.deepEqual(hook({
      hook_event_name: 'PreToolUse',
      cwd,
      session_id: NATIVE_ROOT,
      thread_id: NATIVE_ROOT,
      turn_id: 'turn-read-noise',
      tool_name: 'Read',
      tool_use_id: 'tool-read-noise',
      tool_input: { file_path: join(cwd, 'README.md'), prompt: 'PRIVATE_E2E_READ_PROMPT' },
    }), {});
    tracker = await readSubagentTrackingState(cwd);
    assert.equal(dispatchDecisions(tracker).length, 2);
    assert.equal(
      (await readHookLogs(cwd)).filter((entry) => String(entry.event ?? '').startsWith('ralplan_dispatch')).length,
      logCountBeforeNoise,
    );

    // Iteration 2: continue the exact same Architect and Critic lanes.
    omxStateWrite({ mode: 'ralplan', iteration: 2 });
    assert.deepEqual(hook(continuationPayload({
      toolUseId: 'tool-arch-continue-2',
      target: ARCHITECT_A,
      message: 'PRIVATE_E2E_ARCH_2_MESSAGE',
      turnId: 'turn-arch-2-continue',
    })), {});
    childActivity({
      childId: ARCHITECT_A,
      role: 'architect',
      transcriptPath: transcriptA,
      turnId: 'arch-turn-2',
    });
    reviewHistory[1] = {
      iteration: 2,
      architect_review: { agent_role: 'architect', thread_id: ARCHITECT_A, verdict: 'reject', review_iteration: 2 },
      critic_review: null,
    };
    writeReviewHistory(reviewHistory);
    stopAgent({ childId: ARCHITECT_A, role: 'architect', turnId: 'arch-2-stop' });

    assert.deepEqual(hook(continuationPayload({
      toolUseId: 'tool-critic-continue-2',
      target: CRITIC_A,
      message: 'PRIVATE_E2E_CRITIC_2_MESSAGE',
      turnId: 'turn-critic-2-continue',
    })), {});
    childActivity({
      childId: CRITIC_A,
      role: 'critic',
      transcriptPath: transcriptCriticA,
      turnId: 'critic-turn-2',
    });
    reviewHistory[1]!.critic_review = {
      agent_role: 'critic',
      thread_id: CRITIC_A,
      verdict: 'iterate',
      review_iteration: 2,
    };
    writeReviewHistory(reviewHistory);
    stopAgent({ childId: CRITIC_A, role: 'critic', turnId: 'critic-2-stop' });

    tracker = await readSubagentTrackingState(cwd);
    decisions = dispatchDecisions(tracker);
    assert.equal(decisions.length, 4);
    assert.equal(decisions[2]?.action, 'continue');
    assert.equal(decisions[2]?.role, 'architect');
    assert.equal(decisions[2]?.prior_child_id, ARCHITECT_A);
    assert.equal(decisions[2]?.resulting_child_id, ARCHITECT_A);
    assert.equal(decisions[2]?.continuation_capability, 'available');
    assert.equal(decisions[2]?.continuation_attempted, true);
    assert.equal(decisions[2]?.review_cycle, 2);
    assert.equal(decisions[2]?.child_completion, 'completed');
    assert.equal(decisions[2]?.child_verdict, 'reject');
    // Earlier verdict lineage for the same child is preserved.
    assert.equal(decisions[0]?.child_verdict, 'iterate');
    assert.equal(decisions[3]?.action, 'continue');
    assert.equal(decisions[3]?.role, 'critic');
    assert.equal(decisions[3]?.resulting_child_id, CRITIC_A);
    assert.equal(decisions[3]?.review_cycle, 2);

    // Iteration 3: failed continuation followed by a reasoned replacement.
    omxStateWrite({ mode: 'ralplan', iteration: 3 });
    const failedContinuation = continuationPayload({
      toolUseId: 'tool-arch-continue-fail-3',
      target: ARCHITECT_A,
      message: 'PRIVATE_E2E_ARCH_FAILED_CONTINUATION_MESSAGE',
      turnId: 'turn-arch-3-failed-continue',
    });
    assert.deepEqual(hook(failedContinuation), {});
    assert.deepEqual(hook({
      ...failedContinuation,
      hook_event_name: 'PostToolUse',
      tool_response: { success: false, error: 'unknown tool: collaboration.followup_task is unavailable' },
    }), {});

    const reasonWrite = omxStateWrite({
      mode: 'ralplan',
      new_lane_reason: { role: 'architect', reason_code: 'continuation_unavailable' },
    });
    assert.equal(reasonWrite.error, undefined);
    assert.equal((await readRalplanState(cwd)).new_lane_reason?.reason_code, 'continuation_unavailable');

    assert.deepEqual(hook(spawnPayload({
      role: 'architect',
      prompt: 'PRIVATE_E2E_ARCH_B_PROMPT',
      toolUseId: 'tool-arch-spawn-2',
      turnId: 'turn-arch-3-replacement',
    })), {});
    assert.equal((await readRalplanState(cwd)).new_lane_reason ?? null, null);
    startAgent({ childId: ARCHITECT_B, role: 'architect', transcriptPath: transcriptB, turnId: 'arch-b-start' });
    reviewHistory[2] = {
      iteration: 3,
      architect_review: { agent_role: 'architect', thread_id: ARCHITECT_B, verdict: 'reject', review_iteration: 3 },
      critic_review: null,
    };
    writeReviewHistory(reviewHistory);
    // Modern stop payload may omit agent_type; role is derived from the correlated decision.
    stopAgent({ childId: ARCHITECT_B, turnId: 'arch-b-stop' });

    tracker = await readSubagentTrackingState(cwd);
    decisions = dispatchDecisions(tracker);
    assert.equal(decisions.length, 6);
    assert.equal(decisions[4]?.action, 'continue');
    assert.equal(decisions[4]?.prior_child_id, ARCHITECT_A);
    assert.equal(decisions[5]?.action, 'spawn');
    assert.equal(decisions[5]?.role, 'architect');
    assert.equal(decisions[5]?.prior_child_id, ARCHITECT_A);
    assert.equal(decisions[5]?.resulting_child_id, ARCHITECT_B);
    assert.equal(decisions[5]?.reason_code, 'continuation_unavailable');
    assert.equal(decisions[5]?.continuation_attempted, true);
    assert.equal(decisions[5]?.continuation_capability, 'unavailable');
    assert.equal(decisions[5]?.review_cycle, 3);
    assert.equal(decisions[5]?.child_completion, 'completed');
    assert.equal(decisions[5]?.child_verdict, 'reject');

    // Requirements change starts a new review cycle without erasing earlier lineage.
    const requirementReasonWrite = omxStateWrite({
      mode: 'ralplan',
      new_lane_reason: { role: 'critic', reason_code: 'requirements_changed' },
    });
    assert.equal(requirementReasonWrite.error, undefined);
    assert.deepEqual(hook(spawnPayload({
      role: 'critic',
      prompt: 'PRIVATE_E2E_CRITIC_B_PROMPT',
      toolUseId: 'tool-critic-spawn-2',
      turnId: 'turn-critic-3-replacement',
    })), {});
    assert.equal((await readRalplanState(cwd)).new_lane_reason ?? null, null);
    startAgent({ childId: CRITIC_B, role: 'critic', transcriptPath: transcriptCriticB, turnId: 'critic-b-start' });
    reviewHistory[2]!.critic_review = {
      agent_role: 'critic',
      thread_id: CRITIC_B,
      verdict: 'iterate',
      review_iteration: 3,
    };
    writeReviewHistory(reviewHistory);
    stopAgent({ childId: CRITIC_B, role: 'critic', turnId: 'critic-b-stop' });

    tracker = await readSubagentTrackingState(cwd);
    decisions = dispatchDecisions(tracker);
    assert.equal(decisions.length, 7);
    assert.equal(decisions[6]?.prior_child_id, CRITIC_A);
    assert.equal(decisions[6]?.resulting_child_id, CRITIC_B);
    assert.equal(decisions[6]?.reason_code, 'requirements_changed');
    assert.equal(decisions[6]?.review_cycle, 4);
    assert.equal(tracker.sessions[CANONICAL_SESSION]?.ralplan_dispatch?.review_cycle, 4);
    // Earlier lineage and cycles remain intact.
    assert.equal(decisions[0]?.review_cycle, 1);
    assert.equal(decisions[1]?.review_cycle, 1);
    assert.equal(decisions[2]?.review_cycle, 2);
    assert.equal(decisions[5]?.review_cycle, 3);

    // A consumed reason covers only one replacement; the next unexplained
    // replacement emits the visible advisory in the final serialized output.
    const archAdvisory = hook(spawnPayload({
      role: 'architect',
      prompt: 'PRIVATE_E2E_ARCH_C_PROMPT',
      toolUseId: 'tool-arch-spawn-3',
      turnId: 'turn-arch-4-replacement',
    }));
    const archAdvisoryMessage = String(archAdvisory.systemMessage ?? '');
    assert.match(archAdvisoryMessage, new RegExp(ARCHITECT_B));
    assert.match(archAdvisoryMessage, /followup_task/);
    assert.match(archAdvisoryMessage, /new_lane_reason/);
    assert.match(archAdvisoryMessage, /non-blocking/i);
    assert.equal((archAdvisory.hookSpecificOutput as Record<string, unknown>).additionalContext, archAdvisoryMessage);
    assert.equal((archAdvisory.hookSpecificOutput as Record<string, unknown>).permissionDecision, undefined);
    assert.equal(archAdvisory.decision, undefined);

    startAgent({ childId: ARCHITECT_C, role: 'architect', transcriptPath: transcriptC, turnId: 'arch-c-start' });
    reviewHistory[3] = {
      iteration: 4,
      architect_review: { agent_role: 'architect', thread_id: ARCHITECT_C, verdict: 'iterate', review_iteration: 4 },
      critic_review: null,
    };
    writeReviewHistory(reviewHistory);
    stopAgent({ childId: ARCHITECT_C, role: 'architect', turnId: 'arch-c-stop' });

    const criticAdvisory = hook(spawnPayload({
      role: 'critic',
      prompt: 'PRIVATE_E2E_CRITIC_C_PROMPT',
      toolUseId: 'tool-critic-spawn-3',
      turnId: 'turn-critic-4-replacement',
    }));
    const criticAdvisoryMessage = String(criticAdvisory.systemMessage ?? '');
    assert.match(criticAdvisoryMessage, new RegExp(CRITIC_B));
    assert.equal((criticAdvisory.hookSpecificOutput as Record<string, unknown>).permissionDecision, undefined);
    startAgent({ childId: CRITIC_C, role: 'critic', transcriptPath: transcriptCriticC, turnId: 'critic-c-start' });
    reviewHistory[3]!.critic_review = {
      agent_role: 'critic',
      thread_id: CRITIC_C,
      verdict: 'iterate',
      review_iteration: 4,
    };
    writeReviewHistory(reviewHistory);
    stopAgent({ childId: CRITIC_C, role: 'critic', turnId: 'critic-c-stop' });

    tracker = await readSubagentTrackingState(cwd);
    decisions = dispatchDecisions(tracker);
    assert.equal(decisions.length, 9);
    assert.equal(decisions[7]?.role, 'architect');
    assert.equal(decisions[7]?.prior_child_id, ARCHITECT_B);
    assert.equal(decisions[7]?.resulting_child_id, ARCHITECT_C);
    assert.equal(decisions[7]?.reason_code, 'unknown');
    assert.equal(decisions[7]?.child_completion, 'completed');
    assert.equal(decisions[7]?.child_verdict, 'iterate');
    assert.equal(decisions[8]?.role, 'critic');
    assert.equal(decisions[8]?.prior_child_id, CRITIC_B);
    assert.equal(decisions[8]?.resulting_child_id, CRITIC_C);
    assert.equal(decisions[8]?.reason_code, 'unknown');
    assert.equal(decisions[8]?.child_completion, 'completed');
    assert.equal(decisions[8]?.child_verdict, 'iterate');

    const logs = await readHookLogs(cwd);
    assert.equal(logs.filter((entry) => entry.event === 'ralplan_dispatch_decision').length, 9);
    assert.ok(logs.filter((entry) => entry.event === 'ralplan_dispatch_child_correlated').length >= 6);
    assert.ok(logs.filter((entry) => entry.event === 'ralplan_dispatch_child_completed').length >= 8);
    assert.ok(logs.some((entry) => entry.event === 'ralplan_dispatch_decision' && entry.reason_code === 'continuation_unavailable'));
    assert.ok(logs.some((entry) => entry.event === 'ralplan_dispatch_decision' && entry.reason_code === 'requirements_changed'));

    const trackerText = await readFile(join(cwd, '.omx', 'state', 'subagent-tracking.json'), 'utf8');
    const logText = await readAllLogText(cwd);
    const ralplanText = JSON.stringify(await readRalplanState(cwd));
    assertNoPrivateText(trackerText, privateTexts);
    assertNoPrivateText(logText, privateTexts);
    assertNoPrivateText(ralplanText, privateTexts);
  });

  it('keeps non-Ralplan spawns quiet in the built hook', async () => {
    await writeSessionStart(cwd, CANONICAL_SESSION, {
      nativeSessionId: NATIVE_ROOT,
      pid: process.pid,
    });
    const output = hook(spawnPayload({
      role: 'architect',
      prompt: 'PRIVATE_NON_RALPLAN_E2E_PROMPT',
      toolUseId: 'tool-non-ralplan',
      turnId: 'turn-non-ralplan',
    }));
    assert.deepEqual(output, {});
    const tracker = await readSubagentTrackingState(cwd);
    assert.equal(tracker.sessions[CANONICAL_SESSION]?.ralplan_dispatch, undefined);
    const logs = await readHookLogs(cwd);
    assert.equal(logs.some((entry) => String(entry.event ?? '').startsWith('ralplan_dispatch')), false);
    assertNoPrivateText(JSON.stringify(tracker), ['PRIVATE_NON_RALPLAN_E2E_PROMPT']);
    assertNoPrivateText(await readAllLogText(cwd), ['PRIVATE_NON_RALPLAN_E2E_PROMPT']);
  });

  it('caps sessions.<id>.ralplan_dispatch decision growth', async () => {
    await setupAutopilotRalplan();
    for (let index = 0; index < 105; index += 1) {
      await recordRalplanDispatchDecision(cwd, {
        sessionId: CANONICAL_SESSION,
        reviewCycle: 'unknown',
        decision: {
          decision_id: `cap-decision-${index}`,
          timestamp: new Date(Date.UTC(2026, 0, 1, 0, 0, index)).toISOString(),
          action: 'spawn',
          dispatch_path: 'native-skill',
          role: 'architect',
          prior_child_id: 'unknown',
          resulting_child_id: 'unknown',
          review_cycle: 'unknown',
          continuation_capability: 'unknown',
          continuation_attempted: false,
          reason_code: 'unknown',
          prior_child_completion: 'unknown',
          prior_child_verdict: 'unknown',
          child_completion: 'unknown',
          child_verdict: 'unknown',
        },
      });
    }
    const tracker = await readSubagentTrackingState(cwd);
    const decisions = dispatchDecisions(tracker);
    assert.equal(decisions.length, 100);
    assert.equal(decisions[0]?.decision_id, 'cap-decision-5');
    assert.equal(decisions[99]?.decision_id, 'cap-decision-104');
  });

  it('correlates pending spawns FIFO with role evidence and refuses ambiguous role-free correlation', async () => {
    await setupAutopilotRalplan();
    // Two same-role spawns before any SubagentStart must correlate in order.
    assert.deepEqual(hook(spawnPayload({
      role: 'architect',
      prompt: 'PRIVATE_FIFO_ARCH_1',
      toolUseId: 'fifo-1',
      turnId: 'turn-fifo-1',
    })), {});
    assert.deepEqual(hook(spawnPayload({
      role: 'architect',
      prompt: 'PRIVATE_FIFO_ARCH_2',
      toolUseId: 'fifo-2',
      turnId: 'turn-fifo-2',
    })), {});
    const transcriptA = await writeAgentTranscript(ARCHITECT_A, 'fifo-a.jsonl', 'architect');
    const transcriptB = await writeAgentTranscript(ARCHITECT_B, 'fifo-b.jsonl', 'architect');
    startAgent({ childId: ARCHITECT_A, role: 'architect', transcriptPath: transcriptA, turnId: 'fifo-start-1' });
    startAgent({ childId: ARCHITECT_B, role: 'architect', transcriptPath: transcriptB, turnId: 'fifo-start-2' });
    let tracker = await readSubagentTrackingState(cwd);
    let decisions = dispatchDecisions(tracker);
    assert.equal(decisions[0]?.resulting_child_id, ARCHITECT_A);
    assert.equal(decisions[1]?.resulting_child_id, ARCHITECT_B);

    // Parallel Architect/Critic with role evidence correlates out of spawn order.
      const fixture = await mkdtemp(join(tmpdir(), 'omx-4809-parallel-'));
    try {
      process.env.OMX_ROOT = fixture;
      await writeSessionStart(fixture, CANONICAL_SESSION, { nativeSessionId: NATIVE_ROOT, pid: process.pid });
      await ralplanCommand(['start', '--task', 'parallel review', '--session', CANONICAL_SESSION, '--json'], {
        cwd: () => fixture,
        stdout: () => {},
        stderr: () => {},
      });
      omxStateWrite({ mode: 'ralplan', iteration: 1 }, fixture);
      // Note: hook helper uses cwd; direct dispatch with explicit cwd verifies the same path.
      await dispatchCodexNativeHook({
        ...spawnPayload({
          role: 'architect',
          prompt: 'PRIVATE_PARALLEL_ARCH',
          toolUseId: 'parallel-arch',
          turnId: 'parallel-1',
        }),
        cwd: fixture,
      }, { cwd: fixture });
      await dispatchCodexNativeHook({
        ...spawnPayload({
          role: 'critic',
          prompt: 'PRIVATE_PARALLEL_CRITIC',
          toolUseId: 'parallel-critic',
          turnId: 'parallel-2',
        }),
        cwd: fixture,
      }, { cwd: fixture });
      const criticTranscript = await writeAgentTranscript(CRITIC_A, 'parallel-critic.jsonl', 'critic', fixture);
      const archTranscript = await writeAgentTranscript(ARCHITECT_A, 'parallel-arch.jsonl', 'architect', fixture);
      await dispatchCodexNativeHook({
        hook_event_name: 'SubagentStart',
        cwd: fixture,
        session_id: NATIVE_ROOT,
        thread_id: NATIVE_ROOT,
        agent_id: CRITIC_A,
        agent_type: 'critic',
        transcript_path: criticTranscript,
        turn_id: 'parallel-critic-start',
      }, { cwd: fixture });
      await dispatchCodexNativeHook({
        hook_event_name: 'SubagentStart',
        cwd: fixture,
        session_id: NATIVE_ROOT,
        thread_id: NATIVE_ROOT,
        agent_id: ARCHITECT_A,
        agent_type: 'architect',
        transcript_path: archTranscript,
        turn_id: 'parallel-arch-start',
      }, { cwd: fixture });
      tracker = await readSubagentTrackingState(fixture);
      decisions = dispatchDecisions(tracker);
      assert.equal(decisions.find((entry) => entry.role === 'architect')?.resulting_child_id, ARCHITECT_A);
      assert.equal(decisions.find((entry) => entry.role === 'critic')?.resulting_child_id, CRITIC_A);

      // Role-free SubagentStart with multiple pending spawns is ambiguous and left unknown.
      const ambiguous = await mkdtemp(join(tmpdir(), 'omx-4809-ambiguous-'));
      try {
        process.env.OMX_ROOT = ambiguous;
        await writeSessionStart(ambiguous, CANONICAL_SESSION, { nativeSessionId: NATIVE_ROOT, pid: process.pid });
        await ralplanCommand(['start', '--task', 'ambiguous correlation', '--session', CANONICAL_SESSION, '--json'], {
          cwd: () => ambiguous,
          stdout: () => {},
          stderr: () => {},
        });
        omxStateWrite({ mode: 'ralplan', iteration: 1 }, ambiguous);
        await dispatchCodexNativeHook({
          ...spawnPayload({
            role: 'architect',
            prompt: 'PRIVATE_AMBIGUOUS_1',
            toolUseId: 'ambiguous-1',
            turnId: 'ambiguous-turn-1',
          }),
          cwd: ambiguous,
        }, { cwd: ambiguous });
        await dispatchCodexNativeHook({
          ...spawnPayload({
            role: 'critic',
            prompt: 'PRIVATE_AMBIGUOUS_2',
            toolUseId: 'ambiguous-2',
            turnId: 'ambiguous-turn-2',
          }),
          cwd: ambiguous,
        }, { cwd: ambiguous });
        const transcript = join(ambiguous, 'ambiguous-child.jsonl');
        await writeFile(transcript, `${JSON.stringify({
          type: 'session_meta',
          payload: {
            id: ARCHITECT_A,
            session_id: NATIVE_ROOT,
            source: {
              subagent: {
                thread_spawn: { parent_thread_id: NATIVE_ROOT, agent_role: 'architect' },
              },
            },
          },
        })}\n`);
        // Omit agent_type from the payload and agent_role from transcript metadata
        // to exercise unknown-role correlation without guessing.
        await writeFile(transcript, `${JSON.stringify({
          type: 'session_meta',
          payload: {
            id: ARCHITECT_A,
            session_id: NATIVE_ROOT,
            source: { subagent: { thread_spawn: { parent_thread_id: NATIVE_ROOT } } },
          },
        })}\n`);
        await dispatchCodexNativeHook({
          hook_event_name: 'SubagentStart',
          cwd: ambiguous,
          session_id: NATIVE_ROOT,
          thread_id: NATIVE_ROOT,
          agent_id: ARCHITECT_A,
          transcript_path: transcript,
          turn_id: 'ambiguous-start',
        }, { cwd: ambiguous });
        const ambiguousTracker = await readSubagentTrackingState(ambiguous);
        for (const decision of dispatchDecisions(ambiguousTracker)) {
          assert.equal(decision.resulting_child_id, 'unknown');
        }
      } finally {
        process.env.OMX_ROOT = cwd;
        await rm(ambiguous, { recursive: true, force: true });
      }
    } finally {
      process.env.OMX_ROOT = fixture;
      await rm(fixture, { recursive: true, force: true });
      process.env.OMX_ROOT = cwd;
    }
  });

  it('does not count send_input non-review messages as review continuations', async () => {
    await setupAutopilotRalplan();
    const transcriptA = await writeAgentTranscript(ARCHITECT_A, 'send-input-architect.jsonl', 'architect');
    assert.deepEqual(hook(spawnPayload({
      role: 'architect',
      prompt: 'PRIVATE_SEND_INPUT_SPAWN',
      toolUseId: 'send-input-spawn',
      turnId: 'send-input-turn-1',
    })), {});
    startAgent({ childId: ARCHITECT_A, role: 'architect', transcriptPath: transcriptA, turnId: 'send-input-start' });
    stopAgent({ childId: ARCHITECT_A, role: 'architect', turnId: 'send-input-stop' });

    const before = (await readHookLogs(cwd)).filter((entry) => String(entry.event ?? '').startsWith('ralplan_dispatch')).length;
    assert.deepEqual(hook({
      hook_event_name: 'PreToolUse',
      cwd,
      session_id: NATIVE_ROOT,
      thread_id: NATIVE_ROOT,
      turn_id: 'send-input-message',
      tool_name: 'collaboration.send_input',
      tool_use_id: 'send-input-message-tool',
      tool_input: { target: ARCHITECT_A, message: 'PRIVATE_SEND_INPUT_NON_REVIEW_MESSAGE' },
    }), {});
    assert.equal(
      (await readHookLogs(cwd)).filter((entry) => String(entry.event ?? '').startsWith('ralplan_dispatch')).length,
      before,
    );
    assert.equal(dispatchDecisions(await readSubagentTrackingState(cwd)).some((entry) => entry.action === 'continue'), false);

    // A later spawn still reports continuation_attempted=false because the
    // generic send_input was not review continuation evidence.
    const replacement = hook(spawnPayload({
      role: 'architect',
      prompt: 'PRIVATE_SEND_INPUT_REPLACEMENT',
      toolUseId: 'send-input-replacement',
      turnId: 'send-input-turn-2',
    }));
    assert.match(String(replacement.systemMessage ?? ''), new RegExp(ARCHITECT_A));
    const decisions = dispatchDecisions(await readSubagentTrackingState(cwd));
    assert.equal(decisions.length, 2);
    assert.equal(decisions[1]?.action, 'spawn');
    assert.equal(decisions[1]?.continuation_attempted, false);
  });

  it('rolls back a failed spawn decision and restores its consumed reason', async () => {
    await setupAutopilotRalplan();
    const transcriptA = await writeAgentTranscript(ARCHITECT_A, 'rollback-a.jsonl', 'architect');
    assert.deepEqual(hook(spawnPayload({
      role: 'architect',
      prompt: 'PRIVATE_ROLLBACK_1',
      toolUseId: 'rollback-spawn-1',
      turnId: 'rollback-turn-1',
    })), {});
    startAgent({ childId: ARCHITECT_A, role: 'architect', transcriptPath: transcriptA, turnId: 'rollback-start-1' });
    stopAgent({ childId: ARCHITECT_A, role: 'architect', turnId: 'rollback-stop-1' });

    omxStateWrite({
      mode: 'ralplan',
      new_lane_reason: { role: 'architect', reason_code: 'continuation_unavailable' },
    });
    const failedSpawn = spawnPayload({
      role: 'architect',
      prompt: 'PRIVATE_ROLLBACK_2',
      toolUseId: 'rollback-spawn-failed',
      turnId: 'rollback-turn-2',
    });
    assert.deepEqual(hook(failedSpawn), {});
    assert.equal((await readRalplanState(cwd)).new_lane_reason ?? null, null);
    assert.deepEqual(hook({
      ...failedSpawn,
      hook_event_name: 'PostToolUse',
      tool_response: { success: false, error: 'spawn failed before child start' },
    }), {});

    let tracker = await readSubagentTrackingState(cwd);
    let decisions = dispatchDecisions(tracker);
    assert.equal(decisions.length, 1);
    assert.equal(decisions[0]?.resulting_child_id, ARCHITECT_A);
    assert.equal((await readRalplanState(cwd)).new_lane_reason?.reason_code, 'continuation_unavailable');
    assert.ok((await readHookLogs(cwd)).some((entry) => entry.event === 'ralplan_dispatch_spawn_failed' && entry.restored_reason === true));

    // The restored reason suppresses the advisory on retry and is consumed once.
    assert.deepEqual(hook(spawnPayload({
      role: 'architect',
      prompt: 'PRIVATE_ROLLBACK_3',
      toolUseId: 'rollback-spawn-retry',
      turnId: 'rollback-turn-3',
    })), {});
    assert.equal((await readRalplanState(cwd)).new_lane_reason ?? null, null);
    tracker = await readSubagentTrackingState(cwd);
    decisions = dispatchDecisions(tracker);
    assert.equal(decisions.length, 2);
    assert.equal(decisions[1]?.resulting_child_id, 'unknown');
    assert.equal(decisions[1]?.reason_code, 'continuation_unavailable');

    const advisory = hook(spawnPayload({
      role: 'architect',
      prompt: 'PRIVATE_ROLLBACK_4',
      toolUseId: 'rollback-spawn-advisory',
      turnId: 'rollback-turn-4',
    }));
    assert.match(String(advisory.systemMessage ?? ''), new RegExp(ARCHITECT_A));
    assert.match(String(advisory.systemMessage ?? ''), /followup_task/);
    assert.equal((advisory.hookSpecificOutput as Record<string, unknown>).permissionDecision, undefined);
    tracker = await readSubagentTrackingState(cwd);
    decisions = dispatchDecisions(tracker);
    assert.equal(decisions.length, 3);
    assert.equal(decisions[2]?.prior_child_id, ARCHITECT_A);
    assert.equal(decisions[2]?.reason_code, 'unknown');
  });

  it('does not warn from an earlier run when Ralplan started_at is missing', async () => {
    await setupAutopilotRalplan();
    const transcriptA = await writeAgentTranscript(ARCHITECT_A, 'missing-start-a.jsonl', 'architect');
    const transcriptB = await writeAgentTranscript(ARCHITECT_B, 'missing-start-b.jsonl', 'architect');
    assert.deepEqual(hook(spawnPayload({
      role: 'architect',
      prompt: 'PRIVATE_MISSING_START_1',
      toolUseId: 'missing-start-1',
      turnId: 'missing-start-turn-1',
    })), {});
    startAgent({ childId: ARCHITECT_A, role: 'architect', transcriptPath: transcriptA, turnId: 'missing-start-start-1' });
    stopAgent({ childId: ARCHITECT_A, role: 'architect', turnId: 'missing-start-stop-1' });

    const ralplanPath = join(cwd, '.omx', 'state', 'sessions', CANONICAL_SESSION, 'ralplan-state.json');
    const state = await readRalplanState(cwd);
    delete state.started_at;
    await writeJson(ralplanPath, state);

    assert.deepEqual(hook(spawnPayload({
      role: 'architect',
      prompt: 'PRIVATE_MISSING_START_2',
      toolUseId: 'missing-start-2',
      turnId: 'missing-start-turn-2',
    })), {});
    startAgent({ childId: ARCHITECT_B, role: 'architect', transcriptPath: transcriptB, turnId: 'missing-start-start-2' });
    const tracker = await readSubagentTrackingState(cwd);
    const decisions = dispatchDecisions(tracker);
    assert.equal(decisions.length, 2);
    assert.equal(decisions[1]?.action, 'spawn');
    assert.equal(decisions[1]?.prior_child_id, 'unknown');
  });

  it('leaves no dangling decision or consumed reason when a spawn is denied before execution', async () => {
    await setupAutopilotRalplan();
    omxStateWrite({
      mode: 'ralplan',
      new_lane_reason: { role: 'architect', reason_code: 'continuation_unavailable' },
    });
    const oversized = spawnPayload({
      role: 'architect',
      prompt: `PRIVATE_OVERSIZED_${'x'.repeat(1_100_000)}`,
      toolUseId: 'oversized-spawn',
      turnId: 'oversized-turn',
    });
    const result = spawnSync(process.execPath, [HOOK_CLI], {
      cwd,
      env: isolatedEnv(cwd),
      input: JSON.stringify(oversized),
      encoding: 'utf8',
      maxBuffer: 1024 * 1024,
    });
    assert.equal(result.status, 0, result.stderr);
    const output = JSON.parse(result.stdout.trim()) as Record<string, unknown>;
    assert.equal((output.hookSpecificOutput as Record<string, unknown>).permissionDecision, 'deny');
    const tracker = await readSubagentTrackingState(cwd);
    assert.equal(tracker.sessions[CANONICAL_SESSION]?.ralplan_dispatch, undefined);
    assert.equal((await readRalplanState(cwd)).new_lane_reason?.reason_code, 'continuation_unavailable');
    assert.equal(
      (await readHookLogs(cwd)).some((entry) => String(entry.event ?? '').startsWith('ralplan_dispatch')),
      false,
    );
  });

  it('records continuation_unavailable and no advisory after a failed continuation is followed by a replacement', async () => {
    await setupAutopilotRalplan();
    const transcriptA = await writeAgentTranscript(ARCHITECT_A, 'failed-cont-a.jsonl', 'architect');
    assert.deepEqual(hook(spawnPayload({
      role: 'architect',
      prompt: 'PRIVATE_FAILED_CONT_SPAWN',
      toolUseId: 'failed-cont-spawn',
      turnId: 'failed-cont-turn-1',
    })), {});
    startAgent({ childId: ARCHITECT_A, role: 'architect', transcriptPath: transcriptA, turnId: 'failed-cont-start' });
    stopAgent({ childId: ARCHITECT_A, role: 'architect', turnId: 'failed-cont-stop' });

    const continuation = continuationPayload({
      toolUseId: 'failed-cont-followup',
      target: ARCHITECT_A,
      message: 'PRIVATE_FAILED_CONT_MESSAGE',
      turnId: 'failed-cont-turn-2',
    });
    assert.deepEqual(hook(continuation), {});
    assert.deepEqual(hook({
      ...continuation,
      hook_event_name: 'PostToolUse',
      tool_response: { success: false, error: 'unknown tool: collaboration.followup_task is unavailable' },
    }), {});
    omxStateWrite({
      mode: 'ralplan',
      new_lane_reason: { role: 'architect', reason_code: 'continuation_unavailable' },
    });
    assert.deepEqual(hook(spawnPayload({
      role: 'architect',
      prompt: 'PRIVATE_FAILED_CONT_REPLACEMENT',
      toolUseId: 'failed-cont-replacement',
      turnId: 'failed-cont-turn-3',
    })), {});
    const decisions = dispatchDecisions(await readSubagentTrackingState(cwd));
    assert.equal(decisions.length, 3);
    assert.equal(decisions[1]?.action, 'continue');
    assert.equal(decisions[2]?.action, 'spawn');
    assert.equal(decisions[2]?.prior_child_id, ARCHITECT_A);
    assert.equal(decisions[2]?.reason_code, 'continuation_unavailable');
    assert.equal(decisions[2]?.continuation_capability, 'unavailable');
    assert.equal(decisions[2]?.continuation_attempted, true);
    assertNoPrivateText(JSON.stringify(decisions), ['PRIVATE_FAILED_CONT_MESSAGE']);
  });
});
