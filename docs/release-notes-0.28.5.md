# oh-my-codex v0.28.5

Original target date: 2026-12-24

## Changed

- The analyze skill now preserves source-provided forms verbatim; the capabilities lockfile was refreshed for the analyze skill surface (#4837).

## Fixed

- The notify fallback watcher reuses the active-team worker pane probe from resolved team state instead of probing panes again for leader nudges (#4839; #4326).
- Progressive-guidance measurement scopes measured `SessionStart` fragments to root sessions (#4840; #4524).
- Managed-digest stripping now ignores a blank-padded user policy block at the start of the digest (#4841; #4578).
- The HUD reuses the tick's validated pane snapshot for the tmux half of the authority liveness recheck (#4842; #4326).
- Progressive-guidance measurement now attributes Team-worker `SessionStart` fragments correctly (#4843; #4524).
- Tmux composer insertion now normalizes lone CR (as well as LF and CRLF) to a space so carriage returns cannot act as submit keypresses in literal payloads (#4844; #4330).
- Managed-digest stripping now ignores user policy blocks padded with multiple blank lines (#4845; #4578).
- Progressive-guidance measurement scopes conditional `SessionStart` fragment attribution (#4846; #4524).
- Managed baseline matching now handles policy blocks padded with blank lines (#4847; #4578).
- Leader-activity checks now read session-scoped HUD state (`sessions/<sessionId>/hud-state.json`) before falling back to the legacy root file, preventing stale leader nudges while the leader is active (#4848; #4326).

## Compatibility notes

- No changes to configuration, CLI surface, hooks, or persisted state.

## Versioning rationale

Patch bump from `0.28.4` to `0.28.5` per owner directives 2026-12-16 (decide version from actual change content, not conventional-commit prefix). Included PRs: #4837, #4839, #4840, #4841, #4842, #4843, #4844, #4845, #4846, #4847, #4848. All fix existing behavior or update skill documentation without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

## Merged PR inventory

- [#4837](https://github.com/Yeachan-Heo/oh-my-codex/pull/4837) docs(analyze): preserve source-provided forms verbatim (@iqdoctor)
- [#4839](https://github.com/Yeachan-Heo/oh-my-codex/pull/4839) fix(watcher): reuse active-team worker pane probe (#4326) (@Yeachan-Heo)
- [#4840](https://github.com/Yeachan-Heo/oh-my-codex/pull/4840) fix(guidance): scope measured SessionStart fragments to root sessions (#4524) (@Yeachan-Heo)
- [#4841](https://github.com/Yeachan-Heo/oh-my-codex/pull/4841) fix(guidance): ignore blank-padded user policy at start of managed digest (#4578) (@Yeachan-Heo)
- [#4842](https://github.com/Yeachan-Heo/oh-my-codex/pull/4842) fix(hud): reuse pane snapshot for authority liveness recheck (#4326) (@Yeachan-Heo)
- [#4843](https://github.com/Yeachan-Heo/oh-my-codex/pull/4843) fix(guidance): correct Team-worker SessionStart measurement attribution (#4524) (@Yeachan-Heo)
- [#4844](https://github.com/Yeachan-Heo/oh-my-codex/pull/4844) fix(notifications): normalize lone CR before tmux composer insertion (#4330) (@Yeachan-Heo)
- [#4845](https://github.com/Yeachan-Heo/oh-my-codex/pull/4845) fix(guidance): ignore multi-blank policy padding in managed digest (#4578) (@Yeachan-Heo)
- [#4846](https://github.com/Yeachan-Heo/oh-my-codex/pull/4846) fix(guidance): scope conditional SessionStart measurement attribution (#4524) (@Yeachan-Heo)
- [#4847](https://github.com/Yeachan-Heo/oh-my-codex/pull/4847) fix(guidance): match managed baselines with padded policy blocks (#4578) (@Yeachan-Heo)
- [#4848](https://github.com/Yeachan-Heo/oh-my-codex/pull/4848) fix(watcher): read session-scoped HUD leader activity (#4326) (@Yeachan-Heo)

## Validation

See [docs/qa/release-readiness-0.28.5.md](./qa/release-readiness-0.28.5.md).
