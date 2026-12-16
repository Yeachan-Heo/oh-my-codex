# oh-my-codex v0.22.73

Original target date: 2026-12-16

## Highlights

- **HUD authority isolation:** authority cycles resolve the selected state root (`OMX_TEAM_STATE_ROOT` / `OMX_ROOT` / `OMX_STATE_ROOT`) for owner, cooldown, lock, fingerprint, and watcher idle checks, so isolated state roots sharing a checkout no longer contend or materialize an unselected project `.omx/state` directory (#4612).
- **Versioned AGENTS.md ownership:** ownership checks recognize versioned generated AGENTS.md files from stable machine markers and matching versioned guidance baseline records, while older generated files continue to match the legacy English heading contract; doctor and setup pass the versioned baseline record when available (#4613).

## Fixes / compatibility notes

- Existing generated AGENTS.md files using legacy English headings remain recognized during migration; no migration steps are required.
- Run `omx update` to upgrade.
- No dependency changes in this release.

## Merged PR inventory

- [#4612](https://github.com/Yeachan-Heo/oh-my-codex/pull/4612) fix(hud): scope authority state to selected state root (@Yeachan-Heo)
- [#4613](https://github.com/Yeachan-Heo/oh-my-codex/pull/4613) fix(guidance): add versioned AGENTS.md ownership checks (@Yeachan-Heo)

Note: #4610 is the previous release PR for v0.22.72 and is excluded from this range.

## Validation

See [docs/qa/release-readiness-0.22.73.md](./qa/release-readiness-0.22.73.md).
