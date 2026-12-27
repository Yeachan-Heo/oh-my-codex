# oh-my-codex v0.29.0

Original target date: 2026-12-25

## Added

- Native subagents now reference their exact final outputs from Codex rollout files with sha256 verification, and `omx subagents output <thread-id> [--turn <turn-id>]` prints the exact final report of a completed native subagent turn (#4823; #4244).

## Fixed

- Session-context shared memory, priority notes, and wiki context are now withheld from native subagents (#4919; #4863).
- The progressive-guidance baseline now cites the source revision matching the measured template (#4920; #4524).
- The notify watcher now keeps terminal dispatch requests idle (#4921; #4326).
- Guidance inspect now warns on non-object setup preferences instead of assuming an object (#4922; #4578).
- Notify-hook dispatch is now queue-first when a Codex worker is busy (#4923; #4330).

## Compatibility notes

- Adds a new CLI subcommand, `omx subagents output`, and records exact final-output references in subagent tracking state.
- No breaking changes to existing configuration, hooks, or runtime delivery behavior.

## Versioning rationale

Minor bump from `0.28.15` to `0.29.0` per owner directives (decide version from actual change content, not conventional-commit prefix). Included PRs: #4823, #4919, #4920, #4921, #4922, #4923. PR #4823 adds a new user-facing capability and CLI behavior (`omx subagents output` plus exact final-output references), so this is a feature release rather than a patch release.

## Merged PR inventory

- [#4823](https://github.com/Yeachan-Heo/oh-my-codex/pull/4823) feat(subagents): reference exact final outputs and add output helper (#4244) (@Bellman)
- [#4919](https://github.com/Yeachan-Heo/oh-my-codex/pull/4919) fix(session-context): withhold shared context from native subagents (#4863) (@Bellman)
- [#4920](https://github.com/Yeachan-Heo/oh-my-codex/pull/4920) fix(guidance): align progressive baseline source revision (#4524) (@Bellman)
- [#4921](https://github.com/Yeachan-Heo/oh-my-codex/pull/4921) fix(watcher): keep terminal dispatch requests idle (#4326) (@Bellman)
- [#4922](https://github.com/Yeachan-Heo/oh-my-codex/pull/4922) fix(guidance): warn on non-object setup preferences in inspect (#4578) (@Bellman)
- [#4923](https://github.com/Yeachan-Heo/oh-my-codex/pull/4923) fix(notify-hook): queue-first busy Codex worker dispatch (#4330) (@Bellman)

## Validation

See [docs/qa/release-readiness-0.29.0.md](./qa/release-readiness-0.29.0.md).
