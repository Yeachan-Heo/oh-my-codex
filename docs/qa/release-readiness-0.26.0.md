# Release readiness: v0.26.0

## Compare range

- Previous tag: `v0.25.3` (`aa004dfdd9dfe522d90babe206770ec9b6fda22e`), main release merged in #4756.
- Candidate: `release/v0.26.0` from `main` `aa004dfdd9dfe522d90babe206770ec9b6fda22e`, which carries `dev` `ed4f24a67cfadccc7912f4da42c0ddcfbaa8a0e1` via two-parent merge `5ad232c42ee4cbf9b044287bdadf0dc7fe77ae30` (includes #4731, #4758).
- Range: `v0.25.3..release/v0.26.0` (2 product PRs plus the dev merge and v0.26.0 release prep commit).
- Ancestry: `git merge-base --is-ancestor v0.25.3 HEAD` passed.
- Versioning: minor bump to `0.26.0` per owner directives 2026-12-16. Included PRs: #4731, #4758. #4731 adds a new user-facing capability and CLI provider surface (`omx ask throng` plus explicit `--via-mise` pinned Throng execution), so the bump is minor; #4758 is test-only.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.26.0.md](../release-notes-0.26.0.md) (2 PRs: #4731, #4758).
- Highlights: `omx ask throng` read-only provider advisor with stdin prompt delivery and explicit `--via-mise` pinned Throng 0.5.20 execution preserving role resolution, exit status, and artifacts (#4731); dispatcher-caller fixture teardown waits for descendant PIDs and retries directory removal to avoid CI `ENOTEMPTY` (#4758).
- #4756 is the previous release PR for v0.25.3 and is excluded from this range.

## Local gates

- `npm ci`: passed
- `npm run build`: passed
- `npm run lint`: passed
- `npm run check:no-unused`: passed
- `npm run verify:generated`: passed
- `npm run verify:native-agents`: passed
- `npm run build:runtime`: passed (built `omx-runtime` at 0.26.0)
- `node dist/scripts/check-version-sync.js --tag v0.26.0`: passed (`package=0.26.0 workspace=0.26.0 tag=v0.26.0`)
- Targeted tests: passed (91 pass, 0 fail) across `cli/__tests__/ask`, `cli/__tests__/nested-help-routing`, `hooks/extensibility/__tests__/dispatcher-caller`, `cli/__tests__/version`, `cli/__tests__/version-sync-contract`, `scripts/__tests__/generate-release-body`, `scripts/__tests__/verify-native-release-assets`, `utils/__tests__/version`, `verification/__tests__/explore-harness-release-workflow`, and `verification/__tests__/native-release-manifest`.
- `generate-release-body.js` validation with a temporary local tag `v0.26.0` (removed after validation): passed; generated body contained the expected title, Contributors section, and `v0.25.3...v0.26.0` Full Changelog line.
- `git diff --check`: passed.
- `git merge-base --is-ancestor v0.25.3 HEAD`: passed.

## CI run IDs

- Dev CI for `21ab9eab2dd9ae0d0a16fdbdf03ea842ed9227aa` (#4731): green (run `50520957754` success).
- Dev CI for `ed4f24a67cfadccc7912f4da42c0ddcfbaa8a0e1` (#4758): queued at release prep (run `50530679127`); must be green before merge.
- Release candidate CI: pending PR/first push CI for `release/v0.26.0`.

## Known gaps

- Full `npm test` not run locally; dev CI run `50530679127` must pass for `ed4f24a67` and PR CI full suite must pass on the final release PR head before merging.
- Promotion still requires green `CI Status` on the final release PR head and dev CI `50530679127`, merge to `main` with a two-parent merge commit pinned to the reviewed head, annotated tag `v0.26.0` triggering the Release workflow, dispatched CI npm publish success, and post-publication verification. Do not record publication until the GitHub release (65 assets) and npm readback are verified.
