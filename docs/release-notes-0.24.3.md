# oh-my-codex v0.24.3

Original target date: 2026-12-17

## Highlights

- **HUD reaps stale-session panes before inside-tmux launch:** inside-tmux HUD launches now reap stale-session HUD panes on the current leader pane before choosing a keeper, matching the explicit `omx hud --tmux` launch path so a HUD left by a previous session no longer survives beside a new split (#4650).
- **Stale external policy projections are removed on refresh:** when `$CODEX_HOME/omx/user-policy.md` is removed, setup refresh strips the old `OMX:USER-POLICY:PROJECTION` block from the refresh base before applying merges or model-table updates, keeping the external source the single policy source (#4651).
- **Legacy AGENTS.md edits require review:** setup now treats local edits in an OMX-managed legacy AGENTS.md file that has no ownership baseline as an `unverified-legacy` conflict instead of overwriting the file, preserving the edit and producing a conflict backup (#4652).

## Fixes / compatibility notes

- Run `omx update` to upgrade.
- No dependency changes in this release.

## Versioning rationale

Patch bump from `0.24.2` to `0.24.3` per owner directive 2026-12-16. Included PRs: #4650, #4651, #4652. All are user-facing fixes without a new capability surface, so this is a patch release.

## Merged PR inventory

- [#4650](https://github.com/Yeachan-Heo/oh-my-codex/pull/4650) fix(hud): reap stale-session HUD panes before inside-tmux launch (#4326) (@Yeachan-Heo)
- [#4651](https://github.com/Yeachan-Heo/oh-my-codex/pull/4651) fix(guidance): remove stale external policy projection on refresh (#4523) (@Yeachan-Heo)
- [#4652](https://github.com/Yeachan-Heo/oh-my-codex/pull/4652) fix(setup): review legacy AGENTS.md edits without a baseline (#4523) (@Yeachan-Heo)

Note: #4649 is the previous release PR for v0.24.2 and is excluded from this range.

## Validation

See [docs/qa/release-readiness-0.24.3.md](./qa/release-readiness-0.24.3.md).
