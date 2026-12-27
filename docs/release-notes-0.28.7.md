# oh-my-codex v0.28.7

Original target date: 2026-12-24

## Fixed

- Direct tmux `send-keys` literal argv now replaces CR, LF, and CRLF with spaces before encoding so newlines cannot act as submit keypresses in literal payloads (#4853; #4330).
- Managed baseline matching now handles files containing multiple independently padded user policy blocks by raising the bounded standalone-block variant state limit (#4854; #4523).
- Team dispatch now skips the locked preflight for idle teams when there are no runtime finalizations, no dispatch lock, and no pending local dispatch requests, avoiding unnecessary lock acquisition each cycle (#4855; #4326).
- Progressive-guidance measurement now records static render invariants for rendered output and reads the team orchestrator overlay through the session context (#4856; #4524).

## Compatibility notes

- No changes to configuration, CLI surface, hooks, runtime delivery behavior, or persisted state.

## Versioning rationale

Patch bump from `0.28.6` to `0.28.7` per owner directives 2026-12-16 (decide version from actual change content, not conventional-commit prefix). Included PRs: #4853, #4854, #4855, #4856. All fix existing tmux literal handling, managed policy matching, team dispatch preflight, or measurement harness accuracy without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

## Merged PR inventory

- [#4853](https://github.com/Yeachan-Heo/oh-my-codex/pull/4853) fix(tmux): keep CR/LF out of direct literal send argv (#4330) (@Yeachan-Heo)
- [#4854](https://github.com/Yeachan-Heo/oh-my-codex/pull/4854) fix(guidance): match baselines with multiple padded policy blocks (#4523) (@Yeachan-Heo)
- [#4855](https://github.com/Yeachan-Heo/oh-my-codex/pull/4855) fix(watcher): skip idle team dispatch lock per cycle (#4326) (@Yeachan-Heo)
- [#4856](https://github.com/Yeachan-Heo/oh-my-codex/pull/4856) fix(guidance): check static render invariants in measurement harness (#4524) (@Yeachan-Heo)

## Validation

See [docs/qa/release-readiness-0.28.7.md](./qa/release-readiness-0.28.7.md).
