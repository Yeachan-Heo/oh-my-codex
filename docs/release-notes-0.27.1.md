# oh-my-codex v0.27.1

Original target date: 2026-12-20

## Highlights

- **Session compare turn boundaries:** `omx session compare` now shares turn-boundary matching with `omx session turns`, so unrelated start and end IDs can no longer cancel each other out; unmatched, duplicate, ambiguous, and malformed turn boundaries are surfaced as assessment gaps while preserving the existing fallback for missing IDs and avoiding rescanning prior starts on each duplicate (#4773).
- **Session friction mirrored messages:** `omx session friction` now counts mirrored transcript messages once by matching legacy message events to response items in either order, preserving repeated requests, accounting for multipart messages and ordered images, and bounding pending fingerprints for older transcripts (#4774).
- **Session friction custom tools:** `omx session friction` now includes custom tool calls and outputs in existing tool rankings, ratio, and risk thresholds without exposing input or output bodies (#4775).
- **HUD native roster parent thread:** `SubagentStart` events that carry the spawning root or parent thread in `thread_id` no longer conflict with the child `agent_id`, so direct native subagent children (including Planner) are tracked and retained in the HUD native agent roster for that parent thread while foreign thread aliases remain rejected (#4776).

## Fixes / compatibility notes

- Run `omx update` to upgrade.
- No dependency changes in this release.
- No migration steps are required; session compare and friction reports keep their existing schema and assessment semantics, and strict subagent identity checks remain in place for untrusted or foreign aliases.

## Versioning rationale

Patch bump from `0.27.0` to `0.27.1` per owner directives 2026-12-16. Included PRs: #4773, #4774, #4775, #4776. All four are fixes to existing session compare, session friction, and HUD/native-hook behavior with no new user-facing capability, configuration source, CLI surface, or file/section, so this is a patch release.

## Merged PR inventory

- [#4773](https://github.com/Yeachan-Heo/oh-my-codex/pull/4773) fix(session): detect unmatched turn boundaries in regression comparisons (@shenyankm)
- [#4774](https://github.com/Yeachan-Heo/oh-my-codex/pull/4774) fix(session): count mirrored messages once in friction reports (@shenyankm)
- [#4775](https://github.com/Yeachan-Heo/oh-my-codex/pull/4775) fix(session): count custom tool calls and outputs in friction reports (@shenyankm)
- [#4776](https://github.com/Yeachan-Heo/oh-my-codex/pull/4776) fix(hud): retain native roster for SubagentStart parent thread_id (#4768) (@Yeachan-Heo)

Note: #4769 is the previous release PR for v0.27.0 and is excluded from this range.

## Validation

See [docs/qa/release-readiness-0.27.1.md](./qa/release-readiness-0.27.1.md).
