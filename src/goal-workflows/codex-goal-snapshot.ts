import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

export type CodexGoalSnapshotStatus = 'active' | 'complete' | 'cancelled' | 'failed' | 'blocked' | 'unknown';

export interface CodexGoalSnapshot {
  available: boolean;
  objective?: string;
  status?: CodexGoalSnapshotStatus;
  tokenBudget?: number;
  remainingTokens?: number | null;
  unavailableReason?: 'db_schema_context_error' | 'tool_unavailable' | 'tool_error';
  errorMessage?: string;
  raw: unknown;
}

export interface CodexGoalReconciliation {
  ok: boolean;
  snapshot: CodexGoalSnapshot;
  warnings: string[];
  errors: string[];
}

export interface ReconcileCodexGoalOptions {
  expectedObjective: string;
  acceptedObjectives?: readonly string[];
  allowedStatuses?: readonly CodexGoalSnapshotStatus[];
  requireSnapshot?: boolean;
  requireComplete?: boolean;
}

export class CodexGoalSnapshotError extends Error {}

function safeObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function safeString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function safeNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function normalizeStatus(value: unknown): CodexGoalSnapshotStatus {
	const status = safeString(value).toLowerCase();
	if (status === 'complete' || status === 'completed' || status === 'done') return 'complete';
	if (status === 'cancelled' || status === 'canceled') return 'cancelled';
	if (status === 'failed' || status === 'failure') return 'failed';
	if (status === 'blocked') return 'blocked';
	if (status === 'active' || status === 'in_progress' || status === 'pending' || status === 'running') return 'active';
	return 'unknown';
}

