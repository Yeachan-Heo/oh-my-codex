# oh-my-codex v0.28.15

Original target date: 2026-12-25

## Highlights

- **Frame compaction guidance for the next compaction:** the session-context compaction reminder now targets the next context compaction (#4912; #4863).
- **Correct #4795 historical baseline revision:** the progressive-guidance baseline now cites the accurate starting revision, byte count, and reduction delta (#4913; #4524).
- **Ignore transcript trigger history in dispatch draft check:** dispatch draft detection now reads only the active composer instead of echoed transcript lines (#4914; #4330).
- **Reuse runtime compatibility preflight across dispatch ticks:** the runtime bridge now caches its schema compatibility check per binary identity and default bridge per state/environment (#4916; #4326).
- **Show ownership baseline state in inspect text:** guidance inspect output now renders ownership and ownership record columns for existing baseline state (#4917; #4578).

## Versioning

Patch bump from `0.28.14` to `0.28.15` per owner directives 2026-12-16 (decide version from actual change content, not conventional-commit prefix). Included PRs: #4912, #4913, #4914, #4916, #4917. All fix session-context compaction guidance wording, progressive-guidance historical baseline metadata, dispatch draft trigger detection, repeated runtime compatibility preflight checks, or guidance inspect text rendering of existing ownership baseline state without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

## Compatibility

No changes to configuration schemas, CLI surface, hooks, runtime delivery behavior, or persisted state.

## Verification

`release/v0.28.15` carries `dev` `b7be141da4458567be6117999166f1451671b901` (PRs #4912, #4913, #4914, #4916, #4917) merged on top of `main` `31f6a99d606e0f3ac3bdfc68f75604a615989adc` (v0.28.14). Version sync is checked with `node dist/scripts/check-version-sync.js --tag v0.28.15`, and `RELEASE_BODY.md` carries the v0.28.15 heading validated by `generate-release-body`. Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.28.15.md`.

## Contributors

Thanks to Bellman.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.28.14...v0.28.15
