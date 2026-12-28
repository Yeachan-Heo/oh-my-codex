# Release readiness: v0.31.7

## Compare range

- Previous tag: `v0.31.6` (`0dac11a9ad5c5eb39c6a5448ae5391ac13eaf3d8` merge of release PR #5013; release commit `1ff162bfeab1fc1da1833021281ef27ed966ccf5`).
- Main source: `0dac11a9ad5c5eb39c6a5448ae5391ac13eaf3d8` (merged `v0.31.6` release PR #5013).
- Dev source: `b0800168e9bf1a0a2318627269fe5335d6f0552c` (2 merged PRs: #5014, #5016). Dev CI run `52189907149` for this commit is `completed`/`success` (CI + Dev Merge Issue Close).
- Candidate branch: `release/v0.31.7`, created from `origin/dev` `b0800168e9bf1a0a2318627269fe5335d6f0552c`. `origin/main` `0dac11a9ad5c5eb39c6a5448ae5391ac13eaf3d8` is already an ancestor of `origin/dev` via PR #5014 merge `ab4a3de55d7bc848d18c5c156aadc2f9cc5c4b1a`, so no additional main merge commit is required.
- Compare inventory (`git log v0.31.6..origin/dev`): 9 commits, 2 PRs (#5014, #5016).
- Versioning: patch bump to `0.31.7` per owner directives 2026-12-16 (decide version from actual change content, not the conventional-commit prefix). Included PRs #5014 and #5016: update setup-refresh defaults to user-scope plugin skills with legacy-user-install preservation and installed-plugin preference (#5016), plus the dev sync/version bump (#5014). #5016 adjusts existing refresh behavior and does not add a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability; #5014 is release-prep-only (merging `main` v0.31.6 into `dev` and bumping the dev base version).

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.31.7.md](../release-notes-0.31.7.md) (2 PRs: #5014 and #5016 by @Yeachan-Heo and @iqdoctor).
- Highlights: Update setup refresh defaults to `--scope user --plugin` when no saved setup choice exists, preserves saved scope/install-mode choices, keeps legacy user delivery on cross-folder refresh when an existing OMX-managed legacy user install is detected, and prefers a valid installed plugin cache over retained legacy `[OMX]` leftovers (#5016).

## Local gates

- `npm ci`: completed (172 packages; `node_modules` untracked and not committed).
- `npm run build`: passed.
- `node dist/scripts/check-version-sync.js --tag v0.31.7`: passed (`[version-sync] OK package=0.31.7 workspace=0.31.7 tag=v0.31.7`).
- `node --test dist/cli/__tests__/version-sync-contract.test.js dist/cli/__tests__/update.test.js dist/cli/__tests__/setup-install-mode.test.js`: passed (254/254).
- `npm run lint`: passed (`biome lint src`, 1003 files checked; only the pre-existing Biome config deprecation notice).
- `npm run check:no-unused`: passed.
- `git diff --check`: passed.
- `RELEASE_BODY.md` heading is `# oh-my-codex v0.31.7`; `generate-release-body.js --template RELEASE_BODY.md --out /tmp/RELEASE_BODY.generated.md --current-tag v0.31.7 --previous-tag v0.31.6 --repo Yeachan-Heo/oh-my-codex` validation passed using a temporary local tag removed immediately after the check (local run replaces contributors/compare only because the release tag is not published yet and no GitHub token is present).
- Ancestry: `git merge-base --is-ancestor origin/main HEAD` and `git merge-base --is-ancestor v0.31.6 HEAD` passed.

## Known gaps

- Only one user-facing change is included in this release (#5016, update setup-refresh defaults/install-mode detection); PR #5014 is release-prep-only (dev sync from `main` v0.31.6 and base-version bump to `0.31.7`).
- CI run IDs for the release PR are not available until the release PR is opened and CI starts; record the release PR `CI Status` run ID after opening the PR.
- Dev CI run `52189907149` for `b0800168e9bf1a0a2318627269fe5335d6f0552c` is completed/success.
- The lane's local `gh` is unauthenticated; push, release PR creation, merge, tag, workflow dispatch, and release checks are blocked locally and must be executed by the parent conversation (see the lane report for worktree path and commit SHA).

## Remaining gates

- Open release PR `release/v0.31.7` -> `main` titled `release: v0.31.7` and wait for green `CI Status` on the release PR head and zero unresolved review threads.
- Merge the release PR to `main` with a merge commit (never squash/rebase), verify the merge commit on `main` and main CI push run success.
- Create signed tag `v0.31.7` on the merge commit and push it; verify the Release workflow succeeds and GitHub release `v0.31.7` is published (non-draft, non-prerelease, native assets attached).
- Dispatch CI on `main` with `release_tag=v0.31.7` and `release_sha=<merge commit>`, wait for success including Publish npm, and verify npm registry `latest=0.31.7`.
