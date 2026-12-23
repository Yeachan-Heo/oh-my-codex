# oh-my-codex v0.28.2

Original target date: 2026-12-23

## Changed

- Progressive guidance static measurement for #4524 / epic #4578 slice S6 is rebased onto current `dev` after template compaction and native `SessionStart` session-context delivery, updating `scripts/progressive-guidance/RESULTS.md`, `scripts/progressive-guidance/measure.mjs`, and its tests (#4821).

## Fixed

- Direct tmux argv encoding now preserves a trailing `;` separator for `team set-buffer` payloads as well as `send-keys` literal payloads, including payloads already ending in literal backslashes (#4822; #4330).
- The notify fallback watcher now rate-limits delivery-store compaction to at most once per hour per process instead of compacting on every watcher cycle, while preserving the existing compaction error event log (#4824; #4326).
- Managed-digest stripping now removes a preceding blank line only when a standalone policy block without a trailing blank is the final content, so earlier blank lines are preserved when more content follows (#4825; #4523).
- `omx guidance inspect --profile worker` now emits an `instruction-override` note when `OMX_MODEL_INSTRUCTIONS_FILE` is set and `OMX_BYPASS_DEFAULT_SYSTEM_PROMPT` is not `0`, warning that the explicit override target was not inspected (#4826; #4578).

## Compatibility notes

- No changes to configuration, CLI surface, hooks, or persisted state.

## Versioning rationale

Patch bump from `0.28.1` to `0.28.2` per owner directives 2026-12-16 (decide version from actual change content, not conventional-commit prefix). Included PRs: #4821, #4822, #4824, #4825, #4826. All fix existing behavior or rebase measurement documentation without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

## Merged PR inventory

- [#4821](https://github.com/Yeachan-Heo/oh-my-codex/pull/4821) docs(guidance): rebase progressive-loading measurement onto dev (@Yeachan-Heo)
- [#4822](https://github.com/Yeachan-Heo/oh-my-codex/pull/4822) fix(notify-hook): preserve trailing tmux separators in team set-buffer (@Yeachan-Heo)
- [#4824](https://github.com/Yeachan-Heo/oh-my-codex/pull/4824) fix(watcher): rate-limit delivery-store compaction (@Yeachan-Heo)
- [#4825](https://github.com/Yeachan-Heo/oh-my-codex/pull/4825) fix(guidance): ignore policy blocks without trailing blank in managed digest (@Yeachan-Heo)
- [#4826](https://github.com/Yeachan-Heo/oh-my-codex/pull/4826) fix(guidance): flag active Team worker instruction override (@Yeachan-Heo)

## Validation

See [docs/qa/release-readiness-0.28.2.md](./qa/release-readiness-0.28.2.md).
