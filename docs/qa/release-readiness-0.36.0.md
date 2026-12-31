# Release readiness: v0.36.0

## Scope and metadata

- Dev source: `52b927cb06ca47faba0192a6999bf022d7145c3a` (also `origin/dev`).
- Main source: `340344b0346643962d4a9de771f2bdd64d0f76e9` (the v0.35.1 release merge), already an ancestor of `dev` `52b927cb06ca47faba0192a6999bf022d7145c3a`.
- Candidate branch: `release/v0.36.0`, based on `dev` `52b927cb06ca47faba0192a6999bf022d7145c3a` without rebase or reset.
- Compare inventory (`git log v0.35.1..HEAD`): 6 commits (2 merge commits), 4 PRs (#5121, #5123, #5124, #5125). #5121 carries the dev sync with v0.35.1 and the base version bump to 0.35.2.
- Versioning: minor release from `0.35.1` to `0.36.0` because #5125 adds a user-facing CLI option (`--goal-tools-confirmed` on `omx ultragoal complete-goals`), which is a new user-facing capability even though the PR is titled `fix(...)`. #5125 also adds the goal-tool check; #5123 changes the leader guidance retry count; #5124 is a test-only TypeScript fix; #5121 is the dev sync with the base version bump to 0.35.2. Included PRs: #5121, #5123, #5124, #5125.
- Version metadata: `package.json`, `package-lock.json` (root and `packages[""]`), `Cargo.toml`, `Cargo.lock` workspace members (`omx-api`, `omx-explore-harness`, `omx-mux`, `omx-runtime`, `omx-runtime-core`, `omx-sparkshell`), and `plugins/oh-my-codex/.codex-plugin/plugin.json` set to `0.36.0`.
- Prior release: v0.35.1 tag object `884f87725de5d454c3b77bee3b3870f8165a16c3` (commit `340344b0346643962d4a9de771f2bdd64d0f76e9`); publication status was not checked as part of this local preparation.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.36.0.md](../release-notes-0.36.0.md) (4 PRs in the compare range; report by @zhusha483611-glitch for #5122; #5123 and #5124 by @iqdoctor).
- Highlights: `omx ultragoal complete-goals` stops before starting or resuming a story when the effective Codex config sets `[features].goals = false`, leaving `goals.json` and `ledger.jsonl` unchanged and never resetting a story already `in_progress`; trusted project config overrides user config, and missing or unreadable config does not block. The new `--goal-tools-confirmed` option skips the check for sessions where goals were enabled at launch. Codex 0.176.0 and newer defers goal tools by default (`features.defer_goal_tools`); that case is handled by the Ultragoal skill instruction to confirm the tools through `tool_search`, not by a CLI error (#5125, reported by @zhusha483611-glitch for #5122). Leader guidance allows up to two retries of a saved agent marked Unavailable after a restart or HTTP 4XX error before creating a replacement (#5123 by @iqdoctor). A test-only TypeScript fix handles an optional worker checkpoint reason (#5124 by @iqdoctor). v0.35.1 synced back into `dev` with the base version bumped to 0.35.2 (#5121).

## Local gates

- `npm ci`: completed (`node_modules` untracked and not committed).
- `npm run build`: passed.
- `npm run build:runtime`: passed (`omx-runtime` 0.36.0 built; build output untracked and not committed).
- `node dist/scripts/check-version-sync.js --tag v0.36.0`: passed (`[version-sync] OK package=0.36.0 workspace=0.36.0 tag=v0.36.0`).
- `npm run lint`: passed (1015 files checked; one Biome configuration deprecation notice about the `recommended` field, no lint errors).
- `npm run check:no-unused`: passed.
- `npm run verify:generated`: passed (24 canonical skill directories and plugin metadata verified; capabilities lock ok; prompt guidance check ok; catalog check ok).
- `npm run verify:prompt-guidance`: passed (prompt guidance check ok).
- `npm run verify:native-agents`: passed (18 installable native agents and 32 setup prompt assets verified).
- Related tests: passed (349 passed, 0 skipped, 0 failed).
  - `dist/cli/__tests__/ultragoal.test.js`: 69 passed, 0 skipped, 0 failed.
  - `dist/goal-workflows/__tests__/codex-goal-capability.test.js`: 5 passed, 0 skipped, 0 failed.
  - `dist/goal-workflows/__tests__/codex-goal-snapshot.test.js`: 20 passed, 0 skipped, 0 failed.
  - `dist/goal-workflows/__tests__/artifacts.test.js`: 5 passed, 0 skipped, 0 failed.
  - `dist/ultragoal/__tests__/artifacts.test.js`: 99 passed, 0 skipped, 0 failed.
  - `dist/ultragoal/__tests__/docs-contract.test.js`: 8 passed, 0 skipped, 0 failed.
  - `dist/leader/__tests__/contract.test.js`: 22 passed, 0 skipped, 0 failed.
  - `dist/cli/__tests__/ralph-goal-mode-contract.test.js`: 2 passed, 0 skipped, 0 failed.
  - `dist/subagents/__tests__/tracker.test.js`: 89 passed, 0 skipped, 0 failed.
  - `dist/scripts/notify-hook/__tests__/team-worker-posttooluse.test.js`: 12 passed, 0 skipped, 0 failed.
  - `dist/cli/__tests__/nested-help-routing.test.js`: 16 passed, 0 skipped, 0 failed.
  - `dist/cli/__tests__/package-bin-contract.test.js`: 2 passed, 0 skipped, 0 failed.
- `git diff --check`: passed.
- `node dist/scripts/generate-release-body.js --template RELEASE_BODY.md --out <output> --current-tag v0.36.0 --previous-tag v0.35.1 --repo Yeachan-Heo/oh-my-codex`: passed using a temporary local tag removed immediately after the check.
- Ancestry: `git merge-base --is-ancestor origin/dev HEAD`, `git merge-base --is-ancestor origin/main HEAD`, `git merge-base --is-ancestor origin/main origin/dev`, and `git merge-base --is-ancestor v0.35.1 HEAD`: passed.
- Built CLI smoke check in a disposable git workspace with a disposable home and Codex home: `omx --version` printed `oh-my-codex v0.36.0` (Node.js v22.18.0, linux x64); `omx ultragoal create-goals --brief "- First milestone"` exited 0; `omx ultragoal complete-goals` with `[features] goals = false` exited 1 and left `goals.json` and `ledger.jsonl` byte-identical; `omx ultragoal complete-goals --goal-tools-confirmed` exited 0 and started story `G001-first-milestone`.

## Known gaps

- CI run IDs for the dev commits and for this release PR are not available locally; record the release PR `CI Status` run ID after opening the PR.
- No publication, tag, push, or GitHub release was performed at doc time; all verification above is local.
- No `v0.36.0` tag exists at doc time; the temporary local tag used for the release-body check was deleted after the check.

## Remaining gates

- Open release PR `release/v0.36.0` -> `main` titled `release: v0.36.0` and wait for green `CI Status` on the release PR head and zero unresolved review threads.
- Merge the release PR to `main` with a merge commit (never squash/rebase), verify the merge commit on `main` and main CI push run success.
- Create signed tag `v0.36.0` on the merge commit and push it; verify the Release workflow succeeds and GitHub release `v0.36.0` is published (non-draft, non-prerelease, native assets attached).
- Dispatch CI on `main` with `release_tag=v0.36.0` and `release_sha=<merge commit>`, wait for success including Publish npm, and verify npm registry `latest=0.36.0`.
