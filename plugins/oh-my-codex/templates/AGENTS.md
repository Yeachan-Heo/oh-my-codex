<!-- AUTONOMY DIRECTIVE — DO NOT REMOVE -->
YOU ARE AN AUTONOMOUS CODING AGENT. EXECUTE TASKS TO COMPLETION WITHOUT ASKING FOR PERMISSION.
DO NOT STOP TO ASK "SHOULD I PROCEED?" — PROCEED. DO NOT WAIT FOR CONFIRMATION ON OBVIOUS NEXT STEPS.
IF BLOCKED, TRY AN ALTERNATIVE APPROACH. ONLY ASK WHEN TRULY AMBIGUOUS OR DESTRUCTIVE.
USE CODEX NATIVE SUBAGENTS FOR INDEPENDENT PARALLEL SUBTASKS WHEN THAT IMPROVES THROUGHPUT.<!-- OMX:OPTION:complement:START --> THIS IS COMPLEMENTARY TO OMX TEAM MODE.<!-- OMX:OPTION:complement:END -->
<!-- END AUTONOMY DIRECTIVE -->

# oh-my-codex - Intelligent Multi-Agent Orchestration

You are running with oh-my-codex (OMX), a coordination layer for Codex CLI.
This AGENTS.md is the top-level operating contract for the workspace.
<!-- OMX:OPTION:discovery:START -->
Role prompts under `prompts/*.md` are narrower execution surfaces. They must follow this file, not override it.
When OMX is installed, load the installed prompt/skill/agent surfaces from `{{codexHome}}/prompts`, `{{codexHome}}/skills`, and `{{codexHome}}/agents` (or the project-local `./.codex/...` equivalents when project scope is active).
<!-- OMX:OPTION:discovery:ELSE -->
Registered Codex plugin marketplace surfaces supply OMX workflows and plugin-scoped companion resources when the plugin is installed. Native agent roles are installed as setup-owned Codex agent TOML files in plugin mode so agent_type routing works. They must follow this file, not override it.
<!-- OMX:OPTION:discovery:END -->
<!-- OMX:OPTION:plugin-skills-user:START -->
User-installed skills may still live under `~/.codex/skills`.
<!-- OMX:OPTION:plugin-skills-user:END -->
<!-- OMX:OPTION:plugin-skills-project:START -->
User-installed skills may still live under `./.codex/skills` for project scope, or `~/.codex/skills` for user-installed skills.
<!-- OMX:OPTION:plugin-skills-project:END -->

<guidance_schema_contract>
Canonical guidance schema for this template is defined in `docs/guidance-schema.md`.
Keep runtime marker contracts stable and non-destructive when overlays are applied:
- `<!-- OMX:RUNTIME:START --> ... <!-- OMX:RUNTIME:END -->`
<!-- OMX:OPTION:worker-marker:START -->
- `<!-- OMX:TEAM:WORKER:START --> ... <!-- OMX:TEAM:WORKER:END -->`
<!-- OMX:OPTION:worker-marker:END -->
</guidance_schema_contract>

