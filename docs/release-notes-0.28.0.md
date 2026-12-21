# oh-my-codex v0.28.0

Original target date: 2026-12-20

## Highlights

- **HUD native subagent path:** native agent lines in the HUD now show the tracked subagent `agent_path`. The `/root/` prefix is stripped, and the segment is suppressed when it would only repeat the agent name, so the roster stays compact (#4779).
- **HUD native subagent turn count:** the same line now carries a dim `turns:N` counter once a tracked native subagent has completed more than one turn, so long-running native children are visible without opening the transcript (#4779).
- **Native hook agent path propagation:** `SessionStart` metadata now reads `agent_path` from the thread-spawn, subagent, and payload carriers, records it on the tracked thread, and keeps it across roster refreshes and restarts (#4779).

## Fixes / compatibility notes

- Run `omx update` to upgrade.
- No dependency changes in this release.
- No migration steps are required. Tracked subagent state gains an optional `agent_path` field; existing state files without it remain valid, and the HUD omits the path segment for legacy threads that were never tracked with a path.

## Versioning rationale

Minor bump from `0.27.1` to `0.28.0` per owner directives 2026-12-16. Included PRs: #4779. #4779 adds a new user-facing HUD capability (new `agent_path` and `turns:N` segments in the native subagent roster line) backed by a new `agent_path` field in native `SessionStart` metadata and tracked thread state, so the release diff is feature-bearing and the bump is minor.

## Merged PR inventory

- [#4779](https://github.com/Yeachan-Heo/oh-my-codex/pull/4779) feat(hud): show native subagent path and turn count (#4778) (@Yeachan-Heo)

Note: #4777 is the previous release PR for v0.27.1 and is excluded from this range.

## Validation

See [docs/qa/release-readiness-0.28.0.md](./qa/release-readiness-0.28.0.md).