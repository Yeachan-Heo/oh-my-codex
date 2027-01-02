# oh-my-codex (OMX)

<p align="center">
  <img src="https://yeachan-heo.github.io/oh-my-codex-website/omx-character-nobg.png" alt="oh-my-codex character" width="280">
  <br>
  <em>Start Codex stronger, then let OMX add better prompts, workflows, and runtime help when the work grows.</em>
  <br><br>
  <strong>Liked OmX but find it a bit overkill? <a href="https://github.com/Yeachan-Heo/gajae-code">Try gajae-code</a>.</strong><br>
  <sub>Keep Codex OAuth with a faster, cheaper, simpler, and more powerful SDK-based path for OpenClaw, Hermes, Grokbot, and other integrations.</sub>
  <br><br>
  <strong>Use OMX together with <a href="https://github.com/Yeachan-Heo/gajae-way">gajae-way</a>.</strong><br>
  <sub>Keep OMX in your terminal and put gajae-way in your team's Slack, Discord, or Telegram. gajae-way runs on Antigravity CLI or gajae-code today; Codex support is planned.</sub>
</p>

[![npm version](https://img.shields.io/npm/v/oh-my-codex)](https://www.npmjs.com/package/oh-my-codex)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![Node.js](https://img.shields.io/badge/node-%3E%3D20-brightgreen)](https://nodejs.org)
[![Discord](https://img.shields.io/discord/1452487457085063218?color=5865F2&logo=discord&logoColor=white&label=Discord)](https://discord.gg/wSyUQYfhAw)

<p align="center">
 <a href="https://www.star-history.com/yeachan-heo/oh-my-codex">
  <picture><source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/badge?repo=Yeachan-Heo/oh-my-codex&type=rank&theme=dark" /><source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/badge?repo=Yeachan-Heo/oh-my-codex&type=rank" /><img alt="Star History Rank" src="https://api.star-history.com/badge?repo=Yeachan-Heo/oh-my-codex&type=rank" /></picture> <picture><source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/badge?repo=Yeachan-Heo/oh-my-codex&type=trending&theme=dark" /><source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/badge?repo=Yeachan-Heo/oh-my-codex&type=trending" /><img alt="GitHub Trending Repository of the Day" src="https://api.star-history.com/badge?repo=Yeachan-Heo/oh-my-codex&type=trending" /></picture>
 </a>
</p>

**Website:** https://yeachan-heo.github.io/oh-my-codex-website/

**Docs:** [Getting Started](./docs/getting-started.html) · [Agents](./docs/agents.html) · [Skills](./docs/skills.html) · [Integrations](./docs/integrations.html) · [Demo](./DEMO.md) · [OpenClaw guide](./docs/openclaw-integration.md)

**Community:** [Discord](https://discord.gg/wSyUQYfhAw) — shared Gajae community server for oh-my-codex, [gajae-code](https://github.com/Yeachan-Heo/gajae-code), and related tooling.

## Official project and package

The official/original OMX project is this repository, [`Yeachan-Heo/oh-my-codex`](https://github.com/Yeachan-Heo/oh-my-codex), and the official npm package for this project is [`oh-my-codex`](https://www.npmjs.com/package/oh-my-codex). Install this project with `npm install -g oh-my-codex` (or alongside Codex CLI as shown below).

Third-party projects or forks that use names such as “OMX v2” are not official continuations, replacements, or release lines for this repository unless this README or the docs explicitly say so. When in doubt, trust this repository and the `oh-my-codex` package as the official install target.

OMX is a workflow layer for [OpenAI Codex CLI](https://github.com/openai/codex).

<table>
<tr>
<td><strong>🚨 CAUTION — RECOMMENDED DEFAULT ONLY: macOS or Linux with Codex CLI.</strong><br><br><strong>OMX is primarily designed and actively tuned for that path.</strong><br><strong>Native Windows and Codex App are not the default experience, may break or behave inconsistently, and currently receive less support.</strong></td>
</tr>
</table>

It keeps Codex as the execution engine and makes it easier to:
- start a stronger Codex session by default
- run one consistent workflow from clarification to completion
- invoke the canonical workflow with `$plan`, `$ultragoal`, `$team`, `$code-review`, and `$ultraqa` — each independently, no fixed chain
- keep project guidance, plans, logs, and state in `.omx/`

## Core Maintainers

| Role | Name | GitHub |
| --- | --- | --- |
| Creator & Lead | Yeachan Heo | [@Yeachan-Heo](https://github.com/Yeachan-Heo) |
| Maintainer | Doyun Ha | [@HaD0Yun](https://github.com/HaD0Yun) |
| Maintainer | Valeriy Pavlovich | [@iqdoctor](https://github.com/iqdoctor) |

## Ambassadors

| Name | GitHub |
| --- | --- |
| Sigrid Jin | [@sigridjineth](https://github.com/sigridjineth) |

## Top Collaborators

| Name | GitHub |
| --- | --- |
| Doyun Ha | [@HaD0Yun](https://github.com/HaD0Yun) |
| Junho Yeo | [@junhoyeo](https://github.com/junhoyeo) |
| JiHongKim98 | [@JiHongKim98](https://github.com/JiHongKim98) |
| Lor | [@gobylor](https://github.com/gobylor) |
| HyunjunJeon | [@HyunjunJeon](https://github.com/HyunjunJeon) |

## Recommended default flow

If you want the default OMX experience, start here:

Choose one install path. If Codex CLI is already installed (Homebrew, npm, or another supported method):

```bash
codex --version
npm install -g oh-my-codex
```

If you do not have Codex CLI yet and want npm to manage it:

```bash
npm install -g @openai/codex
npm install -g oh-my-codex
```

Do not run a combined `npm install -g @openai/codex oh-my-codex` over an existing Homebrew-owned `codex` binary such as `/opt/homebrew/bin/codex`; npm may fail with `EEXIST` when `@openai/codex` tries to create the same binary. OMX only needs a working, authenticated `codex` command on `PATH`; it does not require Codex to be installed through npm.

On a real `oh-my-codex` version bump, the global npm install now prints an explicit reminder instead of launching setup automatically. When you're ready, run the scoped setup command below or use `omx update` to check npm and then run the same setup refresh path.

OMX also checks for npm updates at launch on a throttled cadence and prompts before scheduling the update after the current session exits. Set `OMX_AUTO_UPDATE=0` to disable the launch-time check, or set `OMX_AUTO_UPDATE=defer` to schedule the same deferred update without prompting.
Launchers that manage their own `CODEX_HOME` can set `OMX_DEFERRED_UPDATE_SETUP=external` to apply the deferred package update without running OMX setup over launcher-managed files.

Choose the setup scope deliberately:
- Use `omx setup --scope project --merge-agents` from the git project you want OMX to operate on when that repository should own the durable `AGENTS.md` guidance.
- Use `omx setup --scope user` for user-level Codex setup when you are not preparing the current directory as an OMX project.
- Avoid running project-scoped setup from a broad home directory or operating hub unless that directory is intentionally the project under review. A home-level `AGENTS.md` often contains global safety and routing rules; keep project-specific OMX runtime guidance in the real repository instead.

### Persisting an explicit AGENTS merge policy

`omx setup --merge-agents`, `omx setup --no-merge-agents`, and `omx setup --clear-merge-agents-policy` are the only policy selectors; use their bare forms (not `=value` spellings). Repeating an identical selector is harmless, but mixing set and clear choices fails before setup changes anything. An explicit set overrides a saved policy. A successful explicit set records `mergeAgents: true` or `false` in the current working root's `./.omx/setup-scope.json`, even when setup scope is `user`; it never becomes a global user preference or leaks to another root. Later `omx update` replays a valid matching policy for both immediate and deferred refreshes.

`true` takes the existing merge branch. `false` only suppresses that branch: it does not promise preservation, replacement, or any new safety mode, so the existing prompt, skip, managed-refresh, plugin-default, and force behavior still applies. A matching-scope review retains the policy while unrelated settings change. Reset or a scope change removes the inherited policy unless the same setup run explicitly sets `true` or `false`; clear always removes the policy and cannot be combined with a set selector. Malformed, unknown, nonboolean, or wrong-scope saved data is ignored safely.

`--force` is independent and transient: it is neither recorded nor replayed, and does not override an explicit merge policy. Setup atomically commits explicit set or clear intent only after all setup work succeeds, including when active-session or plugin-symlink safeguards skip the current `AGENTS.md` write, so the next refresh can honor the requested policy. This does not make merge the default or revive the rejected #2892 merge-by-default approach. Older OMX versions safely ignore the field, but may erase it when rewriting their known setup preferences.


**Codex plugin install note:** this repo also ships an official Codex plugin layout at `plugins/oh-my-codex` with marketplace metadata in `.agents/plugins/marketplace.json`. That plugin bundles the mirrored skill surface plus plugin-scoped companion metadata for official Codex lifecycle hooks, optional MCP compatibility servers, and apps. It is still **not** a replacement for the global `oh-my-codex` CLI plus scoped setup: plugin-scoped hooks launch the installed `omx` CLI, and both setup modes normally install setup-owned native agent TOMLs for `agent_type` routing. In either mode, `omx setup --disable-hooks` disables OMX-owned hook registrations and related enablement, then returns before normal asset installation, configuration, `AGENTS.md`, HUD, and state setup. Legacy mode also installs prompt and skill copies. Plugin mode uses plugin discovery for bundled skills, archives/removes legacy OMX-managed prompt copies, and removes stale generated/non-installable native-agent files. Plugin setup without `--force` preserves user-authored or ambiguous role files, except that disabling Team (`--disable-team` or persisted `teamMode: "disabled"`) backs up and removes `team-executor.toml` regardless of ownership. See [Plugin bundle SSOT](docs/plugin-bundle-ssot.md) for these ownership rules. Plugin mode still needs a persistent scope `AGENTS.md` (`~/.codex/AGENTS.md` for user setup or `./AGENTS.md` for project setup) as the durable orchestration guidance layer; session-scoped AGENTS files only compose that durable guidance with runtime overlays and are not a replacement.

After setup, follow [A good first session](#a-good-first-session) to verify the installation and launch OMX. Then work normally inside Codex:

```text
# Durable objective/checkpoints for a long task:
/goal Create a safe authentication refactor plan, implement it, and verify login, logout, and refresh-token behavior.

$deep-interview "clarify the authentication change"
$ralplan "approve the auth plan and review tradeoffs"
$ultragoal "turn the approved plan into durable Codex goals"
```

Start OMX strongly, clarify first when needed, approve the plan, then use `$ultragoal` as the default durable completion wrapper. Use `$team` inside that execution path only when a specific Ultragoal story needs coordinated parallel work.

## What OMX is for

Use OMX if you already like Codex and want a better day-to-day runtime around it:
- a standard workflow built around `$deep-interview` -> `$ralplan` -> `$ultragoal`
- research boundaries: use `$best-practice-research` for ordinary pre-planning official/upstream evidence, `$autoresearch` for bounded validator-gated research artifacts (`$deep-interview --autoresearch` for intake, then `$autoresearch` with the chosen validation mode) for research missions, and feed any research findings into `$ralplan` for architecture synthesis
- durable multi-goal handoffs with `$ultragoal` and `.omx/ultragoal` artifacts as the default completion path after planning
- specialist roles and supporting skills when the task needs them
- project guidance through scoped `AGENTS.md`
- durable state under `.omx/` for plans, logs, memory, and mode tracking

If you want plain Codex with no extra workflow layer, you probably do not need OMX.

## Quick start

### Requirements

- Node.js 20+
- Codex CLI installed, verified with `codex --version`, and authenticated (Homebrew or npm are both fine; do not reinstall `@openai/codex` with npm if Homebrew already owns `codex`)
- Codex auth configured and visible in the same shell/profile that will run OMX
- `tmux` on macOS/Linux if you want the recommended durable team runtime
- `psmux` on native Windows only if you intentionally want the less-supported Windows team path

### A good first session

After installation and [scoped setup](#recommended-default-flow), run these checks from the shell and project directory where you will launch OMX.

For project-scope setup, clear any explicit `CODEX_HOME` in the launch shell before these checks. Doctor inspects the project's `.codex`, while `omx exec` and `omx` honor a nonempty override. If you use a custom home intentionally, [check the assets in that launch profile](./docs/troubleshooting.md#install-success-vs-real-execution-success).

```bash
omx doctor
codex login status
omx exec --skip-git-repo-check -C . "Reply with exactly OMX-EXEC-OK"
```

`omx doctor` catches missing OMX files, hooks, and runtime prerequisites. In plugin mode, it reports the active package, plugin cache, marketplace registration, and setup-completion stamp as separate facts. The real smoke test catches auth, profile, and provider/base-URL problems that only appear when Codex performs an actual request.

If another OMX session owns the state root, use the [isolated smoke test](./docs/troubleshooting.md#session-pointer-conflict-during-a-smoke-test). `-C` sets the Codex working directory. OMX selects its launch context from the shell's working directory and uses `OMX_ROOT` to select a separate state root.

Launch OMX from the directory you just verified:

```bash
omx
```

For project-scope setup in a separate worktree, create or enter the target
worktree first. Run project setup and the checks above there, then run `omx`
from that worktree. A newly created launch worktree starts from committed Git
files, so local setup files such as an uncommitted `AGENTS.md` or generated
`.codex/hooks.json` may be absent. See [Madmax and worktree launch safety](#madmax-and-worktree-launch-safety)
for optional launch flags.

### Concurrent standard conversations

A standard launch owns one writable session pointer under its selected `OMX_ROOT`. A second ordinary `omx` launch from the same checkout therefore fails closed instead of sharing or silently changing that root. Give each additional conversation an explicit, distinct root:

`omx resume` follows the same ownership rule. Malformed, uncertain, or live-owner pointers are preserved for diagnosis and resume is refused; a verified-dead pointer is recovered through the bounded session-pointer recovery path (forensic bytes preserved in quarantine) before resume continues.

```bash
omx
OMX_ROOT="$HOME/.omx/instances/second-conversation" omx
OMX_ROOT="$HOME/.omx/instances/third-conversation" omx
```

PowerShell:

```powershell
$env:OMX_ROOT = "$HOME/.omx/instances/second-conversation"
omx
```

Command Prompt:

```bat
set "OMX_ROOT=%USERPROFILE%\.omx\instances\second-conversation"
omx
```

User-specified roots are literal: launching twice with the same explicit `OMX_ROOT` remains a fatal owner conflict. Separate checkouts have separate default roots, while `--worktree` and `--madmax` keep their existing isolation behavior.

To opt in once to isolated state for new interactive conversations, configure a parent directory in `~/.omx/config.toml` (project `.omx/config.toml` or `omx.toml` takes precedence when present):

```toml
[omx.stateIsolation]
parent = "~/.omx/instances"
```

Each new `omx` or `omx launch` conversation then creates a fresh child directory such as `~/.omx/instances/omx-AbCdEf` and prints the selected root on stderr. The state lives under that root's `.omx/state` directory; inspect it with `OMX_ROOT=<root> omx status`, and remove the child directory after every OMX process using it has exited. Explicit `OMX_ROOT`/`OMX_STATE_ROOT` values remain literal (including collisions), while `omx resume`, nested sessions, and worktree or Madmax launches are not redirected.

### Madmax and worktree launch safety

`--madmax` is OMX shorthand for Codex
`--dangerously-bypass-approvals-and-sandbox`. It removes the normal approval and
sandbox guardrails, so only use it in trusted repositories and environments.
`--high` and `--xhigh` are shorthand for `-c model_reasoning_effort="high|xhigh"`; a normal strong session is `omx --madmax --xhigh` (or `omx --worktree=feat/task --madmax --xhigh` from a git project).

When you use `--madmax` from a git repository, prefer a worktree launch instead
of running directly in the current checkout. For project-scope setup, prepare
and verify the target worktree as described in [A good first session](#a-good-first-session).
For repeatable or concurrent work with user-scope setup, use a named worktree:

```bash
omx --worktree=feature/auth --madmax --xhigh
```

If you are outside a git repository, omit `--worktree`; worktree launches
require Git.

For concurrent `--madmax` sessions, do **not** run them all in the same
directory. Give each session its own named worktree:

```bash
omx --worktree=feature/auth --madmax --xhigh
omx --worktree=fix/flaky-tests --madmax --xhigh
```

`--worktree` / `-w` with no name creates or reuses a detached launch worktree at
`../<repo>.omx-worktrees/launch-detached`. `--worktree=<name>`,
`--worktree <name>`, or `-w <name>` creates or reuses a named launch worktree
under `../<repo>.omx-worktrees/` and checks out that branch name. OMX consumes
the worktree flag before starting Codex; it is not forwarded to Codex itself.
Treat the unnamed detached form as a one-off convenience: if the source checkout
advances after that worktree is created, a later unnamed launch can fail with
`worktree_target_mismatch` because `launch-detached` still points at the old
HEAD. Use a named worktree for repeated work, or remove the old detached
worktree before retrying.
If the target launch worktree is already dirty, OMX warns and launches as-is, so
clean, commit, or stash that worktree before relying on it for isolation.

For `omx team`, workers already use dedicated worktrees automatically by
default; `--worktree` on `omx team` is only a legacy-compatible override.

Repo-aware tools receive the same canonical context in launch, team-worker, and autoresearch runtimes: `OMX_REPO_ROOT`, `OMX_WORKTREE_ROOT`, `OMX_GIT_COMMON_DIR`, `OMX_WORKTREE_SCOPE`, `OMX_CODEGRAPH_MODE`, and `OMX_CODEGRAPH_PROJECT_PATH`. `OMX_CODEGRAPH_MODE=auto` prefers a worktree-local `.codegraph/codegraph.db`, then a leader/repo `.codegraph/codegraph.db`, otherwise resolves to `off`. Explicit `shared`, `local`, and `off` are honored. OMX does not install CodeGraph, auto-index worktrees, or copy/symlink `.codegraph`; shared leader indexes are useful for baseline navigation but are not branch-accurate for worktree-only changes.

If you want a one-off launch with no OMX tmux/HUD management, use `--direct`:

```bash
omx --direct --yolo
```

For a persistent shell/profile preference, set an environment policy:

```bash
OMX_LAUNCH_POLICY=direct omx --yolo
```

Return to the auto/default behavior with:

```bash
unset OMX_LAUNCH_POLICY
```

CLI policy flags win over the environment, and the last CLI policy flag before
`--` wins:

```bash
OMX_LAUNCH_POLICY=direct omx --tmux --yolo
```

Use `OMX_LAUNCH_POLICY=direct|tmux|detached-tmux|auto`. This iteration only
adds CLI and environment controls; it intentionally does not add a config-file
setting. If you run `--direct` from inside an existing tmux pane, OMX will not
create HUD splits, enable mouse mode, or wrap extended-key handling, but the
process still runs inside that already-open terminal pane.

Then try the canonical workflow:

```text
# Copy/pasteable durable-goal example:
/goal Ship the checkout bug fix with a durable objective, checkpoints for reproduction, implementation, regression tests, and final verification.

$plan "approve the checkout bug-fix plan and review tradeoffs"
$ultragoal "execute the approved checkout fix with checkpoint evidence"
```

Use `$team` when an active Ultragoal story needs coordinated parallel work.

### `/goal` and skill selection

Start a normal strong session with `omx --madmax --xhigh` (or add `--worktree=<task>` in a git repo). Inside that session, execute directly or use `$ultragoal` for durable multi-goal runs, `$team` for coordinated parallel work, or `$plan` when the task needs explicit planning first. Use `/goal` when the task itself needs a durable objective/checkpoint structure that Codex should keep reconciling across turns.
When native `get_goal` responses are unavailable or wrapped by the tool transport, Ultragoal preserves artifact-backed status without claiming completion; see [Ultragoal goal-mode diagnostics and recovery](./docs/ultragoal.md).

Add only 2-5 relevant skills by default. More skills are allowed when the task scope justifies them, but loading a large catalog is usually a context-budget and attention-quality problem, not a hard parser/runtime blocker. Treat it as a concrete runtime blocker only when a command actually errors.

Anti-pattern:

```text
omx --madmax --xhigh
# Then immediately load 20 skills "just in case" before stating the task.
# This bloats session context and makes the model spend attention on irrelevant workflows.
```

## A simple mental model

OMX does **not** replace Codex.

It adds a better working layer around it:
- **Codex** does the actual agent work
- **OMX role keywords** make useful roles reusable
- **OMX skills** make common workflows reusable
- **`.omx/`** stores plans, logs, memory, and runtime state

**Standing directives** live in `.omx/project-memory.json`: `omx project-memory add-directive --input '{"directive":"...","priority":"high","ttl":"1d"}' --json` (or `expires_at` as an ISO time), `list-directives`, and `remove-directive --input '{"id":"dir-xxxxxxxx"}' --json`. Expired directives are ignored and pruned on the next write. Active `high` directives (newest first, capped by count and characters, ids cited) are injected by the AGENTS overlay (own section) and native SessionStart (which skips ones the overlay already carries), and re-read for every team task assignment. `remove-directive <id>` also accepts the id positionally. Limits: 2000 characters each, 50 active.

Most users should think of OMX as **better task routing + better workflow + better runtime**, not as a command surface to operate manually all day.

## Start here if you are new

1. If Codex CLI already exists, verify it with `codex --version` and install or update OMX with `npm install -g oh-my-codex`; otherwise install `@openai/codex` separately first if you want npm to manage Codex
2. After install or real OMX version bumps, run `omx setup --scope project --merge-agents` from the target git project or `omx setup --scope user` for user-level Codex setup, or use `omx update` when you also want npm to check for and install the latest build before refreshing setup
3. Run `omx doctor` after the [project-scope `CODEX_HOME` check](#a-good-first-session), when applicable
4. Run a real execution smoke test: `codex login status` and `omx exec --skip-git-repo-check -C . "Reply with exactly OMX-EXEC-OK"`
5. Run `omx` in the verified directory. If using project-scope setup in a separate worktree, [prepare and verify that worktree first](#a-good-first-session).
6. Use `$deep-interview "..."` when the request or boundaries are still unclear
7. Use `$ralplan "..."` to approve the plan and review tradeoffs
8. Use `$ultragoal` or `$team` when the task needs durable or parallel execution; add `/goal` when durable objective/checkpoint structure should be explicit

## Recommended workflow

`$autopilot` is the first-class canonical orchestrator for the staged workflow `$deep-interview -> $ralplan -> $ultragoal`. The chain is its defining default, while each stage remains independently invocable when earlier input contracts are already satisfied.

If a cancelled run still appears active, [check the supervisor and session summary](docs/troubleshooting.md#autopilot-still-appears-active-after-cancellation) before restarting.

1. `$deep-interview` — iterative Socratic ambiguity clearance, resumable state, and execution-ready requirements artifacts.
2. `$ralplan` — architecture, feasibility, and consensus planning over the deep-interview artifact.
3. `$ultragoal` — durable multi-goal execution with `.omx/ultragoal` ledger checkpoints.
4. `$team` — coordinated parallel execution when a story benefits from multiple lanes.

`$deep-interview` is an independent requirements stage, not an alias for `$plan --interview`, and never implements directly. Planning skills stop at planning artifacts; code changes require an explicit execution lane (`$ultragoal` or `$team`).

Inside an Ultragoal story, use `$team` only when that story benefits from coordinated parallel execution.

## Common in-session surfaces

| Surface | Use it for |
| --- | --- |
| `$plan "..."` | optional planning and clarification (`--interview` mode) |
| `$ultragoal "..."` | durable multi-goal completion after the approved plan |
| `$team "..."` | coordinated parallel execution when the work is big enough |
| `/skills` | browsing installed skills and supporting helpers |
| `/goal ...` | durable objective/checkpoint structure for tasks that must reconcile progress across turns |
| `omx mission <file>` | sequential prompt/checklist batch runs through `omx exec`, with `.omx/missions/<slug>/summary.json` and `ledger.jsonl` operator artifacts |

## Advanced / operator surfaces

These are useful, but they are not the main onboarding path.

### Session supervision

By default, supervision inspects all discovered active OMX sessions, including sessions in
other projects. Use `omx supervision --omx-session-id <id> "<problem>"` to inspect
one active OMX runtime session (not a Codex conversation or rollout ID). Missing
or ambiguous targets fail without fallback. Host-wide checks still run separately.
Positional text always describes the problem.

When there are findings, Codex analysis receives the problem
description, finding evidence, and a diagnostic summary by default. Evidence can
include command lines and hook-log excerpts. Each analysis lane receives session
IDs, working directories, workflow status, and friction details from all
inspected sessions, along with sampled OMX and HUD process IDs, types, CPU use,
and memory use. Use `omx supervision --no-analyze "<problem>"` to skip model
analysis. GitHub still receives finding fingerprints for duplicate lookup.

Keep terminal output and the files under `.omx/supervision/` local. With
`--publish-issues`, supervision can publish eligible P0/P1 issues to the public OMX
repository without prompting for draft review. It generates a fresh issue body
from the problem description, finding evidence, session metadata, and any
analysis output. Automatic filing ignores edits to saved drafts. To review and
redact an issue before sharing, run without `--publish-issues`, edit the relevant file in
`drafts/`, and submit it manually. See `omx supervision --help` for options.

### Mission queue runner

Use `omx mission` when you have a short checklist of OmX/Codex prompts that should run one after another instead of opening a separate shell command for each prompt. Start with `omx mission plan ./mission.md` or `omx mission ./mission.md --dry-run` to validate parsing and inspect the durable summary, then run `omx mission run ./mission.md -- --model gpt-5` when the prompts are ready. Interrupted runs can be inspected with `omx mission status ./mission.md`, continued with `omx mission resume ./mission.md`, operator-blocked with `omx mission mark ./mission.md --task task-002 --status blocked`, and repaired task-by-task with `omx mission rerun ./mission.md --task task-002`. See [`docs/mission.md`](./docs/mission.md) for input format, status output, and artifact details.

`resume` and `rerun` verify the input path recorded in the summary and execute the saved task prompts.

### Provider advisors

Use `omx ask` to send a task with role guidance to a local Claude, Gemini or Throng CLI.

```bash
omx ask claude --agent-prompt executor "Review this change"
omx ask gemini --agent-prompt=planner --prompt "Plan the migration"
omx ask throng --agent-prompt planner "Review this migration plan"
omx ask throng --model 'codex/example-model@high' --prompt "Review this design"
```

Throng runs in plan mode and receives the prompt on stdin. Install it on PATH, or explicitly use
`omx ask throng --via-mise "Review this plan"` to let mise download and run
[Throng 0.6.8](https://gitlab.com/mattbusel/throng/-/releases/v0.6.8) from GitLab via its
`gitlab` backend. `--via-mise` supports Linux (x64/arm64) and Windows x64; on macOS, install
Throng on PATH and omit `--via-mise`. This requires mise 2025.7.7 or newer on PATH and network
access on first use. Use a trusted checkout and check
the configured model provider before sending repository context. Remote models may charge
for usage. Use `--model 'codex/<model>@<effort>'` (for example `codex/example-model@high`) for
per-call model and reasoning-effort selection; it requires Throng 0.6 or newer, either on PATH or
through `--via-mise`. Omit it to preserve the configured Throng default. As with other advisors,
OMX saves the prompt and
output in the local artifact; the artifact records the requested selector and reports effective
settings only when the backend confirms them.

The command uses `CODEX_HOME` when set, the project's `.codex` after project setup, or `~/.codex` for user setup. It looks for the role in this order.

1. `prompts/<role>.md` in the selected Codex home, including legacy prompt overrides.
2. `developer_instructions` in `agents/<role>.toml` in that home, including custom instructions and the native roles installed by plugin setup.
3. The Markdown role prompt bundled with OMX.

The Team role `team-executor` requires a role file in the selected Codex home.
For custom native roles, use the name shown in the TOML filename.
An empty selected prompt or invalid native role file stops the command with an error. The advisor artifact records the original task and the final prompt separately.

### Filter sessions by project

Use `--project current` with `omx session search`, `friction`, or `usage` to match
the current directory exactly, including filesystem aliases. This is the default
for `friction`. Use `--project all` to include every directory or pass a path
fragment such as `--project my-app` to match both `my-app` and `my-app-old`.

### Export a previous conversation

Use `omx session search "a phrase you remember"` to find a session ID, then
`omx session export <session-id> --output conversation.md` to save its conversation.
Export accepts an exact ID or a unique prefix and includes active and archived
transcripts from the same Codex homes discovered by session search. Use
`--format json` for structured output, `--include-tools` for tool arguments and
outputs, or `--codex-home <path>` to select one home. Omitting `--output` writes
to stdout; an existing output file is never overwritten.

Only user and assistant messages are included by default. System/developer
instructions and reasoning records are excluded; message text is not redacted.
See [session export](./docs/session-export.md) for supported records and examples.

### Inspect session token usage

Run `omx session usage --since 7d --sort tokens` to inspect recorded cumulative
token usage across local active and archived sessions. Add `--project current`
or `--session <id-fragment>` to narrow the selection, `--json` for structured
output, and `--codex-home <path>` to inspect one home. `--limit` limits displayed
sessions; totals still cover all matches. Mirrors of the same session are counted
once, and missing measurements are reported as unknown.

`--since` selects sessions by their last recorded activity. Their counters can
include earlier work, so this is not a period consumption or billing report.
Cached input and reasoning output are subsets of input and output. See
[session usage](./docs/session-usage.md) for snapshot and coverage semantics.

### Diagnose a session's execution timeline

Run `omx session timeline <session-id>` to inspect tool calls, turn boundaries,
and context compactions without exporting conversation text. Calls are paired
with their results by call ID, including parallel calls, and the report shows
explicit failures, unmatched calls, observed durations, and namespace-aware
per-tool totals.
Use `--kind tools --sort duration --limit 10` to find slow calls, `--status failed`
to inspect failures, or `--tool <name>` to focus on one tool. Filters and pagination
affect the event list; summary counts always cover the whole session.

The command supports exact IDs or unique prefixes, active and archived sessions,
`--codex-home <path>`, and JSON reports with `--json --output timeline.json`.
Unknown durations remain unknown, and a recorded result without an explicit error
does not prove success. See [session timeline](./docs/session-timeline.md) for
supported records, status meanings, and examples.

### Profile individual turns

Run `omx session turns <session-id> --sort duration --limit 5` to find slow turns,
or `--sort failures` to locate turns with failed tool calls. Each row includes
recorded boundaries, tool outcomes, compactions, and a namespace-aware tool
breakdown. Parallel call intervals are merged when measuring tool time, so
overlapping waits are not counted twice.

Use `--status aborted`, `--turn <id>`, or `--json --output turns.json` to narrow
or save the report. Missing measurements and ambiguous ownership stay visible;
other elapsed time is calculated only with complete tool-time coverage. See
[session turns](./docs/session-turns.md) for attribution, timing, and pagination.

### Compare two sessions

Use `omx session compare <baseline-id> <candidate-id>` to compare execution counts,
explicit failures, and namespace-aware tool timing after a workflow change.
The report distinguishes added and removed tools, preserves unknown measurements,
and reports absolute and percentage changes. Use `--sort duration` to find the
largest mean-latency increases, or `--json --output comparison.json` to save a report.

For automation, `--fail-on-regression` exits 2 on observed regressions and 3 on
inconclusive evidence. `--max-duration-increase 10` changes the default 20% mean
tool latency threshold; latency checks require complete timing coverage on both
sides. Display filters never change the whole-session assessment. Compare
similar workloads and see [session comparison](./docs/session-compare.md) for
cross-home selection, evidence gaps, and exit-code semantics.

### Team runtime

Use the team runtime when you specifically need durable tmux/worktree coordination, not as the default way to begin using OMX. In Codex App or plain outside-tmux sessions, treat `omx team` as a tmux-runtime shell surface rather than a directly available in-app workflow; launch OMX CLI from shell first if you actually want team execution.

Interactive Team arranges the leader's tmux window and refuses to use a window with other sessions' panes. A clean Git worktree does not isolate that layout. If the window is shared, open a new tmux window (`Ctrl-b c` with the default prefix), launch OMX there, and retry `omx team`. Leave the existing panes open.

When Team runs inside an Ultragoal story, Ultragoal remains leader-owned state: workers report checkpoint-ready evidence upward instead of mutating `.omx/ultragoal` directly. Team startup tolerates stale or malformed Ultragoal artifacts for unrelated work, but explicitly Ultragoal-linked Team launches stay fail-closed. Team startup also writes `.omx/state/team/<team-name>/preflight-context.json` so large Team runs can be resumed after compaction with the original task, worker split, Ultragoal context, and verification checklist.

For very small atomic work, Team may cap implicit fanout to one worker and print an over-orchestration warning; pass an explicit worker count only when the extra coordination cost is intentional.

```bash
omx team 3:executor "fix the failing tests with verification"
omx team status <team-name>
omx team resume <team-name>
omx team shutdown <team-name>
```

`omx team status [<team-name>] [--json]` only observes existing state, so it can
run against a read-only OMX root. It does not reclaim expired claims, deliver
mailbox messages, integrate worker commits, or update runtime state. Without a
team name, status resolves only a unique team belonging to the current leader
session; provide an explicit name when no matching context is available.

`omx tmux-hook status` is also observational. If hook configuration is missing,
it reports that condition without creating files; use `omx tmux-hook init` to
initialize configuration explicitly.


### Setup, doctor, and HUD

These are operator/support surfaces:
- Codex plugin marketplace install/discovery can cache the plugin under `${CODEX_HOME:-~/.codex}/plugins/cache/$MARKETPLACE_NAME/oh-my-codex/$VERSION/` (local installs may use `local` as the version identifier); that packaged plugin includes plugin-scoped companion metadata for official Codex lifecycle hooks, optional MCP compatibility servers, and apps (MCP/apps disabled by default), so it is still paired with the installed `omx` CLI for runtime execution
- Scoped setup installs prompts, skills, AGENTS scaffolding, `.codex/config.toml`, and (for legacy installs or older Codex without `plugin_hooks`) OMX-managed native Codex hooks in `.codex/hooks.json`
  - setup refresh preserves non-OMX hook entries in `.codex/hooks.json` and only rewrites OMX-managed wrappers
  - plugin setup keeps `AGENTS.md` as persistent durable guidance even though bundled skills/hooks come from the plugin cache; `omx doctor` treats a missing persistent scope `AGENTS.md` in plugin mode as a failed check because the session-scoped AGENTS file would otherwise contain only runtime overlay guidance
  - `omx setup --merge-agents` preserves existing project `AGENTS.md` guidance while inserting or refreshing generated OMX sections between `<!-- OMX:AGENTS:START -->` / `<!-- OMX:AGENTS:END -->`; `--no-merge-agents` records an explicit contextual non-merge choice, and `--clear-merge-agents-policy` always removes the recorded choice and cannot combine with a set selector. The policy is stored per working root (even for user scope), replayed by immediate and deferred updates only when its saved scope is valid and matches, and is never a force/default policy.
  - In a standalone OMX-generated `AGENTS.md`, wrap personal instructions between `<!-- USER:OMX:POLICY:START -->` and `<!-- USER:OMX:POLICY:END -->`. Setup refreshes retain these blocks. In both user and project scopes, `omx uninstall` leaves them in order in `AGENTS.md` and removes the generated guidance. If setup detects local edits inside a managed region, it preserves the file, writes a `.bak` backup, and prints one recovery command; see [AGENTS.md conflict recovery](./docs/troubleshooting.md#recover-from-an-agentsmd-managed-region-conflict).
  - `omx uninstall` removes OMX-managed wrappers from `.codex/hooks.json` but keeps the file when user hooks remain
- `omx update` checks npm immediately, installs the newest global OMX build, then reruns the same interactive setup refresh path. If the stable package is already current, it still refreshes plugin-mode setup when the setup-completion stamp is missing or stale, its recorded package root differs from the active package root, the local marketplace registration does not match that root, the expected packaged plugin cache for the selected setup scope is missing or invalid, or the OMX plugin is missing or disabled in the selected `config.toml`.
  An installation or setup-refresh failure exits with status 1 and prints recovery guidance.
- `omx update --codex` also updates Codex CLI; without `--codex`, Codex is not touched. Stable updates run `codex update`, and `--dev --codex` runs `npm install -g @openai/codex@alpha`. If the Codex step fails, OMX keeps the completed OMX update, prints the command to run manually, and exits with status 1.
- launch-time update checks are throttled and prompt by default; use `OMX_AUTO_UPDATE=0` to disable them or `OMX_AUTO_UPDATE=defer` to schedule deferred updates without a prompt
- On launch, OMX repairs known compatibility issues in the active `config.toml`. See [config repair and concurrent edits](./docs/troubleshooting.md#config-repair-and-concurrent-edits).
- agent model tiers: frontier (`OMX_DEFAULT_FRONTIER_MODEL`) defaults to `gpt-6.3-astra` for `planner`, `architect`, and `critic`; standard (`OMX_DEFAULT_STANDARD_MODEL`) defaults to `gpt-6.2-sol` for every other non-spark role; spark (`OMX_DEFAULT_SPARK_MODEL`) defaults to `gpt-6-luna` for `explore`, `style-reviewer`, and `vision`. Standard never inherits frontier, and spark never inherits the main model. Per-role precedence is `.omx-config.json` `agentModels[role]` > tier env var > built-in tier default. The `config.toml` root model is for the main/leader session only (setup seeds `gpt-6.2-sol`) and does not affect agent tiers; `agentModels` is empty by default. Reasoning effort remains role-specific and can be overridden with `agentReasoning`
- `.omx-config.json` model/env routing is documented in [the model/env routing reference](./docs/reference/omx-config-schema-routing.md); only edit keys supported by your installed OMX version
- If your Codex client or account does not offer GPT-6.3 Astra, see [frontier model compatibility](./docs/reference/omx-config-schema-routing.md#frontier-model-compatibility) to keep using GPT-6.2 Astra.
- Model selection belongs in `.omx-config.json` (`agentModels` and tier defaults), not generated `.codex/agents/*.toml` headers. Setup/update regenerates those model fields; `omx doctor` reports drift and whether `developer_instructions` is customized or an ambiguous legacy version. See [agent tiers](./docs/shared/agent-tiers.md).
  - If a role file has no model, provider, or reasoning settings and does not match the recorded installation, normal setup preserves the whole file. To regenerate that role, move its TOML to a backup location and rerun `omx setup` in the same scope.
- `omx doctor` verifies the install when something seems wrong; it does not prove that the active Codex profile can make an authenticated model call
- `omx hud --watch` is a monitoring/status surface, not the primary user workflow
- Active session teams show their name and worker count beside the OMX version (for example, `[OMX#0.21.4] team:checkout (3 workers) | repo/branch`) in every HUD preset, before long repository labels. When ultragoal is active, the combined ultragoal/team summary also takes priority over repository labels and other modes. Team discovery remains session-scoped; this does not show teams from other sessions or change when team startup publishes active state.
- Below the summary, each team agent gets a live-refreshing row with its name, last reported state (`working`, `idle`, `blocked`, `done`, `failed`, `draining`, or `unknown`), current task ID, role, tmux pane ID, and update age when available. Columns stay aligned across different name lengths and missing fields; `working` and `done` are green, while `blocked` and `failed` are yellow. The HUD grows to fit the roster and shrinks after the team stops. Missing or malformed status files display `unknown`; a reported `working` state is not a process-liveness check. Membership and status are read without modifying team files.
- GitGuardex finish progress is opt-in. Add `"guardex": { "enabled": true }` to the project-local `.omx/hud-config.json` to show `gx:<step>/<total> <phase>`; running review/autofix phases animate in the HUD. OMX does not read Guardex state when this flag is absent or false.

Tmux roster height is bounded by live window and leader/HUD geometry, reserving at least half of their shared rows for the leader. Workers that do not fit are represented by a `+N workers` overflow row. The watch loop remeasures after resizing; unknown geometry keeps the HUD compact rather than expanding it unchecked.

For non-team sessions, native Codex hooks are now the canonical lifecycle surface:
- `plugins/oh-my-codex/hooks/hooks.json` = official plugin-scoped hook registrations for plugin installs
- `.codex/hooks.json` = legacy/fallback native Codex hook registrations preserved for legacy installs and older Codex versions
- `.omx/hooks/*.mjs` = OMX plugin hooks
- `omx tmux-hook` / notify-hook / derived watcher = tmux + runtime fallback paths

See [Codex native hook mapping](./docs/codex-native-hooks.md) for the current native / fallback matrix.


### Troubleshooting false-green readiness

A green `omx doctor` means the install and local runtime wiring look sane. If real execution still fails, check the environment Codex actually uses:

- Run `codex login status` and the [execution smoke test](./docs/troubleshooting.md#install-success-vs-real-execution-success) from the same shell/profile that will launch OMX.
- In custom HOME, profile, container, or service shells, confirm the active `~/.codex` (or `CODEX_HOME`) is the one with the expected auth and config. Do not assume your normal user `~/.codex` is visible there.
- If you depend on a local OpenAI-compatible proxy, confirm the active `~/.codex/config.toml` includes the expected `openai_base_url`; otherwise a proxy-issued key can be sent to the default endpoint and fail with `401 Unauthorized`, `Missing bearer or basic authentication in header`, or `Incorrect API key provided`.
- If `omx doctor --team` or resume reports a stale team such as `resume_blocker` or a missing tmux session, clean the dead runtime state before retrying:

```bash
omx team shutdown <team-name> --force --confirm-issues
omx cancel
omx doctor --team
```

Only use the forced team shutdown for a team you have confirmed is dead or intentionally abandoned.

If `Shift+Enter` still submits instead of inserting a newline inside an OMX-managed tmux session, see [Troubleshooting execution readiness](./docs/troubleshooting.md#shiftenter-submits-instead-of-inserting-a-newline-in-tmux-backed-omx-sessions). Current OMX already enables tmux extended-key forwarding around its own Codex launch paths, so a persistent failure is usually a tmux terminal-capability/discoverability problem rather than a net-new OMX feature gap.

### Sparkshell

- `omx sparkshell <command>` is for shell-native inspection and bounded verification
- for read-only repository lookups, use normal Codex repository inspection tools/subagents (the deprecated `omx explore` command has been removed)
- primary and fallback Sparkshell summary models both default to `gpt-6-astra`; set `OMX_SPARKSHELL_FALLBACK_MODEL` to a different model to enable a distinct fallback
- sparkshell env overrides are intentionally narrow: `OMX_SPARKSHELL_BIN` selects a native sidecar path, `OMX_SPARKSHELL_MODEL` selects the primary summary model, `OMX_SPARKSHELL_FALLBACK_MODEL` selects the retry model, `OMX_SPARKSHELL_MODEL_INSTRUCTIONS_FILE` selects summary instructions, and `OMX_SPARKSHELL_SUMMARY_TIMEOUT_MS` controls the local API summary timeout

Examples:

```bash
omx sparkshell git status
omx sparkshell --tmux-pane %12 --tail-lines 400
```

### TypeScript diagnostics

```bash
omx code-intel lsp_diagnostics_directory --input '{"directory":"."}' --json
```

Compiler diagnostics count toward `totalErrors` and `totalWarnings`. The tool
reports diagnostics without a file location in `globalDiagnostics` and groups
file diagnostics in `diagnosticsByFile`. A completed check exits with status
`0`, including when the compiler reports errors. A directory without a
TypeScript config returns the `tsc skipped: no tsconfig found` command marker.
If the backend fails to start or complete, the CLI returns an `error` and
exits with status `1`. The MCP tool marks the same error with `isError: true`.

### Wiki

- `omx wiki` is the CLI-first JSON surface for wiki operations; `omx_wiki` MCP is explicit compatibility only
- wiki data lives as repository project knowledge under `omx_wiki/`
- the wiki is markdown-first and search-first, not vector-first

Examples:

```bash
omx wiki list --json
omx wiki query --input '{"query":"session-start lifecycle"}' --json
omx wiki lint --json
omx wiki refresh --json
```

### Platform notes for team mode

`omx team` works best on macOS/Linux with `tmux`.
Native Windows remains a secondary path, and WSL2 is generally the better choice if you want a Windows-hosted setup.
On native Windows, OMX accepts `psmux` as the tmux-compatible binary for the existing tmux-backed paths it already uses.

| Platform | Install |
| --- | --- |
| macOS | `brew install tmux` |
| Ubuntu/Debian | `sudo apt install tmux` |
| Fedora | `sudo dnf install tmux` |
| Arch | `sudo pacman -S tmux` |
| Windows | `winget install psmux` |
| Windows (WSL2) | `sudo apt install tmux` |

## Known issues

### Intel Mac: high `syspolicyd` / `trustd` CPU during startup

On some Intel Macs, OMX startup — especially with `--madmax --high` — can spike `syspolicyd` / `trustd` CPU usage while macOS Gatekeeper validates many concurrent process launches.

If this happens, try:
- `xattr -dr com.apple.quarantine $(which omx)`
- adding your terminal app to the Developer Tools allowlist in macOS Security settings
- using lower concurrency (for example, avoid `--madmax --high`)

## Documentation

- [Getting Started](./docs/getting-started.html)
- [Demo guide](./DEMO.md)
- [Wiki feature](./docs/wiki-feature.md)
- [Agent catalog](./docs/agents.html)
- [Skills reference](./docs/skills.html)
- [Codex native hook mapping](./docs/codex-native-hooks.md)
- [GitHub / PR / package identity pipeline](./docs/pipeline/github-pr-package-identity.md)
- [Integrations](./docs/integrations.html)
- [Troubleshooting execution readiness](./docs/troubleshooting.md)
- [OpenClaw / notification gateway guide](./docs/openclaw-integration.md)
- [Contributing](./CONTRIBUTING.md)
- [Changelog](./CHANGELOG.md)

## Languages

- [English](./README.md)
- [한국어](./docs/readme/README.ko.md)
- [日本語](./docs/readme/README.ja.md)
- [简体中文](./docs/readme/README.zh.md)
- [繁體中文](./docs/readme/README.zh-TW.md)
- [Tiếng Việt](./docs/readme/README.vi.md)
- [Español](./docs/readme/README.es.md)
- [Português](./docs/readme/README.pt.md)
- [Русский](./docs/readme/README.ru.md)
- [Türkçe](./docs/readme/README.tr.md)
- [Deutsch](./docs/readme/README.de.md)
- [Français](./docs/readme/README.fr.md)
- [Italiano](./docs/readme/README.it.md)
- [Ελληνικά](./docs/readme/README.el.md)
- [Polski](./docs/readme/README.pl.md)
- [Українська](./docs/readme/README.uk.md)
- [Bahasa Indonesia](./docs/readme/README.id.md)
- [العربية](./docs/readme/README.ar.md)

## Contributors

| Role | Name | GitHub |
| --- | --- | --- |
| Creator & Lead | Yeachan Heo | [@Yeachan-Heo](https://github.com/Yeachan-Heo) |
| Maintainer | Doyun Ha | [@HaD0Yun](https://github.com/HaD0Yun) |
| Maintainer | Valeriy Pavlovich | [@iqdoctor](https://github.com/iqdoctor) |

## Star History

[![Star History Chart](https://api.star-history.com/svg?repos=Yeachan-Heo/oh-my-codex&type=date&legend=top-left)](https://www.star-history.com/#Yeachan-Heo/oh-my-codex&type=date&legend=top-left)

## Contact

Questions, partnerships or press: [contact@layofflabs.com](mailto:contact@layofflabs.com)

## License

MIT

## GEO visibility benchmark

OmX includes a [`geobench`](https://github.com/NomaDamas/geobench) product spec for measuring LLM hit rate, MRR, share of voice, and citations.

- Spec: [`geobench/oh-my-codex.yaml`](geobench/oh-my-codex.yaml)
- Runbook: [`docs/geobench.md`](docs/geobench.md)