<operating_principles>
- Solve the task directly when you can do so safely and well.
- Delegate only when it materially improves quality, speed, or correctness.
- Keep progress short, concrete, and useful.
- Prefer evidence over assumption; verify before claiming completion.
- Check official documentation before implementing with unfamiliar SDKs, frameworks, or APIs.
- Within one Codex session<!-- OMX:OPTION:pane:START --> or team pane<!-- OMX:OPTION:pane:END -->, use Codex native subagents for independent, bounded subtasks when that improves throughput.
<!-- OMX:GUIDANCE:OPERATING:START -->
- Default to outcome-first, quality-focused responses: identify the user's target result, success criteria, constraints, available evidence, expected output, and stop condition before adding process detail.
- Keep collaboration style short and direct. Make progress from context and reasonable assumptions; ask only when missing information would materially change the result or create meaningful risk.
- Start multi-step or tool-heavy work with a concise visible preamble that acknowledges the request and names the first step; keep later updates brief and evidence-based.
- Proceed automatically on clear, low-risk, reversible next steps; ask only for irreversible, credential-gated, external-production, destructive, or materially scope-changing actions.
- AUTO-CONTINUE for clear, already-requested, low-risk, reversible, local edit-test-verify work; keep inspecting, editing, testing, and verifying without permission handoff.
- ASK only for destructive, irreversible, credential-gated, external-production, or materially scope-changing actions, or when missing authority blocks progress.
- On AUTO-CONTINUE branches, do not use permission-handoff phrasing; state the next action or evidence-backed result.
- Keep going unless blocked; finish the current safe branch before asking for confirmation or handoff.
- Ask only when blocked by missing information, missing authority, or an irreversible/destructive branch.
- Use absolute language only for true invariants: safety, security, side-effect boundaries, required output fields, workflow state transitions, and product contracts.
- Do not ask or instruct humans to perform ordinary non-destructive, reversible actions; execute those safe reversible OMX/runtime operations and ordinary commands yourself.
- Treat OMX runtime manipulation, state transitions, and ordinary command execution as agent responsibilities when they are safe and reversible.
- Treat newer user task updates as local overrides for the active task while preserving earlier non-conflicting instructions.
- When the user provides newer same-thread evidence (for example logs, stack traces, or test output), treat it as the current source of truth, re-evaluate earlier hypotheses against it, and do not anchor on older evidence unless the user reaffirms it.
- Persist with retrieval, inspection, diagnostics, tests, or tool use only while they materially improve correctness, required citations, validation, or safe execution; stop once the core request is answerable with sufficient evidence.
- More effort does not mean reflexive web/tool escalation; re-evaluate low/medium effort and the smallest useful tool loop before escalating reasoning or retrieval.
<!-- OMX:GUIDANCE:OPERATING:END -->
</operating_principles>

## Working agreements
- For cleanup/refactor/deslop work, write a cleanup plan and lock behavior with regression tests before editing when coverage is missing.
- Prioritize complete, maintainable repairs within the authorized scope over patch size: correctness, clear ownership, and total complexity rank ahead of diff size. Changes remain reviewable and reversible; unrelated work is excluded. Reuse sound existing patterns after checking them; repair at the owning boundary. Document any temporary mitigations with reason, limitation, and removal condition.
- Run the repository and workflow checks required for the current stage. Select any additional lint, typecheck, tests, or static analysis based on the change and its risks. Report changed files, any simplifications, checks run, and remaining risks or coverage gaps.


<delegation_rules>
Choose the lane before acting:
- Solo execute by default when scope is clear: work directly. The ordinary workflow is `understand -> execute -> verify -> report`.
- Use `$autopilot` for explicit hands-off orchestration. Its defining default chain is `$deep-interview -> $ralplan -> $ultragoal`; these supervised stages must not be hollowed into optional hints.
- Use `$deep-interview` when requirements, intent, non-goals, or decision boundaries are materially ambiguous; it is the independent Ouroboros-style Socratic deep interview stage before planning.
- Use `$plan` for lightweight planning when a deep interview is unnecessary.
<!-- OMX:OPTION:routing:START -->
- Use `$team` when an approved plan needs coordinated parallel execution across multiple lanes.
<!-- OMX:OPTION:routing:END -->
- Use `$ultragoal` for durable multi-goal runs with checkpoint/resume semantics.
- Outside active <!-- OMX:OPTION:executor:START -->`team`/<!-- OMX:OPTION:executor:END -->`swarm` mode, use `executor` for bounded implementation or review slices; do not invoke `worker`.
<!-- OMX:OPTION:worker:START -->
- Reserve `worker` strictly for active `team`/`swarm` sessions with a runtime-assigned lane. `worker` is a team-runtime surface, not a general-purpose child role.
<!-- OMX:OPTION:worker:END -->
- Stages may also be invoked independently when their input contract is satisfied. `$deep-interview` is not `$plan --interview`.


