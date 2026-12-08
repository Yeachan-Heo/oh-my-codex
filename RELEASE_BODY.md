# oh-my-codex v0.22.49

## Summary

Patch release includes post-launch cleanup isolation and atomic lifecycle hook dispatch.

## Key Improvements

### Post-Launch Cleanup Isolation
- **POST-LAUNCH CLEANUP TEARS DOWN ONLY ITS OWN WATCHERS (#4363):** A finishing launch now tears down only the watchers its own launch started (each launch records its session, launch lineage and process birth identity), so a finishing launch no longer kills the notify-fallback and derived-event watchers of a newer launch that bound the same state directory.

### Atomic Lifecycle Hook Dispatch
- **ATOMIC LIFECYCLE HOOK DISPATCH CLAIMS (#4365):** Native lifecycle hook dispatches (session-start, stop, session-end, keyword-detector) are claimed atomically in the cross-process receipt ledger before plugins run, so concurrent deliveries of the same event run plugins once, while different sessions/turns/contexts get independent claims and failed dispatches stay retryable.

## Compatibility

No breaking changes. Release-coupled metadata (`package.json`, `package-lock.json`, Cargo workspace, and plugin metadata) all report `0.22.49`.

## Verification

- Dev CI gate on candidate commit verified.
- Release branch to be merged to main with two-parent merge commit.

## Contributors

Thanks to the contributors who made this release possible: @wufei-png and @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.48...v0.22.49

—
*[Release brought to you by the OMX team]*
