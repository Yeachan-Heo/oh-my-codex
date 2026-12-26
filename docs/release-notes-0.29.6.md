# oh-my-codex v0.29.6

Original target date: 2026-12-26

## Highlights

- **Rendered progressive-guidance candidate layer budgets reported per setup profile:** the offline measurement script now partitions each production `renderAgentsTemplate` output through the existing module parser and whole-module candidate layer assignment, adding rendered L0/L1/L2/operator budgets, canonical deltas, and provisional range evidence for all eight setup profiles (report schema version 5). Baseline production renders put the rendered L0 subset inside 5–8 KB for six of eight profiles (6,485–7,965 B) and the rendered L0+L1 subset inside 8–12 KB for all eight profiles (9,844–11,764 B), while the two plugin/Team-enabled profiles exceed 8 KB for rendered L0; no extracted candidate template exists and live trials remain unobserved (#4965; #4524).
- **Worker status read once per leader nudge cycle:** the notify hook leader nudge now derives `allWorkersIdle` from the team progress snapshot it already reads instead of reading each worker's `status.json` separately, so each worker status is read once per idle active-team cycle (#4964; #4326).
- **Progressive-guidance baseline revision refreshed:** `scripts/progressive-guidance/RESULTS.md` now records the baseline `dev` revision matching the measured source after the #4960 legacy model-table migration change (#4963; #4578).

## Fixes

- The notify hook leader nudge now derives all-workers-idle from the team progress snapshot instead of reading each worker status separately, avoiding duplicate worker status reads within an idle active-team cycle (#4964; #4326).
- Reported production-rendered module-level candidate layer budgets, canonical deltas, and provisional range evidence for all eight setup profiles in the progressive-guidance measurement output and report (#4965; #4524).
- Refreshed the progressive-guidance baseline revision in `RESULTS.md` to match the measured source (#4963; #4578).

## Compatibility notes

- No breaking changes to existing configuration, CLI commands, hooks, or runtime delivery behavior.
- The rendered layer budget is internal measurement tooling (`schemaVersion` 5) and does not change runtime, templates, or default guidance delivery (#4965).
- The notify hook leader nudge now reuses the team progress snapshot for worker idle status; behavior is unchanged except for reduced repeated `status.json` reads within an idle active-team cycle (#4964).

## Versioning rationale

Patch bump from `0.29.5` to `0.29.6` per owner directives (decide version from actual change content, not conventional-commit prefix, and keep patch bumps for fix-only releases). Included PRs: #4963, #4964, #4965. #4965 extends internal offline measurement reporting and documentation with no user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability; #4963 is a documentation baseline refresh and #4964 is a fix. This is a patch release rather than a minor release.

## Merged PR inventory

- [#4963](https://github.com/Yeachan-Heo/oh-my-codex/pull/4963) fix(guidance): refresh progressive baseline revision (#4578) (@Bellman)
- [#4964](https://github.com/Yeachan-Heo/oh-my-codex/pull/4964) fix(watcher): read worker status once per leader nudge cycle (#4326) (@Bellman)
- [#4965](https://github.com/Yeachan-Heo/oh-my-codex/pull/4965) feat(guidance): report rendered layer budgets per setup profile (#4524) (@Bellman)

## Validation

See [docs/qa/release-readiness-0.29.6.md](./qa/release-readiness-0.29.6.md).

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.29.5...v0.29.6
