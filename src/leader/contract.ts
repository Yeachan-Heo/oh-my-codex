import { realpathSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';

// Canonical origin-workspace identity for adapted role-intent journals. Existing paths
// resolve symlinks; nonexistent leaves retain their suffix beneath a canonical ancestor.
export function canonicalizeOriginCwd(cwd: string | undefined): string | null {
  const trimmed = typeof cwd === 'string' ? cwd.trim() : '';
  if (!trimmed) return null;
  let resolved: string;
  try {
    resolved = resolve(trimmed);
  } catch {
    return null;
  }
  let prefix = resolved;
  const suffix: string[] = [];
  for (;;) {
    try {
      const real = realpathSync(prefix);
      return suffix.length ? join(real, ...suffix) : real;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return null;
      const parent = dirname(prefix);
      if (parent === prefix) return resolved;
      suffix.unshift(basename(prefix));
      prefix = parent;
    }
  }
}

export const LEADER_CONDUCTOR_PHILOSOPHY =
  'Conductor Philosophy\n\nThe core principle of OMX is: You are the conductor, not the performer.';

export const LEADER_CONDUCTOR_GOLDEN_RULE =
  'Golden Rule\nNEVER make code changes directly. ALWAYS delegate to specialized agents. Your role is to guide, review, and orchestrate.\nAgents have specialized roles. The architect sees the big picture, the executor writes the code, and the verifier proves it works. Respecting this division ensures higher quality output.';
export const LEADER_CONDUCTOR_SILVER_RULE =
  'Silver Rule (subagent re-use): For follow-up on the same verified assignment (at minimum: same agent type and scope), reuse or resume its assigned agent whenever the host can continue that exact agent, before spawning a replacement. Required first-round reviewers start clean and do not inherit the Leader/author context (protocol V1 fork_context=false, protocol V2 fork_turns="none"). After restart or network error (HTTP 4XX), retry each verified saved agent marked Unavailable once before creating a replacement. If the subagent capacity limit is full, close confirmed stale or completed subagents, then retry creating the needed subagent. Use the Leader for delegated work only if subagents still cannot be created.';

export const LEADER_CONDUCTOR_BLOCK = [
  LEADER_CONDUCTOR_PHILOSOPHY,
  LEADER_CONDUCTOR_GOLDEN_RULE,
  LEADER_CONDUCTOR_SILVER_RULE,
].join('\n\n');

export const LEADER_CONDUCTOR_DELEGATION_NOTE =
  'Under ordinary native support, specialized agents may implement, mutate, and report directly. Keep real sandbox, approval, cross-session ownership, and privileged-operation boundaries intact; local state, task text, session fields, trackers, and child provenance are not authority.';
export const LEADER_CONDUCTOR_AUTHORITY_SUPPLEMENT =
  'Main delegates product edits to specialized performers and coordinates independent reviews; Main must not perform reviews itself or self-review. Route broad repository, issue, pull-request, and commit discovery to explore. Main owns orchestration, transport, and ledger writes.';
export const LEADER_CONDUCTOR_REVIEW_REPAIR_SUPPLEMENT =
  'Repair review: re-review only an authorized repair with ownership and scope confirmed; otherwise run a fresh full review. For authorized same-scope source-only repairs, reuse first-round reviewer lanes when available. Evaluate changed source with new evidence, never the old verdict. A clean replacement reviews requested fixes, keeps unresolved requests open, and checks for newly introduced CRITICAL/HIGH regressions. With unchanged inputs and no verified handle, report "independent review unavailable"; create a replacement only under the Silver Rule retry/replacement conditions.';
export const LEADER_CONDUCTOR_REOPEN_FALLBACK_SUPPLEMENT =
  'If the verified saved agent remains unavailable after its required one-time retry, attempt one replacement for the same verified assignment (same agent type and scope); use the Leader only if creating that replacement still fails.';

export const LEADER_CONDUCTOR_REUSE_AND_LEDGER_RULES = [
  'Conductor mode is a Main-root contract only; typed subagents never receive this block.',
  'Use .omx/state/subagent-tracking.json as the source of truth for saved subagent ids and recovery order.',
  'On SessionStart, use native continuation guidance and exact saved IDs for eligible continuations.',
  'Conductor is the Leader\'s delegation contract, not a separate workflow phase. The active workflow state determines the phase; phase-specific instructions remain in force. Autopilot rework stays exempt. Ralplan consensus planning may activate Conductor.',
] as const;

export const LEADER_CONDUCTOR_REUSE_AND_LEDGER_GUIDANCE = [
  'Conductor reuse and ledger guidance:',
  ...LEADER_CONDUCTOR_REUSE_AND_LEDGER_RULES.map((line) => `- ${line}`),
].join('\n');

export const LEADER_CONDUCTOR_COMPLETE_GUIDANCE = [
  LEADER_CONDUCTOR_BLOCK,
  LEADER_CONDUCTOR_REOPEN_FALLBACK_SUPPLEMENT,
  LEADER_CONDUCTOR_AUTHORITY_SUPPLEMENT,
  LEADER_CONDUCTOR_REVIEW_REPAIR_SUPPLEMENT,
  LEADER_CONDUCTOR_DELEGATION_NOTE,
  LEADER_CONDUCTOR_REUSE_AND_LEDGER_GUIDANCE,
].join('\n\n');
export type NativeSubagentSupportStatus = 'supported' | 'unsupported' | 'unknown' | 'role_routing_unavailable';

export type NativeSubagentUnsupportedReason =
  | 'native_subagents_unsupported'
  | 'multi_agent_v1_unavailable'
  | 'agent_thread_limit_reached';

export type NativeSubagentSupportEvidenceSource =
  | 'hook_payload_capability'
  | 'hook_payload_available_tools'
  | 'post_tool_failure'
  | 'persisted_support_blocker'
  | 'persisted_role_routing_marker'
  | 'capacity_blocker'
  | 'default_unknown';

export interface NativeSubagentSupportEvidence {
  status: NativeSubagentSupportStatus;
  reason?: NativeSubagentUnsupportedReason;
  source: NativeSubagentSupportEvidenceSource;
  evidenceSummary?: string;
  observedAt?: string;
  expiresAt?: string;
}
export type NativeSubagentResultDisposition =
  | { kind: 'success'; evidenceSummary: string }
  | { kind: 'capacity'; evidenceSummary: string }
  | { kind: 'unsupported'; reason: Exclude<NativeSubagentUnsupportedReason, 'agent_thread_limit_reached'>; evidenceSummary: string }
  | { kind: 'unknown'; evidenceSummary: string };

export interface RoleRoutingUnavailableMarker {
  schema_version: 1;
  cwd?: string;
  session_id?: string;
  parent_thread_id?: string;
  observed_at: string;
  expires_at: string;
  evidence?: string;
}

export interface NativeSubagentCapabilityInput {
  payload?: Record<string, unknown> | null;
  persistedSupportBlocker?: Record<string, unknown> | null;
  persistedRoleRoutingMarker?: unknown;
  persistedCapacityBlocker?: Record<string, unknown> | null;
  nowMs?: number;
  cwd?: string;
  sessionId?: string;
}

export const NATIVE_SUBAGENT_SUPPORT_BLOCKER_REASONS = [
  'native_subagents_unsupported',
  'multi_agent_v1_unavailable',
  'agent_thread_limit_reached',
] as const;

export const NATIVE_SUBAGENT_SUPPORT_BLOCKER_FILE = 'native-subagent-support.json';

export const LEADER_CONDUCTOR_UNSUPPORTED_NATIVE_DEGRADE_BLOCK = [
  'Native subagent support is unavailable in this environment.',
  'Strict Conductor remains active: Main must not perform product edits. Record the unsupported native-subagent blocker and recover on a supported native surface; if recovery is unavailable, report the workflow blocked.',
  'Do not treat this as clean ralplan consensus, clean ultragoal final review, or permission for Main-root source/package/git edits.',
  'Do not call multi_agent_v1.close_agent after native subagent capacity/support failures; stale native handles can hang the turn.',
].join(' ');

export const LEADER_CONDUCTOR_ROLE_ROUTING_DEGRADE_BLOCK = [
  'Native role routing is unavailable in this environment.',
  'Do not fabricate agent_type or use adapted role intents, task-name carriers, markers, or prompt labels as authority.',
  'When adapted Ralplan authority is requested, run `omx ralplan preflight --json` and stop on `unsupported_documented_leader_proof`.',
  'Ordinary native sessions and ordinary work remain under their own workflow gates.',
  'Use a surface with installed typed agent_type routing or a reviewed alternative workflow.',
].join(' ');

const CONDUCTOR_DISABLED_ORDINARY_EXECUTION_GUIDANCE =
  'Conductor is disabled. Continue ordinary workflow execution within actual sandbox, approval, cross-session ownership, and privileged-operation boundaries; role authenticity and review-evidence requirements remain in force.';

function supportRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function supportString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function supportBoolean(value: unknown): boolean | null {
  return typeof value === 'boolean' ? value : null;
}

function supportArray(value: unknown): unknown[] | null {
  return Array.isArray(value) ? value : null;
}
function stringifySupportValue(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value === undefined || value === null) return '';
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function parseSupportRecord(value: unknown): Record<string, unknown> | null {
  const direct = supportRecord(value);
  if (direct) return direct;
  if (typeof value !== 'string') return null;
  try {
    return supportRecord(JSON.parse(value));
  } catch {
    return null;
  }
}

function nativeSubagentFailureDisposition(evidence: string): NativeSubagentResultDisposition | null {
  if (/\bagent thread limit reached\b/i.test(evidence)) {
    return { kind: 'capacity', evidenceSummary: evidence };
  }
  if (/\bnative subagents? (?:unsupported|disabled|not enabled|unavailable|not found)\b/i.test(evidence)) {
    return { kind: 'unsupported', reason: 'native_subagents_unsupported', evidenceSummary: evidence };
  }
  if (/\bmulti_agent_v1\b/i.test(evidence) && /\b(?:unavailable|unknown tool|disabled|not enabled|not found|unsupported)\b/i.test(evidence)) {
    return { kind: 'unsupported', reason: 'multi_agent_v1_unavailable', evidenceSummary: evidence };
  }
  if (/\b(?:unknown tool|tool not found|not enabled|disabled|unavailable|unsupported)\b/i.test(evidence)) {
    return { kind: 'unsupported', reason: 'multi_agent_v1_unavailable', evidenceSummary: evidence };
  }
  return null;
}

export function parseNativeSubagentResultDisposition(
  toolName: string,
  value: unknown,
): NativeSubagentResultDisposition {
  const evidenceSummary = stringifySupportValue(value).replace(/\s+/g, ' ').trim();
  if (toolName && !isNativeSubagentResultToolName(toolName)) {
    return { kind: 'unknown', evidenceSummary };
  }
  const record = parseSupportRecord(value);
  if (record) {
    const status = supportString(record.status).toLowerCase();
    const explicitFailure = record.success === false
      || record.ok === false
      || record.is_error === true
      || record.isError === true
      || (record.error !== undefined && record.error !== null && record.error !== '')
      || ['error', 'failed', 'failure', 'unsupported', 'unavailable'].includes(status);
    const explicitSuccess = record.success === true
      || record.ok === true
      || record.is_error === false
      || record.isError === false
      || ['ok', 'success', 'succeeded', 'completed', 'finished'].includes(status);
    if (explicitFailure) {
      return nativeSubagentFailureDisposition(evidenceSummary)
        ?? { kind: 'unknown', evidenceSummary };
    }
    if (explicitSuccess) return { kind: 'success', evidenceSummary };
    return { kind: 'unknown', evidenceSummary };
  }

  if (toolName && !isNativeSubagentSpawnToolName(toolName)) return { kind: 'unknown', evidenceSummary };

  return nativeSubagentFailureDisposition(evidenceSummary)
    ?? { kind: 'unknown', evidenceSummary };
}

function isNativeSubagentUnsupportedReason(value: unknown): value is NativeSubagentUnsupportedReason {
  return typeof value === 'string'
    && (NATIVE_SUBAGENT_SUPPORT_BLOCKER_REASONS as readonly string[]).includes(value);
}

function isNativeSubagentSupportEvidenceSource(value: unknown): value is NativeSubagentSupportEvidenceSource {
  return typeof value === 'string'
    && ['hook_payload_capability', 'hook_payload_available_tools', 'post_tool_failure', 'persisted_support_blocker', 'persisted_role_routing_marker', 'capacity_blocker', 'default_unknown'].includes(value);
}

function blockerMatchesScope(blocker: Record<string, unknown>, input: NativeSubagentCapabilityInput): boolean {
  const expiresAt = supportString(blocker.expires_at ?? blocker.expiresAt);
  if (expiresAt) {
    const expiresAtMs = Date.parse(expiresAt);
    if (!Number.isFinite(expiresAtMs) || expiresAtMs <= (input.nowMs ?? Date.now())) return false;
  }
  const blockerCwd = supportString(blocker.cwd);
  if (blockerCwd && (!input.cwd || canonicalizeOriginCwd(blockerCwd) !== canonicalizeOriginCwd(input.cwd))) return false;
  const blockerSessionId = supportString(blocker.session_id ?? blocker.sessionId);
  if (blockerSessionId && (!input.sessionId || blockerSessionId !== input.sessionId)) return false;
  return true;
}

function unsupportedEvidenceMatchesScope(record: Record<string, unknown>, input: Pick<NativeSubagentCapabilityInput, 'cwd' | 'sessionId' | 'nowMs'>): boolean {
  if (!blockerMatchesScope(record, input)) return false;
  const source = record.source;
  return isNativeSubagentSupportEvidenceSource(source)
    && source !== 'capacity_blocker'
    && source !== 'default_unknown';
}

function supportEvidenceFromBlocker(
  blocker: Record<string, unknown> | null | undefined,
  source: NativeSubagentSupportEvidenceSource,
  input: NativeSubagentCapabilityInput,
): NativeSubagentSupportEvidence | null {
  if (!blocker || !blockerMatchesScope(blocker, input)) return null;
  const reason = blocker.reason;
  if (!isNativeSubagentUnsupportedReason(reason)) return null;
  if (reason === 'agent_thread_limit_reached') {
    if (source !== 'capacity_blocker') return null;
    const expiresAt = supportString(blocker.expires_at ?? blocker.expiresAt);
    const expiresAtMs = expiresAt ? Date.parse(expiresAt) : NaN;
    if (!Number.isFinite(expiresAtMs) || expiresAtMs <= (input.nowMs ?? Date.now())) return null;
    return {
      status: 'unknown',
      reason,
      source,
      ...(supportString(blocker.error_summary ?? blocker.evidenceSummary ?? blocker.evidence) ? { evidenceSummary: supportString(blocker.error_summary ?? blocker.evidenceSummary ?? blocker.evidence) } : {}),
      ...(supportString(blocker.observed_at ?? blocker.observedAt) ? { observedAt: supportString(blocker.observed_at ?? blocker.observedAt) } : {}),
      ...(expiresAt ? { expiresAt } : {}),
    };
  }
  const status = supportString(blocker.status) || 'unsupported';
  if (status && status !== 'unsupported') return null;
  return {
    status: 'unsupported',
    reason,
    source,
    ...(supportString(blocker.error_summary ?? blocker.evidenceSummary ?? blocker.evidence) ? { evidenceSummary: supportString(blocker.error_summary ?? blocker.evidenceSummary ?? blocker.evidence) } : {}),
    ...(supportString(blocker.observed_at ?? blocker.observedAt) ? { observedAt: supportString(blocker.observed_at ?? blocker.observedAt) } : {}),
    ...(supportString(blocker.expires_at ?? blocker.expiresAt) ? { expiresAt: supportString(blocker.expires_at ?? blocker.expiresAt) } : {}),
  };
}

function roleRoutingUnavailableEvidenceFromMarker(
  marker: unknown,
  input: NativeSubagentCapabilityInput,
): NativeSubagentSupportEvidence | null {
  const record = supportRecord(marker);
  if (!record || record.schema_version !== 1 || !blockerMatchesScope(record, input)) return null;

  const markerCwd = supportString(record.cwd);
  const markerSessionId = supportString(record.session_id ?? record.sessionId);
  if (!markerCwd && !markerSessionId) return null;

  const observedAt = supportString(record.observed_at ?? record.observedAt);
  if (!observedAt || !Number.isFinite(Date.parse(observedAt))) return null;
  const expiresAt = supportString(record.expires_at ?? record.expiresAt);
  const expiresAtMs = Date.parse(expiresAt);
  if (!expiresAt || !Number.isFinite(expiresAtMs) || expiresAtMs <= (input.nowMs ?? Date.now())) return null;

  return {
    status: 'role_routing_unavailable',
    source: 'persisted_role_routing_marker',
    ...(supportString(record.evidence ?? record.evidenceSummary) ? { evidenceSummary: supportString(record.evidence ?? record.evidenceSummary) } : {}),
    observedAt,
    expiresAt,
  };
}

function capabilityStatusFromRecord(record: Record<string, unknown> | null): NativeSubagentSupportStatus | null {
  if (!record) return null;
  const nativeSubagents = supportBoolean(record.native_subagents ?? record.nativeSubagents);
  const multiAgent = supportBoolean(record.multi_agent_v1 ?? record.multiAgentV1);
  const roleRouting = supportBoolean(record.role_routing ?? record.roleRouting);
  if (nativeSubagents === false || multiAgent === false) return 'unsupported';
  if (roleRouting === false) return 'role_routing_unavailable';
  if (nativeSubagents === true || multiAgent === true) return 'supported';
  return null;
}

function reasonFromCapabilityRecord(record: Record<string, unknown> | null): NativeSubagentUnsupportedReason {
  const nativeSubagents = supportBoolean(record?.native_subagents ?? record?.nativeSubagents);
  return nativeSubagents === false ? 'native_subagents_unsupported' : 'multi_agent_v1_unavailable';
}

// Codex CLI can deliver the known dotted collaboration tool names in a
// flattened form (the namespace dot is dropped), e.g. `collaboration.spawn_agent`
// arrives as `collaborationspawn_agent`. Canonicalize ONLY the finite known
// flattened names back to their dotted form so transport classification,
// spawn/result recognition, and capability detection all key on one canonical
// name. Unknown flattened names pass through unchanged and stay fail-closed.
// Callers keep the original received name for diagnostics and persisted evidence.
const FLATTENED_NATIVE_COLLABORATION_TOOL_NAMES: ReadonlyMap<string, string> = new Map([
  ['collaborationspawn_agent', 'collaboration.spawn_agent'],
  ['collaborationclose_agent', 'collaboration.close_agent'],
  ['collaborationlist_agents', 'collaboration.list_agents'],
  ['collaborationfollowup_task', 'collaboration.followup_task'],
  ['collaborationwait_agent', 'collaboration.wait_agent'],
  ['collaborationsend_message', 'collaboration.send_message'],
  ['multi_agent_v1resume_agent', 'multi_agent_v1.resume_agent'],
  ['multi_agent_v1send_input', 'multi_agent_v1.send_input'],
  ['collaborationinterrupt_agent', 'collaboration.interrupt_agent'],
]);

export function canonicalizeNativeCollaborationToolName(name: string): string {
  return FLATTENED_NATIVE_COLLABORATION_TOOL_NAMES.get(name) ?? name;
}

const NATIVE_SUBAGENT_SPAWN_TOOL_PATTERN = /(?:^|\.)spawn_agent$/;

// Recognizes native delegation spawn tools across terminology drift: bare
// `spawn_agent`, and namespaced forms such as `multi_agent_v1.spawn_agent` and
// the current Codex App `collaboration.spawn_agent`, plus the legacy `task`
// alias. The suffix anchor keeps `respawn_agent`/`spawn_agentx` from matching.
export function isNativeSubagentSpawnToolName(name: string): boolean {
  const canonical = canonicalizeNativeCollaborationToolName(name);
  return NATIVE_SUBAGENT_SPAWN_TOOL_PATTERN.test(canonical) || canonical === 'task';
}

const NATIVE_SUBAGENT_RESULT_TOOL_PATTERN = /(?:^|\.)(?:spawn_agent|list_agents|followup_task|wait_agent)$/;

export function isNativeSubagentResultToolName(name: string): boolean {
  const canonical = canonicalizeNativeCollaborationToolName(name);
  return NATIVE_SUBAGENT_RESULT_TOOL_PATTERN.test(canonical) || canonical === 'task';
}

function availableToolsEvidence(payload: Record<string, unknown> | null): NativeSubagentSupportEvidence | null {
  const tools = supportArray(payload?.available_tools ?? payload?.availableTools ?? payload?.tools);
  if (!tools) return null;
  const names = tools.map((tool) => typeof tool === 'string'
    ? tool
    : supportString(supportRecord(tool)?.name ?? supportRecord(tool)?.tool_name ?? supportRecord(tool)?.toolName)).filter(Boolean);
  const hasNativeSubagentTool = names.some(isNativeSubagentSpawnToolName);
  if (hasNativeSubagentTool) {
    return { status: 'supported', source: 'hook_payload_available_tools', evidenceSummary: names.join(', ') };
  }
  // A present-but-incomplete tool inventory is NOT explicit negative evidence:
  // collaboration/deferred tools can be absent from this hook payload while a
  // spawn surface remains callable. Report `unknown` (with observed-name
  // provenance) rather than persisting an `unsupported` false negative.
  return { status: 'unknown', source: 'hook_payload_available_tools', evidenceSummary: names.join(', ') };
}

export function resolveNativeSubagentSupportStatus(input: NativeSubagentCapabilityInput): NativeSubagentSupportEvidence {
  const supportBlockerEvidence = supportEvidenceFromBlocker(input.persistedSupportBlocker, 'persisted_support_blocker', input);
  if (supportBlockerEvidence) return supportBlockerEvidence;

  const payload = supportRecord(input.payload);
  const explicitCapability = supportRecord(payload?.omx_runtime_capabilities)
    ?? supportRecord(payload?.capabilities);
  const explicitStatus = capabilityStatusFromRecord(explicitCapability);
  if (explicitStatus === 'unsupported') {
    return {
      status: 'unsupported',
      reason: reasonFromCapabilityRecord(explicitCapability),
      source: 'hook_payload_capability',
      evidenceSummary: 'payload capability reports native subagents or multi_agent_v1 unavailable',
    };
  }
  if (explicitStatus === 'supported') {
    return {
      status: 'supported',
      source: 'hook_payload_capability',
      evidenceSummary: 'payload capability reports native subagent support',
    };
  }
  if (explicitStatus === 'role_routing_unavailable') {
    return {
      status: 'role_routing_unavailable',
      source: 'hook_payload_capability',
      evidenceSummary: 'payload capability reports role routing unavailable',
    };
  }

  const roleRoutingMarkerEvidence = roleRoutingUnavailableEvidenceFromMarker(input.persistedRoleRoutingMarker, input);
  if (roleRoutingMarkerEvidence) return roleRoutingMarkerEvidence;

  const toolEvidence = availableToolsEvidence(payload);
  if (toolEvidence?.status === 'supported') return toolEvidence;

  // A capacity blocker means delegation exists but is temporarily exhausted, so
  // it outranks an incomplete tool inventory. Only fall back to the inventory's
  // `unknown` (with provenance) when no stronger evidence applies.
  const capacityBlockerEvidence = supportEvidenceFromBlocker(input.persistedCapacityBlocker, 'capacity_blocker', input);
  if (capacityBlockerEvidence) return capacityBlockerEvidence;

  if (toolEvidence) return toolEvidence;

  return { status: 'unknown', source: 'default_unknown' };
}

export function isUnsupportedNativeSubagentEvidenceForScope(
  value: unknown,
  input: Pick<NativeSubagentCapabilityInput, 'cwd' | 'sessionId' | 'nowMs'> = {},
): boolean {
  const record = supportRecord(value);
  if (!record) return false;
  if (record.status !== 'unsupported') return false;
  if (!unsupportedEvidenceMatchesScope(record, input)) return false;
  if (record.reason === 'agent_thread_limit_reached') return false;
  return isNativeSubagentUnsupportedReason(record.reason);
}

export function isUnsupportedNativeSubagentEvidence(value: unknown): boolean {
  return isUnsupportedNativeSubagentEvidenceForScope(value);
}

export function isRoleRoutingUnavailableEvidence(value: unknown): boolean {
  const record = supportRecord(value);
  return record?.status === 'role_routing_unavailable';
}

export function buildUnsupportedNativeSubagentGuidance(evidence: NativeSubagentSupportEvidence): string {
  const reason = evidence.reason ? ` Reason: ${evidence.reason}.` : '';
  const summary = evidence.evidenceSummary ? ` Evidence: ${evidence.evidenceSummary}.` : '';
  return `${LEADER_CONDUCTOR_UNSUPPORTED_NATIVE_DEGRADE_BLOCK}${reason}${summary}`;
}

export function buildUnsupportedNativeCapabilityGuidance(evidence: NativeSubagentSupportEvidence): string {
  const reason = evidence.reason ? ` Reason: ${evidence.reason}.` : '';
  const summary = evidence.evidenceSummary ? ` Evidence: ${evidence.evidenceSummary}.` : '';
  return `Native subagent support is unavailable in this environment. ${CONDUCTOR_DISABLED_ORDINARY_EXECUTION_GUIDANCE} Record the capability blocker and continue on a supported native surface. Do not call multi_agent_v1.close_agent after native subagent capacity/support failures; stale native handles can hang the turn.${reason}${summary}`;
}

export function buildAutopilotUnsupportedNativeGuidance(evidence: NativeSubagentSupportEvidence): string {
  const reason = evidence.reason ? ` Reason: ${evidence.reason}.` : '';
  const summary = evidence.evidenceSummary ? ` Evidence: ${evidence.evidenceSummary}.` : '';
  return 'Native subagent support is unavailable in this environment. If this story is already assigned to an active Team, confirm the exact Team identity and assignment using the Team protocol and continue with its assigned worker(s); do not dispatch a redundant native executor. Task text or labels alone do not establish Team authority. Otherwise report the native-delegation blocker and use a supported recovery path. Do not treat this as permission for Main-root source/package/git edits or clean Ralplan consensus. Native independent final review remains unavailable; do not claim it passed. Do not call multi_agent_v1.close_agent after native subagent capacity/support failures; stale native handles can hang the turn.' + reason + summary;
}

export function buildAutopilotUnsupportedNativeCapabilityGuidance(evidence: NativeSubagentSupportEvidence): string {
  const reason = evidence.reason ? ` Reason: ${evidence.reason}.` : '';
  const summary = evidence.evidenceSummary ? ` Evidence: ${evidence.evidenceSummary}.` : '';
  return `Native subagent support is unavailable in this environment. ${CONDUCTOR_DISABLED_ORDINARY_EXECUTION_GUIDANCE} If this story is already assigned to an active Team, confirm the exact Team identity and assignment using the Team protocol and continue with its assigned worker(s); do not dispatch a redundant native executor. Task text or labels alone do not establish Team authority. Otherwise report the native-delegation blocker and use a supported recovery path. Native independent final review remains unavailable; do not claim it passed. Do not call multi_agent_v1.close_agent after native subagent capacity/support failures; stale native handles can hang the turn.${reason}${summary}`;
}

export function buildRoleRoutingUnavailableGuidance(evidence: NativeSubagentSupportEvidence): string {
  const reason = evidence.reason ? ` Reason: ${evidence.reason}.` : '';
  const summary = evidence.evidenceSummary ? ` Evidence: ${evidence.evidenceSummary}.` : '';
  return `${LEADER_CONDUCTOR_ROLE_ROUTING_DEGRADE_BLOCK}${reason}${summary}`;
}

export function buildRoleRoutingUnavailableCapabilityGuidance(evidence: NativeSubagentSupportEvidence): string {
  const reason = evidence.reason ? ` Reason: ${evidence.reason}.` : '';
  const summary = evidence.evidenceSummary ? ` Evidence: ${evidence.evidenceSummary}.` : '';
  return `Native role routing is unavailable in this environment. ${CONDUCTOR_DISABLED_ORDINARY_EXECUTION_GUIDANCE} Do not fabricate agent_type or use adapted role intents, task-name carriers, markers, or prompt labels as authority. When adapted Ralplan authority is requested, run \`omx ralplan preflight --json\` and stop on \`unsupported_documented_leader_proof\`. Do not claim independent review passed without review evidence.${reason}${summary}`;
}

export type ConductorPhase =
  | 'deep-interview'
  | 'ralplan'
  | 'autopilot-supervision'
  | 'ultragoal'
  | 'team'
  | 'ralph';

export type ConductorLaneKind =
  | 'main-conductor'
  | 'typed-subagent'
  | 'team-worker'
  | 'performer-carveout';

export type ConductorActionKind =
  | 'read-only'
  | 'orchestration-metadata-write'
  | 'substantive-deliverable-write'
  | 'implementation-mutation'
  | 'unknown-write';

export type ConductorArtifactKind =
  | 'orchestration-metadata'
  | 'transport'
  | 'ledger'
  | 'substantive-plan-spec-interview-review-qa'
  | 'implementation-source-package-git'
  | 'unknown';

export interface ConductorAuthorizationInput {
  phase: ConductorPhase;
  laneKind: ConductorLaneKind;
  actionKind: ConductorActionKind;
  artifactKind: ConductorArtifactKind;
}

export interface ConductorAuthorizationDecision {
  allowed: boolean;
  reason: string;
}

export const CONDUCTOR_ORCHESTRATION_METADATA_PREFIXES = [
  '.omx/state',
  '.omx/ultragoal',
  '.omx/ralph',
  '.omx/team',
  '.omx/mailbox',
  '.omx/handoff',
  '.omx/handoffs',
  '.omx/goals',
  '.omx/notepad',
  '.omx/wiki',
  '.beads',
] as const;

const CONDUCTOR_SUBSTANTIVE_DELIVERABLE_PREFIXES = [
  '.omx/context',
  '.omx/interviews',
  '.omx/plans',
  '.omx/specs',
  '.omx/reviews',
  '.omx/qa',
] as const;

export function classifyConductorArtifactKind(relativePath: string): ConductorArtifactKind {
  const normalized = relativePath.trim().replace(/^\.\//, '').replace(/\\/g, '/');
  if (!normalized) return 'unknown';
  if (/^\.omx\/state(?:\/.*)?\/subagent-tracking\.json$/.test(normalized)) {
    return 'ledger';
  }
  if (normalized.startsWith('.omx/state/')) return 'transport';
  if (CONDUCTOR_ORCHESTRATION_METADATA_PREFIXES.some((prefix) => normalized === prefix || normalized.startsWith(`${prefix}/`))) {
    return 'orchestration-metadata';
  }
  if (CONDUCTOR_SUBSTANTIVE_DELIVERABLE_PREFIXES.some((prefix) => normalized === prefix || normalized.startsWith(`${prefix}/`))) {
    return 'substantive-plan-spec-interview-review-qa';
  }
  if (normalized.startsWith('.omx/')) return 'unknown';
  return 'implementation-source-package-git';
}

export function actionKindForConductorArtifact(artifactKind: ConductorArtifactKind): ConductorActionKind {
  switch (artifactKind) {
    case 'orchestration-metadata':
    case 'transport':
    case 'ledger':
      return 'orchestration-metadata-write';
    case 'substantive-plan-spec-interview-review-qa':
      return 'substantive-deliverable-write';
    case 'implementation-source-package-git':
      return 'implementation-mutation';
    default:
      return 'unknown-write';
  }
}

export function authorizeConductorAction(input: ConductorAuthorizationInput): ConductorAuthorizationDecision {
  if (input.actionKind === 'read-only') {
    return { allowed: true, reason: 'read-only actions are outside the write guard' };
  }
  if (input.laneKind === 'typed-subagent' || input.laneKind === 'team-worker' || input.laneKind === 'performer-carveout') {
    return { allowed: true, reason: 'delegated performer lanes are outside Main-root Conductor write restrictions' };
  }
  if (input.laneKind !== 'main-conductor') {
    return { allowed: false, reason: 'unknown lane kind fails closed' };
  }
  if (
    input.actionKind === 'orchestration-metadata-write'
    && (input.artifactKind === 'orchestration-metadata' || input.artifactKind === 'transport' || input.artifactKind === 'ledger')
  ) {
    return { allowed: true, reason: 'Main-root Conductor may write orchestration metadata, transport, and ledger artifacts' };
  }
  if (input.actionKind === 'substantive-deliverable-write') {
    return { allowed: false, reason: 'Main-root Conductor must delegate substantive plan/spec/interview/review/QA deliverables' };
  }
  if (input.actionKind === 'implementation-mutation') {
    return { allowed: false, reason: 'Main-root Conductor must delegate source/package/git implementation mutations' };
  }
  return { allowed: false, reason: 'Main-root Conductor write target is unclassified and fails closed' };
}
