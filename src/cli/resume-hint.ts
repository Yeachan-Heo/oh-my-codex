import { basename, join, resolve } from 'node:path';
import { MADMAX_FLAG, LOW_REASONING_FLAG, MEDIUM_REASONING_FLAG, HIGH_REASONING_FLAG, XHIGH_REASONING_FLAG } from './constants.js';
import { classifySessionStateLiveness, type SessionState } from '../hooks/session.js';
import { resolveTmuxBinaryForPlatform } from '../utils/platform-command.js';
import { listRolloutFiles } from '../session-history/search.js';
import { readSessionTranscriptLines } from '../session-history/transcript.js';
import { readSubagentTrackingState } from '../subagents/tracker.js';

export interface ResumeBlockInput {
  /** Codex session id, or null when none was captured. */
  sessionId: string | null;
  /** OMX runtime session id for this launch, when available. */
  omxSessionId?: string | null;
  /** Original omx launch args (flags that shape the context are re-emitted). */
  launchArgs: readonly string[];
  /** Directory the launch started from (source cwd for madmax). */
  launchCwd: string;
  madmaxStateDir?: string;
  worktree?: { path: string; name?: string | null };
  /** Session lives in the project-local Codex home. */
  projectLocalHome?: boolean;
  /** Session owner process information (pid, platform, tmux session name, and state for liveness classification). */
  ownerInfo?: {
    pid: number;
    platform: NodeJS.Platform;
    tmuxSessionName?: string;
    state?: SessionState;
  };
  /** Leader/root session id resolved for a side-chat/thread id. */
  resolvedLeaderSessionId?: string | null;
  /** True when the supplied session id is a side-chat/thread id with no resolvable leader. */
  isSideChatThread?: boolean;
}

export interface ResumeSessionTarget {
  leaderSessionId: string | null;
  isSideChat: boolean;
}

interface ResumeSessionMeta {
  id: string;
  sessionRootId?: string;
  forkedFromId?: string;
  parentThreadId?: string;
  attachedThread: boolean;
  threadSource?: string;
}

