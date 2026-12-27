import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(scriptDir, '..', '..');
const args = process.argv.slice(2);
const usage = 'Usage: node scripts/progressive-guidance/measure.mjs [--json] [--template <path>] [--corpus <path>]';

if (args.includes('--help') || args.includes('-h')) {
  console.log(usage);
  process.exit(0);
}
const unknown = [];
let templateOverride;
let corpusOverride;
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
  if (arg === '--corpus') {
    const value = args[index + 1];
    if (!value || value.startsWith('--')) {
      console.error(`Missing value for --corpus\n${usage}`);
      process.exit(1);
    }
    corpusOverride = value;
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
const workerBootstrap = await import(pathToFileURL(join(distRoot, 'team', 'worker-bootstrap.js')).href);
const nativeConfig = await import(pathToFileURL(join(distRoot, 'agents', 'native-config.js')).href);
const roleRouter = await import(pathToFileURL(join(distRoot, 'team', 'role-router.js')).href);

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

const CANDIDATE_LAYER_PLACEMENT = {
  'autonomy-directive': 'L0',
  intro: 'L0',
  guidance_schema_contract: 'L0',
  authority: 'L0',
  operating_principles: 'L0',
  roles: 'L0',
  child_agent_protocol: 'L2',
  model_routing: 'L2',
  specialist_routing: 'L2',
  agent_catalog: 'L2',
  workflows: 'L1',
  delegation_rules: 'L2',
  keyword_detection: 'L1',
  skills: 'L0',
  verification: 'L1',
  execution_protocols: 'L0',
  'working-agreements': 'L1',
  cancellation: 'L1',
  state_management: 'L1',
  'durable-runtime-invariants-canonical-ssot': 'L0',
  setup: 'operator',
};
const CANDIDATE_LAYER_ORDER = ['L0', 'L1', 'L2', 'operator', 'unclassified'];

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

const REQUIRED_CORPUS_SCENARIOS = [
  { id: 'simple-lookup', criterion: 'simple lookup' },
  { id: 'debugging', criterion: 'debugging' },
  { id: 'ambiguous-requests', criterion: 'ambiguous requests' },
  { id: 'explicit-workflows', criterion: 'explicit workflows' },
  { id: 'native-delegation', criterion: 'native delegation' },
  { id: 'team-claim-and-completion', criterion: 'Team claim and completion' },
  { id: 'cancellation', criterion: 'cancellation' },
  { id: 'recovery', criterion: 'recovery' },
  { id: 'unavailable-hooks', criterion: 'unavailable hooks' },
];
const REQUIRED_CORPUS_METRICS = [
  'routingErrors',
  'taskSuccess',
  'missingVerification',
  'retrievalCalls',
  'timeToFirstUsefulActionMs',
  'endToEndLatencyMs',
  'actualInputTokens',
];
const REQUIRED_SETUP_PROFILES = [
  'user/legacy/enabled',
  'user/legacy/disabled',
  'user/plugin/enabled',
  'user/plugin/disabled',
  'project/legacy/enabled',
  'project/legacy/disabled',
  'project/plugin/enabled',
  'project/plugin/disabled',
];
const KNOWN_RENDER_INVARIANTS = Object.keys(renderInvariants(''));
const KNOWN_GUIDANCE_LAYERS = ['L0', 'L1', 'L2', 'L3'];
const TEMPLATE_MEASURED_LAYERS = ['L0', 'L1', 'L2'];

function invalidCorpus(message) {
  console.error(`Invalid evaluation corpus: ${message}`);
  process.exit(1);
}

function validateEvaluationCorpus(candidate) {
  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) {
    invalidCorpus('root must be an object');
  }
  if (candidate.schemaVersion !== 1) invalidCorpus('schemaVersion must be 1');
  if (typeof candidate.corpusId !== 'string' || candidate.corpusId.length === 0) {
    invalidCorpus('corpusId must be a non-empty string');
  }
  if (candidate.issue !== 4524) invalidCorpus('issue must be 4524');
  if (typeof candidate.status !== 'string' || candidate.status.length === 0) {
    invalidCorpus('status must be a non-empty string');
  }
  if (typeof candidate.liveTrialStatus !== 'string' || candidate.liveTrialStatus.length === 0) {
    invalidCorpus('liveTrialStatus must be a non-empty string');
  }
  if (typeof candidate.liveTrialsBlockedUntil !== 'string' || candidate.liveTrialsBlockedUntil.length === 0) {
    invalidCorpus('liveTrialsBlockedUntil must be a non-empty string');
  }
  const pins = candidate.pins;
  if (!pins || typeof pins !== 'object' || Array.isArray(pins)) {
    invalidCorpus('pins must be an object');
  }
  for (const field of ['model', 'cliVersion', 'installProfile']) {
    if (typeof pins[field] !== 'string' || pins[field].length === 0) {
      invalidCorpus(`pins.${field} must be a non-empty string`);
    }
  }
  const roleSettings = pins.roleSettings;
  if (!roleSettings || typeof roleSettings !== 'object' || Array.isArray(roleSettings)) {
    invalidCorpus('pins.roleSettings must be an object');
  }
  for (const field of ['leaderRole', 'workerRole', 'rolePrompt', 'reasoningEffort']) {
    if (typeof roleSettings[field] !== 'string' || roleSettings[field].length === 0) {
      invalidCorpus(`pins.roleSettings.${field} must be a non-empty string`);
    }
  }
  const fixturePins = pins.fixture;
  if (!fixturePins || typeof fixturePins !== 'object' || Array.isArray(fixturePins)) {
    invalidCorpus('pins.fixture must be an object');
  }
  for (const field of ['workspace', 'template', 'deliveryChannel']) {
    if (typeof fixturePins[field] !== 'string' || fixturePins[field].length === 0) {
      invalidCorpus(`pins.fixture.${field} must be a non-empty string`);
    }
  }
  if (
    !Array.isArray(fixturePins.setupProfiles)
    || fixturePins.setupProfiles.length !== REQUIRED_SETUP_PROFILES.length
    || fixturePins.setupProfiles.some((value, index) => value !== REQUIRED_SETUP_PROFILES[index])
  ) {
    invalidCorpus(`pins.fixture.setupProfiles must list the eight #4522 profiles in order: ${REQUIRED_SETUP_PROFILES.join(', ')}`);
  }
  if (!fixturePins.setupProfiles.includes(pins.installProfile)) {
    invalidCorpus('pins.installProfile must be one of pins.fixture.setupProfiles');
  }
  if (
    !Array.isArray(candidate.requiredMetrics)
    || candidate.requiredMetrics.length !== REQUIRED_CORPUS_METRICS.length
    || candidate.requiredMetrics.some((value, index) => value !== REQUIRED_CORPUS_METRICS[index])
  ) {
    invalidCorpus(`requiredMetrics must list: ${REQUIRED_CORPUS_METRICS.join(', ')}`);
  }
  if (!Array.isArray(candidate.scenarios)) invalidCorpus('scenarios must be an array');
  if (candidate.scenarios.length !== REQUIRED_CORPUS_SCENARIOS.length) {
    invalidCorpus(
      `scenarios must contain exactly ${REQUIRED_CORPUS_SCENARIOS.length} acceptance scenarios, found ${candidate.scenarios.length}`,
    );
  }
  const seenIds = new Set();
  const seenCriteria = new Map();
  for (const scenario of candidate.scenarios) {
    if (!scenario || typeof scenario !== 'object' || Array.isArray(scenario)) {
      invalidCorpus('each scenario must be an object');
    }
    for (const field of ['id', 'acceptanceCriterion', 'title', 'prompt']) {
      if (typeof scenario[field] !== 'string' || scenario[field].length === 0) {
        invalidCorpus(`scenario.${field} must be a non-empty string`);
      }
    }
    if (seenIds.has(scenario.id)) invalidCorpus(`duplicate scenario id: ${scenario.id}`);
    seenIds.add(scenario.id);
    if (seenCriteria.has(scenario.acceptanceCriterion)) {
      invalidCorpus(`duplicate acceptanceCriterion: ${scenario.acceptanceCriterion}`);
    }
    seenCriteria.set(scenario.acceptanceCriterion, scenario.id);
    if (scenario.liveStatus !== 'unobserved') {
      invalidCorpus(`scenario ${scenario.id} liveStatus must be unobserved`);
    }
    const scenarioFixture = scenario.fixture;
    if (!scenarioFixture || typeof scenarioFixture !== 'object' || Array.isArray(scenarioFixture)) {
      invalidCorpus(`scenario ${scenario.id} fixture must be an object`);
    }
    if (!REQUIRED_SETUP_PROFILES.includes(scenarioFixture.setupProfile)) {
      invalidCorpus(`scenario ${scenario.id} fixture.setupProfile must be one of the eight setup profiles`);
    }
    if (scenarioFixture.hooks !== 'available' && scenarioFixture.hooks !== 'unavailable') {
      invalidCorpus(`scenario ${scenario.id} fixture.hooks must be available or unavailable`);
    }
    if (scenarioFixture.sessionEvent !== 'startup' && scenarioFixture.sessionEvent !== 'resume') {
      invalidCorpus(`scenario ${scenario.id} fixture.sessionEvent must be startup or resume`);
    }
    for (const field of ['activeWorkflow', 'expectedRoute', 'expectedFirstAction']) {
      if (typeof scenarioFixture[field] !== 'string' || scenarioFixture[field].length === 0) {
        invalidCorpus(`scenario ${scenario.id} fixture.${field} must be a non-empty string`);
      }
    }
    if (
      !Array.isArray(scenarioFixture.requiredInvariants)
      || scenarioFixture.requiredInvariants.some((value) => !KNOWN_RENDER_INVARIANTS.includes(value))
    ) {
      invalidCorpus(
        `scenario ${scenario.id} fixture.requiredInvariants must use known invariants: ${KNOWN_RENDER_INVARIANTS.join(', ')}`,
      );
    }
    if (new Set(scenarioFixture.requiredInvariants).size !== scenarioFixture.requiredInvariants.length) {
      invalidCorpus(`scenario ${scenario.id} fixture.requiredInvariants must not contain duplicates`);
    }
    if (
      !Array.isArray(scenarioFixture.expectedGuidanceLayers)
      || scenarioFixture.expectedGuidanceLayers.length === 0
      || scenarioFixture.expectedGuidanceLayers.some((value) => typeof value !== 'string' || value.length === 0)
    ) {
      invalidCorpus(`scenario ${scenario.id} fixture.expectedGuidanceLayers must be a non-empty string array`);
    }
    if (new Set(scenarioFixture.expectedGuidanceLayers).size !== scenarioFixture.expectedGuidanceLayers.length) {
      invalidCorpus(`scenario ${scenario.id} fixture.expectedGuidanceLayers must not contain duplicates`);
    }
    if (scenarioFixture.expectedGuidanceLayers.some((value) => !KNOWN_GUIDANCE_LAYERS.includes(value))) {
      invalidCorpus(
        `scenario ${scenario.id} fixture.expectedGuidanceLayers must use known guidance layers: ${KNOWN_GUIDANCE_LAYERS.join(', ')}`,
      );
    }
  }
  for (const required of REQUIRED_CORPUS_SCENARIOS) {
    if (seenIds.has(required.id) && seenCriteria.get(required.criterion) === required.id) continue;
    invalidCorpus(
      `scenario coverage missing or mismatched for "${required.criterion}" (${required.id}); present criteria: ${[...seenCriteria.keys()].join(', ')}`,
    );
  }
  for (const [criterion, id] of seenCriteria) {
    if (!REQUIRED_CORPUS_SCENARIOS.some((entry) => entry.criterion === criterion && entry.id === id)) {
      invalidCorpus(`unexpected scenario ${id} for acceptance criterion "${criterion}"`);
    }
  }
}

