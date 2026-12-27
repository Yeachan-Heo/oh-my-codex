import { readFile, readdir, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { resolveSessionTranscript, type SessionTranscript } from './transcript.js';

const OMX_SESSION_ID_PATTERN = /^omx-\d{13}-[a-z0-9]{6}$/i;
const NATIVE_SESSION_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAILY_LOG_PATTERN = /^omx-\d{4}-\d{2}-\d{2}\.jsonl$/;

export interface OmxResumeLifecycleRecord {
  event?: unknown;
  session_id?: unknown;
  native_session_id?: unknown;
  cwd?: unknown;
  effective_cwd?: unknown;
  timestamp?: unknown;
  started_at?: unknown;
  ended_at?: unknown;
  sourceFile?: string;
}

export interface OmxResumeMapping {
  omxSessionId: string;
  nativeSessionId: string;
  transcriptPath: string;
  transcriptCwd: string | null;
  lifecycleCwds: string[];
  effectiveCwds: string[];
}

export interface LatestOmxResumeMapping extends OmxResumeMapping {
  startedAt: string;
}

export class OmxResumeResolutionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OmxResumeResolutionError';
  }
}

export function isWellFormedOmxSessionId(value: string): boolean {
  return OMX_SESSION_ID_PATTERN.test(value);
}

function isLifecycleRecord(record: OmxResumeLifecycleRecord): boolean {
  if (
    record.event === 'session_start'
    || record.event === 'session_start_reconciled'
    || record.event === 'session_end'
  ) return true;
  return record.sourceFile === 'session-history.jsonl'
    && (record.started_at !== undefined || record.ended_at !== undefined);
}

