# oh-my-codex v0.36.2

Original target date: 2027-01-01

## Highlights

- **Native subagent ownership now requires explicit Leader proof:** a thread is recorded as the native Leader only when its root transcript metadata proves it is the selected session's root thread, bound to that session. A session pointer or parent reference on its own no longer marks a thread as the Leader (#5115, fixes #5002, supersedes #5006).
- **Verified child ownership still covers completion and reviewer tracking:** subagent children whose ownership is already verified keep that ownership, so completion tracking and reviewer tracking continue to work (#5115).
- **Unknown ownership withholds leader-scoped effects and turn-complete hook dispatch:** when ownership cannot be proven, leader-scoped effects and turn-complete hook dispatch are withheld instead of guessed, and the turn log records `ownership: "unknown"` (#5115).

## Compatibility notes

- No new command, option, config source, or file section is added, and no configuration change is needed.
- Verified child ownership is unchanged for completion and reviewer tracking. A verified child's completion no longer advances the Leader's active-mode iteration.
- Sessions whose transcript cannot prove root-thread ownership are no longer treated as the Leader, so leader-scoped effects and turn-complete hook dispatch are withheld for them.
- This also applies to a real root session whose transcript is missing or unreadable. Such a session no longer gets repair or reopen guidance, and repeated events from it can add repeated turn-log lines and warnings.
- A session marked as a subagent in its transcript metadata but without a parent is quarantined as an invalid child.

## Versioning rationale

This is a patch release: #5115 is a behavioral bug fix to native subagent ownership proof and hook dispatch, with no new command, option, config source, or file section. #5135 is test-only, and #5133 brings v0.36.1 back into `dev` and bumps the base version to 0.36.2. Included PRs: #5133, #5135, #5115.

## Merged PR inventory

- [#5133](https://github.com/Yeachan-Heo/oh-my-codex/pull/5133) chore(dev): sync dev with main v0.36.1 and bump base version to 0.36.2
- [#5135](https://github.com/Yeachan-Heo/oh-my-codex/pull/5135) test(ask): simulate the platform only in the advisor process
- [#5115](https://github.com/Yeachan-Heo/oh-my-codex/pull/5115) fix(subagents): require explicit leader proof for native ownership (fixes #5002, supersedes #5006)

## Contributors

Thanks to @iqdoctor for reporting #5002 and reviewing #5115, and to @ev78394 for reporting #5134 and confirming the fix (#5135) on macOS arm64.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.36.1...v0.36.2
