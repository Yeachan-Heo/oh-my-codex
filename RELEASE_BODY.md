# oh-my-codex v0.24.14

Original target date: 2026-12-18

## Highlights

- **Notify hook recognizes selected state root:** the non-OMX project guard now also checks the selected state directory from `getBaseStateDir(cwd)` when `OMX_ROOT` or `OMX_STATE_ROOT` points away from the checkout, so root-isolated sessions with valid state update `hud-state.json` and `metrics.json` under the selected root while unmanaged projects remain skipped (#4699).
- **AGENTS.md refresh preserves policy placement on content changes:** `preserveUserOmxPolicyBlocks` now anchors `USER:OMX:POLICY` blocks to their nearest unchanged generated line (previous line first, then following line) when regenerated content differs, keeping exact block bytes and original order instead of appending to the end, and falls back to append only when no anchor exists (#4700).
- **Uninstall skips unverified legacy AGENTS.md:** uninstall now preserves recordless legacy managed/generated `AGENTS.md` content with `unverified-legacy` unless it matches a known pristine template rendering after removing user policy blocks, projections, and variable model cells, avoiding loss of local edits without an ownership baseline (#4701).

## Versioning

Patch bump from `0.24.13` to `0.24.14` per owner directive 2026-12-16. Included PRs: #4699, #4700, #4701. All are fixes to existing notify-hook guard, AGENTS.md guidance refresh, and uninstall ownership behavior without a new configuration or CLI surface, so this is a patch release.

## Compatibility

No migration steps. Run `omx update` to upgrade.

## Verification

Dev CI passed for candidate `520f4a82ad8270af4a269ba5342b048fca62c373` (3 merged fixes: #4699, #4700, #4701); `release/0.24.14` carries that dev candidate via two-parent merge on top of `main` `cd283d88b06ba021d8c070bdd0c7ca1405613529` (v0.24.13). Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.24.14.md`.

## Contributors

Thanks to @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.24.13...v0.24.14
