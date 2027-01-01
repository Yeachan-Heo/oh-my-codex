import { existsSync } from 'node:fs';
import { appendFile, mkdir, open, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative } from 'node:path';
import {
  isWritableStateScopeError,
  normalizeSessionId,
  resolveWritableStateScope,
  WRITABLE_STATE_SCOPE_ERRORS,
} from '../mcp/state-paths.js';
import type { ResolvedStateScope } from '../mcp/state-paths.js';
import {
  formatCodexGoalReconciliation,
  buildCompletedCodexGoalRemediation,
  isExplicitNullGoalReadback,
  parseCodexGoalSnapshot,
  reconcileCodexGoalSnapshot,
} from '../goal-workflows/codex-goal-snapshot.js';
import {
  LEADER_CONDUCTOR_COMPLETE_GUIDANCE,
  buildAutopilotUnsupportedNativeCapabilityGuidance,
  buildAutopilotUnsupportedNativeGuidance,
  buildRoleRoutingUnavailableCapabilityGuidance,
  buildRoleRoutingUnavailableGuidance,
  buildUnsupportedNativeCapabilityGuidance,
  buildUnsupportedNativeSubagentGuidance,
  type NativeSubagentSupportEvidence,
} from '../leader/contract.js';
import { readConductorConfig } from '../config/conductor.js';
import { resolveCodexHomeForLaunch } from '../cli/codex-home.js';
import { findGitLayout } from '../utils/git-layout.js';

export const ULTRAGOAL_DIR = '.omx/ultragoal';
export const ULTRAGOAL_BRIEF = 'brief.md';
export const ULTRAGOAL_GOALS = 'goals.json';
export const ULTRAGOAL_LEDGER = 'ledger.jsonl';
const ULTRAGOAL_MUTATION_LOCK = '.mutation.lock';

export type UltragoalWritableAuthority =
  | { kind: 'resolved'; source: ResolvedStateScope['source']; sessionId: string | undefined; stateDir: string }
  | { kind: 'no-pointer-compat' };

export type UltragoalStatus = 'pending' | 'in_progress' | 'complete' | 'failed' | 'review_blocked' | 'needs_user_decision';
export type UltragoalCodexGoalMode = 'aggregate' | 'per_story';
export type UltragoalSteeringStatus = 'superseded' | 'blocked';
export type UltragoalSteeringMutationKind =
  | 'add_subgoal'
  | 'split_subgoal'
  | 'reorder_pending'
  | 'revise_pending_wording'
  | 'annotate_ledger'
  | 'mark_blocked_superseded';
export type UltragoalSteeringSource = 'user_prompt_submit' | 'finding' | 'cli';

export const ULTRAGOAL_STEERING_MUTATION_KINDS: readonly UltragoalSteeringMutationKind[] = [
  'add_subgoal',
  'split_subgoal',
  'reorder_pending',
  'revise_pending_wording',
  'annotate_ledger',
  'mark_blocked_superseded',
];

export const ULTRAGOAL_STEERING_SOURCES: readonly UltragoalSteeringSource[] = [
  'user_prompt_submit',
  'finding',
  'cli',
];

export interface UltragoalSteeringInvariantResult {
  accepted: boolean;
  structuralInvariantAccepted: boolean;
  evidenceBackedNecessity: boolean;
  noEasierCompletion: boolean;
  rejectedReasons: string[];
  reasons?: string[];
}

export interface UltragoalSteeringChildGoal {
  title: string;
  objective: string;
  tokenBudget?: number;
}

export interface UltragoalSteeringAfterPayload {
  title?: string;
  objective?: string;
  pendingGoalIds?: string[];
  children?: UltragoalSteeringChildGoal[];
}

export interface UltragoalSteeringProposal {
  kind: UltragoalSteeringMutationKind;
  source: UltragoalSteeringSource;
  targetGoalId?: string;
  targetGoalIds?: string[];
  evidence: string;
  rationale: string;
  title?: string;
  objective?: string;
  childGoals?: UltragoalSteeringChildGoal[];
  revisedTitle?: string;
  revisedObjective?: string;
  pendingOrder?: string[];
  blockedReason?: string;
  after?: UltragoalSteeringAfterPayload;
  directiveText?: string;
  promptSignature?: string;
  idempotencyKey?: string;
  now?: Date;
}

export interface UltragoalSteeringAudit {
  kind: UltragoalSteeringMutationKind;
  source: UltragoalSteeringSource;
  targetGoalIds: string[];
  before?: unknown;
  after?: unknown;
  evidence: string;
  rationale: string;
  invariant: UltragoalSteeringInvariantResult;
  directiveText?: string;
  promptSignature?: string;
  idempotencyKey?: string;
  deduped?: boolean;
}

export interface SteerUltragoalResult {
  plan: UltragoalPlan;
  accepted: boolean;
  audit: UltragoalSteeringAudit;
  rejectedReasons: string[];
  deduped: boolean;
}



export interface UltragoalItem {
  id: string;
  title: string;
  objective: string;
  status: UltragoalStatus;
  tokenBudget?: number;
  attempt: number;
  createdAt: string;
  updatedAt: string;
  startedAt?: string;
  completedAt?: string;
  failedAt?: string;
  reviewBlockedAt?: string;
  evidence?: string;
  failureReason?: string;
  steeringStatus?: UltragoalSteeringStatus;
  supersededBy?: string[];
  supersedes?: string[];
  blockedReason?: string;
  blockerSignature?: string;
  blockerOccurrenceCount?: number;
  requiredExternalDecision?: string;
  nonRetriable?: boolean;
  steeringEvidence?: string;
  steeringRationale?: string;
  resolvesReviewBlockedGoalId?: string;
  reviewBlockerResolution?: {
    resolverGoalId: string;
    status: 'pending' | 'complete';
    resolvedAt?: string;
    evidence?: string;
  };
}

export interface UltragoalAggregateCompletion {
  status: 'complete';
  completedAt: string;
  evidence: string;
  codexGoal?: unknown;
}

export interface UltragoalArchitectureInvariantEvidence {
  invariant: string;
  source: string;
  status: 'proved';
  implementationEvidence: string;
  testEvidence: string;
  reviewEvidence: string;
  blockers?: never;
}


export interface UltragoalPlan {
  version: 1;
  createdAt: string;
  updatedAt: string;
  briefPath: string;
  goalsPath: string;
  ledgerPath: string;
  codexGoalMode?: UltragoalCodexGoalMode;
  tokenBudget?: number;
  codexObjective?: string;
  codexObjectiveAliases?: string[];
  statePathPrefix?: string;
  aggregateCompletion?: UltragoalAggregateCompletion;
  activeGoalId?: string;
  goals: UltragoalItem[];
}

export interface UltragoalLedgerEntry {
  ts: string;
  event:
    | 'plan_created'
    | 'goal_started'
    | 'goal_resumed'
    | 'goal_completed'
    | 'goal_blocked'
    | 'goal_failed'
    | 'goal_needs_user_decision'
    | 'goal_retried'
    | 'aggregate_completed'
    | 'aggregate_objective_migrated'
    | 'goal_added'
    | 'steering_accepted'
    | 'steering_rejected'
    | 'final_review_failed'
    | 'goal_review_blocked';
  goalId?: string;
  status?: UltragoalStatus;
  message?: string;
  codexGoal?: unknown;
  evidence?: string;
  qualityGate?: UltragoalQualityGate;
  steering?: UltragoalSteeringAudit;
  before?: unknown;
  after?: unknown;
  mutationKind?: UltragoalSteeringMutationKind;
  idempotencyKey?: string;
  blockerSignature?: string;
  blockerOccurrenceCount?: number;
  requiredExternalDecision?: string;
}

export interface CreateUltragoalOptions {
  brief: string;
  goals?: Array<{ title?: string; objective: string; tokenBudget?: number }>;
  codexGoalMode?: UltragoalCodexGoalMode;
  tokenBudget?: number;
  now?: Date;
  force?: boolean;
}

export interface StartNextOptions {
  now?: Date;
  retryFailed?: boolean;
  ensureCodexGoalToolCapability?: () => Promise<void>;
}

export interface CheckpointOptions {
  goalId: string;
  status: Extract<UltragoalStatus, 'complete' | 'failed'> | 'blocked';
  evidence?: string;
  codexGoal?: unknown;
  qualityGate?: unknown;
  strict?: boolean;
  allowActiveFinalCodexGoal?: boolean;
  now?: Date;
}

export interface AddUltragoalGoalOptions {
  title: string;
  objective: string;
  evidence?: string;
  tokenBudget?: number;
  now?: Date;
}

export interface RecordFinalReviewBlockersOptions extends AddUltragoalGoalOptions {
  goalId: string;
  codexGoal?: unknown;
}

export interface CodexGoalInstructionOptions {
  cwd?: string;
  nativeSubagentSupport?: NativeSubagentSupportEvidence;
  autopilotSupervised?: boolean;
  capacityBlocked?: boolean;
}

export interface UltragoalQualityGate {
  aiSlopCleaner: {
    status: 'passed';
    evidence: string;
  };
  verification: {
    status: 'passed';
    commands: string[];
    evidence: string;
  };
  codeReview: {
    recommendation: 'APPROVE';
    architectStatus: 'CLEAR';
    evidence: string;
    independentReview: {
      codeReviewer: {
        agentRole: 'code-reviewer';
        evidence: string;
      };
      architect: {
        agentRole: 'architect';
        evidence: string;
      };
    };
  };
  architectureInvariantGate: {
    status: 'passed';
    sourceArtifacts: string[];
    invariants: UltragoalArchitectureInvariantEvidence[];
    evidence: string;
  };

}

export class UltragoalError extends Error {}

function iso(now = new Date()): string {
  return now.toISOString();
}

export function ultragoalDir(cwd: string): string {
  return join(cwd, ULTRAGOAL_DIR);
}

export function ultragoalBriefPath(cwd: string): string {
  return join(ultragoalDir(cwd), ULTRAGOAL_BRIEF);
}

export function ultragoalGoalsPath(cwd: string): string {
  return join(ultragoalDir(cwd), ULTRAGOAL_GOALS);
}

export function ultragoalLedgerPath(cwd: string): string {
  return join(ultragoalDir(cwd), ULTRAGOAL_LEDGER);
}

function repoRelative(cwd: string, path: string): string {
  return relative(cwd, path).split('\\').join('/');
}

/**
 * Repo-root-relative prefix for the Ultragoal state directory selected by `cwd`.
 *
 * Returns `''` for repository-root launches and for any cwd we cannot bind to a
 * git worktree root, so root-level behavior stays byte-identical to a plain
 * `.omx/ultragoal` reference.
 */
export function ultragoalStatePathPrefix(cwd: string): string {
  const worktreeRoot = findGitLayout(cwd)?.worktreeRoot;
  if (!worktreeRoot) return '';
  const prefix = repoRelative(worktreeRoot, cwd);
  if (!prefix || prefix.startsWith('../') || prefix === '..' || isAbsolute(prefix)) return '';
  return prefix;
}

function prefixedStatePath(prefix: string, artifact: string): string {
  return `${prefix ? `${prefix}/` : ''}${ULTRAGOAL_DIR}/${artifact}`;
}

function cleanLine(line: string): string {
  return line.replace(/^\s*(?:[-*+]\s+|\d+[.)]\s+)/, '').trim();
}

interface MarkdownListItem {
  lineIndex: number;
  indent: number;
  text: string;
  section?: string;
}

function lineIndentWidth(line: string): number {
  return (line.match(/^(\s*)/)?.[1] ?? '').replace(/\t/g, '  ').length;
}

function normalizeSectionLabel(value: string): string | undefined {
  if (/^\s*(?:[-*+]\s+|\d+[.)]\s+)/.test(value)) return undefined;
  const atx = /^#{1,6}\s+(.+?)\s*#*\s*$/.exec(value)?.[1];
  const plain = /^([^\s].{1,100}):\s*$/.exec(value)?.[1];
  return (atx ?? plain)?.replace(/[`*_~]/g, '').replace(/:$/, '').trim().toLowerCase();
}

function normalizeIndentedAtxStorySectionLabel(value: string): string | undefined {
  const atx = /^\s{1,3}#{1,6}\s+(.+?)\s*#*\s*$/.exec(value)?.[1]
    ?.replace(/[`*_~]/g, '')
    .replace(/:$/, '')
    .trim()
    .toLowerCase();
  return sectionLooksStory(atx) ? atx : undefined;
}

const MAX_IMPLICIT_MARKDOWN_GOALS = 20;

function sectionLooksPlanReview(section: string | undefined): boolean {
  return /^(?:review(?:\s+artifact)?|review\s+findings?|findings?|verdict|status|consensus(?:\s+status)?|decision\s+log|approval(?:\s+status)?|implementation\s+notes?|handoff|context|background|summary|scope)$/.test(section ?? '');
}

function sectionLooksNonStory(section: string | undefined): boolean {
  return /^(?:acceptance\s+criteria|verification(?:\s+checklist)?|validation(?:\s+checklist)?|checklist|evidence|constraints?|risks?|immediate\s+next\s+actions?|next\s+actions?|follow-?ups?|notes?)$/.test(section ?? '') || sectionLooksPlanReview(section);
}

function sectionLooksStory(section: string | undefined): boolean {
  return /^(?:story|stories|goals?|milestones?|p\d+)$/.test(section ?? '');
}

function parseMarkdownListItems(lines: readonly string[]): MarkdownListItem[] {
  const items: MarkdownListItem[] = [];
  let section: string | undefined;
  let resetNonStorySection = false;
  let afterBlank = false;
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const line = lines[lineIndex] ?? '';
    if (!line.trim()) {
      resetNonStorySection ||= sectionLooksNonStory(section);
      afterBlank = true;
      continue;
    }
    const nextSection = normalizeSectionLabel(line)
      ?? (afterBlank ? normalizeIndentedAtxStorySectionLabel(line) : undefined);
    if (nextSection) {
      section = nextSection;
      resetNonStorySection = false;
    }
    afterBlank = false;
    const match = /^(\s*)([-*+]|\d+[.)])\s+(.+)$/.exec(line);
    if (!match) continue;
    const indent = match[1].replace(/\t/g, '  ').length;
    if (resetNonStorySection && indent === 0) section = undefined;
    resetNonStorySection = false;
    const text = cleanLine(line);
    if (!text || text.length > 1200) continue;
    items.push({ lineIndex, indent, text, section });
  }
  return items;
}

function selectedItemObjective(parent: MarkdownListItem, lines: readonly string[], nextParentLineIndex?: number): string {
  const parts = [parent.text];
  for (let lineIndex = parent.lineIndex + 1; lineIndex < (nextParentLineIndex ?? lines.length); lineIndex += 1) {
    const line = lines[lineIndex] ?? '';
    const indent = lineIndentWidth(line);
    if (indent <= parent.indent && sectionLooksNonStory(normalizeSectionLabel(line))) break;
    if (/^\s*(?:[-*+]\s+|\d+[.)]\s+)/.test(line) && indent <= parent.indent) break;
    if (indent <= parent.indent || !line.trim()) continue;
    const nested = cleanLine(line);
    if (nested && nested.length <= 1200) parts.push(nested);
  }
  return parts.join('\n');
}

