# oh-my-codex v0.22.61

## Summary

Patch release includes terminal reconciliation in monitor timings, packed install verification before GitHub release publication, and Node bridge regressions on Rust runtime changes.

## Key Improvements

### Team Monitor Timings
- **FIX(TEAM): INCLUDE TERMINAL RECONCILIATION IN MONITOR TIMINGS (#4423):** `omx team monitor` total_ms and list_tasks_ms now include the final task/membership barrier, terminal event reconciliation and receipt read.

### Release Workflow Improvements
- **CI(RELEASE): VERIFY PACKED INSTALL BEFORE PUBLISHING GITHUB RELEASES (#4426):** The release workflow now runs the packed global install smoke against the verified asset bundle before the GitHub Release becomes public; publish is the only job with contents: write.

### Bridge Regression Testing
- **CI: RUN NODE BRIDGE REGRESSIONS ON RUST RUNTIME CHANGES (#4424):** CI now includes Node bridge regression tests when runtime components change.

## Compatibility

No breaking changes. Release-coupled metadata (`package.json`, `package-lock.json`, Cargo workspace, and plugin metadata) all report `0.22.61`.

## Verification

- Dev CI gate on candidate commit verified.
- Release branch to be merged to main with two-parent merge commit.

## Contributors

Thanks to the contributors who made this release possible: @wufei-png and @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.60...v0.22.61

—
*[Release brought to you by the OMX team]*
