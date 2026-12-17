# Release readiness: v0.24.10

## Compare range

- Previous tag: `v0.24.9` (`e0c6da71e8033e8e7aa21f28791f198cdbfec940`), main release merged in #4682.
- Candidate: `release/0.24.10` from `main` `e0c6da71e8033e8e7aa21f28791f198cdbfec940`, which carries `dev` `b4190e4d4ce309432e8b4c9d7f9c58c0a2078d81` via two-parent merge (includes #4684, #4685, and #4683).
- Range: `v0.24.9..release/0.24.10` (3 product PRs plus the dev merge and v0.24.10 release prep commit).
- Ancestry: `git merge-base --is-ancestor v0.24.9 HEAD` passed.
- Versioning: patch bump to `0.24.10` per owner directive 2026-12-16. Included PRs: #4684, #4685, #4683. All are fixes to existing AGENTS guidance digest/normalization and HUD launch surfaces without a new configuration or CLI surface, so the bump is a patch.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.24.10.md](../release-notes-0.24.10.md) (3 PRs: #4684, #4685, #4683).
- Highlights: managed AGENTS section digests strip only the structural marker line ending so whitespace edits inside managed sections stay in the digest (#4684); guidance baseline normalization slices the managed body and rebases model table regions before normalizing legacy model cells (#4685); HUD launch expands verified session aliases from the canonical session binding so a healthy same-leader HUD tagged with a verified native Codex alias is reused instead of reaped (#4683).
- #4682 is the previous release PR for v0.24.9 and is excluded from this range.

## Local gates

- `npm ci`: passed
- `npm run build`: passed
- `npm run lint`: passed
- `npm run check:no-unused`: passed
- `npm run verify:generated`: passed (plugin bundle, capabilities lock, prompt guidance, catalog docs)
- `npm run verify:native-agents`: passed
- `npm run build:runtime`: passed (built `omx-runtime` at 0.24.10)
- `node dist/scripts/check-version-sync.js --tag v0.24.10`: passed
- Targeted tests: passed across `agents-md`, `hud/index`, and `hud/reconcile` (3 files, 152 tests).
- `generate-release-body.js` validation with a temporary local tag `v0.24.10` (removed after validation): passed; the template keeps all Highlights, the `## Contributors` section, and the correct `v0.24.9...v0.24.10` Full Changelog.
- `git diff --check`: passed.

## CI run IDs

- Dev CI for candidate `b4190e4d4ce309432e8b4c9d7f9c58c0a2078d81`: [run 50145593025](https://github.com/Yeachan-Heo/oh-my-codex/actions/runs/50145593025), success (19 success / 10 skipped). Dev merge close run [50145593063](https://github.com/Yeachan-Heo/oh-my-codex/actions/runs/50145593063), success.
- Release candidate CI: pending PR/first push CI for `release/0.24.10`.

## Known gaps

- Full `npm test` not run locally; dev CI passed on `b4190e4d4ce309432e8b4c9d7f9c58c0a2078d81`.
- Promotion still requires green `CI Status` on the final release PR head, merge to `main`, tag-triggered release workflow success, dispatched CI npm publish success, and post-publication verification. Do not record publication until GitHub release and npm readback are verified.
