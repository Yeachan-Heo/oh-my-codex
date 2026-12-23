# oh-my-codex v0.24.5

Original target date: 2026-12-17

## Highlights

- **Uninstall preserves the AGENTS.md ownership baseline:** purging the `.omx/` cache directory retains the `agents-guidance.json` ownership record so the AGENTS.md baseline survives uninstall (#4660).
- **CRLF user text survives AGENTS guidance merges:** merging AGENTS guidance preserves CRLF line endings in existing user text instead of normalizing it to LF (#4662).
- **HUD pane ownership works with opt-in shell rc:** HUD pane owner parsing strips the exact generated bash/zsh rc-source wrapper emitted when `OMX_TMUX_SOURCE_SHELL_RC=1`, including nested shell `-c` arguments, so owned HUD panes remain matched by reconcile and reaping (#4663).

## Fixes / compatibility notes

- Run `omx update` to upgrade.
- No dependency changes in this release.

## Versioning rationale

Patch bump from `0.24.4` to `0.24.5` per owner directive 2026-12-16. Included PRs: #4660, #4662, #4663. All are user-facing fixes without a new capability surface, so this is a patch release.

## Merged PR inventory

- [#4660](https://github.com/Yeachan-Heo/oh-my-codex/pull/4660) fix(uninstall): preserve AGENTS baseline across purge (#4523) (@Yeachan-Heo)
- [#4662](https://github.com/Yeachan-Heo/oh-my-codex/pull/4662) fix(guidance): preserve CRLF user text when merging AGENTS guidance (@Yeachan-Heo)
- [#4663](https://github.com/Yeachan-Heo/oh-my-codex/pull/4663) fix(hud): preserve pane owner metadata with opt-in shell rc (#4326) (@Yeachan-Heo)

Note: #4661 is the previous release PR for v0.24.4 and is excluded from this range.

## Validation

See [docs/qa/release-readiness-0.24.5.md](./qa/release-readiness-0.24.5.md).
