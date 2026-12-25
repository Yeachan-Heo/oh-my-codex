# oh-my-codex v0.29.3

Original target date: 2026-12-25

## Highlights

- **Progressive worker composition measured:** progressive-guidance static measurement now covers production single-workspace worker instruction composition and a duplicate-scope fixture, updating the recorded baseline (#4947; #4524).
- **Team dispatch runtime authority probed once:** the notify fallback watcher now reuses the runtime authority result within an idle active-team cycle instead of probing runtime authority files repeatedly in team dispatch (#4948; #4326).
- **Edited legacy model-table headers preserved:** refreshing or merging a recordless legacy model-table-only AGENTS.md now preserves a locally edited model-table header as a conflict instead of migrating it as stale generated content (#4950; #4578).
- **Ralph pane authority format balanced:** the notify fallback watcher now emits a balanced tmux format expression for Ralph pane authority (#4943; #4937).
- **Mirrored search hits counted once:** session search now pairs mirrored `event_msg` and `response_item` hits by message content, ordered images, and message phase and counts each mirror once before applying the result limit, while keeping distinct attachments and repeated single-source messages (#4951).
- **Windows runtime CODEX_HOME socket paths bounded:** Windows runtime CODEX_HOME selection now keeps the managed app-server control socket under the 108-byte SUN_LEN limit, falling back to short temporary runtime homes and reporting a clear error when no candidate fits (#4952; #4946).

## Versioning

Patch bump from `0.29.2` to `0.29.3` per owner directives (decide version from actual change content, not conventional-commit prefix, and keep patch bumps for fix-only releases). Included PRs: #4943, #4947, #4948, #4950, #4951, #4952. All six are fixes or measurement/test updates with no new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability, so this is a patch release.

## Compatibility

No breaking changes to existing configuration schemas, hooks, CLI commands, or runtime delivery behavior. Windows runtime CODEX_HOME selection may now use the `ch` layout or a short `omx-rh-*` temporary runtime home when the default socket path would exceed the 108-byte SUN_LEN limit, and session search counts mirrored event/response hits once so result limits are no longer consumed by duplicate mirrors.

## Verification

`release/v0.29.3` carries `dev` `e71f47b074d4cb23e4cf6cc2475d5af6ed937ed3` (PRs #4943, #4947, #4948, #4950, #4951, #4952) merged on top of `main` `8c43c457d50a910d91faf50bcac4f3983804fe9d` (v0.29.2). Version sync is checked with `node dist/scripts/check-version-sync.js --tag v0.29.3`, and `RELEASE_BODY.md` carries the v0.29.3 heading validated by `generate-release-body`. Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.29.3.md`.

## Contributors

Thanks to Bellman and wufei-png.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.29.2...v0.29.3
