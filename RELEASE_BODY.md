# oh-my-codex v0.24.20

Original target date: 2026-12-18

## Highlights

- **Detached launch HUD split follows active state:** Detached tmux launches now reuse the launch-time height resolver from the inside-tmux launch path for the initial HUD split and every finalize resize hook, so active ultragoal/team/native-agent layout gets the bounded taller split instead of the hardcoded 2-line default (#4725).
- **Pristine standalone legacy model tables are recognized:** Legacy `AGENTS.md` inspection, `omx setup`, and `omx uninstall` now recognize a model-table-only `OMX:MODELS` managed section without an ownership record whose table matches the rendered block for either Team mode as known-pristine guidance, so uninstall removes the managed table while preserving user guidance and malformed or locally edited tables remain conservatively skipped or reported (#4724).

## Versioning

Patch bump from `0.24.19` to `0.24.20` per owner directives 2026-12-16. Included PRs: #4724, #4725. Both are fixes to detached launch HUD sizing and legacy guidance recognition without a new configuration source, new CLI surface, or new file/section, so this is a patch release.

## Compatibility

No migration steps. Run `omx update` to upgrade.

## Verification

Dev CI passed for candidate `e18e67ef732f391502d0fa3a3b1f0abbba7f5214` (run `50371021406`, 2 merged fixes: #4724, #4725); `release/0.24.20` carries that dev candidate via two-parent merge on top of `main` `408dc8774af07448b9e269405df941e40da838fa` (v0.24.19). Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.24.20.md`.

## Contributors

Thanks to @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.24.19...v0.24.20
