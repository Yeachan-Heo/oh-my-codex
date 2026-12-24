# oh-my-codex v0.28.8

Original target date: 2026-12-24

## Highlights

- **Notepad working section mapping:** `notepad_read` and notepad section updates now map `working` to the `WORKING MEMORY` heading and match Markdown headings on whole lines (#4857).
- **Rust direct-literal newline parity:** Rust tmux direct literal sends now replace CR, LF, and CRLF with spaces, matching the TypeScript transport so newlines cannot act as submit keypresses (#4858; #4330).
- **Durable anchor target verification:** the progressive-guidance measurement harness now checks the anchor heading target in addition to the canonical link and accepts a `--template` override (#4859; #4524).
- **Padded policy separator matching:** managed digest baseline matching normalizes whitespace-padded policy separators into canonical blank-line variants (#4861; #4578).
- **Fewer leader git probes:** leader activity checks and the notify fallback watcher skip branch git probes when HUD or leader runtime activity is already fresh (#4862; #4326).
- **Generated agent TOML escaping:** generated native agent TOML now escapes backslashes and control characters in basic and multi-line strings (#4866).
- **Plugin AGENTS model-table refresh:** setup now refreshes generated-only plugin `AGENTS.md` drift limited to the model capability table (#4867; #4865).
- **SessionStart worktree guidance accuracy:** `SessionStart` re-checks worktree dirtiness before emitting persisted guidance, scopes dirty-worktree guidance to root startup sessions, and tells agents to preserve user changes rather than committing, stashing, or discarding them (#4868; #4864, #4869; #4863).
- **Wiki YAML flow array quoting:** wiki YAML flow-array parsing now respects quoted boundaries, escapes, and doubled single quotes when splitting entries (#4870).

## Versioning

Patch bump from `0.28.7` to `0.28.8` per owner directives 2026-12-16 (decide version from actual change content, not conventional-commit prefix). Included PRs: #4857, #4858, #4859, #4861, #4862, #4866, #4867, #4868, #4869, #4870. All fix existing notepad section mapping, Rust tmux literal handling, measurement harness validation, managed digest matching, leader activity probing, agent TOML escaping, generated plugin AGENTS refresh, SessionStart guidance accuracy, or wiki YAML array parsing without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

## Compatibility

No changes to configuration schemas, CLI surface, hooks, runtime delivery behavior, or persisted state.

## Verification

`release/v0.28.8` carries `dev` `7aceed46c5cfd8d415010d8a046aa03f9f9d1c5e` (PRs #4857, #4858, #4859, #4861, #4862, #4866, #4867, #4868, #4869, #4870) merged on top of `main` `9f7da9d7a3e6038ad750d298a98c7a26a8949f41` (v0.28.7). Version sync is checked with `node dist/scripts/check-version-sync.js --tag v0.28.8`, and `RELEASE_BODY.md` carries the v0.28.8 heading validated by `generate-release-body`. Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.28.8.md`.

## Contributors

Thanks to Bellman and 程序员青戈.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.28.7...v0.28.8
