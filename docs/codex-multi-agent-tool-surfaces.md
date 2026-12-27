# Codex collaboration tool surfaces

Silver Rule requires an independent reviewer to start without the Leader or author
history. Inspect the **exposed** tool schema, not the model name or a global
feature flag. Pass `fork_context: false` to V1 or `fork_turns: "none"` to V2,
and supply a self-contained brief. V1 defaults to no fork; V2 defaults to `all`.
If the interface cannot establish a clean start, report independent review
unavailable. Resuming a verified reviewer for a requested repair is a separate
operation; it produces a new review, not a reused verdict.

## Schema reference

Source: [Codex tool schemas](https://github.com/openai/codex/blob/f8cc658d4616a071489aa0d2d67a04b57cb20412/codex-rs/core/src/tools/handlers/multi_agents_spec.rs)
and [tool registration](https://github.com/openai/codex/blob/f8cc658d4616a071489aa0d2d67a04b57cb20412/codex-rs/core/src/tools/spec_plan.rs).
These are source snapshots, not a guarantee of tool availability. Use the
schema actually exposed to the current agent; roles, model overrides, service
tiers, environments, messaging and wait can be conditional. `*` marks a required
schema field; other fields are optional. `string` is abbreviated `str`.

### V1: `multi_agent_v1` namespace

| Tool | Arguments |
| --- | --- |
| `spawn_agent` | `message: str`, `items: InputItem[]`, `agent_type: str`, `fork_context: bool`, `model: str`, `reasoning_effort: str`, `service_tier: str` (when exposed). Supply `message` or `items`. |
| `send_input` | `target*: str`, `message: str`, `items: InputItem[]`, `interrupt: bool`. Use `message` or `items`; interrupt redirects the current turn, otherwise queues. |
| `resume_agent` | `id*: str`; reopens a closed agent. Send the next task separately. |
| `wait_agent` | `targets*: str[]`, `timeout_ms: number`. Waits for any target. |
| `close_agent` | `target*: str`. |

`InputItem` fields are `type`, `text`, `image_url`, `audio_url`, `path`, and
`name` (strings). The type selects text, image, local_image, audio, local_audio,
skill, or mention; the relevant fields depend on the type.

### V2: collaboration tools

| Tool | Arguments |
| --- | --- |
| `spawn_agent` | `task_name*: str`, `message*: str`, `fork_turns: str` (`none` or `all`), `agent_type: str`, `model: str`, `reasoning_effort: str`, `service_tier: str`, `environment_ids: str[]` (last four as exposed). |
| `send_message` | `target*: str`, `message*: str`. |
| `followup_task` | `target*: str`, `message*: str`. Starts a turn on an idle agent or delivers to a running one. |
| `wait_agent` | `timeout_ms: number`; waits for updates, not a list of target IDs. |
| `list_agents` | `path_prefix: str`. |
| `interrupt_agent` | `target*: str`. |

`list_agent_models` takes no arguments when exposed in either runtime. V2 tool
names may be namespaced by the host. Do not assume V1 `resume_agent`,
`send_input`, or `close_agent` exist in V2. A generic message alone does not
prove a reviewer accepted a new task: verify the target and resulting turn.
Model-specific parameter overrides and newer runtimes may differ; use the
current tool schema and fail closed on an unknown clean-start interface.
