# Release readiness: v0.28.2

## Compare range

- Previous tag: `v0.28.1` (`7d3aa4f8228820d53e21825eb56cec58e91007cf`).
- Dev source: `ab06512c6d17989c63776dc62f6b1582907af469` (5 commits/PRs: #4821, #4822, #4824, #4825, #4826).
- Candidate branch: `release/v0.28.2`, created from `origin/main` `7d3aa4f8228820d53e21825eb56cec58e91007cf` and carrying `origin/dev` via a two-parent merge.
- Versioning: patch bump to `0.28.2` per owner directives 2026-12-16 (decide version from actual change content, not conventional-commit prefix). Included PRs: #4821, #4822, #4824, #4825, #4826. All fix existing behavior or rebase measurement documentation without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.28.2.md](../release-notes-0.28.2.md) (5 PRs: #4821, #4822, #4824, #4825, #4826).
- Highlights: rebased progressive-guidance static baseline (#4821); preserved trailing tmux separators for team set-buffer (#4822); hourly delivery-store compaction throttle in the notify fallback watcher (#4824); managed-digest policy-block blank-line preservation (#4825); worker instruction-override inspect warning (#4826).

## Local gates

- `node dist/scripts/check-version-sync.js --tag v0.28.2`: passed (package/workspace/tag all `0.28.2`).
- Release-body template validation with a temporary local `v0.28.2` tag passed during generation.
- `git diff --check`: passed.
- Ancestry: `git merge-base --is-ancestor origin/main HEAD` and `git merge-base --is-ancestor origin/dev HEAD` passed.

## Remaining gates

- Open release PR `release/v0.28.2` -> `main` titled `release: v0.28.2` and wait for green `CI Status` on the release PR head.
- Merge the release PR to `main` with a merge commit (never squash/rebase) per owner directive, tag `v0.28.2`, and verify the tag-triggered Release workflow and npm publish readback.
