# oh-my-codex v0.24.2

Original target date: 2026-12-16

## Highlights

- **Doctor uses shared AGENTS.md guidance classification:** `omx doctor` routes AGENTS.md checks through the shared `classifyAgentsFile` / `planGuidanceChange` contract, warns on malformed external user policy projections and ambiguous guidance boundaries with the existing path and repair message without echoing user text, and warns when managed content differs from its recorded ownership baseline, matching setup refresh and `omx guidance inspect` (#4647).
- **HUD reaps owned panes without a leader identity:** HUD reapers reap owner-tagged HUD panes whose leader pane identity is missing or empty, preventing stale HUD panes from accumulating while leaving legacy untagged HUD panes and unowned watcher panes untouched (#4648).

## Fixes / compatibility notes

- Run `omx update` to upgrade.
- No dependency changes in this release.

## Versioning rationale

Patch bump from `0.24.1` to `0.24.2` per owner directive 2026-12-16. Included PRs: #4647, #4648. Both are user-facing fixes without a new capability surface, so this is a patch release.

## Merged PR inventory

- [#4647](https://github.com/Yeachan-Heo/oh-my-codex/pull/4647) fix(doctor): use shared AGENTS.md guidance classification (#4523) (@Yeachan-Heo)
- [#4648](https://github.com/Yeachan-Heo/oh-my-codex/pull/4648) fix(hud): reap owned HUD panes without a leader identity (#4326) (@Yeachan-Heo)

Note: #4645 is the previous release PR for v0.24.1 and is excluded from this range.

## Validation

See [docs/qa/release-readiness-0.24.2.md](./qa/release-readiness-0.24.2.md).
