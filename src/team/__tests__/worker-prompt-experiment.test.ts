import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  generateTightenedWorkerOverlay,
  generateTightenedWorkerRootAgentsContent,
  generateWorkerRootAgentsContent,
  writeWorkerExperimentSessionContextFile,
} from '../worker-bootstrap.js';
import {
  OMX_TEAM_WORKER_PROMPT_EXPERIMENT_ENV,
  resolveWorkerPromptExperiment,
  workerSessionContextPath,
} from '../worker-prompt-experiment.js';

const rolePrompt = 'ROLE GUIDANCE SENTINEL';

describe('worker prompt experiment gating', () => {
  it('is disabled by default and requires the existing bypass switch to be 0', () => {
    assert.equal(resolveWorkerPromptExperiment({}), null);
    assert.equal(resolveWorkerPromptExperiment({ [OMX_TEAM_WORKER_PROMPT_EXPERIMENT_ENV]: 'B' }), null);
    assert.equal(resolveWorkerPromptExperiment({
      OMX_BYPASS_DEFAULT_SYSTEM_PROMPT: '1',
      [OMX_TEAM_WORKER_PROMPT_EXPERIMENT_ENV]: 'C',
    }), null);
    assert.equal(resolveWorkerPromptExperiment({
      OMX_BYPASS_DEFAULT_SYSTEM_PROMPT: '0',
      [OMX_TEAM_WORKER_PROMPT_EXPERIMENT_ENV]: 'A',
    }), null);
    assert.equal(resolveWorkerPromptExperiment({
      OMX_BYPASS_DEFAULT_SYSTEM_PROMPT: '0',
      [OMX_TEAM_WORKER_PROMPT_EXPERIMENT_ENV]: 'b',
    }), 'B');
    assert.equal(resolveWorkerPromptExperiment({
      OMX_BYPASS_DEFAULT_SYSTEM_PROMPT: '0',
      [OMX_TEAM_WORKER_PROMPT_EXPERIMENT_ENV]: 'C',
    }), 'C');
  });
});

