# oh-my-codex v0.27.4

Original target date: 2026-12-21

## Fixes

- **HUD native subagent restoration on later turns:** Native Codex subagent threads can run several turns (for example Ralplan lane reuse). `SubagentStop` marks the end of each turn, but `SubagentStart` is only emitted on initial startup/fork, so a continued planner remained completed in the tracker and disappeared from the HUD. Later child-scoped hook activity carrying `agent_id` (tool use, prompt submit, or compact activity) now reopens the tracked native child for the new turn without creating a new thread or counting every activity event as a turn, and preserves the child's original `native_started_at` lifecycle anchor (#4786).

## Fixes / compatibility notes

- Run `omx update` to upgrade.
- No dependency changes in this release.
- No migration steps are required; the change only affects native subagent tracking and HUD visibility.

## Versioning rationale

Patch bump from `0.27.3` to `0.27.4` per owner directives 2026-12-16. Included PRs: #4786. It restores HUD visibility for native subagent threads that run later turns without adding a new configuration source, CLI surface, file/section, or workflow capability, so this is a patch release.

## Merged PR inventory

- [#4786](https://github.com/Yeachan-Heo/oh-my-codex/pull/4786) fix(hud): restore native subagents on later turns (#4784) (@Yeachan-Heo)

Note: #4783 is the previous release PR for v0.27.3 and is excluded from this range.

## Validation

See [docs/qa/release-readiness-0.27.4.md](./qa/release-readiness-0.27.4.md).
