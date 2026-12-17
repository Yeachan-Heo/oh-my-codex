# oh-my-codex v0.24.11

Original target date: 2026-12-17

## Highlights

- **Uninstall preserves unverified policy projections:** uninstall now verifies an `OMX:USER-POLICY:PROJECTION` block against its external source when the AGENTS.md ownership baseline is missing, skipping removal when the source is unreadable or the projected copy differs instead of deleting the only copy of a local rule, while still removing pristine verified projections and their untouched generated file (#4687).
- **External policy projection matches target line endings:** projecting a multi-line external user policy source now normalizes the source line endings to the target AGENTS.md file's detected line ending before rendering the projection block, preventing mixed line endings while preserving the external source byte-for-byte (#4688).
- **HUD reconcile reaps sessionless leaderless owned panes:** reconciliation now reaps explicitly owned HUD panes that have neither a session identity nor a leader-pane assignment before HUD selection, matching launch-time cleanup and preventing duplicate HUD panes from accumulating (#4689).

## Fixes / compatibility notes

- Run `omx update` to upgrade.
- No dependency changes in this release.

## Versioning rationale

Patch bump from `0.24.10` to `0.24.11` per owner directive 2026-12-16. Included PRs: #4687, #4688, #4689. All are fixes to existing uninstall, AGENTS guidance projection, and HUD reconcile surfaces without a new configuration or CLI surface, so this is a patch release.

## Merged PR inventory

- [#4687](https://github.com/Yeachan-Heo/oh-my-codex/pull/4687) fix(uninstall): skip unverified policy projection without baseline (#4523) (@Yeachan-Heo)
- [#4688](https://github.com/Yeachan-Heo/oh-my-codex/pull/4688) fix(guidance): normalize external policy projection line endings (#4578) (@Yeachan-Heo)
- [#4689](https://github.com/Yeachan-Heo/oh-my-codex/pull/4689) fix(hud): reap sessionless leaderless owned HUD on reconcile (#4326) (@Yeachan-Heo)

Note: #4686 is the previous release PR for v0.24.10 and is excluded from this range.

## Validation

See [docs/qa/release-readiness-0.24.11.md](./qa/release-readiness-0.24.11.md).
