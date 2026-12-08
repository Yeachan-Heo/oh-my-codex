# Rust Runtime Thin-Adapter Contract

## Canonical ownership

Rust core is the single semantic owner for:

- authority
- lifecycle/session state
- dispatch/backlog
- mailbox delivery state
- replay/recovery
- readiness/diagnostics
- canonical mux operations

JS, HUD, CLI, and tmux are thin delivery/observer adapters. They may read
compatibility artifacts, but they MUST NOT define or mutate semantic truth on
their own.

Current migration follow-ups that still fall short of this target are tracked in
`docs/qa/runtime-team-seam-audit-2026-04-01.md`.

## Compatibility artifacts

Legacy readers continue to read the same state files, but only as
Rust-authored compatibility views.

| Reader | Compatibility files | Compatibility guarantee |
|---|---|---|
| `omx team status` | `.omx/state/team/<team>/config.json`, `manifest.v2.json`, `tasks/*.json`, `approvals/*.json`, `workers/*` | Manifest-backed team config is authoritative when both config and manifest exist. |
| `omx doctor --team` | `.omx/state/team/<team>/config.json`, `manifest.v2.json`, `workers/*/status.json`, `workers/*/heartbeat.json`, `.omx/state/hud-state.json` | Manifest-backed tmux/session identity is authoritative when both config and manifest exist. |
| HUD readers | `.omx/state/session.json`, `.omx/state/sessions/<session>/team-state.json`, `.omx/state/team-state.json`, `.omx/state/ralph-state.json` | Session-scoped files are authoritative when a session is active; root files are compatibility fallback only. |

## Rust-authored runtime files

The `RuntimeEngine` (in `crates/omx-runtime-core/src/engine.rs`) writes the following files in the configured `state_dir`:

| File | Written by | Content |
|---|---|---|
| `snapshot.json` | `persist()` | Full `RuntimeSnapshot` — `schema_version`, `authority`, `backlog`, `replay`, `readiness` |
| `events.json` | `persist()` | Authoritative event log, an array of `RuntimeEvent` values in `#[serde(tag = "event")]` format |
| `dispatch-seen.json` | `persist()` | Permanent dispatch request IDs, including IDs whose events were compacted or removed |
| `authority.json` | `write_snapshot_sections()` | `AuthoritySnapshot` section for TS readers |
| `backlog.json` | `write_snapshot_sections()` | `BacklogSnapshot` counts (`pending`, `notified`, `delivered`, `failed`) for TS readers |
| `readiness.json` | `write_snapshot_sections()` | `ReadinessSnapshot` (`ready`, `reasons`) for TS readers |
| `replay.json` | `write_snapshot_sections()` | `ReplaySnapshot` state for TS readers |
| `dispatch.json` | `persist()` | Full `DispatchLog` with a `records` array for team status readers |
| `mailbox.json` | `persist()` | Full `MailboxLog` with a `records` array for team/message readers |

With `engine.lock` held exclusively, `persist()` publishes the snapshot,
dispatch ID ledger, events, mailbox, and dispatch in that order. For each
file it writes and syncs a unique temporary file in `state_dir`, renames it
over the destination, and syncs the directory where supported. On Unix,
replacement preserves the existing file's access mode.

A failure before a file's rename preserves the previous bytes at that path.
A directory sync error can be reported after the replacement is visible.
The guarantee applies to each file independently, so an interruption can
leave newer events alongside older projections.

Reload replays events in order and checks dispatch IDs against the ledger.
Mailbox recovery uses in-memory indexes for record positions by Team and message
ID. Acknowledgements without a Team require a message ID unique across the
mailbox. Legacy creation events recover missing bodies from a unique projection
record with the same Team and message ID. The projection still stores its
records in order, and load fails closed when a replay input is invalid.

The CLI writes the four snapshot sections after `persist()`. Core callers
can use `write_compatibility_view()` to export those sections and both
projections. That method takes the same engine lock when publishing the
projections. TS readers treat the Rust-authored files as read-only.

## Thin-adapter rules

1. Compatibility readers must ignore unknown fields and preserve their current
   JSON envelopes.
2. Legacy tmux typing is delivery only; it does not establish semantic truth.
3. If Rust-authored compatibility files and legacy JS defaults disagree, the
   Rust-authored file wins.
4. JS file writes remain fallback-only for lanes where the bridge is disabled or
   unavailable; they are not canonical when the Rust bridge succeeds.
5. Unknown delivery failures are surfaced as adapter failures, not as semantic
   owner changes.

## Consumer matrix

| Consumer | Responsibility |
|---|---|
| Team CLI | Read Rust-authored compatibility artifacts and render them faithfully. |
| Doctor CLI | Report readiness from Rust-authored compatibility artifacts, then layer adapter health checks on top. |
| HUD | Stay read-only and scope-aware. |
| Notify/watchers | Deliver events; never become the semantic owner of the run. |
