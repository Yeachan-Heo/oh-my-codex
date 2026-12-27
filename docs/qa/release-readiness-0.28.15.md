# Release readiness: v0.28.15

## Compare range

- Previous tag: `v0.28.14` (`31f6a99d606e0f3ac3bdfc68f75604a615989adc`).
- Dev source: `b7be141da4458567be6117999166f1451671b901` (5 commits/PRs: #4912, #4913, #4914, #4916, #4917).
- Candidate branch: `release/v0.28.15`, created from `origin/main` `31f6a99d606e0f3ac3bdfc68f75604a615989adc` and carrying `origin/dev` via a two-parent merge.
- Versioning: patch bump to `0.28.15` per owner directives 2026-12-16 (decide version from actual change content, not conventional-commit prefix). Included PRs: #4912, #4913, #4914, #4916, #4917. All fix session-context compaction guidance wording, progressive-guidance historical baseline metadata, dispatch draft trigger detection, repeated runtime compatibility preflight checks, or guidance inspect text rendering of existing ownership baseline state without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.28.15.md](../release-notes-0.28.15.md) (5 PRs: #4912, #4913, #4914, #4916, #4917).
- Highlights: framed session-context compaction guidance for the next compaction (#4912; #4863); corrected the #4795 historical baseline revision, byte count, and reduction delta (#4913; #4524); ignored transcript trigger history in dispatch draft checks (#4914; #4330); reused runtime compatibility preflight and default bridge across dispatch ticks (#4916; #4326); and showed ownership baseline state in guidance inspect text (#4917; #4578).

## Local gates

- `npm run build`: passed.
- `node dist/scripts/check-version-sync.js --tag v0.28.15`: passed.
- `RELEASE_BODY.md` heading is `# oh-my-codex v0.28.15`, matching the release tag expected by `generate-release-body` template validation.
- `git diff --check`: passed.
- Ancestry: `git merge-base --is-ancestor origin/main HEAD` and `git merge-base --is-ancestor origin/dev HEAD` passed.

## Remaining gates

- Open release PR `release/v0.28.15` -> `main` titled `release: v0.28.15` and wait for green `CI Status` on the release PR head.
- Merge the release PR to `main` with a merge commit (never squash/rebase) per owner directive, tag `v0.28.15`, and verify the tag-triggered Release workflow and npm publish readback.
