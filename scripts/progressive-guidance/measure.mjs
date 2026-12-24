import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(scriptDir, '..', '..');
const args = process.argv.slice(2);
const usage = 'Usage: node scripts/progressive-guidance/measure.mjs [--json] [--template <path>]';

if (args.includes('--help') || args.includes('-h')) {
  console.log(usage);
  process.exit(0);
}
const unknown = [];
let templateOverride;
for (let index = 0; index < args.length; index += 1) {
  const arg = args[index];
  if (arg === '--json') continue;
  if (arg === '--template') {
    const value = args[index + 1];
    if (!value || value.startsWith('--')) {
      console.error(`Missing value for --template\n${usage}`);
      process.exit(1);
    }
    templateOverride = value;
    index += 1;
    continue;
  }
  unknown.push(arg);
}
if (unknown.length > 0) {
  console.error(`Unknown argument: ${unknown[0]}\n${usage}`);
  process.exit(1);
}
const json = args.includes('--json');

const distRoot = join(repoRoot, 'dist');
if (!existsSync(join(distRoot, 'cli', 'setup.js'))) {
  console.error('Build the project first: npm run build');
  process.exit(1);
}
const setup = await import(pathToFileURL(join(distRoot, 'cli', 'setup.js')).href);
const agentsMd = await import(pathToFileURL(join(distRoot, 'utils', 'agents-md.js')).href);
const modelTable = await import(pathToFileURL(join(distRoot, 'utils', 'agents-model-table.js')).href);
const sessionContext = await import(pathToFileURL(join(distRoot, 'hooks', 'session-context.js')).href);

const sha256 = (value) => createHash('sha256').update(value).digest('hex');
const byteLength = (value) => Buffer.byteLength(value, 'utf8');
const lineCount = (value) => {
  if (value.length === 0) return 0;
  const newlines = value.match(/\n/g)?.length ?? 0;
  return value.endsWith('\n') ? newlines : newlines + 1;
};

const defaultTemplatePath = join(repoRoot, 'templates', 'AGENTS.md');
const templatePath = templateOverride ? resolve(templateOverride) : defaultTemplatePath;
const mirrorPath = join(repoRoot, 'plugins', 'oh-my-codex', 'templates', 'AGENTS.md');
const templateBuffer = readFileSync(templatePath);
const mirrorBuffer = readFileSync(mirrorPath);
const template = templateBuffer.toString('utf8');

const PROPOSED_PLACEMENT = {
  'autonomy-directive': 'L0: one decision boundary for proceeding, asking and stopping',
  intro: 'L0: identity, discovery and required anchors',
  guidance_schema_contract: 'L0: retain machine markers and required anchors; move maintainer instructions to schema docs',
  authority: 'L0: RFC 2119 terms and authority boundary; operating principles nested below',
  operating_principles: 'L0: shared principles once',
  roles: 'L0/L2 container: role boundaries at L0; specialist detail at L2 (child modules below)',
  child_agent_protocol: 'L0/L2: role limits at L0; worker-specific execution at L2',
  model_routing: 'L0/L2: concise selection summary at L0; detailed specialist guidance at L2',
  specialist_routing: 'L0/L2: concise selection summary at L0; detailed specialist guidance at L2',
  agent_catalog: 'L0/L2: concise selection summary at L0; detailed specialist guidance at L2',
  workflows: 'L0/L1 container: workflow selection at L0; workflow procedures at L1 (child modules below)',
  delegation_rules: 'L0/L2: mode choice and leader accountability at L0; worker details at L2',
  keyword_detection: 'L0/L1: explicit invocation, hook priority and fallback at L0; workflow prerequisites at L1',
  skills: 'L0: skill discovery and loading boundary; workflow details in installed skills',
  verification: 'L0/L1: one evidence loop at L0; stage checks at L1',
  execution_protocols: 'L0: mode selection, stop/escalate, output and continuation rules',
  'working-agreements': 'L0/L1: shared change and cleanup principles at L0; refactor procedure at L1',
  cancellation: 'L0/L1: stop and ownership boundary at L0; cancellation procedure at L1',
  state_management: 'L0/L1: stop and ownership boundary at L0; pointer to canonical invariants',
  'durable-runtime-invariants-canonical-ssot': 'L0: keep the canonical section and anchor intact for the first experiment',
  setup: 'Operator docs or a short discovery pointer',
};

function slugify(value) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

