# oh-my-codex v0.22.63

## Summary

Patch release includes runtime performance improvements, CLI cleanup, and test portability fixes.

## Key Improvements

### Runtime Performance
- **PERF(RUNTIME): AVOID REDUNDANT PERSISTENCE FOR DISPATCH RECORD READS (#4430):** `omx team monitor` avoids redundant persistence store accesses when reading dispatch records for the same session.

### CLI Improvements
- **REFACTOR(CLI): REMOVE UNUSED PROJECT RUNTIME AUTH WRITEBACK (#4432):** Project launch cleanup no longer creates the project `.codex` directory or scans the runtime home for an empty auth allowlist; credentials still never reach the project.

### Test Improvements
- **TEST(CLI): MAKE THE STOP HOOK EXIT FIXTURE PORTABLE (#4433):** Stop hook exit fixtures now work correctly on systems with non-standard shell configurations.
- **TEST(TEAM): AWAIT CONCURRENT MAILBOX SENDS BEFORE CLEANUP (#4434):** Team tests now await all concurrent mailbox sends before cleanup to prevent test flakiness.

## Compatibility

No breaking changes. Release-coupled metadata (`package.json`, `package-lock.json`, Cargo workspace, and plugin metadata) all report `0.22.63`.

## Verification

- Dev CI gate on candidate commit verified.
- Release branch to be merged to main with two-parent merge commit.

## Contributors

Thanks to the contributors who made this release possible: @wufei-png and @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.62...v0.22.63

—
*[Release brought to you by the OMX team]*
