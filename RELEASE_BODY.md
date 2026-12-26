# oh-my-codex v0.29.6

Original target date: 2026-12-26

## Highlights

- **Rendered progressive-guidance candidate layer budgets reported per setup profile:** the offline measurement script now partitions each production `renderAgentsTemplate` output through the existing module parser and whole-module candidate layer assignment, adding rendered L0/L1/L2/operator budgets, canonical deltas, and provisional range evidence for all eight setup profiles (report schema version 5). Baseline production renders put the rendered L0 subset inside 5–8 KB for six of eight profiles (6,485–7,965 B) and the rendered L0+L1 subset inside 8–12 KB for all eight profiles (9,844–11,764 B), while the two plugin/Team-enabled profiles exceed 8 KB for rendered L0; no extracted candidate template exists and live trials remain unobserved (#4965; #4524).
- **Worker status read once per leader nudge cycle:** the notify hook leader nudge now derives `allWorkersIdle` from the team progress snapshot it already reads instead of reading each worker's `status.json` separately, so each worker status is read once per idle active-team cycle (#4964; #4326).
- **Progressive-guidance baseline revision refreshed:** `scripts/progressive-guidance/RESULTS.md` now records the baseline `dev` revision matching the measured source after the #4960 legacy model-table migration change (#4963; #4578).

## Versioning

Patch bump from `0.29.5` to `0.29.6` per owner directives (decide version from actual change content, not conventional-commit prefix, and keep patch bumps for fix-only releases). Included PRs: #4963, #4964, #4965. #4965 extends internal offline measurement reporting and documentation with no user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability; #4963 is a documentation baseline refresh and #4964 is a fix, so this is a patch release.

## Compatibility

No breaking changes to existing configuration schemas, hooks, CLI commands, or runtime delivery behavior. The rendered layer budget is internal measurement tooling only. The notify hook leader nudge reuses the team progress snapshot for worker idle status with no user-visible behavior change.

## Verification

`release/v0.29.6` carries `dev` `eb1ec50d625f2c2080e6d5409aa91ca3e0e11a66` (PRs #4963, #4964, #4965) merged on top of `main` `77beb52a54b65e53575eb017962791a3b2ecdcf2` (v0.29.5). Version sync is checked with `node dist/scripts/check-version-sync.js --tag v0.29.6`, and `RELEASE_BODY.md` carries the v0.29.6 heading validated by `generate-release-body`. Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.29.6.md`.

## Contributors

Thanks to Bellman.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.29.5...v0.29.6
