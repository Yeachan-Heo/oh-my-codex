import { createHash } from 'node:crypto';
import { readdir, readFile, stat } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { codexHome } from '../utils/paths.js';
import {
  readSubagentTrackingState,
  type SubagentFinalOutputReference,
  type SubagentTrackingState,
  type TrackedSubagentThread,
} from './tracker.js';

export interface ExtractSubagentFinalOutputOptions {
  turnId?: string;
}

export type SubagentFinalOutputExtraction =
  | {
      ok: true;
      turnId?: string;
      itemId?: string;
      text: string;
      bytes: number;
      sha256: string;
    }
  | { ok: false; reason: string };

export type ResolveSubagentFinalOutputReferenceResult =
  | { ok: true; reference: SubagentFinalOutputReference }
  | { ok: false; reason: string };

export type SubagentOutputLookup =
  | { available: true; text: string; reference: SubagentFinalOutputReference }
  | { available: false; reason: string };

interface FinalAnswerCandidate {
  turnId?: string;
  itemId?: string;
  text: string;
  source: 'response_item' | 'event_msg';
}

function asObject(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function readNonEmptyString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

function extractMessageText(content: unknown): string | null {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return null;
  const parts: string[] = [];
  let found = false;
  for (const raw of content) {
    if (typeof raw === 'string') {
      parts.push(raw);
      found = true;
      continue;
    }
    const block = asObject(raw);
    if (!block) continue;
    const type = typeof block.type === 'string' ? block.type : '';
    if (type === 'output_text' || type === 'input_text' || type === 'text' || type === 'Text') {
      if (typeof block.text === 'string') {
        parts.push(block.text);
        found = true;
      }
    }
  }
  return found ? parts.join('\n') : null;
}

function formatFileError(error: unknown, path: string): string {
  const code = (error as NodeJS.ErrnoException | null)?.code;
  if (code === 'ENOENT') return `rollout file not found: ${path}`;
  const message = error instanceof Error ? error.message : String(error);
  return `rollout file unreadable: ${path}: ${message}`;
}

function selectFinalAnswerCandidate(
  candidates: FinalAnswerCandidate[],
  turnId: string | undefined,
): FinalAnswerCandidate | undefined {
  const matches = candidates.filter((candidate) => candidate.turnId === turnId);
  if (matches.length === 0) return undefined;
  const authoritative = matches.filter((candidate) => candidate.source === 'response_item');
  const pool = authoritative.length > 0 ? authoritative : matches;
  return pool[pool.length - 1];
}

/**
 * Extract the exact final answer text from a Codex rollout JSONL file.
 * Only `response_item` messages with `phase == "final_answer"` are authoritative;
 * legacy `event_msg item_completed` entries are accepted as a turn-id fallback.
 */
export async function extractSubagentFinalOutputFromRollout(
  rolloutPath: string,
  options: ExtractSubagentFinalOutputOptions = {},
): Promise<SubagentFinalOutputExtraction> {
  let raw: string;
  try {
    raw = await readFile(rolloutPath, 'utf8');
  } catch (error) {
    return { ok: false, reason: formatFileError(error, rolloutPath) };
  }

  const candidates: FinalAnswerCandidate[] = [];
  let currentTurnId: string | undefined;
  let malformedLines = 0;
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) continue;
    let record: Record<string, unknown> | null;
    try {
      record = asObject(JSON.parse(line));
    } catch {
      malformedLines += 1;
      continue;
    }
    if (!record) {
      malformedLines += 1;
      continue;
    }
    const payload = asObject(record.payload);
    if (!payload) continue;
    const recordType = readNonEmptyString(record.type);
    if (recordType === 'event_msg') {
      const eventTurnId = readNonEmptyString(payload.turn_id);
      if (eventTurnId) currentTurnId = eventTurnId;
      if (readNonEmptyString(payload.type) === 'item_completed') {
        const item = asObject(payload.item);
        if (item && readNonEmptyString(item.phase) === 'final_answer') {
          const text = extractMessageText(item.content)
            ?? (typeof item.text === 'string' ? item.text : null);
          if (text !== null) {
            candidates.push({
              turnId: eventTurnId ?? currentTurnId,
              itemId: readNonEmptyString(item.id),
              text,
              source: 'event_msg',
            });
          }
        }
      }
      continue;
    }
    if (recordType !== 'response_item') continue;
    if (readNonEmptyString(payload.type) !== 'message') continue;
    if (readNonEmptyString(payload.phase) !== 'final_answer') continue;
    const metadata = asObject(payload.internal_chat_message_metadata_passthrough);
    const recordMetadata = asObject(record.metadata);
    const retainedSource = asObject(recordMetadata?.retained_source);
    const retainedId = asObject(retainedSource?.id);
    const turnId = readNonEmptyString(metadata?.turn_id)
      ?? readNonEmptyString(payload.turn_id)
      ?? readNonEmptyString(retainedId?.turn_id)
      ?? currentTurnId;
    const itemId = readNonEmptyString(payload.id) ?? readNonEmptyString(retainedId?.message_id);
    const text = extractMessageText(payload.content)
      ?? (typeof payload.text === 'string' ? payload.text : null);
    if (text === null) continue;
    candidates.push({ turnId, itemId, text, source: 'response_item' });
  }

  const requestedTurnId = readNonEmptyString(options.turnId);
  let selected: FinalAnswerCandidate | undefined;
  if (requestedTurnId) {
    selected = selectFinalAnswerCandidate(candidates, requestedTurnId);
    if (!selected && candidates.length === 1 && !candidates[0]!.turnId) {
      selected = candidates[0];
    }
  } else {
    const latestTurnId = candidates[candidates.length - 1]?.turnId;
    selected = selectFinalAnswerCandidate(candidates, latestTurnId);
  }
  if (!selected) {
    const suffix = malformedLines > 0 ? ` (${malformedLines} malformed line(s) skipped)` : '';
    const reason = requestedTurnId
      ? `no final_answer for turn ${requestedTurnId} in rollout ${rolloutPath}${suffix}`
      : `no final_answer in rollout ${rolloutPath}${suffix}`;
    return { ok: false, reason };
  }
  return {
    ok: true,
    ...(selected.turnId ? { turnId: selected.turnId } : {}),
    ...(selected.itemId ? { itemId: selected.itemId } : {}),
    text: selected.text,
    bytes: Buffer.byteLength(selected.text, 'utf8'),
    sha256: createHash('sha256').update(selected.text, 'utf8').digest('hex'),
  };
}

