# oh-my-codex v0.24.13

Original target date: 2026-12-18

## Highlights

- **AGENTS.md refresh preserves policy block placement:** setup refresh now compares policy-free managed bytes so an otherwise unchanged `AGENTS.md` keeps inline `USER:OMX:POLICY` blocks byte-for-byte in their existing position, including CRLF line endings, instead of relocating them to the end (#4695).
- **Model table refresh ignores fenced marker examples:** `upsertAgentsModelTable` and setup's model-table-only refresh now mask fenced, indented, and inline `OMX:MODELS` / `OMX:AGENTS` marker examples in user-authored content, updating only live managed markers and classifying the live managed block (#4696).
- **HUD metrics follow the selected OMX root:** the HUD reader and notify-hook writer now resolve `metrics.json` through `omxRoot(cwd)`, matching session metric resets when `OMX_ROOT` or `OMX_STATE_ROOT` is set instead of reading and writing under the project cwd (#4697).

## Versioning

Patch bump from `0.24.12` to `0.24.13` per owner directive 2026-12-16. Included PRs: #4695, #4696, #4697. All are fixes to existing AGENTS.md guidance refresh and HUD metrics surfaces without a new configuration or CLI surface, so this is a patch release.

## Compatibility

No migration steps. Run `omx update` to upgrade.

## Verification

Dev CI passed for candidate `229247bc868f2de7fdf06f80df6679b0533e19b0` (3 merged fixes: #4695, #4696, #4697); `release/0.24.13` carries that dev candidate via two-parent merge on top of `main` `dfa7bcdfcea7ebd38064c3452c8aa85ee727f7d9` (v0.24.12). Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.24.13.md`.

## Contributors

Thanks to @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.24.12...v0.24.13
