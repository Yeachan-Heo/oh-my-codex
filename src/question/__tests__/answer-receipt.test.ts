import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { appendQuestionAnsweredEventOnce, readQuestionEvents } from '../events.js';
import {
  createQuestionRecord,
  markQuestionPrompting,
  markQuestionSuperseded,
  markQuestionTerminalError,
  QuestionSubmitError,
  readQuestionRecord,
  submitQuestionAnswerById,
  waitForQuestionTerminalState,
} from '../state.js';

const tempDirs: string[] = [];

async function makeRepo(): Promise<string> {
  const cwd = await mkdtemp(join(tmpdir(), 'omx-question-answer-receipt-'));
  tempDirs.push(cwd);
  return cwd;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

function answeredEventCount(
  events: Awaited<ReturnType<typeof readQuestionEvents>>,
  questionId: string,
): number {
  return events.filter((event) => event.type === 'question-answered' && event.question_id === questionId).length;
}

describe('question answer receipt contract', { concurrency: false }, () => {
  it('consumes a single-choice answer once, preserves answers[], and only closes the renderer', async () => {
    const cwd = await makeRepo();
    const sessionId = 'sess-single-choice';
    const { record, recordPath } = await createQuestionRecord(cwd, {
      question: 'Which execution lane should own this?',
      options: [
        { label: 'Plan first', value: 'ralplan' },
        { label: 'Execute directly', value: 'autopilot' },
      ],
      allow_other: false,
      other_label: 'Other',
      multi_select: false,
      source: 'deep-interview',
    }, sessionId);
    await markQuestionPrompting(recordPath, {
      renderer: 'tmux-pane',
      target: '%42',
      launched_at: '2026-05-11T00:00:00.000Z',
      return_target: '%11',
      return_transport: 'tmux-send-keys',
    });

    const closed: string[] = [];
    const submitted = await submitQuestionAnswerById(cwd, record.question_id, {
      answer: {
        kind: 'option',
        value: 'ralplan',
        selected_labels: ['Plan first'],
        selected_values: ['ralplan'],
      },
    }, {
      sessionId,
      closeQuestionRenderer: (renderer) => {
        if (renderer?.target) closed.push(renderer.target);
        return true;
      },
    });

    const expectedAnswers = [{
      question_id: 'q-1',
      index: 0,
      answer: {
        kind: 'option',
        value: 'ralplan',
        selected_labels: ['Plan first'],
        selected_values: ['ralplan'],
      },
    }];
    assert.equal(submitted.record.status, 'answered');
    assert.deepEqual(submitted.record.answers, expectedAnswers);
    assert.deepEqual(submitted.record.answer, expectedAnswers[0]?.answer);
    assert.deepEqual(closed, ['%42']);
    assert.deepEqual((await readQuestionRecord(recordPath))?.answers, expectedAnswers);

    const events = await readQuestionEvents(cwd);
    assert.equal(answeredEventCount(events, record.question_id), 1);

    await assert.rejects(
      () => submitQuestionAnswerById(cwd, record.question_id, {
        answer: {
          kind: 'option',
          value: 'autopilot',
          selected_labels: ['Execute directly'],
          selected_values: ['autopilot'],
        },
      }, { sessionId }),
      (error: unknown) => error instanceof QuestionSubmitError && error.code === 'question_not_open',
    );
    const duplicateAppend = await appendQuestionAnsweredEventOnce(cwd, submitted.record, { recordPath });
    assert.equal(duplicateAppend.appended, false);
    assert.equal(answeredEventCount(await readQuestionEvents(cwd), record.question_id), 1);
  });

  it('consumes a multi-choice answer once and preserves the full selected set', async () => {
    const cwd = await makeRepo();
    const sessionId = 'sess-multi-choice';
    const { record } = await createQuestionRecord(cwd, {
      question: 'Which non-goals must stay out of scope?',
      options: [
        { label: 'No new dependencies', value: 'no-new-dependencies' },
        { label: 'No API contract changes', value: 'no-api-contract-changes' },
        { label: 'No UI redesign', value: 'no-ui-redesign' },
      ],
      allow_other: false,
      other_label: 'Other',
      multi_select: true,
      type: 'multi-answerable',
      source: 'deep-interview',
    }, sessionId);

    const expectedAnswers = [{
      question_id: 'q-1',
      index: 0,
      answer: {
        kind: 'multi',
        value: ['no-new-dependencies', 'no-api-contract-changes'],
        selected_labels: ['No new dependencies', 'No API contract changes'],
        selected_values: ['no-new-dependencies', 'no-api-contract-changes'],
      },
    }];
    const submitted = await submitQuestionAnswerById(cwd, record.question_id, {
      answers: expectedAnswers,
    }, { sessionId });

    assert.equal(submitted.record.status, 'answered');
    assert.deepEqual(submitted.record.answers, expectedAnswers);
    assert.equal(answeredEventCount(await readQuestionEvents(cwd), record.question_id), 1);

    await assert.rejects(
      () => submitQuestionAnswerById(cwd, record.question_id, { answers: expectedAnswers }, { sessionId }),
      (error: unknown) => error instanceof QuestionSubmitError && error.code === 'question_not_open',
    );
    assert.equal(answeredEventCount(await readQuestionEvents(cwd), record.question_id), 1);
  });

  it('consumes a free-text other answer once and preserves the faithful text', async () => {
    const cwd = await makeRepo();
    const sessionId = 'sess-free-text';
    const { record } = await createQuestionRecord(cwd, {
      question: 'What should the shared section include?',
      options: [{ label: 'Keep separate', value: 'separate' }],
      allow_other: true,
      other_label: 'Other',
      multi_select: false,
      source: 'deep-interview',
    }, sessionId);

    const expectedAnswers = [{
      question_id: 'q-1',
      index: 0,
      answer: {
        kind: 'other',
        value: 'включить обе дисциплины',
        selected_labels: ['Other'],
        selected_values: ['включить обе дисциплины'],
        other_text: 'включить обе дисциплины',
      },
    }];
    const submitted = await submitQuestionAnswerById(cwd, record.question_id, {
      answer: expectedAnswers[0]!.answer,
    }, { sessionId });

    assert.equal(submitted.record.status, 'answered');
    assert.deepEqual(submitted.record.answers, expectedAnswers);
    assert.equal(
      (submitted.record.answers?.[0]?.answer as { other_text?: string }).other_text,
      'включить обе дисциплины',
    );
    assert.equal(answeredEventCount(await readQuestionEvents(cwd), record.question_id), 1);

    await assert.rejects(
      () => submitQuestionAnswerById(cwd, record.question_id, {
        answer: expectedAnswers[0]!.answer,
      }, { sessionId }),
      (error: unknown) => error instanceof QuestionSubmitError && error.code === 'question_not_open',
    );
    assert.equal(answeredEventCount(await readQuestionEvents(cwd), record.question_id), 1);
  });

  it('rejects missing and malformed answers without acknowledging or consuming the question', async () => {
    const cwd = await makeRepo();
    const sessionId = 'sess-malformed';
    const { record, recordPath } = await createQuestionRecord(cwd, {
      question: 'Pick one',
      options: [{ label: 'A', value: 'a' }],
      allow_other: false,
      other_label: 'Other',
      multi_select: false,
      source: 'deep-interview',
    }, sessionId);

    const invalidPayloads: unknown[] = [
      {},
      { answers: [] },
      { question_id: 'q-1', answer: { kind: 'option' } },
      {
        answer: {
          kind: 'option',
          value: 'not-in-schema',
          selected_labels: ['Not in schema'],
          selected_values: ['not-in-schema'],
        },
      },
      {
        answer: {
          kind: 'other',
          value: 'custom',
          selected_labels: ['Other'],
          selected_values: ['custom'],
          other_text: 'custom',
        },
      },
    ];
    for (const payload of invalidPayloads) {
      await assert.rejects(
        () => submitQuestionAnswerById(cwd, record.question_id, payload, { sessionId }),
        (error: unknown) => error instanceof QuestionSubmitError && error.code === 'question_invalid_answer',
      );
    }

    const persisted = await readQuestionRecord(recordPath);
    assert.equal(persisted?.status, 'pending');
    assert.equal(persisted?.answer, undefined);
    assert.equal(persisted?.answers, undefined);
    assert.equal(answeredEventCount(await readQuestionEvents(cwd), record.question_id), 0);
  });

  it('does not acknowledge cancelled, errored, or superseded questions as answered', async () => {
    const cwd = await makeRepo();
    const cases = [
      { status: 'aborted', terminator: (recordPath: string) => markQuestionTerminalError(recordPath, 'aborted', 'question_cancelled', 'User cancelled') },
      { status: 'error', terminator: (recordPath: string) => markQuestionTerminalError(recordPath, 'error', 'question_runtime_failed', 'Renderer failed') },
      { status: 'superseded', terminator: (recordPath: string) => markQuestionSuperseded(recordPath) },
    ] as const;

    for (const testCase of cases) {
      const sessionId = `sess-${testCase.status}`;
      const { record, recordPath } = await createQuestionRecord(cwd, {
        question: 'Pick one',
        options: [{ label: 'A', value: 'a' }],
        allow_other: false,
        other_label: 'Other',
        multi_select: false,
        source: 'deep-interview',
      }, sessionId);
      await testCase.terminator(recordPath);

      const terminal = await waitForQuestionTerminalState(recordPath, { pollIntervalMs: 10, timeoutMs: 100 });
      assert.equal(terminal.status, testCase.status);
      assert.equal(terminal.answer, undefined);

      await assert.rejects(
        () => submitQuestionAnswerById(cwd, record.question_id, {
          answer: {
            kind: 'option',
            value: 'a',
            selected_labels: ['A'],
            selected_values: ['a'],
          },
        }, { sessionId }),
        (error: unknown) => error instanceof QuestionSubmitError && error.code === 'question_not_open',
      );
      assert.equal(answeredEventCount(await readQuestionEvents(cwd), record.question_id), 0);
    }
  });
});
