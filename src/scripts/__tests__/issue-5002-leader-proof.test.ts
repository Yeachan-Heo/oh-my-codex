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
