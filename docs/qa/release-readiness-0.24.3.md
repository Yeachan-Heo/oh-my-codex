# Release readiness: v0.24.3

## Compare range

- Previous tag: `v0.24.2` (`8d952dd00562d8f2d1b41b83002511774e44e8b7`), main release merged in #4649.
- Candidate: `release/0.24.3` from `main` `8d952dd00562d8f2d1b41b83002511774e44e8b7`, which carries `dev` `b639377d424441398bcd2b2d873fdac334488920` via two-parent merge `a8046a6d5cd85729c5ee29a56549f9981d8d1028` (includes #4650, #4651, and #4652).
- Range: `v0.24.2..release/0.24.3` (3 product PRs plus the dev merge and v0.24.3 release prep commit).
- Ancestry: `git merge-base --is-ancestor v0.24.2 HEAD` passed.
- Versioning: patch bump to `0.24.3` per owner directive 2026-12-16. Included PRs: #4650, #4651, #4652. All are user-facing fixes without a new capability surface, so the bump is a patch.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.24.3.md](../release-notes-0.24.3.md) (3 PRs: #4650, #4651, #4652).
- Highlights: inside-tmux HUD launches reap stale-session HUD panes on the current leader pane before choosing a keeper (#4650); setup refresh strips a stale `OMX:USER-POLICY:PROJECTION` block before merges or model-table updates when the external user policy source is removed (#4651); setup treats local edits in an OMX-managed legacy AGENTS.md without an ownership baseline as an `unverified-legacy` conflict instead of overwriting them (#4652).
- #4649 is the previous release PR for v0.24.2 and is excluded from this range.

## Local gates

- `npm ci`: passed
- `npm run build`: passed
- `npm run lint`: passed (Biome checked 959 files; existing config deprecation notice only)
- `npm run check:no-unused`: passed
- `npm run verify:generated`: passed (plugin bundle, capabilities lock, prompt guidance, catalog docs)
- `npm run verify:native-agents`: passed (18 installable native agents and 32 setup prompt assets)
- `npm run build:runtime`: passed (built `omx-runtime` at 0.24.3)
- `node dist/scripts/check-version-sync.js --tag v0.24.3`: passed (`package=0.24.3 workspace=0.24.3 tag=v0.24.3`)
- Targeted tests: passed across `setup-agents-overwrite`, `setup-user-policy-projection`, `agents-md`, `guidance`, and `launch-fallback` (5 files, 177 tests).
- `generate-release-body.js` validation with a temporary local ref `v0.24.3` (removed after validation): passed; the template keeps all Highlights, the `## Contributors` section, and the correct `v0.24.2...v0.24.3` Full Changelog.
- `git diff --check`: passed.

## CI run IDs

- Dev CI for candidate `b639377d424441398bcd2b2d873fdac334488920`: [run 49936900014](https://github.com/Yeachan-Heo/oh-my-codex/actions/runs/49936900014), success.
- Release candidate CI: pending PR/first push CI for `release/0.24.3`.

## Known gaps

- Full `npm test` not run locally; dev CI passed on `b639377d424441398bcd2b2d873fdac334488920`.
- Promotion still requires green `CI Status` on the final release PR head, merge to `main`, tag-triggered release workflow success, dispatched CI npm publish success, and post-publication verification. Do not record publication until GitHub release and npm readback are verified.
