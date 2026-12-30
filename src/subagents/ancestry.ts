type JsonObject = Record<string, unknown>;

import { resolveSessionTranscript } from '../session-history/transcript.js';
import { readSessionTranscriptLines } from '../session-history/transcript.js';
import { normalizeSessionId, readSessionPointer, resolveSessionPointerContext } from '../hooks/session.js';

/** Read the first exact-ID session_meta record from the local transcript library. */
export async function readLocalSessionMeta(threadId: string, cwd: string, exactTranscriptPath?: string): Promise<SessionMetadata | null> {
  try {
    let transcriptPath: string;
    if (exactTranscriptPath !== undefined) {
      transcriptPath = exactTranscriptPath;
    } else {
      const transcript = await resolveSessionTranscript({ session: threadId, cwd });
      if (transcript.id !== threadId) return null;
      transcriptPath = transcript.path;
    }
    for await (const line of readSessionTranscriptLines(transcriptPath)) {
      let value: unknown;
      try { value = JSON.parse(line); } catch { return null; }
      const record = object(value);
      if (!record) return null;
      if (record.type === 'session_meta') return { type: 'session_meta', payload: record.payload };
      return null;
    }
  } catch {
    return null;
  }
  return null;
}

/** Resolve only against the usable pointer selected for this cwd and exact session. */
export async function resolveSelectedSubagentOwnership(
  cwd: string,
  sessionId: string,
  threadId: string,
): Promise<SubagentOwnership> {
  return (await resolveSelectedSubagentOwnershipProof(cwd, sessionId, threadId)).ownership;
}

/** Resolve selected ownership and retain the exact child-to-root chain for safe tracker repair. */
export async function resolveSelectedSubagentOwnershipProof(
  cwd: string,
  sessionId: string,
  threadId: string,
  exactInitialTranscriptPath?: string,
  selectedPointer?: Awaited<ReturnType<typeof readSessionPointer>>,
): Promise<SubagentOwnershipProof & { rootThreadId?: string; rootAliases: string[] }> {
  const pointer = selectedPointer ?? await readSessionPointer(resolveSessionPointerContext(cwd)).catch(() => null);
  const state = pointer?.status === 'usable' ? pointer.state : undefined;
  const rootThreadId = normalizeSessionId(state?.native_session_id);
  if (!rootThreadId || normalizeSessionId(state?.session_id) !== normalizeSessionId(sessionId)) {
    return { ownership: 'unknown', provenSubagentThreadIds: [], rootAliases: [] };
  }
  const rootAliases = [state?.session_id, state?.native_session_id, state?.owner_omx_session_id,
    state?.owner_codex_session_id, state?.codex_session_id]
    .map(normalizeSessionId).filter((value): value is string => Boolean(value));
  return {
    ...await resolveSubagentOwnershipProof({
      threadId,
      rootThreadId,
      rootAliases,
      readSessionMeta: (id) => readLocalSessionMeta(id, cwd, id === threadId ? exactInitialTranscriptPath : undefined),
    }),
    rootThreadId,
    rootAliases,
  };
}

export type SubagentOwnership = 'leader' | 'subagent' | 'unknown';

export interface SubagentOwnershipProof {
  ownership: SubagentOwnership;
  /** Exact, fully verified child-to-root IDs. Empty unless ownership is proven. */
  provenSubagentThreadIds: string[];
}

export interface SessionMetadata {
  type: 'session_meta';
  payload: unknown;
}

export interface ResolveSubagentOwnershipOptions {
  threadId: string;
  rootThreadId: string;
  rootAliases?: readonly string[];
  readSessionMeta: (threadId: string) => Promise<SessionMetadata | null>;
}

function object(value: unknown): JsonObject | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as JsonObject
    : null;
}

function nonEmptyString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const result = value.trim();
  return result || undefined;
}

function parentIds(payloadValue: unknown): { parentId?: string; conflicting: boolean } {
  const payload = object(payloadValue);
  if (!payload) return { conflicting: false };
  const source = object(payload.source);
  const subagent = object(source?.subagent);
  const threadSpawn = object(subagent?.thread_spawn);
  const declarations: unknown[] = [];
  const add = (record: JsonObject | null | undefined, key: string) => {
    if (record && Object.hasOwn(record, key)) declarations.push(record[key]);
  };
  add(payload, 'parent_thread_id');
  add(object(source?.subagent_spawn), 'parent_thread_id');
  add(threadSpawn, 'parent_thread_id');
  add(subagent, 'parent_thread_id');
  if (declarations.some((value) => !nonEmptyString(value))) return { conflicting: true };
  const values = declarations.map((value) => nonEmptyString(value) as string);
  const distinct = new Set(values);
  return { parentId: values[0], conflicting: distinct.size > 1 };
}

/** Prove ownership by following exact, self-identified metadata to the selected root. */
export async function resolveSubagentOwnershipProof(
  options: ResolveSubagentOwnershipOptions,
): Promise<SubagentOwnershipProof> {
  const unknown: SubagentOwnershipProof = { ownership: 'unknown', provenSubagentThreadIds: [] };
  const threadId = nonEmptyString(options.threadId);
  const rootId = nonEmptyString(options.rootThreadId);
  if (!threadId || !rootId) return unknown;
  const roots = new Set([rootId, ...(options.rootAliases ?? []).map(nonEmptyString).filter((id): id is string => Boolean(id))]);
  if (roots.has(threadId)) return { ownership: 'leader', provenSubagentThreadIds: [] };

  const seen = new Set<string>([threadId]);
  const provenSubagentThreadIds: string[] = [];
  let current = threadId;
  while (true) {
    let metadata: SessionMetadata | null;
    try {
      metadata = await options.readSessionMeta(current);
    } catch {
      return unknown;
    }
    if (!metadata || metadata.type !== 'session_meta') return unknown;
    const payload = object(metadata.payload);
    if (!payload || nonEmptyString(payload.id) !== current) return unknown;
    const parent = parentIds(payload);
    if (parent.conflicting || !parent.parentId) return unknown;
    if (roots.has(parent.parentId)) {
      return { ownership: 'subagent', provenSubagentThreadIds: [...provenSubagentThreadIds, current] };
    }
    if (seen.has(parent.parentId)) return unknown;
    provenSubagentThreadIds.push(current);
    seen.add(parent.parentId);
    current = parent.parentId;
  }
}

/** Backward-compatible classification-only resolver. */
export async function resolveSubagentOwnership(
  options: ResolveSubagentOwnershipOptions,
): Promise<SubagentOwnership> {
  return (await resolveSubagentOwnershipProof(options)).ownership;
}
