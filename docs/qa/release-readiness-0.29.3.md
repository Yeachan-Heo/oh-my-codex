# Release readiness: v0.29.3

## Compare range

- Previous tag: `v0.29.2` (`8c43c457d50a910d91faf50bcac4f3983804fe9d`).
- Dev source: `e71f47b074d4cb23e4cf6cc2475d5af6ed937ed3` (6 commits/PRs: #4943, #4947, #4948, #4950, #4951, #4952).
- Candidate branch: `release/v0.29.3`, created from `origin/main` `8c43c457d50a910d91faf50bcac4f3983804fe9d` and carrying `origin/dev` via a two-parent merge (`Merge origin/dev into release/v0.29.3 for v0.29.3`).
- Versioning: patch bump to `0.29.3` per owner directives (decide version from actual change content, not conventional-commit prefix, and keep patch bumps for fix-only releases). Included PRs: #4943, #4947, #4948, #4950, #4951, #4952. All six are fixes or measurement/test updates with no new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability, so the patch bump is appropriate.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.29.3.md](../release-notes-0.29.3.md) (6 PRs: #4943, #4947, #4948, #4950, #4951, #4952).
- Highlights: measured production progressive-guidance worker instruction composition and duplicate-scope fixtures (#4947); reused runtime authority probes in team dispatch within an idle cycle (#4948); preserved edited legacy model-table headers in recordless model-table-only AGENTS.md files (#4950); balanced the Ralph pane authority tmux format expression (#4943); counted mirrored session-search hits once before applying the result limit while preserving distinct attachments and phases (#4951); and kept Windows runtime CODEX_HOME app-server socket paths under the SUN_LEN limit with short temporary fallbacks (#4952).

## Local gates

- `npm run build`: passed.
- `node dist/scripts/check-version-sync.js --tag v0.29.3`: passed (`package=0.29.3 workspace=0.29.3 tag=v0.29.3`).
- `node dist/cli/__tests__/version-sync-contract.test.js`: passed (2/2).
- `npm run lint`: passed (`biome lint src`, 988 files checked; only the pre-existing Biome config deprecation notice).
- `git diff --check`: passed.
- `RELEASE_BODY.md` heading is `# oh-my-codex v0.29.3`; `generate-release-body` validation passed using an ephemeral local `v0.29.3` tag (deleted after generation) and produced the expected `v0.29.2...v0.29.3` compare line and `Thanks to Bellman and wufei-png for contributing to this release.` contributors line.
- Focused compiled tests: 10 of 11 files passed (682 tests, 681 pass, 1 fail): `generate-release-body`, `progressive-guidance-measure` (1 failing subtest), `notify-fallback-watcher-team-pane-probe`, `notify-fallback-watcher-ralph-real-tmux`, `setup-agents-overwrite`, `search`, `session-search`, `runtime-codex-home-layout`, `doctor-warning-copy`, `index`, and `version-sync-contract`. The `progressive-guidance-measure` subtest failed locally in this full (non-shallow) clone because `RESULTS.md` records baseline revision `c1664b94a6e87d2d3b6755e3b1515940daa7fd18` while later PR #4950 changed `src/utils/agents-md.ts`; CI's shallow checkout skips that git baseline check. This is recorded as a local verification gap for the CI `test:node` job.
- Ancestry: `git merge-base --is-ancestor origin/main HEAD` and `git merge-base --is-ancestor origin/dev HEAD` passed. `git merge-base --is-ancestor v0.29.2 origin/dev` does not pass in this repository state because `v0.29.2` was merged to `main` but not fast-forwarded into `dev`; `v0.29.2` is an ancestor of the release candidate through `origin/main`.

## Known gaps

- CI run IDs are not available until the release PR is opened and CI starts; record the release PR `CI Status` run ID after opening the PR.
- `progressive-guidance-measure.test.js` local non-shallow baseline check gap noted above; CI remains the authoritative full-suite gate.

## Remaining gates

- Open release PR `release/v0.29.3` -> `main` titled `release: v0.29.3` and wait for green `CI Status` on the release PR head.
- Record the release PR CI run ID once available.
- Merge the release PR to `main` with a merge commit (never squash/rebase) per owner directive, tag `v0.29.3`, and verify the tag-triggered Release workflow and npm publish readback.
