# oh-my-codex v0.29.4

Original target date: 2026-12-25

## Highlights

- **Disposable runtime CODEX_HOME cleanup coordinated:** before removing a disposable runtime CODEX_HOME, `omx` now stops the managed Codex app-server daemon with a home-scoped `CODEX_HOME`, terminates verified leftover app-server daemon/updater processes whose executable lives under the runtime home release tree, and retries transient Windows removal errors (#4953; refs #4945).
- **Progressive-guidance evaluation corpus pinned and setup totals recorded:** the offline measurement script now validates a pinned fixed evaluation corpus fixture (nine required scenarios, seven required metrics, model/CLI/install/role pins, and the eight setup profiles) via `--corpus` and records per-setup-profile static byte totals in `RESULTS.md` while keeping live trials explicitly unobserved (#4954; #4524).
- **HUD mutation authority accepts pane-id leader owners:** HUD mutation authority now accepts canonical tmux pane IDs (`%N`) as leader owner IDs, matching the Team HUD launch fallback when no session env is available (#4957; #4326).
- **Edited four-column legacy model-table headers preserved:** refreshing recordless legacy model-table-only `AGENTS.md` files now treats an edited four-column model-table header as a local-edit conflict to preserve instead of migrating it as stale generated content, while ignoring narrow placeholder model tables (#4956; #4578).

## Versioning

Patch bump from `0.29.3` to `0.29.4` per owner directives (decide version from actual change content, not conventional-commit prefix, and keep patch bumps for fix-only releases). Included PRs: #4953, #4954, #4957, #4956. All four are fixes or internal measurement/documentation updates with no new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability, so this is a patch release.

## Compatibility

No breaking changes to existing configuration schemas, hooks, CLI commands, or runtime delivery behavior. Disposable runtime CODEX_HOME cleanup now stops the managed Codex app-server daemon and attempts verified leftover daemon/updater termination before removal while retrying transient Windows removal errors. HUD mutation authority now accepts canonical tmux pane IDs in addition to alphanumeric owner IDs. Recordless legacy model-table-only `AGENTS.md` files with edited four-column headers now report a conflict instead of being refreshed, and narrow placeholder model tables are ignored.

## Verification

`release/v0.29.4` carries `dev` `c8a135eb04d899e466071c6a304632689908c5e7` (PRs #4953, #4954, #4957, #4956) merged on top of `main` `201496960a2e5961338e6106fbae180c1688c4af` (v0.29.3). Version sync is checked with `node dist/scripts/check-version-sync.js --tag v0.29.4`, and `RELEASE_BODY.md` carries the v0.29.4 heading validated by `generate-release-body`. Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.29.4.md`.

## Contributors

Thanks to Bellman.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.29.3...v0.29.4
