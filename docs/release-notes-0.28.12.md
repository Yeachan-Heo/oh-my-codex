# oh-my-codex v0.28.12

Original target date: 2026-12-24

## Fixed

- Progressive-guidance measurement baseline docs and tests are now kept in sync after template edits (#4891; #4524).
- The AGENTS.md backup recovery command is now shell-quoted (#4892; #4578).
- The notify watcher now skips unchanged deferred dispatch request writes (#4893; #4326).
- The leader-only Ralph gate and launch appendix are now withheld from child sessions (#4894; #4863).
- Busy leader idle reminders are now queued with Tab (#4895; #4330).

## Compatibility notes

- No changes to configuration, CLI surface, hooks, runtime delivery behavior, or persisted state.

## Versioning rationale

Patch bump from `0.28.11` to `0.28.12` per owner directives 2026-12-16 (decide version from actual change content, not conventional-commit prefix). Included PRs: #4891, #4892, #4893, #4894, #4895. All fix existing progressive-guidance measurement baseline sync, AGENTS.md backup recovery command quoting, deferred dispatch request write skipping, child-session leader-only guidance filtering, or busy leader idle reminder queueing without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

## Merged PR inventory

- [#4891](https://github.com/Yeachan-Heo/oh-my-codex/pull/4891) fix(guidance): sync progressive measurement baseline (#4524) (@Bellman)
- [#4892](https://github.com/Yeachan-Heo/oh-my-codex/pull/4892) fix(setup): shell-quote AGENTS.md backup recovery command (#4578) (@Bellman)
- [#4893](https://github.com/Yeachan-Heo/oh-my-codex/pull/4893) fix(watcher): skip unchanged deferred dispatch request writes (#4326) (@Bellman)
- [#4894](https://github.com/Yeachan-Heo/oh-my-codex/pull/4894) fix(session-context): withhold leader-only Ralph gate and launch appendix from child sessions (#4863) (@Bellman)
- [#4895](https://github.com/Yeachan-Heo/oh-my-codex/pull/4895) fix(notify-hook): queue busy leader idle reminders with Tab (#4330) (@Bellman)

## Validation

See [docs/qa/release-readiness-0.28.12.md](./qa/release-readiness-0.28.12.md).
