# Release readiness: v0.22.71

## Compare range

- Previous tag: `v0.22.70` (`2b868565e2d3b33db9ab01fe1f3b42035f6a82f1`), main release merged in #4595.
- Candidate: `release/0.22.71` from `main` `2b868565e2d3b33db9ab01fe1f3b42035f6a82f1`, with a two-parent merge of `dev` `4368c7f50e3db51fe55b450e547ca466712af88d` (includes #4599, #4600, #4602, and #4603).
- Range: `v0.22.70..release/0.22.71` (4 merged PRs plus the dev merge and release prep commits).
- Ancestry: `git merge-base --is-ancestor v0.22.70 HEAD` passed.

## PR inventory

- Full merged PR inventory with links and authors: [docs/release-notes-0.22.71.md](../release-notes-0.22.71.md) (4 PRs: #4599, #4600, #4602, #4603).
- Highlights: setup records the AGENTS.md guidance baseline on unchanged refresh (#4599) and re-checks the planned snapshot before moving, backing up, or writing managed and default guidance so concurrent edits made during refresh, overwrite prompts, or backups are preserved (#4600); the AGENTS.md template renderer supports inline `OMX:OPTION:<id>:ELSE` alternate bodies so Team clauses render from template fragments (#4602); HUD resolves runtime state scope from one canonical session binding snapshot shared with session metadata and layout projection (#4603).
- #4595 is the previous release PR for v0.22.70 and is excluded from this range.

## Local gates

- `npm ci`: passed
- `npm run build`: passed
- `npm run lint`: passed (Biome checked 957 files; only the pre-existing `biome.json` recommended-field deprecation notice)
- `npm run check:no-unused`: passed
- `npm run verify:generated`: passed (plugin bundle, capabilities lock, prompt guidance, catalog docs)
- `npm run verify:native-agents`: passed (18 installable native agents and 32 setup prompt assets)
- `npm run build:runtime`: passed (built `omx-runtime` at 0.22.71)
- `node dist/scripts/check-version-sync.js`: passed (`package=0.22.71 workspace=0.22.71`)
- Targeted tests: 256/256 passed across `setup-agents-overwrite`, `team-mode-agents-template-3699`, `prompt-team-routing`, `state` (HUD), and `state-paths`; `npm run test:plugin-boundaries:compiled` passed 77/77.
- `generate-release-body.js` validation with a temporary local ref `v0.22.71` (removed after validation): passed; the generated body keeps all Highlights, the `## Contributors` section, and the correct `v0.22.70...v0.22.71` Full Changelog. Local shortlog reports `Bellman <54757707+Yeachan-Heo@users.noreply.github.com>`, which maps to @Yeachan-Heo; the release-workflow API path emits that handle.
- `git diff --check`: passed.

## CI run IDs

- Dev CI for candidate `4368c7f50e3db51fe55b450e547ca466712af88d`: [run 49694615645](https://github.com/Yeachan-Heo/oh-my-codex/actions/runs/49694615645), success (19 success / 10 skipped).
- Release candidate CI: pending PR/first push CI for `release/0.22.71`.

## Known gaps

- Full `npm test` was not run locally; dev CI passed on `4368c7f50e`.
- Promotion still requires green `CI Status` on the final release PR head, merge to `main`, tag-triggered release workflow success, and post-publication verification. Do not record publication until GitHub release and npm readback are verified.
