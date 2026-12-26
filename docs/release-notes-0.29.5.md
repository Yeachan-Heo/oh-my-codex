# oh-my-codex v0.29.5

Original target date: 2026-12-26

## Highlights

- **Offline progressive-guidance candidate layer budget reported:** the offline measurement script now assigns every measured canonical template module to its proposed candidate layer from the #4524 migration map, reports exact L0/L1/L2/operator/unclassified byte totals (report schema version 4), and adds offline target estimates to the report. The budget shows L0 at 9,411 B and staged L0+L1 at 13,101 B, so neither provisional 5–8 KB / 8–12 KB target is reachable by whole-module relocation alone; this remains static template accounting with no rendered candidate or runtime delivery change (#4959; #4524).
- **Legacy four-column model-table heading and role edits preserved:** refreshing recordless legacy four-column model-table-only `AGENTS.md` files now treats edited headings, separator rows, and role rows as local-edit conflicts instead of migrating them as stale generated content, while still normalizing the legacy provider note and ignoring narrow placeholder tables (#4960; #4578; refs #4523).
- **Watcher reuses cycle session scope for active-team nudge:** the notify fallback watcher now passes its cycle session state and scoped state directories into the active-team leader nudge, deep-interview gate, and HUD staleness check, avoiding repeated `session.json` pointer reads and state-dir rescoping within an idle cycle (#4961; #4326).

## Fixes

- Preserved edited headings, separator rows, and role rows in recordless legacy four-column model-table-only `AGENTS.md` files as local-edit conflicts, recognized the legacy provider note, and ignored narrow placeholder model tables (#4960; #4578; refs #4523).
- Reused the watcher cycle session scope for active-team leader nudge evaluation, the deep-interview gate, Team state candidate directories, and leader HUD staleness checks (#4961; #4326).
- Reported the offline module-level candidate layer budget and per-target offline estimates in the progressive-guidance measurement output and report (#4959; #4524).

## Compatibility notes

- No breaking changes to existing configuration, CLI commands, hooks, or runtime delivery behavior.
- Recordless legacy four-column model-table-only `AGENTS.md` files with edited headings or roles now report a conflict instead of being refreshed; the legacy provider note is normalized during migration (#4960).
- The progressive-guidance layer budget is internal measurement tooling (`schemaVersion` 4) and does not change runtime, templates, or default guidance delivery (#4959).
- The notify fallback watcher now resolves active-team leader nudge session state and scoped state directories from the cycle scope; behavior is unchanged except for reduced repeated state reads within a cycle (#4961).

## Versioning rationale

Patch bump from `0.29.4` to `0.29.5` per owner directives (decide version from actual change content, not conventional-commit prefix, and keep patch bumps for fix-only releases). Included PRs: #4959, #4960, #4961. #4959 extends internal offline measurement reporting and documentation with no user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability; #4960 and #4961 are fixes. This is a patch release rather than a minor release.

## Merged PR inventory

- [#4959](https://github.com/Yeachan-Heo/oh-my-codex/pull/4959) feat(guidance): report offline candidate layer budget (#4524) (@Bellman)
- [#4960](https://github.com/Yeachan-Heo/oh-my-codex/pull/4960) fix(guidance): preserve legacy four-column model-table heading and role edits (#4578) (#4960) (@Bellman)
- [#4961](https://github.com/Yeachan-Heo/oh-my-codex/pull/4961) fix(watcher): reuse cycle session scope for active-team nudge (#4326) (#4961) (@Bellman)

## Validation

See [docs/qa/release-readiness-0.29.5.md](./qa/release-readiness-0.29.5.md).

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.29.4...v0.29.5
