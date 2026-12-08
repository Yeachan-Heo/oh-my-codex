# oh-my-codex v0.22.47

## Summary

Patch release includes mission resume/rerun validation, team monitor terminal phase atomicity, and Hook Plugin SDK serialization.

## Key Improvements

### Mission Resume/Rerun Validation
- **VALIDATE INPUT PATH ON MISSION RESUME/RERUN (#4357):** The `omx mission resume` and `omx mission rerun` commands now verify the saved absolute input_path and refuse a mismatched input (previously a same-basename file could execute another mission's saved tasks and report success). Summaries without a recorded absolute input_path need a fresh plan.

### Team Monitor Terminal Phase Atomicity
- **PUBLISH TERMINAL PHASE AFTER MEMBERSHIP UPDATE (#4358):** Team monitor re-reads tasks and worker membership under the membership barrier before publishing a terminal phase, so a follow-up task added during the worker scan no longer lets runtime-cli exit as complete with pending work.

### Hook Plugin SDK Serialization
- **SERIALIZE HOOK PLUGIN SDK STATE OPERATIONS (#4359):** Hook Plugin SDK state.write/delete/clear are serialized across processes under the per-file lock and published by atomic rename (no lost keys; malformed data.json is rejected instead of overwritten; symlinks rejected; permissions preserved).

## Compatibility

No breaking changes. Release-coupled metadata (`package.json`, `package-lock.json`, Cargo workspace, and plugin metadata) all report `0.22.47`.

## Verification

- Dev CI gate on candidate commit verified.
- Release branch to be merged to main with two-parent merge commit.

## Contributors

Thanks to the contributors who made this release possible: @wufei-png and @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.46...v0.22.47

—
*[Release brought to you by the OMX team]*
