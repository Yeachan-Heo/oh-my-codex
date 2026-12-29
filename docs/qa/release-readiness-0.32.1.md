# Release readiness: v0.32.1

## Compare range

- Previous tag: `v0.32.0` (`72a60c2583f615c4bb7fa895439d03bc300bd36e` merge of release PR #5051; release commit `5f68bb72b28003b11d84b338bb3905499b04d7ff`).
- Main source: `72a60c2583f615c4bb7fa895439d03bc300bd36e` (merged `v0.32.0` release PR #5051).
- Dev source: `654d9855f20ba9bc8343fdfdc04d7a2037e314f9` (PR #5057 squash commit). Dev CI run `52519031570` for the prior dev head `f567a84bd37f75a2ce6b067c70af9c470bbcd7de` is completed/success. CI run `52529345080` for `654d9855f20ba9bc8343fdfdc04d7a2037e314f9` was in progress at doc time; see Known gaps.
- Candidate branch: `release/v0.32.1`, based on `654d9855f20ba9bc8343fdfdc04d7a2037e314f9`. `origin/main` `72a60c2583f615c4bb7fa895439d03bc300bd36e` is already an ancestor of `origin/dev` via PR #5052 merge `7ffd439eceecad700bb29e4c0f06317ec6cbe286`, so no additional main merge commit is required.
- Compare inventory (`git log v0.32.0..654d9855f20ba9bc8343fdfdc04d7a2037e314f9`): 6 commits (1 merge commit), 5 PRs (#5052, #5053, #5054, #5055, #5057). PR #5055 is a test-only update, not a user-facing change.
- Versioning: patch release from `0.32.0` to `0.32.1` because all included PRs are fixes (#5053, #5054, #5057), a test-only update (#5055), and the dev sync/version bump (#5052). None adds a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability. Included PRs: #5052, #5053, #5054, #5055, and #5057.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.32.1.md](../release-notes-0.32.1.md) (5 PRs in the compare range; authors @Yeachan-Heo and @xqnode).
- Highlights: canonical `askuserQuestion` lifecycle outcomes without a legacy normalization warning (#5054); autoresearch `sandbox.md` frontmatter strips only matching outer quotes (#5053); quality gate config rejects empty and non-string `mode` values (#5057); Ultragoal T16 test state changes kept inside the test (#5055).

## Local gates

- `npm ci`: completed (172 packages; `node_modules` untracked and not committed).
- `npm run build`: passed.
- `node dist/scripts/check-version-sync.js --tag v0.32.1`: passed (`[version-sync] OK package=0.32.1 workspace=0.32.1 tag=v0.32.1`).
- `npm run lint`: passed (`biome lint src`, only the pre-existing Biome config deprecation notice).
- `npm run check:no-unused`: passed.
- `node --test dist/runtime/__tests__/run-outcome.test.js dist/autoresearch/__tests__/contracts.test.js dist/config/__tests__/quality-gates.test.js`: passed (71/71 tests, 9 suites).
- `node --test dist/ultragoal/__tests__/artifacts.test.js`: passed (95/95 tests, 2 suites).
- `git diff --check`: passed.
- `node dist/scripts/generate-release-body.js --template RELEASE_BODY.md --out <output> --current-tag v0.32.1 --previous-tag v0.32.0 --repo Yeachan-Heo/oh-my-codex`: passed using temporary local tags removed immediately after the check (local output replaces the Contributors section with git shortlog names because the release tag is not published yet).
- Ancestry: `git merge-base --is-ancestor origin/main HEAD`, `git merge-base --is-ancestor origin/dev HEAD`, and `git merge-base --is-ancestor v0.32.0 HEAD`: passed.

## Known gaps

- Dev CI run `52529345080` for `654d9855f20ba9bc8343fdfdc04d7a2037e314f9` was still in progress when this document was written; the prior dev head CI run `52519031570` for `f567a84bd37f75a2ce6b067c70af9c470bbcd7de` completed successfully.
- CI run IDs for this release PR are not available until the release PR is opened; record the release PR `CI Status` run ID after opening the PR.
- No publication, tag, push, or GitHub release was performed at doc time; all verification above is local.

## Remaining gates

- Open release PR `release/v0.32.1` -> `main` titled `release: v0.32.1` and wait for green `CI Status` on the release PR head and zero unresolved review threads.
- Merge the release PR to `main` with a merge commit (never squash/rebase), verify the merge commit on `main` and main CI push run success.
- Create signed tag `v0.32.1` on the merge commit and push it; verify the Release workflow succeeds and GitHub release `v0.32.1` is published (non-draft, non-prerelease, native assets attached).
- Dispatch CI on `main` with `release_tag=v0.32.1` and `release_sha=<merge commit>`, wait for success including Publish npm, and verify npm registry `latest=0.32.1`.
