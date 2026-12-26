# Release readiness: v0.29.6

## Compare range

- Previous tag: `v0.29.5` (`77beb52a54b65e53575eb017962791a3b2ecdcf2` merge; release commit `af0c02229a`).
- Dev source: `eb1ec50d625f2c2080e6d5409aa91ca3e0e11a66` (3 commits/PRs: #4963, #4964, #4965). Dev CI run `51875052449` is SUCCESS for this commit.
- Candidate branch: `release/v0.29.6`, created from `origin/main` `77beb52a54b65e53575eb017962791a3b2ecdcf2` and carrying `origin/dev` via a two-parent merge (`Merge origin/dev into release/v0.29.6 for v0.29.6`).
- Versioning: patch bump to `0.29.6` per owner directives (decide version from actual change content, not conventional-commit prefix, and keep patch bumps for fix-only releases). Included PRs: #4963, #4964, #4965. #4965 extends internal offline measurement reporting and documentation with no user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability; #4963 is a documentation baseline refresh and #4964 is a fix, so the patch bump is appropriate.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.29.6.md](../release-notes-0.29.6.md) (3 PRs: #4963, #4964, #4965).
- Highlights: reported rendered progressive-guidance candidate layer budgets for all eight setup profiles (rendered L0/L1/L2/operator totals, canonical deltas, provisional range evidence; report schema version 5) while keeping live trials unobserved (#4965; #4524); derived leader-nudge `allWorkersIdle` from the team progress snapshot so each worker status is read once per idle active-team cycle (#4964; #4326); and refreshed the progressive-guidance baseline revision in `RESULTS.md` to the measured source (#4963; #4578).

## Local gates

- `npm run build`: passed.
- `node dist/scripts/check-version-sync.js --tag v0.29.6`: passed (`package=0.29.6 workspace=0.29.6 tag=v0.29.6`).
- `node dist/cli/__tests__/version-sync-contract.test.js`: passed (2/2).
- `npm run lint`: passed (`biome lint src`, 991 files checked; only the pre-existing Biome config deprecation notice).
- `git diff --check`: passed.
- `RELEASE_BODY.md` heading is `# oh-my-codex v0.29.6`; `generate-release-body` validation passed using an ephemeral local `v0.29.6` tag (deleted after generation) and produced the expected `v0.29.5...v0.29.6` compare line and `Thanks to Bellman for contributing to this release.` contributors line. `node dist/scripts/__tests__/generate-release-body.test.js` passed (8/8).
- Focused compiled tests: `notify-fallback-watcher-worker-status-steady` passed (1/1); `progressive-guidance-measure` passed (14/14).
- Ancestry: `git merge-base --is-ancestor origin/main HEAD`, `git merge-base --is-ancestor origin/dev HEAD`, and `git merge-base --is-ancestor v0.29.5 HEAD` passed. `git merge-base --is-ancestor v0.29.5 origin/dev` does not pass in this repository state because `v0.29.5` was merged to `main` but not fast-forwarded into `dev`; `v0.29.5` is an ancestor of the release candidate through `origin/main`.

## Known gaps

- CI run IDs for the release PR are not available until the release PR is opened and CI starts; record the release PR `CI Status` run ID after opening the PR.

## Remaining gates

- Open release PR `release/v0.29.6` -> `main` titled `release: v0.29.6` and wait for green `CI Status` on the release PR head.
- Record the release PR CI run ID once available.
- Merge the release PR to `main` with a merge commit (never squash/rebase) per owner directive, tag `v0.29.6`, and verify the tag-triggered Release workflow and npm publish readback.
- After publish, fast-forward `dev` to the shipped `main` commit and bump dev metadata to the next development base version.
