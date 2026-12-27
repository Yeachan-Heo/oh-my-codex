# Release readiness: v0.29.4

## Compare range

- Previous tag: `v0.29.3` (`201496960a2e5961338e6106fbae180c1688c4af` merge; release commit `5c72c483aa747bb9fd7ddb02b8f599f36548b397`).
- Dev source: `c8a135eb04d899e466071c6a304632689908c5e7` (4 commits/PRs: #4953, #4954, #4957, #4956). Dev CI run `51846273797` is SUCCESS for this commit.
- Candidate branch: `release/v0.29.4`, created from `origin/main` `201496960a2e5961338e6106fbae180c1688c4af` and carrying `origin/dev` via a two-parent merge (`Merge origin/dev into release/v0.29.4 for v0.29.4`).
- Versioning: patch bump to `0.29.4` per owner directives (decide version from actual change content, not conventional-commit prefix, and keep patch bumps for fix-only releases). Included PRs: #4953, #4954, #4957, #4956. All four are fixes or internal measurement/documentation updates with no new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability, so the patch bump is appropriate.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.29.4.md](../release-notes-0.29.4.md) (4 PRs: #4953, #4954, #4957, #4956).
- Highlights: coordinated disposable runtime CODEX_HOME cleanup with managed Codex daemon shutdown, verified leftover updater termination, and transient Windows removal retries (#4953; refs #4945); pinned the fixed progressive-guidance evaluation corpus fixture and per-setup-profile static byte totals with live trials unobserved (#4954; #4524); accepted canonical tmux pane IDs as leader owner IDs in HUD mutation authority (#4957; #4326); and preserved edited four-column legacy model-table headers in recordless model-table-only AGENTS.md files while ignoring placeholder model tables (#4956; #4578).

## Local gates

- `npm run build`: passed.
- `node dist/scripts/check-version-sync.js --tag v0.29.4`: passed (`package=0.29.4 workspace=0.29.4 tag=v0.29.4`).
- `node dist/cli/__tests__/version-sync-contract.test.js`: passed (2/2).
- `npm run lint`: passed (`biome lint src`, 990 files checked; only the pre-existing Biome config deprecation notice).
- `git diff --check`: passed.
- `RELEASE_BODY.md` heading is `# oh-my-codex v0.29.4`; `generate-release-body` validation passed using an ephemeral local `v0.29.4` tag (deleted after generation) and produced the expected `v0.29.3...v0.29.4` compare line and `Thanks to Bellman for contributing to this release.` contributors line.
- Focused compiled tests: `runtime-codex-home-cleanup`, `setup-agents-overwrite`, `agents-md`, and `tmux` passed (264 tests, 264 pass); `progressive-guidance-measure` passed 10 of 11 subtests. The single failing subtest (`keeps the RESULTS.md baseline aligned with the current measurement`) fails locally in this full (non-shallow) clone because `RESULTS.md` records baseline revision `e71f47b074d4cb23e4cf6cc2475d5af6ed937ed3` while later PR #4956 changed `src/utils/agents-md.ts`; CI's shallow checkout skips that git baseline check. This is recorded as a local verification gap for the CI `test:node` job.
- Ancestry: `git merge-base --is-ancestor origin/main HEAD` and `git merge-base --is-ancestor origin/dev HEAD` passed. `git merge-base --is-ancestor v0.29.3 origin/dev` does not pass in this repository state because `v0.29.3` was merged to `main` but not fast-forwarded into `dev`; `v0.29.3` is an ancestor of the release candidate through `origin/main`.

## Known gaps

- CI run IDs are not available until the release PR is opened and CI starts; record the release PR `CI Status` run ID after opening the PR.
- `progressive-guidance-measure.test.js` local non-shallow baseline check gap noted above; CI remains the authoritative full-suite gate.

## Remaining gates

- Open release PR `release/v0.29.4` -> `main` titled `release: v0.29.4` and wait for green `CI Status` on the release PR head.
- Record the release PR CI run ID once available.
- Merge the release PR to `main` with a merge commit (never squash/rebase) per owner directive, tag `v0.29.4`, and verify the tag-triggered Release workflow and npm publish readback.
