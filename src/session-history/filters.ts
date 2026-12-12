import { realpath } from 'node:fs/promises';
import { resolve } from 'node:path';

function normalizeDarwinPathAlias(value: string): string {
  return process.platform === 'darwin' ? value.replaceAll('/private/var/', '/var/') : value;
}

export function matchesFilter(value: string | null, filter: string | undefined, caseSensitive = false): boolean {
  if (!filter) return true;
  if (!value) return false;
  const normalizedValue = normalizeDarwinPathAlias(value);
  const normalizedFilter = normalizeDarwinPathAlias(filter);
  if (caseSensitive) return normalizedValue.includes(normalizedFilter);
  return normalizedValue.toLowerCase().includes(normalizedFilter.toLowerCase());
}

async function projectPath(path: string): Promise<string> {
  const canonical = await realpath(path).catch(() => resolve(path));
  return process.platform === 'win32' ? canonical.toLowerCase() : canonical;
}

export type ProjectFilter = (project: string | null) => Promise<boolean>;

export function createProjectFilter(filter: string | undefined, cwd: string, caseSensitive = false): ProjectFilter {
  if (!filter || filter === 'all') return async () => true;
  if (filter !== 'current') return async (project) => matchesFilter(project, filter, caseSensitive);

  const current = projectPath(cwd);
  return async (project) => !!project && await projectPath(project) === await current;
}
