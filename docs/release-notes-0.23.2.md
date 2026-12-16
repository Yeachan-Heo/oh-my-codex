# oh-my-codex v0.23.2

Original target date: 2026-12-16

## Highlights

- **Worker guidance respects multiple managed regions:** `classifyAgentsFile` honors `allowMultipleManagedRegions`, so worker guidance with multiple complete `OMX:AGENTS` regions reports `omx-managed-block` instead of a spurious duplicate-delimiter error (#4626).
- **Setup preserves unchanged AGENTS.md baselines:** unchanged AGENTS.md content reuses the guidance baseline instead of silently rewriting an unknown baseline, surfacing invalid-record or scope-mismatch conflicts and backing up local edits before forced refresh (#4627).
- **Orphaned HUD panes behind dead leaders are reaped:** panes retained by `remain-on-exit` (`paneDead`) no longer count as live leaders during HUD orphan cleanup (#4629).
- **Digests ignore documented policy marker examples:** managed-region and legacy digests mask policy markers inside fenced and indented Markdown code examples, so edits inside examples are detected during refresh conflict checks (#4630).
- **Uninstall removes verified model-table sections:** uninstall removes all verified managed and model-table AGENTS.md sections while preserving surrounding user content and unowned policy blocks (#4631).
- **Team HUD spawns forward all root overrides:** team HUD spawn commands forward `OMX_ROOT`, `OMX_STATE_ROOT`, and `OMX_TEAM_STATE_ROOT` verbatim through the shared HUD runtime env builder (#4632).

## Fixes / compatibility notes

- Run `omx update` to upgrade.
- No dependency changes in this release.

## Merged PR inventory

- [#4626](https://github.com/Yeachan-Heo/oh-my-codex/pull/4626) fix(guidance): classify allowed worker managed regions as owned (@Yeachan-Heo)
- [#4627](https://github.com/Yeachan-Heo/oh-my-codex/pull/4627) fix(guidance): preserve unknown AGENTS baseline on unchanged setup (#4523) (@Yeachan-Heo)
- [#4628](https://github.com/Yeachan-Heo/oh-my-codex/pull/4628) docs(readme): add Star History rank and trending badges (@Yeachan-Heo)
- [#4629](https://github.com/Yeachan-Heo/oh-my-codex/pull/4629) fix(hud): reap orphaned HUD panes behind dead leaders (#4326) (@Yeachan-Heo)
- [#4630](https://github.com/Yeachan-Heo/oh-my-codex/pull/4630) fix(guidance): ignore policy marker examples in fenced code during digest (@Yeachan-Heo)
- [#4631](https://github.com/Yeachan-Heo/oh-my-codex/pull/4631) fix(uninstall): remove verified model table AGENTS section (#4523) (@Yeachan-Heo)
- [#4632](https://github.com/Yeachan-Heo/oh-my-codex/pull/4632) fix(hud): forward all root env vars in team HUD spawns (#4326) (@Yeachan-Heo)

Note: #4625 is the previous release PR for v0.23.1 and is excluded from this range.

## Validation

See [docs/qa/release-readiness-0.23.2.md](./qa/release-readiness-0.23.2.md).
