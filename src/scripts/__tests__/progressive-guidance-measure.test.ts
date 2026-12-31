import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { composeRoleInstructionsForRole } from '../../agents/native-config.js';
import {
  DIRTY_WORKTREE_GUIDANCE,
  getCompactionInstructions,
  getNativeSubagentRoutingInstructions,
  readTeamOrchestratorOverlay,
  writeSessionLaunchContext,
} from '../../hooks/session-context.js';
import { dispatchCodexNativeHook } from '../../scripts/codex-native-hook.js';
import { syncCanonicalSkillStateForMode } from '../../state/skill-active.js';
import { loadRolePrompt } from '../../team/role-router.js';
import { generateWorkerOverlay } from '../../team/worker-bootstrap.js';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const script = join(repoRoot, 'scripts', 'progressive-guidance', 'measure.mjs');

function runMeasure(extraArgs: string[] = []): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [script, '--json', ...extraArgs], {
    cwd: repoRoot,
    encoding: 'utf8',
    timeout: 30_000,
  });
  assert.ifError(result.error);
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

describe('progressive guidance offline measurement', () => {
  it('measures template, eight production renders, worker composition and module bytes without modifying inputs', async () => {
    const templatePath = join(repoRoot, 'templates', 'AGENTS.md');
    const mirrorPath = join(repoRoot, 'plugins', 'oh-my-codex', 'templates', 'AGENTS.md');
    const watched = [templatePath, mirrorPath];
    const before = watched.map((path) => ({
      content: readFileSync(path),
      mtimeMs: statSync(path).mtimeMs,
    }));

    const result = runMeasure();
    assert.equal(result.status, 0, result.stderr || result.stdout);
    const report = JSON.parse(result.stdout) as {
      schemaVersion: number;
      template: { bytes: number; lines: number; sha256: string };
      pluginMirror: { bytes: number; matchesTemplate: boolean };
      renders: Array<{
        scope: string;
        installMode: string;
        teamMode: string;
        renderedBytes: number;
        generatedModelTableBytes: number;
        productionOutputBytes: number;
      }>;
      modules: Array<{ id: string; bytes: number; proposedPlacement: string; candidateLayer: string }>;
      sessionContext: {
        channel: string;
        fixedFragments: Array<{ id: string; bytes: number; condition: string }>;
        unmeasured: string;
      };
      worker: {
        fixture: {
          teamName: string;
          workerName: string;
          role: string;
          rolePrompt: string;
        };
        overlayBytes: number;
        rolePromptBytes: number;
        compositions: Array<{
          scope: string;
          installMode: string;
          teamMode: string;
          installedOutputBytes: number;
          workerBaseBytes: number;
          workerRoleBytes: number;
          generatedMarkerOccurrences: number;
        }>;
        duplicateScopes: {
          label: string;
          workerBaseBytes: number;
          workerRoleBytes: number;
          generatedMarkerOccurrences: number;
        };
        unmeasured: string;
      };
      targets: Record<
        string,
        { minBytes: number; maxBytes: number; measuredBytes: number | null; status: string }
      >;
    };

    assert.equal(report.schemaVersion, 6);
    const template = readFileSync(templatePath);
    assert.equal(report.template.bytes, template.byteLength);
    assert.equal(
      report.template.sha256,
      createHash('sha256').update(template).digest('hex'),
    );
    assert.equal(report.pluginMirror.bytes, readFileSync(mirrorPath).byteLength);
    assert.equal(report.pluginMirror.matchesTemplate, true);
    assert.equal(report.renders.length, 8);
    assert.equal(
      new Set(report.renders.map((entry) => `${entry.scope}/${entry.installMode}/${entry.teamMode}`)).size,
      8,
    );
    for (const entry of report.renders) {
      assert.ok(entry.renderedBytes > 0);
      assert.ok(entry.generatedModelTableBytes > 0);
      assert.ok(entry.productionOutputBytes > entry.renderedBytes);
    }
    for (const scope of ['user', 'project']) {
      for (const installMode of ['legacy', 'plugin']) {
        const enabled = report.renders.find((entry) =>
          entry.scope === scope && entry.installMode === installMode && entry.teamMode === 'enabled');
        const disabled = report.renders.find((entry) =>
          entry.scope === scope && entry.installMode === installMode && entry.teamMode === 'disabled');
        assert.ok(enabled && disabled);
        assert.ok(enabled.renderedBytes > disabled.renderedBytes);
      }
    }
    assert.ok(report.modules.length > 10);
    assert.equal(
      report.modules.reduce((total, entry) => total + entry.bytes, 0),
      report.template.bytes,
    );
    assert.ok(report.modules.every((entry) => entry.id.length > 0));
    assert.ok(report.modules.some((entry) => entry.proposedPlacement.includes('L0')));
    assert.deepEqual(
      report.modules.filter((entry) => entry.proposedPlacement === 'Unmapped').map((entry) => entry.id),
      [],
    );

    const canonicalTarget = report.targets.canonicalBootstrap;
    assert.ok(canonicalTarget);
    assert.equal(canonicalTarget.measuredBytes, template.byteLength);
    assert.equal(canonicalTarget.minBytes, 15_000);
    assert.equal(canonicalTarget.maxBytes, 18_000);
    assert.equal(
      canonicalTarget.status,
      template.byteLength >= canonicalTarget.minBytes && template.byteLength <= canonicalTarget.maxBytes
        ? 'met'
        : 'not-met',
    );
    for (const name of ['stagedTemplate', 'l0Only']) {
      const target = report.targets[name];
      assert.ok(target);
      assert.equal(target.measuredBytes, null);
      assert.equal(target.status, 'no-candidate');
    }

    assert.match(report.sessionContext.channel, /SessionStart/);
    assert.match(report.sessionContext.unmeasured, /CLI trial/);

    assert.equal(report.worker.fixture.teamName, 'progressive-guidance');
    assert.equal(report.worker.fixture.workerName, 'worker-1');
    assert.equal(report.worker.fixture.role, 'executor');
    assert.equal(report.worker.fixture.rolePrompt, 'prompts/executor.md');
    assert.equal(
      report.worker.overlayBytes,
      Buffer.byteLength(generateWorkerOverlay(report.worker.fixture.teamName), 'utf8'),
    );
    const executorPrompt = await loadRolePrompt(
      report.worker.fixture.role,
      join(repoRoot, 'prompts'),
    );
    assert.ok(executorPrompt, 'executor prompt fixture must exist');
    assert.equal(
      report.worker.rolePromptBytes,
      Buffer.byteLength(
        composeRoleInstructionsForRole(report.worker.fixture.role, executorPrompt),
        'utf8',
      ),
    );
    assert.equal(report.worker.compositions.length, 8);
    for (const composition of report.worker.compositions) {
      const render = report.renders.find((entry) =>
        entry.scope === composition.scope
        && entry.installMode === composition.installMode
        && entry.teamMode === composition.teamMode);
      assert.ok(render, `missing render for ${composition.scope}/${composition.installMode}/${composition.teamMode}`);
      assert.equal(composition.installedOutputBytes, render.productionOutputBytes);
      assert.ok(
        composition.workerBaseBytes > composition.installedOutputBytes + report.worker.overlayBytes,
        'worker base must extend installed AGENTS with the worker overlay',
      );
      assert.ok(
        composition.workerRoleBytes > composition.workerBaseBytes + report.worker.rolePromptBytes,
        'worker role file must extend worker base with role instructions',
      );
      assert.equal(composition.generatedMarkerOccurrences, 1);
    }
    assert.equal(report.worker.duplicateScopes.generatedMarkerOccurrences, 2);
    assert.ok(
      report.worker.duplicateScopes.workerBaseBytes > report.worker.overlayBytes
        + 2 * report.worker.compositions[0]!.installedOutputBytes,
      'duplicate-scope worker base must contain both installed AGENTS copies',
    );
    assert.ok(
      report.worker.duplicateScopes.workerRoleBytes > report.worker.duplicateScopes.workerBaseBytes,
      'duplicate-scope worker role file must extend worker base',
    );
    assert.match(report.worker.unmeasured, /Worktree worker/);

    const sessionFragment = (id: string): number => {
      const fragment = report.sessionContext.fixedFragments.find((entry) => entry.id === id);
      assert.ok(fragment, `missing SessionStart fragment ${id}`);
      assert.ok(fragment.bytes > 0);
      assert.ok(fragment.condition.length > 0);
      return fragment.bytes;
    };
    const teamOrchestratorOverlay = await readTeamOrchestratorOverlay();
    assert.equal(
      sessionFragment('native-subagent-routing'),
      Buffer.byteLength(`**Native Subagent Routing:**\n${getNativeSubagentRoutingInstructions()}`, 'utf8'),
    );
    assert.equal(
      sessionFragment('compaction-protocol'),
      Buffer.byteLength(`**Compaction Protocol:**\n${getCompactionInstructions()}`, 'utf8'),
    );
    assert.equal(
      sessionFragment('dirty-worktree-guidance'),
      Buffer.byteLength(DIRTY_WORKTREE_GUIDANCE, 'utf8'),
    );
    assert.equal(
      sessionFragment('team-orchestrator-overlay'),
      Buffer.byteLength(`**Orchestration Mode:** team\n${teamOrchestratorOverlay}`, 'utf8'),
    );

    assert.deepEqual(
      watched.map((path) => ({
        content: readFileSync(path),
        mtimeMs: statSync(path).mtimeMs,
      })),
      before,
    );
  });

  it('reports offline module-level candidate layer budgets and target reachability', () => {
    const result = runMeasure();
    assert.equal(result.status, 0, result.stderr || result.stdout);
    const report = JSON.parse(result.stdout) as {
      template: { bytes: number };
      modules: Array<{ id: string; bytes: number; candidateLayer: string }>;
      candidateLayers: {
        method: string;
        scope: string;
        mixedModulePolicy: string;
        complete: boolean;
        layers: Array<{ layer: string; bytes: number; modules: Array<{ id: string; bytes: number }> }>;
        bytesByLayer: Record<string, number>;
        totals: {
          template: number;
          l0Only: number;
          stagedTemplate: number;
          extractedToL2: number;
          extractedToOperator: number;
          unclassified: number;
        };
      };
      targets: {
        stagedTemplate: {
          minBytes: number;
          maxBytes: number;
          measuredBytes: number | null;
          status: string;
          candidateEstimate: {
            kind: string;
            layerIds: string[];
            bytes: number;
            status: string;
            reachable: boolean;
            overByBytes: number;
            underByBytes: number;
            scope: string;
          };
        };
        l0Only: {
          minBytes: number;
          maxBytes: number;
          measuredBytes: number | null;
          status: string;
          candidateEstimate: {
            kind: string;
            layerIds: string[];
            bytes: number;
            status: string;
            reachable: boolean;
            overByBytes: number;
            underByBytes: number;
            scope: string;
          };
        };
      };
    };
    assert.equal(report.candidateLayers.method, 'offline-whole-module-layer-assignment');
    assert.match(report.candidateLayers.scope, /canonical template bytes/);
    assert.match(report.candidateLayers.mixedModulePolicy, /lower-bound L0/);
    assert.equal(report.candidateLayers.complete, true);
    assert.deepEqual(
      report.candidateLayers.layers.map((entry) => entry.layer),
      ['L0', 'L1', 'L2', 'operator', 'unclassified'],
    );
    const expectedLayerBytes = new Map<string, number>();
    const seen = new Set<string>();
    for (const module of report.modules) {
      assert.ok(
        ['L0', 'L1', 'L2', 'operator'].includes(module.candidateLayer),
        `unexpected candidate layer for ${module.id}`,
      );
      assert.ok(!seen.has(module.id), `duplicate module id ${module.id}`);
      seen.add(module.id);
      expectedLayerBytes.set(
        module.candidateLayer,
        (expectedLayerBytes.get(module.candidateLayer) ?? 0) + module.bytes,
      );
    }
    for (const entry of report.candidateLayers.layers) {
      assert.equal(entry.bytes, expectedLayerBytes.get(entry.layer) ?? 0);
      assert.equal(
        entry.modules.reduce((total, module) => total + module.bytes, 0),
        entry.bytes,
      );
      assert.equal(report.candidateLayers.bytesByLayer[entry.layer], entry.bytes);
    }
    assert.equal(report.candidateLayers.totals.template, report.template.bytes);
    assert.equal(report.candidateLayers.totals.l0Only, report.candidateLayers.bytesByLayer.L0);
    assert.equal(
      report.candidateLayers.totals.stagedTemplate,
      report.candidateLayers.bytesByLayer.L0 + report.candidateLayers.bytesByLayer.L1,
    );
    assert.equal(
      report.candidateLayers.totals.extractedToL2,
      report.candidateLayers.bytesByLayer.L2,
    );
    assert.equal(
      report.candidateLayers.totals.extractedToOperator,
      report.candidateLayers.bytesByLayer.operator,
    );
    assert.equal(report.candidateLayers.totals.unclassified, 0);
    const targets = [
      ['stagedTemplate', ['L0', 'L1'], report.candidateLayers.totals.stagedTemplate],
      ['l0Only', ['L0'], report.candidateLayers.totals.l0Only],
    ] as const;
    for (const [name, layerIds, bytes] of targets) {
      const target = report.targets[name];
      assert.equal(target.measuredBytes, null);
      assert.equal(target.status, 'no-candidate');
      const estimate = target.candidateEstimate;
      assert.equal(estimate.kind, 'offline-module-layer-estimate');
      assert.deepEqual(estimate.layerIds, layerIds);
      assert.equal(estimate.bytes, bytes);
      const expectedStatus = bytes >= target.minBytes && bytes <= target.maxBytes ? 'met' : 'not-met';
      assert.equal(estimate.status, expectedStatus);
      assert.equal(estimate.reachable, expectedStatus === 'met');
      assert.equal(estimate.overByBytes, Math.max(0, bytes - target.maxBytes));
      assert.equal(estimate.underByBytes, Math.max(0, target.minBytes - bytes));
      assert.match(estimate.scope, /no rendered or delivered candidate exists/);
    }
  });

  it('reports production-rendered module layer budgets for every setup profile', () => {
    const result = runMeasure();
    assert.equal(result.status, 0, result.stderr || result.stdout);
    const report = JSON.parse(result.stdout) as {
      template: { bytes: number };
      candidateLayers: {
        bytesByLayer: Record<string, number>;
      };
      renders: Array<{
        scope: string;
        installMode: string;
        teamMode: string;
        renderedBytes: number;
        renderedLayerBudget: {
          kind: string;
          method: string;
          scope: string;
          mixedModulePolicy: string;
          complete: boolean;
          layers: Array<{ layer: string; bytes: number; modules: Array<{ id: string; bytes: number }> }>;
          bytesByLayer: Record<string, number>;
          totals: {
            renderedTemplate: number;
            l0Only: number;
            stagedTemplate: number;
            extractedToL2: number;
            extractedToOperator: number;
            unclassified: number;
          };
          deltaFromCanonical: {
            total: number;
            l0Only: number;
            stagedTemplate: number;
            byLayer: Record<string, number>;
          };
          provisionalRange: {
            l0Only: {
              minBytes: number;
              maxBytes: number;
              bytes: number;
              withinRange: boolean;
              overByBytes: number;
              underByBytes: number;
            };
            stagedTemplate: {
              minBytes: number;
              maxBytes: number;
              bytes: number;
              withinRange: boolean;
              overByBytes: number;
              underByBytes: number;
            };
            note: string;
          };
        };
      }>;
    };
    assert.equal(report.renders.length, 8);
    for (const entry of report.renders) {
      const label = `${entry.scope}/${entry.installMode}/${entry.teamMode}`;
      const budget = entry.renderedLayerBudget;
      assert.ok(budget, `missing rendered layer budget for ${label}`);
      assert.equal(budget.kind, 'offline-rendered-profile-subset-estimate');
      assert.equal(budget.method, 'offline-rendered-module-layer-assignment');
      assert.match(budget.scope, /production-rendered template bytes/);
      assert.match(budget.mixedModulePolicy, /lower-bound L0/);
      assert.equal(budget.complete, true, `rendered layer budget must be complete for ${label}`);
      assert.deepEqual(
        budget.layers.map((layer) => layer.layer),
        ['L0', 'L1', 'L2', 'operator', 'unclassified'],
      );
      let total = 0;
      for (const layer of budget.layers) {
        assert.equal(
          layer.bytes,
          layer.modules.reduce((sum, module) => sum + module.bytes, 0),
          `rendered ${layer.layer} module bytes stale for ${label}`,
        );
        assert.equal(budget.bytesByLayer[layer.layer], layer.bytes);
        total += layer.bytes;
      }
      assert.equal(total, entry.renderedBytes, `rendered modules must partition ${label} exactly`);
      assert.equal(budget.totals.renderedTemplate, entry.renderedBytes);
      assert.equal(budget.totals.l0Only, budget.bytesByLayer.L0);
      assert.equal(
        budget.totals.stagedTemplate,
        budget.bytesByLayer.L0 + budget.bytesByLayer.L1,
      );
      assert.equal(budget.totals.extractedToL2, budget.bytesByLayer.L2);
      assert.equal(budget.totals.extractedToOperator, budget.bytesByLayer.operator);
      assert.equal(budget.totals.unclassified, 0);
      for (const layer of ['L0', 'L1', 'L2', 'operator', 'unclassified']) {
        assert.equal(
          budget.deltaFromCanonical.byLayer[layer],
          budget.bytesByLayer[layer] - report.candidateLayers.bytesByLayer[layer],
          `rendered canonical delta stale for ${layer} in ${label}`,
        );
        assert.ok(
          budget.bytesByLayer[layer] <= report.candidateLayers.bytesByLayer[layer],
          `rendering must not grow ${layer} bytes in ${label}`,
        );
      }
      assert.equal(budget.deltaFromCanonical.total, entry.renderedBytes - report.template.bytes);
      assert.equal(
        budget.deltaFromCanonical.l0Only,
        budget.totals.l0Only - report.candidateLayers.bytesByLayer.L0,
      );
      assert.equal(
        budget.deltaFromCanonical.stagedTemplate,
        budget.totals.stagedTemplate
          - (report.candidateLayers.bytesByLayer.L0 + report.candidateLayers.bytesByLayer.L1),
      );
      const range = budget.provisionalRange;
      assert.match(range.note, /evidence only/);
      for (const [name, target, measured] of [
        ['l0Only', range.l0Only, budget.totals.l0Only],
        ['stagedTemplate', range.stagedTemplate, budget.totals.stagedTemplate],
      ] as const) {
        assert.equal(target.bytes, measured, `rendered ${name} range bytes stale for ${label}`);
        assert.equal(
          target.withinRange,
          target.bytes >= target.minBytes && target.bytes <= target.maxBytes,
          `rendered ${name} range status stale for ${label}`,
        );
        assert.equal(target.overByBytes, Math.max(0, target.bytes - target.maxBytes));
        assert.equal(target.underByBytes, Math.max(0, target.minBytes - target.bytes));
      }
      assert.equal(range.l0Only.minBytes, 5_000);
      assert.equal(range.l0Only.maxBytes, 8_000);
      assert.equal(range.stagedTemplate.minBytes, 8_000);
      assert.equal(range.stagedTemplate.maxBytes, 12_000);
    }
    for (const scope of ['user', 'project']) {
      for (const installMode of ['legacy', 'plugin']) {
        const enabled = report.renders.find((entry) =>
          entry.scope === scope && entry.installMode === installMode && entry.teamMode === 'enabled');
        const disabled = report.renders.find((entry) =>
          entry.scope === scope && entry.installMode === installMode && entry.teamMode === 'disabled');
        assert.ok(enabled && disabled);
        assert.ok(
          disabled.renderedLayerBudget.totals.l0Only < enabled.renderedLayerBudget.totals.l0Only,
          `team-disabled L0 must be smaller for ${scope}/${installMode}`,
        );
        assert.ok(
          disabled.renderedLayerBudget.totals.stagedTemplate
            < enabled.renderedLayerBudget.totals.stagedTemplate,
          `team-disabled staged must be smaller for ${scope}/${installMode}`,
        );
      }
    }
  });

  it('recomputes the offline layer budget from candidate template module bytes', async () => {
    const root = await mkdtemp(join(tmpdir(), 'omx-progressive-guidance-layers-'));
    try {
      const baseResult = runMeasure();
      assert.equal(baseResult.status, 0, baseResult.stderr || baseResult.stdout);
      const base = JSON.parse(baseResult.stdout) as {
        candidateLayers: {
          bytesByLayer: Record<string, number>;
          totals: { l0Only: number; stagedTemplate: number };
        };
        renders: Array<{
          scope: string;
          installMode: string;
          teamMode: string;
          renderedLayerBudget: {
            bytesByLayer: Record<string, number>;
            totals: { renderedTemplate: number; l0Only: number; stagedTemplate: number };
            provisionalRange: {
              l0Only: { bytes: number; withinRange: boolean };
              stagedTemplate: { bytes: number; withinRange: boolean };
            };
          };
        }>;
        targets: {
          l0Only: { candidateEstimate: { bytes: number } };
          stagedTemplate: { candidateEstimate: { bytes: number } };
        };
      };
      const templatePath = join(repoRoot, 'templates', 'AGENTS.md');
      const template = readFileSync(templatePath, 'utf8');
      const anchor = 'DO NOT WAIT FOR CONFIRMATION ON OBVIOUS NEXT STEPS.\n';
      assert.ok(template.includes(anchor), 'fixture anchor must exist in the L0 autonomy directive');
      const extra = 'EXTRA L0 BYTES\n';
      const fixturePath = join(root, 'AGENTS.md');
      await writeFile(fixturePath, template.replace(anchor, `${anchor}${extra}`));
      const added = Buffer.byteLength(extra, 'utf8');

      const result = runMeasure(['--template', fixturePath]);
      assert.equal(result.status, 0, result.stderr || result.stdout);
      const report = JSON.parse(result.stdout) as typeof base;
      assert.equal(report.candidateLayers.bytesByLayer.L0, base.candidateLayers.bytesByLayer.L0 + added);
      assert.equal(report.candidateLayers.totals.l0Only, base.candidateLayers.totals.l0Only + added);
      assert.equal(
        report.candidateLayers.totals.stagedTemplate,
        base.candidateLayers.totals.stagedTemplate + added,
      );
      assert.equal(
        report.candidateLayers.bytesByLayer.operator,
        base.candidateLayers.bytesByLayer.operator,
      );
      assert.equal(report.targets.l0Only.candidateEstimate.bytes, base.candidateLayers.totals.l0Only + added);
      assert.equal(
        report.targets.stagedTemplate.candidateEstimate.bytes,
        base.candidateLayers.totals.stagedTemplate + added,
      );
      assert.equal(report.renders.length, base.renders.length);
      for (let index = 0; index < base.renders.length; index += 1) {
        const before = base.renders[index]!;
        const after = report.renders[index]!;
        assert.equal(
          `${after.scope}/${after.installMode}/${after.teamMode}`,
          `${before.scope}/${before.installMode}/${before.teamMode}`,
        );
        assert.equal(
          after.renderedLayerBudget.bytesByLayer.L0,
          before.renderedLayerBudget.bytesByLayer.L0 + added,
        );
        assert.equal(
          after.renderedLayerBudget.totals.renderedTemplate,
          before.renderedLayerBudget.totals.renderedTemplate + added,
        );
        assert.equal(
          after.renderedLayerBudget.totals.l0Only,
          before.renderedLayerBudget.totals.l0Only + added,
        );
        assert.equal(
          after.renderedLayerBudget.totals.stagedTemplate,
          before.renderedLayerBudget.totals.stagedTemplate + added,
        );
        assert.equal(
          after.renderedLayerBudget.provisionalRange.l0Only.bytes,
          before.renderedLayerBudget.provisionalRange.l0Only.bytes + added,
        );
        assert.equal(
          after.renderedLayerBudget.provisionalRange.stagedTemplate.bytes,
          before.renderedLayerBudget.provisionalRange.stagedTemplate.bytes + added,
        );
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('validates the fixed #4524 evaluation corpus coverage without claiming live trials', () => {
    const result = runMeasure();
    assert.equal(result.status, 0, result.stderr || result.stdout);
    const report = JSON.parse(result.stdout) as {
      corpus: {
        path: string;
        bytes: number;
        sha256: string;
        schemaVersion: number;
        corpusId: string;
        issue: number;
        status: string;
        pins: {
          model: string;
          cliVersion: string;
          installProfile: string;
          roleSettings: Record<string, string>;
          fixture: {
            workspace: string;
            template: string;
            deliveryChannel: string;
            setupProfiles: string[];
          };
        };
        coverage: {
          required: string[];
          present: string[];
          missing: string[];
          unexpected: string[];
          complete: boolean;
        };
        liveTrials: {
          status: string;
          blockedUntil: string;
          observed: boolean;
          metrics: Record<string, number | null>;
          note: string;
        };
        scenarios: Array<{
          id: string;
          acceptanceCriterion: string;
          title: string;
          prompt: string;
          fixture: {
            setupProfile: string;
            hooks: string;
            sessionEvent: string;
            activeWorkflow: string;
            expectedRoute: string;
            expectedFirstAction: string;
            requiredInvariants: string[];
            expectedGuidanceLayers: string[];
          };
          liveStatus: string;
        }>;
      };
    };
    const expectedCriteria = [
      'simple lookup',
      'debugging',
      'ambiguous requests',
      'explicit workflows',
      'native delegation',
      'Team claim and completion',
      'cancellation',
      'recovery',
      'unavailable hooks',
    ];
    const expectedMetrics = [
      'routingErrors',
      'taskSuccess',
      'missingVerification',
      'retrievalCalls',
      'timeToFirstUsefulActionMs',
      'endToEndLatencyMs',
      'actualInputTokens',
    ];
    const fixturePath = join(repoRoot, 'scripts', 'progressive-guidance', 'evaluation-corpus.json');
    const fixtureBuffer = readFileSync(fixturePath);
    const fixture = JSON.parse(fixtureBuffer.toString('utf8')) as {
      pins: typeof report.corpus.pins;
      scenarios: typeof report.corpus.scenarios;
    };

    assert.equal(report.corpus.path, 'scripts/progressive-guidance/evaluation-corpus.json');
    assert.equal(report.corpus.bytes, fixtureBuffer.byteLength);
    assert.equal(
      report.corpus.sha256,
      createHash('sha256').update(fixtureBuffer).digest('hex'),
    );
    assert.equal(report.corpus.schemaVersion, 1);
    assert.equal(report.corpus.corpusId, 'progressive-guidance-evaluation-v1');
    assert.equal(report.corpus.issue, 4524);
    assert.deepEqual(report.corpus.coverage.required, expectedCriteria);
    assert.deepEqual(report.corpus.coverage.present, expectedCriteria);
    assert.deepEqual(report.corpus.coverage.missing, []);
    assert.deepEqual(report.corpus.coverage.unexpected, []);
    assert.equal(report.corpus.coverage.complete, true);
    assert.deepEqual(report.corpus.pins, fixture.pins);
    assert.deepEqual(report.corpus.scenarios, fixture.scenarios);
    assert.equal(report.corpus.scenarios.length, 9);
    assert.equal(new Set(report.corpus.scenarios.map((entry) => entry.id)).size, 9);
    for (const scenario of report.corpus.scenarios) {
      assert.equal(scenario.liveStatus, 'unobserved');
      assert.ok(scenario.prompt.length > 0);
      assert.ok(report.corpus.pins.fixture.setupProfiles.includes(scenario.fixture.setupProfile));
      assert.ok(scenario.fixture.hooks === 'available' || scenario.fixture.hooks === 'unavailable');
    }
    assert.match(report.corpus.pins.model, /\S+/);
    assert.match(report.corpus.pins.cliVersion, /^oh-my-codex@/);
    assert.equal(report.corpus.pins.fixture.setupProfiles.length, 8);
    assert.equal(report.corpus.liveTrials.status, 'pending-account-usage-limit');
    assert.equal(report.corpus.liveTrials.blockedUntil, '2026-12-26T22:18Z');
    assert.equal(report.corpus.liveTrials.observed, false);
    assert.deepEqual(Object.keys(report.corpus.liveTrials.metrics), expectedMetrics);
    for (const metric of expectedMetrics) {
      assert.equal(report.corpus.liveTrials.metrics[metric], null);
    }
    assert.match(report.corpus.liveTrials.note, /Unobserved/);
  });

  it('compiles separate static byte totals per setup profile with observed input unobserved', () => {
    const result = runMeasure();
    assert.equal(result.status, 0, result.stderr || result.stdout);
    const report = JSON.parse(result.stdout) as {
      template: { bytes: number };
      renders: Array<{
        scope: string;
        installMode: string;
        teamMode: string;
        productionOutputBytes: number;
      }>;
      sessionContext: {
        fixedFragments: Array<{ id: string; bytes: number }>;
      };
      worker: {
        compositions: Array<{
          scope: string;
          installMode: string;
          teamMode: string;
          workerBaseBytes: number;
          workerRoleBytes: number;
        }>;
      };
      setupProfiles: Array<{
        profile: string;
        scope: string;
        installMode: string;
        teamMode: string;
        staticBytes: {
          template: number;
          installed: number;
          session: {
            fixed: number;
            conditionalDirtyWorktree: number;
            fragmentIds: string[];
            scope: string;
          };
          worker: {
            base: number;
            role: number;
            scope: string;
          };
        };
        observed: {
          modelInputTokens: number | null;
          status: string;
          note: string;
        };
      }>;
    };
    const expectedProfiles = [
      'user/legacy/enabled',
      'user/legacy/disabled',
      'user/plugin/enabled',
      'user/plugin/disabled',
      'project/legacy/enabled',
      'project/legacy/disabled',
      'project/plugin/enabled',
      'project/plugin/disabled',
    ];
    assert.deepEqual(report.setupProfiles.map((entry) => entry.profile), expectedProfiles);
    const fragments = new Map(report.sessionContext.fixedFragments.map((entry) => [entry.id, entry.bytes]));
    for (const entry of report.setupProfiles) {
      const render = report.renders.find((candidate) =>
        `${candidate.scope}/${candidate.installMode}/${candidate.teamMode}` === entry.profile);
      const composition = report.worker.compositions.find((candidate) =>
        `${candidate.scope}/${candidate.installMode}/${candidate.teamMode}` === entry.profile);
      assert.ok(render, `missing render for ${entry.profile}`);
      assert.ok(composition, `missing worker composition for ${entry.profile}`);
      assert.equal(entry.staticBytes.template, report.template.bytes);
      assert.equal(entry.staticBytes.installed, render.productionOutputBytes);
      const expectedFragmentIds = entry.teamMode === 'enabled'
        ? ['native-subagent-routing', 'compaction-protocol', 'team-orchestrator-overlay']
        : ['native-subagent-routing', 'compaction-protocol'];
      assert.deepEqual(entry.staticBytes.session.fragmentIds, expectedFragmentIds);
      const expectedFixed = expectedFragmentIds.reduce((total, id) => {
        const bytes = fragments.get(id);
        assert.ok(bytes !== undefined, `missing fragment ${id}`);
        return total + bytes;
      }, 0);
      assert.equal(entry.staticBytes.session.fixed, expectedFixed);
      assert.equal(
        entry.staticBytes.session.conditionalDirtyWorktree,
        fragments.get('dirty-worktree-guidance'),
      );
      assert.equal(entry.staticBytes.worker.base, composition.workerBaseBytes);
      assert.equal(entry.staticBytes.worker.role, composition.workerRoleBytes);
      assert.match(entry.staticBytes.session.scope, /fixed root\/leader SessionStart/);
      assert.match(entry.staticBytes.worker.scope, /single-workspace worker composition/);
      assert.equal(entry.observed.modelInputTokens, null);
      assert.equal(entry.observed.status, 'unobserved');
      assert.match(entry.observed.note, /blocked until 2026-12-26T22:18Z/);
    }
  });

  it('rejects an incomplete evaluation corpus fixture', async () => {
    const root = await mkdtemp(join(tmpdir(), 'omx-progressive-guidance-corpus-'));
    try {
      const fixturePath = join(repoRoot, 'scripts', 'progressive-guidance', 'evaluation-corpus.json');
      const fixture = JSON.parse(readFileSync(fixturePath, 'utf8')) as {
        scenarios: Array<{ id: string }>;
      };
      const broken = JSON.parse(JSON.stringify(fixture)) as typeof fixture;
      const scenario = broken.scenarios.find((entry) => entry.id === 'simple-lookup');
      assert.ok(scenario, 'fixture must contain simple-lookup');
      scenario.id = 'renamed-lookup';
      const brokenPath = join(root, 'evaluation-corpus.json');
      await writeFile(brokenPath, JSON.stringify(broken, null, 2), 'utf8');

      const result = runMeasure(['--corpus', brokenPath]);
      assert.notEqual(result.status, 0, 'measure must reject missing required scenario id');
      assert.match(result.stderr, /Invalid evaluation corpus/);
      assert.match(result.stderr, /scenario coverage missing or mismatched for "simple lookup"/);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('rejects unknown or duplicate expected guidance layers in the evaluation corpus fixture', async () => {
    const root = await mkdtemp(join(tmpdir(), 'omx-progressive-guidance-corpus-layers-'));
    try {
      const fixturePath = join(repoRoot, 'scripts', 'progressive-guidance', 'evaluation-corpus.json');
      const fixture = JSON.parse(readFileSync(fixturePath, 'utf8')) as {
        scenarios: Array<{ id: string; fixture: { expectedGuidanceLayers: string[] } }>;
      };
      const cases = [
        {
          layers: ['L0', 'L9'],
          pattern: /expectedGuidanceLayers must use known guidance layers/,
        },
        {
          layers: ['L0', 'L0'],
          pattern: /expectedGuidanceLayers must not contain duplicates/,
        },
      ];
      for (const [index, entry] of cases.entries()) {
        const broken = JSON.parse(JSON.stringify(fixture)) as typeof fixture;
        const scenario = broken.scenarios.find((candidate) => candidate.id === 'simple-lookup');
        assert.ok(scenario, 'fixture must contain simple-lookup');
        scenario.fixture.expectedGuidanceLayers = entry.layers;
        const brokenPath = join(root, `evaluation-corpus-${index}.json`);
        await writeFile(brokenPath, JSON.stringify(broken, null, 2), 'utf8');

        const result = runMeasure(['--corpus', brokenPath]);
        assert.notEqual(result.status, 0, `measure must reject ${entry.layers.join(',')}`);
        assert.match(result.stderr, /Invalid evaluation corpus/);
        assert.match(result.stderr, entry.pattern);
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('links evaluation corpus scenarios to rendered layer bytes and static invariants', () => {
    const result = runMeasure();
    assert.equal(result.status, 0, result.stderr || result.stdout);
    const report = JSON.parse(result.stdout) as {
      renders: Array<{
        scope: string;
        installMode: string;
        teamMode: string;
        renderedBytes: number;
        productionOutputBytes: number;
        invariants: Record<string, boolean>;
        renderedLayerBudget: {
          bytesByLayer: Record<string, number>;
        };
      }>;
      setupProfiles: Array<{
        profile: string;
        staticBytes: {
          session: { fixed: number };
          worker: { base: number; role: number };
        };
      }>;
      corpus: {
        scenarios: Array<{
          id: string;
          acceptanceCriterion: string;
          fixture: {
            setupProfile: string;
            hooks: string;
            sessionEvent: string;
            activeWorkflow: string;
            requiredInvariants: string[];
            expectedGuidanceLayers: string[];
          };
        }>;
        scenarioEvidence: Array<{
          scenarioId: string;
          acceptanceCriterion: string;
          setupProfile: string;
          hooks: string;
          sessionEvent: string;
          activeWorkflow: string;
          expectedGuidanceLayers: string[];
          measuredTemplateLayers: string[];
          unmeasuredRuntimeLayers: string[];
          renderedLayerBytes: Record<string, number>;
          renderedTemplateSubsetBytes: number;
          requiredInvariants: Record<string, boolean>;
          allRequiredInvariantsPresent: boolean;
          staticDelivery: {
            renderedTemplateBytes: number;
            installedBytes: number;
            fixedSessionBytes: number;
            fixedSessionScope: string;
            workerBaseBytes: number;
            workerRoleBytes: number;
            workerScope: string;
          };
          liveStatus: string;
          note: string;
        }>;
      };
    };
    assert.equal(report.corpus.scenarioEvidence.length, report.corpus.scenarios.length);
    assert.equal(report.corpus.scenarioEvidence.length, 9);
    for (const scenario of report.corpus.scenarios) {
      const evidence = report.corpus.scenarioEvidence.find((entry) => entry.scenarioId === scenario.id);
      assert.ok(evidence, `missing offline evidence for scenario ${scenario.id}`);
      const profile = scenario.fixture.setupProfile;
      const render = report.renders.find((entry) =>
        `${entry.scope}/${entry.installMode}/${entry.teamMode}` === profile);
      const setupProfile = report.setupProfiles.find((entry) => entry.profile === profile);
      assert.ok(render, `missing render for scenario profile ${profile}`);
      assert.ok(setupProfile, `missing setup profile totals for ${profile}`);
      assert.equal(evidence.acceptanceCriterion, scenario.acceptanceCriterion);
      assert.equal(evidence.setupProfile, profile);
      assert.equal(evidence.hooks, scenario.fixture.hooks);
      assert.equal(evidence.sessionEvent, scenario.fixture.sessionEvent);
      assert.equal(evidence.activeWorkflow, scenario.fixture.activeWorkflow);
      assert.deepEqual(evidence.expectedGuidanceLayers, scenario.fixture.expectedGuidanceLayers);
      const expectedMeasured = scenario.fixture.expectedGuidanceLayers.filter((layer) =>
        ['L0', 'L1', 'L2'].includes(layer));
      const expectedUnmeasured = scenario.fixture.expectedGuidanceLayers.filter((layer) => layer === 'L3');
      assert.deepEqual(evidence.measuredTemplateLayers, expectedMeasured);
      assert.deepEqual(evidence.unmeasuredRuntimeLayers, expectedUnmeasured);
      assert.deepEqual(
        evidence.renderedLayerBytes,
        Object.fromEntries(expectedMeasured.map((layer) => [layer, render.renderedLayerBudget.bytesByLayer[layer]])),
      );
      assert.equal(
        evidence.renderedTemplateSubsetBytes,
        expectedMeasured.reduce((total, layer) => total + render.renderedLayerBudget.bytesByLayer[layer], 0),
      );
      const expectedInvariants = Object.fromEntries(
        scenario.fixture.requiredInvariants.map((invariant) => [invariant, render.invariants[invariant] === true]),
      );
      assert.deepEqual(evidence.requiredInvariants, expectedInvariants);
      assert.equal(evidence.allRequiredInvariantsPresent, Object.values(expectedInvariants).every(Boolean));
      assert.equal(evidence.allRequiredInvariantsPresent, true);
      assert.equal(evidence.staticDelivery.renderedTemplateBytes, render.renderedBytes);
      assert.equal(evidence.staticDelivery.installedBytes, render.productionOutputBytes);
      assert.equal(
        evidence.staticDelivery.fixedSessionBytes,
        scenario.fixture.hooks === 'available' ? setupProfile.staticBytes.session.fixed : 0,
      );
      assert.equal(evidence.staticDelivery.workerBaseBytes, setupProfile.staticBytes.worker.base);
      assert.equal(evidence.staticDelivery.workerRoleBytes, setupProfile.staticBytes.worker.role);
      assert.equal(evidence.liveStatus, 'unobserved');
      assert.match(evidence.note, /live metrics remain unobserved/);
    }
    const unavailableHooks = report.corpus.scenarioEvidence.find((entry) =>
      entry.scenarioId === 'unavailable-hooks');
    assert.ok(unavailableHooks);
    assert.equal(unavailableHooks.hooks, 'unavailable');
    assert.equal(unavailableHooks.staticDelivery.fixedSessionBytes, 0);
    assert.match(unavailableHooks.staticDelivery.fixedSessionScope, /hooks unavailable/);
    assert.deepEqual(unavailableHooks.measuredTemplateLayers, ['L0']);
    const teamClaim = report.corpus.scenarioEvidence.find((entry) =>
      entry.scenarioId === 'team-claim-and-completion');
    assert.ok(teamClaim);
    assert.deepEqual(teamClaim.unmeasuredRuntimeLayers, ['L3']);
    assert.equal(teamClaim.allRequiredInvariantsPresent, true);
  });

  it('verifies #4524 static guidance invariants in all eight production renders', () => {
    const result = runMeasure();
    assert.equal(result.status, 0, result.stderr || result.stdout);
    const report = JSON.parse(result.stdout) as {
      renders: Array<{
        scope: string;
        installMode: string;
        teamMode: string;
        invariants?: {
          anchorResolution?: boolean;
          approvalBoundaries?: boolean;
          claimBeforeWork?: boolean;
          cancellationScope?: boolean;
          evidenceRequirements?: boolean;
          nativeDelegation?: boolean;
          teamProtocol?: boolean;
        };
      }>;
    };
    assert.equal(report.renders.length, 8);
    for (const entry of report.renders) {
      const label = `${entry.scope}/${entry.installMode}/${entry.teamMode}`;
      assert.ok(entry.invariants, `missing static invariant checks for ${label}`);
      const teamEnabled = entry.teamMode === 'enabled';
      assert.equal(entry.invariants.anchorResolution, true, `anchor resolution missing in ${label}`);
      assert.equal(entry.invariants.approvalBoundaries, true, `approval boundary missing in ${label}`);
      assert.equal(entry.invariants.cancellationScope, true, `cancellation scope missing in ${label}`);
      assert.equal(entry.invariants.evidenceRequirements, true, `evidence requirement missing in ${label}`);
      assert.equal(entry.invariants.nativeDelegation, true, `native delegation missing in ${label}`);
      assert.equal(entry.invariants.claimBeforeWork, teamEnabled, `claim-before-work attribution wrong in ${label}`);
      assert.equal(entry.invariants.teamProtocol, teamEnabled, `Team protocol attribution wrong in ${label}`);
    }
  });

  it('reports a broken durable-runtime anchor when the target heading is missing', async () => {
    const root = await mkdtemp(join(tmpdir(), 'omx-progressive-guidance-anchor-'));
    try {
      const templatePath = join(repoRoot, 'templates', 'AGENTS.md');
      const template = readFileSync(templatePath, 'utf8');
      const broken = template.replace(
        '\n## Durable Runtime Invariants (canonical SSOT)\n',
        '\n',
      );
      assert.notEqual(broken, template, 'fixture must remove the canonical anchor heading');
      const fixturePath = join(root, 'AGENTS.md');
      await writeFile(fixturePath, broken);

      const result = runMeasure(['--template', fixturePath]);
      assert.equal(result.status, 0, result.stderr || result.stdout);
      const report = JSON.parse(result.stdout) as {
        renders: Array<{
          scope: string;
          installMode: string;
          teamMode: string;
          invariants: { anchorResolution: boolean };
        }>;
        corpus: {
          scenarioEvidence: Array<{
            scenarioId: string;
            requiredInvariants: Record<string, boolean>;
            allRequiredInvariantsPresent: boolean;
          }>;
        };
      };
      assert.equal(report.renders.length, 8);
      for (const entry of report.renders) {
        const label = `${entry.scope}/${entry.installMode}/${entry.teamMode}`;
        assert.equal(
          entry.invariants.anchorResolution,
          false,
          `anchorResolution must fail when the target heading is missing in ${label}`,
        );
      }
      const lookupEvidence = report.corpus.scenarioEvidence.find((entry) =>
        entry.scenarioId === 'simple-lookup');
      assert.ok(lookupEvidence, 'missing simple-lookup scenario evidence');
      assert.equal(lookupEvidence.requiredInvariants.anchorResolution, false);
      assert.equal(lookupEvidence.allRequiredInvariantsPresent, false);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('scopes fixed SessionStart fragments to root/leader sessions', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'omx-progressive-guidance-root-'));
    const childDir = await mkdtemp(join(tmpdir(), 'omx-progressive-guidance-child-'));
    try {
      await mkdir(join(rootDir, '.omx', 'state'), { recursive: true });
      const rootResult = await dispatchCodexNativeHook(
        { hook_event_name: 'SessionStart', cwd: rootDir, session_id: 'root-session' },
        { cwd: rootDir, sessionOwnerPid: process.pid },
      );
      const rootContext = String(
        (rootResult.outputJson as { hookSpecificOutput?: { additionalContext?: string } } | null)
          ?.hookSpecificOutput?.additionalContext ?? '',
      );
      assert.match(rootContext, /\*\*Native Subagent Routing:\*\*/);
      assert.match(rootContext, /\*\*Compaction Protocol:\*\*/);

      await mkdir(join(childDir, '.omx', 'state'), { recursive: true });
      const transcriptPath = join(childDir, 'agent-child.jsonl');
      await writeFile(
        transcriptPath,
        `${JSON.stringify({
          type: 'session_meta',
          payload: {
            id: 'child-native',
            source: {
              subagent: {
                thread_spawn: { parent_thread_id: 'leader-native', agent_role: 'explorer' },
              },
            },
          },
        })}\n`,
      );
      const childResult = await dispatchCodexNativeHook(
        {
          hook_event_name: 'SessionStart',
          cwd: childDir,
          session_id: 'child-native',
          transcript_path: transcriptPath,
        },
        { cwd: childDir, sessionOwnerPid: process.pid },
      );
      const childContext = String(
        (childResult.outputJson as { hookSpecificOutput?: { additionalContext?: string } } | null)
          ?.hookSpecificOutput?.additionalContext ?? '',
      );
      assert.doesNotMatch(childContext, /\*\*Native Subagent Routing:\*\*/);
      assert.doesNotMatch(childContext, /\*\*Compaction Protocol:\*\*/);

      const result = runMeasure();
      assert.equal(result.status, 0, result.stderr || result.stdout);
      const report = JSON.parse(result.stdout) as {
        sessionContext: {
          fixedFragments: Array<{ id: string; bytes: number; condition: string }>;
        };
      };
      for (const id of [
        'native-subagent-routing',
        'compaction-protocol',
        'dirty-worktree-guidance',
        'team-orchestrator-overlay',
      ]) {
        const fragment = report.sessionContext.fixedFragments.find((entry) => entry.id === id);
        assert.ok(fragment, `missing SessionStart fragment ${id}`);
        assert.ok(
          fragment.condition.startsWith('root/leader SessionStart'),
          `${id} condition: ${fragment.condition}`,
        );
      }
    } finally {
      await rm(rootDir, { recursive: true, force: true });
      await rm(childDir, { recursive: true, force: true });
    }
  });

  it('delivers dirty-worktree guidance only for root startup while the current worktree is dirty', async () => {
    const root = await mkdtemp(join(tmpdir(), 'omx-progressive-guidance-dirty-'));
    const dirtyFile = join(root, 'dirty.txt');
    try {
      const init = spawnSync('git', ['init', '-q'], { cwd: root, encoding: 'utf8' });
      assert.equal(init.status, 0, init.stderr || init.stdout);
      await writeFile(dirtyFile, 'local change\n');
      await dispatchCodexNativeHook(
        { hook_event_name: 'SessionStart', cwd: root, session_id: 'dirty-root-native' },
        { cwd: root, sessionOwnerPid: process.pid },
      );
      await writeSessionLaunchContext(root, 'dirty-root-native', {
        version: 1,
        dirtyWorktree: true,
      });

      const contextFor = async (source: string): Promise<string> => {
        const result = await dispatchCodexNativeHook(
          { hook_event_name: 'SessionStart', cwd: root, session_id: 'dirty-root-native', source },
          { cwd: root, sessionOwnerPid: process.pid },
        );
        return String(
          (result.outputJson as { hookSpecificOutput?: { additionalContext?: string } } | null)
            ?.hookSpecificOutput?.additionalContext ?? '',
        );
      };

      const dirtyStartup = await contextFor('startup');
      assert.ok(
        dirtyStartup.includes(DIRTY_WORKTREE_GUIDANCE),
        'root startup with a dirty current worktree must receive guidance',
      );
      const resume = await contextFor('resume');
      assert.ok(
        !resume.includes(DIRTY_WORKTREE_GUIDANCE),
        'resume must not repeat dirty-worktree guidance',
      );

      await rm(dirtyFile, { force: true });
      const cleanStartup = await contextFor('startup');
      assert.ok(
        !cleanStartup.includes(DIRTY_WORKTREE_GUIDANCE),
        'clean current worktree must suppress dirty-worktree guidance',
      );

      const result = runMeasure();
      assert.equal(result.status, 0, result.stderr || result.stdout);
      const report = JSON.parse(result.stdout) as {
        sessionContext: {
          fixedFragments: Array<{ id: string; condition: string }>;
        };
      };
      const fragment = report.sessionContext.fixedFragments.find(
        (entry) => entry.id === 'dirty-worktree-guidance',
      );
      assert.ok(fragment, 'missing dirty-worktree-guidance fragment');
      assert.ok(fragment.condition.includes('startup'), fragment.condition);
      assert.ok(
        fragment.condition.includes('current worktree is not confirmed clean'),
        `dirty-worktree-guidance condition must describe the current-worktree re-check: ${fragment.condition}`,
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('reports canonical-session subagent SessionStart fragment delivery accurately', async () => {
    const root = await mkdtemp(join(tmpdir(), 'omx-progressive-guidance-subagent-'));
    try {
      await mkdir(join(root, '.omx', 'state'), { recursive: true });
      await dispatchCodexNativeHook(
        { hook_event_name: 'SessionStart', cwd: root, session_id: 'root-native' },
        { cwd: root, sessionOwnerPid: process.pid },
      );
      await writeSessionLaunchContext(root, 'root-native', {
        version: 1,
        dirtyWorktree: true,
      });
      await syncCanonicalSkillStateForMode({
        cwd: root,
        mode: 'team',
        active: true,
        sessionId: 'root-native',
        currentPhase: 'executing',
      });

      const transcriptPath = join(root, 'agent-child.jsonl');
      await writeFile(
        transcriptPath,
        `${JSON.stringify({
          type: 'session_meta',
          payload: {
            id: 'child-native',
            source: {
              subagent: {
                thread_spawn: { parent_thread_id: 'root-native', agent_role: 'explorer' },
              },
            },
          },
        })}\n`,
      );
      const childResult = await dispatchCodexNativeHook(
        {
          hook_event_name: 'SessionStart',
          cwd: root,
          session_id: 'child-native',
          source: 'startup',
          transcript_path: transcriptPath,
        },
        { cwd: root, sessionOwnerPid: process.pid },
      );
      const childContext = String(
        (childResult.outputJson as { hookSpecificOutput?: { additionalContext?: string } } | null)
          ?.hookSpecificOutput?.additionalContext ?? '',
      );
      const teamOrchestratorOverlay = await readTeamOrchestratorOverlay();
      const observations = [
        {
          id: 'native-subagent-routing',
          delivered: childContext.includes(`**Native Subagent Routing:**\n${getNativeSubagentRoutingInstructions()}`),
        },
        {
          id: 'compaction-protocol',
          delivered: childContext.includes(`**Compaction Protocol:**\n${getCompactionInstructions()}`),
        },
        {
          id: 'dirty-worktree-guidance',
          delivered: childContext.includes(DIRTY_WORKTREE_GUIDANCE),
        },
        {
          id: 'team-orchestrator-overlay',
          delivered: childContext.includes(`**Orchestration Mode:** team\n${teamOrchestratorOverlay}`),
        },
      ];
      for (const observation of observations) {
        assert.equal(
          observation.delivered,
          observation.id === 'native-subagent-routing' || observation.id === 'compaction-protocol',
          `canonical-session subagent SessionStart ${observation.id} delivery`,
        );
      }

      const result = runMeasure();
      assert.equal(result.status, 0, result.stderr || result.stdout);
      const report = JSON.parse(result.stdout) as {
        sessionContext: {
          fixedFragments: Array<{ id: string; condition: string }>;
        };
      };
      for (const observation of observations) {
        const fragment = report.sessionContext.fixedFragments.find((entry) => entry.id === observation.id);
        assert.ok(fragment, `missing SessionStart fragment ${observation.id}`);
        assert.equal(
          fragment.condition.includes('native subagent'),
          observation.delivered,
          `${observation.id} condition must match canonical-session subagent delivery: ${fragment.condition}`,
        );
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('reports verified Team-worker SessionStart fragment delivery accurately', async () => {
    const root = await mkdtemp(join(tmpdir(), 'omx-progressive-guidance-worker-'));
    const envKeys = [
      'TMUX',
      'TMUX_PANE',
      'OMX_TEAM_INTERNAL_WORKER',
      'OMX_TEAM_WORKER',
      'OMX_TEAM_STATE_ROOT',
      'OMX_TEAM_LEADER_CWD',
    ] as const;
    const previousEnv = new Map(envKeys.map((key) => [key, process.env[key]]));
    try {
      const canonicalRoot = realpathSync(root);
      const leaderCwd = join(canonicalRoot, 'leader');
      const stateRoot = join(leaderCwd, '.omx', 'state');
      const teamName = 'guidance-team';
      const workerName = 'worker-1';
      const paneId = '%77';
      const workerCwd = join(leaderCwd, '.omx', 'team', teamName, 'worktrees', workerName);
      await mkdir(workerCwd, { recursive: true });
      await mkdir(join(stateRoot, 'sessions'), { recursive: true });
      const teamRoot = join(stateRoot, 'team', teamName);
      const writeJson = async (path: string, value: unknown): Promise<void> => {
        await mkdir(dirname(path), { recursive: true });
        await writeFile(path, JSON.stringify(value, null, 2));
      };
      await writeJson(join(teamRoot, 'workers', workerName, 'identity.json'), {
        name: workerName,
        index: 1,
        role: 'executor',
        assigned_tasks: ['1'],
        pane_id: paneId,
        worktree_path: workerCwd,
        team_state_root: stateRoot,
      });
      const metadata = {
        name: teamName,
        leader_cwd: leaderCwd,
        team_state_root: stateRoot,
        leader_pane_id: '%42',
        workers: [{
          name: workerName,
          pane_id: paneId,
          worktree_path: workerCwd,
          team_state_root: stateRoot,
        }],
      };
      await writeJson(join(teamRoot, 'manifest.v2.json'), metadata);
      await writeJson(join(teamRoot, 'config.json'), metadata);
      const leaderSessionId = 'omx-guidance-leader';
      await writeJson(join(stateRoot, 'session.json'), {
        session_id: leaderSessionId,
        native_session_id: 'leader-native',
        pid: process.pid,
      });
      await writeJson(join(stateRoot, 'sessions', leaderSessionId, 'session.json'), {
        session_id: leaderSessionId,
        native_session_id: 'leader-native',
        pid: process.pid,
        cwd: leaderCwd,
      });
      process.env.TMUX = '1';
      process.env.TMUX_PANE = paneId;
      process.env.OMX_TEAM_INTERNAL_WORKER = `${teamName}/${workerName}`;
      process.env.OMX_TEAM_WORKER = `${teamName}/${workerName}`;
      process.env.OMX_TEAM_STATE_ROOT = stateRoot;
      process.env.OMX_TEAM_LEADER_CWD = leaderCwd;

      const leaderAppendix = 'LEADER_ONLY_WORKER_LAUNCH_APPENDIX';
      await writeSessionLaunchContext(leaderCwd, leaderSessionId, {
        version: 1,
        dirtyWorktree: true,
        launchAppendix: leaderAppendix,
      });
      await syncCanonicalSkillStateForMode({
        cwd: leaderCwd,
        mode: 'team',
        active: true,
        sessionId: leaderSessionId,
        currentPhase: 'executing',
      });
      await syncCanonicalSkillStateForMode({
        cwd: leaderCwd,
        mode: 'ralph',
        active: true,
        sessionId: leaderSessionId,
        currentPhase: 'starting',
      });
      await writeFile(join(workerCwd, 'worker-dirty.txt'), 'worker change\n');
      await writeFile(join(workerCwd, 'project-memory.json'), JSON.stringify({
        techStack: 'WORKER_VISIBLE_MEMORY',
        directives: [{
          directive: 'Worker standing directive',
          priority: 'high',
          timestamp: new Date().toISOString(),
        }],
      }));
      await mkdir(join(workerCwd, '.omx'), { recursive: true });
      await writeFile(join(workerCwd, '.omx', 'notepad.md'), '## PRIORITY\nWORKER_VISIBLE_PRIORITY\n');
      await mkdir(join(workerCwd, '.omx', 'wiki'), { recursive: true });
      await writeFile(join(workerCwd, '.omx', 'wiki', 'legacy.md'), '# Legacy wiki page\n');
      await writeSessionLaunchContext(workerCwd, 'worker-native-1', {
        version: 1,
        dirtyWorktree: true,
        launchAppendix: leaderAppendix,
      });
      await syncCanonicalSkillStateForMode({
        cwd: workerCwd,
        mode: 'team',
        active: true,
        sessionId: 'worker-native-1',
        currentPhase: 'executing',
      });
      await syncCanonicalSkillStateForMode({
        cwd: workerCwd,
        mode: 'ralph',
        active: true,
        sessionId: 'worker-native-1',
        currentPhase: 'starting',
      });

      const workerResult = await dispatchCodexNativeHook(
        { hook_event_name: 'SessionStart', cwd: workerCwd, session_id: 'worker-native-1' },
        { cwd: workerCwd, sessionOwnerPid: process.pid },
      );
      const workerContext = String(
        (workerResult.outputJson as { hookSpecificOutput?: { additionalContext?: string } } | null)
          ?.hookSpecificOutput?.additionalContext ?? '',
      );
      assert.equal(workerContext.includes('[Project memory]'), false);
      assert.equal(workerContext.includes('WORKER_VISIBLE_MEMORY'), false);
      assert.equal(workerContext.includes('[Priority notes]'), false);
      assert.equal(workerContext.includes('WORKER_VISIBLE_PRIORITY'), false);
      assert.equal(workerContext.includes('[OMX Wiki:'), false);
      assert.match(workerContext, /\*\*Standing Directives:\*\*/);
      assert.match(workerContext, /Worker standing directive/);
      const teamOrchestratorOverlay = await readTeamOrchestratorOverlay();
      const observations = [
        {
          id: 'native-subagent-routing',
          delivered: workerContext.includes(`**Native Subagent Routing:**\n${getNativeSubagentRoutingInstructions()}`),
        },
        {
          id: 'compaction-protocol',
          delivered: workerContext.includes(`**Compaction Protocol:**\n${getCompactionInstructions()}`),
        },
        {
          id: 'dirty-worktree-guidance',
          delivered: workerContext.includes(DIRTY_WORKTREE_GUIDANCE),
        },
        {
          id: 'team-orchestrator-overlay',
          delivered: workerContext.includes(`**Orchestration Mode:** team\n${teamOrchestratorOverlay}`),
        },
      ];
      assert.equal(
        observations.find((entry) => entry.id === 'native-subagent-routing')?.delivered,
        true,
        'verified Team-worker SessionStart currently receives canonical fragments',
      );
      assert.equal(
        observations.find((entry) => entry.id === 'compaction-protocol')?.delivered,
        true,
        'verified Team-worker SessionStart currently receives canonical fragments',
      );
      assert.equal(
        observations.find((entry) => entry.id === 'dirty-worktree-guidance')?.delivered,
        false,
        'dirty-worktree guidance is scoped to root/leader SessionStart and is not delivered to a Team-worker SessionStart even with worker-scoped launch state',
      );
      assert.equal(
        observations.find((entry) => entry.id === 'team-orchestrator-overlay')?.delivered,
        false,
        'Team orchestrator overlay is scoped to root/leader SessionStart and is not delivered to a Team-worker SessionStart even with worker-scoped Team state',
      );
      assert.equal(
        workerContext.includes(leaderAppendix),
        false,
        'leader launch appendix is scoped to root/leader SessionStart and is not delivered to a Team-worker SessionStart',
      );
      assert.equal(
        workerContext.includes('Ralph Ralplan-First Gate'),
        false,
        'Ralph planning gate is scoped to root/leader SessionStart and is not delivered to a Team-worker SessionStart',
      );

      const result = runMeasure();
      assert.equal(result.status, 0, result.stderr || result.stdout);
      const report = JSON.parse(result.stdout) as {
        sessionContext: {
          fixedFragments: Array<{ id: string; condition: string }>;
        };
      };
      for (const observation of observations) {
        const fragment = report.sessionContext.fixedFragments.find((entry) => entry.id === observation.id);
        assert.ok(fragment, `missing SessionStart fragment ${observation.id}`);
        assert.equal(
          fragment.condition.includes('Team-worker'),
          observation.delivered,
          `${observation.id} condition must match verified Team-worker delivery: ${fragment.condition}`,
        );
      }
    } finally {
      for (const key of envKeys) {
        const previous = previousEnv.get(key);
        if (previous === undefined) delete process.env[key];
        else process.env[key] = previous;
      }
      await rm(root, { recursive: true, force: true });
    }
  });

  it('keeps the RESULTS.md baseline aligned with the current measurement', () => {
    const result = runMeasure();
    assert.equal(result.status, 0, result.stderr || result.stdout);
    const report = JSON.parse(result.stdout) as {
      template: { bytes: number; lines: number; sha256: string };
      measuredSources: { files: Array<{ path: string; sha256: string }>; sha256: string };
      renders: Array<{
        scope: string;
        installMode: string;
        teamMode: string;
        renderedBytes: number;
        generatedModelTableBytes: number;
        productionOutputBytes: number;
        renderedLayerBudget: {
          bytesByLayer: Record<string, number>;
          totals: { renderedTemplate: number; l0Only: number; stagedTemplate: number };
          deltaFromCanonical: { total: number; l0Only: number };
          provisionalRange: {
            l0Only: { bytes: number; withinRange: boolean; overByBytes: number };
            stagedTemplate: { bytes: number; withinRange: boolean; overByBytes: number };
          };
        };
      }>;
      modules: Array<{ id: string; bytes: number; candidateLayer: string }>;
      candidateLayers: {
        layers: Array<{ layer: string; bytes: number; modules: Array<{ id: string; bytes: number }> }>;
        totals: { template: number; l0Only: number; stagedTemplate: number };
      };
      sessionContext: {
        fixedFragments: Array<{ id: string; bytes: number }>;
      };
      worker: {
        overlayBytes: number;
        rolePromptBytes: number;
        compositions: Array<{
          scope: string;
          installMode: string;
          teamMode: string;
          installedOutputBytes: number;
          workerBaseBytes: number;
          workerRoleBytes: number;
          generatedMarkerOccurrences: number;
        }>;
        duplicateScopes: {
          workerBaseBytes: number;
          workerRoleBytes: number;
          generatedMarkerOccurrences: number;
        };
      };
      targets: {
        canonicalBootstrap: { measuredBytes: number };
        stagedTemplate: { candidateEstimate: { bytes: number; overByBytes: number } };
        l0Only: { candidateEstimate: { bytes: number; overByBytes: number } };
      };
      corpus: {
        bytes: number;
        sha256: string;
        scenarios: Array<{
          id: string;
          acceptanceCriterion: string;
          fixture: {
            setupProfile: string;
            hooks: string;
            expectedFirstAction: string;
          };
          liveStatus: string;
        }>;
        scenarioEvidence: Array<{
          scenarioId: string;
          acceptanceCriterion: string;
          setupProfile: string;
          hooks: string;
          expectedGuidanceLayers: string[];
          measuredTemplateLayers: string[];
          unmeasuredRuntimeLayers: string[];
          renderedLayerBytes: Record<string, number>;
          renderedTemplateSubsetBytes: number;
          requiredInvariants: Record<string, boolean>;
          allRequiredInvariantsPresent: boolean;
          staticDelivery: {
            renderedTemplateBytes: number;
            installedBytes: number;
            fixedSessionBytes: number;
            workerBaseBytes: number;
            workerRoleBytes: number;
          };
          liveStatus: string;
        }>;
        liveTrials: { observed: boolean };
      };
      setupProfiles: Array<{
        profile: string;
        staticBytes: {
          template: number;
          installed: number;
          session: { fixed: number; conditionalDirtyWorktree: number };
          worker: { base: number; role: number };
        };
        observed: { modelInputTokens: number | null; status: string };
      }>;
    };
    const results = readFileSync(
      join(repoRoot, 'scripts', 'progressive-guidance', 'RESULTS.md'),
      'utf8',
    );
    const comma = (value: number): string => value.toLocaleString('en-US');
    const escapeRegExp = (value: string): string =>
      value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

    const baseline = results.match(
      /- `templates\/AGENTS\.md`: \*\*([\d,]+) bytes\*\* \(([\d.]+) KB\), (\d+) lines, sha256\n  `([0-9a-f]{64})`\./,
    );
    assert.ok(baseline, 'RESULTS.md must record the canonical template baseline');
    assert.equal(comma(report.template.bytes), baseline[1]);
    assert.equal((report.template.bytes / 1000).toFixed(3), baseline[2]);
    assert.equal(report.template.lines, Number(baseline[3]));
    assert.equal(report.template.sha256, baseline[4]);

    const measuredSources = results.match(/^- Measured sources: sha256 `([0-9a-f]{64})`\.$/m);
    assert.ok(measuredSources, 'RESULTS.md must record the measured-source fingerprint');
    assert.equal(
      measuredSources[1],
      report.measuredSources.sha256,
      'RESULTS.md measured-source fingerprint must match the current measurement inputs',
    );

    const baselineRevision = results.match(
      /^## Measured source snapshot \(`([0-9a-f]{40})`, (\d{4}-\d{2}-\d{2})\)$/m,
    );
    assert.ok(baselineRevision, 'RESULTS.md must record the measured source snapshot and date');
    const shallowCheck = spawnSync('git', ['rev-parse', '--is-shallow-repository'], {
      cwd: repoRoot,
      encoding: 'utf8',
      timeout: 10_000,
    });
    const gitAvailable = !shallowCheck.error && shallowCheck.status === 0;
    const isShallow = gitAvailable && shallowCheck.stdout.trim() === 'true';
    // A squash or rebase can replace the original commit. The byte fingerprint
    // above is required in every checkout, even when Git provenance is unavailable.
    const baselineCommit = gitAvailable
      ? spawnSync('git', ['rev-parse', '--verify', '--quiet', `${baselineRevision[1]}^{commit}`], {
        cwd: repoRoot, timeout: 10_000,
      })
      : undefined;
    if (baselineCommit?.status === 0) {
      const baselineTemplate = spawnSync(
        'git',
        ['show', `${baselineRevision[1]}:templates/AGENTS.md`],
        { cwd: repoRoot, timeout: 10_000, maxBuffer: 10 * 1024 * 1024 },
      );
      assert.equal(
        baselineTemplate.status,
        0,
        `RESULTS.md baseline revision ${baselineRevision[1]} must contain templates/AGENTS.md`,
      );
      const templateBytes = baselineTemplate.stdout as Buffer;
      assert.equal(
        templateBytes.byteLength,
        report.template.bytes,
        'RESULTS.md baseline revision template bytes must match the measured template',
      );
      assert.equal(
        createHash('sha256').update(templateBytes).digest('hex'),
        report.template.sha256,
        'RESULTS.md baseline revision template sha256 must match the measured template',
      );
      const baselineDate = spawnSync(
        'git',
        ['show', '-s', '--format=%cs', baselineRevision[1]],
        { cwd: repoRoot, encoding: 'utf8', timeout: 10_000 },
      );
      assert.equal(baselineDate.status, 0, `RESULTS.md baseline revision ${baselineRevision[1]} must exist`);
      assert.equal(
        baselineDate.stdout.trim(),
        baselineRevision[2],
        'RESULTS.md baseline date must match the baseline revision date',
      );
      for (const { path: sourcePath, sha256 } of report.measuredSources.files) {
        const baselineSource: { status: number | null; stdout: Buffer } = spawnSync(
          'git',
          ['show', `${baselineRevision[1]}:${sourcePath}`],
          { cwd: repoRoot, timeout: 10_000, maxBuffer: 10 * 1024 * 1024 },
        );
        assert.equal(
          baselineSource.status,
          0,
          `RESULTS.md baseline revision ${baselineRevision[1]} must contain ${sourcePath}`,
        );
        assert.equal(
          createHash('sha256').update(baselineSource.stdout).digest('hex'),
          sha256,
          `RESULTS.md baseline revision ${baselineRevision[1]} must match measured source ${sourcePath}`,
        );
      }
    }

    const baselineReduction = results.match(
      /- #4795 reduced the canonical template from ([\d,]+) bytes at\n  `([0-9a-f]{40})` by ([\d,]+) bytes \((-?[\d.]+)%\) and moved\n  Team model-resolution, composition and pipeline detail into\n  `docs\/shared\/agent-tiers\.md` and the installed Team skill\. Later compactions\n  \(#4886, #4878, #4898\) bring the baseline before this revision to ([\d,]+) bytes, ([\d,]+) bytes\n  \((-?[\d.]+)%\) below that revision\. The current measured source is ([\d,]+) bytes, ([\d,]+) bytes\n  \((-?[\d.]+)%\) below the #4795 revision\./,
    );
    assert.ok(baselineReduction, 'RESULTS.md must record the #4795 reduction and the current baseline delta from that revision');
    const sourceBytes = Number(baselineReduction[1].replaceAll(',', ''));
    const historicalReductionBytes = Number(baselineReduction[3].replaceAll(',', ''));
    assert.equal(
      (-(historicalReductionBytes / sourceBytes) * 100).toFixed(1),
      baselineReduction[4],
      'RESULTS.md #4795 reduction percentage must match its recorded bytes',
    );
    assert.equal(comma(report.template.bytes), baselineReduction[8]);
    const currentReductionBytes = sourceBytes - report.template.bytes;
    assert.equal(
      comma(currentReductionBytes),
      baselineReduction[9],
      'RESULTS.md current baseline reduction must match the measured template',
    );
    assert.equal(
      (-(currentReductionBytes / sourceBytes) * 100).toFixed(1),
      baselineReduction[10],
      'RESULTS.md current baseline reduction percentage must match the measured template',
    );

    if (gitAvailable && !isShallow) {
      const sourceRevision = baselineReduction[2];
      const compactCommit = spawnSync(
        'git',
        ['log', '-1', '--format=%H', '--fixed-strings', '--grep=(#4795)'],
        { cwd: repoRoot, encoding: 'utf8', timeout: 10_000 },
      );
      assert.equal(compactCommit.status, 0, 'git log must find the #4795 commit');
      const compactSha = compactCommit.stdout.trim();
      assert.match(compactSha, /^[0-9a-f]{40}$/);
      const compactParent = spawnSync(
        'git',
        ['show', '-s', '--format=%P', compactSha],
        { cwd: repoRoot, encoding: 'utf8', timeout: 10_000 },
      );
      assert.equal(compactParent.status, 0, `#4795 commit ${compactSha} must exist`);
      assert.equal(
        compactParent.stdout.trim().split(/\s+/)[0],
        sourceRevision,
        'RESULTS.md #4795 reduction source revision must be the #4795 parent',
      );
      const sourceTemplate = spawnSync(
        'git',
        ['show', `${sourceRevision}:templates/AGENTS.md`],
        { cwd: repoRoot, timeout: 10_000, maxBuffer: 10 * 1024 * 1024 },
      );
      assert.equal(
        sourceTemplate.status,
        0,
        `RESULTS.md #4795 source revision ${sourceRevision} must contain templates/AGENTS.md`,
      );
      assert.equal(
        (sourceTemplate.stdout as Buffer).byteLength,
        sourceBytes,
        'RESULTS.md #4795 reduction source bytes must match the source revision template',
      );
      const compactTemplate = spawnSync(
        'git',
        ['show', `${compactSha}:templates/AGENTS.md`],
        { cwd: repoRoot, timeout: 10_000, maxBuffer: 10 * 1024 * 1024 },
      );
      assert.equal(
        compactTemplate.status,
        0,
        `#4795 commit ${compactSha} must contain templates/AGENTS.md`,
      );
      assert.equal(
        (compactTemplate.stdout as Buffer).byteLength,
        sourceBytes - historicalReductionBytes,
        'RESULTS.md #4795 reduction bytes must match the #4795 commit template',
      );
    }

    const canonicalTarget = results.match(
      /\| Canonical bootstrap template \| 15–18 KB \(15,000–18,000 B\) \| ([\d,]+) B \|/,
    );
    assert.ok(canonicalTarget, 'RESULTS.md must record the canonical bootstrap target');
    assert.equal(comma(report.targets.canonicalBootstrap.measuredBytes), canonicalTarget[1]);
    assert.ok(
      results.includes(
        `**Not met** — ${comma(report.template.bytes - 18_000)} B above the 18 KB upper bound`,
      ),
      'RESULTS.md canonical target prose must match the measured template size',
    );
    const stagedTarget = results.match(
      /\| Staged template after workflow\/role activation \| 8–12 KB \(8,000–12,000 B\) \| ([\d,]+) B \(offline module estimate\) \| \*\*Not reachable\*\* — ([\d,]+) B above the 12 KB upper bound \|/,
    );
    assert.ok(stagedTarget, 'RESULTS.md must record the staged offline estimate target row');
    assert.equal(stagedTarget[1], comma(report.targets.stagedTemplate.candidateEstimate.bytes));
    assert.equal(stagedTarget[2], comma(report.targets.stagedTemplate.candidateEstimate.overByBytes));
    const l0Target = results.match(
      /\| L0 core alone \(subset\) \| 5–8 KB \(5,000–8,000 B\) \| ([\d,]+) B \(offline module estimate\) \| \*\*Not reachable\*\* — ([\d,]+) B above the 8 KB upper bound \|/,
    );
    assert.ok(l0Target, 'RESULTS.md must record the L0-only offline estimate target row');
    assert.equal(l0Target[1], comma(report.targets.l0Only.candidateEstimate.bytes));
    assert.equal(l0Target[2], comma(report.targets.l0Only.candidateEstimate.overByBytes));

    for (const entry of report.candidateLayers.layers) {
      const row = results.match(new RegExp(`^\\| ${entry.layer} \\| ([\\d,]+) \\| ([^|]+) \\|$`, 'm'));
      assert.ok(row, `RESULTS.md is missing candidate layer row ${entry.layer}`);
      assert.equal(row[1], comma(entry.bytes), `RESULTS.md candidate layer bytes stale for ${entry.layer}`);
      assert.equal(
        row[2],
        entry.modules.length === 0 ? 'none' : entry.modules.map((module) => module.id).join(', '),
        `RESULTS.md candidate layer modules stale for ${entry.layer}`,
      );
    }
    assert.equal(
      report.candidateLayers.totals.template,
      report.template.bytes,
      'candidate layer totals must sum to the measured template bytes',
    );

    for (const module of report.modules) {
      const row = results.match(new RegExp(`^\\| ${module.id} \\| ([\\d,]+) \\| ([A-Za-z0-9]+) \\|`, 'm'));
      assert.ok(row, `RESULTS.md is missing module row ${module.id}`);
      assert.equal(row[1], comma(module.bytes), `RESULTS.md module row stale for ${module.id}`);
      assert.equal(row[2], module.candidateLayer, `RESULTS.md module candidate layer stale for ${module.id}`);
    }

    for (const entry of report.renders) {
      const row = results.match(
        new RegExp(
          `^\\| ${entry.scope} \\| ${entry.installMode} \\| ${entry.teamMode} \\| ([\\d,]+) \\| ([\\d,]+) \\| ([\\d,]+) \\|`,
          'm',
        ),
      );
      assert.ok(row, `RESULTS.md is missing render row for ${entry.scope}/${entry.installMode}/${entry.teamMode}`);
      assert.equal(row[1], comma(entry.renderedBytes), `rendered bytes stale for ${entry.scope}/${entry.installMode}/${entry.teamMode}`);
      assert.equal(row[2], comma(entry.generatedModelTableBytes), `model-table bytes stale for ${entry.scope}/${entry.installMode}/${entry.teamMode}`);
      assert.equal(row[3], comma(entry.productionOutputBytes), `output bytes stale for ${entry.scope}/${entry.installMode}/${entry.teamMode}`);
    }

    for (const entry of report.renders) {
      const profile = `${entry.scope}/${entry.installMode}/${entry.teamMode}`;
      const budget = entry.renderedLayerBudget;
      const row = results.match(
        new RegExp(
          `^\\| ${escapeRegExp(profile)} \\| ([\\d,]+) \\| ([\\d,]+) \\| ([\\d,]+) \\| ` +
          `([\\d,]+) \\| ([\\d,]+) \\| ([\\d,]+) \\|$`,
          'm',
        ),
      );
      assert.ok(row, `RESULTS.md is missing rendered layer row for ${profile}`);
      assert.equal(row[1], comma(budget.bytesByLayer.L0), `rendered L0 stale for ${profile}`);
      assert.equal(row[2], comma(budget.bytesByLayer.L1), `rendered L1 stale for ${profile}`);
      assert.equal(row[3], comma(budget.bytesByLayer.L2), `rendered L2 stale for ${profile}`);
      assert.equal(row[4], comma(budget.bytesByLayer.operator), `rendered operator stale for ${profile}`);
      assert.equal(row[5], comma(budget.totals.renderedTemplate), `rendered total stale for ${profile}`);
      assert.equal(row[6], comma(budget.totals.stagedTemplate), `rendered staged stale for ${profile}`);
    }
    const normalizedResults = results.replace(/\s+/g, ' ');
    const l0Reductions = report.renders.map((entry) => -entry.renderedLayerBudget.deltaFromCanonical.l0Only);
    const totalReductions = report.renders.map((entry) => -entry.renderedLayerBudget.deltaFromCanonical.total);
    assert.ok(
      normalizedResults.includes(
        `Production rendering removes ${comma(Math.min(...l0Reductions))}–${comma(Math.max(...l0Reductions))} B from the L0 partition and ` +
        `${comma(Math.min(...totalReductions))}–${comma(Math.max(...totalReductions))} B from the rendered template across profiles`,
      ),
      'RESULTS.md rendered layer reduction prose must match the measurement',
    );
    const l0Inside = report.renders
      .map((entry) => entry.renderedLayerBudget.provisionalRange.l0Only)
      .filter((range) => range.withinRange)
      .map((range) => range.bytes);
    assert.equal(l0Inside.length, 4);
    assert.ok(
      normalizedResults.includes(
        `rendered L0 subset is inside 5–8 KB for four of eight profiles (${comma(Math.min(...l0Inside))}–${comma(Math.max(...l0Inside))} B)`,
      ),
      'RESULTS.md rendered L0 inside-range count and range must match the measurement',
    );
    const l0Outside = report.renders.filter(
      (entry) => !entry.renderedLayerBudget.provisionalRange.l0Only.withinRange,
    );
    for (const entry of l0Outside) {
      const profile = `${entry.scope}/${entry.installMode}/${entry.teamMode}`;
      const range = entry.renderedLayerBudget.provisionalRange.l0Only;
      assert.ok(
        normalizedResults.includes(`\`${profile}\` ${comma(range.bytes)} B, ${comma(range.overByBytes)} B over`),
        `RESULTS.md rendered L0 outside-range prose stale for ${profile}`,
      );
    }
    const stagedRanges = report.renders.map((entry) => entry.renderedLayerBudget.provisionalRange.stagedTemplate);
    assert.ok(stagedRanges.every((range) => range.withinRange));
    const stagedBytes = stagedRanges.map((range) => range.bytes);
    assert.ok(
      normalizedResults.includes(
        `rendered L0+L1 subset is inside 8–12 KB for all eight profiles (${comma(Math.min(...stagedBytes))}–${comma(Math.max(...stagedBytes))} B)`,
      ),
      'RESULTS.md rendered staged inside-range prose must match the measurement',
    );

    for (const fragment of report.sessionContext.fixedFragments) {
      const row = results.match(new RegExp(`^\\| ${fragment.id} \\| ([\\d,]+) \\|`, 'm'));
      assert.ok(row, `RESULTS.md is missing SessionStart fragment row ${fragment.id}`);
      assert.equal(row[1], comma(fragment.bytes), `RESULTS.md fragment bytes stale for ${fragment.id}`);
    }

    assert.ok(
      results.includes(`${comma(report.worker.overlayBytes)}-byte worker overlay`),
      'RESULTS.md worker overlay bytes must match the measurement',
    );
    assert.ok(
      results.includes(`${comma(report.worker.rolePromptBytes)}-byte composed role prompt`),
      'RESULTS.md worker role prompt bytes must match the measurement',
    );
    for (const entry of report.worker.compositions) {
      const row = results.match(
        new RegExp(
          `^\\| ${entry.scope}/${entry.installMode}/${entry.teamMode} \\| ([\\d,]+) \\| ([\\d,]+) \\| ([\\d,]+) \\| (\\d+) \\|$`,
          'm',
        ),
      );
      assert.ok(
        row,
        `RESULTS.md is missing worker row for ${entry.scope}/${entry.installMode}/${entry.teamMode}`,
      );
      assert.equal(row[1], comma(entry.installedOutputBytes), `worker installed bytes stale for ${entry.scope}/${entry.installMode}/${entry.teamMode}`);
      assert.equal(row[2], comma(entry.workerBaseBytes), `worker base bytes stale for ${entry.scope}/${entry.installMode}/${entry.teamMode}`);
      assert.equal(row[3], comma(entry.workerRoleBytes), `worker role bytes stale for ${entry.scope}/${entry.installMode}/${entry.teamMode}`);
      assert.equal(Number(row[4]), entry.generatedMarkerOccurrences, `worker marker count stale for ${entry.scope}/${entry.installMode}/${entry.teamMode}`);
    }
    const duplicateWorker = results.match(
      /produces a \*\*([\d,]+)-byte\*\* worker base and \*\*([\d,]+)-byte\*\*\nworker role file with (\w+) generated markers/,
    );
    assert.ok(duplicateWorker, 'RESULTS.md must record the duplicate-scope worker composition');
    assert.equal(duplicateWorker[1], comma(report.worker.duplicateScopes.workerBaseBytes));
    assert.equal(duplicateWorker[2], comma(report.worker.duplicateScopes.workerRoleBytes));
    assert.equal(duplicateWorker[3], 'two');
    assert.equal(report.worker.duplicateScopes.generatedMarkerOccurrences, 2);

    const renderedRange = results.match(
      /For context, the production render before the generated marker\/model table is\n([\d,]+)–([\d,]+) B \(inside the 15–18 KB range for rendered outputs\), but the\ncanonical template itself is ([\d,]+) B and the full production output with the\nmodel table is ([\d,]+)–([\d,]+) B\./,
    );
    assert.ok(renderedRange, 'RESULTS.md must record the production render and output ranges');
    const renderedBytes = report.renders.map((entry) => entry.renderedBytes);
    const outputBytes = report.renders.map((entry) => entry.productionOutputBytes);
    assert.equal(renderedRange[1], comma(Math.min(...renderedBytes)));
    assert.equal(renderedRange[2], comma(Math.max(...renderedBytes)));
    assert.equal(renderedRange[3], comma(report.template.bytes));
    assert.equal(renderedRange[4], comma(Math.min(...outputBytes)));
    assert.equal(renderedRange[5], comma(Math.max(...outputBytes)));

    const corpusRecord = results.match(
      /`scripts\/progressive-guidance\/evaluation-corpus\.json` pins the fixed #4524\nevaluation corpus: \*\*([\d,]+) bytes\*\*, sha256\n`([0-9a-f]{64})`, corpus id\n`([^`]+)`\./,
    );
    assert.ok(corpusRecord, 'RESULTS.md must record the pinned evaluation corpus');
    assert.equal(corpusRecord[1], comma(report.corpus.bytes));
    assert.equal(corpusRecord[2], report.corpus.sha256);
    assert.equal(corpusRecord[3], 'progressive-guidance-evaluation-v1');
    assert.equal(report.corpus.liveTrials.observed, false);
    assert.ok(
      results.includes('blocked until `2026-12-26T22:18Z` by the account usage limit'),
      'RESULTS.md must label live corpus trials as blocked and unobserved',
    );
    for (const scenario of report.corpus.scenarios) {
      const row = results.match(
        new RegExp(
          `^\\| ${escapeRegExp(scenario.acceptanceCriterion)} \\| ${escapeRegExp(scenario.id)} \\| ` +
          `${escapeRegExp(scenario.fixture.setupProfile)} \\| ${scenario.fixture.hooks} \\| ` +
          `${escapeRegExp(scenario.fixture.expectedFirstAction)} \\| ${scenario.liveStatus} \\|$`,
          'm',
        ),
      );
      assert.ok(row, `RESULTS.md is missing corpus row for ${scenario.id}`);
    }
    assert.equal(report.corpus.scenarioEvidence.length, 9);
    for (const evidence of report.corpus.scenarioEvidence) {
      const invariantSummary = Object.entries(evidence.requiredInvariants)
        .map(([name, present]) => `${name}=${present ? 'present' : 'missing'}`)
        .join(', ');
      const expectedLayerSummary = evidence.expectedGuidanceLayers.join(', ');
      const measuredLayerSummary = evidence.measuredTemplateLayers
        .map((layer) => `${layer} ${comma(evidence.renderedLayerBytes[layer])}`)
        .join(', ');
      const row = results.match(
        new RegExp(
          `^\\| ${escapeRegExp(evidence.scenarioId)} \\| ${escapeRegExp(evidence.setupProfile)} \\| ` +
          `${evidence.hooks} \\| ${escapeRegExp(invariantSummary)} \\| ${escapeRegExp(expectedLayerSummary)} \\| ` +
          `${escapeRegExp(measuredLayerSummary)} \\| ([\\d,]+) \\| ([\\d,]+) \\| ([\\d,]+) \\| ` +
          `([\\d,]+) / ([\\d,]+) \\| ${evidence.liveStatus} \\|$`,
          'm',
        ),
      );
      assert.ok(row, `RESULTS.md is missing scenario evidence row for ${evidence.scenarioId}`);
      assert.equal(row[1], comma(evidence.staticDelivery.renderedTemplateBytes), `scenario rendered bytes stale for ${evidence.scenarioId}`);
      assert.equal(row[2], comma(evidence.staticDelivery.installedBytes), `scenario installed bytes stale for ${evidence.scenarioId}`);
      assert.equal(row[3], comma(evidence.staticDelivery.fixedSessionBytes), `scenario fixed session bytes stale for ${evidence.scenarioId}`);
      assert.equal(row[4], comma(evidence.staticDelivery.workerBaseBytes), `scenario worker base bytes stale for ${evidence.scenarioId}`);
      assert.equal(row[5], comma(evidence.staticDelivery.workerRoleBytes), `scenario worker role bytes stale for ${evidence.scenarioId}`);
      assert.equal(evidence.allRequiredInvariantsPresent, true);
      assert.equal(
        evidence.renderedTemplateSubsetBytes,
        evidence.measuredTemplateLayers.reduce(
          (total, layer) => total + evidence.renderedLayerBytes[layer]!,
          0,
        ),
      );
    }
    for (const entry of report.setupProfiles) {
      const row = results.match(
        new RegExp(
          `^\\| ${escapeRegExp(entry.profile)} \\| ([\\d,]+) \\| ([\\d,]+) \\| ([\\d,]+) \\| ` +
          `([\\d,]+) \\| ([\\d,]+) \\| ([\\d,]+) \\| unobserved \\|$`,
          'm',
        ),
      );
      assert.ok(row, `RESULTS.md is missing setup profile totals row for ${entry.profile}`);
      assert.equal(row[1], comma(entry.staticBytes.template));
      assert.equal(row[2], comma(entry.staticBytes.installed));
      assert.equal(row[3], comma(entry.staticBytes.session.fixed));
      assert.equal(row[4], comma(entry.staticBytes.session.conditionalDirtyWorktree));
      assert.equal(row[5], comma(entry.staticBytes.worker.base));
      assert.equal(row[6], comma(entry.staticBytes.worker.role));
      assert.equal(entry.observed.modelInputTokens, null);
      assert.equal(entry.observed.status, 'unobserved');
    }
  });
});
