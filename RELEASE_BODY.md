# oh-my-codex v0.31.2

Original target date: 2026-12-26

## Highlights

- **Idle watcher reads reduced:** the notify fallback watcher now resolves `hud-state.json` once per idle active-team cycle and shares it with leader staleness and fallback auto-nudge (#4983), threads the active team manifest/config already loaded during watcher resolution into leader nudge and progress-evidence reads so `manifest.v2.json` is read once per idle cycle (#4985), and reuses the watcher's phase document in the candidate team-state scan so `phase.json` reads drop from about seven to about six per idle cycle while terminal/shutdown guards keep fresh reads (#4986; #4326).
- **Windows npm launches fixed:** build and compiled-CI scripts now route `npm.cmd` through `cmd.exe` on Windows, avoiding `EINVAL` on Node.js >= 20 while leaving non-Windows behavior unchanged (#4984; thanks @luxiaoyu070).

## Versioning

Patch bump from `0.31.1` to `0.31.2` per owner directives 2026-12-16 (decide version from actual change content, not the conventional-commit prefix). Included PRs: #4983, #4984, #4985, #4986. All four are fixes: internal watcher read reuse and shutdown-race detection plus a Windows `npm.cmd` spawn fix. None adds a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability, so this is a patch release rather than a minor release.

## Compatibility

No breaking changes to existing configuration schemas, hooks, or CLI command syntax. Optional precomputed state inputs were added to internal notify fallback watcher and leader nudge helpers; standalone callers keep the existing file reads and behavior (#4983, #4985, #4986). Windows batch launches now run through `cmd.exe`; non-Windows behavior is unchanged (#4984).

## Verification

`release/v0.31.2` carries `dev` `367900e18fce153067d3c37c2c895ef6640b8afb` (PRs #4983, #4984, #4985, #4986) merged on top of `main` `02c34f833716b657d3ec159a9eaf1553692a0046` (the merged `v0.31.1` release PR #4982) from `v0.31.1` (`02c34f833716b657d3ec159a9eaf1553692a0046`). Version sync is checked with `node dist/scripts/check-version-sync.js --tag v0.31.2`, and `RELEASE_BODY.md` carries the v0.31.2 heading validated by `generate-release-body`. Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.31.2.md`.

## Contributors

Thanks to Bellman and @luxiaoyu070.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.31.1...v0.31.2