function normalizeObjective(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function extractErrorMessage(value: unknown): string {
  const root = safeObject(value);
  const candidates = [
    root.error,
    root.message,
    root.errorMessage,
    root.stderr,
    safeObject(root.error).message,
    safeObject(root.error).error,
  ];
  return candidates.map(safeString).find(Boolean) ?? '';
}

export function isCodexGoalDbSchemaContextError(message: string | undefined): boolean {
  const normalized = safeString(message).toLowerCase();
  return Boolean(normalized)
    && (
      normalized.includes('no such table: thread_goals')
      || (normalized.includes('thread_goals') && /\b(?:sqlite|sql|schema|table|database|db)\b/.test(normalized))
      || /\b(?:codex goal|goal)\b.*\b(?:db|database|schema|context)\b.*\b(?:unavailable|missing|failed|error)\b/.test(normalized)
    );
}

function classifyGoalToolError(message: string): NonNullable<CodexGoalSnapshot['unavailableReason']> {
  if (isCodexGoalDbSchemaContextError(message)) return 'db_schema_context_error';
  if (/native nested tool inventory did not return one matching catalog record/i.test(message)) return 'tool_unavailable';
  return 'tool_error';
}

// Native tool calls may be copied as their full tool response rather than just
// structuredContent. Prefer the structured payload; never interpret transport
// metadata as an active goal.
function hasRecognizableGoalResponseShape(value: unknown): boolean {
  const root = safeObject(value);
  if (Object.hasOwn(root, 'goal')) {
    if (root.goal === null || root.goal === false) return true;
    const goal = safeObject(root.goal);
    if (safeString(goal.objective ?? goal.goal ?? goal.description)) return true;
    if (normalizeStatus(goal.status) !== 'unknown') return true;
  }
  if (safeString(root.objective)) return true;
  if (normalizeStatus(root.status) !== 'unknown') return true;

  const explicitError = [
    root.error,
    root.errorMessage,
    root.stderr,
    safeObject(root.error).message,
    safeObject(root.error).error,
  ].map(safeString).find(Boolean);
  if (explicitError) return true;

  const message = safeString(root.message);
  return Boolean(message)
    && (isCodexGoalDbSchemaContextError(message)
      || /native nested tool inventory did not return one matching catalog record/i.test(message));
}

// A failed native call can carry its diagnostic as plain text. Keep known goal-tool
// diagnostics so they are classified instead of discarded as transport text.
function recognizableTextDiagnostic(text: string): Record<string, unknown> | null {
  const diagnostic = { message: text.trim() };
  return hasRecognizableGoalResponseShape(diagnostic) ? diagnostic : null;
}

export function unwrapNativeGoalResponse(value: unknown): unknown {
  const root = safeObject(value);
  if (Object.hasOwn(root, 'structuredContent') && hasRecognizableGoalResponseShape(root.structuredContent)) {
    return root.structuredContent;
  }
  if (hasRecognizableGoalResponseShape(value)) return value;
  if (typeof root.content === 'string') {
    try {
      const parsed: unknown = JSON.parse(root.content);
      if (hasRecognizableGoalResponseShape(parsed)) return parsed;
    } catch {
      // Transport content is not always JSON.
      const diagnostic = recognizableTextDiagnostic(root.content);
      if (diagnostic) return diagnostic;
    }
  }
  if (Array.isArray(root.content)) {
    for (const part of root.content) {
      const item = safeObject(part);
      if (item.type !== 'text' || typeof item.text !== 'string') continue;
      try {
        const parsed: unknown = JSON.parse(item.text);
        if (hasRecognizableGoalResponseShape(parsed)) return parsed;
      } catch {
        const diagnostic = recognizableTextDiagnostic(item.text);
        if (diagnostic) return diagnostic;
      }
    }
  }
  return value;
}

/** The CLI passes a parsed snapshot, while direct checkpoint callers pass native JSON. */
export function isExplicitNullGoalReadback(value: unknown): boolean {
  const input = safeObject(value);
  const raw = input.available === false && Object.hasOwn(input, 'raw') ? input.raw : value;
  const response = safeObject(unwrapNativeGoalResponse(raw));
  return response.goal === null && !extractErrorMessage(response);
}

export function parseCodexGoalSnapshot(value: unknown): CodexGoalSnapshot {
  const unwrapped = unwrapNativeGoalResponse(value);
  if (unwrapped !== value) {
    const snapshot = parseCodexGoalSnapshot(unwrapped);
    return { ...snapshot, raw: value };
  }
  const root = safeObject(value);
  const hasGoalProperty = Object.hasOwn(root, 'goal');
  const goalValue = hasGoalProperty ? root.goal : value;
  const errorMessage = hasGoalProperty && goalValue !== null && goalValue !== undefined && goalValue !== false
    ? ''
    : extractErrorMessage(value);
  if (!hasGoalProperty && errorMessage) {
    return {
      available: false,
      unavailableReason: classifyGoalToolError(errorMessage),
      errorMessage,
      raw: value,
    };
  }
  if (goalValue === null || goalValue === undefined || goalValue === false) {
    if (errorMessage) {
      return {
        available: false,
        unavailableReason: classifyGoalToolError(errorMessage),
        errorMessage,
        raw: value,
      };
    }
    return { available: false, raw: value };
  }

  const goal = safeObject(goalValue);
  if (Object.keys(goal).length === 0 && !Object.hasOwn(root, 'objective') && !Object.hasOwn(root, 'status')) {
    return { available: false, raw: value };
  }
  const objective = safeString(
    goal.objective
    ?? goal.goal
    ?? goal.description
    ?? root.objective,
  );
  const status = normalizeStatus(goal.status ?? root.status);
  const tokenBudget = safeNumber(
    goal.token_budget
    ?? goal.tokenBudget
    ?? root.token_budget
    ?? root.tokenBudget,
  );
  const remainingTokens = safeNumber(root.remainingTokens ?? root.remaining_tokens);

  return {
    available: Boolean(objective || status !== 'unknown'),
    ...(objective ? { objective } : {}),
    status,
    ...(tokenBudget !== undefined ? { tokenBudget } : {}),
    remainingTokens: remainingTokens ?? null,
    raw: value,
  };
}

export async function readCodexGoalSnapshotInput(raw: string | undefined, cwd = process.cwd()): Promise<CodexGoalSnapshot | null> {
  if (!raw?.trim()) return null;
  const trimmed = raw.trim();
  try {
    return parseCodexGoalSnapshot(JSON.parse(trimmed));
  } catch {
    const path = resolve(cwd, trimmed);
    if (!existsSync(path)) {
      throw new CodexGoalSnapshotError(`Codex goal snapshot is neither valid JSON nor a readable path: ${trimmed}`);
    }
    try {
      return parseCodexGoalSnapshot(JSON.parse(await readFile(path, 'utf-8')));
    } catch (error) {
      throw new CodexGoalSnapshotError(`Codex goal snapshot path does not contain valid JSON: ${trimmed}${error instanceof Error ? ` (${error.message})` : ''}`);
    }
  }
}

export function reconcileCodexGoalSnapshot(
  snapshot: CodexGoalSnapshot | null | undefined,
  options: ReconcileCodexGoalOptions,
): CodexGoalReconciliation {
  const effectiveSnapshot = snapshot ?? { available: false, raw: null };
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!effectiveSnapshot.available) {
    const detail = effectiveSnapshot.errorMessage ? ` Last get_goal error: ${effectiveSnapshot.errorMessage}.` : '';
    const diagnostic = effectiveSnapshot.unavailableReason === 'db_schema_context_error'
      ? ' Codex goal state is unavailable due to a DB/schema/context error; this is distinct from a normal missing or incomplete goal.'
      : '';
    const message = `Codex goal snapshot is absent or reports no active goal/null; call get_goal and pass its JSON with --codex-goal-json. Preserve existing work and do not mark complete from OMX state alone.${diagnostic}${detail}`;
    if (options.requireSnapshot) errors.push(message);
    else warnings.push(message);
    return { ok: errors.length === 0, snapshot: effectiveSnapshot, warnings, errors };
  }

  const expected = normalizeObjective(options.expectedObjective);
  const accepted = new Set([
    expected,
    ...(options.acceptedObjectives ?? []).map((objective) => normalizeObjective(objective)),
  ].filter(Boolean));
  const actual = normalizeObjective(effectiveSnapshot.objective ?? '');
  if (!actual) {
    errors.push('Codex goal snapshot is missing objective text.');
  } else if (!accepted.has(actual)) {
    errors.push(`Codex goal objective mismatch: expected "${expected}", got "${actual}".`);
  }

  const allowed = options.allowedStatuses ?? (options.requireComplete ? ['complete'] : ['active', 'complete']);
  const actualStatus = effectiveSnapshot.status ?? 'unknown';
  if (!allowed.includes(actualStatus)) {
    errors.push(`Codex goal status mismatch: expected ${allowed.join(' or ')}, got ${actualStatus}.`);
  }
  if (options.requireComplete && actualStatus !== 'complete') {
    errors.push(`Codex goal is not complete; call update_goal({status: "complete"}) only after the objective is actually complete, then pass the fresh get_goal JSON.`);
  }

  return { ok: errors.length === 0, snapshot: effectiveSnapshot, warnings, errors };
}

export function formatCodexGoalReconciliation(reconciliation: CodexGoalReconciliation): string {
  const parts = [...reconciliation.errors, ...reconciliation.warnings];
  return parts.join(' ');
}

export function buildCodexGoalTerminalCleanupNotice(workflowLabel: string): string {
  return [
    `${workflowLabel}: Codex goal is complete and OMX durable workflow artifacts are complete.`,
    'Terminal next step for another goal in this same Codex thread/session: run /goal clear in the Codex UI before calling create_goal for the next OMX goal.',
    'OMX shell commands and hooks do not call /goal clear or hidden thread/goal/clear routes; if a future Codex tool surface exposes explicit clear/reset, use that tool instead.',
  ].join('\n');
}

export function buildCompletedCodexGoalRemediation(workflowLabel: string): string {
  return `${workflowLabel}: get_goal reports a completed Codex goal still attached to this thread. Run /goal clear in the Codex UI before starting another goal in this same thread/session; OMX did not and cannot clear hidden Codex goal state from shell/hooks.`;
}
