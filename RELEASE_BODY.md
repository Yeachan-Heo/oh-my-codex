# oh-my-codex v0.22.41

## Summary

Patch release includes performance optimization for stalled HUD turns and auto-nudge behavior.

## Key Improvements

### Notify-Fallback Watcher Performance
- **EVALUATE EACH STALLED HUD TURN ONCE (#4333):** The notify-fallback watcher no longer re-runs the auto-nudge tmux probes every tick for an idle stalled HUD turn; an unchanged declined turn is re-checked at most once every 60 s, and never again after a nudge was sent.

## Performance Metrics

Measured on Linux:
- **Tmux child spawns:** ~760 per minute down to 0 steady
- **Watcher CPU:** 3.57% → 0.83%

## Runtime Behavior

- **Stalled Turn Probing:** Idle stalled turns are no longer re-evaluated on every watcher tick, reducing system load while maintaining nudge responsiveness.

## Compatibility

No breaking changes. Release-coupled metadata (`package.json`, `package-lock.json`, Cargo workspace, and plugin metadata) all report `0.22.41`.

## Verification

- Dev CI gate on candidate commit verified.
- Release branch to be merged to main with two-parent merge commit.

## Contributors

Thanks to the contributors who made this release possible.

**Full Changelog**: [`v0.22.40...v0.22.41`](https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.40...v0.22.41)

—
*[Release brought to you by the OMX team]*
