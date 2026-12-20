import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { buildSessionFrictionReport } from '../friction.js';

async function writeRollout(
  codexHomeDir: string,
  isoDate: string,
  fileName: string,
  lines: Array<Record<string, unknown> | string>,
): Promise<void> {
  const [year, month, day] = isoDate.slice(0, 10).split('-');
  const dir = join(codexHomeDir, 'sessions', year, month, day);
  await mkdir(dir, { recursive: true });
  await writeFile(
    join(dir, fileName),
    `${lines.map((line) => typeof line === 'string' ? line : JSON.stringify(line)).join('\n')}\n`,
    'utf-8',
  );
}

describe('buildSessionFrictionReport', () => {
  it('counts mirrored messages once without hiding tool-heavy sessions', async (t) => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-friction-mirrors-'));
    t.after(() => rm(cwd, { recursive: true, force: true }));
    await writeRollout(cwd, '2026-06-24', 'rollout-mirrors.jsonl', [
      { type: 'session_meta', payload: { id: 'mirrors', cwd } },
      { type: 'response_item', payload: { type: 'message', role: 'user', content: [
        { type: 'input_text', text: 'PRIVATE_' }, { type: 'input_text', text: 'REQUEST' },
        { type: 'input_text', text: '<image>' }, { type: 'input_image', image_url: 'PRIVATE_URL' },
        { type: 'input_text', text: '</image>' },
      ] } },
      { type: 'event_msg', payload: { type: 'user_message', message: 'PRIVATE_REQUEST', images: ['PRIVATE_URL'] } },
      ...Array.from({ length: 10 }, () => ({ type: 'response_item', payload: { type: 'function_call', name: 'read' } })),
      { type: 'event_msg', payload: { type: 'agent_message', message: 'PRIVATE_REPLY' } },
      { type: 'response_item', payload: { type: 'message', role: 'assistant', content: 'PRIVATE_REPLY' } },
    ]);
    const { sessions: [session] } = await buildSessionFrictionReport({ cwd, codexHomeDir: cwd });
    assert.equal(session.counters.records, 15);
    assert.equal(session.counters.user_turns, 1);
    assert.equal(session.counters.assistant_turns, 1);
    assert.equal(session.context_growth.tool_call_ratio, 10);
    assert.ok(session.risks.some(risk => risk.code === 'tool_heavy'));
    assert.doesNotMatch(JSON.stringify(session), /PRIVATE_/);
  });

  it('keeps identical messages from separate legacy turns without task boundaries', async (t) => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-friction-context-'));
    t.after(() => rm(cwd, { recursive: true, force: true }));
    await writeRollout(cwd, '2026-06-24', 'rollout-context.jsonl', [
      { type: 'session_meta', payload: { id: 'context', cwd } },
      { type: 'event_msg', payload: { type: 'user_message', message: 'AB' } },
      { type: 'turn_context', payload: {} },
      { type: 'event_msg', payload: { type: 'agent_message', message: 'OK' } },
      { type: 'response_item', payload: { type: 'message', role: 'user', content: 'AB' } },
      { type: 'turn_context', payload: {} },
      ...Array.from({ length: 10 }, () => ({ type: 'response_item', payload: { type: 'function_call', name: 'read' } })),
      { type: 'response_item', payload: { type: 'message', role: 'assistant', content: 'OK' } },
    ]);
    const { sessions: [session] } = await buildSessionFrictionReport({ cwd, codexHomeDir: cwd });
    assert.equal(session.counters.user_turns, 2);
    assert.equal(session.counters.assistant_turns, 2);
    assert.equal(session.context_growth.tool_call_ratio, 5);
    assert.ok(!session.risks.some(risk => risk.code === 'tool_heavy'));
  });

  it('pairs individual assistant blocks in either order and retains extra copies', async (t) => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-friction-blocks-'));
    t.after(() => rm(cwd, { recursive: true, force: true }));
    const events = ['A', 'B'].map(message => ({ type: 'event_msg', payload: { type: 'agent_message', message } }));
    const response = { type: 'response_item', payload: { type: 'message', role: 'assistant',
      content: ['A', 'B'].map(text => ({ type: 'output_text', text })) } };
    await writeRollout(cwd, '2026-06-24', 'rollout-blocks.jsonl', [
      { type: 'session_meta', payload: { id: 'blocks', cwd } },
      ...events, response, { type: 'event_msg', payload: { type: 'task_complete' } },
      response, ...events, events[0],
    ]);
    const { sessions: [session] } = await buildSessionFrictionReport({ cwd, codexHomeDir: cwd });
    assert.equal(session.counters.assistant_turns, 3);
  });

  it('matches image-only messages by attachment and never pairs missing content', async (t) => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-friction-images-'));
    t.after(() => rm(cwd, { recursive: true, force: true }));
    await writeRollout(cwd, '2026-06-24', 'rollout-images.jsonl', [
      { type: 'session_meta', payload: { id: 'images', cwd } },
      { type: 'event_msg', payload: { type: 'user_message', message: '', images: ['PRIVATE_A'] } },
      { type: 'event_msg', payload: { type: 'user_message', message: '', images: ['PRIVATE_C'] } },
      ...['PRIVATE_A', 'PRIVATE_B'].map(image_url => ({ type: 'response_item', payload: {
        type: 'message', role: 'user', content: [{ type: 'input_image', image_url }],
      } })),
      { type: 'event_msg', payload: { type: 'user_message' } },
      { type: 'response_item', payload: { type: 'message', role: 'user' } },
    ]);
    const { sessions: [session] } = await buildSessionFrictionReport({ cwd, codexHomeDir: cwd });
    assert.equal(session.counters.user_turns, 5);
    assert.doesNotMatch(JSON.stringify(session), /PRIVATE_/);
  });

  it('keeps distinct requests with the same text and different images', async (t) => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-friction-captions-'));
    t.after(() => rm(cwd, { recursive: true, force: true }));
    await writeRollout(cwd, '2026-06-24', 'rollout-captions.jsonl', [
      { type: 'session_meta', payload: { id: 'captions', cwd } },
      { type: 'event_msg', payload: { type: 'user_message', message: 'AB', images: ['first', 'second'] } },
      { type: 'response_item', payload: { type: 'message', role: 'user', content: [
        { type: 'input_text', text: 'AB' }, { type: 'input_image', image_url: 'second' }, { type: 'input_image', image_url: 'first' },
      ] } },
      ...Array.from({ length: 10 }, () => ({ type: 'response_item', payload: { type: 'function_call', name: 'read' } })),
    ]);
    const { sessions: [session] } = await buildSessionFrictionReport({ cwd, codexHomeDir: cwd });
    assert.equal(session.counters.user_turns, 2);
    assert.equal(session.context_growth.tool_call_ratio, 5);
    assert.ok(!session.risks.some(risk => risk.code === 'tool_heavy'));
  });

  it('preserves repeated messages and counts event-only and response-only turns independently', async (t) => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-friction-legacy-'));
    t.after(() => rm(cwd, { recursive: true, force: true }));
    const user = { type: 'event_msg', payload: { type: 'user_message', message: 'again' } };
    await writeRollout(cwd, '2026-06-24', 'rollout-legacy.jsonl', [
      { type: 'session_meta', payload: { id: 'legacy', cwd } },
      user, user,
      { type: 'response_item', payload: { type: 'message', role: 'user', content: 'different request' } },
      { type: 'event_msg', payload: { type: 'agent_message', message: 'done' } },
      { type: 'event_msg', payload: { type: 'task_started' } },
      { type: 'response_item', payload: { type: 'message', role: 'user', content: 'again' } },
      { type: 'response_item', payload: { type: 'message', role: 'assistant', content: 'done' } },
    ]);
    const { sessions: [session] } = await buildSessionFrictionReport({ cwd, codexHomeDir: cwd });
    assert.equal(session.counters.user_turns, 4);
    assert.equal(session.counters.assistant_turns, 2);
  });

  it('summarizes metadata-only friction signals without raw transcript payloads', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-session-friction-'));
    const codexHomeDir = join(cwd, '.codex-home');
    try {
      await writeRollout(codexHomeDir, '2026-06-24T09:00:00.000Z', 'rollout-safe-session.jsonl', [
        {
          type: 'session_meta',
          timestamp: '2026-06-24T09:00:00.000Z',
          payload: { id: 'safe-session', timestamp: '2026-06-24T09:00:00.000Z', cwd },
        },
        {
          type: 'event_msg',
          timestamp: '2026-06-24T09:01:00.000Z',
          payload: { type: 'user_message', message: 'secret prompt must not be emitted sk-test-secret' },
        },
        {
          type: 'response_item',
          timestamp: '2026-06-24T09:02:00.000Z',
          payload: { type: 'function_call', name: 'read', arguments: '{"path":"private.txt"}' },
        },
        {
          type: 'response_item',
          timestamp: '2026-06-24T12:10:00.000Z',
          payload: { type: 'function_call_output', output: 'private output must not be emitted' },
        },
        '{not-json',
      ]);

      const report = await buildSessionFrictionReport({
        cwd,
        codexHomeDirs: [codexHomeDir],
        now: Date.parse('2026-06-25T12:10:00.000Z'),
        since: '7d',
      });

      assert.equal(report.privacy.mode, 'metadata-only');
      assert.ok(report.privacy.excludes.includes('raw_prompts'));
      assert.equal(report.sessions.length, 1);
      const session = report.sessions[0];
      assert.equal(session.session_id, 'safe-session');
      assert.equal(session.cwd_basename, cwd.split('/').at(-1));
      assert.match(session.cwd_hash ?? '', /^[a-f0-9]{12}$/);
      assert.equal(session.counters.records, 5);
      assert.equal(session.counters.malformed_records, 1);
      assert.equal(session.counters.user_turns, 1);
      assert.equal(session.counters.tool_calls, 1);
      assert.equal(session.counters.tool_outputs, 1);
      assert.equal(session.idle_gaps.gaps_over_2h, 1);
      assert.deepEqual(session.tool_names, [{ name: 'read', count: 1 }]);
      assert.ok(session.risks.some((risk) => risk.code === 'stale_session'));
      assert.ok(session.risks.some((risk) => risk.code === 'large_idle_gap'));
      assert.ok(session.risks.some((risk) => risk.code === 'parse_gaps'));

      assert.match(session.source.transcript_ref, /^[a-f0-9]{12}$/);

      const serialized = JSON.stringify(report);
      assert.doesNotMatch(serialized, /secret prompt/);
      assert.doesNotMatch(serialized, /sk-test-secret/);
      assert.doesNotMatch(serialized, /private output/);
      assert.doesNotMatch(serialized, /private\.txt/);
      assert.doesNotMatch(serialized, /\.codex-home/);
      assert.doesNotMatch(serialized, /sessions\//);
      assert.doesNotMatch(serialized, /rollout-safe-session/);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('defaults to current-project recent sessions and safe source labels', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-session-friction-current-'));
    const otherCwd = await mkdtemp(cwd + '-');
    const codexHomeDir = join(cwd, '.codex-home');
    try {
      await writeRollout(codexHomeDir, '2026-06-24T09:00:00.000Z', 'rollout-current.jsonl', [
        { type: 'session_meta', timestamp: '2026-06-24T09:00:00.000Z', payload: { id: 'current-session', timestamp: '2026-06-24T09:00:00.000Z', cwd } },
      ]);
      await writeRollout(codexHomeDir, '2026-06-24T10:00:00.000Z', 'rollout-other.jsonl', [
        { type: 'session_meta', timestamp: '2026-06-24T10:00:00.000Z', payload: { id: 'other-session', timestamp: '2026-06-24T10:00:00.000Z', cwd: otherCwd } },
      ]);

      const report = await buildSessionFrictionReport({
        cwd,
        codexHomeDir,
        now: Date.parse('2026-06-24T11:00:00.000Z'),
        since: '7d',
      });

      assert.deepEqual(report.sessions.map((session) => session.session_id), ['current-session']);
      assert.equal(report.sources[0].codex_home, 'explicit-codex-home');
      assert.equal(report.sources[0].codex_home.includes(codexHomeDir), false);
      assert.equal(report.sessions[0].source.codex_home, 'explicit-codex-home');
      assert.match(report.sessions[0].source.transcript_ref, /^[a-f0-9]{12}$/);
    } finally {
      await rm(cwd, { recursive: true, force: true });
      await rm(otherCwd, { recursive: true, force: true });
    }
  });

  it('includes custom calls and outputs in tool counts, rankings and risk thresholds', async (t) => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-friction-custom-'));
    t.after(() => rm(cwd, { recursive: true, force: true }));
    await writeRollout(cwd, '2026-06-24', 'rollout-custom.jsonl', [
      { type: 'session_meta', payload: { id: 'custom', cwd } },
      { type: 'event_msg', payload: { type: 'user_message', message: 'run' } },
      { type: 'response_item', payload: { type: 'function_call', name: 'read' } },
      { type: 'response_item', payload: { type: 'function_call_output', output: 'PRIVATE_RESULT' } },
      ...Array.from({ length: 9 }, (_, i) => [
        { type: 'response_item', payload: { type: 'custom_tool_call', name: 'apply_patch', call_id: `${i}`, input: 'PRIVATE_INPUT' } },
        { type: 'response_item', payload: { type: 'custom_tool_call_output', call_id: `${i}`, output: 'PRIVATE_OUTPUT' } },
      ]).flat(),
    ]);
    const { sessions: [session] } = await buildSessionFrictionReport({ cwd, codexHomeDir: cwd });
    assert.equal(session.counters.tool_calls, 10);
    assert.equal(session.counters.tool_outputs, 10);
    assert.deepEqual(session.tool_names, [{ name: 'apply_patch', count: 9 }, { name: 'read', count: 1 }]);
    assert.equal(session.context_growth.tool_call_ratio, 10);
    assert.ok(session.risks.some(risk => risk.code === 'tool_heavy'));
    assert.doesNotMatch(JSON.stringify(session), /PRIVATE_/);
  });
});
