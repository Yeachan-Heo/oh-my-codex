# Release readiness: v0.22.72

## Compare range

- Previous tag: `v0.22.71` (`a15abd85a59e415438acec5c2dc414ecdbd4a871`), main release merged in #4604.
- Candidate: `release/0.22.72` from `main` `a15abd85a59e415438acec5c2dc414ecdbd4a871`, with a two-parent merge of `dev` `02740b4470ceac8245548822339132c1c20eb725` (includes #4605, #4606, #4607, #4608, and #4609).
- Range: `v0.22.71..release/0.22.72` (5 merged PRs plus the dev merge and release prep commits).
- Ancestry: `git merge-base --is-ancestor v0.22.71 HEAD` passed.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.22.72.md](../release-notes-0.22.72.md) (5 PRs: #4605, #4606, #4607, #4608, #4609).
- Highlights: uninstall clears the AGENTS.md guidance baseline when it removes or rewrites managed AGENTS.md content (#4606) and skips rewriting edited managed content whose digest no longer matches the recorded baseline (#4608); AGENTS.md discovery wording and inline Team clauses render from template inputs and plugin-scope option fragments (#4607); the question composer avoids shared composer answer injection (#4605); HUD reads canonical team phase from the selected state root instead of the default cwd/env root (#4609).
- #4604 is the previous release PR for v0.22.71 and is excluded from this range.

## Local gates

- `npm ci`: passed
- `npm run build`: passed
- `npm run lint`: passed
- `npm run check:no-unused`: passed
- `npm run verify:generated`: passed (plugin bundle, capabilities lock, prompt guidance, catalog docs)
- `npm run verify:native-agents`: passed (18 installable native agents and 32 setup prompt assets)
- `npm run build:runtime`: passed (built `omx-runtime` at 0.22.72)
- `node dist/scripts/check-version-sync.js`: passed (`package=0.22.72 workspace=0.22.72`)
- Targeted tests: 444/444 passed across `renderer`, `state` and `ui` (question), `uninstall`, `setup-agents-overwrite`, `team-mode-agents-template-3699`, `hermes-bridge`, `tmux-composer`, `state` (HUD), and `code-review-skill-contract`; `npm run test:plugin-boundaries:compiled` passed 77/77.
- `generate-release-body.js` validation with a temporary local ref `v0.22.72` (removed after validation): passed; the template keeps all Highlights, the `## Contributors` section, and the correct `v0.22.71...v0.22.72` Full Changelog.
- `git diff --check`: passed.

## CI run IDs

- Dev CI for candidate `02740b4470ceac8245548822339132c1c20eb725`: [run 49729525309](https://github.com/Yeachan-Heo/oh-my-codex/actions/runs/49729525309), success (19 success / 10 skipped).
- Release candidate CI: pending PR/first push CI for `release/0.22.72`.

## Known gaps

- Full `npm test` was not run locally; dev CI passed on `02740b4470ceac8245548822339132c1c20eb725`.
- Promotion still requires green `CI Status` on the final release PR head, merge to `main`, tag-triggered release workflow success, and post-publication verification. Do not record publication until GitHub release and npm readback are verified.
