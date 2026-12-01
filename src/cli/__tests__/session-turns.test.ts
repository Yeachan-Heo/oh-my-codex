import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseSessionTurnsArgs } from '../session-turns.js';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

describe('parseSessionTurnsArgs', () => {
  it('supports flags before and after the session selector with both value syntaxes', () => {
    assert.deepEqual(parseSessionTurnsArgs(['abc']), { options: { session: 'abc' }, json: false });
    assert.deepEqual(parseSessionTurnsArgs([
      '--json', 'abc', '--turn=turn-one', '--status', 'aborted', '--sort=failures', '--min-duration', '1000',
      '--offset=2', '--limit', '5', '--codex-home=/home with spaces', '--output', 'turns.json',
    ]), {
      options: { session: 'abc', turn: 'turn-one', status: 'aborted', sort: 'failures', minDurationMs: 1000, offset: 2, limit: 5, codexHomeDir: '/home with spaces' },
      json: true, output: 'turns.json',
    });
  });

  for (const args of [[], [' '], ['one', 'two'],
    ...['--unknown', '--json=true', '--status=failed', '--sort=recent', '--limit=0', '--limit=1001',
      '--limit=1.5', '--limit=1e2', '--limit=2oops', '--offset=-1', '--offset=9007199254740992',
      '--min-duration=NaN', '--min-duration=-1', '--min-duration=1.5', '--turn=', '--output', '--codex-home=',
    ].map((flag) => ['one', flag]),
    ['one', '--turn', '--json'], ['one', '--limit', '--json'],
  ]) {
    it(`rejects ${JSON.stringify(args)}`, () => assert.throws(() => parseSessionTurnsArgs(args)));
  }
});

