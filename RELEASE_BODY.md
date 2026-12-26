# oh-my-codex v0.31.1

Original target date: 2026-12-26

## Highlights

- **Active team state reused in leader nudge cycle:** the notify fallback watcher now passes the already parsed active `team-state.json` path and state from `runLeaderNudgeTick()` into `maybeNudgeTeamLeader()`, so an idle active-team cycle reads the active team state once instead of twice when collecting candidate teams. Standalone callers keep the existing file read, and the `existsSync` guard still skips a removed team-state file (#4981; #4326).

## Versioning

Patch bump from `0.31.0` to `0.31.1` per owner directives 2026-12-16 (decide version from actual change content, not the conventional-commit prefix). Included PRs: #4981 only. #4981 is a watcher internal read-reuse fix that adds no new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability, so this is a patch release rather than a minor release.

## Compatibility

No breaking changes to existing configuration schemas, hooks, or CLI command syntax. `maybeNudgeTeamLeader()` accepts an optional `preComputedActiveTeamState` input; when omitted, standalone callers continue to read `team-state.json` from disk as before (#4981; #4326).

## Verification

`release/v0.31.1` carries `dev` `e441f1dde2ea2a1311a2113ead7fb2109e78b0c2` (PR #4981) merged on top of `main` `0f653dd8405a55e7f271efe37e4b26efbfe9855e` (the merged `v0.31.0` release PR #4980) from `v0.31.0` (`0f653dd8405a55e7f271efe37e4b26efbfe9855e`). Version sync is checked with `node dist/scripts/check-version-sync.js --tag v0.31.1`, and `RELEASE_BODY.md` carries the v0.31.1 heading validated by `generate-release-body`. Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.31.1.md`.

## Contributors

Thanks to Bellman.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.31.0...v0.31.1
