import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { questionCommand } from '../question.js';
import { AUTOPILOT_DEEP_INTERVIEW_QUESTION_OWNER_ENV } from '../../question/autopilot-wait.js';
import { readQuestionEvents } from '../../question/events.js';
import { markQuestionAnswered, readQuestionRecord } from '../../question/state.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(__dirname, '..', '..', '..');
const omxBin = join(repoRoot, 'dist', 'cli', 'omx.js');
const tempDirs: string[] = [];
let originalProcessExitCode: string | number | null | undefined;

async function makeRepo(): Promise<string> {
  const cwd = await mkdtemp(join(tmpdir(), 'omx-question-cli-'));
  tempDirs.push(cwd);
  await mkdir(join(cwd, '.omx', 'state', 'sessions', 'sess-q', 'questions'), { recursive: true });
  await writeFile(join(cwd, '.omx', 'state', 'session.json'), JSON.stringify({ session_id: 'sess-q' }));
  return cwd;
}

function makeQuestionCliEnv(cwd: string, overrides: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, ...overrides, OMX_ROOT: cwd };
  delete env.OMX_STATE_ROOT;
  delete env.OMX_TEAM_STATE_ROOT;
  return env;
}

afterEach(async () => {
  process.exitCode = originalProcessExitCode;
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function waitForQuestionRecordFile(
  questionsDir: string,
  diagnostics: () => string,
  options: { attempts?: number; intervalMs?: number } = {},
): Promise<string> {
  const attempts = options.attempts ?? 250;
  const intervalMs = options.intervalMs ?? 20;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const entries = await readdir(questionsDir);
    const recordFile = entries.find((entry) => entry.endsWith('.json')) || '';
    if (recordFile) return recordFile;
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  assert.fail(`expected question record file, ${diagnostics()}`);
}

async function waitForQuestionRenderer(recordPath: string): Promise<Awaited<ReturnType<typeof readQuestionRecord>>> {
  for (let attempt = 0; attempt < 250; attempt += 1) {
    const record = await readQuestionRecord(recordPath);
    if (record?.renderer) return record;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return readQuestionRecord(recordPath);
}

describe('omx question CLI', () => {
  beforeEach(() => {
    originalProcessExitCode = process.exitCode;
    process.exitCode = undefined;
  });

  for (const phase of ['poll', 'error-commit'] as const) {
    it(`returns the accepted answer when timeout races at ${phase}`, async () => {
      const cwd = await makeRepo();
      const stateModule = new URL('../../question/state.js', import.meta.url).href;
      const cliModule = new URL('../question.js', import.meta.url).href;
      const output = execFileSync(process.execPath, ['--input-type=module', '-e', `
        import fs from 'node:fs/promises';
        import { syncBuiltinESMExports } from 'node:module';
        const read = fs.readFile, remove = fs.rm;
        let state, reads = 0, injected = false, record;
        const answer = async () => {
          injected = true;
          await state.submitQuestionAnswerById(process.cwd(), record.question_id, {
            answer: { kind: 'option', value: 'a', selected_labels: ['A'], selected_values: ['a'] },
          }, { sessionId: 'sess-q', closeQuestionRenderer: () => true });
        };
        fs.readFile = async (...args) => {
          const contents = await read(...args);
          if (String(args[0]).includes(${JSON.stringify(`${sep}questions${sep}`)}) && String(args[0]).endsWith('.json')) {
            const current = JSON.parse(contents);
            if (current.status === 'prompting') {
              record = current; reads += 1;
              if (!injected && ${JSON.stringify(phase)} === 'poll' && reads === 1) await answer();
              await new Promise(r => setTimeout(r, 2));
            }
          }
          return contents;
        };
        fs.rm = async (...args) => {
          const result = await remove(...args);
          if (!injected && ${JSON.stringify(phase)} === 'error-commit' && reads >= 2
            && String(args[0]).endsWith('.submit.lock')) await answer();
          return result;
        };
        syncBuiltinESMExports();
        state = await import(${JSON.stringify(stateModule)});
        const { questionCommand } = await import(${JSON.stringify(cliModule)});
        await questionCommand(['--input', JSON.stringify({
          session_id: 'sess-q', question: 'Pick one', options: [{label:'A',value:'a'}], allow_other: false,
        }), '--json']);
        if (!injected) throw new Error('Race was not exercised');
      `], {
        cwd, encoding: 'utf8',
        env: makeQuestionCliEnv(cwd, { OMX_QUESTION_TEST_RENDERER: 'noop', OMX_QUESTION_WAIT_TIMEOUT_MS: '0' }),
      });
      const payload = JSON.parse(output);
      assert.equal(payload.ok, true);
      assert.equal(payload.answer.value, 'a');
      const events = (await readFile(join(cwd, '.omx/state/question-events.jsonl'), 'utf8'))
        .trim().split('\n').map((line) => JSON.parse(line));
      assert.equal(events.filter((event) => event.type === 'question-answered').length, 1);
      assert.equal(events.some((event) => event.type === 'question-error'), false);
    });
  }

  it('reports a structured failure and keeps an abandoned submit lock when the waiter times out', async () => {
    const cwd = await makeRepo();
    const cliModule = new URL('../question.js', import.meta.url).href;
    const run = spawnSync(process.execPath, ['--input-type=module', '-e', `
      import fs from 'node:fs/promises';
      import { syncBuiltinESMExports } from 'node:module';
      const read = fs.readFile;
      let locked = false;
      fs.readFile = async (...args) => {
        const contents = await read(...args);
        const path = String(args[0]);
        if (!locked && path.includes(${JSON.stringify(`${sep}questions${sep}`)}) && path.endsWith('.json')
          && JSON.parse(contents).status === 'prompting') {
          locked = true;
          await fs.mkdir(path + '.submit.lock');
          await fs.writeFile(path + '.submit.lock/owner', '99999999.0.dead');
          process.env.LOCK_PATH = path + '.submit.lock';
        }
        return contents;
      };
      syncBuiltinESMExports();
      const { questionCommand } = await import(${JSON.stringify(cliModule)});
      await questionCommand(['--input', JSON.stringify({
        session_id: 'sess-q', question: 'Pick one', options: [{label:'A',value:'a'}], allow_other: false,
      }), '--json']);
      process.stderr.write('LOCK=' + process.env.LOCK_PATH + '\\n');
    `], {
      cwd, encoding: 'utf8', timeout: 30_000,
      env: makeQuestionCliEnv(cwd, { OMX_QUESTION_TEST_RENDERER: 'noop', OMX_QUESTION_WAIT_TIMEOUT_MS: '0' }),
    });
    assert.equal(run.status, 1, run.stderr);
    const payload = JSON.parse(run.stdout);
    assert.equal(payload.ok, false);
    assert.equal(payload.error.code, 'question_runtime_failed');
    assert.match(payload.error.message, /question_submit_lock_recovery_required:/);
    const lockPath = /LOCK=(.*)/.exec(run.stderr)?.[1];
    assert.ok(lockPath, run.stderr);
    assert.equal(await readFile(join(lockPath, 'owner'), 'utf8'), '99999999.0.dead');
    const events = (await readFile(join(cwd, '.omx/state/question-events.jsonl'), 'utf8'))
      .trim().split('\n').map((line) => JSON.parse(line));
    assert.equal(events.filter((event) => event.type === 'question-error').length, 1);
  });

  for (const lockAfterExit of ['released', 'replaced'] as const) {
    it(`returns the accepted answer after a normally exiting lock owner leaves its lock ${lockAfterExit}`, async () => {
      const cwd = await makeRepo();
      const stateModule = new URL('../../question/state.js', import.meta.url).href;
      const cliModule = new URL('../question.js', import.meta.url).href;
      const writerCode = `
        import fs from 'node:fs/promises';
        import { syncBuiltinESMExports } from 'node:module';
        const read = fs.readFile;
        fs.readFile = async (...args) => {
          const contents = await read(...args);
          if (String(args[0]) === process.argv[1]) {
            const released = new Promise(resolve => process.once('message', resolve));
            process.send('locked');
            await released;
          }
          return contents;
        };
        syncBuiltinESMExports();
        const { markQuestionAnswered } = await import(${JSON.stringify(stateModule)});
        await markQuestionAnswered(process.argv[1], {
          kind: 'option', value: 'a', selected_labels: ['A'], selected_values: ['a'],
        }, { closeQuestionRenderer: () => true });
        process.disconnect();
      `;
      const output = execFileSync(process.execPath, ['--input-type=module', '-e', `
        import assert from 'node:assert/strict';
        import fs from 'node:fs/promises';
        import { spawn } from 'node:child_process';
        import { once } from 'node:events';
        import { syncBuiltinESMExports } from 'node:module';
        import { join } from 'node:path';
        const read = fs.readFile, remove = fs.rm;
        let reads = 0, recordPath, writer, exercised = false;
        fs.readFile = async (...args) => {
          const contents = await read(...args);
          const path = String(args[0]);
          if (path.includes(${JSON.stringify(`${sep}questions${sep}`)}) && path.endsWith('.json')
            && JSON.parse(contents).status === 'prompting') {
            recordPath = path; reads += 1;
            await new Promise(resolve => setTimeout(resolve, 2));
          }
          if (writer && !exercised && path === join(recordPath + '.submit.lock', 'owner')
            && contents.startsWith(writer.pid + '.')) {
            exercised = true;
            const exited = once(writer, 'exit');
            writer.send('release');
            assert.deepEqual(await exited, [0, null]);
            if (${JSON.stringify(lockAfterExit)} === 'replaced') {
              const lock = recordPath + '.submit.lock';
              await fs.mkdir(lock);
              const token = process.pid + '.replacement';
              await fs.writeFile(lock + '/owner', token);
              setTimeout(async () => {
                assert.equal(await read(lock + '/owner', 'utf8'), token);
                await remove(lock, {recursive:true});
              }, 75);
            }
          }
          return contents;
        };
        fs.rm = async (...args) => {
          const result = await remove(...args);
          if (!writer && reads >= 2 && String(args[0]) === recordPath + '.submit.lock') {
            writer = spawn(process.execPath, ['--input-type=module', '-e', ${JSON.stringify(writerCode)}, recordPath], {
              stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
            });
            assert.deepEqual(await once(writer, 'message'), ['locked', undefined]);
          }
          return result;
        };
        syncBuiltinESMExports();
        const { questionCommand } = await import(${JSON.stringify(cliModule)});
        try {
          await questionCommand(['--input', JSON.stringify({
            session_id: 'sess-q', question: 'Pick one', options: [{label:'A',value:'a'}], allow_other:false,
          }), '--json']);
          assert.equal(exercised, true);
          await assert.rejects(fs.stat(recordPath + '.submit.lock'), {code:'ENOENT'});
        } finally {
          if (writer && writer.exitCode === null) writer.kill('SIGKILL');
        }
      `], {
        cwd, encoding: 'utf8', timeout: 30_000,
        env: makeQuestionCliEnv(cwd, { OMX_QUESTION_TEST_RENDERER: 'noop', OMX_QUESTION_WAIT_TIMEOUT_MS: '0' }),
      });
      const payload = JSON.parse(output);
      assert.equal(payload.ok, true);
      assert.equal(payload.answer.value, 'a');
      const events = (await readFile(join(cwd, '.omx/state/question-events.jsonl'), 'utf8'))
        .trim().split('\n').map((line) => JSON.parse(line));
      assert.equal(events.filter((event) => event.type === 'question-answered').length, 1);
      assert.equal(events.some((event) => event.type === 'question-error'), false);
    });
  }

  it('hard-fails worker contexts before UI launch', async () => {
    const cwd = await makeRepo();
    const result = await new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve) => {
      const child = spawn(process.execPath, [omxBin, 'question', '--input', JSON.stringify({
        question: 'Pick one',
        options: ['A'],
        allow_other: true,
      }), '--json'], {
        cwd,
        env: makeQuestionCliEnv(cwd, { OMX_TEAM_WORKER: 'demo/worker-1', OMX_AUTO_UPDATE: '0' }),
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (chunk) => { stdout += String(chunk); });
      child.stderr.on('data', (chunk) => { stderr += String(chunk); });
      child.on('close', (code) => resolve({ code, stdout, stderr }));
    });

    assert.equal(result.code, 1);
    const parsed = JSON.parse(result.stdout);
    assert.equal(parsed.error.code, 'worker_blocked');
    assert.deepEqual(await readdir(join(cwd, '.omx', 'state', 'sessions', 'sess-q', 'questions')), []);
  });

  it('blocks until an answer is written and returns structured payload', async () => {
    const cwd = await makeRepo();
    const input = JSON.stringify({
      question: 'Pick one',
      options: [{ label: 'A', value: 'a' }, { label: 'B', value: 'b' }],
      allow_other: true,
      source: 'deep-interview',
      type: 'multi-answerable',
      session_id: 'sess-q',
    });

    const child = spawn(process.execPath, [omxBin, 'question', '--input', input, '--json'], {
      cwd,
      env: makeQuestionCliEnv(cwd, { OMX_AUTO_UPDATE: '0', OMX_NOTIFY_FALLBACK: '0', OMX_HOOK_DERIVED_SIGNALS: '0', OMX_QUESTION_TEST_RENDERER: 'noop' }),
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += String(chunk); });
    child.stderr.on('data', (chunk) => { stderr += String(chunk); });
    const closePromise = new Promise<number | null>((resolve) => child.on('close', resolve));

    const questionsDir = join(cwd, '.omx', 'state', 'sessions', 'sess-q', 'questions');
    const recordFile = await waitForQuestionRecordFile(questionsDir, () => `stderr=${stderr}; stdout=${stdout}`);
    const recordPath = join(questionsDir, recordFile);

    let record = null;
    for (let attempt = 0; attempt < 250; attempt += 1) {
      record = await readQuestionRecord(recordPath);
      if (record?.status === 'prompting') break;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }

    assert.equal(record?.status, 'prompting', `expected prompting question record, stderr=${stderr}`);
    await markQuestionAnswered(recordPath, {
      kind: 'other',
      value: 'free text answer',
      selected_labels: ['Other'],
      selected_values: ['free text answer'],
      other_text: 'free text answer',
    });

    const exitCode = await closePromise;
    assert.equal(exitCode, 0, stderr || stdout);
    const payload = JSON.parse(stdout);
    assert.equal(payload.ok, true);
    assert.equal(payload.answer.value, 'free text answer');
    assert.equal(payload.answers[0].answer.value, 'free text answer');
    assert.equal(payload.questions[0].question, 'Pick one');
    assert.equal(payload.prompt.source, 'deep-interview');
    assert.equal(payload.prompt.type, 'multi-answerable');
  });

  it('bridges active autopilot deep-interview questions into waiting-for-user state until answered', async () => {
    const cwd = await makeRepo();
    const sessionDir = join(cwd, '.omx', 'state', 'sessions', 'sess-q');
    const autopilotPath = join(sessionDir, 'autopilot-state.json');
    const stateWrite = spawnSync(process.execPath, [omxBin, 'state', 'write', '--input', JSON.stringify({
      mode: 'autopilot',
      active: true,
      current_phase: 'deep-interview',
      run_outcome: 'continue',
      session_id: 'sess-q',
    }), '--json'], { cwd, env: makeQuestionCliEnv(cwd), encoding: 'utf8' });
    assert.equal(stateWrite.status, 0, stateWrite.stderr || stateWrite.stdout);
    const initialAutopilot = JSON.parse(await readFile(autopilotPath, 'utf8'));
    assert.equal(Object.hasOwn(initialAutopilot, 'mode'), false);
    await writeFile(join(sessionDir, 'deep-interview-state.json'), JSON.stringify({
      mode: 'deep-interview',
      active: true,
      current_phase: 'intent-first',
      session_id: 'sess-q',
    }, null, 2));
    await writeFile(join(sessionDir, 'skill-active-state.json'), JSON.stringify({
      active: true,
      skill: 'autopilot',
      phase: 'deep-interview',
      session_id: 'sess-q',
      active_skills: [{ skill: 'autopilot', phase: 'deep-interview', active: true, session_id: 'sess-q' }],
    }, null, 2));

    const input = JSON.stringify({
      question: 'Which provenance rule?',
      options: [{ label: 'Exact page mapping', value: 'exact-page' }],
      allow_other: false,
      source: 'deep-interview',
      session_id: 'sess-q',
    });

    const child = spawn(process.execPath, [omxBin, 'question', '--input', input, '--json'], {
      cwd,
      env: makeQuestionCliEnv(cwd, {
        OMX_AUTO_UPDATE: '0',
        OMX_NOTIFY_FALLBACK: '0',
        OMX_HOOK_DERIVED_SIGNALS: '0',
        OMX_QUESTION_TEST_RENDERER: 'noop',
      }),
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += String(chunk); });
    child.stderr.on('data', (chunk) => { stderr += String(chunk); });
    const closePromise = new Promise<number | null>((resolve) => child.on('close', resolve));

    const questionsDir = join(sessionDir, 'questions');
    const recordFile = await waitForQuestionRecordFile(questionsDir, () => `stderr=${stderr}; stdout=${stdout}`);
    const recordPath = join(questionsDir, recordFile);

    let record = null;
    for (let attempt = 0; attempt < 250; attempt += 1) {
      record = await readQuestionRecord(recordPath);
      if (record?.status === 'prompting') break;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert.equal(record?.status, 'prompting', `expected prompting question record, stderr=${stderr}`);

    const waitingAutopilot = JSON.parse(await readFile(autopilotPath, 'utf-8')) as {
      current_phase?: string;
      run_outcome?: string;
      lifecycle_outcome?: string;
      state?: { deep_interview_question?: { status?: string; previous_phase?: string } };
    };
    assert.equal(waitingAutopilot.current_phase, 'waiting-for-user');
    assert.equal(waitingAutopilot.run_outcome, 'blocked_on_user');
    assert.equal(waitingAutopilot.lifecycle_outcome, 'askuserQuestion');
    assert.equal(waitingAutopilot.state?.deep_interview_question?.status, 'waiting_for_user');
    assert.equal(waitingAutopilot.state?.deep_interview_question?.previous_phase, 'deep-interview');

    await markQuestionAnswered(recordPath, {
      kind: 'option',
      value: 'exact-page',
      selected_labels: ['Exact page mapping'],
      selected_values: ['exact-page'],
    });

    const exitCode = await closePromise;
    assert.equal(exitCode, 0, stderr || stdout);

    const payload = JSON.parse(stdout);
    assert.equal(payload.ok, true);
    assert.equal(payload.answer.value, 'exact-page');
    assert.equal(payload.answers[0].answer.value, 'exact-page');

    const finalAutopilot = JSON.parse(await readFile(autopilotPath, 'utf-8')) as {
      current_phase?: string;
      run_outcome?: string;
      lifecycle_outcome?: string;
      state?: { deep_interview_question?: { status?: string; question_id?: string; satisfied_at?: string } };
    };
    assert.equal(finalAutopilot.current_phase, 'deep-interview');
    assert.equal(finalAutopilot.run_outcome, 'continue');
    assert.equal(finalAutopilot.lifecycle_outcome, undefined);
    assert.equal(finalAutopilot.state?.deep_interview_question?.status, 'satisfied');
    assert.equal(finalAutopilot.state?.deep_interview_question?.question_id, record?.question_id);
    assert.ok(finalAutopilot.state?.deep_interview_question?.satisfied_at);
  });

  it('infers a missing autopilot mode only for valid session-scoped state', async () => {
    const cwd = await makeRepo();
    const stateDir = join(cwd, '.omx', 'state');
    const state = { active: true, current_phase: 'deep-interview' };
    await writeFile(join(stateDir, 'autopilot-state.json'), JSON.stringify(state));
    const sessionDir = join(stateDir, 'sessions', 'sess-q');
    const sessionPath = join(sessionDir, 'autopilot-state.json');
    const helperModule = new URL('../../question/autopilot-wait.js', import.meta.url).href;
    const runCheck = (sessionId: string | null): boolean => JSON.parse(execFileSync(
      process.execPath,
      ['--input-type=module', '-e', `
        import { canStartAutopilotDeepInterviewQuestion } from ${JSON.stringify(helperModule)};
        console.log(JSON.stringify(await canStartAutopilotDeepInterviewQuestion(process.cwd(), ${JSON.stringify(sessionId)} ?? undefined)));
      `],
      { cwd, env: makeQuestionCliEnv(cwd), encoding: 'utf8' },
    ));

    assert.equal(runCheck(null), false, 'mode-less root state must not supply session identity');
    assert.equal(runCheck('sess-other'), false, 'another session must not fall back to root state');
    assert.equal(runCheck('../outside'), false, 'invalid session identifiers must fail closed');
    await writeFile(sessionPath, JSON.stringify(state));
    assert.equal(runCheck('sess-q'), true);
    for (const mode of [null, '', 'ralph']) {
      await writeFile(sessionPath, JSON.stringify({ ...state, mode }));
      assert.equal(runCheck('sess-q'), false, `explicit mode ${JSON.stringify(mode)} must not be replaced`);
    }
    for (const invalidState of [null, [], 'not-an-object']) {
      await writeFile(sessionPath, JSON.stringify(invalidState));
      assert.equal(runCheck('sess-q'), false);
    }
    await writeFile(sessionPath, JSON.stringify({ ...state, active: false }));
    assert.equal(runCheck('sess-q'), false);
    await writeFile(sessionPath, JSON.stringify({ ...state, current_phase: 'ultragoal' }));
    assert.equal(runCheck('sess-q'), false);
  });

  it('allows the owning spawned deep-interview question after Autopilot records the wait', async () => {
    const cwd = await makeRepo();
    const sessionDir = join(cwd, '.omx', 'state', 'sessions', 'sess-q');
    const questionsDir = join(sessionDir, 'questions');
    const autopilotPath = join(sessionDir, 'autopilot-state.json');
    const obligationId = 'obligation-owner';
    await writeFile(autopilotPath, JSON.stringify({
      mode: 'autopilot',
      active: true,
      current_phase: 'waiting-for-user',
      run_outcome: 'blocked_on_user',
      lifecycle_outcome: 'askuserQuestion',
      session_id: 'sess-q',
      state: {
        deep_interview_question: {
          status: 'waiting_for_user',
          source: 'omx-question',
          obligation_id: obligationId,
          previous_phase: 'deep-interview',
          previous_run_outcome: 'interviewing',
          previous_lifecycle_outcome: 'running',
          requested_at: '2026-04-19T00:00:00.000Z',
        },
      },
    }, null, 2));
    await writeFile(join(sessionDir, 'deep-interview-state.json'), JSON.stringify({
      mode: 'deep-interview',
      active: false,
      current_phase: 'intent-first',
      session_id: 'sess-q',
      question_enforcement: {
        obligation_id: obligationId,
        source: 'omx-question',
        status: 'pending',
        lifecycle_outcome: 'askuserQuestion',
        requested_at: '2026-04-19T00:00:00.000Z',
      },
    }, null, 2));
    await writeFile(join(sessionDir, 'skill-active-state.json'), JSON.stringify({
      active: true,
      skill: 'autopilot',
      phase: 'deep-interview',
      session_id: 'sess-q',
      active_skills: [{ skill: 'autopilot', phase: 'deep-interview', active: true, session_id: 'sess-q' }],
    }, null, 2));

    const input = JSON.stringify({
      question: 'Which filename policy?',
      options: [{ label: 'Lowercase kebab', value: 'kebab' }],
      allow_other: false,
      source: 'deep-interview',
      session_id: 'sess-q',
    });

    const child = spawn(process.execPath, [omxBin, 'question', '--input', input, '--json'], {
      cwd,
      env: makeQuestionCliEnv(cwd, {
        OMX_AUTO_UPDATE: '0',
        OMX_NOTIFY_FALLBACK: '0',
        OMX_HOOK_DERIVED_SIGNALS: '0',
        OMX_QUESTION_TEST_RENDERER: 'noop',
        [AUTOPILOT_DEEP_INTERVIEW_QUESTION_OWNER_ENV]: obligationId,
      }),
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += String(chunk); });
    child.stderr.on('data', (chunk) => { stderr += String(chunk); });
    const closePromise = new Promise<number | null>((resolve) => child.on('close', resolve));

    const recordFile = await waitForQuestionRecordFile(questionsDir, () => `stderr=${stderr}; stdout=${stdout}`);
    const recordPath = join(questionsDir, recordFile);
    let record = null;
    for (let attempt = 0; attempt < 250; attempt += 1) {
      record = await readQuestionRecord(recordPath);
      if (record?.status === 'prompting') break;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert.equal(record?.status, 'prompting', `expected owner question to prompt, stderr=${stderr}; stdout=${stdout}`);

    await markQuestionAnswered(recordPath, {
      kind: 'option',
      value: 'kebab',
      selected_labels: ['Lowercase kebab'],
      selected_values: ['kebab'],
    });

    const exitCode = await closePromise;
    assert.equal(exitCode, 0, stderr || stdout);
    const payload = JSON.parse(stdout);
    assert.equal(payload.ok, true);
    assert.equal(payload.answer.value, 'kebab');

    const finalAutopilot = JSON.parse(await readFile(autopilotPath, 'utf-8')) as {
      current_phase?: string;
      run_outcome?: string;
      lifecycle_outcome?: string;
      state?: { deep_interview_question?: { status?: string; obligation_id?: string; question_id?: string } };
    };
    assert.equal(finalAutopilot.current_phase, 'deep-interview');
    assert.equal(finalAutopilot.run_outcome, 'interviewing');
    assert.equal(finalAutopilot.lifecycle_outcome, 'running');
    assert.equal(finalAutopilot.state?.deep_interview_question?.status, 'satisfied');
    assert.equal(finalAutopilot.state?.deep_interview_question?.obligation_id, obligationId);
    assert.equal(finalAutopilot.state?.deep_interview_question?.question_id, record?.question_id);
  });

  it('omits legacy prompt and answer projections for batch payloads', async () => {
    const cwd = await makeRepo();
    const input = JSON.stringify({
      header: 'Batch prompt',
      questions: [
        { id: 'first', question: 'First?', options: [{ label: 'A', value: 'a' }, { label: 'B', value: 'b' }], allow_other: false },
        { id: 'second', question: 'Second?', options: [{ label: 'C', value: 'c' }, { label: 'D', value: 'd' }], allow_other: false },
      ],
      session_id: 'sess-q',
    });

    const child = spawn(process.execPath, [omxBin, 'question', '--input', input, '--json'], {
      cwd,
      env: makeQuestionCliEnv(cwd, { OMX_AUTO_UPDATE: '0', OMX_NOTIFY_FALLBACK: '0', OMX_HOOK_DERIVED_SIGNALS: '0', OMX_QUESTION_TEST_RENDERER: 'noop' }),
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += String(chunk); });
    child.stderr.on('data', (chunk) => { stderr += String(chunk); });
    const closePromise = new Promise<number | null>((resolve) => child.on('close', resolve));

    const questionsDir = join(cwd, '.omx', 'state', 'sessions', 'sess-q', 'questions');
    const recordFile = await waitForQuestionRecordFile(questionsDir, () => `stderr=${stderr}; stdout=${stdout}`);
    const recordPath = join(questionsDir, recordFile);

    let record = null;
    for (let attempt = 0; attempt < 250; attempt += 1) {
      record = await readQuestionRecord(recordPath);
      if (record?.status === 'prompting') break;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }

    assert.equal(record?.status, 'prompting', `expected prompting batch question record, stderr=${stderr}`);
    await markQuestionAnswered(recordPath, [
      { question_id: 'first', index: 0, answer: { kind: 'option', value: 'a', selected_labels: ['A'], selected_values: ['a'] } },
      { question_id: 'second', index: 1, answer: { kind: 'option', value: 'd', selected_labels: ['D'], selected_values: ['d'] } },
    ]);

    const exitCode = await closePromise;
    assert.equal(exitCode, 0, stderr || stdout);
    const payload = JSON.parse(stdout);
    assert.equal(payload.ok, true);
    assert.deepEqual(payload.answers.map((entry: any) => entry.answer.value), ['a', 'd']);
    assert.equal(Object.prototype.hasOwnProperty.call(payload, 'answer'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(payload, 'prompt'), false);
  });

  it('fails closed when tmux reports a split pane that does not actually exist', async () => {
    const cwd = await makeRepo();
    const fakeBinDir = join(cwd, 'fake-bin');
    await mkdir(fakeBinDir, { recursive: true });
    await writeFile(join(fakeBinDir, 'tmux'), `#!/bin/sh
printf '%s\\n' "$*" >> "${join(cwd, 'tmux.log')}"
case "$1" in
  split-window)
    printf '%%5\\n'
    ;;
  list-panes)
    if [ "$2" = "-t" ] && [ "$3" = "%5" ]; then
      echo "can't find pane: %5" >&2
      exit 1
    fi
    printf '%%0\\t1\\n%%2\\t0\\n'
    ;;
  display-message)
    for format do :; done
    case "$format" in
      '#{session_attached}') printf '1\n' ;;
      '#{pane_width}') printf '80\n' ;;
      '#{pane_height}') printf '40\n' ;;
      '#{session_id}'|'#{window_id}') printf '\n' ;;
      *) printf '%%0\n' ;;
    esac
    ;;
esac
`, { mode: 0o755 });

    const input = JSON.stringify({
      question: 'Pick one',
      options: [{ label: 'A', value: 'a' }],
      allow_other: true,
      session_id: 'sess-q',
    });

    const result = await new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve) => {
      const child = spawn(process.execPath, [omxBin, 'question', '--input', input, '--json'], {
        cwd,
        env: makeQuestionCliEnv(cwd, {
          PATH: `${fakeBinDir}:${process.env.PATH || ''}`,
          TMUX: '/tmp/fake',
          TMUX_PANE: '%0',
          OMX_QUESTION_RETURN_PANE: '',
          OMX_LEADER_PANE_ID: '',
          OMX_AUTO_UPDATE: '0',
          OMX_NOTIFY_FALLBACK: '0',
          OMX_HOOK_DERIVED_SIGNALS: '0',
        }),
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (chunk) => { stdout += String(chunk); });
      child.stderr.on('data', (chunk) => { stderr += String(chunk); });
      child.on('close', (code) => resolve({ code, stdout, stderr }));
    });

    assert.equal(result.code, 1);
    const payload = JSON.parse(result.stdout);
    assert.equal(payload.ok, false);
    assert.equal(payload.error.code, 'question_runtime_failed');
    assert.match(payload.error.message, /pane %5 disappeared immediately after launch/i);

    const entries = await readdir(join(cwd, '.omx', 'state', 'sessions', 'sess-q', 'questions'));
    assert.equal(entries.length, 1);
    const recordPath = join(cwd, '.omx', 'state', 'sessions', 'sess-q', 'questions', entries[0]!);
    const record = JSON.parse(await readFile(recordPath, 'utf-8')) as { status: string; error?: { code?: string; message?: string } };
    assert.equal(record.status, 'error');
    assert.equal(record.error?.code, 'question_runtime_failed');
    assert.match(record.error?.message || '', /pane %5 disappeared immediately after launch/i);
  });

  it('fails instead of hanging when a renderer pane dies after prompting starts', async () => {
    const cwd = await makeRepo();
    const fakeBinDir = join(cwd, 'fake-bin');
    const tmuxLogPath = join(cwd, 'tmux.log');
    const countPath = join(cwd, 'list-panes-count');
    await mkdir(fakeBinDir, { recursive: true });
    await writeFile(join(fakeBinDir, 'tmux'), `#!/bin/sh
printf '%s\n' "$*" >> "${tmuxLogPath}"
case "$1" in
  display-message)
    for format do :; done
    case "$format" in
      '#{session_attached}') printf '1\n' ;;
      '#{pane_width}') printf '80\n' ;;
      '#{pane_height}') printf '40\n' ;;
      '#{session_id}'|'#{window_id}') printf '\n' ;;
      *) printf '1\n' ;;
    esac
    ;;
  split-window)
    printf '%%45\n'
    ;;
  list-panes)
    if [ "$2" = "-a" ]; then
      printf '%%0\\t999\\t0\\n%%45\\t998\\t0\\n'
      exit 0
    fi
    count=0
    if [ -f "${countPath}" ]; then count=$(cat "${countPath}"); fi
    count=$((count + 1))
    printf '%s' "$count" > "${countPath}"
    if [ "$count" = "1" ]; then
      printf '0\t%%45\n'
      exit 0
    fi
    echo "can't find pane: %45" >&2
    exit 1
    ;;
esac
`, { mode: 0o755 });

    const input = JSON.stringify({
      question: 'Pick one',
      options: [{ label: 'A', value: 'a' }],
      allow_other: true,
      session_id: 'sess-q',
    });

    const result = await new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve) => {
      const child = spawn(process.execPath, [omxBin, 'question', '--input', input, '--json'], {
        cwd,
        env: makeQuestionCliEnv(cwd, {
          PATH: `${fakeBinDir}:${process.env.PATH || ''}`,
          TMUX: '/tmp/fake',
          TMUX_PANE: '%0',
          OMX_QUESTION_RETURN_PANE: '',
          OMX_LEADER_PANE_ID: '',
          OMX_AUTO_UPDATE: '0',
          OMX_NOTIFY_FALLBACK: '0',
          OMX_HOOK_DERIVED_SIGNALS: '0',
          OMX_QUESTION_WAIT_TIMEOUT_MS: '5000',
        }),
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (chunk) => { stdout += String(chunk); });
      child.stderr.on('data', (chunk) => { stderr += String(chunk); });
      child.on('close', (code) => resolve({ code, stdout, stderr }));
    });

    assert.equal(result.code, 1);
    const payload = JSON.parse(result.stdout);
    assert.equal(payload.ok, false);
    assert.equal(payload.error.code, 'question_runtime_failed');
    assert.match(payload.error.message, /renderer tmux-pane %45 exited before answering/i);

    const entries = await readdir(join(cwd, '.omx', 'state', 'sessions', 'sess-q', 'questions'));
    assert.equal(entries.length, 1);
    const recordPath = join(cwd, '.omx', 'state', 'sessions', 'sess-q', 'questions', entries[0]!);
    const record = JSON.parse(await readFile(recordPath, 'utf-8')) as { status: string; error?: { code?: string; message?: string } };
    assert.equal(record.status, 'error');
    assert.equal(record.error?.code, 'question_runtime_failed');
    assert.match(record.error?.message || '', /exited before answering/i);
  });

  it('times out unanswered test renderers instead of waiting forever', async () => {
    const cwd = await makeRepo();
    const input = JSON.stringify({
      question: 'Pick one',
      options: [{ label: 'A', value: 'a' }],
      allow_other: true,
      session_id: 'sess-q',
    });

    const result = await new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve) => {
      const child = spawn(process.execPath, [omxBin, 'question', '--input', input, '--json'], {
        cwd,
        env: makeQuestionCliEnv(cwd, {
          OMX_AUTO_UPDATE: '0',
          OMX_NOTIFY_FALLBACK: '0',
          OMX_HOOK_DERIVED_SIGNALS: '0',
          OMX_QUESTION_TEST_RENDERER: 'noop',
          OMX_QUESTION_WAIT_TIMEOUT_MS: '50',
        }),
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (chunk) => { stdout += String(chunk); });
      child.stderr.on('data', (chunk) => { stderr += String(chunk); });
      child.on('close', (code) => resolve({ code, stdout, stderr }));
    });

    assert.equal(result.code, 1);
    const payload = JSON.parse(result.stdout);
    assert.equal(payload.ok, false);
    assert.equal(payload.error.code, 'question_runtime_failed');
    assert.match(payload.error.message, /Timed out waiting for question answer after 50ms/i);
  });

  it('fails closed outside an attached tmux pane without creating a detached session', async () => {
    const cwd = await makeRepo();
    const fakeBinDir = join(cwd, 'fake-bin');
    const tmuxLogPath = join(cwd, 'tmux.log');
    await mkdir(fakeBinDir, { recursive: true });
    await writeFile(join(fakeBinDir, 'tmux'), `#!/bin/sh
printf '%s\\n' "$*" >> "${tmuxLogPath}"
exit 0
`, { mode: 0o755 });

    const input = JSON.stringify({
      question: 'Pick one',
      options: [{ label: 'A', value: 'a' }],
      allow_other: true,
      session_id: 'sess-q',
    });

    const childEnv: NodeJS.ProcessEnv = makeQuestionCliEnv(cwd, {
      PATH: `${fakeBinDir}:${process.env.PATH || ''}`,
      OMX_AUTO_UPDATE: '0',
      OMX_NOTIFY_FALLBACK: '0',
      OMX_HOOK_DERIVED_SIGNALS: '0',
    });
    delete childEnv.TMUX;
    delete childEnv.TMUX_PANE;
    delete childEnv.OMX_QUESTION_RETURN_PANE;
    delete childEnv.OMX_LEADER_PANE_ID;
    delete childEnv.OMX_QUESTION_TEST_RENDERER;

    const result = await new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve) => {
      const child = spawn(process.execPath, [omxBin, 'question', '--input', input, '--json'], {
        cwd,
        env: childEnv,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (chunk) => { stdout += String(chunk); });
      child.stderr.on('data', (chunk) => { stderr += String(chunk); });
      child.on('close', (code) => resolve({ code, stdout, stderr }));
    });

    assert.equal(result.code, 1);
    const payload = JSON.parse(result.stdout);
    assert.equal(payload.ok, false);
    assert.equal(payload.error.code, 'question_runtime_failed');
    assert.match(payload.error.message, /visible renderer/i);
    assert.match(payload.error.message, /attached tmux pane/i);
    assert.match(payload.error.message, /Run omx question from inside tmux/i);
    assert.doesNotMatch(payload.error.message, /tmux is unavailable/i);

    const entries = await readdir(join(cwd, '.omx', 'state', 'sessions', 'sess-q', 'questions'));
    assert.equal(entries.length, 1);
    const recordPath = join(cwd, '.omx', 'state', 'sessions', 'sess-q', 'questions', entries[0]!);
    const record = JSON.parse(await readFile(recordPath, 'utf-8')) as { status: string; error?: { code?: string; message?: string } };
    assert.equal(record.status, 'error');
    assert.equal(record.error?.code, 'question_runtime_failed');
    assert.match(record.error?.message || '', /visible renderer/i);
    assert.match(record.error?.message || '', /attached tmux pane/i);
    assert.doesNotMatch(record.error?.message || '', /tmux is unavailable/i);

    let tmuxLog = '';
    try {
      tmuxLog = await readFile(tmuxLogPath, 'utf-8');
    } catch {}
    assert.doesNotMatch(tmuxLog, /new-session/);
  });

  it('fails closed inside a detached tmux session with no attached client', async () => {
    const cwd = await makeRepo();
    const fakeBinDir = join(cwd, 'fake-bin');
    const tmuxLogPath = join(cwd, 'tmux.log');
    await mkdir(fakeBinDir, { recursive: true });
    await writeFile(join(fakeBinDir, 'tmux'), `#!/bin/sh
printf '%s\n' "$*" >> "${tmuxLogPath}"
case "$1" in
  display-message)
    printf '0\n'
    ;;
  split-window)
    printf '%%5\n'
    ;;
esac
exit 0
`, { mode: 0o755 });

    const input = JSON.stringify({
      question: 'Pick one',
      options: [{ label: 'A', value: 'a' }],
      allow_other: true,
      session_id: 'sess-q',
    });

    const result = await new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve) => {
      const child = spawn(process.execPath, [omxBin, 'question', '--input', input, '--json'], {
        cwd,
        env: makeQuestionCliEnv(cwd, {
          PATH: `${fakeBinDir}:${process.env.PATH || ''}`,
          TMUX: '/tmp/fake',
          TMUX_PANE: '%0',
          OMX_QUESTION_RETURN_PANE: '',
          OMX_LEADER_PANE_ID: '',
          OMX_AUTO_UPDATE: '0',
          OMX_NOTIFY_FALLBACK: '0',
          OMX_HOOK_DERIVED_SIGNALS: '0',
        }),
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (chunk) => { stdout += String(chunk); });
      child.stderr.on('data', (chunk) => { stderr += String(chunk); });
      child.on('close', (code) => resolve({ code, stdout, stderr }));
    });

    assert.equal(result.code, 1);
    const payload = JSON.parse(result.stdout);
    assert.equal(payload.ok, false);
    assert.equal(payload.error.code, 'question_runtime_failed');
    assert.match(payload.error.message, /visible renderer/i);
    assert.match(payload.error.message, /no attached client/i);
    assert.match(payload.error.message, /attached tmux pane/i);

    const entries = await readdir(join(cwd, '.omx', 'state', 'sessions', 'sess-q', 'questions'));
    assert.equal(entries.length, 1);
    const recordPath = join(cwd, '.omx', 'state', 'sessions', 'sess-q', 'questions', entries[0]!);
    const record = JSON.parse(await readFile(recordPath, 'utf-8')) as { status: string; error?: { code?: string; message?: string } };
    assert.equal(record.status, 'error');
    assert.equal(record.error?.code, 'question_runtime_failed');
    assert.match(record.error?.message || '', /no attached client/i);

    const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
    assert.match(tmuxLog, /display-message -p -t %0 #\{session_attached\}/);
    assert.doesNotMatch(tmuxLog, /split-window/);
    assert.doesNotMatch(tmuxLog, /new-session/);
  });

  it('reports tmux access denial instead of misclassifying the session as detached', async () => {
    const cwd = await makeRepo();
    const fakeBinDir = join(cwd, 'fake-bin');
    await mkdir(fakeBinDir, { recursive: true });
    await writeFile(join(fakeBinDir, 'tmux'), `#!/bin/sh
if [ "$1" = "display-message" ]; then
  printf '%s\n' 'error connecting to /private/tmp/tmux-501/default (Operation not permitted)' >&2
  exit 1
fi
exit 0
`, { mode: 0o755 });

    const input = JSON.stringify({
      question: 'Pick one',
      options: [{ label: 'A', value: 'a' }],
      allow_other: true,
      session_id: 'sess-q',
    });

    const result = await new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve) => {
      const child = spawn(process.execPath, [omxBin, 'question', '--input', input, '--json'], {
        cwd,
        env: makeQuestionCliEnv(cwd, {
          PATH: `${fakeBinDir}:${process.env.PATH || ''}`,
          TMUX: '/private/tmp/tmux-501/default,3190,44',
          TMUX_PANE: '%162',
          OMX_QUESTION_RETURN_PANE: '',
          OMX_LEADER_PANE_ID: '',
          OMX_AUTO_UPDATE: '0',
          OMX_NOTIFY_FALLBACK: '0',
          OMX_HOOK_DERIVED_SIGNALS: '0',
        }),
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (chunk) => { stdout += String(chunk); });
      child.stderr.on('data', (chunk) => { stderr += String(chunk); });
      child.on('close', (code) => resolve({ code, stdout, stderr }));
    });

    assert.equal(result.code, 1);
    const payload = JSON.parse(result.stdout);
    assert.equal(payload.ok, false);
    assert.equal(payload.error.code, 'question_tmux_access_denied');
    assert.match(payload.error.message, /tmux access was denied/i);
    assert.match(payload.error.message, /Operation not permitted/i);
    assert.doesNotMatch(payload.error.message, /no attached client/i);

    const entries = await readdir(join(cwd, '.omx', 'state', 'sessions', 'sess-q', 'questions'));
    assert.equal(entries.length, 1);
    const recordPath = join(cwd, '.omx', 'state', 'sessions', 'sess-q', 'questions', entries[0]!);
    const record = JSON.parse(await readFile(recordPath, 'utf-8')) as { status: string; error?: { code?: string; message?: string } };
    assert.equal(record.status, 'error');
    assert.equal(record.error?.code, 'question_tmux_access_denied');
    assert.doesNotMatch(record.error?.message || '', /no attached client/i);
  });

  it('fails closed on a two-window pane ownership conflict without placing the UI or recording the wrong return target (#4987)', async () => {
    const cwd = await makeRepo();
    const fakeBinDir = join(cwd, 'fake-bin');
    const tmuxLogPath = join(cwd, 'tmux.log');
    await mkdir(fakeBinDir, { recursive: true });
    await writeFile(join(fakeBinDir, 'tmux'), `#!/bin/sh
printf '%s\\n' "$*" >> "${tmuxLogPath}"
case "$1" in
  display-message)
    case "$*" in
      *pane_height*) printf '40\\n' ;;
      *pane_width*) printf '80\\n' ;;
      *) printf '1\\n' ;;
    esac
    ;;
  split-window|new-window)
    printf '%%99\\n'
    ;;
  list-panes)
    if [ "$2" = "-a" ]; then
      printf '%%10\\t101\\t0\\n%%20\\t202\\t0\\n'
    else
      printf '0\\t%%99\\n'
    fi
    ;;
esac
`, { mode: 0o755 });
    await writeFile(join(cwd, '.omx', 'state', 'session.json'), JSON.stringify({
      session_id: 'sess-q',
      cwd,
      tmux_pane_id: '%20',
    }));
    await writeFile(join(cwd, '.omx', 'state', 'sessions', 'sess-q', 'deep-interview-state.json'), JSON.stringify({
      active: true,
      mode: 'deep-interview',
      current_phase: 'intent-first',
      session_id: 'sess-q',
      tmux_pane_id: '%20',
    }));

    const input = JSON.stringify({
      question: 'Pick one',
      options: [{ label: 'A', value: 'a' }],
      allow_other: false,
      session_id: 'sess-q',
    });
    const childEnv: NodeJS.ProcessEnv = makeQuestionCliEnv(cwd, {
      PATH: `${fakeBinDir}:${process.env.PATH || ''}`,
      TMUX: '/tmp/fake',
      TMUX_PANE: '%10',
      OMX_QUESTION_RETURN_PANE: '%10',
      OMX_QUESTION_WAIT_TIMEOUT_MS: '0',
      OMX_AUTO_UPDATE: '0',
      OMX_NOTIFY_FALLBACK: '0',
      OMX_HOOK_DERIVED_SIGNALS: '0',
    });
    delete childEnv.OMX_LEADER_PANE_ID;
    delete childEnv.OMX_QUESTION_TEST_RENDERER;

    const result = await new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve) => {
      const child = spawn(process.execPath, [omxBin, 'question', '--input', input, '--json'], {
        cwd,
        env: childEnv,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (chunk) => { stdout += String(chunk); });
      child.stderr.on('data', (chunk) => { stderr += String(chunk); });
      child.on('close', (code) => resolve({ code, stdout, stderr }));
    });

    assert.equal(result.code, 1, `stdout=${result.stdout}; stderr=${result.stderr}`);
    const payload = JSON.parse(result.stdout);
    assert.equal(payload.ok, false);
    assert.equal(payload.error.code, 'question_pane_ownership_conflict');
    assert.match(payload.error.message, /%10/);
    assert.match(payload.error.message, /%20/);
    assert.match(payload.error.message, /another tmux window/i);

    const tmuxLog = await readFile(tmuxLogPath, 'utf-8').catch(() => '');
    assert.doesNotMatch(tmuxLog, /split-window|new-window/);
    assert.doesNotMatch(tmuxLog, /send-keys/);

    const entries = await readdir(join(cwd, '.omx', 'state', 'sessions', 'sess-q', 'questions'));
    assert.equal(entries.length, 1);
    const record = await readQuestionRecord(join(cwd, '.omx', 'state', 'sessions', 'sess-q', 'questions', entries[0]!));
    assert.equal(record?.status, 'error');
    assert.equal(record?.error?.code, 'question_pane_ownership_conflict');
    assert.equal(record?.renderer, undefined);
  });

  it('does not send an answer to a shared Main/Side return pane', async () => {
    const cwd = await makeRepo();
    const fakeBinDir = join(cwd, 'fake-bin');
    const tmuxLogPath = join(cwd, 'tmux.log');
    await mkdir(fakeBinDir, { recursive: true });
    await writeFile(join(fakeBinDir, 'tmux'), `#!/bin/sh
printf '%s\n' "$*" >> "${tmuxLogPath}"
case "$1" in
  display-message)
    printf '40\n'
    ;;
  split-window)
    printf '%%45\n'
    ;;
  list-panes)
    printf '0	%%45\n'
    ;;
esac
`, { mode: 0o755 });

    const input = JSON.stringify({
      question: 'Pick one',
      options: [{ label: 'A', value: 'a' }],
      allow_other: true,
      session_id: 'sess-q',
    });

    const childEnv: NodeJS.ProcessEnv = makeQuestionCliEnv(cwd, {
      PATH: `${fakeBinDir}:${process.env.PATH || ''}`,
      OMX_QUESTION_RETURN_PANE: '%44',
      OMX_AUTO_UPDATE: '0',
      OMX_NOTIFY_FALLBACK: '0',
      OMX_HOOK_DERIVED_SIGNALS: '0',
    });
    delete childEnv.TMUX;
    delete childEnv.TMUX_PANE;
    delete childEnv.OMX_LEADER_PANE_ID;
    delete childEnv.OMX_QUESTION_TEST_RENDERER;

    const child = spawn(process.execPath, [omxBin, 'question', '--input', input, '--json'], {
      cwd,
      env: childEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += String(chunk); });
    child.stderr.on('data', (chunk) => { stderr += String(chunk); });
    const closePromise = new Promise<number | null>((resolve) => child.on('close', resolve));

    const questionsDir = join(cwd, '.omx', 'state', 'sessions', 'sess-q', 'questions');
    const recordFile = await waitForQuestionRecordFile(questionsDir, () => `stderr=${stderr}; stdout=${stdout}`);
    const recordPath = join(questionsDir, recordFile);

    const record = await waitForQuestionRenderer(recordPath);
    assert.equal(record?.renderer?.renderer, 'tmux-pane');
    assert.equal(record?.renderer?.target, '%45');
    assert.equal(record?.renderer?.return_target, '%44');

    // Main and Side composers share this pane ID, so it cannot identify which
    // conversation would receive a send-keys submission.
    const tmuxLogBeforeAnswer = await readFile(tmuxLogPath, 'utf-8');
    const answer = spawnSync(process.execPath, [
      omxBin,
      'question',
      '--answer-question-id',
      record.question_id,
      '--session-id',
      'sess-q',
      '--answer',
      JSON.stringify({ answer: { kind: 'option', value: 'a', selected_labels: ['A'], selected_values: ['a'] } }),
      '--json',
    ], { cwd, env: childEnv, encoding: 'utf-8' });
    assert.equal(answer.status, 0, answer.stderr || answer.stdout);
    const answerPayload = JSON.parse(answer.stdout);
    assert.equal(answerPayload.ok, true);
    assert.equal(answerPayload.answers.length, 1);
    assert.equal(answerPayload.answers[0].answer.value, 'a');

    const exitCode = await closePromise;
    assert.equal(exitCode, 0, stderr || stdout);
    const payload = JSON.parse(stdout);
    assert.equal(payload.ok, true);
    assert.equal(payload.answer.value, 'a');
    assert.equal(payload.answers.length, 1);
    assert.equal(payload.answers[0].answer.value, 'a');
    const persisted = await readQuestionRecord(recordPath);
    assert.deepEqual(persisted?.answers, payload.answers);
    const events = await readQuestionEvents(cwd);
    assert.equal(events.filter((event) => event.type === 'question-answered').length, 1);

    const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
    assert.match(tmuxLog, /split-window -v -l 18 -t %44 -P -F #\{pane_id\}/);
    assert.doesNotMatch(tmuxLog, /new-session/);
    const answerCommands = tmuxLog.slice(tmuxLogBeforeAnswer.length);
    assert.doesNotMatch(answerCommands, /send-keys.*%44|Enter|\[omx question answered\]/);
  });

  it('runs inline in interactive Windows non-attached sessions instead of hard-failing on missing TMUX', async () => {
    const cwd = await makeRepo();
    const originalPlatformDescriptor = Object.getOwnPropertyDescriptor(process, 'platform');
    const originalStdinIsTTY = process.stdin.isTTY;
    const originalStdoutIsTTY = process.stdout.isTTY;
    const originalSetRawMode = process.stdin.setRawMode;
    const originalResume = process.stdin.resume;
    const originalPause = process.stdin.pause;
    const originalWrite = process.stdout.write.bind(process.stdout);
    const originalStderrWrite = process.stderr.write.bind(process.stderr);
    const originalCwd = process.cwd();
    const originalTmux = process.env.TMUX;
    const originalTmuxPane = process.env.TMUX_PANE;
    const originalQuestionReturnPane = process.env.OMX_QUESTION_RETURN_PANE;
    const originalLeaderPaneId = process.env.OMX_LEADER_PANE_ID;
    const originalOmxRoot = process.env.OMX_ROOT;
    const originalOmxStateRoot = process.env.OMX_STATE_ROOT;
    const originalOmxTeamStateRoot = process.env.OMX_TEAM_STATE_ROOT;
    const writes: string[] = [];
    const stderrWrites: string[] = [];

    Object.defineProperty(process, 'platform', { value: 'win32' });
    Object.defineProperty(process.stdin, 'isTTY', { value: true, configurable: true });
    Object.defineProperty(process.stdout, 'isTTY', { value: true, configurable: true });
    delete process.env.TMUX;
    delete process.env.TMUX_PANE;
    delete process.env.OMX_QUESTION_RETURN_PANE;
    delete process.env.OMX_LEADER_PANE_ID;
    process.env.OMX_ROOT = cwd;
    delete process.env.OMX_STATE_ROOT;
    delete process.env.OMX_TEAM_STATE_ROOT;
    process.stdin.setRawMode = ((_: boolean) => process.stdin) as unknown as typeof process.stdin.setRawMode;
    process.stdin.resume = (() => process.stdin) as unknown as typeof process.stdin.resume;
    process.stdin.pause = (() => process.stdin) as unknown as typeof process.stdin.pause;
    process.stdout.write = ((chunk: string | Uint8Array) => {
      writes.push(String(chunk));
      return true;
    }) as typeof process.stdout.write;
    process.stderr.write = ((chunk: string | Uint8Array) => {
      stderrWrites.push(String(chunk));
      return true;
    }) as typeof process.stderr.write;
    process.chdir(cwd);

    try {
      const runPromise = questionCommand([
        '--input',
        JSON.stringify({
          question: 'Pick one',
          options: [{ label: 'A', value: 'a' }],
          allow_other: false,
          session_id: 'sess-q',
        }),
        '--json',
      ]);

      const waitForInlineFrame = async (pattern: RegExp, label: string) => {
        for (let attempt = 0; attempt < 200; attempt += 1) {
          if (pattern.test(stderrWrites.join(''))) return;
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
        throw new Error(`Timed out waiting for ${label}; stderr=${stderrWrites.join('')}`);
      };

      await waitForInlineFrame(/↑↓ move · Enter select/, 'single-question answering frame');
      process.stdin.emit('keypress', '', { name: 'enter' });

      await runPromise;
      const joined = writes.join('');
      const stderrJoined = stderrWrites.join('');
      const payload = JSON.parse(joined);
      assert.equal(payload.ok, true);
      assert.equal(payload.answer.value, 'a');
      assert.doesNotMatch(joined, /↑↓ move · Enter select/);
      assert.match(stderrJoined, /↑↓ move · Enter select/);

      const entries = await readdir(join(cwd, '.omx', 'state', 'sessions', 'sess-q', 'questions'));
      assert.equal(entries.length, 1);
      const record = await readQuestionRecord(join(cwd, '.omx', 'state', 'sessions', 'sess-q', 'questions', entries[0]!));
      assert.equal(record?.status, 'answered');
      assert.equal(record?.renderer?.renderer, 'inline-tty');
    } finally {
      if (originalPlatformDescriptor) Object.defineProperty(process, 'platform', originalPlatformDescriptor);
      Object.defineProperty(process.stdin, 'isTTY', { value: originalStdinIsTTY, configurable: true });
      Object.defineProperty(process.stdout, 'isTTY', { value: originalStdoutIsTTY, configurable: true });
      process.stdin.setRawMode = originalSetRawMode;
      process.stdin.resume = originalResume;
      process.stdin.pause = originalPause;
      process.stdout.write = originalWrite as typeof process.stdout.write;
      process.stderr.write = originalStderrWrite as typeof process.stderr.write;
      process.chdir(originalCwd);
      if (typeof originalTmux === 'string') process.env.TMUX = originalTmux;
      else delete process.env.TMUX;
      if (typeof originalTmuxPane === 'string') process.env.TMUX_PANE = originalTmuxPane;
      else delete process.env.TMUX_PANE;
      if (typeof originalQuestionReturnPane === 'string') process.env.OMX_QUESTION_RETURN_PANE = originalQuestionReturnPane;
      else delete process.env.OMX_QUESTION_RETURN_PANE;
      if (typeof originalLeaderPaneId === 'string') process.env.OMX_LEADER_PANE_ID = originalLeaderPaneId;
      else delete process.env.OMX_LEADER_PANE_ID;
      if (typeof originalOmxRoot === 'string') process.env.OMX_ROOT = originalOmxRoot;
      else delete process.env.OMX_ROOT;
      if (typeof originalOmxStateRoot === 'string') process.env.OMX_STATE_ROOT = originalOmxStateRoot;
      else delete process.env.OMX_STATE_ROOT;
      if (typeof originalOmxTeamStateRoot === 'string') process.env.OMX_TEAM_STATE_ROOT = originalOmxTeamStateRoot;
      else delete process.env.OMX_TEAM_STATE_ROOT;
    }
  });

  it('exits with exit code 1 and clear error when stdin is closed in --ui mode', async () => {
    const cwd = await makeRepo();
    const questionsDir = join(cwd, '.omx', 'state', 'sessions', 'sess-q', 'questions');
    const recordPath = join(questionsDir, 'question-test.json');
    const record = {
      kind: 'omx.question/v1',
      question_id: 'test-q',
      session_id: 'sess-q',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      status: 'prompting',
      question: 'Pick one',
      options: [{ label: 'A', value: 'a' }, { label: 'B', value: 'b' }],
      allow_other: false,
      multi_select: false,
      type: 'single-answerable',
    };
    await writeFile(recordPath, JSON.stringify(record, null, 2));

    const result = await new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve) => {
      const child = spawn(process.execPath, [omxBin, 'question', '--ui', '--state-path', recordPath], {
        cwd,
        env: makeQuestionCliEnv(cwd, { OMX_AUTO_UPDATE: '0', OMX_QUESTION_RETURN_PANE: '%999' }),
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (chunk) => { stdout += String(chunk); });
      child.stderr.on('data', (chunk) => { stderr += String(chunk); });
      child.on('close', (code) => resolve({ code, stdout, stderr }));
    });

    assert.equal(result.code, 1, `Expected exit code 1, got ${result.code}. stderr=${result.stderr}; stdout=${result.stdout}`);
    assert.match(result.stderr, /Standard input closed/, `Expected error message about closed stdin. stderr=${result.stderr}`);
  });

});
