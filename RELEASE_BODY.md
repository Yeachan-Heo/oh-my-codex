# oh-my-codex v0.22.33

## Summary

Patch release includes project-memory directive management, team launch context enhancements, Codex review workflow improvements, and supervision refinements.

## Key Improvements

### Project Memory Enhancement
- **PROJECT-MEMORY DIRECTIVE IDS, LIST/REMOVE, EXPIRY, ONE SHARED INJECTOR (FIXES #4231) (#4233):** Project memory now supports directive IDs, list and remove operations, expiry tracking, and a single shared injector for consistent directive management across the project.

### Team Launch Context
- **SHOW CWD/DECOMPOSITION IN LAUNCH SUMMARY AND WARN ON TICKET IDS OUTSIDE A REPO (FIXES #4225) (#4228):** Launch summaries now display the current working directory and decomposition level, with new warnings for ticket IDs found outside the repository boundary.

### Beads and Hooks Improvements
- **ALLOW BEADS BD COMMANDS MIXED WITH NON-BD SHELL SEGMENTS (#4262):** Beads commands (`bd`) can now be freely mixed with regular shell commands without parser interference or false positives.

### Supervision Refinements
- **REPORT HOST-WIDE FINDINGS ONCE ACROSS SESSIONS (FIXES #4263) (#4265):** Supervision findings that apply to the entire host are now reported once globally instead of per-session, reducing noise and improving clarity.

### Code Review Workflow
- **INVOKE CODEX AFTER STANDALONE APPROVAL (#4269):** Code review workflow now triggers Codex review invocation after standalone approval for better integration with the review process.

## Runtime Behavior

- **Project Memory:** Directives can now be listed, removed, and tracked with IDs and expiry times through a unified injector.
- **Launch Context:** Team commands now show decomposition context and warn when ticket IDs reference outside the repository.
- **Beads Commands:** `bd` commands integrate naturally with shell segments without false positive detection.
- **Supervision:** Host-wide findings are now consolidated to reduce duplicate reporting across sessions.
- **Code Review:** Codex review is automatically invoked after standalone approval for streamlined workflows.

## Compatibility

No breaking changes. Release-coupled metadata (`package.json`, `package-lock.json`, Cargo workspace, and plugin metadata) all report `0.22.33`.

## Verification

- Dev CI gate on candidate commit verified.
- Release branch merged to main with two-parent merge commit.

## Contributors

Thanks to contributors for project memory enhancements, improved team launch context, and refined supervision tooling.

**Full Changelog**: [`v0.22.32...v0.22.33`](https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.32...v0.22.33)

—
*[repo owner's gaebal-gajae (clawdbot) 🦞]*
