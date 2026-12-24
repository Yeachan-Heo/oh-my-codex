# oh-my-codex v0.28.11

Original target date: 2026-12-24

## Highlights

- **Progressive-guidance measurement baseline sync:** progressive-guidance measurement baseline docs and tests are now kept in sync (#4883; #4524).
- **Padded adjacent policy blocks in legacy baselines:** legacy guidance baseline matching now accepts files containing padded adjacent policy blocks (#4885; #4578).
- **Single delegation and verification statements:** AGENTS guidance now uses one delegation statement and one verification statement (#4886; #4863).
- **Adaptive poll interval for authority health:** the authority-health watcher now honors the adaptive poll interval (#4887; #4326).
- **Opt-in shared registry stdio setup docs:** documentation now covers opt-in shared registry stdio setup with Claude-Mem (#4888).
- **Queue-first Tab on dispatch retries:** queue-first Tab behavior is now kept on dispatch retries (#4889; #4330).

## Versioning

Patch bump from `0.28.10` to `0.28.11` per owner directives 2026-12-16 (decide version from actual change content, not conventional-commit prefix). Included PRs: #4883, #4885, #4886, #4887, #4888, #4889. All fix existing progressive-guidance measurement baseline sync, legacy guidance baseline matching, AGENTS guidance statements, authority-health watcher polling, documentation for opt-in shared MCP registry setup, or dispatch retry behavior without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

## Compatibility

No changes to configuration schemas, CLI surface, hooks, runtime delivery behavior, or persisted state.

## Verification

`release/v0.28.11` carries `dev` `2d9d92973371a9bb27d90d2bc1e6e79ef6f5d0b9` (PRs #4883, #4885, #4886, #4887, #4888, #4889) merged on top of `main` `86be250fcac38e4872b72adb8d76fef02c2b7952` (v0.28.10). Version sync is checked with `node dist/scripts/check-version-sync.js --tag v0.28.11`, and `RELEASE_BODY.md` carries the v0.28.11 heading validated by `generate-release-body`. Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.28.11.md`.

## Contributors

Thanks to Bellman and AJ Green.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.28.10...v0.28.11
