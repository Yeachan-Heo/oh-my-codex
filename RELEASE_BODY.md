# oh-my-codex v0.28.0

Original target date: 2026-12-23

## Highlights

- **Native SessionStart hooks as the single leader session-context channel:** default `-c model_instructions_file` injection is removed so Codex keeps its own base prompt and shared background server; the native `SessionStart` hook now delivers standing directives, active modes, priority notes, project memory, native subagent routing, Team overlay, Ralph Ralplan-First Gate, compaction protocol, launch appendix, and dirty-worktree guidance across `startup`, `resume`, `clear`, `compact`, and `fork` (#4808).
- **Native hook readiness and managed-hook upgrades:** managed `SessionStart` matchers cover all five sources, context-capable hooks set `additionalContextLimit: 0` so large directives and Team overlays are not spilled, and launches warn when native session-context hooks are missing, disabled, incomplete, or untrusted with guidance to run `omx setup` (#4808).
- **Ralplan dispatch telemetry and replacement advisory:** native Autopilot/Ralplan dispatch decisions are recorded in existing tracker state and hook logs without prompts or task text, unexplained Architect/Critic replacements emit a visible non-blocking advisory, and leaders can record `requirements_changed` or `continuation_unavailable` through `omx state write` (#4814, #4816; #4811 adds the contract and regression coverage).
- **HUD native child lifecycle:** `SubagentStart` accepts top-level and nested parent-thread transcript metadata with `agent-<last-8-of-id>` fallback, completion preserves `native_started_at`, and trailing notify turn-complete events no longer resurrect completed native children (#4815; fixes #4813).

## Versioning

Minor bump from `0.27.9` to `0.28.0` per owner directives 2026-12-16 (decide version from actual change content, not conventional-commit prefix). Included PRs: #4808, #4811, #4814, #4815, #4816. #4808 changes user-visible launch and session-context behavior (removes default `model_instructions_file` injection, makes native `SessionStart` hooks the sole session-context channel, updates managed hooks and launch warnings), and #4814 adds a user-facing Ralplan replacement advisory with structured reason recording plus persisted dispatch telemetry, so this is a minor release rather than a patch; #4811 and #4816 are tests/docs and hardening for #4809, and #4815 is a HUD fix.

## Compatibility

Run `omx update` and rerun `omx setup` to upgrade managed hooks: the managed `SessionStart` matcher now covers `startup|resume|clear|compact|fork` and context-capable hooks set `additionalContextLimit: 0`. Pre-existing installations warn about missing coverage (`compact`, `fork`) until setup reruns. `OMX_STARTUP_MODEL_INSTRUCTIONS_FILE` is retired for leader launches; explicit user `-c model_instructions_file=...` still passes through, while `OMX_MODEL_INSTRUCTIONS_FILE` and `OMX_BYPASS_DEFAULT_SYSTEM_PROMPT` remain internal Team worker/bootstrap surfaces. Session context no longer includes the session timestamp or codebase map, and priority notes, directives, Team overlay, and Ralph/launch content are no longer arbitrarily truncated. No new ledger file, hard gate, lock, retry mechanism, or configuration was added for Ralplan telemetry.

## Verification

`release/v0.28.0` carries `dev` `f68e18ac6098542ecf52d25fc2084fceff87ea3c` (PRs #4808, #4811, #4814, #4815, #4816) on top of `main` `5ddf3c0d504dfb3f49b473926d1b65187225cd38` (v0.27.9). Version sync is checked with `node dist/scripts/check-version-sync.js --tag v0.28.0`, and `RELEASE_BODY.md` carries the v0.28.0 heading validated by `generate-release-body`. Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.28.0.md`.

## Contributors

Thanks to @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.27.9...v0.28.0
