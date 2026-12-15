import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { readTeamModeConfig } from '../config/team-mode.js';
import { SESSION_ID_PATTERN, getBaseStateDir, getStateDirFromBase } from '../mcp/state-paths.js';
import { TEAM_NAME_SAFE_PATTERN, WORKER_NAME_SAFE_PATTERN } from '../team/contracts.js';
import { analyzeWorkerGuidance, generateWorkerOverlay } from '../team/worker-bootstrap.js';
import { parse as parseToml } from '@iarna/toml';
import { extractUserOmxPolicyBlocks } from '../utils/agents-md.js';
import { planGuidanceChange } from '../utils/guidance-ownership.js';
import { resolveGuidanceModules } from '../utils/guidance-renderer.js';
import { codexHome, omxStateDir, projectSkillsDir } from '../utils/paths.js';
import { getSetupScopeFilePath, isSetupScope, readPersistedSetupPreferencesSync } from './setup-preferences.js';
import { resolveCodexConfigPathForLaunch } from './codex-home.js';

const HELP = `Usage: omx guidance inspect --plan [--scope user|project] [--profile main|native-child|worker]
       [--team NAME [--worker NAME] | --session ID] [--explain MODULE] [--json]

Inspect local guidance without launching a session. Team selectors require the worker profile.
See docs/guidance-inspect.md for byte accounting and sharing guidance.`;

function selectors(args: string[]) {
  if (args[0] !== 'inspect') throw new Error();
  const { values, tokens } = parseArgs({ args: args.slice(1), tokens: true, options: {
    plan: { type: 'boolean' }, scope: { type: 'string' }, profile: { type: 'string' }, team: { type: 'string' },
    worker: { type: 'string' }, session: { type: 'string' }, explain: { type: 'string' }, json: { type: 'boolean' },
  } });
  const { scope, profile = 'main', session, team, worker, explain } = values;
  if (tokens.length !== Object.keys(values).length || (scope !== undefined && !isSetupScope(scope))
    || !['main', 'native-child', 'worker'].includes(profile)
    || (session !== undefined && (!SESSION_ID_PATTERN.test(session) || profile === 'worker'))
    || (team !== undefined && (profile !== 'worker' || !TEAM_NAME_SAFE_PATTERN.test(team)))
    || (worker !== undefined && (!team || !WORKER_NAME_SAFE_PATTERN.test(worker)))
    || (explain !== undefined && !/^[a-z-]+$/.test(explain))) throw new Error();
  return { scope, profile, session, team, worker, explain };
}

// Check every ancestor before looking below it, including selector directories.
function exists(path: string, directory = false): boolean {
  const parent = dirname(path);
  if (parent === path) return true;
  if (!exists(parent, true)) return false;
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return false;
  if (directory ? !stat.isDirectory() : !stat.isFile()) throw new Error();
  return true;
}

// Keep a leading BOM in byte totals and reject invalid sequences before counting.
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
function read(path: string) {
  return exists(path) ? utf8.decode(readFileSync(path)) : undefined;
}

type Source = {
  id: string; scope: string; channel: string; decision: string; reasonCode: string;
  inputBytes: number | null; contributedBytes: number | null; userPolicyPresent?: boolean;
};
type Finding = { code: string; severity: string; sourceIds: string[]; nextStep: string };