function topLevelStoryItems(items: readonly MarkdownListItem[]): MarkdownListItem[] {
  const storyItems = items.filter((item) => !sectionLooksNonStory(item.section));
  if (storyItems.length === 0) return [];
  const storySectionItems = storyItems.filter((item) => sectionLooksStory(item.section));
  const candidates = storySectionItems.length > 0 ? storySectionItems : storyItems;
  const minIndent = Math.min(...candidates.map((item) => item.indent));
  return candidates.filter((item) => item.indent === minIndent);
}

function hasExplicitStorySection(items: readonly MarkdownListItem[]): boolean {
  return items.some((item) => sectionLooksStory(item.section));
}

function briefLooksPlanLikeHandoff(lines: readonly string[]): boolean {
  return lines.some((line) => {
    const label = normalizeSectionLabel(line);
    if (sectionLooksPlanReview(label)) return true;
    return /\b(?:RALPLAN|G\d{3,}\s+(?:verdict|review|status)|review\s+artifact|consensus\s+status|planner\s+consensus|critic\s+review|architect\s+review)\b/i.test(line);
  });
}

function assertSafeImplicitMarkdownGoalCount(brief: string, parsedItems: readonly MarkdownListItem[], parentItems: readonly MarkdownListItem[]): void {
  if (hasExplicitStorySection(parsedItems)) return;
  if (parentItems.length <= MAX_IMPLICIT_MARKDOWN_GOALS) return;
  const sourceKind = briefLooksPlanLikeHandoff(brief.split(/\r?\n/)) ? 'plan/review handoff markdown' : 'broad markdown';
  throw new UltragoalError(`Refusing to derive ${parentItems.length} implicit ultragoal goals from ${sourceKind}. Pass compact executable stories with repeated --goal "Title::Objective" entries, or rewrite the brief with an explicit ### Stories/### Goals section containing no more than ${MAX_IMPLICIT_MARKDOWN_GOALS} parent stories.`);
}

function normalizeObjective(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

const OBJECTIVE_MAPPING_STOP_WORDS = new Set([
  'about',
  'active',
  'aggregate',
  'audit',
  'brief',
  'build',
  'clean',
  'codex',
  'complete',
  'completed',
  'different',
  'evidence',
  'fix',
  'goal',
  'goals',
  'implementation',
  'json',
  'ledger',
  'omx',
  'plan',
  'planned',
  'reconcile',
  'task',
  'tests',
  'ultragoal',
  'unrelated',
  'validation',
  'work',
]);

function objectiveMappingTokens(value: string): Set<string> {
  const tokens = new Set<string>();
  for (const token of value.toLowerCase().match(/[a-z0-9]+/g) ?? []) {
    if (token.length < 5) continue;
    if (OBJECTIVE_MAPPING_STOP_WORDS.has(token)) continue;
    tokens.add(token);
  }
  return tokens;
}

function objectivesHaveConservativeSpecificTokenOverlap(actual: string, brief: string): boolean {
  const actualTokens = objectiveMappingTokens(actual);
  const briefTokens = objectiveMappingTokens(brief);
  if (actualTokens.size < 4 || briefTokens.size < 4) return false;
  const shared = [...actualTokens].filter((token) => briefTokens.has(token)).length;
  const smallerSpecificSetSize = Math.min(actualTokens.size, briefTokens.size);
  return shared >= 4 && shared / smallerSpecificSetSize >= 0.6;
}

function normalizeBlockerEvidence(value: string | undefined): string {
  return (value ?? '')
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/[`"'()[\]{}:,;]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

interface ExternalAuthorizationBlocker {
  signature: string;
  requiredDecision: string;
}

function classifyExternalAuthorizationBlocker(evidence: string | undefined): ExternalAuthorizationBlocker | null {
  const normalized = normalizeBlockerEvidence(evidence);
  if (!normalized) return null;

  const mentionsAuthorization = /\b(auth|authorization|credential|credentials|token|permission|permissions|scope|scopes|access|unauthorized|forbidden|401|403)\b/.test(normalized);
  const mentionsMissingAuthority = /\b(unset|missing|required|requires|without|omit|omits|not set|not available|no read packages|read packages)\b/.test(normalized);
  if (!mentionsAuthorization || !mentionsMissingAuthority) return null;

  const mentionsGhcr = /\b(ghcr|github container registry|read packages|imagepullsecret|package api|anonymous image|container image)\b/.test(normalized);
  if (mentionsGhcr) {
    const has401 = /\b(401|unauthorized|anonymous pull|authentication required)\b/.test(normalized);
    const has403 = /\b(403|forbidden|read packages|package api)\b/.test(normalized);
    const status = [has401 ? 'HTTP_401_ANONYMOUS' : null, has403 ? 'HTTP_403_NO_READ_PACKAGES' : null]
      .filter((part): part is string => Boolean(part))
      .join('+') || 'AUTHORIZATION_REQUIRED';
    return {
      signature: `GHCR_PULL_ACCESS:${status}:GHCR_VISIBILITY_OR_CREDENTIAL_REQUIRED`,
      requiredDecision: 'make the GHCR package public, or provide/authorize a least-privilege read:packages credential and imagePullSecret/SOPS path',
    };
  }

  return {
    signature: 'EXTERNAL_AUTHORIZATION_REQUIRED',
    requiredDecision: 'provide the missing external authorization/credential, or explicitly choose a different unblock path',
  };
}

function sameBlockerOccurrences(entries: readonly UltragoalLedgerEntry[], goalId: string, signature: string): number {
  return entries.filter((entry) => (
    entry.goalId === goalId
    && (entry.event === 'goal_failed' || entry.event === 'goal_needs_user_decision')
    && entry.blockerSignature === signature
  )).length;
}

function clearGoalBlockerFields(goal: UltragoalItem): void {
  goal.blockedReason = undefined;
  goal.blockerSignature = undefined;
  goal.blockerOccurrenceCount = undefined;
  goal.requiredExternalDecision = undefined;
  goal.nonRetriable = undefined;
}


function textMentionsUltragoalPlanArtifact(value: string | undefined): boolean {
  const normalized = (value ?? '').toLowerCase();
  return normalized.includes(ULTRAGOAL_DIR.toLowerCase())
    || normalized.includes(ULTRAGOAL_GOALS.toLowerCase())
    || normalized.includes(ULTRAGOAL_LEDGER.toLowerCase());
}

function textMentionsGoalId(value: string | undefined, goalId: string): boolean {
  return (value ?? '').toLowerCase().includes(goalId.toLowerCase());
}

function textHasCompletionValidationEvidence(value: string | undefined): boolean {
  const normalized = (value ?? '').toLowerCase();
  const hasImplementationCompletion = /\b(?:planned work|implementation|deliverables?|scope|task|work)\b/.test(normalized)
    && /\b(?:done|complete|completed|finished|shipped)\b/.test(normalized);
  const hasValidation = /\b(?:validation|verification|tests?|build|lint|review|quality gate|code-review)\b/.test(normalized)
    && /\b(?:passed|complete|completed|clean|green|approve|approved|clear)\b/.test(normalized);
  return hasImplementationCompletion && hasValidation;
}

async function snapshotObjectiveMapsToUltragoalPlan(cwd: string, snapshotObjective: string): Promise<boolean> {
  const actual = normalizeObjective(snapshotObjective).toLowerCase();
  if (actual.length < 24) return false;
  try {
    const brief = normalizeObjective(await readFile(ultragoalBriefPath(cwd), 'utf-8')).toLowerCase();
    if (!brief || brief.length < 24) return false;
    return brief.includes(actual) || actual.includes(brief) || objectivesHaveConservativeSpecificTokenOverlap(actual, brief);
  } catch {
    return false;
  }
}

function isActiveGoal(plan: UltragoalPlan, goal: UltragoalItem): boolean {
  return goal.status === 'in_progress' && plan.activeGoalId === goal.id && isScheduleEligible(goal);
}

// Walk each reciprocal chain from its leaf. Only per-story plans can
// accumulate completed chains before starting another independent review.
function reviewAncestors(plan: UltragoalPlan): UltragoalItem[] | null {
  const byId = new Map(plan.goals.map(goal => [goal.id, goal]));
  if (byId.size !== plan.goals.length) return null;
  const linked = plan.goals.filter(goal => goal.status === 'review_blocked'
    || goal.reviewBlockerResolution !== undefined || goal.resolvesReviewBlockedGoalId !== undefined);
  const leaves = linked.filter(goal => goal.reviewBlockerResolution === undefined);
  if (codexGoalMode(plan) === 'aggregate' && leaves.length > 1) return null;

  const visited = new Set<string>();
  const pending: UltragoalItem[] = [];
  for (const leaf of leaves) {
    if (!leaf.resolvesReviewBlockedGoalId || leaf.status === 'review_blocked' || !isScheduleEligible(leaf)) return null;
    const complete = leaf.status === 'complete';
    if (complete && codexGoalMode(plan) === 'aggregate' && !plan.aggregateCompletion) return null;
    if (!complete && pending.length) return null;
    visited.add(leaf.id);
    let child = leaf;
    while (child.resolvesReviewBlockedGoalId !== undefined) {
      const parent = byId.get(child.resolvesReviewBlockedGoalId);
      if (!parent || visited.has(parent.id) || !isScheduleEligible(parent)
        || parent.reviewBlockerResolution?.resolverGoalId !== child.id) return null;
      if (complete) {
        if (parent.reviewBlockerResolution.status !== 'complete' || !isResolvedStatus(parent.status)) return null;
      } else {
        if (parent.status !== 'review_blocked' || parent.reviewBlockerResolution.status !== 'pending') return null;
        pending.push(parent);
      }
      visited.add(parent.id);
      child = parent;
    }
  }
  // An unvisited claim indicates a cycle, an extra parent or a broken link.
  return visited.size === linked.length ? pending : null;
}

async function canReconcileCompletedTaskScopedAggregateSnapshot(
  cwd: string,
  plan: UltragoalPlan,
  goal: UltragoalItem,
  snapshotObjective: string,
  evidence: string | undefined,
): Promise<boolean> {
  if (codexGoalMode(plan) !== 'aggregate') return false;
  if (goal.status !== 'in_progress' || plan.activeGoalId !== goal.id) return false;
  if (!textMentionsUltragoalPlanArtifact(evidence)) return false;
  if (!textMentionsGoalId(evidence, goal.id)) return false;
  if (!textHasCompletionValidationEvidence(evidence)) return false;
  return snapshotObjectiveMapsToUltragoalPlan(cwd, snapshotObjective);
}


function buildCompletedLegacyGoalRemediation(goal: UltragoalItem): string {
  return [
    'If get_goal returns a different completed legacy/thread objective, do not repeat --status complete in this thread.',
    `Record a non-terminal blocker with: omx ultragoal checkpoint --goal-id ${goal.id} --status blocked --evidence "<completed legacy Codex goal blocks create_goal in this thread>" --codex-goal-json "<different completed get_goal JSON or path>".`,
    'Then continue only from a Codex goal context with no active/completed conflicting goal, in the same repo/worktree, and create the intended goal there.',
  ].join(' ');
}

function buildUnavailableCodexGoalRemediation(
  goal: UltragoalItem,
  reason: 'db_schema_context_error' | 'tool_unavailable',
): string {
  const detail = reason === 'tool_unavailable'
    ? {
      failure: 'the native get_goal tool is missing from the Codex tool catalog',
      evidence: '<get_goal unavailable because the native tool catalog does not expose get_goal; completion is not verified>',
    }
    : {
      failure: 'a Codex DB/schema/context error, such as "no such table: thread_goals"',
      evidence: '<get_goal unavailable due to Codex DB/schema/context error; safe recovery requires a working Codex goal context>',
    };
  return [
    `If get_goal itself is unavailable due to ${detail.failure}, do not repeat --status complete or mark the Codex goal complete from shell state.`,
    `Record an auditable non-terminal blocker with: omx ultragoal checkpoint --goal-id ${goal.id} --status blocked --evidence "${detail.evidence}" --codex-goal-json "<unavailable get_goal error JSON or path>".`,
    'Then continue from a Codex goal context where get_goal works and strict completion reconciliation can be proven.',
  ].join(' ');
}

function evidenceDescribesCompletedAggregateMicrogoalLoop(evidence: string | undefined): boolean {
  const normalized = normalizeObjective(evidence ?? '').toLowerCase();
  return normalized.includes('aggregate codex goal')
    && /\bcomplete(?:d)?\b/.test(normalized)
    && normalized.includes('microgoal')
    && /\b(?:unreconcilable|mismatch|loop|already complete|already completed|blocks?)\b/.test(normalized);
}

function isSafeCompletedAggregateBlockerSnapshot(
  plan: UltragoalPlan,
  goal: UltragoalItem,
  snapshot: ReturnType<typeof parseCodexGoalSnapshot>,
  evidence: string | undefined,
): boolean {
  if (codexGoalMode(plan) !== 'aggregate') return false;
  if (goal.status !== 'in_progress' || plan.activeGoalId !== goal.id) return false;
  if (snapshot?.status !== 'complete' || !snapshot.objective) return false;
  if (!evidenceDescribesCompletedAggregateMicrogoalLoop(evidence)) return false;
  const actual = normalizeObjective(snapshot.objective);
  return [expectedCodexObjective(plan, goal), ...compatibleCodexObjectives(plan)]
    .some((objective) => normalizeObjective(objective) === actual);
}

function codexGoalMode(plan: UltragoalPlan): UltragoalCodexGoalMode {
  return plan.codexGoalMode ?? 'per_story';
}

function isResolvedStatus(status: UltragoalStatus): boolean {
  return status === 'complete' || status === 'review_blocked';
}

export const ULTRAGOAL_AGGREGATE_CODEX_OBJECTIVE = buildAggregateCodexObjective('');

function buildAggregateCodexObjective(statePathPrefix: string): string {
  return `Complete the durable ultragoal plan in ${prefixedStatePath(statePathPrefix, ULTRAGOAL_GOALS)}, including later accepted/appended stories, under the original brief constraints; use ${prefixedStatePath(statePathPrefix, ULTRAGOAL_LEDGER)} as the audit trail.`;
}

function aggregateCodexObjective(statePathPrefix: string): string {
  const objective = buildAggregateCodexObjective(statePathPrefix);
  if (objective.length <= 4000) return objective;
  throw new UltragoalError('Generated aggregate Codex objective exceeds the 4,000 character goal limit.');
}

function isLegacyEnumeratedAggregateObjective(objective: string | undefined): boolean {
  if (!objective) return false;
  return (
    objective.startsWith(`Complete all ultragoal stories in ${ULTRAGOAL_DIR}/${ULTRAGOAL_GOALS}: `)
    || objective === `Complete all ultragoal stories listed in ${ULTRAGOAL_DIR}/${ULTRAGOAL_GOALS}. Use ${ULTRAGOAL_DIR}/${ULTRAGOAL_LEDGER} as the durable audit trail.`
  );
}

function compatibleCodexObjectives(plan: UltragoalPlan): string[] {
  return (plan.codexObjectiveAliases ?? [])
    .filter((objective) => isLegacyEnumeratedAggregateObjective(objective)
      || objective === ULTRAGOAL_AGGREGATE_CODEX_OBJECTIVE);
}

function expectedCodexObjective(plan: UltragoalPlan, goal: UltragoalItem): string {
  return codexGoalMode(plan) === 'aggregate'
    ? (plan.codexObjective ?? aggregateCodexObjective(plan.statePathPrefix ?? ''))
    : goal.objective;
}

function isSupersededResolved(goal: UltragoalItem, plan: UltragoalPlan): boolean {
  if (goal.steeringStatus !== 'superseded') return false;
  const replacements = goal.supersededBy ?? [];
  if (replacements.length === 0) return false;
  return replacements.every((id) => {
    const replacement = plan.goals.find((candidate) => candidate.id === id);
    return replacement !== undefined && isResolvedStatus(replacement.status);
  });
}

function isCompletionBlocking(goal: UltragoalItem, plan: UltragoalPlan): boolean {
  if (goal.steeringStatus === 'superseded') return !isSupersededResolved(goal, plan);
  if (goal.steeringStatus === 'blocked') return true;
  return !isResolvedStatus(goal.status);
}

function isCompletionBlockingForFinalCandidate(candidate: UltragoalItem, finalCandidate: UltragoalItem, plan: UltragoalPlan): boolean {
  if (candidate.id === finalCandidate.id) return false;
  if (candidate.steeringStatus === 'superseded') {
    const replacements = candidate.supersededBy ?? [];
    if (replacements.length === 0) return true;
    return !replacements.every((id) => {
      if (id === finalCandidate.id) return true;
      const replacement = plan.goals.find((goal) => goal.id === id);
      return replacement !== undefined && isResolvedStatus(replacement.status);
    });
  }
  return isCompletionBlocking(candidate, plan);
}

function isScheduleEligible(goal: UltragoalItem): boolean {
  return goal.steeringStatus !== 'superseded' && goal.steeringStatus !== 'blocked';
}

function hasNoOtherWork(plan: UltragoalPlan, goal: UltragoalItem): boolean {
  return plan.goals.every(candidate => !isCompletionBlockingForFinalCandidate(candidate, goal, plan));
}

export function isFinalRunCompletionCandidate(plan: UltragoalPlan, goal: UltragoalItem): boolean {
  return isActiveGoal(plan, goal) && reviewAncestors(plan) !== null
    && hasNoOtherWork(plan, goal);
}

export function isUltragoalDone(plan: UltragoalPlan): boolean {
  if (reviewAncestors(plan)?.length !== 0) return false;
  if (codexGoalMode(plan) === 'aggregate') return plan.aggregateCompletion?.status === 'complete';
  if (plan.goals.length === 0) return true;
  if (plan.goals.some((goal) => isCompletionBlocking(goal, plan))) return false;
  const latestNonReviewBlocked = [...plan.goals].reverse().find((goal) => goal.status !== 'review_blocked' && goal.steeringStatus !== 'superseded');
  return latestNonReviewBlocked?.status === 'complete';
}

function titleFromObjective(objective: string, fallback: string): string {
  const firstLine = objective.split(/\r?\n/).map((line) => line.trim()).find(Boolean) ?? fallback;
  return firstLine.length > 72 ? `${firstLine.slice(0, 69).trimEnd()}...` : firstLine;
}

export function deriveGoalCandidates(brief: string): Array<{ title: string; objective: string }> {
  const lines = brief.split(/\r?\n/);
  const parsedItems = parseMarkdownListItems(lines);
  const parentItems = topLevelStoryItems(parsedItems);
  assertSafeImplicitMarkdownGoalCount(brief, parsedItems, parentItems);
  const listGoals = parentItems
    .map((item, index) => selectedItemObjective(item, lines, parentItems[index + 1]?.lineIndex))
    .filter((objective, index, all) => all.findIndex((candidate) => candidate === objective) === index);
  const bulletGoals = (listGoals.length > 0 || parsedItems.length > 0 ? listGoals : lines
    .map((line) => ({ original: line, cleaned: cleanLine(line) }))
    .filter(({ cleaned }) => cleaned.length > 0 && cleaned.length <= 1200)
    .filter(({ original, cleaned }, index, all) => (
      /^\s*(?:[-*+]\s+|\d+[.)]\s+)/.test(original)
      && all.findIndex((candidate) => candidate.cleaned === cleaned) === index
    ))
    .map(({ cleaned }) => cleaned));

  const objectives = bulletGoals.length > 0
    ? bulletGoals
    : parsedItems.length > 0
      ? [brief.trim() || 'Complete the requested project objective.']
      : brief
        .split(/\n\s*\n/)
        .map((paragraph) => paragraph.trim())
        .filter((paragraph) => paragraph.length > 0 && !paragraph.startsWith('#'));

  const selected = objectives.length > 0 ? objectives : [brief.trim() || 'Complete the requested project objective.'];
  return selected.map((objective, index) => ({
    title: titleFromObjective(objective, `Goal ${index + 1}`),
    objective,
  }));
}

function normalizeGoalId(title: string, index: number): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 36)
    .replace(/-+$/g, '');
  return `G${String(index + 1).padStart(3, '0')}${slug ? `-${slug}` : ''}`;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Mutation entry and post-lock acquisition each perform a point-in-time
 * writable-authority check. A SessionStart publication can still occur after
 * the second check and before a filesystem write; unrelated resolver failures
 * propagate and block the mutation.
 */
export async function assertUltragoalWritableLifecycleAuthority(
  cwd: string,
  options: { allowUnboundEnvironment?: boolean } = {},
): Promise<UltragoalWritableAuthority> {
  try {
    const suppliedEnvironmentSessionId = process.env.OMX_SESSION_ID?.trim();
    const scope = await resolveWritableStateScope(cwd);
    if (
      options.allowUnboundEnvironment === false
      && suppliedEnvironmentSessionId
      && !normalizeSessionId(suppliedEnvironmentSessionId)
    ) {
      throw new Error(WRITABLE_STATE_SCOPE_ERRORS.unboundEnvironment);
    }
    return {
      kind: 'resolved',
      source: scope.source,
      sessionId: scope.sessionId,
      stateDir: scope.stateDir,
    };
  } catch (error) {
    // Existing-plan mutators keep the documented unbound compatibility path.
    // Bootstrap callers opt out so failed state activation cannot create a new durable plan.
    if (
      isWritableStateScopeError(error, 'unboundEnvironment')
      && options.allowUnboundEnvironment !== false
    ) {
      return { kind: 'no-pointer-compat' };
    }
    if (
      isWritableStateScopeError(error, 'unusableSession')
      || isWritableStateScopeError(error, 'unboundEnvironment')
      || isWritableStateScopeError(error, 'sessionBindingMismatch')
    ) {
      const recovery = error.code === 'sessionBindingMismatch'
        ? 'Restore the state root used by the OMX launcher (for example export OMX_ROOT from the launcher environment) or attach to the recorded owner session, then retry; the selected session pointer was preserved. See docs/troubleshooting.md (session pointer recovery).'
        : 'Restore the authoritative session binding so OMX_SESSION_ID matches the current session.json before retrying; see docs/troubleshooting.md (stale session pointer recovery).';
      throw new UltragoalError(
        `Refusing a durable ultragoal mutation before writable lifecycle authority is restored: ${error.message} ${recovery}`,
      );
    }
    throw error;
  }
}

function writableAuthorityEquals(
  beforeLock: UltragoalWritableAuthority,
  afterLock: UltragoalWritableAuthority,
): boolean {
  if (beforeLock.kind !== afterLock.kind) return false;
  if (beforeLock.kind === 'no-pointer-compat') return true;
  const resolvedAfterLock = afterLock as Extract<UltragoalWritableAuthority, { kind: 'resolved' }>;
  return beforeLock.source === resolvedAfterLock.source
    && beforeLock.sessionId === resolvedAfterLock.sessionId
    && beforeLock.stateDir === resolvedAfterLock.stateDir;
}

function describeWritableAuthority(authority: UltragoalWritableAuthority): string {
  return authority.kind === 'no-pointer-compat'
    ? 'no-pointer-compat'
    : `resolved(source=${authority.source}, sessionId=${authority.sessionId ?? 'undefined'}, stateDir=${authority.stateDir})`;
}

async function withUltragoalMutationLock<T>(
  cwd: string,
  operation: () => Promise<T>,
  options: { allowUnboundEnvironment?: boolean } = {},
): Promise<T> {
  const beforeLock = await assertUltragoalWritableLifecycleAuthority(cwd, options);
  await mkdir(ultragoalDir(cwd), { recursive: true });
  const lockPath = join(ultragoalDir(cwd), ULTRAGOAL_MUTATION_LOCK);
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  for (let attempt = 0; attempt < 100; attempt += 1) {
    try {
      handle = await open(lockPath, 'wx');
      await handle.writeFile(JSON.stringify({ pid: process.pid, createdAt: iso() }));
      break;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'EEXIST') throw error;
      await sleep(Math.min(25 + attempt * 5, 250));
    }
  }
  if (!handle) {
    throw new UltragoalError(`Timed out waiting for ultragoal mutation lock at ${repoRelative(cwd, lockPath)}.`);
  }
  try {
    // The post-lock comparison addresses pointer changes while waiting for this
    // lock only. A SessionStart publication can still land after it and before
    // the operation's filesystem writes.
    const afterLock = await assertUltragoalWritableLifecycleAuthority(cwd, options);
    if (!writableAuthorityEquals(beforeLock, afterLock)) {
      throw new UltragoalError(
        `Refusing durable ultragoal mutation after writable lifecycle authority drift while waiting for the mutation lock: before lock ${describeWritableAuthority(beforeLock)}; after lock ${describeWritableAuthority(afterLock)}.`,
      );
    }
    return await operation();
  } finally {
    await handle.close().catch(() => undefined);
    await rm(lockPath, { force: true }).catch(() => undefined);
  }
}

async function appendLedger(cwd: string, entry: UltragoalLedgerEntry): Promise<void> {
  await mkdir(ultragoalDir(cwd), { recursive: true });
  const path = ultragoalLedgerPath(cwd);
  await appendFile(path, `${JSON.stringify(entry)}\n`);
}

/** Pure plan read: no durable writes, no migration. */
async function readUltragoalPlanFile(cwd: string): Promise<UltragoalPlan> {
  const path = ultragoalGoalsPath(cwd);
  let raw: string;
  try {
    raw = await readFile(path, 'utf-8');
  } catch {
    throw new UltragoalError(`No ultragoal plan found at ${repoRelative(cwd, path)}. Run \`omx ultragoal create-goals ...\` first.`);
  }
  const parsed = JSON.parse(raw) as UltragoalPlan;
  if (parsed.version !== 1 || !Array.isArray(parsed.goals)) {
    throw new UltragoalError(`Invalid ultragoal plan at ${repoRelative(cwd, path)}.`);
  }
  return parsed;
}