function renderInvariants(content) {
  return {
    anchorResolution: content.includes('](#durable-runtime-invariants-canonical-ssot)')
      && /(?:^|\r?\n)## Durable Runtime Invariants \(canonical SSOT\)(?:\r?\n|$)/.test(content),
    approvalBoundaries: content.includes('ASK only when blocked')
      && content.includes('Ask-vs-proceed is defined once below'),
    claimBeforeWork: content.includes('claim before work'),
    cancellationScope: content.includes('Cancellation parses and validates arguments before mutation'),
    evidenceRequirements: content.includes('Verify before claiming completion')
      && content.includes('report evidence'),
    nativeDelegation: content.includes('Codex native subagents'),
    teamProtocol: content.includes('### Team protocol'),
  };
}

function measureModules(content) {
  const lines = content.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const markers = [];
  let autonomyEnd = -1;
  lines.forEach((line, index) => {
    const clean = line.replace(/\r?\n$/, '');
    if (/^<!-- AUTONOMY DIRECTIVE/.test(clean)) {
      markers.push({ id: 'autonomy-directive', index });
    } else if (/^<!-- END AUTONOMY DIRECTIVE -->$/.test(clean)) {
      autonomyEnd = index;
    } else if (/^<[a-z][a-z0-9_]*>$/.test(clean)) {
      markers.push({ id: clean.slice(1, -1), index });
    } else if (/^## /.test(clean)) {
      markers.push({ id: slugify(clean.slice(3)), index });
    }
  });
  if (autonomyEnd >= 0 && autonomyEnd + 1 < lines.length) {
    markers.push({ id: 'intro', index: autonomyEnd + 1 });
  }
  markers.sort((left, right) => left.index - right.index);

  const seen = new Map();
  const uniqueMarkers = markers.map((marker) => {
    const count = (seen.get(marker.id) ?? 0) + 1;
    seen.set(marker.id, count);
    return { ...marker, id: count === 1 ? marker.id : `${marker.id}-${count}` };
  });
  const modules = [];
  if (uniqueMarkers.length === 0 || uniqueMarkers[0].index > 0) {
    const end = uniqueMarkers[0]?.index ?? lines.length;
    const bytes = byteLength(lines.slice(0, end).join(''));
    if (bytes > 0) modules.push({ id: 'preamble', bytes, proposedPlacement: 'Unmapped' });
  }
  uniqueMarkers.forEach((marker, position) => {
    const end = uniqueMarkers[position + 1]?.index ?? lines.length;
    const bytes = byteLength(lines.slice(marker.index, end).join(''));
    modules.push({
      id: marker.id,
      bytes,
      proposedPlacement: PROPOSED_PLACEMENT[marker.id] ?? 'Unmapped',
    });
  });
  return modules;
}

const noCodexHome = join(scriptDir, '__no_codex_home__');
const modelContext = modelTable.resolveAgentsModelTableContext('', {
  codexHomeOverride: noCodexHome,
  env: {},
});
const modelTableOptions = { codexHomeOverride: noCodexHome };
const renders = [];
for (const scope of ['user', 'project']) {
  for (const installMode of ['legacy', 'plugin']) {
    for (const teamMode of ['enabled', 'disabled']) {
      const rendered = setup.renderAgentsTemplate(
        template,
        scope,
        installMode,
        teamMode,
      ).markdown;
      const definitions = setup.getAgentsModelTableDefinitionsForTeamMode(teamMode);
      const generated = agentsMd.addGeneratedAgentsMarker(rendered);
      const productionOutput = modelTable.upsertAgentsModelTable(
        generated,
        modelContext,
        definitions,
        modelTableOptions,
      );
      const modelBlock = modelTable.renderAgentsModelTableBlock(
        modelContext,
        definitions,
        modelTableOptions,
      );
      renders.push({
        scope,
        installMode,
        teamMode,
        renderedBytes: byteLength(rendered),
        renderedLines: lineCount(rendered),
        renderedSha256: sha256(rendered),
        generatedMarkerBytes: byteLength(generated) - byteLength(rendered),
        generatedModelTableBytes: byteLength(modelBlock),
        productionOutputBytes: byteLength(productionOutput),
        productionOutputLines: lineCount(productionOutput),
        productionOutputSha256: sha256(productionOutput),
        invariants: renderInvariants(productionOutput),
      });
    }
  }
}

