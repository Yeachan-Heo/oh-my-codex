# oh-my-codex v0.22.71

Original target date: 2026-12-16

## Highlights

- **AGENTS.md setup consistency:** setup records the AGENTS.md guidance baseline even when an unchanged refresh skips rewriting the file (#4599). Refresh also re-checks the planned AGENTS.md snapshot before moving, backing up, or writing managed and default guidance, preserving edits made during refresh, overwrite prompts, or backups (#4600).
- **Inline Team guidance fragments:** the AGENTS.md template renderer supports `OMX:OPTION:<id>:ELSE` alternate bodies so inline Team clauses render from template fragments across Team-enabled and disabled modes (#4602).
- **HUD state-scope performance:** HUD frames resolve runtime state scope from one canonical session binding snapshot shared with session metadata and layout projection, avoiding repeated session-authority discovery and pointer reads on every tick (#4603).

## Fixes / compatibility notes

- No migration steps. Run `omx update` to upgrade.
- Setup leaves the stored AGENTS.md baseline unchanged when a concurrent file edit is detected during refresh.
- No dependency changes in this release.

## Merged PR inventory

- [#4599](https://github.com/Yeachan-Heo/oh-my-codex/pull/4599) fix(setup): record AGENTS.md baseline on unchanged refresh (@Yeachan-Heo)
- [#4600](https://github.com/Yeachan-Heo/oh-my-codex/pull/4600) fix(setup): preserve AGENTS.md edits made during refresh (@Yeachan-Heo)
- [#4602](https://github.com/Yeachan-Heo/oh-my-codex/pull/4602) fix(guidance): render inline Team clauses from template fragments (@Yeachan-Heo)
- [#4603](https://github.com/Yeachan-Heo/oh-my-codex/pull/4603) perf(hud): resolve runtime state scope from one session snapshot (@Yeachan-Heo)

Note: #4595 is the previous release PR for v0.22.70 and is excluded from this range.

## Validation

See [docs/qa/release-readiness-0.22.71.md](./qa/release-readiness-0.22.71.md).
