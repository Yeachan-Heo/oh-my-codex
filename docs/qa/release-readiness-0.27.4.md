# Release readiness: v0.27.4

## Compare range

- Previous tag: `v0.27.3` (`054acd83c1e11780a7e98b6dd8506cf41b994c1a`), main release merged in #4783.
- Candidate: `release/v0.27.4` from `main` `054acd83c1e11780a7e98b6dd8506cf41b994c1a`, which carries `dev` `4b8b6ce6810ab61e07ad1534af3a6756c668166a` via two-parent merge `e046a3ab8af134f88a15dd1b6e49086e7e89a8a1` (includes #4786).
- Range: `v0.27.3..release/v0.27.4` (1 product PR plus the dev merge and v0.27.4 release prep commit).
- Ancestry: `git merge-base --is-ancestor v0.27.3 HEAD` passed; `git merge-base --is-ancestor origin/main HEAD` passed; `git merge-base --is-ancestor origin/dev HEAD` passed.
- Versioning: patch bump to `0.27.4` per owner directives 2026-12-16. Included PRs: #4786. It restores HUD visibility for native subagent threads that run later turns, with no new user-facing capability, configuration source, CLI surface, or file/section, so the bump is patch.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.27.4.md](../release-notes-0.27.4.md) (1 PR: #4786).
- Highlights: later child-scoped hook activity carrying `agent_id` reopens a previously completed native subagent child so continued subagent threads (for example Ralplan lane reuse) reappear in the HUD without creating a new thread or counting every activity event as a turn, while preserving the original `native_started_at` lifecycle anchor (#4786).
- #4783 is the previous release PR for v0.27.3 and is excluded from this range.

## Local gates

- `npm ci`: passed
- `npm run build`: passed
- `npm run lint`: passed (checked 966 files)
- `npm run check:no-unused`: passed
- `npm run verify:generated`: passed
- `npm run verify:native-agents`: passed (18 installable native agents, 32 setup prompt assets)
- `npm run build:runtime`: passed (built `omx-runtime` at 0.27.4)
- `node dist/scripts/check-version-sync.js --tag v0.27.4`: passed (`package=0.27.4 workspace=0.27.4 tag=v0.27.4`)
- Targeted tests: passed (822 pass, 0 fail, 0 skipped across 6 files) covering `dist/subagents/__tests__/tracker.test.js`, `dist/scripts/__tests__/codex-native-hook.test.js`, `dist/cli/__tests__/version.test.js`, `dist/cli/__tests__/version-sync-contract.test.js`, `dist/utils/__tests__/version.test.js`, and `dist/scripts/__tests__/generate-release-body.test.js`.
- `generate-release-body.js` validation with a temporary local tag `v0.27.4` (removed after validation): passed; generated body contained the expected title, Contributors section, and `v0.27.3...v0.27.4` Full Changelog line.
- `git diff --check`: passed.
- `git merge-base --is-ancestor v0.27.3 HEAD`: passed.

## CI run IDs

- Dev CI for `4b8b6ce68` (#4786): run `50759110035`, completed success.
- Release candidate CI: pending PR/first push CI for `release/v0.27.4`.

## Known gaps

- Full `npm test` not run locally; PR CI full suite must pass on the final release PR head before merging.
- Promotion still requires green `CI Status` on the final release PR head, merge to `main` with a two-parent merge commit pinned to the reviewed head, annotated tag `v0.27.4` triggering the Release workflow, dispatched CI npm publish success, and post-publication verification. Do not record publication until the GitHub release assets and npm readback are verified.
