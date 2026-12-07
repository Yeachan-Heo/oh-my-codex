# oh-my-codex v0.22.43

## Summary

Patch release includes ralplan Architect feedback loop refinement for plan iterations.

## Key Improvements

### Ralplan Architect Feedback Loop
- **LOOP BACK TO PLANNER ON ARCHITECT ITERATE/REJECT (FIXES #4342) (#4343):** The $ralplan skill now sends the plan back to the Planner when the Architect returns ITERATE or REJECT and then returns it for Architect review, within the same 5-iteration cap. A resumed Ralplan/Autopilot run in that state now revises the plan instead of stalling.

## Compatibility

No breaking changes. Release-coupled metadata (`package.json`, `package-lock.json`, Cargo workspace, and plugin metadata) all report `0.22.43`.

## Verification

- Dev CI gate on candidate commit verified.
- Release branch to be merged to main with two-parent merge commit.

## Contributors

Thanks to the contributors who made this release possible.

**Full Changelog**: [`v0.22.42...v0.22.43`](https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.42...v0.22.43)

—
*[Release brought to you by the OMX team]*
