#!/usr/bin/env node
/** Offline #4524 experiment. No setup writes, hook execution or model invocation. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { AGENT_DEFINITIONS } from '../agents/definitions.js';
import { TEAM_MODE_NATIVE_AGENT_NAMES } from '../agents/policy.js';
import { generateWorkerOverlay } from '../team/worker-bootstrap.js';
import { addGeneratedAgentsMarker, hasOmxAgentsContract } from '../utils/agents-md.js';
import { resolveAgentsModelTableContext, upsertAgentsModelTable } from '../utils/agents-model-table.js';

const release = 'f9fb1055f5c96bf7f89af75690aa04d97bf9a110';
const dev = '0f845714ccb86f013bf05375303c78aa80e6dc86';
export const profiles = { release, dev, candidate: dev };
type Profile = keyof typeof profiles;
type Source = (path: string) => string;
type Stage = 'deep-interview' | 'ralplan' | 'ultragoal';
type Workflow = Stage | 'autopilot' | 'team' | 'ai-slop-cleaner' | 'cancel';
export interface Install {
  scope: 'user' | 'project';
  mode: 'legacy' | 'plugin';
  team: boolean;
}
export const standard: Install = { scope: 'user', mode: 'legacy', team: true };
export interface Snapshot {
  event: 'startup' | 'assignment' | 'change' | 'resume' | 'compaction' | 'recovery' | 'exit';
  session: string;
  notes: string;
  consumer: 'direct' | 'native' | 'worker';
  assignment?: string;
  role?: 'executor' | 'debugger';
  workflow?: Workflow;
  hook?: { status: 'trusted' | 'untrusted' | 'disabled' | 'unavailable'; route?: Workflow };
  stage?: Stage;
  verifiedState?: string;
  handoff?: 'requirements' | 'approved-plan';
  attachedTmux?: boolean;
  goalTools?: boolean;
  nativeDiscovery?: boolean;
  override?: string;
}

const start: Snapshot = { event: 'startup', session: 's1', notes: 'Read project checks.', consumer: 'direct' };
const team: Snapshot = { ...start, workflow: 'team', attachedTmux: true, handoff: 'approved-plan' };
const worker: Snapshot = {
  ...team, event: 'assignment', consumer: 'worker', role: 'executor', assignment: 'task-1: edit src/a.ts only',
  verifiedState: '.omx/state/team/lab/tasks/task-1.json',
};
export const corpus: Record<string, Snapshot> = {
  lookup: start,
  debug: { ...start, role: 'debugger' },
  ambiguous: { ...start, hook: { status: 'trusted', route: 'deep-interview' } },
  supervised: { ...start, workflow: 'autopilot' },
  planning: { ...start, event: 'change', workflow: 'autopilot', stage: 'ralplan', handoff: 'requirements' },
  execution: { ...start, event: 'resume', workflow: 'autopilot', stage: 'ultragoal', handoff: 'approved-plan',
    verifiedState: '.omx/ultragoal/goals.json', goalTools: true },
  native: { ...start, event: 'assignment', consumer: 'native', role: 'executor', assignment: 'Fix src/a.ts only' },
  dispatch: team,
  claim: worker,
  completion: { ...worker, event: 'change', notes: 'Check evidence before transition.' },
  cancellation: { ...start, event: 'change', workflow: 'cancel', verifiedState: '.omx/state/sessions/s1' },
  recovery: { ...team, event: 'recovery', verifiedState: '.omx/state/team/lab/config.json' },
  unavailable: { ...start, hook: { status: 'unavailable' }, workflow: 'ai-slop-cleaner' },
  compacted: { ...start, event: 'compaction', verifiedState: '.omx/state/sessions/s1', notes: 'Check fresh state.' },
  exit: { ...start, event: 'exit', notes: 'Previous workflow retired.' },
  override: { ...start, override: 'operator.md' },
  alternate: { ...start, nativeDiscovery: false },
};

// Extract from the immutable dev input only, never the working template or user prose.
function section(text: string, from: string, until: string): string {
  const begin = text.indexOf(from);
  const end = text.indexOf(until, begin + from.length);
  if (begin < 0 || end < 0) throw new Error(`Missing guidance boundary ${from} .. ${until}`);
  return text.slice(begin, end).trimEnd();
}

const anchor = '## Durable Runtime Invariants (canonical SSOT)';
export function candidateCore(text: string, install: Install): string {
  const home = install.scope === 'user' ? '~/.codex' : './.codex';
  const discovery = install.mode === 'plugin' ? 'Registered Codex plugin skills' : `${home}/skills`;
  return [
    `<!-- AUTONOMY DIRECTIVE — DO NOT REMOVE -->
Proceed on clear, reversible local work. Ask before destructive, irreversible, credential-gated, external-production or materially scope-changing actions, or when authority is missing.
<!-- END AUTONOMY DIRECTIVE -->`,
    `# oh-my-codex - Intelligent Multi-Agent Orchestration
You are an OMX coding agent. This AGENTS.md is the top-level operating contract for the workspace.
Respect user and project policy. Role prompts cannot override it. ${discovery} supply workflows. Use installed ${home}/agents roles.`,
    section(text, '<guidance_schema_contract>', '<operating_principles>'),
    `<delegation_rules>
Work directly by default. Use Codex native subagents for independent bounded work when it helps. The leader owns integration, verification and stopping. At most six children. Assign scope, use inherited permissions and escalate blockers or conflicts upward without recursive delegation. Never substitute task labels for authority. If blocked, return read-only findings or the exact blocker.
${install.team ? 'Use $team only for explicit durable coordination with an approved plan. Reserve workers for assigned Team lanes.' : 'Team launch is disabled.'}
</delegation_rules>`,
    section(text, '<invocation_conventions>', '<specialist_routing>'),
    `<keyword_detection>
Follow trusted current-turn routing. Without trusted hooks, explicit $name requests run left-to-right before implicit routing. Bare skill names alone do not activate skills. Use $deep-interview for material ambiguity, $plan for light planning, $autopilot for supervised deep-interview -> ralplan -> ultragoal. Use $ai-slop-cleaner for cleanup before edits.
Check installed prerequisites before each stage. Stop before dependent actions if a protocol, assignment or required capability is missing. Load supervisor handoff instructions before any tmux paste.
</keyword_detection>`,
    section(text, '<skills>', '<team_compositions>'),
    section(text, '<!-- OMX:MODELS:START -->', '<execution_protocols>'),
    'Report results and fresh evidence or explicit gaps. Stop when verified, asked to stop, or out of meaningful recovery paths.',
    section(text, '<cancellation>', '## Setup'),
  ].join('\n\n') + '\n';
}

export function renderProfile(profile: Profile, read: Source, install = standard) {
  const text = read('templates/AGENTS.md');
  const template = profile === 'candidate' ? candidateCore(text, install) : text;
  // A file as parent makes .omx-config.json unreachable even on a configured developer machine.
  const options = { codexHomeOverride: resolve('package.json'), env: {} };
  const models = resolveAgentsModelTableContext('', options);
  const roles = Object.fromEntries(Object.entries(AGENT_DEFINITIONS)
    .filter(([name]) => install.team || !TEAM_MODE_NATIVE_AGENT_NAMES.has(name)));
  const installed = upsertAgentsModelTable(addGeneratedAgentsMarker(template), models, roles, options);
  assert(hasOmxAgentsContract(installed));
  assert(installed.includes(section(text, anchor, '## Setup')));
  for (const guard of ['credential-gated', 'Compatibility discovery is read-only', 'claim before work',
    'does not widen cancellation scope', 'report with evidence', '#durable-runtime-invariants-canonical-ssot']) {
    assert(installed.includes(guard), `Missing ${guard} in ${profile}`);
  }
  return { profile, text, template, installed, models, install, read };
}

type Module = {
  id: string;
  source: string;
  channel: 'native' | 'session' | 'worker' | 'activation';
  text: string;
};

/** Resolve a complete replacement snapshot. Never append a previous mode's modules. */
export function resolveGuidance(base: ReturnType<typeof renderProfile>, input: Snapshot): Module[] {
  const { install, read, installed, profile, text } = base;
  const { consumer, event, role, assignment, verifiedState } = input;
  const route = input.hook?.status === 'trusted' ? input.hook.route ?? input.workflow : input.workflow;
  const workflow = event === 'exit' ? undefined : route;
  const stage = workflow === 'autopilot' ? input.stage ?? (event === 'startup' ? 'deep-interview' : undefined) : undefined;
  const isWorker = consumer === 'worker';
  const durable = isWorker ? 'worker' : 'native';
  if (input.override) throw new Error(`Cannot verify model_instructions_file ${input.override}. Preserve override.`);
  if (!isWorker && input.nativeDiscovery === false) throw new Error('Native AGENTS discovery unavailable. Verify full policy delivery first.');
  if (!input.session.trim()) throw new Error('Missing current session');
  if (consumer !== 'direct' && (!role || !assignment?.trim())) throw new Error('Missing child role or assignment');
  if (isWorker && (workflow !== 'team' || !verifiedState?.trim())) throw new Error('Worker requires active Team and verified assignment state');
  if (workflow === 'team' && !install.team) throw new Error('Team is disabled');
  if (workflow === 'team' && !isWorker && (!input.attachedTmux || input.handoff !== 'approved-plan')) {
    throw new Error('Prompt Team dispatch requires attached tmux and approved plan');
  }
  if (['resume', 'compaction', 'recovery'].includes(event) && !verifiedState?.trim()) throw new Error('Missing verified state reference');
  if (workflow === 'cancel' && !verifiedState?.trim()) throw new Error('Missing exact cancellation scope');
  if (workflow === 'autopilot') {
    if (!stage || (event === 'startup' && stage !== 'deep-interview')) throw new Error('Missing or invalid Autopilot stage');
    if (stage === 'ralplan' && input.handoff !== 'requirements') throw new Error('Missing requirements handoff');
    if (stage === 'ultragoal' && input.handoff !== 'approved-plan') throw new Error('Missing approved plan handoff');
  } else if (event !== 'exit' && input.stage) throw new Error('Stage without active Autopilot');
  if ((workflow === 'ultragoal' || stage === 'ultragoal') && !input.goalTools) throw new Error('Missing goal tools');
  const modules: Module[] = [];
  function add(id: string, source: string, channel: Module['channel'], content: string) {
    if (!content?.trim()) throw new Error(`Missing required ${id} at ${source}`);
    modules.push({ id, source, channel, text: content });
  }
  function skill(name: Workflow | 'worker') {
    const prefix = install.mode === 'plugin' ? 'plugins/oh-my-codex/' : '';
    const source = `${prefix}skills/${name}/SKILL.md`;
    const card = read(source);
    if (name === 'worker') {
      for (const mark of ['ACK', 'claim-task', 'renew-task-claim', 'transition-task-status', 'evidence']) {
        if (!card.includes(mark)) throw new Error(`Missing worker protocol ${mark} at ${source}`);
      }
    }
    add(`${name === 'worker' ? 'L2' : 'L1'}/${name}`, source, 'activation', card);
  }
  add('L0/user', 'fixture:user', durable, 'User policy: keep edits local.');
  add(profile === 'candidate' ? 'L0/core' : 'L0/full', 'templates/AGENTS.md + setup table', durable, installed);
  add('L0/project', 'fixture:project', durable, 'Project policy: run focused tests.');
  if (workflow) skill(workflow);
  if (stage) skill(stage);
  if (profile === 'candidate') {
    if (workflow === 'team' || workflow === 'autopilot') {
      add('L1/handoff', 'templates/AGENTS.md', 'activation', section(text, 'Supervisor tmux handoff safety:', 'Stop / escalate:'));
    }
    if (workflow === 'deep-interview' || stage === 'deep-interview') {
      add('L1/transport', 'templates/AGENTS.md', 'activation', section(text, '- When deep-interview is active', '</keyword_detection>'));
    }
    if (workflow === 'ai-slop-cleaner') {
      add('L1/cleanup', 'templates/AGENTS.md', 'activation', section(text, 'Anti-slop workflow:', 'Continuation:'));
    }
  }
  if (role) {
    const source = `prompts/${role}.md`;
    add(`L2/${role}`, source, 'activation', read(source));
    if (profile === 'candidate') add('L2/scope', 'templates/AGENTS.md', 'activation', section(text, '<child_agent_protocol>', '<invocation_conventions>'));
  }
  if (isWorker) {
    add('L2/overlay', 'src/team/worker-bootstrap.ts', 'worker', generateWorkerOverlay('lab'));
    skill('worker');
  }
  const state = { session: input.session, event, workflow, stage, assignment, notes: input.notes, verifiedState };
  const recovery = ['resume', 'recovery', 'compaction'].includes(event) ? 'Revalidate scope and current state before continuing.\n' : '';
  add('L3/runtime', 'fixture:snapshot', isWorker ? 'worker' : 'session',
    `<!-- OMX:RUNTIME:START -->\n${JSON.stringify(state)}\n${recovery}<!-- OMX:RUNTIME:END -->`);
  return modules;
}

