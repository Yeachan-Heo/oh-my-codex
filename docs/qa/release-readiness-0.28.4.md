# Release readiness: v0.28.4

## Compare range

- Previous tag: `v0.28.3` (`10c840efb7e78bf52917704cf4f6994e106d84f3`).
- Dev source: `4082174d9f077a7ab7aa190e5c044a70f3a2f4cc` (4 commits/PRs: #4833, #4834, #4835, #4836).
- Candidate branch: `release/v0.28.4`, created from `origin/main` `10c840efb7e78bf52917704cf4f6994e106d84f3` and carrying `origin/dev` via a two-parent merge.
- Versioning: patch bump to `0.28.4` per owner directives 2026-12-16 (decide version from actual change content, not conventional-commit prefix). Included PRs: #4833, #4834, #4835, #4836. All fix existing behavior without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.28.4.md](../release-notes-0.28.4.md) (4 PRs: #4833, #4834, #4835, #4836).
- Highlights: preserved literal payloads in guarded and native tmux sends (#4833); reused the git activity cache for team progress evidence (#4834); preserved external policy projection placement on refresh (#4835); ignored blank-padded user policy at the end of the managed digest (#4836).

## Local gates

- `node dist/scripts/check-version-sync.js --tag v0.28.4`: passed.
- `RELEASE_BODY.md` heading is `# oh-my-codex v0.28.4`, matching the release tag expected by `generate-release-body` template validation.
- `git diff --check`: passed.
- Ancestry: `git merge-base --is-ancestor origin/main HEAD` and `git merge-base --is-ancestor origin/dev HEAD` passed.

## Remaining gates

- Open release PR `release/v0.28.4` -> `main` titled `release: v0.28.4` and wait for green `CI Status` on the release PR head.
- Merge the release PR to `main` with a merge commit (never squash/rebase) per owner directive, tag `v0.28.4`, and verify the tag-triggered Release workflow and npm publish readback.
