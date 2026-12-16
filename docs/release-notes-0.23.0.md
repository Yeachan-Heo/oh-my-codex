# oh-my-codex v0.23.0

Original target date: 2026-12-16

## Highlights

- **Shared AGENTS.md ownership classifier and versioned guidance records:** setup refresh, uninstall verification/removal, and read-only `omx guidance inspect` now share one ownership classifier and change-plan contract; the legacy v1 single-digest baseline is replaced with versioned per-section ownership records, and inspect reports source `ownership`/`ownershipRecord` status and diagnostics without writing (#4611).
- **Fenced marker examples no longer break guidance handling:** the shared AGENTS.md classifier used by setup, update, doctor, and uninstall now ignores truly fenced `<!-- OMX:AGENTS:START -->`, policy, models, and generated marker examples, matching `omx guidance inspect` (#4615).
- **HUD reconcile lock follows the selected state root:** prompt-submit reconciliation resolves `hud-reconcile.lock` under `OMX_ROOT` / `OMX_STATE_ROOT` / `OMX_TEAM_STATE_ROOT` instead of always creating it under `<cwd>/.omx/state` (#4614).

## Fixes / compatibility notes

- Existing generated AGENTS.md files using the legacy v1 single-digest baseline remain recognized while the versioned per-section record is written; no manual migration steps are required.
- Run `omx update` to upgrade.
- No dependency changes in this release.

## Merged PR inventory

- [#4611](https://github.com/Yeachan-Heo/oh-my-codex/pull/4611) feat(guidance): share ownership classifier and versioned AGENTS records (@Yeachan-Heo)
- [#4614](https://github.com/Yeachan-Heo/oh-my-codex/pull/4614) fix(hud): scope reconcile lock to selected state root (#4326) (@Yeachan-Heo)
- [#4615](https://github.com/Yeachan-Heo/oh-my-codex/pull/4615) fix(guidance): ignore fenced marker examples in AGENTS.md classifier (@Yeachan-Heo)

Note: #4616 is the previous release PR for v0.22.73 and is excluded from this range.

## Validation

See [docs/qa/release-readiness-0.23.0.md](./qa/release-readiness-0.23.0.md).
