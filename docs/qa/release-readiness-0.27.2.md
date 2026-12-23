# Release readiness: v0.27.2

## Compare range

- Previous tag: `v0.27.1` (`384ce6532caa790330d2086c76759f0c5aec297b`), main release merged in #4777.
- Candidate: `release/v0.27.2` from `main` `384ce6532caa790330d2086c76759f0c5aec297b`, which carries `dev` `6117a21b3ae5f99b1e3624f6a63d56ecd1713b55` via two-parent merge `203ba9f11` (includes #4779).
- Range: `v0.27.1..release/v0.27.2` (1 product PR plus the dev merge and v0.27.2 release prep commit).
- Ancestry: `git merge-base --is-ancestor v0.27.1 HEAD` passed; `git merge-base --is-ancestor origin/main HEAD` passed; `git merge-base --is-ancestor origin/dev HEAD` passed.
- Versioning: patch bump to `0.27.2` per owner directives 2026-12-16. Included PRs: #4779. It extends the existing HUD native subagent line with path and turn-count metadata already available from native subagent tracking, with no new user-facing capability, configuration source, CLI surface, or file/section, so the bump is patch.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.27.2.md](../release-notes-0.27.2.md) (1 PR: #4779).
- Highlights: HUD native subagent lines now render the tracked agent path and a `turns:<N>` indicator when the turn count exceeds one, sourced from native hook `thread_spawn` metadata and preserved in subagent tracking state (#4779).
- #4777 is the previous release PR for v0.27.1 and is excluded from this range.

## Local gates

- `npm ci`: passed
- `npm run build`: passed
- `npm run lint`: passed (checked 966 files)
- `npm run check:no-unused`: passed
- `npm run verify:generated`: passed
- `npm run verify:native-agents`: passed (18 installable native agents, 32 setup prompt assets)
- `npm run build:runtime`: passed (built `omx-runtime` at 0.27.2)
- `node dist/scripts/check-version-sync.js --tag v0.27.2`: passed (`package=0.27.2 workspace=0.27.2 tag=v0.27.2`)
- Targeted tests: passed (1061 pass, 0 fail, 0 skipped across 9 files) covering `hud/__tests__/render`, `hud/__tests__/state`, `hud/__tests__/index`, `scripts/__tests__/codex-native-hook`, `subagents/__tests__/tracker`, `cli/__tests__/version`, `cli/__tests__/version-sync-contract`, `utils/__tests__/version`, and `scripts/__tests__/generate-release-body`.
- `generate-release-body.js` validation with a temporary local tag `v0.27.2` (removed after validation): passed; generated body contained the expected title, Contributors section, and `v0.27.1...v0.27.2` Full Changelog line.
- `git diff --check`: passed.
- `git merge-base --is-ancestor v0.27.1 HEAD`: passed.

## CI run IDs

- Dev CI for `6117a21b` (#4779): run `50693356049`, completed success.
- Release candidate CI: pending PR/first push CI for `release/v0.27.2`.

## Known gaps

- Full `npm test` not run locally; PR CI full suite must pass on the final release PR head before merging.
- Promotion still requires green `CI Status` on the final release PR head, merge to `main` with a two-parent merge commit pinned to the reviewed head, annotated tag `v0.27.2` triggering the Release workflow, dispatched CI npm publish success, and post-publication verification. Do not record publication until the GitHub release assets and npm readback are verified.
