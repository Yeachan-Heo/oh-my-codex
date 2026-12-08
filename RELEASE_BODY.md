# oh-my-codex v0.22.52

## Summary

Patch release includes terminal task event reconciliation after partial failures and plugin runner cleanup on hook timeouts.

## Key Improvements

### Terminal Task Event Reconciliation After Partial Failures
- **FIX(TEAM): TERMINAL TASK EVENTS RECONCILED AFTER PARTIAL FAILURES (#4379):** Team terminal task events are reconciled after partial failures (failed event appends, unreadable event logs, failed snapshot reads/writes, reopen after a failed first append, legacy UUID events), so each terminal task publishes exactly one event and waiters are not stranded.

### Plugin Runner Cleanup on Hook Timeout
- **FIX(HOOK): PLUGIN RUNNER CLEANUP ON TIMEOUT (#4382):** Hook plugin timeouts reap the plugin runner before killing its process group, cleaning up the plugin's owned descendants.

## Maintenance

- **CI: COMPILED NODE TESTS REQUIRE GROUPED MATRIX JOB (#4381):** CI now requires every compiled Node test to belong to a grouped matrix job.

## Compatibility

No breaking changes. Release-coupled metadata (`package.json`, `package-lock.json`, Cargo workspace, and plugin metadata) all report `0.22.52`.

## Verification

- Dev CI gate on candidate commit verified.
- Release branch to be merged to main with two-parent merge commit.

## Contributors

Thanks to the contributors who made this release possible: @wufei-png and @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.51...v0.22.52

—
*[Release brought to you by the OMX team]*
