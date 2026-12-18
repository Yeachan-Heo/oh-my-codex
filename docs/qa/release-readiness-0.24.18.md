# Release readiness: v0.24.18

## Compare range

- Previous tag: `v0.24.17` (`9538d3f2c7a7d5dcbafafebcbe311f12a60fec8a`), main release merged in #4714.
- Candidate: `release/0.24.18` from `main` `9538d3f2c7a7d5dcbafafebcbe311f12a60fec8a`, which carries `dev` `8fb30f35266f4f91976c5cc19916737e09627041` via two-parent merge (includes #4716, #4715, and #4717).
- Range: `v0.24.17..release/0.24.18` (3 product PRs plus the dev merge and v0.24.18 release prep commit).
- Ancestry: `git merge-base --is-ancestor v0.24.17 HEAD` passed.
- Versioning: patch bump to `0.24.18` per owner directives 2026-12-16. Included PRs: #4715, #4716, #4717. All are fixes to existing setup guidance conflict handling, baseline-less legacy model-table detection, and HUD reconcile reaping without a new configuration source, new CLI surface, or new file/section, so the bump is a patch.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.24.18.md](../release-notes-0.24.18.md) (3 PRs: #4715, #4716, #4717).
- Highlights: setup reports unverified external policy projection conflicts instead of overwriting locally edited recordless projections (#4715); guidance inspect, doctor, and uninstall detect baseline-less legacy model-table edits (#4716); prompt-submit HUD reconcile reaps malformed-leader owned panes without touching another session's HUD panes (#4717).
- #4714 is the previous release PR for v0.24.17 and is excluded from this range.

## Local gates

- `npm ci`: passed
- `npm run build`: passed
- `npm run lint`: passed
- `npm run check:no-unused`: passed
- `npm run verify:generated`: passed (plugin bundle, capabilities lock, prompt guidance, catalog docs)
- `npm run verify:native-agents`: passed (18 installable native agents, 32 setup prompt assets)
- `npm run build:runtime`: passed (built `omx-runtime` at 0.24.18)
- `node dist/scripts/check-version-sync.js --tag v0.24.18`: passed (`package=0.24.18 workspace=0.24.18 tag=v0.24.18`)
- Targeted tests: passed (500 pass, 0 fail) across `watch-alias-owner`, `agents-md`, `guidance`, `setup-agents-overwrite`, `setup-scope`, `doctor-warning-copy`, `reconcile`, `uninstall`, and `setup-user-policy-projection`.
- `git diff --check`: passed.
- `git merge-base --is-ancestor v0.24.17 HEAD`: passed.

## CI run IDs

- Dev CI for candidate `8fb30f35266f4f91976c5cc19916737e09627041`: green (run `50296925892` success; 20 success/10 skipped per release handoff).
- Release candidate CI: pending PR/first push CI for `release/0.24.18`.

## Known gaps

- Full `npm test` not run locally; dev CI passed on `8fb30f35266f4f91976c5cc19916737e09627041` (run `50296925892`).
- Promotion still requires green `CI Status` on the final release PR head, merge to `main`, tag-triggered release workflow success, dispatched CI npm publish success, and post-publication verification. Do not record publication until GitHub release and npm readback are verified.
