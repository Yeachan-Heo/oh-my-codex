# oh-my-codex v0.31.2

Original target date: 2026-12-26

## Highlights

- **Idle watcher reads reduced:** the notify fallback watcher now resolves `hud-state.json` once per idle active-team cycle and shares it with leader staleness and fallback auto-nudge (#4983), threads the active team manifest/config already loaded during watcher resolution into leader nudge and progress-evidence reads so `manifest.v2.json` is read once per idle cycle (#4985), and reuses the watcher's phase document in the candidate team-state scan so `phase.json` reads drop from about seven to about six per idle cycle while terminal/shutdown guards keep fresh reads (#4986; #4326).
- **Windows npm launches fixed:** build and compiled-CI scripts now route `npm.cmd` through `cmd.exe` on Windows, avoiding `EINVAL` on Node.js >= 20 while leaving non-Windows behavior unchanged (#4984; thanks @luxiaoyu070).

## Fixes

- The notify fallback watcher now resolves `hud-state.json` once in `pumpTeamControlPlaneTick()` and passes it to `isLeaderStale()` and `runFallbackAutoNudgeTick()`, reducing `hud-state.json` reads from two to one per idle active-team cycle. The leader staleness path still falls back to the legacy root file when the session-scoped file is absent, auto-nudge keeps its session-scoped lookup, and interactive-suppressed cycles still skip the read (#4983; #4326).
- The notify fallback watcher now passes the already-read team config from active-team resolution into leader nudge evaluation and reuses it in `readLatestTeamProgressEvidenceMs()` through `readTeamWorktreePaths()`, skipping already-candidate team names in the canonical fallback scan. This reduces `manifest.v2.json` reads from four to one per idle active-team cycle while standalone callers keep the existing reads and candidate/terminal filtering is unchanged (#4985; #4326).
- The notify fallback watcher candidate team-state scan now reuses the team phase document already read by watcher team resolution (memoized per leader-nudge evaluation), reducing steady-state `phase.json` reads from about seven to about six per idle active-team cycle because every terminal/shutdown guard remains a fresh read. Shutdown writes of `terminal_epoch` while retaining `current_phase` are still detected at persistence race boundaries before and after leader-attention and global nudge-state renames and before/after sends, and canonical-fallback teams now carry the full phase document through `listNotifyCanonicalActiveTeams()` and `team_phase_state`, preserving `terminal_epoch` instead of a synthetic `{ current_phase }` document (#4986; #4326).
- `src/scripts/prepare-build.js` and `src/scripts/run-compiled-ci.ts` now route Windows batch commands (`npm.cmd` and `.cmd`/`.bat` files) through `ComSpec` (`cmd.exe` fallback) with `['/d', '/s', '/c', command, ...args]` instead of spawning them directly, avoiding `EINVAL` on Node.js >= 20 and the `DEP0190` warning; `prepare-build.js` also reuses `runNpm` for the build invocation, and non-Windows or direct `process.execPath` invocations are unchanged (#4984).

## Compatibility notes

- No breaking changes to existing configuration schemas, hooks, or CLI command syntax.
- Optional precomputed state inputs were added to internal notify fallback watcher and leader nudge helpers; standalone callers keep the existing file reads and behavior (#4983, #4985, #4986).
- Windows batch launches now run through `cmd.exe`; non-Windows behavior is unchanged (#4984).

## Versioning rationale

Patch bump from `0.31.1` to `0.31.2` per owner directives 2026-12-16 (decide version from actual change content, not the conventional-commit prefix). Included PRs: #4983, #4984, #4985, #4986. All four are fixes: internal watcher read reuse and shutdown-race detection plus a Windows `npm.cmd` spawn fix. None adds a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability, so this is a patch release rather than a minor release.

## Merged PR inventory

- [#4983](https://github.com/Yeachan-Heo/oh-my-codex/pull/4983) fix(watcher): read hud-state once per idle cycle (#4326) (@Bellman)
- [#4984](https://github.com/Yeachan-Heo/oh-my-codex/pull/4984) fix(scripts): invoke npm.cmd via cmd.exe on Windows (@luxiaoyu070)
- [#4985](https://github.com/Yeachan-Heo/oh-my-codex/pull/4985) fix(watcher): read active team manifest once per idle cycle (#4326) (@Bellman)
- [#4986](https://github.com/Yeachan-Heo/oh-my-codex/pull/4986) fix(scripts): revalidate shutdown races and preserve canonical fallback phase (#4326) (@Bellman)

## Validation

See [docs/qa/release-readiness-0.31.2.md](./qa/release-readiness-0.31.2.md).

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.31.1...v0.31.2
