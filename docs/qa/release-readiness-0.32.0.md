# Release readiness: v0.32.0

## Compare range

- Previous tag: `v0.31.7` (`c8fde41ae77622e5a939c7633fc9356c053db4a5` merge of release PR #5017; release commit `0eb982f1c3463b1c76902ef5c0e467241f7932a3`).
- Main source: `c8fde41ae77622e5a939c7633fc9356c053db4a5` (merged `v0.31.7` release PR #5017).
- Dev source: `ffdd6e85cd89f0ab72d55e577d817b7e673857e1` (merge of PR #5050). Dev CI status for this commit is pending verification.
- Candidate branch: `work/release-0.32.0`, based on `ffdd6e85cd89f0ab72d55e577d817b7e673857e1`. `origin/main` `c8fde41ae77622e5a939c7633fc9356c053db4a5` is already an ancestor of `origin/dev` via PR #5022 merge `06dfcd3bdac02d861deee2b93a70bad9607433c4`, so no additional main merge commit is required.
- Compare inventory (`git log v0.31.7..ffdd6e85cd89f0ab72d55e577d817b7e673857e1`): 45 commits (10 merge commits), 21 PRs (#5019, #5021, #5022, #5023, #5024, #5026, #5028, #5029, #5030, #5036, #5037, #5038, #5039, #5041, #5042, #5045, #5046, #5047, #5048, #5049, #5050). PR #5050 is a test-only expectation update, not a user-facing change.
- Versioning: minor release from `0.31.8` to `0.32.0` because #5046 adds a new user-facing CLI option (`--token-budget` for `omx ultragoal create-goals` and `add-goal`). Included PRs: #5019, #5021, #5022, #5023, #5024, #5026, #5028, #5029, #5030, #5036, #5037, #5038, #5039, #5041, #5042, #5045, #5046, #5047, #5048, #5049, and #5050. The remaining PRs are fixes, documentation, dependency updates, a test expectation update, and the dev sync/version bump.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.32.0.md](../release-notes-0.32.0.md) (21 PRs in the compare range; authors include @Yeachan-Heo, @ev78394, @gtparkk, @ahad-hossin, @iqdoctor, @zhusha483611-glitch, @dependabot[bot], and @xqnode; reporters credited include @grimmjoww and @maoxiao0314).
- Highlights: explicit CLI `--token-budget` for Ultragoal `create-goals`/`add-goal` (#5046); plugin setup refresh and doctor facts for stale marketplace/setup state after Node upgrades (#5030); Ralplan V1 `send_input` review continuation (#5028); Unicode-preserving workflow folder names (#5024); session-bound session-less notifications (#5049).

## Local gates

- `npm ci`: completed earlier in this release prep (172 packages; `node_modules` untracked and not committed).
- `npm run build`: passed.
- `npm run build:runtime`: passed (`cargo build -p omx-runtime`; needed for notify session state tests).
- `node --test dist/cli/__tests__/ultragoal.test.js dist/ultragoal/__tests__/artifacts.test.js`: passed (157/157 tests, 3 suites).
- `node --test dist/hooks/__tests__/notify-hook-session-scope.test.js dist/hooks/__tests__/prompt-session-provenance.test.js`: passed (30/30 tests: notify session scope 22/22, prompt session provenance 8/8).
- `node dist/scripts/check-version-sync.js --tag v0.32.0`: passed (`[version-sync] OK package=0.32.0 workspace=0.32.0 tag=v0.32.0`).
- `node --test dist/cli/__tests__/version-sync-contract.test.js`: passed (2/2).
- `npm run verify:generated`: passed (`[sync-plugin-mirror] verified 24 canonical skill directories and plugin metadata`; capabilities lock ok; prompt guidance check ok; catalog check ok).
- `npm run verify:native-agents`: passed (`verified 18 installable native agents and 32 setup prompt assets`).
- `npm run lint`: passed (`biome lint src`, checked 1005 files; only the pre-existing Biome config deprecation notice).
- `npm run check:no-unused`: passed.
- `git diff --check`: passed.
- `node dist/scripts/generate-release-body.js --template RELEASE_BODY.md --out <output> --current-tag v0.32.0 --previous-tag v0.31.7 --repo Yeachan-Heo/oh-my-codex`: passed using a temporary local tag removed immediately after the check (local output replaces the Contributors section with git shortlog names because the release tag is not published yet).
- Ancestry: `git merge-base --is-ancestor origin/main HEAD`, `git merge-base --is-ancestor origin/dev HEAD`, and `git merge-base --is-ancestor v0.31.7 HEAD`: passed.

## Known gaps

- CI run IDs for this dev source and the release PR are pending; record the dev CI run and release PR `CI Status` run ID after opening the PR.
- No publication, tag, push, or GitHub release was performed; all verification above is local.

## Remaining gates

- Open release PR `work/release-0.32.0` -> `main` titled `release: v0.32.0` and wait for green `CI Status` on the release PR head and zero unresolved review threads.
- Merge the release PR to `main` with a merge commit (never squash/rebase), verify the merge commit on `main` and main CI push run success.
- Create signed tag `v0.32.0` on the merge commit and push it; verify the Release workflow succeeds and GitHub release `v0.32.0` is published (non-draft, non-prerelease, native assets attached).
- Dispatch CI on `main` with `release_tag=v0.32.0` and `release_sha=<merge commit>`, wait for success including Publish npm, and verify npm registry `latest=0.32.0`.
