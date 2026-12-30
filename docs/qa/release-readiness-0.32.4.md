# Release readiness: v0.32.4

## Compare range

- Previous tag: `v0.32.3` (`61d530db91628cb4bc4571ea337806530f358bea`, merge of release PR #5068).
- Main source: `61d530db91628cb4bc4571ea337806530f358bea` (merged `v0.32.3` release PR #5068).
- Dev source: `81414bd193f897873cee9276a19d92a634e9e711` (squash merge of PR #5071); PR #5070 is `eed58b868fe747c41f0d5e8771281cffa177973d` and PR #5040 is `fcbb974ea7600a30cde91eafcfe47926779bb346`. Dev CI run `52648709578` for `eed58b868fe747c41f0d5e8771281cffa177973d` is completed/success (2026-12-30T01:11:30Z); PR #5071 advanced `dev` to `81414bd193f897873cee9276a19d92a634e9e711` after that run.
- Candidate branch: `release/v0.32.4`, based on `81414bd193f897873cee9276a19d92a634e9e711`. `origin/main` `61d530db91628cb4bc4571ea337806530f358bea` is already an ancestor of `origin/dev` via dev sync commit `1ca7dd4c3f55acecc59e530c70b93e92b6c9442a` and PR #5069 merge `d2968990dea7c4de8c6705dbe3c16f0ec4b0186e`, so no additional main merge commit is required.
- Compare inventory (`git log v0.32.3..81414bd193f897873cee9276a19d92a634e9e711`): 6 commits (2 merge commits), 4 PRs (#5040, #5069, #5070, #5071). PR #5069 carries the dev sync (`1ca7dd4c3`) and base version bump (`4fa9c13c0`) to 0.32.4.
- Versioning: patch release from `0.32.3` to `0.32.4` because all three user-facing changes are fixes (#5040, #5070, #5071), plus the dev sync/version bump (#5069). #5071 reads existing Codex `config.toml` subagent limits rather than adding a new OMX configuration source or CLI surface. No included PR adds a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability. Included PRs: #5040, #5069, #5070, #5071.
- Prior release: v0.32.3 verified (GitHub release with 65 assets at 2026-12-30T00:25:42Z, npm `oh-my-codex@0.32.3` at 2026-12-30T01:14:10Z).

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.32.4.md](../release-notes-0.32.4.md) (4 PRs in the compare range; authors @Yeachan-Heo, @ahad-hossin, and @iqdoctor).
- Highlights: Leader follows the Silver Rule by reusing or resuming the assigned saved subagent for follow-up on the same verified assignment, retrying Unavailable saved agents once before one replacement attempt, and closing confirmed stale or completed subagents when at capacity (#5040); Conductor delegates broad research and reviews instead of performing them in the Main agent (#5040); wiki search tokenizes Vietnamese words with stacked diacritics as whole tokens (#5070); the session-start saved-subagent reopen list reads its display cap from Codex `config.toml` and always lists agents marked Unavailable (#5071); v0.32.3 release brought back into `dev` and base version bumped to 0.32.4 (#5069).

## Local gates

- `npm ci`: completed (`node_modules` untracked and not committed).
- `npm run build`: passed.
- `npm run build:runtime`: passed (needed by the native hook tests; build output untracked and not committed).
- `node dist/scripts/check-version-sync.js --tag v0.32.4`: passed.
- `npm run lint`: passed.
- `npm run check:no-unused`: passed.
- Related tests: passed.
  - `dist/wiki/__tests__/cjk-tokenize.test.js`: 16/16 passed.
  - `dist/config/__tests__/subagents.test.js`: 4/4 passed.
  - `dist/leader/__tests__/contract.test.js`: 21/21 passed.
  - `dist/scripts/__tests__/progressive-guidance-measure.test.js`: 16/16 passed.
  - `dist/subagents/__tests__/tracker.test.js`: 86/86 passed.
  - `dist/scripts/__tests__/codex-native-hook.test.js` targeted session-start saved-subagent tests: 3/3 passed (`does not suggest duplicate same-role subagent spawns when reopen ids exist`, `retries unavailable persisted subagents before replacement guidance`, and `yields Unknown tool availability guidance when SessionStart lacks available_tools`).
- `git diff --check`: passed.
- `node dist/scripts/generate-release-body.js --template RELEASE_BODY.md --out <output> --current-tag v0.32.4 --previous-tag v0.32.3 --repo Yeachan-Heo/oh-my-codex`: passed using temporary local tags removed immediately after the check (local output replaces the Contributors section with git shortlog names because the release tag is not published yet).
- Ancestry: `git merge-base --is-ancestor origin/main HEAD`, `git merge-base --is-ancestor origin/dev HEAD`, and `git merge-base --is-ancestor v0.32.3 HEAD`: passed.

## Known gaps

- The dev CI run ID for the final dev commit `81414bd193f897873cee9276a19d92a634e9e711` is not recorded; the available dev CI evidence `52648709578` covers the earlier dev snapshot `eed58b868fe747c41f0d5e8771281cffa177973d`.
- CI run IDs for this release PR are not available until the release PR is opened; record the release PR `CI Status` run ID after opening the PR.
- No publication, tag, push, or GitHub release was performed at doc time; all verification above is local.

## Remaining gates

- Open release PR `release/v0.32.4` -> `main` titled `release: v0.32.4` and wait for green `CI Status` on the release PR head and zero unresolved review threads.
- Merge the release PR to `main` with a merge commit (never squash/rebase), verify the merge commit on `main` and main CI push run success.
- Create signed tag `v0.32.4` on the merge commit and push it; verify the Release workflow succeeds and GitHub release `v0.32.4` is published (non-draft, non-prerelease, native assets attached).
- Dispatch CI on `main` with `release_tag=v0.32.4` and `release_sha=<merge commit>`, wait for success including Publish npm, and verify npm registry `latest=0.32.4`.
