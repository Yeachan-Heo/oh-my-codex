# Release readiness: v0.28.11

## Compare range

- Previous tag: `v0.28.10` (`86be250fcac38e4872b72adb8d76fef02c2b7952`).
- Dev source: `2d9d92973371a9bb27d90d2bc1e6e79ef6f5d0b9` (6 commits/PRs: #4883, #4885, #4886, #4887, #4888, #4889).
- Candidate branch: `release/v0.28.11`, created from `origin/main` `86be250fcac38e4872b72adb8d76fef02c2b7952` and carrying `origin/dev` via a two-parent merge.
- Versioning: patch bump to `0.28.11` per owner directives 2026-12-16 (decide version from actual change content, not conventional-commit prefix). Included PRs: #4883, #4885, #4886, #4887, #4888, #4889. All fix existing progressive-guidance measurement baseline sync, legacy guidance baseline matching, AGENTS guidance statements, authority-health watcher polling, documentation for opt-in shared MCP registry setup, or dispatch retry behavior without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.28.11.md](../release-notes-0.28.11.md) (6 PRs: #4883, #4885, #4886, #4887, #4888, #4889).
- Highlights: kept progressive-guidance measurement baseline docs and tests in sync (#4883; #4524); matched legacy guidance baselines with padded adjacent policy blocks (#4885; #4578); consolidated AGENTS delegation and verification statements (#4886; #4863); honored the adaptive poll interval for authority health (#4887; #4326); documented opt-in shared registry stdio setup with Claude-Mem (#4888); and kept queue-first Tab on dispatch retries (#4889; #4330).

## Local gates

- `npm run build`: passed.
- `node dist/scripts/check-version-sync.js --tag v0.28.11`: passed.
- `RELEASE_BODY.md` heading is `# oh-my-codex v0.28.11`, matching the release tag expected by `generate-release-body` template validation.
- `git diff --check`: passed.
- Ancestry: `git merge-base --is-ancestor origin/main HEAD` and `git merge-base --is-ancestor origin/dev HEAD` passed.

## Remaining gates

- Open release PR `release/v0.28.11` -> `main` titled `release: v0.28.11` and wait for green `CI Status` on the release PR head.
- Merge the release PR to `main` with a merge commit (never squash/rebase) per owner directive, tag `v0.28.11`, and verify the tag-triggered Release workflow and npm publish readback.
