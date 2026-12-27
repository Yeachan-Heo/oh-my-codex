import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { mkdtemp, mkdir, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  isWellFormedOmxSessionId,
  revalidateOmxResumeSession,
  resolveLatestOmxResumeSession,
  resolveNativeSessionIdFromLifecycle,
  resolveOmxResumeSession,
  type OmxResumeLifecycleRecord,
} from '../omx-resume.js';

const OMX_ID = 'omx-1798313877731-rb45fr';
const NATIVE_ID = '01a2b3dc-31f9-7511-bbb9-ea1bbc713887';
const OTHER_NATIVE_ID = '01a2b3dc-31f9-7511-bbb9-ea1bbc713888';

function start(sessionId = OMX_ID, nativeSessionId: unknown = NATIVE_ID): OmxResumeLifecycleRecord {
  return { event: 'session_start', session_id: sessionId, native_session_id: nativeSessionId };
}

async function writeTranscript(home: string, sessionId: string, cwd: string, mtime = Date.now()): Promise<void> {
  const path = join(home, 'sessions', '2026', '12', '26', `rollout-${sessionId}.jsonl`);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify({
    type: 'session_meta',
    payload: { id: sessionId, timestamp: '2026-12-26T19:37:57.869Z', cwd },
  })}\n`);
  await utimes(path, mtime / 1000, mtime / 1000);
}

describe('OMX resume selector resolution', () => {
  it('accepts only the bounded generated OMX session ID shape', () => {
    assert.equal(isWellFormedOmxSessionId(OMX_ID), true);
    assert.equal(isWellFormedOmxSessionId('omx-45f'), false);
    assert.equal(isWellFormedOmxSessionId(`omx-${'1'.repeat(13)}-${'a'.repeat(100)}`), false);
  });

  it('resolves one native UUID from matching lifecycle records and ignores unrelated event text', () => {
    const result = resolveNativeSessionIdFromLifecycle(OMX_ID, [
      { event: 'session_start', session_id: OMX_ID },
      { event: 'session_start_reconciled', session_id: OMX_ID, native_session_id: NATIVE_ID },
      { event: 'other', session_id: OMX_ID, native_session_id: OTHER_NATIVE_ID },
      { event: 'session_start', session_id: 'omx-1798313877732-rb45fr', native_session_id: OTHER_NATIVE_ID },
    ]);
    assert.equal(result.nativeSessionId, NATIVE_ID);
  });

  it('rejects missing, malformed, or ambiguous lifecycle mappings', () => {
    assert.throws(
      () => resolveNativeSessionIdFromLifecycle(OMX_ID, []),
      /no native Codex session mapping found/,
    );
    assert.throws(
      () => resolveNativeSessionIdFromLifecycle(OMX_ID, [start(OMX_ID, 'not-a-uuid')]),
      /invalid native Codex session ID/,
    );
    assert.throws(
      () => resolveNativeSessionIdFromLifecycle(OMX_ID, [start(), start(OMX_ID, OTHER_NATIVE_ID)]),
      /ambiguous native Codex session mapping/,
    );
  });

  it('resolves a unique lifecycle mapping only when the exact Codex transcript exists', async () => {
    const root = await mkdtemp(join(tmpdir(), 'omx-resume-selector-'));
    const logDirectory = join(root, '.omx', 'logs');
    const codexHome = join(root, 'codex-home');
    try {
      await mkdir(logDirectory, { recursive: true });
      await writeFile(join(logDirectory, 'omx-2026-12-26.jsonl'), [
        JSON.stringify({ event: 'session_start', session_id: OMX_ID }),
        JSON.stringify({ event: 'session_start_reconciled', session_id: OMX_ID, native_session_id: NATIVE_ID }),
      ].join('\n'));
      await writeTranscript(codexHome, NATIVE_ID, root);

      const result = await resolveOmxResumeSession(OMX_ID, {
        lifecycleLogDirectory: logDirectory,
        codexHomeDirs: [codexHome],
      });
      assert.equal(result.omxSessionId, OMX_ID);
      assert.equal(result.nativeSessionId, NATIVE_ID);
      assert.equal(result.transcriptCwd, root);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('rejects a lifecycle cwd that does not match the exact transcript', async () => {
    const root = await mkdtemp(join(tmpdir(), 'omx-resume-selector-cwd-'));
    const logDirectory = join(root, '.omx', 'logs');
    const codexHome = join(root, 'codex-home');
    try {
      await mkdir(logDirectory, { recursive: true });
      await writeFile(join(logDirectory, 'session-history.jsonl'), `${JSON.stringify({
        session_id: OMX_ID,
        native_session_id: NATIVE_ID,
        started_at: '2026-12-26T19:37:57.869Z',
        ended_at: '2026-12-26T20:00:00.000Z',
        cwd: join(root, 'different-project'),
      })}\n`);
      await writeTranscript(codexHome, NATIVE_ID, root);
      await assert.rejects(
        resolveOmxResumeSession(OMX_ID, { lifecycleLogDirectory: logDirectory, codexHomeDirs: [codexHome] }),
        /lifecycle cwd does not match/,
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('matches transcript cwd against recorded effective cwd while retaining the lifecycle root', async () => {
    const root = await mkdtemp(join(tmpdir(), 'omx-resume-selector-effective-cwd-'));
    const lifecycleRoot = join(root, 'project-root');
    const effectiveCwd = join(root, 'agent-cwd');
    const logDirectory = join(lifecycleRoot, '.omx', 'logs');
    const codexHome = join(root, 'codex-home');
    try {
      await mkdir(logDirectory, { recursive: true });
      await mkdir(effectiveCwd, { recursive: true });
      await writeFile(join(logDirectory, 'omx-2026-12-26.jsonl'), [
        JSON.stringify({ event: 'session_start', session_id: OMX_ID, native_session_id: NATIVE_ID, cwd: lifecycleRoot }),
        JSON.stringify({
          event: 'session_start_reconciled', session_id: OMX_ID, native_session_id: NATIVE_ID,
          effective_cwd: effectiveCwd,
        }),
      ].join('\n'));
      await writeTranscript(codexHome, NATIVE_ID, effectiveCwd);

      const mapping = await resolveOmxResumeSession(OMX_ID, {
        lifecycleLogDirectory: logDirectory,
        codexHomeDirs: [codexHome],
      });
      assert.equal(mapping.transcriptCwd, effectiveCwd);
      assert.deepEqual(mapping.lifecycleCwds, [lifecycleRoot]);
      assert.deepEqual(mapping.effectiveCwds, [effectiveCwd]);

      await writeTranscript(codexHome, NATIVE_ID, lifecycleRoot);
      await assert.rejects(
        resolveOmxResumeSession(OMX_ID, { lifecycleLogDirectory: logDirectory, codexHomeDirs: [codexHome] }),
        /lifecycle cwd does not match the Codex transcript/,
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('detects lifecycle mapping changes during launch preparation', async () => {
    const root = await mkdtemp(join(tmpdir(), 'omx-resume-selector-race-'));
    const logDirectory = join(root, '.omx', 'logs');
    const codexHome = join(root, 'codex-home');
    const historyPath = join(logDirectory, 'omx-2026-12-26.jsonl');
    try {
      await mkdir(logDirectory, { recursive: true });
      await writeFile(historyPath, `${JSON.stringify(start())}\n`);
      await writeTranscript(codexHome, NATIVE_ID, root);
      await writeTranscript(codexHome, OTHER_NATIVE_ID, root);
      const mapping = await resolveOmxResumeSession(OMX_ID, {
        lifecycleLogDirectory: logDirectory,
        codexHomeDirs: [codexHome],
      });

      await writeFile(historyPath, `${JSON.stringify(start(OMX_ID, OTHER_NATIVE_ID))}\n`);
      await assert.rejects(
        revalidateOmxResumeSession(mapping, { lifecycleLogDirectory: logDirectory, codexHomeDirs: [codexHome] }),
        /mapping for .* changed during launch preparation/,
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('selects by original OMX launch time even when transcript mtimes and later lifecycle timestamps disagree', async () => {
    const root = await mkdtemp(join(tmpdir(), 'omx-resume-latest-order-'));
    const logDirectory = join(root, '.omx', 'logs');
    const codexHome = join(root, 'codex-home');
    const olderId = 'omx-1798313877731-aaaaaa';
    const newerId = 'omx-1798313877732-bbbbbb';
    const olderNative = '01a2b3dc-31f9-7511-bbb9-ea1bbc713881';
    const newerNative = '01a2b3dc-31f9-7511-bbb9-ea1bbc713882';
    try {
      await mkdir(logDirectory, { recursive: true });
      await writeFile(join(logDirectory, 'omx-2026-12-26.jsonl'), [
        JSON.stringify({ event: 'session_start', session_id: olderId, native_session_id: olderNative, timestamp: '2026-12-26T10:00:00.000Z', cwd: root }),
        JSON.stringify({ event: 'session_start_reconciled', session_id: olderId, native_session_id: olderNative, timestamp: '2026-12-26T10:05:00.000Z' }),
        JSON.stringify({ event: 'session_start', session_id: newerId, native_session_id: newerNative, timestamp: '2026-12-26T11:00:00.000Z', cwd: root }),
        JSON.stringify({ event: 'session_end', session_id: olderId, native_session_id: olderNative, timestamp: '2026-12-26T23:59:59.000Z' }),
      ].join('\n'));
      await writeTranscript(codexHome, olderNative, root, 2000);
      await writeTranscript(codexHome, newerNative, root, 1000);

      const selected = await resolveLatestOmxResumeSession({ lifecycleLogDirectory: logDirectory, codexHomeDirs: [codexHome] });
      assert.equal(selected.omxSessionId, newerId);
      assert.equal(selected.nativeSessionId, newerNative);
      assert.equal(selected.startedAt, '2026-12-26T11:00:00.000Z');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('rejects equal newest launch timestamps instead of selecting by log order', async () => {
    const root = await mkdtemp(join(tmpdir(), 'omx-resume-latest-tie-'));
    const logDirectory = join(root, '.omx', 'logs');
    const codexHome = join(root, 'codex-home');
    const startTime = '2026-12-26T11:00:00.000Z';
    try {
      await mkdir(logDirectory, { recursive: true });
      await writeFile(join(logDirectory, 'omx-2026-12-26.jsonl'), [
        JSON.stringify({ event: 'session_start', session_id: 'omx-1798313877731-aaaaaa', native_session_id: NATIVE_ID, timestamp: startTime, cwd: root }),
        JSON.stringify({ event: 'session_start', session_id: 'omx-1798313877732-bbbbbb', native_session_id: OTHER_NATIVE_ID, timestamp: startTime, cwd: root }),
      ].join('\n'));
      await writeTranscript(codexHome, NATIVE_ID, root);
      await writeTranscript(codexHome, OTHER_NATIVE_ID, root);
      await assert.rejects(
        resolveLatestOmxResumeSession({ lifecycleLogDirectory: logDirectory, codexHomeDirs: [codexHome] }),
        /newest eligible OMX session is ambiguous/,
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('ignores malformed, unmapped, transcript-less and Codex-only candidates when selecting the newest eligible OMX session', async () => {
    const root = await mkdtemp(join(tmpdir(), 'omx-resume-latest-eligible-'));
    const logDirectory = join(root, '.omx', 'logs');
    const codexHome = join(root, 'codex-home');
    const olderId = 'omx-1798313877731-aaaaaa';
    const olderNative = '01a2b3dc-31f9-7511-bbb9-ea1bbc713883';
    try {
      await mkdir(logDirectory, { recursive: true });
      await writeFile(join(logDirectory, 'omx-2026-12-26.jsonl'), [
        JSON.stringify({ event: 'session_start', session_id: olderId, native_session_id: olderNative, timestamp: '2026-12-26T10:00:00.000Z', cwd: root }),
        JSON.stringify({ event: 'session_start', session_id: 'omx-1798313877732-bbbbbb', timestamp: '2026-12-26T13:00:00.000Z', cwd: root }),
        JSON.stringify({ event: 'session_start', session_id: 'omx-1798313877733-cccccc', native_session_id: 'bad-uuid', timestamp: '2026-12-26T12:00:00.000Z', cwd: root }),
        JSON.stringify({ event: 'session_start', session_id: 'omx-1798313877734-dddddd', native_session_id: OTHER_NATIVE_ID, timestamp: '2026-12-26T11:00:00.000Z', cwd: root }),
        JSON.stringify({ event: 'session_start', session_id: 'omx-1798313877735-eeeeee', native_session_id: NATIVE_ID, timestamp: 'not-a-date', cwd: root }),
      ].join('\n'));
      await writeTranscript(codexHome, olderNative, root);
      await writeTranscript(codexHome, NATIVE_ID, root);

      const selected = await resolveLatestOmxResumeSession({ lifecycleLogDirectory: logDirectory, codexHomeDirs: [codexHome] });
      assert.equal(selected.omxSessionId, olderId);
      assert.equal(selected.nativeSessionId, olderNative);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('rejects duplicate starts with conflicting timestamps for one OMX ID and reports no eligible candidate for empty history', async () => {
    const root = await mkdtemp(join(tmpdir(), 'omx-resume-latest-empty-'));
    const logDirectory = join(root, '.omx', 'logs');
    const codexHome = join(root, 'codex-home');
    try {
      await mkdir(logDirectory, { recursive: true });
      await writeFile(join(logDirectory, 'omx-2026-12-26.jsonl'), [
        JSON.stringify({ event: 'session_start', session_id: OMX_ID, native_session_id: NATIVE_ID, timestamp: '2026-12-26T10:00:00.000Z' }),
        JSON.stringify({ event: 'session_start', session_id: OMX_ID, native_session_id: NATIVE_ID, timestamp: '2026-12-26T11:00:00.000Z' }),
      ].join('\n'));
      await writeTranscript(codexHome, NATIVE_ID, root);
      await assert.rejects(
        resolveLatestOmxResumeSession({ lifecycleLogDirectory: logDirectory, codexHomeDirs: [codexHome] }),
        /no eligible OMX sessions found/,
      );
      await writeFile(join(logDirectory, 'omx-2026-12-26.jsonl'), 'malformed history\n');
      await assert.rejects(
        resolveLatestOmxResumeSession({ lifecycleLogDirectory: logDirectory, codexHomeDirs: [codexHome] }),
        /no eligible OMX sessions found/,
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
