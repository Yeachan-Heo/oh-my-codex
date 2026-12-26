# oh-my-codex v0.31.0

Original target date: 2026-12-26

## Highlights

- **Temporary 👀 reaction while reviewing:** the `code-review` skill now adds a temporary 👀 reaction when inspecting one specific GitHub issue or PR and removes only the reaction it created (`201`) when the review ends, including failed, cancelled, or stopped reviews. It is on by default without asking, can be opted out by the user or repository agent instructions, is best effort so a failed reaction never stops the review, is never used for list inventory, broad searches, read-only reviews, or `batch-child` lanes (the coordinator owns it in batch mode), and never affects findings, gates, or the recommendation (#4976; closes #4967).
- **Leader nudge state read once per idle watcher cycle:** the notify fallback watcher's active-team leader nudge now passes the already parsed `previousProgressAtMs` into `readLatestTeamProgressEvidenceMs` through an optional `nudgeProgressMs` input, so an idle active-team cycle reads `team-leader-nudge.json` once instead of twice while standalone callers keep the existing read (#4978; #4326).
- **Local Entire, OMX, and Beads state ignored:** repository `.gitignore` now ignores local `.entire/` settings, `.omx` state at any depth, and `.beads/` issue databases and synchronization state (#4974, #4979, #4975).

## Versioning

Minor bump from `0.30.0` to `0.31.0` per owner directives 2026-12-16 (decide version from actual change content, not the conventional-commit prefix, and bump the minor when user-facing features have accumulated since the last minor). Included PRs: #4974, #4975, #4976, #4978, #4979. #4976 adds a new user-facing capability to the `code-review` skill: default-on temporary 👀 reaction behavior with opt-out, a new `## 👀 reaction while reviewing` skill section, and GitHub reaction add/remove handling; #4978 is a watcher fix; #4974, #4979, and #4975 are main-target `.gitignore` chores. Because #4976 adds a user-facing feature since the last release `v0.30.0`, this is a minor release rather than a patch.

## Compatibility

No breaking changes to existing configuration schemas, hooks, or CLI command syntax. The `code-review` skill now adds a temporary 👀 reaction by default when reviewing one specific GitHub issue or PR, with opt-out through the user or repository agent instructions; only reactions created by the review are removed, failed reaction calls never stop the review, and a killed session can leave a reaction behind. Repository `.gitignore` now ignores local `.entire/`, `.omx` (any depth), and `.beads/` paths.

## Verification

`release/v0.31.0` carries `dev` `08ae2868bc91e5d81f2e6b2c2b2c6ff420f6291f` (PRs #4976, #4978) merged on top of `main` `0f23a8122ceaac667c83ea0efacf81288eafafba` (which includes main-target `.gitignore` chores #4974, #4979, #4975) from `v0.30.0` (`3e6b76ebf15c135ef624a1d2668b8d069dfc302f`). Version sync is checked with `node dist/scripts/check-version-sync.js --tag v0.31.0`, and `RELEASE_BODY.md` carries the v0.31.0 heading validated by `generate-release-body`. Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.31.0.md`.

## Contributors

Thanks to Bellman and Valeriy Pavlovich.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.30.0...v0.31.0
