# oh-my-codex v0.32.2

Original target date: 2026-12-29

## Highlights

- **Spaces around `OMX_OPENCLAW_CONFIG` no longer break OpenClaw:** a config path with leading or trailing spaces now loads. A value that is only spaces counts as unset, so OpenClaw uses `.omx-config.json` (#5056).

## Documentation and chores

- Brought the v0.32.1 release back into `dev` and set the version to 0.32.2 (#5059).

## Compatibility notes

- No action is needed. There are no other changes to configuration, hooks or command syntax.

## Versioning rationale

This is a patch release: its only user-facing change is a fix (#5056), plus the dev sync and version bump (#5059). None of the included PRs adds a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

## Merged PR inventory

- [#5056](https://github.com/Yeachan-Heo/oh-my-codex/pull/5056) fix(openclaw): trim OMX_OPENCLAW_CONFIG path in getOpenClawConfig (@xqnode)
- [#5059](https://github.com/Yeachan-Heo/oh-my-codex/pull/5059) chore(dev): sync dev with main v0.32.1 and bump base version to 0.32.2 (@Yeachan-Heo)

## Verification

`release/v0.32.2` is based on `dev` `64620bc0958a350a9a36fb081b95300aad307d3c`, with version metadata already at `0.32.2`. The compare range `v0.32.1..64620bc0958a350a9a36fb081b95300aad307d3c` has 4 commits and 2 PRs (#5056, #5059 listed above). `main` `aac460253f2772f224e05c5ba0b6f97f63b5d3c9` (the merged `v0.32.1` release PR #5058) is already an ancestor of `dev` via PR #5059 merge `64620bc0958a350a9a36fb081b95300aad307d3c` (dev sync commit `f87e79ac230c6a4579dd367b37efba4e5ef125ae`). Dev CI run `52550533067` for `64620bc0958a350a9a36fb081b95300aad307d3c` completed successfully at `2026-12-29T16:04:27Z`. The v0.32.1 release is verified (GitHub release with 65 assets and npm `oh-my-codex@0.32.1`). Version sync is checked with `node dist/scripts/check-version-sync.js --tag v0.32.2`, and `RELEASE_BODY.md` carries the v0.32.2 heading validated by `generate-release-body`. Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.32.2.md`.

## Contributors

Thanks to Bellman and @xqnode.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.32.1...v0.32.2
