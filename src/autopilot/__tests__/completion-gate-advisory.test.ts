import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';

import { validateAutopilotCompletionTransition, type AutopilotCompletionAdvisory } from '../completion-gate.js';
import { updateModeState } from '../../modes/base.js';
import { executeStateOperation } from '../../state/operations.js';
import { SKILL_ACTIVE_STATE_FILE } from '../../state/skill-active.js';
import { recordSkillActivation } from '../../hooks/keyword-detector.js';

type GateCase = {
  name: string;
  currentPhase: string;
  nextPhase: string;
  terminal: boolean;
  skippedGate: string;
  missingEvidence: string;
  keywordPhase?: string;
};

const GATE_CASES: readonly GateCase[] = [
  {
    name: 'unknown active phase terminalization',
    currentPhase: 'bogus',
    nextPhase: 'complete',
    terminal: true,
    skippedGate: 'autopilot-phase',
    missingEvidence: 'a valid active Autopilot phase before terminalization',
  },
  {
    name: 'deep-interview terminalization',
    currentPhase: 'deep-interview',
    nextPhase: 'complete',
    terminal: true,
    skippedGate: 'ralplan',
    missingEvidence: 'the required deep-interview to ralplan transition',
  },
  {
    name: 'deep-interview handoff skip',
    currentPhase: 'deep-interview',
    nextPhase: 'ralplan',
    terminal: false,
    skippedGate: 'deep-interview-handoff',
    missingEvidence: 'a durable completed interview gate and handoff artifact',
    keywordPhase: 'ralplan',
  },
  {
    name: 'ralplan terminalization',
    currentPhase: 'ralplan',
    nextPhase: 'complete',
    terminal: true,
    skippedGate: 'ultragoal',
    missingEvidence: 'the required ralplan to ultragoal transition',
  },
  {
    name: 'ralplan handoff skip',
    currentPhase: 'ralplan',
    nextPhase: 'ultragoal',
    terminal: false,
    skippedGate: 'ralplan-handoff',
    missingEvidence: 'durable planning artifacts, sequential Architect and Critic approvals, and a bound execution handoff',
    keywordPhase: 'ultragoal',
  },
  {
    name: 'implementation terminalization',
    currentPhase: 'ultragoal',
    nextPhase: 'complete',
    terminal: true,
    skippedGate: 'code-review',
    missingEvidence: 'the required implementation to code-review transition',
  },
  {
    name: 'implementation to ultraqa skip',
    currentPhase: 'ultragoal',
    nextPhase: 'ultraqa',
    terminal: false,
    skippedGate: 'code-review',
    missingEvidence: 'a code-review transition before ultraqa',
    keywordPhase: 'ultraqa',
  },
  {
    name: 'non-matrix phase-order skip',
    currentPhase: 'deep-interview',
    nextPhase: 'ultragoal',
    terminal: false,
    skippedGate: 'phase-order',
    missingEvidence: 'an allowed adjacent transition from deep-interview to ultragoal',
    keywordPhase: 'ultragoal',
  },
  {
    name: 'code-review terminalization',
    currentPhase: 'code-review',
    nextPhase: 'complete',
    terminal: true,
    skippedGate: 'ultraqa',
    missingEvidence: 'the required code-review to ultraqa transition',
  },
  {
    name: 'ultraqa terminalization without clean evidence',
    currentPhase: 'ultraqa',
    nextPhase: 'complete',
    terminal: true,
    skippedGate: 'ultraqa-evidence',
    missingEvidence: 'clean code-review and ultraqa verdict evidence',
  },
];

function assertAdvisory(
  advisory: AutopilotCompletionAdvisory | null | undefined,
  expected: GateCase,
): asserts advisory is AutopilotCompletionAdvisory {
  assert.ok(advisory);
  assert.equal(advisory.skippedGate, expected.skippedGate);
  assert.equal(advisory.missingEvidence, expected.missingEvidence);
  assert.ok(advisory.message.length > 0);
}

