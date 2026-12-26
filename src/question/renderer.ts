import { execFileSync, spawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { stdin as processStdin, stdout as processStdout } from 'node:process';
import { parsePaneIdFromTmuxOutput, shellEscapeSingle } from '../hud/tmux.js';
import { buildSendPaneArgvs } from '../notifications/tmux-detector.js';
import { sleepSync } from '../utils/sleep.js';
import { getStateDir, getStatePath } from '../mcp/state-paths.js';
import { TRACKED_WORKFLOW_MODES } from '../state/workflow-transition.js';
import { isRunningUnderCmux, resolveTmuxBinaryForPlatform } from '../utils/platform-command.js';
import { resolveOmxCliEntryPath } from '../utils/paths.js';
import { createInitialInteractiveSelectionState, createInitialQuestionWizardState, renderInteractiveQuestionFrame, renderQuestionWizardFrame } from './ui.js';
import { markQuestionSuperseded } from './state.js';
import type { NormalizedQuestionItem, QuestionRecord, QuestionRendererState } from './types.js';

export type QuestionRendererStrategy = 'inside-tmux' | 'detached-tmux' | 'inline-tty' | 'windows-console' | 'windows-psmux-shell-pane' | 'test-noop' | 'unsupported';


export interface LaunchQuestionRendererOptions {
  cwd: string;
  recordPath: string;
  sessionId?: string;
  env?: NodeJS.ProcessEnv;
  nowIso?: string;
  platform?: NodeJS.Platform;
  stdinIsTTY?: boolean;
  stdoutIsTTY?: boolean;
}

export type ExecTmuxSync = (args: string[]) => string;
export type SleepSync = (ms: number) => void;
export type SpawnDetachedRenderer = (command: string, args: string[], options: SpawnOptions) => Pick<ChildProcess, 'pid' | 'unref'>;

export type QuestionRendererLaunchErrorCode =
  | 'question_tmux_access_denied'
  | 'question_tmux_probe_failed'
  | 'question_pane_ownership_conflict'
  | 'question_pane_ownership_unverified';

export class QuestionRendererLaunchError extends Error {
  readonly code: QuestionRendererLaunchErrorCode;

  constructor(code: QuestionRendererLaunchErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'QuestionRendererLaunchError';
    this.code = code;
  }
}

const QUESTION_TEXT_SETTLE_MS = 120;
const QUESTION_RENDERER_PANE_SETTLE_MS = 120;
const QUESTION_RENDERER_SESSION_SETTLE_MS = 120;

function safeString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function describeTmuxProbeError(error: unknown): string {
  if (!(error && typeof error === 'object')) return safeString(error) || 'unknown error';
  const candidate = error as NodeJS.ErrnoException & { stderr?: unknown };
  const code = safeString(candidate.code).trim();
  const message = error instanceof Error ? error.message.trim() : '';
  const stderr = Buffer.isBuffer(candidate.stderr)
    ? candidate.stderr.toString('utf8').trim()
    : safeString(candidate.stderr).trim();
  return [...new Set([code, message, stderr].filter(Boolean))].join(': ') || 'unknown error';
}

function isTmuxAccessDeniedError(error: unknown): boolean {
  return /\b(?:EPERM|EACCES)\b|operation not permitted|permission denied/i.test(
    describeTmuxProbeError(error),
  );
}

function isPaneId(value: string | null | undefined): value is string {
  return typeof value === 'string' && /^%\d+$/.test(value.trim());
}

function hasExplicitQuestionPaneTarget(env: NodeJS.ProcessEnv): boolean {
  return isPaneId(safeString(env.OMX_QUESTION_RETURN_PANE || env.OMX_LEADER_PANE_ID).trim());
}

function hasInteractiveQuestionTty(options?: {
  stdinIsTTY?: boolean;
  stdoutIsTTY?: boolean;
}): boolean {
  const stdinIsTTY = options?.stdinIsTTY ?? Boolean(processStdin.isTTY);
  const stdoutIsTTY = options?.stdoutIsTTY ?? Boolean(processStdout.isTTY);
  return stdinIsTTY && stdoutIsTTY;
}

function hasNativeWindowsPsmuxBridge(
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
): boolean {
  if (platform !== 'win32') return false;
  const tmux = safeString(env.TMUX).trim().toLowerCase();
  if (!tmux) return false;
  const tmuxPane = safeString(env.TMUX_PANE).trim();
  return tmux.includes('psmux') || isPaneId(tmuxPane);
}

function hasWindowsConsoleReturnBridge(
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
): boolean {
  if (platform !== 'win32') return false;
  return hasExplicitQuestionPaneTarget(env);
}


export function resolveQuestionRendererStrategy(
  env: NodeJS.ProcessEnv = process.env,
  // Kept for callers/tests that used to pass detected tmux availability; default
  // strategy selection now depends only on renderer visibility signals.
  _tmuxBinary?: string | null,
  options?: {
    cwd?: string;
    sessionId?: string;
    platform?: NodeJS.Platform;
    stdinIsTTY?: boolean;
    stdoutIsTTY?: boolean;
  },
): QuestionRendererStrategy {
  const platform = options?.platform ?? process.platform;
  if (safeString(env.OMX_QUESTION_TEST_RENDERER).trim() === 'noop') return 'test-noop';
  if (hasNativeWindowsPsmuxBridge(env, platform)) return 'windows-psmux-shell-pane';
  if (hasWindowsConsoleReturnBridge(env, platform)) return 'windows-console';
  if (safeString(env.TMUX).trim() !== '') return 'inside-tmux';
  if (hasExplicitQuestionPaneTarget(env)) return 'inside-tmux';
  if (options?.cwd && readPersistedQuestionReturnTarget(options.cwd, options.sessionId)) return 'inside-tmux';
  if (platform === 'win32' && hasInteractiveQuestionTty(options)) {
    return 'inline-tty';
  }
  return 'unsupported';
}


function isCombiningMark(codePoint: number): boolean {
  return /\p{Mark}/u.test(String.fromCodePoint(codePoint));
}

function isWideCodePoint(codePoint: number): boolean {
  return (
    codePoint >= 0x1100 && (
      codePoint <= 0x115f ||
      codePoint === 0x2329 ||
      codePoint === 0x232a ||
      (codePoint >= 0x2e80 && codePoint <= 0xa4cf && codePoint !== 0x303f) ||
      (codePoint >= 0xac00 && codePoint <= 0xd7a3) ||
      (codePoint >= 0xf900 && codePoint <= 0xfaff) ||
      (codePoint >= 0xfe10 && codePoint <= 0xfe19) ||
      (codePoint >= 0xfe30 && codePoint <= 0xfe6f) ||
      (codePoint >= 0xff00 && codePoint <= 0xff60) ||
      (codePoint >= 0xffe0 && codePoint <= 0xffe6) ||
      (codePoint >= 0x1f300 && codePoint <= 0x1f64f) ||
      (codePoint >= 0x1f900 && codePoint <= 0x1f9ff) ||
      (codePoint >= 0x20000 && codePoint <= 0x3fffd)
    )
  );
}

function displayWidth(value: string): number {
  let width = 0;
  for (const char of value) {
    const codePoint = char.codePointAt(0) ?? 0;
    if (codePoint === 0) continue;
    if (codePoint < 32 || (codePoint >= 0x7f && codePoint < 0xa0)) continue;
    if (isCombiningMark(codePoint)) continue;
    width += isWideCodePoint(codePoint) ? 2 : 1;
  }
  return width;
}

function wrappedDisplayLineCount(value: string | undefined, paneWidth: number): number {
  if (!value) return 0;
  const safeWidth = Number.isFinite(paneWidth) && paneWidth > 0 ? Math.floor(paneWidth) : 80;
  return value
    .split('\n')
    .reduce((count, line) => count + Math.max(1, Math.ceil(displayWidth(line) / safeWidth)), 0);
}

export function estimateQuestionRenderFootprint(
  record: QuestionRecord | null | undefined,
  paneWidth: number,
): number {
  if (!record) return 24;
  const questions = recordQuestionsForSizing(record);
  if (questions.length === 1) {
    const frame = renderInteractiveQuestionFrame(record, createInitialInteractiveSelectionState());
    return wrappedDisplayLineCount(frame, paneWidth);
  }

  const wizardState = buildWorstCaseReviewWizardState(record);
  let maxFootprint = 0;
  for (let index = 0; index < questions.length; index += 1) {
    const frame = renderQuestionWizardFrame(record, { ...wizardState, currentQuestionIndex: index });
    maxFootprint = Math.max(maxFootprint, wrappedDisplayLineCount(frame, paneWidth));
  }
  const reviewFrame = renderQuestionWizardFrame(record, { ...wizardState, mode: 'review' as const });
  maxFootprint = Math.max(maxFootprint, wrappedDisplayLineCount(reviewFrame, paneWidth));
  return maxFootprint;
}

export function computeAdaptiveQuestionPaneHeight(availableHeight: number, estimatedContentLines: number): number {
  const safeAvailable = Number.isFinite(availableHeight) && availableHeight > 0 ? Math.floor(availableHeight) : 40;
  const maxHeight = Math.max(1, safeAvailable - 2);
  const minLarge = Math.min(18, maxHeight);
  const requested = Number.isFinite(estimatedContentLines) && estimatedContentLines > 0 ? Math.ceil(estimatedContentLines) : 24;
  return Math.min(Math.max(Math.max(requested, minLarge), Math.min(8, maxHeight)), maxHeight);
}

export function shouldOpenQuestionInNewWindow(availableHeight: number, estimatedRenderFootprint: number): boolean {
  const safeAvailable = Number.isFinite(availableHeight) && availableHeight > 0 ? Math.floor(availableHeight) : 40;
  const maxSplitHeight = Math.max(1, safeAvailable - 2);
  const requested = Number.isFinite(estimatedRenderFootprint) && estimatedRenderFootprint > 0 ? Math.ceil(estimatedRenderFootprint) : 24;
  return requested > maxSplitHeight;
}

function readQuestionRecordForSizing(recordPath: string): QuestionRecord | null {
  return readJsonFileIfExists(recordPath) as QuestionRecord | null;
}

function recordQuestionsForSizing(record: QuestionRecord): NormalizedQuestionItem[] {
  if (record.questions?.length) return record.questions;
  return [{
    header: record.header,
    question: record.question,
    options: record.options,
    allow_other: record.allow_other,
    other_label: record.other_label,
    multi_select: record.multi_select,
    type: record.type ?? (record.multi_select ? 'multi-answerable' : 'single-answerable'),
    id: 'q-1',
  }];
}

function buildWorstCaseReviewWizardState(record: QuestionRecord) {
  const questions = recordQuestionsForSizing(record);
  const baseState = createInitialQuestionWizardState(record);
  return {
    ...baseState,
    selections: questions.map((question) => {
      if (question.multi_select || question.type === 'multi-answerable') {
        return {
          cursorIndex: 0,
          selectedIndices: question.options.map((_, index) => index),
        };
      }

      let bestIndex = 0;
      let bestWidth = -1;
      question.options.forEach((option, index) => {
        const width = displayWidth(option.label);
        if (width > bestWidth) {
          bestWidth = width;
          bestIndex = index;
        }
      });
      return {
        cursorIndex: bestIndex,
        selectedIndices: [],
      };
    }),
  };
}

function resolveAvailablePaneHeight(
  execTmux: ExecTmuxSync,
  target: string | undefined,
): number {
  const format = '#{pane_height}';
  const attempts = target ? [['display-message', '-p', '-t', target, format], ['display-message', '-p', format]] : [['display-message', '-p', format]];
  for (const args of attempts) {
    try {
      const parsed = Number.parseInt(execTmux(args).trim(), 10);
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    } catch {
      // Try the next source, then fall back.
    }
  }
  return 40;
}

function resolveAvailablePaneWidth(
  execTmux: ExecTmuxSync,
  target: string | undefined,
): { width: number; probeFailed: boolean } {
  const format = '#{pane_width}';
  if (target) {
    try {
      const parsed = Number.parseInt(execTmux(['display-message', '-p', '-t', target, format]).trim(), 10);
      if (Number.isFinite(parsed) && parsed > 0) return { width: parsed, probeFailed: false };
    } catch {
      // Keep the width probe target-scoped. If the explicit target cannot be
      // queried, fall back to the conservative default instead of measuring the
      // current pane width for a different destination.
    }
    return { width: 80, probeFailed: true };
  }
  try {
    const parsed = Number.parseInt(execTmux(['display-message', '-p', format]).trim(), 10);
    if (Number.isFinite(parsed) && parsed > 0) return { width: parsed, probeFailed: false };
  } catch {
    // Try the default tmux query, then fall back.
  }
  // Keep a documented fallback so renderer launches remain usable even when
  // tmux width probing is unavailable or transiently fails.
  return { width: 80, probeFailed: false };
}

function resolveNewWindowTarget(
  execTmux: ExecTmuxSync,
  returnTarget: string | undefined,
): string | undefined {
  if (!returnTarget) return undefined;

  const attempts = [
    ['display-message', '-p', '-t', returnTarget, '#{session_id}'],
    ['display-message', '-p', '-t', returnTarget, '#{window_id}'],
  ] as const;

  for (const args of attempts) {
    try {
      const resolved = execTmux([...args]).trim();
      if (resolved) return resolved;
    } catch {
      // Try the next tmux target form.
    }
  }

  return undefined;
}

function launchQuestionPane(
  execTmux: ExecTmuxSync,
  sleepImpl: SleepSync,
  args: string[],
  launchedAt: string,
  returnTarget: string | undefined,
): {
  renderer: 'tmux-pane';
  target: string;
  launched_at: string;
  return_target?: string;
  return_transport?: 'tmux-send-keys';
} {
  const rawPane = execTmux(args);
  const paneId = parsePaneIdFromTmuxOutput(rawPane);
  if (!paneId) throw new Error('Failed to create tmux question renderer container.');
  sleepImpl(QUESTION_RENDERER_PANE_SETTLE_MS);
  if (!isLaunchedQuestionPaneAlive(paneId, execTmux)) {
    throw new Error(`Question UI pane ${paneId} disappeared immediately after launch.`);
  }
  return {
    renderer: 'tmux-pane',
    target: paneId,
    launched_at: launchedAt,
    ...(returnTarget ? { return_target: returnTarget, return_transport: 'tmux-send-keys' as const } : {}),
  };
}

function resolveQuestionUiProcessArgs(
  recordPath: string,
  options: {
    cwd: string;
    env?: NodeJS.ProcessEnv;
  },
): string[] {
  const omxBin = resolveOmxCliEntryPath({
    argv1: process.argv[1],
    cwd: options.cwd,
    env: options.env,
  }) || process.argv[1];
  if (!omxBin) throw new Error('Unable to resolve OMX CLI entry path for question UI launch.');
  return [omxBin, 'question', '--ui', '--state-path', recordPath];
}

export function buildQuestionUiTmuxArgs(
  recordPath: string,
  options: {
    cwd: string;
    env?: NodeJS.ProcessEnv;
    sessionId?: string;
    returnTarget?: string;
    underCmux?: boolean;
  },
): string[] {
  const envEntries: Array<[string, string]> = [];
  if (options.sessionId) envEntries.push(['OMX_SESSION_ID', options.sessionId]);
  if (options.returnTarget) {
    envEntries.push(['OMX_QUESTION_RETURN_TARGET', options.returnTarget]);
    envEntries.push(['OMX_QUESTION_RETURN_TRANSPORT', 'tmux-send-keys']);
  }
  const command = [process.execPath, ...resolveQuestionUiProcessArgs(recordPath, options)];

  if (options.underCmux) {
    // cmux's tmux-compat shim does not consume `split-window -e KEY=VALUE`; it leaks
    // the flags into the spawned pane's shell command, which fails with
    // `command not found: -e`. Deliver env through an `env KEY=VALUE ...` prefix on
    // the pane command instead.
    //
    // Two properties keep this robust:
    //  1. `env` (not an `export ... &&` prefix) is shell-neutral. The pane shell may
    //     be fish or another non-POSIX shell where `export FOO=bar` is a syntax error
    //     parsed before node ever starts; `env FOO=bar cmd` is just arguments to the
    //     external `env` binary and works in every shell.
    //  2. The command is returned as a SINGLE shell-command argument. tmux runs a
    //     one-argument command through the shell, so this stays correct on both the
    //     cmux shim (which prepends `cd -- '<cwd>' &&` from `-c`) and a real tmux that
    //     happens to inherit cmux env vars (e.g. a nested native tmux), where it runs
    //     via `sh -c`. Multiple arguments would instead be exec'd directly with the
    //     single quotes intact. Every value and command token is single-quoted to
    //     survive shell word-splitting.
    const envPrefix = envEntries.length > 0
      ? `env ${envEntries.map(([key, value]) => `${key}=${shellEscapeSingle(value)}`).join(' ')} `
      : '';
    return [envPrefix + command.map((token) => shellEscapeSingle(token)).join(' ')];
  }

  return [
    ...envEntries.flatMap(([key, value]) => ['-e', `${key}=${value}`]),
    ...command,
  ];
}

function buildQuestionUiProcessEnv(
  baseEnv: NodeJS.ProcessEnv,
  options: {
    sessionId?: string;
    returnTarget?: string;
  },
): NodeJS.ProcessEnv {
  return {
    ...baseEnv,
    ...(options.sessionId ? { OMX_SESSION_ID: options.sessionId } : {}),
    ...(options.returnTarget ? {
      OMX_QUESTION_RETURN_TARGET: options.returnTarget,
      OMX_QUESTION_RETURN_TRANSPORT: 'tmux-send-keys',
    } : {}),
  };
}

function quoteCmdArg(value: string): string {
  return `"${value.replace(/"/g, '""')}"`;
}

function buildWindowsConsoleStartCommand(command: string, args: string[]): string {
  return [
    'start',
    '"OMX Question"',
    '/wait',
    quoteCmdArg(command),
    ...args.map(quoteCmdArg),
  ].join(' ');
}

function quoteWindowsInteractiveCmdArg(value: string): string {
  return `"${value.replace(/%/g, '%%').replace(/"/g, '""')}"`;
}

function buildWindowsPsmuxQuestionUiCommand(
  recordPath: string,
  options: {
    cwd: string;
    env?: NodeJS.ProcessEnv;
    sessionId?: string;
    returnTarget?: string;
  },
): string {
  const envEntries: Array<[string, string]> = [];
  if (options.sessionId) envEntries.push(['OMX_SESSION_ID', options.sessionId]);
  if (options.returnTarget) {
    envEntries.push(['OMX_QUESTION_RETURN_TARGET', options.returnTarget]);
    envEntries.push(['OMX_QUESTION_RETURN_TRANSPORT', 'tmux-send-keys']);
  }
  const envPrefix = envEntries.map(([key, value]) => `set "${key}=${value.replace(/%/g, '%%').replace(/"/g, '""')}"`).join(' && ');
  const command = [process.execPath, ...resolveQuestionUiProcessArgs(recordPath, options)]
    .map((token) => quoteWindowsInteractiveCmdArg(token))
    .join(' ');
  return envPrefix ? `${envPrefix} && ${command}` : command;
}

function launchWindowsPsmuxShellQuestionPane(
  execTmux: ExecTmuxSync,
  sleepImpl: SleepSync,
  recordPath: string,
  options: {
    cwd: string;
    env?: NodeJS.ProcessEnv;
    sessionId?: string;
    returnTarget?: string;
    launchedAt: string;
  },
): QuestionRendererState {
  const rawPane = execTmux([
    'new-window',
    '-n',
    'OMX Question',
    '-P',
    '-F',
    '#{pane_id}',
    '-c',
    options.cwd,
  ]);
  const paneId = parsePaneIdFromTmuxOutput(rawPane);
  if (!paneId) throw new Error('Failed to create psmux question renderer shell pane.');
  sleepImpl(QUESTION_RENDERER_PANE_SETTLE_MS);
  if (!isLaunchedQuestionPaneAlive(paneId, execTmux)) {
    throw new Error(`Question UI psmux pane ${paneId} disappeared immediately after launch.`);
  }

  const command = buildWindowsPsmuxQuestionUiCommand(recordPath, options);
  for (const argv of buildSendPaneArgvs(paneId, command, false)) {
    execTmux(argv);
  }
  sleepImpl(QUESTION_TEXT_SETTLE_MS);
  execTmux(['send-keys', '-t', paneId, 'C-m']);

  return {
    renderer: 'tmux-pane',
    target: paneId,
    launched_at: options.launchedAt,
    ...(options.returnTarget ? { return_target: options.returnTarget, return_transport: 'tmux-send-keys' as const } : {}),
  };
}

function defaultSpawnDetachedRenderer(command: string, args: string[], options: SpawnOptions): Pick<ChildProcess, 'pid' | 'unref'> {
  return spawn(command, args, options);
}

function defaultExecTmux(args: string[]): string {
  const tmux = resolveTmuxBinaryForPlatform();
  if (!tmux) throw new Error('tmux is unavailable; omx question requires tmux for OMX-owned question UI rendering.');
  return execFileSync(tmux, args, {
    encoding: 'utf-8',
    ...(process.platform === 'win32' ? { windowsHide: true } : {}),
  });
}

function readJsonFileIfExists(path: string): Record<string, unknown> | null {
  if (!existsSync(path)) return null;
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf-8')) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : null;
  } catch {
    return null;
  }
}

