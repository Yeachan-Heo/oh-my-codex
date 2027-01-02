# Release readiness: v0.37.0

## Scope and metadata

- Dev source: `e93ae08ee4caab766808181c132b888dab885469` (also `origin/dev`).
- Main source: `b16c4a884e3353f70fe20fbe042c65f26a15873a` (the v0.36.3 release merge, tag object `788d895fe5c66512599c7228d41b4f9f74b5f888`), already an ancestor of `dev` `e93ae08ee4caab766808181c132b888dab885469`.
- Candidate branch: `release/v0.37.0`, based on `dev` `e93ae08ee4caab766808181c132b888dab885469` without rebase or reset.
- Compare inventory (`git log v0.36.3..HEAD`): 5 commits (1 merge commit), 3 PRs (#5141, #5142, #5144). #5141 carries the dev sync with v0.36.3 and the base version bump to 0.36.4.
- Versioning: minor release from `0.36.3` to `0.37.0` because #5144 adds a user-facing CLI option (`--codex` on `omx update`) that also updates Codex CLI, which is a new user-facing capability. #5142 is a documentation page for LongMemory's own MCP server with no OMX code or dependency change, and #5141 is the dev sync with v0.36.3 and the base version bump to 0.36.4. Included PRs: #5141, #5142, #5144.
- Version metadata: `package.json`, `package-lock.json` (root and `packages[""]`), `Cargo.toml`, `Cargo.lock` workspace members (`omx-api`, `omx-explore-harness`, `omx-mux`, `omx-runtime`, `omx-runtime-core`, `omx-sparkshell`), and `plugins/oh-my-codex/.codex-plugin/plugin.json` are set to `0.37.0`.
- Prior release: v0.36.3 tag object `788d895fe5c66512599c7228d41b4f9f74b5f888` (commit `b16c4a884e3353f70fe20fbe042c65f26a15873a`); publication status was not checked as part of this local preparation.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.37.0.md](../release-notes-0.37.0.md) (3 PRs in the compare range; #5142 by @Nightmaregodss; #5144 prompted by issue #5143 requested by @iqdoctor; #5141 maintenance dev sync and version bump).
- Highlights: `omx update --codex` runs `codex update` for stable updates and `npm install -g @openai/codex@alpha` for `--dev --codex`, while updates without `--codex` do not touch Codex (#5144). Flags work in any order, and unknown flags and `--dev --stable` are rejected before anything is updated. The Codex step does not run when the OMX update fails, and it runs when OMX is already up to date or runs from a source checkout where the OMX self-update is skipped. The Codex command's output is shown live; if the command is missing, exits non-zero, or is terminated by a signal, OMX prints the command to run manually and exits with status 1 while keeping a completed OMX update (#5144). `docs/longmemory-integration.md` documents connecting LongMemory's own MCP server to Codex with no OMX code or dependency (#5142). v0.36.3 synced back into `dev` with the base version bumped to 0.36.4 (#5141).

## Local gates

- `npm ci`: completed (`node_modules` and `dist` ignored and not committed).
- `npm run build`: passed.
- `npm run lint`: passed (1017 files checked; one Biome configuration deprecation notice about the `recommended` field, no lint errors).
- `npx tsc --noEmit`: passed (no output).
- `npm run check:no-unused`: passed.
- `npm run verify:generated`: passed (24 canonical skill directories and plugin metadata verified; capabilities lock ok; prompt guidance check ok; catalog check ok).
- `node dist/scripts/check-version-sync.js --tag v0.37.0`: passed (`[version-sync] OK package=0.37.0 workspace=0.37.0 tag=v0.37.0`).
- `cargo metadata --locked --format-version 1`: exited 0 (confirmed `Cargo.lock` matches; no `cargo build` was run).
- `git diff --check`: passed.
- `node --test dist/cli/__tests__/update.test.js dist/cli/__tests__/index.test.js`: passed (532 passed, 0 skipped, 0 failed across 2 files).
  - `dist/cli/__tests__/update.test.js`: 129 passed, 0 skipped, 0 failed.
  - `dist/cli/__tests__/index.test.js`: 403 passed, 0 skipped, 0 failed.
- Ancestry: `git merge-base --is-ancestor origin/main origin/dev`, `git merge-base --is-ancestor origin/main HEAD`, and `git merge-base --is-ancestor v0.36.3 HEAD`: passed.

## Known gaps

- CI run IDs for the dev commits and for the release PR are not available locally; record the release PR `CI Status` run ID after opening the PR.
- No push, tag, publication, or GitHub release was performed at doc time; all verification above is local.
- GitHub CI, the release assets and npm are checked later.

## Remaining gates

- Open release PR `release/v0.37.0` -> `main` titled `release: v0.37.0` and wait for green `CI Status` on the release PR head and zero unresolved review threads.
- Merge the release PR to `main` with a merge commit (never squash/rebase), verify the merge commit on `main` and main CI push run success.
- Create signed tag `v0.37.0` on the merge commit and push it; verify the Release workflow succeeds and GitHub release `v0.37.0` is published (non-draft, non-prerelease, native assets attached).
- Dispatch CI on `main` with `release_tag=v0.37.0` and `release_sha=<merge commit>`, wait for success including Publish npm, and verify npm registry `latest=0.37.0`.
