# oh-my-codex v0.26.2

Original target date: 2026-12-20

## Highlights

- **Question pane warning cleanup:** The Codex native PreToolUse hook now emits the `omx question` leader-pane return-target warning only for invocations that launch the question renderer. Help-only (`--help`, `-h`, `help`), bare, and non-renderer `--answer-question-id` invocations no longer trigger the warning, while renderer invocations (`--ui` or question input payloads) still warn unless `OMX_QUESTION_RETURN_PANE` is set (#4763).

## Versioning

Patch bump from `0.26.1` to `0.26.2` per owner directives 2026-12-16. Included PR: #4763. It only refines when the Codex native PreToolUse hook emits the `omx question` leader-pane warning for help-only and non-renderer invocations; there is no new user-facing capability, configuration source, CLI surface, or file/section, so this is a patch release.

## Compatibility

No migration steps beyond running `omx update`. Renderer-launching `omx question` invocations still emit the leader-pane warning unless `OMX_QUESTION_RETURN_PANE` is set.

## Verification

Dev CI passed for candidate `f8f0351b` (run `50567626121`); `release/v0.26.2` carries dev `f8f0351b` via two-parent merge on top of `main` `2c551ff5` (v0.26.1). Release checks and publication are verified separately by the release workflow; see `docs/qa/release-readiness-0.26.2.md`.

## Contributors

Thanks to @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.26.1...v0.26.2
