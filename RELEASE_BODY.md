# oh-my-codex v0.28.10

Original target date: 2026-12-24

## Highlights

- **Single ask boundary across AGENTS renders:** AGENTS renders now share one consistent ask boundary across managed and legacy guidance surfaces (#4878; #4863).
- **Steady-state leader nudge bookkeeping:** the notify watcher now skips unchanged leader nudge bookkeeping writes (#4879; #4326).
- **Root-only SessionStart fragments scoped to root sessions:** root-only `SessionStart` fragments are now withheld from Team workers (#4880; #4524).
- **CRLF collapsing in Team paste composer payloads:** Team paste composer payloads now collapse CRLF line endings (#4881; #4330).
- **Pristine model-table provider-note refresh:** pristine model-table provider-note drift is now refreshed (#4882; #4578).

## Versioning

Patch bump from `0.28.9` to `0.28.10` per owner directives 2026-12-16 (decide version from actual change content, not conventional-commit prefix). Included PRs: #4878, #4879, #4880, #4881, #4882. All fix existing AGENTS render guidance, notify watcher leader nudge bookkeeping writes, SessionStart fragment delivery to Team workers, Team paste composer CRLF handling, or pristine model-table provider-note drift without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

## Compatibility

No changes to configuration schemas, CLI surface, hooks, runtime delivery behavior, or persisted state.

## Verification

`release/v0.28.10` carries `dev` `c392a6abfd7ab75b51ac7c5423ea3e9d5e9369a4` (PRs #4878, #4879, #4880, #4881, #4882) merged on top of `main` `5b304babc82112d82ddb1804de43c640d1a56515` (v0.28.9). Version sync is checked with `node dist/scripts/check-version-sync.js --tag v0.28.10`, and `RELEASE_BODY.md` carries the v0.28.10 heading validated by `generate-release-body`. Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.28.10.md`.

## Contributors

Thanks to Bellman.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.28.9...v0.28.10
