import { closeSync, openSync, readSync } from 'node:fs';
import { basename, join } from 'node:path';
import { normalizeSessionId } from '../hooks/session.js';
import { listRolloutFiles, resolveSessionSearchCodexHomeDirs } from '../session-history/search.js';
import type { SessionState } from '../hooks/session.js';
import type { SubagentTrackingState } from './tracker.js';

const MAX_SESSION_META_LINE_BYTES = 256 * 1024;
const ROOT_SESSION_SOURCES = new Set(['cli', 'vscode', 'exec', 'mcp', 'appserver']);

export type ThreadOwnership = 'leader' | 'subagent' | 'unknown';

type JsonObject = Record<string, unknown>;

function object(value: unknown): JsonObject | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as JsonObject
    : null;
}

function stringValue(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed || undefined;
}

function readBoundedFirstLineSync(path: string): string {
  const fd = openSync(path, 'r');
  try {
    const chunks: Buffer[] = [];
    const buffer = Buffer.alloc(Math.min(8192, MAX_SESSION_META_LINE_BYTES));
    let totalBytesRead = 0;
    while (totalBytesRead < MAX_SESSION_META_LINE_BYTES) {
      const bytesRead = readSync(
        fd,
        buffer,
        0,
        Math.min(buffer.length, MAX_SESSION_META_LINE_BYTES - totalBytesRead),
        totalBytesRead,
      );
      if (bytesRead <= 0) break;
      totalBytesRead += bytesRead;
      const chunk = buffer.subarray(0, bytesRead);
      const newlineOffset = chunk.indexOf(0x0a);
      if (newlineOffset >= 0) {
        chunks.push(Buffer.from(chunk.subarray(0, newlineOffset)));
        break;
      }
      chunks.push(Buffer.from(chunk));
    }
    return Buffer.concat(chunks).toString('utf-8').replace(/\r$/, '');
  } finally {
    closeSync(fd);
  }
}

function readSessionMetaPayload(path: string): JsonObject | null {
  try {
    const firstLine = readBoundedFirstLineSync(path).trim();
    if (!firstLine) return null;
    const record = object(JSON.parse(firstLine));
    if (stringValue(record?.type) !== 'session_meta') return null;
    return object(record?.payload);
  } catch {
    return null;
  }
}

function parentDeclarationCount(payload: JsonObject): number {
  const source = object(payload.source);
  const subagent = object(source?.subagent);
  const threadSpawn = object(subagent?.thread_spawn);
  const subagentSpawn = object(source?.subagent_spawn);
  let count = 0;
  for (const record of [payload, subagent, threadSpawn, subagentSpawn]) {
    if (record && Object.hasOwn(record, 'parent_thread_id')) count += 1;
  }
  return count;
}

export function hasChildSessionShape(payload: Record<string, unknown>): boolean {
  const sourceValue = payload.source;
  const source = object(sourceValue);
  if (Object.hasOwn(source ?? {}, 'subagent') || Object.hasOwn(source ?? {}, 'subagent_spawn')) {
    return true;
  }
  if (stringValue(sourceValue)?.toLowerCase() === 'subagent') return true;
  return stringValue(payload.thread_source)?.toLowerCase() === 'subagent';
}

export function isProvenRootSessionPayload(payload: JsonObject, threadId: string): boolean {
  if (normalizeSessionId(payload.id) !== threadId) return false;
  if (parentDeclarationCount(payload) > 0) return false;
  if (hasChildSessionShape(payload)) return false;
  const sourceValue = payload.source;
  const sourceName = stringValue(sourceValue)?.toLowerCase();
  const source = object(sourceValue);
  return (sourceName !== undefined && ROOT_SESSION_SOURCES.has(sourceName))
    || Boolean(stringValue(source?.custom));
}

async function readTranscriptSessionMetaById(cwd: string, threadId: string): Promise<JsonObject | null> {
  const homes = await resolveSessionSearchCodexHomeDirs({ cwd }).catch(() => [] as string[]);
  for (const home of homes) {
    for (const segment of ['sessions', 'archived_sessions']) {
      const files = await listRolloutFiles(join(home, segment)).catch(() => [] as string[]);
      for (const file of files) {
        if (!basename(file).includes(threadId)) continue;
        const payload = readSessionMetaPayload(file);
        if (payload && normalizeSessionId(payload.id) === threadId) return payload;
      }
    }
  }
  return null;
}

function selectedPointerRootAliases(pointerState: SessionState | undefined): Set<string> {
  if (!pointerState) return new Set();
  return new Set([
    pointerState.session_id,
    pointerState.native_session_id,
    pointerState.previous_native_session_id,
    pointerState.owner_omx_session_id,
    pointerState.owner_codex_session_id,
    pointerState.codex_session_id,
  ].map(normalizeSessionId).filter((value): value is string => Boolean(value)));
}

export async function isProvenRootThreadTranscript(cwd: string, threadId: string): Promise<boolean> {
  const normalizedThreadId = normalizeSessionId(threadId);
  if (!normalizedThreadId) return false;
  const payload = await readTranscriptSessionMetaById(cwd, normalizedThreadId);
  return Boolean(payload && isProvenRootSessionPayload(payload, normalizedThreadId));
}

/**
 * Resolve notify thread ownership from already-recorded child state or exact
 * root transcript metadata. The session pointer alone is never root proof.
 */
export async function resolveNotifyThreadOwnership(options: {
  cwd: string;
  sessionId: string;
  threadId: string;
  pointerState?: SessionState;
  trackerState?: SubagentTrackingState;
}): Promise<ThreadOwnership> {
  const sessionId = normalizeSessionId(options.sessionId);
  const threadId = normalizeSessionId(options.threadId);
  if (!sessionId || !threadId) return 'unknown';

  const existing = options.trackerState?.sessions?.[sessionId]?.threads?.[threadId];
  if (existing?.kind === 'subagent') return 'subagent';

  const rootAliases = selectedPointerRootAliases(options.pointerState);
  const isSelectedRootThread = rootAliases.has(threadId) || threadId === sessionId;
  if (!isSelectedRootThread) return 'unknown';

  return await isProvenRootThreadTranscript(options.cwd, threadId) ? 'leader' : 'unknown';
}
