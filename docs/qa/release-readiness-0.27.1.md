# Release readiness: v0.27.1

## Compare range

- Previous tag: `v0.27.0` (`b3891a535ce857b621e7b7fd52649b7bc70ab38f`), main release merged in #4769.
- Candidate: `release/v0.27.1` from `main` `b3891a535ce857b621e7b7fd52649b7bc70ab38f`, which carries `dev` `5eb14c2429c743407129d73ece301d25bcf33aeb` via two-parent merge `a5fb0d036` (includes #4773, #4774, #4775, #4776).
- Range: `v0.27.0..release/v0.27.1` (4 product PRs plus the dev merge and v0.27.1 release prep commit).
- Ancestry: `git merge-base --is-ancestor v0.27.0 HEAD` passed; `git merge-base --is-ancestor origin/main HEAD` passed; `git merge-base --is-ancestor origin/dev HEAD` passed.
- Versioning: patch bump to `0.27.1` per owner directives 2026-12-16. Included PRs: #4773, #4774, #4775, #4776. All four fix existing session compare, session friction, and HUD/native-hook behavior with no new user-facing capability, configuration source, CLI surface, or file/section, so the bump is patch.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.27.1.md](../release-notes-0.27.1.md) (4 PRs: #4773, #4774, #4775, #4776).
- Highlights: session compare now flags unmatched, duplicate, ambiguous, and malformed turn boundaries as assessment gaps (#4773); session friction deduplicates mirrored messages (#4774), includes custom tool calls and outputs in rankings and thresholds (#4775), and HUD/native-hook SubagentStart accepts a root or parent `thread_id` without conflicting with the child `agent_id` while retaining the native roster (#4776).
- #4769 is the previous release PR for v0.27.0 and is excluded from this range.

## Local gates

- `npm ci`: passed
- `npm run build`: passed
- `npm run lint`: passed (checked 966 files)
- `npm run check:no-unused`: passed
- `npm run verify:generated`: passed
- `npm run verify:native-agents`: passed (18 installable native agents, 32 setup prompt assets)
- `npm run build:runtime`: passed (built `omx-runtime` at 0.27.1)
- `node dist/scripts/check-version-sync.js --tag v0.27.1`: passed (`package=0.27.1 workspace=0.27.1 tag=v0.27.1`)
- Targeted tests: passed (963 pass, 0 fail, 0 skipped across 15 files) covering `session-history/__tests__`, `cli/__tests__/session-compare`, `scripts/__tests__/codex-native-hook`, `hud/__tests__/index`, `hud/__tests__/watch-realtmux`, `cli/__tests__/version`, `cli/__tests__/version-sync-contract`, `scripts/__tests__/generate-release-body`, and `utils/__tests__/version`.
- `generate-release-body.js` validation with a temporary local tag `v0.27.1` (removed after validation): passed; generated body contained the expected title, Contributors section, and `v0.27.0...v0.27.1` Full Changelog line.
- `git diff --check`: passed.
- `git merge-base --is-ancestor v0.27.0 HEAD`: passed.

## CI run IDs

- Dev CI precedent candidate `c5fd313d` (through #4775): green.
- #4776 PR checks: 31 green.
- Latest dev CI for `5eb14c242` (#4776): run `50602805190` was queued at branch creation.
- Release candidate CI: pending PR/first push CI for `release/v0.27.1`.

## Known gaps

- Full `npm test` not run locally; PR CI full suite must pass on the final release PR head before merging.
- Promotion still requires green `CI Status` on the final release PR head, merge to `main` with a two-parent merge commit pinned to the reviewed head, annotated tag `v0.27.1` triggering the Release workflow, dispatched CI npm publish success, and post-publication verification. Do not record publication until the GitHub release assets and npm readback are verified.
