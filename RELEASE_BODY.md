# oh-my-codex v0.25.1

Original target date: 2026-12-19

## Highlights

- **Doctor skips false legacy edit warning for verified policy projections:** `omx doctor` no longer reports `Local edits detected inside an OMX-managed AGENTS.md file` for a wrapper-only `AGENTS.md` whose `OMX:USER-POLICY:PROJECTION` region exactly matches its `$CODEX_HOME/omx/user-policy.md` source and has no ownership baseline; the legacy pristine check is skipped when no generated marker, managed region, or model table is present, so verified projection-only wrappers fall through to the normal missing-contract diagnostic while unverified projections still report the unverified-projection conflict (#4740).
- **Plugin AGENTS.md defaults refresh preserves user wrappers:** Plugin-mode `AGENTS.md` defaults refresh now updates only the explicit `OMX:AGENTS` managed block when the existing file has a managed layout, preserving surrounding user text such as wrappers and footers, while honoring conflict/force backup behavior and keeping whole-file replacement for unmarked plugin defaults (#4742).
- **New `omx hud --tmux` splits install their resize hook:** `omx hud --tmux` now registers its bounded resize hook on the newly split HUD pane at the resolved launch height, matching the reused-pane and inside-tmux paths, so later client resizes are corrected back to the active HUD height (#4741).

## Versioning

Patch bump from `0.25.0` to `0.25.1` per owner directives 2026-12-16. Included PRs: #4740, #4741, #4742. All three are fixes to doctor diagnostics, plugin AGENTS.md refresh, and HUD tmux hook registration without a new configuration source, new CLI surface, or new file/section, so this is a patch release.

## Compatibility

No migration steps. Run `omx update` to upgrade.

## Verification

Dev CI passed for candidate `c57a42666e7365be28c42ef46eb9d62bcf7d7546` (run `50437907342`, 19 success/10 skipped, 3 merged fixes: #4740, #4741, #4742); `release/0.25.1` carries that dev candidate via two-parent merge on top of `main` `d7e141156972d294f216afdf5da9335e049bd03d` (v0.25.0). Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.25.1.md`.

## Contributors

Thanks to @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.25.0...v0.25.1
