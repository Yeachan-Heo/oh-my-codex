# Release readiness: v0.31.1

## Compare range

- Previous tag: `v0.31.0` (`0f653dd8405a55e7f271efe37e4b26efbfe9855e` merge of release PR #4980; release commit `fcfcfe99f7c1a109ed5e190833a9b5b5ed40f9fa`).
- Main source: `0f653dd8405a55e7f271efe37e4b26efbfe9855e` (merged `v0.31.0` release PR #4980).
- Dev source: `e441f1dde2ea2a1311a2113ead7fb2109e78b0c2` (1 commit/PR: #4981 `e441f1dde`). Dev CI run `51917953872` for this commit is `completed`/`success` (`CI`, push event, updated `2026-12-26T08:25:48Z`).
- Candidate branch: `release/v0.31.1`, created from `origin/main` `0f653dd8405a55e7f271efe37e4b26efbfe9855e` and carrying `origin/dev` via a two-parent merge (`Merge origin/dev into release/v0.31.1 for v0.31.1`, merge commit `b19213a7e50c566294c2daf920f0856fb20b82a9`, parents `0f653dd8405a55e7f271efe37e4b26efbfe9855e` and `e441f1dde2ea2a1311a2113ead7fb2109e78b0c2`).
- Compare inventory (`git log v0.31.0..origin/dev`): 1 commit, PR #4981 only.
- Versioning: patch bump to `0.31.1` per owner directives 2026-12-16 (decide version from actual change content, not the conventional-commit prefix). Included PRs: #4981 only. #4981 is a watcher internal read-reuse fix that adds no new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.31.1.md](../release-notes-0.31.1.md) (1 PR: #4981).
- Highlights: the notify fallback watcher now passes the already parsed active `team-state.json` path and state from `runLeaderNudgeTick()` into `maybeNudgeTeamLeader()`, so an idle active-team cycle reads the active team state once instead of twice while collecting candidate teams; standalone callers keep the existing file read, and the `existsSync` guard still skips a removed team-state file (#4981; #4326).

## Local gates

- `npm run build`: passed.
- `node dist/scripts/check-version-sync.js --tag v0.31.1`: passed (`[version-sync] OK package=0.31.1 workspace=0.31.1 tag=v0.31.1`).
- `node --test dist/cli/__tests__/version-sync-contract.test.js`: passed (2/2).
- `npm run lint`: passed (`biome lint src`, 995 files checked; only the pre-existing Biome config deprecation notice).
- `git diff --check`: passed.
- `RELEASE_BODY.md` heading is `# oh-my-codex v0.31.1`; `generate-release-body` validation passed using an ephemeral local `v0.31.1` tag (deleted after generation) and produced the expected `v0.31.0...v0.31.1` compare line and `Thanks to Bellman for contributing to this release.` contributors line.
- Focused compiled test: `notify-fallback-watcher-team-state-steady` passed (1/1).
- Ancestry: `git merge-base --is-ancestor origin/main HEAD`, `git merge-base --is-ancestor origin/dev HEAD`, and `git merge-base --is-ancestor v0.31.0 HEAD` passed. `git merge-base --is-ancestor v0.31.0 origin/dev` does not pass in this repository state because `v0.31.0` was merged to `main` but not fast-forwarded into `dev`; `v0.31.0` is an ancestor of the release candidate through `origin/main`.

## Known gaps

- CI run IDs for the release PR are not available until the release PR is opened and CI starts; record the release PR `CI Status` run ID after opening the PR.
- Dev CI run `51917953872` for `e441f1dde2ea2a1311a2113ead7fb2109e78b0c2` is completed/success.

## Remaining gates

- Open release PR `release/v0.31.1` -> `main` titled `release: v0.31.1` and wait for green `CI Status` on the release PR head.
- Record the release PR CI run ID once available.
- Merge the release PR to `main` with a merge commit (never squash/rebase) per owner directive, tag `v0.31.1`, and verify the tag-triggered Release workflow and npm publish readback.
- After publish, fast-forward `dev` to the shipped `main` commit and bump dev metadata to the next development base version.
