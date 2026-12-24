# oh-my-codex v0.28.11

Original target date: 2026-12-24

## Fixed

- Progressive-guidance measurement baseline docs and tests are now kept in sync (#4883; #4524).
- Legacy guidance baseline matching now accepts padded adjacent policy blocks (#4885; #4578).
- AGENTS guidance now uses single delegation and verification statements (#4886; #4863).
- The authority-health watcher now honors the adaptive poll interval (#4887; #4326).
- Opt-in shared registry stdio setup with Claude-Mem is now documented (#4888).
- Queue-first Tab behavior is now kept on dispatch retries (#4889; #4330).

## Compatibility notes

- No changes to configuration, CLI surface, hooks, runtime delivery behavior, or persisted state.

## Versioning rationale

Patch bump from `0.28.10` to `0.28.11` per owner directives 2026-12-16 (decide version from actual change content, not conventional-commit prefix). Included PRs: #4883, #4885, #4886, #4887, #4888, #4889. All fix existing progressive-guidance measurement baseline sync, legacy guidance baseline matching, AGENTS guidance statements, authority-health watcher polling, documentation for opt-in shared MCP registry setup, or dispatch retry behavior without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

## Merged PR inventory

- [#4883](https://github.com/Yeachan-Heo/oh-my-codex/pull/4883) test(guidance): keep progressive measurement baseline in sync (#4524) (@Bellman)
- [#4885](https://github.com/Yeachan-Heo/oh-my-codex/pull/4885) fix(guidance): match legacy baselines with padded adjacent policy blocks (#4578) (@Bellman)
- [#4886](https://github.com/Yeachan-Heo/oh-my-codex/pull/4886) fix(guidance): single delegation and verification statements (#4863) (@Bellman)
- [#4887](https://github.com/Yeachan-Heo/oh-my-codex/pull/4887) fix(watcher): honor adaptive poll interval for authority health (#4326) (@Bellman)
- [#4888](https://github.com/Yeachan-Heo/oh-my-codex/pull/4888) docs(mcp): document opt-in shared registry stdio setup with Claude-Mem (@ajsai47)
- [#4889](https://github.com/Yeachan-Heo/oh-my-codex/pull/4889) fix(notify-hook): keep queue-first Tab on dispatch retries (#4330) (@Bellman)

## Validation

See [docs/qa/release-readiness-0.28.11.md](./qa/release-readiness-0.28.11.md).
