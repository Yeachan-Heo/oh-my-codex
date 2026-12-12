import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { appendFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildSessionTurns, type SessionTurnsOptions } from '../turns.js';
import { buildSessionTimeline, readSessionTimeline } from '../timeline.js';

const START = '2026-12-01T10:00:00.000Z';
function time(ms: number): string { return new Date(Date.parse(START) + ms).toISOString(); }
function record(type: string, payload: unknown, ms = 0) { return { type, timestamp: time(ms), payload }; }
function start(id: string | null, ms = 0) { return record('event_msg', { type: 'task_started', turn_id: id }, ms); }
function end(id: string | null, ms: number, aborted = false) { return record('event_msg', { type: aborted ? 'turn_aborted' : 'task_complete', turn_id: id }, ms); }
function call(id: string, ms = 0, name: string | null = 'exec', namespace: string | null = null) {
  return record('response_item', { type: 'function_call', call_id: id, name, namespace, arguments: 'PRIVATE_ARGUMENTS' }, ms);
}
function result(id: string, ms: number, output: unknown = { exit_code: 0, output: 'PRIVATE_OUTPUT' }) {
  return record('response_item', { type: 'function_call_output', call_id: id, output }, ms);
}

describe('buildSessionTurns', () => {
  let home: string;
  beforeEach(async () => { home = await mkdtemp(join(tmpdir(), 'omx-turns-')); });
  afterEach(async () => { await rm(home, { recursive: true, force: true }); });

  async function fixture(records: unknown[], id = 'session-id', archived = false, directory = home): Promise<string> {
    const root = join(directory, archived ? 'archived_sessions' : 'sessions/2026/12/01');
    await mkdir(root, { recursive: true });
    const path = join(root, `rollout-${id}.jsonl`);
    await writeFile(path, [record('session_meta', { id, timestamp: START, cwd: '/PRIVATE_PROJECT', instructions: 'PRIVATE_INSTRUCTIONS' }), ...records]
      .map((row) => JSON.stringify(row)).join('\n') + '\n');
    return path;
  }

  function report(extra: Partial<SessionTurnsOptions> = {}) {
    return buildSessionTurns({ session: 'session-id', codexHomeDir: home, ...extra });
  }

  it('profiles turns and takes the union of parallel tool intervals', async () => {
    const source = await fixture([
      start('one'), call('a', 1000), call('b', 2000), result('a', 5000), result('b', 6000, { exit_code: 1 }),
      record('compacted', { message: 'PRIVATE_COMPACTION' }, 6500),
      record('event_msg', { type: 'context_compacted' }, 6500), end('one', 10000),
      start('two', 11000), end('two', 13000, true),
    ], 'session-id', true);
    const before = await readFile(source, 'utf-8');
    const data = await report();
    assert.equal(data.archived, true);
    const turn = data.turns[0];
    assert.equal(turn.duration_ms, 10000);
    assert.equal(turn.tools[0].total_duration_ms, 8000);
    assert.equal(turn.tool_time_ms, 5000);
    assert.equal(turn.other_time_ms, 5000);
    assert.equal(turn.peak_parallel_tools, 2);
    assert.equal(turn.tool_time_complete, true);
    assert.equal(turn.failed_tools, 1);
    assert.equal(turn.completed_tools, 1);
    assert.equal(turn.compactions, 1);
    assert.equal(turn.start_line, 2);
    assert.equal(turn.end_line, 9);
    assert.equal(data.turns[1].status, 'aborted');
    assert.equal(data.turns[1].tool_time_ms, 0);
    assert.equal(data.turns[1].other_time_ms, 2000);
    assert.deepEqual(data.summary, {
      turns: 2, completed: 1, aborted: 1, incomplete: 0, measured_turns: 2, fully_measured_turns: 2,
      tool_calls: 2, assigned_tool_calls: 2, failed_tools: 1, compactions: 1,
    });
    assert.equal(await readFile(source, 'utf-8'), before);
    assert.doesNotMatch(JSON.stringify(data), /PRIVATE_|rollout-|"call_id":|transcript_path/);
  });

  it('handles nested, disjoint, adjacent, and zero-length intervals', async () => {
    await fixture([
      start('one'), call('outer', 1000), call('inner', 2000), result('inner', 3000), result('outer', 4000),
      call('adjacent', 4000), result('adjacent', 5000), call('disjoint', 7000), result('disjoint', 8000),
      call('zero', 8000), result('zero', 8000), end('one', 10000),
    ]);
    const turn = (await report()).turns[0];
    assert.equal(turn.tool_time_ms, 5000);
    assert.equal(turn.peak_parallel_tools, 2);
    assert.equal(turn.other_time_ms, 5000);
    assert.equal(turn.measured_tool_calls, 5);
  });

  it('retains true zero measurements rather than treating them as missing', async () => {
    await fixture([start('zero'), call('call'), result('call', 0), end('zero', 0)]);
    const turn = (await report()).turns[0];
    assert.equal(turn.duration_ms, 0);
    assert.equal(turn.tool_time_ms, 0);
    assert.equal(turn.other_time_ms, 0);
    assert.equal(turn.peak_parallel_tools, 0);
    assert.equal(turn.tool_time_complete, true);
  });

  it('keeps same-name tools in different namespaces distinct and supports custom/MCP calls', async () => {
    await fixture([
      start('one'), call('local', 100, 'read', 'filesystem'), result('local', 300),
      call('remote', 300, 'read', 'browser'),
      record('event_msg', { type: 'mcp_tool_call_end', call_id: 'remote', result: { Err: 'PRIVATE_ERROR' } }, 500),
      record('response_item', { type: 'custom_tool_call', name: 'apply_patch', call_id: 'patch', input: 'PRIVATE_PATCH' }, 600),
      record('response_item', { type: 'custom_tool_call_output', call_id: 'patch', output: 'PRIVATE_RESULT' }, 700),
      end('one', 1000),
    ]);
    const turn = (await report()).turns[0];
    assert.equal(turn.tool_calls, 3);
    assert.equal(turn.failed_tools, 1);
    assert.equal(turn.tool_time_ms, 500);
    assert.equal(turn.tool_time_complete, true);
    assert.deepEqual(turn.tools.filter((tool) => tool.name === 'read').map((tool) => tool.namespace).sort(), ['browser', 'filesystem']);
  });

  it('attributes late results to the starting turn and clips time at its end', async () => {
    await fixture([
      start('one'), call('late', 1000), end('one', 2000),
      start('two', 3000), result('late', 5000, { isError: true }), end('two', 6000),
    ]);
    const data = await report();
    assert.equal(data.turns[0].failed_tools, 1);
    assert.equal(data.turns[0].late_tool_results, 1);
    assert.equal(data.turns[0].tool_time_ms, 1000);
    assert.equal(data.turns[0].tool_time_complete, false);
    assert.equal(data.turns[0].other_time_ms, null);
    assert.equal(data.turns[1].tool_calls, 0);
    assert.equal(data.summary.assigned_tool_calls, 1);
  });

  it('does not treat a result written after the end as complete coverage even with an earlier timestamp', async () => {
    await fixture([start('one'), call('late', 1000), end('one', 3000), result('late', 2000)]);
    const turn = (await report()).turns[0];
    assert.equal(turn.late_tool_results, 1);
    assert.equal(turn.tool_time_ms, 1000);
    assert.equal(turn.tool_time_complete, false);
  });

  it('clips timestamps outside the turn envelope without claiming complete coverage', async () => {
    await fixture([start('one', 1000), call('early', 0), result('early', 3000), end('one', 2000)]);
    const turn = (await report()).turns[0];
    assert.equal(turn.tool_time_ms, 1000);
    assert.equal(turn.tool_time_complete, false);
    assert.equal(turn.other_time_ms, null);
  });

  it('preserves unknown timing for incomplete turns and unmeasured tool calls', async () => {
    await fixture([start('open'), call('pending')]);
    let turn = (await report()).turns[0];
    assert.equal(turn.status, 'incomplete');
    assert.equal(turn.duration_ms, null);
    assert.equal(turn.tool_time_ms, null);
    assert.equal(turn.incomplete_tools, 1);
    await fixture([start('closed'), call('pending'), end('closed', 1000)]);
    turn = (await report()).turns[0];
    assert.equal(turn.duration_ms, 1000);
    assert.equal(turn.tool_time_ms, null);
    assert.equal(turn.other_time_ms, null);
    assert.equal(turn.peak_parallel_tools, null);
  });

  it('reports only measured intervals as a lower bound when some calls have no result', async () => {
    await fixture([start('one'), call('known', 100), result('known', 600), call('unknown', 700), end('one', 1000)]);
    const turn = (await report()).turns[0];
    assert.equal(turn.tool_time_ms, 500);
    assert.equal(turn.measured_tool_calls, 1);
    assert.equal(turn.tool_time_complete, false);
    assert.equal(turn.other_time_ms, null);
  });

  it('preserves invalid or reversed turn timestamps as unknown durations', async () => {
    await fixture([
      start('reversed', 2000), end('reversed', 1000),
      { ...start('missing'), timestamp: undefined }, end('missing', 3000),
      start('invalid'), { ...end('invalid', 4000), timestamp: 'not-a-date' },
    ]);
    const data = await report();
    assert.ok(data.turns.every((turn) => turn.duration_ms === null && turn.other_time_ms === null));
    assert.equal(data.diagnostics.reversed_turn_timestamps, 1);
    assert.equal(data.diagnostics.invalid_timestamps, 1);
  });

  it('supports missing terminal ids only with a sole active start', async () => {
    await fixture([start(null), end(null, 1000), start('named', 2000), end(null, 3000)]);
    const data = await report();
    assert.deepEqual(data.turns.map((turn) => [turn.turn_id, turn.status]), [[null, 'completed'], ['named', 'completed']]);
    assert.equal(data.diagnostics.unmatched_turn_ends, 0);
  });

  it('does not close a turn on an explicit mismatching id or invent a missing start', async () => {
    await fixture([end('no-start', 100), start('one', 200), call('c', 300), result('c', 400), end('wrong', 1000)]);
    const data = await report();
    assert.equal(data.summary.turns, 1);
    assert.equal(data.turns[0].status, 'incomplete');
    assert.equal(data.diagnostics.unmatched_turn_ends, 2);
  });

  it('pairs overlapping boundaries by id but does not guess ownership of their events', async () => {
    await fixture([
      start('one'), call('owned', 100), result('owned', 200), start('two', 300),
      call('ambiguous', 400), result('ambiguous', 500), record('compacted', {}, 600),
      end('one', 1000), call('owned-two', 1100), result('owned-two', 1200), end('two', 1500),
    ]);
    const data = await report();
    // A new turn retires the prior active turn. Events between turn boundaries now belong to the active turn.
    assert.deepEqual(data.turns.map((turn) => turn.tool_calls), [1, 2]);
    assert.deepEqual(data.turns.map((turn) => turn.ambiguous_events), [0, 0]);
    // Turn one has ambiguousBoundary set by retirement, so tool_time_complete is false.
    assert.equal(data.turns[0].tool_time_complete, false);
    assert.equal(data.turns[1].tool_time_complete, true);
    assert.equal(data.diagnostics.unassigned_tool_calls, 0);
    assert.equal(data.diagnostics.unassigned_compactions, 0);
    assert.equal(data.summary.assigned_tool_calls + data.diagnostics.unassigned_tool_calls, data.summary.tool_calls);
  });

  it('does not claim complete coverage across an unmatched terminal boundary', async () => {
    await fixture([start('one'), call('c'), result('c', 500), end('missing-start', 600), end('one', 1000)]);
    const data = await report();
    assert.equal(data.turns[0].status, 'completed');
    assert.equal(data.turns[0].tool_time_ms, 500);
    assert.equal(data.turns[0].tool_time_complete, false);
    assert.equal(data.turns[0].other_time_ms, null);
    assert.equal(data.diagnostics.unmatched_turn_ends, 1);
  });

  it('does not arbitrarily pair duplicate active ids or idless overlapping ends', async () => {
    await fixture([start('same'), start('same', 100), end('same', 200), end(null, 300)]);
    const data = await report();
    // A new turn_start retires the prior turn, leaving only the second as active.
    // The idless end(null, 300) then closes the second turn unambiguously.
    assert.equal(data.summary.incomplete, 1);
    assert.equal(data.summary.completed, 1);
    assert.equal(data.diagnostics.duplicate_turn_starts, 1);
    assert.equal(data.diagnostics.ambiguous_turn_ends, 1);
    assert.equal(data.turns[0].ended_at, null);
    assert.notEqual(data.turns[1].ended_at, null);
  });

  it('matches a late end to the retired duplicate after an idless end closes the active turn', async () => {
    await fixture([start('x'), start('x', 100), end(null, 200), end('x', 300)]);
    const data = await report();
    assert.equal(data.diagnostics.unmatched_turn_ends, 0);
    assert.equal(data.summary.completed, 2);
    assert.deepEqual(data.turns.map((turn) => turn.duration_ms), [300, 100]);
  });

  it('allows sequential reuse of a turn id and selects every occurrence', async () => {
    await fixture([start('reused'), end('reused', 1000), start('reused', 2000), end('reused', 3000, true)]);
    const data = await report({ turn: 'reused' });
    assert.deepEqual(data.turns.map((turn) => [turn.index, turn.status]), [[1, 'completed'], [2, 'aborted']]);
    assert.equal(data.diagnostics.duplicate_turn_starts, 0);
  });

  it('retains orphan results and events outside turns in diagnostics', async () => {
    await fixture([
      call('outside'), result('outside', 100), record('compacted', {}, 200), result('orphan', 300),
      start('one', 400), result('inside-orphan', 500), end('one', 1000),
    ]);
    const data = await report();
    assert.equal(data.diagnostics.unassigned_tool_calls, 1);
    assert.equal(data.diagnostics.unassigned_compactions, 1);
    assert.equal(data.diagnostics.unassigned_outputs, 1);
    assert.equal(data.turns[0].orphan_outputs, 1);
    assert.equal(data.turns[0].tool_time_complete, false);
    assert.equal(data.turns[0].other_time_ms, null);
  });

  it('reports source gaps and does not infer missing turns from messages', async () => {
    const path = await fixture([
      record('response_item', { type: 'message', role: 'user', content: 'PRIVATE_MESSAGE' }),
      record('response_item', { type: 'reasoning', summary: 'PRIVATE_REASONING' }),
    ]);
    await appendFile(path, '{"type":');
    const data = await report();
    assert.equal(data.summary.turns, 0);
    assert.equal(data.diagnostics.malformed_records, 1);
    assert.doesNotMatch(JSON.stringify(data), /PRIVATE_/);
  });

  it('does not infer other elapsed time through a malformed source gap', async () => {
    const path = await fixture([start('one'), call('a'), result('a', 500), end('one', 1000)]);
    await appendFile(path, '{"type":');
    const turn = (await report()).turns[0];
    assert.equal(turn.tool_time_ms, 500);
    assert.equal(turn.other_time_ms, null);
    assert.equal(turn.tool_time_complete, false);
  });

  it('applies filters and stable sorting after whole-session aggregation', async () => {
    await fixture([
      start('fast'), call('a'), result('a', 100), end('fast', 1000),
      start('slow', 2000), call('b', 2100), result('b', 2200, { exit_code: 1 }), call('c', 2300), result('c', 2400), end('slow', 5000, true),
      start('open', 6000),
    ]);
    for (const sort of ['duration', 'tools', 'failures'] as const) {
      const data = await report({ sort, limit: 1 });
      assert.equal(data.turns[0].turn_id, 'slow');
      assert.equal(data.selection.has_more, true);
      assert.equal(data.summary.turns, 3);
    }
    const filtered = await report({ minDurationMs: 1000, status: 'completed' });
    assert.equal(filtered.turns[0].turn_id, 'fast');
    assert.equal(filtered.selection.matched_turns, 1);
    assert.equal(filtered.summary.aborted, 1);
    assert.equal((await report({ sort: 'duration', offset: 2 })).turns[0].status, 'incomplete');
    assert.equal((await report({ turn: 'absent' })).turns.length, 0);
    const empty = await report({ offset: 999 });
    assert.equal(empty.turns.length, 0);
    assert.equal(empty.selection.has_more, false);
  });

  it('reads beyond the timeline display limit in one complete event set', async () => {
    await fixture([start('large'), ...Array.from({ length: 10001 }, (_, i) => [call(`c${i}`, i), result(`c${i}`, i + 1)]).flat(), end('large', 11000)]);
    const data = await report();
    assert.equal(data.turns[0].tool_calls, 10001);
    assert.equal(data.turns[0].tool_time_ms, 10001);
    const full = await readSessionTimeline({ session: 'session-id', codexHomeDir: home });
    const page = await buildSessionTimeline({ session: 'session-id', codexHomeDir: home, limit: 1 });
    assert.equal(full.events.length, 10003);
    assert.deepEqual(full.summary, page.summary);
    assert.equal(page.events.length, 1);
  });

  it('selects archived sessions by prefix and rejects ambiguous or missing selectors', async () => {
    await fixture([start('one'), end('one', 1000)], 'archive-one', true);
    const data = await report({ session: 'archive' });
    assert.equal(data.session_id, 'archive-one');
    assert.equal(data.archived, true);
    await fixture([], 'archive-two');
    await assert.rejects(report({ session: 'archive' }), /Multiple transcripts match/);
    await assert.rejects(report({ session: 'absent' }), /No local session matches/);
  });

  it('keeps per-turn tool stats when an earlier unended turn is retired', async () => {
    await fixture([
      start('one'), call('a', 1000), result('a', 5100),
      start('two', 5000), call('b', 5100), result('b', 5600), end('two', 6000),
      start('three', 7000), call('c', 7100), result('c', 7400), end('three', 8000),
    ]);
    const data = await report();
    assert.equal(data.summary.turns, 3);
    assert.equal(data.turns[0].turn_id, 'one');
    assert.equal(data.turns[0].status, 'incomplete');
    assert.equal(data.turns[0].tool_calls, 1);
    assert.equal(data.turns[0].ambiguous_events, 0);
    assert.equal(data.turns[1].turn_id, 'two');
    assert.equal(data.turns[1].status, 'completed');
    assert.equal(data.turns[1].tool_calls, 1);
    assert.equal(data.turns[1].tool_time_ms, 500);
    assert.equal(data.turns[1].ambiguous_events, 0);
    assert.equal(data.turns[2].turn_id, 'three');
    assert.equal(data.turns[2].status, 'completed');
    assert.equal(data.turns[2].tool_calls, 1);
    assert.equal(data.turns[2].tool_time_ms, 300);
    assert.equal(data.turns[2].ambiguous_events, 0);
  });

  for (const options of [
    { limit: 0 }, { limit: 1001 }, { limit: 1.1 }, { offset: -1 }, { offset: Infinity },
    { offset: Number.MAX_SAFE_INTEGER + 1 }, { minDurationMs: -1 }, { minDurationMs: NaN },
    { status: 'failed' }, { sort: 'recent' }, { turn: ' ' },
  ]) {
    it(`validates options before reading: ${JSON.stringify(options)}`, async () => {
      await assert.rejects(report(options as Partial<SessionTurnsOptions>), /Invalid/);
    });
  }
});