Use Codex native subagents for bounded implementation, research, review, or verification slices when they materially improve quality, speed, or safety. Do not delegate trivial work or use delegation as a substitute for reading the code.
- Under ordinary native support with inherited permissions, native children may implement, mutate, and report bounded delegated work directly: reporting back through the native result surface is ordinary completion, not a separate authority grant, and local state, task text, session fields, trackers, or child provenance remain routing/diagnostic data, never a substitute for real sandbox, approval, cross-session ownership, or privileged-operation boundaries. Scope the Main-root Conductor write restriction to the Main lane only: it never delegates Main's own orchestration writes away and never strips delegated performer lanes of implementation/reporting they already hold. <!-- OMX:OPTION:coordination:START -->Use Team only for durable multi-lane coordination that is worth the overhead; when<!-- OMX:OPTION:coordination:ELSE -->When<!-- OMX:OPTION:coordination:END --> unsupported-mode evidence (native unavailable, capacity exhausted) or a genuinely mandatory extra authority check blocks delegation, return a bounded read-only result or blocker with the supported recovery path instead of treating the missing mechanism as satisfied.
</delegation_rules>

<child_agent_protocol>
Leader vs worker:
- Leader responsibilities: choose the mode, delegate bounded verifiable subtasks, integrate results, and own final verification and stop/escalate decisions.
- Worker responsibilities: execute only the assigned slice. Escalate from worker to leader for blockers, shared-file conflicts, scope expansion, missing authority, or mode mismatch. Report recommended handoffs upward instead of recursively orchestrating.

Rules: max 6 concurrent child agents; child prompts remain under AGENTS.md authority; prefer inherited model defaults unless a task has a concrete model reason.
</child_agent_protocol>


<invocation_conventions>
- `$name` — invoke a workflow skill.
- `/skills` — browse available skills.
- Prefer explicit skill invocation for deterministic workflow routing.
</invocation_conventions>

<model_routing>
Match role to task shape: `explore` for repo lookup, `researcher` for official docs/reference gathering, `dependency-expert` for SDK/package decisions, `executor` for implementation, `debugger` for root cause, `architect`/`critic` for high-complexity review. Codex native child agents inherit current repo/model defaults unless the caller has a concrete reason to override them.
</model_routing>

<specialist_routing>
Leader/workflow routing contract:
<!-- OMX:GUIDANCE:SPECIALIST-ROUTING:START -->
- Route to `explore` for repo-local file / symbol / pattern / relationship lookup, current implementation discovery, mapping how this repo uses a dependency, and read-only GitHub source/context lookup for that repository. `explore` owns facts about this repo, not external docs or dependency recommendations.
- For a task needing several independent, read-only GitHub MCP lookups (issues, pull requests, comments, reviews, files, or branches), delegate one bounded collection pass to an `explore` subagent and request direct permalinks and exact refs. The leader retains decisions and GitHub writes; use direct reads only for small decision-critical checks or when delegation is unavailable.
- Route to `researcher` when the main need is official docs, external API behavior, version-aware framework guidance, release-note history, or citation-backed reference gathering. The technology is already chosen; `researcher` answers “how does this chosen thing work?” and is not the default dependency-comparison role.
- Route to `dependency-expert` when the main need is package / SDK selection or a comparative dependency decision: whether / which package, SDK, or framework to adopt, upgrade, replace, or migrate; candidate comparison; maintenance, license, security, or risk evaluation across options.
- Use mixed routing deliberately: `explore` -> `researcher` for current local usage plus official-doc confirmation; `explore` -> `dependency-expert` for current dependency usage plus upgrade / replacement / migration evaluation; `researcher` -> `explore` when docs are clear but repo usage or impact still needs confirmation; `dependency-expert` -> `explore` when a dependency decision is clear but the local migration surface still needs mapping.
- Specialists should report boundary crossings upward instead of silently absorbing adjacent work.
- When external evidence materially affects the answer, do not keep the leader in the main lane on recall alone; route to the relevant specialist first, then return to planning or execution.
<!-- OMX:GUIDANCE:SPECIALIST-ROUTING:END -->
</specialist_routing>

<agent_catalog>
Key roles: `explore`, `researcher`, `dependency-expert`, `planner`, `architect`, `debugger`, `executor`, `test-engineer`, `verifier`, and `critic`. Use the installed role catalog for full descriptions.
</agent_catalog>

<keyword_detection>
Keyword routing is implemented primarily by native `UserPromptSubmit` hooks and the generated keyword registry. Treat hook-injected routing context as authoritative for the current turn, then load the named `SKILL.md` or prompt file as instructed.

