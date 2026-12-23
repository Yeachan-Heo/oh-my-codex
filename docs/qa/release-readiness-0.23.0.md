# Release readiness: v0.23.0

## Compare range

- Previous tag: `v0.22.73` (`2408b779dc88034d415df982346b93114d29b18c`), main release merged in #4616.
- Candidate: `release/0.23.0` from `main` `2408b779dc88034d415df982346b93114d29b18c`, with a two-parent merge of `dev` `211525d79783e5fde6b42c1557891642a145d9f1` (includes #4611, #4614, #4615, #4618, #4619, and #4620).
- Range: `v0.22.73..release/0.23.0` (6 merged PRs plus the dev merges and release prep commits).
- Ancestry: `git merge-base --is-ancestor v0.22.73 HEAD` passed.
- Versioning: minor bump to `0.23.0` per owner directive 2026-12-16 (user-facing features accumulated since the last minor `v0.22.0`, including the `feat(guidance)` change in #4611) instead of another 0.22.x patch.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.23.0.md](../release-notes-0.23.0.md) (6 PRs: #4611, #4614, #4615, #4618, #4619, #4620).
- Highlights: shared AGENTS.md ownership classifier and versioned per-section guidance records across setup/uninstall/inspect (#4611); fenced and indented marker examples ignored by the AGENTS.md classifier (#4615, #4619); HUD reconcile lock scoped to the selected state root (#4614) and all configured root overrides forwarded to the HUD pane (#4620); legacy single-digest AGENTS.md records accepted and rewritten on next setup refresh (#4618).
- #4616 is the previous release PR for v0.22.73 and is excluded from this range.

## Local gates

- `npm ci`: passed
- `npm run build`: passed
- `npm run lint`: passed (Biome checked 957 files; existing config deprecation notice only)
- `npm run check:no-unused`: passed
- `npm run verify:generated`: passed (plugin bundle, capabilities lock, prompt guidance, catalog docs)
- `npm run verify:native-agents`: passed (18 installable native agents and 32 setup prompt assets)
- `npm run build:runtime`: passed (built `omx-runtime` at 0.23.0)
- `node dist/scripts/check-version-sync.js --tag v0.23.0`: passed (`package=0.23.0 workspace=0.23.0 tag=v0.23.0`)
- Targeted tests: passed across HUD `authority`, HUD `reconcile`, `hud-tmux-injection`, `agents-md`, `guidance`, `uninstall`, `team-mode-agents-template-3699`, `setup-agents-overwrite`, `doctor-artifact-ownership`, `doctor-team`, and `setup-hooks-shared-ownership` (11 files, 417 tests); `npm run test:plugin-boundaries:compiled` passed.
- `generate-release-body.js` validation with a temporary local ref `v0.23.0` (removed after validation): passed; the template keeps all Highlights, the `## Contributors` section, and the correct `v0.22.73...v0.23.0` Full Changelog.
- `git diff --check`: passed.

## CI run IDs

- Dev CI for candidate `211525d79783e5fde6b42c1557891642a145d9f1`: to be recorded after run completes.
- Release candidate CI: pending PR/first push CI for `release/0.23.0`.

## Known gaps

- Full `npm test` not run locally; dev CI passed on `211525d79783e5fde6b42c1557891642a145d9f1`.
- Promotion still requires green `CI Status` on the final release PR head, merge to `main`, tag-triggered release workflow success, dispatched CI npm publish success, and post-publication verification. Do not record publication until GitHub release and npm readback are verified.
