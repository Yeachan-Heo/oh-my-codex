# oh-my-codex v0.22.45

## Summary

Patch release includes discovery of active OMX supervision sessions.

## Key Improvements

### OMX Supervision Session Discovery
- **DISCOVER ACTIVE OMX SUPERVISION SESSIONS (#4349):** The `omx supervision` command now discovers live OMX sessions from the centralized project state roots (~/.omx/projects/**/.omx/state/session.json) with recorded-owner liveness, so it works on macOS without /proc and for sessions without a HUD; tmux, process and Session Scout data are only corroboration; conflicting live pointers are excluded instead of falling back to a stale session; host-wide findings are no longer attributed to a stale fallback session. Contributor: @iqdoctor.

## Compatibility

No breaking changes. Release-coupled metadata (`package.json`, `package-lock.json`, Cargo workspace, and plugin metadata) all report `0.22.45`.

## Verification

- Dev CI gate on candidate commit verified.
- Release branch to be merged to main with two-parent merge commit.

## Contributors

Thanks to the contributors who made this release possible.

**Full Changelog**: [`v0.22.43...v0.22.44`](https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.43...v0.22.44)

—
*[Release brought to you by the OMX team]*
