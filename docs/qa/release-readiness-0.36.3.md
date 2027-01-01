# Release readiness: v0.36.3

## Scope and metadata

- Dev source: `4510be20f325ae22012fa414fb38e42edaca92c0` (also `origin/dev`).
- Main source: `66d772f8b04f57a8950b5f20f98c888604ad188b` (the v0.36.2 tag commit, tag object `8e7bd1631656f1ac28bf50bb28114e126c180bb8`), already an ancestor of `dev` `4510be20f325ae22012fa414fb38e42edaca92c0`.
- Candidate branch: `release/v0.36.3`, based on `dev` `4510be20f325ae22012fa414fb38e42edaca92c0` without rebase or reset.
- Compare inventory (`git log v0.36.2..HEAD`): 5 commits (1 merge commit), 3 PRs (#5138, #5094, #5139). #5138 carries the dev sync with v0.36.2 and the base version bump to 0.36.3.
- Versioning: patch release from `0.36.2` to `0.36.3` because #5094 is a behavioral bug fix to nested Ultragoal review-chain completion and completion validation, and #5139 updates the final-story completion handoff without adding a command, option, config source, or file section and without changing checkpoint validation, options, or defaults. Included PRs: #5138, #5094, #5139.
- Version metadata: `package.json`, `package-lock.json` (root and `packages[""]`), `Cargo.toml`, `Cargo.lock` workspace members (`omx-api`, `omx-explore-harness`, `omx-mux`, `omx-runtime`, `omx-runtime-core`, `omx-sparkshell`), and `plugins/oh-my-codex/.codex-plugin/plugin.json` are set to `0.36.3`.
- Prior release: v0.36.2 tag object `8e7bd1631656f1ac28bf50bb28114e126c180bb8` (commit `66d772f8b04f57a8950b5f20f98c888604ad188b`); publication status was not checked as part of this local preparation.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.36.3.md](../release-notes-0.36.3.md) (3 PRs in the compare range; #5094 by @kasparsj; #5139 final-story handoff separation; #5138 maintenance dev sync and version bump).
- Highlights: nested final-review failures can be completed from the active leaf resolver, resolving every review-blocked parent through its immediate child and recording one aggregate completion receipt (#5094). Review-chain links are validated, only the active leaf resolver may finish the chain, review resolution always validates the full gate even without `--strict`, stranded review work is reported as blocked, and post-completion aggregate receipts are immutable except for identical idempotent replays (#5094). Final-story handoffs now present ordinary completion as the default with targeted verification only and strict completion as requiring `--strict` and the full gate; a story that resolves a blocked review shows strict completion only (#5139). #5138 syncs `dev` with v0.36.2 and bumps the base version to 0.36.3.

## Local gates

- `npm ci`: completed (`node_modules` and `dist` ignored and not committed).
- `npm run build`: passed.
- `npm run lint`: passed (1017 files checked; one Biome configuration deprecation notice about the `recommended` field, no lint errors).
- `npm run check:no-unused`: passed.
- `npm run verify:generated`: passed (24 canonical skill directories and plugin metadata verified; capabilities lock ok; prompt guidance check ok; catalog check ok).
- `node dist/scripts/check-version-sync.js --tag v0.36.3`: passed (`[version-sync] OK package=0.36.3 workspace=0.36.3 tag=v0.36.3`).
- `git diff --check`: passed.
- `node --test dist/ultragoal/__tests__/artifacts.test.js dist/ultragoal/__tests__/docs-contract.test.js dist/cli/__tests__/ultragoal.test.js`: passed (186 passed, 0 skipped, 0 failed across 3 files).
  - `dist/ultragoal/__tests__/artifacts.test.js`: 107 passed, 0 skipped, 0 failed.
  - `dist/ultragoal/__tests__/docs-contract.test.js`: 8 passed, 0 skipped, 0 failed.
  - `dist/cli/__tests__/ultragoal.test.js`: 71 passed, 0 skipped, 0 failed.
- Ancestry: `git merge-base --is-ancestor origin/main origin/dev`, `git merge-base --is-ancestor origin/main HEAD`, and `git merge-base --is-ancestor v0.36.2 HEAD`: passed.

## Manual compatibility check: aggregate plan without a completion receipt

A temporary local aggregate plan was created with one goal, started, and completed with an ordinary final checkpoint; its `aggregateCompletion` receipt was then removed from `.omx/ultragoal/goals.json` so all goals were `complete` without a receipt. Observed results:

- `omx ultragoal status` exit status 0, output:
  - `ultragoal: 1/1 complete, 0 pending, 0 in progress, 0 failed, 0 review-blocked, 0 needs-user-decision`
  - `- G001-final [complete] Final`
- `omx ultragoal status --json` exit status 0, summary: `total: 1`, `complete: 1`, `aggregateComplete: false`, `artifactComplete: false`.
- `omx ultragoal complete-goals` exit status 0, output: `ultragoal: blocked. No runnable goal remains and completion is unverified. Inspect goals.json and ledger.jsonl for unresolved review or steering blockers and missing completion evidence.`
- `omx ultragoal complete-goals --retry-failed` exit status 0, same blocked output.
- `omx ultragoal complete-goals --json` exit status 0, output fields: `done: false`, `blocked: true`, `handoff: "ultragoal: blocked. No runnable goal remains and completion is unverified. Inspect goals.json and ledger.jsonl for unresolved review or steering blockers and missing completion evidence."`, `blockedGoals: []`, `summary.aggregateComplete: false`, `summary.artifactComplete: false`.

## Known gaps

- CI run IDs for the dev commits and for the release PR are not available locally; record the release PR `CI Status` run ID after opening the PR.
- No push, tag, publication, or GitHub release was performed at doc time; all verification above is local.
- GitHub CI, the release assets, and npm are checked later.

## Remaining gates

- Open release PR `release/v0.36.3` -> `main` titled `release: v0.36.3` and wait for green `CI Status` on the release PR head and zero unresolved review threads.
- Merge the release PR to `main` with a merge commit (never squash/rebase), verify the merge commit on `main` and main CI push run success.
- Create signed tag `v0.36.3` on the merge commit and push it; verify the Release workflow succeeds and GitHub release `v0.36.3` is published (non-draft, non-prerelease, native assets attached).
- Dispatch CI on `main` with `release_tag=v0.36.3` and `release_sha=<merge commit>`, wait for success including Publish npm, and verify npm registry `latest=0.36.3`.
