# oh-my-codex v0.29.3

Original target date: 2026-12-25

## Highlights

- **Progressive worker composition measured:** progressive-guidance static measurement now covers production single-workspace worker instruction composition (worker base and role-prompt bytes) plus a duplicate-scope fixture, updating the recorded baseline (#4947; #4524).
- **Team dispatch runtime authority probed once:** the notify fallback watcher now reuses the runtime authority result within an idle active-team cycle instead of probing runtime authority files repeatedly during team dispatch (#4948; #4326).
- **Edited legacy model-table headers preserved:** refreshing or merging a recordless legacy model-table-only AGENTS.md now preserves a locally edited model-table header as a conflict instead of migrating it as stale generated content (#4950; #4578).
- **Ralph pane authority format balanced:** the notify fallback watcher now emits a balanced tmux format expression for Ralph pane authority (#4943; #4937).
- **Mirrored search hits counted once:** session search now pairs mirrored `event_msg` and `response_item` hits by message content, ordered images, and message phase and counts each mirror once before applying the result limit, while keeping distinct attachments and repeated single-source messages (#4951).
- **Windows runtime CODEX_HOME socket paths bounded:** Windows runtime CODEX_HOME selection now keeps the managed app-server control socket under the 108-byte SUN_LEN limit, falling back to short temporary runtime homes and reporting a clear error when no candidate fits (#4952; #4946).

## Fixes

- Extended progressive-guidance static measurement to production worker instruction composition and a duplicate-scope fixture (#4947; #4524).
- Reused the runtime authority probe across team dispatch within an idle active-team cycle (#4948; #4326).
- Preserved edited legacy model-table headers in recordless model-table-only AGENTS.md files instead of treating them as migratable stale content (#4950; #4578).
- Balanced the Ralph pane authority tmux format expression in the notify fallback watcher (#4943; #4937).
- Counted mirrored session-search hits once before applying the result limit while preserving distinct attachments, phases, and repeated messages (#4951).
- Kept Windows runtime CODEX_HOME managed app-server socket paths under the SUN_LEN limit with short temporary fallbacks and an explicit error when none fits (#4952; #4946).

## Compatibility notes

- No breaking changes to existing configuration, CLI commands, hooks, or runtime delivery behavior.
- Windows runtime CODEX_HOME selection may now use the `ch` layout or a short `omx-rh-*` temporary runtime home when the default socket path would exceed the 108-byte SUN_LEN limit; runtime home discovery and hook mirror detection recognize both layouts.
- Session search now counts mirrored event/response hits once per message, so result limits are no longer consumed by duplicate mirrors; distinct attachments and message phases remain separate results.

## Versioning rationale

Patch bump from `0.29.2` to `0.29.3` per owner directives (decide version from actual change content, not conventional-commit prefix, and keep patch bumps for fix-only releases). Included PRs: #4943, #4947, #4948, #4950, #4951, #4952. All six are fixes or measurement/test updates with no new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability, so this is a patch release rather than a minor release.

## Merged PR inventory

- [#4943](https://github.com/Yeachan-Heo/oh-my-codex/pull/4943) fix(notify-fallback): balance Ralph pane authority format (#4937) (@Bellman)
- [#4947](https://github.com/Yeachan-Heo/oh-my-codex/pull/4947) fix(guidance): measure progressive worker instruction composition (#4524) (@Bellman)
- [#4948](https://github.com/Yeachan-Heo/oh-my-codex/pull/4948) fix(watcher): avoid duplicate runtime authority probes in team dispatch (#4326) (@Bellman)
- [#4950](https://github.com/Yeachan-Heo/oh-my-codex/pull/4950) fix(guidance): preserve edited legacy model-table headers (#4578) (@Bellman)
- [#4951](https://github.com/Yeachan-Heo/oh-my-codex/pull/4951) fix(session): count mirrored search hits once before applying the limit (@wufei-png)
- [#4952](https://github.com/Yeachan-Heo/oh-my-codex/pull/4952) fix(windows): keep runtime CODEX_HOME under SUN_LEN socket limit (@Bellman)

## Validation

See [docs/qa/release-readiness-0.29.3.md](./qa/release-readiness-0.29.3.md).

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.29.2...v0.29.3
