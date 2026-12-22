# Release readiness: v0.27.7

## Compare range

- Previous tag: `v0.27.6` (`ed3a84db08d7b753072b20c99f705b274cf7d972`), main release merged in #4794.
- Dev source: `72b3e7af4eabb3136027e917febd33a7074ddd90` (5 PRs: #4791, #4792, #4793, #4795, #4797).
- Candidate branch: `release/v0.27.7`, created from `origin/main` `ed3a84db08d7b753072b20c99f705b274cf7d972` and carrying `dev` via two-parent merge `7b3085debe2a91c7fca174bf31f0f01544815c76`.
- Versioning: patch bump to `0.27.7` per owner directives 2026-12-16 (decide version from actual change content, not conventional-commit prefix). Included PRs: #4791, #4792, #4793, #4795, #4797. #4795 relocates existing template rules into the docs and skills that own them without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability; #4797 fixes the existing resume exit hint; #4791, #4792, and #4793 are dependency currency updates, so the bump is patch.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.27.7.md](../release-notes-0.27.7.md) (5 PRs: #4791, #4792, #4793, #4795, #4797).
- Highlights: the resume exit hint now resolves an explicit or session resume id to its leader/root session without guessing a leader (#4797); the always-loaded AGENTS.md template is compacted from 27,023 to 19,476 bytes by relocating rules to `docs/shared/agent-tiers.md`, `skills/team/SKILL.md`, and the deep-interview/ai-slop-cleaner skills, with the plugin mirror, capabilities lock digest, and deep-interview contract test updated (#4795); dependencies refreshed (#4791, #4792, #4793).
- #4794 is the previous release PR for v0.27.6 and is excluded from this range.

## Local gates

- `npm ci`: passed (172 packages).
- `npm run build`: passed.
- `npm run lint`: passed (checked 966 files).
- `npm run check:no-unused`: passed.
- `npm run verify:generated`: passed (24 canonical skill directories verified, capabilities lock ok, prompt guidance ok, catalog check ok).
- `npm run verify:native-agents`: passed (18 installable native agents, 32 setup prompt assets).
- `npm run build:runtime`: passed (built `omx-runtime` at 0.27.7).
- `node dist/scripts/check-version-sync.js --tag v0.27.7`: passed (`package=0.27.7 workspace=0.27.7 tag=v0.27.7`).
- Targeted tests: passed (131 pass, 0 fail, 0 skipped across 7 files) covering `dist/cli/__tests__/resume-hint.test.js` (43), `dist/hooks/__tests__/deep-interview-contract.test.js` (2), `dist/utils/__tests__/agents-md.test.js` (1), `dist/cli/__tests__/version.test.js` (29), `dist/cli/__tests__/version-sync-contract.test.js` (8), `dist/utils/__tests__/version.test.js` (42), and `dist/scripts/__tests__/generate-release-body.test.js` (6).
- `git diff --check`: passed.
- `git merge-base --is-ancestor v0.27.6 HEAD`: passed.
- `git merge-base --is-ancestor origin/main HEAD`: passed.
- `git merge-base --is-ancestor origin/dev HEAD`: passed.

## CI run IDs

- Dev CI for `72b3e7af4` (#4791/#4792/#4793/#4795/#4797): run `51032891421`, completed success at 2026-12-22T11:02:02Z.
- Release candidate CI: run `51040944879` on `c468dba31` completed success (26 success, 1 skipped by workflow conditions, 0 failures). This readiness update is committed on top of that head, so the merge gate requires green `CI Status` on the resulting final release PR head.
- The first-push candidate run `51035586963` on `d2eaf1444` was superseded by the amended head above.

## Known gaps

- Full `npm test` not run locally; PR CI full suite must pass on the final release PR head before merging.
- `generate-release-body.js` tag-time validation was not run locally because this lane must not create tags; the PR/full release workflow must validate the release body from the final `v0.27.7` tag.
- Promotion still requires green `CI Status` on the final release PR head, merge to `main` with a two-parent merge commit pinned to the reviewed head, annotated tag `v0.27.7` triggering the Release workflow, dispatched CI npm publish success, and post-publication verification. Do not record publication until the GitHub release assets and npm readback are verified.