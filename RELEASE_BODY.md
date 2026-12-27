# oh-my-codex v0.31.5

Original target date: 2026-12-27

## Highlights

- **Fallback auto-nudge revalidates HUD state before nudging:** the notify fallback watcher now re-reads `hud-state.json` immediately before its side-effecting fallback auto-nudge when the tick was seeded with the shared cycle snapshot, skipping the nudge with `hud_state_changed` when a leader completes a turn during the leader nudge tick while still nudging genuinely stalled turns (#4997; #4326).

## Versioning

Patch bump from `0.31.4` to `0.31.5` per owner directives 2026-12-16 (decide version from actual change content, not the conventional-commit prefix). Included PRs: #4997. It is a fix: the notify fallback watcher revalidates the scoped HUD snapshot before auto-nudging so a leader turn completed mid-tick is not mistaken for a stalled turn, with regression tests for both the race and the positive control. It does not add a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability, so this is a patch release rather than a minor release.

## Compatibility

No breaking changes to existing configuration schemas, hooks, or CLI command syntax. When the fallback auto-nudge tick receives a shared cycle HUD snapshot, the watcher now performs one additional scoped `hud-state.json` read immediately before `maybeAutoNudge()`; missing or changed `last_turn_at`/`turn_count` records `hud_state_changed` and skips the nudge, while unchanged stalled turns keep the existing nudge behavior (#4997).

## Verification

`release/v0.31.5` carries `dev` `e3e4808662df3b7106bea20b5ac6c618ac46fcb8` (PR #4997) merged with `main` `d89c13c48702f48ea4a10263477cb1a6d7e9368c` (the merged `v0.31.4` release PR #4998) from `v0.31.4` (`d89c13c48702f48ea4a10263477cb1a6d7e9368c`). Version sync is checked with `node dist/scripts/check-version-sync.js --tag v0.31.5`, and `RELEASE_BODY.md` carries the v0.31.5 heading validated by `generate-release-body`. Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.31.5.md`.

## Contributors

Thanks to Bellman.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.31.4...v0.31.5
