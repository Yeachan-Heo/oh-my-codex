# oh-my-codex v0.26.1

Original target date: 2026-12-19

## Highlights

- **Team worker Stop replay loop fix:** The Codex native Stop hook now suppresses identical `in_progress` team worker Stop replays, including same-turn replays, while continuing to re-block fresh turns and task-state changes. Live task progress is tracked per session with a turn-aware signature, stale progress is cleared once the live-task guard no longer applies, and repeated unchanged fresh turns escalate to the team leader after the third attempt (#4760).

## Fixes / compatibility notes

- Run `omx update` to upgrade.
- No dependency changes in this release.
- Existing team worker Stop hook behavior for terminal runs, blocked tasks, and changed task state is preserved.

## Versioning rationale

Patch bump from `0.26.0` to `0.26.1` per owner directives 2026-12-16. Included PR: #4760. It only hardens Stop hook replay suppression and escalation behavior; there is no new user-facing capability, configuration source, CLI surface, or file/section, so this is a patch release.

## Merged PR inventory

- [#4760](https://github.com/Yeachan-Heo/oh-my-codex/pull/4760) fix(hooks): suppress in_progress team worker Stop replay loops (@Yeachan-Heo)

Note: #4759 is the previous release PR for v0.26.0 and is excluded from this range.

## Validation

See [docs/qa/release-readiness-0.26.1.md](./qa/release-readiness-0.26.1.md).
