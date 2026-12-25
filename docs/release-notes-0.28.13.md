# oh-my-codex v0.28.13

Original target date: 2026-12-25

## Fixed

- The notify fallback watcher now reuses the cached active-team pane probe across idle cycles (#4899; #4326).
- The unused runtime-overlay contract and maintainer path are now removed (#4898; #4863).
- The progressive-guidance measurement baseline now accounts for current template compaction (#4900; #4524).
- Managed baseline matching now accepts six padded policy blocks (#4902; #4578).
- Code simplifier composer sends are now guarded before logging the trigger (#4901; #4330).

## Compatibility notes

- No changes to configuration, CLI surface, hooks, runtime delivery behavior, or persisted state.

## Versioning rationale

Patch bump from `0.28.12` to `0.28.13` per owner directives 2026-12-16 (decide version from actual change content, not conventional-commit prefix). Included PRs: #4899, #4898, #4900, #4902, #4901. All fix existing active-team pane probe caching, unused runtime-overlay contract removal, progressive-guidance measurement baseline drift after template compaction, padded policy-block baseline matching, or code simplifier composer send handling without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

## Merged PR inventory

- [#4899](https://github.com/Yeachan-Heo/oh-my-codex/pull/4899) fix(watcher): reuse cached active-team pane probe across idle cycles (#4326) (@Bellman)
- [#4898](https://github.com/Yeachan-Heo/oh-my-codex/pull/4898) fix(guidance): remove unused runtime-overlay contract and maintainer path (#4863) (@Bellman)
- [#4900](https://github.com/Yeachan-Heo/oh-my-codex/pull/4900) docs(guidance): account for current template compaction in baseline (#4524) (@Bellman)
- [#4902](https://github.com/Yeachan-Heo/oh-my-codex/pull/4902) fix(guidance): match baselines with six padded policy blocks (#4578) (@Bellman)
- [#4901](https://github.com/Yeachan-Heo/oh-my-codex/pull/4901) fix(notify-hook): guard code simplifier composer send (#4330) (@Bellman)

## Validation

See [docs/qa/release-readiness-0.28.13.md](./qa/release-readiness-0.28.13.md).
