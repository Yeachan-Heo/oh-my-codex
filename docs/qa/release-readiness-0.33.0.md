# Release readiness: v0.33.0

## Compare range

- Previous tag: `v0.32.4` (`85d67d81d30fe8ea971b284b3c7500160f054995`).
- Dev source: `0d750e55223906673ddfeb51fa403ba2af771b26` (squash merge of PR #5067).
- Main source: `f88b6b373891a00d09c8efe4242bb53e8428f7dd` (squash merge of PR #5075).
- Candidate branch: `release/v0.33.0`, based on `dev` `0d750e55223906673ddfeb51fa403ba2af771b26` merged with `main` `f88b6b373891a00d09c8efe4242bb53e8428f7dd` at `fbdc38f38e3793d8f5dc9137c88a96639f765701`.
- Compare inventory (`git log v0.32.4..HEAD`): 7 commits (1 merge commit), 4 PRs (#5067, #5073, #5074, #5075). PR #5073 carries the dev sync (`f9e937040bdf06788533165a635ee632bdef8d10`) and base version bump (`13231ba945efe419d7a79d2915c85f7c4d9afa3e`) to 0.32.5.
- Versioning: minor release from `0.32.4` to `0.33.0` because #5067 adds a new user-facing configuration option, `conductor.enabled`, in `.omx-config.json`, even though the commit uses a `fix(conductor)` prefix. #5074 and #5075 are README documentation updates; #5073 is the dev sync and base version bump. Included PRs: #5067, #5073, #5074, #5075.
- Prior release: v0.32.4 tag `85d67d81d30fe8ea971b284b3c7500160f054995`; publication status was not checked as part of this local preparation.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.33.0.md](../release-notes-0.33.0.md) (4 PRs in the compare range; authors Bellman and @iqdoctor).
- Highlights: new `conductor.enabled` option in `.omx-config.json` opts out of injected Conductor contract and reuse guidance only when explicitly `false` (#5067); Conductor Golden Rule and independent review ownership rules are exact and explicit (#5067); saved-agent recovery and replacement order retries Unavailable saved agents once before one replacement with required reviewers starting clean (#5067); the saved-agent list in unavailable-continuation SessionStart guidance follows the configured display limit (#5067); README gained a contact address (#5074) and a gajae-way cross-link (#5075); v0.32.4 was synced back into `dev` and the base version bumped to 0.32.5 (#5073).

## Local gates

- `npm ci`: completed (`node_modules` untracked and not committed).
- `npm run build`: passed.
- `npm run build:runtime`: passed (needed by native hook tests; build output untracked and not committed).
- `node dist/scripts/check-version-sync.js --tag v0.33.0`: passed (`package=0.33.0 workspace=0.33.0 tag=v0.33.0`).
- `npm run lint`: passed (1008 files checked; one Biome configuration deprecation notice about the `recommended` field, no lint errors).
- `npm run check:no-unused`: passed.
- `npm run verify:generated`: passed (plugin mirror, capabilities lock, prompt guidance fragments, catalog docs).
- `npm run verify:prompt-guidance`: passed.
- `npm run verify:native-agents`: passed (18 installable native agents and 32 setup prompt assets verified).
- Related tests: passed.
  - `dist/leader/__tests__/contract.test.js`: 22/22 passed.
  - `dist/ultragoal/__tests__/artifacts.test.js`: 99/99 passed.
  - `dist/subagents/__tests__/tracker.test.js`: 89/89 passed.
  - `dist/scripts/__tests__/progressive-guidance-measure.test.js`: 16/16 passed.
  - `dist/hooks/__tests__/prompt-guidance-contract.test.js`: 13/13 passed.
- `git diff --check`: passed.
- `node dist/scripts/generate-release-body.js --template RELEASE_BODY.md --out <output> --current-tag v0.33.0 --previous-tag v0.32.4 --repo Yeachan-Heo/oh-my-codex`: passed using a temporary local tag removed immediately after the check (local output replaces the Contributors section with git shortlog names because the release tag is not published yet).
- Ancestry: `git merge-base --is-ancestor origin/main HEAD`, `git merge-base --is-ancestor origin/dev HEAD`, and `git merge-base --is-ancestor v0.32.4 HEAD`: passed.

## Known gaps

- CI run IDs for the dev commits and for this release PR are not available locally; record the release PR `CI Status` run ID after opening the PR.
- No publication, tag, push, or GitHub release was performed at doc time; all verification above is local.

## Remaining gates

- Open release PR `release/v0.33.0` -> `main` titled `release: v0.33.0` and wait for green `CI Status` on the release PR head and zero unresolved review threads.
- Merge the release PR to `main` with a merge commit (never squash/rebase), verify the merge commit on `main` and main CI push run success.
- Create annotated tag `v0.33.0` on the merge commit and push it; verify the Release workflow succeeds and GitHub release `v0.33.0` is published (non-draft, non-prerelease, native assets attached).
- Dispatch CI on `main` with `release_tag=v0.33.0` and `release_sha=<merge commit>`, wait for success including Publish npm, and verify npm registry `latest=0.33.0`.
