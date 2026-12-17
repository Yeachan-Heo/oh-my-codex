# oh-my-codex v0.24.5

Original target date: 2026-12-17

## Highlights

- Uninstall preserves the `agents-guidance.json` AGENTS.md ownership baseline when purging the `.omx/` cache directory, so the baseline survives uninstall (#4660).
- Merging AGENTS guidance preserves CRLF user text in existing AGENTS.md content instead of normalizing it to LF (#4662).
- HUD pane owner parsing strips the exact generated bash/zsh rc-source wrapper emitted when `OMX_TMUX_SOURCE_SHELL_RC=1`, including nested shell `-c` arguments, so owned HUD panes remain matched by reconcile and reaping (#4663).

## Versioning

Patch bump from `0.24.4` to `0.24.5` per owner directive 2026-12-16. Included PRs: #4660, #4662, #4663. All are user-facing fixes without a new capability surface, so this is a patch release.

## Compatibility

No migration steps. Run `omx update` to upgrade.

## Verification

Dev CI passed for candidate `c45f2f6a8c6c12761a50e1c4902e0d3c6fc425f7` (3 merged fixes: #4660, #4662, #4663); `release/0.24.5` carries that dev candidate via two-parent merge on top of `main` `956dc5577` (v0.24.4). Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.24.5.md`.

## Contributors

Thanks to @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.24.4...v0.24.5
