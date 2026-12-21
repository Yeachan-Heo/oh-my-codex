# oh-my-codex v0.27.5

Original target date: 2026-12-21

## Highlights

- **HUD native agents rendered as an aligned table:** Native Codex agent rows in the HUD now render as an aligned table showing name, type, elapsed time, side-panel agent path, optional scope, and `turns:<N>` when a subagent has run more than one turn. Compact single-row output is preserved when no optional metadata is present, optional columns are omitted when no agent needs them, missing middle cells use a placeholder so later columns stay aligned, and trailing optional columns are dropped and cells ellipsized to respect `maxWidth`, while sanitization and short-nickname de-duplication are preserved (#4788).

## Versioning

Patch bump from `0.27.4` to `0.27.5` per owner directives 2026-12-16 and the established 0.27.x patch series precedent (v0.27.2 shipped HUD feature #4779 as a patch). Included PRs: #4788. It renders the existing native-agent roster in aligned table form without adding a new configuration source, CLI surface, file/section, data source, or workflow capability, so this is a patch release.

## Compatibility

No migration steps beyond running `omx update`. No dependency changes in this release. The change only updates HUD native-agent rendering.

## Verification

`release/v0.27.5` carries `dev` `405e93d50154332a3f8b789589c98740cfd0d444` via a two-parent merge on top of `main` `cebe83e09d596b788a1050907b919df9f82859e6` (v0.27.4). Dev CI run `50789818449` at `405e93d50` completed successfully. Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.27.5.md`.

## Contributors

Thanks to @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.27.4...v0.27.5
