# oh-my-codex v0.31.6

Original target date: 2026-12-27

## Highlights

- **Autopilot cancellation and restart state stay consistent:** cancellation now serializes with progress updates, replaces only a verified matching summary on macOS and Linux, preserves run IDs and handoffs during recovery, rejects delayed progress after cancellation, distinguishes fresh starts from retries, and checks the active supervisor when run IDs differ in native Stop and the plugin oversized-input fallback (#5011).
- **Ralplan rejects unexplained reviewer replacement handoffs:** terminal Ralplan handoff writes and Autopilot `ralplan -> ultragoal` handoffs now fail closed when the active run contains an unexplained native reviewer replacement, reporting the missing `new_lane_reason` and recognized reason codes while preserving legitimate continuations, justified replacements, fresh first reviews, and cancellation/failure closeouts (#5007; #5001).
- **Ultragoal writable-state-scope failures surface actionable recovery:** OMX-managed local interactive Codex launches and resume pass `--no-daemon` to avoid shared app-server environment leaks, writable-state-scope diagnostics name the selected state root, source, and `session.json` status, and the active-goal Stop hook emits a bounded `ultragoal_writable_scope_unresolved` block including current-turn transcript evidence instead of repeating an unachievable checkpoint request (#4996, #5010; #4993).

## Fixes

- Autopilot cancellation now serializes with progress updates while preserving committed supervisor and skill state if the summary refresh fails and reporting that failure; on macOS and Linux it replaces only a verified matching summary and keeps detached cancellation within its existing file set, recovery preserves run IDs and handoffs, rejects delayed progress after cancellation, and distinguishes a fresh start from a retry, and native Stop plus the plugin oversized-input fallback check the active supervisor when run IDs differ while preserving the terminal decision when identity evidence is incomplete (#5011).
- Ralplan now persists readable native dispatch replacement checks for reviewer roles and treats a replacement spawn with a prior same-role child and `reason_code: "unknown"` as an unexplained reviewer replacement; terminal Ralplan handoff writes and Autopilot `ralplan -> ultragoal` handoffs are rejected through both `state_write` and `updateModeState` with the missing `new_lane_reason` and recognized reason codes reported, while legitimate continuation, justified replacements (`requirements_changed` / `continuation_unavailable`), fresh first reviews, and cancellation or failure closeouts with retained approval fields are preserved; Ralplan skill guidance, contract docs, and the capabilities lock digest were updated (#5007; #5001).
- OMX-managed local interactive Codex launches and resume now pass `--no-daemon` so the shared app-server daemon cannot leak one session's environment (`OMX_ROOT`/`OMX_SESSION_ID`) into another session's tool shell while remote/server and `omx exec` paths keep their semantics; writable-state-scope diagnostics now name the selected state root, its source, and the selected `session.json` status with ownership checks still fail-closed, and the active-goal Stop hook emits a bounded `ultragoal_writable_scope_unresolved` block with recovery guidance instead of repeating an unachievable checkpoint request (#4996; #4993).
- The Ultragoal Stop-hook writable-scope recovery check now also inspects current-turn transcript evidence when the hook process itself can resolve the writable state scope: it requires exactly one current-turn `task_started` record matching the strict Stop payload `turn_id`, a direct `exec_command` invocation of `omx`/`gjc ultragoal checkpoint` with a uniquely paired later output, and an exact `WRITABLE_STATE_SCOPE_ERRORS` diagnostic, failing closed on ambiguous evidence and surfacing `ultragoal_writable_scope_unresolved` with recovery instructions when the tool shell lost the launcher's `OMX_ROOT`/`OMX_SESSION_ID` binding (#5010; #4993).

## Documentation and chores

- The Silver Rule now explicitly covers both Codex collaboration schemas (`fork_context=false` for V1 and `fork_turns="none"` for V2), documents the V1/V2 tool names, argument fields, conditional exposure, and continuation differences, and instructs inspecting the exposed schema and reporting independent review unavailable if a clean start cannot be established while keeping reviewer continuation and fresh review as separate decisions (#4999).
- `.gitignore` now explicitly marks `/.omx/project-memory.json` as local project state not to be committed, documenting the intent of the existing `.omx/` ignore rule (#5009).
- Dev base version synced to `0.31.6` across `package.json`, `package-lock.json`, `Cargo.toml`, `Cargo.lock`, and `plugins/oh-my-codex/.codex-plugin/plugin.json` after merging `main` v0.31.5 into `dev` (#5012).

## Compatibility notes

- No breaking changes to existing configuration schemas, hooks, or CLI command syntax.
- OMX-managed local interactive Codex launches and resume now pass `--no-daemon`, while explicit remote/server and `omx exec` paths are unchanged (#4996).
- Autopilot cancellation serializes with progress updates and replaces only verified matching summaries, and recovery rejects delayed progress after cancellation while preserving run IDs and handoffs (#5011).
- Ralplan handoffs fail closed when the active run contains an unexplained reviewer replacement while legitimate continuations, justified replacements, and fresh first reviews keep working (#5007).
- The Stop hook now emits a bounded writable-state-scope block with recovery guidance instead of repeating an unachievable checkpoint request (#4996, #5010).

## Versioning rationale

Patch bump from `0.31.5` to `0.31.6` per owner directives 2026-12-16 (decide version from actual change content, not the conventional-commit prefix). Included PRs: #4996, #4999, #5007, #5009, #5010, #5011, #5012. The release contains fixes to Ultragoal state-root diagnostics and Stop-hook writable-scope recovery, Ralplan reviewer replacement handoff rejection, and Autopilot cancellation/restart state consistency, plus documentation (#4999), a `.gitignore` clarification (#5009), and the dev sync/version bump (#5012). None adds a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability; `--no-daemon` is an internal launch fix for OMX-managed local interactive sessions, so this is a patch release rather than a minor release.

## Merged PR inventory

- [#4996](https://github.com/Yeachan-Heo/oh-my-codex/pull/4996) fix(ultragoal): surface state-root diagnostics and avoid shared Codex daemon env leak (#4993) (@Yeachan-Heo)
- [#4999](https://github.com/Yeachan-Heo/oh-my-codex/pull/4999) Clarify Silver Rule for Codex V1 and V2 (@iqdoctor)
- [#5007](https://github.com/Yeachan-Heo/oh-my-codex/pull/5007) fix(ralplan): reject unexplained native reviewer replacement handoffs (@Yeachan-Heo)
- [#5009](https://github.com/Yeachan-Heo/oh-my-codex/pull/5009) chore: explicitly ignore local OMX project memory (@iqdoctor)
- [#5010](https://github.com/Yeachan-Heo/oh-my-codex/pull/5010) fix(ultragoal): detect current-turn checkpoint scope failures in Stop hook (#4993) (@Yeachan-Heo)
- [#5011](https://github.com/Yeachan-Heo/oh-my-codex/pull/5011) fix(autopilot): keep cancellation and restart state consistent (@ev78394)
- [#5012](https://github.com/Yeachan-Heo/oh-my-codex/pull/5012) chore(dev): sync dev with main v0.31.5 and bump base version to 0.31.6 (@Yeachan-Heo)

## Verification

`release/v0.31.6` carries `dev` `ec7d414bebaa246c0910ce268a108b695fb1df15` created from `origin/dev`; `main` `06e7fdba7b56fd9c4865ebaf0fdb0ecf3422f3fc` (the merged `v0.31.5` release PR #5005) is already an ancestor of `dev` via PR #5012 merge `a8f3d9820c9527ec93104c3412a8c2b62906e3d8`. Version sync is checked with `node dist/scripts/check-version-sync.js --tag v0.31.6`, and `RELEASE_BODY.md` carries the v0.31.6 heading validated by `generate-release-body`. Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.31.6.md`.

## Contributors

Thanks to Bellman, @iqdoctor, and @ev78394.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.31.5...v0.31.6
