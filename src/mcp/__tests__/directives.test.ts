import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateOverlay, writeSessionModelInstructionsFile } from '../../hooks/agents-overlay.js';
import { dispatchCodexNativeHook } from '../../scripts/codex-native-hook.js';
import { createTask, initTeamState, listDispatchRequests, readTeamConfig, transitionDispatchRequest, saveTeamConfig } from '../../team/state.js';
import { assignTask } from '../../team/runtime.js';
import { directiveId, formatDirectiveLines, readDirectiveLines } from '../../utils/directives.js';
import { generateInitialInbox } from '../../team/worker-bootstrap.js';
import { executeMcpParityCommand } from '../../cli/mcp-parity.js';

process.env.OMX_MEMORY_SERVER_DISABLE_AUTO_START = '1'; // keep the stdio server from holding the process open
const { handleMemoryToolCall } = await import('../memory-server.js');

const call = async (cwd: string, name: string, args: Record<string, unknown> = {}) => {
  const r = await handleMemoryToolCall({ params: { name: `project_memory_${name}`, arguments: { workingDirectory: cwd, ...args } } });
  return { isError: 'isError' in r && r.isError === true, body: JSON.parse(r.content[0].text) };
};
const withTmp = async (fn: (cwd: string) => Promise<void>) => {
  const cwd = await mkdtemp(join(tmpdir(), 'omx-directives-'));
  try { await fn(cwd); } finally { await rm(cwd, { recursive: true, force: true }); }
};
const nativeContext = async (cwd: string, sid: string, pid: number): Promise<string> => {
  const result = await dispatchCodexNativeHook({ hook_event_name: 'SessionStart', cwd, session_id: sid }, { cwd, sessionOwnerPid: pid });
  return String((result.outputJson as { hookSpecificOutput?: { additionalContext?: string } })?.hookSpecificOutput?.additionalContext ?? '');
};
const memFile = (cwd: string) => join(cwd, '.omx', 'project-memory.json');

const prepTeam = async (cwd: string) => {
  const team = 'team-directive';
  await initTeamState(team, 'directive delivery', 'executor', 1, cwd);
  const config = await readTeamConfig(team, cwd);
  assert.ok(config);
  config.worker_launch_mode = 'prompt';
  await saveTeamConfig(config, cwd);
  const task = await createTask(team, { subject: 'work', description: 'do work', status: 'pending' }, cwd);
  return { team, taskId: task.id };
};
const assignAndRead = async ({ team, taskId }: { team: string; taskId: string }, cwd: string): Promise<string> => {
  const assignment = assignTask(team, 'worker-1', taskId, cwd);
  const deadline = Date.now() + 2_000;
  let delivered = false;
  while (Date.now() < deadline && !delivered) {
    const requests = await listDispatchRequests(team, cwd, { kind: 'inbox', to_worker: 'worker-1' });
    if (requests.some((r) => r.status === 'pending')) {
      for (const [from, to] of [['pending', 'notified'], ['notified', 'delivered']] as const) {
        for (const r of requests) await transitionDispatchRequest(team, r.request_id, from, to, { last_reason: 'test_delivered_receipt' }, cwd).catch(() => null);
      }
      delivered = true;
    } else await new Promise((r) => setTimeout(r, 20));
  }
  assert.ok(delivered, 'expected dispatch to be delivered');
  await assignment;
  return await readFile(join(cwd, '.omx', 'state', 'team', team, 'workers', 'worker-1', 'inbox.md'), 'utf-8');
};

