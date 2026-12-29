# oh-my-codex v0.32.3

Original target date: 2026-12-29

## Highlights

- **Completion stays pending after an empty goal readback:** an Ultragoal completion checkpoint now rejects an explicit `get_goal` null readback before migrating a legacy plan, and reports `Completion unverified: get_goal returned null.` instead of suggesting a new goal (#5064).
- **Goal creation is reserved for initial setup:** Ultragoal instructions now tell the agent to call `create_goal` only at initial setup, preserve the plan, ledger and evidence after a null readback, and retry only with a fresh `get_goal` snapshot showing the original goal complete (#5064).
- **Stop hook gives null-readback recovery guidance once:** when Stop can pair the checkpoint diagnostic with the current turn, it gives one recovery message and stays quiet when an active Stop continuation rephrases the same paired checkpoint; a new call or turn gets the guidance again (#5064).

## Documentation and chores

- Clarified the Setup section in the canonical `AGENTS.md` templates: run `omx setup --scope project` or `omx setup --scope user` when the task authorizes setup, and run `omx doctor` from the environment where OMX will launch (#5063).
- Brought the v0.32.2 release back into `dev` and set the version to 0.32.3 (#5061).

## Compatibility notes

- No action is needed. There are no other changes to configuration, hooks or command syntax.

## Versioning rationale

This is a patch release: its only user-facing code change is a fix (#5064), plus a documentation clarification (#5063) and the dev sync and version bump (#5061). None of the included PRs adds a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

## Merged PR inventory

- [#5064](https://github.com/Yeachan-Heo/oh-my-codex/pull/5064) fix(ultragoal): keep completion pending after a null goal readback (@ev78394)
- [#5063](https://github.com/Yeachan-Heo/oh-my-codex/pull/5063) Clarify setup authorization and scope in AGENTS templates (@ev78394)
- [#5061](https://github.com/Yeachan-Heo/oh-my-codex/pull/5061) chore(dev): sync dev with main v0.32.2 and bump base version to 0.32.3 (@Yeachan-Heo)

## Verification

`release/v0.32.3` is based on `dev` `f296213c7e2866cee618f62993b86639305f5ec4`, with version metadata already at `0.32.3`. The compare range `v0.32.2..f296213c7e2866cee618f62993b86639305f5ec4` has 5 commits and 3 PRs (#5061, #5063, #5064 listed above). `main` `4408a5310ae7a552ddc591559928130d15f8337b` (the merged `v0.32.2` release PR #5060) is already an ancestor of `dev` via PR #5061 merge `c777a5c47f780d770f88b03d2a6d698e7981bb2d` (dev sync commit `258f5db9631e6b662018fc685b1fd759f545e7d8`). Dev CI run `52624822868` for `f296213c7e2866cee618f62993b86639305f5ec4` completed successfully at `2026-12-29T22:42:14Z`. The v0.32.2 release is verified (GitHub release with 65 assets and npm `oh-my-codex@0.32.2`). Version sync is checked with `node dist/scripts/check-version-sync.js --tag v0.32.3`, and `RELEASE_BODY.md` carries the v0.32.3 heading validated by `generate-release-body`. Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.32.3.md`.

## Contributors

Thanks to Bellman and @ev78394.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.32.2...v0.32.3