/**
 * Pure, lock-free plan read for read-only surfaces such as
 * `omx ultragoal status`: never migrates, never writes, and is therefore safe
 * for Team workers. Durable legacy migration only happens through
 * readUltragoalPlan or the mutators, under the mutation lock and authority gate.
 */
export async function readUltragoalPlanSnapshot(cwd: string): Promise<UltragoalPlan> {
  return readUltragoalPlanFile(cwd);
}

function requiresCanonicalStatePathMigration(plan: UltragoalPlan, statePathPrefix: string): boolean {
  return statePathPrefix !== '' && plan.codexObjective === ULTRAGOAL_AGGREGATE_CODEX_OBJECTIVE;
}

function requiresAggregateObjectiveMigration(plan: UltragoalPlan, statePathPrefix: string): boolean {
  if (codexGoalMode(plan) !== 'aggregate') return false;
  return isLegacyEnumeratedAggregateObjective(plan.codexObjective)
    || requiresCanonicalStatePathMigration(plan, statePathPrefix);
}

// Apply the canonical objective in memory so rejected proofs never migrate files.
function prepareObjectiveMigration(cwd: string, parsed: UltragoalPlan): UltragoalLedgerEntry | undefined {
  const statePathPrefix = ultragoalStatePathPrefix(cwd);
  if (!requiresAggregateObjectiveMigration(parsed, statePathPrefix)) return;
  const canonicalStatePathMigration = requiresCanonicalStatePathMigration(parsed, statePathPrefix);
  const previousObjective = parsed.codexObjective;
  const now = iso();
  parsed.codexObjective = aggregateCodexObjective(statePathPrefix);
  parsed.statePathPrefix = statePathPrefix === '' ? undefined : statePathPrefix;
  parsed.codexObjectiveAliases = Array.from(new Set([...(parsed.codexObjectiveAliases ?? []), previousObjective].filter((value): value is string => typeof value === 'string' && value.length > 0)));
  parsed.updatedAt = now;
  return {
    ts: now,
    event: 'aggregate_objective_migrated',
    message: canonicalStatePathMigration
      ? 'Migrated the cwd-relative aggregate Codex objective to canonical repo-root-relative state paths.'
      : 'Migrated legacy enumerated aggregate Codex objective to the stable pointer objective.',
    before: { codexObjective: previousObjective },
    after: { codexObjective: parsed.codexObjective },
  };
}

async function migrateAggregateObjectiveUnderLock(cwd: string, parsed: UltragoalPlan): Promise<UltragoalPlan> {
  const migration = prepareObjectiveMigration(cwd, parsed);
  if (migration) {
    await writePlan(cwd, parsed);
    await appendLedger(cwd, migration);
  }
  return parsed;
}

/** Locked plan read for mutators that already hold the mutation lock. */
async function readUltragoalPlanUnderLock(cwd: string): Promise<UltragoalPlan> {
  return migrateAggregateObjectiveUnderLock(cwd, await readUltragoalPlanFile(cwd));
}

export async function readUltragoalPlan(cwd: string): Promise<UltragoalPlan> {
  const parsed = await readUltragoalPlanFile(cwd);
  if (!requiresAggregateObjectiveMigration(parsed, ultragoalStatePathPrefix(cwd))) return parsed;
  // The legacy objective migration is a durable story transition: it requires
  // writable lifecycle authority and the mutation lock, and re-reads the plan
  // under the lock so a concurrent mutator cannot be clobbered or duplicated.
  return withUltragoalMutationLock(cwd, async () => readUltragoalPlanUnderLock(cwd));
}

function assertValidTokenBudget(value: number): number {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new UltragoalError('tokenBudget must be a positive safe integer.');
  }
  return value;
}

