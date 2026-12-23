# oh-my-codex v0.28.1

Original target date: 2026-12-23

## Fixed

- **HUD session duration rounding:** `renderSessionDuration` now rounds elapsed time to whole minutes once before splitting into hours and minutes, so 59m 40s renders `session:1h0m` instead of `session:60m` and 2h 59m 40s renders `session:3h0m` instead of `session:2h60m`; the seconds branch and all other duration renderings are unchanged (#4819).

## Compatibility notes

- No changes to configuration, CLI surface, hooks, or persisted state.

## Versioning rationale

Patch bump from `0.28.0` to `0.28.1` per owner directives 2026-12-16 (decide version from actual change content, not conventional-commit prefix). Included PRs: #4819. #4819 fixes existing HUD session duration rounding display without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

## Merged PR inventory

- [#4819](https://github.com/Yeachan-Heo/oh-my-codex/pull/4819) fix(hud): carry rounded session minutes into the hour (@SwastikTripathi)

## Validation

See [docs/qa/release-readiness-0.28.1.md](./qa/release-readiness-0.28.1.md).
