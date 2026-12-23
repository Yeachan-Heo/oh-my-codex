# Release readiness: v0.24.8

## Compare range

- Previous tag: `v0.24.7` (`bfbb794d753e229e9eee8eae60cd79e896a66939`), main release merged in #4674.
- Candidate: `release/0.24.8` from `main` `bfbb794d753e229e9eee8eae60cd79e896a66939`, which carries `dev` `06152e3f214e7e7321a26fc95ef66cff7ccecb83` via two-parent merge (includes #4675, #4676, and #4677).
- Range: `v0.24.7..release/0.24.8` (3 product PRs plus the dev merge and v0.24.8 release prep commit).
- Ancestry: `git merge-base --is-ancestor v0.24.7 HEAD` passed.
- Versioning: patch bump to `0.24.8` per owner directive 2026-12-16. Included PRs: #4675, #4676, #4677. All are fixes to existing guidance, setup, and HUD surfaces without a new configuration or CLI surface, so the bump is a patch.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.24.8.md](../release-notes-0.24.8.md) (3 PRs: #4675, #4676, #4677).
- Highlights: setup refresh preserves an edited or moved external policy projection without an ownership baseline (#4675); AGENTS guidance merge removes detached OMX-owned model tables before wrapping generated guidance, preventing duplicate `OMX:MODELS` blocks (#4677); HUD owner liveness checks stay active when live panes are observed, reaping orphaned HUD watchers with a stale session owner (#4676).
- #4674 is the previous release PR for v0.24.7 and is excluded from this range.

## Local gates

- `npm ci`: passed
- `npm run build`: passed
- `npm run lint`: passed
- `npm run check:no-unused`: passed
- `npm run verify:generated`: passed (plugin bundle, capabilities lock, prompt guidance, catalog docs)
- `npm run verify:native-agents`: passed (18 installable native agents and 32 setup prompt assets)
- `npm run build:runtime`: passed (built `omx-runtime` at 0.24.8)
- `node dist/scripts/check-version-sync.js --tag v0.24.8`: passed (`package=0.24.8 workspace=0.24.8 tag=v0.24.8`)
- Targeted tests: passed across `setup-agents-overwrite`, `setup-user-policy-projection`, `hud/watch-owner`, and `utils/agents-md` (4 files, 143 tests).
- `generate-release-body.js` validation with a temporary local ref `v0.24.8` (removed after validation): passed; the template keeps all Highlights, the `## Contributors` section, and the correct `v0.24.7...v0.24.8` Full Changelog.
- `git diff --check`: passed.

## CI run IDs

- Dev CI for candidate `06152e3f214e7e7321a26fc95ef66cff7ccecb83`: [run 50094596486](https://github.com/Yeachan-Heo/oh-my-codex/actions/runs/50094596486), success (19 success / 10 skipped).
- Release candidate CI: pending PR/first push CI for `release/0.24.8`.

## Known gaps

- Full `npm test` not run locally; dev CI passed on `06152e3f214e7e7321a26fc95ef66cff7ccecb83`.
- Promotion still requires green `CI Status` on the final release PR head, merge to `main`, tag-triggered release workflow success, dispatched CI npm publish success, and post-publication verification. Do not record publication until GitHub release and npm readback are verified.
