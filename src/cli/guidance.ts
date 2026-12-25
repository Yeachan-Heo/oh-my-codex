import { constants, closeSync, fstatSync, lstatSync, openSync, readSync } from 'node:fs';
import { join, parse, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { codexHome } from '../utils/paths.js';
import { getStateDir, SESSION_ID_PATTERN } from '../mcp/state-paths.js';
import { sessionLaunchContextPath } from '../hooks/session-context.js';
import { TEAM_NAME_SAFE_PATTERN, WORKER_NAME_SAFE_PATTERN } from '../team/contracts.js';
import { getPackageRoot } from '../utils/package.js';
import { matchesKnownPristineLegacyAgentsGuidance } from './setup.js';
import { resolveCanonicalTeamStateRoot } from '../team/state-root.js';
import {
  agentsGuidanceRecordPath,
  agentsUserPolicySourcePath,
  classifyAgentsFile,
  externalPolicyProjectionMatchesSource,
  guidanceSectionsMatch,
  OMX_USER_POLICY_START_MARKER, OMX_USER_POLICY_END_MARKER,
  parseAgentsGuidanceRecord,
} from '../utils/agents-md.js';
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

interface Finding { code: string; severity: string; sourceIds: string[]; nextStep: string }
interface Source {
  id: string; scope: string; channel: string; decision: string; reasonCode: string;
  inputBytes: number | null; contributedBytes: number | null; managedCopies: number | null;
  ownership: string | null; ownershipRecord: string | null;
}

function inspectOwnershipRecord(
  path: string,
  classification: ReturnType<typeof classifyAgentsFile>,
  scope: 'user' | 'project',
): string {
  let raw: string | null;
  try { raw = readCandidate(agentsGuidanceRecordPath(path)); } catch { return 'unreadable'; }
  if (raw === null) return 'missing';
  const record = parseAgentsGuidanceRecord(raw, scope);
  if (record === 'invalid') return 'invalid';
  if (record.scope !== scope) return 'scope-mismatch';
  return guidanceSectionsMatch(classification, record) ? 'valid' : 'mismatch';
}

function externalPolicyProjectionVerified(content: string, origin: string): boolean {
  if (origin !== 'user') return false;
  let source: string | null;
  try {
    source = readCandidate(agentsUserPolicySourcePath(codexHome()));
  } catch {
    return false;
  }
  return externalPolicyProjectionMatchesSource(content, source ?? undefined);
}

async function inspect({ profile, scope, session, team, worker }: ReturnType<typeof selectors>) {
  const cwd = process.cwd();
  const sources: Source[] = [];
  const findings: Finding[] = [];
  function note(id: string, code: string, nextStep: string, severity = 'warning') {
    findings.push({ code, severity, sourceIds: [id], nextStep });
  }
  let preferences: ReturnType<typeof parsePersistedSetupPreferences>;
  let setupRaw: string | null = null;
  try {
    setupRaw = readCandidate(getSetupScopeFilePath(cwd));
  } catch {
    note('setup', 'unreadable', 'Check setup preferences and permissions.', 'error');
  }
  if (setupRaw !== null) {
    try {
      preferences = parsePersistedSetupPreferences(setupRaw);
    } catch {
      note('setup', 'setup-invalid', 'Review or remove .omx/setup-scope.json; setup preferences could not be parsed.');
    }
  }
  const setup = { scope: preferences?.scope ?? 'unknown', installMode: preferences?.installMode ?? 'unknown', teamMode: preferences?.teamMode ?? 'unknown' };
  let repeatedComponentBytes: number | null = null;
  async function observe(id: string, origin: string, channel: string, path: string) {
    const source: Source = { id, scope: origin, channel, decision: 'missing', reasonCode: 'absent', inputBytes: null, contributedBytes: null, managedCopies: null, ownership: null, ownershipRecord: null };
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
    const classification = classifyAgentsFile(text, {
      allowMultipleManagedRegions: channel === 'worker-file',
      allowMultipleModelTables: channel === 'worker-file',
    });
    source.ownership = classification.ownership;
    if ((channel === 'native-discovery' || channel === 'worker-input') && id === origin) {
      source.ownershipRecord = inspectOwnershipRecord(
        path,
        classification,
        origin as 'user' | 'project',
      );
      if (source.ownershipRecord === 'unreadable') {
        note(id, 'ownership-record-unreadable', 'Check ownership record permissions, links, file type, size and UTF-8 encoding.', 'error');
      } else if (source.ownershipRecord === 'invalid') {
        note(id, 'ownership-record-invalid', 'Review or remove the AGENTS.md ownership record before refreshing.');
      } else if (source.ownershipRecord === 'scope-mismatch') {
        note(id, 'ownership-record-scope-mismatch', 'The recorded AGENTS.md ownership baseline belongs to a different scope. Replace or remove the mismatched ownership record before refreshing or uninstalling.');
      } else if (source.ownershipRecord === 'mismatch') {
        note(id, 'ownership-record-mismatch', 'Back up local edits and reconcile AGENTS.md with its recorded ownership baseline.');
      }
      const projectionUnverified =
        source.ownershipRecord === 'missing' &&
        classification.externalPolicyRegions.length > 0 &&
        !externalPolicyProjectionVerified(text, origin);
      if (projectionUnverified) {
        note(
          id,
          'policy-projection-unverified',
          'External user policy projection has no recorded ownership baseline and does not match its current source. Back up local edits, reconcile the projected copy, or restore the ownership baseline before refreshing.',
        );
      }
      if (
        source.ownershipRecord === 'missing' &&
        (classification.ownership === 'omx-generated' ||
          classification.ownership === 'omx-managed-block') &&
        classification.sections.length > 0 &&
        (classification.hasGeneratedMarker ||
          classification.managedRegions.length > 0 ||
          classification.modelRegions.length > 0) &&
        !projectionUnverified &&
        !(await matchesKnownPristineLegacyAgentsGuidance(
          text,
          origin as 'user' | 'project',
          getPackageRoot(),
          { codexHomeDir: origin === 'user' ? codexHome() : join(cwd, '.codex') },
        ))
      ) {
        note(
          id,
          'legacy-guidance-unverified',
          'Local edits detected inside an OMX-managed AGENTS.md file that has no ownership baseline. Back up local edits and reconcile the managed content or restore the ownership baseline before refreshing.',
        );
      }
    }
    for (const issue of classification.issues) {
      note(id, issue.code, issue.nextStep);
    }
    if (classification.policyBlocks.length) {
      note(id, 'policy-present', 'Preserve personal policy separately.', 'info');
    }
    if (classification.externalPolicyRegions.length) {
      note(
        id,
        'policy-projection',
        'Edit the external user policy source and refresh instead of editing its projected copy.',
        'info',
      );
    }
    if (
      classification.managedRegionCount === null ||
      classification.policyAmbiguous ||
      classification.modelsAmbiguous ||
      classification.projectionAmbiguous
    ) return source;
    source.managedCopies = classification.managedRegionCount;
    if (classification.managedRegionCount) source.reasonCode = 'managed-regions';
    if (channel === 'worker-file') {
      const seen = new Set<string>();
      repeatedComponentBytes = 0;
      for (const region of classification.managedRegions) {
        if (region.maskedBlock.includes(OMX_USER_POLICY_START_MARKER) || region.maskedBlock.includes(OMX_USER_POLICY_END_MARKER)) continue;
        const block = text.slice(region.start, region.end);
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
      await observe(origin, origin, 'worker-input', join(root, 'AGENTS.md'));
    } else {
      const override = await observe(`${origin}-override`, origin, 'native-discovery', join(root, 'AGENTS.override.md'));
      const base = await observe(origin, origin, 'native-discovery', join(root, 'AGENTS.md'));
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
    if (worker) generated = await observe('worktree', 'team', 'worker-file', join(root, 'workers', worker, 'AGENTS.md'));
    if (!generated || generated.decision === 'missing') generated = await observe('shared', 'team', 'worker-file', join(root, 'worker-agents.md'));
  } else if (session) {
    let sessionDir: string | undefined;
    try {
      sessionDir = getStateDir(cwd, session);
    } catch {
      sources.push({ id: 'session', scope: 'session', channel: 'session-hook-context', decision: 'unknown', reasonCode: 'unreadable', inputBytes: null, contributedBytes: null, managedCopies: null, ownership: null, ownershipRecord: null });
      note('session', 'unreadable', 'Check state root selection and permissions.', 'error');
    }
    if (sessionDir) generated = await observe('session', 'session', 'session-hook-context', sessionLaunchContextPath(cwd, session));
  }
  if (generated?.decision === 'missing') note(generated.id, 'artifact-absent', 'Check the selector and whether cleanup already ran.');
  if (
    profile === 'worker' &&
    process.env.OMX_MODEL_INSTRUCTIONS_FILE &&
    process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT !== '0'
  ) {
    note('environment', 'instruction-override', 'Check the explicit instruction override locally; its target was not inspected.');
  }
  return {
    schemaVersion: 1, profile, mode: 'observed-files', setup, sources,
    totals: { includedComponentBytes: null, repeatedComponentBytes, generatedFileBytes: generated?.inputBytes ?? null,
      overlayBytes: session ? generated?.inputBytes ?? null : null, assemblySeparatorBytes: null, nativeDiscoveryBytes: null, observedInputTokens: null },
    cliSelection: 'unknown', modelConsumption: 'unknown', findings,
  };
}

function render(report: Awaited<ReturnType<typeof inspect>>) {
  const { profile, setup, sources, findings, totals } = report;
  return [
    `${profile} (observed-files) | setup: ${setup.scope}, ${setup.installMode}, team ${setup.teamMode}`,
    'Source\tScope\tChannel\tBytes\tManaged copies\tOwnership\tRecord\tDecision\tReason',
    ...sources.map(s => [s.id, s.scope, s.channel, s.inputBytes ?? 'unknown', s.managedCopies ?? 'unknown', s.ownership ?? 'unknown', s.ownershipRecord ?? 'unknown', s.decision, s.reasonCode].join('\t')),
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

export async function guidanceCommand(args: string[]) {
  if (args.includes('--help') || args.includes('-h')) return console.log(usage);
  try {
    const options = selectors(args);
    const report = await inspect(options);
    console.log(options.json ? JSON.stringify(report, null, 2) : render(report));
    if (report.findings.some(f => f.severity === 'error')) process.exitCode = 1;
  } catch {
    console.error(`Cannot inspect guidance. Usage: ${usage}`);
    process.exitCode = 1;
  }
}
