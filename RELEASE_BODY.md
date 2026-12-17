# oh-my-codex v0.24.8

Original target date: 2026-12-17

## Highlights

- **Guidance refresh preserves edited external policy projection without baseline:** setup refresh keeps a locally edited or moved external policy projection instead of stripping it from the comparison when no ownership baseline exists (#4675).
- **Guidance merge avoids duplicate model tables:** merging AGENTS guidance removes detached OMX-owned model tables before wrapping generated guidance, preventing a second `OMX:MODELS` block (#4677).
- **HUD owner liveness checks stay active with observed live panes:** observed live leader and HUD panes now only skip the whole-server tmux probe; session owner liveness is still consulted so orphaned HUD watchers are reaped (#4676).

## Versioning

Patch bump from `0.24.7` to `0.24.8` per owner directive 2026-12-16. Included PRs: #4675, #4676, #4677. All are fixes to existing guidance, setup, and HUD surfaces without a new configuration or CLI surface, so this is a patch release.

## Compatibility

No migration steps. Run `omx update` to upgrade.

## Verification

Dev CI passed for candidate `06152e3f214e7e7321a26fc95ef66cff7ccecb83` (3 merged fixes: #4675, #4676, #4677); `release/0.24.8` carries that dev candidate via two-parent merge on top of `main` `bfbb794d753e229e9eee8eae60cd79e896a66939` (v0.24.7). Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.24.8.md`.

## Contributors

Thanks to @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.24.7...v0.24.8
