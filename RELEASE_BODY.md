# oh-my-codex v0.28.3

Original target date: 2026-12-23

## Highlights

- **tmux literal send argv encoding:** direct tmux `send-keys` argv now goes through the shared tmux literal encoder so literal prompt payloads keep trailing `;` separators intact and are sent after `--` (#4828; #4330).
- **Watcher leader nudge root resolution:** the watcher leader nudge resolves the current session from the selected project root and emits nudge events under the resolved state directory (#4829; #4326).
- **Managed digest policy block separators:** stripping a standalone policy block no longer removes the single trailing separator blank line when generated content follows (#4830; #4523).
- **Guidance inspect source scope:** `omx guidance inspect` text output now includes a `Scope` column for each source, matching the existing JSON snapshot data (#4831; #4578).

## Versioning

Patch bump from `0.28.2` to `0.28.3` per owner directives 2026-12-16 (decide version from actual change content, not conventional-commit prefix). Included PRs: #4828, #4829, #4830, #4831. All fix existing behavior or expose existing inspection data in the text view without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

## Compatibility

No changes to configuration schemas, CLI surface, hooks, or persisted state. The guidance inspect text change adds a `Scope` column to an existing tab-separated output row.

## Verification

`release/v0.28.3` carries `dev` `2ed65593946143fccd8a2d111b36a584a7b3cc47` (PRs #4828, #4829, #4830, #4831) merged on top of `main` `b0b8412223a6e0bbe07806d626148884837b849f` (v0.28.2). Version sync is checked with `node dist/scripts/check-version-sync.js --tag v0.28.3`, and `RELEASE_BODY.md` carries the v0.28.3 heading validated by `generate-release-body`. Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.28.3.md`.

## Contributors

Thanks to Bellman.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.28.2...v0.28.3
