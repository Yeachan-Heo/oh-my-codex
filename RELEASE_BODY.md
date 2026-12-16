# oh-my-codex v0.22.72

Original target date: 2026-12-16

## Highlights

- Uninstall clears the stored AGENTS.md guidance baseline whenever it removes or rewrites managed AGENTS.md content, so a later setup does not treat preserved user guidance as a local managed edit (#4606); it skips rewriting edited OMX-managed AGENTS.md content whose digest no longer matches the recorded baseline (#4608).
- AGENTS.md discovery wording and inline Team clauses render from template inputs and plugin-scope option fragments (#4607).
- The question composer avoids shared composer answer injection (#4605).
- HUD reads canonical team phase from the selected state root instead of the default cwd/env root, avoiding descendant shadow phase overrides (#4609).

## Compatibility

No migration steps. Run `omx update` to upgrade.

## Verification

Dev CI passed for candidate `02740b4470ceac8245548822339132c1c20eb725`; `release/0.22.72` merges `dev` `02740b4470ceac8245548822339132c1c20eb725` (includes #4605, #4606, #4607, #4608, and #4609) for the eventual merge into `main` `a15abd85a59e415438acec5c2dc414ecdbd4a871`. Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.22.72.md`.

## Contributors

Thanks to @iqdoctor and @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.71...v0.22.72
