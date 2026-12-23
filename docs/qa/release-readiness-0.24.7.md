# Release readiness: v0.24.7

## Compare range

- Previous tag: `v0.24.6` (`afc674312b36e19f6211fa85e0e7c447acf94ce4`), main release merged in #4673.
- Candidate: `release/0.24.7` from `main` `afc674312b36e19f6211fa85e0e7c447acf94ce4`, which carries `dev` `c243ba21aea455efbe1c7af657abfbf6544c74a0` via two-parent merge `7331d04e4884b388f4de9679019a1ce3923d0a11` (includes #4670, #4671, and #4672).
- Range: `v0.24.6..release/0.24.7` (3 product PRs plus the dev merge and v0.24.7 release prep commit).
- Ancestry: `git merge-base --is-ancestor v0.24.6 HEAD` passed.
- Versioning: patch bump to `0.24.7` per owner directive 2026-12-16. Included PRs: #4670, #4671, #4672. All are fixes to existing uninstall, guidance, and HUD surfaces without a new configuration or CLI surface, so the bump is a patch.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.24.7.md](../release-notes-0.24.7.md) (3 PRs: #4670, #4671, #4672).
- Highlights: uninstall removes the stale AGENTS guidance ownership baseline after an interrupted rewrite (#4670); guidance refresh preserves edited legacy AGENTS model tables without an ownership baseline (#4671); HUD owner liveness matches verified session aliases (#4672).
- #4673 is the previous release PR for v0.24.6 and is excluded from this range.

## Local gates

- `npm ci`: passed
- `npm run build`: passed
- `npm run lint`: passed
- `npm run check:no-unused`: passed
- `npm run verify:generated`: passed (plugin bundle, capabilities lock, prompt guidance, catalog docs)
- `npm run verify:native-agents`: passed (18 installable native agents and 32 setup prompt assets)
- `npm run build:runtime`: passed (built `omx-runtime` at 0.24.7)
- `node dist/scripts/check-version-sync.js --tag v0.24.7`: passed (`workspace=0.24.7 tag=v0.24.7`)
- Targeted tests: passed across `uninstall`, `setup-agents-overwrite`, and `hud/watch-owner` (3 files, 215 tests).
- `generate-release-body.js` validation with a temporary local ref `v0.24.7` (removed after validation): passed; the template keeps all Highlights, the `## Contributors` section, and the correct `v0.24.6...v0.24.7` Full Changelog.
- `git diff --check`: passed.

## CI run IDs

- Dev CI for candidate `c243ba21aea455efbe1c7af657abfbf6544c74a0`: [run 50060014705](https://github.com/Yeachan-Heo/oh-my-codex/actions/runs/50060014705), success (20 success / 10 skipped).
- Release candidate CI: pending PR/first push CI for `release/0.24.7`.

## Known gaps

- Full `npm test` not run locally; dev CI passed on `c243ba21aea455efbe1c7af657abfbf6544c74a0`.
- Promotion still requires green `CI Status` on the final release PR head, merge to `main`, tag-triggered release workflow success, dispatched CI npm publish success, and post-publication verification. Do not record publication until GitHub release and npm readback are verified.
