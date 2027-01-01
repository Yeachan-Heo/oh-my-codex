---
name: ralplan
description: Consensus planning stage for Planner -> Architect -> Critic handoff to $ultragoal
---

# Ralplan (Consensus Planning Alias)

Ralplan is the canonical consensus-planning stage used by Autopilot between `$deep-interview` and `$ultragoal`. It drives Planner, Architect, and Critic planning and records their review lifecycle with **RALPLAN-DR structured deliberation** (short mode by default, deliberate mode for high-risk work). Local lifecycle evidence is not host-issued security authority, but ordinary progression to Ultragoal must remain reachable after the execution-ready plan and sequential review evidence are durable; missing host provenance must not terminalize Ralplan or block cancel, clear, or recovery.

## Usage

```
$ralplan "task description"
```

Standalone advisory planning is explicitly opt-in:

```text
$ralplan --advisory "task description"
```

Advisory runs the same sequential Planner → Architect → Critic review lifecycle, binds the plan and both review artifacts to exact bytes and one tracker-backed iteration, then returns to the caller with `active:false`. It is a cooperative workflow pause, not a security fence or permission system. It never emits a `PreToolUse` allow/block decision, never completes the host consensus gate, never authorizes execution, and never suppresses unrelated host behavior. Terminal state must carry explicit `false` values for the consensus gate, host verification, and execution handoff rather than omitting them. A later concrete affirmative execution request may produce non-authoritative routing context, but it does not persist a permission, rewrite terminal evidence, or create an automatic handoff; quotations, code, examples, documentation, questions, modal requests, negations, and vague approval remain classifier negatives. `approved+proven` requires complete lifecycle digests plus post-write revalidation. Administrative abandonment is append-only, idempotent for prepared or committed journals, and records a separate byte-bound admin event without rewriting the original closeout journal. Real enforcement requires an explicit host-issued, host-verified receipt or capability on a non-user-mintable surface; local Advisory files, prompts, session/thread fields, tracker records, and HERDR observability cannot substitute for it. On Darwin, each Advisory evidence artifact is limited to 128 KiB by the pinned-directory reader; other supported platforms allow up to 8 MiB.

## Flags

- `--interactive`: Enables user prompts at key decision points (draft review in step 2 and final approval in step 6). Without this flag the workflow runs fully automated — Planner → Architect → Critic loop — and outputs the final plan without asking for confirmation.
- `--deliberate`: Forces deliberate mode for high-risk work. Adds pre-mortem (3 scenarios) and expanded test planning (unit/integration/e2e/observability). Without this flag, deliberate mode can still auto-enable when the request explicitly signals high risk (auth/security, migrations, destructive changes, production incidents, compliance/PII, public API breakage).
- `--advisory`: Standalone only. It cannot be combined with Autopilot, Pipeline, Team, Ralph, Ultragoal, execution flags, or unknown flags. Activation requires canonical session, root thread, and turn identity.

## Ontology-heavy review

For requirements semantics, taxonomy, prompt/spec design, policy distinctions, or category-risk architecture, cite the `architect` role agent's read-only review as advisory evidence. Its findings can inform the plan or follow-up evidence when explicitly used, but `$ralplan` records Architect→Critic lifecycle evidence plus configured quality-gate results, and advisory review is never a durable execution authorization.

## Usage with interactive mode

```
$ralplan --interactive "task description"
```

## Behavior

## GPT-5.6 Guidance Alignment

Use the shared workflow guidance pattern: outcome-first framing, concise visible updates for multi-step planning, local overrides for the active workflow branch, evidence-backed planning and validation expectations, explicit stop rules, right-sized implementation/PRD shape, and automatic continuation for safe reversible steps. Ask only for material, destructive, credentialed, external-production, or preference-dependent branches.

This skill runs its own consensus runtime; it does not delegate to a nonexistent Plan consensus mode:

```
omx ralplan run --task <arguments> [--session <id>]
```

