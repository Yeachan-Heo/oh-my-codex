# OMX Team Mutation Contract for Interop Brokers

This document defines the supported **mutation path** for external interoperability brokers.

## Rule of record

External systems must mutate team state through CLI interop:

```bash
omx team api <operation> --input '<json-object>' --json
```

Legacy `team_*` MCP APIs are hard-deprecated and return a deprecation error with a CLI hint.
Direct writes to `.omx/state/team/...` are unsupported and may violate runtime invariants.

## Required task mutation flow

1. Read current task:
   - `omx team api read-task --json`
2. Claim with optimistic version:
   - `omx team api claim-task --json`
3. During work, renew the current unexpired token using `omx team api renew-task-claim --json` (see Task claim renewal below), then transition terminal state with claim token:
   - `omx team api transition-task-status --json` (`in_progress -> completed|failed`)
4. Use `omx team api release-task-claim --json` only for rollback/requeue-to-pending flows.

### Terminal task events

The transition validates the claim, writes the terminal task and its version,
then appends `task_completed` or `task_failed`. If the append fails, the task
record still reflects the accepted transition. A transition retry reports
`already_terminal`. Before replacing its status snapshot, a writable monitor
rereads the task records, checks the event log, and appends any missing terminal
event under the Team task/membership barrier. An internal reopen reconciles the
outgoing terminal record before changing its status.

The Team instance, task ID, and version at entry into terminal status identify
the transition. Event IDs are UUIDs and remain valid as cursors in file order.
For legacy UUID events, a matching Team, task, terminal event type, and worker
count as publication when the event time is at or after the Team's creation,
the task's creation, and the recorded terminal time. Repairing a legacy task
without a terminal time requires a different prior status for that task in
the latest monitor snapshot. If that snapshot cannot be read, monitor and
reopen leave the prior snapshot and terminal task available for retry.
For such a completion, the old monitor marker can corroborate a matching UUID
record written at or after the Team and task were created. The record must be
present in the event log.
A complete JSON record at the end of the log is readable with or without a final
newline. Each append starts and ends with a newline so an interrupted line stays
separate from the next event. Readers skip blank and malformed lines.

## Worker completion evidence

Tasks explicitly marked `requires_code_change: true` must supply a JSON evidence
report before transitioning from `in_progress` to `completed`. This validates the
report's format, current claim, and clean committed worker HEAD; it does not authenticate
whether the reported commands actually ran. Existing claim, lease, delegation and
coordination checks still apply.

After claiming, commit the code and verify that exact commit. Leave the Git
worktree clean, then write the report under `.omx/evidence/` in the worker's
assigned `worktree_path`, falling back to `working_dir` or the API call's working
directory. Keep `.omx/` runtime state ignored by Git (for example in the repository's
local `info/exclude`); do not commit runtime evidence or raw claim tokens.
Use a path without whitespace, for example
`.omx/evidence/task-1.json`:

```json
{
  "teamName": "my-team",
  "taskId": "1",
  "claimTokenSha256": "<SHA-256 hex digest of the current claim token>",
  "verifiedHead": "<full git rev-parse HEAD SHA of the verified commit>",
  "summary": "Fix addition and verify positive and negative inputs",
  "verification": [
    {
      "command": "node --test add.test.mjs",
      "result": "passed",
      "output": "2 tests passed; 0 failed"
    }
  ],
  "unverified": ["Manual UI validation was not run"]
}
```

Replace the example identity, digest and verification output with the actual task
and observed results. Hash the token returned by the latest successful `claim-task`
using SHA-256 with lowercase hexadecimal encoding; do not put the raw token in the
report.
`verification` must contain at least one check with a non-empty command, the exact
result `"passed"`, and non-empty output. `summary` must be non-empty. Obvious
placeholder values such as `TODO`, `TBD` and `not run` are rejected in these text
fields. `unverified` is a required array of non-empty, non-placeholder descriptions
of validation gaps; use `[]` when there are none.

Complete through the existing API, with both a structured verification summary
and the evidence marker on its own line in the `result` string:

```bash
omx team api transition-task-status --input '{"team_name":"my-team","task_id":"1","from":"in_progress","to":"completed","claim_token":"<current-claim-token>","result":"Verification: PASS\nEVIDENCE_RECORDED: .omx/evidence/task-1.json"}' --json
```

