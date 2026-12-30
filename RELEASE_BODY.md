# oh-my-codex v0.34.2

Original target date: 2026-12-30

## Highlights

- **`omx update` now exits 1 when an immediate update fails:** previously an explicit `omx update` that failed during install or setup refresh printed an error but still exited 0 because the CLI discarded the updater result. Now a failed immediate update returns exit status 1, so scripts and CI that call `omx update` can detect a failed update from the exit status. Successful updates, an already-current setup, and launch-time or deferred update behavior are unchanged (#5095, thanks @ev78394).

## Documentation and chores

- Brought the v0.34.1 release back into `dev` and set the base version to 0.34.2 (#5093). v0.34.1 kept implicit state writes in the calling chat when chats share a workspace (#5091).
- Added CLI exit-status tests for immediate update install and setup-refresh failures (#5095).
- Documented the `omx update` failure exit status in the README (#5095).

## Compatibility notes

- Scripts and CI that call `omx update` can now detect a failed update from the exit status; a failed immediate update exits 1 where it previously exited 0. Successful updates, an already-current setup, and launch-time or deferred update behavior are unchanged.
- No action is needed. There are no configuration, hook or command syntax changes; no new options and no migration.

## Versioning rationale

This is a patch release: the only user-facing change since v0.34.1 is a behaviour fix that propagates immediate update failures to the CLI exit status (#5095), plus the dev sync from v0.34.1 and base version bump (#5093). It adds no new user-facing command, configuration source, CLI surface, file/section, data source, or workflow capability.

## Merged PR inventory

- [#5095](https://github.com/Yeachan-Heo/oh-my-codex/pull/5095) fix: propagate immediate update failures to CLI exit status (reported and fixed by @ev78394)
- [#5093](https://github.com/Yeachan-Heo/oh-my-codex/pull/5093) chore(dev): sync dev with main v0.34.1 and bump base version to 0.34.2

## Verification

`release/v0.34.2` is based on `dev` `8ee79475f1f3dbfa2cd279d78169dd8dc8b0a3e2`, which already contains `main` `a4e04d9563243314161c13d01a0a56b75b0bf3ca` (the v0.34.1 release merge). The range between `v0.34.1` and this release has 4 commits (1 merge commit) and 2 PRs (#5093, #5095 listed above). #5093 brought the v0.34.1 release back into `dev` and bumped the base version to 0.34.2. All local release gates and related tests passed; the local run details are recorded in `docs/qa/release-readiness-0.34.2.md`.

## Contributors

Thanks to @ev78394.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.34.1...v0.34.2
