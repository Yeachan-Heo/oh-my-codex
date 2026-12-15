import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

export interface GitLayout {
  gitDir: string;
  commonDir: string;
  worktreeRoot: string;
}

function readTrimmedFile(path: string): string | null {
  try {
    return readFileSync(path, 'utf-8').trim() || null;
  } catch {
    return null;
  }
}

function resolveGitDirPointer(path: string): string | null {
  const raw = readTrimmedFile(path);
  if (!raw) return null;

  const match = raw.match(/^gitdir:\s*(.+)$/i);
  if (!match) return null;

  return resolve(dirname(path), match[1].trim());
}

function resolveGitCommonDir(gitDir: string): string {
  const commonDir = readTrimmedFile(join(gitDir, 'commondir'));
  return commonDir ? resolve(gitDir, commonDir) : gitDir;
}

export function findGitLayout(startCwd: string): GitLayout | null {
  let dir = startCwd;

  for (;;) {
    const candidate = join(dir, '.git');
    try {
      const stat = statSync(candidate, { throwIfNoEntry: false });
      if (stat?.isDirectory()) {
        return {
          gitDir: candidate,
          commonDir: resolveGitCommonDir(candidate),
          worktreeRoot: dir,
        };
      }
      if (stat?.isFile()) {
        const gitDir = resolveGitDirPointer(candidate);
        if (gitDir) {
          return {
            gitDir,
            commonDir: resolveGitCommonDir(gitDir),
            worktreeRoot: dir,
          };
        }
      }
    } catch { /* not found, walk up */ }

    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/** Append `pattern` to the repo's `info/exclude` (never `.gitignore`) when missing. */
export function appendGitInfoExclude(cwd: string, pattern: string): void {
  const excludePath = resolve(cwd, execFileSync('git', ['rev-parse', '--git-path', 'info/exclude'], {
    cwd,
    encoding: 'utf-8',
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  }).trim());
  const existing = existsSync(excludePath) ? readFileSync(excludePath, 'utf-8') : '';
  if (existing.split(/\r?\n/).includes(pattern)) return;
  mkdirSync(dirname(excludePath), { recursive: true });
  writeFileSync(excludePath, `${existing}${existing === '' || existing.endsWith('\n') ? '' : '\n'}${pattern}\n`);
}

export function readGitLayoutFile(baseDir: string, ...parts: string[]): string | null {
  return readTrimmedFile(join(baseDir, ...parts));
}
