# oh-my-codex v0.24.10

Original target date: 2026-12-17

## Highlights

- **Managed AGENTS section digests detect whitespace edits:** section digests now strip only the structural line ending that separates each marker from its body, keeping formatting and whitespace edits made by users inside a managed section part of the digest so they are recognized instead of silently trimmed away (#4684).
- **Legacy model cells normalize against the sliced managed body:** guidance baseline normalization now rebases model table regions onto the sliced managed section body before normalizing, preventing legacy model cell normalization from shifting or mismatching the managed body digest (#4685).
- **HUD launch reuses verified session alias HUDs:** launch now expands verified session aliases from the canonical session binding and passes them to stale-HUD reaping and HUD lookup, reusing a healthy same-leader HUD tagged with a verified native Codex alias instead of killing and recreating it (#4683).

## Fixes / compatibility notes

- Run `omx update` to upgrade.
- No dependency changes in this release.

## Versioning rationale

Patch bump from `0.24.9` to `0.24.10` per owner directive 2026-12-16. Included PRs: #4684, #4685, #4683. All are fixes to existing AGENTS guidance digest/normalization and HUD launch surfaces without a new configuration or CLI surface, so this is a patch release.

## Merged PR inventory

- [#4684](https://github.com/Yeachan-Heo/oh-my-codex/pull/4684) fix(guidance): detect whitespace edits inside managed AGENTS sections (#4523) (@Yeachan-Heo)
- [#4685](https://github.com/Yeachan-Heo/oh-my-codex/pull/4685) fix(guidance): normalize legacy model cells before slicing managed body (@Yeachan-Heo)
- [#4683](https://github.com/Yeachan-Heo/oh-my-codex/pull/4683) fix(hud): reuse verified session alias HUD at launch (#4326) (@Yeachan-Heo)

Note: #4682 is the previous release PR for v0.24.9 and is excluded from this range.

## Validation

See [docs/qa/release-readiness-0.24.10.md](./qa/release-readiness-0.24.10.md).
