# oh-my-codex v0.24.10

Original target date: 2026-12-17

## Highlights

- **Managed AGENTS section digests detect whitespace edits:** section digests now strip only the structural line ending that separates each marker from its body, keeping formatting and whitespace edits made by users inside a managed section part of the digest so they are recognized instead of silently trimmed away (#4684).
- **Legacy model cells normalize against the sliced managed body:** guidance baseline normalization now rebases model table regions onto the sliced managed section body before normalizing, preventing legacy model cell normalization from shifting or mismatching the managed body digest (#4685).
- **HUD launch reuses verified session alias HUDs:** launch now expands verified session aliases from the canonical session binding and passes them to stale-HUD reaping and HUD lookup, reusing a healthy same-leader HUD tagged with a verified native Codex alias instead of killing and recreating it (#4683).

## Versioning

Patch bump from `0.24.9` to `0.24.10` per owner directive 2026-12-16. Included PRs: #4684, #4685, #4683. All are fixes to existing AGENTS guidance digest/normalization and HUD launch surfaces without a new configuration or CLI surface, so this is a patch release.

## Compatibility

No migration steps. Run `omx update` to upgrade.

## Verification

Dev CI passed for candidate `b4190e4d4ce309432e8b4c9d7f9c58c0a2078d81` (3 merged fixes: #4684, #4685, #4683); `release/0.24.10` carries that dev candidate via two-parent merge on top of `main` `e0c6da71e8033e8e7aa21f28791f198cdbfec940` (v0.24.9). Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.24.10.md`.

## Contributors

Thanks to @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.24.9...v0.24.10
