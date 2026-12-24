# Release readiness: v0.28.10

## Compare range

- Previous tag: `v0.28.9` (`5b304babc82112d82ddb1804de43c640d1a56515`).
- Dev source: `c392a6abfd7ab75b51ac7c5423ea3e9d5e9369a4` (5 commits/PRs: #4878, #4879, #4880, #4881, #4882).
- Candidate branch: `release/v0.28.10`, created from `origin/main` `5b304babc82112d82ddb1804de43c640d1a56515` and carrying `origin/dev` via a two-parent merge.
- Versioning: patch bump to `0.28.10` per owner directives 2026-12-16 (decide version from actual change content, not conventional-commit prefix). Included PRs: #4878, #4879, #4880, #4881, #4882. All fix existing AGENTS render guidance, notify watcher leader nudge bookkeeping writes, SessionStart fragment delivery to Team workers, Team paste composer CRLF handling, or pristine model-table provider-note drift without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.28.10.md](../release-notes-0.28.10.md) (5 PRs: #4878, #4879, #4880, #4881, #4882).
- Highlights: unified the ask boundary across AGENTS renders (#4878; #4863); skipped unchanged leader nudge bookkeeping writes in the notify watcher (#4879; #4326); withheld root-only `SessionStart` fragments from Team workers (#4880; #4524); collapsed CRLF in Team paste composer payloads (#4881; #4330); and refreshed pristine model-table provider-note drift (#4882; #4578).

## Local gates

- `npm run build`: passed.
- `node dist/scripts/check-version-sync.js --tag v0.28.10`: passed.
- `RELEASE_BODY.md` heading is `# oh-my-codex v0.28.10`, matching the release tag expected by `generate-release-body` template validation.
- `git diff --check`: passed.
- Ancestry: `git merge-base --is-ancestor origin/main HEAD` and `git merge-base --is-ancestor origin/dev HEAD` passed.

## Remaining gates

- Open release PR `release/v0.28.10` -> `main` titled `release: v0.28.10` and wait for green `CI Status` on the release PR head.
- Merge the release PR to `main` with a merge commit (never squash/rebase) per owner directive, tag `v0.28.10`, and verify the tag-triggered Release workflow and npm publish readback.
