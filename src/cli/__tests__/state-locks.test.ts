import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { closeSync, existsSync, openSync, realpathSync } from 'node:fs';
import { link, lstat, mkdir, mkdtemp, readdir, readFile, readlink, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createNativeHookClaimJournalDurability, persistNativeHookClaimJournal } from '../native-hook-claim-journal.js';

const cli = fileURLToPath(new URL('../omx.js', import.meta.url));
const debugRuntime = fileURLToPath(new URL('../../../target/debug/omx-runtime', import.meta.url));
const runtime = process.env.OMX_RUNTIME_BINARY || (existsSync(debugRuntime) ? debugRuntime : 'omx-runtime');
const namespaceName = '.omx-state-locks';
const markerName = `${namespaceName}.identity.json`;
const inspectArgs = ['state', 'locks', 'inspect'];
const writeArgs = ['state', 'write', '--mode', 'ralplan', '--input', '{"active":true}', '--json'];
const darwin = process.platform === 'darwin';

async function fixture(t: TestContext) {
  const root = realpathSync(await mkdtemp(join(tmpdir(), 'omx-state-locks-cli-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const cwd = join(root, 'workspace');
  const home = join(root, 'home');
  await mkdir(cwd);
  await mkdir(home);
  return {
    root,
    cwd,
    home,
    namespace: join(cwd, namespaceName),
    marker: join(cwd, markerName),
    run(args: string[], overrides: Record<string, string | undefined> = {}, workingDirectory = cwd) {
      const result = spawnSync(process.execPath, [cli, ...args], {
        cwd: workingDirectory,
        encoding: 'utf8',
        timeout: 15_000,
        env: {
          PATH: process.env.PATH,
          HOME: home,
          USERPROFILE: home,
          CODEX_HOME: join(home, '.codex'),
          TMPDIR: root,
          OMX_RUNTIME_BINARY: runtime,
          ...overrides,
        },
      });
      assert.ifError(result.error);
      assert.equal(result.signal, null);
      return result;
    },
  };
}

async function snapshot(path: string): Promise<unknown> {
  const stat = await lstat(path, { bigint: true });
  const metadata = [stat.dev, stat.ino, stat.mode, stat.uid, stat.gid, stat.nlink, stat.mtimeNs, stat.ctimeNs, stat.birthtimeNs];
  if (stat.isDirectory()) {
    const children = await Promise.all((await readdir(path)).sort().map(async (name) =>
      [name, await snapshot(join(path, name))]));
    return [metadata, children];
  }
  if (stat.isSymbolicLink()) return [metadata, await readlink(path)];
  return [metadata, stat.isFile() ? await readFile(path) : null];
}

function hasApfsProbe(path: string, binary = runtime): boolean {
  const fd = openSync(path, 'r');
  try {
    const probe = spawnSync(binary, ['namespace-identity'], {
      stdio: ['ignore', 'pipe', 'pipe', fd],
      timeout: 5_000,
    });
    return probe.status === 0;
  } finally {
    closeSync(fd);
  }
}

function assertInspection(
  result: ReturnType<Awaited<ReturnType<typeof fixture>>['run']>,
  status: string,
  severity: 'pass' | 'warn' | 'fail',
) {
  assert.equal(result.stderr, '');
  assert.equal(result.status, severity === 'fail' ? 1 : 0, result.stdout);
  const report = JSON.parse(result.stdout);
  assert.equal(report.status, status);
  assert.equal(report.severity, severity);
  assert.ok(report.message);
}

it('prints lock inspection help and rejects other operations without changing workspace or home', async (t) => {
  const f = await fixture(t);
  const before = await snapshot(f.root);
  const help = f.run([...inspectArgs, '--help']);
  assert.equal(help.status, 0);
  assert.match(help.stdout, /omx state locks inspect \[--json\]/);
  const invalid = f.run(['state', 'locks', 'repair']);
  assert.equal(invalid.status, 1);
  assert.match(invalid.stderr, /omx state locks inspect \[--json\]/);
  const result = f.run([...inspectArgs, '--json']);
  assert.equal(JSON.parse(result.stdout).status, darwin ? 'absent' : 'unsupported');
  assert.deepEqual(await snapshot(f.root), before);
});

it('leaves a recoverable native-hook journal alone during lock inspection', { skip: !darwin }, async (t) => {
  const f = await fixture(t);
  const codexHome = join(f.home, '.codex');
  const canonicalPath = join(codexHome, 'hooks.json');
  const claimPath = join(codexHome, '.hooks.json.omx-claim-test.tmp');
  const bytes = Buffer.from('{"hooks":{}}\n');
  await mkdir(codexHome);
  await writeFile(canonicalPath, bytes);
  await persistNativeHookClaimJournal(codexHome, {
    canonicalPath, claimPath, before: bytes, after: null,
  }, createNativeHookClaimJournalDurability());
  await rename(canonicalPath, claimPath);
  const journalPath = join(codexHome, '.omx', 'native-hook-claim-journal.json');
  const journal = JSON.parse(await readFile(journalPath, 'utf8'));
  await writeFile(journalPath, JSON.stringify({ ...journal, ownerPid: 2_147_483_647 }));

  const before = await snapshot(f.root);
  assertInspection(f.run([...inspectArgs, '--json']), 'absent', 'pass');
  assert.deepEqual(await snapshot(f.root), before);

  const doctor = f.run(['doctor']);
  assert.equal(doctor.status, 0, doctor.stderr || doctor.stdout);
  assert.deepEqual(await readFile(canonicalPath), bytes);
  assert.equal(existsSync(journalPath), false);
});

it('reports writer parity and the same classification in doctor on APFS', { skip: !darwin }, async (t) => {
  const cases = [
    { seed: 'absent', status: 'absent', severity: 'pass', accepts: true },
    { seed: 'valid-v2', status: 'valid-v2', severity: 'pass', accepts: true },
    { seed: 'legacy', status: 'legacy-at-risk', severity: 'warn', accepts: true },
    { seed: 'mismatch', status: 'mismatch', severity: 'fail', accepts: false },
    { seed: 'archived', status: 'mismatch', severity: 'fail', accepts: false },
    { seed: 'malformed', status: 'malformed', severity: 'fail', accepts: false },
    { seed: 'orphan-marker', status: 'incomplete', severity: 'fail', accepts: false },
    { seed: 'orphan-directory', status: 'incomplete', severity: 'fail', accepts: false },
  ] as const;

  for (const entry of cases) {
    await t.test(entry.seed, async (caseContext) => {
      const f = await fixture(caseContext);
      if (!hasApfsProbe(f.cwd)) return caseContext.skip('APFS probe unavailable');
      await mkdir(join(f.cwd, '.omx', 'state'), { recursive: true });
      await mkdir(join(f.home, '.codex'));
      await writeFile(join(f.home, '.codex', 'config.toml'), '[features]\nmulti_agent=true\n');
      if (entry.seed === 'valid-v2') {
        const created = f.run(writeArgs);
        assert.equal(created.status, 0, created.stderr);
      } else if (entry.seed !== 'absent') {
        if (entry.seed !== 'orphan-marker') await mkdir(f.namespace, { mode: 0o700 });
        if (entry.seed === 'legacy' || entry.seed === 'mismatch') {
          const { dev, ino } = await lstat(f.namespace);
          await writeFile(f.marker, `${JSON.stringify({ dev: dev + Number(entry.seed === 'mismatch'), ino })}\n`, { mode: 0o600 });
        } else if (entry.seed === 'archived') {
          await writeFile(f.marker, '{"dev":16777234,"ino":281962150}\n', { mode: 0o600 });
        } else if (entry.seed !== 'orphan-directory') {
          await writeFile(f.marker, 'invalid marker bytes\n', { mode: 0o600 });
        }
      }

      const before = await snapshot(f.root);
      assertInspection(f.run([...inspectArgs, '--json']), entry.status, entry.severity);
      const human = f.run(inspectArgs);
      assert.ok(human.stdout.startsWith(entry.status));
      assert.deepEqual(await snapshot(f.root), before);

      const doctor = f.run(['doctor']);
      const icon = { pass: '[OK]', warn: '[!!]', fail: '[XX]' }[entry.severity];
      assert.ok(doctor.stdout.includes(`${icon} State lock namespace: ${entry.status}`), doctor.stdout);
      assert.equal(doctor.status, entry.accepts ? 0 : 1, doctor.stdout);
      const write = f.run(writeArgs);
      assert.equal(write.status, entry.accepts ? 0 : 1, write.stderr || write.stdout);
      if (!entry.accepts) assert.match(write.stderr, /omx state locks inspect/);
    });
  }
});

it('selects writer roots in precedence order and refuses ambiguous session roots', { skip: !darwin }, async (t) => {
  const f = await fixture(t);
  const teamRoot = join(f.root, 'team', 'custom-state');
  const omxRoot = join(f.root, 'omx');
  const stateRoot = join(f.root, 'state');
  await mkdir(teamRoot, { recursive: true });
  await mkdir(omxRoot);
  await mkdir(stateRoot);
  await writeFile(join(f.root, 'team', markerName), 'orphan marker');
  await writeFile(join(stateRoot, markerName), 'orphan marker');
  const nested = join(f.cwd, 'nested');
  for (const workspace of [f.cwd, nested]) {
    const state = join(workspace, '.omx', 'state');
    await mkdir(state, { recursive: true });
    await writeFile(join(state, 'session.json'), JSON.stringify({ session_id: 'inspection', cwd: workspace, state_root: state }));
  }
  const before = await snapshot(f.root);
  const result = (env: Record<string, string>, cwd?: string) => f.run([...inspectArgs, '--json'], env, cwd);

  assertInspection(result({ OMX_STATE_ROOT: stateRoot }), 'incomplete', 'fail');
  assertInspection(result({ OMX_STATE_ROOT: stateRoot, OMX_ROOT: omxRoot }), 'absent', 'pass');
  assertInspection(result({ OMX_STATE_ROOT: stateRoot, OMX_ROOT: omxRoot, OMX_TEAM_STATE_ROOT: teamRoot }), 'incomplete', 'fail');
  assertInspection(result({ OMX_SESSION_ID: 'inspection' }, nested), 'unavailable', 'fail');
  assert.deepEqual(await snapshot(f.root), before);

  const doctor = f.run(['doctor'], { OMX_SESSION_ID: 'inspection' }, nested);
  assert.equal(doctor.status, 1, doctor.stdout);
  assert.match(doctor.stdout, /\[XX\] State lock namespace: unavailable/);
});

it('does not fall back when a matching ancestor has indeterminate identity', { skip: !darwin }, async (t) => {
  const f = await fixture(t);
  const nested = join(f.cwd, 'nested');
  await mkdir(nested);
  const state = join(f.cwd, '.omx', 'state');
  await mkdir(state, { recursive: true });
  await writeFile(join(state, 'session.json'), JSON.stringify({
    session_id: 'inspection',
    cwd: f.cwd,
    state_root: state,
    identity_schema_version: 2,
  }));
  const env = { OMX_SESSION_ID: 'inspection' };
  const before = await snapshot(f.root);
  assertInspection(f.run([...inspectArgs, '--json'], env, nested), 'unavailable', 'fail');
  assert.deepEqual(await snapshot(f.root), before);
  const doctor = f.run(['doctor'], env, nested);
  assert.equal(doctor.status, 1, doctor.stdout);
  assert.match(doctor.stdout, /\[XX\] State lock namespace: unavailable/);
});

it('ends a process identity probe that ignores SIGTERM', { skip: !darwin }, async (t) => {
  const f = await fixture(t);
  const state = join(f.cwd, '.omx', 'state');
  await mkdir(state, { recursive: true });
  await writeFile(join(state, 'session.json'), JSON.stringify({
    session_id: 'inspection',
    cwd: f.cwd,
    state_root: state,
    platform: 'darwin',
    pid: process.pid,
    identity_schema_version: 2,
    process_identity: { platform: 'darwin', birth: '1.000001' },
  }));
  const probe = join(f.root, 'slow-runtime');
  const started = join(f.root, 'probe-started');
  const finished = join(f.root, 'probe-finished');
  await writeFile(probe, [
    '#!/usr/bin/env node',
    "const { writeFileSync } = require('node:fs');",
    "if (process.argv[2] !== 'process-identity') process.exit(1);",
    "process.on('SIGTERM', () => {});",
    `writeFileSync(${JSON.stringify(started)}, '');`,
    `setTimeout(() => writeFileSync(${JSON.stringify(finished)}, ''), 8_000);`,
    '',
  ].join('\n'), { mode: 0o700 });
  const result = f.run([...inspectArgs, '--json'], { OMX_SESSION_ID: 'inspection', OMX_RUNTIME_BINARY: probe });
  assertInspection(result, 'unavailable', 'fail');
  assert.equal(existsSync(started), true);
  assert.equal(existsSync(finished), false);
});

it('rejects links and nonregular selector pointers and reports a missing native probe', { skip: !darwin }, async (t) => {
  const f = await fixture(t);
  await mkdir(f.namespace, { mode: 0o700 });
  const store = join(f.cwd, 'marker-bytes');
  await writeFile(store, 'invalid marker');
  const inspect = (env?: Record<string, string>) => f.run([...inspectArgs, '--json'], env);
  await symlink(store, f.marker);
  assertInspection(inspect(), 'unsafe', 'fail');
  await rm(f.marker);
  await link(store, f.marker);
  assertInspection(inspect(), 'unsafe', 'fail');
  await rm(f.marker);
  const { dev, ino } = await lstat(f.namespace);
  await writeFile(f.marker, `${JSON.stringify({ dev, ino })}\n`, { mode: 0o600 });
  assertInspection(inspect({ OMX_RUNTIME_BINARY: join(f.root, 'missing-tool') }), 'unavailable', 'fail');
  const state = join(f.cwd, '.omx', 'state');
  await mkdir(state, { recursive: true });
  const fifo = spawnSync('/usr/bin/mkfifo', [join(state, 'session.json')]);
  assert.equal(fifo.status, 0, fifo.stderr.toString());
  const before = await snapshot(f.root);
  assertInspection(inspect({ OMX_SESSION_ID: 'inspection' }), 'unavailable', 'fail');
  assert.deepEqual(await snapshot(f.root), before);
  if (hasApfsProbe(f.cwd)) {
    assertInspection(inspect(), 'legacy-at-risk', 'warn');
    const doctor = f.run(['doctor']);
    assert.equal(doctor.status, 0, doctor.stdout);
    assert.match(doctor.stdout, /State root\/session binding: .*read-error/);
    assert.match(doctor.stdout, /\[!!\] State lock namespace: legacy-at-risk/);
  }
  const selectedDoctor = f.run(['doctor'], { OMX_SESSION_ID: 'inspection' });
  assert.equal(selectedDoctor.status, 1, selectedDoctor.stdout);
  assert.match(selectedDoctor.stdout, /\[XX\] State lock namespace: unavailable/);
});

it('ignores a nonregular runtime cache checksum without hanging', { skip: !darwin }, async (t) => {
  const f = await fixture(t);
  await mkdir(f.namespace, { mode: 0o700 });
  const { dev, ino } = await lstat(f.namespace);
  await writeFile(f.marker, `${JSON.stringify({ dev, ino })}\n`, { mode: 0o600 });
  const { version } = JSON.parse(await readFile(new URL('../../../package.json', import.meta.url), 'utf8'));
  const cache = join(f.home, '.cache', 'oh-my-codex', 'native', version, `darwin-${process.arch}`, 'omx-runtime');
  await mkdir(cache, { recursive: true });
  await writeFile(join(cache, 'omx-runtime'), 'invalid cached runtime');
  const fifo = spawnSync('/usr/bin/mkfifo', [join(cache, 'omx-runtime.sha256')]);
  assert.equal(fifo.status, 0, fifo.stderr.toString());

  const before = await snapshot(f.root);
  const result = f.run([...inspectArgs, '--json'], { OMX_RUNTIME_BINARY: undefined });
  if (hasApfsProbe(f.cwd, debugRuntime)) {
    assertInspection(result, 'legacy-at-risk', 'warn');
  } else {
    const { status } = JSON.parse(result.stdout);
    assert.ok(status === 'legacy-at-risk' || status === 'unavailable', result.stdout);
  }
  assert.deepEqual(await snapshot(f.root), before);
});