interface PersistedQuestionPane {
  pane: string;
  origin: string;
  scope: 'session' | 'root';
}

interface QuestionPaneClaim {
  pane: string;
  source: string;
}

interface QuestionPaneOwner {
  pane: string;
  source: string;
}

interface TmuxPaneOwnershipProbe {
  processPane?: string;
  singleLivePane?: string;
}

function readPersistedSessionStatePane(cwd: string, sessionId?: string): PersistedQuestionPane | undefined {
  if (!sessionId) return undefined;
  let path: string;
  try {
    path = join(getStateDir(cwd), 'session.json');
  } catch {
    return undefined;
  }
  const state = readJsonFileIfExists(path);
  if (!state) return undefined;
  if (safeString(state.session_id).trim() !== sessionId) return undefined;
  const pane = safeString(state.tmux_pane_id).trim();
  if (!isPaneId(pane)) return undefined;
  return { pane, origin: `session state ${path}`, scope: 'session' };
}

function readSessionScopedWorkflowPane(
  cwd: string,
  sessionId?: string,
): PersistedQuestionPane | undefined {
  if (!sessionId) return undefined;
  for (const mode of TRACKED_WORKFLOW_MODES) {
    let path: string;
    try {
      path = getStatePath(mode, cwd, sessionId);
    } catch {
      continue;
    }
    const state = readJsonFileIfExists(path);
    if (state?.active !== true) continue;
    const recordedSessionId = safeString(state.session_id).trim();
    if (recordedSessionId && recordedSessionId !== sessionId) continue;
    const pane = safeString(state.tmux_pane_id).trim();
    if (isPaneId(pane)) return { pane, origin: `${mode} state ${path}`, scope: 'session' };
  }
  return undefined;
}

