# Release readiness: v0.30.0

## Compare range

- Previous tag: `v0.29.6` (`7f1fe962499c16c20c0adc2a11d19775505bb20e` merge; release commit `39ef99c222`).
- Dev source: `a504db8352ddc6830dc98c7ab01a66c963017917` (5 commits/PRs: #4969, #4970, #4971, #4972, #4973). Dev CI run `51893428595` is SUCCESS for this commit.
- Candidate branch: `release/v0.30.0`, created from `origin/main` `7f1fe962499c16c20c0adc2a11d19775505bb20e` and carrying `origin/dev` via a two-parent merge (`Merge origin/dev into release/v0.30.0 for v0.30.0`).
- Versioning: minor bump to `0.30.0` per owner directives 2026-12-16 (decide version from actual change content, not conventional-commit prefix). Included PRs: #4969, #4970, #4971, #4972, #4973. #4973 adds a new user-facing CLI capability (status-aware next-step guidance for session-pointer conflicts across launch, resume, detached-leader abort, and `omx auth` hotswap paths); #4969 extends internal offline measurement reporting and documentation (`schemaVersion` 6) with no new user-facing runtime capability, configuration source, CLI surface, or workflow capability; #4970, #4971, and #4972 are fixes. Because #4973 adds a user-facing feature since the last minor `v0.29.0`, the minor bump is appropriate.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.30.0.md](../release-notes-0.30.0.md) (5 PRs: #4969, #4970, #4971, #4972, #4973).
- Highlights: status-aware session-pointer next steps across CLI launch, resume, detached-leader abort, and `omx auth` hotswap while preserving pointer evidence (#4973; #4966); evaluation corpus scenarios linked to static render evidence in progressive-guidance measurement schema version 6 (#4969; #4524); validated Slack mentions prepended to webhook message text (#4971); trace-server `readLogFiles` retaining latest entries on tied timestamps (#4972); and active-team leader nudge reusing the cycle deep-interview gate (#4970; #4326).

## Local gates

- `npm run build`: passed.
- `node dist/scripts/check-version-sync.js --tag v0.30.0`: passed (`package=0.30.0 workspace=0.30.0 tag=v0.30.0`).
- `node dist/cli/__tests__/version-sync-contract.test.js`: passed (2/2).
- `npm run lint`: passed (`biome lint src`, 993 files checked; only the pre-existing Biome config deprecation notice).
- `git diff --check`: passed.
- `RELEASE_BODY.md` heading is `# oh-my-codex v0.30.0`; `generate-release-body` validation passed using an ephemeral local `v0.30.0` tag (deleted after generation) and produced the expected `v0.29.6...v0.30.0` compare line and `Thanks to Bellman and zhengqiuyang for contributing to this release.` contributors line. `node dist/scripts/__tests__/generate-release-body.test.js` passed (8/8).
- Focused compiled tests: `session-pointer-next-steps` passed (4/4); `progressive-guidance-measure` passed (16/16); `dispatcher` and `trace-server` passed (28/28); `notify-fallback-watcher-interactive-gate-steady` passed (2/2).
- Ancestry: `git merge-base --is-ancestor origin/main HEAD`, `git merge-base --is-ancestor origin/dev HEAD`, and `git merge-base --is-ancestor v0.29.6 HEAD` passed. `git merge-base --is-ancestor v0.29.6 origin/dev` does not pass in this repository state because `v0.29.6` was merged to `main` but not fast-forwarded into `dev`; `v0.29.6` is an ancestor of the release candidate through `origin/main`.

## Known gaps

- CI run IDs for the release PR are not available until the release PR is opened and CI starts; record the release PR `CI Status` run ID after opening the PR.

## Remaining gates

- Open release PR `release/v0.30.0` -> `main` titled `release: v0.30.0` and wait for green `CI Status` on the release PR head.
- Record the release PR CI run ID once available.
- Merge the release PR to `main` with a merge commit (never squash/rebase) per owner directive, tag `v0.30.0`, and verify the tag-triggered Release workflow and npm publish readback.
- After publish, fast-forward `dev` to the shipped `main` commit and bump dev metadata to the next development base version.
