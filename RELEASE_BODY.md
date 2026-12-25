# oh-my-codex v0.28.13

Original target date: 2026-12-25

## Highlights

- **Reuse cached active-team pane probe across idle cycles:** the notify fallback watcher now reuses the cached active-team pane probe across idle cycles (#4899; #4326).
- **Remove unused runtime-overlay contract and maintainer path:** the unused runtime-overlay contract and maintainer path are now removed (#4898; #4863).
- **Account for template compaction in guidance baseline:** the progressive-guidance measurement baseline now accounts for current template compaction (#4900; #4524).
- **Match baselines with six padded policy blocks:** managed baseline matching now accepts six padded policy blocks (#4902; #4578).
- **Guard code simplifier composer send:** code simplifier composer sends are now guarded before logging the trigger (#4901; #4330).

## Versioning

Patch bump from `0.28.12` to `0.28.13` per owner directives 2026-12-16 (decide version from actual change content, not conventional-commit prefix). Included PRs: #4899, #4898, #4900, #4902, #4901. All fix existing active-team pane probe caching, unused runtime-overlay contract removal, progressive-guidance measurement baseline drift after template compaction, padded policy-block baseline matching, or code simplifier composer send handling without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

## Compatibility

No changes to configuration schemas, CLI surface, hooks, runtime delivery behavior, or persisted state.

## Verification

`release/v0.28.13` carries `dev` `6bc87035a5477bf5deba56726f74ceccf0a3dea2` (PRs #4899, #4898, #4900, #4902, #4901) merged on top of `main` `cecf7620b3f0100da088bdd3e5efa5f597937f0d` (v0.28.12). Version sync is checked with `node dist/scripts/check-version-sync.js --tag v0.28.13`, and `RELEASE_BODY.md` carries the v0.28.13 heading validated by `generate-release-body`. Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.28.13.md`.

## Contributors

Thanks to Bellman.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.28.12...v0.28.13
