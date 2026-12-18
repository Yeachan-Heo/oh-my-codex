# Release readiness: v0.24.17

## Compare range

- Previous tag: `v0.24.16` (`d5dcc40b58bb2ebcf0d1a5dc7e9c88669bde7822`), main release merged in #4710.
- Candidate: `release/0.24.17` from `main` `d5dcc40b58bb2ebcf0d1a5dc7e9c88669bde7822`, which carries `dev` `4320a30169d04a36dd1ef24df318dfe9f1477b4a` via two-parent merge (includes #4711, #4712, and #4713).
- Range: `v0.24.16..release/0.24.17` (3 product PRs plus the dev merge and v0.24.17 release prep commit).
- Ancestry: `git merge-base --is-ancestor v0.24.16 HEAD` passed.
- Versioning: patch bump to `0.24.17` per owner directives 2026-12-16. Included PRs: #4711, #4712, #4713. All are fixes to existing HUD watch ownership, setup legacy AGENTS.md refresh, and guidance inspect behavior without a new configuration source, new CLI surface, or new file/section, so the bump is a patch.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.24.17.md](../release-notes-0.24.17.md) (3 PRs: #4711, #4712, #4713).
- Highlights: HUD watch ownership resolves verified session aliases and keeps reused same-leader HUD panes alive (#4711); setup refresh recognizes pristine legacy `AGENTS.md` without an ownership baseline and refreshes across legacy, plugin-default, and plugin-merge paths (#4712); model-table-only legacy `AGENTS.md` files preserve local edits and report `legacy-guidance-unverified` in `omx guidance inspect` (#4713).
- #4710 is the previous release PR for v0.24.16 and is excluded from this range.

## Local gates

- `npm ci`: passed
- `npm run build`: passed
- `npm run lint`: passed
- `npm run check:no-unused`: passed
- `npm run verify:generated`: passed (plugin bundle, capabilities lock, prompt guidance, catalog docs)
- `npm run verify:native-agents`: passed (18 installable native agents, 32 setup prompt assets)
- `npm run build:runtime`: passed (built `omx-runtime` at 0.24.17)
- `node dist/scripts/check-version-sync.js --tag v0.24.17`: passed (`package=0.24.17 workspace=0.24.17 tag=v0.24.17`)
- Targeted tests: passed (496 pass, 0 fail) across `watch-alias-owner`, `agents-md`, `guidance`, `setup-agents-overwrite`, `setup-scope`, `doctor-warning-copy`, `reconcile`, `uninstall`, and `setup-user-policy-projection`.
- `git diff --check`: passed.
- `git merge-base --is-ancestor v0.24.16 HEAD`: passed.

## CI run IDs

- Dev CI for candidate `4320a30169d04a36dd1ef24df318dfe9f1477b4a`: green per release handoff.
- Release candidate CI: pending PR/first push CI for `release/0.24.17`.

## Known gaps

- Full `npm test` not run locally; dev CI passed on `4320a30169d04a36dd1ef24df318dfe9f1477b4a`.
- Promotion still requires green `CI Status` on the final release PR head, merge to `main`, tag-triggered release workflow success, dispatched CI npm publish success, and post-publication verification. Do not record publication until GitHub release and npm readback are verified.
