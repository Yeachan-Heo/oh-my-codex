# oh-my-codex v0.24.0

Original target date: 2026-12-16

## Highlights

- Setup projects an optional operator-owned external policy source at `$CODEX_HOME/omx/user-policy.md` into one delimited `OMX:USER-POLICY:PROJECTION` block in user-scope `$CODEX_HOME/AGENTS.md`; edits to the projected copy are reported as baseline conflicts, malformed projection delimiters skip writes, and uninstall preserves the external source (#4634).
- HUD cleanup reaps owner-tagged and same-session dead HUD panes before leader-liveness and dedupe checks, so panes retained after exit behind dead leaders no longer block a live HUD (#4636).
- AGENTS.md classification and shared Markdown visibility helpers mask inline code spans, so marker examples in inline code no longer trigger malformed or duplicate-delimiter classifications (#4633).

## Versioning

Minor bump from `0.23.2` to `0.24.0` per owner directive 2026-12-16. Included PRs: #4634, #4636, #4633. #4634 is a user-facing feature (adds the optional external policy source `$CODEX_HOME/omx/user-policy.md` and projects it into a new delimited `OMX:USER-POLICY:PROJECTION` section in user-scope `AGENTS.md`), so the release is a minor bump even though the PR title uses `fix(...)`.

## Compatibility

No migration steps. Run `omx update` to upgrade.

## Verification

Dev CI passed for candidate `3560747bc5b6623e40dcf93bb18808208cecba88`; `release/0.24.0` carries that dev candidate (merged via `2e73c45a8`, includes #4634, #4636, and #4633) on top of `main` `908fe93605bbf7d6902ac1c7094c513bf606e87b` (superseding unpublished v0.23.3 prep #4637). Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.24.0.md`.

## Contributors

Thanks to @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.23.2...v0.24.0
