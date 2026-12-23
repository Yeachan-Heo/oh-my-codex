# oh-my-codex v0.28.2

Original target date: 2026-12-23

## Highlights

- **Progressive guidance baseline:** the static measurement for #4524 / epic #4578 slice S6 is rebased onto current `dev`, reporting the canonical template and all eight production renders after template compaction and native `SessionStart` delivery (#4821).
- **Team tmux separator encoding:** direct tmux argv encoding now preserves trailing `;` separators for `team set-buffer` payloads as well as `send-keys` (#4822).
- **Watcher compaction cadence:** the notify fallback watcher rate-limits delivery-store compaction to once per hour per process instead of on every cycle (#4824).
- **Managed digest policy blocks:** stripping standalone policy blocks without a trailing blank no longer drops a preceding blank line when more content follows (#4825).
- **Team worker override warning:** `omx guidance inspect --profile worker` flags an active `OMX_MODEL_INSTRUCTIONS_FILE` override whose target was not inspected (#4826).

## Versioning

Patch bump from `0.28.1` to `0.28.2` per owner directives 2026-12-16 (decide version from actual change content, not conventional-commit prefix). Included PRs: #4821, #4822, #4824, #4825, #4826. All fix existing behavior or rebase measurement documentation without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

## Compatibility

No changes to configuration schemas, CLI surface, hooks, or persisted state. The new guidance inspect warning is informational only and does not alter inspection targets.

## Verification

`release/v0.28.2` carries `dev` `ab06512c6d17989c63776dc62f6b1582907af469` (PRs #4821, #4822, #4824, #4825, #4826) merged on top of `main` `7d3aa4f8228820d53e21825eb56cec58e91007cf` (v0.28.1). Version sync is checked with `node dist/scripts/check-version-sync.js --tag v0.28.2`, and `RELEASE_BODY.md` carries the v0.28.2 heading validated by `generate-release-body`. Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.28.2.md`.

## Contributors

Thanks to Bellman.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.28.1...v0.28.2
