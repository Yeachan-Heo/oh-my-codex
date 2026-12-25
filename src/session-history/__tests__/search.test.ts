import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseSinceSpec, searchSessionHistory } from '../search.js';

async function writeRollout(
  codexHomeDir: string,
  isoDate: string,
  fileName: string,
  lines: Array<Record<string, unknown>>,
): Promise<string> {
  const [year, month, day] = isoDate.slice(0, 10).split('-');
  const dir = join(codexHomeDir, 'sessions', year, month, day);
  await mkdir(dir, { recursive: true });
  const path = join(dir, fileName);
  await writeFile(path, `${lines.map((line) => JSON.stringify(line)).join('\n')}\n`, 'utf-8');
  return path;
}

describe('parseSinceSpec', () => {
  it('parses duration and date forms', () => {
    const now = Date.parse('2026-03-10T12:00:00.000Z');
    assert.equal(parseSinceSpec('24h', now), now - 24 * 3_600_000);
    assert.equal(parseSinceSpec('2026-03-09', now), Date.parse('2026-03-09'));
  });
});

describe('searchSessionHistory', () => {
  describe('mirrored messages', () => {
    let codexHomeDir: string;
    beforeEach(async () => { codexHomeDir = await mkdtemp(join(tmpdir(), 'omx-session-search-')); });
    afterEach(() => rm(codexHomeDir, { recursive: true, force: true }));

    const event = (message: string, images: string[] = []) => ({
      type: 'event_msg', payload: { type: 'user_message', message, images },
    });
    const response = (text: string, images: string[] = []) => ({
      type: 'response_item', payload: { type: 'message', role: 'user', content: [
        { type: 'input_text', text },
        ...images.map(image_url => ({ type: 'input_image', image_url })),
      ] },
    });
    const meta = { type: 'session_meta', payload: { id: 'mirrors' } };

    for (const eventFirst of [false, true]) {
      it(`keeps the first matching line with ${eventFirst ? 'events' : 'responses'} first`, async () => {
        const messages = ['plugin sort first', 'plugin sort second'];
        await writeRollout(codexHomeDir, '2026-03-10', 'rollout-mirrors.jsonl', [
          meta, ...messages.flatMap(text => eventFirst ? [event(text), response(text)] : [response(text), event(text)]),
        ]);

        const report = await searchSessionHistory({ codexHomeDir, query: 'plugin sort', limit: 2 });
        assert.equal(report.matched_sessions, 1);
        assert.deepEqual(report.results.map(hit => hit.line_number), [2, 4]);
        const source = eventFirst ? 'event_msg:user_message' : 'response_item:message:user';
        assert.deepEqual(report.results.map(hit => hit.record_type), [source, source]);
        const prefix = eventFirst ? 'user_message' : 'input_text';
        assert.deepEqual(report.results.map(hit => hit.snippet), messages.map(text => `${prefix} ${text}`));
      });
    }

    it('pairs copies one for one and keeps repeated single-source messages and tool output', async () => {
      const tool = { type: 'response_item', payload: { type: 'function_call_output', output: 'again' } };
      await writeRollout(codexHomeDir, '2026-03-10', 'rollout-repeats.jsonl', [
        meta, event('again'), event('again'), tool, response('again'), response('again'),
        response('again'), response('again'), tool,
        { type: 'event_msg', payload: { type: 'agent_message', message: 'again' } },
        { type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'again' }] } },
      ]);
      const report = await searchSessionHistory({ codexHomeDir, query: 'again' });
      assert.deepEqual(report.results.map(hit => hit.line_number), [2, 3, 4, 7, 8, 9, 10]);
    });

    for (const [field, attachments] of Object.entries({
      file_ids: ['file-image'],
      audio: ['data:audio/wav;base64,AA=='],
      audio_references: [{ file_id: 'file-audio' }],
      local_audio: ['voice.wav'],
    })) {
      it(`keeps user messages with ${field} separate from plain text`, async () => {
        await writeRollout(codexHomeDir, '2026-03-10', 'rollout-attachments.jsonl', [
          meta, { type: 'event_msg', payload: { type: 'user_message', message: 'again', [field]: attachments } },
          response('again'),
          { type: 'event_msg', payload: { type: 'user_message', message: 'again', [field]: [] } },
        ]);
        const report = await searchSessionHistory({ codexHomeDir, query: 'again' });
        assert.deepEqual(report.results.map(hit => hit.line_number), [2, 3]);
      });
    }

    it('pairs identical assistant text only within the same phase', async () => {
      const agent = (phase: string) => ({ type: 'event_msg', payload: { type: 'agent_message', message: 'done', phase } });
      const assistant = (phase: string) => ({ type: 'response_item', payload: {
        type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'done' }], phase,
      } });
      await writeRollout(codexHomeDir, '2026-03-10', 'rollout-phases.jsonl', [
        meta, agent('commentary'), assistant('final_answer'), agent('final_answer'), assistant('commentary'),
      ]);
      const report = await searchSessionHistory({ codexHomeDir, query: 'done' });
      assert.deepEqual(report.results.map(hit => hit.line_number), [2, 3]);
    });

    it('does not pair an agent event with the concatenation of separate assistant blocks', async () => {
      await writeRollout(codexHomeDir, '2026-03-10', 'rollout-assistant.jsonl', [
        meta, { type: 'event_msg', payload: { type: 'agent_message', message: 'AB' } },
        { type: 'response_item', payload: { type: 'message', role: 'assistant',
          content: ['A', 'B'].map(text => ({ type: 'output_text', text })) } },
      ]);
      const report = await searchSessionHistory({ codexHomeDir, query: 'A', caseSensitive: true });
      assert.deepEqual(report.results.map(hit => hit.line_number), [2, 3]);
    });

    it('keeps identical messages in separate sessions and applies since to the session start', async () => {
      const timestamp = '2026-03-10T12:00:00Z';
      for (const [id, message] of [['a', event('again')], ['b', response('again')]] as const) {
        await writeRollout(codexHomeDir, timestamp, `rollout-${id}.jsonl`, [
          { type: 'session_meta', payload: { id, timestamp } },
          { ...message, timestamp: '2026-03-11T12:00:00Z' },
        ]);
      }
      const options = { codexHomeDir, query: 'again' };
      const report = await searchSessionHistory(options);
      assert.equal(report.matched_sessions, 2);
      assert.deepEqual(report.results.map(hit => hit.session_id), ['b', 'a']);
      assert.deepEqual((await searchSessionHistory({ ...options, since: '2026-03-11' })).results, []);
    });

    it('resets pending matches at turn and role boundaries even when the boundary does not match', async () => {
      await writeRollout(codexHomeDir, '2026-03-10', 'rollout-turns.jsonl', [
        meta, event('again'), { type: 'turn_context' }, response('again'),
        { type: 'event_msg', payload: { type: 'task_complete' } }, event('again'),
        { type: 'event_msg', payload: { type: 'agent_message', message: 'done' } }, response('again'),
        { ...event('again'), turn_id: 'next' }, { ...response('again'), turn_id: 'last' },
      ]);
      const report = await searchSessionHistory({ codexHomeDir, query: 'again' });
      assert.deepEqual(report.results.map(hit => hit.line_number), [2, 4, 6, 8, 9, 10]);
    });

    it('compares full text and ordered attachments even when snippets are identical', async () => {
      await writeRollout(codexHomeDir, '2026-03-10', 'rollout-images.jsonl', [
        meta, event('plugin sort first'), response('plugin sort second'),
        event('plugin sort image', ['a', 'b']), response('plugin sort image', ['b', 'a']),
        response('plugin sort image', ['a', 'b']),
      ]);
      const report = await searchSessionHistory({ codexHomeDir, query: 'plugin sort', context: 0 });
      assert.deepEqual(report.results.map(hit => hit.line_number), [2, 3, 4, 5]);
      assert.ok(report.results.every(hit => hit.snippet === '…plugin sort…'));
    });

    it('matches joined user text with wrapped images but keeps different local attachments', async () => {
      await writeRollout(codexHomeDir, '2026-03-10', 'rollout-blocks.jsonl', [
        meta, event('again please', ['a']),
        { type: 'response_item', payload: { type: 'message', role: 'user', content: [
          { type: 'input_text', text: 'again' }, { type: 'input_text', text: ' please' },
          { type: 'input_text', text: '<image>' }, { type: 'input_image', image_url: 'a' },
          { type: 'input_text', text: '</image>' },
        ] } },
        { type: 'event_msg', payload: { type: 'user_message', message: 'again', local_images: ['b'] } },
        response('again'),
      ]);
      const report = await searchSessionHistory({ codexHomeDir, query: 'again' });
      assert.deepEqual(report.results.map(hit => hit.line_number), [2, 4, 5]);
    });
  });

  it('returns structured matches with snippets from rollout transcripts', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-session-search-'));
    const codexHomeDir = join(cwd, '.codex-home');
    try {
      await writeRollout(codexHomeDir, '2026-03-10T12:00:00.000Z', 'rollout-2026-03-10T12-00-00-session-a.jsonl', [
        {
          type: 'session_meta',
          payload: {
            id: 'session-a',
            timestamp: '2026-03-10T12:00:00.000Z',
            cwd: '/tmp/project-a',
          },
        },
        {
          type: 'event_msg',
          payload: {
            type: 'user_message',
            message: 'Please investigate the worker inbox path issue in team mode.',
          },
        },
      ]);

      const report = await searchSessionHistory({
        query: 'worker inbox path',
        codexHomeDir,
        cwd,
      });

      assert.equal(report.results.length, 1);
      assert.equal(report.matched_sessions, 1);
      assert.equal(report.results[0].session_id, 'session-a');
      assert.equal(report.results[0].record_type, 'event_msg:user_message');
      assert.match(report.results[0].snippet, /worker inbox path issue/i);
      assert.equal(report.results[0].transcript_path_relative, 'sessions/2026/03/10/rollout-2026-03-10T12-00-00-session-a.jsonl');
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('counts snippet context in Unicode code points on both sides of a match', async () => {
    const codexHomeDir = await mkdtemp(join(tmpdir(), 'omx-session-search-'));
    try {
      await writeRollout(codexHomeDir, '2026-03-10T12:00:00.000Z', 'rollout-emoji.jsonl', [
        { type: 'session_meta', payload: { id: 'session-emoji', cwd: '/repo' } },
        { type: 'response_item', payload: { type: 'function_call_output', output: 'a🚀Build🎯b' } },
      ]);

      const options = { query: 'build', codexHomeDir };
      const short = await searchSessionHistory({ ...options, context: 1 });
      assert.equal(short.results[0].snippet, '…🚀Build🎯…');
      const full = await searchSessionHistory({ ...options, context: 2 });
      assert.equal(full.results[0].snippet, 'a🚀Build🎯b');
    } finally {
      await rm(codexHomeDir, { recursive: true, force: true });
    }
  });

  it('supports session, project, and limit filters', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-session-search-'));
    const codexHomeDir = join(cwd, '.codex-home');
    try {
      await writeRollout(codexHomeDir, '2026-03-10T12:00:00.000Z', 'rollout-2026-03-10T12-00-00-session-a.jsonl', [
        {
          type: 'session_meta',
          payload: {
            id: 'session-a',
            timestamp: '2026-03-10T12:00:00.000Z',
            cwd: '/repo/current',
          },
        },
        {
          type: 'response_item',
          payload: {
            type: 'function_call_output',
            output: 'all_workers_idle fired after startup evidence was missing',
          },
        },
      ]);
      await writeRollout(codexHomeDir, '2026-03-09T12:00:00.000Z', 'rollout-2026-03-09T12-00-00-session-b.jsonl', [
        {
          type: 'session_meta',
          payload: {
            id: 'session-b',
            timestamp: '2026-03-09T12:00:00.000Z',
            cwd: '/repo/current-old',
          },
        },
        {
          type: 'event_msg',
          payload: {
            type: 'agent_message',
            message: 'all_workers_idle should remain searchable in older sessions too',
          },
        },
      ]);

      const scope = { query: 'all_workers_idle', codexHomeDir, cwd: '/repo/current' };
      const current = await searchSessionHistory({ ...scope, project: 'current' });
      assert.deepEqual(current.results.map((hit) => hit.session_id), ['session-a']);
      const fragment = await searchSessionHistory({ ...scope, project: '/repo/current' });
      assert.equal(fragment.results.length, 2);

      const projectReport = await searchSessionHistory({
        query: 'all_workers_idle',
        project: '/repo/current',
        session: 'session-a',
        limit: 1,
        codexHomeDir,
        cwd,
      });
      assert.equal(projectReport.results.length, 1);
      assert.equal(projectReport.results[0].session_id, 'session-a');

      const sinceReport = await searchSessionHistory({
        query: 'all_workers_idle',
        since: '12h',
        now: Date.parse('2026-03-10T18:00:00.000Z'),
        codexHomeDir,
        cwd,
      });
      assert.equal(sinceReport.results.length, 1);
      assert.equal(sinceReport.results[0].session_id, 'session-a');
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('discovers generated project runtime Codex homes alongside the default home', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-session-search-project-runtime-'));
    const defaultCodexHome = join(cwd, 'default-codex-home');
    const projectRuntimeHome = join(cwd, '.omx', 'runtime', 'codex-home', 'omx-runtime-a');
    try {
      await writeRollout(defaultCodexHome, '2026-03-10T12:00:00.000Z', 'rollout-default.jsonl', [
        {
          type: 'session_meta',
          payload: {
            id: 'default-session',
            timestamp: '2026-03-10T12:00:00.000Z',
            cwd,
          },
        },
        {
          type: 'event_msg',
          payload: {
            type: 'user_message',
            message: 'project runtime discovery should include default history',
          },
        },
      ]);
      await writeRollout(projectRuntimeHome, '2026-03-11T12:00:00.000Z', 'rollout-runtime.jsonl', [
        {
          type: 'session_meta',
          payload: {
            id: 'runtime-session',
            timestamp: '2026-03-11T12:00:00.000Z',
            cwd,
          },
        },
        {
          type: 'event_msg',
          payload: {
            type: 'user_message',
            message: 'project runtime discovery should include generated history',
          },
        },
      ]);

      const previousCodexHome = process.env.CODEX_HOME;
      process.env.CODEX_HOME = defaultCodexHome;
      try {
        const report = await searchSessionHistory({
          query: 'project runtime discovery',
          cwd,
          limit: 10,
        });

        assert.equal(report.results.length, 2);
        assert.deepEqual(report.results.map((result) => result.session_id).sort(), ['default-session', 'runtime-session']);
        assert.equal(report.sources.length, 2);
        assert.ok(report.sources.some((source) => source.codex_home === defaultCodexHome));
        assert.ok(report.sources.some((source) => source.codex_home === projectRuntimeHome));
      } finally {
        if (previousCodexHome === undefined) delete process.env.CODEX_HOME;
        else process.env.CODEX_HOME = previousCodexHome;
      }
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('ignores non-generated runtime homes under the project runtime root', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-session-search-non-generated-'));
    const defaultCodexHome = join(cwd, 'default-codex-home');
    const generatedRuntimeHome = join(cwd, '.omx', 'runtime', 'codex-home', 'omx-runtime-a');
    const manualRuntimeHome = join(cwd, '.omx', 'runtime', 'codex-home', 'manual-runtime');
    try {
      await writeRollout(defaultCodexHome, '2026-03-10T12:00:00.000Z', 'rollout-default.jsonl', [
        { type: 'session_meta', payload: { id: 'default-session', timestamp: '2026-03-10T12:00:00.000Z', cwd } },
      ]);
      await writeRollout(generatedRuntimeHome, '2026-03-11T12:00:00.000Z', 'rollout-runtime.jsonl', [
        { type: 'session_meta', payload: { id: 'runtime-session', timestamp: '2026-03-11T12:00:00.000Z', cwd } },
        { type: 'event_msg', payload: { type: 'user_message', message: 'generated runtime only' } },
      ]);
      await writeRollout(manualRuntimeHome, '2026-03-12T12:00:00.000Z', 'rollout-manual.jsonl', [
        { type: 'session_meta', payload: { id: 'manual-session', timestamp: '2026-03-12T12:00:00.000Z', cwd } },
        { type: 'event_msg', payload: { type: 'user_message', message: 'generated runtime only' } },
      ]);

      const previousCodexHome = process.env.CODEX_HOME;
      process.env.CODEX_HOME = defaultCodexHome;
      try {
        const report = await searchSessionHistory({ query: 'generated runtime only', cwd, limit: 10 });

        assert.deepEqual(report.results.map((result) => result.session_id), ['runtime-session']);
        assert.ok(report.sources.some((source) => source.codex_home === generatedRuntimeHome));
        assert.ok(!report.sources.some((source) => source.codex_home === manualRuntimeHome));
      } finally {
        if (previousCodexHome === undefined) delete process.env.CODEX_HOME;
        else process.env.CODEX_HOME = previousCodexHome;
      }
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('searches runtime homes even when default results fill the limit', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-session-search-limit-runtime-'));
    const defaultCodexHome = join(cwd, 'default-codex-home');
    const runtimeCodexHome = join(cwd, '.omx', 'runtime', 'codex-home', 'omx-runtime-a');
    try {
      await writeRollout(defaultCodexHome, '2026-03-10T12:00:00.000Z', 'rollout-default.jsonl', [
        { type: 'session_meta', payload: { id: 'default-session', timestamp: '2026-03-10T12:00:00.000Z', cwd } },
        { type: 'event_msg', payload: { type: 'user_message', message: 'limit saturation match' } },
      ]);
      await writeRollout(runtimeCodexHome, '2026-03-11T12:00:00.000Z', 'rollout-runtime.jsonl', [
        { type: 'session_meta', payload: { id: 'runtime-session', timestamp: '2026-03-11T12:00:00.000Z', cwd } },
        { type: 'event_msg', payload: { type: 'user_message', message: 'limit saturation match' } },
      ]);

      const previousCodexHome = process.env.CODEX_HOME;
      process.env.CODEX_HOME = defaultCodexHome;
      try {
        const report = await searchSessionHistory({ query: 'limit saturation match', cwd, limit: 1 });

        assert.equal(report.results.length, 1);
        assert.equal(report.matched_sessions, 1);
        assert.equal(report.sources.length, 2);
        assert.equal(report.searched_files, 2);
        assert.ok(report.sources.some((source) => source.codex_home === runtimeCodexHome && source.searched_files === 1));
      } finally {
        if (previousCodexHome === undefined) delete process.env.CODEX_HOME;
        else process.env.CODEX_HOME = previousCodexHome;
      }
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('honors an explicit Codex home escape hatch', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-session-search-codex-home-'));
    const defaultCodexHome = join(cwd, 'default-codex-home');
    const explicitCodexHome = join(cwd, 'explicit-codex-home');
    try {
      await writeRollout(defaultCodexHome, '2026-03-10T12:00:00.000Z', 'rollout-default.jsonl', [
        {
          type: 'session_meta',
          payload: { id: 'default-session', timestamp: '2026-03-10T12:00:00.000Z', cwd },
        },
        { type: 'event_msg', payload: { type: 'user_message', message: 'escape hatch target default' } },
      ]);
      await writeRollout(explicitCodexHome, '2026-03-11T12:00:00.000Z', 'rollout-explicit.jsonl', [
        {
          type: 'session_meta',
          payload: { id: 'explicit-session', timestamp: '2026-03-11T12:00:00.000Z', cwd },
        },
        { type: 'event_msg', payload: { type: 'user_message', message: 'escape hatch target explicit' } },
      ]);

      const report = await searchSessionHistory({
        query: 'escape hatch target',
        cwd,
        codexHomeDir: explicitCodexHome,
      });

      assert.equal(report.results.length, 1);
      assert.equal(report.results[0].session_id, 'explicit-session');
      assert.deepEqual(report.sources.map((source) => source.codex_home), [explicitCodexHome]);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('returns no results cleanly when nothing matches', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-session-search-'));
    const codexHomeDir = join(cwd, '.codex-home');
    try {
      await writeRollout(codexHomeDir, '2026-03-10T12:00:00.000Z', 'rollout-2026-03-10T12-00-00-session-a.jsonl', [
        {
          type: 'session_meta',
          payload: {
            id: 'session-a',
            timestamp: '2026-03-10T12:00:00.000Z',
            cwd: '/tmp/project-a',
          },
        },
      ]);

      const report = await searchSessionHistory({
        query: 'startup evidence',
        codexHomeDir,
        cwd,
      });

      assert.deepEqual(report.results, []);
      assert.equal(report.matched_sessions, 0);
      assert.equal(report.searched_files, 1);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
});
