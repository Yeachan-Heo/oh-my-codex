# oh-my-codex v0.28.10

Original target date: 2026-12-24

## Fixed

- AGENTS renders now share a single ask boundary across managed and legacy guidance surfaces (#4878; #4863).
- The notify watcher now skips unchanged leader nudge bookkeeping writes (#4879; #4326).
- Root-only `SessionStart` fragments are now withheld from Team workers (#4880; #4524).
- Team paste composer payloads now collapse CRLF line endings (#4881; #4330).
- Pristine model-table provider-note drift is now refreshed (#4882; #4578).

## Compatibility notes

- No changes to configuration, CLI surface, hooks, runtime delivery behavior, or persisted state.

## Versioning rationale

Patch bump from `0.28.9` to `0.28.10` per owner directives 2026-12-16 (decide version from actual change content, not conventional-commit prefix). Included PRs: #4878, #4879, #4880, #4881, #4882. All fix existing AGENTS render guidance, notify watcher leader nudge bookkeeping writes, SessionStart fragment delivery to Team workers, Team paste composer CRLF handling, or pristine model-table provider-note drift without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

## Merged PR inventory

- [#4878](https://github.com/Yeachan-Heo/oh-my-codex/pull/4878) fix(guidance): define one ask boundary across AGENTS renders (#4863) (@Bellman)
- [#4879](https://github.com/Yeachan-Heo/oh-my-codex/pull/4879) fix(watcher): skip unchanged leader nudge bookkeeping writes (#4326) (@Bellman)
- [#4880](https://github.com/Yeachan-Heo/oh-my-codex/pull/4880) fix(guidance): withhold root-only SessionStart fragments from Team workers (#4524) (@Bellman)
- [#4881](https://github.com/Yeachan-Heo/oh-my-codex/pull/4881) fix(tmux): collapse CRLF in Team paste composer payloads (#4330) (@Bellman)
- [#4882](https://github.com/Yeachan-Heo/oh-my-codex/pull/4882) fix(guidance): refresh pristine model-table provider-note drift (#4578) (@Bellman)

## Validation

See [docs/qa/release-readiness-0.28.10.md](./qa/release-readiness-0.28.10.md).
