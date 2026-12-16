# Release readiness: v0.23.1

## Compare range

- Previous tag: `v0.23.0` (`f96eaadb1d610f73e06af9a36ff1b987afe9c31d`), main release merged in #4617.
- Candidate: `release/0.23.1` from `main` `f96eaadb1d610f73e06af9a36ff1b987afe9c31d`, with a two-parent merge of `dev` `b9d5d6c8bd4314d5569505a3fc875559f5568c57` (includes #4621, #4622, #4623, and #4624).
- Range: `v0.23.0..release/0.23.1` (4 merged PRs plus the dev merge and release prep commit).
- Ancestry: `git merge-base --is-ancestor v0.23.0 HEAD` passed.
- Versioning: patch bump to `0.23.1` per owner directive 2026-12-16 (fix-only release; no user-facing features accumulated since `v0.23.0`).

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.23.1.md](../release-notes-0.23.1.md) (4 PRs: #4621, #4622, #4623, #4624).
- Highlights: plugin AGENTS.md defaults prompt only when content differs (#4621); unreadable ownership records reported as inspection errors (#4622); atomic AGENTS.md writes preserving the baseline on failure (#4623); HUD reconcile hooks forward the observed leader owner (#4624).
- #4617 is the previous release PR for v0.23.0 and is excluded from this range.

## Local gates

- Pending.

## CI run IDs

- Dev CI for candidate `b9d5d6c8bd4314d5569505a3fc875559f5568c57`: [run 49817052773](https://github.com/Yeachan-Heo/oh-my-codex/actions/runs/49817052773), success.
- Release candidate CI: pending PR/first push CI for `release/0.23.1`.

## Known gaps

- Full `npm test` not run locally; dev CI passed on `b9d5d6c8bd4314d5569505a3fc875559f5568c57`.
- Promotion still requires green `CI Status` on the final release PR head, merge to `main`, tag-triggered release workflow success, dispatched CI npm publish success, and post-publication verification. Do not record publication until GitHub release and npm readback are verified.
