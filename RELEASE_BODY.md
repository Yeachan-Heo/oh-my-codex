# oh-my-codex v0.27.3

Original target date: 2026-12-21

## Highlights

- **tmux question pane minimum height:** The adaptive tmux question pane no longer expands its minimum height to 60% of available terminal height on tall terminals; the minimum large-pane height is now capped at 18 lines (or the available maximum when smaller), so adaptive question sizing renders at the requested content height above the 18-line floor (#4780).

## Versioning

Patch bump from `0.27.2` to `0.27.3` per owner directives 2026-12-16. Included PRs: #4780. It corrects the adaptive question pane minimum-height calculation on tall terminals without adding a new configuration source, CLI surface, file/section, or workflow capability, so this is a patch release.

## Compatibility

No migration steps beyond running `omx update`. No dependency changes in this release. The change only narrows the question pane height floor on tall terminals.

## Verification

`release/v0.27.3` carries `dev` `fcb3ef008090824db21501e292543d67bff7b041` via a two-parent merge on top of `main` `ebcfd8b336f8897b19d89a70b57cde75eddcb111` (v0.27.2). Dev CI run `50707656459` at `fcb3ef00` completed successfully. Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.27.3.md`.

## Contributors

Thanks to @iqdoctor.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.27.2...v0.27.3
