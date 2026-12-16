# oh-my-codex v0.24.2

Original target date: 2026-12-16

## Highlights

- `omx doctor` routes AGENTS.md checks through the shared `classifyAgentsFile` / `planGuidanceChange` contract, warns on malformed external user policy projections and ambiguous guidance boundaries with the existing path and repair message without echoing user text, and warns when managed content differs from its recorded ownership baseline, matching setup refresh and `omx guidance inspect` (#4647).
- HUD reapers now reap owner-tagged HUD panes whose leader pane identity is missing or empty (`OMX_TMUX_HUD_OWNER=1` without `OMX_TMUX_HUD_LEADER_PANE`), preventing stale HUD panes from accumulating beside new ones while leaving legacy untagged HUD panes and unowned watcher panes untouched (#4648).

## Versioning

Patch bump from `0.24.1` to `0.24.2` per owner directive 2026-12-16. Included PRs: #4647, #4648. Both are user-facing fixes without a new capability surface, so this is a patch release.

## Compatibility

No migration steps. Run `omx update` to upgrade.

## Verification

Dev CI passed for candidate `22954783dcf57d186092497c0d4e16fd52b37bfd` (2 merged fixes: #4647, #4648); `release/0.24.2` carries that dev candidate via two-parent merge `ed2349064` on top of `main` `b2f15bd14c8d4926ba3ccc10f9e3ef28da9b736c` (v0.24.1). Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.24.2.md`.

## Contributors

Thanks to @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.24.1...v0.24.2
