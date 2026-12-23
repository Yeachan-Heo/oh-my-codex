# Release readiness: v0.23.2

## Compare range

- Previous tag: `v0.23.1` (`f906766d8bda7e237fb83595a55bd181d9fc3039`), main release merged in #4625.
- Candidate: `release/0.23.2` from `main` `f906766d8bda7e237fb83595a55bd181d9fc3039`, with a two-parent merge of `dev` `aac36bdfdcc332a8bb70bfe9907b1098b3a40503` (includes #4626, #4627, #4628, #4629, #4630, #4631, and #4632).
- Range: `v0.23.1..release/0.23.2` (7 merged PRs plus the dev merge and release prep commit).
- Ancestry: `git merge-base --is-ancestor v0.23.1 HEAD` passed.
- Versioning: patch bump to `0.23.2` per owner directive 2026-12-16 (fix-only release; no user-facing features accumulated since `v0.23.1`).

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.23.2.md](../release-notes-0.23.2.md) (7 PRs: #4626, #4627, #4628, #4629, #4630, #4631, #4632).
- Highlights: worker guidance accepts multiple managed regions (#4626); unchanged setup preserves the AGENTS.md guidance baseline (#4627); orphaned HUD panes behind dead leaders are reaped (#4629); digests mask policy marker examples in code fences (#4630); uninstall removes verified model-table sections (#4631); team HUD spawns forward all root env overrides (#4632); README adds Star History rank and trending badges (#4628).
- #4625 is the previous release PR for v0.23.1 and is excluded from this range.

## Local gates

- `npm ci`: passed
- `npm run build`: passed
- `npm run lint`: passed (Biome checked 958 files; existing config deprecation notice only)
- `npm run check:no-unused`: passed
- `npm run verify:generated`: passed (plugin bundle, capabilities lock, prompt guidance, catalog docs)
- `npm run verify:native-agents`: passed (18 installable native agents and 32 setup prompt assets)
- `npm run build:runtime`: passed (built `omx-runtime` at 0.23.2)
- `node dist/scripts/check-version-sync.js --tag v0.23.2`: passed (`package=0.23.2 workspace=0.23.2 tag=v0.23.2`)
- Targeted tests: passed across `guidance`, `setup-agents-overwrite`, `uninstall`, HUD `tmux`, HUD `reconcile`, `hud-tmux-injection`, and `agents-md` (7 files, 414 tests); `npm run test:plugin-boundaries:compiled` passed (77 tests).
- `generate-release-body.js` validation with a temporary local ref `v0.23.2` (removed after validation): passed; the template keeps all Highlights, the `## Contributors` section, and the correct `v0.23.1...v0.23.2` Full Changelog.
- `git diff --check`: passed.

## CI run IDs

- Dev CI for candidate `aac36bdfdcc332a8bb70bfe9907b1098b3a40503`: [run 49854158743](https://github.com/Yeachan-Heo/oh-my-codex/actions/runs/49854158743), success.
- Release candidate CI: pending PR/first push CI for `release/0.23.2`.

## Known gaps

- Full `npm test` not run locally; dev CI passed on `aac36bdfdcc332a8bb70bfe9907b1098b3a40503`.
- Promotion still requires green `CI Status` on the final release PR head, merge to `main`, tag-triggered release workflow success, dispatched CI npm publish success, and post-publication verification. Do not record publication until GitHub release and npm readback are verified.