function nextFields(testCase: GateCase): Record<string, unknown> {
  return testCase.terminal
    ? { active: false, current_phase: 'complete' }
    : { active: true, current_phase: testCase.nextPhase };
}

async function writeAutopilotState(
  cwd: string,
  state: Record<string, unknown>,
  sessionId?: string,
): Promise<string> {
  const stateDir = join(cwd, '.omx', 'state');
  const targetDir = sessionId ? join(stateDir, 'sessions', sessionId) : stateDir;
  await mkdir(targetDir, { recursive: true });
  const path = join(targetDir, 'autopilot-state.json');
  await writeFile(path, JSON.stringify({
    active: true,
    mode: 'autopilot',
    workingDirectory: cwd,
    ...(sessionId ? { session_id: sessionId } : {}),
    ...state,
  }, null, 2));
  return path;
}

async function readState(path: string): Promise<Record<string, unknown>> {
  return JSON.parse(await readFile(path, 'utf-8')) as Record<string, unknown>;
}

function skippedGates(state: Record<string, unknown>): AutopilotCompletionAdvisory[] {
  return Array.isArray(state.skipped_gates)
    ? state.skipped_gates as AutopilotCompletionAdvisory[]
    : [];
}

function assertPersistedAdvisory(state: Record<string, unknown>, testCase: GateCase): void {
  const entries = skippedGates(state);
  assert.equal(entries.length, 1);
  assertAdvisory(entries[0], testCase);
  if (testCase.terminal) {
    assert.equal(state.completion_status, 'complete-with-skipped-gates');
    assert.notEqual(state.completion_status, 'success');
  }
}

async function withIsolatedRoot<T>(cwd: string, run: () => Promise<T>): Promise<T> {
  const previousRoot = process.env.OMX_ROOT;
  process.env.OMX_ROOT = cwd;
  try {
    return await run();
  } finally {
    if (previousRoot === undefined) delete process.env.OMX_ROOT;
    else process.env.OMX_ROOT = previousRoot;
  }
}

