# oh-my-codex v0.31.7

Original target date: 2026-12-28

## Highlights

- **Update setup refresh defaults to user-scope plugin skills:** `omx update` setup refresh now defaults to `--scope user --plugin` when no saved setup choice exists, preserves saved scope and install-mode choices, keeps legacy user delivery during cross-folder refresh when an existing OMX-managed legacy user install is detected, and prefers a valid installed plugin cache over retained legacy `[OMX]` leftovers (#5016).

## Versioning

Patch bump from `0.31.6` to `0.31.7` per owner directives 2026-12-16 (decide version from actual change content, not the conventional-commit prefix). Included PRs: #5014, #5016. The release adjusts existing update setup-refresh defaults and install-mode detection (#5016) plus the dev sync/version bump (#5014). It does not add a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability, so this is a patch release rather than a minor release.

## Compatibility

No breaking changes to existing configuration schemas, hooks, or CLI command syntax. Saved setup preferences (`scope` and `installMode`) continue to drive refresh arguments unchanged. Refresh from a folder without saved setup preferences now uses `--scope user --plugin` unless an existing OMX-managed legacy user install is detected, in which case legacy user delivery is preserved; a valid installed plugin cache is preferred over retained legacy `[OMX]` leftovers (#5016).

## Merged PR inventory

- [#5014](https://github.com/Yeachan-Heo/oh-my-codex/pull/5014) chore(dev): sync dev with main v0.31.6 and bump base version to 0.31.7 (@Yeachan-Heo)
- [#5016](https://github.com/Yeachan-Heo/oh-my-codex/pull/5016) fix(update): default refresh to user-scope plugin skills (@iqdoctor)

## Verification

`release/v0.31.7` carries `dev` `b0800168e9bf1a0a2318627269fe5335d6f0552c` created from `origin/dev`; `main` `0dac11a9ad5c5eb39c6a5448ae5391ac13eaf3d8` (the merged `v0.31.6` release PR #5013) is already an ancestor of `dev` via PR #5014 merge `ab4a3de55d7bc848d18c5c156aadc2f9cc5c4b1a`. Version sync is checked with `node dist/scripts/check-version-sync.js --tag v0.31.7`, and `RELEASE_BODY.md` carries the v0.31.7 heading validated by `generate-release-body`. Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.31.7.md`.

## Contributors

Thanks to Bellman and @iqdoctor.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.31.6...v0.31.7