async function writePlan(cwd: string, plan: UltragoalPlan): Promise<void> {
  await mkdir(ultragoalDir(cwd), { recursive: true });
  const path = ultragoalGoalsPath(cwd);
  const tmpPath = `${path}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(tmpPath, `${JSON.stringify(plan, null, 2)}\n`);
  await rename(tmpPath, path);
}

export async function createUltragoalPlan(cwd: string, options: CreateUltragoalOptions): Promise<UltragoalPlan> {
  return withUltragoalMutationLock(cwd, async () => {
  const requestedTokenBudget = options.tokenBudget !== undefined
    ? assertValidTokenBudget(options.tokenBudget)
    : undefined;
  if (!options.force && existsSync(ultragoalGoalsPath(cwd))) {
    throw new UltragoalError(`Refusing to overwrite existing ${ULTRAGOAL_DIR}/${ULTRAGOAL_GOALS}; pass --force to recreate it.`);
  }
  const now = iso(options.now);
  const mode = options.codexGoalMode ?? 'aggregate';
  const sourceGoals: Array<{ title?: string; objective: string; tokenBudget?: number }> = options.goals?.length
    ? options.goals
    : deriveGoalCandidates(options.brief);
  if (requestedTokenBudget !== undefined && mode === 'per_story' && sourceGoals.length !== 1) {
    throw new UltragoalError(`Cannot apply --token-budget to a per-story plan with ${sourceGoals.length} stories. Omit --token-budget and add budgeted stories individually with omx ultragoal add-goal --token-budget <N>, or use aggregate mode for one plan-level budget.`);
  }
  const candidates = sourceGoals
    .map((goal, index): UltragoalItem => ({
      id: normalizeGoalId(goal.title ?? titleFromObjective(goal.objective, `Goal ${index + 1}`), index),
      title: goal.title ?? titleFromObjective(goal.objective, `Goal ${index + 1}`),
      objective: goal.objective.trim(),
      status: 'pending',
      tokenBudget: requestedTokenBudget !== undefined && mode === 'per_story' ? requestedTokenBudget : goal.tokenBudget,
      attempt: 0,
      createdAt: now,
      updatedAt: now,
    }));

  const plan: UltragoalPlan = {
    version: 1,
    createdAt: now,
    updatedAt: now,
    briefPath: `${ULTRAGOAL_DIR}/${ULTRAGOAL_BRIEF}`,
    goalsPath: `${ULTRAGOAL_DIR}/${ULTRAGOAL_GOALS}`,
    ledgerPath: `${ULTRAGOAL_DIR}/${ULTRAGOAL_LEDGER}`,
    codexGoalMode: mode,
    goals: candidates,
  };
  if (mode === 'aggregate') {
    const statePathPrefix = ultragoalStatePathPrefix(cwd);
    if (statePathPrefix !== '') plan.statePathPrefix = statePathPrefix;
    plan.codexObjective = aggregateCodexObjective(statePathPrefix);
    if (requestedTokenBudget !== undefined) plan.tokenBudget = requestedTokenBudget;
  }

  await mkdir(ultragoalDir(cwd), { recursive: true });
  await writeFile(ultragoalBriefPath(cwd), options.brief.endsWith('\n') ? options.brief : `${options.brief}\n`);
  await writePlan(cwd, plan);
  await writeFile(ultragoalLedgerPath(cwd), '');
  await appendLedger(cwd, { ts: now, event: 'plan_created', message: `${candidates.length} goal(s) created` });
  return plan;
  }, { allowUnboundEnvironment: false });
}

export function summarizeUltragoalPlan(plan: UltragoalPlan): { total: number; pending: number; inProgress: number; complete: number; failed: number; reviewBlocked: number; historicalReviewBlocked: number; needsUserDecision: number; superseded: number; steeringBlocked: number; aggregateComplete: boolean; artifactComplete: boolean; activeGoalId?: string } {
  const done = isUltragoalDone(plan);
  const reviewRows = plan.goals.filter(goal => goal.status === 'review_blocked' || goal.reviewBlockerResolution !== undefined);
  const activeReviewBlocked = reviewAncestors(plan)?.length ?? reviewRows.length;
  return {
    total: plan.goals.length,
    pending: plan.goals.filter((goal) => goal.status === 'pending').length,
    inProgress: plan.goals.filter((goal) => goal.status === 'in_progress').length,
    complete: plan.goals.filter((goal) => goal.status === 'complete').length,
    failed: plan.goals.filter((goal) => goal.status === 'failed').length,
    reviewBlocked: activeReviewBlocked,
    historicalReviewBlocked: reviewRows.length - activeReviewBlocked,
    needsUserDecision: plan.goals.filter((goal) => goal.status === 'needs_user_decision').length,
    superseded: plan.goals.filter((goal) => goal.steeringStatus === 'superseded').length,
    steeringBlocked: plan.goals.filter((goal) => goal.steeringStatus === 'blocked').length,
    aggregateComplete: done && plan.aggregateCompletion?.status === 'complete',
    artifactComplete: done,
    activeGoalId: plan.activeGoalId,
  };
}

function assertNonEmpty(value: string | undefined, label: string): string {
  const trimmed = value?.trim();
  if (!trimmed) throw new UltragoalError(`Missing ${label}.`);
  return trimmed;
}

export function parseUltragoalSteeringDirective(raw: string): UltragoalSteeringProposal | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length < 5) return null;
  try {
    const parsed = JSON.parse(trimmed) as UltragoalSteeringProposal;
    if (!parsed || typeof parsed !== 'object') return null;
    if (!parsed.kind || typeof parsed.kind !== 'string') return null;
    if (!parsed.source || typeof parsed.source !== 'string') return null;
    if (!parsed.evidence || typeof parsed.evidence !== 'string') return null;
    if (!parsed.rationale || typeof parsed.rationale !== 'string') return null;
    if (!ULTRAGOAL_STEERING_MUTATION_KINDS.includes(parsed.kind as UltragoalSteeringMutationKind)) return null;
    if (!ULTRAGOAL_STEERING_SOURCES.includes(parsed.source as UltragoalSteeringSource)) return null;
    return parsed;
  } catch {
    return null;
  }
}


function appendGoalToPlan(plan: UltragoalPlan, options: AddUltragoalGoalOptions & { tokenBudget?: number; resolvesReviewBlockedGoalId?: string }, nowOverride?: string): UltragoalItem {
  if (!options.resolvesReviewBlockedGoalId && plan.goals.some(goal => isActiveGoal(plan, goal) && goal.resolvesReviewBlockedGoalId)) {
    throw new UltragoalError('Cannot append work during an active review resolver. Record new review findings with record-review-blockers.');
  }
  const now = nowOverride ?? iso(options.now);
  const title = assertNonEmpty(options.title, '--title');
  const objective = assertNonEmpty(options.objective, '--objective');
  const goal: UltragoalItem = {
    id: normalizeGoalId(title, plan.goals.length),
    title,
    objective,
    status: 'pending',
    tokenBudget: options.tokenBudget,
    attempt: 0,
    createdAt: now,
    updatedAt: now,
    ...(options.tokenBudget !== undefined ? { tokenBudget: options.tokenBudget } : {}),
    evidence: options.evidence,
    resolvesReviewBlockedGoalId: options.resolvesReviewBlockedGoalId,
  };
  plan.goals.push(goal);
  plan.updatedAt = now;
  return goal;
}

export async function addUltragoalGoal(cwd: string, options: AddUltragoalGoalOptions): Promise<{ plan: UltragoalPlan; goal: UltragoalItem }> {
  return withUltragoalMutationLock(cwd, async () => {
  const rawPlan = await readUltragoalPlanFile(cwd);
  const requestedTokenBudget = options.tokenBudget !== undefined
    ? assertValidTokenBudget(options.tokenBudget)
    : undefined;
  if (requestedTokenBudget !== undefined
    && codexGoalMode(rawPlan) === 'aggregate'
    && rawPlan.aggregateCompletion?.status !== 'complete') {
    throw new UltragoalError('Cannot apply --token-budget to add-goal on an aggregate ultragoal plan: the token budget belongs to the plan-level Codex goal and appending a story cannot change the run budget.');
  }
  const plan = await readUltragoalPlanUnderLock(cwd);
  if (plan.aggregateCompletion?.status === 'complete') {
    throw new UltragoalError('Cannot add a goal to an already completed aggregate ultragoal plan; start a new plan for post-terminal work.');
  }
  if (requestedTokenBudget !== undefined && codexGoalMode(plan) === 'aggregate') {
    throw new UltragoalError('Cannot apply --token-budget to add-goal on an aggregate ultragoal plan: the token budget belongs to the plan-level Codex goal and appending a story cannot change the run budget.');
  }
  const now = iso(options.now);
  const goal = appendGoalToPlan(plan, { ...options, tokenBudget: requestedTokenBudget });
  await writePlan(cwd, plan);
  await appendLedger(cwd, {
    ts: now,
    event: 'goal_added',
    goalId: goal.id,
    status: goal.status,
    evidence: options.evidence,
    message: goal.title,
  });
  return { plan, goal };
  });
}


function proposalTargetIds(proposal: UltragoalSteeringProposal): string[] {
  return proposal.targetGoalIds?.length ? proposal.targetGoalIds : (proposal.targetGoalId ? [proposal.targetGoalId] : []);
}

function steeringTargets(plan: UltragoalPlan, proposal: UltragoalSteeringProposal): UltragoalItem[] {
  return proposalTargetIds(proposal).map((id) => {
    const goal = plan.goals.find((candidate) => candidate.id === id);
    if (!goal) throw new UltragoalError(`Unknown ultragoal id: ${id}`);
    return goal;
  });
}

function mentionsWeakenedCompletion(...values: Array<string | undefined>): boolean {
  const normalized = values.filter(Boolean).join(' ').toLowerCase();
  return /\b(skip|bypass|weaken|remove|omit|auto[-\s]?complete|mark complete|complete faster)\b/.test(normalized)
    && /\b(test|tests|verification|review|quality gate|complete|completion)\b/.test(normalized);
}

function hasProtectedSteeringPayload(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  const protectedKeys = new Set([
    'aggregateCompletion',
    'brief',
    'briefPath',
    'codexObjective',
    'constraints',
    'completedAt',
    'statePathPrefix',
    'qualityGate',
    'status',
  ]);
  const stack: unknown[] = [value];
  while (stack.length > 0) {
    const current = stack.pop();
    if (!current || typeof current !== 'object') continue;
    for (const [key, child] of Object.entries(current)) {
      if (protectedKeys.has(key)) return true;
      if (key.toLowerCase().includes('complete')) return true;
      if (child && typeof child === 'object') stack.push(child);
    }
  }
  return false;
}

function protectedIntentText(proposal: UltragoalSteeringProposal): string {
  const after = proposal.after as UltragoalSteeringAfterPayload | undefined;
  const childTexts = rawChildGoalsFromProposal(proposal).flatMap((child) => {
    if (!child || typeof child !== 'object' || Array.isArray(child)) return [];
    const candidate = child as { title?: unknown; objective?: unknown };
    return [candidate.title, candidate.objective];
  });
  return [
    proposal.title,
    proposal.objective,
    proposal.revisedTitle,
    proposal.revisedObjective,
    after?.title,
    after?.objective,
    proposal.rationale,
    proposal.directiveText,
    ...childTexts,
  ]
    .filter((value): value is string => typeof value === 'string')
    .join('\n')
    .toLowerCase();
}

function rawChildGoalsFromProposal(proposal: UltragoalSteeringProposal): unknown[] {
  if (Array.isArray(proposal.childGoals) && proposal.childGoals.length > 0) return proposal.childGoals;
  const after = proposal.after as { children?: unknown[] } | undefined;
  return Array.isArray(after?.children) ? after.children : [];
}

function isValidSteeringChildGoal(value: unknown): value is UltragoalSteeringChildGoal {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const { title, objective, tokenBudget } = value as Record<string, unknown>;
  return typeof title === 'string' && title.trim().length > 0
    && typeof objective === 'string' && objective.trim().length > 0
    && (tokenBudget === undefined || (typeof tokenBudget === 'number' && Number.isSafeInteger(tokenBudget) && tokenBudget > 0));
}

function childGoalsFromProposal(proposal: UltragoalSteeringProposal): UltragoalSteeringChildGoal[] {
  return rawChildGoalsFromProposal(proposal).filter(isValidSteeringChildGoal);
}

function pendingOrderFromProposal(proposal: UltragoalSteeringProposal): string[] {
  if (proposal.pendingOrder?.length) return proposal.pendingOrder;
  const after = proposal.after as { pendingGoalIds?: string[] } | undefined;
  return Array.isArray(after?.pendingGoalIds) ? after.pendingGoalIds : [];
}

function revisedTitleFromProposal(proposal: UltragoalSteeringProposal): string | undefined {
  if (proposal.revisedTitle?.trim()) return proposal.revisedTitle;
  const after = proposal.after as { title?: string } | undefined;
  return after?.title ?? proposal.title;
}

function revisedObjectiveFromProposal(proposal: UltragoalSteeringProposal): string | undefined {
  if (proposal.revisedObjective?.trim()) return proposal.revisedObjective;
  const after = proposal.after as { objective?: string } | undefined;
  return after?.objective ?? proposal.objective;
}

export function validateUltragoalSteeringProposal(plan: UltragoalPlan, proposal: UltragoalSteeringProposal): UltragoalSteeringInvariantResult {
  const rejectedReasons: string[] = [];
  const evidenceBackedNecessity = Boolean(proposal.evidence?.trim()) && Boolean(proposal.rationale?.trim());
  if (!ULTRAGOAL_STEERING_MUTATION_KINDS.includes(proposal.kind)) rejectedReasons.push(`Invalid steering mutation kind: ${String(proposal.kind)}.`);
  if (!ULTRAGOAL_STEERING_SOURCES.includes(proposal.source)) rejectedReasons.push(`Invalid steering source: ${String(proposal.source)}.`);
  if (!evidenceBackedNecessity) rejectedReasons.push('Steering requires non-empty evidence and rationale.');
  if (hasProtectedSteeringPayload(proposal.after)) rejectedReasons.push('Steering payload must not edit protected objective, constraint, quality gate, or completion fields.');
  if (/\b(?:skip|bypass|weaken|remove)\b.*\b(?:test|tests|review|verification|quality gate|complete|completion)\b|\bauto[- ]?complete\b/.test(protectedIntentText(proposal))) {
    rejectedReasons.push('Steering must not weaken completion, quality gates, tests, reviews, or auto-complete work.');
  }
  if (plan.aggregateCompletion?.status === 'complete') rejectedReasons.push('Cannot steer an already completed aggregate ultragoal plan.');

  let targets: UltragoalItem[] = [];
  try {
    targets = steeringTargets(plan, proposal);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    rejectedReasons.push(message.replace(/^Unknown ultragoal id:/, 'unknown ultragoal id:'));
  }
  const target = targets[0];
  if ((proposal.kind === 'split_subgoal' || proposal.kind === 'mark_blocked_superseded')
    && (target?.resolvesReviewBlockedGoalId || target?.reviewBlockerResolution)) {
    rejectedReasons.push('Cannot replace or block a designated review chain member.');
  }
  if ((proposal.kind === 'split_subgoal' || proposal.kind === 'revise_pending_wording' || proposal.kind === 'mark_blocked_superseded') && !target) {
    rejectedReasons.push(`${proposal.kind} requires a target goal id.`);
  }
  if ((proposal.kind === 'split_subgoal' || proposal.kind === 'revise_pending_wording') && target?.status !== 'pending') {
    rejectedReasons.push(`${proposal.kind} can only target a pending goal.`);
  }

  if (proposal.kind === 'add_subgoal') {
    if (!proposal.title?.trim() || !proposal.objective?.trim()) rejectedReasons.push('add_subgoal requires title and objective.');
  }
  if (proposal.kind === 'split_subgoal' || proposal.kind === 'mark_blocked_superseded') {
    const rawChildren = rawChildGoalsFromProposal(proposal);
    if (proposal.kind === 'split_subgoal' && rawChildren.length === 0) rejectedReasons.push('split_subgoal requires replacement child goals.');
    if (!rawChildren.every(isValidSteeringChildGoal)) {
      rejectedReasons.push(`${proposal.kind} replacement children require title and objective; tokenBudget must be a positive safe integer when provided.`);
    }
  }
  if (proposal.kind === 'reorder_pending') {
    const requested = pendingOrderFromProposal(proposal);
    const pending = plan.goals.filter((goal) => goal.status === 'pending' && isScheduleEligible(goal)).map((goal) => goal.id);
    if (requested.length === 0) rejectedReasons.push('reorder_pending requires at least one pending goal id.');
    if (new Set(requested).size !== requested.length) rejectedReasons.push('duplicate goal id in pendingOrder.');
    if (requested.some((id) => !pending.includes(id))) rejectedReasons.push('pendingOrder contains non-pending or unknown goal.');
  }
  if (proposal.kind === 'revise_pending_wording') {
    if (!revisedTitleFromProposal(proposal)?.trim() && !revisedObjectiveFromProposal(proposal)?.trim()) rejectedReasons.push('revise_pending_wording requires title or objective.');
  }
  if (proposal.kind === 'annotate_ledger' && !proposal.evidence?.trim()) rejectedReasons.push('annotate_ledger requires evidence.');

  const accepted = rejectedReasons.length === 0;
  const noEasierCompletion = !mentionsWeakenedCompletion(protectedIntentText(proposal));
  return {
    structuralInvariantAccepted: accepted,
    evidenceBackedNecessity,
    noEasierCompletion,
    accepted,
    rejectedReasons,
    reasons: rejectedReasons,
  };
}

export const validateSteeringProposal = validateUltragoalSteeringProposal;

async function readSteeringLedgerEntries(cwd: string, required = false): Promise<UltragoalLedgerEntry[]> {
  try {
    const raw = await readFile(ultragoalLedgerPath(cwd), 'utf-8');
    return raw.split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line) as UltragoalLedgerEntry);
  } catch (error) {
    if (required) throw new UltragoalError(`Cannot verify the Ultragoal ledger: ${error}`);
    return [];
  }
}

function cloneForAudit<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function moveGoalsAfterTarget(plan: UltragoalPlan, targetId: string, movedIds: string[]): void {
  const moved = movedIds.map((id) => plan.goals.find((goal) => goal.id === id)).filter((goal): goal is UltragoalItem => Boolean(goal));
  if (moved.length === 0) return;
  plan.goals = plan.goals.filter((goal) => !movedIds.includes(goal.id));
  const targetIndex = plan.goals.findIndex((goal) => goal.id === targetId);
  plan.goals.splice(targetIndex >= 0 ? targetIndex + 1 : plan.goals.length, 0, ...moved);
}

function applySteeringMutation(plan: UltragoalPlan, proposal: UltragoalSteeringProposal, now: string): { before?: unknown; after?: unknown } {
  const targets = steeringTargets(plan, proposal);
  const target = targets[0];
  if (proposal.kind === 'add_subgoal') {
    const goal = appendGoalToPlan(plan, { title: proposal.title ?? '', objective: proposal.objective ?? '', evidence: proposal.evidence, now: new Date(now) });
    return { before: undefined, after: cloneForAudit(goal) };
  }
  if (proposal.kind === 'split_subgoal') {
    const before = cloneForAudit(target);
    const children = childGoalsFromProposal(proposal).map((child) => appendGoalToPlan(plan, { ...child, evidence: proposal.evidence, now: new Date(now) }));
    target.steeringStatus = 'superseded';
    target.supersededBy = children.map((child) => child.id);
    moveGoalsAfterTarget(plan, target.id, children.map((child) => child.id));
    target.steeringEvidence = proposal.evidence;
    target.steeringRationale = proposal.rationale;
    target.updatedAt = now;
    for (const child of children) child.supersedes = [target.id];
    if (plan.activeGoalId === target.id) plan.activeGoalId = undefined;
    plan.updatedAt = now;
    return { before, after: { target: cloneForAudit(target), children: cloneForAudit(children) } };
  }
  if (proposal.kind === 'reorder_pending') {
    const before = plan.goals.map((goal) => goal.id);
    const requested = pendingOrderFromProposal(proposal);
    const requestedSet = new Set(requested);
    const requestedGoals = requested.map((id) => plan.goals.find((goal) => goal.id === id)).filter((goal): goal is UltragoalItem => Boolean(goal));
    const remaining = plan.goals.filter((goal) => !requestedSet.has(goal.id));
    plan.goals = [...requestedGoals, ...remaining];
    plan.updatedAt = now;
    return { before, after: plan.goals.map((goal) => goal.id) };
  }
  if (proposal.kind === 'revise_pending_wording') {
    const before = cloneForAudit(target);
    const revisedTitle = revisedTitleFromProposal(proposal);
    const revisedObjective = revisedObjectiveFromProposal(proposal);
    if (revisedTitle?.trim()) target.title = revisedTitle.trim();
    if (revisedObjective?.trim()) target.objective = revisedObjective.trim();
    target.steeringEvidence = proposal.evidence;
    target.steeringRationale = proposal.rationale;
    target.updatedAt = now;
    plan.updatedAt = now;
    return { before, after: cloneForAudit(target) };
  }
  if (proposal.kind === 'annotate_ledger') {
    return { before: undefined, after: { evidence: proposal.evidence, rationale: proposal.rationale } };
  }
  if (proposal.kind === 'mark_blocked_superseded') {
    const before = cloneForAudit(target);
    const children = childGoalsFromProposal(proposal);
    if (children.length > 0) {
      const replacements = children.map((child) => appendGoalToPlan(plan, { ...child, evidence: proposal.evidence, now: new Date(now) }));
      target.steeringStatus = 'superseded';
      target.supersededBy = replacements.map((child) => child.id);
      moveGoalsAfterTarget(plan, target.id, replacements.map((child) => child.id));
      target.steeringEvidence = proposal.evidence;
      target.steeringRationale = proposal.rationale;
      target.updatedAt = now;
      for (const replacement of replacements) replacement.supersedes = [target.id];
      if (plan.activeGoalId === target.id) plan.activeGoalId = undefined;
      plan.updatedAt = now;
      return { before, after: { target: cloneForAudit(target), children: cloneForAudit(replacements) } };
    }
    if (plan.activeGoalId === target.id) delete plan.activeGoalId;
    target.steeringStatus = 'blocked';
    target.blockedReason = proposal.blockedReason ?? proposal.rationale;
    target.steeringEvidence = proposal.evidence;
    target.steeringRationale = proposal.rationale;
    target.updatedAt = now;
    if (plan.activeGoalId === target.id) plan.activeGoalId = undefined;
    plan.updatedAt = now;
    return { before, after: cloneForAudit(target) };
  }
  return {};
}

export async function steerUltragoal(cwd: string, proposal: UltragoalSteeringProposal, options: { now?: Date; directiveText?: string } = {}): Promise<SteerUltragoalResult> {
  return withUltragoalMutationLock(cwd, async () => {
  const plan = await readUltragoalPlanUnderLock(cwd);
  const existing = proposal.idempotencyKey
    ? (await readSteeringLedgerEntries(cwd)).find((entry) => entry.event === 'steering_accepted' && (entry.idempotencyKey === proposal.idempotencyKey || entry.steering?.idempotencyKey === proposal.idempotencyKey) && entry.steering)
    : undefined;
  if (existing?.steering) {
    return { plan, accepted: true, audit: { ...existing.steering, deduped: true }, rejectedReasons: [], deduped: true };
  }

  let invariant = validateUltragoalSteeringProposal(plan, proposal);
  const now = iso(options.now ?? proposal.now);
  const beforePlan = cloneForAudit(plan);
  let mutation: { before?: unknown; after?: unknown } = {};
  if (invariant.accepted) {
    try {
      mutation = applySteeringMutation(plan, proposal, now);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const rejectedReasons = [...invariant.rejectedReasons, `Steering mutation failed: ${message}`];
      invariant = {
        ...invariant,
        accepted: false,
        structuralInvariantAccepted: false,
        rejectedReasons,
        reasons: rejectedReasons,
      };
    }
  }
  const audit: UltragoalSteeringAudit = {
    kind: proposal.kind,
    source: proposal.source,
    targetGoalIds: proposalTargetIds(proposal),
    before: mutation.before ?? beforePlan,
    after: mutation.after,
    evidence: proposal.evidence,
    rationale: proposal.rationale,
    invariant,
    directiveText: options.directiveText ?? proposal.directiveText,
    promptSignature: proposal.promptSignature,
    idempotencyKey: proposal.idempotencyKey,
  };

  if (invariant.accepted) await writePlan(cwd, plan);
  await appendLedger(cwd, {
    ts: now,
    event: invariant.accepted ? 'steering_accepted' : 'steering_rejected',
    goalId: proposalTargetIds(proposal)[0],
    evidence: proposal.evidence,
    message: proposal.rationale,
    steering: audit,
    mutationKind: proposal.kind,
    before: audit.before,
    after: audit.after,
  });

  return { plan, accepted: invariant.accepted, audit, rejectedReasons: invariant.rejectedReasons, deduped: false };
  });
}

function normalizeInvariantText(value: string): string {
  return value.replace(/[`*_~]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
}
interface RequiredArchitectureInvariant {
  invariant: string;
  sourceArtifact: string;
  source: string;
}

