# Release readiness: v0.28.5

## Compare range

- Previous tag: `v0.28.4` (`94561357a392beafce08dfbd10b47a2529f4a963`).
- Dev source: `e61320e8e10eba74bd1ad8beaebda87d2396a5fb` (11 commits/PRs: #4837, #4839, #4840, #4841, #4842, #4843, #4844, #4845, #4846, #4847, #4848).
- Candidate branch: `release/v0.28.5`, created from `origin/main` `94561357a392beafce08dfbd10b47a2529f4a963` and carrying `origin/dev` via a two-parent merge.
- Versioning: patch bump to `0.28.5` per owner directives 2026-12-16 (decide version from actual change content, not conventional-commit prefix). Included PRs: #4837, #4839, #4840, #4841, #4842, #4843, #4844, #4845, #4846, #4847, #4848. All fix existing behavior or update skill documentation without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.28.5.md](../release-notes-0.28.5.md) (11 PRs: #4837, #4839, #4840, #4841, #4842, #4843, #4844, #4845, #4846, #4847, #4848).
- Highlights: preserved source-provided forms verbatim in the analyze skill (#4837); reused the active-team worker pane probe and pane snapshot in watcher/HUD checks (#4839, #4842, #4848); fixed progressive-guidance `SessionStart` measurement attribution (#4840, #4843, #4846); normalized lone CR before tmux composer insertion (#4844); ignored blank-padded policy blocks in the managed digest and baselines (#4841, #4845, #4847).

## Local gates

- `node dist/scripts/check-version-sync.js --tag v0.28.5`: passed.
- `RELEASE_BODY.md` heading is `# oh-my-codex v0.28.5`, matching the release tag expected by `generate-release-body` template validation.
- `git diff --check`: passed.
- Ancestry: `git merge-base --is-ancestor origin/main HEAD` and `git merge-base --is-ancestor origin/dev HEAD` passed.

## Remaining gates

- Open release PR `release/v0.28.5` -> `main` titled `release: v0.28.5` and wait for green `CI Status` on the release PR head.
- Merge the release PR to `main` with a merge commit (never squash/rebase) per owner directive, tag `v0.28.5`, and verify the tag-triggered Release workflow and npm publish readback.