describe('project-memory directives (#4231)', () => {
  it('project_memory_read sees a directive added in the root-file layout', async () => withTmp(async (cwd) => {
    await writeFile(join(cwd, 'project-memory.json'), '{}');
    const added = await call(cwd, 'add_directive', { directive: 'ROOT_READ', priority: 'high' });
    const read = await call(cwd, 'read', { section: 'directives' });
    assert.equal(read.body[0].id, added.body.id);
  }));

  it('the initial worker inbox carries active high directives after the task list', async () => withTmp(async (cwd) => {
    await call(cwd, 'add_directive', { directive: 'INITIAL_DIRECTIVE', priority: 'high' });
    const task = { id: '1', subject: 's', description: 'd', status: 'pending', created_at: '' } as never;
    const inbox = generateInitialInbox('worker-1', 'team-x', 'executor', [task], {
      standingDirectives: (await readDirectiveLines(cwd)).join('\n'),
    });
    assert.match(inbox, /Standing project directives[^\n]*\n\n- Directive \[dir-[0-9a-f]{8}\]: INITIAL_DIRECTIVE/);
    assert.ok(inbox.indexOf('Task 1') < inbox.indexOf('## Standing project directives'));
  }));

  it('add/list/remove round-trip; unknown id fails', async () => withTmp(async (cwd) => {
    const added = await call(cwd, 'add_directive', { directive: 'keep diffs small', priority: 'high' });
    assert.match(added.body.id, /^dir-[0-9a-f]{8}$/);
    const listed = await call(cwd, 'list_directives');
    assert.deepEqual(listed.body.map((d: { id: string }) => d.id), [added.body.id]);
    assert.equal((await call(cwd, 'remove_directive', { id: 'dir-00000000' })).isError, true);
    assert.equal((await call(cwd, 'remove_directive', { id: added.body.id })).isError, false);
    assert.deepEqual((await call(cwd, 'list_directives')).body, []);
  }));

  it('ttl: listed before expiry, hidden after, pruned on next write', async () => withTmp(async (cwd) => {
    await call(cwd, 'add_directive', { directive: 'temp', ttl: '1s' });
    assert.equal((await call(cwd, 'list_directives')).body.length, 1);
    await new Promise((r) => setTimeout(r, 1100));
    assert.equal((await call(cwd, 'list_directives')).body.length, 0);
    await call(cwd, 'add_directive', { directive: 'next' });
    assert.doesNotMatch(await readFile(memFile(cwd), 'utf-8'), /"temp"/);
  }));

  it('overlay, native SessionStart and team inbox inject the same active high directives', async () => withTmp(async (cwd) => {
    const prep = await prepTeam(cwd);
    await call(cwd, 'add_directive', { directive: 'OLD_HIGH', priority: 'high' });
    await call(cwd, 'add_directive', { directive: 'NEW_HIGH', priority: 'high' });
    await call(cwd, 'add_directive', { directive: 'NORMAL_ONE' });
    await call(cwd, 'add_directive', { directive: 'EXPIRED', priority: 'high', expires_at: new Date(Date.now() - 1000).toISOString() });
    const ids = (await call(cwd, 'list_directives')).body
      .filter((d: { priority: string }) => d.priority === 'high').map((d: { id: string }) => d.id);
    const native = await nativeContext(cwd, 'sess-dir', 43210);
    const inbox = await assignAndRead(prep, cwd);
    for (const text of [native, inbox]) {
      assert.deepEqual([...text.matchAll(/- Directive \[(dir-[0-9a-f]{8})\]/g)].map((m) => m[1]).sort(), [...ids].sort());
      assert.ok(text.indexOf('NEW_HIGH') < text.indexOf('OLD_HIGH'));
      assert.doesNotMatch(text, /NORMAL_ONE|EXPIRED/);
    }
    const overlay = await generateOverlay(cwd, 'sess-dir');
    assert.deepEqual([...overlay.matchAll(/- Directive \[(dir-[0-9a-f]{8})\]/g)].map((m) => m[1]).sort(), [...ids].sort());
    assert.doesNotMatch(overlay, /NORMAL_ONE|EXPIRED/);
  }));

  it('overlay and native SessionStart carry the same long-corpus ids and never duplicate a directive', async () => withTmp(async (cwd) => {
    const base = Date.parse('2026-01-01T00:00:00Z');
    const directives = [
      ...Array.from({ length: 5 }, (_, i) => ({ directive: `L${i}-`.padEnd(250, 'x'), priority: 'high', timestamp: new Date(base + i * 1000).toISOString() })),
      { directive: 'NORMAL_ONE', priority: 'normal', timestamp: new Date(base).toISOString() },
      { directive: 'EXPIRED', priority: 'high', timestamp: new Date(base).toISOString(), expires_at: new Date(base).toISOString() },
    ];
    await mkdir(join(cwd, '.omx'), { recursive: true });
    await writeFile(memFile(cwd), JSON.stringify({ techStack: 'T'.repeat(1500), directives }));
    const ids = formatDirectiveLines({ directives }).map((l) => /\[([^\]]+)\]/.exec(l)![1]);
    assert.equal(ids.length, 5);
    const idsOf = (t: string) => [...t.matchAll(/- Directive \[(dir-[0-9a-f]{8})\]/g)].map((m) => m[1]);
    const overlay = await generateOverlay(cwd, 'sess-par');
    assert.deepEqual(idsOf(overlay), ids);
    assert.doesNotMatch(overlay, /NORMAL_ONE|EXPIRED/);
    assert.deepEqual(idsOf(await nativeContext(cwd, 'sess-par', 43214)), ids); // no startup file: native carries them
    const previous = process.env.OMX_STARTUP_MODEL_INSTRUCTIONS_FILE;
    process.env.OMX_STARTUP_MODEL_INSTRUCTIONS_FILE = await writeSessionModelInstructionsFile(cwd, 'sess-par', overlay);
    try {
      const result = await dispatchCodexNativeHook({ hook_event_name: 'SessionStart', cwd, session_id: 'sess-par', source: 'startup' }, { cwd, sessionOwnerPid: 43215 });
      const native = String((result.outputJson as { hookSpecificOutput?: { additionalContext?: string } })?.hookSpecificOutput?.additionalContext ?? '');
      assert.deepEqual(idsOf(native), []); // the overlay already carries them
    } finally {
      if (previous === undefined) delete process.env.OMX_STARTUP_MODEL_INSTRUCTIONS_FILE;
      else process.env.OMX_STARTUP_MODEL_INSTRUCTIONS_FILE = previous;
    }
  }));

  it('expired directives are absent from read and pruned from disk by write and add_note', async () => withTmp(async (cwd) => {
    const past = new Date(Date.now() - 60_000).toISOString();
    const seed = { directives: [{ id: 'dir-aaaaaaaa', directive: 'GONE', priority: 'high', timestamp: past, expires_at: past }, { id: 'dir-bbbbbbbb', directive: 'KEEP', priority: 'high', timestamp: past }] };
    await mkdir(join(cwd, '.omx'), { recursive: true });
    const reseed = () => writeFile(memFile(cwd), JSON.stringify(seed));
    await reseed();
    assert.deepEqual((await call(cwd, 'read', { section: 'directives' })).body.map((d: { id: string }) => d.id), ['dir-bbbbbbbb']);
    assert.deepEqual((await call(cwd, 'read')).body.directives.map((d: { id: string }) => d.id), ['dir-bbbbbbbb']);
    await call(cwd, 'add_note', { category: 'build', content: 'n' });
    assert.doesNotMatch(await readFile(memFile(cwd), 'utf-8'), /GONE/);
    await reseed();
    await call(cwd, 'write', { memory: { techStack: 'x' }, merge: true });
    assert.doesNotMatch(await readFile(memFile(cwd), 'utf-8'), /GONE/);
    await reseed();
    await call(cwd, 'write', { memory: seed });
    assert.doesNotMatch(await readFile(memFile(cwd), 'utf-8'), /GONE/);
    assert.match(await readFile(memFile(cwd), 'utf-8'), /KEEP/);
  }));

  it('refuses over-long directives and the 51st active directive', async () => withTmp(async (cwd) => {
    const long = await call(cwd, 'add_directive', { directive: 'x'.repeat(2001) });
    assert.match(long.body.error, /directive_limit/);
    await mkdir(join(cwd, '.omx'), { recursive: true });
    const ts = new Date().toISOString();
    await writeFile(memFile(cwd), JSON.stringify({ directives: Array.from({ length: 50 }, (_, i) => ({ directive: `d${i}`, priority: 'normal', timestamp: ts })) }));
    const full = await call(cwd, 'add_directive', { directive: 'one more' });
    assert.equal(full.isError, true);
    assert.match(full.body.error, /remove one first/);
  }));

  it('root project-memory.json: add/list/remove use the same file and ids as injection', async () => withTmp(async (cwd) => {
    const root = join(cwd, 'project-memory.json');
    await writeFile(root, JSON.stringify({ directives: [{ directive: 'from root', priority: 'high', timestamp: '2026-01-01T00:00:00Z' }] }));
    const injectedId = (): string[] => formatDirectiveLines(JSON.parse(readFileSync(root, 'utf-8'))).map((l) => /\[([^\]]+)\]/.exec(l)![1]);
    const rootId = injectedId()[0];
    const added = await call(cwd, 'add_directive', { directive: 'added', priority: 'high' });
    const listed = (await call(cwd, 'list_directives')).body.map((d: { id: string }) => d.id);
    assert.deepEqual(new Set(listed), new Set([rootId, added.body.id]));
    assert.deepEqual(new Set(injectedId()), new Set(listed));
    assert.equal((await call(cwd, 'remove_directive', { id: rootId })).isError, false);
    assert.deepEqual(injectedId(), [added.body.id]);
    await assert.rejects(readFile(memFile(cwd), 'utf-8'), { code: 'ENOENT' });
  }));

  it('orders by timestamp, not array order, and counts the line prefix in the char budget', () => {
    const at = (iso: string, directive: string) => ({ directive, priority: 'high', timestamp: iso });
    const texts = (directives: unknown[]) => formatDirectiveLines({ directives }).map((l) => l.replace(/^- Directive \[[^\]]+\]: /, ''));
    assert.deepEqual(texts([at('2026-02-01T00:00:00Z', 'NEWER'), at('2026-01-01T00:00:00Z', 'OLDER')]), ['NEWER', 'OLDER']);
    assert.deepEqual(texts([at('2026-01-01T00:00:00Z', 'FIRST'), at('2026-01-01T00:00:00Z', 'SECOND')]), ['SECOND', 'FIRST']);
    // 2 x 745 chars fit 1500 by text alone, but not once each "- Directive [dir-xxxxxxxx]: " prefix is counted.
    assert.deepEqual(texts([at('2026-01-01T00:00:00Z', 'a'.repeat(745)), at('2026-02-01T00:00:00Z', 'b'.repeat(745))]).map((t) => t[0]), ['b']);
    // The newest directive is always injected, even when it alone exceeds the budget.
    assert.equal(texts([at('2026-01-01T00:00:00Z', 'z'.repeat(2000))]).length, 1);
  });

  for (const source of ['mcp', 'root-file'] as const) it(`a directive added mid-run appears in the active worker's next assignment (${source})`, async () => withTmp(async (cwd) => {
    const prep = await prepTeam(cwd);
    if (source === 'mcp') await call(cwd, 'add_directive', { directive: 'MIDRUN_DIRECTIVE', priority: 'high' });
    else await writeFile(join(cwd, 'project-memory.json'), JSON.stringify({ directives: [{ directive: 'MIDRUN_DIRECTIVE', priority: 'high' }] }));
    const inbox = await assignAndRead(prep, cwd);
    assert.match(inbox, /Standing project directives[^\n]*\n\n- Directive \[[^\]]+\]: MIDRUN_DIRECTIVE/);
    // Overrides only the task description: sits right after it, before the lifecycle instructions.
    assert.ok(inbox.indexOf('## Task Description') < inbox.indexOf('## Standing project directives'));
    assert.ok(inbox.indexOf('## Standing project directives') < inbox.indexOf('## Instructions'));
  }));

  it('a malformed project-memory.json warns visibly and does not block the assignment', async () => withTmp(async (cwd) => {
    const prep = await prepTeam(cwd);
    await mkdir(join(cwd, '.omx'), { recursive: true });
    await writeFile(memFile(cwd), '{ not json');
    const warn = mock.method(console, 'error', () => {});
    try {
      const inbox = await assignAndRead(prep, cwd);
      assert.doesNotMatch(inbox, /Standing project directives/);
      assert.ok(warn.mock.calls.some((c) => String(c.arguments[0]).includes('could not read standing directives')));
    } finally { warn.mock.restore(); }
  }));

  it('root project-memory.json wins over .omx for native and team', async () => withTmp(async (cwd) => {
    const prep = await prepTeam(cwd);
    const entry = (id: string, directive: string) => ({ id, directive, priority: 'high', timestamp: new Date().toISOString() });
    await writeFile(join(cwd, 'project-memory.json'), JSON.stringify({ directives: [entry('dir-root0001', 'ROOT_WINS')] }));
    await mkdir(join(cwd, '.omx'), { recursive: true });
    await writeFile(memFile(cwd), JSON.stringify({ directives: [entry('dir-omx00001', 'OMX_LOSES')] }));
    for (const text of [await nativeContext(cwd, 'sess-layout', 43211), await assignAndRead(prep, cwd)]) {
      assert.match(text, /ROOT_WINS/);
      assert.doesNotMatch(text, /OMX_LOSES/);
    }
  }));

  it('native and team render the same capped directive ids for a long corpus', async () => withTmp(async (cwd) => {
    const prep = await prepTeam(cwd);
    const base = Date.parse('2026-01-01T00:00:00Z');
    const directives = Array.from({ length: 6 }, (_, i) => ({
      directive: `L${i}-`.padEnd(250, 'x'), priority: 'high', timestamp: new Date(base + i * 1000).toISOString(),
    }));
    await mkdir(join(cwd, '.omx'), { recursive: true });
    await writeFile(memFile(cwd), JSON.stringify({ directives }));
    const ids = formatDirectiveLines({ directives }).map((l) => /\[([^\]]+)\]/.exec(l)![1]);
    assert.equal(ids.length, 5);
    const native = await nativeContext(cwd, 'sess-long', 43212);
    const inbox = await assignAndRead(prep, cwd);
    for (const text of [native, inbox]) {
      assert.deepEqual([...text.matchAll(/- Directive \[(dir-[0-9a-f]{8})\]/g)].map((m) => m[1]), ids);
    }
  }));

  it('legacy entries without id/timestamp get distinct stable ids and can be removed', async () => withTmp(async (cwd) => {
    await mkdir(join(cwd, '.omx'), { recursive: true });
    await writeFile(memFile(cwd), JSON.stringify({ directives: [{ directive: 'same-a', priority: 'high' }, { directive: 'same-b', priority: 'high' }] }));
    const [a, b] = (await call(cwd, 'list_directives')).body.map((d: { id: string }) => d.id);
    assert.notEqual(a, b);
    assert.equal(a, directiveId({ directive: 'same-a', priority: 'high', timestamp: '' }));
    assert.equal((await call(cwd, 'remove_directive', { id: a })).isError, false);
    assert.deepEqual((await call(cwd, 'list_directives')).body.map((d: { id: string }) => d.id), [b]);
  }));

  it('CLI add/list/remove round-trip, including positional remove-directive <id>', async () => withTmp(async (cwd) => {
    const run = (args: string[]) => executeMcpParityCommand('project-memory', args);
    const added = await run(['add-directive', '--input', JSON.stringify({ directive: 'cli directive', priority: 'high', workingDirectory: cwd })]);
    assert.equal(added.ok, true);
    const id = (added as { data: { id: string } }).data.id;
    const listed = await run(['list-directives', '--input', JSON.stringify({ workingDirectory: cwd })]);
    assert.deepEqual((listed as { data: Array<{ id: string }> }).data.map((d) => d.id), [id]);
    const removed = await run(['remove-directive', id, '--input', JSON.stringify({ workingDirectory: cwd })]);
    assert.equal(removed.ok, true);
    const after = await run(['list-directives', '--input', JSON.stringify({ workingDirectory: cwd })]);
    assert.deepEqual((after as { data: unknown[] }).data, []);
  }));
});
