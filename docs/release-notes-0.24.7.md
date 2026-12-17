# oh-my-codex v0.24.7

Original target date: 2026-12-17

## Highlights

- **Uninstall clears stale AGENTS guidance baseline:** uninstall removes the stale AGENTS guidance ownership baseline after an interrupted rewrite (#4670).
- **Guidance refresh preserves edited legacy model tables:** refreshing guidance without an ownership baseline keeps edited legacy AGENTS model tables instead of overwriting them (#4671).
- **HUD owner liveness matches verified session aliases:** owner liveness checks match verified session aliases, keeping owned HUD watchers tied to their session (#4672).

## Fixes / compatibility notes

- Run `omx update` to upgrade.
- No dependency changes in this release.

## Versioning rationale

Patch bump from `0.24.6` to `0.24.7` per owner directive 2026-12-16. Included PRs: #4670, #4671, #4672. All are fixes to existing uninstall, guidance, and HUD surfaces without a new configuration or CLI surface, so this is a patch release.

## Merged PR inventory

- [#4670](https://github.com/Yeachan-Heo/oh-my-codex/pull/4670) fix(uninstall): remove stale AGENTS guidance baseline after interrupted rewrite (@Yeachan-Heo)
- [#4671](https://github.com/Yeachan-Heo/oh-my-codex/pull/4671) fix(guidance): preserve edited legacy model tables without a baseline (#4578) (@Yeachan-Heo)
- [#4672](https://github.com/Yeachan-Heo/oh-my-codex/pull/4672) fix(hud): match verified session aliases for owner liveness (#4326) (@Yeachan-Heo)

Note: #4673 is the previous release PR for v0.24.6 and is excluded from this range.

## Validation

See [docs/qa/release-readiness-0.24.7.md](./qa/release-readiness-0.24.7.md).
