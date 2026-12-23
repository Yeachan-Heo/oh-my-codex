/**
 * OMX HUD - Statusline composer
 *
 * Renders HudRenderContext into formatted ANSI strings.
 */

import type { HudRenderContext, HudPreset, NativeAgentForHud, TeamWorkerForHud } from './types.js';
import { green, yellow, cyan, dim, bold, magenta, getRalphColor, isColorEnabled, RESET } from './colors.js';
import { HUD_TMUX_HEIGHT_LINES, HUD_TMUX_MAX_HEIGHT_LINES, HUD_TMUX_ULTRAGOAL_HEIGHT_LINES } from './constants.js';

const SEP = dim(' | ');
const CONTROL_CHARS_RE = /[\u0000-\u001f\u007f-\u009f]/g;
const ANSI_SGR_RE = /\x1b\[[0-9;]*m/g;

export interface RenderHudOptions {
  maxWidth?: number;
  maxLines?: number;
}

function sanitizeDynamicText(value: string): string {
  return value.replace(CONTROL_CHARS_RE, '');
}

function stripAnsi(value: string): string {
  return value.replace(ANSI_SGR_RE, '');
}

function visibleLength(value: string): number {
  return stripAnsi(value).length;
}

function formatTokenCount(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}k`;
  return `${value}`;
}

function isCurrentSessionMetrics(ctx: HudRenderContext): boolean {
  if (!ctx.metrics || !ctx.session?.started_at || !ctx.metrics.last_activity) return true;

  const sessionStart = new Date(ctx.session.started_at).getTime();
  const lastActivity = new Date(ctx.metrics.last_activity).getTime();
  if (!Number.isFinite(sessionStart) || !Number.isFinite(lastActivity)) return true;

  return lastActivity >= sessionStart;
}

// ============================================================================
// Element Renderers
// ============================================================================

function renderGitBranch(ctx: HudRenderContext): string | null {
  if (!ctx.gitBranch) return null;
  const gitBranch = sanitizeDynamicText(ctx.gitBranch);
  if (!gitBranch) return null;
  return cyan(gitBranch);
}

const GUARDEX_SPINNER_FRAMES = ['◐', '◓', '◑', '◒'] as const;
const GUARDEX_SPINNER_FRAME_MS = 400;

function renderGuardexFinish(ctx: HudRenderContext): string | null {
  if (!ctx.guardexFinish?.active) return null;
  const { index, total, state } = ctx.guardexFinish;
  if (!Number.isSafeInteger(index) || !Number.isSafeInteger(total) || index <= 0 || total <= 0 || index > total) return null;
  const stage = sanitizeDynamicText(ctx.guardexFinish.stage).slice(0, 40);
  if (!stage) return null;
  const animates = state === 'running' && (stage === 'review' || stage === 'autofix');
  const frame = animates
    ? ` ${GUARDEX_SPINNER_FRAMES[Math.floor(Date.now() / GUARDEX_SPINNER_FRAME_MS) % GUARDEX_SPINNER_FRAMES.length]}`
    : '';
  return yellow(`gx:${index}/${total} ${stage}${frame}`);
}

function renderRalph(ctx: HudRenderContext): string | null {
  if (!ctx.ralph) return null;
  const { iteration, max_iterations } = ctx.ralph;
  if (!Number.isFinite(iteration) || !Number.isFinite(max_iterations)) {
    return yellow('ralph');
  }
  const safeIteration = iteration as number;
  const safeMaxIterations = max_iterations as number;
  if (!isColorEnabled()) return `ralph:${safeIteration}/${safeMaxIterations}`;
  const color = getRalphColor(safeIteration, safeMaxIterations);
  return `${color}ralph:${safeIteration}/${safeMaxIterations}${RESET}`;
}

function renderUltrawork(ctx: HudRenderContext): string | null {
  if (!ctx.ultrawork) return null;
  return cyan('ultrawork');
}

function normalizeHudPhase(phase: string | undefined): string {
  return (phase || '').toLowerCase().replace(/_/g, '-');
}

function isLateAutopilotHudPhase(phase: string): boolean {
  const normalized = normalizeHudPhase(phase);
  return normalized === 'code-review' || normalized === 'ultraqa';
}

function isAutopilotLateGateSource(ctx: HudRenderContext, stage: 'code-review' | 'ultraqa'): boolean {
  return normalizeHudPhase(ctx.autopilot?.current_phase) === stage;
}

function hasAutopilotLateGateReplacement(ctx: HudRenderContext, phase: string): boolean {
  const normalized = normalizeHudPhase(phase);
  if (normalized === 'code-review') {
    return ctx.codeReview?.source === 'autopilot' && isAutopilotLateGateSource(ctx, 'code-review');
  }
  if (normalized === 'ultraqa') {
    return ctx.ultraqa?.source === 'autopilot' && isAutopilotLateGateSource(ctx, 'ultraqa');
  }
  return false;
}

function renderAutopilot(ctx: HudRenderContext): string | null {
  if (!ctx.autopilot) return null;
  const phase = sanitizeDynamicText(ctx.autopilot.current_phase || 'active') || 'active';
  if (isLateAutopilotHudPhase(phase) && hasAutopilotLateGateReplacement(ctx, phase)) return null;
  return yellow(`autopilot:${phase}`);
}

function renderStaleAutopilot(ctx: HudRenderContext): string | null {
  if (!ctx.staleAutopilot) return null;
  const phase = sanitizeDynamicText(ctx.staleAutopilot.current_phase || 'active') || 'active';
  return yellow(`autopilot:stale:${phase}`);
}

function renderRalplan(ctx: HudRenderContext): string | null {
  if (!ctx.ralplan) return null;
  const iteration = ctx.ralplan.iteration;
  const planningComplete = ctx.ralplan.planning_complete === true;
  if (typeof iteration === 'number' && Number.isFinite(iteration)) {
    const max = planningComplete ? iteration : '?';
    return cyan(`ralplan:${iteration}/${max}`);
  }
  const phase = sanitizeDynamicText(ctx.ralplan.current_phase || 'active') || 'active';
  return cyan(`ralplan:${phase}`);
}

function renderDeepInterview(ctx: HudRenderContext): string | null {
  if (!ctx.deepInterview) return null;
  const phase = sanitizeDynamicText(ctx.deepInterview.current_phase || 'active') || 'active';
  const lockSuffix = ctx.deepInterview.input_lock_active ? ':lock' : '';
  return yellow(`interview:${phase}${lockSuffix}`);
}

function renderAutoresearch(ctx: HudRenderContext): string | null {
  if (!ctx.autoresearch) return null;
  const phase = sanitizeDynamicText(ctx.autoresearch.current_phase || 'active') || 'active';
  return cyan(`research:${phase}`);
}

function renderCodeReview(ctx: HudRenderContext): string | null {
  if (!ctx.codeReview) return null;
  if (ctx.codeReview.source === 'autopilot' && !isAutopilotLateGateSource(ctx, 'code-review')) return null;
  const phase = sanitizeDynamicText(ctx.codeReview.current_phase || 'active') || 'active';
  if (ctx.codeReview.source === 'autopilot') {
    return green(`autopilot:code-review`);
  }
  return green(`code-review:${phase}`);
}

function renderUltraqa(ctx: HudRenderContext): string | null {
  if (!ctx.ultraqa) return null;
  if (ctx.ultraqa.source === 'autopilot' && !isAutopilotLateGateSource(ctx, 'ultraqa')) return null;
  const phase = sanitizeDynamicText(ctx.ultraqa.current_phase || 'active') || 'active';
  if (ctx.ultraqa.source === 'autopilot') {
    return green(`autopilot:ultraqa`);
  }
  return green(`qa:${phase}`);
}

function formatTeamSummary(ctx: HudRenderContext): string | null {
  if (!ctx.team?.active) return null;
  const count = ctx.team.agent_count;
  const name = ctx.team.team_name ? sanitizeDynamicText(ctx.team.team_name).trim() : '';
  if (count !== undefined && Number.isSafeInteger(count) && count > 0) {
    return name ? `team:${name} (${count} workers)` : `team:${count} workers`;
  }
  if (name) {
    return `team:${name}`;
  }
  return 'team';
}

function renderTeam(ctx: HudRenderContext): string | null {
  const summary = formatTeamSummary(ctx);
  return summary ? green(summary) : null;
}

function normalizeTrailingEllipsis(value: string): string {
  return value.replace(/(?:\.\.\.|…)+$/u, '…');
}

function truncateDynamicText(value: string, maxLength: number): string {
  if (value.length <= maxLength) return normalizeTrailingEllipsis(value);
  if (maxLength <= 1) return '…';
  return normalizeTrailingEllipsis(`${value.slice(0, maxLength - 1).trimEnd()}…`);
}

export function getHudRenderMaxLines(ctx: Pick<HudRenderContext, 'ultragoal' | 'team' | 'nativeAgents'>): number {
  const summaryLines = ctx.ultragoal?.active ? HUD_TMUX_ULTRAGOAL_HEIGHT_LINES : HUD_TMUX_HEIGHT_LINES;
  return summaryLines + (ctx.team?.active ? ctx.team.workers?.length ?? 0 : 0) + (ctx.nativeAgents?.length ?? 0);
}

function clampHudMaxLines(ctx: HudRenderContext, maxLines: number | undefined): number {
  const adaptiveMaxLines = getHudRenderMaxLines(ctx);
  if (!Number.isFinite(maxLines ?? Number.NaN) || (maxLines ?? 0) <= 0) return adaptiveMaxLines;
  return Math.min(Math.floor(maxLines ?? adaptiveMaxLines), adaptiveMaxLines);
}

function renderTeamWorkers(workers: TeamWorkerForHud[], maxWidth: number): string[] {
  const cells = workers.map(worker => {
    let updated = '';
    if (worker.updatedAt && Number.isFinite(Date.parse(worker.updatedAt))) {
      const seconds = Math.max(0, Math.floor((Date.now() - Date.parse(worker.updatedAt)) / 1000));
      updated = `updated:${seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m`} ago`;
    }
    return [
      sanitizeDynamicText(worker.name), worker.state,
      worker.taskId ? `task:${sanitizeDynamicText(worker.taskId)}` : '',
      worker.role ? sanitizeDynamicText(worker.role) : '',
      worker.paneId ? `pane:${sanitizeDynamicText(worker.paneId)}` : '',
      updated,
    ];
  });
  const columns = [0, 1, 2, 3, 4, 5].filter(column => column < 2 || cells.some(row => row[column]));
  const widths = columns.map(column => Math.max(...cells.map(row => visibleLength(row[column] || '-'))));
  let separator = SEP;
  const rowWidth = () => widths.reduce((sum, width) => sum + width, 1) + Math.max(0, columns.length - 2) * visibleLength(separator);
  // Remove optional columns as a unit so the remaining roster stays aligned.
  while (rowWidth() > maxWidth && (columns.at(-1) ?? 0) >= 3) {
    columns.pop();
    widths.pop();
  }
  if (rowWidth() > maxWidth) {
    const hasTask = columns[2] === 2;
    let nameBudget = maxWidth - widths[1] - 1 - (hasTask ? widths[2] + 3 : 0);
    if (nameBudget < 3) {
      separator = ' ';
      if (hasTask) {
        for (const row of cells) row[2] = row[2].replace(/^task:/, '#');
        widths[2] = Math.max(...cells.map(row => visibleLength(row[2] || '-')));
      }
      nameBudget = maxWidth - widths[1] - 1 - (hasTask ? widths[2] + 1 : 0);
    }
    widths[0] = Math.min(widths[0], Math.max(1, nameBudget));
    if (hasTask) widths[2] = Math.min(widths[2], Math.max(1, maxWidth - widths[0] - widths[1] - 1 - visibleLength(separator)));
  }
  return cells.map((row, index) => {
    const padded = columns.map((column, position) => {
      let value = row[column] || '-';
      if (column === 0 && visibleLength(value) > widths[position]) value = value.replace(/^worker-(\d+)$/, 'w$1');
      value = ellipsizeSegment(value, widths[position]);
      return position === columns.length - 1 ? value : value + ' '.repeat(widths[position] - visibleLength(value));
    });
    const label = `${padded[0]} ${padded[1]}`;
    const state = workers[index].state;
    const status = state === 'working' || state === 'done' ? green(label)
      : state === 'blocked' || state === 'failed' ? yellow(label) : dim(label);
    return [status, ...padded.slice(2).map((value, position) => columns[position + 2] === 5 ? dim(value) : value)].join(separator);
  });
}

