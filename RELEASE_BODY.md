# oh-my-codex v0.29.5

Original target date: 2026-12-26

## Highlights

- **Offline progressive-guidance candidate layer budget reported:** the offline measurement script now assigns every measured canonical template module to its proposed candidate layer from the #4524 migration map, reports exact L0/L1/L2/operator/unclassified byte totals (report schema version 4), and adds offline target estimates to the report. The budget shows L0 at 9,411 B and staged L0+L1 at 13,101 B, so neither provisional 5–8 KB / 8–12 KB target is reachable by whole-module relocation alone; this remains static template accounting with no rendered candidate or runtime delivery change (#4959; #4524).
- **Legacy four-column model-table heading and role edits preserved:** refreshing recordless legacy four-column model-table-only `AGENTS.md` files now treats edited headings, separator rows, and role rows as local-edit conflicts instead of migrating them as stale generated content, while still normalizing the legacy provider note and ignoring narrow placeholder tables (#4960; #4578; refs #4523).
- **Watcher reuses cycle session scope for active-team nudge:** the notify fallback watcher now passes its cycle session state and scoped state directories into the active-team leader nudge, deep-interview gate, and HUD staleness check, avoiding repeated `session.json` pointer reads and state-dir rescoping within an idle cycle (#4961; #4326).

## Versioning

Patch bump from `0.29.4` to `0.29.5` per owner directives (decide version from actual change content, not conventional-commit prefix, and keep patch bumps for fix-only releases). Included PRs: #4959, #4960, #4961. #4959 extends internal offline measurement reporting and documentation with no user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability; #4960 and #4961 are fixes, so this is a patch release.

## Compatibility

No breaking changes to existing configuration schemas, hooks, CLI commands, or runtime delivery behavior. Recordless legacy four-column model-table-only `AGENTS.md` files with edited headings or roles now report a conflict instead of being refreshed, and the legacy provider note is normalized during migration. The progressive-guidance layer budget is internal measurement tooling only. The notify fallback watcher reuses the cycle session scope for active-team leader nudge evaluation with no user-visible behavior change.

## Verification

`release/v0.29.5` carries `dev` `ce2f141aae6041861effca0ac739b27695087e2b` (PRs #4959, #4960, #4961) merged on top of `main` `9b0b343da48f0c5ffeeac23981a741aa1fcf1d27` (v0.29.4). Version sync is checked with `node dist/scripts/check-version-sync.js --tag v0.29.5`, and `RELEASE_BODY.md` carries the v0.29.5 heading validated by `generate-release-body`. Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.29.5.md`.

## Contributors

Thanks to Bellman.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.29.4...v0.29.5
