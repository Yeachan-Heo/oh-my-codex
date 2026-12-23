# oh-my-codex v0.28.0

Original target date: 2026-12-23

## Changed

- **Leader session context through native SessionStart hooks:** removed the default `-c model_instructions_file` injection and `OMX_STARTUP_MODEL_INSTRUCTIONS_FILE` plumbing so Codex keeps its own base prompt and shared background server; the native `SessionStart` hook is now the single session-context channel across `startup`, `resume`, `clear`, `compact`, and `fork`, delivering standing directives, active modes, priority notes, project memory, native subagent routing, Team overlay, Ralph Ralplan-First Gate, compaction protocol, launch appendix, and dirty-worktree guidance. Launch-only state persists to `.omx/state/sessions/<id>/launch-context.json`; managed hooks align to the five-source matcher and set `additionalContextLimit: 0` on context-capable events; missing, disabled, incomplete, or untrusted native hooks now warn at launch without a `-c model_instructions_file` fallback. Explicit user `-c model_instructions_file=...` arguments still pass through (#4808).
- **Ralplan native dispatch contract:** documented the authoritative native Autopilot/Ralplan dispatch route and continued-lane expectations in the consensus-gate contract and Ralplan skill (#4811).

## Added

- **Ralplan native dispatch telemetry and replacement advisory:** while Ralplan is active, native `PreToolUse` hooks record privacy-safe Architect/Critic dispatch decisions in existing tracker state and hook logs, unexplained same-role replacements emit a non-blocking advisory naming the prior child id, `followup_task` continuation, and `new_lane_reason`, and leaders can record `requirements_changed` or `continuation_unavailable` through `omx state write`; no prompts or task text are persisted (#4814, #4816).

## Fixed

- **HUD native child lifecycle:** `SubagentStart` accepts top-level and nested parent-thread transcript metadata with `agent-<last-8-of-id>` fallback, completion preserves `native_started_at`, and trailing notify turn-complete events no longer resurrect completed native children (#4815; fixes #4813).

## Compatibility notes

- Run `omx update` and rerun `omx setup` to upgrade managed hooks: the managed `SessionStart` matcher now covers `startup|resume|clear|compact|fork` and context-capable hooks set `additionalContextLimit: 0`. Pre-existing installations warn with the missing coverage (`compact`, `fork`) until setup reruns.
- `OMX_STARTUP_MODEL_INSTRUCTIONS_FILE` is retired for leader launches; explicit user `-c model_instructions_file=...` still passes through. `OMX_MODEL_INSTRUCTIONS_FILE` and `OMX_BYPASS_DEFAULT_SYSTEM_PROMPT` remain internal Team worker/bootstrap surfaces.
- Session context no longer includes the session timestamp or codebase map; priority notes, directives, Team overlay, and Ralph/launch content are no longer arbitrarily truncated.
- Ralplan dispatch telemetry reuses existing tracker state and hook log; no new ledger file, hard gate, lock, retry mechanism, or configuration was added.

## Versioning rationale

Minor bump from `0.27.9` to `0.28.0` per owner directives 2026-12-16 (decide version from actual change content, not conventional-commit prefix). Included PRs: #4808, #4811, #4814, #4815, #4816. #4808 changes user-visible launch and session-context behavior (removes default `model_instructions_file` injection, makes native `SessionStart` hooks the sole session-context channel, updates managed hooks and launch warnings), and #4814 adds a user-facing Ralplan replacement advisory with structured reason recording plus persisted dispatch telemetry, so this is a minor release rather than a patch; #4811 and #4816 are tests/docs and hardening for #4809, and #4815 is a HUD fix.

## Merged PR inventory

- [#4808](https://github.com/Yeachan-Heo/oh-my-codex/pull/4808) fix: deliver leader session context through native SessionStart hooks (@Yeachan-Heo)
- [#4811](https://github.com/Yeachan-Heo/oh-my-codex/pull/4811) test(ralplan): reproduce native Autopilot Architect lane dispatch behavior (@Yeachan-Heo)
- [#4814](https://github.com/Yeachan-Heo/oh-my-codex/pull/4814) feat(ralplan): record native dispatch telemetry and replacement advisory (@Yeachan-Heo)
- [#4815](https://github.com/Yeachan-Heo/oh-my-codex/pull/4815) fix(hud): sync native child lifecycle with tracker roster (@Yeachan-Heo)
- [#4816](https://github.com/Yeachan-Heo/oh-my-codex/pull/4816) test(ralplan): cover native Autopilot/Ralplan e2e and harden dispatch telemetry (@Yeachan-Heo)

## Validation

See [docs/qa/release-readiness-0.28.0.md](./qa/release-readiness-0.28.0.md).
