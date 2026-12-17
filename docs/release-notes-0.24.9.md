# oh-my-codex v0.24.9

Original target date: 2026-12-17

## Highlights

- **Setup rechecks AGENTS.md identity before refresh:** setup verifies the AGENTS.md file identity (device, inode, size, mode, mtime, ctime, and link count) in addition to content before backing up or replacing it, and preserves a file created after planning instead of overwriting it (#4679).
- **Team-enabled AGENTS refresh preserves inline policy:** repeated legacy setup refresh with Team mode enabled keeps inline `USER:OMX:POLICY` blocks intact, including on forced rewrites, and records the matching ownership baseline hash (#4680).
- **HUD reconcile repair preserves verified session aliases:** reconciliation now expands verified aliases from the canonical session binding before orphan/stale reaping and owner matching, keeping same-leader HUD panes tagged with a verified native Codex alias during watcher self-repair (#4681).

## Fixes / compatibility notes

- Run `omx update` to upgrade.
- No dependency changes in this release.

## Versioning rationale

Patch bump from `0.24.8` to `0.24.9` per owner directive 2026-12-16. Included PRs: #4679, #4680, #4681. All are fixes to existing setup, AGENTS guidance, and HUD reconciliation surfaces without a new configuration or CLI surface, so this is a patch release.

## Merged PR inventory

- [#4679](https://github.com/Yeachan-Heo/oh-my-codex/pull/4679) fix(setup): recheck AGENTS.md file identity before refresh (#4523) (@Yeachan-Heo)
- [#4680](https://github.com/Yeachan-Heo/oh-my-codex/pull/4680) fix(guidance): preserve inline policy on Team-enabled AGENTS refresh (#4578) (@Yeachan-Heo)
- [#4681](https://github.com/Yeachan-Heo/oh-my-codex/pull/4681) fix(hud): preserve verified session aliases during reconcile repair (#4326) (@Yeachan-Heo)

Note: #4678 is the previous release PR for v0.24.8 and is excluded from this range.

## Validation

See [docs/qa/release-readiness-0.24.9.md](./qa/release-readiness-0.24.9.md).
