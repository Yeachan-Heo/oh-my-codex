# Release readiness: v0.24.0

## Compare range

- Previous tag: `v0.23.2` (`49ebbe07a0c508b4d954c01ba2ad3e1375eba816`), main release merged in #4635.
- Candidate: `release/0.24.0` from `main` `908fe93605bbf7d6902ac1c7094c513bf606e87b`, which carries `dev` `3560747bc5b6623e40dcf93bb18808208cecba88` via two-parent merge `2e73c45a8` (includes #4634, #4636, and #4633).
- Range: `v0.23.2..release/0.24.0` (3 product PRs plus the dev merge, superseded unpublished v0.23.3 release prep #4637, and v0.24.0 release prep commit).
- Ancestry: `git merge-base --is-ancestor v0.23.2 HEAD` passed.
- Versioning: minor bump to `0.24.0` per owner directive 2026-12-16. Included PRs: #4634, #4636, #4633. #4634 adds a new user-facing capability (optional external policy source `$CODEX_HOME/omx/user-policy.md` projected into a new delimited `OMX:USER-POLICY:PROJECTION` section in user-scope `AGENTS.md`), so the bump is minor even though the PR title uses `fix(...)`.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.24.0.md](../release-notes-0.24.0.md) (3 PRs: #4634, #4636, #4633).
- Highlights: setup projects an optional external user policy source into AGENTS.md (#4634); retained dead HUD panes behind live leaders are reaped (#4636); inline code marker examples are masked during AGENTS.md classification (#4633).
- #4635 is the previous release PR for v0.23.2 and is excluded from this range. #4637 is the superseded and unpublished v0.23.3 release prep and is excluded from the product PR inventory.

## Local gates

- `npm ci`: passed
- `npm run build`: passed
- `npm run lint`: passed (Biome checked 959 files; existing config deprecation notice only)
- `npm run check:no-unused`: passed
- `npm run verify:generated`: passed (plugin bundle, capabilities lock, prompt guidance, catalog docs)
- `npm run verify:native-agents`: passed (18 installable native agents and 32 setup prompt assets)
- `npm run build:runtime`: passed (built `omx-runtime` at 0.24.0)
- `node dist/scripts/check-version-sync.js --tag v0.24.0`: passed (`package=0.24.0 workspace=0.24.0 tag=v0.24.0`)
- Targeted tests: passed across `setup-user-policy-projection`, `agents-md`, `guidance`, `uninstall`, `markdown-structure`, HUD `tmux`, HUD `reconcile`, and HUD `index` (8 files, 385 tests); `npm run test:plugin-boundaries:compiled` passed (4 files, 77 tests).
- `generate-release-body.js` validation with a temporary local ref `v0.24.0` (removed after validation): passed; the template keeps all Highlights, the `## Contributors` section, and the correct `v0.23.2...v0.24.0` Full Changelog.
- `git diff --check`: passed.

## CI run IDs

- Dev CI for candidate `3560747bc5b6623e40dcf93bb18808208cecba88`: [run 49872679983](https://github.com/Yeachan-Heo/oh-my-codex/actions/runs/49872679983), success.
- Release candidate CI: pending PR/first push CI for `release/0.24.0`.

## Known gaps

- Full `npm test` not run locally; dev CI passed on `3560747bc5b6623e40dcf93bb18808208cecba88`.
- Promotion still requires green `CI Status` on the final release PR head, merge to `main`, tag-triggered release workflow success, dispatched CI npm publish success, and post-publication verification. Do not record publication until GitHub release and npm readback are verified.