The consensus workflow:
1. **Planner** creates an adaptive plan (right-sized to task scope; do not default to exactly five steps) and a compact **RALPLAN-DR summary** before review. Current `[main]` vs `[planner]` behavior: standalone `$ralplan` may be authored by the active main planning lane unless the caller/runtime supplies a dedicated planner routing record; inside `$autopilot`, state field `planning_routing.owner:"planner"` assigns the dedicated `[planner]` whole-plan responsibility for the initial plan and all revisions through the review loop. In an Autopilot Planner handoff, the Leader delegation must name the exact `.omx/plans/prd-<slug>.md` and `.omx/plans/test-spec-<slug>.md` paths with the same slug (or the same timestamp prefix and slug when timestamped), and either the existing `.omx/specs/` file or, when none exists, the actual source artifact (for example under `.omx/context/` or `.omx/interviews/`); Planner must not invent a spec file. The Leader also states the single decision `--ticket: yes|no`. Planner owns authoring, saving, and revising both named plan artifacts and any named existing spec file; the Leader must not turn this into a read-only advice request, prohibit edits to those artifacts, or transcribe/revise the plan. Planner does not implement product or source code. Set `.omx-config.json` `agentModels.planner` to opt into a specific planner model and force dedicated planner ownership for complex Autopilot planning even when `[main]` is not cheap/mini. The RALPLAN-DR summary includes:
   - Principles (3-5)
   - Decision Drivers (top 3)
   - Viable Options (>=2) with bounded pros/cons
   - If only one viable option remains, explicit invalidation rationale for alternatives
   - Deliberate mode only: pre-mortem (3 scenarios) + expanded test plan (unit/integration/e2e/observability)
   For each draft, identify the assigned responsibility explicitly: set `assignment_responsibility:"whole-plan"` when the lane owns the full Ralplan plan. `planning_routing.owner:"planner"` in Autopilot establishes this responsibility for the dedicated Planner lane across initial authoring and revisions. A role label or participation in Ralplan alone does not establish whole-plan responsibility. Bounded researcher, analyst, writer, and quality-gate assignments remain Leader discretion. The initial whole-plan draft may use a fresh Planner lane; revisions to that same plan must continue the saved Planner lane through `reusableRoleLanes.planner` when the host exposes continuation (use whichever of `followup_task`, `send_input`, or `resume_agent` the host provides; do not require a tool it does not expose). Give the revising Planner the current saved plan and the complete relevant structured Architect, Critic, and gate results, including prior verdicts/decisions and unresolved blockers. Preserve existing reports and artifact contents where available; do not require chain-of-thought or transcript retention. If the host cannot continue the saved lane, a replacement may be used with a specific `new_lane_reason` recorded in the draft entry of the planning receipt.

   **Leader decomposition decision:** In an Autopilot Planner handoff, the `--ticket: yes|no` handoff field (not a command-line option) is one decision owned solely by the Leader; the Leader must state it explicitly in the delegation and Planner must not infer or split it. It defaults to `no`; `yes` only when the user asked for tickets or approved creating them in this task, the handoff states the user approved it, and the project actively uses its configured tracker. Without that statement Planner creates no issues. Autopilot must not stop to ask just to offer tickets; it continues with `no`. When yes and a tracker is active, Planner creates issues in the configured Beads system when active; otherwise use `gh issue` only if the project uses GitHub Issues and `gh` is available and authenticated. Planner represents dependencies as a DAG, writes each returned issue URL directly into the body of the named `.omx/specs/` file when one exists, otherwise into the named PRD, keeps the named PRD and test spec coherent, and includes returned issue IDs/URLs in the plan and handoff. Record only identifiers and URLs actually returned by the configured tracker; never fabricate them. If issue creation fails or required tracker/`gh` authentication is unavailable, record the blocker in the named planning artifacts and report it. When no, or no active tracker exists, or the handoff does not state user approval, Planner creates no issues or DAG and adds no fictitious issue links. This Autopilot handoff rule does not change standalone or Main-owned Ralplan semantics.
