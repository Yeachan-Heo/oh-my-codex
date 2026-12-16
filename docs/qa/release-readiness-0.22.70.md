# Release readiness: v0.22.70

## Compare range

- Previous tag: `v0.22.69` (`16d42eeb69a3e9a9602743356b5f6012428f419d`), main release merged in #4583.
- Candidate: `release/0.22.70` from `main` `16d42eeb69a3e9a9602743356b5f6012428f419d`, with two-parent merges of `dev` `1afb1fbfe9343390eed8b85bcf4c8ea0f7e5b7e3` (includes #4582, #4584, #4585, #4586, #4587, #4588, #4589, #4590, #4591, and #4592), `dev` `eb4ecdd1841cef4f27b18a1dc1aee872bda29b4a` (includes #4479 and #4323), `dev` `fd800ff3629aef34c1ac9c45375d9dfbc66c888e` (includes #4594), and `dev` `2e1ea69a7e4b3233c58b9d4a3850246163fc39e3` (includes #4593, #4596, #4597, and #4598).
- Range: `v0.22.69..release/0.22.70` (17 merged PRs plus the dev merges and release prep commits).
- Ancestry: `git merge-base --is-ancestor v0.22.69 HEAD` passed.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.22.70.md](../release-notes-0.22.70.md) (17 PRs, #4323, #4479, #4582, #4584-#4594, #4596-#4598).
- Highlights: AGENTS.md lifecycle protection and conflict recovery (#4582, #4586, #4589, #4590), inline user policy preservation in agents-init (#4597), and shared malformed managed boundary diagnostics in doctor and setup (#4594); capability-aware guidance, reference validation, Team-disabled guidance rejection, and configured-state-root resolution for session overlays and team worker artifacts (#4584, #4587, #4588, #4592, #4596, #4598); HUD probe and pane-snapshot reuse for attachment and owner liveness plus leader pane id ownership enforcement (#4323, #4585, #4591, #4593); troubleshooting and README guidance updates (#4589, #4596) and hook SDK composer submission failure reproduction notes (#4479).
- #4583 is the previous release PR for v0.22.69 and is excluded from this range.

## Local gates

- `npm ci`: passed
- `npm run build`: passed
- `npm run lint`: passed
- `npm run check:no-unused`: passed
- `npm run verify:generated`: passed (plugin bundle, capabilities lock, prompt guidance, catalog docs)
- `npm run verify:native-agents`: passed
- `node dist/scripts/check-version-sync.js`: passed (`package=0.22.70 workspace=0.22.70`)
- Targeted tests: 385/385 passed across `agents-init`, `guidance`, `setup-agents-overwrite`, `team-mode-agents-template-3699`, `uninstall`, `index` (HUD), `tmux`, `watch-detached`, `agents-md`, `generated-artifact-drift`, `generate-release-body`, `prompt-inventory`, `lockfile`, and `version-sync-contract`; `npm run test:plugin-boundaries:compiled` passed 77/77.
- Post-merge focused sanity tests for #4323, #4479, and #4594: `launch-fallback`, `index` (HUD), `reconcile`, `tmux`, `watch-detached`, `hud-tmux-injection`, `windows-popup-loop-contract`, `doctor-warning-copy`, and `setup-agents-overwrite` passed.
- Post-merge focused sanity tests for #4593, #4596, #4597, and #4598: `agents-init`, `guidance`, `team-mode-agents-template-3699`, `index` (HUD), and `watch-owner` passed; focused typecheck/build passed.
- `generate-release-body.js` validation with local tag `v0.22.70`: passed; generated body includes `## Contributors`, the correct `**Full Changelog**` line (`v0.22.69...v0.22.70`), and all highlights. Local shortlog reports `Bellman <54757707+Yeachan-Heo@users.noreply.github.com>` for the range, which maps to @Yeachan-Heo; the release-workflow API path will emit that handle.

## CI run IDs

- Dev CI for candidate `639df4d00e1ad61462be9c380c87fbae70c7af70`: [run 49640788620](https://github.com/Yeachan-Heo/oh-my-codex/actions/runs/49640788620), success. PR #4590 merged at `1afb1fbfe9343390eed8b85bcf4c8ea0f7e5b7e3` before release prep.
- Release candidate CI: pending PR/first push CI for the updated `release/0.22.70` head (after merging dev `eb4ecdd1` with #4479 and #4323, dev `fd800ff3` with #4594, and dev `2e1ea69a` with #4593, #4596, #4597, and #4598).

## Known gaps

- Full `npm test` was not run locally; dev CI passed on `639df4d00`. Broader local native-runtime suites require `npm run build:runtime` and were not completed in this lane.
- Promotion still requires green `CI Status` on the final release PR head, merge to `main`, tag-triggered release workflow success, and post-publication verification. Do not record publication until GitHub release and npm readback are verified.
