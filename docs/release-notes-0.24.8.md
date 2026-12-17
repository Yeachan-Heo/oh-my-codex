# oh-my-codex v0.24.8

Original target date: 2026-12-17

## Highlights

- **Guidance refresh preserves edited external policy projection without baseline:** setup refresh keeps a locally edited or moved external policy projection instead of stripping it from the comparison when no ownership baseline exists (#4675).
- **Guidance merge avoids duplicate model tables:** merging AGENTS guidance removes detached OMX-owned model tables before wrapping generated guidance, preventing a second `OMX:MODELS` block (#4677).
- **HUD owner liveness checks stay active with observed live panes:** observed live leader and HUD panes now only skip the whole-server tmux probe; session owner liveness is still consulted so orphaned HUD watchers are reaped (#4676).

## Fixes / compatibility notes

- Run `omx update` to upgrade.
- No dependency changes in this release.

## Versioning rationale

Patch bump from `0.24.7` to `0.24.8` per owner directive 2026-12-16. Included PRs: #4675, #4676, #4677. All are fixes to existing guidance, setup, and HUD surfaces without a new configuration or CLI surface, so this is a patch release.

## Merged PR inventory

- [#4675](https://github.com/Yeachan-Heo/oh-my-codex/pull/4675) fix(guidance): preserve edited policy projection without baseline (#4523) (@Yeachan-Heo)
- [#4676](https://github.com/Yeachan-Heo/oh-my-codex/pull/4676) fix(hud): keep owner liveness checks with observed live panes (#4326) (@Yeachan-Heo)
- [#4677](https://github.com/Yeachan-Heo/oh-my-codex/pull/4677) fix(guidance): avoid duplicate model table when merging AGENTS guidance (#4578) (@Yeachan-Heo)

Note: #4674 is the previous release PR for v0.24.7 and is excluded from this range.

## Validation

See [docs/qa/release-readiness-0.24.8.md](./qa/release-readiness-0.24.8.md).
