# oh-my-codex v0.23.1

Original target date: 2026-12-16

## Highlights

- **Plugin AGENTS.md defaults prompt only on content changes:** plugin-mode setup now compares rendered AGENTS.md defaults against the existing file before prompting, skipping overwrite prompts for unchanged defaults and writing the guidance record when updated or unchanged (#4621).
- **Unreadable ownership records surface as inspection errors:** `omx guidance inspect` maps unreadable AGENTS.md ownership records to an `ownership-record-unreadable` error note with remediation guidance instead of treating them as missing or invalid (#4622).
- **Atomic AGENTS.md writes with baseline preservation:** setup and uninstall write AGENTS.md and its guidance record through an atomic temporary-file rename and keep the prior ownership baseline when a write fails (#4623).
- **HUD reconcile hooks forward the observed leader owner:** HUD layout reconcile hook commands pass the observed leader owner as `OMX_SESSION_ID`, falling back to the launch environment only when no owner was observed (#4624).

## Fixes / compatibility notes

- Run `omx update` to upgrade.
- No dependency changes in this release.

## Merged PR inventory

- [#4621](https://github.com/Yeachan-Heo/oh-my-codex/pull/4621) fix(setup): prompt for plugin AGENTS.md defaults only when content differs (@Yeachan-Heo)
- [#4622](https://github.com/Yeachan-Heo/oh-my-codex/pull/4622) fix(guidance): report unreadable ownership records as inspection errors (@Yeachan-Heo)
- [#4623](https://github.com/Yeachan-Heo/oh-my-codex/pull/4623) fix(guidance): write AGENTS.md atomically and keep baseline on failure (#4523) (@Yeachan-Heo)
- [#4624](https://github.com/Yeachan-Heo/oh-my-codex/pull/4624) fix(hud): forward observed leader owner to reconcile hooks (#4326) (@Yeachan-Heo)

Note: #4617 is the previous release PR for v0.23.0 and is excluded from this range.

## Validation

See [docs/qa/release-readiness-0.23.1.md](./qa/release-readiness-0.23.1.md).
