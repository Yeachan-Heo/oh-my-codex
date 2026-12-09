# oh-my-codex v0.22.58

## Summary

Patch release includes team awaiter cursor preservation and Node test force-exit fixes.

## Key Improvements

### Team Awaiter Cursor Preservation
- **FIX(TEAM): PRESERVE THE EMPTY CURSOR WHEN AWAITING THE FIRST EVENT (#4415):** `omx team await` on an empty event log no longer skips the first wakeable event and times out with that event's id as the cursor.

### Node Test Force-Exit Fix
- **FIX(TEST): WAIT FOR COMPLETED NODE TEST RESULTS BEFORE REPORTING SUCCESS (#4416):** The force-exit test runner now uses Node's --test-force-exit and the real exit status instead of TAP heuristics, so a later failing assertion can no longer be reported as success. OMX_NODE_TEST_FORCE_EXIT_GRACE_MS is removed.

## Compatibility

No breaking changes. Release-coupled metadata (`package.json`, `package-lock.json`, Cargo workspace, and plugin metadata) all report `0.22.58`.

## Verification

- Dev CI gate on candidate commit verified.
- Release branch to be merged to main with two-parent merge commit.

## Contributors

Thanks to the contributors who made this release possible: @wufei-png and @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.57...v0.22.58

—
*[Release brought to you by the OMX team]*
