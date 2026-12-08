# oh-my-codex v0.22.48

## Summary

Patch release includes atomic temp file + fsync + rename for event log durability.

## Key Improvements

### Event Log Durability with Atomic Rename
- **PRESERVE EVENT LOG DURABILITY WITH ATOMIC RENAME (#4362):** omx-runtime now publishes snapshot, dispatch ID ledger, events, mailbox and dispatch JSON via a unique same-directory temp file + fsync + atomic rename, preserving Unix modes, so a failed write can no longer truncate the event log and block Team retry/event replay.

## Compatibility

No breaking changes. Release-coupled metadata (`package.json`, `package-lock.json`, Cargo workspace, and plugin metadata) all report `0.22.48`.

## Verification

- Dev CI gate on candidate commit verified.
- Release branch to be merged to main with two-parent merge commit.

## Contributors

Thanks to the contributors who made this release possible: @wufei-png and @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.47...v0.22.48

—
*[Release brought to you by the OMX team]*
