# Release readiness: v0.24.20

## Compare range

- Previous tag: `v0.24.19` (`408dc8774af07448b9e269405df941e40da838fa`), main release merged in #4726.
- Candidate: `release/0.24.20` from `main` `408dc8774af07448b9e269405df941e40da838fa`, which carries `dev` `e18e67ef732f391502d0fa3a3b1f0abbba7f5214` via two-parent merge (includes #4724 and #4725).
- Range: `v0.24.19..release/0.24.20` (2 product PRs plus the dev merge and v0.24.20 release prep commit).
- Ancestry: `git merge-base --is-ancestor v0.24.19 HEAD` passed.
- Versioning: patch bump to `0.24.20` per owner directives 2026-12-16. Included PRs: #4724, #4725. Both are fixes to detached launch HUD sizing and legacy guidance recognition without a new configuration source, new CLI surface, or new file/section, so the bump is a patch.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.24.20.md](../release-notes-0.24.20.md) (2 PRs: #4724, #4725).
- Highlights: detached launch HUD split and finalize resize hooks use the active launch-time height (#4725); pristine standalone legacy `OMX:MODELS` managed tables without an ownership record are recognized so uninstall removes the managed table while preserving user guidance (#4724).
- #4726 is the previous release PR for v0.24.19 and is excluded from this range.

## Local gates

- `npm ci`: passed
- `npm run build`: passed
- `npm run lint`: passed
- `npm run check:no-unused`: passed
- `npm run verify:generated`: passed (plugin bundle, capabilities lock, prompt guidance, catalog docs)
- `npm run verify:native-agents`: passed (18 installable native agents, 32 setup prompt assets)
- `npm run build:runtime`: passed (built `omx-runtime` at 0.24.20)
- `node dist/scripts/check-version-sync.js --tag v0.24.20`: passed (`package=0.24.20 workspace=0.24.20 tag=v0.24.20`)
- Targeted tests: passed (872 pass, 0 fail) across `launch-fallback`, `uninstall`, `guidance`, `doctor-warning-copy`, `setup-agents-overwrite`, `agents-md`, `agents-model-table`, and `index`.
- `git diff --check`: passed.
- `git merge-base --is-ancestor v0.24.19 HEAD`: passed.

## CI run IDs

- Dev CI for candidate `e18e67ef732f391502d0fa3a3b1f0abbba7f5214`: green (run `50371021406` success, 19 success/10 skipped).
- Release candidate CI: pending PR/first push CI for `release/0.24.20`.

## Known gaps

- Full `npm test` not run locally; dev CI passed on `e18e67ef732f391502d0fa3a3b1f0abbba7f5214` (run `50371021406`).
- Promotion still requires green `CI Status` on the final release PR head, merge to `main`, tag-triggered release workflow success, dispatched CI npm publish success, and post-publication verification. Do not record publication until GitHub release and npm readback are verified.
