# Release readiness: v0.28.12

## Compare range

- Previous tag: `v0.28.11` (`ce3cb7517e26d304d63fd243bcc1bdf52f592942`).
- Dev source: `83ce99fd10192bdc7a81709b6fd0f40707d47f80` (5 commits/PRs: #4891, #4892, #4893, #4894, #4895).
- Candidate branch: `release/v0.28.12`, created from `origin/main` `ce3cb7517e26d304d63fd243bcc1bdf52f592942` and carrying `origin/dev` via a two-parent merge.
- Versioning: patch bump to `0.28.12` per owner directives 2026-12-16 (decide version from actual change content, not conventional-commit prefix). Included PRs: #4891, #4892, #4893, #4894, #4895. All fix existing progressive-guidance measurement baseline sync, AGENTS.md backup recovery command quoting, deferred dispatch request write skipping, child-session leader-only guidance filtering, or busy leader idle reminder queueing without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.28.12.md](../release-notes-0.28.12.md) (5 PRs: #4891, #4892, #4893, #4894, #4895).
- Highlights: kept progressive-guidance measurement baseline docs and tests in sync after template edits (#4891; #4524); shell-quoted the AGENTS.md backup recovery command (#4892; #4578); skipped unchanged deferred dispatch request writes (#4893; #4326); withheld the leader-only Ralph gate and launch appendix from child sessions (#4894; #4863); and queued busy leader idle reminders with Tab (#4895; #4330).

## Local gates

- `npm run build`: passed.
- `node dist/scripts/check-version-sync.js --tag v0.28.12`: passed.
- `RELEASE_BODY.md` heading is `# oh-my-codex v0.28.12`, matching the release tag expected by `generate-release-body` template validation.
- `git diff --check`: passed.
- Ancestry: `git merge-base --is-ancestor origin/main HEAD` and `git merge-base --is-ancestor origin/dev HEAD` passed.

## Remaining gates

- Open release PR `release/v0.28.12` -> `main` titled `release: v0.28.12` and wait for green `CI Status` on the release PR head.
- Merge the release PR to `main` with a merge commit (never squash/rebase) per owner directive, tag `v0.28.12`, and verify the tag-triggered Release workflow and npm publish readback.
