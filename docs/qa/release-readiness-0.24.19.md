# Release readiness: v0.24.19

## Compare range

- Previous tag: `v0.24.18` (`9120c92aff5b7686a3c2cac8697bf154fed41b3b`), main release merged in #4718.
- Candidate: `release/0.24.19` from `main` `9120c92aff5b7686a3c2cac8697bf154fed41b3b`, which carries `dev` `61cea9645fe67a477e2b4e1c53af4c27b7763ae3` via two-parent merge (includes #4719, #4720, #4721, and #4723).
- Range: `v0.24.18..release/0.24.19` (4 product PRs plus the dev merge and v0.24.19 release prep commit).
- Ancestry: `git merge-base --is-ancestor v0.24.18 HEAD` passed.
- Versioning: patch bump to `0.24.19` per owner directives 2026-12-16. Included PRs: #4719, #4720, #4721, #4723. All are fixes to guidance inspection, launch-time HUD split sizing, and Team review routing without a new configuration source, new CLI surface, or new file/section, so the bump is a patch.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.24.19.md](../release-notes-0.24.19.md) (4 PRs: #4719, #4720, #4721, #4723).
- Highlights: guidance inspection covers ownership baselines for Team worker inputs (#4719); inspect warns on unverified managed `AGENTS.md` edits without a baseline (#4720); launch-time HUD split is sized from active ultragoal/team/native-agent state (#4721); Team routes ordinary review and lint tasks to `code-reviewer` (#4723).
- #4718 is the previous release PR for v0.24.18 and is excluded from this range.

## Local gates

- `npm ci`: passed
- `npm run build`: passed
- `npm run lint`: passed
- `npm run check:no-unused`: passed
- `npm run verify:generated`: passed (plugin bundle, capabilities lock, prompt guidance, catalog docs)
- `npm run verify:native-agents`: passed (18 installable native agents, 32 setup prompt assets)
- `npm run build:runtime`: passed (built `omx-runtime` at 0.24.19)
- `node dist/scripts/check-version-sync.js --tag v0.24.19`: passed (`package=0.24.19 workspace=0.24.19 tag=v0.24.19`)
- Targeted tests: passed (546 pass, 0 fail) across `guidance`, `index`, `launch-fallback`, `role-router`, `orchestrator`, and `followup-planner`.
- `git diff --check`: passed.
- `git merge-base --is-ancestor v0.24.18 HEAD`: passed.

## CI run IDs

- Dev CI for candidate `61cea9645fe67a477e2b4e1c53af4c27b7763ae3`: green (run `50358165702` success).
- Release candidate CI: pending PR/first push CI for `release/0.24.19`.

## Known gaps

- Full `npm test` not run locally; dev CI passed on `61cea9645fe67a477e2b4e1c53af4c27b7763ae3` (run `50358165702`).
- Promotion still requires green `CI Status` on the final release PR head, merge to `main`, tag-triggered release workflow success, dispatched CI npm publish success, and post-publication verification. Do not record publication until GitHub release and npm readback are verified.
