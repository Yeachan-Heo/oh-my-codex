import { readFileSync, unlinkSync } from 'node:fs';
import { safeJsonParse } from '../utils/safe-json.js';
import { readProcessStartIdentity } from './process-identity.js';

export interface WatcherPidRecord {
  pid: number;
  started_at?: string;
  launch_lineage_token?: string;
  process_start_identity?: string | null;
}

export function parseWatcherPidRecord(bytes: string): WatcherPidRecord | null {
  const value = safeJsonParse<Partial<WatcherPidRecord> | number | null>(bytes, null);
  const record = typeof value === 'number' ? { pid: value } : value;
  const pid = record?.pid;
  if (typeof pid !== 'number' || !Number.isSafeInteger(pid) || pid <= 0) return null;
  return {
    pid,
    started_at: typeof record?.started_at === 'string' ? record.started_at : undefined,
    launch_lineage_token: typeof record?.launch_lineage_token === 'string' ? record.launch_lineage_token : undefined,
    process_start_identity: typeof record?.process_start_identity === 'string' ? record.process_start_identity : undefined,
  };
}

export async function watcherProcessMatches(
  record: WatcherPidRecord,
  readIdentity = readProcessStartIdentity,
): Promise<boolean> {
  return Boolean(record.process_start_identity)
    && await readIdentity(record.pid) === record.process_start_identity;
}

export function removeWatcherPidFileIfUnchanged(path: string, expected: string): void {
  if (readFileSync(path, 'utf8') === expected) unlinkSync(path);
}
