# Release readiness: v0.29.1

## Compare range

- Previous tag: `v0.29.0` (`bb183fb2c5e21cd7d79416c6de0693ac7282f6b3`).
- Dev source: `2aaab503ab3ce9fc98262cd39d2a62d4cc40bd6d` (5 commits/PRs: #4925, #4926, #4927, #4928, #4929).
- Candidate branch: `release/v0.29.1`, created from `origin/main` `bb183fb2c5e21cd7d79416c6de0693ac7282f6b3` and carrying `origin/dev` via a two-parent merge.
- Versioning: patch bump to `0.29.1` per owner directives (decide version from actual change content, not conventional-commit prefix). Included PRs: #4925, #4926, #4927, #4928, #4929. All five are fixes or compatible behavior improvements with no new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability, so the patch bump is appropriate.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.29.1.md](../release-notes-0.29.1.md) (5 PRs: #4925, #4926, #4927, #4928, #4929).
- Highlights: aligned the progressive-guidance baseline revision and measured sources (#4925; #4524); withheld shared context from Team workers (#4926; #4863); cached already-nudged stalled HUD turns in the notify fallback watcher (#4927; #4326); sent one Enter after queue-first Tab (#4928; #4330); and preserved local model-table edits when merging legacy AGENTS.md (#4929; #4578).

## Local gates

- `npm run build`: passed.
- `node dist/scripts/check-version-sync.js --tag v0.29.1`: passed.
- `RELEASE_BODY.md` heading is `# oh-my-codex v0.29.1`, matching the release tag expected by `generate-release-body` template validation.
- `git diff --check`: passed.
- Ancestry: `git merge-base --is-ancestor origin/main HEAD` and `git merge-base --is-ancestor origin/dev HEAD` passed.

## Remaining gates

- Open release PR `release/v0.29.1` -> `main` titled `release: v0.29.1` and wait for green `CI Status` on the release PR head.
- Merge the release PR to `main` with a merge commit (never squash/rebase) per owner directive, tag `v0.29.1`, and verify the tag-triggered Release workflow and npm publish readback.
