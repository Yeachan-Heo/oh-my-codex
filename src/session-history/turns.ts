import {
  readSessionTimeline, summarizeTimelineEvents,
  type SessionTimelineData, type TimelineToolEvent, type TimelineToolSummary,
} from './timeline.js';
import type { SessionTranscriptOptions } from './transcript.js';

export type SessionTurnStatus = 'completed' | 'aborted' | 'incomplete';
export type SessionTurnSort = 'chronological' | 'duration' | 'tools' | 'failures';

export interface SessionTurnsOptions extends SessionTranscriptOptions {
  turn?: string;
  status?: SessionTurnStatus;
  sort?: SessionTurnSort;
  minDurationMs?: number;
  offset?: number;
  limit?: number;
}

export interface SessionTurn {
  index: number;
  turn_id: string | null;
  status: SessionTurnStatus;
  start_line: number;
  end_line: number | null;
  started_at: string | null;
  ended_at: string | null;
  duration_ms: number | null;
  tool_calls: number;
  completed_tools: number;
  failed_tools: number;
  incomplete_tools: number;
  compactions: number;
  orphan_outputs: number;
  measured_tool_calls: number;
  late_tool_results: number;
  ambiguous_events: number;
  tool_time_ms: number | null;
  tool_time_complete: boolean;
  other_time_ms: number | null;
  peak_parallel_tools: number | null;
  tools: TimelineToolSummary[];
}

export interface SessionTurnsReport {
  schema_version: 1;
  session_id: string;
  archived: boolean;
  privacy: SessionTimelineData['privacy'];
  summary: {
    turns: number;
    completed: number;
    aborted: number;
    incomplete: number;
    measured_turns: number;
    fully_measured_turns: number;
    tool_calls: number;
    assigned_tool_calls: number;
    failed_tools: number;
    compactions: number;
  };
  diagnostics: SessionTimelineData['diagnostics'] & {
    duplicate_turn_starts: number;
    unmatched_turn_ends: number;
    ambiguous_turn_ends: number;
    reversed_turn_timestamps: number;
    unassigned_tool_calls: number;
    unassigned_compactions: number;
    unassigned_outputs: number;
  };
  selection: {
    turn: string | null;
    status: SessionTurnStatus | null;
    min_duration_ms: number | null;
    sort: SessionTurnSort;
    offset: number;
    limit: number;
    matched_turns: number;
    has_more: boolean;
  };
  turns: SessionTurn[];
}

interface TurnState {
  row: SessionTurn;
  calls: TimelineToolEvent[];
  ambiguousBoundary: boolean;
}

/** Union measured intervals; equal end/start timestamps are not concurrent. */
function intervalStats(intervals: Array<[number, number]>): { duration: number; peak: number } {
  const points = intervals.flatMap(([start, end]) => start === end ? [] : [[start, 1], [end, -1]]);
  points.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let active = 0;
  let peak = 0;
  let duration = 0;
  let previous = 0;
  for (const [time, delta] of points) {
    if (active > 0) duration += time - previous;
    active += delta;
    peak = Math.max(peak, active);
    previous = time;
  }
  return { duration, peak };
}

