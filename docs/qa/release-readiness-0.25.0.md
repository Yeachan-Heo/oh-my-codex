# Release readiness: v0.25.0

## Compare range

- Previous tag: `v0.24.20` (`e9b2ccb3ff5c57d694f0fcf5e2f9d0bdd9fea9a3`), main release merged in #4727.
- Candidate: `release/0.25.0` from `main` `e9b2ccb3ff5c57d694f0fcf5e2f9d0bdd9fea9a3`, which carries `dev` `6f3346863455fa403c274e39316b57c58a313878` via two-parent merge `2ef1eba7e4c7e01f70fb80849699fb58456908d0` (includes #4728, #4729, #4730, #4733, #4737, #4738, #4739).
- Range: `v0.24.20..release/0.25.0` (7 product PRs plus the dev merge and v0.25.0 release prep commit).
- Ancestry: `git merge-base --is-ancestor v0.24.20 HEAD` passed.
- Versioning: minor bump to `0.25.0` per owner directives 2026-12-16. Included PRs: #4728, #4729, #4730, #4733, #4737, #4738, #4739. #4733 adds a new user-facing capability (opt-in isolated state roots via the new `[omx.stateIsolation]` config section and standard launch root allocation plus CLI output), so the bump is minor even though a patch release was originally suggested; #4739 is test-only.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.25.0.md](../release-notes-0.25.0.md) (7 PRs: #4728, #4729, #4730, #4733, #4737, #4738, #4739).
- Highlights: opt-in isolated state roots for standard launches (#4733); detached launch HUD height follows the active roster (#4730); uninstall removes verified policy projections without a baseline (#4728); guidance inspect reports scope-mismatched baselines distinctly (#4729); Team/Ralph auto-discovery lists only installable agents while honoring explicit roles (#4738); public agent reference reasoning efforts match definitions (#4737).
- #4727 is the previous release PR for v0.24.20 and is excluded from this range.

## Local gates

- `npm ci`: passed
- `npm run build`: passed
- `npm run lint`: passed (Biome checked 963 files; existing config deprecation notice only)
- `npm run check:no-unused`: passed
- `npm run verify:generated`: passed (plugin bundle, capabilities lock, prompt guidance, catalog docs)
- `npm run verify:native-agents`: passed (18 installable native agents, 32 setup prompt assets)
- `npm run build:runtime`: passed (built `omx-runtime` at 0.25.0)
- `node dist/scripts/check-version-sync.js --tag v0.25.0`: passed (`package=0.25.0 workspace=0.25.0 tag=v0.25.0`)
- Targeted tests: passed (339 pass, 0 fail) across `launch-fallback`, `setup-user-policy-projection`, `guidance`, `team`, `detached-leader-teardown`, `state-isolation`, `docs-site-contract`, `role-router`, `followup-planner`, and `agents-md`.
- `generate-release-body.js` validation with a temporary local ref `v0.25.0` (removed after validation): passed.
- `git diff --check`: passed.
- `git merge-base --is-ancestor v0.24.20 HEAD`: passed.

## CI run IDs

- Dev CI for candidate `6f3346863455fa403c274e39316b57c58a313878`: green (run `50429995130` success, 20 success/9 skipped).
- Release candidate CI: pending PR/first push CI for `release/0.25.0`.

## Known gaps

- Full `npm test` not run locally; dev CI passed on `6f3346863455fa403c274e39316b57c58a313878` (run `50429995130`).
- Promotion still requires green `CI Status` on the final release PR head, merge to `main`, tag-triggered release workflow success, dispatched CI npm publish success, and post-publication verification. Do not record publication until GitHub release and npm readback are verified.
