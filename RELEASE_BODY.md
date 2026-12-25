# oh-my-codex v0.29.0

Original target date: 2026-12-25

## Highlights

- **Exact subagent final outputs and output helper:** native subagent tracking now records exact final-output references from Codex rollout files with sha256 verification, and `omx subagents output <thread-id> [--turn <turn-id>]` prints the exact final report of a completed native subagent turn (#4823; #4244).
- **Withhold shared context from native subagents:** session-context shared memory, priority notes, and wiki context are now withheld from native subagents (#4919; #4863).
- **Align progressive baseline source revision:** the progressive-guidance baseline now cites the source revision matching the measured template (#4920; #4524).
- **Keep terminal dispatch requests idle:** the notify watcher now keeps terminal dispatch requests idle (#4921; #4326).
- **Warn on non-object setup preferences in inspect:** guidance inspect now warns when setup preferences are not an object instead of treating them as one (#4922; #4578).
- **Queue-first busy Codex worker dispatch:** notify-hook dispatch is now queue-first when a Codex worker is busy (#4923; #4330).

## Versioning

Minor bump from `0.28.15` to `0.29.0` per owner directives (decide version from actual change content, not conventional-commit prefix). Included PRs: #4823, #4919, #4920, #4921, #4922, #4923. PR #4823 adds a new user-facing capability and CLI behavior (`omx subagents output` plus exact final-output references), so this is a feature release requiring a minor bump rather than a patch bump.

## Compatibility

Adds the `omx subagents output` CLI subcommand and exact final-output references in subagent tracking state. No breaking changes to existing configuration schemas, hooks, or runtime delivery behavior.

## Verification

`release/v0.29.0` carries `dev` `b75c9651f1a4383bd67ff5caeb199e33b6166b2f` (PRs #4823, #4919, #4920, #4921, #4922, #4923) merged on top of `main` `4ba0c90e9bd0bb2142b9ad118645af6606898dc3` (v0.28.15). Version sync is checked with `node dist/scripts/check-version-sync.js --tag v0.29.0`, and `RELEASE_BODY.md` carries the v0.29.0 heading validated by `generate-release-body`. Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.29.0.md`.

## Contributors

Thanks to Bellman.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.28.15...v0.29.0
