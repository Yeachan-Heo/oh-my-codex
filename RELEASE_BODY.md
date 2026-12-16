# oh-my-codex v0.23.1

Original target date: 2026-12-16

## Highlights

- Setup prompts for plugin-mode AGENTS.md defaults only when the rendered content differs from the existing guidance, so unchanged files skip overwrite prompts and keep their ownership records (#4621).
- `omx guidance inspect` reports unreadable AGENTS.md ownership records as inspection errors with remediation guidance instead of treating them as missing or invalid (#4622).
- AGENTS.md and guidance-record writes are atomic via temp-file rename, and a failed write preserves the recorded ownership baseline (#4623).
- HUD layout reconcile hooks forward the observed leader owner as `OMX_SESSION_ID`, so reconcile hooks keep the observed leader owner even when the launch environment omits it (#4624).

## Compatibility

No migration steps. Run `omx update` to upgrade.

## Verification

Dev CI passed for candidate `b9d5d6c8bd4314d5569505a3fc875559f5568c57`; `release/0.23.1` merges `dev` `b9d5d6c8bd4314d5569505a3fc875559f5568c57` (includes #4621, #4622, #4623, and #4624) for the eventual merge into `main` `f96eaadb1d610f73e06af9a36ff1b987afe9c31d`. Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.23.1.md`.

## Contributors

Thanks to @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.23.0...v0.23.1
