# oh-my-codex v0.22.64

## Summary

Patch release includes question-prompt return targeting, a single plugin-mode AGENTS.md confirmation, an npm publish CI gate, and smoke-test docs.

## Key Improvements

### Question prompts
- **FIX(QUESTION): PREFER HUD LEADER RETURN PANE (#4447):** Question prompts return to and size against the HUD leader pane when no explicit return pane is set; explicit `OMX_QUESTION_RETURN_PANE` overrides still win.

### Setup
- **FIX(CLI): DEDUPLICATE PLUGIN AGENTS.MD CONFIRMATION (#4448):** Plugin-mode `omx setup`/`omx update` asks once before replacing changed AGENTS.md defaults instead of asking twice; fixes #4446.

### CI/Release
- **CI(NPM): VERIFY EXACT RELEASE CANDIDATE BEFORE TRUSTED PUBLISH (#4436):** npm trusted publishing now requires passing CI evidence for the exact release tag and commit, and is skipped if that verification fails.

### Documentation
- **DOCS: CLARIFY STATE ISOLATION FOR OMX EXEC SMOKE TESTS (#4440):** Troubleshooting documents an isolated `omx exec` smoke test with a fresh `OMX_ROOT`, avoiding `session_pointer_owner_conflict` when another session owns the state root.

## Compatibility

No breaking changes. Release-coupled metadata (`package.json`, `package-lock.json`, Cargo workspace, and plugin metadata) all report `0.22.64`.

## Verification

- Dev CI gate on candidate commit verified.
- Release branch to be merged to main with two-parent merge commit.

## Contributors

Thanks to the contributors who made this release possible: @iqdoctor, @wufei-png, and @ev78394.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.63...v0.22.64

—
*[Release brought to you by the OMX team]*
