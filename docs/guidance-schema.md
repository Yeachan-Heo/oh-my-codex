# Unified Guidance Schema (AGENTS + Team Worker Surfaces)

Status: Canonical contract for instruction-surface alignment.

## Purpose

Define one shared schema that can be applied across:
- static AGENTS template surfaces,
- team worker overlays,
- worker protocol skill/inbox guidance.

This standard is additive and migration-safe: it does not change task-state APIs, marker contracts, or file-path ownership contracts.

## Canonical Schema Sections

### Required sections

1. **Role & Intent**
   - Who the agent/worker is and what success means.
2. **Operating Principles**
   - High-level decision rules (quality, speed, safety, verification).
3. **Execution Protocol**
   - Ordered workflow steps for task execution.
4. **Constraints & Safety**
   - Boundaries, prohibited actions, and compatibility constraints.
5. **Verification & Completion**
   - Evidence required before completion claims.
6. **Recovery & Lifecycle**
   - Cancel/cleanup/resume behavior and state transitions.

### Optional sections

- Tool catalogs and model routing guidance.
- Skill discovery/reference sections.
- Team composition/pipeline presets.

## Global Compatibility Contracts (Must Stay Stable)

### Marker contracts

- `<!-- OMX:TEAM:WORKER:START --> ... <!-- OMX:TEAM:WORKER:END -->`

### Worker task/mailbox contracts

- Task file path format: `.omx/state/team/<team>/tasks/task-<id>.json` (example: `task-3.json`)
- State/MCP API id format: `task_id: "<id>"` (example: `"3"`, never `"task-3"`)
- Mailbox path: `.omx/state/team/<team>/mailbox/<worker>.json`

## Mapping Matrix

| Surface | Role & Intent | Operating Principles | Execution Protocol | Constraints & Safety | Verification & Completion | Recovery & Lifecycle |
|---|---|---|---|---|---|---|
| `AGENTS.md` (workspace root, optional tracked copy) | Title + opening intro | `<operating_principles>` | mode selection + delegation/model-routing/skills/team sections + leader/worker split | compact hook-backed keyword/cancellation/state contract + stop/escalate rules | `<verification>` + continuation checklist + concise output contract | cancel + recovery/state guidance + team markers |
| `templates/AGENTS.md` | Title + opening intro | `<operating_principles>` | same canonical orchestration sections as the tracked root copy when one exists | same safety constraints | same verification section | team overlays added later via markers |
| `prompts/*.md` canonical role prompt surfaces | role-local identity + remit | role-local operating posture | task execution steps for that specialist | role boundaries / tool rules / handoff limits (report upward, do not recursively orchestrate) | evidence required before role-local completion claims | scenario handling + final checklist |
| Team worker overlay block | worker identity + team scope | worker protocol intent | ACK → read task → claim → execute → complete → idle | file ownership + blocked-state rules | write task result + status updates | mailbox polling + shutdown handling |
| `skills/worker/SKILL.md` + worker inbox | worker role framing | worker protocol principles | startup ACK/task lifecycle steps | claim-first + path/id safety rules | completion writeback requirements | mailbox/shutdown loop |

## Instruction Delivery Matrix

