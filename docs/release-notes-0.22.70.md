# oh-my-codex v0.22.70

Original target date: 2026-12-15

## Highlights

- **AGENTS.md lifecycle hardening:** setup preserves locally edited managed AGENTS.md regions (#4582); managed-region conflicts get backup recovery and forced refresh backs up edited regions before rewriting (#4589, #4590); refresh preserves AGENTS.md when user policy boundaries are malformed (#4586); agents-init preserves inline user policy blocks across refreshes (#4597); doctor shares malformed managed boundary diagnostics with setup and uninstall, and plugin-mode defaults skip byte-for-byte when managed boundaries are malformed (#4594).
- **Capability-aware guidance:** agents-init renders root guidance from persisted setup capabilities (#4587); refresh updates the explicit model block when Team mode is disabled (#4588); guidance references are validated before rendering (#4592); guidance rejects Team workflow references when Team is disabled (#4598); the session overlay and team worker artifacts resolve under the configured state root (#4584, #4596).
- **HUD performance and ownership:** leader-owner probes are reused while pane layout is stable (#4585), and pane snapshots are reused for session attachment and owner liveness (#4591, #4593). Owned HUD watchers now require a canonical leader pane id and never run without one; detached launches capture the leader pane id before creating the HUD pane (#4323; fixes #4320).
- **Documentation:** troubleshooting now covers AGENTS.md managed-region conflict backup recovery, with README guidance for user policy boundaries (#4589). Added a reproduction and tmux caller map for hook SDK composer submission failures (#4479).

## Fixes / compatibility notes

- No migration steps. Run `omx update` to upgrade.
- Guidance refresh paths preserve edited managed regions and explicit user policy instead of overwriting ambiguous content; conflicting managed regions are backed up for recovery.
- No dependency changes in this release.

## Merged PR inventory

- [#4323](https://github.com/Yeachan-Heo/oh-my-codex/pull/4323) fix(hud): never run an owned HUD without a leader pane id (@Yeachan-Heo; fixes #4320)
- [#4479](https://github.com/Yeachan-Heo/oh-my-codex/pull/4479) docs: reproduce hook SDK composer submission failure and map tmux callers (@Yeachan-Heo)
- [#4582](https://github.com/Yeachan-Heo/oh-my-codex/pull/4582) fix(setup): preserve locally edited managed AGENTS.md regions (@Yeachan-Heo)
- [#4584](https://github.com/Yeachan-Heo/oh-my-codex/pull/4584) fix(guidance): resolve session overlay under configured state root (@Yeachan-Heo)
- [#4585](https://github.com/Yeachan-Heo/oh-my-codex/pull/4585) perf(hud): reuse leader-owner probe while pane layout is stable (@Yeachan-Heo)
- [#4586](https://github.com/Yeachan-Heo/oh-my-codex/pull/4586) fix(guidance): preserve AGENTS.md when user policy boundaries are malformed (@Yeachan-Heo)
- [#4587](https://github.com/Yeachan-Heo/oh-my-codex/pull/4587) fix(agents-init): render root guidance from persisted setup capabilities (@Yeachan-Heo)
- [#4588](https://github.com/Yeachan-Heo/oh-my-codex/pull/4588) fix(setup): refresh explicit model block when Team mode is disabled (@Yeachan-Heo)
- [#4589](https://github.com/Yeachan-Heo/oh-my-codex/pull/4589) fix(setup): add AGENTS.md conflict backup recovery path (@Yeachan-Heo)
- [#4590](https://github.com/Yeachan-Heo/oh-my-codex/pull/4590) fix(guidance): back up edited managed AGENTS.md before forced refresh (@Yeachan-Heo)
- [#4591](https://github.com/Yeachan-Heo/oh-my-codex/pull/4591) perf(hud): reuse pane snapshot for session attachment (@Yeachan-Heo)
- [#4592](https://github.com/Yeachan-Heo/oh-my-codex/pull/4592) fix(guidance): validate AGENTS.md references before rendering (@Yeachan-Heo)
- [#4593](https://github.com/Yeachan-Heo/oh-my-codex/pull/4593) perf(hud): reuse pane snapshot for owner liveness (@Yeachan-Heo)
- [#4594](https://github.com/Yeachan-Heo/oh-my-codex/pull/4594) fix(guidance): share malformed managed boundary diagnostics (@Yeachan-Heo)
- [#4596](https://github.com/Yeachan-Heo/oh-my-codex/pull/4596) fix(guidance): resolve team worker artifacts under configured state root (@Yeachan-Heo)
- [#4597](https://github.com/Yeachan-Heo/oh-my-codex/pull/4597) fix(agents-init): preserve inline user policy blocks across refreshes (@Yeachan-Heo)
- [#4598](https://github.com/Yeachan-Heo/oh-my-codex/pull/4598) fix(guidance): reject Team workflow references when Team is disabled (@Yeachan-Heo)

Note: #4583 is the previous release PR for v0.22.69 and is excluded from this range.

## Validation

See [docs/qa/release-readiness-0.22.70.md](./qa/release-readiness-0.22.70.md).
