# Release readiness: v0.25.2

## Compare range

- Previous tag: `v0.25.1` (`39b219fab8d711dd2f4fa1aa196367f8b6f1fec3`), main release merged in #4744.
- Candidate: `release/0.25.2` from `main` `39b219fab8d711dd2f4fa1aa196367f8b6f1fec3`, which carries `dev` `a8109b5ebf008c8bba14d4f52ed194ade1719ac0` via two-parent merge `897f9a7c3533223fb3a80c8350b96d373112c932` (includes #4745, #4746, #4747).
- Range: `v0.25.1..release/0.25.2` (3 product PRs plus the dev merge and v0.25.2 release prep commit).
- Ancestry: `git merge-base --is-ancestor v0.25.1 HEAD` passed.
- Versioning: patch bump to `0.25.2` per owner directives 2026-12-16. Included PRs: #4745, #4746, #4747. #4746 and #4747 are fixes to setup refresh and HUD tmux focus without a new configuration source or CLI behavior, and #4745 is a documentation/research measurement script adding no runtime, CLI, dependency, or user-facing capability, so the bump is a patch.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.25.2.md](../release-notes-0.25.2.md) (3 PRs: #4745, #4746, #4747).
- Highlights: legacy setup refreshes generated Team guidance when Team mode is enabled (#4746); `omx hud --tmux` keeps leader focus by creating its HUD split detached (#4747); offline progressive AGENTS.md measurement script and baseline results are added without runtime changes (#4745).
- #4744 is the previous release PR for v0.25.1 and is excluded from this range.

## Local gates

- `npm ci`: passed
- `npm run build`: passed
- `npm run lint`: passed (Biome checked 965 files; existing config deprecation notice only)
- `npm run check:no-unused`: passed
- `npm run verify:generated`: passed (plugin bundle, capabilities lock, prompt guidance, catalog docs)
- `npm run verify:native-agents`: passed (18 installable native agents, 32 setup prompt assets)
- `npm run build:runtime`: passed (built `omx-runtime` at 0.25.2)
- `node dist/scripts/check-version-sync.js --tag v0.25.2`: passed (`package=0.25.2 workspace=0.25.2 tag=v0.25.2`)
- Targeted tests: passed (862 pass, 0 fail) across `progressive-guidance-measure`, `setup-agents-overwrite`, `setup-refresh`, `setup-user-policy-projection`, `setup-install-mode`, `setup-scope`, `doctor-warning-copy`, `hud-tmux-launch`, `hud-tmux-injection`, and `index`.
- `generate-release-body.js` validation with a temporary local ref `v0.25.2` (removed after validation): passed.
- `git diff --check`: passed.
- `git merge-base --is-ancestor v0.25.1 HEAD`: passed.

## CI run IDs

- Dev CI for candidate `a8109b5ebf008c8bba14d4f52ed194ade1719ac0`: green (run `50459294926` success, 19 success/10 skipped).
- Release candidate CI: pending PR/first push CI for `release/0.25.2`.

## Known gaps

- Full `npm test` not run locally; dev CI passed on `a8109b5ebf008c8bba14d4f52ed194ade1719ac0` (run `50459294926`).
- Promotion still requires green `CI Status` on the final release PR head, merge to `main`, tag-triggered release workflow success, dispatched CI npm publish success, and post-publication verification. Do not record publication until GitHub release and npm readback are verified.
