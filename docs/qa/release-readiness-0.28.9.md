# Release readiness: v0.28.9

## Compare range

- Previous tag: `v0.28.8` (`7524c542abc258b11ed050cf22ed1482c332b7c2`).
- Dev source: `f21f5f51a16cbe785ee53f08a2861403a0472a8b` (5 commits/PRs: #4871, #4874, #4875, #4876, #4872).
- Candidate branch: `release/v0.28.9`, created from `origin/main` `7524c542abc258b11ed050cf22ed1482c332b7c2` and carrying `origin/dev` via a two-parent merge.
- Versioning: patch bump to `0.28.9` per owner directives 2026-12-16 (decide version from actual change content, not conventional-commit prefix). Included PRs: #4871, #4874, #4875, #4876, #4872. All fix existing measurement harness documentation, watcher team reads, guarded tmux literal composer handling, pristine legacy guidance matching, or session-context overlay delivery without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.28.9.md](../release-notes-0.28.9.md) (5 PRs: #4871, #4874, #4875, #4876, #4872).
- Highlights: documented the dirty-worktree current-check in the measurement harness (#4871; #4524); read canonical teams without membership locks in the notify watcher (#4874; #4326); kept CR/LF out of guarded literal composer payloads (#4875; #4330); accepted padded policy blocks in pristine legacy checks (#4876; #4578); and withheld the Team orchestrator overlay from native subagents (#4872; #4863).

## Local gates

- `npm run build`: passed.
- `node dist/scripts/check-version-sync.js --tag v0.28.9`: passed.
- `RELEASE_BODY.md` heading is `# oh-my-codex v0.28.9`, matching the release tag expected by `generate-release-body` template validation.
- `git diff --check`: passed.
- Ancestry: `git merge-base --is-ancestor origin/main HEAD` and `git merge-base --is-ancestor origin/dev HEAD` passed.

## Remaining gates

- Open release PR `release/v0.28.9` -> `main` titled `release: v0.28.9` and wait for green `CI Status` on the release PR head.
- Merge the release PR to `main` with a merge commit (never squash/rebase) per owner directive, tag `v0.28.9`, and verify the tag-triggered Release workflow and npm publish readback.
