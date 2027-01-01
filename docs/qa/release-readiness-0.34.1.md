# Release readiness: v0.34.1

## Compare range

- Previous tag: `v0.34.0` (`8d51717afc9bc71976d7b6fce23b5d524b204fbb`).
- Dev source: `c67f3e748760efb35d8cadbffd2f316a1d4e2cbf` (also `origin/dev`).
- Main source: `8d51717afc9bc71976d7b6fce23b5d524b204fbb` (the v0.34.0 release merge), already an ancestor of `dev` `c67f3e748760efb35d8cadbffd2f316a1d4e2cbf`. The `origin/main` ref was later at `32725655cede47aaf606a232be3872a9b5816bd7` (`docs(readme): recommend gajae-way alongside OMX (#5083)`), which is a main-only docs commit and not part of this release diff.
- Candidate branch: `release/v0.34.1`, based on `dev` `c67f3e748760efb35d8cadbffd2f316a1d4e2cbf` without rebase or reset.
- Compare inventory (`git log v0.34.0..HEAD`): 4 commits (1 merge commit), 2 PRs (#5090, #5091). #5090 carries the dev sync with v0.34.0 and the base version bump to 0.34.1.
- Versioning: patch release from `0.34.0` to `0.34.1`. The only user-facing change is a behaviour fix to implicit writable state scope (#5089, #5091); #5090 is the dev sync and base version bump. It adds no new user-facing command, configuration source, CLI surface, file/section, data source, or workflow capability. Included PRs: #5090, #5091.
- Version metadata verified before edits: `package.json`, `package-lock.json` (root and `packages[""]`), `Cargo.toml`, `Cargo.lock` workspace members (`omx-api`, `omx-explore-harness`, `omx-mux`, `omx-runtime`, `omx-runtime-core`, `omx-sparkshell`), and `plugins/oh-my-codex/.codex-plugin/plugin.json` were already at `0.34.1`; no version edits were needed.
- Prior release: v0.34.0 tag commit `8d51717afc9bc71976d7b6fce23b5d524b204fbb`; publication status was not checked as part of this local preparation.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.34.1.md](../release-notes-0.34.1.md) (2 PRs in the compare range; reporter @hetingyi credited for #5089).
- Highlights: chats that share one workspace no longer write implicit state into another live chat's session state (#5089, #5091). When `OMX_SESSION_ID` is unset, the implicit writable scope checks `CODEX_SESSION_ID` then `SESSION_ID`; a differing id uses the calling chat's own state when a valid `session-owner.json` exists, keeps the live session scope when no owner record exists, and fails closed with a `sessionBindingMismatch` error naming the environment selector when an owner record is present but unverifiable. The v0.34.0 release was synced back into `dev` and the base version bumped to 0.34.1 (#5090). v0.34.0 added `omx state locks inspect` and the macOS `State lock namespace` doctor check (#5086), and fixed `omx resume --codex-home` SessionStart hook readiness (#5087).

## Local gates

- `npm ci`: completed (`node_modules` untracked and not committed).
- `npm run build`: passed.
- `npm run build:runtime`: passed (`omx-runtime` 0.34.1 built; build output untracked and not committed).
- `node dist/scripts/check-version-sync.js --tag v0.34.1`: passed (`package=0.34.1 workspace=0.34.1 tag=v0.34.1`).
- `npm run lint`: passed (1009 files checked; one Biome configuration deprecation notice about the `recommended` field, no lint errors).
- `npm run check:no-unused`: passed.
- `npm run verify:generated`: passed (plugin mirror, capabilities lock, prompt guidance fragments, catalog docs).
- `npm run verify:prompt-guidance`: passed.
- `npm run verify:native-agents`: passed (18 installable native agents and 32 setup prompt assets verified).
- Related tests: passed (400 passed, 0 skipped, 0 failed).
  - `dist/mcp/__tests__/state-paths.test.js`: 74 passed, 0 skipped, 0 failed.
  - `dist/state/__tests__/operations.test.js`: 79 passed, 0 skipped, 0 failed.
  - `dist/modes/__tests__/base-session-scope.test.js`: 1 passed, 0 skipped, 0 failed.
  - `dist/hooks/__tests__/session.test.js`: 176 passed, 0 skipped, 0 failed.
  - `dist/hooks/__tests__/session-context.test.js`: 25 passed, 0 skipped, 0 failed.
  - `dist/hooks/__tests__/notify-hook-session-scope.test.js`: 22 passed, 0 skipped, 0 failed.
  - `dist/scripts/__tests__/progressive-guidance-measure.test.js`: 16 passed, 0 skipped, 0 failed.
  - `dist/ultragoal/__tests__/docs-contract.test.js`: 7 passed, 0 skipped, 0 failed.
  - #5091 regression check: locally reverting `src/mcp/state-paths.ts` to `v0.34.0` made `dist/mcp/__tests__/state-paths.test.js` fail 2 of 74 tests; restoring the fix passed 74/74.
- `git diff --check`: passed.
- `node dist/scripts/generate-release-body.js --template RELEASE_BODY.md --out <output> --current-tag v0.34.1 --previous-tag v0.34.0 --repo Yeachan-Heo/oh-my-codex`: passed using a temporary local tag removed immediately after the check (local output replaces the Contributors section with git shortlog names because the release tag is not published yet).
- Ancestry: `git merge-base --is-ancestor origin/dev HEAD`, `git merge-base --is-ancestor v0.34.0 HEAD`, and `git merge-base --is-ancestor 8d51717afc9bc71976d7b6fce23b5d524b204fbb HEAD`: passed. Current `origin/main` `32725655cede47aaf606a232be3872a9b5816bd7` is not an ancestor of HEAD because it carries main-only README docs (#5083), which is outside the dev release diff.

## Known gaps

- CI run IDs for the dev commits and for this release PR are not available locally; record the release PR `CI Status` run ID after opening the PR.
- No publication, tag, push, or GitHub release was performed at doc time; all verification above is local.

## Remaining gates

- Open release PR `release/v0.34.1` -> `main` titled `release: v0.34.1` and wait for green `CI Status` on the release PR head and zero unresolved review threads.
- Merge the release PR to `main` with a merge commit (never squash/rebase), verify the merge commit on `main` and main CI push run success.
- Create signed tag `v0.34.1` on the merge commit and push it; verify the Release workflow succeeds and GitHub release `v0.34.1` is published (non-draft, non-prerelease, native assets attached).
- Dispatch CI on `main` with `release_tag=v0.34.1` and `release_sha=<merge commit>`, wait for success including Publish npm, and verify npm registry `latest=0.34.1`.
