# Profile session turns

`omx session turns <session-id>` groups recorded execution into turns so you can
find a slow or interrupted part of a conversation without reading every timeline
event. It reports turn duration, tool outcomes, compactions, and how much elapsed
time is covered by tools started during that turn. It does not run a model or
modify session history, pointers, or locks.

```bash
omx session turns <session-id>
omx session turns <session-id> --sort duration --limit 5
omx session turns <session-id> --sort failures
omx session turns <session-id> --status aborted
omx session turns <session-id> --turn <turn-id> --json
omx session turns <session-id> --json --output turns.json
```

Find a session ID with `omx session search`. Selection follows
[session timeline](./session-timeline.md): exact IDs take precedence, otherwise
use a unique prefix. Active and archived histories are discovered across the
same Codex homes. `--codex-home <path>` restricts selection to one home. Missing
or ambiguous transcripts fail instead of silently selecting a source.

## Turn boundaries and ownership

Each recorded `task_started` event creates a turn with a stable, one-based
`index` and a source `start_line`. `task_complete` and `turn_aborted` pair with an
outstanding start by exact turn ID. Sequential ID reuse creates distinct rows;
`--turn` returns every row with that exact ID. A terminal event without an ID
closes a turn only when exactly one start is outstanding. An explicit mismatching
ID never closes a different turn, including an anonymous one.

| Status | Evidence |
| --- | --- |
| `completed` | A uniquely matched `task_complete` was recorded |
| `aborted` | A uniquely matched `turn_aborted` was recorded |
| `incomplete` | No unique terminal boundary was found |

Completed is not proof of successful work; incomplete is not proof that a turn
is still running. Missing starts are counted as unmatched ends, not invented
turns. Conversation messages do not create boundaries. Two outstanding starts
with the same ID remain ambiguous; an end does not arbitrarily choose one.
Such starts remain outstanding for the rest of the inspected history.

A tool belongs to the sole outstanding turn at the tool call's source line.
Compactions and orphan results use the same rule. Events outside turns, or while
multiple turns are outstanding, remain unassigned and appear in diagnostics.
Ambiguous events are also counted on each affected turn. The report preserves
the accounting identity:

```text
summary.tool_calls = summary.assigned_tool_calls + diagnostics.unassigned_tool_calls
```

Tool results are paired by the existing timeline parser, including interleaved
calls, custom tools, and MCP lifecycle results. Their eventual outcomes stay
with the starting turn, even if the result arrives after that turn ends.
`late_tool_results` counts results whose source line follows the turn's end line.
Names and namespaces remain distinct in each turn's tool breakdown.

## Measuring elapsed time

`duration_ms` is the difference between valid, ordered start/end timestamps.
Missing, invalid, or reversed timestamps produce `null`. Incomplete turns have
no inferred end timestamp, even when the session contains later activity.

`tool_time_ms` merges measured intervals for tools started in the turn, clipped
to the turn's timestamp envelope. Parallel calls are counted once:

```text
Turn:       0 -------------------------------- 10 seconds
Tool A:        1 ------------ 5
Tool B:            2 ------------ 6
Tool union:    1 ---------------- 6  = 5 seconds
Per-tool sums: 4 + 4                 = 8 seconds
Other elapsed: 10 - 5                = 5 seconds (only with complete coverage)
```

The per-tool `total_duration_ms` field retains the sum of call durations, so it
can exceed `tool_time_ms`. `peak_parallel_tools` is the largest number of
simultaneous positive-duration measured intervals inside the turn. Adjacent
end/start timestamps do not overlap, and instantaneous zero-duration calls add
neither occupied time nor concurrency.

`tool_time_complete` is true only when the turn has a valid elapsed duration,
every attributed call is measured and fully within the turn's timestamp and
source-line boundaries, there are no ambiguous boundaries/events or orphan
outputs or unmatched terminal boundaries inside the turn, and the underlying
timeline has no read/pairing gaps.
This is coverage of supported recorded events, not proof that every operation
was logged. An invalid source record makes coverage conservative for all turns.

When coverage is complete, `other_time_ms` is turn duration minus tool time.
Otherwise it is `null`, and any known `tool_time_ms` is only a lower bound.
If calls exist but none has an interval inside a known turn envelope, tool time
and peak concurrency are unknown. A measured turn with no attributed calls has
zero measured tool time. These distinctions preserve a real zero versus an
absent measurement.

Other elapsed time is not CPU, model, reasoning, or idle time. It can include
scheduling, logging delay, unsupported or unrecorded operations, and tools
started in an earlier turn. A late result's interval is clipped in its starting
turn; it is not reattributed to a later turn. Reports describe the inspected
history, and actively written histories may become more complete on a later run.

## Filters, sorting, and pagination

| Option | Values/default |
| --- | --- |
| `--turn` | Exact, case-sensitive turn ID |
| `--status` | `completed`, `aborted`, `incomplete` |
| `--sort` | `chronological` (default), `duration`, `tools`, `failures` |
| `--min-duration` | Inclusive non-negative milliseconds; unknown durations excluded |
| `--offset` | Non-negative matching-row offset; default `0` |
| `--limit` | `1`–`1000`; default `20` |

Chronological order follows start-line order even when timestamps are reversed.
Other sorts use descending turn duration, attributed tool count, or failed tool
count. Unknown durations come last, and ties preserve original turn order.
`index` stays stable under filters and sorting. `selection.matched_turns` and
`selection.has_more` describe the selected page. Whole-session `summary` and
`diagnostics` are computed before filtering or pagination, using the complete
timeline rather than the timeline command's event page.

## Diagnostics and output

In addition to the timeline's malformed-record, invalid-timestamp,
reversed-tool-timestamp, and ambiguous-call-ID counters, the report includes:

- `duplicate_turn_starts`: additional starts sharing an outstanding non-null ID.
- `unmatched_turn_ends`: terminal boundaries without a matching start.
- `ambiguous_turn_ends`: terminal boundaries with multiple possible starts.
- `reversed_turn_timestamps`: uniquely matched ends earlier than their starts.
- `unassigned_tool_calls`, `unassigned_compactions`, `unassigned_outputs`: events
  whose owning turn cannot be uniquely identified.

The text report prints diagnostic counters when nonzero. `--json` emits a
versioned report (`schema_version: 1`) with session metadata, whole-session
summary, diagnostics, selection, and turn rows. All unknown numbers are JSON
`null`; a report without turn boundaries is valid and shows unassigned events.
Successful reports exit 0 even when they describe failures or missing evidence.
Invalid options, unresolved sessions, or read/write failures exit 1.

Without `--output`, the complete report is written to stdout before exit.
`--output` writes either format exclusively to a new file, with mode 0600 on
POSIX; existing files, source transcripts, and symlink destinations are never
overwritten. The saved-file confirmation goes to stderr.

Only metadata is retained: session/turn IDs, timestamps, source-line boundaries,
tool names/namespaces, counters, and diagnostics. Messages, instructions,
reasoning, arguments, outputs, call IDs, and transcript/project paths are not
included. Metadata labels are not anonymized. Human output removes terminal
control characters; JSON escapes and preserves original labels. Use
`omx session timeline` for individual calls or `omx session export` for text.
