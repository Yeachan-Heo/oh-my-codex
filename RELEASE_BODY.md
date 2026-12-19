# oh-my-codex v0.25.3

Original target date: 2026-12-19

## Highlights

- **Plugin-mode setup preserves user wrappers around owned sections:** Plugin defaults refresh now refreshes standalone `OMX:MODELS` tables and verified `OMX:USER-POLICY:PROJECTION` sections in place, keeping the user wrapper, inline policy blocks, and footer byte-for-byte without introducing `OMX:AGENTS` markers (#4749, #4751).
- **`omx hud --tmux` registers resize hooks for verified session aliases:** The launcher resolves the matching verified session owner id before registering resize hooks in both the new-split and existing-HUD reuse paths (#4750).
- **`omx ralph` respects the end-of-options marker:** PRD detection, cleanup opt-out, and Ralph flag filtering stop at the first standalone `--`, so literal tasks such as `omx ralph -- --prd` and `omx ralph -- --no-deslop` are passed to Codex as task text (#4754).
- **macOS test stability:** Test-only watcher, doctor, and HUD fixture fixes match platform process identity queries, warning/failure guidance, and canonical path aliases (#4755).

## Versioning

Patch bump from `0.25.2` to `0.25.3` per owner directives 2026-12-16. Included PRs: #4749, #4750, #4751, #4754, #4755. All five are fixes or test-only changes to setup refresh, HUD hook ownership, Ralph argument parsing, and platform test fixtures, with no new configuration source, CLI surface, dependency, or user-facing capability, so this is a patch release.

## Compatibility

No migration steps. Run `omx update` to upgrade.

## Verification

Dev CI passed for candidate `fd0d43b6c` (run `50492638428`); `release/0.25.3` carries that dev candidate via two-parent merge on top of `main` `842a2c7d8` (v0.25.2). Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.25.3.md`.

## Contributors

Thanks to @Yeachan-Heo and @shenyankm.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.25.2...v0.25.3