function requiredInvariantSourceKey(invariant: RequiredArchitectureInvariant): string {
  return `${normalizeInvariantText(invariant.invariant)}\u0000${invariant.sourceArtifact}`;
}

function uniqueRequiredArchitectureInvariants(invariants: readonly RequiredArchitectureInvariant[]): RequiredArchitectureInvariant[] {
  const seen = new Set<string>();
  const unique: RequiredArchitectureInvariant[] = [];
  for (const invariant of invariants) {
    const key = requiredInvariantSourceKey(invariant);
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(invariant);
  }
  return unique;
}

function architectureInvariantSectionSlug(label: string): string {
  return label
    .replace(/[`*_~]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'architecture-invariants';
}

function normalizeSourceArtifact(value: string): string {
  return value.trim().split('#', 1)[0]?.replace(/\\/g, '/') ?? '';
}

function sourceReferencesArtifact(source: string, artifact: string): boolean {
  return normalizeSourceArtifact(source) === normalizeSourceArtifact(artifact);
}

function sourceReferencesAnyArtifact(source: string, artifacts: readonly string[]): boolean {
  return artifacts.some((artifact) => sourceReferencesArtifact(source, artifact));
}

function invariantFromInlineDeclaration(line: string): string | undefined {
  const trimmed = cleanLine(line).replace(/^['"]|['"]$/g, '').trim();
  const match = /\b(?:(?:non-negotiable|required)\s+)?(?:architecture|architectural|domain)\s+(?:invariants?|constraints?|non-negotiables?)\s*:\s*(.+)$/i.exec(trimmed)
    ?? /\bnon-negotiables?\s+(?:architecture|architectural|domain)\s+(?:invariants?|constraints?)\s*:\s*(.+)$/i.exec(trimmed);
  const invariant = match?.[1]?.trim().replace(/[.;]\s*$/, '').trim();
  return invariant || undefined;
}

function extractArchitectureInvariantsFromArtifact(text: string, sourceArtifact: string, sourcePrefix?: string): RequiredArchitectureInvariant[] {
  const lines = text.split(/\r?\n/);
  const invariants: RequiredArchitectureInvariant[] = [];
  let inInvariantSection = false;
  let sectionSlug = 'architecture-invariants';
  for (const line of lines) {
    const heading = line.match(/^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/);
    if (heading) {
      const label = heading[1] ?? '';
      const normalizedLabel = label.toLowerCase();
      inInvariantSection = /\b(?:architecture|architectural|domain|non-negotiable)\b/.test(normalizedLabel) && /\binvariants?\b|\bconstraints?\b|\bnon-negotiables?\b/.test(normalizedLabel);
      if (inInvariantSection) sectionSlug = architectureInvariantSectionSlug(label);
      continue;
    }
    const inline = invariantFromInlineDeclaration(line);
    if (inline) {
      invariants.push({ invariant: inline, sourceArtifact, source: `${sourceArtifact}#${sourcePrefix ?? 'inline-architecture-invariant'}` });
      continue;
    }
    if (!inInvariantSection) continue;
    const item = cleanLine(line);
    if (!item || item === line.trim()) continue;
    invariants.push({ invariant: item, sourceArtifact, source: `${sourceArtifact}#${sourcePrefix ? `${sourcePrefix}-${sectionSlug}` : sectionSlug}` });
  }
  return uniqueRequiredArchitectureInvariants(invariants.map((item) => ({ ...item, invariant: item.invariant.trim() })).filter((item) => item.invariant));
}

function extractArchitectureInvariantsFromBrief(brief: string): RequiredArchitectureInvariant[] {
  return extractArchitectureInvariantsFromArtifact(brief, `${ULTRAGOAL_DIR}/${ULTRAGOAL_BRIEF}`);
}

function extractArchitectureInvariantsFromAcceptedSteering(entries: readonly UltragoalLedgerEntry[]): RequiredArchitectureInvariant[] {
  const invariants: RequiredArchitectureInvariant[] = [];
  for (const [index, entry] of entries.entries()) {
    if (entry.event !== 'steering_accepted' || !entry.steering?.invariant.accepted) continue;
    const sourcePrefix = `steering-${index + 1}`;
    const steering = entry.steering;
    const texts = [
      entry.evidence,
      entry.message,
      steering.evidence,
      steering.rationale,
      steering.directiveText,
    ].filter((value): value is string => typeof value === 'string' && value.trim().length > 0);
    for (const text of texts) {
      invariants.push(...extractArchitectureInvariantsFromArtifact(text, `${ULTRAGOAL_DIR}/${ULTRAGOAL_LEDGER}`, sourcePrefix));
    }
  }
  return uniqueRequiredArchitectureInvariants(invariants);
}

async function collectRequiredArchitectureInvariants(cwd: string): Promise<RequiredArchitectureInvariant[]> {
  const briefInvariants = extractArchitectureInvariantsFromBrief(await readFile(ultragoalBriefPath(cwd), 'utf-8'));
  const ledger = await readSteeringLedgerEntries(cwd, true);
  if (ledger.some(entry => entry.event === 'aggregate_completed')) {
    throw new UltragoalError('The ledger already records aggregate completion without a matching plan receipt. Preserve both files for inspection.');
  }
  const steeringInvariants = extractArchitectureInvariantsFromAcceptedSteering(ledger);
  return uniqueRequiredArchitectureInvariants([...briefInvariants, ...steeringInvariants]);
}


