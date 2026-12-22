# Release readiness: v0.27.8

## Compare range

- Previous tag: `v0.27.7` (`7715a53f844a8dd2fe3f9b777540cd89cfe7cc76`), main release merged in #4798.
- Dev source: `135dceba57d49e802648430ab0e25bfeb6dd2e41` (1 PR: #4800).
- Candidate branch: `release/v0.27.8`, created from `origin/main` `7715a53f844a8dd2fe3f9b777540cd89cfe7cc76` and carrying `dev` via two-parent merge `63dad02ae76cecb9ee076782cd15f3e3f7a90338`.
- Versioning: patch bump to `0.27.8` per owner directives 2026-12-16 (decide version from actual change content, not conventional-commit prefix). Included PR: #4800. It fixes existing plugin-mode native session initialization for Paseo-managed Codex agents by extending the hosted-hook route with narrow process, transcript, and workspace verification; it adds no new user-facing capability, configuration source, CLI surface, data source, or workflow capability, so the bump is patch.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.27.8.md](../release-notes-0.27.8.md) (1 PR: #4800).
- Highlights: plugin-mode hook launcher recognizes a verified direct `codex app-server` child of `Paseo Daemon` on macOS and Linux, validates the Paseo agent ID, transcript, and workspace, and routes through the existing native session checks while the native handler keeps session ownership; troubleshooting guidance updated (#4800; fixes #4799).
- #4798 is the previous release PR for v0.27.7 and is excluded from this range.

## Local gates

- `npm ci`: passed.
- `npm run build`: passed.
- `npm run lint`: passed.
- `npm run check:no-unused`: passed.
- `npm run verify:generated`: passed.
- `npm run verify:native-agents`: passed.
- `npm run build:runtime`: passed (built `omx-runtime` at 0.27.8).
- `node dist/scripts/check-version-sync.js --tag v0.27.8`: passed (`package=0.27.8 workspace=0.27.8 tag=v0.27.8`).
- Targeted tests: passed (110 pass, 0 fail, 0 skipped across 8 files) covering `dist/cli/__tests__/codex-plugin-layout.test.js` (61), `dist/cli/__tests__/version.test.js` (1), `dist/cli/__tests__/version-sync-contract.test.js` (2), `dist/utils/__tests__/version.test.js` (6), `dist/scripts/__tests__/generate-release-body.test.js` (8), `dist/scripts/__tests__/native-hook-protocol.test.js` (21), `dist/cli/__tests__/native-hook-dispatch-contract.test.js` (1), and `dist/cli/__tests__/native-hook-claim-journal.test.js` (10).
- `git diff --check`: passed.
- `git merge-base --is-ancestor v0.27.7 HEAD`: passed.
- `git merge-base --is-ancestor origin/main HEAD`: passed.
- `git merge-base --is-ancestor origin/dev HEAD`: passed.

## CI run IDs

- Dev CI for `135dceba5` (#4800): run `51094006637`, status queued at the time of preparation; the release monitor waits for it before merging the release PR.
- Release candidate CI: pending on push of this release PR head; the merge gate requires green `CI Status` on the final release PR head.

## Known gaps

- Full `npm test` not run locally; PR CI full suite must pass on the final release PR head before merging.
- `dist/scripts/__tests__/codex-native-hook.test.js` did not complete within a 90-second local timeout; it is unchanged by this release and must pass in PR CI.
- `generate-release-body.js` tag-time validation was attempted locally and stopped with `unable to verify current tag ref for release compare: v0.27.8` because this lane must not create tags; the PR/full release workflow must validate the release body from the final `v0.27.8` tag.
- Promotion still requires green `CI Status` on the final release PR head, merge to `main` with a two-parent merge commit pinned to the reviewed head, annotated tag `v0.27.8` triggering the Release workflow, dispatched CI npm publish success, and post-publication verification. Do not record publication until the GitHub release assets and npm readback are verified.
