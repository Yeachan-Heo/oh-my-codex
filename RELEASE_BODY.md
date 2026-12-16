# oh-my-codex v0.22.71

Original target date: 2026-12-16

## Highlights

- Setup records the AGENTS.md guidance baseline even when an unchanged refresh skips rewriting the file (#4599), and refresh re-checks the planned AGENTS.md snapshot before moving, backing up, or writing managed and default guidance so edits made during refresh, overwrite prompts, or backups are preserved (#4600).
- The AGENTS.md template renderer supports `OMX:OPTION:<id>:ELSE` alternate bodies so inline Team clauses render from template fragments across Team-enabled and disabled modes (#4602).
- HUD frames resolve runtime state scope from one canonical session binding snapshot shared with session metadata and layout projection, avoiding repeated session-authority discovery and pointer reads on every tick (#4603).

## Compatibility

No migration steps. Run `omx update` to upgrade.

## Verification

Dev CI passed for candidate `4368c7f50e3db51fe55b450e547ca466712af88d`; `release/0.22.71` merges `dev` `4368c7f50e3db51fe55b450e547ca466712af88d` (includes #4599, #4600, #4602, and #4603) for the eventual merge into `main` `2b868565e2d3b33db9ab01fe1f3b42035f6a82f1`. Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.22.71.md`.

## Contributors

Thanks to @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.70...v0.22.71
