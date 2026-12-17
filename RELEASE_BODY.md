# oh-my-codex v0.24.9

Original target date: 2026-12-17

## Highlights

- **Setup rechecks AGENTS.md identity before refresh:** setup verifies the AGENTS.md file identity (device, inode, size, mode, mtime, ctime, and link count) in addition to content before backing up or replacing it, and preserves a file created after planning instead of overwriting it (#4679).
- **Team-enabled AGENTS refresh preserves inline policy:** repeated legacy setup refresh with Team mode enabled keeps inline `USER:OMX:POLICY` blocks intact, including on forced rewrites, and records the matching ownership baseline hash (#4680).
- **HUD reconcile repair preserves verified session aliases:** reconciliation now expands verified aliases from the canonical session binding before orphan/stale reaping and owner matching, keeping same-leader HUD panes tagged with a verified native Codex alias during watcher self-repair (#4681).

## Versioning

Patch bump from `0.24.8` to `0.24.9` per owner directive 2026-12-16. Included PRs: #4679, #4680, #4681. All are fixes to existing setup, AGENTS guidance, and HUD reconciliation surfaces without a new configuration or CLI surface, so this is a patch release.

## Compatibility

No migration steps. Run `omx update` to upgrade.

## Verification

Dev CI passed for candidate `1f734d77078b0dfbbc69070ea60e6e4856819497` (3 merged fixes: #4679, #4680, #4681); `release/0.24.9` carries that dev candidate via two-parent merge on top of `main` `fed9341cb3c6ab9ab759cb063e8c2207c0707822` (v0.24.8). Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.24.9.md`.

## Contributors

Thanks to @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.24.8...v0.24.9
