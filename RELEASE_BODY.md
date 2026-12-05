# oh-my-codex v0.22.36

## Summary

Patch release includes OMX doctor hook conflict detection and HUD authority state improvements.

## Key Improvements

### OMX Doctor Enhancements
- **OMX DOCTOR WARNS WHEN OMX-MANAGED HOOKS ARE REGISTERED IN MULTIPLE LOCATIONS (FIXES #4301) (#4302):** `omx doctor` now warns when OMX-managed hooks are registered in both plugin-scoped hooks and the global hooks.json for the same events, recommending `omx setup --plugin`. Foreign hooks and global-only fallback are not flagged.

### HUD Authority Improvements
- **HUD AUTHORITY READS WATCHER IDLE STATE FROM OMX_ROOT STATE DIR (REFS #4215) (#4304):** The HUD authority now reads watcher idle state from the watcher's own state root (OMX_ROOT / OMX_STATE_ROOT, resolved against the session cwd). With a per-run OMX_ROOT, the idle backoff now engages, which cuts HUD CPU from repeated authority spawns.
- **HUD IDLE BACKOFF ALSO WATCHES THE OMX_ROOT STATE DIR (REFS #4215) (#4307):** When OMX_ROOT / OMX_STATE_ROOT points outside the session cwd, new mode state or team dispatch under that root now lifts the idle backoff immediately instead of waiting up to 60 seconds.

### Documentation
- **SUPERVISION PRIVACY AND CODE-REVIEW GUIDANCE (#4296):** Documentation updates for supervision privacy and code-review guidance.

## Runtime Behavior

- **Hook Conflict Detection:** `omx doctor` now detects when OMX-managed hooks are registered in multiple locations and recommends remediation.
- **HUD CPU Efficiency:** HUD authority now properly engages idle backoff per-session when using per-run OMX_ROOT, reducing unnecessary CPU overhead.

## Compatibility

No breaking changes. Release-coupled metadata (`package.json`, `package-lock.json`, Cargo workspace, and plugin metadata) all report `0.22.36`.

## Verification

- Dev CI gate on candidate commit verified.
- Release branch merged to main with two-parent merge commit.

## Contributors

Thanks to contributors for improved hook management and HUD efficiency.

**Full Changelog**: [`v0.22.35...v0.22.36`](https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.35...v0.22.36)

—
*[Release brought to you by ev78394 and the OMX team]*
