# oh-my-codex v0.31.1

Original target date: 2026-12-26

## Highlights

- **Active team state reused in leader nudge cycle:** the notify fallback watcher now passes the already parsed active `team-state.json` path and state from `runLeaderNudgeTick()` into `maybeNudgeTeamLeader()`, so an idle active-team cycle reads the active team state once instead of twice when collecting candidate teams. Standalone callers keep the existing file read, and the `existsSync` guard still skips a removed team-state file (#4981; #4326).

## Fixes

- The notify fallback watcher's active-team leader nudge now reuses the already-read active `team-state.json` path/state when the candidate loop reaches that same path instead of reading and parsing the file again, eliminating the duplicate read per idle active-team cycle without changing candidate selection or standalone caller behavior (#4981; #4326).

## Compatibility notes

- No breaking changes to existing configuration schemas, hooks, or CLI command syntax.
- `maybeNudgeTeamLeader()` accepts an optional `preComputedActiveTeamState` input; when omitted, standalone callers continue to read `team-state.json` from disk as before (#4981; #4326).

## Versioning rationale

Patch bump from `0.31.0` to `0.31.1` per owner directives 2026-12-16 (decide version from actual change content, not the conventional-commit prefix). Included PRs: #4981 only. #4981 is a watcher internal read-reuse fix that adds no new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability, so this is a patch release rather than a minor release.

## Merged PR inventory

- [#4981](https://github.com/Yeachan-Heo/oh-my-codex/pull/4981) fix(watcher): reuse active team state in leader nudge cycle (#4326) (@Bellman)

## Validation

See [docs/qa/release-readiness-0.31.1.md](./qa/release-readiness-0.31.1.md).

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.31.0...v0.31.1
