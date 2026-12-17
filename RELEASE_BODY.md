# oh-my-codex v0.24.6

Original target date: 2026-12-17

## Highlights

- **Uninstall preserves CRLF user guidance:** removing OMX-managed AGENTS.md sections keeps CRLF line endings in surviving user content instead of normalizing it to LF (#4665).
- **Setup dry-run predicts forced AGENTS.md refresh:** `omx setup --dry-run --force` reports the local-edit backup warning and target path it would write rather than stopping at the conflict (#4667).
- **Sessionless HUD watchers close with their leader:** owned HUD watchers without a session id now close when the leader pane exits instead of staying alive indefinitely (#4669).
- **Oversized PostToolUse results skip without stopping the session:** payloads above the 1 MiB retained stdin cap return `{}` in both the native CLI and routed plugin wrapper; `PreToolUse` denial and unknown-event handling are unchanged (#4668).

## Versioning

Patch bump from `0.24.5` to `0.24.6` per owner directive 2026-12-16. Included PRs: #4665, #4667, #4669, #4668. All are fixes to existing guidance, HUD, and hook surfaces without a new configuration or CLI surface, so this is a patch release.

## Compatibility

No migration steps. Run `omx update` to upgrade.

## Verification

Dev CI passed for candidate `1433d7b5d5e2031be8d04ebcb5f9aaa91048674f` (4 merged fixes: #4665, #4667, #4669, #4668); `release/0.24.6` carries that dev candidate via two-parent merge on top of `main` `d12ebbd16` (v0.24.5). Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.24.6.md`.

## Contributors

Thanks to @Yeachan-Heo, @wangxingzhen.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.24.5...v0.24.6