describe('worker prompt experiment payloads', () => {
  const rootOptions = {
    teamName: 'e3team-abc',
    workerName: 'worker-1',
    workerRole: 'team-executor',
    rolePromptContent: rolePrompt,
    teamStateRoot: '/tmp/e3-state',
    leaderCwd: '/tmp/e3-leader',
    worktreePath: '/tmp/e3-worktree',
  };

  it('variant C is a strict subset-sized tightening of the worktree protocol while keeping required rules', () => {
    const full = generateWorkerRootAgentsContent(rootOptions);
    const tightened = generateTightenedWorkerRootAgentsContent(rootOptions);
    assert.ok(tightened.length < full.length);
    assert.match(tightened, /ROLE GUIDANCE SENTINEL/);
    assert.match(tightened, /claim-safe/);
    assert.match(tightened, /mailbox-list\/mailbox-mark-delivered/);
    assert.match(tightened, /commit/);
    assert.match(tightened, /shutdown acknowledgement/);
    assert.match(tightened, /edit scope/);
    assert.match(tightened, /leader steering/);
    assert.doesNotMatch(tightened, /with_task_lease\(\)/);
    assert.doesNotMatch(tightened, /## Message Protocol/);
    assert.doesNotMatch(tightened, /## Team Coordination Gate/);
    assert.doesNotMatch(tightened, /## Scope Rules/);
  });

  it('variant C single-workspace overlay omits duplicated protocol blocks', () => {
    const full = generateTightenedWorkerOverlay('e3team-abc');
    assert.match(full, /e3team-abc/);
    assert.doesNotMatch(full, /with_task_lease\(\)/);
    assert.doesNotMatch(full, /## Message Protocol/);
    assert.doesNotMatch(full, /## Team Coordination Gate/);
  });

  it('writes distinct B and C session context files with the same path contract', async () => {
    const tmp = await mkdtemp(join(tmpdir(), 'omx-e3-worker-experiment-'));
    try {
      const options = { ...rootOptions, teamStateRoot: tmp };
      const pathB = await writeWorkerExperimentSessionContextFile({ ...options, variant: 'B' });
      const b = await readFile(pathB, 'utf-8');
      const pathC = await writeWorkerExperimentSessionContextFile({ ...options, variant: 'C' });
      const c = await readFile(pathC, 'utf-8');
      assert.equal(pathB, workerSessionContextPath(tmp, rootOptions.teamName, rootOptions.workerName));
      assert.equal(pathC, pathB);
      assert.equal(b, generateWorkerRootAgentsContent({ ...rootOptions, teamStateRoot: tmp }));
      assert.equal(c, generateTightenedWorkerRootAgentsContent({ ...rootOptions, teamStateRoot: tmp }));
      assert.ok(Buffer.byteLength(c) < Buffer.byteLength(b));
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  });

  it('SessionStart hook injects the verified worker context only when the experiment is enabled', async () => {
    const tmp = await mkdtemp(join(tmpdir(), 'omx-e3-hook-experiment-'));
    try {
      const leader = join(tmp, 'leader');
      const worktree = join(tmp, 'worktree');
      const stateRoot = join(tmp, 'state');
      const teamName = 'e3team-abc';
      const workerName = 'worker-1';
      await mkdir(leader, { recursive: true });
      await mkdir(worktree, { recursive: true });
      await mkdir(join(stateRoot, 'team', teamName, 'workers', workerName), { recursive: true });
      const worker = {
        name: workerName,
        team_state_root: stateRoot,
        working_dir: worktree,
        worktree_path: worktree,
        pane_id: '%9',
      };
      const team = {
        name: teamName,
        team_state_root: stateRoot,
        leader_cwd: leader,
        leader_pane_id: '%1',
        workers: [worker],
      };
      await writeFile(join(stateRoot, 'team', teamName, 'manifest.v2.json'), JSON.stringify(team));
      await writeFile(join(stateRoot, 'team', teamName, 'config.json'), JSON.stringify(team));
      await writeFile(
        join(stateRoot, 'team', teamName, 'workers', workerName, 'identity.json'),
        JSON.stringify({
          name: workerName,
          team_state_root: stateRoot,
          worktree_path: worktree,
          working_dir: worktree,
          pane_id: '%9',
        }),
      );
      await writeWorkerExperimentSessionContextFile({
        variant: 'C',
        ...rootOptions,
        teamStateRoot: stateRoot,
        leaderCwd: leader,
        worktreePath: worktree,
      });
      const hookPath = join(process.cwd(), 'dist', 'scripts', 'codex-native-hook.js');
      const baseEnv: NodeJS.ProcessEnv = {
        ...process.env,
        OMX_TEAM_WORKER: `${teamName}/${workerName}`,
        OMX_TEAM_INTERNAL_WORKER: `${teamName}/${workerName}`,
        OMX_TEAM_STATE_ROOT: stateRoot,
        OMX_TEAM_LEADER_CWD: leader,
        TMUX: '/tmp/tmux-e3/fake,1,0',
        TMUX_PANE: '%9',
      };
      delete baseEnv.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
      delete baseEnv[OMX_TEAM_WORKER_PROMPT_EXPERIMENT_ENV];
      const payload = JSON.stringify({
        hook_event_name: 'SessionStart',
        source: 'startup',
        session_id: 'e3-hook-session',
        cwd: worktree,
      });
      const runHook = (env: NodeJS.ProcessEnv) => spawnSync(process.execPath, [hookPath], {
        cwd: worktree,
        env,
        input: payload,
        encoding: 'utf-8',
        timeout: 30_000,
      });

      const off = runHook(baseEnv);
      assert.equal(off.status, 0);
      assert.doesNotMatch(off.stdout, /ROLE GUIDANCE SENTINEL/);

      const on = runHook({
        ...baseEnv,
        OMX_BYPASS_DEFAULT_SYSTEM_PROMPT: '0',
        [OMX_TEAM_WORKER_PROMPT_EXPERIMENT_ENV]: 'C',
      });
      assert.equal(on.status, 0);
      const parsed = JSON.parse(on.stdout.trim()) as {
        hookSpecificOutput?: { additionalContext?: string };
      };
      const context = parsed.hookSpecificOutput?.additionalContext ?? '';
      assert.match(context, /ROLE GUIDANCE SENTINEL/);
      assert.match(context, /# Team Worker Runtime Instructions/);
      assert.doesNotMatch(context, /\[Execution environment\]/);
      assert.doesNotMatch(context, /\*\*Standing Directives:\*\*/);
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  });
});
