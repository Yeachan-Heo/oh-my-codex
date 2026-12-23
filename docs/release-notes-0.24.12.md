# oh-my-codex v0.24.12

Original target date: 2026-12-18

## Highlights

- **Uninstall preserves CRLF in retained policy blocks:** standalone `AGENTS.md` uninstall now detects the file's line ending from its first line break and uses it for separators and the trailing newline when retaining inline `USER:OMX:POLICY` blocks, preventing mixed line endings in CRLF files while keeping existing LF behavior (#4691).
- **HUD reconcile reaps dead-leader orphan panes:** reconciliation now treats an explicitly owned sessionless HUD as an orphan when its recorded leader pane is absent from the current window's live non-HUD panes, preventing a dead-leader HUD strip from stacking alongside a fresh HUD (#4693).
- **Doctor warns on unverified external policy projections:** `omx doctor` now validates the user external policy source and compares an unbaselined projected copy against it, reporting an `unverified-projection` warning without echoing policy text instead of `[OK]` when the projection differs or the source is invalid (#4692).

## Fixes / compatibility notes

- Run `omx update` to upgrade.
- No dependency changes in this release.

## Versioning rationale

Patch bump from `0.24.11` to `0.24.12` per owner directive 2026-12-16. Included PRs: #4691, #4692, #4693. All are fixes to existing uninstall, doctor, and HUD reconcile surfaces without a new configuration or CLI surface, so this is a patch release.

## Merged PR inventory

- [#4691](https://github.com/Yeachan-Heo/oh-my-codex/pull/4691) fix(uninstall): preserve CRLF line endings for retained policy blocks (#4578) (@Yeachan-Heo)
- [#4692](https://github.com/Yeachan-Heo/oh-my-codex/pull/4692) fix(doctor): warn on unverified external policy projection (#4523) (@Yeachan-Heo)
- [#4693](https://github.com/Yeachan-Heo/oh-my-codex/pull/4693) fix(hud): reap sessionless HUD orphans with dead leaders (#4326) (@Yeachan-Heo)

Note: #4690 is the previous release PR for v0.24.11 and is excluded from this range.

## Validation

See [docs/qa/release-readiness-0.24.12.md](./qa/release-readiness-0.24.12.md).
