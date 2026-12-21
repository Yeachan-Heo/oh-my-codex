# oh-my-codex v0.27.5

Original target date: 2026-12-21

## Changed

- **HUD native agent table:** Native Codex agent rows in the HUD now render as an aligned table containing name, type, elapsed time, side-panel agent path, optional scope, and `turns:<N>` when a subagent has run more than one turn. Compact single-row output is preserved when no optional metadata is present, optional columns are omitted when no agent needs them, missing middle cells use a placeholder so later columns stay aligned, and trailing optional columns are dropped and cells ellipsized to respect `maxWidth`, while sanitization and short-nickname de-duplication are preserved (#4788).

## Compatibility notes

- Run `omx update` to upgrade.
- No dependency changes in this release.
- No migration steps are required; the change only affects HUD native-agent rendering.

## Versioning rationale

Patch bump from `0.27.4` to `0.27.5` per owner directives 2026-12-16 and the established 0.27.x patch series precedent (v0.27.2 shipped HUD feature #4779 as a patch). Included PRs: #4788. It refines the existing native-agent roster presentation without adding a new configuration source, CLI surface, file/section, data source, or workflow capability, so this is a patch release.

## Merged PR inventory

- [#4788](https://github.com/Yeachan-Heo/oh-my-codex/pull/4788) feat(hud): render native agents in aligned table form (#4785) (@Yeachan-Heo)

Note: #4787 is the previous release PR for v0.27.4 and is excluded from this range.

## Validation

See [docs/qa/release-readiness-0.27.5.md](./qa/release-readiness-0.27.5.md).
