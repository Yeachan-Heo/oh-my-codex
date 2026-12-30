import { randomUUID } from 'node:crypto';
import { closeSync, existsSync, fchmodSync, ftruncateSync, linkSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { hostname } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { AGENT_DEFINITIONS } from '../agents/definitions.js';
import { getSavedSubagentDisplayLimit } from '../config/subagents.js';
import { getBaseStateDir } from '../state/paths.js';
import {
  isUnsupportedNativeSubagentEvidenceForScope,
  LEADER_CONDUCTOR_COMPLETE_GUIDANCE,
  LEADER_CONDUCTOR_SILVER_RULE,
} from '../leader/contract.js';
import { readConductorConfig } from '../config/conductor.js';
import { resolveCodexHomeForLaunch } from '../cli/codex-home.js';


import { codexAgentsDir, projectCodexAgentsDir } from '../utils/paths.js';

export const SUBAGENT_TRACKING_SCHEMA_VERSION = 1;
export const DEFAULT_SUBAGENT_ACTIVE_WINDOW_MS = 120_000;

export const NATIVE_SUBAGENT_PROVENANCE = 'native_subagent';
// Legacy descriptive provenance written by pre-authority releases. Tolerated as
// descriptive-only evidence: it never grants reopen authority and never blocks a
// newly attested valid direct child, but it is preserved so authority-consistency
// checks can distinguish recognized legacy data from unknown descriptive views.
export const DESCRIPTIVE_ADAPTED_PROVENANCE = 'adapted';

export type SubagentAvailabilityStatus = 'available' | 'closed' | 'unavailable';

export interface SubagentFinalOutputReference {
  thread_id: string;
  turn_id: string;
  item_id: string;
  rollout_path: string;
  bytes: number;
  sha256: string;
}

export interface TrackedSubagentThread {
  thread_id: string;
  kind: 'leader' | 'subagent';
  first_seen_at: string;
  last_seen_at: string;
  /** Descriptive HUD lifecycle marker; it never grants reopen authority. */
  native_started_at?: string;
  completed_at?: string;
  last_turn_id?: string;
  last_completed_turn_id?: string;
  turn_count: number;
  mode?: string;
  role?: string;
  provenance_kind?: string;
  lane_id?: string;
  scope?: string;
  agent_nickname?: string;
  agent_path?: string;
  completion_source?: string;
  status?: SubagentAvailabilityStatus;
  last_handoff_summary?: string;
  /** Per-completed-turn references to the exact final output kept in Codex's rollout log. */
  final_output_refs?: Record<string, SubagentFinalOutputReference>;
  resume_requested_at?: string;
  resume_completed_at?: string;
  resume_failed_at?: string;
  resume_failure_reason?: string;
  // Reopen authority is explicit direct-child attestation, never inferred from lifecycle metadata.
  direct_child_root_id?: string;
  direct_child_parent_id?: string;
  reopen_authority_revoked?: boolean;
  reopen_authority_conflict_reason?: string;
  reopen_authority_conflict_at?: string;
}

export const RALPLAN_LANE_REASON_CODES = ['requirements_changed', 'continuation_unavailable'] as const;
export type RalplanLaneReasonCode = (typeof RALPLAN_LANE_REASON_CODES)[number];
export const RALPLAN_DISPATCH_DECISION_MAX = 100;
export type RalplanDispatchRole = 'architect' | 'critic';
export type RalplanDispatchAction = 'spawn' | 'continue';
export type RalplanDispatchContinuationCapability = 'available' | 'unavailable' | 'unknown';
export type RalplanDispatchChildCompletion = 'completed' | 'active' | 'unknown';
export type RalplanDispatchChildVerdict = 'approve' | 'iterate' | 'reject' | 'unknown';

export interface RalplanDispatchDecision {
  decision_id: string;
  timestamp: string;
  action: RalplanDispatchAction;
  dispatch_path: 'native-skill';
  role: RalplanDispatchRole;
  prior_child_id: string;
  resulting_child_id: string;
  review_cycle: number | 'unknown';
  continuation_capability: RalplanDispatchContinuationCapability;
  continuation_attempted: boolean;
  reason_code: RalplanLaneReasonCode | 'unknown';
  prior_child_completion: RalplanDispatchChildCompletion;
  prior_child_verdict: RalplanDispatchChildVerdict;
  child_completion: RalplanDispatchChildCompletion;
  child_verdict: RalplanDispatchChildVerdict;
  correlated_at?: string;
  continuation_failed?: boolean;
  reconciled_reason_code?: RalplanLaneReasonCode;
  reconciled_at?: string;
}

export interface RalplanDispatchTrackingState {
  review_cycle: number | 'unknown';
  decisions: RalplanDispatchDecision[];
}

export interface TrackedSubagentSession {
  session_id: string;
  // Native lifecycle observations are descriptive only and must not grant authority.
  leader_thread_id?: string;
  updated_at: string;
  threads: Record<string, TrackedSubagentThread>;
  /** Descriptive Ralplan native-skill dispatch telemetry; never authority evidence. */
  ralplan_dispatch?: RalplanDispatchTrackingState;
}

export interface SubagentTrackingState {
  schemaVersion: 1;
  sessions: Record<string, TrackedSubagentSession>;
}


export interface RecordSubagentTurnInput {
  sessionId: string;
  threadId: string;
  turnId?: string;
  timestamp?: string;
  mode?: string;
  role?: string;
  provenanceKind?: string;
  laneId?: string;
  scope?: string;
  agentNickname?: string;
  agentPath?: string;
  kind?: 'leader' | 'subagent';
  leaderThreadId?: string;
  /** Transient exact transcript proof; never persisted as tracker schema. */
  ownershipProven?: boolean;
  nativeStarted?: boolean;
  completed?: boolean;
  completionSource?: string;
  status?: SubagentAvailabilityStatus;
  lastHandoffSummary?: string;
  finalOutputRef?: SubagentFinalOutputReference;
  resumeRequestedAt?: string;
  resumeCompletedAt?: string;
  resumeFailedAt?: string;
  resumeFailureReason?: string;
  preserveCompletionEvidence?: boolean;
  /** Refresh an existing native subagent without creating a thread or counting a new turn. */
  activityOnly?: boolean;
}

export interface NativeSubagentAuthorityObservation {
  sessionIds: string[];
  childThreadId: string;
  parentThreadId: string;
  rootNativeSessionId?: string;
  authorityEvidence?: 'valid' | 'untrusted' | 'absent';
  implicatedChildThreadIds?: string[];
  /** Transient exact child-to-root chain, leaf first; never persisted. */
  provenSubagentThreadIds?: string[];
  mode?: string;
  agentNickname?: string;
  agentPath?: string;
  timestamp?: string;
  nativeStart?: { turnId?: string };
}



export interface SubagentSessionSummary {
  sessionId: string;
  leaderThreadId?: string;
  allThreadIds: string[];
  allSubagentThreadIds: string[];
  activeSubagentThreadIds: string[];
  savedSubagents: SubagentResumeEntry[];
  updatedAt?: string;
}

export interface SubagentResumeEntry {
  agentId: string;
  threadId: string;
  role?: string;
  laneId?: string;
  scope?: string;
  agentNickname?: string;
  status: SubagentAvailabilityStatus;
}

export interface SubagentLedgerEntry extends SubagentResumeEntry {
  lastSeenAt?: string;
  completedAt?: string;
  lastHandoffSummary?: string;
  resumeRequestedAt?: string;
  resumeCompletedAt?: string;
  resumeFailedAt?: string;
  resumeFailureReason?: string;
}

export interface SubagentResumeLedger extends SubagentSessionSummary {
  savedSubagents: SubagentLedgerEntry[];
  resumeTargets: SubagentLedgerEntry[];
  unavailableSubagents: SubagentLedgerEntry[];
}

const KNOWN_TYPED_AGENT_ROLES = new Set(Object.keys(AGENT_DEFINITIONS).map((role) => role.toLowerCase()));

export function subagentTrackingPath(cwd: string): string {
  return subagentTrackingPathFromBase(getBaseStateDir(cwd));
}

function subagentTrackingPathFromBase(stateDir: string): string {
  return join(stateDir, 'subagent-tracking.json');
}

/**
 * Authority-relevant projection of a tracker state. The generic descriptive
 * writer is allowed to publish descriptive churn, but it must never roll back
 * an authority decision that another process committed after the caller read
 * its snapshot. Comparing this projection is the durable equivalent of a CAS
 * on the authority surface without forcing every descriptive caller to hold
 * the tracker lock across its own read/modify/write.
 */
function authorityRevisionOf(state: SubagentTrackingState): string {
  const sessions = Object.keys(state.sessions).sort().map((sessionId) => {
    const session = state.sessions[sessionId]!;
    const threads = Object.keys(session.threads).sort().map((threadId) => {
      const thread = session.threads[threadId]!;
      return [
        threadId,
        thread.kind,
        thread.provenance_kind ?? '',
        thread.direct_child_root_id ?? '',
        thread.direct_child_parent_id ?? '',
        thread.reopen_authority_revoked === true ? '1' : '',
        thread.reopen_authority_conflict_reason ?? '',
        thread.reopen_authority_conflict_at ?? '',
        // Availability gates whether an eligible child is actually emitted as
        // a reopen target, so it is part of the authority surface.
        thread.status ?? '',
      ].join('\u0001');
    });
    return [sessionId, session.leader_thread_id ?? '', ...threads].join('\u0002');
  });
  return sessions.join('\u0003');
}


export function resolveInstalledRoleName(role: string, codexHomeOverride?: string, projectRootOverride?: string): string | null {
  const normalizedRole = role.trim().toLowerCase();
  if (!normalizedRole) return null;
  if (KNOWN_TYPED_AGENT_ROLES.has(normalizedRole)) return normalizedRole;

  for (const agentsDir of [codexAgentsDir(codexHomeOverride), projectCodexAgentsDir(projectRootOverride)]) {
    try {
      for (const entry of readdirSync(agentsDir, { withFileTypes: true })) {
        if (!entry.isFile() || !entry.name.endsWith('.toml')) continue;
        const installedRole = entry.name.slice(0, -'.toml'.length).trim().toLowerCase();
        if (installedRole === normalizedRole) return installedRole;
      }
    } catch {
      // Missing or unreadable agent directories do not invalidate built-in roles.
    }
  }

  return null;
}

export function createSubagentTrackingState(): SubagentTrackingState {
  return {
    schemaVersion: SUBAGENT_TRACKING_SCHEMA_VERSION,
    sessions: {},
  };
}


function normalizeSubagentStatus(value: unknown): SubagentAvailabilityStatus | undefined {
  const normalized = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (normalized === 'available' || normalized === 'closed' || normalized === 'unavailable') {
    return normalized;
  }
  return undefined;
}

function isSubagentThreadActive(thread: TrackedSubagentThread, nowMs: number, activeWindowMs: number): boolean {
  if (thread.completed_at || thread.status === 'closed' || thread.status === 'unavailable') return false;
  const seenAt = Date.parse(thread.last_seen_at);
  return Number.isFinite(seenAt) && nowMs - seenAt <= activeWindowMs;
}

function readOptionalTrimmedString(value: unknown): string | undefined {
  const normalized = typeof value === 'string' ? value.trim() : '';
  return normalized ? normalized : undefined;
}

function normalizeSubagentFinalOutputReference(
  input: unknown,
  fallbackTurnId?: string,
): SubagentFinalOutputReference | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const candidate = input as Record<string, unknown>;
  const threadId = readOptionalTrimmedString(candidate.thread_id);
  const turnId = readOptionalTrimmedString(candidate.turn_id) ?? fallbackTurnId;
  const itemId = readOptionalTrimmedString(candidate.item_id);
  const rolloutPath = readOptionalTrimmedString(candidate.rollout_path);
  const bytes = candidate.bytes;
  const sha256 = readOptionalTrimmedString(candidate.sha256);
  if (!threadId || !turnId || !itemId || !rolloutPath) return null;
  if (typeof bytes !== 'number' || !Number.isSafeInteger(bytes) || bytes < 0) return null;
  if (!sha256 || !/^[0-9a-fA-F]{64}$/.test(sha256)) return null;
  return {
    thread_id: threadId,
    turn_id: turnId,
    item_id: itemId,
    rollout_path: rolloutPath,
    bytes,
    sha256: sha256.toLowerCase(),
  };
}

function normalizeSubagentFinalOutputReferences(
  input: unknown,
): Record<string, SubagentFinalOutputReference> | undefined {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return undefined;
  const refs: Record<string, SubagentFinalOutputReference> = {};
  for (const [key, raw] of Object.entries(input as Record<string, unknown>)) {
    const keyTurnId = readOptionalTrimmedString(key);
    if (!keyTurnId) continue;
    const ref = normalizeSubagentFinalOutputReference(raw, keyTurnId);
    if (!ref || ref.turn_id !== keyTurnId) continue;
    refs[ref.turn_id] = ref;
  }
  return Object.keys(refs).length > 0 ? refs : undefined;
}

function mergeSubagentFinalOutputReferences(
  existing: Record<string, SubagentFinalOutputReference> | undefined,
  incoming: SubagentFinalOutputReference | undefined,
): Record<string, SubagentFinalOutputReference> | undefined {
  const refs: Record<string, SubagentFinalOutputReference> = { ...(existing ?? {}) };
  const normalized = normalizeSubagentFinalOutputReference(incoming);
  if (normalized) refs[normalized.turn_id] = normalized;
  return Object.keys(refs).length > 0 ? refs : undefined;
}

function rankSubagentStatus(status: SubagentAvailabilityStatus): number {
  if (status === 'available') return 0;
  if (status === 'closed') return 1;
  return 2;
}

function compareOptionalTimestampDesc(left?: string, right?: string): number {
  const leftMs = left ? Date.parse(left) : Number.NaN;
  const rightMs = right ? Date.parse(right) : Number.NaN;
  const leftValid = Number.isFinite(leftMs);
  const rightValid = Number.isFinite(rightMs);
  if (leftValid && rightValid && leftMs !== rightMs) return rightMs - leftMs;
  if (leftValid !== rightValid) return leftValid ? -1 : 1;
  return 0;
}

function compareResumeEntries(left: SubagentLedgerEntry, right: SubagentLedgerEntry): number {
  const leftStatusRank = rankSubagentStatus(left.status);
  const rightStatusRank = rankSubagentStatus(right.status);
  if (leftStatusRank !== rightStatusRank) return leftStatusRank - rightStatusRank;

  const leftActivityRank = left.lastSeenAt ? 0 : 1;
  const rightActivityRank = right.lastSeenAt ? 0 : 1;
  if (leftActivityRank !== rightActivityRank) return leftActivityRank - rightActivityRank;

  const lastSeenComparison = compareOptionalTimestampDesc(left.lastSeenAt, right.lastSeenAt);
  if (lastSeenComparison !== 0) return lastSeenComparison;

  const leftCompletedComparison = compareOptionalTimestampDesc(left.completedAt, right.completedAt);
  if (leftCompletedComparison !== 0) return leftCompletedComparison;

  return left.agentId.localeCompare(right.agentId);
}

function normalizeLedgerEntry(thread: TrackedSubagentThread, status: SubagentAvailabilityStatus): SubagentLedgerEntry {
  const role = thread.role ?? thread.mode;
  const laneId = thread.lane_id ?? thread.agent_nickname ?? role;
  return {
    agentId: thread.thread_id,
    threadId: thread.thread_id,
    ...(role ? { role } : {}),
    ...(laneId ? { laneId } : {}),
    ...(thread.scope ? { scope: thread.scope } : {}),
    ...(thread.agent_nickname ? { agentNickname: thread.agent_nickname } : {}),
    status,
    ...(thread.last_seen_at ? { lastSeenAt: thread.last_seen_at } : {}),
    ...(thread.completed_at ? { completedAt: thread.completed_at } : {}),
    ...(thread.last_handoff_summary ? { lastHandoffSummary: thread.last_handoff_summary } : {}),
    ...(thread.resume_requested_at ? { resumeRequestedAt: thread.resume_requested_at } : {}),
    ...(thread.resume_completed_at ? { resumeCompletedAt: thread.resume_completed_at } : {}),
    ...(thread.resume_failed_at ? { resumeFailedAt: thread.resume_failed_at } : {}),
    ...(thread.resume_failure_reason ? { resumeFailureReason: thread.resume_failure_reason } : {}),
  };
}

export function isTrustedSubagentThread(session: TrackedSubagentSession | null | undefined, threadId: string): boolean {
  const normalizedThreadId = threadId.trim();
  if (!session || !normalizedThreadId) return false;
  const leaderThreadId = session.leader_thread_id?.trim();
  if (leaderThreadId && leaderThreadId === normalizedThreadId) return false;
  return session.threads[normalizedThreadId]?.kind === 'subagent';
}