const teamOrchestratorOverlay = await sessionContext.readTeamOrchestratorOverlay();
const fixedSessionContextFragments = [
  {
    id: 'native-subagent-routing',
    bytes: byteLength(`**Native Subagent Routing:**\n${sessionContext.getNativeSubagentRoutingInstructions()}`),
    condition: 'root/leader SessionStart, verified Team-worker SessionStart, and belonging native subagent SessionStart',
  },
  {
    id: 'compaction-protocol',
    bytes: byteLength(`**Compaction Protocol:**\n${sessionContext.getCompactionInstructions()}`),
    condition: 'root/leader SessionStart, verified Team-worker SessionStart, and belonging native subagent SessionStart',
  },
  {
    id: 'dirty-worktree-guidance',
    bytes: byteLength(sessionContext.DIRTY_WORKTREE_GUIDANCE),
    condition: 'root/leader SessionStart on startup, when the session launch worktree was dirty and the current worktree is not confirmed clean',
  },
  {
    id: 'team-orchestrator-overlay',
    bytes: byteLength(`**Orchestration Mode:** team\n${teamOrchestratorOverlay}`),
    condition: 'root/leader SessionStart, and belonging native subagent SessionStart, when Team mode is active for the session',
  },
];
const templateBytes = templateBuffer.byteLength;
const targetStatus = (minBytes, maxBytes, measuredBytes) => {
  if (measuredBytes === null) return 'no-candidate';
  return measuredBytes >= minBytes && measuredBytes <= maxBytes ? 'met' : 'not-met';
};

const report = {
  schemaVersion: 2,
  mode: 'offline-static-measurement',
  scope: 'Template, production-generated renders and fixed SessionStart fragments only; no model calls, task trials or runtime instrumentation.',
  template: {
    path: templatePath === defaultTemplatePath ? 'templates/AGENTS.md' : templatePath,
    bytes: templateBuffer.byteLength,
    lines: lineCount(template),
    sha256: sha256(templateBuffer),
  },
  pluginMirror: {
    path: 'plugins/oh-my-codex/templates/AGENTS.md',
    bytes: mirrorBuffer.byteLength,
    lines: lineCount(mirrorBuffer.toString('utf8')),
    sha256: sha256(mirrorBuffer),
    matchesTemplate: templateBuffer.equals(mirrorBuffer),
  },
  modules: measureModules(template),
  renders,
  sessionContext: {
    channel: 'native SessionStart hook additionalContext (#4808); no session model_instructions_file',
    fixedFragments: fixedSessionContextFragments,
    unmeasured:
      'Dynamic SessionStart sections (execution environment, active modes, directives, project memory, priority notes, Team/Ralph state, wiki, subagent state) and observed model input require a pinned runtime fixture and CLI trial.',
  },
  targets: {
    canonicalBootstrap: {
      minBytes: 15_000,
      maxBytes: 18_000,
      measuredBytes: templateBytes,
      status: targetStatus(15_000, 18_000, templateBytes),
    },
    stagedTemplate: {
      minBytes: 8_000,
      maxBytes: 12_000,
      measuredBytes: null,
      status: targetStatus(8_000, 12_000, null),
    },
    l0Only: {
      minBytes: 5_000,
      maxBytes: 8_000,
      measuredBytes: null,
      status: targetStatus(5_000, 8_000, null),
    },
  },
};

if (json) {
  console.log(JSON.stringify(report, null, 2));
} else {
  console.log('Progressive guidance static measurement (read-only; no model calls)');
  console.log(`Template: ${report.template.bytes} bytes, ${report.template.lines} lines, sha256 ${report.template.sha256}`);
  console.log(`Plugin mirror matches template: ${report.pluginMirror.matchesTemplate ? 'yes' : 'no'}`);
  console.log('Modules:');
  for (const module of report.modules) {
    console.log(`  ${module.id}\t${module.bytes} B\t${module.proposedPlacement}`);
  }
  console.log('Production renders:');
  for (const entry of report.renders) {
    console.log(
      `  ${entry.scope}/${entry.installMode}/${entry.teamMode}\t` +
      `rendered=${entry.renderedBytes} B\tmodel-table=${entry.generatedModelTableBytes} B\t` +
      `with-model-table=${entry.productionOutputBytes} B`,
    );
  }
  console.log('Targets:');
  for (const [name, target] of Object.entries(report.targets)) {
    console.log(
      `  ${name}\t${target.status}\t` +
      `target=${target.minBytes}-${target.maxBytes} B\tmeasured=${target.measuredBytes === null ? 'n/a' : `${target.measuredBytes} B`}`,
    );
  }
  console.log('Fixed SessionStart fragments (additionalContext, separate from AGENTS.md):');
  for (const fragment of report.sessionContext.fixedFragments) {
    console.log(`  ${fragment.id}\t${fragment.bytes} B\t${fragment.condition}`);
  }
}
