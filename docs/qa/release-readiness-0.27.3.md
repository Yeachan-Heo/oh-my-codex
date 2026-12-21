# Release readiness: v0.27.3

## Compare range

- Previous tag: `v0.27.2` (`ebcfd8b336f8897b19d89a70b57cde75eddcb111`), main release merged in #4781.
- Candidate: `release/v0.27.3` from `main` `ebcfd8b336f8897b19d89a70b57cde75eddcb111`, which carries `dev` `fcb3ef008090824db21501e292543d67bff7b041` via two-parent merge `d894eff9186ab62d3a3ccb7cb9415463d9ba48c5` (includes #4780).
- Range: `v0.27.2..release/v0.27.3` (1 product PR plus the dev merge and v0.27.3 release prep commit).
- Ancestry: `git merge-base --is-ancestor v0.27.2 HEAD` passed; `git merge-base --is-ancestor origin/main HEAD` passed; `git merge-base --is-ancestor origin/dev HEAD` passed.
- Versioning: patch bump to `0.27.3` per owner directives 2026-12-16. Included PRs: #4780. It corrects the adaptive tmux question pane minimum-height calculation on tall terminals, with no new user-facing capability, configuration source, CLI surface, or file/section, so the bump is patch.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.27.3.md](../release-notes-0.27.3.md) (1 PR: #4780).
- Highlights: the adaptive tmux question pane no longer expands its minimum height to 60% of available terminal height on tall terminals; the minimum large-pane height is now capped at 18 lines (or the available maximum when smaller), so it renders at the requested content height above the 18-line floor (#4780).
- #4781 is the previous release PR for v0.27.2 and is excluded from this range.

## Local gates

- `npm ci`: passed
- `npm run build`: passed
- `npm run lint`: passed (checked 966 files)
- `npm run check:no-unused`: passed
- `npm run verify:generated`: passed
- `npm run verify:native-agents`: passed (18 installable native agents, 32 setup prompt assets)
- `npm run build:runtime`: passed (built `omx-runtime` at 0.27.3)
- `node dist/scripts/check-version-sync.js --tag v0.27.3`: passed (`package=0.27.3 workspace=0.27.3 tag=v0.27.3`)
- Targeted tests: passed (164 pass, 0 fail, 0 skipped across 13 files) covering `dist/question/__tests__`, `dist/cli/__tests__/question.test.js`, `dist/cli/__tests__/version.test.js`, `dist/cli/__tests__/version-sync-contract.test.js`, `dist/utils/__tests__/version.test.js`, and `dist/scripts/__tests__/generate-release-body.test.js`.
- `generate-release-body.js` validation with a temporary local tag `v0.27.3` (removed after validation): passed; generated body contained the expected title, Contributors section, and `v0.27.2...v0.27.3` Full Changelog line.
- `git diff --check`: passed.
- `git merge-base --is-ancestor v0.27.2 HEAD`: passed.

## CI run IDs

- Dev CI for `fcb3ef00` (#4780): run `50707656459`, completed success.
- Release candidate CI: pending PR/first push CI for `release/v0.27.3`.

## Known gaps

- Full `npm test` not run locally; PR CI full suite must pass on the final release PR head before merging.
- Promotion still requires green `CI Status` on the final release PR head, merge to `main` with a two-parent merge commit pinned to the reviewed head, annotated tag `v0.27.3` triggering the Release workflow, dispatched CI npm publish success, and post-publication verification. Do not record publication until the GitHub release assets and npm readback are verified.
