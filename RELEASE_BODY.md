# oh-my-codex v0.22.39

## Summary

Patch release includes HUD performance optimization for macOS and Windows ARM64 build support.

## Key Improvements

### HUD Performance
- **SKIP SPAWNING OMX-RUNTIME PROCESS-IDENTITY PROBE ON EVERY HUD TICK ON MACOS (REFS #4215) (#4316):** HUD now caches the per-pid+recorded-identity observation for 30 seconds in the `omx hud --watch` process. All other callers continue to observe fresh identity states, eliminating redundant runtime spawns during active watch mode while keeping the runtime boundary fully visible outside HUD watch.
- **DROP THE CACHED PROCESS OBSERVATION WHEN THE PID PROBE REPORTS DEAD (REFS #4215) (#4322):** A pid seen dead or unknown is re-observed on its next HUD read, so a reused pid within the 30-second cache window is never classified as the original owner.

### Platform Support
- **ADD WINDOWS ARM64 (AARCH64-PC-WINDOWS-MSVC) BUILD AND PUBLISH OF NATIVE BINARIES (#4297):** Release assets now include Windows ARM64 binaries, expanding platform coverage from 57 to 65 release assets. Contributor: @MugundanMCW.

## Runtime Behavior

- **Process Identity Caching:** HUD watch mode caches process identity observations to reduce redundant spawns while maintaining full visibility outside watch mode.

## Compatibility

No breaking changes. Release-coupled metadata (`package.json`, `package-lock.json`, Cargo workspace, and plugin metadata) all report `0.22.39`.

## Verification

- Dev CI gate on candidate commit verified.
- Release branch merged to main with two-parent merge commit.

## Contributors

Thanks to @MugundanMCW for Windows ARM64 build support and the OMX team for performance optimizations.

**Full Changelog**: [`v0.22.38...v0.22.39`](https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.38...v0.22.39)

—
*[Release brought to you by the OMX team]*
