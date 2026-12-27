# oh-my-codex v0.31.5

Original target date: 2026-12-27

## Highlights

- **Fallback auto-nudge revalidates HUD state before nudging:** the notify fallback watcher now re-reads `hud-state.json` immediately before its side-effecting fallback auto-nudge when the tick was seeded with the shared cycle snapshot, skipping the nudge with `hud_state_changed` when a leader completes a turn during the leader nudge tick while still nudging genuinely stalled turns (#4997; #4326).

## Fixes

- The notify fallback watcher's fallback auto-nudge tick now re-reads scoped `hud-state.json` once immediately before the side-effecting `maybeAutoNudge()` call when the tick was seeded with the shared cycle HUD snapshot; if the HUD state is missing or its `last_turn_at`/`turn_count` changed during the leader nudge tick, it sets `hud_state_changed` and returns without nudging, while an unchanged stalled turn is still nudged once per eligible signature. The regression suite covers both a leader turn completing during the leader nudge tick and the positive control that still auto-nudges a stalled turn (#4997; #4326).

## Compatibility notes

- No breaking changes to existing configuration schemas, hooks, or CLI command syntax.
- When the fallback auto-nudge tick receives a shared cycle HUD snapshot, the watcher performs one additional scoped `hud-state.json` read immediately before `maybeAutoNudge()`; missing or changed `last_turn_at`/`turn_count` records `hud_state_changed` and skips the nudge, while unchanged stalled turns keep the existing nudge behavior (#4997).

## Versioning rationale

Patch bump from `0.31.4` to `0.31.5` per owner directives 2026-12-16 (decide version from actual change content, not the conventional-commit prefix). Included PR: #4997 only. It is a bug fix that revalidates HUD state before the notify fallback watcher's side-effecting auto-nudge and adds regression tests without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability, so this is a patch release rather than a minor release.

## Merged PR inventory

- [#4997](https://github.com/Yeachan-Heo/oh-my-codex/pull/4997) fix(watcher): revalidate hud-state before auto-nudge (#4326) (@Yeachan-Heo)

## Verification

`release/v0.31.5` carries `dev` `e3e4808662df3b7106bea20b5ac6c618ac46fcb8` (PR #4997) merged with `main` `d89c13c48702f48ea4a10263477cb1a6d7e9368c` (the merged `v0.31.4` release PR #4998) from `v0.31.4` (`d89c13c48702f48ea4a10263477cb1a6d7e9368c`). Version sync is checked with `node dist/scripts/check-version-sync.js --tag v0.31.5`, and `RELEASE_BODY.md` carries the v0.31.5 heading validated by `generate-release-body`. Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.31.5.md`.

## Contributors

Thanks to Bellman.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.31.4...v0.31.5
