# oh-my-codex v0.24.1

Original target date: 2026-12-16

## Highlights

- Uninstall removes the projected external user policy block (`OMX:USER-POLICY:PROJECTION`) together with managed and model sections, skipping overlapping regions while preserving user content (#4638), and re-checks the AGENTS.md snapshot before rewriting or removing the file so concurrent edits are preserved (#4643).
- HUD launch reconciles stale-session HUD panes before reusing an existing HUD pane (#4639), and orphan reaping no longer treats HUD panes as live leaders, so orphan HUD panes whose recorded leader is another HUD pane are reaped (#4642).
- `omx guidance inspect` warns when setup preferences cannot be parsed (#4640) and withholds managed and projected copy counts when the policy projection is ambiguous (#4644).

## Versioning

Patch bump from `0.24.0` to `0.24.1` per owner directive 2026-12-16. Included PRs: #4638, #4639, #4640, #4642, #4644, #4643. All six are user-facing fixes without a new capability surface, so this is a patch release.

## Compatibility

No migration steps. Run `omx update` to upgrade.

## Verification

Dev CI passed for candidate `7682d0a67473a6155cc12be3dd533bef265fdd35` (6 merged fixes: #4638, #4639, #4640, #4642, #4644, #4643); `release/0.24.1` carries that dev candidate via two-parent merge `6ad2ad177` on top of `main` `c86fb8a9c52d47821b23351072dd84337a3dd265` (v0.24.0). Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.24.1.md`.

## Contributors

Thanks to @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.24.0...v0.24.1
