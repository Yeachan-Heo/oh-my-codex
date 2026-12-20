# oh-my-codex v0.26.2

Original target date: 2026-12-20

## Highlights

- **Question pane warning cleanup:** The Codex native PreToolUse hook now emits the `omx question` leader-pane return-target warning only for invocations that launch the question renderer. Help-only (`--help`, `-h`, `help`), bare, and non-renderer `--answer-question-id` invocations no longer trigger the warning, while renderer invocations (`--ui` or question input payloads) still warn unless `OMX_QUESTION_RETURN_PANE` is set (#4763).

## Fixes / compatibility notes

- Run `omx update` to upgrade.
- No dependency changes in this release.
- Renderer-launching `omx question` invocations still emit the leader-pane return-target warning unless `OMX_QUESTION_RETURN_PANE` is set.

## Versioning rationale

Patch bump from `0.26.1` to `0.26.2` per owner directives 2026-12-16. Included PR: #4763. It only refines when the Codex native PreToolUse hook emits the `omx question` leader-pane warning for help-only and non-renderer invocations; there is no new user-facing capability, configuration source, CLI surface, or file/section, so this is a patch release.

## Merged PR inventory

- [#4763](https://github.com/Yeachan-Heo/oh-my-codex/pull/4763) fix(hooks): skip question pane warning for help-only invocations (#4762) (@Yeachan-Heo)

Note: #4761 is the previous release PR for v0.26.1 and is excluded from this range.

## Validation

See [docs/qa/release-readiness-0.26.2.md](./qa/release-readiness-0.26.2.md).
