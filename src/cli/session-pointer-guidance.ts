import { getBaseStateDirWithSource } from '../mcp/state-paths.js';

export type SessionPointerGuidanceStatus =
  | 'stale-dead'
  | 'usable'
  | 'live-attached'
  | 'live-unattached'
  | 'non-runtime-owner'
  | 'identity-indeterminate'
  | 'malformed'
  | 'foreign-cwd'
  | 'uncertain';

export const SESSION_POINTER_ABORT_POINTER_STATUSES = [
  'stale-dead',
  'identity-indeterminate',
  'malformed',
  'foreign-cwd',
  'non-runtime-owner',
] as const;

export type SessionPointerAbortPointerStatus = typeof SESSION_POINTER_ABORT_POINTER_STATUSES[number];

export function isSessionPointerAbortPointerStatus(
  value: unknown,
): value is SessionPointerAbortPointerStatus {
  return typeof value === 'string'
    && (SESSION_POINTER_ABORT_POINTER_STATUSES as readonly string[]).includes(value);
}

export function sessionPointerGuidanceStatusFromPointerStatus(
  status: string,
): SessionPointerGuidanceStatus {
  if (status === 'usable' || status === 'stale-dead' || status === 'non-runtime-owner'
    || status === 'identity-indeterminate' || status === 'malformed' || status === 'foreign-cwd') {
    return status;
  }
  return 'uncertain';
}

export function sessionPointerGuidanceStatusFromAbort(error: {
  code?: string;
  pointerStatus?: unknown;
}): SessionPointerGuidanceStatus {
  if (error.code === 'session_pointer_owner_conflict') {
    return error.pointerStatus === 'identity-indeterminate' ? 'identity-indeterminate' : 'usable';
  }
  if (error.code === 'session_pointer_unusable') {
    if (error.pointerStatus === 'usable') return 'usable';
    if (isSessionPointerAbortPointerStatus(error.pointerStatus)) return error.pointerStatus;
    return 'uncertain';
  }
  return 'uncertain';
}

export interface SessionPointerNextStepsOptions {
  status: SessionPointerGuidanceStatus;
  cwd?: string;
  resumeLaunch?: boolean;
  allowDistinctRootGuidance?: boolean;
  ownerOmxSessionId?: string;
  nativeSessionId?: string;
  tmuxSessionName?: string;
}

function cwdDefault(cwd: string): boolean {
  try {
    return getBaseStateDirWithSource(cwd).rootSource === 'cwd-default';
  } catch {
    return false;
  }
}

function safeOmxSessionId(value: string | undefined): string | undefined {
  return value && /^omx-[A-Za-z0-9_-]{1,60}$/.test(value) ? value : undefined;
}

function safeNativeSessionId(value: string | undefined): string | undefined {
  return value && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
    ? value
    : undefined;
}

