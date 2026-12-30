# oh-my-codex v0.33.1

Original target date: 2026-12-30

## Highlights

- **Idle team workers can stop after a verified recovery:** a team worker that failed a task earlier can now end its turn after completing a later task and recovering. The Stop hook correlates terminal task versions against the team's failure and completion events; the worker must have no current task or claim, and the failed task must no longer be in its assigned list. Missing evidence or outstanding work still blocks Stop. The failure remains in task history and continues to block dependent tasks (#5043).
- **Worker auto-checkpoint handles tracked and non-ASCII paths:** the team worker auto-checkpoint now reads exact paths from `git status --porcelain=v1 -z`, preserving leading whitespace and unquoted paths. Edits to already tracked files checkpoint as expected, paths with quoted names such as non-ASCII names are committed, rename and copy targets are read from NUL-separated records, and the `AGENTS.md` protection applies when it is the only changed file (#5080).
- **Ultragoal Stop no longer repeats the same null-read prompt:** when the latest `get_goal` returns null and there is no checkpoint, an explicit non-completion report can use the paired readback once; rewording the report during an active Stop continuation does not repeat the message. A new read or turn can trigger it again, and a null result never proves completion. Resource links beside a null result are accepted, while embedded resources or ambiguous goal operations still require proof (#5078).
- **Stop recognizes combined-modifier completion claims:** claims such as "The goal is now complete.", "is already complete", "has now been", and a leading "Now" are treated as completion claims, so Stop still requires `get_goal` snapshot reconciliation instead of treating them as explicit non-completion reports (#5079, #5081).

## Documentation and chores

- Updated the native hook documentation for idle worker Stop after a prior failure and for the Ultragoal null-read Stop behavior (#5043, #5078), and updated the Ultragoal guidance for stopping after a null read (#5078).
- Refreshed the measured progressive-guidance source fingerprints for the updated Stop hook (#5043, #5078, #5081).
- Brought the v0.33.0 release back into `dev` and set the base version to 0.33.1 (#5077).
- Added tests for idle worker Stop after recovery, exact `git status` path handling, null-read Stop behavior, and combined-modifier completion claims (#5043, #5080, #5078, #5081).

## Compatibility notes

- No action is needed. There are no configuration, hook or command syntax changes; no new options and no migration.

## Versioning rationale

This is a patch release: all four user-facing changes are fixes (#5043, #5078, #5080, #5081), plus the dev sync and base version bump (#5077). None of the included PRs adds a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability. #5043 and #5078 adjust Stop-hook decisions for existing cases, #5080 fixes path parsing in the worker auto-checkpoint, and #5081 fixes completion-claim detection.

## Merged PR inventory

- [#5081](https://github.com/Yeachan-Heo/oh-my-codex/pull/5081) fix(hook): treat combined-modifier goal claims like "is now complete" as completion (#5079) (reported by @ev78394)
- [#5080](https://github.com/Yeachan-Heo/oh-my-codex/pull/5080) fix(team): read exact paths from git status in worker auto-checkpoint (@iskhakovzak)
- [#5078](https://github.com/Yeachan-Heo/oh-my-codex/pull/5078) fix(ultragoal): stop repeated prompts after a null read without a checkpoint (@ev78394)
- [#5077](https://github.com/Yeachan-Heo/oh-my-codex/pull/5077) chore(dev): sync dev with main v0.33.0 and bump base version to 0.33.1
- [#5043](https://github.com/Yeachan-Heo/oh-my-codex/pull/5043) fix(team): allow idle worker Stop after verified recovery from a failed task (@Check4068)

## Verification

`release/v0.33.1` is based on `dev` `c1b14ef654e6ab98e2f118df96655e29fc5da180`, which already contains `main` `8d9bbdf4e17160a28f7499a2bbc3805c0b509613`. The range between `v0.33.0` and this release has 7 commits (1 merge commit) and 5 PRs (#5043, #5077, #5078, #5080, #5081 listed above). #5077 brought the v0.33.0 release back into `dev` and bumped the base version to 0.33.1. All local release gates and related tests passed; the local run details are recorded in `docs/qa/release-readiness-0.33.1.md`.

## Contributors

Thanks to @Check4068, @ev78394, and @iskhakovzak.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.33.0...v0.33.1
