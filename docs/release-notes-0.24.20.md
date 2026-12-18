# oh-my-codex v0.24.20

Original target date: 2026-12-18

## Highlights

- **Detached launch HUD split follows active state:** Detached tmux launches now reuse the launch-time height resolver from the inside-tmux launch path for the initial HUD split and every finalize resize hook, so active ultragoal/team/native-agent layout gets the bounded taller split instead of the hardcoded 2-line default (#4725).
- **Pristine standalone legacy model tables are recognized:** Legacy `AGENTS.md` inspection, `omx setup`, and `omx uninstall` now recognize a model-table-only `OMX:MODELS` managed section without an ownership record whose table matches the rendered block for either Team mode as known-pristine guidance, so uninstall removes the managed table while preserving user guidance and malformed or locally edited tables remain conservatively skipped or reported (#4724).

## Fixes / compatibility notes

- Run `omx update` to upgrade.
- No dependency changes in this release.

## Versioning rationale

Patch bump from `0.24.19` to `0.24.20` per owner directives 2026-12-16. Included PRs: #4724, #4725. Both are fixes to detached launch HUD sizing and legacy guidance recognition without a new configuration source, new CLI surface, or new file/section, so this is a patch release.

## Merged PR inventory

- [#4725](https://github.com/Yeachan-Heo/oh-my-codex/pull/4725) fix(hud): size detached launch HUD from active state (#4326) (@Yeachan-Heo)
- [#4724](https://github.com/Yeachan-Heo/oh-my-codex/pull/4724) fix(guidance): recognize pristine legacy standalone model tables (#4523) (@Yeachan-Heo)

Note: #4726 is the previous release PR for v0.24.19 and is excluded from this range.

## Validation

See [docs/qa/release-readiness-0.24.20.md](./qa/release-readiness-0.24.20.md).
