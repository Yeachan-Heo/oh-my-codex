# oh-my-codex v0.22.37

## Summary

Patch release includes HUD performance optimization for watch mode.

## Key Improvements

### HUD Performance
- **SKIP REDUNDANT PER-TICK TMUX PROBES IN HUD WATCH MODE (REFS #4215) (#4311):** HUD now caches the hook-health probe for 5 seconds while the pane layout is healthy and unchanged, reducing unnecessary tmux queries in watch mode.

## Runtime Behavior

- **HUD Efficiency:** HUD reduces tmux probe frequency in watch mode, lowering CPU usage for long-running sessions.

## Compatibility

No breaking changes. Release-coupled metadata (`package.json`, `package-lock.json`, Cargo workspace, and plugin metadata) all report `0.22.37`.

## Verification

- Dev CI gate on candidate commit verified.
- Release branch merged to main with two-parent merge commit.

## Contributors

Thanks to contributors for HUD performance improvements.

**Full Changelog**: [`v0.22.36...v0.22.37`](https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.36...v0.22.37)

—
*[Release brought to you by ev78394 and the OMX team]*
