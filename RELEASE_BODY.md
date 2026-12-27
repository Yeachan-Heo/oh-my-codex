# oh-my-codex v0.31.6

Original target date: 2026-12-27

## Highlights

- **Autopilot cancellation and restart state stay consistent:** cancellation now serializes with progress updates, replaces only a verified matching summary on macOS and Linux, preserves run IDs and handoffs during recovery, rejects delayed progress after cancellation, distinguishes fresh starts from retries, and checks the active supervisor when run IDs differ in native Stop and the plugin oversized-input fallback (#5011).
- **Ralplan rejects unexplained reviewer replacement handoffs:** terminal Ralplan handoff writes and Autopilot `ralplan -> ultragoal` handoffs now fail closed when the active run contains an unexplained native reviewer replacement, reporting the missing `new_lane_reason` and recognized reason codes while preserving legitimate continuations, justified replacements, fresh first reviews, and cancellation/failure closeouts (#5007; #5001).
- **Ultragoal writable-state-scope failures surface actionable recovery:** OMX-managed local interactive Codex launches and resume pass `--no-daemon` to avoid shared app-server environment leaks, writable-state-scope diagnostics name the selected state root, source, and `session.json` status, and the active-goal Stop hook emits a bounded `ultragoal_writable_scope_unresolved` block including current-turn transcript evidence instead of repeating an unachievable checkpoint request (#4996, #5010; #4993).

## Versioning

Patch bump from `0.31.5` to `0.31.6` per owner directives 2026-12-16 (decide version from actual change content, not the conventional-commit prefix). Included PRs: #4996, #4999, #5007, #5009, #5010, #5011, #5012. The release contains fixes to Ultragoal state-root diagnostics and Stop-hook writable-scope recovery, Ralplan reviewer replacement handoff rejection, and Autopilot cancellation/restart state consistency, plus documentation (#4999), a `.gitignore` clarification (#5009), and the dev sync/version bump (#5012). None adds a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability; `--no-daemon` is an internal launch fix for OMX-managed local interactive sessions, so this is a patch release rather than a minor release.

## Compatibility

No breaking changes to existing configuration schemas, hooks, or CLI command syntax. OMX-managed local interactive Codex launches and resume now pass `--no-daemon`, while explicit remote/server and `omx exec` paths are unchanged (#4996). Autopilot cancellation serializes with progress updates and replaces only verified matching summaries, and recovery rejects delayed progress after cancellation while preserving run IDs and handoffs (#5011). Ralplan handoffs fail closed when the active run contains an unexplained reviewer replacement while legitimate continuations, justified replacements, fresh first reviews, and cancellation/failure closeouts keep working (#5007). The Stop hook now emits a bounded writable-state-scope block with recovery guidance instead of repeating an unachievable checkpoint request (#4996, #5010). The Silver Rule documentation now covers both Codex collaboration V1 and V2 (#4999).

## Verification

`release/v0.31.6` carries `dev` `ec7d414bebaa246c0910ce268a108b695fb1df15` created from `origin/dev`; `main` `06e7fdba7b56fd9c4865ebaf0fdb0ecf3422f3fc` (the merged `v0.31.5` release PR #5005) is already an ancestor of `dev` via PR #5012 merge `a8f3d9820c9527ec93104c3412a8c2b62906e3d8`. Version sync is checked with `node dist/scripts/check-version-sync.js --tag v0.31.6`, and `RELEASE_BODY.md` carries the v0.31.6 heading validated by `generate-release-body`. Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.31.6.md`.

## Contributors

Thanks to Bellman, @iqdoctor, and @ev78394.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.31.5...v0.31.6
