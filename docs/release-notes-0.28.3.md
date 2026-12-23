# oh-my-codex v0.28.3

Original target date: 2026-12-23

## Fixed

- Direct tmux `send-keys` argv now encodes literal prompt payloads through the shared tmux literal encoder, preserving trailing `;` separators and passing the literal payload after `--` (#4828; #4330).
- The watcher leader nudge resolves the current session from the selected root (`cwd`) and emits team nudge events under the resolved state directory, so leader-nudge state follows the selected project root (#4829; #4326).
- Managed-digest stripping now preserves a single trailing separator blank line after a standalone policy block when more generated content follows, instead of dropping the following content's separator (#4830; #4523).
- `omx guidance inspect` text output now includes a `Scope` column for each source alongside the JSON snapshot, rendering the existing per-source scope data (#4831; #4578).

## Compatibility notes

- No changes to configuration, CLI surface, hooks, or persisted state.

## Versioning rationale

Patch bump from `0.28.2` to `0.28.3` per owner directives 2026-12-16 (decide version from actual change content, not conventional-commit prefix). Included PRs: #4828, #4829, #4830, #4831. All fix existing behavior or expose existing inspection data in the text view without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

## Merged PR inventory

- [#4828](https://github.com/Yeachan-Heo/oh-my-codex/pull/4828) fix(tmux-hook-engine): preserve literal payloads in send argv (#4330) (@Yeachan-Heo)
- [#4829](https://github.com/Yeachan-Heo/oh-my-codex/pull/4829) fix(hud): read watcher leader nudge state from selected root (#4326) (@Yeachan-Heo)
- [#4830](https://github.com/Yeachan-Heo/oh-my-codex/pull/4830) fix(guidance): preserve policy block trailing separator in managed digest (@Yeachan-Heo)
- [#4831](https://github.com/Yeachan-Heo/oh-my-codex/pull/4831) fix(guidance): include source scope in inspect text output (#4578) (@Yeachan-Heo)

## Validation

See [docs/qa/release-readiness-0.28.3.md](./qa/release-readiness-0.28.3.md).
