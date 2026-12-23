# Release readiness: v0.27.5

## Compare range

- Previous tag: `v0.27.4` (`cebe83e09d596b788a1050907b919df9f82859e6`), main release merged in #4787.
- Candidate: `release/v0.27.5` from `main` `cebe83e09d596b788a1050907b919df9f82859e6`, which carries `dev` `405e93d50154332a3f8b789589c98740cfd0d444` via two-parent merge `d73843b965e4eb8b92122b404b569a6ef3463f76` (includes #4788).
- Range: `v0.27.4..release/v0.27.5` (1 product PR plus the dev merge and v0.27.5 release prep commit).
- Ancestry: `git merge-base --is-ancestor v0.27.4 HEAD` passed; `git merge-base --is-ancestor origin/main HEAD` passed; `git merge-base --is-ancestor origin/dev HEAD` passed.
- Versioning: patch bump to `0.27.5` per owner directives 2026-12-16 and the established 0.27.x patch series precedent (v0.27.2 shipped HUD feature #4779 as a patch). Included PRs: #4788. It renders the existing native-agent roster in aligned table form without adding a new configuration source, CLI surface, file/section, data source, or workflow capability, so the bump is patch.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.27.5.md](../release-notes-0.27.5.md) (1 PR: #4788).
- Highlights: HUD native agent rows now render as an aligned table with name, type, elapsed time, side-panel agent path, optional scope, and `turns:<N>` when a subagent has run more than one turn; compact single-row output is preserved when no optional metadata is present, optional columns are omitted when no agent needs them, missing middle cells use a placeholder so later columns stay aligned, and trailing optional columns are dropped and cells ellipsized to respect `maxWidth`, while sanitization and short-nickname de-duplication are preserved (#4788).
- #4787 is the previous release PR for v0.27.4 and is excluded from this range.

## Local gates

- `npm ci`: passed
- `npm run build`: passed
- `npm run lint`: passed (checked 966 files)
- `npm run check:no-unused`: passed
- `npm run verify:generated`: passed
- `npm run verify:native-agents`: passed (18 installable native agents, 32 setup prompt assets)
- `npm run build:runtime`: passed (built `omx-runtime` at 0.27.5)
- `node dist/scripts/check-version-sync.js --tag v0.27.5`: passed (`package=0.27.5 workspace=0.27.5 tag=v0.27.5`)
- Targeted tests: passed (119 pass, 0 fail, 0 skipped across 5 files) covering `dist/hud/__tests__/render.test.js`, `dist/scripts/__tests__/generate-release-body.test.js`, `dist/cli/__tests__/version.test.js`, `dist/cli/__tests__/version-sync-contract.test.js`, and `dist/utils/__tests__/version.test.js`.
- `generate-release-body.js` validation with a temporary local tag `v0.27.5` (removed after validation): passed; generated body contained the expected title, version, and `v0.27.4...v0.27.5` Full Changelog line. Contributors were reviewed against the merged PR author and prior release-train sentence format (`Thanks to @Yeachan-Heo.`).
- `git diff --check`: passed.
- `git merge-base --is-ancestor v0.27.4 HEAD`: passed.
- `git merge-base --is-ancestor origin/main HEAD`: passed.
- `git merge-base --is-ancestor origin/dev HEAD`: passed.

## CI run IDs

- Dev CI for `405e93d50` (#4788): run `50789818449`, completed success.
- Release candidate CI: pending PR/first push CI for `release/v0.27.5`.

## Known gaps

- Full `npm test` not run locally; PR CI full suite must pass on the final release PR head before merging.
- Promotion still requires green `CI Status` on the final release PR head, merge to `main` with a two-parent merge commit pinned to the reviewed head, annotated tag `v0.27.5` triggering the Release workflow, dispatched CI npm publish success, and post-publication verification. Do not record publication until the GitHub release assets and npm readback are verified.
