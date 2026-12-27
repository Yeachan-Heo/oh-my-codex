# oh-my-codex v0.30.0

Original target date: 2026-12-26

## Highlights

- **Status-aware CLI next steps for session-pointer conflicts:** launch, resume, detached-leader abort, and `omx auth` hotswap paths now print bounded next-step guidance tailored to the observed session-pointer status (`stale-dead`, live owner, `non-runtime-owner`, `malformed`, `identity-indeterminate`, `foreign-cwd`, and uncertain pointers), preserving pointer and forensic bytes while guiding inspection and recovery; `stale-dead` is now carried as an unusable pointer status into abort classification (#4973; #4966).
- **Evaluation corpus linked to static render evidence:** progressive-guidance offline measurement (`schemaVersion` 6) now links every fixed evaluation corpus scenario to its fixture setup profile's production render, checking required invariants statically, mapping expected guidance layers to measured rendered layer bytes, recording rendered/installed/fixed-session/worker byte totals, and documenting the results in `scripts/progressive-guidance/RESULTS.md`; L3 runtime state and all live metrics remain unobserved (#4969; #4524).
- **Slack webhook mentions delivered:** configured Slack mentions (`<!here>`, `<!channel>`, `<!everyone>`, `<@USER_ID>`) are now validated and prepended to the webhook message text, while invalid mentions are ignored (#4971).
- **Tied trace timestamps retain the newest entries:** trace-server `readLogFiles` now keeps the latest entries when timestamps tie instead of discarding the newly read tied entry (#4972).
- **Active-team leader nudge reuses the cycle deep-interview gate:** the notify fallback watcher passes the already computed root deep-interview gate result into the active-team leader nudge so it no longer re-reads `deep-interview-state.json` within the same cycle (#4970; #4326).

## Versioning

Minor bump from `0.29.6` to `0.30.0` per owner directives 2026-12-16 (decide version from actual change content, not the conventional-commit prefix). Included PRs: #4969, #4970, #4971, #4972, #4973. #4973 adds a new user-facing CLI capability: status-aware next-step guidance for session-pointer conflicts on CLI launch, resume, detached-leader abort, and `omx auth` hotswap paths. #4969 extends internal offline measurement reporting and documentation (`schemaVersion` 6) with no new user-facing runtime capability, configuration source, CLI surface, or workflow capability; #4970, #4971, and #4972 are fixes. Because #4973 adds a user-facing feature since the last minor `v0.29.0`, this is a minor release rather than another patch.

## Compatibility

No breaking changes to existing configuration schemas, hooks, or CLI command syntax. Session-pointer failures now emit additional status-aware guidance on stderr without deleting or modifying pointer state. Slack webhook notifications configured with a valid mention now prepend it to the message text. Trace-server logging retains additional tied-timestamp entries. The progressive-guidance measurement report schema advances to version 6 for internal offline tooling.

## Verification

`release/v0.30.0` carries `dev` `a504db8352ddc6830dc98c7ab01a66c963017917` (PRs #4969, #4970, #4971, #4972, #4973; dev CI run `51893428595` SUCCESS) merged on top of `main` `7f1fe962499c16c20c0adc2a11d19775505bb20e` (v0.29.6). Version sync is checked with `node dist/scripts/check-version-sync.js --tag v0.30.0`, and `RELEASE_BODY.md` carries the v0.30.0 heading validated by `generate-release-body`. Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.30.0.md`.

## Contributors

Thanks to Bellman and zhengqiuyang.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.29.6...v0.30.0