2. **User feedback** *(--interactive only)*: If `--interactive` is set, use the structured question UI (`omx question` in attached tmux; native structured input outside tmux when available) to present the draft plan **plus the Principles / Drivers / Options summary** before review (Proceed to review / Request changes / Skip review). Otherwise, automatically proceed to review.
**Native role-routing preflight:** Keyword routing may already have selected Ralplan, but it is not authority. Run `omx ralplan preflight --json` only when the native task surface reports `role_routing_unavailable` and this workflow attempts adapted Ralplan Planner, Architect, or Critic authority, adapted role-intent, or adapted consensus authority. On `unsupported_documented_leader_proof`, stop before that adapted authority and use a Codex surface with documented root proof or a reviewed alternative workflow. Do not infer root identity from `session_id`, undocumented `thread_id`, session/pointer/transcript/cwd state, absence of child data, or a prompt label. Ordinary native planning, lifecycle, state, status, health, HUD, runtime, setup, install, sync, and unrelated delegation are outside this preflight boundary and remain governed by existing controls.

**Native role-routing rule:** When the native surface exposes `agent_type` role routing, set `agent_type` to an installed OMX role and never omit it for OMX work. When it does not (`role_routing_unavailable`), do not fabricate `agent_type`. On the exact reviewed Codex releases 0.144.5, 0.145.0, 0.146.1, and 0.148.0-alpha.5, adapted Ralplan Planner, Architect, Critic, role-intent, and consensus authority are unavailable because they lack documented root proof; every other version remains unknown and fails closed. Do not silently weaken routing with a prompt role label or inferred carrier. Use a Codex surface with documented root proof or a reviewed alternative workflow for that authority. A direct `omx ralplan role-intent write` attempt is denied with machine reason `unsupported_documented_leader_proof`.

3. **Architect** reviews for architectural soundness and must provide the strongest steelman antithesis, at least one real tradeoff tension, and (when possible) synthesis — **await completion before step 4**. Launch this as a subsequent role-specific `Architect` subagent and pass the full task statement, context snapshot, PRD/test-spec paths, and relevant prior findings; do not substitute an unvalidated reviewer identity or a short improvised reviewer prompt. In deliberate mode, Architect should explicitly flag principle violations.
4. **Critic** evaluates against quality criteria — run only after step 3 completes. Launch this as a subsequent role-specific `Critic` subagent with the full task statement, context snapshot, PRD/test-spec paths, and the completed Architect review; do not ask the Architect subagent to perform the Critic gate and do not substitute an unvalidated reviewer identity or a short improvised reviewer prompt. Critic must enforce principle-option consistency, fair alternatives, risk mitigation clarity, testable acceptance criteria, and concrete verification steps. In deliberate mode, Critic must reject missing/weak pre-mortem or expanded test plan.
   **Plan quality gates (after step 4):** Read `.omx-config.json` `qualityGates.ralplan` using `omx quality-gates list --stage ralplan --json`. After the Critic review completes, spawn each configured gate skill as a separate subagent with the current plan, task/context, and the **full final reports** of the Architect and Critic lanes. Pass those reports verbatim and in full (persisted artifact paths plus full contents when available), not a paraphrase or bullet summary; a short orientation summary may accompany them but must never replace the primary reports. On re-review, pass the new iteration's complete lane reports together with the prior gate findings. Gates supplement rather than replace those sequential reviewers. Apply an optional `model` only to that custom gate subagent; otherwise inherit the current model. Await results before progressing. **Gate lane reuse remains Leader discretion** unless whole-plan responsibility was explicitly assigned to that gate lane; do not infer responsibility from the configured gate name, model, or mere participation. Bounded gate assignments do not inherit the Planner continuity rule. Record each gate's skill, mode, verdict, summary, and evidence in the planning receipt (`ralplan_consensus_gate.qualityGateResults` stores the per-skill verdict and summary). **Gate verdicts:** `approve` completes normally; `reject` or `iterate` verdicts enter the revise loop (step 5) only for blocking gates. **Unavailable gates** (missing/unresolvable skill, missing or failed executor, invalid native-review evidence) are recorded as visible warnings but do not block progression—neither blocking nor advisory unavailable gates require re-review or handoff delay.

   Example `.omx-config.json` configuration (install the referenced custom skills first):

   ```json
   {
     "qualityGates": {
       "ralplan": [
         "design-audit",
         { "skill": "security-audit", "mode": "blocking" },
         { "skill": "compliance-check", "mode": "advisory", "model": "claude-opus" }
       ]
     }
   }
   ```

