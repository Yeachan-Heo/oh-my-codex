# oh-my-codex v0.22.54

## Summary

Patch release includes project trust preservation across session exits and OMX root ancestors coverage.

## Key Improvements

### Preserve Project Trust Across Session Exits
- **FIX(CONFIG): PRESERVE PROJECT TRUST ACROSS SESSION EXITS (#4384):** Concurrent sessions no longer lose each other's project/hook trust decisions on exit; the launch trust baseline is kept in the existing seeded-runtime-auth.json manifest and a pre-upgrade runtime without a baseline warns and skips writeback.

### Cover Missing OMX Root Ancestors for Runtime Shim
- **TEST(CLI): COVER MISSING OMX ROOT ANCESTORS FOR RUNTIME SHIM (#4396):** Added tests for coverage of missing OMX root ancestors for runtime shim.

## Compatibility

No breaking changes. Release-coupled metadata (`package.json`, `package-lock.json`, Cargo workspace, and plugin metadata) all report `0.22.54`.

## Verification

- Dev CI gate on candidate commit verified.
- Release branch to be merged to main with two-parent merge commit.

## Contributors

Thanks to the contributors who made this release possible: @wufei-png, @iqdoctor, and @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.53...v0.22.54

—
*[Release brought to you by the OMX team]*