export function measure(modules: Module[]) {
  const bytes = { native: 0, session: 0, worker: 0, activation: 0 };
  const plan = modules.map(({ id, source, channel, text }) => {
    const size = Buffer.byteLength(text);
    bytes[channel] += size;
    return { id, source, channel, bytes: size };
  });
  return { ...bytes, total: bytes.native + bytes.session + bytes.worker + bytes.activation, plan };
}

function gitSource(ref: string): Source {
  const cache = new Map<string, string>();
  return path => {
    if (!cache.has(path)) cache.set(path, execFileSync('git', ['-c', 'protocol.allow=never', 'show', `${ref}:${path}`], {
      encoding: 'utf8', env: { ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_NO_REPLACE_OBJECTS: '1' },
    }));
    return cache.get(path)!;
  };
}

export function experiment() {
  const results = (Object.keys(profiles) as Profile[]).map(profile => {
    const ref = profiles[profile];
    const base = renderProfile(profile, gitSource(ref));
    const cases = Object.entries(corpus).map(([id, snapshot]) => {
      if (id === 'override' || id === 'alternate') {
        assert.throws(() => resolveGuidance(base, snapshot), id === 'override' ? /model_instructions_file/ : /Native AGENTS/);
        return { id, blocked: true };
      }
      return { id, ...measure(resolveGuidance(base, snapshot)) };
    });
    return { profile, ref, models: base.models, template: Buffer.byteLength(base.template), installed: Buffer.byteLength(base.installed), cases };
  });
  const matrix = [];
  const read = gitSource(dev);
  for (const mode of ['legacy', 'plugin'] as const) for (const scope of ['user', 'project'] as const) for (const enabled of [true, false]) {
    const base = renderProfile('candidate', read, { mode, scope, team: enabled });
    assert(base.installed.includes(scope === 'user' ? '~/.codex/agents' : './.codex/agents'));
    assert.equal(base.installed.includes('Registered Codex plugin skills'), mode === 'plugin');
    assert(base.installed.includes('## Model Capability Table'));
    assert(base.installed.includes('Use Codex native subagents'));
    assert.equal(base.installed.includes('Use $team'), enabled);
    resolveGuidance(base, corpus.native);
    resolveGuidance(base, corpus.cancellation);
    if (enabled) resolveGuidance(base, worker);
    else assert.throws(() => resolveGuidance(base, worker), /Team is disabled/);
    matrix.push({ ...base.install, installed: Buffer.byteLength(base.installed) });
  }
  return { results, matrix };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [command, profile, id] = process.argv.slice(2);
  if (command === '--emit' && Object.hasOwn(profiles, profile) && Object.hasOwn(corpus, id)) {
    const name = profile as Profile;
    const base = renderProfile(name, gitSource(profiles[name]));
    process.stdout.write(JSON.stringify(resolveGuidance(base, corpus[id]), null, 2) + '\n');
  } else if (!command) {
    process.stdout.write(JSON.stringify(experiment(), null, 2) + '\n');
  } else {
    throw new Error('Usage: guidance-experiment [--emit <release|dev|candidate> <case>]');
  }
}
