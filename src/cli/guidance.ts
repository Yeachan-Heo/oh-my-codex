import { constants, closeSync, fstatSync, lstatSync, openSync, readSync } from 'node:fs';
import { join, parse, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { codexHome } from '../utils/paths.js';
import { INITIAL_MARKDOWN_VISIBILITY_STATE, inspectMarkdownLine } from '../planning/markdown-structure.js';
import { getStateDir, SESSION_ID_PATTERN } from '../mcp/state-paths.js';
import { TEAM_NAME_SAFE_PATTERN, WORKER_NAME_SAFE_PATTERN } from '../team/contracts.js';
import { resolveCanonicalTeamStateRoot } from '../team/state-root.js';
import {
  extractUserOmxPolicyBlocks,
  OMX_MANAGED_AGENTS_START_MARKER, OMX_MANAGED_AGENTS_END_MARKER,
  OMX_USER_POLICY_START_MARKER, OMX_USER_POLICY_END_MARKER,
} from '../utils/agents-md.js';
import { OMX_MODELS_START_MARKER, OMX_MODELS_END_MARKER } from '../utils/agents-model-table.js';
import { getSetupScopeFilePath, parsePersistedSetupPreferences, isSetupScope } from './setup-preferences.js';

const usage = `omx guidance inspect [--json] [--scope user|project] [--profile main|native-child|worker]
  [--session ID | --team NAME [--worker NAME]]`;

function selectors(args: string[]) {
  if (args[0] !== 'inspect') throw new Error();
  const { values, tokens } = parseArgs({ args: args.slice(1), options: {
    json: { type: 'boolean' }, profile: { type: 'string' }, scope: { type: 'string' },
    team: { type: 'string' }, worker: { type: 'string' }, session: { type: 'string' },
  }, tokens: true, strict: true });
  const supplied = tokens.filter(t => t.kind === 'option').map(t => t.name);
  if (new Set(supplied).size !== supplied.length) throw new Error();
  const { profile = 'main', scope, team, worker, session } = values;
  if (!['main', 'native-child', 'worker'].includes(profile) ||
      (scope !== undefined && !isSetupScope(scope)) ||
      (profile === 'worker' ? !team || session !== undefined : team !== undefined || worker !== undefined)) throw new Error();
  if (session !== undefined && !SESSION_ID_PATTERN.test(session)) throw new Error();
  if (team !== undefined && !TEAM_NAME_SAFE_PATTERN.test(team)) throw new Error();
  if (worker !== undefined && !WORKER_NAME_SAFE_PATTERN.test(worker)) throw new Error();
  return { profile, scope, team, worker, session, json: values.json };
}

// Only fixed logical locations. Never follow a link, open a special file, or
// accept an instruction path from the contents of another file.
function readCandidate(path: string): string | null {
  const absolute = resolve(path);
  let parent = parse(absolute).root;
  try {
    for (const part of absolute.slice(parent.length).split(sep).slice(0, -1)) {
      parent = join(parent, part);
      if (!lstatSync(parent).isDirectory()) throw new Error();
    }
    const file = lstatSync(absolute);
    if (!file.isFile() || file.size > 4 * 1024 * 1024) throw new Error();
    const fd = openSync(absolute, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const opened = fstatSync(fd);
      if (opened.dev !== file.dev || opened.ino !== file.ino || !opened.isFile()) throw new Error();
      const data = Buffer.alloc(file.size + 1);
      let length = 0;
      while (length < data.length) {
        const count = readSync(fd, data, length, data.length - length, null);
        if (!count) break;
        length += count;
      }
      if (length !== file.size) throw new Error();
      return new TextDecoder('utf8', { fatal: true, ignoreBOM: true }).decode(data.subarray(0, length));
    } finally { closeSync(fd); }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

// Hide literal marker examples without moving offsets into the original file.
function boundaryText(text: string): string {
  if (!text.includes('```') && !text.includes('~~~')) return text;
  let state = INITIAL_MARKDOWN_VISIBILITY_STATE;
  return text.replace(/[^\r\n]+/g, (line, offset: number) => {
    const inspection = inspectMarkdownLine(state, offset === 0 ? line.replace(/^\uFEFF/, '') : line);
    state = inspection.nextState;
    return inspection.scanState === 'fenced' ? ' '.repeat(line.length) : line;
  });
}

// Diagnostic only: no recovery of damaged regions or inference from similar prose.
function regions(text: string, start: string, end: string): string[] | 'start' | 'end' {
  const parts = text.split(start);
  if (parts[0].includes(end)) return 'end';
  const blocks: string[] = [];
  for (const part of parts.slice(1)) {
    const at = part.indexOf(end);
    if (at < 0) return 'start';
    if (at !== part.lastIndexOf(end)) return 'end';
    blocks.push(start + part.slice(0, at + end.length));
  }
  return blocks;
}

function containsManagedBoundary(block: string): boolean {
  return block.includes(OMX_MANAGED_AGENTS_START_MARKER) || block.includes(OMX_MANAGED_AGENTS_END_MARKER);
}

interface Finding { code: string; severity: string; sourceIds: string[]; nextStep: string }
interface Source {
  id: string; scope: string; channel: string; decision: string; reasonCode: string;
  inputBytes: number | null; contributedBytes: number | null; managedCopies: number | null;
}

function inspect({ profile, scope, session, team, worker }: ReturnType<typeof selectors>) {
  const cwd = process.cwd();
  const sources: Source[] = [];
  const findings: Finding[] = [];
  function note(id: string, code: string, nextStep: string, severity = 'warning') {
    findings.push({ code, severity, sourceIds: [id], nextStep });
  }
  let preferences;
  try {
    const raw = readCandidate(getSetupScopeFilePath(cwd));
    if (raw !== null) preferences = parsePersistedSetupPreferences(raw);
  } catch {
    note('setup', 'unreadable', 'Check setup preferences and permissions.', 'error');
  }
  const setup = { scope: preferences?.scope ?? 'unknown', installMode: preferences?.installMode ?? 'unknown', teamMode: preferences?.teamMode ?? 'unknown' };
  let repeatedComponentBytes: number | null = null;
  function observe(id: string, origin: string, channel: string, path: string) {
    const source: Source = { id, scope: origin, channel, decision: 'missing', reasonCode: 'absent', inputBytes: null, contributedBytes: null, managedCopies: null };
    sources.push(source);
    let text;
    try { text = readCandidate(path); } catch {
      source.decision = 'unknown';
      source.reasonCode = 'unreadable';
      note(id, 'unreadable', 'Check permissions, links, file type, size and UTF-8 encoding.', 'error');
      return source;
    }
    if (text === null) return source;
    source.inputBytes = Buffer.byteLength(text);
    source.decision = 'observed';
    source.reasonCode = text.trim() ? 'opaque' : 'empty';
    const boundaries = boundaryText(text);
    const check = (code: string, label: string, start: string, end: string) => {
      const result = regions(boundaries, start, end);
      if (Array.isArray(result)) return result;
      note(id, code, `Review the unmatched ${label} ${result} delimiter before refreshing.`);
      return null;
    };
    const managed = check('ambiguous-agents', 'OMX:AGENTS', OMX_MANAGED_AGENTS_START_MARKER, OMX_MANAGED_AGENTS_END_MARKER);
    const models = check('ambiguous-models', 'OMX:MODELS', OMX_MODELS_START_MARKER, OMX_MODELS_END_MARKER);
    const policy = check('ambiguous-policy', 'USER:OMX:POLICY', OMX_USER_POLICY_START_MARKER, OMX_USER_POLICY_END_MARKER);
    // Individually paired markers can still straddle managed regions.
    // Generated model tables and user-owned policy must not overlap.
    const overlap = models?.some(block =>
      block.includes(OMX_USER_POLICY_START_MARKER) || block.includes(OMX_USER_POLICY_END_MARKER)) ||
      policy?.some(block => block.includes(OMX_MODELS_START_MARKER) || block.includes(OMX_MODELS_END_MARKER));
    // Worker files can legitimately contain one model table per managed region.
    const multipleModels = channel !== 'worker-file' && models !== null && models.length > 1;
    const ambiguousModels = !models || overlap || multipleModels || models.some(containsManagedBoundary);
    const ambiguousPolicy = !policy || overlap || policy.some(containsManagedBoundary);
    if (models && ambiguousModels) note(id, 'ambiguous-models', multipleModels
      ? 'Check for multiple model tables before refreshing.'
      : 'Review OMX:MODELS boundaries before refreshing.');
    if (policy && ambiguousPolicy) note(id, 'ambiguous-policy', 'Review USER:OMX:POLICY boundaries before refreshing.');
    // An orphan does not erase evidence of other policy blocks. Keep ownership ambiguous.
    if (policy?.length ?? extractUserOmxPolicyBlocks(boundaries).length) {
      note(id, 'policy-present', 'Preserve personal policy separately.', 'info');
    }
    if (managed && channel !== 'worker-file' && managed.length > 1) {
      note(id, 'ambiguous-agents', 'Check for multiple managed regions before refreshing.');
    }
    if (!managed || ambiguousPolicy || ambiguousModels) return source;
    source.managedCopies = managed.length;
    if (managed.length) source.reasonCode = 'managed-regions';
    if (channel === 'worker-file') {
      const seen = new Set<string>();
      repeatedComponentBytes = 0;
      let cursor = 0;
      for (const region of managed) {
        const start = boundaries.indexOf(OMX_MANAGED_AGENTS_START_MARKER, cursor);
        cursor = start + region.length;
        if (region.includes(OMX_USER_POLICY_START_MARKER) || region.includes(OMX_USER_POLICY_END_MARKER)) continue;
        const block = text.slice(start, cursor);
        if (seen.has(block)) repeatedComponentBytes += Buffer.byteLength(block);
        seen.add(block);
      }
      if (repeatedComponentBytes) note(id, 'duplicate-managed', 'Compare user and project boundaries; precedence is unresolved.');
      if (seen.size > 1) note(id, 'distinct-managed', 'Compare model tables and scope-specific rules; keep distinct copies.');
    }
    return source;
  }
  for (const origin of ['user', 'project']) {
    if (scope && origin !== scope) continue;
    const root = origin === 'user' ? codexHome() : cwd;
    if (team) {
      observe(origin, origin, 'worker-input', join(root, 'AGENTS.md'));
    } else {
      const override = observe(`${origin}-override`, origin, 'native-discovery', join(root, 'AGENTS.override.md'));
      const base = observe(origin, origin, 'native-discovery', join(root, 'AGENTS.md'));
      if (override.decision === 'observed' && override.reasonCode !== 'empty' && base.decision === 'observed') {
        base.decision = 'shadowed';
        base.reasonCode = 'override-first';
      }
    }
  }
  let generated: Source | undefined;
  // Inspect only the explicitly addressed local artifact, never session pointers.
  if (team) {
    const root = join(resolveCanonicalTeamStateRoot(cwd), 'team', team);
    if (worker) generated = observe('worktree', 'team', 'worker-file', join(root, 'workers', worker, 'AGENTS.md'));
    if (!generated || generated.decision === 'missing') generated = observe('shared', 'team', 'worker-file', join(root, 'worker-agents.md'));
  } else if (session) {
    let sessionDir: string | undefined;
    try {
      sessionDir = getStateDir(cwd, session);
    } catch {
      sources.push({ id: 'session', scope: 'session', channel: 'session-overlay', decision: 'unknown', reasonCode: 'unreadable', inputBytes: null, contributedBytes: null, managedCopies: null });
      note('session', 'unreadable', 'Check state root selection and permissions.', 'error');
    }
    if (sessionDir) generated = observe('session', 'session', 'session-overlay', join(sessionDir, 'AGENTS.md'));
  }
  if (generated?.decision === 'missing') note(generated.id, 'artifact-absent', 'Check the selector and whether cleanup already ran.');
  if (process.env.OMX_MODEL_INSTRUCTIONS_FILE) note('environment', 'instruction-override', 'Check the explicit instruction override locally; its target was not inspected.');
  return {
    schemaVersion: 1, profile, mode: 'observed-files', setup, sources,
    totals: { includedComponentBytes: null, repeatedComponentBytes, generatedFileBytes: generated?.inputBytes ?? null,
      overlayBytes: session ? generated?.inputBytes ?? null : null, assemblySeparatorBytes: null, nativeDiscoveryBytes: null, observedInputTokens: null },
    cliSelection: 'unknown', modelConsumption: 'unknown', findings,
  };
}

function render(report: ReturnType<typeof inspect>) {
  const { profile, setup, sources, findings, totals } = report;
  return [
    `${profile} (observed-files) | setup: ${setup.scope}, ${setup.installMode}, team ${setup.teamMode}`,
    'Source\tChannel\tBytes\tManaged copies\tDecision\tReason',
    ...sources.map(s => [s.id, s.channel, s.inputBytes ?? 'unknown', s.managedCopies ?? 'unknown', s.decision, s.reasonCode].join('\t')),
    `Generated file bytes: ${totals.generatedFileBytes ?? 'unknown'}`,
    `Repeated component bytes: ${totals.repeatedComponentBytes ?? 'unknown'}`,
    `Included component bytes: ${totals.includedComponentBytes ?? 'unknown'}`,
    `Assembly separator bytes: ${totals.assemblySeparatorBytes ?? 'unknown'}`,
    `Native discovery bytes: ${totals.nativeDiscoveryBytes ?? 'unknown'}`,
    `Overlay bytes: ${totals.overlayBytes ?? 'unknown'}`,
    `Observed input tokens: ${totals.observedInputTokens ?? 'unknown'}`,
    'CLI selection: unknown | Model consumption: unknown',
    ...findings.map(f => `${f.severity}: ${f.code} (${f.sourceIds.join(', ')}) ${f.nextStep}`),
  ].join('\n');
}

export function guidanceCommand(args: string[]) {
  if (args.includes('--help') || args.includes('-h')) return console.log(usage);
  try {
    const options = selectors(args);
    const report = inspect(options);
    console.log(options.json ? JSON.stringify(report, null, 2) : render(report));
    if (report.findings.some(f => f.severity === 'error')) process.exitCode = 1;
  } catch {
    console.error(`Cannot inspect guidance. Usage: ${usage}`);
    process.exitCode = 1;
  }
}
