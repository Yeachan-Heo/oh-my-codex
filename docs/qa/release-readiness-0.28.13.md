# Release readiness: v0.28.13

## Compare range

- Previous tag: `v0.28.12` (`cecf7620b3f0100da088bdd3e5efa5f597937f0d`).
- Dev source: `6bc87035a5477bf5deba56726f74ceccf0a3dea2` (5 commits/PRs: #4899, #4898, #4900, #4902, #4901).
- Candidate branch: `release/v0.28.13`, created from `origin/main` `cecf7620b3f0100da088bdd3e5efa5f597937f0d` and carrying `origin/dev` via a two-parent merge.
- Versioning: patch bump to `0.28.13` per owner directives 2026-12-16 (decide version from actual change content, not conventional-commit prefix). Included PRs: #4899, #4898, #4900, #4902, #4901. All fix existing active-team pane probe caching, unused runtime-overlay contract removal, progressive-guidance measurement baseline drift after template compaction, padded policy-block baseline matching, or code simplifier composer send handling without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.28.13.md](../release-notes-0.28.13.md) (5 PRs: #4899, #4898, #4900, #4902, #4901).
- Highlights: reused the cached active-team pane probe across idle watcher cycles (#4899; #4326); removed the unused runtime-overlay contract and maintainer path (#4898; #4863); updated the progressive-guidance measurement baseline for current template compaction (#4900; #4524); matched managed baselines with six padded policy blocks (#4902; #4578); and guarded code simplifier composer sends before logging the trigger (#4901; #4330).

## Local gates

- `npm run build`: passed.
- `node dist/scripts/check-version-sync.js --tag v0.28.13`: passed.
- `RELEASE_BODY.md` heading is `# oh-my-codex v0.28.13`, matching the release tag expected by `generate-release-body` template validation.
- `git diff --check`: passed.
- Ancestry: `git merge-base --is-ancestor origin/main HEAD` and `git merge-base --is-ancestor origin/dev HEAD` passed.

## Remaining gates

- Open release PR `release/v0.28.13` -> `main` titled `release: v0.28.13` and wait for green `CI Status` on the release PR head.
- Merge the release PR to `main` with a merge commit (never squash/rebase) per owner directive, tag `v0.28.13`, and verify the tag-triggered Release workflow and npm publish readback.
