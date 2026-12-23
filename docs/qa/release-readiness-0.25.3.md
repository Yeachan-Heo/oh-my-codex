# Release readiness: v0.25.3

## Compare range

- Previous tag: `v0.25.2` (`842a2c7d82aace8d6719d8257b39b283ef2f8d6f`), main release merged in #4748.
- Candidate: `release/0.25.3` from `main` `842a2c7d82aace8d6719d8257b39b283ef2f8d6f`, which carries `dev` `fd0d43b6c8304fb05883005244d46ee521cd8e68` via two-parent merge `8646ed8061d855c8a6bc4007c3c1dc19d073dda6` (includes #4749, #4750, #4751, #4754, #4755).
- Range: `v0.25.2..release/v0.25.3` (5 product PRs plus the dev merge and v0.25.3 release prep commit).
- Ancestry: `git merge-base --is-ancestor v0.25.2 HEAD` passed.
- Versioning: patch bump to `0.25.3` per owner directives 2026-12-16. Included PRs: #4749, #4750, #4751, #4754, #4755. All five are fixes or test-only changes to plugin-mode setup refresh, HUD resize-hook ownership, Ralph end-of-options parsing, and platform test fixtures, with no new configuration source, CLI surface, dependency, or user-facing capability, so the bump is a patch.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.25.3.md](../release-notes-0.25.3.md) (5 PRs: #4749, #4750, #4751, #4754, #4755).
- Highlights: plugin-mode defaults refresh preserves user wrappers around standalone owned model tables and verified external policy projections (#4749, #4751); `omx hud --tmux` registers resize hooks for verified session aliases in new-split and reuse paths (#4750); `omx ralph` honors the standalone `--` end-of-options marker (#4754); macOS watcher, doctor, and HUD test fixtures updated (#4755).
- #4748 is the previous release PR for v0.25.2 and is excluded from this range.

## Local gates

- `npm ci`: passed
- `npm run build`: passed
- `npm run lint`: passed
- `npm run check:no-unused`: passed
- `npm run verify:generated`: passed
- `npm run verify:native-agents`: passed
- `npm run build:runtime`: passed (built `omx-runtime` at 0.25.3)
- `node dist/scripts/check-version-sync.js --tag v0.25.3`: passed (`package=0.25.3 workspace=0.25.3 tag=v0.25.3`)
- Targeted tests: passed (669 pass, 0 fail) across `doctor-warning-copy`, `ralph`, `ralph-prd-smoke`, `setup-agents-overwrite`, `setup-install-mode`, `setup-refresh`, `setup-scope`, `setup-user-policy-projection`, `version`, `version-sync-contract`, `watcher-teardown`, `doctor-contract`, `hud-tmux-injection`, `hud-tmux-launch`, `hud/index`, `hud/state`, `generate-release-body`, `dep-versions`, and `utils/version`.
- `generate-release-body.js` validation with a temporary local ref `v0.25.3` (removed after validation): passed.
- `git diff --check`: passed.
- `git merge-base --is-ancestor v0.25.2 HEAD`: passed.

## CI run IDs

- Dev CI for candidate `fd0d43b6c8304fb05883005244d46ee521cd8e68`: green (run `50492638428` success).
- Release candidate CI: pending PR/first push CI for `release/0.25.3`.

## Known gaps

- Full `npm test` not run locally; dev CI passed on `fd0d43b6c8304fb05883005244d46ee521cd8e68` (run `50492638428`) and targeted release gates passed locally.
- Promotion still requires green `CI Status` on the final release PR head, merge to `main` with a two-parent merge commit, annotated tag `v0.25.3` triggering the Release workflow, dispatched CI npm publish success, and post-publication verification. Do not record publication until the GitHub release (65 assets) and npm readback are verified.
