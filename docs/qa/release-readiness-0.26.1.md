# Release readiness: v0.26.1

## Compare range

- Previous tag: `v0.26.0` (`25dda9482bd992504c5c8606016d9ae1de279755`), main release merged in #4759.
- Candidate: `release/v0.26.1` from `main` `25dda9482bd992504c5c8606016d9ae1de279755`, which carries `dev` `e9c91eb2b9263bf1788c1533b93a228981639bbc` via two-parent merge `b500fbb6bc2e8a19517115bb1d3bcf6a4116d66d` (includes #4760).
- Range: `v0.26.0..release/v0.26.1` (1 product PR plus the dev merge and v0.26.1 release prep commit).
- Ancestry: `git merge-base --is-ancestor v0.26.0 HEAD` passed.
- Versioning: patch bump to `0.26.1` per owner directives 2026-12-16. Included PR: #4760, which only hardens team worker Stop hook replay suppression and escalation with no new user-facing capability, configuration source, CLI surface, or file/section.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.26.1.md](../release-notes-0.26.1.md) (1 PR: #4760).
- Highlights: Codex native Stop hook suppresses identical `in_progress` team worker Stop replays including same-turn replays, re-blocks fresh turns and task-state changes, tracks live-task progress with a turn-aware signature, clears stale progress when the live guard no longer applies, and escalates repeated unchanged fresh turns to the team leader after the third attempt (#4760).
- #4759 is the previous release PR for v0.26.0 and is excluded from this range.

## Local gates

- `npm ci`: passed
- `npm run build`: passed
- `npm run lint`: passed
- `npm run check:no-unused`: passed
- `npm run verify:generated`: passed
- `npm run verify:native-agents`: passed
- `npm run build:runtime`: passed (built `omx-runtime` at 0.26.1)
- `node dist/scripts/check-version-sync.js --tag v0.26.1`: passed (`package=0.26.1 workspace=0.26.1 tag=v0.26.1`)
- Targeted tests: passed (808 pass, 0 fail) across `cli/__tests__/ask`, `cli/__tests__/nested-help-routing`, `hooks/extensibility/__tests__/dispatcher-caller`, `cli/__tests__/version`, `cli/__tests__/version-sync-contract`, `scripts/__tests__/generate-release-body`, `scripts/__tests__/verify-native-release-assets`, `utils/__tests__/version`, `verification/__tests__/explore-harness-release-workflow`, `verification/__tests__/native-release-manifest`, and `scripts/__tests__/codex-native-hook`.
- `generate-release-body.js` validation with a temporary local tag `v0.26.1` (removed after validation): passed; generated body contained the expected title, Contributors section, and `v0.26.0...v0.26.1` Full Changelog line.
- `git diff --check`: passed.
- `git merge-base --is-ancestor v0.26.0 HEAD`: passed.

## CI run IDs

- Dev CI for `e9c91eb2b9263bf1788c1533b93a228981639bbc` (#4760): green (run `50547486849` success).
- Release candidate CI: pending PR/first push CI for `release/v0.26.1`.

## Known gaps

- Full `npm test` not run locally; PR CI full suite must pass on the final release PR head before merging.
- Promotion still requires green `CI Status` on the final release PR head, merge to `main` with a two-parent merge commit pinned to the reviewed head, annotated tag `v0.26.1` triggering the Release workflow, dispatched CI npm publish success, and post-publication verification. Do not record publication until the GitHub release assets and npm readback are verified.