export function isRalplanLaneReasonCode(value: unknown): value is RalplanLaneReasonCode {
  return typeof value === 'string'
    && (RALPLAN_LANE_REASON_CODES as readonly string[]).includes(value.trim());
}

export interface RalplanLaneReasonRecord {
  role: RalplanDispatchRole;
  reasonCode: RalplanLaneReasonCode;
}

/** Return the reviewer roles and reason codes explained by a recorded new_lane_reason value. */
export function readRalplanLaneReasonRecords(value: unknown): RalplanLaneReasonRecord[] {
  if (isRalplanLaneReasonCode(value)) {
    const reasonCode = value.trim() as RalplanLaneReasonCode;
    return [{ role: 'architect', reasonCode }, { role: 'critic', reasonCode }];
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return [];
  const candidate = value as Record<string, unknown>;
  const reasonCodeRaw = candidate.reason_code ?? candidate.reasonCode ?? candidate.new_lane_reason;
  if (!isRalplanLaneReasonCode(reasonCodeRaw)) return [];
  const reasonCode = reasonCodeRaw.trim() as RalplanLaneReasonCode;
  const targetRoleRaw = typeof candidate.role === 'string' ? candidate.role.trim().toLowerCase() : '';
  if (!targetRoleRaw) {
    return [{ role: 'architect', reasonCode }, { role: 'critic', reasonCode }];
  }
  return targetRoleRaw === 'architect' || targetRoleRaw === 'critic'
    ? [{ role: targetRoleRaw, reasonCode }]
    : [];
}

/** Return the reviewer roles explained by a recorded Ralplan new_lane_reason value. */
export function readRalplanLaneReasonRoles(value: unknown): RalplanDispatchRole[] {
  return readRalplanLaneReasonRecords(value).map((record) => record.role);
}

function normalizeRalplanDispatchReviewCycle(value: unknown): number | 'unknown' {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : 'unknown';
}

function normalizeRalplanDispatchId(value: unknown): string {
  return readOptionalTrimmedString(value) ?? 'unknown';
}

function normalizeRalplanDispatchDecision(input: unknown): RalplanDispatchDecision | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const candidate = input as Record<string, unknown>;
  const decisionId = readOptionalTrimmedString(candidate.decision_id);
  const timestamp = readOptionalTrimmedString(candidate.timestamp);
  const action = readOptionalTrimmedString(candidate.action);
  const role = readOptionalTrimmedString(candidate.role)?.toLowerCase();
  if (!decisionId || !timestamp || (action !== 'spawn' && action !== 'continue')) return null;
  if (role !== 'architect' && role !== 'critic') return null;
  const reasonCode = normalizeRalplanLaneReasonCode(candidate.reason_code);
  const continuationCapability = normalizeRalplanContinuationCapability(candidate.continuation_capability);
  const priorChildCompletion = normalizeRalplanChildCompletion(candidate.prior_child_completion);
  const priorChildVerdict = normalizeRalplanChildVerdict(candidate.prior_child_verdict);
  const childCompletion = normalizeRalplanChildCompletion(candidate.child_completion);
  const childVerdict = normalizeRalplanChildVerdict(candidate.child_verdict);
  const correlatedAt = readOptionalTrimmedString(candidate.correlated_at);
  const reconciledReasonCode = isRalplanLaneReasonCode(candidate.reconciled_reason_code)
    ? candidate.reconciled_reason_code.trim() as RalplanLaneReasonCode
    : undefined;
  const reconciledAt = readOptionalTrimmedString(candidate.reconciled_at);
  return {
    decision_id: decisionId,
    timestamp,
    action,
    dispatch_path: 'native-skill',
    role,
    prior_child_id: normalizeRalplanDispatchId(candidate.prior_child_id),
    resulting_child_id: normalizeRalplanDispatchId(candidate.resulting_child_id),
    review_cycle: normalizeRalplanDispatchReviewCycle(candidate.review_cycle),
    continuation_capability: continuationCapability,
    continuation_attempted: candidate.continuation_attempted === true,
    reason_code: reasonCode,
    prior_child_completion: priorChildCompletion,
    prior_child_verdict: priorChildVerdict,
    child_completion: childCompletion,
    child_verdict: childVerdict,
    ...(correlatedAt ? { correlated_at: correlatedAt } : {}),
    ...(candidate.continuation_failed === true ? { continuation_failed: true } : {}),
    ...(reconciledReasonCode ? { reconciled_reason_code: reconciledReasonCode } : {}),
    ...(reconciledAt ? { reconciled_at: reconciledAt } : {}),
  };
}

function normalizeRalplanLaneReasonCode(value: unknown): RalplanLaneReasonCode | 'unknown' {
  return isRalplanLaneReasonCode(value) ? value.trim() as RalplanLaneReasonCode : 'unknown';
}

function normalizeRalplanContinuationCapability(value: unknown): RalplanDispatchContinuationCapability {
  return value === 'available' || value === 'unavailable' || value === 'unknown' ? value : 'unknown';
}

function normalizeRalplanChildCompletion(value: unknown): RalplanDispatchChildCompletion {
  return value === 'completed' || value === 'active' || value === 'unknown' ? value : 'unknown';
}

function normalizeRalplanChildVerdict(value: unknown): RalplanDispatchChildVerdict {
  return value === 'approve' || value === 'iterate' || value === 'reject' || value === 'unknown'
    ? value
    : 'unknown';
}

function normalizeRalplanDispatchTrackingState(input: unknown): RalplanDispatchTrackingState | undefined {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return undefined;
  const candidate = input as Record<string, unknown>;
  const decisions = Array.isArray(candidate.decisions)
    ? candidate.decisions.map(normalizeRalplanDispatchDecision).filter((decision): decision is RalplanDispatchDecision => decision !== null)
      .slice(-RALPLAN_DISPATCH_DECISION_MAX)
    : [];
  const reviewCycle = normalizeRalplanDispatchReviewCycle(candidate.review_cycle);
  if (decisions.length === 0 && reviewCycle === 'unknown') return undefined;
  return { review_cycle: reviewCycle, decisions };
}



export function normalizeSubagentTrackingState(input: unknown): SubagentTrackingState {
  const base = createSubagentTrackingState();
  if (!input || typeof input !== 'object') return base;

  const parsed = input as Partial<SubagentTrackingState>;
  const sessions: Record<string, TrackedSubagentSession> = {};
  for (const [sessionId, rawSession] of Object.entries(parsed.sessions ?? {})) {
    if (!rawSession || typeof rawSession !== 'object') continue;
    const threads: Record<string, TrackedSubagentThread> = {};
    for (const [threadId, rawThread] of Object.entries((rawSession as TrackedSubagentSession).threads ?? {})) {
      if (!rawThread || typeof rawThread !== 'object') continue;
      const candidate = rawThread as Partial<TrackedSubagentThread>;
      const normalizedThreadId =
        typeof candidate.thread_id === 'string' && candidate.thread_id.trim().length > 0 ? candidate.thread_id.trim() : threadId.trim();
      if (!normalizedThreadId) continue;
      const kind = candidate.kind === 'leader' ? 'leader' : 'subagent';
      const firstSeenAt =
        typeof candidate.first_seen_at === 'string' && candidate.first_seen_at.trim().length > 0
          ? candidate.first_seen_at
          : typeof candidate.last_seen_at === 'string' && candidate.last_seen_at.trim().length > 0
            ? candidate.last_seen_at
            : new Date(0).toISOString();
      const lastSeenAt =
        typeof candidate.last_seen_at === 'string' && candidate.last_seen_at.trim().length > 0 ? candidate.last_seen_at : firstSeenAt;
      const finalOutputRefs = normalizeSubagentFinalOutputReferences(candidate.final_output_refs);
      threads[normalizedThreadId] = {
        thread_id: normalizedThreadId,
        kind,
        first_seen_at: firstSeenAt,
        last_seen_at: lastSeenAt,
        ...(typeof candidate.native_started_at === 'string' && Number.isFinite(Date.parse(candidate.native_started_at))
          ? { native_started_at: candidate.native_started_at }
          : {}),
        ...(typeof candidate.last_turn_id === 'string' && candidate.last_turn_id.trim().length > 0 ? { last_turn_id: candidate.last_turn_id } : {}),
        ...(typeof candidate.completed_at === 'string' && candidate.completed_at.trim().length > 0 ? { completed_at: candidate.completed_at } : {}),
        ...(typeof candidate.last_completed_turn_id === 'string' && candidate.last_completed_turn_id.trim().length > 0
          ? { last_completed_turn_id: candidate.last_completed_turn_id }
          : {}),
        turn_count:
          typeof candidate.turn_count === 'number' && Number.isFinite(candidate.turn_count) && candidate.turn_count > 0 ? candidate.turn_count : 1,
        ...(typeof candidate.mode === 'string' && candidate.mode.trim().length > 0 ? { mode: candidate.mode } : {}),
        ...(typeof candidate.role === 'string' && candidate.role.trim().length > 0 ? { role: candidate.role.trim() } : {}),
        ...(candidate.provenance_kind === NATIVE_SUBAGENT_PROVENANCE
          ? { provenance_kind: NATIVE_SUBAGENT_PROVENANCE }
          : candidate.provenance_kind === DESCRIPTIVE_ADAPTED_PROVENANCE
            ? { provenance_kind: DESCRIPTIVE_ADAPTED_PROVENANCE }
            : {}),
        ...(typeof candidate.lane_id === 'string' && candidate.lane_id.trim().length > 0 ? { lane_id: candidate.lane_id.trim() } : {}),
        ...(typeof candidate.scope === 'string' && candidate.scope.trim().length > 0 ? { scope: candidate.scope.trim() } : {}),
        ...(typeof candidate.agent_nickname === 'string' && candidate.agent_nickname.trim().length > 0
          ? { agent_nickname: candidate.agent_nickname.trim() }
          : {}),
        ...(typeof candidate.agent_path === 'string' && candidate.agent_path.trim().length > 0
          ? { agent_path: candidate.agent_path.trim() }
          : {}),
        ...(typeof candidate.completion_source === 'string' && candidate.completion_source.trim().length > 0
          ? { completion_source: candidate.completion_source }
          : {}),
        ...(normalizeSubagentStatus(candidate.status) ? { status: normalizeSubagentStatus(candidate.status) } : {}),
        ...(typeof candidate.last_handoff_summary === 'string' && candidate.last_handoff_summary.trim().length > 0
          ? { last_handoff_summary: candidate.last_handoff_summary.trim() }
          : {}),
        ...(finalOutputRefs ? { final_output_refs: finalOutputRefs } : {}),
        ...(typeof candidate.resume_requested_at === 'string' && candidate.resume_requested_at.trim().length > 0
          ? { resume_requested_at: candidate.resume_requested_at.trim() }
          : {}),
        ...(typeof candidate.resume_completed_at === 'string' && candidate.resume_completed_at.trim().length > 0
          ? { resume_completed_at: candidate.resume_completed_at.trim() }
          : {}),
        ...(typeof candidate.resume_failed_at === 'string' && candidate.resume_failed_at.trim().length > 0
          ? { resume_failed_at: candidate.resume_failed_at.trim() }
          : {}),
        ...(typeof candidate.resume_failure_reason === 'string' && candidate.resume_failure_reason.trim().length > 0
          ? { resume_failure_reason: candidate.resume_failure_reason.trim() }
          : {}),
        ...(typeof candidate.direct_child_root_id === 'string' && candidate.direct_child_root_id.trim().length > 0
          ? { direct_child_root_id: candidate.direct_child_root_id.trim() }
          : {}),
        ...(typeof candidate.direct_child_parent_id === 'string' && candidate.direct_child_parent_id.trim().length > 0
          ? { direct_child_parent_id: candidate.direct_child_parent_id.trim() }
          : {}),
        ...(candidate.reopen_authority_revoked === true ? { reopen_authority_revoked: true } : {}),
        ...(typeof candidate.reopen_authority_conflict_reason === 'string' && candidate.reopen_authority_conflict_reason.trim()
          ? { reopen_authority_conflict_reason: candidate.reopen_authority_conflict_reason.trim() }
          : {}),
        ...(typeof candidate.reopen_authority_conflict_at === 'string' && candidate.reopen_authority_conflict_at.trim()
          ? { reopen_authority_conflict_at: candidate.reopen_authority_conflict_at.trim() }
          : {}),
      };
    }

    const sessionCandidate = rawSession as TrackedSubagentSession;
    const leaderThreadId = typeof sessionCandidate.leader_thread_id === 'string' ? sessionCandidate.leader_thread_id.trim() || undefined : undefined;
    const updatedAt =
      typeof sessionCandidate.updated_at === 'string' && sessionCandidate.updated_at.trim().length > 0
        ? sessionCandidate.updated_at
        : new Date(0).toISOString();
    const ralplanDispatch = normalizeRalplanDispatchTrackingState(sessionCandidate.ralplan_dispatch);

    sessions[sessionId] = {
      session_id: sessionId,
      ...(leaderThreadId ? { leader_thread_id: leaderThreadId } : {}),
      updated_at: updatedAt,
      threads,
      ...(ralplanDispatch ? { ralplan_dispatch: ralplanDispatch } : {}),
    };
  }

  return {
    schemaVersion: SUBAGENT_TRACKING_SCHEMA_VERSION,
    sessions,
  };
}

function parseStrictSubagentTrackingState(raw: string): SubagentTrackingState | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') return null;
  const candidate = parsed as { schemaVersion?: unknown; sessions?: unknown };
  if (candidate.schemaVersion !== SUBAGENT_TRACKING_SCHEMA_VERSION || !candidate.sessions || typeof candidate.sessions !== 'object' || Array.isArray(candidate.sessions)) return null;
  const normalizedSessionIds = new Set<string>();
  for (const [sessionId, sessionValue] of Object.entries(candidate.sessions as Record<string, unknown>)) {
    if (!sessionId || sessionId.trim() !== sessionId || normalizedSessionIds.has(sessionId.trim())) return null;
    normalizedSessionIds.add(sessionId.trim());
    if (!sessionValue || typeof sessionValue !== 'object' || Array.isArray(sessionValue)) return null;
    const session = sessionValue as Record<string, unknown>;
    if (session.session_id !== sessionId || typeof session.updated_at !== 'string' || !session.updated_at.trim()) return null;
    if (!session.threads || typeof session.threads !== 'object' || Array.isArray(session.threads)) return null;
    if (session.leader_thread_id !== undefined && (typeof session.leader_thread_id !== 'string' || !session.leader_thread_id.trim() || session.leader_thread_id.trim() !== session.leader_thread_id)) return null;
    const normalizedThreadIds = new Set<string>();
    for (const [threadId, threadValue] of Object.entries(session.threads as Record<string, unknown>)) {
      if (!threadId || threadId.trim() !== threadId || normalizedThreadIds.has(threadId.trim())) return null;
      normalizedThreadIds.add(threadId.trim());
      if (!threadValue || typeof threadValue !== 'object' || Array.isArray(threadValue)) return null;
      const thread = threadValue as Record<string, unknown>;
      if (thread.thread_id !== threadId || (thread.kind !== 'leader' && thread.kind !== 'subagent')) return null;
      if (typeof thread.first_seen_at !== 'string' || !thread.first_seen_at.trim()) return null;
      if (typeof thread.last_seen_at !== 'string' || !thread.last_seen_at.trim()) return null;
      if (typeof thread.turn_count !== 'number' || !Number.isFinite(thread.turn_count) || thread.turn_count < 1) return null;
      const hasAuthorityEvidence = thread.provenance_kind === NATIVE_SUBAGENT_PROVENANCE
        || thread.direct_child_root_id !== undefined
        || thread.direct_child_parent_id !== undefined
        || thread.reopen_authority_revoked !== undefined
        || thread.reopen_authority_conflict_reason !== undefined
        || thread.reopen_authority_conflict_at !== undefined;
      if (hasAuthorityEvidence && thread.status !== undefined && normalizeSubagentStatus(thread.status) === undefined) return null;
      if (hasAuthorityEvidence && thread.provenance_kind !== undefined && thread.provenance_kind !== NATIVE_SUBAGENT_PROVENANCE) return null;
      for (const field of ['direct_child_root_id', 'direct_child_parent_id', 'reopen_authority_conflict_reason', 'reopen_authority_conflict_at'] as const) {
        if (thread[field] !== undefined && (typeof thread[field] !== 'string' || !(thread[field] as string).trim() || (thread[field] as string).trim() !== thread[field])) return null;
      }
      if (thread.reopen_authority_revoked !== undefined && typeof thread.reopen_authority_revoked !== 'boolean') return null;
      if ((thread.direct_child_root_id === undefined) !== (thread.direct_child_parent_id === undefined)) return null;
      if ((thread.reopen_authority_conflict_reason !== undefined || thread.reopen_authority_conflict_at !== undefined) && thread.reopen_authority_revoked !== true) return null;
    }
  }
  return normalizeSubagentTrackingState(parsed);
}