function buildNativeAgentCells(agent: NativeAgentForHud): string[] {
  const name = sanitizeDynamicText(agent.name);
  const role = sanitizeDynamicText(agent.role ?? '');
  const scope = sanitizeDynamicText(agent.scope ?? '');
  const agentPath = sanitizeDynamicText(agent.agentPath ?? '');
  const longName = agentPath.startsWith('/root/') ? agentPath.slice('/root/'.length) : agentPath;
  const turnCount = Number.isInteger(agent.turnCount) && (agent.turnCount ?? 0) > 1 ? agent.turnCount : null;
  const firstSeenAt = Date.parse(agent.firstSeenAt ?? '');
  const seconds = Math.max(0, Math.floor((Date.now() - firstSeenAt) / 1000));
  const elapsed = Number.isFinite(seconds) ? (seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m`) : '';
  return [
    cyan(`● ${name}`),
    role === name ? '' : role,
    elapsed ? dim(elapsed) : '',
    longName && longName !== name ? longName : '',
    scope,
    turnCount ? dim(`turns:${turnCount}`) : '',
  ];
}

function renderNativeAgents(agents: NativeAgentForHud[], maxWidth: number): string[] {
  if (agents.length === 0) return [];
  const cells = agents.map(buildNativeAgentCells);
  const columns = [0, 1, 2, 3, 4, 5].filter(column => column === 0 || cells.some(row => row[column]));
  const widths = columns.map(column => Math.max(...cells.map(row => visibleLength(row[column] || '-'))));
  const separatorWidth = visibleLength(SEP);
  const rowWidth = () => widths.reduce((sum, width) => sum + width, 0)
    + Math.max(0, columns.length - 1) * separatorWidth;
  // Drop optional metadata as a unit so the core name/type/time columns stay aligned.
  while (rowWidth() > maxWidth && (columns.at(-1) ?? 0) >= 3) {
    columns.pop();
    widths.pop();
  }
  if (rowWidth() > maxWidth) {
    let excess = rowWidth() - maxWidth;
    while (excess > 0) {
      let widest = -1;
      for (let index = 0; index < widths.length; index += 1) {
        if (widths[index] > 1 && (widest === -1 || widths[index] > widths[widest])) widest = index;
      }
      if (widest === -1) break;
      const reduction = Math.min(excess, widths[widest] - 1);
      widths[widest] -= reduction;
      excess -= reduction;
    }
  }
  return cells.map((row) => {
    let lastPosition = 0;
    columns.forEach((column, position) => {
      if (row[column]) lastPosition = position;
    });
    const rendered: string[] = [];
    for (let position = 0; position <= lastPosition; position += 1) {
      let value = row[columns[position]] || '-';
      value = ellipsizeSegment(value, widths[position]);
      if (position < lastPosition) {
        value += ' '.repeat(Math.max(0, widths[position] - visibleLength(value)));
      }
      rendered.push(value);
    }
    return rendered.join(SEP);
  });
}

function renderUltragoal(ctx: HudRenderContext): string | null {
  if (!ctx.ultragoal?.active) return null;
  const total = ctx.ultragoal.progressTotal;
  const complete = ctx.ultragoal.complete;
  if (!Number.isFinite(total) || total <= 0 || !Number.isFinite(complete)) {
    const phase = sanitizeDynamicText(ctx.ultragoal.current_phase || ctx.ultragoal.status || 'active') || 'active';
    return cyan(`ultragoal:${phase}`);
  }

  const teamSummary = formatTeamSummary(ctx);
  const progress = cyan(`ultragoal ${complete}/${total}${teamSummary ? ` + ${teamSummary}` : ''}`);
  const activeGoal = ctx.ultragoal.activeGoal ?? ctx.ultragoal.ongoingGoals?.[0];
  const formatGoal = (goal: typeof activeGoal, titleLength: number): string => {
    if (!goal) return '';
    const id = goal.id ? sanitizeDynamicText(goal.id) : '';
    const title = goal.title ? truncateDynamicText(sanitizeDynamicText(goal.title), titleLength) : '';
    const status = goal.status ? sanitizeDynamicText(goal.status) : '';
    const heading = [id, title].filter(Boolean).join(': ');
    return status && status !== 'in_progress' ? `${heading} (${status})` : heading;
  };
  const activeHeading = activeGoal ? formatGoal(activeGoal, 36) : '';
  const activeSummary = activeHeading ? magenta(activeHeading) : '';
  const ongoingGoals = [
    activeSummary,
  ].filter(Boolean);
  const rawObjective = activeGoal?.objective ? sanitizeDynamicText(activeGoal.objective) : '';
  const objective = ongoingGoals.length === 0 && rawObjective ? truncateDynamicText(rawObjective, 96) : '';
  const items = ongoingGoals.length > 0 ? ` ▶ ${ongoingGoals.join(' · ')}` : '';
  const summary = `${progress}${items}`;
  return objective ? `${summary} ▶ ${dim(`objective: ${objective}`)}` : summary;
}


function renderExecutionSummary(ctx: HudRenderContext): string | null {
  if (ctx.ultragoal?.active) return renderUltragoal(ctx);
  return renderTeam(ctx);
}

function renderTurns(ctx: HudRenderContext): string | null {
  if (!ctx.metrics || !isCurrentSessionMetrics(ctx)) return null;
  return dim(`turns:${ctx.metrics.session_turns}`);
}

function renderTokens(ctx: HudRenderContext): string | null {
  if (!ctx.metrics || !isCurrentSessionMetrics(ctx)) return null;

  const total =
    ctx.metrics.session_total_tokens
    ?? ((ctx.metrics.session_input_tokens ?? 0) + (ctx.metrics.session_output_tokens ?? 0));

  if (!Number.isFinite(total) || total <= 0) return null;
  return dim(`tokens:${formatTokenCount(total)}`);
}

function renderQuota(ctx: HudRenderContext): string | null {
  if (!ctx.metrics || !isCurrentSessionMetrics(ctx)) return null;
  const fiveHour = ctx.metrics.five_hour_limit_pct;
  const weekly = ctx.metrics.weekly_limit_pct;

  const parts: string[] = [];
  if (typeof fiveHour === 'number' && Number.isFinite(fiveHour) && fiveHour > 0) parts.push(`5h:${Math.round(fiveHour)}%`);
  if (typeof weekly === 'number' && Number.isFinite(weekly) && weekly > 0) parts.push(`wk:${Math.round(weekly)}%`);
  if (parts.length === 0) return null;
  return dim(`quota:${parts.join(',')}`);
}

function renderLastActivity(ctx: HudRenderContext): string | null {
  if (!ctx.hudNotify?.last_turn_at) return null;
  const lastAt = new Date(ctx.hudNotify.last_turn_at).getTime();
  if (Number.isNaN(lastAt)) return null;
  const now = Date.now();
  const diffSec = Math.max(0, Math.round((now - lastAt) / 1000));

  if (diffSec < 60) return dim(`last:${diffSec}s ago`);
  const diffMin = Math.round(diffSec / 60);
  return dim(`last:${diffMin}m ago`);
}

function renderTotalTurns(ctx: HudRenderContext): string | null {
  if (!ctx.metrics?.total_turns) return null;
  return dim(`total-turns:${ctx.metrics.total_turns}`);
}

function renderSessionDuration(ctx: HudRenderContext): string | null {
  if (!ctx.session?.started_at) return null;
  const startedAt = new Date(ctx.session.started_at).getTime();
  if (Number.isNaN(startedAt)) return null;
  const now = Date.now();
  const diffSec = Math.max(0, Math.round((now - startedAt) / 1000));

  if (diffSec < 60) return dim(`session:${diffSec}s`);
  // Round to minutes once, then split, so 59m 40s reads 1h0m rather than 60m
  const totalMin = Math.round(diffSec / 60);
  if (totalMin < 60) return dim(`session:${totalMin}m`);
  const hours = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  return dim(`session:${hours}h${mins}m`);
}

// ============================================================================
// Preset Configurations
// ============================================================================

type ElementRenderer = (ctx: HudRenderContext) => string | null;

const MINIMAL_ELEMENTS: ElementRenderer[] = [
  renderGitBranch,
  renderGuardexFinish,
  renderRalph,
  renderUltrawork,
  renderRalplan,
  renderDeepInterview,
  renderAutoresearch,
  renderCodeReview,
  renderUltraqa,
  renderExecutionSummary,
  renderStaleAutopilot,
  renderTurns,
];

const FOCUSED_ELEMENTS: ElementRenderer[] = [
  renderGitBranch,
  renderGuardexFinish,
  renderRalph,
  renderUltrawork,
  renderAutopilot,
  renderRalplan,
  renderDeepInterview,
  renderAutoresearch,
  renderCodeReview,
  renderUltraqa,
  renderExecutionSummary,
  renderStaleAutopilot,
  renderTurns,
  renderTokens,
  renderQuota,
  renderSessionDuration,
  renderLastActivity,
];

const FULL_ELEMENTS: ElementRenderer[] = [
  renderGitBranch,
  renderGuardexFinish,
  renderRalph,
  renderUltrawork,
  renderAutopilot,
  renderRalplan,
  renderDeepInterview,
  renderAutoresearch,
  renderCodeReview,
  renderUltraqa,
  renderExecutionSummary,
  renderStaleAutopilot,
  renderTurns,
  renderTokens,
  renderQuota,
  renderSessionDuration,
  renderLastActivity,
  renderTotalTurns,
];

function getElements(preset: HudPreset): ElementRenderer[] {
  switch (preset) {
    case 'minimal': return MINIMAL_ELEMENTS;
    case 'full': return FULL_ELEMENTS;
    case 'focused':
    default: return FOCUSED_ELEMENTS;
  }
}

function ellipsizeSegment(segment: string, maxWidth: number): string {
  if (!Number.isFinite(maxWidth) || maxWidth <= 0) return '';
  if (visibleLength(segment) <= maxWidth) return segment;

  const plain = stripAnsi(segment);
  if (plain.length <= maxWidth) return plain;
  if (maxWidth <= 1) return '…';
  if (maxWidth <= 4) return `${sliceAnsiVisible(segment, 0, Math.max(0, maxWidth - 1))}…`;

  const head = Math.max(1, Math.ceil((maxWidth - 1) / 2));
  const tail = Math.max(1, Math.floor((maxWidth - 1) / 2));
  return `${sliceAnsiVisible(segment, 0, head)}…${sliceAnsiVisible(segment, plain.length - tail, plain.length)}`;
}

function sliceAnsiVisible(value: string, start: number, end: number): string {
  if (end <= start) return '';

  let output = '';
  let visibleIndex = 0;
  let activeSgr = '';
  let emittedActiveSgr = false;

  for (let index = 0; index < value.length;) {
    const sgrMatch = value.slice(index).match(/^\x1b\[[0-9;]*m/);
    if (sgrMatch) {
      const code = sgrMatch[0];
      if (code === RESET || code === '\x1b[0m') {
        activeSgr = '';
      } else {
        activeSgr = code;
      }
      if (visibleIndex >= start && visibleIndex < end) {
        output += code;
      }
      index += code.length;
      continue;
    }

    const char = value[index] ?? '';
    if (visibleIndex >= start && visibleIndex < end) {
      if (!emittedActiveSgr && output.length === 0 && activeSgr) {
        output += activeSgr;
      }
      output += char;
      emittedActiveSgr = true;
    }
    visibleIndex += 1;
    index += 1;
    if (visibleIndex >= end) break;
  }

  return output && activeSgr ? `${output}${RESET}` : output;
}

function wrapHudParts(
  label: string,
  parts: string[],
  options: RenderHudOptions,
): string {
  const maxWidth = Number.isFinite(options.maxWidth) && (options.maxWidth ?? 0) > 0
    ? Math.max(12, Math.floor(options.maxWidth ?? 0))
    : Infinity;
  const maxLines = Number.isFinite(options.maxLines) && (options.maxLines ?? 0) > 0
    ? Math.max(1, Math.floor(options.maxLines ?? 0))
    : HUD_TMUX_MAX_HEIGHT_LINES;

  if (!Number.isFinite(maxWidth)) {
    return `${label} ${parts.join(SEP)}`;
  }

  const lines: string[] = [];
  const indent = ' '.repeat(Math.max(0, visibleLength(label) + 1));
  let currentLine = label;
  let hasContent = false;

  const pushLine = () => {
    lines.push(currentLine);
    currentLine = indent;
    hasContent = false;
  };

  for (const part of parts) {
    const linePrefix = hasContent ? indent : `${label} `;
    const available = Math.max(1, maxWidth - visibleLength(linePrefix));
    const segment = ellipsizeSegment(part, available);
    const separator = hasContent ? SEP : ' ';
    const candidate = `${currentLine}${separator}${segment}`;
    if (visibleLength(candidate) <= maxWidth) {
      currentLine = candidate;
      hasContent = true;
      continue;
    }

    if (lines.length + 1 < maxLines) {
      pushLine();
      currentLine = `${currentLine}${segment}`;
      hasContent = true;
      continue;
    }

    const overflow = dim('…');
    const overflowCandidate = `${currentLine}${hasContent ? SEP : ' '}${overflow}`;
    currentLine = visibleLength(overflowCandidate) <= maxWidth
      ? overflowCandidate
      : ellipsizeSegment(currentLine, maxWidth - 1) + '…';
    hasContent = true;
    break;
  }

  lines.push(currentLine);
  return lines.join('\n');
}

// ============================================================================
// Main Render
// ============================================================================

/** Render the HUD statusline from context and preset */
export function renderHud(
  ctx: HudRenderContext,
  preset: HudPreset,
  options: RenderHudOptions = {},
): string {
  const elements = getElements(preset);
  // Keep team identity (including combined Ultragoal summaries) ahead of other modes.
  const orderedElements = ctx.team?.active
    ? [renderExecutionSummary, ...elements.filter(fn => fn !== renderExecutionSummary)]
    : elements;
  const parts = orderedElements
    .map(fn => fn(ctx))
    .filter((s): s is string => s !== null);
  const agents = ctx.nativeAgents ?? [];
  if (agents.length > 0) parts.splice(ctx.team?.active ? 1 : 0, 0, cyan(`agents:${agents.length}`));

  const ver = ctx.version ? `#${ctx.version.replace(/^v/, '')}` : '';
  const label = bold(`[OMX${ver}]`);
  const renderOptions = {
    ...options,
    maxLines: clampHudMaxLines(ctx, options.maxLines),
  };

  if (parts.length === 0) {
    return wrapHudParts(label, [dim('No active modes.')], renderOptions);
  }

  const workers = ctx.team?.active ? ctx.team.workers ?? [] : [];
  const rosterCount = workers.length + agents.length;
  if (rosterCount === 0) return wrapHudParts(label, parts, renderOptions);
  const headerBudget = Math.max(1, renderOptions.maxLines - rosterCount);
  const header = wrapHudParts(label, parts, { ...renderOptions, maxLines: headerBudget });
  const availableRows = renderOptions.maxLines - countRenderedHudLines(header);
  const overflow = rosterCount > availableRows;
  const rowBudget = Math.max(0, availableRows - (overflow ? 1 : 0));
  const visibleWorkers = Math.min(rowBudget, workers.length);
  const visibleAgents = Math.max(0, rowBudget - visibleWorkers);
  const width = Number.isFinite(options.maxWidth) && (options.maxWidth ?? 0) > 0
    ? Math.max(12, Math.floor(options.maxWidth ?? 0)) : Infinity;
  const rows = [
    ...renderTeamWorkers(workers, width).slice(0, visibleWorkers),
    ...renderNativeAgents(agents.slice(0, visibleAgents), width),
  ];
  if (overflow && availableRows > 0) {
    const hiddenWorkers = workers.length - visibleWorkers;
    const hiddenAgents = agents.length - visibleAgents;
    rows.push(dim([
      hiddenWorkers > 0 ? `+${hiddenWorkers} workers` : '',
      hiddenAgents > 0 ? `+${hiddenAgents} agents` : '',
    ].filter(Boolean).join(', ')));
  }
  // Keep identity, status, and task ahead of optional metadata on narrow panes.
  return [header, ...rows.map(row => visibleLength(row) > width ? `${sliceAnsiVisible(row, 0, width - 1)}…` : row)].join('\n');
}

export function countRenderedHudLines(text: string): number {
  return text.replace(/\r/g, '').split('\n').length;
}
