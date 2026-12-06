# oh-my-codex v0.22.40

## Summary

Patch release includes question answer submission timing improvements and documentation updates.

## Key Improvements

### Question Answer Submission
- **WAIT BEFORE SUBMITTING RETURNED ANSWERS (#4328):** Question answers are now inserted, then submitted with one named Enter after a 200 ms settle delay so they no longer stay as unsent drafts. Contributor: @iqdoctor.

### Documentation
- **KEEP $OH-MY-CODEX LITERAL IN TMUX PROMPTS (#4305):** Documentation updated to keep `$oh-my-codex` literal in tmux prompt examples. Contributor: @iqdoctor.
- **LIST CARGO AS A PREREQUISITE FOR NPM TEST (#4325):** Documentation updated to list Cargo as a prerequisite for npm test. Contributor: @wufei-png (first contribution).

## Runtime Behavior

- **Answer Submission Timing:** Question answers submitted via tmux now include a 200 ms settle delay before the Enter key to work around Codex's input suppression window.

## Compatibility

No breaking changes. Release-coupled metadata (`package.json`, `package-lock.json`, Cargo workspace, and plugin metadata) all report `0.22.40`.

## Verification

- Dev CI gate on candidate commit verified.
- Release branch to be merged to main with two-parent merge commit.

## Contributors

Thanks to @iqdoctor for question answer timing improvements and documentation refinements, and @wufei-png for first contribution to the documentation.

**Full Changelog**: [`v0.22.39...v0.22.40`](https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.39...v0.22.40)

—
*[Release brought to you by the OMX team]*