function trimmedString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function recordObject(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

async function readResumeSessionMeta(path: string): Promise<ResumeSessionMeta | null> {
  try {
    for await (const line of readSessionTranscriptLines(path)) {
      if (!line.trim()) continue;
      let parsed: unknown;
      try {
        parsed = JSON.parse(line);
      } catch {
        return null;
      }
      const record = recordObject(parsed);
      if (!record || record.type !== 'session_meta') return null;
      const payload = recordObject(record.payload);
      const id = trimmedString(payload?.id);
      if (!payload || !id) return null;
      const source = recordObject(payload.source);
      const subagent = recordObject(source?.subagent);
      const threadSpawn = recordObject(subagent?.thread_spawn);
      const parentThreadId = trimmedString(threadSpawn?.parent_thread_id)
        ?? trimmedString(payload.parent_thread_id);
      return {
        id,
        sessionRootId: trimmedString(payload.session_id),
        forkedFromId: trimmedString(payload.forked_from_id),
        parentThreadId,
        attachedThread: payload.attached_thread === true,
        threadSource: trimmedString(payload.thread_source),
      };
    }
  } catch {
    return null;
  }
  return null;
}

async function findResumeSessionMeta(codexHomeDirs: readonly string[], sessionId: string): Promise<ResumeSessionMeta | null> {
  for (const home of codexHomeDirs) {
    if (!home.trim()) continue;
    for (const archived of [false, true]) {
      const files = await listRolloutFiles(join(home, archived ? 'archived_sessions' : 'sessions'));
      for (const path of files) {
        const meta = await readResumeSessionMeta(path);
        if (meta?.id === sessionId) return meta;
      }
    }
  }
  return null;
}

function targetFromSessionMeta(meta: ResumeSessionMeta, sessionId: string): ResumeSessionTarget {
  const sideChat = meta.attachedThread || meta.threadSource === 'tui_side_chat';
  const subagentThread = meta.threadSource === 'subagent' || Boolean(meta.parentThreadId);
  const childThread = sideChat || subagentThread || Boolean(meta.forkedFromId);
  const candidates = sideChat
    ? [meta.sessionRootId, meta.forkedFromId, meta.parentThreadId]
    : subagentThread
      ? [meta.sessionRootId, meta.parentThreadId, meta.forkedFromId]
      : [];
  const leaderSessionId = candidates.find((value) => Boolean(value) && value !== sessionId) ?? null;
  if (leaderSessionId) {
    return { leaderSessionId, isSideChat: childThread };
  }
  if (childThread) {
    return { leaderSessionId: null, isSideChat: true };
  }
  const rootId = meta.sessionRootId && meta.sessionRootId !== sessionId ? meta.sessionRootId : null;
  return { leaderSessionId: rootId, isSideChat: false };
}

async function targetFromTracker(cwd: string, sessionId: string): Promise<ResumeSessionTarget | null> {
  const tracking = await readSubagentTrackingState(cwd).catch(() => null);
  if (!tracking) return null;
  for (const session of Object.values(tracking.sessions)) {
    const leaderThreadId = trimmedString(session.leader_thread_id);
    if (leaderThreadId === sessionId) {
      return { leaderSessionId: null, isSideChat: false };
    }
    const thread = session.threads?.[sessionId];
    if (!thread) continue;
    if (thread.kind === 'leader' && (!leaderThreadId || leaderThreadId === sessionId)) {
      return { leaderSessionId: null, isSideChat: false };
    }
    const leaderSessionId = trimmedString(thread.direct_child_root_id)
      ?? leaderThreadId
      ?? trimmedString(thread.direct_child_parent_id)
      ?? null;
    if (leaderSessionId && leaderSessionId !== sessionId) {
      return { leaderSessionId, isSideChat: true };
    }
    return { leaderSessionId: null, isSideChat: true };
  }
  return null;
}

/**
 * Resolve an explicit resume session id to its leader/root session when Codex
 * session metadata or OMX tracker state records that mapping. Never guesses:
 * an id without a mapping is only marked as a side-chat/thread id when its
 * metadata identifies it as one.
 */
export async function resolveResumeSessionTarget(options: {
  sessionId: string;
  codexHomeDirs: readonly string[];
  cwd?: string;
}): Promise<ResumeSessionTarget> {
  const sessionId = options.sessionId.trim();
  if (!sessionId) return { leaderSessionId: null, isSideChat: false };
  const meta = await findResumeSessionMeta(options.codexHomeDirs, sessionId).catch(() => null);
  const fromMeta = meta
    ? targetFromSessionMeta(meta, sessionId)
    : { leaderSessionId: null, isSideChat: false };
  if (fromMeta.leaderSessionId) return fromMeta;
  const tracked = options.cwd ? await targetFromTracker(options.cwd, sessionId) : null;
  if (tracked?.leaderSessionId) {
    return { leaderSessionId: tracked.leaderSessionId, isSideChat: true };
  }
  if (fromMeta.isSideChat) return fromMeta;
  return tracked ?? fromMeta;
}

export function shellQuote(value: string): string {
  return /^[A-Za-z0-9_@%+=:,./-]+$/.test(value) ? value : `'${value.replace(/'/g, `'\\''`)}'`;
}

/**
 * Extract the -C/--cd directory override from Codex args.
 * Codex uses -C or --cd to override the working directory.
 */
export function extractCodexDirectoryOverride(args: readonly string[]): string | undefined {
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i]!;
    if (arg === '-C' || arg === '--cd') {
      if (args[i + 1]) {
        return args[i + 1];
      }
    } else if (arg.startsWith('--cd=')) {
      return arg.slice('--cd='.length);
    }
  }
  return undefined;
}

/**
 * Compute the effective working directory where a session will be created.
 * When a worktree is enabled, the session cwd will be the worktree path.
 * When a -C/--cd override is used, the session cwd will be the override directory.
 * Otherwise, it will be the launch cwd.
 */
export function resolveEffectiveSessionCwd(
  launchCwd: string,
  worktreeEnabled: boolean,
  worktreePath?: string,
  codexDirOverride?: string,
): string {
  // Worktree takes precedence over -C override
  if (worktreeEnabled && worktreePath) return worktreePath;
  // -C/--cd override determines the actual cwd where Codex runs
  if (codexDirOverride) return codexDirOverride;
  return launchCwd;
}

function contextFlags(launchArgs: readonly string[]): string[] {
  const flags: string[] = [];
  let madmax = false;
  let reasoning: string | undefined;
  let model: string | undefined;
  for (let i = 0; i < launchArgs.length; i += 1) {
    const arg = launchArgs[i]!;
    if (arg === '--') break;
    if (arg === MADMAX_FLAG || arg === '--madmax-spark') madmax = true;
    else if (arg === LOW_REASONING_FLAG || arg === MEDIUM_REASONING_FLAG || arg === HIGH_REASONING_FLAG || arg === XHIGH_REASONING_FLAG) reasoning = arg;
    else if ((arg === '--model' || arg === '-m') && launchArgs[i + 1]) { model = launchArgs[i + 1]; i += 1; }
    else if (arg.startsWith('--model=')) model = arg.slice('--model='.length);
  }
  if (madmax) flags.push(MADMAX_FLAG);
  if (reasoning) flags.push(reasoning);
  if (model) flags.push('--model', shellQuote(model));
  return flags;
}

/**
 * Explicit `--codex-home` from the launch, as resume-subcommand args. It must
 * follow `resume` (only the resume path consumes it) and is made absolute so
 * the command still works after the hint cds elsewhere. Without it the printed
 * command searches the default homes and cannot find a custom-home session.
 */
function resumeHomeArgs(launchArgs: readonly string[], launchCwd: string): string[] {
  let codexHome: string | undefined;
  for (let i = 0; i < launchArgs.length; i += 1) {
    const arg = launchArgs[i]!;
    if (arg === '--') break;
    if (arg === '--codex-home' && launchArgs[i + 1]) { codexHome = launchArgs[i + 1]; i += 1; }
    else if (arg.startsWith('--codex-home=')) codexHome = arg.slice('--codex-home='.length);
  }
  return codexHome ? ['--codex-home', shellQuote(resolve(launchCwd, codexHome))] : [];
}

/**
 * Build a tmux attach command to reattach to a live session.
 * When the session owner is still alive and has an active tmux session,
 * suggest tmux attach instead of omx resume.
 */
function buildTmuxAttachCommand(tmuxBinary: string, tmuxSessionName: string): string {
  return `${shellQuote(tmuxBinary)} attach -t ${shellQuote(tmuxSessionName)}`;
}

/**
 * Build an omx resume command for a known-dead owner.
 */
function buildOmxResumeCommand(sessionId: string, input: ResumeBlockInput): string {
  const flags = contextFlags(input.launchArgs);
  if (input.projectLocalHome) flags.push('--project');
  const omx = ['omx', ...flags, 'resume', ...resumeHomeArgs(input.launchArgs, input.launchCwd), shellQuote(sessionId)].join(' ');
  const madmax = flags.includes(MADMAX_FLAG);
  const cdTarget = input.worktree?.path ?? (madmax ? input.launchCwd : undefined);
  return cdTarget ? `cd ${shellQuote(cdTarget)} && ${omx}` : omx;
}

/** Resume uses only Codex's own syntax: `resume <session-id>`, or tmux reattach if owner is alive. */
export function buildResumeCommand(input: ResumeBlockInput): string | null {
  if (!input.sessionId) return null;
  
  // If the session owner state is available, classify its liveness properly.
  // But skip live-owner handling if the owner pid is the current process itself,
  // since this is a normal foreground launch that is about to exit.
  if (input.ownerInfo?.state && input.ownerInfo.pid !== process.pid) {
    const liveness = classifySessionStateLiveness(input.ownerInfo.state);
    
    // Only 'usable' and 'identity-indeterminate' are candidates for tmux attach or omx doctor.
    // 'non-runtime-owner' and 'stale-dead' always use omx resume.
    if (liveness === 'usable' || liveness === 'identity-indeterminate') {
      if (input.ownerInfo.tmuxSessionName) {
        // Try tmux attach if session is active
        const tmuxBinary = resolveTmuxBinaryForPlatform(input.ownerInfo.platform) ?? 'tmux';
        return buildTmuxAttachCommand(tmuxBinary, input.ownerInfo.tmuxSessionName);
      } else {
        // No tmux session, suggest omx doctor to diagnose the owner state
        return 'omx doctor';
      }
    }
    
    // 'non-runtime-owner' or 'stale-dead' always use omx resume
    return buildOmxResumeCommand(input.sessionId, input);
  }
  
  // Fallback: without state, or when owner is current process, always use omx resume
  return buildOmxResumeCommand(input.sessionId, input);
}

export function formatResumeBlock(input: ResumeBlockInput): string {
  const lines: string[] = [];
  if (input.madmaxStateDir) lines.push(`[omx] madmax isolated state: ${input.madmaxStateDir} (source: ${input.launchCwd})`);
  if (input.worktree) {
    lines.push(`[omx] worktree: ${input.worktree.name || basename(input.worktree.path)}`);
    lines.push(`[omx] path: ${input.worktree.path}`);
  }
  const resolvedLeaderSessionId = input.resolvedLeaderSessionId?.trim() || null;
  const effectiveInput = resolvedLeaderSessionId && resolvedLeaderSessionId !== input.sessionId
    ? { ...input, sessionId: resolvedLeaderSessionId }
    : input;
  const command = buildResumeCommand(effectiveInput);
  if (!command) {
    const fallbackCommand = input.worktree
      ? `cd ${shellQuote(input.worktree.path)} && omx resume --last`
      : 'omx resume --last';
    lines.push('[omx] No Codex session id was captured for this run, so there is no resume command to print.');
    lines.push('[omx] To pick up the newest session in this context, run:');
    lines.push(`  ${fallbackCommand}`);
    return `${lines.join('\n')}\n`;
  }
  const omxSessionId = input.omxSessionId?.trim() || null;
  if (resolvedLeaderSessionId && resolvedLeaderSessionId !== input.sessionId) {
    lines.push(`[omx] codex-session-id: ${resolvedLeaderSessionId}`);
    if (omxSessionId) lines.push(`[omx] omx-session-id: ${omxSessionId}`);
    lines.push('[omx] To resume this session, run:');
  } else if (input.isSideChatThread) {
    lines.push(`[omx] Side-chat/thread id: ${input.sessionId}`);
    if (omxSessionId) lines.push(`[omx] omx-session-id: ${omxSessionId}`);
    lines.push('[omx] Leader session could not be resolved for this side-chat/thread id.');
    lines.push('[omx] To resume this side-chat/thread, run:');
  } else {
    lines.push(`[omx] codex-session-id: ${input.sessionId}`);
    if (omxSessionId) lines.push(`[omx] omx-session-id: ${omxSessionId}`);
    lines.push('[omx] To resume this session, run:');
  }
  lines.push(`  ${command}`);
  return `${lines.join('\n')}\n`;
}
