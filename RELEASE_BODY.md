# oh-my-codex v0.24.4

Original target date: 2026-12-17

## Highlights

- Tmux literal sends now escape a trailing `;` in direct argv payloads and pass option-safe `--` arguments across hooks, notifications, and team sends, so payloads ending in `;` or starting with `-` arrive intact (#4601).
- The notify fallback watcher reads its state from the selected team/state root instead of the runtime `.omx/state` directory, keeping watcher state aligned with the selected root (#4654).
- Setup detects local edits inside an OMX-managed legacy AGENTS.md block before refreshing without an ownership baseline and routes merged refresh output through the change plan, preventing silent overwrites (#4655).
- Setup rejects an external user policy source that contains live OMX ownership delimiter markers, leaving AGENTS.md unchanged and reporting only the source path while still allowing marker examples inside fenced or inline code (#4656).
- Setup reports the source path and fails clearly when an external user policy source cannot be verified or read, instead of silently dropping the projected policy (#4657).
- Legacy AGENTS.md baseline comparison ignores the placement of user OMX policy blocks, preventing spurious conflicts when the projection block moves (#4658).
- HUD reconciliation reaps session-less owned HUD panes on the current leader before recreating a HUD, preventing duplicate HUD panes when the previous owner has no session id (#4659).

## Versioning

Patch bump from `0.24.3` to `0.24.4` per owner directive 2026-12-16. Included PRs: #4601, #4654, #4655, #4656, #4657, #4658, #4659. All are user-facing fixes without a new capability surface, so this is a patch release.

## Compatibility

No migration steps. Run `omx update` to upgrade.

## Verification

Dev CI passed for candidate `8f324e88622212a21feb577747810d5347ffd9cb` (7 merged fixes: #4601, #4654, #4655, #4656, #4657, #4658, #4659); `release/0.24.4` carries that dev candidate via two-parent merge `675e183c646c7d8050ce6022fc933385cd960b57` on top of `main` `e931112f3288ce546fcf24a98b3fe8cbf5feed3b` (v0.24.3). Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.24.4.md`.

## Contributors

Thanks to @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.24.3...v0.24.4
