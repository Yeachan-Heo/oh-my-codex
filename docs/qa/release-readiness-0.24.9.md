# Release readiness: v0.24.9

## Compare range

- Previous tag: `v0.24.8` (`fed9341cb3c6ab9ab759cb063e8c2207c0707822`), main release merged in #4678.
- Candidate: `release/0.24.9` from `main` `fed9341cb3c6ab9ab759cb063e8c2207c0707822`, which carries `dev` `1f734d77078b0dfbbc69070ea60e6e4856819497` via two-parent merge (includes #4679, #4680, and #4681).
- Range: `v0.24.8..release/0.24.9` (3 product PRs plus the dev merge and v0.24.9 release prep commit).
- Ancestry: `git merge-base --is-ancestor v0.24.8 HEAD` passed.
- Versioning: patch bump to `0.24.9` per owner directive 2026-12-16. Included PRs: #4679, #4680, #4681. All are fixes to existing setup, AGENTS guidance, and HUD reconciliation surfaces without a new configuration or CLI surface, so the bump is a patch.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.24.9.md](../release-notes-0.24.9.md) (3 PRs: #4679, #4680, #4681).
- Highlights: setup rechecks AGENTS.md file identity before backup or replacement and preserves a file created after planning (#4679); repeated Team-enabled legacy setup refresh preserves inline `USER:OMX:POLICY` blocks and records the matching ownership baseline hash (#4680); HUD reconciliation expands verified session aliases from the canonical session binding during reconcile repair, preserving same-leader HUD panes tagged with a verified native Codex alias (#4681).
- #4678 is the previous release PR for v0.24.8 and is excluded from this range.

## Local gates

- `npm ci`: passed
- `npm run build`: passed
- `npm run lint`: passed
- `npm run check:no-unused`: passed
- `npm run verify:generated`: passed (plugin bundle, capabilities lock, prompt guidance, catalog docs)
- `npm run verify:native-agents`: passed (18 installable native agents and 32 setup prompt assets)
- `npm run build:runtime`: passed (built `omx-runtime` at 0.24.9)
- `node dist/scripts/check-version-sync.js --tag v0.24.9`: passed (`package=0.24.9 workspace=0.24.9 tag=v0.24.9`)
- Targeted tests: passed across `setup-agents-overwrite`, `setup-user-policy-projection`, `setup-refresh`, `guidance`, `uninstall`, `hud/reconcile`, `hud/index`, and `hud/watch-owner` (8 files, 409 tests).
- `generate-release-body.js` validation with a temporary local ref `v0.24.9` (removed after validation): passed; the template keeps all Highlights, the `## Contributors` section, and the correct `v0.24.8...v0.24.9` Full Changelog.
- `git diff --check`: passed.

## CI run IDs

- Dev CI for candidate `1f734d77078b0dfbbc69070ea60e6e4856819497`: [run 50126770557](https://github.com/Yeachan-Heo/oh-my-codex/actions/runs/50126770557), success (19 success / 10 skipped). Dev merge close run [50126770447](https://github.com/Yeachan-Heo/oh-my-codex/actions/runs/50126770447), success.
- Release candidate CI: pending PR/first push CI for `release/0.24.9`.

## Known gaps

- Full `npm test` not run locally; dev CI passed on `1f734d77078b0dfbbc69070ea60e6e4856819497`.
- Promotion still requires green `CI Status` on the final release PR head, merge to `main`, tag-triggered release workflow success, dispatched CI npm publish success, and post-publication verification. Do not record publication until GitHub release and npm readback are verified.
