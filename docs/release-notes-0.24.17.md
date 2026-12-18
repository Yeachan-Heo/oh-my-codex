# oh-my-codex v0.24.17

Original target date: 2026-12-18

## Highlights

- **HUD watch ownership resolves verified session aliases:** HUD watch mode now resolves a verified native session alias to its canonical session owner when the leader pane ownership check mismatches. After a same-leader HUD tagged with an alias is reused at launch, the watcher no longer closes the pane it just reused; it keeps using the canonical owner id for leader-owner probes, hook health, mutation authority, and repair children while still matching the HUD pane's own alias tag for layout assessment (#4711).
- **Setup refreshes pristine legacy AGENTS.md without a baseline:** Setup refresh now recognizes a pristine legacy `AGENTS.md` with no ownership record when the generated non-model guidance matches a known template rendering and the model table matches a known generated table shape. Upstream changes such as a Team mode change refresh instead of reporting a false local-edit conflict, across legacy, plugin-default, and plugin-merge setup paths, while edited model tables and unverified external policy projections still conflict (#4712).
- **Model-table-only legacy AGENTS.md edits are preserved and flagged:** Recordless legacy `AGENTS.md` files containing only an `OMX:MODELS` block are now compared through the shared change plan, so setup no longer silently overwrites local edits inside current-schema model-table-only blocks and `omx guidance inspect` reports the existing `legacy-guidance-unverified` warning, while older or hand-migrated table shapes remain refreshable (#4713).

## Fixes / compatibility notes

- Run `omx update` to upgrade.
- No dependency changes in this release.

## Versioning rationale

Patch bump from `0.24.16` to `0.24.17` per owner directives 2026-12-16. Included PRs: #4711, #4712, #4713. All are fixes to existing HUD watch ownership, setup legacy AGENTS.md refresh, and guidance inspect behavior without a new configuration source, new CLI surface, or new file/section, so this is a patch release.

## Merged PR inventory

- [#4711](https://github.com/Yeachan-Heo/oh-my-codex/pull/4711) fix(hud): resolve verified session aliases in watch ownership (#4326) (@Yeachan-Heo)
- [#4712](https://github.com/Yeachan-Heo/oh-my-codex/pull/4712) fix(setup): refresh pristine legacy AGENTS.md without a baseline (@Yeachan-Heo)
- [#4713](https://github.com/Yeachan-Heo/oh-my-codex/pull/4713) fix(guidance): preserve edited model-table-only AGENTS guidance without baseline (#4578) (@Yeachan-Heo)

Note: #4710 is the previous release PR for v0.24.16 and is excluded from this range.

## Validation

See [docs/qa/release-readiness-0.24.17.md](./qa/release-readiness-0.24.17.md).
