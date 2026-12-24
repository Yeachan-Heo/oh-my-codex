# oh-my-codex v0.28.12

Original target date: 2026-12-24

## Highlights

- **Progressive-guidance measurement baseline sync:** progressive-guidance measurement baseline docs and tests are now kept in sync after template edits (#4891; #4524).
- **Shell-quoted AGENTS.md backup recovery command:** the AGENTS.md backup recovery command is now shell-quoted (#4892; #4578).
- **Skip unchanged deferred dispatch request writes:** the notify watcher now skips unchanged deferred dispatch request writes (#4893; #4326).
- **Withhold leader-only Ralph gate from child sessions:** the leader-only Ralph gate and launch appendix are now withheld from child sessions (#4894; #4863).
- **Queue busy leader idle reminders with Tab:** busy leader idle reminders are now queued with Tab (#4895; #4330).

## Versioning

Patch bump from `0.28.11` to `0.28.12` per owner directives 2026-12-16 (decide version from actual change content, not conventional-commit prefix). Included PRs: #4891, #4892, #4893, #4894, #4895. All fix existing progressive-guidance measurement baseline sync, AGENTS.md backup recovery command quoting, deferred dispatch request write skipping, child-session leader-only guidance filtering, or busy leader idle reminder queueing without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

## Compatibility

No changes to configuration schemas, CLI surface, hooks, runtime delivery behavior, or persisted state.

## Verification

`release/v0.28.12` carries `dev` `83ce99fd10192bdc7a81709b6fd0f40707d47f80` (PRs #4891, #4892, #4893, #4894, #4895) merged on top of `main` `ce3cb7517e26d304d63fd243bcc1bdf52f592942` (v0.28.11). Version sync is checked with `node dist/scripts/check-version-sync.js --tag v0.28.12`, and `RELEASE_BODY.md` carries the v0.28.12 heading validated by `generate-release-body`. Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.28.12.md`.

## Contributors

Thanks to Bellman.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.28.11...v0.28.12
