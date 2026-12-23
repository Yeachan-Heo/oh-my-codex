# Release readiness: v0.24.12

## Compare range

- Previous tag: `v0.24.11` (`c1ada94ed844e7da6de6281939f9789e2c0b7bc1`), main release merged in #4690.
- Candidate: `release/0.24.12` from `main` `c1ada94ed844e7da6de6281939f9789e2c0b7bc1`, which carries `dev` `6627500725592a9a35cea6fdf78d9749cbd1760b` via two-parent merge (includes #4691, #4692, and #4693).
- Range: `v0.24.11..release/0.24.12` (3 product PRs plus the dev merge and v0.24.12 release prep commit).
- Ancestry: `git merge-base --is-ancestor v0.24.11 HEAD` passed.
- Versioning: patch bump to `0.24.12` per owner directive 2026-12-16. Included PRs: #4691, #4692, #4693. All are fixes to existing uninstall, doctor, and HUD reconcile surfaces without a new configuration or CLI surface, so the bump is a patch.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.24.12.md](../release-notes-0.24.12.md) (3 PRs: #4691, #4692, #4693).
- Highlights: standalone uninstall preserves CRLF line endings for retained inline policy blocks (#4691); HUD reconcile reaps sessionless owned HUD panes whose recorded leader is no longer live (#4693); `omx doctor` warns on unverified external policy projections without echoing policy text (#4692).
- #4690 is the previous release PR for v0.24.11 and is excluded from this range.

## Local gates

- `npm ci`: passed (172 packages)
- `npm run build`: passed
- `npm run lint`: passed
- `npm run check:no-unused`: passed
- `npm run verify:generated`: passed (plugin bundle, capabilities lock, prompt guidance, catalog docs)
- `npm run verify:native-agents`: passed (18 installable native agents, 32 setup prompt assets)
- `npm run build:runtime`: passed (built `omx-runtime` at 0.24.12)
- `node dist/scripts/check-version-sync.js --tag v0.24.12`: passed (`package=0.24.12 workspace=0.24.12 tag=v0.24.12`)
- Targeted tests: passed across `agents-md`, `uninstall`, `hud/reconcile`, and `doctor-warning-copy` (4 files, 337 tests: 39 + 123 + 76 + 99).
- `generate-release-body.js` validation with a temporary local tag `v0.24.12` (removed after validation): passed; the template keeps all Highlights, the `## Contributors` section, and the correct `v0.24.11...v0.24.12` Full Changelog.
- `git diff --check`: passed.
- `git merge-base --is-ancestor v0.24.11 HEAD`: passed.

## CI run IDs

- Dev CI for candidate `6627500725592a9a35cea6fdf78d9749cbd1760b`: green (20 success / 10 skipped) per release handoff.
- Release candidate CI: pending PR/first push CI for `release/0.24.12`.

## Known gaps

- Full `npm test` not run locally; dev CI passed on `6627500725592a9a35cea6fdf78d9749cbd1760b`.
- Promotion still requires green `CI Status` on the final release PR head, merge to `main`, tag-triggered release workflow success, dispatched CI npm publish success, and post-publication verification. Do not record publication until GitHub release and npm readback are verified.
