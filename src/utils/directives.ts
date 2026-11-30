import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolveProjectMemoryPath } from './paths.js';

export interface Directive {
  id?: string;
  directive: string;
  priority: string;
  context?: string;
  timestamp: string;
  expires_at?: string;
}

export const MAX_DIRECTIVE_CHARS = 2000;
export const MAX_ACTIVE_DIRECTIVES = 50;
const MAX_INJECTED = 5;
const MAX_INJECTED_CHARS = 1500;
const UNITS: Record<string, number> = { s: 1e3, m: 6e4, h: 36e5, d: 864e5 };

/** Entries written before ids existed derive a stable id from their content. */
export function directiveId(d: Directive): string {
  return d.id ?? `dir-${createHash('sha1').update(`${d.timestamp ?? ''}${d.directive}`).digest('hex').slice(0, 8)}`;
}

export function isDirectiveActive(d: Directive, now = Date.now()): boolean {
  return !d.expires_at || Date.parse(d.expires_at) > now;
}

/** Resolve expires_at (ISO) or ttl ("1d", "2h", "30m", "1s") to an ISO expiry; throws on bad input. */
export function resolveExpiry(expiresAt: unknown, ttl: unknown, now = Date.now()): string | undefined {
  if (typeof expiresAt === 'string' && expiresAt) {
    if (Number.isNaN(Date.parse(expiresAt))) throw new Error(`invalid expires_at: ${expiresAt}`);
    return new Date(expiresAt).toISOString();
  }
  if (typeof ttl !== 'string' || !ttl) return undefined;
  const m = /^(\d+)([smhd])$/.exec(ttl);
  if (!m) throw new Error(`invalid ttl: ${ttl} (use e.g. 1s, 30m, 2h, 1d)`);
  return new Date(now + Number(m[1]) * UNITS[m[2]]).toISOString();
}

/**
 * The single injection rule: active high-priority directives, newest first, at most 5 lines / ~1500 chars
 * (the newest is always included). Pure formatter; surfaces call readDirectiveLines.
 */
export function formatDirectiveLines(memory: { directives?: unknown }, now = Date.now()): string[] {
  const all = Array.isArray(memory.directives) ? (memory.directives as Directive[]) : [];
  const newestFirst = all
    .filter((d) => d?.priority === 'high' && isDirectiveActive(d, now))
    .reverse() // stable sort below keeps later-appended first on ties
    .sort((a, b) => (Date.parse(b.timestamp) || 0) - (Date.parse(a.timestamp) || 0));
  const lines: string[] = [];
  let chars = 0;
  for (const d of newestFirst) {
    const line = `- Directive [${directiveId(d)}]: ${d.directive}`;
    if (lines.length > 0 && (lines.length >= MAX_INJECTED || chars + line.length > MAX_INJECTED_CHARS)) break;
    chars += line.length;
    lines.push(line);
  }
  return lines;
}

/** Read directives from the resolved project-memory file: absent => none; unreadable/malformed => warn, none. */
export async function readDirectiveLines(cwd: string, now = Date.now()): Promise<string[]> {
  const path = resolveProjectMemoryPath(cwd);
  if (!path) return [];
  try {
    return formatDirectiveLines(JSON.parse(await readFile(path, 'utf-8')), now);
  } catch (err) {
    console.error(`Warning: could not read standing directives from ${path}:`, err);
    return [];
  }
}
