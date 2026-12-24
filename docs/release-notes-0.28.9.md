# oh-my-codex v0.28.9

Original target date: 2026-12-24

## Fixed

- The progressive-guidance measurement harness now documents and describes the dirty-worktree current-check behavior in `RESULTS.md` and `measure.mjs` (#4871; #4524).
- Notify active-team discovery now reads canonical team manifests through lock-free snapshots instead of taking membership locks (#4874; #4326).
- Guarded literal tmux composer payloads now normalize CR, LF, and CRLF to spaces so newlines cannot act as submit keypresses (#4875; #4330).
- Pristine legacy guidance checks now accept files containing multiple independently padded policy blocks and compare managed/model-only baselines against all known variants (#4876; #4578).
- The Team orchestrator session-context overlay is now withheld from native subagent sessions (#4872; #4863).

## Compatibility notes

- No changes to configuration, CLI surface, hooks, runtime delivery behavior, or persisted state.

## Versioning rationale

Patch bump from `0.28.8` to `0.28.9` per owner directives 2026-12-16 (decide version from actual change content, not conventional-commit prefix). Included PRs: #4871, #4874, #4875, #4876, #4872. All fix existing measurement harness documentation, watcher team reads, guarded tmux literal composer handling, pristine legacy guidance matching, or session-context overlay delivery without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

## Merged PR inventory

- [#4871](https://github.com/Yeachan-Heo/oh-my-codex/pull/4871) fix(guidance): describe dirty worktree current-check in measurement harness (#4524) (@Bellman)
- [#4872](https://github.com/Yeachan-Heo/oh-my-codex/pull/4872) fix(session-context): withhold Team orchestrator overlay from native subagents (#4863) (@Bellman)
- [#4874](https://github.com/Yeachan-Heo/oh-my-codex/pull/4874) fix(watcher): read canonical teams without membership locks (#4326) (@Bellman)
- [#4875](https://github.com/Yeachan-Heo/oh-my-codex/pull/4875) fix(tmux): keep CR/LF out of guarded literal composer payloads (#4330) (@Bellman)
- [#4876](https://github.com/Yeachan-Heo/oh-my-codex/pull/4876) fix(guidance): accept padded policy blocks in pristine legacy checks (#4578) (@Bellman)

## Validation

See [docs/qa/release-readiness-0.28.9.md](./qa/release-readiness-0.28.9.md).
