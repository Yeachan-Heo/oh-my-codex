import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { OMX_AGENTS_CONTRACT_HEADING, OMX_GENERATED_AGENTS_MARKER } from '../../utils/agents-md.js';
import { analyzeWorkerGuidance, generateWorkerOverlay } from '../../team/worker-bootstrap.js';

function fixture(t: TestContext, env: NodeJS.ProcessEnv = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'private-guidance-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cwd = join(root, 'worktree');
  const home = join(root, 'home');
  mkdirSync(cwd);
  mkdirSync(home);
  function write(file: string, text: string) {
    const path = join(cwd, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  }
  const entry = new URL('../index.js', import.meta.url).href;
  function run(...args: string[]) {
    const result = spawnSync(process.execPath, ['--input-type=module', '-e',
      `import {main} from ${JSON.stringify(entry)}; await main(['guidance','inspect','--plan',...process.argv.slice(1)])`, '--', ...args],
    { cwd, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: root, CODEX_HOME: home, ...env } });
    assert.equal(result.stderr, '');
    assert.doesNotMatch(result.stdout, /private|secret|worktree/);
    return result;
  }
  function json(...args: string[]) {
    const result = run(...args, '--json');
    assert.equal(result.status, 0, result.stdout);
    return JSON.parse(result.stdout);
  }
  return { cwd, home, run, json, write };
}

test('shared worker file reports exact repeats and measured bytes separately from planned assembly', t => {
  const { write, json } = fixture(t);
  const team = 'secret1';
  const protocol = generateWorkerOverlay(team);
  const header = `${OMX_GENERATED_AGENTS_MARKER}\n${OMX_AGENTS_CONTRACT_HEADING}\nsecret π`;
  const managed = header + 'a'.repeat((50001 - Buffer.byteLength(protocol) - 5) / 2 - Buffer.byteLength(header));
  write('../home/AGENTS.md', managed);
  write('AGENTS.md', managed);
  const composed = analyzeWorkerGuidance(managed, managed, protocol).content;
  assert.equal(Buffer.byteLength(composed), 50001);
  write(`.omx/state/team/${team}/worker-agents.md`, composed);
  write(`.omx/state/team/${team}/workers/worker-1/AGENTS.md`, 'private role');
  const args = ['--profile', 'worker', '--team', team, '--worker', 'worker-1'];
  const report = json(...args);
  assert.ok(!report.findings.some((f: { code: string }) => f.code === 'worker-file-differs'));
  const bytes = Buffer.byteLength(managed);
  const overlay = Buffer.byteLength(protocol);
  assert.deepEqual(report.totals, { includedComponentBytes: bytes * 2 + overlay, repeatedComponentBytes: bytes,
    assemblySeparatorBytes: 5, plannedFileBytes: bytes * 2 + overlay + 5, generatedFileBytes: 50001,
    overlayBytes: overlay, nativeDiscoveryBytes: null, observedInputTokens: null });
  assert.equal(report.sources.at(-1).decision, 'observed');
  assert.deepEqual(json(...args), report);
  write('AGENTS.md', managed + '\nother model');
  const conflict = json(...args);
  assert.equal(conflict.totals.repeatedComponentBytes, 0);
  assert.ok(conflict.findings.some((f: { code: string }) => f.code === 'managed-conflict'));
  write('AGENTS.md', 'private');
  write('../home/AGENTS.md', 'private');
  assert.equal(json(...args).totals.repeatedComponentBytes, 0);
});