function validateArchitectureInvariantGate(gate: Partial<UltragoalQualityGate>, requiredInvariants: readonly RequiredArchitectureInvariant[]): void {
  const invariantGate = gate.architectureInvariantGate;
  if (!invariantGate || typeof invariantGate !== 'object') {
    throw new UltragoalError('Final quality gate is missing architectureInvariantGate evidence; include derived architecture/domain invariants, source artifacts, implementation/test/review evidence, or record final blockers for unproved invariants.');
  }
  if (invariantGate.status !== 'passed') {
    throw new UltragoalError('Final architecture-invariant gate requires architectureInvariantGate.status="passed"; record blocker-resolution work for unproved invariants.');
  }
  if (!Array.isArray(invariantGate.sourceArtifacts)) {
    throw new UltragoalError('Final architecture-invariant gate requires architectureInvariantGate.sourceArtifacts.');
  }
  const sourceArtifacts = invariantGate.sourceArtifacts.map((source) => assertNonEmpty(source, 'architectureInvariantGate.sourceArtifacts[]'));
  for (const required of requiredInvariants) {
    if (!sourceArtifacts.some((source) => sourceReferencesArtifact(source, required.sourceArtifact))) {
      throw new UltragoalError(`Final architecture-invariant gate sourceArtifacts must include required invariant source artifact: ${required.sourceArtifact}`);
    }
  }
  assertNonEmpty(invariantGate.evidence, 'architectureInvariantGate.evidence');
  if (!Array.isArray(invariantGate.invariants)) {
    throw new UltragoalError('Final architecture-invariant gate requires architectureInvariantGate.invariants.');
  }
  const provided = new Map<string, UltragoalArchitectureInvariantEvidence[]>();
  for (const invariant of invariantGate.invariants) {
    if (!invariant || typeof invariant !== 'object') throw new UltragoalError('Final architecture-invariant gate invariants must be objects.');
    const record = invariant as Partial<UltragoalArchitectureInvariantEvidence> & { blockers?: unknown };
    const text = assertNonEmpty(record.invariant, 'architectureInvariantGate.invariants[].invariant');
    const source = assertNonEmpty(record.source, 'architectureInvariantGate.invariants[].source');
    if (!sourceReferencesAnyArtifact(source, sourceArtifacts)) {
      throw new UltragoalError(`Final architecture invariant "${text}" source must reference one of architectureInvariantGate.sourceArtifacts; decorative provenance labels are not sufficient.`);
    }
    if (record.status !== 'proved') throw new UltragoalError(`Final architecture invariant "${text}" is not proved; record blocker-resolution work before final completion.`);
    if (record.blockers !== undefined) throw new UltragoalError(`Final architecture invariant "${text}" has blockers; record blocker-resolution work before final completion.`);
    assertNonEmpty(record.implementationEvidence, 'architectureInvariantGate.invariants[].implementationEvidence');
    assertNonEmpty(record.testEvidence, 'architectureInvariantGate.invariants[].testEvidence');
    assertNonEmpty(record.reviewEvidence, 'architectureInvariantGate.invariants[].reviewEvidence');
    const key = normalizeInvariantText(text);
    const records = provided.get(key) ?? [];
    records.push(record as UltragoalArchitectureInvariantEvidence);
    provided.set(key, records);
  }
  for (const required of requiredInvariants) {
    const matches = provided.get(normalizeInvariantText(required.invariant)) ?? [];
    if (matches.length === 0) {
      throw new UltragoalError(`Final architecture-invariant gate is missing proof for required invariant from ${required.sourceArtifact}: ${required.invariant}`);
    }
    if (!matches.some((record) => sourceReferencesArtifact(record.source, required.sourceArtifact))) {
      throw new UltragoalError(`Final architecture-invariant gate proof for required invariant must reference ${required.sourceArtifact}: ${required.invariant}`);
    }
  }
}

function validateQualityGate(value: unknown, requiredInvariants: readonly RequiredArchitectureInvariant[] = [], opts: { strict?: boolean } = {}): UltragoalQualityGate | undefined {
  const strict = opts.strict === true;
  if (!strict) {
    // Ordinary mode: targeted verification only, advisory review lanes.
    // Accepts missing gate (returns undefined) or any gate that at least has passing verification.
    // Full cohort fields are advisory and not enforced.
    if (!value || typeof value !== 'object') return undefined;
    const gate = value as Partial<UltragoalQualityGate>;
    const verification = gate.verification;
    // If gate provided without verification, treat as advisory-only and allow.
    if (!verification || typeof verification !== 'object') return undefined;
    // Require targeted verification when present, but don't fail closed on cohort fields.
    if (verification.status === 'passed' && Array.isArray(verification.commands) && verification.commands.length > 0) {
      try { assertNonEmpty(verification.evidence, 'verification.evidence'); } catch { return undefined; }
      // Return advisory gate without strict validation of cleaner/codeReview/invariants.
      return gate as UltragoalQualityGate;
    }
    return undefined;
  }
  if (!value || typeof value !== 'object') {
    throw new UltragoalError('Final ultragoal completion requires --quality-gate-json with ai-slop-cleaner, verification, code-review, and architecture-invariant evidence. Pass --strict to enforce the cohort gate; ordinary completes with targeted verification only.');
  }
  const gate = value as Partial<UltragoalQualityGate>;
  const cleaner = gate.aiSlopCleaner;
  const verification = gate.verification;
  const review = gate.codeReview;
  if (!cleaner || typeof cleaner !== 'object') throw new UltragoalError('Final quality gate is missing aiSlopCleaner evidence.');
  if (cleaner.status !== 'passed') {
    throw new UltragoalError('Final quality gate requires aiSlopCleaner.status="passed"; run ai-slop-cleaner even when it is a no-op.');
  }
  assertNonEmpty(cleaner.evidence, 'aiSlopCleaner.evidence');
  if (!verification || typeof verification !== 'object') throw new UltragoalError('Final quality gate is missing verification evidence.');
  if (verification.status !== 'passed') throw new UltragoalError('Final quality gate requires verification.status="passed".');
  if (!Array.isArray(verification.commands) || verification.commands.length === 0 || verification.commands.some((command) => typeof command !== 'string' || command.trim() === '')) {
    throw new UltragoalError('Final quality gate requires non-empty verification.commands.');
  }
  assertNonEmpty(verification.evidence, 'verification.evidence');
  if (!review || typeof review !== 'object') throw new UltragoalError('Final quality gate is missing codeReview evidence.');
  if (review.recommendation !== 'APPROVE') {
    throw new UltragoalError('Final code-review must be clean: codeReview.recommendation must be APPROVE; use record-review-blockers for COMMENT or REQUEST CHANGES.');
  }
  if (review.architectStatus !== 'CLEAR') {
    throw new UltragoalError('Final code-review must be clean: codeReview.architectStatus must be CLEAR; use record-review-blockers for WATCH or BLOCK.');
  }
  assertNonEmpty(review.evidence, 'codeReview.evidence');
  const independentReview = (review as Partial<UltragoalQualityGate['codeReview']>).independentReview;
  if (!independentReview || typeof independentReview !== 'object') {
    throw new UltragoalError('Final code-review independent review unavailable: codeReview.independentReview must include completed code-reviewer and architect subagent evidence; use record-review-blockers instead of self-approving.');
  }
  const codeReviewer = independentReview.codeReviewer;
  if (!codeReviewer || typeof codeReviewer !== 'object') {
    throw new UltragoalError('Final code-review independent review unavailable: missing codeReview.independentReview.codeReviewer evidence from the code-reviewer subagent.');
  }
  if (codeReviewer.agentRole !== 'code-reviewer') {
    throw new UltragoalError('Final code-review must use an independent code-reviewer subagent; self-review or default/authoring-lane review cannot approve the ultragoal gate.');
  }
  assertNonEmpty(codeReviewer.evidence, 'codeReview.independentReview.codeReviewer.evidence');
  const architect = independentReview.architect;
  if (!architect || typeof architect !== 'object') {
    throw new UltragoalError('Final code-review independent review unavailable: missing codeReview.independentReview.architect evidence from the architect subagent.');
  }
  if (architect.agentRole !== 'architect') {
    throw new UltragoalError('Final code-review must use an independent architect subagent; self-review or default/authoring-lane review cannot approve the ultragoal gate.');
  }
  assertNonEmpty(architect.evidence, 'codeReview.independentReview.architect.evidence');
  validateArchitectureInvariantGate(gate, requiredInvariants);
  return gate as UltragoalQualityGate;
}

export async function startNextUltragoal(cwd: string, options: StartNextOptions = {}): Promise<{ plan: UltragoalPlan; goal: UltragoalItem | null; resumed: boolean; done: boolean; retryable?: boolean }> {
  return withUltragoalMutationLock(cwd, async () => {
  const rawPlan = await readUltragoalPlanFile(cwd);
  // Check before the legacy objective migration, so a blocked start writes nothing.
  const wouldActivate = rawPlan.aggregateCompletion?.status !== 'complete' && (
    rawPlan.goals.some((goal) => goal.status === 'in_progress' && isScheduleEligible(goal))
    || rawPlan.goals.some((goal) => goal.status === 'pending' && isScheduleEligible(goal))
    || (options.retryFailed === true && rawPlan.goals.some((goal) => goal.status === 'failed' && !goal.nonRetriable && isScheduleEligible(goal)))
  );
  if (wouldActivate && options.ensureCodexGoalToolCapability) await options.ensureCodexGoalToolCapability();
  const plan = await migrateAggregateObjectiveUnderLock(cwd, rawPlan);
  const now = iso(options.now);
  if (plan.aggregateCompletion?.status === 'complete' || reviewAncestors(plan) === null) {
    return { plan, goal: null, resumed: false, done: isUltragoalDone(plan) };
  }
  const existing = plan.goals.find((goal) => goal.status === 'in_progress' && isScheduleEligible(goal));
  if (existing) {
    if (!isActiveGoal(plan, existing) || (existing.resolvesReviewBlockedGoalId && !hasNoOtherWork(plan, existing))) {
      return { plan, goal: null, resumed: false, done: false };
    }
    await appendLedger(cwd, { ts: now, event: 'goal_resumed', goalId: existing.id, status: existing.status, message: 'Resuming active ultragoal' });
    return { plan, goal: existing, resumed: true, done: false };
  }

  // A resolver must run last, even if ordinary work was appended after review.
  const pending = plan.goals.filter(goal => goal.status === 'pending' && isScheduleEligible(goal));
  let next = pending.find(goal => !goal.resolvesReviewBlockedGoalId);
  if (!next) {
    const retry = plan.goals.find(goal => goal.status === 'failed' && !goal.nonRetriable && isScheduleEligible(goal)
      && (!goal.resolvesReviewBlockedGoalId || hasNoOtherWork(plan, goal)));
    if (retry && !options.retryFailed) return { plan, goal: null, resumed: false, done: false, retryable: true };
    if (retry) {
      next = retry;
      await appendLedger(cwd, { ts: now, event: 'goal_retried', goalId: next.id, status: 'pending', message: next.failureReason });
    } else if (pending[0] && hasNoOtherWork(plan, pending[0])) {
      next = pending[0];
    }
  }
  if (!next) return { plan, goal: null, resumed: false, done: isUltragoalDone(plan) };

  next.status = 'in_progress';
  next.attempt += 1;
  next.startedAt = now;
  next.failedAt = undefined;
  next.failureReason = undefined;
  clearGoalBlockerFields(next);
  next.updatedAt = now;
  plan.activeGoalId = next.id;
  plan.updatedAt = now;
  await writePlan(cwd, plan);
  await appendLedger(cwd, { ts: now, event: 'goal_started', goalId: next.id, status: next.status, message: `Attempt ${next.attempt}` });
  return { plan, goal: next, resumed: false, done: false };
  });
}

export const MISSING_GOAL_READBACK = 'Completion unverified: get_goal returned null.';
export const GOAL_READBACK_RECOVERY = 'If get_goal returns null after update_goal, do not create or clear a goal or substitute the update response. Preserve the plan, ledger and evidence. Report the missing readback and stop. Retry only with a fresh get_goal snapshot showing the original goal as complete.';

