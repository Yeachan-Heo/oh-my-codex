# oh-my-codex v0.24.1

Original target date: 2026-12-16

## Highlights

- **Uninstall preserves external policy without leaving projected copies:** uninstall removes the projected external user policy block (`OMX:USER-POLICY:PROJECTION`) together with managed and model sections, skips overlapping regions, and re-checks the AGENTS.md snapshot before rewriting or removing the file so concurrent edits are preserved (#4638, #4643).
- **HUD reaps stale and orphaned HUD panes:** HUD launch reconciles stale-session HUD panes before reusing an existing pane, and orphan reaping no longer treats HUD panes as live leaders, so orphan HUD panes whose recorded leader is another HUD pane are reaped (#4639, #4642).
- **Guidance inspect reports malformed setup state:** `omx guidance inspect` now warns when setup preferences cannot be parsed and withholds managed and projected copy counts when the policy projection is ambiguous (#4640, #4644).

## Fixes / compatibility notes

- Run `omx update` to upgrade.
- No dependency changes in this release.

## Versioning rationale

Patch bump from `0.24.0` to `0.24.1` per owner directive 2026-12-16. Included PRs: #4638, #4639, #4640, #4642, #4644, #4643. All six are user-facing fixes without a new capability surface, so this is a patch release.

## Merged PR inventory

- [#4638](https://github.com/Yeachan-Heo/oh-my-codex/pull/4638) fix(uninstall): remove projected external policy with managed sections (#4523) (@Yeachan-Heo)
- [#4639](https://github.com/Yeachan-Heo/oh-my-codex/pull/4639) fix(hud): reap stale-session HUD before tmux launch reuse (#4326) (@Yeachan-Heo)
- [#4640](https://github.com/Yeachan-Heo/oh-my-codex/pull/4640) fix(guidance): warn on unparseable setup preferences during inspect (@Yeachan-Heo)
- [#4642](https://github.com/Yeachan-Heo/oh-my-codex/pull/4642) fix(hud): reap HUD orphans whose leader is another HUD pane (#4326) (@Yeachan-Heo)
- [#4644](https://github.com/Yeachan-Heo/oh-my-codex/pull/4644) fix(guidance): withhold inspect counts on ambiguous policy projection (@Yeachan-Heo)
- [#4643](https://github.com/Yeachan-Heo/oh-my-codex/pull/4643) fix(uninstall): recheck AGENTS.md snapshot before rewriting (#4523) (@Yeachan-Heo)

Note: #4641 is the previous release PR for v0.24.0 and is excluded from this range.

## Validation

See [docs/qa/release-readiness-0.24.1.md](./qa/release-readiness-0.24.1.md).
