# oh-my-codex v0.24.11

Original target date: 2026-12-17

## Highlights

- **Uninstall preserves unverified policy projections:** uninstall now verifies an `OMX:USER-POLICY:PROJECTION` block against its external source when the AGENTS.md ownership baseline is missing, skipping removal when the source is unreadable or the projected copy differs instead of deleting the only copy of a local rule, while still removing pristine verified projections and their untouched generated file (#4687).
- **External policy projection matches target line endings:** projecting a multi-line external user policy source now normalizes the source line endings to the target AGENTS.md file's detected line ending before rendering the projection block, preventing mixed line endings while preserving the external source byte-for-byte (#4688).
- **HUD reconcile reaps sessionless leaderless owned panes:** reconciliation now reaps explicitly owned HUD panes that have neither a session identity nor a leader-pane assignment before HUD selection, matching launch-time cleanup and preventing duplicate HUD panes from accumulating (#4689).

## Versioning

Patch bump from `0.24.10` to `0.24.11` per owner directive 2026-12-16. Included PRs: #4687, #4688, #4689. All are fixes to existing uninstall, AGENTS guidance projection, and HUD reconcile surfaces without a new configuration or CLI surface, so this is a patch release.

## Compatibility

No migration steps. Run `omx update` to upgrade.

## Verification

Dev CI passed for candidate `f0c48c4c20d929dbea5edcfaafc89fea323e7491` (3 merged fixes: #4687, #4688, #4689); `release/0.24.11` carries that dev candidate via two-parent merge on top of `main` `8360f43aa37c168188dd5f0cd89c4b3c0964a1fc` (v0.24.10). Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.24.11.md`.

## Contributors

Thanks to @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.24.10...v0.24.11
