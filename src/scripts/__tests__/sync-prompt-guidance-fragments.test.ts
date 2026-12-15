import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../sync-prompt-guidance-fragments.js', import.meta.url));
const root = fileURLToPath(new URL('../../../', import.meta.url));
const template = 'templates/AGENTS.md';
const source = 'docs/prompt-guidance-fragments/core-operating-principles.md';

function fixture(t: TestContext) {
  const cwd = mkdtempSync(join(tmpdir(), 'omx-guidance-sync-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  for (const file of ['docs/prompt-guidance-fragments', template, 'prompts/executor.md', 'prompts/planner.md', 'prompts/verifier.md']) {
    cpSync(join(root, file), join(cwd, file), { recursive: true });
  }
  return {
    remove: (file: string) => rmSync(join(cwd, file)),
    read: (file: string) => readFileSync(join(cwd, file), 'utf8'),
    write: (file: string, text: string) => writeFileSync(join(cwd, file), text),
    run: (...args: string[]) => spawnSync(process.execPath, [script, ...args], { cwd, encoding: 'utf8' }),
  };
}

it('rejects duplicate guidance IDs even when the first block is current', (t) => {
  const { read, write, run } = fixture(t);
  const duplicate = `${read(template)}\n<!-- OMX:GUIDANCE:OPERATING:START -->\nstale\n<!-- OMX:GUIDANCE:OPERATING:END -->\n`;
  write(template, duplicate);
  for (const args of [['--check'], []]) {
    const result = run(...args);
    assert.equal(result.status, 1);
    assert.ok(result.stderr.includes(template));
    assert.equal(read(template), duplicate);
  }
});

it('rejects a second operating block with compact comment spacing', (t) => {
  const { read, write, run } = fixture(t);
  const duplicate = `${read(template)}\n<!--OMX:GUIDANCE:OPERATING:START-->\nstale\n<!--OMX:GUIDANCE:OPERATING:END-->\n`;
  write(template, duplicate);
  const result = run('--check');
  assert.equal(result.status, 1);
  assert.ok(result.stderr.includes(template));
  assert.equal(read(template), duplicate);
});

it('rejects malformed markers outside managed blocks before writing', (t) => {
  const { read, write, run } = fixture(t);
  const verifier = 'prompts/verifier.md';
  const before = read(template);
  write(verifier, `${read(verifier)}\n<!-- OMX:GUIDANCE:LOCAL:STRAT -->\n`);
  const check = run('--check');
  assert.equal(check.status, 1);
  assert.ok(check.stderr.includes(verifier));
  write(source, 'Changed operating principles');
  assert.equal(run().status, 1);
  assert.equal(read(template), before);
});

it('does not erase nested guidance when comment spacing differs', (t) => {
  const { read, write, run } = fixture(t);
  const start = '<!-- OMX:GUIDANCE:OPERATING:START -->';
  const nested = read(template).replace(start, `${start}\n<!--OMX:GUIDANCE:LOCAL:START-->\nKeep me\n<!--OMX:GUIDANCE:LOCAL:END-->`);
  write(template, nested);
  const result = run();
  assert.equal(result.status, 1);
  assert.ok(result.stderr.includes(template));
  assert.equal(read(template), nested);
});

it('does not rewrite a managed block nested inside local guidance', (t) => {
  const { read, write, run } = fixture(t);
  const wrapped = `<!--OMX:GUIDANCE:LOCAL:START-->\n${read(template)}\n<!--OMX:GUIDANCE:LOCAL:END-->`;
  write(template, wrapped);
  write(source, 'Changed operating principles');
  const result = run();
  assert.equal(result.status, 1);
  assert.ok(result.stderr.includes(template));
  assert.equal(read(template), wrapped);
});

it('rejects embedded guidance comments in fragments before copying them', (t) => {
  const { read, write, run } = fixture(t);
  const before = read(template);
  write(source, 'Updated guidance\n<!--  OMX:GUIDANCE:LOCAL:START -->');
  const result = run();
  assert.equal(result.status, 1);
  assert.ok(result.stderr.includes('embedded guidance marker'));
  assert.equal(read(template), before);
});

it('does not update earlier targets when a later target is malformed', (t) => {
  const { read, write, run } = fixture(t);
  const before = read(template);
  write(source, 'Changed operating principles');
  write('prompts/verifier.md', 'Missing guidance markers');
  assert.equal(run().status, 1);
  assert.equal(read(template), before);
});

it('rejects an empty required fragment instead of erasing guidance', (t) => {
  const { read, write, run } = fixture(t);
  const before = read(template);
  write(source, '  \n');
  assert.equal(run().status, 1);
  assert.equal(read(template), before);
});

it('requires the packaged template but not a root AGENTS.md', (t) => {
  const { read, write, run, remove } = fixture(t);
  write(source, 'Updated canonical guidance');
  assert.equal(run().status, 0);
  const updated = read(template);
  assert.ok(updated.includes('Updated canonical guidance'));
  assert.equal(run('--check').status, 0);
  assert.equal(run().status, 0);
  assert.equal(read(template), updated);
  remove(template);
  assert.equal(run('--check').status, 1);
});