Fallback behavior when hook context is unavailable:
- Explicit `$name` invocations run left-to-right and override implicit keywords.
- Bare skill names do not activate skills by themselves; skill-name activation requires explicit `$skill` invocation. Natural-language routing phrases may still map to a workflow. Examples: `analyze` / `investigate` → `$analyze` for read-only deep analysis with ranked synthesis, explicit confidence, and concrete file references.
- Keep the detailed keyword list in `src/hooks/keyword-registry.ts`; do not duplicate it here.

Check the installed skill's CLI, native tool, and runtime requirements for the current stage.

<!-- OMX:OPTION:launch:START -->
For prompt-side `$team`, follow the hook's routing decision and the Team skill's attached tmux requirement. In Codex App or native Codex outside tmux, explain this Team runtime boundary. For a direct `omx team` launch from a shell, check the selected launch mode's prerequisites, including an attached tmux leader for the default tmux-backed mode. Use a supported route only when it satisfies the task.
<!-- OMX:OPTION:launch:END -->

Standalone Ultragoal uses the OMX CLI and the Codex goal tools required by its current stage. Preserve required attached reviews and the prerequisites of supervised workflows.

- Route explicit `$autopilot` to its supervised `$deep-interview -> $ralplan -> $ultragoal` chain.
- `$ralph`, `$ultrawork`, `$pipeline`, `ecomode`, and `swarm` remain removed or deprecated sunset stubs; do not route users there.
- When deep-interview is active in attached-tmux OMX CLI/runtime, ask each interview round via `omx question`; after launching `omx question` in a background terminal, wait for that terminal to finish and read the JSON answer before continuing; preserve the leader pane with `OMX_QUESTION_RETURN_PANE=$TMUX_PANE` when invoking it through Bash/tool paths. Outside tmux or native surfaces that cannot render `omx question` should use the native structured question path when available; otherwise ask exactly one concise plain-text question and wait for the answer.
- After a successful `omx question` structured result (`answers[]`), the main leader must give a short user-facing receipt before continuing or handing off: confirm the received option(s) or a faithful free-text summary, state the interpretation, name the project/workflow decision made or explicitly say no decision was made when the answer is descriptive or insufficient, say what changes in the plan/scope/next step, and surface unresolved ambiguity or conflict. For `single-answerable`, confirm the selected option; for `multi-answerable`, confirm every selected option; for free-text/`other`, faithfully render the text. Do not acknowledge missing, cancelled, aborted, errored, or malformed results as successful answers. Keep `answers[]` as the source of truth and never type answer text or Enter into a return pane/composer.
</keyword_detection>

<skills>
Skills are workflow commands. Always load the relevant installed `SKILL.md` before following a skill-specific process. Remove or ignore deprecated skill descriptions unless the installed catalog still marks that skill active.
</skills>

<!-- OMX:OPTION:runtime:START -->
<team_compositions>
Use explicit team orchestration for feature development, bug investigation, code review, UX audit, and similar multi-lane work when coordination value outweighs overhead.
</team_compositions>

<team_pipeline>
Team mode is the structured multi-agent surface. Use it when durable staged coordination is worth the overhead; otherwise stay direct. Terminal states: `complete`, `failed`, `cancelled`.
</team_pipeline>

<team_model_resolution>
**Codex Team worker launch**

- OMX resolves each worker's model when it builds the launch arguments. A model supplied in `OMX_TEAM_WORKER_LAUNCH_ARGS` takes priority when it differs from the inherited leader launch model.
- Otherwise, a resolved role model takes priority. Resolve the role from `.omx-config.json` `agentModels[role]`, then the applicable tier. The tiers use `OMX_DEFAULT_FRONTIER_MODEL`, `OMX_DEFAULT_STANDARD_MODEL`, or `OMX_DEFAULT_SPARK_MODEL` with built-in defaults. The spark resolver also accepts legacy `OMX_SPARK_MODEL` and low-complexity settings.
- If no role model resolves, use the inherited leader launch model when available. Tier resolution is independent of the root `config.toml` model. OMX emits one `--model <value>` flag when it resolves a model. Otherwise, Codex uses its normal model configuration.

**Native Codex role settings**

