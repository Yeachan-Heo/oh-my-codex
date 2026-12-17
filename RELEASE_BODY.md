# oh-my-codex v0.24.7

Original target date: 2026-12-17

## Highlights

- **Uninstall clears stale AGENTS guidance baseline:** uninstall removes the stale AGENTS guidance ownership baseline after an interrupted rewrite (#4670).
- **Guidance refresh preserves edited legacy model tables:** refreshing guidance without an ownership baseline keeps edited legacy AGENTS model tables instead of overwriting them (#4671).
- **HUD owner liveness matches verified session aliases:** owner liveness checks match verified session aliases, keeping owned HUD watchers tied to their session (#4672).

## Versioning

Patch bump from `0.24.6` to `0.24.7` per owner directive 2026-12-16. Included PRs: #4670, #4671, #4672. All are fixes to existing uninstall, guidance, and HUD surfaces without a new configuration or CLI surface, so this is a patch release.

## Compatibility

No migration steps. Run `omx update` to upgrade.

## Verification

Dev CI passed for candidate `c243ba21aea455efbe1c7af657abfbf6544c74a0` (3 merged fixes: #4670, #4671, #4672); `release/0.24.7` carries that dev candidate via two-parent merge on top of `main` `afc674312b36e19f6211fa85e0e7c447acf94ce4` (v0.24.6). Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.24.7.md`.

## Contributors

Thanks to @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.24.6...v0.24.7
