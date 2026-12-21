# oh-my-codex v0.28.0

Original target date: 2026-12-20

## Highlights

- **HUD native subagent path:** native agent lines in the HUD now show the tracked subagent `agent_path`. The `/root/` prefix is stripped, and the segment is suppressed when it would only repeat the agent name, so the roster stays compact (#4779).
- **HUD native subagent turn count:** the same line now carries a dim `turns:N` counter once a tracked native subagent has completed more than one turn, so long-running native children are visible without opening the transcript (#4779).
- **Native hook agent path propagation:** `SessionStart` metadata now reads `agent_path` from the thread-spawn, subagent, and payload carriers, records it on the tracked thread, and keeps it across roster refreshes and restarts (#4779).

## Versioning

Minor bump from `0.27.1` to `0.28.0` per owner directives 2026-12-16. Included PRs: #4779. #4779 adds a new user-facing HUD capability: the native subagent roster line gains a new `agent_path` segment and a new `turns:N` segment, backed by a new `agent_path` field in native `SessionStart` metadata and tracked thread state. Because the release diff contains a new user-facing capability rather than fixes only, this is a minor release.

## Compatibility

No dependency changes in this release. Run `omx update` to upgrade. Tracked subagent state gains an optional `agent_path` field; existing state files without it remain valid, and the HUD simply omits the path segment for untracked legacy threads.

## Verification

`release/v0.28.0` carries `dev` `6117a21b3ae5f99b1e3624f6a63d56ecd1713b55` via a two-parent merge `1711908d79600dd198c3ea641625109eb585a9ba` on top of `main` `384ce6532caa790330d2086c76759f0c5aec297b` (v0.27.1). Dev CI for `6117a21b` (#4779) was green (run `50693356049`). Local release gates and targeted HUD/subagent/version tests are recorded in `docs/qa/release-readiness-0.28.0.md`.

## Contributors

Thanks to @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.27.1...v0.28.0