5. **Re-review loop** (max 5 iterations): Any non-`APPROVE` Architect verdict (`ITERATE` or `REJECT`), non-`APPROVE` Critic verdict (`ITERATE` or `REJECT`), or a blocking quality gate with `REJECT` or `ITERATE` verdict MUST run the same full closed loop:
   a. Collect Architect, Critic (if available), and quality-gate feedback
   b. Revise the same saved plan with its assigned whole-plan Planner lane. For Autopilot `planning_routing.owner:"planner"`, reuse the original Planner lane for same-plan feedback whenever continuation is available. Continue the prior lane through whichever continuation operation the host exposes (`followup_task`, `send_input`, or `resume_agent`); if none is available, use a fresh lane and record `new_lane_reason` in the draft entry of the planning receipt. Pass the current saved plan and complete relevant structured review/gate feedback, prior verdicts and decisions, and unresolved blockers. Planner saves the revision to the named `.omx/plans/` artifact. Do not retain or request chain-of-thought or transcripts. This rule follows whole-plan assignment responsibility, not mere participation in Ralplan; bounded researchers, analysts, writers, and quality gates remain Leader discretion.
   c. Return to Architect review. **Lane reuse:** continue the prior same-session Architect lane when the host exposes a continuation tool (`followup_task` (`collaboration.followup_task`), `send_input`, or `resume_agent`, whichever the host exposes; never require `resume_agent` (or any specific one) where the host does not expose it). For `multi_agent_v1.send_input`, prepend the exact standalone first line `OMX-RALPLAN-REVIEW-CONTINUATION`, then put the current plan and review task on following lines. If no continuation tool is available or the prior lane cannot be continued, spawn a replacement Architect and record `new_lane_reason` in the planning receipt (same contract as `assertRoleLaneReuse` in `src/ralplan/runtime.ts`). On the native skill path, before spawning the replacement record the structured reason in Ralplan state through the existing `omx state write` surface with `new_lane_reason: { role: "architect", reason_code: "continuation_unavailable" | "requirements_changed" }`; an unexplained same-role replacement emits a visible non-blocking advisory naming the prior child id, the continuation option, and `new_lane_reason`. An unexplained same-role replacement cannot produce a compliant re-review or handoff until the prior lane is continued or `new_lane_reason` is recorded.
   d. Return to Critic evaluation. **Lane reuse:** apply the same rule to Critic: continue the prior same-session Critic lane via `followup_task` (`collaboration.followup_task`), `send_input`, or `resume_agent`, whichever the host exposes; otherwise spawn a replacement Critic and record `new_lane_reason` in the planning receipt. For `multi_agent_v1.send_input`, prepend the exact standalone first line `OMX-RALPLAN-REVIEW-CONTINUATION`, then put the current plan and review task on following lines. On the native skill path, record the same structured `new_lane_reason` state write with `role: "critic"`; an unexplained Critic replacement emits the same non-blocking advisory. An unexplained Critic replacement likewise cannot produce a compliant re-review or handoff without a structured reason. Keep the existing clean first Architect/Critic review and same-reviewer re-review lifecycle.
   e. Re-run the configured quality gates after Critic. Gate lane reuse remains Leader discretion unless whole-plan responsibility was explicitly assigned to that gate lane; configured bounded gates do not inherit the Planner continuity rule. Repeat until Architect returns `APPROVE`, Critic returns `APPROVE`, and no blocking gates return `REJECT` or `ITERATE`, or 5 iterations are reached
   f. If 5 iterations are reached without Critic approval or unresolved blocking gate rejections/iterations, present the best version and unresolved blockers to the user without execution handoff