function finishMeasurements(state: TurnState, sourceHasGaps: boolean): void {
  const { row, calls } = state;
  const summary = summarizeTimelineEvents(calls);
  row.tool_calls = summary.tool_calls;
  row.completed_tools = summary.completed;
  row.failed_tools = summary.failed;
  row.incomplete_tools = summary.incomplete;
  row.tools = summary.tools;
  row.measured_tool_calls = summary.tools.reduce((sum, tool) => sum + tool.measured_calls, 0);
  row.late_tool_results = calls.filter((call) => row.end_line !== null && call.result_line_number !== null && call.result_line_number > row.end_line).length;
  if (row.duration_ms === null || row.started_at === null || row.ended_at === null) return;
  const start = Date.parse(row.started_at);
  const end = Date.parse(row.ended_at);
  const intervals: Array<[number, number]> = [];
  let boundedCalls = 0;
  for (const call of calls) {
    if (call.duration_ms === null || call.timestamp === null || call.completed_at === null) continue;
    const callStart = Date.parse(call.timestamp);
    const callEnd = Date.parse(call.completed_at);
    if (callStart >= start && callEnd <= end && call.result_line_number !== null && call.result_line_number <= row.end_line!) boundedCalls++;
    // Keep only the part observed inside the recorded turn envelope.
    if (callStart <= end && callEnd >= start) intervals.push([Math.max(start, callStart), Math.min(end, callEnd)]);
  }
  if (intervals.length > 0 || calls.length === 0) {
    const stats = intervalStats(intervals);
    row.tool_time_ms = stats.duration;
    row.peak_parallel_tools = stats.peak;
  }
  row.tool_time_complete = !sourceHasGaps && !state.ambiguousBoundary && row.ambiguous_events === 0
    && row.orphan_outputs === 0 && boundedCalls === calls.length;
  if (row.tool_time_complete && row.tool_time_ms !== null) row.other_time_ms = row.duration_ms - row.tool_time_ms;
}

function integer(value: number | undefined, fallback: number, min: number, max: number, flag: string): number {
  if (value === undefined) return fallback;
  if (!Number.isSafeInteger(value) || value < min || value > max) throw new Error(`Invalid ${flag}: expected an integer between ${min} and ${max}.`);
  return value;
}