async function listRolloutFiles(root: string): Promise<string[]> {
  const files: string[] = [];
  const queue = [root];
  while (queue.length > 0) {
    const dir = queue.pop();
    if (!dir) continue;
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        queue.push(path);
      } else if (entry.isFile() && entry.name.startsWith('rollout-') && entry.name.endsWith('.jsonl')) {
        files.push(path);
      }
    }
  }
  return files;
}

export async function findRolloutPathForThread(
  threadId: string,
  options: { codexHomeDir?: string } = {},
): Promise<string | null> {
  const normalizedThreadId = readNonEmptyString(threadId);
  if (!normalizedThreadId) return null;
  const home = readNonEmptyString(options.codexHomeDir) ?? codexHome();
  const files = await listRolloutFiles(join(home, 'sessions'));
  let latest: { path: string; mtimeMs: number } | null = null;
  for (const path of files) {
    if (!basename(path).includes(normalizedThreadId)) continue;
    const info = await stat(path).catch(() => null);
    if (!info?.isFile()) continue;
    if (!latest || info.mtimeMs > latest.mtimeMs) {
      latest = { path, mtimeMs: info.mtimeMs };
    }
  }
  return latest?.path ?? null;
}

async function rolloutMatchesThread(rolloutPath: string, threadId: string): Promise<boolean> {
  if (basename(rolloutPath).includes(threadId)) {
    const info = await stat(rolloutPath).catch(() => null);
    return Boolean(info?.isFile());
  }
  try {
    const raw = await readFile(rolloutPath, 'utf8');
    const firstLine = raw.split(/\r?\n/, 1)[0]?.trim();
    if (!firstLine) return false;
    const record = asObject(JSON.parse(firstLine));
    if (!record || readNonEmptyString(record.type) !== 'session_meta') return false;
    const payload = asObject(record.payload);
    return readNonEmptyString(payload?.id) === threadId
      || readNonEmptyString(payload?.session_id) === threadId;
  } catch {
    return false;
  }
}

export async function resolveSubagentFinalOutputReference(input: {
  threadId: string;
  rolloutPath?: string | null;
  turnId?: string | null;
  codexHomeDir?: string;
}): Promise<ResolveSubagentFinalOutputReferenceResult> {
  const threadId = readNonEmptyString(input.threadId);
  if (!threadId) return { ok: false, reason: 'missing subagent thread id' };
  const requestedTurnId = readNonEmptyString(input.turnId);

  let rolloutPath = readNonEmptyString(input.rolloutPath) ?? '';
  let extraction: SubagentFinalOutputExtraction | null = null;
  if (rolloutPath && await rolloutMatchesThread(rolloutPath, threadId)) {
    extraction = await extractSubagentFinalOutputFromRollout(rolloutPath, {
      ...(requestedTurnId ? { turnId: requestedTurnId } : {}),
    });
  }
  const shouldDiscover = !extraction || (!extraction.ok
    && (extraction.reason.startsWith('rollout file not found')
      || extraction.reason.startsWith('rollout file unreadable')));
  if (shouldDiscover) {
    const discovered = await findRolloutPathForThread(threadId, {
      ...(input.codexHomeDir ? { codexHomeDir: input.codexHomeDir } : {}),
    });
    if (discovered && discovered !== rolloutPath) {
      const alternative = await extractSubagentFinalOutputFromRollout(discovered, {
        ...(requestedTurnId ? { turnId: requestedTurnId } : {}),
      });
      if (alternative.ok) {
        rolloutPath = discovered;
        extraction = alternative;
      }
    }
  }
  if (!extraction?.ok) {
    return {
      ok: false,
      reason: extraction && rolloutPath
        ? extraction.reason
        : `rollout file not found for thread ${threadId}`,
    };
  }

  const turnId = extraction.turnId ?? requestedTurnId;
  if (!turnId) {
    return { ok: false, reason: `final_answer for thread ${threadId} has no turn_id` };
  }
  if (!extraction.itemId) {
    return { ok: false, reason: `final_answer for thread ${threadId} turn ${turnId} has no item_id` };
  }
  return {
    ok: true,
    reference: {
      thread_id: threadId,
      turn_id: turnId,
      item_id: extraction.itemId,
      rollout_path: rolloutPath,
      bytes: extraction.bytes,
      sha256: extraction.sha256,
    },
  };
}

