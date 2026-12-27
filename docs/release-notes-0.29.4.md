# oh-my-codex v0.29.4

Original target date: 2026-12-25

## Highlights

- **Disposable runtime CODEX_HOME cleanup coordinated:** before removing a disposable runtime CODEX_HOME, `omx` now stops the managed Codex app-server daemon with a home-scoped `CODEX_HOME`, terminates verified leftover app-server daemon/updater processes whose executable lives under the runtime home release tree, and retries transient Windows removal errors (#4953; refs #4945).
- **Progressive-guidance evaluation corpus pinned and setup totals recorded:** the offline measurement script now validates a pinned fixed evaluation corpus fixture (nine required scenarios, seven required metrics, model/CLI/install/role pins, and the eight setup profiles) via `--corpus` and records per-setup-profile static byte totals in `RESULTS.md` while keeping live trials explicitly unobserved (#4954; #4524).
- **HUD mutation authority accepts pane-id leader owners:** HUD mutation authority now accepts canonical tmux pane IDs (`%N`) as leader owner IDs, matching the Team HUD launch fallback when no session env is available (#4957; #4326).
- **Edited four-column legacy model-table headers preserved:** refreshing recordless legacy model-table-only `AGENTS.md` files now treats an edited four-column model-table header as a local-edit conflict to preserve instead of migrating it as stale generated content, while ignoring narrow placeholder model tables (#4956; #4578).

## Fixes

- Coordinated disposable runtime CODEX_HOME cleanup with managed Codex daemon shutdown, verified updater termination, and transient Windows removal retries (#4953; refs #4945).
- Accepted canonical tmux pane IDs as leader owner IDs in HUD mutation authority (#4957; #4326).
- Preserved edited four-column legacy model-table headers in recordless model-table-only `AGENTS.md` files and ignored placeholder model tables (#4956; #4578).
- Pinned the progressive-guidance evaluation corpus fixture and added per-setup-profile static totals to the offline measurement report (#4954; #4524).

## Compatibility notes

- No breaking changes to existing configuration, CLI commands, hooks, or runtime delivery behavior.
- Disposable runtime CODEX_HOME cleanup now requests managed Codex app-server daemon shutdown and may terminate verified leftover daemon/updater processes under the runtime home release tree before removing the directory; its termination is best-effort and never blocks persistence recovery (#4953).
- HUD mutation authority now accepts canonical tmux pane IDs in addition to alphanumeric owner IDs (#4957).
- Recordless legacy model-table-only `AGENTS.md` files with edited four-column headers now report a conflict instead of being refreshed; narrow two-or-three-cell placeholder tables are ignored by the legacy header check (#4956).
- The progressive-guidance `--corpus` option and setup-profile totals are internal measurement tooling and do not change runtime, templates, or default guidance delivery (#4954).

## Versioning rationale

Patch bump from `0.29.3` to `0.29.4` per owner directives (decide version from actual change content, not conventional-commit prefix, and keep patch bumps for fix-only releases). Included PRs: #4953, #4954, #4957, #4956. All four are fixes or internal measurement/documentation updates with no new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability, so this is a patch release rather than a minor release.

## Merged PR inventory

- [#4953](https://github.com/Yeachan-Heo/oh-my-codex/pull/4953) fix(cli): coordinate disposable runtime CODEX_HOME cleanup (refs #4945) (@Bellman)
- [#4954](https://github.com/Yeachan-Heo/oh-my-codex/pull/4954) docs(guidance): pin progressive evaluation corpus and setup totals (#4524) (@Bellman)
- [#4957](https://github.com/Yeachan-Heo/oh-my-codex/pull/4957) fix(hud): accept pane-id leader owners in mutation authority (#4326) (@Bellman)
- [#4956](https://github.com/Yeachan-Heo/oh-my-codex/pull/4956) fix(guidance): preserve edited four-column legacy model-table headers (#4578) (@Bellman)

## Validation

See [docs/qa/release-readiness-0.29.4.md](./qa/release-readiness-0.29.4.md).

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.29.3...v0.29.4
