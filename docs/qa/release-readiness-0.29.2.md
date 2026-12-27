# Release readiness: v0.29.2

## Compare range

- Previous tag: `v0.29.1` (`a31b03319115c4b044f25d44d231b62e108efe4a`).
- Dev source: `c1664b94a6e87d2d3b6755e3b1515940daa7fd18` (12 commits/PRs: #4930, #4932, #4933, #4934, #4935, #4936, #4938, #4939, #4940, #4941, #4942, #4944).
- Candidate branch: `release/v0.29.2`, created from `origin/main` `a31b03319115c4b044f25d44d231b62e108efe4a` and carrying `origin/dev` via a two-parent merge.
- Versioning: patch bump to `0.29.2` per owner directives (decide version from actual change content, not conventional-commit prefix). Included PRs: #4930, #4932, #4933, #4934, #4935, #4936, #4938, #4939, #4940, #4941, #4942, #4944. All twelve are fixes, tests, or documentation with no new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability, so the patch bump is appropriate.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.29.2.md](../release-notes-0.29.2.md) (12 PRs: #4930, #4932, #4933, #4934, #4935, #4936, #4938, #4939, #4940, #4941, #4942, #4944).
- Highlights: refreshed progressive-guidance baselines and measured-source assertions (#4930, #4932, #4939); hardened legacy AGENTS.md model-table merges (#4933, #4941); reused the interactive gate result and read `session.json` once per idle watcher cycle (#4934, #4942); sent queue-first busy worker-stop nudges (#4935); kept emoji intact in session search snippets (#4936); withheld the active subagent summary from subagent children (#4940); settled tmux text before Hermes submit keys (#4944); and recorded the accepted composer boundary (#4938).

## Local gates

- `npm run build`: passed.
- `node dist/scripts/check-version-sync.js --tag v0.29.2`: passed (`package=0.29.2 workspace=0.29.2 tag=v0.29.2`).
- `node dist/cli/__tests__/version-sync-contract.test.js`: passed (2/2).
- `npm run lint`: passed (`biome lint src`, 986 files checked).
- `git diff --check`: passed.
- `RELEASE_BODY.md` heading is `# oh-my-codex v0.29.2`; `generate-release-body` validation passed using an ephemeral local `v0.29.2` tag (deleted after generation) and produced the expected `v0.29.1...v0.29.2` compare line and `Thanks to Bellman and Oscar for contributing to this release.` contributors line.
- Focused compiled tests: 9 of 10 files passed (`generate-release-body`, `search`, `session-context`, `hermes-bridge`, `team-worker-stop`, both watcher steady tests, `setup-agents-overwrite`, and version-sync contract). `codex-native-hook.test.js` failed without the built `omx-runtime` binary (`spawn omx-runtime ENOENT`) and the rerun with `target/debug` on `PATH` timed out locally; this is recorded as a local verification gap for the CI `test:node` job.
- Ancestry: `git merge-base --is-ancestor origin/main HEAD` and `git merge-base --is-ancestor origin/dev HEAD` passed. `git merge-base --is-ancestor v0.29.1 origin/dev` does not pass in this repository state because `v0.29.1` was merged to `main` but not fast-forwarded into `dev`; `v0.29.1` is an ancestor of the release candidate through `origin/main`.

## Known gaps

- CI run IDs are not available until the release PR is opened and CI starts; record the release PR `CI Status` run ID after opening the PR.
- `codex-native-hook.test.js` local rerun gap noted above; CI remains the authoritative full-suite gate.

## Remaining gates

- Open release PR `release/v0.29.2` -> `main` titled `release: v0.29.2` and wait for green `CI Status` on the release PR head.
- Record the release PR CI run ID once available.
- Merge the release PR to `main` with a merge commit (never squash/rebase) per owner directive, tag `v0.29.2`, and verify the tag-triggered Release workflow and npm publish readback.