test('policy and broken boundaries stay private in both formats with project plugin setup and Team disabled', t => {
  const { write, run, json, cwd } = fixture(t);
  const text = '<!-- USER:OMX:POLICY:START -->\nprivate\n<!-- USER:OMX:POLICY:END -->\n<!-- OMX:AGENTS:START -->';
  write('AGENTS.md', text);
  write('.omx/setup-scope.json', JSON.stringify({ scope: 'project', installMode: 'plugin', teamMode: 'disabled' }));
  write('.codex/config.toml', 'model_instructions_file = "secret"\n[features]\nhooks = false');
  const args = ['--scope', 'project', '--profile', 'native-child', '--explain', 'team-delegation'];
  const report = json(...args);
  assert.deepEqual(report.sources[0], { id: 'project-agents', scope: 'project', channel: 'native-discovery',
    decision: 'unknown', reasonCode: 'malformed', inputBytes: Buffer.byteLength(text), contributedBytes: null, userPolicyPresent: true });
  assert.equal(report.explanation.decision, 'deferred');
  assert.deepEqual(report.findings.map((f: { code: string }) => f.code), ['malformed-ownership', 'instruction-override', 'hooks-disabled']);
  assert.deepEqual(run(...args).stdout.split('\n').slice(0, 4), [
    'native-child (planned) scope=project install=plugin team=disabled', 'team-delegation deferred',
    'Source Scope Channel InputBytes ContributedBytes Decision Reason',
    `project-agents project native-discovery ${Buffer.byteLength(text)} unknown unknown malformed user-policy-present`,
  ]);
  assert.equal(readFileSync(join(cwd, 'AGENTS.md'), 'utf8'), text);
});

test('default inspection honors explicit CODEX_HOME while scoped inspection isolates its config', t => {
  const { write, json } = fixture(t);
  write('.omx/setup-scope.json', JSON.stringify({ scope: 'project' }));
  write('AGENTS.md', 'Project instructions');
  write('.codex/config.toml', 'project_doc_max_bytes = 100');
  write('../home/config.toml', 'project_doc_max_bytes = 12\nmodel_instructions_file = "secret"');
  const report = json();
  assert.equal(report.projectDocMaxBytes, 12);
  assert.deepEqual(report.findings.map((f: { code: string }) => f.code), ['instruction-override', 'project-budget-exceeded']);
  const project = json('--scope', 'project');
  assert.equal(project.projectDocMaxBytes, 100);
  assert.deepEqual(project.findings, []);
  assert.equal(json('--scope', 'user').projectDocMaxBytes, 12);
});

test('default inspection uses the nearest project config without CODEX_HOME', t => {
  const env: NodeJS.ProcessEnv = { CODEX_HOME: undefined };
  const { write, json, home } = fixture(t, env);
  env.HOME = home;
  write('../home/.codex/config.toml', 'project_doc_max_bytes = 88');
  write('../.omx/setup-scope.json', JSON.stringify({ scope: 'project' }));
  write('../.codex/config.toml', 'project_doc_max_bytes = 42');
  assert.equal(json().projectDocMaxBytes, 42);
  write('.omx/setup-scope.json', JSON.stringify({ scope: 'project' }));
  write('.codex/config.toml', 'project_doc_max_bytes = 24');
  assert.equal(json().projectDocMaxBytes, 24);
});

test('default inspection rejects a symlinked ancestor setup marker before resolving launch config', t => {
  const { cwd, home, run } = fixture(t, { CODEX_HOME: undefined });
  symlinkSync(home, join(dirname(cwd), '.omx'), 'junction');
  const result = run('--json');
  assert.equal(result.status, 1);
  assert.equal(JSON.parse(result.stdout).findings[0].code, 'inspection-incomplete');
  assert.deepEqual(readdirSync(home), []);
});

test('team and worker selectors enforce runtime syntax and distinct length limits', t => {
  const { run, json } = fixture(t);
  const args = ['--profile', 'worker', '--team'];
  const team = 't'.repeat(30);
  const worker = 'w'.repeat(64);
  assert.equal(json(...args, team, '--worker', worker).mode, 'observed-files');
  for (const invalid of [
    ['Bad'], ['bad_team'], [team + 'x'],
    [team, '--worker', 'Bad'], [team, '--worker', 'bad_worker'], [team, '--worker', worker + 'x'],
  ]) {
    const result = run(...args, ...invalid, '--json');
    assert.equal(result.status, 1, invalid.join(' '));
    assert.equal(JSON.parse(result.stdout).findings[0].code, 'invalid-selector');
  }
});

test('invalid UTF-8 in session, shared worker or role files fails without partial byte totals', t => {
  const { cwd, run } = fixture(t);
  const team = ['--profile', 'worker', '--team', 'secret'];
  for (const [file, args] of [
    ['sessions/secret/AGENTS.md', ['--session', 'secret']],
    ['team/secret/worker-agents.md', team],
    ['team/secret/workers/worker-1/AGENTS.md', [...team, '--worker', 'worker-1']],
  ] as const) {
    const path = join(cwd, '.omx/state', file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, Buffer.from([0xff]));
    const result = run(...args, '--json');
    assert.equal(result.status, 1, file);
    const report = JSON.parse(result.stdout);
    assert.equal(report.findings[0].code, 'inspection-incomplete');
    assert.ok(!('totals' in report));
    assert.deepEqual(readFileSync(path), Buffer.from([0xff]));
    rmSync(path);
  }
});

