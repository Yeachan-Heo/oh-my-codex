# oh-my-codex v0.24.0

Original target date: 2026-12-16

## Highlights

- **Setup projects an external user policy source:** setup projects an optional operator-owned `$CODEX_HOME/omx/user-policy.md` into one delimited `OMX:USER-POLICY:PROJECTION` block in user-scope `$CODEX_HOME/AGENTS.md`; edits to the projected copy are reported as baseline conflicts in setup and `omx guidance inspect`, malformed projection delimiters skip writes, and uninstall preserves the external source (#4634).
- **Retained dead HUD panes are reaped:** HUD cleanup reaps owner-tagged and same-session dead HUD panes before leader-liveness and dedupe checks, so panes retained after exit behind dead leaders no longer block a live HUD (#4636).
- **Inline code marker examples are masked:** AGENTS.md classification and shared Markdown visibility helpers mask inline code spans, so OMX marker examples in inline code no longer trigger malformed or duplicate-delimiter classifications (#4633).

## Fixes / compatibility notes

- Run `omx update` to upgrade.
- No dependency changes in this release.

## Versioning rationale

Minor bump from `0.23.2` to `0.24.0` per owner directive 2026-12-16. Included PRs: #4634, #4636, #4633. #4634 adds a new user-facing capability (optional external policy source `$CODEX_HOME/omx/user-policy.md` projected into a new delimited `OMX:USER-POLICY:PROJECTION` section in user-scope `AGENTS.md`), so this is a minor bump despite the `fix(...)` PR title.

## Merged PR inventory

- [#4634](https://github.com/Yeachan-Heo/oh-my-codex/pull/4634) fix(guidance): project external user policy source into AGENTS.md (#4523) (@Yeachan-Heo)
- [#4636](https://github.com/Yeachan-Heo/oh-my-codex/pull/4636) fix(hud): reap retained dead HUD panes behind live leaders (#4326) (@Yeachan-Heo)
- [#4633](https://github.com/Yeachan-Heo/oh-my-codex/pull/4633) fix(guidance): ignore inline code marker examples in AGENTS.md classifier (@Yeachan-Heo)

Note: #4635 is the previous release PR for v0.23.2 and is excluded from this range. #4637 is the superseded and unpublished v0.23.3 release prep commit and is excluded from the product PR inventory.

## Validation

See [docs/qa/release-readiness-0.24.0.md](./qa/release-readiness-0.24.0.md).