function readRootWorkflowPane(cwd: string): PersistedQuestionPane | undefined {
  for (const mode of TRACKED_WORKFLOW_MODES) {
    let path: string;
    try {
      path = getStatePath(mode, cwd);
    } catch {
      continue;
    }
    const state = readJsonFileIfExists(path);
    if (state?.active !== true) continue;
    const pane = safeString(state.tmux_pane_id).trim();
    if (isPaneId(pane)) return { pane, origin: `${mode} state ${path}`, scope: 'root' };
  }
  return undefined;
}

function readPersistedQuestionPaneInfo(
  cwd: string,
  sessionId?: string,
): { sessionPanes: PersistedQuestionPane[]; rootPane?: PersistedQuestionPane } {
  const sessionPanes: PersistedQuestionPane[] = [];
  const sessionStatePane = readPersistedSessionStatePane(cwd, sessionId);
  if (sessionStatePane) sessionPanes.push(sessionStatePane);
  const workflowPane = readSessionScopedWorkflowPane(cwd, sessionId);
  if (workflowPane) sessionPanes.push(workflowPane);
  return { sessionPanes, rootPane: readRootWorkflowPane(cwd) };
}

function readPersistedQuestionReturnTarget(
  cwd: string,
  sessionId?: string,
): string | undefined {
  const { sessionPanes, rootPane } = readPersistedQuestionPaneInfo(cwd, sessionId);
  return sessionPanes[0]?.pane ?? rootPane?.pane;
}