function inspect({ scope, profile, session, team, worker, explain }: ReturnType<typeof selectors>) {
  const cwd = process.cwd();
  const home = resolve(codexHome());
  const sources: Source[] = [];
  const findings: Finding[] = [];
  function warn(code: string, sourceIds: string[], nextStep: string) {
    findings.push({ code, severity: 'warning', sourceIds, nextStep });
  }
  const configured = exists(getSetupScopeFilePath(cwd));
  const preferences = configured ? readPersistedSetupPreferencesSync(cwd) : undefined;
  if (configured && !preferences?.scope && !scope) warn('ambiguous-scope', [], 'Select --scope user or --scope project.');
  exists(join(home, '.omx-config.json'));
  const teamMode = readTeamModeConfig(cwd);
  const installMode = preferences?.installMode ?? 'legacy';
  const teamEnabled = teamMode.enabled;
  const selectedScope = scope ?? preferences?.scope;
  const modules = resolveGuidanceModules({ scope: selectedScope ?? 'user', installMode, teamEnabled });
  const explanation = explain === undefined ? undefined : { module: [...new Set([
    ...resolveGuidanceModules({ scope: 'user', installMode: 'plugin', teamEnabled: true }),
    ...resolveGuidanceModules({ scope: 'project', installMode: 'legacy', teamEnabled: false }),
  ])].find(id => id === explain), decision: modules.some(id => id === explain) ? 'planned' : 'deferred' };
  if (explanation && !explanation.module) throw new Error();

  const isWorker = profile === 'worker';
  const userPath = join(home, 'AGENTS.md');
  const projectPath = join(cwd, 'AGENTS.md');
  const userPlan = scope !== 'project' && exists(userPath) ? planGuidanceChange(userPath, 'user', 'inspect') : undefined;
  const projectPlan = scope !== 'user' && (!userPlan || userPath !== projectPath) && exists(projectPath)
    ? planGuidanceChange(projectPath, 'project', 'inspect') : undefined;
  const user = userPlan?.existing;
  const project = projectPlan?.existing;
  if (user && project && !configured && !scope && !isWorker)
    warn('ambiguous-scope', ['user-agents', 'project-agents'], 'Select --scope user or --scope project to isolate a source.');
  const shadowed = new Set<string>();
  const skills = projectSkillsDir(cwd);
  if (isWorker && exists(skills, true)) {
    for (const entry of readdirSync(skills, { withFileTypes: true })) {
      if (entry.isDirectory() && exists(join(skills, entry.name, 'SKILL.md'))) shadowed.add(entry.name);
    }
  }
  const overlay = team ? generateWorkerOverlay(team) : '';
  const analysis = analyzeWorkerGuidance(user ?? '', project ?? '', overlay, shadowed);
  const ids = ['user-agents', 'project-agents'];
  for (const [origin, text, bytes] of [['user', user, analysis.userBytes], ['project', project, analysis.projectBytes]] as const) {
    if (scope && scope !== origin) continue;
    const id = `${origin}-agents`;
    const plan = origin === 'user' ? userPlan : projectPlan;
    const kind = plan?.owner.kind ?? 'missing';
    if (plan?.problem && kind !== 'ambiguous' && kind !== 'malformed')
      warn('unverified-managed-region', [id], 'Compare the managed region with the setup backup before refreshing.');
    sources.push({ id, scope: origin, channel: isWorker ? 'worker-file' : 'native-discovery',
      decision: text === undefined ? 'absent' : isWorker ? 'included' : 'unknown', reasonCode: kind,
      inputBytes: text === undefined ? null : Buffer.byteLength(text), contributedBytes: isWorker ? bytes : null,
      userPolicyPresent: text !== undefined && extractUserOmxPolicyBlocks(text).length > 0 });
    if (kind === 'ambiguous' || kind === 'malformed') warn(kind + '-ownership', [id],
      'Review generated, managed and policy boundaries before refresh or uninstall. See docs/prompt-guidance-contract.md.');
    if (text && /\{\{(?:skillPaths|[A-Z_]+)\}\}|<!-- OMX:MODULE:/.test(text))
      warn('unresolved-anchor', [id], 'Review template markers before refreshing managed guidance.');
  }
  if (analysis.repeatedComponentBytes) warn('duplicate-managed', ids, 'Compare both managed regions and preserve local policies.');
  if (analysis.conflict) warn('managed-conflict', ids, 'Review differences including model tables before updating either file.');
  if (shadowed.size && user && analyzeWorkerGuidance(user, '', '').userBytes !== analysis.userBytes)
    warn('shadowed-skill', ['user-agents'], 'Review project skill precedence before changing user references.');

  // Launch walks up to the first setup marker. Check those paths before it reads them.
  if (!scope && !process.env.CODEX_HOME?.trim() && !configured) {
    for (let dir = dirname(cwd); ; dir = dirname(dir)) {
      if (exists(getSetupScopeFilePath(dir)) || dir === dirname(dir)) break;
    }
  }
  const configPath = scope
    ? join(scope === 'project' ? join(cwd, '.codex') : home, 'config.toml')
    : resolve(resolveCodexConfigPathForLaunch(cwd));
  const config = parseToml(read(configPath) ?? '');
  const override = Boolean(process.env.OMX_MODEL_INSTRUCTIONS_FILE || config.model_instructions_file);
  if (override) warn('instruction-override', [], 'Check the explicit instructions selection locally.');
  const features = config.features as { hooks?: boolean; codex_hooks?: boolean } | undefined;
  if ((features?.hooks ?? features?.codex_hooks) === false) warn('hooks-disabled', [], 'Review the hooks feature in Codex config.');
  const budget = typeof config.project_doc_max_bytes === 'number' ? config.project_doc_max_bytes : null;
  if (project && budget !== null && Buffer.byteLength(project) > budget)
    warn('project-budget-exceeded', ['project-agents'], 'Review the project document limit in Codex config.');
  let artifact: string | undefined;
  let role: string | undefined;
  if (team) {
    const dir = join(cwd, '.omx', 'state', 'team', team);
    artifact = read(join(dir, 'worker-agents.md'));
    if (worker) role = read(join(dir, 'workers', worker, 'AGENTS.md'));
    if (!scope && artifact !== undefined && artifact !== analysis.content)
      warn('worker-file-differs', ['worker-file'], 'Compare the existing worker file with current sources and overlay.');
  } else if (!isWorker) {
    // Check paths before authority discovery can canonicalize a symlink or read a pointer.
    if (process.env.OMX_TEAM_STATE_ROOT?.trim() || process.env.OMX_ROOT?.trim() || process.env.OMX_STATE_ROOT?.trim()) {
      exists(resolve(process.env.OMX_TEAM_STATE_ROOT?.trim() || omxStateDir(cwd)), true);
    } else if (process.env.OMX_SESSION_ID) {
      for (let dir = cwd; ; dir = dirname(dir)) {
        exists(join(dir, '.omx', 'state', 'session.json'));
        if (dir === dirname(dir)) break;
      }
    }
    const base = getBaseStateDir(cwd);
    const sessions = join(base, 'sessions');
    if (session) {
      artifact = read(join(getStateDirFromBase(base, session), 'AGENTS.md'));
    } else if (exists(sessions, true) && readdirSync(sessions, { withFileTypes: true })
      .filter(entry => entry.isDirectory() && SESSION_ID_PATTERN.test(entry.name)).length > 1) {
      warn('ambiguous-session', [], 'Use --session with the exact ID to inspect one overlay.');
    }
  }
  if (isWorker) {
    if (!teamEnabled) warn('team-disabled', [], 'Check Team mode before planning a worker launch.');
    sources.push({ id: 'worker-protocol', scope: 'team', channel: 'worker-file', decision: team ? 'included' : 'deferred',
      reasonCode: team ? 'team-selected' : 'select-team', inputBytes: team ? analysis.overlayBytes : null,
      contributedBytes: team ? analysis.overlayBytes : null });
    if (![join(home, 'skills'), skills, join(cwd, 'skills')].some(root => exists(join(root, 'worker', 'SKILL.md'))))
      warn('worker-skill-unavailable', ['worker-protocol'], 'Check the worker skill paths for this installation.');
  }
  if (team || session) {
    const id = team ? 'worker-file' : 'session-overlay';
    sources.push({ id, scope: team ? 'team' : 'session', channel: 'model-instructions-file',
      decision: artifact === undefined ? 'absent' : 'observed', reasonCode: artifact === undefined ? 'missing' : 'on-disk',
      inputBytes: artifact === undefined ? null : Buffer.byteLength(artifact), contributedBytes: null });
    if (artifact === undefined) warn('missing-artifact', [id], 'Check the exact selector and whether cleanup already ran.');
  }
  if (isWorker || profile === 'native-child') sources.push({ id: 'role', scope: 'role', channel: isWorker ? 'worker-file' : 'native-discovery',
    decision: role === undefined ? 'deferred' : 'observed', reasonCode: role === undefined ? 'role-unknown' : 'on-disk',
    inputBytes: role === undefined ? null : Buffer.byteLength(role), contributedBytes: null });

  const included = team ? analysis.userBytes + analysis.projectBytes + analysis.overlayBytes : null;
  const planned = team ? Buffer.byteLength(analysis.content) : null;
  return { schemaVersion: 1, profile, mode: team || session ? 'observed-files' : 'planned',
    scope: selectedScope ?? 'unknown', installMode, teamEnabled, explanation, sources, projectDocMaxBytes: budget,
    totals: { includedComponentBytes: included, repeatedComponentBytes: isWorker ? analysis.repeatedComponentBytes : null,
      assemblySeparatorBytes: planned !== null && included !== null ? planned - included : null,
      plannedFileBytes: planned, generatedFileBytes: artifact === undefined ? null : Buffer.byteLength(artifact),
      overlayBytes: team ? analysis.overlayBytes : artifact === undefined ? null : Buffer.byteLength(artifact),
      nativeDiscoveryBytes: null, observedInputTokens: null },
    cliArgumentSelection: 'unknown', modelConsumption: 'unknown', findings };
}

