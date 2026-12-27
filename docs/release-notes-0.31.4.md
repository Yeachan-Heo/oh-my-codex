# oh-my-codex v0.31.4

Original target date: 2026-12-27

## Highlights

- **OMX resume selectors resolved safely:** `omx resume <omx-session-id>` and `omx resume --last` now resolve through validated lifecycle records, a unique native Codex UUID mapping, and matching transcript/cwd evidence before launch, failing closed on missing, malformed, ambiguous, or changed mappings and reporting liveness-aware session-pointer next steps on detached failures (#4992).
- **Inspection-only session-pointer guidance preserved:** malformed, unknown-schema, and foreign-cwd session pointers again report inspection-only guidance instead of owner conflicts (#4994).
- **Installed plugin worker skill preferred:** team worker bootstrap guidance now points workers to the enabled `oh-my-codex:worker` plugin skill first, with the legacy file paths as fallback (#4995).

## Fixes

- `omx resume` now parses explicit OMX session ID selectors (`omx-<timestamp>-<suffix>`) before resume home preparation, rejects malformed selectors without launching Codex, resolves explicit OMX IDs and `omx resume --last` through validated lifecycle records and a unique native Codex UUID mapping with matching transcript and cwd evidence, reads lifecycle logs once per resolution, distinguishes lifecycle cwd from the launched effective cwd recorded via `OMX_EFFECTIVE_CWD`, revalidates the mapping at the launch boundary, and fails closed on missing, ambiguous, or changed mappings instead of forwarding an unverified selector to Codex (#4992).
- Session-pointer next-step guidance now reports live-attached owners with tmux attach guidance, live-unattached owners, verified-dead owners with a guarded native resume hint, and carries validated owner IDs and detached abort codes through conflict failures while keeping distinct-root `OMX_ROOT` guidance; startup and recovery keep inspection-only guidance for malformed, unknown-schema, and foreign-cwd pointers while still aborting before any pointer write (#4992, #4994).
- Team worker bootstrap instructions now direct workers to load the enabled plugin skill `oh-my-codex:worker` from its discovered `SKILL.md` path first, falling back to the legacy `~/.codex/skills/worker/SKILL.md`, `.codex/skills/worker/SKILL.md`, and repo `skills/worker/SKILL.md` paths; the plugin mirror, capabilities lock digest, and measured progressive-guidance baseline were refreshed (#4995).

## Compatibility notes

- No breaking changes to existing configuration schemas, hooks, or CLI command syntax.
- `omx resume` now fails closed on missing, malformed, ambiguous, or changed OMX session mappings, and `omx resume --last` no longer falls through to Codex when no eligible OMX launch exists (#4992).
- Malformed, unknown-schema, and foreign-cwd session pointers again use inspection-only guidance; usable pointers and supported-schema occupied pointers with unobservable live liveness still abort as owner conflicts (#4994).
- Team worker prompts prefer `oh-my-codex:worker` while retaining the legacy skill paths as fallback (#4995).

## Versioning rationale

Patch bump from `0.31.3` to `0.31.4` per owner directives 2026-12-16 (decide version from actual change content, not the conventional-commit prefix). Included PRs: #4992, #4994, #4995. All three are fixes: safe OMX resume selector resolution and pointer guidance, inspection-only classification for unusable session pointers, and worker skill discovery that favors the installed plugin skill. None adds a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability, so this is a patch release rather than a minor release.

## Merged PR inventory

- [#4992](https://github.com/Yeachan-Heo/oh-my-codex/pull/4992) fix(resume): resolve OMX sessions safely (@iqdoctor)
- [#4994](https://github.com/Yeachan-Heo/oh-my-codex/pull/4994) fix(session): preserve inspection guidance for unusable pointers (@ev78394)
- [#4995](https://github.com/Yeachan-Heo/oh-my-codex/pull/4995) fix(team): prefer the installed plugin worker skill (@ev78394)

## Verification

`release/v0.31.4` carries `dev` `e715665c1135516be4bdb46c8ace52efe7736bb1` (PRs #4992, #4994, #4995) merged on top of `main` `295e075de0f4304a74e4b0b26001268fa654f888` (the merged `v0.31.3` release PR #4991) from `v0.31.3` (`295e075de0f4304a74e4b0b26001268fa654f888`), with `scripts/progressive-guidance/RESULTS.md` baseline revision/measured-source fingerprint refreshed to the merged `dev` commit because #4992 changed a measured source (`src/scripts/codex-native-hook.ts`). Version sync is checked with `node dist/scripts/check-version-sync.js --tag v0.31.4`, and `RELEASE_BODY.md` carries the v0.31.4 heading validated by `generate-release-body`. Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.31.4.md`.

## Contributors

Thanks to Bellman, @iqdoctor, and @ev78394.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.31.3...v0.31.4