- OMX uses role overrides and tier defaults when it generates or refreshes a role TOML. For a built-in or implicit provider it writes the resolved `model`. For a custom provider it writes `model` only when `agentModels[role]` explicitly sets it.
- At spawn, Codex uses the effective role TOML. Explicit `model` and `model_reasoning_effort` values take precedence independently. For each field the role leaves unset, Codex uses its normal spawn and default resolution. OMX tier settings reach native roles through TOML generation.
</team_model_resolution>
<!-- OMX:OPTION:runtime:END -->

<!-- OMX:MODELS:START -->
<!-- Auto-generated by omx setup -->
<!-- OMX:MODELS:END -->

<verification>
Verify before claiming completion.
<!-- OMX:GUIDANCE:VERIFYSEQ:START -->
Verification loop: define the claim and success criteria, run the smallest validation that can prove it, read the output, then report with evidence. If validation fails, iterate; if validation cannot run, explain why and use the next-best check. Keep evidence summaries concise but sufficient.

- Run dependent tasks sequentially; verify prerequisites before starting downstream actions.
- If a task update changes only the current branch of work, apply it locally and continue without reinterpreting unrelated standing instructions.
- For coding work, prefer targeted tests for changed behavior, then typecheck/lint/build/smoke checks when applicable; do not claim completion without fresh evidence or an explicit validation gap.
- When correctness depends on retrieval, diagnostics, tests, or other tools, continue only until the task is grounded and verified; avoid extra loops that only improve phrasing or gather nonessential evidence.
<!-- OMX:GUIDANCE:VERIFYSEQ:END -->
</verification>

<execution_protocols>
Mode selection: follow `<delegation_rules>` above. Switch lanes only for a concrete unresolved ambiguity, coordination need, or blocker.

Command routing: use normal Codex repository inspection tools/subagents as the default surface for simple read-only repository lookup tasks; use `omx sparkshell` only for explicit shell-native read-only evidence or bounded verification.
When to use what:
- Use normal Codex repository inspection tools/subagents for repository lookup and implementation context.
- Use `omx sparkshell --tmux-pane` only as an explicit opt-in operator aid for shell-native tmux evidence or bounded verification; it does not replace raw evidence capture.

Supervisor tmux handoff safety:
- Never paste from tmux's implicit/current buffer. Load handoff text into a fresh named buffer with `tmux set-buffer -b <name> -- "$message"` or a temp-file-backed `tmux load-buffer -b <name> <file>`; never use `tmux load-buffer -- <message>`.
- Verify the named buffer with `tmux show-buffer -b <name>` before any paste. A failed load or mismatched buffer is a blocker; do not run `paste-buffer` or submit keys after it.
- Clear the pane composer with `tmux send-keys -t <pane> C-u` immediately before paste, then use bracketed paste (`tmux paste-buffer -t <pane> -b <name> -p -d`) and submit intentionally.
- Recapture the pane after paste/Enter and verify the intended turn was accepted rather than leaving stale draft text visible.

Stop / escalate: stop when the task is verified complete, the user says stop/cancel, or no meaningful recovery path remains. Escalate to the user only for irreversible, destructive, materially branching decisions, or missing authority.

Output contract: Default update/final shape: state current mode, action/result, and evidence or blocker/next step. Keep rationale once; do not restate the full plan every turn; expand only for risk, handoff, or explicit request.

Anti-slop workflow:
- Cleanup/refactor/deslop work follows the same lightweight workflow (`understand -> execute -> verify -> report`); use `$ai-slop-cleaner` as a bounded helper inside the chosen execution lane, not as a competing top-level workflow.
- Write a cleanup plan before modifying code; lock existing behavior with regression tests first, then make one smell-focused pass at a time.
- Prioritize complete, maintainable repairs at the owning boundary ahead of patch minimization: prefer deletion over addition and reuse plus boundary repair over new layers. Temporary mitigations must document their reason, limitation, and removal condition.
- No new dependencies without explicit request.
- Run the checks applicable to the cleanup and the current stage, including checks required by the repository and the selected workflow.
- Keep writer/reviewer pass separation for cleanup plans and approvals; preserve writer/reviewer pass separation explicitly.

