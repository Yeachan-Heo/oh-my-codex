# Troubleshooting execution readiness

Use this page when OMX appears installed but real Codex execution still fails.

## Question submit lock requires recovery

`question_submit_lock_recovery_required:<path>` means an abandoned question submit lock was preserved to avoid overwriting an in-flight answer. A live owner's lock is retained even when it is old. Confirm that no question command or renderer is using the reported lock, then remove that specific lock directory and retry. Do not remove a lock while its owner is still running.

## HUD authority files exist but watcher state looks missing

Check the HUD's working directory and launch environment before assuming the watcher stopped. The HUD and notify-fallback watcher can write to different directories:

| What to inspect | Where to look |
| --- | --- |
| HUD authority owner and cooldown (`notify-fallback-authority-owner.json` and `notify-fallback-authority-state.json`) | `.omx/state` under the HUD working directory, regardless of root overrides |
| Watcher runtime state and logs | `.omx/state` and `.omx/logs` under `OMX_ROOT`, falling back to `OMX_STATE_ROOT`, then the watcher working directory |
| Watcher polling activity (`notify-fallback-state.json`) | `OMX_TEAM_STATE_ROOT` directly, then `.omx/state` under `OMX_ROOT` or `OMX_STATE_ROOT`, in that order. With no root overrides, see below. |

With no root overrides, the watcher checks `.omx/state/session.json` in its working directory and ancestors for a valid match to `OMX_SESSION_ID`. A unique match puts the polling file beside that `session.json`. Without a match or session ID, look in `.omx/state` under the watcher working directory.

For example, with the HUD in `/work`, `OMX_ROOT=/run/project` and `OMX_TEAM_STATE_ROOT=/shared/state`, check `/work/.omx/state` for the authority files, `/run/project/.omx/logs` for logs and `/shared/state/notify-fallback-state.json` for polling activity. Only the team override names the state directory itself.

## Install success vs real execution success

`omx setup` and `omx doctor` validate OMX's local install surface: prompts, skills, AGENTS scaffolding, config files, hooks, and runtime prerequisites. They do not guarantee that the active Codex profile can authenticate and complete a model request.

After `omx doctor`, run a real smoke test from the same shell, HOME, and project directory you will use for OMX:

```bash
codex login status
omx exec --skip-git-repo-check -C . "Reply with exactly OMX-EXEC-OK"
```

Treat the boundary this way:

