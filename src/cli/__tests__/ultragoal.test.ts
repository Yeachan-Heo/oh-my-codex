import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  LEADER_CONDUCTOR_BLOCK,
  LEADER_CONDUCTOR_COMPLETE_GUIDANCE,
  NATIVE_SUBAGENT_SUPPORT_BLOCKER_FILE,
  buildRoleRoutingUnavailableGuidance,
  buildUnsupportedNativeSubagentGuidance,
} from '../../leader/contract.js';
import {
  NATIVE_SUBAGENT_ROLE_ROUTING_MARKER_FILE,
  writeRoleRoutingMarker,
} from '../../subagents/role-routing-marker.js';
import { readHudConfig, readAllState, readUltragoalState } from '../../hud/state.js';
import { renderHud } from '../../hud/render.js';
import { parseCodexGoalSnapshot, reconcileCodexGoalSnapshot } from '../../goal-workflows/codex-goal-snapshot.js';
import { ultragoalCommand, ULTRAGOAL_HELP } from '../ultragoal.js';

async function withCwd<T>(run: (cwd: string) => Promise<T>): Promise<T> {
  const cwd = await mkdtemp(join(tmpdir(), 'omx-ultragoal-cli-'));
  const previous = process.cwd();
  try {
    process.chdir(cwd);
    return await run(cwd);
  } finally {
    process.chdir(previous);
    await rm(cwd, { recursive: true, force: true });
  }
}

async function withProjectScopeConfig(cwd: string, configContent: string): Promise<void> {
  await mkdir(join(cwd, '.omx'), { recursive: true });
  await mkdir(join(cwd, '.codex'), { recursive: true });
  await writeFile(join(cwd, '.omx', 'setup-scope.json'), `${JSON.stringify({ scope: 'project' })}\n`);
  await writeFile(join(cwd, '.codex', 'config.toml'), configContent);
}

async function withCodexHome<T>(cwd: string, configContent: string, run: () => Promise<T>): Promise<T> {
  const home = join(cwd, 'codex-home');
  await mkdir(home, { recursive: true });
  await writeFile(join(home, 'config.toml'), configContent);
  const previous = process.env.CODEX_HOME;
  process.env.CODEX_HOME = home;
  try {
    return await run();
  } finally {
    if (previous === undefined) delete process.env.CODEX_HOME;
    else process.env.CODEX_HOME = previous;
  }
}

function cleanQualityGate(): string {
  return JSON.stringify({
    aiSlopCleaner: { status: 'passed', evidence: 'ai-slop-cleaner passed' },
    verification: { status: 'passed', commands: ['npm test'], evidence: 'tests passed after cleaner' },
    codeReview: {
      recommendation: 'APPROVE',
      architectStatus: 'CLEAR',
      evidence: '$code-review APPROVE + CLEAR',
      independentReview: {
        codeReviewer: { agentRole: 'code-reviewer', evidence: 'code-reviewer subagent returned APPROVE' },
        architect: { agentRole: 'architect', evidence: 'architect subagent returned CLEAR' },
      },
    },
    architectureInvariantGate: {
      status: 'passed',
      sourceArtifacts: ['.omx/ultragoal/brief.md', '.omx/ultragoal/goals.json'],
      invariants: [],
      evidence: 'architect verified no additional architecture invariants were declared in the brief',
    },
  });
}

async function capture(run: () => Promise<void>): Promise<{ stdout: string[]; stderr: string[]; exitCode: string | number | undefined }> {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const previousExitCode = process.exitCode;
  process.exitCode = undefined;
  const log = mock.method(console, 'log', (...args: unknown[]) => stdout.push(args.map(String).join(' ')));
  const error = mock.method(console, 'error', (...args: unknown[]) => stderr.push(args.map(String).join(' ')));
  try {
    await run();
    return { stdout, stderr, exitCode: process.exitCode };
  } finally {
    log.mock.restore();
    error.mock.restore();
    process.exitCode = previousExitCode;
  }
}

