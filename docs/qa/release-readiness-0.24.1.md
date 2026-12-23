# Release readiness: v0.24.1

## Compare range

- Previous tag: `v0.24.0` (`c86fb8a9c52d47821b23351072dd84337a3dd265`), main release merged in #4641.
- Candidate: `release/0.24.1` from `main` `c86fb8a9c52d47821b23351072dd84337a3dd265`, which carries `dev` `7682d0a67473a6155cc12be3dd533bef265fdd35` via two-parent merge `6ad2ad17722d53bfc713c9221df76c33ddc2e266` (includes #4638, #4639, #4640, #4642, #4644, and #4643).
- Range: `v0.24.0..release/0.24.1` (6 product PRs plus the dev merge and v0.24.1 release prep commit).
- Ancestry: `git merge-base --is-ancestor v0.24.0 HEAD` passed.
- Versioning: patch bump to `0.24.1` per owner directive 2026-12-16. Included PRs: #4638, #4639, #4640, #4642, #4644, #4643. All six are user-facing fixes without a new capability surface, so the bump is a patch.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.24.1.md](../release-notes-0.24.1.md) (6 PRs: #4638, #4639, #4640, #4642, #4644, #4643).
- Highlights: uninstall removes projected external policy with managed sections (#4638) and rechecks the AGENTS.md snapshot before rewriting (#4643); HUD reconciles stale-session panes before launch reuse (#4639) and reaps orphans whose leader is another HUD pane (#4642); guidance inspect warns on unparseable setup preferences (#4640) and withholds counts on ambiguous policy projection (#4644).
- #4641 is the previous release PR for v0.24.0 and is excluded from this range.

## Local gates

- `npm ci`: passed
- `npm run build`: passed
- `npm run lint`: passed (Biome checked 959 files; existing config deprecation notice only)
- `npm run check:no-unused`: passed
- `npm run verify:generated`: passed (plugin bundle, capabilities lock, prompt guidance, catalog docs)
- `npm run verify:native-agents`: passed (18 installable native agents and 32 setup prompt assets)
- `npm run build:runtime`: passed (built `omx-runtime` at 0.24.1)
- `node dist/scripts/check-version-sync.js --tag v0.24.1`: passed (`package=0.24.1 workspace=0.24.1 tag=v0.24.1`)
- Targeted tests: passed across `guidance`, `uninstall`, `setup-user-policy-projection`, `agents-md`, HUD `index`, HUD `tmux`, and HUD `reconcile` (7 files, 372 tests); `npm run test:plugin-boundaries:compiled` passed (4 files, 77 tests).
- `generate-release-body.js` validation with a temporary local ref `v0.24.1` (removed after validation): passed; the template keeps all Highlights, the `## Contributors` section, and the correct `v0.24.0...v0.24.1` Full Changelog.
- `git diff --check`: passed.

## CI run IDs

- Dev CI for candidate `7682d0a67473a6155cc12be3dd533bef265fdd35`: [run 49905700291](https://github.com/Yeachan-Heo/oh-my-codex/actions/runs/49905700291), success.
- Release candidate CI: pending PR/first push CI for `release/0.24.1`.

## Known gaps

- Full `npm test` not run locally; dev CI passed on `7682d0a67473a6155cc12be3dd533bef265fdd35`.
- Promotion still requires green `CI Status` on the final release PR head, merge to `main`, tag-triggered release workflow success, dispatched CI npm publish success, and post-publication verification. Do not record publication until GitHub release and npm readback are verified.
