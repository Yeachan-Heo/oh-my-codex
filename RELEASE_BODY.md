# oh-my-codex v0.28.6

Original target date: 2026-12-24

## Highlights

- **Progressive-guidance measurement attribution:** measurement now attributes `SessionStart` fragments delivered to native subagent sessions that belong to the canonical leader session, and `RESULTS.md` documents that delivery condition (#4850; #4524).
- **Watcher process observation cache reuse:** the notify fallback watcher enables the read-only process observation cache at startup, reusing a matching live process observation across cycles for the 30s TTL instead of re-running platform process-identity probes on every tick (#4851; #4326).

## Versioning

Patch bump from `0.28.5` to `0.28.6` per owner directives 2026-12-16 (decide version from actual change content, not conventional-commit prefix). Included PRs: #4850, #4851. Both fix existing measurement/reporting accuracy or internal watcher probe reuse without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

## Compatibility

No changes to configuration schemas, CLI surface, hooks, runtime delivery behavior, or persisted state.

## Verification

`release/v0.28.6` carries `dev` `09ae9ba0442af66fac855d51ea97b3e71d2408c6` (PRs #4850, #4851) merged on top of `main` `6861cc7278851997c0d58f3fd095b3b81e3480d2` (v0.28.5). Version sync is checked with `node dist/scripts/check-version-sync.js --tag v0.28.6`, and `RELEASE_BODY.md` carries the v0.28.6 heading validated by `generate-release-body`. Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.28.6.md`.

## Contributors

Thanks to Bellman.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.28.5...v0.28.6
