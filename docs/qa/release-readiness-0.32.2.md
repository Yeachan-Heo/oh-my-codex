# Release readiness: v0.32.2

## Compare range

- Previous tag: `v0.32.1` (`aac460253f2772f224e05c5ba0b6f97f63b5d3c9`, merge of release PR #5058).
- Main source: `aac460253f2772f224e05c5ba0b6f97f63b5d3c9` (merged `v0.32.1` release PR #5058).
- Dev source: `64620bc0958a350a9a36fb081b95300aad307d3c` (PR #5059 merge commit). Dev CI run `52550533067` for `64620bc0958a350a9a36fb081b95300aad307d3c` is completed/success (2026-12-29T16:04:27Z).
- Candidate branch: `release/v0.32.2`, based on `64620bc0958a350a9a36fb081b95300aad307d3c`. `origin/main` `aac460253f2772f224e05c5ba0b6f97f63b5d3c9` is already an ancestor of `origin/dev` via dev sync commit `f87e79ac230c6a4579dd367b37efba4e5ef125ae` and PR #5059 merge `64620bc0958a350a9a36fb081b95300aad307d3c`, so no additional main merge commit is required.
- Compare inventory (`git log v0.32.1..64620bc0958a350a9a36fb081b95300aad307d3c`): 4 commits (1 merge commit), 2 PRs (#5056, #5059). PR #5059 carries the dev sync (`f87e79ac2`) and base version bump (`7b67cb5fb`) to 0.32.2.
- Versioning: patch release from `0.32.1` to `0.32.2` because the only user-facing change is a fix (#5056) plus the dev sync/version bump (#5059). No included PR adds a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability. Included PRs: #5056 and #5059.
- Prior release: v0.32.1 verified (GitHub release with 65 assets, npm `oh-my-codex@0.32.1`).

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.32.2.md](../release-notes-0.32.2.md) (2 PRs in the compare range; authors @Yeachan-Heo and @xqnode).
- Highlights: `OMX_OPENCLAW_CONFIG` path is trimmed in `getOpenClawConfig()` and whitespace-only values fall back to `~/.codex/.omx-config.json` (#5056); v0.32.1 release brought back into `dev` and base version bumped to 0.32.2 (#5059).

## Local gates

- `npm ci`: completed (`node_modules` untracked and not committed).
- `npm run build`: passed.
- `node dist/scripts/check-version-sync.js --tag v0.32.2`: passed.
- `npm run lint`: passed.
- `npm run check:no-unused`: passed.
- `node --test dist/openclaw/__tests__/config.test.js`: passed (also confirmed the new whitespace test fails when the #5056 trim is reverted locally, then restored).
- `git diff --check`: passed.
- `node dist/scripts/generate-release-body.js --template RELEASE_BODY.md --out <output> --current-tag v0.32.2 --previous-tag v0.32.1 --repo Yeachan-Heo/oh-my-codex`: passed using temporary local tags removed immediately after the check (local output replaces the Contributors section with git shortlog names because the release tag is not published yet).
- Ancestry: `git merge-base --is-ancestor origin/main HEAD`, `git merge-base --is-ancestor origin/dev HEAD`, and `git merge-base --is-ancestor v0.32.1 HEAD`: passed.

## Known gaps

- CI run IDs for this release PR are not available until the release PR is opened; record the release PR `CI Status` run ID after opening the PR.
- No publication, tag, push, or GitHub release was performed at doc time; all verification above is local.

## Remaining gates

- Open release PR `release/v0.32.2` -> `main` titled `release: v0.32.2` and wait for green `CI Status` on the release PR head and zero unresolved review threads.
- Merge the release PR to `main` with a merge commit (never squash/rebase), verify the merge commit on `main` and main CI push run success.
- Create signed tag `v0.32.2` on the merge commit and push it; verify the Release workflow succeeds and GitHub release `v0.32.2` is published (non-draft, non-prerelease, native assets attached).
- Dispatch CI on `main` with `release_tag=v0.32.2` and `release_sha=<merge commit>`, wait for success including Publish npm, and verify npm registry `latest=0.32.2`.
