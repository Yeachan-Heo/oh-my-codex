# oh-my-codex v0.22.31

## Summary

Patch release fixes native runtime fallback for `omx update --dev` to prevent upgrade failures when the dev runtime is not cached.

## Key Improvements

### Native Runtime Build and Fallback
- **BUILD OR FALL BACK TO STABLE NATIVE RUNTIME ON OMX UPDATE --DEV (FIXES #4255) (#4258):** When running `omx update --dev`, the update now builds the native TypeScript and Rust runtime if not cached, or falls back to the stable upstream runtime. Previously, `omx update --dev` on a fresh clone could fail silently without establishing a runtime. The fix runs `buildDevRuntime` after the clone and publishes the binary to the verified native cache.

## Runtime Behavior

- **Cached Runtime:** When a verified cache entry exists for the clone's version, no Rust build is required; a single log line confirms the cache hit.
- **Build Required:** If no cache entry exists, the update logs `building TypeScript and Rust runtime`, probes `cargo --version` once, and runs the existing `build:runtime` script. The binary is published into the verified native cache.
- **Fallback:** If the build fails or Rust is unavailable, the update falls back to the stable upstream runtime without silently failing.
- **Non-Fatal Errors:** No new config, state, locks, or retry machinery is added. Fallback errors are logged and do not block package installation.

## Compatibility

No breaking changes. Release-coupled metadata (`package.json`, `package-lock.json`, Cargo workspace, and plugin metadata) all report `0.22.31`.

## Verification

- Dev CI gate on candidate commit verified.
- Release branch merged to main with two-parent merge commit.

## Contributors

Thanks to contributors for the native runtime stability improvements.

**Full Changelog**: [`v0.22.30...v0.22.31`](https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.30...v0.22.31)

—
*[repo owner's gaebal-gajae (clawdbot) 🦞]*
