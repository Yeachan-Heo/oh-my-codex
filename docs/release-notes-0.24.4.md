# oh-my-codex v0.24.4

Original target date: 2026-12-17

## Highlights

- **Tmux literal sends preserve trailing separators and option-like payloads:** literal send-keys payloads ending in `;` are escaped for direct argv sends, and hooks, notifications, and team sends pass option-safe `--` arguments so payloads arrive intact (#4601).
- **Notify fallback watcher reads state from the selected team root:** watcher state now resolves through `getBaseStateDir` from the selected team/state root instead of hard-coding runtime `.omx/state` (#4654).
- **Legacy AGENTS.md edits require review before refresh:** setup detects local edits inside an OMX-managed legacy AGENTS.md block before refreshing without an ownership baseline and routes merged refresh output through the change plan (#4655).
- **External policy sources reject live OMX delimiters:** setup refuses to project an external user policy source containing live OMX ownership marker delimiters, leaving AGENTS.md unchanged and reporting only the source path while allowing marker examples in fenced or inline code (#4656).
- **Unverifiable external policy sources fail clearly:** setup reports the source path and fails when an external user policy source cannot be verified or read (non-regular entry, symlink/directory, or read error) instead of silently dropping the projection (#4657).
- **Legacy baseline ignores policy placement:** legacy AGENTS.md baseline comparison strips user OMX policy blocks so moving the projection block does not create a spurious conflict (#4658).
- **Session-less same-leader HUD panes are reaped:** HUD reconciliation now reaps owned HUD panes with no session id on the current leader before recreating a HUD, preventing duplicate panes (#4659).

## Fixes / compatibility notes

- Run `omx update` to upgrade.
- No dependency changes in this release.

## Versioning rationale

Patch bump from `0.24.3` to `0.24.4` per owner directive 2026-12-16. Included PRs: #4601, #4654, #4655, #4656, #4657, #4658, #4659. All are user-facing fixes without a new capability surface, so this is a patch release.

## Merged PR inventory

- [#4601](https://github.com/Yeachan-Heo/oh-my-codex/pull/4601) fix(tmux): preserve literal payloads and option-safe sends (#4330) (@Yeachan-Heo)
- [#4654](https://github.com/Yeachan-Heo/oh-my-codex/pull/4654) fix(hud): read watcher state from selected team root (#4326) (@Yeachan-Heo)
- [#4655](https://github.com/Yeachan-Heo/oh-my-codex/pull/4655) fix(guidance): preserve edited legacy managed AGENTS.md regions (@Yeachan-Heo)
- [#4656](https://github.com/Yeachan-Heo/oh-my-codex/pull/4656) fix(guidance): reject OMX delimiters in external policy source (#4523) (@Yeachan-Heo)
- [#4657](https://github.com/Yeachan-Heo/oh-my-codex/pull/4657) fix(guidance): preserve projection when external policy source is unverified (@Yeachan-Heo)
- [#4658](https://github.com/Yeachan-Heo/oh-my-codex/pull/4658) fix(guidance): ignore policy placement in legacy AGENTS baseline (#4523) (@Yeachan-Heo)
- [#4659](https://github.com/Yeachan-Heo/oh-my-codex/pull/4659) fix(hud): reap session-less same-leader HUD before recreate (#4326) (@Yeachan-Heo)

Note: #4653 is the previous release PR for v0.24.3 and is excluded from this range.

## Validation

See [docs/qa/release-readiness-0.24.4.md](./qa/release-readiness-0.24.4.md).
