# oh-my-codex v0.31.4

Original target date: 2026-12-27

## Highlights

- **OMX resume selectors resolved safely:** `omx resume <omx-session-id>` and `omx resume --last` now resolve through validated lifecycle records, a unique native Codex UUID mapping, and matching transcript/cwd evidence before launch, failing closed on missing, malformed, ambiguous, or changed mappings and reporting liveness-aware session-pointer next steps on detached failures (#4992).
- **Inspection-only session-pointer guidance preserved:** malformed, unknown-schema, and foreign-cwd session pointers again report inspection-only guidance instead of owner conflicts (#4994).
- **Installed plugin worker skill preferred:** team worker bootstrap guidance now points workers to the enabled `oh-my-codex:worker` plugin skill first, with the legacy file paths as fallback (#4995).

## Versioning

Patch bump from `0.31.3` to `0.31.4` per owner directives 2026-12-16 (decide version from actual change content, not the conventional-commit prefix). Included PRs: #4992, #4994, #4995. All three are fixes: safe OMX resume selector resolution and pointer guidance, inspection-only classification for unusable session pointers, and worker skill discovery that favors the installed plugin skill. None adds a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability, so this is a patch release rather than a minor release.

## Compatibility

No breaking changes to existing configuration schemas, hooks, or CLI command syntax. `omx resume` now refuses missing, malformed, ambiguous, or changed OMX session mappings instead of forwarding an unverified selector to Codex, and `--last` no longer falls through to Codex when no eligible OMX launch exists (#4992). Malformed, unknown-schema, and foreign-cwd pointers return to inspection-only guidance while supported occupied pointers still abort as owner conflicts (#4994). Team worker prompts prefer `oh-my-codex:worker` and keep the legacy skill paths as fallback (#4995).

## Verification

`release/v0.31.4` carries `dev` `e715665c1135516be4bdb46c8ace52efe7736bb1` (PRs #4992, #4994, #4995) merged on top of `main` `295e075de0f4304a74e4b0b26001268fa654f888` (the merged `v0.31.3` release PR #4991) from `v0.31.3` (`295e075de0f4304a74e4b0b26001268fa654f888`). Version sync is checked with `node dist/scripts/check-version-sync.js --tag v0.31.4`, and `RELEASE_BODY.md` carries the v0.31.4 heading validated by `generate-release-body`. Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.31.4.md`.

## Contributors

Thanks to Bellman, @iqdoctor, and @ev78394.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.31.3...v0.31.4
