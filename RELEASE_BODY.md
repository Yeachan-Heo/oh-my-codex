# oh-my-codex v0.27.2

Original target date: 2026-12-20

## Highlights

- **HUD native subagent path and turn count:** Native subagent lines in the HUD now include the tracked agent path (with the `/root/` prefix shortened) and a `turns:<N>` indicator once a subagent has run more than one turn; native hook `thread_spawn` metadata is persisted as `agent_path` in the subagent tracker and omitted from HUD output when unavailable (#4779).

## Versioning

Patch bump from `0.27.1` to `0.27.2` per owner directives 2026-12-16. Included PRs: #4779. It extends the existing HUD native subagent line with path and turn-count metadata already available from native subagent tracking, without adding a new configuration source, CLI surface, file/section, or workflow capability, so this is a patch release.

## Compatibility

No migration steps beyond running `omx update`. No dependency changes in this release. Existing subagent tracking state without `agent_path` remains valid, and path and turn-count fields are omitted from HUD output when absent or when the turn count is not greater than one.

## Verification

`release/v0.27.2` carries `dev` `6117a21b3ae5f99b1e3624f6a63d56ecd1713b55` via a two-parent merge on top of `main` `384ce6532caa790330d2086c76759f0c5aec297b` (v0.27.1). Dev CI run `50693356049` at `6117a21b` completed successfully. Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.27.2.md`.

## Contributors

Thanks to @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.27.1...v0.27.2