export function formatSessionPointerNextSteps(options: SessionPointerNextStepsOptions): string {
  const cwd = options.cwd ?? process.cwd();
  const resumeLaunch = options.resumeLaunch === true;
  const lines: string[] = [];
  const ownerOmxSessionId = safeOmxSessionId(options.ownerOmxSessionId);
  const nativeSessionId = safeNativeSessionId(options.nativeSessionId);
  const pushDistinctRootGuidance = (): void => {
    if (options.allowDistinctRootGuidance !== true || !cwdDefault(cwd)) return;
    lines.push('[omx] concurrent conversations in this checkout require distinct user-specified OMX_ROOT values.');
    lines.push('[omx] Choose a distinct directory and set OMX_ROOT before launching the additional conversation.');
    lines.push('[omx] POSIX: OMX_ROOT="$HOME/.omx/instances/second-conversation" omx');
    lines.push('[omx] PowerShell: $env:OMX_ROOT = "$HOME/.omx/instances/second-conversation"; omx');
    lines.push('[omx] cmd.exe: set "OMX_ROOT=%USERPROFILE%\\.omx\\instances\\second-conversation" && omx');
    lines.push('[omx] The selected OMX_ROOT is used literally; OMX does not reroute or allocate one automatically.');
  };

  if (options.status === 'stale-dead') {
    if (ownerOmxSessionId && nativeSessionId) {
      lines.push('[omx] Next steps (verified-dead session pointer):');
      lines.push(`[omx]   OMX session: ${ownerOmxSessionId}`);
      lines.push(`[omx]   Native Codex session: ${nativeSessionId}`);
      lines.push(`[omx]   After verifying the owner is dead, resume with: omx resume ${nativeSessionId}`);
      lines.push('[omx]   Recovery remains guarded by pointer and owner checks.');
      return lines.join('\n');
    }
    lines.push('[omx] Next steps (stale-dead session pointer):');
    lines.push('[omx]   Inspect the pointer and lock evidence without changing anything:');
    lines.push('[omx]     omx doctor');
    lines.push('[omx]     omx session lock inspect --cwd "$PWD" --json');
    lines.push('[omx]     omx session pointer recover --cwd "$PWD" --json');
    lines.push('[omx]   Recovery quarantines the verified-dead pointer and preserves its exact forensic bytes; relaunch `omx` only after recovery succeeds.');
    return lines.join('\n');
  }

  if (options.status === 'usable') {
    if (resumeLaunch) {
      lines.push('[omx] resume conflicts with an existing OMX runtime owner. Check `omx doctor` and identify that owner\'s session before resuming. Do not kill the other process or delete its pointer.');
      lines.push('[omx] Next steps (live session pointer owner):');
      lines.push('[omx]   Attach to the existing owner session when available; finish it before starting another conversation under this root.');
      return lines.join('\n');
    }
    lines.push('[omx] Next steps (live session pointer owner):');
    lines.push('[omx]   Attach to the existing owner session when available; finish it before starting another conversation under this root.');
    pushDistinctRootGuidance();
    return lines.join('\n');
  }

  if (options.status === 'live-attached') {
    lines.push('[omx] Next steps (live attached session pointer owner):');
    if (ownerOmxSessionId) lines.push(`[omx]   OMX session: ${ownerOmxSessionId}`);
    if (nativeSessionId) lines.push(`[omx]   Native Codex session: ${nativeSessionId}`);
    if (options.tmuxSessionName && /^[A-Za-z0-9_.:-]+$/.test(options.tmuxSessionName)) {
      lines.push(`[omx]   Attach to the existing owner: tmux attach-session -t '${options.tmuxSessionName}'`);
    } else {
      lines.push('[omx]   Attach to the existing owner with `omx doctor` guidance.');
    }
    pushDistinctRootGuidance();
    return lines.join('\n');
  }
  if (options.status === 'live-unattached') {
    lines.push('[omx] Next steps (live unattached session pointer owner):');
    if (ownerOmxSessionId) lines.push(`[omx]   OMX session: ${ownerOmxSessionId}`);
    if (nativeSessionId) lines.push(`[omx]   Native Codex session: ${nativeSessionId}`);
    lines.push('[omx]   Inspect the existing owner with `omx doctor` before continuing.');
    pushDistinctRootGuidance();
    return lines.join('\n');
  }

  if (options.status === 'non-runtime-owner') {
    lines.push('[omx] Next steps (non-runtime-owner session pointer):');
    lines.push('[omx]   Inspect the live managed Codex daemon pointer before changing anything: omx doctor');
    lines.push('[omx]   Quarantine it with omx session pointer recover --cwd "$PWD" --json, then relaunch omx.');
    return lines.join('\n');
  }

  const label = options.status === 'uncertain'
    ? 'uncertain session pointer'
    : `uncertain ${options.status} session pointer`;
  lines.push(`[omx] Next steps (${label}):`);
  lines.push('[omx]   Inspect only; the pointer and any running process are preserved:');
  lines.push('[omx]     omx doctor');
  lines.push('[omx]     omx session lock inspect --cwd "$PWD" --json');
  lines.push('[omx]   run `omx doctor` for the exact pointer status and bounded recovery steps.');
  lines.push('[omx]   Do not delete the pointer or kill an unrelated process. The supported recovery command `omx session pointer recover --cwd "$PWD" --json` refuses uncertain owners.');
  return lines.join('\n');
}

export function reportSessionPointerNextSteps(
  options: SessionPointerNextStepsOptions,
  write: (chunk: string) => unknown = (chunk) => process.stderr.write(chunk),
): void {
  write(`${formatSessionPointerNextSteps(options)}\n`);
}
