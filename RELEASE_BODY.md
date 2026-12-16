# oh-my-codex v0.22.73

Original target date: 2026-12-16

## Highlights

- HUD authority state follows the selected state root, keeping owner/cooldown/lock files, state fingerprints, and watcher idle checks isolated per selected root and avoiding authority files under an unselected cwd root (#4612).
- AGENTS.md ownership checks recognize versioned generated guidance from stable machine markers and versioned baselines while keeping the legacy English heading contract for older files (#4613).

## Compatibility

No migration steps. Run `omx update` to upgrade.

## Verification

Dev CI passed for candidate `356d4819923457cb483e332262a96b06c94fe87a`; `release/0.22.73` merges `dev` `356d4819923457cb483e332262a96b06c94fe87a` (includes #4612 and #4613) for the eventual merge into `main` `3b2333c0974337c3e4307034053a630654e3b71c`. Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.22.73.md`.

## Contributors

Thanks to @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.72...v0.22.73
