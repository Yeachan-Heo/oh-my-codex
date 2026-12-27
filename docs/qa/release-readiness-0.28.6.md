# Release readiness: v0.28.6

## Compare range

- Previous tag: `v0.28.5` (`6861cc7278851997c0d58f3fd095b3b81e3480d2`).
- Dev source: `09ae9ba0442af66fac855d51ea97b3e71d2408c6` (2 commits/PRs: #4850, #4851).
- Candidate branch: `release/v0.28.6`, created from `origin/main` `6861cc7278851997c0d58f3fd095b3b81e3480d2` and carrying `origin/dev` via a two-parent merge.
- Versioning: patch bump to `0.28.6` per owner directives 2026-12-16 (decide version from actual change content, not conventional-commit prefix). Included PRs: #4850, #4851. Both fix existing measurement/reporting accuracy or internal watcher probe reuse without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.28.6.md](../release-notes-0.28.6.md) (2 PRs: #4850, #4851).
- Highlights: attributed canonical-session subagent `SessionStart` fragments correctly in progressive-guidance measurement (#4850; #4524); reused the read-only process observation cache in the notify fallback watcher (#4851; #4326).

## Local gates

- `npm run build`: passed.
- `node dist/scripts/check-version-sync.js --tag v0.28.6`: passed.
- `RELEASE_BODY.md` heading is `# oh-my-codex v0.28.6`, matching the release tag expected by `generate-release-body` template validation.
- `git diff --check`: passed.
- Ancestry: `git merge-base --is-ancestor origin/main HEAD` and `git merge-base --is-ancestor origin/dev HEAD` passed.

## Remaining gates

- Open release PR `release/v0.28.6` -> `main` titled `release: v0.28.6` and wait for green `CI Status` on the release PR head.
- Merge the release PR to `main` with a merge commit (never squash/rebase) per owner directive, tag `v0.28.6`, and verify the tag-triggered Release workflow and npm publish readback.
