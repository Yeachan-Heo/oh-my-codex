# oh-my-codex v0.36.1

Original target date: 2027-01-01

## Highlights

- **Autopilot Ralplan plan ownership stays with the dedicated Planner:** when `planning_routing.owner` is `"planner"`, the dedicated Planner writes and revises the named `.omx/plans/prd-<slug>.md` and `.omx/plans/test-spec-<slug>.md` files (same slug, or the same timestamp prefix and slug when timestamped) and the named `.omx/specs/` file only when one exists. The Leader names those exact paths and either the existing spec file or the actual source artifact (such as `.omx/context/` or `.omx/interviews/`); the Planner does not invent a spec file. The Leader must not take over authoring, prohibit these edits, turn the assignment into a read-only advice request, or transcribe/revise the plan (#5128 by @iqdoctor).
- **Autopilot creates tracker tickets only when the user asked or approved:** in an Autopilot Planner handoff, the Leader alone states the single `--ticket: yes|no` handoff field. It defaults to `no`; `yes` requires that the user asked for tickets or approved creating them in this task, the handoff states that approval, and the project actively uses its configured tracker. Otherwise the Planner creates no issues, dependency DAG, or issue links. Autopilot does not stop to offer tickets and continues with `no`. When enabled, the Planner uses the configured Beads system when active, otherwise `gh issue` only when the project uses GitHub Issues and `gh` is available and authenticated, records only identifiers and URLs returned by the tracker, and writes returned URLs into the named spec file when one exists, otherwise into the named PRD (#5131, issue #5130).
- **These are agent instructions, not enforced by a hook or command:** the Ralplan skill and Planner prompt text carries the rules above; nothing blocks a handoff that does not follow them.

## Compatibility notes

- These changes are instruction fixes only. No new command or option is added, and no configuration change is needed. `--ticket` is an Autopilot Planner handoff field, not a command-line option.
- Known limit: `omx autopilot start` does not record `planning_routing` (only the keyword hook does, in `src/hooks/keyword-detector.ts:921`), so the dedicated-Planner rule does not take effect for runs started that way.
- Standalone and Main-owned Ralplan behavior is unchanged; the ticket rule applies only to Autopilot Planner handoffs.

## Versioning rationale

This is a patch release: #5128 and #5131 change Ralplan skill and Planner prompt instructions only, with no new command, option, config source, or file section. `--ticket` is a handoff field, not a command-line option. #5131 also adds contract tests, and #5127 brings v0.36.0 back into `dev` and bumps the base version to 0.36.1. Included PRs: #5127, #5128, #5131.

## Merged PR inventory

- [#5127](https://github.com/Yeachan-Heo/oh-my-codex/pull/5127) chore(dev): sync dev with main v0.36.0 and bump base version to 0.36.1
- [#5128](https://github.com/Yeachan-Heo/oh-my-codex/pull/5128) fix(ralplan): keep Autopilot plan ownership with Planner (by @iqdoctor)
- [#5131](https://github.com/Yeachan-Heo/oh-my-codex/pull/5131) fix(ralplan): require user approval for planner tickets (issue #5130)

## Contributors

Thanks to @iqdoctor for #5128.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.36.0...v0.36.1
