# oh-my-codex v0.36.0

Original target date: 2026-12-31

## Highlights

- **`omx ultragoal complete-goals` checks for native goal tools before starting a story:** the command now reads the effective Codex config and exits 1 before starting or resuming a story when `[features].goals = false`. Trusted project config overrides user config. On exit nothing is written: `goals.json` and `ledger.jsonl` stay byte-identical, no story is marked `in_progress`, and an already `in_progress` story is not reset. Missing, unreadable, or malformed config does not block. The error names the config file to fix and tells you to set `[features].goals = true`, refresh the chat with `/goal` or start a new session, then rerun (#5125, reported by @zhusha483611-glitch for #5122).
- **New `--goal-tools-confirmed` option for `omx ultragoal complete-goals`:** skips the config check for sessions where goals were turned on at launch, for example with `--enable goals`, after you confirm `get_goal`, `create_goal`, and `update_goal` are callable (#5125, for #5122).
- **Deferred goal tools are handled by the Ultragoal skill instruction, not by a CLI error:** Codex 0.176.0 and newer defers the goal tools by default (`features.defer_goal_tools`). The CLI check only blocks on an explicit `[features].goals = false` and cannot see whether tools are deferred, so the Ultragoal skill now tells the agent to confirm `get_goal`, `create_goal`, and `update_goal` are callable, through `tool_search` if they are deferred, before running `complete-goals`. If a tool is not callable, the agent reports that the operator must enable `[features].goals = true` (and optionally set `[features].defer_goal_tools = false` for direct tools), refresh the chat with `/goal` or restart, then retry. If the tools are callable but the command reports `[features].goals = false`, the agent reruns it with `--goal-tools-confirmed` (#5125).
- **Leader guidance allows up to two retries of an unavailable saved agent:** after a restart or an HTTP 4XX network error, the Silver Rule guidance now permits up to two retries of a saved agent marked Unavailable before creating a replacement, instead of one (#5123 by @iqdoctor).

## Compatibility notes

- Users whose effective Codex config sets `[features].goals = false` will now see an error from `omx ultragoal complete-goals`, and no story starts or resumes. To fix it, set `[features].goals = true` in the config file named by the error, refresh the chat with `/goal` or start a new session, then rerun. If this session enabled goals at launch (for example with `--enable goals`) and all three goal tools are callable, rerun with `--goal-tools-confirmed` instead.
- Codex 0.176.0 and newer defer the goal tools by default. The deferred-tools case is handled by the Ultragoal skill instruction, not by a CLI error: the skill tells the agent to confirm the tools are callable through `tool_search` before running `complete-goals`. Setting `[features].defer_goal_tools = false` makes the tools direct.
- Missing or unreadable Codex config does not block, and trusted project config overrides user config. A story that is already `in_progress` is not reset when the command blocks.
- Leader guidance now permits up to two retries of a saved agent marked Unavailable after a restart or HTTP 4XX error before creating a replacement. No configuration change is needed.

## Versioning rationale

This is a minor release: #5125 adds a user-facing CLI option (`--goal-tools-confirmed` on `omx ultragoal complete-goals`), which is a new user-facing capability even though the PR is titled `fix(...)`. #5125 also adds the goal-tool check, #5123 changes the leader guidance retry count, #5124 is a test-only TypeScript fix, and #5121 brings the v0.35.1 release back into `dev` and bumps the base version to 0.35.2. Included PRs: #5121, #5123, #5124, #5125.

## Merged PR inventory

- [#5121](https://github.com/Yeachan-Heo/oh-my-codex/pull/5121) chore(dev): sync dev with main v0.35.1 and bump base version to 0.35.2
- [#5123](https://github.com/Yeachan-Heo/oh-my-codex/pull/5123) fix(leader): allow two Silver Rule retries (by @iqdoctor)
- [#5124](https://github.com/Yeachan-Heo/oh-my-codex/pull/5124) fix(test): handle optional worker checkpoint reason (by @iqdoctor)
- [#5125](https://github.com/Yeachan-Heo/oh-my-codex/pull/5125) fix(ultragoal): check for native goal tools before starting a story (issue #5122, reported by @zhusha483611-glitch)

## Contributors

Thanks to @zhusha483611-glitch for reporting issue #5122, and to @iqdoctor for #5123 and #5124.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.35.1...v0.36.0
