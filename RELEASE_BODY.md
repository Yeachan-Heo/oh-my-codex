# oh-my-codex v0.28.7

Original target date: 2026-12-24

## Highlights

- **CR/LF-free direct tmux literal sends:** direct tmux `send-keys` literal argv now replaces CR, LF, and CRLF with spaces before encoding, so newlines cannot act as submit keypresses (#4853; #4330).
- **Multi-block padded policy matching:** managed baseline matching now retains enough bounded state to handle files with multiple independently padded user policy blocks (#4854; #4523).
- **Idle team dispatch lock skip:** team dispatch skips the locked preflight for idle teams with no runtime finalizations, no dispatch lock, and no pending local dispatch requests (#4855; #4326).
- **Measurement harness static render invariants:** progressive-guidance measurement records static render invariants and reads the team orchestrator overlay through the session context (#4856; #4524).

## Versioning

Patch bump from `0.28.6` to `0.28.7` per owner directives 2026-12-16 (decide version from actual change content, not conventional-commit prefix). Included PRs: #4853, #4854, #4855, #4856. All fix existing tmux literal handling, managed policy matching, team dispatch preflight, or measurement harness accuracy without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

## Compatibility

No changes to configuration schemas, CLI surface, hooks, runtime delivery behavior, or persisted state.

## Verification

`release/v0.28.7` carries `dev` `f203cd1bf5faee0ca7d6c49e597925b0fc2ae009` (PRs #4853, #4854, #4855, #4856) merged on top of `main` `6d0285b1c4ddda6e7d4ab9d5d6c9f8e1c91f35a2` (v0.28.6). Version sync is checked with `node dist/scripts/check-version-sync.js --tag v0.28.7`, and `RELEASE_BODY.md` carries the v0.28.7 heading validated by `generate-release-body`. Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.28.7.md`.

## Contributors

Thanks to Bellman.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.28.6...v0.28.7
