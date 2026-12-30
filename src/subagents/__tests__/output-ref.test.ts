import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { parseSubagentsArgs } from '../../cli/subagents.js';
import { writeSessionStart } from '../../hooks/session.js';
import { dispatchCodexNativeHook } from '../../scripts/codex-native-hook.js';
import { extractSubagentFinalOutputFromRollout, readSubagentOutput } from '../output.js';
import { readSubagentTrackingState, recordSubagentTurnForSession } from '../tracker.js';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const SESSION_ID = 'omx-output-session';
const PARENT_ID = 'native-parent-output';
const CHILD_ID = 'native-child-output';

function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function sessionMeta(threadId: string, cwd: string) {
  return {
    type: 'session_meta',
    payload: {
      id: threadId,
      session_id: PARENT_ID,
      parent_thread_id: PARENT_ID,
      cwd,
      timestamp: '2026-12-23T10:00:00.000Z',
      thread_source: 'subagent',
      source: { subagent: 'review' },
    },
  };
}

function finalAnswer(turnId: string, itemId: string, text: string) {
  return {
    type: 'response_item',
    timestamp: '2026-12-23T10:00:01.000Z',
    payload: {
      type: 'message',
      id: itemId,
      role: 'assistant',
      content: [{ type: 'output_text', text }],
      phase: 'final_answer',
      internal_chat_message_metadata_passthrough: { turn_id: turnId },
    },
  };
}

function legacyFinalAnswer(turnId: string, itemId: string, text: string) {
  return {
    type: 'event_msg',
    timestamp: '2026-12-23T10:00:01.000Z',
    payload: {
      type: 'item_completed',
      turn_id: turnId,
      item: {
        id: itemId,
        phase: 'final_answer',
        content: [{ type: 'output_text', text }],
      },
    },
  };
}

