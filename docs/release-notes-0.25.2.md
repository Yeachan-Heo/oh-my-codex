# oh-my-codex v0.25.2

Original target date: 2026-12-19

## Highlights

- **Enabling Team mode refreshes generated Team guidance:** Legacy setup previously selected model-table-only refresh whenever Team mode was enabled, even for generated `AGENTS.md` files and files with explicit `OMX:AGENTS` boundaries, leaving the generated Team guidance missing after enabling Team mode; model-table-only refresh is now restricted to user-authored files that have neither a generated marker nor an `OMX:AGENTS` boundary, so generated and bounded guidance refreshes through the shared managed-content and ownership-plan path and a repeated non-interactive setup reports up to date instead of falling through to the overwrite prompt (#4746).
- **`omx hud --tmux` no longer steals leader focus:** The new HUD split previously omitted `-d`, so tmux switched the active pane to the watcher pane; `omx hud --tmux` now creates its new HUD split detached through the shared `buildTmuxSplitArgs` argv, keeping the user in the leader pane and matching the other HUD pane creation paths (#4747).
- **Offline progressive AGENTS.md measurement script:** Added `scripts/progressive-guidance/measure.mjs` to measure the canonical template, plugin mirror, module byte partition, and all eight production `scope x installMode x teamMode` renders using the built render functions, plus `scripts/progressive-guidance/RESULTS.md` with the current-dev baseline and an execution test; no runtime path, default delivery channel, dependency, or ownership behavior changed (#4745).

## Fixes / compatibility notes

- Run `omx update` to upgrade.
- No dependency changes in this release.

## Versioning rationale

Patch bump from `0.25.1` to `0.25.2` per owner directives 2026-12-16. Included PRs: #4745, #4746, #4747. #4746 and #4747 are fixes to setup refresh and HUD tmux focus without a new configuration source or CLI behavior, and #4745 is a documentation/research measurement script adding no runtime, CLI, dependency, or user-facing capability, so this is a patch release.

## Merged PR inventory

- [#4747](https://github.com/Yeachan-Heo/oh-my-codex/pull/4747) fix(hud): keep leader focus when omx hud --tmux splits (#4326) (@Yeachan-Heo)
- [#4746](https://github.com/Yeachan-Heo/oh-my-codex/pull/4746) fix(setup): refresh generated Team guidance when Team mode is enabled (#4523) (@Yeachan-Heo)
- [#4745](https://github.com/Yeachan-Heo/oh-my-codex/pull/4745) docs(guidance): add offline progressive-loading measurement script (#4524) (@Yeachan-Heo)

Note: #4744 is the previous release PR for v0.25.1 and is excluded from this range.

## Validation

See [docs/qa/release-readiness-0.25.2.md](./qa/release-readiness-0.25.2.md).
