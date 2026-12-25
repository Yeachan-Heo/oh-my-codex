# oh-my-codex v0.28.14

Original target date: 2026-12-25

## Fixed

- The progressive-guidance measurement baseline now cites the revision and date matching the measured template (#4905; #4524).
- The notify watcher now skips creating the Ralph steer lock when progress is fresh (#4906; #4326).
- Native leaf subagent guards now constrain AGENTS.md ask-the-user and orchestration duties (#4907; #4863).
- The current instruction delivery matrix is now documented in `docs/guidance-schema.md` (#4909; #4863).
- Team worker draft checks now ignore scrollback trigger history outside the active composer (#4910; #4330).
- Setup now treats dangling AGENTS.md backup symlinks as existing entries when choosing backup paths (#4911; #4578).
- The leader Silver Rule now defines clean context for `fork_turns` and keeps the reviewer reference unambiguous (#4908; #4863).

## Compatibility notes

- No changes to configuration, CLI surface, hooks, runtime delivery behavior, or persisted state.

## Versioning rationale

Patch bump from `0.28.13` to `0.28.14` per owner directives 2026-12-16 (decide version from actual change content, not conventional-commit prefix). Included PRs: #4905, #4906, #4907, #4909, #4910, #4911, #4908. All fix progressive-guidance baseline metadata, notify watcher lock churn, native leaf guard wording, guidance documentation, Team worker draft detection, setup backup path handling, or leader Silver Rule wording without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

## Merged PR inventory

- [#4905](https://github.com/Yeachan-Heo/oh-my-codex/pull/4905) fix(guidance): align progressive baseline revision with measurement (#4524) (@Bellman)
- [#4906](https://github.com/Yeachan-Heo/oh-my-codex/pull/4906) fix(watcher): skip ralph steer lock when progress is fresh (#4326) (@Bellman)
- [#4907](https://github.com/Yeachan-Heo/oh-my-codex/pull/4907) fix(agents): constrain native leaf guards on AGENTS.md duties (#4863) (@Bellman)
- [#4909](https://github.com/Yeachan-Heo/oh-my-codex/pull/4909) docs(guidance): add current instruction delivery matrix (#4863) (@Bellman)
- [#4910](https://github.com/Yeachan-Heo/oh-my-codex/pull/4910) fix(team): ignore scrollback trigger history in worker draft check (#4330) (@Bellman)
- [#4911](https://github.com/Yeachan-Heo/oh-my-codex/pull/4911) fix(setup): skip dangling AGENTS.md backup symlinks (#4578) (@Bellman)
- [#4908](https://github.com/Yeachan-Heo/oh-my-codex/pull/4908) fix(leader): define clean Silver Rule context for fork_turns (#4863) (@Bellman)

## Validation

See [docs/qa/release-readiness-0.28.14.md](./qa/release-readiness-0.28.14.md).
