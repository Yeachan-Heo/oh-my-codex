# oh-my-codex v0.29.2

Original target date: 2026-12-25

## Highlights

- Progressive-guidance baseline revisions and measured-source assertions now track the latest measured sources and Team-worker delivery changes (#4930, #4932, #4939; #4524, #4863).
- Merging legacy AGENTS.md now preserves deleted legacy model-table row edits and detects legacy model-table use-case edits instead of overwriting or missing them (#4933, #4941; #4578).
- The notify fallback watcher now reuses the interactive gate result within a cycle and reads `session.json` once per idle cycle (#4934, #4942; #4326).
- Queue-first busy worker-stop handling now sends a queue-first leader nudge when a Codex worker stops (#4935; #4330).
- Session search snippets now walk context by code point so emoji and other surrogate-pair characters stay intact (#4936).
- Session-context native hooks now withhold the active subagent summary from subagent children so the `[Subagents]` marker stays leader-only (#4940; #4863).
- The Hermes bridge now waits for tmux text to settle before sending submit keys (#4944).

## Fixes

- Refreshed the progressive-guidance baseline revision and measured-source assertions after progressive-guidance source and Team-worker delivery changes (#4930, #4932, #4939; #4524, #4863).
- Preserved deleted legacy model-table row edits and detected legacy model-table use-case edits when merging legacy AGENTS.md (#4933, #4941; #4578).
- Reused the interactive gate result within a watcher cycle and read `session.json` once per idle cycle (#4934, #4942; #4326).
- Sent a queue-first leader nudge for busy worker-stop handling when a Codex worker stops (#4935; #4330).
- Kept emoji and other surrogate-pair characters intact in session search snippets (#4936).
- Withheld the active subagent summary from subagent children in session-context delivery (#4940; #4863).
- Waited for tmux text to settle before sending Hermes bridge submit keys (#4944).

## Documentation

- Recorded the accepted composer boundary and marked the #4330 research notes as historical (#4938).

## Compatibility notes

- No breaking changes to existing configuration, CLI commands, hooks, or runtime delivery behavior.
- Legacy AGENTS.md merges may now report conflicts while preserving deleted model-table rows and detecting legacy model-table use-case edits, session search snippets no longer split surrogate pairs, subagent children no longer receive the leader-only `[Subagents]` state marker, and Hermes tmux submit keys wait for text to settle.

## Versioning rationale

Patch bump from `0.29.1` to `0.29.2` per owner directives (decide version from actual change content, not conventional-commit prefix). Included PRs: #4930, #4932, #4933, #4934, #4935, #4936, #4938, #4939, #4940, #4941, #4942, #4944. All twelve are fixes, tests, or documentation with no new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability, so this is a patch release rather than a minor release.

## Merged PR inventory

- [#4930](https://github.com/Yeachan-Heo/oh-my-codex/pull/4930) fix(guidance): refresh progressive baseline revision after measured source changes (#4524) (@Bellman)
- [#4932](https://github.com/Yeachan-Heo/oh-my-codex/pull/4932) fix(guidance): align progressive baseline after Team-worker delivery (#4863) (@Bellman)
- [#4933](https://github.com/Yeachan-Heo/oh-my-codex/pull/4933) fix(guidance): preserve deleted legacy model-table row edits (#4578) (@Bellman)
- [#4934](https://github.com/Yeachan-Heo/oh-my-codex/pull/4934) fix(watcher): reuse interactive gate result within a cycle (#4326) (@Bellman)
- [#4935](https://github.com/Yeachan-Heo/oh-my-codex/pull/4935) fix(notify-hook): queue-first busy worker-stop leader nudge (#4330) (@Bellman)
- [#4936](https://github.com/Yeachan-Heo/oh-my-codex/pull/4936) fix(session): keep emoji intact in search snippets (@Oscar)
- [#4938](https://github.com/Yeachan-Heo/oh-my-codex/pull/4938) docs: record accepted composer boundary and mark #4330 research as historical (@Bellman)
- [#4939](https://github.com/Yeachan-Heo/oh-my-codex/pull/4939) fix(guidance): refresh progressive baseline revision after measured source change (#4524) (@Bellman)
- [#4940](https://github.com/Yeachan-Heo/oh-my-codex/pull/4940) fix(session-context): withhold active subagent summary from children (#4863) (@Bellman)
- [#4941](https://github.com/Yeachan-Heo/oh-my-codex/pull/4941) fix(guidance): detect legacy model-table use-case edits (#4578) (@Bellman)
- [#4942](https://github.com/Yeachan-Heo/oh-my-codex/pull/4942) fix(watcher): read session.json once per idle cycle (#4326) (@Bellman)
- [#4944](https://github.com/Yeachan-Heo/oh-my-codex/pull/4944) fix(hermes): wait for tmux text settle before submit keys (@Bellman)

## Validation

See [docs/qa/release-readiness-0.29.2.md](./qa/release-readiness-0.29.2.md).

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.29.1...v0.29.2
