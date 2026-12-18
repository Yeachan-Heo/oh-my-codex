# oh-my-codex v0.24.17

Original target date: 2026-12-18

## Highlights

- **HUD watch ownership resolves verified session aliases:** HUD watch mode now resolves a verified native session alias to its canonical session owner when leader pane ownership mismatches, keeping reused same-leader HUD panes alive and using the canonical owner id for leader-owner probes, hook health, mutation authority, and repair children (#4711).
- **Setup refreshes pristine legacy AGENTS.md without a baseline:** Setup refresh now recognizes a pristine legacy `AGENTS.md` with no ownership record when generated non-model guidance matches a known template rendering and the model table matches a known generated table shape, refreshing on upstream changes across legacy, plugin-default, and plugin-merge paths instead of reporting a false local-edit conflict (#4712).
- **Model-table-only legacy AGENTS.md edits are preserved and flagged:** Recordless legacy `AGENTS.md` files containing only an `OMX:MODELS` block no longer have local edits silently overwritten during setup refresh and now report `legacy-guidance-unverified` in `omx guidance inspect`, while older or hand-migrated table shapes remain refreshable (#4713).

## Versioning

Patch bump from `0.24.16` to `0.24.17` per owner directives 2026-12-16. Included PRs: #4711, #4712, #4713. All are fixes to existing HUD watch ownership, setup legacy AGENTS.md refresh, and guidance inspect behavior without a new configuration source, new CLI surface, or new file/section, so this is a patch release.

## Compatibility

No migration steps. Run `omx update` to upgrade.

## Verification

Dev CI passed for candidate `4320a30169d04a36dd1ef24df318dfe9f1477b4a` (3 merged fixes: #4711, #4712, #4713); `release/0.24.17` carries that dev candidate via two-parent merge on top of `main` `d5dcc40b58bb2ebcf0d1a5dc7e9c88669bde7822` (v0.24.16). Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.24.17.md`.

## Contributors

Thanks to @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.24.16...v0.24.17