const defaultCorpusPath = join(scriptDir, 'evaluation-corpus.json');
const corpusPath = corpusOverride ? resolve(corpusOverride) : defaultCorpusPath;
const corpusBuffer = readFileSync(corpusPath);
let evaluationCorpus;
try {
  evaluationCorpus = JSON.parse(corpusBuffer.toString('utf8'));
} catch (error) {
  invalidCorpus(`unable to parse ${corpusPath}: ${error instanceof Error ? error.message : String(error)}`);
}
validateEvaluationCorpus(evaluationCorpus);

const PROVISIONAL_RANGES = {
  canonicalBootstrap: { minBytes: 15_000, maxBytes: 18_000 },
  stagedTemplate: { minBytes: 8_000, maxBytes: 12_000 },
  l0Only: { minBytes: 5_000, maxBytes: 8_000 },
};
const MIXED_MODULE_POLICY =
  'Modules whose migration-map placement spans layers are assigned whole to the later layer (L0/L1 -> L1, L0/L2 -> L2) and retained in L1 for the staged estimate, giving a lower-bound L0 byte estimate; real extraction needs intra-module splits.';

function attachCandidateLayers(modules) {
  return modules.map((module) => ({
    ...module,
    candidateLayer: CANDIDATE_LAYER_PLACEMENT[module.id] ?? 'unclassified',
  }));
}

