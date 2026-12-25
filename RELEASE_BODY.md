# oh-my-codex v0.29.2

Original target date: 2026-12-25

## Highlights

- **Guidance baseline refreshed:** progressive-guidance baseline revisions and measured-source assertions now track the latest measured sources and Team-worker delivery changes (#4930, #4932, #4939; #4524, #4863).
- **Legacy AGENTS.md model-table merges hardened:** merging legacy AGENTS.md now preserves deleted legacy model-table row edits and detects legacy model-table use-case edits instead of overwriting or missing them (#4933, #4941; #4578).
- **Notify watcher idle-cycle work reduced:** the notify fallback watcher now reuses the interactive gate result within a cycle and reads `session.json` once per idle cycle (#4934, #4942; #4326).
- **Queue-first busy worker-stop nudges:** queue-first busy worker-stop handling now sends a queue-first leader nudge when a Codex worker stops (#4935; #4330).
- **Session search snippets stay UTF-16 safe:** session search snippets now walk context by code point so emoji and other surrogate-pair characters stay intact (#4936).
- **Leader-only subagent summary:** session-context native hooks now withhold the active subagent summary from subagent children so the `[Subagents]` marker stays leader-only (#4940; #4863).
- **Hermes tmux submit settling:** the Hermes bridge now waits for tmux text to settle before sending submit keys (#4944).

## Versioning

Patch bump from `0.29.1` to `0.29.2` per owner directives (decide version from actual change content, not conventional-commit prefix). Included PRs: #4930, #4932, #4933, #4934, #4935, #4936, #4938, #4939, #4940, #4941, #4942, #4944. All twelve are fixes, tests, or documentation with no new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability, so this is a patch release.

## Compatibility

No breaking changes to existing configuration schemas, hooks, CLI commands, or runtime delivery behavior. Legacy AGENTS.md merge conflicts may now preserve deleted model-table rows and surface legacy model-table use-case edits, session search snippets no longer split surrogate pairs, subagent children no longer receive the leader-only `[Subagents]` marker, and Hermes tmux submit keys wait for text to settle.

## Verification

`release/v0.29.2` carries `dev` `c1664b94a6e87d2d3b6755e3b1515940daa7fd18` (PRs #4930, #4932, #4933, #4934, #4935, #4936, #4938, #4939, #4940, #4941, #4942, #4944) merged on top of `main` `a31b03319115c4b044f25d44d231b62e108efe4a` (v0.29.1). Version sync is checked with `node dist/scripts/check-version-sync.js --tag v0.29.2`, and `RELEASE_BODY.md` carries the v0.29.2 heading validated by `generate-release-body`. Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.29.2.md`.

## Contributors

Thanks to Bellman and Oscar.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.29.1...v0.29.2
