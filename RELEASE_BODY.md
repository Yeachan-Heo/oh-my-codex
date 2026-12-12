# oh-my-codex v0.22.64

## Summary

Patch release includes HUD leadership improvements, CLI deduplication fixes, and CI/docs updates.

## Key Improvements

### HUD Improvements
- **FIX(HUD): PREFER HUD LEADER RETURN PANE (#4447):** HUD leader mode now correctly targets and updates the preferred return pane, improving session context preservation.

### CLI Improvements
- **FIX(CLI): DEDUPLICATE PLUGIN AGENTS.MD CONFIRMATION (#4448):** Plugin setup no longer shows duplicate plugin AGENTS.md confirmation prompts when multiple paths reference the same resource; fixes #4446.

### Documentation
- **DOCS: CODEX NATIVE HOOKS DOCUMENTATION (#4440):** Enhanced documentation for native Codex hook mapping, plugin scoping, and configuration.

### CI/Release
- **CI: NPM CANDIDATE GATE (#4436):** CI pipeline now gates release candidates with npm package validation before publishing to prevent malformed packages.

## Compatibility

No breaking changes. Release-coupled metadata (`package.json`, `package-lock.json`, Cargo workspace, and plugin metadata) all report `0.22.64`.

## Verification

- Dev CI gate on candidate commit verified.
- Release branch to be merged to main with two-parent merge commit.

## Contributors

Thanks to the contributors who made this release possible: @Yeachan-Heo and @wufei-png.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.63...v0.22.64

—
*[Release brought to you by the OMX team]*
