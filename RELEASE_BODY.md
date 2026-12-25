# oh-my-codex v0.28.14

Original target date: 2026-12-25

## Highlights

- **Align progressive baseline revision with measurement:** the progressive-guidance baseline now cites the revision and date matching the measured template (#4905; #4524).
- **Skip Ralph steer lock when progress is fresh:** the notify watcher now checks fresh progress before creating the cross-watcher send lock (#4906; #4326).
- **Constrain native leaf guards on AGENTS.md duties:** leaf native subagent guards now ignore ask-the-user and orchestration parts of AGENTS.md (#4907; #4863).
- **Add current instruction delivery matrix:** the verified dev delivery matrix is now documented in `docs/guidance-schema.md` (#4909; #4863).
- **Ignore scrollback trigger history in worker draft check:** Team worker draft detection now considers only the active composer instead of older capture lines (#4910; #4330).
- **Skip dangling AGENTS.md backup symlinks:** setup now treats dangling symlinks as existing backup path entries (#4911; #4578).
- **Define clean Silver Rule context for `fork_turns`:** the leader Silver Rule now states clean-context rules for forked review/critic lanes and keeps the reviewer reference unambiguous (#4908; #4863).

## Versioning

Patch bump from `0.28.13` to `0.28.14` per owner directives 2026-12-16 (decide version from actual change content, not conventional-commit prefix). Included PRs: #4905, #4906, #4907, #4909, #4910, #4911, #4908. All fix progressive-guidance baseline metadata, notify watcher lock churn, native leaf guard wording, guidance documentation, Team worker draft detection, setup backup path handling, or leader Silver Rule wording without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

## Compatibility

No changes to configuration schemas, CLI surface, hooks, runtime delivery behavior, or persisted state.

## Verification

`release/v0.28.14` carries `dev` `7d28bdb7343bc9bcc4e8d157bf443069e88993e7` (PRs #4905, #4906, #4907, #4909, #4910, #4911, #4908) merged on top of `main` `bea0965d69aec83c0ffc459c69fde56335d2c604` (v0.28.13). Version sync is checked with `node dist/scripts/check-version-sync.js --tag v0.28.14`, and `RELEASE_BODY.md` carries the v0.28.14 heading validated by `generate-release-body`. Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.28.14.md`.

## Contributors

Thanks to Bellman.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.28.13...v0.28.14
