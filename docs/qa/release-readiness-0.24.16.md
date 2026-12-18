# Release readiness: v0.24.16

## Compare range

- Previous tag: `v0.24.15` (`ed2aa2917fb214a9b95659a3bb2cf222fe357b40`), main release merged in #4706.
- Candidate: `release/0.24.16` from `main` `ed2aa2917fb214a9b95659a3bb2cf222fe357b40`, which carries `dev` `015ef545d9fa500d171193d504bd8dd0d5243c2b` via two-parent merge (includes #4707, #4708, and #4709).
- Range: `v0.24.15..release/0.24.16` (3 product PRs plus the dev merge and v0.24.16 release prep commit).
- Ancestry: `git merge-base --is-ancestor v0.24.15 HEAD` passed.
- Versioning: patch bump to `0.24.16` per owner directive 2026-12-16. Included PRs: #4707, #4708, #4709. All are fixes to existing guidance inspection warning behavior, setup conflict diagnostics, and notify-hook log path selection without a new configuration or CLI surface, so the bump is a patch.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.24.16.md](../release-notes-0.24.16.md) (3 PRs: #4707, #4708, #4709).
- Highlights: `omx guidance inspect` warns `legacy-guidance-unverified` for baseline-less legacy generated `AGENTS.md` edits (#4707); setup refresh preserves the conflict plan and reports the actual reason for `invalid-record`, `scope-mismatch`, and `unverified-projection` conflicts (#4708); notify-hook logs resolve through `omxLogsDir(cwd)` so isolated sessions keep logs under the selected state root (#4709).
- #4706 is the previous release PR for v0.24.15 and is excluded from this range.

## Local gates

- `npm ci`: passed
- `npm run build`: passed
- `npm run lint`: passed
- `npm run check:no-unused`: passed
- `npm run verify:generated`: passed (plugin bundle, capabilities lock, prompt guidance, catalog docs)
- `npm run verify:native-agents`: passed (18 installable native agents, 32 setup prompt assets)
- `npm run build:runtime`: passed (built `omx-runtime` at 0.24.16)
- `node dist/scripts/check-version-sync.js --tag v0.24.16`: passed (`package=0.24.16 workspace=0.24.16 tag=v0.24.16`)
- Targeted tests: passed (588 pass, 0 fail) across `guidance`, `setup-agents-overwrite`, `notify-hook-session-scope`, `setup-scope`, `doctor-warning-copy`, `tmux`, `reconcile`, `agents-md`, `uninstall`, and `setup-user-policy-projection`.
- `git diff --check`: passed.
- `git merge-base --is-ancestor v0.24.15 HEAD`: passed.

## CI run IDs

- Dev CI for candidate `015ef545d9fa500d171193d504bd8dd0d5243c2b`: green per release handoff.
- Release candidate CI: pending PR/first push CI for `release/0.24.16`.

## Known gaps

- Full `npm test` not run locally; dev CI passed on `015ef545d9fa500d171193d504bd8dd0d5243c2b`.
- Promotion still requires green `CI Status` on the final release PR head, merge to `main`, tag-triggered release workflow success, dispatched CI npm publish success, and post-publication verification. Do not record publication until GitHub release and npm readback are verified.
