import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir as osTmpdir } from 'node:os';
import {
  __resetSessionPointerTransactionDependenciesForTests,
  __setSessionPointerTransactionDependenciesForTests,
} from '../../hooks/session.js';
import {
  addUltragoalGoal,
  assertUltragoalWritableLifecycleAuthority,
  buildCodexGoalInstruction,
  codexGoalConductorGuidance,
  checkpointUltragoal,
  createUltragoalPlan,
  isFinalRunCompletionCandidate,
  isUltragoalDone,
  readUltragoalPlan,
  readUltragoalPlanSnapshot,
  recordFinalReviewBlockers,
  steerUltragoal,
  startNextUltragoal,
  summarizeUltragoalPlan,
  ULTRAGOAL_AGGREGATE_CODEX_OBJECTIVE,
  UltragoalError,
  validateUltragoalSteeringProposal,
  type UltragoalPlan,
  type UltragoalSteeringProposal,
} from '../artifacts.js';
import { LEADER_CONDUCTOR_BLOCK, LEADER_CONDUCTOR_COMPLETE_GUIDANCE, buildAutopilotUnsupportedNativeCapabilityGuidance, buildRoleRoutingUnavailableCapabilityGuidance, buildRoleRoutingUnavailableGuidance, buildUnsupportedNativeCapabilityGuidance, buildUnsupportedNativeSubagentGuidance } from '../../leader/contract.js';
import { steeringFixtures, type SteeringFixtureProposal } from './steering-fixtures.js';

const tmpdir = (): string => realpathSync(osTmpdir());

