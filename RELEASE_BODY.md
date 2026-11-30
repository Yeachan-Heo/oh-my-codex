# oh-my-codex v0.22.30

## Summary

Patch release includes OMX state isolation per worktree, enhanced supervision tooling, Beads command stabilization, and skill/setup hardening.

## Key Improvements

### Worktree State Isolation
- **ISOLATE OMX STATE ROOT PER WORKTREE (#4245):** `omx --worktree=<name>` now resolves `OMX_ROOT` to the worktree path instead of the source checkout, so any number of worktree lanes can run from one repo without colliding on a single session pointer. The worktree's git `info/exclude` gets `.omx/` so OMX state never dirties it.

### New Supervision Features
- **OMX SUPERVISION — LIVE-SESSION HEALTH CHECKS AND TRIAGE (REFS #4217) (#4218):** New `omx supervision` command for live-session health checks and triage of active sessions.
- **CODEX-REVIEW-LOOP TO TRIGGER CODEX REVIEWS ON UNREVIEWED PR HEADS (#4235):** New supervision feature to automatically trigger Codex reviews on unreviewed PR heads.
- **ADD --LOW AND --MEDIUM LAUNCHER REASONING FLAGS (#4226):** New launcher flags for configurable reasoning levels.

### Beads Stabilization
- **ALLOW ANY BD INVOCATION IN EVERY PHASE; DROP THE BD PARSER (FIXES #4239) (#4247):** Beads commands are now allowed in all workflow phases with improved tokenization.
- **WARN WHEN BD OUTPUT IS PIPED INTO A NON-FILTER COMMAND (#4248):** Added warning when Beads output is piped into non-filter commands.
- **DO NOT AUTO-APPROVE BD COMMANDS CONTAINING SHELL SUBSTITUTION (#4249):** Fixed auto-approval logic for safer Beads command handling.
- **KEEP BEADS TRACKING SEPARATE FROM PROJECT-FILE PROTECTION (#4253):** Improved separation between Beads tracking and project-file protection.

### Setup and Skill Improvements
- **HONOR OMX_ROOT/OMX_STATE_ROOT FOR USER-SCOPE SETUP BACKUPS (FIXES #4236) (#4237):** User-scope setup backups now properly honor environment variables.
- **REQUIRE FULL LANE REPORTS FOR CUSTOM QUALITY GATES (#4243):** Custom quality gates now require full lane reports for more accurate validation.
- **PIN STABLE HOMEBREW NODE IN PLUGIN HOOK LAUNCHER (#4230):** Plugin hook launcher now uses stable Homebrew node version.

### Authority and Session Management
- **BACK OFF AUTHORITY CHILD SPAWNS WHILE CONTROL PLANE IS IDLE (#4219):** HUD authority child spawns now back off during idle periods, reducing resource usage.
- **CHECK ALL ACTIVE SESSIONS WITH CORRECT STATE AUTHORITY (#4223):** Supervision now checks all active sessions with correct state authority.

## Compatibility

No breaking changes. Release-coupled metadata (`package.json`, `package-lock.json`, Cargo workspace, and plugin metadata) all report `0.22.30`.

## Verification

- Dev CI gate on candidate commit verified.
- Release branch merged to main with two-parent merge commit.

## Contributors

Thanks to contributors for the supervision improvements, worktree state isolation, and Beads stabilization.

**Full Changelog**: [`v0.22.29...v0.22.30`](https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.29...v0.22.30)

—
*[repo owner's gaebal-gajae (clawdbot) 🦞]*