describe('subagent exact final output references', () => {
  let cwd: string;
  let savedEnv: NodeJS.ProcessEnv;

  beforeEach(async () => {
    savedEnv = { ...process.env };
    for (const key of Object.keys(process.env)) {
      if (key.startsWith('OMX_') || key === 'CODEX_THREAD_ID') delete process.env[key];
    }
    cwd = await mkdtemp(join(tmpdir(), 'omx-subagent-output-'));
    process.env.CODEX_HOME = join(cwd, 'codex-home');
    await mkdir(join(process.env.CODEX_HOME, 'sessions'), { recursive: true });
    await writeSessionStart(cwd, SESSION_ID, { nativeSessionId: PARENT_ID, pid: process.pid });
  });

  afterEach(async () => {
    process.env = savedEnv;
    await rm(cwd, { recursive: true, force: true });
  });

  async function writeRollout(threadId: string, entries: unknown[]): Promise<string> {
    const dir = join(process.env.CODEX_HOME!, 'sessions', '2026', '12', '23');
    await mkdir(dir, { recursive: true });
    const path = join(dir, `rollout-2026-12-23T10-00-00-${threadId}.jsonl`);
    await writeFile(
      path,
      [sessionMeta(threadId, cwd), ...entries].map((entry) => JSON.stringify(entry)).join('\n') + '\n',
    );
    return path;
  }

  async function dispatchStop(threadId: string, turnId: string, transcriptPath: string): Promise<void> {
    await dispatchCodexNativeHook({
      hook_event_name: 'SubagentStop',
      cwd,
      session_id: PARENT_ID,
      agent_id: threadId,
      agent_type: 'codex-reviewer',
      turn_id: turnId,
      transcript_path: null,
      agent_transcript_path: transcriptPath,
    }, {
      cwd,
      selectedPointerForTest: {
        status: 'usable',
        state: { session_id: SESSION_ID, native_session_id: PARENT_ID },
      } as never,
    });
  }

  function runCli(args: string[]) {
    return spawnSync(process.execPath, [join(repoRoot, 'dist/cli/omx.js'), 'subagents', ...args], {
      cwd,
      encoding: 'buffer',
      maxBuffer: 8 * 1024 * 1024,
      env: { ...process.env, CODEX_HOME: process.env.CODEX_HOME!, OMX_ROOT: '', OMX_STATE_ROOT: '' },
    });
  }

  it('extracts the exact final answer text, item id, bytes, and sha256 per turn', async () => {
    const older = 'Older report α\nsecond line\r\nend 🦞';
    const newer = 'Newer report\nno trailing newline';
    const path = await writeRollout(CHILD_ID, [
      finalAnswer('turn-older', 'item-older', older),
      finalAnswer('turn-newer', 'item-newer', newer),
    ]);

    const selected = await extractSubagentFinalOutputFromRollout(path, { turnId: 'turn-older' });
    if (!selected.ok) assert.fail(selected.reason);
    assert.equal(selected.text, older);
    assert.equal(selected.turnId, 'turn-older');
    assert.equal(selected.itemId, 'item-older');
    assert.equal(selected.bytes, Buffer.byteLength(older, 'utf8'));
    assert.equal(selected.sha256, sha256(older));

    const latest = await extractSubagentFinalOutputFromRollout(path);
    if (!latest.ok) assert.fail(latest.reason);
    assert.equal(latest.text, newer);
    assert.equal(latest.turnId, 'turn-newer');
  });

  it('prefers authoritative response_item final answers over later legacy item_completed events', async () => {
    const authoritative = 'authoritative final answer for turn 1';
    const legacy = 'legacy fallback for turn 1';
    const latestLegacy = 'legacy final answer for turn 2';
    const path = await writeRollout(CHILD_ID, [
      finalAnswer('turn-1', 'item-1', authoritative),
      legacyFinalAnswer('turn-1', 'item-legacy-1', legacy),
      legacyFinalAnswer('turn-2', 'item-legacy-2', latestLegacy),
    ]);

    const requested = await extractSubagentFinalOutputFromRollout(path, { turnId: 'turn-1' });
    if (!requested.ok) assert.fail(requested.reason);
    assert.equal(requested.text, authoritative);
    assert.equal(requested.itemId, 'item-1');

    const latest = await extractSubagentFinalOutputFromRollout(path);
    if (!latest.ok) assert.fail(latest.reason);
    assert.equal(latest.text, latestLegacy);
    assert.equal(latest.turnId, 'turn-2');
  });

  it('finds requested turns and the latest completed turn across tracker session partitions', async () => {
    const first = 'older partition turn 1';
    const second = 'older partition turn 2';
    const third = 'newer partition turn 3';
    const path = await writeRollout(CHILD_ID, [
      finalAnswer('turn-1', 'item-1', first),
      finalAnswer('turn-2', 'item-2', second),
      finalAnswer('turn-3', 'item-3', third),
    ]);
    const refFor = (turnId: string, itemId: string, text: string) => ({
      thread_id: CHILD_ID,
      turn_id: turnId,
      item_id: itemId,
      rollout_path: path,
      bytes: Buffer.byteLength(text, 'utf8'),
      sha256: sha256(text),
    });

    await recordSubagentTurnForSession(cwd, {
      sessionId: 'partition-older',
      threadId: CHILD_ID,
      kind: 'subagent',
      turnId: 'turn-1',
      completed: true,
      completionSource: 'native_stop_event',
      timestamp: '2026-12-23T10:00:00.000Z',
      finalOutputRef: refFor('turn-1', 'item-1', first),
    });
    await recordSubagentTurnForSession(cwd, {
      sessionId: 'partition-older',
      threadId: CHILD_ID,
      kind: 'subagent',
      turnId: 'turn-2',
      completed: true,
      completionSource: 'native_stop_event',
      timestamp: '2026-12-23T10:05:00.000Z',
      finalOutputRef: refFor('turn-2', 'item-2', second),
    });
    await recordSubagentTurnForSession(cwd, {
      sessionId: 'partition-newer',
      threadId: CHILD_ID,
      kind: 'subagent',
      turnId: 'turn-3',
      completed: true,
      completionSource: 'native_stop_event',
      timestamp: '2026-12-23T11:00:00.000Z',
      finalOutputRef: refFor('turn-3', 'item-3', third),
    });

    const requested = await readSubagentOutput(cwd, CHILD_ID, { turnId: 'turn-3' });
    if (!requested.available) assert.fail(requested.reason);
    assert.equal(requested.text, third);

    const latest = await readSubagentOutput(cwd, CHILD_ID);
    if (!latest.available) assert.fail(latest.reason);
    assert.equal(latest.text, third);
  });

  it('does not substitute an older turn when the latest completed turn on the same record has no reference', async () => {
    const older = 'older turn output that must not be substituted';
    const path = await writeRollout(CHILD_ID, [finalAnswer('turn-1', 'item-1', older)]);
    await recordSubagentTurnForSession(cwd, {
      sessionId: SESSION_ID,
      threadId: CHILD_ID,
      kind: 'subagent',
      turnId: 'turn-1',
      completed: true,
      completionSource: 'native_stop_event',
      timestamp: '2026-12-23T10:00:00.000Z',
      finalOutputRef: {
        thread_id: CHILD_ID,
        turn_id: 'turn-1',
        item_id: 'item-1',
        rollout_path: path,
        bytes: Buffer.byteLength(older, 'utf8'),
        sha256: sha256(older),
      },
    });
    await recordSubagentTurnForSession(cwd, {
      sessionId: SESSION_ID,
      threadId: CHILD_ID,
      kind: 'subagent',
      turnId: 'turn-2',
      completed: true,
      completionSource: 'native_stop_event',
      timestamp: '2026-12-23T10:05:00.000Z',
    });

    const latest = await readSubagentOutput(cwd, CHILD_ID);
    if (latest.available) assert.fail(`unexpectedly returned older turn output: ${latest.text}`);
    assert.match(latest.reason, new RegExp(CHILD_ID));
    assert.match(latest.reason, /turn-2/);
  });

  it('does not fall back to an older session record when the latest completed turn has no reference', async () => {
    const older = 'older partition output that must not be substituted';
    const path = await writeRollout(CHILD_ID, [finalAnswer('turn-1', 'item-1', older)]);
    await recordSubagentTurnForSession(cwd, {
      sessionId: 'partition-older',
      threadId: CHILD_ID,
      kind: 'subagent',
      turnId: 'turn-1',
      completed: true,
      completionSource: 'native_stop_event',
      timestamp: '2026-12-23T10:00:00.000Z',
      finalOutputRef: {
        thread_id: CHILD_ID,
        turn_id: 'turn-1',
        item_id: 'item-1',
        rollout_path: path,
        bytes: Buffer.byteLength(older, 'utf8'),
        sha256: sha256(older),
      },
    });
    await recordSubagentTurnForSession(cwd, {
      sessionId: 'partition-newer',
      threadId: CHILD_ID,
      kind: 'subagent',
      turnId: 'turn-2',
      completed: true,
      completionSource: 'native_stop_event',
      timestamp: '2026-12-23T11:00:00.000Z',
    });

    const latest = await readSubagentOutput(cwd, CHILD_ID);
    if (latest.available) assert.fail(`unexpectedly returned older turn output: ${latest.text}`);
    assert.match(latest.reason, new RegExp(CHILD_ID));
    assert.match(latest.reason, /turn-2/);
  });

  it('finds the latest completed turn reference in another session record', async () => {
    const first = 'older turn 1 output';
    const third = 'latest turn 3 output in another record';
    const path = await writeRollout(CHILD_ID, [
      finalAnswer('turn-1', 'item-1', first),
      finalAnswer('turn-3', 'item-3', third),
    ]);
    const refFor = (turnId: string, itemId: string, text: string) => ({
      thread_id: CHILD_ID,
      turn_id: turnId,
      item_id: itemId,
      rollout_path: path,
      bytes: Buffer.byteLength(text, 'utf8'),
      sha256: sha256(text),
    });

    await recordSubagentTurnForSession(cwd, {
      sessionId: 'partition-older',
      threadId: CHILD_ID,
      kind: 'subagent',
      turnId: 'turn-3',
      completed: true,
      completionSource: 'native_stop_event',
      timestamp: '2026-12-23T10:00:00.000Z',
      finalOutputRef: refFor('turn-3', 'item-3', third),
    });
    await recordSubagentTurnForSession(cwd, {
      sessionId: 'partition-older',
      threadId: CHILD_ID,
      kind: 'subagent',
      turnId: 'turn-1',
      completed: true,
      completionSource: 'native_stop_event',
      timestamp: '2026-12-23T10:05:00.000Z',
      finalOutputRef: refFor('turn-1', 'item-1', first),
    });
    await recordSubagentTurnForSession(cwd, {
      sessionId: 'partition-newer',
      threadId: CHILD_ID,
      kind: 'subagent',
      turnId: 'turn-3',
      completed: true,
      completionSource: 'native_stop_event',
      timestamp: '2026-12-23T11:00:00.000Z',
    });

    const latest = await readSubagentOutput(cwd, CHILD_ID);
    if (!latest.available) assert.fail(latest.reason);
    assert.equal(latest.reference.turn_id, 'turn-3');
    assert.equal(latest.text, third);
  });

  it('records a reference in subagent-tracking.json on native SubagentStop', async () => {
    const text = 'CODE REVIEW REPORT\nFindings: none\nsha pin 🦞';
    const path = await writeRollout(CHILD_ID, [finalAnswer('turn-1', 'item-1', text)]);

    await dispatchStop(CHILD_ID, 'turn-1', path);

    const state = await readSubagentTrackingState(cwd);
    const thread = state.sessions[SESSION_ID]?.threads[CHILD_ID];
    assert.ok(thread?.completed_at, 'completion lifecycle must still be recorded');
    assert.deepEqual(thread.final_output_refs?.['turn-1'], {
      thread_id: CHILD_ID,
      turn_id: 'turn-1',
      item_id: 'item-1',
      rollout_path: path,
      bytes: Buffer.byteLength(text, 'utf8'),
      sha256: sha256(text),
    });
    assert.equal(existsSync(join(cwd, '.omx', 'subagents')), false, 'no copied output tree under .omx');
  });

  it('reproduces each turn byte-for-byte through omx subagents output and defaults to the latest turn', async () => {
    const first = 'First turn final report\nline two';
    const second = 'Second turn final report — exact bytes 🦞';
    const path = await writeRollout(CHILD_ID, [
      finalAnswer('turn-1', 'item-1', first),
      finalAnswer('turn-2', 'item-2', second),
    ]);
    await dispatchStop(CHILD_ID, 'turn-1', path);
    await dispatchStop(CHILD_ID, 'turn-2', path);

    const latest = runCli(['output', CHILD_ID]);
    assert.equal(latest.status, 0, latest.stderr.toString('utf8'));
    assert.equal(latest.stderr.length, 0);
    assert.deepEqual(latest.stdout, Buffer.from(second, 'utf8'));

    const older = runCli(['output', CHILD_ID, '--turn', 'turn-1']);
    assert.equal(older.status, 0, older.stderr.toString('utf8'));
    assert.equal(older.stderr.length, 0);
    assert.deepEqual(older.stdout, Buffer.from(first, 'utf8'));
  });

  it('exits non-zero with unavailable and an explicit reason on sha256 mismatch', async () => {
    const original = 'original exact report';
    const path = await writeRollout(CHILD_ID, [finalAnswer('turn-1', 'item-1', original)]);
    await dispatchStop(CHILD_ID, 'turn-1', path);

    const changed = 'tampered exact report';
    await writeRollout(CHILD_ID, [finalAnswer('turn-1', 'item-1', changed)]);

    const result = runCli(['output', CHILD_ID]);
    assert.notEqual(result.status, 0);
    assert.equal(result.stdout.length, 0);
    const stderr = result.stderr.toString('utf8');
    assert.match(stderr, /^output unavailable: .*sha256 mismatch/);
    assert.match(stderr, new RegExp(CHILD_ID));
    assert.match(stderr, /turn-1/);
  });

  it('exits non-zero with unavailable when the recorded rollout file is missing', async () => {
    const text = 'report whose rollout will disappear';
    const path = await writeRollout(CHILD_ID, [finalAnswer('turn-1', 'item-1', text)]);
    await dispatchStop(CHILD_ID, 'turn-1', path);
    await rm(path);

    const result = runCli(['output', CHILD_ID]);
    assert.notEqual(result.status, 0);
    assert.equal(result.stdout.length, 0);
    const stderr = result.stderr.toString('utf8');
    assert.match(stderr, /^output unavailable: .*rollout file not found/);
    assert.match(stderr, new RegExp(CHILD_ID));
  });

  it('exits non-zero with unavailable when no reference exists for the thread', () => {
    const result = runCli(['output', 'unknown-thread']);
    assert.notEqual(result.status, 0);
    assert.equal(result.stdout.length, 0);
    assert.match(result.stderr.toString('utf8'), /^output unavailable: .*no recorded final output reference/);
  });

  it('parses output arguments and rejects malformed invocations', () => {
    assert.deepEqual(parseSubagentsArgs(['output', 'thread-1']), { threadId: 'thread-1' });
    assert.deepEqual(parseSubagentsArgs(['output', '--turn', 'turn-1', 'thread-1']), {
      threadId: 'thread-1',
      turnId: 'turn-1',
    });
    assert.deepEqual(parseSubagentsArgs(['output', 'thread-1', '--turn=turn-1']), {
      threadId: 'thread-1',
      turnId: 'turn-1',
    });
    for (const args of [[], ['output'], ['output', ''], ['output', 'th', 'extra'], ['unknown', 'th'], ['output', 'th', '--turn'], ['output', 'th', '--turn='], ['output', 'th', '--unknown']]) {
      assert.throws(() => parseSubagentsArgs(args), JSON.stringify(args));
    }
  });
});
