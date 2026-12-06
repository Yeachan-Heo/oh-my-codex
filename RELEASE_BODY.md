# oh-my-codex v0.22.38

## Summary

Patch release includes runtime binary lookup performance improvement.

## Key Improvements

### Runtime Performance
- **STOP RE-HASHING OMX-RUNTIME ON EVERY RUNTIME BINARY LOOKUP (REFS #4215) (#4315):** OMX runtime now memoizes the verified-binary SHA256 per binary stat identity and expected digest, eliminating redundant full-binary hashes on macOS HUD performance-sensitive paths. The sidecar is still re-read on every call; only the cryptographic hash is cached.

## Runtime Behavior

- **Binary Hash Memoization:** Runtime eliminates repeated cryptographic hashes on binary lookups, improving performance on systems with slow I/O for large binaries.

## Compatibility

No breaking changes. Release-coupled metadata (`package.json`, `package-lock.json`, Cargo workspace, and plugin metadata) all report `0.22.38`.

## Verification

- Dev CI gate on candidate commit verified.
- Release branch merged to main with two-parent merge commit.

## Contributors

Thanks to contributors for runtime performance improvements.

**Full Changelog**: [`v0.22.37...v0.22.38`](https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.37...v0.22.38)

—
*[Release brought to you by ev78394 and the OMX team]*
