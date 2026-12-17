# Release readiness: v0.24.5

## Compare range

- Previous tag: `v0.24.4` (`956dc5577165b7ae6a5297911e7b6036bc346bc8`), main release merged in #4661.
- Candidate: `release/0.24.5` from `main` `956dc5577165b7ae6a5297911e7b6036bc346bc8`, which carries `dev` `c45f2f6a8c6c12761a50e1c4902e0d3c6fc425f7` via two-parent merge `84a904cea55df41396ff7c3fcd45f8918c0119c1` (includes #4660, #4662, and #4663).
- Range: `v0.24.4..release/0.24.5` (3 product PRs plus the dev merge and v0.24.5 release prep commit).
- Ancestry: `git merge-base --is-ancestor v0.24.4 HEAD` passed.
- Versioning: patch bump to `0.24.5` per owner directive 2026-12-16. Included PRs: #4660, #4662, #4663. All are user-facing fixes without a new capability surface, so the bump is a patch.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.24.5.md](../release-notes-0.24.5.md) (3 PRs: #4660, #4662, #4663).
- Highlights: uninstall preserves the `agents-guidance.json` AGENTS.md baseline when purging the `.omx/` cache directory (#4660); merging AGENTS guidance preserves CRLF user text (#4662); HUD pane owner parsing strips the exact generated bash/zsh rc-source wrapper emitted with `OMX_TMUX_SOURCE_SHELL_RC=1`, including nested shell `-c` arguments (#4663).
- #4661 is the previous release PR for v0.24.4 and is excluded from this range.

## Local gates

- `npm ci`: passed
- `npm run build`: passed
- `npm run lint`: passed (Biome checked 960 files; existing config deprecation notice only)
- `npm run check:no-unused`: passed
- `npm run verify:generated`: passed (plugin bundle, capabilities lock, prompt guidance, catalog docs)
- `npm run verify:native-agents`: passed (18 installable native agents and 32 setup prompt assets)
- `npm run build:runtime`: passed (built `omx-runtime` at 0.24.5)
- `node dist/scripts/check-version-sync.js --tag v0.24.5`: passed (`package=0.24.5 workspace=0.24.5 tag=v0.24.5`)
- Targeted tests: passed across `uninstall`, `cli/index`, `setup-agents-overwrite`, `agents-md`, and `hud/tmux` (5 files, 714 tests).
- `generate-release-body.js` validation with a temporary local ref `v0.24.5` (removed after validation): passed; the template keeps all Highlights, the `## Contributors` section, and the correct `v0.24.4...v0.24.5` Full Changelog.
- `git diff --check`: passed.

## CI run IDs

- Dev CI for candidate `c45f2f6a8c6c12761a50e1c4902e0d3c6fc425f7`: [run 49997388625](https://github.com/Yeachan-Heo/oh-my-codex/actions/runs/49997388625), success.
- Release candidate CI: pending PR/first push CI for `release/0.24.5`.

## Known gaps

- Full `npm test` not run locally; dev CI passed on `c45f2f6a8c6c12761a50e1c4902e0d3c6fc425f7`.
- Promotion still requires green `CI Status` on the final release PR head, merge to `main`, tag-triggered release workflow success, dispatched CI npm publish success, and post-publication verification. Do not record publication until GitHub release and npm readback are verified.
