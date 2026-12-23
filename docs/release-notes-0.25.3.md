# oh-my-codex v0.25.3

Original target date: 2026-12-19

## Highlights

- **Plugin-mode setup preserves user wrappers around owned sections:** Plugin defaults refresh previously replaced a user-authored `AGENTS.md` wrapper around standalone OMX-owned sections with the full template; it now refreshes standalone `OMX:MODELS` tables and verified `OMX:USER-POLICY:PROJECTION` sections in place, keeping the wrapper, inline policy blocks, and footer intact without introducing `OMX:AGENTS` markers (#4749, #4751).
- **`omx hud --tmux` registers resize hooks for verified session aliases:** Resize-hook registration now resolves the matching verified owner id before installing hooks in both the new-split and existing-HUD reuse paths, instead of comparing only against the raw `OMX_SESSION_ID` (#4750).
- **`omx ralph` honors the `--` end-of-options marker:** PRD detection, cleanup opt-out, and Ralph flag filtering now stop at the first standalone `--`, so literal tasks such as `--prd` or `--no-deslop` are passed to Codex as task text while shared Codex option values stay intact (#4754).
- **macOS test stability:** Test-only fixes forward PID-specific process identity queries in the watcher fixture, match doctor guidance assertions to the warning/failure summary, and count HUD session pointer reads across canonical path aliases and sync/async reads (#4755).

## Fixes / compatibility notes

- Run `omx update` to upgrade.
- No dependency changes in this release.

## Versioning rationale

Patch bump from `0.25.2` to `0.25.3` per owner directives 2026-12-16. Included PRs: #4749, #4750, #4751, #4754, #4755. All five are fixes or test-only changes to plugin-mode setup refresh, HUD resize-hook ownership, Ralph end-of-options parsing, and platform test fixtures, with no new configuration source, CLI surface, dependency, or user-facing capability, so this is a patch release.

## Merged PR inventory

- [#4755](https://github.com/Yeachan-Heo/oh-my-codex/pull/4755) test: fix watcher, doctor and HUD failures reproduced on macOS (@shenyankm)
- [#4754](https://github.com/Yeachan-Heo/oh-my-codex/pull/4754) fix(ralph): respect the end-of-options marker when parsing Ralph flags (@shenyankm)
- [#4751](https://github.com/Yeachan-Heo/oh-my-codex/pull/4751) fix(setup): preserve user wrapper around detached plugin model table (#4523) (@Yeachan-Heo)
- [#4750](https://github.com/Yeachan-Heo/oh-my-codex/pull/4750) fix(hud): register resize hook for verified session aliases (#4326) (@Yeachan-Heo)
- [#4749](https://github.com/Yeachan-Heo/oh-my-codex/pull/4749) fix(setup): preserve plugin AGENTS wrappers around owned sections (#4578) (@Yeachan-Heo)

Note: #4748 is the previous release PR for v0.25.2 and is excluded from this range.

## Validation

See [docs/qa/release-readiness-0.25.3.md](./qa/release-readiness-0.25.3.md).
