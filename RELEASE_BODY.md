# oh-my-codex v0.26.1

Original target date: 2026-12-19

## Highlights

- **Team worker Stop replay loop fix:** The Codex native Stop hook now suppresses identical `in_progress` team worker Stop replays, including same-turn replays, while continuing to re-block fresh turns and task-state changes. Live task progress is tracked per session with a turn-aware signature, stale progress is cleared once the live-task guard no longer applies, and repeated unchanged fresh turns escalate to the team leader after the third attempt (#4760).

## Versioning

Patch bump from `0.26.0` to `0.26.1` per owner directives 2026-12-16. Included PR: #4760. It only hardens Stop hook replay suppression and escalation behavior; there is no new user-facing capability, configuration source, CLI surface, or file/section, so this is a patch release.

## Compatibility

No migration steps beyond running `omx update`. Existing team worker Stop hook behavior for terminal runs, blocked tasks, and changed task state is preserved.

## Verification

Dev CI passed for candidate `e9c91eb2` (run `50547486849`); `release/v0.26.1` carries dev `e9c91eb2` via two-parent merge on top of `main` `25dda948` (v0.26.0). Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.26.1.md`.

## Contributors

Thanks to @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.26.0...v0.26.1
