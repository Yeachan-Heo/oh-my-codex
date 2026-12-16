# oh-my-codex v0.23.0

Original target date: 2026-12-16

## Highlights

- Setup refresh, uninstall verification/removal, and read-only `omx guidance inspect` share one AGENTS.md ownership classifier and change-plan contract; versioned per-section ownership records replace the legacy v1 single-digest baseline, and inspect reports source `ownership` and `ownershipRecord` status plus diagnostics without writing (#4611).
- AGENTS.md classification, user policy extraction, digest boundary lookup, and managed-block upsert ignore marker examples inside fenced Markdown code blocks, so documented marker examples no longer cause malformed/duplicate delimiter reports or target fenced examples (#4615).
- HUD prompt-submit reconciliation scopes `hud-reconcile.lock` to the selected state root (`OMX_ROOT` / `OMX_STATE_ROOT` / `OMX_TEAM_STATE_ROOT`), keeping isolated state roots from contending and avoiding materializing an unselected project `.omx/state` directory (#4614).

## Compatibility

No manual migration steps. Existing legacy AGENTS.md baselines remain recognized. Run `omx update` to upgrade.

## Verification

Dev CI passed for candidate `1e5267e072319cc0a2ce21e6017e86b6c3f75204`; `release/0.23.0` merges `dev` `1e5267e072319cc0a2ce21e6017e86b6c3f75204` (includes #4611, #4614, and #4615) for the eventual merge into `main` `2408b779dc88034d415df982346b93114d29b18c`. Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.23.0.md`.

## Contributors

Thanks to @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.73...v0.23.0
