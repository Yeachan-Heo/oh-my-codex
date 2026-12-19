# oh-my-codex v0.25.0

Original target date: 2026-12-19

## Highlights

- **Opt-in isolated state roots for standard launches:** Standard `omx` and `omx launch` sessions can opt in once with `[omx.stateIsolation] parent = "~/.omx/instances"` in project `.omx/config.toml`, `omx.toml`, or user `~/.omx/config.toml`; each new interactive conversation allocates a unique child root and prints the selected root with state path and cleanup guidance, while explicit `OMX_ROOT`/`OMX_STATE_ROOT`, resume, nested/session-scoped, worktree, and Madmax launches keep their existing routing (#4733).
- **Detached launch HUD follows the active roster:** Detached `--tmux` launches re-resolve HUD height after the detached leader pane is captured and apply it to the bootstrap split and finalize resize hooks, probing window geometry when the pane snapshot lacks it, so active team/native-agent rosters get the bounded taller split instead of the 3-line fallback (#4730).
- **Uninstall removes verified policy projections without a baseline:** `omx uninstall` now removes a verified external `OMX:USER-POLICY:PROJECTION` section from an `AGENTS.md` without an ownership baseline, including wrapper-only and projection-only files, while unverified projections still skip (#4728).
- **Scope-mismatched baselines are reported distinctly:** `omx guidance inspect` now reports a persisted ownership baseline written for another scope as `scope-mismatch` with `ownership-record-scope-mismatch` recovery guidance instead of a generic invalid record (#4729).
- **Team and Ralph auto-discovery honors the installable catalog:** Automatic agent discovery now exposes only the 18 catalog-installable roles while preserving explicitly requested legacy roles and custom prompts; Team output and saved state share one staffing plan and resume honors saved worker roles (#4738).
- **Public agent reference matches definitions:** The public agent reference now matches `AGENT_DEFINITIONS` default reasoning efforts for all installable agents, labels the columns "Default reasoning effort", and shows `N/A` for `team-orchestrator` (#4737).

## Fixes / compatibility notes

- Run `omx update` to upgrade.
- No dependency changes in this release.
- State isolation is opt-in and leaves existing launches unchanged unless configured.

## Versioning rationale

Minor bump from `0.24.20` to `0.25.0` per owner directives 2026-12-16. Included PRs: #4728, #4729, #4730, #4733, #4737, #4738, #4739. #4733 adds a new user-facing capability (opt-in isolated state roots via the new `[omx.stateIsolation]` config section and standard launch root allocation plus CLI output), so this is a minor bump rather than a patch; #4739 is test-only.

## Merged PR inventory

- [#4737](https://github.com/Yeachan-Heo/oh-my-codex/pull/4737) docs(agents): align default reasoning efforts with agent definitions (@shenyankm)
- [#4739](https://github.com/Yeachan-Heo/oh-my-codex/pull/4739) test(cli): evaluate retained pane guards with tmux if-shell -F (@shenyankm)
- [#4738](https://github.com/Yeachan-Heo/oh-my-codex/pull/4738) fix(team): filter the agent roster while honoring explicit roles (@shenyankm)
- [#4733](https://github.com/Yeachan-Heo/oh-my-codex/pull/4733) feat(cli): add opt-in isolated state roots for standard launches (@Yeachan-Heo)
- [#4729](https://github.com/Yeachan-Heo/oh-my-codex/pull/4729) fix(guidance): report scope-mismatched AGENTS baselines in inspect (#4523) (@Yeachan-Heo)
- [#4730](https://github.com/Yeachan-Heo/oh-my-codex/pull/4730) fix(hud): size detached launch HUD from active roster (#4326) (@Yeachan-Heo)
- [#4728](https://github.com/Yeachan-Heo/oh-my-codex/pull/4728) fix(uninstall): remove verified policy projection without baseline (@Yeachan-Heo)

Note: #4727 is the previous release PR for v0.24.20 and is excluded from this range.

## Validation

See [docs/qa/release-readiness-0.25.0.md](./qa/release-readiness-0.25.0.md).
