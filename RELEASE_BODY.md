# oh-my-codex v0.28.9

Original target date: 2026-12-24

## Highlights

- **Measurement harness dirty-worktree docs:** the progressive-guidance measurement harness now documents and describes the dirty-worktree current-check behavior in `RESULTS.md` and `measure.mjs` (#4871; #4524).
- **Lock-free canonical team reads:** notify active-team discovery now reads canonical team manifests through lock-free snapshots instead of taking membership locks (#4874; #4326).
- **Guarded literal composer CR/LF handling:** guarded literal tmux composer payloads now normalize CR, LF, and CRLF to spaces so newlines cannot act as submit keypresses (#4875; #4330).
- **Padded policy blocks in pristine legacy checks:** pristine legacy guidance checks now accept files containing multiple independently padded policy blocks, and managed/model-only baselines compare against all known variants (#4876; #4578).
- **Team overlay scoped off native subagents:** the Team orchestrator overlay is now withheld from native subagent sessions (#4872; #4863).

## Versioning

Patch bump from `0.28.8` to `0.28.9` per owner directives 2026-12-16 (decide version from actual change content, not conventional-commit prefix). Included PRs: #4871, #4874, #4875, #4876, #4872. All fix existing measurement harness documentation, watcher team reads, guarded tmux literal composer handling, pristine legacy guidance matching, or session-context overlay delivery without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

## Compatibility

No changes to configuration schemas, CLI surface, hooks, runtime delivery behavior, or persisted state.

## Verification

`release/v0.28.9` carries `dev` `f21f5f51a16cbe785ee53f08a2861403a0472a8b` (PRs #4871, #4874, #4875, #4876, #4872) merged on top of `main` `7524c542abc258b11ed050cf22ed1482c332b7c2` (v0.28.8). Version sync is checked with `node dist/scripts/check-version-sync.js --tag v0.28.9`, and `RELEASE_BODY.md` carries the v0.28.9 heading validated by `generate-release-body`. Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.28.9.md`.

## Contributors

Thanks to Bellman.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.28.8...v0.28.9
