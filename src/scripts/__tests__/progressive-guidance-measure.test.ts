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
      modules: Array<{ id: string; bytes: number; proposedPlacement: string }>;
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

    assert.equal(report.schemaVersion, 2);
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
      renders: Array<{
        scope: string;
        installMode: string;
        teamMode: string;
        renderedBytes: number;
        generatedModelTableBytes: number;
        productionOutputBytes: number;
      }>;
      modules: Array<{ id: string; bytes: number }>;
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
      };
    };
    const results = readFileSync(
      join(repoRoot, 'scripts', 'progressive-guidance', 'RESULTS.md'),
      'utf8',
    );
    const comma = (value: number): string => value.toLocaleString('en-US');

    const baseline = results.match(
      /- `templates\/AGENTS\.md`: \*\*([\d,]+) bytes\*\* \(([\d.]+) KB\), (\d+) lines, sha256\n  `([0-9a-f]{64})`\./,
    );
    assert.ok(baseline, 'RESULTS.md must record the canonical template baseline');
    assert.equal(comma(report.template.bytes), baseline[1]);
    assert.equal((report.template.bytes / 1000).toFixed(3), baseline[2]);
    assert.equal(report.template.lines, Number(baseline[3]));
    assert.equal(report.template.sha256, baseline[4]);

    const baselineRevision = results.match(
      /^## Baseline \(`dev` `([0-9a-f]{40})`, (\d{4}-\d{2}-\d{2})\)$/m,
    );
    assert.ok(baselineRevision, 'RESULTS.md must record the baseline dev revision and date');
    const shallowCheck = spawnSync('git', ['rev-parse', '--is-shallow-repository'], {
      cwd: repoRoot,
      encoding: 'utf8',
      timeout: 10_000,
    });
    const gitAvailable = !shallowCheck.error && shallowCheck.status === 0;
    const isShallow = gitAvailable && shallowCheck.stdout.trim() === 'true';
    if (gitAvailable && !isShallow) {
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
      for (const sourcePath of measuredSourcePaths) {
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
        assert.ok(
          (baselineSource.stdout as Buffer).equals(readFileSync(join(repoRoot, sourcePath))),
          `RESULTS.md baseline revision ${baselineRevision[1]} must match measured source ${sourcePath}`,
        );
      }
    }

    const baselineReduction = results.match(
      /- #4795 reduced the canonical template from ([\d,]+) bytes at\n  `([0-9a-f]{40})` by ([\d,]+) bytes \((-?[\d.]+)%\) and moved\n  Team model-resolution, composition and pipeline detail into\n  `docs\/shared\/agent-tiers\.md` and the installed Team skill\. Later compactions\n  \(#4886, #4878, #4898\) bring the current baseline to ([\d,]+) bytes, ([\d,]+) bytes\n  \((-?[\d.]+)%\) below that revision\./,
    );
    assert.ok(baselineReduction, 'RESULTS.md must record the #4795 reduction and the current baseline delta from that revision');
    const sourceBytes = Number(baselineReduction[1].replaceAll(',', ''));
    const historicalReductionBytes = Number(baselineReduction[3].replaceAll(',', ''));
    assert.equal(
      (-(historicalReductionBytes / sourceBytes) * 100).toFixed(1),
      baselineReduction[4],
      'RESULTS.md #4795 reduction percentage must match its recorded bytes',
    );
    assert.equal(comma(report.template.bytes), baselineReduction[5]);
    const currentReductionBytes = sourceBytes - report.template.bytes;
    assert.equal(
      comma(currentReductionBytes),
      baselineReduction[6],
      'RESULTS.md current baseline reduction must match the measured template',
    );
    assert.equal(
      (-(currentReductionBytes / sourceBytes) * 100).toFixed(1),
      baselineReduction[7],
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

    for (const module of report.modules) {
      const row = results.match(new RegExp(`^\\| ${module.id} \\| ([\\d,]+) \\|`, 'm'));
      assert.ok(row, `RESULTS.md is missing module row ${module.id}`);
      assert.equal(row[1], comma(module.bytes), `RESULTS.md module row stale for ${module.id}`);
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
  });
});
