# oh-my-codex v0.31.3

Original target date: 2026-12-26

## Highlights

- **`omx question` pane ownership hardened:** `omx question` now binds the question UI and answer return to the requesting session's verified tmux pane, failing closed on conflicting or unprovable pane ownership instead of silently routing to another window (#4990; closes #4987).

## Fixes

- `omx question` now resolves the requesting session's owned tmux pane before constructing renderer launch arguments and the split/new-window target, uses the final runtime process-owned pane for both UI placement and `OMX_QUESTION_RETURN_TARGET`, fails closed with `question_pane_ownership_conflict` when explicit or inherited pane hints conflict with a proven session-owned pane and with `question_pane_ownership_unverified` when ownership cannot be proven, and no longer advises preserving an unverified inherited `$TMUX_PANE` (#4990; closes #4987).

## Compatibility notes

- No breaking changes to existing configuration schemas, hooks, or CLI command syntax.
- `omx question` now fails closed on conflicting pane overrides (`question_pane_ownership_conflict`) or unprovable ownership (`question_pane_ownership_unverified`) instead of falling back to the active tmux window or an inherited `$TMUX_PANE`; pass a verified `%pane` bridge or run from the session-owned attached tmux pane (#4990).

## Versioning rationale

Patch bump from `0.31.2` to `0.31.3` per owner directives 2026-12-16 (decide version from actual change content, not the conventional-commit prefix). Included PR: #4990 only. It is a bug fix that hardens question pane ownership and adds regression tests without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability, so this is a patch release rather than a minor release.

## Merged PR inventory

- [#4990](https://github.com/Yeachan-Heo/oh-my-codex/pull/4990) fix(question): bind question UI and return target to verified session pane (#4987) (@Yeachan-Heo)


Patch bump from `0.31.2` to `0.31.3` per owner directives 2026-12-16 (decide version from actual change content, not the conventional-commit prefix). Included PR: #4990 only. It is a bug fix that hardens question pane ownership and adds regression tests without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability, so this is a patch release rather than a minor release.

## Compatibility

No breaking changes to existing configuration schemas, hooks, or CLI command syntax. `omx question` now refuses conflicting pane overrides (`question_pane_ownership_conflict`) and unprovable ownership (`question_pane_ownership_unverified`) where it previously selected the active window or an inherited `$TMUX_PANE`; callers should pass an explicit verified `%pane` bridge or run from the session-owned attached tmux pane.

## Verification

`release/v0.31.3` carries `dev` `73c244112967238238bb4f20d3efabcf3cbc9999` (PR #4990) merged on top of `main` `223c10d2f8ef7a979b3e2e28f1dbbc2b7bba673c` (the merged `v0.31.2` release PR #4989) from `v0.31.2` (`223c10d2f8ef7a979b3e2e28f1dbbc2b7bba673c`). Version sync is checked with `node dist/scripts/check-version-sync.js --tag v0.31.3`, and `RELEASE_BODY.md` carries the v0.31.3 heading validated by `generate-release-body`. Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.31.3.md`.

## Contributors

Thanks to Bellman.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.31.2...v0.31.3