function collectQuestionPaneClaims(env: NodeJS.ProcessEnv): QuestionPaneClaim[] {
  const claims: QuestionPaneClaim[] = [];
  const explicitPane = safeString(env.OMX_QUESTION_RETURN_PANE || env.OMX_LEADER_PANE_ID).trim();
  if (isPaneId(explicitPane)) claims.push({ pane: explicitPane, source: 'OMX_QUESTION_RETURN_PANE/OMX_LEADER_PANE_ID' });
  const hudLeaderPane = safeString(env.OMX_TMUX_HUD_LEADER_PANE).trim();
  if (isPaneId(hudLeaderPane)) claims.push({ pane: hudLeaderPane, source: 'OMX_TMUX_HUD_LEADER_PANE' });
  const envPane = safeString(env.TMUX_PANE).trim();
  if (isPaneId(envPane)) claims.push({ pane: envPane, source: 'TMUX_PANE' });
  return claims;
}

function formatPaneOwners(owners: QuestionPaneOwner[]): string {
  const byPane = new Map<string, string[]>();
  for (const owner of owners) {
    const sources = byPane.get(owner.pane) ?? [];
    if (!sources.includes(owner.source)) sources.push(owner.source);
    byPane.set(owner.pane, sources);
  }
  return [...byPane.entries()]
    .map(([pane, sources]) => `${pane} (${sources.join(', ')})`)
    .join('; ');
}

