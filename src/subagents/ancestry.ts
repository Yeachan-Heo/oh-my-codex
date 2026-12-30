type JsonObject = Record<string, unknown>;

import { indexSessionTranscriptsById, readSessionTranscriptLines, resolveSessionTranscript, type SessionTranscript } from '../session-history/transcript.js';
import { normalizeSessionId, readSessionPointer, resolveSessionPointerContext } from '../hooks/session.js';

/** Read the first exact-ID session_meta record from the local transcript library. */
export async function readLocalSessionMeta(
  threadId: string,
  cwd: string,
  exactTranscriptPath?: string,
  transcriptsById?: ReadonlyMap<string, SessionTranscript | null>,
): Promise<SessionMetadata | null> {
  try {
    let transcriptPath: string;
    if (exactTranscriptPath !== undefined) {
      transcriptPath = exactTranscriptPath;
    } else if (transcriptsById) {
      const transcript = transcriptsById.get(threadId);
      if (!transcript) return null;
      transcriptPath = transcript.path;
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
  const candidateRootAliases = [...new Set([state?.session_id, state?.native_session_id, state?.owner_omx_session_id,
    state?.owner_codex_session_id, state?.codex_session_id]
    .map(normalizeSessionId).filter((value): value is string => Boolean(value)))];
  let transcriptIndex: Promise<Map<string, SessionTranscript | null>> | undefined;
  const readMetadata = memoizeSessionMetadataReader(async (id) => {
    if (id === threadId && exactInitialTranscriptPath) {
      return readLocalSessionMeta(id, cwd, exactInitialTranscriptPath);
    }
    transcriptIndex ??= indexSessionTranscriptsById({ cwd });
    return readLocalSessionMeta(id, cwd, undefined, await transcriptIndex);
  });
  const rootAliases = [rootThreadId];
  for (const alias of candidateRootAliases) {
    if (alias === rootThreadId) continue;
    const aliasProof = await resolveSubagentOwnershipProof({
      threadId: alias,
      rootThreadId: alias,
      requireRootMetadata: true,
      readSessionMeta: readMetadata,
    });
    if (aliasProof.ownership === 'leader') rootAliases.push(alias);
  }
  return {
    ...await resolveSubagentOwnershipProof({
      threadId,
      rootThreadId,
      rootAliases,
      readSessionMeta: readMetadata,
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
  rootThreadId?: string;
}

export interface SessionMetadata {
  type: 'session_meta';
  payload: unknown;
}

/** Reuse exact-ID transcript evidence only for the lifetime of one ownership proof. */
export function memoizeSessionMetadataReader(
  readSessionMeta: (threadId: string) => Promise<SessionMetadata | null>,
): (threadId: string) => Promise<SessionMetadata | null> {
  const reads = new Map<string, Promise<SessionMetadata | null>>();
  return (threadId) => {
    let read = reads.get(threadId);
    if (!read) {
      read = Promise.resolve().then(() => readSessionMeta(threadId));
      reads.set(threadId, read);
    }
    return read;
  };
}

export interface ResolveSubagentOwnershipOptions {
  threadId: string;
  rootThreadId: string;
  rootAliases?: readonly string[];
  /** Require the selected root itself to have exact, root-shaped session metadata. */
  requireRootMetadata?: boolean;
  readSessionMeta: (threadId: string) => Promise<SessionMetadata | null>;
}

/** Follow exact session_meta Parent links until a selected root or root record is reached. */
async function walkParentChain(
  threadId: string,
  readSessionMeta: ResolveSubagentOwnershipOptions['readSessionMeta'],
  rootIds: ReadonlySet<string>,
  allowRootRecord: boolean,
): Promise<{ rootThreadId: string; threadIds: string[] } | null> {
  const seen = new Set([threadId]);
  const threadIds: string[] = [];
  let current = threadId;
  while (true) {
    let metadata: SessionMetadata | null;
    try {
      metadata = await readSessionMeta(current);
    } catch {
      return null;
    }
    const payload = object(metadata?.payload);
    if (metadata?.type !== 'session_meta' || !payload || nonEmptyString(payload.id) !== current) return null;
    const parent = parentIds(payload);
    if (parent.conflicting) return null;
    if (!parent.parentId) {
      return allowRootRecord && isProvenRootSessionMetadata(payload, current)
        ? { rootThreadId: current, threadIds }
        : null;
    }
    threadIds.push(current);
    if (rootIds.has(parent.parentId)) return { rootThreadId: parent.parentId, threadIds };
    if (seen.has(parent.parentId)) return null;
    seen.add(parent.parentId);
    current = parent.parentId;
  }
}

/** Prove a child chain up to the exact root-shaped session_meta record. */
export async function resolveSubagentOwnershipToRootProof(
  options: Pick<ResolveSubagentOwnershipOptions, 'threadId' | 'readSessionMeta'>,
): Promise<SubagentOwnershipProof> {
  const threadId = nonEmptyString(options.threadId);
  if (!threadId) return { ownership: 'unknown', provenSubagentThreadIds: [] };
  const proof = await walkParentChain(threadId, options.readSessionMeta, new Set(), true);
  if (!proof) return { ownership: 'unknown', provenSubagentThreadIds: [] };
  return proof.threadIds.length > 0
    ? { ownership: 'subagent', rootThreadId: proof.rootThreadId, provenSubagentThreadIds: proof.threadIds }
    : { ownership: 'leader', rootThreadId: proof.rootThreadId, provenSubagentThreadIds: [] };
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

function parentIds(payloadValue: unknown): { parentId?: string; conflicting: boolean; declared: boolean } {
  const payload = object(payloadValue);
  if (!payload) return { conflicting: false, declared: false };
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
  if (declarations.some((value) => !nonEmptyString(value))) return { conflicting: true, declared: true };
  const values = declarations.map((value) => nonEmptyString(value) as string);
  const distinct = new Set(values);
  return { parentId: values[0], conflicting: distinct.size > 1, declared: declarations.length > 0 };
}

function isProvenRootSessionMetadata(payload: JsonObject, threadId: string): boolean {
  const sourceValue = payload.source;
  const source = object(sourceValue);
  const sourceName = nonEmptyString(sourceValue)?.toLowerCase();
  const knownRootSource = sourceName !== undefined
    && ['cli', 'vscode', 'exec', 'mcp', 'appserver'].includes(sourceName);
  const hasRootSource = knownRootSource || Boolean(nonEmptyString(source?.custom));
  const hasChildShape = Object.hasOwn(source ?? {}, 'subagent_spawn')
    || Object.hasOwn(source ?? {}, 'subagent')
    || nonEmptyString(payload.thread_source)?.toLowerCase() === 'subagent';
  const parent = parentIds(payload);
  return nonEmptyString(payload.id) === threadId
    && hasRootSource
    && !hasChildShape
    && !parent.declared
    && !parent.conflicting;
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
  if (roots.has(threadId)) {
    let metadata: SessionMetadata | null;
    try {
      metadata = await options.readSessionMeta(threadId);
    } catch {
      return unknown;
    }
    const payload = object(metadata?.payload);
    return metadata?.type === 'session_meta' && payload && isProvenRootSessionMetadata(payload, threadId)
      ? { ownership: 'leader', provenSubagentThreadIds: [] }
      : unknown;
  }

  const proof = await walkParentChain(threadId, options.readSessionMeta, roots, false);
  if (!proof) return unknown;
  if (options.requireRootMetadata) {
    let rootMetadata: SessionMetadata | null;
    try {
      rootMetadata = await options.readSessionMeta(proof.rootThreadId);
    } catch {
      return unknown;
    }
    const rootPayload = object(rootMetadata?.payload);
    if (rootMetadata?.type !== 'session_meta' || !rootPayload || !isProvenRootSessionMetadata(rootPayload, proof.rootThreadId)) {
      return unknown;
    }
  }
  return { ownership: 'subagent', provenSubagentThreadIds: proof.threadIds };
}

/** Backward-compatible classification-only resolver. */
export async function resolveSubagentOwnership(
  options: ResolveSubagentOwnershipOptions,
): Promise<SubagentOwnership> {
  return (await resolveSubagentOwnershipProof(options)).ownership;
}