function format(report: ReturnType<typeof inspect>) {
  return [
    `${report.profile} (${report.mode}) scope=${report.scope} install=${report.installMode} team=${report.teamEnabled ? 'enabled' : 'disabled'}`,
    ...(report.explanation ? [`${report.explanation.module} ${report.explanation.decision}`] : []),
    'Source Scope Channel InputBytes ContributedBytes Decision Reason',
    ...report.sources.map(s => `${s.id} ${s.scope} ${s.channel} ${s.inputBytes ?? 'unknown'} ${s.contributedBytes ?? 'unknown'} ${s.decision} ${s.reasonCode}${s.userPolicyPresent ? ' user-policy-present' : ''}`),
    `projectDocMaxBytes ${report.projectDocMaxBytes ?? 'unknown'}`,
    ...Object.entries(report.totals).map(([key, value]) => `${key} ${value ?? 'unknown'}`),
    `CLI argument selection ${report.cliArgumentSelection}`, `Model consumption ${report.modelConsumption}`,
    ...report.findings.map(f => `${f.severity} ${f.code} ${f.sourceIds.join(', ')} ${f.nextStep}`),
  ].join('\n');
}

export function guidancePlanCommand(args: string[]) {
  if (args.includes('--help') || args.includes('-h')) {
    console.log(HELP);
    return;
  }
  const json = args.includes('--json');
  let code = 'invalid-selector';
  try {
    const options = selectors(args);
    code = 'inspection-incomplete';
    const report = inspect(options);
    console.log(json ? JSON.stringify(report, null, 2) : format(report));
  } catch {
    process.exitCode = 1;
    const nextStep = code === 'invalid-selector' ? 'Run omx guidance inspect --help.' : 'Check the selected files for invalid UTF-8, permission errors or symlinks.';
    if (json) console.log(JSON.stringify({ schemaVersion: 1, findings: [{ code, severity: 'error', sourceIds: [], nextStep }] }));
    else console.error(`${code}. ${nextStep}`);
  }
}
