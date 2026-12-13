# oh-my-codex v0.22.68

Released: 2026-12-13

Compare range: `v0.22.67..release/0.22.68` (full changelog: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.67...v0.22.68)

## Highlights

- `omx mission` no longer runs tasks inside multiline HTML comments, including adjacent comment blocks on one line (#4463, #4465; fixes #4462).
- Active run-state no longer carries a stale `lifecycle_outcome` (#4466).
- The URL reader preserves the logical `final_url` and resolves each redirect hop once (#4467).
- The code-review skill binds PR reviews to the reviewed head SHA and tracks follow-up during the active session (#4402).

## Fixes / compatibility notes

- Mission parsing strips leading HTML comments before reading a task on the same line. It preserves literal inline text and source line numbers.
- No migration steps. Run `omx update` to upgrade.

## Merged PR inventory

- [#4463](https://github.com/Yeachan-Heo/oh-my-codex/pull/4463) fix(mission): ignore multiline HTML comments in mission files (@nurlanmnn)
- [#4465](https://github.com/Yeachan-Heo/oh-my-codex/pull/4465) fix(mission): keep adjacent HTML comment blocks out of the task list (@Yeachan-Heo)
- [#4466](https://github.com/Yeachan-Heo/oh-my-codex/pull/4466) fix(runtime): do not leak stale lifecycle_outcome into active run-state (@xqnode)
- [#4467](https://github.com/Yeachan-Heo/oh-my-codex/pull/4467) fix(url-reader): preserve logical final_url and resolve each redirect hop once (@xiaobai-Lethe)
- [#4402](https://github.com/Yeachan-Heo/oh-my-codex/pull/4402) docs(code-review): track history through merge (@iqdoctor)
- [#4468](https://github.com/Yeachan-Heo/oh-my-codex/pull/4468) chore: back-merge v0.22.67 into dev (internal)

Draft #4323 is excluded.

## Validation

See [docs/qa/release-readiness-0.22.68.md](./qa/release-readiness-0.22.68.md).
