# oh-my-codex v0.28.6

Original target date: 2026-12-24

## Fixed

- Progressive-guidance measurement now attributes `SessionStart` fragments delivered to belonging native subagent sessions to the canonical leader session, and corrects the delivery claim and fragment condition table in `scripts/progressive-guidance/RESULTS.md` (#4850; #4524).
- The notify fallback watcher now enables the read-only process observation cache at startup so matching live process observations are reused across cycles for the 30s TTL instead of re-running platform process-identity probes every tick, while pid death still invalidates cached observations (#4851; #4326).

## Compatibility notes

- No changes to configuration, CLI surface, hooks, runtime delivery behavior, or persisted state.

## Versioning rationale

Patch bump from `0.28.5` to `0.28.6` per owner directives 2026-12-16 (decide version from actual change content, not conventional-commit prefix). Included PRs: #4850, #4851. Both fix existing measurement/reporting accuracy or internal watcher probe reuse without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

## Merged PR inventory

- [#4850](https://github.com/Yeachan-Heo/oh-my-codex/pull/4850) fix(guidance): attribute SessionStart fragments to canonical-session subagents (#4524) (@Yeachan-Heo)
- [#4851](https://github.com/Yeachan-Heo/oh-my-codex/pull/4851) fix(watcher): reuse process observation cache (#4326) (@Yeachan-Heo)

## Validation

See [docs/qa/release-readiness-0.28.6.md](./qa/release-readiness-0.28.6.md).
