# Release readiness: v0.34.2

## Scope and metadata

- Dev source: `8ee79475f1f3dbfa2cd279d78169dd8dc8b0a3e2` (also `origin/dev`).
- Main source: `a4e04d9563243314161c13d01a0a56b75b0bf3ca` (the v0.34.1 release merge), already an ancestor of `dev` `8ee79475f1f3dbfa2cd279d78169dd8dc8b0a3e2`.
- Candidate branch: `release/v0.34.2`, based on `dev` `8ee79475f1f3dbfa2cd279d78169dd8dc8b0a3e2` without rebase or reset.
- Compare inventory (`git log v0.34.1..HEAD`): 4 commits (1 merge commit), 2 PRs (#5093, #5095). #5093 carries the dev sync with v0.34.1 and the base version bump to 0.34.2.
- Versioning: patch release from `0.34.1` to `0.34.2`. The only user-facing change is a behaviour fix that propagates immediate update failures to the CLI exit status (#5095); #5093 is the dev sync and base version bump. It adds no new user-facing command, configuration source, CLI surface, file/section, data source, or workflow capability. Included PRs: #5093, #5095.
- Version metadata verified before edits: `package.json`, `package-lock.json` (root and `packages[""]`), `Cargo.toml`, `Cargo.lock` workspace members (`omx-api`, `omx-explore-harness`, `omx-mux`, `omx-runtime`, `omx-runtime-core`, `omx-sparkshell`), and `plugins/oh-my-codex/.codex-plugin/plugin.json` were already at `0.34.2`; no version edits were needed.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.34.2.md](../release-notes-0.34.2.md) (2 PRs in the compare range; reporter and fix author @ev78394 credited for #5095).
- Highlights: an explicit `omx update` that fails during install or setup refresh now exits with status 1 instead of 0, so scripts and CI that call `omx update` can detect a failed update from the exit status (#5095). Successful updates, an already-current setup, and launch-time or deferred update behavior are unchanged. The v0.34.1 release was synced back into `dev` and the base version bumped to 0.34.2 (#5093).

## Local gates

- `npm ci`: completed (`node_modules` untracked and not committed).
- `npm run build`: passed.
- `npm run build:runtime`: passed (`omx-runtime` 0.34.2 built; build output untracked and not committed).
- `node dist/scripts/check-version-sync.js --tag v0.34.2`: passed (`package=0.34.2 workspace=0.34.2 tag=v0.34.2`).
- `npm run lint`: passed (1009 files checked; one Biome configuration deprecation notice about the `recommended` field, no lint errors).
- `npm run check:no-unused`: passed.
- `npm run verify:generated`: passed (24 canonical skill directories and plugin metadata verified; capabilities lock ok; prompt guidance check ok; catalog check ok).
- `npm run verify:prompt-guidance`: passed (prompt guidance check ok).
- `npm run verify:native-agents`: passed (18 installable native agents and 32 setup prompt assets verified).
- Related tests: passed (148 passed, 0 skipped, 0 failed).
  - `dist/cli/__tests__/update.test.js`: 108 passed, 0 skipped, 0 failed.
  - Docs-contract tests: 24 passed, 0 skipped, 0 failed.
    - `dist/ultragoal/__tests__/docs-contract.test.js`: 7 passed, 0 skipped, 0 failed.
    - `dist/hooks/__tests__/explicit-terminal-stop-model-docs-contract.test.js`, `dist/hooks/__tests__/explicit-terminal-stop-docs-contract.test.js`, `dist/hooks/__tests__/team-runtime-gating-docs-contract.test.js`, `dist/hooks/__tests__/wiki-docs-contract.test.js`, `dist/cli/__tests__/install-docs-contract.test.js`: 17 passed, 0 skipped, 0 failed combined.
  - `dist/scripts/__tests__/progressive-guidance-measure.test.js`: 16 passed, 0 skipped, 0 failed.
- `git diff --check`: passed.
- `node dist/scripts/generate-release-body.js --template RELEASE_BODY.md --out <output> --current-tag v0.34.2 --previous-tag v0.34.1 --repo Yeachan-Heo/oh-my-codex`: passed using a temporary local tag removed immediately after the check (local output replaces the Contributors section with git shortlog names because the release tag is not published yet).
- Ancestry: `git merge-base --is-ancestor origin/dev HEAD`, `git merge-base --is-ancestor origin/main HEAD`, `git merge-base --is-ancestor origin/main origin/dev`, and `git merge-base --is-ancestor v0.34.1 HEAD`: passed.

## Known gaps

- CI run IDs for the dev commits and for this release PR are not available locally; record the release PR `CI Status` run ID after opening the PR.
- No publication, tag, push, or GitHub release was performed at doc time; all verification above is local.

## Remaining gates

- Open release PR `release/v0.34.2` -> `main` titled `release: v0.34.2` and wait for green `CI Status` on the release PR head and zero unresolved review threads.
- Merge the release PR to `main` with a merge commit (never squash/rebase), verify the merge commit on `main` and main CI push run success.
- Create signed tag `v0.34.2` on the merge commit and push it; verify the Release workflow succeeds and GitHub release `v0.34.2` is published (non-draft, non-prerelease, native assets attached).
- Dispatch CI on `main` with `release_tag=v0.34.2` and `release_sha=<merge commit>`, wait for success including Publish npm, and verify npm registry `latest=0.34.2`.
