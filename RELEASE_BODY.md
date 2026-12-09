# oh-my-codex v0.22.55

## Summary

Patch release includes separate host-wide and per-session supervision report sections.

## Key Improvements

### Supervision Report Sections
- **FIX(SUPERVISION): SEPARATE HOST-WIDE AND PER-SESSION REPORT SECTIONS (#4404):** `omx supervision` report.md now gives each active session its own section, runs host-wide process/tmux checks once in a labelled host-wide section instead of repeating them per session, keeps finding fingerprint/dedupe/past-issue details, and keeps session-scoped checks under the selected session in the no-active-session fallback. Fixes #4403, reported by @iqdoctor.

## Compatibility

No breaking changes. Release-coupled metadata (`package.json`, `package-lock.json`, Cargo workspace, and plugin metadata) all report `0.22.55`.

## Verification

- Dev CI gate on candidate commit verified.
- Release branch to be merged to main with two-parent merge commit.

## Contributors

Thanks to the contributors who made this release possible: @iqdoctor and @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.54...v0.22.55

—
*[Release brought to you by the OMX team]*
