# Release readiness: v0.24.4

## Compare range

- Previous tag: `v0.24.3` (`e931112f3288ce546fcf24a98b3fe8cbf5feed3b`), main release merged in #4653.
- Candidate: `release/0.24.4` from `main` `e931112f3288ce546fcf24a98b3fe8cbf5feed3b`, which carries `dev` `8f324e88622212a21feb577747810d5347ffd9cb` via two-parent merge `675e183c646c7d8050ce6022fc933385cd960b57` (includes #4601, #4654, #4655, #4656, #4657, #4658, and #4659).
- Range: `v0.24.3..release/0.24.4` (7 product PRs plus the dev merge and v0.24.4 release prep commit).
- Ancestry: `git merge-base --is-ancestor v0.24.3 HEAD` passed.
- Versioning: patch bump to `0.24.4` per owner directive 2026-12-16. Included PRs: #4601, #4654, #4655, #4656, #4657, #4658, #4659. All are user-facing fixes without a new capability surface, so the bump is a patch.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.24.4.md](../release-notes-0.24.4.md) (7 PRs: #4601, #4654, #4655, #4656, #4657, #4658, #4659).
- Highlights: tmux literal sends preserve trailing `;` and option-safe payloads (#4601); notify fallback watcher reads state from the selected team/state root (#4654); setup detects local edits in legacy managed AGENTS.md blocks before refresh (#4655); external policy sources with live OMX delimiters are rejected without echoing policy text (#4656); unverifiable external policy sources fail clearly with the source path (#4657); legacy baseline comparison ignores user policy block placement (#4658); session-less same-leader HUD panes are reaped before recreate (#4659).
- #4653 is the previous release PR for v0.24.3 and is excluded from this range.

## Local gates

- `npm ci`: passed
- `npm run build`: passed
- `npm run lint`: passed (Biome checked 960 files; existing config deprecation notice only)
- `npm run check:no-unused`: passed
- `npm run verify:generated`: passed (plugin bundle, capabilities lock, prompt guidance, catalog docs)
- `npm run verify:native-agents`: passed (18 installable native agents and 32 setup prompt assets)
- `npm run build:runtime`: passed (built `omx-runtime` at 0.24.4)
- `node dist/scripts/check-version-sync.js --tag v0.24.4`: passed (`package=0.24.4 workspace=0.24.4 tag=v0.24.4`)
- Targeted tests: passed across `setup-agents-overwrite`, `setup-user-policy-projection`, `guidance`, `agents-md`, `notify-fallback-watcher`, `reconcile`, and `tmux-composer` (7 files, 286 tests).
- `generate-release-body.js` validation with a temporary local ref `v0.24.4` (removed after validation): passed; the template keeps all Highlights, the `## Contributors` section, and the correct `v0.24.3...v0.24.4` Full Changelog.
- `git diff --check`: passed.

## CI run IDs

- Dev CI for candidate `8f324e88622212a21feb577747810d5347ffd9cb`: [run 49982385349](https://github.com/Yeachan-Heo/oh-my-codex/actions/runs/49982385349), success.
- Release candidate CI: pending PR/first push CI for `release/0.24.4`.

## Known gaps

- Full `npm test` not run locally; dev CI passed on `8f324e88622212a21feb577747810d5347ffd9cb`.
- Promotion still requires green `CI Status` on the final release PR head, merge to `main`, tag-triggered release workflow success, dispatched CI npm publish success, and post-publication verification. Do not record publication until GitHub release and npm readback are verified.