describe('omx session turns', () => {
  let cwd: string;
  beforeEach(async () => { cwd = await mkdtemp(join(tmpdir(), 'omx-turns-cli-')); });
  afterEach(async () => { await rm(cwd, { recursive: true, force: true }); });

  function run(args: string[]) {
    return spawnSync(process.execPath, [join(repoRoot, 'dist/cli/omx.js'), 'session', ...args], {
      cwd, encoding: 'utf-8', maxBuffer: 8 * 1024 * 1024,
      env: { ...process.env, CODEX_HOME: join(cwd, 'home'), OMX_ROOT: '', OMX_STATE_ROOT: '' },
    });
  }

  async function fixture(count = 1, toolName = 'exec', turnName = 'turn', home = join(cwd, 'home')): Promise<string> {
    const root = join(home, 'sessions');
    await mkdir(root, { recursive: true });
    const path = join(root, 'rollout-cli-session.jsonl');
    const rows: unknown[] = [{ type: 'session_meta', payload: { id: 'cli-session', cwd, timestamp: '2026-12-01T10:00:00Z' } }];
    const at = (ms: number) => new Date(Date.parse('2026-12-01T10:00:00Z') + ms).toISOString();
    for (let i = 0; i < count; i++) {
      const turnId = `${turnName}-${i}`;
      const offset = i * 10000;
      rows.push(
        { type: 'event_msg', timestamp: at(offset), payload: { type: 'task_started', turn_id: turnId } },
        { type: 'response_item', timestamp: at(offset + 1000), payload: { type: 'function_call', name: toolName, namespace: 'functions', call_id: `a-${i}`, arguments: 'PRIVATE_ARGUMENTS' } },
        { type: 'response_item', timestamp: at(offset + 2000), payload: { type: 'function_call', name: toolName, namespace: 'functions', call_id: `b-${i}` } },
        { type: 'response_item', timestamp: at(offset + 5000), payload: { type: 'function_call_output', call_id: `a-${i}`, output: { exit_code: 0, output: 'PRIVATE_OUTPUT' } } },
        { type: 'response_item', timestamp: at(offset + 6000), payload: { type: 'function_call_output', call_id: `b-${i}`, output: { exit_code: 1 } } },
        { type: 'event_msg', timestamp: at(offset + 10000), payload: { type: i % 2 ? 'turn_aborted' : 'task_complete', turn_id: turnId } },
      );
    }
    await writeFile(path, rows.map((row) => JSON.stringify(row)).join('\n') + '\n');
    return path;
  }

  it('dispatches human output and leaves transcripts, pointers, and locks untouched', async () => {
    const source = await fixture();
    const original = await readFile(source, 'utf-8');
    const state = join(cwd, '.omx', 'state');
    await mkdir(join(state, 'session.json.lock'), { recursive: true });
    await writeFile(join(state, 'session.json'), 'keep this pointer');
    const result = run(['turns', 'cli-']);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /^Session turns: cli-session/);
    assert.match(result.stdout, /#1 turn-0 completed/);
    assert.match(result.stdout, /tool_time=5000ms coverage=complete other_time=5000ms peak_parallel=2/);
    assert.match(result.stdout, /sum=8000ms/);
    assert.doesNotMatch(result.stdout, /PRIVATE_/);
    assert.equal(result.stderr, '');
    assert.equal(await readFile(source, 'utf-8'), original);
    assert.equal(await readFile(join(state, 'session.json'), 'utf-8'), 'keep this pointer');
    assert.equal((await stat(join(state, 'session.json.lock'))).isDirectory(), true);
  });

  it('flushes a large JSON report to a pipe before exiting', async () => {
    await fixture(200);
    const result = run(['turns', 'cli-session', '--json', '--limit=200']);
    assert.equal(result.status, 0, result.stderr);
    assert.ok(result.stdout.length > 65536);
    const data = JSON.parse(result.stdout);
    assert.equal(data.schema_version, 1);
    assert.equal(data.turns.length, 200);
    assert.equal(data.turns[199].index, 200);
    assert.equal(data.summary.tool_calls, 400);
    assert.equal(data.selection.has_more, false);
    assert.doesNotMatch(result.stdout, /PRIVATE_/);
  });

  it('supports status/turn filters, pagination and empty-result guidance without truncating totals', async () => {
    await fixture(3);
    const first = run(['turns', 'cli-session', '--limit=1']);
    assert.equal(first.status, 0, first.stderr);
    assert.match(first.stdout, /1 shown, 3 match\(es\)/);
    assert.match(first.stdout, /use --offset 1/);
    const second = run(['turns', 'cli-session', '--offset=1', '--limit=1', '--json']);
    const page = JSON.parse(second.stdout);
    assert.equal(page.turns[0].turn_id, 'turn-1');
    assert.equal(page.summary.turns, 3);
    const filtered = run(['turns', 'cli-session', '--status=aborted', '--turn=turn-1', '--min-duration=10000', '--json']);
    const data = JSON.parse(filtered.stdout);
    assert.equal(data.turns.length, 1);
    assert.equal(data.turns[0].status, 'aborted');
    assert.equal(data.summary.completed, 2);
    const empty = run(['turns', 'cli-session', '--min-duration=10001']);
    assert.equal(empty.status, 0, empty.stderr);
    assert.match(empty.stdout, /No turns matched this page/);
  });

  it('selects a supplied Codex home without falling back to default history', async () => {
    const selected = join(cwd, 'other home');
    await fixture(2, 'read', 'other', selected);
    const result = run(['turns', 'cli-session', '--codex-home', selected, '--json']);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(JSON.parse(result.stdout).summary.turns, 2);
    assert.equal(run(['turns', 'cli-session']).status, 1);
  });

  it('writes owner-only JSON and human files, refusing existing files and source transcripts', async () => {
    const source = await fixture();
    const output = join(cwd, 'turns with spaces.json');
    const result = run(['turns', 'cli-session', '--json', '--output', output]);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /Saved session turns/);
    assert.equal(JSON.parse(await readFile(output, 'utf-8')).turns[0].tool_time_ms, 5000);
    if (process.platform !== 'win32') assert.equal((await stat(output)).mode & 0o777, 0o600);
    const human = join(cwd, 'turns.txt');
    assert.equal(run(['turns', 'cli-session', '--output', human]).status, 0);
    assert.match(await readFile(human, 'utf-8'), /^Session turns:/);
    for (const destination of [source, output]) {
      const before = await readFile(destination, 'utf-8');
      const conflict = run(['turns', 'cli-session', '--output', destination]);
      assert.equal(conflict.status, 1);
      assert.match(conflict.stderr, /EEXIST/);
      assert.equal(await readFile(destination, 'utf-8'), before);
    }
  });

  it('refuses symlink output destinations', { skip: process.platform === 'win32' }, async () => {
    const source = await fixture();
    const output = join(cwd, 'link');
    const before = await readFile(source, 'utf-8');
    await symlink(source, output);
    assert.equal(run(['turns', 'cli-session', '--output', output]).status, 1);
    assert.equal(await readFile(source, 'utf-8'), before);
  });

  it('sanitizes control characters in human metadata labels', async () => {
    await fixture(1, 'exec\u001b[31m\nforged-tool', 'turn\u001b[31m\nforged-turn');
    const result = run(['turns', 'cli-session']);
    assert.equal(result.status, 0, result.stderr);
    assert.doesNotMatch(result.stdout, /\u001b|\nforged-/);
  });

  it('returns useful diagnostics for a history with no turn boundaries', async () => {
    const path = await fixture();
    const rows = (await readFile(path, 'utf-8')).trim().split('\n').filter((line) => !line.includes('event_msg'));
    await writeFile(path, rows.join('\n') + '\n');
    const result = run(['turns', 'cli-session']);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /0 turn\(s\)/);
    assert.match(result.stdout, /unassigned_tool_calls=2/);
  });

  it('rejects invalid or unresolved input before writing output', async () => {
    await fixture();
    const output = join(cwd, 'absent.json');
    for (const args of [[], ['missing'], ['cli-session', '--limit=2oops']]) {
      assert.equal(run(['turns', ...args, '--output', output]).status, 1);
      await assert.rejects(stat(output), { code: 'ENOENT' });
    }
  });

  it('routes nested help without inspecting history', () => {
    assert.match(run(['--help']).stdout, /omx session turns <session-id>/);
    for (const args of [['turns', '--help'], ['turns', 'help'], ['turns', 'missing', '--help', '--codex-home=/absent']]) {
      const result = run(args);
      assert.equal(result.status, 0, result.stderr);
      assert.match(result.stdout, /^Usage: omx session turns/);
      assert.match(result.stdout, /--sort/);
      assert.match(result.stdout, /union of measured intervals/);
    }
  });
});
