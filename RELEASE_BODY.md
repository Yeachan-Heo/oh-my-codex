# oh-my-codex v0.22.62

## Summary

Patch release includes multiline value handling in top-level TOML string helpers.

## Key Improvements

### Top-Level TOML String Helpers
- **FIX(UTILS): HANDLE MULTILINE VALUES IN TOP-LEVEL TOML STRING HELPERS (#4428):** Replacing an existing triple-quoted top-level value (for example developer_instructions or model) in config.toml no longer leaves orphaned body lines that corrupt the file; reading such values matches TOML.parse, including U+2028/U+2029 characters.

## Compatibility

No breaking changes. Release-coupled metadata (`package.json`, `package-lock.json`, Cargo workspace, and plugin metadata) all report `0.22.62`.

## Verification

- Dev CI gate on candidate commit verified.
- Release branch to be merged to main with two-parent merge commit.

## Contributors

Thanks to the contributors who made this release possible: @xiaobai-Lethe and @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.61...v0.22.62

—
*[Release brought to you by the OMX team]*