function readSubagentTrackingStateStrictSync(cwd: string): { ok: true; state: SubagentTrackingState } | { ok: false } {
  const path = subagentTrackingPath(cwd);
  if (!existsSync(path)) return { ok: true, state: createSubagentTrackingState() };
  try {
    const state = parseStrictSubagentTrackingState(readFileSync(path, 'utf-8'));
    return state ? { ok: true, state } : { ok: false };
  } catch {
    return { ok: false };
  }
}

function atomicTrackingTempPath(path: string): string {
  return `${path}.${process.pid}.${randomUUID()}.tmp`;
}

export const DEFAULT_CROSS_PROCESS_LOCK_MAX_ATTEMPTS = 80;
export const DEFAULT_CROSS_PROCESS_LOCK_RETRY_MS = 2;
export const CROSS_PROCESS_LOCK_LEASE_MS = 60_000;

const crossProcessLockWaitArray = new Int32Array(new SharedArrayBuffer(4));

type CrossProcessLockClaim = {
  token: string;
  pid: number;
  host: string;
  acquiredAtMs: number;
  pidStartId?: string;
};

type CrossProcessLockState =
  | { kind: 'missing' }
  | { kind: 'claim'; claim: CrossProcessLockClaim }
  | { kind: 'malformed' };

export type CrossProcessFileLockContext = {
  assertOwnership(): void;
  publish(contents: string): void;
};

export class CrossProcessLockLostError extends Error {
  constructor(lockPath: string) {
    super(`Lost cross-process lock ownership at ${lockPath}`);
    this.name = 'CrossProcessLockLostError';
  }
}

export function crossProcessLockPath(resourcePath: string): string {
  return `${resourcePath}.lock`;
}

function sleepForCrossProcessLockSync(durationMs: number): void {
  Atomics.wait(crossProcessLockWaitArray, 0, 0, durationMs);
}

export function readProcessStartIdentity(pid: number): string | undefined {
  if (process.platform !== 'linux') return undefined;
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf-8');
    const closingParenthesis = stat.lastIndexOf(')');
    const fields = stat.slice(closingParenthesis + 1).trim().split(/\s+/);
    const starttime = fields[19];
    const bootId = readFileSync('/proc/sys/kernel/random/boot_id', 'utf-8').trim();
    if (closingParenthesis < 0 || !starttime || !/^\d+$/.test(starttime) || !bootId) return undefined;
    return `${bootId}:${starttime}`;
  } catch {
    return undefined;
  }
}

function createCrossProcessLockClaim(token: string): CrossProcessLockClaim {
  const pidStartId = readProcessStartIdentity(process.pid);
  return {
    token,
    pid: process.pid,
    host: hostname(),
    acquiredAtMs: Date.now(),
    ...(pidStartId ? { pidStartId } : {}),
  };
}

function serializeCrossProcessLockClaim(claim: CrossProcessLockClaim): string {
  return `${JSON.stringify({
    token: claim.token,
    pid: claim.pid,
    host: claim.host,
    acquired_at: new Date(claim.acquiredAtMs).toISOString(),
    ...(claim.pidStartId ? { pid_start_id: claim.pidStartId } : {}),
  })}\n`;
}

function readCrossProcessLockState(lockPath: string): CrossProcessLockState {
  try {
    const parsed = JSON.parse(readFileSync(lockPath, 'utf-8')) as {
      token?: unknown;
      pid?: unknown;
      host?: unknown;
      acquired_at?: unknown;
      pid_start_id?: unknown;
    };
    const token = typeof parsed.token === 'string' && parsed.token === parsed.token.trim() && parsed.token ? parsed.token : undefined;
    const pid = typeof parsed.pid === 'number' && Number.isSafeInteger(parsed.pid) && parsed.pid > 0 ? parsed.pid : undefined;
    const host = typeof parsed.host === 'string' && parsed.host.trim() ? parsed.host : undefined;
    const acquiredAtMs = typeof parsed.acquired_at === 'string' ? Date.parse(parsed.acquired_at) : Number.NaN;
    const pidStartId = parsed.pid_start_id === undefined
      ? undefined
      : typeof parsed.pid_start_id === 'string' && parsed.pid_start_id.trim()
        ? parsed.pid_start_id
        : null;
    if (!token || !pid || !host || !Number.isFinite(acquiredAtMs) || pidStartId === null) return { kind: 'malformed' };
    return {
      kind: 'claim',
      claim: { token, pid, host, acquiredAtMs, ...(pidStartId ? { pidStartId } : {}) },
    };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { kind: 'missing' };
    return { kind: 'malformed' };
  }
}

function isCrossProcessLockOwnerDead(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ESRCH';
  }
}

function isCrossProcessLockOlderThanLease(acquiredAtMs: number, nowMs: number): boolean {
  return acquiredAtMs < nowMs - CROSS_PROCESS_LOCK_LEASE_MS;
}

function isCrossProcessLockReclaimable(claim: CrossProcessLockClaim): boolean {
  if (claim.host !== hostname()) return isCrossProcessLockOlderThanLease(claim.acquiredAtMs, Date.now());
  if (isCrossProcessLockOwnerDead(claim.pid)) return true;

  const currentPidStartId = readProcessStartIdentity(claim.pid);
  if (claim.pidStartId && currentPidStartId) return currentPidStartId !== claim.pidStartId;
  return isCrossProcessLockOlderThanLease(claim.acquiredAtMs, Date.now());
}

