# oh-my-codex v0.23.2

Original target date: 2026-12-16

## Highlights

- Guidance classification respects `allowMultipleManagedRegions` for worker guidance, so multiple complete OMX:AGENTS regions no longer report a spurious duplicate-delimiter error and inspect reports `omx-managed-block` (#4626).
- Setup preserves the existing AGENTS.md guidance baseline when content is unchanged, reporting invalid-record or scope-mismatch conflicts instead of silently rewriting the baseline, and backs up local edits before a forced refresh (#4627).
- HUD orphan reaping treats panes retained by `remain-on-exit` as dead, so orphaned HUD panes behind dead leaders are reaped (#4629).
- Managed-region and legacy digests mask policy markers inside fenced and indented Markdown code examples using the same mask as classification, so edits inside documented examples no longer bypass refresh conflict detection (#4630).
- Uninstall removes all verified managed and model-table AGENTS.md sections while preserving surrounding user content and unowned policy blocks (#4631).
- Team HUD spawns forward all configured root overrides (`OMX_ROOT`, `OMX_STATE_ROOT`, `OMX_TEAM_STATE_ROOT`) instead of only `OMX_ROOT` (#4632).

## Compatibility

No migration steps. Run `omx update` to upgrade.

## Verification

Dev CI passed for candidate `aac36bdfdcc332a8bb70bfe9907b1098b3a40503`; `release/0.23.2` merges `dev` `aac36bdfdcc332a8bb70bfe9907b1098b3a40503` (includes #4626, #4627, #4628, #4629, #4630, #4631, and #4632) for the eventual merge into `main` `f906766d8bda7e237fb83595a55bd181d9fc3039`. Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.23.2.md`.

## Contributors

Thanks to @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.23.1...v0.23.2
