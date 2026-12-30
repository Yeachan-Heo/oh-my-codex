# oh-my-codex v0.32.4

Original target date: 2026-12-30

## Highlights

- **Leader reuses saved subagents for follow-up work:** under the Silver Rule, a follow-up on the same verified assignment (at minimum the same agent type and scope) reuses or resumes the assigned saved subagent whenever the host can continue that exact agent, before spawning a replacement. After a restart or network error (HTTP 4XX), each verified saved agent marked Unavailable is retried once before replacement; if the subagent capacity limit is full, confirmed stale or completed subagents are closed before retrying creation. Required first-round reviewers still start on a clean context (V1 `fork_context=false`, V2 `fork_turns="none"`), and SessionStart reopen guidance lists and retries Unavailable saved subagents with the same replacement fallback (#5040).
- **Leader delegates research and reviews:** the Conductor Golden Rule now states that the Main agent performs no broad searches across repository code or issue/PR/commit history and no reviews itself, delegating bounded research to `explore` and reviews to independent reviewer lanes; Conductor is the Leader's delegation contract rather than a separate workflow phase (#5040).
- **Wiki search keeps Vietnamese words whole:** the wiki query tokenizer now treats Latin Extended Additional (`U+1E00`-`U+1EFF`) as Latin letters, so Vietnamese words with stacked diacritics such as `cấu hình bảo mật` remain single tokens and no longer split into fragments that false-match unrelated pages (#5070).
- **Saved-subagent display cap follows Codex config:** the session-start saved-subagent reopen list now uses the subagent limit from Codex `config.toml` instead of a fixed 12. The V2 `[features.multi_agent_v2].max_concurrent_threads_per_session` setting takes precedence and excludes the root thread; otherwise `[agents].max_concurrent_threads_per_session` or `[agents].max_threads` is used. An absent or invalid setting falls back to 12, with a warning in the session-start context when the config cannot be read or parsed. Agents marked Unavailable are always listed, even beyond the cap, and zero capacity is preserved (#5071).

## Documentation and chores

- Updated canonical `AGENTS.md` templates and specialist-routing guidance to direct broad research across GitHub issues/PRs/reviews/commits, local issue trackers, or local VCS history into one bounded `explore` pass requesting concise verbatim evidence excerpts, permalinks or exact IDs, commit hashes, and repo-relative path:line refs (#5040).
- Brought the v0.32.3 release back into `dev` and set the version to 0.32.4 (#5069).
- Added tests for Vietnamese wiki tokenization, the Codex subagent display limit, and reopened saved-subagent session guidance (#5040, #5070, #5071).

## Compatibility notes

- No action is needed. The saved-subagent list now follows the subagent limit already set in Codex `config.toml` (the default remains 12 when the setting is absent or invalid); there are no other changes to OMX configuration, hooks or command syntax.

## Versioning rationale

This is a patch release: all three user-facing code changes are fixes (#5040, #5070, #5071), plus the dev sync and version bump (#5069). #5071 reads existing Codex `config.toml` subagent limits rather than adding a new OMX configuration source or CLI surface. None of the included PRs adds a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

## Merged PR inventory

- [#5071](https://github.com/Yeachan-Heo/oh-my-codex/pull/5071) fix(subagents): read reopen display cap from Codex config (@iqdoctor)
- [#5070](https://github.com/Yeachan-Heo/oh-my-codex/pull/5070) fix(wiki): keep Vietnamese words whole in query tokens (@ahad-hossin)
- [#5069](https://github.com/Yeachan-Heo/oh-my-codex/pull/5069) chore(dev): sync dev with main v0.32.3 and bump base version to 0.32.4 (@Yeachan-Heo)
- [#5040](https://github.com/Yeachan-Heo/oh-my-codex/pull/5040) fix(leader): restore Silver Rule subagent reuse (@iqdoctor)

## Verification

`release/v0.32.4` is based on `dev` `81414bd193f897873cee9276a19d92a634e9e711`, with version metadata already at `0.32.4`. The compare range `v0.32.3..81414bd193f897873cee9276a19d92a634e9e711` has 6 commits and 4 PRs (#5040, #5069, #5070, #5071 listed above). `main` `61d530db91628cb4bc4571ea337806530f358bea` (the merged `v0.32.3` release PR #5068) is already an ancestor of `dev` via PR #5069 merge `d2968990dea7c4de8c6705dbe3c16f0ec4b0186e` (dev sync commit `1ca7dd4c3f55acecc59e530c70b93e92b6c9442a`). Dev CI run `52648709578` for `eed58b868fe747c41f0d5e8771281cffa177973d` completed successfully at `2026-12-30T01:11:30Z`; PR #5071 then advanced `dev` to `81414bd193f897873cee9276a19d92a634e9e711`. The v0.32.3 release is verified (GitHub release with 65 assets at `2026-12-30T00:25:42Z`; npm `oh-my-codex@0.32.3` at `2026-12-30T01:14:10Z`). Version sync is checked with `node dist/scripts/check-version-sync.js --tag v0.32.4`, and `RELEASE_BODY.md` carries the v0.32.4 heading validated by `generate-release-body`. Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.32.4.md`.

## Contributors

Thanks to Bellman, @ahad-hossin, and @iqdoctor.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.32.3...v0.32.4
