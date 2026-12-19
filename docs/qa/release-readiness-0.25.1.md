# Release readiness: v0.25.1

## Compare range

- Previous tag: `v0.25.0` (`d7e141156972d294f216afdf5da9335e049bd03d`), main release merged in #4743.
- Candidate: `release/0.25.1` from `main` `d7e141156972d294f216afdf5da9335e049bd03d`, which carries `dev` `c57a42666e7365be28c42ef46eb9d62bcf7d7546` via two-parent merge `f6b4a81563906456e534288dca08de49ea957858` (includes #4740, #4741, #4742).
- Range: `v0.25.0..release/0.25.1` (3 product PRs plus the dev merge and v0.25.1 release prep commit).
- Ancestry: `git merge-base --is-ancestor v0.25.0 HEAD` passed.
- Versioning: patch bump to `0.25.1` per owner directives 2026-12-16. Included PRs: #4740, #4741, #4742. All three are fixes to doctor diagnostics, plugin AGENTS.md refresh, and HUD tmux hook registration without a new configuration source, new CLI surface, or new file/section, so the bump is a patch.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.25.1.md](../release-notes-0.25.1.md) (3 PRs: #4740, #4741, #4742).
- Highlights: doctor skips the legacy pristine check for verified external policy projections in wrapper-only AGENTS.md files (#4740); plugin-mode AGENTS.md defaults refresh updates only the managed region and preserves user wrappers (#4742); `omx hud --tmux` installs its resize hook on newly split HUD panes (#4741).
- #4743 is the previous release PR for v0.25.0 and is excluded from this range.

## Local gates

- `npm ci`: passed
- `npm run build`: passed
- `npm run lint`: passed (Biome checked 964 files; existing config deprecation notice only)
- `npm run check:no-unused`: passed
- `npm run verify:generated`: passed (plugin bundle, capabilities lock, prompt guidance, catalog docs)
- `npm run verify:native-agents`: passed (18 installable native agents, 32 setup prompt assets)
- `npm run build:runtime`: passed (built `omx-runtime` at 0.25.1)
- `node dist/scripts/check-version-sync.js --tag v0.25.1`: passed (`package=0.25.1 workspace=0.25.1 tag=v0.25.1`)
- Targeted tests: passed (474 pass, 0 fail) across `doctor-warning-copy`, `setup-agents-overwrite`, `setup-user-policy-projection`, `setup-refresh`, `setup-install-mode`, `hud-tmux-launch`, `index`, and `hud-tmux-injection`.
- `generate-release-body.js` validation with a temporary local ref `v0.25.1` (removed after validation): passed.
- `git diff --check`: passed.
- `git merge-base --is-ancestor v0.25.0 HEAD`: passed.

## CI run IDs

- Dev CI for candidate `c57a42666e7365be28c42ef46eb9d62bcf7d7546`: green (run `50437907342` success, 19 success/10 skipped).
- Release candidate CI: pending PR/first push CI for `release/0.25.1`.

## Known gaps

- Full `npm test` not run locally; dev CI passed on `c57a42666e7365be28c42ef46eb9d62bcf7d7546` (run `50437907342`).
- Promotion still requires green `CI Status` on the final release PR head, merge to `main`, tag-triggered release workflow success, dispatched CI npm publish success, and post-publication verification. Do not record publication until GitHub release and npm readback are verified.
