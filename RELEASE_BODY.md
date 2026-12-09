# oh-my-codex v0.22.57

## Summary

Patch release includes ultragoal steer target goal ID support.

## Key Improvements

### Ultragoal Steer Target Goal IDs
- **FIX(ULTRAGOAL): ACCEPT --TARGET-GOAL-IDS IN STEER (#4411):** `omx ultragoal steer --target-goal-ids a,b` now works as advertised in its usage, behaving like directive JSON targetGoalIds; every id is kept and an unknown id rejects the whole mutation by id. Contributor: @imssurya (first contribution).

## Compatibility

No breaking changes. Release-coupled metadata (`package.json`, `package-lock.json`, Cargo workspace, and plugin metadata) all report `0.22.57`.

## Verification

- Dev CI gate on candidate commit verified.
- Release branch to be merged to main with two-parent merge commit.

## Contributors

Thanks to the contributors who made this release possible: @imssurya and @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.56...v0.22.57

—
*[Release brought to you by the OMX team]*