function listTrackedSubagentThreads(
  state: SubagentTrackingState,
  threadId: string,
): TrackedSubagentThread[] {
  const candidates: TrackedSubagentThread[] = [];
  for (const session of Object.values(state.sessions)) {
    const thread = session.threads[threadId];
    if (thread?.kind === 'subagent') candidates.push(thread);
  }
  candidates.sort((left, right) => {
    const leftRecency = left.completed_at ?? left.last_seen_at ?? '';
    const rightRecency = right.completed_at ?? right.last_seen_at ?? '';
    return rightRecency.localeCompare(leftRecency);
  });
  return candidates;
}

function latestCompletedTurnId(threads: TrackedSubagentThread[]): string | undefined {
  for (const thread of threads) {
    const turnId = readNonEmptyString(thread.last_completed_turn_id);
    if (turnId) return turnId;
  }
  return undefined;
}

function anyReferenceForThread(thread: TrackedSubagentThread): SubagentFinalOutputReference | undefined {
  const refs = thread.final_output_refs ?? {};
  const keys = Object.keys(refs);
  return keys.length > 0 ? refs[keys[keys.length - 1]!] : undefined;
}

export async function readSubagentOutput(
  cwd: string,
  threadId: string,
  options: { turnId?: string } = {},
): Promise<SubagentOutputLookup> {
  const normalizedThreadId = readNonEmptyString(threadId);
  if (!normalizedThreadId) {
    return { available: false, reason: 'missing subagent thread id' };
  }
  const state = await readSubagentTrackingState(cwd);
  const threads = listTrackedSubagentThreads(state, normalizedThreadId);
  if (threads.length === 0) {
    return {
      available: false,
      reason: `no recorded final output reference for thread ${normalizedThreadId}`,
    };
  }
  const requestedTurnId = readNonEmptyString(options.turnId);
  let reference: SubagentFinalOutputReference | undefined;
  if (requestedTurnId) {
    for (const thread of threads) {
      reference = thread.final_output_refs?.[requestedTurnId];
      if (reference) break;
    }
  } else {
    const latestTurnId = latestCompletedTurnId(threads);
    if (latestTurnId) {
      for (const thread of threads) {
        reference = thread.final_output_refs?.[latestTurnId];
        if (reference) break;
      }
      if (!reference) {
        return {
          available: false,
          reason: `no recorded final output reference for thread ${normalizedThreadId} turn ${latestTurnId}`,
        };
      }
    } else {
      for (const thread of threads) {
        reference = anyReferenceForThread(thread);
        if (reference) break;
      }
    }
  }
  if (!reference) {
    return {
      available: false,
      reason: requestedTurnId
        ? `no recorded final output reference for thread ${normalizedThreadId} turn ${requestedTurnId}`
        : `no recorded final output reference for thread ${normalizedThreadId}`,
    };
  }

  const extraction = await extractSubagentFinalOutputFromRollout(reference.rollout_path, {
    turnId: reference.turn_id,
  });
  if (!extraction.ok) {
    return { available: false, reason: extraction.reason };
  }
  if (extraction.sha256 !== reference.sha256) {
    return {
      available: false,
      reason: `sha256 mismatch for thread ${normalizedThreadId} turn ${reference.turn_id}: expected ${reference.sha256}, got ${extraction.sha256}`,
    };
  }
  if (extraction.bytes !== reference.bytes) {
    return {
      available: false,
      reason: `byte length mismatch for thread ${normalizedThreadId} turn ${reference.turn_id}: expected ${reference.bytes}, got ${extraction.bytes}`,
    };
  }
  if (extraction.itemId && extraction.itemId !== reference.item_id) {
    return {
      available: false,
      reason: `item_id mismatch for thread ${normalizedThreadId} turn ${reference.turn_id}: expected ${reference.item_id}, got ${extraction.itemId}`,
    };
  }
  return { available: true, text: extraction.text, reference };
}