6. On Critic approval and no blocking quality gates returning `REJECT` or `ITERATE` (unavailable verdicts are recorded as warnings and never block), persist the execution-ready planning artifacts, sequential Architect→Critic evidence, and quality-gate receipt. In standalone interactive Ralplan, present the requested future execution lane. Inside Autopilot, the existing explicit `$autopilot` invocation authorizes the supervised transition to its defining next stage, `$ultragoal`; persist an Autopilot-owned `ralplan_execution_handoff` bound to the same session and review cycle.
7. Record `ralplan_execution_handoff` with `{authorized: true, reason, authorized_at, session_id, review_cycle, source: "autopilot"|"user"}`. `source:"autopilot"` is valid only for a supervised active Autopilot run whose current phase is `ralplan`; it does not claim host-consensus authority.
8. Transition to `$ultragoal` after the durable plan, sequential approvals, and bound execution handoff exist. Do not implement directly inside Ralplan.

> **Important:** Steps 3 and 4 MUST run sequentially as role-specific subagents. Do NOT issue both agent calls in the same parallel batch. Always await the subsequent `Architect` result before invoking the subsequent `Critic`; their completed approvals establish local lifecycle evidence only and cannot satisfy the durable execution gate.

**Resume and continue rule:** When Ralplan is resumed with `latest_architect_verdict` set to `iterate` or `reject` and planning is incomplete, the next action is Planner revision (step 5b) followed by Architect review (step 5c), not a refusal or halt. This ensures that incomplete plans with non-APPROVE Architect feedback automatically proceed to revision and re-review.

## Planning/Execution Boundary

`$ralplan` is a planning mode. While ralplan is active and no explicit execution handoff is active, implementation-focused write tools are out of scope. Ralplan may inspect the repository and may write only planning artifacts such as `.omx/context/`, `.omx/plans/`, `.omx/specs/`, and required `.omx/state/` records.

The canonical flow is:

```
$ralplan -> local Architect→Critic lifecycle evidence -> bound execution handoff -> $ultragoal
```

Before any execution lane begins, ralplan must emit terminal planning state (complete, paused, failed, or waiting for input) and the durable handoff record below. Do not continue from consensus planning into direct code edits in the same ralplan session.

## Durable Consensus Handoff Contract

Ralplan is not complete, skippable, or ready for execution merely because `.omx/plans/prd-*.md` and `.omx/plans/test-spec-*.md` exist. Those files are planning artifacts, not consensus evidence.

Before any Autopilot, Ultragoal, Team, or implementation handoff, persist a durable handoff record that distinguishes:

- `planning_artifacts`: PRD/test-spec paths.
- `ralplan_architect_review`: the completed Architect review with an approving verdict.
- `ralplan_critic_review`: the completed Critic review with an approving verdict, recorded only after the Architect review.
- `ralplan_execution_handoff`: persist `{authorized: true, reason: "<rationale>", authorized_at: "<ISO timestamp>", session_id: "<current session>", review_cycle: <matching lifecycle cycle>, source: "autopilot"|"user"}`. Autopilot may issue this only for its own supervised `ralplan` phase; standalone Ralplan uses `source:"user"`.
- `ralplan_consensus_gate.complete` records lifecycle completion after the sequential Architect and Critic approvals. It is not a host-security claim. Locally authored JSON/env/prompt/tracker/transcript/receipt-shaped evidence must never be described as host-issued authority.

If Architect is missing/blocked, keep the workflow in Architect review or report that blocker. If Architect returned `ITERATE` or `REJECT`, continue the re-review loop with Planner revision (step 5b). If Critic is missing/blocked/non-approving or a blocking quality gate returned `REJECT` or `ITERATE`, keep the workflow in re-review or report the max-iteration outcome. After both reviews approve and no blocking quality gates return `REJECT` or `ITERATE` (unavailable verdicts are recorded as visible warnings and do not block), execution begins only when the matching `ralplan_execution_handoff` is durable. Existing plan/test-spec files alone are never permission to skip Ralplan or execute.

This skill owns the consensus sequence and handoff contract above. `$plan` provides lightweight planning and plan review; it does not expose a consensus mode.

