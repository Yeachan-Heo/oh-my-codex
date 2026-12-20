# Release readiness: v0.26.2

## Compare range

- Previous tag: `v0.26.1` (`2c551ff572238bf9c0aadcf4131df816d1a30ce1`), main release merged in #4761.
- Candidate: `release/v0.26.2` from `main` `2c551ff572238bf9c0aadcf4131df816d1a30ce1`, which carries `dev` `f8f0351b5c84d7b3231f61049082c4bbc3bcd17b` via two-parent merge `0a5d5655f2dbafbaac39fc85e1543745edf22967` (includes #4763).
- Range: `v0.26.1..release/v0.26.2` (1 product PR plus the dev merge and v0.26.2 release prep commit).
- Ancestry: `git merge-base --is-ancestor v0.26.1 HEAD` passed.
- Versioning: patch bump to `0.26.2` per owner directives 2026-12-16. Included PR: #4763, which only refines when the Codex native PreToolUse hook emits the `omx question` leader-pane warning for help-only and non-renderer invocations, with no new user-facing capability, configuration source, CLI surface, or file/section.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.26.2.md](../release-notes-0.26.2.md) (1 PR: #4763).
- Highlights: Codex native PreToolUse hook emits the `omx question` leader-pane return-target warning only for renderer-launching invocations; help-only (`--help`, `-h`, `help`), bare, and non-renderer `--answer-question-id` invocations no longer warn, while `--ui` and question payload invocations still warn unless `OMX_QUESTION_RETURN_PANE` is set (#4763).
- #4761 is the previous release PR for v0.26.1 and is excluded from this range.

## Local gates

- `npm ci`: passed
- `npm run build`: passed
- `npm run lint`: passed
- `npm run check:no-unused`: passed
- `npm run verify:generated`: passed
- `npm run verify:native-agents`: passed
- `npm run build:runtime`: passed (built `omx-runtime` at 0.26.2)
- `node dist/scripts/check-version-sync.js --tag v0.26.2`: passed (`package=0.26.2 workspace=0.26.2 tag=v0.26.2`)
- Targeted tests: passed (820 pass, 0 fail) across `hooks/__tests__/issue-3497-hook-simplification`, `cli/__tests__/ask`, `cli/__tests__/nested-help-routing`, `hooks/extensibility/__tests__/dispatcher-caller`, `cli/__tests__/version`, `cli/__tests__/version-sync-contract`, `scripts/__tests__/generate-release-body`, `scripts/__tests__/verify-native-release-assets`, `utils/__tests__/version`, `verification/__tests__/explore-harness-release-workflow`, `verification/__tests__/native-release-manifest`, and `scripts/__tests__/codex-native-hook`.
- `generate-release-body.js` validation with a temporary local tag `v0.26.2` (removed after validation): passed; generated body contained the expected title, Contributors section, and `v0.26.1...v0.26.2` Full Changelog line.
- `git diff --check`: passed.
- `git merge-base --is-ancestor v0.26.1 HEAD`: passed.

## CI run IDs

- Dev CI for `f8f0351b5c84d7b3231f61049082c4bbc3bcd17b` (#4763): green (run `50567626121` success).
- Release candidate CI: pending PR/first push CI for `release/v0.26.2`.

## Known gaps

- Full `npm test` not run locally; PR CI full suite must pass on the final release PR head before merging.
- Promotion still requires green `CI Status` on the final release PR head, merge to `main` with a two-parent merge commit pinned to the reviewed head, annotated tag `v0.26.2` triggering the Release workflow, dispatched CI npm publish success, and post-publication verification. Do not record publication until the GitHub release assets and npm readback are verified.
