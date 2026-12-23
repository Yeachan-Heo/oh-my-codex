# oh-my-codex v0.28.4

Original target date: 2026-12-23

## Fixed

- Guarded and native tmux sends now route literal payloads through the shared literal argv encoder and quote `;` command separators, preserving trailing `;` payloads and passing literal text after `--` (#4833; #4330).
- Team progress evidence reuses a short-lived per-path git activity cache when polling the same worktrees on each tick, avoiding repeated git activity reads (#4834; #4326).
- Managed `AGENTS.md` refresh now preserves an external user policy projection located outside the managed block instead of relocating it when regenerating the managed content (#4835; #4523).
- Managed-digest stripping now recognizes a user policy block padded with blank lines at the end of the digest and removes both surrounding separators, ignoring the blank-padded policy block (#4836; #4578).

## Compatibility notes

- No changes to configuration, CLI surface, hooks, or persisted state.

## Versioning rationale

Patch bump from `0.28.3` to `0.28.4` per owner directives 2026-12-16 (decide version from actual change content, not conventional-commit prefix). Included PRs: #4833, #4834, #4835, #4836. All fix existing behavior without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

## Merged PR inventory

- [#4833](https://github.com/Yeachan-Heo/oh-my-codex/pull/4833) fix(tmux): preserve literal payloads in guarded and native sends (#4330) (@Yeachan-Heo)
- [#4834](https://github.com/Yeachan-Heo/oh-my-codex/pull/4834) fix(watcher): reuse git activity cache for team progress evidence (#4326) (@Yeachan-Heo)
- [#4835](https://github.com/Yeachan-Heo/oh-my-codex/pull/4835) fix(guidance): preserve external policy projection placement on refresh (#4523) (@Yeachan-Heo)
- [#4836](https://github.com/Yeachan-Heo/oh-my-codex/pull/4836) fix(guidance): ignore blank-padded user policy at end of managed digest (#4578) (@Yeachan-Heo)

## Validation

See [docs/qa/release-readiness-0.28.4.md](./qa/release-readiness-0.28.4.md).
