# oh-my-codex v0.27.0

Original target date: 2026-12-20

## Highlights

- **Question answer receipts:** After a successful `omx question` structured result (`answers[]`), Codex native-hook execution guidance, deep-interview skill guidance, and AGENTS templates now require the main leader to give a short user-facing receipt before continuing or handing off: confirm the received option(s) or faithfully summarize free-text input, state the interpretation, name the project/workflow decision made (or explicitly say no decision was made for descriptive or insufficient answers), state what changes in plan/scope/next step, and surface unresolved ambiguity or conflict. Missing, cancelled, aborted, errored, or malformed results must not be acknowledged as successful answers, and `answers[]` remains the source of truth (#4767).
- **Arabic README translation:** Added `docs/readme/README.ar.md` and linked it from the root README, language index, and translated READMEs (#4766).

## Fixes / compatibility notes

- Run `omx update` to upgrade.
- No dependency changes in this release.
- `answers[]` remains the source of truth for structured question results; the receipt requirement applies only to successful structured results.

## Versioning rationale

Minor bump from `0.26.2` to `0.27.0` per owner directives 2026-12-16. Included PRs: #4767, #4766. #4767 adds a new user-facing capability and guidance surfaces (structured question answer receipts in native-hook execution guidance, deep-interview skill guidance, AGENTS templates, and question-coordinator bridge docs), so this is a minor release; #4766 is documentation-only (Arabic README translation).

## Merged PR inventory

- [#4766](https://github.com/Yeachan-Heo/oh-my-codex/pull/4766) docs(readme): add Arabic README translation (@moamen-ui)
- [#4767](https://github.com/Yeachan-Heo/oh-my-codex/pull/4767) feat(question): acknowledge and explain omx question answers (#4765) (@Yeachan-Heo)

Note: #4764 is the previous release PR for v0.26.2 and is excluded from this range.

## Validation

See [docs/qa/release-readiness-0.27.0.md](./qa/release-readiness-0.27.0.md).
