# oh-my-codex v0.28.4

Original target date: 2026-12-23

## Highlights

- **Guarded and native tmux literal sends:** guarded and native tmux sends now route literal payloads through the shared literal argv encoder and quote `;` command separators, preserving trailing `;` payloads and passing literal text after `--` (#4833; #4330).
- **Team progress evidence activity cache:** team progress evidence reuses a short-lived per-path git activity cache when polling the same worktrees on each tick, avoiding repeated git activity reads (#4834; #4326).
- **External policy projection placement:** managed `AGENTS.md` refresh now preserves an external user policy projection located outside the managed block instead of relocating it when regenerating the managed content (#4835; #4523).
- **Blank-padded user policy at end of managed digest:** managed-digest stripping now recognizes a user policy block padded with blank lines at the end of the digest and removes both surrounding separators, ignoring the blank-padded policy block (#4836; #4578).

## Versioning

Patch bump from `0.28.3` to `0.28.4` per owner directives 2026-12-16 (decide version from actual change content, not conventional-commit prefix). Included PRs: #4833, #4834, #4835, #4836. All fix existing behavior without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

## Compatibility

No changes to configuration schemas, CLI surface, hooks, or persisted state.

## Verification

`release/v0.28.4` carries `dev` `4082174d9f077a7ab7aa190e5c044a70f3a2f4cc` (PRs #4833, #4834, #4835, #4836) merged on top of `main` `10c840efb7e78bf52917704cf4f6994e106d84f3` (v0.28.3). Version sync is checked with `node dist/scripts/check-version-sync.js --tag v0.28.4`, and `RELEASE_BODY.md` carries the v0.28.4 heading validated by `generate-release-body`. Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.28.4.md`.

## Contributors

Thanks to Bellman.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.28.3...v0.28.4
