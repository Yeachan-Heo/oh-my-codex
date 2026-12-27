# oh-my-codex v0.28.15

Original target date: 2026-12-25

## Fixed

- Session-context compaction guidance now frames the instruction for the next context compaction (#4912; #4863).
- The progressive-guidance historical baseline now cites the correct #4795 revision, starting byte count, and reduction delta (#4913; #4524).
- Dispatch draft detection now ignores echoed transcript trigger history outside the active composer (#4914; #4330).
- The runtime bridge now reuses the compatibility preflight and default bridge per state/environment across dispatch ticks (#4916; #4326).
- Guidance inspect text now shows ownership baseline state and record columns (#4917; #4578).

## Compatibility notes

- No changes to configuration, CLI surface, hooks, runtime delivery behavior, or persisted state.

## Versioning rationale

Patch bump from `0.28.14` to `0.28.15` per owner directives 2026-12-16 (decide version from actual change content, not conventional-commit prefix). Included PRs: #4912, #4913, #4914, #4916, #4917. All fix session-context compaction guidance wording, progressive-guidance historical baseline metadata, dispatch draft trigger detection, repeated runtime compatibility preflight checks, or guidance inspect text rendering of existing ownership baseline state without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

## Merged PR inventory

- [#4912](https://github.com/Yeachan-Heo/oh-my-codex/pull/4912) fix(session-context): frame compaction guidance for next compaction (#4863) (@Bellman)
- [#4913](https://github.com/Yeachan-Heo/oh-my-codex/pull/4913) fix(guidance): correct #4795 historical baseline revision (#4524) (@Bellman)
- [#4914](https://github.com/Yeachan-Heo/oh-my-codex/pull/4914) fix(notify-hook): ignore transcript trigger history in dispatch draft check (#4330) (@Bellman)
- [#4916](https://github.com/Yeachan-Heo/oh-my-codex/pull/4916) fix(watcher): reuse runtime compatibility preflight across dispatch ticks (#4326) (@Bellman)
- [#4917](https://github.com/Yeachan-Heo/oh-my-codex/pull/4917) fix(guidance): show ownership baseline state in inspect text (#4578) (@Bellman)

## Validation

See [docs/qa/release-readiness-0.28.15.md](./qa/release-readiness-0.28.15.md).
