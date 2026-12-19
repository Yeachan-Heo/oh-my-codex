# oh-my-codex v0.25.0

Original target date: 2026-12-19

## Highlights

- **Opt-in isolated state roots for standard launches:** Standard `omx` and `omx launch` sessions can opt in once with `[omx.stateIsolation] parent = "~/.omx/instances"` in project `.omx/config.toml`, `omx.toml`, or user `~/.omx/config.toml`; each new interactive conversation allocates a unique child root and prints the selected root with state path and cleanup guidance, while explicit `OMX_ROOT`/`OMX_STATE_ROOT`, resume, nested/session-scoped, worktree, and Madmax launches keep their existing routing (#4733).
- **Detached launch HUD follows the active roster:** Detached `--tmux` launches re-resolve HUD height after the detached leader pane is captured and apply it to the bootstrap split and finalize resize hooks, probing window geometry when the pane snapshot lacks it, so active team/native-agent rosters get the bounded taller split instead of the 3-line fallback (#4730).
- **Uninstall removes verified policy projections without a baseline:** `omx uninstall` now removes a verified external `OMX:USER-POLICY:PROJECTION` section from an `AGENTS.md` without an ownership baseline, including wrapper-only and projection-only files, while unverified projections still skip (#4728).
- **Scope-mismatched baselines are reported distinctly:** `omx guidance inspect` now reports a persisted ownership baseline written for another scope as `scope-mismatch` with `ownership-record-scope-mismatch` recovery guidance instead of a generic invalid record (#4729).
- **Team and Ralph auto-discovery honors the installable catalog:** Automatic agent discovery now exposes only the 18 catalog-installable roles while preserving explicitly requested legacy roles and custom prompts; Team output and saved state share one staffing plan and resume honors saved worker roles (#4738).
- **Public agent reference matches definitions:** The public agent reference now matches `AGENT_DEFINITIONS` default reasoning efforts for all installable agents, labels the columns "Default reasoning effort", and shows `N/A` for `team-orchestrator` (#4737).

## Versioning

Minor bump from `0.24.20` to `0.25.0` per owner directives 2026-12-16. Included PRs: #4728, #4729, #4730, #4733, #4737, #4738, #4739. #4733 adds a new user-facing capability (opt-in isolated state roots via the new `[omx.stateIsolation]` config section and standard launch root allocation plus CLI output), so this is a minor bump rather than a patch; #4739 is test-only.

## Compatibility

No dependency changes in this release. State isolation is opt-in and leaves existing launches unchanged unless configured. Run `omx update` to upgrade.

## Verification

Dev CI passed for candidate `6f3346863455fa403c274e39316b57c58a313878` (run `50429995130`, 20 success/9 skipped, 7 merged PRs: #4728, #4729, #4730, #4733, #4737, #4738, #4739); `release/0.25.0` carries that dev candidate via two-parent merge on top of `main` `e9b2ccb3ff5c57d694f0fcf5e2f9d0bdd9fea9a3` (v0.24.20). Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.25.0.md`.

## Contributors

Thanks to @Yeachan-Heo and @shenyankm.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.24.20...v0.25.0
