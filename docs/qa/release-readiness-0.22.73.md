# Release readiness: v0.22.73

## Compare range

- Previous tag: `v0.22.72` (`3b2333c0974337c3e4307034053a630654e3b71c`), main release merged in #4610.
- Candidate: `release/0.22.73` from `main` `3b2333c0974337c3e4307034053a630654e3b71c`, with a two-parent merge of `dev` `356d4819923457cb483e332262a96b06c94fe87a` (includes #4612 and #4613).
- Range: `v0.22.72..release/0.22.73` (2 merged PRs plus the dev merge and release prep commits).
- Ancestry: `git merge-base --is-ancestor v0.22.72 HEAD` passed.
- Versioning: patch bump to `0.22.73` follows the repository precedent of v0.22.69 through v0.22.72 and earlier 0.22.x releases; repository release docs do not require a minor bump.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.22.73.md](../release-notes-0.22.73.md) (2 PRs: #4612, #4613).
- Highlights: HUD authority state follows the selected state root for owner/cooldown/lock files, state fingerprints, and watcher idle checks (#4612); AGENTS.md ownership checks recognize versioned generated files from stable machine markers and matching versioned baselines while preserving the legacy English heading contract (#4613).
- #4610 is the previous release PR for v0.22.72 and is excluded from this range.

## Local gates

- `npm ci`: passed
- `npm run build`: passed
- `npm run lint`: passed (Biome checked 957 files; existing config deprecation notice only)
- `npm run check:no-unused`: passed
- `npm run verify:generated`: passed (plugin bundle, capabilities lock, prompt guidance, catalog docs)
- `npm run verify:native-agents`: passed (18 installable native agents and 32 setup prompt assets)
- `npm run build:runtime`: passed (built `omx-runtime` at 0.22.73)
- `node dist/scripts/check-version-sync.js`: passed (`package=0.22.73 workspace=0.22.73`)
- Targeted tests: passed across HUD `authority`, `agents-md`, `team-mode-agents-template-3699`, `setup-agents-overwrite`, `doctor-artifact-ownership`, `doctor-team`, and `setup-hooks-shared-ownership`; `npm run test:plugin-boundaries:compiled` passed.
- `generate-release-body.js` validation with a temporary local ref `v0.22.73` (removed after validation): passed; the template keeps all Highlights, the `## Contributors` section, and the correct `v0.22.72...v0.22.73` Full Changelog.
- `git diff --check`: passed.

## CI run IDs

- Dev CI for candidate `356d4819923457cb483e332262a96b06c94fe87a`: [run 49775440888](https://github.com/Yeachan-Heo/oh-my-codex/actions/runs/49775440888), success.
- Release candidate CI: pending PR/first push CI for `release/0.22.73`.

## Known gaps

- Full `npm test` was not run locally; dev CI passed on `356d4819923457cb483e332262a96b06c94fe87a`.
- Promotion still requires green `CI Status` on the final release PR head, merge to `main`, tag-triggered release workflow success, and post-publication verification. Do not record publication until GitHub release and npm readback are verified.
