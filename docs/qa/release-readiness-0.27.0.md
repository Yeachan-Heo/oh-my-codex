# Release readiness: v0.27.0

## Compare range

- Previous tag: `v0.26.2` (`2ffddbbc2f7b0a76b01fb95603740ef12b7f967c`), main release merged in #4764.
- Candidate: `release/v0.27.0` from `main` `2ffddbbc2f7b0a76b01fb95603740ef12b7f967c`, which carries `dev` `edd66a3367da2fe7c0b52618511aee718992279d` via two-parent merge `1fecec592090115e6b22d03c476c05c817b65914` (includes #4766, #4767).
- Range: `v0.26.2..release/v0.27.0` (2 product PRs plus the dev merge and v0.27.0 release prep commit).
- Ancestry: `git merge-base --is-ancestor v0.26.2 HEAD` passed; `git merge-base --is-ancestor origin/main HEAD` passed; `git merge-base --is-ancestor origin/dev HEAD` passed.
- Versioning: minor bump to `0.27.0` per owner directives 2026-12-16. Included PRs: #4767, #4766. #4767 adds a new user-facing capability and guidance surfaces (structured question answer receipts in native-hook execution guidance, deep-interview skill guidance, AGENTS templates, and question-coordinator bridge docs), so the bump is minor; #4766 is documentation-only (Arabic README translation).

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.27.0.md](../release-notes-0.27.0.md) (2 PRs: #4766, #4767).
- Highlights: structured `omx question` answer receipts are now required in leader/deep-interview guidance across native-hook execution guidance, skill guidance, and AGENTS templates (#4767); Arabic README translation added and linked from language indexes (#4766).
- #4764 is the previous release PR for v0.26.2 and is excluded from this range.

## Local gates

- `npm ci`: passed
- `npm run build`: passed
- `npm run lint`: passed
- `npm run check:no-unused`: passed
- `npm run verify:generated`: passed
- `npm run verify:native-agents`: passed
- `npm run build:runtime`: passed (built `omx-runtime` at 0.27.0)
- `node dist/scripts/check-version-sync.js --tag v0.27.0`: passed (`package=0.27.0 workspace=0.27.0 tag=v0.27.0`)
- Targeted tests: passed (784 pass, 0 fail) across `question/__tests__/answer-receipt`, `hooks/__tests__/deep-interview-contract`, `scripts/__tests__/codex-native-hook`, `cli/__tests__/version`, `cli/__tests__/version-sync-contract`, `scripts/__tests__/generate-release-body`, `scripts/__tests__/verify-native-release-assets`, `utils/__tests__/version`, `verification/__tests__/explore-harness-release-workflow`, and `verification/__tests__/native-release-manifest`.
- `generate-release-body.js` validation with a temporary local tag `v0.27.0` (removed after validation): passed; generated body contained the expected title, Contributors section, and `v0.26.2...v0.27.0` Full Changelog line.
- `git diff --check`: passed.
- `git merge-base --is-ancestor v0.26.2 HEAD`: passed.

## CI run IDs

- Dev CI for `edd66a3367da2fe7c0b52618511aee718992279d` (#4767): green (run `50582139994` success).
- Release candidate CI: pending PR/first push CI for `release/v0.27.0`.

## Known gaps

- Full `npm test` did not complete locally: the run timed out after 20 minutes while still progressing through `test:node` with no failures observed in the log. Targeted tests above passed; PR CI full suite must pass on the final release PR head before merging.
- Promotion still requires green `CI Status` on the final release PR head, merge to `main` with a two-parent merge commit pinned to the reviewed head, annotated tag `v0.27.0` triggering the Release workflow, dispatched CI npm publish success, and post-publication verification. Do not record publication until the GitHub release assets and npm readback are verified.
