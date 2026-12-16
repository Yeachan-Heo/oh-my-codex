# oh-my-codex v0.23.3

Original target date: 2026-12-16

## Highlights

- Setup projects an optional operator-owned external policy source at `$CODEX_HOME/omx/user-policy.md` into one delimited `OMX:USER-POLICY:PROJECTION` block in user-scope `$CODEX_HOME/AGENTS.md`; edits to the projected copy are reported as baseline conflicts, malformed projection delimiters skip writes, and uninstall preserves the external source (#4634).
- HUD cleanup reaps owner-tagged and same-session dead HUD panes before leader-liveness and dedupe checks, so panes retained after exit behind dead leaders no longer block a live HUD (#4636).
- AGENTS.md classification and shared Markdown visibility helpers mask inline code spans, so marker examples in inline code no longer trigger malformed or duplicate-delimiter classifications (#4633).

## Compatibility

No migration steps. Run `omx update` to upgrade.

## Verification

Dev CI passed for candidate `3560747bc5b6623e40dcf93bb18808208cecba88`; `release/0.23.3` merges `dev` `3560747bc5b6623e40dcf93bb18808208cecba88` (includes #4634, #4636, and #4633) for the eventual merge into `main` `49ebbe07a0c508b4d954c01ba2ad3e1375eba816`. Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.23.3.md`.

## Contributors

Thanks to @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.23.2...v0.23.3
