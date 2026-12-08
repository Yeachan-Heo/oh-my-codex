# oh-my-codex v0.22.50

## Summary

Patch release includes runProcessTreeWithTimeout refinement, agent role resolution in ask, and task dependency validation.

## Key Improvements

### runProcessTreeWithTimeout Waits for Residual Process Group Cleanup
- **RUNPROCESSTREEWITHTIMEOUT WAITS FOR RESIDUAL PROCESS GROUP CLEANUP (#4369):** The `runProcessTreeWithTimeout` function now waits for the residual process group to be cleaned up (TERM-resistant descendants are swept with the configured signal at exit) before resolving, so callers no longer exit leaving live descendants.

### Agent Role Resolution in Plugin Installations
- **FIX(ASK): RESOLVE AGENT ROLES IN PLUGIN INSTALLATIONS (#4370):** `omx ask --agent-prompt` resolves agent roles from plugin installations and scoped Markdown/native overrides, and reports unknown roles or empty/invalid overrides before launching a provider.

### Task Dependency Validation
- **FIX(TEAM): VALIDATE TASK DEPENDENCIES BEFORE CREATION (#4371):** Team task creation validates task dependencies (unknown or invalid dependency IDs are rejected) before the task is created.

## Compatibility

No breaking changes. Release-coupled metadata (`package.json`, `package-lock.json`, Cargo workspace, and plugin metadata) all report `0.22.50`.

## Verification

- Dev CI gate on candidate commit verified.
- Release branch to be merged to main with two-parent merge commit.

## Contributors

Thanks to the contributors who made this release possible: @wufei-png and @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.49...v0.22.50

—
*[Release brought to you by the OMX team]*
