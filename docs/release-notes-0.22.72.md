# oh-my-codex v0.22.72

Original target date: 2026-12-16

## Highlights

- **AGENTS.md uninstall lifecycle:** uninstall clears the stored AGENTS.md guidance baseline whenever it removes or rewrites managed content (#4606), and skips rewriting edited OMX-managed content when its digest no longer matches the recorded baseline (#4608).
- **Guidance template rendering:** AGENTS.md discovery wording and inline Team clauses render from template inputs and plugin-scope option fragments (#4607).
- **Question composer isolation:** the question composer avoids shared composer answer injection, preventing answer collisions across shared composer sessions (#4605).
- **HUD team phase scope:** HUD reads canonical team phase from the selected state root instead of the default cwd/env root, avoiding descendant shadow phase overrides (#4609).

## Fixes / compatibility notes

- No migration steps. Run `omx update` to upgrade.
- Uninstall clears the AGENTS.md guidance baseline when it removes or rewrites managed content.
- HUD reads team phase from the selected state root.
- No dependency changes in this release.

## Merged PR inventory

- [#4605](https://github.com/Yeachan-Heo/oh-my-codex/pull/4605) fix(question): avoid shared composer answer injection (@iqdoctor)
- [#4606](https://github.com/Yeachan-Heo/oh-my-codex/pull/4606) fix(uninstall): clear AGENTS.md guidance baseline on rewrite (@Yeachan-Heo)
- [#4607](https://github.com/Yeachan-Heo/oh-my-codex/pull/4607) fix(guidance): render discovery wording from template inputs (@Yeachan-Heo)
- [#4608](https://github.com/Yeachan-Heo/oh-my-codex/pull/4608) fix(uninstall): skip edited AGENTS.md when baseline mismatches (@Yeachan-Heo)
- [#4609](https://github.com/Yeachan-Heo/oh-my-codex/pull/4609) fix(hud): read canonical team phase from selected state root (@Yeachan-Heo)

Note: #4604 is the previous release PR for v0.22.71 and is excluded from this range.

## Validation

See [docs/qa/release-readiness-0.22.72.md](./qa/release-readiness-0.22.72.md).