- Plugin mode requires the installed OMX CLI and scoped setup. Use `omx doctor` from the project root to check the resolved setup scope and the `Skills` check. User setup puts the plugin cache under `${CODEX_HOME:-~/.codex}/plugins/cache/`. Project setup puts it under `<project>/.codex/plugins/cache/`. Look for `<marketplace>/oh-my-codex/<version>/` under the cache for your scope. Setup installs native agent TOMLs for role routing. On supported Codex versions, the plugin registers the native lifecycle hooks. See the [native hook install surface](./codex-native-hooks.md#install-surface) for the legacy fallback.
- Legacy setup installs standalone prompts and skills as well as native agent TOMLs. Use `omx doctor` to check the resolved setup scope. The install-mode line can be absent on a legacy project setup. Use Doctor’s `Prompts` and `Skills` checks to inspect the standalone files in that case.
- If agents or skills are missing, compare Doctor's `Codex home` path with the home used at launch. With project setup, Doctor checks `<project>/.codex`. A nonempty `CODEX_HOME` overrides that path for `omx` and `omx exec`. To use project setup, unset the override in your launch shell and repeat the smoke test. If you intend to keep the override, check its `agents/` directory for the native TOMLs and verify that Codex discovers the OMX skills in that profile. A successful smoke test can still come from a profile without those assets.
- Fresh setup defaults to `--mcp none`. Choose `--mcp compat` if the active scope needs the [first-party MCP compatibility servers](./architecture/cli-first-mcp-taxonomy.md#compatibility-and-recovery-matrix).
- `omx doctor` green: install and local runtime wiring look sane.
- `codex login status` green: the active Codex profile can see login state.
- `omx exec ...` returns `OMX-EXEC-OK`: real execution, auth, provider routing, and current working-directory assumptions are working together.

## Session pointer conflict during a smoke test

`session_pointer_owner_conflict` means OMX refused to start a second session under the selected state root. Keep the existing session and its pointer intact. The `-C` option sets the Codex working directory. OMX selects its launch context before Codex starts, using the shell's working directory and any state root override. For repeated interactive use, the [opt-in state isolation preference](../README.md#concurrent-standard-conversations) allocates fresh child roots; `omx resume`, nested sessions, and explicit root overrides are not redirected.

Open a new terminal directly, outside any active OMX session or Team worker. A subshell started from a worker can inherit its identity and update the existing Team's state. Use the intended Codex profile and launch directory so OMX resolves the setup you want to check.

Use a fresh `OMX_ROOT` for the smoke test. If `OMX_MCP_WORKDIR_ROOTS` is set, choose a fresh root inside one of its allowed directories and keep the allowlist in effect. On macOS and Linux, set `TMPDIR` to an existing allowed directory if the system temp directory is outside the allowlist, then run:

```sh
(
  smoke_root=$(mktemp -d "${TMPDIR:-/tmp}/omx-smoke.XXXXXX") || exit 1
  printf 'OMX smoke state root: %s\n' "$smoke_root"
  env -u CODEX_SESSION_ID -u CODEX_THREAD_ID -u OMX_SESSION_ID \
    -u OMX_STATE_ROOT -u OMX_TEAM_STATE_ROOT -u OMX_TEAM_LEADER_CWD \
    -u OMX_TEAM_INTERNAL_WORKER -u OMX_TEAM_WORKER OMX_ROOT="$smoke_root" \
    omx exec --skip-git-repo-check -C . "Reply with exactly OMX-EXEC-OK"
)
```

On Windows, clear the session and Team variables listed after `env` above in the new terminal. For each variable, replace `NAME` with its name in `Remove-Item Env:NAME -ErrorAction SilentlyContinue` (PowerShell) or `set NAME=` (Command Prompt). Use the [Windows syntax for `OMX_ROOT`](../README.md#concurrent-standard-conversations) to set the fresh root, then run `omx exec --skip-git-repo-check -C . "Reply with exactly OMX-EXEC-OK"` from the intended launch directory.

Check for exit status 0 and a final reply of `OMX-EXEC-OK`.

## Config repair and concurrent edits

Launch repair checks the selected `config.toml` for the retired `[mcp_servers.omx_team_run]` table, duplicate `[tui]` tables, and missing launcher-backed MCP startup timeouts. A healthy configuration is left in place.

Launch repair, setup, uninstall, and other OMX config writers use a shared lock for the same file. Under the lock, repair recalculates against the current configuration and atomically replaces the file only when a fix remains. Setup aborts if the config it planned from has changed. Rerunning setup plans against the latest file.

In project scope, the runtime manifest records the starting project and hook trust state. On exit, OMX applies that session's trust edits under the config lock. If the saved value of an entry differs from its starting value, OMX keeps the saved value. When a runtime config exists without a saved baseline, cleanup warns and skips trust writeback.

On POSIX systems, single-file updates use `cp -p` to carry ownership and permission metadata into the replacement. A linked config is updated at its target and keeps the link in place.

On Windows, single-file updates stage replacements with the existing file's discretionary access control list (DACL) and ownership. OMX checks these before writing the staged config and again before replacement. If Windows cannot preserve these permissions, the update stops and leaves `config.toml` in place.

This coordination applies to writers using the OMX lock protocol. Codex and external editors can still change the file between OMX's final baseline check and replacement.

## Inspect guidance without starting a session

Run from the project root (the leader checkout for Team):

```bash
omx guidance inspect
omx guidance inspect --scope project --profile main --json
omx guidance inspect --profile native-child
omx guidance inspect --session SESSION_ID --json
omx guidance inspect --profile worker --team example --worker worker-1
```

This is an **observed-files** inventory, not a launch simulation. User means
`CODEX_HOME` (default `~/.codex`); project means the current directory. Without
`--scope` both are shown separately. Setup fields reflect only the local
`.omx/setup-scope.json`. Main and native-child show native discovery candidates,
not inherited context. Session IDs (1–64 ASCII letters, digits, underscores or
hyphens) select an overlay under the resolved state root; no active session is
guessed. Team selects the named worker's local worktree artifact when present,
otherwise the shared file. Session and Team paths honor `OMX_ROOT`,
`OMX_STATE_ROOT` and `OMX_TEAM_STATE_ROOT` like the runtime. Team and worker
names start with a lowercase ASCII letter or digit and may also contain hyphens.
The limits are 30 characters for teams and 64 for workers. Run inspection with
the same state-root environment and checkout as the session or Team. Explicit
instruction overrides are flagged, not opened.

JSON schema version 1 uses logical source IDs. `inputBytes` measures each file
in UTF-8. `generatedFileBytes` measures the selected artifact including separators;
do not add it to its inputs. `repeatedComponentBytes` counts each extra exact
copy of a policy-free OMX:AGENTS block in that worker artifact, including the
markers. This is not verified savings. `null` means unmeasured, including
post-filter contributions, tokens and native discovery totals. CLI selection
and model consumption remain unknown. Compare reports for the same checkout
and selectors, not token estimates.

Warnings do not cause failure or repairs. A readable `.omx/setup-scope.json` with invalid JSON is reported as a `setup-invalid` warning and leaves setup fields unknown; unreadable inputs are errors. An invalid selector or incomplete
inspection exits nonzero; links, nonregular files, invalid UTF-8 and files over
4 MiB are refused. Review the JSON before attaching it to a bug report. Share
that report rather than guidance files, session contents or environment dumps.

## AGENTS.md exists, but doctor says the OMX contract is missing

Other Codex ecosystem tools may rewrite `AGENTS.md` while leaving OMX prompts, skills, hooks, and config in place. In that case `omx doctor` warns when the file exists but no longer carries the generated OMX AGENTS contract marker.

To preserve local guidance and restore the OMX-managed contract sections, run:

```bash
omx setup --scope user --merge-agents
```

Use `--scope project` for project-scoped setup. The exact bare policy selectors are `--merge-agents`, `--no-merge-agents`, and `--clear-merge-agents-policy`; equals/value spellings are not supported. An explicit set overrides saved policy, while conflicting set/clear choices fail before setup mutations. Successful explicit sets are saved in the current working root's `./.omx/setup-scope.json`, including with user scope, and valid matching choices are replayed by immediate and deferred updates. They are not global user preferences.

`--no-merge-agents` only suppresses the current merge branch; it does not guarantee preservation or replacement, so normal prompt, skip, managed-refresh, plugin-default, and force behavior remains. Review retains a matching policy while unrelated settings change. Reset or a scope change removes the inherited policy unless the same run explicitly sets it; clear always removes the policy and cannot combine with a set selector. Malformed, unknown, nonboolean, or wrong-scope records are ignored. `--force` is transient and never stored or replayed.

If an active-session or plugin-symlink safeguard skips the current AGENTS write but all other setup work succeeds, an explicit set or clear is atomically committed as future intent. This does not make merging the default or adopt the rejected #2892 behavior. Older OMX versions safely ignore the field but may erase it when rewriting preferences. If you intentionally want to replace the existing file, use `omx setup --scope <user|project> --force`; setup backs up the old file before replacement.

## Recover from an AGENTS.md managed-region conflict

Setup refreshes generated AGENTS guidance only when the managed region still matches its recorded baseline and the `USER:OMX:POLICY` boundaries are well formed. Preview any decision without writing with `omx setup --scope <user|project> --dry-run`; inspect what Codex can discover with `omx guidance inspect --scope <user|project> --json`. `omx doctor` also warns when a legacy generated `AGENTS.md` has no ownership baseline and no longer matches a known pristine rendering; back up local edits and follow the recovery path below before refreshing.

Edit durable personal rules inside `<!-- USER:OMX:POLICY:START --> ... <!-- USER:OMX:POLICY:END -->` in standalone generated `AGENTS.md`, or outside `<!-- OMX:AGENTS:START --> ... <!-- OMX:AGENTS:END -->` in a merged file. Do not edit generated content inside the managed region. Existing projects can keep using inline policy blocks; no external policy file is required.

For user scope, an optional operator-owned source at `$CODEX_HOME/omx/user-policy.md` is projected into one `<!-- OMX:USER-POLICY:PROJECTION:START --> ... <!-- OMX:USER-POLICY:PROJECTION:END -->` block in `$CODEX_HOME/AGENTS.md`. Edit only the source file and re-run setup to refresh the projection. Editing the projected copy is reported as a baseline conflict, and uninstall removes the verified projection while preserving the source file. Without an ownership baseline, uninstall removes the projection only when it still matches the current source; an edited or unverifiable projection is preserved and reported. Setup skips the AGENTS.md update without changing an existing projection when the source path is a symlink, a directory, or cannot be read.

If setup warns `Local edits detected inside the OMX-managed AGENTS.md region`, it leaves the file byte-for-byte unchanged, saves a sibling copy at `AGENTS.md.bak` (or the next `.bak.N`), and prints one recovery command. The command re-runs setup with `--force`, which backs up the conflicted file again and refreshes the generated region. To keep your local edit, copy it out of the `.bak` file into a policy block before running recovery, or restore the `.bak` file afterward. Uninstall also removes that baseline whenever it deletes or rewrites `AGENTS.md`, so a later setup starts from the retained user guidance instead of a stale digest. A legacy generated `AGENTS.md` with no ownership baseline is removed only when its generated bytes match a known pristine rendering for its scope; edited or unrecognized files are skipped without printing their contents. Restore the generated content or re-run setup to record an ownership baseline before uninstalling.

Setup's other pre-overwrite snapshots live under `.omx/backups/setup/<timestamp>/...` for project scope and `${OMX_ROOT:-~/.omx}/backups/setup/<timestamp>/...` for user scope. Restore a saved file by copying it back to its original path.

## Green doctor, but `omx exec` fails with auth errors

Common failure strings include `401 Unauthorized`, `Missing bearer or basic authentication in header`, or `Incorrect API key provided`.

Check the active runtime profile, not only your normal login shell:

1. Print `HOME` and `CODEX_HOME` in the shell that launches OMX.
2. Confirm that the active `~/.codex` or `CODEX_HOME` contains the expected auth and `config.toml`.
3. Re-run `codex login status` from that same shell.

Custom HOME, container, profile, CI, and service-user environments often have a different `~/.codex` from the machine's main user. A working Codex setup in one home does not automatically make another home ready.

## Local proxy or `openai_base_url` mismatch

If your setup depends on an OpenAI-compatible local proxy or gateway, verify that the active runtime config contains the matching base URL:

```toml
openai_base_url = "http://localhost:8317/v1"
```

Use your actual proxy URL. If the profile-local `~/.codex/config.toml` is missing `openai_base_url`, Codex may send the proxy-issued key to the default endpoint. That can make setup and doctor look fine while real execution fails with 401-style auth errors.

## Root-owned or non-writable repo artifacts

OMX runtime and planning artifacts under repo-local `.omx/` and `.beads/` should be writable by the same operating-system user that runs `omx`. Files created through `sudo`, containers, or service users can become `root:root` or otherwise non-writable, which later blocks normal agents from appending plans, state, logs, or context artifacts.

`omx doctor` scans `.omx/` and `.beads/` when they exist and reports exact root-owned, owner-mismatched, or non-writable paths. The safe manual repair is:

```bash
sudo chown -R $(id -u):$(id -g) <repo>
```

Use the repository root for `<repo>`. `omx doctor --force` attempts automatic ownership repair only when the repo root is owned by the invoking user; otherwise it leaves files unchanged and prints manual remediation guidance.

## Autopilot still appears active after cancellation

Check `omx autopilot status --session <id> --json` in the original workspace with its verified session ID. Compare the result with `omx state list-active --json` only when that command resolves to the same session.

The session's `run-state.json` summarizes one run. It can refer to another workflow. On macOS and Linux, an Autopilot state write or ordinary CLI cancellation refreshes an existing summary for the same run. A later start can replace a terminal Autopilot summary in that session. Missing, unrelated or linked summaries stay untouched. Detached cancellation stays within its pinned files. On other platforms, use the primary status because the descriptor-based summary refresh is unavailable.

If a command reports that cancellation committed but the summary refresh failed, check the supervisor before retrying. Preserve both records for diagnosis. Do not restart a task or clear another session based on the summary.

## Stale `doctor --team` or dead tmux session state

`omx doctor --team`, `omx team resume`, or startup diagnostics can fail when a previous team state references a tmux session that no longer exists. The state may mention `resume_blocker`, or the dead session may be recorded under `.omx/state/team/<team-name>/config.json` or `manifest.v2.json`.

If the team is intentionally abandoned and no live tmux session remains, clean it up with:

```bash
omx team shutdown <team-name> --force --confirm-issues
omx cancel
omx doctor --team
```

Do not force-shutdown a team that may still have useful live panes or worker state. Prefer `omx team status <team-name>` and `tmux ls` first when unsure.


## Team operation reports `team_lock_recovery_required`

Stale Team membership, scaling, task-claim, mailbox, shared dispatch, and leader worktree integration locks require manual recovery. Concurrent recovery could otherwise delete a replacement lock while another process is using it. A live owner is preserved even when its lease timestamp is old.

If an operation reports `team_lock_recovery_required:<path>`, stop retries and inspect the exact lock directory and its `owner` file. Confirm the recorded process and all operations using the affected Team state root or leader worktree have stopped before manually removing only that lock directory, then retry the operation. Unknown, malformed, or partially initialized owners require the same confirmation. Process crashes can leave locks requiring this manual recovery.

## `.omx-state-locks/` and `.omx-state-locks.identity.json` persist in the workspace

OMX creates `<workspace>/.omx-state-locks/` and `<workspace>/.omx-state-locks.identity.json` for mode-binding state. Releasing a transaction leaves the lock directories in place on purpose, so this namespace persists by design and is not leaked state.

The only supported way to retire it is to remove the whole disposable workspace, and only after it is fully quiesced: no `omx`, `codex`, HUD, or notify-fallback-watcher process has that workspace as its cwd, and no team or mode is active (check `omx status` and `omx team status`).

Never delete, rewrite, or recreate `.omx-state-locks.identity.json` or the lock directories inside a workspace you keep using. There is no partial retirement command.

On macOS, run `omx state locks inspect` from the directory where the write was
refused, with the same state-root selectors. Add `--json` for structured output.
Inspection reads the existing namespace and marker without taking a lease or
initializing either path. Use it when you need only the namespace check.
Ordinary `omx doctor` also reports the result and may recover unrelated native-hook
journals.

An accepted legacy marker can become unusable after reboot. The inspector reports
insufficient boot evidence separately from an identity mismatch. An incomplete
pair can appear during publication. If the result is incomplete or unstable,
inspect again later and preserve both paths. No inspection result establishes
that a reboot occurred, that writers are inactive, or that recovery is safe.

## Paseo starts Codex without a native session binding

In plugin mode, the hook launcher recognizes a direct Codex app-server child of `Paseo Daemon` on macOS and Linux. It checks the Paseo agent ID against the app-server launch arguments and validates the transcript and workspace. The native handler still decides who may own the session. A different process layout or unavailable process information leaves the route inactive.

Before starting Ultragoal, run `omx doctor` in the agent workspace and check process identity and the session binding. If a local development build lacks the native runtime, run `npm run build:runtime` in the OMX checkout before starting a fresh test session. A successful `omx ralplan run --session <id>` alone does not establish a native binding. Never fabricate a session pointer or copy another agent's ID.

## Stale session pointer blocks state writes (`session.json is present but unusable`)

State writes fail closed with `Cannot resolve writable state scope: session.json is present but unusable.` when a stale-dead selected pointer lacks a valid `OMX_SESSION_ID` binding, when a live managed Codex daemon owns the pointer but is not an OMX runtime, or when the pointer is malformed, belongs to a different working directory, or has indeterminate identity without the bounded exact-session reconciliation described below. Malformed and foreign-working-directory pointers always fail closed; identity-indeterminate pointers have only the narrow exact-session recovery path described below. Durable Ultragoal mutations (`goals.json` story/goal transitions) perform point-in-time writable-authority checks at mutation entry and after lock acquisition; a later SessionStart publication can still interleave before filesystem writes.

### Resumed-session state root and binding mismatch

Writable-state-scope failures now append diagnostic context naming the selected state root, its source (`source: omx-root-env=OMX_ROOT`, `source: omx-state-root-env=OMX_STATE_ROOT`, `source: team-env=OMX_TEAM_STATE_ROOT`, `source: session-authority`, or `source: cwd-default`), and the selected `session.json` status (`usable`, `stale-dead`, `identity-indeterminate`, `malformed`, and so on). For example, when a resumed session's tool shell loses `OMX_ROOT` while retaining `OMX_SESSION_ID`, the resolver selects the worktree-local pointer with `source: cwd-default` and fails closed with the mismatch diagnostic instead of guessing another root from cwd.

OMX-managed local interactive launches (`omx`, `omx launch`, `omx resume`) pass `--no-daemon` to Codex so an app-server daemon cannot reuse another session's environment across the tool-shell boundary (upstream context: openai/codex#53547, openai/codex#64518, openai/codex#67297). Explicit remote/server and `omx exec` paths keep their own semantics; `--no-daemon` does not isolate shared files. If a workflow command still reports a state-root mismatch, re-export the launcher's `OMX_ROOT`/`OMX_STATE_ROOT` in that shell or open a fresh `omx`/`omx resume` session. Run `omx doctor` to inspect the binding; use `omx session pointer recover` only for a verified-dead or managed-daemon pointer, since a live pointer is never overwritten. The Ultragoal Stop hook surfaces this recovery path when either the hook environment or the current turn's paired `omx ultragoal checkpoint` tool output reports the writable state scope failure (anchored to the Stop payload's `turn_id` and the tool call's `call_id`, failing closed on missing or ambiguous evidence), and suppresses repeated identical Stop blocks instead of looping an unachievable checkpoint.

### Session pointer recovery (stale-dead or managed-daemon owner)

To remove a verified-dead selected pointer or a pointer owned by a verified live managed Codex app-server daemon, preserving its exact forensic bytes, use the official recovery command:

```bash
omx session pointer recover --cwd /path/to/project
```

The command serializes with the canonical pointer lock and moves only an authoritative `session.json` whose owner is positively dead or whose matching Linux process identity proves it is a managed Codex `app-server --managed-daemon`, not an OMX runtime. It refuses ordinary live or usable owners, uncertain or reused identities, malformed or foreign pointers, root/lineage mismatches, concurrent changes, I/O failures, and existing quarantine destinations. A successful recovery leaves the canonical pointer absent so an ordinary relaunch can publish a fresh pointer. No native runtime is required: when the atomic no-replace rename provider is unavailable (for example an unhydrated `omx-runtime` on macOS arm64), recovery falls back to a portable `link()` + `unlink()` quarantine with the same no-clobber guarantee.

When the pointer's recorded PID is definitively dead, bind the exact current session explicitly and retry the same command — no manual file surgery:

```bash
export OMX_SESSION_ID=<current-session-id>
omx state write --input '{"mode":"ultragoal","active":true,"current_phase":"reviewing"}' --json
```

Note that a plain OMX relaunch with a stale-dead pointer aborts with `session_pointer_unusable`/`stale-dead` and preserves the pointer, so setting `OMX_SESSION_ID` explicitly is the reliable recovery path for that case. A verified managed-daemon pointer is not considered an OMX owner; OMX launch can replace it, or the recovery command above can quarantine it without stopping the daemon.

### Exact-session reconciliation (identity-indeterminate pointer)

When the pointer's identity is indeterminate, recovery requires the same cwd/state_root authority as stale-dead recovery: the recorded `cwd` must contain the working directory, and the recorded `state_root` — when present — must canonical-match the selected state root (legacy pointers without `state_root` are accepted only when the cwd-derived `.omx/state` root matches exactly). In addition, `OMX_SESSION_ID` must exactly equal the pointer's own recorded `session_id`; no alias resolution is accepted. This is narrower than stale-dead recovery, which accepts any validated binding because a dead owner holds no authority. An identity-indeterminate owner might still be alive, so recovery requires the binding to already match the pointer's own claimed identity, not merely be validated. Scope resolution still never rewrites `session.json`; only a SessionStart hook reconciles the pointer through the normal pointer-lock protocol.

### Known limitation

Pre-commit scope revalidation is a point-in-time check: it reduces but does not eliminate the window between validation and the filesystem commit. A completion that touches several files is not atomic, so a concurrent SessionStart publication can still interleave. Fully addressing this is separate follow-up work: `state: serialize writable commits with SessionStart pointer publication`.

### Still fail-closed

- Malformed and foreign-working-directory pointers always fail closed. An identity-indeterminate pointer also fails closed unless `OMX_SESSION_ID` exactly matches the pointer's own `session_id` and cwd/state_root authority already holds; see **Exact-session reconciliation (identity-indeterminate pointer)**.
- Without an env binding, a stale-dead pointer still blocks writes — set `OMX_SESSION_ID` (a plain relaunch aborts instead of reconciling; only a SessionStart hook reconciles the pointer).
- A live interactive OMX pointer with an unmatched `OMX_SESSION_ID` fails closed as `OMX_SESSION_ID does not match the live session recorded in session.json`; a positively identified managed Codex daemon is not treated as an OMX owner and can be quarantined with the command above.
- Durable Ultragoal mutations (including the legacy aggregate-objective migration that used to run on plain reads) require successful writable-scope resolution: with no selected pointer they keep prior root/unbound behavior, but allowlist violations, conflicting roots, and live-owner mismatches now propagate instead of being ignored.

## Shift+Enter submits instead of inserting a newline in tmux-backed OMX sessions

This is usually **not** a net-new OMX feature gap.

OMX already carries the tmux-side preservation work from issue `#1271` / PR `#1273` (`4405f582`, “Preserve Shift+Enter inside tmux-backed OMX launches”), and current `dev` still enables tmux `extended-keys=always` around OMX-owned Codex launch paths:

- in-tmux launches wrap Codex with `withTmuxExtendedKeys(...)` in `src/cli/index.ts`
- detached tmux launches acquire the same protection through the detached leader bootstrap/cleanup path in `src/cli/index.ts`
- regression tests still cover the enable/restore/lease behavior in `src/cli/__tests__/index.test.ts`

So if `Shift+Enter` still behaves like plain `Enter`, the narrowest likely causes are:

1. **tmux is not actually forwarding extended keys for the reporter's terminal path**
   - tmux only forwards the richer key event when the attached terminal is detected as supporting extended keys
   - `tmux show -gv extended-keys` can say `always`, but forwarding can still fail if the terminal capability is missing or not detected
2. **the reporter is not in the OMX-owned tmux launch path**
   - for example, reproducing in a different pane/session than the one OMX launched or after attaching through a different client path
3. **terminal-specific capability mismatch**
   - some terminals need an explicit tmux `terminal-features` hint for `extkeys`

### Operator checks

Run these from the same tmux client/session where the failure happens:

```bash
tmux show -gv extended-keys
tmux info | grep extkeys
tmux show -gv terminal-features
printf '%s\n' "$TERM" "$TERM_PROGRAM"
```

Expected first check: `always` while OMX is actively running Codex in that tmux-managed path.

If `extended-keys` is **not** `always` during the failing session, that points to an OMX launch-path bug/regression.

If `extended-keys` **is** `always`, but `Shift+Enter` still submits, the likely problem is terminal capability discovery or upstream Codex terminal-input interpretation rather than OMX submission logic.

### Typical environment fix

If your terminal supports extended keys but tmux does not detect it automatically, add an `extkeys` feature hint in `~/.tmux.conf` and restart tmux:

```tmux
set -as terminal-features ',xterm-256color:extkeys'
```

Adjust the terminal pattern if your client advertises a different terminfo name.

### Maintainer triage guidance

- **Open a code fix** only if you can show current `dev` fails to set `extended-keys=always` on the live OMX-owned tmux launch path.
- **Close as environment limitation** if current `dev` sets the tmux option correctly but the reporter's terminal path still does not forward the richer key event.
- **Prefer a docs follow-up** when the root problem is discoverability/operator guidance rather than a broken OMX codepath.

## `omx explore` is hard-deprecated

`omx explore` is hard-deprecated and its direct command surface has been removed. Invoking it now fails intentionally; only `omx explore --help` still prints migration guidance.

- For read-only repository lookups, use the normal Codex repository inspection tools/subagents.
- For explicit shell-native read-only evidence or `--tmux-pane` summaries, use `omx sparkshell -- <command>`.

The earlier explore harness fallback boundaries (sparkshell-backend fallback and in-harness model fallback) no longer apply to a user-facing command, because the command no longer runs a harness. Internal harness-resolution helpers remain only to support `omx doctor`/native-asset diagnostics.

## `omx update` refuses to run on a working-tree build

A checkout that you run directly, or link into a global root with `npm link`, is not owned by any package manager. `omx update` refuses it explicitly:

```
[omx] This build runs from a working tree (/path/to/oh-my-codex), which no package manager owns.
      Self-update is refused; pull and rebuild the checkout instead.
```

Update such a build with `git pull && npm run build`. The launch-time check makes the same determination silently and records the cadence, so a linked dev build never nags on startup and never overwrites your tree.

This is distinct from `[omx] Unable to determine whether this global install is owned by npm or Bun`, which means the package root *is* inside a global `node_modules` but neither manager could be validated as its owner — reinstall globally with npm or Bun.

## The prompt input line drifts into the middle of the pane

Symptom: after a multi-agent/review workflow finishes, the Codex composer (`Ask Codex to do anything`) no longer sits directly above the bottom bars — it renders partway up the pane, with unused rows below it.

The composer is drawn by the Codex CLI itself, not by OMX. OMX only mutates the *pane* around it (HUD split, pane teardown, geometry changes, `send-keys` nudges, and the detached-client `clear-history` prune hook). Every one of those mutations was exercised against a live Codex TUI on `codex-cli 0.152.1` / `tmux 3.2a`, both idle and mid-stream, and none of them desynced the composer anchor:

| mutation | idle | mid-stream |
|---|---|---|
| HUD-style `split-window -v -f -l <n>` below the pane | anchored | anchored |
| `kill-pane` on the HUD pane (pane grows back) | anchored | anchored |
| window shrink 30 → 12 rows, then grow to 40 rows | re-anchors | re-anchors |
| `clear-history` on the leader pane (detach prune hook) | anchored | anchored |
| `detach-client` → `clear-history` → reattach | anchored | anchored |
| nudge transport `C-u` → trigger text → `Tab` → `Enter` | anchored | anchored |
| `alternate-screen off` + `aggressive-resize on` during the above | anchored | anchored |

So a drift is environment-specific rather than an unconditional OMX layout bug.

### Recovery

Force the TUI to recompute its layout by changing the pane geometry once:

```bash
tmux resize-pane -D 1 && tmux resize-pane -U 1
```

If that restores the composer to the bottom, the pane content was fine and only the app's cached bottom anchor was stale (an anchor desync). If the drift survives a resize, it is a genuine layout bug and worth an issue.

### What to attach when reporting it

1. `codex --version` from the affected session (the inline-viewport anchor logic is Codex-side and version-sensitive).
2. `tmux -V` and `tmux show -g | grep -iE 'aggressive-resize|alternate-screen|default-terminal|terminal-overrides'`.
3. Whether the resize nudge above heals it.
4. Whether the drift appeared while output was still streaming or only once everything was idle.
5. Terminal emulator, `TERM`, and any wrapper in the pane (`ssh`, `script`, `asciinema`, nested multiplexer).

## A multi-line assistant response is rendered as one line, or the rest of it is unreachable

Symptom: a long response shows only its first line (or only its tail), scrolling back does not reveal the rest, and `/copy` still reports that it copied the *whole* response.

`/copy` succeeding is the tell: the response is intact in session state, so nothing was truncated at generation time — the missing rows fell out of the terminal's **scrollback**, which is a pane property, not an OMX buffer.

Measured on `tmux 3.2a` with 1500 emitted lines in an 80x24 pane:

| effective `history-limit` at pane creation | lines recoverable with `capture-pane -S -` |
|---|---|
| 200 | 220 (visible screen + a small tail) |
| 5000 | 1500 (all of them) |

Two things follow, and both matter:

1. **`history-limit` is captured when the pane is created.** Setting it afterwards — session-scoped or pane-scoped — does not grow the existing pane's scrollback. It only affects panes created later.
2. OMX clamps `history-limit` for its own detached leader sessions to bound memory. That clamp is `5000` lines and is overridable with `OMX_TMUX_HISTORY_LIMIT` (accepted range 500–200000; anything unparseable falls back to the default rather than shrinking your transcript).

### Recovery and prevention

```bash
# recover the text you cannot see right now
/copy                       # in the Codex TUI: the full response goes to the clipboard

# prevent it for future panes/sessions
tmux set -g history-limit 20000          # or put it in ~/.tmux.conf
OMX_TMUX_HISTORY_LIMIT=20000 omx         # raise the OMX-owned leader clamp too
```

Then start a fresh pane — the current pane keeps the scrollback size it was born with.

If the response is unreachable even in a pane created with a large `history-limit`, that is a rendering defect rather than scrollback loss; attach `codex --version`, `tmux -V`, `tmux show -gv history-limit`, the pane size, and whether `/copy` returns the full text.