function removeCrossProcessLockFile(path: string): void {
  try {
    unlinkSync(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

function tryAcquireCrossProcessFileLock(lockPath: string, token: string): boolean {
  const temporaryPath = `${lockPath}.${process.pid}.${randomUUID()}.tmp`;
  let acquired = false;
  try {
    writeFileSync(temporaryPath, serializeCrossProcessLockClaim(createCrossProcessLockClaim(token)));
    try {
      linkSync(temporaryPath, lockPath);
      acquired = true;
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false;
      throw error;
    }
  } finally {
    try {
      removeCrossProcessLockFile(temporaryPath);
    } catch (error) {
      if (!acquired) throw error;
    }
  }
}

function restoreQuarantinedCrossProcessLock(lockPath: string, quarantinedPath: string): void {
  try {
    linkSync(quarantinedPath, lockPath);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    // EEXIST: a replacement claim already holds the lock; the displaced copy is redundant.
    // ENOENT: the displaced artifact was already removed (e.g. by a concurrent bounded
    // sweep) — a fenced clean terminal outcome, never a cleanup failure to throw on.
    if (code === 'EEXIST') {
      removeCrossProcessLockFile(quarantinedPath);
      return;
    }
    if (code === 'ENOENT') return;
    throw error;
  }
  removeCrossProcessLockFile(quarantinedPath);
}

function recoverCrossProcessFileLock(lockPath: string, observed: CrossProcessLockState): boolean {
  if (observed.kind === 'missing') return true;
  if (observed.kind === 'claim' && !isCrossProcessLockReclaimable(observed.claim)) return false;

  const quarantinedPath = `${lockPath}.${Date.now()}.${randomUUID()}.quarantine`;
  try {
    renameSync(lockPath, quarantinedPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return true;
    throw error;
  }
  const barrier = crossProcessQuarantineBarrier;
  crossProcessQuarantineBarrier = null;
  barrier?.(lockPath, quarantinedPath);

  const captured = readCrossProcessLockState(quarantinedPath);
  const capturedExpectedClaim = observed.kind === 'claim'
    && captured.kind === 'claim'
    && captured.claim.token === observed.claim.token;
  const capturedRecoverable = captured.kind === 'malformed'
    || (capturedExpectedClaim && captured.kind === 'claim' && isCrossProcessLockReclaimable(captured.claim));
  if (!capturedRecoverable) {
    restoreQuarantinedCrossProcessLock(lockPath, quarantinedPath);
    return true;
  }

  removeCrossProcessLockFile(quarantinedPath);
  return true;
}

function assertCrossProcessFileLockOwnership(lockPath: string, token: string): void {
  const state = readCrossProcessLockState(lockPath);
  if (state.kind === 'claim' && state.claim.token === token) return;
  throw new CrossProcessLockLostError(lockPath);
}

function releaseCrossProcessFileLock(lockPath: string, token: string): void {
  const observed = readCrossProcessLockState(lockPath);
  if (observed.kind !== 'claim' || observed.claim.token !== token) return;

  const quarantinedPath = `${lockPath}.${Date.now()}.${randomUUID()}.release`;
  try {
    renameSync(lockPath, quarantinedPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw error;
  }
  const barrier = crossProcessQuarantineBarrier;
  crossProcessQuarantineBarrier = null;
  barrier?.(lockPath, quarantinedPath);

  const captured = readCrossProcessLockState(quarantinedPath);
  if (captured.kind === 'claim' && captured.claim.token === token) {
    removeCrossProcessLockFile(quarantinedPath);
    return;
  }

  restoreQuarantinedCrossProcessLock(lockPath, quarantinedPath);
}

function crossProcessLockStagePath(resourcePath: string, token: string): string {
  return `${resourcePath}.stage.${token}`;
}

function createCrossProcessLockStage(stagePath: string): void {
  const descriptor = openSync(stagePath, 'wx', 0o600);
  closeSync(descriptor);
}

function sweepForeignCrossProcessLockStages(resourcePath: string, token: string): void {
  const directory = dirname(resourcePath);
  const stagePrefix = `${basename(resourcePath)}.stage.`;
  for (const entry of readdirSync(directory)) {
    if (!entry.startsWith(stagePrefix) || entry.slice(stagePrefix.length) === token) continue;
    removeCrossProcessLockFile(join(directory, entry));
  }
}

export const CROSS_PROCESS_LOCK_ARTIFACT_SWEEP_CAP = 64;

function sweepAbandonedCrossProcessLockArtifacts(resourcePath: string): void {
  const directory = dirname(resourcePath);
  const lockName = basename(crossProcessLockPath(resourcePath));
  const escapedLockName = lockName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const artifactPattern = new RegExp(`^${escapedLockName}\\.([^.]+)\\.[^.]+\\.(?:quarantine|release)$`);
  const nowMs = Date.now();
  const aged: Array<{ displacedAtMs: number; entry: string }> = [];
  for (const entry of readdirSync(directory)) {
    const match = artifactPattern.exec(entry);
    if (!match) continue;
    const displacedAtMs = Number(match[1]);
    // Only lease-aged, parseable-timestamp artifacts are eligible; fresh/live/malformed-ts
    // artifacts are always preserved (never delete a live successor's in-flight evidence).
    if (!Number.isFinite(displacedAtMs) || nowMs - displacedAtMs <= CROSS_PROCESS_LOCK_LEASE_MS) continue;
    aged.push({ displacedAtMs, entry });
  }
  // Bounded, deterministic cleanup: process oldest-first (tie-break by name) and remove at
  // most CROSS_PROCESS_LOCK_ARTIFACT_SWEEP_CAP per acquisition, so a large backlog drains
  // predictably across acquisitions instead of doing unbounded work in a single lock take.
  aged.sort((a, b) => a.displacedAtMs - b.displacedAtMs || (a.entry < b.entry ? -1 : a.entry > b.entry ? 1 : 0));
  for (const { entry } of aged.slice(0, CROSS_PROCESS_LOCK_ARTIFACT_SWEEP_CAP)) {
    removeCrossProcessLockFile(join(directory, entry));
  }
}

let crossProcessPublishBarrier: (() => void) | null = null;
let crossProcessQuarantineBarrier: ((lockPath: string, quarantinedPath: string) => void) | null = null;

export function __setCrossProcessPublishBarrierForTest(barrier: (() => void) | null): void {
  crossProcessPublishBarrier = barrier;
}

export function __setCrossProcessQuarantineBarrierForTest(
  barrier: ((lockPath: string, quarantinedPath: string) => void) | null,
): void {
  crossProcessQuarantineBarrier = barrier;
}

export function withCrossProcessFileLockSync<T>(
  resourcePath: string,
  operation: (context: CrossProcessFileLockContext) => T,
  options: { maxAttempts?: number; retryMs?: number } = {},
): T {
  const lockPath = crossProcessLockPath(resourcePath);
  const maxAttempts =
    typeof options.maxAttempts === 'number' && Number.isFinite(options.maxAttempts)
      ? Math.max(1, Math.floor(options.maxAttempts))
      : DEFAULT_CROSS_PROCESS_LOCK_MAX_ATTEMPTS;
  const retryMs =
    typeof options.retryMs === 'number' && Number.isFinite(options.retryMs)
      ? Math.max(1, Math.floor(options.retryMs))
      : DEFAULT_CROSS_PROCESS_LOCK_RETRY_MS;

  mkdirSync(dirname(lockPath), { recursive: true });
  const token = randomUUID();
  const stagePath = crossProcessLockStagePath(resourcePath, token);
  let acquired = false;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    if (tryAcquireCrossProcessFileLock(lockPath, token)) {
      acquired = true;
      break;
    }

    const recovered = recoverCrossProcessFileLock(lockPath, readCrossProcessLockState(lockPath));
    if (recovered && tryAcquireCrossProcessFileLock(lockPath, token)) {
      acquired = true;
      break;
    }
    if (attempt === maxAttempts - 1) {
      throw new Error(`Timed out waiting for cross-process lock at ${lockPath}`);
    }
    sleepForCrossProcessLockSync(Math.min(25, retryMs * 2 ** Math.min(attempt, 4)));
  }

  if (!acquired) {
    throw new Error(`Timed out waiting for cross-process lock at ${lockPath}`);
  }

  try {
    sweepForeignCrossProcessLockStages(resourcePath, token);
    sweepAbandonedCrossProcessLockArtifacts(resourcePath);
    createCrossProcessLockStage(stagePath);
    let stageReady = true;
    return operation({
      assertOwnership: () => assertCrossProcessFileLockOwnership(lockPath, token),
      publish: (contents: string) => {
        // The next stage is created lazily so nothing can throw after the rename commits.
        if (!stageReady) {
          createCrossProcessLockStage(stagePath);
          stageReady = true;
        }
        let descriptor: number;
        try {
          descriptor = openSync(stagePath, 'r+');
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new CrossProcessLockLostError(lockPath);
          throw error;
        }
        try {
          // Atomic replacement must retain the destination's permissions without exposing a private staged copy.
          let mode = 0o600;
          try {
            mode = statSync(resourcePath).mode & 0o777;
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
          }
          fchmodSync(descriptor, mode);
          ftruncateSync(descriptor, 0);
          writeFileSync(descriptor, contents, 'utf8');
        } finally {
          closeSync(descriptor);
        }

        const barrier = crossProcessPublishBarrier;
        crossProcessPublishBarrier = null;
        barrier?.();
        assertCrossProcessFileLockOwnership(lockPath, token);
        try {
          renameSync(stagePath, resourcePath);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new CrossProcessLockLostError(lockPath);
          throw error;
        }
        stageReady = false;
      },
    });
  } finally {
    try {
      removeCrossProcessLockFile(stagePath);
    } finally {
      releaseCrossProcessFileLock(lockPath, token);
    }
  }
}


function threadIsTrackedAsSubagent(state: SubagentTrackingState, threadId: string): boolean {
  const id = threadId.trim();
  return Boolean(id) && Object.values(state.sessions).some((session) => isTrustedSubagentThread(session, id));
}

export function hasLeaderSubagentCollision(state: SubagentTrackingState, leaderThreadId: string): boolean {
  return threadIsTrackedAsSubagent(state, leaderThreadId);
}

// Strict reads preserve fail-closed behavior for security-sensitive tracker decisions.

export async function readSubagentTrackingStateStrict(cwd: string): Promise<{ ok: true; state: SubagentTrackingState } | { ok: false }> {
  const path = subagentTrackingPath(cwd);
  let raw: string;
  try {
    raw = await readFile(path, 'utf-8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') return { ok: true, state: createSubagentTrackingState() };
    return { ok: false };
  }
  const state = parseStrictSubagentTrackingState(raw);
  return state ? { ok: true, state } : { ok: false };
}


function writeSubagentTrackingStateSync(
  cwd: string,
  state: SubagentTrackingState,
  publish?: (contents: string) => void,
): string {
  const normalized = normalizeSubagentTrackingState(state);
  const path = subagentTrackingPath(cwd);
  mkdirSync(dirname(path), { recursive: true });
  const contents = `${JSON.stringify(normalized, null, 2)}\n`;
  if (publish) {
    publish(contents);
    return path;
  }
  const temporaryPath = atomicTrackingTempPath(path);
  writeFileSync(temporaryPath, contents);
  renameSync(temporaryPath, path);
  return path;
}

export async function readSubagentTrackingState(cwd: string): Promise<SubagentTrackingState> {
  return readSubagentTrackingStateFromBase(getBaseStateDir(cwd));
}

export async function readSubagentTrackingStateFromBase(stateDir: string): Promise<SubagentTrackingState> {
  const path = subagentTrackingPathFromBase(stateDir);
  if (!existsSync(path)) return createSubagentTrackingState();
  try {
    return normalizeSubagentTrackingState(JSON.parse(await readFile(path, 'utf-8')));
  } catch {
    return createSubagentTrackingState();
  }
}

export async function writeSubagentTrackingState(cwd: string, state: SubagentTrackingState): Promise<string> {
  const path = subagentTrackingPath(cwd);
  // Fail closed on every side of the write. The proposed state must survive
  // strict authority validation (tolerant inputs must not launder malformed
  // authority into a valid-looking attestation); existing on-disk bytes must
  // not be overwritten when they fail strict parsing; and the publication must
  // not roll back an authority decision committed after the caller read its
  // snapshot. The whole read/validate/compare/publish transaction is
  // serialized under the tracker lock.
  const proposedRaw = JSON.stringify(state);
  if (!parseStrictSubagentTrackingState(proposedRaw)) throw new Error('Malformed subagent tracker authority state');
  const normalized = normalizeSubagentTrackingState(state);
  const contents = `${JSON.stringify(normalized, null, 2)}\n`;
  const proposedAuthorityRevision = authorityRevisionOf(normalized);
  return withCrossProcessFileLockSync(path, (lock) => {
    if (existsSync(path)) {
      let raw: string;
      try {
        raw = readFileSync(path, 'utf-8');
      } catch {
        throw new Error('Malformed subagent tracker authority state');
      }
      const current = parseStrictSubagentTrackingState(raw);
      if (!current) throw new Error('Malformed subagent tracker authority state');
      // The generic writer is descriptive-only: it may publish descriptive
      // churn, but it must never CHANGE the authority surface in any
      // direction. Granting, revoking, or rolling back authority is reserved
      // for the lock-owning authority transactions. Requiring the proposed
      // authority projection to equal the current on-disk projection makes a
      // stale snapshot, a fresh-read escalation, and a concurrent interleaving
      // all fail closed with one rule.
      if (authorityRevisionOf(current) !== proposedAuthorityRevision) {
        throw new Error('Stale subagent tracker authority state');
      }
    } else if (proposedAuthorityRevision !== authorityRevisionOf(createSubagentTrackingState())) {
      // Creating the tracker from nothing must not mint reopen authority.
      // `leader_thread_id` is deliberately NOT included: it is ordinary
      // descriptive lifecycle data that legitimate first writers set, and it
      // never by itself makes a thread an eligible reopen target.
      const mintsAuthority = Object.values(normalized.sessions).some((session) =>
        Object.values(session.threads).some((thread) =>
          thread.provenance_kind === NATIVE_SUBAGENT_PROVENANCE
          || thread.direct_child_root_id !== undefined
          || thread.direct_child_parent_id !== undefined
          || thread.reopen_authority_revoked !== undefined
          || thread.reopen_authority_conflict_reason !== undefined
          || thread.reopen_authority_conflict_at !== undefined));
      if (mintsAuthority) throw new Error('Stale subagent tracker authority state');
    }
    mkdirSync(dirname(path), { recursive: true });
    lock.assertOwnership();
    lock.publish(contents);
    return path;
  });
}


function subagentActivityUpdateNeeded(thread: TrackedSubagentThread, timestamp: string): boolean {
  if (thread.kind !== 'subagent') return false;
  if (!(thread.provenance_kind === NATIVE_SUBAGENT_PROVENANCE
    || thread.native_started_at
    || thread.completion_source === 'native_stop_event')) return false;
  if (thread.completed_at || thread.status === 'closed' || thread.status === 'unavailable') return true;
  const previousSeen = Date.parse(thread.last_seen_at);
  const incomingSeen = Date.parse(timestamp);
  return !Number.isFinite(previousSeen) || !Number.isFinite(incomingSeen) || incomingSeen - previousSeen >= 30_000;
}

export function recordSubagentTurn(state: SubagentTrackingState, input: RecordSubagentTurnInput): SubagentTrackingState {
  const sessionId = input.sessionId.trim();
  const threadId = input.threadId.trim();
  if (!sessionId || !threadId) return normalizeSubagentTrackingState(state);

  const timestamp = input.timestamp ?? new Date().toISOString();
  const normalized = normalizeSubagentTrackingState(state);
  const existingSession = normalized.sessions[sessionId] ?? {
    session_id: sessionId,
    updated_at: timestamp,
    threads: {},
  };

  const requestedKind = input.kind === 'leader' || input.kind === 'subagent' ? input.kind : undefined;
  const requestedLeaderThreadId = input.leaderThreadId?.trim();
  const existingThread = existingSession.threads[threadId];
  // A child receives SubagentStart only on its first startup or fork. A replay
  // must not refresh the HUD lifetime or erase a later completion.
  if (input.nativeStarted && (existingThread?.native_started_at || existingThread?.completed_at)) return normalized;
  // Native Stop and SubagentStop can describe the same child turn.
  const completedTurnId = input.turnId?.trim();
  const incomingFinalOutputRef = normalizeSubagentFinalOutputReference(input.finalOutputRef);
  if (input.completed && completedTurnId && input.completionSource === 'native_stop_event'
    && existingThread?.completed_at && existingThread.completion_source === 'native_stop_event'
    && existingThread.last_completed_turn_id === completedTurnId) {
    if (!incomingFinalOutputRef || existingThread.final_output_refs?.[incomingFinalOutputRef.turn_id]) {
      return normalized;
    }
    const replayThreads = {
      ...existingSession.threads,
      [threadId]: {
        ...existingThread,
        final_output_refs: {
          ...(existingThread.final_output_refs ?? {}),
          [incomingFinalOutputRef.turn_id]: incomingFinalOutputRef,
        },
      },
    };
    normalized.sessions[sessionId] = {
      ...existingSession,
      threads: replayThreads,
    };
    return normalized;
  }
  const existingKind = existingThread?.kind === 'leader' || existingThread?.kind === 'subagent' ? existingThread.kind : undefined;
  const activityOnly = input.activityOnly === true;
  if (activityOnly) {
    if (!existingThread || existingKind !== 'subagent'
      || !(existingThread.provenance_kind === NATIVE_SUBAGENT_PROVENANCE
        || existingThread.native_started_at
        || existingThread.completion_source === 'native_stop_event')) {
      return normalized;
    }
    if (!subagentActivityUpdateNeeded(existingThread, timestamp)) return normalized;
  }
  const existingLeaderThreadId = existingSession.leader_thread_id?.trim();
  // `leader_thread_id` is the session's top-level leader boundary.  A native
  // subagent can itself be the immediate parent of a nested native role, but
  // that must not reclassify known subagent evidence as the session leader.
  const requestedLeaderThread = requestedLeaderThreadId ? existingSession.threads[requestedLeaderThreadId] : undefined;
  const requestedLeaderWouldReclassifySubagent = requestedLeaderThread?.kind === 'subagent';
  const requestedSessionLeaderThreadId = requestedLeaderWouldReclassifySubagent ? undefined : requestedLeaderThreadId;
  const preserveExistingSubagent = existingKind === 'subagent' && requestedKind !== 'subagent';
  const preserveKnownLeader = input.ownershipProven !== true
    && requestedKind === 'subagent'
    && (existingKind === 'leader' || existingLeaderThreadId === threadId);
  const leaderThreadId = preserveKnownLeader
    ? existingLeaderThreadId || threadId
    : input.ownershipProven
      ? requestedLeaderThreadId || (requestedKind === 'leader' ? threadId : undefined)
    : existingLeaderThreadId || requestedSessionLeaderThreadId || (requestedKind === 'subagent' || preserveExistingSubagent ? undefined : threadId);
  const kind = preserveKnownLeader
    ? 'leader'
    : requestedKind === 'leader' && existingKind === 'subagent'
      ? 'subagent'
      : (requestedKind ?? (threadId === leaderThreadId ? 'leader' : (existingKind ?? 'subagent')));
  const requestedStatus = normalizeSubagentStatus(input.status);
  const preservedStatus = normalizeSubagentStatus(existingThread?.status);
  const preserveCompletionEvidence = input.preserveCompletionEvidence === true;
  const clearsPriorCompletion = input.completed !== true && preserveCompletionEvidence !== true && Boolean(existingThread?.completed_at);
  const status = requestedStatus ?? (input.completed ? 'closed' : undefined) ?? (clearsPriorCompletion || activityOnly ? undefined : preservedStatus);
  const finalOutputRefs = kind === 'subagent'
    ? mergeSubagentFinalOutputReferences(existingThread?.final_output_refs, input.finalOutputRef)
    : undefined;
  const preservedCompletion =
    preserveCompletionEvidence && existingThread?.completed_at
      ? {
          completed_at: existingThread.completed_at,
          ...(existingThread.last_completed_turn_id ? { last_completed_turn_id: existingThread.last_completed_turn_id } : {}),
          ...(existingThread.completion_source ? { completion_source: existingThread.completion_source } : {}),
        }
      : {};
  const nextThread: TrackedSubagentThread = {
    thread_id: threadId,
    kind,
    first_seen_at: existingThread?.first_seen_at ?? timestamp,
    last_seen_at: timestamp,
    ...(input.nativeStarted
      ? { native_started_at: timestamp }
      : existingThread?.native_started_at
        ? { native_started_at: existingThread.native_started_at }
        : activityOnly && existingThread
          ? { native_started_at: existingThread.native_started_at ?? existingThread.first_seen_at }
          : {}),
    turn_count: activityOnly
      ? Math.max(1, existingThread?.turn_count ?? 1)
      : (existingThread?.turn_count ?? 0) + 1,
    ...(input.turnId?.trim()
      ? { last_turn_id: input.turnId.trim() }
      : existingThread?.last_turn_id
        ? { last_turn_id: existingThread.last_turn_id }
        : {}),
    ...(input.completed
      ? {
          completed_at: timestamp,
          ...(input.turnId?.trim() ? { last_completed_turn_id: input.turnId.trim() } : {}),
          ...(input.completionSource?.trim() ? { completion_source: input.completionSource.trim() } : {}),
        }
      : preservedCompletion),
    ...(input.mode?.trim() ? { mode: input.mode.trim() } : existingThread?.mode ? { mode: existingThread.mode } : {}),
    ...(input.role?.trim() ? { role: input.role.trim() } : existingThread?.role ? { role: existingThread.role } : {}),
    ...(input.provenanceKind === NATIVE_SUBAGENT_PROVENANCE
      ? { provenance_kind: NATIVE_SUBAGENT_PROVENANCE }
      : existingThread?.provenance_kind === NATIVE_SUBAGENT_PROVENANCE
        ? { provenance_kind: NATIVE_SUBAGENT_PROVENANCE }
        : existingThread?.provenance_kind === DESCRIPTIVE_ADAPTED_PROVENANCE
          ? { provenance_kind: DESCRIPTIVE_ADAPTED_PROVENANCE }
          : {}),
    ...(input.laneId?.trim() ? { lane_id: input.laneId.trim() } : existingThread?.lane_id ? { lane_id: existingThread.lane_id } : {}),
    ...(input.scope?.trim() ? { scope: input.scope.trim() } : existingThread?.scope ? { scope: existingThread.scope } : {}),
    ...(input.agentNickname?.trim()
      ? { agent_nickname: input.agentNickname.trim() }
      : existingThread?.agent_nickname
        ? { agent_nickname: existingThread.agent_nickname }
        : {}),
    ...(input.agentPath?.trim()
      ? { agent_path: input.agentPath.trim() }
      : existingThread?.agent_path
        ? { agent_path: existingThread.agent_path }
        : {}),
    ...(status ? { status } : {}),
    ...(input.lastHandoffSummary?.trim()
      ? { last_handoff_summary: input.lastHandoffSummary.trim() }
      : existingThread?.last_handoff_summary
        ? { last_handoff_summary: existingThread.last_handoff_summary }
        : {}),
    ...(finalOutputRefs ? { final_output_refs: finalOutputRefs } : {}),
    ...(input.resumeRequestedAt?.trim()
      ? { resume_requested_at: input.resumeRequestedAt.trim() }
      : existingThread?.resume_requested_at
        ? { resume_requested_at: existingThread.resume_requested_at }
        : {}),
    ...(input.resumeCompletedAt?.trim()
      ? { resume_completed_at: input.resumeCompletedAt.trim() }
      : existingThread?.resume_completed_at
        ? { resume_completed_at: existingThread.resume_completed_at }
        : {}),
    ...(input.resumeFailedAt?.trim()
      ? { resume_failed_at: input.resumeFailedAt.trim() }
      : existingThread?.resume_failed_at
        ? { resume_failed_at: existingThread.resume_failed_at }
        : {}),
    ...(input.resumeFailureReason?.trim()
      ? { resume_failure_reason: input.resumeFailureReason.trim() }
      : existingThread?.resume_failure_reason
        ? { resume_failure_reason: existingThread.resume_failure_reason }
        : {}),
    ...(existingThread?.direct_child_root_id ? { direct_child_root_id: existingThread.direct_child_root_id } : {}),
    ...(existingThread?.direct_child_parent_id ? { direct_child_parent_id: existingThread.direct_child_parent_id } : {}),
    ...(existingThread?.reopen_authority_revoked ? { reopen_authority_revoked: true } : {}),
    ...(existingThread?.reopen_authority_conflict_reason ? { reopen_authority_conflict_reason: existingThread.reopen_authority_conflict_reason } : {}),
    ...(existingThread?.reopen_authority_conflict_at ? { reopen_authority_conflict_at: existingThread.reopen_authority_conflict_at } : {}),
  };

  const threads = {
    ...existingSession.threads,
    [threadId]: nextThread,
  };
  if (leaderThreadId && threadId !== leaderThreadId && threads[leaderThreadId]) {
    threads[leaderThreadId] = {
      ...threads[leaderThreadId],
      kind: 'leader',
    };
  }

  normalized.sessions[sessionId] = {
    session_id: sessionId,
    ...(leaderThreadId ? { leader_thread_id: leaderThreadId } : {}),
    updated_at: timestamp,
    threads,
    ...(existingSession.ralplan_dispatch ? { ralplan_dispatch: existingSession.ralplan_dispatch } : {}),
  };
  return normalized;
}

export async function recordSubagentTurnForSession(cwd: string, input: RecordSubagentTurnInput): Promise<SubagentTrackingState> {
  return withCrossProcessFileLockSync(subagentTrackingPath(cwd), (context) => {
    const strict = readSubagentTrackingStateStrictSync(cwd);
    if (!strict.ok) throw new Error('Malformed subagent tracker authority state');
    const next = recordSubagentTurn(strict.state, input);
    context.assertOwnership();
    writeSubagentTrackingStateSync(cwd, next, context.publish);
    return next;
  });
}

function repairProvenSubagentOwnership(
  state: SubagentTrackingState,
  sessionId: string,
  roots: ReadonlySet<string>,
  provenChildren: ReadonlySet<string>,
  timestamp: string,
): void {
  const rootThreadId = [...roots][0];
  if (!rootThreadId) return;
  for (const [partitionId, session] of Object.entries(state.sessions)) {
    const correlated = partitionId === sessionId
      || session.session_id === sessionId
      || provenChildren.has(partitionId)
      || provenChildren.has(session.session_id)
      || [...roots].some((root) => root === partitionId || root === session.session_id || root === session.leader_thread_id)
      || Object.values(session.threads).some((thread) => [...roots].includes(thread.direct_child_root_id ?? ''));
    if (!correlated) continue;
    let repairedState = recordSubagentTurn(state, {
      sessionId: partitionId,
      threadId: rootThreadId,
      kind: 'leader',
      ownershipProven: true,
      timestamp,
    });
    for (const childThreadId of provenChildren) {
      if (repairedState.sessions[partitionId]?.threads[childThreadId]) continue;
      repairedState = recordSubagentTurn(repairedState, {
        sessionId: partitionId,
        threadId: childThreadId,
        kind: 'subagent',
        leaderThreadId: rootThreadId,
        ownershipProven: true,
        timestamp,
      });
    }
    const repairedSession = repairedState.sessions[partitionId] ?? session;
    const threads = { ...repairedSession.threads };
    for (const [id, thread] of Object.entries(threads)) {
      if (roots.has(id)) {
        if (thread.kind !== 'leader') threads[id] = { ...thread, kind: 'leader' };
      } else if (provenChildren.has(id) && thread.kind !== 'subagent') {
        threads[id] = { ...thread, kind: 'subagent' };
      }
    }
    state.sessions[partitionId] = {
      ...repairedSession,
      leader_thread_id: rootThreadId,
      updated_at: timestamp,
      threads,
    };
  }
}

/** Record an exact-proof notify event and reconcile every partition correlated with its selected root. */
export async function recordProvenSubagentTurnForSession(
  cwd: string,
  input: RecordSubagentTurnInput,
  rootThreadId: string,
  rootAliases: readonly string[] = [],
  provenSubagentThreadIds: readonly string[] = [input.threadId],
): Promise<SubagentTrackingState> {
  const sessionId = input.sessionId.trim();
  const threadId = input.threadId.trim();
  const rootId = rootThreadId.trim();
  if (!sessionId || !threadId || !rootId) return readSubagentTrackingState(cwd);
  const roots = new Set([rootId, ...rootAliases.map((id) => id.trim()).filter(Boolean)]);
  const provenChain = provenSubagentThreadIds.map((id) => id.trim()).filter(Boolean);
  const provenChildren = new Set([threadId, ...provenChain]);
  const repairsNestedDirectGrant = provenChain[0] === threadId
    && provenChain.length > 1
    && provenChain[1] !== rootId;
  const timestamp = input.timestamp ?? new Date().toISOString();
  return withCrossProcessFileLockSync(subagentTrackingPath(cwd), (context) => {
    const strict = readSubagentTrackingStateStrictSync(cwd);
    if (!strict.ok) throw new Error('Malformed subagent tracker authority state');
    const provenTurn: RecordSubagentTurnInput = {
      ...input,
      timestamp,
      kind: input.kind ?? 'subagent',
      ownershipProven: true,
      leaderThreadId: input.kind === 'leader' ? threadId : rootId,
    };
    let next = recordSubagentTurn(strict.state, provenTurn);
    for (const [partitionId, partition] of Object.entries(strict.state.sessions)) {
      if (partitionId === sessionId) continue;
      const correlated = roots.has(partitionId)
        || roots.has(partition.session_id)
        || roots.has(partition.leader_thread_id ?? '')
        || roots.has(partition.threads[threadId]?.direct_child_root_id ?? '')
        || provenChildren.has(partitionId)
        || provenChildren.has(partition.session_id)
        || provenChildren.has(partition.leader_thread_id ?? '');
      if (correlated) next = recordSubagentTurn(next, { ...provenTurn, sessionId: partitionId });
    }
    if (repairsNestedDirectGrant) {
      for (const [partitionId, partition] of Object.entries(next.sessions)) {
        if (partitionId !== sessionId
          && !roots.has(partitionId)
          && !roots.has(partition.session_id)
          && !roots.has(partition.leader_thread_id ?? '')
          && !roots.has(partition.threads[threadId]?.direct_child_root_id ?? '')) continue;
        const thread = partition.threads[threadId];
        if (thread?.direct_child_root_id !== rootId || thread.direct_child_parent_id !== rootId) continue;
        thread.reopen_authority_revoked = true;
        thread.reopen_authority_conflict_reason = 'root_or_parent_mismatch';
        thread.reopen_authority_conflict_at = timestamp;
      }
    }
    repairProvenSubagentOwnership(next, sessionId, roots, provenChildren, timestamp);
    context.assertOwnership();
    writeSubagentTrackingStateSync(cwd, next, context.publish);
    return next;
  });
}

/**
 * Records a turn in the canonical tracker session and every existing tracker
 * partition that already records this thread as a subagent. Completion events
 * must not bootstrap additional partitions on their own.
 */
export async function recordSubagentTurnForSessionPartitions(
  cwd: string,
  input: RecordSubagentTurnInput,
): Promise<SubagentTrackingState> {
  const primarySessionId = input.sessionId.trim();
  const threadId = input.threadId.trim();
  const timestamp = input.timestamp ?? new Date().toISOString();
  return withCrossProcessFileLockSync(subagentTrackingPath(cwd), (context) => {
    const strict = readSubagentTrackingStateStrictSync(cwd);
    if (!strict.ok) throw new Error('Malformed subagent tracker authority state');
    const sessionIds = new Set(input.activityOnly ? [] : primarySessionId ? [primarySessionId] : []);
    for (const [sessionId, session] of Object.entries(strict.state.sessions)) {
      if (session.threads[threadId]?.kind === 'subagent') sessionIds.add(sessionId);
    }
    let next = strict.state;
    let changed = false;
    for (const sessionId of sessionIds) {
      if (input.activityOnly) {
        const thread = strict.state.sessions[sessionId]?.threads[threadId];
        if (!thread || !subagentActivityUpdateNeeded(thread, timestamp)) continue;
      }
      next = recordSubagentTurn(next, { ...input, sessionId, timestamp });
      changed = true;
    }
    if (!changed) return strict.state;
    context.assertOwnership();
    writeSubagentTrackingStateSync(cwd, next, context.publish);
    return next;
  });
}

export interface RecordRalplanDispatchDecisionInput {
  sessionId: string;
  decision: RalplanDispatchDecision;
  reviewCycle: number | 'unknown';
}

/** Persist one descriptive Ralplan native-skill dispatch decision under the tracker lock. */
export async function recordRalplanDispatchDecision(
  cwd: string,
  input: RecordRalplanDispatchDecisionInput,
): Promise<RalplanDispatchDecision | null> {
  const sessionId = input.sessionId.trim();
  const decision = normalizeRalplanDispatchDecision(input.decision);
  if (!sessionId || !decision) return null;
  return withCrossProcessFileLockSync(subagentTrackingPath(cwd), (context) => {
    const strict = readSubagentTrackingStateStrictSync(cwd);
    if (!strict.ok) throw new Error('Malformed subagent tracker authority state');
    const next = normalizeSubagentTrackingState(strict.state);
    const existingSession = next.sessions[sessionId] ?? {
      session_id: sessionId,
      updated_at: decision.timestamp,
      threads: {},
    };
    const existingDispatch = existingSession.ralplan_dispatch ?? {
      review_cycle: 'unknown' as const,
      decisions: [],
    };
    next.sessions[sessionId] = {
      ...existingSession,
      updated_at: decision.timestamp,
      ralplan_dispatch: {
        review_cycle: normalizeRalplanDispatchReviewCycle(input.reviewCycle),
        decisions: [...existingDispatch.decisions, decision].slice(-RALPLAN_DISPATCH_DECISION_MAX),
      },
    };
    context.assertOwnership();
    writeSubagentTrackingStateSync(cwd, next, context.publish);
    return decision;
  });
}

export interface CorrelateRalplanDispatchSpawnInput {
  sessionId: string;
  childId: string;
  role?: string;
  timestamp?: string;
}

/** Attach a SubagentStart child id to the earliest matching pending Ralplan spawn decision. */
export async function correlateRalplanDispatchSpawn(
  cwd: string,
  input: CorrelateRalplanDispatchSpawnInput,
): Promise<RalplanDispatchDecision | null> {
  const sessionId = input.sessionId.trim();
  const childId = input.childId.trim();
  if (!sessionId || !childId) return null;
  const roleRaw = input.role?.trim().toLowerCase();
  const role = roleRaw === 'architect' || roleRaw === 'critic' ? roleRaw : undefined;
  const timestamp = input.timestamp ?? new Date().toISOString();
  return withCrossProcessFileLockSync(subagentTrackingPath(cwd), (context) => {
    const strict = readSubagentTrackingStateStrictSync(cwd);
    if (!strict.ok) throw new Error('Malformed subagent tracker authority state');
    const next = normalizeSubagentTrackingState(strict.state);
    const session = next.sessions[sessionId];
    const dispatch = session?.ralplan_dispatch;
    if (!session || !dispatch) return null;
    const pending = dispatch.decisions.filter((decision) => (
      decision.action === 'spawn'
      && decision.resulting_child_id === 'unknown'
      && (!role || decision.role === role)
    ));
    // Without role evidence, multiple pending spawns are ambiguous (for example
    // parallel Architect and Critic spawns); leave them unknown instead of
    // attributing the first child to the wrong lane.
    if (!role && pending.length !== 1) return null;
    const candidate = pending[0];
    if (!candidate) return null;
    const index = dispatch.decisions.indexOf(candidate);
    const updated: RalplanDispatchDecision = {
      ...candidate,
      resulting_child_id: childId,
      correlated_at: timestamp,
    };
    const decisions = [...dispatch.decisions];
    decisions[index] = updated;
    next.sessions[sessionId] = {
      ...session,
      updated_at: timestamp,
      ralplan_dispatch: { ...dispatch, decisions },
    };
    context.assertOwnership();
    writeSubagentTrackingStateSync(cwd, next, context.publish);
    return updated;
  });
}

export interface CompleteRalplanDispatchChildInput {
  sessionId: string;
  childId: string;
  verdict?: RalplanDispatchChildVerdict;
  timestamp?: string;
}

/** Mark the latest correlated Ralplan dispatch decision complete when SubagentStop observes the child ending. */
export async function completeRalplanDispatchChild(
  cwd: string,
  input: CompleteRalplanDispatchChildInput,
): Promise<RalplanDispatchDecision[]> {
  const sessionId = input.sessionId.trim();
  const childId = input.childId.trim();
  if (!sessionId || !childId) return [];
  const timestamp = input.timestamp ?? new Date().toISOString();
  const verdict = input.verdict && input.verdict !== 'unknown' ? input.verdict : undefined;
  return withCrossProcessFileLockSync(subagentTrackingPath(cwd), (context) => {
    const strict = readSubagentTrackingStateStrictSync(cwd);
    if (!strict.ok) throw new Error('Malformed subagent tracker authority state');
    const next = normalizeSubagentTrackingState(strict.state);
    const session = next.sessions[sessionId];
    const dispatch = session?.ralplan_dispatch;
    if (!session || !dispatch) return [];
    let index = -1;
    for (let cursor = dispatch.decisions.length - 1; cursor >= 0; cursor -= 1) {
      if (dispatch.decisions[cursor]?.resulting_child_id === childId) {
        index = cursor;
        break;
      }
    }
    if (index < 0) return [];
    const current = dispatch.decisions[index]!;
    const updated: RalplanDispatchDecision = {
      ...current,
      child_completion: 'completed',
      ...(verdict ? { child_verdict: verdict } : {}),
    };
    const decisions = [...dispatch.decisions];
    decisions[index] = updated;
    next.sessions[sessionId] = {
      ...session,
      updated_at: timestamp,
      ralplan_dispatch: { ...dispatch, decisions },
    };
    context.assertOwnership();
    writeSubagentTrackingStateSync(cwd, next, context.publish);
    return [updated];
  });
}

export interface RollbackRalplanDispatchSpawnInput {
  sessionId: string;
  decisionId?: string;
  role?: string;
  timestamp?: string;
}

/** Remove a failed/denied pending Ralplan spawn decision so it cannot dangle as a dispatch. */
export async function rollbackRalplanDispatchSpawn(
  cwd: string,
  input: RollbackRalplanDispatchSpawnInput,
): Promise<RalplanDispatchDecision | null> {
  const sessionId = input.sessionId.trim();
  if (!sessionId) return null;
  const decisionId = input.decisionId?.trim();
  const roleRaw = input.role?.trim().toLowerCase();
  const role = roleRaw === 'architect' || roleRaw === 'critic' ? roleRaw : undefined;
  const timestamp = input.timestamp ?? new Date().toISOString();
  return withCrossProcessFileLockSync(subagentTrackingPath(cwd), (context) => {
    const strict = readSubagentTrackingStateStrictSync(cwd);
    if (!strict.ok) throw new Error('Malformed subagent tracker authority state');
    const next = normalizeSubagentTrackingState(strict.state);
    const session = next.sessions[sessionId];
    const dispatch = session?.ralplan_dispatch;
    if (!session || !dispatch) return null;
    let index = -1;
    for (let cursor = dispatch.decisions.length - 1; cursor >= 0; cursor -= 1) {
      const candidate = dispatch.decisions[cursor];
      if (!candidate || candidate.action !== 'spawn' || candidate.resulting_child_id !== 'unknown') continue;
      if (decisionId && candidate.decision_id !== decisionId) continue;
      if (role && candidate.role !== role) continue;
      index = cursor;
      break;
    }
    if (index < 0) return null;
    const removed = dispatch.decisions[index]!;
    const decisions = dispatch.decisions.filter((_, cursor) => cursor !== index);
    let reviewCycle: number | 'unknown' = 'unknown';
    for (const decision of decisions) {
      if (typeof decision.review_cycle === 'number' && decision.review_cycle > 0) {
        reviewCycle = reviewCycle === 'unknown' ? decision.review_cycle : Math.max(reviewCycle, decision.review_cycle);
      }
    }
    next.sessions[sessionId] = {
      ...session,
      updated_at: timestamp,
      ralplan_dispatch: { review_cycle: reviewCycle, decisions },
    };
    context.assertOwnership();
    writeSubagentTrackingStateSync(cwd, next, context.publish);
    return removed;
  });
}

export interface MarkRalplanDispatchContinuationFailedInput {
  sessionId: string;
  decisionId?: string;
  role?: RalplanDispatchRole;
  timestamp?: string;
}

/** Mark a recorded continuation decision as failed so it cannot reconcile a replacement. */
export async function markRalplanDispatchContinuationFailed(
  cwd: string,
  input: MarkRalplanDispatchContinuationFailedInput,
): Promise<RalplanDispatchDecision | null> {
  const sessionId = input.sessionId.trim();
  if (!sessionId) return null;
  const decisionId = input.decisionId?.trim();
  const timestamp = input.timestamp ?? new Date().toISOString();
  return withCrossProcessFileLockSync(subagentTrackingPath(cwd), (context) => {
    const strict = readSubagentTrackingStateStrictSync(cwd);
    if (!strict.ok) throw new Error('Malformed subagent tracker authority state');
    const next = normalizeSubagentTrackingState(strict.state);
    const session = next.sessions[sessionId];
    const dispatch = session?.ralplan_dispatch;
    if (!session || !dispatch) return null;
    let index = -1;
    for (let cursor = dispatch.decisions.length - 1; cursor >= 0; cursor -= 1) {
      const candidate = dispatch.decisions[cursor];
      if (!candidate || candidate.action !== 'continue' || candidate.continuation_failed === true) continue;
      if (decisionId && candidate.decision_id !== decisionId) continue;
      if (input.role && candidate.role !== input.role) continue;
      index = cursor;
      break;
    }
    if (index < 0) return null;
    const updated: RalplanDispatchDecision = { ...dispatch.decisions[index]!, continuation_failed: true };
    const decisions = [...dispatch.decisions];
    decisions[index] = updated;
    next.sessions[sessionId] = {
      ...session,
      updated_at: timestamp,
      ralplan_dispatch: { ...dispatch, decisions },
    };
    context.assertOwnership();
    writeSubagentTrackingStateSync(cwd, next, context.publish);
    return updated;
  });
}

/** Persist role-scoped new_lane_reason corrections onto unexplained spawn decisions. */
export async function reconcileRalplanReviewerReplacementsForStateReason(
  cwd: string,
  sessionId: string,
  reasonValue: unknown,
  timestamp = new Date().toISOString(),
): Promise<RalplanDispatchDecision[]> {
  const normalizedSessionId = sessionId.trim();
  const records = readRalplanLaneReasonRecords(reasonValue);
  if (!normalizedSessionId || records.length === 0) return [];
  return withCrossProcessFileLockSync(subagentTrackingPath(cwd), (context) => {
    const strict = readSubagentTrackingStateStrictSync(cwd);
    if (!strict.ok) throw new Error('Malformed subagent tracker authority state');
    const next = normalizeSubagentTrackingState(strict.state);
    const session = next.sessions[normalizedSessionId];
    const dispatch = session?.ralplan_dispatch;
    if (!session || !dispatch) return [];
    const reconciled: RalplanDispatchDecision[] = [];
    const decisions = dispatch.decisions.map((decision) => {
      if (decision.action !== 'spawn' || decision.prior_child_id === 'unknown' || decision.reason_code !== 'unknown') {
        return decision;
      }
      const record = records.find((candidate) => candidate.role === decision.role);
      if (!record || decision.reconciled_reason_code === record.reasonCode) return decision;
      const updated: RalplanDispatchDecision = {
        ...decision,
        reconciled_reason_code: record.reasonCode,
        reconciled_at: timestamp,
      };
      reconciled.push(updated);
      return updated;
    });
    if (reconciled.length === 0) return [];
    next.sessions[normalizedSessionId] = {
      ...session,
      updated_at: timestamp,
      ralplan_dispatch: { ...dispatch, decisions },
    };
    context.assertOwnership();
    writeSubagentTrackingStateSync(cwd, next, context.publish);
    return reconciled;
  });
}

export interface UnexplainedRalplanReplacement {
  decision_id: string;
  timestamp: string;
  role: RalplanDispatchRole;
  prior_child_id: string;
  resulting_child_id: string;
  review_cycle: number | 'unknown';
}

/**
 * Find same-role reviewer spawns that replaced a prior lane without either a
 * verified continuation or a structured new_lane_reason. First reviews have no
 * prior child id; continuation decisions are not spawns; justified replacements
 * carry a recognized reason_code.
 */
export interface UnexplainedRalplanReplacementOptions {
  runStartedAt?: string;
  explainedRoles?: readonly RalplanDispatchRole[];
}

export function findUnexplainedRalplanReviewerReplacements(
  state: SubagentTrackingState,
  sessionId: string,
  options: UnexplainedRalplanReplacementOptions = {},
): UnexplainedRalplanReplacement[] {
  const normalizedSessionId = sessionId.trim();
  if (!normalizedSessionId) return [];
  const decisions = state.sessions[normalizedSessionId]?.ralplan_dispatch?.decisions ?? [];
  const startedAtMs = options.runStartedAt ? Date.parse(options.runStartedAt) : Number.NaN;
  const explainedRoles = new Set(options.explainedRoles ?? []);
  const replacements: UnexplainedRalplanReplacement[] = [];
  for (let index = 0; index < decisions.length; index += 1) {
    const decision = decisions[index]!;
    if (decision.action !== 'spawn') continue;
    if (decision.prior_child_id === 'unknown') continue;
    if (decision.reason_code !== 'unknown') continue;
    if (Number.isFinite(startedAtMs)) {
      const decisionMs = Date.parse(decision.timestamp);
      if (Number.isFinite(decisionMs) && decisionMs < startedAtMs) continue;
    }
    if (decision.reconciled_reason_code) continue;
    if (explainedRoles.has(decision.role)) continue;
    const sameRunPriorChildIds = new Set<string>();
    for (let earlierIndex = 0; earlierIndex < index; earlierIndex += 1) {
      const earlier = decisions[earlierIndex]!;
      if (earlier.role !== decision.role || earlier.resulting_child_id === 'unknown') continue;
      if (Number.isFinite(startedAtMs)) {
        const earlierMs = Date.parse(earlier.timestamp);
        if (Number.isFinite(earlierMs) && earlierMs < startedAtMs) continue;
      }
      sameRunPriorChildIds.add(earlier.resulting_child_id);
    }
    // Later corrective evidence reconciles an earlier unexplained replacement:
    // continuing the original lane or a later justified same-role replacement.
    const reconciled = decisions.slice(index + 1).some((later) => {
      if (later.role !== decision.role) return false;
      if (later.action === 'continue') {
        if (later.continuation_failed === true) return false;
        const target = later.resulting_child_id !== 'unknown'
          ? later.resulting_child_id
          : later.prior_child_id;
        if (target === 'unknown' || target === decision.resulting_child_id) return false;
        return target === decision.prior_child_id || sameRunPriorChildIds.has(target);
      }
      return later.action === 'spawn' && later.reason_code !== 'unknown';
    });
    if (reconciled) continue;
    replacements.push({
      decision_id: decision.decision_id,
      timestamp: decision.timestamp,
      role: decision.role,
      prior_child_id: decision.prior_child_id,
      resulting_child_id: decision.resulting_child_id,
      review_cycle: decision.review_cycle,
    });
  }
  return replacements;
}

export async function readUnexplainedRalplanReviewerReplacements(
  cwd: string,
  sessionId: string,
  options: UnexplainedRalplanReplacementOptions = {},
): Promise<UnexplainedRalplanReplacement[]> {
  if (!sessionId.trim()) return [];
  const state = await readSubagentTrackingState(cwd).catch(() => null);
  if (!state) return [];
  return findUnexplainedRalplanReviewerReplacements(state, sessionId, options);
}

/**
 * Return an explicit refusal message when a Ralplan re-review/handoff follows
 * an unexplained reviewer replacement. Null when the handoff is allowed.
 */
export async function ralplanReviewerReplacementHandoffError(
  cwd: string,
  sessionId: string | undefined,
  runStartedAt?: string,
  options: { explainedRoles?: readonly RalplanDispatchRole[] } = {},
): Promise<string | null> {
  if (!sessionId?.trim()) return null;
  const replacements = await readUnexplainedRalplanReviewerReplacements(cwd, sessionId, {
    runStartedAt,
    ...(options.explainedRoles ? { explainedRoles: options.explainedRoles } : {}),
  });
  if (replacements.length === 0) return null;
  const reasons = replacements.map((replacement) => (
    `ralplan_${replacement.role}_lane_reuse_required: unexplained ${replacement.role} reviewer replacement `
    + `(prior child ${replacement.prior_child_id}, replacement ${replacement.resulting_child_id}) `
    + 'without new_lane_reason; continue the prior same-session lane or record new_lane_reason '
    + '(requirements_changed or continuation_unavailable) before accepting the re-review/handoff.'
  ));
  return reasons.join(' ');
}

/** Records native child evidence under the authority lock. Returns false for a replay. */
export function recordNativeSubagentAuthorityObservation(
  cwd: string,
  observation: NativeSubagentAuthorityObservation,
): boolean {
  const requestedSessionIds = [...new Set(observation.sessionIds.map((value) => value.trim()).filter(Boolean))];
  const childThreadId = observation.childThreadId.trim();
  const parentThreadId = observation.parentThreadId.trim();
  const rootNativeSessionId = observation.rootNativeSessionId?.trim() ?? '';
  const authorityEvidence = observation.authorityEvidence ?? (rootNativeSessionId ? 'valid' : 'absent');
  const rawChain = (observation.provenSubagentThreadIds ?? []).map((value) => value.trim()).filter(Boolean);
  const suppliedChain = [...new Set(rawChain)];
  const provenChain = suppliedChain.length > 0
    ? suppliedChain
    : parentThreadId === rootNativeSessionId && childThreadId ? [childThreadId] : [];
  const completeChain = authorityEvidence === 'valid'
    && rawChain.length === suppliedChain.length
    && Boolean(rootNativeSessionId && parentThreadId && childThreadId)
    && parentThreadId !== childThreadId
    && !provenChain.includes(rootNativeSessionId)
    && provenChain[0] === childThreadId
    && (parentThreadId === rootNativeSessionId
      ? provenChain.length === 1
      : provenChain.length > 1 && provenChain[1] === parentThreadId);
  const implicatedChildThreadIds = [...new Set([
    childThreadId,
    ...(observation.implicatedChildThreadIds ?? []).map((value) => value.trim()),
  ].filter(Boolean))];
  return withCrossProcessFileLockSync(subagentTrackingPath(cwd), (context) => {
    const strict = readSubagentTrackingStateStrictSync(cwd);
    if (!strict.ok) throw new Error('Malformed subagent tracker authority state');
    let next = strict.state;
    const correlatedRootIds = new Set([rootNativeSessionId].filter(Boolean));
    const correlatedSessions = Object.entries(next.sessions).filter(([partitionId, session]) => (
      requestedSessionIds.includes(partitionId)
      || requestedSessionIds.includes(session.session_id)
      || correlatedRootIds.has(session.leader_thread_id ?? '')
      || Object.values(session.threads).some((thread) => correlatedRootIds.has(thread.direct_child_root_id ?? ''))
    ));
    const existingSessionIds = correlatedSessions
      .filter(([, session]) => implicatedChildThreadIds.some((id) => Boolean(session.threads[id]?.direct_child_root_id || session.threads[id]?.reopen_authority_revoked)))
      .map(([sessionId]) => sessionId);
    const sessionIds = [...new Set([...requestedSessionIds, ...existingSessionIds])];
    const existingBindings = correlatedSessions.map(([, session]) => session)
      .map((session) => session.threads[childThreadId])
      .filter((thread): thread is TrackedSubagentThread => Boolean(thread?.direct_child_root_id));
    const rootConflict = existingBindings.some((thread) => thread.direct_child_root_id !== rootNativeSessionId);
    const parentConflict = existingBindings.some((thread) => thread.direct_child_parent_id !== parentThreadId);
    const repairsNestedBinding = completeChain
      && parentThreadId !== rootNativeSessionId
      && existingBindings.length > 0
      && !rootConflict
      && parentConflict;
    const globalConflict = authorityEvidence === 'untrusted' && existingBindings.length > 0
      || authorityEvidence === 'valid' && (rootConflict || parentConflict && !repairsNestedBinding);
    const mayRecordPositive = completeChain && !globalConflict;
    if (observation.nativeStart && mayRecordPositive) {
      // The same startup/fork is not fresh evidence after a revocation. Keep
      // this check under the lock so concurrent hook registrations agree.
      if (existingBindings.some((thread) => thread.reopen_authority_revoked) && !repairsNestedBinding) return false;
      const alreadyRecorded = requestedSessionIds.every((sessionId) => {
        const thread = next.sessions[sessionId]?.threads[childThreadId];
        return thread?.direct_child_root_id === rootNativeSessionId
          && thread.direct_child_parent_id === parentThreadId
          && (thread.native_started_at || thread.completed_at);
      });
      if (alreadyRecorded) return false;
    }
    const timestamp = observation.timestamp ?? new Date().toISOString();
    let revokedExisting = false;
    if (authorityEvidence === 'untrusted') {
      for (const [, session] of correlatedSessions) {
        for (const implicatedId of implicatedChildThreadIds) {
          const implicatedThread = session.threads[implicatedId];
          if (!implicatedThread?.direct_child_root_id && !implicatedThread?.reopen_authority_revoked) continue;
          implicatedThread.reopen_authority_revoked = true;
          implicatedThread.reopen_authority_conflict_reason = 'identity_untrusted';
          implicatedThread.reopen_authority_conflict_at = timestamp;
          revokedExisting = true;
        }
      }
    }
    if ((globalConflict || repairsNestedBinding) && authorityEvidence !== 'untrusted') {
      for (const [, session] of correlatedSessions) {
        const thread = session.threads[childThreadId];
        if (!thread?.direct_child_root_id && !thread?.reopen_authority_revoked) continue;
        thread.reopen_authority_revoked = true;
        thread.reopen_authority_conflict_reason = 'root_or_parent_mismatch';
        thread.reopen_authority_conflict_at = timestamp;
        revokedExisting = true;
      }
    }
    if (!mayRecordPositive) {
      if (!revokedExisting) return false;
      context.assertOwnership();
      writeSubagentTrackingStateSync(cwd, next, context.publish);
      return true;
    }
    for (const sessionId of sessionIds) {
      for (const provenThreadId of provenChain) {
        next = recordSubagentTurn(next, {
          sessionId,
          threadId: provenThreadId,
          kind: 'subagent',
          leaderThreadId: rootNativeSessionId,
          ownershipProven: true,
          ...(provenThreadId === childThreadId ? {
            mode: observation.mode,
            agentNickname: observation.agentNickname,
            agentPath: observation.agentPath,
            ...(observation.nativeStart ? { nativeStarted: true, turnId: observation.nativeStart.turnId } : {}),
          } : { preserveCompletionEvidence: true }),
          timestamp,
        });
      }
      const thread = next.sessions[sessionId]?.threads[childThreadId];
      if (!thread) continue;
      if (parentThreadId === rootNativeSessionId) {
        thread.direct_child_root_id = rootNativeSessionId;
        thread.direct_child_parent_id = parentThreadId;
        thread.provenance_kind = NATIVE_SUBAGENT_PROVENANCE;
        delete thread.reopen_authority_revoked;
        delete thread.reopen_authority_conflict_reason;
        delete thread.reopen_authority_conflict_at;
      }
    }
    const roots = new Set([rootNativeSessionId]);
    const provenChildren = new Set(provenChain);
    for (const sessionId of sessionIds) {
      repairProvenSubagentOwnership(next, sessionId, roots, provenChildren, timestamp);
    }
    context.assertOwnership();
    writeSubagentTrackingStateSync(cwd, next, context.publish);
    return true;
  });
}

/**
 * Durable fence for authority revocations that could not be published.
 *
 * A negative identity observation is only meaningful if reopen consumption can
 * see it. When the revocation transaction fails (lock exhaustion, malformed
 * bytes, I/O error) the affected ids are recorded here instead of being
 * silently dropped, and `consumeDirectChildReopenContext` treats any fenced id
 * as denied until the revocation is durably applied.
 */
function authorityFencePath(cwd: string): string {
  return `${subagentTrackingPath(cwd)}.authority-fence.json`;
}

/** Read the fenced ids. An unreadable/malformed fence fails closed for all ids. */
function readAuthorityFence(cwd: string): { ok: boolean; ids: Set<string> } {
  const path = authorityFencePath(cwd);
  if (!existsSync(path)) return { ok: true, ids: new Set() };
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf-8')) as { ids?: unknown };
    if (!Array.isArray(parsed.ids)) return { ok: false, ids: new Set() };
    const ids = parsed.ids.filter((id): id is string => typeof id === 'string' && Boolean(id.trim()));
    if (ids.length !== parsed.ids.length) return { ok: false, ids: new Set() };
    return { ok: true, ids: new Set(ids.map((id) => id.trim())) };
  } catch {
    return { ok: false, ids: new Set() };
  }
}

/** Upper bound on fenced ids, so repeated failures cannot grow the fence without limit. */
export const AUTHORITY_FENCE_MAX_IDS = 512;

/**
 * Record ids whose revocation could not be persisted, so reopen stays denied.
 *
 * Every fence mutation runs under a dedicated cross-process lock on the fence
 * path so read/merge/publish is atomic with respect to concurrent fencing and
 * clearing. Returns true when the denial is durable; the caller must treat
 * false as an unresolved fail-closed condition.
 */
export function fenceNativeSubagentAuthorities(cwd: string, childThreadIds: string[], reason: string): boolean {
  const ids = childThreadIds.map((value) => value.trim()).filter(Boolean);
  if (!ids.length) return true;
  const path = authorityFencePath(cwd);
  try {
    return withCrossProcessFileLockSync(path, (lock) => {
      const existing = readAuthorityFence(cwd);
      // An unreadable fence already denies every id; do not weaken it by
      // rewriting it into a narrower explicit id list.
      if (!existing.ok) return true;
      const merged = [...new Set([...existing.ids, ...ids])].sort();
      if (merged.length > AUTHORITY_FENCE_MAX_IDS) {
        // Refuse to grow past the cap by writing a deliberately unreadable
        // sentinel: a global denial is strictly stronger than a partial list.
        mkdirSync(dirname(path), { recursive: true });
        lock.assertOwnership();
        lock.publish(`${JSON.stringify({ ids: 'all', reason: 'fence_capacity_exceeded', fenced_at: new Date().toISOString() }, null, 2)}\n`);
        return true;
      }
      mkdirSync(dirname(path), { recursive: true });
      lock.assertOwnership();
      lock.publish(`${JSON.stringify({ ids: merged, reason, fenced_at: new Date().toISOString() }, null, 2)}\n`);
      return true;
    });
  } catch {
    // The denial could not be made durable. The caller must surface this
    // rather than continue as if the revocation had been applied.
    return false;
  }
}

/**
 * Last-resort global denial used when BOTH the tracker revocation transaction
 * and the locked fence publication fail. It deliberately avoids the fence lock
 * (which may be exactly what is unavailable) and writes an intentionally
 * unreadable sentinel directly, because `readAuthorityFence` treats any
 * unreadable fence as a denial of every id. Returns true when the denial is
 * durable on disk.
 */
export function forceGlobalAuthorityDenial(cwd: string, reason: string): boolean {
  const path = authorityFencePath(cwd);
  const contents = `${JSON.stringify({ ids: 'all', reason, fenced_at: new Date().toISOString() }, null, 2)}\n`;
  try {
    mkdirSync(dirname(path), { recursive: true });
    const temporaryPath = atomicTrackingTempPath(path);
    writeFileSync(temporaryPath, contents);
    renameSync(temporaryPath, path);
    return true;
  } catch {
    try {
      // Even a partial/truncated write is safe here: unreadable means denied.
      writeFileSync(path, contents);
      return true;
    } catch {
      return false;
    }
  }
}

/**
 * Drop ids from the fence once their revocation is durably published.
 *
 * Runs under the fence lock and re-reads inside it, so it can never clear
 * based on a stale snapshot. An unreadable fence is a global denial and is
 * NEVER destroyed here: only an explicit, fully reconciled id list is removed.
 */
function clearAuthorityFence(cwd: string, childThreadIds: string[]): void {
  const path = authorityFencePath(cwd);
  if (!existsSync(path)) return;
  const cleared = new Set(childThreadIds.map((value) => value.trim()).filter(Boolean));
  if (!cleared.size) return;
  try {
    withCrossProcessFileLockSync(path, (lock) => {
      const existing = readAuthorityFence(cwd);
      // Preserve an unreadable/global denial. Reconciling it requires explicit
      // operator action, not an incidental unrelated revocation.
      if (!existing.ok) return;
      const remaining = [...existing.ids].filter((id) => !cleared.has(id)).sort();
      if (remaining.length === existing.ids.size) return;
      lock.assertOwnership();
      if (!remaining.length) {
        unlinkSync(path);
        return;
      }
      lock.publish(`${JSON.stringify({ ids: remaining, reason: 'partial_clear', fenced_at: new Date().toISOString() }, null, 2)}\n`);
    });
  } catch {
    // Leaving a stale fence entry is fail-closed and therefore acceptable.
  }
}

/** Revoke matching child IDs globally, or only inside partitions correlated with the selected root. */
export function revokeNativeSubagentAuthorities(
  cwd: string,
  childThreadIds: string[],
  reason = 'identity_untrusted',
  rootNativeSessionId?: string,
): SubagentTrackingState {
  const ids = [...new Set(childThreadIds.map((value) => value.trim()).filter(Boolean))];
  const rootId = rootNativeSessionId?.trim();
  return withCrossProcessFileLockSync(subagentTrackingPath(cwd), (context) => {
    const strict = readSubagentTrackingStateStrictSync(cwd);
    if (!strict.ok) throw new Error('Malformed subagent tracker authority state');
    const next = strict.state;
    const timestamp = new Date().toISOString();
    let changed = false;
    for (const session of Object.values(next.sessions)) {
      if (rootId && !partitionCorrelatesToRoot(session, rootId, rootId)) continue;
      for (const id of ids) {
        const thread = session.threads[id];
        if (!thread?.direct_child_root_id && !thread?.reopen_authority_revoked) continue;
        thread.reopen_authority_revoked = true;
        thread.reopen_authority_conflict_reason = reason;
        thread.reopen_authority_conflict_at = timestamp;
        changed = true;
      }
    }
    if (changed) {
      context.assertOwnership();
      writeSubagentTrackingStateSync(cwd, next, context.publish);
    }
    // The revocation is now durable for these ids (either just published, or
    // already present on disk), so any prior fence for them can be released.
    if (!rootId) clearAuthorityFence(cwd, ids);
    return next;
  });
}

export interface DirectChildReopenContext {
  sessionId: string;
  rootNativeSessionId: string;
  source: string;
  availableTools?: readonly string[] | readonly { name?: string; tool_name?: string; toolName?: string }[] | null;
  /** Explicit unsupported evidence for native subagent capabilities (e.g., from hook payload or persisted blockers). */
  unsupportedNativeSubagentEvidence?: unknown;
}

function formatReopenMetadata(entry: SubagentLedgerEntry): string {
  const values = [
    entry.role ? `role: ${entry.role}` : null,
    entry.laneId ? `lane: ${entry.laneId}` : null,
    entry.scope ? `scope: ${entry.scope}` : null,
    `status: ${entry.status}`,
    entry.lastHandoffSummary ? `handoff: ${entry.lastHandoffSummary.slice(0, 120)}` : null,
    entry.resumeFailureReason ? `last failure: ${entry.resumeFailureReason.slice(0, 120)}` : null,
  ].filter((value): value is string => Boolean(value));
  return values.length ? ` (${values.join('; ')})` : '';
}

function persistedReopenAuthorityWarning(reason: string, cwd: string): string {
  return [
    '[Persisted subagent reopen]',
    `- Warning: persisted subagent authority was excluded (${reason}); no resume authority or bookkeeping was granted.`,
    buildConductorGuidance(cwd),
  ].join('\n');
}

function persistedReopenLegacyNotice(excludedCount: number, source: string, cwd: string): string {
  return [
    '[Persisted subagent reopen]',
    `- SessionStart source: ${source}; saved subagent ids found: 0.`,
    `- Notice: ${excludedCount} persisted subagent record(s) were excluded as non-authoritative or legacy; no resume authority or bookkeeping was granted.`,
    buildConductorGuidance(cwd),
  ].join('\n');
}

/**
 * Select guidance from native continuation capability evidence. A partial
 * inventory cannot rule out deferred tools. Explicit support blockers are
 * authoritative because they can represent failures in any agent mode.
 */
type ChildContinuation = 'resume_agent' | 'followup_task' | 'unavailable' | 'unknown';

function getChildContinuation(
  tools: readonly string[] | readonly { name?: string; tool_name?: string; toolName?: string }[] | null | undefined,
  unsupportedNativeSubagentEvidence?: unknown,
): ChildContinuation {
  if (isUnsupportedNativeSubagentEvidenceForScope(unsupportedNativeSubagentEvidence)) return 'unavailable';

  const names = (tools ?? []).map((tool) =>
    typeof tool === 'string' ? tool : (tool.name ?? tool.tool_name ?? tool.toolName ?? ''));
  if (names.some((name) => name === 'followup_task' || name === 'collaboration.followup_task'
    || name === 'collaborationfollowup_task')) return 'followup_task';
  if (names.some((name) => name === 'resume_agent'
    || name === 'collaborationresume_agent' || name.endsWith('.resume_agent'))) return 'resume_agent';

  // Both V2 and V3 can expose send_message. The tool name alone does not
  // establish that it wakes a saved child rather than queuing a message.
  return 'unknown';
}

/**
 * True when a stored partition is provably about the current root, and not an
 * unrelated/historical workspace session that merely happens to contain a
 * thread id equal to the current canonical session key. Canonical-key collision
 * quarantine is scoped to correlated partitions so it cannot destroy authority
 * or resume bookkeeping belonging to a different root.
 */
function partitionCorrelatesToRoot(
  session: TrackedSubagentSession,
  sessionId: string,
  rootNativeSessionId: string,
): boolean {
  if (session.session_id === sessionId || session.session_id === rootNativeSessionId) return true;
  if (session.leader_thread_id === rootNativeSessionId) return true;
  if (session.threads[rootNativeSessionId] !== undefined) return true;
  return Object.values(session.threads).some((thread) =>
    thread.direct_child_root_id === rootNativeSessionId
    || thread.direct_child_parent_id === rootNativeSessionId);
}

/**
 * Repair persisted root-as-subagent identity inversion inside an already-parsed
 * state. Only a thread whose id equals the exact native root id is conclusively
 * the root and is reclassified as leader. A thread whose id equals only the
 * canonical session key is always ambiguous — the storage key is not identity
 * proof — so it is never destructively reclassified: authority-bearing records
 * are revoked (fail closed) and every ambiguous record loses resume bookkeeping.
 * That ambiguity quarantine only applies inside partitions that correlate to
 * this root; unrelated partitions are left untouched.
 * Returns true when any record changed.
 */
function repairPersistedRootIdentityInState(
  state: SubagentTrackingState,
  sessionId: string,
  rootNativeSessionId: string,
  repairTimestamp: string,
): boolean {
  let changed = false;
  for (const correlatedSession of Object.values(state.sessions)) {
    let sessionChanged = false;
    const correlated = partitionCorrelatesToRoot(correlatedSession, sessionId, rootNativeSessionId);
    for (const rootId of new Set([sessionId, rootNativeSessionId])) {
      const rootThread = correlatedSession.threads[rootId];
      if (!rootThread || rootThread.kind !== 'subagent') continue;
      const ambiguousCanonicalCollision = rootId === sessionId && sessionId !== rootNativeSessionId;
      if (ambiguousCanonicalCollision) {
        // An uncorrelated partition's identically-named thread belongs to a
        // different root: leave its authority and bookkeeping alone.
        if (!correlated) continue;
        const carriesAuthority =
          rootThread.provenance_kind === NATIVE_SUBAGENT_PROVENANCE
          || rootThread.direct_child_root_id !== undefined
          || rootThread.direct_child_parent_id !== undefined;
        if (carriesAuthority && rootThread.reopen_authority_revoked !== true) {
          // Fail closed without rewriting identity: the id collides with the
          // canonical root key but carries child-shaped authority evidence, so
          // it stays a subagent whose reopen authority is revoked until root
          // identity is independently established.
          rootThread.reopen_authority_revoked = true;
          rootThread.reopen_authority_conflict_reason = 'canonical_root_collision';
          rootThread.reopen_authority_conflict_at = repairTimestamp;
          sessionChanged = true;
        }
        if (rootThread.resume_requested_at !== undefined
          || rootThread.resume_completed_at !== undefined
          || rootThread.resume_failed_at !== undefined
          || rootThread.resume_failure_reason !== undefined) {
          delete rootThread.resume_requested_at;
          delete rootThread.resume_completed_at;
          delete rootThread.resume_failed_at;
          delete rootThread.resume_failure_reason;
          sessionChanged = true;
        }
        continue;
      }
      if (rootId !== rootNativeSessionId) continue;
      rootThread.kind = 'leader';
      delete rootThread.direct_child_root_id;
      delete rootThread.direct_child_parent_id;
      delete rootThread.reopen_authority_revoked;
      delete rootThread.reopen_authority_conflict_reason;
      delete rootThread.reopen_authority_conflict_at;
      delete rootThread.resume_requested_at;
      delete rootThread.resume_completed_at;
      delete rootThread.resume_failed_at;
      delete rootThread.resume_failure_reason;
      sessionChanged = true;
    }
    if (correlatedSession.threads[rootNativeSessionId] && correlatedSession.leader_thread_id !== rootNativeSessionId) {
      correlatedSession.leader_thread_id = rootNativeSessionId;
      sessionChanged = true;
    }
    if (sessionChanged) {
      correlatedSession.updated_at = repairTimestamp;
      changed = true;
    }
  }
  return changed;
}

/**
 * Pointer-authoritative root identity repair, decoupled from reopen candidate
 * output. Runs under the tracker lock and fails closed on malformed bytes.
 */
export function repairPersistedRootIdentity(
  cwd: string,
  context: { sessionId: string; rootNativeSessionId: string },
): boolean {
  const sessionId = context.sessionId.trim();
  const rootNativeSessionId = context.rootNativeSessionId.trim();
  if (!sessionId || !rootNativeSessionId) return false;
  const path = subagentTrackingPath(cwd);
  return withCrossProcessFileLockSync(path, (lock) => {
    let raw: string;
    try {
      raw = readFileSync(path, 'utf-8');
    } catch {
      return false;
    }
    const state = parseStrictSubagentTrackingState(raw);
    if (!state) return false;
    const changed = repairPersistedRootIdentityInState(state, sessionId, rootNativeSessionId, new Date().toISOString());
    if (changed) {
      lock.assertOwnership();
      writeSubagentTrackingStateSync(cwd, state, lock.publish);
    }
    return changed;
  });
}

/**
 * Quarantine reopen authority for a root that is persisted as a subagent when
 * the identity evidence is contradictory (for example a self-parented
 * transcript marker). Unlike full repair this never asserts leader identity, so
 * legitimate descriptive subagent evidence is preserved; it only strips the
 * authority and resume bookkeeping that a root must never carry. Returns true
 * when any record changed.
 */
export function quarantinePersistedRootAuthority(
  cwd: string,
  context: { sessionId: string; rootNativeSessionId: string },
): boolean {
  const sessionId = context.sessionId.trim();
  const rootNativeSessionId = context.rootNativeSessionId.trim();
  if (!sessionId || !rootNativeSessionId) return false;
  const path = subagentTrackingPath(cwd);
  return withCrossProcessFileLockSync(path, (lock) => {
    let raw: string;
    try {
      raw = readFileSync(path, 'utf-8');
    } catch {
      return false;
    }
    const state = parseStrictSubagentTrackingState(raw);
    if (!state) return false;
    const timestamp = new Date().toISOString();
    let changed = false;
    for (const session of Object.values(state.sessions)) {
      if (!partitionCorrelatesToRoot(session, sessionId, rootNativeSessionId)) continue;
      const rootThread = session.threads[rootNativeSessionId];
      if (!rootThread || rootThread.kind !== 'subagent') continue;
      const carriesAuthority = rootThread.provenance_kind === NATIVE_SUBAGENT_PROVENANCE
        || rootThread.direct_child_root_id !== undefined
        || rootThread.direct_child_parent_id !== undefined;
      let sessionChanged = false;
      if (carriesAuthority && rootThread.reopen_authority_revoked !== true) {
        rootThread.reopen_authority_revoked = true;
        rootThread.reopen_authority_conflict_reason = 'contradictory_root_child_evidence';
        rootThread.reopen_authority_conflict_at = timestamp;
        sessionChanged = true;
      }
      if (rootThread.resume_requested_at !== undefined
        || rootThread.resume_completed_at !== undefined
        || rootThread.resume_failed_at !== undefined
        || rootThread.resume_failure_reason !== undefined) {
        delete rootThread.resume_requested_at;
        delete rootThread.resume_completed_at;
        delete rootThread.resume_failed_at;
        delete rootThread.resume_failure_reason;
        sessionChanged = true;
      }
      if (sessionChanged) {
        session.updated_at = timestamp;
        changed = true;
      }
    }
    if (changed) {
      lock.assertOwnership();
      writeSubagentTrackingStateSync(cwd, state, lock.publish);
    }
    return changed;
  });
}

export function buildSilverRuleGuidance(cwd = process.cwd()): string {
  const codexHomeOverride = resolveCodexHomeForLaunch(cwd, process.env);
  return readConductorConfig(codexHomeOverride).enabled ? `- ${LEADER_CONDUCTOR_SILVER_RULE}` : '';
}
export function buildConductorGuidance(cwd = process.cwd()): string {
  const codexHomeOverride = resolveCodexHomeForLaunch(cwd, process.env);
  return readConductorConfig(codexHomeOverride).enabled ? LEADER_CONDUCTOR_COMPLETE_GUIDANCE : '';
}
// Preserve the historical default-scope export for existing callers; render paths
// use buildSilverRuleGuidance(cwd) so project-scoped launches resolve dynamically.
export const SILVER_RULE_GUIDANCE = buildSilverRuleGuidance();

/** Copy a verified child with its latest lifecycle and any denial or retry evidence from its attested views. */
function copyDirectChildForResume(thread: TrackedSubagentThread, partitions: TrackedSubagentSession[]): TrackedSubagentThread {
  const copy = { ...thread };
  let latestLifecycle = thread;
  for (const partition of partitions) {
    const peer = partition.threads[thread.thread_id];
    if (peer?.provenance_kind !== NATIVE_SUBAGENT_PROVENANCE) continue;
    const lifecycleOrder = compareOptionalTimestampDesc(peer.last_seen_at, latestLifecycle.last_seen_at)
      || compareOptionalTimestampDesc(peer.completed_at, latestLifecycle.completed_at);
    if (lifecycleOrder < 0) latestLifecycle = peer;
    if (peer.status === 'unavailable') copy.status = 'unavailable';
    for (const field of ['resume_requested_at', 'resume_completed_at', 'resume_failed_at'] as const) {
      const value = peer[field];
      if (!value || (copy[field] && compareOptionalTimestampDesc(value, copy[field]) >= 0)) continue;
      copy[field] = value;
      if (field === 'resume_failed_at') copy.resume_failure_reason = peer.resume_failure_reason;
    }
    if (!copy.resume_failure_reason && peer.resume_failure_reason && peer.resume_failed_at === copy.resume_failed_at) {
      copy.resume_failure_reason = peer.resume_failure_reason;
    }
  }
  return {
    ...copy,
    last_seen_at: latestLifecycle.last_seen_at,
    native_started_at: latestLifecycle.native_started_at,
    last_turn_id: latestLifecycle.last_turn_id,
    turn_count: latestLifecycle.turn_count,
    completed_at: latestLifecycle.completed_at,
    last_completed_turn_id: latestLifecycle.last_completed_turn_id,
    completion_source: latestLifecycle.completion_source,
    status: copy.status === 'unavailable' ? copy.status : latestLifecycle.status,
  };
}

/** Consume persisted child authority under lock, adopting exact-root evidence for a fresh OMX session. */
export function consumeDirectChildReopenContext(
  cwd: string,
  context: DirectChildReopenContext,
): string | null {
  const sessionId = context.sessionId.trim();
  const rootNativeSessionId = context.rootNativeSessionId.trim();
  if (!sessionId || !rootNativeSessionId) return null;
  const path = subagentTrackingPath(cwd);
  return withCrossProcessFileLockSync(path, (lock) => {
    let raw: string;
    try {
      raw = readFileSync(path, 'utf-8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      return persistedReopenAuthorityWarning('tracker_read_failed', cwd);
    }
    const state = parseStrictSubagentTrackingState(raw);
    if (!state) return persistedReopenAuthorityWarning('malformed_tracker_state', cwd);
    // A revocation that could not be published leaves a durable fence. Fenced
    // ids stay denied here even though the on-disk record still looks valid,
    // so a failed negative observation can never leave old authority usable.
    const fence = readAuthorityFence(cwd);
    if (!fence.ok) return persistedReopenAuthorityWarning('unreadable_authority_fence', cwd);
    const nowMs = Date.now();
    const repairTimestamp = new Date(nowMs).toISOString();
    // Root identity repair runs before candidate eligibility so a missing
    // canonical partition cannot leave a known root inversion unrepaired.
    const changed = repairPersistedRootIdentityInState(state, sessionId, rootNativeSessionId, repairTimestamp);
    const canonical = Object.hasOwn(state.sessions, sessionId) ? state.sessions[sessionId] : undefined;
    const nativeRoot = Object.hasOwn(state.sessions, rootNativeSessionId) ? state.sessions[rootNativeSessionId] : undefined;
    const session = canonical ?? nativeRoot;
    const partitions = Object.values(state.sessions);
    const eligibleThreads = Object.values(session?.threads ?? {})
      .filter((thread) => {
        if (thread.kind !== 'subagent'
          || thread.thread_id === sessionId
          || thread.thread_id === rootNativeSessionId
          || session?.leader_thread_id === thread.thread_id
          || fence.ids.has(thread.thread_id)
          || thread.provenance_kind !== NATIVE_SUBAGENT_PROVENANCE
          || thread.direct_child_root_id !== rootNativeSessionId
          || thread.direct_child_parent_id !== rootNativeSessionId
          || thread.reopen_authority_revoked === true) return false;
        return partitions.every((correlationSession) => {
          if (correlationSession.leader_thread_id === thread.thread_id) return false;
          const view = correlationSession.threads[thread.thread_id];
          if (!view) return true;
          // Recognized legacy adapted records are descriptive-only: they never
          // grant authority and never block a newly attested valid child. The
          // tolerance is shape-constrained: an adapted view may only waive
          // missing attestation for a non-leader subagent view and never waives
          // leader-kind or leader_thread_id contradictions.
          if (view.provenance_kind === DESCRIPTIVE_ADAPTED_PROVENANCE && view.kind === 'subagent') return true;
          return view.kind === 'subagent'
            && view.provenance_kind === NATIVE_SUBAGENT_PROVENANCE
            && view.direct_child_root_id === rootNativeSessionId
            && view.direct_child_parent_id === rootNativeSessionId
            && view.reopen_authority_revoked !== true;
        });
      });

    // An OMX resume creates a fresh canonical ID for the same native root.
    // Copy only children that cleared every authority check. Their new view
    // must exist before a completion hook can write under the new OMX ID.
    const adopted = !canonical && eligibleThreads.length > 0;
    const threads = adopted ? eligibleThreads.map((thread) => copyDirectChildForResume(thread, partitions)) : eligibleThreads;
    if (adopted) {
      state.sessions = { ...state.sessions, [sessionId]: {
        session_id: sessionId,
        leader_thread_id: rootNativeSessionId,
        updated_at: repairTimestamp,
        threads: Object.fromEntries(threads.map((thread) => [thread.thread_id, thread])),
      } };
    }
    if (changed || adopted) {
      if (canonical) canonical.updated_at = repairTimestamp;
      lock.assertOwnership();
      writeSubagentTrackingStateSync(cwd, state, lock.publish);
    }

    const savedSubagents = threads
      .map((thread) => {
        const active = isSubagentThreadActive(thread, nowMs, DEFAULT_SUBAGENT_ACTIVE_WINDOW_MS);
        return normalizeLedgerEntry(thread, thread.status ?? (active ? 'available' : 'closed'));
      })
      .sort(compareResumeEntries);
    if (!savedSubagents.length) {
      if (!canonical) return null;
      // Surface intentional exclusion of legacy/non-authoritative records instead
      // of silently returning no context. The notice fires only when every
      // relevant view across every correlation partition is genuinely
      // descriptive/legacy: any authority-bearing, leader-kind, or
      // leader_thread_id-colliding view keeps the denial fail-closed null.
      const excludedIds = new Set(
        Object.values(canonical.threads)
          .filter((thread) => thread.kind === 'subagent')
          .map((thread) => thread.thread_id),
      );
      const everyRelevantViewIsLegacy = excludedIds.size > 0
        && partitions.every((correlationSession) => {
          if (correlationSession.leader_thread_id && excludedIds.has(correlationSession.leader_thread_id)) return false;
          return [...excludedIds].every((threadId) => {
            const view = correlationSession.threads[threadId];
            if (!view) return true;
            return view.kind === 'subagent'
              && view.provenance_kind !== NATIVE_SUBAGENT_PROVENANCE
              && view.direct_child_root_id === undefined
              && view.direct_child_parent_id === undefined
              && view.reopen_authority_revoked !== true;
          });
        });
      if (everyRelevantViewIsLegacy) {
        return persistedReopenLegacyNotice(excludedIds.size, context.source, cwd);
      }
      return null;
    }
    const reopenTargets = savedSubagents.filter((entry) => entry.status !== 'unavailable');
    const unavailableTargets = savedSubagents.filter((entry) => entry.status === 'unavailable');
    const displayLimit = getSavedSubagentDisplayLimit();
    const displayedTargets = [...reopenTargets.slice(0, displayLimit.limit), ...unavailableTargets];
    const omittedAvailableTargets = Math.max(0, reopenTargets.length - displayLimit.limit);
    const failedTargets = savedSubagents.filter((entry) => entry.resumeFailedAt || entry.resumeFailureReason);
    const continuation = getChildContinuation(context.availableTools, context.unsupportedNativeSubagentEvidence);
    const lines = [
      '[Persisted subagent reopen]',
      `- SessionStart source: ${context.source}; saved subagent ids found: ${savedSubagents.length}.`,
    ];
    const conductorGuidance = buildConductorGuidance(cwd);
    if (displayLimit.warning) lines.push(`- Warning: ${displayLimit.warning}`);
    if (savedSubagents.length) {
      if (continuation === 'resume_agent') {
        if (reopenTargets.length) {
          lines.push(conductorGuidance
            ? '- Reopen these persisted subagents by id before continuing work or spawning any same-role/same-lane replacement:'
            : '- Native resume_agent is callable; saved persisted subagent ids and metadata:');
          if (!conductorGuidance) {
            lines.push('- Required independent reviewers must start clean; never substitute the Leader/author for a required reviewer.');
          }
          lines.push(...reopenTargets.slice(0, displayLimit.limit).map((entry) => conductorGuidance
            ? `  - resume_agent(${JSON.stringify(entry.agentId)})${formatReopenMetadata(entry)}`
            : `  - ${JSON.stringify(entry.agentId)}${formatReopenMetadata(entry)}`));
        } else {
          lines.push('- No saved agent is currently reopenable.');
          lines.push('- Required independent reviewers must start clean; never substitute the Leader/author for a required reviewer.');
        }
        if (unavailableTargets.length) {
          lines.push('- Saved agents marked Unavailable:');
          lines.push(...unavailableTargets.map((entry) => `  - ${JSON.stringify(entry.agentId)}${formatReopenMetadata(entry)}`));
        }
        if (omittedAvailableTargets > 0) lines.push(`  - ... ${omittedAvailableTargets} more available saved subagent id(s) omitted from this compact SessionStart context; consult .omx/state/subagent-tracking.json${conductorGuidance ? ' before spawning replacements' : ''}.`);
      } else if (continuation === 'unavailable') {
        lines.push('- Warning: native subagent continuation is unavailable on this host.');
        lines.push('- Persisted subagent ids are available: consult .omx/state/subagent-tracking.json for eligible resume targets.');
        lines.push('- Saved persisted subagent ids and metadata:');
        lines.push(...displayedTargets.map((entry) => `  - ${entry.status === 'unavailable' ? 'Unavailable: ' : ''}${JSON.stringify(entry.agentId)}${formatReopenMetadata(entry)}`));
        if (omittedAvailableTargets > 0) lines.push(`  - ... ${omittedAvailableTargets} more available saved subagent id(s) omitted from this compact SessionStart context; consult .omx/state/subagent-tracking.json.`);
        lines.push('- Required independent reviewers must start clean; never substitute the Leader/author for a required reviewer.');
      } else {
        if (continuation === 'followup_task') {
          lines.push(conductorGuidance
            ? '- When there is work for a saved child, use the native collaboration followup_task tool with its exact ID as target and the next task as message.'
            : '- Native followup_task is callable; saved persisted subagent ids and metadata:');
        } else {
          lines.push('- Unknown: native child continuation tool availability could not be determined from this hook.');
        }
        lines.push('- Saved persisted subagent ids available for reopen:');
        lines.push(...displayedTargets.map((entry) => `  - ${entry.status === 'unavailable' ? 'Unavailable: ' : ''}${JSON.stringify(entry.agentId)}${formatReopenMetadata(entry)}`));
        if (omittedAvailableTargets > 0) lines.push(`  - ... ${omittedAvailableTargets} more available saved subagent id(s) omitted from this compact SessionStart context; consult .omx/state/subagent-tracking.json.`);
        if (continuation !== 'followup_task' && conductorGuidance) {
          lines.push('- If the native resume_agent tool is callable, use it to reopen the exact saved ID.');
          lines.push('- On newer collaboration surfaces, use followup_task with target set to the exact saved child ID and message set to its next task. Use send_message for that purpose only if its tool description says it starts a turn for an idle or restored agent, as in V3.');
          lines.push('- Send a follow-up only when there is work for that child. A queue-only send_message cannot reopen it.');
        }
        lines.push('- Required independent reviewers must start clean; never substitute the Leader/author for a required reviewer.');
      }
    } else {
      lines.push('- No saved agent is currently reopenable.');
      lines.push('- Required independent reviewers must start clean; never substitute the Leader/author for a required reviewer.');
    }
    lines.push(conductorGuidance);
    if (conductorGuidance && savedSubagents.length > 0 && (continuation === 'resume_agent' || continuation === 'followup_task')) {
      lines.push('- If native continuation fails, report the ID and reason.');
    }
    const warnings = [...new Map([...unavailableTargets, ...failedTargets].map((entry) => [entry.agentId, entry])).values()];
    if (warnings.length) {
      lines.push('- Reopen warnings:');
      lines.push(...warnings.slice(0, 8).map((entry) => `  - ${entry.agentId}${formatReopenMetadata(entry)}`));
      if (warnings.length > 8) lines.push(`  - ... ${warnings.length - 8} more warning(s) omitted from this compact SessionStart context.`);
    }
    return lines.join('\n');
  });
}

export function summarizeSubagentSession(
  state: SubagentTrackingState,
  sessionId: string,
  options: { now?: string | Date; activeWindowMs?: number } = {},
): SubagentSessionSummary | null {
  const normalized = normalizeSubagentTrackingState(state);
  const session = normalized.sessions[sessionId];
  if (!session) return null;

  const activeWindowMs = options.activeWindowMs ?? DEFAULT_SUBAGENT_ACTIVE_WINDOW_MS;
  const nowMs = typeof options.now === 'string' ? Date.parse(options.now) : options.now instanceof Date ? options.now.getTime() : Date.now();

  const allThreadIds = Object.keys(session.threads).sort();
  const allSubagentThreadIds = allThreadIds.filter((threadId) => isTrustedSubagentThread(session, threadId));
  const activeSubagentThreadIds = allSubagentThreadIds.filter((threadId) => {
    const thread = session.threads[threadId];
    return thread ? isSubagentThreadActive(thread, nowMs, activeWindowMs) : false;
  });
  const activeSubagentThreadIdSet = new Set(activeSubagentThreadIds);
  const savedSubagents = allSubagentThreadIds.map((threadId): SubagentResumeEntry => {
    const thread = session.threads[threadId]!;
    const role = thread.role ?? thread.mode;
    const laneId = thread.lane_id ?? thread.agent_nickname ?? role;
    return {
      agentId: thread.thread_id,
      threadId: thread.thread_id,
      ...(role ? { role } : {}),
      ...(laneId ? { laneId } : {}),
      ...(thread.scope ? { scope: thread.scope } : {}),
      ...(thread.agent_nickname ? { agentNickname: thread.agent_nickname } : {}),
      status: thread.status ?? (activeSubagentThreadIdSet.has(threadId) ? 'available' : 'closed'),
    };
  });

  return {
    sessionId,
    leaderThreadId: session.leader_thread_id,
    allThreadIds,
    allSubagentThreadIds,
    activeSubagentThreadIds,
    savedSubagents,
    updatedAt: session.updated_at,
  };
}

export function buildSubagentResumeLedger(
  state: SubagentTrackingState,
  sessionId: string,
  options: { now?: string | Date; activeWindowMs?: number } = {},
): SubagentResumeLedger | null {
  const summary = summarizeSubagentSession(state, sessionId, options);
  if (!summary) return null;

  const normalized = normalizeSubagentTrackingState(state);
  const session = normalized.sessions[sessionId];
  if (!session) return null;

  const savedSubagents = summary.savedSubagents.map((entry): SubagentLedgerEntry => {
    const thread = session.threads[entry.threadId];
    if (!thread) return { ...entry } as SubagentLedgerEntry;
    const computedStatus = thread.status ?? entry.status;
    return normalizeLedgerEntry(thread, computedStatus);
  });

  const resumeTargets = [...savedSubagents].sort(compareResumeEntries);
  const unavailableSubagents = savedSubagents.filter((entry) => entry.status === 'unavailable');

  return {
    ...summary,
    savedSubagents,
    resumeTargets,
    unavailableSubagents,
  };
}

export async function readSubagentSessionLedger(
  cwd: string,
  sessionId: string,
  options: { now?: string | Date; activeWindowMs?: number } = {},
): Promise<SubagentResumeLedger | null> {
  return buildSubagentResumeLedger(await readSubagentTrackingState(cwd), sessionId, options);
}

export function selectReusableSubagentEntry(
  entries: readonly SubagentLedgerEntry[],
  criteria: {
    role?: string;
    laneId?: string;
    scope?: string;
    agentNickname?: string;
  } = {},
): SubagentLedgerEntry | null {
  const normalizedRole = readOptionalTrimmedString(criteria.role);
  const normalizedLaneId = readOptionalTrimmedString(criteria.laneId);
  const normalizedScope = readOptionalTrimmedString(criteria.scope);
  const normalizedAgentNickname = readOptionalTrimmedString(criteria.agentNickname);

  const matchingEntries = entries.filter((entry) => {
    if (entry.status === 'unavailable') return false;
    if (normalizedRole && entry.role !== normalizedRole) return false;
    if (normalizedLaneId && entry.laneId !== normalizedLaneId) return false;
    if (normalizedScope && entry.scope !== normalizedScope) return false;
    if (normalizedAgentNickname && entry.agentNickname !== normalizedAgentNickname) return false;
    return true;
  });

  const scoredEntries = matchingEntries
    .map((entry, index) => {
      const statusRank = rankSubagentStatus(entry.status);
      let score = 0;
      if (entry.status === 'available') score += 100;
      else if (entry.status === 'closed') score += 60;
      else score -= 100;

      if (normalizedRole && entry.role === normalizedRole) score += 30;
      if (normalizedLaneId && entry.laneId === normalizedLaneId) score += 24;
      if (normalizedScope && entry.scope === normalizedScope) score += 18;
      if (normalizedAgentNickname && entry.agentNickname === normalizedAgentNickname) score += 12;
      if (entry.lastSeenAt) score += 6;
      if (entry.lastHandoffSummary) score += 4;

      return { entry, index, score, statusRank };
    })
    .sort((left, right) => {
      if (right.score !== left.score) return right.score - left.score;
      if (left.statusRank !== right.statusRank) return left.statusRank - right.statusRank;
      const leftActivity = compareOptionalTimestampDesc(left.entry.lastSeenAt, right.entry.lastSeenAt);
      if (leftActivity !== 0) return leftActivity;
      return left.index - right.index;
    });

  return scoredEntries[0]?.entry ?? null;
}

export async function readSubagentSessionSummary(
  cwd: string,
  sessionId: string,
  options: { now?: string | Date; activeWindowMs?: number } = {},
): Promise<SubagentSessionSummary | null> {
  return summarizeSubagentSession(await readSubagentTrackingState(cwd), sessionId, options);
}