function isRecord(value: unknown): value is OmxResumeLifecycleRecord {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function resolveNativeSessionIdFromLifecycle(
  sessionId: string,
  records: readonly OmxResumeLifecycleRecord[],
): { nativeSessionId: string; lifecycleCwds: string[]; effectiveCwds: string[] } {
  if (!isWellFormedOmxSessionId(sessionId)) {
    throw new OmxResumeResolutionError('omx resume: malformed OMX session ID selector.');
  }

  const nativeIds = new Set<string>();
  const lifecycleCwds = new Set<string>();
  const effectiveCwdRecords: Array<{ nativeSessionId: string; cwd: string }> = [];
  for (const record of records) {
    if (!isRecord(record) || !isLifecycleRecord(record) || record.session_id !== sessionId) continue;
    if (record.native_session_id !== undefined && record.native_session_id !== null) {
      if (typeof record.native_session_id !== 'string' || !NATIVE_SESSION_ID_PATTERN.test(record.native_session_id)) {
        throw new OmxResumeResolutionError(`omx resume: invalid native Codex session ID recorded for ${sessionId}.`);
      }
      nativeIds.add(record.native_session_id.toLowerCase());
    }
    if (record.cwd !== undefined && record.cwd !== null) {
      if (typeof record.cwd !== 'string' || !record.cwd.trim()) {
        throw new OmxResumeResolutionError(`omx resume: invalid cwd recorded for ${sessionId}.`);
      }
      lifecycleCwds.add(record.cwd.trim());
    }
    if (record.event === 'session_start_reconciled' && record.effective_cwd !== undefined && record.effective_cwd !== null) {
      if (
        typeof record.native_session_id !== 'string'
        || !NATIVE_SESSION_ID_PATTERN.test(record.native_session_id)
        || typeof record.effective_cwd !== 'string'
        || !record.effective_cwd.trim()
      ) {
        throw new OmxResumeResolutionError(`omx resume: invalid effective cwd recorded for ${sessionId}.`);
      }
      effectiveCwdRecords.push({ nativeSessionId: record.native_session_id.toLowerCase(), cwd: record.effective_cwd.trim() });
    }
  }

  if (nativeIds.size === 0) {
    throw new OmxResumeResolutionError(`omx resume: no native Codex session mapping found for ${sessionId}.`);
  }
  if (nativeIds.size > 1) {
    throw new OmxResumeResolutionError(`omx resume: ambiguous native Codex session mapping for ${sessionId}.`);
  }
  const nativeSessionId = [...nativeIds][0]!;
  const effectiveCwds = [...new Set(
    effectiveCwdRecords
      .filter((record) => record.nativeSessionId === nativeSessionId)
      .map((record) => record.cwd),
  )];
  return {
    nativeSessionId,
    lifecycleCwds: [...lifecycleCwds],
    effectiveCwds,
  };
}

async function readLifecycleRecords(logDirectory: string): Promise<OmxResumeLifecycleRecord[]> {
  const entries = await readdir(logDirectory, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  const files = entries
    .filter((entry) => entry.isFile() && (DAILY_LOG_PATTERN.test(entry.name) || entry.name === 'session-history.jsonl'))
    .map((entry) => entry.name)
    .sort();
  const records: OmxResumeLifecycleRecord[] = [];
  for (const sourceFile of files) {
    const contents = await readFile(join(logDirectory, sourceFile), 'utf8');
    for (const line of contents.split(/\r?\n/)) {
      if (!line.trim()) continue;
      let parsed: unknown;
      try {
        parsed = JSON.parse(line);
      } catch {
        continue;
      }
      if (isRecord(parsed)) records.push({ ...parsed, sourceFile });
    }
  }
  return records;
}

async function sameCwd(left: string, right: string): Promise<boolean> {
  if (left === right) return true;
  const [leftReal, rightReal] = await Promise.all([
    realpath(left).catch(() => null),
    realpath(right).catch(() => null),
  ]);
  return leftReal !== null && rightReal !== null && leftReal === rightReal;
}

async function resolveMapping(
  sessionId: string,
  lifecycleLogDirectory: string,
  codexHomeDirs: string[],
  records?: readonly OmxResumeLifecycleRecord[],
): Promise<OmxResumeMapping> {
  const lifecycle = resolveNativeSessionIdFromLifecycle(
    sessionId,
    records ?? await readLifecycleRecords(lifecycleLogDirectory),
  );
  let transcript: SessionTranscript;
  try {
    transcript = await resolveSessionTranscript({ session: lifecycle.nativeSessionId, codexHomeDirs });
  } catch (error) {
    throw new OmxResumeResolutionError(
      `omx resume: unable to verify the Codex transcript for ${sessionId}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  const lifecycleRoot = lifecycle.lifecycleCwds[0];
  if (lifecycleRoot) {
    for (const lifecycleCwd of lifecycle.lifecycleCwds.slice(1)) {
      if (!(await sameCwd(lifecycleRoot, lifecycleCwd))) {
        throw new OmxResumeResolutionError(`omx resume: lifecycle root cwd changed for ${sessionId}.`);
      }
    }
  }
  const transcriptCwdEvidence = lifecycle.effectiveCwds.length > 0
    ? lifecycle.effectiveCwds
    : lifecycle.lifecycleCwds;
  for (const expectedCwd of transcriptCwdEvidence) {
    if (!transcript.cwd || !(await sameCwd(expectedCwd, transcript.cwd))) {
      throw new OmxResumeResolutionError(`omx resume: lifecycle cwd does not match the Codex transcript for ${sessionId}.`);
    }
  }

  return {
    omxSessionId: sessionId,
    nativeSessionId: lifecycle.nativeSessionId,
    transcriptPath: transcript.path,
    transcriptCwd: transcript.cwd,
    lifecycleCwds: lifecycle.lifecycleCwds,
    effectiveCwds: lifecycle.effectiveCwds,
  };
}

/** Resolve a specific OMX lifecycle ID only through the selected OMX logs and Codex homes. */
export async function resolveOmxResumeSession(
  sessionId: string,
  options: { lifecycleLogDirectory: string; codexHomeDirs: string[] },
): Promise<OmxResumeMapping> {
  return resolveMapping(sessionId, options.lifecycleLogDirectory, options.codexHomeDirs);
}

function parseLifecycleStartTimestamp(value: unknown): string | null {
  if (
    typeof value !== 'string'
    || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)
  ) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
}

function lifecycleStartRecords(records: readonly OmxResumeLifecycleRecord[]): Map<string, Set<string>> {
  const starts = new Map<string, Set<string>>();
  for (const record of records) {
    if (!isRecord(record) || record.event !== 'session_start' || typeof record.session_id !== 'string') continue;
    if (!isWellFormedOmxSessionId(record.session_id)) continue;
    const timestamp = parseLifecycleStartTimestamp(record.timestamp);
    if (!timestamp) continue;
    const values = starts.get(record.session_id) ?? new Set<string>();
    values.add(timestamp);
    starts.set(record.session_id, values);
  }

  // Finalized history retains the original start time if daily lifecycle logs
  // are unavailable. Do not use ended_at or any later reconciliation timestamp.
  for (const record of records) {
    if (
      !isRecord(record)
      || record.sourceFile !== 'session-history.jsonl'
      || typeof record.session_id !== 'string'
      || !isWellFormedOmxSessionId(record.session_id)
    ) continue;
    const timestamp = parseLifecycleStartTimestamp(record.started_at);
    if (!timestamp) continue;
    const values = starts.get(record.session_id) ?? new Set<string>();
    values.add(timestamp);
    starts.set(record.session_id, values);
  }
  return starts;
}

/** Select the newest unique, transcript-backed OMX launch from authoritative lifecycle history. */
export async function resolveLatestOmxResumeSession(options: {
  lifecycleLogDirectory: string;
  codexHomeDirs: string[];
}): Promise<LatestOmxResumeMapping> {
  const records = await readLifecycleRecords(options.lifecycleLogDirectory);
  const starts = lifecycleStartRecords(records);
  const candidates = [...starts.entries()]
    .filter(([, timestamps]) => timestamps.size === 1)
    .map(([omxSessionId, timestamps]) => ({ omxSessionId, startedAt: [...timestamps][0]! }))
    .sort((left, right) => Date.parse(right.startedAt) - Date.parse(left.startedAt));

  // Resolve only the newest timestamp group that can still win. A normal
  // history has a unique newest launch, so its transcripts are scanned once
  // instead of rescanning every rollout for every older lifecycle entry.
  for (let index = 0; index < candidates.length;) {
    const startedAt = candidates[index]!.startedAt;
    const eligible: LatestOmxResumeMapping[] = [];
    while (index < candidates.length && candidates[index]!.startedAt === startedAt) {
      const { omxSessionId } = candidates[index++]!;
      try {
        const mapping = await resolveMapping(
          omxSessionId,
          options.lifecycleLogDirectory,
          options.codexHomeDirs,
          records,
        );
        eligible.push({ ...mapping, startedAt });
      } catch (error) {
        if (!(error instanceof OmxResumeResolutionError)) throw error;
      }
    }
    if (eligible.length > 1) {
      throw new OmxResumeResolutionError('omx resume --last: newest eligible OMX session is ambiguous because multiple launches share the same start time.');
    }
    if (eligible.length === 1) return eligible[0]!;
  }

  throw new OmxResumeResolutionError('omx resume --last: no eligible OMX sessions found for this context.');
}

/** Re-read lifecycle and transcript provenance at the launch boundary. */
export async function revalidateOmxResumeSession(
  expected: OmxResumeMapping,
  options: { lifecycleLogDirectory: string; codexHomeDirs: string[] },
): Promise<void> {
  const current = await resolveMapping(expected.omxSessionId, options.lifecycleLogDirectory, options.codexHomeDirs);
  if (
    current.nativeSessionId !== expected.nativeSessionId
    || current.transcriptPath !== expected.transcriptPath
    || current.transcriptCwd !== expected.transcriptCwd
    || current.lifecycleCwds.join('\0') !== expected.lifecycleCwds.join('\0')
    || current.effectiveCwds.join('\0') !== expected.effectiveCwds.join('\0')
  ) {
    throw new OmxResumeResolutionError(`omx resume: the session mapping for ${expected.omxSessionId} changed during launch preparation.`);
  }
}
