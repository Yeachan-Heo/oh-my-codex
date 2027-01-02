# Changelog

All notable changes to this project are documented in this file.

## [0.37.0] - 2027-01-02

Minor release with an optional Codex CLI update in `omx update` and a LongMemory MCP setup guide since v0.36.3.

### Added

- **`omx update --codex` also updates Codex CLI:** after a non-failed OMX update, `--codex` runs `codex update` on the stable channel (default or `--stable`), and `--dev --codex` runs `npm install -g @openai/codex@alpha`. Without `--codex`, Codex is not touched (#5144, requested by @iqdoctor for #5143).

### Compatibility

- `--codex` is optional and changes nothing without it: `omx update`, `omx update --stable`, and `omx update --dev` still update only OMX and do not touch Codex.
- Update flags work in any order, including `--codex` before or after `--stable` or `--dev`. Unknown flags and the mutually exclusive `--dev --stable` combination are rejected before any OMX update or Codex step starts.
- The Codex step does not run when the OMX update fails. It runs when the OMX update is already up to date and when OMX runs from a source checkout, where the OMX update itself is skipped.
- The Codex command's output is shown live. If the command is missing, exits non-zero, or is terminated by a signal, OMX prints a warning naming the command to run manually and exits with status 1; a completed OMX update is kept.
- `docs/longmemory-integration.md` documents connecting LongMemory's own MCP server to Codex directly. No OMX adapter, OMX dependency, or code change is involved.

### Documentation and chores

- Added `docs/longmemory-integration.md` with Codex `config.toml` setup for LongMemory's own MCP server, including the Node.js 20 or newer requirement and `.longmemory/` directory behavior (#5142 by @Nightmaregodss).
- Updated `omx update` help text, README, and getting-started documentation to describe `--codex`, the stable and dev commands, and the failure behavior (#5144).
- Added tests for `--codex` flag parsing and ordering, stable and dev command selection, live output, missing and failing Codex commands, signal termination, keeping a completed OMX update, skipping Codex after an OMX failure, and running Codex after an up-to-date or skipped OMX update (#5144).
- Synced `dev` with v0.36.3 and bumped the base version to 0.36.4 (#5141).

### Contributors

Thanks to @iqdoctor for requesting issue #5143, and to @Nightmaregodss for #5142.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.36.3...v0.37.0

## [0.36.3] - 2027-01-01

Patch release with nested Ultragoal review completion fixes and clearer final-story completion handoffs since v0.36.2.

### Fixed

- **Nested Ultragoal review failures can be completed from the active resolver:** when a final Ultragoal review fails more than once, each blocker-resolution story can record new findings and start its successor, and completing the active leaf resolver resolves every review-blocked parent through its immediate child and records one aggregate completion receipt in aggregate mode. Previously only the immediate parent was updated, so an earlier review-blocked story stayed unresolved and the plan could not complete (#5094).
- **Ultragoal validates the review chain and completion proof:** reciprocal review links, unique goal IDs, a single leaf, and no cycle or extra parent are required; only the active leaf resolver can finish the chain, as the final checkpoint with no other unresolved work. Review resolution always validates the full gate even when `--strict` is omitted. Terminal audit rows are appended before the aggregate completion receipt is published, stranded review work is reported as blocked instead of complete, and an identical repeated final checkpoint is idempotent while other post-completion checkpoints are rejected (#5094).
- **Final-story handoffs separate ordinary and strict completion:** ordinary completion is the default and uses targeted verification only, with cleanup, review, and architecture-invariant lanes advisory; strict completion requires `--strict` and the full gate. A story that resolves a blocked review is instructed to use strict completion only (#5139).

### Compatibility

- An aggregate plan whose goals are all complete but which has no aggregate completion receipt is no longer reported as done. Ordinary final checkpoints have written that receipt since v0.20.4. On a small aggregate test plan with one complete goal and its receipt removed, `omx ultragoal status` prints the ordinary progress line (`ultragoal: 1/1 complete, 0 pending, 0 in progress, 0 failed, 0 review-blocked, 0 needs-user-decision`) and JSON reports `aggregateComplete: false` and `artifactComplete: false`; `omx ultragoal complete-goals` exits 0 with the blocked handoff `ultragoal: blocked. No runnable goal remains and completion is unverified. Inspect goals.json and ledger.jsonl for unresolved review or steering blockers and missing completion evidence.` (JSON `done: false`, `blocked: true`, `blockedGoals: []` for such a plan).
- `omx ultragoal checkpoint` rejects a goal that is not the active in-progress story (`in_progress`, matching `activeGoalId`, and not superseded or steering-blocked) with `Cannot checkpoint <id>. Expected the active in-progress goal.` After aggregate completion, an identical repeated final checkpoint is idempotent and writes nothing new, while any other checkpoint, including `failed` or `blocked`, is rejected because the terminal aggregate receipt is immutable.
- Review resolution always validates the full gate, even when `--strict` is omitted: it requires a fresh matching complete Codex goal snapshot and a clean quality gate with ai-slop-cleaner, verification, architecture-invariant proof, and independent `code-reviewer` and `architect` review evidence (APPROVE + CLEAR). Only the active leaf resolver may finish the chain, and only as the final checkpoint with no other unresolved work.
- Adding or steering work that would break a review chain is rejected: ordinary `omx ultragoal add-goal` work is rejected while a review resolver is active with `Cannot append work during an active review resolver. Record new review findings with record-review-blockers.` Work added before the resolver starts is allowed; `omx ultragoal complete-goals` runs ordinary pending stories before the resolver, and a resolver runs last. Steering `split_subgoal` or `mark_blocked_superseded` targeting any review-chain member is rejected with `Cannot replace or block a designated review chain member.`, and adding a subgoal while a resolver is active is rejected without changing the plan. A failed resolver is retried only with `complete-goals --retry-failed` and only when no other work remains.
- Review completion requires a readable ledger and rejects a malformed ledger or one that already records `aggregate_completed` without a matching plan receipt, preserving both files for inspection. `omx ultragoal complete-goals` JSON now lists pending review resolutions and unresolved review-blocked goals in `blockedGoals` and returns an empty list when the plan is done; stranded plans print the blocked handoff.
- Checkpoint validation, options, and defaults did not change in #5139: ordinary final completion remains the default without `--strict` and can complete without the cohort gate, while `--strict` still enforces the full gate. Conductor and Autopilot guidance for unavailable native independent review now treats it as blocking strict completion and review resolution, while ordinary completion still uses targeted verification only.

### Tests and chores

- Synced `dev` with v0.36.2 and bumped the base version to 0.36.3 (#5138).
- Added regression tests for nested review chains, review-chain validation, completion receipt immutability, added work and steering restrictions, and ordinary versus strict final-story handoffs (#5094, #5139).

### Contributors

Thanks to @kasparsj for #5094.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.36.2...v0.36.3

## [0.36.2] - 2027-01-01

Patch release with native subagent ownership proof and hook dispatch fixes since v0.36.1.

### Fixed

- **Native subagent Leader ownership requires exact root transcript proof:** a thread is recorded as the native Leader only when its root transcript metadata proves it is the selected session's root thread, bound to that session. A session pointer or parent reference on its own no longer marks a thread as the Leader (#5115, fixes #5002, supersedes #5006).
- **Verified child ownership is preserved for completion and reviewer tracking:** subagent children whose ownership is already verified keep that ownership, so completion tracking and reviewer tracking continue to work (#5115).
- **Unknown ownership withholds leader-scoped effects and turn-complete hook dispatch:** when ownership cannot be proven, leader-scoped effects and turn-complete hook dispatch are withheld instead of guessed, and the turn log records `ownership: "unknown"` (#5115).

### Compatibility

- No new command, option, config source, or file section is added, and no configuration change is needed.
- Verified child ownership is unchanged for completion and reviewer tracking. A verified child's completion no longer advances the Leader's active-mode iteration.
- Sessions whose transcript cannot prove root-thread ownership are no longer treated as the Leader, so leader-scoped effects and turn-complete hook dispatch are withheld for them.
- This also applies to a real root session whose transcript is missing or unreadable. Such a session no longer gets repair or reopen guidance, and repeated events from it can add repeated turn-log lines and warnings.
- A session marked as a subagent in its transcript metadata but without a parent is quarantined as an invalid child.

### Tests and chores

- Synced `dev` with v0.36.1 and bumped the base version to 0.36.2 (#5133).
- Simulated the platform only in the advisor process in the ask tests (#5135, test-only).
- Added regression tests for root transcript Leader proof, preserved child ownership, and withheld leader effects on unknown ownership (#5115, fixes #5002, supersedes #5006).

### Contributors

Thanks to @iqdoctor for reporting #5002 and reviewing #5115, and to @ev78394 for reporting #5134 and confirming the fix (#5135) on macOS arm64.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.36.1...v0.36.2

## [0.36.1] - 2027-01-01

Patch release with Ralplan Planner ownership and ticket-approval instruction fixes since v0.36.0.

### Fixed

- **Autopilot Ralplan keeps plan ownership with the dedicated Planner:** when `planning_routing.owner` is `"planner"`, the dedicated Planner writes and revises both named plan artifacts (`.omx/plans/prd-<slug>.md` and `.omx/plans/test-spec-<slug>.md`, same slug, or the same timestamp prefix and slug when timestamped) and the named `.omx/specs/` file only when one exists. The Leader names those exact paths and either the existing spec file or the actual source artifact (such as `.omx/context/` or `.omx/interviews/`); the Planner does not invent a spec file. The Leader must not take over authoring, prohibit these edits, turn the assignment into a read-only advice request, or transcribe/revise the plan, and same-plan revisions continue the original Planner when the host exposes a continuation operation (#5128 by @iqdoctor).
- **Autopilot creates tracker tickets only when the user asked or approved:** in an Autopilot Planner handoff, the Leader alone states the single `--ticket: yes|no` handoff field. It defaults to `no`; `yes` requires that the user asked for tickets or approved creating them in this task, the handoff states that approval, and the project actively uses its configured tracker. Otherwise the Planner creates no issues, dependency DAG, or issue links. Autopilot does not stop to offer tickets and continues with `no`. When enabled, the Planner uses the configured Beads system when active, otherwise `gh issue` only when the project uses GitHub Issues and `gh` is available and authenticated, records only identifiers and URLs returned by the tracker, and writes returned URLs into the named spec file when one exists, otherwise into the named PRD (#5131, issue #5130).

### Compatibility

- These are agent instructions in the Ralplan skill and Planner prompt, not enforced by a hook or command; a handoff that does not follow them is not blocked by tooling.
- No new command or option is added, and no configuration change is needed. `--ticket` is an Autopilot Planner handoff field, not a command-line option.
- Known limit: `omx autopilot start` does not record `planning_routing` (only the keyword hook does, in `src/hooks/keyword-detector.ts:921`), so the dedicated-Planner rule does not take effect for runs started that way.
- Standalone and Main-owned Ralplan behavior is unchanged; the ticket rule applies only to Autopilot Planner handoffs.

### Tests and chores

- Synced `dev` with v0.36.0 and bumped the base version to 0.36.1 (#5127).
- Added contract tests for Planner artifact paths, the no-invented-spec rule, and ticket approval defaults (#5131).

### Contributors

Thanks to @iqdoctor for #5128.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.36.0...v0.36.1

## [0.36.0] - 2026-12-31

Minor release with an Ultragoal goal-tool check before a story starts and fixes since v0.35.1.

### Added

- **`--goal-tools-confirmed` for `omx ultragoal complete-goals`:** when goals were turned on at launch (for example with `--enable goals`) but the Codex config still sets `[features].goals = false`, pass `--goal-tools-confirmed` after confirming `get_goal`, `create_goal`, and `update_goal` are callable. The option skips the config check for that command (#5125, for #5122).

### Fixed

- **`omx ultragoal complete-goals` stops before starting or resuming a story when Codex goals are disabled:** the command now reads the effective Codex config (user config first, then trusted project layers from the project root down to the working directory, with trusted project config overriding user config) and exits 1 when `[features].goals = false`. On exit nothing is written: `goals.json` and `ledger.jsonl` stay byte-identical, no story is marked `in_progress`, and an already `in_progress` story is not reset. Missing, unreadable, or malformed config does not block. The error names the config file to fix and tells you to set `[features].goals = true`, refresh the chat with `/goal` or start a new session, then rerun; it also mentions `--goal-tools-confirmed` (#5125, reported by @zhusha483611-glitch for #5122).
- **Leader guidance retries an unavailable saved agent up to two times:** after a restart or an HTTP 4XX network error, the Silver Rule guidance now allows up to two retries of a saved agent marked Unavailable before creating a replacement, instead of one (#5123 by @iqdoctor).

### Compatibility

- Users whose effective Codex config sets `[features].goals = false` will now see an error from `omx ultragoal complete-goals`, and no story starts or resumes. To fix it, set `[features].goals = true` in the config file named by the error, refresh the chat with `/goal` or start a new session, then rerun. If this session enabled goals at launch (for example with `--enable goals`) and all three goal tools are callable, rerun with `--goal-tools-confirmed` instead.
- Codex 0.176.0 and newer defer the goal tools by default (`features.defer_goal_tools`). This check only blocks on an explicit `[features].goals = false`; it cannot see the model tool list or whether the tools are deferred. The deferred-tools case is handled by the Ultragoal skill instruction, not by a CLI error: the skill tells the agent to confirm `get_goal`, `create_goal`, and `update_goal` are callable, through `tool_search` if they are deferred, before running `complete-goals`, and not to run it when a tool is missing. Setting `[features].defer_goal_tools = false` makes the tools direct.
- Missing or unreadable Codex config does not block, and trusted project config overrides user config.
- Leader guidance now permits up to two retries of a saved agent marked Unavailable after a restart or HTTP 4XX error before creating a replacement. No configuration change is needed.

### Documentation and chores

- Ultragoal reference and skill instructions now tell the agent to confirm the three native goal tools are callable (through `tool_search` when deferred) before running `complete-goals`, and to enable `[features].goals = true` or pass `--goal-tools-confirmed` when appropriate (#5125).
- Added tests for goal-tool capability resolution, config trust and layer precedence, blocking without artifact changes, retry and resume with the option, missing or unparsable config, and optional worker checkpoint reasons (#5123, #5124, #5125).
- Brought the v0.35.1 release back into `dev` and bumped the base version to 0.35.2 (#5121).

### Contributors

Thanks to @zhusha483611-glitch for reporting issue #5122, and to @iqdoctor for #5123 and #5124.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.35.1...v0.36.0

## [0.35.1] - 2026-12-31

Patch release with a guidance schema link fix for dev-channel installs since v0.35.0.

### Fixed

- **Dev-channel installs link the generated AGENTS.md guidance schema to their installed commit:** a dev install (`omx update --dev` or a dev build) now writes the guidance schema link with the installed commit's full 40-character SHA instead of `v<version>`, so the link opens before the next version is tagged. Stable installs keep the `v<version>` link. `omx update --dev` records the full commit SHA; `omx update` passes the channel and revision to its setup refresh so generated guidance picks up the right link, and refreshes setup when a dev install switches to stable. `omx doctor` still prints the 12-character revision in the dev version. If no full commit SHA can be verified, the link falls back to `v<version>` (#5118, reported by @ev78394, for #5116).

### Compatibility

- Dev-channel installs point the guidance schema link at their installed commit SHA instead of `v<version>`; stable installs keep the `v<version>` link. If the full commit SHA cannot be verified, the link falls back to `v<version>`. No configuration change is needed.
- Generated AGENTS.md files pick up the commit-based guidance schema link when regenerated by `omx setup` or `omx agents init` after a dev update; existing files keep their current line until regenerated.
- `omx doctor` continues to print the 12-character revision in the dev version.

### Tests and chores

- Brought the v0.35.0 release back into `dev` and set the base version to 0.35.1 (#5119).
- Added tests for dev and stable guidance schema references, revision expansion and fallback, dev update revision recording and setup refresh, and the 12-character doctor display; refreshed progressive-guidance measurements.

### Contributors

Thanks to @ev78394 for reporting issue #5116.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.35.0...v0.35.1

## [0.35.0] - 2026-12-31

Minor release with per-call Throng model selection, a GitLab-backed Throng `--via-mise` download, and fixes since v0.34.2.

### Added

- **Per-call model and reasoning-effort selection for `omx ask throng`:** `omx ask throng --model "codex/<model>@<effort>"` (or `--model=...`) passes the selector to Throng for one call and leaves the configured default alone when omitted. It requires Throng 0.6 or newer and works for a Throng on `PATH` or with `--via-mise`. The saved ask artifact records the requested selector as "Requested model"; effective settings are reported only when the backend confirms them (#5112, reported by @ev78394).

### Fixed

- **Autopilot reports a skipped UltraQA separately from an executed pass:** completion validation now distinguishes an executed clean UltraQA pass, a policy-permitted skip, a required skip without a waiver, and missing or malformed QA evidence. State may record `qa_required: true` in Autopilot state or a `verification_boundary`, and `qa_waiver: { "reason": "<text>", "session_id"?: "<id>" }` when a skip is allowed; a skip without a matching waiver records `ultraqa-skip-unwaived` and with a matching waiver `ultraqa-skip`. Advisories preserve skip and waiver reasons, terminal status reports skipped outcomes instead of clean completion, and accepted policy-permitted skips sync completion evidence and clear `return_to_ralplan_reason`. The advisory remains advisory and does not block completion (#5110, reported by @ev78394).
- **`omx ask throng --via-mise` downloads Throng 0.6.8 from GitLab:** the mise spec is now `gitlab:mattbusel/throng@0.6.8` instead of the removed GitHub source that provided Throng 0.5.20. `--via-mise` supports Linux x64/arm64 and Windows x64 only and needs mise 2025.7.7 or newer. On other platforms, including macOS, it stops with a message to install Throng on `PATH` and omit `--via-mise` (#5113).
- **Generated AGENTS.md guidance schema link resolves after installation:** the generated line is now a link to `https://github.com/Yeachan-Heo/oh-my-codex/blob/v<installed-version>/docs/guidance-schema.md` instead of a checkout-relative path. `omx setup` and `omx agents init` render the link from the installed package or plugin version (#5111, reported by @ev78394).
- **tmux warnings for Team and HUD only when the command really runs them:** the hook no longer treats quoted text, heredoc text, shell comments, or other mentions of `omx team`/`omx hud` as invoking the commands. It detects the commands at shell command positions, including wrapped and compound invocations and `command`/`exec`/`npx -c` options (#5099, reported by @ev78394).

### Compatibility

- `omx ask throng --via-mise` now needs mise 2025.7.7 or newer, has no macOS build, and installs a different Throng version from a different host: Throng 0.6.8 from GitLab instead of Throng 0.5.20 from the removed GitHub source. Linux x64/arm64 and Windows x64 are supported; on other platforms install Throng on `PATH` and omit `--via-mise`.
- `omx ask throng --model` requires Throng 0.6 or newer and works with a Throng on `PATH` or with `--via-mise`. Omitting `--model` preserves the configured Throng default. The artifact records the requested selector; effective settings are reported only when the backend confirms them.
- Autopilot reports skipped UltraQA as `ultraqa-skip` or `ultraqa-skip-unwaived` in advisories and terminal status; this is advisory only and does not block completion. Existing runs need no change; record `qa_required: true` and, when a skip is allowed, `qa_waiver` only if your plan or verification boundary requires them.
- The tmux capability warning appears only when a hook command actually invokes `omx team` or `omx hud`. No hook syntax or configuration changes are needed.
- Generated AGENTS.md files pick up the versioned guidance schema link when regenerated by `omx setup` or `omx agents init`; existing files keep their current line until regenerated. No configuration change is needed.

### Documentation and chores

- Autopilot skill guidance now uses `omx autopilot start`, `status`, `next`, and `advance` for supervisor lifecycle and reserves `omx state write`/`clear` for lifecycle and recovery operations (#5107, reported by @ev78394).
- The ask skill lists Throng and documents the real artifact filename `.omx/artifacts/<provider>-<slug>-<timestamp>.md`; a contract test keeps the skill in sync with the CLI provider list and artifact writer (#5106, reported by @ev78394).
- Ultragoal docs and Team guidance distinguish ordinary from strict completion, include `--strict` in final checkpoint examples alongside `--quality-gate-json`, and emit a `final_strict_story` command template in Team runtime guidance (#5109, reported by @ev78394).
- Added a package contract test that guards `@iarna/toml` as a production dependency (#5114 by @iqdoctor).
- Brought the v0.34.2 release back into `dev` and set the base version to 0.34.3 (#5098).
- Added tests for Throng `--model` and `--via-mise`, the ask and Autopilot skill contracts, Team/HUD command detection, the guidance schema link, UltraQA advisories, and Ultragoal docs/Team guidance; refreshed progressive-guidance measurements and plugin mirrors.

### Contributors

Thanks to @ev78394 for reporting issues #5097 and #5100-#5105, and to @iqdoctor for the `@iarna/toml` dependency guard (#5114).

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.34.2...v0.35.0

## [0.34.2] - 2026-12-30

Patch release with a fix for `omx update` failure exit status since v0.34.1.

### Fixed

- **`omx update` now exits 1 when an immediate update fails:** previously an explicit `omx update` that failed during install or setup refresh printed an error but still exited 0 because the CLI discarded the updater result. Now a failed immediate update returns exit status 1, so scripts and CI that call `omx update` can detect a failed update from the exit status. Successful updates, an already-current setup, and launch-time or deferred update behavior are unchanged (#5095 by @ev78394).

### Compatibility

- Scripts and CI that call `omx update` can now detect a failed update from the exit status; a failed immediate update exits 1 where it previously exited 0. Successful updates, an already-current setup, and launch-time or deferred update behavior are unchanged.
- No action is needed. There are no configuration, hook or command syntax changes; no new options and no migration.

### Tests and chores

- Brought the v0.34.1 release back into `dev` and set the base version to 0.34.2 (#5093).
- Added CLI exit-status tests for immediate update install and setup-refresh failures (#5095).
- Documented the `omx update` failure exit status in the README (#5095).

### Contributors

Thanks to @ev78394 for reporting and fixing the update exit-status issue.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.34.1...v0.34.2

## [0.34.1] - 2026-12-30

Patch release with a state scope fix for chats that share a workspace since v0.34.0.

### Fixed

- **Implicit state writes stay in the calling chat when chats share a workspace:** when several chats share one workspace, a state write that does not name a session could follow the workspace `session.json` pointer into another live chat's session state. Chats that share a workspace no longer write into the wrong chat's state. The implicit writable scope now checks `CODEX_SESSION_ID` and then `SESSION_ID` when `OMX_SESSION_ID` is unset. If the id differs from the live session or a known alias and the calling chat has a valid `session-owner.json`, writes go to that chat's own session state. When there is no owner record, the live session scope is used as before. When an owner record is present but cannot be verified (malformed, mismatched id/cwd, or not pointing at its own `sessions/<id>` directory), the write fails closed with a `sessionBindingMismatch` error that names the environment selector instead of writing into another chat's state (#5089, #5091; reported by @hetingyi).

### Compatibility

- No action is needed. There are no configuration, hook or command syntax changes; no new options and no migration.

### Tests and chores

- Brought the v0.34.0 release back into `dev` and set the base version to 0.34.1 (#5090).
- Added tests for verified owner-scope selection, absent and unverifiable owner records, and `CODEX_SESSION_ID` alias mapping for implicit writes (#5091).

### Contributors

Thanks to @hetingyi.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.34.0...v0.34.1

## [0.34.0] - 2026-12-30

Minor release with a state lock namespace inspection command and fixes since v0.33.1.

### Added

- **Inspect the macOS state lock namespace:** `omx state locks inspect [--json]` is a new read-only command that reports the existing `.omx-state-locks` namespace and its `.identity.json` marker without taking a lease or creating either path. It distinguishes an absent or valid namespace from incomplete publication, unsafe ownership or type, a malformed or oversized marker, an identity mismatch, a legacy marker at risk after reboot or without enough boot evidence, unstable observations, unavailable APFS evidence, and platforms other than macOS. It exits 1 when the reported status is a failure. Run it from the directory where a state write was refused, with the same state-root selectors (#5086 by @kasparsj, for #5085).
- **`omx doctor` reports the state lock namespace on macOS:** doctor now adds a `State lock namespace` check on macOS using the same read-only inspection. On macOS, doctor can now exit 1 where it exited 0 before when this check fails. Inspection never repairs or deletes anything: it does not take a lease, initialize the namespace or marker, or modify either path. The macOS refusal error for a changed or mismatched lock namespace now points to `omx state locks inspect --json` and reminds you to preserve the namespace and marker together (#5086 by @kasparsj, for #5085).

### Fixed

- **`omx resume --codex-home <path>` checks the selected Codex home:** when `omx resume --codex-home <path>` launches Codex, the missing-SessionStart-hook readiness warning now inspects the Codex home chosen by `--codex-home` instead of the default home (#5087, #4524).

### Compatibility

- On macOS, `omx doctor` now includes a `State lock namespace` check and can exit 1 where it exited 0 before when the namespace or marker is incomplete, mismatched, malformed, unsafe, unstable, or unavailable. On platforms other than macOS, `omx state locks inspect` reports `unsupported` with a warning and exits 0, and doctor does not add a lock namespace check.
- Inspection never repairs or deletes anything. `omx state locks inspect` and the doctor check only read existing paths; they do not take a lease, initialize or repair the namespace or marker, or remove either path. When inspection reports a failure, preserve the namespace and marker together.
- No configuration or hook syntax changes are needed for existing setups.

### Documentation and chores

- Documented `omx state locks inspect` and the macOS state lock namespace path in the troubleshooting guide (#5086).
- Brought the v0.33.1 release back into `dev` and set the base version to 0.33.2 (#5084).
- Added CLI and unit tests for lock namespace inspection, doctor output, marker classification, and the `resume --codex-home` SessionStart hook check (#5086, #5087).
- Updated the native session context warning tests for the selected `--codex-home` (#5087).

### Contributors

Thanks to @kasparsj.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.33.1...v0.34.0

## [0.33.1] - 2026-12-30

Patch release with four fixes since v0.33.0.

### Fixed

- **Idle team workers can stop after a verified recovery:** a team worker that failed a task earlier can now end its turn after completing a later task and recovering. The Stop hook correlates terminal task versions against the team's failure and completion events; the worker must have no current task or claim, and the failed task must no longer be in its assigned list. Missing evidence or outstanding work still blocks Stop. The failure remains in task history and continues to block dependent tasks (#5043).
- **Worker auto-checkpoint handles tracked and non-ASCII paths:** the team worker auto-checkpoint now reads exact paths from `git status --porcelain=v1 -z`, preserving leading whitespace and unquoted paths. Edits to already tracked files checkpoint as expected, paths with quoted names such as non-ASCII names are committed, rename and copy targets are read from NUL-separated records, and the `AGENTS.md` protection applies when it is the only changed file (#5080).
- **Ultragoal Stop no longer repeats the same null-read prompt:** when the latest `get_goal` returns null and there is no checkpoint, an explicit non-completion report can use the paired readback once; rewording the report during an active Stop continuation does not repeat the message. A new read or turn can trigger it again, and a null result never proves completion. Resource links beside a null result are accepted, while embedded resources or ambiguous goal operations still require proof (#5078).
- **Stop recognizes combined-modifier completion claims:** claims such as "The goal is now complete.", "is already complete", "has now been", and a leading "Now" are treated as completion claims, so Stop still requires `get_goal` snapshot reconciliation instead of treating them as explicit non-completion reports (#5079, #5081).

### Compatibility

- No action is needed. There are no configuration, hook or command syntax changes; no new options and no migration.

### Tests and chores

- Brought the v0.33.0 release back into `dev` and set the base version to 0.33.1 (#5077).
- Updated the native hook documentation for idle worker Stop after a prior failure and for the Ultragoal null-read Stop behavior (#5043, #5078).
- Refreshed the measured progressive-guidance source fingerprints for the updated Stop hook (#5043, #5078, #5081).
- Added tests for idle worker Stop after recovery, exact `git status` path handling, null-read Stop behavior, and combined-modifier completion claims (#5043, #5080, #5078, #5081).

### Contributors

Thanks to @Check4068, @ev78394, and @iskhakovzak.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.33.0...v0.33.1

## [0.33.0] - 2026-12-30

Minor release with a Conductor configuration option and updated Conductor guidance since v0.32.4.

### Added

- **Conductor guidance can be turned off:** a new `conductor.enabled` option in the active `.omx-config.json` turns injected Conductor guidance off. Conductor is strict by default; only an explicit boolean `false` opts out, and a missing, malformed, or non-boolean value leaves it enabled. Setting it to `false` omits the Conductor contract and reuse guidance from Ultragoal instructions, Autopilot activation guidance, Ralph instructions, and persisted-subagent SessionStart guidance (including the Silver Rule). The option is meant for environments where native agent spawning or role routing is unavailable or detected incorrectly (#5067).

### Changed

- **Exact Conductor contract and independent review ownership:** the Golden Rule now reads as the core delegation contract: Main never makes code changes directly, always delegates to specialized agents, and guides, reviews, and orchestrates. Main does not review or self-review; it delegates product edits to specialized performers, routes broad repository, issue, pull-request, and commit discovery to `explore`, and coordinates independent reviews. Main keeps orchestration, transport, and ledger writes. Repair review rules are explicit: re-review only an authorized repair with ownership and scope confirmed, reuse first-round reviewer lanes for authorized same-scope source-only repairs when available, evaluate changed source with new evidence, keep unresolved requests open, and check a clean replacement for newly introduced CRITICAL/HIGH regressions (#5067).
- **Recovery and replacement order:** a saved agent marked Unavailable after restart or a network error is retried once before one replacement for the same verified assignment, and the Leader is used for delegated work only if that replacement still fails. Required independent reviewers start clean and are never substituted by the Leader or author. SessionStart persisted-subagent guidance follows this order, and concise capability guidance replaces the Conductor contract when the option is off (#5067).
- **Saved-agent list follows the display limit when native continuation is unavailable:** SessionStart guidance for unavailable native continuation now lists saved agents up to the configured display limit, plus a count of omitted available ids, instead of listing every saved agent. Unavailable agents stay listed (#5067).

### Compatibility

- No action is needed for existing setups. Conductor guidance stays on, with the updated wording above, unless the active `.omx-config.json` explicitly sets `"conductor": { "enabled": false }`. To turn it off, add `"conductor": { "enabled": false }` to the active `.omx-config.json`.
- Turning it off only omits the injected Conductor contract and reuse guidance. Sandbox, approval, cross-session ownership, and privileged-operation boundaries stay in force, as do active workflow phases, role authenticity, review-evidence requirements, and the Ultragoal final quality gate. Native capability and recovery guidance still tells the agent when native subagents are unavailable. Missing, malformed, or non-boolean values leave Conductor enabled.

### Documentation and chores

- Added the contact address to the README (#5074).
- Added a gajae-way cross-link banner to the README (#5075).
- Brought the v0.32.4 release back into `dev` and set the base version to 0.32.5 (#5073).
- Documented the `conductor` option in the `.omx-config.json` reference and updated the canonical `AGENTS.md` templates (#5067).
- Added and updated tests for the conductor option, exact guidance text, recovery order, persisted-subagent SessionStart guidance, and the saved-agent display limit (#5067).

### Contributors

Thanks to Bellman and @iqdoctor.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.32.4...v0.33.0

## [0.32.4] - 2026-12-30

Patch release with three fixes since v0.32.3.

### Fixed

- **Leader reuses saved subagents for follow-up work:** under the Silver Rule, a follow-up on the same verified assignment (at minimum the same agent type and scope) reuses or resumes the assigned saved subagent whenever the host can continue that exact agent, before spawning a replacement. After a restart or network error (HTTP 4XX), each verified saved agent marked Unavailable is retried once before replacement; if the subagent capacity limit is full, confirmed stale or completed subagents are closed before retrying creation. Required first-round reviewers still start on a clean context (V1 `fork_context=false`, V2 `fork_turns="none"`). SessionStart reopen guidance lists and retries Unavailable saved subagents and applies the same replacement fallback (#5040).
- **Leader delegates research and reviews:** the Conductor Golden Rule now states that the Main agent performs no broad searches across repository code or issue/PR/commit history and no reviews itself, delegating bounded research to `explore` and reviews to independent reviewer lanes; Conductor is the Leader's delegation contract rather than a separate workflow phase. Canonical `AGENTS.md` templates and specialist-routing guidance direct broad research across GitHub issues/PRs/reviews/commits, local issue trackers, or local VCS history into one bounded `explore` pass requesting concise verbatim evidence excerpts, permalinks or exact IDs, commit hashes, and repo-relative path:line refs (#5040).
- **Wiki search keeps Vietnamese words whole:** the wiki query tokenizer now treats Latin Extended Additional (`U+1E00`-`U+1EFF`) as Latin letters, so Vietnamese words with stacked diacritics such as `cấu hình bảo mật` remain single tokens and no longer split into fragments that false-match unrelated pages (#5070).
- **Saved-subagent display cap follows Codex config:** the session-start saved-subagent reopen list now uses the subagent limit from Codex `config.toml` instead of a fixed 12. The V2 `[features.multi_agent_v2].max_concurrent_threads_per_session` setting takes precedence and excludes the root thread; otherwise `[agents].max_concurrent_threads_per_session` or `[agents].max_threads` is used. An absent or invalid setting falls back to 12, with a warning in the session-start context when the config cannot be read or parsed. Agents marked Unavailable are always listed, even beyond the cap, and zero capacity is preserved (#5071).

### Compatibility

- No action is needed. The saved-subagent list now follows the subagent limit already set in Codex `config.toml` (the default remains 12 when the setting is absent or invalid); there are no other changes to OMX configuration, hooks or command syntax.

### Tests and chores

- Brought the v0.32.3 release back into `dev` and set the version to 0.32.4 (#5069).
- Added tests for Vietnamese wiki tokenization, the Codex subagent display limit, and reopened saved-subagent session guidance (#5040, #5070, #5071).

### Contributors

Thanks to Bellman, @ahad-hossin, and @iqdoctor.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.32.3...v0.32.4

## [0.32.3] - 2026-12-29

Patch release with one Ultragoal fix and an AGENTS template clarification since v0.32.2.

### Fixed

- **Completion stays pending after an empty goal readback:** an Ultragoal completion checkpoint now rejects an explicit `get_goal` null readback before migrating a legacy plan, and reports `Completion unverified: get_goal returned null.` instead of suggesting a new goal. Goal creation is reserved for initial setup, and the Stop hook gives the null-readback recovery guidance once per paired checkpoint (#5064).

### Documentation

- Clarified setup authorization and scope in the canonical `AGENTS.md` templates: run `omx setup --scope project` or `omx setup --scope user` when the task authorizes setup, and run `omx doctor` from the environment where OMX will launch (#5063).

### Compatibility

- No action is needed. There are no other changes to configuration, hooks or command syntax.

### Tests and chores

- Brought the v0.32.2 release back into `dev` and set the version to 0.32.3 (#5061).

### Contributors

Thanks to Bellman and @ev78394.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.32.2...v0.32.3

## [0.32.2] - 2026-12-29

Patch release with one OpenClaw config fix since v0.32.1.

### Fixed

- **Spaces around `OMX_OPENCLAW_CONFIG` no longer break OpenClaw:** a config path with leading or trailing spaces now loads. A value that is only spaces counts as unset, so OpenClaw uses `.omx-config.json` (#5056).

### Compatibility

- No action is needed. There are no other changes to configuration, hooks or command syntax.

### Tests and chores

- Brought the v0.32.1 release back into `dev` and set the version to 0.32.2 (#5059).

### Contributors

Thanks to Bellman and @xqnode.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.32.1...v0.32.2

## [0.32.1] - 2026-12-29

Patch release with three fixes since v0.32.0.

### Fixed

- **Autoresearch commands keep their closing quote:** An evaluator command in `sandbox.md` that ends in a quoted argument, such as `node -e "..."`, no longer loses its last quote. Outer quotes are removed only when the value starts and ends with the same quote character (#5053).
- **Quality gates report a bad `mode`:** A gate whose `mode` is empty or not a string is now reported as invalid instead of being treated as `blocking`. Leaving `mode` out still means `blocking` (#5057).
- **No false warning for `askuserQuestion`:** A run that ends by asking the user a question no longer logs a warning that `askuserQuestion` is a legacy value (#5054).

### Compatibility

- **Check quality gates that set `mode`:** a gate with an empty or non-string `mode`, such as `""` or `null`, used to run as `blocking`. It is now invalid and left out of the active gates. Set `mode` to `blocking` or `advisory`, or remove it to keep `blocking` (#5057).
- There are no other changes to configuration, hooks or command syntax.

### Tests and chores

- Brought the v0.32.0 release back into `dev` and set the version to 0.32.1 (#5052).
- Fixed an Ultragoal test that could fail intermittently and break the tests after it (#5055).

### Contributors

Thanks to Bellman and @xqnode.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.32.0...v0.32.1

## [0.32.0] - 2026-12-29

Minor release: adds `--token-budget` to `omx ultragoal create-goals` and `omx ultragoal add-goal` (#5046), with Ultragoal steering and status fixes (#5036, #5037, #5045), Ralplan `send_input` review continuation (#5028), plugin setup repair (#5030, #5023), Unicode workflow slugs (#5024), other fixes, documentation and dependency updates, and the dev sync/version bump since v0.31.7.

### Added

- `omx ultragoal create-goals` and `omx ultragoal add-goal` now accept `--token-budget <N>` (or `--token-budget=<N>`) to set a positive integer token budget for the Codex goal. In aggregate mode, `create-goals` stores one plan-level budget and emits it once in the aggregate `create_goal` payload, while `add-goal --token-budget` is rejected because adding a story cannot change the run budget; in per-story mode, `create-goals` accepts a budget only when it resolves to one story, and `add-goal` stores the budget on the added story. Leaving the option out keeps the existing objective-only payloads. `docs/ultragoal.md`, the Ultragoal skill, and `omx-capabilities.lock.json` were updated (#5046).

### Fixed

- Splitting or replacing an Ultragoal goal now keeps each new child goal's token budget in the plan, the audit trail, and the per-story handoff. If any child budget is not a positive integer, the whole change is rejected before the plan is modified (#5036).
- Ultragoal commands now reject missing or empty values before writing anything, including a flag followed immediately by another flag, an empty `=` value, or an empty `--goal`; a following `--json` can no longer be saved as a goal or objective (#5037).
- `omx ultragoal status` no longer reports a reconciliation error for a completed aggregate plan when an older replaced goal is still marked in progress; replaced goals are ignored when selecting the active goal (#5045).
- Ralplan now treats a V1 `send_input` message as reviewer continuation only when it directly assigns a review or verification to the same tracked Architect or Critic from the current run, with a correlation ID, matching role, and the required review-continuation marker; generic, interrupted, ambiguous, unrelated, retracted, and cross-session sends are ignored. Sending a message does not count as a completed review or verdict, and a failed `send_input` is recorded as a failed continuation. Ralplan skill and contract docs were updated (#5028).
- `omx update` now runs a plugin setup refresh when the package is already current but plugin setup is stale or incomplete: the setup-completion record is missing or old, the active package location changed, the local marketplace entry points elsewhere, the expected plugin cache for the chosen scope is missing or invalid, or the OMX plugin is missing or disabled in `config.toml`. Setup records the active package location it configured, and the install stamp follows the selected `CODEX_HOME`. `omx doctor` now reports the active package, installed plugin cache versions, expected plugin version, live marketplace registration, and setup-completion record as separate facts. README and getting-started docs updated (#5030).
- `omx setup` no longer leaves ownership records behind for native agent files it removed, including four retired roles, while preserving custom or unknown agent files and existing entries such as dangling links (#5023).
- Mission, autoresearch, and performance-goal folder names now keep letters, marks, and digits from any script, normalize Unicode, drop invisible variation selectors, trim trailing separators, and stay within 255 UTF-8 bytes, so names such as `결제-개선` and `로그인-개선` stay distinct instead of sharing the fallback name (#5024).
- `omx session --limit` and `--context` now reject partly numeric values such as `1e3` instead of silently using the leading digits (#5026).
- When an `omx` launch in a worktree exits without a captured Codex session ID, the resume hint now prints the worktree path on its own line and shows `cd <worktree-path> && omx resume --last`; Codex and OMX session IDs are labeled separately (#5019).
- On Windows, repeated plugin hook registrations now work instead of failing after the first hook; the plugin cache live-pin record is opened read-write on Windows so its timestamp can be refreshed, with the same identity, link, content, and lock checks. POSIX still opens read-only (#5021; reported in #5020 by @grimmjoww).
- Blank or whitespace-only `OMX_DISPATCH_COOLDOWN_SECONDS` and `OMX_IDLE_COOLDOWN_SECONDS` values are now ignored instead of being treated as zero seconds (#5041).
- Per-event notification settings now respect `enabled: false` for a platform even when that platform is enabled globally; enabling a platform for a specific event still overrides a global disable, and OpenClaw or custom transports still work as fallbacks (#5048).
- Empty or whitespace-only wiki searches no longer score every page by title (#5042).
- URL reads now honor `maxRedirects: 0` instead of using the default, and parse quoted or semicolon-separated `charset` parameters in `Content-Type` correctly (#5047).
- A turn-complete notification with no session ID is accepted when `OMX_SESSION_ID` matches the selected session, which is true for sessions launched through `omx`; without that variable, its thread ID must match one of the selected session's known IDs. Otherwise the notification is skipped and no session state is written, so one chat can no longer wake Ralplan or workflow state in another chat sharing the working directory (#5049; reported in #5044 by @maoxiao0314).

### Changed

- Dev base version synced to `0.31.8` across `package.json`, `package-lock.json`, `Cargo.toml`, `Cargo.lock`, and `plugins/oh-my-codex/.codex-plugin/plugin.json` after merging `main` v0.31.7 into `dev` (#5022); this release then bumps the same metadata to `0.32.0`.
- Dependency updates: `libc` from `0.2.191` to `0.2.192` (#5038) and `@biomejs/biome` from `2.6.11` to `2.6.12` (#5039).

### Documentation and tests

- `CONTRIBUTING.md` now documents KISS contribution rules, replacing safeguards before deleting them, and links epic #3491 (#5029).
- Progressive guidance measured-source baseline snapshots were refreshed for the Ralplan (#5028) and setup cleanup (#5023) changes.
- Ultragoal test expectation updated for the missing-value error from a bare `--token-budget` (#5050).

### Contributors

Thanks to Bellman, @ahad-hossin, @dependabot[bot], @ev78394, @grimmjoww, @gtparkk, @iqdoctor, @maoxiao0314, @xqnode, and @zhusha483611-glitch.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.31.7...v0.32.0

## [0.31.7] - 2026-12-28

Patch release per owner directives 2026-12-16: defaults update setup refresh to user-scope plugin skills when no saved setup choice exists while preserving saved and legacy user delivery on top of the v0.31.6 baseline without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

### Fixed

- Update setup refresh now defaults to `--scope user --plugin` when no saved setup preference exists instead of invoking setup without a scope or install mode; saved `scope` and `installMode` preferences are preserved, cross-folder refresh keeps `--legacy` user delivery when existing prompts, `[OMX]`-badged skills, or an installation receipt show an OMX-managed legacy user install, and a valid installed plugin cache takes precedence over retained legacy `[OMX]` leftovers (#5016).
- Deferred global update and installed setup refresh now resolve refresh arguments asynchronously against the effective `CODEX_HOME` (`ownership.environment.CODEX_HOME` or `CODEX_HOME`, falling back to `~/.codex`) and await the result before writing the deferred payload or spawning the setup child (#5016).

### Changed

- Dev base version synced to `0.31.7` across `package.json`, `package-lock.json`, `Cargo.toml`, `Cargo.lock`, and `plugins/oh-my-codex/.codex-plugin/plugin.json` after merging `main` v0.31.6 into `dev` (#5014).

### Contributors

Thanks to Bellman and @iqdoctor.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.31.6...v0.31.7

## [0.31.6] - 2026-12-27

Patch release per owner directives 2026-12-16: keeps Autopilot cancellation and restart state consistent, rejects unexplained Ralplan reviewer replacement handoffs, and surfaces Ultragoal writable-state-scope diagnostics and Stop-hook recovery on top of the v0.31.5 baseline without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

### Fixed

- Autopilot cancellation now serializes with progress updates while preserving committed supervisor and skill state if the summary refresh fails and reporting that failure; on macOS and Linux it replaces only a verified matching summary and keeps detached cancellation within its existing file set, recovery preserves run IDs and handoffs, rejects delayed progress after cancellation, and distinguishes a fresh start from a retry, and native Stop plus the plugin oversized-input fallback check the active supervisor when run IDs differ while preserving the terminal decision when identity evidence is incomplete (#5011).
- Ralplan now persists readable native dispatch replacement checks for reviewer roles and treats a replacement spawn with a prior same-role child and `reason_code: "unknown"` as an unexplained reviewer replacement; terminal Ralplan handoff writes and Autopilot `ralplan -> ultragoal` handoffs are rejected through both `state_write` and `updateModeState` with the missing `new_lane_reason` and recognized reason codes reported, while legitimate continuation, justified replacements (`requirements_changed` / `continuation_unavailable`), fresh first reviews, and cancellation or failure closeouts with retained approval fields are preserved; Ralplan skill guidance, contract docs, and the capabilities lock digest were updated (#5007; #5001).
- OMX-managed local interactive Codex launches and resume now pass `--no-daemon` so the shared app-server daemon cannot leak one session's environment (`OMX_ROOT`/`OMX_SESSION_ID`) into another session's tool shell while remote/server and `omx exec` paths keep their semantics; writable-state-scope diagnostics now name the selected state root, its source, and the selected `session.json` status with ownership checks still fail-closed, and the active-goal Stop hook emits a bounded `ultragoal_writable_scope_unresolved` block with recovery guidance instead of repeating an unachievable checkpoint request (#4996; #4993).
- The Ultragoal Stop-hook writable-scope recovery check now also inspects current-turn transcript evidence when the hook process itself can resolve the writable state scope: it requires exactly one current-turn `task_started` record matching the strict Stop payload `turn_id`, a direct `exec_command` invocation of `omx`/`gjc ultragoal checkpoint` with a uniquely paired later output, and an exact `WRITABLE_STATE_SCOPE_ERRORS` diagnostic, failing closed on ambiguous evidence and surfacing `ultragoal_writable_scope_unresolved` with recovery instructions when the tool shell lost the launcher's `OMX_ROOT`/`OMX_SESSION_ID` binding (#5010; #4993).

### Changed

- The Silver Rule now explicitly covers both Codex collaboration schemas (`fork_context=false` for V1 and `fork_turns="none"` for V2), documents the V1/V2 tool names, argument fields, conditional exposure, and continuation differences, and instructs inspecting the exposed schema and reporting independent review unavailable if a clean start cannot be established while keeping reviewer continuation and fresh review as separate decisions (#4999).
- `.gitignore` now explicitly marks `/.omx/project-memory.json` as local project state not to be committed, documenting the intent of the existing `.omx/` ignore rule (#5009).
- Dev base version synced to `0.31.6` across `package.json`, `package-lock.json`, `Cargo.toml`, `Cargo.lock`, and `plugins/oh-my-codex/.codex-plugin/plugin.json` after merging `main` v0.31.5 into `dev` (#5012).

### Contributors

Thanks to Bellman, @iqdoctor, and @ev78394.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.31.5...v0.31.6

## [0.31.5] - 2026-12-27

Patch release per owner directives 2026-12-16: revalidates HUD state immediately before the notify fallback watcher's fallback auto-nudge so a leader turn completed during the leader nudge tick is not mistaken for a stalled turn, on top of the v0.31.4 baseline without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

### Fixed

- The notify fallback watcher's fallback auto-nudge tick now re-reads scoped `hud-state.json` once immediately before the side-effecting `maybeAutoNudge()` call when the tick was seeded with the shared cycle HUD snapshot; if the HUD state is missing or its `last_turn_at`/`turn_count` changed during the leader nudge tick, it records `hud_state_changed` and skips the nudge instead of nudging a leader that completed a turn mid-tick, while an unchanged stalled turn is still nudged once per eligible signature (#4997; #4326).

### Contributors

Thanks to Bellman.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.31.4...v0.31.5

## [0.31.4] - 2026-12-27

Patch release per owner directives 2026-12-16: hardens `omx resume` OMX session selector resolution and session-pointer guidance, keeps inspection-only guidance for unusable session pointers, and prefers the installed plugin worker skill on top of the v0.31.3 baseline without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

### Fixed

- `omx resume` now resolves explicit OMX session IDs (`omx-...`) and `omx resume --last` through validated lifecycle records, a unique native Codex UUID mapping, and matching transcript/cwd evidence before launch: selectors are validated before resume home preparation, lifecycle records are read once per resolution, lifecycle cwd is distinguished from the launched effective cwd (`OMX_EFFECTIVE_CWD`), the mapping is revalidated before launch, and missing, malformed, ambiguous, or changed mappings fail closed instead of forwarding an unverified selector to Codex; detached failures now carry validated owner IDs and print liveness-aware session-pointer next steps (live-attached with tmux attach guidance, live-unattached, verified-dead resume hint, or inspection-only) plus distinct-root `OMX_ROOT` guidance (#4992).
- Startup and recovery session-pointer handling again reports inspection-only guidance for malformed, unknown-schema, and foreign-cwd pointers while keeping owner-conflict aborts for usable pointers and supported-schema occupied pointers whose liveness is unobservable; both paths still abort before any pointer write (#4994).
- Team worker bootstrap instructions now direct workers to load the enabled plugin skill `oh-my-codex:worker` from its discovered `SKILL.md` path first, falling back to the legacy `~/.codex/skills/worker/SKILL.md`, `.codex/skills/worker/SKILL.md`, and repo `skills/worker/SKILL.md` paths; the plugin mirror, capabilities lock digest, and measured progressive-guidance baseline were refreshed (#4995), and the released baseline revision and measured-source fingerprint are pinned to the merged `dev` commit after #4992 changed a measured source.

### Contributors

Thanks to Bellman, @iqdoctor, and @ev78394.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.31.3...v0.31.4

## [0.31.3] - 2026-12-26

Patch release per owner directives 2026-12-16: binds `omx question` UI placement and answer return to the verified session-owned tmux pane on top of the v0.31.2 baseline without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

### Fixed

- `omx question` now resolves the pane owning the requesting session (session-scoped state, explicit bridge, or process-ancestry probe) before building renderer launch arguments and the split/new-window target, failing closed with `question_pane_ownership_conflict` or `question_pane_ownership_unverified` instead of routing the UI or answer return to another tmux window; runtime process ownership is finalized before launch arguments are built, and the hook advisory wording no longer recommends an unverified inherited `$TMUX_PANE` (#4990; closes #4987).

### Contributors

Thanks to Bellman.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.31.2...v0.31.3

## [0.31.2] - 2026-12-26

Patch release per owner directives 2026-12-16: reduces idle notify fallback watcher reads and fixes Windows `npm.cmd` spawning without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

### Fixed

- The notify fallback watcher now resolves `hud-state.json` once per idle active-team cycle and passes it to leader staleness and fallback auto-nudge, reducing `hud-state.json` reads from two to one per idle cycle while preserving the legacy root fallback and interactive-suppressed skip (#4983; #4326).
- The notify fallback watcher now threads the active team config already loaded during watcher active-team resolution into leader nudge evaluation and `readLatestTeamProgressEvidenceMs()`, and skips already-candidate team names in the canonical fallback scan, reducing `manifest.v2.json` reads from four to one per idle cycle while standalone callers keep existing reads (#4985; #4326).
- The notify fallback watcher candidate team-state scan now reuses the phase document already read by watcher team resolution (memoized per leader-nudge evaluation), reducing `phase.json` reads from about seven to about six per idle cycle because terminal/shutdown guards must still re-read it; shutdown `terminal_epoch` writes at persistence race boundaries are detected, and canonical-fallback teams now preserve the full phase document including `terminal_epoch` instead of a synthetic `{ current_phase }` document (#4986; #4326).
- Windows build and compiled-CI scripts now route `.cmd`/`.bat` launches such as `npm.cmd` through `cmd.exe` (`ComSpec`) with `/d /s /c` instead of spawning `npm.cmd` directly, avoiding `EINVAL` on Node.js >= 20; non-Windows behavior is unchanged (#4984).

### Contributors

Thanks to Bellman and @luxiaoyu070.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.31.1...v0.31.2

## [0.31.1] - 2026-12-26

Patch release per owner directives 2026-12-16: reuses the active team state already loaded by the notify fallback watcher in the leader nudge cycle without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

### Fixed

- The notify fallback watcher now passes the already parsed active `team-state.json` path and state from `runLeaderNudgeTick()` into `maybeNudgeTeamLeader()`, so an idle active-team cycle reads the active team state once instead of twice while standalone callers keep the existing file read and removed team-state files are still skipped (#4981; #4326).

### Contributors

Thanks to Bellman.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.31.0...v0.31.1

## [0.31.0] - 2026-12-26

Minor release per owner directives 2026-12-16: the `code-review` skill adds a temporary 👀 reaction while reviewing one specific GitHub issue or PR by default (with opt-out), the notify fallback watcher reads `team-leader-nudge.json` once per idle active-team cycle, and `.gitignore` ignores local Entire, OMX, and Beads state.

### Added

- The `code-review` skill now adds a temporary 👀 reaction when reviewing one specific GitHub issue or PR and removes only the reaction it created (`201`) when the review ends, including failed, cancelled, or stopped reviews; the behavior is on by default with opt-out through the user or repository agent instructions, is best effort, is skipped for list inventory, broad searches, read-only reviews, and `batch-child` lanes (the coordinator owns it in batch mode), and never affects findings, gates, or the recommendation (#4976; closes #4967).

### Fixed

- The notify fallback watcher's active-team leader nudge now passes the already parsed `previousProgressAtMs` into `readLatestTeamProgressEvidenceMs` through an optional `nudgeProgressMs` input, so an idle active-team cycle reads `team-leader-nudge.json` once instead of twice while standalone callers keep the existing read (#4978; #4326).

### Changed

- Repository `.gitignore` now ignores local `.entire/`, `.omx` (any depth), and `.beads/` state so local Entire settings, OMX runtime state, and Beads issue databases are not committed (#4974, #4979, #4975).

### Contributors

Thanks to Bellman and Valeriy Pavlovich.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.30.0...v0.31.0

## [0.30.0] - 2026-12-26

Minor release per owner directives 2026-12-16: adds status-aware CLI next steps for session-pointer conflicts, links the fixed evaluation corpus to static render evidence, prepends validated Slack mentions, keeps latest trace entries on tied timestamps, and reuses the deep-interview gate in active-team leader nudge.

### Added

- CLI launch, resume, detached-leader, and `omx auth` hotswap session-pointer aborts now print bounded status-aware next steps for stale-dead, live owner, non-runtime-owner, malformed, identity-indeterminate, foreign-cwd, and uncertain pointers while preserving pointer evidence; `stale-dead` is now surfaced as an unusable pointer status (#4973; #4966).

### Fixed

- Slack webhook notifications now prepend a validated configured mention (`<!here>`, `<!channel>`, `<!everyone>`, or `<@USER_ID>`) to the message text and ignore invalid mentions (#4971).
- Trace-server `readLogFiles` now retains the latest entries when timestamps tie instead of dropping the newest tied entry (#4972).
- The notify fallback watcher now reuses the deep-interview gate result computed in a cycle for the active-team leader nudge instead of re-reading the gate state, so a root deep-interview suppresses the leader nudge for that cycle (#4970; #4326).

### Documentation

- Progressive-guidance offline measurement now links each fixed evaluation corpus scenario to its fixture setup profile's production render, checking required invariants statically, mapping expected guidance layers to rendered layer bytes, and reporting static delivery totals in report schema version 6 with a RESULTS.md evidence table; L3 runtime and live metrics remain unobserved (#4969; #4524).

### Contributors

Thanks to Bellman and zhengqiuyang.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.29.6...v0.30.0

## [0.29.6] - 2026-12-26

Patch release per owner directives 2026-12-16: reports production-rendered progressive-guidance candidate layer budgets for every setup profile, reads worker status once per leader nudge cycle, and refreshes the progressive-guidance baseline revision without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

### Fixed

- The notify hook leader nudge now derives all-workers-idle from the team progress snapshot instead of reading each worker's `status.json` separately, so each worker status is read once per idle active-team cycle (#4964; #4326).

### Documentation

- Progressive-guidance offline measurement now partitions each production `renderAgentsTemplate` output through the existing module parser and candidate layer assignment, reporting rendered L0/L1/L2/operator budgets, canonical deltas, and provisional range evidence for all eight setup profiles (report schema version 5); rendered L0 is inside 5–8 KB for six of eight profiles and rendered L0+L1 is inside 8–12 KB for all eight, while live trials remain unobserved (#4965; #4524).
- Refreshed the progressive-guidance baseline revision in `RESULTS.md` to match the measured source after the legacy model-table migration change (#4963; #4578).

### Contributors

Thanks to Bellman.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.29.5...v0.29.6

## [0.29.5] - 2026-12-26

Patch release per owner directives 2026-12-16: reports the offline candidate layer budget for progressive guidance, preserves legacy four-column model-table heading and role edits in recordless AGENTS.md files, and reuses the watcher cycle session scope for active-team leader nudge without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

### Fixed

- Refreshing recordless legacy four-column model-table-only AGENTS.md files now treats edited headings, separator rows, and role rows as local-edit conflicts instead of migrating them as stale generated content, while normalizing the legacy provider note and ignoring narrow placeholder tables (#4960; #4578; refs #4523).
- The notify fallback watcher now reuses its cycle session scope for the active-team leader nudge, deep-interview gate, and HUD staleness check instead of re-reading `session.json` and rescoping state directories within an idle cycle (#4961; #4326).

### Documentation

- Progressive-guidance offline measurement now assigns every canonical template module to a proposed candidate layer, reports exact L0/L1/L2/operator byte totals and target estimates (report schema version 4), and records that neither provisional target is reachable by whole-module relocation alone (#4959; #4524).

### Contributors

Thanks to Bellman.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.29.4...v0.29.5

## [0.29.4] - 2026-12-25

Patch release per owner directives 2026-12-16: coordinates disposable runtime CODEX_HOME cleanup with managed Codex daemon shutdown and verified updater termination, pins the progressive-guidance evaluation corpus and records per-setup-profile static totals, accepts pane-id leader owners in HUD mutation authority, and preserves edited four-column legacy model-table headers without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

### Fixed

- Disposable runtime CODEX_HOME cleanup now stops the managed Codex app-server daemon with a home-scoped CODEX_HOME, terminates verified leftover daemon/updater processes under the runtime home release tree, and retries transient Windows removal errors (#4953; refs #4945).
- HUD mutation authority now accepts canonical tmux pane IDs as leader owner IDs in addition to alphanumeric owner IDs (#4957; #4326).
- Refreshing recordless legacy model-table-only AGENTS.md files now treats edited four-column model-table headers as local-edit conflicts instead of migrating them as stale content, while ignoring narrow placeholder model tables (#4956; #4578).

### Documentation

- Progressive-guidance offline measurement now validates a pinned fixed evaluation corpus fixture and records per-setup-profile static byte totals while keeping live trials unobserved (#4954; #4524).

### Contributors

Thanks to Bellman.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.29.3...v0.29.4

## [0.29.3] - 2026-12-25

Patch release per owner directives 2026-12-16: measures progressive-guidance worker instruction composition, reuses runtime authority probes in team dispatch, preserves edited legacy model-table headers, balances the Ralph pane authority format, counts mirrored session-search hits once, and keeps Windows runtime CODEX_HOME socket paths under SUN_LEN without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

### Fixed

- Progressive-guidance static measurement now covers production single-workspace worker instruction composition and a duplicate-scope fixture (#4947; #4524).
- Team dispatch in the notify fallback watcher now reuses the runtime authority result within an idle cycle instead of probing runtime authority files repeatedly (#4948; #4326).
- Refreshing a recordless legacy model-table-only AGENTS.md now treats an edited model-table header as a local-edit conflict to preserve instead of migrating it as stale generated content (#4950; #4578).
- The notify fallback watcher now emits a balanced Ralph pane authority tmux format expression (#4943; #4937).
- Session search now counts mirrored event and response hits once before applying the result limit, pairing message content, ordered images, and message phase while preserving distinct attachments and repeated real messages (#4951).
- Windows runtime CODEX_HOME selection now keeps the managed app-server control socket under the 108-byte SUN_LEN limit, falling back to short temporary runtime homes and reporting a clear error when no candidate fits (#4952; #4946).

### Contributors

Thanks to Bellman and wufei-png.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.29.2...v0.29.3

## [0.29.2] - 2026-12-25

Patch release per owner directives 2026-12-16: refreshes the progressive-guidance baseline revisions and sources, hardens legacy AGENTS.md model-table merging, reduces notify watcher state reads, keeps session search snippets UTF-16 safe, withholds the active subagent summary from subagent children, settles tmux text before Hermes submit keys, and records the accepted composer boundary without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

### Fixed

- Progressive-guidance baseline revisions and measured-source assertions now track the latest measured sources and Team-worker delivery changes (#4930, #4932, #4939; #4524, #4863).
- Merging legacy AGENTS.md now preserves deleted legacy model-table row edits and detects legacy model-table use-case edits instead of overwriting or missing them (#4933, #4941; #4578).
- The notify fallback watcher now reuses the interactive gate result within a cycle and reads `session.json` once per idle cycle (#4934, #4942; #4326).
- Queue-first busy worker-stop handling now sends a queue-first leader nudge when a Codex worker stops (#4935; #4330).
- Session search snippets now walk context by code point so emoji and other surrogate-pair characters stay intact (#4936).
- Session-context native hooks now withhold the active subagent summary from subagent children so the `[Subagents]` marker stays leader-only (#4940; #4863).
- The Hermes bridge now waits for tmux text to settle before sending submit keys (#4944).

### Documentation

- Recorded the accepted composer boundary and marked the #4330 research notes as historical (#4938).

### Contributors

Thanks to Bellman and Oscar.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.29.1...v0.29.2

## [0.29.1] - 2026-12-25

Patch release per owner directives 2026-12-16: aligns the progressive-guidance baseline with its measured sources, withholds shared context from Team workers, caches already-nudged stalled HUD turns, sends one Enter after queue-first Tab, and preserves model-table edits when merging legacy AGENTS.md without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

### Fixed

- The progressive-guidance baseline now cites the measured source revision and includes `src/scripts/codex-native-hook.ts` in the measured sources (#4925; #4524).
- Session-context guidance now withholds shared context from Team workers as well as native subagents (#4926; #4863).
- The notify fallback watcher now caches the already-nudged result for stalled HUD turns instead of repeating state and config reads on every idle tick (#4927; #4326).
- Queue-first notify-hook sends now press Enter once after the queued Tab when the leader is busy (#4928; #4330).
- Merging legacy AGENTS.md now preserves local model-table edits by treating mismatched legacy model tables as a conflict instead of overwriting them (#4929; #4578).

### Contributors

Thanks to Bellman.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.29.0...v0.29.1

## [0.29.0] - 2026-12-25

Minor release per owner directives (decide version from actual change content, not conventional-commit prefix): adds exact native subagent final-output references and the user-facing `omx subagents output` helper (#4823; #4244), so this release requires a minor bump from `0.28.15` to `0.29.0`.

### Added

- Native subagent tracking now records exact final-output references from Codex rollout files, verified by sha256, and the new `omx subagents output <thread-id> [--turn <turn-id>]` command prints the exact final report of a completed native subagent turn (#4823; #4244).

### Fixed

- Session-context shared memory, priority notes, and wiki context are withheld from native subagents (#4919; #4863).
- The progressive-guidance baseline now cites the source revision matching the measured template (#4920; #4524).
- The notify watcher now keeps terminal dispatch requests idle (#4921; #4326).
- Guidance inspect now warns on non-object setup preferences instead of treating them as an object (#4922; #4578).
- Notify-hook dispatch is now queue-first when a Codex worker is busy (#4923; #4330).

### Contributors

Thanks to Bellman.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.28.15...v0.29.0

## [0.28.15] - 2026-12-25

Patch release per owner directives 2026-12-16: frames session-context compaction guidance for the next compaction, corrects the #4795 historical baseline revision and reduction delta, ignores transcript trigger history in dispatch draft checks, reuses the runtime compatibility preflight across dispatch ticks, and shows ownership baseline state in guidance inspect text without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

### Fixed

- Session-context compaction guidance now frames the instruction for the next context compaction (#4912; #4863).
- The progressive-guidance historical baseline now cites the correct #4795 revision, starting byte count, and reduction delta (#4913; #4524).
- Dispatch draft detection now ignores echoed transcript trigger history outside the active composer (#4914; #4330).
- The runtime bridge now reuses the compatibility preflight and default bridge per state/environment across dispatch ticks (#4916; #4326).
- Guidance inspect text now shows ownership baseline state and record columns (#4917; #4578).

### Contributors

Thanks to Bellman.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.28.14...v0.28.15

## [0.28.14] - 2026-12-25

Patch release per owner directives 2026-12-16: aligns the progressive-guidance baseline revision with its measurement, skips the Ralph steer lock when progress is fresh, constrains native leaf guards on AGENTS.md duties, adds the current instruction delivery matrix, ignores scrollback trigger history in worker draft checks, skips dangling AGENTS.md backup symlinks, and defines clean Silver Rule context for `fork_turns` without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

### Fixed

- The progressive-guidance measurement baseline now cites the revision and date matching the measured template (#4905; #4524).
- The notify watcher now skips creating the Ralph steer lock when progress is fresh (#4906; #4326).
- Native leaf subagent guards now constrain AGENTS.md ask-the-user and orchestration duties (#4907; #4863).
- The current instruction delivery matrix is now documented in `docs/guidance-schema.md` (#4909; #4863).
- Team worker draft checks now ignore scrollback trigger history outside the active composer (#4910; #4330).
- Setup now treats dangling AGENTS.md backup symlinks as existing entries when choosing backup paths (#4911; #4578).
- The leader Silver Rule now defines clean context for `fork_turns` and keeps the reviewer reference unambiguous (#4908; #4863).

### Contributors

Thanks to Bellman.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.28.13...v0.28.14

## [0.28.13] - 2026-12-25

Patch release per owner directives 2026-12-16: reuses the cached active-team pane probe across idle watcher cycles, removes the unused runtime-overlay contract and maintainer path, updates the progressive-guidance baseline for current template compaction, matches baselines with six padded policy blocks, and guards code simplifier composer sends without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

### Fixed

- The notify fallback watcher now reuses the cached active-team pane probe across idle cycles (#4899; #4326).
- The unused runtime-overlay contract and maintainer path are now removed (#4898; #4863).
- The progressive-guidance measurement baseline now accounts for current template compaction (#4900; #4524).
- Managed baseline matching now accepts six padded policy blocks (#4902; #4578).
- Code simplifier composer sends are now guarded before logging the trigger (#4901; #4330).

### Contributors

Thanks to Bellman.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.28.12...v0.28.13

## [0.28.12] - 2026-12-24

Patch release per owner directives 2026-12-16: syncs the progressive-guidance measurement baseline after template edits, shell-quotes the AGENTS.md backup recovery command, skips unchanged deferred dispatch request writes, withholds the leader-only Ralph gate and launch appendix from child sessions, and queues busy leader idle reminders with Tab without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

### Fixed

- Progressive-guidance measurement baseline is now kept in sync after template edits (#4891; #4524).
- AGENTS.md backup recovery command is now shell-quoted (#4892; #4578).
- The notify watcher now skips unchanged deferred dispatch request writes (#4893; #4326).
- Leader-only Ralph gate and launch appendix are now withheld from child sessions (#4894; #4863).
- Busy leader idle reminders are now queued with Tab (#4895; #4330).

### Contributors

Thanks to Bellman.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.28.11...v0.28.12

## [0.28.11] - 2026-12-24

Patch release per owner directives 2026-12-16: keeps progressive-guidance measurement baseline docs and tests in sync, matches legacy guidance baselines with padded adjacent policy blocks, consolidates AGENTS delegation and verification statements, honors adaptive poll intervals for authority health, documents opt-in shared registry stdio setup with Claude-Mem, and keeps queue-first Tab on dispatch retries without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

### Fixed

- Progressive-guidance measurement baseline docs and tests are now kept in sync (#4883; #4524).
- Legacy guidance baseline matching now accepts padded adjacent policy blocks (#4885; #4578).
- AGENTS guidance now uses single delegation and verification statements (#4886; #4863).
- The authority-health watcher now honors the adaptive poll interval (#4887; #4326).
- Opt-in shared registry stdio setup with Claude-Mem is now documented (#4888).
- Queue-first Tab behavior is now kept on dispatch retries (#4889; #4330).

### Contributors

Thanks to Bellman and AJ Green.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.28.10...v0.28.11

## [0.28.10] - 2026-12-24

Patch release per owner directives 2026-12-16: fixes AGENTS ask-boundary rendering, unchanged leader nudge bookkeeping writes in the notify watcher, root-only SessionStart fragment delivery to Team workers, CRLF handling in Team paste composer payloads, and pristine model-table provider-note drift without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

### Fixed

- AGENTS renders now share a single ask boundary across managed and legacy guidance surfaces (#4878; #4863).
- The notify watcher now skips unchanged leader nudge bookkeeping writes (#4879; #4326).
- Root-only `SessionStart` fragments are now withheld from Team workers (#4880; #4524).
- Team paste composer payloads now collapse CRLF line endings (#4881; #4330).
- Pristine model-table provider-note drift is now refreshed (#4882; #4578).

### Contributors

Thanks to Bellman.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.28.9...v0.28.10

## [0.28.9] - 2026-12-24

Patch release per owner directives 2026-12-16: fixes progressive-guidance measurement documentation, lock-free canonical team reads in the notify watcher, CR/LF handling in guarded tmux literal composer payloads, padded policy block handling in pristine legacy guidance checks, and Team orchestrator overlay delivery to native subagents without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

### Fixed

- The progressive-guidance measurement harness now describes the dirty-worktree current-check behavior in `RESULTS.md` and `measure.mjs` (#4871; #4524).
- The notify watcher now reads canonical team manifests through lock-free snapshots so active-team discovery does not take membership locks (#4874; #4326).
- Guarded literal tmux composer payloads now normalize CR, LF, and CRLF to spaces before sending so newlines cannot act as submit keypresses (#4875; #4330).
- Pristine legacy guidance checks now accept files containing multiple independently padded policy blocks and compare managed/model-only baselines against all known variants (#4876; #4578).
- The Team orchestrator session-context overlay is withheld from native subagent sessions (#4872; #4863).

### Contributors

Thanks to Bellman.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.28.8...v0.28.9

## [0.28.8] - 2026-12-24

Patch release per owner directives 2026-12-16: fixes MCP notepad section mapping, Rust direct-literal newline handling, measurement anchor verification, managed digest separator matching, leader git probe overhead, agent TOML escaping, plugin AGENTS model-table refresh, SessionStart worktree guidance, and wiki YAML flow array parsing without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

### Fixed

- `notepad_read` / notepad section operations now map `working` to the `WORKING MEMORY` heading and match Markdown section headers on whole lines (#4857).
- Rust direct literal tmux sends now replace CR, LF, and CRLF with spaces, matching the TypeScript transport (#4858; #4330).
- The progressive-guidance measurement harness now verifies the durable runtime invariants anchor heading target as well as the canonical link and supports a `--template` override (#4859; #4524).
- Managed digest baseline matching now normalizes whitespace-padded policy separators into canonical blank-line variants (#4861; #4578).
- The notify fallback watcher and leader activity checks now skip leader branch git probes when HUD or leader runtime activity is already fresh (#4862; #4326).
- Generated native agent TOML now escapes backslashes and control characters in basic and multi-line strings (#4866).
- Setup now auto-refreshes generated-only plugin `AGENTS.md` drift limited to the model capability table (#4867; #4865).
- `SessionStart` now re-checks current worktree dirtiness before emitting persisted dirty-worktree guidance (#4868; #4864).
- Dirty-worktree guidance is now scoped to root startup sessions and tells agents to preserve user changes rather than committing, stashing, or discarding them (#4869; #4863).
- Wiki YAML flow-array parsing now respects quoted boundaries, escapes, and doubled single quotes when splitting entries (#4870).

### Contributors

Thanks to Bellman and 程序员青戈.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.28.7...v0.28.8

## [0.28.7] - 2026-12-24

Patch release per owner directives 2026-12-16: keeps CR/LF out of direct tmux literal send argv, matches managed baselines containing multiple padded policy blocks, skips the idle team dispatch lock preflight, and checks static render invariants in the progressive-guidance measurement harness without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

### Fixed

- Direct tmux `send-keys` literal argv now replaces CR, LF, and CRLF with spaces before encoding so newlines cannot act as submit keypresses (#4853; #4330).
- Managed baseline matching now handles files containing multiple independently padded user policy blocks by raising the bounded standalone-block variant state limit (#4854; #4523).
- Team dispatch now skips the locked preflight for idle teams when there are no runtime finalizations, no dispatch lock, and no pending local dispatch requests (#4855; #4326).
- Progressive-guidance measurement now records static render invariants for rendered output and reads the team orchestrator overlay through the session context (#4856; #4524).

### Contributors

Thanks to Bellman.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.28.6...v0.28.7

## [0.28.6] - 2026-12-24

Patch release per owner directives 2026-12-16: corrects progressive-guidance measurement attribution for canonical-session subagent `SessionStart` fragments and reuses the read-only process observation cache in the notify fallback watcher without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

### Fixed

- Progressive-guidance measurement now attributes `SessionStart` fragments delivered to belonging native subagent sessions to the canonical leader session, and `RESULTS.md` documents that delivery condition (#4850; #4524).
- The notify fallback watcher now enables the read-only process observation cache at startup, reusing matching live process observations across cycles for the 30s TTL instead of re-running platform process-identity probes every tick (#4851; #4326).

### Contributors

Thanks to Bellman.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.28.5...v0.28.6

## [0.28.5] - 2026-12-24

Patch release per owner directives 2026-12-16: updates the analyze skill to preserve source-provided forms verbatim, fixes HUD/watcher leader-activity and pane-probe reuse, fixes progressive-guidance measurement attribution, normalizes lone CR in tmux composer insertion, and ignores padded user policy blocks in the managed digest and baselines without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

### Changed

- The analyze skill now preserves source-provided forms verbatim (#4837).

### Fixed

- The notify fallback watcher reuses the active-team worker pane probe from resolved team state instead of probing panes again for leader nudges (#4839; #4326).
- Progressive-guidance measurement scopes measured `SessionStart` fragments to root sessions (#4840; #4524).
- Managed-digest stripping now ignores a blank-padded user policy block at the start of the digest (#4841; #4578).
- The HUD reuses the tick's validated pane snapshot for the tmux half of the authority liveness recheck (#4842; #4326).
- Progressive-guidance measurement now attributes Team-worker `SessionStart` fragments correctly (#4843; #4524).
- Tmux composer insertion now normalizes lone CR (as well as LF and CRLF) to a space so carriage returns cannot act as submit keypresses in literal payloads (#4844; #4330).
- Managed-digest stripping now ignores user policy blocks padded with multiple blank lines (#4845; #4578).
- Progressive-guidance measurement scopes conditional `SessionStart` fragment attribution (#4846; #4524).
- Managed baseline matching now handles policy blocks padded with blank lines (#4847; #4578).
- Leader-activity checks now read session-scoped HUD state (`sessions/<sessionId>/hud-state.json`) before falling back to the legacy root file, preventing stale leader nudges while the leader is active (#4848; #4326).

### Contributors

Thanks to Bellman and Valeriy Pavlovich.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.28.4...v0.28.5

## [0.28.4] - 2026-12-23

Patch release per owner directives 2026-12-16: fixes literal payload encoding for guarded and native tmux sends, reuses the git activity cache for team progress evidence, preserves external policy projection placement on refresh, and ignores blank-padded user policy at the end of the managed digest without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

### Fixed

- Guarded and native tmux sends now route literal payloads through the shared literal argv encoder and quote `;` command separators, preserving trailing `;` payloads and passing literal text after `--` (#4833; #4330).
- Team progress evidence reuses a short-lived per-path git activity cache when polling the same worktrees on each tick, avoiding repeated git activity reads (#4834; #4326).
- Managed `AGENTS.md` refresh now preserves an external user policy projection located outside the managed block instead of relocating it when regenerating the managed content (#4835; #4523).
- Managed-digest stripping now recognizes a user policy block padded with blank lines at the end of the digest and removes both surrounding separators, ignoring the blank-padded policy block (#4836; #4578).

### Contributors

Thanks to Bellman.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.28.3...v0.28.4

## [0.28.3] - 2026-12-23

Patch release per owner directives 2026-12-16: fixes literal tmux send argv encoding, watcher leader-nudge state resolution from the selected root, managed-digest policy block separator preservation, and guidance inspect source scope text output without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

### Fixed

- Direct tmux `send-keys` argv now encodes literal prompt payloads through the shared tmux literal encoder, preserving trailing `;` separators and ensuring the literal payload is passed after `--` (#4828; #4330).
- The watcher leader nudge reads session identity from the selected root (`cwd`) and emits team nudge events under the resolved state directory, so nudges follow the selected project root (#4829; #4326).
- Managed-digest stripping now preserves a single trailing blank line after a standalone policy block when it separates generated paragraphs, instead of dropping the separator from the following content (#4830; #4523).
- `omx guidance inspect` text output now includes a `Scope` column for each source alongside the JSON snapshot, rendering existing per-source scope data (#4831; #4578).

### Contributors

Thanks to Bellman.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.28.2...v0.28.3

## [0.28.2] - 2026-12-23

Patch release per owner directives 2026-12-16: fixes guidance inspection, tmux separator buffering, watcher compaction cadence, managed-digest block stripping, and Team worker instruction-override warnings without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

### Changed

- Progressive guidance static measurement (epic #4578 slice S6) is rebased onto current `dev` after template compaction and native `SessionStart` delivery, updating `scripts/progressive-guidance/RESULTS.md`, the measurement script, and its tests (#4821; #4524).

### Fixed

- Direct tmux argv encoding now preserves a trailing `;` separator for `team set-buffer` as well as `send-keys` literal payloads (#4822; #4330).
- The notify fallback watcher rate-limits delivery-store compaction to once per hour per process instead of compacting on every watcher cycle (#4824; #4326).
- Managed-digest stripping no longer removes a previous blank line when a standalone policy block without a trailing blank is followed by more content (#4825; #4523).
- `omx guidance inspect --profile worker` now warns that an active `OMX_MODEL_INSTRUCTIONS_FILE` override (with `OMX_BYPASS_DEFAULT_SYSTEM_PROMPT` not set to `0`) was not inspected (#4826; #4578).

### Contributors

Thanks to Bellman.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.28.1...v0.28.2

## [0.28.1] - 2026-12-23

Patch release per owner directives 2026-12-16: fixes existing HUD session duration rounding display without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

### Fixed

- HUD session duration now rounds elapsed time to whole minutes once before splitting into hours and minutes, so 59m40s renders `session:1h0m` instead of `session:60m` and 2h59m40s renders `session:3h0m` instead of `session:2h60m` (#4819).

### Contributors

Thanks to @SwastikTripathi.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.28.0...v0.28.1

## [0.28.0] - 2026-12-23

Minor release per owner directives 2026-12-16: #4808 changes user-visible launch and session-context behavior (removes default `-c model_instructions_file` injection and delivers OMX leader context solely through native `SessionStart` hooks), and #4814 adds native Ralplan dispatch telemetry with a replacement advisory and structured replacement-reason recording, alongside HUD lifecycle fixes #4815 and Ralplan test/doc waves #4811 and #4816.

### Added

- The native `SessionStart` hook is now the single channel for OMX leader session context across `startup`, `resume`, `clear`, `compact`, and `fork`, and launches warn when native session-context hooks are missing, disabled, incomplete, or untrusted without falling back to `-c model_instructions_file` (#4808).
- Native Ralplan dispatch decisions are recorded privacy-safely in existing tracker state and hook logs, unexplained Architect/Critic replacements emit a non-blocking advisory naming `followup_task` continuation and `new_lane_reason`, and leaders can record `requirements_changed` or `continuation_unavailable` through `omx state write` without prompts or task text being stored (#4814, #4816).

### Changed

- Default `-c model_instructions_file` injection and `OMX_STARTUP_MODEL_INSTRUCTIONS_FILE` plumbing were removed from leader launch, auth hotswap, and detached launch setup so Codex keeps its base prompt and shared background server; explicit user `-c model_instructions_file=...` arguments still pass through, launch-only state persists to `.omx/state/sessions/<id>/launch-context.json`, managed hooks align to `startup|resume|clear|compact|fork` with `additionalContextLimit: 0` on context-capable events, and the session timestamp/codebase map were dropped from model-facing context (#4808).
- Ralplan skill text and the consensus-gate contract document the authoritative native Autopilot/Ralplan dispatch route and continued-lane expectations (#4811).

### Fixed

- HUD native child lifecycle now stays in sync with the tracker roster: `SubagentStart` accepts top-level and nested parent-thread transcript metadata with `agent-<last-8-of-id>` fallback, completion preserves `native_started_at`, and trailing notify turn-complete events no longer resurrect completed native children (#4815; fixes #4813).

### Contributors

Thanks to @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.27.9...v0.28.0

## [0.27.9] - 2026-12-22

Patch release per owner directives 2026-12-16: strengthens the existing analyze skill's causal research workflow and bounds its causal loop and candidate labels, respects file paths and severity in single-file code-intel diagnostics, keeps APFS lease namespace identity stable across reboots, and propagates Docs Check whitespace failures, without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

### Changed

- The analyze skill now generates candidate mechanisms with explicit refutation criteria, distinguishes material alternatives, ranks explanations with a Basis column when ranking helps, and separates candidate labels; the plugin mirror, capabilities lock digest, and analyze skill contract test were updated accordingly (#4803, #4807; closes #4806).

### Fixed

- Single-file `code-intel` diagnostics now filter by the requested file path and severity, preserve diagnostics reported under aliases of the same file, and handle symlinked or case-variant paths by stable file identity (#4802).
- APFS lease namespace identity now remains stable across reboots by deriving durable evidence from the inherited directory descriptor through the `omx-runtime namespace-identity` helper, while preserving existing mode-binding lease behavior (#4805).
- The Docs Check workflow now propagates `git diff --check` whitespace failures instead of masking them, and fetches enough history to diff the change against its parent commit (#4801).

### Contributors

Thanks to @kasparsj, @wufei-png, Valeriy Pavlovich, and Bellman.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.27.8...v0.27.9

## [0.27.8] - 2026-12-22

Patch release per owner directives 2026-12-16: fixes plugin-mode native OMX session initialization for Paseo-managed Codex agents without adding a new user-facing capability, configuration source, CLI surface, data source, or workflow capability.

### Fixed

- In plugin mode, the hook launcher now recognizes a direct `codex app-server` child of `Paseo Daemon` on macOS and Linux, verifies the Paseo agent ID against the app-server launch arguments, and validates the transcript and workspace before routing the hook through the existing native session checks; the native handler still decides session ownership, and a different process layout or unavailable process information leaves the route inactive (#4800; fixes #4799).

### Documentation

- Added troubleshooting guidance for Paseo-managed Codex agents that start without a native session binding, including `omx doctor`, `npm run build:runtime` for local development builds, and a warning not to fabricate session pointers (#4800).

### Contributors

Thanks to @kasparsj.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.27.7...v0.27.8

## [0.27.7] - 2026-12-22

Patch release per owner directives 2026-12-16: points the resume exit hint at the leader session, relocates AGENTS.md template rules to the docs and skills that own them, and refreshes dependencies, without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

### Changed

- The always-loaded `AGENTS.md` template is compacted by kind of rule (27,023 -> 19,476 bytes): team model resolution moved to `docs/shared/agent-tiers.md`, supervisor tmux handoff safety and team compositions/pipelines moved to `skills/team/SKILL.md`, and the deep-interview questioning plus `omx question` receipt details and cleanup procedure details now live only in their skills with the template pointing there; the plugin mirror, capabilities lock digest, and deep-interview contract test were updated accordingly (#4795).

### Fixed

- The exit resume hint now resolves an explicit or session resume id to its leader/root session using Codex rollout `session_meta` (`attached_thread`, `tui_side_chat`, `forked_from_id`, `parent_thread_id`, `session_id`) and OMX `subagent-tracking.json` leader mappings, and never guesses a leader: a side-chat or thread id with no resolvable leader mapping is labeled as such and keeps the resume command scoped to that thread, while normal sessions and the live-owner/detach path behave as before (#4797; fixes #4796).

### Dependencies

- Update the MCP SDK runtime dependency to 1.32.3 (#4792).
- Update TypeScript to 7.1.2 and Biome to 2.6.11 as development dependencies (#4791, #4793).

### Contributors

Thanks to @dependabot and @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.27.6...v0.27.7

## [0.27.6] - 2026-12-22

Patch release per owner directives 2026-12-16: strengthens guidance within the existing analyze skill without adding a new user-facing capability, configuration source, CLI surface, file/section, data source, or workflow capability.

### Changed

- The analyze skill now distinguishes causal from non-causal questions, traces causal chains with cited evidence for each material link while comparing material alternatives, calibrates findings as Established, Probable, or Unresolved, separates Evidence, Inference, and Unknown claims, limits output to relevant sections, and bounds read-only analysis with the smallest safe discriminating probe when uncertainty remains; the plugin mirror, capabilities lock digest, and skill contract test were updated accordingly (#4790).

### Contributors

Thanks to @iqdoctor.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.27.5...v0.27.6

## [0.27.5] - 2026-12-21

Patch release per owner directives 2026-12-16 and the established 0.27.x patch series precedent (v0.27.2 shipped HUD feature #4779 as a patch): refines the existing HUD native-agent presentation into an aligned table without adding a new configuration source, CLI surface, file/section, data source, or workflow capability.

### Changed

- HUD native agent rows now render as an aligned table with name, type, elapsed time, tracked agent path, optional scope, and `turns:<N>` columns; compact single-row output is preserved when no optional metadata is present, optional columns are omitted when no agent needs them, trailing optional columns are dropped and cells ellipsized to respect `maxWidth`, and missing middle cells use a placeholder so later columns stay aligned while sanitization and short-nickname de-duplication are preserved (#4788).

### Contributors

Thanks to @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.27.4...v0.27.5

## [0.27.4] - 2026-12-21

Patch release per owner directives 2026-12-16: fixes-only release with no new user-facing capability, configuration source, CLI surface, or file/section.

### Fixed

- Native subagent tracking now reopens a previously completed native child when later child-scoped hook activity carries its `agent_id`, so continued subagent threads (such as Ralplan lane reuse) reappear in the HUD for later turns without creating duplicate threads or counting each tool event as a turn; the original `native_started_at` lifecycle anchor is preserved (#4786).

### Contributors

Thanks to @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.27.3...v0.27.4

## [0.27.3] - 2026-12-21

Patch release per owner directives 2026-12-16: fixes-only release with no new user-facing capability, configuration source, CLI surface, or file/section.

### Fixed

- The tmux question pane no longer expands its minimum height to 60% of available terminal height on tall terminals; the minimum large-pane height is now capped at 18 lines (or the available maximum when smaller), so adaptive question sizing renders at the requested content height above the 18-line floor (#4780).

### Contributors

Thanks to @iqdoctor.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.27.2...v0.27.3

## [0.27.2] - 2026-12-20

Patch release per owner directives 2026-12-16: extends the existing HUD native subagent line with path and turn-count metadata without adding a new configuration source, CLI surface, file/section, or workflow capability.

### Changed

- HUD native subagent lines now include the subagent's tracked agent path (with the `/root/` prefix shortened) and a `turns:<N>` indicator once the subagent has run more than one turn; native hook `thread_spawn` metadata is persisted as `agent_path` in the subagent tracker and omitted from HUD output when unavailable (#4779).

### Contributors

Thanks to @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.27.1...v0.27.2

## [0.27.1] - 2026-12-20

Patch release per owner directives 2026-12-16: fixes-only release with no new user-facing capability, configuration source, CLI surface, or file/section.

### Fixed

- `omx session compare` now shares turn-boundary matching with `omx session turns`, so unrelated start and end IDs can no longer cancel each other out; unmatched, duplicate, ambiguous, and malformed turn boundaries are surfaced as assessment gaps while preserving the existing fallback for missing IDs and avoiding rescanning prior starts on each duplicate (#4773).
- `omx session friction` now counts mirrored transcript messages once by matching legacy message events to response items in either order, preserving repeated requests, accounting for multipart messages and ordered images, and bounding pending fingerprints for older transcripts (#4774).
- `omx session friction` now includes custom tool calls and outputs in existing tool rankings, ratio, and risk thresholds without exposing input or output bodies (#4775).
- `SubagentStart` events that carry the spawning root or parent thread in `thread_id` no longer conflict with the child `agent_id`, so direct native subagent children (including Planner) are tracked and retained in the HUD native agent roster for that parent thread while foreign thread aliases remain rejected (#4776).

### Contributors

Thanks to @shenyankm and @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.27.0...v0.27.1

## [0.27.0] - 2026-12-20

Minor release per owner directives 2026-12-16: includes user-facing capability #4767 (structured question answer receipts in leader and deep-interview guidance) alongside documentation-only #4766 (Arabic README translation).

### Added

- After a successful `omx question` structured result (`answers[]`), Codex native-hook execution guidance, deep-interview skill guidance, and AGENTS templates now require the main leader to give a short user-facing receipt before continuing or handing off: confirm the received option(s) or faithfully summarize free-text input, state the interpretation, name the project/workflow decision made (or explicitly say no decision was made for descriptive or insufficient answers), state what changes in plan/scope/next step, and surface unresolved ambiguity or conflict; missing, cancelled, aborted, errored, or malformed results must not be acknowledged as successful, and `answers[]` remains the source of truth (#4767).

### Documentation

- Added an Arabic README translation (`docs/readme/README.ar.md`) and linked it from the root README, language index, and translated READMEs (#4766).

### Contributors

Thanks to @Yeachan-Heo and @moamen-ui.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.26.2...v0.27.0

## [0.26.2] - 2026-12-20

Patch release per owner directives 2026-12-16: fixes-only release with no new user-facing capability, configuration source, CLI surface, or file/section.

### Fixed

- The Codex native PreToolUse hook now emits the `omx question` leader-pane return-target warning only for invocations that launch the question renderer; help-only (`--help`, `-h`, `help`), bare, and non-renderer `--answer-question-id` invocations no longer trigger the warning, while renderer invocations (`--ui` or question input payloads) still require `OMX_QUESTION_RETURN_PANE` (#4763).

### Contributors

Thanks to @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.26.1...v0.26.2

## [0.26.1] - 2026-12-19

Patch release per owner directives 2026-12-16: fixes-only release with no new user-facing capability, configuration source, CLI surface, or file/section.

### Fixed

- Codex native Stop hooks now suppress identical `in_progress` team worker Stop replay loops, including same-turn replays, while still re-blocking fresh turns and task-state changes; live-task progress is tracked per session with a turn-aware signature, stale progress is cleared when the live guard no longer applies, and repeated unchanged fresh turns escalate to the team leader after the third attempt (#4760).

### Contributors

Thanks to @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.26.0...v0.26.1

## [0.26.0] - 2026-12-19

Minor release per owner directives 2026-12-16: includes user-facing capability #4731 (Throng read-only advisor) alongside test-only CI teardown fix #4758.

### Added

- `omx ask` now supports `throng` as a read-only provider advisor alongside Claude and Gemini: `omx ask throng "<prompt>"` runs a local Throng binary in plan mode with the prompt on stdin so option-like task text cannot change Throng flags, and `omx ask throng --via-mise "<prompt>"` explicitly fetches and runs pinned Throng 0.5.20 via mise/Aqua with project mise config disabled; both paths preserve `--agent-prompt` role resolution, provider exit status, and local prompt/output artifacts (#4731).

### Fixed

- Dispatcher caller test fixture cleanup now removes the `fixture-active` marker, waits for tracked runner, intermediate, and descendant heartbeat PIDs to exit (SIGKILL fallback), and retries directory removal so descendant heartbeats cannot race recursive deletion on CI (#4758).

### Contributors

Thanks to @Yeachan-Heo and @Mattbusel.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.25.3...v0.26.0

## [0.25.3] - 2026-12-19

Patch release per owner directives 2026-12-16: fixes-only release with no new user-facing capability, configuration source, CLI surface, or file/section.

### Fixed

- Plugin-mode `AGENTS.md` defaults refresh now preserves a user-authored wrapper around standalone OMX-owned sections (a managed model table and a verified `OMX:USER-POLICY:PROJECTION`), refreshing the owned sections in place without introducing `OMX:AGENTS` markers (#4749).
- Plugin-mode setup now preserves the user wrapper around a detached `OMX:MODELS` managed table during defaults refresh, keeping surrounding repository guidance, inline policy blocks, and footer intact while re-applying external policy projections (#4751).
- `omx hud --tmux` now resolves the matching verified session owner id before registering resize hooks in both the new-split and existing-HUD reuse paths, so verified session aliases receive resize and layout hooks instead of being treated as a mismatched leader (#4750).
- `omx ralph` now limits PRD detection, cleanup opt-out, and Ralph flag filtering to arguments before the first standalone `--` end-of-options marker, so literal tasks such as `omx ralph -- --prd` and `omx ralph -- --no-deslop` are passed to Codex as task text while model, directory, and image option values remain intact (#4754).
- macOS test fixtures now forward PID-specific process identity queries in the watcher fixture, verify doctor guidance against the reported warning/failure summary, and count HUD session pointer reads across canonical path aliases and sync/async reads (#4755).

### Contributors

Thanks to @Yeachan-Heo and @shenyankm.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.25.2...v0.25.3

## [0.25.2] - 2026-12-19

Patch release per owner directives 2026-12-16: fixes to setup refresh and HUD tmux focus plus documentation-only research tooling, with no new user-facing capability, configuration source, CLI surface, or file/section.

### Fixed

- Legacy setup now refreshes generated Team guidance when Team mode is enabled after a Team-disabled install: model-table-only refresh is restricted to user-authored files that have neither a generated marker nor an `OMX:AGENTS` boundary, so generated and bounded `AGENTS.md` files go through the shared managed-content and ownership-plan path and repeat non-interactive setup reports up to date instead of falling through to the overwrite prompt (#4746).
- `omx hud --tmux` now creates its new HUD split detached with `-d` through the shared `buildTmuxSplitArgs` argv, so tmux keeps the user in the leader pane instead of switching focus to the watcher pane, matching the other HUD pane creation paths (#4747).

### Changed

- Added the offline, read-only progressive `AGENTS.md` loading measurement script (`scripts/progressive-guidance/measure.mjs`), its static baseline results (`scripts/progressive-guidance/RESULTS.md`), and an execution test; no runtime path, default delivery channel, dependency, or ownership behavior changed (#4745).

### Contributors

Thanks to @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.25.1...v0.25.2

## [0.25.1] - 2026-12-19

Patch release per owner directives 2026-12-16: fixes-only release with no new user-facing capability, configuration source, CLI surface, or file/section.

### Fixed

- `omx doctor` no longer reports `Local edits detected inside an OMX-managed AGENTS.md file` for a wrapper-only `AGENTS.md` whose `OMX:USER-POLICY:PROJECTION` region exactly matches its `$CODEX_HOME/omx/user-policy.md` source and has no ownership baseline; the legacy pristine check is skipped when no generated marker, managed region, or model table is present, so verified projection-only wrappers fall through to the normal missing-contract diagnostic while unverified projections still report the unverified-projection conflict (#4740).
- Plugin-mode `AGENTS.md` defaults refresh now updates only the explicit `OMX:AGENTS` managed block when the existing file has a managed layout, preserving surrounding user text such as wrappers and footers, while honoring conflict/force backup behavior and keeping whole-file replacement for unmarked plugin defaults (#4742).
- `omx hud --tmux` now registers its bounded resize hook on the newly split HUD pane at the resolved launch height, matching the reused-pane and inside-tmux paths, so later client resizes are corrected back to the active HUD height (#4741).

### Contributors

Thanks to @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.25.0...v0.25.1

## [0.25.0] - 2026-12-19

Minor release per owner directives 2026-12-16: includes user-facing capability #4733 (opt-in isolated state roots for standard launches) alongside fixes #4728, #4729, #4730, #4738 and documentation update #4737.

### Added

- Standard `omx` and `omx launch` sessions can opt in to isolated state roots by setting `[omx.stateIsolation] parent = "~/.omx/instances"` in project `.omx/config.toml`, `omx.toml`, or user `~/.omx/config.toml`; each new interactive conversation allocates a unique child root and prints the selected root with state path and cleanup guidance, while explicit `OMX_ROOT`/`OMX_STATE_ROOT`, resume, nested/session-scoped, worktree, and Madmax launches keep their existing routing (#4733).

### Fixed

- `omx uninstall` now removes a verified external `OMX:USER-POLICY:PROJECTION` section from an `AGENTS.md` without an ownership baseline, including wrapper-only and projection-only files, while unverified projections still skip (#4728).
- Detached `--tmux` launches re-resolve HUD height after the detached leader pane is captured and apply it to the bootstrap split and finalize resize hooks, probing window geometry when the pane snapshot lacks it, so active team/native-agent rosters get the bounded taller split instead of the 3-line fallback (#4730).
- `omx guidance inspect` now reports a persisted ownership baseline written for another scope as `scope-mismatch` with `ownership-record-scope-mismatch` recovery guidance instead of a generic invalid record, matching the shared change planner (#4729).
- Team and Ralph automatic agent discovery now exposes only the 18 catalog-installable roles while preserving explicitly requested legacy roles and custom prompts; Team output and saved state share one staffing plan and resume honors saved worker roles (#4738).
- The public agent reference now matches `AGENT_DEFINITIONS` default reasoning efforts for all installable agents, labels the columns "Default reasoning effort", and shows `N/A` for `team-orchestrator` (#4737).

### Contributors

Thanks to @Yeachan-Heo and @shenyankm.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.24.20...v0.25.0

## [0.24.20] - 2026-12-18

### Fixed

- Detached tmux launches now reuse the launch-time HUD height resolver for the initial HUD split and finalize resize hooks, so active ultragoal/team/native-agent state gets the bounded taller split instead of the hardcoded 2-line default (#4725).
- Legacy `AGENTS.md` inspection and `omx uninstall` now recognize a pristine standalone `OMX:MODELS` managed table without an ownership record as known-pristine guidance, so uninstall removes the managed table while preserving user guidance and malformed or locally edited tables remain conservatively skipped or reported (#4724).

### Contributors

Thanks to @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.24.19...v0.24.20

## [0.24.19] - 2026-12-18

### Fixed

- `omx guidance inspect --profile worker --team <name> --worker` now applies the same read-only ownership-record, unverified-projection, and legacy-edit checks to `worker-input` sources that main and native-child inspection already reported, so Team worker `AGENTS.md` inputs expose ownership mismatches and missing records without writing files or echoing local edit text (#4719).
- `omx guidance inspect` now warns on a baseline-less managed `OMX:AGENTS` block that does not match a known pristine rendering by sharing the refresh/doctor managed-section check, while projection-only files remain handled by the existing policy-projection warning (#4720).
- Launch-time HUD height now derives from the active ultragoal/team/native-agent layout, matching `omx hud --tmux`, and the same bounded height is applied when resizing or re-registering a reused HUD pane, so an active ultragoal launch gets a 3-line split instead of the hardcoded 2-line split (#4721).
- Team now routes ordinary review and lint tasks to `code-reviewer`, matching the catalog and security review path, uses `code-reviewer` in verification guidance and as the follow-up fallback after `test-engineer` and `verifier`, and leaves explicit role selection and legacy prompt files unchanged (#4723).

### Contributors

Thanks to @Yeachan-Heo and @shenyankm.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.24.18...v0.24.19

## [0.24.18] - 2026-12-18

### Fixed

- Recordless legacy `AGENTS.md` model-table edits are now detected by `omx guidance inspect`, `omx doctor`, and `omx uninstall`, so edited legacy model tables are flagged and skipped during uninstall instead of being treated as pristine baseline-less files (#4716).
- Setup now reports an `unverified-projection` conflict instead of silently overwriting a locally edited external policy projection in a recordless `AGENTS.md`, preserving the file, keeping the `.bak` backup, and printing the recovery command across plugin-merge, plugin-default, and legacy paths (#4715).
- Prompt-submit HUD reconciliation now reaps explicitly owned HUD panes with malformed leader metadata while preserving another session's HUD panes, preventing duplicate HUD strips beside stale panes (#4717).

### Contributors

Thanks to @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.24.17...v0.24.18

## [0.24.17] - 2026-12-18

### Fixed

- HUD watch ownership now resolves verified session aliases before comparing leader pane ownership, keeping reused same-leader HUD panes alive and using the canonical owner id for leader-owner probes, hook health, mutation authority, and repair children (#4711).
- Setup refresh now recognizes pristine legacy `AGENTS.md` files without an ownership baseline and refreshes them on upstream guidance changes instead of reporting a false local-edit conflict, while edited model tables and unverified external policy projections still conflict (#4712).
- Model-table-only legacy `AGENTS.md` files without an ownership baseline now preserve local edits during setup refresh and report the `legacy-guidance-unverified` warning in `omx guidance inspect`, while older hand-migrated table shapes remain refreshable (#4713).

### Contributors

Thanks to @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.24.16...v0.24.17

## [0.24.16] - 2026-12-18

### Fixed

- `omx guidance inspect` now reports a `legacy-guidance-unverified` warning for baseline-less legacy generated `AGENTS.md` files whose content no longer matches a known pristine rendering, mirroring doctor, setup, and uninstall while keeping pristine files warning-free, remaining read-only, and never echoing local edit bytes (#4707).
- Setup refresh now preserves the `GuidanceChangePlan` across plugin-merge, plugin-default, and legacy `AGENTS.md` conflict paths and reports the actual conflict reason for `invalid-record`, `scope-mismatch`, and `unverified-projection` cases instead of the generic local-edits warning when incoming content also changed (#4708).
- Notify hook structured logs now resolve through `omxLogsDir(cwd)` instead of `<cwd>/.omx/logs`, keeping logs under the selected `OMX_ROOT`/`OMX_STATE_ROOT` for isolated sessions without materializing an unselected project log directory, including the fatal-error fallback logger (#4709).

### Contributors

Thanks to @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.24.15...v0.24.16

## [0.24.15] - 2026-12-18

### Fixed

- `omx guidance inspect` now reports a `policy-projection-unverified` warning for baseline-less external policy projections that do not match their current source, mirroring doctor, setup, and uninstall while remaining read-only and not echoing policy bytes (#4704).
- HUD reconcile now reaps Windows (PowerShell) owned HUD panes whose `OMX_TMUX_HUD_LEADER_PANE` assignment is empty by normalizing empty ownership values to missing, matching POSIX parsing and preventing duplicate HUD panes (#4703).
- `omx doctor` now warns on recordless legacy `AGENTS.md` files with local edits and no ownership baseline, sharing the pristine legacy classification with setup and uninstall and printing the `omx setup --scope <scope> --force` recovery path (#4705).

### Contributors

Thanks to @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.24.14...v0.24.15

## [0.24.14] - 2026-12-18

### Fixed

- Notify-hook's non-OMX project guard now also recognizes the selected state root (`OMX_ROOT` / `OMX_STATE_ROOT`) when the cwd has no local `.omx` markers, so root-isolated sessions update `hud-state.json` and `metrics.json` under the selected root while unmanaged projects remain skipped (#4699).
- AGENTS.md refresh now preserves `USER:OMX:POLICY` block placement relative to its nearest unchanged generated line anchor when regenerated content changes, keeping exact block bytes and order instead of appending them at the end (#4700).
- Uninstall now skips recordless legacy `AGENTS.md` content with `unverified-legacy` unless it matches a known pristine rendering after removing user policy blocks, projections, and variable model cells, preserving locally edited files without an ownership baseline (#4701).

### Contributors

Thanks to @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.24.13...v0.24.14

## [0.24.13] - 2026-12-18

### Fixed

- Setup refresh now preserves the bytes and placement of inline `USER:OMX:POLICY` blocks in an otherwise unchanged managed `AGENTS.md` instead of relocating them to the end of the file (#4695).
- Model table refresh now ignores fenced, indented, and inline `OMX:MODELS` / `OMX:AGENTS` marker examples in user-authored `AGENTS.md` content, updating only live managed markers and choosing model-table-only refresh from the live managed block (#4696).
- HUD metrics reading and notify-hook metrics writing now resolve `metrics.json` through the selected OMX root (`OMX_ROOT` / `OMX_STATE_ROOT`), matching session metric resets for root-isolated sessions (#4697).

### Contributors

Thanks to @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.24.12...v0.24.13

## [0.24.12] - 2026-12-18

### Fixed

- Uninstall now preserves CRLF line endings for retained inline `USER:OMX:POLICY` blocks in standalone `AGENTS.md` files, using the target file's detected line ending for separators and the trailing newline (#4691).
- HUD reconcile now reaps sessionless, explicitly owned HUD panes whose recorded leader pane is no longer live, preventing dead-leader HUD strips from stacking alongside a fresh HUD (#4693).
- `omx doctor` now warns on unverified external policy projections when the AGENTS.md ownership baseline is missing or the external source is invalid, matching setup and uninstall guard behavior (#4692).

### Contributors

Thanks to @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.24.11...v0.24.12

## [0.24.11] - 2026-12-17

### Fixed

- Uninstall now verifies an `OMX:USER-POLICY:PROJECTION` block against its external source when the AGENTS.md ownership baseline is missing, skipping removal when the source is unreadable or the projection differs, while still removing pristine verified projections (#4687).
- External policy projection now normalizes the source line endings to the target AGENTS.md file's detected line ending before rendering the projection block, preventing mixed line endings while preserving the external source byte-for-byte (#4688).
- HUD reconcile now reaps sessionless, leaderless owned HUD panes before HUD selection, matching launch-time cleanup and preventing duplicate HUD panes from accumulating (#4689).

### Contributors

Thanks to @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.24.10...v0.24.11

## [0.24.10] - 2026-12-17

### Fixed

- Managed AGENTS section digests now strip only the structural line ending at each marker boundary, so whitespace and formatting edits made by users inside a managed section remain part of the digest and are detected instead of being trimmed away (#4684).
- Guidance baseline normalization now rebases legacy model table regions onto the sliced managed section body before normalizing, preventing legacy model cell normalization from shifting or mismatching the managed body digest (#4685).
- HUD launch now expands verified session aliases from the canonical session binding, reusing a healthy same-leader HUD tagged with a verified native Codex alias instead of reaping and recreating it (#4683).

### Contributors

Thanks to @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.24.9...v0.24.10

## [0.24.9] - 2026-12-17

### Fixed

- Setup rechecks AGENTS.md file identity (device, inode, size, mode, mtime, ctime, and link count) before backup or replacement, and treats a missing planned AGENTS.md as a snapshot so a file created after planning is preserved instead of overwritten (#4679).
- Repeated Team-enabled legacy setup refresh preserves inline `USER:OMX:POLICY` blocks: a managed AGENTS.md that is already current apart from preserved policy is treated as unchanged, forced rewrites still preserve inline policy blocks, and the recorded baseline hash matches the written content (#4680).
- HUD reconciliation expands verified session aliases from the canonical session binding when an owned HUD session tag is not in the supplied set, preserving same-leader HUD panes tagged with a verified native Codex alias during watcher self-repair instead of reaping and recreating them (#4681).

### Contributors

Thanks to @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.24.8...v0.24.9

## [0.24.8] - 2026-12-17

### Fixed

- Setup refresh preserves an edited or moved external policy projection when no ownership baseline exists instead of stripping it from the comparison and overwriting the local edits (#4675).
- Merging AGENTS guidance removes detached OMX-owned model tables before wrapping generated guidance, preventing a second `OMX:MODELS` block from being created (#4677).
- HUD owner liveness checks stay active when the watch loop observes live leader and HUD panes: the observed snapshot only skips the whole-server tmux probe, so orphaned HUD watchers with a stale session owner are still reaped (#4676).

### Contributors

Thanks to @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.24.7...v0.24.8

## [0.24.7] - 2026-12-17

### Fixed

- Uninstall removes the stale AGENTS guidance ownership baseline after an interrupted rewrite, preventing stale baseline state from surviving the uninstall (#4670).
- Guidance refresh preserves edited legacy AGENTS model tables when no ownership baseline exists instead of overwriting the local edits (#4671).
- HUD owner liveness checks match verified session aliases from session binding fields, keeping owned HUD watchers tied correctly to their session (#4672).

### Contributors

Thanks to @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.24.6...v0.24.7

## [0.24.6] - 2026-12-17

### Fixed

- Uninstall preserves CRLF line endings in surviving user AGENTS.md content when removing OMX-managed sections (#4665).
- Setup dry-run with `--force` predicts the forced AGENTS.md conflict refresh and reports the backup path and warning it would write instead of stopping at the local-edit conflict (#4667).
- Owned HUD watchers without a session id now close when their leader pane exits instead of remaining alive indefinitely (#4669).
- Oversized `PostToolUse` hook payloads above the 1 MiB retained stdin cap return an empty hook response in both the native CLI and routed plugin wrapper instead of requesting a stop, while `PreToolUse` denial and unknown-event handling stay unchanged (#4668).

### Contributors

Thanks to @Yeachan-Heo, @wangxingzhen.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.24.5...v0.24.6

## [0.24.5] - 2026-12-17

### Fixed

- Uninstall preserves the AGENTS.md ownership baseline (`agents-guidance.json`) when purging an existing `.omx/` cache directory, keeping the baseline intact across uninstall (#4660).
- Merging AGENTS guidance preserves CRLF user text in existing AGENTS.md content instead of normalizing it to LF (#4662).
- HUD pane owner parsing strips the exact generated bash/zsh rc-source wrapper emitted when `OMX_TMUX_SOURCE_SHELL_RC=1`, including nested shell `-c` arguments, so owned HUD panes remain matched by reconcile and reaping (#4663).

### Contributors

Thanks to @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.24.4...v0.24.5

## [0.24.4] - 2026-12-17

### Fixed

- Tmux literal sends now escape a trailing `;` in direct argv payloads and pass option-safe `--` arguments across hooks, notifications, and team sends, so payloads ending in `;` or starting with `-` arrive intact (#4601).
- The notify fallback watcher reads its state from the selected team/state root instead of the runtime `.omx/state` directory, keeping watcher state aligned with the selected root (#4654).
- Setup detects local edits inside an OMX-managed legacy AGENTS.md block before refreshing without an ownership baseline and routes merged refresh output through the change plan, preventing silent overwrites (#4655).
- Setup rejects an external user policy source that contains live OMX ownership delimiter markers, leaving AGENTS.md unchanged and reporting only the source path while still allowing marker examples inside fenced or inline code (#4656).
- Setup reports the source path and fails clearly when an external user policy source cannot be verified or read, instead of silently dropping the projected policy (#4657).
- Legacy AGENTS.md baseline comparison ignores the placement of user OMX policy blocks, preventing spurious conflicts when the projection block moves (#4658).
- HUD reconciliation reaps session-less owned HUD panes on the current leader before recreating a HUD, preventing duplicate HUD panes when the previous owner has no session id (#4659).

### Contributors

Thanks to @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.24.3...v0.24.4

## [0.24.3] - 2026-12-17

### Fixed

- Inside-tmux HUD launches reap stale-session HUD panes on the current leader pane before choosing a keeper, matching the explicit `omx hud --tmux` launch path so a HUD left by a previous session no longer survives beside a new split (#4650).
- Setup refresh strips a stale `OMX:USER-POLICY:PROJECTION` block from the refresh base before applying merges or model-table updates when `$CODEX_HOME/omx/user-policy.md` is removed, so the external source stays the single policy source (#4651).
- Setup treats local edits in an OMX-managed legacy AGENTS.md file without an ownership baseline as a conflict (`unverified-legacy`) instead of overwriting them, preserving the edited file and producing a conflict backup (#4652).

### Contributors

Thanks to @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.24.2...v0.24.3

## [0.24.2] - 2026-12-16

### Fixed

- `omx doctor` routes AGENTS.md checks through the shared `classifyAgentsFile` / `planGuidanceChange` contract, warns on malformed external user policy projections and ambiguous guidance boundaries without echoing user text, and warns when managed content differs from its recorded ownership baseline (#4647).
- HUD reapers reap owner-tagged HUD panes whose leader pane identity is missing or empty, preventing stale HUD panes from accumulating while leaving legacy untagged and unowned watcher panes untouched (#4648).

### Contributors

Thanks to @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.24.1...v0.24.2

## [0.24.1] - 2026-12-16

### Fixed

- Uninstall removes the projected external user policy block (`OMX:USER-POLICY:PROJECTION`) together with managed and model sections while skipping overlapping regions and preserving user content (#4638).
- HUD launch reconciles stale-session HUD panes before reusing an existing HUD pane for tmux launches (#4639).
- `omx guidance inspect` warns when setup preferences cannot be parsed instead of silently reporting unknown values (#4640).
- HUD orphan reaping no longer treats HUD panes as live leaders, so orphan HUD panes whose recorded leader is another HUD pane are reaped (#4642).
- `omx guidance inspect` withholds managed and projected copy counts when the policy projection is ambiguous (#4644).
- Uninstall re-checks the AGENTS.md snapshot before rewriting or removing the file, preserving concurrent edits (#4643).

### Contributors

Thanks to @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.24.0...v0.24.1

## [0.24.0] - 2026-12-16

Minor release per owner directive 2026-12-16: includes user-facing capability #4634 (external user policy source projected into AGENTS.md) alongside fixes #4636 and #4633.

### Fixed

- Setup projects an optional operator-owned external policy source at `$CODEX_HOME/omx/user-policy.md` into one delimited `OMX:USER-POLICY:PROJECTION` block in user-scope `$CODEX_HOME/AGENTS.md`; edits to the projected copy are reported as baseline conflicts, malformed projection delimiters skip writes, and uninstall preserves the external source (#4634).
- HUD cleanup reaps owner-tagged and same-session dead HUD panes before leader-liveness and dedupe checks, so panes retained after exit behind dead leaders no longer block a live HUD (#4636).
- AGENTS.md classification and shared Markdown visibility helpers mask inline code spans, so marker examples in inline code no longer trigger malformed or duplicate-delimiter classifications (#4633).

### Contributors

Thanks to @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.23.2...v0.24.0

## [0.23.2] - 2026-12-16

### Fixed

- Guidance classification respects `allowMultipleManagedRegions` for worker guidance, so multiple complete OMX:AGENTS regions no longer report a spurious duplicate-delimiter error and inspect reports `omx-managed-block` (#4626).
- Setup preserves the existing AGENTS.md guidance baseline when content is unchanged, reporting invalid-record or scope-mismatch conflicts instead of silently rewriting the baseline, and backs up local edits before a forced refresh (#4627).
- HUD orphan reaping treats panes retained by `remain-on-exit` as dead, so orphaned HUD panes behind dead leaders are reaped (#4629).
- Managed-region and legacy digests mask policy markers inside fenced and indented Markdown code examples using the same mask as classification, so edits inside documented examples no longer bypass refresh conflict detection (#4630).
- Uninstall removes all verified managed and model-table AGENTS.md sections while preserving surrounding user content and unowned policy blocks (#4631).
- Team HUD spawns forward all configured root overrides (`OMX_ROOT`, `OMX_STATE_ROOT`, `OMX_TEAM_STATE_ROOT`) instead of only `OMX_ROOT` (#4632).

### Changed

- README adds Star History rank and trending badges (#4628).

### Contributors

Thanks to @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.23.1...v0.23.2

## [0.23.1] - 2026-12-16

### Fixed

- Plugin-mode setup prompts for AGENTS.md defaults only when the rendered content differs from the existing file, avoiding unnecessary overwrite prompts and preserving guidance records when unchanged (#4621).
- `omx guidance inspect` reports unreadable AGENTS.md ownership records as inspection errors with remediation guidance instead of silently treating them as missing or invalid (#4622).
- AGENTS.md and guidance-record writes now go through an atomic temp-file rename, and a failed write preserves the previously recorded ownership baseline (#4623).
- HUD layout reconcile hooks forward the observed leader owner as `OMX_SESSION_ID` instead of dropping it when the launch environment omits the variable (#4624).

### Contributors

Thanks to @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.23.0...v0.23.1

## [0.23.0] - 2026-12-16

### Added

- Shared AGENTS.md ownership classifier and versioned per-section guidance records (`schemaVersion`, `generatorVersion`, `scope`, `managedSections`) replace the legacy v1 single-digest baseline; setup refresh, uninstall verification/removal, and read-only `omx guidance inspect` all use the shared classifier and change plan, and inspect reports source `ownership`/`ownershipRecord` status and diagnostics without writing (#4611).

### Fixed

- AGENTS.md boundary classification, user policy extraction, digest boundary lookup, and managed-block upsert ignore marker examples inside fenced Markdown code blocks, so documented `<!-- OMX:AGENTS:START -->` examples no longer trigger malformed/duplicate delimiter reports or cause setup/uninstall to target fenced examples (#4615).
- The shared AGENTS.md classifier also masks marker examples in Markdown indented code blocks (4+ spaces or a tab), so documented examples are no longer classified as live OMX boundaries by inspect, setup, or managed-block upsert (#4619).
- HUD prompt-submit reconciliation resolves `hud-reconcile.lock` under the selected state root (`OMX_ROOT` / `OMX_STATE_ROOT` / `OMX_TEAM_STATE_ROOT`) instead of always `<cwd>/.omx/state`, preventing contention between isolated state roots and avoiding materializing an unselected state directory (#4614).
- HUD launch and reconcile forward every configured root override (`OMX_ROOT`, `OMX_STATE_ROOT`, `OMX_TEAM_STATE_ROOT`) verbatim instead of selecting only one, so downstream consumers such as the notify-fallback watcher keep their configured runtime root (#4620).
- Legacy single-digest `{version: 1, sha256}` AGENTS.md guidance records from `<= 0.22.73` remain accepted at read/parse time (scoped to the owning path scope), so untouched generated files do not conflict on setup refresh, get skipped by uninstall, or report `ownership-record-invalid`; the next setup refresh rewrites them into the versioned per-section schema (#4618).

### Contributors

Thanks to @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.73...v0.23.0

## [0.22.73] - 2026-12-16

### Changed

- HUD authority state uses the selected state root for its fingerprint, cooldown/lock, and watcher idle checks, preventing isolated state roots sharing a checkout from contending and avoiding materializing authority files under the unselected cwd root (#4612).
- AGENTS.md ownership checks recognize versioned generated files from stable machine markers and matching versioned guidance baselines while retaining the legacy English heading contract for older files; doctor and setup pass the versioned baseline record when available (#4613).

### Contributors

Thanks to @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.72...v0.22.73

## [0.22.72] - 2026-12-16

### Changed

- Uninstall clears the stored AGENTS.md guidance baseline whenever it removes or rewrites managed AGENTS.md content, so a later setup does not treat preserved user guidance as a local managed edit (#4606).
- Uninstall skips rewriting edited OMX-managed AGENTS.md content when its digest no longer matches the recorded baseline (#4608).
- AGENTS.md discovery wording and inline Team clauses render from template inputs and plugin-scope option fragments (#4607).

### Fixed

- Question composer avoids injecting answers into the shared composer, preventing shared composer answer collisions (#4605).
- HUD reads canonical team phase from the selected state root instead of the default cwd/env root, so descendant shadow phase files cannot override roster/status state (#4609).

### Contributors

Thanks to @iqdoctor and @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.71...v0.22.72

## [0.22.71] - 2026-12-16

### Changed

- Setup records the AGENTS.md guidance baseline even when refresh finds the file unchanged, so later edits are tracked against the current content (#4599).
- Setup re-checks the planned AGENTS.md snapshot before moving, backing up, or writing managed and default guidance, preserving edits made during refresh, overwrite prompts, or backups (#4600).
- The AGENTS.md template renderer supports inline `OMX:OPTION:<id>:ELSE` alternate bodies so Team clauses render from template fragments (#4602).
- HUD resolves runtime state scope from one canonical session binding snapshot shared with session metadata and layout projection (#4603).

### Contributors

Thanks to @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.70...v0.22.71

## [0.22.70] - 2026-12-15

### Changed

- Setup and agents-init preserve locally edited managed AGENTS.md regions and inline user policy blocks across refreshes, validate AGENTS.md references before rendering, and derive root guidance from persisted setup capabilities (#4582, #4587, #4592, #4597).
- Forced guidance refresh backs up edited managed regions first, and managed-region conflicts now have a backup recovery path documented in troubleshooting (#4589, #4590).
- Guidance refresh preserves AGENTS.md when user policy boundaries are malformed, resolves the session overlay under the configured state root, and refreshes the explicit model block when Team mode is disabled (#4584, #4586, #4588).
- Guidance rejects Team workflow references when Team is disabled and resolves team worker artifacts under the configured state root (#4596, #4598).
- Doctor shares malformed managed AGENTS.md boundary diagnostics with setup and uninstall, and plugin-mode AGENTS.md defaults skip byte-for-byte instead of overwriting malformed managed boundaries (#4594).
- HUD reuses the leader-owner probe while pane layout is stable and reuses pane snapshots for session attachment and owner liveness (#4585, #4591, #4593).

### Fixed

- Owned HUD watchers now require a canonical leader pane id and never run without one; detached launches capture the leader pane id before creating the HUD pane (#4323; fixes #4320).

### Documentation

- Documented AGENTS.md managed-region conflict backup recovery and updated README guidance for user policy boundaries (#4589).
- Added a reproduction and tmux caller map for hook SDK composer submission failures (#4479).

### Contributors

Thanks to @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.69...v0.22.70

## [0.22.69] - 2026-12-15

### Added

- Read-only `omx guidance inspect` for AGENTS.md guidance sources, managed duplicates, channel totals, and marker/policy/model-boundary diagnostics (#4529, #4530, #4536, #4541, #4547, #4548, #4553, #4556, #4559, #4560, #4568, #4569, #4571, #4573, #4580, #4581).

### Changed

- AGENTS.md guidance lifecycle preserves user and manual content across setup, uninstall, doctor, and agents-init, validates shared fragments and targets, and reports duplicate, misplaced, malformed, fenced, or quoted markers without changing ownership precedence (#4526, #4527, #4528, #4531, #4534, #4535, #4540, #4544, #4546, #4549, #4554, #4555, #4561, #4562, #4572, #4577).
- Code-review follow-through is bounded to four active-session PR review slots and reviewer lanes are reused for authorized repairs (#4503, #4550); ralplan revisions reuse the Planner lane (#4494).
- HUD frame rendering and session/mode/Git discovery share cached observations, skip noncanonical detail reads, and back off failed resize repairs (#4477, #4478, #4480-#4483, #4490, #4492-#4493, #4495-#4499, #4502, #4504-#4505, #4508-#4513, #4515-#4516, #4518, #4532, #4539, #4542, #4545, #4552); HUD authority ticks fingerprint the resolved Team state root (#4579).
- Supervision targets one exact active OMX session and clarifies sampling, publishing, and polling flags (#4488, #4489); Darwin helper startup is separated from request deadlines (#4474).
- Updated serde_json to 1.0.157, serde to 1.0.230, and @types/node to 26.6.12 (#4557, #4558, #4563).

### Fixed

- Session resume recognizes symlinked session directories (#4470); scoped Chinese and Japanese goal routing follows the CJK counting fix (#4471); CLI cleans retained dead detached leaders when tmux clears `pane_pid` (#4566).
- Doctor explains when setup preserves agent files without model fields (#4500); uninstall retains explicit user policy (#4526, #4577); Team opt-out refresh preserves local AGENTS guidance and native delegation wording stays independent of Team wording (#4531, #4534).
- Shared worker guidance preserves user rules referencing shadowed skills, Markdown example indentation, inline overlay examples, and fenced examples, reports duplicate managed guidance, and preserves policy quoting its closing marker (#4527, #4535, #4546, #4549, #4554, #4562, #4576); model-table refresh preserves CRLF line endings (#4581).
- Template leader and worker escalation rules are stated once (#4476); HUD watcher polling state is documented separately from authority files (#4485).

### Documentation / CI

- Replaced `pull_request_target` metadata workflows with isolated permissionless PR checks and size labeling (#4570).
- Expanded real-tmux composer, question, notification, and hook tests; isolated CLI and HUD fixtures; exercised Darwin mode-lease stress; synchronized HUD watchdog reconciliation (#4472, #4473, #4475, #4484, #4491, #4501, #4507, #4514, #4517, #4533, #4538, #4543, #4564, #4575).

### Contributors

Thanks to @dependabot, @ev78394, @iqdoctor, @wangxingzhen, and @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.68...v0.22.69

## [0.22.68] - Original target date: 2026-12-13

### Fixed

- `omx mission` skips leading HTML comment blocks, including multiline and adjacent blocks (#4463, #4465; fixes #4462).
- Run-state no longer leaks a stale `lifecycle_outcome` into an active run (#4466).
- URL reader preserves the logical `final_url` and resolves each redirect hop once (#4467).

### Documentation

- The code-review skill binds PR reviews to the reviewed head SHA and tracks follow-up during the active session (#4402).

### Contributors

Thanks to @nurlanmnn, @Yeachan-Heo, @xqnode, @xiaobai-Lethe, and @iqdoctor.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.67...v0.22.68

## [0.22.67] - 2026-12-12

### Changed

- GPT-6.3 Astra is the built-in frontier model for Planner, Architect, and Critic. GPT-6.2 Astra remains available as an explicit model choice. See [frontier model compatibility](./docs/reference/omx-config-schema-routing.md#frontier-model-compatibility) for older Codex clients.

### Added

- Per-turn session execution profiling, including tool-call counts and tool time (#4289).

### Fixed

- Session search honors `--context 0` without substituting the default context length (#4457).
- Session search and friction match the current directory exactly instead of including sibling path prefixes; explicit project fragments retain substring matching (#4460).
- The concurrent MDM test fixture uses four exclusive capture slots without changing the exact-four invariant (#4458).

### Contributors

Thanks to @hiSandog, @Oscar-Williams, @ev78394, and @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.66...v0.22.67

## [0.22.66] - 2026-12-12

### Fixed

- Task sizing and team decomposition now count Han, Hiragana, and Katakana characters individually, preserving embedded Latin words ([#4456](https://github.com/Yeachan-Heo/oh-my-codex/pull/4456)). Korean and other non-CJK tokens retain whitespace-based counting. Triage routing is unchanged.

### Contributors

Thanks to @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.65...v0.22.66

## [0.22.65] - 2026-12-12

Patch release includes Desktop OMX hook dispatch, native child reopen preservation, and HTML entity decoding fixes.

### Fixed

- **FIX(HOOKS): DISPATCH DESKTOP OMX HOOKS AND PRESERVE NATIVE CHILD REOPEN (#4445):** Native OMX plugin dispatches hooks from Desktop standalone Codex chats with workspace pointer validation; saved child subagent records are restored and resumed correctly across Codex mode transitions. Contributor: @ev78394.
- **FIX(URL-READER): DECODE HTML ENTITIES ONLY ONCE (#4452):** HTML entity decoding no longer applies multiple passes, fixing duplicated entity sequences like `&amp;lt;` shown as `<` instead of `&lt;`. First contribution: @cleoanka.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.64...v0.22.65

## [0.22.64] - 2026-12-12

Patch release includes question-prompt return targeting, a single plugin-mode AGENTS.md confirmation, an npm publish CI gate, and smoke-test docs.

### Fixed

- **FIX(QUESTION): PREFER HUD LEADER RETURN PANE (#4447):** Question prompts return to and size against the HUD leader pane when no explicit return pane is set; explicit `OMX_QUESTION_RETURN_PANE` overrides still win. Contributor: @iqdoctor.
- **FIX(CLI): DEDUPLICATE PLUGIN AGENTS.MD CONFIRMATION (#4448):** Plugin-mode `omx setup`/`omx update` asks once before replacing changed AGENTS.md defaults instead of asking twice; fixes #4446. Contributor: @iqdoctor.

### Changed

- **CI(NPM): VERIFY EXACT RELEASE CANDIDATE BEFORE TRUSTED PUBLISH (#4436):** npm trusted publishing now requires passing CI evidence for the exact release tag and commit, and is skipped if that verification fails. Contributor: @wufei-png.
- **DOCS: CLARIFY STATE ISOLATION FOR OMX EXEC SMOKE TESTS (#4440):** Troubleshooting documents an isolated `omx exec` smoke test with a fresh `OMX_ROOT`, avoiding `session_pointer_owner_conflict` when another session owns the state root. Contributor: @ev78394.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.63...v0.22.64

## [0.22.63] - 2026-12-10

Patch release includes runtime performance improvements, CLI cleanup, and test portability fixes.

### Changed

- **PERF(RUNTIME): AVOID REDUNDANT PERSISTENCE FOR DISPATCH RECORD READS (#4430):** `omx team monitor` avoids redundant persistence store accesses when reading dispatch records for the same session. Contributor: @wufei-png.
- **REFACTOR(CLI): REMOVE UNUSED PROJECT RUNTIME AUTH WRITEBACK (#4432):** Project launch cleanup no longer creates the project `.codex` directory or scans the runtime home for an empty auth allowlist; credentials still never reach the project. Contributor: @wufei-png.

### Fixed

- **TEST(CLI): MAKE THE STOP HOOK EXIT FIXTURE PORTABLE (#4433):** Stop hook exit fixtures now work correctly on systems with non-standard shell configurations. Contributor: @wufei-png.
- **TEST(TEAM): AWAIT CONCURRENT MAILBOX SENDS BEFORE CLEANUP (#4434):** Team tests now await all concurrent mailbox sends before cleanup to prevent test flakiness. Contributor: @wufei-png.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.62...v0.22.63

## [0.22.62] - 2026-12-10

Patch release includes multiline value handling in top-level TOML string helpers.

### Fixed

- **FIX(UTILS): HANDLE MULTILINE VALUES IN TOP-LEVEL TOML STRING HELPERS (#4428):** Replacing an existing triple-quoted top-level value (for example developer_instructions or model) in config.toml no longer leaves orphaned body lines that corrupt the file; reading such values matches TOML.parse, including U+2028/U+2029 characters. First contribution: @xiaobai-Lethe.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.61...v0.22.62

## [0.22.61] - 2026-12-10

Patch release includes terminal reconciliation in monitor timings, packed install verification before GitHub release publication, and Node bridge regressions on Rust runtime changes.

### Fixed

- **FIX(TEAM): INCLUDE TERMINAL RECONCILIATION IN MONITOR TIMINGS (#4423):** `omx team monitor` total_ms and list_tasks_ms now include the final task/membership barrier, terminal event reconciliation and receipt read. Contributor: @wufei-png.

### Changed

- **CI(RELEASE): VERIFY PACKED INSTALL BEFORE PUBLISHING GITHUB RELEASES (#4426):** The release workflow now runs the packed global install smoke against the verified asset bundle before the GitHub Release becomes public; publish is the only job with contents: write. Contributor: @wufei-png.
- **CI: RUN NODE BRIDGE REGRESSIONS ON RUST RUNTIME CHANGES (#4424):** CI now includes Node bridge regression tests when runtime components change. Contributor: @wufei-png.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.60...v0.22.61

## [0.22.60] - 2026-12-10

Patch release includes preserve newer delivery receipts across monitor polls.

### Fixed

- **FIX(TEAM): PRESERVE NEWER DELIVERY RECEIPTS ACROSS MONITOR POLLS (#4417):** `omx team monitor` no longer loses a worker's delivery receipt when overlapping monitor polls integrate the same worker, so delivered commits are not retried and the team does not stall in `team-fix`. Contributor: @wufei-png.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.59...v0.22.60

## [0.22.59] - 2026-12-10

Patch release includes plugin state locking simplification.

### Fixed

- **REFACTOR(HOOKS): SIMPLIFY PLUGIN STATE LOCKING (#4389):** `omx setup` plugin state mutations use the existing sync cross-process lock, dropping the async lock variant while restoring the subagent tracker ownership check and full write before publish. Follow-up to #4359; addresses #3491. Contributor: @Yeachan-Heo.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.58...v0.22.59

## [0.22.58] - 2026-12-09

Patch release includes team awaiter cursor preservation and Node test force-exit fixes.

### Fixed

- **FIX(TEAM): PRESERVE THE EMPTY CURSOR WHEN AWAITING THE FIRST EVENT (#4415):** `omx team await` on an empty event log no longer skips the first wakeable event and times out with that event's id as the cursor. Contributor: @wufei-png.
- **FIX(TEST): WAIT FOR COMPLETED NODE TEST RESULTS BEFORE REPORTING SUCCESS (#4416):** The force-exit test runner now uses Node's --test-force-exit and the real exit status instead of TAP heuristics, so a later failing assertion can no longer be reported as success. OMX_NODE_TEST_FORCE_EXIT_GRACE_MS is removed. Contributor: @wufei-png.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.57...v0.22.58

## [0.22.57] - 2026-12-09

Patch release includes ultragoal steer target goal ID support.

### Fixed

- **FIX(ULTRAGOAL): ACCEPT --TARGET-GOAL-IDS IN STEER (#4411):** `omx ultragoal steer --target-goal-ids a,b` now works as advertised in its usage, behaving like directive JSON targetGoalIds; every id is kept and an unknown id rejects the whole mutation by id. Contributor: @imssurya (first contribution).

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.56...v0.22.57

## [0.22.56] - 2026-12-09

Patch release includes IPv4-in-IPv6 loopback screening and TOML surrogate escape preservation.

### Fixed

- **FIX(URL-READER): SCREEN EVERY IPV4-EMBEDDING IPV6 FORM BY ITS IPV4 ADDRESS (#4408):** `omx url read` now blocks loopback/private/metadata targets wrapped as IPv4-compatible (::a.b.c.d), NAT64 (64:ff9b::a.b.c.d) and RFC 6145 IPv4-translatable (::ffff:0:a.b.c.d) IPv6 addresses. Contributor: @doufuchuan.
- **FIX(UTILS): KEEP SURROGATE ESCAPES VERBATIM WHEN READING TOP-LEVEL TOML STRINGS (#4407):** \\uD800-\\uDFFF escapes are no longer decoded into lone surrogates that would silently become U+FFFD on write. Contributor: @doufuchuan.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.55...v0.22.56

## [0.22.55] - 2026-12-09

Patch release includes separate host-wide and per-session supervision report sections.

### Fixed

- **FIX(SUPERVISION): SEPARATE HOST-WIDE AND PER-SESSION REPORT SECTIONS (#4404):** `omx supervision` report.md now gives each active session its own section, runs host-wide process/tmux checks once in a labelled host-wide section instead of repeating them per session, keeps finding fingerprint/dedupe/past-issue details, and keeps session-scoped checks under the selected session in the no-active-session fallback. Fixes #4403, reported by @iqdoctor.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.54...v0.22.55

## [0.22.54] - 2026-12-09

Patch release includes project trust preservation across session exits and OMX root ancestors coverage.

### Fixed

- **FIX(CONFIG): PRESERVE PROJECT TRUST ACROSS SESSION EXITS (#4384):** Concurrent sessions no longer lose each other's project/hook trust decisions on exit; the launch trust baseline is kept in the existing seeded-runtime-auth.json manifest and a pre-upgrade runtime without a baseline warns and skips writeback. Contributor: @wufei-png.

### Testing

- **TEST(CLI): COVER MISSING OMX ROOT ANCESTORS FOR RUNTIME SHIM (#4396):** Added tests for coverage of missing OMX root ancestors for runtime shim. Contributor: @iqdoctor.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.53...v0.22.54

## [0.22.53] - 2026-12-09

Patch release includes OMX_ROOT directory creation for nested missing parent directories.

### Fixed

- **FIX(RUNTIME): LAUNCH WITH CUSTOM OMX_ROOT NESTED UNDER MISSING DIRECTORIES (#4395):** Launching with a custom OMX_ROOT nested under missing directories no longer fails with ENOENT; the runtime command shim now creates missing ancestors while managed .omx/runtime/bin directories still reject symlinks and non-directories. Fixes #4393, reported by @iqdoctor.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.52...v0.22.53

## [0.22.52] - 2026-12-09

Patch release includes terminal task event reconciliation after partial failures and plugin runner cleanup on hook timeouts.

### Fixed

- **FIX(TEAM): TERMINAL TASK EVENTS RECONCILED AFTER PARTIAL FAILURES (#4379):** Team terminal task events are reconciled after partial failures (failed event appends, unreadable event logs, failed snapshot reads/writes, reopen after a failed first append, legacy UUID events), so each terminal task publishes exactly one event and waiters are not stranded. Contributor: @wufei-png.
- **FIX(HOOK): PLUGIN RUNNER CLEANUP ON TIMEOUT (#4382):** Hook plugin timeouts reap the plugin runner before killing its process group, cleaning up the plugin's owned descendants. Contributor: @wufei-png.

### Maintenance

- **CI: COMPILED NODE TESTS REQUIRE GROUPED MATRIX JOB (#4381):** CI now requires every compiled Node test to belong to a grouped matrix job.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.51...v0.22.52

## [0.22.51] - 2026-12-08

Patch release includes top-level TOML string read escape handling, MCP diagnostics reporting, runtime scoped mailbox indexing, and launch config repair atomicity.

### Fixed

- **FIX(TOML): TOP-LEVEL TOML STRING READS DECODE BASIC-STRING ESCAPES (#4375):** Top-level TOML string reads now decode basic-string escapes (\\, \", \n, \t, \uXXXX etc.) and writes escape control characters, so read/upsert round-trips no longer double-escape values like Windows paths shown by `omx reasoning`/`omx auth`. Contributor: @doufuchuan (first contribution).
- **FIX(CODE-INTEL): MCP DIAGNOSTICS REPORT BACKEND FAILURES (#4377):** Code-intel MCP diagnostics now report backend failures (tsc/LSP errors) instead of silently returning empty diagnostics. Contributor: @wufei-png.
- **FIX(RUNTIME): SCOPED MAILBOX HISTORY INDEXING (#4378):** omx-runtime indexes scoped mailbox history lookups (perf, no behavior change). Contributor: @wufei-png.
- **FIX(LAUNCH-CONFIG): ATOMIC REPAIR SERIALIZATION AND VALIDATION (#4367):** Launch config repair serializes writes to each Codex config.toml under a lock, recomputes from the current file, validates the baseline and publishes by atomic rename only when a fix remains, so concurrent model/MCP/trust edits are no longer erased; setup and uninstall use the same lock. Contributor: @wufei-png.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.50...v0.22.51

## [0.22.50] - 2026-12-08

Patch release includes runProcessTreeWithTimeout refinement, agent role resolution in ask, and task dependency validation.

### Fixed

- **RUNPROCESSTREEWITHTIMEOUT WAITS FOR RESIDUAL PROCESS GROUP CLEANUP (#4369):** The `runProcessTreeWithTimeout` function now waits for the residual process group to be cleaned up (TERM-resistant descendants are swept with the configured signal at exit) before resolving, so callers no longer exit leaving live descendants. Contributor: @wufei-png.
- **FIX(ASK): RESOLVE AGENT ROLES IN PLUGIN INSTALLATIONS (#4370):** `omx ask --agent-prompt` resolves agent roles from plugin installations and scoped Markdown/native overrides, and reports unknown roles or empty/invalid overrides before launching a provider. Contributor: @wufei-png.
- **FIX(TEAM): VALIDATE TASK DEPENDENCIES BEFORE CREATION (#4371):** Team task creation validates task dependencies (unknown or invalid dependency IDs are rejected) before the task is created. Contributor: @wufei-png.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.49...v0.22.50

## [0.22.49] - 2026-12-08

Patch release includes post-launch cleanup isolation and atomic lifecycle hook dispatch.

### Fixed

- **POST-LAUNCH CLEANUP TEARS DOWN ONLY ITS OWN WATCHERS (#4363):** A finishing launch now tears down only the watchers its own launch started (each launch records its session, launch lineage and process birth identity), so a finishing launch no longer kills the notify-fallback and derived-event watchers of a newer launch that bound the same state directory. Contributor: @wufei-png.
- **ATOMIC LIFECYCLE HOOK DISPATCH CLAIMS (#4365):** Native lifecycle hook dispatches (session-start, stop, session-end, keyword-detector) are claimed atomically in the cross-process receipt ledger before plugins run, so concurrent deliveries of the same event run plugins once, while different sessions/turns/contexts get independent claims and failed dispatches stay retryable. Contributor: @wufei-png.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.48...v0.22.49

## [0.22.48] - 2026-12-08

Patch release includes atomic temp file + fsync + rename for event log durability.

### Fixed

- **PRESERVE EVENT LOG DURABILITY WITH ATOMIC RENAME (#4362):** omx-runtime now publishes snapshot, dispatch ID ledger, events, mailbox and dispatch JSON via a unique same-directory temp file + fsync + atomic rename, preserving Unix modes, so a failed write can no longer truncate the event log and block Team retry/event replay. Contributor: @wufei-png.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.47...v0.22.48

## [0.22.47] - 2026-12-08

Patch release includes mission resume/rerun validation, team monitor terminal phase atomicity, and Hook Plugin SDK serialization.

### Fixed

- **VALIDATE INPUT PATH ON MISSION RESUME/RERUN (#4357):** The `omx mission resume` and `omx mission rerun` commands now verify the saved absolute input_path and refuse a mismatched input (previously a same-basename file could execute another mission's saved tasks and report success). Summaries without a recorded absolute input_path need a fresh plan. Contributor: @wufei-png.
- **PUBLISH TERMINAL PHASE AFTER MEMBERSHIP UPDATE (#4358):** Team monitor re-reads tasks and worker membership under the membership barrier before publishing a terminal phase, so a follow-up task added during the worker scan no longer lets runtime-cli exit as complete with pending work. Contributor: @wufei-png.
- **SERIALIZE HOOK PLUGIN SDK STATE OPERATIONS (#4359):** Hook Plugin SDK state.write/delete/clear are serialized across processes under the per-file lock and published by atomic rename (no lost keys; malformed data.json is rejected instead of overwritten; symlinks rejected; permissions preserved). Contributor: @wufei-png.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.46...v0.22.47

## [Unreleased]


## [0.22.46] - 2026-12-08

Patch release includes answer settle delay increase and dependency updates.

### Fixed

- **INCREASE ANSWER SETTLE DELAY TO 250MS (#4352):** Question answers now wait 250 ms (was 200 ms) before the named Enter submit, giving more margin over Codex's 120 ms paste-burst window. Contributor: @iqdoctor.

### Changed

- **UPGRADE WINDOWS-SYS TO 0.101.0 (#4353):** Updated windows-sys from 0.61.2 to 0.101.0 in omx-runtime. Contributor: @iqdoctor.
- **UPGRADE BIOMEJS TO 2.6.10 (#4354):** Updated @biomejs/biome from 2.6.9 to 2.6.10 (dev). Contributor: @iqdoctor.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.45...v0.22.46

## [0.22.45] - 2026-12-08

Patch release includes discovery of active OMX supervision sessions.

### Fixed

- **DISCOVER ACTIVE OMX SUPERVISION SESSIONS (#4349):** The `omx supervision` command now discovers live OMX sessions from the centralized project state roots (~/.omx/projects/**/.omx/state/session.json) with recorded-owner liveness, so it works on macOS without /proc and for sessions without a HUD; tmux, process and Session Scout data are only corroboration; conflicting live pointers are excluded instead of falling back to a stale session; host-wide findings are no longer attributed to a stale fallback session. Contributor: @iqdoctor.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.44...v0.22.45

## [0.22.44] - 2026-12-07

Patch release includes complete expired notepad entry pruning.

### Fixed

- **PRUNE COMPLETE EXPIRED NOTEPAD ENTRIES (#4346):** The `notepad_prune` function now removes the whole entry (from its timestamp line to the next timestamp), counts each entry once, and keeps free text before the first timestamp plus the Priority and Manual sections untouched. Contributor: @wufei-png.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.43...v0.22.44

## [0.22.43] - 2026-12-07

Patch release includes ralplan Architect feedback loop refinement.

### Fixed

- **LOOP BACK TO PLANNER ON ARCHITECT ITERATE/REJECT (FIXES #4342) (#4343):** The $ralplan skill now sends the plan back to the Planner when the Architect returns ITERATE or REJECT and then returns it for Architect review, within the same 5-iteration cap; a resumed Ralplan/Autopilot run in that state now revises the plan instead of stalling. Contributor: @iqdoctor.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.42...v0.22.43

## [0.22.42] - 2026-12-07

Patch release includes npm prefix preservation and documentation updates.

### Fixed

- **PRESERVE NPM PREFIX IN INSTALL TRANSACTIONS (#4303):** OMX install and update transactions now forward `NPM_CONFIG_PREFIX` and lowercase `npm_config_prefix` environment variables when set, ensuring ownership checks and npm operations target the selected global prefix. Contributor: @iqdoctor.

### Changed

- **ROUTE BULK READ-ONLY GITHUB MCP LOOKUPS THROUGH ONE EXPLORE SUBAGENT PASS IN THE AGENTS TEMPLATES (#4337):** Documentation updated to route bulk read-only GitHub MCP lookups through the explore subagent pass in the AGENTS templates. Contributor: @iqdoctor.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.41...v0.22.42

## [0.22.41] - 2026-12-07

Patch release includes performance optimization for stalled HUD turns and auto-nudge behavior.

### Changed

- **EVALUATE EACH STALLED HUD TURN ONCE (#4333):** The notify-fallback watcher no longer re-runs the auto-nudge tmux probes every tick for an idle stalled HUD turn; an unchanged declined turn is re-checked at most once every 60 s, and never again after a nudge was sent. Measured on Linux: ~760 tmux child spawns per minute down to 0 steady, watcher CPU 3.57% -> 0.83%.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.40...v0.22.41

## [0.22.40] - 2026-12-07

Patch release includes question answer submission timing improvements and documentation updates.

### Fixed

- **WAIT BEFORE SUBMITTING RETURNED ANSWERS (#4328):** Question answers are now inserted, then submitted with one named Enter after a 200 ms settle delay so they no longer stay as unsent drafts. Contributor: @iqdoctor.

### Changed

- **KEEP $OH-MY-CODEX LITERAL IN TMUX PROMPTS (#4305):** Documentation updated to keep `$oh-my-codex` literal in tmux prompt examples. Contributor: @iqdoctor.
- **LIST CARGO AS A PREREQUISITE FOR NPM TEST (#4325):** Documentation updated to list Cargo as a prerequisite for npm test. Contributor: @wufei-png (first contribution).

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.39...v0.22.40

## [0.22.39] - 2026-12-06

Patch release includes HUD performance optimization for macOS and Windows ARM64 build support.

### Added

- **ADD WINDOWS ARM64 (AARCH64-PC-WINDOWS-MSVC) BUILD AND PUBLISH OF NATIVE BINARIES (#4297):** Release assets now include Windows ARM64 binaries, expanding platform coverage from 57 to 65 release assets. Contributor: @MugundanMCW.

### Changed

- **SKIP SPAWNING OMX-RUNTIME PROCESS-IDENTITY PROBE ON EVERY HUD TICK ON MACOS (REFS #4215) (#4316):** HUD now caches the per-pid+recorded-identity observation for 30 seconds in the `omx hud --watch` process. All other callers continue to observe fresh identity states, eliminating redundant runtime spawns during active watch mode while keeping the runtime boundary fully visible outside HUD watch.
- **DROP THE CACHED PROCESS OBSERVATION WHEN THE PID PROBE REPORTS DEAD (REFS #4215) (#4322):** A pid seen dead or unknown is re-observed on its next HUD read, so a reused pid within the 30-second cache window is never classified as the original owner.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.38...v0.22.39

## [0.22.38] - 2026-12-06

Patch release includes runtime binary lookup performance improvement.

### Changed

- **STOP RE-HASHING OMX-RUNTIME ON EVERY RUNTIME BINARY LOOKUP (REFS #4215) (#4315):** OMX runtime now memoizes the verified-binary SHA256 per binary stat identity and expected digest, eliminating redundant full-binary hashes on macOS HUD performance-sensitive paths. The sidecar is still re-read on every call; only the cryptographic hash is cached.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.37...v0.22.38

## [0.22.37] - 2026-12-06

Patch release includes HUD performance optimization for watch mode.

### Changed

- **SKIP REDUNDANT PER-TICK TMUX PROBES IN HUD WATCH MODE (REFS #4215) (#4311):** HUD now caches the hook-health probe for 5 seconds while the pane layout is healthy and unchanged, reducing unnecessary tmux queries in watch mode.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.36...v0.22.37

## [0.22.36] - 2026-12-05

Patch release includes OMX doctor hook conflict detection and HUD authority state improvements.

### Fixed

- **OMX DOCTOR WARNS WHEN OMX-MANAGED HOOKS ARE REGISTERED IN MULTIPLE LOCATIONS (FIXES #4301) (#4302):** `omx doctor` now warns when OMX-managed hooks are registered in both plugin-scoped hooks and the global hooks.json for the same events, recommending `omx setup --plugin`. Foreign hooks and global-only fallback are not flagged.

- **HUD AUTHORITY READS WATCHER IDLE STATE FROM OMX_ROOT STATE DIR (REFS #4215) (#4304):** The HUD authority now reads watcher idle state from the watcher's own state root (OMX_ROOT / OMX_STATE_ROOT, resolved against the session cwd). With a per-run OMX_ROOT, the idle backoff now engages, which cuts HUD CPU from repeated authority spawns.
- **HUD IDLE BACKOFF ALSO WATCHES THE OMX_ROOT STATE DIR (REFS #4215) (#4307):** When OMX_ROOT / OMX_STATE_ROOT points outside the session cwd, new mode state or team dispatch under that root now lifts the idle backoff immediately instead of waiting up to 60 seconds.

### Changed

- **SUPERVISION PRIVACY AND CODE-REVIEW GUIDANCE (#4296):** Documentation updates for supervision privacy and code-review guidance.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.35...v0.22.36
## [0.22.35] - 2026-12-02

Patch release includes supervision privacy refinements for redacting sensitive credentials in public issue drafts.

### Fixed

- **BOUND ROLLOUT HEADER READ AND REDACT CREDENTIALS IN ISSUE DRAFTS (FIXES #4234) (#4240):** Supervision issue drafts now redact GitHub tokens (ghp_, gho_, ghu_, ghs_, ghr_ prefixes and github_pat_ prefix) and AWS AKIA keys to prevent leaking credentials in public environments. Rollout header reads are also bounded to prevent unbounded memory consumption during payload parsing.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.34...v0.22.35

## [0.22.34] - 2026-12-01

Patch release includes supervision privacy refinements, documentation enhancements, release workflow improvements, and Team demo error handling.

### Fixed

- **REPLACE THE HOME DIRECTORY WITH ~ IN PUBLIC ISSUE DRAFTS (FIXES #4284) (#4286):** Supervision issue drafts now replace the user's home directory path with `~` to prevent leaking full filesystem paths in public environments.

- **RESTRICT PUBLISH ARTIFACT DOWNLOAD AND LET RERUNS RE-UPLOAD THE BUNDLE (FIXES #4278) (#4280):** Release workflow now restricts artifact downloads during publish and supports reruns to re-upload the bundle, preventing stale assets in release artifacts.

- **SURFACE TEAM DEMO CLEANUP ERRORS (#4276):** Team demo cleanup now surfaces errors instead of silently failing, improving visibility into demo lifecycle issues.

### Changed

- **EXPLAIN PERSISTENT STATE-LOCK NAMESPACE RETIREMENT (FIXES #3983) (#4285):** Documentation updated to explain the retirement of persistent state-lock namespaces and migration paths for affected users.

- **REFRESH OMX OPERATOR GUIDES (#4271):** Operator guides refreshed with updated best practices and current tooling recommendations.

- **FIX DEMO 6 MIXED-WORKER QUICK START (#4275):** Demo 6 quick start documentation corrected for mixed-worker deployments.

- **REFRESH PLUGIN SETUP DOCUMENTATION ASSERTIONS (#4277):** Plugin setup documentation updated to reflect current assertion coverage and testing patterns.

### Maintenance

- **RESTORE @TYBYS/WASM-UTIL 0.10.4 IN PACKAGE-LOCK (#4283):** Package lock restored to correct version for `@tybys/wasm-util` without introducing dependency changes.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.33...v0.22.34

## [0.22.33] - 2026-11-30

Patch release includes project-memory directive management, team launch context enhancements, Codex review workflow improvements, and supervision refinements.

### Added

- **PROJECT-MEMORY DIRECTIVE IDS, LIST/REMOVE, EXPIRY, ONE SHARED INJECTOR (FIXES #4231) (#4233):** Project memory now supports directive IDs, list and remove operations, expiry tracking, and a single shared injector for consistent directive management across the project.

- **SHOW CWD/DECOMPOSITION IN LAUNCH SUMMARY AND WARN ON TICKET IDS OUTSIDE A REPO (FIXES #4225) (#4228):** Launch summaries now display the current working directory and decomposition level, with new warnings for ticket IDs found outside the repository boundary.

### Fixed

- **ALLOW BEADS BD COMMANDS MIXED WITH NON-BD SHELL SEGMENTS (#4262):** Beads commands (`bd`) can now be freely mixed with regular shell commands without parser interference or false positives.

- **REPORT HOST-WIDE FINDINGS ONCE ACROSS SESSIONS (FIXES #4263) (#4265):** Supervision findings that apply to the entire host are now reported once globally instead of per-session, reducing noise and improving clarity.

- **INVOKE CODEX AFTER STANDALONE APPROVAL (#4269):** Code review workflow now triggers Codex review invocation after standalone approval for better integration with the review process.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.32...v0.22.33

## [0.22.32] - 2026-11-30

Patch release includes simplified batch code-review skill workflow and narrowed Silver Rule for subagent re-review supervision.

### Fixed

- **SIMPLIFY BATCH CODE-REVIEW WORKFLOW PER #3491 (#4246):** Local scoped review remains the single approval authority; `@codex review` is now an optional trigger. Removed pinning, ledger and trigger machinery; simplified handoff safety by referencing templates/AGENTS.md directly.

- **NARROW THE SILVER RULE TO CLEAN-START REVIEWERS WITH SAME-REVIEWER RE-REVIEW (#4251):** The Silver Rule supervision for automatic re-review on same-reviewer approval now triggers only when the previous reviewer is re-reviewing a clean-start candidate. Removed label-based silver-rule-lane-reuse supervision check and consolidated code-review skill continuation table for cleaner subagent tracking (refs #4250).

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.31...v0.22.32

## [0.22.31] - 2026-11-30

Patch release fixes native runtime fallback for `omx update --dev` to prevent upgrade failures when the dev runtime is not cached.

### Fixed

- **BUILD OR FALL BACK TO STABLE NATIVE RUNTIME ON OMX UPDATE --DEV (FIXES #4255) (#4258):** When running `omx update --dev`, the update now builds the native TypeScript and Rust runtime if not cached, or falls back to the stable upstream runtime. Previously, `omx update --dev` on a fresh clone could fail silently without establishing a runtime. The fix runs `buildDevRuntime` after the clone and publishes the binary to the verified native cache, with one log line when cached and no new config, state, or retry machinery.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.30...v0.22.31

## [0.22.30] - 2026-11-29

Patch release includes OMX state isolation per worktree, enhanced supervision tooling, Beads command stabilization, and skill/setup hardening.

### Added

- **OMX SUPERVISION — LIVE-SESSION HEALTH CHECKS AND TRIAGE (REFS #4217) (#4218):** New `omx supervision` command for live-session health checks and triage of active sessions.

- **CODEX-REVIEW-LOOP TO TRIGGER CODEX REVIEWS ON UNREVIEWED PR HEADS (#4235):** New supervision feature to automatically trigger Codex reviews on unreviewed PR heads.

- **ADD --LOW AND --MEDIUM LAUNCHER REASONING FLAGS (#4226):** New launcher flags `--low` and `--medium` for configurable reasoning levels.

### Fixed

- **ISOLATE OMX STATE ROOT PER WORKTREE (#4245):** `omx --worktree=<name>` now resolves `OMX_ROOT` to the worktree path instead of the source checkout, so any number of worktree lanes can run from one repo without colliding on a single session pointer (`session_pointer_owner_conflict`). The worktree's git `info/exclude` gets `.omx/` so OMX state never dirties it. Explicit `OMX_ROOT` / `OMX_STATE_ROOT` still wins. Fixes #4245.

- **HONOR OMX_ROOT/OMX_STATE_ROOT FOR USER-SCOPE SETUP BACKUPS (FIXES #4236) (#4237):** User-scope setup backups now properly honor `OMX_ROOT` and `OMX_STATE_ROOT` environment variables for consistent state management.

- **KEEP BEADS TRACKING SEPARATE FROM PROJECT-FILE PROTECTION (#4253):** Beads tracking is now kept separate from project-file protection to prevent false positives and improve reliability.

- **ALLOW ANY BD INVOCATION IN EVERY PHASE; DROP THE BD PARSER (FIXES #4239) (#4247):** Beads commands are now allowed in all workflow phases with improved tokenization to avoid false positives from punctuation in quoted arguments.

- **WARN WHEN BD OUTPUT IS PIPED INTO A NON-FILTER COMMAND (#4239 FOLLOW-UP) (#4248):** Added warning when Beads output is piped into a non-filter command for better user guidance.

- **DO NOT AUTO-APPROVE BD COMMANDS CONTAINING SHELL SUBSTITUTION (#4249):** Fixed auto-approval logic to reject Beads commands containing shell substitution for safety.

- **BACK OFF AUTHORITY CHILD SPAWNS WHILE CONTROL PLANE IS IDLE (#4219):** HUD authority child spawns now back off during idle periods, reducing resource usage.

- **CHECK ALL ACTIVE SESSIONS WITH CORRECT STATE AUTHORITY (#4223):** Supervision now checks all active sessions with correct state authority to prevent stale session detection.

- **PIN STABLE HOMEBREW NODE IN PLUGIN HOOK LAUNCHER (#4230):** Plugin hook launcher now uses stable Homebrew node version for consistency.

- **REQUIRE FULL LANE REPORTS FOR CUSTOM QUALITY GATES (#4243):** Custom quality gates now require full lane reports for more accurate validation.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.29...v0.22.30

## [0.22.29] - 2026-11-26

Minor release extends Beads command support to every workflow phase and fixes command detection regressions introduced during the stabilization.

### Added

- **ALLOW BEADS COMMANDS IN EVERY WORKFLOW PHASE (#4205):** Closes #4200. Read-only Beads operations (list, ready, show) are now allowed in every phase, not just specific phases. The fix ensures that Beads commands are properly tokenized to avoid false positives from punctuation in quoted arguments (e.g., 'Issue & note').

### Fixed

- **ADDRESS UNRESOLVED CODEX P2S FOR BEADS COMMANDS (#4211):** Fixes integration with Beads metadata by properly detecting Beads commands in all workflow phases while preserving other PreToolUse advisories like destructive-command detection.

- **NORMALIZE EXISTING OUTPUT BEFORE MERGING BEADS ADVISORY (#4212):** Fixes regression where destructive commands in chained shell commands (e.g., 'bd && rm -rf dist') were not being detected. Updated regex matching to work after shell operators (&, ;, |).

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.28...v0.22.29


- **NATIVE AGENT TOML SAFETY (#4189):** Addresses review findings from #4186. TOML parsing is now more robust, and doctor setup scope is properly limited to prevent unintended side effects.

- **ROUTE IMPLEMENTATION STORIES TO EXECUTOR (#4188):** Fixes autopilot mode by routing implementation stories correctly to the executor.

- **KEEP USER-MODIFIED NATIVE AGENTS UNTOUCHED (#4190):** Fixes #2820 regression. Native agents that have been manually modified by users are now preserved during setup, preventing unexpected overwrites.

- **MODEL REFRESH OWNERSHIP RULE AND TEST ASSERTION (#2820 follow-up):** Restores test assertions and clarifies ownership rules for model refresh operations.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.25...v0.22.26

# Changelog

All notable changes to this project are documented in this file.

## [Unreleased]

## [0.22.25] - 2026-11-25

Patch release fixes a regression in Autopilot Deep Interview mode that prevented valid questions from being asked when running in exact-session autopilot mode.

### Fixed

- **ALLOW AUTOPILOT DEEP INTERVIEW QUESTIONS (#4182):** Fixes #4183. When running in Autopilot mode with an exact-session `autopilot-state.json` file that lacks the autopilot marker, the mode is now correctly inferred as autopilot, allowing Deep Interview questions to proceed. The fix ensures that Deep Interview questions are not incorrectly blocked when autopilot state is present but the marker is missing, and normalizeSessionId is now properly exported for session identifier handling.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.24...v0.22.25

## [0.22.24] - 2026-11-25

Patch release improves native manifest handling for dev versions by respecting explicit environment overrides, and enhances documentation clarity for workflow runtime prerequisites and template validation checks.

### Fixed

- **NATIVE MANIFEST HYDRATION RESPECTS ENV OVERRIDES FOR DEV VERSIONS (#4179):** Fixes #4166 regression. When OMX runs a dev version, the manifest request is now correctly skipped only when neither `OMX_NATIVE_MANIFEST_URL` nor `OMX_NATIVE_RELEASE_BASE_URL` environment variables are set. If either override is explicitly set, the manifest is loaded as requested, allowing dev builds to work with custom manifest endpoints. Error messages in sparkshell and api were also improved to suggest local builds or binary path overrides for dev versions instead of network reconnection.

### Changed

- **DOCS: CLARIFY WORKFLOW RUNTIME PREREQUISITES (#4176):** Template documentation now clarifies the runtime requirements and expectations for workflow execution, helping users understand setup and execution environment requirements.

- **DOCS: SCOPE TEMPLATE VALIDATION TO APPLICABLE CHECKS (#4178):** Template validation guidance is now scoped to checks that apply in the current context, reducing noise and improving clarity for template maintainers and validators.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.23...v0.22.24

## [0.22.23] - 2026-11-25

Patch release improves the update flow to automatically refresh native agents after package updates, switches the notify fallback watcher to file-system events, removes redundant agent refresh suppression logic, restores rollout replay during reconciliation, and clarifies Team and native model routing in the AGENTS.md templates.

### Fixed

- **OMX UPDATE REFRESHES NATIVE AGENTS AFTER PACKAGE UPDATES (#4167):** Fixes #4166. When OMX packages are updated via npm, the setup command now automatically refreshes native agent TOMLs without requiring manual re-setup. The update hook detects package changes and triggers native agent refresh.

- **NOTIFY FALLBACK WATCHER USES FS.WATCH INSTEAD OF POLLING (#4170):** Improves notify watcher performance by switching from polling to file-system events. The fallback notify watcher now uses `fs.watch()` for more efficient real-time file monitoring when native fsevents are unavailable.

- **REMOVE AGENT REFRESH SUPPRESSION FLAG (#4172):** Removes the `OMX_SKIP_NATIVE_AGENT_REFRESH` environment variable and associated suppression logic, simplifying the native agent refresh flow during updates.

- **REPLAY ROLLOUTS FOUND DURING RECONCILIATION (#4173):** Restores rollout replay functionality during reconciliation. Rollouts that were paused or incomplete are now replayed when their parent task is reconciled.

### Changed

- **DOCS: CLARIFY TEAM AND NATIVE MODEL ROUTING IN AGENTS.MD TEMPLATES (#4174):** Template documentation in AGENTS.md now clarifies how Team executor, native model routing, and agent discovery interact. This helps users understand model tier selection and agent resolution behavior.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.22...v0.22.23

## [0.22.22] - 2026-11-25

Patch release enhances the setup command to refresh stale model, provider, and reasoning pins when configurations change.

### Fixed

- **REFRESH AGENTS WHEN ONLY MODEL CHANGES (#4165):** The setup command now detects and refreshes stale model/provider/reasoning pins while preserving other user edits. Users can keep custom workflows and other configuration intact while updating agent definitions based on the latest model capabilities. Fixes #3919 (partial, option A).

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.21...v0.22.22

## [0.22.21] - 2026-11-24

Patch release fixes repeated Stop hook invocations for blocked team workers, ensuring deterministic worker lifecycle management.

### Fixed

- **SUPPRESS REPEATED STOP HOOK FOR BLOCKED TEAM WORKERS (#4162):** Fixes #4156. Team workers in blocked state were triggering repeated Stop hooks due to improper state management. The fix restores correct stateDir handling throughout resolveTeamWorkerStopDecision and adds dedupeStateDir field to TeamWorkerStopDecision.blocked variant.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.20...v0.22.21

## [0.22.20] - 2026-11-24

Patch release maps Homebrew Cellar node paths to stable symlinks to ensure managed codex hooks survive node upgrades.

### Fixed

- **MAP HOMEBREW CELLAR NODE PATHS TO STABLE SYMLINKS (#4155):** Fixes #4153. Homebrew stores node in a version-pinned Cellar path. When persisted in `~/.codex/hooks.json`, hooks break after node upgrades. The `resolveStableNodePath()` helper now detects Homebrew Cellar paths and maps them to stable symlinks, allowing hooks to survive upgrades.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.19...v0.22.20

## [0.22.19] - 2026-11-24

Patch release makes the env tier variables the single source of truth for agent models and prints the exit resume block for resume launches.

### Changed

- **ENV TIER VARS AS SINGLE SOURCE OF TRUTH (#4146):** Fixes #4133, #4149. Behavior change, see migration note below.

### Fixed

- **PRINT EXIT RESUME BLOCK FOR RESUME LAUNCHES (#4144):** Fixes #4060.

### Migration (#4146)

- The `exactModel` pins are removed.
- `OMX_DEFAULT_FRONTIER_MODEL`, `OMX_DEFAULT_STANDARD_MODEL` and `OMX_DEFAULT_SPARK_MODEL` drive all agents.
- Defaults: frontier `gpt-6.2-astra` (planner/architect/critic), standard `gpt-6.2-sol`, spark `gpt-6-luna` (explore/style-reviewer/vision).
- The `config.toml` root `model` no longer affects agent tiers.
- Re-run `omx setup --force` to regenerate the agent TOML.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.18...v0.22.19

## [0.22.18] - 2026-11-24

Patch release ships the runtime spark/explore resolution fix that was intended for v0.22.17 but was not included in the published v0.22.17 package.

### Fixed

- **MAKE SPARK/EXPLORE RUNTIME RESOLUTION FOLLOW CONFIGURED MODEL (#4138):** Fixes #4133: runtime spark/explore resolution follows the configured main model; planner/architect/researcher astra pins unchanged pending owner decision.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.17...v0.22.18

## [0.22.17] - 2026-11-24

Patch release enhances the ralplan workflow with improved Architect/Critic quality gates, lane reuse strategy, and fixes spark model inversion. See [release notes](docs/release-notes-0.22.17.md) for exact scope and evidence. Note: v0.22.16 was published without code changes; this release ships them.

### Improved

- **RALPLAN RE-REVIEW ARCHITECT/CRITIC/QUALITY-GATE LANE REUSE (#4130, #4131):** Improved ralplan workflow with better Architect/Critic quality gates and enhanced lane reuse strategy, fixing plan review cycle issues (#4129).

### Fixed

- **PREVENT SPARK MODEL INVERSION WHEN CHEAPER FRONTIER MODEL CONFIGURED (#4135):** Fixed setup model table selection logic to only update generated AGENTS.md; runtime spark resolution remains unchanged and is fixed in this release (#4138).
- **MAKE SPARK/EXPLORE RUNTIME RESOLUTION FOLLOW CONFIGURED MODEL (#4138):** Fixed spark and explore model runtime resolution to respect configured model settings, completing the fix for #4133.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.15...v0.22.17

## [0.22.16] - 2026-11-24

Version bump release containing only package metadata updates. The planned code changes (#4130, #4131, #4129, #4135, #4138) were not included in this release; they ship in v0.22.17 instead.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.15...v0.22.16

## [0.22.15] - 2026-11-22

Patch release improves vision model guidance for CSS advice. See [release notes](docs/release-notes-0.22.15.md) for exact scope and evidence.

### Improved

- **REQUIRE RELIABLE VIEWPORT EVIDENCE FOR CSS ADVICE (#4123):** Vision model styling recommendations now require reliable viewport evidence, preventing CSS advice on components when viewport context cannot be verified. This ensures recommendations reflect the actual rendering environment and reduces false-positive style suggestions.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.14...v0.22.15

## [0.22.14] - 2026-11-22

Patch release ships part A of exit-block improvements and a regression fix. See [release notes](docs/release-notes-0.22.14.md) for exact scope and evidence.

### Fixed

- **EXIT-BLOCK REATTACH SUGGESTION FOR ACTIVE SESSION OWNERS (#4117 Part A):** Exit-block now suggests `tmux attach` or `psmux attach` when a detached session owner is still alive, reducing the need for manual session recovery. Part B (alternative attach paths) remains open. Fixes #4117 (partial).
- **PRESERVE RESUME HINT FOR COMPLETED FOREGROUND LAUNCHES (#4120):** Fixed a regression from #4118 where the omx resume hint was being dropped for completed foreground launches. Resume hints are now correctly preserved throughout the launch lifecycle. Fixes #4119.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.13...v0.22.14

## [0.22.13] - 2026-11-22

Patch release ships a fix for safely resuming verified OMX session owners. See [release notes](docs/release-notes-0.22.13.md) for exact scope and evidence.

### Fixed

- **SAFELY RESUME VERIFIED OMX SESSION OWNERS (#3965):** Fixed session resumption logic to safely handle verified session owners, preventing dead-pointer issues during session reactivation. Also updated notification fixtures to use the canonical session pointer contract. Fixes #3964.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.12...v0.22.13

## [0.22.12] - 2026-11-21

Patch release ships a fix for recovering quarantined live-pin lock links from JSONL record streams. See [release notes](docs/release-notes-0.22.12.md) for exact scope and evidence.

### Fixed

- **RECOVER QUARANTINED LIVE-PIN LOCK LINKS (#4112):** Fixed deserialization of live-pin tracking data from JSONL streams. Quarantined lock links in team state were not being properly recovered due to incomplete deserialization logic. Lock recovery now correctly processes all stored JSONL records. Fixes #4111.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.11...v0.22.12

## [0.22.11] - 2026-11-18

Patch release ships fixes for preserving custom developer instructions during setup and canonicalizing CODEX_HOME for symlink consistency. See [release notes](docs/release-notes-0.22.11.md) for exact scope and evidence.

### Fixed

- **PRESERVE CUSTOM DEVELOPER_INSTRUCTIONS DURING LEGACY SETUP (#4107):** Legacy setup mode now correctly preserves user-customized `developer_instructions` from existing configurations instead of overwriting them with defaults. Fixes #4105.
- **CANONICALIZE CODEX_HOME FOR SYMLINK CONSISTENCY (#4108):** Doctor hook and setup logic now canonicalize `CODEX_HOME` paths to handle symlink aliases consistently, ensuring symlinked home directories are treated with uniform trust and identity. Fixes #4106.

### Dependencies

- @biomejs/biome updated from 2.6.6 to 2.6.7 (#4103)
- @napi-rs/lzma updated from 1.4.1 to 1.4.5 (#4104)

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.10...v0.22.11

## [0.22.10] - 2026-11-17

Patch release ships updated ralplan skill guidance aligned with warn-and-skip runtime policy for unavailable custom gates. See [release notes](docs/release-notes-0.22.10.md) for exact scope and evidence.

### Changed

- **ALIGN RALPLAN CUSTOM-GATE GUIDANCE WITH WARN-AND-SKIP POLICY (#4097):** Ralplan skill guidance now documents that unavailable custom gates are warned about and skipped at runtime, not an error condition. The skill no longer references or requires missing custom gates in its examples or expected workflow paths. Fixes #4096.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.9...v0.22.10

## [0.22.9] - 2026-11-17

Minor release ships updated code-review skill with source-bound continuation and repair receipts. See [release notes](docs/release-notes-0.22.9.md) for exact scope and evidence.

### Added

- **CODE-REVIEW SKILL: SOURCE-BOUND CONTINUATION AND REPAIR RECEIPTS (#4098):** The code-review skill now captures source identity (commit, uncommitted changes, file hashes) in review receipts, tracks scope, requirements, gates, and validation results independently for each review lane, and prevents unverifiable approval of changed source or invalidated evidence. Receipt structure distinguishes fresh review, missing-lane resumption, missing-validation collection, repair re-review, and complete evidence termination cases. Fixes #4095.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.8...v0.22.9

## [0.22.8] - 2026-11-16

Patch release ships critical fixes for team lock recovery and Stop hook stability. The native Stop hook no longer loops on stale team membership locks, preventing Codex API quota exhaustion. See [release notes](docs/release-notes-0.22.8.md) for exact scope and evidence.

### Fixed

- **STOP HOOK STABILITY WITH TEAM LOCK RECOVERY (#4087, #4090):** Stop hook now properly detects `team_lock_recovery_required` errors and terminates cleanly with `continue:false` instead of looping. Stale team membership locks are correctly identified as terminal stops, preventing indefinite continuation attempts that could exhaust the Codex API quota. Fixes #4086.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.7...v0.22.8

## [0.22.7] - 2026-11-15

Patch release ships updated agent guidance: prioritizing complete, maintainable repairs over minimal-diff patches. See [release notes](docs/release-notes-0.22.7.md) for exact scope and evidence.

### Changed

- **PRIORITIZE COMPLETE, MAINTAINABLE REPAIRS IN AGENT GUIDANCE (#4083):** Agent repair guidelines now emphasize choosing complete, correct solutions at natural ownership boundaries instead of minimizing diff size. This aligns agent behavior with maintainability practices: deletion over addition, boundary repair over new layers, and documented mitigations where appropriate. Updated guidance appears in system prompts, agent templates, and skill documentation. Fixes #4082.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.6...v0.22.7

## [0.22.6] - 2026-11-10

Patch release ships three fixes: team lock recovery preservation, cleanup logic that protects active temporary directories, and question terminal state preservation for reliable answer handling. See [release notes](docs/release-notes-0.22.6.md) for exact scope and evidence.

### Fixed

- **PRESERVE SHARED LOCKS DURING RECOVERY (#4075):** Team membership, scaling, task-claim, mailbox, and shared dispatch locks now preserve stale locks and report `team_lock_recovery_required` instead of deleting another operation's replacement lock. After a crash, confirm all users of the lock have stopped before manually removing the reported directory; automatic crash recovery is intentionally disabled.
- **PRESERVE ACTIVE TEMPORARY DIRECTORIES DURING CLEANUP (#4076):** `omx cleanup` now preserves temporary directories and only reaps orphaned OMX MCP processes. A directory name and modification time do not establish ownership, and matching temporary directories may contain active projects or uncommitted work.
- **PRESERVE THE FIRST TERMINAL QUESTION STATE (#4077):** A stale question UI, renderer replacement, or timeout handler could overwrite an accepted answer or report it as a failure. Question state transitions are now serialized and the first terminal state is preserved across API, UI, error, and supersede paths. Only the winning answer runs answer side effects; terminal records survive late submissions and cancellation.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.5...v0.22.6

## [0.22.5] - 2026-11-09

Patch release ships two critical team runtime safety improvements: fail-closed task-read error handling and memory/secrets/API preservation across state mutations. See [release notes](docs/release-notes-0.22.5.md) for exact scope and evidence.

### Fixed

- **FAIL CLOSED ON TASK READS AND STALE REPLY TARGETS (#4067):** Team runtime now fails closed on task read failures, handling corrupted task files and unresolvable reply targets instead of silently ignoring them. This prevents task loss and state inconsistency during malformed or id-mismatched operations.
- **PRESERVE MEMORY WRITES, SECRETS, AND API AVAILABILITY (#4068):** Integration and worker operations now preserve memory writes, API availability state, and secret values across state mutations. Previous mutations could lose in-flight writes, reset API state during recovery, or drop configured secrets, causing workflows to restart or fail. This fix ensures state consistency across all operations.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.4...v0.22.5

## [0.22.4] - 2026-11-09

Patch release ships three improvements to the resume command: exit-time resume hints for better workflow continuation, fixes for directory overrides in resume commands, and corrections to quote escaping. See [release notes](docs/release-notes-0.22.4.md) for exact scope and evidence.

### Added

- **PRINT RESUME BLOCK ON EXIT FOR WORKFLOW CONTINUATION (#4061, #4060):** The CLI now prints a resume-hint block when exiting after a work session, enabling users to resume their previous workflow context. The `omx resume --last` command errors appropriately when no previous session exists, providing clear guidance instead of silently succeeding with empty context.

### Fixed

- **HONOR DIRECTORY OVERRIDES IN RESUME COMMANDS (#4062):** The resume hint now respects the `-C`/`--cd` directory override flags and worktree-specific Codex home paths, ensuring session resolution uses the correct context when launched with directory overrides.
- **RESTORE APOSTROPHE ESCAPING IN SHELLQUOTE (#4063):** Fixed quote-escaping regression where apostrophes in shell-quoted values were incorrectly escaped, causing shell syntax errors in paths and identifiers containing apostrophes.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.3...v0.22.4

## [0.22.3] - 2026-11-08

Patch release ships Plan and Ralplan skill guidance that matches the tools the host actually exposes. See [release notes](docs/release-notes-0.22.3.md) for exact scope and evidence.

### Fixed

- **ALIGN PLAN AND RALPLAN WITH AVAILABLE HOST TOOLS (#3998):** The Plan and Ralplan skills no longer reference unavailable `ask_codex` syntax or a nonexistent `$plan` consensus mode. Plan asks questions through `omx question` in attached tmux (with the return pane preserved) and through native structured input elsewhere, uses only the host's exposed reviewer subagents, and reports a missing independent review instead of claiming approval. A "skip planning" request now continues through direct execution while keeping active workflow gates, instead of always handing off to `$ultragoal`. Ralplan owns the consensus sequence and its quality gates.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.2...v0.22.3

## [0.22.2] - 2026-11-08

Patch release ships a team-runtime safety fix: integration and cleanup now preserve manual Git operations, corrupted task state, and completion evidence instead of aborting, dropping, or deleting them. See [release notes](docs/release-notes-0.22.2.md) for exact scope and evidence.

### Fixed

- **PRESERVE WORK AND STATE ACROSS TEAM INTEGRATION AND CLEANUP (#4053):** Team integration and shutdown no longer abort a manual Git operation (rebase, merge, cherry-pick, revert, bisect) in the leader or a worker worktree; they stop and report it, and only abort a merge or cherry-pick they started themselves. A malformed, id-mismatched or unreadable task file now fails with `team_task_read_failed` instead of silently vanishing from completion and cleanup gates. Valid ignored completion-evidence reports are archived under the git common dir (`omx-completion-evidence/`) before worktree removal, so cleanup no longer refuses or deletes them; unknown files still block removal.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.1...v0.22.2

## [0.22.1] - 2026-11-08

Patch release ships critical fixes for the omx question command when stdin is closed, adds readline close event handling for EOF detection, reapplies verified handoffs and safe drains after v0.22.0, accepts aliased Codex homes for external live pins, and addresses three Codex findings from the v0.22.0 release review. See [release notes](docs/release-notes-0.22.1.md) for exact scope and evidence.

### Fixed

- **ACCEPT ALIASED CODEX HOMES FOR EXTERNAL LIVE PINS (#3939):** Accept either spelling of the configured Codex home when validating live pin cache paths, enabling external Codex home links and symlinks to resolve correctly while maintaining no-follow traversal security. This fixes live pin resolution when Codex homes are aliased or redirected.
- **FIX EOF DETECTION FOR CLOSED STDIN IN OMX QUESTION --UI (#4048, #4046):** Replaced input stream listeners with readline close event for more reliable EOF detection when stdin is closed. Handle closed stdin in `omx question --ui` with proper error handling to prevent crashes when the command is invoked without stdin.
- **PRESERVE NON-FORCE DRAINS AND REQUIRE VERIFIED CODE HANDOFF (#4034):** Non-force team drains no longer interrupt in-flight worker Git operations, and worker code handoff to the leader requires verified evidence before integration. This change was held out of v0.22.0.
- **ADDRESS CODEX FINDINGS FROM v0.22.0 RELEASE REVIEW (#4047):** Fixes for issues identified in Codex review of release PR #4042. Herdr team shutdown now fails closed when workspace teardown fails, so team state and worktrees are preserved instead of removed while workers may still run. Scale-up honors a team's persisted Herdr launch mode, and startup readiness evidence is tracked per worker instead of leaking across concurrent startups.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.22.0...v0.22.1

## [0.22.0] - 2026-11-08

Minor release ships the Herdr team runtime backend Phase 2 with worker capacity management and task claim renewal, improves conflict handling in team operations, and adds session execution comparisons and regression gates for reliable task tracking. See [release notes](docs/release-notes-0.22.0.md) for exact scope and evidence.

### Added

- **SESSION EXECUTION COMPARISONS AND REGRESSION GATES (#3915):** Capture execution snapshots during session transitions, compare sessions against baselines, and gate further work when regressions are detected. This enables robust regression detection during multi-agent workflows and task execution validation.

### Fixed

- **HERDR TEAM RUNTIME BACKEND PHASE 2 (#4006):** Implement the Herdr team runtime backend continuation, including native session pane coordination, detached-launch design notes, and improved tmux integration patterns. This solidifies the team runtime foundation with enhanced reliability and design clarity.
- **RESERVE WORKER CAPACITY, RENEW TASK CLAIMS, AND GATE DELIVERY COMPLETION (#4036):** Fix followup bounds, implement claim renewal, gate delivery success, close lease gaps, recover pending receipts, bound lease shutdown, surface renewal errors, and recognize terminal handoffs. Support system Bash and renewal on tool activity; fix scope root reactivation to delivery debt and renew leases despite heartbeat persistence failures. Reserve worker capacity before assignment and compare persisted assignment snapshots for validation.
- **FAIL CLOSED ON GIT CONFLICTS AND HAND OFF PERSISTED TASK CLAIMS (#4035):** Remove automatic conflict resolution strategies (-X theirs/-X ours), make conflicts visible and require manual resolution, preserve conflict state during integration retries, align task assignment protocol with leader's atomic preclaim, and expand conflict-scenario test coverage.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.21.48...v0.22.0

## [0.21.48] - 2026-11-07

Patch release stores live Codex pins outside the plugin fingerprint root so live-pin writes no longer change the fingerprint Codex approved, and drops role-based reasoning-effort defaults from seven role prompts, ensuring Vision stays extraction-only unless reassessment is justified. See [release notes](docs/release-notes-0.21.48.md) for exact scope and evidence.

### Fixed

- **LIVE PINS OUTSIDE CODEX PLUGIN FINGERPRINT ROOT (#4010, fixes #3898):** OMX wrote mutable live-pin files inside Codex's fingerprinted plugin-version directory, so every pin write changed the plugin fingerprint and Codex repeatedly invalidated hook approval. Live pins now live in `<cacheBase>/.omx-pins/<version>`, outside the fingerprint root, so pin writes no longer change the approved plugin fingerprint (#4010; reporter: @AkiraLan; reviewer: @iqdoctor).
- **ROLE-BASED REASONING-EFFORT DEFAULTS (#4020, #4021):** #4021 replaced fixed 'Default effort: low/medium' role defaults with task-based effort recommendations that preserve the leader's selected effort. Vision prompt is updated to make effort recommendations conditional: 'If reassessment is justified from task demands, remaining uncertainty, available proof, and resource limits, recommend a supported reasoning effort and briefly compare plausible alternatives without a role-based default; otherwise preserve extraction-only output.' The modification ensures all role prompts correctly preserve extraction-only output and deference to leader effort selection.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.21.47...v0.21.48

## [0.21.47] - 2026-11-07

Patch release keeps psmux worker panes alive on native Windows by embedding the split receipt safely in tmux commands for all platforms. See [release notes](docs/release-notes-0.21.47.md) for exact scope and evidence.

### Fixed

- **PSMUX WINDOWS WORKER LAUNCH (#4008, fixes #4007):** On native Windows with psmux, `omx team` workers exited at launch because OMX appended a `# omx_source_...` receipt to the worker command. The receipt is now appended as a final '; # <receipt>' statement inside the PowerShell script before -EncodedCommand encoding; POSIX keeps ' # <receipt>' inside the sh -c string; and paneHasReceipt decodes encoded commands for ambiguous-split reconciliation.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.21.46...v0.21.47

## [0.21.46] - 2026-11-02

Patch release preserves assignment scope in generated native-agent overlays and bounds Git Master's history and write authority. See [release notes](docs/release-notes-0.21.46.md) for exact scope and evidence.

### Fixed

- **ASSIGNMENT-SCOPED NATIVE AGENT OVERLAYS (#3989):** Keep posture and exact-model guidance aligned with the assigned scope, so read-only and advisory roles are not told to implement or always run builds.
- **GIT MASTER AUTHORITY BOUNDARIES (#3997):** Require task authority for history rewrites and remote writes, preserve unrelated dirty work, and split commits by independent concern.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.21.45...v0.21.46

## [0.21.45] - 2026-11-01

Patch release fixes `omx doctor` incorrectly rejecting trust for unchanged foreign Codex hook groups whose matcher is the empty string. The hash input now preserves an explicitly empty matcher, matching Codex's identity representation. See [release notes](docs/release-notes-0.21.45.md) for exact scope and evidence.

### Fixed

- **EMPTY FOREIGN HOOK MATCHER TRUST (#3985, fixes #3984):** Include an explicitly empty-string matcher in the foreign hook trust hash input so unchanged trusted hook groups no longer appear to have an unsafe trust migration. The separate reported SessionEnd outlier is not addressed.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.21.44...v0.21.45

## [0.21.44] - 2026-10-31

Patch release fixes native runtime hydration timeout/abort failures reported in #3968. Postinstall hydration now allows a 120-second window, diagnostics preserve actionable errors, and `omx native-runtime hydrate` provides a foreground retry; `omx doctor` points to that command for the affected readiness state. The release-coupled package, lock, Cargo, and plugin versions were already synchronized to `0.21.44` by #3976. See [release notes](docs/release-notes-0.21.44.md) for exact scope and evidence.

### Fixed

- **NATIVE RUNTIME HYDRATION TIMEOUT (#3977, fixes #3968):** Increase the postinstall hydration timeout from 15 to 120 seconds, report timeout and nested failure context with redacted URLs, add `omx native-runtime hydrate` for foreground retries, and update the affected `omx doctor` hint. This addresses the hydration-timeout/abort path without claiming to eliminate unrelated causes of provider unavailability.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.21.43...v0.21.44

## [0.21.43] - 2026-10-30

Patch release corrects `omx doctor` guidance for unavailable native process identity: `omx update` repairs the native runtime cache; `omx setup` is no longer suggested as a cache repair. The session-pointer recovery note remains (7 commits, 12 files, +173/−37; PRs #3967, #3969–#3972). See [release notes](docs/release-notes-0.21.43.md) for the compare-range inventory, validation, and known gaps.

### Fixed

- **PROCESS IDENTITY DOCTOR GUIDANCE:** Remove `omx setup` from the native process identity recovery hint; `omx update` hydrates the release-asset runtime cache, while session pointer recovery remains available without the native runtime (#3971). This corrects the remedy text and does not establish a root cause for the separate provider-unavailable report in #3968.

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.21.42...v0.21.43

## [0.21.42] - 2026-10-30

Patch release makes Team and tmux status inspection read-only and improves native Codex goal reconciliation (8 commits, 30 files, +867/−116; PRs #3959–#3964).

### Fixed

- **READ-ONLY TEAM AND TMUX STATUS:** `omx team status` no longer runs monitor maintenance, writes state, or recovers claims; it remains usable with a read-only OMX root. When the team name is omitted, status resolves only a unique current-leader match. `omx tmux-hook status` reports missing configuration without initializing it (#3963).
- **NATIVE CODEX GOAL RESPONSES:** Normalize structured and serialized `get_goal` response envelopes, distinguish an unavailable native tool from database/schema/context errors, and permit truthful non-terminal blocked checkpoints when goal verification is unavailable without fabricating completion (#3964).
- **HISTORY MUTATION DETECTION:** Detect same-inode history content changes even when size and modification time are restored; do not publish the altered artifact (#3959).

### Test reliability

- Stabilize detached-launch and Windows platform fixtures, including per-fixture sidecar isolation (#3963).

Full inventory, compatibility notes, and verification: [release notes](docs/release-notes-0.21.42.md).

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.21.41...v0.21.42

## [0.21.41] - 2026-10-29

Patch release adds per-stage custom quality gates for deep-interview, Ralplan, and code review, plus same-mtime history-mutation detection (8 commits, 35 files, +1998/−84; PRs #3951–#3954, #3956, and #3958 plus release preparation).

### Added

- **CONFIGURABLE CUSTOM QUALITY GATES:** Configure additional skill-based reviewers in `.omx-config.json` under `qualityGates.deep-interview`, `qualityGates.ralplan`, and `qualityGates.code-review`. Plain skill names default to blocking; objects can select blocking/advisory mode and a model override. Configured reviewers supplement the built-in review flow; advisory results are recorded without blocking, and blocking Ralplan `reject`/`iterate` verdicts feed its revise loop (#3956; requested in #3955 by @iqdoctor).

### Fixed

- Include file change time when validating history artifacts during project-launch publication, so same-inode, same-size content mutations with a restored modification time are discarded (#3958).

### Documentation

- Align model-selection documentation with the implemented precedence rules (#3951).

Full inventory, compatibility notes, and verification: [release notes](docs/release-notes-0.21.41.md).

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.21.40...v0.21.41

## [0.21.40] - 2026-10-29

Patch release fixes managed Codex daemon ownership of the OMX session pointer and preserves interleaved tmux shim records (8 commits, 19 files, +777/−91; PRs #3941, #3943–#3945, and #3949 plus release preparation).

### Fixed

- **MANAGED CODEX SESSION POINTER OWNERSHIP:** Do not let a long-lived `codex app-server --managed-daemon` block OMX session resume or fresh launches; add fail-closed pointer recovery and doctor guidance while preserving protection for live interactive OMX owners (#3949; fixes #3946, reported by @nascyimento).

### Test reliability

- Preserve completed non-tail tmux shim records when command writes interleave, while still discarding an incomplete final segment (#3941).

Full inventory, compatibility notes, and verification: [release notes](docs/release-notes-0.21.40.md).

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.21.39...v0.21.40

## [0.21.39] - 2026-10-28

Patch release for GPT-6.1 Terra model catalog recognition and canonical detached-session state roots (7 commits, 25 files, +628/−99; PR #3931, #3933, and #3935–#3938 plus release preparation).

### Added

- **GPT-6.1 TERRA MODEL RECOGNITION:** recognize `gpt-6.1-terra` in the known Codex model catalog (#3933).

### Fixed

- **DETACHED SESSION STATE ROOTS:** publish the canonical state root in detached leader records so strict session reuse accepts aliased roots (#3935).

### Test reliability

- Isolate each test file's home directory, wait for VSCode log stream completion, and synchronize tmux/team fixture event boundaries (#3936–#3938).

Full inventory, compatibility notes, and verification: [release notes](docs/release-notes-0.21.39.md).

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.21.38...v0.21.39

## [0.21.38] - 2026-10-27

Patch release for setup refresh self-healing stale OMX-owned plugin hook trust keys (8 commits, 9 files, +279/−23; PR #3924 plus release-train PRs #3926–#3929).

### Fixed

- **PLUGIN HOOK TRUST REFRESH:** After a plugin cache rebuild, setup refresh retires stale trusted hashes from canonical OMX plugin-scoped Codex hook trust records instead of failing with `managed_trust_key_conflict`. Third-party and malformed trust state remains fail-closed (#3924; fixes #3918).

Full inventory, compatibility notes, and verification: [release notes](docs/release-notes-0.21.38.md).

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.21.37...v0.21.38

## [0.21.37] - 2026-10-27

Patch release for npm global-install ownership detection and clearer plugin-cache completion-marker diagnostics (source range: 10 commits, 11 files, +423/−58; PRs #3922 and #3923).

### Fixed

- **NPM GLOBAL OWNERSHIP:** Recognize npm-managed global installs when npm's configured global prefix differs from the active Node runtime path, while retaining fail-closed ownership validation (#3922; fixes #3920).
- **PLUGIN-CACHE DIAGNOSTICS:** Distinguish malformed completion markers, marker-version mismatches, and claim-digest mismatches in setup/doctor output. This changes diagnostics only; provenance semantics are unchanged (#3923; fixes #3921).

### Dependencies

- Update the MCP SDK runtime dependency to 1.32.2 (#3917).
- Update Biome to 2.6.2 as a development dependency (#3916).

Full inventory, compatibility notes, and verification: [release notes](docs/release-notes-0.21.37.md).

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.21.36...v0.21.37

## [0.21.36] - 2026-10-25

Patch release for native-hook CLI diagnostic log routing (5 commits, 12 files, +373/−32; PR #3909).

### Fixed

- **NATIVE HOOK LOGGING:** Route native-hook CLI error diagnostics through `omxLogsDir`, honoring `OMX_ROOT` (which takes precedence) or `OMX_STATE_ROOT` while preserving the project `.omx/logs` default when neither is set (#3909, @Yeachan-Heo; fixes #3908).

Full inventory, compatibility notes, and verification: [release notes](docs/release-notes-0.21.36.md).

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.21.35...v0.21.36

## [0.21.34] - 2026-10-24

Patch release for worker worktree shutdown preservation (1 commit, 7 files, +1413/−57; PR #3896).

### Fixed

- **SHUTDOWN RESILIENCE:** Preserve worker worktrees when shutdown cannot save work due to checkpointing failure, merge failure, or ignored files in the working directory. Shutdown failures no longer erase worker worktrees; recovery state is retained for retries. Submodule handling, report provenance, and partial pane/prompt cleanup proceed independently (#3896, @shenyankm; resolves #3897).

Full inventory, contributors, compatibility notes, and verification: [release notes](docs/release-notes-0.21.34.md).

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.21.33...v0.21.34

## [0.21.33] - 2026-10-23

Patch release for team dispatch finalization recovery (1 commit, 4 files, +251/−8; PR #3893).

### Fixed

- **CRASH RECOVERY:** Recover team dispatch finalizations from torn journal lines in `runtime-finalizations.jsonl`. After a crash mid-append, the journal could contain truncated JSON lines that blocked reconciliation and caused subsequent receipts to be lost. The fix adds tolerant parsing via `parseRuntimeFinalizationJournal()` to skip malformed lines and recover all valid commands, and uses newline-isolated appends to protect new entries from torn tails (#3893, @shenyankm).

Full inventory, contributors, compatibility notes, and verification: [release notes](docs/release-notes-0.21.33.md).

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.21.32...v0.21.33

## [0.21.32] - 2026-10-23

Patch release for setup scope validation regression fix (13 commits, 4 files, +664/−112; PR #3890).

### Fixed

- **REGRESSION FIX:** Canonicalize scope roots and fix symlink path comparison in `omx setup`, resolving a v0.21.31 regression that rejected valid destinations as "outside managed scope" when HOME/CODEX_HOME crosses a symlink (e.g., macOS /var -> /private/var; #3890, @gajae-gajae).
- Validate project .codex and OMX_ROOT dirs against their own roots, preventing rejection of valid nested configurations (#3890).
- Migrate legacy user-scope skill receipt during setup upgrade (#3890).
- Sanitize Windows cross-drive backup paths through unified helper (#3890).
- Detect dangling symlinks before canonicalization and refuse them with clear error messages (#3890).

Full inventory, contributors, compatibility notes, and verification: [release notes](docs/release-notes-0.21.32.md).

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.21.31...v0.21.32

## [0.21.31] - 2026-10-22

Patch release for setup symlink safety and dispatch read reliability (PRs #3881, #3883).

### Fixed

- Refuse symlinked managed destinations in `omx setup`, preventing unintended writes outside the repository when a committed `.gitignore` or prompt path is a symlink (#3881, @shenyankm).
- Unified setup symlink guard: single authoritative helper validates all managed scope writes before reading/comparing and before mkdir operations (#3887).
- Fix dispatch read failures by improving state machine transitions in delivery-recovery (#3883, @shenyankm).
- Correct test hook timing to run after mailbox discovery instead of before, ensuring comprehensive test coverage of dispatch race conditions (#3883, @shenyankm).

Full inventory, contributors, compatibility notes, and verification: [release notes](docs/release-notes-0.21.31.md).

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.21.30...v0.21.31

## [0.21.30] - 2026-10-22

Patch release for Team monitor-path dispatch serialization (4 commits, 10 files, +324/−78; PRs #3879, #3880, #3882).

### Fixed

- Extend monitor-path dispatch serialization to serialize wake acknowledgments, preventing premature wake closure in the monitor delivery path (#3879, @shenyankm).
- Fix race condition in monitor mailbox delivery where acknowledgements can race with dispatch requests, leaving messages undelivered (#3880, @shenyankm).
- Detect and skip stale monitor notifications after acknowledgement, proving the race condition is resolved across both primary and monitor paths (#3882, @shenyankm).

Full inventory, contributors, compatibility notes, and verification: [release notes](docs/release-notes-0.21.30.md).

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.21.29...v0.21.30

## [0.21.29] - 2026-10-22

Patch release for Team dispatch state recovery and Codex startup UI protection (1 commit, 16 files, +616/−68; PR #3876).

### Fixed

- Recover dispatch retry consistency by using durable JSON projections instead of in-memory state, preventing request duplication, coalescing, or loss during worker retirement (#3876, @shenyankm).
- Ensure mailbox wake acknowledgment only after all messages from that wake are complete, preventing premature wake closure that leaves messages undelivered (#3876, @shenyankm).
- Treat damaged or unreadable per-worker mailboxes as undeliverable instead of empty, preventing silent message loss and worker proliferation (#3876, @shenyankm).
- Prevent inbox/notification text from being injected into Codex startup or folder-trust screens, improving UI safety and startup flow clarity (#3876, @shenyankm).
- Improve readiness record accuracy by correctly identifying Codex startup and folder-trust screens instead of misidentifying them as ready prompts (#3876, @shenyankm).

Full inventory, contributors, compatibility notes, and verification: [release notes](docs/release-notes-0.21.29.md).

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.21.28...v0.21.29

## [0.21.28] - 2026-10-21

Patch release for JetBrains terminal trackpad scrolling diagnostic (1 commit, 3 files, +167/−0; PR #3873).

### Fixed

- Emit startup diagnostic naming the `omx --no-alt-screen` workaround for JetBrains terminals, where trackpad scrolling causes the input field to be populated with previous prompts instead of scrolling output. The diagnostic now covers both direct (non-tmux) launches and hotswap launches (#3873, fixes #3872; credit @BohdanLavrinenko for the report).

Full inventory, contributors, compatibility notes, and verification: [release notes](docs/release-notes-0.21.28.md).

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.21.27...v0.21.28

## [0.21.27] - 2026-10-21

Patch release for subagents tri-state resume_agent availability (3 commits, 10 files, +317/−30; PRs #3867, #3868).

### Fixed

- Cover hosts without `resume_agent` in SessionStart reopen guidance, providing accurate fallback instructions when the tool is absent instead of treating absence as unknown tool state (#3867).
- Implement tri-state `resume_agent` availability (available / absent / unknown) and wire it through the native hook contract, enabling recovery guidance to distinguish between unsupported hosts and transient unavailability (#3868, follows #3866).

Full inventory, contributors, compatibility notes, and verification: [release notes](docs/release-notes-0.21.27.md).

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.21.26...v0.21.27

## [0.21.26] - 2026-10-20

Patch release for team dispatch state isolation and dependency updates (7 commits, 19 files, +722/−269; PRs #3859, #3862, #3863).

### Fixed

- Isolate degraded dispatch state from runtime projections in team delivery, preventing stale state from contaminating recovery paths and ensuring fresh ledger reads across retries (#3862, @shenyankm).

### Performance

- Load the dispatch identity ledger once per merge instead of per recovery attempt, reducing redundant reads and improving team mailbox efficiency (#3863, @Yeachan-Heo).

### Maintenance

- Bump zod from 4.6.5 to 4.6.7 for dependency currency (#3859, @dependabot).

Full inventory, contributors, compatibility notes, and verification: [release notes](docs/release-notes-0.21.26.md).

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.21.25...v0.21.26

## [0.21.25] - 2026-10-20

Patch release for team mailbox isolation hardening (2 commits, 3 files, +205/−4; PR #3857).

### Fixed

- Fail closed on unconfirmed mailbox creation in team delivery, rejecting runtime state, persistence, timeout, and invalid acknowledgement failures instead of publishing a successful JSON-only mailbox creation. Reconciles partially persisted creation events before assigning another ID and deduplicates against the same verified projection across refresh races (#3857, @shenyankm, @gajae-gajae).

Full inventory, contributors, compatibility notes, and verification: [release notes](docs/release-notes-0.21.25.md).

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.21.24...v0.21.25

## [0.21.24] - 2026-10-20

Patch release for setup plugin-cache repair hardening (9 commits, 5 files, +365/−28; PRs #3851, #3852, #3853, #3854).

### Fixed

- Require `removalSafe` field validation in dry-run repair and fail closed when safety cannot be verified. The repair command no longer recommends removal when eligibility cannot be determined (#3851, @Yeachan-Heo).
- Derive `removalSafe` only from verified managed+unpinned repair eligibility, preventing false-safe recommendations for live-pinned or unverified caches (#3853, @Yeachan-Heo).
- Keep identical caches unchanged in repair dry-runs, returning `unchanged` status to mirror actual repair behavior and improve test predictability (#3854, @Yeachan-Heo).

### Tests

- Add comprehensive removalSafe field tests for late-pin scenarios, validating hardening logic against edge cases in pinned-cache handling (#3849, @Yeachan-Heo).

### Maintenance

- Ignore gjc runtime session state in .gitignore to reduce noise in untracked-file listings (#3852, @Yeachan-Heo).

Full inventory, contributors, compatibility notes, and verification: [release notes](docs/release-notes-0.21.24.md).

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.21.23...v0.21.24

## [0.21.23] - 2026-10-19

Patch release for evidence requirements in generated team tasks and non-directory plugin cache recovery guidance (5 commits, 14 files, +914/−58; PRs #3840, #3846).

### Fixed

- Require evidence for generated coding tasks in team decomposition, respecting explicit role DAG flags and treating unknown roles conservatively. Task decomposition now preserves analysis context while enforcing completion gates for implementation requests (#3840, @shenyankm).
- Extend `omx setup --plugin --repair-plugin-cache` guidance to cover non-directory entries (symlinks and other non-directory types) alongside pinned snapshots, emitting fail-closed recommendations when safe recovery cannot be determined (#3846, @Yeachan-Heo).

Full inventory, contributors, compatibility notes, and verification: [release notes](docs/release-notes-0.21.23.md).

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.21.22...v0.21.23

## [0.21.22] - 2026-10-19

Patch release for fail-closed cache recovery guidance in setup repair (3 commits, 13 files, +178/−28; PR #3842). Also includes doc corrections for v0.21.21 release stats.

### Fixed

- Fix `omx setup --repair-plugin-cache` to avoid recommending users delete plugin snapshots pinned by live Codex sessions or non-directory symlink entries. The repair now emits fail-closed guidance instead of suggesting blind removal (#3842, @gajae-gajae).

### Documentation

- Correct v0.21.21 release range stats from (10 files, +190/−128) to accurate (7 files, +174/−104).

Full inventory, contributors, compatibility notes, and verification: [release notes](docs/release-notes-0.21.22.md).

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.21.21...v0.21.22

## [0.21.21] - 2026-10-19

Patch release for Windows shim path generation on POSIX systems, stale-launcher warning diagnostics, team worker readiness enforcement, and dynamic version handling in tests (5 commits, 7 files, +174/−104; PRs #3833, #3835, #3837).

### Fixed

- Fix path generation for Windows shims on POSIX systems to use host paths instead of stray backslash-prefixed paths, preventing unintended `\tmp\…` entries from filesystem writes in setup/uninstall/codex-hooks (#3833, @Yeachan-Heo).
- Enforce the configured readiness deadline (`OMX_TEAM_READY_TIMEOUT_MS`) on the final readiness poll, preventing team worker readiness from reporting ready after the timeout expires. Incompatibility markers remain fail-closed (#3835, @Yeachan-Heo).
- Restore test coverage and split stale-launcher diagnostic messaging by provenance reason (missing-launcher vs. incompatible provenance), improving diagnostic specificity (#3837, @Yeachan-Heo).
- Replace hardcoded version literals in tests with dynamic version reading from package.json to prevent test failures on future version bumps (test fix for #3839, @gajae-gajae).

Full inventory, contributors, compatibility notes, and verification: [release notes](docs/release-notes-0.21.21.md).

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.21.20...v0.21.21

## [0.21.20] - 2026-10-19

Patch release for team worker readiness deadline enforcement during final poll (2 commits, 8 files, +110/−18; PR #3835).

### Fixed

- Enforce the configured readiness deadline (`OMX_TEAM_READY_TIMEOUT_MS`) on the final readiness poll, preventing team worker readiness from reporting ready after the timeout expires. Incompatibility markers remain fail-closed (#3835, follow-up to #3829/#3832; @Yeachan-Heo).

Full inventory, contributors, compatibility notes, and verification: [release notes](docs/release-notes-0.21.20.md).

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.21.19...v0.21.20

## [0.21.19] - 2026-10-19

Patch release for agent model configuration and third-party provider fixes with correctness improvements for profile-scoped model resolution and provider classification (19 commits, 16 files, +925/−41; PRs #3824, #3825, #3827, #3828, #3829, #3831, #3832).

### Fixed

- Don't bake `exactModel` pins for third-party provider agents, so providers can rotate models and agents remain resolvable (#3824, fixes #3823, reported by @hetingyi; implemented by @Yeachan-Heo).
- Align `omx doctor` spark-lane model check with runtime-inherited agent models, eliminating false "stale install" positives on valid configurations (#3825, fixes #3822, reported by @hetingyi; implemented by @Yeachan-Heo).
- Honor profile-scoped model overrides and guidance in agent runtime config (#3827, @Yeachan-Heo).
- Resolve the active profile model before root fallbacks, keep exact pins when built-in providers omit models, and avoid claiming fallback models for provider-only configs (#3831, @Yeachan-Heo).
- Normalize provider IDs consistently to preserve case sensitivity in generated configs while applying the same classification for exact pins and metadata (#3832, @Yeachan-Heo).
- Bound the final readiness poll to the configured timeout to prevent startup blocking when the remaining budget is exhausted (#3832, @Yeachan-Heo).

### Maintenance

- Make MDM-marker readiness termination deterministic by removing timing-sensitive sleeps for adaptive backoff (#3828, @Yeachan-Heo).
- Always take a final readiness poll before the readiness deadline (#3829, @Yeachan-Heo).

Full inventory, contributors, compatibility notes, and verification: [release notes](docs/release-notes-0.21.19.md).

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.21.18...v0.21.19

## [0.21.18] - 2026-10-17

Patch release for the frozen range `v0.21.17..8edbeb8686a9f7288b45f03d8f553a72216832f1` (2 commits, 4 files, +358/−27; PR #3819).

### Fixed

- Bound managed hook-trust marker ranges and deduplicate repeated fences so foreign approved hook trust remains intact while tampered managed hashes remain fail-closed (#3819, reported in #3818 by @hetingyi; implemented by @Yeachan-Heo).

Full inventory, contributors, compatibility notes, and verification: [release notes](docs/release-notes-0.21.18.md).

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.21.17...v0.21.18

## [0.21.17] - 2026-10-17

## [0.21.16] - 2026-10-16

Patch release for the frozen range `v0.21.15..00d06af4cac8663f409e66576f1719da28199ff0` (43 commits, 15 files, +6,158/−267; PRs #3792 and #3813).

### Fixed

- Pin live Codex sessions to the plugin-cache snapshots they use and preserve live-pinned snapshots during cache recovery; provide scoped repair for verified, managed, unpinned snapshots (#3792, fixing #3790; implemented by @Yeachan-Heo and reported by @spicysharkco).

### Integration

- Back-merge v0.21.15 from main into dev to preserve main ancestry (#3813, authored by @Yeachan-Heo).

Full inventory, contributors, compatibility notes, and verification: [release notes](docs/release-notes-0.21.16.md).

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.21.15...v0.21.16

## [0.21.15] - 2026-10-16

Patch release for the frozen range `v0.21.14..38bbaab4c818cadcfe2b69de22c52cf56e670ca0` (6 commits, 39 files, +2,199/−152; PRs #3798, #3806, #3807, #3808, #3809, and #3811).

### Fixed

- Record native `SubagentStop` completion events and route nested native subagent lifecycles through tracked parents, preventing completed children from being left without completion records (#3798, #3809; authored by @shenyankm and @Yeachan-Heo).
- Bound startup Wiki context and suppress memory already present in session instructions, avoiding duplicate or oversized startup context (#3808, authored by @shenyankm).

### Maintenance

- Make collector latency assertions deterministic by injecting a clock and removing timing-sensitive sleeps (#3811, authored by @Yeachan-Heo).

### Integration

- Back-merge v0.21.14 into dev and restore the normal main-to-dev ancestry after the squash merge (#3806, #3807; authored by @Yeachan-Heo).

Full inventory, contributors, compatibility notes, and verification: [release notes](docs/release-notes-0.21.15.md) and [release readiness](docs/qa/release-readiness-0.21.15.md).

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.21.14...v0.21.15

## [0.21.14] - 2026-10-15

Patch release for the frozen range `v0.21.13..7fd6e95a839c0c0c14de67a7bc976c4d9134b923` (3 commits, 9 files, +1,480/−71; PRs #3793 and #3803).

### Added

- Add `omx session timeline <session-id>` to reconstruct tool execution, turn boundaries, and context compactions from active or archived transcripts, with tool diagnostics including observed durations, exit codes, failures, and incomplete calls (#3793, authored by @hiSandog).

### Integration

- Back-merge the v0.21.13 release into dev (#3803, authored by @Yeachan-Heo).

Full inventory, contributors, compatibility notes, and verification: [release notes](docs/release-notes-0.21.14.md) and [release readiness](docs/qa/release-readiness-0.21.14.md).

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.21.13...v0.21.14

## [0.21.13] - 2026-10-15

Patch release for the frozen range `v0.21.12..51fa7eed6877b91706629174a2deeff83d1ce08f` (6 commits, 10 files, +576/−52; PRs #3787, #3795, #3796).

### Fixed

- Bound HUD reconciliation processes spawned by hooks with a timeout, so hung children cannot block later reconciliation (#3787, fixes #3785; authored by @Yeachan-Heo).

### Maintenance

- Update `serde_json` from 1.0.151 to 1.0.154 (#3795, @dependabot).
- Update `@types/node` from 26.6.4 to 26.6.5 (#3796, @dependabot).

Full inventory, contributors, compatibility notes, and verification: [release notes](docs/release-notes-0.21.13.md) and [release readiness](docs/qa/release-readiness-0.21.13.md).

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.21.12...v0.21.13

## [0.21.12] - 2026-10-15

Patch release for the frozen range `v0.21.11..6937884f4d09a485d5b4f16498517bcd05384e06` (6 commits, 15 files, +998/−19; PRs #3786, #3788, #3789, #3791, #3794, #3797).

### Highlights

- Require claim-bound completion evidence before implementation tasks marked `requires_code_change: true` can complete (#3797, authored by @shenyankm). Existing clients completing these tasks must provide a report and structured verification summary.
- Keep HUD branch labels cached until HEAD, refs, or git config changes, and bound watcher repair children so a hung reconcile cannot block later repairs (#3791, #3786; authored by @spicysharkco).

### Maintenance

- Update `@modelcontextprotocol/sdk` from 1.32.0 to 1.32.1 (#3794, @dependabot).
- Make the HUD watcher resize and real-tmux test fixtures hermetic (#3788, #3789; authored by @spicysharkco).

Full inventory, contributors, compatibility notes, and verification: [release notes](docs/release-notes-0.21.12.md) and [release readiness](docs/qa/release-readiness-0.21.12.md).

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.21.11...v0.21.12

## [0.21.11] - 2026-10-13

Patch release for `v0.21.10..7e0b5f2330b9d85c5fdb9709ec0104e099836f4c` (3 commits, 2 files, +68/−5, PR #3781, fixes #3779).

### Fixed

- Stop writing inherited `model_provider` defaults into native agent TOMLs. Provider changes in `config.toml` now take effect without `omx setup --force`, while explicit per-agent model overrides remain supported (#3781, fixes #3779; authored by @Yeachan-Heo, co-authored by @gaebal-gajae).

Full inventory, contributors, compatibility notes, and verification: [release notes](docs/release-notes-0.21.11.md) and [release readiness](docs/qa/release-readiness-0.21.11.md).

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.21.10...v0.21.11

## [0.21.10] - 2026-10-12

Patch release for `v0.21.9..72fee0236cf8a4b45e6dd9b3d826871f402b84ae` (16 commits, 15 files, +1067/−82, PRs #3765/#3768/#3771/#3772/#3774/#3775/#3777, linked issues #3655/#3766/#3776).

### Highlights

- TOML configuration merge robustness: multi-line arrays in the `[tui]` configuration section are now correctly preserved during config merge operations, preventing loss of array elements and enabling complex TUI customization without manual repair (#3777, fixes #3776).
- Astra-defaults evaluation infrastructure: the astra-defaults RunRecord collector gains base URL support for flexible test fixture hosting and implements repository cloning with fixture context, enabling live cost and quality evaluation across model configurations. Collector is now hermetic with bounded Codex v0.162+ JSON-line parsing and includes CI integration (#3655, #3765, #3768, #3772).
- npm registry-visibility diagnostics: registry-visibility checks now include extended timeout windows and improved diagnostics to surface transient publication issues earlier and support troubleshooting of npm registry visibility failures in CI pipelines (#3771).

### Added

- Astra-defaults collector base URL support and repository cloning with fixture context (#3765, #3772).
- npm registry-visibility check extended timeout and improved diagnostics (#3771).

### Fixed

- Preserve multi-line arrays in TOML `[tui]` configuration sections during merge operations (#3777, fixes #3776).
- Harden astra-defaults collector for hermetic operation with correct handling of Codex v0.162+ JSON-line output format (#3772, #3774).
- astra-defaults eval test failures and add to CI (#3768, fixes #3766).

### Maintenance

- astra-defaults evaluation results recorded for live-suite baseline (#3775).

Full inventory, contributors, compatibility notes, and verification: [release notes](docs/release-notes-0.21.10.md) and [release readiness](docs/qa/release-readiness-0.21.10.md).

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.21.9...v0.21.10

## [0.21.9] - 2026-10-12

Patch release for `v0.21.8..e4653cd8e115f923014be72cf0f7fb6645384246` (10 commits, 24 files, +1693/−96, PRs #3751/#3753/#3754/#3755/#3757/#3760/#3761/#3762/#3763/#3764, linked issues #3655/#3729).

### Highlights

- Session token usage: `omx session usage` summarizes cumulative per-session token counters from local Codex rollout logs, with filtering, sorting, and JSON output (#3760, authored by @hiSandog).
- Native subagent lifecycle evidence: a native subagent's Stop event now records bounded completion evidence (`completed_at`, `completion_source: native_stop_event`) in subagent tracking for doctor diagnostics (#3761, fixes #3729).
- Astra-defaults evaluation: a RunRecord collector and `collect-astra-defaults` script gather live evaluation-suite records, with GPT-6 Sol control, GPT-6.1 Sol candidate, and Luna-uniform comparison configs (#3764, part of #3655; no evaluation results are published in this release).

### Added

- `omx session usage` command and `docs/session-usage.md` (#3760, authored by @hiSandog).
- Live evaluation RunRecord collector for the astra-defaults suite (#3764).

### Fixed

- Record typed completion evidence for native subagent Stop events in subagent tracking (#3761, fixes #3729).

### Maintenance

- Dependencies: `libc` 0.2.190 (#3751), `@biomejs/biome` 2.5.15 (#3753), `@types/node` 26.6.4 (#3754), `@modelcontextprotocol/sdk` 1.32.0 (#3755), `tar-stream` 3.2.2 / `@types/tar-stream` 3.1.5 (#3757).
- #3762 (synthetic evaluation records presented as #3655 results) was reverted by #3763; net zero change.

Full inventory, contributors, compatibility notes, and verification: [release notes](docs/release-notes-0.21.9.md) and [release readiness](docs/qa/release-readiness-0.21.9.md).

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.21.8...v0.21.9

## [0.21.8] - 2026-10-06

### Highlights

- Windows binary path compatibility: platform-specific `.exe` suffix is now correctly applied to omx-runtime binary paths on Windows, resolving resolution failures (#3736, #3737).
- Session management robustness: thread identity resolution for native `$ralplan --advisory` is improved with dedicated `readPayloadSessionId` helper (#3740, #3741); `writeAtomic` Windows EPERM errors are handled correctly (#3744, #3746).
- Legacy configuration support: support for legacy v0.21.6 AGENTS.md backup paths is restored via git rev-parse (#3739, #3742).
- Session export capability: local sessions can now be exported as Markdown or JSON format (#3745, authored by @hiSandog).
- Diagnostic improvements: warning messages for non-OMX Codex sessions are clarified (#3747, #3749).

### Fixed

- Windows path handling: apply platform-specific `.exe` suffix to omx-runtime binary paths (#3736, #3737); handle `writeAtomic` Windows EPERM errors correctly by using `syncRegularFile` (#3744, #3746).
- Session management: resolve native `$ralplan --advisory` thread identity from `session_id` when hook payload carries no thread field (#3740, #3741).
- Legacy backup support: support legacy v0.21.6 AGENTS.md backup path via git rev-parse (#3739, #3742); resolve absolute `--git-path` in linked worktrees; prefer team-state backup over legacy git-dir backup when both exist.
- Diagnostic output: clarify warning message for non-OMX Codex sessions to avoid confusion about session authority and management state (#3747, #3749).

### Added

- Session export: export local sessions as Markdown or JSON format for integration with external systems and documentation (#3745, authored by @hiSandog).

Full inventory, contributors, compatibility notes, and verification: [release notes](docs/release-notes-0.21.8.md) and [release readiness](docs/qa/release-readiness-0.21.8.md).

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.21.7...v0.21.8

## [0.21.7] - 2026-10-01

### Highlights

- Expand GPT-6 model recognition: support GPT-6 Sol and Luna, and add gpt-6.1-sol to model catalogs (#3701, #3716).
- Resolve plugin skill contract resolution, template provenance, and hook trust preservation: fix plugin-skill links in snapshot context, validate templates/AGENTS.md in cache provenance, and preserve foreign hook trust during legacy migration (#3707, #3708, #3704).
- Fix HUD idle CPU storm and correctness: reconcile hook metadata atomicity, stop noisy reconcile failures, and align native fixtures with authority frames (#3706, #3711).

### Fixed

- Plugin integrity and template validation: validate templates directory structure and AGENTS.md in plugin cache provenance checks (#3707); fix plugin skill contract links to resolve inside the plugin snapshot (#3708); preserve foreign hook trust during legacy hook migration (#3704).
- Team runtime robustness: make queued leader notices safe after shutdown (#3692); keep non-Team guidance available when Team is disabled (#3699, #3700); Team worker instructions are written to a per-worker file passed via `OMX_MODEL_INSTRUCTIONS_FILE`, so they are no longer committed into the leader's `AGENTS.md` (#3717, #3718); `omx setup` no longer writes Codex's removed `features.child_agents_md` flag and strips existing copies (#3719, #3720).
- HUD and tmux correctness: keep hook metadata atomic and verify idle CPU (#3706); stop idle reconciliation CPU storm (#3706); fix tmux question probe error handling (#3711); align native hook fixtures with authority frames (#3706); distinguish matching-but-unverified selectors in identity-indeterminate bindings (#3725, #3726); include stderr summary and exit status in detached leader failure reports (#3723, #3727).
- Doctor and notifications: show resolved config path when missing (#3693); strip OSC terminal escapes in notifications (#3694); clarify fresh config doctor evidence (#3691).
- Session management: native `$ralplan --advisory` resolves thread identity from `session_id` when the hook payload carries no thread field (#3721, #3722); deliver exec follow-ups in session-scoped Stop path (#3724, #3728); omx exec --help no longer attempts session establishment with an active owner (#3731, #3732); add 'ultragoal' to supported state read modes (#3733, #3734).
- Configuration: preserve hashes in quoted TOML values (#3712).

### Maintenance

- Refresh dependency locks: `zod` 4.6.5, `@biomejs/biome` 2.5.14, `@types/node` 26.6.3, `@modelcontextprotocol/sdk` 1.30.1 (#3696, #3697, #3698, #3713, #3714).

Full inventory, contributors, compatibility notes, and verification: [release notes](docs/release-notes-0.21.7.md) and [release readiness](docs/qa/release-readiness-0.21.7.md).

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.21.6...v0.21.7

## [0.21.6] - 2026-09-21

### Highlights

- Ship a reusable default-model cost/quality evaluation suite with deterministic stage-transition records, supplied-record reporting, and documented declaration/validation limits (#3663, #3665, #3666, #3667).
- Make the tmux HUD lifecycle self-terminating and leak-free: skip stale Team leader panes during reconciliation, stop orphan watchers and noisy reconcile failures, and close the HUD when its tmux leader pane exits (#3660, #3683, #3685).
- Correct AGENTS scope handling: stop duplicating durable AGENTS into session instructions and preserve global AGENTS in project-scoped launches (#3678, #3684).

### Fixed

- Harden auth storage, TOML boundaries, PATH resolution, and stderr redaction (#3662); stop oversized stderr suppression from eating the next record (#3676).
- Survive Windows `EPERM` fsync during Team startup (#3661) and skip non-directory entries when draining Team dispatch (#3680).
- Strip complete ANSI CSI sequences in notifications (#3668).

### Maintenance

- Keep ordinary requests out of optional workflow machinery (#3648) and remove confirmed unused internal exports without new machinery (#3649).
- Close remaining 0.21 capability-parity documentation gaps (#3634).
- Refresh dependency locks: `zod` 4.6.2, `@biomejs/biome` 2.5.13, `@types/node` 26.5.1 (#3673, #3674, #3675).

Full inventory, contributors, compatibility notes, and verification: [release notes](docs/release-notes-0.21.6.md) and [release readiness](docs/qa/release-readiness-0.21.6.md).

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.21.5...v0.21.6

## [0.21.5] - 2026-09-10

### Highlights

- Show active Team identity and per-worker progress in the tmux HUD, preserving narrow layouts, selected runtime roots, leader space, and exact resize ownership (#3644).
- Align plugin-hook diagnostics/setup/uninstall with current Codex capabilities; preserve explicit reasoning effort and verify the real packed hook lifecycle against Codex 0.153.4 (#3627, #3631, #3632, #3650).
- Allow ordinary native implementation/reporting under inherited permissions and remove active guidance handoffs to retired workflows (#3637, #3647).

### Fixed

- Keep project runtime-home credentials ephemeral and export child-safe CODEX_HOME for Team workers (#3633).
- Make Team startup preflight side-effect free and actionable (#3643); restore portable session recovery and hydrated native runtime lookup (#3638, #3639).
- Respect TOML array-of-tables boundaries (#3645) and POSIX PATH edge cases in command discovery (#3644).
- Fix a real bootstrap-sentinel ABA race in canonical mode-binding lease acquisition, found via post-merge concurrency stress testing; serialize the full lease lifecycle with a new descriptor-bound native OS advisory mutex (#3650, #3652).
- Correct cross-platform dogfood fixtures without skipping adversarial identity, trust, or no-follow checks; preserve literal tmux receipt hashes and close retained fixture handles (#3650).

### Maintenance

- Refresh dependency locks (#3640, #3641, #3642), add MIT LICENSE, and measure maintenance growth without additional runtime machinery (#3646).
- Reconcile published main documentation/history before freezing the new release range (#3651).

Full inventory, contributors, compatibility notes, and verification: [release notes](docs/release-notes-0.21.5.md) and [release readiness](docs/qa/release-readiness-0.21.5.md).

**Full Changelog**: https://github.com/Yeachan-Heo/oh-my-codex/compare/v0.21.4...v0.21.5

## [0.21.4] - 2026-09-06

Patch release for the frozen range `v0.21.3..b08eceeecc7a7379f041ceca51260f073d8a95bb` (3 commits, 35 changed files, +364/−195; PRs #3615/#3618/#3622).

### Changed

- **Astra defaults across OMX agent tiers** — leaders, specialists, standard and fast agents, low-complexity workers, Team children, exact planning/research roles, new-agent configuration, subscription defaults, and SparkShell summaries now default to `gpt-6-astra`. Explicit model configuration, profiles, per-agent overrides, CLI/environment selections, provider-specific names, and established reasoning-effort defaults remain authoritative (#3622).

### Documentation

- **Agent catalog and workflow alignment** — the generated catalog now exposes only active/internal roles as directly invocable, documents merged and deprecated role replacements, and aligns the primary workflow wording with `$deep-interview` → `$ralplan` → `$ultragoal`; `$team` remains conditional parallel execution (#3618).

### Compatibility

- Patch release with no intentional breaking CLI or package-layout changes. The Astra defaults apply only when no explicit model choice already exists.
- **Known gap:** #3623 remains open, separately owned, unmerged, and outside this release. On Codex CLI 0.153.4, doctor/setup still use the removed `plugin_hooks` feature flag for plugin-hook inference and generated configuration, causing misleading diagnostics and obsolete config. Native `hooks/list` recognized the installed plugin hooks in the report, so a runtime hook outage has not been demonstrated.

### Release train

- #3615 advanced synchronized package/plugin/Cargo development metadata to 0.21.4 after v0.21.3. It is included in the compare inventory but is not a separate user-facing headline.

## [0.21.3] - 2026-09-03

Patch release for `v0.21.2..3902573ef309e54534d7388579f2a7243ca7f465` (15 commits, 20 changed files, +1,285/−101, PRs #3604/#3605/#3606/#3608/#3610/#3612, linked issues #3609/#3611).

### Fixed

- **Duplicate Team wakes** — Team no longer re-wakes on already-terminal projections; terminal projections are retired instead of lingering (#3608).
- **Long responses lost from tmux scrollback** — the detached leader scrollback clamp was 500 lines, so long sessions discarded multi-line assistant responses from the pane while the session still held them (`/copy` returned the full text). The clamp is now 5000 lines with an `OMX_TMUX_HISTORY_LIMIT` override, range 500–200000, unparseable values falling back to the default (#3612, fixes #3611).

### Documentation

- **Composer drift triage and scrollback semantics** — `docs/troubleshooting.md` gains the prompt-drift symptom entry with the measured repro matrix and `tmux resize-pane` recovery, plus the note that `history-limit` is fixed at pane creation (#3610, documents #3609).

### Dependencies

- `@types/node` 26.2.0 → 26.4.0 (#3606), `zod` 4.4.3 → 4.5.2 (#3605), `@biomejs/biome` 2.5.10 → 2.5.11 (#3604).

## [0.21.2] - 2026-09-01

Patch release for `v0.21.1..04533ebfc887643586e37180ec3270473948115a` (11 commits, 29 files, +1,245/−10).

### Added

- **Optional GitGuardex HUD finish progress** — live review/autofix progress with project-root configuration, bounded stream discovery, and animation that advances at the one-second HUD watch cadence (#3601).
- **Bahasa Indonesia README** — Indonesian translation with synchronized localized language navigation (#3599).

### Fixed

- **macOS arm64 `omx-runtime` hydration** — global install/reinstall and immediate/deferred script-suppressed updates hydrate the verified versioned native cache, with bounded non-fatal network waits (#3602).

## [0.21.1] - 2026-08-31

Patch release for `v0.21.0..abf2393af1e1f9355adfe43166432462a86d2e54` (125 commits, 116 changed files, +23,996/−1,141, 28 commit-subject references plus linked issues #3587/#3589).

### Added

- **Ralplan Advisory / Contract A** — cooperative Planner → Architect → Critic planning evidence without granting execution authority, installing a global tool fence, suppressing unrelated workflows, or automatically handing off to implementation (#3594).

### Changed

- **Trusted release publication** — tag publication is bound to `main` ancestry and exact SHA, native release assets are verified, npm uses trusted publishing, and the retired manual token path is unavailable (#3552, #3566, #3570, #3571, #3572).
- **Canonical state and process ownership** — state leases, locks, session pointers, and recovery distinguish exact process incarnations and preserve Windows/macOS durability and path semantics.

### Fixed

- **Detached HUD and session lifecycle** — exact owner-pane cleanup, refresh rendering, split and non-split tmux layout reconciliation, stable hook cleanup identity, and contention re-arming (#3577, #3578, #3584, #3587, #3588, #3595).
- **Team legacy HUD startup** — recognizes and safely removes both same-session-only and leader-only legacy HUD panes before topology freeze (#3597).
- **Plugin/cache/launcher provenance** — symlink, namespace, and stale launcher confusion fail closed (#3558, #3561).
- **Runtime and configuration reliability** — Ralph native-app deadlock recovery, SparkShell tail-line validation, empty hooks-state recovery, and generated configuration trust checks (#3589, #3590, #3592).

## [0.21.0] - 2026-08-22

Minor release for the exact 99-commit range `v0.20.5..0f2bbb704b83f94a69622b1915f555498e0dd283` (310 files, +31,779/−69,216). This is the post-epic consolidation train: deprecated skills are removed with migration stubs, hard workflow gates are replaced by advisory guidance, state becomes a single-source-of-truth with a read-only MCP surface, and `omx autopilot` returns as the canonical staged orchestrator. Consumers invoking removed skills or MCP writer tools receive explicit migration errors — this is an intentional breaking change with migration paths.

### Removed

- **Deprecated skills and prompts** — 25 removed skills now fail fast through a uniform sunset-stub resolver with direct replacements: `$ralph` → `$ultragoal` (`omx ralph` CLI and persistence runtime unaffected), `$ultrawork`/`$ecomode`/`$swarm` → `$team`, `$prometheus-strict` → `$plan`, `$review`/`$security-review` → `$code-review`, `$ask-claude`/`$ask-gemini` → `$ask`, `$deepsearch` → `$analyze`, `$frontend-ui-ux` → `$design`, `$visual-verdict`/`$web-clone` → `$visual-ralph`, `$help` → `$omx-setup`; `$tdd`, `$note`, `$trace`, and `$build-fix` removed without a direct replacement. Prompts `prometheus-strict-metis`, `momus`, `oracle`, `scholastic`, and `sisyphus-lite` and their agents are deregistered (#3506, #3502, #3508).
- **MCP state writer tools** — `state_write` and `state_clear` are removed from the MCP surface and now return explicit deprecation errors; durable writes route exclusively through the CLI/programmatic state operations (#3507, #3498).
- **Hard workflow gates** — the Autopilot/Ralplan consensus-receipt gate and the planning-gate requirement are removed; workflow transitions no longer require a host-issued consensus receipt (#3492).
- **Merged-away execution loops** — the standalone autopilot/pipeline loops are merged into the unified planning/execution surfaces (#3502, #3508).

### Added

- **`omx autopilot` canonical orchestrator** — first-class CLI command restoring the staged `$deep-interview` → `$ralplan` → `$ultragoal` orchestration as the canonical chain (#3518, #3517).
- **Ultragoal ordinary/strict modes** — the completion cohort gate is advisory in ordinary mode and strict in strict mode (#3500, #3505).
- **Upgrade fixture and drift tests** — a 0.20.x → 0.21 upgrade fixture plus generator `--check` surfaces are promoted into `npm test` (#3509).
- **Setup flags** — `--disable-hooks` (disable only OMX-owned hook registrations, preserving foreign hooks) and `omx doctor --repair-state` (archive stale state projections under `.omx/archive/`) (#3497, #3507).

### Changed

- **State single source of truth** — a sole-writer state model with read-only MCP projection, shared handoff-carrier invariants for every writer, explicit stale-projection retirement, and fail-closed handling of corrupt or laundered carriers (#3507, #3498 follow-ups).
- **Hooks simplified; PreToolUse advisory-only** — conductor PreToolUse write guards are replaced by advisory guidance with Codex App capability warnings (#3497, #3492).
- **Prompt architecture slimmed** — invariants are centralized and the prompt surface reduced (#3513).
- **Bounded plugin lifecycle** — plugin snapshots are bounded with a hook escape hatch, unpinned historical snapshots retired, and deprecated-skill retirement keyed to install badges (#3499, #3512).
- **Team worker provenance** — team workers on external OMX state roots are authorized through evidence-returning provenance verification shared by the native hook and `omx doctor --team` (#3537).
- **Session pointer authority split** — read semantics and write authority are separated on platforms without process-birth evidence; identity-indeterminate live pointers count as occupied evidence but never grant write authority, with bounded unproven-pointer adoption and verified-dead pointer quarantine (#3527, #3541, #3528).
- **Dependencies** — `@biomejs/biome` 2.5.6→2.5.8 (#3532) and `@types/node` 26.1.2→26.2.0 (#3485).

### Fixed

- **Detached `--madmax` root identity on macOS** — path-alias canonicalization, post-create root re-resolution, and path-alias-insensitive launch-context keys; regression-locked by #3550/#3551.
- **Detached tmux owner race** — post-tag owner mutation is retried under an unchanged authority fence (#3540, #3541).
- **macOS arm64 runtime hydration** — `omx-runtime` hydrates and is discovered on arm64 npm installs (#3519, #3520).
- **URL reader false truncation** — content at an exact size limit is no longer reported truncated (#3546).
- **Notification durations** — zero and invalid durations are handled (#3544).
- **Worker triggers** — submitted with tmux named `Enter` instead of raw `C-m`, with Claude 2.1.x prompt detection (#3531).
- **Team scale-down claim boundary** — synchronization coverage made load-tolerant (#3548, #3549).
- **Guarded tmux split receipts** — format-string injection is rejected (#3489).
- **Ralplan → Ultragoal handoff** — reachable via user-authorized execution handoff (#3463, #3483).
- **Conductor delegation lanes** — unblocked under typed, positively-supported native spawn surfaces (#3482).
- **HUD Fish parsing** — tmux parsing no longer breaks on Fish `export` (#3480).
- **Version display** — `OMX_VERSION_REVISION` takes precedence over `OMX_GIT_REVISION` (#3417).
- **Canonical contracts** — workflow and hook recovery contracts aligned (#3514, #3486).
## [0.20.5] - 2026-08-10

Patch release for the exact 68-commit range `v0.20.4..13c08f84cb6c27750b8f5c4a4d5105faad074196`. No intentional breaking CLI or package-layout changes.

### Fixed

- **Darwin detached finalization** — bind readiness and metadata to live launch authority, tear down exact HUD/leader panes, and return control only after finalization (#3472).
- **Session and hook authority** — finalize exact indeterminate bindings, revalidate directory capabilities, expose trusted lock diagnostics, silence indeterminate Stop handling, and prevent authorization-failure reinjection (#3416, #3421, #3471, #3472).
- **Ralplan lifecycle and diagnostics** — preserve preflight state, report detected versions structurally, clear stale owner state, permit typed consensus delegation, and recognize Codex 0.148 alpha versions (#3450, #3455, #3456, #3473).
- **Windows/setup durability** — tolerate directory `fsync` and mode-synthesis platform differences while preserving user launch preferences and project scope (#3448, #3449, #3467, #3468).
- **Team/tmux boundaries** — explain foreign pane topology and preserve source-authority separator argv boundaries (#3434, #3460).
- **Plugin/runtime packaging** — make packed runtime/cwd checks deterministic, bind detached state to launch context, and validate native process identity readiness (#3395, #3436, #3454, #3461, #3470).

### Changed

- Updated `windows-sys` from 0.59 to 0.61.2, `tar-stream` from 2.2.0 to 3.2.0, `@types/tar-stream` from 2.2.3 to 3.1.4, `@biomejs/biome` from 2.5.4 to 2.5.6, and `@types/node` from 26.1.1 to 26.1.2 (#3429–#3432).

## [0.20.4] - 2026-07-28

Patch release for the reliability, workflow-safety, and native-hook trust work in `v0.20.3..73cb50c125c11aca0654b8841e690f011eb5f43f`, plus one additive, backward-compatible feature. No intentional breaking CLI or package-layout changes.

### Added

- **Herdr lifecycle/status bridge** — opt-in Herdr lifecycle and status bridge (Phase 1) provides an external adaptation surface (#3241, #3242).

### Fixed

- **Autopilot host-receipt preflight** — fresh default Autopilot now fails before deep-interview and Architect/Critic review work when the official host consensus receipt verifier is deterministically unavailable, while preserving the exact fail-closed blocker, direct/manual Ralplan diagnostics, active-session resumability, and ADR 3194/3212 authority boundaries (#3270).
- **Native cache integrity boundary** — managed cache binaries without their `.sha256` sidecar are rejected; checksum verification establishes integrity, not a signature. On a retained hydration lock, confirm that no OMX hydration process is active for that cache key, remove only that named lock manually, then retry. SparkShell warns and falls back to raw command execution without summary support when its native sidecar is unavailable or GLIBC-incompatible. Binary and checksum sidecars are published as two files and are not an atomic pair; the lock protocol provides process-crash-safe, fail-closed publication, with manual retained-lock remediation, rather than recovery from a process crash (#3285).
- **Dead session-pointer lock recovery** — canonical session-pointer locks are recovered when positively dead, with identity-revalidated, no-clobber reversible claims; recovery checkpoints are resumable, swapped claims preserved, failed claims rolled back, and recovery directories atomically quarantined (#3261, #3262; issue #3256).
- **Team startup rollback and pane authority** — startup cleanup is bound to exact owned panes and split-proof reconciliation, pinned against ambiguous worker/HUD cleanup and PID reuse (#3265; #3231, #3228, #3229, #3230; issue #3224).
- **Team fail-closed on managed Codex bypass** — managed bypass rejection is enforced fail-closed when Codex bypass is rejected under managed mode (#3232).
- **Resumed session cancel ownership** — cancel ownership is reconciled for resumed sessions, preserving proven-session scoping (#3280, #3290, #3214).
- **Root session self-reopen prevention** — root sessions are prevented from self-reopening (#3284, #3289).
- **Native hook trust and path canonicalization** — exact absolute package CLI status is trusted (#3333; issues #3320, #3322, #3323, #3325, #3321, #3327), conductor mutation roots are canonicalized, macOS policy paths and temporary fixture roots are canonicalized, and planning state transport guards are repaired (#3343, #3344, #3348, #3349, #3350, #3351, #3352, #3353).
- **Identity-indeterminate pointer recovery** — bounded exact-match recovery resolves identity-indeterminate session pointers (#3324, #3332).
- **Ultragoal goal-status and state binding** — native Codex goal blocked status is preserved (#3301, #3305), aggregate goals are bound to canonical state paths (#3294, #3297), aggregate completion is persisted on ordinary final checkpoint (#3295), and finite Codex goal tools are authorized under Main-root Conductor (#3300, #3304).
- **State authoritative root and alias resolution** — verified native session aliases are resolved (#3308, #3160), and durable state commits are revalidated against exact stale session bindings (#3272, #3298).
- **Deep-interview cancel and self-lock** — the deep-interview omx cancel hook is made hook-owned (#3293, #3299), and the PreToolUse self-lock is fixed (#3240).
- **HUD teardown and resize guards** — detached HUD is torn down on child exit (#3267), and deferred HUD resize sinks are guarded in command-list context (#3292, #3296).
- **Native Stop hook bounds** — sloppy fallback Stop audit is bounded and session-scoped (#3347), native Stop hook pointer loops are bounded (#3238), paused Stop guidance is bounded (#3237), and unmatched native Stop is silenced (#3254).
- **Native sidecar and collaboration authority** — native sidecar session authority is scoped during pointer conflicts (#3244), live session pointers are prevented from native-start replacement (#3235), collaboration tool names are canonicalized (#3264), and collaboration.send_message is scoped out of native-child orchestration deny (#3317).
- **Standalone Conductor activation guard** — standalone Ultragoal Conductor activation with no reachable owner is refused (#3311, #3312).
- **Unauthoritative plan bootstrap rejection** — unauthoritative Ultragoal bootstrap publication is rejected (#3326).
- **Read-only discovery misclassification** — omx/gjc read-only discovery is no longer misclassified as writes (#3313, #3314, #3318).
- **Auth metadata validation and credential switch** — metadata is validated before credential switch (#3276).
- **Oversized native hook stdin** — oversized native hook stdin is drained (#3273).
- **Nonexistent native assignment guidance** — nonexistent native assignment guidance is removed (#3346).
- **Windows session owner PID** — Windows native hook session owner PID is resolved (#3260).
- **Bun install ownership** — Bun install ownership is preserved during update (#3259).
- **tmux separator argv boundaries** — tmux separator argv boundaries are preserved (#3258).
- **Ralplan preflight guidance** — Ralplan preflight guidance is scoped (#3255).

## [0.20.3] - 2026-07-19

Patch release for the reliability and workflow-safety work in `v0.20.2..f967cfed64ec57614af136f75d7cb81509808f7e`, plus one additive, backward-compatible feature. No intentional breaking CLI or package-layout changes.

### Added

- **Max per-agent reasoning effort** — per-agent reasoning effort can be capped through the team model contract (#3143).

### Fixed

- **Team exact live-pane authority** — Team validates exact live tmux panes before applying explicit lifecycle effects, binds pane ownership through startup, scaling, rollback, recovery, and teardown, makes membership and scaling transactions durable and failure-atomic, and binds notify dispatch to the owning worker pane pid (#3153; issue #3121).
- **Ralplan review integrity** — Ralplan requires strict direct review order (#3186), fails closed without documented leader proof (#3196; issue #3194), attests the reconciled leader in `PreToolUse` to close the live-exec regression (#3187; issue #3181), and resolves the App leader-proof regression by parsing collaboration results structurally (#3218; issue #3204).

> **Current status / supersession (ADR 3212):** Local leader attestation and adapted role intent no longer authorize. Typed routing/tracker evidence are lifecycle/diagnostic only. On `role_routing_unavailable` adapted Ralplan authority attempts, installed role-intent/preflight fails closed with `unsupported_documented_leader_proof`. Consensus is unavailable with `documented_host_consensus_receipt_unavailable` absent an official host receipt.

- **Team mailbox and session recovery** — mailbox wakeups are coalesced and every wake is acknowledged (#3217; issue #3195), and exact session pointer lock recovery is added (#3215; issue #3203).
- **Native hook write identity** — native child write identity is hardened across the native hook, code-intel, and wiki MCP surfaces (#3135; issue #3127).
- **Configuration trust tables** — the config generator reconciles duplicate project trust tables idempotently (#3201; issue #3199).
- **Plugin hook responses** — the plugin native hook returns structured responses for oversized tool-hook payloads (#3211).
- **Windows durability** — regular-file `fsync` `EPERM` is tolerated on Windows across hooks, uninstall, and the native hook (#3191).
- **CLI documentation** — isolated standard launches are documented in the CLI and README (#3192).

### Release collateral

- `1c007fff`, `122b0cba`, `fb13a6db`, and `0a7baa81` are v0.20.2 post-publish evidence corrections carried forward; they are release-collateral inventory only.
- `4b557d13` began 0.20.3 development and synchronized version metadata; it is release preparation, not a product headline.

### PRs

- #3135, #3143, #3153, #3186, #3187, #3191, #3192, #3196, #3201, #3211, #3215, #3217, #3218. Associated issues #3121, #3127, #3181, #3194, #3195, #3199, #3203, and #3204 are not additional PRs.

### Verification

- Pre-tag gate requirements and receipt locations are declared in `docs/qa/release-readiness-0.20.3.md`. This changelog asserts no CI run, tag, GitHub release, or npm publication result beyond what that record documents.

## [0.20.2] - 2026-07-16

Patch release for the reliability and workflow-safety work in `v0.20.1..f5e4753135ebc86342e7353300ac3ec5d9ae3d8d`. No intentional breaking CLI or package-layout changes.

### Fixed

- **Authenticated Ralplan bootstrap** — a fresh authenticated App leader can create a Ralplan role intent in-turn, with durable leader attestation, atomic single-flight intent recording, recovery, and fail-closed subagent/provenance checks (#3184; issue #3181).
- **Native subagents and hooks** — App `spawn_agent` uses a surface-aware role contract; adapted role routing is transactionally bound to tracker evidence and markers, including crash recovery and cross-process lock-artifact cleanup (#3152, #3166; issue #3118). Recognized native subagents can stop without an unwanted automatic nudge (#3180).

> **Current status / supersession (ADR 3212; applies to the authority claims above):** Local leader attestation and adapted role intent no longer authorize. Typed routing/tracker evidence are lifecycle/diagnostic only. On `role_routing_unavailable` adapted Ralplan authority attempts, installed role-intent/preflight fails closed with `unsupported_documented_leader_proof`. Consensus is unavailable with `documented_host_consensus_receipt_unavailable` absent an official host receipt.
- **Workflow activation and terminal state** — workflow activation requires an explicit prompt-leading invocation, avoiding quoted, negated, documented, or malformed mentions (#3140; issue #3133); authenticated deep-interview terminal writes are accepted (#3179; issue #3177).
- **Session, state, and notification isolation** — prompt session provenance is isolated across concurrent chats (#3168), fallback notification delivery is deduplicated across processes (#3165; issue #3162), canonical Ralplan session ownership rejects ambiguous aliases (#3158), and foreign stale workflow-transition mirrors are ignored (#3172).
- **Setup and runtime environment** — setup persists an explicit root-local `AGENTS.md` merge policy across refreshes while retaining absence semantics and transient `--force` behavior (#3164; issue #3163); explicit Team worker policy is validated before tmux startup (#3136); detached panes retain their tmux-owned terminal environment (#3183; issue #3175); BOM-prefixed state input files are accepted (#3169).
- **Hook-coordinate ownership** — setup, refresh, doctor, and uninstall preserve foreign Codex hook coordinates rather than claiming or removing them (#3151).

### Changed

- Updated `actions/setup-node` from 6 to 7 (#3154), TypeScript from 6.0.3 to 7.0.2 (#3155), `@types/node` from 26.1.0 to 26.1.1 (#3156), and `@biomejs/biome` from 2.5.2 to 2.5.3 (#3157).

### Release collateral

- #3129 reconciled 0.20.1 post-publish evidence. Its direct branch commit (`c628486896ffa8b9188335b91a76192571e32c9d`) and merge commit (`fce27bfd6c17c7665a6f1505b6b8384cc2c8edd5`) are release-collateral inventory only.
- `29bdeb5c5670c133d9f2feda7512ee01e80a63d5` began 0.20.2 development and synchronized version metadata; it is release preparation, not a product headline.

### PRs

- #3129, #3136, #3140, #3151, #3152, #3154, #3155, #3156, #3157, #3158, #3164, #3165, #3166, #3168, #3169, #3172, #3179, #3180, #3183, #3184. Associated issues #3118, #3133, #3162, #3163, #3175, #3177, and #3181 are not additional PRs.

### Verification

- Pre-tag gate requirements and receipt locations are declared in `docs/qa/release-readiness-0.20.2.md`. This changelog asserts no local gate, review, CI run, tag, GitHub release, or npm publication result.

## [0.20.1] - 2026-07-12

Patch release for the reliability fixes in `v0.20.0..9eadab9f191103177fb3eac1b237188ada1f503c`. No intentional breaking CLI or package-layout changes.

### Fixed

- **CRLF AGENTS markers** — generated `AGENTS.md` marker insertion preserves CRLF line endings (#3107).
- **Ralplan drafts** — the native planning-write boundary permits normalized direct-child Markdown artifacts under `.omx/drafts/` while retaining its fail-closed protections (#3110).
- **Fresh configuration ownership** — setup no longer seeds legacy multi-agent or context-window defaults, preserving user-owned configuration and native role routing (#3111, #3115).
- **Stop hook protocol** — Stop responses no longer emit unsupported top-level fields and remain schema-safe (#3114).
- **Delegated child provenance** — the Conductor guard accepts trusted delegated collaboration children while continuing to protect leader and planning-boundary cases (#3117; issue #3116).
- **Native delegation and Bash targets** — native delegation detection distinguishes incomplete capability inventories, and quoted Bash argument values no longer masquerade as write redirects (#3120; issue #3119).

### Release collateral

- `f644d2cd3ae98587942aa94f0030f083ea0bb10f` and `5d43a5bf6f008de17f9425bee4495c457c60b96a` are prior-release documentation corrections carried forward from 0.20.0 collateral; they are not 0.20.1 product-fix headlines.

### PRs

- #3107, #3110, #3111, #3114, #3115, #3117, #3120. Issues #3116 and #3119 are associated issues, not additional PRs.

### Verification

- Pre-tag requirements, evidence schema, and pending external evidence are declared in `docs/qa/release-readiness-0.20.1.md`; this changelog records no test, CI, tag, or publication result.
## [0.20.0] - 2026-07-10

Minor release migrating the entire model contract to OpenAI's GPT-5.6 generation (publicly released 2026-07-09), plus the accumulated dev-branch fixes and features merged since `0.19.1`.

### Added

- **Capabilities lockfile preflight** — new `omx capabilities lock`/`check` CLI providing a manual capabilities-lockfile preflight (#3087).
- **GPT-5.6 model aliases** — `gpt-5.6-terra`, `gpt-5.6-luna`, `gpt-5.6-sol` recognized as known Codex model aliases (#3104).
- **Canonical worktree tool context** — shared CodeGraph/worktree tool-context resolution (#3102).
- **Persisted subagents reopen on SessionStart** (#3099).

### Changed

- **Model contract migrated to GPT-5.6 (Sol/Terra/Luna)** — frontier default `gpt-5.5` -> `gpt-5.6-sol`, standard `gpt-5.4-mini` -> `gpt-5.6-terra`, spark `gpt-5.3-codex-spark` -> `gpt-5.6-luna` across runtime defaults, agent definitions, Rust crates (sparkshell/explore/api), docs, prompts, skills, plugin mirror, and test fixtures.
- **Role allocation on the new lanes** — planner/architect pinned to exact `gpt-5.6-sol` (medium/xhigh reasoning), researcher pinned to exact `gpt-5.6-terra`; standard worker/review roles use `gpt-5.6-terra`; fast/low-complexity roles and team low-complexity workers use `gpt-5.6-luna`.
- **Exact-model composition seam retargeted** — `EXACT_GPT_5_4_MINI_MODEL` renamed to `EXACT_GPT_5_6_TERRA_MODEL`; guidance keys off the trimmed final resolved model with exact case-sensitive equality and now takes precedence over role `exactModel` pins.
- **Setup legacy upgrade set widened** — setup offers prompt-gated upgrades from both `gpt-5.3-codex` and `gpt-5.5` to `gpt-5.6-sol`; declined and non-interactive runs preserve the existing model.
- **Autopilot cheap-lane classifier** — canonical `gpt-5.6-terra` and `gpt-5.6-luna` are classified as cheap ahead of the generic heuristic, so Terra mains route heavy planning to the dedicated planner.
- **Project setup defaults to plugin mode with plugin cache** (#3085); plugin hooks are gated to omx-launched sessions (#3086); resume plugin preflight is opt-in (#3088).

### Fixed

- **Team delegation child-model fallback** resolves through `getTeamChildModel()` (honors `OMX_TEAM_CHILD_MODEL`) instead of a hardcoded seam constant.
- **Doctor Spark source labeling** reports `.omx-config.json env` and `.omx-config.json models.team_low_complexity` accurately instead of misattributing sources.
- **Conductor deadlock without native subagents prevented** (#3079); resume `--sort updated` preserves transcript mtimes (#3080); plugin Stop hook accepts last-line JSON after launcher noise (#3082).
- **Deep-interview state hardening** — runtime state allowlist (#3091) and terminal-state normalization (#3092).
- **Ralplan/Ultragoal handoff fixes** — approval handoff and lane reuse (#3094), ralplan-handoff goal derivation guard (#3097), structured ultragoal steering cleanup (#3100).

### PRs

- #3079, #3080, #3082, #3085, #3086, #3087, #3088, #3091, #3092, #3094, #3097, #3099, #3100, #3102, #3104

## [0.19.1] - 2026-07-08

Patch release after `0.19.0` focused on Ultragoal/Ralplan terminal-state reliability, direct Team state roots, mission queue execution, and dependency hygiene.

### Added

- Mission queue runner MVP (#3063).

### Fixed

- Repair Ultragoal conductor provenance and task-scoped aggregate completion state (#3074, #3072).
- Handle invalid mission summary JSON (#3070).
- Fix Ralplan terminalization tracker lag and terminal Stop cache loops (#3068, #3058).
- Fix state roots for direct Team state directory usage (#3062).

### Changed

- Refresh @types/node to 26.1.0 and @biomejs/biome to 2.5.2 (#3065, #3066).
- Avoid stale catalog counts in the contributing guide (#3069).

### PRs

- #3058, #3062, #3063, #3065, #3066, #3068, #3069, #3070, #3072, #3074

### Verification

- Dev CI is green for `59a9cb80`; release workflow evidence is appended after tag publication.


## [0.19.0] - 2026-07-04

Reliability and safety-hardening train after `0.18.17`: planning-gate and handoff-artifact execution transports are locked down, the conductor contract and typed subagent/lane provenance are hardened, Ralplan consensus/terminal-state handling is tightened, madmax worktree and resume paths are fixed, and a long-standing parallel-test flake in the Rust suite is eliminated. The CLI/package/plugin contract is preserved.

### Changed

- **Planning and handoff execution transports are locked down** — `.omx/tmp` planning artifacts, same-command handoff artifact scripts, and planning-guard Python/read-only-Bash writes can no longer be used as execution transports, while legitimate deep-interview→ralplan artifact handoff is still allowed.
- **Conductor and typed-lane contracts are hardened** — conductor contract, typed subagent provenance, typed-lane fences, shell-guard target parsing, and the conductor reuse ledger reduce unsafe or ambiguous delegation.

### Fixed

- **Test flakiness eliminated** — the Rust sparkshell test helper `unique_temp_dir()` now uses a per-process monotonic counter so parallel same-process tests can no longer collide on a shared temp state root, fixing intermittent `json_mode_reports_failed_worker_status` failures.
- **Ralplan consensus and terminal state are safer** — consensus review evidence, terminal closeout state writes, and heredoc redirect scanning are hardened against stale or unsafe writes.
- **Autopilot and madmax paths are sturdier** — Autopilot ralplan handoff, madmax worktree runtime roots, and madmax resume plugin cache preflight are corrected.
- **HUD Ultragoal status is accurate** — superseded Ultragoal goals render correctly in the HUD.

### PRs

- #3056, #3055, #3054, #3051, #3050, #3048, #3047, #3046, #3045, #3042, #3040, #3038, #3037, #3035, #3032, #3031, #3030, #3025, #3022, #3018

### Verification

- Release readiness evidence is tracked in `docs/qa/release-readiness-0.19.0.md`.

## [0.18.17] - 2026-07-01

Patch release for the post-`0.18.16` runtime reliability train: Ultragoal null-goal recovery, MSYS/Windows Team startup handling, Ralplan terminal state, planning-gate write guards, and profile mention fallback behavior are tightened while preserving the existing CLI/package contract.

### Changed

- **Planning and conductor guardrails are stricter** — planning-gate state-write guards and exact-role worker routing reduce stale or unsafe planning writes in long-running workflows.
- **Windows and MSYS workflow handling is sturdier** — psmux question rendering and Team worker startup paths are fixed for Windows/MSYS environments.

### Fixed

- **Ultragoal null-goal loops recover cleanly** — repeated `get_goal` null-result loops now have recovery behavior instead of leaving sessions stuck.
- **Ralplan terminal session state is safer** — Ralplan terminal state handling avoids stale or mismatched continuation state.
- **Stop keyword and profile mention edge cases are quieter** — path false positives and Discord mention fallback behavior are corrected.

### PRs

- #3020, #3017, #3015, #3014, #3012, #3011, #3009, #3008, #3006, #3004, #3003, #3000, #2999, #2998, #2997, #2996, #2991, #2990, #2989, #2987, #2986, #2985, #2982, #2981, #2979

### Verification

- Release readiness evidence is tracked in `docs/qa/release-readiness-0.18.17.md`.

## [0.18.16] - 2026-06-27

Patch release for the post-`0.18.15` diagnostics and stale-state hardening train: local session friction reporting is available, stale HUD/Ralph continuation state is guarded, and doctor artifact ownership warnings are safer.

### Changed

- **Local session friction reporting is available** — `omx session friction` can surface local run/session friction signals so resume and debugging workflows have more actionable history.

### Fixed

- **Stale HUD and Ralph continuation state is guarded** — HUD review status and Ralph Stop continuation handling avoid carrying stale review/stop signals across later workflow phases.
- **Doctor artifact ownership diagnostics are safer** — `omx doctor` detects root-owned repository artifacts more clearly without over-warning on normal local files.

### PRs

- #2975, #2973, #2972, #2970

### Verification

- Release readiness evidence is tracked in `docs/qa/release-readiness-0.18.16.md`.

## [0.18.15] - 2026-06-25

Patch release for the post-`0.18.14` goal/runtime reliability train: completed-goal cleanup, state-path handling, guided autoresearch intake, MCP parity coverage, and native-hook resilience were tightened before the `0.18.16` follow-up train.

### Fixed

- **Goal and hook cleanup is sturdier** — completed-goal cleanup and native-hook handling are hardened for follow-up workflow runs.
- **State path and autoresearch coverage is broader** — MCP state-path tests and guided autoresearch intake checks protect the release train.

### Verification

- `v0.18.15` was published from commit `e9e3bcc7` and superseded by the `0.18.16` release train.

## [0.18.14] - 2026-06-20

Patch release for the post-`0.18.13` reliability train: agent/model routing diagnostics are clearer, goal/planning workflows are safer, plugin and native-hook behavior is sturdier, HUD/Team/tmux edge cases are tightened, doctor catches root-owned repo artifacts, and resume search discovers madmax run histories.

### Changed

- **Agent/model routing is more transparent** — per-agent model overrides and launch diagnostics expose selected roles, tiers, and launch arguments without changing the default CLI/package contract.
- **Goal and planning workflow guidance is clearer** — completed Codex goal cleanup, Ralplan transition diagnostics, supervised Autopilot review rework, Beads metadata handling, and goal/skill docs reduce stale or ambiguous handoffs.
- **Doctor and resume discovery cover more local cases** — root-owned repo artifact detection and madmax run-history discovery improve troubleshooting and continuation.

### Fixed

- **Plugin, setup, and native hooks are safer** — plugin AGENTS policy blocks survive setup, dev plugin cache diagnostics are clearer, bundled skill agent tier references are present, native hooks succeed on null output, PreToolUse stdout/schema behavior is preserved, and Windows native hook command launching avoids shell wrapping.
- **HUD, Team, and tmux behavior is sturdier** — stale Autopilot HUD state, cramped guard rendering, standalone pane-scoped HUD state, paste-buffer cleanup, worker AGENTS guidance, and HUD pane ownership on shutdown are hardened.
- **Ralplan and Autopilot gates are fresher** — Ralplan consensus approval/freshness checks, guard/HUD phase authority, stale Autopilot stop state, and Ultragoal architecture invariant handling are tightened.

### PRs

- #2912, #2906, #2905, #2900, #2899, #2897, #2896, #2895, #2894, #2889, #2888, #2884, #2879, #2878, #2877, #2875, #2874, #2873, #2861, #2859, #2852, #2850, #2848, #2828

### Issues

- Held open PRs #2902, #2856, #2840, #2839, and #2838 are excluded from this release candidate unless already in `origin/dev`; prep confirmed they are open and `BEHIND` on base `dev`.

### Verification

- Release readiness evidence is tracked in `docs/qa/release-readiness-0.18.14.md`.

## [0.18.13] - 2026-06-17

Patch release for the post-`0.18.12` reliability train: project-scoped resume/search discovery is broader, setup and hook handling are safer, ralplan/autopilot consensus gates are fresher, CI/release infrastructure is sturdier, sidecar Team state roots align with runtime behavior, geobench documentation/schema fixes are captured, and release prep selects `0.18.13` rather than `0.19.0` after explicit no-breaking-change review.

### Changed

- **Project resume/search discovery is more complete** — project-scoped runtime Codex homes are included in `omx resume` and `omx session search`, with `--project` and `--codex-home` escape hatches documented for narrower or explicit lookup.
- **CI and release infrastructure is sturdier** — workflows move to GitHub-hosted runners where appropriate, dev-merge issue-close follow-up comments are best-effort, and the `0.18.12` promotion topology is accounted for before preparing `0.18.13`.
- **Geobench visibility is documented** — the curated geobench profile, visibility spec, romanization schema, and enriched profile schema are captured for repeatable benchmark configuration.

### Fixed

- **Setup, hooks, and transcript preservation are safer** — generated native-agent TOMLs preserve user customization, setup overwrite behavior is covered, hook JSON state compatibility is hardened, and project Codex transcripts survive cleanup.
- **Ralplan and Autopilot gates are fresher** — consensus freshness checks, tracker-backed native reviews, target-aware write detection, and Autopilot ralplan handoff validation are tightened.
- **Team sidecar state roots align with runtime behavior** — sidecar collection uses the Team runtime state root, reducing mismatched state inspection.

### PRs

- #2816, #2817, #2820, #2821, #2824, #2826, #2829, #2831, #2832, #2833, #2836, #2843, #2845, #2846

### Issues

- No open GitHub issues were present at release-scope review time; open PRs #2840, #2839, #2838, and draft #2828 were scoped as fix/docs/warning/safety follow-ups and did not change the `0.18.13` patch decision.

### Verification

- Release readiness evidence is tracked in `docs/qa/release-readiness-0.18.13.md`.

## [0.18.12] - 2026-06-12

Patch release for the post-`0.18.11` release-prep train: first-party MCP sibling detection is narrower, manual npm publishing is documented in CI, runtime/HUD/plugin/autopilot safeguards are tightened, Windows hook and state-input paths are safer, and release prep reconciles the main workflow history for `0.18.12`.

### Changed

- **Release and publication workflow is clearer** — manual npm publication workflow support and npm auth configuration are captured, while `0.18.12` release prep reconciles the main workflow history without tagging, merging main, or publishing locally.
- **Runtime and automation gates are stricter** — Autopilot final gates, best-practice-research read-only boundaries, ralplan consensus guards, and deep-interview patch artifact handling are hardened.
- **Plugin and generated guidance handling is safer** — persistent AGENTS guidance, plugin agent merge repair, developer-instruction prompt policy, setup plugin mode inference, and cleanup preservation are tightened.

### Fixed

- **Windows and CLI state paths are safer** — Windows hook shims preserve `Path`, emit `omx.cmd`, use absolute PowerShell hook paths, handle UTF-8 BOM for non-ASCII installs, and `omx state` gains a Windows-safe input surface.
- **HUD/session visibility is more reliable** — dev version labels, stale HUD cleanup, HUD owner matching, terminal skill-active visibility, cancel hook-visible run-dir state, and detached history pruning tolerate more edge cases.
- **MCP sibling detection is narrower** — post-traffic first-party MCP sibling capping avoids overmatching unrelated same-parent processes.

### PRs

- #2760, #2762, #2765, #2766, #2768, #2771, #2773, #2774, #2776, #2798, #2800, #2801, #2802, #2805, #2806, #2810, #2812

### Issues

- No open GitHub issues or open PRs were present at release prep time; release scope is represented by the merged PR and direct-commit inventory in the release notes.

### Verification

- Release readiness evidence is tracked in `docs/qa/release-readiness-0.18.12.md`.


## [0.18.11] - 2026-06-09

Patch release for the post-`0.18.10` cleanup train: the `omx explore` command surface is hard-deprecated, `omx doctor` gains Spark/model lane routing diagnostics, launch-time tmux HUD splitting is safer in cramped windows, and the catalog registers the wiki skill manifest entry.

### Changed

- **`omx explore` command surface is hard-deprecated** — the explore command surface is fully retired and remaining `omx explore` mentions are removed from global AGENTS guidance.
- **Catalog gains the wiki skill manifest entry** — the wiki skill manifest entry is registered so the skill is discoverable through the standard manifest surface.

### Fixed

- **`omx doctor` surfaces Spark/model lane routing** — doctor adds a Spark/model lane routing diagnostic so misrouted model lanes are visible during diagnosis.
- **Launch-time HUD is safer in cramped tmux windows** — the launch-time HUD split is skipped inside cramped existing tmux windows to avoid unusable pane splits during startup.

### PRs

- #2746, #2747, #2750, #2755, #2758

### Issues

- No separately closed GitHub issues were found for the `v0.18.10..HEAD` release range; the release scope is represented by the merged PR inventory above.

### Verification

- Release readiness evidence is tracked in `docs/qa/release-readiness-0.18.11.md`.

## [0.18.9] - 2026-06-03

Patch release for the post-`0.18.8` update/runtime reliability train: stable/dev update channels, source-install packaging, Windows npm fallback, project-local runtime state lookup, cmux/tmux question rendering, deep-interview visibility/grounding, Autopilot/Ultragoal/review gate clarity, HUD pane scoping, and CI/release evidence hardening.

### Changed

- **Update channels are clearer** — stable and dev update paths are explicit, dev-source updates produce installable package artifacts, and update behavior is safer across local checkouts.
- **Autopilot, review, and Ultragoal gates are clearer** — ralplan write guards are phase-aware, review subagent model/effort choices are respected, and Ultragoal HUD stays active until goals finish.
- **Release and CI evidence is tighter** — fork PR CI avoids self-hosted skips, self-hosted prerequisite install is hardened, and 0.18.8 release evidence cleanup is captured as internal release hygiene.

### Fixed

- **Question and deep-interview rendering is more robust** — `omx question` works under cmux/tmux shims via env prefix delivery, short panes keep deep-interview questions visible, and deep-interview handoffs are grounded in repo docs.
- **Project-local state lookup is safer** — boxed `OMX_ROOT` project memory lookup and project-local resume history listing preserve the intended project context during isolated launches.
- **HUD/update edge cases are covered** — repeated tmux HUD reconciliation stays scoped to the emitting pane, and Windows update global-root lookup falls back to `npm.cmd`.

### PRs

- #2713, #2711, #2710, #2709, #2708, #2706, #2704, #2703, #2702, #2699, #2697, #2693, #2691, #2690

### Issues

- No separately closed GitHub issues were found for the `v0.18.8..HEAD` release range; the release scope is represented by the merged PR inventory above.

### Verification

- Release readiness evidence is tracked in `docs/qa/release-readiness-0.18.9.md`.

## [0.18.8] - 2026-06-01

Patch release for the post-`0.18.7` runtime reliability train: HUD/session ownership under native session drift, Autopilot replay and context-snapshot hardening, plugin hook/cache correctness, Team startup/disablement safety, native subagent guidance, and release/CI evidence improvements.

### Changed

- **HUD ownership is more session-authoritative** — source-pane scoping, resize-hook scoping, native session-id drift preservation, prompt-revive dedupe, and deleted-cwd safeguards reduce duplicate or stale HUD panes.
- **Autopilot context and replay behavior is clearer** — terminal turn replay no longer reactivates completed Autopilot state, context snapshots are seeded/hardened, and task-seed provenance is documented.
- **Team/native-agent guidance is tighter** — Team mode can be disabled, tmux worktree startup compatibility is fixed, native executor lanes stay leaf-only, and default native subagent routing guidance is corrected.
- **Release and CI lanes are more explicit** — self-hosted Linux runner selection and GJC evidence lane optimization reduce avoidable broad CI churn.

### Fixed

- **Plugin hook cache and mirror behavior is safer** — stale hook cache refresh, setup-mode preservation, oversized Stop semantics, JSON fallback, and plugin hook metadata verification are protected.
- **HUD edge cases are covered** — fallback authority respawn storms, escaped tmux separators, legacy focused panes, native session drift, and doctor panes for deleted cwd are handled.
- **State and operator help improved** — state operation help and UltraQA temporary harness guidance are updated.

### PRs

- #2686, #2685, #2684, #2677, #2676, #2675, #2672, #2657, #2652, #2671, #2664, #2660, #2670, #2667, #2666, #2661, #2665, #2656, #2654, #2655, #2651, #2643, #2650, #2649, #2648, #2642, #2636, #2646, #2640, #2596

### Issues

- No separately closed GitHub issues were found for the `v0.18.7..HEAD` release range; the release scope is represented by the merged PR inventory above.

### Verification

- Release readiness evidence is tracked in `docs/qa/release-readiness-0.18.8.md`.

## [0.18.7] - 2026-05-29

Patch release for the post-`0.18.6` runtime reliability train: duplicate HUD and question-renderer pane prevention, HUD ownership preservation across native tmux session replacement, Stop-hook duplicate suppression safety, Autopilot/ralplan gate hardening, Hermes MCP pane routing, and Team coordination protocol updates.

### Changed

- **HUD ownership is more durable** — native session replacement preserves HUD ownership metadata, attached tmux HUD rendering stays singleton, and HUD watch remains bound to its live tmux cwd.
- **Planning and automation gates are stricter** — ralplan remains a planning-only boundary, Autopilot completion requires gate evidence, and command-style Autopilot invocations route through the intended path.
- **Team coordination is documented and typed** — lightweight team coordination protocol docs, state, and tests landed for the worker runtime surface.

### Fixed

- **Duplicate HUD panes are prevented** — standalone HUD restore and attached tmux rendering reuse existing same-owner panes instead of spawning duplicates.
- **Duplicate question/Stop UI paths are safer** — question renderer panes close after answers, duplicate renderer panes are prevented, and duplicate worker Stop nudges preserve recovery evidence.
- **Hermes MCP and detached tmux behavior are safer** — Hermes MCP tmux bridge pane routing is fixed and detached tmux history growth is constrained.
- **Gitignore handling is protected** — effective gitignore regression coverage was added for release-critical file discovery.

### PRs

- #2571, #2573, #2574, #2583, #2593, #2594, #2595, #2605, #2608, #2609, #2611

### Issues

- No separately closed GitHub issues were found for the `v0.18.6..HEAD` release range; the release scope is represented by the merged PR inventory above.

### Verification

- Release readiness evidence is tracked in `docs/qa/release-readiness-0.18.7.md`.

## [0.18.6] - 2026-05-27

Patch release for the post-`0.18.5` Ultragoal/HUD rendering follow-up: adaptive HUD line budgets, tmux pane sizing from the same render policy, clearer current-Ultragoal accenting, ANSI-safe truncation, and watch-mode row-budget protection.

### Changed

- **Ultragoal HUD line budget is adaptive** — ordinary sessions keep the compact default while active Ultragoal state can use up to three bounded lines.
- **HUD pane sizing follows render policy** — tmux reconcile/resize behavior now shares the Ultragoal-aware line-budget helper used by rendering.
- **Current Ultragoal context is clearer** — the active goal uses a distinct magenta accent and compact output omits lower-priority next-goal text.

### Fixed

- **ANSI truncation is safer** — constrained-width truncation preserves ANSI styling.
- **Watch-mode output respects the row budget** — watch rendering avoids adding an extra terminal row.

### PRs

- #2555

### Issues

- No separately closed GitHub issues were found for the `v0.18.5..HEAD` release range; the release scope is represented by the merged PR inventory above.

### Verification

- Release readiness evidence is tracked in `docs/qa/release-readiness-0.18.6.md`.

## [0.18.5] - 2026-05-27

Patch release for the post-`0.18.4` Ultragoal/HUD operator-experience train: clearer Ultragoal status when Codex goal storage is unavailable, more readable and compact HUD summaries, duplicate HUD pane prevention, safer `omx question`/Autopilot user-decision handling, narrower doctor warnings, and mandatory independent final review evidence for Ultragoal completion.

### Changed

- **Ultragoal final review evidence is stricter** — final aggregate completion now requires independent code-reviewer and architect evidence before the Codex goal can be marked complete.
- **Ultragoal HUD summaries are more useful** — HUD output is compact, avoids duplicate combined-state summaries, and can show next active/pending Ultragoal items instead of only the current line.
- **Autopilot preserves operator decisions** — deep-interview question handling keeps explicit user decisions intact while waiting through `omx question`.

### Fixed

- **Ultragoal status handles unavailable Codex goal storage** — goal DB unavailability is reported as recovery evidence instead of confusing completion state.
- **HUD pane ownership converges cleanly** — Team/Ultragoal HUD panes no longer duplicate, and convergence still works when pane environment variables are absent.
- **Doctor shared-skill warnings are narrower** — doctor avoids noisy shared skill-root warnings outside the relevant ownership boundary.

### PRs

- #2531, #2532, #2535, #2539, #2544, #2545, #2546, #2549, #2553, #2554

### Issues

- No separately closed GitHub issues were found for the `v0.18.4..HEAD` release range; the release scope is represented by the merged PR inventory above.

### Verification

- Release readiness evidence is tracked in `docs/qa/release-readiness-0.18.5.md`.

## [0.18.4] - 2026-05-26

Patch release for the post-`0.18.3` runtime-safety train: Ultragoal recovery, deprecated explore guidance, Team/HUD ownership fixes, plugin native-agent setup reliability, project-local trust sync, Autopilot question waiting, and ralplan reviewer-contract hardening.

### Changed

- **Explore is formally deprecated** — runtime guidance no longer recommends `omx explore` for new repository lookup work, while leaving compatibility behavior available for legacy callers.
- **Ralplan reviewer contracts are tighter** — reviewer subagents now receive narrower instructions so consensus handoffs stay grounded and do not overstep execution authority.

### Fixed

- **Ultragoal recovery is safer** — plain-label checklist sections are ignored, and completed aggregate goals no longer trigger unrecoverable Stop recovery loops.
- **Autopilot waits for operator answers** — deep-interview question flow can now block on `omx question` instead of racing ahead.
- **Team and HUD ownership is cleaner** — worker UserPromptSubmit no longer owns leader HUD reconciliation, and duplicate HUD pane spawn convergence is fixed.
- **Plugin/native-agent setup is more reliable** — doctor now surfaces missing reviewer roles, plugin native-agent role setup CI is fixed, and plugin-only obsolete native agents are preserved.
- **Project-local trust sync relaunches safely** — Codex config trust sync no longer corrupts config during relaunch.

### PRs

- #2499, #2501, #2502, #2504, #2507, #2508, #2515, #2519, #2521, #2522, #2524, #2525

### Verification

- Release readiness evidence is tracked in `docs/qa/release-readiness-0.18.4.md`.

## [0.18.3] - 2026-05-25

Patch release for the post-`0.18.2` reliability and operator-experience train: HUD/tmux lifecycle cleanup, Team diff gutter preservation, auth slot hot-swap support, visible explore prompt syntax guidance, deep-interview runtime config overrides, stricter `plan_then_execute` handoff authority, plugin-owned hook preservation, and the Scholastic ontology reviewer agent.

### Added

- **Scholastic ontology reviewer** — adds a first-class Scholastic reviewer agent across definitions, native config, catalog, plugin metadata, and docs.
- **Skills/agents bloat audit collateral** — records the inventory and connectivity roadmap for future consolidation work.

### Changed

- **Deep-interview runtime configuration** — supports `deepInterview` runtime config overrides and mirrors the guidance through canonical and plugin skill surfaces.
- **Auth slot hot-swap support** — includes the auth slot hot-swap wrapper from the final `dev` delta.
- **Explore prompt syntax visibility** — keeps prompt syntax visible in runtime guidance.
- **Handoff authority is stricter** — `plan_then_execute` downstream authority is enforced as a binding gate for deep-interview/ralplan handoffs.

### Fixed

- **HUD lifecycle and ownership** — coalesces launch HUD panes by leader, preserves session id and owner env during reconcile, reaps dead-leader HUD panes, and reuses the existing HUD during UserPromptSubmit revive.
- **Team diff readability** — preserves diff gutters on wrapped multi-line hunks.
- **Plugin hook ownership** — respects plugin-owned hooks without overwriting user/plugin surfaces during setup/update paths.

### PRs

- #2474, #2476, #2477, #2478, #2481, #2482, #2483, #2484, #2485, #2486, #2487, #2488, #2489, #2491, #2492, #2493, #2494, #2495

### Verification

- Release readiness evidence is tracked in `docs/qa/release-readiness-0.18.3.md`.
- Accepted residual risk: one `cargo test` assertion in `omx-explore` process-group timeout cleanup was waived by release-owner direction for this cut.

## [0.18.2] - 2026-05-23

Patch release for the closed post-`0.18.1` issue train. This release promotes the `dev` fixes for every currently closed, completed GitHub issue opened after `v0.18.1`, plus the Prometheus Strict planner surface and Ultragoal HUD progress display that also merged during the compare range.

### Added

- **Prometheus Strict recipe workflow** — restores a recipe-only interview-driven planner surface with `omx question` routing, native agent definitions, catalog entries, mirrored plugin skill files, and dogfood documentation (#2415, #2437).
- **Ultragoal HUD progress** — HUD output now summarizes active Ultragoal progress and tightens review follow-up handling so long-running durable goals stay visible during execution (#2472).

### Changed

- **Autopilot and planning handoffs are more auditable** — Autopilot now exposes the full durable phase chain, ralplan consensus requires explicit Architect/Critic evidence before handoff, and ralplan examples point to Ultragoal as the default durable execution path (#2432, #2447, #2455).
- **Deep-interview remains a requirements boundary** — deep-interview handoffs now avoid implicit implementation and preserve explicit execution transition requirements (#2427).
- **Research workflow guidance is clearer** — best-practice research, Autoresearch, Autoresearch Goal, and ralplan now have sharper boundaries, with in-repo docs CSS paths verified (#2469).

### Fixed

- **Plugin/native hook reliability** — doctor no longer warns about missing setup-owned `hooks.json` when plugin-mode hook coverage is valid, native review subagents no longer activate workflow state from quoted parent keywords, and project-scope runtime `CODEX_HOME` launches no longer duplicate native hooks or lose trust state (#2431, #2448, #2471).
- **Tmux/HUD/madmax stability** — tmux 3.2a-compatible resize hooks, per-run madmax detached lock identity, stale-lock diagnostics/recovery, boxed `OMX_ROOT` forwarding, per-leader HUD ownership, and clearer same-directory madmax lock diagnostics are included (#2434, #2436, #2442, #2452, #2461, #2463).
- **Team and notification safety** — team startup-direct evidence gates, team Stop state isolation, and bounded Codex Desktop `turn-ended` notification dispatch prevent false success paths and runaway notify storms (#2439, #2450, #2457).
- **Ultragoal recovery** — unavailable Codex goal storage such as `no such table: thread_goals` is classified and checkpointed as non-terminal blocked recovery evidence instead of trapping completed work (#2467).

### Closed issue audit

Opened after `v0.18.1` and currently closed:

- Completed and merged to `dev`: #2429→#2431, #2430→#2432, #2433→#2434, #2435→#2436, #2438→#2439, #2440→#2442, #2443→#2447, #2445→#2448, #2449→#2450, #2451→#2452, #2453→#2455, #2456→#2457, #2460→#2461, #2462→#2463, #2466→#2467, #2468→#2469, #2470→#2471.
- Closed as not planned / not an execution-track merge: #2428 (too broad; requested narrower follow-ups) and #2465 (contribution-gate closure). These had no required release merge.

### PRs

- #2415, #2427, #2431, #2432, #2434, #2436, #2437, #2439, #2442, #2447, #2448, #2450, #2452, #2455, #2457, #2461, #2463, #2467, #2469, #2471, #2472

### Verification

- Release readiness evidence is tracked in `docs/qa/release-readiness-0.18.2.md`.


## [0.18.0] - 2026-05-19

Minor release focused on local-generation infrastructure, SparkShell operator safety, and runtime reliability after `0.17.3`. The release adds the OMX API gateway, routes SparkShell summaries through the local API surface, improves real/local generation compatibility, and closes a cluster of hook, notify, tmux, Windows MCP, and workflow-state regressions found while preparing the release.

### Added

- **OMX API gateway for local generation** — new `omx api` support provides a localhost-compatible API surface for OMX-owned generation flows and SparkShell summaries.
- **Bounded best-practice research workflow** — `$best-practice-research` gives release and implementation work an upstream-evidence-first workflow with explicit bounds.
- **SparkShell diagnostics for operators** — SparkShell can summarize team panes, cache pane observations incrementally, preserve passthrough contracts, and keep raw secrets out of summaries.

### Changed

- **Real/local generation compatibility** — local real generation paths and Responses metadata propagation are aligned with the OMX API gateway.
- **Release and CI readiness** — targeted CI lanes reduce wasted PR work, API CLI tests are more reliable under load, and the release train now includes `omx api` / `omx sparkshell` smoke coverage.
- **Workflow durability across compaction** — autopilot review state and autoresearch-goal Stop reconciliation survive the handoff conditions that previously caused review skips or stale loops.

### Fixed

- **Notify recursion and fork bombs** — stale wrapper recursion, `previousNotify` self-reference, fallback watcher respawns, and dispatcher recursive forks are blocked.
- **Stop/hook false positives** — stale Ralph/ralplan state, autoresearch-goal reconciliation drift, MCP transport false positives, and tmux diagnostic false positives no longer trigger erroneous lifecycle loops.
- **Team/tmux/HUD/Windows reliability** — wrapped tmux drafts are no longer trusted as sent input, HUD resize hooks survive reflow, worker tmux rc fan-out is stopped, provider env vars are preserved for directly launched tmux sessions, and Windows MCP siblings avoid duplicate watchdog collisions.
- **Advisor prompt compatibility** — `omx ask` role prompts that start with YAML frontmatter are handled correctly.
- **0.18.0 release blockers** — API auth defaults, request bounds, redaction, help text, version metadata, and smoke commands were hardened before release.

### PRs

- #2295, #2332, #2334, #2335, #2338, #2339, #2341, #2342, #2344, #2345, #2347, #2349, #2351, #2357, #2359, #2360, #2361, #2365, #2367, #2372, #2374, #2375, #2376

### Verification

- Release readiness evidence is tracked in `docs/qa/release-readiness-0.18.0.md`.

## [0.17.3] - 2026-05-14

### Highlights

- **Team launch works again with CLI-first/plugin Codex configs** — Codex team workers no longer synthesize first-party `mcp_servers.<omx>` config tables when those servers are absent from `CODEX_HOME/config.toml`, avoiding Codex's `invalid transport` startup failure while preserving the v0.17.1 worker-isolation behavior for legacy configured servers.
- **AGENTS contract and plugin metadata hardening ride with the hotfix train** — the compare range also includes AGENTS overwrite protection and plugin/question test metadata alignment from `dev` after `0.17.2`.

### Fixes / compatibility

- `OMX_TEAM_WORKER_MCP_COMPAT=1` remains a supported escape hatch and still suppresses worker MCP disable overrides.
- Legacy configs that explicitly declare `omx_state`, `omx_memory`, `omx_code_intel`, `omx_trace`, `omx_wiki`, or `omx_hermes` still get those servers disabled for Codex team workers by default.
- CLI-first/plugin configs without those first-party MCP tables now launch team workers normally instead of failing before readiness.

### Validation

- `npm run build`
- `node --test dist/team/__tests__/tmux-session.test.js`
- `npm run check:no-unused`
- Live default team launch smoke: `./dist/cli/omx.js team 1:explore "default smoke launch fixed"`
- Live compatibility smoke: `OMX_TEAM_WORKER_MCP_COMPAT=1 ./dist/cli/omx.js team 1:explore "compat smoke launch still fixed"`

## [0.17.2] - 2026-05-14

Hotfix release for the `omx question` leader-pane resume regression observed after structured question / Hermes coordination integration.

### Fixed

- **Structured question answers resume the leader pane again** — answered question records with persisted renderer `return_target` metadata now send the bounded `[omx question answered]` notice back through the existing safe tmux-send-keys path for both local UI answers and Hermes/MCP structured submissions.
- **Hermes question bridge contract clarified** — coordinators still submit bounded structured answers to question records, but OMX-owned records may use their persisted return-pane metadata for the leader resume notice; this is not an arbitrary terminal relay.

### Validation

- `npm run build`
- `env -u OMX_STATE_ROOT -u OMX_ROOT -u OMX_SESSION_ID -u CODEX_SESSION_ID -u SESSION_ID node --test dist/question/__tests__/state.test.js dist/question/__tests__/ui.test.js dist/mcp/__tests__/hermes-bridge.test.js dist/question/__tests__/renderer.test.js`
- `npm run check:no-unused`
- `npx biome lint src/question src/mcp/hermes-bridge.ts`

### Release metadata

- Node and Cargo package metadata are bumped to `0.17.2` for the hotfix cut.
- Release readiness evidence is tracked in `docs/qa/release-readiness-0.17.2.md`.
- PR inventory: #2330.

## [0.17.1] - 2026-05-14

Patch release focused on post-`0.17.0` release readiness and runtime-coordination hardening: Team + Ultragoal handoff guidance, question bridge events, setup MCP removal confirmation, HUD/tmux resize ownership, Team startup readiness, native session overlay preservation, and audit-clean release metadata.

### Added

- **Team + Ultragoal bridge guidance** — planning, ralplan, Team, and Ultragoal now document leader-owned goal/ledger state with Team-owned parallel execution evidence.
- **Question bridge events** — question coordination now records structured bridge events for bounded Hermes/MCP integrations.

### Changed

- **Approved execution handoff contract** — approved repository context replaces the older context-pack handoff path; approved PRD/test-spec artifacts and Team evidence are now the release-train source of truth.
- **Setup MCP removal** — setup-managed MCP removal is explicitly confirmed instead of silently applying default removals.
- **Lore commit guard** — compact compliant commit messages are accepted while preserving the required OmX co-author trailer.

### Fixed

- **Release audit and version metadata** — Node/Cargo metadata now align to `0.17.1`, and vulnerable transitive npm packages in the lockfile were updated so `npm audit --audit-level=high` is clean.
- **Team startup reliability** — workers avoid redundant MCP startup, idle Ultragoal plans do not trigger accidental Team startup, and draft-only Team startup fails after ready timeout.
- **HUD/tmux stability** — resize hooks enforce HUD pane height and avoid ownership collisions across windows.
- **Native session overlays** — user-generated AGENTS guidance is preserved across native session replacement while generated project boilerplate is omitted.
- **Ralph completion guidance** — examples now require auditable completion evidence before done-state claims.

### PRs

- #2287, #2290, #2292, #2296, #2301, #2303, #2304, #2305, #2306, #2312, #2319

### Verification

- Release readiness evidence is tracked in `docs/qa/release-readiness-0.17.1.md`.

## [0.17.0] - 2026-05-12

Minor release focused on new coordination and workflow surfaces: bounded Hermes MCP coordination, canonical `$design` workflow guidance, plugin-mode skill marketplace exposure, adversarial UltraQA contracts, Windows native-hook reliability, tmux ownership safety, startup shell isolation, committed project-memory loading, and Ultragoal task-scoped goal reconciliation.

### Added

- **Hermes MCP bridge** — bounded tools for session/status reads, audited follow-up dispatch, safe artifact reads, log tails, session starts, and coordination reports without exposing tmux scrollback or raw private state.
- **Canonical design workflow** — `DESIGN.md` and mirrored `$design` skill guidance now define the design workflow; `frontend-ui-ux` is deprecated.
- **Plugin-mode skill discovery** — setup registers and verifies the local Codex plugin marketplace/cache and plugin-scoped MCP metadata, including Hermes.

### Changed

- **UltraQA is adversarial by contract** — guidance now requires hostile scenario modeling, prompt injection attempts, interrupts/cancel/resume, stale state checks, temporary harnesses when useful, and cleanup evidence.
- **CLI-first runtime authority is clearer** — docs and guidance distinguish CLI-owned runtime behavior from MCP/default setup paths.

### Fixed

- **Windows native hook launch** — PowerShell `ProcessStartInfo` shim preserves stdin/stdout/stderr and exit status across spaces and quoting-sensitive paths.
- **Tmux continuation ownership** — follow-up injection verifies mode/session/window ownership before sending prompts to panes.
- **Startup shell isolation** — tmux launches avoid shell rc fan-out before Codex starts.
- **Ultragoal completion reconciliation** — completed task-scoped aggregate Codex goals can be reconciled to the active OMX story with strict evidence and final quality gates.
- **Release-review test isolation** — MCP/Hermes state-path tests isolate inherited OMX runtime environment and canonicalize macOS temp roots so symlink-root security checks remain reproducible.

### PRs

- #2267, #2268, #2270, #2272, #2274, #2276, #2283, #2293

### Verification

- Release readiness evidence is tracked in `docs/qa/release-readiness-0.17.0.md`.

## [0.16.4] - 2026-05-11

Patch release focused on post-`0.16.3` workflow reliability: approved execution handoff integrity, context-pack metadata visibility, Codex hook feature-flag migration, setup/notify ownership safety, HUD/runtime state-root visibility, Ralph completion audit evidence, and Ultragoal completion proof requirements.

### Added

- **Approved context references** — Ralph, Team, and planning handoffs can carry approved context-pack references, private entry metadata, canonical PRD aliases, and ready role refs through the execution lifecycle.
- **Ralph completion audit guardrails** — Ralph completion now records and checks audit evidence before accepting done-state claims.

### Changed

- **Ultragoal completion proof is stricter** — final cleanup/review proof is required before Ultragoal completion, and docs/skills now make that stop condition explicit.
- **Skill catalog hygiene** — obsolete catalog entries were pruned and skill guidance was tightened around active OMX runtime surfaces.

### Fixed

- **Codex hook feature flag compatibility** — setup probes `codex features list` and writes the current `[features].hooks = true` flag when supported, while retaining legacy `[features].codex_hooks = true` fallback for older Codex releases and deduping stale aliases during refresh.
- **Setup, notify, and hook-state ownership** — setup mode switches avoid duplicate hook state, hooks stay active after clear resets, stale PostCompact wiring is detected, and OMX notify dispatch no longer recursively wraps itself.
- **Approved execution and planning durability** — approved handoffs survive Team scale-up, multiline launch hints, visible hint lineage fallbacks, and context-pack diagnostics/markdown parsing edge cases.
- **Runtime visibility and cleanup** — HUD visualization stays rooted in OMX runtime authority, plugin-mode skill discovery and plugin MCP cleanup are safer, and boxed Team state-root precedence is corrected.

### PRs

- #2222, #2223, #2224, #2226, #2229, #2241, #2242, #2243, #2245, #2248, #2251, #2256, #2259, #2262, #2263

### Verification

- Release readiness evidence is tracked in `docs/qa/release-readiness-0.16.4.md`.

## [0.16.3] - 2026-05-09

Patch release focused on post-`0.16.2` native-hook/setup/runtime hardening: supported Codex hook feature flags, safer notify ownership, runtime hook-trust mirroring, Team startup-evidence state isolation, approved handoff context, planning context-pack references, stale Ralph resume prevention, and native compact-hook JSON validity.

### Added

- **Approved handoff context for Team workers** — workers receive explicit approved handoff context, ready context-pack role references, and preserved launch signatures/hints.

### Changed

- **Codex hook setup uses the supported feature flag** — generated setup/runtime config now emits `[features].hooks = true` and migrates unsupported feature-table aliases back to the supported key.
- **Runtime state and planning reads are more local by default** — Team startup evidence, planning artifacts, and delivery logs avoid global OMX state contamination unless an explicit Team state root is configured.

### Fixed

- **User hook/notify ownership** — setup and uninstall preserve user-owned notify/hook state, avoid basename-only managed notify matches, and remap project runtime hook trust to the runtime mirror.
- **Native hook lifecycle correctness** — PreCompact/PostCompact output remains valid JSON, Windows/global install startup self-updates are deferred, and Codex startup exits are surfaced.
- **Workflow lifecycle reliability** — stale Ralph sessions no longer auto-resume, blocked autoresearch Stop reconciliation is explicit, and Team startup-evidence regressions are covered.

### PRs

- #2186, #2190, #2191, #2196, #2200, #2199, #2201, #2202, #2203, #2204, #2207, #2208, #2212, #2213, #2216, #2217, #2220

### Verification

- Release readiness evidence is tracked in `docs/qa/release-readiness-0.16.3.md`.

## [0.16.2] - 2026-05-08

Post-`0.16.1` release-train correction and workflow hardening: aggregate `$ultragoal` Codex goals, commit-shared wiki/compaction support, session-isolated stateful workflows, setup-owned Codex hook trust state, and a release-review correction for generated hook feature flags.

### Added

- **Aggregate `$ultragoal` mode** — new ultragoal plans default to one aggregate Codex objective while OMX records per-story checkpoints; legacy per-story mode remains available for existing/no-mode plans and explicit `--codex-goal-mode per-story`.
- **Commit-shared project wiki** — canonical wiki storage now lives under repository-root `omx_wiki/`, with native `PreCompact`/`PostCompact` hooks to preserve durable compaction findings.
- **Setup-owned Codex hook trust state** — setup writes trust records for generated `codex-native-hook.js` wrappers while preserving user hook state.

### Changed

- **Goal-mode handoff guidance** — ultragoal docs, skill/plugin mirrors, planning, ralplan, deep-interview, and planner guidance now recommend `$ultragoal` as the default durable goal-mode follow-up.
- **Wiki compatibility boundary** — legacy `.omx/wiki/` remains a read-only fallback when canonical `omx_wiki/` is absent.

### Fixed

- **Stateful workflow session isolation** — session-scoped workflow state no longer inherits or autocompletes from root/global workflow entries; explicit `all_sessions` clears remain the global cleanup path.
- **Codex hook feature-flag regression** — release review restored generated config to `[features].hooks = true`, repairs legacy `[features].codex_hooks = true` aliases, and updates setup/docs/tests/plugin mirrors accordingly.
- **Release body generation** — `RELEASE_BODY.md` again includes the required contributors anchor for generated GitHub release notes.

### PRs

- #2174, #2188, #2180, #2194, #2193

### Verification

- Release readiness evidence is tracked in `docs/qa/release-readiness-0.16.2.md`.

## [0.16.1] - 2026-05-08

Patch release focused on post-`0.16.0` reliability and release-safety hardening: bounded explore execution, safer local explore fast-path reads, clean CI dependency-install proof, session-scoped runtime authority, approved Team handoff repair behavior, context-pack status visibility, deep-interview flow clarity, and launch/runtime fixes.

### Added
- **Context-pack handoff status visibility** — approved execution paths can expose read-only context-pack readiness/status so follow-up repair behavior is explicit.
- **Explore fast-path regression coverage** — local explore tests now cover symlink fallback and oversized text-search fallback behavior.

### Changed
- **CI dependency proof is clean again** — Node CI jobs run `npm ci` unconditionally instead of skipping install on a restored `node_modules` cache.
- **Team approved handoffs are stricter and more repairable** — selected handoffs, invalid diagnostics, nonready repair-only handling, binding transport, and DAG fallback status stay aligned.
- **Runtime/session authority is more durable** — session-scoped runtime state, project-scoped Codex goal state, and stale skill-active/HUD cleanup are tightened.

### Fixed
- **Explore local fast-path boundary hardening** — explicit local file reads reject symlinks before reading, and text search uses bounded reads instead of loading oversized files.
- **Explore process storm protection** — Codex-backed explore execution has stronger process/output limits before semantic fallback.
- **Launch/runtime reliability** — Darwin worktree launch assertions, Windows OMX root paths, current JS runtime helpers, plugin skill cache refresh, MCP sibling cleanup, visual Ralph recovery, and native hook background output were hardened.

### Verification
- Release readiness evidence is tracked in `docs/qa/release-readiness-0.16.1.md`.

## [0.16.0] - 2026-05-06

Minor release focused on skill deprecation and native Codex goal-mode integration. This release prepares durable goal workflows, Codex goal snapshot reconciliation, Team/Ralph goal handoff safety, and catalog/plugin skill delivery cleanup after `0.15.3`.

### Added
- **Native goal-mode workflows** — `ultragoal`, `performance-goal`, and `autoresearch-goal` provide durable repo artifacts, model-facing Codex goal handoffs, validation ledgers, and completion reconciliation.
- **Goal workflow validation substrate** — shared helpers record workflow state, ledgers, validation summaries, and fresh Codex goal snapshot checks before accepting completion.
- **Pipeline package templates and docs** — GitHub package pipeline templates, goal workflow docs, Discord integration docs, and release-readiness evidence are expanded.

### Changed
- **Ralph and Team goal handoffs are stricter** — completion paths now respect Codex goal-mode truth boundaries and approved execution context.
- **Explore, notification, and CI paths are hardened** — explore startup bounds, notification proxy handling, question handshakes, boxed state routing, and split CI/package checks improve release reliability.

### Deprecated
- **Direct `omx autoresearch` launch remains deprecated** — use `$autoresearch` or `omx autoresearch-goal` for goal-mode-backed research workflows.

### Removed
- **Catalog-deprecated plugin skill delivery** — obsolete skills retired from installable/plugin delivery where catalog-deprecated; deprecated root wrappers may remain as compatibility stubs.

### Fixed
- **False-completion risk in goal workflows** — completion checkpoints require matching objective/status evidence from fresh Codex goal snapshots.
- **Runtime lifecycle leaks** — stale Stop handling, MCP sibling cleanup, Ralph session rebinding, boxed state routing, and worker Stop behavior are tightened.

### Verification
- Release readiness evidence is tracked in `docs/qa/release-readiness-0.16.0.md`; publication remains blocked until local gates and GitHub CI pass.

## [0.15.1] - 2026-04-29

Patch release focused on release-train hardening after `0.15.0`: direct/non-tmux leader launch controls, passive read-only state operations, concrete repo-aware Team DAG dependency remapping, setup/plugin-mode recovery, audited exec follow-ups, and runtime/hook reliability fixes.

### Added
- **Direct leader launch controls** — `omx --direct` and `OMX_LAUNCH_POLICY=direct|tmux|detached-tmux|auto` let operators opt out of OMX tmux/HUD management without changing the default detached-tmux startup behavior.
- **Audited exec follow-ups** — running non-interactive `omx exec` jobs can receive queued follow-up instructions through the audited inject path.

### Changed
- **State reads are passive** — `state_read`, `state_list_active`, and `state_get_status` no longer initialize `.omx/state` or tmux-hook config as a side effect.
- **Repo-aware Team DAG handoffs use concrete task IDs** — symbolic dependencies are remapped after task creation, then patched onto runtime task records before worker inbox/bootstrap generation.
- **Setup/plugin guidance is clearer** — setup preserves explicit legacy/plugin choices, archives stale legacy assets in plugin mode, and documents direct launch escape hatches.

### Fixed
- **Runtime and hook hardening** — Stop lifecycle reads prefer canonical run-state, MCP state persistence survives transport disconnects, prompt resume avoids unverified PID hard failures, source-log text no longer trips hook blocks, and macOS startup polling pressure is reduced.
- **Release metadata drift** — Node/Cargo metadata, lockfiles, plugin manifest, changelog, release body, release notes, and release-readiness collateral are aligned to `0.15.1`.

## [0.15.0] - 2026-04-25

Minor release focused on making OMX easier to install, ship, and operate across Codex CLI, Codex App, plugin, native-agent, tmux, and Rust-backed execution surfaces. This release prepares the plugin delivery train, Visual Ralph, setup install-mode selection, native agent/model routing, hook/runtime hardening, Windows/tmux question reliability, CI hang protection, Rust compatibility fixes, and release collateral for the `0.15.0` cut.

### Added
- **First-party Codex plugin packaging** — OMX now ships a mirrored `plugins/oh-my-codex` bundle, plugin marketplace metadata, Codex App compatibility descriptors, plugin bundle SSOT checks, and install-mode setup coverage.
- **Visual Ralph workflow** — `visual-ralph` is now a first-class workflow skill with routing, metadata validation, generated docs, and regression coverage.
- **Native-agent policy/model routing** — native subagent definitions, model table generation, and setup overwrite tests now preserve the `gpt-5.5` frontier, `gpt-5.4-mini` standard, and `gpt-5.3-codex-spark` fast-lane contract.
- **Document refresh enforcement and first-party MCP surfaces** — setup/config paths now include the new refresh-enforcer and first-party MCP configuration coverage.

### Changed
- **Setup can choose plugin or legacy skill delivery** — project setup now preserves persisted install mode, reports plugin cleanup/backups, keeps managed hooks/runtime assets aligned, and makes next steps clearer for Codex App and CLI users.
- **Plugin and generated assets are checked from one source of truth** — native-agent verification, plugin mirror sync, generated catalog docs, and package bin/layout tests now guard release packaging drift.
- **Team/runtime prompts are more explicit about safe execution** — worker, team, Ralph, doctor, help, and setup guidance now better describe plugin mode, runtime ownership, and action-first execution boundaries.
- **Release base handling is explicit** — `v0.14.4` exists but is not an ancestor of the current `dev` candidate; this release uses `v0.14.3` as the verified reachable compare base and records that range caveat in release collateral.

### Fixed
- **Codex App and plugin hook compatibility** — App sessions avoid tmux-only runtime paths, plugin-prefixed skills route correctly, scoped plugin content stays aligned with canonical sources, and setup avoids overwriting local ignore state.
- **Windows/tmux question reliability** — Windows/non-attached question rendering and console behavior have stronger fallbacks and regression coverage.
- **Hook and watcher hardening** — notification fallback watchers, derived watchers, stale tmux sockets, Stop-hook parseability, and setup plugin fixes are covered by targeted regressions.
- **CI and Rust compatibility** — Node test execution has bounded silence handling, and the explore harness remains compatible with Cargo/Rust 1.73-era constraints.
- **Release metadata drift** — Node/Cargo metadata, lockfiles, changelog, release body, release notes, and release-readiness collateral are aligned to `0.15.0`.

## [0.14.4] - 2026-04-24

Patch release focused on promoting the default frontier lane from `gpt-5.4` to `gpt-5.5` while preserving the exact `gpt-5.4-mini` standard/mini seam and the `gpt-5.3-codex-spark` spark lane. Docs, setup/config guidance, templates, regression coverage, and release metadata are aligned to that contract.

### Changed
- **Frontier defaults now target `gpt-5.5`** — runtime defaults, Codex agent defaults, and `omx explore` fallback behavior now use `gpt-5.5` instead of `gpt-5.4`.
- **Setup/config guidance matches the new frontier default** — config seeding docs and regression coverage now describe `gpt-5.5` while preserving the same `250000 / 200000` context recommendations.
- **Setup and executor reasoning default to medium** — generated setup config and executor worker launch defaults now use medium reasoning instead of high.
- **Mini and spark lanes remain exact** — `gpt-5.4-mini` and `gpt-5.3-codex-spark` behavior remains unchanged, with prompt guidance and tests still enforcing exact-match semantics.

### Fixed
- **Release metadata drift** — Node/Cargo metadata, lockfiles, changelog, release body, release notes, and release-readiness collateral are aligned to `0.14.4`.

## [0.14.3] - 2026-04-22

Patch release focused on the latest `dev` hardening train after `0.14.2`: question/deep-interview return-pane reliability, project-local explore launch context, setup TOML repair safety, HUD reconcile window targeting, ultrawork protocol alignment, BusyBox cleanup compatibility, stale Stop/autopilot state handling, canonical runtime supervisor events, Docker-host tmux question rendering, and native Windows psmux worker pane bootstrap hardening.

### Added
- **Canonical supervisor runtime events** — runtime command-event contracts now include canonical event types for supervisor control and downstream dispatch/readiness decisions.
- **Deep-interview summary gates** — oversized interview flows now require compact summaries before continuing.
- **Docker-host tmux question bridge** — question rendering can bridge docker-host tmux detection for visible operator prompts.

### Changed
- **Question replies preserve the leader pane** — tool-launched `omx question` flows retain and reuse the correct return pane across prompt reseeding and renderer metadata races.
- **Explore respects project-local Codex homes** — launch/session helpers honor persisted project setup scope by resolving `CODEX_HOME` to the project `.codex` directory when appropriate.
- **Setup config repair is safer** — multiline root TOML strings are parsed as root entries so setup refreshes no longer orphan fragments or corrupt `developer_instructions`-style values.
- **HUD reconciliation stays window-local** — hook-driven HUD resize/reconcile work targets the emitting tmux window.
- **Ultrawork protocol stays aligned upstream** — the shipped ultrawork skill incorporates the upstream protocol refresh used by oh-my-openagent.
- **Native Windows worker panes are more robust** — psmux worker bootstrap avoids stale pane/startup assumptions.

### Fixed
- **Answered deep-interview rounds no longer re-prompt** — stale question state is reconciled against answered records before enforcement asks again.
- **Question answers no longer stall on renderer metadata races** — renderer return-target metadata is stabilized so answers can be injected back to the invoking pane.
- **Detached/hidden question prompts remain operator-visible** — question rendering fails closed or bridges to visible tmux contexts instead of leaving prompts hidden from the operator.
- **BusyBox cleanup compatibility** — cleanup retries process discovery with the BusyBox-compatible `args` field when `ps` rejects `command`.
- **Native Stop no longer loops on stale autopilot planning state** — stale planning state is cleared/reconciled before Stop handling repeats.
- **Release metadata drift** — Node/Cargo metadata, lockfiles, changelog, release body, release notes, and release-readiness collateral are aligned to `0.14.3`.

## [0.14.2] - 2026-04-21

Patch release focused on fast-follow operator reliability after `0.14.1`: safer `omx question` renderer behavior outside attached tmux panes, leak-resistant MCP duplicate cleanup, tighter deep-interview session-state handling, Korean IME drift handling for the `ulw` ultrawork shorthand, shared tmux answer-submit semantics for `omx question`, clearer deep-interview background-question guidance, TypeScript/Biome baseline refresh, and release collateral alignment.

### Added
- **Korean `ulw` keyboard drift handling** — prompts typed as `ㅕㅣㅈ` on a Korean 2-set keyboard normalize to the existing `ulw` ultrawork shorthand before workflow activation.
- **Background `omx question` guidance** — deep-interview skill/template/native-hook guidance now instructs agents to wait for background question terminals to finish and read the JSON answer before continuing.

### Changed
- **Question answer injection now reuses shared tmux submit semantics** — `src/question/renderer.ts` delegates to `buildSendPaneArgvs`, keeping literal text delivery, newline sanitization, and isolated `C-m` submits aligned with the reply-listener pane-send path.
- **Question renderer now fails closed outside attached tmux** — `omx question` now refuses to create a detached tmux session when no visible attached pane exists, surfacing a clear operator-facing error instead of launching an unseen renderer.
- **Deep-interview keyword intent is narrower** — cleanup/state-management mentions of “deep interview” no longer trigger the workflow unless activation intent is explicit.
- **TypeScript baseline refreshed** — TypeScript is updated to `6.0.3`, Biome lockfile metadata is refreshed to `2.4.12`, and `tsconfig.json` pins Node ambient types for the TS 6 build path.

### Fixed
- **Stale duplicate MCP siblings** — older duplicate stdio servers now self-exit after a safe post-traffic idle window instead of lingering indefinitely after seeing traffic.
- **Session-scoped clear fallback leaks** — clearing a tracked mode in an active session now writes an inactive session tombstone when needed so legacy root fallback state does not immediately report the mode active again.
- **Failed question launches clear deep-interview obligations** — deep-interview no longer leaves a pending question obligation behind when the renderer cannot launch.
- **Release metadata drift** — Node/Cargo metadata, lockfiles, changelog, release body, release notes, and release-readiness collateral are aligned to `0.14.2`.

## [0.14.1] - 2026-04-21

Patch release focused on hardening the new interactive orchestration surfaces shipped in `0.14.0`: question-pane reliability across tmux environments, deep-interview Stop enforcement and reused-session bridging, setup/update refresh resilience, lifecycle contract deduplication, and code-review / lightweight fallback guidance polish.

### Added
- **Deep-interview bridge guidance for reused sessions** — prompt-side context now includes a concrete current-session CLI bridge command when bare `omx question` is unavailable.
- **Detached question renderer liveness coverage** — regression tests now assert that detached tmux question sessions survive launch and fail closed when they disappear immediately.

### Changed
- **Code-review workflow guidance is stronger** — the shipped code-review skill now requires a more comprehensive, dual-perspective review posture.
- **Lightweight native fallback lanes are leaner** — `omx explore` / `omx sparkshell` fallback guidance stays on mini/spark lanes without polluting the general role roster.
- **Lifecycle normalization now delegates to the shared contract** — terminal lifecycle compatibility helpers reuse the centralized run-outcome contract instead of carrying a divergent copy.

### Fixed
- **Pending deep-interview questions now keep Stop blocked even after the mode marks itself inactive**.
- **Question panes stay alive under non-POSIX tmux shells and fail closed when panes/sessions disappear during launch**.
- **Accepted setup refreshes no longer destroy managed `AGENTS.md`, and postinstall/setup refresh stays rooted to npm's install prefix**.
- **Explicit `omx update` now reruns setup refresh when the installed code is current but the setup stamp is stale, and update-check state write failures no longer block explicit updates**.
- **Stale Ralph / skill-active / ultrawork Stop state no longer leaks across sessions or floods Stop handling**.
- **Release metadata drift** — Node/Cargo metadata, lockfiles, changelog, release body, release notes, and release-readiness collateral are aligned to `0.14.1`.

## [0.14.0] - 2026-04-19

Minor release centered on interactive orchestration changes: the new `omx question` blocking-question entrypoint, deep-interview and autoresearch flow tightening, advisory triage routing, explicit runtime run outcomes, specialist-routing cleanup, and release-proof hardening for the shipped package.

### Added
- **`omx question` CLI entrypoint** — OMX now exposes an owned blocking-question command that accepts structured prompt payloads, records question state, renders tmux/native UI flows, and returns structured answers to the invoking agent/runtime.
- **Structured deep-interview question obligations** — deep-interview rounds now create explicit pending-question obligations so OMX can track completion and prevent premature Stop while a required question is still unanswered.
- **Advisory triage routing layer** — non-keyword prompts can now receive PASS/LIGHT/HEAVY routing hints backed by persisted triage state and follow-up suppression.

### Changed
- **Deep-interview uses `omx question` end-to-end** — interactive clarification now routes through the structured question UI instead of fallback ad-hoc prompting, making question ownership and lifecycle explicit.
- **Autoresearch is now skill-first and validator-gated** — direct `omx autoresearch` invocation is hard-deprecated in favor of the prompt/skill workflow, and completion now requires validator evidence.
- **Runtime continuation semantics are explicit** — run outcomes are normalized into a shared terminal/non-terminal contract so stop/continue behavior stays consistent across runtime loops and state surfaces.
- **Specialist routing guidance is clearer** — repository lookup, official-doc research, and dependency-evaluation routes now have narrower ownership boundaries in prompts and role routing.
- **Lint validation now targets tracked source roots** — `npm run lint` validates `src` and `bin` directly so nested local worktrees/runtime dirs with their own Biome roots no longer break release gating.

### Fixed
- **Stop gating around interactive work** — pending deep-interview questions and incomplete autoresearch validation now block Stop consistently until their required interactive/validator work is satisfied.
- **Question/runtime UI integration** — renderer strategy selection, answer injection, and question-state transitions are covered by the new question runtime path instead of split ad-hoc handling.
- **Release metadata drift** — Node/Cargo metadata, lockfiles, changelog, release body, release notes, and release-readiness collateral are aligned to `0.14.0`.

## [0.13.2] - 2026-04-18

Patch release covering security hardening, persistent-hook and Stop-handling correctness, Ralph activation and recovery safety, explore reentry guards, worker runtime identity preservation, skill UX refinements, and release-workflow metadata polish.

### Added
- **Analyze skill revival** — the `analyze` skill returns as a read-only, truth-telling investigation surface for OMX sessions. (PR [#1687](https://github.com/Yeachan-Heo/oh-my-codex/pull/1687))
- **OMX skill display prefix** — OMX-installed skills are now marked in `/skills` without being renamed, so users can tell OMX-managed skills apart from local ones. (PR [#1686](https://github.com/Yeachan-Heo/oh-my-codex/pull/1686))
- **Shift+Enter tmux triage docs** — documented Shift+Enter newline behavior in tmux so operators can separate terminal/env issues from OMX regressions. (PR [#1683](https://github.com/Yeachan-Heo/oh-my-codex/pull/1683), issue [#1682](https://github.com/Yeachan-Heo/oh-my-codex/issues/1682))

### Fixed

#### Security / hardening
- **Path traversal in identifier handling** — validated identifiers before they reach team/session joins and closed the parent path-traversal surface. (PRs [#1658](https://github.com/Yeachan-Heo/oh-my-codex/pull/1658), [#1674](https://github.com/Yeachan-Heo/oh-my-codex/pull/1674), issue [#1650](https://github.com/Yeachan-Heo/oh-my-codex/issues/1650))
- **HUD state shell and regex injection** — `execFileSync` was replaced with async `execFile` in leader git polling, and git helpers now reject shell/regex metacharacters with regression coverage for HUD `remoteName` inputs. (PRs [#1662](https://github.com/Yeachan-Heo/oh-my-codex/pull/1662), [#1652](https://github.com/Yeachan-Heo/oh-my-codex/pull/1652))
- **Reply acknowledgement redaction** — notification reply acknowledgements no longer leak quoted or multi-part secrets, without reviving unrelated watcher churn. (PR [#1670](https://github.com/Yeachan-Heo/oh-my-codex/pull/1670))
- **Transitive dependency vulnerabilities** — `npm audit fix` applied to patch transitive dependency CVEs. (PR [#1669](https://github.com/Yeachan-Heo/oh-my-codex/pull/1669))

#### Stop / persistent hooks
- **Native Stop auto-nudge** — native Stop auto-nudge now runs without being gated by the OMX runtime, while active OMX workflows still block Stop until they truly finish; Stop-hook cleanup stays green under the no-unused CI check. (PR [#1707](https://github.com/Yeachan-Heo/oh-my-codex/pull/1707))

#### Ralph / runtime authority
- **Conversational Ralph mention gating** — casual mentions of Ralph in conversation no longer seed workflow state, preventing accidental activation. (PR [#1697](https://github.com/Yeachan-Heo/oh-my-codex/pull/1697), issue [#1696](https://github.com/Yeachan-Heo/oh-my-codex/issues/1696))
- **Ralph continuation recovery** — Ralph stays visibly active across continuation recovery, with dead Ralph cooldown state removed so CI stays green. (PR [#1681](https://github.com/Yeachan-Heo/oh-my-codex/pull/1681), issue [#1677](https://github.com/Yeachan-Heo/oh-my-codex/issues/1677))
- **Ralph steer-lock retry cap** — `withRalphSteerLock` retries are now capped to prevent unbounded stale-lock loops. (PR [#1663](https://github.com/Yeachan-Heo/oh-my-codex/pull/1663))
- **Worker runtime identity preservation** — worker runtime role identity survives startup and scaling, with worker identity verification collapsed into one narrow, reviewable path. (PR [#1676](https://github.com/Yeachan-Heo/oh-my-codex/pull/1676))

#### Explore / launch safety
- **Explore shell-startup re-entry fail-closed** — `omx explore` fails closed on shell-startup re-entry instead of recursing. (PR [#1700](https://github.com/Yeachan-Heo/oh-my-codex/pull/1700), issue [#1698](https://github.com/Yeachan-Heo/oh-my-codex/issues/1698))
- **Explore allowlist wrapper self-resolution** — `omx explore` allowlist wrappers no longer self-resolve and recurse. (PR [#1695](https://github.com/Yeachan-Heo/oh-my-codex/pull/1695), issue [#1692](https://github.com/Yeachan-Heo/oh-my-codex/issues/1692))

#### Hooks / notifications / session state
- **Forked notify-hook routing** — forked notify-hook activity stays attached to the active fork session instead of drifting. (PR [#1680](https://github.com/Yeachan-Heo/oh-my-codex/pull/1680), issue [#1679](https://github.com/Yeachan-Heo/oh-my-codex/issues/1679))
- **Stale watcher PID reuse** — notify-fallback-watcher verifies process identity before reaping stale PIDs, with a plain-text PID fallback, lock-directory holder PID, liveness checks, and a Windows guard. (PR [#1672](https://github.com/Yeachan-Heo/oh-my-codex/pull/1672), issue [#1657](https://github.com/Yeachan-Heo/oh-my-codex/issues/1657))
- **tmux extended-keys stale lock recovery** — tmux extended-keys lease lock now recovers from stale holders instead of hanging indefinitely. (PR [#1668](https://github.com/Yeachan-Heo/oh-my-codex/pull/1668), issue [#1655](https://github.com/Yeachan-Heo/oh-my-codex/issues/1655))
- **MCP duplicate sibling cleanup** — post-traffic duplicate MCP siblings self-exit after extended idle instead of leaking. (PR [#1666](https://github.com/Yeachan-Heo/oh-my-codex/pull/1666))
- **Project-root discovery** — OMX now resolves the project root by walking to `.omx` instead of a hardcoded directory depth. (PR [#1664](https://github.com/Yeachan-Heo/oh-my-codex/pull/1664))
- **AGENTS.md preservation on setup refresh** — local `AGENTS.md` content is preserved during auto-update refresh. (PR [#1673](https://github.com/Yeachan-Heo/oh-my-codex/pull/1673), issue [#1671](https://github.com/Yeachan-Heo/oh-my-codex/issues/1671))
- **Fresh-session context isolation** — new sessions are isolated from stale task-scoped startup context. (PR [#1634](https://github.com/Yeachan-Heo/oh-my-codex/pull/1634), issue [#1624](https://github.com/Yeachan-Heo/oh-my-codex/issues/1624))

#### HUD / worker startup
- **Canonical team phase over stale startup HUD** — HUD prefers the canonical team phase over stale startup state. (PR [#1646](https://github.com/Yeachan-Heo/oh-my-codex/pull/1646))
- **Wiki Unicode title slugs** — `wiki.titleToSlug` preserves Unicode characters. (PR [#1645](https://github.com/Yeachan-Heo/oh-my-codex/pull/1645))
- **Worker shell startup command quoting** — `processSpec.command` is properly quoted during worker shell startup. (PR [#1644](https://github.com/Yeachan-Heo/oh-my-codex/pull/1644))

#### Release workflow / docs
- **Release contributor metadata range** — release contributor metadata stays aligned with the actual release commit range, and the release-body regression test no longer breaks under CI env. (PR [#1639](https://github.com/Yeachan-Heo/oh-my-codex/pull/1639), issue [#1623](https://github.com/Yeachan-Heo/oh-my-codex/issues/1623))
- **Doctor readiness clarity** — doctor output now clarifies when setup is done versus when Codex can really run. (PR [#1630](https://github.com/Yeachan-Heo/oh-my-codex/pull/1630), issue [#1626](https://github.com/Yeachan-Heo/oh-my-codex/issues/1626))

### Changed
- **Release metadata sync** — Node/Cargo package metadata, lockfiles, changelog, release body, release notes, and release-readiness docs aligned to `0.13.2`.

## [0.13.1] - 2026-04-16

Hotfix release for the detached tmux startup regression introduced in `0.13.0`.

### Fixed
- **Detached tmux stdin preservation** — detached leader shells now keep Codex stdin attached during background startup, so `omx --madmax --high` and related detached launch paths no longer exit immediately on macOS/iTerm2-style interactive sessions. (PR [#1631](https://github.com/Yeachan-Heo/oh-my-codex/pull/1631), issues [#1627](https://github.com/Yeachan-Heo/oh-my-codex/issues/1627), [#1628](https://github.com/Yeachan-Heo/oh-my-codex/issues/1628))

### Changed
- **Release metadata sync** — Node/Cargo package metadata, lockfiles, changelog, release body, release notes, and release-readiness docs aligned to `0.13.1`.

## [0.13.0] - 2026-04-16

Minor release for the new `omx adapt` surface, stronger Ralph / runtime session authority, safer cross-platform launch behavior, and another broad pass over hook, HUD, notification, and release-process correctness.

### Added
- **OMX adapt foundations** — `omx adapt` now exposes OMX-owned adapter foundations for persistent external targets, with read-only probe/status/doctor surfaces, init/envelope output under `.omx/adapters/<target>/...`, planning artifact linkage, and target-specific OpenClaw and Hermes evidence. (PRs [#1600](https://github.com/Yeachan-Heo/oh-my-codex/pull/1600), [#1599](https://github.com/Yeachan-Heo/oh-my-codex/pull/1599), [#1598](https://github.com/Yeachan-Heo/oh-my-codex/pull/1598))
- **Hermes runtime observation** — Hermes adaptation reports ACP, gateway, session-store, and bootstrap evidence without writing into the Hermes runtime. (PR [#1598](https://github.com/Yeachan-Heo/oh-my-codex/pull/1598))
- **OpenClaw local observation** — OpenClaw adaptation summarizes local config, gateway, hook mapping, and lifecycle bridge evidence while keeping command gateways gated. (PR [#1599](https://github.com/Yeachan-Heo/oh-my-codex/pull/1599))

### Fixed

#### Ralph / runtime authority / workflow semantics
- **Ralph session authority** — Ralph assignment and tmux Ralph nudges now stay scoped to the activating/current session instead of drifting across concurrent OMX sessions. (PRs [#1604](https://github.com/Yeachan-Heo/oh-my-codex/pull/1604), [#1591](https://github.com/Yeachan-Heo/oh-my-codex/pull/1591))
- **Prompt-side Ralph vs PRD CLI startup** — prompt activation no longer pretends to be `omx ralph --prd`, and PRD story validation remains required on the explicit CLI path. (PR [#1608](https://github.com/Yeachan-Heo/oh-my-codex/pull/1608))
- **Native Stop stability** — Stop handling is stable across session-id drift, permission-seeking handoffs resume automatically, and native hook metadata no longer hijacks routing. (PRs [#1590](https://github.com/Yeachan-Heo/oh-my-codex/pull/1590), [#1611](https://github.com/Yeachan-Heo/oh-my-codex/pull/1611); direct commit `4377e1e`)
- **MCP state transport resilience** — resumed duplicate MCP state writers stay alive after reconcile/self-teardown paths. (PR [#1596](https://github.com/Yeachan-Heo/oh-my-codex/pull/1596))

#### Launch / platform / worktree safety
- **Explore harness resolution** — `omx explore` skips unusable PATH node entries, resolves POSIX Codex shims under sandboxed pnpm-style PATHs, and fails closed before Windows paths hit the POSIX allowlist wrapper. (PRs [#1562](https://github.com/Yeachan-Heo/oh-my-codex/pull/1562), [#1610](https://github.com/Yeachan-Heo/oh-my-codex/pull/1610); direct commit `72b1e5d`)
- **Detached leader cleanup** — detached Codex children are terminated when their leader shell exits on signal, with regression coverage for the orphan path. (PR [#1605](https://github.com/Yeachan-Heo/oh-my-codex/pull/1605))
- **Windows cleanup discovery** — Windows OMX cleanup finds real orphaned servers again. (PR [#1589](https://github.com/Yeachan-Heo/oh-my-codex/pull/1589))
- **Stale worktree startup** — detached team startup no longer fails just because an old recorded worktree path is missing. (PR [#1582](https://github.com/Yeachan-Heo/oh-my-codex/pull/1582))

#### Hooks / HUD / notifications
- **HUD active-session binding** — HUD state stays bound to the live OMX session rather than falling back to stale root scope. (PR [#1573](https://github.com/Yeachan-Heo/oh-my-codex/pull/1573))
- **macOS leader stale polling** — leader stale polling now reduces repeated git probes on macOS, lowering high-CPU polling churn in long-running sessions. (PR [#1619](https://github.com/Yeachan-Heo/oh-my-codex/pull/1619))
- **Queued startup and dispatch regressions** — Codex startup banners, queued drafts, and dispatch-lock behavior are covered so inbox/worker startup cannot regress silently. (PR [#1595](https://github.com/Yeachan-Heo/oh-my-codex/pull/1595))
- **Slack mention parsing** — Slack notification mention environment parsing has focused regression coverage. (PR [#1585](https://github.com/Yeachan-Heo/oh-my-codex/pull/1585))
- **Receiving-agent ownership** — generated guidance now treats safe reversible OMX/runtime operations as the receiving agent's responsibility instead of asking the user to perform ordinary cleanup. (direct commit `76e808e`)

#### Setup / docs / release workflow
- **Wiki setup registration** — `omx setup` installs the shipped wiki skill/config assets consistently. (PR [#1571](https://github.com/Yeachan-Heo/oh-my-codex/pull/1571))
- **Native hook doctor coverage** — doctor/config output now surfaces missing native-hook coverage before it looks like a broken OMX install. (PR [#1546](https://github.com/Yeachan-Heo/oh-my-codex/pull/1546))
- **Contribution branch guardrail** — normal contribution guidance now makes `dev` the obvious PR base. (PR [#1567](https://github.com/Yeachan-Heo/oh-my-codex/pull/1567))

### Changed
- **Release workflow dependency refresh** — GitHub Actions and tooling dependencies are refreshed for the release pipeline and TypeScript/Biome baselines. (PRs [#1575](https://github.com/Yeachan-Heo/oh-my-codex/pull/1575), [#1576](https://github.com/Yeachan-Heo/oh-my-codex/pull/1576), [#1577](https://github.com/Yeachan-Heo/oh-my-codex/pull/1577), [#1578](https://github.com/Yeachan-Heo/oh-my-codex/pull/1578))
- **Release metadata sync** — Node/Cargo package metadata, lockfiles, changelog, release body, release notes, and release-readiness docs aligned to `0.13.0`.

## [0.12.6] - 2026-04-13

Wiki-first knowledge workflows, notification and hook delivery hardening, launch/worktree safety improvements, and automatic closure of explicitly linked issues after `dev` merges across 32 PRs.

### Added
- **OMX wiki workflow** — local markdown wiki storage, ingest/query/lint/refresh flows, wiki MCP server support, CLI parity, and wiki-aware explore integration. (PR [#1481](https://github.com/Yeachan-Heo/oh-my-codex/pull/1481))
- **Discord job-control primitive** — tracked OMX Discord sessions gain a safe first control layer plus better message/session reuse handling. (PR [#1530](https://github.com/Yeachan-Heo/oh-my-codex/pull/1530), issue [#1528](https://github.com/Yeachan-Heo/oh-my-codex/issues/1528))
- **Dev merge issue auto-close** — merged PRs into `dev` can now automatically close explicitly linked local issues. (PR [#1541](https://github.com/Yeachan-Heo/oh-my-codex/pull/1541), issue [#1540](https://github.com/Yeachan-Heo/oh-my-codex/issues/1540))

### Fixed

#### Hooks / notifications / session state
- **Needs-input watcher parity** — array-backed assistant prompts now trigger the needs-input watcher correctly. (PR [#1487](https://github.com/Yeachan-Heo/oh-my-codex/pull/1487), issue [#1486](https://github.com/Yeachan-Heo/oh-my-codex/issues/1486))
- **Local worker runtime / delivery stability** — stale scrollback, queued drafts, and dispatch drain races no longer stall local worker startup or mailbox progress. (PRs [#1491](https://github.com/Yeachan-Heo/oh-my-codex/pull/1491), [#1493](https://github.com/Yeachan-Heo/oh-my-codex/pull/1493), issues [#1490](https://github.com/Yeachan-Heo/oh-my-codex/issues/1490), [#1492](https://github.com/Yeachan-Heo/oh-my-codex/issues/1492))
- **Managed-session hook stability** — cwd alias mismatches no longer break managed tmux ownership or hook session logic. (PR [#1495](https://github.com/Yeachan-Heo/oh-my-codex/pull/1495))
- **Ralph / release-readiness follow-up scoping** — stale session-scoped suppressions and generic stop residue no longer hijack unrelated flows. (PRs [#1496](https://github.com/Yeachan-Heo/oh-my-codex/pull/1496), [#1514](https://github.com/Yeachan-Heo/oh-my-codex/pull/1514), issues [#1494](https://github.com/Yeachan-Heo/oh-my-codex/issues/1494), [#1513](https://github.com/Yeachan-Heo/oh-my-codex/issues/1513))
- **Notification noise reduction** — duplicate lifecycle broadcasts, stale follow-up alerts, metadata false positives, and post-stop keyword replay are suppressed. (PRs [#1518](https://github.com/Yeachan-Heo/oh-my-codex/pull/1518), [#1520](https://github.com/Yeachan-Heo/oh-my-codex/pull/1520), [#1526](https://github.com/Yeachan-Heo/oh-my-codex/pull/1526), [#1529](https://github.com/Yeachan-Heo/oh-my-codex/pull/1529))
- **Dead-session HUD residue** — stale HUD state is cleared before follow-up tooling reads it. (PR [#1539](https://github.com/Yeachan-Heo/oh-my-codex/pull/1539), issue [#1538](https://github.com/Yeachan-Heo/oh-my-codex/issues/1538))

#### Launch / setup / operator safety
- **Reusable worktree dependency bootstrap** — launch worktrees can reuse safe parent `node_modules` instead of forcing fresh installs. (PR [#1510](https://github.com/Yeachan-Heo/oh-my-codex/pull/1510), issue [#1507](https://github.com/Yeachan-Heo/oh-my-codex/issues/1507))
- **Malformed native-hook stdin handling** — runtime no longer destabilizes on broken native hook JSON input. (PR [#1504](https://github.com/Yeachan-Heo/oh-my-codex/pull/1504), issue [#1503](https://github.com/Yeachan-Heo/oh-my-codex/issues/1503))
- **AGENTS preservation during setup** — `omx setup` keeps user-authored AGENTS guidance intact. (PR [#1524](https://github.com/Yeachan-Heo/oh-my-codex/pull/1524), issue [#1521](https://github.com/Yeachan-Heo/oh-my-codex/issues/1521))
- **tmux worker environment inheritance** — team workers preserve proxy access from the invoking environment. (PR [#1523](https://github.com/Yeachan-Heo/oh-my-codex/pull/1523), issue [#1522](https://github.com/Yeachan-Heo/oh-my-codex/issues/1522))
- **Dirty worktree caution flow** — reusable dirty worktrees now warn inside the caution flow while retaining hard failures outside it. (PR [#1535](https://github.com/Yeachan-Heo/oh-my-codex/pull/1535), issue [#1532](https://github.com/Yeachan-Heo/oh-my-codex/issues/1532))
- **Claude issue approval prompts** — obvious repository reads no longer stall issue sessions on unnecessary approval prompts. (PR [#1537](https://github.com/Yeachan-Heo/oh-my-codex/pull/1537), issue [#1536](https://github.com/Yeachan-Heo/oh-my-codex/issues/1536))

#### MCP / docs / workflow surfaces
- **Superseded MCP stdio sibling cleanup** — live Codex app-server parents no longer accumulate stale MCP siblings. (PR [#1517](https://github.com/Yeachan-Heo/oh-my-codex/pull/1517), issue [#1516](https://github.com/Yeachan-Heo/oh-my-codex/issues/1516))
- **Canonical skill-root docs** — mixed OMX + Codex environments now document the correct skill root and wiki workflow entry points. (PR [#1534](https://github.com/Yeachan-Heo/oh-my-codex/pull/1534), issue [#1531](https://github.com/Yeachan-Heo/oh-my-codex/issues/1531))

### Changed
- **Release metadata sync** — Node/Cargo package metadata, lockfiles, changelog, release body, release notes, and release-readiness docs aligned to `0.12.6`.


## [0.12.5] - 2026-04-11

Team-runtime and multi-workflow state hardening, Windows reliability fixes, tmux/shell stability improvements, and HUD session anchoring across 25 PRs.

### Added
- **Current-task baseline branch guardrails** — `omx team` now tracks a baseline branch per task so workers stay anchored to the correct starting point. (PR [#1419](https://github.com/Yeachan-Heo/oh-my-codex/pull/1419), issue [#1407](https://github.com/Yeachan-Heo/oh-my-codex/issues/1407))
- **Approved multi-workflow overlaps** — canonical state now accepts approved workflow overlaps without corrupting session visibility. (PR [#1427](https://github.com/Yeachan-Heo/oh-my-codex/pull/1427))
- **Windows ps fallback for notifications** — `omx notify` tolerates missing `ps` on Windows via a graceful process-list fallback. (PR [#1457](https://github.com/Yeachan-Heo/oh-my-codex/pull/1457))

### Fixed

#### Team startup / shutdown
- **Stalled-worker startup recovery** — team launches now stay recoverable when early workers stall during startup instead of hanging the whole boot sequence. (PR [#1444](https://github.com/Yeachan-Heo/oh-my-codex/pull/1444))
- **Cross-session stale root team Stop** — root team Stop no longer blocks sessions that did not originate the team. (PR [#1451](https://github.com/Yeachan-Heo/oh-my-codex/pull/1451))
- **Linux tmux startup handoff and shutdown persistence** — startup handoff and shutdown-state persistence are now correct on Linux tmux paths. (PR [#1438](https://github.com/Yeachan-Heo/oh-my-codex/pull/1438))
- **session.json ownership tightened** — stale session pointers can no longer revive the wrong runtime state; fallback semantics are now explicit. (PR [#1447](https://github.com/Yeachan-Heo/oh-my-codex/pull/1447))

#### Multi-skill / workflow state
- **Planning state preserved in mixed prompt routing** — `ralplan` / `ralph` planning state is no longer dropped when a multi-skill prompt is re-routed mid-flow. (PR [#1471](https://github.com/Yeachan-Heo/oh-my-codex/pull/1471), issue [#1353](https://github.com/Yeachan-Heo/oh-my-codex/issues/1353))
- **Workflow handoff correctness** — malformed workflow-state objects are now rejected during reconciliation; stale workflow state can no longer block real handoffs. (PR [#1442](https://github.com/Yeachan-Heo/oh-my-codex/pull/1442))
- **Flaky hook and HUD state scope** — CI-aligned session-scoped hook contract; hooks and HUD no longer drift to stale session scope. (PR [#1446](https://github.com/Yeachan-Heo/oh-my-codex/pull/1446))

#### Windows
- **Split-pane shutdown leader-pane targeting** — stale leader pane ID no longer misdirects split-pane shutdown signals. (PR [#1470](https://github.com/Yeachan-Heo/oh-my-codex/pull/1470), issue [#1353](https://github.com/Yeachan-Heo/oh-my-codex/issues/1353))
- **Native psmux worker startup path** — Windows workers now start on the resolved Codex launcher path, not a stale entrypoint. (PR [#1469](https://github.com/Yeachan-Heo/oh-my-codex/pull/1469), issue [#1361](https://github.com/Yeachan-Heo/oh-my-codex/issues/1361))
- **MCP orphan cleanup** — Windows MCP child processes no longer survive parent shutdown. (PR [#1437](https://github.com/Yeachan-Heo/oh-my-codex/pull/1437), issue [#1435](https://github.com/Yeachan-Heo/oh-my-codex/issues/1435))
- **Retired team MCP config repair** — `omx doctor` and the launch path now realign retired team MCP config entries on upgrade. (PR [#1436](https://github.com/Yeachan-Heo/oh-my-codex/pull/1436))

#### tmux / macOS / shell
- **Detached tmux launch cwd** — detached tmux panes now start in the requested working directory, not the caller's cwd. (PR [#1468](https://github.com/Yeachan-Heo/oh-my-codex/pull/1468), issue [#1374](https://github.com/Yeachan-Heo/oh-my-codex/issues/1374))
- **Worker cwd on shell launch** — supported shells (zsh, bash) preserve the worker cwd when launching team panes. (PR [#1460](https://github.com/Yeachan-Heo/oh-my-codex/pull/1460))
- **Homebrew zsh normalization** — macOS Homebrew zsh paths are now normalized before tmux pane launch so panes inherit the correct shell. (PR [#1462](https://github.com/Yeachan-Heo/oh-my-codex/pull/1462), issue [#1439](https://github.com/Yeachan-Heo/oh-my-codex/issues/1439))
- **tmux PID resolution hardening** — startup PID resolution is more robust; copy-mode is cleaned up after attach. (PR [#1459](https://github.com/Yeachan-Heo/oh-my-codex/pull/1459))

#### HUD / session anchoring
- **HUD state session scope** — HUD state is now anchored to the active OMX session; cross-session HUD drift is eliminated. (PR [#1453](https://github.com/Yeachan-Heo/oh-my-codex/pull/1453))
- **Native session-id drift** — native session-id drift no longer hides team transport failures from the HUD. (PR [#1458](https://github.com/Yeachan-Heo/oh-my-codex/pull/1458))

#### deep-interview
- **Stop auto-continuation in intent-first phase** — native Stop no longer fires auto-continuation while deep-interview is in its ask-user questioning phase; that phase is now treated as planning for stall detection. (PR [#1473](https://github.com/Yeachan-Heo/oh-my-codex/pull/1473), issue [#1472](https://github.com/Yeachan-Heo/oh-my-codex/issues/1472))

#### Explore harness
- **rustup shim without default toolchain** — `omx explore` now emits a clear actionable error instead of surfacing a raw rustup message when `cargo` exists as a shim but no default toolchain is configured. (`src/cli/explore.ts`)

#### Hooks / auth / notify
- **Stop-hook Ralph session scoping** — Ralph stop-hook no longer leaks across sessions; session authority is enforced before gating. (PR [#1466](https://github.com/Yeachan-Heo/oh-my-codex/pull/1466), issue [#1461](https://github.com/Yeachan-Heo/oh-my-codex/issues/1461))
- **Auto-nudge authorization leaks** — read-only and planning flows no longer receive tool-use authorization nudges intended for full-execution flows. (PR [#1434](https://github.com/Yeachan-Heo/oh-my-codex/pull/1434), issue [#1416](https://github.com/Yeachan-Heo/oh-my-codex/issues/1416))
- **Notify hooks track live teams** — notify hooks stay aligned when coarse team state drifts between turns. (PR [#1428](https://github.com/Yeachan-Heo/oh-my-codex/pull/1428))
- **Launcher-backed MCP restart stall** — long-lived MCP server restart stalls are now bounded so they do not block team recovery indefinitely. (PR [#1408](https://github.com/Yeachan-Heo/oh-my-codex/pull/1408))

### Changed
- **Release metadata sync** — Node/Cargo package metadata, lockfiles, changelog, release body, and release notes aligned to `0.12.5`.

### Docs
- Removed stale `prompts/` invocation guidance from README. (PR [#1417](https://github.com/Yeachan-Heo/oh-my-codex/pull/1417))

## [0.12.4] - 2026-04-09

MCP-CLI parity surface, HUD recovery and reconciliation hardening, native-hook and team-runtime stability fixes, and state operations module extraction.

### Added
- **MCP-CLI parity surface** — new `omx state`, `omx notepad`, `omx project-memory`, `omx trace`, and `omx code-intel` CLI subcommands expose MCP server tools via CLI, enabling scriptable access without MCP transport. (`src/cli/mcp-parity.ts`, `src/cli/state.ts`)
- **HUD reconciliation module** — new `src/hud/reconcile.ts` auto-reconciles HUD pane state across session boundaries.
- **Shared HUD tmux helpers** — tmux pane management (`parseTmuxPaneSnapshot`, `createHudWatchPane`, `killTmuxPane`, etc.) extracted to `src/hud/tmux.ts` for shared use by CLI and reconciliation.
- **State operations module** — new `src/state/operations.ts` provides read/write/clear/list-active/get-status for mode state, backing both the MCP state server and the new CLI parity surface.
- **Path traversal guard** — `src/utils/paths.ts` adds safety utilities for path validation.

### Fixed
- **HUD recovery via OMX CLI entry** — prompt-submit recovery now restores the real HUD process instead of silently skipping it. (PRs [#1413](https://github.com/Yeachan-Heo/oh-my-codex/pull/1413), [#1414](https://github.com/Yeachan-Heo/oh-my-codex/pull/1414))
- **User-owned Codex hooks preserved** — `omx setup` no longer clobbers user-written hooks when refreshing OMX wrappers.
- **HUD prompt-submit layout churn** — prompt-submit autosizing stopped while preserving recovery behavior.
- **Duplicate native-hook continuations** — stale Ralph state and unknown `$tokens` no longer trigger duplicate hook continuations.
- **Stale team worktree cleanup** — `startTeam()` detects and cleans stale worktrees at launch. (PR [#1382](https://github.com/Yeachan-Heo/oh-my-codex/pull/1382), issue [#1354](https://github.com/Yeachan-Heo/oh-my-codex/issues/1354))
- **Stale stop-hook deep-interview suppression** — deep-interview suppression after skill-state canonicalization no longer persists beyond its session.
- **Native Stop stale blocker** — Stop no longer trusts stale blocker skill state.
- **MCP transport death recovery** — transport death no longer stalls team recovery.
- **Clean team shutdown** — explicit shutdown without weakening dirty-worktree safety.
- **Detached session trap** — session cleanup only fires on normal exit (`status < 128`), not on signals; trap narrowed to `EXIT` only.
- **CI hang prevention** — teardown dead-time reduced; CI hangs no longer stall root-cause work. (PR [#1405](https://github.com/Yeachan-Heo/oh-my-codex/pull/1405))

### Changed
- **State CLI routing** — `omx state` routed consistently through the CLI via `src/cli/state.ts`.
- **Tmux session name truncation** — smarter truncation preserves session token when name exceeds 120 chars.
- **Release metadata sync** — Node/Cargo package metadata, lockfiles, changelog, release body, and release notes aligned to `0.12.4`.

### Verified
- `npm run build` ✅
- `npx biome lint src/` ✅ (435 files)
- `npm test` — 3068/3070 passing. The 2 failures (`state.test.ts: dispatch request store keeps failed requests failed`, `runtime.test.ts: sendWorkerMessage keeps failed hook receipts failed`) are pre-existing on `main` (commit `3a193cfb`) and not regressions introduced by this release.

## [0.12.3] - 2026-04-08

Follow-up patch release for the `v0.12.2..v0.12.3` train: `$team` prompt-routing correctness and duplicate team launch teardown. This ships PR [#1364](https://github.com/Yeachan-Heo/oh-my-codex/pull/1364) that was intended for `0.12.2` but finished its conflict resolution after the `0.12.2` cut.

### Fixed
- **`$team` keyword prompt routing** — `UserPromptSubmit` detection of `$team` now seeds root `team-state.json` and nudges operators toward `omx team ...` / `omx team --help` instead of silently misrouting the prompt. (PR [#1364](https://github.com/Yeachan-Heo/oh-my-codex/pull/1364))
- **Duplicate active same-name team launches** — `startTeam` now rejects duplicate active same-name team launches with a `team_name_conflict` error before mutating team state or provisioning worktrees, so the existing team config and tasks stay intact. (PR [#1364](https://github.com/Yeachan-Heo/oh-my-codex/pull/1364))

### Changed
- **Release metadata sync** — Node/Cargo package metadata, lockfiles, changelog, release body, and release notes are aligned to `0.12.3`.

### Verified
- `npm run build`
- `npm run lint`
- `npm test`
- `npm run smoke:packed-install`

## [0.12.2] - 2026-04-08

Patch release for the `v0.12.1..v0.12.2` train: Windows team worker boot and shutdown hardening, postLaunch mode-state shutdown-race recovery, canonical HUD skill-state visibility, and team state preservation on monitor-driven exits.

### Fixed
- **Windows split-pane shutdown safety** — `omx team shutdown --force` no longer kills the leader pane on native Windows + psmux split-pane sessions by skipping the process-tree prekill step when leader/client ancestry overlaps. (PR [#1358](https://github.com/Yeachan-Heo/oh-my-codex/pull/1358))
- **PostLaunch mode-state shutdown race** — empty or truncated mode-state JSON left by concurrent writers during session exit is now recovered into a minimal inactive record instead of crashing cleanup; structurally complete malformed JSON is warned but left untouched. (PR [#1360](https://github.com/Yeachan-Heo/oh-my-codex/pull/1360))
- **Windows psmux worker boot** — native Windows team workers now launch through an explicit PowerShell path instead of being routed through POSIX `/bin/sh -lc`, which caused workers to never report ready. (PR [#1362](https://github.com/Yeachan-Heo/oh-my-codex/pull/1362))
- **Stale HUD workflow badges** — canonical session-scoped skill-active state now drives HUD badge visibility, suppressing stale root-only mode badges that outlived their session while preserving backward compatibility for legacy single-skill readers. (PR [#1367](https://github.com/Yeachan-Heo/oh-my-codex/pull/1367))
- **Team state silently deleted** — monitor-detected terminal and failure conditions in `runtime-cli` no longer trigger shutdown cleanup; team state is preserved until operators explicitly request shutdown. (PR [#1369](https://github.com/Yeachan-Heo/oh-my-codex/pull/1369))

### Changed
- **Release metadata sync** — Node/Cargo package metadata, lockfiles, changelog, release body, and release notes are aligned to `0.12.2`.

### Verified
- `npm run build`
- `npm run lint`
- `npm test`
- `npm run smoke:packed-install`

## [0.12.1] - 2026-04-07

Patch release for the `v0.12.0..v0.12.1` train: team-runtime hygiene, launch/cleanup follow-through, notify-fallback hardening, and release-collateral sync.

### Fixed
- **Machine-readable team status output** — leader mailbox pruning no longer re-issues duplicate delivered-message bridge calls, so `omx team status --json` stays parseable instead of leaking mailbox-delivery stderr noise.
- **Interactive worker PID capture** — team startup now resolves worker PIDs from the actual pane id and persists them into worker metadata for diagnostics and cleanup.
- **Launch-safe orphan cleanup** — stale OMX MCP cleanup preserves live launcher/session ancestry instead of reaping processes that still belong to the active tree.
- **Notify-fallback log growth** — once-mode fallback watcher logs now rotate instead of growing silently on long-lived runs.

### Changed
- **Direct leader launch by default** — outside tmux, OMX now launches the leader directly unless the operator explicitly requests detached tmux behavior.
- **Prompt collateral tightening** — the information-architect prompt is slimmer and the `0.12.1` release/readiness collateral now matches the actual patch scope.
- **Release metadata sync** — Node/Cargo package metadata, lockfiles, changelog, release body, and release notes are aligned to `0.12.1`.

### Verified
- `npm run build`
- `npx biome lint src/cli/index.ts src/cli/cleanup.ts src/cli/__tests__/index.test.ts src/cli/__tests__/cleanup.test.ts src/scripts/notify-fallback-watcher.ts src/hooks/__tests__/notify-fallback-watcher.test.ts src/team/runtime.ts src/team/state/mailbox.ts src/team/__tests__/runtime.test.ts src/team/__tests__/state.test.ts package.json`
- `node --test dist/cli/__tests__/cleanup.test.js dist/cli/__tests__/index.test.js dist/cli/__tests__/version-sync-contract.test.js`
- `node --test dist/hooks/__tests__/notify-fallback-watcher.test.js`
- `node --test dist/team/__tests__/state.test.js dist/team/__tests__/runtime.test.js`
- `npm run smoke:packed-install`

## [0.12.0] - 2026-04-06

Minor release for native Codex hook ownership, first-party Bash pre/post tool guidance, runtime/team delivery hardening, and workflow-doc refresh after `0.11.13`.

### Added
- **First-party native Bash pre/post hooks** — OMX now ships documented `PreToolUse` / `PostToolUse` Bash guidance and supporting native-hook wiring so operators can extend tool lifecycle behavior without relying on ad hoc shell glue. (PR [#1316](https://github.com/Yeachan-Heo/oh-my-codex/pull/1316))

### Fixed
- **Native hook ownership + continuity** — repo-local native Codex hook ownership now survives session-start and stop-state continuity more reliably, and setup/uninstall flows align with the landed runtime contract. (PRs [#1306](https://github.com/Yeachan-Heo/oh-my-codex/pull/1306), [#1314](https://github.com/Yeachan-Heo/oh-my-codex/pull/1314))
- **Team/runtime delivery + steering reliability** — mailbox delivery, next-action steering, false handoff signals, persist-error surfacing, and diagnostics-without-tsconfig behavior are hardened across the live operator path. (PRs [#1293](https://github.com/Yeachan-Heo/oh-my-codex/pull/1293), [#1294](https://github.com/Yeachan-Heo/oh-my-codex/pull/1294), [#1300](https://github.com/Yeachan-Heo/oh-my-codex/pull/1300), [#1303](https://github.com/Yeachan-Heo/oh-my-codex/pull/1303), [#1304](https://github.com/Yeachan-Heo/oh-my-codex/pull/1304), [#1305](https://github.com/Yeachan-Heo/oh-my-codex/pull/1305))
- **Windows / tmux / launcher supervision** — detached launches, shift-enter handling, PowerShell command resolution, and tmux child binding stay more predictable across platform-specific edges. (PRs [#1265](https://github.com/Yeachan-Heo/oh-my-codex/pull/1265), [#1273](https://github.com/Yeachan-Heo/oh-my-codex/pull/1273), [#1275](https://github.com/Yeachan-Heo/oh-my-codex/pull/1275), [#1282](https://github.com/Yeachan-Heo/oh-my-codex/pull/1282))

### Changed
- **Quality-first guidance defaults** — generated AGENTS/prompt guidance now leans harder on intent-deepening, evidence, and verification sequencing instead of compact-first satisficing. (PR [#1281](https://github.com/Yeachan-Heo/oh-my-codex/pull/1281))
- **Docs + localization refresh** — README variants live under `docs/readme/`, Ukrainian OpenClaw/docs coverage is added, and user-facing docs are refreshed around the modern deep-interview → ralplan → team/ralph workflow. (PRs [#1270](https://github.com/Yeachan-Heo/oh-my-codex/pull/1270), [#1308](https://github.com/Yeachan-Heo/oh-my-codex/pull/1308))
- **Release metadata sync** — Node/Cargo package metadata, lockfiles, changelog, release notes, QA/readiness notes, and release body are aligned to `0.12.0`.

### Verified
- `npm ci`
- `npm run build`
- `node dist/cli/omx.js version`
- `node --test dist/cli/__tests__/version-sync-contract.test.js`
- `npm run lint`
- `npm test`
- `cargo test -p omx-runtime-core`
- `npm run smoke:packed-install`
- `git diff --check origin/main...HEAD`

## [0.11.13] - 2026-04-04

Patch release for team/runtime delivery integrity, busy-leader nudge handling, release hygiene fixes, and Windows/worktree reliability follow-through after `0.11.12`.

### Fixed
- **Leader + mailbox delivery integrity** — team leader mailbox delivery stays reliable across runtime/CLI seams, false team-coordination signals are suppressed during runtime handoff, and busy Codex leader panes can now receive queued nudges instead of silently deferring them. (PRs [#1217](https://github.com/Yeachan-Heo/oh-my-codex/pull/1217), [#1223](https://github.com/Yeachan-Heo/oh-my-codex/pull/1223), [#1224](https://github.com/Yeachan-Heo/oh-my-codex/pull/1224))
- **Windows / tmux worktree supervision** — leader activity polling, HUD targeting, and Windows worktree/session handling stay stable across detached launches and worktree checkouts. (PRs [#1212](https://github.com/Yeachan-Heo/oh-my-codex/pull/1212), [#1213](https://github.com/Yeachan-Heo/oh-my-codex/pull/1213), [#1191](https://github.com/Yeachan-Heo/oh-my-codex/pull/1191))
- **Workflow hygiene around deep-interview + uninstall paths** — fallback nudges honor active deep-interview input locks, uninstall warns cleanly about legacy skills, and shutdown cleanup reaps detached worker descendants more reliably. (PRs [#1203](https://github.com/Yeachan-Heo/oh-my-codex/pull/1203), [#1193](https://github.com/Yeachan-Heo/oh-my-codex/pull/1193), [#1204](https://github.com/Yeachan-Heo/oh-my-codex/pull/1204))

### Changed
- **Release metadata sync** — Node/Cargo package metadata, lockfiles, changelog, release notes, and release body are aligned to `0.11.13`.
- **Release branch repair** — the accidental placeholder corruption in `src/hooks/__tests__/notify-fallback-watcher.test.ts` is restored before the patch cut so the release branch builds cleanly again.

### Verified
- `cargo test -p omx-runtime-core`
- `npm run build`
- `npm run lint`
- `node --test dist/hooks/__tests__/notify-fallback-watcher.test.js`
- `node --test dist/cli/__tests__/version-sync-contract.test.js`
- `npm test`
- `npm run smoke:packed-install`
- `git diff --check origin/main...HEAD`

## [0.11.12] - 2026-04-02

Patch release for Windows flicker reductions, team/runtime seam cleanup, safer auto-nudge hygiene, cross-platform Node test execution, and workflow-doc alignment after `0.11.11`.

### Fixed
- **Windows terminal flicker reductions** — `windowsHide` coverage now spans the remaining child-process launch paths, and filesystem-based git info reads avoid the extra Windows console flash path. (PRs [#1104](https://github.com/Yeachan-Heo/oh-my-codex/pull/1104), [#1107](https://github.com/Yeachan-Heo/oh-my-codex/pull/1107), [#1123](https://github.com/Yeachan-Heo/oh-my-codex/pull/1123))
- **Team/runtime seam cleanup** — team cwd metadata now resolves canonically from `manifest.v2`, and dispatch/mailbox transitions no longer straddle the remaining dual-write seam gaps. (PRs [#1114](https://github.com/Yeachan-Heo/oh-my-codex/pull/1114), [#1126](https://github.com/Yeachan-Heo/oh-my-codex/pull/1126))
- **Auto-nudge / tmux session hygiene** — stale-turn auto-nudges stay disarmed after cooldown, readiness checks tolerate prompt scroll-off, and nudges stay limited to OMX-managed tmux sessions. (PRs [#1091](https://github.com/Yeachan-Heo/oh-my-codex/pull/1091), [#1093](https://github.com/Yeachan-Heo/oh-my-codex/pull/1093), [#1119](https://github.com/Yeachan-Heo/oh-my-codex/pull/1119))

### Changed
- **Cross-platform Node test runner** — Node test execution can now enumerate compiled test files without depending on POSIX `find`, making the release/CI test path portable across platforms. (PR [#1122](https://github.com/Yeachan-Heo/oh-my-codex/pull/1122))
- **Workflow docs standardized** — onboarding/docs now consistently steer users through deep-interview -> ralplan -> team/ralph, with linked legacy skill roots resolved through one canonical path. (PRs [#1128](https://github.com/Yeachan-Heo/oh-my-codex/pull/1128), [#1132](https://github.com/Yeachan-Heo/oh-my-codex/pull/1132))
- **Release metadata sync** — Node/Cargo package metadata, lockfiles, changelog, and release collateral are aligned to `0.11.12` for the patch cut.

### Verified
- `cargo check --workspace`
- `npm run build`
- `npm run lint`
- `node --test dist/cli/__tests__/version-sync-contract.test.js`
- release-workflow inline version-sync check from `.github/workflows/release.yml`
- `npm run test:node:cross-platform`
- `npm run smoke:packed-install`

## [0.11.10] - 2026-03-30

Patch release for approved handoff alias parsing hardening and release metadata synchronization after `0.11.9`.

### Fixed
- **Approved handoff alias parsing regression coverage** — planning artifact tests now protect single-quoted approved launch hints for both `$ralph` and `$team`, preventing quoting-form drift in execution handoff parsing. (direct commit `e08a746`)

### Changed
- **Release metadata sync** — Node and Cargo package metadata are bumped to `0.11.10` for this patch release.
- **Release collateral refresh** — release notes and `RELEASE_BODY.md` are refreshed for the `0.11.10` cut.

### Verified
- `npx biome lint src/planning/__tests__/artifacts.test.ts`
- `npm run build && node --test dist/planning/__tests__/artifacts.test.js`
- `npm run test:sparkshell`
- `npm run test:team:cross-rebase-smoke`
- `npm run smoke:packed-install`
- `npm test`

## [0.11.9] - 2026-03-25

Patch release for deeper deep-interview / ralplan coordination, setup repair, and safer live team supervision after `0.11.8`.

### Added
- **Live ralplan state visibility** — consensus planning now exposes observable runtime state so the pipeline, HUD, and attached guidance can reflect active ralplan progress more faithfully. (PR [#1060](https://github.com/Yeachan-Heo/oh-my-codex/pull/1060))
- **Analyze skill trace refresh** — the shipped analyze skill now follows the OmC trace methodology with restored execution-policy contract wording, improving investigation guidance. (direct commits `fa01cb5`, `c0a0e1a`)

### Fixed
- **Deep-interview lock suppresses tmux-pane nudges** — active deep-interview lock state now blocks fallback tmux-pane nudges, and planning handoff applies stronger deep-interview pressure before execution can proceed. (PRs [#1062](https://github.com/Yeachan-Heo/oh-my-codex/pull/1062), [#1058](https://github.com/Yeachan-Heo/oh-my-codex/pull/1058))
- **Setup stays compatible with Codex-managed TUI configs** — rerunning setup no longer rebreaks managed TUI sections, while explore-routing defaults remain aligned with setup guidance. (PRs [#1048](https://github.com/Yeachan-Heo/oh-my-codex/pull/1048), [#1053](https://github.com/Yeachan-Heo/oh-my-codex/pull/1053))
- **HUD stateful-mode visibility restored** — active stateful modes are visible in the HUD again instead of disappearing during live sessions. (PR [#1055](https://github.com/Yeachan-Heo/oh-my-codex/pull/1055))
- **Live worker supervision remains resilient** — fallback orchestration now stays alive while team workers are still active, and team flows auto-accept the Claude bypass prompt when required. (PR [#1043](https://github.com/Yeachan-Heo/oh-my-codex/pull/1043), direct commit `3f2eb67`)

### Changed
- **Maintenance refresh** — dev dependency baselines now use `c8@11.0.0` and `@types/node@25.5.0`, and the README adds a Star History chart. (PRs [#1049](https://github.com/Yeachan-Heo/oh-my-codex/pull/1049), [#1051](https://github.com/Yeachan-Heo/oh-my-codex/pull/1051); docs commit `ed96d42`)
- **Release metadata sync** — Node and Cargo package metadata are bumped to `0.11.9` for this patch release.

### Verified
- `cargo check --workspace`
- `npm run build`
- `npm run lint`
- `npm run check:no-unused`
- `node --test --test-reporter=spec dist/cli/__tests__/version-sync-contract.test.js`
- `node --test --test-reporter=spec dist/cli/__tests__/setup-refresh.test.js dist/cli/__tests__/setup-scope.test.js dist/cli/__tests__/doctor-warning-copy.test.js`
- `node --test --test-reporter=spec dist/hooks/__tests__/explore-routing.test.js dist/hooks/__tests__/explore-sparkshell-guidance-contract.test.js dist/hooks/__tests__/deep-interview-contract.test.js dist/hooks/__tests__/notify-fallback-watcher.test.js dist/hooks/__tests__/notify-hook-auto-nudge.test.js dist/hooks/__tests__/agents-overlay.test.js`
- `node --test --test-reporter=spec dist/hud/__tests__/index.test.js dist/hud/__tests__/render.test.js dist/hud/__tests__/state.test.js`
- `node --test --test-reporter=spec dist/pipeline/__tests__/stages.test.js dist/ralplan/__tests__/runtime.test.js`

## [0.11.8] - 2026-03-23

Hotfix release for deep-interview nudge suppression and duplicate fresh-leader nudge prevention.

### Fixed
- **Deep-interview nudge suppression** — when deep-interview state is present, notify-hook and the fallback watcher now suppress leader nudges, worker-idle nudges, Ralph continue-steers, and auto-nudges so the interview can proceed without automated interruptions.
- **Fresh leader dedupe hardening** — fallback watcher leader nudges now stay stale-only, while notify-hook regression coverage proves the same fresh mailbox message does not re-trigger repeated leader nudges.

### Changed
- **Release metadata sync** — Node and Cargo package metadata are bumped to `0.11.8` for this hotfix release.

### Verified
- `cargo check --workspace`
- `npm run build`
- `node --test --test-reporter=spec dist/hooks/__tests__/notify-hook-auto-nudge.test.js`
- `node --test --test-reporter=spec dist/hooks/__tests__/notify-hook-team-leader-nudge.test.js`
- `node --test --test-reporter=spec dist/hooks/__tests__/notify-fallback-watcher.test.js`

## [0.11.7] - 2026-03-23

Patch release for degraded-state auto-nudge recovery, tighter team control-plane correctness, and release metadata consistency across the `v0.11.6..dev` hotfix train.

### Fixed
- **Watcher / dispatch recovery** — team dispatch now resolves the shared runtime binary correctly, fallback watcher cooldowns debounce across processes, persisted dispatch IDs stay aligned with runtime bridge request IDs, and successful tmux fallback delivery recovers requests back to `notified`. (PRs #1002, #1004, #1020, #1021)
- **Leader nudge accuracy** — completed or foreign-session teams no longer resurface as stale leader nudges, leader control remains mailbox-only, and advancing worker turn counts count as progress before a stall is declared. (PRs #1001, #1023)
- **Linked Ralph + team lifecycle** — linked Ralph now stays alive for the full team run, prompt-mode launches skip the bridge correctly, duplicate leader mailbox sends are deduplicated, and missing-team cleanup now finalizes linked Ralph instead of leaving it active indefinitely. (PRs #1011, #1012, #1013, #1017, #1025)

### Changed
- **Generated defaults and prompt guidance** — the default status line now includes `weekly-limit`, exact `gpt-5.4-mini` worker/subagent launches get a narrower prompt seam, and AGENTS guidance now prefers the current frontier default over stale explicit child-model pins. (PRs #1009, #1016, #1018)
- **Release metadata sync** — Node and Cargo release metadata are realigned to `0.11.7`, keeping the repo version-sync contract intact for the release branch. (release follow-up commit `c4c5b75`)

### Verified
- **Commit-window review** — parallel module review across `main...dev` found `3` main-only merge commits (`#995`, `#997`, `#1000`) but no main-only patch content after cherry-pick elimination, so the shipped release delta is entirely on the `dev` side.
- **Targeted hook + watcher regression suite** — `notify-fallback-watcher` and `notify-hook auto-nudge` pass with the degraded-state coverage (`49/49` passing).
- **Real tmux smoke for degraded auto-nudge** — a live Codex pane received `yes, proceed [OMX_TMUX_INJECT]` from the fallback watcher after a 5s stalled-turn window with only HUD state available.
- **Real tmux smoke for Ralph anti-spam** — two back-to-back fallback watcher ticks did not emit repeated `Ralph loop active continue` sends; the persisted state stayed in cooldown (`startup_cooldown`).

## [0.11.6] - 2026-03-21

Patch release for Ralph continue-steer restart throttling.

### Fixed
- **Ralph continue-steer restart throttling** — fallback watcher cooldown anchors now survive restarts and malformed persisted timestamps, preventing repeated continue-steer injection spam after Ralph resumes. (PR [#998](https://github.com/Yeachan-Heo/oh-my-codex/pull/998), closes [#996](https://github.com/Yeachan-Heo/oh-my-codex/issues/996))

## [0.11.5] - 2026-03-21

Hotfix release for stale leader nudge false-positives and README onboarding clarity.

### Fixed
- **False-positive leader stale nudges** — leader activity freshness check now considers any recent leader activity, preventing spurious stale nudges when the leader is actively working. (PR [#993](https://github.com/Yeachan-Heo/oh-my-codex/pull/993))

### Changed
- **README onboarding refocused** — README now centers onboarding around the real default OMX path for clearer first-run guidance. (PR [#992](https://github.com/Yeachan-Heo/oh-my-codex/pull/992))

## [0.11.4] - 2026-03-20


Hotfix release for team worker delivery regressions.

### Fixed
- **Packaged watcher entrypoint resolution** — team fallback watcher startup and one-shot flush paths now resolve shipped `dist/scripts/*.js` entrypoints instead of nonexistent top-level `scripts/*.js`, restoring worker message delivery and state-change delivery in packed installs.
- **CI smoke coverage for packaged watcher paths** — smoke CI now exercises the packaged watcher path-resolution contract so future release builds catch this class of regression before shipping.

## [0.11.2] - 2026-03-20

6 PRs landed since `v0.11.1`. Contributors: [@Yeachan-Heo](https://github.com/Yeachan-Heo).

### Added
- **Bidirectional Telegram/Discord reply support** — reply listeners now support polling-based bidirectional messaging for Telegram and Discord integrations. (PR [#984](https://github.com/Yeachan-Heo/oh-my-codex/pull/984))
- **OMX SDK architecture enhancements** — improved SDK facade contracts and verification patterns for external integrations. (PR [#985](https://github.com/Yeachan-Heo/oh-my-codex/pull/985))

### Fixed
- **Deep-interview state mode compatibility** — deep-interview workflow now correctly uses OMX state APIs instead of legacy OMC state paths. (PR [#987](https://github.com/Yeachan-Heo/oh-my-codex/pull/987), closes [#1783](https://github.com/Yeachan-Heo/oh-my-codex/issues/1783))
- **Real tmux test isolation** — tmux/session tests are now isolated from live maintainer sessions to prevent interference. (PR [#980](https://github.com/Yeachan-Heo/oh-my-codex/pull/980), closes [#960](https://github.com/Yeachan-Heo/oh-my-codex/issues/960))
- **npm pack dry-run race condition** — prevented parallel test runs from rebuilding dist during npm pack dry-runs. (PR [#986](https://github.com/Yeachan-Heo/oh-my-codex/pull/986))
- **Ambient tmux bootstrap restoration** — restored ambient tmux bootstrap for state tools with aligned fake tmux fixtures. (hotfix commits)

### Changed
- **Hook SDK documentation alignment** — unified hook enablement wording and messaging across help, init, and status commands.

## [0.11.1] - 2026-03-20

5 PRs landed since `v0.11.0`. Contributors: [@Yeachan-Heo](https://github.com/Yeachan-Heo).

### Fixed
- **Pane detection regression** — auto-nudge fixtures aligned with canonical pane routing, preventing hook nudges from landing in the HUD pane. (PR [#981](https://github.com/Yeachan-Heo/oh-my-codex/pull/981))
- **Live session interference in tests** — tmux/session discovery is now isolated from live maintainer state. (PR [#979](https://github.com/Yeachan-Heo/oh-my-codex/pull/979), closes [#963](https://github.com/Yeachan-Heo/oh-my-codex/issues/963))
- **Packed install strict allowlist** — explore harness now fails fast for non-rg allowlist misses while keeping packed installs alive without requiring ripgrep. (PR [#978](https://github.com/Yeachan-Heo/oh-my-codex/pull/978), closes [#964](https://github.com/Yeachan-Heo/oh-my-codex/issues/964))
- **Release smoke focus** — smoke tests now focus on boot-safe packed installs. (PR [#983](https://github.com/Yeachan-Heo/oh-my-codex/pull/983), closes [#982](https://github.com/Yeachan-Heo/oh-my-codex/issues/982))

### Changed
- **CI workflow cleanup** — streamlined release smoke tests and reduced external tool dependencies in test environments.

## [0.11.0] - 2026-03-19

Version bump for release.

## [0.10.3] - 2026-03-18

46 commits across 21 PRs from `v0.10.2..dev`. Contributors: [@Yeachan-Heo](https://github.com/Yeachan-Heo), [@lifrary](https://github.com/lifrary) (SEUNGWOO LEE).

### Added
- **Lore commit protocol in AGENTS.md template** — executor prompt and AGENTS.md template now include a Lore commit protocol for structured commit metadata. (PR [#916](https://github.com/Yeachan-Heo/oh-my-codex/pull/916))
- **AGENTS.md model capability table auto-generated during setup** — `omx setup` now generates a model capability table in AGENTS.md for quick reference. (PR [#894](https://github.com/Yeachan-Heo/oh-my-codex/pull/894))
- **Native skill_ref bridges and subagent tracking** — skill references can now bridge to native subagents with lifecycle tracking. (PR [#892](https://github.com/Yeachan-Heo/oh-my-codex/pull/892))
- **Codex native subagent integration phase 1** — first-pass integration of Codex CLI native subagent spawning and coordination. (PR [#886](https://github.com/Yeachan-Heo/oh-my-codex/pull/886))
- **AGENTS autonomy directive** — AGENTS.md now includes an explicit autonomy directive for self-directed agent operation. (PR [#883](https://github.com/Yeachan-Heo/oh-my-codex/pull/883))
- **Autoresearch novice deep-interview intake bridge** — autoresearch can now route novice users through the deep-interview intake flow before launching autonomous research. (PR [#906](https://github.com/Yeachan-Heo/oh-my-codex/pull/906))
- **`omx cleanup` for orphaned MCP servers** — new cleanup command detects and removes orphaned MCP server processes. (PR [#901](https://github.com/Yeachan-Heo/oh-my-codex/pull/901), closes [#900](https://github.com/Yeachan-Heo/oh-my-codex/issues/900))
- **Stale `/tmp` cleanup in `omx cleanup`** — cleanup now also removes stale temporary files from `/tmp`. (PR [#912](https://github.com/Yeachan-Heo/oh-my-codex/pull/912), closes [#908](https://github.com/Yeachan-Heo/oh-my-codex/issues/908))
- **Autoresearch showcase hub** — added showcase index, runner script, and completed demos for adaptive sorting, latent subspace discovery, noisy bayesopt, and kaggle-style ML missions. (PRs [#884](https://github.com/Yeachan-Heo/oh-my-codex/pull/884))

### Changed
- **Autoresearch contracts and runtime deslopped** — cleaned up autoresearch contract interfaces and runtime for clarity and consistency. (PR [#918](https://github.com/Yeachan-Heo/oh-my-codex/pull/918))

### Fixed
- **Packed-install smoke deps bootstrapped in worktrees** — worktree-based CI now correctly bootstraps smoke test dependencies for packed installs. (PR [#919](https://github.com/Yeachan-Heo/oh-my-codex/pull/919), closes [#917](https://github.com/Yeachan-Heo/oh-my-codex/issues/917))
- **Deep-interview launch for autoresearch intake** — autoresearch intake now correctly uses the deep-interview launch path. (PR [#915](https://github.com/Yeachan-Heo/oh-my-codex/pull/915), closes [#911](https://github.com/Yeachan-Heo/oh-my-codex/issues/911))
- **musl Linux assets preferred before glibc** — native asset resolution now prefers musl-linked Linux binaries over glibc for broader compatibility. (PRs [#914](https://github.com/Yeachan-Heo/oh-my-codex/pull/914), [#907](https://github.com/Yeachan-Heo/oh-my-codex/pull/907))
- **Autoresearch worktree paths use project-local `.omx/`** — worktrees are now created under `.omx/worktrees/` instead of global paths. (PR [#913](https://github.com/Yeachan-Heo/oh-my-codex/pull/913))
- **Stale obsolete native agents cleaned up** — removed leftover native agent files that were no longer in use. (PR [#899](https://github.com/Yeachan-Heo/oh-my-codex/pull/899))
- **Skill agent generation stopped** — setup no longer generates agent files for skills, reducing file bloat. (PR [#897](https://github.com/Yeachan-Heo/oh-my-codex/pull/897))
- **`__dirname` ESM error in autoresearch guided flow** — resolved CommonJS `__dirname` reference in ESM context. (PR [#903](https://github.com/Yeachan-Heo/oh-my-codex/pull/903))
- **macOS test compatibility for autoresearch** — replaced `execFileSync('cat')` with `readFileSync` and fixed BSD `find` incompatibilities. (PR [#891](https://github.com/Yeachan-Heo/oh-my-codex/pull/891) — @lifrary)
- **High-severity transitive vulnerabilities patched** — updated transitive dependencies to resolve high-severity CVEs and added dependabot config. (PR [#889](https://github.com/Yeachan-Heo/oh-my-codex/pull/889), closes [#888](https://github.com/Yeachan-Heo/oh-my-codex/issues/888))

## [0.10.2] - 2026-03-16

3 PRs landed after the `0.10.1` release tag and before this `0.10.2` release-prep commit: all 3 are targeted fixes. The `0.10.1` tag landed at `2026-03-16 06:57 UTC`; the last shipped merge (`#878`) landed at `2026-03-16 08:43 UTC`, for a turnaround of about 1 hour 46 minutes before release prep closed the patch.

### Fixed
- **Autoresearch codex args normalized for sandbox bypass** — ensures `--dangerously-bypass-approvals-and-sandbox` flag is correctly normalized when composing codex launch arguments, preventing double-flag or missing-flag edge cases. (PR [#875](https://github.com/Yeachan-Heo/oh-my-codex/pull/875))
- **Duplicate `[tui]` config sections auto-repaired before Codex CLI launch** — detects and merges duplicate `[tui]` sections in `config.toml` before invoking Codex, preventing TOML parse failures. (PR [#876](https://github.com/Yeachan-Heo/oh-my-codex/pull/876))
- **tmux launch policy on darwin** — uses the correct tmux launch policy on macOS to prevent session startup failures when tmux server is not yet running. (PR [#878](https://github.com/Yeachan-Heo/oh-my-codex/pull/878))

### CI
- Release workflow now sets the GitHub Release title and body from `RELEASE_BODY.md` via `softprops/action-gh-release`.

## [0.10.1] - 2026-03-16

6 PRs landed after the `0.10.0` release bump and before this `0.10.1` release-prep commit: 4 urgent hotfix PRs, 1 fast-follow autoresearch UX PR, and 1 docs follow-up. The `0.10.0` bump commit landed at `2026-03-15 17:22 UTC`; the urgent hotfix train was merged by `2026-03-16 03:18 UTC`, and the last shipped `dev` follow-up merge landed at `2026-03-16 05:59 UTC`, for a turnaround of about 12 hours 37 minutes before release prep closed the patch.

### Added
- **Guided autoresearch setup and `init` scaffolding** — `omx autoresearch` now supports an interactive guided setup on TTYs plus a scriptable `omx autoresearch init` path for creating mission files and launching the supervisor cleanly. (PR [#873](https://github.com/Yeachan-Heo/oh-my-codex/pull/873), closes [#863](https://github.com/Yeachan-Heo/oh-my-codex/issues/863))

### Fixed
- **Autoresearch now bypasses approvals and sandbox by default** — prevents autonomous runs from stalling on approval/sandbox prompts unless callers already supplied their own flags. (PR [#856](https://github.com/Yeachan-Heo/oh-my-codex/pull/856), closes [#855](https://github.com/Yeachan-Heo/oh-my-codex/issues/855))
- **Autoresearch worktree cleanliness ignores `.omx/` runtime artifacts** — avoids false dirty-worktree failures caused by session state and other runtime files. (PR [#858](https://github.com/Yeachan-Heo/oh-my-codex/pull/858), closes [#857](https://github.com/Yeachan-Heo/oh-my-codex/issues/857))
- **Installed skills are deduplicated across project and user scopes** — project-local skills now take precedence and shadowed duplicates are filtered from composed AGENTS/team instructions. (PR [#864](https://github.com/Yeachan-Heo/oh-my-codex/pull/864), closes [#861](https://github.com/Yeachan-Heo/oh-my-codex/issues/861))
- **Team worker readiness detection matches Codex 0.114.0 startup behavior** — accepts the new welcome-helper text and uses a safer ready wait path to reduce false startup failures. (PR [#868](https://github.com/Yeachan-Heo/oh-my-codex/pull/868), closes [#866](https://github.com/Yeachan-Heo/oh-my-codex/issues/866))

### Docs
- Added the Discord community server badge to the primary multilingual READMEs. (PR [#869](https://github.com/Yeachan-Heo/oh-my-codex/pull/869))

## [0.10.0] - 2026-03-15

54 commits across 26 PRs from `v0.9.1..dev`. Contributors: [@Yeachan-Heo](https://github.com/Yeachan-Heo), [@HaD0Yun](https://github.com/HaD0Yun).

### Added
- **`omx autoresearch`** _(experimental)_ — new autonomous research mode that iteratively explores topics and self-terminates after repeated noop iterations. (PRs [#847](https://github.com/Yeachan-Heo/oh-my-codex/pull/847), [#849](https://github.com/Yeachan-Heo/oh-my-codex/pull/849))
- **`omx exec` wrapper** — first-pass execution wrapper that lets users run commands through the OMX orchestration layer directly. (PR [#832](https://github.com/Yeachan-Heo/oh-my-codex/pull/832))
- **Team worktrees enforced by default** — team mode now creates isolated git worktrees for each worker by default, improving parallel safety. (PR [#804](https://github.com/Yeachan-Heo/oh-my-codex/pull/804))
- **Deep-interview intent-first mode** — deep-interview now classifies user intent upfront before entering the Socratic question loop. (PR [#829](https://github.com/Yeachan-Heo/oh-my-codex/pull/829))
- **Incremental worktree merge tracking** — team worktree merges are now tracked incrementally, enabling smarter conflict detection and resolution. (PR [#846](https://github.com/Yeachan-Heo/oh-my-codex/pull/846))

### Changed
- **Deep-interview execution handoff contract documented** — the bridge between interview and autonomous execution is now an explicit, testable contract. (PR [#851](https://github.com/Yeachan-Heo/oh-my-codex/pull/851))
- **Team event/docs contract clarified** — interop contract now documents canonical event reads, wakeable vs audit-only signals, and `allocation_reason` review seam.
- **CI Rust runtime alignment reverted** — crates runtime packaging was reverted after compatibility issues. (PRs [#821](https://github.com/Yeachan-Heo/oh-my-codex/pull/821), [#840](https://github.com/Yeachan-Heo/oh-my-codex/pull/840))

### Fixed
- **Windows psmux bootstrap hardened** — detached psmux bootstrap on Windows now handles edge cases that caused silent failures. (PR [#854](https://github.com/Yeachan-Heo/oh-my-codex/pull/854), closes [#853](https://github.com/Yeachan-Heo/oh-my-codex/issues/853))
- **Team worktree continuous integration** — hybrid merge strategy with auto-commit and cross-worker rebase for reliable worktree synchronization. (PR [#852](https://github.com/Yeachan-Heo/oh-my-codex/pull/852))
- **Setup skill validation** — skills are now validated before install to prevent broken skill directories. (PR [#845](https://github.com/Yeachan-Heo/oh-my-codex/pull/845), issue [#844](https://github.com/Yeachan-Heo/oh-my-codex/issues/844))
- **Ralph auto-expand iterations** — active Ralph sessions now auto-expand `max_iterations` instead of halting prematurely. (PR [#843](https://github.com/Yeachan-Heo/oh-my-codex/pull/843), issue [#842](https://github.com/Yeachan-Heo/oh-my-codex/issues/842))
- **Setup defaults to CODEX_HOME** — user skills path now correctly defaults to `CODEX_HOME`. (PR [#839](https://github.com/Yeachan-Heo/oh-my-codex/pull/839))
- **Post-ralplan team context preserved** — team follow-up context no longer lost after ralplan completes. (PR [#833](https://github.com/Yeachan-Heo/oh-my-codex/pull/833))
- **Pipeline planning artifact checks unified** — planning-complete artifact detection now uses a single consistent check. (PR [#828](https://github.com/Yeachan-Heo/oh-my-codex/pull/828), issue [#827](https://github.com/Yeachan-Heo/oh-my-codex/issues/827))
- **Config.toml merge fix** — existing notify and tui entries are now preserved during config merge. (PR [#826](https://github.com/Yeachan-Heo/oh-my-codex/pull/826), issue [#825](https://github.com/Yeachan-Heo/oh-my-codex/issues/825))
- **Project .omx gitignore sync** — fixed gitignore sync for project-scoped `.omx` directories. (PR [#824](https://github.com/Yeachan-Heo/oh-my-codex/pull/824), issue [#823](https://github.com/Yeachan-Heo/oh-my-codex/issues/823))
- **Team HUD full-width** — team HUD layout now spans the full terminal width. (PR [#822](https://github.com/Yeachan-Heo/oh-my-codex/pull/822), issue [#822](https://github.com/Yeachan-Heo/oh-my-codex/issues/822))
- **tmux mouse state leak** — stopped leaking server-global mouse state across sessions. (PR [#820](https://github.com/Yeachan-Heo/oh-my-codex/pull/820), issue [#817](https://github.com/Yeachan-Heo/oh-my-codex/issues/817))
- **Sparkshell glibc fallback** — sparkshell now falls back gracefully when encountering glibc mismatch on older Linux systems. (PR [#813](https://github.com/Yeachan-Heo/oh-my-codex/pull/813), issue [#812](https://github.com/Yeachan-Heo/oh-my-codex/issues/812))
- **macOS clipboard image paste** — preserved correct clipboard image paste path on macOS. (PR [#810](https://github.com/Yeachan-Heo/oh-my-codex/pull/810), issue [#809](https://github.com/Yeachan-Heo/oh-my-codex/issues/809))
- **Release smoke hydration** — localized smoke hydration assets for offline validation. (PR [#806](https://github.com/Yeachan-Heo/oh-my-codex/pull/806))

### Internal
- Removed unused `sendRebaseConflictMessageToWorker` function. (PR [#852](https://github.com/Yeachan-Heo/oh-my-codex/pull/852))
- Isolated dirty-worktree test helpers for better test hygiene. (PR [#849](https://github.com/Yeachan-Heo/oh-my-codex/pull/849))

## [0.9.1] - 2026-03-13

### Fixed
- **Release smoke hydration hotfix** — cherry-picked PR [#806](https://github.com/Yeachan-Heo/oh-my-codex/pull/806)'s packed-install smoke fix onto `main` so hydration assets are localized correctly during release verification. (commit `d86165d`)

### Changed
- **Release metadata for the superseding patch release** — bumped package/workspace versions to `0.9.1` and added release notes/readiness docs that explicitly preserve the historical record: `v0.9.0` remains red, and `v0.9.1` is the clean superseding release.

## [0.9.0] - 2026-03-12

55 non-merge commits from `v0.8.15..dev`. Contributors: [@Yeachan-Heo](https://github.com/Yeachan-Heo/oh-my-codex), Bellman, 2233admin, [@seunghwaneom](https://github.com/seunghwaneom), [@hoky1227](https://github.com/hoky1227).

### Added
- **`omx explore` native harness and packaging flow** — OMX now ships a dedicated read-only exploration entrypoint backed by a Rust harness, packaged/source fallback logic, and release-aware native asset resolution. (commit `fb07c3c`)
- **`omx sparkshell` operator-facing native sidecar** — added a direct shell-native specialist surface plus explicit tmux-pane summarization support for operator inspection workflows. (commit `71858c3`)
- **Cross-platform native release publishing** — release automation now publishes native archives for both `omx-explore-harness` and `omx-sparkshell`, with generated release-manifest metadata and a packed-install smoke gate. (commit `23d1cf5`, `559089f`)
- **`build:full` one-shot build path** — added a release-oriented build command that compiles TypeScript plus the packaged explore harness and sparkshell binaries, and validated it in CI. (commit `d12e5f4`, `99ce264`)

### Changed
- **Qualifying `omx explore` shell-native prompts can route through sparkshell** — simple read-only shell tasks now use sparkshell as a backend when that is the cheaper fit, while preserving explicit fallback to the direct explore harness. (PR [#782](https://github.com/Yeachan-Heo/oh-my-codex/pull/782))
- **Default model resolution is now centralized** — runtime/docs/tests now align around one OMX default-model resolution path instead of scattered model-default handling. (PR [#787](https://github.com/Yeachan-Heo/oh-my-codex/pull/787))
- **Release/runtime guidance now documents the native exploration stack more explicitly** — README and guidance surfaces better describe explore/sparkshell routing, native hydration, and raw-vs-summary expectations. (commit `25bdd23`, `c83223d`)

### Fixed
- **Explore/sparkshell fallback hardening** — hardened sparkshell fallback behavior, missing-native-manifest handling, and release-asset/native-cache lookup so packaged installs fail more cleanly and recover more predictably. (commit `dc83dfd`, `7aee91d`)
- **Sparkshell summary behavior is more stable under noisy output** — summary reasoning was constrained and stress coverage added so long-output summaries stay more predictable and preserve salient facts. (PR [#781](https://github.com/Yeachan-Heo/oh-my-codex/pull/781), commit `a653376`)
- **CLI/help/runtime polish around the new stack** — local `ask`/`hud` help routing, HUD branch/config handling, Windows Codex command probing, and team runtime lifecycle/cleanup paths were tightened during the same release window. (PRs [#785](https://github.com/Yeachan-Heo/oh-my-codex/pull/785), [#786](https://github.com/Yeachan-Heo/oh-my-codex/pull/786), [#788](https://github.com/Yeachan-Heo/oh-my-codex/pull/788), [#793](https://github.com/Yeachan-Heo/oh-my-codex/pull/793))

## [0.8.13] - 2026-03-11

19 non-merge commits from `main..dev`. Contributors: [@Yeachan-Heo](https://github.com/Yeachan-Heo), [@HaD0Yun](https://github.com/HaD0Yun), [@gobylor](https://github.com/gobylor).

### Added
- **Top-level `omx resume` command** — added `omx resume` passthrough so OMX mirrors `codex resume`, with CLI/help/docs coverage. (PR [#752](https://github.com/Yeachan-Heo/oh-my-codex/pull/752) — @gobylor)
- **Team allocation and conservative rebalance policy seams** — team startup assignment is now lane-aware, and runtime monitoring can safely reassign reclaimed pending work to eligible idle workers without rewriting the claim model. (PR [#761](https://github.com/Yeachan-Heo/oh-my-codex/pull/761) — @HaD0Yun)

### Changed
- **Team policy manifest boundaries are clearer** — persisted transport/runtime policy is now separated from lifecycle governance so nested-team checks, approval/delegation gates, and shutdown cleanup rules come from the authoritative runtime side. (PR [#753](https://github.com/Yeachan-Heo/oh-my-codex/pull/753), issue [#746](https://github.com/Yeachan-Heo/oh-my-codex/issues/746))
- **Shared tmux stall heuristics now drive both hook and runtime paths** — common stall/bootstrap/ready/active-task detection moved into a shared engine reused by notify-hook dispatch/guard logic and the team tmux session runtime. (PR [#758](https://github.com/Yeachan-Heo/oh-my-codex/pull/758), issue [#732](https://github.com/Yeachan-Heo/oh-my-codex/issues/732))
- **Team-mode docs and guidance were refreshed** — README copy now positions OMX more clearly around Team Mode, and the root guidance wording was tightened for direct execution and evidence-backed verification. (PR [#765](https://github.com/Yeachan-Heo/oh-my-codex/pull/765), commit [`5ced66d`](https://github.com/Yeachan-Heo/oh-my-codex/commit/5ced66db873b2cf729f66075062df3c2a8599357))

### Fixed
- **Fallback team delivery and stale-alert latency** — faster fallback watcher cadence, leader nudge evaluation on fallback ticks, and a larger default dispatch ack budget reduce lag in team message delivery and stale alerts. (PR [#739](https://github.com/Yeachan-Heo/oh-my-codex/pull/739), issue [#738](https://github.com/Yeachan-Heo/oh-my-codex/issues/738))
- **Invalid Codex TOML detection in `omx doctor`** — doctor now flags malformed `~/.codex/config.toml` with a clearer duplicate-table hint. (PR [#740](https://github.com/Yeachan-Heo/oh-my-codex/pull/740), related issue [#486](https://github.com/Yeachan-Heo/oh-my-codex/issues/486))
- **Linked Team Ralph lifecycle synchronization** — `omx team ralph` now establishes linked Ralph state on launch, propagates linked terminal cancellation directly from runtime transitions, and keeps continue-steer alive when the launcher parent exits while Ralph work is still active. (PR [#749](https://github.com/Yeachan-Heo/oh-my-codex/pull/749), issue [#742](https://github.com/Yeachan-Heo/oh-my-codex/issues/742); PR [#750](https://github.com/Yeachan-Heo/oh-my-codex/pull/750), issue [#743](https://github.com/Yeachan-Heo/oh-my-codex/issues/743); PR [#751](https://github.com/Yeachan-Heo/oh-my-codex/pull/751))
- **Team worker and leader nudges are more actionable** — auto-nudge follow-up phrases are detected more reliably, leader nudges now derive next actions from live team state, mailbox guidance is more explicit, and stale “keep polling” wording was replaced with orchestration guidance. (PR [#754](https://github.com/Yeachan-Heo/oh-my-codex/pull/754); PR [#759](https://github.com/Yeachan-Heo/oh-my-codex/pull/759), issue [#759](https://github.com/Yeachan-Heo/oh-my-codex/issues/759); PR [#763](https://github.com/Yeachan-Heo/oh-my-codex/pull/763); PR [#766](https://github.com/Yeachan-Heo/oh-my-codex/pull/766))
- **HUD cleanup during team shutdown** — interactive shutdown now tears down the HUD pane cleanly to avoid stale panes across rapid relaunch cycles. (PR [#764](https://github.com/Yeachan-Heo/oh-my-codex/pull/764), issue [#764](https://github.com/Yeachan-Heo/oh-my-codex/issues/764))
- **CLI startup no longer eagerly loads `doctor`** — the `doctor` command is now lazy-loaded so unrelated CLI invocations avoid unnecessary work. (commit [`2503d95`](https://github.com/Yeachan-Heo/oh-my-codex/commit/2503d9528d175a032bbc247f61137c5daf547923))

## [0.8.12] - 2026-03-11

12 non-merge commits from `v0.8.11..dev`. Contributors: [@Yeachan-Heo](https://github.com/Yeachan-Heo), [@HaD0Yun](https://github.com/HaD0Yun), [@gobylor](https://github.com/gobylor).

### Added
- **Team orchestrator brain and executor lane split** — team workflow now uses dedicated `team-orchestrator` and `team-executor` agent roles for clearer separation of planning and execution concerns. (PR [#715](https://github.com/Yeachan-Heo/oh-my-codex/pull/715))
- **Session history search command** — `omx session-history search` (alias: `omx sh search`) enables full-text search across command history, prompts, and tool interactions with multi-field matching and interactive filtering. (PR [#724](https://github.com/Yeachan-Heo/oh-my-codex/pull/724))
- **Team idle and stall read APIs** — `omx team api` now exposes `idle-read` and `stall-read` operations for programmatic monitoring of team worker states. (PR [#720](https://github.com/Yeachan-Heo/oh-my-codex/pull/720))
- **Ralph periodic active continue steer** — Ralph mode now periodically prompts active agents to continue when progress has stalled, reducing idle wait times. (PR [#733](https://github.com/Yeachan-Heo/oh-my-codex/pull/733))
- **Team leader status monitoring hints** — improved leader-side status hints for better visibility into team member progress and stalled states. (PR [#734](https://github.com/Yeachan-Heo/oh-my-codex/pull/734))

### Changed
- **Low-confidence analysis prompts stay single-lane** — team decomposition now keeps analysis prompts in a single lane when confidence is low, preventing fragmentation of uncertain work. (PR [#726](https://github.com/Yeachan-Heo/oh-my-codex/pull/726))

### Fixed
- **Windows psmux detached launch stability** — resolved process detachment issues when launching team workers on Windows. (PR [#725](https://github.com/Yeachan-Heo/oh-my-codex/pull/725))
- **Skip tmux bootstrap when tmux unavailable** — graceful fallback when tmux is not installed or not in PATH. (PR [#722](https://github.com/Yeachan-Heo/oh-my-codex/pull/722) — @gobylor)
- **Stalled team leader nudge before stale gate** — team leaders now receive proactive nudges before hitting stale detection thresholds. (PR [#729](https://github.com/Yeachan-Heo/oh-my-codex/pull/729))

### Reverted
- **Experimental Rust CLI parity harness** — commits #728 and #730 were reverted from dev to maintain TypeScript CLI stability. (PR [#736](https://github.com/Yeachan-Heo/oh-my-codex/pull/736))

## [0.8.11] - 2026-03-10

Generated from the latest merged `dev` runtime/model-default work and validated on `dev` before release.

### Added
- **Additive team event-query APIs** — `omx team api` now exposes dedicated event-query operations so team runtime signals can be consumed more structurally. (PR [#714](https://github.com/Yeachan-Heo/oh-my-codex/pull/714))
- **Explicit model-default contract** — runtime/docs/tests now align around the intended main/spark default model behavior (`gpt-5.5` / `gpt-5.3-codex-spark`). (PR [#718](https://github.com/Yeachan-Heo/oh-my-codex/pull/718))

### Changed
- **Team prompt decomposition is less brittle for prose prompts** — natural-language task prompts are no longer fragmented into pathological subtasks as easily. (PR [#712](https://github.com/Yeachan-Heo/oh-my-codex/pull/712))

### Fixed
- **Shell-pane notification cleanup after terminal team states** — team notify injection now stays out of shell panes after completion. (PR [#668](https://github.com/Yeachan-Heo/oh-my-codex/pull/668))
- **Clawhip lifecycle event noise reduction** — operational event emission is quieter while preserving needed visibility. (PR [#713](https://github.com/Yeachan-Heo/oh-my-codex/pull/713))
- **Team runtime hardening across startup/worktree/idle-launch-arg paths** — includes the merged fixes from PRs [#696](https://github.com/Yeachan-Heo/oh-my-codex/pull/696), [#697](https://github.com/Yeachan-Heo/oh-my-codex/pull/697), [#700](https://github.com/Yeachan-Heo/oh-my-codex/pull/700), [#707](https://github.com/Yeachan-Heo/oh-my-codex/pull/707), [#708](https://github.com/Yeachan-Heo/oh-my-codex/pull/708), and [#711](https://github.com/Yeachan-Heo/oh-my-codex/pull/711).
- **Release gate stability for setup refresh tests** — setup AGENTS overwrite coverage now stays non-interactive under test so the release gate no longer hangs on a model-upgrade prompt.

## [0.8.10] - 2026-03-09

5 non-merge commits from `v0.8.9..dev`. Contributors: [@Yeachan-Heo](https://github.com/Yeachan-Heo), [@HaD0Yun](https://github.com/HaD0Yun).

### Added
- **Release-critical regression coverage and test-environment isolation** — expanded CLI auto-update regression coverage across success, decline, failure, and already-up-to-date paths, and hardened CLI/OpenClaw integration suites against ambient `CODEX_HOME` leakage so release validation stays deterministic. (direct commit `aedd068` — @Yeachan-Heo)

### Changed
- **Root prompt contracts now bias more explicitly toward direct execution and evidence-backed verification** — tightened the top-level `AGENTS.md` / template contracts and simplified core prompt surfaces while preserving workflow, team, and verification guarantees. (PR [#646](https://github.com/Yeachan-Heo/oh-my-codex/pull/646) — @HaD0Yun)
- **Local development artifacts are now ignored by git** — `.codex/` and `coverage/` are ignored to avoid committing local session state and generated coverage data. (direct commit `3149747` — @Yeachan-Heo)

### Fixed
- **Auto-update now refreshes OMX setup immediately after a successful global install** — successful `omx` self-updates now force a setup refresh so prompts, skills, and `AGENTS.md` stay in sync without a separate manual refresh. (PR [#648](https://github.com/Yeachan-Heo/oh-my-codex/pull/648) — @Yeachan-Heo)
- **tmux Enter submission is more reliable in alternate-screen UIs** — added a settle delay before the first `C-m` submit and mirrored that protection in the hook extensibility tmux submission path. (PR [#649](https://github.com/Yeachan-Heo/oh-my-codex/pull/649) — @Yeachan-Heo, fixes [#647](https://github.com/Yeachan-Heo/oh-my-codex/issues/647))

## [0.8.9] - 2026-03-08

2 non-merge commits from `v0.8.8..dev`. Contributor: [@Yeachan-Heo](https://github.com/Yeachan-Heo).

### Changed
- **Team worker startup now uses per-role instruction surfaces end-to-end** — routed worker roles now persist into live team config/identity, compose per-worker startup `AGENTS.md` files from the resolved role prompt, and continue to apply role-based default reasoning unless explicit launch overrides are present. (PR [#643](https://github.com/Yeachan-Heo/oh-my-codex/pull/643))

### Fixed
- **Scaled task bootstrap now persists canonical task state before worker handoff** — dynamic scale-up writes new tasks through canonical team state first, preserving stable task ids/owners/roles for worker inboxes and role resolution instead of reconstructing synthetic task metadata during bootstrap.

## [0.8.8] - 2026-03-08

5 non-merge commits from `main..dev`. Contributor: [@Yeachan-Heo](https://github.com/Yeachan-Heo).

### Added
- **Anti-slop workflow and catalog wiring** — added the anti-slop workflow contract to root/template guidance, introduced a dedicated `ai-slop-cleaner` skill, and updated catalog manifests/tests so the new workflow is part of the generated skill surface. (PR [#634](https://github.com/Yeachan-Heo/oh-my-codex/pull/634))
- **Per-teammate reasoning-effort allocation for team runs** — team orchestration can now resolve reasoning effort per worker, with updated runtime/model-contract behavior plus regression coverage for runtime, tmux-session, and model selection paths. (PR [#642](https://github.com/Yeachan-Heo/oh-my-codex/pull/642))

### Changed
- **Team launch/model contracts were tightened** — worker launch args, scaling paths, tmux session handling, and README / skill guidance were adjusted so teammate-specific reasoning effort is propagated more consistently during team execution.

### Fixed
- **Deep-interview auto-approval injection is now lock-protected** — keyword detection and notify-hook auto-nudge paths were hardened so deep-interview auto-approval injection stays bounded, with expanded regression coverage around notify-hook modules and keyword routing. (PR [#637](https://github.com/Yeachan-Heo/oh-my-codex/pull/637))
- **Published npm bin path normalization** — normalized the package bin path contract and updated the package-bin regression test to keep the published `omx` entrypoint aligned. (PR [#638](https://github.com/Yeachan-Heo/oh-my-codex/pull/638))
- **Worker role reservation remains team-only** — prompt-guidance contract enforcement now reserves the worker role for team mode explicitly, backed by routing regression coverage.

## [0.8.7] - 2026-03-08

12 non-merge commits from `v0.8.6..dev`. Contributors: [@Yeachan-Heo](https://github.com/Yeachan-Heo), [@HaD0Yun](https://github.com/HaD0Yun), [@marlocarlo](https://github.com/marlocarlo).

### Added
- **Prompt-guidance contract docs and reusable fragments** — added a first-class prompt-guidance contract document, reusable guidance fragments, a sync script, and shared contract test helpers so root instructions, templates, and prompts can stay aligned more systematically. (PR [#620](https://github.com/Yeachan-Heo/oh-my-codex/pull/620) — @Yeachan-Heo)
- **Team hardening benchmark and deeper runtime/worktree coverage** — added a dedicated hardening benchmark plus broader runtime, state, worktree, and end-to-end regression coverage for expired-claim recovery and worker hygiene. (PR [#624](https://github.com/Yeachan-Heo/oh-my-codex/pull/624) — @HaD0Yun)
- **Centralized MCP stdio lifecycle bootstrap** — state, memory, code-intel, trace, and team MCP servers now share a common `autoStartStdioMcpServer` helper and a dedicated lifecycle regression suite for idle teardown. (PR [#626](https://github.com/Yeachan-Heo/oh-my-codex/pull/626), [#627](https://github.com/Yeachan-Heo/oh-my-codex/pull/627) — @Yeachan-Heo)
- **Package-bin contract coverage for global installs** — added an explicit contract test to keep the published npm bin path aligned with global `omx` installation behavior. (PR [#633](https://github.com/Yeachan-Heo/oh-my-codex/pull/633) — @Yeachan-Heo)

### Changed
- **Prompt surfaces were normalized around contract-driven XML structure** — prompt guidance validation was centralized, shared fragments were extracted, all agent prompts were migrated from Markdown-style headings to XML-tag structure, and the 2-layer orchestrator/role-prompt model was clarified across docs, templates, and config generation. (PR [#619](https://github.com/Yeachan-Heo/oh-my-codex/pull/619), [#623](https://github.com/Yeachan-Heo/oh-my-codex/pull/623) — @HaD0Yun)
- **Fast-path agent reasoning defaults were rebalanced** — analyst, planner, and related fast-lane agent defaults were tuned downward to better match their intended operating posture.

### Fixed
- **Windows native startup and tmux capability detection** — OMX now checks tmux capability instead of hard-blocking on `win32`, supports `psmux`, uses Windows-appropriate command resolution where needed, and documents the platform setup path more clearly. (PR [#616](https://github.com/Yeachan-Heo/oh-my-codex/pull/616) — @marlocarlo)
- **Leader-only orchestration boundaries in prompt surfaces** — worker-facing and role-specific prompts now preserve leader orchestration responsibilities more explicitly, with regression coverage for the boundary contract. (PR [#625](https://github.com/Yeachan-Heo/oh-my-codex/pull/625) — @HaD0Yun)
- **npm global-install bin contract** — corrected the published `omx` bin path entry in `package.json` and locked it down with a dedicated contract test for packed tarballs and global installation behavior. (PR [#633](https://github.com/Yeachan-Heo/oh-my-codex/pull/633) — @Yeachan-Heo)

## [0.8.6] - 2026-03-07

4 non-merge commits from `main..dev`. Contributor: [@Yeachan-Heo](https://github.com/Yeachan-Heo).

### Added
- **Event-aware team waiting and canonical event normalization** — team runtime/state handling now includes additive `wake_on=event` / `after_event_id` waiting in `omx_run_team_wait`, shared event normalization/cursor helpers, canonical event typing across runtime/state/API layers, and new `omx team await <team-name>` CLI support. Runtime now emits `worker_state_changed` while preserving legacy `worker_idle` compatibility. (PR [#609](https://github.com/Yeachan-Heo/oh-my-codex/pull/609) — @Yeachan-Heo)
- **GPT-5.4 prompt-guidance rollout across core prompt surfaces** — root/template `AGENTS.md`, executor/planner/verifier prompts, generated `developer_instructions`, and regression coverage were updated to encode compact output defaults, low-risk follow-through, localized task-update overrides, and dependency-aware tool persistence more explicitly. (PR [#611](https://github.com/Yeachan-Heo/oh-my-codex/pull/611) — @Yeachan-Heo, addresses [#608](https://github.com/Yeachan-Heo/oh-my-codex/issues/608))
- **GPT-5.4 prompt-guidance expansion across the wider prompt catalog and execution-heavy skills** — the same guidance was extended across the remaining agent prompts plus execution-heavy skills including `analyze`, `autopilot`, `plan`, `ralph`, `ralplan`, `team`, `ultraqa`, `code-review`, `security-review`, and `build-fix`, with scenario-focused regression coverage added for prompt catalogs, wave-two guidance, and skill contracts. (PR [#612](https://github.com/Yeachan-Heo/oh-my-codex/pull/612) — @Yeachan-Heo, follow-up to [#611](https://github.com/Yeachan-Heo/oh-my-codex/pull/611))

### Fixed
- **Leader follow-up, watcher drain visibility, and idle/nudge coordination** — team leader follow-up behavior was hardened without repurposing worker-only nudges; watcher/dispatch drain liveness is now surfaced more clearly in runtime/state paths, with stronger regression coverage for event-mode wait, dispatch dedupe, all-workers-idle, and leader notification flows. (PR [#609](https://github.com/Yeachan-Heo/oh-my-codex/pull/609))
- **`team-ops` gateway contract regression** — removed an accidental `teamEventLogPath` re-export so the strict `team-ops` contract remains stable after the event-aware waiting changes. (PR [#610](https://github.com/Yeachan-Heo/oh-my-codex/pull/610))

## [0.8.5] - 2026-03-06

7 non-merge commits from `v0.8.4..dev`. Contributors: [@Yeachan-Heo](https://github.com/Yeachan-Heo), [@HaD0Yun](https://github.com/HaD0Yun), [@sjals93](https://github.com/sjals93).

### Added
- **Posture-aware agent routing** — agents now carry Sisyphus-style posture metadata (`frontier-orchestrator`, `deep-worker`, `fast-lane`) that separates role, reasoning tier, and operating style. Native agent configs include `## OMX Posture Overlay`, `## Model-Class Guidance`, and `## OMX Agent Metadata` sections. (PR [#588](https://github.com/Yeachan-Heo/oh-my-codex/pull/588), [#592](https://github.com/Yeachan-Heo/oh-my-codex/pull/592) — @HaD0Yun)
- **Maintainers section** added to README with @Yeachan-Heo and @HaD0Yun.

### Fixed
- **Windows ESM import crash** — `bin/omx.js` now converts absolute paths to `file://` URLs before `import()`, fixing `ERR_UNSUPPORTED_ESM_URL_SCHEME` on Windows. (PR [#589](https://github.com/Yeachan-Heo/oh-my-codex/pull/589) — @sjals93, fixes [#557](https://github.com/Yeachan-Heo/oh-my-codex/issues/557))
- **tmux capture-pane history flag** — replaced invalid `-l` flag with the correct `-S` negative-offset form so `capture-pane` actually returns recent output. (PR [#593](https://github.com/Yeachan-Heo/oh-my-codex/pull/593), fixes [#591](https://github.com/Yeachan-Heo/oh-my-codex/issues/591))
- **Legacy model alias cleanup** — removed stale `gpt-5.3-codex` / `o3` references from 15 prompt files and runtime agent metadata generation, preventing confusion when posture routing is active. (part of PR [#592](https://github.com/Yeachan-Heo/oh-my-codex/pull/592))

## [0.8.4] - 2026-03-06

Generated from `v0.8.3..dev` (non-merge commits) and release validation on `dev`.

### Changed
- Bumped package version to `0.8.4`.
- `omx setup` now refreshes managed OMX artifacts by default while preserving backups of overwritten files where applicable.

### Added
- Setup refresh coverage for managed artifact replacement, scope-aware updates, and uninstall compatibility paths.

### Fixed
- Setup now prompts before upgrading managed Codex model references from `gpt-5.3-codex` to `gpt-5.5`, reducing surprise config churn during refreshes.
- Config generation and setup refresh flows are more idempotent and resilient across repeated runs and scoped installs.

### Docs
- Refreshed setup guidance in the README to document the new refresh/upgrade behavior.

### CI / Test
- Hardened the notify-fallback watcher streaming test to wait for watcher shutdown before temp-directory cleanup during full-suite runs.
- Removed an unused setup overwrite prompt code path caught by the `check:no-unused` release gate.

## [0.8.3] - 2026-03-06

Generated from the Gemini worker hotfix on `dev`, plus release-validation hardening and verification on `dev`.

### Changed
- Bumped package version to `0.8.3`.

### Fixed
- Team runtime now seeds Gemini workers with a prompt-interactive launch (`--approval-mode yolo -i <inbox prompt>`) instead of relying on stdin-only startup behavior (`#585`).
- Gemini workers now drop non-Gemini default model passthroughs unless an explicit Gemini model was requested, preventing invalid mixed-provider startup args (`#585`).
- Expanded runtime and tmux-session coverage for Gemini prompt-mode worker startup and argument translation (`#585`).

### CI / Test
- Hardened the notify-fallback watcher streaming test to wait for watcher readiness before asserting EOF-tail behavior during full-suite runs.

## [0.8.2] - 2026-03-06

Generated from `v0.8.1..main` (non-merge commits) and release validation on `main`.

### Added
- Gemini CLI worker support for OMX team mode, including mixed CLI maps and `--model` passthrough (`#576`, `#579`, related issue `#573`).
- Default frontier-model fallback is now centralized through `DEFAULT_FRONTIER_MODEL` (currently `gpt-5.5`) instead of hardcoded references (`#583`).
- `configure-notifications` is now the canonical shipped notification-setup skill, with catalog/setup behavior aligned to match docs (`#584`).

### Changed
- Bumped package version to `0.8.2`.
- Setup/install now follows the catalog manifest more strictly and `--force` cleans stale shipped / legacy notification skill directories (`#575`, `#580`, `#584`, closes `#574`).
- Expanded OpenClaw integration docs and localized navigation links (`#571`).

### Fixed
- `omx setup` now skips writing the deprecated `[tui]` section for Codex CLI `>= 0.107.0` (`#572`, fixes `#564`).
- Prevented unresolved placeholder leakage in OpenClaw hook instruction templates (`#581`, closes `#578`).
- Hardened explicit multi-skill ordering and blocked implicit keyword auto-activation for direct `/prompts:<name>` invocations (`#582`).

### Docs
- Aligned notification skill inventory/docs with the canonical `configure-notifications` model and improved prior release-note readability.

## [0.8.1] - 2026-03-05

Generated from `4141fd6..HEAD` (non-merge commits) and release validation on `dev`.

### Added
- Team CLI interop API (`omx team api ...`) with hard deprecation of legacy `team_*` MCP tools.
- Finalized CLI-first team interop/dispatch reliability flow.

### Changed
- Bumped package version to `0.8.1`.
- Refactored notification setup into a unified `configure-notifications` flow.
- Updated docs to prefer the CLI-first team protocol + interop contract.

### Fixed
- Enforced CLI-first dispatch policy and removed dead state-server helpers.
- OpenClaw command timeout is now configurable with bounded safety limits.

### CI / Test / Docs
- Added comprehensive team API interop tests for coverage gating.
- Added configure-notifications setup guidance to README.
- Expanded OpenClaw docs with token/command safety guidance and a dev runbook.

## [0.8.0] - 2026-03-04

Generated from `v0.7.6..dev` (non-merge commits) and release validation on `dev`.

### Added
- New canonical provider advisor command: `omx ask <claude|gemini> "<prompt>"`.
- Ouroboros-inspired ambiguity-gated deep interview workflow (`$deep-interview`) for requirement clarification.
- Required pre-context intake gates for execution-heavy flows (autopilot, ralph, team, ralplan, and deep-interview preflight).
- New `$web-clone` skill for URL-driven website cloning and verification loops.
- Built-in `ask-claude` and `ask-gemini` skills in the catalog.
- Visual-verdict feedback loop support for visual Ralph iterations.

### Changed
- Bumped package version to `0.8.0`.
- `ask-claude` and `ask-gemini` skill guidance now routes to canonical `omx ask ...` usage.
- Ask docs/CLI parsing now explicitly align with provider help flags (`claude --print|-p`, `gemini --prompt|-p`).
- Legacy wrapper/npm script entrypoints remain available as transitional compatibility paths with migration hints.
- Refactored team state facade into bounded modules and extracted canonical state-root resolution.
- Improved CLI behavior around `omx ralph --prd`, `--version` routing, and PRD-focused help guidance.
- Hardened runtime quality/performance/concurrency paths (dispatch polling backoff, notepad atomicity, scaling rollback, shutdown guards).

### Fixed
- Closed multiple security issues (including shell-injection vector replacement and security hardening sweep).
- Fixed launch worktree reuse to gracefully handle pre-existing paths.
- Fixed team claim lifecycle contract enforcement (`releaseTaskClaim` token validation) and worker bootstrap lifecycle docs.
- Fixed `writeAtomic` ENOENT masking behavior and team rebase/typecheck regressions.
- Fixed onboarding warning copy clarity in `omx doctor`.
- Fixed missing pre-context gate text for team/ralplan skill docs.

### CI / Test / Docs
- Added Node `20/22` CI matrix for core checks.
- Added required CI lint gate and team/state coverage gate with reporting.
- Expanded tests for idle nudge branch/throttle behavior and team ops contracts.
- Completed multilingual README translations for all 12 languages.

## [0.7.6] - 2026-03-02

### Changed
- Package version bumped to `0.7.6` after `0.7.5` publication.

### Notes
- Detailed release notes prepared in `docs/release-notes-0.7.6.md`, including smoke verification evidence.

## [0.7.5] - 2026-03-02

Generated strictly from commit logs in `main..dev`:

- Commit window: **26 non-merge commits** (`2026-02-28` to `2026-03-02`)
- Diff snapshot (`main...dev`): **55 files changed, +4,437 / -242**
- Source commands:
  - `git rev-list --no-merges --count main..dev`
  - `git diff --shortstat main...dev`
  - `git log --no-merges --date=short --pretty=format:'%ad %h %s' --reverse main..dev`

### Added (from `feat(...)` subjects)
- `c235a5a` feat(team): add dedicated ralph auto-run cleanup policy (#407) (#412)
- `1653aa7` feat(team): add dedicated tmux session mode for worker isolation (#416)
- `7413fe3` feat(team): add per-worker role routing and task decomposition

### Changed / Docs / CI / Refactor
- `0c68a02` docs: OpenClaw integration guide for notifications (#413)
- `56091a4` ci: add CI Status gate job for branch protection (#423)
- `3f6b3fd` refactor(mcp): extract omx_run_team_* to dedicated team-server.ts (#431)
- `6c1c4eb` docs(changelog): update unreleased notes for main...dev

### Fixed (from `fix(...)` subjects)
- `8d3fef0` fix(notifications): native OpenClaw gateway support (#414) (#415)
- `383d79d` fix(tmux): source shell profile (.zshrc/.bashrc) for detached session launch
- `d4f6803` fix(team): revert dedicated tmux session mode, restore split-pane default
- `576ec9c` fix(ralph): exclude option values from CLI task description (#424)
- `6eed3c6` fix(notify-hook): add structured logging for visual-verdict parse/persist failures (#428)
- `b5dc657` fix(team): fix 3 regressions in team/ralph shutdown and resume paths (#430)
- `c3d1220` fix(team): switch dedicated tmux session to opt-in with worker location hint (#432)
- `454e69d` fix(team): force cleanup on failed/cancelled runs, await worktree rollback, refresh dead-worker panes (#438)
- `c8632fa` fix(team): fix leader pane targeting in notify-hook dispatch and runtime fallback (#433, #437) (#439)
- `587ec94` fix(team): harden autoscaling pane cleanup and teardown
- `12dea24` fix(team): preserve layout during scale-up and add regression test
- `f5d47f4` fix(tmux): skip injection when pane returns to shell (#441) (#442)
- `cc64635` fix(tmux): target correct session when spawning team panes
- `d33ecfc` fix(team): remove unused symbols flagged in PR review
- `f0cc833` fix(tmux): restore injection when scoped mode state is missing
- `baeb8e7` fix(skills): restore visual-verdict contract and ralph visual-loop guidance
- `e0c5974` fix(skills): normalize forked OMC references to OMX canonical paths

### Reverts
- `ee72e1f` Revert "fix(team): switch dedicated tmux session to opt-in with worker location hint (#432)"
- `a5f2b77` Revert "fix(skills): restore visual-verdict contract and ralph visual-loop guidance"

### Full `main..dev` commit log (`git log --reverse` history order; not strict date sort)
- `2026-02-28` `c235a5a` feat(team): add dedicated ralph auto-run cleanup policy (#407) (#412)
- `2026-02-28` `8d3fef0` fix(notifications): native OpenClaw gateway support (#414) (#415)
- `2026-03-01` `1653aa7` feat(team): add dedicated tmux session mode for worker isolation (#416)
- `2026-03-01` `0c68a02` docs: OpenClaw integration guide for notifications (#413)
- `2026-03-01` `383d79d` fix(tmux): source shell profile (.zshrc/.bashrc) for detached session launch
- `2026-03-01` `d4f6803` fix(team): revert dedicated tmux session mode, restore split-pane default
- `2026-03-01` `56091a4` ci: add CI Status gate job for branch protection (#423)
- `2026-03-01` `576ec9c` fix(ralph): exclude option values from CLI task description (#424)
- `2026-03-01` `6eed3c6` fix(notify-hook): add structured logging for visual-verdict parse/persist failures (#428)
- `2026-03-01` `b5dc657` fix(team): fix 3 regressions in team/ralph shutdown and resume paths (#430)
- `2026-03-01` `3f6b3fd` refactor(mcp): extract omx_run_team_* to dedicated team-server.ts (#431)
- `2026-03-01` `ee72e1f` Revert "fix(team): switch dedicated tmux session to opt-in with worker location hint (#432)"
- `2026-03-02` `c3d1220` fix(team): switch dedicated tmux session to opt-in with worker location hint (#432)
- `2026-03-02` `454e69d` fix(team): force cleanup on failed/cancelled runs, await worktree rollback, refresh dead-worker panes (#438)
- `2026-03-02` `c8632fa` fix(team): fix leader pane targeting in notify-hook dispatch and runtime fallback (#433, #437) (#439)
- `2026-03-01` `587ec94` fix(team): harden autoscaling pane cleanup and teardown
- `2026-03-02` `12dea24` fix(team): preserve layout during scale-up and add regression test
- `2026-03-02` `f5d47f4` fix(tmux): skip injection when pane returns to shell (#441) (#442)
- `2026-03-02` `7413fe3` feat(team): add per-worker role routing and task decomposition
- `2026-03-02` `cc64635` fix(tmux): target correct session when spawning team panes
- `2026-03-02` `d33ecfc` fix(team): remove unused symbols flagged in PR review
- `2026-03-02` `f0cc833` fix(tmux): restore injection when scoped mode state is missing
- `2026-03-02` `baeb8e7` fix(skills): restore visual-verdict contract and ralph visual-loop guidance
- `2026-03-02` `a5f2b77` Revert "fix(skills): restore visual-verdict contract and ralph visual-loop guidance"
- `2026-03-02` `6c1c4eb` docs(changelog): update unreleased notes for main...dev
- `2026-03-02` `e0c5974` fix(skills): normalize forked OMC references to OMX canonical paths

## [0.7.3] - 2026-02-28

55 files changed. Pipeline orchestrator, uninstall command, team dispatch hardening, and config idempotency.

### Added
- Configurable pipeline orchestrator with stage-based execution (ralph-verify, ralplan, team-exec) (#398).
- `omx uninstall` command with `--dry-run`, `--keep-config`, `--purge`, and `--scope` options (#389).
- Openclaw dispatcher passes originating channel context to webhook hooks (#387).

### Fixed
- CLI subcommand `--help` flag now shows help text instead of executing the command (#404).
- Team idle/dispatch detection parity between Claude and Codex workers (#402).
- Team dispatch lock timeout and binary path mismatch resolved (#401).
- Team dispatch retries on Codex trust prompt instead of rolling back (#395).
- Team dispatch draft consumption verified before marking notified (#392).
- Config generator prevents duplicate OMX blocks on repeated `omx setup` (#386).
- Team operator docs now clarify Claude-pane Enter (`C-m`) can queue while busy and document state-first/safe manual intervention guidance for `$team`.

### Changed
- Deprecated ultrapilot, pipeline, and ecomode modes (#399).
- Removed unused `DEPRECATED_MODE_MAP` from state-server.
- Updated pipeline test state file paths and regenerated catalog.
- Added links to CLI reference, notifications, and workflows in README.

## [0.7.2] - 2026-02-26

Hotfix: team shutdown `--force` flag was not being parsed from CLI arguments.

### Fixed
- Team shutdown `--force` flag now correctly parsed from CLI args instead of being hardcoded to `false` (`src/cli/team.ts`).
- Added `shutdown_gate_forced` audit event when force-bypass is used, closing an observability gap in the event log.

### Changed
- Updated usage string to document `[--force]` option: `omx team shutdown <team-name> [--force]`.
- Added `shutdown_gate_forced` to `TeamEventType` union and `TEAM_EVENT_TYPES` constant.

## [0.7.1] - 2026-02-26

4 files changed. Team dispatch reliability improvements — state-first routing with hook-preferred fallback.

### Changed
- Team dispatch rewritten to be state-first and hook-preferred, improving reliability when leader pane targeting varies (#379).
- Leader mailbox delivery uses hook-preferred dispatch path for consistent message routing (#378).

### Fixed
- Leader fallback parity guarded to only target real pane destinations, preventing dispatch to stale or missing panes (#379).
- Hook dispatch reliability paths hardened with additional error guards and fallback sequencing (#378).

## [0.7.0] - 2026-02-26

153 files changed, +12,852 / -1,044 lines. Major feature additions, comprehensive audit fixes, and hardened reliability.

### Added

#### Team & Scaling
- Dynamic team worker scaling — Phase 1 manual `scale_up` / `scale_down` mid-session (#363).
- Per-worker idle notification forwarded to leader pane (#335).
- Prompt-mode worker launch transport for interactive team workflows (#264).
- Worker model defaults resolved from config with `OMX_TEAM_WORKER_CLI_MAP` (#263).
- Worker hard cap raised to 20 (#343).
- Team shutdown gated on unresolved tasks to prevent premature teardown (#320, #322).
- MSYS2 / Git Bash tmux worker support (#266).
- Centralized team/state contracts module (`contracts.ts`) for shared type definitions (#319, #323).

#### Planning & Execution
- RALPLAN-DR structured deliberation for consensus planning — planner + architect + critic loop (#366).
- Ralplan-first execution gate enforced: ralph blocks implementation until `prd-*.md` and `test-spec-*.md` exist (#261).
- Task-size detector (`task-size-detector.ts`) for pre-execution scoping guidance with dedicated test suite.
- Keyword trigger registry (`keyword-registry.ts`) as canonical single source of truth for all 31 keyword triggers.

#### Notifications
- Full notification engine overhaul from OMC 4.5.x (#373): template engine, idle cooldown, hook-config types, session registry.
- Slack / Discord / Telegram env-var configuration via `buildConfigFromEnv()`.
- Reply listener per-channel gating and credential isolation for disabled channels.
- Skill-active lifecycle tracking in notify hook for auto-continuation (#262).
- Language reminder injection for non-Latin user input (#260).

#### OpenClaw
- OpenClaw gateway integration (`src/openclaw/`) for waking external automations and AI agents on hook events — config, dispatcher, and full test suite.

#### CLI & Setup
- Star-prompt CLI command (`star-prompt.ts`) for prompt management with test coverage.
- Setup simplified from 3 scopes to 2 (user, project) (#245).
- Setup prompts before overwriting existing AGENTS.md (#242).
- Setup `--force` overwrite controls for both agents and skills installation (#275).
- Repo name included in tmux session name for worktree launches (#360, #362).

#### MCP & Code Intelligence
- MCP bootstrap module (`bootstrap.ts`) with auto-start guards (#317).
- Memory validation layer (`memory-validation.ts`) for project memory writes.
- `includeDeclaration` honored in `lsp_find_references` (#299, #327).

#### HUD
- HUD watch render serialization to prevent overlapping writes (#274).
- Quota rendering (5-hour and weekly limit percentages) in focused preset.
- Session duration rendering (seconds / minutes / hours format).
- Last-activity rendering from hudNotify turn timestamps.

#### Infrastructure
- `tsconfig.no-unused.json` — dedicated config for unused-symbol CI gate (#312, #333).
- Session lifecycle hooks with archive and overlay strip on exit.
- Direct coverage for key production modules (#321, #324).
- Dedicated hooks coverage for extensibility dispatcher and loader (#316).

### Changed
- `KEYWORD_TRIGGERS` derived from `KEYWORD_TRIGGER_DEFINITIONS` — template and runtime registry always in sync, eliminating drift.
- Team/swarm keyword detection tightened with intent-aware matching to avoid false triggers on natural language (#292, #356).
- Ralph contract enforces lifecycle invariants and integer counters (#355).
- Ralph contract validation enforced in direct state writers (#296, #353).
- State writes are atomic and serialized via file locking (#354).
- Max-iteration termination enforced in notify hook (#345).
- Canonical targets enforced for alias/merged catalog entries (#318, #344).
- Doctor diagnostics downgrade unattributed tmux orphan warnings (#277).
- HUD delayed reconcile fallback reduced from 10s to 2s.
- Removed unused HUD color helper exports (#280).
- Removed dead TS fallback path from CLI entrypoint (#283).
- Removed production dead code and added unused-symbol CI gate (#312, #333).
- `packageRoot` made ESM-safe without `require()` (#310, #330).
- Tmux hook engine type declarations synced with runtime exports (#313, #328).

### Fixed
- **CI**: Resolved typecheck (6 unused imports) and 7 test failures — HUD NaN/future timestamp handling, state mode validation, slack config `deepStrictEqual`, keyword template-registry sync.
- **Team**: Deterministic prompt worker teardown (#349). Verification protocol wired into runtime completion gates (#298, #351). False prompt-mode resume readiness prevented (#352). Shutdown continues when resize hook unregister fails (#302, #347). Team path guards for explicit state root.
- **Ralph**: Exclusive lock checks fail on malformed state (#357). Lifecycle invariants enforced in direct state writers (#296, #353).
- **Notifications**: Reply config validates and honors enabled channels (#281, #287). Notifier HTTP status and timeout checks enforced (#286). Slack config omits `mention` property when undefined.
- **Hooks**: Plugin dispatch timeout resolution guaranteed (#269). Parent hook plugin import validation skipped correctly (#268). Keyword activation timestamp reset on skill switch (#290).
- **Setup**: Skill overwrite skipped unless `--force` (#275).
- **Code Intelligence**: AST-grep rewrites applied when `dryRun=false` (#295, #358).
- **Code Simplifier**: Untracked files included in selection (#308). CI test failures from `trim()` and `homedir()` resolved.
- **MCP**: Notepad `daysOld` bounds validated (#309, #334).
- **Config**: Windows MCP server paths escaped in `mergeConfig` (#307, #337).
- **Session**: PID-reuse false positives in stale detection fixed (#338).
- **Trace**: Memory usage on large JSONL histories fixed (#336).
- **Tmux**: Hook indices clamped to signed 32-bit range (#240, #241). HUD resize noise quieted on macOS. Signed 32-bit hook hash coercion enforced (#265).
- **Misc**: Lifecycle best-effort failure warnings surfaced (#315, #346). Notify-hook cross-worktree tests isolated from inherited team env.

### Security
- MCP `workingDirectory` handling hardened with validation and allowlist policy (#289).
- Path traversal prevention for state and team tool calls with mode allowlist enforcement.
- HUD dynamic text sanitized to prevent terminal escape injection (#271).

### Tests
- 1,472 tests across 308 suites — all passing.
- New test suites: `scaling.test.ts`, `task-size-detector.test.ts`, `session.test.ts`, `consensus-execution-handoff.test.ts`, `notify-hook-worker-idle.test.ts`, `template-engine.test.ts`, `hook-config.test.ts`, `idle-cooldown.test.ts`, `reply-config.test.ts`, `path-traversal.test.ts`, `memory-server.test.ts`, `memory-validation.test.ts`, `bootstrap.test.ts`, `code-intel-server.test.ts`, `openclaw/*.test.ts`, `star-prompt.test.ts`, `setup-agents-overwrite.test.ts`, `setup-skills-overwrite.test.ts`, `error-handling-warnings.test.ts`, `catalog-contract.test.ts`.
- Code-simplifier hook coverage made deterministic (#311, #348).
- Ralph persistence gate verification matrix in CI.

## [0.6.4] - 2026-02-24

### Fixed
- Team Claude worker startup now explicitly launches with `--dangerously-skip-permissions`, preventing interactive permission prompts during tmux team runs.

### Tests
- Added regression coverage for the worker CLI override path to ensure Claude launch args are translated correctly and Codex-only flags are not forwarded.

## [0.6.3] - 2026-02-24

### Added
- Client-attached HUD reconcile hook for detached-launch initial pane layout reconciliation.

### Fixed
- Hardened detached session resize hook flow to prevent race conditions when tmux windows drift.
- Hardened HUD/team resize reconciliation for consistent pane organization across attach/detach cycles.
- Reduced HUD delayed reconcile fallback from 10s to 2s for faster layout correction.
- Client-attached hook is now tracked and properly unregistered during rollback.

### Tests
- Added tmux session and CLI sequencing tests for resize/reconcile paths.

## [0.6.2] - 2026-02-24

### Fixed
- Team Claude worker launch now uses plain `claude` with no injected launch args, so local `settings.json` remains authoritative.
- Team startup resolution logging is now Claude-aware: Claude paths report `model=claude source=local-settings` and omit `thinking_level`.

### Changed
- Clarified docs for Team worker CLI behavior in README and `skills/team/SKILL.md` to reflect plain-Claude launch semantics.
- Added regression coverage to preserve Codex reasoning behavior while enforcing Claude no-args launch behavior.

## [0.6.1] - 2026-02-23

### Added
- Added a new "What's New in 0.6.0" section to the docs site homepage with highlights for mixed Codex/Claude teammates and reliability updates.

### Changed
- Clarified `skills/team/SKILL.md` docs that `N:agent-type` selects worker role prompts (not CLI choice), and documented `OMX_TEAM_WORKER_CLI` / `OMX_TEAM_WORKER_CLI_MAP` usage for launching Claude teammates.

## [0.6.0] - 2026-02-23

### Added
- Mixed team worker CLI routing via `OMX_TEAM_WORKER_CLI_MAP` so a single `$team` run can launch Codex and Claude workers together (e.g. `codex,codex,claude,claude`).
- Leader-side all-workers-idle nudge fallback for Claude teams, so leader notifications still fire even when worker-side Codex hooks are unavailable.
- Adaptive trigger submit retry guard helper and tests to reduce false-positive resend escalation.

### Changed
- Team trigger fallback now uses a safer ready-prompt + non-active-task gate before adaptive resend.
- Adaptive retry fallback behavior now uses clear-line + resend instead of interrupt escalation in auto mode.

### Fixed
- Pre-assigned worker tasks can now be claimed by their assigned owner in `pending` state, unblocking Codex worker bootstrap claim flow.
- `OMX_TEAM_WORKER_CLI_MAP` parsing now rejects empty entries and reports map-specific validation errors.
- `OMX_TEAM_WORKER_CLI_MAP=auto` now resolves from launch args/model detection and no longer inherits `OMX_TEAM_WORKER_CLI` overrides unexpectedly.
- Team leader nudge targeting now prioritizes `leader_pane_id`, improving reliability with mixed/Claude worker setups.

## [0.5.1] - 2026-02-23

### Added
- **Native worktree orchestration for team mode**: Workers now launch in git worktrees with canonical state-root metadata, enabling true isolation for parallel team workstreams.
- **Cross-worktree team state resolution**: MCP state tools and the notify hook resolve team state across worktrees, so the leader always sees the correct shared state regardless of which worktree a worker is running in.
- **`omx ralph` CLI subcommand**: `omx ralph "<task>"` starts a ralph persistence loop directly from the command line, removing the need to manually invoke the skill inside a session (closes #153).
- **Scoped ralph state with canonical persistence migration**: Ralph state is now scoped per session/worktree and migrated from legacy flat paths to the canonical `.omx/state/sessions/` layout automatically.
- **Claim-safe team transition tool for MCP interop**: New `team_transition_task` MCP tool applies state transitions atomically with claim-token verification, preventing race conditions between concurrent workers.
- **Clean tmux pane output before notifications**: Notification content is sanitized (ANSI escapes, tmux artifacts stripped) before being sent to notification integrations, eliminating garbled messages.
- **Startup codebase map injection hook**: Session start injects a lightweight file-tree snapshot into the agent context so workers have structural awareness of the project without extra exploration turns (closes #136).

### Changed
- **`notify-hook.js` refactored into layered sub-modules**: The monolithic hook script is split into focused modules (event routing, tmux integration, notification dispatch) for maintainability and easier extension (closes #177).
- **`ralplan` defaults to non-interactive consensus mode**: The planning loop no longer pauses for interactive prompts by default; pass `--interactive` to restore the prompt-gated flow (closes #144).
- **Removed `/research` skill**: The `$research` skill has been fully removed. Use `$scientist` for data/analysis tasks or `$external-context` for web searches (closes #148).

### Fixed

#### Security
- **Command injection in `capturePaneContent`** prevented by switching from string shell interpolation to a safe argument array (closes #156).
- **Command injection in notifier** fixed by replacing `exec` string interpolation with `execFile` + args array (closes #157).
- **Stale/reused PID risk in reply-listener**: The process-kill path now verifies process identity before sending signals, preventing an unrelated process from being killed if a PID is recycled (closes #158).
- **Path traversal in MCP state/team tool identifiers**: Tool inputs are validated and normalized to prevent `../` escapes from reaching the filesystem (closes #159).
- **Untracked files excluded from codebase map** to prevent accidental filename leakage of unintended files into agent context.

#### Team / Claim Lifecycle
- Claim lease expiry enforced in task transition and release flows — expired claims are rejected before any state mutation (closes #176).
- Duplicate `task_completed` events from `monitorTeam` eliminated; events are deduplicated at the source (closes #161).
- `claimTask` returns `task_not_found` (not a generic error) for missing task IDs, improving worker error handling (closes #167).
- Claims on already-completed or already-failed tasks are rejected upfront (closes #160).
- Ghost worker IDs (workers that no longer exist) are rejected in `claimTask` (closes #179).
- Terminal → non-terminal status regressions in `transitionTaskStatus` are blocked; once a task reaches `completed`/`failed`, its status cannot be unwound.
- In-progress claim takeover prevented when `expected_version` is omitted from the request (closes #173).
- `releaseTaskClaim` no longer reopens a terminal task — release on a completed/failed task is a no-op (closes #174).
- `task_failed` event is now emitted instead of the misleading `worker_stopped` event on task failure (closes #171).
- `team_update_task` rejects lifecycle field mutations (`status`, `claimed_by`) that arrive without a valid claim token (closes #172).
- `updateTask` payload validation added to prevent partial/corrupted task objects from being persisted (closes #163).
- `team_leader_nudge` added to the `team_append_event` MCP schema enum so the nudge event passes schema validation (closes #175).
- Canonical session names used consistently in `getTeamTmuxSessions` (closes #170).

#### Worktree / CLI
- `--worktree <name>` space-separated argument form is now consumed correctly; previously the branch name was silently dropped (closes #203).
- Orphan `--model` flag dropped from worker argv to prevent duplicate flags causing Codex CLI parse errors (closes #162).
- `spawnSync` sleep replaced with `Atomics.wait` so timing delays work reliably even when the `sleep` binary is absent (closes #164).

#### Hooks / tmux
- Copy-mode scroll and clipboard copy re-enabled in `xhigh`/`madmax` tmux sessions (closes #206).
- Thin orchestrator restored in `notify-hook.js` after refactor inadvertently removed it (closes #205).

#### Dependencies
- `ajv` pinned to `>=8.18.0` and `hono` to `>=4.11.10` via npm `overrides` to resolve transitive vulnerability advisories.

### Performance
- `listTasks` file reads parallelized with `Promise.all`, reducing task-list latency for teams with many tasks (closes #168).

## [0.5.0] - 2026-02-21

### Added
- Consolidated the prompt/skill catalog and hardened team runtime contracts after the mainline merge (PR #137).
- Added setup scope-aware install modes (`user`, `project`) with persisted scope behavior.
- Added spark worker routing via `--spark` / `--madmax-spark` so team workers can use `gpt-5.3-codex-spark` without forcing the leader model.
- Added notifier verbosity levels for CCNotifier output control.

### Changed
- Updated setup and docs references to match the consolidated catalog and current supported prompt/skill surfaces.

### Fixed
- Hardened tmux runtime behavior, including pane targeting and input submission reliability.
- Hardened tmux pane capture input handling (post-review fix).
- Removed stale references to removed `scientist` prompt and `pipeline` skill (post-review fix).

### Removed
- Removed deprecated prompts: `deep-executor`, `scientist`.
- Removed deprecated skills: `deepinit`, `learn-about-omx`, `learner`, `pipeline`, `project-session-manager`, `psm`, `release`, `ultrapilot`, `writer-memory`.

## [0.4.4] - 2026-02-19

### Added
- Added code-simplifier stop hook for automatic refactoring.
- Registered OMX agents as Codex native multi-agent agent roles.

### Fixed
- Fixed team mode notification spam with runtime tests.
- Removed deprecated `collab` flag from generated config.
- Fixed tmux session name handling.

## [0.4.2] - 2026-02-18

### Added
- Added broader auto-nudge stall detection patterns (for example: "next I can", "say go", and "keep driving") with a focused last-lines hot zone.
- Added worker-idle aggregation notifications so team leaders are alerted when all workers are idle/done (with cooldown and event logging).
- Added automatic tmux mouse scrolling for team sessions (opt-out via `OMX_TEAM_MOUSE=0`).

### Fixed
- Fixed worker message submission reliability by adding settle/delay timing before and during submit key rounds.
- Fixed CLI exit behavior by awaiting `main(...)` in `bin/omx.js` so `/exit` terminates cleanly.
- Replaced deprecated `collab` feature references with `multi_agent` across generator logic, docs, and tests.

### Tests
- Added coverage for `all workers idle` notify-hook behavior and expanded auto-nudge pattern tests.
- Added new unit suites for hook extensibility runtime, HUD rendering/types/colors, verifier, and utility helpers.
- Added tests for tmux mouse-mode enablement behavior.

## [0.4.0] - 2026-02-17

### Added
- Added hook extensibility runtime with CLI integration.
- Added example-event test coverage for hook extensions.

### Fixed
- Standardized tmux `send-keys` submission to `C-m` across the codebase.

## [0.3.9] - 2026-02-15

### Changed
- Updated planner handoff guidance to use actionable `$ralph` / `$team` commands instead of the removed `/oh-my-codex:start-work` command.
- Updated team skill docs to describe team-scoped `worker-agents.md` composition (no project `AGENTS.md` mutation).

### Fixed
- Preserved and restored pre-existing `OMX_MODEL_INSTRUCTIONS_FILE` values during team start rollback/shutdown to avoid clobbering leader config.

## [0.3.8] - 2026-02-15

### Fixed
- Fixed `omx` not launching tmux session when run outside of tmux (regression in 0.3.7).

## [0.3.7] - 2026-02-15

### Added
- Added guidance schema documentation for AGENTS surfaces in `docs/guidance-schema.md`.
- Added stronger overlay safety coverage for worker/runtime AGENTS marker interactions.
- Added broader hook and worker bootstrap test coverage for session-scoped behavior.

### Changed
- Defaulted low-complexity team workers to `gpt-5.3-codex-spark`.
- Improved `omx` CLI behavior for session-scoped `model_instructions_file` handling.
- Hardened worker bootstrap/orchestrator guidance flow and executor prompt migration.
- Improved HUD pane dedupe and `--help` launch behavior in tmux workflows.

### Fixed
- Fixed noisy git-branch detection behavior in non-git directories for HUD state tests.
- Fixed merge-order risk by integrating overlapping PR branches conservatively into `dev`.

## [0.2.2] - 2026-02-13

### Added
- Added pane-canonical tmux hook routing tests for heal/fallback behavior.
- Added shared mode runtime context wrapper to capture mode tmux pane metadata.
- Added tmux session name generation in `omx-<directory>-<branch>-<sessionid>` format.

### Changed
- Switched tmux hook targeting to pane-canonical behavior with migration from legacy session targets.
- Improved tmux key injection reliability by sending both `C-m` and `Enter` submit keys.
- Updated `tmux-hook` CLI status output to focus on pane tracking with legacy session visibility.
- Bumped package version to `0.2.2`.
