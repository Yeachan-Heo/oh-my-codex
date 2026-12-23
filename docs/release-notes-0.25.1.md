# oh-my-codex v0.25.1

Original target date: 2026-12-19

## Highlights

- **Doctor skips false legacy edit warning for verified policy projections:** `omx doctor` no longer reports `Local edits detected inside an OMX-managed AGENTS.md file` for a wrapper-only `AGENTS.md` whose `OMX:USER-POLICY:PROJECTION` region exactly matches its `$CODEX_HOME/omx/user-policy.md` source and has no ownership baseline; the legacy pristine check is skipped when no generated marker, managed region, or model table is present, so verified projection-only wrappers fall through to the normal missing-contract diagnostic while unverified projections still report the unverified-projection conflict (#4740).
- **Plugin AGENTS.md defaults refresh preserves user wrappers:** Plugin-mode `AGENTS.md` defaults refresh now updates only the explicit `OMX:AGENTS` managed block when the existing file has a managed layout, preserving surrounding user text such as wrappers and footers, while honoring conflict/force backup behavior and keeping whole-file replacement for unmarked plugin defaults (#4742).
- **New `omx hud --tmux` splits install their resize hook:** `omx hud --tmux` now registers its bounded resize hook on the newly split HUD pane at the resolved launch height, matching the reused-pane and inside-tmux paths, so later client resizes are corrected back to the active HUD height (#4741).

## Fixes / compatibility notes

- Run `omx update` to upgrade.
- No dependency changes in this release.

## Versioning rationale

Patch bump from `0.25.0` to `0.25.1` per owner directives 2026-12-16. Included PRs: #4740, #4741, #4742. All three are fixes to doctor diagnostics, plugin AGENTS.md refresh, and HUD tmux hook registration without a new configuration source, new CLI surface, or new file/section, so this is a patch release.

## Merged PR inventory

- [#4742](https://github.com/Yeachan-Heo/oh-my-codex/pull/4742) fix(setup): preserve user wrapper during plugin AGENTS refresh (#4523) (@Yeachan-Heo)
- [#4741](https://github.com/Yeachan-Heo/oh-my-codex/pull/4741) fix(hud): install resize hook for omx hud --tmux splits (#4326) (@Yeachan-Heo)
- [#4740](https://github.com/Yeachan-Heo/oh-my-codex/pull/4740) fix(doctor): avoid false legacy edit warning for verified policy projection (#4578) (@Yeachan-Heo)

Note: #4743 is the previous release PR for v0.25.0 and is excluded from this range.

## Validation

See [docs/qa/release-readiness-0.25.1.md](./qa/release-readiness-0.25.1.md).