export async function buildSessionTurns(options: SessionTurnsOptions): Promise<SessionTurnsReport> {
  const limit = integer(options.limit, 20, 1, 1000, '--limit');
  const offset = integer(options.offset, 0, 0, Number.MAX_SAFE_INTEGER, '--offset');
  const minDuration = options.minDurationMs === undefined ? null
    : integer(options.minDurationMs, 0, 0, Number.MAX_SAFE_INTEGER, '--min-duration');
  const sort = options.sort ?? 'chronological';
  if (!['chronological', 'duration', 'tools', 'failures'].includes(sort)) throw new Error('Invalid --sort.');
  if (options.status !== undefined && !['completed', 'aborted', 'incomplete'].includes(options.status)) throw new Error('Invalid --status.');
  if (options.turn !== undefined && !options.turn.trim()) throw new Error('Invalid --turn: expected a nonempty turn id.');
  const timeline = await readSessionTimeline(options);
  const diagnostics: SessionTurnsReport['diagnostics'] = {
    ...timeline.diagnostics, duplicate_turn_starts: 0, unmatched_turn_ends: 0, ambiguous_turn_ends: 0,
    reversed_turn_timestamps: 0, unassigned_tool_calls: 0, unassigned_compactions: 0, unassigned_outputs: 0,
  };
  const states: TurnState[] = [];
  const active = new Set<TurnState>();
  const byId = new Map<string, Set<TurnState>>();
  for (const event of timeline.events) {
    if (event.kind === 'turn_start') {
      // Retire any still-active turns: a Codex thread runs one turn at a time.
      // Keep them in states and byId for late ends, but mark incomplete with ambiguous boundary.
      for (const state of active) {
        state.row.status = 'incomplete';
        state.ambiguousBoundary = true;
      }
      active.clear();
      const state: TurnState = {
        calls: [], ambiguousBoundary: false,
        row: {
          index: states.length + 1, turn_id: event.turn_id, status: 'incomplete',
          start_line: event.line_number, end_line: null, started_at: event.timestamp, ended_at: null, duration_ms: null,
          tool_calls: 0, completed_tools: 0, failed_tools: 0, incomplete_tools: 0, compactions: 0, orphan_outputs: 0,
          measured_tool_calls: 0, late_tool_results: 0, ambiguous_events: 0,
          tool_time_ms: null, tool_time_complete: false, other_time_ms: null, peak_parallel_tools: null, tools: [],
        },
      };
      if (event.turn_id !== null) {
        const matches = byId.get(event.turn_id) ?? new Set<TurnState>();
        if (matches.size > 0) {
          diagnostics.duplicate_turn_starts++;
          state.ambiguousBoundary = true;
          for (const match of matches) match.ambiguousBoundary = true;
        }
        matches.add(state);
        byId.set(event.turn_id, matches);
      }
      states.push(state);
      active.add(state);
    } else if (event.kind === 'turn_complete' || event.kind === 'turn_aborted') {
      // A missing end ID can close a sole active turn. An explicit mismatching ID cannot.
      const matches = event.turn_id === null ? active : byId.get(event.turn_id) ?? new Set<TurnState>();
      if (matches.size !== 1) {
        if (matches.size === 0) {
          diagnostics.unmatched_turn_ends++;
          // A missing start within an open turn makes its event coverage uncertain.
          for (const state of active) state.ambiguousBoundary = true;
        }
        else {
          diagnostics.ambiguous_turn_ends++;
          for (const match of matches) match.ambiguousBoundary = true;
        }
        continue;
      }
      const state = matches.values().next().value!;
      const row = state.row;
      row.status = event.kind === 'turn_complete' ? 'completed' : 'aborted';
      row.end_line = event.line_number;
      row.ended_at = event.timestamp;
      if (row.started_at !== null && row.ended_at !== null) {
        const duration = Date.parse(row.ended_at) - Date.parse(row.started_at);
        if (duration >= 0) row.duration_ms = duration;
        else diagnostics.reversed_turn_timestamps++;
      }
      active.delete(state);
      if (row.turn_id !== null) {
        const sameId = byId.get(row.turn_id)!;
        sameId.delete(state);
        if (sameId.size === 0) byId.delete(row.turn_id);
      }
    } else {
      if (active.size !== 1) {
        if (event.kind === 'tool') diagnostics.unassigned_tool_calls++;
        else if (event.kind === 'compaction') diagnostics.unassigned_compactions++;
        else diagnostics.unassigned_outputs++;
        for (const state of active) state.row.ambiguous_events++;
        continue;
      }
      const state = active.values().next().value!;
      if (event.kind === 'tool') state.calls.push(event);
      else if (event.kind === 'compaction') state.row.compactions++;
      else state.row.orphan_outputs++;
    }
  }
  const sourceHasGaps = Object.values(timeline.diagnostics).some((count) => count > 0);
  for (const state of states) finishMeasurements(state, sourceHasGaps);
  const turns = states.map((state) => state.row);
  const selected = turns.filter((turn) => (options.status === undefined || turn.status === options.status)
    && (options.turn === undefined || turn.turn_id === options.turn)
    && (minDuration === null || (turn.duration_ms !== null && turn.duration_ms >= minDuration)));
  selected.sort((a, b) => {
    if (sort === 'duration' && a.duration_ms !== b.duration_ms) return (b.duration_ms ?? -1) - (a.duration_ms ?? -1);
    if (sort === 'tools' && a.tool_calls !== b.tool_calls) return b.tool_calls - a.tool_calls;
    if (sort === 'failures' && a.failed_tools !== b.failed_tools) return b.failed_tools - a.failed_tools;
    return a.index - b.index;
  });
  const page = selected.slice(offset, offset + limit);
  return {
    schema_version: 1, session_id: timeline.session_id, archived: timeline.archived, privacy: timeline.privacy,
    summary: {
      turns: turns.length, completed: turns.filter((turn) => turn.status === 'completed').length,
      aborted: turns.filter((turn) => turn.status === 'aborted').length,
      incomplete: turns.filter((turn) => turn.status === 'incomplete').length,
      measured_turns: turns.filter((turn) => turn.duration_ms !== null).length,
      fully_measured_turns: turns.filter((turn) => turn.tool_time_complete).length,
      tool_calls: timeline.summary.tool_calls, assigned_tool_calls: turns.reduce((sum, turn) => sum + turn.tool_calls, 0),
      failed_tools: timeline.summary.failed, compactions: timeline.summary.compactions,
    },
    diagnostics,
    selection: {
      turn: options.turn ?? null, status: options.status ?? null, min_duration_ms: minDuration,
      sort, offset, limit, matched_turns: selected.length, has_more: offset + page.length < selected.length,
    },
    turns: page,
  };
}
