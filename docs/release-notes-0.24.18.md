# oh-my-codex v0.24.18

Original target date: 2026-12-18

## Highlights

- **Setup reports unverified external policy projection conflicts:** Setup now passes `externalPolicyProjectionVerified: false` consistently through the plugin-merge, plugin-default, and legacy paths, so a recordless `AGENTS.md` whose projected external policy was locally edited hits the shared `unverified-projection` conflict plan instead of being silently overwritten. The file stays untouched, the `.bak` backup is written, and the existing recovery command is printed (#4715).
- **Legacy model-table edits are detected without a baseline:** `matchesKnownPristineLegacyAgentsGuidance` now checks the `OMX:MODELS` block against rendered output for enabled and disabled team modes using the model table resolved from the target Codex home, normalizing model and effort cells. `omx guidance inspect` and `omx doctor` warn on edited baseline-less model tables and `omx uninstall` skips the edited file instead of removing it (#4716).
- **HUD reconcile reaps malformed-leader owned panes:** Prompt-submit HUD reconciliation now preserves a valid parsed session identity when `OMX_TMUX_HUD_LEADER_PANE` is malformed, and `reapOrphanedSessionHudPanes` treats any owned pane whose matched session has no usable leader identity as an orphan. Stale panes with `not-a-pane` or `%01` leader metadata no longer survive beside duplicate HUD strips, while HUD panes owned by another session remain untouched (#4717).

## Fixes / compatibility notes

- Run `omx update` to upgrade.
- No dependency changes in this release.

## Versioning rationale

Patch bump from `0.24.17` to `0.24.18` per owner directives 2026-12-16. Included PRs: #4715, #4716, #4717. All are fixes to existing setup guidance conflict handling, baseline-less legacy model-table detection, and HUD reconcile reaping without a new configuration source, new CLI surface, or new file/section, so this is a patch release.

## Merged PR inventory

- [#4715](https://github.com/Yeachan-Heo/oh-my-codex/pull/4715) fix(setup): report unverified external policy projection conflicts (#4578) (@Yeachan-Heo)
- [#4716](https://github.com/Yeachan-Heo/oh-my-codex/pull/4716) fix(guidance): detect legacy model table edits without baseline (#4523) (@Yeachan-Heo)
- [#4717](https://github.com/Yeachan-Heo/oh-my-codex/pull/4717) fix(hud): reap malformed-leader owned HUD panes on reconcile (#4326) (@Yeachan-Heo)

Note: #4714 is the previous release PR for v0.24.17 and is excluded from this range.

## Validation

See [docs/qa/release-readiness-0.24.18.md](./qa/release-readiness-0.24.18.md).
