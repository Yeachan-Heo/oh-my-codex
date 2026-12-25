# Release readiness: v0.28.14

## Compare range

- Previous tag: `v0.28.13` (`bea0965d69aec83c0ffc459c69fde56335d2c604`).
- Dev source: `7d28bdb7343bc9bcc4e8d157bf443069e88993e7` (7 commits/PRs: #4905, #4906, #4907, #4909, #4910, #4911, #4908).
- Candidate branch: `release/v0.28.14`, created from `origin/main` `bea0965d69aec83c0ffc459c69fde56335d2c604` and carrying `origin/dev` via a two-parent merge.
- Versioning: patch bump to `0.28.14` per owner directives 2026-12-16 (decide version from actual change content, not conventional-commit prefix). Included PRs: #4905, #4906, #4907, #4909, #4910, #4911, #4908. All fix progressive-guidance baseline metadata, notify watcher lock churn, native leaf guard wording, guidance documentation, Team worker draft detection, setup backup path handling, or leader Silver Rule wording without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.28.14.md](../release-notes-0.28.14.md) (7 PRs: #4905, #4906, #4907, #4909, #4910, #4911, #4908).
- Highlights: aligned the progressive-guidance baseline revision and date with its measurement (#4905; #4524); skipped the Ralph steer lock when progress is fresh (#4906; #4326); constrained native leaf guards on AGENTS.md duties (#4907; #4863); added the current instruction delivery matrix (#4909; #4863); ignored scrollback trigger history in worker draft checks (#4910; #4330); skipped dangling AGENTS.md backup symlinks (#4911; #4578); and defined clean Silver Rule context for `fork_turns` (#4908; #4863).

## Local gates

- `npm run build`: passed.
- `node dist/scripts/check-version-sync.js --tag v0.28.14`: passed.
- `RELEASE_BODY.md` heading is `# oh-my-codex v0.28.14`, matching the release tag expected by `generate-release-body` template validation.
- `git diff --check`: passed.
- Ancestry: `git merge-base --is-ancestor origin/main HEAD` and `git merge-base --is-ancestor origin/dev HEAD` passed.

## Remaining gates

- Open release PR `release/v0.28.14` -> `main` titled `release: v0.28.14` and wait for green `CI Status` on the release PR head.
- Merge the release PR to `main` with a merge commit (never squash/rebase) per owner directive, tag `v0.28.14`, and verify the tag-triggered Release workflow and npm publish readback.
