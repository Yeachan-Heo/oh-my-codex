# Release readiness: v0.31.2

## Compare range

- Previous tag: `v0.31.1` (`02c34f833716b657d3ec159a9eaf1553692a0046` merge of release PR #4982; release commit `c4e76e46b7b78993599010899bffa7789b2eb09f`).
- Main source: `02c34f833716b657d3ec159a9eaf1553692a0046` (merged `v0.31.1` release PR #4982).
- Dev source: `367900e18fce153067d3c37c2c895ef6640b8afb` (4 commits/PRs: #4983 `d9c1de3b4`, #4984 `8d0772f82`, #4985 `b31aff02b`, #4986 `367900e18`). Dev CI run `51970467404` for this commit is `completed`/`success` (`CI`, push event, updated `2026-12-26T16:19:21Z`).
- Candidate branch: `release/v0.31.2`, created from `origin/main` `02c34f833716b657d3ec159a9eaf1553692a0046` and carrying `origin/dev` via a two-parent merge (`Merge origin/dev into release/v0.31.2 for v0.31.2`, merge commit `10cf22f2db15a73170a74b4b9cea4512fd671b57`, parents `02c34f833716b657d3ec159a9eaf1553692a0046` and `367900e18fce153067d3c37c2c895ef6640b8afb`).
- Compare inventory (`git log v0.31.1..origin/dev`): 4 commits, PRs #4983, #4984, #4985, #4986.
- Versioning: patch bump to `0.31.2` per owner directives 2026-12-16 (decide version from actual change content, not the conventional-commit prefix). Included PRs: #4983, #4984, #4985, #4986. All four are fixes: internal watcher read reuse and shutdown-race detection plus a Windows `npm.cmd` spawn fix. None adds a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.31.2.md](../release-notes-0.31.2.md) (4 PRs: #4983, #4984, #4985, #4986; #4984 credited to @luxiaoyu070).
- Highlights: the notify fallback watcher resolves `hud-state.json` once per idle active-team cycle (#4983), reads `manifest.v2.json` once per idle cycle by reusing the active team config already loaded during watcher resolution (#4985), and reduces `phase.json` reads from about seven to about six per idle cycle by reusing the watcher's phase document in the candidate team-state scan while keeping fresh reads for terminal/shutdown guards and preserving `terminal_epoch` for canonical-fallback teams (#4986; #4326); Windows build and compiled-CI scripts route `npm.cmd` through `cmd.exe` instead of spawning it directly (#4984; @luxiaoyu070).

## Local gates

- `npm ci`: completed (dependencies installed; `node_modules` untracked and not committed).
- `npm run build`: passed.
- `node dist/scripts/check-version-sync.js --tag v0.31.2`: passed (`[version-sync] OK package=0.31.2 workspace=0.31.2 tag=v0.31.2`).
- `node --test dist/cli/__tests__/version-sync-contract.test.js`: passed (2/2).
- `npm run lint`: passed (`biome lint src`, 998 files checked; only the pre-existing Biome config deprecation notice).
- `git diff --check`: passed.
- `RELEASE_BODY.md` heading is `# oh-my-codex v0.31.2`; `generate-release-body` validation passed using an ephemeral local `v0.31.2` tag (deleted after generation) and produced the expected `v0.31.1...v0.31.2` compare line.
- Focused compiled tests passed (7 files, 128/128 tests, 9 suites): `notify-fallback-watcher-hud-state-steady`, `notify-fallback-watcher-team-manifest-steady`, `notify-fallback-watcher-team-phase-steady`, `notify-fallback-watcher`, `notify-hook-team-leader-nudge`, `active-team`, and `package-bin-contract`.
- Ancestry: `git merge-base --is-ancestor origin/main HEAD`, `git merge-base --is-ancestor origin/dev HEAD`, and `git merge-base --is-ancestor v0.31.1 HEAD` passed. `git merge-base --is-ancestor v0.31.1 origin/dev` does not pass in this repository state because `v0.31.1` was merged to `main` but not fast-forwarded into `dev`; `v0.31.1` is an ancestor of the release candidate through `origin/main`.

## Known gaps

- CI run IDs for the release PR are not available until the release PR is opened and CI starts; record the release PR `CI Status` run ID after opening the PR.
- Dev CI run `51970467404` for `367900e18fce153067d3c37c2c895ef6640b8afb` is completed/success.

## Remaining gates

- Open release PR `release/v0.31.2` -> `main` titled `release: v0.31.2` and wait for green `CI Status` on the release PR head.
- Record the release PR CI run ID once available.
- Merge the release PR to `main` with a merge commit (never squash/rebase) per owner directive, tag `v0.31.2`, and verify the tag-triggered Release workflow and npm publish readback.
- After publish, fast-forward `dev` to the shipped `main` commit and bump dev metadata to the next development base version.
