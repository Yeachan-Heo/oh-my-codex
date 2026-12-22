import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { ralplanCommand } from '../../cli/ralplan.js';
import { writeSessionStart } from '../../hooks/session.js';
import { readSubagentTrackingState } from '../../subagents/tracker.js';
import { dispatchCodexNativeHook } from '../codex-native-hook.js';

const CANONICAL_SESSION = 'omx-autopilot-ralplan-session';
const NATIVE_ROOT = 'codex-autopilot-ralplan-root';
const ARCHITECT_A = 'codex-architect-a';
const ARCHITECT_B = 'codex-architect-b';

async function writeJson(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(value, null, 2));
}

async function writeArchitectTranscript(cwd: string, childId: string, filename: string): Promise<string> {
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
              agent_nickname: 'Architect',
              agent_role: 'architect',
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

  async function setupAutopilotRalplanFixture(): Promise<void> {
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

  async function startArchitectChild(
    childId: string,
    transcriptPath: string,
    turnId: string,
  ): Promise<void> {
    const result = await dispatchCodexNativeHook({
      hook_event_name: 'SubagentStart',
      cwd,
      session_id: NATIVE_ROOT,
      thread_id: NATIVE_ROOT,
      agent_id: childId,
      agent_type: 'architect',
      transcript_path: transcriptPath,
      turn_id: turnId,
    }, { cwd });
    assert.equal(result.outputJson, null);
  }

  async function stopArchitectChild(childId: string, turnId: string): Promise<void> {
    const result = await dispatchCodexNativeHook({
      hook_event_name: 'SubagentStop',
      cwd,
      session_id: NATIVE_ROOT,
      thread_id: NATIVE_ROOT,
      agent_id: childId,
      agent_type: 'architect',
      turn_id: turnId,
      last_assistant_message: 'ITERATE: plan needs another review iteration',
    }, { cwd });
    assert.equal(result.outputJson, null);
  }

  function assertNoDispatchDecisionMetadata(
    serialized: string,
    privatePrompts: readonly string[],
  ): void {
    // Wave 2 must replace these negative assertions with positive assertions for
    // privacy-safe dispatch-decision metadata (action, role, prior/resulting
    // child id, review cycle, continuation capability, reason code).
    assert.equal(serialized.includes('dispatch'), false);
    assert.equal(serialized.includes('review_cycle'), false);
    assert.equal(serialized.includes('reason_code'), false);
    assert.equal(serialized.includes('new_lane_reason'), false);
    for (const prompt of privatePrompts) {
      assert.equal(serialized.includes(prompt), false);
    }
  }

  it('keeps the same Architect child across a second non-approve review via followup_task without dispatch-decision metadata', async () => {
    await setupAutopilotRalplanFixture();
    const transcriptA = await writeArchitectTranscript(cwd, ARCHITECT_A, 'architect-a.jsonl');

    const firstSpawn = await dispatchCodexNativeHook({
      hook_event_name: 'PreToolUse',
      cwd,
      session_id: NATIVE_ROOT,
      thread_id: NATIVE_ROOT,
      tool_name: 'collaboration.spawn_agent',
      tool_input: { agent_role: 'architect', prompt: 'PRIVATE_ITERATION_1_PROMPT' },
    }, { cwd });
    assert.equal(firstSpawn.outputJson, null);
    await startArchitectChild(ARCHITECT_A, transcriptA, 'architect-turn-1');
    await stopArchitectChild(ARCHITECT_A, 'architect-turn-1');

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

    const logs = await readHookLogs(cwd);
    assertNoDispatchDecisionMetadata(
      JSON.stringify({ tracker: secondState, logs }),
      ['PRIVATE_ITERATION_1_PROMPT', 'PRIVATE_ITERATION_2_PROMPT'],
    );
  });

  it('permits a replacement Architect child across a second non-approve review with no visible warning or dispatch-decision metadata today', async () => {
    await setupAutopilotRalplanFixture();
    const transcriptA = await writeArchitectTranscript(cwd, ARCHITECT_A, 'architect-a.jsonl');
    const transcriptB = await writeArchitectTranscript(cwd, ARCHITECT_B, 'architect-b.jsonl');

    const firstSpawn = await dispatchCodexNativeHook({
      hook_event_name: 'PreToolUse',
      cwd,
      session_id: NATIVE_ROOT,
      thread_id: NATIVE_ROOT,
      tool_name: 'collaboration.spawn_agent',
      tool_input: { agent_role: 'architect', prompt: 'PRIVATE_REPLACEMENT_PROMPT_1' },
    }, { cwd });
    assert.equal(firstSpawn.outputJson, null);
    await startArchitectChild(ARCHITECT_A, transcriptA, 'architect-turn-1');
    await stopArchitectChild(ARCHITECT_A, 'architect-turn-1');

    const replacementSpawn = await dispatchCodexNativeHook({
      hook_event_name: 'PreToolUse',
      cwd,
      session_id: NATIVE_ROOT,
      thread_id: NATIVE_ROOT,
      tool_name: 'collaboration.spawn_agent',
      tool_input: { agent_role: 'architect', prompt: 'PRIVATE_REPLACEMENT_PROMPT_2' },
    }, { cwd });
    // Wave 2 must change this assertion: an unexplained replacement must emit a
    // visible warning/advisory instead of returning null silently.
    assert.equal(replacementSpawn.outputJson, null);

    await startArchitectChild(ARCHITECT_B, transcriptB, 'architect-turn-1');
    await stopArchitectChild(ARCHITECT_B, 'architect-turn-1');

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

    const logs = await readHookLogs(cwd);
    assertNoDispatchDecisionMetadata(
      JSON.stringify({ tracker, logs }),
      ['PRIVATE_REPLACEMENT_PROMPT_1', 'PRIVATE_REPLACEMENT_PROMPT_2'],
    );
  });
});
