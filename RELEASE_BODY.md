# oh-my-codex v0.22.70

Original target date: 2026-12-15

## Highlights

- Setup preserves locally edited managed AGENTS.md regions (#4582), managed-region conflicts have a backup recovery path (#4589), and forced guidance refresh backs up edited managed regions before rewriting (#4590).
- Guidance refresh preserves AGENTS.md when user policy boundaries are malformed (#4586), resolves the session overlay under the configured state root (#4584), and validates AGENTS.md references before rendering (#4592).
- agents-init renders root guidance from persisted setup capabilities (#4587), and setup refreshes the explicit model block when Team mode is disabled (#4588).
- HUD reuses leader-owner probes while pane layout is stable (#4585) and reuses pane snapshots for session attachment (#4591).

## Compatibility

No migration steps. Run `omx update` to upgrade.

## Verification

Dev CI passed for candidate `639df4d00e1ad61462be9c380c87fbae70c7af70` and `release/0.22.70` merges `dev` `1afb1fbfe9343390eed8b85bcf4c8ea0f7e5b7e3` into `main` `16d42eeb69a3e9a9602743356b5f6012428f419d`. Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.22.70.md`.

## Contributors

Thanks to @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.69...v0.22.70