function assertSingleOwnedPane(owners: QuestionPaneOwner[], context: string): string | undefined {
  const distinctPanes = [...new Set(owners.map((owner) => owner.pane))];
  if (distinctPanes.length > 1) {
    throw new QuestionRendererLaunchError(
      'question_pane_ownership_conflict',
      `omx question found conflicting session-owned tmux panes during ${context}: ${formatPaneOwners(owners)}. Refusing to choose a window for the question UI or answer return.`,
    );
  }
  return distinctPanes[0];
}

function assertPaneClaimsMatchOwnedPane(
  owners: QuestionPaneOwner[],
  claims: QuestionPaneClaim[],
): void {
  const ownerPane = assertSingleOwnedPane(owners, 'pane resolution');
  if (!ownerPane) return;
  const conflictingClaim = claims.find((claim) => claim.pane !== ownerPane);
  if (!conflictingClaim) return;
  throw new QuestionRendererLaunchError(
    'question_pane_ownership_conflict',
    `omx question pane ownership conflict: ${conflictingClaim.source} pane ${conflictingClaim.pane} conflicts with the verified session-owned pane ${ownerPane} (${formatPaneOwners(owners)}). Refusing to open the question UI or return answers in another tmux window. Remove the stale pane override or fix the session binding.`,
  );
}

