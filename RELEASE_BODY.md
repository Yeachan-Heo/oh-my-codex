# oh-my-codex v0.29.1

Original target date: 2026-12-25

## Highlights

- **Align progressive baseline with measured sources:** the progressive-guidance baseline now cites the measured source revision and includes `src/scripts/codex-native-hook.ts` in the measured sources (#4925; #4524).
- **Withhold shared context from Team workers:** session-context guidance now clarifies that Team workers, like native subagents, do not automatically receive shared memory, priority notes, or wiki facts (#4926; #4863).
- **Cache already-nudged stalled HUD turns:** the notify fallback watcher now reuses the already-nudged result for a stalled HUD turn instead of repeating state and config reads on every idle tick (#4927; #4326).
- **Send one Enter after queue-first Tab:** queue-first notify-hook sends now press Enter once after the queued Tab when the leader is busy (#4928; #4330).
- **Preserve model-table edits when merging legacy AGENTS:** merging legacy AGENTS.md now treats mismatched legacy model tables as a conflict instead of overwriting local model-table edits (#4929; #4578).

## Versioning

Patch bump from `0.29.0` to `0.29.1` per owner directives (decide version from actual change content, not conventional-commit prefix). Included PRs: #4925, #4926, #4927, #4928, #4929. All five are fixes or compatible behavior improvements with no new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability, so this is a patch release.

## Compatibility

No breaking changes to existing configuration schemas, hooks, CLI commands, or runtime delivery behavior. Session-context guidance text changes to cover Team workers in addition to native subagents, and legacy AGENTS.md merges may now report a conflict instead of overwriting local model-table edits.

## Verification

`release/v0.29.1` carries `dev` `2aaab503ab3ce9fc98262cd39d2a62d4cc40bd6d` (PRs #4925, #4926, #4927, #4928, #4929) merged on top of `main` `bb183fb2c5e21cd7d79416c6de0693ac7282f6b3` (v0.29.0). Version sync is checked with `node dist/scripts/check-version-sync.js --tag v0.29.1`, and `RELEASE_BODY.md` carries the v0.29.1 heading validated by `generate-release-body`. Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.29.1.md`.

## Contributors

Thanks to Bellman.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.29.0...v0.29.1
