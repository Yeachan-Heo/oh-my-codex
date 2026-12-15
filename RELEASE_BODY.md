# oh-my-codex v0.22.70

Original target date: 2026-12-15

## Highlights

- Setup preserves locally edited managed AGENTS.md regions (#4582), managed-region conflicts have a backup recovery path (#4589), and forced guidance refresh backs up edited managed regions before rewriting (#4590).
- Guidance refresh preserves AGENTS.md when user policy boundaries are malformed (#4586), resolves the session overlay under the configured state root (#4584), validates AGENTS.md references before rendering (#4592), rejects Team workflow references when Team is disabled (#4598), and resolves team worker artifacts under the configured state root (#4596).
- agents-init renders root guidance from persisted setup capabilities (#4587), preserves inline user policy blocks across refreshes (#4597), and setup refreshes the explicit model block when Team mode is disabled (#4588).
- Doctor shares malformed managed AGENTS.md boundary diagnostics with setup and uninstall, and plugin-mode AGENTS.md defaults skip byte-for-byte instead of overwriting malformed managed boundaries (#4594).
- HUD reuses leader-owner probes while pane layout is stable (#4585) and reuses pane snapshots for session attachment and owner liveness (#4591, #4593). Owned HUD watchers now require a canonical leader pane id and never run without one, with detached launches capturing the leader pane id before HUD creation (#4323; fixes #4320).
- Documented a reproduction and tmux caller map for hook SDK composer submission failures (#4479).

## Compatibility

No migration steps. Run `omx update` to upgrade.

## Verification

Dev CI passed for candidate `639df4d00e1ad61462be9c380c87fbae70c7af70`; `release/0.22.70` additionally merges `dev` `eb4ecdd1841cef4f27b18a1dc1aee872bda29b4a` (includes #4479 and #4323), `dev` `fd800ff3629aef34c1ac9c45375d9dfbc66c888e` (includes #4594), and `dev` `2e1ea69a7e4b3233c58b9d4a3850246163fc39e3` (includes #4593, #4596, #4597, and #4598) for the eventual merge into `main` `16d42eeb69a3e9a9602743356b5f6012428f419d`. Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.22.70.md`.

## Contributors

Thanks to @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.69...v0.22.70
