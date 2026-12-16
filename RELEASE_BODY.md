# oh-my-codex v0.23.0

Original target date: 2026-12-16

## Highlights

- Setup refresh, uninstall verification/removal, and read-only `omx guidance inspect` share one AGENTS.md ownership classifier and change-plan contract; versioned per-section ownership records replace the legacy v1 single-digest baseline, and inspect reports source `ownership` and `ownershipRecord` status plus diagnostics without writing (#4611).
- AGENTS.md classification, user policy extraction, digest boundary lookup, and managed-block upsert ignore marker examples inside fenced Markdown code blocks, so documented marker examples no longer cause malformed/duplicate delimiter reports or target fenced examples (#4615).
- HUD prompt-submit reconciliation scopes `hud-reconcile.lock` to the selected state root (`OMX_ROOT` / `OMX_STATE_ROOT` / `OMX_TEAM_STATE_ROOT`), keeping isolated state roots from contending and avoiding materializing an unselected project `.omx/state` directory (#4614).
- Legacy AGENTS.md records remain compatible: single-digest `{version: 1, sha256}` guidance records written by `<= 0.22.73` are recognized at read/parse time, scoped to the owning path scope and matched against the managed-region digest with mismatch detection preserved; setup refresh rewrites them into the versioned per-section schema (#4618).
- The shared AGENTS.md classifier masks marker examples in both fenced and indented Markdown code blocks (#4615, #4619), and HUD launch/reconcile forward all configured root overrides verbatim instead of selecting only one (#4620).

## Compatibility

No manual migration steps. Existing legacy AGENTS.md baselines remain recognized. Run `omx update` to upgrade.

## Verification

Dev CI passed for candidate `211525d79783e5fde6b42c1557891642a145d9f1`; `release/0.23.0` merges `dev` `211525d79783e5fde6b42c1557891642a145d9f1` (includes #4611, #4614, #4615, #4618, #4619, and #4620) for the eventual merge into `main` `2408b779dc88034d415df982346b93114d29b18c`. Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.23.0.md`.

## Contributors

Thanks to @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.73...v0.23.0
