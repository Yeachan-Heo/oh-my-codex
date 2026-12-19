# oh-my-codex v0.25.2

Original target date: 2026-12-19

## Highlights

- **Enabling Team mode refreshes generated Team guidance:** Legacy setup previously selected model-table-only refresh whenever Team mode was enabled, even for generated `AGENTS.md` files and files with explicit `OMX:AGENTS` boundaries, leaving the generated Team guidance missing after enabling Team mode; model-table-only refresh is now restricted to user-authored files that have neither a generated marker nor an `OMX:AGENTS` boundary, so generated and bounded guidance refreshes through the shared managed-content and ownership-plan path and a repeated non-interactive setup reports up to date instead of falling through to the overwrite prompt (#4746).
- **`omx hud --tmux` no longer steals leader focus:** The new HUD split previously omitted `-d`, so tmux switched the active pane to the watcher pane; `omx hud --tmux` now creates its new HUD split detached through the shared `buildTmuxSplitArgs` argv, keeping the user in the leader pane and matching the other HUD pane creation paths (#4747).
- **Offline progressive AGENTS.md measurement script:** Added `scripts/progressive-guidance/measure.mjs` to measure the canonical template, plugin mirror, module byte partition, and all eight production `scope x installMode x teamMode` renders using the built render functions, plus `scripts/progressive-guidance/RESULTS.md` with the current-dev baseline and an execution test; no runtime path, default delivery channel, dependency, or ownership behavior changed (#4745).

## Versioning

Patch bump from `0.25.1` to `0.25.2` per owner directives 2026-12-16. Included PRs: #4745, #4746, #4747. #4746 and #4747 are fixes to setup refresh and HUD tmux focus without a new configuration source or CLI behavior, and #4745 is a documentation/research measurement script adding no runtime, CLI, dependency, or user-facing capability, so this is a patch release.

## Compatibility

No migration steps. Run `omx update` to upgrade.

## Verification

Dev CI passed for candidate `a8109b5ebf008c8bba14d4f52ed194ade1719ac0` (run `50459294926`, 19 success/10 skipped, 3 merged changes: #4745, #4746, #4747); `release/0.25.2` carries that dev candidate via two-parent merge on top of `main` `39b219fab8d711dd2f4fa1aa196367f8b6f1fec3` (v0.25.1). Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.25.2.md`.

## Contributors

Thanks to @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.25.1...v0.25.2
