# oh-my-codex v0.28.1

Original target date: 2026-12-23

## Highlights

- **HUD session duration rounding:** elapsed time is rounded to whole minutes once before splitting into hours and minutes, so a session 59m 40s old renders `session:1h0m` instead of `session:60m`, and one 2h 59m 40s old renders `session:3h0m` instead of `session:2h60m` (#4819).

## Versioning

Patch bump from `0.28.0` to `0.28.1` per owner directives 2026-12-16 (decide version from actual change content, not conventional-commit prefix). Included PRs: #4819. #4819 fixes existing HUD duration rounding display without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

## Compatibility

No changes to configuration, CLI surface, hooks, or persisted state. The seconds branch and all other duration renderings are unchanged.

## Verification

`release/v0.28.1` carries `dev` `8ad67e6aa778abd01467aa0e0cc5d73feac3c5c1` (PR #4819) on top of `main` `1a6d69a0ab1e527897568bc8c8a67b5f2efe03b0` (v0.28.0). Version sync is checked with `node dist/scripts/check-version-sync.js --tag v0.28.1`, and `RELEASE_BODY.md` carries the v0.28.1 heading validated by `generate-release-body`. Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.28.1.md`.

## Contributors

Thanks to @SwastikTripathi.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.28.0...v0.28.1
