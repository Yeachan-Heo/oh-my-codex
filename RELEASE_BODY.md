# oh-my-codex v0.22.42

## Summary

Patch release includes npm prefix preservation in install transactions and documentation updates for bulk GitHub lookups.

## Key Improvements

### NPM Prefix Preservation
- **PRESERVE NPM PREFIX IN INSTALL TRANSACTIONS (#4303):** OMX install and update transactions now forward `NPM_CONFIG_PREFIX` and lowercase `npm_config_prefix` environment variables when set, ensuring ownership checks and npm operations target the selected global prefix.

### Documentation Improvements
- **ROUTE BULK READ-ONLY GITHUB MCP LOOKUPS THROUGH ONE EXPLORE SUBAGENT PASS IN THE AGENTS TEMPLATES (#4337):** Documentation updated to route bulk read-only GitHub MCP lookups through the explore subagent pass in the AGENTS templates, improving performance for large-scale GitHub operations.

## Compatibility

No breaking changes. Release-coupled metadata (`package.json`, `package-lock.json`, Cargo workspace, and plugin metadata) all report `0.22.42`.

## Verification

- Dev CI gate on candidate commit verified.
- Release branch to be merged to main with two-parent merge commit.

## Contributors

Thanks to the contributors who made this release possible.

**Full Changelog**: [`v0.22.41...v0.22.42`](https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.41...v0.22.42)

—
*[Release brought to you by the OMX team]*
