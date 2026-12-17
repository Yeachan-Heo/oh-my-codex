# oh-my-codex v0.24.6

Original target date: 2026-12-17

## Highlights

- **Uninstall preserves CRLF user guidance:** removing OMX-managed AGENTS.md sections keeps CRLF line endings in surviving user content instead of normalizing it to LF (#4665).
- **Setup dry-run predicts forced AGENTS.md refresh:** `omx setup --dry-run --force` reports the local-edit backup warning and target path it would write rather than stopping at the conflict (#4667).
- **Sessionless HUD watchers close with their leader:** owned HUD watchers without a session id now close when the leader pane exits instead of staying alive indefinitely (#4669).
- **Oversized PostToolUse results skip without stopping the session:** payloads above the 1 MiB retained stdin cap return `{}` in both the native CLI and routed plugin wrapper; `PreToolUse` denial and unknown-event handling are unchanged (#4668).

## Fixes / compatibility notes

- Run `omx update` to upgrade.
- No dependency changes in this release.

## Versioning rationale

Patch bump from `0.24.5` to `0.24.6` per owner directive 2026-12-16. Included PRs: #4665, #4667, #4669, #4668. All are fixes to existing guidance, HUD, and hook surfaces without a new configuration or CLI surface, so this is a patch release.

## Merged PR inventory

- [#4665](https://github.com/Yeachan-Heo/oh-my-codex/pull/4665) fix(uninstall): preserve CRLF user guidance when removing managed AGENTS sections (#4523) (@Yeachan-Heo)
- [#4667](https://github.com/Yeachan-Heo/oh-my-codex/pull/4667) fix(setup): predict forced AGENTS.md conflict refresh in dry-run (#4523) (@Yeachan-Heo)
- [#4669](https://github.com/Yeachan-Heo/oh-my-codex/pull/4669) fix(hud): close sessionless owned watcher when leader exits (#4326) (@Yeachan-Heo)
- [#4668](https://github.com/Yeachan-Heo/oh-my-codex/pull/4668) fix(hooks): skip oversized PostToolUse results without requesting a stop (@wangxingzhen)

Note: #4664 is the previous release PR for v0.24.5 and is excluded from this range.

## Validation

See [docs/qa/release-readiness-0.24.6.md](./qa/release-readiness-0.24.6.md).
