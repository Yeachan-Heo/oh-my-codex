# Release readiness: v0.23.3

## Compare range

- Previous tag: `v0.23.2` (`49ebbe07a0c508b4d954c01ba2ad3e1375eba816`), main release merged in #4635.
- Candidate: `release/0.23.3` from `main` `49ebbe07a0c508b4d954c01ba2ad3e1375eba816`, with a two-parent merge of `dev` `3560747bc5b6623e40dcf93bb18808208cecba88` (includes #4634, #4636, and #4633).
- Range: `v0.23.2..release/0.23.3` (3 merged PRs plus the dev merge and release prep commit).
- Ancestry: `git merge-base --is-ancestor v0.23.2 HEAD` passed.
- Versioning: patch bump to `0.23.3` per owner directive 2026-12-16 (fix-only release; no user-facing features accumulated since `v0.23.2`).

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.23.3.md](../release-notes-0.23.3.md) (3 PRs: #4634, #4636, #4633).
- Highlights: setup projects an optional external user policy source into AGENTS.md (#4634); retained dead HUD panes behind live leaders are reaped (#4636); inline code marker examples are masked during AGENTS.md classification (#4633).
- #4635 is the previous release PR for v0.23.2 and is excluded from this range.

## Local gates

- `npm ci`: passed
- `npm run build`: passed
- `npm run lint`: passed (Biome checked 959 files; existing config deprecation notice only)
- `npm run check:no-unused`: passed
- `npm run verify:generated`: passed (plugin bundle, capabilities lock, prompt guidance, catalog docs)
- `npm run verify:native-agents`: passed (18 installable native agents and 32 setup prompt assets)
- `npm run build:runtime`: passed (built `omx-runtime` at 0.23.3)
- `node dist/scripts/check-version-sync.js --tag v0.23.3`: passed (`package=0.23.3 workspace=0.23.3 tag=v0.23.3`)
- Targeted tests: passed across `setup-user-policy-projection`, `agents-md`, `guidance`, `uninstall`, `markdown-structure`, HUD `tmux`, HUD `reconcile`, and HUD `index` (8 files, 385 tests); `npm run test:plugin-boundaries:compiled` passed (4 files, 77 tests).
- `generate-release-body.js` validation with a temporary local ref `v0.23.3` (removed after validation): passed; the template keeps all Highlights, the `## Contributors` section, and the correct `v0.23.2...v0.23.3` Full Changelog.
- `git diff --check`: passed.

## CI run IDs

- Dev CI for candidate `3560747bc5b6623e40dcf93bb18808208cecba88`: [run 49872679983](https://github.com/Yeachan-Heo/oh-my-codex/actions/runs/49872679983), success.
- Release candidate CI: pending PR/first push CI for `release/0.23.3`.

## Known gaps

- Full `npm test` not run locally; dev CI passed on `3560747bc5b6623e40dcf93bb18808208cecba88`.
- Promotion still requires green `CI Status` on the final release PR head, merge to `main`, tag-triggered release workflow success, dispatched CI npm publish success, and post-publication verification. Do not record publication until GitHub release and npm readback are verified.