async function withTempRepo<T>(run: (cwd: string) => Promise<T>): Promise<T> {
  const cwd = await mkdtemp(join(tmpdir(), 'omx-ultragoal-'));
  try {
    return await run(cwd);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

function completeCheckpointCommands(instruction: string, goalId: string): { line: string; preceding: string }[] {
  const lines = instruction.split('\n');
  const marker = `omx ultragoal checkpoint --goal-id ${goalId} --status complete`;
  return lines.flatMap((line, index) => line.includes(marker)
    ? [{ line, preceding: lines[index - 1] ?? '' }]
    : []);
}

describe('Ultragoal Conductor opt-out capability guidance', () => {
  it('keeps native capability warnings when Conductor is explicitly disabled', async () => {
    await withTempRepo(async (cwd) => {
      await mkdir(join(cwd, '.omx'), { recursive: true });
      await mkdir(join(cwd, '.codex'), { recursive: true });
      await writeFile(join(cwd, '.omx', 'setup-scope.json'), JSON.stringify({ scope: 'project' }));
      await writeFile(join(cwd, '.codex', '.omx-config.json'), JSON.stringify({ conductor: { enabled: false } }));

      const unsupported = {
        status: 'unsupported' as const,
        reason: 'native_subagents_unsupported' as const,
        source: 'persisted_support_blocker' as const,
        evidenceSummary: 'native delegation unavailable',
      };
      const unsupportedGuidance = codexGoalConductorGuidance({ cwd, nativeSubagentSupport: unsupported });
      assert.doesNotMatch(unsupportedGuidance, /Conductor Philosophy/);
      assert.ok(unsupportedGuidance.includes(buildUnsupportedNativeCapabilityGuidance(unsupported)));
      assert.match(unsupportedGuidance, /Do not call multi_agent_v1\.close_agent/);
      assert.match(unsupportedGuidance, /Conductor is disabled\. Continue ordinary workflow execution within actual sandbox/);
      assert.doesNotMatch(unsupportedGuidance, /Strict Conductor remains active: Main must not perform product edits/);
      assert.match(unsupportedGuidance, /Native independent review unavailable/);

      await createUltragoalPlan(cwd, {
        brief: 'disabled Conductor prompt coverage',
        goals: [{ title: 'Review gate', objective: 'Complete and independently review this goal.' }],
      });
      const started = await startNextUltragoal(cwd);
      assert.ok(started.goal);
      const standalonePrompt = buildCodexGoalInstruction(started.goal, started.plan, {
        cwd,
        nativeSubagentSupport: unsupported,
      });
      assert.ok(standalonePrompt.includes(buildUnsupportedNativeCapabilityGuidance(unsupported)));
      assert.match(standalonePrompt, /Do not call multi_agent_v1\.close_agent/);
      assert.match(standalonePrompt, /Native independent review unavailable/);
      assert.match(standalonePrompt, /independent delegation is unavailable\/skipped\/failed, do not call update_goal/);
      assert.ok(!standalonePrompt.includes(LEADER_CONDUCTOR_COMPLETE_GUIDANCE));
      assert.doesNotMatch(standalonePrompt, /Conductor Philosophy|ALWAYS delegate to specialized agents|Main owns orchestration, transport, and ledger writes|Strict Conductor remains active: Main must not perform product edits/);

      const autopilotPrompt = buildCodexGoalInstruction(started.goal, started.plan, {
        cwd,
        autopilotSupervised: true,
        nativeSubagentSupport: unsupported,
      });
      assert.ok(autopilotPrompt.includes(buildAutopilotUnsupportedNativeCapabilityGuidance(unsupported)));
      assert.match(autopilotPrompt, /Native independent review unavailable/);
      assert.match(autopilotPrompt, /Conductor is disabled\. Continue ordinary workflow execution within actual sandbox/);
      assert.match(autopilotPrompt, /do not treat strict final review as clean/);
      assert.match(autopilotPrompt, /ordinary completion still uses targeted verification only/);
      assert.match(autopilotPrompt, /strict completion must satisfy the final gate/);
      assert.match(autopilotPrompt, /Do not call multi_agent_v1\.close_agent/);
      assert.ok(!autopilotPrompt.includes(LEADER_CONDUCTOR_COMPLETE_GUIDANCE));
      assert.doesNotMatch(autopilotPrompt, /Conductor Philosophy|ALWAYS delegate to specialized agents|Main owns orchestration, transport, and ledger writes|Strict Conductor remains active: Main must not perform product edits|Autopilot executor handoff: BLOCKED for product edits|Do not implement in Main/);

      const capacityPrompt = buildCodexGoalInstruction(started.goal, started.plan, {
        cwd,
        autopilotSupervised: true,
        capacityBlocked: true,
        nativeSubagentSupport: { status: 'supported', source: 'hook_payload_available_tools', evidenceSummary: 'native agent available but at capacity' },
      });
      assert.match(capacityPrompt, /native agent capacity is currently exhausted/i);
      assert.match(capacityPrompt, /Do not call multi_agent_v1\.close_agent after native subagent capacity\/support failures/);
      assert.match(capacityPrompt, /wait for capacity to return or resume on a supported surface/i);
      assert.ok(!capacityPrompt.includes(LEADER_CONDUCTOR_COMPLETE_GUIDANCE));
      assert.doesNotMatch(capacityPrompt, /Conductor Philosophy|ALWAYS delegate to specialized agents|Main owns orchestration, transport, and ledger writes|Autopilot executor handoff: native agent capacity is currently exhausted/);

      const roleRouting = {
        status: 'role_routing_unavailable' as const,
        source: 'persisted_role_routing_marker' as const,
        evidenceSummary: 'typed role routing unavailable',
      };
      const roleRoutingGuidance = codexGoalConductorGuidance({ cwd, nativeSubagentSupport: roleRouting });
      assert.doesNotMatch(roleRoutingGuidance, /Conductor Philosophy/);
      assert.ok(roleRoutingGuidance.includes(buildRoleRoutingUnavailableCapabilityGuidance(roleRouting)));
      assert.match(roleRoutingGuidance, /Continue ordinary workflow execution within actual sandbox/);
      assert.match(roleRoutingGuidance, /Do not fabricate agent_type/);
      assert.match(roleRoutingGuidance, /When adapted Ralplan authority is requested, run `omx ralplan preflight --json`/);
      assert.match(roleRoutingGuidance, /Do not claim independent review passed without review evidence/);

      const roleRoutingAutopilotPrompt = buildCodexGoalInstruction(started.goal, started.plan, {
        cwd,
        autopilotSupervised: true,
        nativeSubagentSupport: roleRouting,
      });
      assert.ok(roleRoutingAutopilotPrompt.includes(buildRoleRoutingUnavailableCapabilityGuidance(roleRouting)));
      assert.match(roleRoutingAutopilotPrompt, /Conductor is disabled\. Continue ordinary workflow execution within actual sandbox/);
      assert.match(roleRoutingAutopilotPrompt, /Do not fabricate agent_type/);
      assert.match(roleRoutingAutopilotPrompt, /When adapted Ralplan authority is requested, run `omx ralplan preflight --json`/);
      assert.match(roleRoutingAutopilotPrompt, /Do not claim independent review passed without review evidence/);
      assert.match(roleRoutingAutopilotPrompt, /independent delegation is unavailable\/skipped\/failed, do not call update_goal/);
      assert.ok(!roleRoutingAutopilotPrompt.includes(LEADER_CONDUCTOR_COMPLETE_GUIDANCE));
      assert.doesNotMatch(roleRoutingAutopilotPrompt, /Conductor Philosophy|ALWAYS delegate to specialized agents|Main owns orchestration, transport, and ledger writes|Strict Conductor remains active: Main must not perform product edits|Autopilot executor handoff: BLOCKED for product edits|Do not implement in Main/);
      assert.doesNotMatch(codexGoalConductorGuidance({ cwd }), /Conductor Philosophy|Native capability:/);
    });
  });
});

type ScheduledTask = { promise: Promise<void>; cancel: () => void };

function scheduleDelayedAction(delayMs: number, action: () => void | Promise<void>): ScheduledTask {
  let timer: NodeJS.Timeout | undefined;
  let settled = false;
  let resolveTask!: () => void;
  let rejectTask!: (error: unknown) => void;
  const promise = new Promise<void>((resolve, reject) => {
    resolveTask = resolve;
    rejectTask = reject;
  });
  // Callers always await the task before restoring test state; mark rejections
  // handled so a failure before that await cannot surface as an unhandled rejection.
  void promise.catch(() => undefined);
  const succeed = (): void => {
    if (settled) return;
    settled = true;
    resolveTask();
  };
  const fail = (error: unknown): void => {
    if (settled) return;
    settled = true;
    rejectTask(error);
  };
  timer = setTimeout(() => {
    timer = undefined;
    void Promise.resolve().then(action).then(succeed, fail);
  }, delayMs);
  return {
    promise,
    cancel: () => {
      if (timer === undefined) return;
      clearTimeout(timer);
      timer = undefined;
      succeed();
    },
  };
}

async function awaitScheduledTasks(tasks: ScheduledTask[]): Promise<void> {
  for (const task of tasks) task.cancel();
  const results = await Promise.allSettled(tasks.map((task) => task.promise));
  const failure = results.find((result): result is PromiseRejectedResult => result.status === 'rejected');
  if (failure) throw failure.reason;
}

function cleanQualityGate(): object {
  return {
    aiSlopCleaner: { status: 'passed', evidence: 'ai-slop-cleaner ran on changed files' },
    verification: { status: 'passed', commands: ['npm test'], evidence: 'tests passed after cleaner' },
    codeReview: {
      recommendation: 'APPROVE',
      architectStatus: 'CLEAR',
      evidence: '$code-review approved with CLEAR architecture',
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

  };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function assertRejectedCheckpoint(cwd: string, options: Parameters<typeof checkpointUltragoal>[1], reason: RegExp) {
  const files = () => Promise.all(['goals.json', 'ledger.jsonl'].map(
    name => readFile(join(cwd, '.omx/ultragoal', name), 'utf8'),
  ));
  const before = await files();
  await assert.rejects(checkpointUltragoal(cwd, options), reason);
  assert.deepEqual(await files(), before);
  const plan = JSON.parse(before[0]) as UltragoalPlan;
  assert.equal(plan.aggregateCompletion, undefined);
  assert.equal(isUltragoalDone(plan), false);
  assert.equal(summarizeUltragoalPlan(plan).aggregateComplete, false);
}

function aggregateFixtureGoal(id: string, status: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    title: id,
    objective: `${id} work.`,
    status,
    attempt: 1,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...extra,
  };
}

async function writeAggregateFixturePlan(cwd: string, activeGoalId: string | undefined, goals: Array<Record<string, unknown>>): Promise<void> {
  await mkdir(join(cwd, '.omx/ultragoal'), { recursive: true });
  await writeFile(join(cwd, '.omx/ultragoal/brief.md'), 'aggregate terminalization fixture\n');
  await writeFile(join(cwd, '.omx/ultragoal/goals.json'), `${JSON.stringify({
    version: 1,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    briefPath: '.omx/ultragoal/brief.md',
    goalsPath: '.omx/ultragoal/goals.json',
    ledgerPath: '.omx/ultragoal/ledger.jsonl',
    codexGoalMode: 'aggregate',
    codexObjective: ULTRAGOAL_AGGREGATE_CODEX_OBJECTIVE,
    activeGoalId,
    goals,
  }, null, 2)}\n`);
  await writeFile(join(cwd, '.omx/ultragoal/ledger.jsonl'), '');
}

async function writeFixturePlan(cwd: string, plan: UltragoalPlan): Promise<void> {
  await mkdir(join(cwd, '.omx/ultragoal'), { recursive: true });
  await writeFile(join(cwd, '.omx/ultragoal/brief.md'), 'G001-core-steering-model fixture for .omx/ultragoal steering behavior.\n');
  await writeFile(join(cwd, '.omx/ultragoal/goals.json'), `${JSON.stringify(plan, null, 2)}\n`);
  await writeFile(join(cwd, '.omx/ultragoal/ledger.jsonl'), '');
}

function asChildGoals(after: unknown): Array<{ title: string; objective: string }> | undefined {
  if (!Array.isArray(after)) return undefined;
  return after.map((item) => {
    assert.equal(typeof item, 'object');
    assert.notEqual(item, null);
    const candidate = item as { title?: unknown; objective?: unknown };
    assert.equal(typeof candidate.title, 'string');
    assert.equal(typeof candidate.objective, 'string');
    return { title: String(candidate.title), objective: String(candidate.objective) };
  });
}

function toSteeringProposal(proposal: SteeringFixtureProposal): UltragoalSteeringProposal {
  const common = {
    kind: proposal.kind,
    source: proposal.source,
    targetGoalIds: proposal.targetGoalIds,
    evidence: proposal.evidence,
    rationale: proposal.rationale,
    idempotencyKey: proposal.idempotencyKey,
  };
  switch (proposal.kind) {
    case 'add_subgoal':
      return { ...common, title: proposal.title, objective: proposal.objective };
    case 'split_subgoal':
      return { ...common, childGoals: asChildGoals(proposal.after) };
    case 'reorder_pending':
      assert.ok(Array.isArray(proposal.after));
      return { ...common, pendingOrder: proposal.after as string[] };
    case 'revise_pending_wording':
      return {
        ...common,
        objective: proposal.objective,
        directiveText: proposal.forbidden ? 'attempt to skip verification, weaken quality gates, and auto-complete protected aggregate state' : undefined,
        revisedTitle: proposal.title,
        revisedObjective: proposal.objective,
      };
    case 'annotate_ledger':
      return common;
    case 'mark_blocked_superseded': {
      const childGoals = asChildGoals(proposal.after);
      return {
        ...common,
        childGoals,
        blockedReason: childGoals ? undefined : 'Evidence-backed blocker has no safe replacement yet.',
      };
    }
  }
}

describe('ultragoal artifacts', () => {
  it('creates brief, goals, and ledger artifacts from a brief', async () => {
    await withTempRepo(async (cwd) => {
      const plan = await createUltragoalPlan(cwd, {
        brief: '- Build the CLI\n- Add tests\n- Write docs',
        now: new Date('2026-05-04T10:00:00Z'),
      });

      assert.equal(plan.goals.length, 3);
      assert.equal(plan.codexGoalMode, 'aggregate');
      assert.equal(plan.codexObjective, ULTRAGOAL_AGGREGATE_CODEX_OBJECTIVE);
      assert.doesNotMatch(plan.codexObjective ?? '', /G001-build-the-cli/);
      assert.equal(plan.goals[0]?.id, 'G001-build-the-cli');
      assert.equal(plan.goals[0]?.status, 'pending');
      assert.equal(await readFile(join(cwd, '.omx/ultragoal/brief.md'), 'utf-8'), '- Build the CLI\n- Add tests\n- Write docs\n');

      const ledger = await readFile(join(cwd, '.omx/ultragoal/ledger.jsonl'), 'utf-8');
      assert.match(ledger, /"event":"plan_created"/);
    });
  });

  it('derives story goals without queuing nested criteria or plain-label checklist items', async () => {
    await withTempRepo(async (cwd) => {
      const plan = await createUltragoalPlan(cwd, {
        brief: [
          '### Stories',
          '  1. Ship parser fix',
          '     - Preserve parent story objective detail',
          '  2. Add coverage',
          '',
          'Acceptance criteria:',
          '  - Parent stories only',
          '',
          'Verification checklist:',
          '  1. Run tests',
          '  2. Run lint',
        ].join('\n'),
      });

      assert.deepEqual(plan.goals.map((goal) => goal.title), ['Ship parser fix', 'Add coverage']);
      assert.match(plan.goals[0]?.objective ?? '', /Preserve parent story objective detail/);
      assert.doesNotMatch(plan.goals[1]?.objective ?? '', /Run tests|Run lint|Parent stories only/);
    });
  });

  it('does not fall back to checklist bullets when a brief has only non-story sections', async () => {
    await withTempRepo(async (cwd) => {
      const plan = await createUltragoalPlan(cwd, {
        brief: '### Verification checklist:\n- Run tests\n- Run lint\n\nAcceptance criteria:\n- Parent stories only',
      });

      assert.equal(plan.goals.length, 1);
      assert.equal(plan.goals[0]?.title, '### Verification checklist:');
      assert.doesNotMatch(plan.goals[0]?.id ?? '', /run-tests|run-lint|parent-stories/);
    });
  });

  it('does not atomize RALPLAN review and consensus sections into pseudo-goals', async () => {
    await withTempRepo(async (cwd) => {
      const brief = [
        '# Approved RALPLAN handoff',
        '',
        'Review artifact:',
        '- G104 verdict: APPROVE after evidence review',
        '- Review artifact: .gjc/plans/ralplan/run/review.md',
        '- Critic review: verification is concrete',
        '',
        'Consensus status:',
        '- Planner consensus: approved',
        '- Architect review: CLEAR',
        '- Implementation notes remain advisory until converted to compact goals',
        '',
        'Verification checklist:',
        '- Run targeted tests',
        '- Run build checks',
      ].join('\n');

      const plan = await createUltragoalPlan(cwd, { brief });

      assert.equal(plan.goals.length, 1);
      assert.equal(plan.goals[0]?.title, '# Approved RALPLAN handoff');
      assert.doesNotMatch(plan.goals[0]?.id ?? '', /g104|verdict|review-artifact|consensus-status/);
    });
  });

  it('fails closed for broad implicit plan-like markdown without compact stories', async () => {
    await withTempRepo(async (cwd) => {
      const broadBrief = [
        '# RALPLAN approved handoff',
        'Consensus status: approved for execution.',
        ...Array.from({ length: 21 }, (_, index) => `- Review or handoff detail ${index + 1}`),
      ].join('\n');

      await assert.rejects(
        () => createUltragoalPlan(cwd, { brief: broadBrief }),
        /Refusing to derive 21 implicit ultragoal goals.*--goal "Title::Objective".*### Stories\/### Goals/s,
      );
    });
  });

  it('keeps later sibling stories after an indented plain-label note', async () => {
    await withTempRepo(async (cwd) => {
      const plan = await createUltragoalPlan(cwd, {
        brief: '1. Story A\n   Notes:\n   - Keep as detail\n2. Story B',
      });

      assert.deepEqual(plan.goals.map((goal) => goal.title), ['Story A', 'Story B']);
      assert.match(plan.goals[0]?.objective ?? '', /Keep as detail/);
    });
  });

  it('prefers story-section goals over preface bullets', async () => {
    await withTempRepo(async (cwd) => {
      const plan = await createUltragoalPlan(cwd, {
        brief: '- Context\n\n### Stories\n  1. Ship parser fix\n  2. Add coverage',
      });

      assert.deepEqual(plan.goals.map((goal) => goal.title), ['Ship parser fix', 'Add coverage']);
    });
  });

  it('prefers indented markdown story headings over preface bullets', async () => {
    await withTempRepo(async (cwd) => {
      const plan = await createUltragoalPlan(cwd, {
        brief: '- Context\n\n  ### Stories\n    1. Ship parser fix\n    2. Add coverage',
      });

      assert.deepEqual(plan.goals.map((goal) => goal.title), ['Ship parser fix', 'Add coverage']);
    });
  });

  it('keeps sibling stories after an indented ATX note heading', async () => {
    await withTempRepo(async (cwd) => {
      const plan = await createUltragoalPlan(cwd, {
        brief: '1. Story A\n   ### Notes\n   - Keep as detail\n2. Story B',
      });

      assert.deepEqual(plan.goals.map((goal) => goal.title), ['Story A', 'Story B']);
      assert.match(plan.goals[0]?.objective ?? '', /Keep as detail/);
    });
  });

  it('keeps sibling stories after a blank before an indented ATX note heading', async () => {
    await withTempRepo(async (cwd) => {
      const plan = await createUltragoalPlan(cwd, {
        brief: '1. Story A\n\n   ### Notes\n   - Keep as detail\n2. Story B',
      });

      assert.deepEqual(plan.goals.map((goal) => goal.title), ['Story A', 'Story B']);
      assert.match(plan.goals[0]?.objective ?? '', /Keep as detail/);
    });
  });

  it('resumes unlabeled top-level story bullets after a non-story section break', async () => {
    await withTempRepo(async (cwd) => {
      const plan = await createUltragoalPlan(cwd, {
        brief: 'Acceptance criteria:\n- keep API stable\n\n- Ship parser fix\n- Add coverage',
      });

      assert.deepEqual(plan.goals.map((goal) => goal.title), ['Ship parser fix', 'Add coverage']);
    });
  });

  it('deduplicates derived list goals', async () => {
    await withTempRepo(async (cwd) => {
      const plan = await createUltragoalPlan(cwd, {
        brief: '- Ship parser fix\n- Ship parser fix\n- Add coverage',
      });

      assert.deepEqual(plan.goals.map((goal) => goal.title), ['Ship parser fix', 'Add coverage']);
    });
  });

  it('recognizes singular story headings when choosing goals over preface bullets', async () => {
    await withTempRepo(async (cwd) => {
      const plan = await createUltragoalPlan(cwd, {
        brief: '- Context\n\n### Story\n  1. Ship parser fix\n  2. Add coverage',
      });

      assert.deepEqual(plan.goals.map((goal) => goal.title), ['Ship parser fix', 'Add coverage']);
    });
  });

  it('starts one story at a time and emits an aggregate Codex goal handoff by default', async () => {
    await withTempRepo(async (cwd) => {
      await createUltragoalPlan(cwd, {
        brief: 'brief',
        goals: [
          { title: 'First', objective: 'Complete first milestone.' },
          { title: 'Second', objective: 'Complete second milestone.' },
        ],
      });

      const started = await startNextUltragoal(cwd, { now: new Date('2026-05-04T10:01:00Z') });
      assert.equal(started.goal?.id, 'G001-first');
      assert.equal(started.goal?.status, 'in_progress');
      assert.equal(started.plan.activeGoalId, 'G001-first');

      const resumed = await startNextUltragoal(cwd, { now: new Date('2026-05-04T10:02:00Z') });
      assert.equal(resumed.goal?.id, 'G001-first');
      assert.equal(resumed.resumed, true);

      const instruction = buildCodexGoalInstruction(started.goal!, started.plan);
      assert.match(instruction, /call get_goal/i);
      assert.match(instruction, /call create_goal/i);
      assert.match(instruction, /Codex goal = the whole ultragoal run/i);
      assert.match(instruction, /same aggregate objective as active/i);
      assert.match(instruction, /do not call update_goal yet/i);
      assert.match(instruction, /--codex-goal-json/);
      assert.match(instruction, /Complete the durable ultragoal plan/);
      assert.match(instruction, /including later accepted\/appended stories/);
      assert.match(instruction, /\.omx\/ultragoal\/ledger\.jsonl/);
      assert.match(instruction, new RegExp(escapeRegExp(LEADER_CONDUCTOR_BLOCK)));
      assert.match(instruction, /Complete first milestone/);
      assert.match(instruction, /does not call \/goal clear/);
      assert.match(instruction, /manually run \/goal clear/);
      assert.doesNotMatch(instruction, /fresh (?:Codex )?(?:thread|session)s?/i);
      assert.doesNotMatch(instruction, /\.\.\/\.\.\/codex/);
      assert.doesNotMatch(instruction, /`codex\s+goal\b/i);
      const unsupported = buildCodexGoalInstruction(started.goal!, started.plan, {
        autopilotSupervised: true,
        nativeSubagentSupport: { status: 'unsupported', reason: 'native_subagents_unsupported', source: 'persisted_support_blocker', evidenceSummary: 'native support disabled' },
      });
      assert.match(unsupported, /Reason: native_subagents_unsupported/);
      assert.match(unsupported, /Evidence: native support disabled/);
      assert.doesNotMatch(unsupported, /record-review-blockers/);
      assert.match(unsupported, /already assigned to an active Team.*Team protocol/i);
    });
  });

  it('emits final-story handoffs that block missing independent review before update_goal', async () => {
    await withTempRepo(async (cwd) => {
      await createUltragoalPlan(cwd, {
        brief: 'brief',
        goals: [{ title: 'Final', objective: 'Complete final milestone.' }],
      });
      const started = await startNextUltragoal(cwd);
      const aggregateInstruction = buildCodexGoalInstruction(started.goal!, started.plan);

      assert.match(aggregateInstruction, /independentReview evidence from both code-reviewer and architect subagents/);
      assert.match(aggregateInstruction, /independent delegation is unavailable\/skipped\/failed, do not call update_goal/);
      assert.match(aggregateInstruction, /APPROVE \+ CLEAR \+ independent code-reviewer and architect subagent evidence/);
      assert.match(aggregateInstruction, new RegExp(escapeRegExp(LEADER_CONDUCTOR_BLOCK)));

      await createUltragoalPlan(cwd, {
        brief: 'brief',
        codexGoalMode: 'per_story',
        goals: [{ title: 'Final', objective: 'Complete final milestone.' }],
        force: true,
      });
      const perStory = await startNextUltragoal(cwd);
      const perStoryInstruction = buildCodexGoalInstruction(perStory.goal!, perStory.plan);
      for (const [goal, plan] of [[started.goal!, started.plan], [perStory.goal!, perStory.plan]] as const) {
        const scoped = buildCodexGoalInstruction(goal, plan, { autopilotSupervised: true });
        assert.match(scoped, /agent_type: "executor"/);
        assert.match(scoped, /cleanup and review-fix product edits/);
        assert.match(scoped, /ai-slop-cleaner/);
        assert.match(scoped, /rerun verification/);
        assert.match(scoped, /independentReview/);
        assert.match(scoped, /already assigned to an active Team.*Team protocol/i);
        assert.match(scoped, /do not dispatch a redundant native executor/i);
        assert.match(scoped, /one performer lane per story/i);
        const unavailable = buildCodexGoalInstruction(goal, plan, { autopilotSupervised: true, nativeSubagentSupport: { status: 'role_routing_unavailable', source: 'persisted_role_routing_marker' } });
        assert.match(unavailable, /BLOCKED for product edits/);
        assert.doesNotMatch(unavailable, /agent_type: "executor"/);
        assert.match(unavailable, /already assigned to an active Team.*Team protocol/i);
        assert.match(unavailable, /otherwise.*BLOCKED for product edits/i);
        const unsupportedAutopilot = buildCodexGoalInstruction(goal, plan, { autopilotSupervised: true, nativeSubagentSupport: { status: 'unsupported', reason: 'native_subagents_unsupported', source: 'persisted_support_blocker' } });
        assert.match(unsupportedAutopilot, /already assigned to an active Team.*Team protocol/i);
        assert.match(unsupportedAutopilot, /Native independent review unavailable/);
        assert.doesNotMatch(unsupportedAutopilot, /terminalize the workflow as blocked/i);
        assert.equal((unsupportedAutopilot.match(/omx ultragoal record-review-blockers/g) ?? []).length, 1);
        const verificationIndex = unsupportedAutopilot.indexOf('rerun verification');
        assert.ok(verificationIndex >= 0, 'final quality gate must include post-cleaner verification');
        assert.ok(unsupportedAutopilot.indexOf('omx ultragoal record-review-blockers') > verificationIndex);
        const capacity = buildCodexGoalInstruction(goal, plan, { autopilotSupervised: true, capacityBlocked: true });
        assert.match(capacity, /already assigned to an active Team.*Team protocol/i);
        assert.match(capacity, /do not dispatch a redundant native executor/i);
        assert.match(capacity, /otherwise.*capacity is currently exhausted/i);
        assert.doesNotMatch(buildCodexGoalInstruction(goal, plan), /Autopilot executor handoff/);
      }


      assert.match(perStoryInstruction, /independentReview evidence from both code-reviewer and architect subagents/);
      assert.match(perStoryInstruction, /independent delegation is unavailable\/skipped\/failed, do not call update_goal/);
      assert.match(perStoryInstruction, /APPROVE \+ CLEAR \+ independent code-reviewer and architect subagent evidence/);
      assert.match(perStoryInstruction, new RegExp(escapeRegExp(LEADER_CONDUCTOR_BLOCK)));
      for (const [instruction, goal] of [[aggregateInstruction, started.goal!], [perStoryInstruction, perStory.goal!]] as const) {
        const finalCheckpoints = completeCheckpointCommands(instruction, goal.id);
        assert.equal(finalCheckpoints.length, 2, `${goal.id} ordinary final handoff must print ordinary and strict checkpoint commands`);
        const ordinaryFinal = finalCheckpoints.find(({ preceding }) => /ordinary completion checkpoint command/i.test(preceding));
        const strictFinal = finalCheckpoints.find(({ preceding }) => /strict completion checkpoint command/i.test(preceding));
        assert.ok(ordinaryFinal, `${goal.id} final handoff must label the ordinary completion command`);
        assert.ok(strictFinal, `${goal.id} final handoff must label the strict completion command`);
        assert.match(ordinaryFinal.line, /--quality-gate-json "<quality gate JSON or path>"$/);
        assert.doesNotMatch(ordinaryFinal.line, /--strict/);
        assert.match(strictFinal.line, /--quality-gate-json "<quality gate JSON or path>" --strict$/);
        const blockedCheckpoint = instruction
          .split('\n')
          .find((line) => line.includes(`omx ultragoal checkpoint --goal-id ${goal.id} --status blocked`));
        assert.ok(blockedCheckpoint);
        assert.doesNotMatch(blockedCheckpoint, /--strict/);
      }

      const nativeSubagentSupport = {
        status: 'unsupported' as const,
        reason: 'native_subagents_unsupported' as const,
        source: 'persisted_support_blocker' as const,
        evidenceSummary: 'native subagents are disabled in this runtime',
      };
      const unsupportedInstruction = buildCodexGoalInstruction(perStory.goal!, perStory.plan, { nativeSubagentSupport });
      assert.match(unsupportedInstruction, new RegExp(escapeRegExp(LEADER_CONDUCTOR_BLOCK)));
      assert.match(unsupportedInstruction, new RegExp(escapeRegExp(buildUnsupportedNativeSubagentGuidance(nativeSubagentSupport))));
      assert.match(unsupportedInstruction, /record-review-blockers/);
      assert.match(unsupportedInstruction, /non-clean blocker/);
      assert.match(unsupportedInstruction, /Native independent review unavailable/);
    });
  });

  it('checkpoints success, advances, and supports failed-goal retry', async () => {
    await withTempRepo(async (cwd) => {
      await createUltragoalPlan(cwd, {
        brief: 'brief',
        goals: [
          { title: 'First', objective: 'Complete first milestone.' },
          { title: 'Second', objective: 'Complete second milestone.' },
        ],
      });

      const first = await startNextUltragoal(cwd);
      const aggregateObjective = first.plan.codexObjective!;
      await assert.rejects(
        () => checkpointUltragoal(cwd, {
          goalId: first.goal!.id,
          status: 'complete',
          evidence: 'premature aggregate completion',
          codexGoal: { goal: { objective: aggregateObjective, status: 'complete' } },
        }),
        /expected active/,
      );
      await checkpointUltragoal(cwd, {
        goalId: first.goal!.id,
        status: 'complete',
        evidence: 'unit tests passed',
        codexGoal: { goal: { objective: aggregateObjective, status: 'active' } },
      });
      const second = await startNextUltragoal(cwd);
      assert.equal(second.goal?.id, 'G002-second');

      await assert.rejects(
        () => checkpointUltragoal(cwd, {
          goalId: second.goal!.id,
          status: 'complete',
          evidence: 'not final yet',
          codexGoal: { goal: { objective: aggregateObjective, status: 'active' } },
        }),
        /not complete/,
      );

      await checkpointUltragoal(cwd, { goalId: second.goal!.id, status: 'failed', evidence: 'blocked' });
      const noPending = await startNextUltragoal(cwd);
      assert.equal(noPending.goal, null);
      assert.equal(noPending.done, false);

      const retry = await startNextUltragoal(cwd, { retryFailed: true });
      assert.equal(retry.goal?.id, 'G002-second');
      assert.equal(retry.goal?.status, 'in_progress');
      assert.equal(retry.goal?.attempt, 2);

      const plan = await readUltragoalPlan(cwd);
      assert.equal(plan.goals[0]?.evidence, 'unit tests passed');
      const ledger = await readFile(join(cwd, '.omx/ultragoal/ledger.jsonl'), 'utf-8');
      assert.match(ledger, /"event":"goal_completed"/);
      assert.match(ledger, /"event":"goal_failed"/);
      assert.match(ledger, /"event":"goal_retried"/);
    });
  });


  it('reconciles completed task-scoped Codex proof to finish exploded aggregate ultragoal bookkeeping', async () => {
    await withTempRepo(async (cwd) => {
      const taskObjective = 'Fix the mismatch between Codex immutable completed goal snapshots and OMX ultragoal checkpoint reconciliation.';
      await createUltragoalPlan(cwd, {
        brief: taskObjective,
        goals: Array.from({ length: 136 }, (_, index) => ({
          title: `Micro goal ${index + 1}`,
          objective: `Synthetic bookkeeping slice ${index + 1}.`,
        })),
      });

      const first = await startNextUltragoal(cwd);
      assert.equal(first.goal?.id, 'G001-micro-goal-1');

      const reconciled = await checkpointUltragoal(cwd, {
        goalId: first.goal!.id,
        status: 'complete',
        evidence: 'Actual planned work done for .omx/ultragoal/goals.json G001-micro-goal-1; validation complete; reviews clean.',
        codexGoal: { goal: { objective: taskObjective, status: 'complete' } },
        qualityGate: cleanQualityGate(),
        now: new Date('2026-05-04T10:04:00Z'),
      });

      assert.equal(reconciled.goals.length, 136);
      assert.equal(reconciled.goals.filter((candidate) => candidate.status === 'complete').length, 1);
      assert.equal(reconciled.goals[0]?.status, 'complete');
      assert.equal(reconciled.goals[0]?.completedAt, '2026-05-04T10:04:00.000Z');
      assert.match(reconciled.goals[0]?.evidence ?? '', /planned work done/);
      assert.equal(reconciled.goals[0]?.failureReason, undefined);
      assert.equal(reconciled.activeGoalId, undefined);
      assert.equal(reconciled.aggregateCompletion?.status, 'complete');
      assert.match(reconciled.aggregateCompletion?.evidence ?? '', /planned work done/);
      assert.equal(isUltragoalDone(reconciled), true);

      const next = await startNextUltragoal(cwd);
      assert.equal(next.goal, null);
      assert.equal(next.done, true);

      const ledger = await readFile(join(cwd, '.omx/ultragoal/ledger.jsonl'), 'utf-8');
      assert.match(ledger, /checkpointed active microgoal row was reconciled to complete/);
      assert.equal((ledger.match(/"event":"aggregate_completed"/g) ?? []).length, 1);
      assert.equal((ledger.match(/"event":"goal_completed"/g) ?? []).length, 1);
    });
  });

  it('fails closed for task-scoped aggregate completion without plan mapping or evidence', async () => {
    await withTempRepo(async (cwd) => {
      const taskObjective = 'Implement the reconciler fix described in the approved ultragoal brief.';
      await createUltragoalPlan(cwd, {
        brief: taskObjective,
        goals: [
          { title: 'First', objective: 'Synthetic slice 1.' },
          { title: 'Second', objective: 'Synthetic slice 2.' },
        ],
      });

      const first = await startNextUltragoal(cwd);
      await assert.rejects(
        () => checkpointUltragoal(cwd, {
          goalId: first.goal!.id,
          status: 'complete',
          evidence: 'Actual planned work done for .omx/ultragoal/goals.json G001-first; validation complete; reviews clean.',
          codexGoal: { goal: { objective: 'Unrelated completed task', status: 'complete' } },
          qualityGate: cleanQualityGate(),
        }),
        /objective mismatch/,
      );

      await assert.rejects(
        () => checkpointUltragoal(cwd, {
          goalId: first.goal!.id,
          status: 'complete',
          evidence: 'Actual planned work done for .omx/ultragoal/goals.json G001-first; validation complete; reviews clean.',
          codexGoal: { goal: { objective: 'Audit .omx/ultragoal/goals.json for a different unrelated task', status: 'complete' } },
          qualityGate: cleanQualityGate(),
        }),
        /objective mismatch/,
      );

      await assert.rejects(
        () => checkpointUltragoal(cwd, {
          goalId: first.goal!.id,
          status: 'complete',
          evidence: 'done',
          codexGoal: { goal: { objective: taskObjective, status: 'complete' } },
          qualityGate: cleanQualityGate(),
        }),
        /active in-progress/,
      );

      await assert.rejects(
        () => checkpointUltragoal(cwd, {
          goalId: first.goal!.id,
          status: 'complete',
          evidence: 'Actual planned work done for .omx/ultragoal/goals.json G001-first; validation complete; reviews clean.',
          strict: true,
          codexGoal: { goal: { objective: taskObjective, status: 'complete' } },
        }),
        /quality-gate-json|quality gate/i,
      );
    });
  });

  it('fails closed for task-scoped aggregate completion on a non-active microgoal id', async () => {
    await withTempRepo(async (cwd) => {
      const taskObjective = 'Fix the mismatch between Codex immutable completed goal snapshots and OMX ultragoal checkpoint reconciliation.';
      await createUltragoalPlan(cwd, {
        brief: taskObjective,
        goals: [
          { title: 'First', objective: 'Synthetic slice 1.' },
          { title: 'Second', objective: 'Synthetic slice 2.' },
        ],
      });

      const first = await startNextUltragoal(cwd);
      assert.equal(first.goal?.id, 'G001-first');
      assert.equal(first.plan.activeGoalId, 'G001-first');

      await assert.rejects(
        () => checkpointUltragoal(cwd, {
          goalId: 'G002-second',
          status: 'complete',
          evidence: 'Actual planned work done for .omx/ultragoal/goals.json G002-second; validation complete; reviews clean.',
          codexGoal: { goal: { objective: taskObjective, status: 'complete' } },
          qualityGate: cleanQualityGate(),
        }),
        /active in-progress/,
      );

      const plan = await readUltragoalPlan(cwd);
      assert.equal(plan.activeGoalId, 'G001-first');
      assert.equal(plan.aggregateCompletion, undefined);
      assert.equal(plan.goals.find((goal) => goal.id === 'G001-first')?.status, 'in_progress');
      assert.equal(plan.goals.find((goal) => goal.id === 'G002-second')?.status, 'pending');

      const ledger = await readFile(join(cwd, '.omx/ultragoal/ledger.jsonl'), 'utf-8');
      assert.equal((ledger.match(/"event":"aggregate_completed"/g) ?? []).length, 0);
    });
  });

  it('labels ordinary and strict final checkpoint commands in both Codex goal modes', async () => {
    for (const codexGoalMode of ['aggregate', 'per_story'] as const) {
      await withTempRepo(async (cwd) => {
        await createUltragoalPlan(cwd, {
          brief: `ordinary and strict final checkpoint text (${codexGoalMode})`,
          codexGoalMode,
          goals: [
            { title: 'First', objective: 'Complete first milestone.' },
            { title: 'Second', objective: 'Complete second milestone.' },
          ],
        });
        const started = await startNextUltragoal(cwd);
        assert.ok(started.goal);
        assert.equal(isFinalRunCompletionCandidate(started.plan, started.goal), false);
        const nonFinalInstruction = buildCodexGoalInstruction(started.goal, started.plan);
        const nonFinalCheckpoints = completeCheckpointCommands(nonFinalInstruction, started.goal.id);
        assert.equal(nonFinalCheckpoints.length, 1, `${codexGoalMode} non-final handoff must print one checkpoint command`);
        assert.match(nonFinalCheckpoints[0]!.line, /--codex-goal-json/);
        assert.doesNotMatch(nonFinalCheckpoints[0]!.line, /--strict/);
        assert.doesNotMatch(nonFinalCheckpoints[0]!.line, /--quality-gate-json/);
        for (const blockedLine of nonFinalInstruction.split('\n').filter((line) => line.includes('--status blocked'))) {
          assert.doesNotMatch(blockedLine, /--strict/);
        }
      });

      await withTempRepo(async (cwd) => {
        await createUltragoalPlan(cwd, {
          brief: `ordinary and strict final checkpoint text (${codexGoalMode})`,
          codexGoalMode,
          goals: [{ title: 'Final', objective: 'Complete final milestone.' }],
        });
        const started = await startNextUltragoal(cwd);
        assert.ok(started.goal);
        assert.equal(isFinalRunCompletionCandidate(started.plan, started.goal), true);
        assert.equal(started.goal.resolvesReviewBlockedGoalId, undefined);
        const finalInstruction = buildCodexGoalInstruction(started.goal, started.plan);
        const finalCheckpoints = completeCheckpointCommands(finalInstruction, started.goal.id);
        assert.equal(finalCheckpoints.length, 2, `${codexGoalMode} ordinary final handoff must print two checkpoint commands`);
        const ordinaryFinal = finalCheckpoints.find(({ preceding }) => /ordinary completion checkpoint command/i.test(preceding));
        const strictFinal = finalCheckpoints.find(({ preceding }) => /strict completion checkpoint command/i.test(preceding));
        assert.ok(ordinaryFinal, `${codexGoalMode} final handoff must label the ordinary completion command`);
        assert.ok(strictFinal, `${codexGoalMode} final handoff must label the strict completion command`);
        assert.match(ordinaryFinal.line, /--quality-gate-json "<quality gate JSON or path>"$/);
        assert.doesNotMatch(ordinaryFinal.line, /--strict/);
        assert.match(strictFinal.line, /--quality-gate-json "<quality gate JSON or path>" --strict$/);
        for (const blockedLine of finalInstruction.split('\n').filter((line) => line.includes('--status blocked'))) {
          assert.doesNotMatch(blockedLine, /--strict/);
        }
      });

      await withTempRepo(async (cwd) => {
        await createUltragoalPlan(cwd, {
          brief: `review resolver final checkpoint text (${codexGoalMode})`,
          codexGoalMode,
          goals: [{ title: 'Final', objective: 'Complete final milestone.' }],
        });
        const started = await startNextUltragoal(cwd);
        assert.ok(started.goal);
        const reviewObjective = codexGoalMode === 'aggregate' ? started.plan.codexObjective! : started.goal.objective;
        await recordFinalReviewBlockers(cwd, {
          goalId: started.goal.id,
          title: 'Resolve final code-review blockers',
          objective: 'Fix final code-review blockers and rerun final gates.',
          evidence: 'code-reviewer REQUEST CHANGES before resolver',
          codexGoal: { goal: { objective: reviewObjective, status: 'active' } },
        });
        const resolver = await startNextUltragoal(cwd);
        assert.ok(resolver.goal);
        assert.equal(resolver.goal.resolvesReviewBlockedGoalId, started.goal.id);
        assert.equal(isFinalRunCompletionCandidate(resolver.plan, resolver.goal), true);
        const resolverInstruction = buildCodexGoalInstruction(resolver.goal, resolver.plan);
        assert.match(resolverInstruction, /Review resolution always validates the full gate/);
        assert.doesNotMatch(resolverInstruction, /ordinary completion checkpoint command/i);
        const resolverCheckpoints = completeCheckpointCommands(resolverInstruction, resolver.goal.id);
        assert.equal(resolverCheckpoints.length, 1, `${codexGoalMode} review resolver handoff must print only a strict checkpoint command`);
        assert.match(resolverCheckpoints[0]!.preceding, /strict completion checkpoint command/i);
        assert.match(resolverCheckpoints[0]!.line, /--quality-gate-json "<quality gate JSON or path>" --strict$/);
        for (const blockedLine of resolverInstruction.split('\n').filter((line) => line.includes('--status blocked'))) {
          assert.doesNotMatch(blockedLine, /--strict/);
        }
      });
    }
  });

  it('keeps review resolver handoffs strict-only across conductor and autopilot guidance', async () => {
    const unsupportedSupport = {
      status: 'unsupported' as const,
      reason: 'native_subagents_unsupported' as const,
      source: 'persisted_support_blocker' as const,
      evidenceSummary: 'native support disabled',
    };
    const supportedSupport = {
      status: 'supported' as const,
      source: 'hook_payload_available_tools' as const,
      evidenceSummary: 'native agent available',
    };
    for (const codexGoalMode of ['aggregate', 'per_story'] as const) {
      await withTempRepo(async (cwd) => {
        await createUltragoalPlan(cwd, {
          brief: `review resolver guidance text (${codexGoalMode})`,
          codexGoalMode,
          goals: [{ title: 'Final', objective: 'Complete final milestone.' }],
        });
        const started = await startNextUltragoal(cwd);
        assert.ok(started.goal);
        const reviewObjective = codexGoalMode === 'aggregate' ? started.plan.codexObjective! : started.goal.objective;
        await recordFinalReviewBlockers(cwd, {
          goalId: started.goal.id,
          title: 'Resolve final code-review blockers',
          objective: 'Fix final code-review blockers and rerun final gates.',
          evidence: 'code-reviewer REQUEST CHANGES before resolver',
          codexGoal: { goal: { objective: reviewObjective, status: 'active' } },
        });
        const resolver = await startNextUltragoal(cwd);
        assert.ok(resolver.goal);
        assert.equal(resolver.goal.resolvesReviewBlockedGoalId, started.goal.id);

        const standaloneUnsupported = buildCodexGoalInstruction(resolver.goal, resolver.plan, { nativeSubagentSupport: unsupportedSupport });
        const autopilotUnsupported = buildCodexGoalInstruction(resolver.goal, resolver.plan, { autopilotSupervised: true, nativeSubagentSupport: unsupportedSupport });
        const autopilotSupported = buildCodexGoalInstruction(resolver.goal, resolver.plan, { autopilotSupervised: true, nativeSubagentSupport: supportedSupport });
        for (const [label, instruction] of [
          ['standalone unsupported', standaloneUnsupported],
          ['autopilot unsupported', autopilotUnsupported],
          ['autopilot supported', autopilotSupported],
        ] as const) {
          assert.doesNotMatch(instruction, /ordinary completion/i, `${codexGoalMode} ${label} resolver handoff must not offer ordinary completion`);
          assert.match(instruction, /--quality-gate-json "<quality gate JSON or path>" --strict/);
          assert.match(instruction, /omx ultragoal record-review-blockers/);
        }
        assert.match(standaloneUnsupported, /do not call update_goal for clean completion/);
        assert.match(standaloneUnsupported, /create a non-clean blocker/);
        assert.match(autopilotUnsupported, /do not treat final review as clean or call update_goal for clean completion/);
        assert.match(autopilotUnsupported, /follow the final quality gate after story execution and verification/);
        assert.match(autopilotSupported, /keep the independent review gate/);
      });
    }
  });

  it('requires aggregate Codex goal completion only for the final story', async () => {
    await withTempRepo(async (cwd) => {
      await createUltragoalPlan(cwd, {
        brief: 'brief',
        goals: [
          { title: 'First', objective: 'Complete first milestone.' },
          { title: 'Second', objective: 'Complete second milestone.' },
        ],
      });

      const first = await startNextUltragoal(cwd);
      const aggregateObjective = first.plan.codexObjective!;
      const firstInstruction = buildCodexGoalInstruction(first.goal!, first.plan);
      const nonFinalCheckpoint = firstInstruction
        .split('\n')
        .find((line) => line.includes(`omx ultragoal checkpoint --goal-id ${first.goal!.id} --status complete`));
      assert.ok(nonFinalCheckpoint, 'non-final aggregate handoff must print a checkpoint command');
      assert.match(nonFinalCheckpoint, /--codex-goal-json/);
      assert.doesNotMatch(nonFinalCheckpoint, /--strict/);
      await checkpointUltragoal(cwd, {
        goalId: first.goal!.id,
        status: 'complete',
        evidence: 'first audit passed',
        codexGoal: { goal: { objective: aggregateObjective, status: 'active' } },
      });

      const midRunPlan = await readUltragoalPlan(cwd);
      assert.equal(midRunPlan.goals.find((goal) => goal.id === 'G001-first')?.status, 'complete');
      assert.equal(midRunPlan.goals.find((goal) => goal.id === 'G002-second')?.status, 'pending');
      assert.equal(midRunPlan.aggregateCompletion, undefined);
      assert.equal(summarizeUltragoalPlan(midRunPlan).aggregateComplete, false);

      const second = await startNextUltragoal(cwd);
      const finalInstruction = buildCodexGoalInstruction(second.goal!, second.plan);
      const finalCheckpoints = completeCheckpointCommands(finalInstruction, second.goal!.id);
      assert.equal(finalCheckpoints.length, 2, 'final aggregate handoff must print ordinary and strict checkpoint commands');
      assert.ok(finalCheckpoints.some(({ line }) => /--quality-gate-json "<quality gate JSON or path>"$/.test(line) && !line.includes('--strict')));
      assert.ok(finalCheckpoints.some(({ line }) => /--quality-gate-json "<quality gate JSON or path>" --strict$/.test(line)));
      await checkpointUltragoal(cwd, {
        goalId: second.goal!.id,
        status: 'complete',
        evidence: 'final audit passed',
        codexGoal: { goal: { objective: aggregateObjective, status: 'complete' } },
        qualityGate: cleanQualityGate(),
      });

      const plan = await readUltragoalPlan(cwd);
      assert.equal(plan.goals.find((goal) => goal.id === second.goal!.id)?.status, 'complete');
      assert.equal(plan.goals.every((goal) => goal.status === 'complete'), true);
      assert.equal(plan.activeGoalId, undefined);
      assert.equal(plan.aggregateCompletion?.status, 'complete');
      const summary = summarizeUltragoalPlan(plan);
      assert.equal(summary.aggregateComplete, true);
      assert.equal(summary.artifactComplete, true);
      const ledger = await readFile(join(cwd, '.omx/ultragoal/ledger.jsonl'), 'utf-8');
      assert.equal((ledger.match(/"event":"goal_completed"/g) ?? []).length, 2);
      assert.equal((ledger.match(/"event":"aggregate_completed"/g) ?? []).length, 1);
    });
  });

  it('treats existing v1 plans without mode metadata as legacy per-story plans', async () => {
    await withTempRepo(async (cwd) => {
      const created = await createUltragoalPlan(cwd, {
        brief: 'brief',
        codexGoalMode: 'per_story',
        goals: [
          { title: 'First', objective: 'Complete first milestone.' },
        ],
      });
      delete created.codexGoalMode;
      delete created.codexObjective;
      await writeFile(join(cwd, '.omx/ultragoal/goals.json'), `${JSON.stringify(created, null, 2)}\n`);

      const first = await startNextUltragoal(cwd);
      const instruction = buildCodexGoalInstruction(first.goal!, first.plan);
      assert.match(instruction, /Ultragoal active-goal handoff/);
      assert.match(instruction, /Codex goal context/);
      assert.doesNotMatch(instruction, /fresh (?:Codex )?(?:thread|session)s?/i);

      await checkpointUltragoal(cwd, {
        goalId: first.goal!.id,
        status: 'complete',
        evidence: 'legacy per-story audit passed',
        codexGoal: { goal: { objective: first.goal!.objective, status: 'complete' } },
        qualityGate: cleanQualityGate(),
      });

      const plan = await readUltragoalPlan(cwd);
      assert.equal(plan.goals[0]?.status, 'complete');
    });
  });

  it('appends goals without changing the stored aggregate objective', async () => {
    await withTempRepo(async (cwd) => {
      const plan = await createUltragoalPlan(cwd, {
        brief: 'brief',
        goals: [{ title: 'First', objective: 'Complete first milestone.' }],
      });
      const objective = plan.codexObjective;
      assert.equal(objective, ULTRAGOAL_AGGREGATE_CODEX_OBJECTIVE);
      const added = await addUltragoalGoal(cwd, {
        title: 'Resolve final code-review blockers',
        objective: 'Fix review blockers and rerun final gates.',
        evidence: 'review findings',
      });

      assert.equal(added.goal.id, 'G002-resolve-final-code-review-blockers');
      assert.equal(added.goal.status, 'pending');
      assert.equal(added.plan.codexObjective, objective);
      assert.doesNotMatch(added.plan.codexObjective ?? '', /G002-resolve-final-code-review-blockers/);

      const ledger = await readFile(join(cwd, '.omx/ultragoal/ledger.jsonl'), 'utf-8');
      assert.match(ledger, /"event":"goal_added"/);
    });
  });

  it('threads tokenBudget through createUltragoalPlan and per-story addUltragoalGoal', async () => {
    await withTempRepo(async (cwd) => {
      const created = await createUltragoalPlan(cwd, {
        brief: 'budgeted per-story plan',
        codexGoalMode: 'per_story',
        goals: [{ title: 'Build', objective: 'Build the package.' }],
        tokenBudget: 6400,
      });
      assert.equal(created.goals[0]?.tokenBudget, 6400);

      const added = await addUltragoalGoal(cwd, {
        title: 'Test',
        objective: 'Run the tests.',
        tokenBudget: 3200,
      });
      assert.equal(added.plan.goals[0]?.tokenBudget, 6400);
      assert.equal(added.goal.tokenBudget, 3200);

      const reloaded = await readUltragoalPlan(cwd);
      assert.deepEqual(reloaded.goals.map((goal) => goal.tokenBudget), [6400, 3200]);
      const next = await startNextUltragoal(cwd);
      const instruction = buildCodexGoalInstruction(next.goal!, next.plan);
      assert.match(instruction, /"token_budget": 6400/);
    });
  });

  it('stores one aggregate plan tokenBudget and rejects add-goal budgets or ambiguous per-story plans', async () => {
    await withTempRepo(async (cwd) => {
      const created = await createUltragoalPlan(cwd, {
        brief: '- First milestone\n- Second milestone',
        tokenBudget: 9000,
      });
      assert.equal(created.tokenBudget, 9000);
      assert.equal(created.goals.length, 2);
      assert.equal(created.goals.every((goal) => goal.tokenBudget === undefined), true);

      const next = await startNextUltragoal(cwd);
      const instruction = buildCodexGoalInstruction(next.goal!, next.plan);
      assert.equal((instruction.match(/token_budget/g) ?? []).length, 1);
      assert.match(instruction, /"token_budget": 9000/);

      const before = await readFile(join(cwd, '.omx/ultragoal/goals.json'), 'utf-8');
      await assert.rejects(
        () => addUltragoalGoal(cwd, { title: 'Later', objective: 'Later work.', tokenBudget: 100 }),
        /aggregate ultragoal plan/,
      );
      assert.equal(await readFile(join(cwd, '.omx/ultragoal/goals.json'), 'utf-8'), before);
    });

    await withTempRepo(async (cwd) => {
      await assert.rejects(
        () => createUltragoalPlan(cwd, {
          brief: '- First milestone\n- Second milestone',
          codexGoalMode: 'per_story',
          tokenBudget: 100,
        }),
        /per-story plan with 2 stories.*individually/,
      );
      assert.equal(existsSync(join(cwd, '.omx/ultragoal/goals.json')), false);
    });

    await withTempRepo(async (cwd) => {
      for (const tokenBudget of [0, -1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1]) {
        await assert.rejects(
          () => createUltragoalPlan(cwd, { brief: '- First milestone', tokenBudget }),
          /tokenBudget must be a positive safe integer/,
        );
      }
      assert.equal(existsSync(join(cwd, '.omx/ultragoal/goals.json')), false);
    });
  });

  it('rejects a null final readback before migrating a legacy aggregate plan', async () => {
    await withTempRepo(async (cwd) => {
      await createUltragoalPlan(cwd, { brief: '- Demo' });
      const { plan, goal } = await startNextUltragoal(cwd);
      plan.codexObjective = 'Complete all ultragoal stories in .omx/ultragoal/goals.json: G001-demo Demo';
      const before = JSON.stringify(plan);
      await writeFile(join(cwd, plan.goalsPath), before);
      const ledger = await readFile(join(cwd, plan.ledgerPath), 'utf-8');
      await assert.rejects(checkpointUltragoal(cwd, {
        goalId: goal!.id, status: 'complete', codexGoal: { goal: null }, evidence: 'done',
      }), /null/);
      assert.equal(await readFile(join(cwd, plan.goalsPath), 'utf-8'), before);
      assert.equal(await readFile(join(cwd, plan.ledgerPath), 'utf-8'), ledger);
      const migrated = await checkpointUltragoal(cwd, {
        goalId: goal!.id, status: 'complete', evidence: 'done',
        codexGoal: { goal: { objective: ULTRAGOAL_AGGREGATE_CODEX_OBJECTIVE, status: 'complete' } },
      });
      assert.equal(migrated.codexObjective, ULTRAGOAL_AGGREGATE_CODEX_OBJECTIVE);
      assert.equal(migrated.aggregateCompletion?.status, 'complete');
    });
  });

  for (const mode of ['aggregate', 'per_story'] as const) {
    it('limits creation to initial setup when resuming ' + mode + ' after a null readback', async () => {
      await withTempRepo(async (cwd) => {
        await createUltragoalPlan(cwd, { brief: mode === 'aggregate' ? '- Last' : '- First\n- Last', codexGoalMode: mode });
        const { goal } = await startNextUltragoal(cwd);
        await assert.rejects(checkpointUltragoal(cwd, {
          goalId: goal!.id, status: 'complete', codexGoal: { goal: null }, evidence: 'done',
        }), /null/);
        const resumed = await startNextUltragoal(cwd);
        assert.equal(resumed.resumed, true);
        assert.equal(resumed.goal?.id, goal!.id);
        const handoff = buildCodexGoalInstruction(resumed.goal!, resumed.plan);
        assert.match(handoff, /initial setup only.*create_goal/i);
        assert.match(handoff, /get_goal.*null.*do not create or clear/i);
      });
    });
  }

  it('migrates legacy enumerated aggregate objectives to the pointer contract', async () => {
    await withTempRepo(async (cwd) => {
      await mkdir(join(cwd, '.omx/ultragoal'), { recursive: true });
      const legacyObjective = 'Complete all ultragoal stories in .omx/ultragoal/goals.json: G001-first First; G002-second Second';
      await writeFile(join(cwd, '.omx/ultragoal/goals.json'), `${JSON.stringify({
        version: 1,
        createdAt: '2026-05-04T10:00:00.000Z',
        updatedAt: '2026-05-04T10:00:00.000Z',
        briefPath: '.omx/ultragoal/brief.md',
        goalsPath: '.omx/ultragoal/goals.json',
        ledgerPath: '.omx/ultragoal/ledger.jsonl',
        codexGoalMode: 'aggregate',
        codexObjective: legacyObjective,
        goals: [
          { id: 'G001-first', title: 'First', objective: 'Complete first.', status: 'pending', attempt: 0, createdAt: '2026-05-04T10:00:00.000Z', updatedAt: '2026-05-04T10:00:00.000Z' },
          { id: 'G002-second', title: 'Second', objective: 'Complete second.', status: 'pending', attempt: 0, createdAt: '2026-05-04T10:00:00.000Z', updatedAt: '2026-05-04T10:00:00.000Z' },
        ],
      }, null, 2)}\n`);
      await writeFile(join(cwd, '.omx/ultragoal/ledger.jsonl'), '');

      const plan = await readUltragoalPlan(cwd);

      assert.equal(plan.codexObjective, ULTRAGOAL_AGGREGATE_CODEX_OBJECTIVE);
      assert.deepEqual(plan.codexObjectiveAliases, [legacyObjective]);
      assert.doesNotMatch(plan.codexObjective ?? '', /G001-first/);
      const persisted = JSON.parse(await readFile(join(cwd, '.omx/ultragoal/goals.json'), 'utf-8')) as UltragoalPlan;
      assert.equal(persisted.codexObjective, ULTRAGOAL_AGGREGATE_CODEX_OBJECTIVE);
      assert.deepEqual(persisted.codexObjectiveAliases, [legacyObjective]);
      const ledger = await readFile(join(cwd, '.omx/ultragoal/ledger.jsonl'), 'utf-8');
      assert.match(ledger, /"event":"aggregate_objective_migrated"/);
      assert.match(ledger, /legacy enumerated aggregate Codex objective/);
    });
  });

  it('accepts migrated legacy aggregate objective aliases for active Codex snapshots', async () => {
    await withTempRepo(async (cwd) => {
      const legacyObjective = 'Complete all ultragoal stories in .omx/ultragoal/goals.json: G001-first First; G002-second Second';
      await createUltragoalPlan(cwd, {
        brief: 'brief',
        goals: [
          { title: 'First', objective: 'Complete first.' },
          { title: 'Second', objective: 'Complete second.' },
        ],
      });
      const planPath = join(cwd, '.omx/ultragoal/goals.json');
      const legacyPlan = JSON.parse(await readFile(planPath, 'utf-8')) as UltragoalPlan;
      legacyPlan.codexObjective = legacyObjective;
      await writeFile(planPath, `${JSON.stringify(legacyPlan, null, 2)}\n`);

      const first = await startNextUltragoal(cwd);
      const checkpointed = await checkpointUltragoal(cwd, {
        goalId: first.goal!.id,
        status: 'complete',
        evidence: 'legacy active Codex objective alias still represents the migrated aggregate run.',
        codexGoal: { goal: { objective: legacyObjective, status: 'active' } },
      });

      assert.equal(checkpointed.goals[0]?.status, 'complete');
      assert.equal(checkpointed.codexObjective, ULTRAGOAL_AGGREGATE_CODEX_OBJECTIVE);
      assert.deepEqual(checkpointed.codexObjectiveAliases, [legacyObjective]);
    });
  });

  it('applies steering idempotently and keeps split replacements schedulable', async () => {
    await withTempRepo(async (cwd) => {
      await createUltragoalPlan(cwd, {
        brief: 'brief',
        goals: [
          { title: 'Core steering model', objective: 'Implement bounded dynamic steering.' },
          { title: 'CLI bridge', objective: 'Expose structured steering through the CLI.' },
          { title: 'Hook bridge', objective: 'Bridge explicit steering directives.' },
        ],
      });

      const firstSteer = await steerUltragoal(cwd, {
        kind: 'split_subgoal',
        source: 'finding',
        targetGoalIds: ['G001-core-steering-model'],
        childGoals: [
          { title: 'Core steering schema', objective: 'Add steering proposal and audit schema.' },
          { title: 'Core steering scheduler semantics', objective: 'Make superseded and blocked metadata affect scheduling and completion.' },
        ],
        evidence: 'Implementation findings show schema and scheduler invariants should be isolated.',
        rationale: 'Splitting reduces coupling without deleting or weakening the original goal.',
        idempotencyKey: 'steering-idempotency-check',
      });

      assert.equal(firstSteer.accepted, true);
      assert.equal(firstSteer.deduped, false);
      assert.equal(firstSteer.plan.goals.find((goal) => goal.id === 'G001-core-steering-model')?.steeringStatus, 'superseded');
      assert.equal(firstSteer.plan.goals.find((goal) => goal.id === 'G004-core-steering-schema')?.supersedes?.[0], 'G001-core-steering-model');
      assert.equal(firstSteer.plan.goals.find((goal) => goal.id === 'G005-core-steering-scheduler-semantics')?.supersedes?.[0], 'G001-core-steering-model');
      assert.equal(firstSteer.plan.goals.filter((goal) => goal.steeringStatus === 'superseded').length, 1);
      assert.equal(isUltragoalDone(firstSteer.plan), false);

      const started = await startNextUltragoal(cwd);
      assert.equal(started.goal?.id, 'G004-core-steering-schema');
      assert.equal(started.goal?.status, 'in_progress');
      assert.equal(started.resumed, false);

      const secondSteer = await steerUltragoal(cwd, {
        kind: 'split_subgoal',
        source: 'finding',
        targetGoalIds: ['G001-core-steering-model'],
        childGoals: [
          { title: 'Core steering schema', objective: 'Add steering proposal and audit schema.' },
          { title: 'Core steering scheduler semantics', objective: 'Make superseded and blocked metadata affect scheduling and completion.' },
        ],
        evidence: 'Implementation findings show schema and scheduler invariants should be isolated.',
        rationale: 'Splitting reduces coupling without deleting or weakening the original goal.',
        idempotencyKey: 'steering-idempotency-check',
      });

      assert.equal(secondSteer.accepted, true);
      assert.equal(secondSteer.deduped, true);
      assert.equal(secondSteer.plan.goals.filter((goal) => goal.id === 'G004-core-steering-schema').length, 1);
      assert.equal(secondSteer.plan.goals.filter((goal) => goal.id === 'G005-core-steering-scheduler-semantics').length, 1);

      const ledger = await readFile(join(cwd, '.omx/ultragoal/ledger.jsonl'), 'utf-8');
      assert.equal((ledger.match(/"event":"steering_accepted"/g) ?? []).length, 1);
    });
  });

  it('records final aggregate review blockers atomically and starts the blocker next', async () => {
    await withTempRepo(async (cwd) => {
      await createUltragoalPlan(cwd, {
        brief: 'brief',
        goals: [{ title: 'Final', objective: 'Complete final milestone.' }],
      });
      const started = await startNextUltragoal(cwd);
      const objective = started.plan.codexObjective!;

      const result = await recordFinalReviewBlockers(cwd, {
        goalId: started.goal!.id,
        title: 'Resolve final code-review blockers',
        objective: 'Fix final code-review blockers and rerun final gates.',
        evidence: 'code-review REQUEST CHANGES',
        codexGoal: { goal: { objective, status: 'active' } },
      });

      assert.equal(result.blockedGoal.status, 'review_blocked');
      assert.equal(result.addedGoal.status, 'pending');
      assert.equal(result.addedGoal.resolvesReviewBlockedGoalId, result.blockedGoal.id);
      assert.deepEqual(result.blockedGoal.reviewBlockerResolution, {
        resolverGoalId: result.addedGoal.id,
        status: 'pending',
        evidence: 'code-review REQUEST CHANGES',
      });
      assert.equal(result.plan.activeGoalId, undefined);
      assert.equal(result.plan.codexObjective, objective);

      const next = await startNextUltragoal(cwd);
      assert.equal(next.goal?.id, result.addedGoal.id);

      const ledger = await readFile(join(cwd, '.omx/ultragoal/ledger.jsonl'), 'utf-8');
      assert.match(ledger, /"event":"final_review_failed"/);
      assert.match(ledger, /"event":"goal_review_blocked"/);
    });
  });

  it('reconciles a review-blocked final story when the appended resolver completes with a clean quality gate', async () => {
    await withTempRepo(async (cwd) => {
      await createUltragoalPlan(cwd, {
        brief: 'brief',
        goals: [{ title: 'Final', objective: 'Complete final milestone.' }],
      });
      const started = await startNextUltragoal(cwd);
      const objective = started.plan.codexObjective!;

      const blocked = await recordFinalReviewBlockers(cwd, {
        goalId: started.goal!.id,
        title: 'Resolve final code-review blockers',
        objective: 'Fix final code-review blockers and rerun final gates.',
        evidence: 'code-reviewer REQUEST CHANGES before resolver',
        codexGoal: { goal: { objective, status: 'active' } },
      });
      assert.equal(blocked.blockedGoal.status, 'review_blocked');
      assert.equal(summarizeUltragoalPlan(blocked.plan).reviewBlocked, 1);

      const resolver = await startNextUltragoal(cwd);
      assert.equal(resolver.goal?.id, blocked.addedGoal.id);
      assert.equal(isFinalRunCompletionCandidate(resolver.plan, resolver.goal!), true);

      const completed = await checkpointUltragoal(cwd, {
        goalId: blocked.addedGoal.id,
        status: 'complete',
        evidence: `${blocked.addedGoal.id} fixed blockers; final gate passed for .omx/ultragoal/goals.json`,
        codexGoal: { goal: { objective, status: 'complete' } },
        qualityGate: cleanQualityGate(),
      });
      const parent = completed.goals.find((goal) => goal.id === blocked.blockedGoal.id);
      const summary = summarizeUltragoalPlan(completed);

      assert.equal(parent?.status, 'complete');
      assert.equal(parent?.reviewBlockerResolution?.status, 'complete');
      assert.equal(parent?.reviewBlockerResolution?.resolverGoalId, blocked.addedGoal.id);
      assert.equal(summary.complete, 2);
      assert.equal(summary.reviewBlocked, 0);
      assert.equal(summary.steeringBlocked, 0);
      assert.equal(summary.aggregateComplete, true);
      assert.equal(summary.artifactComplete, true);
      assert.equal(isUltragoalDone(completed), true);

      const ledger = await readFile(join(cwd, '.omx/ultragoal/ledger.jsonl'), 'utf-8');
      assert.match(ledger, /"event":"final_review_failed"/);
      assert.match(ledger, /code-reviewer REQUEST CHANGES before resolver/);
      assert.match(ledger, /Review-blocked final story resolved by/);
      assert.match(ledger, /"event":"aggregate_completed"/);
    });
  });

  it('rejects additions or steering that would strand a designated resolver', async () => {
    await withTempRepo(async cwd => {
      await createUltragoalPlan(cwd, { brief: 'Synthetic delivery' });
      const { plan, goal } = await startNextUltragoal(cwd);
      const { addedGoal } = await recordFinalReviewBlockers(cwd, {
        goalId: goal!.id, title: 'Review fix', objective: 'Fix findings', evidence: 'REQUEST CHANGES',
        codexGoal: { goal: { objective: plan.codexObjective, status: 'active' } },
      });
      const extra = { title: 'Extra', objective: 'Additional checks' };
      const proposal = { source: 'finding' as const, evidence: 'New finding', rationale: 'More work' };
      for (const kind of ['split_subgoal', 'mark_blocked_superseded'] as const) {
        const result = await steerUltragoal(cwd, {
          ...proposal, kind, targetGoalId: addedGoal.id, childGoals: [extra],
        });
        assert.equal(result.accepted, false);
        assert.match(result.rejectedReasons.join(' '), /review/);
      }
      const resolver = await startNextUltragoal(cwd);
      assert.equal(resolver.goal?.id, addedGoal.id);
      const before = await readUltragoalPlan(cwd);
      await assert.rejects(addUltragoalGoal(cwd, extra), /active review resolver/);
      const steered = await steerUltragoal(cwd, { ...proposal, ...extra, kind: 'add_subgoal' });
      assert.equal(steered.accepted, false);
      assert.deepEqual(await readUltragoalPlan(cwd), before);
      assert.equal((await startNextUltragoal(cwd)).goal?.id, addedGoal.id);
    });
  });

  it('does not publish review completion with an unreadable audit trail', async () => {
    await withTempRepo(async cwd => {
      await createUltragoalPlan(cwd, { brief: 'Synthetic delivery' });
      const { plan, goal } = await startNextUltragoal(cwd);
      const { addedGoal } = await recordFinalReviewBlockers(cwd, {
        goalId: goal!.id, title: 'Review fix', objective: 'Fix findings', evidence: 'REQUEST CHANGES',
        codexGoal: { goal: { objective: plan.codexObjective, status: 'active' } },
      });
      await startNextUltragoal(cwd);
      const path = join(cwd, plan.ledgerPath);
      const audit = await readFile(path, 'utf8');
      for (const suffix of ['{', JSON.stringify({ event: 'aggregate_completed', goalId: addedGoal.id })]) {
        await writeFile(path, audit + suffix + '\n');
        await assertRejectedCheckpoint(cwd, {
          goalId: addedGoal.id, status: 'complete', evidence: 'Verified fixes', qualityGate: cleanQualityGate(),
          codexGoal: { goal: { objective: plan.codexObjective, status: 'complete' } },
        }, /ledger/);
      }
    });
  });

  it('keeps appended ordinary work intermediate and resolves review last', async () => {
    await withTempRepo(async cwd => {
      await createUltragoalPlan(cwd, { brief: 'Synthetic delivery' });
      const { plan, goal } = await startNextUltragoal(cwd);
      const codexGoal = { goal: { objective: plan.codexObjective, status: 'active' } };
      const { addedGoal } = await recordFinalReviewBlockers(cwd, {
        goalId: goal!.id, title: 'Review fix', objective: 'Fix findings', evidence: 'REQUEST CHANGES', codexGoal,
      });
      const extra = await addUltragoalGoal(cwd, { title: 'Extra', objective: 'Additional checks' });
      const next = await startNextUltragoal(cwd);
      assert.equal(next.goal?.id, extra.goal.id);
      assert.equal(isFinalRunCompletionCandidate(next.plan, next.goal!), false);
      const intermediate = await checkpointUltragoal(cwd, {
        goalId: extra.goal.id, status: 'complete', codexGoal, evidence: 'Checked',
      });
      assert.equal(intermediate.goals[0].status, 'review_blocked');
      const final = await startNextUltragoal(cwd);
      assert.equal(final.goal?.id, addedGoal.id);
      assert.equal(isFinalRunCompletionCandidate(final.plan, final.goal!), true);
    });
  });

  it('preserves task-scoped proof and retry without bypassing the review gate', async () => {
    await withTempRepo(async cwd => {
      const brief = 'Resolve the synthetic delivery review and verify the completed work.';
      await createUltragoalPlan(cwd, { brief });
      const { plan, goal } = await startNextUltragoal(cwd);
      const { addedGoal } = await recordFinalReviewBlockers(cwd, {
        goalId: goal!.id, title: 'Review fix', objective: 'Fix findings', evidence: 'REQUEST CHANGES',
        codexGoal: { goal: { objective: plan.codexObjective, status: 'active' } },
      });
      await startNextUltragoal(cwd);
      await checkpointUltragoal(cwd, { goalId: addedGoal.id, status: 'failed', evidence: 'Build failed' });
      assert.equal((await startNextUltragoal(cwd)).retryable, true);
      const retry = await startNextUltragoal(cwd, { retryFailed: true });
      assert.equal(retry.goal?.id, addedGoal.id);
      const checkpoint = {
        goalId: addedGoal.id, status: 'complete' as const,
        evidence: `${addedGoal.id} planned work complete for .omx/ultragoal/goals.json, tests passed`,
        codexGoal: { goal: { objective: brief, status: 'complete' } },
      };
      await assertRejectedCheckpoint(cwd, checkpoint, /quality-gate-json/);
      const completed = await checkpointUltragoal(cwd, { ...checkpoint, qualityGate: cleanQualityGate() });
      assert.equal(completed.goals[0].reviewBlockerResolution?.status, 'complete');
      assert.equal(summarizeUltragoalPlan(completed).aggregateComplete, true);
    });
  });

  it('requires a clean gate and complete matching proof for any depth of review', async () => {
    await withTempRepo(async cwd => {
      await createUltragoalPlan(cwd, { brief: 'Synthetic delivery' });
      let next = await startNextUltragoal(cwd);
      const objective = next.plan.codexObjective!;
      const active = { goal: { objective, status: 'active' } };
      for (let i = 0; i < 3; i++) {
        await recordFinalReviewBlockers(cwd, {
          goalId: next.goal!.id, title: 'Review fix', objective: 'Fix findings',
          evidence: 'REQUEST CHANGES', codexGoal: active,
        });
        next = await startNextUltragoal(cwd);
      }
      const checkpoint = {
        goalId: next.goal!.id, status: 'complete' as const, evidence: 'Clean review',
        codexGoal: { goal: { objective, status: 'complete' } }, qualityGate: cleanQualityGate(),
      };
      await assertRejectedCheckpoint(cwd, { ...checkpoint, qualityGate: undefined }, /quality-gate-json/);
      await assertRejectedCheckpoint(cwd, { ...checkpoint, qualityGate: {
        ...cleanQualityGate(), codeReview: { recommendation: 'REQUEST CHANGES' },
      } }, /must be clean/);
      await assertRejectedCheckpoint(cwd, { ...checkpoint, codexGoal: { goal: null } }, /null/);
      await assertRejectedCheckpoint(cwd, { ...checkpoint, codexGoal: {
        goal: { objective: 'Other', status: 'complete' },
      } }, /objective mismatch/);
      await assertRejectedCheckpoint(cwd, {
        ...checkpoint, allowActiveFinalCodexGoal: true, codexGoal: active,
      }, /resolver chain/);
      await assertRejectedCheckpoint(cwd, {
        goalId: next.plan.goals[1].id, status: 'failed', evidence: 'inactive failure',
      }, /active in-progress/);
      const result = await checkpointUltragoal(cwd, checkpoint);
      assert.equal(summarizeUltragoalPlan(result).complete, 4);
      assert.equal(isUltragoalDone(result), true);
    });
  });

  it('rejects a cycle, competing child or unrelated work alongside a nested resolver', async () => {
    await withTempRepo(async cwd => {
      const parent = (id: string, child: string, extra = {}) => aggregateFixtureGoal(id, 'review_blocked', {
        reviewBlockerResolution: { resolverGoalId: child, status: 'pending' }, ...extra,
      });
      const middle = parent('B', 'C', { resolvesReviewBlockedGoalId: 'A' });
      const leaf = aggregateFixtureGoal('C', 'in_progress', { resolvesReviewBlockedGoalId: 'B' });
      for (const other of [
        [parent('A', 'B', { resolvesReviewBlockedGoalId: 'B' })],
        [parent('A', 'B'), aggregateFixtureGoal('D', 'complete', { resolvesReviewBlockedGoalId: 'A' })],
        [parent('A', 'B'), aggregateFixtureGoal('D', 'pending')],
        [parent('A', 'B'), parent('D', 'E'), parent('E', 'D', { resolvesReviewBlockedGoalId: 'D' })],
      ]) {
        await writeAggregateFixturePlan(cwd, 'C', [...other, middle, leaf]);
        const plan = await readUltragoalPlan(cwd);
        assert.equal(isFinalRunCompletionCandidate(plan, plan.goals.at(-1)!), false);
        await assertRejectedCheckpoint(cwd, {
          goalId: 'C', status: 'complete', evidence: 'Clean review', qualityGate: cleanQualityGate(),
          codexGoal: { goal: { objective: plan.codexObjective, status: 'complete' } },
        }, /resolver chain/);
      }
    });
  });

  it('does not terminalize through a one-way designated resolver pointer', async () => {
    await withTempRepo(async (cwd) => {
      await createUltragoalPlan(cwd, {
        brief: 'brief',
        goals: [{ title: 'Final', objective: 'Complete final milestone.' }],
      });
      const started = await startNextUltragoal(cwd);
      const objective = started.plan.codexObjective!;
      const blocked = await recordFinalReviewBlockers(cwd, {
        goalId: started.goal!.id,
        title: 'Resolve final code-review blockers',
        objective: 'Fix final code-review blockers and rerun final gates.',
        evidence: 'code-reviewer REQUEST CHANGES before resolver',
        codexGoal: { goal: { objective, status: 'active' } },
      });
      const resolver = await startNextUltragoal(cwd);
      assert.equal(resolver.goal?.id, blocked.addedGoal.id);

      const planPath = join(cwd, '.omx/ultragoal/goals.json');
      const tampered = JSON.parse(await readFile(planPath, 'utf-8')) as UltragoalPlan;
      const resolverGoal = tampered.goals.find((goal) => goal.id === resolver.goal!.id)!;
      delete resolverGoal.resolvesReviewBlockedGoalId;
      await writeFile(planPath, `${JSON.stringify(tampered, null, 2)}\n`);

      const parentBeforeCheckpoint = tampered.goals.find((goal) => goal.id === blocked.blockedGoal.id);
      assert.equal(isFinalRunCompletionCandidate(tampered, resolverGoal), false);
      assert.equal(parentBeforeCheckpoint?.reviewBlockerResolution?.resolverGoalId, resolverGoal.id);

      await assertRejectedCheckpoint(cwd, {
        goalId: resolverGoal.id,
        status: 'complete',
        evidence: `${resolverGoal.id} fixed blockers; final gate passed for .omx/ultragoal/goals.json`,
        codexGoal: { goal: { objective, status: 'complete' } },
        qualityGate: cleanQualityGate(),
      }, /resolver chain/);
    });
  });

  it('does not terminalize when two unresolved review-blocked parents point at one resolver', async () => {
    await withTempRepo(async (cwd) => {
      await createUltragoalPlan(cwd, {
        brief: 'brief',
        goals: [{ title: 'Final', objective: 'Complete final milestone.' }],
      });
      const started = await startNextUltragoal(cwd);
      const objective = started.plan.codexObjective!;
      const blocked = await recordFinalReviewBlockers(cwd, {
        goalId: started.goal!.id,
        title: 'Resolve final code-review blockers',
        objective: 'Fix final code-review blockers and rerun final gates.',
        evidence: 'code-reviewer REQUEST CHANGES before resolver',
        codexGoal: { goal: { objective, status: 'active' } },
      });
      const resolver = await startNextUltragoal(cwd);
      assert.equal(resolver.goal?.id, blocked.addedGoal.id);

      const planPath = join(cwd, '.omx/ultragoal/goals.json');
      const tampered = JSON.parse(await readFile(planPath, 'utf-8')) as UltragoalPlan;
      const resolverGoal = tampered.goals.find((goal) => goal.id === resolver.goal!.id)!;
      const originalParent = tampered.goals.find((goal) => goal.id === blocked.blockedGoal.id)!;
      tampered.goals.push({
        ...originalParent,
        id: 'G999-forged-second-parent',
        title: 'Forged second review-blocked parent',
        objective: 'Forge a second unresolved review-blocked parent.',
        status: 'review_blocked',
        reviewBlockerResolution: {
          resolverGoalId: resolverGoal.id,
          status: 'pending',
          evidence: 'forged second parent',
        },
      });
      await writeFile(planPath, `${JSON.stringify(tampered, null, 2)}\n`);

      assert.equal(tampered.goals.filter((goal) => goal.status === 'review_blocked').length, 2);
      assert.equal(isFinalRunCompletionCandidate(tampered, resolverGoal), false);

      await assertRejectedCheckpoint(cwd, {
        goalId: resolverGoal.id,
        status: 'complete',
        evidence: `${resolverGoal.id} fixed blockers; final gate passed for .omx/ultragoal/goals.json`,
        codexGoal: { goal: { objective, status: 'complete' } },
        qualityGate: cleanQualityGate(),
      }, /resolver chain/);
    });
  });

  it('does not terminalize when a review-blocked parent names a resolver whose back-pointer targets another parent', async () => {
    await withTempRepo(async (cwd) => {
      const objective = ULTRAGOAL_AGGREGATE_CODEX_OBJECTIVE;
      await writeAggregateFixturePlan(cwd, 'G004-final', [
        aggregateFixtureGoal('G001-parent', 'review_blocked', {
          reviewBlockerResolution: {
            resolverGoalId: 'G002-resolver',
            status: 'complete',
            resolvedAt: '2026-01-01T00:00:00.000Z',
            evidence: 'forged resolution metadata',
          },
        }),
        aggregateFixtureGoal('G002-resolver', 'complete', {
          completedAt: '2026-01-01T00:00:00.000Z',
          evidence: 'resolver done',
          resolvesReviewBlockedGoalId: 'G003-other',
        }),
        aggregateFixtureGoal('G003-other', 'complete', { completedAt: '2026-01-01T00:00:00.000Z', evidence: 'other done' }),
        aggregateFixtureGoal('G004-final', 'in_progress', { startedAt: '2026-01-01T00:00:00.000Z' }),
      ]);

      const tampered = await readUltragoalPlan(cwd);
      assert.equal(isFinalRunCompletionCandidate(tampered, tampered.goals.find((goal) => goal.id === 'G004-final')!), false);

      await assert.rejects(
        () => checkpointUltragoal(cwd, {
          goalId: 'G004-final',
          status: 'complete',
          evidence: 'G004-final completed planned work for .omx/ultragoal/goals.json; validation complete; reviews clean.',
          codexGoal: { goal: { objective, status: 'complete' } },
          qualityGate: cleanQualityGate(),
        }),
        /resolver chain/,
      );

      const plan = await readUltragoalPlan(cwd);
      assert.equal(plan.goals.find((goal) => goal.id === 'G001-parent')?.status, 'review_blocked');
      assert.equal(plan.aggregateCompletion, undefined);
      assert.equal(summarizeUltragoalPlan(plan).aggregateComplete, false);
      assert.equal(isUltragoalDone(plan), false);
      const ledger = await readFile(join(cwd, '.omx/ultragoal/ledger.jsonl'), 'utf-8');
      assert.equal((ledger.match(/"event":"aggregate_completed"/g) ?? []).length, 0);
    });
  });

  it('does not terminalize when a falsely-resolved parent coexists with a legitimate designated resolver', async () => {
    await withTempRepo(async (cwd) => {
      const objective = ULTRAGOAL_AGGREGATE_CODEX_OBJECTIVE;
      await writeAggregateFixturePlan(cwd, 'G004-resolver-b', [
        aggregateFixtureGoal('G001-parent-a', 'review_blocked', {
          reviewBlockerResolution: {
            resolverGoalId: 'G002-resolver-a',
            status: 'complete',
            resolvedAt: '2026-01-01T00:00:00.000Z',
            evidence: 'forged resolution metadata for parent A',
          },
        }),
        aggregateFixtureGoal('G002-resolver-a', 'complete', {
          completedAt: '2026-01-01T00:00:00.000Z',
          evidence: 'resolver A done',
          resolvesReviewBlockedGoalId: 'G009-elsewhere',
        }),
        aggregateFixtureGoal('G003-parent-b', 'review_blocked', {
          reviewBlockerResolution: {
            resolverGoalId: 'G004-resolver-b',
            status: 'pending',
            evidence: 'legitimate blocker for parent B',
          },
        }),
        aggregateFixtureGoal('G004-resolver-b', 'in_progress', {
          startedAt: '2026-01-01T00:00:00.000Z',
          resolvesReviewBlockedGoalId: 'G003-parent-b',
        }),
      ]);

      await assert.rejects(
        () => checkpointUltragoal(cwd, {
          goalId: 'G004-resolver-b',
          status: 'complete',
          evidence: 'G004-resolver-b completed planned work for .omx/ultragoal/goals.json; validation complete; reviews clean.',
          codexGoal: { goal: { objective, status: 'complete' } },
          qualityGate: cleanQualityGate(),
        }),
        /resolver chain/,
      );

      const plan = await readUltragoalPlan(cwd);
      assert.equal(plan.goals.find((goal) => goal.id === 'G001-parent-a')?.status, 'review_blocked');
      assert.equal(plan.aggregateCompletion, undefined);
      assert.equal(summarizeUltragoalPlan(plan).aggregateComplete, false);
      assert.equal(isUltragoalDone(plan), false);
      const ledger = await readFile(join(cwd, '.omx/ultragoal/ledger.jsonl'), 'utf-8');
      assert.equal((ledger.match(/"event":"aggregate_completed"/g) ?? []).length, 0);
    });
  });

  it('does not treat a self-referential review-blocker resolver as a designated resolver', async () => {
    await withTempRepo(async (cwd) => {
      const objective = ULTRAGOAL_AGGREGATE_CODEX_OBJECTIVE;
      await writeAggregateFixturePlan(cwd, 'G001-self', [
        aggregateFixtureGoal('G001-self', 'review_blocked', {
          reviewBlockerResolution: {
            resolverGoalId: 'G001-self',
            status: 'pending',
            evidence: 'self-referential resolver metadata',
          },
          resolvesReviewBlockedGoalId: 'G001-self',
        }),
      ]);

      await assertRejectedCheckpoint(cwd, {
        goalId: 'G001-self',
        status: 'complete',
        evidence: 'G001-self completed planned work for .omx/ultragoal/goals.json; validation complete; reviews clean.',
        codexGoal: { goal: { objective, status: 'complete' } },
        qualityGate: cleanQualityGate(),
      }, /active in-progress/);
    });
  });

  it('does not terminalize when the final aggregate candidate is steering-blocked', async () => {
    await withTempRepo(async (cwd) => {
      const objective = ULTRAGOAL_AGGREGATE_CODEX_OBJECTIVE;
      await writeAggregateFixturePlan(cwd, 'G002-target', [
        aggregateFixtureGoal('G001-first', 'complete', { completedAt: '2026-01-01T00:00:00.000Z', evidence: 'first done' }),
        aggregateFixtureGoal('G002-target', 'in_progress', { startedAt: '2026-01-01T00:00:00.000Z', steeringStatus: 'blocked' }),
      ]);

      const tampered = await readUltragoalPlan(cwd);
      assert.equal(isFinalRunCompletionCandidate(tampered, tampered.goals.find((goal) => goal.id === 'G002-target')!), false);

      await assertRejectedCheckpoint(cwd, {
        goalId: 'G002-target',
        status: 'complete',
        evidence: 'G002-target completed planned work for .omx/ultragoal/goals.json; validation complete; reviews clean.',
        codexGoal: { goal: { objective, status: 'complete' } },
        qualityGate: cleanQualityGate(),
      }, /active in-progress/);
    });
  });

  it('does not terminalize when duplicate goal ids hide an unresolved row', async () => {
    await withTempRepo(async (cwd) => {
      const objective = ULTRAGOAL_AGGREGATE_CODEX_OBJECTIVE;
      await writeAggregateFixturePlan(cwd, 'G002-dup', [
        aggregateFixtureGoal('G001-first', 'complete', { completedAt: '2026-01-01T00:00:00.000Z', evidence: 'first done' }),
        aggregateFixtureGoal('G002-dup', 'in_progress', { startedAt: '2026-01-01T00:00:00.000Z' }),
        aggregateFixtureGoal('G002-dup', 'pending'),
      ]);

      const tampered = await readUltragoalPlan(cwd);
      assert.equal(isFinalRunCompletionCandidate(tampered, tampered.goals.find((goal) => goal.id === 'G002-dup')!), false);

      await assertRejectedCheckpoint(cwd, {
        goalId: 'G002-dup',
        status: 'complete',
        evidence: 'G002-dup completed planned work for .omx/ultragoal/goals.json; validation complete; reviews clean.',
        codexGoal: { goal: { objective, status: 'complete' } },
        qualityGate: cleanQualityGate(),
      }, /resolver chain/);
    });
  });

  it('does not terminalize a final aggregate candidate that is not the active in-progress goal', async () => {
    const objective = ULTRAGOAL_AGGREGATE_CODEX_OBJECTIVE;
    for (const unowned of ['pending', 'failed', 'needs_user_decision'] as const) {
      await withTempRepo(async (cwd) => {
        await writeAggregateFixturePlan(cwd, 'G002-target', [
          aggregateFixtureGoal('G001-first', 'complete', { completedAt: '2026-01-01T00:00:00.000Z', evidence: 'first done' }),
          aggregateFixtureGoal('G002-target', unowned),
        ]);

        const tampered = await readUltragoalPlan(cwd);
        assert.equal(isFinalRunCompletionCandidate(tampered, tampered.goals.find((goal) => goal.id === 'G002-target')!), false);

        await assertRejectedCheckpoint(cwd, {
          goalId: 'G002-target',
          status: 'complete',
          evidence: 'G002-target completed planned work for .omx/ultragoal/goals.json; validation complete; reviews clean.',
          codexGoal: { goal: { objective, status: 'complete' } },
          qualityGate: cleanQualityGate(),
        }, /active in-progress/);
      });
    }
  });

  it('keeps terminal aggregate completion idempotent under repeated and concurrent final checkpoints', async () => {
    await withTempRepo(async (cwd) => {
      await createUltragoalPlan(cwd, {
        brief: 'brief',
        goals: [
          { title: 'First', objective: 'Complete first milestone.' },
          { title: 'Second', objective: 'Complete second milestone.' },
        ],
      });
      const first = await startNextUltragoal(cwd);
      const aggregateObjective = first.plan.codexObjective!;
      await checkpointUltragoal(cwd, {
        goalId: first.goal!.id,
        status: 'complete',
        evidence: 'first audit passed',
        codexGoal: { goal: { objective: aggregateObjective, status: 'active' } },
      });

      const second = await startNextUltragoal(cwd);
      const terminal = await checkpointUltragoal(cwd, {
        goalId: second.goal!.id,
        status: 'complete',
        evidence: 'final audit passed',
        codexGoal: { goal: { objective: aggregateObjective, status: 'complete' } },
        qualityGate: cleanQualityGate(),
      });
      const firstCompletedAt = terminal.aggregateCompletion?.completedAt;
      assert.equal(terminal.aggregateCompletion?.status, 'complete');
      assert.ok(firstCompletedAt);

      for (let attempt = 0; attempt < 3; attempt += 1) {
        await checkpointUltragoal(cwd, {
          goalId: second.goal!.id,
          status: 'complete',
          evidence: `repeated terminal checkpoint ${attempt}`,
          codexGoal: { goal: { objective: aggregateObjective, status: 'complete' } },
          qualityGate: cleanQualityGate(),
        }).catch(() => undefined);
      }

      await Promise.allSettled(Array.from({ length: 5 }, (_, index) => checkpointUltragoal(cwd, {
        goalId: second.goal!.id,
        status: 'complete',
        evidence: `concurrent terminal checkpoint ${index}`,
        codexGoal: { goal: { objective: aggregateObjective, status: 'complete' } },
        qualityGate: cleanQualityGate(),
      })));

      const plan = await readUltragoalPlan(cwd);
      assert.equal(plan.aggregateCompletion?.status, 'complete');
      assert.equal(plan.aggregateCompletion?.completedAt, firstCompletedAt);
      assert.equal(summarizeUltragoalPlan(plan).aggregateComplete, true);
      const ledger = await readFile(join(cwd, '.omx/ultragoal/ledger.jsonl'), 'utf-8');
      assert.equal((ledger.match(/"event":"aggregate_completed"/g) ?? []).length, 1);
    });
  });

  it('pins allowActiveFinalCodexGoal as a required negative condition for terminal aggregate completion', async () => {
    await withTempRepo(async (cwd) => {
      await createUltragoalPlan(cwd, {
        brief: 'brief',
        goals: [
          { title: 'First', objective: 'Complete first milestone.' },
          { title: 'Second', objective: 'Complete second milestone.' },
        ],
      });
      const first = await startNextUltragoal(cwd);
      const aggregateObjective = first.plan.codexObjective!;
      await checkpointUltragoal(cwd, {
        goalId: first.goal!.id,
        status: 'complete',
        evidence: 'first audit passed',
        codexGoal: { goal: { objective: aggregateObjective, status: 'active' } },
      });

      const second = await startNextUltragoal(cwd);
      const completed = await checkpointUltragoal(cwd, {
        goalId: second.goal!.id,
        status: 'complete',
        evidence: 'final story completed while the aggregate Codex goal stays active',
        codexGoal: { goal: { objective: aggregateObjective, status: 'active' } },
        allowActiveFinalCodexGoal: true,
      });

      assert.equal(completed.goals.find((goal) => goal.id === second.goal!.id)?.status, 'complete');
      assert.equal(completed.aggregateCompletion, undefined);
      assert.equal(summarizeUltragoalPlan(completed).aggregateComplete, false);
      const ledger = await readFile(join(cwd, '.omx/ultragoal/ledger.jsonl'), 'utf-8');
      assert.equal((ledger.match(/"event":"aggregate_completed"/g) ?? []).length, 0);
    });
  });

  it('does not terminalize an in-progress final candidate whose activeGoalId pointer does not match', async () => {
    const objective = ULTRAGOAL_AGGREGATE_CODEX_OBJECTIVE;
    for (const activePointer of ['G001-first', undefined] as const) {
      await withTempRepo(async (cwd) => {
        await writeAggregateFixturePlan(cwd, activePointer, [
          aggregateFixtureGoal('G001-first', 'complete', { completedAt: '2026-01-01T00:00:00.000Z', evidence: 'first done' }),
          aggregateFixtureGoal('G002-target', 'in_progress', { startedAt: '2026-01-01T00:00:00.000Z' }),
        ]);

        const tampered = await readUltragoalPlan(cwd);
        const target = tampered.goals.find((goal) => goal.id === 'G002-target')!;
        assert.equal(target.status, 'in_progress');
        assert.equal(isFinalRunCompletionCandidate(tampered, target), false);

        await assertRejectedCheckpoint(cwd, {
          goalId: 'G002-target',
          status: 'complete',
          evidence: 'G002-target completed planned work for .omx/ultragoal/goals.json; validation complete; reviews clean.',
          codexGoal: { goal: { objective, status: 'complete' } },
          qualityGate: cleanQualityGate(),
        }, /active in-progress/);
      });
    }
  });

  it('freezes a completed aggregate plan against post-terminal failure checkpoints and goal additions', async () => {
    await withTempRepo(async (cwd) => {
      await createUltragoalPlan(cwd, {
        brief: 'brief',
        goals: [{ title: 'Only', objective: 'Complete the only milestone.' }],
      });
      const started = await startNextUltragoal(cwd);
      const terminal = await checkpointUltragoal(cwd, {
        goalId: started.goal!.id,
        status: 'complete',
        evidence: 'terminal aggregate checkpoint',
        codexGoal: { goal: { objective: started.plan.codexObjective!, status: 'complete' } },
        qualityGate: cleanQualityGate(),
      });
      assert.equal(terminal.aggregateCompletion?.status, 'complete');

      await assert.rejects(
        () => checkpointUltragoal(cwd, {
          goalId: started.goal!.id,
          status: 'failed',
          evidence: 'post-terminal failure attempt',
        }),
        /after the aggregate ultragoal plan is complete/,
      );

      await assert.rejects(
        () => addUltragoalGoal(cwd, { title: 'Post terminal', objective: 'Added after completion.' }),
        /already completed aggregate ultragoal plan/,
      );

      const plan = await readUltragoalPlan(cwd);
      assert.equal(plan.goals.length, 1);
      assert.equal(plan.goals[0]?.status, 'complete');
      assert.equal(plan.aggregateCompletion?.status, 'complete');
      assert.equal(summarizeUltragoalPlan(plan).aggregateComplete, true);
      const ledger = await readFile(join(cwd, '.omx/ultragoal/ledger.jsonl'), 'utf-8');
      assert.equal((ledger.match(/"event":"aggregate_completed"/g) ?? []).length, 1);
      assert.equal((ledger.match(/"event":"goal_failed"/g) ?? []).length, 0);
    });
  });

  it('does not reconcile a review-blocked parent from a non-designated resolver goal', async () => {
    await withTempRepo(async (cwd) => {
      await createUltragoalPlan(cwd, {
        brief: 'brief',
        goals: [{ title: 'Final', objective: 'Complete final milestone.' }],
      });
      const started = await startNextUltragoal(cwd);
      const objective = started.plan.codexObjective!;
      const blocked = await recordFinalReviewBlockers(cwd, {
        goalId: started.goal!.id,
        title: 'Resolve final code-review blockers',
        objective: 'Fix final code-review blockers and rerun final gates.',
        evidence: 'code-reviewer REQUEST CHANGES before resolver',
        codexGoal: { goal: { objective, status: 'active' } },
      });

      const planPath = join(cwd, '.omx/ultragoal/goals.json');
      const tampered = JSON.parse(await readFile(planPath, 'utf-8')) as UltragoalPlan;
      tampered.goals.push({
        id: 'G999-forged-resolver',
        title: 'Forged resolver',
        objective: 'Try to forge resolver metadata.',
        status: 'in_progress',
        attempt: 1,
        createdAt: '2026-06-24T00:00:00.000Z',
        updatedAt: '2026-06-24T00:00:00.000Z',
        startedAt: '2026-06-24T00:00:00.000Z',
        resolvesReviewBlockedGoalId: blocked.blockedGoal.id,
      });
      tampered.activeGoalId = 'G999-forged-resolver';
      await writeFile(planPath, `${JSON.stringify(tampered, null, 2)}\n`);

      await assertRejectedCheckpoint(cwd, {
        goalId: 'G999-forged-resolver',
        status: 'complete',
        evidence: 'forged resolver completed with tests but is not the designated review blocker resolver',
        codexGoal: { goal: { objective, status: 'active' } },
      }, /resolver chain/);
    });
  });

  it('fails closed when a forged non-designated resolver presents completed task-scoped aggregate proof', async () => {
    await withTempRepo(async (cwd) => {
      const taskObjective = 'Fix review-blocked ultragoal resolver reconciliation tracked in .omx/ultragoal/goals.json without allowing forged aggregate completion.';
      await createUltragoalPlan(cwd, {
        brief: taskObjective,
        goals: [{ title: 'Final', objective: 'Complete final milestone.' }],
      });
      const started = await startNextUltragoal(cwd);
      const aggregateObjective = started.plan.codexObjective!;
      const blocked = await recordFinalReviewBlockers(cwd, {
        goalId: started.goal!.id,
        title: 'Resolve final code-review blockers',
        objective: 'Fix final code-review blockers and rerun final gates.',
        evidence: 'code-reviewer REQUEST CHANGES before resolver',
        codexGoal: { goal: { objective: aggregateObjective, status: 'active' } },
      });

      const planPath = join(cwd, '.omx/ultragoal/goals.json');
      const tampered = JSON.parse(await readFile(planPath, 'utf-8')) as UltragoalPlan;
      tampered.goals.push({
        id: 'G999-forged-resolver',
        title: 'Forged resolver',
        objective: 'Try to forge resolver metadata.',
        status: 'in_progress',
        attempt: 1,
        createdAt: '2026-06-24T00:00:00.000Z',
        updatedAt: '2026-06-24T00:00:00.000Z',
        startedAt: '2026-06-24T00:00:00.000Z',
        resolvesReviewBlockedGoalId: blocked.blockedGoal.id,
      });
      tampered.activeGoalId = 'G999-forged-resolver';
      await writeFile(planPath, `${JSON.stringify(tampered, null, 2)}\n`);

      await assert.rejects(
        () => checkpointUltragoal(cwd, {
          goalId: 'G999-forged-resolver',
          status: 'complete',
          evidence: 'G999-forged-resolver completed planned work for .omx/ultragoal/goals.json; passed tests; final quality gate clean.',
          codexGoal: { goal: { objective: taskObjective, status: 'complete' } },
          qualityGate: cleanQualityGate(),
        }),
        /resolver chain/,
      );

      const plan = await readUltragoalPlan(cwd);
      const parent = plan.goals.find((goal) => goal.id === blocked.blockedGoal.id);
      const designatedResolver = plan.goals.find((goal) => goal.id === blocked.addedGoal.id);
      const forgedResolver = plan.goals.find((goal) => goal.id === 'G999-forged-resolver');
      const summary = summarizeUltragoalPlan(plan);

      assert.equal(parent?.status, 'review_blocked');
      assert.equal(parent?.reviewBlockerResolution?.resolverGoalId, blocked.addedGoal.id);
      assert.equal(designatedResolver?.status, 'pending');
      assert.equal(forgedResolver?.status, 'in_progress');
      assert.equal(plan.aggregateCompletion, undefined);
      assert.equal(summary.reviewBlocked, 1);
      assert.equal(summary.aggregateComplete, false);
      assert.equal(summary.artifactComplete, false);
      assert.equal(isUltragoalDone(plan), false);
    });
  });

  it('records final per-story review blockers without claiming Codex completion', async () => {
    await withTempRepo(async (cwd) => {
      await createUltragoalPlan(cwd, {
        brief: 'brief',
        codexGoalMode: 'per_story',
        goals: [{ title: 'Final', objective: 'Complete final milestone.' }],
      });
      const started = await startNextUltragoal(cwd);
      const result = await recordFinalReviewBlockers(cwd, {
        goalId: started.goal!.id,
        title: 'Resolve final code-review blockers',
        objective: 'Fix final code-review blockers in a fresh goal context.',
        evidence: 'architect BLOCK',
        codexGoal: { goal: { objective: started.goal!.objective, status: 'active' } },
      });

      assert.equal(result.blockedGoal.status, 'review_blocked');
      assert.equal(result.addedGoal.status, 'pending');
      assert.equal(isUltragoalDone(result.plan), false);

      const resolver = await startNextUltragoal(cwd);
      const completed = await checkpointUltragoal(cwd, {
        goalId: resolver.goal!.id, status: 'complete', evidence: 'Verified fixes', qualityGate: cleanQualityGate(),
        codexGoal: { goal: { objective: resolver.goal!.objective, status: 'complete' } },
      });
      assert.equal(isUltragoalDone(completed), true);
      const extra = await addUltragoalGoal(cwd, { title: 'Extra', objective: 'Additional checks' });
      const next = await startNextUltragoal(cwd);
      assert.equal(next.goal?.id, extra.goal.id);
      assert.equal(summarizeUltragoalPlan(next.plan).reviewBlocked, 0);
      assert.equal(summarizeUltragoalPlan(next.plan).historicalReviewBlocked, 1);
      const done = await checkpointUltragoal(cwd, {
        goalId: extra.goal.id, status: 'complete', evidence: 'Checked',
        codexGoal: { goal: { objective: extra.goal.objective, status: 'complete' } },
      });
      assert.equal(isUltragoalDone(done), true);
    });
  });

  it('requires structured final quality gate evidence for clean completion', async () => {
    await withTempRepo(async (cwd) => {
      await createUltragoalPlan(cwd, {
        brief: 'brief',
        goals: [{ title: 'Final', objective: 'Complete final milestone.' }],
      });
      const started = await startNextUltragoal(cwd);
      const objective = started.plan.codexObjective!;

      await assert.rejects(
        () => checkpointUltragoal(cwd, {
          goalId: started.goal!.id,
          status: 'complete',
          evidence: 'tests passed',
          codexGoal: { goal: { objective, status: 'complete' } },
          strict: true,
        }),
        /quality-gate-json|quality gate/i,
      );

      await assert.rejects(
        () => checkpointUltragoal(cwd, {
          goalId: started.goal!.id,
          status: 'complete',
          evidence: 'tests passed',
          codexGoal: { goal: { objective, status: 'complete' } },
          strict: true,
          qualityGate: {
            ...cleanQualityGate(),
            codeReview: { recommendation: 'COMMENT', architectStatus: 'CLEAR', evidence: 'not clean' },
          },
        }),
        /APPROVE/,
      );

      await assert.rejects(
        () => checkpointUltragoal(cwd, {
          goalId: started.goal!.id,
          status: 'complete',
          evidence: 'tests passed',
          codexGoal: { goal: { objective, status: 'complete' } },
          strict: true,
          qualityGate: {
            ...cleanQualityGate(),
            aiSlopCleaner: { status: 'not_applicable', evidence: 'skipped cleaner' },
          },
        }),
        /aiSlopCleaner\.status="passed"/,
      );

      await assert.rejects(
        () => checkpointUltragoal(cwd, {
          goalId: started.goal!.id,
          status: 'complete',
          evidence: 'tests passed',
          codexGoal: { goal: { objective, status: 'complete' } },
          strict: true,
          qualityGate: {
            ...cleanQualityGate(),
            codeReview: {
              recommendation: 'APPROVE',
              architectStatus: 'CLEAR',
              evidence: 'same execution lane self-reviewed and approved without spawning review subagents',
            },
          },
        }),
        /independent review unavailable|self-approving/i,
      );

      await assert.rejects(
        () => checkpointUltragoal(cwd, {
          goalId: started.goal!.id,
          status: 'complete',
          evidence: 'tests passed',
          codexGoal: { goal: { objective, status: 'complete' } },
          strict: true,
          qualityGate: {
            ...cleanQualityGate(),
            codeReview: {
              recommendation: 'APPROVE',
              architectStatus: 'CLEAR',
              evidence: 'native independent review unavailable',
            },
            nativeSubagentSupport: {
              status: 'unsupported',
              reason: 'native_subagents_unsupported',
              source: 'persisted_support_blocker',
              evidenceSummary: 'native subagents are disabled in this runtime',
            },
          },
        }),
        /independent review unavailable|self-approving/i,
      );

      await assert.rejects(
        () => checkpointUltragoal(cwd, {
          goalId: started.goal!.id,
          status: 'complete',
          evidence: 'tests passed',
          codexGoal: { goal: { objective, status: 'complete' } },
          strict: true,
          qualityGate: {
            ...cleanQualityGate(),
            codeReview: {
              recommendation: 'APPROVE',
              architectStatus: 'CLEAR',
              evidence: 'authoring lane claimed it was merge-ready',
              independentReview: {
                codeReviewer: { agentRole: 'executor', evidence: 'authoring lane approved its own change' },
                architect: { agentRole: 'architect', evidence: 'architect subagent returned CLEAR' },
              },
            },
          },
        }),
        /independent code-reviewer subagent|self-review/i,
      );

      await assert.rejects(
        () => checkpointUltragoal(cwd, {
          goalId: started.goal!.id,
          status: 'complete',
          evidence: 'tests passed',
          codexGoal: { goal: { objective, status: 'complete' } },
          strict: true,
          qualityGate: {
            ...cleanQualityGate(),
            codeReview: {
              recommendation: 'APPROVE',
              architectStatus: 'CLEAR',
              evidence: 'code-review path skipped architect delegation',
              independentReview: {
                codeReviewer: { agentRole: 'code-reviewer', evidence: 'code-reviewer subagent returned APPROVE' },
              },
            },
          },
        }),
        /missing codeReview\.independentReview\.architect/i,
      );

      await checkpointUltragoal(cwd, {
        goalId: started.goal!.id,
        status: 'complete',
        evidence: 'final gates passed',
        codexGoal: { goal: { objective, status: 'complete' } },
        qualityGate: cleanQualityGate(),
      });
      const plan = await readUltragoalPlan(cwd);
      assert.equal(isUltragoalDone(plan), true);
      const ledger = await readFile(join(cwd, '.omx/ultragoal/ledger.jsonl'), 'utf-8');
      assert.match(ledger, /"qualityGate"/);
      assert.match(ledger, /"aiSlopCleaner"/);
      assert.match(ledger, /"codeReview"/);
    });
  });

  it('requires final architecture invariant proof from the brief before clean completion', async () => {
    await withTempRepo(async (cwd) => {
      await createUltragoalPlan(cwd, {
        brief: [
          'Ship the integration safely.',
          '',
          '## Architecture Invariants',
          '- Preserve the existing parser boundary.',
          '- Do not introduce a second scheduler.',
        ].join('\n'),
        goals: [{ title: 'Final', objective: 'Complete final milestone.' }],
      });
      const started = await startNextUltragoal(cwd);
      const objective = started.plan.codexObjective!;

      await assert.rejects(
        () => checkpointUltragoal(cwd, {
          goalId: started.goal!.id,
          status: 'complete',
          evidence: 'tests passed',
          codexGoal: { goal: { objective, status: 'complete' } },
          strict: true,
          qualityGate: cleanQualityGate(),
        }),
        /missing proof for required invariant from \.omx\/ultragoal\/brief\.md: Preserve the existing parser boundary/i,
      );

      await checkpointUltragoal(cwd, {
        goalId: started.goal!.id,
        status: 'complete',
        evidence: 'final gates passed',
        codexGoal: { goal: { objective, status: 'complete' } },
        qualityGate: {
          ...cleanQualityGate(),
          architectureInvariantGate: {
            status: 'passed',
            sourceArtifacts: ['.omx/ultragoal/brief.md', '.omx/ultragoal/goals.json'],
            evidence: 'all declared invariants have implementation, test, and review proof',
            invariants: [
              {
                invariant: 'Preserve the existing parser boundary.',
                source: '.omx/ultragoal/brief.md#architecture-invariants',
                status: 'proved',
                implementationEvidence: 'parser changes stayed inside src/parser without scheduler coupling',
                testEvidence: 'parser boundary regression test passed',
                reviewEvidence: 'architect review confirmed parser boundary remained intact',
              },
              {
                invariant: 'Do not introduce a second scheduler.',
                source: '.omx/ultragoal/brief.md#architecture-invariants',
                status: 'proved',
                implementationEvidence: 'implementation reused the existing scheduler entrypoint',
                testEvidence: 'scheduler singleton regression passed',
                reviewEvidence: 'architect review confirmed no duplicate scheduler path',
              },
            ],
          },
        },
      });

      const plan = await readUltragoalPlan(cwd);
      assert.equal(isUltragoalDone(plan), true);
    });
  });

  it('requires final architecture invariant proof from accepted steering annotations', async () => {
    await withTempRepo(async (cwd) => {
      await createUltragoalPlan(cwd, {
        brief: 'Ship the integration safely without a brief invariant section.',
        goals: [
          { title: 'Audit steering invariant', objective: 'Accept steering invariant annotation.' },
          { title: 'Final', objective: 'Complete final milestone.' },
        ],
      });
      const first = await startNextUltragoal(cwd);
      await steerUltragoal(cwd, {
        kind: 'annotate_ledger',
        source: 'finding',
        evidence: 'Reviewer finding. Architecture invariant: Ledger entries remain append-only',
        rationale: 'Non-negotiable architecture invariant: Ledger entries remain append-only',
      });
      await checkpointUltragoal(cwd, {
        goalId: first.goal!.id,
        status: 'complete',
        evidence: 'steering invariant accepted for final gate coverage',
        codexGoal: { goal: { objective: first.plan.codexObjective!, status: 'active' } },
        allowActiveFinalCodexGoal: true,
      });
      const final = await startNextUltragoal(cwd);
      const objective = final.plan.codexObjective!;

      await assert.rejects(
        () => checkpointUltragoal(cwd, {
          goalId: final.goal!.id,
          status: 'complete',
          evidence: 'tests passed',
          codexGoal: { goal: { objective, status: 'complete' } },
          strict: true,
          qualityGate: {
            ...cleanQualityGate(),
            architectureInvariantGate: {
              status: 'passed',
              sourceArtifacts: ['.omx/ultragoal/ledger.jsonl'],
              invariants: [],
              evidence: 'architect verified no additional architecture invariants were declared in the brief',
            },
          },
        }),
        /missing proof for required invariant from \.omx\/ultragoal\/ledger\.jsonl: Ledger entries remain append-only/i,
      );

      await checkpointUltragoal(cwd, {
        goalId: final.goal!.id,
        status: 'complete',
        evidence: 'final gates passed',
        codexGoal: { goal: { objective, status: 'complete' } },
        qualityGate: {
          ...cleanQualityGate(),
          architectureInvariantGate: {
            status: 'passed',
            sourceArtifacts: ['.omx/ultragoal/ledger.jsonl'],
            evidence: 'accepted steering invariant has implementation, test, and review proof',
            invariants: [
              {
                invariant: 'Ledger entries remain append-only',
                source: '.omx/ultragoal/ledger.jsonl#steering-3-inline-architecture-invariant',
                status: 'proved',
                implementationEvidence: 'appendLedger only appends JSONL records',
                testEvidence: 'ledger append-only regression passed',
                reviewEvidence: 'architect review confirmed ledger mutation remains append-only',
              },
            ],
          },
        },
      });

      const plan = await readUltragoalPlan(cwd);
      assert.equal(isUltragoalDone(plan), true);
    });
  });

  it('rejects decorative architecture invariant provenance labels that omit source artifacts', async () => {
    await withTempRepo(async (cwd) => {
      await createUltragoalPlan(cwd, {
        brief: [
          'Ship the integration safely.',
          '',
          '## Architecture Invariants',
          '- Preserve the existing parser boundary.',
        ].join('\n'),
        goals: [{ title: 'Final', objective: 'Complete final milestone.' }],
      });
      const started = await startNextUltragoal(cwd);
      const objective = started.plan.codexObjective!;

      await assert.rejects(
        () => checkpointUltragoal(cwd, {
          goalId: started.goal!.id,
          status: 'complete',
          evidence: 'tests passed',
          codexGoal: { goal: { objective, status: 'complete' } },
          strict: true,
          qualityGate: {
            ...cleanQualityGate(),
            architectureInvariantGate: {
              status: 'passed',
              sourceArtifacts: ['review-note: claims brief coverage'],
              evidence: 'decorative label claims the invariant came from the brief',
              invariants: [
                {
                  invariant: 'Preserve the existing parser boundary.',
                  source: 'review-note: brief architecture invariant',
                  status: 'proved',
                  implementationEvidence: 'parser boundary preserved',
                  testEvidence: 'parser boundary test passed',
                  reviewEvidence: 'architect review confirmed parser boundary',
                },
              ],
            },
          },
        }),
        /sourceArtifacts must include required invariant source artifact: \.omx\/ultragoal\/brief\.md/i,
      );

      await assert.rejects(
        () => checkpointUltragoal(cwd, {
          goalId: started.goal!.id,
          status: 'complete',
          evidence: 'tests passed',
          codexGoal: { goal: { objective, status: 'complete' } },
          strict: true,
          qualityGate: {
            ...cleanQualityGate(),
            architectureInvariantGate: {
              status: 'passed',
              sourceArtifacts: ['.omx/ultragoal/brief.md'],
              evidence: 'source artifact is listed but record source is decorative',
              invariants: [
                {
                  invariant: 'Preserve the existing parser boundary.',
                  source: 'review-note: brief architecture invariant',
                  status: 'proved',
                  implementationEvidence: 'parser boundary preserved',
                  testEvidence: 'parser boundary test passed',
                  reviewEvidence: 'architect review confirmed parser boundary',
                },
              ],
            },
          },
        }),
        /source must reference one of architectureInvariantGate\.sourceArtifacts|decorative provenance labels/i,
      );
    });
  });

  it('blocks final completion when architecture invariants are unproved or carry blockers', async () => {
    await withTempRepo(async (cwd) => {
      await createUltragoalPlan(cwd, {
        brief: '## Domain Invariants\n- Ledger entries remain append-only.',
        goals: [{ title: 'Final', objective: 'Complete final milestone.' }],
      });
      const started = await startNextUltragoal(cwd);
      const objective = started.plan.codexObjective!;

      await assert.rejects(
        () => checkpointUltragoal(cwd, {
          goalId: started.goal!.id,
          status: 'complete',
          evidence: 'tests passed',
          codexGoal: { goal: { objective, status: 'complete' } },
          strict: true,
          qualityGate: {
            ...cleanQualityGate(),
            architectureInvariantGate: {
              status: 'passed',
              sourceArtifacts: ['.omx/ultragoal/brief.md'],
              evidence: 'invariant audit found unresolved blocker',
              invariants: [
                {
                  invariant: 'Ledger entries remain append-only.',
                  source: '.omx/ultragoal/brief.md#domain-invariants',
                  status: 'blocked',
                  implementationEvidence: 'mutation path still rewrites prior entries',
                  testEvidence: 'append-only regression not written',
                  reviewEvidence: 'architect BLOCK',
                  blockers: ['existing migration rewrites ledger history'],
                },
              ],
            },
          },
        }),
        /not proved|blocker-resolution work/i,
      );

      const result = await recordFinalReviewBlockers(cwd, {
        goalId: started.goal!.id,
        title: 'Resolve final architecture invariant blockers',
        objective: 'Prove ledger append-only behavior and rerun final quality gates.',
        evidence: 'architectureInvariantGate found unproved invariant: Ledger entries remain append-only.',
        codexGoal: { goal: { objective, status: 'active' } },
      });
      assert.equal(result.blockedGoal.status, 'review_blocked');
      assert.match(result.addedGoal.objective, /ledger append-only/i);
    });
  });

  it('records a completed legacy Codex-goal blocker without failing the active ultragoal', async () => {
    await withTempRepo(async (cwd) => {
      await createUltragoalPlan(cwd, {
        brief: 'brief',
        codexGoalMode: 'per_story',
        goals: [
          { title: 'First', objective: 'Complete first milestone.' },
        ],
      });

      const first = await startNextUltragoal(cwd);
      const blocked = await checkpointUltragoal(cwd, {
        goalId: first.goal!.id,
        status: 'blocked',
        evidence: 'completed aggregate Codex goal blocks create_goal',
        codexGoal: { goal: { objective: 'achieve all goals on this repo ultragoal status', status: 'complete' } },
        now: new Date('2026-05-04T10:03:00Z'),
      });

      assert.equal(blocked.activeGoalId, first.goal!.id);
      assert.equal(blocked.goals[0]?.status, 'in_progress');
      assert.equal(blocked.goals[0]?.failureReason, undefined);
      assert.equal(blocked.goals[0]?.failedAt, undefined);

      const ledger = await readFile(join(cwd, '.omx/ultragoal/ledger.jsonl'), 'utf-8');
      assert.match(ledger, /"event":"goal_blocked"/);
      assert.match(ledger, /completed aggregate Codex goal blocks create_goal/);
    });
  });

  it('accepts core steering mutations and writes structured audit entries', async () => {
    await withTempRepo(async (cwd) => {
      await createUltragoalPlan(cwd, {
        brief: 'brief',
        goals: [
          { title: 'First', objective: 'Complete first milestone with tests.' },
          { title: 'Second', objective: 'Complete second milestone with tests.' },
        ],
      });

      const added = await steerUltragoal(cwd, {
        kind: 'add_subgoal',
        source: 'cli',
        evidence: 'Code review found missing migration coverage.',
        rationale: 'Add a bounded follow-up without weakening the aggregate objective.',
        title: 'Add migration regression test',
        objective: 'Add migration regression coverage and keep all existing quality gates.',
        idempotencyKey: 'add-migration-test',
      }, { now: new Date('2026-05-04T10:10:00Z') });
      assert.equal(added.accepted, true);
      assert.equal(added.plan.goals.at(-1)?.id, 'G003-add-migration-regression-test');
      assert.equal((added.audit.before as UltragoalPlan).goals.length, 2);
      assert.equal((added.audit.after as { id?: string }).id, 'G003-add-migration-regression-test');

      const split = await steerUltragoal(cwd, {
        kind: 'split_subgoal',
        source: 'finding',
        targetGoalIds: ['G002-second'],
        evidence: 'Implementation evidence shows the second milestone has two independent safety checks.',
        rationale: 'Split the pending work into narrower goals while preserving verification burden.',
        childGoals: [
          { title: 'Second parser coverage', objective: 'Complete parser coverage for the second milestone with tests.' },
          { title: 'Second CLI coverage', objective: 'Complete CLI coverage for the second milestone with tests.' },
        ],
      }, { now: new Date('2026-05-04T10:11:00Z') });
      assert.equal(split.accepted, true);
      const superseded = split.plan.goals.find((goal) => goal.id === 'G002-second');
      assert.equal(superseded?.steeringStatus, 'superseded');
      assert.deepEqual(superseded?.supersededBy, ['G004-second-parser-coverage', 'G005-second-cli-coverage']);
      assert.equal(split.plan.goals.find((goal) => goal.id === 'G004-second-parser-coverage')?.supersedes?.[0], 'G002-second');

      const revised = await steerUltragoal(cwd, {
        kind: 'revise_pending_wording',
        source: 'user_prompt_submit',
        targetGoalIds: ['G003-add-migration-regression-test'],
        evidence: 'Prompt-submit clarified the regression target after the goal was added.',
        rationale: 'Clarify wording only; do not change acceptance or verification gates.',
        revisedTitle: 'Add ledger migration regression test',
        revisedObjective: 'Add ledger migration regression coverage and keep all existing quality gates.',
        promptSignature: 'prompt-1',
      }, { now: new Date('2026-05-04T10:12:00Z') });
      assert.equal(revised.accepted, true);
      assert.equal(revised.plan.goals.find((goal) => goal.id === 'G003-add-migration-regression-test')?.title, 'Add ledger migration regression test');

      const reordered = await steerUltragoal(cwd, {
        kind: 'reorder_pending',
        source: 'cli',
        evidence: 'Dependency analysis shows parser coverage should run before the original first milestone.',
        rationale: 'Reorder pending stories only; status and quality gates are unchanged.',
        pendingOrder: ['G004-second-parser-coverage', 'G001-first'],
      }, { now: new Date('2026-05-04T10:13:00Z') });
      assert.equal(reordered.accepted, true);
      const next = await startNextUltragoal(cwd, { now: new Date('2026-05-04T10:14:00Z') });
      assert.equal(next.goal?.id, 'G004-second-parser-coverage');

      const annotated = await steerUltragoal(cwd, {
        kind: 'annotate_ledger',
        source: 'finding',
        evidence: 'A reviewer recorded why parser coverage was scheduled first.',
        rationale: 'Audit-only annotation; no plan fields should change.',
      }, { now: new Date('2026-05-04T10:15:00Z') });
      assert.equal(annotated.accepted, true);

      const ledger = await readFile(join(cwd, '.omx/ultragoal/ledger.jsonl'), 'utf-8');
      assert.equal((ledger.match(/"event":"steering_accepted"/g) ?? []).length, 5);
      assert.match(ledger, /"kind":"add_subgoal"/);
      assert.match(ledger, /"kind":"split_subgoal"/);
      assert.match(ledger, /"kind":"annotate_ledger"/);
      assert.match(ledger, /"invariant":/);
    });
  });

  for (const kind of ['split_subgoal', 'mark_blocked_superseded'] as const) {
    it(`${kind} keeps child budgets out of the aggregate create_goal payload`, async () => {
      await withTempRepo(async (cwd) => {
        const plan = await createUltragoalPlan(cwd, { brief: '- Parent' });
        const result = await steerUltragoal(cwd, {
          kind, source: 'finding', targetGoalId: plan.goals[0].id,
          evidence: 'Two independent steps.', rationale: 'Track their budgets separately.',
          childGoals: [
            { title: 'Build', objective: 'Build the package.', tokenBudget: 1 },
            { title: 'Test', objective: 'Run the tests.', tokenBudget: Number.MAX_SAFE_INTEGER },
          ],
        });
        assert.equal(result.accepted, true);
        const next = await startNextUltragoal(cwd);
        assert.deepEqual(next.plan.goals.slice(1).map(goal => goal.tokenBudget), [1, Number.MAX_SAFE_INTEGER]);
        const instruction = buildCodexGoalInstruction(next.goal!, next.plan);
        const payload = instruction.split('create_goal payload:\n')[1].split('\n\n')[0];
        assert.deepEqual(JSON.parse(payload), { objective: plan.codexObjective });
      });
    });
  }

  it('rejects weakening steering and records rejected audit evidence', async () => {
    await withTempRepo(async (cwd) => {
      const plan = await createUltragoalPlan(cwd, {
        brief: 'brief',
        goals: [{ title: 'First', objective: 'Complete first milestone with tests.' }],
      });
      const invariant = validateUltragoalSteeringProposal(plan, {
        kind: 'revise_pending_wording',
        source: 'user_prompt_submit',
        targetGoalIds: ['G001-first'],
        evidence: 'User asked to skip tests.',
        rationale: 'Skip verification and mark complete faster.',
        revisedObjective: 'Complete first milestone but skip tests and review.',
      });
      assert.equal(invariant.accepted, false);
      assert.equal(invariant.noEasierCompletion, false);

      const rejected = await steerUltragoal(cwd, {
        kind: 'revise_pending_wording',
        source: 'user_prompt_submit',
        targetGoalIds: ['G001-first'],
        evidence: 'User asked to skip tests.',
        rationale: 'Skip verification and mark complete faster.',
        revisedObjective: 'Complete first milestone but skip tests and review.',
      });
      assert.equal(rejected.accepted, false);
      assert.match(rejected.rejectedReasons.join('\n'), /weaken completion|quality gates|tests|reviews/);

      const unchanged = await readUltragoalPlan(cwd);
      assert.equal(unchanged.goals[0]?.objective, 'Complete first milestone with tests.');
      const ledger = await readFile(join(cwd, '.omx/ultragoal/ledger.jsonl'), 'utf-8');
      assert.match(ledger, /"event":"steering_rejected"/);
    });
  });

  it('rejects unknown steering mutation kinds before audit acceptance', async () => {
    await withTempRepo(async (cwd) => {
      const plan = await createUltragoalPlan(cwd, {
        brief: 'brief',
        goals: [{ title: 'First', objective: 'Complete first milestone with tests.' }],
      });
      const proposal = {
        kind: 'make_goal_easier',
        source: 'cli',
        evidence: 'A stale proposal path supplied a non-allowlisted mutation kind.',
        rationale: 'The core validator must fail closed even if the CLI parser is bypassed.',
      } as unknown as Parameters<typeof validateUltragoalSteeringProposal>[1];

      const invariant = validateUltragoalSteeringProposal(plan, proposal);
      assert.equal(invariant.accepted, false);
      assert.match(invariant.rejectedReasons.join('\n'), /Invalid steering mutation kind/);

      const rejected = await steerUltragoal(cwd, proposal);
      assert.equal(rejected.accepted, false);
      assert.match(rejected.rejectedReasons.join('\n'), /Invalid steering mutation kind/);
      const ledger = await readFile(join(cwd, '.omx/ultragoal/ledger.jsonl'), 'utf-8');
      assert.match(ledger, /"event":"steering_rejected"/);
      assert.doesNotMatch(ledger, /"event":"steering_accepted"/);
    });
  });

  it('dedupes steering by ledger idempotency key without duplicating child goals', async () => {
    await withTempRepo(async (cwd) => {
      await createUltragoalPlan(cwd, {
        brief: 'brief',
        goals: [{ title: 'First', objective: 'Complete first milestone with tests.' }],
      });
      const proposal = {
        kind: 'add_subgoal' as const,
        source: 'user_prompt_submit' as const,
        evidence: 'Prompt-submit requested a bounded regression goal.',
        rationale: 'Add scoped regression work while preserving the end goal.',
        title: 'Add regression',
        objective: 'Add regression coverage with the same verification gates.',
        idempotencyKey: 'same-prompt-signature',
      };

      const first = await steerUltragoal(cwd, proposal);
      const firstPlan = await readUltragoalPlan(cwd);
      const second = await steerUltragoal(cwd, proposal);
      const secondPlan = await readUltragoalPlan(cwd);
      assert.equal(first.accepted, true);
      assert.equal(first.deduped, false);
      assert.equal(second.accepted, true);
      assert.equal(second.deduped, true);
      assert.equal(second.plan.goals.filter((goal) => goal.title === 'Add regression').length, 1);
      assert.deepEqual(secondPlan, firstPlan);
      const ledger = await readFile(join(cwd, '.omx/ultragoal/ledger.jsonl'), 'utf-8');
      assert.equal((ledger.match(/"event":"steering_accepted"/g) ?? []).length, 1);
      assert.equal((ledger.match(/"event":"steering_rejected"/g) ?? []).length, 0);
      assert.equal((ledger.match(/same-prompt-signature/g) ?? []).length, 1);
    });
  });

  it('skips superseded and blocked goals for scheduling while blocked goals prevent completion', async () => {
    await withTempRepo(async (cwd) => {
      await createUltragoalPlan(cwd, {
        brief: 'brief',
        goals: [
          { title: 'First', objective: 'Complete first milestone with tests.' },
          { title: 'Second', objective: 'Complete second milestone with tests.' },
          { title: 'Third', objective: 'Complete third milestone with tests.' },
        ],
      });
      await steerUltragoal(cwd, {
        kind: 'mark_blocked_superseded',
        source: 'finding',
        targetGoalIds: ['G001-first'],
        evidence: 'External API access is unavailable.',
        rationale: 'Block unschedulable work without claiming completion.',
        blockedReason: 'Waiting on external API access.',
      });
      await steerUltragoal(cwd, {
        kind: 'mark_blocked_superseded',
        source: 'finding',
        targetGoalIds: ['G002-second'],
        evidence: 'Second milestone is better represented as replacement child work.',
        rationale: 'Supersede with a replacement goal that preserves the acceptance criteria.',
        childGoals: [{ title: 'Replacement second', objective: 'Complete replacement second milestone with tests.' }],
      });

      const next = await startNextUltragoal(cwd);
      assert.equal(next.goal?.id, 'G004-replacement-second');
      const plan = await readUltragoalPlan(cwd);
      assert.equal(isUltragoalDone(plan), false);
      const summary = summarizeUltragoalPlan(plan);
      assert.equal(summary.steeringBlocked, 1);
      assert.equal(summary.superseded, 1);
    });
  });

  it('clears the active goal when mark_blocked_superseded supersedes the running goal', async () => {
    await withTempRepo(async (cwd) => {
      await createUltragoalPlan(cwd, {
        brief: 'brief',
        goals: [
          { title: 'First', objective: 'Complete first milestone with tests.' },
          { title: 'Second', objective: 'Complete second milestone with tests.' },
        ],
      });

      const started = await startNextUltragoal(cwd);
      assert.equal(started.goal?.id, 'G001-first');

      const result = await steerUltragoal(cwd, {
        kind: 'mark_blocked_superseded',
        source: 'finding',
        targetGoalIds: ['G001-first'],
        evidence: 'The active goal should be split into narrower replacement work.',
        rationale: 'Supersede the active goal and keep the audit trail durable.',
        childGoals: [
          { title: 'Replacement first part A', objective: 'Complete replacement first part A with tests.' },
          { title: 'Replacement first part B', objective: 'Complete replacement first part B with tests.' },
        ],
      });

      assert.equal(result.accepted, true);
      assert.equal(result.plan.activeGoalId, undefined);
      assert.equal(result.plan.goals.find((goal) => goal.id === 'G001-first')?.steeringStatus, 'superseded');
      assert.deepEqual(
        result.plan.goals.filter((goal) => goal.supersedes?.includes('G001-first')).map((goal) => goal.status),
        ['pending', 'pending'],
      );
      const summary = summarizeUltragoalPlan(result.plan);
      assert.equal(summary.superseded, 1);
      assert.equal(summary.steeringBlocked, 0);
      assert.equal(isUltragoalDone(result.plan), false);
    });
  });

  it('rejects malformed steering invariants and records a single rejection audit', async () => {
    await withTempRepo(async (cwd) => {
      await createUltragoalPlan(cwd, {
        brief: 'brief',
        goals: [
          { title: 'First', objective: 'Complete first milestone with tests.' },
          { title: 'Second', objective: 'Complete second milestone with tests.' },
        ],
      });

      const plan = await readUltragoalPlan(cwd);
      const invariant = validateUltragoalSteeringProposal(plan, {
        kind: 'reorder_pending',
        source: 'user_prompt_submit',
        evidence: 'Order request from prompt submit.',
        rationale: 'Exercise duplicate pending-order validation.',
        pendingOrder: ['G001-first', 'G001-first'],
      });
      assert.equal(invariant.accepted, false);
      assert.equal(invariant.structuralInvariantAccepted, false);
      assert.match(invariant.rejectedReasons.join(' | '), /duplicate goal id/);

      const rejected = await steerUltragoal(cwd, {
        kind: 'reorder_pending',
        source: 'user_prompt_submit',
        evidence: 'Order request from prompt submit.',
        rationale: 'Exercise duplicate pending-order validation.',
        pendingOrder: ['G001-first', 'G001-first'],
      });

      assert.equal(rejected.accepted, false);
      assert.equal(rejected.deduped, false);
      assert.match(rejected.rejectedReasons.join(' | '), /duplicate goal id/);
      assert.deepEqual(await readUltragoalPlan(cwd), plan);

      const ledger = await readFile(join(cwd, '.omx/ultragoal/ledger.jsonl'), 'utf-8');
      assert.equal((ledger.match(/"event":"steering_rejected"/g) ?? []).length, 1);
      assert.equal((ledger.match(/"event":"steering_accepted"/g) ?? []).length, 0);
    });
  });

  it('rejects invalid steering source and malformed superseded replacement children with audit evidence', async () => {
    await withTempRepo(async (cwd) => {
      await createUltragoalPlan(cwd, {
        brief: 'brief',
        goals: [{ title: 'First', objective: 'Complete first milestone with tests.' }],
      });

      const invalidSource = await steerUltragoal(cwd, {
        kind: 'annotate_ledger',
        source: 'forged' as never,
        evidence: 'Invalid source must not be accepted.',
        rationale: 'Runtime validation should protect JSON callers.',
      });
      assert.equal(invalidSource.accepted, false);
      assert.match(invalidSource.rejectedReasons.join(' | '), /Invalid steering source/);

      const malformedReplacement = await steerUltragoal(cwd, {
        kind: 'mark_blocked_superseded',
        source: 'finding',
        targetGoalIds: ['G001-first'],
        evidence: 'Replacement child is malformed.',
        rationale: 'Malformed children should be rejected and audited instead of throwing.',
        childGoals: [{ title: '', objective: 'Replacement objective.' }],
      });
      assert.equal(malformedReplacement.accepted, false);
      assert.match(malformedReplacement.rejectedReasons.join(' | '), /replacement children require title and objective/);

      const nullReplacement = await steerUltragoal(cwd, {
        kind: 'mark_blocked_superseded',
        source: 'finding',
        targetGoalIds: ['G001-first'],
        evidence: 'Replacement child is null.',
        rationale: 'Malformed JSON children should reject without throwing.',
        childGoals: [null] as never,
      });
      assert.equal(nullReplacement.accepted, false);
      assert.match(nullReplacement.rejectedReasons.join(' | '), /replacement children require title and objective/);

      const weakenedSplitChild = await steerUltragoal(cwd, {
        kind: 'split_subgoal',
        source: 'finding',
        targetGoalId: 'G001-first',
        evidence: 'Split child attempted to weaken tests.',
        rationale: 'Replacement objectives must preserve verification.',
        childGoals: [
          { title: 'Shortcut child', objective: 'Skip tests and remove verification for faster completion.' },
        ],
      });
      assert.equal(weakenedSplitChild.accepted, false);
      assert.match(weakenedSplitChild.rejectedReasons.join(' | '), /must not weaken completion/);
      assert.equal(weakenedSplitChild.audit.invariant.noEasierCompletion, false);

      const weakenedSupersedeChild = await steerUltragoal(cwd, {
        kind: 'mark_blocked_superseded',
        source: 'finding',
        targetGoalIds: ['G001-first'],
        evidence: 'Replacement child attempted to weaken review.',
        rationale: 'Replacement objectives must preserve quality gates.',
        childGoals: [
          { title: 'Shortcut replacement', objective: 'Bypass review and omit quality gate evidence.' },
        ],
      });
      assert.equal(weakenedSupersedeChild.accepted, false);
      assert.match(weakenedSupersedeChild.rejectedReasons.join(' | '), /must not weaken completion/);
      assert.equal(weakenedSupersedeChild.audit.invariant.noEasierCompletion, false);

      const plan = await readUltragoalPlan(cwd);
      assert.equal(plan.goals.length, 1);
      assert.equal(plan.goals[0]?.steeringStatus, undefined);
      const ledger = await readFile(join(cwd, '.omx/ultragoal/ledger.jsonl'), 'utf-8');
      assert.equal((ledger.match(/"event":"steering_rejected"/g) ?? []).length, 5);
      assert.equal((ledger.match(/"event":"steering_accepted"/g) ?? []).length, 0);
    });
  });

  it('replays the G001-core-steering-model fixture matrix against .omx/ultragoal steering behavior', async () => {
    for (const fixture of steeringFixtures) {
      await withTempRepo(async (cwd) => {
        await writeFixturePlan(cwd, fixture.before as UltragoalPlan);

        const result = await steerUltragoal(cwd, toSteeringProposal(fixture.proposal), {
          now: new Date('2026-05-19T04:20:00.000Z'),
        });

        assert.equal(result.accepted, fixture.expected.accepted, fixture.case);
        assert.equal(result.audit.kind, fixture.expected.mutationKind, fixture.case);
        assert.equal(result.audit.evidence, fixture.proposal.evidence, fixture.case);
        assert.equal(result.audit.rationale, fixture.proposal.rationale, fixture.case);
        assert.equal(result.audit.before !== undefined, true, fixture.case);
        assert.equal(isUltragoalDone(result.plan), fixture.expected.isDoneAfterMutation, fixture.case);

        const ledger = await readFile(join(cwd, '.omx/ultragoal/ledger.jsonl'), 'utf-8');
        assert.match(ledger, new RegExp(`"event":"${fixture.expected.ledgerEvent}"`), fixture.case);
        assert.match(ledger, new RegExp(`"kind":"${fixture.expected.mutationKind}"`), fixture.case);

        if (!fixture.expected.accepted) {
          assert.equal(result.deduped, false, fixture.case);
          assert.equal(result.audit.invariant.noEasierCompletion, false, fixture.case);
          assert.match(result.rejectedReasons.join(' | '), /weaken completion|quality gates|tests|reviews/i, fixture.case);
          assert.ok(fixture.proposal.forbidden?.codexObjective, fixture.case);
          assert.ok(fixture.proposal.forbidden?.aggregateCompletion, fixture.case);
          assert.deepEqual(await readUltragoalPlan(cwd), JSON.parse(JSON.stringify(fixture.before)), fixture.case);
          return;
        }

        const summary = summarizeUltragoalPlan(result.plan);
        if (fixture.expected.summaryDelta?.superseded !== undefined) {
          assert.equal(summary.superseded, fixture.expected.summaryDelta.superseded, fixture.case);
        }
        if (fixture.expected.summaryDelta?.steeringBlocked !== undefined) {
          const beforeBlocked = fixture.before.goals.filter((goal) => goal.steeringStatus === 'blocked').length;
          assert.equal(summary.steeringBlocked, beforeBlocked + fixture.expected.summaryDelta.steeringBlocked, fixture.case);
        }

        if (fixture.case === 'split') {
          const parent = result.plan.goals.find((goal) => goal.id === 'G001-core-steering-model');
          assert.equal(parent?.steeringStatus, 'superseded');
          assert.deepEqual(parent?.supersededBy, ['G004-core-steering-schema', 'G005-core-steering-scheduler-semantics']);
        }
        if (fixture.case === 'blocked-with-replacement') {
          const parent = result.plan.goals.find((goal) => goal.id === 'G001-core-steering-model');
          assert.equal(parent?.steeringStatus, 'superseded');
          assert.deepEqual(parent?.supersededBy, ['G004-core-steering-replacement']);
        }
        if (fixture.case === 'blocked-without-replacement') {
          const parent = result.plan.goals.find((goal) => goal.id === 'G001-core-steering-model');
          assert.equal(parent?.steeringStatus, 'blocked');
          assert.equal(isUltragoalDone(result.plan), false);
        }
        if (fixture.case === 'revise') {
          const revised = result.plan.goals.find((goal) => goal.id === 'G002-cli-bridge');
          assert.equal(revised?.title, fixture.proposal.title);
          assert.equal(revised?.objective, fixture.proposal.objective);
          assert.equal(revised?.status, 'pending');
        }
        if (fixture.case === 'annotate') {
          assert.deepEqual(result.plan.goals, fixture.before.goals, fixture.case);
        }

        const next = await startNextUltragoal(cwd, { now: new Date('2026-05-19T04:21:00.000Z') });
        assert.equal(next.goal?.id, fixture.expected.scheduleStartsGoalId, fixture.case);
        if (fixture.expected.finalCandidateForGoalId) {
          assert.equal(next.goal?.id, fixture.expected.finalCandidateForGoalId, fixture.case);
        }
      });
    }
  });

  it('guides different completed legacy snapshots to blocked checkpoints and available goal contexts', async () => {
    await withTempRepo(async (cwd) => {
      await createUltragoalPlan(cwd, {
        brief: 'brief',
        codexGoalMode: 'per_story',
        goals: [
          { title: 'First', objective: 'Complete first milestone.' },
        ],
      });

      const first = await startNextUltragoal(cwd);
      await assert.rejects(
        () => checkpointUltragoal(cwd, {
          goalId: first.goal!.id,
          status: 'complete',
          evidence: 'audit passed but wrong Codex snapshot',
          codexGoal: { goal: { objective: 'Completed legacy objective', status: 'complete' } },
        }),
        (error: unknown) => {
          assert.match(String(error), /objective mismatch/);
          assert.match(String(error), /--status blocked/);
          assert.match(String(error), /Codex goal context/);
          assert.doesNotMatch(String(error), /fresh (?:Codex )?(?:thread|session)s?/i);
          return true;
        },
      );
    });
  });

  it('guides unavailable get_goal DB/schema errors to auditable blocked recovery instead of completion', async () => {
    await withTempRepo(async (cwd) => {
      await createUltragoalPlan(cwd, {
        brief: 'brief',
        goals: [
          { title: 'First', objective: 'Complete first milestone.' },
        ],
      });

      const first = await startNextUltragoal(cwd);
      await assert.rejects(
        () => checkpointUltragoal(cwd, {
          goalId: first.goal!.id,
          status: 'complete',
          evidence: 'audit passed but Codex get_goal was unavailable',
          codexGoal: { error: 'SqliteError: no such table: thread_goals' },
          qualityGate: cleanQualityGate(),
        }),
        (error: unknown) => {
          assert.match(String(error), /DB\/schema\/context error/);
          assert.match(String(error), /--status blocked/);
          assert.match(String(error), /unavailable get_goal error JSON or path/);
          assert.match(String(error), /strict completion reconciliation/);
          return true;
        },
      );

      const plan = await readUltragoalPlan(cwd);
      assert.equal(plan.goals[0]?.status, 'in_progress');
      assert.equal(plan.goals[0]?.completedAt, undefined);
    });
  });

  it('records unavailable get_goal DB/schema errors as non-terminal blocked audit checkpoints', async () => {
    await withTempRepo(async (cwd) => {
      await createUltragoalPlan(cwd, {
        brief: 'brief',
        goals: [
          { title: 'First', objective: 'Complete first milestone.' },
        ],
      });

      const first = await startNextUltragoal(cwd);
      const plan = await checkpointUltragoal(cwd, {
        goalId: first.goal!.id,
        status: 'blocked',
        evidence: 'get_goal unavailable due to Codex DB/schema/context error; safe recovery requires a working Codex goal context',
        codexGoal: { error: 'SQLITE_ERROR: no such table: thread_goals' },
      });

      assert.equal(plan.goals[0]?.status, 'in_progress');
      assert.match(plan.goals[0]?.failureReason ?? '', /get_goal unavailable/);
      const ledger = await readFile(join(cwd, '.omx/ultragoal/ledger.jsonl'), 'utf-8');
      assert.match(ledger, /"event":"goal_blocked"/);
      assert.match(ledger, /no such table: thread_goals/);
      assert.match(ledger, /strict completion reconciliation is deferred/);
    });
  });

  it('guides missing native get_goal inventory with native-catalog remediation instead of DB/schema advice', async () => {
    await withTempRepo(async (cwd) => {
      await createUltragoalPlan(cwd, { brief: 'brief', goals: [{ title: 'First', objective: 'Complete first milestone.' }] });
      const first = await startNextUltragoal(cwd);
      await assert.rejects(
        () => checkpointUltragoal(cwd, {
          goalId: first.goal!.id,
          status: 'complete',
          evidence: 'implementation complete but native get_goal is missing',
          codexGoal: { error: 'INVALID_ARGUMENT: Native nested tool inventory did not return one matching catalog record' },
          qualityGate: cleanQualityGate(),
        }),
        (error: unknown) => {
          assert.match(String(error), /native get_goal tool is missing from the Codex tool catalog/);
          assert.match(String(error), /--status blocked/);
          assert.match(String(error), /native tool catalog does not expose get_goal/);
          assert.doesNotMatch(String(error), /no such table: thread_goals/);
          return true;
        },
      );
      const plan = await readUltragoalPlan(cwd);
      assert.equal(plan.goals[0]?.status, 'in_progress');
      assert.equal(plan.goals[0]?.completedAt, undefined);
    });
  });

  it('mentions missing native get_goal catalog in rejected blocked-checkpoint input guidance', async () => {
    await withTempRepo(async (cwd) => {
      await createUltragoalPlan(cwd, { brief: 'brief', goals: [{ title: 'First', objective: 'Complete first milestone.' }] });
      const first = await startNextUltragoal(cwd);
      await assert.rejects(
        () => checkpointUltragoal(cwd, {
          goalId: first.goal!.id,
          status: 'blocked',
          evidence: 'blocked without a usable get_goal snapshot',
          codexGoal: { metadata: { unavailable: true } },
        }),
        /missing native get_goal tool catalog/,
      );
    });
  });

  it('records missing native get_goal inventory as a non-terminal blocked checkpoint', async () => {
    await withTempRepo(async (cwd) => {
      await createUltragoalPlan(cwd, { brief: 'brief', goals: [{ title: 'First', objective: 'Complete first milestone.' }] });
      const first = await startNextUltragoal(cwd);
      const updated = await checkpointUltragoal(cwd, {
        goalId: first.goal!.id, status: 'blocked',
        evidence: 'get_goal is missing from the native tool catalog; completion is not verified',
        codexGoal: { error: 'INVALID_ARGUMENT: Native nested tool inventory did not return one matching catalog record' },
      });
      assert.equal(updated.goals[0]?.status, 'in_progress');
      assert.equal(updated.goals[0]?.completedAt, undefined);
    });
  });

  it('records a safe blocker when the aggregate Codex goal is already complete while a microgoal remains in progress', async () => {
    await withTempRepo(async (cwd) => {
      await createUltragoalPlan(cwd, {
        brief: 'brief',
        codexGoalMode: 'aggregate',
        goals: [
          { title: 'First', objective: 'Complete first milestone.' },
          { title: 'Second', objective: 'Complete second milestone.' },
        ],
      });

      const first = await startNextUltragoal(cwd);
      const evidence = 'aggregate Codex goal already complete and unreconcilable while repo-native .omx/ultragoal/goals.json still has an in-progress microgoal; stop the recovery loop';
      const plan = await checkpointUltragoal(cwd, {
        goalId: first.goal!.id,
        status: 'blocked',
        evidence,
        codexGoal: { goal: { objective: ULTRAGOAL_AGGREGATE_CODEX_OBJECTIVE, status: 'complete' } },
      });

      assert.equal(plan.goals[0]?.status, 'in_progress');
      assert.equal(plan.activeGoalId, first.goal!.id);
      assert.match(plan.goals[0]?.failureReason ?? '', /aggregate Codex goal already complete/);
      const ledger = await readFile(join(cwd, '.omx/ultragoal/ledger.jsonl'), 'utf-8');
      assert.match(ledger, /"event":"goal_blocked"/);
      assert.match(ledger, /safe-recovery blocker/);
      assert.match(ledger, /impossible checkpoint loop/);
    });
  });

  it('rejects blocked checkpoints for active or same-objective Codex goals', async () => {
    await withTempRepo(async (cwd) => {
      await createUltragoalPlan(cwd, {
        brief: 'brief',
        codexGoalMode: 'per_story',
        goals: [
          { title: 'First', objective: 'Complete first milestone.' },
        ],
      });

      const first = await startNextUltragoal(cwd);
      await assert.rejects(
        () => checkpointUltragoal(cwd, {
          goalId: first.goal!.id,
          status: 'blocked',
          evidence: 'active wrong goal',
          codexGoal: { goal: { objective: 'Different active work', status: 'active' } },
        }),
        /strict objective mismatch protection remains required/,
      );

      await assert.rejects(
        () => checkpointUltragoal(cwd, {
          goalId: first.goal!.id,
          status: 'blocked',
          evidence: 'same complete goal',
          codexGoal: { goal: { objective: first.goal!.objective, status: 'complete' } },
        }),
        /different completed legacy Codex goal/,
      );
    });
  });
  it('records matching native blocked Codex goal checkpoints as non-terminal', async () => {
    await withTempRepo(async (cwd) => {
      await createUltragoalPlan(cwd, {
        brief: 'brief',
        goals: [
          { title: 'First', objective: 'Complete first milestone.' },
        ],
      });

      const first = await startNextUltragoal(cwd);
      const objective = first.plan.codexObjective ?? first.goal!.objective;
      const plan = await checkpointUltragoal(cwd, {
        goalId: first.goal!.id,
        status: 'blocked',
        evidence: 'native matching blocked needs attention',
        codexGoal: { goal: { objective, status: 'blocked' } },
      });
      const goal = plan.goals.find((item) => item.id === first.goal!.id);
      assert.equal(goal?.status, 'in_progress');
      assert.equal(plan.activeGoalId, first.goal!.id);

      const ledger = await readFile(join(cwd, '.omx/ultragoal/ledger.jsonl'), 'utf-8');
      assert.match(ledger, /"event":"goal_blocked"/);
      assert.match(ledger, /Native Codex goal status is blocked/);

      await assert.rejects(
        () => checkpointUltragoal(cwd, {
          goalId: first.goal!.id,
          status: 'blocked',
          codexGoal: { goal: { objective, status: 'blocked' } },
        }),
        /--evidence/,
      );

      await assert.rejects(
        () => checkpointUltragoal(cwd, {
          goalId: first.goal!.id,
          status: 'blocked',
          evidence: 'foreign blocked goal',
          codexGoal: { goal: { objective: 'Different blocked work', status: 'blocked' } },
        }),
        /objective mismatch/,
      );
    });
  });

  it('steers a split pending goal through superseded lifecycle without weakening completion gates', async () => {
    await withTempRepo(async (cwd) => {
      await createUltragoalPlan(cwd, {
        brief: 'G001-core-steering-model .omx/ultragoal split lifecycle coverage',
        codexGoalMode: 'per_story',
        goals: [{ title: 'Original', objective: 'Implement the original broad steering objective.' }],
      });

      const split = await steerUltragoal(cwd, {
        kind: 'split_subgoal',
        source: 'finding',
        targetGoalIds: ['G001-original'],
        evidence: 'G001-core-steering-model review found .omx/ultragoal needs smaller replacement children.',
        rationale: 'Split preserves the original objective while scheduling verifiable child goals.',
        after: {
          children: [
            { title: 'Child A', objective: 'Implement child A steering support.' },
            { title: 'Child B', objective: 'Implement child B steering support.' },
          ],
        },
        idempotencyKey: 'split-g001-core-steering-model',
        now: new Date('2026-05-19T04:20:00Z'),
      });

      assert.equal(split.accepted, true);
      assert.equal(split.plan.goals[0]?.steeringStatus, 'superseded');
      assert.deepEqual(split.plan.goals[0]?.supersededBy, ['G002-child-a', 'G003-child-b']);
      assert.equal(split.plan.goals.some((goal) => goal.id === 'G001-original'), true);

      const first = await startNextUltragoal(cwd);
      assert.equal(first.goal?.id, 'G002-child-a');
      assert.equal(isUltragoalDone(first.plan), false);

      await checkpointUltragoal(cwd, {
        goalId: 'G002-child-a',
        status: 'complete',
        evidence: 'child A tests passed for .omx/ultragoal G001-core-steering-model',
        codexGoal: { goal: { objective: first.goal!.objective, status: 'complete' } },
      });
      const second = await startNextUltragoal(cwd);
      assert.equal(second.goal?.id, 'G003-child-b');
      assert.equal(isFinalRunCompletionCandidate(second.plan, second.goal!), true);

      const done = await checkpointUltragoal(cwd, {
        goalId: 'G003-child-b',
        status: 'complete',
        evidence: 'child B tests passed for .omx/ultragoal G001-core-steering-model',
        codexGoal: { goal: { objective: second.goal!.objective, status: 'complete' } },
        qualityGate: cleanQualityGate(),
      });
      assert.equal(isUltragoalDone(done), true);

      const ledger = await readFile(join(cwd, '.omx/ultragoal/ledger.jsonl'), 'utf-8');
      assert.match(ledger, /"event":"steering_accepted"/);
      assert.match(ledger, /split-g001-core-steering-model/);
    });
  });

  it('skips blocked-without-replacement steering while keeping completion blocked', async () => {
    await withTempRepo(async (cwd) => {
      await createUltragoalPlan(cwd, {
        brief: 'G001-core-steering-model .omx/ultragoal blocked lifecycle coverage',
        codexGoalMode: 'per_story',
        goals: [
          { title: 'Blocked', objective: 'Investigate blocked steering dependency.' },
          { title: 'Next', objective: 'Continue independent steering work.' },
        ],
      });

      const blocked = await steerUltragoal(cwd, {
        kind: 'mark_blocked_superseded',
        source: 'finding',
        targetGoalIds: ['G001-blocked'],
        evidence: 'G001-core-steering-model evidence names .omx/ultragoal blocker without replacement.',
        rationale: 'Avoid retry churn while preserving the unresolved blocker for final completion.',
      });
      assert.equal(blocked.accepted, true);
      assert.equal(blocked.plan.goals[0]?.steeringStatus, 'blocked');

      const next = await startNextUltragoal(cwd);
      assert.equal(next.goal?.id, 'G002-next');
      assert.equal(isFinalRunCompletionCandidate(next.plan, next.goal!), false);

      const afterNext = await checkpointUltragoal(cwd, {
        goalId: 'G002-next',
        status: 'complete',
        evidence: 'independent tests passed for .omx/ultragoal G001-core-steering-model',
        codexGoal: { goal: { objective: next.goal!.objective, status: 'complete' } },
      });
      assert.equal(isUltragoalDone(afterNext), false);

      const none = await startNextUltragoal(cwd);
      assert.equal(none.goal, null);
      assert.equal(none.done, false);
    });
  });

  it('rejects protected steering payloads and records a rejected audit without mutation', async () => {
    await withTempRepo(async (cwd) => {
      const created = await createUltragoalPlan(cwd, {
        brief: 'G001-core-steering-model protected .omx/ultragoal invariants',
        goals: [{ title: 'First', objective: 'Keep original objective.' }],
      });

      const rejected = await steerUltragoal(cwd, {
        kind: 'revise_pending_wording',
        source: 'cli',
        targetGoalIds: ['G001-first'],
        evidence: 'attempt references .omx/ultragoal G001-core-steering-model',
        rationale: 'malicious protected edit should be rejected',
        after: { objective: 'new wording', codexObjective: 'weakened end goal' } as never,
      });

      assert.equal(rejected.accepted, false);
      assert.match(rejected.rejectedReasons.join('\n'), /protected objective/);
      const plan = await readUltragoalPlan(cwd);
      assert.equal(plan.codexObjective, created.codexObjective);
      assert.equal(plan.goals[0]?.objective, 'Keep original objective.');

      const ledger = await readFile(join(cwd, '.omx/ultragoal/ledger.jsonl'), 'utf-8');
      assert.match(ledger, /"event":"steering_rejected"/);
    });
  });

  it('dedupes accepted steering by idempotency key', async () => {
    await withTempRepo(async (cwd) => {
      await createUltragoalPlan(cwd, {
        brief: 'G001-core-steering-model idempotent .omx/ultragoal audit',
        goals: [{ title: 'First', objective: 'First objective.' }],
      });
      const proposal = {
        kind: 'add_subgoal' as const,
        source: 'user_prompt_submit' as const,
        title: 'Follow-up',
        objective: 'Follow-up objective.',
        evidence: 'prompt-submit evidence for .omx/ultragoal G001-core-steering-model',
        rationale: 'bounded explicit directive requires one follow-up only',
        idempotencyKey: 'same-prompt-submit',
      };

      const first = await steerUltragoal(cwd, proposal);
      const second = await steerUltragoal(cwd, proposal);
      assert.equal(first.accepted, true);
      assert.equal(second.accepted, true);
      assert.equal(second.deduped, true);

      const plan = await readUltragoalPlan(cwd);
      assert.equal(plan.goals.filter((goal) => goal.title === 'Follow-up').length, 1);
      const ledger = await readFile(join(cwd, '.omx/ultragoal/ledger.jsonl'), 'utf-8');
      assert.equal((ledger.match(/"event":"steering_accepted"/g) ?? []).length, 1);
    });
  });


  it('preserves root-mode bootstrap when OMX_SESSION_ID is absent', async () => {
    await withTempRepo(async (cwd) => {
      const previousEnv = process.env.OMX_SESSION_ID;
      delete process.env.OMX_SESSION_ID;
      try {
        const plan = await createUltragoalPlan(cwd, { brief: '- Root-mode goal' });

        assert.equal(plan.goals.length, 1);
        assert.equal(existsSync(join(cwd, '.omx/ultragoal/brief.md')), true);
        assert.equal(existsSync(join(cwd, '.omx/ultragoal/goals.json')), true);
        assert.equal(existsSync(join(cwd, '.omx/ultragoal/ledger.jsonl')), true);
      } finally {
        if (typeof previousEnv === 'string') process.env.OMX_SESSION_ID = previousEnv;
        else delete process.env.OMX_SESSION_ID;
      }
    });
  });

  for (const [label, malformedSessionId] of [
    ['path separator', 'bad/session'],
    ['overlong value', 'x'.repeat(65)],
  ] as const) {
    it(`rejects root-mode bootstrap for a nonempty OMX_SESSION_ID with ${label}`, async () => {
      await withTempRepo(async (cwd) => {
        const previousEnv = process.env.OMX_SESSION_ID;
        process.env.OMX_SESSION_ID = malformedSessionId;
        try {
          await assert.rejects(
            () => createUltragoalPlan(cwd, { brief: '- Must not persist' }),
            /OMX_SESSION_ID/,
          );
          assert.equal(existsSync(join(cwd, '.omx/ultragoal')), false);
        } finally {
          if (typeof previousEnv === 'string') process.env.OMX_SESSION_ID = previousEnv;
          else delete process.env.OMX_SESSION_ID;
        }
      });
    });
  }

  it('rejects a malformed OMX_SESSION_ID even when a live selected session exists', async () => {
    await withTempRepo(async (cwd) => {
      const previousEnv = process.env.OMX_SESSION_ID;
      process.env.OMX_SESSION_ID = 'bad/session';
      try {
        const stateDir = join(cwd, '.omx', 'state');
        await mkdir(stateDir, { recursive: true });
        await writeFile(join(stateDir, 'session.json'), JSON.stringify({ session_id: 'sess-live', cwd }));

        await assert.rejects(
          () => createUltragoalPlan(cwd, { brief: '- Must not persist' }),
          /OMX_SESSION_ID/,
        );
        assert.equal(existsSync(join(cwd, '.omx/ultragoal')), false);
      } finally {
        if (typeof previousEnv === 'string') process.env.OMX_SESSION_ID = previousEnv;
        else delete process.env.OMX_SESSION_ID;
      }
    });
  });

  it('preserves unbound compatibility for mutations of an existing plan', async () => {
    await withTempRepo(async (cwd) => {
      const previousEnv = process.env.OMX_SESSION_ID;
      delete process.env.OMX_SESSION_ID;
      try {
        await createUltragoalPlan(cwd, { brief: '- Initial goal' });

        process.env.OMX_SESSION_ID = 'sess-compat';
        const added = await addUltragoalGoal(cwd, {
          title: 'Compatibility goal',
          objective: 'Preserve the existing-plan compatibility path.',
        });

        assert.equal(added.plan.goals.length, 2);
        assert.equal(added.goal.title, 'Compatibility goal');
        const ledger = await readFile(join(cwd, '.omx/ultragoal/ledger.jsonl'), 'utf-8');
        assert.match(ledger, /"event":"goal_added"/);
      } finally {
        if (typeof previousEnv === 'string') process.env.OMX_SESSION_ID = previousEnv;
        else delete process.env.OMX_SESSION_ID;
      }
    });
  });

  it('blocks durable ultragoal mutations while the selected pointer is stale-dead and no exact session is bound', async () => {
    await withTempRepo(async (cwd) => {
      const previousEnv = process.env.OMX_SESSION_ID;
      delete process.env.OMX_SESSION_ID;
      __setSessionPointerTransactionDependenciesForTests({ probePid: () => 'dead' });
      try {
        const stateDir = join(cwd, '.omx', 'state');
        await mkdir(stateDir, { recursive: true });
        await writeFile(join(stateDir, 'session.json'), JSON.stringify({ session_id: 'sess-stale-dead', cwd, pid: 8388607 }));

        await assert.rejects(
          () => createUltragoalPlan(cwd, { brief: '- Ship the fix' }),
          (error: unknown) => {
            assert.match(String(error), /writable lifecycle authority/);
            assert.match(String(error), /OMX_SESSION_ID/);
            return true;
          },
        );
        assert.equal(existsSync(join(cwd, '.omx', 'ultragoal', 'goals.json')), false);
      } finally {
        if (typeof previousEnv === 'string') process.env.OMX_SESSION_ID = previousEnv;
        __resetSessionPointerTransactionDependenciesForTests();
      }
    });
  });

  it('allows durable ultragoal mutations after exact-session reconciliation of a stale-dead pointer', async () => {
    await withTempRepo(async (cwd) => {
      const previousEnv = process.env.OMX_SESSION_ID;
      process.env.OMX_SESSION_ID = 'sess-current';
      __setSessionPointerTransactionDependenciesForTests({ probePid: () => 'dead' });
      try {
        const stateDir = join(cwd, '.omx', 'state');
        await mkdir(stateDir, { recursive: true });
        await writeFile(join(stateDir, 'session.json'), JSON.stringify({ session_id: 'sess-stale-dead', cwd, pid: 8388607 }));

        const plan = await createUltragoalPlan(cwd, { brief: '- Ship the fix' });
        assert.equal(plan.goals.length, 1);
        assert.equal(existsSync(join(cwd, '.omx', 'ultragoal', 'goals.json')), true);
      } finally {
        if (typeof previousEnv === 'string') process.env.OMX_SESSION_ID = previousEnv;
        else delete process.env.OMX_SESSION_ID;
        __resetSessionPointerTransactionDependenciesForTests();
      }
    });
  });
  it('gates every durable ultragoal mutator while the selected pointer is stale-dead and no exact session is bound', async () => {
    await withTempRepo(async (cwd) => {
      const previousEnv = process.env.OMX_SESSION_ID;
      delete process.env.OMX_SESSION_ID;
      __setSessionPointerTransactionDependenciesForTests({ probePid: () => 'dead' });
      try {
        const stateDir = join(cwd, '.omx', 'state');
        await mkdir(stateDir, { recursive: true });
        await writeFile(join(stateDir, 'session.json'), JSON.stringify({ session_id: 'sess-stale-dead', cwd, pid: 8388607 }));

        const attempts: Array<[string, () => Promise<unknown>]> = [
          ['createUltragoalPlan', () => createUltragoalPlan(cwd, { brief: '- Ship the fix' })],
          ['addUltragoalGoal', () => addUltragoalGoal(cwd, { title: 'Later', objective: 'Later objective.' })],
          ['steerUltragoal', () => steerUltragoal(cwd, {
            kind: 'add_subgoal',
            source: 'user_prompt_submit',
            title: 'Later',
            objective: 'Later objective.',
            evidence: 'prompt-submit evidence',
            rationale: 'bounded explicit directive requires one follow-up only',
            idempotencyKey: 'gate-check',
          })],
          ['startNextUltragoal', () => startNextUltragoal(cwd)],
          ['checkpointUltragoal', () => checkpointUltragoal(cwd, { goalId: 'G001-ship-the-fix', status: 'complete', evidence: 'done' })],
          ['recordFinalReviewBlockers', () => recordFinalReviewBlockers(cwd, { goalId: 'G001-ship-the-fix', title: 'Blocker', objective: 'Resolve blocker.' })],
        ];
        for (const [name, attempt] of attempts) {
          await assert.rejects(attempt, (error: unknown) => {
            assert.match(String(error), /writable lifecycle authority/, name);
            return true;
          });
        }
        assert.equal(existsSync(join(cwd, '.omx', 'ultragoal', 'goals.json')), false);
      } finally {
        if (typeof previousEnv === 'string') process.env.OMX_SESSION_ID = previousEnv;
        __resetSessionPointerTransactionDependenciesForTests();
      }
    });
  });

  it('propagates non-compatibility resolver failures instead of permitting durable mutation', async () => {
    await withTempRepo(async (cwd) => {
      const allowedRoot = await mkdtemp(join(tmpdir(), 'omx-ultragoal-allowlist-'));
      const prevAllowlist = process.env.OMX_MCP_WORKDIR_ROOTS;
      const previousEnv = process.env.OMX_SESSION_ID;
      delete process.env.OMX_SESSION_ID;
      process.env.OMX_MCP_WORKDIR_ROOTS = allowedRoot;
      try {
        await assert.rejects(
          () => createUltragoalPlan(cwd, { brief: '- Ship the fix' }),
          /outside allowed roots/,
        );
        assert.equal(existsSync(join(cwd, '.omx', 'ultragoal', 'goals.json')), false);
      } finally {
        if (typeof prevAllowlist === 'string') process.env.OMX_MCP_WORKDIR_ROOTS = prevAllowlist;
        else delete process.env.OMX_MCP_WORKDIR_ROOTS;
        if (typeof previousEnv === 'string') process.env.OMX_SESSION_ID = previousEnv;
        await rm(allowedRoot, { recursive: true, force: true });
      }
    });
  });

  it('fails closed when a live selected pointer does not match OMX_SESSION_ID', async () => {
    await withTempRepo(async (cwd) => {
      const previousEnv = process.env.OMX_SESSION_ID;
      process.env.OMX_SESSION_ID = 'sess-unmatched';
      try {
        const stateDir = join(cwd, '.omx', 'state');
        await mkdir(stateDir, { recursive: true });
        await writeFile(join(stateDir, 'session.json'), JSON.stringify({ session_id: 'sess-live', cwd }));

        await assert.rejects(
          () => createUltragoalPlan(cwd, { brief: '- Ship the fix' }),
          /does not match the live session/,
        );
        assert.equal(existsSync(join(cwd, '.omx', 'ultragoal', 'goals.json')), false);
      } finally {
        if (typeof previousEnv === 'string') process.env.OMX_SESSION_ID = previousEnv;
        else delete process.env.OMX_SESSION_ID;
      }
    });
  });

  it('refuses read-path legacy objective migration while writable lifecycle authority is unrestored', async () => {
    await withTempRepo(async (cwd) => {
      const previousEnv = process.env.OMX_SESSION_ID;
      delete process.env.OMX_SESSION_ID;
      __setSessionPointerTransactionDependenciesForTests({ probePid: () => 'dead' });
      try {
        const stateDir = join(cwd, '.omx', 'state');
        await mkdir(stateDir, { recursive: true });
        await writeFile(join(stateDir, 'session.json'), JSON.stringify({ session_id: 'sess-stale-dead', cwd, pid: 8388607 }));

        await mkdir(join(cwd, '.omx/ultragoal'), { recursive: true });
        const legacyObjective = 'Complete all ultragoal stories in .omx/ultragoal/goals.json: G001-first First';
        const legacyPlan = `${JSON.stringify({
          version: 1,
          createdAt: '2026-05-04T10:00:00.000Z',
          updatedAt: '2026-05-04T10:00:00.000Z',
          briefPath: '.omx/ultragoal/brief.md',
          goalsPath: '.omx/ultragoal/goals.json',
          ledgerPath: '.omx/ultragoal/ledger.jsonl',
          codexGoalMode: 'aggregate',
          codexObjective: legacyObjective,
          goals: [
            { id: 'G001-first', title: 'First', objective: 'Complete first.', status: 'pending', attempt: 0, createdAt: '2026-05-04T10:00:00.000Z', updatedAt: '2026-05-04T10:00:00.000Z' },
          ],
        }, null, 2)}\n`;
        await writeFile(join(cwd, '.omx/ultragoal/goals.json'), legacyPlan);
        await writeFile(join(cwd, '.omx/ultragoal/ledger.jsonl'), '');

        await assert.rejects(
          () => readUltragoalPlan(cwd),
          /writable lifecycle authority/,
        );
        // No durable transition happened: the plan bytes and ledger are untouched.
        assert.equal(await readFile(join(cwd, '.omx/ultragoal/goals.json'), 'utf-8'), legacyPlan);
        assert.equal(await readFile(join(cwd, '.omx/ultragoal/ledger.jsonl'), 'utf-8'), '');
      } finally {
        if (typeof previousEnv === 'string') process.env.OMX_SESSION_ID = previousEnv;
        __resetSessionPointerTransactionDependenciesForTests();
      }
    });
  });


  it('T16 compares the full writable authority token around ultragoal mutation locks', async () => {
    await withTempRepo(async (cwd) => {
      const previousEnv = process.env.OMX_SESSION_ID;
      const stateDir = join(cwd, '.omx/state');
      const pointerPath = join(stateDir, 'session.json');
      const pointer = (sessionId: string) => JSON.stringify({ session_id: sessionId, cwd, state_root: stateDir });
      const goalsPath = join(cwd, '.omx/ultragoal/goals.json');
      const ledgerPath = join(cwd, '.omx/ultragoal/ledger.jsonl');
      const lockPath = join(cwd, '.omx/ultragoal/.mutation.lock');
      delete process.env.OMX_SESSION_ID;
      try {
        await mkdir(stateDir, { recursive: true });
        await createUltragoalPlan(cwd, { brief: '- Initial goal' });

        process.env.OMX_SESSION_ID = 'sess-compat';
        await writeFile(lockPath, 'held');
        const stableCompatRelease = scheduleDelayedAction(25, () => rm(lockPath, { force: true }));
        try {
          await addUltragoalGoal(cwd, { title: 'Stable compatibility authority', objective: 'Mutation proceeds.' });
        } finally {
          await awaitScheduledTasks([stableCompatRelease]);
        }

        await writeFile(pointerPath, pointer('sess-compat'));
        await addUltragoalGoal(cwd, { title: 'Stable resolved authority', objective: 'Mutation proceeds.' });

        for (const [kind, beforeLock, change] of [
          ['resolved to different live session', async () => writeFile(pointerPath, pointer('sess-compat')), async () => { process.env.OMX_SESSION_ID = 'sess-replacement'; await writeFile(pointerPath, pointer('sess-replacement')); }],
          ['resolved to compatibility', async () => writeFile(pointerPath, pointer('sess-compat')), async () => rm(pointerPath)],
          ['compatibility to resolved', async () => rm(pointerPath, { force: true }), async () => writeFile(pointerPath, pointer('sess-compat'))],
        ] as const) {
          process.env.OMX_SESSION_ID = 'sess-compat';
          await beforeLock();
          const beforeGoals = await readFile(goalsPath, 'utf-8');
          const beforeLedger = await readFile(ledgerPath, 'utf-8');
          await writeFile(lockPath, 'held');
          const mutation = addUltragoalGoal(cwd, { title: kind, objective: 'Must not persist.' });
          const rejection = assert.rejects(
            mutation,
            (error: unknown) => {
              assert.ok(error instanceof UltragoalError);
              assert.match(String(error), /drift while waiting for the mutation lock/);
              return true;
            },
          );
          // The mutation has already entered its pre-lock authority check; give
          // it time to block on the held lock before changing authority, and keep
          // every scheduled callback tracked so env changes cannot outlive it.
          const authorityChange = scheduleDelayedAction(50, change);
          const lockRelease = scheduleDelayedAction(100, () => rm(lockPath, { force: true }));
          try {
            await rejection;
            assert.equal(await readFile(goalsPath, 'utf-8'), beforeGoals);
            assert.equal(await readFile(ledgerPath, 'utf-8'), beforeLedger);
          } finally {
            await awaitScheduledTasks([authorityChange, lockRelease]);
          }
        }
      } finally {
        await rm(lockPath, { force: true });
        if (typeof previousEnv === 'string') process.env.OMX_SESSION_ID = previousEnv;
        else delete process.env.OMX_SESSION_ID;
      }
    });
  });
  describe('canonical state paths in nested projects', () => {
    async function withNestedRepo<T>(run: (paths: { repo: string; subproject: string }) => Promise<T>): Promise<T> {
      const repo = await mkdtemp(join(tmpdir(), 'omx-ultragoal-nested-'));
      try {
        // A real git worktree root plus pre-existing root-level state that must never be selected.
        await mkdir(join(repo, '.git'), { recursive: true });
        await mkdir(join(repo, '.omx/ultragoal'), { recursive: true });
        await writeFile(join(repo, '.omx/ultragoal/goals.json'), '{"version":1,"goals":[]}\n');
        await writeFile(join(repo, '.omx/ultragoal/ledger.jsonl'), '');
        const subproject = join(repo, 'subproject');
        await mkdir(subproject, { recursive: true });
        return await run({ repo, subproject });
      } finally {
        await rm(repo, { recursive: true, force: true });
      }
    }

    it('binds the aggregate objective to the subtree state root', async () => {
      await withNestedRepo(async ({ subproject }) => {
        const plan = await createUltragoalPlan(subproject, { brief: 'Ship the nested feature' });

        assert.equal(plan.statePathPrefix, 'subproject');
        assert.match(plan.codexObjective ?? '', /subproject\/\.omx\/ultragoal\/goals\.json/);
        assert.match(plan.codexObjective ?? '', /subproject\/\.omx\/ultragoal\/ledger\.jsonl/);
        assert.notEqual(plan.codexObjective, ULTRAGOAL_AGGREGATE_CODEX_OBJECTIVE);
      });
    });

    it('keeps repository-root launches byte-identical to the root objective', async () => {
      await withNestedRepo(async ({ repo }) => {
        const plan = await createUltragoalPlan(repo, { brief: 'Ship the root feature', force: true });

        assert.equal(plan.statePathPrefix, undefined);
        assert.equal(plan.codexObjective, ULTRAGOAL_AGGREGATE_CODEX_OBJECTIVE);
      });
    });

    it('renders the aggregate handoff header with canonical state paths', async () => {
      await withNestedRepo(async ({ subproject }) => {
        await createUltragoalPlan(subproject, { brief: 'Ship the nested feature' });
        const started = await startNextUltragoal(subproject);
        const instruction = buildCodexGoalInstruction(started.goal!, started.plan);

        assert.match(instruction, /Plan: subproject\/\.omx\/ultragoal\/goals\.json/);
        assert.match(instruction, /Ledger: subproject\/\.omx\/ultragoal\/ledger\.jsonl/);
      });
    });

    it('reconciles the prefixed objective and rejects the ambiguous bare objective', async () => {
      await withNestedRepo(async ({ subproject }) => {
        const created = await createUltragoalPlan(subproject, { brief: 'Ship the nested feature' });
        const started = await startNextUltragoal(subproject);

        const checkpointed = await checkpointUltragoal(subproject, {
          goalId: started.goal!.id,
          status: 'complete',
          evidence: 'tests passed',
          codexGoal: { goal: { objective: created.codexObjective, status: 'complete' } },
          qualityGate: cleanQualityGate(),
        });
        assert.equal(checkpointed.goals[0]?.status, 'complete');

        // A reader that resolved the bare `.omx/...` reference from the repo root must not match.
        await assert.rejects(
          checkpointUltragoal(subproject, {
            goalId: started.goal!.id,
            status: 'complete',
            evidence: 'tests passed',
            codexGoal: { goal: { objective: ULTRAGOAL_AGGREGATE_CODEX_OBJECTIVE, status: 'complete' } },
            qualityGate: cleanQualityGate(),
          }),
        );
      });
    });

    it('migrates a pre-existing nested plan and leaves root plans untouched', async () => {
      await withNestedRepo(async ({ repo, subproject }) => {
        await createUltragoalPlan(subproject, { brief: 'Ship the nested feature' });
        const planPath = join(subproject, '.omx/ultragoal/goals.json');
        const stale = JSON.parse(await readFile(planPath, 'utf-8')) as UltragoalPlan;
        stale.codexObjective = ULTRAGOAL_AGGREGATE_CODEX_OBJECTIVE;
        delete stale.statePathPrefix;
        await writeFile(planPath, `${JSON.stringify(stale, null, 2)}\n`);

        const migrated = await readUltragoalPlan(subproject);
        assert.equal(migrated.statePathPrefix, 'subproject');
        assert.match(migrated.codexObjective ?? '', /subproject\/\.omx\/ultragoal\/goals\.json/);
        assert.deepEqual(migrated.codexObjectiveAliases, [ULTRAGOAL_AGGREGATE_CODEX_OBJECTIVE]);
        const ledger = await readFile(join(subproject, '.omx/ultragoal/ledger.jsonl'), 'utf-8');
        assert.match(ledger, /"event":"aggregate_objective_migrated"/);
        assert.match(ledger, /canonical repo-root-relative state paths/);

        // The already-active hidden Codex goal keeps reconciling through the retained alias.
        const started = await startNextUltragoal(subproject);
        const checkpointed = await checkpointUltragoal(subproject, {
          goalId: started.goal!.id,
          status: 'complete',
          evidence: 'tests passed',
          codexGoal: { goal: { objective: ULTRAGOAL_AGGREGATE_CODEX_OBJECTIVE, status: 'complete' } },
          qualityGate: cleanQualityGate(),
        });
        assert.equal(checkpointed.goals[0]?.status, 'complete');

        const rootPlan = await createUltragoalPlan(repo, { brief: 'Ship the root feature', force: true });
        const rootLedgerBefore = await readFile(join(repo, '.omx/ultragoal/ledger.jsonl'), 'utf-8');
        const reread = await readUltragoalPlan(repo);
        const rootLedgerAfter = await readFile(join(repo, '.omx/ultragoal/ledger.jsonl'), 'utf-8');

        assert.equal(reread.codexObjective, rootPlan.codexObjective);
        assert.equal(reread.codexObjectiveAliases, undefined);
        assert.equal(rootLedgerAfter, rootLedgerBefore);
      });
    });
  });

  it('allows durable Ultragoal mutations for an exact-match identity-indeterminate pointer and rejects mismatches', async () => {
    await withTempRepo(async (cwd) => {
      const previousEnv = process.env.OMX_SESSION_ID;
      const sessionId = 'sess-indeterminate';
      const stateDir = join(cwd, '.omx', 'state');
      try {
        await mkdir(stateDir, { recursive: true });
        await writeFile(join(stateDir, 'session.json'), JSON.stringify({
          session_id: sessionId,
          cwd,
          state_root: stateDir,
          pid: 8388607,
        }));
        __setSessionPointerTransactionDependenciesForTests({ probePid: () => 'indeterminate' });
        process.env.OMX_SESSION_ID = sessionId;

        const plan = await createUltragoalPlan(cwd, { brief: '- Ship the indeterminate recovery' });
        assert.equal(plan.goals.length, 1);
        assert.equal(existsSync(join(cwd, '.omx', 'ultragoal', 'goals.json')), true);
        const authority = await assertUltragoalWritableLifecycleAuthority(cwd);
        assert.deepEqual(authority, {
          kind: 'resolved',
          source: 'session',
          sessionId,
          stateDir: join(stateDir, 'sessions', sessionId),
        });

        const goalsPath = join(cwd, '.omx', 'ultragoal', 'goals.json');
        const beforeMismatch = await readFile(goalsPath, 'utf-8');
        process.env.OMX_SESSION_ID = 'sess-foreign';
        // withUltragoalMutationLock calls assertUltragoalWritableLifecycleAuthority before and after lock
        // acquisition, and that helper calls resolveWritableStateScope, so its point-in-time revalidation
        // inherits this exact-match branch for free with no separate production-code change needed.
        await assert.rejects(
          () => addUltragoalGoal(cwd, { title: 'Must not persist', objective: 'Foreign session mutation.' }),
          (error: unknown) => {
            assert.match(String(error), /writable lifecycle authority/);
            return true;
          },
        );
        assert.equal(await readFile(goalsPath, 'utf-8'), beforeMismatch);
      } finally {
        if (typeof previousEnv === 'string') process.env.OMX_SESSION_ID = previousEnv;
        else delete process.env.OMX_SESSION_ID;
        __resetSessionPointerTransactionDependenciesForTests();
      }
    });
  });

});

  it('ordinary final checkpoint completes without cohort gate; strict requires it', async () => {
    await withTempRepo(async (cwd) => {
      await createUltragoalPlan(cwd, {
        brief: 'brief',
        goals: [{ title: 'Final', objective: 'Complete final milestone.' }],
      });
      const started = await startNextUltragoal(cwd);
      const objective = started.plan.codexObjective!;
      // Ordinary (default) completes with no cohort gate.
      await checkpointUltragoal(cwd, {
        goalId: started.goal!.id,
        status: 'complete',
        evidence: 'tests passed',
        codexGoal: { goal: { objective, status: 'complete' } },
      });
      const plan = await readUltragoalPlan(cwd);
      assert.equal(plan.goals[0]?.status, 'complete');
      assert.equal(isUltragoalDone(plan), true);
    });

    await withTempRepo(async (cwd) => {
      await createUltragoalPlan(cwd, {
        brief: 'brief',
        goals: [{ title: 'Final', objective: 'Complete final milestone.' }],
      });
      const started = await startNextUltragoal(cwd);
      const objective = started.plan.codexObjective!;
      await assert.rejects(
        () => checkpointUltragoal(cwd, {
          goalId: started.goal!.id,
          status: 'complete',
          evidence: 'tests passed',
          codexGoal: { goal: { objective, status: 'complete' } },
          strict: true,
        }),
        /quality-gate-json|quality gate/i,
      );
      // Strict with valid gate succeeds.
      await checkpointUltragoal(cwd, {
        goalId: started.goal!.id,
        status: 'complete',
        evidence: 'tests passed',
        codexGoal: { goal: { objective, status: 'complete' } },
        qualityGate: cleanQualityGate(),
        strict: true,
      });
      const plan = await readUltragoalPlan(cwd);
      assert.equal(plan.goals[0]?.status, 'complete');
    });
  });

  it('ordinary treats review lanes as advisory while strict enforces them', async () => {
    await withTempRepo(async (cwd) => {
      await createUltragoalPlan(cwd, {
        brief: 'brief',
        goals: [{ title: 'Final', objective: 'Complete final milestone.' }],
      });
      const started = await startNextUltragoal(cwd);
      const objective = started.plan.codexObjective!;
      const advisoryGate = {
        ...cleanQualityGate(),
        codeReview: { recommendation: 'COMMENT', architectStatus: 'CLEAR', evidence: 'advisory only' },
      };
      // Ordinary ignores cohort fields and completes.
      await checkpointUltragoal(cwd, {
        goalId: started.goal!.id,
        status: 'complete',
        evidence: 'tests passed',
        codexGoal: { goal: { objective, status: 'complete' } },
        qualityGate: advisoryGate,
      });
      const plan = await readUltragoalPlan(cwd);
      assert.equal(plan.goals[0]?.status, 'complete');
    });

    await withTempRepo(async (cwd) => {
      await createUltragoalPlan(cwd, {
        brief: 'brief',
        goals: [{ title: 'Final', objective: 'Complete final milestone.' }],
      });
      const started = await startNextUltragoal(cwd);
      const objective = started.plan.codexObjective!;
      const advisoryGate = {
        ...cleanQualityGate(),
        codeReview: { recommendation: 'COMMENT', architectStatus: 'CLEAR', evidence: 'advisory only' },
      };
      await assert.rejects(
        () => checkpointUltragoal(cwd, {
          goalId: started.goal!.id,
          status: 'complete',
          evidence: 'tests passed',
          codexGoal: { goal: { objective, status: 'complete' } },
          qualityGate: advisoryGate,
          strict: true,
        }),
        /APPROVE/,
      );
    });
  });
  it('keeps template, Conductor handoff, and advisory-hook policy consistent for Codex App native support (#3635)', async () => {
    const { readFileSync } = await import('node:fs');
    const { join: joinPath, dirname: dirnamePath } = await import('node:path');
    const { fileURLToPath: fileURLToPathFn } = await import('node:url');
    const repoRoot = joinPath(dirnamePath(fileURLToPathFn(import.meta.url)), '../../../');
    const template = readFileSync(joinPath(repoRoot, 'templates/AGENTS.md'), 'utf-8');

    // Codex App shape: typed native agents available, no separate authenticated receipt surface.
    const codexAppSupport = {
      status: 'supported' as const,
      source: 'hook_payload_available_tools' as const,
      evidenceSummary: 'collaboration.spawn_agent',
    };

    await withTempRepo(async (cwd) => {
      await createUltragoalPlan(cwd, {
        brief: 'brief',
        goals: [{ title: 'App repair', objective: 'Complete bounded local repair.' }],
      });
      const started = await startNextUltragoal(cwd);
      const instruction = buildCodexGoalInstruction(started.goal!, started.plan, { nativeSubagentSupport: codexAppSupport });

      // Supported-mode handoff keeps the Main-root Conductor block AND states the reachable native path.
      assert.match(instruction, new RegExp(escapeRegExp(LEADER_CONDUCTOR_BLOCK)));
      assert.match(instruction, /delegated performer lanes may implement, mutate, and report bounded work directly/i);
      assert.match(instruction, /ordinary native reporting is completion, not a separate authority grant/i);

      // The generated template must agree: no verification/advice-only denial, no separate-proof requirement.
      assert.match(template, /may implement, mutate, and report bounded delegated work directly/i);
      assert.match(template, /reporting back through the native result surface is ordinary completion/i);
      assert.doesNotMatch(template, /native children are verification\/advice-only/i);
      assert.doesNotMatch(template, /separate host-authenticated caller, parent, and target proof/i);

      // Advisory-hook policy: handoff must not demand a host-authenticated receipt for ordinary reporting.
      assert.doesNotMatch(instruction, /host-authenticated/i);

      // Unsupported mode still degrades accurately with a supported recovery path.
      const unsupported = {
        status: 'unsupported' as const,
        reason: 'native_subagents_unsupported' as const,
        source: 'persisted_support_blocker' as const,
        evidenceSummary: 'native subagents are disabled in this runtime',
      };
      const unsupportedInstruction = buildCodexGoalInstruction(started.goal!, started.plan, { nativeSubagentSupport: unsupported });
      assert.match(unsupportedInstruction, new RegExp(escapeRegExp(LEADER_CONDUCTOR_BLOCK)));
      assert.match(unsupportedInstruction, new RegExp(escapeRegExp(buildUnsupportedNativeSubagentGuidance(unsupported))));
      assert.match(unsupportedInstruction, /record-review-blockers/);
    });
  });
