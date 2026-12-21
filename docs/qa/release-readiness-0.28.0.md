# Release readiness: v0.28.0

## Compare range

- Previous tag: `v0.27.1` (`384ce6532caa790330d2086c76759f0c5aec297b`), main release merged in #4777.
- Candidate: `release/v0.28.0` from `main` `384ce6532caa790330d2086c76759f0c5aec297b`, which carries `dev` `6117a21b3ae5f99b1e3624f6a63d56ecd1713b55` via two-parent merge `1711908d79600dd198c3ea641625109eb585a9ba` (includes #4779).
- Range: `v0.27.1..release/v0.28.0` (1 product PR plus the dev merge and v0.28.0 release prep commit).
- Ancestry: `git merge-base --is-ancestor v0.27.1 HEAD` passed; `git merge-base --is-ancestor origin/main HEAD` passed; `git merge-base --is-ancestor origin/dev HEAD` passed.
- Versioning: minor bump to `0.28.0` per owner directives 2026-12-16. Included PRs: #4779. #4779 adds a new user-facing HUD capability (new `agent_path` and `turns:N` segments in the native subagent roster line) backed by a new optional `agent_path` field in native `SessionStart` metadata and tracked subagent state, so the release diff is feature-bearing and the bump is minor.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.28.0.md](../release-notes-0.28.0.md) (1 PR: #4779).
- Highlights: HUD native agent lines show the tracked subagent path (with `/root/` stripped and the segment suppressed when it duplicates the agent name) and a `turns:N` counter once the agent exceeds one turn (#4779).
- #4777 is the previous release PR for v0.27.1 and is excluded from this range. Closed PR #4781 ("release: v0.27.2") was superseded by this PR because #4779 is feature-bearing and requires a minor bump; no `release/v0.27.2` collateral was reused.

## Local gates

- `npm ci`: passed
- `npm run build`: passed
- `npm run lint`: passed (checked 966 files)
- `npm run check:no-unused`: passed
- `npm run verify:generated`: passed (plugin mirror 24 skill dirs, capabilities lock, prompt guidance, catalog)
- `npm run verify:native-agents`: passed (18 installable native agents, 32 setup prompt assets)
- `npm run build:runtime`: passed (built `omx-runtime` 0.28.0)
- `node dist/scripts/check-version-sync.js --tag v0.28.0`: passed (`package=0.28.0 workspace=0.28.0 tag=v0.28.0`)
- Targeted tests: passed (1061 pass, 0 fail, 0 skipped across 9 files) covering `hud/__tests__/render`, `hud/__tests__/state`, `hud/__tests__/index`, `subagents/__tests__/tracker`, `scripts/__tests__/codex-native-hook`, `cli/__tests__/version`, `cli/__tests__/version-sync-contract`, `utils/__tests__/version`, and `scripts/__tests__/generate-release-body`.
- `generate-release-body.js` validation with a temporary local tag `v0.28.0` (removed after validation): passed; generated body contained the expected title, Contributors section, and `v0.27.1...v0.28.0` Full Changelog line.
- `git diff --check`: passed.

## CI run IDs

- Dev CI for `6117a21b` (#4779): run `50693356049`, completed success.
- Release candidate CI: pending PR/first push CI for `release/v0.28.0`.

## Known gaps

- Full `npm test` not run locally; PR CI full suite must pass on the final release PR head before merging.
- Promotion still requires green `CI Status` on the final release PR head, merge to `main` with a two-parent merge commit pinned to the reviewed head, annotated tag `v0.28.0` triggering the Release workflow, dispatched CI npm publish success, and post-publication verification. Do not record publication until the GitHub release assets and npm readback are verified.