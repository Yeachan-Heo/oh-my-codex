# Release readiness: v0.24.15

## Compare range

- Previous tag: `v0.24.14` (`69116ea5b7791b6cd6cff3fe29db13a55aa696a1`), main release merged in #4702.
- Candidate: `release/0.24.15` from `main` `69116ea5b7791b6cd6cff3fe29db13a55aa696a1`, which carries `dev` `5719742142e56b9df05ec2872237f8d76705a296` via two-parent merge (includes #4703, #4704, and #4705).
- Range: `v0.24.14..release/0.24.15` (3 product PRs plus the dev merge and v0.24.15 release prep commit).
- Ancestry: `git merge-base --is-ancestor v0.24.14 HEAD` passed.
- Versioning: patch bump to `0.24.15` per owner directive 2026-12-16. Included PRs: #4703, #4704, #4705. All are fixes to existing HUD pane ownership parsing, guidance inspection warning behavior, and doctor legacy AGENTS.md diagnostics without a new configuration or CLI surface, so the bump is a patch.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.24.15.md](../release-notes-0.24.15.md) (3 PRs: #4703, #4704, #4705).
- Highlights: Windows PowerShell owned HUD panes with empty leader metadata are normalized to missing and reaped on reconcile (#4703); `omx guidance inspect` warns `policy-projection-unverified` for baseline-less external policy projections that differ from their source (#4704); `omx doctor` warns on recordless legacy `AGENTS.md` edits without an ownership baseline and setup refresh classifies them `unverified-legacy` (#4705).
- #4702 is the previous release PR for v0.24.14 and is excluded from this range.

## Local gates

- `npm ci`: passed
- `npm run build`: passed
- `npm run lint`: passed
- `npm run check:no-unused`: passed
- `npm run verify:generated`: passed (plugin bundle, capabilities lock, prompt guidance, catalog docs)
- `npm run verify:native-agents`: passed (18 installable native agents, 32 setup prompt assets)
- `npm run build:runtime`: passed (built `omx-runtime` at 0.24.15)
- `node dist/scripts/check-version-sync.js --tag v0.24.15`: passed (`package=0.24.15 workspace=0.24.15 tag=v0.24.15`)
- Targeted tests: passed (487 pass, 0 fail) across `guidance`, `tmux`, `reconcile`, `doctor-warning-copy`, `agents-md`, `uninstall`, `setup-scope`, and `setup-user-policy-projection`.
- `git diff --check`: passed.
- `git merge-base --is-ancestor v0.24.14 HEAD`: passed.

## CI run IDs

- Dev CI for candidate `5719742142e56b9df05ec2872237f8d76705a296`: green (21 success / 9 skipped) per release handoff.
- Release candidate CI: pending PR/first push CI for `release/0.24.15`.

## Known gaps

- Full `npm test` not run locally; dev CI passed on `5719742142e56b9df05ec2872237f8d76705a296`.
- Promotion still requires green `CI Status` on the final release PR head, merge to `main`, tag-triggered release workflow success, dispatched CI npm publish success, and post-publication verification. Do not record publication until GitHub release and npm readback are verified.
