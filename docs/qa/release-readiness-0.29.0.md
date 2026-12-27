# Release readiness: v0.29.0

## Compare range

- Previous tag: `v0.28.15` (`4ba0c90e9bd0bb2142b9ad118645af6606898dc3`).
- Dev source: `b75c9651f1a4383bd67ff5caeb199e33b6166b2f` (6 commits/PRs: #4823, #4919, #4920, #4921, #4922, #4923).
- Candidate branch: `release/v0.29.0`, created from `origin/main` `4ba0c90e9bd0bb2142b9ad118645af6606898dc3` and carrying `origin/dev` via a two-parent merge.
- Versioning: minor bump to `0.29.0` per owner directives (decide version from actual change content, not conventional-commit prefix). Included PRs: #4823, #4919, #4920, #4921, #4922, #4923. PR #4823 adds a new user-facing capability and CLI behavior (`omx subagents output` and exact final-output references), so the minor bump is required instead of a patch bump.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.29.0.md](../release-notes-0.29.0.md) (6 PRs: #4823, #4919, #4920, #4921, #4922, #4923).
- Highlights: added exact native subagent final-output references and the `omx subagents output` helper (#4823; #4244); withheld shared context from native subagents (#4919; #4863); aligned the progressive-guidance baseline source revision (#4920; #4524); kept terminal dispatch requests idle in the watcher (#4921; #4326); warned on non-object setup preferences in guidance inspect (#4922; #4578); and made busy Codex worker dispatch queue-first (#4923; #4330).

## Local gates

- `npm run build`: passed.
- `node dist/scripts/check-version-sync.js --tag v0.29.0`: passed.
- `RELEASE_BODY.md` heading is `# oh-my-codex v0.29.0`, matching the release tag expected by `generate-release-body` template validation.
- `git diff --check`: passed.
- Ancestry: `git merge-base --is-ancestor origin/main HEAD` and `git merge-base --is-ancestor origin/dev HEAD` passed.

## Remaining gates

- Open release PR `release/v0.29.0` -> `main` titled `release: v0.29.0` and wait for green `CI Status` on the release PR head.
- Merge the release PR to `main` with a merge commit (never squash/rebase) per owner directive, tag `v0.29.0`, and verify the tag-triggered Release workflow and npm publish readback.
