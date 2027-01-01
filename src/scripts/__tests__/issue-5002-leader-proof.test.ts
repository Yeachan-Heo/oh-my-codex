import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { writeSessionStart } from '../../hooks/session.js';
import {
  readSubagentTrackingState,
  recordNativeSubagentAuthorityObservation,
} from '../../subagents/tracker.js';
import { projectAdvisoryReviewLifecycle } from '../../ralplan/advisory-evidence.js';
import { dispatchCodexNativeHook } from '../codex-native-hook.js';

const TRACKED_ENV_KEYS = [
  'HOME',
  'CODEX_HOME',
  'OMX_ROOT',
  'OMX_STATE_ROOT',
  'OMX_TEAM_STATE_ROOT',
  'OMX_TEAM_WORKER',
  'OMX_TEAM_INTERNAL_WORKER',
  'OMX_TEAM_LEADER_CWD',
  'OMX_SESSION_ID',
  'TMUX',
  'TMUX_PANE',
] as const;

type TrackedEnvKey = (typeof TRACKED_ENV_KEYS)[number];

async function writeJson(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`, 'utf-8');
}

async function writeSessionMeta(path: string, payload: Record<string, unknown>): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify({ type: 'session_meta', payload })}\n`, 'utf-8');
}

describe('issue #5002 explicit Leader ownership proof', () => {
  const priorEnv = new Map<TrackedEnvKey, string | undefined>();
  let rootDir: string;
  let cwd: string;
  let codexHome: string;

  beforeEach(async () => {
    for (const key of TRACKED_ENV_KEYS) {
      priorEnv.set(key, process.env[key]);
      delete process.env[key];
    }
    rootDir = await mkdtemp(join(tmpdir(), 'omx-issue-5002-'));
    cwd = join(rootDir, 'work');
    const home = join(rootDir, 'home');
    codexHome = join(home, '.codex');
    await mkdir(join(cwd, '.omx'), { recursive: true });
    await mkdir(join(codexHome, 'sessions'), { recursive: true });
    await writeFile(join(cwd, '.omx', 'managed'), 'issue-5002 fixture\n');
    process.env.HOME = home;
    process.env.CODEX_HOME = codexHome;
  });

  afterEach(async () => {
    for (const key of TRACKED_ENV_KEYS) {
      const value = priorEnv.get(key);
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    priorEnv.clear();
    await rm(rootDir, { recursive: true, force: true });
  });

  function runNotifyHook(payload: Record<string, unknown>) {
    const notifyHook = join(process.cwd(), 'dist', 'scripts', 'notify-hook.js');
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      HOME: process.env.HOME,
      CODEX_HOME: codexHome,
      OMX_ROOT: '',
      OMX_STATE_ROOT: '',
      OMX_TEAM_STATE_ROOT: '',
      OMX_TEAM_WORKER: '',
      OMX_TEAM_INTERNAL_WORKER: '',
      OMX_TEAM_LEADER_CWD: '',
    };
    delete env.OMX_SESSION_ID;
    return spawnSync(process.execPath, [notifyHook, JSON.stringify(payload)], {
      cwd,
      encoding: 'utf-8',
      env,
    });
  }

  async function readTurnLogEntries(): Promise<Array<Record<string, unknown>>> {
    const logsDir = join(cwd, '.omx', 'logs');
    const names = (await readdir(logsDir).catch(() => [] as string[]))
      .filter((name) => name.startsWith('turns-') && name.endsWith('.jsonl'));
    const entries: Array<Record<string, unknown>> = [];
    for (const name of names) {
      const lines = (await readFile(join(logsDir, name), 'utf-8')).trim().split('\n').filter(Boolean);
      for (const line of lines) entries.push(JSON.parse(line) as Record<string, unknown>);
    }
    return entries;
  }

  async function installTurnCompleteCapturePlugin() {
    const eventsPath = join(rootDir, 'plugin-turn-events.jsonl');
    await mkdir(join(cwd, '.omx', 'hooks'), { recursive: true });
    await writeFile(
      join(cwd, '.omx', 'hooks', 'capture-turn-events.mjs'),
      `import { appendFileSync } from 'node:fs';
export function onHookEvent(event) {
  appendFileSync(${JSON.stringify(eventsPath)}, JSON.stringify({
    event: event.event,
    source: event.source,
    session_id: event.session_id,
    thread_id: event.thread_id,
    turn_id: event.turn_id,
  }) + '\\n');
}
`,
    );
    return async () => {
      const text = await readFile(eventsPath, 'utf8').catch(() => '');
      return text.trim().split('\n').filter(Boolean).map((line) => JSON.parse(line) as Record<string, unknown>);
    };
  }

  async function writeRootTranscript(threadId: string): Promise<void> {
    await writeSessionMeta(join(codexHome, 'sessions', `rollout-${threadId}.jsonl`), {
      id: threadId,
      session_id: threadId,
      cwd,
      source: 'cli',
    });
  }

  async function writeChildTranscript(
    threadId: string,
    parentThreadId: string,
    role: string,
  ): Promise<string> {
    const path = join(codexHome, 'sessions', `rollout-${threadId}.jsonl`);
    await writeSessionMeta(path, {
      id: threadId,
      session_id: parentThreadId,
      source: {
        subagent: {
          thread_spawn: {
            parent_thread_id: parentThreadId,
            agent_role: role,
          },
        },
      },
    });
    return path;
  }

  async function writeAdvisoryFixtures(sessionId: string, rootId: string, leaderThreadId?: string) {
    await mkdir(join(cwd, '.omx', 'plans'), { recursive: true });
    await mkdir(join(cwd, '.omx', 'artifacts'), { recursive: true });
    await writeFile(join(cwd, '.omx', 'plans', 'plan.md'), '# plan\n');
    await writeFile(join(cwd, '.omx', 'artifacts', 'architect.md'), 'APPROVE\n');
    await writeFile(join(cwd, '.omx', 'artifacts', 'critic.md'), 'APPROVE\n');
    const thread = (threadId: string, role: string, firstSeen: string, completed: string) => ({
      thread_id: threadId,
      kind: 'subagent',
      role,
      provenance_kind: 'native_subagent',
      direct_child_root_id: rootId,
      direct_child_parent_id: rootId,
      scope: 'ralplan-advisory:generation-first-turn',
      first_seen_at: firstSeen,
      last_seen_at: completed,
      completed_at: completed,
      turn_count: 1,
    });
    await writeJson(join(cwd, '.omx', 'state', 'subagent-tracking.json'), {
      schemaVersion: 1,
      sessions: {
        [sessionId]: {
          session_id: sessionId,
          ...(leaderThreadId ? { leader_thread_id: leaderThreadId } : {}),
          updated_at: '2026-08-28T00:00:03.000Z',
          threads: {
            architect: thread('architect', 'architect', '2026-08-28T00:00:00.000Z', '2026-08-28T00:00:01.000Z'),
            critic: thread('critic', 'critic', '2026-08-28T00:00:02.000Z', '2026-08-28T00:00:03.000Z'),
          },
        },
      },
    });
  }

  function advisoryLifecycleInput(sessionId: string, rootId: string) {
    return {
      cwd,
      sessionId,
      generationId: 'generation-first-turn',
      activationTurnId: 'turn-a',
      activationCreatedAt: '2026-08-27T23:59:59.000Z',
      rootThreadId: rootId,
      iteration: 1,
      planPaths: ['.omx/plans/plan.md'],
      architect: { threadId: 'architect', artifactPath: '.omx/artifacts/architect.md', verdict: 'approve' },
      critic: { threadId: 'critic', artifactPath: '.omx/artifacts/critic.md', verdict: 'approve' },
    };
  }

  async function writeActiveCancelState(sessionId: string, threadId: string) {
    const sessionDir = join(cwd, '.omx', 'state', 'sessions', sessionId);
    await writeJson(join(sessionDir, 'autopilot-state.json'), {
      active: true,
      mode: 'autopilot',
      current_phase: 'deep-interview',
      session_id: sessionId,
      thread_id: threadId,
      workingDirectory: cwd,
    });
    await writeJson(join(sessionDir, 'skill-active-state.json'), {
      active: true,
      skill: 'autopilot',
      phase: 'deep-interview',
      session_id: sessionId,
      thread_id: threadId,
      active_skills: [{
        active: true,
        skill: 'autopilot',
        phase: 'deep-interview',
        session_id: sessionId,
        thread_id: threadId,
      }],
    });
    return sessionDir;
  }

  async function runCancel(rootId: string, threadId: string, agentId?: string) {
    return await dispatchCodexNativeHook({
      hook_event_name: 'PreToolUse',
      cwd,
      session_id: rootId,
      thread_id: threadId,
      ...(agentId ? { agent_id: agentId } : {}),
      tool_name: 'Bash',
      tool_input: { command: 'omx cancel' },
    }, { cwd });
  }

  it('does not promote a notify-fallback first child before the root is tracked (#5002 fixture)', async () => {
    const sessionId = 'omx-5002-fixture';
    const rootId = 'codex-5002-root';
    const exploreId = 'codex-5002-explore';
    const architectId = 'codex-5002-architect';
    const criticId = 'codex-5002-critic';
    await writeSessionStart(cwd, sessionId, { nativeSessionId: rootId, pid: process.pid });
    await writeRootTranscript(rootId);

    const childBeforeRoot = runNotifyHook({
      type: 'agent-turn-complete',
      cwd,
      session_id: sessionId,
      'thread-id': exploreId,
      'turn-id': 'explore-turn-1',
      'input-messages': ['[notify-fallback] synthesized from rollout task_complete'],
      'last-assistant-message': 'explore finished',
      source: 'notify-fallback-watcher',
    });
    assert.equal(childBeforeRoot.status, 0, childBeforeRoot.stderr || childBeforeRoot.stdout);

    let tracking = await readSubagentTrackingState(cwd);
    assert.equal(tracking.sessions[sessionId]?.leader_thread_id, undefined);
    assert.equal(tracking.sessions[sessionId]?.threads?.[exploreId], undefined);
    assert.equal(
      Object.values(tracking.sessions).some((session) =>
        Object.values(session.threads).some((thread) => thread.kind === 'leader')),
      false,
    );
    const unknownLog = (await readTurnLogEntries()).find((entry) => entry.turn_id === 'explore-turn-1');
    assert.equal(unknownLog?.ownership, 'unknown');

    const rootNotify = runNotifyHook({
      type: 'agent-turn-complete',
      cwd,
      session_id: sessionId,
      thread_id: rootId,
      turn_id: 'root-turn-1',
      input_messages: ['root prompt'],
      last_assistant_message: 'root finished',
    });
    assert.equal(rootNotify.status, 0, rootNotify.stderr || rootNotify.stdout);
    tracking = await readSubagentTrackingState(cwd);
    assert.equal(tracking.sessions[sessionId]?.leader_thread_id, rootId);
    assert.equal(tracking.sessions[sessionId]?.threads?.[rootId]?.kind, 'leader');

    for (const [threadId, role] of [[architectId, 'architect'], [criticId, 'critic']] as const) {
      const transcriptPath = await writeChildTranscript(threadId, rootId, role);
      const started = await dispatchCodexNativeHook({
        hook_event_name: 'SubagentStart',
        cwd,
        session_id: rootId,
        thread_id: rootId,
        agent_id: threadId,
        agent_type: role,
        transcript_path: transcriptPath,
        turn_id: `${role}-turn-1`,
      }, { cwd });
      assert.equal(started.outputJson, null);
      const childNotify = runNotifyHook({
        type: 'agent-turn-complete',
        cwd,
        session_id: sessionId,
        'thread-id': threadId,
        'turn-id': `${role}-turn-1`,
        'input-messages': ['[notify-fallback] synthesized from rollout task_complete'],
        'last-assistant-message': 'review ready',
        source: 'notify-fallback-watcher',
      });
      assert.equal(childNotify.status, 0, childNotify.stderr || childNotify.stdout);
      tracking = await readSubagentTrackingState(cwd);
      assert.equal(tracking.sessions[sessionId]?.leader_thread_id, rootId);
      assert.equal(tracking.sessions[sessionId]?.threads?.[rootId]?.kind, 'leader');
      assert.equal(tracking.sessions[sessionId]?.threads?.[threadId]?.kind, 'subagent');
    }
  });

  it('does not promote an untracked child on a first untyped Notify', async () => {
    const sessionId = 'omx-5002-untyped';
    const rootId = 'codex-5002-untyped-root';
    const childId = 'codex-5002-untyped-child';
    await writeSessionStart(cwd, sessionId, { nativeSessionId: rootId, pid: process.pid });
    const run = runNotifyHook({
      type: 'agent-turn-complete',
      cwd,
      session_id: sessionId,
      thread_id: childId,
      turn_id: 'untyped-first-turn',
      input_messages: ['child work'],
      last_assistant_message: 'done',
    });
    assert.equal(run.status, 0, run.stderr || run.stdout);
    const tracking = await readSubagentTrackingState(cwd);
    assert.equal(tracking.sessions[sessionId]?.leader_thread_id, undefined);
    assert.equal(tracking.sessions[sessionId]?.threads?.[childId], undefined);
    const entry = (await readTurnLogEntries()).find((value) => value.turn_id === 'untyped-first-turn');
    assert.equal(entry?.ownership, 'unknown');
  });

  it('does not trust or refresh a preseeded false Leader on untyped Notify without proof', async () => {
    const sessionId = 'omx-5002-false-leader';
    const rootId = 'codex-5002-false-root';
    const childId = 'codex-5002-false-child';
    await writeSessionStart(cwd, sessionId, { nativeSessionId: rootId, pid: process.pid });
    const now = '2026-07-24T00:00:00.000Z';
    await writeJson(join(cwd, '.omx', 'state', 'subagent-tracking.json'), {
      schemaVersion: 1,
      sessions: {
        [sessionId]: {
          session_id: sessionId,
          leader_thread_id: childId,
          updated_at: now,
          threads: {
            [childId]: {
              thread_id: childId,
              kind: 'leader',
              first_seen_at: now,
              last_seen_at: now,
              turn_count: 1,
            },
          },
        },
      },
    });
    const run = runNotifyHook({
      type: 'agent-turn-complete',
      cwd,
      session_id: sessionId,
      thread_id: childId,
      turn_id: 'untyped-preseeded-turn',
      input_messages: ['child work'],
      last_assistant_message: 'done',
    });
    assert.equal(run.status, 0, run.stderr || run.stdout);
    const tracking = await readSubagentTrackingState(cwd);
    assert.equal(tracking.sessions[sessionId]?.threads?.[childId]?.turn_count, 1);
    assert.equal(tracking.sessions[sessionId]?.threads?.[childId]?.last_turn_id, undefined);
    const entry = (await readTurnLogEntries()).find((value) => value.turn_id === 'untyped-preseeded-turn');
    assert.equal(entry?.ownership, 'unknown');
  });

  it('bootstraps SessionStart with missing metadata without recording a Leader, including a second SessionStart', async () => {
    const rootId = 'codex-5002-session-root';
    const first = await dispatchCodexNativeHook({
      hook_event_name: 'SessionStart',
      cwd,
      session_id: rootId,
      source: 'startup',
    }, { cwd, sessionOwnerPid: process.pid });
    assert.ok(
      String((first.outputJson as { hookSpecificOutput?: { additionalContext?: string } })
        ?.hookSpecificOutput?.additionalContext ?? '').length > 0,
      'missing metadata must still bootstrap normal SessionStart context',
    );
    assert.equal(existsSync(join(cwd, '.omx', 'state', 'session.json')), true);
    assert.equal(existsSync(join(cwd, '.omx', 'state', 'sessions', rootId, 'session-owner.json')), true);

    const second = await dispatchCodexNativeHook({
      hook_event_name: 'SessionStart',
      cwd,
      session_id: rootId,
      source: 'resume',
    }, { cwd, sessionOwnerPid: process.pid });
    assert.ok(second.outputJson, 'second SessionStart against the pointer must still bootstrap');
    const tracking = await readSubagentTrackingState(cwd);
    assert.equal(
      Object.values(tracking.sessions).some((session) =>
        Boolean(session.leader_thread_id)
        || Object.values(session.threads).some((thread) => thread.kind === 'leader')),
      false,
      'unproven SessionStart must not record a Leader',
    );
  });

  it('keeps unreadable SessionStart metadata bootstrapped and unknown without recording a Leader', async () => {
    const rootId = 'codex-5002-unreadable-root';
    const transcriptPath = join(cwd, 'rollout-unreadable.jsonl');
    await writeFile(transcriptPath, '{ not valid json\n');
    const result = await dispatchCodexNativeHook({
      hook_event_name: 'SessionStart',
      cwd,
      session_id: rootId,
      transcript_path: transcriptPath,
      source: 'fork',
    }, { cwd, sessionOwnerPid: process.pid });
    assert.ok(result.outputJson, 'unreadable metadata without child evidence keeps normal bootstrap');
    assert.equal(existsSync(join(cwd, '.omx', 'state', 'session.json')), true);
    const tracking = await readSubagentTrackingState(cwd);
    assert.equal(
      Object.values(tracking.sessions).some((session) =>
        Boolean(session.leader_thread_id)
        || Object.values(session.threads).some((thread) => thread.kind === 'leader')),
      false,
    );
  });

  it('does not bootstrap child-shaped SessionStart with missing or conflicting parent and revokes cached authority', async () => {
    const sessionId = 'omx-5002-child-invalid';
    const rootId = 'codex-5002-child-invalid-root';
    const childId = 'codex-5002-child-invalid-child';

    const missingParentCwd = join(rootDir, 'missing-parent');
    await mkdir(join(missingParentCwd, '.omx'), { recursive: true });
    const missingParentTranscript = join(missingParentCwd, 'rollout-missing-parent.jsonl');
    await writeSessionMeta(missingParentTranscript, {
      id: childId,
      session_id: childId,
      source: { subagent: { thread_spawn: {} } },
    });
    const noBootstrap = await dispatchCodexNativeHook({
      hook_event_name: 'SessionStart',
      cwd: missingParentCwd,
      session_id: childId,
      transcript_path: missingParentTranscript,
      source: 'startup',
    }, { cwd: missingParentCwd, sessionOwnerPid: process.pid });
    assert.equal(noBootstrap.outputJson, null);
    assert.equal(existsSync(join(missingParentCwd, '.omx', 'state', 'session.json')), false);
    assert.equal(existsSync(join(missingParentCwd, '.omx', 'state', 'session-owner.json')), false);

    for (const source of ['startup', 'fork'] as const) {
      const caseCwd = join(rootDir, `conflicting-parent-${source}`);
      await mkdir(join(caseCwd, '.omx'), { recursive: true });
      await writeSessionStart(caseCwd, sessionId, { nativeSessionId: rootId, pid: process.pid });
      recordNativeSubagentAuthorityObservation(caseCwd, {
        sessionIds: [sessionId, rootId],
        childThreadId: childId,
        parentThreadId: rootId,
        rootNativeSessionId: rootId,
        authorityEvidence: 'valid',
        nativeStart: { turnId: 'child-native-start' },
      });
      const transcriptPath = join(caseCwd, 'rollout-conflicting-parent.jsonl');
      await writeSessionMeta(transcriptPath, {
        id: childId,
        session_id: rootId,
        parent_thread_id: rootId,
        source: { subagent: { thread_spawn: { parent_thread_id: 'other-root' } } },
      });
      const result = await dispatchCodexNativeHook({
        hook_event_name: 'SessionStart',
        cwd: caseCwd,
        session_id: childId,
        transcript_path: transcriptPath,
        source,
      }, { cwd: caseCwd, sessionOwnerPid: process.pid });
      assert.equal(result.outputJson, null);
      const tracking = await readSubagentTrackingState(caseCwd);
      for (const partitionId of [sessionId, rootId]) {
        const child = tracking.sessions[partitionId]?.threads?.[childId];
        assert.equal(child?.kind, 'subagent');
        assert.equal(child?.reopen_authority_revoked, true);
        assert.equal(tracking.sessions[partitionId]?.threads?.[rootId]?.kind, undefined);
        assert.equal(tracking.sessions[partitionId]?.leader_thread_id, undefined);
      }
    }
  });

  it('records valid child SessionStart metadata as subagent without granting the root Leader role', async () => {
    const sessionId = 'omx-5002-valid-child';
    const rootId = 'codex-5002-valid-root';
    const childId = 'codex-5002-valid-child-thread';
    await writeSessionStart(cwd, sessionId, { nativeSessionId: rootId, pid: process.pid });
    const transcriptPath = await writeChildTranscript(childId, rootId, 'explorer');
    const result = await dispatchCodexNativeHook({
      hook_event_name: 'SessionStart',
      cwd,
      session_id: childId,
      transcript_path: transcriptPath,
      source: 'startup',
    }, { cwd, sessionOwnerPid: process.pid });
    assert.ok(result.outputJson, 'valid child SessionStart keeps its child scoped context');
    const tracking = await readSubagentTrackingState(cwd);
    assert.equal(tracking.sessions[sessionId]?.leader_thread_id, undefined);
    assert.equal(tracking.sessions[sessionId]?.threads?.[rootId], undefined);
    assert.equal(tracking.sessions[sessionId]?.threads?.[childId]?.kind, 'subagent');
  });

  it('routes a ThreadSpawn child that arrives as SubagentStart to subagent tracking without a Leader row', async () => {
    const sessionId = 'omx-5002-subagent-start';
    const rootId = 'codex-5002-subagent-start-root';
    const childId = 'codex-5002-subagent-start-child';
    await writeSessionStart(cwd, sessionId, { nativeSessionId: rootId, pid: process.pid });
    const transcriptPath = await writeChildTranscript(childId, rootId, 'architect');
    const result = await dispatchCodexNativeHook({
      hook_event_name: 'SubagentStart',
      cwd,
      session_id: rootId,
      thread_id: rootId,
      agent_id: childId,
      agent_type: 'architect',
      transcript_path: transcriptPath,
      turn_id: 'child-start-turn',
    }, { cwd });
    assert.equal(result.outputJson, null);
    const tracking = await readSubagentTrackingState(cwd);
    assert.equal(tracking.sessions[sessionId]?.leader_thread_id, undefined);
    assert.equal(tracking.sessions[sessionId]?.threads?.[rootId], undefined);
    assert.equal(tracking.sessions[sessionId]?.threads?.[childId]?.kind, 'subagent');
    assert.equal(tracking.sessions[sessionId]?.threads?.[childId]?.direct_child_root_id, rootId);
  });

  it('projects advisory review lifecycle from a proven root transcript before the first root Notify', async () => {
    const sessionId = 'omx-5002-advisory-first-turn';
    const rootId = 'codex-5002-advisory-root';
    await writeSessionStart(cwd, sessionId, { nativeSessionId: rootId, pid: process.pid });
    await writeRootTranscript(rootId);
    await writeAdvisoryFixtures(sessionId, rootId);
    const lifecycle = await projectAdvisoryReviewLifecycle(advisoryLifecycleInput(sessionId, rootId));
    assert.equal(lifecycle.complete, true);
  });

  it('refuses advisory review completion for an unproven root, a child root and a preseeded false Leader', async () => {
    const sessionId = 'omx-5002-advisory-negative';
    const rootId = 'codex-5002-advisory-negative-root';
    const falseLeaderId = 'codex-5002-advisory-false-leader';
    const childId = 'codex-5002-advisory-child';
    await writeSessionStart(cwd, sessionId, { nativeSessionId: rootId, pid: process.pid });

    await writeAdvisoryFixtures(sessionId, rootId);
    await assert.rejects(
      projectAdvisoryReviewLifecycle(advisoryLifecycleInput(sessionId, rootId)),
      /ralplan_advisory_tracker_evidence_invalid/,
    );

    await writeAdvisoryFixtures(sessionId, falseLeaderId, falseLeaderId);
    await assert.rejects(
      projectAdvisoryReviewLifecycle(advisoryLifecycleInput(sessionId, falseLeaderId)),
      /ralplan_advisory_tracker_evidence_invalid/,
    );

    await writeChildTranscript(childId, rootId, 'architect');
    await writeAdvisoryFixtures(sessionId, childId);
    await assert.rejects(
      projectAdvisoryReviewLifecycle(advisoryLifecycleInput(sessionId, childId)),
      /ralplan_advisory_tracker_evidence_invalid/,
    );
  });

  it('cancels from a proven first-turn root and refuses child, unproven and preseeded false Leader actors', async () => {
    const sessionId = 'omx-5002-cancel-first-turn';
    const rootId = 'codex-5002-cancel-root';
    const childId = 'codex-5002-cancel-child';
    await writeSessionStart(cwd, sessionId, { nativeSessionId: rootId, pid: process.pid });
    await writeRootTranscript(rootId);
    const childTranscript = await writeChildTranscript(childId, rootId, 'explorer');
    await dispatchCodexNativeHook({
      hook_event_name: 'SubagentStart',
      cwd,
      session_id: rootId,
      thread_id: rootId,
      agent_id: childId,
      agent_type: 'explorer',
      transcript_path: childTranscript,
      turn_id: 'child-start-before-root',
    }, { cwd });
    const preTracking = await readSubagentTrackingState(cwd);
    assert.equal(preTracking.sessions[sessionId]?.leader_thread_id, undefined);
    const sessionDir = await writeActiveCancelState(sessionId, rootId);

    const rootCancel = await runCancel(rootId, rootId);
    assert.equal(rootCancel.outputJson?.decision, 'block');
    assert.match(JSON.stringify(rootCancel.outputJson), /cancelled_exact_session/);
    assert.equal(JSON.parse(await readFile(join(sessionDir, 'autopilot-state.json'), 'utf8')).active, false);

    const resetCancelState = async () => {
      await writeActiveCancelState(sessionId, rootId);
      return join(sessionDir, 'autopilot-state.json');
    };

    const autopilotPath = await resetCancelState();
    const childCancel = await runCancel(rootId, childId, childId);
    assert.equal(childCancel.outputJson?.decision, 'block');
    assert.doesNotMatch(JSON.stringify(childCancel.outputJson), /cancelled_exact_session/);
    assert.equal(JSON.parse(await readFile(autopilotPath, 'utf8')).active, true);

    const now = '2026-08-28T00:00:00.000Z';
    await writeJson(join(cwd, '.omx', 'state', 'subagent-tracking.json'), {
      schemaVersion: 1,
      sessions: {
        [sessionId]: {
          session_id: sessionId,
          leader_thread_id: childId,
          updated_at: now,
          threads: { [childId]: { thread_id: childId, kind: 'leader', first_seen_at: now, last_seen_at: now, turn_count: 1 } },
        },
      },
    });
    const falseLeaderPath = await resetCancelState();
    const falseLeaderCancel = await runCancel(rootId, childId, childId);
    assert.equal(falseLeaderCancel.outputJson?.decision, 'block');
    assert.doesNotMatch(JSON.stringify(falseLeaderCancel.outputJson), /cancelled_exact_session/);
    assert.equal(JSON.parse(await readFile(falseLeaderPath, 'utf8')).active, true);

    await writeJson(join(cwd, '.omx', 'state', 'subagent-tracking.json'), {
      schemaVersion: 1,
      sessions: {
        [sessionId]: {
          session_id: sessionId,
          updated_at: now,
          threads: { [childId]: { thread_id: childId, kind: 'subagent', first_seen_at: now, last_seen_at: now, turn_count: 1 } },
        },
      },
    });
    await rm(join(codexHome, 'sessions', `rollout-${rootId}.jsonl`), { force: true });
    const unprovenPath = await resetCancelState();
    const unprovenCancel = await runCancel(rootId, rootId);
    assert.equal(unprovenCancel.outputJson?.decision, 'block');
    assert.doesNotMatch(JSON.stringify(unprovenCancel.outputJson), /cancelled_exact_session/);
    assert.equal(JSON.parse(await readFile(unprovenPath, 'utf8')).active, true);
  });

  it('updates leader-scoped Notify state from a proven first-turn root and withholds it for unknown ownership', async () => {
    const sessionId = 'omx-5002-notify-gate';
    const rootId = 'codex-5002-notify-gate-root';
    const childId = 'codex-5002-notify-gate-child';
    await writeSessionStart(cwd, sessionId, { nativeSessionId: rootId, pid: process.pid });
    await writeRootTranscript(rootId);
    const sessionDir = join(cwd, '.omx', 'state', 'sessions', sessionId);
    const activeStatePath = join(sessionDir, 'autopilot-state.json');
    const writeActiveState = () => writeJson(activeStatePath, {
      active: true,
      mode: 'autopilot',
      iteration: 0,
      current_phase: 'executing',
    });
    await writeActiveState();

    const rootNotify = runNotifyHook({
      type: 'agent-turn-complete',
      cwd,
      session_id: sessionId,
      thread_id: rootId,
      turn_id: 'root-first-turn',
      input_messages: ['root prompt'],
      last_assistant_message: 'root done',
    });
    assert.equal(rootNotify.status, 0, rootNotify.stderr || rootNotify.stdout);
    assert.equal(JSON.parse(await readFile(activeStatePath, 'utf8')).iteration, 1);
    assert.equal(existsSync(join(sessionDir, 'hud-state.json')), true);
    let tracking = await readSubagentTrackingState(cwd);
    assert.equal(tracking.sessions[sessionId]?.leader_thread_id, rootId);

    const resetUnknownState = async () => {
      await writeActiveState();
      await rm(join(sessionDir, 'hud-state.json'), { force: true });
      await rm(join(sessionDir, 'skill-active-state.json'), { force: true });
    };
    const assertWithheld = async (turnId: string) => {
      const state = JSON.parse(await readFile(activeStatePath, 'utf8'));
      assert.equal(state.iteration, 0, turnId);
      assert.equal(state.last_turn_at, undefined, turnId);
      assert.equal(existsSync(join(sessionDir, 'hud-state.json')), false, turnId);
      assert.equal(existsSync(join(sessionDir, 'skill-active-state.json')), false, turnId);
      const entry = (await readTurnLogEntries()).find((value) => value.turn_id === turnId);
      assert.equal(entry?.ownership, 'unknown', turnId);
      const warnLog = join(cwd, '.omx', 'logs', `notify-hook-${new Date().toISOString().split('T')[0]}.jsonl`);
      assert.match(await readFile(warnLog, 'utf8').catch(() => ''), /notify_ownership_unproven/);
    };

    await resetUnknownState();
    const childFirst = runNotifyHook({
      type: 'agent-turn-complete',
      cwd,
      session_id: sessionId,
      'thread-id': childId,
      'turn-id': 'child-first-unknown',
      'input-messages': ['[notify-fallback] synthesized from rollout task_complete'],
      'last-assistant-message': 'child done',
      source: 'notify-fallback-watcher',
    });
    assert.equal(childFirst.status, 0, childFirst.stderr || childFirst.stdout);
    await assertWithheld('child-first-unknown');

    await rm(join(codexHome, 'sessions', `rollout-${rootId}.jsonl`), { force: true });
    await resetUnknownState();
    const unprovenNotify = runNotifyHook({
      type: 'agent-turn-complete',
      cwd,
      session_id: sessionId,
      thread_id: rootId,
      turn_id: 'root-missing-transcript',
      input_messages: ['root prompt'],
      last_assistant_message: 'root done',
    });
    assert.equal(unprovenNotify.status, 0, unprovenNotify.stderr || unprovenNotify.stdout);
    await assertWithheld('root-missing-transcript');

    const falseLeaderId = 'codex-5002-notify-false-leader';
    const falseTime = '2026-08-28T00:00:00.000Z';
    await writeJson(join(cwd, '.omx', 'state', 'subagent-tracking.json'), {
      schemaVersion: 1,
      sessions: {
        [sessionId]: {
          session_id: sessionId,
          leader_thread_id: falseLeaderId,
          updated_at: falseTime,
          threads: {
            [falseLeaderId]: { thread_id: falseLeaderId, kind: 'leader', first_seen_at: falseTime, last_seen_at: falseTime, turn_count: 1 },
          },
        },
      },
    });
    await resetUnknownState();
    const falseLeaderNotify = runNotifyHook({
      type: 'agent-turn-complete',
      cwd,
      session_id: sessionId,
      thread_id: falseLeaderId,
      turn_id: 'preseeded-false-leader',
      input_messages: ['child prompt'],
      last_assistant_message: 'done',
    });
    assert.equal(falseLeaderNotify.status, 0, falseLeaderNotify.stderr || falseLeaderNotify.stdout);
    await assertWithheld('preseeded-false-leader');
    tracking = await readSubagentTrackingState(cwd);
    assert.equal(tracking.sessions[sessionId]?.threads?.[falseLeaderId]?.turn_count, 1);
  });

  it('refuses a valid root transcript that is not bound to the selected Notify session', async () => {
    const sessionId = 'omx-5002-notify-unbound';
    const rootId = 'codex-5002-notify-bound-root';
    const foreignRootId = 'codex-5002-notify-foreign-root';
    await writeSessionStart(cwd, sessionId, { nativeSessionId: rootId, pid: process.pid });
    await writeRootTranscript(rootId);
    await writeRootTranscript(foreignRootId);
    const sessionDir = join(cwd, '.omx', 'state', 'sessions', sessionId);
    const activeStatePath = join(sessionDir, 'autopilot-state.json');
    await writeJson(activeStatePath, {
      active: true,
      mode: 'autopilot',
      iteration: 0,
      current_phase: 'executing',
    });

    const foreignNotify = runNotifyHook({
      type: 'agent-turn-complete',
      cwd,
      session_id: sessionId,
      thread_id: foreignRootId,
      turn_id: 'foreign-root-notify',
      input_messages: ['root prompt'],
      last_assistant_message: 'root done',
    });
    assert.equal(foreignNotify.status, 0, foreignNotify.stderr || foreignNotify.stdout);
    const state = JSON.parse(await readFile(activeStatePath, 'utf8'));
    assert.equal(state.iteration, 0);
    assert.equal(state.last_turn_at, undefined);
    assert.equal(existsSync(join(sessionDir, 'hud-state.json')), false);
    const entry = (await readTurnLogEntries()).find((value) => value.turn_id === 'foreign-root-notify');
    assert.equal(entry?.ownership, 'unknown');
    const warnLog = join(cwd, '.omx', 'logs', `notify-hook-${new Date().toISOString().split('T')[0]}.jsonl`);
    assert.match(await readFile(warnLog, 'utf8').catch(() => ''), /notify_ownership_unproven/);
  });

  it('withholds leader-scoped Notify effects for a proven subagent while keeping child tracking', async () => {
    const sessionId = 'omx-5002-notify-subagent';
    const rootId = 'codex-5002-notify-subagent-root';
    const childId = 'codex-5002-notify-subagent-child';
    await writeSessionStart(cwd, sessionId, { nativeSessionId: rootId, pid: process.pid });
    await writeRootTranscript(rootId);
    const childTranscript = await writeChildTranscript(childId, rootId, 'explorer');
    await dispatchCodexNativeHook({
      hook_event_name: 'SubagentStart',
      cwd,
      session_id: rootId,
      thread_id: rootId,
      agent_id: childId,
      agent_type: 'explorer',
      transcript_path: childTranscript,
      turn_id: 'child-start-proven',
    }, { cwd });
    const sessionDir = join(cwd, '.omx', 'state', 'sessions', sessionId);
    const activeStatePath = join(sessionDir, 'autopilot-state.json');
    await writeJson(activeStatePath, {
      active: true,
      mode: 'autopilot',
      iteration: 0,
      current_phase: 'executing',
    });
    const childNotify = runNotifyHook({
      type: 'agent-turn-complete',
      cwd,
      session_id: sessionId,
      'thread-id': childId,
      'turn-id': 'proven-child-turn',
      'input-messages': ['[notify-fallback] synthesized from rollout task_complete'],
      'last-assistant-message': 'child done',
      source: 'notify-fallback-watcher',
    });
    assert.equal(childNotify.status, 0, childNotify.stderr || childNotify.stdout);
    const activeState = JSON.parse(await readFile(activeStatePath, 'utf8'));
    assert.equal(activeState.iteration, 0);
    assert.equal(activeState.last_turn_at, undefined);
    assert.equal(existsSync(join(sessionDir, 'hud-state.json')), false);
    const tracking = await readSubagentTrackingState(cwd);
    const child = tracking.sessions[sessionId]?.threads?.[childId];
    assert.equal(child?.kind, 'subagent');
    assert.equal(child?.turn_count, 2);
    assert.equal(child?.last_turn_id, 'proven-child-turn');
    assert.equal(child?.last_completed_turn_id, 'proven-child-turn');
    assert.equal(child?.completion_source, 'notify-fallback-watcher');
    assert.ok(child?.completed_at);
  });

  it('requires root transcript proof for a no-thread no-agent cancel actor', async () => {
    const sessionId = 'omx-5002-cancel-ids-missing';
    const rootId = 'codex-5002-cancel-ids-missing-root';
    await writeSessionStart(cwd, sessionId, { nativeSessionId: rootId, pid: process.pid });
    const sessionDir = await writeActiveCancelState(sessionId, rootId);
    const autopilotPath = join(sessionDir, 'autopilot-state.json');
    const runCancelWithoutIdentity = () => dispatchCodexNativeHook({
      hook_event_name: 'PreToolUse',
      cwd,
      session_id: rootId,
      tool_name: 'Bash',
      tool_input: { command: 'omx cancel' },
    }, { cwd });

    const unproven = await runCancelWithoutIdentity();
    assert.equal(unproven.outputJson?.decision, 'block');
    assert.doesNotMatch(JSON.stringify(unproven.outputJson), /cancelled_exact_session/);
    assert.equal(JSON.parse(await readFile(autopilotPath, 'utf8')).active, true);

    await writeRootTranscript(rootId);
    const proven = await runCancelWithoutIdentity();
    assert.equal(proven.outputJson?.decision, 'block');
    assert.match(JSON.stringify(proven.outputJson), /cancelled_exact_session/);
    assert.equal(JSON.parse(await readFile(autopilotPath, 'utf8')).active, false);
  });

  it('does not repair or consume persisted root reopen authority from child proof without root metadata', async () => {
    const sessionId = 'omx-5002-reopen-root-missing';
    const rootId = 'codex-5002-reopen-root-missing-root';
    const childId = 'codex-5002-reopen-root-missing-child';
    await writeSessionStart(cwd, sessionId, { nativeSessionId: rootId, pid: process.pid });
    const now = '2026-08-28T00:00:00.000Z';
    await writeJson(join(cwd, '.omx', 'state', 'subagent-tracking.json'), {
      schemaVersion: 1,
      sessions: {
        [sessionId]: {
          session_id: sessionId,
          updated_at: now,
          threads: {
            [rootId]: {
              thread_id: rootId,
              kind: 'subagent',
              provenance_kind: 'native_subagent',
              direct_child_root_id: rootId,
              direct_child_parent_id: rootId,
              resume_requested_at: now,
              first_seen_at: now,
              last_seen_at: now,
              turn_count: 1,
            },
            [childId]: {
              thread_id: childId,
              kind: 'subagent',
              status: 'available',
              provenance_kind: 'native_subagent',
              direct_child_root_id: rootId,
              direct_child_parent_id: rootId,
              first_seen_at: now,
              last_seen_at: now,
              turn_count: 1,
            },
          },
        },
      },
    });

    const result = await dispatchCodexNativeHook({
      hook_event_name: 'SessionStart',
      cwd,
      session_id: rootId,
      source: 'resume',
      available_tools: ['resume_agent'],
    }, { cwd, sessionOwnerPid: process.pid });
    const context = String(
      (result.outputJson as { hookSpecificOutput?: { additionalContext?: string } })
        ?.hookSpecificOutput?.additionalContext ?? '',
    );
    assert.equal(context.includes('[Persisted subagent reopen]'), false);
    assert.equal(context.includes(`resume_agent(${JSON.stringify(childId)})`), false);
    const tracking = JSON.parse(
      await readFile(join(cwd, '.omx', 'state', 'subagent-tracking.json'), 'utf8'),
    );
    assert.equal(tracking.sessions[sessionId].threads[rootId].kind, 'subagent');
    assert.equal(tracking.sessions[sessionId].threads[rootId].resume_requested_at, now);
    assert.equal(tracking.sessions[sessionId].threads[childId].resume_requested_at, undefined);
    assert.equal(tracking.sessions[sessionId].leader_thread_id, undefined);
  });

  it('quarantines a top-level thread_source subagent SessionStart with no parent as child-invalid', async () => {
    const sessionId = 'omx-5002-thread-source-invalid';
    const rootId = 'codex-5002-thread-source-invalid-root';
    const childId = 'codex-5002-thread-source-invalid-child';
    await writeSessionStart(cwd, sessionId, { nativeSessionId: rootId, pid: process.pid });
    const now = '2026-08-28T00:00:00.000Z';
    await writeJson(join(cwd, '.omx', 'state', 'subagent-tracking.json'), {
      schemaVersion: 1,
      sessions: {
        [sessionId]: {
          session_id: sessionId,
          updated_at: now,
          threads: {
            [rootId]: {
              thread_id: rootId,
              kind: 'subagent',
              provenance_kind: 'native_subagent',
              direct_child_root_id: rootId,
              direct_child_parent_id: rootId,
              resume_requested_at: now,
              first_seen_at: now,
              last_seen_at: now,
              turn_count: 1,
            },
          },
        },
      },
    });
    const transcriptPath = join(cwd, 'rollout-thread-source-invalid.jsonl');
    await writeSessionMeta(transcriptPath, {
      id: childId,
      session_id: rootId,
      thread_source: 'subagent',
    });

    const result = await dispatchCodexNativeHook({
      hook_event_name: 'SessionStart',
      cwd,
      session_id: childId,
      transcript_path: transcriptPath,
      source: 'startup',
    }, { cwd, sessionOwnerPid: process.pid });
    assert.equal(result.outputJson, null);
    const tracking = JSON.parse(
      await readFile(join(cwd, '.omx', 'state', 'subagent-tracking.json'), 'utf8'),
    );
    const rootRecord = tracking.sessions[sessionId].threads[rootId];
    assert.equal(rootRecord.kind, 'subagent');
    assert.equal(rootRecord.reopen_authority_revoked, true);
    assert.equal(rootRecord.reopen_authority_conflict_reason, 'contradictory_root_child_evidence');
    assert.equal(rootRecord.resume_requested_at, undefined);
  });

  it('records a top-level thread_source subagent SessionStart with a valid parent as a child', async () => {
    const sessionId = 'omx-5002-thread-source-valid';
    const rootId = 'codex-5002-thread-source-valid-root';
    const childId = 'codex-5002-thread-source-valid-child';
    await writeSessionStart(cwd, sessionId, { nativeSessionId: rootId, pid: process.pid });
    const transcriptPath = join(cwd, 'rollout-thread-source-valid.jsonl');
    await writeSessionMeta(transcriptPath, {
      id: childId,
      session_id: rootId,
      parent_thread_id: rootId,
      thread_source: 'subagent',
    });

    const result = await dispatchCodexNativeHook({
      hook_event_name: 'SessionStart',
      cwd,
      session_id: childId,
      transcript_path: transcriptPath,
      source: 'startup',
    }, { cwd, sessionOwnerPid: process.pid });
    assert.ok(result.outputJson, 'valid child SessionStart keeps its child scoped context');
    const tracking = await readSubagentTrackingState(cwd);
    assert.equal(tracking.sessions[sessionId]?.leader_thread_id, undefined);
    assert.equal(tracking.sessions[sessionId]?.threads?.[rootId], undefined);
    assert.equal(tracking.sessions[sessionId]?.threads?.[childId]?.kind, 'subagent');
  });

  it('leaves dedupe and metrics state unchanged for unknown Notify ownership in an authorized scope', async () => {
    const sessionId = 'omx-5002-unknown-writes';
    const rootId = 'codex-5002-unknown-writes-root';
    const unknownChildId = 'codex-5002-unknown-writes-child';
    await writeSessionStart(cwd, sessionId, { nativeSessionId: rootId, pid: process.pid });
    const sessionDir = join(cwd, '.omx', 'state', 'sessions', sessionId);
    const dedupePath = join(sessionDir, 'notify-hook-state.json');
    const metricsPath = join(cwd, '.omx', 'metrics.json');
    await writeJson(dedupePath, {
      recent_turns: { sentinel: 1 },
      last_event_at: 'sentinel',
    });
    await writeJson(metricsPath, {
      total_turns: 7,
      session_turns: 3,
      last_activity: 'sentinel',
      session_input_tokens: 0,
      session_output_tokens: 0,
      session_total_tokens: 0,
    });
    const dedupeBefore = await readFile(dedupePath, 'utf8');
    const metricsBefore = await readFile(metricsPath, 'utf8');

    const unknownNotify = runNotifyHook({
      type: 'agent-turn-complete',
      cwd,
      session_id: sessionId,
      thread_id: unknownChildId,
      turn_id: 'unknown-write-skip',
      input_messages: ['unknown child work'],
      last_assistant_message: 'done',
    });
    assert.equal(unknownNotify.status, 0, unknownNotify.stderr || unknownNotify.stdout);
    assert.equal(await readFile(dedupePath, 'utf8'), dedupeBefore);
    assert.equal(await readFile(metricsPath, 'utf8'), metricsBefore);
  });

  it('withholds turn-complete and derived hook dispatch for repeated unknown Notify ownership', async () => {
    const sessionId = 'omx-5002-unknown-hooks';
    const rootId = 'codex-5002-unknown-hooks-root';
    const unknownChildId = 'codex-5002-unknown-hooks-child';
    await writeSessionStart(cwd, sessionId, { nativeSessionId: rootId, pid: process.pid });
    const readPluginEvents = await installTurnCompleteCapturePlugin();
    const sessionDir = join(cwd, '.omx', 'state', 'sessions', sessionId);
    const dedupePath = join(sessionDir, 'notify-hook-state.json');
    const metricsPath = join(cwd, '.omx', 'metrics.json');
    await writeJson(dedupePath, {
      recent_turns: { sentinel: 1 },
      last_event_at: 'sentinel',
    });
    await writeJson(metricsPath, {
      total_turns: 7,
      session_turns: 3,
      last_activity: 'sentinel',
      session_input_tokens: 0,
      session_output_tokens: 0,
      session_total_tokens: 0,
    });
    const dedupeBefore = await readFile(dedupePath, 'utf8');
    const metricsBefore = await readFile(metricsPath, 'utf8');
    const unknownPayload = {
      type: 'agent-turn-complete',
      cwd,
      session_id: sessionId,
      thread_id: unknownChildId,
      turn_id: 'unknown-hook-skip',
      input_messages: ['unknown child work'],
      last_assistant_message: 'If you want, next I can retry this step.',
    };
    for (let delivery = 0; delivery < 2; delivery += 1) {
      const delivered = runNotifyHook(unknownPayload);
      assert.equal(delivered.status, 0, delivered.stderr || delivered.stdout);
    }
    assert.deepEqual(await readPluginEvents(), []);
    assert.equal(await readFile(dedupePath, 'utf8'), dedupeBefore);
    assert.equal(await readFile(metricsPath, 'utf8'), metricsBefore);
  });

  it('dispatches turn-complete once for a repeated proven root Notify and once for a proven child Notify', async () => {
    const sessionId = 'omx-5002-hook-controls';
    const rootId = 'codex-5002-hook-controls-root';
    const childId = 'codex-5002-hook-controls-child';
    await writeSessionStart(cwd, sessionId, { nativeSessionId: rootId, pid: process.pid });
    await writeRootTranscript(rootId);
    const readPluginEvents = await installTurnCompleteCapturePlugin();

    const rootPayload = {
      type: 'agent-turn-complete',
      cwd,
      session_id: sessionId,
      thread_id: rootId,
      turn_id: 'proven-root-hook-turn',
      input_messages: ['root prompt'],
      last_assistant_message: 'root done',
    };
    for (let delivery = 0; delivery < 2; delivery += 1) {
      const delivered = runNotifyHook(rootPayload);
      assert.equal(delivered.status, 0, delivered.stderr || delivered.stdout);
    }
    const rootTurnComplete = (await readPluginEvents()).filter((event) => (
      event.event === 'turn-complete' && event.turn_id === 'proven-root-hook-turn'
    ));
    assert.equal(rootTurnComplete.length, 1);
    assert.equal(rootTurnComplete[0].source, 'native');
    assert.equal(rootTurnComplete[0].thread_id, rootId);

    const childTranscript = await writeChildTranscript(childId, rootId, 'explorer');
    await dispatchCodexNativeHook({
      hook_event_name: 'SubagentStart',
      cwd,
      session_id: rootId,
      thread_id: rootId,
      agent_id: childId,
      agent_type: 'explorer',
      transcript_path: childTranscript,
      turn_id: 'proven-child-hook-start',
    }, { cwd });
    const childPayload = {
      type: 'agent-turn-complete',
      cwd,
      session_id: sessionId,
      thread_id: childId,
      turn_id: 'proven-child-hook-turn',
      input_messages: ['child work'],
      last_assistant_message: 'child done',
    };
    const childDelivered = runNotifyHook(childPayload);
    assert.equal(childDelivered.status, 0, childDelivered.stderr || childDelivered.stdout);
    const childTurnComplete = (await readPluginEvents()).filter((event) => (
      event.event === 'turn-complete' && event.turn_id === 'proven-child-hook-turn'
    ));
    assert.equal(childTurnComplete.length, 1);
    assert.equal(childTurnComplete[0].thread_id, childId);
  });

  it('keeps already-verified child Stop and SubagentStop completion usable without a transcript', async () => {
    const sessionId = 'omx-5002-stop';
    const rootId = 'codex-5002-stop-root';
    const childId = 'codex-5002-stop-child';
    await writeSessionStart(cwd, sessionId, { nativeSessionId: rootId, pid: process.pid });
    recordNativeSubagentAuthorityObservation(cwd, {
      sessionIds: [sessionId],
      childThreadId: childId,
      parentThreadId: rootId,
      rootNativeSessionId: rootId,
      authorityEvidence: 'valid',
      nativeStart: { turnId: 'native-start-turn' },
    });
    assert.equal(existsSync(join(codexHome, 'sessions', `rollout-${childId}.jsonl`)), false);

    const subagentStop = await dispatchCodexNativeHook({
      hook_event_name: 'SubagentStop',
      cwd,
      session_id: rootId,
      agent_id: childId,
      agent_type: 'executor',
      turn_id: 'native-stop-turn',
      transcript_path: null,
      agent_transcript_path: null,
      last_assistant_message: null,
      stop_hook_active: false,
    }, { cwd });
    assert.equal(subagentStop.outputJson, null);
    let tracking = await readSubagentTrackingState(cwd);
    assert.equal(tracking.sessions[sessionId]?.threads?.[childId]?.kind, 'subagent');
    assert.equal(tracking.sessions[sessionId]?.threads?.[childId]?.completed_at !== undefined, true);
    assert.equal(tracking.sessions[sessionId]?.threads?.[childId]?.last_completed_turn_id, 'native-stop-turn');

    const stop = await dispatchCodexNativeHook({
      hook_event_name: 'Stop',
      cwd,
      session_id: sessionId,
      thread_id: childId,
      turn_id: 'legacy-stop-turn',
    }, { cwd });
    assert.equal(stop.outputJson, null);
    tracking = await readSubagentTrackingState(cwd);
    assert.equal(tracking.sessions[sessionId]?.threads?.[childId]?.kind, 'subagent');
    assert.equal(tracking.sessions[sessionId]?.threads?.[childId]?.last_completed_turn_id, 'legacy-stop-turn');
    assert.equal(tracking.sessions[sessionId]?.leader_thread_id, undefined);
  });
});
