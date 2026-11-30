# oh-my-codex v0.22.33

## Summary

Patch release fixes native hook handling to allow Beads bd commands mixed with non-bd shell segments.

## Key Improvements

### Native Hook Handling Enhancement
- **ALLOW BEADS BD COMMANDS MIXED WITH NON-BD SHELL SEGMENTS (FIXES #4261) (#4262):** Native Codex hooks now properly handle sequences of Beads bd commands and non-bd shell segments in a single pre-tool-use or post-tool-use hook event. Previously, switching between bd and non-bd commands within the same hook would cause parsing failures. The fix improves the hook tokenization logic to track bd command state across segments.

## Runtime Behavior

- **Hook Processing:** Native hooks now correctly parse mixed bd and non-bd commands without failures.
- **Beads Integration:** Beads commands can now be freely mixed with standard shell commands in hook event payloads.

## Compatibility

No breaking changes. Release-coupled metadata (`package.json`, `package-lock.json`, Cargo workspace, and plugin metadata) all report `0.22.33`.

## Verification

- Dev CI gate on candidate commit verified.
- Release branch merged to main with two-parent merge commit.

## Contributors

Thanks to contributors for native hook improvements.

**Full Changelog**: [`v0.22.32...v0.22.33`](https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.32...v0.22.33)

—
*[repo owner's gaebal-gajae (clawdbot) 🦞]*
