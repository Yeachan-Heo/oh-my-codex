# oh-my-codex v0.22.34

## Summary

Patch release includes supervision privacy refinements, documentation enhancements, release workflow improvements, and Team demo error handling.

## Key Improvements

### Supervision Privacy
- **REPLACE THE HOME DIRECTORY WITH ~ IN PUBLIC ISSUE DRAFTS (FIXES #4284) (#4286):** Supervision issue drafts now replace the user's home directory path with `~` to prevent leaking full filesystem paths in public environments.

### Documentation and Guides
- **EXPLAIN PERSISTENT STATE-LOCK NAMESPACE RETIREMENT (FIXES #3983) (#4285):** Documentation updated to explain the retirement of persistent state-lock namespaces and migration paths for affected users.

- **REFRESH OMX OPERATOR GUIDES (#4271):** Operator guides refreshed with updated best practices and current tooling recommendations.

- **FIX DEMO 6 MIXED-WORKER QUICK START (#4275):** Demo 6 quick start documentation corrected for mixed-worker deployments.

### Release and Team Improvements
- **RESTRICT PUBLISH ARTIFACT DOWNLOAD AND LET RERUNS RE-UPLOAD THE BUNDLE (FIXES #4278) (#4280):** Release workflow now restricts artifact downloads during publish and supports reruns to re-upload the bundle, preventing stale assets in release artifacts.

- **SURFACE TEAM DEMO CLEANUP ERRORS (#4276):** Team demo cleanup now surfaces errors instead of silently failing, improving visibility into demo lifecycle issues.

### Testing and Quality
- **REFRESH PLUGIN SETUP DOCUMENTATION ASSERTIONS (#4277):** Plugin setup documentation updated to reflect current assertion coverage and testing patterns.

## Runtime Behavior

- **Supervision:** Issue drafts now safely redact home directory paths to prevent private filesystem information leakage in public contexts.
- **Release Workflow:** Publish step now prevents stale artifacts and supports efficient reruns without manual intervention.
- **Team Demos:** Cleanup errors are now visible for debugging and troubleshooting.
- **Documentation:** Guides and demos updated to reflect current best practices for mixed-worker deployments and state management.

## Compatibility

No breaking changes. Release-coupled metadata (`package.json`, `package-lock.json`, Cargo workspace, and plugin metadata) all report `0.22.34`.

## Verification

- Dev CI gate on candidate commit verified.
- Release branch merged to main with two-parent merge commit.

## Contributors

Thanks to contributors for project memory enhancements, improved team launch context, and refined supervision tooling.

**Full Changelog**: [`v0.22.33...v0.22.34`](https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.33...v0.22.34)

—
*[Release brought to you by ev78394 and the OMX team]*