The summary must pass the existing team verification gate: include `Verification:`
or a `## Verification` heading and PASS/FAIL checks or command references. A marker
alone, or a heading without a verification signal, is rejected even with a valid
report. The task stays `in_progress`, so the client can correct the result and retry
with the same live claim instead of leaving a completed task stuck in `team-verify`.

The report must be a regular, non-empty JSON file of at most 1 MiB, located inside
the worker's `.omx/evidence/` directory. Symlinked files or directories beneath
the working directory are rejected. Its
modification time must be at or after the current claim's `claimed_at`, and its
`teamName`, string `taskId` and `claimTokenSha256` must match the task and claim.
`verifiedHead` must equal the full current Git HEAD SHA and the worktree must be
clean, including untracked files and submodules. Completion records this SHA as
authoritative `verified_head`; clients cannot set it through create/update-task.
Git commit timestamps are not evidence identity. After releasing and reclaiming,
regenerate the report with the new token's hash;
refreshing only the old report's modification time is insufficient.

A rejected report returns `data.ok: false`, `data.error: "invalid_completion_evidence"`
and a human-readable `data.reason`. The outer envelope may still have `ok: true`:
clients must inspect `data.ok`, not just the process exit status or envelope. A
rejection keeps the current claim and the task stays `in_progress`.

### Generated plans

CLI-generated tasks default completion evidence on for execution-capable roles,
including implementation and test-writing roles. Implicit implementation or repair
requests routed to `debugger` also require evidence, including polite request
prefixes such as "please" or "could you" and combinations such as "could you please".
Recognized analysis deliverables remain optional even when heuristic routing falls
back to an execution role; mixed requests with explicit implementation or test-writing
actions still require evidence. Explicit analysis roles remain optional.
Short analysis requests are also evidence-optional. CLI and DAG generation share
the same intent rules for mutation verbs, and DAG subjects and descriptions are
classified independently so either field can establish a coding requirement.
Localized mutation vocabulary supported by role routing and implementation actions
in temporal/purpose clauses also require evidence. Explanations, questions, and
negated purpose clauses retain their read-only context. List splitting preserves
analysis headers and later independent implementation instructions. Explicit report
output files require evidence; analysis labels and candidate options retain their
read-only context. Explicit no-change directives and analysis requests prefixed
with "only" or "just" remain read-only. Analysis list items retain their header
and individual assignments, including any later implementation request.
Auto-generated implementation, test-writing, and additional implementation aspects
inherit the original task's evidence requirement regardless of heuristic role
routing. Analysis-only tasks and explicitly selected analysis/read-only roles
remain optional after splitting.
DAG imports use the effective
role's tool access when `requires_code_change` is absent; an explicit boolean
still wins. Known analysis/read-only roles stay optional. Unknown roles default
to requiring evidence. Existing task records and direct API clients retain the
compatibility rules below.

### Compatibility

- Task enumeration rejects unreadable, malformed, non-regular, or ID-mismatched
  task files, and missing or symlinked task directories in an existing Team,
  with `team_task_read_failed`. Monitoring and shutdown retain the
  Team state instead of counting those records as absent or completed.
- Monitoring and shutdown preserve existing Git operations. A
  `git_operation_in_progress` error requires finishing or aborting that operation
  manually before retrying. Integration aborts only a merge/cherry-pick whose
  operation marker matches its source commit.
- Worker Git-operation blockers are recorded per worker without discarding
  other workers' integration progress. Completed Git delivery receipts are
  saved at the integration boundary, before later phase or mailbox operations
  can fail. The event log records each concurrent task completion once.
  Forced shutdown stops owned workers before checking Git cleanup blockers;
  an unresolved operation retains its worktree and Team state for recovery.
  Guarded removal rechecks Git operation state after asynchronous preparation,
  and shutdown does not suppress task-read failures after its preflight.
  Leader-stop observations keep unreadable task state actionable and request
  attention with `task_state_unavailable` rather than reporting finished work.
