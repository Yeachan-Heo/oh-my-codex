# oh-my-codex v0.29.1

Original target date: 2026-12-25

## Fixed

- The progressive-guidance baseline now cites the measured source revision and includes `src/scripts/codex-native-hook.ts` in the measured sources (#4925; #4524).
- Session-context guidance now withholds shared memory, priority notes, and wiki context from Team workers as well as native subagents (#4926; #4863).
- The notify fallback watcher now caches the already-nudged result for stalled HUD turns instead of repeating state and config reads on every idle tick (#4927; #4326).
- Queue-first notify-hook sends now press Enter once after the queued Tab when the leader is busy (#4928; #4330).
- Merging legacy AGENTS.md now preserves local model-table edits by treating mismatched legacy model tables as a conflict instead of overwriting them (#4929; #4578).

## Compatibility notes

- No breaking changes to existing configuration, CLI commands, hooks, or runtime delivery behavior.
- Session-context guidance text now also covers Team workers, and legacy AGENTS.md merges may now report a conflict instead of overwriting local model-table edits.

## Versioning rationale

Patch bump from `0.29.0` to `0.29.1` per owner directives (decide version from actual change content, not conventional-commit prefix). Included PRs: #4925, #4926, #4927, #4928, #4929. All five are fixes or compatible behavior improvements with no new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability, so this is a patch release rather than a minor release.

## Merged PR inventory

- [#4925](https://github.com/Yeachan-Heo/oh-my-codex/pull/4925) fix(guidance): align progressive baseline revision with measured sources (#4524) (@Bellman)
- [#4926](https://github.com/Yeachan-Heo/oh-my-codex/pull/4926) fix(session-context): withhold shared context from Team workers (#4863) (@Bellman)
- [#4927](https://github.com/Yeachan-Heo/oh-my-codex/pull/4927) fix(watcher): cache already-nudged stalled HUD turns (#4326) (@Bellman)
- [#4928](https://github.com/Yeachan-Heo/oh-my-codex/pull/4928) fix(notify-hook): send one Enter after queue-first Tab (#4330) (@Bellman)
- [#4929](https://github.com/Yeachan-Heo/oh-my-codex/pull/4929) fix(guidance): preserve model-table edits when merging legacy AGENTS (#4578) (@Bellman)

## Validation

See [docs/qa/release-readiness-0.29.1.md](./qa/release-readiness-0.29.1.md).
