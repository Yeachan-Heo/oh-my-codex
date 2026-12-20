# oh-my-codex v0.27.0

Original target date: 2026-12-20

## Highlights

- **Question answer receipts:** After a successful `omx question` structured result (`answers[]`), Codex native-hook execution guidance, deep-interview skill guidance, and AGENTS templates now require the main leader to give a short user-facing receipt before continuing or handing off: confirm the received option(s) or faithfully summarize free-text input, state the interpretation, name the project/workflow decision made (or explicitly say no decision was made for descriptive or insufficient answers), state what changes in plan/scope/next step, and surface unresolved ambiguity or conflict. Missing, cancelled, aborted, errored, or malformed results must not be acknowledged as successful answers, and `answers[]` remains the source of truth (#4767).
- **Arabic README translation:** Added `docs/readme/README.ar.md` and linked it from the root README, language index, and translated READMEs (#4766).

## Versioning

Minor bump from `0.26.2` to `0.27.0` per owner directives 2026-12-16. Included PRs: #4767, #4766. #4767 adds a new user-facing capability and guidance surfaces (structured question answer receipts in native-hook execution guidance, deep-interview skill guidance, AGENTS templates, and question-coordinator bridge docs), so this is a minor release; #4766 is documentation-only (Arabic README translation).

## Compatibility

No migration steps beyond running `omx update`. No dependency changes in this release. `answers[]` remains the source of truth for structured question results; the receipt requirement applies only to successful structured results.

## Verification

Dev CI passed for candidate `edd66a33` (run `50582139994`); `release/v0.27.0` carries dev `edd66a33` via two-parent merge on top of `main` `2ffddbbc` (v0.26.2). Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.27.0.md`.

## Contributors

Thanks to @Yeachan-Heo and @moamen-ui.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.26.2...v0.27.0