- Before guarded worktree removal, ignored, untracked completion reports with
  the recognized evidence schema are archived in the Git common directory's
  `omx-completion-evidence/` directory. Other ignored files, unrecognized reports,
  tracked reports and symlinks remain protected and can still block removal.
- Tasks with `requires_code_change: false` or an absent flag retain their existing
  completion behavior. Transitions to `failed` do not require this report. Already
  completed task records are not revalidated.
- Existing clients completing tasks marked `true` must now create and cite the
  report, retain the structured verification summary, and handle
  `invalid_completion_evidence`; neither plain-text verification nor a report
  marker alone is sufficient.
- Code clients must commit before verifying and include `verifiedHead`; dirty or
  different-HEAD reports are rejected. Monitoring no longer stages or auto-commits
  worker changes. Integration requires idle/done, completed associated tasks, a
  clean worktree, and a code-task `verified_head` matching its current HEAD.
  Completed `requires_code_change:false` research needs no code verification and
  does not veto a separate verified code handoff, but cannot authorize one alone.
- Legacy completed tasks without `verified_head` are not silently treated as
  verified Git handoffs. Their completion records remain unchanged, but cannot
  authorize integration. To migrate, create a new `requires_code_change:true` task
  for that worker (start a continuation first if the team is already terminal),
  claim it, verify the committed current HEAD, and complete it
  with fresh evidence; do not backfill a SHA from old result text or timestamps.
  After any later edit or different HEAD (including a rebase), repeat this verified
  handoff before publishing further output.
- Once `requires_code_change` is `true`, `update-task` cannot set it to `false`,
  including while pending or after releasing a claim. This returns outer
  `ok: false` with `error.code: "operation_failed"`. Choose the flag when defining
  the task; releasing a claim does not disable the evidence requirement.
- `update-task` can enable the requirement before a task is terminal, but cannot
  change a false or absent flag to `true` on a `completed` or `failed` task. It
  returns `operation_failed` without changing the terminal record. Reapplying
  `true` to an already-enabled task and updating other metadata remain supported.
- New claims include `claimed_at`. It is optional for persisted-state compatibility;
  validation falls back to the task's `created_at` for older claims without it.
- The CLI operation names, envelope schema version and successful transition shape
  are unchanged. Implementation tasks must enter `completed` through the claim-safe
  transition path; the shared `updateTask` helper also rejects direct completion
  of tasks already marked `true`.

## Legacy MCP -> CLI migration table

| Legacy `team_*` tool | CLI operation |
|---|---|
| `team_send_message` | `omx team api send-message --json` |
| `team_broadcast` | `omx team api broadcast --json` |
| `team_mailbox_list` | `omx team api mailbox-list --json` |
| `team_mailbox_mark_notified` | `omx team api mailbox-mark-notified --json` |
| `team_mailbox_mark_delivered` | `omx team api mailbox-mark-delivered --json` |
| `team_create_task` | `omx team api create-task --json` |
| `team_read_task` | `omx team api read-task --json` |
| `team_list_tasks` | `omx team api list-tasks --json` |
| `team_update_task` | `omx team api update-task --json` |
| `team_claim_task` | `omx team api claim-task --json` |
| `team_transition_task_status` | `omx team api transition-task-status --json` |
| `team_release_task_claim` | `omx team api release-task-claim --json` |
| `team_read_config` | `omx team api read-config --json` |
| `team_read_manifest` | `omx team api read-manifest --json` |
| `team_read_worker_status` | `omx team api read-worker-status --json` |
| `team_read_worker_heartbeat` | `omx team api read-worker-heartbeat --json` |
| `team_update_worker_heartbeat` | `omx team api update-worker-heartbeat --json` |
| `team_write_worker_inbox` | `omx team api write-worker-inbox --json` |
| `team_write_worker_identity` | `omx team api write-worker-identity --json` |
| `team_append_event` | `omx team api append-event --json` |
| `team_get_summary` | `omx team api get-summary --json` |
| `team_cleanup` | `omx team api cleanup --json` |
| `team_write_shutdown_request` | `omx team api write-shutdown-request --json` |
| `team_read_shutdown_ack` | `omx team api read-shutdown-ack --json` |
| `team_read_monitor_snapshot` | `omx team api read-monitor-snapshot --json` |
| `team_write_monitor_snapshot` | `omx team api write-monitor-snapshot --json` |
| `team_read_task_approval` | `omx team api read-task-approval --json` |
| `team_write_task_approval` | `omx team api write-task-approval --json` |