## Goal-Mode Follow-up Suggestions

When a bound `ralplan_execution_handoff` permits execution, include product-facing goal-mode suggestions alongside coordinated Team execution. Record the requested lane and persist the handoff without claiming host-issued authority.

- `$ultragoal` — **default goal-mode follow-up** for implementation or general goal-oriented follow-up plans that should become durable Codex/OMX goals with sequential completion tracking.
- `$autoresearch` — research-project follow-up when the plan centers on a question, literature/reference gathering, evaluator-backed research, or a professor/critic-style research deliverable. (`$autoresearch-goal` was retired to a sunset stub in OMX 0.21.)
- `$performance-goal` — optimization/performance follow-up when the plan centers on speed, latency, throughput, memory, benchmark, or other measurable performance work.

Use `$ultragoal` for durable goal tracking and `$team` for coordinated parallel implementation. When combined, Ultragoal owns the ledger and Team returns checkpoint-ready execution evidence.
Use the available-agent-types roster to produce explicit role/staffing allocation, reasoning-by-lane guidance, concrete launch hints (including `omx team` when parallel delivery is justified), and team verification responsibilities for any future receipt-authorized execution path.

## Pre-context Intake

Before consensus planning or execution handoff, ensure a grounded context snapshot exists:

1. Derive a task slug from the request.
2. Reuse the latest relevant snapshot in `.omx/context/{slug}-*.md` when available.
3. If none exists, create `.omx/context/{slug}-{timestamp}.md` (UTC `YYYYMMDDTHHMMSSZ`) with:
   - task statement
   - desired outcome
   - known facts/evidence
   - constraints
   - unknowns/open questions
   - likely codebase touchpoints
4. If ambiguity remains high, gather brownfield facts first. `omx explore` is deprecated; use normal repository inspection tools/subagents for simple read-only repository lookups and `omx sparkshell` only for explicit shell-native read-only evidence. Then run `$deep-interview --quick <task>` before continuing.
5. If the plan depends on official docs, version-aware framework guidance, best practices, or external dependency behavior, use `$best-practice-research` as the bounded evidence wrapper and auto-delegate `researcher` for the official/upstream lookup before finalizing the planning handoff so execution does not start from repo-local recall alone.
6. If a prior `$autoresearch` run exists, treat its approved artifact as evidence for the plan. Read historical artifacts from `$autoresearch-goal` only as compatibility input. Do not include Autoresearch as a final architecture or runtime component unless the user explicitly requested ongoing research automation; otherwise synthesize the evidence into the `$ralplan` ADR, risks, and verification steps.

Do not hand off to execution modes until this intake is complete; if urgency forces progress, explicitly document the risk tradeoffs.

## Routing boundary

Ordinary scoped tasks stay in the direct execution lane described by `templates/AGENTS.md`.
Explicit workflow requests follow the keyword registry (`src/hooks/keyword-registry.ts`) and their owning skill contracts; this card does not define a second activation table.
Once Ralplan is active, preserve the planning/execution and consensus handoff requirements above. A conversational “just do it” is not a substitute for the required review evidence.

## Scenario Examples

**Good:** The user says `continue` after the workflow already has a clear next step. Continue the current branch of work instead of restarting or re-asking the same question.

**Good:** The user changes only the output shape or downstream delivery step (for example `make a PR`). Preserve earlier non-conflicting workflow constraints and apply the update locally.

**Bad:** The user says `continue`, and the workflow restarts discovery or stops before the missing verification/evidence is gathered.

## Quality Gates

Custom quality gates can be configured for the ralplan Architect→Critic review stage via `.omx-config.json` under `qualityGates.ralplan`. Gate entries can be plain skill-name strings (blocking mode) or objects with explicit `mode` and optional `model` override: `{"skill": "name", "mode": "blocking|advisory", "model": "claude-opus"}`. These gates belong to Ralplan, not lightweight `$plan` modes. See [Custom Quality Gates Configuration](https://github.com/Yeachan-Heo/oh-my-codex/blob/dev/docs/reference/omx-config-quality-gates.md) for complete details and examples.