export async function checkpointUltragoal(cwd: string, options: CheckpointOptions): Promise<UltragoalPlan> {
  return withUltragoalMutationLock(cwd, async () => {
  const plan = await readUltragoalPlanFile(cwd);
  const goal = plan.goals.find((candidate) => candidate.id === options.goalId);
  if (!goal) throw new UltragoalError(`Unknown ultragoal id: ${options.goalId}`);
  // Reject an empty terminal read before even a legacy objective migration writes state.
  if (options.status === 'complete' && isExplicitNullGoalReadback(options.codexGoal)
    && (codexGoalMode(plan) === 'per_story' || (!options.allowActiveFinalCodexGoal && isFinalRunCompletionCandidate(plan, goal)))) {
    throw new UltragoalError(`${MISSING_GOAL_READBACK} ${GOAL_READBACK_RECOVERY}`);
  }
  if (plan.aggregateCompletion?.status === 'complete') {
    const receipt = plan.aggregateCompletion;
    const snapshot = parseCodexGoalSnapshot(options.codexGoal);
    if (options.status === 'complete' && goal.status === 'complete' && !goal.reviewBlockerResolution
      && isUltragoalDone(plan) && (await readSteeringLedgerEntries(cwd)).some(entry =>
        entry.event === 'aggregate_completed' && entry.goalId === goal.id && entry.ts === receipt.completedAt)
      && snapshot.status === 'complete' && snapshot.objective
      && snapshot.objective === parseCodexGoalSnapshot(receipt.codexGoal).objective) return plan;
    throw new UltragoalError(`Cannot record a ${options.status} checkpoint for ${goal.id} after the aggregate ultragoal plan is complete; the terminal aggregate receipt is immutable.`);
  }
  if (!isActiveGoal(plan, goal)) {
    throw new UltragoalError(`Cannot checkpoint ${goal.id}. Expected the active in-progress goal.`);
  }
  const chain = options.status === 'complete' ? reviewAncestors(plan) : [];
  const finalRunCheckpoint = options.status === 'complete' && hasNoOtherWork(plan, goal);
  const resolving = chain?.[0]?.reviewBlockerResolution?.resolverGoalId === goal.id;
  if (!chain || (chain.length && (resolving !== finalRunCheckpoint || options.allowActiveFinalCodexGoal))) {
    throw new UltragoalError('Cannot complete an invalid or non-final review resolver chain. Only the active designated resolver may finish the review.');
  }
  const parents = resolving ? chain : [];
  const now = iso(options.now);
  if (options.status === 'blocked') {
    await migrateAggregateObjectiveUnderLock(cwd, plan);
    const snapshot = options.codexGoal === undefined ? null : parseCodexGoalSnapshot(options.codexGoal);
    if (snapshot?.unavailableReason === 'db_schema_context_error' || snapshot?.unavailableReason === 'tool_unavailable') {
      goal.updatedAt = now;
      goal.failureReason = assertNonEmpty(options.evidence, '--evidence');
      plan.activeGoalId = goal.id;
      plan.updatedAt = now;
      await writePlan(cwd, plan);
      await appendLedger(cwd, {
        ts: now,
        event: 'goal_blocked',
        goalId: goal.id,
        status: goal.status,
        evidence: options.evidence,
        codexGoal: options.codexGoal,
        message: 'Codex get_goal was unavailable (database/schema/context or native tool catalog); strict completion reconciliation is deferred until get_goal works.',
      });
      return plan;
    }
    if (!snapshot?.available) {
      throw new UltragoalError('Blocked ultragoal checkpoints require either a get_goal snapshot for the completed legacy Codex goal that blocked create_goal, an unavailable get_goal error JSON for a Codex DB/schema/context failure or missing native get_goal tool catalog, or a matching native blocked snapshot; pass --codex-goal-json.');
    }
    if (!snapshot.objective) {
      throw new UltragoalError('Blocked ultragoal checkpoint Codex snapshot is missing objective text.');
    }
    const blockedSnapshotMatchesExpected = [expectedCodexObjective(plan, goal), ...compatibleCodexObjectives(plan)]
      .some((objective) => normalizeObjective(objective) === normalizeObjective(snapshot.objective ?? ''));
    if (snapshot.status === 'blocked') {
      if (!blockedSnapshotMatchesExpected) {
        throw new UltragoalError(
          `Blocked ultragoal checkpoint objective mismatch: expected one of [${[expectedCodexObjective(plan, goal), ...compatibleCodexObjectives(plan)].join(' | ')}], got ${snapshot.objective}. Matching native blocked checkpoints require the expected/compatible Codex objective; finish or clear the foreign goal, or pass a matching blocked get_goal snapshot with --evidence.`,
        );
      }
      const evidence = assertNonEmpty(options.evidence, '--evidence');
      goal.updatedAt = now;
      plan.activeGoalId = goal.id;
      plan.updatedAt = now;
      await writePlan(cwd, plan);
      await appendLedger(cwd, {
        ts: now,
        event: 'goal_blocked',
        goalId: goal.id,
        status: goal.status,
        evidence,
        codexGoal: options.codexGoal,
        message: 'Native Codex goal status is blocked for the matching objective; recorded a non-terminal goal_blocked checkpoint. Continue work without treating this as complete or failed; re-check get_goal when the blocker clears.',
      });
      return plan;
    }
    if (snapshot.status !== 'complete') {
      throw new UltragoalError(`Cannot record a blocked ultragoal checkpoint while the existing Codex goal is ${snapshot.status ?? 'unknown'}; strict objective mismatch protection remains required for active or incomplete goals.`);
    }
    const safeCompletedAggregateBlocker = isSafeCompletedAggregateBlockerSnapshot(plan, goal, snapshot, options.evidence);
    if (!safeCompletedAggregateBlocker && blockedSnapshotMatchesExpected) {
      throw new UltragoalError('Blocked ultragoal checkpoint is only for a different completed legacy Codex goal unless an aggregate Codex goal is already complete and unreconcilable while the active repo-native microgoal remains in progress.');
    }
    goal.updatedAt = now;
    if (safeCompletedAggregateBlocker) goal.failureReason = assertNonEmpty(options.evidence, '--evidence');
    plan.activeGoalId = goal.id;
    plan.updatedAt = now;
    await writePlan(cwd, plan);
    await appendLedger(cwd, {
      ts: now,
      event: 'goal_blocked',
      goalId: goal.id,
      status: goal.status,
      evidence: options.evidence,
      codexGoal: options.codexGoal,
      message: safeCompletedAggregateBlocker
        ? 'Completed aggregate Codex goal is already terminal while the repo-native microgoal remains in progress; recorded a non-terminal safe-recovery blocker to avoid repeating an impossible checkpoint loop.'
        : undefined,
    });
    return plan;
  }
  const migration = prepareObjectiveMigration(cwd, plan);
  let aggregateCompletion: UltragoalAggregateCompletion | undefined;
  let taskScoped = false;
  if (options.status === 'complete') {
    const expectedObjective = expectedCodexObjective(plan, goal);
    const aggregateMode = codexGoalMode(plan) === 'aggregate';

    const snapshot = options.codexGoal === undefined ? null : parseCodexGoalSnapshot(options.codexGoal);
    const reconciliation = reconcileCodexGoalSnapshot(
      snapshot,
      {
        expectedObjective,
        acceptedObjectives: aggregateMode ? compatibleCodexObjectives(plan) : undefined,
        allowedStatuses: aggregateMode
          ? (finalRunCheckpoint && !options.allowActiveFinalCodexGoal ? ['complete'] : ['active'])
          : ['complete'],
        requireSnapshot: true,
        requireComplete: !aggregateMode || (finalRunCheckpoint && !options.allowActiveFinalCodexGoal),
      },
    );
    if (!reconciliation.ok) {
      const completedTaskScopedAggregateSnapshot = snapshot?.available
        && snapshot.status === 'complete'
        && Boolean(snapshot.objective)
        && normalizeObjective(snapshot.objective ?? '') !== normalizeObjective(expectedObjective)
        && await canReconcileCompletedTaskScopedAggregateSnapshot(
          cwd,
          plan,
          goal,
          snapshot.objective ?? '',
          options.evidence,
        );
      if (completedTaskScopedAggregateSnapshot) {
        if (chain.length && !resolving) {
          throw new UltragoalError('Cannot reconcile task-scoped completion while review blockers remain.');
        }
        taskScoped = true;
      } else {
        const taskScopedRequirement = aggregateMode && snapshot?.status === 'complete' && Boolean(snapshot.objective)
          ? ' Completed task-scoped aggregate reconciliation requires the checkpoint goal to be the active in-progress OMX goal, evidence that names that active OMX goal id, names .omx/ultragoal/goals.json or ledger.jsonl, includes completed implementation plus validation/review evidence, and a get_goal objective that maps to the ultragoal brief.'
          : '';
        const remediation = reconciliation.snapshot.available
          && reconciliation.snapshot.status === 'complete'
          && Boolean(reconciliation.snapshot.objective)
          && normalizeObjective(reconciliation.snapshot.objective ?? '') !== normalizeObjective(expectedObjective)
          ? ` ${buildCompletedLegacyGoalRemediation(goal)}`
          : reconciliation.snapshot.unavailableReason === 'db_schema_context_error'
            || reconciliation.snapshot.unavailableReason === 'tool_unavailable'
            ? ` ${buildUnavailableCodexGoalRemediation(goal, reconciliation.snapshot.unavailableReason)}`
          : '';
        throw new UltragoalError(`${formatCodexGoalReconciliation(reconciliation)}${taskScopedRequirement}${remediation}`);
      }
    }
    if (aggregateMode && (taskScoped || (finalRunCheckpoint && !options.allowActiveFinalCodexGoal))) {
      aggregateCompletion = {
        status: 'complete',
        completedAt: now,
        evidence: assertNonEmpty(options.evidence, '--evidence'),
        codexGoal: options.codexGoal,
      };
    }
  }
  const isStrict = options.strict === true || parents.length > 0;
  const isFinalGateCandidate = options.status === 'complete' && (aggregateCompletion !== undefined || (finalRunCheckpoint && !options.allowActiveFinalCodexGoal));
  const requiredArchitectureInvariants = isFinalGateCandidate
    ? await collectRequiredArchitectureInvariants(cwd)
    : [];
  const qualityGate = isFinalGateCandidate
    ? validateQualityGate(options.qualityGate, requiredArchitectureInvariants, { strict: isStrict })
    : undefined;
  if (isFinalGateCandidate && isStrict && !qualityGate) {
    throw new UltragoalError('Final ultragoal completion requires --quality-gate-json with ai-slop-cleaner, verification, code-review, and architecture-invariant evidence. Pass --strict to enforce the cohort gate; ordinary completes with targeted verification only.');
  }
  goal.status = options.status;
  goal.updatedAt = now;
  if (options.status === 'complete') {
    goal.completedAt = now;
    goal.evidence = options.evidence;
    goal.failureReason = undefined;
    goal.failedAt = undefined;
    clearGoalBlockerFields(goal);
    if (aggregateCompletion) plan.aggregateCompletion = aggregateCompletion;
    for (const resolvedParent of parents) {
      resolvedParent.status = 'complete';
      resolvedParent.completedAt = now;
      resolvedParent.updatedAt = now;
      resolvedParent.reviewBlockerResolution = {
        resolverGoalId: resolvedParent.reviewBlockerResolution!.resolverGoalId,
        status: 'complete',
        resolvedAt: now,
        evidence: options.evidence,
      };
      clearGoalBlockerFields(resolvedParent);
    }
    if (plan.activeGoalId === goal.id) delete plan.activeGoalId;
  } else {
    const blocker = classifyExternalAuthorizationBlocker(options.evidence);
    const previousEntries = blocker ? await readSteeringLedgerEntries(cwd) : [];
    const occurrenceCount = blocker ? sameBlockerOccurrences(previousEntries, goal.id, blocker.signature) + 1 : 0;
    const shouldCircuitBreak = blocker !== null && occurrenceCount >= 3;
    goal.failedAt = now;
    goal.failureReason = options.evidence;
    goal.blockerSignature = blocker?.signature;
    goal.blockerOccurrenceCount = blocker ? occurrenceCount : undefined;
    goal.requiredExternalDecision = blocker?.requiredDecision;
    goal.nonRetriable = shouldCircuitBreak || undefined;
    if (shouldCircuitBreak) {
      goal.status = 'needs_user_decision';
      goal.blockedReason = options.evidence;
    }
    if (plan.activeGoalId === goal.id) delete plan.activeGoalId;
  }
  plan.updatedAt = now;
  const entries: UltragoalLedgerEntry[] = migration ? [migration] : [];
  const blockerEvent = goal.status === 'needs_user_decision';
  entries.push({
    ts: now,
    event: options.status === 'complete' ? 'goal_completed' : blockerEvent ? 'goal_needs_user_decision' : 'goal_failed',
    goalId: goal.id,
    status: goal.status,
    evidence: options.evidence,
    codexGoal: options.codexGoal,
    qualityGate,
    blockerSignature: goal.blockerSignature,
    blockerOccurrenceCount: goal.blockerOccurrenceCount,
    requiredExternalDecision: goal.requiredExternalDecision,
    message: blockerEvent
      ? `Blocked on repeated external authorization. Required decision: ${goal.requiredExternalDecision}.`
      : taskScoped ? 'Active repo-native microgoal completed while reconciling a completed task-scoped aggregate Codex goal snapshot.' : undefined,
  });
  for (const parent of parents) {
    entries.push({
      ts: now,
      event: 'goal_completed',
      goalId: parent.id,
      status: parent.status,
      evidence: options.evidence,
      codexGoal: options.codexGoal,
      qualityGate,
      message: `Review-blocked final story resolved by ${parent.reviewBlockerResolution!.resolverGoalId}; original failed review remains in prior final_review_failed/goal_review_blocked ledger entries.`,
    });
  }
  if (aggregateCompletion) {
    entries.push({
      ts: now,
      event: 'aggregate_completed',
      goalId: goal.id,
      status: goal.status,
      evidence: options.evidence,
      codexGoal: options.codexGoal,
      qualityGate,
      message: taskScoped
        ? 'Aggregate ultragoal plan completed via task-scoped Codex goal snapshot; checkpointed active microgoal row was reconciled to complete.'
        : 'Aggregate ultragoal plan completed with a matching complete Codex goal snapshot.',
    });
  }
  // Publish the receipt only after the complete audit batch was appended.
  // If plan publication fails, the existing aggregate event prevents a duplicate.
  if (!aggregateCompletion) await writePlan(cwd, plan);
  await appendFile(ultragoalLedgerPath(cwd), entries.map(entry => JSON.stringify(entry) + '\n').join(''));
  if (aggregateCompletion) await writePlan(cwd, plan);
  return plan;
  });
}

export async function recordFinalReviewBlockers(cwd: string, options: RecordFinalReviewBlockersOptions): Promise<{ plan: UltragoalPlan; blockedGoal: UltragoalItem; addedGoal: UltragoalItem }> {
  return withUltragoalMutationLock(cwd, async () => {
  const plan = await readUltragoalPlanFile(cwd);
  const migration = prepareObjectiveMigration(cwd, plan);
  const goal = plan.goals.find((candidate) => candidate.id === options.goalId);
  if (!goal) throw new UltragoalError(`Unknown ultragoal id: ${options.goalId}`);
  assertNonEmpty(options.evidence, '--evidence');
  if (goal.status !== 'in_progress') {
    throw new UltragoalError(`Cannot record final review blockers for ${goal.id} while it is ${goal.status}; start or resume the ultragoal first.`);
  }
  if (plan.aggregateCompletion || !isFinalRunCompletionCandidate(plan, goal)) {
    throw new UltragoalError(`Cannot record final review blockers for ${goal.id}; it is not the only unresolved ultragoal story.`);
  }

  const now = iso(options.now);
  const expectedObjective = expectedCodexObjective(plan, goal);
  const aggregateMode = codexGoalMode(plan) === 'aggregate';
  const reconciliation = reconcileCodexGoalSnapshot(
    options.codexGoal === undefined ? null : parseCodexGoalSnapshot(options.codexGoal),
    {
      expectedObjective,
      acceptedObjectives: aggregateMode ? compatibleCodexObjectives(plan) : undefined,
      allowedStatuses: ['active'],
      requireSnapshot: true,
      requireComplete: false,
    },
  );
  if (!reconciliation.ok) {
    throw new UltragoalError(formatCodexGoalReconciliation(reconciliation));
  }

  const addedGoal = appendGoalToPlan(plan, { ...options, now: options.now, resolvesReviewBlockedGoalId: goal.id });
  goal.status = 'review_blocked';
  goal.reviewBlockedAt = now;
  goal.updatedAt = now;
  goal.completedAt = undefined;
  goal.failedAt = undefined;
  goal.failureReason = undefined;
  goal.evidence = options.evidence;
  goal.reviewBlockerResolution = {
    resolverGoalId: addedGoal.id,
    status: 'pending',
    evidence: options.evidence,
  };
  if (plan.activeGoalId === goal.id) delete plan.activeGoalId;
  plan.updatedAt = now;

  await writePlan(cwd, plan);
  if (migration) await appendLedger(cwd, migration);
  await appendLedger(cwd, {
    ts: now,
    event: 'final_review_failed',
    goalId: goal.id,
    status: goal.status,
    evidence: options.evidence,
    codexGoal: options.codexGoal,
    message: aggregateMode
      ? 'Final aggregate code-review was not clean; blocker story was appended while Codex goal remains active.'
      : 'Final per-story code-review was not clean; blocker story was appended and may require an available Codex goal context.',
  });
  await appendLedger(cwd, {
    ts: now,
    event: 'goal_added',
    goalId: addedGoal.id,
    status: addedGoal.status,
    evidence: options.evidence,
    message: addedGoal.title,
  });
  await appendLedger(cwd, {
    ts: now,
    event: 'goal_review_blocked',
    goalId: goal.id,
    status: goal.status,
    evidence: options.evidence,
    codexGoal: options.codexGoal,
  });
  return { plan, blockedGoal: goal, addedGoal };
  });
}