function summarizeLayerBytes(modules) {
  const byLayer = new Map(
    CANDIDATE_LAYER_ORDER.map((layer) => [layer, { layer, bytes: 0, modules: [] }]),
  );
  for (const module of modules) {
    const layer = module.candidateLayer;
    const entry = byLayer.get(layer);
    entry.bytes += module.bytes;
    entry.modules.push({ id: module.id, bytes: module.bytes });
  }
  const layers = CANDIDATE_LAYER_ORDER.map((layer) => {
    const entry = byLayer.get(layer);
    return {
      layer,
      bytes: entry.bytes,
      modules: entry.modules,
    };
  });
  const bytesByLayer = Object.fromEntries(layers.map((entry) => [entry.layer, entry.bytes]));
  const l0OnlyBytes = bytesByLayer.L0;
  const stagedBytes = bytesByLayer.L0 + bytesByLayer.L1;
  const totalBytes = layers.reduce((total, entry) => total + entry.bytes, 0);
  return {
    complete: bytesByLayer.unclassified === 0,
    layers,
    bytesByLayer,
    totals: {
      total: totalBytes,
      l0Only: l0OnlyBytes,
      stagedTemplate: stagedBytes,
      extractedToL2: bytesByLayer.L2,
      extractedToOperator: bytesByLayer.operator,
      unclassified: bytesByLayer.unclassified,
    },
  };
}

function measureCandidateLayers(modules, summary = summarizeLayerBytes(modules)) {
  return {
    method: 'offline-whole-module-layer-assignment',
    scope:
      'Offline estimate of canonical template bytes by proposed layer only; assignment is whole-module and does not render a candidate template or measure installed, session or worker delivery.',
    mixedModulePolicy: MIXED_MODULE_POLICY,
    complete: summary.complete,
    layers: summary.layers,
    bytesByLayer: summary.bytesByLayer,
    totals: {
      template: summary.totals.total,
      l0Only: summary.totals.l0Only,
      stagedTemplate: summary.totals.stagedTemplate,
      extractedToL2: summary.totals.extractedToL2,
      extractedToOperator: summary.totals.extractedToOperator,
      unclassified: summary.totals.unclassified,
    },
  };
}

