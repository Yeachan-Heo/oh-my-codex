# oh-my-codex v0.24.13

Original target date: 2026-12-18

## Highlights

- **AGENTS.md refresh preserves policy block placement:** setup refresh now compares policy-free managed bytes so an otherwise unchanged `AGENTS.md` keeps inline `USER:OMX:POLICY` blocks byte-for-byte in their existing position, including CRLF line endings, instead of relocating them to the end (#4695).
- **Model table refresh ignores fenced marker examples:** `upsertAgentsModelTable` and setup's model-table-only refresh now mask fenced, indented, and inline `OMX:MODELS` / `OMX:AGENTS` marker examples in user-authored content, updating only live managed markers and classifying the live managed block (#4696).
- **HUD metrics follow the selected OMX root:** the HUD reader and notify-hook writer now resolve `metrics.json` through `omxRoot(cwd)`, matching session metric resets when `OMX_ROOT` or `OMX_STATE_ROOT` is set instead of reading and writing under the project cwd (#4697).

## Fixes / compatibility notes

- Run `omx update` to upgrade.
- No dependency changes in this release.

## Versioning rationale

Patch bump from `0.24.12` to `0.24.13` per owner directive 2026-12-16. Included PRs: #4695, #4696, #4697. All are fixes to existing AGENTS.md guidance refresh and HUD metrics surfaces without a new configuration or CLI surface, so this is a patch release.

## Merged PR inventory

- [#4695](https://github.com/Yeachan-Heo/oh-my-codex/pull/4695) fix(guidance): preserve policy block placement on AGENTS.md refresh (#4523) (@Yeachan-Heo)
- [#4696](https://github.com/Yeachan-Heo/oh-my-codex/pull/4696) fix(guidance): ignore fenced marker examples in model table refresh (#4578) (@Yeachan-Heo)
- [#4697](https://github.com/Yeachan-Heo/oh-my-codex/pull/4697) fix(hud): use selected OMX root for metrics (#4326) (@Yeachan-Heo)

Note: #4694 is the previous release PR for v0.24.12 and is excluded from this range.

## Validation

See [docs/qa/release-readiness-0.24.13.md](./qa/release-readiness-0.24.13.md).