export function codexGoalConductorGuidance(options: CodexGoalInstructionOptions, finalStory = true, reviewResolver = false): string {
  const codexHomeOverride = resolveCodexHomeForLaunch(options.cwd ?? process.cwd(), process.env);
  const conductorEnabled = readConductorConfig(codexHomeOverride).enabled;
  const conductorGuidance = conductorEnabled ? LEADER_CONDUCTOR_COMPLETE_GUIDANCE : '';
  if (options.nativeSubagentSupport?.status === 'role_routing_unavailable') {
    return [
      conductorGuidance,
      conductorEnabled
        ? buildRoleRoutingUnavailableGuidance(options.nativeSubagentSupport)
        : buildRoleRoutingUnavailableCapabilityGuidance(options.nativeSubagentSupport),
    ].filter(Boolean).join('\n\n');
  }
  if (options.nativeSubagentSupport?.status === 'unsupported') {
    const unsupportedGuidance = conductorEnabled
      ? options.autopilotSupervised
        ? buildAutopilotUnsupportedNativeGuidance(options.nativeSubagentSupport)
        : buildUnsupportedNativeSubagentGuidance(options.nativeSubagentSupport)
      : options.autopilotSupervised
        ? buildAutopilotUnsupportedNativeCapabilityGuidance(options.nativeSubagentSupport)
        : buildUnsupportedNativeCapabilityGuidance(options.nativeSubagentSupport);
    return [
      conductorGuidance,
      unsupportedGuidance,
      !options.autopilotSupervised
        ? finalStory && !reviewResolver
          ? 'Native independent review unavailable: do not treat strict final review as clean or claim independentReview evidence; ordinary completion still uses targeted verification only, while strict completion or review resolution must use record-review-blockers to create a non-clean blocker for the missing native independent review.'
          : 'Native independent review unavailable: do not treat final review as clean, do not call update_goal for clean completion, and use omx ultragoal record-review-blockers to create a non-clean blocker for the missing native independent review.'
        : finalStory
          ? reviewResolver
            ? 'Native independent review unavailable: do not treat final review as clean or call update_goal for clean completion; follow the final quality gate after story execution and verification.'
            : 'Native independent review unavailable: do not treat strict final review as clean; ordinary completion still uses targeted verification only, while strict completion must satisfy the final gate or record review blockers.'
          : null,
    ].filter(Boolean).join('\n');
  }
  if (!conductorGuidance) return '';
  return [
    conductorGuidance,
    'Native capability: under ordinary native support with inherited permissions, delegated performer lanes may implement, mutate, and report bounded work directly through the native result surface; ordinary native reporting is completion, not a separate authority grant.',
  ].join('\n');
}

function autopilotExecutorHandoff(options: CodexGoalInstructionOptions, finalStory = true, reviewResolver = false): string | null {
  if (!options.autopilotSupervised) return null;
  const codexHomeOverride = resolveCodexHomeForLaunch(options.cwd ?? process.cwd(), process.env);
  const support = options.nativeSubagentSupport;
  const teamHandoff = 'If this story is already assigned to an active Team, confirm the exact Team identity and assignment using the Team protocol and continue with its assigned worker(s); do not dispatch a redundant native executor. Use one performer lane per story; task text or labels alone do not establish Team authority.';
  if (!readConductorConfig(codexHomeOverride).enabled) {
    if (!options.capacityBlocked) return null;
    return [
      teamHandoff,
      'Otherwise, native agent capacity is currently exhausted. Wait for capacity to return or resume on a supported surface. Do not call multi_agent_v1.close_agent after native subagent capacity/support failures; stale native handles can hang the turn.',
    ].join('\n');
  }
  if (support?.status === 'unsupported' || support?.status === 'role_routing_unavailable') {
    return [teamHandoff, 'Otherwise, Autopilot executor handoff: BLOCKED for product edits: native typed executor delegation is unavailable. Do not implement in Main; use a supported surface with the installed executor role and resume. Read-only and Main-owned metadata work may continue.'].join('\n');
  }
  if (options.capacityBlocked) {
    return [teamHandoff, 'Otherwise, Autopilot executor handoff: native agent capacity is currently exhausted. Reuse a reachable executor for this lane if available; otherwise report a blocker and resume when capacity returns or on a supported surface. Do not repeatedly spawn/close agents or implement in Main. Read-only and Main-owned metadata work may continue.'].join('\n');
  }
  return [
    'Autopilot executor handoff: for work requiring source or test edits, including cleanup and review-fix product edits, Main must not write those artifacts directly.',
    teamHandoff,
    'Otherwise: Check that the host exposes native role routing and the installed executor role; then dispatch or reuse a reachable performer with agent_type: "executor" before product edits. Give the story ID and objective, bounded file ownership, acceptance checks, and required changed-file and verification evidence; await and inspect its result.',
    'For the native executor lane, if the role or routing is unavailable, report the blocker and resume on a supported surface with the installed executor; do not silently fall back to Main. Read-only and Main-owned metadata work do not require an executor.',
    finalStory && !reviewResolver
      ? 'Main may initiate ai-slop-cleaner and independent review; ordinary completion treats them as advisory, while strict completion requires the full final gate. The selected performer lane performs any product edits they require; rerun verification after cleanup.'
      : 'Main may initiate ai-slop-cleaner and independent review, but the selected performer lane performs any product edits they require; rerun verification after cleanup and keep the independent review gate.',
  ].join('\n');
}

export function buildCodexGoalInstruction(
  goal: UltragoalItem,
  plan: UltragoalPlan,
  options: CodexGoalInstructionOptions = {},
): string {
  if (codexGoalMode(plan) === 'aggregate') return buildAggregateCodexGoalInstruction(goal, plan, options);
  return buildPerStoryCodexGoalInstruction(goal, plan, options);
}

function finalStoryCompletionLines(
  goal: UltragoalItem,
  options: { legacyPerStoryBlockerNote?: boolean; aggregatePayload?: boolean } = {},
): string[] {
  const ordinaryCommand = `  omx ultragoal checkpoint --goal-id ${goal.id} --status complete --evidence "<tests/files/PR evidence>" --codex-goal-json "<fresh complete get_goal JSON or path>" --quality-gate-json "<quality gate JSON or path>"`;
  const strictCommand = `${ordinaryCommand} --strict`;
  const strictLines = [
    '- Strict completion (--strict): run the mandatory final gate: ai-slop-cleaner on changed files even when it is a no-op, rerun verification, run the architecture-invariant audit with required proof, then run $code-review.',
    '- Strict completion: final $code-review is clean only when it is APPROVE with architect status CLEAR and includes independentReview evidence from both code-reviewer and architect subagents.',
    '- Strict completion: if final $code-review is non-clean, missing independentReview evidence, or independent delegation is unavailable/skipped/failed, do not call update_goal. Record blockers with:',
    `  omx ultragoal record-review-blockers --goal-id ${goal.id} --title "Resolve final code-review blockers" --objective "<blocker-resolution objective>" --evidence "<review findings>" --codex-goal-json "<active get_goal JSON or path>"`,
    ...(options.legacyPerStoryBlockerNote
      ? ['- In legacy per-story mode, the blocker story may require an available Codex goal context because this story remains an active incomplete Codex goal; do not claim it is complete.']
      : []),
    '- If the strict gate is clean (APPROVE + CLEAR + independent code-reviewer and architect subagent evidence), call update_goal({status: "complete"}), call get_goal again for a fresh complete snapshot, then run the strict completion checkpoint command (`--quality-gate-json` with `--strict`):',
    strictCommand,
  ];
  const aggregatePayloadLine = options.aggregatePayload
    ? ['- Checkpoint this OMX story with a fresh get_goal snapshot whose objective matches the aggregate payload and whose status is complete.']
    : [];
  if (goal.resolvesReviewBlockedGoalId) {
    return [
      '- This is the final pending story and resolves a blocked review. Review resolution always validates the full gate, even when --strict is omitted; use strict completion only:',
      ...aggregatePayloadLine,
      ...strictLines,
    ];
  }
  return [
    '- This is the final pending story. Ordinary completion is the default; strict completion requires --strict.',
    ...aggregatePayloadLine,
    '- Ordinary completion (--strict omitted): run targeted verification only; cleanup, review, and architecture-invariant lanes are advisory. Then call update_goal({status: "complete"}), call get_goal again for a fresh complete snapshot, then run the ordinary completion checkpoint command (`--strict` omitted):',
    ordinaryCommand,
    ...strictLines,
  ];
}

function buildPerStoryCodexGoalInstruction(goal: UltragoalItem, plan: UltragoalPlan, options: CodexGoalInstructionOptions): string {
  const createPayload = {
    objective: goal.objective,
    ...(goal.tokenBudget ? { token_budget: goal.tokenBudget } : {}),
  };
  const finalStory = isFinalRunCompletionCandidate(plan, goal);
  const reviewResolver = Boolean(goal.resolvesReviewBlockedGoalId);
  return [
    codexGoalConductorGuidance(options, finalStory, reviewResolver),
    autopilotExecutorHandoff(options, finalStory, reviewResolver),
    '',
    'Ultragoal active-goal handoff',
    `Plan: ${plan.goalsPath}`,
    `Ledger: ${plan.ledgerPath}`,
    `Goal: ${goal.id} — ${goal.title}`,
    '',
    'Codex goal integration constraints:',
    '- First call get_goal. At initial setup only, if this story has never had a goal and none exists, call create_goal with the payload below.',
    `- ${GOAL_READBACK_RECOVERY}`,
    `- If get_goal reports status complete before create_goal, do not call create_goal over it. ${buildCompletedCodexGoalRemediation('Ultragoal preflight')}`,
    '- If a different active Codex goal exists, finish/checkpoint that goal before starting this ultragoal.',
    '- Ultragoal cannot call /goal clear from the model/shell tool surface. For another per-story goal in the same session/thread after a completed Codex goal, manually run /goal clear in the Codex UI before creating the next goal.',
    '- If get_goal returns a different completed legacy/thread goal and create_goal rejects because this thread already has a completed goal, continue only from a Codex goal context with no active/completed conflicting goal in the same repo/worktree and create the payload there.',
    `- To preserve the durable ledger before switching threads, record the non-terminal blocker without failing this goal: omx ultragoal checkpoint --goal-id ${goal.id} --status blocked --evidence "<completed legacy Codex goal blocks create_goal in this thread>" --codex-goal-json "<get_goal JSON or path>"`,
    '- Work only this goal until its completion audit passes.',
    ...(finalStory
      ? finalStoryCompletionLines(goal, { legacyPerStoryBlockerNote: true })
      : [
          '- This is not the final ultragoal story; do not run the final ai-slop-cleaner/$code-review gate yet.',
          '- After the goal is actually complete, call update_goal({status: "complete"}), call get_goal again for a fresh completion snapshot, then checkpoint the ledger with:',
          `  omx ultragoal checkpoint --goal-id ${goal.id} --status complete --evidence "<tests/files/PR evidence>" --codex-goal-json "<fresh get_goal JSON or path>"`,
        ]),
    finalStory
      ? '- After the final checkpoint command succeeds, treat `/goal clear` as the explicit terminal cleanup step before another same-thread goal.'
      : null,
    '- If blocked on a matching native Codex goal status, record a non-terminal blocker with: omx ultragoal checkpoint --goal-id ' + goal.id + ' --status blocked --evidence "<blocker evidence>" --codex-goal-json "<matching blocked get_goal JSON or path>". If failed, checkpoint with --status failed and the failure evidence; rerun complete-goals --retry-failed to resume.',
    '',
    'create_goal payload:',
    JSON.stringify(createPayload, null, 2),
    '',
    'Objective:',
    goal.objective,
  ].filter((line): line is string => line !== null).join('\n');
}

function buildAggregateCodexGoalInstruction(goal: UltragoalItem, plan: UltragoalPlan, options: CodexGoalInstructionOptions): string {
  const statePathPrefix = plan.statePathPrefix ?? '';
  const objective = plan.codexObjective ?? aggregateCodexObjective(statePathPrefix);
  const finalStory = isFinalRunCompletionCandidate(plan, goal);
  const reviewResolver = Boolean(goal.resolvesReviewBlockedGoalId);
  const createPayload = {
    objective,
    ...(plan.tokenBudget ? { token_budget: plan.tokenBudget } : {}),
  };
  return [
    codexGoalConductorGuidance(options, finalStory, reviewResolver),
    autopilotExecutorHandoff(options, finalStory, reviewResolver),
    '',
    'Ultragoal aggregate-goal handoff',
    `Plan: ${prefixedStatePath(statePathPrefix, ULTRAGOAL_GOALS)}`,
    `Ledger: ${prefixedStatePath(statePathPrefix, ULTRAGOAL_LEDGER)}`,
    `Goal: ${goal.id} — ${goal.title}`,
    '',
    'Codex goal integration constraints:',
    '- Codex goal = the whole ultragoal run; OMX G001/G002/etc. = ledger stories.',
    '- First call get_goal. At initial setup only, if this run has never had a goal and none exists, call create_goal with the aggregate payload below.',
    finalStory ? `- ${GOAL_READBACK_RECOVERY}` : null,
    '- If get_goal reports the same aggregate objective as active, continue this OMX story without creating a new Codex goal.',
    `- If get_goal reports status complete before create_goal, do not call create_goal over it. ${buildCompletedCodexGoalRemediation('Ultragoal preflight')}`,
    '- If a different active or incomplete Codex goal exists, finish/checkpoint that goal before starting this ultragoal; do not replace hidden Codex state from the shell.',
    '- Ultragoal does not call /goal clear. After a completed aggregate run, manually run /goal clear in the Codex UI before starting another ultragoal run in the same session/thread.',
    ...(finalStory
      ? finalStoryCompletionLines(goal, { aggregatePayload: true })
      : [
          '- This is not the final story: do not call update_goal yet; the aggregate Codex goal must remain active while later OMX stories remain.',
          '- Checkpoint this OMX story with a fresh get_goal snapshot whose objective matches the aggregate payload and whose status is active:',
          `  omx ultragoal checkpoint --goal-id ${goal.id} --status complete --evidence "<tests/files/PR evidence>" --codex-goal-json "<fresh get_goal JSON or path>"`,
        ]),
    finalStory
      ? '- After the final checkpoint command succeeds, treat `/goal clear` as the explicit terminal cleanup step before another same-thread goal.'
      : null,
    '- If blocked on a matching native Codex goal status, record a non-terminal blocker with: omx ultragoal checkpoint --goal-id ' + goal.id + ' --status blocked --evidence "<blocker evidence>" --codex-goal-json "<matching blocked get_goal JSON or path>". If failed, checkpoint with --status failed and the failure evidence; rerun complete-goals --retry-failed to resume.',
    '',
    'create_goal payload:',
    JSON.stringify(createPayload, null, 2),
    '',
    'Aggregate objective:',
    objective,
    '',
    'Current OMX story objective:',
    goal.objective,
  ].filter((line): line is string => line !== null).join('\n');
}
