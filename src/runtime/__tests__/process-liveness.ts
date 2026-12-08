import { readFileSync } from 'node:fs';

export function readProcessStat(path: string) {
  try {
    const stat = readFileSync(path, 'utf8');
    const pid = Number(stat.slice(0, stat.indexOf(' ')));
    const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    return { pid, state: fields[0], pgid: Number(fields[2]), session: Number(fields[3]), startTicks: fields[19] };
  } catch (error) {
    if (['ENOENT', 'ESRCH'].includes((error as NodeJS.ErrnoException).code ?? '')) return undefined;
    throw error;
  }
}

// A terminated-but-unreaped (zombie) process still answers kill(pid, 0); it is not live.
export function isLive(state: string | undefined): boolean {
  return state !== undefined && state !== 'Z' && state !== 'X';
}

export function isPidLive(pid: number): boolean {
  return isLive(readProcessStat(`/proc/${pid}/stat`)?.state);
}
