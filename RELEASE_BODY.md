# oh-my-codex v0.22.59

## Summary

Patch release includes plugin state locking simplification.

## Key Improvements

### Plugin State Locking Simplification
- **REFACTOR(HOOKS): SIMPLIFY PLUGIN STATE LOCKING (#4389):** `omx setup` plugin state mutations use the existing sync cross-process lock, dropping the async lock variant while restoring the subagent tracker ownership check and full write before publish.

## Compatibility

No breaking changes. Release-coupled metadata (`package.json`, `package-lock.json`, Cargo workspace, and plugin metadata) all report `0.22.59`.

## Verification

- Dev CI gate on candidate commit verified.
- Release branch to be merged to main with two-parent merge commit.

## Contributors

Thanks to the contributors who made this release possible: @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.58...v0.22.59

—
*[Release brought to you by the OMX team]*
