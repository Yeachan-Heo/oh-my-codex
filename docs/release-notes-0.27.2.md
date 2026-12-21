# oh-my-codex v0.27.2

Original target date: 2026-12-20

## Highlights

- **HUD native subagent path and turn count:** Native subagent lines in the HUD now include the tracked agent path (with the `/root/` prefix shortened) and a `turns:<N>` indicator once a subagent has run more than one turn; native hook `thread_spawn` metadata is persisted as `agent_path` in the subagent tracker and omitted from HUD output when unavailable (#4779).

## Fixes / compatibility notes

- Run `omx update` to upgrade.
- No dependency changes in this release.
- No migration steps are required; existing subagent tracking state without `agent_path` remains valid, and path and turn-count fields are omitted from HUD output when absent or when the turn count is not greater than one.

## Versioning rationale

Patch bump from `0.27.1` to `0.27.2` per owner directives 2026-12-16. Included PRs: #4779. It extends the existing HUD native subagent line with path and turn-count metadata already available from native subagent tracking, without adding a new configuration source, CLI surface, file/section, or workflow capability, so this is a patch release.

## Merged PR inventory

- [#4779](https://github.com/Yeachan-Heo/oh-my-codex/pull/4779) feat(hud): show native subagent path and turn count (#4778) (@Yeachan-Heo)

Note: #4777 is the previous release PR for v0.27.1 and is excluded from this range.

## Validation

See [docs/qa/release-readiness-0.27.2.md](./qa/release-readiness-0.27.2.md).
