# oh-my-codex v0.24.3

Original target date: 2026-12-17

## Highlights

- Inside-tmux HUD launches reap stale-session HUD panes on the current leader pane before choosing a keeper, matching the explicit `omx hud --tmux` launch path so a HUD left by a previous session no longer survives beside a new split (#4650).
- Setup refresh strips a stale `OMX:USER-POLICY:PROJECTION` block from the refresh base before applying merges or model-table updates when `$CODEX_HOME/omx/user-policy.md` is removed, so the external source stays the single policy source (#4651).
- Setup treats local edits in an OMX-managed legacy AGENTS.md file without an ownership baseline as an `unverified-legacy` conflict instead of overwriting them, preserving the edited file and producing a conflict backup (#4652).

## Versioning

Patch bump from `0.24.2` to `0.24.3` per owner directive 2026-12-16. Included PRs: #4650, #4651, #4652. All are user-facing fixes without a new capability surface, so this is a patch release.

## Compatibility

No migration steps. Run `omx update` to upgrade.

## Verification

Dev CI passed for candidate `b639377d424441398bcd2b2d873fdac334488920` (3 merged fixes: #4650, #4651, #4652); `release/0.24.3` carries that dev candidate via two-parent merge `a8046a6d5cd85729c5ee29a56549f9981d8d1028` on top of `main` `8d952dd00562d8f2d1b41b83002511774e44e8b7` (v0.24.2). Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.24.3.md`.

## Contributors

Thanks to @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.24.2...v0.24.3
