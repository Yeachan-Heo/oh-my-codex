# Release readiness: v0.31.0

## Compare range

- Previous tag: `v0.30.0` (`3e6b76ebf15c135ef624a1d2668b8d069dfc302f` merge; release commit `d326e84166`).
- Main source: `0f23a8122ceaac667c83ea0efacf81288eafafba` (3 main-target `.gitignore` chore merges: #4974 `84b805cbc3`, #4979 `4ef9df1605`, #4975 `0f23a8122c`).
- Dev source: `08ae2868bc91e5d81f2e6b2c2b2c6ff420f6291f` (2 commits/PRs: #4978 `7a513b5b6`, #4976 `08ae2868b`). Dev CI run `51912962003` was queued for this commit at preparation time; PR CI for #4976 passed all required checks before squash merge.
- Candidate branch: `release/v0.31.0`, created from `origin/main` `0f23a8122ceaac667c83ea0efacf81288eafafba` and carrying `origin/dev` via a two-parent merge (`Merge origin/dev into release/v0.31.0 for v0.31.0`, merge commit `24e499324431fb52388a76d3906f43af3e9c347b`).
- Versioning: minor bump to `0.31.0` per owner directives 2026-12-16 (decide version from actual change content, not conventional-commit prefix, and bump minor when user-facing features have accumulated since the last minor). Included PRs: #4974, #4975, #4976, #4978, #4979. #4976 adds a new user-facing capability to the `code-review` skill (default-on temporary 👀 reaction with opt-out, a new `## 👀 reaction while reviewing` skill section, and GitHub reaction add/remove behavior); #4978 is a watcher fix; #4974, #4979, and #4975 are main-target `.gitignore` chores. Because #4976 adds a user-facing feature since the last release `v0.30.0`, the minor bump is appropriate.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.31.0.md](../release-notes-0.31.0.md) (5 PRs: #4974, #4975, #4976, #4978, #4979).
- Highlights: `code-review` skill temporary 👀 reaction while reviewing one specific issue or PR, default-on with opt-out, best effort, cleanup only for reactions created by the review, and never affecting review outcomes (#4976; closes #4967); notify fallback watcher leader nudge reusing the parsed `previousProgressAtMs` via optional `nudgeProgressMs` so `team-leader-nudge.json` is read once per idle active-team cycle (#4978; #4326); and `.gitignore` ignoring local `.entire/`, `.omx` (any depth), and `.beads/` state (#4974, #4979, #4975).

## Local gates

- `npm run build`: passed.
- `node dist/scripts/check-version-sync.js --tag v0.31.0`: passed (`package=0.31.0 workspace=0.31.0 tag=v0.31.0`).
- `node dist/cli/__tests__/version-sync-contract.test.js`: passed (2/2).
- `npm run lint`: passed (`biome lint src`, 994 files checked; only the pre-existing Biome config deprecation notice).
- `git diff --check`: passed.
- `RELEASE_BODY.md` heading is `# oh-my-codex v0.31.0`; `generate-release-body` validation passed using an ephemeral local `v0.31.0` tag (deleted after generation) and produced the expected `v0.30.0...v0.31.0` compare line and `Thanks to Bellman and Valeriy Pavlovich for contributing to this release.` contributors line. `node dist/scripts/__tests__/generate-release-body.test.js` passed (8/8).
- Focused compiled tests: `notify-fallback-watcher-leader-nudge-state-steady` passed (1/1); `code-review-skill-contract` passed (27/27).
- Ancestry: `git merge-base --is-ancestor origin/main HEAD`, `git merge-base --is-ancestor origin/dev HEAD`, and `git merge-base --is-ancestor v0.30.0 HEAD` passed. `git merge-base --is-ancestor v0.30.0 origin/dev` does not pass in this repository state because `v0.30.0` was merged to `main` but not fast-forwarded into `dev`; `v0.30.0` is an ancestor of the release candidate through `origin/main`.

## Known gaps

- CI run IDs for the release PR are not available until the release PR is opened and CI starts; record the release PR `CI Status` run ID after opening the PR.
- Dev CI run `51912962003` for `08ae2868bc91e5d81f2e6b2c2b2c6ff420f6291f` was still queued at preparation time; record its final conclusion once available.

## Remaining gates

- Open release PR `release/v0.31.0` -> `main` titled `release: v0.31.0` and wait for green `CI Status` on the release PR head.
- Record the release PR CI run ID once available.
- Merge the release PR to `main` with a merge commit (never squash/rebase) per owner directive, tag `v0.31.0`, and verify the tag-triggered Release workflow and npm publish readback.
- After publish, fast-forward `dev` to the shipped `main` commit and bump dev metadata to the next development base version.
