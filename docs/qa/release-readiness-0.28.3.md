# Release readiness: v0.28.3

## Compare range

- Previous tag: `v0.28.2` (`b0b8412223a6e0bbe07806d626148884837b849f`).
- Dev source: `2ed65593946143fccd8a2d111b36a584a7b3cc47` (4 commits/PRs: #4828, #4829, #4830, #4831).
- Candidate branch: `release/v0.28.3`, created from `origin/main` `b0b8412223a6e0bbe07806d626148884837b849f` and carrying `origin/dev` via a two-parent merge.
- Versioning: patch bump to `0.28.3` per owner directives 2026-12-16 (decide version from actual change content, not conventional-commit prefix). Included PRs: #4828, #4829, #4830, #4831. All fix existing behavior or expose existing inspection data in the text view without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.28.3.md](../release-notes-0.28.3.md) (4 PRs: #4828, #4829, #4830, #4831).
- Highlights: preserved literal prompt payloads in tmux send argv encoding (#4828); resolved watcher leader nudge state from the selected root (#4829); preserved managed-digest policy-block trailing separators (#4830); included source scope in guidance inspect text output (#4831).

## Local gates

- `node dist/scripts/check-version-sync.js --tag v0.28.3`: passed.
- `RELEASE_BODY.md` heading is `# oh-my-codex v0.28.3`, matching the release tag expected by `generate-release-body` template validation.
- `git diff --check`: passed.
- Ancestry: `git merge-base --is-ancestor origin/main HEAD` and `git merge-base --is-ancestor origin/dev HEAD` passed.

## Remaining gates

- Open release PR `release/v0.28.3` -> `main` titled `release: v0.28.3` and wait for green `CI Status` on the release PR head.
- Merge the release PR to `main` with a merge commit (never squash/rebase) per owner directive, tag `v0.28.3`, and verify the tag-triggered Release workflow and npm publish readback.
