# oh-my-codex v0.34.1

Original target date: 2026-12-30

## Highlights

- **Implicit state writes stay in the calling chat when chats share a workspace:** when several chats share one workspace, a state write that does not name a session could follow the workspace `session.json` pointer into another live chat's session state. Chats that share a workspace no longer write into the wrong chat's state. The implicit writable scope now checks `CODEX_SESSION_ID` and then `SESSION_ID` when `OMX_SESSION_ID` is unset. If the id differs from the live session or a known alias and the calling chat has a valid `session-owner.json`, writes go to that chat's own session state. When there is no owner record, the live session scope is used as before. When an owner record is present but cannot be verified (malformed, mismatched id/cwd, or not pointing at its own `sessions/<id>` directory), the write fails closed with a `sessionBindingMismatch` error that names the environment selector instead of writing into another chat's state (#5089, #5091; reported by @hetingyi).

## Documentation and chores

- Brought the v0.34.0 release back into `dev` and set the base version to 0.34.1 (#5090). v0.34.0 added `omx state locks inspect` and the macOS `State lock namespace` doctor check (#5086), and fixed `omx resume --codex-home` SessionStart hook readiness (#5087).
- Added tests for verified owner-scope selection, absent and unverifiable owner records, and `CODEX_SESSION_ID` alias mapping for implicit writes (#5091).

## Compatibility notes

- No action is needed. There are no configuration, hook or command syntax changes; no new options and no migration.

## Versioning rationale

This is a patch release: the only user-facing change since v0.34.0 is a behaviour fix to implicit writable state scope (#5089, #5091), plus the dev sync from v0.34.0 and base version bump (#5090). It adds no new user-facing command, configuration source, CLI surface, file/section, data source, or workflow capability.

## Merged PR inventory

- [#5091](https://github.com/Yeachan-Heo/oh-my-codex/pull/5091) fix(state): keep implicit writes in the calling chat when chats share a workspace (#5089) (reported by @hetingyi)
- [#5090](https://github.com/Yeachan-Heo/oh-my-codex/pull/5090) chore(dev): sync dev with main v0.34.0 and bump base version to 0.34.1

## Verification

`release/v0.34.1` is based on `dev` `c67f3e748760efb35d8cadbffd2f316a1d4e2cbf`, which already contains `main` `8d51717afc9bc71976d7b6fce23b5d524b204fbb` (the v0.34.0 release merge). The range between `v0.34.0` and this release has 4 commits (1 merge commit) and 2 PRs (#5090, #5091 listed above). #5090 brought the v0.34.0 release back into `dev` and bumped the base version to 0.34.1. All local release gates and related tests passed; the local run details are recorded in `docs/qa/release-readiness-0.34.1.md`.

## Contributors

Thanks to @hetingyi.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.34.0...v0.34.1