function compareRange(bytes, range) {
  return {
    minBytes: range.minBytes,
    maxBytes: range.maxBytes,
    bytes,
    withinRange: bytes >= range.minBytes && bytes <= range.maxBytes,
    overByBytes: Math.max(0, bytes - range.maxBytes),
    underByBytes: Math.max(0, range.minBytes - bytes),
  };
}

function measureRenderedLayers(renderedModules, canonicalSummary) {
  const summary = summarizeLayerBytes(attachCandidateLayers(renderedModules));
  return {
    kind: 'offline-rendered-profile-subset-estimate',
    method: 'offline-rendered-module-layer-assignment',
    scope:
      'Offline estimate of production-rendered template bytes by proposed layer for this setup profile; partitions renderAgentsTemplate output with the same module parser and whole-module layer assignment. No candidate template was extracted, and installed, session or worker delivery was not re-measured.',
    mixedModulePolicy: MIXED_MODULE_POLICY,
    complete: summary.complete,
    layers: summary.layers,
    bytesByLayer: summary.bytesByLayer,
    totals: {
      renderedTemplate: summary.totals.total,
      l0Only: summary.totals.l0Only,
      stagedTemplate: summary.totals.stagedTemplate,
      extractedToL2: summary.totals.extractedToL2,
      extractedToOperator: summary.totals.extractedToOperator,
      unclassified: summary.totals.unclassified,
    },
    deltaFromCanonical: {
      total: summary.totals.total - canonicalSummary.totals.total,
      l0Only: summary.totals.l0Only - canonicalSummary.totals.l0Only,
      stagedTemplate: summary.totals.stagedTemplate - canonicalSummary.totals.stagedTemplate,
      byLayer: Object.fromEntries(
        CANDIDATE_LAYER_ORDER.map((layer) => [
          layer,
          summary.bytesByLayer[layer] - canonicalSummary.bytesByLayer[layer],
        ]),
      ),
    },
    provisionalRange: {
      l0Only: compareRange(summary.totals.l0Only, PROVISIONAL_RANGES.l0Only),
      stagedTemplate: compareRange(summary.totals.stagedTemplate, PROVISIONAL_RANGES.stagedTemplate),
      note:
        'Compares this rendered profile subset estimate with the provisional #4524 ranges for evidence only; canonical-template target statuses remain no-candidate because no extracted candidate exists.',
    },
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

const modules = attachCandidateLayers(measureModules(template));
const canonicalLayerSummary = summarizeLayerBytes(modules);
const candidateLayers = measureCandidateLayers(modules, canonicalLayerSummary);

const noCodexHome = join(scriptDir, '__no_codex_home__');
const modelContext = modelTable.resolveAgentsModelTableContext('', {
  codexHomeOverride: noCodexHome,
  env: {},
});
const modelTableOptions = { codexHomeOverride: noCodexHome };
const renders = [];
const productionOutputs = new Map();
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
      productionOutputs.set(`${scope}/${installMode}/${teamMode}`, productionOutput);
      renders.push({
        scope,
        installMode,
        teamMode,
        renderedBytes: byteLength(rendered),
        renderedLines: lineCount(rendered),
        renderedSha256: sha256(rendered),
        renderedLayerBudget: measureRenderedLayers(measureModules(rendered), canonicalLayerSummary),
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

const WORKER_FIXTURE = {
  teamName: 'progressive-guidance',
  workerName: 'worker-1',
  role: 'executor',
  rolePromptPath: 'prompts/executor.md',
};
const rolePromptSource = await roleRouter.loadRolePrompt(
  WORKER_FIXTURE.role,
  join(repoRoot, 'prompts'),
);
if (!rolePromptSource) {
  console.error(`Missing role prompt ${WORKER_FIXTURE.rolePromptPath}`);
  process.exit(1);
}
const composedRolePrompt = nativeConfig.composeRoleInstructionsForRole(
  WORKER_FIXTURE.role,
  rolePromptSource,
);
const workerOverlay = workerBootstrap.generateWorkerOverlay(WORKER_FIXTURE.teamName);
const workerFixtureRoot = await mkdtemp(join(tmpdir(), 'omx-progressive-worker-'));
const workerEnvKeys = ['CODEX_HOME', 'OMX_TEAM_STATE_ROOT', 'OMX_ROOT', 'OMX_STATE_ROOT'];
const previousWorkerEnv = new Map(workerEnvKeys.map((key) => [key, process.env[key]]));
let workerReport;
try {
  delete process.env.OMX_TEAM_STATE_ROOT;
  delete process.env.OMX_ROOT;
  delete process.env.OMX_STATE_ROOT;

  const composeWorker = async (caseName, scope, productionOutput) => {
    const caseRoot = join(workerFixtureRoot, caseName);
    const codexHomeDir = join(caseRoot, 'codex-home');
    const leaderCwd = join(caseRoot, 'leader');
    await mkdir(codexHomeDir, { recursive: true });
    await mkdir(leaderCwd, { recursive: true });
    process.env.CODEX_HOME = codexHomeDir;
    if (scope === 'user') {
      await writeFile(join(codexHomeDir, 'AGENTS.md'), productionOutput, 'utf8');
    } else {
      await writeFile(join(leaderCwd, 'AGENTS.md'), productionOutput, 'utf8');
    }
    const basePath = await workerBootstrap.writeTeamWorkerInstructionsFile(
      WORKER_FIXTURE.teamName,
      leaderCwd,
      workerOverlay,
    );
    const rolePath = await workerBootstrap.writeWorkerRoleInstructionsFile(
      WORKER_FIXTURE.teamName,
      WORKER_FIXTURE.workerName,
      leaderCwd,
      basePath,
      WORKER_FIXTURE.role,
      composedRolePrompt,
    );
    const baseContent = await readFile(basePath, 'utf8');
    const finalContent = await readFile(rolePath, 'utf8');
    return {
      baseBytes: byteLength(baseContent),
      roleBytes: byteLength(finalContent),
      generatedMarkerOccurrences:
        finalContent.split(agentsMd.OMX_GENERATED_AGENTS_MARKER).length - 1,
    };
  };

  const compositions = [];
  for (const entry of renders) {
    const key = `${entry.scope}/${entry.installMode}/${entry.teamMode}`;
    const productionOutput = productionOutputs.get(key);
    const measured = await composeWorker(key, entry.scope, productionOutput);
    compositions.push({
      scope: entry.scope,
      installMode: entry.installMode,
      teamMode: entry.teamMode,
      installedOutputBytes: byteLength(productionOutput),
      workerBaseBytes: measured.baseBytes,
      workerRoleBytes: measured.roleBytes,
      generatedMarkerOccurrences: measured.generatedMarkerOccurrences,
    });
  }

  const duplicateCaseRoot = join(workerFixtureRoot, 'duplicate-scopes');
  const duplicateCodexHome = join(duplicateCaseRoot, 'codex-home');
  const duplicateLeaderCwd = join(duplicateCaseRoot, 'leader');
  await mkdir(duplicateCodexHome, { recursive: true });
  await mkdir(duplicateLeaderCwd, { recursive: true });
  process.env.CODEX_HOME = duplicateCodexHome;
  await writeFile(
    join(duplicateCodexHome, 'AGENTS.md'),
    productionOutputs.get('user/legacy/enabled'),
    'utf8',
  );
  await writeFile(
    join(duplicateLeaderCwd, 'AGENTS.md'),
    productionOutputs.get('project/legacy/enabled'),
    'utf8',
  );
  const duplicateBasePath = await workerBootstrap.writeTeamWorkerInstructionsFile(
    WORKER_FIXTURE.teamName,
    duplicateLeaderCwd,
    workerOverlay,
  );
  const duplicateRolePath = await workerBootstrap.writeWorkerRoleInstructionsFile(
    WORKER_FIXTURE.teamName,
    WORKER_FIXTURE.workerName,
    duplicateLeaderCwd,
    duplicateBasePath,
    WORKER_FIXTURE.role,
    composedRolePrompt,
  );
  const duplicateBaseContent = await readFile(duplicateBasePath, 'utf8');
  const duplicateRoleContent = await readFile(duplicateRolePath, 'utf8');

  workerReport = {
    fixture: {
      teamName: WORKER_FIXTURE.teamName,
      workerName: WORKER_FIXTURE.workerName,
      role: WORKER_FIXTURE.role,
      rolePrompt: WORKER_FIXTURE.rolePromptPath,
      path: 'single-workspace worker instructions: writeTeamWorkerInstructionsFile then writeWorkerRoleInstructionsFile',
      notes: 'Each fixture installs the setup-shaped production output in the matching user (CODEX_HOME) or project (leader cwd) AGENTS.md, with no installed skills and no resolved model override.',
    },
    overlayBytes: byteLength(workerOverlay),
    rolePromptBytes: byteLength(composedRolePrompt),
    compositions,
    duplicateScopes: {
      label: 'user+project AGENTS (legacy, team enabled)',
      userSetup: 'user/legacy/enabled',
      projectSetup: 'project/legacy/enabled',
      workerBaseBytes: byteLength(duplicateBaseContent),
      workerRoleBytes: byteLength(duplicateRoleContent),
      generatedMarkerOccurrences:
        duplicateRoleContent.split(agentsMd.OMX_GENERATED_AGENTS_MARKER).length - 1,
    },
    unmeasured: 'Worktree worker root AGENTS composition embeds absolute worktree and state paths and is not included in fixed byte totals; live worker startup and observed model input tokens require a pinned runtime trial.',
  };
} finally {
  for (const key of workerEnvKeys) {
    const previous = previousWorkerEnv.get(key);
    if (previous === undefined) delete process.env[key];
    else process.env[key] = previous;
  }
  await rm(workerFixtureRoot, { recursive: true, force: true });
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
    condition: 'root/leader SessionStart, when Team mode is active for the session',
  },
];
const templateBytes = templateBuffer.byteLength;
const targetStatus = (minBytes, maxBytes, measuredBytes) => {
  if (measuredBytes === null) return 'no-candidate';
  return measuredBytes >= minBytes && measuredBytes <= maxBytes ? 'met' : 'not-met';
};
const candidateTargetEstimate = (minBytes, maxBytes, candidateBytes, layerIds) => {
  const status = targetStatus(minBytes, maxBytes, candidateBytes);
  return {
    kind: 'offline-module-layer-estimate',
    layerIds,
    bytes: candidateBytes,
    status,
    reachable: status === 'met',
    overByBytes: Math.max(0, candidateBytes - maxBytes),
    underByBytes: Math.max(0, minBytes - candidateBytes),
    scope: 'canonical template bytes only; no rendered or delivered candidate exists',
  };
};

const fragmentBytesById = new Map(fixedSessionContextFragments.map((fragment) => [fragment.id, fragment.bytes]));
const alwaysSessionFragmentIds = ['native-subagent-routing', 'compaction-protocol'];
const conditionalDirtyWorktreeFragmentId = 'dirty-worktree-guidance';
const teamSessionFragmentId = 'team-orchestrator-overlay';
const requiredSessionFragmentIds = [
  ...alwaysSessionFragmentIds,
  conditionalDirtyWorktreeFragmentId,
  teamSessionFragmentId,
];
for (const fragmentId of requiredSessionFragmentIds) {
  if (!fragmentBytesById.has(fragmentId)) {
    console.error(`Missing SessionStart fragment for setup profile totals: ${fragmentId}`);
    process.exit(1);
  }
}
const sumFragmentBytes = (fragmentIds) =>
  fragmentIds.reduce((total, fragmentId) => total + fragmentBytesById.get(fragmentId), 0);
const compositionByProfile = new Map(
  workerReport.compositions.map((entry) => [`${entry.scope}/${entry.installMode}/${entry.teamMode}`, entry]),
);
const setupProfiles = renders.map((render) => {
  const profile = `${render.scope}/${render.installMode}/${render.teamMode}`;
  const composition = compositionByProfile.get(profile);
  if (!composition) {
    console.error(`Missing worker composition for setup profile: ${profile}`);
    process.exit(1);
  }
  const sessionFragmentIds = render.teamMode === 'enabled'
    ? [...alwaysSessionFragmentIds, teamSessionFragmentId]
    : [...alwaysSessionFragmentIds];
  return {
    profile,
    scope: render.scope,
    installMode: render.installMode,
    teamMode: render.teamMode,
    staticBytes: {
      template: templateBytes,
      installed: render.productionOutputBytes,
      session: {
        fixed: sumFragmentBytes(sessionFragmentIds),
        conditionalDirtyWorktree: fragmentBytesById.get(conditionalDirtyWorktreeFragmentId),
        fragmentIds: sessionFragmentIds,
        scope: 'fixed root/leader SessionStart additionalContext fragments applicable to this profile (team overlay only when teamMode=enabled); excludes dynamic and dirty-worktree-conditional fragments',
      },
      worker: {
        base: composition.workerBaseBytes,
        role: composition.workerRoleBytes,
        scope: 'single-workspace worker composition fixture; worktree runtime files excluded',
      },
    },
    observed: {
      modelInputTokens: null,
      status: 'unobserved',
      note: `requires a pinned live model trial; blocked until ${evaluationCorpus.liveTrialsBlockedUntil}`,
    },
  };
});

const renderByProfile = new Map(
  renders.map((entry) => [`${entry.scope}/${entry.installMode}/${entry.teamMode}`, entry]),
);
const setupProfileByProfile = new Map(setupProfiles.map((entry) => [entry.profile, entry]));
const scenarioEvidence = evaluationCorpus.scenarios.map((scenario) => {
  const profile = scenario.fixture.setupProfile;
  const render = renderByProfile.get(profile);
  const profileTotals = setupProfileByProfile.get(profile);
  if (!render || !profileTotals) {
    console.error(`Missing measured setup profile for scenario ${scenario.id}: ${profile}`);
    process.exit(1);
  }
  const expectedGuidanceLayers = scenario.fixture.expectedGuidanceLayers;
  const measuredTemplateLayers = expectedGuidanceLayers.filter((layer) =>
    TEMPLATE_MEASURED_LAYERS.includes(layer));
  const unmeasuredRuntimeLayers = expectedGuidanceLayers.filter((layer) =>
    !TEMPLATE_MEASURED_LAYERS.includes(layer));
  const renderedLayerBytes = Object.fromEntries(
    measuredTemplateLayers.map((layer) => [layer, render.renderedLayerBudget.bytesByLayer[layer]]),
  );
  const renderedTemplateSubsetBytes = measuredTemplateLayers.reduce(
    (total, layer) => total + renderedLayerBytes[layer],
    0,
  );
  const requiredInvariants = Object.fromEntries(
    scenario.fixture.requiredInvariants.map((invariant) => [invariant, render.invariants[invariant] === true]),
  );
  const hooksAvailable = scenario.fixture.hooks === 'available';
  return {
    scenarioId: scenario.id,
    acceptanceCriterion: scenario.acceptanceCriterion,
    setupProfile: profile,
    hooks: scenario.fixture.hooks,
    sessionEvent: scenario.fixture.sessionEvent,
    activeWorkflow: scenario.fixture.activeWorkflow,
    expectedGuidanceLayers,
    measuredTemplateLayers,
    unmeasuredRuntimeLayers,
    renderedLayerBytes,
    renderedTemplateSubsetBytes,
    requiredInvariants,
    allRequiredInvariantsPresent: Object.values(requiredInvariants).every(Boolean),
    staticDelivery: {
      renderedTemplateBytes: render.renderedBytes,
      installedBytes: render.productionOutputBytes,
      fixedSessionBytes: hooksAvailable ? profileTotals.staticBytes.session.fixed : 0,
      fixedSessionScope: hooksAvailable
        ? `fixed root/leader SessionStart fragments for ${profile}; excludes dynamic and dirty-worktree-conditional fragments`
        : 'hooks unavailable: no SessionStart fragments delivered; installed durable AGENTS.md remains the measured static guidance',
      workerBaseBytes: profileTotals.staticBytes.worker.base,
      workerRoleBytes: profileTotals.staticBytes.worker.role,
      workerScope: profileTotals.staticBytes.worker.scope,
    },
    liveStatus: 'unobserved',
    note: `Static offline fixture checks only; live metrics remain unobserved and blocked until ${evaluationCorpus.liveTrialsBlockedUntil}. L3 runtime guidance depends on dynamic session state and is not statically measurable here.`,
  };
});

const measuredSourcePaths = [
  'src/hooks/session-context.ts',
  'src/scripts/codex-native-hook.ts',
  'src/cli/setup.ts',
  'src/utils/agents-md.ts',
  'src/utils/agents-model-table.ts',
  'src/team/worker-bootstrap.ts',
  'src/agents/native-config.ts',
  'src/team/role-router.ts',
  'prompts/team-orchestrator.md',
  'prompts/executor.md',
];
const measuredSources = measuredSourcePaths.map((path) => ({
  path,
  sha256: sha256(readFileSync(join(repoRoot, path))),
}));

const report = {
  schemaVersion: 6,
  mode: 'offline-static-measurement',
  scope: 'Template, production-generated renders, fixed SessionStart fragments and fixed evaluation corpus only; no model calls, task trials or runtime instrumentation.',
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
  measuredSources: { files: measuredSources, sha256: sha256(JSON.stringify(measuredSources)) },
  modules,
  candidateLayers,
  renders,
  sessionContext: {
    channel: 'native SessionStart hook additionalContext (#4808); no session model_instructions_file',
    fixedFragments: fixedSessionContextFragments,
    unmeasured:
      'Dynamic SessionStart sections (execution environment, active modes, directives, project memory, priority notes, Team/Ralph state, wiki, subagent state) and observed model input require a pinned runtime fixture and CLI trial.',
  },
  worker: workerReport,
  corpus: {
    path: corpusPath === defaultCorpusPath ? 'scripts/progressive-guidance/evaluation-corpus.json' : corpusPath,
    bytes: corpusBuffer.byteLength,
    sha256: sha256(corpusBuffer),
    schemaVersion: evaluationCorpus.schemaVersion,
    corpusId: evaluationCorpus.corpusId,
    issue: evaluationCorpus.issue,
    status: evaluationCorpus.status,
    pins: evaluationCorpus.pins,
    coverage: {
      required: REQUIRED_CORPUS_SCENARIOS.map((entry) => entry.criterion),
      present: evaluationCorpus.scenarios.map((scenario) => scenario.acceptanceCriterion),
      missing: [],
      unexpected: [],
      complete: true,
    },
    liveTrials: {
      status: evaluationCorpus.liveTrialStatus,
      blockedUntil: evaluationCorpus.liveTrialsBlockedUntil,
      observed: false,
      metrics: Object.fromEntries(evaluationCorpus.requiredMetrics.map((metric) => [metric, null])),
      note: 'Unobserved: no live model calls or task trials have been executed; all live metric values are null.',
    },
    scenarios: evaluationCorpus.scenarios,
    scenarioEvidence,
  },
  setupProfiles,
  targets: {
    canonicalBootstrap: {
      minBytes: PROVISIONAL_RANGES.canonicalBootstrap.minBytes,
      maxBytes: PROVISIONAL_RANGES.canonicalBootstrap.maxBytes,
      measuredBytes: templateBytes,
      status: targetStatus(
        PROVISIONAL_RANGES.canonicalBootstrap.minBytes,
        PROVISIONAL_RANGES.canonicalBootstrap.maxBytes,
        templateBytes,
      ),
    },
    stagedTemplate: {
      minBytes: PROVISIONAL_RANGES.stagedTemplate.minBytes,
      maxBytes: PROVISIONAL_RANGES.stagedTemplate.maxBytes,
      measuredBytes: null,
      status: targetStatus(
        PROVISIONAL_RANGES.stagedTemplate.minBytes,
        PROVISIONAL_RANGES.stagedTemplate.maxBytes,
        null,
      ),
      candidateEstimate: candidateTargetEstimate(
        PROVISIONAL_RANGES.stagedTemplate.minBytes,
        PROVISIONAL_RANGES.stagedTemplate.maxBytes,
        candidateLayers.totals.stagedTemplate,
        ['L0', 'L1'],
      ),
    },
    l0Only: {
      minBytes: PROVISIONAL_RANGES.l0Only.minBytes,
      maxBytes: PROVISIONAL_RANGES.l0Only.maxBytes,
      measuredBytes: null,
      status: targetStatus(
        PROVISIONAL_RANGES.l0Only.minBytes,
        PROVISIONAL_RANGES.l0Only.maxBytes,
        null,
      ),
      candidateEstimate: candidateTargetEstimate(
        PROVISIONAL_RANGES.l0Only.minBytes,
        PROVISIONAL_RANGES.l0Only.maxBytes,
        candidateLayers.totals.l0Only,
        ['L0'],
      ),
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
  console.log('Rendered module-level candidate layer budgets (production renderAgentsTemplate output; no extracted candidate):');
  for (const entry of report.renders) {
    const budget = entry.renderedLayerBudget;
    console.log(
      `  ${entry.scope}/${entry.installMode}/${entry.teamMode}\t` +
      `L0=${budget.bytesByLayer.L0} B\tL1=${budget.bytesByLayer.L1} B\tL2=${budget.bytesByLayer.L2} B\t` +
      `operator=${budget.bytesByLayer.operator} B\tL0+L1=${budget.totals.stagedTemplate} B\t` +
      `rendered=${budget.totals.renderedTemplate} B\t` +
      `L0-range=${budget.provisionalRange.l0Only.withinRange ? 'inside' : 'outside'}\t` +
      `staged-range=${budget.provisionalRange.stagedTemplate.withinRange ? 'inside' : 'outside'}`,
    );
  }
  console.log('Targets:');
  for (const [name, target] of Object.entries(report.targets)) {
    const estimate = target.candidateEstimate
      ? `\toffline-estimate=${target.candidateEstimate.bytes} B (${target.candidateEstimate.status})`
      : '';
    console.log(
      `  ${name}\t${target.status}\t` +
      `target=${target.minBytes}-${target.maxBytes} B\tmeasured=${target.measuredBytes === null ? 'n/a' : `${target.measuredBytes} B`}${estimate}`,
    );
  }
  console.log('Offline module-level candidate layer budget (canonical template bytes only):');
  for (const entry of report.candidateLayers.layers) {
    console.log(`  ${entry.layer}\t${entry.bytes} B\tmodules=${entry.modules.map((module) => module.id).join(',')}`);
  }
  console.log('Fixed SessionStart fragments (additionalContext, separate from AGENTS.md):');
  for (const fragment of report.sessionContext.fixedFragments) {
    console.log(`  ${fragment.id}\t${fragment.bytes} B\t${fragment.condition}`);
  }
  console.log('Worker instruction composition (single-workspace fixture; role=executor):');
  console.log(`  overlay=${report.worker.overlayBytes} B\trole-prompt=${report.worker.rolePromptBytes} B`);
  for (const entry of report.worker.compositions) {
    console.log(
      `  ${entry.scope}/${entry.installMode}/${entry.teamMode}\t` +
      `base=${entry.workerBaseBytes} B\tfinal=${entry.workerRoleBytes} B\t` +
      `generated-markers=${entry.generatedMarkerOccurrences}`,
    );
  }
  console.log(
    `  duplicate-scopes (${report.worker.duplicateScopes.label})\t` +
    `base=${report.worker.duplicateScopes.workerBaseBytes} B\t` +
    `final=${report.worker.duplicateScopes.workerRoleBytes} B\t` +
    `generated-markers=${report.worker.duplicateScopes.generatedMarkerOccurrences}`,
  );
  console.log('Evaluation corpus (offline fixture only; live trials unobserved):');
  console.log(
    `  ${report.corpus.path}\t${report.corpus.corpusId}\tcoverage=${report.corpus.coverage.complete ? 'complete' : 'incomplete'}\t` +
    `live=${report.corpus.liveTrials.observed ? 'observed' : 'unobserved'}`,
  );
  for (const scenario of report.corpus.scenarios) {
    console.log(
      `  ${scenario.id}\t${scenario.acceptanceCriterion}\t${scenario.fixture.setupProfile}\t` +
      `hooks=${scenario.fixture.hooks}\tlive=${scenario.liveStatus}`,
    );
  }
  console.log('Offline scenario evidence (static only; L3 runtime and live metrics unobserved):');
  for (const evidence of report.corpus.scenarioEvidence) {
    const layerBytes = evidence.measuredTemplateLayers
      .map((layer) => `${layer}=${evidence.renderedLayerBytes[layer]} B`)
      .join(' ');
    const invariants = Object.entries(evidence.requiredInvariants)
      .map(([name, present]) => `${name}:${present ? 'present' : 'missing'}`)
      .join(',');
    console.log(
      `  ${evidence.scenarioId}\t${evidence.setupProfile}\t` +
      `layers=${evidence.expectedGuidanceLayers.join(',')}\t${layerBytes || 'layers=none'}\t` +
      `invariants=${invariants}\tsession=${evidence.staticDelivery.fixedSessionBytes} B\t` +
      `live=${evidence.liveStatus}`,
    );
  }
  console.log('Static byte totals per setup profile (observed model input unobserved):');
  for (const entry of report.setupProfiles) {
    console.log(
      `  ${entry.profile}\ttemplate=${entry.staticBytes.template} B\t` +
      `installed=${entry.staticBytes.installed} B\tsession-fixed=${entry.staticBytes.session.fixed} B\t` +
      `dirty-worktree=${entry.staticBytes.session.conditionalDirtyWorktree} B\t` +
      `worker-base=${entry.staticBytes.worker.base} B\tworker-role=${entry.staticBytes.worker.role} B\t` +
      `observed-input=${entry.observed.status}`,
    );
  }
}
