import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const previous = process.env.OMX_MEMORY_SERVER_DISABLE_AUTO_START;
process.env.OMX_MEMORY_SERVER_DISABLE_AUTO_START = '1';
const { handleMemoryToolCall } = await import('../memory-server.js');
if (previous === undefined) delete process.env.OMX_MEMORY_SERVER_DISABLE_AUTO_START;
else process.env.OMX_MEMORY_SERVER_DISABLE_AUTO_START = previous;

const REQUIRED_TOOLS = [
  'project_memory_read',
  'project_memory_write',
  'project_memory_add_note',
  'project_memory_add_directive',
  'notepad_read',
  'notepad_write_priority',
  'notepad_write_working',
  'notepad_write_manual',
  'notepad_prune',
  'notepad_stats',
] as const;

describe('mcp/memory-server module contract', () => {
  it('declares expected memory and notepad MCP tools', async () => {
    const src = await readFile(join(process.cwd(), 'src/mcp/memory-server.ts'), 'utf8');
    const toolNames = Array.from(src.matchAll(/name:\s*'([^']+)'/g)).map((m) => m[1]);

    for (const tool of REQUIRED_TOOLS) {
      assert.ok(toolNames.includes(tool), `missing tool declaration: ${tool}`);
    }
  });

  it('retains section helpers while delegating stdio lifecycle bootstrapping', async () => {
    const src = await readFile(join(process.cwd(), 'src/mcp/memory-server.ts'), 'utf8');

    assert.match(src, /resolveWorkingDirectoryForState/);
    assert.match(src, /function extractSection\(content: string, section: string\): string/);
    assert.match(src, /function replaceSection\(content: string, section: string, newContent: string\): string/);
    assert.match(src, /function appendToSection\(content: string, section: string, entry: string\): string/);
    assert.match(src, /autoStartStdioMcpServer\('memory', server\)/);
    assert.doesNotMatch(src, /new StdioServerTransport\(\)/);
    assert.doesNotMatch(src, /server\.connect\(transport\)\.catch\(console\.error\);/);
  });
});

it('prunes complete expired working entries and preserves the rest of the notepad', async (t) => {
  const cwd = await mkdtemp(join(tmpdir(), 'omx-notepad-prune-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const result = await handleMemoryToolCall({
      params: { name, arguments: { workingDirectory: cwd, ...args } },
    });
    assert.equal('isError' in result && result.isError, false, result.content[0].text);
    return JSON.parse(result.content[0].text);
  };

  const expired = '[2000-01-01T00:00:00Z]';
  const recent = `[${new Date().toISOString()}] Recent title\n\nRecent paragraph`;
  const legacy = 'Legacy free text\nAnother legacy line';
  const priority = `${expired} Keep priority\nPriority detail`;
  const manual = `${expired} Keep manual\nManual detail`;
  await mkdir(join(cwd, '.omx'));
  await writeFile(join(cwd, '.omx', 'notepad.md'), [
    '## PRIORITY',
    priority,
    '## WORKING MEMORY',
    legacy,
    `${expired} First expired title\nExpired detail\n\nExpired paragraph`,
    recent,
    `${expired} Last expired title\nLast expired detail`,
    '## MANUAL',
    manual,
    '',
  ].join('\n'));

  assert.deepEqual(await call('notepad_prune', { daysOld: 7 }), { pruned: 2, remaining: 1 });
  assert.deepEqual(await call('notepad_read', { section: 'working memory' }), {
    section: 'working memory',
    content: `${legacy}\n${recent}`,
  });
  assert.deepEqual(await call('notepad_read', { section: 'priority' }), { section: 'priority', content: priority });
  assert.deepEqual(await call('notepad_read', { section: 'manual' }), { section: 'manual', content: manual });
  const prunedNotepad = await call('notepad_read');
  assert.deepEqual(await call('notepad_prune', { daysOld: 7 }), { pruned: 0, remaining: 1 });
  assert.deepEqual(await call('notepad_read'), prunedNotepad);
});

it('notepad_read with schema-valid section "working" reads WORKING MEMORY without leaking heading text', async (t) => {
  const cwd = await mkdtemp(join(tmpdir(), 'omx-notepad-working-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const result = await handleMemoryToolCall({
      params: { name, arguments: { workingDirectory: cwd, ...args } },
    });
    assert.equal('isError' in result && result.isError, false, result.content[0].text);
    return JSON.parse(result.content[0].text);
  };

  await mkdir(join(cwd, '.omx'));
  await writeFile(join(cwd, '.omx', 'notepad.md'), [
    '## PRIORITY',
    'Keep ## WORKING MEMORY mention in prose intact',
    '## WORKING MEMORY',
    '',
    '## MANUAL',
    'Manual note',
    '',
  ].join('\n'));

  assert.deepEqual(await call('notepad_read', { section: 'working' }), {
    section: 'working',
    content: '',
  });

  await call('notepad_write_working', { content: 'Investigate flaky retry' });
  const working = await call('notepad_read', { section: 'working' });
  assert.equal(working.section, 'working');
  assert.doesNotMatch(working.content, /^MEMORY\b/);
  assert.match(working.content, /^\[[^\]]+\] Investigate flaky retry$/);

  const legacyAlias = await call('notepad_read', { section: 'working memory' });
  assert.equal(legacyAlias.content, working.content);

  assert.deepEqual(await call('notepad_read', { section: 'priority' }), {
    section: 'priority',
    content: 'Keep ## WORKING MEMORY mention in prose intact',
  });
});
