# Release readiness: v0.24.6

## Compare range

- Previous tag: `v0.24.5` (`d12ebbd1645979c9e530439559f993d01fa5cad5`), main release merged in #4664.
- Candidate: `release/0.24.6` from `main` `d12ebbd1645979c9e530439559f993d01fa5cad5`, which carries `dev` `1433d7b5d5e2031be8d04ebcb5f9aaa91048674f` via two-parent merge `d5b88c28534d02107142d3dfea5d4ca382d176d5` (includes #4665, #4667, #4669, and #4668).
- Range: `v0.24.5..release/0.24.6` (4 product PRs plus the dev merge and v0.24.6 release prep commit).
- Ancestry: `git merge-base --is-ancestor v0.24.5 HEAD` passed.
- Versioning: patch bump to `0.24.6` per owner directive 2026-12-16. Included PRs: #4665, #4667, #4669, #4668. All are fixes to existing guidance, HUD, and hook surfaces without a new configuration or CLI surface, so the bump is a patch.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.24.6.md](../release-notes-0.24.6.md) (4 PRs: #4665, #4667, #4669, #4668).
- Highlights: uninstall preserves CRLF line endings in surviving user AGENTS.md content when removing managed sections (#4665); setup `--dry-run --force` predicts the forced AGENTS.md conflict refresh and reports the backup warning/path (#4667); owned HUD watchers without a session id close when their leader pane exits (#4669); oversized `PostToolUse` hook payloads return `{}` in both native and plugin entrypoints without requesting a stop (#4668).
- #4664 is the previous release PR for v0.24.5 and is excluded from this range.

## Local gates

- `npm ci`: passed
- `npm run build`: passed
- `npm run lint`: passed (Biome checked 960 files; existing config deprecation notice only)
- `npm run check:no-unused`: passed
- `npm run verify:generated`: passed (plugin bundle, capabilities lock, prompt guidance, catalog docs)
- `npm run verify:native-agents`: passed (18 installable native agents and 32 setup prompt assets)
- `npm run build:runtime`: passed (built `omx-runtime` at 0.24.6)
- `node dist/scripts/check-version-sync.js --tag v0.24.6`: passed (`package=0.24.6 workspace=0.24.6 tag=v0.24.6`)
- Targeted tests: passed across `uninstall` (120), `setup-agents-overwrite` (70), `hud/watch-owner` (21), `codex-plugin-layout` (60), and `codex-native-hook` (716) (5 files, 987 tests).
- `generate-release-body.js` validation with a temporary local ref `v0.24.6` (removed after validation): passed; the template keeps all Highlights, the `## Contributors` section, and the correct `v0.24.5...v0.24.6` Full Changelog.
- `git diff --check`: passed.

## CI run IDs

- Dev CI for candidate `1433d7b5d5e2031be8d04ebcb5f9aaa91048674f`: [run 50022079216](https://github.com/Yeachan-Heo/oh-my-codex/actions/runs/50022079216), success.
- Release candidate CI: pending PR/first push CI for `release/0.24.6`.

## Known gaps

- Full `npm test` not run locally; dev CI passed on `1433d7b5d5e2031be8d04ebcb5f9aaa91048674f`.
- Promotion still requires green `CI Status` on the final release PR head, merge to `main`, tag-triggered release workflow success, dispatched CI npm publish success, and post-publication verification. Do not record publication until GitHub release and npm readback are verified.
