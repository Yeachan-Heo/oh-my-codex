# oh-my-codex v0.22.51

## Summary

Patch release includes top-level TOML string read escape handling, MCP diagnostics reporting, runtime scoped mailbox indexing, and launch config repair atomicity.

## Key Improvements

### Top-Level TOML String Reads Decode Basic-String Escapes
- **FIX(TOML): TOP-LEVEL TOML STRING READS DECODE BASIC-STRING ESCAPES (#4375):** Top-level TOML string reads now decode basic-string escapes (\\, ", \n, \t, \uXXXX etc.) and writes escape control characters, so read/upsert round-trips no longer double-escape values like Windows paths shown by `omx reasoning`/`omx auth`.

### MCP Diagnostics Report Backend Failures
- **FIX(CODE-INTEL): MCP DIAGNOSTICS REPORT BACKEND FAILURES (#4377):** Code-intel MCP diagnostics now report backend failures (tsc/LSP errors) instead of silently returning empty diagnostics.

### Runtime Scoped Mailbox History Indexing
- **FIX(RUNTIME): SCOPED MAILBOX HISTORY INDEXING (#4378):** omx-runtime indexes scoped mailbox history lookups (perf, no behavior change).

### Launch Config Repair Atomicity and Serialization
- **FIX(LAUNCH-CONFIG): ATOMIC REPAIR SERIALIZATION AND VALIDATION (#4367):** Launch config repair serializes writes to each Codex config.toml under a lock, recomputes from the current file, validates the baseline and publishes by atomic rename only when a fix remains, so concurrent model/MCP/trust edits are no longer erased; setup and uninstall use the same lock.

## Compatibility

No breaking changes. Release-coupled metadata (`package.json`, `package-lock.json`, Cargo workspace, and plugin metadata) all report `0.22.51`.

## Verification

- Dev CI gate on candidate commit verified.
- Release branch to be merged to main with two-parent merge commit.

## Contributors

Thanks to the contributors who made this release possible: @doufuchuan, @wufei-png and @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.50...v0.22.51

—
*[Release brought to you by the OMX team]*