Current `dev` delivery behavior, verified against `src/hooks/session-context.ts`, `src/scripts/codex-native-hook.ts`, `src/team/worker-bootstrap.ts`, and `src/team/tmux-session.ts`. This is a descriptive contract, not a runtime registry. It covers launch, spawn and SessionStart delivery; per-prompt and per-tool hook messages (`UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `Stop`) are not listed. "Leader" is the root session; "native subagent" is a child whose SessionStart belongs to the canonical leader session; "Team worker" means a verified worker with an explicit hook session id. Hook delivery is Codex SessionStart `additionalContext` (role `developer`).

| Instruction fragment | Kind | Audience | Channel | When it is sent |
|---|---|---|---|---|
| `AGENTS.md` operating contract (`templates/AGENTS.md`, model table, `OMX:GUIDANCE` blocks) | durable norm | Leader; native subagent (inherited); Team worker (composed copy) | Codex `AGENTS.md` load (role `user`); Team workers also get user and project `AGENTS.md` composed into the worker instructions file passed by `-c model_instructions_file` | Written once by `omx setup`; Codex loads it at session start/spawn; Team worker composition is written at worker launch (used unless `OMX_BYPASS_DEFAULT_SYSTEM_PROMPT=0` or an explicit `model_instructions_file` override is present). |
| Native role instructions (`prompts/<role>.md`, posture/model-class overlays, leaf guard, metadata) | role prompt + rule | Native subagent only | Codex native agent TOML `developer_instructions` (`~/.codex/agents/<role>.toml` or project agent config) | Written by `omx setup`; loaded by Codex when a role is spawned through `agent_type`. |
| Execution environment (surface, runtime guidance) | fact | Leader; native subagent; Team worker | SessionStart hook (`developer`) | Every SessionStart (`startup`, `resume`, `clear`, `compact`, `fork`), recomputed. |
| `omx question` receipt rule (inside Execution environment) | rule | Leader; native subagent; Team worker | SessionStart hook (`developer`) | Every SessionStart, recomputed. |
| Native subagent routing | rule | Leader; native subagent; Team worker | SessionStart hook (`developer`) | Every SessionStart. |
| Delegated context brief rule | rule | Leader only | SessionStart hook (`developer`) | Every leader SessionStart; the leader includes relevant project memory, priority notes, and wiki facts in the brief or task because native subagents and Team workers do not receive those automatically. |
| Active OMX modes | state | Leader; native subagent; Team worker | SessionStart hook (`developer`) | Every SessionStart when active skill/mode state exists for the resolved session. |
| Standing directives | norm | Leader; native subagent; Team worker | SessionStart hook (`developer`) | Every SessionStart when active high-priority directives exist in the resolved project-memory file. |
| Project memory | evidence | Leader only (native subagents and Team workers receive leader-selected facts via the brief or task) | SessionStart hook (`developer`) | Every SessionStart when project memory exists at the session cwd; withheld from native subagents and Team workers. |
| Priority notes | norm (user priority note) | Leader only (native subagents and Team workers receive leader-selected facts via the brief or task) | SessionStart hook (`developer`) | Every SessionStart when `.omx/notepad.md` has a non-empty `## PRIORITY` section; withheld from native subagents and Team workers. |
| Wiki excerpts (index or legacy notice) | evidence | Leader only (native subagents and Team workers receive leader-selected facts via the brief or task) | SessionStart hook (`developer`) | Every SessionStart when wiki pages exist at the session cwd; withheld from native subagents and Team workers. |
| Compaction protocol | lifecycle rule | Leader; native subagent; Team worker | SessionStart hook (`developer`) | Every SessionStart, including `compact`; the text is framed for the next compaction. |
| Team orchestrator overlay | role rule | Leader only | SessionStart hook (`developer`) | Leader SessionStart while `team` mode is active. |
| Ralph Ralplan-First Gate | rule | Leader only | SessionStart hook (`developer`) | Leader SessionStart while `ralph` mode is active. |
| Launch appendix | reference | Leader only | SessionStart hook (`developer`) | Leader SessionStart when launch-context `launchAppendix` is present (all SessionStart sources). |
| Dirty-worktree guidance | rule derived from launch fact | Leader only | SessionStart hook (`developer`) | `startup` SessionStart only, when launch context recorded a dirty worktree and the current worktree is not confirmed clean. |
| Persisted subagent reopen guidance (including Silver Rule) | state + norm | Leader only | SessionStart hook (`developer`) | Leader `startup` or `resume` SessionStart when persisted subagent reopen context is emitted (saved records, legacy exclusions, or reopen-authority warnings). |
| Active subagent thread summary (`[Subagents]`) | state | Leader only | SessionStart hook (`developer`) | Every leader SessionStart when tracked native subagent threads are active. |
| Team worker overlay and role prompt | role rule + protocol | Team worker only | Worker instructions file passed by `-c model_instructions_file` (base-instructions override; composed from user and project `AGENTS.md`, worker overlay, and role prompt) | Written at worker launch; per-worker path passed to the worker command when the default override is enabled. |
| Team worker inbox (assigned tasks, standing directives, approved context, goal, protocol) | task state + norm + procedure | Team worker only | `.omx/state/team/<team>/workers/<worker>/inbox.md` plus startup/follow-up trigger message (or launch prompt for Gemini workers) | Worker startup and each follow-up task assignment. |
| Worker skill (`skills/worker/SKILL.md`) | procedure + reference | Team worker only | Discover `oh-my-codex:worker` through the enabled plugin, with legacy paths listed in generated worker instructions as fallbacks | Referenced at worker startup; read on demand. |

## Adoption Notes

- Keep root AGENTS/bootstrap surfaces terse: preserve the required schema sections and marker contracts, but move long workflow walkthroughs, deprecated workflow history, and catalog-sized role descriptions into the relevant `SKILL.md`, role prompt, or docs page.
- Preserve marker-bounded Team worker overlay contracts while aligning language to this schema.
- Role prompts should recommend handoffs upward to the orchestrator instead of spawning or requesting other agents directly.
- Root orchestration surfaces should choose one mode clearly (`$deep-interview`, `$ralplan`, `$team`, or solo execute) before mixing lanes.
- When guidance conflicts are found, fix wording while preserving existing behavioral semantics unless explicitly versioned.
