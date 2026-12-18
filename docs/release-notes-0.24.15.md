# oh-my-codex v0.24.15

Original target date: 2026-12-18

## Highlights

- **Guidance inspect warns on unverified external policy projections:** `omx guidance inspect` now mirrors doctor, setup refresh, and uninstall for baseline-less external policy projections; when the ownership baseline is missing and the projection does not match its current external source, inspection reports a `policy-projection-unverified` warning instead of only an informational `policy-projection` note, while matching projections remain warning-free and inspection stays read-only without echoing policy bytes (#4704).
- **Windows HUD panes with empty leader metadata are reaped:** `parseHudEnvAssignment` now normalizes empty PowerShell ownership values to `undefined`, matching the POSIX parser so `readHudPaneOwner` keeps the valid `OMX_SESSION_ID`, `hasHudLeaderPaneAssignment` reports no leader assignment, and prompt-submit reconcile reaps the older owned HUD pane before creating a fresh one instead of stacking duplicates (#4703).
- **Doctor warns on legacy AGENTS.md edits without baseline:** `omx doctor` now compares recordless OMX-owned `AGENTS.md` content with the known pristine legacy renderings, still passing pristine files while warning on edited files with the `omx setup --scope <scope> --force` recovery path, and setup refresh classifies those files with the existing `unverified-legacy` conflict without echoing user content (#4705).

## Fixes / compatibility notes

- Run `omx update` to upgrade.
- No dependency changes in this release.

## Versioning rationale

Patch bump from `0.24.14` to `0.24.15` per owner directive 2026-12-16. Included PRs: #4703, #4704, #4705. All are fixes to existing HUD pane ownership parsing, guidance inspection warning behavior, and doctor legacy AGENTS.md diagnostics without a new configuration or CLI surface, so this is a patch release.

## Merged PR inventory

- [#4703](https://github.com/Yeachan-Heo/oh-my-codex/pull/4703) fix(hud): reap Windows owned HUD panes with empty leader metadata (#4326) (@Yeachan-Heo)
- [#4704](https://github.com/Yeachan-Heo/oh-my-codex/pull/4704) fix(guidance): warn on unverified external policy projection in inspect (#4523) (@Yeachan-Heo)
- [#4705](https://github.com/Yeachan-Heo/oh-my-codex/pull/4705) fix(doctor): warn on legacy AGENTS.md edits without baseline (#4578) (@Yeachan-Heo)

Note: #4702 is the previous release PR for v0.24.14 and is excluded from this range.

## Validation

See [docs/qa/release-readiness-0.24.15.md](./qa/release-readiness-0.24.15.md).