## Message lifecycle operations

- send: `send-message`, `broadcast`
- inspect: `mailbox-list`
- delivery markers: `mailbox-mark-notified`, `mailbox-mark-delivered`

## Dispatch policy (authoritative path)

- Use `omx team api ... --json` + team state files as the authoritative delivery/control path.
- Direct tmux typing (`tmux send-keys`, repeated Enter injection) is operational fallback only, not a mutation contract.
- Interop brokers and worker automations should never assume tmux keystroke delivery implies successful mailbox/task mutation; always verify via JSON envelope + state reads.
- Rust-core + thin-adapter reader compatibility and release gating are documented in
  `docs/contracts/rust-runtime-thin-adapter-contract.md` and
  `docs/qa/rust-runtime-thin-adapter-gate.md`.

## Event read / wakeability contract

When brokers inspect team events via `read-events` / `await-event`:

- Events are returned in canonical form. Legacy `worker_idle` log entries normalize to `worker_state_changed` and keep `source_type: "worker_idle"`.
- `wakeable_only=true` mirrors `omx team await` semantics. Wakeable events include terminal task events, worker state changes, `leader_notification_deferred`, `all_workers_idle`, `team_leader_nudge`, `worker_merge_conflict`, and the per-signal stale alerts.
- Audit-only diff/report events such as `worker_diff_report` and `worker_merge_report` stay durable but non-wakeable.
- `worker_merge_conflict` remains the compatibility event for actionable integration conflicts; consumers should continue routing conflict handling on that event type while reading richer `metadata` when present.

## JSON envelope contract

`--json` output is machine-readable and stable:

- success:
  - `{"schema_version":"1.0","timestamp":"<ISO>","command":"omx team api <operation>","ok":true,"operation":"<operation>","data":{...}}`
- failure:
  - `{"schema_version":"1.0","timestamp":"<ISO>","command":"omx team api ...","ok":false,"operation":"<operation|unknown>","error":{"code":"<code>","message":"<message>"}}`

## Notes

- `transition-task-status` is the claim-safe terminal transition path.
  - Runtime enforces `in_progress -> completed|failed`; other transitions return `invalid_transition`.
- `release-task-claim` intentionally resets the task to `pending`; it is not a completion operation.
- `update-task` only accepts `subject`, `description`, `blocked_by`, and `requires_code_change` as mutable fields.
- `create-task` and `update-task` accept `blocked_by` as an array of task ID strings, including an empty array. Invalid values return `invalid_input` before writing team state.
- If a stored task's effective dependency list is malformed, `claim-task` returns `operation_failed` with the team and task ID and leaves the task file untouched.
- `append-event.type` and `write-task-approval.status` enforce strict enum validation.

### Task claim renewal

Claims have a 15-minute lease. `omx team api renew-task-claim --input '{"team_name":"my-team","task_id":"1","worker":"worker-1","claim_token":"<claimToken>"}' --json` renews an unexpired claim to at least 15 minutes from now. Renew at least every 5 minutes while working. For blocking commands/tool waits, generated worker instructions include an executable `with_task_lease` Bash wrapper: it renews immediately before starting, then every 5 minutes while its work child lives; validates command exit, JSON, outer `ok` and inner `data.ok`; stops its work child and returns failure on renewal rejection/crash; and cleans up its own direct work/renewer children on exit/signals. Descendant processes beyond those direct children remain the command's responsibility. Renewal retains the token and original `claimed_at`, increments task version, and uses the membership barrier and task claim lock. Only an existing member with the matching task owner and token may renew; expired/terminal/reclaimed claims cannot be resurrected.

Workers record `state: "working"`, `current_task_id`, and `current_claim_token` (the returned claim token) in their worker `status.json`. The notify and successful Bash PostToolUse heartbeat hooks automatically renew that captured token; heartbeats/status alone never renew a token read from the task. Missing hooks or a single tool lasting past the lease require explicit periodic renewal. On renewal failure, stop work and report to the leader rather than overwriting/reclaiming the task.
