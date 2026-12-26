# Release readiness: v0.29.5

## Compare range

- Previous tag: `v0.29.4` (`9b0b343da48f0c5ffeeac23981a741aa1fcf1d27` merge; release commit `595388b174f81cb8c93a0278e0162898a22f940a`).
- Dev source: `ce2f141aae6041861effca0ac739b27695087e2b` (3 commits/PRs: #4959, #4960, #4961). Dev CI run `51866361616` is SUCCESS for this commit.
- Candidate branch: `release/v0.29.5`, created from `origin/main` `9b0b343da48f0c5ffeeac23981a741aa1fcf1d27` and carrying `origin/dev` via a two-parent merge (`Merge origin/dev into release/v0.29.5 for v0.29.5`).
- Versioning: patch bump to `0.29.5` per owner directives (decide version from actual change content, not conventional-commit prefix, and keep patch bumps for fix-only releases). Included PRs: #4959, #4960, #4961. #4959 extends internal offline measurement reporting and documentation with no user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability; #4960 and #4961 are fixes, so the patch bump is appropriate.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.29.5.md](../release-notes-0.29.5.md) (3 PRs: #4959, #4960, #4961).
- Highlights: reported the offline progressive-guidance candidate layer budget with exact L0/L1/L2/operator/unclassified totals and target estimates (report schema version 4), showing neither provisional target is reachable by whole-module relocation alone (#4959; #4524); preserved edited headings, separator rows, and role rows in recordless legacy four-column model-table-only AGENTS.md files as local-edit conflicts while normalizing the legacy provider note (#4960; #4578; refs #4523); and reused the watcher cycle session scope for active-team leader nudge, deep-interview gate, and HUD staleness checks to avoid repeated `session.json` reads within an idle cycle (#4961; #4326).

## Local gates

- `npm run build`: passed.
- `node dist/scripts/check-version-sync.js --tag v0.29.5`: passed (`package=0.29.5 workspace=0.29.5 tag=v0.29.5`).
- `node dist/cli/__tests__/version-sync-contract.test.js`: passed (2/2).
- `npm run lint`: passed (`biome lint src`, 990 files checked; only the pre-existing Biome config deprecation notice).
- `git diff --check`: passed.
- `RELEASE_BODY.md` heading is `# oh-my-codex v0.29.5`; `generate-release-body` validation passed using an ephemeral local `v0.29.5` tag (deleted after generation) and produced the expected `v0.29.4...v0.29.5` compare line and `Thanks to Bellman for contributing to this release.` contributors line. `node dist/scripts/__tests__/generate-release-body.test.js` passed (8/8).
- Focused compiled tests: `setup-agents-overwrite` and `agents-md` passed (171 tests, 171 pass); `notify-fallback-watcher-session-pointer-steady` passed (2 tests, 2 pass); `progressive-guidance-measure` passed 12 of 13 subtests. The single failing subtest (`RESULTS.md baseline revision must match measured sources`) fails locally in this full (non-shallow) clone because `RESULTS.md` records baseline revision `c8a135eb04d899e466071c6a304632689908c5e7` while PR #4960 changed `src/utils/agents-md.ts`; CI's shallow checkout skips that git baseline check. This is recorded as a local verification gap for the CI `test:node` job.
- Ancestry: `git merge-base --is-ancestor origin/main HEAD` and `git merge-base --is-ancestor origin/dev HEAD` passed. `git merge-base --is-ancestor v0.29.4 origin/dev` does not pass in this repository state because `v0.29.4` was merged to `main` but not fast-forwarded into `dev`; `v0.29.4` is an ancestor of the release candidate through `origin/main`.

## Known gaps

- CI run IDs are not available until the release PR is opened and CI starts; record the release PR `CI Status` run ID after opening the PR.
- `progressive-guidance-measure.test.js` local non-shallow baseline check gap noted above; CI remains the authoritative full-suite gate.

## Remaining gates

- Open release PR `release/v0.29.5` -> `main` titled `release: v0.29.5` and wait for green `CI Status` on the release PR head.
- Record the release PR CI run ID once available.
- Merge the release PR to `main` with a merge commit (never squash/rebase) per owner directive, tag `v0.29.5`, and verify the tag-triggered Release workflow and npm publish readback.
