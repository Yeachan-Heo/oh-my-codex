# Release readiness: v0.31.6

## Compare range

- Previous tag: `v0.31.5` (`06e7fdba7b56fd9c4865ebaf0fdb0ecf3422f3fc` merge of release PR #5005; release commit `9057fcfd4aa12928c65796b1fe99e6870434970b`).
- Main source: `06e7fdba7b56fd9c4865ebaf0fdb0ecf3422f3fc` (merged `v0.31.5` release PR #5005).
- Dev source: `ec7d414bebaa246c0910ce268a108b695fb1df15` (7 merged PRs: #4996, #4999, #5007, #5009, #5010, #5011, #5012). Dev CI run `52102725762` for this commit is `completed`/`success`.
- Candidate branch: `release/v0.31.6`, created from `origin/dev` `ec7d414bebaa246c0910ce268a108b695fb1df15`. `origin/main` `06e7fdba7b56fd9c4865ebaf0fdb0ecf3422f3fc` is already an ancestor of `origin/dev` via PR #5012 merge `a8f3d9820c9527ec93104c3412a8c2b62906e3d8` (merged into `dev` as `79aff2f281b7a92f63921e32a396370abb51284b`), so no additional main merge commit is required.
- Compare inventory (`git log v0.31.5..origin/dev`): 22 commits, 7 PRs (#4996, #4999, #5007, #5009, #5010, #5011, #5012).
- Versioning: patch bump to `0.31.6` per owner directives 2026-12-16 (decide version from actual change content, not the conventional-commit prefix). Included PRs #4996, #4999, #5007, #5009, #5010, #5011, #5012: Ultragoal state-root diagnostics and Stop-hook writable-scope recovery, Ralplan reviewer replacement handoff rejection, and Autopilot cancellation/restart consistency fixes, plus documentation (#4999), a `.gitignore` clarification (#5009), and the dev sync/version bump (#5012). None adds a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.31.6.md](../release-notes-0.31.6.md) (7 PRs: #4996, #4999, #5007, #5009, #5010, #5011, #5012 by @Yeachan-Heo, @iqdoctor, and @ev78394).
- Highlights: Autopilot cancellation serializes with progress updates and restart recovery preserves run IDs and handoffs (#5011); Ralplan rejects unexplained native reviewer replacement handoffs while preserving legitimate continuations (#5007); OMX-managed local interactive Codex launches/resume pass `--no-daemon`, writable-state-scope diagnostics name state root/source/pointer status, and the Ultragoal Stop hook emits a bounded `ultragoal_writable_scope_unresolved` block with current-turn transcript evidence (#4996, #5010).

## Local gates

- `npm ci`: completed (172 packages; `node_modules` untracked and not committed).
- `npm run build`: passed.
- `npm run build:runtime`: passed (built `target/debug/omx` for native-runtime-dependent tests).
- `node dist/scripts/check-version-sync.js --tag v0.31.6`: passed (`[version-sync] OK package=0.31.6 workspace=0.31.6 tag=v0.31.6`).
- `node --test dist/cli/__tests__/version-sync-contract.test.js`: passed (2/2).
- `node --test dist/scripts/__tests__/notify-fallback-watcher-auto-nudge-hud-race.test.js`: passed (2/2).
- `node --test dist/scripts/__tests__/progressive-guidance-measure.test.js`: passed (16/16).
- `node --test dist/scripts/__tests__/issue-5001-native-ralplan-replacement-handoff.test.js`: passed (16/16, including 4 new cancellation/failure closeout regression tests); reverting the `src/state/operations.ts` fix locally made the 4 new tests fail (12/16 passed), and the final build was restored and re-run.
- `node --test dist/cli/__tests__/autopilot-run-state.test.js dist/cli/__tests__/launch-fallback.test.js dist/state/__tests__/operations.test.js dist/subagents/__tests__/tracker.test.js`: passed (260/260).
- `node --test dist/scripts/__tests__/codex-native-hook.test.js`: passed (729/729).
- `npm run lint`: passed (`biome lint src`, 1003 files checked; only the pre-existing Biome config deprecation notice).
- `npm run check:no-unused`: passed.
- `npm run verify:generated`: passed (plugin bundle, capabilities lock, prompt guidance, catalog).
- `git diff --check`: passed.
- `RELEASE_BODY.md` heading is `# oh-my-codex v0.31.6`; `generate-release-body.js --template RELEASE_BODY.md --out ...` validation passed with `GITHUB_REF_NAME=v0.31.6` using a temporary local tag removed immediately after the check (local run replaces contributors/compare only because the release tag is not published yet).
- Ancestry: `git merge-base --is-ancestor origin/main HEAD`, `git merge-base --is-ancestor origin/dev HEAD`, and `git merge-base --is-ancestor v0.31.5 HEAD` passed.

## Known gaps

- CI run IDs for the release PR are not available until the release PR is opened and CI starts; record the release PR `CI Status` run ID after opening the PR.
- Dev CI run `52102725762` for `ec7d414bebaa246c0910ce268a108b695fb1df15` is completed/success.
- Release PR #5013 carried one Codex review finding (P2 in `src/state/operations.ts` closeout handling); the release branch adds a follow-up commit exempting cancellation and failure closeout from the Ralplan handoff predicate with regression coverage.

## Remaining gates

- Open release PR `release/v0.31.6` -> `main` titled `release: v0.31.6` and wait for green `CI Status` on the release PR head, Codex review receipt completed with no findings at the exact head, and zero unresolved review threads.
- Merge the release PR to `main` with a merge commit (never squash/rebase), verify the merge commit on `main` and main CI push run success.
- Create signed tag `v0.31.6` on the merge commit and push it; verify the Release workflow succeeds and GitHub release `v0.31.6` is published (report asset count).
- Dispatch CI on `main` with `release_tag=v0.31.6` and `release_sha=<merge commit>`, wait for success including Publish npm, and verify npm registry `latest=0.31.6` and `oh-my-codex@0.31.6` `gitHead=<merge commit>`.
