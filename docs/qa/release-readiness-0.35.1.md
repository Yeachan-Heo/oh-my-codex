# Release readiness: v0.35.1

## Scope and metadata

- Dev source: `ad27223bf1457f1ef6ffa86d4a2db854ac1ab8e6` (also `origin/dev`).
- Main source: `f464aae5e756da547d9e4389af0e0a080d321b6d` (the v0.35.0 release merge), already an ancestor of `dev` `ad27223bf1457f1ef6ffa86d4a2db854ac1ab8e6`.
- Candidate branch: `release/v0.35.1`, based on `dev` `ad27223bf1457f1ef6ffa86d4a2db854ac1ab8e6` without rebase or reset.
- Compare inventory (`git log v0.35.0..HEAD`): 4 commits (2 merge commits), 2 PRs (#5118, #5119). #5119 carries the dev sync with v0.35.0 and the base version bump to 0.35.1.
- Versioning: patch release from `0.35.0` to `0.35.1` because #5118 is a bug fix with no new command, configuration option, or user-facing capability. Included PRs: #5118, #5119.
- Version metadata: `package.json`, `package-lock.json` (root and `packages[""]`), `Cargo.toml`, `Cargo.lock` workspace members (`omx-api`, `omx-explore-harness`, `omx-mux`, `omx-runtime`, `omx-runtime-core`, `omx-sparkshell`), and `plugins/oh-my-codex/.codex-plugin/plugin.json` set to `0.35.1`.
- Prior release: v0.35.0 tag object `7a1a513373cd46626a378185f4388cc87b0a63ec` (commit `f464aae5e756da547d9e4389af0e0a080d321b6d`); publication status was not checked as part of this local preparation.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.35.1.md](../release-notes-0.35.1.md) (2 PRs in the compare range; report by @ev78394 for #5116).
- Highlights: dev-channel installs (`omx update --dev` and dev builds) link the generated AGENTS.md guidance schema to the installed commit's full 40-character SHA instead of `v<version>`, so the link opens before the next version is tagged; stable installs keep the `v<version>` link; `omx update` passes the channel and revision to its setup refresh, refreshes setup when a dev install switches to stable, and `omx doctor` keeps the 12-character revision in the dev version; the link falls back to `v<version>` when no full commit SHA can be verified (#5118, reported by @ev78394 for #5116); v0.35.0 synced back into `dev` with the base version bumped to 0.35.1 (#5119).

## Local gates

- `npm ci`: completed (`node_modules` untracked and not committed).
- `npm run build`: passed.
- `npm run build:runtime`: passed (`omx-runtime` 0.35.1 built; build output untracked and not committed).
- `node dist/scripts/check-version-sync.js --tag v0.35.1`: passed (`[version-sync] OK package=0.35.1 workspace=0.35.1 tag=v0.35.1`).
- `npm run lint`: passed (1013 files checked; one Biome configuration deprecation notice about the `recommended` field, no lint errors).
- `npm run check:no-unused`: passed.
- `npm run verify:generated`: passed (24 canonical skill directories and plugin metadata verified; capabilities lock ok; prompt guidance check ok; catalog check ok).
- `npm run verify:prompt-guidance`: passed (prompt guidance check ok).
- `npm run verify:native-agents`: passed (18 installable native agents and 32 setup prompt assets verified).
- Related tests: passed (360 passed, 0 skipped, 0 failed).
  - `dist/cli/__tests__/guidance-schema-reference.test.js`: 1 passed, 0 skipped, 0 failed.
  - `dist/utils/__tests__/version.test.js`: 16 passed, 0 skipped, 0 failed.
  - `dist/cli/__tests__/update.test.js`: 113 passed, 0 skipped, 0 failed.
  - `dist/cli/__tests__/doctor-artifact-ownership.test.js`: 5 passed, 0 skipped, 0 failed.
  - `dist/cli/__tests__/doctor-context-window-warning.test.js`: 4 passed, 0 skipped, 0 failed.
  - `dist/cli/__tests__/doctor-duplicate-omx-hooks.test.js`: 6 passed, 0 skipped, 0 failed.
  - `dist/cli/__tests__/doctor-explore-deprecated.test.js`: 3 passed, 0 skipped, 0 failed.
  - `dist/cli/__tests__/doctor-invalid-config.test.js`: 5 passed, 0 skipped, 0 failed.
  - `dist/cli/__tests__/doctor-missing-config.test.js`: 2 passed, 0 skipped, 0 failed.
  - `dist/cli/__tests__/doctor-native-agent-config.test.js`: 8 passed, 0 skipped, 0 failed.
  - `dist/cli/__tests__/doctor-process-identity-readiness.test.js`: 6 passed, 0 skipped, 0 failed.
  - `dist/cli/__tests__/doctor-spark-routing.test.js`: 9 passed, 0 skipped, 0 failed.
  - `dist/cli/__tests__/doctor-state-root-binding.test.js`: 18 passed, 0 skipped, 0 failed.
  - `dist/cli/__tests__/doctor-team.test.js`: 12 passed, 0 skipped, 0 failed.
  - `dist/cli/__tests__/doctor-warning-copy.test.js`: 107 passed, 0 skipped, 0 failed.
  - `dist/scripts/__tests__/progressive-guidance-measure.test.js`: 16 passed, 0 skipped, 0 failed.
  - `dist/ultragoal/__tests__/docs-contract.test.js`: 8 passed, 0 skipped, 0 failed.
  - `dist/cli/__tests__/install-docs-contract.test.js`: 4 passed, 0 skipped, 0 failed.
  - `dist/hooks/__tests__/explicit-terminal-stop-docs-contract.test.js`: 4 passed, 0 skipped, 0 failed.
  - `dist/hooks/__tests__/explicit-terminal-stop-model-docs-contract.test.js`: 5 passed, 0 skipped, 0 failed.
  - `dist/hooks/__tests__/team-runtime-gating-docs-contract.test.js`: 1 passed, 0 skipped, 0 failed.
  - `dist/hooks/__tests__/wiki-docs-contract.test.js`: 3 passed, 0 skipped, 0 failed.
  - `dist/scripts/__tests__/docs-site-contract.test.js`: 4 passed, 0 skipped, 0 failed.
- `git diff --check`: passed.
- `node dist/scripts/generate-release-body.js --template RELEASE_BODY.md --out <output> --current-tag v0.35.1 --previous-tag v0.35.0 --repo Yeachan-Heo/oh-my-codex`: passed using a temporary local tag removed immediately after the check.
- Ancestry: `git merge-base --is-ancestor origin/dev HEAD`, `git merge-base --is-ancestor origin/main HEAD`, `git merge-base --is-ancestor origin/main origin/dev`, and `git merge-base --is-ancestor v0.35.0 HEAD`: passed.

## Known gaps

- CI run IDs for the dev commits and for this release PR are not available locally; record the release PR `CI Status` run ID after opening the PR.
- No publication, tag, push, or GitHub release was performed at doc time; all verification above is local.
- No `v0.35.1` tag exists at doc time; the temporary local tag used for the release-body check was deleted after the check.

## Remaining gates

- Open release PR `release/v0.35.1` -> `main` titled `release: v0.35.1` and wait for green `CI Status` on the release PR head and zero unresolved review threads.
- Merge the release PR to `main` with a merge commit (never squash/rebase), verify the merge commit on `main` and main CI push run success.
- Create signed tag `v0.35.1` on the merge commit and push it; verify the Release workflow succeeds and GitHub release `v0.35.1` is published (non-draft, non-prerelease, native assets attached).
- Dispatch CI on `main` with `release_tag=v0.35.1` and `release_sha=<merge commit>`, wait for success including Publish npm, and verify npm registry `latest=0.35.1`.