describe('cli/ultragoal', () => {
  it('issue #4993: checkpoint diagnostics name selected state root and source on OMX_SESSION_ID mismatch', async () => {
    await withCwd(async (cwd) => {
      const previousSessionId = process.env.OMX_SESSION_ID;
      const previousRoot = process.env.OMX_ROOT;
      try {
        const stateDir = join(cwd, '.omx', 'state');
        await mkdir(stateDir, { recursive: true });
        const pointer = JSON.stringify({ session_id: 'native-thread-uuid', cwd });
        const pointerPath = join(stateDir, 'session.json');
        await writeFile(pointerPath, pointer);
        process.env.OMX_SESSION_ID = 'omx-live-session';
        delete process.env.OMX_ROOT;

        const result = await capture(() => ultragoalCommand([
          'checkpoint',
          '--goal-id',
          'G001-demo',
          '--status',
          'complete',
          '--evidence',
          'tests passed',
        ]));

        assert.equal(result.exitCode, 1);
        const stderr = result.stderr.join('\n');
        assert.match(stderr, /OMX_SESSION_ID does not match the live session recorded in session\.json/);
        assert.ok(stderr.includes(`Selected state root: ${stateDir}`));
        assert.match(stderr, /source: cwd-default/);
        assert.match(stderr, /Selected session\.json status: usable/);
        assert.match(stderr, /selected session pointer was preserved/);
        assert.equal(await readFile(pointerPath, 'utf-8'), pointer);
      } finally {
        if (typeof previousSessionId === 'string') process.env.OMX_SESSION_ID = previousSessionId;
        else delete process.env.OMX_SESSION_ID;
        if (typeof previousRoot === 'string') process.env.OMX_ROOT = previousRoot;
        else delete process.env.OMX_ROOT;
      }
    });
  });

  it('does not create durable artifacts when OMX_SESSION_ID is unbound', async () => {
    await withCwd(async (cwd) => {
      const previousSessionId = process.env.OMX_SESSION_ID;
      process.env.OMX_SESSION_ID = 'sess-unbound';
      try {
        const result = await capture(() => ultragoalCommand([
          'create-goals',
          '--brief',
          '- First milestone',
        ]));

        assert.equal(result.exitCode, 1);
        assert.match(result.stderr.join('\n'), /writable lifecycle authority/);
        assert.match(result.stderr.join('\n'), /OMX_SESSION_ID is not bound to session\.json/);
        assert.equal(existsSync(join(cwd, '.omx/ultragoal')), false);
        assert.equal(existsSync(join(cwd, '.omx/ultragoal/brief.md')), false);
        assert.equal(existsSync(join(cwd, '.omx/ultragoal/goals.json')), false);
        assert.equal(existsSync(join(cwd, '.omx/ultragoal/ledger.jsonl')), false);
      } finally {
        if (typeof previousSessionId === 'string') process.env.OMX_SESSION_ID = previousSessionId;
        else delete process.env.OMX_SESSION_ID;
      }
    });
  });

  it('preserves an existing plan when unbound OMX_SESSION_ID rejects --force recreation', async () => {
    await withCwd(async (cwd) => {
      const previousSessionId = process.env.OMX_SESSION_ID;
      delete process.env.OMX_SESSION_ID;
      try {
        const created = await capture(() => ultragoalCommand([
          'create-goals',
          '--brief',
          '- Original milestone',
        ]));
        assert.equal(created.exitCode, undefined);

        const artifactPaths = [
          join(cwd, '.omx/ultragoal/brief.md'),
          join(cwd, '.omx/ultragoal/goals.json'),
          join(cwd, '.omx/ultragoal/ledger.jsonl'),
        ];
        const before = await Promise.all(artifactPaths.map((path) => readFile(path)));

        process.env.OMX_SESSION_ID = 'sess-unbound-force';
        const rejected = await capture(() => ultragoalCommand([
          'create-goals',
          '--brief',
          '- Replacement milestone',
          '--force',
        ]));

        assert.equal(rejected.exitCode, 1);
        assert.match(rejected.stderr.join('\n'), /writable lifecycle authority/);
        assert.match(rejected.stderr.join('\n'), /OMX_SESSION_ID is not bound to session\.json/);
        const after = await Promise.all(artifactPaths.map((path) => readFile(path)));
        assert.deepEqual(after, before);
      } finally {
        if (typeof previousSessionId === 'string') process.env.OMX_SESSION_ID = previousSessionId;
        else delete process.env.OMX_SESSION_ID;
      }
    });
  });

  it('refuses mutating ultragoal commands from Team worker environments', async () => {
    const mutators: string[][] = [
      ['create-goals', '--brief', 'worker must not create'],
      ['create', '--brief', 'worker must not create'],
      ['add-goal', '--title', 'Worker goal', '--objective', 'Do not add'],
      ['steer', '--kind', 'add_subgoal', '--title', 'Worker steer', '--objective', 'Do not steer', '--evidence', 'worker evidence', '--rationale', 'worker rationale'],
      ['record-review-blockers', '--goal-id', 'G001-first', '--title', 'Blocker', '--objective', 'Do not record', '--evidence', 'worker evidence', '--codex-goal-json', JSON.stringify({ goal: { objective: 'x', status: 'active' } })],
      ['complete-goals'],
      ['complete'],
      ['next'],
      ['start-next'],
      ['checkpoint', '--goal-id', 'G001-first', '--status', 'complete', '--evidence', 'worker evidence'],
    ];
    const envCases: Array<[string, string]> = [
      ['OMX_TEAM_WORKER', 'display-team/worker-1'],
      ['OMX_TEAM_INTERNAL_WORKER', 'internal-team/worker-1'],
    ];

    for (const [envName, envValue] of envCases) {
      for (const args of mutators) {
        await withCwd(async (cwd) => {
          const previousPublic = process.env.OMX_TEAM_WORKER;
          const previousInternal = process.env.OMX_TEAM_INTERNAL_WORKER;
          delete process.env.OMX_TEAM_WORKER;
          delete process.env.OMX_TEAM_INTERNAL_WORKER;
          process.env[envName] = envValue;
          try {
            const result = await capture(() => ultragoalCommand(args));
            assert.equal(result.exitCode, 1, `${envName} should block ${args[0]}`);
            assert.match(result.stderr.join('\n'), /leader-owned/i);
            assert.match(result.stderr.join('\n'), /report checkpoint evidence upward/i);
            assert.equal(existsSync(join(cwd, '.omx/ultragoal/goals.json')), false);
            assert.equal(existsSync(join(cwd, '.omx/ultragoal/ledger.jsonl')), false);
          } finally {
            if (typeof previousPublic === 'string') process.env.OMX_TEAM_WORKER = previousPublic;
            else delete process.env.OMX_TEAM_WORKER;
            if (typeof previousInternal === 'string') process.env.OMX_TEAM_INTERNAL_WORKER = previousInternal;
            else delete process.env.OMX_TEAM_INTERNAL_WORKER;
          }
        });
      }
    }
  });

  it('allows ultragoal help and status from Team worker environments', async () => {
    await withCwd(async () => {
      await capture(() => ultragoalCommand(['create-goals', '--brief', '- First milestone']));
      const previousPublic = process.env.OMX_TEAM_WORKER;
      const previousInternal = process.env.OMX_TEAM_INTERNAL_WORKER;
      process.env.OMX_TEAM_WORKER = 'display-team/worker-1';
      process.env.OMX_TEAM_INTERNAL_WORKER = 'internal-team/worker-1';
      try {
        const help = await capture(() => ultragoalCommand(['help']));
        assert.equal(help.exitCode, undefined);
        assert.match(help.stdout.join('\n'), /omx ultragoal/);

        const status = await capture(() => ultragoalCommand(['status']));
        assert.equal(status.exitCode, undefined);
        assert.match(status.stdout.join('\n'), /ultragoal:/);
      } finally {
        if (typeof previousPublic === 'string') process.env.OMX_TEAM_WORKER = previousPublic;
        else delete process.env.OMX_TEAM_WORKER;
        if (typeof previousInternal === 'string') process.env.OMX_TEAM_INTERNAL_WORKER = previousInternal;
        else delete process.env.OMX_TEAM_INTERNAL_WORKER;
      }
    });
  });

  it('prints help with artifact and goal-mode constraints', async () => {
    assert.match(ULTRAGOAL_HELP, /create-goals/);
    assert.match(ULTRAGOAL_HELP, /complete-goals/);
    assert.match(ULTRAGOAL_HELP, /aggregate mode/);
    assert.match(ULTRAGOAL_HELP, /blocked/);
    assert.doesNotMatch(ULTRAGOAL_HELP, /fresh (?:Codex )?(?:thread|session)s?/i);
    assert.match(ULTRAGOAL_HELP, /get_goal\/create_goal\/update_goal/);
    assert.match(ULTRAGOAL_HELP, /does not call \/goal clear/);
    assert.match(ULTRAGOAL_HELP, /multiple sequential ultragoal runs/);
    assert.match(ULTRAGOAL_HELP, /add-goal/);
    assert.match(ULTRAGOAL_HELP, /record-review-blockers/);
    assert.match(ULTRAGOAL_HELP, /quality-gate-json/);
    assert.match(ULTRAGOAL_HELP, /ai-slop-cleaner/);
    assert.match(ULTRAGOAL_HELP, /code-review/);
    assert.match(ULTRAGOAL_HELP, /--token-budget <N>/);
    assert.match(ULTRAGOAL_HELP, /aggregate mode/);
    assert.match(ULTRAGOAL_HELP, /per-story mode/);
    assert.match(ULTRAGOAL_HELP, /objective-only create_goal payloads/);
  });

  for (const [flag, args] of [
    ['--brief', ['--brief', '--json']],
    ['--goal', ['--brief', 'Check', '--goal', '--json']],
    ['--goal', ['--brief', 'Check', '--goal']],
    ['--goal', ['--brief', 'Check', '--goal=', '--json']],
    ['--goal', ['--brief', 'Check', '--goal', '']],
    ['--goal', ['--brief', 'Check', '--goal', '   ']],
    ['--goal', ['--brief', 'Check', '--goal', 'Build::']],
    ['--goal', ['--brief', 'Check', '--goal', 'Build::   ', '--json']],
    ['--goal', ['--brief', 'Check', '--goal', 'Parent::Parent work.', '--goal', '--json']],
    ['--goal', ['--brief', 'Check', '--goal', '--goal=Build::Compile']],
  ] as const) {
    it(`#5034: rejects ${JSON.stringify(args)} before creating artifacts`, async () => {
      await withCwd(async (cwd) => {
        const result = await capture(() => ultragoalCommand(['create-goals', '--codex-goal-mode', 'per-story', ...args]));
        assert.equal(result.exitCode, 1);
        assert.ok(result.stderr.join('\n').includes(`Missing value for ${flag}.`));
        assert.deepEqual(result.stdout, []);
        assert.equal(existsSync(join(cwd, '.omx/ultragoal')), false);
      });
    });
  }

  it('#5034: preserves explicit goal order and delimiters in saved objectives', async () => {
    await withCwd(async (cwd) => {
      const result = await capture(() => ultragoalCommand([
        'create-goals', '--brief', 'Check', '--goal=Build::Compile', '--goal', 'Test::A::B', '--goal', 'Verify', '--json',
      ]));
      assert.equal(result.exitCode, undefined, result.stderr.join('\n'));
      const plan = JSON.parse(await readFile(join(cwd, '.omx/ultragoal/goals.json'), 'utf8'));
      assert.deepEqual(plan.goals.map((goal: { objective: string }) => goal.objective), ['Compile', 'A::B', 'Verify']);
    });
  });

  it('creates and starts goals through the command surface', async () => {
    await withCwd(async (cwd) => {
      const created = await capture(() => ultragoalCommand(['create-goals', '--brief', '- First milestone\n- Second milestone']));
      assert.equal(created.exitCode, undefined);
      assert.match(created.stdout.join('\n'), /ultragoal plan created: 2 goal/);

      const next = await capture(() => ultragoalCommand(['complete-goals']));
      const output = next.stdout.join('\n');
      assert.match(output, /Ultragoal aggregate-goal handoff/);
      assert.match(output, /create_goal payload/);
      assert.match(output, /Codex goal = the whole ultragoal run/);
      assert.match(output, /does not call \/goal clear/);
      assert.match(output, /After a completed aggregate run/);
      assert.match(output, /omx ultragoal checkpoint --goal-id G001-first-milestone --status complete/);
      assert.doesNotMatch(output, /--strict/);

      const goals = JSON.parse(await readFile(join(cwd, '.omx/ultragoal/goals.json'), 'utf-8')) as { activeGoalId?: string; codexGoalMode?: string; codexObjective?: string };
      assert.equal(goals.activeGoalId, 'G001-first-milestone');
      assert.equal(goals.codexGoalMode, 'aggregate');
      assert.match(goals.codexObjective ?? '', /Complete the durable ultragoal plan/);
      assert.match(goals.codexObjective ?? '', /including later accepted\/appended stories/);
      assert.doesNotMatch(goals.codexObjective ?? '', /G001-first-milestone/);
    });
  });

  it('selects default, unsupported, and role-routing-unavailable conductor guidance from durable state', async () => {
    await withCwd(async (cwd) => {
      await capture(() => ultragoalCommand(['create-goals', '--brief', '- Native subagent guidance']));

      const defaultGuidance = await capture(() => ultragoalCommand(['complete-goals']));
      assert.equal(defaultGuidance.stdout.join('\n').includes(LEADER_CONDUCTOR_BLOCK), true);
      assert.equal(defaultGuidance.stdout.join('\n').includes(LEADER_CONDUCTOR_COMPLETE_GUIDANCE), true);

      const stateDir = join(cwd, '.omx/state');
      const unsupportedEvidence = {
        status: 'unsupported' as const,
        reason: 'native_subagents_unsupported' as const,
        source: 'persisted_support_blocker' as const,
        cwd,
        observed_at: '2026-07-13T00:00:00.000Z',
        expires_at: '2099-01-01T00:00:00.000Z',
        evidenceSummary: 'native subagents are unavailable',
      };
      await mkdir(stateDir, { recursive: true });
      await writeFile(join(stateDir, NATIVE_SUBAGENT_SUPPORT_BLOCKER_FILE), `${JSON.stringify(unsupportedEvidence)}\n`, 'utf-8');

      const unsupportedGuidance = await capture(() => ultragoalCommand(['complete-goals']));
      const unsupportedOutput = unsupportedGuidance.stdout.join('\n');
      assert.equal(unsupportedOutput.includes(buildUnsupportedNativeSubagentGuidance(unsupportedEvidence)), true);
      assert.equal(unsupportedOutput.includes(LEADER_CONDUCTOR_BLOCK), true);
      assert.equal(unsupportedOutput.includes(LEADER_CONDUCTOR_COMPLETE_GUIDANCE), true);

      await rm(join(stateDir, NATIVE_SUBAGENT_SUPPORT_BLOCKER_FILE));
      const sessionId = 'sess-ultragoal-role-routing';
      const roleRoutingEvidence = {
        schema_version: 1 as const,
        cwd,
        session_id: sessionId,
        parent_thread_id: 'thread-ultragoal-leader',
        observed_at: '2026-07-13T00:00:00.000Z',
        expires_at: '2099-01-01T00:00:00.000Z',
        evidence: 'spawn surface has no agent_type parameter',
      };
      const expectedRoleRoutingSupport = {
        status: 'role_routing_unavailable' as const,
        source: 'persisted_role_routing_marker' as const,
        evidenceSummary: roleRoutingEvidence.evidence,
        observedAt: roleRoutingEvidence.observed_at,
        expiresAt: roleRoutingEvidence.expires_at,
      };
      const previousSessionId = process.env.OMX_SESSION_ID;
      process.env.OMX_SESSION_ID = sessionId;
      try {
        writeRoleRoutingMarker(stateDir, roleRoutingEvidence);
        assert.equal(existsSync(join(stateDir, NATIVE_SUBAGENT_ROLE_ROUTING_MARKER_FILE)), true);

        const roleRoutingGuidance = await capture(() => ultragoalCommand(['complete-goals']));
        const roleRoutingOutput = roleRoutingGuidance.stdout.join('\n');
        assert.equal(roleRoutingOutput.includes(buildRoleRoutingUnavailableGuidance(expectedRoleRoutingSupport)), true);
        assert.equal(roleRoutingOutput.includes(LEADER_CONDUCTOR_BLOCK), true);
        assert.equal(roleRoutingOutput.includes(LEADER_CONDUCTOR_COMPLETE_GUIDANCE), true);
        assert.equal(roleRoutingOutput.includes(buildUnsupportedNativeSubagentGuidance(unsupportedEvidence)), false);
        assert.match(roleRoutingOutput, /When adapted Ralplan authority is requested, run `omx ralplan preflight --json` and stop on `unsupported_documented_leader_proof`/);
        assert.match(roleRoutingOutput, /Ordinary native sessions and ordinary work remain under their own workflow gates/);
        assert.doesNotMatch(roleRoutingOutput, /Before Ralplan planner, reviewer, HUD, runtime, or delegation work/);
      } finally {
        if (typeof previousSessionId === 'string') process.env.OMX_SESSION_ID = previousSessionId;
        else delete process.env.OMX_SESSION_ID;
      }
    });
  });

  it('scopes the executor handoff to the active exact Autopilot session on start and resume', async () => {
    await withCwd(async (cwd) => {
      const old = process.env.OMX_SESSION_ID;
      const session = 'executor-session';
      const stateDir = join(cwd, '.omx/state');
      const sessionDir = join(stateDir, 'sessions', session);
      await mkdir(sessionDir, { recursive: true });
      await writeFile(join(stateDir, 'session.json'), JSON.stringify({ session_id: session, cwd, state_root: stateDir }));
      process.env.OMX_SESSION_ID = session;
      const state = async (value: object) => writeFile(join(sessionDir, 'autopilot-state.json'), JSON.stringify(value));
      const next = async () => {
        const result = await capture(() => ultragoalCommand(['complete-goals', '--json']));
        assert.equal(result.exitCode, undefined, result.stderr.join('\n'));
        return JSON.parse(result.stdout.join('\n'));
      };
      try {
        const created = await capture(() => ultragoalCommand(['create-goals', '--brief', 'Implement source and tests']));
        assert.equal(created.exitCode, undefined, created.stderr.join('\n'));
        await state({ mode: 'autopilot', active: true, current_phase: 'ultragoal', session_id: session });
        const first = await next();
        const resumed = await next();
        assert.equal(first.resumed, false);
        assert.equal(resumed.resumed, true);
        for (const output of [first.instruction, resumed.instruction]) {
          assert.match(output, /agent_type: "executor"/);
          assert.match(output, /source or test/);
          assert.match(output, /cleanup and review-fix/);
          assert.match(output, /read-only and Main-owned metadata/i);
          assert.match(output, /ai-slop-cleaner/);
          assert.match(output, /independentReview/);
        }
        const capacityFile = join(stateDir, 'native-subagent-capacity-blocker.json');
        const capacity = { cwd, session_id: session, reason: 'agent_thread_limit_reached', expires_at: '2099-01-01T00:00:00.000Z' };
        await writeFile(capacityFile, JSON.stringify(capacity));
        const blocked = (await next()).instruction;
        assert.match(blocked, /capacity is currently exhausted/);
        assert.match(blocked, /Reuse a reachable executor/);
        assert.doesNotMatch(blocked, /agent_type: "executor"/);
        for (const invalid of [{ ...capacity, session_id: 'foreign' }, { ...capacity, expires_at: '2000-01-01T00:00:00.000Z' }]) {
          await writeFile(capacityFile, JSON.stringify(invalid));
          const unknown = (await next()).instruction;
          assert.doesNotMatch(unknown, /capacity is currently exhausted/);
          assert.match(unknown, /Check that the host exposes native role routing/);
        }
        await rm(capacityFile);
        const unsupportedFile = join(stateDir, NATIVE_SUBAGENT_SUPPORT_BLOCKER_FILE);
        await writeFile(unsupportedFile, JSON.stringify({ status: 'unsupported', reason: 'native_subagents_unsupported', source: 'persisted_support_blocker', cwd, session_id: session, expires_at: '2099-01-01T00:00:00.000Z' }));
        const unsupported = (await next()).instruction;
        assert.match(unsupported, /BLOCKED for product edits/);
        assert.doesNotMatch(unsupported, /agent_type: "executor"/);
        await rm(unsupportedFile);
        for (const invalid of [
          { mode: 'autopilot', active: false, current_phase: 'ultragoal', session_id: session },
          { mode: 'autopilot', active: true, current_phase: 'ralplan', session_id: session },
          { mode: 'autopilot', active: true, current_phase: 'waiting-for-user', session_id: session, state: { deep_interview_question: { previous_phase: 'ultragoal' } } },
          { mode: 'autopilot', active: true, current_phase: 'ultragoal', session_id: 'foreign' },
        ]) {
          await state(invalid);
          assert.doesNotMatch((await next()).instruction, /Autopilot executor handoff/);
        }
        await rm(join(sessionDir, 'autopilot-state.json'));
        await writeFile(join(stateDir, 'autopilot-state.json'), JSON.stringify({ mode: 'autopilot', active: true, current_phase: 'ultragoal' }));
        assert.doesNotMatch((await next()).instruction, /Autopilot executor handoff/);
        const foreignDir = join(stateDir, 'sessions', 'foreign');
        await mkdir(foreignDir, { recursive: true });
        await writeFile(join(foreignDir, 'autopilot-state.json'), JSON.stringify({ mode: 'autopilot', active: true, current_phase: 'ultragoal', session_id: 'foreign' }));
        assert.doesNotMatch((await next()).instruction, /Autopilot executor handoff/);
        delete process.env.OMX_SESSION_ID;
        await rm(join(stateDir, 'session.json'));
        assert.doesNotMatch((await next()).instruction, /Autopilot executor handoff/);
      } finally {
        if (old === undefined) delete process.env.OMX_SESSION_ID; else process.env.OMX_SESSION_ID = old;
      }
    });
  });

  it('checkpoints a goal and reports status as json', async () => {
    await withCwd(async (cwd) => {
      await capture(() => ultragoalCommand(['create-goals', '--brief', '- First milestone']));
      await capture(() => ultragoalCommand(['complete-goals']));
      const goals = JSON.parse(await readFile(join(cwd, '.omx/ultragoal/goals.json'), 'utf-8')) as { codexObjective: string };
      const checkpoint = await capture(() => ultragoalCommand([
        'checkpoint',
        '--goal-id', 'G001-first-milestone',
        '--status', 'complete',
        '--evidence', 'tests passed',
        '--codex-goal-json', JSON.stringify({ goal: { objective: goals.codexObjective, status: 'complete' } }),
        '--quality-gate-json', cleanQualityGate(),
        '--json',
      ]));
      assert.equal(checkpoint.exitCode, undefined);
      const parsed = JSON.parse(checkpoint.stdout.join('\n')) as { summary: { complete: number } };
      assert.equal(parsed.summary.complete, 1);
    });
  });

  it('prints explicit terminal cleanup after final checkpoint without claiming hidden clear', async () => {
    await withCwd(async (cwd) => {
      await capture(() => ultragoalCommand(['create-goals', '--brief', '- Final milestone']));
      await capture(() => ultragoalCommand(['complete-goals']));
      const goals = JSON.parse(await readFile(join(cwd, '.omx/ultragoal/goals.json'), 'utf-8')) as { codexObjective: string };

      const checkpoint = await capture(() => ultragoalCommand([
        'checkpoint',
        '--goal-id', 'G001-final-milestone',
        '--status', 'complete',
        '--evidence', 'tests and final review passed',
        '--codex-goal-json', JSON.stringify({ goal: { objective: goals.codexObjective, status: 'complete' } }),
        '--quality-gate-json', cleanQualityGate(),
      ]));

      const output = checkpoint.stdout.join('\n');
      assert.equal(checkpoint.exitCode, undefined);
      assert.match(output, /Terminal next step for another goal in this same Codex thread\/session: run \/goal clear/);
      assert.match(output, /OMX shell commands and hooks do not call \/goal clear or hidden thread\/goal\/clear routes/);
      assert.doesNotMatch(output, /cleared Codex goal state/i);
    });
  });

  it('places completed-goal preflight remediation before create_goal guidance', async () => {
    await withCwd(async () => {
      await capture(() => ultragoalCommand(['create-goals', '--brief', '- First milestone']));
      const next = await capture(() => ultragoalCommand(['complete-goals']));
      const output = next.stdout.join('\n');

      assert.match(output, /get_goal reports status complete before create_goal/);
      assert.match(output, /Run \/goal clear in the Codex UI before starting another goal/);
      assert.ok(output.indexOf('get_goal reports status complete before create_goal') < output.indexOf('create_goal payload'));
      assert.match(output, /OMX did not and cannot clear hidden Codex goal state/);
    });
  });

  it('reports artifact-backed completion when Codex goal DB schema is unavailable', async () => {
    await withCwd(async (cwd) => {
      await capture(() => ultragoalCommand(['create-goals', '--brief', '- First milestone']));
      await capture(() => ultragoalCommand(['complete-goals']));
      const goals = JSON.parse(await readFile(join(cwd, '.omx/ultragoal/goals.json'), 'utf-8')) as { codexObjective: string };

      const checkpoint = await capture(() => ultragoalCommand([
        'checkpoint',
        '--goal-id', 'G001-first-milestone',
        '--status', 'complete',
        '--evidence', 'tests passed',
        '--codex-goal-json', JSON.stringify({ goal: { objective: goals.codexObjective, status: 'complete' } }),
        '--quality-gate-json', cleanQualityGate(),
      ]));
      assert.equal(checkpoint.exitCode, undefined);

      const status = await capture(() => ultragoalCommand([
        'status',
        '--codex-goal-json',
        JSON.stringify({ error: 'SqliteError: no such table: thread_goals' }),
        '--json',
      ]));
      assert.equal(status.exitCode, undefined);
      const parsed = JSON.parse(status.stdout.join('\n')) as {
        summary: { complete: number; aggregateComplete: boolean; artifactComplete: boolean };
        codexGoalFallback?: { status: string; reason: string; message: string };
        reconciliation?: { ok: boolean; warnings: string[]; snapshot: { unavailableReason?: string } };
      };
      assert.equal(parsed.summary.complete, 1);
      assert.equal(parsed.summary.aggregateComplete, true);
      assert.equal(parsed.summary.artifactComplete, true);
      assert.equal(parsed.codexGoalFallback?.status, 'codex_goal_reconciliation_unavailable');
      assert.equal(parsed.codexGoalFallback?.reason, 'db_schema_context_error');
      assert.match(parsed.codexGoalFallback?.message ?? '', /artifact-backed Ultragoal status remains available/);
      assert.equal(parsed.reconciliation?.ok, true);
      assert.equal(parsed.reconciliation?.snapshot.unavailableReason, 'db_schema_context_error');

      const human = await capture(() => ultragoalCommand([
        'status',
        '--codex-goal-json',
        JSON.stringify({ error: 'SQL error: no such table: thread_goals' }),
      ]));
      const output = human.stdout.join('\n');
      assert.match(output, /ultragoal aggregate product: complete/);
      assert.match(output, /codex goal fallback: Codex goal DB\/schema\/context is unavailable/);
      assert.match(output, /codex goal warning: .*no such table: thread_goals/);
    });
  });

  it('reports native get_goal tool catalog unavailability without claiming goal completion', async () => {
    await withCwd(async () => {
      await capture(() => ultragoalCommand(['create-goals', '--brief', '- First milestone']));
      await capture(() => ultragoalCommand(['complete-goals']));
      const status = await capture(() => ultragoalCommand([
        'status', '--codex-goal-json',
        JSON.stringify({ error: 'INVALID_ARGUMENT: Native nested tool inventory did not return one matching catalog record' }),
        '--json',
      ]));
      assert.equal(status.exitCode, undefined);
      const parsed = JSON.parse(status.stdout.join('\n')) as {
        summary: { complete: number }; codexGoalFallback?: { reason: string; message: string };
      };
      assert.equal(parsed.summary.complete, 0);
      assert.equal(parsed.codexGoalFallback?.reason, 'tool_unavailable');
      assert.match(parsed.codexGoalFallback?.message ?? '', /native tool catalog/);
    });
  });

  it('issue #5122: proceeds with the normal handoff for the reported goals=true and defer_goal_tools=true configuration', async () => {
    await withCwd(async (cwd) => {
      await withProjectScopeConfig(cwd, '[features]\ngoals = true\ndefer_goal_tools = true\n');

      const created = await capture(() => ultragoalCommand(['create-goals', '--brief', '- First milestone']));
      assert.equal(created.exitCode, undefined);
      const next = await capture(() => ultragoalCommand(['complete-goals']));
      assert.equal(next.exitCode, undefined, next.stderr.join('\n'));
      const output = next.stdout.join('\n');
      assert.match(output, /Ultragoal aggregate-goal handoff/);
      assert.match(output, /First call get_goal/);
      assert.match(output, /create_goal payload:/);

      const plan = JSON.parse(await readFile(join(cwd, '.omx/ultragoal/goals.json'), 'utf-8')) as {
        goals: Array<{ status: string }>;
        activeGoalId?: string;
      };
      assert.equal(plan.goals[0]?.status, 'in_progress');
      assert.equal(plan.activeGoalId, 'G001-first-milestone');
    });
  });

  it('issue #5122: blocks on effective goals=false before any story advances and leaves plan and ledger byte-identical', async () => {
    await withCwd(async (cwd) => {
      await withCodexHome(cwd, '[features]\ngoals = false\n', async () => {
        const created = await capture(() => ultragoalCommand(['create-goals', '--brief', '- First milestone']));
        assert.equal(created.exitCode, undefined);
        const goalsPath = join(cwd, '.omx/ultragoal/goals.json');
        const ledgerPath = join(cwd, '.omx/ultragoal/ledger.jsonl');
        const goalsBefore = await readFile(goalsPath, 'utf-8');
        const ledgerBefore = await readFile(ledgerPath, 'utf-8');

        const next = await capture(() => ultragoalCommand(['complete-goals']));
        assert.equal(next.exitCode, 1);
        const stderr = next.stderr.join('\n');
        assert.match(stderr, /get_goal, create_goal, and update_goal/);
        assert.match(stderr, /effectively disables \[features\]\.goals/);
        assert.match(stderr, /setting \[features\]\.goals = true/);
        assert.match(stderr, /refreshing the chat with `\/goal`/);
        assert.match(stderr, /No Ultragoal story was marked in_progress/);

        assert.equal(await readFile(goalsPath, 'utf-8'), goalsBefore);
        assert.equal(await readFile(ledgerPath, 'utf-8'), ledgerBefore);
        const plan = JSON.parse(goalsBefore) as { goals: Array<{ status: string }>; activeGoalId?: string };
        assert.equal(plan.goals[0]?.status, 'pending');
        assert.equal(plan.activeGoalId, undefined);
        assert.doesNotMatch(plan.goals.map((goal) => goal.status).join(','), /in_progress|complete/);

        const status = await capture(() => ultragoalCommand(['status', '--json']));
        assert.equal(status.exitCode, undefined);
        const parsed = JSON.parse(status.stdout.join('\n')) as { summary: { complete: number; inProgress: number } };
        assert.equal(parsed.summary.complete, 0);
        assert.equal(parsed.summary.inProgress, 0);
      });
    });
  });

  it('issue #5122: starts and resumes with confirmed goal tools when a launch override replaces goals=false', async () => {
    await withCwd(async (cwd) => {
      await withCodexHome(cwd, '[features]\ngoals = false\n', async () => {
        await capture(() => ultragoalCommand(['create-goals', '--brief', '- First milestone']));
        const blocked = await capture(() => ultragoalCommand(['complete-goals']));
        assert.equal(blocked.exitCode, 1);
        assert.match(blocked.stderr.join('\n'), /--goal-tools-confirmed/);

        for (const attempt of ['start', 'resume']) {
          const next = await capture(() => ultragoalCommand(['complete-goals', '--goal-tools-confirmed']));
          assert.equal(next.exitCode, undefined, `${attempt}: ${next.stderr.join('\n')}`);
          assert.match(next.stdout.join('\n'), /First call get_goal/);
        }
        const plan = JSON.parse(await readFile(join(cwd, '.omx/ultragoal/goals.json'), 'utf-8')) as {
          goals: Array<{ status: string; attempt: number }>;
        };
        assert.equal(plan.goals[0]?.status, 'in_progress');
        assert.equal(plan.goals[0]?.attempt, 1);
      });
    });
  });

  it('issue #5122: blocks retry-failed without a retry ledger entry when goals are disabled', async () => {
    await withCwd(async (cwd) => {
      await withProjectScopeConfig(cwd, '[features]\ngoals = false\n');
      const created = await capture(() => ultragoalCommand(['create-goals', '--brief', '- First milestone']));
      assert.equal(created.exitCode, undefined);
      const goalsPath = join(cwd, '.omx/ultragoal/goals.json');
      const ledgerPath = join(cwd, '.omx/ultragoal/ledger.jsonl');
      const plan = JSON.parse(await readFile(goalsPath, 'utf-8')) as {
        goals: Array<Record<string, unknown>>;
        updatedAt?: string;
      };
      const first = plan.goals[0];
      assert.ok(first);
      first.status = 'failed';
      first.attempt = 1;
      first.failedAt = '2026-01-01T00:00:00.000Z';
      first.failureReason = 'synthetic retry fixture';
      await writeFile(goalsPath, `${JSON.stringify(plan, null, 2)}\n`);
      const goalsBefore = await readFile(goalsPath, 'utf-8');
      const ledgerBefore = await readFile(ledgerPath, 'utf-8');

      const retried = await capture(() => ultragoalCommand(['complete-goals', '--retry-failed']));
      assert.equal(retried.exitCode, 1);
      assert.match(retried.stderr.join('\n'), /\[features\]\.goals = true/);
      assert.equal(await readFile(goalsPath, 'utf-8'), goalsBefore);
      assert.equal(await readFile(ledgerPath, 'utf-8'), ledgerBefore);
      assert.doesNotMatch(await readFile(ledgerPath, 'utf-8'), /goal_retried|goal_started/);
      const after = JSON.parse(await readFile(goalsPath, 'utf-8')) as { goals: Array<{ status: string }> };
      assert.equal(after.goals[0]?.status, 'failed');
    });
  });

  it('issue #5122: proceeds without config and with an unparsable config instead of treating absence as failure', async () => {
    await withCwd(async (cwd) => {
      const home = join(cwd, 'empty-codex-home');
      await mkdir(home, { recursive: true });
      const previous = process.env.CODEX_HOME;
      process.env.CODEX_HOME = home;
      try {
        await capture(() => ultragoalCommand(['create-goals', '--brief', '- First milestone']));
        const next = await capture(() => ultragoalCommand(['complete-goals']));
        assert.equal(next.exitCode, undefined, next.stderr.join('\n'));
        const plan = JSON.parse(await readFile(join(cwd, '.omx/ultragoal/goals.json'), 'utf-8')) as { goals: Array<{ status: string }> };
        assert.equal(plan.goals[0]?.status, 'in_progress');
      } finally {
        if (previous === undefined) delete process.env.CODEX_HOME;
        else process.env.CODEX_HOME = previous;
      }
    });

    await withCwd(async (cwd) => {
      await withProjectScopeConfig(cwd, '[features\ngoals = false\n');
      await capture(() => ultragoalCommand(['create-goals', '--brief', '- First milestone']));
      const next = await capture(() => ultragoalCommand(['complete-goals']));
      assert.equal(next.exitCode, undefined, next.stderr.join('\n'));
      const plan = JSON.parse(await readFile(join(cwd, '.omx/ultragoal/goals.json'), 'utf-8')) as { goals: Array<{ status: string }> };
      assert.equal(plan.goals[0]?.status, 'in_progress');
    });
  });

  it('issue #5122: keeps goal: null and available-tool runtime errors distinct from goal-tool absence', async () => {
    await withCwd(async () => {
      await capture(() => ultragoalCommand(['create-goals', '--brief', '- First milestone']));
      const next = await capture(() => ultragoalCommand(['complete-goals']));
      assert.equal(next.exitCode, undefined, next.stderr.join('\n'));

      const nullStatus = await capture(() => ultragoalCommand([
        'status', '--codex-goal-json', JSON.stringify({ goal: null }), '--json',
      ]));
      assert.equal(nullStatus.exitCode, undefined);
      const nullParsed = JSON.parse(nullStatus.stdout.join('\n')) as {
        codexGoalFallback?: unknown;
        reconciliation?: { snapshot: { available: boolean; unavailableReason?: string }; warnings: string[] };
      };
      assert.equal(nullParsed.codexGoalFallback, undefined);
      assert.equal(nullParsed.reconciliation?.snapshot.available, false);
      assert.equal(nullParsed.reconciliation?.snapshot.unavailableReason, undefined);
      assert.match(nullParsed.reconciliation?.warnings.join('\n') ?? '', /call get_goal/);

      const errorStatus = await capture(() => ultragoalCommand([
        'status', '--codex-goal-json', JSON.stringify({ error: 'runtime get_goal failure' }), '--json',
      ]));
      assert.equal(errorStatus.exitCode, undefined);
      const errorParsed = JSON.parse(errorStatus.stdout.join('\n')) as {
        codexGoalFallback?: unknown;
        reconciliation?: { snapshot: { available: boolean; unavailableReason?: string }; warnings: string[] };
      };
      assert.equal(errorParsed.codexGoalFallback, undefined);
      assert.equal(errorParsed.reconciliation?.snapshot.available, false);
      assert.equal(errorParsed.reconciliation?.snapshot.unavailableReason, 'tool_error');
      assert.match(errorParsed.reconciliation?.warnings.join('\n') ?? '', /runtime get_goal failure/);
    });
  });

  it('issue #5122: does not mark a story complete or infer completion from shell state when the native snapshot is unavailable', async () => {
    await withCwd(async (cwd) => {
      await withProjectScopeConfig(cwd, '[features]\ngoals = true\ndefer_goal_tools = true\n');
      await capture(() => ultragoalCommand(['create-goals', '--brief', '- First milestone']));
      const next = await capture(() => ultragoalCommand(['complete-goals']));
      assert.equal(next.exitCode, undefined, next.stderr.join('\n'));
      const goalsPath = join(cwd, '.omx/ultragoal/goals.json');
      const before = await readFile(goalsPath, 'utf-8');

      const checkpoint = await capture(() => ultragoalCommand([
        'checkpoint', '--goal-id', 'G001-first-milestone', '--status', 'complete',
        '--evidence', 'validated by local shell inspection',
      ]));
      assert.equal(checkpoint.exitCode, 1);
      assert.match(checkpoint.stderr.join('\n'), /Codex goal snapshot is absent/);
      assert.equal(await readFile(goalsPath, 'utf-8'), before);

      const status = await capture(() => ultragoalCommand(['status', '--json']));
      const parsed = JSON.parse(status.stdout.join('\n')) as { summary: { complete: number; aggregateComplete: boolean; artifactComplete: boolean } };
      assert.equal(parsed.summary.complete, 0);
      assert.equal(parsed.summary.aggregateComplete, false);
      assert.equal(parsed.summary.artifactComplete, false);
    });
  });

  it('labels aggregate product completion separately from microgoal bookkeeping status', async () => {
    await withCwd(async () => {
      const taskObjective = 'Fix ultragoal task-scoped goal reconciliation.';
      await capture(() => ultragoalCommand(['create-goals', '--brief', taskObjective, '--goal', 'First::Synthetic slice 1.', '--goal', 'Second::Synthetic slice 2.']));
      await capture(() => ultragoalCommand(['complete-goals']));

      const checkpoint = await capture(() => ultragoalCommand([
        'checkpoint',
        '--goal-id', 'G001-first',
        '--status', 'complete',
        '--evidence', 'Actual planned work done for .omx/ultragoal/goals.json G001-first; validation complete; reviews clean.',
        '--codex-goal-json', JSON.stringify({ goal: { objective: taskObjective, status: 'complete' } }),
        '--quality-gate-json', cleanQualityGate(),
      ]));
      assert.equal(checkpoint.exitCode, undefined);

      const status = await capture(() => ultragoalCommand(['status']));
      const output = status.stdout.join('\n');
      assert.match(output, /ultragoal aggregate product: complete/);
      assert.match(output, /microgoal ledger bookkeeping \(progress-only\): 1\/2 complete, 1 pending, 0 in progress/);
    });
  });

  it('issue #5032: reconciles completed aggregate plan when a superseded microgoal remains raw in_progress', async () => {
    await withCwd(async (cwd) => {
      const now = '2026-12-29T00:00:00.000Z';
      const codexObjective = 'Complete the durable ultragoal plan in .omx/ultragoal/goals.json.';
      const plan = {
        version: 1,
        createdAt: now,
        updatedAt: now,
        briefPath: '.omx/ultragoal/brief.md',
        goalsPath: '.omx/ultragoal/goals.json',
        ledgerPath: '.omx/ultragoal/ledger.jsonl',
        codexGoalMode: 'aggregate',
        codexObjective,
        aggregateCompletion: { status: 'complete', completedAt: now, evidence: 'aggregate complete' },
        goals: [
          {
            id: 'G001-original',
            title: 'Original slice',
            objective: 'Implement the original slice.',
            status: 'in_progress',
            steeringStatus: 'superseded',
            supersededBy: ['G002-replacement'],
            attempt: 1,
            createdAt: now,
            updatedAt: now,
            startedAt: now,
          },
          {
            id: 'G002-replacement',
            title: 'Replacement slice',
            objective: 'Implement the replacement slice.',
            status: 'complete',
            supersedes: ['G001-original'],
            attempt: 1,
            createdAt: now,
            updatedAt: now,
            completedAt: now,
            evidence: 'replacement complete',
          },
        ],
      };
      await mkdir(join(cwd, '.omx', 'ultragoal'), { recursive: true });
      await writeFile(join(cwd, '.omx', 'ultragoal', 'goals.json'), `${JSON.stringify(plan, null, 2)}\n`);

      const status = await capture(() => ultragoalCommand([
        'status',
        '--codex-goal-json',
        JSON.stringify({ goal: { objective: codexObjective, status: 'complete' } }),
        '--json',
      ]));
      assert.equal(status.exitCode, undefined);
      const parsed = JSON.parse(status.stdout.join('\n')) as {
        summary: { aggregateComplete: boolean; artifactComplete: boolean; activeGoalId?: string };
        reconciliation?: { ok: boolean; errors: string[] };
      };
      assert.equal(parsed.summary.aggregateComplete, true);
      assert.equal(parsed.summary.artifactComplete, true);
      assert.equal(parsed.summary.activeGoalId, undefined);
      assert.equal(parsed.reconciliation?.ok, true);
      assert.deepEqual(parsed.reconciliation?.errors, []);
    });
  });

  it('steers ultragoal plans through structured CLI fields with audit output', async () => {
    await withCwd(async (cwd) => {
      await capture(() => ultragoalCommand(['create-goals', '--brief', '- CLI bridge']));
      const steered = await capture(() => ultragoalCommand([
        'steer',
        '--kind', 'add_subgoal',
        '--title', 'Prompt submit bridge',
        '--objective', 'Implement bounded prompt-submit bridge behavior.',
        '--evidence', '.omx/ultragoal G002-cli-and-prompt-submit-bridge needs a structured CLI bridge before hook wiring.',
        '--rationale', 'A structured CLI mutation keeps steering explicit and audited without broad natural-language mutation.',
        '--idempotency-key', 'g002-cli-add-subgoal',
        '--json',
      ]));

      assert.equal(steered.exitCode, undefined);
      const parsed = JSON.parse(steered.stdout.join('\n')) as {
        accepted: boolean;
        deduped: boolean;
        audit: { kind: string; source: string; idempotencyKey: string };
        summary: { pending: number };
      };
      assert.equal(parsed.accepted, true);
      assert.equal(parsed.deduped, false);
      assert.equal(parsed.audit.kind, 'add_subgoal');
      assert.equal(parsed.audit.source, 'cli');
      assert.equal(parsed.audit.idempotencyKey, 'g002-cli-add-subgoal');
      assert.equal(parsed.summary.pending, 2);

      const ledger = await readFile(join(cwd, '.omx/ultragoal/ledger.jsonl'), 'utf-8');
      assert.match(ledger, /"event":"steering_accepted"/);
      assert.match(ledger, /g002-cli-add-subgoal/);
    });
  });

  for (const kind of ['split_subgoal', 'mark_blocked_superseded']) {
    const directive = {
      kind, targetGoalId: 'G001-parent',
      evidence: 'Build and test are separate steps.', rationale: 'Verify each step independently.',
    };
    const create = ['create-goals', '--brief', 'Budget check', '--goal', 'Parent::Parent work.', '--codex-goal-mode', 'per-story'];
    const steer = (children: object[]) => capture(() => ultragoalCommand([
      'steer', '--directive-json', JSON.stringify({ ...directive, after: { children } }), '--json',
    ]));

    for (const tokenBudget of [6400, undefined]) {
      it(`${kind} preserves child budgets on start and resume (Build: ${tokenBudget ?? 'omitted'})`, async () => {
        await withCwd(async (cwd) => {
          await capture(() => ultragoalCommand(create));
          const result = await steer([
            { title: 'Build', objective: 'Build the package.', tokenBudget },
            { title: 'Test', objective: 'Run the tests.', tokenBudget: 3200 },
          ]);
          assert.equal(result.exitCode, undefined, result.stderr.join('\n'));
          const { accepted, plan } = JSON.parse(result.stdout.join('\n'));
          assert.equal(accepted, true);
          const children = plan.goals.slice(1);
          assert.deepEqual(children.map((child: { tokenBudget?: number }) => child.tokenBudget), [tokenBudget, 3200]);
          assert.deepEqual(JSON.parse(await readFile(join(cwd, plan.goalsPath), 'utf8')), plan);
          const ledger = await readFile(join(cwd, plan.ledgerPath), 'utf8');
          const entry = JSON.parse(ledger.trim().split('\n').at(-1)!);
          assert.equal(entry.event, 'steering_accepted');
          assert.deepEqual(entry.steering.after.children, children);

          for (const resumed of [false, true]) {
            const next = await capture(() => ultragoalCommand(['complete-goals', '--json']));
            const handoff = JSON.parse(next.stdout.join('\n'));
            assert.equal(handoff.resumed, resumed);
            assert.equal(handoff.goal.id, 'G002-build');
            const payload = handoff.instruction.split('create_goal payload:\n')[1].split('\n\n')[0];
            assert.deepEqual(JSON.parse(payload), tokenBudget === undefined
              ? { objective: 'Build the package.' }
              : { objective: 'Build the package.', token_budget: 6400 });
          }
        });
      });
    }

    it(`${kind} rejects the whole batch for an invalid child tokenBudget`, async () => {
      await withCwd(async (cwd) => {
        await capture(() => ultragoalCommand(create));
        const goalsPath = join(cwd, '.omx/ultragoal/goals.json');
        const before = await readFile(goalsPath, 'utf8');
        const invalid = [0, -1, 1.5, '6400', null, true, Number.MAX_SAFE_INTEGER + 1];
        for (const tokenBudget of invalid) {
          const result = await steer([
            { title: 'Build', objective: 'Build the package.', tokenBudget: 6400 },
            { title: 'Test', objective: 'Run the tests.', tokenBudget },
          ]);
          assert.equal(result.exitCode, 1, `tokenBudget: ${JSON.stringify(tokenBudget)}`);
          const rejected = JSON.parse(result.stdout.join('\n'));
          assert.equal(rejected.accepted, false);
          assert.match(rejected.rejectedReasons.join('\n'), /tokenBudget/);
          assert.deepEqual(rejected.plan, JSON.parse(before));
        }
        assert.equal(await readFile(goalsPath, 'utf8'), before);
        const ledger = await readFile(join(cwd, '.omx/ultragoal/ledger.jsonl'), 'utf8');
        const events = ledger.trim().split('\n').map(line => JSON.parse(line).event);
        assert.deepEqual(events, ['plan_created', ...invalid.map(() => 'steering_rejected')]);
        const next = await capture(() => ultragoalCommand(['complete-goals', '--json']));
        assert.equal(JSON.parse(next.stdout.join('\n')).goal.id, 'G001-parent');
      });
    });
  }

  it('dedupes structured CLI steering by idempotency key', async () => {
    await withCwd(async () => {
      await capture(() => ultragoalCommand(['create-goals', '--brief', '- CLI bridge']));
      const args = [
        'steer',
        '--kind', 'add_subgoal',
        '--title', 'Prompt submit bridge',
        '--objective', 'Implement bounded prompt-submit bridge behavior.',
        '--evidence', '.omx/ultragoal G002-cli-and-prompt-submit-bridge evidence.',
        '--rationale', 'Explicit structured steering should be idempotent.',
        '--idempotency-key', 'same-cli-steer',
        '--json',
      ];

      await capture(() => ultragoalCommand(args));
      const second = await capture(() => ultragoalCommand(args));
      const parsed = JSON.parse(second.stdout.join('\n')) as { accepted: boolean; deduped: boolean; summary: { pending: number } };
      assert.equal(parsed.accepted, true);
      assert.equal(parsed.deduped, true);
      assert.equal(parsed.summary.pending, 2);
    });
  });

  it('rejects broad natural-language steering instead of guessing mutations', async () => {
    await withCwd(async () => {
      await capture(() => ultragoalCommand(['create-goals', '--brief', '- CLI bridge']));
      const rejected = await capture(() => ultragoalCommand(['steer', 'please rewrite goals however seems best']));

      assert.equal(rejected.exitCode, 1);
      assert.match(rejected.stderr.join('\n'), /rejects broad natural-language mutation requests/);
    });
  });

  it('rejects legacy proposal json with an invalid steering kind', async () => {
    await withCwd(async () => {
      await capture(() => ultragoalCommand(['create-goals', '--brief', '- CLI bridge']));
      const rejected = await capture(() => ultragoalCommand([
        'steer',
        '--proposal',
        JSON.stringify({
          kind: 'make_goal_easier',
          source: 'cli',
          evidence: 'The proposal came from a stale integration path.',
          rationale: 'Invalid mutation kinds must not bypass the structured allowlist.',
        }),
        '--json',
      ]));

      assert.equal(rejected.exitCode, 1);
      assert.match(rejected.stderr.join('\n'), /Invalid --kind: make_goal_easier/);
    });
  });

  it('rejects invalid steering source and reports the accepted audit source', async () => {
    await withCwd(async () => {
      await capture(() => ultragoalCommand(['create-goals', '--brief', '- CLI bridge']));
      const invalid = await capture(() => ultragoalCommand([
        'steer',
        '--kind', 'annotate_ledger',
        '--source', 'forged',
        '--evidence', '.omx/ultragoal G002 invalid source evidence.',
        '--rationale', 'Invalid sources must not enter the steering audit.',
        '--json',
      ]));

      assert.equal(invalid.exitCode, 1);
      assert.match(invalid.stderr.join('\n'), /Invalid --source: forged/);

      const accepted = await capture(() => ultragoalCommand([
        'steer',
        '--kind', 'annotate_ledger',
        '--source', 'finding',
        '--evidence', '.omx/ultragoal G002 reviewer finding evidence.',
        '--rationale', 'The CLI should report the actual accepted audit source.',
        '--json',
      ]));
      assert.equal(accepted.exitCode, undefined);
      const parsed = JSON.parse(accepted.stdout.join('\n')) as { audit: { source: string } };
      assert.equal(parsed.audit.source, 'finding');
    });
  });

  it('accepts --target-goal-ids from the steer usage like directive targetGoalIds', async () => {
    await withCwd(async (cwd) => {
      await capture(() => ultragoalCommand(['create-goals', '--brief', '- CLI bridge\n- Prompt bridge']));
      const plan = JSON.parse(await readFile(join(cwd, '.omx/ultragoal/goals.json'), 'utf-8')) as { goals: Array<{ id: string }> };
      const pendingId = plan.goals[1].id;
      const steered = await capture(() => ultragoalCommand([
        'steer',
        '--kind', 'revise_pending_wording',
        '--target-goal-ids', `${pendingId}`,
        '--title', 'Prompt submit bridge',
        '--evidence', `.omx/ultragoal ${pendingId} wording is too vague for the prompt-submit bridge.`,
        '--rationale', 'Clearer pending wording keeps the bridge scope explicit.',
        '--json',
      ]));

      assert.equal(steered.exitCode, undefined, steered.stderr.join('\n'));
      const parsed = JSON.parse(steered.stdout.join('\n')) as { accepted: boolean; audit: { targetGoalIds: string[] } };
      assert.equal(parsed.accepted, true);
      assert.deepEqual(parsed.audit.targetGoalIds, [pendingId]);

      const rejected = await capture(() => ultragoalCommand([
        'steer',
        '--kind', 'revise_pending_wording',
        '--target-goal-ids', 'G999-missing,G998-missing',
        '--title', 'New title',
        '--evidence', '.omx/ultragoal G999-missing invalid target evidence.',
        '--rationale', 'Unknown ids passed through --target-goal-ids must be rejected by id, not as free text.',
        '--json',
      ]));
      assert.equal(rejected.exitCode, 1);
      assert.doesNotMatch(rejected.stderr.join('\n'), /natural-language/);
      const rejectedParsed = JSON.parse(rejected.stdout.join('\n')) as { accepted: boolean; rejectedReasons: string[] };
      assert.equal(rejectedParsed.accepted, false);
      assert.match(rejectedParsed.rejectedReasons.join('\n'), /G999-missing/);

      // Every listed id is checked, not only the first.
      const mixed = await capture(() => ultragoalCommand([
        'steer',
        '--kind', 'annotate_ledger',
        '--target-goal-ids', `${pendingId},G999-missing`,
        '--evidence', `.omx/ultragoal ${pendingId} and G999-missing ledger note.`,
        '--rationale', 'A missing second target must reject the whole mutation.',
        '--json',
      ]));
      assert.equal(mixed.exitCode, 1, mixed.stdout.join('\n'));
      const mixedParsed = JSON.parse(mixed.stdout.join('\n')) as { accepted: boolean; rejectedReasons: string[] };
      assert.equal(mixedParsed.accepted, false);
      assert.match(mixedParsed.rejectedReasons.join('\n'), /G999-missing/);
    });
  });

  it('surfaces rejected structured steering audit results', async () => {
    await withCwd(async () => {
      await capture(() => ultragoalCommand(['create-goals', '--brief', '- CLI bridge']));
      const rejected = await capture(() => ultragoalCommand([
        'steer',
        '--kind', 'revise_pending_wording',
        '--target-goal-id', 'G999-missing',
        '--evidence', '.omx/ultragoal G002-cli-and-prompt-submit-bridge invalid target evidence.',
        '--rationale', 'This intentionally uses a missing goal to prove rejection audit output.',
        '--title', 'New title',
        '--json',
      ]));

      assert.equal(rejected.exitCode, 1);
      const parsed = JSON.parse(rejected.stdout.join('\n')) as {
        accepted: boolean;
        rejectedReasons: string[];
        audit: { kind: string; source: string; targetGoalId: string };
      };
      assert.equal(parsed.accepted, false);
      assert.equal(parsed.audit.kind, 'revise_pending_wording');
      assert.equal(parsed.audit.source, 'cli');
      assert.equal(parsed.audit.targetGoalId, 'G999-missing');
      assert.match(parsed.rejectedReasons.join(' | '), /unknown/);
    });
  });

  for (const [flag, args] of [
    ['--objective', ['add-goal', '--title', 'Test', '--objective', '--json']],
    ['--objective', ['add-goal', '--title', 'Test', '--objective=']],
    ['--goal', ['create-goals', '--brief', 'Replacement', '--goal', '--force', '--json']],
  ] as const) {
    it(`#5034: preserves existing artifacts on invalid ${JSON.stringify(args)}`, async () => {
      await withCwd(async (cwd) => {
        const created = await capture(() => ultragoalCommand(['create-goals', '--brief', 'Original']));
        assert.equal(created.exitCode, undefined, created.stderr.join('\n'));
        const snapshot = () => Promise.all(['brief.md', 'goals.json', 'ledger.jsonl'].map(
          name => readFile(join(cwd, '.omx/ultragoal', name)),
        ));
        const before = await snapshot();
        const result = await capture(() => ultragoalCommand([...args]));
        assert.equal(result.exitCode, 1);
        assert.ok(result.stderr.join('\n').includes(`Missing value for ${flag}.`));
        assert.deepEqual(await snapshot(), before);
      });
    });
  }

  it('adds goals through the command surface', async () => {
    await withCwd(async () => {
      await capture(() => ultragoalCommand(['create-goals', '--brief', '- First milestone']));
      const added = await capture(() => ultragoalCommand([
        'add-goal',
        '--title', 'Resolve final code-review blockers',
        '--objective', 'Fix blockers and rerun gates.',
        '--evidence', 'review findings',
        '--json',
      ]));

      assert.equal(added.exitCode, undefined);
      const parsed = JSON.parse(added.stdout.join('\n')) as { addedGoal: { id: string; status: string }; summary: { pending: number } };
      assert.equal(parsed.addedGoal.id, 'G002-resolve-final-code-review-blockers');
      assert.equal(parsed.addedGoal.status, 'pending');
      assert.equal(parsed.summary.pending, 2);
    });
  });

  it('threads explicit token budgets through per-story create-goals and add-goal', async () => {
    await withCwd(async (cwd) => {
      const created = await capture(() => ultragoalCommand([
        'create-goals',
        '--brief', 'Budget check',
        '--codex-goal-mode', 'per-story',
        '--goal', 'Build::Build the package.',
        '--token-budget', '6400',
        '--json',
      ]));
      assert.equal(created.exitCode, undefined, created.stderr.join('\n'));

      const added = await capture(() => ultragoalCommand([
        'add-goal',
        '--title', 'Test',
        '--objective', 'Run the tests.',
        '--token-budget=3200',
        '--json',
      ]));
      assert.equal(added.exitCode, undefined, added.stderr.join('\n'));

      const plan = JSON.parse(await readFile(join(cwd, '.omx/ultragoal/goals.json'), 'utf-8')) as {
        goals: Array<{ id: string; tokenBudget?: number }>;
      };
      assert.deepEqual(plan.goals.map((goal) => [goal.id, goal.tokenBudget]), [
        ['G001-build', 6400],
        ['G002-test', 3200],
      ]);

      const started = await capture(() => ultragoalCommand(['complete-goals']));
      assert.equal(started.exitCode, undefined, started.stderr.join('\n'));
      const handoff = started.stdout.join('\n');
      assert.match(handoff, /"token_budget": 6400/);
      assert.doesNotMatch(handoff, /"token_budget": 3200/);

      const resumed = await capture(() => ultragoalCommand(['complete-goals']));
      assert.equal(resumed.exitCode, undefined, resumed.stderr.join('\n'));
      assert.match(resumed.stdout.join('\n'), /"token_budget": 6400/);
    });
  });

  it('stores one plan-level token budget for aggregate create-goals and omits it from stories', async () => {
    await withCwd(async (cwd) => {
      const created = await capture(() => ultragoalCommand([
        'create-goals',
        '- First milestone\n- Second milestone',
        '--token-budget', '9000',
      ]));
      assert.equal(created.exitCode, undefined, created.stderr.join('\n'));
      assert.equal((await readFile(join(cwd, '.omx/ultragoal/brief.md'), 'utf-8')).trim(), '- First milestone\n- Second milestone');

      const plan = JSON.parse(await readFile(join(cwd, '.omx/ultragoal/goals.json'), 'utf-8')) as {
        codexGoalMode: string;
        tokenBudget?: number;
        goals: Array<{ tokenBudget?: number }>;
      };
      assert.equal(plan.codexGoalMode, 'aggregate');
      assert.equal(plan.goals.length, 2);
      assert.equal(plan.tokenBudget, 9000);
      assert.equal(plan.goals.every((goal) => goal.tokenBudget === undefined), true);

      const started = await capture(() => ultragoalCommand(['complete-goals']));
      assert.equal(started.exitCode, undefined, started.stderr.join('\n'));
      const handoff = started.stdout.join('\n');
      assert.equal((handoff.match(/token_budget/g) ?? []).length, 1);
      assert.match(handoff, /"token_budget": 9000/);
    });
  });

  it('rejects add-goal --token-budget in aggregate mode before writing', async () => {
    await withCwd(async (cwd) => {
      await capture(() => ultragoalCommand(['create-goals', '--brief', '- First milestone', '--token-budget', '6400']));
      const goalsPath = join(cwd, '.omx/ultragoal/goals.json');
      const before = await readFile(goalsPath, 'utf-8');

      const rejected = await capture(() => ultragoalCommand([
        'add-goal',
        '--title', 'Later',
        '--objective', 'Append later.',
        '--token-budget=3200',
      ]));

      assert.equal(rejected.exitCode, 1);
      const stderr = rejected.stderr.join('\n');
      assert.match(stderr, /--token-budget/);
      assert.match(stderr, /aggregate/);
      assert.match(stderr, /run budget/);
      assert.equal(await readFile(goalsPath, 'utf-8'), before);
    });
  });

  it('rejects --token-budget for a multi-story per-story create-goals before writing', async () => {
    await withCwd(async (cwd) => {
      const rejected = await capture(() => ultragoalCommand([
        'create-goals',
        '--brief', '- First milestone\n- Second milestone',
        '--codex-goal-mode', 'per-story',
        '--token-budget', '6400',
      ]));

      assert.equal(rejected.exitCode, 1);
      const stderr = rejected.stderr.join('\n');
      assert.match(stderr, /per-story/);
      assert.match(stderr, /individually/);
      assert.match(stderr, /add-goal/);
      assert.equal(existsSync(join(cwd, '.omx/ultragoal/brief.md')), false);
      assert.equal(existsSync(join(cwd, '.omx/ultragoal/goals.json')), false);
      assert.equal(existsSync(join(cwd, '.omx/ultragoal/ledger.jsonl')), false);
    });
  });

  it('rejects invalid --token-budget values before writing', async () => {
    const missing = /Missing value for --token-budget\./;
    const invalid = /--token-budget must be a positive safe integer/;
    const cases: Array<[string[], RegExp]> = [
      [['--token-budget'], missing],
      [['--token-budget='], missing],
      [['--token-budget', '0'], invalid],
      [['--token-budget', '-5'], invalid],
      [['--token-budget', '1.5'], invalid],
      [['--token-budget', 'abc'], invalid],
      [['--token-budget=9007199254740992'], invalid],
    ];
    for (const [budgetArgs, expected] of cases) {
      await withCwd(async (cwd) => {
        const rejected = await capture(() => ultragoalCommand([
          'create-goals',
          '--brief', 'Budget check',
          ...budgetArgs,
        ]));

        assert.equal(rejected.exitCode, 1);
        assert.match(rejected.stderr.join('\n'), expected);
        assert.equal(existsSync(join(cwd, '.omx/ultragoal/brief.md')), false);
        assert.equal(existsSync(join(cwd, '.omx/ultragoal/goals.json')), false);
        assert.equal(existsSync(join(cwd, '.omx/ultragoal/ledger.jsonl')), false);
      });
    }
  });

  it('keeps objective-only create_goal payloads when --token-budget is omitted', async () => {
    await withCwd(async (cwd) => {
      await capture(() => ultragoalCommand(['create-goals', '--brief', '- First milestone']));
      const stored = await readFile(join(cwd, '.omx/ultragoal/goals.json'), 'utf-8');
      assert.equal(stored.includes('tokenBudget'), false);
      const started = await capture(() => ultragoalCommand(['complete-goals']));
      assert.equal(started.exitCode, undefined, started.stderr.join('\n'));
      assert.equal(started.stdout.join('\n').includes('token_budget'), false);
    });
  });

  it('steers an ultragoal mutation through structured flags', async () => {
    await withCwd(async (cwd) => {
      await capture(() => ultragoalCommand(['create-goals', '--brief', '- Add and steer goal']));
      const result = await capture(() => ultragoalCommand([
        'steer',
        '--kind', 'add_subgoal',
        '--title', 'Add steering telemetry',
        '--objective', 'Add explicit steering bridge telemetry evidence to ultragoal.',
        '--evidence', 'structured steer test',
        '--rationale', 'Test should exercise bounded CLI steering path.',
        '--idempotency-key', 'cli-steer-e2e',
        '--json',
      ]));

      assert.equal(result.exitCode, undefined);
      const parsed = JSON.parse(result.stdout.join('\n')) as { accepted: boolean; deduped: boolean; planSummary: { pending: number } };
      assert.equal(parsed.accepted, true);
      assert.equal(parsed.deduped, false);
      assert.equal(parsed.planSummary.pending, 2);

      const replay = await capture(() => ultragoalCommand([
        'steer',
        '--kind', 'add_subgoal',
        '--title', 'Add steering telemetry',
        '--objective', 'Add explicit steering bridge telemetry evidence to ultragoal.',
        '--evidence', 'structured steer test',
        '--rationale', 'Test should exercise bounded CLI steering path.',
        '--idempotency-key', 'cli-steer-e2e',
        '--json',
      ]));
      const deduped = JSON.parse(replay.stdout.join('\n')) as { deduped: boolean; planSummary: { pending: number } };
      assert.equal(deduped.deduped, true);
      assert.equal(deduped.planSummary.pending, 2);
    });
  });

  it('errors when missing required steering evidence or rationale', async () => {
    await withCwd(async () => {
      await capture(() => ultragoalCommand(['create-goals', '--brief', '- Add and steer goal']));
      const result = await capture(() => ultragoalCommand([
        'steer',
        '--kind', 'add_subgoal',
        '--title', 'No evidence',
        '--objective', 'Missing evidence and rationale should fail.',
      ]));
      assert.equal(result.exitCode, 1);
      assert.match(result.stderr.join('\n'), /Missing --evidence/);
    });
  });

  it('finishes nested review blockers through the active leaf exactly once', async () => {
    await withCwd(async (cwd) => {
      const run = async (...args: string[]) => {
        const result = await capture(() => ultragoalCommand([...args, '--json']));
        assert.equal(result.exitCode, undefined, result.stderr.join('\n'));
        return JSON.parse(result.stdout.join('\n'));
      };
      const { plan } = await run('create-goals', '--brief', 'Synthetic delivery');
      const snapshot = (status: string) => JSON.stringify({ goal: { objective: plan.codexObjective, status } });
      let next = await run('complete-goals');
      const ids = [next.goal.id];
      for (const title of ['First fix', 'Second fix']) {
        const { addedGoal } = await run('record-review-blockers', '--goal-id', next.goal.id,
          '--title', title, '--objective', 'Resolve review findings', '--evidence', 'REQUEST CHANGES',
          '--codex-goal-json', snapshot('active'));
        next = await run('complete-goals');
        assert.equal(next.goal.id, addedGoal.id);
        ids.push(next.goal.id);
      }
      assert.match(next.instruction, /This is the final pending story/);
      assert.match(next.instruction, /whose status is complete/);
      assert.match(next.instruction, /--quality-gate-json .* --strict/);
      const resolverCommands = String(next.instruction)
        .split('\n')
        .filter((line: string) => line.trimStart().startsWith('omx ultragoal checkpoint --goal-id')
          && line.includes('--status complete')
          && line.includes(next.goal.id));
      assert.equal(resolverCommands.length, 1, 'review resolver handoff must print only the strict checkpoint command');
      assert.match(resolverCommands[0]!, /--quality-gate-json .* --strict$/);
      assert.doesNotMatch(String(next.instruction), /ordinary completion checkpoint command/i);
      const checkpoint = (id: string, status: string) => [
        'checkpoint', '--goal-id', id, '--status', 'complete', '--evidence', 'Verified fixes',
        '--codex-goal-json', snapshot(status), '--strict', '--quality-gate-json', cleanQualityGate(),
      ];
      const files = () => Promise.all(['goals.json', 'ledger.jsonl'].map(
        name => readFile(join(cwd, '.omx/ultragoal', name), 'utf8'),
      ));
      const before = await files();
      for (const args of [checkpoint(ids[2], 'active'), checkpoint(ids[1], 'complete')]) {
        const rejected = await capture(() => ultragoalCommand(args));
        assert.equal(rejected.exitCode, 1);
        assert.deepEqual(await files(), before);
      }
      const final = checkpoint(ids[2], 'complete');
      const result = await run(...final);
      assert.equal(result.summary.complete, 3);
      assert.equal(result.summary.reviewBlocked, 0);
      assert.equal(result.summary.aggregateComplete, true);
      assert.equal(result.summary.artifactComplete, true);
      for (const i of [0, 1]) {
        const resolution = result.plan.goals[i].reviewBlockerResolution;
        assert.equal(resolution.resolverGoalId, ids[i + 1]);
        assert.equal(resolution.status, 'complete');
        assert.equal(resolution.evidence, 'Verified fixes');
      }
      const after = await files();
      await run(...final);
      assert.deepEqual(await files(), after);
      const events = after[1].trim().split('\n').map(line => JSON.parse(line));
      assert.equal(events.filter(row => row.event === 'final_review_failed').length, 2);
      assert.deepEqual(events.filter(row => row.event === 'goal_completed').map(row => row.goalId), ids.reverse());
      assert.equal(events.filter(row => row.event === 'aggregate_completed').length, 1);
      assert.equal((await run('status')).summary.aggregateComplete, true);
      for (const flags of [[], ['--retry-failed']]) {
        const done = await run('complete-goals', ...flags);
        assert.equal(done.done, true);
        assert.equal(done.blocked, false);
      }

      // Older plans can retain the original review_blocked status after resolution.
      result.plan.goals[0].status = 'review_blocked';
      await writeFile(join(cwd, plan.goalsPath), JSON.stringify(result.plan));
      const historical = await run('complete-goals');
      assert.equal(historical.done, true);
      assert.deepEqual(historical.blockedGoals, []);
    });
  });

  it('reports stranded review work instead of completion even when all row statuses say complete', async () => {
    await withCwd(async cwd => {
      await capture(() => ultragoalCommand(['create-goals', '--brief', '- First\n- Fix']));
      const path = join(cwd, '.omx/ultragoal/goals.json');
      const plan = JSON.parse(await readFile(path, 'utf8'));
      const [parent, child] = plan.goals;
      parent.reviewBlockerResolution = { resolverGoalId: child.id, status: 'pending' };
      child.resolvesReviewBlockedGoalId = parent.id;
      child.status = 'complete';
      for (const status of ['review_blocked', 'complete']) {
        parent.status = status;
        if (status === 'complete') plan.aggregateCompletion = { status: 'complete' };
        await writeFile(path, JSON.stringify(plan));
        for (const flags of [[], ['--retry-failed']]) {
          const result = await capture(() => ultragoalCommand(['complete-goals', ...flags, '--json']));
          const output = JSON.parse(result.stdout.join('\n'));
          assert.equal(output.done, false);
          assert.equal(output.blocked, true);
          assert.match(output.handoff, /review/);
          assert.equal(output.blockedGoals[0].id, parent.id);
          assert.equal(output.summary.artifactComplete, false);
          assert.equal(output.summary.aggregateComplete, false);
          assert.equal(output.summary.reviewBlocked, 1);
        }
        const text = await capture(() => ultragoalCommand(['complete-goals']));
        assert.match(text.stdout.join('\n'), /blocked/);
        assert.doesNotMatch(text.stdout.join('\n'), /all goals complete|goal clear/);
      }
    });
  });

  it('records final review blockers through the command surface', async () => {
    await withCwd(async (cwd) => {
      await capture(() => ultragoalCommand(['create-goals', '--brief', '- Final milestone']));
      await capture(() => ultragoalCommand(['complete-goals']));
      const goals = JSON.parse(await readFile(join(cwd, '.omx/ultragoal/goals.json'), 'utf-8')) as { codexObjective: string };

      const blocked = await capture(() => ultragoalCommand([
        'record-review-blockers',
        '--goal-id', 'G001-final-milestone',
        '--title', 'Resolve final code-review blockers',
        '--objective', 'Fix blockers and rerun final gates.',
        '--evidence', 'code-review REQUEST CHANGES',
        '--codex-goal-json', JSON.stringify({ goal: { objective: goals.codexObjective, status: 'active' } }),
        '--json',
      ]));

      assert.equal(blocked.exitCode, undefined);
      const parsed = JSON.parse(blocked.stdout.join('\n')) as { blockedGoal: { status: string }; addedGoal: { status: string }; summary: { reviewBlocked: number; pending: number } };
      assert.equal(parsed.blockedGoal.status, 'review_blocked');
      assert.equal(parsed.addedGoal.status, 'pending');
      assert.equal(parsed.summary.reviewBlocked, 1);
      assert.equal(parsed.summary.pending, 1);
    });
  });

  it('requires matching complete Codex goal proof before completing a checkpoint', async () => {
    await withCwd(async (cwd) => {
      await capture(() => ultragoalCommand(['create-goals', '--brief', '- First milestone']));
      await capture(() => ultragoalCommand(['complete-goals']));
      const goals = JSON.parse(await readFile(join(cwd, '.omx/ultragoal/goals.json'), 'utf-8')) as { codexObjective: string };

      const missing = await capture(() => ultragoalCommand([
        'checkpoint',
        '--goal-id', 'G001-first-milestone',
        '--status', 'complete',
        '--evidence', 'tests passed',
      ]));
      assert.equal(missing.exitCode, 1);
      assert.match(missing.stderr.join('\n'), /call get_goal/);

      const incomplete = await capture(() => ultragoalCommand([
        'checkpoint',
        '--goal-id', 'G001-first-milestone',
        '--status', 'complete',
        '--evidence', 'tests passed',
        '--codex-goal-json', JSON.stringify({ goal: { objective: goals.codexObjective, status: 'active' } }),
      ]));
      assert.equal(incomplete.exitCode, 1);
      assert.match(incomplete.stderr.join('\n'), /not complete/);

      const mismatch = await capture(() => ultragoalCommand([
        'checkpoint',
        '--goal-id', 'G001-first-milestone',
        '--status', 'complete',
        '--evidence', 'tests passed',
        '--codex-goal-json', '{"goal":{"objective":"Different","status":"complete"}}',
      ]));
      assert.equal(mismatch.exitCode, 1);
      assert.match(mismatch.stderr.join('\n'), /objective mismatch/);
      assert.match(mismatch.stderr.join('\n'), /--status blocked/);
      assert.match(mismatch.stderr.join('\n'), /Codex goal context/);
      assert.doesNotMatch(mismatch.stderr.join('\n'), /fresh (?:Codex )?(?:thread|session)s?/i);

      const unavailable = await capture(() => ultragoalCommand([
        'checkpoint',
        '--goal-id', 'G001-first-milestone',
        '--status', 'complete',
        '--evidence', 'tests passed',
        '--codex-goal-json', '{"error":"SqliteError: no such table: thread_goals"}',
      ]));
      assert.equal(unavailable.exitCode, 1);
      assert.match(unavailable.stderr.join('\n'), /DB\/schema\/context error/);
      assert.match(unavailable.stderr.join('\n'), /strict completion reconciliation can be proven/);
    });
  });

  it('keeps final work open on repeated null readbacks without recommending replacement', async () => {
    await withCwd(async (cwd) => {
      await capture(() => ultragoalCommand(['create-goals', '--brief', '- First milestone']));
      await capture(() => ultragoalCommand(['complete-goals']));
      const readState = () => Promise.all(['goals.json', 'ledger.jsonl'].map(file =>
        readFile(join(cwd, '.omx/ultragoal', file), 'utf-8')));
      const before = await readState();
      const plan = JSON.parse(before[0]);
      assert.equal(plan.activeGoalId, 'G001-first-milestone');
      assert.equal(plan.goals[0].status, 'in_progress');
      const empty = { goal: null };
      const stale = JSON.stringify({ goal: { objective: plan.codexObjective, status: 'complete' } });
      for (const input of [empty, { structuredContent: empty, content: stale }, { content: JSON.stringify(empty) }]) {
        const rejected = await capture(() => ultragoalCommand([
          'checkpoint', '--goal-id', plan.activeGoalId, '--status', 'complete',
          '--evidence', 'tests passed', '--strict', '--quality-gate-json', cleanQualityGate(),
          '--codex-goal-json', JSON.stringify(input), '--json',
        ]));
        assert.equal(rejected.exitCode, 1);
        const message = rejected.stderr.join('\n');
        assert.match(message, /get_goal returned null/);
        assert.match(message, /fresh get_goal.*original goal/i);
        assert.match(message, /do not create or clear/i);
        assert.doesNotMatch(message, /call create_goal|\/goal clear/);
        assert.deepEqual(await readState(), before);
      }
      const retry = ['checkpoint', '--goal-id', plan.activeGoalId, '--status', 'complete', '--strict',
        '--evidence', 'tests passed', '--codex-goal-json', JSON.stringify({ goal: { objective: plan.codexObjective, status: 'complete' } })];
      const missingGate = await capture(() => ultragoalCommand(retry));
      assert.equal(missingGate.exitCode, 1);
      assert.match(missingGate.stderr.join(' '), /quality-gate-json/);
      assert.deepEqual(await readState(), before);
      const verified = await capture(() => ultragoalCommand([...retry, '--quality-gate-json', cleanQualityGate()]));
      assert.equal(verified.exitCode, undefined);
      assert.equal(JSON.parse((await readState())[0]).aggregateCompletion.status, 'complete');
    });
  });

  it('fails closed for malformed final quality-gate json', async () => {
    await withCwd(async (cwd) => {
      await capture(() => ultragoalCommand(['create-goals', '--brief', '- First milestone']));
      await capture(() => ultragoalCommand(['complete-goals']));
      const goals = JSON.parse(await readFile(join(cwd, '.omx/ultragoal/goals.json'), 'utf-8')) as { codexObjective: string };

      const malformed = await capture(() => ultragoalCommand([
        'checkpoint',
        '--goal-id', 'G001-first-milestone',
        '--status', 'complete',
        '--evidence', 'tests passed',
        '--codex-goal-json', JSON.stringify({ goal: { objective: goals.codexObjective, status: 'complete' } }),
        '--quality-gate-json', '{bad json',
      ]));

      assert.equal(malformed.exitCode, 1);
      assert.match(malformed.stderr.join('\n'), /Invalid --quality-gate-json/);
    });
  });

  it('records blocked legacy Codex-goal checkpoints as non-terminal', async () => {
    await withCwd(async (cwd) => {
      await capture(() => ultragoalCommand(['create-goals', '--brief', '- First milestone', '--codex-goal-mode', 'per-story']));
      await capture(() => ultragoalCommand(['complete-goals']));

      const blocked = await capture(() => ultragoalCommand([
        'checkpoint',
        '--goal-id', 'G001-first-milestone',
        '--status', 'blocked',
        '--evidence', 'completed aggregate Codex goal blocks create_goal',
        '--codex-goal-json', '{"goal":{"objective":"achieve all goals on this repo ultragoal status","status":"complete"}}',
        '--json',
      ]));

      assert.equal(blocked.exitCode, undefined);
      const parsed = JSON.parse(blocked.stdout.join('\n')) as { summary: { inProgress: number; failed: number }; plan: { activeGoalId?: string } };
      assert.equal(parsed.summary.inProgress, 1);
      assert.equal(parsed.summary.failed, 0);
      assert.equal(parsed.plan.activeGoalId, 'G001-first-milestone');

      const ledger = await readFile(join(cwd, '.omx/ultragoal/ledger.jsonl'), 'utf-8');
      assert.match(ledger, /"event":"goal_blocked"/);
    });
  });
  it('records matching native blocked Codex goal checkpoints as non-terminal and exposes status diagnostics', async () => {
    await withCwd(async (cwd) => {
      await capture(() => ultragoalCommand(['create-goals', '--brief', '- First milestone']));
      await capture(() => ultragoalCommand(['complete-goals']));
      const statusOut = await capture(() => ultragoalCommand(['status', '--json']));
      const status = JSON.parse(statusOut.stdout.join('\n')) as { plan?: { codexObjective?: string }; goals?: Array<{ objective?: string }> };
      // fall back to known aggregate objective text if needed
      const objective = status.plan?.codexObjective
        ?? 'Complete the durable ultragoal plan in .omx/ultragoal/goals.json, including later accepted/appended stories, under the original brief constraints; use .omx/ultragoal/ledger.jsonl as the audit trail.';

      const blockedJson = JSON.stringify({ goal: { objective, status: 'blocked' } });
      const blocked = await capture(() => ultragoalCommand([
        'checkpoint',
        '--goal-id', 'G001-first-milestone',
        '--status', 'blocked',
        '--evidence', 'native matching blocked needs attention',
        '--codex-goal-json', blockedJson,
        '--json',
      ]));
      assert.equal(blocked.exitCode, undefined, blocked.stderr.join('\n'));
      const parsed = JSON.parse(blocked.stdout.join('\n')) as { summary: { inProgress: number }; plan: { activeGoalId?: string } };
      assert.equal(parsed.summary.inProgress, 1);
      assert.equal(parsed.plan.activeGoalId, 'G001-first-milestone');

      const ledger = await readFile(join(cwd, '.omx/ultragoal/ledger.jsonl'), 'utf-8');
      assert.match(ledger, /"event":"goal_blocked"/);
      assert.match(ledger, /"status":"blocked"/);

      const recon = await capture(() => ultragoalCommand([
        'status',
        '--codex-goal-json', blockedJson,
        '--json',
      ]));
      assert.equal(recon.exitCode, undefined, recon.stderr.join('\n'));
      const reconParsed = JSON.parse(recon.stdout.join('\n')) as {
        reconciliation?: { ok?: boolean; snapshot?: { status?: string; raw?: { goal?: { status?: string } } }; errors?: string[] };
      };
      assert.equal(reconParsed.reconciliation?.snapshot?.status, 'blocked');
      assert.equal(reconParsed.reconciliation?.snapshot?.raw?.goal?.status, 'blocked');
      assert.equal(reconParsed.reconciliation?.ok, false);
      assert.match((reconParsed.reconciliation?.errors ?? []).join('\n'), /got blocked/);
      assert.doesNotMatch((reconParsed.reconciliation?.errors ?? []).join('\n'), /got unknown/);

      const mismatch = await capture(() => ultragoalCommand([
        'checkpoint',
        '--goal-id', 'G001-first-milestone',
        '--status', 'blocked',
        '--evidence', 'foreign blocked goal',
        '--codex-goal-json', '{"goal":{"objective":"Different blocked work","status":"blocked"}}',
      ]));
      assert.equal(mismatch.exitCode, 1);
      assert.match(mismatch.stderr.join('\n'), /objective mismatch/);
    });
  });

  it('circuit-breaks repeated GHCR authorization blockers and skips them on retry-failed', async () => {
    await withCwd(async (cwd) => {
      const ghcrBlocker = [
        'GHCR_USERNAME/GHCR_READ_TOKEN/GHCR_BEARER_TOKEN unset;',
        'gh auth scopes omit read:packages;',
        'package API returns HTTP 403 requiring read:packages;',
        'anonymous image verifier returns HTTP 401 authentication required.',
      ].join(' ');

      await capture(() => ultragoalCommand(['create-goals', '--brief', '- Prove GHCR smoke service']));
      await capture(() => ultragoalCommand(['complete-goals']));

      for (let attempt = 1; attempt <= 3; attempt += 1) {
        const checkpoint = await capture(() => ultragoalCommand([
          'checkpoint',
          '--goal-id', 'G001-prove-ghcr-smoke-service',
          '--status', 'failed',
          '--evidence', ghcrBlocker,
          '--json',
        ]));
        assert.equal(checkpoint.exitCode, undefined);
        const parsed = JSON.parse(checkpoint.stdout.join('\n')) as {
          plan: { goals: Array<{ status: string; blockerOccurrenceCount?: number; requiredExternalDecision?: string; nonRetriable?: boolean }> };
          summary: { failed: number; needsUserDecision: number };
        };
        const goal = parsed.plan.goals[0];
        if (attempt < 3) {
          assert.equal(goal.status, 'failed');
          assert.equal(parsed.summary.failed, 1);
          assert.equal(parsed.summary.needsUserDecision, 0);
          await capture(() => ultragoalCommand(['complete-goals', '--retry-failed']));
        } else {
          assert.equal(goal.status, 'needs_user_decision');
          assert.equal(goal.blockerOccurrenceCount, 3);
          assert.equal(goal.nonRetriable, true);
          assert.match(goal.requiredExternalDecision ?? '', /make the GHCR package public/);
          assert.equal(parsed.summary.failed, 0);
          assert.equal(parsed.summary.needsUserDecision, 1);
        }
      }

      const retry = await capture(() => ultragoalCommand(['complete-goals', '--retry-failed']));
      const output = retry.stdout.join('\n');
      assert.doesNotMatch(output, /Ultragoal aggregate-goal handoff/);
      assert.match(output, /blocked on repeated external authorization/);
      assert.match(output, /Required external decision: make the GHCR package public/);
      assert.match(output, /Do not run complete-goals --retry-failed again/);

      const plan = JSON.parse(await readFile(join(cwd, '.omx/ultragoal/goals.json'), 'utf-8')) as { activeGoalId?: string; goals: Array<{ status: string; nonRetriable?: boolean }> };
      assert.equal(plan.activeGoalId, undefined);
      assert.equal(plan.goals[0].status, 'needs_user_decision');
      assert.equal(plan.goals[0].nonRetriable, true);

      const ledger = await readFile(join(cwd, '.omx/ultragoal/ledger.jsonl'), 'utf-8');
      assert.match(ledger, /"event":"goal_needs_user_decision"/);
      assert.match(ledger, /GHCR_PULL_ACCESS/);
    });
  });

  it('does not let blocked checkpoints bypass active Codex-goal mismatch protection', async () => {
    await withCwd(async () => {
      await capture(() => ultragoalCommand(['create-goals', '--brief', '- First milestone', '--codex-goal-mode', 'per-story']));
      await capture(() => ultragoalCommand(['complete-goals']));

      const blocked = await capture(() => ultragoalCommand([
        'checkpoint',
        '--goal-id', 'G001-first-milestone',
        '--status', 'blocked',
        '--evidence', 'active wrong goal',
        '--codex-goal-json', '{"goal":{"objective":"Different active work","status":"active"}}',
      ]));

      assert.equal(blocked.exitCode, 1);
      assert.match(blocked.stderr.join('\n'), /strict objective mismatch protection remains required/);
    });
  });
});

  it('checkpoint --strict enforces cohort gate while ordinary does not', async () => {
    await withCwd(async (cwd) => {
      await capture(() => ultragoalCommand(['create-goals', '--brief', '- Final milestone']));
      const finalHandoff = await capture(() => ultragoalCommand(['complete-goals']));
      const finalHandoffText = finalHandoff.stdout.join('\n');
      assert.match(
        finalHandoffText,
        /ordinary completion checkpoint command[^\n]*\n\s+omx ultragoal checkpoint --goal-id G001-final-milestone --status complete[^\n]*--quality-gate-json "<quality gate JSON or path>"$/m,
      );
      assert.match(
        finalHandoffText,
        /strict completion checkpoint command[^\n]*\n\s+omx ultragoal checkpoint --goal-id G001-final-milestone --status complete[^\n]*--quality-gate-json "<quality gate JSON or path>" --strict$/m,
      );
      const goals = JSON.parse(await readFile(join(cwd, '.omx/ultragoal/goals.json'), 'utf-8')) as { codexObjective: string };
      // Ordinary completes without gate.
      const ordinary = await capture(() => ultragoalCommand([
        'checkpoint',
        '--goal-id', 'G001-final-milestone',
        '--status', 'complete',
        '--evidence', 'tests passed',
        '--codex-goal-json', JSON.stringify({ goal: { objective: goals.codexObjective, status: 'complete' } }),
        '--json',
      ]));
      assert.equal(ordinary.exitCode, undefined);

      // New plan for strict test
      await capture(() => ultragoalCommand(['create-goals', '--brief', '- Second milestone', '--force']));
      await capture(() => ultragoalCommand(['complete-goals']));
      const goals2 = JSON.parse(await readFile(join(cwd, '.omx/ultragoal/goals.json'), 'utf-8')) as { codexObjective: string; goals: Array<{ id: string }> };
      const gid = goals2.goals[0]!.id;
      const strictFail = await capture(() => ultragoalCommand([
        'checkpoint',
        '--goal-id', gid,
        '--status', 'complete',
        '--evidence', 'tests passed',
        '--codex-goal-json', JSON.stringify({ goal: { objective: goals2.codexObjective, status: 'complete' } }),
        '--strict',
        '--json',
      ]));
      assert.equal(strictFail.exitCode, 1);
      assert.match(strictFail.stderr.join('\n'), /quality-gate-json|quality gate/i);

      const strictOk = await capture(() => ultragoalCommand([
        'checkpoint',
        '--goal-id', gid,
        '--status', 'complete',
        '--evidence', 'tests passed',
        '--codex-goal-json', JSON.stringify({ goal: { objective: goals2.codexObjective, status: 'complete' } }),
        '--quality-gate-json', cleanQualityGate(),
        '--strict',
        '--json',
      ]));
      assert.equal(strictOk.exitCode, undefined);
    });
  });

  it('keeps visible HUD, durable status, and null Codex goal state distinct for legacy plans', async () => {
    await withCwd(async (cwd) => {
      const planPath = join(cwd, '.omx', 'ultragoal', 'goals.json');
      const ledgerPath = join(cwd, '.omx', 'ultragoal', 'ledger.jsonl');
      const now = '2026-08-26T15:30:00.000Z';
      const legacyGoal = {
        id: 'G001-legacy',
        title: 'Legacy HUD state',
        objective: 'Reconcile legacy durable state',
        attempt: 1,
        createdAt: now,
        updatedAt: now,
      };
      const writePlan = async (goal: Record<string, unknown>, extra: Record<string, unknown> = {}) => {
        await mkdir(join(cwd, '.omx', 'ultragoal'), { recursive: true });
        await writeFile(planPath, `${JSON.stringify({
          version: 1,
          createdAt: now,
          updatedAt: now,
          briefPath: '.omx/ultragoal/brief.md',
          goalsPath: '.omx/ultragoal/goals.json',
          ledgerPath: '.omx/ultragoal/ledger.jsonl',
          codexGoalMode: 'aggregate',
          codexObjective: 'Complete the durable ultragoal plan in .omx/ultragoal/goals.json.',
          goals: [goal],
          ...extra,
        }, null, 2)}\n`);
        await writeFile(ledgerPath, '');
      };

      const nullCodexGoal = parseCodexGoalSnapshot({ goal: null });
      assert.equal(nullCodexGoal.available, false);

      await writePlan({ ...legacyGoal, status: 'complete', completedAt: now }, {
        aggregateCompletion: { status: 'complete', completedAt: now, evidence: 'legacy completion receipt' },
      });
      const completedHud = await readUltragoalState(cwd);
      const completedVisible = renderHud({
        ...(await readAllState(cwd, await readHudConfig(cwd))),
        ultragoal: completedHud,
      }, 'focused');
      const completedStatus = await capture(() => ultragoalCommand(['status', '--json']));
      const completedStatusJson = JSON.parse(completedStatus.stdout.join('\n')) as {
        summary: { aggregateComplete: boolean; artifactComplete: boolean };
      };
      assert.equal(completedHud?.active, false);
      assert.doesNotMatch(completedVisible, /ultragoal/);
      assert.equal(completedStatusJson.summary.aggregateComplete, true);
      assert.equal(completedStatusJson.summary.artifactComplete, true);
      assert.equal(reconcileCodexGoalSnapshot(nullCodexGoal, {
        expectedObjective: 'Complete the durable ultragoal plan in .omx/ultragoal/goals.json.',
      }).ok, true);

      await writePlan({ ...legacyGoal, status: 'review_blocked', reviewBlockedAt: now }, {
        activeGoalId: legacyGoal.id,
      });
      const blockedHud = await readUltragoalState(cwd);
      const blockedVisible = renderHud({
        ...(await readAllState(cwd, await readHudConfig(cwd))),
        ultragoal: blockedHud,
      }, 'focused');
      const blockedStatus = await capture(() => ultragoalCommand(['status', '--json']));
      const blockedStatusJson = JSON.parse(blockedStatus.stdout.join('\n')) as {
        summary: { reviewBlocked: number };
        reconciliation?: { snapshot: { available: boolean }; warnings: string[] };
      };
      assert.equal(blockedHud?.active, true);
      assert.match(blockedVisible, /ultragoal/);
      assert.equal(blockedStatusJson.summary.reviewBlocked, 1);
      assert.equal(blockedStatusJson.reconciliation?.snapshot.available, false);
      assert.match(blockedStatusJson.reconciliation?.warnings.join('\n') ?? '', /call get_goal/);

      const create = await capture(() => ultragoalCommand(['create-goals', '--brief', '- replacement plan']));
      assert.equal(create.exitCode, 1);
      assert.match(create.stderr.join('\n'), /Refusing to overwrite existing/);
    });
  });
