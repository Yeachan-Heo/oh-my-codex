# oh-my-codex v0.32.0

Original target date: 2026-12-29

## Highlights

- **Set a token budget from Ultragoal commands:** `omx ultragoal create-goals` and `omx ultragoal add-goal` now accept `--token-budget <N>` (or `--token-budget=<N>`) to set a positive integer token budget for the Codex goal. In aggregate mode, `create-goals` applies one budget to the whole plan and `add-goal --token-budget` is rejected; in per-story mode, `create-goals` accepts a budget only for a single story and `add-goal` stores the budget on the new story. Leaving the option out keeps the existing behavior (#5046).
- **Plugin setup repair after updates:** `omx update` now repairs plugin-mode setup when the package is already current but setup is missing, stale, or points at a different install location, marketplace entry, or plugin cache. `omx doctor` now reports the active package, installed plugin versions, expected plugin version, marketplace registration, and setup completion as separate facts (#5030).
- **Ralplan `send_input` reviewer continuation:** Ralplan now accepts a V1 `send_input` message as reviewer continuation when it directly assigns a review or verification to the same tracked Architect or Critic from the current run, with a correlation ID, matching role, and the required review-continuation marker. Sending a message does not count as a completed review or verdict, and ambiguous, unrelated, retracted, or cross-session sends are ignored (#5028).
- **Folder names for any language:** Mission, autoresearch, and performance-goal names in non-Latin scripts now stay distinct instead of sharing a fallback folder name. Names keep letters, marks, and digits from any script, normalize Unicode, ignore invisible variation selectors, trim trailing separators, and stay within 255 UTF-8 bytes (#5024).
- **Session-less notifications stay in the right chat:** A turn-complete notification with no session ID is accepted when `OMX_SESSION_ID` matches the selected session, which is true for sessions launched through `omx`; without that variable, its thread ID must match one of the selected session's known IDs. Otherwise the notification is skipped and no session state is written (#5049; reported in #5044 by @maoxiao0314).

## Fixes

- Splitting or replacing an Ultragoal goal now keeps each new child goal's token budget in the plan, audit trail, and per-story handoff; if any child budget is not a positive integer, the whole change is rejected before the plan is modified (#5036).
- Ultragoal commands now reject missing or empty values before writing anything, including a flag followed immediately by another flag, an empty `=` value, or an empty `--goal`; a following `--json` can no longer be saved as a goal or objective (#5037).
- `omx ultragoal status` no longer reports a reconciliation error for a completed aggregate plan when an older replaced goal is still marked in progress; replaced goals are ignored when selecting the active goal (#5045).
- Ralplan ignores generic, interrupted, ambiguous, unrelated, retracted, and cross-session `send_input` sends; a failed `send_input` is recorded as a failed continuation, and Ralplan skill and contract docs were updated (#5028).
- `omx update` now refreshes plugin-mode setup when the package is already current but the setup-completion record is missing or old, the active package location changed, the local marketplace entry points elsewhere, the expected plugin cache for the chosen scope is missing or invalid, or the OMX plugin is missing or disabled in `config.toml`; setup records the configured package location and the install stamp follows the selected `CODEX_HOME`. README and getting-started docs updated (#5030).
- `omx setup` no longer leaves ownership records behind for native agent files it removed, including four retired roles, while preserving custom or unknown agent files and existing entries such as dangling links (#5023).
- Mission, autoresearch, and performance-goal folder names preserve letters, marks, and digits from any script, normalize Unicode, drop invisible variation selectors, trim trailing separators, and stay within 255 UTF-8 bytes (#5024).
- `omx session --limit` and `--context` now reject partly numeric values such as `1e3` instead of silently using the leading digits (#5026).
- When an `omx` launch in a worktree exits without a captured Codex session ID, the resume hint now prints the worktree path on its own line and shows `cd <worktree-path> && omx resume --last`; Codex and OMX session IDs are labeled separately (#5019).
- On Windows, repeated plugin hook registrations now work instead of failing after the first hook; the plugin cache live-pin record is opened read-write on Windows so its timestamp can be refreshed, with the same identity, link, content, and lock checks. POSIX still opens read-only (#5021; reported in #5020 by @grimmjoww).
- Blank or whitespace-only `OMX_DISPATCH_COOLDOWN_SECONDS` and `OMX_IDLE_COOLDOWN_SECONDS` values are now ignored instead of being treated as zero seconds (#5041).
- Per-event notification settings now respect `enabled: false` for a platform even when that platform is enabled globally; enabling a platform for a specific event still overrides a global disable, and OpenClaw or custom transports still work as fallbacks (#5048).
- Empty or whitespace-only wiki searches no longer score every page by title (#5042).
- URL reads now honor `maxRedirects: 0` instead of using the default, and parse quoted or semicolon-separated `charset` parameters in `Content-Type` correctly (#5047).

## Documentation and chores

- `CONTRIBUTING.md` now documents KISS contribution rules, replacing safeguards before deleting them, and links epic #3491 (#5029).
- Dev base version synced to `0.31.8` across `package.json`, `package-lock.json`, `Cargo.toml`, `Cargo.lock`, and `plugins/oh-my-codex/.codex-plugin/plugin.json` after merging `main` v0.31.7 into `dev` (#5022); this release bumps the same metadata to `0.32.0`.
- Dependency updates: `libc` from `0.2.191` to `0.2.192` (#5038) and `@biomejs/biome` from `2.6.11` to `2.6.12` (#5039).
- Progressive guidance measured-source baseline snapshots were refreshed for the Ralplan (#5028) and setup cleanup (#5023) changes.
- Ultragoal test expectation updated for the missing-value error from a bare `--token-budget` (#5050).

## Compatibility notes

- No breaking changes to existing configuration schemas, hooks, or CLI command syntax.
- `--token-budget` is optional; leaving it out keeps objective-only `create_goal` payloads. In aggregate mode `add-goal --token-budget` is rejected, and per-story `create-goals --token-budget` is rejected when it resolves to more than one story (#5046).
- ASCII workflow folder names keep their existing form; non-ASCII names now use Unicode-preserving folder names instead of the fallback name, with NFC normalization and a 255-byte component limit (#5024).
- `omx update` can run a plugin setup refresh even when the package version is already current when setup state is stale or incomplete (#5030).
- Ralplan `send_input` continuation requires the review-continuation marker; V2 `followup_task` and V1 `resume_agent` continuations are unchanged (#5028).
- If Codex was not launched through `omx` and the session file has no native session ID, a thread-only turn-complete notification is now skipped (#5049).

## Versioning rationale

Minor release from `0.31.8` to `0.32.0`: #5046 adds a new user-facing CLI option (`--token-budget` for `omx ultragoal create-goals` and `add-goal`). The remaining PRs are fixes, documentation, dependency updates, a test expectation update, and the dev sync/version bump. Included PRs: #5019, #5021, #5022, #5023, #5024, #5026, #5028, #5029, #5030, #5036, #5037, #5038, #5039, #5041, #5042, #5045, #5046, #5047, #5048, #5049, and #5050.

## Merged PR inventory

- [#5019](https://github.com/Yeachan-Heo/oh-my-codex/pull/5019) fix(resume): keep worktree context in no-ID exit fallback (#5018) (@Yeachan-Heo)
- [#5021](https://github.com/Yeachan-Heo/oh-my-codex/pull/5021) fix(plugin): open live-pin record read-write on Windows (#5020) (@Yeachan-Heo)
- [#5022](https://github.com/Yeachan-Heo/oh-my-codex/pull/5022) chore(dev): sync dev with main v0.31.7 and bump base version to 0.31.8 (@Yeachan-Heo)
- [#5023](https://github.com/Yeachan-Heo/oh-my-codex/pull/5023) fix(setup): retire native agent ownership records after cleanup (@ev78394)
- [#5024](https://github.com/Yeachan-Heo/oh-my-codex/pull/5024) fix(mission): keep non-ASCII names distinct in workflow slugs (@gtparkk)
- [#5026](https://github.com/Yeachan-Heo/oh-my-codex/pull/5026) fix(session): reject partly numeric --limit and --context values (@ahad-hossin)
- [#5028](https://github.com/Yeachan-Heo/oh-my-codex/pull/5028) fix(ralplan): recognize verified V1 send_input continuation (#5003) (@iqdoctor)
- [#5029](https://github.com/Yeachan-Heo/oh-my-codex/pull/5029) docs: document KISS rules in CONTRIBUTING (@iqdoctor)
- [#5030](https://github.com/Yeachan-Heo/oh-my-codex/pull/5030) Repair stale Codex marketplace registration after Node upgrades (@iqdoctor)
- [#5036](https://github.com/Yeachan-Heo/oh-my-codex/pull/5036) fix(ultragoal): preserve and validate child token budgets during steering (@zhusha483611-glitch)
- [#5037](https://github.com/Yeachan-Heo/oh-my-codex/pull/5037) fix(ultragoal): reject missing goal values before writing artifacts (@zhusha483611-glitch)
- [#5038](https://github.com/Yeachan-Heo/oh-my-codex/pull/5038) chore(deps): bump libc from 0.2.191 to 0.2.192 (@dependabot[bot])
- [#5039](https://github.com/Yeachan-Heo/oh-my-codex/pull/5039) chore(deps-dev): bump @biomejs/biome from 2.6.11 to 2.6.12 (@dependabot[bot])
- [#5041](https://github.com/Yeachan-Heo/oh-my-codex/pull/5041) fix(notifications): ignore blank cooldown env overrides (@xqnode)
- [#5042](https://github.com/Yeachan-Heo/oh-my-codex/pull/5042) fix(wiki): avoid matching empty or whitespace query strings against titles (@xqnode)
- [#5045](https://github.com/Yeachan-Heo/oh-my-codex/pull/5045) fix(ultragoal): ignore superseded goals in status reconciliation (#5032) (@Yeachan-Heo)
- [#5046](https://github.com/Yeachan-Heo/oh-my-codex/pull/5046) feat(ultragoal): support explicit CLI token budgets (#5035) (@Yeachan-Heo)
- [#5047](https://github.com/Yeachan-Heo/oh-my-codex/pull/5047) fix(url-reader): respect maxRedirects: 0 and quoted Content-Type charset (@xqnode)
- [#5048](https://github.com/Yeachan-Heo/oh-my-codex/pull/5048) fix(notifications): honor per-event platform enabled: false overrides in isEventEnabled (@xqnode)
- [#5049](https://github.com/Yeachan-Heo/oh-my-codex/pull/5049) fix(notify): bind session-less turn-complete events to the selected session (@Yeachan-Heo)
- [#5050](https://github.com/Yeachan-Heo/oh-my-codex/pull/5050) test(ultragoal): expect the missing-value error for a bare --token-budget (@Yeachan-Heo)

## Verification

`work/release-0.32.0` is based on `dev` `ffdd6e85cd89f0ab72d55e577d817b7e673857e1`, with version metadata bumped to `0.32.0`. The compare range `v0.31.7..ffdd6e85cd89f0ab72d55e577d817b7e673857e1` has 45 commits and 21 PRs (#5019 through #5050 listed above). `main` `c8fde41ae77622e5a939c7633fc9356c053db4a5` (the merged `v0.31.7` release PR #5017) is already an ancestor of `dev` via PR #5022 merge `06dfcd3bdac02d861deee2b93a70bad9607433c4`. Version sync is checked with `node dist/scripts/check-version-sync.js --tag v0.32.0`, and `RELEASE_BODY.md` carries the v0.32.0 heading validated by `generate-release-body`. Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.32.0.md`.

## Contributors

Thanks to Bellman, @ahad-hossin, @dependabot[bot], @ev78394, @grimmjoww, @gtparkk, @iqdoctor, @maoxiao0314, @xqnode, and @zhusha483611-glitch.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.31.7...v0.32.0
