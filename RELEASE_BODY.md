# oh-my-codex v0.27.4

Original target date: 2026-12-21

## Highlights

- **HUD native subagent restoration on later turns:** Native Codex subagent threads that run additional turns (for example Ralplan lane reuse) now reappear in the HUD after `SubagentStop`. Later child-scoped hook activity carrying `agent_id` reopens the tracked native child without creating a new thread or counting every tool event as a turn, and preserves the original `native_started_at` lifecycle anchor (#4786).

## Versioning

Patch bump from `0.27.3` to `0.27.4` per owner directives 2026-12-16. Included PRs: #4786. It restores HUD visibility for native subagent threads that run later turns without adding a new configuration source, CLI surface, file/section, or workflow capability, so this is a patch release.

## Compatibility

No migration steps beyond running `omx update`. No dependency changes in this release. The change only updates native subagent tracker reactivation during hook activity.

## Verification

`release/v0.27.4` carries `dev` `4b8b6ce6810ab61e07ad1534af3a6756c668166a` via a two-parent merge on top of `main` `054acd83c1e11780a7e98b6dd8506cf41b994c1a` (v0.27.3). Dev CI run `50759110035` at `4b8b6ce68` completed successfully. Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.27.4.md`.

## Contributors

Thanks to @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.27.3...v0.27.4
