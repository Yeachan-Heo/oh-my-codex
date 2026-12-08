# oh-my-codex v0.22.53

## Summary

Patch release includes OMX_ROOT directory creation for nested missing parent directories.

## Key Improvements

### Launch with Custom OMX_ROOT Nested Under Missing Directories
- **FIX(RUNTIME): LAUNCH WITH CUSTOM OMX_ROOT NESTED UNDER MISSING DIRECTORIES (#4395):** Launching with a custom OMX_ROOT nested under missing directories no longer fails with ENOENT; the runtime command shim now creates missing ancestors while managed .omx/runtime/bin directories still reject symlinks and non-directories. Fixes #4393.

## Compatibility

No breaking changes. Release-coupled metadata (`package.json`, `package-lock.json`, Cargo workspace, and plugin metadata) all report `0.22.53`.

## Verification

- Dev CI gate on candidate commit verified.
- Release branch to be merged to main with two-parent merge commit.

## Contributors

Thanks to the contributors who made this release possible: @iqdoctor and @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.52...v0.22.53

—
*[Release brought to you by the OMX team]*
