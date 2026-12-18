# Release readiness: v0.24.13

## Compare range

- Previous tag: `v0.24.12` (`dfa7bcdfcea7ebd38064c3452c8aa85ee727f7d9`), main release merged in #4694.
- Candidate: `release/0.24.13` from `main` `dfa7bcdfcea7ebd38064c3452c8aa85ee727f7d9`, which carries `dev` `229247bc868f2de7fdf06f80df6679b0533e19b0` via two-parent merge (includes #4695, #4696, and #4697).
- Range: `v0.24.12..release/0.24.13` (3 product PRs plus the dev merge and v0.24.13 release prep commit).
- Ancestry: `git merge-base --is-ancestor v0.24.12 HEAD` passed.
- Versioning: patch bump to `0.24.13` per owner directive 2026-12-16. Included PRs: #4695, #4696, #4697. All are fixes to existing AGENTS.md guidance refresh and HUD metrics surfaces without a new configuration or CLI surface, so the bump is a patch.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.24.13.md](../release-notes-0.24.13.md) (3 PRs: #4695, #4696, #4697).
- Highlights: AGENTS.md setup refresh preserves inline policy block bytes and placement (#4695); model table refresh ignores fenced, indented, and inline marker examples (#4696); HUD metrics reader and notify-hook writer use the selected OMX root (#4697).
- #4694 is the previous release PR for v0.24.12 and is excluded from this range.

## Local gates

- `npm ci`: passed
- `npm run build`: passed
- `npm run lint`: passed
- `npm run check:no-unused`: passed
- `npm run verify:generated`: passed (plugin bundle, capabilities lock, prompt guidance, catalog docs)
- `npm run verify:native-agents`: passed (18 installable native agents, 32 setup prompt assets)
- `npm run build:runtime`: passed (built `omx-runtime` at 0.24.13)
- `node dist/scripts/check-version-sync.js --tag v0.24.13`: passed (`package=0.24.13 workspace=0.24.13 tag=v0.24.13`)
- Targeted tests: passed across `agents-md`, `agents-model-table`, `setup-agents-overwrite`, `hud/state`, and `notify-hook-session-scope` (5 files, 252 tests).
- `generate-release-body.js` validation with a temporary local tag `v0.24.13` (removed after validation): passed; the template keeps all Highlights, the `## Contributors` section, and the correct `v0.24.12...v0.24.13` Full Changelog.
- `git diff --check`: passed.
- `git merge-base --is-ancestor v0.24.12 HEAD`: passed.

## CI run IDs

- Dev CI for candidate `229247bc868f2de7fdf06f80df6679b0533e19b0`: green (20 success / 10 skipped) per release handoff.
- Release candidate CI: pending PR/first push CI for `release/0.24.13`.

## Known gaps

- Full `npm test` not run locally; dev CI passed on `229247bc868f2de7fdf06f80df6679b0533e19b0`.
- Promotion still requires green `CI Status` on the final release PR head, merge to `main`, tag-triggered release workflow success, dispatched CI npm publish success, and post-publication verification. Do not record publication until GitHub release and npm readback are verified.
