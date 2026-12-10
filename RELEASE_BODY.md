# oh-my-codex v0.22.60

## Summary

Patch release includes preserve newer delivery receipts across monitor polls.

## Key Improvements

### Team Monitor Receipt Preservation
- **FIX(TEAM): PRESERVE NEWER DELIVERY RECEIPTS ACROSS MONITOR POLLS (#4417):** `omx team monitor` no longer loses a worker's delivery receipt when overlapping monitor polls integrate the same worker, so delivered commits are not retried and the team does not stall in `team-fix`.

## Compatibility

No breaking changes. Release-coupled metadata (`package.json`, `package-lock.json`, Cargo workspace, and plugin metadata) all report `0.22.60`.

## Verification

- Dev CI gate on candidate commit verified.
- Release branch to be merged to main with two-parent merge commit.

## Contributors

Thanks to the contributors who made this release possible: @wufei-png and @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.59...v0.22.60

—
*[Release brought to you by the OMX team]*
