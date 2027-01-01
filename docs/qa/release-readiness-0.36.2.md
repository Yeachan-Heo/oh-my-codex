# Release readiness: v0.36.2

## Scope and metadata

- Dev source: `e15756eb5c50cab7a017f4ca92190b5f6ce8a598` (also `origin/dev`).
- Main source: `7c5cdfe14e11009d9b1befea19e8b58b4237d9b5` (the v0.36.1 release commit, tag `v0.36.1`), already an ancestor of `dev` `e15756eb5c50cab7a017f4ca92190b5f6ce8a598`.
- Candidate branch: `release/v0.36.2`, based on `dev` `e15756eb5c50cab7a017f4ca92190b5f6ce8a598` without rebase or reset.
- Compare inventory (`git log v0.36.1..HEAD`): 5 commits (1 merge commit), 3 PRs (#5133, #5135, #5115). #5133 carries the dev sync with v0.36.1 and the base version bump to 0.36.2.
- Versioning: patch release from `0.36.1` to `0.36.2` because #5115 is a behavioral bug fix to native subagent ownership proof and hook dispatch, with no new command, option, config source, or file section; #5135 is test-only. Included PRs: #5133, #5135, #5115.
- Version metadata: `package.json`, `package-lock.json` (root and `packages[""]`), `Cargo.toml`, `Cargo.lock` workspace members (`omx-api`, `omx-explore-harness`, `omx-mux`, `omx-runtime`, `omx-runtime-core`, `omx-sparkshell`), and `plugins/oh-my-codex/.codex-plugin/plugin.json` set to `0.36.2`.
- Prior release: v0.36.1 tag object `14e7bf2e7279b88071d4ed5967e12afc8ac499ab` (commit `7c5cdfe14e11009d9b1befea19e8b58b4237d9b5`); publication status was not checked as part of this local preparation.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.36.2.md](../release-notes-0.36.2.md) (3 PRs in the compare range; #5115 by @Yeachan-Heo, fixes issue #5002 credited to @iqdoctor; #5135 test-only).
- Highlights: a thread is recorded as the native subagent Leader only when its root transcript metadata proves it is the selected session's root thread, bound to that session; a session pointer or parent reference alone no longer marks a thread as Leader (#5115, fixes #5002, supersedes #5006). Subagent children with already-verified ownership keep it for completion and reviewer tracking (#5115). When ownership cannot be proven, leader-scoped effects and turn-complete hook dispatch are withheld instead of guessed, and the turn log records `ownership: "unknown"` (#5115). #5135 simulates the platform only in the advisor process in the ask tests, and #5133 syncs `dev` with v0.36.1 and bumps the base version to 0.36.2.

## Local gates

- `npm ci`: completed (`node_modules` untracked and not committed).
- `npm run build`: passed.
- `npm run build:runtime`: passed (`omx-runtime` 0.36.2 built; build output untracked and not committed).
- `node dist/scripts/check-version-sync.js --tag v0.36.2`: passed (`[version-sync] OK package=0.36.2 workspace=0.36.2 tag=v0.36.2`).
- `npm run lint`: passed (1017 files checked; one Biome configuration deprecation notice about the `recommended` field, no lint errors).
- `npm run check:no-unused`: passed.
- `npm run verify:generated`: passed (24 canonical skill directories and plugin metadata verified; capabilities lock ok; prompt guidance check ok; catalog check ok).
- `npm run verify:prompt-guidance`: passed (prompt guidance check ok).
- `npm run verify:native-agents`: passed (18 installable native agents and 32 setup prompt assets verified).
- `npm run verify:capabilities-lock`: passed (capabilities lock ok).
- `npm run verify:plugin-bundle`: passed (24 canonical skill directories and plugin metadata verified).
- `node dist/scripts/generate-catalog-docs.js --check`: passed (catalog check ok).
- `git diff --check`: passed.
- `node dist/scripts/generate-release-body.js --template RELEASE_BODY.md --out <output> --current-tag v0.36.2 --previous-tag v0.36.1 --repo Yeachan-Heo/oh-my-codex`: passed using a temporary local tag removed immediately after the check.
- Ancestry: `git merge-base --is-ancestor origin/dev HEAD`, `git merge-base --is-ancestor origin/main HEAD`, `git merge-base --is-ancestor origin/main origin/dev`, `git merge-base --is-ancestor v0.36.1 HEAD`, and `git merge-base --is-ancestor v0.36.1 origin/dev`: passed.
- Related tests: passed (1524 passed, 0 skipped, 0 failed across 41 compiled test files).
  - `dist/cli/__tests__/ask.test.js`: 40 passed, 0 skipped, 0 failed.
  - `dist/cli/__tests__/ralplan-advisory.test.js`: 10 passed, 0 skipped, 0 failed.
  - `dist/hooks/__tests__/notify-hook-all-workers-idle.test.js`: 13 passed, 0 skipped, 0 failed.
  - `dist/hooks/__tests__/notify-hook-auto-nudge.test.js`: 68 passed, 0 skipped, 0 failed.
  - `dist/hooks/__tests__/notify-hook-code-simplifier.test.js`: 1 passed, 0 skipped, 0 failed.
  - `dist/hooks/__tests__/notify-hook-cross-worktree-heartbeat.test.js`: 5 passed, 0 skipped, 0 failed.
  - `dist/hooks/__tests__/notify-hook-leader-nudge-steady-state.test.js`: 1 passed, 0 skipped, 0 failed.
  - `dist/hooks/__tests__/notify-hook-managed-tmux.test.js`: 20 passed, 0 skipped, 0 failed.
  - `dist/hooks/__tests__/notify-hook-modules.test.js`: 64 passed, 0 skipped, 0 failed.
  - `dist/hooks/__tests__/notify-hook-native-dispatch-contract.test.js`: 1 passed, 0 skipped, 0 failed.
  - `dist/hooks/__tests__/notify-hook-non-omx-guard.test.js`: 7 passed, 0 skipped, 0 failed.
  - `dist/hooks/__tests__/notify-hook-ralph-resume.test.js`: 1 passed, 0 skipped, 0 failed.
  - `dist/hooks/__tests__/notify-hook-regression-205.test.js`: 9 passed, 0 skipped, 0 failed.
  - `dist/hooks/__tests__/notify-hook-session-idle-dedupe.test.js`: 4 passed, 0 skipped, 0 failed.
  - `dist/hooks/__tests__/notify-hook-session-scope.test.js`: 22 passed, 0 skipped, 0 failed.
  - `dist/hooks/__tests__/notify-hook-team-dispatch-runtime-preflight-cache.test.js`: 2 passed, 0 skipped, 0 failed.
  - `dist/hooks/__tests__/notify-hook-team-dispatch.test.js`: 63 passed, 0 skipped, 0 failed.
  - `dist/hooks/__tests__/notify-hook-team-leader-nudge.test.js`: 52 passed, 0 skipped, 0 failed.
  - `dist/hooks/__tests__/notify-hook-team-tmux-guard.test.js`: 29 passed, 0 skipped, 0 failed.
  - `dist/hooks/__tests__/notify-hook-team-worker-fail-closed.test.js`: 1 passed, 0 skipped, 0 failed.
  - `dist/hooks/__tests__/notify-hook-tmux-heal.test.js`: 16 passed, 0 skipped, 0 failed.
  - `dist/hooks/__tests__/notify-hook-tmux-scrollback.test.js`: 4 passed, 0 skipped, 0 failed.
  - `dist/hooks/__tests__/notify-hook-visual-verdict.test.js`: 13 passed, 0 skipped, 0 failed.
  - `dist/hooks/__tests__/notify-hook-worker-idle.test.js`: 17 passed, 0 skipped, 0 failed.
  - `dist/hooks/__tests__/prompt-guidance-catalog.test.js`: 16 passed, 0 skipped, 0 failed.
  - `dist/hooks/__tests__/prompt-guidance-contract.test.js`: 14 passed, 0 skipped, 0 failed.
  - `dist/hooks/__tests__/prompt-guidance-fragments.test.js`: 4 passed, 0 skipped, 0 failed.
  - `dist/hooks/__tests__/prompt-guidance-scenarios.test.js`: 3 passed, 0 skipped, 0 failed.
  - `dist/hooks/__tests__/prompt-guidance-wave-two.test.js`: 14 passed, 0 skipped, 0 failed.
  - `dist/hooks/__tests__/prompt-refactor-contract.test.js`: 16 passed, 0 skipped, 0 failed.
  - `dist/notifications/__tests__/session-status.test.js`: 8 passed, 0 skipped, 0 failed.
  - `dist/ralplan/__tests__/advisory.test.js`: 44 passed, 0 skipped, 0 failed.
  - `dist/ralplan/__tests__/runtime.test.js`: 31 passed, 0 skipped, 0 failed.
  - `dist/scripts/__tests__/codex-native-hook.test.js`: 740 passed, 0 skipped, 0 failed.
  - `dist/scripts/__tests__/issue-3293-callsite-parity.test.js`: 27 passed, 0 skipped, 0 failed.
  - `dist/scripts/__tests__/issue-3293-hook-owned-cancel.test.js`: 9 passed, 0 skipped, 0 failed.
  - `dist/scripts/__tests__/issue-3358-ultragoal-cancel-lifecycle.test.js`: 5 passed, 0 skipped, 0 failed.
  - `dist/scripts/__tests__/issue-5002-leader-proof.test.js`: 22 passed, 0 skipped, 0 failed.
  - `dist/subagents/__tests__/leader-bootstrap-3181.test.js`: 4 passed, 0 skipped, 0 failed.
  - `dist/subagents/__tests__/output-ref.test.js`: 12 passed, 0 skipped, 0 failed.
  - `dist/subagents/__tests__/tracker.test.js`: 92 passed, 0 skipped, 0 failed.

## Known gaps

- CI run IDs for the dev commits and for this release PR are not available locally; record the release PR `CI Status` run ID after opening the PR.
- No publication, tag, push, or GitHub release was performed at doc time; all verification above is local.
- No `v0.36.2` tag exists at doc time; the temporary local tag used for the release-body check was deleted after the check.

## Remaining gates

- Open release PR `release/v0.36.2` -> `main` titled `release: v0.36.2` and wait for green `CI Status` on the release PR head and zero unresolved review threads.
- Merge the release PR to `main` with a merge commit (never squash/rebase), verify the merge commit on `main` and main CI push run success.
- Create signed tag `v0.36.2` on the merge commit and push it; verify the Release workflow succeeds and GitHub release `v0.36.2` is published (non-draft, non-prerelease, native assets attached).
- Dispatch CI on `main` with `release_tag=v0.36.2` and `release_sha=<merge commit>`, wait for success including Publish npm, and verify npm registry `latest=0.36.2`.
