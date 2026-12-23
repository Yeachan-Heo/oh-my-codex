# oh-my-codex v0.27.3

Original target date: 2026-12-21

## Fixes

- **tmux question pane minimum height:** The adaptive tmux question pane no longer expands its minimum height to 60% of the available terminal height on tall terminals. The minimum large-pane height is now capped at 18 lines (or the available maximum when smaller), so the pane renders at the requested content height once it exceeds the 18-line floor (#4780).

## Fixes / compatibility notes

- Run `omx update` to upgrade.
- No dependency changes in this release.
- No migration steps are required; the change only narrows the question pane height floor on tall terminals.

## Versioning rationale

Patch bump from `0.27.2` to `0.27.3` per owner directives 2026-12-16. Included PRs: #4780. It corrects the adaptive question pane minimum-height calculation on tall terminals without adding a new configuration source, CLI surface, file/section, or workflow capability, so this is a patch release.

## Merged PR inventory

- [#4780](https://github.com/Yeachan-Heo/oh-my-codex/pull/4780) Reduce minimum tmux question pane height to 18 lines (@iqdoctor)

Note: #4781 is the previous release PR for v0.27.2 and is excluded from this range.

## Validation

See [docs/qa/release-readiness-0.27.3.md](./qa/release-readiness-0.27.3.md).