describe('Autopilot completion advisory contract', () => {
  it('maps every formerly refused check and exercises all three transports where representable', async () => {
    for (const [index, testCase] of GATE_CASES.entries()) {
      const current = { mode: 'autopilot', active: true, current_phase: testCase.currentPhase };
      const next = { mode: 'autopilot', ...nextFields(testCase) };
      const direct = validateAutopilotCompletionTransition(current, next);
      assertAdvisory(direct, testCase);

      const baseCwd = await mkdtemp(join(tmpdir(), `omx-advisory-base-${index}-`));
      try {
        const basePath = await writeAutopilotState(baseCwd, { current_phase: testCase.currentPhase });
        const updated = await updateModeState('autopilot', nextFields(testCase), baseCwd);
        assert.equal(updated.current_phase, testCase.nextPhase);
        assertAdvisory(skippedGates(updated)[0], testCase);
        assertPersistedAdvisory(await readState(basePath), testCase);

        // Scope guard remains fail-closed on the mode transport.
        await assert.rejects(
          () => updateModeState('autopilot', { workingDirectory: join(baseCwd, 'foreign') }, baseCwd),
          /workingDirectory must match/,
        );
      } finally {
        await rm(baseCwd, { recursive: true, force: true });
      }

      const operationCwd = await mkdtemp(join(tmpdir(), `omx-advisory-state-${index}-`));
      const sessionId = `sess-advisory-${index}`;
      try {
        const operationPath = await writeAutopilotState(operationCwd, { current_phase: testCase.currentPhase }, sessionId);
        await withIsolatedRoot(operationCwd, async () => {
          const response = await executeStateOperation('state_write', {
            workingDirectory: operationCwd,
            session_id: sessionId,
            mode: 'autopilot',
            ...nextFields(testCase),
          });
          assert.equal(response.isError, undefined);
          assertAdvisory((response.payload as { advisory?: AutopilotCompletionAdvisory }).advisory, testCase);
          assertPersistedAdvisory(await readState(operationPath), testCase);

          // Identity guard remains fail-closed on the state-operation transport.
          const foreign = await executeStateOperation('state_write', {
            workingDirectory: operationCwd,
            session_id: sessionId,
            mode: 'autopilot',
            state: { session_id: 'foreign-session' },
            ...nextFields(testCase),
          });
          assert.equal(foreign.isError, true);
          assert.match(String((foreign.payload as { error?: string }).error), /session_id must match/);
        });
      } finally {
        await rm(operationCwd, { recursive: true, force: true });
      }

      if (!testCase.keywordPhase) {
        // Terminal rows are intentionally not representable through the keyword
        // transport: recordSkillActivation only advances active child phases.
        continue;
      }

      const keywordCwd = await mkdtemp(join(tmpdir(), `omx-advisory-keyword-${index}-`));
      const keywordSessionId = `sess-keyword-advisory-${index}`;
      try {
        const keywordStateDir = join(keywordCwd, '.omx', 'state');
        const keywordPath = await writeAutopilotState(keywordCwd, { current_phase: testCase.currentPhase }, keywordSessionId);
        const sessionDir = join(keywordStateDir, 'sessions', keywordSessionId);
        await writeFile(join(sessionDir, SKILL_ACTIVE_STATE_FILE), JSON.stringify({
          version: 1,
          active: true,
          skill: 'autopilot',
          keyword: '$autopilot',
          phase: testCase.currentPhase,
          activated_at: '2026-08-01T00:00:00.000Z',
          updated_at: '2026-08-01T00:00:00.000Z',
          source: 'keyword-detector',
          session_id: keywordSessionId,
          active_skills: [{ skill: 'autopilot', active: true, phase: testCase.currentPhase, session_id: keywordSessionId }],
        }, null, 2));

        const result = await recordSkillActivation({
          stateDir: keywordStateDir,
          sourceCwd: keywordCwd,
          text: `$${testCase.keywordPhase}`,
          sessionId: keywordSessionId,
          nowIso: '2026-08-01T00:00:01.000Z',
        });
        assert.ok(result);
        assert.equal(result.phase, testCase.keywordPhase);
        assertAdvisory(result.advisory as AutopilotCompletionAdvisory | undefined, testCase);
        assertPersistedAdvisory(await readState(keywordPath), testCase);

        // Malformed detail state remains fail-closed on the keyword transport.
        await writeFile(keywordPath, '{malformed');
        const corrupted = await recordSkillActivation({
          stateDir: keywordStateDir,
          sourceCwd: keywordCwd,
          text: `$${testCase.keywordPhase}`,
          sessionId: keywordSessionId,
          nowIso: '2026-08-01T00:00:02.000Z',
        });
        assert.match(String(corrupted?.transition_error), /detail state is malformed/);
      } finally {
        await rm(keywordCwd, { recursive: true, force: true });
      }
    }
  });

  it('keeps a non-canonical interview artifact root fail-closed', () => {
    assert.throws(
      () => validateAutopilotCompletionTransition(
        { mode: 'autopilot', active: true, current_phase: 'deep-interview', workingDirectory: '/tmp/workspace' },
        {
          mode: 'autopilot',
          active: true,
          current_phase: 'ralplan',
          workingDirectory: '/tmp/workspace',
          handoff_artifacts: { deep_interview: { spec_path: '.omx/state/forged.md' } },
        },
      ),
      /out-of-scope artifact path/,
    );
  });

  it('rejects an interview artifact symlink that resolves outside the repository', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-autopilot-symlink-artifact-'));
    const outside = await mkdtemp(join(tmpdir(), 'omx-autopilot-symlink-target-'));
    try {
      await mkdir(join(cwd, '.omx', 'specs'), { recursive: true });
      await writeFile(join(outside, 'forged.md'), '# forged\n');
      await symlink(join(outside, 'forged.md'), join(cwd, '.omx', 'specs', 'handoff.md'));

      assert.throws(
        () => validateAutopilotCompletionTransition(
          { mode: 'autopilot', active: true, current_phase: 'deep-interview', workingDirectory: cwd },
          {
            mode: 'autopilot',
            active: true,
            current_phase: 'ralplan',
            workingDirectory: cwd,
            handoff_artifacts: { deep_interview: { spec_path: '.omx/specs/handoff.md' } },
            deep_interview_gate: { status: 'complete', rationale: 'Requirements resolved.' },
          },
        ),
        /out-of-scope artifact path/,
      );
    } finally {
      await rm(cwd, { recursive: true, force: true });
      await rm(outside, { recursive: true, force: true });
    }
  });

  it('fails closed on a malformed handoff carrier and treats explicit null as absence', async () => {
    // Generation-3 QA found the carrier laundered one layer up: modes/base.ts coerced a supplied
    // array/scalar to {} and then dropped the key, so the gate saw "absent" and permitted the advance
    // with an advisory. The corruption is now rejected at the merge layer, and this pins both halves.
    const { updateModeState } = await import('../../modes/base.js');
    const cwd = await mkdtemp(join(tmpdir(), 'omx-carrier-'));
    const sessionId = 'sess-carrier';
    try {
      const stateDir = join(cwd, '.omx', 'state');
      await mkdir(join(stateDir, 'sessions', sessionId), { recursive: true });
      await writeFile(
        join(stateDir, 'session.json'),
        JSON.stringify({ session_id: sessionId, cwd, state_root: stateDir }),
      );
      // updateModeState updates an EXISTING projection, so seed one the way `autopilot start` does.
      await writeFile(
        join(stateDir, 'sessions', sessionId, 'autopilot-state.json'),
        JSON.stringify({
          mode: 'autopilot',
          active: true,
          current_phase: 'deep-interview',
          session_id: sessionId,
          workingDirectory: cwd,
          started_at: '2026-07-14T00:00:00.000Z',
        }),
      );
      for (const malformed of [[], 'forged', 42]) {
        await assert.rejects(
          () => updateModeState('autopilot', {
            workingDirectory: cwd,
            session_id: sessionId,
            active: true,
            current_phase: 'ralplan',
            handoff_artifacts: malformed as never,
          }, cwd, sessionId),
          /malformed[\s\S]*handoff_artifacts/,
          `a supplied ${JSON.stringify(malformed)} carrier must fail closed`,
        );
      }
      // The gate reads `state.handoff_artifacts` when the top level is absent, so the NESTED
      // representation is a second door and must be refused the same way.
      for (const malformed of [[], 'forged', 42]) {
        await assert.rejects(
          () => updateModeState('autopilot', {
            workingDirectory: cwd,
            session_id: sessionId,
            active: true,
            current_phase: 'ralplan',
            state: { handoff_artifacts: malformed },
          } as never, cwd, sessionId),
          /malformed[\s\S]*state\.handoff_artifacts/,
          `a nested ${JSON.stringify(malformed)} carrier must fail closed`,
        );
      }

      // A corrupt STORED carrier must not be coalesced into "valid but empty" on the next merge.
      await writeFile(
        join(stateDir, 'sessions', sessionId, 'autopilot-state.json'),
        JSON.stringify({
          mode: 'autopilot',
          active: true,
          current_phase: 'ralplan',
          session_id: sessionId,
          workingDirectory: cwd,
          handoff_artifacts: [],
        }),
      );
      await assert.rejects(
        () => updateModeState('autopilot', {
          workingDirectory: cwd,
          session_id: sessionId,
          active: true,
          current_phase: 'ultragoal',
          handoff_artifacts: { ralplan: { plan_path: '.omx/plans/p.md' } },
        } as never, cwd, sessionId),
        /malformed/,
        'a corrupt stored carrier must fail closed rather than being coalesced to {}',
      );

      // Generation-6 sequence: a corrupt carrier stored ONLY in the nested location. It survives the
      // shallow merge and the gate would read it via stateField()'s fallback, so validating just the
      // incoming payload left this fail-open and advanced the phase with a missing-evidence advisory.
      for (const malformed of [[], 'forged', 42]) {
        const corruptPath = join(stateDir, 'sessions', sessionId, 'autopilot-state.json');
        await writeFile(
          corruptPath,
          JSON.stringify({
            mode: 'autopilot',
            active: true,
            current_phase: 'deep-interview',
            session_id: sessionId,
            workingDirectory: cwd,
            state: { handoff_artifacts: malformed },
          }),
        );
        const bytesBefore = await readFile(corruptPath, 'utf-8');
        await assert.rejects(
          () => updateModeState('autopilot', {
            workingDirectory: cwd,
            session_id: sessionId,
            active: true,
            current_phase: 'ralplan',
          } as never, cwd, sessionId),
          /malformed/,
          `a stored nested ${JSON.stringify(malformed)} carrier must stop the transition`,
        );
        assert.equal(await readFile(corruptPath, 'utf-8'), bytesBefore, 'state bytes must be unchanged');
      }

      // Restore a clean projection for the null case below.
      await writeFile(
        join(stateDir, 'sessions', sessionId, 'autopilot-state.json'),
        JSON.stringify({
          mode: 'autopilot',
          active: true,
          current_phase: 'deep-interview',
          session_id: sessionId,
          workingDirectory: cwd,
          started_at: '2026-07-14T00:00:00.000Z',
        }),
      );

      // Explicit null is ordinary JSON for "no value" and must behave like a missing key.
      const nulled = await updateModeState('autopilot', {
        workingDirectory: cwd,
        session_id: sessionId,
        active: true,
        current_phase: 'ralplan',
        handoff_artifacts: null as never,
      }, cwd, sessionId);
      assert.equal(nulled.current_phase, 'ralplan', 'explicit null must not fail closed');
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('distinguishes executed, permitted skipped, unwaived required skip, and missing UltraQA evidence', () => {
    const current = { mode: 'autopilot', active: true, current_phase: 'ultraqa' };
    const review = {
      stage: 'code-review',
      recommendation: 'APPROVE',
      architectural_status: 'CLEAR',
      clean: true,
      artifact_path: '.omx/reviews/code-review.json',
    };
    const executedQa = {
      stage: 'ultraqa',
      clean: true,
      skipped: false,
      qa_url: 'https://github.com/Yeachan-Heo/oh-my-codex/actions/runs/100',
    };
    const skippedQa = {
      stage: 'ultraqa',
      clean: true,
      skipped: true,
      reason: 'Docs-only change; QA not applicable.',
      artifact_path: '.omx/ultraqa/qa-verdict.md',
    };
    const nextBase = {
      mode: 'autopilot',
      active: false,
      current_phase: 'complete',
      review_verdict: review,
    };

    assert.equal(
      validateAutopilotCompletionTransition(current, { ...nextBase, qa_verdict: executedQa }),
      null,
      'an executed clean pass remains clean completion',
    );

    const permitted = validateAutopilotCompletionTransition(current, { ...nextBase, qa_verdict: skippedQa });
    assert.equal(permitted?.skippedGate, 'ultraqa-skip');
    assert.equal(permitted?.outcome, 'skipped');
    assert.equal(permitted?.reason, skippedQa.reason);
    assert.equal(permitted?.waiverReason, undefined);

    const required = validateAutopilotCompletionTransition(current, {
      ...nextBase,
      qa_required: true,
      qa_verdict: skippedQa,
    });
    assert.equal(required?.skippedGate, 'ultraqa-skip-unwaived');
    assert.equal(required?.outcome, 'skip-unwaived');
    assert.equal(required?.reason, skippedQa.reason);
    assert.match(required?.message ?? '', /requires an executed UltraQA run/);

    const boundaryRequired = validateAutopilotCompletionTransition(current, {
      ...nextBase,
      verification_boundary: { qa_required: true },
      qa_verdict: skippedQa,
    });
    assert.equal(boundaryRequired?.skippedGate, 'ultraqa-skip-unwaived');

    const artifactBoundaryRequired = validateAutopilotCompletionTransition(current, {
      ...nextBase,
      handoff_artifacts: { ralplan: { verification_boundary: { qa_required: true } } },
      qa_verdict: skippedQa,
    });
    assert.equal(artifactBoundaryRequired?.skippedGate, 'ultraqa-skip-unwaived');

    const emptyWaiver = validateAutopilotCompletionTransition(current, {
      ...nextBase,
      qa_required: true,
      qa_waiver: { reason: '   ' },
      qa_verdict: skippedQa,
    });
    assert.equal(emptyWaiver?.skippedGate, 'ultraqa-skip-unwaived');

    const otherSessionWaiver = validateAutopilotCompletionTransition(current, {
      ...nextBase,
      session_id: 'sess-ultraqa-current',
      qa_required: true,
      qa_waiver: { reason: 'Owner accepted the skip risk.', session_id: 'sess-other' },
      qa_verdict: skippedQa,
    });
    assert.equal(otherSessionWaiver?.skippedGate, 'ultraqa-skip-unwaived');

    const waived = validateAutopilotCompletionTransition(current, {
      ...nextBase,
      session_id: 'sess-ultraqa-current',
      qa_required: true,
      qa_waiver: { reason: 'Owner accepted the skip risk.', session_id: 'sess-ultraqa-current' },
      qa_verdict: skippedQa,
    });
    assert.equal(waived?.skippedGate, 'ultraqa-skip');
    assert.equal(waived?.outcome, 'skipped');
    assert.equal(waived?.reason, skippedQa.reason);
    assert.equal(waived?.waiverReason, 'Owner accepted the skip risk.');

    const removedAlias = validateAutopilotCompletionTransition(current, {
      ...nextBase,
      verification_boundary: { requires_ultraqa: true },
      qa_verdict: skippedQa,
    });
    assert.equal(removedAlias?.skippedGate, 'ultraqa-skip');

    const missing = validateAutopilotCompletionTransition(current, {
      ...nextBase,
      qa_verdict: null,
    });
    assert.equal(missing?.skippedGate, 'ultraqa-evidence');
    assert.equal(missing?.missingEvidence, 'clean code-review and ultraqa verdict evidence');

    const invalidSkip = validateAutopilotCompletionTransition(current, {
      ...nextBase,
      qa_verdict: { ...skippedQa, reason: '' },
    });
    assert.equal(invalidSkip?.skippedGate, 'ultraqa-evidence');
  });

  it('persists skipped UltraQA outcomes and preserves accepted clean-up behavior', async () => {
    const review = {
      stage: 'code-review',
      recommendation: 'APPROVE',
      architectural_status: 'CLEAR',
      clean: true,
      artifact_path: '.omx/reviews/code-review.json',
    };
    const executedQa = {
      stage: 'ultraqa',
      clean: true,
      skipped: false,
      qa_url: 'https://github.com/Yeachan-Heo/oh-my-codex/actions/runs/101',
    };
    const skippedQa = {
      stage: 'ultraqa',
      clean: true,
      skipped: true,
      reason: 'Docs-only change; QA not applicable.',
      artifact_path: '.omx/ultraqa/qa-verdict.md',
    };
    const scenarios: Array<{
      label: string;
      state: Record<string, unknown>;
      expectedGate: string | null;
      expectedOutcome?: 'skipped' | 'skip-unwaived';
      expectedQa: unknown;
      expectedWaiverReason?: string;
      accepted: boolean;
    }> = [
      {
        label: 'executed pass',
        state: { review_verdict: review, qa_verdict: executedQa },
        expectedGate: null,
        expectedQa: executedQa,
        accepted: true,
      },
      {
        label: 'permitted skip',
        state: { review_verdict: review, qa_verdict: skippedQa },
        expectedGate: 'ultraqa-skip',
        expectedOutcome: 'skipped',
        expectedQa: skippedQa,
        accepted: true,
      },
      {
        label: 'required skip with waiver',
        state: {
          qa_required: true,
          qa_waiver: { reason: 'Owner allowed docs-only skip.' },
          review_verdict: review,
          qa_verdict: skippedQa,
        },
        expectedGate: 'ultraqa-skip',
        expectedOutcome: 'skipped',
        expectedQa: skippedQa,
        expectedWaiverReason: 'Owner allowed docs-only skip.',
        accepted: true,
      },
      {
        label: 'required skip without waiver',
        state: { qa_required: true, review_verdict: review, qa_verdict: skippedQa },
        expectedGate: 'ultraqa-skip-unwaived',
        expectedOutcome: 'skip-unwaived',
        expectedQa: skippedQa,
        accepted: false,
      },
      {
        label: 'missing evidence',
        state: { review_verdict: review, qa_verdict: null },
        expectedGate: 'ultraqa-evidence',
        expectedQa: null,
        accepted: false,
      },
    ];

    for (const [index, scenario] of scenarios.entries()) {
      const cwd = await mkdtemp(join(tmpdir(), `omx-ultraqa-outcome-${index}-`));
      const sessionId = `sess-ultraqa-outcome-${index}`;
      try {
        const statePath = await writeAutopilotState(cwd, {
          current_phase: 'ultraqa',
          return_to_ralplan_reason: 'Earlier code-review loopback.',
          state: { return_to_ralplan_reason: 'Earlier code-review loopback.' },
        }, sessionId);
        await withIsolatedRoot(cwd, async () => {
          const response = await executeStateOperation('state_write', {
            workingDirectory: cwd,
            session_id: sessionId,
            mode: 'autopilot',
            active: false,
            current_phase: 'complete',
            state: scenario.state,
          });
          assert.equal(response.isError, undefined, scenario.label);
          const advisory = (response.payload as { advisory?: AutopilotCompletionAdvisory }).advisory;
          assert.equal(advisory?.skippedGate ?? null, scenario.expectedGate, scenario.label);
          if (scenario.expectedOutcome) {
            assert.equal(advisory?.outcome, scenario.expectedOutcome, scenario.label);
          }
          if (scenario.expectedWaiverReason) {
            assert.equal(advisory?.reason, skippedQa.reason, scenario.label);
            assert.equal(advisory?.waiverReason, scenario.expectedWaiverReason, scenario.label);
          }
          const persisted = await readState(statePath);
          if (scenario.expectedGate) {
            const entries = skippedGates(persisted);
            assert.equal(entries.length, 1, scenario.label);
            assert.equal(entries[0]?.skippedGate, scenario.expectedGate, scenario.label);
            assert.equal(persisted.completion_status, 'complete-with-skipped-gates', scenario.label);
            if (scenario.expectedOutcome === 'skipped') {
              assert.equal(entries[0]?.reason, skippedQa.reason, scenario.label);
            }
            if (scenario.expectedWaiverReason) {
              assert.equal(entries[0]?.waiverReason, scenario.expectedWaiverReason, scenario.label);
            }
          } else {
            assert.equal(skippedGates(persisted).length, 0, scenario.label);
            assert.notEqual(persisted.completion_status, 'complete-with-skipped-gates', scenario.label);
          }
          const topHandoffs = (persisted.handoff_artifacts ?? {}) as Record<string, unknown>;
          const nestedState = (persisted.state ?? {}) as Record<string, unknown>;
          if (scenario.accepted) {
            assert.equal(persisted.return_to_ralplan_reason, null, scenario.label);
            assert.equal(nestedState.return_to_ralplan_reason, null, scenario.label);
            assert.deepEqual(topHandoffs.code_review, review, scenario.label);
            assert.deepEqual(topHandoffs.ultraqa, scenario.expectedQa, scenario.label);
          } else {
            assert.equal(persisted.return_to_ralplan_reason, 'Earlier code-review loopback.', scenario.label);
            assert.equal(nestedState.return_to_ralplan_reason, 'Earlier code-review loopback.', scenario.label);
            assert.equal(topHandoffs.code_review, undefined, scenario.label);
          }
        });
      } finally {
        await rm(cwd, { recursive: true, force: true });
      }
    }
  });
});
