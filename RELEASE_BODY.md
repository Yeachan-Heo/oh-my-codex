# oh-my-codex v0.24.18

Original target date: 2026-12-18

## Highlights

- **Setup reports unverified external policy projection conflicts:** Setup now passes `externalPolicyProjectionVerified: false` consistently through the plugin-merge, plugin-default, and legacy paths, so a recordless `AGENTS.md` whose projected external policy was locally edited hits the shared `unverified-projection` conflict plan instead of being silently overwritten, leaving the file unchanged, writing the `.bak` backup, and printing the existing recovery command (#4715).
- **Legacy model-table edits are detected without a baseline:** `omx guidance inspect`, `omx doctor`, and `omx uninstall` now verify the `OMX:MODELS` block against rendered output for enabled and disabled team modes using the model table resolved from the target Codex home, so edits inside a legacy generated model table without an ownership baseline are flagged and uninstall skips the edited file (#4716).
- **HUD reconcile reaps malformed-leader owned panes:** Prompt-submit HUD reconciliation now preserves a valid parsed session identity when `OMX_TMUX_HUD_LEADER_PANE` is malformed and treats owned panes with no usable leader identity as orphans, preventing duplicate HUD strips beside stale panes while leaving another session's HUD panes untouched (#4717).

## Versioning

Patch bump from `0.24.17` to `0.24.18` per owner directives 2026-12-16. Included PRs: #4715, #4716, #4717. All are fixes to existing setup guidance conflict handling, baseline-less legacy model-table detection, and HUD reconcile reaping without a new configuration source, new CLI surface, or new file/section, so this is a patch release.

## Compatibility

No migration steps. Run `omx update` to upgrade.

## Verification

Dev CI passed for candidate `8fb30f35266f4f91976c5cc19916737e09627041` (run `50296925892`, 3 merged fixes: #4715, #4716, #4717); `release/0.24.18` carries that dev candidate via two-parent merge on top of `main` `9538d3f2c7a7d5dcbafafebcbe311f12a60fec8a` (v0.24.17). Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.24.18.md`.

## Contributors

Thanks to @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.24.17...v0.24.18
