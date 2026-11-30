# oh-my-codex Demo Guide

## Setup

Follow [Getting Started](./docs/getting-started.html) to install OMX and choose a setup scope and [delivery mode](./docs/getting-started.html#setup-delivery-mode). Use an authenticated Codex profile in the shell that will run the demos. For the Team examples, launch OMX CLI in a tmux session.

Demos 8 and 9 use files from the [OMX source repository](https://github.com/Yeachan-Heo/oh-my-codex). Clone it and enter its root.

- **Demo 8** uses the OMX source clone with the [Team demo setup](#team-demo-setup).
- **Demo 9** can reuse user-scope setup. If you use project scope, run setup from the OMX clone before launching Codex there.

### Team demo setup

Run the Team examples in this guide only in a trusted, disposable environment. Under the default worker launch policy, OMX passes `--dangerously-bypass-approvals-and-sandbox` to Codex executors and `--dangerously-skip-permissions` to Claude Code executors. Workers can access files outside the demo checkout.

Use a clean, disposable Git checkout with user-scope OMX setup and authenticated worker CLIs. If project setup added local files, use a separate clean clone. From the clone root, run `git status --porcelain --untracked-files=all` and proceed when it prints no changes. Open a new window in your attached tmux session (`Ctrl-b c` with the default prefix) and enter the clone root there. Interactive Team needs a dedicated window without unrelated panes. See the [Team runtime guidance](./README.md#team-runtime).

## Verify Installation

After scoped setup, check the installation and active Codex profile from the demo project. To use project-scope setup, clear any explicit `CODEX_HOME` in the launch shell first, as described in [A good first session](./README.md#a-good-first-session).

```bash
omx doctor
codex login status
omx exec --skip-git-repo-check -C . "Reply with exactly OMX-EXEC-OK"
```

Doctor checks the local setup. The smoke test should return `OMX-EXEC-OK` from the active Codex profile. Use the [execution readiness guide](./docs/troubleshooting.md#install-success-vs-real-execution-success) to diagnose a failure.

## Demo 1: Native Agent Roles

Start Codex CLI from the same shell and directory you used to [verify installation](#verify-installation). With project-scope setup, launch from the prepared project:

```bash
omx
```

Ask Codex to use a native role where agent routing is available.

```text
> Use the architect agent to review authentication boundaries and explain the tradeoffs.
> Use the code-reviewer agent to review the API changes for security issues.
> Use the explore agent to locate the database query patterns.
```

Use `omx list --json` to see the packaged agent and skill catalog.

## Demo 2: AGENTS.md Orchestration Brain

The `AGENTS.md` from your chosen setup scope gives Codex project or user guidance.

- Delegation rules (when to use which agent)
- Model routing guidance in AGENTS.md (complexity/role-based routing)
- Team compositions for common workflows
- Verification protocols

Codex CLI loads this automatically at session start.

## Demo 3: CLI Status Commands

```bash
# Check version
omx version

# Check all active modes
omx status

# Cancel any active mode
omx cancel
```

**Expected output for `omx version`:**
```
oh-my-codex vX.Y.Z
Node.js v20+
Platform: linux x64
```

**Expected output for `omx status` (no active modes):**
```
No active modes.
```

## Demo 4: Skills in Codex CLI

Skills are automatically discovered by Codex CLI. In a Codex session:

```
> $autopilot "build a REST API for task management"
```

**Expected:** Autopilot supervises Deep Interview, Ralplan, then Ultragoal. Ultragoal executes and verifies the approved work using durable checkpoints.

Complete the [Team demo setup](#team-demo-setup) before running this Team example in an attached tmux OMX CLI session.

```text
> $team 3:executor "fix all TypeScript errors"
```

**Expected:** OMX starts executor workers and coordinates them through a shared task list.

## Demo 5: Inspect State and Project Memory

Use the CLI to inspect the active project's state and memory.

```bash
omx state list-active --json
omx project-memory read --json
omx notepad read --json
```

The CLI works with the default setup. First-party MCP is optional and can be enabled with `--mcp compat` as part of scoped setup. See the [CLI and MCP reference](./docs/architecture/cli-first-mcp-taxonomy.md#compatibility-and-recovery-matrix) for supported operations.

## Demo 6: E2E Team CLI (5+ Parallel Workers, Mixed Codex/Claude)

This demo showcases the **tmux-based multi-agent orchestration** system that spawns parallel workers across different AI CLI tools (Codex + Claude) in a single tmux session.

### Architecture Overview

```
┌─────────────────────────────────────────────────────────────┐
│                    tmux Session "omx-team"                   │
│  ┌──────────────┐  ┌──────────┐  ┌──────────┐  ┌──────────┐ │
│  │   Leader     │  │ Worker 1 │  │ Worker 2 │  │ Worker N │ │
│  │  (main pane) │  │ (codex)  │  │ (codex)  │  │ (claude) │ │
│  └──────────────┘  └──────────┘  └──────────┘  └──────────┘ │
│         │               │              │              │     │
│         └───────────────┴──────────────┴──────────────┘     │
│                         │                                   │
│              ┌──────────┴──────────┐                        │
│              │  Shared Task Queue   │                        │
│              │  (durable state)     │                        │
│              └─────────────────────┘                        │
└─────────────────────────────────────────────────────────────┘
```

**Key Features:**
- **Mixed CLI Workers**: Combines OpenAI Codex and Anthropic Claude agents in one team
- **Durable State**: Task assignments persist across session interruptions
- **Claim-Safe Lifecycle**: Prevents race conditions with versioned task claims
- **Mailbox Communication**: Structured message passing between workers

### Quick Start

Complete the [Team demo setup](#team-demo-setup). In the dedicated tmux window, use `tmux resize-window -y 48` as a starting height for six workers. If tmux cannot fit another pane, increase the height and retry in a dedicated window without leftover panes.

Launch three Codex and three Claude Code workers:

```bash
OMX_MULTIPLEXER=tmux \
OMX_TEAM_WORKER_LAUNCH_MODE=interactive \
OMX_TEAM_WORKER_CLI_MAP=codex,codex,codex,claude,claude,claude \
OMX_TEAM_WORKER_LAUNCH_ARGS='-c model_reasoning_effort="low"' \
omx team 6:executor "e2e team demo"
```

OMX prints `Team started: <team-name>` and `workers: 6`. Set `TEAM_NAME` to the name it prints, then check worker health and task status:

```bash
TEAM_NAME="e2e-team-demo" # Replace with the printed name.
omx team status "$TEAM_NAME"
```

If you detach while the Team is running, reattach to the same tmux session, return to the Team window, and rerun the status command above.

After the tasks complete, shut down the Team:

```bash
omx team shutdown "$TEAM_NAME"
```

Use `omx team --help` and `omx team api --help` for other commands.

## Demo 7: `omx team api` Rich CLI Interop Demonstration

Complete the [Team demo setup](#team-demo-setup) and install `jq`. Use a Codex worker profile that permits the Team API to record the startup ACK, task claim, and completion in the Team state directory. The worker receives that directory as `OMX_TEAM_STATE_ROOT`. With default roots it is the leader checkout's `.omx/state`, outside the worker worktree.

Start one Codex `explore` worker with a concrete read-only task:

```bash
OMX_TEAM_WORKER_CLI_MAP=codex omx team 1:explore "Report Git HEAD"
```

Use the name printed after `Team started:` in every API and lifecycle command. The examples below use `report-git-head`. Confirm the Team is active and let its startup task finish before creating your own demo task:

```bash
omx team status "report-git-head"
omx team api list-tasks --input '{"team_name":"report-git-head"}' --json
```

Review any approval prompt in the worker pane and approve the scoped Team state operation for this demo. If the profile denies those operations, use the teardown guidance below for the existing Team before restarting with a profile that permits the scoped writes. The startup task should be `completed` and report the checkout's commit.

All mutations should use CLI interop (`omx team api ... --json`) with the stable JSON envelope.

### 7.1 Task lifecycle (claim-safe)

```bash
CREATE_JSON=$(omx team api create-task --input '{"team_name":"report-git-head","subject":"Demo lifecycle","description":"Claim-safe lifecycle demo","owner":"worker-1"}' --json)
TASK_ID=$(echo "$CREATE_JSON" | jq -r '.data.task.id')

CLAIM_JSON=$(omx team api claim-task --input "{\"team_name\":\"report-git-head\",\"task_id\":\"$TASK_ID\",\"worker\":\"worker-1\",\"expected_version\":1}" --json)
CLAIM_TOKEN=$(echo "$CLAIM_JSON" | jq -r '.data.claimToken')

omx team api transition-task-status --input "{\"team_name\":\"report-git-head\",\"task_id\":\"$TASK_ID\",\"from\":\"in_progress\",\"to\":\"completed\",\"claim_token\":\"$CLAIM_TOKEN\"}" --json
```

### 7.2 Mailbox/message flow

```bash
omx team api send-message --input '{"team_name":"report-git-head","from_worker":"leader-fixed","to_worker":"worker-1","body":"ACK: worker-1 ready"}' --json
omx team api broadcast --input '{"team_name":"report-git-head","from_worker":"leader-fixed","body":"Sync checkpoint"}' --json
MAILBOX_JSON=$(omx team api mailbox-list --input '{"team_name":"report-git-head","worker":"worker-1"}' --json)
MESSAGE_ID=$(echo "$MAILBOX_JSON" | jq -r '.data.messages[0].message_id // empty')
omx team api mailbox-mark-notified --input "{\"team_name\":\"report-git-head\",\"worker\":\"worker-1\",\"message_id\":\"$MESSAGE_ID\"}" --json
omx team api mailbox-mark-delivered --input "{\"team_name\":\"report-git-head\",\"worker\":\"worker-1\",\"message_id\":\"$MESSAGE_ID\"}" --json
```

### 7.3 Complete operations matrix (broad coverage)

Use these commands as individual examples. Use `cleanup` as an alternative to the shutdown in section 7.4, after the verification checks.

```bash
omx team api read-task --input '{"team_name":"report-git-head","task_id":"<TASK_ID>"}' --json
omx team api list-tasks --input '{"team_name":"report-git-head"}' --json
omx team api update-task --input '{"team_name":"report-git-head","task_id":"<TASK_ID>","description":"Updated via CLI interop"}' --json
omx team api release-task-claim --input '{"team_name":"report-git-head","task_id":"<TASK_ID>","claim_token":"<CLAIM_TOKEN>","worker":"worker-1"}' --json
omx team api read-config --input '{"team_name":"report-git-head"}' --json
omx team api read-manifest --input '{"team_name":"report-git-head"}' --json
omx team api read-worker-status --input '{"team_name":"report-git-head","worker":"worker-1"}' --json
omx team api read-worker-heartbeat --input '{"team_name":"report-git-head","worker":"worker-1"}' --json
omx team api update-worker-heartbeat --input '{"team_name":"report-git-head","worker":"worker-1","pid":12345,"turn_count":12,"alive":true}' --json
omx team api write-worker-inbox --input '{"team_name":"report-git-head","worker":"worker-1","content":"# Inbox update\nProceed with task 2."}' --json
omx team api write-worker-identity --input '{"team_name":"report-git-head","worker":"worker-9","index":9,"role":"executor"}' --json
omx team api append-event --input '{"team_name":"report-git-head","type":"task_completed","worker":"worker-1","task_id":"<TASK_ID>","reason":"demo"}' --json
omx team api get-summary --input '{"team_name":"report-git-head"}' --json
omx team api write-shutdown-request --input '{"team_name":"report-git-head","worker":"worker-1","requested_by":"leader-fixed"}' --json
omx team api read-shutdown-ack --input '{"team_name":"report-git-head","worker":"worker-1"}' --json
omx team api read-monitor-snapshot --input '{"team_name":"report-git-head"}' --json
omx team api write-monitor-snapshot --input '{"team_name":"report-git-head","snapshot":{"taskStatusById":{"1":"completed"},"workerAliveByName":{"worker-1":true},"workerStateByName":{"worker-1":"idle"},"workerTurnCountByName":{"worker-1":12},"workerTaskIdByName":{"worker-1":"1"},"mailboxNotifiedByMessageId":{},"completedEventTaskIds":{"1":true}}}' --json
omx team api read-task-approval --input '{"team_name":"report-git-head","task_id":"<TASK_ID>"}' --json
omx team api write-task-approval --input '{"team_name":"report-git-head","task_id":"<TASK_ID>","status":"approved","reviewer":"leader-fixed","decision_reason":"demo approval","required":true}' --json
omx team api cleanup --input '{"team_name":"report-git-head"}' --json
```

### 7.4 Verification and teardown

```bash
omx team api get-summary --input '{"team_name":"report-git-head"}' --json | jq -e '.schema_version == "1.0" and .operation == "get-summary" and .ok == true'
omx team status "report-git-head"
omx team api list-tasks --input '{"team_name":"report-git-head"}' --json
```

Check the entire queue, including tasks created at Team startup. Wait for pending and in-progress tasks to finish and resolve blocked tasks before shutdown or API `cleanup`.

```bash
omx team shutdown "report-git-head"
```

If shutdown reports `shutdown_gate_blocked`, inspect the queue again before retrying. If it reports `shutdown_confirm_issues_required`, review the failed tasks before retrying with `omx team shutdown report-git-head --confirm-issues`. If you intentionally abandon the disposable demo Team, use `omx team shutdown report-git-head --force --confirm-issues`. Forced shutdown can interrupt work and merge worker commits into the demo branch, as described in [Demo 8](#demo-8-one-shot-e2e-script-copypaste).

Success criteria:
- All `omx team api` examples return valid JSON envelopes.
- Task lifecycle uses `create-task -> claim-task -> transition-task-status`.
- Message lifecycle uses `send-message/broadcast -> mailbox-list -> mailbox-mark-*`.
- Team lifecycle demonstrates `omx team`, `omx team status`, `omx team resume`, and `omx team shutdown`.

## Demo 8: One-Shot E2E Script (Copy/Paste)

Complete the [Team demo setup](#team-demo-setup) in the OMX source clone. The helper requires `jq` and authenticated Codex and Claude Code CLIs.

The window also needs enough rows for the worker panes. Interactive Team makes repeated vertical splits before it balances the layout. From the dedicated window, use `tmux resize-window -y 48` as a starting size for the six-worker example. If tmux reports `no space for new pane`, increase the height further and retry from a dedicated window without leftover panes.

```bash
WORKER_COUNT=6 \
OMX_MULTIPLEXER=tmux \
OMX_TEAM_WORKER_LAUNCH_MODE=interactive \
OMX_TEAM_WORKER_CLI_MAP=codex,codex,codex,claude,claude,claude \
./src/scripts/demo-team-e2e.sh
```

The helper runs the task and mailbox checks, then force-cleans its demo team. Forced cleanup skips worker acknowledgments and can interrupt active demo tasks. Shutdown can checkpoint uncommitted worker edits and merge worker commits into the demo checkout's current branch. If preservation fails, Team retains the worktrees and state for recovery.

The helper prints cleanup errors to stderr. If the final cleanup step fails, the helper retries once on exit and returns the first failure's exit status. To inspect retained state, use the name printed after `Team started:` (or in `TEAM_NAME_RESOLVED=`) in `omx team status <team-name>`. Use `omx team api read-config --input '{"team_name":"<team-name>"}' --json` to locate any retained worker worktrees. Inspect their changes before retrying cleanup.

Expected:
- Team starts with 6 mixed workers.
- Claim-safe lifecycle succeeds end-to-end.
- Summary envelope check returns exit code 0.
- Forced shutdown and state cleanup complete for the demo team.

## File Inventory

| Component | Where to look |
|-----------|---------------|
| Native agents | Setup-managed TOMLs in the active scope. Legacy mode also installs standalone prompt files. |
| Skills | OMX plugin discovery in plugin mode, or standalone skill files in legacy mode. |
| MCP servers | Active configuration when setup enables compatibility mode. |
| CLI commands and catalog | `omx --help` and `omx list --json`. |
| AGENTS.md | Codex home for user setup or repository root for project setup. |

## Troubleshooting

- **Codex CLI missing:** Follow the [installation guide](./docs/getting-started.html) for the supported install paths.
- **Agent roles or skills missing:** Compare Doctor's setup path with the Codex home used at launch and check the assets for your delivery mode. See the [setup and launch checks](./docs/troubleshooting.md#install-success-vs-real-execution-success).
- **MCP servers missing:** Use CLI commands with the default setup. If you enabled MCP compatibility, check the active scope's configuration.
- **Doctor passes but execution fails:** Check the [active Codex profile](./docs/troubleshooting.md#install-success-vs-real-execution-success) with the smoke test above.

---

## Demo 9: Compare Bayesian Optimization and Random Search

Use the [noisy Bayesian optimization brief](./missions/noisy-bayesopt-highdim/mission.md) to compare the shipped `bayesian_gp` configuration with naive `random_search`. Score both with the same seeds (17, 29, and 43), the same search budget (48 evaluations per seed), and 24 final resamples per seed.

1. Choose an unused mission slug for each run. The paths below use `bayesopt-report`. Create its mission directory, `.omx/specs/autoresearch-bayesopt-report/`, and save the scoring example below there as `score.py`. Use a Python environment with NumPy and scikit-learn installed.
2. From the checkout root, start `$deep-interview --autoresearch` in Codex and select `prompt-architect-artifact` validation. Give the interview `PYTHONDONTWRITEBYTECODE=1 python3 .omx/specs/autoresearch-bayesopt-report/score.py` as the evaluator command. Agree on a validator prompt that asks the architect to check both scores, the shared evaluation settings, and how the GP configuration's supplied active dimensions affect the comparison.
3. Set the report path to `.omx/specs/autoresearch-bayesopt-report/report.md` and the completion artifact path to `.omx/specs/autoresearch-bayesopt-report/completion.json`. Use your chosen slug in the command and all paths. Check that the evaluator command is recorded in the interview's `result.json` launch handoff.
4. After approving the mission, invoke `$autoresearch` with the path to `result.json`, the mission slug, and the confirmed validation settings. Supply `validation_mode: prompt-architect-artifact`, the agreed `validator_prompt`, `output_artifact_path` for `report.md`, and `completion_artifact_path` for `completion.json`, using the paths in step 3. Ask Autoresearch to initialize those settings in the active mode state.
5. In the active session, check those settings with `omx state read --mode autoresearch --json` before running the evaluator. Run it from the checkout root and use both scores as evidence in the report. Completion requires the report and `completion.json` with architect approval. See the [Autoresearch completion artifact contract](./skills/autoresearch/SKILL.md#prompt-architect-artifact).

The scoring example changes the algorithm in a temporary copy of the benchmark configuration. It writes one JSON object with scores keyed by strategy and a `pass` field that records whether both strategies met the benchmark threshold. Per-seed diagnostics go to standard error.

```python
"""Score both benchmark strategies from the OMX checkout root.

Write the comparison as JSON and leave the source configuration intact.
"""

import json
import shutil
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

root = Path.cwd()
benchmark = Path("playground/bayesopt_highdim_demo")
evaluator = root / "src/scripts/eval/eval-noisy-bayesopt-highdim.py"
scores = {}

with TemporaryDirectory() as scratch:
    scratch_root = Path(scratch)
    shutil.copytree(root / benchmark, scratch_root / benchmark)
    config_path = scratch_root / benchmark / "config.json"
    config = json.loads(config_path.read_text())
    for algorithm in ("random_search", "bayesian_gp"):
        config_path.write_text(json.dumps({**config, "algorithm": algorithm}))
        result = subprocess.check_output([sys.executable, str(evaluator)], cwd=scratch_root, text=True)
        scores[algorithm] = json.loads(result)

print(json.dumps({"pass": all(result["pass"] for result in scores.values()), "scores": scores}))
```

## Demo Script Reference

### `src/scripts/demo-team-e2e.sh`

The bundled E2E demo script provides a complete, automated test of the tmux claude workers demo with comprehensive coverage of all major features.

#### Script Features

| Feature | Description |
|---------|-------------|
| **Mixed CLI Workers** | Uses the worker map supplied in the environment |
| **Claim-Safe Lifecycle** | Demonstrates proper task claim → transition → completion flow |
| **Mailbox Communication** | Tests message sending and mailbox operations |
| **Envelope Validation** | Validates JSON response schemas from all API calls |
| **Auto-Cleanup** | Forces cleanup of the demo team and retries on exit if the team started and cleanup is still pending |

#### Environment Variables

| Variable | Default | Description |
|----------|---------|-------------|
| `WORKER_COUNT` | `6` | Number of workers to spawn (minimum: 5) |
| `TEAM_TASK` | `e2e team demo <timestamp>` | Task description for the team |
| `TEAM_NAME` | (slugified from TEAM_TASK) | Unique team identifier |
| `OMX_TEAM_WORKER_CLI` | OMX runtime default | Worker CLI selection when set in the environment |
| `OMX_TEAM_WORKER_CLI_MAP` | OMX runtime default | Set one comma-separated CLI entry per worker for the mixed demo |
| `OMX_TEAM_WORKER_LAUNCH_MODE` | OMX runtime default | Set `interactive` for mixed Codex and Claude workers |
| `OMX_TEAM_WORKER_LAUNCH_ARGS` | OMX runtime default | Optional worker arguments supplied in the environment |

#### Demo Flow

```
[1/8] Start team → Creates tmux session with N mixed workers
[2/8] Status check → Verifies all workers are healthy
[3/8] Create task → Creates a test task in the shared queue
[4/8] Claim task → Worker-1 claims the task with version token
[5/8] Complete task → Transitions task to completed status
[6/8] Mailbox flow → Sends message and validates delivery
[7/8] Summary check → Validates JSON envelope schema
[8/8] Cleanup → Forced demo team shutdown and state cleanup
```

#### Exit Codes

| Code | Meaning |
|------|---------|
| `0` | All checks passed |
| `1` | Missing dependency or invalid input |
| `1` | Task lifecycle or API call failed |

#### Example: Custom Configuration

Follow the same [setup and worker permission guidance as Demo 8](#demo-8-one-shot-e2e-script-copypaste). The eight-worker layout needs more height. From the dedicated window, use `tmux resize-window -y 256` as a starting size.

```bash
# Run with 8 workers and custom task
WORKER_COUNT=8 \
TEAM_TASK="load test $(date +%s)" \
OMX_MULTIPLEXER=tmux \
OMX_TEAM_WORKER_LAUNCH_MODE=interactive \
OMX_TEAM_WORKER_CLI_MAP=codex,codex,codex,codex,claude,claude,claude,claude \
./src/scripts/demo-team-e2e.sh
```
