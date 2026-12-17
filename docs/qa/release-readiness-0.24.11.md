# Release readiness: v0.24.11

## Compare range

- Previous tag: `v0.24.10` (`8360f43aa37c168188dd5f0cd89c4b3c0964a1fc`), main release merged in #4686.
- Candidate: `release/0.24.11` from `main` `8360f43aa37c168188dd5f0cd89c4b3c0964a1fc`, which carries `dev` `f0c48c4c20d929dbea5edcfaafc89fea323e7491` via two-parent merge (includes #4687, #4688, and #4689).
- Range: `v0.24.10..release/0.24.11` (3 product PRs plus the dev merge and v0.24.11 release prep commit).
- Ancestry: `git merge-base --is-ancestor v0.24.10 HEAD` passed.
- Versioning: patch bump to `0.24.11` per owner directive 2026-12-16. Included PRs: #4687, #4688, #4689. All are fixes to existing uninstall, AGENTS guidance projection, and HUD reconcile surfaces without a new configuration or CLI surface, so the bump is a patch.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.24.11.md](../release-notes-0.24.11.md) (3 PRs: #4687, #4688, #4689).
- Highlights: uninstall verifies an unbaselined policy projection against its external source and skips removal when unreadable or locally edited (#4687); external policy projection normalizes source line endings to the target AGENTS.md line ending while preserving the source byte-for-byte (#4688); HUD reconcile reaps sessionless, leaderless owned HUD panes before selection (#4689).
- #4686 is the previous release PR for v0.24.10 and is excluded from this range.

## Local gates

- `npm ci`: passed
- `npm run build`: passed
- `npm run lint`: passed
- `npm run check:no-unused`: passed
- `npm run verify:generated`: passed (plugin bundle, capabilities lock, prompt guidance, catalog docs)
- `npm run verify:native-agents`: passed
- `npm run build:runtime`: passed (built `omx-runtime` at 0.24.11)
- `node dist/scripts/check-version-sync.js --tag v0.24.11`: passed
- Targeted tests: passed across `agents-md`, `setup-user-policy-projection`, `hud/reconcile`, `uninstall`, `hud/tmux`, and `hud/index` (6 files, 368 tests).
- `generate-release-body.js` validation with a temporary local tag `v0.24.11` (removed after validation): passed; the template keeps all Highlights, the `## Contributors` section, and the correct `v0.24.10...v0.24.11` Full Changelog.
- `git diff --check`: passed.

## CI run IDs

- Dev CI for candidate `f0c48c4c20d929dbea5edcfaafc89fea323e7491`: [run 50165282106](https://github.com/Yeachan-Heo/oh-my-codex/actions/runs/50165282106), success (20 success / 10 skipped). Dev merge close run [50165282130](https://github.com/Yeachan-Heo/oh-my-codex/actions/runs/50165282130), success.
- Release candidate CI: pending PR/first push CI for `release/0.24.11`.

## Known gaps

- Full `npm test` not run locally; dev CI passed on `f0c48c4c20d929dbea5edcfaafc89fea323e7491`.
- Promotion still requires green `CI Status` on the final release PR head, merge to `main`, tag-triggered release workflow success, dispatched CI npm publish success, and post-publication verification. Do not record publication until GitHub release and npm readback are verified.
