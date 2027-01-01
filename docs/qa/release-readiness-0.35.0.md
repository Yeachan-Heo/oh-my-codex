# Release readiness: v0.35.0

## Scope and metadata

- Dev source: `7a4da9a178ca809c8ee7b64a95be0d346b1e585f` (also `origin/dev`).
- Main source: `11eb52f2c81c330a1c51b82fdc245c843531cd8f` (the v0.34.2 release merge), already an ancestor of `dev` `7a4da9a178ca809c8ee7b64a95be0d346b1e585f`.
- Candidate branch: `release/v0.35.0`, based on `dev` `7a4da9a178ca809c8ee7b64a95be0d346b1e585f` without rebase or reset.
- Compare inventory (`git log v0.34.2..HEAD`): 12 commits (2 merge commits), 10 PRs (#5098, #5099, #5106, #5107, #5109, #5110, #5111, #5112, #5113, #5114). #5098 carries the dev sync with v0.34.2 and the base version bump to 0.34.3.
- Versioning: minor release from `0.34.2` to `0.35.0` because #5112 adds a user-facing CLI option (`--model` on `omx ask throng`), and #5113 changes the `--via-mise` download host, Throng version, supported platforms, and mise requirement. Included PRs: #5098, #5099, #5106, #5107, #5109, #5110, #5111, #5112, #5113, #5114.
- Version metadata: `package.json`, `package-lock.json` (root and `packages[""]`), `Cargo.toml`, `Cargo.lock` workspace members (`omx-api`, `omx-explore-harness`, `omx-mux`, `omx-runtime`, `omx-runtime-core`, `omx-sparkshell`), and `plugins/oh-my-codex/.codex-plugin/plugin.json` set to `0.35.0`.
- Prior release: v0.34.2 tag object `18aaf6f22805f7ad8d616cd5aed3eb2eb6c90163` (commit `11eb52f2c81c330a1c51b82fdc245c843531cd8f`); publication status was not checked as part of this local preparation.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.35.0.md](../release-notes-0.35.0.md) (10 PRs in the compare range; reports by @ev78394 for #5097 and #5100-#5105; #5114 by @iqdoctor).
- Highlights: `omx ask throng --model <selector>` selects the model and reasoning effort for one call (Throng 0.6+; artifact records the requested selector) (#5112); `omx ask throng --via-mise` downloads Throng 0.6.8 from GitLab (`gitlab:mattbusel/throng@0.6.8`) for Linux x64/arm64 and Windows x64 only, needs mise 2025.7.7 or newer, and stops with a message on other platforms including macOS (#5113); Autopilot reports skipped UltraQA separately from an executed pass and accepts optional `qa_required`/`qa_waiver` state as advisory-only behavior (#5110); tmux warnings for Team and HUD appear only when a command actually runs `omx team` or `omx hud` (#5099); generated AGENTS.md links the guidance schema for the installed version (#5111); Autopilot, Ask, and Ultragoal skills/docs updated (#5106, #5107, #5109); runtime dependency guard for `@iarna/toml` (#5114); v0.34.2 synced back into `dev` (#5098).

## Local gates

- `npm ci`: completed (`node_modules` untracked and not committed).
- `npm run build`: passed.
- `npm run build:runtime`: passed (`omx-runtime` 0.35.0 built; build output untracked and not committed).
- `node dist/scripts/check-version-sync.js --tag v0.35.0`: passed (`package=0.35.0 workspace=0.35.0 tag=v0.35.0`).
- `npm run lint`: passed (1013 files checked; one Biome configuration deprecation notice about the `recommended` field, no lint errors).
- `npm run check:no-unused`: passed.
- `npm run verify:generated`: passed (24 canonical skill directories and plugin metadata verified; capabilities lock ok; prompt guidance check ok; catalog check ok).
- `npm run verify:prompt-guidance`: passed (prompt guidance check ok).
- `npm run verify:native-agents`: passed (18 installable native agents and 32 setup prompt assets verified).
- Related tests: passed (125 passed, 0 skipped, 0 failed).
  - `dist/cli/__tests__/ask.test.js`: 39 passed, 0 skipped, 0 failed.
  - `dist/cli/__tests__/nested-help-routing.test.js`: 16 passed, 0 skipped, 0 failed.
  - `dist/hooks/__tests__/ask-skill-contract.test.js`: 3 passed, 0 skipped, 0 failed.
  - `dist/cli/__tests__/autopilot.test.js`: 6 passed, 0 skipped, 0 failed.
  - `dist/hooks/__tests__/autopilot-skill-contract.test.js`: 7 passed, 0 skipped, 0 failed.
  - `dist/autopilot/__tests__/completion-gate-advisory.test.js`: 6 passed, 0 skipped, 0 failed.
  - `dist/hooks/__tests__/issue-5097-team-quoted-text.test.js`: 21 passed, 0 skipped, 0 failed.
  - `dist/cli/__tests__/guidance-schema-reference.test.js`: 1 passed, 0 skipped, 0 failed.
  - `dist/cli/__tests__/package-bin-contract.test.js`: 2 passed, 0 skipped, 0 failed (after the initial attempt hit npm `ENOSPC` because the default system temporary filesystem was full; rerun passed with a temporary directory on a filesystem with free space).
  - `dist/ultragoal/__tests__/docs-contract.test.js`: 8 passed, 0 skipped, 0 failed.
  - `dist/scripts/__tests__/progressive-guidance-measure.test.js`: 16 passed, 0 skipped, 0 failed.
- Disposable workspace and HOME check from the build:
  - `omx --version`: exit 0; printed `oh-my-codex v0.35.0`, `Node.js v22.18.0`, and `Platform: linux x64`.
  - `omx ask --help`: exit 0; usage includes the `--model` selector line for Throng 0.6+ and the `--via-mise` Throng 0.6.8 from GitLab line.
  - `omx ask throng --model codex/example@high --prompt hi` with a fake `throng` on `PATH` that prints its arguments: exit 0; created `.omx/artifacts/throng-hi-<timestamp>.md`; the artifact recorded `Requested model: codex/example@high` and raw output `--mode plan --model codex/example@high -p -`.
- `git diff --check`: passed.
- `node dist/scripts/generate-release-body.js --template RELEASE_BODY.md --out <output> --current-tag v0.35.0 --previous-tag v0.34.2 --repo Yeachan-Heo/oh-my-codex`: passed using a temporary local tag removed immediately after the check (local output replaces the Contributors section with git shortlog names because the release tag is not published yet).
- Ancestry: `git merge-base --is-ancestor origin/dev HEAD`, `git merge-base --is-ancestor origin/main HEAD`, `git merge-base --is-ancestor origin/main origin/dev`, and `git merge-base --is-ancestor v0.34.2 HEAD`: passed.

## Known gaps

- CI run IDs for the dev commits and for this release PR are not available locally; record the release PR `CI Status` run ID after opening the PR.
- No publication, tag, push, or GitHub release was performed at doc time; all verification above is local.
- The default system temporary filesystem was full during the first test attempt (`package-bin-contract` npm pack hit `ENOSPC`); rerunning the related tests with a temporary directory on a filesystem with free space passed all 125 tests.

## Remaining gates

- Open release PR `release/v0.35.0` -> `main` titled `release: v0.35.0` and wait for green `CI Status` on the release PR head and zero unresolved review threads.
- Merge the release PR to `main` with a merge commit (never squash/rebase), verify the merge commit on `main` and main CI push run success.
- Create signed tag `v0.35.0` on the merge commit and push it; verify the Release workflow succeeds and GitHub release `v0.35.0` is published (non-draft, non-prerelease, native assets attached).
- Dispatch CI on `main` with `release_tag=v0.35.0` and `release_sha=<merge commit>`, wait for success including Publish npm, and verify npm registry `latest=0.35.0`.
