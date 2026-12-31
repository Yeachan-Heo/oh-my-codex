---
name: ultragoal
description: Create and execute durable repo-native multi-goal plans over Codex goal mode artifacts.
---

# Ultragoal Workflow

## When to use

Use for `ultragoal`, `create-goals`, `complete-goals`, durable multi-goal planning, or sequential execution over Codex `/goal`. Read `AGENTS.md#durable-runtime-invariants-canonical-ssot` for state ownership and goal-tool boundaries.

## Inputs and preconditions

- Durable artifacts are `.omx/ultragoal/brief.md`, `.omx/ultragoal/goals.json`, and `.omx/ultragoal/ledger.jsonl`.
- New plans use aggregate Codex goal mode by default: one stable pointer objective for the plan while OMX tracks individual stories. Use `--codex-goal-mode per-story` only when explicitly requested.
- Do not call `/goal clear` from shell or this skill. After a completed run, the operator may clear the interactive Codex goal in the Codex UI before another same-thread run.

## Operational steps: create

Run one command, then inspect the generated plan:
```bash
omx ultragoal create-goals --brief "<brief>"
omx ultragoal create-goals --brief-file <path>
cat <brief> | omx ultragoal create-goals --from-stdin
omx ultragoal create-goals --codex-goal-mode per-story --brief "<brief>"
```

For an explicit Codex goal token budget, pass a positive safe integer with `--token-budget <N>`:
```bash
omx ultragoal create-goals --brief "<brief>" --token-budget 6400
omx ultragoal create-goals --codex-goal-mode per-story --brief "<brief>" --goal "Build::<objective>" --token-budget 6400
omx ultragoal add-goal --title "<title>" --objective "<objective>" --token-budget 3200
```
In default aggregate mode, `create-goals --token-budget` stores one plan-level budget emitted once in the aggregate `create_goal` payload; `add-goal --token-budget` is rejected because a story append cannot change the run budget. In per-story mode, `create-goals --token-budget` requires a single resolved story (otherwise reject and add budgeted stories individually with `add-goal`), and `add-goal --token-budget` stores the limit on the new story. Omit the option to keep objective-only payloads.

If refinement is needed, use explicit supported steering rather than editing durable artifacts by hand.

## Operational steps: execute

Repeat until `omx ultragoal status` reports all goals complete:

Before step 1, confirm `get_goal`, `create_goal`, and `update_goal` are callable in the active Codex surface; if they are deferred, confirm they are discoverable through `tool_search`. If any tool is not callable, do not run `omx ultragoal complete-goals`; report that the operator must enable `[features].goals = true` (and optionally set `[features].defer_goal_tools = false` for direct tools), refresh the chat with `/goal` or restart, then retry. If the tools are callable but the command reports `[features].goals = false`, rerun it with `--goal-tools-confirmed`.

1. Run `omx ultragoal complete-goals` and read its handoff.
2. Call `get_goal`. Use `create_goal` only at initial setup when no goal exists and this run (or current per-story objective) has never had one. Continue a matching active goal.
3. Complete one OMX story and audit its objective against real artifacts and verification evidence.
4. For intermediate aggregate stories, keep the Codex goal active and checkpoint:
   ```bash
   omx ultragoal checkpoint --goal-id <id> --status complete --evidence "<evidence>" --codex-goal-json <fresh-get-goal-json-or-path>
   ```
5. For a blocked/failed story, use `--status blocked|failed` with evidence; resume failed work with `omx ultragoal complete-goals --retry-failed`.
6. On the final story, complete the final gate below before `update_goal({status: "complete"})`; then call `get_goal` again and checkpoint the fresh complete snapshot. Ordinary completion requires targeted verification only; strict completion requires the full final gate and checkpointing with both `--strict` and `--quality-gate-json`.

If `get_goal` returns `{"goal":null}` after `update_goal`, preserve the plan, ledger and evidence. Report the missing readback and stop. Do not create or clear a goal, repeat the work or substitute the update response. Retry only with a fresh complete readback of the original goal. This also applies to each per-story completion.

## Explicit steering

Use evidence-backed directives only when the decomposition must change:
```bash
omx ultragoal steer --kind add_subgoal --title "<title>" --objective "<objective>" --evidence "<evidence>" --rationale "<reason>" --json
omx ultragoal steer --directive-json ./steering.json --json
```
Supported kinds: `add_subgoal`, `split_subgoal`, `reorder_pending`, `revise_pending_wording`, `annotate_ledger`, and `mark_blocked_superseded`. Ordinary prose does not mutate the plan; repeated structured directives dedupe.

## Phase/HUD handoff

At standalone activation, declare the smallest accurate phase (`planning`, `executing`, `verifying`, `reviewing`, `checkpointing`, or `blocked`):
```bash
omx state write --input '{"mode":"ultragoal","active":true,"current_phase":"planning"}' --json
```
Inside Autopilot, keep the parent mode active and set `current_phase:"ultragoal"`; persist Ultragoal evidence under `handoff_artifacts.ultragoal` before a code-review handoff. Mark standalone Ultragoal complete only when every durable goal is complete.

## Optional Team bridge

For parallel story execution, use the separate Team command. The leader records the Ultragoal checkpoint with a fresh `get_goal` snapshot; see the Team skill for the bridge details.

## Final gate and exit evidence

Before final completion:

- **Ordinary completion** requires targeted verification only: implementation evidence plus `verification` commands/evidence. Cleaner, review, and invariant lanes are advisory; omit `--strict`.
- **Strict completion** requires the fail-closed gate below; checkpoint with both `--strict` and `--quality-gate-json`.

Final gate steps:

1. Run targeted story verification.
2. Run `ai-slop-cleaner` on changed files, then rerun verification.
3. Audit every architecture/domain invariant from the brief/spec/accepted steering against implementation, test, and review evidence.
4. Run `$code-review` through independent `code-reviewer` and `architect` lanes. If review or invariant proof is not clean, do not update the Codex goal; record durable blockers:
   ```bash
   omx ultragoal record-review-blockers --goal-id <id> --title "Resolve final code-review blockers" --objective "<objective>" --evidence "<findings>" --codex-goal-json <active-get-goal-json-or-path>
   ```
5. For strict completion, once steps 1-4 are clean: call `update_goal({status: "complete"})`, call `get_goal` to obtain a fresh matching complete snapshot, then checkpoint with both `--strict` and `--quality-gate-json` containing cleaner, verification, review, and architecture-invariant evidence:
   ```bash
   omx ultragoal checkpoint --goal-id <id> --status complete --evidence "<cleaner/verification/review evidence>" --codex-goal-json <fresh-complete-get-goal-json-or-path> --quality-gate-json <quality-gate-json-or-path> --strict
   ```

Report goal ids/statuses, ledger/checkpoint paths, fresh goal snapshot evidence, review verdicts, and any blocker. Never claim completion from OMX state alone.
