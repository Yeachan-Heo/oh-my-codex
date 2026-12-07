# oh-my-codex v0.22.44

## Summary

Patch release includes complete expired notepad entry pruning for Working Memory cleanup.

## Key Improvements

### Working Memory Notepad Pruning
- **PRUNE COMPLETE EXPIRED NOTEPAD ENTRIES (#4346):** The `notepad_prune` function now removes the whole entry (from its timestamp line to the next timestamp), counts each entry once, and keeps free text before the first timestamp plus the Priority and Manual sections untouched. Contributor: @wufei-png.

## Compatibility

No breaking changes. Release-coupled metadata (`package.json`, `package-lock.json`, Cargo workspace, and plugin metadata) all report `0.22.44`.

## Verification

- Dev CI gate on candidate commit verified.
- Release branch to be merged to main with two-parent merge commit.

## Contributors

Thanks to the contributors who made this release possible.

**Full Changelog**: [`v0.22.43...v0.22.44`](https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.43...v0.22.44)

—
*[Release brought to you by the OMX team]*
