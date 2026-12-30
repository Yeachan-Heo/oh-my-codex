# Release readiness: v0.32.3

## Compare range

- Previous tag: `v0.32.2` (`4408a5310ae7a552ddc591559928130d15f8337b`, merge of release PR #5060).
- Main source: `4408a5310ae7a552ddc591559928130d15f8337b` (merged `v0.32.2` release PR #5060).
- Dev source: `f296213c7e2866cee618f62993b86639305f5ec4` (squash merge of PR #5064). Dev CI run `52624822868` for `f296213c7e2866cee618f62993b86639305f5ec4` is completed/success (2026-12-29T22:42:14Z).
- Candidate branch: `release/v0.32.3`, based on `f296213c7e2866cee618f62993b86639305f5ec4`. `origin/main` `4408a5310ae7a552ddc591559928130d15f8337b` is already an ancestor of `origin/dev` via dev sync commit `258f5db9631e6b662018fc685b1fd759f545e7d8` and PR #5061 merge `c777a5c47f780d770f88b03d2a6d698e7981bb2d`, so no additional main merge commit is required.
- Compare inventory (`git log v0.32.2..f296213c7e2866cee618f62993b86639305f5ec4`): 5 commits (1 merge commit), 3 PRs (#5061, #5063, #5064). PR #5061 carries the dev sync (`258f5db96`) and base version bump (`2859355ce`) to 0.32.3.
- Versioning: patch release from `0.32.2` to `0.32.3` because the only user-facing code change is a fix (#5064), plus a documentation clarification (#5063) and the dev sync/version bump (#5061). No included PR adds a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability. Included PRs: #5061, #5063, #5064.
- Prior release: v0.32.2 verified (GitHub release with 65 assets, npm `oh-my-codex@0.32.2`).

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.32.3.md](../release-notes-0.32.3.md) (3 PRs in the compare range; authors @Yeachan-Heo and @ev78394).
- Highlights: Ultragoal completion checkpoints reject an explicit `get_goal` null readback before legacy-plan migration and stay pending until a fresh snapshot shows the original goal complete (#5064); Stop hook gives the null-readback recovery once per paired checkpoint (#5064); canonical `AGENTS.md` templates clarify setup authorization and scope (#5063); v0.32.2 release brought back into `dev` and base version bumped to 0.32.3 (#5061).

## Local gates

- `npm ci`: completed (`node_modules` untracked and not committed).
- `npm run build`: passed.
- `node dist/scripts/check-version-sync.js --tag v0.32.3`: passed.
- `npm run lint`: passed.
- `npm run check:no-unused`: passed.
- `git diff --check`: passed.
- `node dist/scripts/generate-release-body.js --template RELEASE_BODY.md --out <output> --current-tag v0.32.3 --previous-tag v0.32.2 --repo Yeachan-Heo/oh-my-codex`: passed using temporary local tags removed immediately after the check (local output replaces the Contributors section with git shortlog names because the release tag is not published yet).
- Ancestry: `git merge-base --is-ancestor origin/main HEAD`, `git merge-base --is-ancestor origin/dev HEAD`, and `git merge-base --is-ancestor v0.32.2 HEAD`: passed.

## Known gaps

- CI run IDs for this release PR are not available until the release PR is opened; record the release PR `CI Status` run ID after opening the PR.
- No publication, tag, push, or GitHub release was performed at doc time; all verification above is local.

## Remaining gates

- Open release PR `release/v0.32.3` -> `main` titled `release: v0.32.3` and wait for green `CI Status` on the release PR head and zero unresolved review threads.
- Merge the release PR to `main` with a merge commit (never squash/rebase), verify the merge commit on `main` and main CI push run success.
- Create signed tag `v0.32.3` on the merge commit and push it; verify the Release workflow succeeds and GitHub release `v0.32.3` is published (non-draft, non-prerelease, native assets attached).
- Dispatch CI on `main` with `release_tag=v0.32.3` and `release_sha=<merge commit>`, wait for success including Publish npm, and verify npm registry `latest=0.32.3`.
