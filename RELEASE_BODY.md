# oh-my-codex v0.22.46

## Summary

Patch release includes answer settle delay increase and dependency updates.

## Key Improvements

### Answer Submit Timing
- **INCREASE ANSWER SETTLE DELAY TO 250MS (#4352):** Question answers now wait 250 ms (was 200 ms) before the named Enter submit, giving more margin over Codex's 120 ms paste-burst window.

### Runtime Dependencies
- **UPGRADE WINDOWS-SYS TO 0.101.0 (#4353):** Updated windows-sys from 0.61.2 to 0.101.0 in omx-runtime for improved Windows platform support.
- **UPGRADE BIOMEJS TO 2.6.10 (#4354):** Updated @biomejs/biome from 2.6.9 to 2.6.10 (dev) for the latest development tooling.

## Compatibility

No breaking changes. Release-coupled metadata (`package.json`, `package-lock.json`, Cargo workspace, and plugin metadata) all report `0.22.46`.

## Verification

- Dev CI gate on candidate commit verified.
- Release branch to be merged to main with two-parent merge commit.

## Contributors

Thanks to the contributors who made this release possible: @iqdoctor and @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.45...v0.22.46

—
*[Release brought to you by the OMX team]*
