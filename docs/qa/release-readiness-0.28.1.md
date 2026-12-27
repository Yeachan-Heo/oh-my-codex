# Release readiness: v0.28.1

## Compare range

- Previous tag: `v0.28.0` (`1a6d69a0ab1e527897568bc8c8a67b5f2efe03b0`).
- Dev source: `8ad67e6aa778abd01467aa0e0cc5d73feac3c5c1` (1 commit/PR: #4819).
- Candidate branch: `release/v0.28.1`, created from `origin/main` `1a6d69a0ab1e527897568bc8c8a67b5f2efe03b0` and carrying `origin/dev` via a two-parent merge.
- Versioning: patch bump to `0.28.1` per owner directives 2026-12-16 (decide version from actual change content, not conventional-commit prefix). Included PRs: #4819. #4819 fixes existing HUD session duration rounding display without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.28.1.md](../release-notes-0.28.1.md) (1 PR: #4819).
- Highlights: HUD session duration rounds elapsed time to whole minutes once before splitting hours/minutes, so 59m 40s renders `session:1h0m` and 2h 59m 40s renders `session:3h0m` (#4819).

## Local gates

- `node dist/scripts/check-version-sync.js --tag v0.28.1`: passed (package/workspace/tag all `0.28.1`).
- Release-body template validation with a temporary local `v0.28.1` tag passed during generation.
- `git diff --check`: passed.
- Ancestry: `git merge-base --is-ancestor origin/main HEAD` and `git merge-base --is-ancestor origin/dev HEAD` passed.

## Remaining gates

- Open release PR `release/v0.28.1` -> `main` titled `release: v0.28.1` and wait for green `CI Status` on the release PR head.
- Merge the release PR to `main` with a merge commit (never squash/rebase) per owner directive, tag `v0.28.1`, and verify the tag-triggered Release workflow and npm publish readback.
