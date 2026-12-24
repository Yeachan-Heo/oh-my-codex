# Release readiness: v0.28.7

## Compare range

- Previous tag: `v0.28.6` (`6d0285b1c4ddda6e7d4ab9d5d6c9f8e1c91f35a2`).
- Dev source: `f203cd1bf5faee0ca7d6c49e597925b0fc2ae009` (4 commits/PRs: #4853, #4854, #4855, #4856).
- Candidate branch: `release/v0.28.7`, created from `origin/main` `6d0285b1c4ddda6e7d4ab9d5d6c9f8e1c91f35a2` and carrying `origin/dev` via a two-parent merge.
- Versioning: patch bump to `0.28.7` per owner directives 2026-12-16 (decide version from actual change content, not conventional-commit prefix). Included PRs: #4853, #4854, #4855, #4856. All fix existing tmux literal handling, managed policy matching, team dispatch preflight, or measurement harness accuracy without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.28.7.md](../release-notes-0.28.7.md) (4 PRs: #4853, #4854, #4855, #4856).
- Highlights: kept CR/LF out of direct tmux literal send argv (#4853; #4330); matched managed baselines containing multiple padded policy blocks (#4854; #4523); skipped the idle team dispatch lock preflight (#4855; #4326); checked static render invariants in the measurement harness (#4856; #4524).

## Local gates

- `npm run build`: passed.
- `node dist/scripts/check-version-sync.js --tag v0.28.7`: passed.
- `RELEASE_BODY.md` heading is `# oh-my-codex v0.28.7`, matching the release tag expected by `generate-release-body` template validation.
- `git diff --check`: passed.
- Ancestry: `git merge-base --is-ancestor origin/main HEAD` and `git merge-base --is-ancestor origin/dev HEAD` passed.

## Remaining gates

- Open release PR `release/v0.28.7` -> `main` titled `release: v0.28.7` and wait for green `CI Status` on the release PR head.
- Merge the release PR to `main` with a merge commit (never squash/rebase) per owner directive, tag `v0.28.7`, and verify the tag-triggered Release workflow and npm publish readback.
