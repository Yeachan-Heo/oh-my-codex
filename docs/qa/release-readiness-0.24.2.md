# Release readiness: v0.24.2

## Compare range

- Previous tag: `v0.24.1` (`b2f15bd14c8d4926ba3ccc10f9e3ef28da9b736c`), main release merged in #4645.
- Candidate: `release/0.24.2` from `main` `b2f15bd14c8d4926ba3ccc10f9e3ef28da9b736c`, which carries `dev` `22954783dcf57d186092497c0d4e16fd52b37bfd` via two-parent merge `ed23490645937c5c2ba2612883392e0f72562926` (includes #4647 and #4648).
- Range: `v0.24.1..release/0.24.2` (2 product PRs plus the dev merge and v0.24.2 release prep commit).
- Ancestry: `git merge-base --is-ancestor v0.24.1 HEAD` passed.
- Versioning: patch bump to `0.24.2` per owner directive 2026-12-16. Included PRs: #4647, #4648. Both are user-facing fixes without a new capability surface, so the bump is a patch.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.24.2.md](../release-notes-0.24.2.md) (2 PRs: #4647, #4648).
- Highlights: `omx doctor` uses the shared AGENTS.md guidance classification contract, warns on malformed external policy projections and ambiguous guidance boundaries without echoing user text, and warns when managed content differs from its recorded ownership baseline (#4647); HUD reapers reap owner-tagged HUD panes without a leader pane identity while leaving legacy untagged and unowned watcher panes untouched (#4648).
- #4645 is the previous release PR for v0.24.1 and is excluded from this range.

## Local gates

- `npm ci`: passed
- `npm run build`: passed
- `npm run lint`: passed (Biome checked 959 files; existing config deprecation notice only)
- `npm run check:no-unused`: passed
- `npm run verify:generated`: passed (plugin bundle, capabilities lock, prompt guidance, catalog docs)
- `npm run verify:native-agents`: passed (18 installable native agents and 32 setup prompt assets)
- `npm run build:runtime`: passed (built `omx-runtime` at 0.24.2)
- `node dist/scripts/check-version-sync.js --tag v0.24.2`: passed (`package=0.24.2 workspace=0.24.2 tag=v0.24.2`)
- Targeted tests: passed across all `doctor-*` tests, HUD `index`, HUD `tmux`, HUD `reconcile`, and `guidance` (16 files, 395 tests); `npm run test:plugin-boundaries:compiled` passed (4 files, 77 tests).
- `generate-release-body.js` validation with a temporary local ref `v0.24.2` (removed after validation): passed; the template keeps all Highlights, the `## Contributors` section, and the correct `v0.24.1...v0.24.2` Full Changelog.
- `git diff --check`: passed.

## CI run IDs

- Dev CI for candidate `22954783dcf57d186092497c0d4e16fd52b37bfd`: [run 49919345719](https://github.com/Yeachan-Heo/oh-my-codex/actions/runs/49919345719), success.
- Release candidate CI: pending PR/first push CI for `release/0.24.2`.

## Known gaps

- Full `npm test` not run locally; dev CI passed on `22954783dcf57d186092497c0d4e16fd52b37bfd`.
- Promotion still requires green `CI Status` on the final release PR head, merge to `main`, tag-triggered release workflow success, dispatched CI npm publish success, and post-publication verification. Do not record publication until GitHub release and npm readback are verified.