test('counts the UTF-8 BOM and multibyte text in valid overlays', t => {
  const { write, json } = fixture(t);
  const text = '﻿中文 π';
  write('.omx/state/sessions/secret/AGENTS.md', text);
  const { totals } = json('--session', 'secret');
  assert.equal(totals.generatedFileBytes, Buffer.byteLength(text));
  assert.equal(totals.overlayBytes, Buffer.byteLength(text));
});

test('exact session overlay is read without creating state after cleanup', t => {
  const { write, json, cwd } = fixture(t);
  write('.omx/state/sessions/secret/AGENTS.md', 'private π');
  const args = ['--session', 'secret'];
  assert.equal(json(...args).totals.generatedFileBytes, Buffer.byteLength('private π'));
  rmSync(join(cwd, '.omx'), { recursive: true });
  assert.equal(json(...args).totals.generatedFileBytes, null);
  assert.deepEqual(readdirSync(cwd), []);
});

test('nested cwd inherits the authoritative session root without creating local state', t => {
  const { cwd, write, json } = fixture(t, { OMX_SESSION_ID: 'secret' });
  write('../.omx/state/session.json', JSON.stringify({ session_id: 'secret', cwd: dirname(cwd) }));
  write('../.omx/state/sessions/secret/AGENTS.md', 'private π');
  assert.equal(json('--session', 'secret').totals.generatedFileBytes, Buffer.byteLength('private π'));
  assert.deepEqual(readdirSync(cwd), []);
});

test('conflicting authoritative roots fail privately without changing either pointer', t => {
  const { cwd, write, run } = fixture(t, { OMX_SESSION_ID: 'secret' });
  const pointers = ['..', '.'].map(dir => {
    const file = join(dir, '.omx/state/session.json');
    const text = JSON.stringify({ session_id: 'secret', cwd: join(cwd, dir) });
    write(file, text);
    return { file: join(cwd, file), text };
  });
  const result = run('--session', 'secret', '--json');
  assert.equal(result.status, 1);
  assert.equal(JSON.parse(result.stdout).findings[0].code, 'inspection-incomplete');
  for (const { file, text } of pointers) {
    assert.equal(readFileSync(file, 'utf8'), text);
    assert.deepEqual(readdirSync(dirname(file)), ['session.json']);
  }
});

test('ambiguous sessions and stale ownership are reported without exposing selectors or hashes', t => {
  const { write, json } = fixture(t);
  write('../home/AGENTS.md', `${OMX_GENERATED_AGENTS_MARKER}\n${OMX_AGENTS_CONTRACT_HEADING}\nsecret`);
  write('../home/.omx/agents-guidance.json', JSON.stringify({ schemaVersion: 1, scope: 'user', sha256: 'f'.repeat(64) }));
  write('.omx/state/sessions/secret1/AGENTS.md', 'private');
  write('.omx/state/sessions/secret2/AGENTS.md', 'private');
  const report = json('--scope', 'user', '--explain', 'native-delegation');
  assert.equal(report.explanation.decision, 'planned');
  assert.equal(report.totals.generatedFileBytes, null);
  assert.deepEqual(report.findings.map((f: { code: string }) => f.code), ['unverified-managed-region', 'ambiguous-session']);
  assert.doesNotMatch(JSON.stringify(report), /f{64}/);
});

test('unsafe selectors and indirect paths fail without disclosing paths or writing files', t => {
  const { cwd, home, run } = fixture(t);
  symlinkSync(home, join(cwd, '.omx'), 'junction');
  for (const args of [['--session', '../secret'], ['--scope', 'user', '--scope', 'project'], ['--profile', 'worker', '--team', 'secret']]) {
    const result = run(...args, '--json');
    assert.equal(result.status, 1);
    assert.equal(JSON.parse(result.stdout).findings[0].severity, 'error');
  }
  assert.deepEqual(readdirSync(home), []);
});
