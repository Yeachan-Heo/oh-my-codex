# Release readiness: v0.24.14

## Compare range

- Previous tag: `v0.24.13` (`cd283d88b06ba021d8c070bdd0c7ca1405613529`), main release merged in #4698.
- Candidate: `release/0.24.14` from `main` `cd283d88b06ba021d8c070bdd0c7ca1405613529`, which carries `dev` `520f4a82ad8270af4a269ba5342b048fca62c373` via two-parent merge (includes #4699, #4700, and #4701).
- Range: `v0.24.13..release/0.24.14` (3 product PRs plus the dev merge and v0.24.14 release prep commit).
- Ancestry: `git merge-base --is-ancestor v0.24.13 HEAD` passed.
- Versioning: patch bump to `0.24.14` per owner directive 2026-12-16. Included PRs: #4699, #4700, #4701. All are fixes to existing notify-hook guard, AGENTS.md guidance refresh, and uninstall ownership behavior without a new configuration or CLI surface, so the bump is a patch.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.24.14.md](../release-notes-0.24.14.md) (3 PRs: #4699, #4700, #4701).
- Highlights: notify-hook recognizes the selected OMX state root without cwd markers (#4699); AGENTS.md refresh preserves policy block placement relative to unchanged line anchors when regenerated content changes (#4700); uninstall skips unverified recordless legacy AGENTS.md content unless it matches a known pristine rendering (#4701).
- #4698 is the previous release PR for v0.24.13 and is excluded from this range.

## Local gates

- `npm ci`: passed
- `npm run build`: passed
- `npm run lint`: passed
- `npm run check:no-unused`: passed
- `npm run verify:generated`: passed (plugin bundle, capabilities lock, prompt guidance, catalog docs)
- `npm run verify:native-agents`: passed (18 installable native agents, 32 setup prompt assets)
- `npm run build:runtime`: passed (built `omx-runtime` at 0.24.14)
- `node dist/scripts/check-version-sync.js --tag v0.24.14`: passed (`package=0.24.14 workspace=0.24.14 tag=v0.24.14`)
- Targeted tests: passed across `notify-hook-non-omx-guard`, `agents-md`, `setup-agents-overwrite`, `uninstall`, and `agents-model-table`.
- `generate-release-body.js` validation with a temporary local tag `v0.24.14` (removed after validation): passed; the template keeps all Highlights, the `## Contributors` section, and the correct `v0.24.13...v0.24.14` Full Changelog.
- `git diff --check`: passed.
- `git merge-base --is-ancestor v0.24.13 HEAD`: passed.

## CI run IDs

- Dev CI for candidate `520f4a82ad8270af4a269ba5342b048fca62c373`: green (21 success / 9 skipped) per release handoff.
- Release candidate CI: pending PR/first push CI for `release/0.24.14`.

## Known gaps

- Full `npm test` not run locally; dev CI passed on `520f4a82ad8270af4a269ba5342b048fca62c373`.
- Promotion still requires green `CI Status` on the final release PR head, merge to `main`, tag-triggered release workflow success, dispatched CI npm publish success, and post-publication verification. Do not record publication until GitHub release and npm readback are verified.
