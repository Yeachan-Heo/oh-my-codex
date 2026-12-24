# oh-my-codex v0.28.8

Original target date: 2026-12-24

## Fixed

- `notepad_read` and notepad section operations now map `working` to the `WORKING MEMORY` heading and match Markdown section headers on whole lines (#4857).
- Rust direct literal tmux sends now replace CR, LF, and CRLF with spaces, matching the TypeScript direct-literal transport so newlines cannot act as submit keypresses (#4858; #4330).
- The progressive-guidance measurement harness now verifies the durable runtime invariants anchor heading target as well as the canonical link and supports a `--template` override for negative-path checks (#4859; #4524).
- Managed digest baseline matching now normalizes whitespace-padded policy separators into canonical blank-line variants (#4861; #4578).
- The notify fallback watcher and leader activity checks now skip leader branch git probes when HUD or leader runtime activity is already fresh (#4862; #4326).
- Generated native agent TOML now escapes backslashes and control characters in basic and multi-line strings (#4866).
- Setup now auto-refreshes generated-only plugin `AGENTS.md` drift limited to the model capability table (#4867; #4865).
- `SessionStart` now re-checks current worktree dirtiness before emitting persisted dirty-worktree guidance (#4868; #4864).
- Dirty-worktree guidance is now scoped to root startup sessions and tells agents to preserve user changes rather than committing, stashing, or discarding them (#4869; #4863).
- Wiki YAML flow-array parsing now respects quoted boundaries, escapes, and doubled single quotes when splitting entries (#4870).

## Compatibility notes

- No changes to configuration, CLI surface, hooks, runtime delivery behavior, or persisted state.

## Versioning rationale

Patch bump from `0.28.7` to `0.28.8` per owner directives 2026-12-16 (decide version from actual change content, not conventional-commit prefix). Included PRs: #4857, #4858, #4859, #4861, #4862, #4866, #4867, #4868, #4869, #4870. All fix existing notepad section mapping, Rust tmux literal handling, measurement harness validation, managed digest matching, leader activity probing, agent TOML escaping, generated plugin AGENTS refresh, SessionStart guidance accuracy, or wiki YAML array parsing without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

## Merged PR inventory

- [#4857](https://github.com/Yeachan-Heo/oh-my-codex/pull/4857) fix(mcp): map notepad_read working section to WORKING MEMORY heading (@xqnode)
- [#4858](https://github.com/Yeachan-Heo/oh-my-codex/pull/4858) fix(mux): keep CR/LF out of Rust direct literal sends (#4330) (@Yeachan-Heo)
- [#4859](https://github.com/Yeachan-Heo/oh-my-codex/pull/4859) fix(guidance): verify durable anchor target in measurement harness (#4524) (@Yeachan-Heo)
- [#4861](https://github.com/Yeachan-Heo/oh-my-codex/pull/4861) fix(guidance): ignore whitespace-padded policy separators in managed digest (#4578) (@Yeachan-Heo)
- [#4862](https://github.com/Yeachan-Heo/oh-my-codex/pull/4862) fix(watcher): skip leader git probes when HUD activity is fresh (#4326) (@Yeachan-Heo)
- [#4866](https://github.com/Yeachan-Heo/oh-my-codex/pull/4866) fix(agents): escape backslashes and control chars in generated agent TOML (@xqnode)
- [#4867](https://github.com/Yeachan-Heo/oh-my-codex/pull/4867) fix(setup): auto-refresh generated-only plugin AGENTS model-table drift (#4865) (@Yeachan-Heo)
- [#4868](https://github.com/Yeachan-Heo/oh-my-codex/pull/4868) fix(hooks): re-check worktree dirtiness on SessionStart (#4864) (@Yeachan-Heo)
- [#4869](https://github.com/Yeachan-Heo/oh-my-codex/pull/4869) fix(session-context): scope dirty worktree guidance to root startup (#4863) (@Yeachan-Heo)
- [#4870](https://github.com/Yeachan-Heo/oh-my-codex/pull/4870) fix(wiki): respect quoted boundaries when splitting YAML flow arrays (@xqnode)

## Validation

See [docs/qa/release-readiness-0.28.8.md](./qa/release-readiness-0.28.8.md).
