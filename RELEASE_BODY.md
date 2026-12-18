# oh-my-codex v0.24.12

Original target date: 2026-12-18

## Highlights

- **Uninstall preserves CRLF in retained policy blocks:** standalone `AGENTS.md` uninstall now detects the file's line ending from its first line break and uses it for separators and the trailing newline when retaining inline `USER:OMX:POLICY` blocks, preventing mixed line endings in CRLF files while keeping existing LF behavior (#4691).
- **HUD reconcile reaps dead-leader orphan panes:** reconciliation now treats an explicitly owned sessionless HUD as an orphan when its recorded leader pane is absent from the current window's live non-HUD panes, preventing a dead-leader HUD strip from stacking alongside a fresh HUD (#4693).
- **Doctor warns on unverified external policy projections:** `omx doctor` now validates the user external policy source and compares an unbaselined projected copy against it, reporting an `unverified-projection` warning without echoing policy text instead of `[OK]` when the projection differs or the source is invalid (#4692).

## Versioning

Patch bump from `0.24.11` to `0.24.12` per owner directive 2026-12-16. Included PRs: #4691, #4692, #4693. All are fixes to existing uninstall, doctor, and HUD reconcile surfaces without a new configuration or CLI surface, so this is a patch release.

## Compatibility

No migration steps. Run `omx update` to upgrade.

## Verification

Dev CI passed for candidate `6627500725592a9a35cea6fdf78d9749cbd1760b` (3 merged fixes: #4691, #4692, #4693); `release/0.24.12` carries that dev candidate via two-parent merge on top of `main` `c1ada94ed844e7da6de6281939f9789e2c0b7bc1` (v0.24.11). Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.24.12.md`.

## Contributors

Thanks to @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.24.11...v0.24.12
