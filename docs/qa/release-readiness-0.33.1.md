# Release readiness: v0.33.1

## Compare range

- Previous tag: `v0.33.0` (`6eaf8ca8d0ed7d20f0d97683736be343166add30`).
- Dev source: `c1b14ef654e6ab98e2f118df96655e29fc5da180` (also `origin/dev`).
- Main source: `8d9bbdf4e17160a28f7499a2bbc3805c0b509613` (`origin/main`), already an ancestor of `dev` `c1b14ef654e6ab98e2f118df96655e29fc5da180`.
- Candidate branch: `release/v0.33.1`, based on `dev` `c1b14ef654e6ab98e2f118df96655e29fc5da180` without rebase or reset.
- Compare inventory (`git log v0.33.0..HEAD`): 7 commits (1 merge commit), 5 PRs (#5043, #5077, #5078, #5080, #5081). #5077 carries the dev sync with v0.33.0 and the base version bump to 0.33.1.
- Versioning: patch release from `0.33.0` to `0.33.1`. All four user-facing changes are fixes (#5043, #5078, #5080, #5081); #5077 is the dev sync and base version bump. None of the included PRs adds a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability. Included PRs: #5043, #5077, #5078, #5080, #5081.
- Version metadata verified before edits: `package.json`, `package-lock.json` (root and `packages[""]`), `Cargo.toml`, `Cargo.lock` workspace members (`omx-api`, `omx-explore-harness`, `omx-mux`, `omx-runtime`, `omx-runtime-core`, `omx-sparkshell`), and `plugins/oh-my-codex/.codex-plugin/plugin.json` were already at `0.33.1`; no version edits were needed.
- Prior release: v0.33.0 tag `6eaf8ca8d0ed7d20f0d97683736be343166add30`; publication status was not checked as part of this local preparation.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.33.1.md](../release-notes-0.33.1.md) (5 PRs in the compare range; authors @Check4068, @ev78394, and @iskhakovzak).
- Highlights: idle team workers can Stop after a verified recovery from a failed task (#5043); worker auto-checkpoint reads exact paths from `git status -z`, including tracked files, quoted non-ASCII names, and `AGENTS.md` as the only changed file (#5080); the Ultragoal Stop hook no longer repeats the same prompt after a null `get_goal` read with no checkpoint (#5078); the Stop hook recognizes combined-modifier completion claims such as "The goal is now complete." (#5079, #5081); the v0.33.0 release was synced back into `dev` and the base version bumped to 0.33.1 (#5077).

## Local gates

- `npm ci`: completed (`node_modules` untracked and not committed).
- `npm run build`: passed.
- `npm run build:runtime`: passed (`omx-runtime` 0.33.1 built; build output untracked and not committed).
- `node dist/scripts/check-version-sync.js --tag v0.33.1`: passed (`package=0.33.1 workspace=0.33.1 tag=v0.33.1`).
- `npm run lint`: passed (1008 files checked; one Biome configuration deprecation notice about the `recommended` field, no lint errors).
- `npm run check:no-unused`: passed.
- `npm run verify:generated`: passed (plugin mirror, capabilities lock, prompt guidance fragments, catalog docs).
- `npm run verify:prompt-guidance`: passed.
- `npm run verify:native-agents`: passed (18 installable native agents and 32 setup prompt assets verified).
- Related tests: passed.
  - `dist/scripts/notify-hook/__tests__/team-worker-posttooluse.test.js`: 12/12 passed.
  - `dist/scripts/__tests__/progressive-guidance-measure.test.js`: 16/16 passed.
  - Ultragoal suite (`dist/ultragoal/__tests__/artifacts.test.js`, `dist/ultragoal/__tests__/docs-contract.test.js`, `dist/ultragoal/__tests__/steering-fixtures.test.js`, `dist/cli/__tests__/ultragoal.test.js`): 172/172 passed across 6 suites.
  - `dist/scripts/__tests__/codex-native-hook.test.js` filtered to Stop, goal, team worker, and readback cases (`--test-name-pattern='Stop|goal|Goal|team worker|Team worker|readback|null read|historical failure|paused guard|paired|completion claim'`): 251/251 passed.
  - `dist/scripts/__tests__/codex-native-hook.test.js` targeted re-run of the new regression cases (#5065, stacked-modifier completion claims, and idle Stop after verified recovery): 7/7 passed.
- `git diff --check`: passed.
- `node dist/scripts/generate-release-body.js --template RELEASE_BODY.md --out <output> --current-tag v0.33.1 --previous-tag v0.33.0 --repo Yeachan-Heo/oh-my-codex`: passed using a temporary local tag removed immediately after the check (local output replaces the Contributors section with git shortlog names because the release tag is not published yet).
- Ancestry: `git merge-base --is-ancestor origin/main HEAD`, `git merge-base --is-ancestor origin/dev HEAD`, and `git merge-base --is-ancestor v0.33.0 HEAD`: passed.

## Known gaps

- CI run IDs for the dev commits and for this release PR are not available locally; record the release PR `CI Status` run ID after opening the PR.
- No publication, tag, push, or GitHub release was performed at doc time; all verification above is local.

## Remaining gates

- Open release PR `release/v0.33.1` -> `main` titled `release: v0.33.1` and wait for green `CI Status` on the release PR head and zero unresolved review threads.
- Merge the release PR to `main` with a merge commit (never squash/rebase), verify the merge commit on `main` and main CI push run success.
- Create signed tag `v0.33.1` on the merge commit and push it; verify the Release workflow succeeds and GitHub release `v0.33.1` is published (non-draft, non-prerelease, native assets attached).
- Dispatch CI on `main` with `release_tag=v0.33.1` and `release_sha=<merge commit>`, wait for success including Publish npm, and verify npm registry `latest=0.33.1`.