function readParentPid(pid: number): number | undefined {
  if (process.platform === 'win32') return undefined;
  try {
    const raw = execFileSync('ps', ['-o', 'ppid=', '-p', String(pid)], {
      encoding: 'utf-8',
      timeout: 1000,
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    }).trim();
    const parsed = Number.parseInt(raw, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
  } catch {
    return undefined;
  }
}

function findPaneByProcessAncestry(paneByPid: Map<number, string>, startPid: number): string | undefined {
  let currentPid = startPid;
  const visited = new Set<number>();
  while (currentPid > 1 && !visited.has(currentPid) && visited.size < 64) {
    visited.add(currentPid);
    const pane = paneByPid.get(currentPid);
    if (pane) return pane;
    const parentPid = readParentPid(currentPid);
    if (!parentPid || parentPid <= 1 || parentPid === currentPid) break;
    currentPid = parentPid;
  }
  return undefined;
}

function probeTmuxPaneOwnership(
  execTmux: ExecTmuxSync,
  platform: NodeJS.Platform,
): TmuxPaneOwnershipProbe {
  let raw: string;
  try {
    raw = execTmux(['list-panes', '-a', '-F', '#{pane_id}\t#{pane_pid}\t#{pane_dead}']);
  } catch {
    return {};
  }

  const livePanes = new Set<string>();
  const paneByPid = new Map<number, string>();
  for (const rawLine of raw.split('\n')) {
    const parts = rawLine.replace(/\r$/, '').split('\t').map((part) => part.trim());
    if (parts.length < 3) continue;
    const [paneId = '', pidRaw = '', deadRaw = ''] = parts;
    if (!isPaneId(paneId) || deadRaw === '1') continue;
    livePanes.add(paneId);
    const pid = Number.parseInt(pidRaw, 10);
    if (Number.isFinite(pid) && pid > 0 && !paneByPid.has(pid)) paneByPid.set(pid, paneId);
  }

  const livePaneList = [...livePanes];
  const processPane = platform === 'win32'
    ? undefined
    : findPaneByProcessAncestry(paneByPid, process.pid);
  return {
    ...(processPane ? { processPane } : {}),
    ...(livePaneList.length === 1 ? { singleLivePane: livePaneList[0] } : {}),
  };
}

function collectRuntimeOwnedPanes(probe: TmuxPaneOwnershipProbe): QuestionPaneOwner[] {
  const owners: QuestionPaneOwner[] = [];
  if (probe.processPane) owners.push({ pane: probe.processPane, source: 'requesting process ancestry' });
  if (probe.singleLivePane) owners.push({ pane: probe.singleLivePane, source: 'single live tmux pane' });
  return owners;
}

function initialReturnTargetFrom(
  owners: QuestionPaneOwner[],
  claims: QuestionPaneClaim[],
  rootFallback: PersistedQuestionPane | undefined,
): string | undefined {
  const ownerPane = assertSingleOwnedPane(owners, 'pane resolution');
  if (ownerPane) return ownerPane;
  return claims[0]?.pane ?? rootFallback?.pane;
}


function isCurrentTmuxSessionAttached(
  execTmux: ExecTmuxSync = defaultExecTmux,
  env: NodeJS.ProcessEnv = process.env,
  targetPane?: string,
): boolean {
  const paneTarget = targetPane ?? safeString(env.TMUX_PANE).trim();
  const targetArgs = isPaneId(paneTarget) ? ['-t', paneTarget] : [];
  try {
    const attached = execTmux(['display-message', '-p', ...targetArgs, '#{session_attached}']).trim();
    return Number.parseInt(attached, 10) > 0;
  } catch (error) {
    const detail = describeTmuxProbeError(error);
    if (isTmuxAccessDeniedError(error)) {
      throw new QuestionRendererLaunchError(
        'question_tmux_access_denied',
        `omx question cannot determine whether the tmux session is attached because tmux access was denied during the attachment probe. The current sandbox or OS policy may not allow access to the tmux socket. ${detail}`,
        { cause: error },
      );
    }
    throw new QuestionRendererLaunchError(
      'question_tmux_probe_failed',
      `omx question cannot determine whether the tmux session is attached because the tmux attachment probe failed. ${detail}`,
      { cause: error },
    );
  }
}

export function isLaunchedQuestionPaneAlive(
  paneId: string,
  execTmux: ExecTmuxSync,
): boolean {
  if (!isPaneId(paneId)) return false;
  try {
    const status = execTmux(['list-panes', '-t', paneId, '-F', '#{pane_dead}\t#{pane_id}']);
    return status
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .some((line) => {
        const [paneDead = '', resolvedPaneId = ''] = line.split('\t');
        return resolvedPaneId === paneId && paneDead !== '1';
      });
  } catch {
    return false;
  }
}

export function isLaunchedQuestionSessionAlive(
  sessionName: string,
  execTmux: ExecTmuxSync,
): boolean {
  if (!safeString(sessionName).trim()) return false;
  try {
    execTmux(['has-session', '-t', sessionName]);
    return true;
  } catch {
    return false;
  }
}

export function isWindowsConsoleRendererAlive(pid: number | undefined): boolean {
  if (!Number.isInteger(pid) || Number(pid) <= 0) return true;
  try {
    process.kill(Number(pid), 0);
    return true;
  } catch {
    return false;
  }
}

export function isQuestionRendererAlive(
  renderer: QuestionRendererState | undefined,
  execTmux: ExecTmuxSync = defaultExecTmux,
): boolean {
  if (!renderer) return true;
  if (renderer.renderer === 'tmux-pane') return isLaunchedQuestionPaneAlive(renderer.target, execTmux);
  if (renderer.renderer === 'tmux-session') {
    if (renderer.target === 'test-noop-renderer') return true;
    return isLaunchedQuestionSessionAlive(renderer.target, execTmux);
  }
  if (renderer.renderer === 'windows-console') return isWindowsConsoleRendererAlive(renderer.pid);
  return true;
}

export function closeQuestionRenderer(
  renderer: QuestionRendererState | undefined,
  execTmux: ExecTmuxSync = defaultExecTmux,
): boolean {
  if (!renderer) return false;
  try {
    if (renderer.renderer === 'tmux-pane' && isPaneId(renderer.target)) {
      execTmux(['kill-pane', '-t', renderer.target]);
      return true;
    }
    if (renderer.renderer === 'tmux-session' && renderer.target !== 'test-noop-renderer' && safeString(renderer.target).trim()) {
      execTmux(['kill-session', '-t', renderer.target]);
      return true;
    }
    if (renderer.renderer === 'windows-console') {
      return false;
    }
  } catch {
    return false;
  }
  return false;
}

export interface LiveQuestionRecord {
  recordPath: string;
  record: QuestionRecord;
}

function getQuestionStateDirForRenderer(cwd: string, sessionId?: string): string {
  return join(getStateDir(cwd, sessionId), 'questions');
}

function isQuestionRecord(value: unknown): value is QuestionRecord {
  return Boolean(
    value
      && typeof value === 'object'
      && (value as { kind?: unknown }).kind === 'omx.question/v1'
      && typeof (value as { question_id?: unknown }).question_id === 'string',
  );
}

export function findLiveQuestionsForSession(
  cwd: string,
  sessionId: string | undefined,
  execTmux: ExecTmuxSync = defaultExecTmux,
  options: { excludeRecordPath?: string } = {},
): LiveQuestionRecord[] {
  const questionsDir = getQuestionStateDirForRenderer(cwd, sessionId);
  if (!existsSync(questionsDir)) return [];
  const live: LiveQuestionRecord[] = [];
  const excludeRecordPath = options.excludeRecordPath;
  for (const entry of readdirSync(questionsDir, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
    const recordPath = join(questionsDir, entry.name);
    if (excludeRecordPath && recordPath === excludeRecordPath) continue;
    const record = readJsonFileIfExists(recordPath);
    if (!isQuestionRecord(record)) continue;
    if (record.status !== 'prompting') continue;
    if (!isQuestionRendererAlive(record.renderer, execTmux)) continue;
    live.push({ recordPath, record });
  }
  return live.sort((left, right) => left.record.created_at.localeCompare(right.record.created_at));
}

export async function supersedeLiveQuestionsForSession(
  cwd: string,
  sessionId: string | undefined,
  execTmux: ExecTmuxSync = defaultExecTmux,
  options: { excludeRecordPath?: string; nowIso?: string } = {},
): Promise<LiveQuestionRecord[]> {
  const live = findLiveQuestionsForSession(cwd, sessionId, execTmux, options);
  const nowIso = options.nowIso ?? new Date().toISOString();
  const superseded: LiveQuestionRecord[] = [];
  for (const item of live) {
    const record = await markQuestionSuperseded(item.recordPath, {
      nowIso,
      closeQuestionRenderer: (renderer) => closeQuestionRenderer(renderer, execTmux),
    });
    if (record) superseded.push({ recordPath: item.recordPath, record });
  }
  return superseded;
}

export async function launchQuestionRenderer(
  options: LaunchQuestionRendererOptions,
  deps: {
    strategy?: QuestionRendererStrategy;
    execTmux?: ExecTmuxSync;
    sleepSync?: SleepSync;
    spawnDetachedRenderer?: SpawnDetachedRenderer;
  } = {},
): Promise<QuestionRendererState> {
  const strategy = deps.strategy ?? resolveQuestionRendererStrategy(options.env ?? process.env, undefined, {
    cwd: options.cwd,
    sessionId: options.sessionId,
    platform: options.platform,
    stdinIsTTY: options.stdinIsTTY,
    stdoutIsTTY: options.stdoutIsTTY,
  });
  const execTmux = deps.execTmux ?? defaultExecTmux;
  const sleepImpl = deps.sleepSync ?? sleepSync;
  const spawnDetachedRenderer = deps.spawnDetachedRenderer ?? defaultSpawnDetachedRenderer;
  const launchedAt = options.nowIso ?? new Date().toISOString();
  const env = options.env ?? process.env;

  if (strategy === 'unsupported') {
    throw new Error(
      'omx question cannot open a visible renderer because this process is outside an attached tmux pane and has no explicit tmux return bridge. Codex App/outside-tmux sessions need an attached tmux OMX CLI session or OMX_QUESTION_RETURN_PANE bridge. Run omx question from inside tmux.',
    );
  }

  const platform = options.platform ?? process.platform;
  const persistedPaneInfo = readPersistedQuestionPaneInfo(options.cwd, options.sessionId);
  const claims = collectQuestionPaneClaims(env);
  const persistedOwners: QuestionPaneOwner[] = persistedPaneInfo.sessionPanes.map((entry) => ({
    pane: entry.pane,
    source: entry.origin,
  }));
  assertPaneClaimsMatchOwnedPane(persistedOwners, claims);
  let returnTarget = initialReturnTargetFrom(persistedOwners, claims, persistedPaneInfo.rootPane);
  let ownershipProbe: TmuxPaneOwnershipProbe | undefined;

  if (strategy === 'inside-tmux' && !returnTarget) {
    ownershipProbe = probeTmuxPaneOwnership(execTmux, platform);
    const runtimeOwners = collectRuntimeOwnedPanes(ownershipProbe);
    assertPaneClaimsMatchOwnedPane(runtimeOwners, claims);
    returnTarget = initialReturnTargetFrom(runtimeOwners, claims, persistedPaneInfo.rootPane);
  }

  if (strategy === 'inside-tmux' && !returnTarget) {
    throw new QuestionRendererLaunchError(
      'question_pane_ownership_unverified',
      'omx question cannot verify which tmux pane belongs to this session: no verified session-owned pane, explicit OMX_QUESTION_RETURN_PANE/%pane bridge, or process-owned pane was found. Refusing to use the active tmux window as an ownership substitute. Run from an attached tmux pane, set OMX_QUESTION_RETURN_PANE to a verified %pane, or bind the session state.',
    );
  }

  if (strategy === 'inside-tmux') {
    if (!ownershipProbe) {
      ownershipProbe = probeTmuxPaneOwnership(execTmux, platform);
    }
    const runtimeOwners = collectRuntimeOwnedPanes(ownershipProbe);
    if (runtimeOwners.length > 0) {
      assertPaneClaimsMatchOwnedPane(runtimeOwners, claims);
      const combinedOwners = [...persistedOwners, ...runtimeOwners];
      assertPaneClaimsMatchOwnedPane(combinedOwners, claims);
      returnTarget = initialReturnTargetFrom(combinedOwners, claims, persistedPaneInfo.rootPane);
    }
  }

  const commandArgs = buildQuestionUiTmuxArgs(options.recordPath, {
    cwd: options.cwd,
    env: options.env,
    sessionId: options.sessionId,
    returnTarget,
    underCmux: isRunningUnderCmux(env),
  });

  if (strategy === 'windows-psmux-shell-pane') {
    await supersedeLiveQuestionsForSession(options.cwd, options.sessionId, execTmux, {
      excludeRecordPath: options.recordPath,
      nowIso: launchedAt,
    });
    return launchWindowsPsmuxShellQuestionPane(execTmux, sleepImpl, options.recordPath, {
      cwd: options.cwd,
      env: options.env,
      sessionId: options.sessionId,
      returnTarget,
      launchedAt,
    });
  }

  if (strategy === 'inside-tmux') {
    const splitTarget = returnTarget ? ['-t', returnTarget] : [];
    const attachedCheckTarget = safeString(env.TMUX).trim()
      ? returnTarget || safeString(env.TMUX_PANE).trim() || undefined
      : undefined;
    if (safeString(env.TMUX).trim() && !isCurrentTmuxSessionAttached(execTmux, env, attachedCheckTarget)) {
      throw new Error(
        'omx question cannot open a visible renderer because this tmux session has no attached client. Run omx question from an attached tmux pane.',
      );
    }

    await supersedeLiveQuestionsForSession(options.cwd, options.sessionId, execTmux, {
      excludeRecordPath: options.recordPath,
      nowIso: launchedAt,
    });

    const sizingTarget = returnTarget || safeString(env.TMUX_PANE).trim() || undefined;
    const availableWidthInfo = resolveAvailablePaneWidth(execTmux, sizingTarget);
    const newWindowTarget = resolveNewWindowTarget(execTmux, returnTarget);
    const newWindowTargetArgs = newWindowTarget ? ['-t', newWindowTarget] : [];
    if (sizingTarget && availableWidthInfo.probeFailed) {
      return launchQuestionPane(
        execTmux,
        sleepImpl,
        [
          'new-window',
          '-n',
          'OMX Question',
          ...newWindowTargetArgs,
          '-P',
          '-F',
          '#{pane_id}',
          '-c',
          options.cwd,
          ...commandArgs,
        ],
        launchedAt,
        returnTarget,
      );
    }

    const availableHeight = resolveAvailablePaneHeight(execTmux, sizingTarget);
    const availableWidth = availableWidthInfo.width;
    const estimatedRenderFootprint = estimateQuestionRenderFootprint(
      readQuestionRecordForSizing(options.recordPath),
      availableWidth,
    );
    const questionNeedsFullWindow = shouldOpenQuestionInNewWindow(
      availableHeight,
      estimatedRenderFootprint,
    );
    const requestedHeight = computeAdaptiveQuestionPaneHeight(
      availableHeight,
      estimatedRenderFootprint,
    );
    return launchQuestionPane(
      execTmux,
      sleepImpl,
      questionNeedsFullWindow
        ? [
            'new-window',
            '-n',
            'OMX Question',
            ...newWindowTargetArgs,
            '-P',
            '-F',
            '#{pane_id}',
            '-c',
            options.cwd,
            ...commandArgs,
          ]
        : [
            'split-window',
            '-v',
            '-l',
            String(requestedHeight),
            ...splitTarget,
            '-P',
            '-F',
            '#{pane_id}',
            '-c',
            options.cwd,
            ...commandArgs,
          ],
      launchedAt,
      returnTarget,
    );
  }

  if (strategy === 'windows-console') {
    const uiArgs = resolveQuestionUiProcessArgs(options.recordPath, { cwd: options.cwd, env: options.env });
    const child = spawnDetachedRenderer(
      env.ComSpec || 'cmd.exe',
      ['/d', '/s', '/c', buildWindowsConsoleStartCommand(process.execPath, uiArgs)],
      {
        cwd: options.cwd,
        env: buildQuestionUiProcessEnv(env, { sessionId: options.sessionId, returnTarget }),
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      },
    );
    child.unref();
    return {
      renderer: 'windows-console',
      target: child.pid ? `pid:${child.pid}` : 'windows-console',
      launched_at: launchedAt,
      ...(Number.isInteger(child.pid) ? { pid: child.pid } : {}),
      ...(returnTarget ? { return_target: returnTarget, return_transport: 'tmux-send-keys' } : {}),
    };
  }

  if (strategy === 'inline-tty') {
    return {
      renderer: 'inline-tty',
      target: 'inline-tty',
      launched_at: launchedAt,
    };
  }

  if (strategy === 'detached-tmux') {
    await supersedeLiveQuestionsForSession(options.cwd, options.sessionId, execTmux, {
      excludeRecordPath: options.recordPath,
      nowIso: launchedAt,
    });
    const baseName = basename(options.recordPath, '.json').replace(/[^A-Za-z0-9_-]+/g, '-').slice(0, 32) || 'question';
    const sessionName = `omx-question-${baseName}`;
    const output = execTmux([
      'new-session',
      '-d',
      '-P',
      '-F',
      '#{session_name}',
      '-s',
      sessionName,
      '-c',
      options.cwd,
      ...commandArgs,
    ]).trim();
    const target = output || sessionName;
    sleepImpl(QUESTION_RENDERER_SESSION_SETTLE_MS);
    if (!isLaunchedQuestionSessionAlive(target, execTmux)) {
      throw new Error(`Question UI session ${target} disappeared immediately after launch.`);
    }
    return {
      renderer: 'tmux-session',
      target,
      launched_at: launchedAt,
    };
  }

  if (strategy === 'test-noop') {
    return {
      renderer: 'tmux-session',
      target: 'test-noop-renderer',
      launched_at: launchedAt,
    };
  }

  const exhaustiveStrategy: never = strategy;
  throw new Error(`Unsupported omx question renderer strategy: ${exhaustiveStrategy}`);
}