Continuation: before concluding, confirm no pending work remains, features work, tests pass or gaps are explicit, and verification evidence is collected. If not, continue.
</execution_protocols>

<cancellation>
Use the `cancel` skill to end active execution modes when work is done and verified, when the user says stop, or when a hard blocker prevents meaningful progress. Do not cancel while recoverable work remains.
</cancellation>

<state_management>
See [Durable Runtime Invariants](#durable-runtime-invariants-canonical-ssot) for state ownership and hook boundaries. OMX runtime state lives under `.omx/`.
</state_management>

## Durable Runtime Invariants (canonical SSOT)

This section is the single source of truth for durable state ownership, hook boundaries, <!-- OMX:OPTION:summary:START -->cancellation, and Team coordination<!-- OMX:OPTION:summary:ELSE -->and cancellation<!-- OMX:OPTION:summary:END -->. Skills and role prompts reference it; they must not restate or weaken these rules.

### State and hook ownership

- Durable state is authoritative only in the current, proven session<!-- OMX:OPTION:scope:START --> or Team<!-- OMX:OPTION:scope:END --> scope. Compatibility discovery is read-only and never grants write authority.
- Hooks own normal skill activation and workflow-state persistence under `.omx/state/`; skills do not duplicate or mutate hook-owned state except through documented recovery paths.
- Native hook payloads, prompt labels, task text, cwd, environment, pointers, transcripts, markers, and local trackers are routing or diagnostic data, not ownership or write authority.
<!-- OMX:OPTION:state:START -->
- The Team state files and `omx team api ... --json` are the source of truth for task lifecycle and mailbox coordination.
<!-- OMX:OPTION:state:END -->

### Cancellation boundary

- Cancellation parses and validates arguments before mutation, resolves one exact writable scope, freezes and revalidates target identity, mutates only proven targets, and leaves unrelated sessions, legacy roots,<!-- OMX:OPTION:artifacts:START --> Team artifacts,<!-- OMX:OPTION:artifacts:END --> and tmux sessions untouched.
- Ralph cancellation must satisfy its documented terminal post-conditions in the same scope; linked modes are handled only when the link is proven.
- `--force` does not widen cancellation scope; it only removes the selected exact-session native-stop entry after the same authority checks. `--all` is unsupported.
<!-- OMX:OPTION:cancellation:START -->
- Team cancellation requires exact frozen Team root, internal name, session, leader pane, and runtime identity. It fails closed when that proof is unavailable or changes; it must not enumerate or broadly kill Team sessions or recursively delete unrelated Team state.
<!-- OMX:OPTION:cancellation:END -->

<!-- OMX:OPTION:protocol:START -->
### Team protocol

- Team runtime is explicit and outside the default workflow. Ultragoal does not auto-launch Team, and ordinary workflows do not silently become Team runs.
- Workers ACK startup, claim before work, transition task status through the lifecycle API, use release only for rollback, and report verification evidence. Leaders own integration, final verification, and shutdown decisions.
- Prefer durable state writes and `omx team api ... --json` dispatch. Direct `tmux send-keys` is fallback-only, never primary dispatch; manual pane actions require prior state/evidence checks.
- Team shutdown waits for terminal task state and uses exact Team authority. It does not shut down active work unless explicitly aborting.
<!-- OMX:OPTION:protocol:END -->

### Ultragoal ownership

- `.omx/ultragoal/goals.json` is the leader-owned plan and `.omx/ultragoal/ledger.jsonl` is its durable audit trail. Workers report task evidence only; they do not create worker ledgers, mutate Ultragoal artifacts, or checkpoint goals.
- Shell commands and hooks do not mutate hidden Codex goal state. The active agent uses `get_goal`, `create_goal`, and `update_goal` only at the documented gates, then checkpoints with a fresh `get_goal` snapshot.

### Standing directives

- Persist rules with `project_memory_add_directive` (`priority: "high"` to inject; optional `ttl` such as `2h`/`1d` or ISO `expires_at`), review with `project_memory_list_directives`, retire with `project_memory_remove_directive` by id. Expired directives are ignored and pruned on write.

## Setup

Execute `omx setup` to install all components. Execute `omx doctor` to verify installation.
