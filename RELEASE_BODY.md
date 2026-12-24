# oh-my-codex v0.28.5

Original target date: 2026-12-24

## Highlights

- **Analyze skill source-form preservation:** the analyze skill now preserves source-provided forms verbatim (#4837).
- **HUD/watcher leader-activity and pane-probe reuse:** the notify fallback watcher reuses the active-team worker pane probe from resolved team state (#4839), the HUD reuses the tick's validated pane snapshot for authority liveness checks (#4842), and leader-activity checks read session-scoped HUD state before falling back to the legacy root file (#4848; #4326).
- **Progressive-guidance measurement attribution:** measurement now scopes `SessionStart` fragments to root sessions (#4840), attributes Team-worker fragments correctly (#4843), and scopes conditional fragment attribution (#4846; #4524).
- **Tmux composer CR normalization:** lone CR is normalized to a space alongside LF and CRLF before tmux composer insertion so carriage returns cannot act as submit keypresses (#4844; #4330).
- **Managed digest and baseline padding:** managed-digest stripping ignores blank-padded user policy at the start of the digest (#4841), ignores multi-blank policy padding (#4845), and baseline matching handles padded policy blocks (#4847; #4578).

## Versioning

Patch bump from `0.28.4` to `0.28.5` per owner directives 2026-12-16 (decide version from actual change content, not conventional-commit prefix). Included PRs: #4837, #4839, #4840, #4841, #4842, #4843, #4844, #4845, #4846, #4847, #4848. All fix existing behavior or update skill documentation without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

## Compatibility

No changes to configuration schemas, CLI surface, hooks, or persisted state.

## Verification

`release/v0.28.5` carries `dev` `e61320e8e10eba74bd1ad8beaebda87d2396a5fb` (PRs #4837, #4839, #4840, #4841, #4842, #4843, #4844, #4845, #4846, #4847, #4848) merged on top of `main` `94561357a392beafce08dfbd10b47a2529f4a963` (v0.28.4). Version sync is checked with `node dist/scripts/check-version-sync.js --tag v0.28.5`, and `RELEASE_BODY.md` carries the v0.28.5 heading validated by `generate-release-body`. Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.28.5.md`.

## Contributors

Thanks to Bellman and Valeriy Pavlovich.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.28.4...v0.28.5
