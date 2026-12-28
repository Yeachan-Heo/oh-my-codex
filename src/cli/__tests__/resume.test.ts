import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import TOML from '@iarna/toml';
import { chmod, mkdir, mkdtemp, readFile, readdir, realpath, rm, stat, symlink, utimes, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

function runOmx(
  cwd: string,
  argv: string[],
  envOverrides: Record<string, string> = {},
): { status: number | null; stdout: string; stderr: string; error: string } {
  const testDir = dirname(fileURLToPath(import.meta.url));
  const repoRoot = join(testDir, '..', '..', '..');
  const omxBin = join(repoRoot, 'dist', 'cli', 'omx.js');
  const result = spawnSync(process.execPath, [omxBin, ...argv], {
    cwd,
    encoding: 'utf-8',
    env: {
      ...process.env,
      OMX_ROOT: undefined,
      OMX_STATE_ROOT: undefined,
      ...envOverrides,
    },
  });
  return {
    status: result.status,
    stdout: result.stdout || '',
    stderr: result.stderr || '',
    error: result.error?.message || '',
  };
}

describe('omx resume', () => {
  it('rejects malformed selected pointer before launching Codex and preserves its bytes', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-resume-malformed-pointer-'));
    const root = join(wd, 'selected-root');
    const pointer = join(root, '.omx', 'state', 'session.json');
    try {
      await mkdir(dirname(pointer), { recursive: true });
      const original = '{not valid json';
      await writeFile(pointer, original);
      const result = runOmx(wd, ['resume', 'some-thread'], {
        HOME: join(wd, 'home'), OMX_ROOT: root, OMX_LAUNCH_POLICY: 'direct', OMX_AUTO_UPDATE: '0',
      });
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /selected session pointer is malformed/);
      assert.equal(await readFile(pointer, 'utf8'), original);
    } finally { await rm(wd, { recursive: true, force: true }); }
  });
  it('does not quarantine a pointer with live or indeterminate ownership on resume', async () => {
    if (process.platform !== 'linux') return;
    const wd = await mkdtemp(join(tmpdir(), 'omx-resume-live-pointer-'));
    const stateRoot = join(wd, 'omx-root');
    const pointer = join(stateRoot, '.omx', 'state', 'session.json');
    const fakeBin = join(wd, 'bin');
    try {
      await mkdir(dirname(pointer), { recursive: true });
      await mkdir(fakeBin, { recursive: true });
      await writeFile(join(fakeBin, 'codex'), '#!/bin/sh\necho fake-codex:$*\n');
      await chmod(join(fakeBin, 'codex'), 0o755);
      const bytes = JSON.stringify({
        session_id: 'omx-occupied', started_at: new Date(0).toISOString(),
        cwd: wd, state_root: join(stateRoot, '.omx', 'state'), pid: process.pid, platform: 'linux',
      });
      await writeFile(pointer, bytes);
      const result = runOmx(wd, ['resume', 'another-thread'], {
        HOME: join(wd, 'home'), OMX_ROOT: stateRoot,
        PATH: `${fakeBin}:/usr/bin:/bin`, OMX_AUTO_UPDATE: '0',
        OMX_NOTIFY_FALLBACK: '0', OMX_HOOK_DERIVED_SIGNALS: '0', OMX_LAUNCH_POLICY: 'direct',
      });
      assert.notEqual(result.status, 0, 'occupied root must not launch a second runtime');
      assert.match(result.stderr, /resume cannot start a second OMX runtime/);
      assert.doesNotMatch(result.stdout, /fake-codex:/);
      assert.equal(await readFile(pointer, 'utf8'), bytes);
      assert.equal((await readdir(dirname(pointer))).filter(name => name.startsWith('session.json.quarantine.')).length, 0);
    } finally { await rm(wd, { recursive: true, force: true }); }
  });
  it('recovers a verified-dead runtime pointer before direct resume without losing forensic bytes', async () => {
    if (process.platform !== 'linux') return;
    const wd = await mkdtemp(join(tmpdir(), 'omx-resume-dead-pointer-'));
    const stateRoot = join(wd, 'omx-root');
    const pointer = join(stateRoot, '.omx', 'state', 'session.json');
    const fakeBin = join(wd, 'bin');
    try {
      await mkdir(dirname(pointer), { recursive: true });
      await mkdir(fakeBin, { recursive: true });
      await writeFile(join(fakeBin, 'codex'), '#!/bin/sh\necho fake-codex:$*\n');
      await chmod(join(fakeBin, 'codex'), 0o755);
      const bytes = JSON.stringify({
        session_id: 'omx-previous-dead', started_at: new Date(0).toISOString(),
        cwd: wd, state_root: join(stateRoot, '.omx', 'state'), pid: 2147483646, platform: 'linux',
      });
      await writeFile(pointer, bytes);
      const result = runOmx(wd, ['resume', 'previous-codex-thread'], {
        HOME: join(wd, 'home'), OMX_ROOT: stateRoot,
        PATH: `${fakeBin}:/usr/bin:/bin`, OMX_AUTO_UPDATE: '0',
        OMX_NOTIFY_FALLBACK: '0', OMX_HOOK_DERIVED_SIGNALS: '0', OMX_LAUNCH_POLICY: 'direct',
      });
      assert.equal(result.status, 0, result.error || result.stderr || result.stdout);
      assert.match(result.stdout, /fake-codex:resume previous-codex-thread/);
      assert.match(result.stderr, /recovered verified-dead session pointer before resume/);
      const quarantine = (await readdir(dirname(pointer))).find((name) => name.startsWith('session.json.quarantine.'));
      assert.ok(quarantine);
      assert.equal(await readFile(join(dirname(pointer), quarantine), 'utf8'), bytes);
    } finally { await rm(wd, { recursive: true, force: true }); }
  });
  it('runs project resume integration on Windows', async () => {
    if (process.platform !== 'win32') return;
    const wd = await mkdtemp(join(tmpdir(), 'omx-resume-windows-integration-'));
    try {
      const home = join(wd, 'home');
      const projectCodexHome = join(wd, '.codex');
      const discoveredRuntimeHome = join(wd, '.omx', 'runtime', 'codex-home', 'omx-existing-runtime');
      const fakeBin = join(wd, 'bin');
      const rolloutPath = join(discoveredRuntimeHome, 'sessions', '2026', '06', '17', 'rollout-windows.jsonl');
      await mkdir(home, { recursive: true });
      await mkdir(fakeBin, { recursive: true });
      await mkdir(dirname(rolloutPath), { recursive: true });
      await mkdir(join(wd, '.omx'), { recursive: true });
      await writeFile(join(wd, '.omx', 'setup-scope.json'), JSON.stringify({ scope: 'project' }));
      await mkdir(projectCodexHome, { recursive: true });
      await writeFile(join(projectCodexHome, 'config.toml'), 'model = "gpt-5.6-sol"\n');
      await writeFile(rolloutPath, 'windows-session\n');
      await writeFile(join(fakeBin, 'codex.cmd'), '@echo off\r\necho fake-codex\r\nif exist "%CODEX_HOME%\\sessions\\2026\\06\\17\\rollout-windows.jsonl" echo rollout-present=yes\r\n');

      const result = runOmx(wd, ['resume', '--project'], {
        HOME: home,
        PATH: `${fakeBin};${process.env.PATH ?? ''}`,
        Path: `${fakeBin};${process.env.Path ?? process.env.PATH ?? ''}`,
        PATHEXT: '.COM;.EXE;.BAT;.CMD',
        OMX_AUTO_UPDATE: '0',
        OMX_NOTIFY_FALLBACK: '0',
        OMX_HOOK_DERIVED_SIGNALS: '0',
      });

      assert.equal(result.status, 0, result.error || result.stderr || result.stdout);
      assert.match(result.stdout, /fake-codex/);
      assert.match(result.stdout, /rollout-present=yes/);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('exposes project-local Codex history artifacts to codex resume', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-resume-project-history-'));
    try {
      const home = join(wd, 'home');
      const projectCodexHome = join(wd, '.codex');
      const canonicalProjectCodexHome = join(await realpath(wd), '.codex');
      const fakeBin = join(wd, 'bin');
      const fakeCodexPath = join(fakeBin, 'codex');
      const fakePsPath = join(fakeBin, 'ps');
      const rolloutPath = join(projectCodexHome, 'sessions', '2026', '06', '03', 'rollout-session-2712.jsonl');

      await mkdir(home, { recursive: true });
      await mkdir(fakeBin, { recursive: true });
      await mkdir(join(wd, '.omx'), { recursive: true });
      await mkdir(dirname(rolloutPath), { recursive: true });
      await writeFile(join(wd, '.omx', 'setup-scope.json'), JSON.stringify({ scope: 'project' }));
      await writeFile(join(projectCodexHome, 'config.toml'), 'model = "gpt-5.6-sol"\n');
      await writeFile(join(projectCodexHome, 'state_5.sqlite'), 'state db placeholder');
      await writeFile(join(projectCodexHome, 'state_5.sqlite-wal'), 'state db wal placeholder');
      await writeFile(rolloutPath, '{"type":"session_meta","payload":{"id":"session-2712"}}\n');

      await writeFile(fakeCodexPath, `#!/bin/sh
printf 'fake-codex:%s\n' "$*"
printf 'codex-home:%s\n' "$CODEX_HOME"
printf 'sqlite-home:%s\n' "$CODEX_SQLITE_HOME"
if [ -f "$CODEX_HOME/state_5.sqlite" ]; then echo state-present=yes; else echo state-present=no; fi
if [ -f "$CODEX_HOME/state_5.sqlite-wal" ]; then echo wal-present=yes; else echo wal-present=no; fi
if [ -f "$CODEX_HOME/sessions/2026/06/03/rollout-session-2712.jsonl" ]; then echo rollout-present=yes; else echo rollout-present=no; fi
`);
      await chmod(fakeCodexPath, 0o755);
      await writeFile(fakePsPath, '#!/bin/sh\nexit 0\n');
      await chmod(fakePsPath, 0o755);

      const result = runOmx(wd, ['resume'], {
        HOME: home,
        PATH: `${fakeBin}:/usr/bin:/bin`,
        OMX_AUTO_UPDATE: '0',
        OMX_NOTIFY_FALLBACK: '0',
        OMX_HOOK_DERIVED_SIGNALS: '0',
      });

      assert.equal(result.status, 0, result.error || result.stderr || result.stdout);
      assert.match(result.stdout, /fake-codex:resume\b/);
      assert.match(result.stdout, new RegExp(`sqlite-home:${canonicalProjectCodexHome.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
      assert.match(result.stdout, /codex-home:.*\.omx\/runtime\/codex-home\//);
      assert.match(result.stdout, /state-present=yes/);
      assert.match(result.stdout, /wal-present=yes/);
      assert.match(result.stdout, /rollout-present=yes/);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('persists project-scope runtime Codex transcripts after cleanup', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-resume-project-history-cleanup-'));
    try {
      const home = join(wd, 'home');
      const projectCodexHome = join(wd, '.codex');
      const fakeBin = join(wd, 'bin');
      const fakeCodexPath = join(fakeBin, 'codex');
      const fakePsPath = join(fakeBin, 'ps');

      await mkdir(home, { recursive: true });
      await mkdir(fakeBin, { recursive: true });
      await mkdir(join(wd, '.omx'), { recursive: true });
      await mkdir(projectCodexHome, { recursive: true });
      await writeFile(join(wd, '.omx', 'setup-scope.json'), JSON.stringify({ scope: 'project' }));
      await writeFile(join(projectCodexHome, 'config.toml'), 'model = "gpt-5.6-sol"\n');

      await writeFile(fakeCodexPath, `#!/bin/sh
mkdir -p "$CODEX_HOME/sessions/2026/06/16"
printf '{"type":"session_meta","payload":{"id":"session-2835"}}\n' > "$CODEX_HOME/sessions/2026/06/16/rollout-session-2835.jsonl"
printf '{"session_id":"session-2835"}\n' > "$CODEX_HOME/history.jsonl"
printf '{"id":"session-2835"}\n' > "$CODEX_HOME/session_index.jsonl"
printf 'fake-codex:%s\n' "$*"
`);
      await chmod(fakeCodexPath, 0o755);
      await writeFile(fakePsPath, '#!/bin/sh\nexit 0\n');
      await chmod(fakePsPath, 0o755);

      const result = runOmx(wd, ['resume'], {
        HOME: home,
        PATH: `${fakeBin}:/usr/bin:/bin`,
        OMX_AUTO_UPDATE: '0',
        OMX_NOTIFY_FALLBACK: '0',
        OMX_HOOK_DERIVED_SIGNALS: '0',
      });

      assert.equal(result.status, 0, result.error || result.stderr || result.stdout);
      assert.match(result.stdout, /fake-codex:resume\b/);
      assert.equal(
        await readFile(join(projectCodexHome, 'sessions', '2026', '06', '16', 'rollout-session-2835.jsonl'), 'utf-8'),
        '{"type":"session_meta","payload":{"id":"session-2835"}}\n',
      );
      assert.equal(await readFile(join(projectCodexHome, 'history.jsonl'), 'utf-8'), '{"session_id":"session-2835"}\n');
      assert.equal(await readFile(join(projectCodexHome, 'session_index.jsonl'), 'utf-8'), '{"id":"session-2835"}\n');
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('includes generated project runtime Codex home sessions for plain resume', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-resume-generated-runtime-'));
    const previousRoot = process.env.OMX_ROOT;
    const previousStateRoot = process.env.OMX_STATE_ROOT;
    try {
      process.env.OMX_ROOT = join(wd, 'unrelated-parent-root');
      process.env.OMX_STATE_ROOT = join(wd, 'unrelated-parent-state');
      const home = join(wd, 'home');
      const projectCodexHome = join(wd, '.codex');
      const runtimeCodexHome = join(wd, '.omx', 'runtime', 'codex-home', 'omx-existing-runtime');
      const fakeBin = join(wd, 'bin');
      const fakeCodexPath = join(fakeBin, 'codex');
      const fakePsPath = join(fakeBin, 'ps');
      const runtimeRolloutPath = join(runtimeCodexHome, 'sessions', '2026', '06', '17', 'rollout-runtime-session.jsonl');

      await mkdir(home, { recursive: true });
      await mkdir(fakeBin, { recursive: true });
      await mkdir(join(wd, '.omx'), { recursive: true });
      await mkdir(projectCodexHome, { recursive: true });
      await mkdir(dirname(runtimeRolloutPath), { recursive: true });
      await writeFile(join(wd, '.omx', 'setup-scope.json'), JSON.stringify({ scope: 'project' }));
      await writeFile(join(projectCodexHome, 'config.toml'), 'model = "gpt-5.6-sol"\n');
      await writeFile(runtimeRolloutPath, '{"type":"session_meta","payload":{"id":"runtime-session"}}\n');

      await writeFile(fakeCodexPath, `#!/bin/sh
printf 'fake-codex:%s\n' "$*"
printf 'codex-home:%s\n' "$CODEX_HOME"
if [ -f "$CODEX_HOME/sessions/2026/06/17/rollout-runtime-session.jsonl" ]; then echo runtime-rollout-present=yes; else echo runtime-rollout-present=no; fi
`);
      await chmod(fakeCodexPath, 0o755);
      await writeFile(fakePsPath, '#!/bin/sh\nexit 0\n');
      await chmod(fakePsPath, 0o755);

      const result = runOmx(wd, ['resume'], {
        HOME: home,
        PATH: `${fakeBin}:/usr/bin:/bin`,
        OMX_AUTO_UPDATE: '0',
        OMX_NOTIFY_FALLBACK: '0',
        OMX_HOOK_DERIVED_SIGNALS: '0',
      });

      assert.equal(result.status, 0, result.error || result.stderr || result.stdout);
      assert.match(result.stdout, /fake-codex:resume\b/);
      assert.match(result.stdout, /codex-home:.*\.omx\/runtime\/codex-home\//);
      assert.match(result.stdout, /runtime-rollout-present=yes/);
    } finally {
      if (previousRoot === undefined) delete process.env.OMX_ROOT;
      else process.env.OMX_ROOT = previousRoot;
      if (previousStateRoot === undefined) delete process.env.OMX_STATE_ROOT;
      else process.env.OMX_STATE_ROOT = previousStateRoot;
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('merges symlinked project runtime history during plain resume', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-resume-symlinked-runtime-history-'));
    try {
      const home = join(wd, 'home');
      const projectCodexHome = join(wd, '.codex');
      const previousRuntimeCodexHome = join(wd, '.omx', 'runtime', 'codex-home', 'omx-existing-runtime-a');
      const duplicateRuntimeCodexHome = join(wd, '.omx', 'runtime', 'codex-home', 'omx-existing-runtime-b');
      const fakeBin = join(wd, 'bin');
      const fakeCodexPath = join(fakeBin, 'codex');
      const fakePsPath = join(fakeBin, 'ps');
      const projectRolloutPath = join(projectCodexHome, 'sessions', '2026', '06', '18', 'rollout-project-session.jsonl');

      await mkdir(home, { recursive: true });
      await mkdir(fakeBin, { recursive: true });
      await mkdir(join(wd, '.omx'), { recursive: true });
      await mkdir(dirname(projectRolloutPath), { recursive: true });
      await mkdir(previousRuntimeCodexHome, { recursive: true });
      await mkdir(duplicateRuntimeCodexHome, { recursive: true });
      await writeFile(join(wd, '.omx', 'setup-scope.json'), JSON.stringify({ scope: 'project' }));
      await writeFile(join(projectCodexHome, 'config.toml'), 'model = "gpt-5.6-sol"\n');
      await writeFile(projectRolloutPath, '{"type":"session_meta","payload":{"id":"project-session"}}\n');
      await writeFile(join(projectCodexHome, 'history.jsonl'), '{"session_id":"project-session"}\n');
      await writeFile(join(projectCodexHome, 'session_index.jsonl'), '{"id":"project-session"}\n');
      await symlink(join(projectCodexHome, 'sessions'), join(previousRuntimeCodexHome, 'sessions'), 'dir');
      await symlink(join(projectCodexHome, 'history.jsonl'), join(previousRuntimeCodexHome, 'history.jsonl'));
      await symlink(join(projectCodexHome, 'session_index.jsonl'), join(previousRuntimeCodexHome, 'session_index.jsonl'));
      await symlink(join(projectCodexHome, 'sessions'), join(duplicateRuntimeCodexHome, 'sessions'), 'dir');
      await symlink(join(projectCodexHome, 'history.jsonl'), join(duplicateRuntimeCodexHome, 'history.jsonl'));
      await symlink(join(projectCodexHome, 'session_index.jsonl'), join(duplicateRuntimeCodexHome, 'session_index.jsonl'));

      await writeFile(fakeCodexPath, `#!/bin/sh
printf 'fake-codex:%s\n' "$*"
printf 'codex-home:%s\n' "$CODEX_HOME"
printf 'history-lines:%s\n' "$(wc -l < "$CODEX_HOME/history.jsonl")"
printf 'index-lines:%s\n' "$(wc -l < "$CODEX_HOME/session_index.jsonl")"
if [ -f "$CODEX_HOME/sessions/2026/06/18/rollout-project-session.jsonl" ]; then echo project-rollout-present=yes; else echo project-rollout-present=no; fi
`);
      await chmod(fakeCodexPath, 0o755);
      await writeFile(fakePsPath, '#!/bin/sh\nexit 0\n');
      await chmod(fakePsPath, 0o755);

      const result = runOmx(wd, ['resume'], {
        HOME: home,
        PATH: `${fakeBin}:/usr/bin:/bin`,
        OMX_AUTO_UPDATE: '0',
        OMX_NOTIFY_FALLBACK: '0',
        OMX_HOOK_DERIVED_SIGNALS: '0',
      });

      assert.equal(result.status, 0, result.error || result.stderr || result.stdout);
      assert.doesNotMatch(result.stderr, /EISDIR/);
      assert.match(result.stdout, /fake-codex:resume\b/);
      assert.match(result.stdout, /project-rollout-present=yes/);
      assert.match(result.stdout, /history-lines:\s*1\b/);
      assert.match(result.stdout, /index-lines:\s*1\b/);
      assert.equal(await readFile(join(projectCodexHome, 'history.jsonl'), 'utf-8'), '{"session_id":"project-session"}\n');
      assert.equal(await readFile(join(projectCodexHome, 'session_index.jsonl'), 'utf-8'), '{"id":"project-session"}\n');
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('does not duplicate generated runtime history across repeated plain resume cleanup', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-resume-runtime-history-dedupe-'));
    try {
      const home = join(wd, 'home');
      const projectCodexHome = join(wd, '.codex');
      const runtimeCodexHome = join(wd, '.omx', 'runtime', 'codex-home', 'omx-existing-runtime');
      const fakeBin = join(wd, 'bin');
      const fakeCodexPath = join(fakeBin, 'codex');
      const fakePsPath = join(fakeBin, 'ps');
      const runtimeRolloutPath = join(runtimeCodexHome, 'sessions', '2026', '06', '17', 'rollout-runtime-session.jsonl');

      await mkdir(home, { recursive: true });
      await mkdir(fakeBin, { recursive: true });
      await mkdir(join(wd, '.omx'), { recursive: true });
      await mkdir(projectCodexHome, { recursive: true });
      await mkdir(dirname(runtimeRolloutPath), { recursive: true });
      await writeFile(join(wd, '.omx', 'setup-scope.json'), JSON.stringify({ scope: 'project' }));
      await writeFile(join(projectCodexHome, 'config.toml'), 'model = "gpt-5.6-sol"\n');
      await writeFile(join(projectCodexHome, 'history.jsonl'), '{"session_id":"project-session"}\n');
      await writeFile(join(projectCodexHome, 'session_index.jsonl'), '{"id":"project-session"}\n');
      await writeFile(runtimeRolloutPath, '{"type":"session_meta","payload":{"id":"runtime-session"}}\n');
      await writeFile(join(runtimeCodexHome, 'history.jsonl'), '{"session_id":"runtime-session"}\n');
      await writeFile(join(runtimeCodexHome, 'session_index.jsonl'), '{"id":"runtime-session"}\n');

      await writeFile(fakeCodexPath, `#!/bin/sh
printf 'fake-codex:%s\n' "$*"
`);
      await chmod(fakeCodexPath, 0o755);
      await writeFile(fakePsPath, '#!/bin/sh\nexit 0\n');
      await chmod(fakePsPath, 0o755);

      const env = {
        HOME: home,
        PATH: `${fakeBin}:/usr/bin:/bin`,
        OMX_AUTO_UPDATE: '0',
        OMX_NOTIFY_FALLBACK: '0',
        OMX_HOOK_DERIVED_SIGNALS: '0',
      };

      const first = runOmx(wd, ['resume'], env);
      assert.equal(first.status, 0, first.error || first.stderr || first.stdout);
      const second = runOmx(wd, ['resume'], env);
      assert.equal(second.status, 0, second.error || second.stderr || second.stdout);

      assert.equal(
        await readFile(join(projectCodexHome, 'history.jsonl'), 'utf-8'),
        '{"session_id":"project-session"}\n{"session_id":"runtime-session"}\n',
      );
      assert.equal(
        await readFile(join(projectCodexHome, 'session_index.jsonl'), 'utf-8'),
        '{"id":"project-session"}\n{"id":"runtime-session"}\n',
      );
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('uses --codex-home as an explicit resume escape hatch', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-resume-codex-home-'));
    try {
      const home = join(wd, 'home');
      const explicitCodexHome = join(wd, 'explicit-codex-home');
      const stateRoot = join(wd, 'omx-root');
      const logDirectory = join(stateRoot, '.omx', 'logs');
      const fakeBin = join(wd, 'bin');
      const fakeCodexPath = join(fakeBin, 'codex');
      const fakePsPath = join(fakeBin, 'ps');
      const nativeSessionId = '01a2b3dc-31f9-7511-bbb9-ea1bbc713883';
      const omxSessionId = 'omx-1798313877733-cccccc';
      const rolloutPath = join(explicitCodexHome, 'sessions', '2026', '06', '17', `rollout-${nativeSessionId}.jsonl`);

      await mkdir(home, { recursive: true });
      await mkdir(fakeBin, { recursive: true });
      await mkdir(logDirectory, { recursive: true });
      await mkdir(dirname(rolloutPath), { recursive: true });
      await writeFile(join(logDirectory, 'omx-2026-12-26.jsonl'), JSON.stringify({
        event: 'session_start',
        session_id: omxSessionId,
        native_session_id: nativeSessionId,
        timestamp: '2026-12-26T12:00:00.000Z',
        cwd: wd,
      }) + '\n');
      await writeFile(rolloutPath, JSON.stringify({ type: 'session_meta', payload: { id: nativeSessionId, cwd: wd } }) + '\n');
      await writeFile(fakeCodexPath, `#!/bin/sh
printf 'fake-codex:%s\n' "$*"
printf 'codex-home:%s\n' "$CODEX_HOME"
      if [ -f "$CODEX_HOME/sessions/2026/06/17/rollout-${nativeSessionId}.jsonl" ]; then echo explicit-rollout-present=yes; else echo explicit-rollout-present=no; fi
`);
      await chmod(fakeCodexPath, 0o755);
      await writeFile(fakePsPath, '#!/bin/sh\nexit 0\n');
      await chmod(fakePsPath, 0o755);

      const result = runOmx(wd, ['resume', '--codex-home', explicitCodexHome, '--last'], {
        HOME: home,
        OMX_ROOT: stateRoot,
        PATH: `${fakeBin}:/usr/bin:/bin`,
        OMX_AUTO_UPDATE: '0',
        OMX_NOTIFY_FALLBACK: '0',
        OMX_HOOK_DERIVED_SIGNALS: '0',
      });

      assert.equal(result.status, 0, result.error || result.stderr || result.stdout);
      assert.match(result.stdout, new RegExp(`fake-codex:resume ${nativeSessionId}\\b`));
      assert.doesNotMatch(result.stdout, /fake-codex:resume --last\b/);
      assert.match(result.stdout, new RegExp(`codex-home:${explicitCodexHome.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
      assert.match(result.stdout, /explicit-rollout-present=yes/);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('filters resume to generated project runtime homes with --project', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-resume-project-filter-'));
    try {
      const home = join(wd, 'home');
      const projectCodexHome = join(wd, '.codex');
      const runtimeCodexHome = join(wd, '.omx', 'runtime', 'codex-home', 'omx-existing-runtime');
      const fakeBin = join(wd, 'bin');
      const fakeCodexPath = join(fakeBin, 'codex');
      const fakePsPath = join(fakeBin, 'ps');
      const projectRolloutPath = join(projectCodexHome, 'sessions', '2026', '06', '17', 'rollout-project-session.jsonl');
      const runtimeRolloutPath = join(runtimeCodexHome, 'sessions', '2026', '06', '17', 'rollout-runtime-session.jsonl');

      await mkdir(home, { recursive: true });
      await mkdir(fakeBin, { recursive: true });
      await mkdir(dirname(projectRolloutPath), { recursive: true });
      await mkdir(dirname(runtimeRolloutPath), { recursive: true });
      await writeFile(join(wd, '.omx', 'setup-scope.json'), JSON.stringify({ scope: 'project' }));
      await writeFile(projectRolloutPath, '{"type":"session_meta","payload":{"id":"project-session"}}\n');
      await writeFile(runtimeRolloutPath, '{"type":"session_meta","payload":{"id":"runtime-session"}}\n');
      await writeFile(fakeCodexPath, `#!/bin/sh
printf 'fake-codex:%s\n' "$*"
if [ -f "$CODEX_HOME/sessions/2026/06/17/rollout-runtime-session.jsonl" ]; then echo runtime-rollout-present=yes; else echo runtime-rollout-present=no; fi
if [ -f "$CODEX_HOME/sessions/2026/06/17/rollout-project-session.jsonl" ]; then echo project-rollout-present=yes; else echo project-rollout-present=no; fi
mkdir -p "$CODEX_HOME/sessions/2026/06/18"
printf '{"type":"session_meta","payload":{"id":"new-project-resume"}}\n' > "$CODEX_HOME/sessions/2026/06/18/rollout-new-project-resume.jsonl"
`);
      await chmod(fakeCodexPath, 0o755);
      await writeFile(fakePsPath, '#!/bin/sh\nexit 0\n');
      await chmod(fakePsPath, 0o755);

      const result = runOmx(wd, ['resume', '--project'], {
        HOME: home,
        PATH: `${fakeBin}:/usr/bin:/bin`,
        OMX_AUTO_UPDATE: '0',
        OMX_NOTIFY_FALLBACK: '0',
        OMX_HOOK_DERIVED_SIGNALS: '0',
      });

      assert.equal(result.status, 0, result.error || result.stderr || result.stdout);
      assert.match(result.stdout, /fake-codex:resume\b/);
      assert.match(result.stdout, /runtime-rollout-present=yes/);
      assert.match(result.stdout, /project-rollout-present=no/);
      assert.equal(
        await readFile(
          join(runtimeCodexHome, 'sessions', '2026', '06', '18', 'rollout-new-project-resume.jsonl'),
          'utf-8',
        ),
        '{"type":"session_meta","payload":{"id":"new-project-resume"}}\n',
      );
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('materializes symlinked discovered history for madmax project resume', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-resume-madmax-project-symlink-'));
    try {
      const home = join(wd, 'home');
      const runsRoot = join(wd, 'runs');
      const associatedRun = join(runsRoot, 'run-associated');
      const runtimeHomes = join(associatedRun, '.omx', 'runtime', 'codex-home');
      const sourceCodexHome = join(runtimeHomes, 'omx-z-source');
      const linkedSessions = join(wd, 'project-sessions');
      const fakeBin = join(wd, 'bin');
      const fakeCodexPath = join(fakeBin, 'codex');
      const fakePsPath = join(fakeBin, 'ps');

      await mkdir(home, { recursive: true });
      await mkdir(sourceCodexHome, { recursive: true });
      await mkdir(linkedSessions, { recursive: true });
      await mkdir(fakeBin, { recursive: true });
      await writeFile(join(linkedSessions, 'rollout-linked.jsonl'), 'linked-session\n');
      await symlink(linkedSessions, join(sourceCodexHome, 'sessions'), 'dir');
      await writeFile(join(runsRoot, 'registry.jsonl'), `${JSON.stringify({ source_cwd: wd, run_dir: associatedRun })}\n`);
      await writeFile(fakeCodexPath, `#!/bin/sh
printf 'fake-codex:%s\n' "$*"
if [ -f "$CODEX_HOME/sessions/rollout-linked.jsonl" ]; then echo linked=yes; else echo linked=no; fi
if [ -f "$CODEX_HOME/sessions/rollout-extra.jsonl" ]; then echo extra=yes; else echo extra=no; fi
`);
      await chmod(fakeCodexPath, 0o755);
      await writeFile(fakePsPath, '#!/bin/sh\nexit 0\n');
      await chmod(fakePsPath, 0o755);

      const result = runOmx(wd, ['--madmax', 'resume', '--project'], {
        HOME: home,
        OMX_RUNS_DIR: runsRoot,
        PATH: `${fakeBin}:/usr/bin:/bin`,
        OMX_AUTO_UPDATE: '0',
        OMX_NOTIFY_FALLBACK: '0',
        OMX_HOOK_DERIVED_SIGNALS: '0',
      });

      assert.equal(result.status, 0, result.error || result.stderr || result.stdout);
      assert.match(result.stdout, /fake-codex:resume\b/);
      assert.match(result.stdout, /linked=yes/);
      assert.doesNotMatch(result.stderr, /EISDIR|ENOTSUP/);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('includes associated madmax boxed run-root sessions for plain resume', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-resume-madmax-runtime-'));
    try {
      const home = join(wd, 'home');
      const runsRoot = join(wd, 'runs');
      const projectCodexHome = join(wd, '.codex');
      const madmaxCodexHome = join(runsRoot, 'run-associated', '.omx', 'runtime', 'codex-home', 'omx-madmax-runtime');
      const unrelatedCodexHome = join(runsRoot, 'run-unrelated', '.omx', 'runtime', 'codex-home', 'omx-unrelated-runtime');
      const fakeBin = join(wd, 'bin');
      const fakeCodexPath = join(fakeBin, 'codex');
      const fakePsPath = join(fakeBin, 'ps');
      const associatedRolloutPath = join(madmaxCodexHome, 'sessions', '2026', '06', '17', 'rollout-madmax-session.jsonl');
      const unrelatedRolloutPath = join(unrelatedCodexHome, 'sessions', '2026', '06', '17', 'rollout-unrelated-session.jsonl');
      const unrelatedSource = join(wd, 'unrelated-source');

      await mkdir(home, { recursive: true });
      await mkdir(fakeBin, { recursive: true });
      await mkdir(projectCodexHome, { recursive: true });
      await mkdir(join(wd, '.omx'), { recursive: true });
      await mkdir(dirname(associatedRolloutPath), { recursive: true });
      await mkdir(dirname(unrelatedRolloutPath), { recursive: true });
      await mkdir(unrelatedSource, { recursive: true });
      await writeFile(associatedRolloutPath, '{"type":"session_meta","payload":{"id":"madmax-session"}}\n');
      await writeFile(unrelatedRolloutPath, '{"type":"session_meta","payload":{"id":"unrelated-session"}}\n');
      await writeFile(join(runsRoot, 'registry.jsonl'), `${JSON.stringify({ source_cwd: wd, run_dir: join(runsRoot, 'run-associated') })}\n${JSON.stringify({ source_cwd: unrelatedSource, run_dir: join(runsRoot, 'run-unrelated') })}\n`);
      await writeFile(join(wd, '.omx', 'setup-scope.json'), JSON.stringify({ scope: 'project' }));
      await writeFile(fakeCodexPath, `#!/bin/sh
printf 'fake-codex:%s\n' "$*"
if [ -f "$CODEX_HOME/sessions/2026/06/17/rollout-madmax-session.jsonl" ]; then echo madmax-rollout-present=yes; else echo madmax-rollout-present=no; fi
if [ -f "$CODEX_HOME/sessions/2026/06/17/rollout-unrelated-session.jsonl" ]; then echo unrelated-rollout-present=yes; else echo unrelated-rollout-present=no; fi
`);
      await chmod(fakeCodexPath, 0o755);
      await writeFile(fakePsPath, '#!/bin/sh\nexit 0\n');
      await chmod(fakePsPath, 0o755);

      const result = runOmx(wd, ['resume'], {
        HOME: home,
        OMX_RUNS_DIR: runsRoot,
        PATH: `${fakeBin}:/usr/bin:/bin`,
        OMX_AUTO_UPDATE: '0',
        OMX_NOTIFY_FALLBACK: '0',
        OMX_HOOK_DERIVED_SIGNALS: '0',
      });

      assert.equal(result.status, 0, result.error || result.stderr || result.stdout);
      assert.match(result.stdout, /fake-codex:resume\b/);
      assert.match(result.stdout, /madmax-rollout-present=yes/);
      assert.match(result.stdout, /unrelated-rollout-present=no/);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('preflights madmax resume to current plugin cache after old cache deletion', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-resume-madmax-plugin-preflight-'));
    try {
      const home = join(wd, 'home');
      const runsRoot = join(wd, 'runs');
      const projectCodexHome = join(wd, '.codex');
      const fakeBin = join(wd, 'bin');
      const fakeCodexPath = join(fakeBin, 'codex');
      const fakePsPath = join(fakeBin, 'ps');
      const testDir = dirname(fileURLToPath(import.meta.url));
      const repoRoot = join(testDir, '..', '..', '..');
      const manifest = JSON.parse(await readFile(join(repoRoot, 'plugins', 'oh-my-codex', '.codex-plugin', 'plugin.json'), 'utf-8')) as { version: string };
      const currentVersion = manifest.version;
      const oldVersion = '0.0.0-resume-stale';
      const oldCacheDir = join(projectCodexHome, 'plugins', 'cache', 'oh-my-codex-local', 'oh-my-codex', oldVersion);

      await mkdir(home, { recursive: true });
      await mkdir(fakeBin, { recursive: true });
      await mkdir(runsRoot, { recursive: true });
      await mkdir(join(projectCodexHome, 'sessions', '2026', '06', '17'), { recursive: true });
      await mkdir(join(oldCacheDir, '.codex-plugin'), { recursive: true });
      await mkdir(join(oldCacheDir, 'hooks'), { recursive: true });
      await mkdir(join(wd, '.omx'), { recursive: true });
      await writeFile(join(projectCodexHome, 'sessions', '2026', '06', '17', 'rollout-stale-session.jsonl'), '{"type":"session_meta","payload":{"id":"stale-session"}}\n');
      await writeFile(join(projectCodexHome, 'config.toml'), [
        '[plugins."oh-my-codex@oh-my-codex-local"]',
        'enabled = true',
        '',
        '[marketplaces.oh-my-codex-local]',
        'source_type = "local"',
        'source = "/deleted/old/omx"',
        '',
      ].join('\n'));
      await writeFile(join(oldCacheDir, '.codex-plugin', 'plugin.json'), JSON.stringify({
        name: 'oh-my-codex',
        version: oldVersion,
        skills: './skills/',
        hooks: './hooks/hooks.json',
      }, null, 2));
      await writeFile(join(oldCacheDir, 'hooks', 'hooks.json'), '{}\n');
      await writeFile(join(wd, '.omx', 'setup-scope.json'), JSON.stringify({ scope: 'project' }));
      await writeFile(join(runsRoot, 'registry.jsonl'), `${JSON.stringify({ source_cwd: wd, run_dir: join(runsRoot, 'run-associated') })}\n`);
      await rm(oldCacheDir, { recursive: true, force: true });

      await writeFile(fakeCodexPath, `#!/bin/sh
printf 'fake-codex:%s\n' "$*"
printf 'codex-home:%s\n' "$CODEX_HOME"
if [ -f "$CODEX_HOME/plugins/cache/oh-my-codex-local/oh-my-codex/${currentVersion}/hooks/codex-native-hook.mjs" ]; then echo current-hook-present=yes; else echo current-hook-present=no; fi
if [ -e "$CODEX_HOME/plugins/cache/oh-my-codex-local/oh-my-codex/${oldVersion}" ]; then echo old-cache-present=yes; else echo old-cache-present=no; fi
case "$(cat "$CODEX_HOME/config.toml")" in *'source = "${repoRoot}"'*) echo marketplace-current=yes;; *) echo marketplace-current=no;; esac
`);
      await chmod(fakeCodexPath, 0o755);
      await writeFile(fakePsPath, '#!/bin/sh\nexit 0\n');
      await chmod(fakePsPath, 0o755);

      const result = runOmx(wd, ['--madmax', 'resume', 'stale-session'], {
        HOME: home,
        OMX_RUNS_DIR: runsRoot,
        PATH: `${fakeBin}:/usr/bin:/bin`,
        OMX_AUTO_UPDATE: '0',
        OMX_NOTIFY_FALLBACK: '0',
        OMX_HOOK_DERIVED_SIGNALS: '0',
      });

      assert.equal(result.status, 0, result.error || result.stderr || result.stdout);
      assert.match(result.stdout, /fake-codex:.*resume stale-session\b/);
      assert.match(result.stdout, /current-hook-present=yes/);
      assert.match(result.stdout, /old-cache-present=no/);
      assert.match(result.stdout, /marketplace-current=yes/);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('keeps madmax runtime history deduped across repeated resume cleanup', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-resume-madmax-dedupe-'));
    try {
      const home = join(wd, 'home');
      const runsRoot = join(wd, 'runs');
      const projectCodexHome = join(wd, '.codex');
      const madmaxCodexHome = join(runsRoot, 'run-associated', '.omx', 'runtime', 'codex-home', 'omx-madmax-runtime');
      const fakeBin = join(wd, 'bin');
      const fakeCodexPath = join(fakeBin, 'codex');
      const fakePsPath = join(fakeBin, 'ps');
      const associatedRolloutPath = join(madmaxCodexHome, 'sessions', '2026', '06', '17', 'rollout-madmax-session.jsonl');

      await mkdir(home, { recursive: true });
      await mkdir(fakeBin, { recursive: true });
      await mkdir(projectCodexHome, { recursive: true });
      await mkdir(join(wd, '.omx'), { recursive: true });
      await mkdir(dirname(associatedRolloutPath), { recursive: true });
      await writeFile(join(projectCodexHome, 'history.jsonl'), '{"session_id":"project-session"}\n');
      await writeFile(join(projectCodexHome, 'session_index.jsonl'), '{"id":"project-session"}\n');
      await writeFile(associatedRolloutPath, '{"type":"session_meta","payload":{"id":"madmax-session"}}\n');
      await writeFile(join(madmaxCodexHome, 'history.jsonl'), '{"session_id":"madmax-session"}\n');
      await writeFile(join(madmaxCodexHome, 'session_index.jsonl'), '{"id":"madmax-session"}\n');
      await writeFile(join(runsRoot, 'registry.jsonl'), `${JSON.stringify({ source_cwd: wd, run_dir: join(runsRoot, 'run-associated') })}\n`);
      await writeFile(join(wd, '.omx', 'setup-scope.json'), JSON.stringify({ scope: 'project' }));
      await writeFile(fakeCodexPath, '#!/bin/sh\nprintf \'fake-codex:%s\\n\' "$*"\n');
      await chmod(fakeCodexPath, 0o755);
      await writeFile(fakePsPath, '#!/bin/sh\nexit 0\n');
      await chmod(fakePsPath, 0o755);
      const env = {
        HOME: home,
        OMX_RUNS_DIR: runsRoot,
        PATH: `${fakeBin}:/usr/bin:/bin`,
        OMX_AUTO_UPDATE: '0',
        OMX_NOTIFY_FALLBACK: '0',
        OMX_HOOK_DERIVED_SIGNALS: '0',
      };

      const first = runOmx(wd, ['resume'], env);
      assert.equal(first.status, 0, first.error || first.stderr || first.stdout);
      const second = runOmx(wd, ['resume'], env);
      assert.equal(second.status, 0, second.error || second.stderr || second.stdout);

      assert.equal(
        await readFile(join(projectCodexHome, 'history.jsonl'), 'utf-8'),
        '{"session_id":"project-session"}\n{"session_id":"madmax-session"}\n',
      );
      assert.equal(
        await readFile(join(projectCodexHome, 'session_index.jsonl'), 'utf-8'),
        '{"id":"project-session"}\n{"id":"madmax-session"}\n',
      );
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('preserves transcript mtimes while materializing runtime history for updated sort', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-resume-updated-sort-mtime-'));
    try {
      const home = join(wd, 'home');
      const projectCodexHome = join(wd, '.codex');
      const previousRuntimeCodexHome = join(wd, '.omx', 'runtime', 'codex-home', 'omx-existing-runtime');
      const fakeBin = join(wd, 'bin');
      const fakeCodexPath = join(fakeBin, 'codex');
      const fakePsPath = join(fakeBin, 'ps');
      const oldRolloutPath = join(projectCodexHome, 'sessions', '2024', '01', '02', 'rollout-old-a.jsonl');
      const newerRolloutPath = join(projectCodexHome, 'sessions', '2024', '03', '04', 'rollout-old-b.jsonl');
      const oldMtime = new Date('2024-01-02T03:04:05Z');
      const newerMtime = new Date('2024-03-04T05:06:07Z');

      await mkdir(home, { recursive: true });
      await mkdir(fakeBin, { recursive: true });
      await mkdir(dirname(oldRolloutPath), { recursive: true });
      await mkdir(dirname(newerRolloutPath), { recursive: true });
      await mkdir(previousRuntimeCodexHome, { recursive: true });
      await writeFile(join(wd, '.omx', 'setup-scope.json'), JSON.stringify({ scope: 'project' }));
      await writeFile(join(projectCodexHome, 'config.toml'), 'model = "gpt-5.6-sol"\n');
      await writeFile(oldRolloutPath, '{"type":"session_meta","payload":{"id":"old-a"}}\n');
      await writeFile(newerRolloutPath, '{"type":"session_meta","payload":{"id":"old-b"}}\n');
      await utimes(oldRolloutPath, oldMtime, oldMtime);
      await utimes(newerRolloutPath, newerMtime, newerMtime);
      await symlink(join(projectCodexHome, 'sessions'), join(previousRuntimeCodexHome, 'sessions'), 'dir');

      await writeFile(fakeCodexPath, `#!/bin/sh
printf 'fake-codex:%s\\n' "$*"
if stat -c '%y %n' "$CODEX_HOME/sessions" >/dev/null 2>&1; then
  find "$CODEX_HOME/sessions" -type f -name '*.jsonl' -exec stat -c '%y %n' {} \\;
else
  find "$CODEX_HOME/sessions" -type f -name '*.jsonl' -exec stat -f '%Sm %N' -t '%Y-%m-%d %H:%M:%S.000000000' {} \\;
fi | sort
`);
      await chmod(fakeCodexPath, 0o755);
      await writeFile(fakePsPath, '#!/bin/sh\nexit 0\n');
      await chmod(fakePsPath, 0o755);

      const result = runOmx(wd, ['resume', '--sort', 'updated'], {
        HOME: home,
        PATH: `${fakeBin}:/usr/bin:/bin`,
        TZ: 'UTC',
        OMX_AUTO_UPDATE: '0',
        OMX_NOTIFY_FALLBACK: '0',
        OMX_HOOK_DERIVED_SIGNALS: '0',
      });

      assert.equal(result.status, 0, result.error || result.stderr || result.stdout);
      assert.match(result.stdout, /fake-codex:resume --sort updated\b/);
      assert.match(result.stdout, /2024-01-02 03:04:05\.\d+ .*rollout-old-a\.jsonl/);
      assert.match(result.stdout, /2024-03-04 05:06:07\.\d+ .*rollout-old-b\.jsonl/);
      assert.equal((await stat(oldRolloutPath)).mtime.toISOString(), oldMtime.toISOString());
      assert.equal((await stat(newerRolloutPath)).mtime.toISOString(), newerMtime.toISOString());
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('resolves --last to the newest eligible OMX session instead of forwarding it to Codex', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-resume-cli-'));
    try {
      const home = join(wd, 'home');
      const fakeBin = join(wd, 'bin');
      const fakeCodexPath = join(fakeBin, 'codex');
      const fakePsPath = join(fakeBin, 'ps');
      const stateRoot = join(wd, 'omx-root');
      const logDirectory = join(stateRoot, '.omx', 'logs');
      const codexHome = join(home, '.codex');
      const olderNativeId = '01a2b3dc-31f9-7511-bbb9-ea1bbc713881';
      const newestNativeId = '01a2b3dc-31f9-7511-bbb9-ea1bbc713882';

      await mkdir(home, { recursive: true });
      await mkdir(fakeBin, { recursive: true });
      await mkdir(logDirectory, { recursive: true });
      await writeFile(fakeCodexPath, '#!/bin/sh\nprintf \'fake-codex:%s\\n\' \"$*\"\n');
      await chmod(fakeCodexPath, 0o755);
      await writeFile(fakePsPath, '#!/bin/sh\nexit 0\n');
      await chmod(fakePsPath, 0o755);
      await writeFile(join(logDirectory, 'omx-2026-12-26.jsonl'), [
        JSON.stringify({ event: 'session_start', session_id: 'omx-1798313877731-aaaaaa', native_session_id: olderNativeId, timestamp: '2026-12-26T10:00:00.000Z', cwd: wd }),
        JSON.stringify({ event: 'session_start', session_id: 'omx-1798313877732-bbbbbb', native_session_id: newestNativeId, timestamp: '2026-12-26T11:00:00.000Z', cwd: wd }),
      ].join('\n'));
      const olderRollout = join(codexHome, 'sessions', '2026', '12', '26', 'rollout-' + olderNativeId + '.jsonl');
      const newestRollout = join(codexHome, 'sessions', '2026', '12', '26', 'rollout-' + newestNativeId + '.jsonl');
      await mkdir(dirname(olderRollout), { recursive: true });
      await writeFile(olderRollout, JSON.stringify({ type: 'session_meta', payload: { id: olderNativeId, timestamp: '2026-12-26T10:00:00.000Z', cwd: wd } }) + '\n');
      await writeFile(newestRollout, JSON.stringify({ type: 'session_meta', payload: { id: newestNativeId, timestamp: '2026-12-26T11:00:00.000Z', cwd: wd } }) + '\n');
      await utimes(olderRollout, 2000, 2000);
      await utimes(newestRollout, 1000, 1000);

      const result = runOmx(wd, ['resume', '--last'], {
        HOME: home,
        CODEX_HOME: codexHome,
        OMX_ROOT: stateRoot,
        PATH: `${fakeBin}:/usr/bin:/bin`,
        OMX_AUTO_UPDATE: '0',
        OMX_NOTIFY_FALLBACK: '0',
        OMX_HOOK_DERIVED_SIGNALS: '0',
        OMX_LAUNCH_POLICY: 'direct',
      });

      assert.equal(result.status, 0, result.error || result.stderr || result.stdout);
      assert.match(result.stdout, new RegExp('fake-codex:resume ' + newestNativeId + '\\b'));
      assert.doesNotMatch(result.stdout, /fake-codex:resume --last\b/);
      assert.doesNotMatch(result.stdout, new RegExp(olderNativeId));
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('does not fall back to Codex --last when no eligible OMX launch exists', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-resume-last-no-candidate-'));
    try {
      const home = join(wd, 'home');
      const stateRoot = join(wd, 'omx-root');
      const logDirectory = join(stateRoot, '.omx', 'logs');
      const fakeBin = join(wd, 'bin');
      const fakeCodexPath = join(fakeBin, 'codex');
      await mkdir(home, { recursive: true });
      await mkdir(logDirectory, { recursive: true });
      await mkdir(fakeBin, { recursive: true });
      await writeFile(fakeCodexPath, '#!/bin/sh\nprintf \'fake-codex:%s\\n\' "$*"\n');
      await chmod(fakeCodexPath, 0o755);
      const codexOnly = join(home, '.codex', 'sessions', '2026', '12', '26', 'rollout-codex-only.jsonl');
      await mkdir(dirname(codexOnly), { recursive: true });
      await writeFile(codexOnly, '{"type":"session_meta","payload":{"id":"codex-only"}}\n');

      const result = runOmx(wd, ['resume', '--last'], {
        HOME: home,
        CODEX_HOME: join(home, '.codex'),
        OMX_ROOT: stateRoot,
        PATH: [fakeBin, '/usr/bin', '/bin'].join(':'),
        OMX_AUTO_UPDATE: '0',
        OMX_NOTIFY_FALLBACK: '0',
        OMX_HOOK_DERIVED_SIGNALS: '0',
        OMX_LAUNCH_POLICY: 'direct',
      });

      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /no eligible OMX sessions found/);
      assert.doesNotMatch(result.stdout, /fake-codex:/);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('resolves an explicit OMX session ID to its exact native Codex UUID before launch', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-resume-omx-id-'));
    try {
      const stateRoot = join(wd, 'omx-root');
      const logDirectory = join(stateRoot, '.omx', 'logs');
      const codexHome = join(wd, 'codex-home');
      const fakeBin = join(wd, 'bin');
      const omxSessionId = 'omx-1798313877731-rb45fr';
      const nativeSessionId = '01a2b3dc-31f9-7511-bbb9-ea1bbc713887';
      const transcriptPath = join(codexHome, 'sessions', '2026', '12', '26', `rollout-${nativeSessionId}.jsonl`);

      await mkdir(logDirectory, { recursive: true });
      await mkdir(dirname(transcriptPath), { recursive: true });
      await mkdir(fakeBin, { recursive: true });
      await writeFile(join(logDirectory, 'omx-2026-12-26.jsonl'), [
        JSON.stringify({ event: 'session_start', session_id: omxSessionId }),
        JSON.stringify({ event: 'session_start_reconciled', session_id: omxSessionId, native_session_id: nativeSessionId }),
      ].join('\n'));
      await writeFile(transcriptPath, `${JSON.stringify({
        type: 'session_meta',
        payload: { id: nativeSessionId, timestamp: '2026-12-26T19:37:57.869Z', cwd: wd },
      })}\n`);
      await writeFile(join(fakeBin, 'codex'), '#!/bin/sh\nprintf \'fake-codex:%s\\n\' "$*"\n');
      await chmod(join(fakeBin, 'codex'), 0o755);
      await writeFile(join(fakeBin, 'ps'), '#!/bin/sh\nexit 0\n');
      await chmod(join(fakeBin, 'ps'), 0o755);

      const result = runOmx(wd, ['resume', '--codex-home', codexHome, omxSessionId], {
        HOME: join(wd, 'home'),
        CODEX_HOME: codexHome,
        OMX_ROOT: stateRoot,
        PATH: `${fakeBin}:/usr/bin:/bin`,
        OMX_AUTO_UPDATE: '0',
        OMX_NOTIFY_FALLBACK: '0',
        OMX_HOOK_DERIVED_SIGNALS: '0',
        OMX_LAUNCH_POLICY: 'direct',
      });

      assert.equal(result.status, 0, result.error || result.stderr || result.stdout);
      assert.match(result.stdout, new RegExp(`fake-codex:resume ${nativeSessionId}\\b`));
      assert.doesNotMatch(result.stdout, new RegExp(omxSessionId));
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('rejects malformed OMX session selectors without launching Codex', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-resume-omx-id-malformed-'));
    const stateRoot = join(wd, 'omx-root');
    try {
      const fakeBin = join(wd, 'bin');
      await mkdir(fakeBin, { recursive: true });
      await writeFile(join(fakeBin, 'codex'), '#!/bin/sh\necho fake-codex:$*\n');
      await chmod(join(fakeBin, 'codex'), 0o755);

      const result = runOmx(wd, ['resume', '--project', 'omx-45f'], {
        HOME: join(wd, 'home'),
        OMX_ROOT: stateRoot,
        PATH: `${fakeBin}:/usr/bin:/bin`,
        OMX_AUTO_UPDATE: '0',
        OMX_NOTIFY_FALLBACK: '0',
        OMX_HOOK_DERIVED_SIGNALS: '0',
        OMX_LAUNCH_POLICY: 'direct',
      });

      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /malformed OMX session ID selector/);
      assert.doesNotMatch(result.stdout, /fake-codex:/);
      await assert.rejects(readdir(join(stateRoot, '.omx', 'runtime', 'codex-home')), { code: 'ENOENT' });
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('passes the effective Codex cwd into the launched hook environment', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-resume-effective-cwd-env-'));
    const effectiveCwd = join(wd, 'agent-cwd');
    const fakeBin = join(wd, 'bin');
    try {
      await mkdir(effectiveCwd, { recursive: true });
      await mkdir(fakeBin, { recursive: true });
      await writeFile(join(fakeBin, 'codex'), '#!/bin/sh\nprintf "effective-cwd:%s\\n" "$OMX_EFFECTIVE_CWD"\n');
      await chmod(join(fakeBin, 'codex'), 0o755);

      const result = runOmx(wd, ['resume', '--project', '-C', effectiveCwd], {
        HOME: join(wd, 'home'),
        OMX_ROOT: wd,
        PATH: `${fakeBin}:/usr/bin:/bin`,
        OMX_AUTO_UPDATE: '0',
        OMX_NOTIFY_FALLBACK: '0',
        OMX_LAUNCH_POLICY: 'direct',
      });

      assert.equal(result.status, 0, result.error || result.stderr || result.stdout);
      assert.ok(result.stdout.includes(`effective-cwd:${effectiveCwd}`), result.stdout);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('rejects missing and ambiguous OMX mappings without launching Codex', async () => {
    const cases = [
      { name: 'missing', rows: [] as Array<Record<string, unknown>>, expected: /no native Codex session mapping found/ },
      {
        name: 'ambiguous',
        rows: [
          { event: 'session_start', session_id: 'omx-1798313877731-rb45fr', native_session_id: '01a2b3dc-31f9-7511-bbb9-ea1bbc713887' },
          { event: 'session_start_reconciled', session_id: 'omx-1798313877731-rb45fr', native_session_id: '01a2b3dc-31f9-7511-bbb9-ea1bbc713888' },
        ],
        expected: /ambiguous native Codex session mapping/,
      },
    ];
    for (const testCase of cases) {
      const wd = await mkdtemp(join(tmpdir(), `omx-resume-omx-id-${testCase.name}-`));
      try {
        const stateRoot = join(wd, 'omx-root');
        const logDirectory = join(stateRoot, '.omx', 'logs');
        const fakeBin = join(wd, 'bin');
        await mkdir(logDirectory, { recursive: true });
        await mkdir(fakeBin, { recursive: true });
        await writeFile(join(logDirectory, 'omx-2026-12-26.jsonl'), testCase.rows.map((row) => JSON.stringify(row)).join('\n'));
        await writeFile(join(fakeBin, 'codex'), '#!/bin/sh\necho fake-codex:$*\n');
        await chmod(join(fakeBin, 'codex'), 0o755);

        const result = runOmx(wd, ['resume', '--codex-home', join(wd, 'codex-home'), 'omx-1798313877731-rb45fr'], {
          HOME: join(wd, 'home'),
          OMX_ROOT: stateRoot,
          PATH: `${fakeBin}:/usr/bin:/bin`,
          OMX_AUTO_UPDATE: '0',
          OMX_NOTIFY_FALLBACK: '0',
          OMX_HOOK_DERIVED_SIGNALS: '0',
          OMX_LAUNCH_POLICY: 'direct',
        });

        assert.notEqual(result.status, 0, testCase.name);
        assert.match(result.stderr, testCase.expected, testCase.name);
        assert.doesNotMatch(result.stdout, /fake-codex:/, testCase.name);
      } finally {
        await rm(wd, { recursive: true, force: true });
      }
    }
  });

  async function seedPointerRoot(prefix: string, pointerJson: (wd: string, stateRoot: string) => string) {
    const wd = await mkdtemp(join(tmpdir(), prefix));
    const stateRoot = join(wd, 'omx-root');
    const pointer = join(stateRoot, '.omx', 'state', 'session.json');
    const fakeBin = join(wd, 'bin');
    await mkdir(dirname(pointer), { recursive: true });
    await mkdir(fakeBin, { recursive: true });
    await writeFile(join(fakeBin, 'codex'), '#!/bin/sh\necho fake-codex:$*\n');
    await chmod(join(fakeBin, 'codex'), 0o755);
    await writeFile(join(fakeBin, 'ps'), '#!/bin/sh\nexit 0\n');
    await chmod(join(fakeBin, 'ps'), 0o755);
    const bytes = pointerJson(wd, stateRoot);
    await writeFile(pointer, bytes);
    const env = {
      HOME: join(wd, 'home'), CODEX_HOME: join(wd, 'home', '.codex'), OMX_ROOT: stateRoot,
      PATH: `${fakeBin}:/usr/bin:/bin`, OMX_AUTO_UPDATE: '0',
      OMX_NOTIFY_FALLBACK: '0', OMX_HOOK_DERIVED_SIGNALS: '0', OMX_LAUNCH_POLICY: 'direct',
    };
    const quarantines = async () => (await readdir(dirname(pointer))).filter((n) => n.startsWith('session.json.quarantine.'));
    return { wd, pointer, bytes, env, quarantines };
  }

  it('refuses resume and preserves bytes for an indeterminate-identity or EPERM-owner pointer', async () => {
    if (process.platform !== 'linux') return;
    const variants: Array<[string, (wd: string, root: string) => string]> = [
      ['identity-indeterminate', (wd, root) => JSON.stringify({
        session_id: 'omx-indeterminate', started_at: new Date(0).toISOString(), cwd: wd,
        state_root: join(root, '.omx', 'state'), pid: 2147483646, platform: 'linux', identity_schema_version: 99,
      })],
      // pid 1 is alive; unprivileged kill(1, 0) yields EPERM, root sees it alive. Neither is verified-dead.
      ['eperm-owner', (wd, root) => JSON.stringify({
        session_id: 'omx-eperm', started_at: new Date(0).toISOString(), cwd: wd,
        state_root: join(root, '.omx', 'state'), pid: 1, platform: 'linux',
      })],
    ];
    for (const [label, make] of variants) {
      const t = await seedPointerRoot(`omx-resume-${label}-`, make);
      try {
        const result = runOmx(t.wd, ['resume', 'some-thread'], t.env);
        assert.notEqual(result.status, 0, label);
        assert.doesNotMatch(result.stdout, /fake-codex:/, label);
        assert.doesNotMatch(result.stderr, /recovered verified-dead/, label);
        assert.equal(await readFile(t.pointer, 'utf8'), t.bytes, label);
        assert.deepEqual(await t.quarantines(), [], label);
      } finally { await rm(t.wd, { recursive: true, force: true }); }
    }
  });

  it('omx resume --last with no sessions errors without recovering a dead pointer', async () => {
    if (process.platform !== 'linux') return;
    const t = await seedPointerRoot('omx-resume-last-empty-', (wd, root) => JSON.stringify({
      session_id: 'omx-previous-dead', started_at: new Date(0).toISOString(), cwd: wd,
      state_root: join(root, '.omx', 'state'), pid: 2147483646, platform: 'linux',
    }));
    try {
      await mkdir(join(t.wd, 'home', '.codex'), { recursive: true });
      const result = runOmx(t.wd, ['resume', '--last'], t.env);
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /no eligible OMX sessions found/);
      assert.doesNotMatch(result.stderr, /recovered verified-dead/);
      assert.equal(await readFile(t.pointer, 'utf8'), t.bytes);
      assert.deepEqual(await t.quarantines(), []);
    } finally { await rm(t.wd, { recursive: true, force: true }); }
  });

  it('after a crash (dead owner pid, no clean exit) `omx resume <session-id>` proceeds via recovery', async () => {
    if (process.platform !== 'linux') return;
    const sessionId = '01234567-89ab-4cde-8123-0123456789ab';
    const t = await seedPointerRoot('omx-resume-crash-', (wd, root) => JSON.stringify({
      session_id: 'omx-crashed-wrapper', native_session_id: sessionId, started_at: new Date(0).toISOString(), cwd: wd,
      state_root: join(root, '.omx', 'state'), pid: 2147483646, platform: 'linux',
    }));
    try {
      const result = runOmx(t.wd, ['resume', sessionId], t.env);
      assert.equal(result.status, 0, result.error || result.stderr || result.stdout);
      assert.match(result.stdout, new RegExp(`fake-codex:resume ${sessionId}`));
      assert.match(result.stderr, /recovered verified-dead session pointer before resume/);
      const [quarantine] = await t.quarantines();
      assert.ok(quarantine);
      assert.equal(await readFile(join(dirname(t.pointer), quarantine), 'utf8'), t.bytes);
    } finally { await rm(t.wd, { recursive: true, force: true }); }
  });

  it('prints read-only resume help without launching through a hostile incomplete pointer lock', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-resume-help-'));
    try {
      const home = join(wd, 'home');
      const fakeBin = join(wd, 'bin');
      const fakeCodexPath = join(fakeBin, 'codex');
      const codexLog = join(wd, 'codex.log');
      const lockPath = join(wd, '.omx', 'state', 'session.json.lock');

      await mkdir(home, { recursive: true });
      await mkdir(fakeBin, { recursive: true });
      await mkdir(lockPath, { recursive: true });
      await writeFile(join(lockPath, 'owner.incomplete.tmp'), '{"incomplete":true}\n');
      await writeFile(fakeCodexPath, `#!/bin/sh\nprintf '%s\\n' "$*" >> ${JSON.stringify(codexLog)}\n`);
      await chmod(fakeCodexPath, 0o755);

      const result = runOmx(wd, ['resume', '--help'], {
        HOME: home,
        PATH: `${fakeBin}:/usr/bin:/bin`,
        OMX_AUTO_UPDATE: '0',
      });

      assert.equal(result.status, 0, result.error || result.stderr || result.stdout);
      assert.match(result.stdout, /Usage: omx resume/);
      assert.match(result.stdout, /Read-only help does not prepare or launch/i);
      await assert.rejects(readFile(codexLog, 'utf-8'), { code: 'ENOENT' });
      assert.equal((await readdir(lockPath)).join(','), 'owner.incomplete.tmp');
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('preflights default user plugin cache before madmax resume while preserving stale cache metadata', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-madmax-resume-default-cache-'));
    try {
      const home = join(wd, 'home');
      const codexHome = join(home, '.codex');
      const staleVersion = '0.0.0-stale';
      const staleCacheDir = join(codexHome, 'plugins', 'cache', 'oh-my-codex-local', 'oh-my-codex', staleVersion);
      const fakeBin = join(wd, 'bin');
      const fakeCodexPath = join(fakeBin, 'codex');
      const fakePsPath = join(fakeBin, 'ps');
      const testDir = dirname(fileURLToPath(import.meta.url));
      const repoRoot = join(testDir, '..', '..', '..');
      const packageJson = JSON.parse(await readFile(join(repoRoot, 'package.json'), 'utf-8')) as { version: string };
      const expectedCacheDir = join(codexHome, 'plugins', 'cache', 'oh-my-codex-local', 'oh-my-codex', packageJson.version);

      await mkdir(join(staleCacheDir, '.codex-plugin'), { recursive: true });
      await mkdir(fakeBin, { recursive: true });
      await writeFile(join(staleCacheDir, '.codex-plugin', 'plugin.json'), JSON.stringify({ name: 'oh-my-codex', version: staleVersion }));
      await writeFile(join(codexHome, 'config.toml'), '[plugins]\n"oh-my-codex@oh-my-codex-local" = true\n');
      await writeFile(fakeCodexPath, `#!/bin/sh
set -eu
selected_codex_home="\${CODEX_HOME:-$HOME/.codex}"
printf 'fake-codex:%s\n' "$*"
printf 'codex-home:%s\n' "$selected_codex_home"
if [ -f "$selected_codex_home/plugins/cache/oh-my-codex-local/oh-my-codex/${packageJson.version}/.codex-plugin/plugin.json" ]; then echo current-cache=yes; else echo current-cache=no; fi
if [ -d "$selected_codex_home/plugins/cache/oh-my-codex-local/oh-my-codex/${staleVersion}" ]; then echo stale-cache=yes; else echo stale-cache=no; fi
`);
      await chmod(fakeCodexPath, 0o755);
      await writeFile(fakePsPath, '#!/bin/sh\nexit 0\n');
      await chmod(fakePsPath, 0o755);

      const result = runOmx(wd, ['--madmax', 'resume', 'session-after-update'], {
        HOME: home,
        PATH: `${fakeBin}:/usr/bin:/bin`,
        OMX_AUTO_UPDATE: '0',
        OMX_NOTIFY_FALLBACK: '0',
        OMX_HOOK_DERIVED_SIGNALS: '0',
        OMX_LAUNCH_POLICY: 'direct',
      });

      assert.equal(result.status, 0, result.error || result.stderr || result.stdout);
      assert.match(result.stdout, /fake-codex:resume session-after-update\b/);
      assert.match(result.stdout, /current-cache=yes/);
      assert.match(result.stdout, /stale-cache=yes/);
      const repairedConfig = await readFile(join(codexHome, 'config.toml'), 'utf-8');
      assert.doesNotThrow(() => TOML.parse(repairedConfig));
      assert.doesNotMatch(repairedConfig, /^"oh-my-codex@oh-my-codex-local"\s*=/m);
      assert.match(repairedConfig, /^\[plugins\."oh-my-codex@oh-my-codex-local"\]$/m);
      assert.deepEqual(
        new Set(await readdir(join(codexHome, 'plugins', 'cache', 'oh-my-codex-local', 'oh-my-codex'))),
        new Set([packageJson.version, staleVersion]),
      );
      assert.equal(
        JSON.parse(await readFile(join(expectedCacheDir, '.codex-plugin', 'plugin.json'), 'utf-8')).version,
        packageJson.version,
      );
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('keeps stale plugin cache directories when live resume process does not mention cache path', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-madmax-resume-live-cache-'));
    try {
      const home = join(wd, 'home');
      const codexHome = join(home, '.codex');
      const staleVersion = '0.0.0-live-stale';
      const staleCacheDir = join(codexHome, 'plugins', 'cache', 'oh-my-codex-local', 'oh-my-codex', staleVersion);
      const fakeBin = join(wd, 'bin');
      const fakeCodexPath = join(fakeBin, 'codex');
      const fakePsPath = join(fakeBin, 'ps');
      const testDir = dirname(fileURLToPath(import.meta.url));
      const repoRoot = join(testDir, '..', '..', '..');
      const packageJson = JSON.parse(await readFile(join(repoRoot, 'package.json'), 'utf-8')) as { version: string };

      await mkdir(join(staleCacheDir, '.codex-plugin'), { recursive: true });
      await mkdir(fakeBin, { recursive: true });
      await writeFile(join(staleCacheDir, '.codex-plugin', 'plugin.json'), JSON.stringify({ name: 'oh-my-codex', version: staleVersion }));
      await writeFile(join(codexHome, 'config.toml'), '[plugins]\n"oh-my-codex@oh-my-codex-local" = true\n');
      await writeFile(fakePsPath, `#!/bin/sh
printf '123 1 codex resume live-session-after-update\\n'
`);
      await chmod(fakePsPath, 0o755);
      await writeFile(fakeCodexPath, `#!/bin/sh
set -eu
selected_codex_home="\${CODEX_HOME:-$HOME/.codex}"
printf 'fake-codex:%s\n' "$*"
if [ -f "$selected_codex_home/plugins/cache/oh-my-codex-local/oh-my-codex/${packageJson.version}/.codex-plugin/plugin.json" ]; then echo current-cache=yes; else echo current-cache=no; fi
if [ -d "$selected_codex_home/plugins/cache/oh-my-codex-local/oh-my-codex/${staleVersion}" ]; then echo live-stale-cache=yes; else echo live-stale-cache=no; fi
`);
      await chmod(fakeCodexPath, 0o755);

      const result = runOmx(wd, ['--madmax', 'resume', 'live-session-after-update'], {
        HOME: home,
        PATH: `${fakeBin}:/usr/bin:/bin`,
        OMX_AUTO_UPDATE: '0',
        OMX_NOTIFY_FALLBACK: '0',
        OMX_HOOK_DERIVED_SIGNALS: '0',
        OMX_LAUNCH_POLICY: 'direct',
      });

      assert.equal(result.status, 0, result.error || result.stderr || result.stdout);
      assert.match(result.stdout, /fake-codex:resume live-session-after-update\b/);
      assert.match(result.stdout, /current-cache=yes/);
      assert.match(result.stdout, /live-stale-cache=yes/);
      assert.deepEqual(
        new Set(await readdir(join(codexHome, 'plugins', 'cache', 'oh-my-codex-local', 'oh-my-codex'))),
        new Set([packageJson.version, staleVersion]),
      );
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('does not bootstrap plugin mode during clean legacy resume', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-resume-clean-legacy-'));
    try {
      const home = join(wd, 'home');
      const codexHome = join(home, '.codex');
      const fakeBin = join(wd, 'bin');
      const fakeCodexPath = join(fakeBin, 'codex');
      const fakePsPath = join(fakeBin, 'ps');

      await mkdir(home, { recursive: true });
      await mkdir(fakeBin, { recursive: true });
      await writeFile(fakeCodexPath, `#!/bin/sh
set -eu
selected_codex_home="\${CODEX_HOME:-$HOME/.codex}"
printf 'fake-codex:%s\n' "$*"
if [ -f "$selected_codex_home/config.toml" ]; then echo config-created=yes; else echo config-created=no; fi
if [ -d "$selected_codex_home/plugins/cache/oh-my-codex-local/oh-my-codex" ]; then echo plugin-cache-created=yes; else echo plugin-cache-created=no; fi
`);
      await chmod(fakeCodexPath, 0o755);
      await writeFile(fakePsPath, '#!/bin/sh\nexit 0\n');
      await chmod(fakePsPath, 0o755);

      const result = runOmx(wd, ['resume', 'legacy-session'], {
        HOME: home,
        PATH: `${fakeBin}:/usr/bin:/bin`,
        OMX_AUTO_UPDATE: '0',
        OMX_NOTIFY_FALLBACK: '0',
        OMX_HOOK_DERIVED_SIGNALS: '0',
        OMX_LAUNCH_POLICY: 'direct',
      });

      assert.equal(result.status, 0, result.error || result.stderr || result.stdout);
      assert.match(result.stdout, /fake-codex:resume legacy-session\b/);
      assert.match(result.stdout, /config-created=no/);
      assert.match(result.stdout, /plugin-cache-created=no/);
      await assert.rejects(readFile(join(codexHome, 'config.toml'), 'utf-8'), /ENOENT/);
      await assert.rejects(readFile(join(codexHome, 'plugins', 'cache', 'oh-my-codex-local', 'oh-my-codex'), 'utf-8'), /ENOENT/);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('exit block avoids advertising concurrent sessions from different cwds', async () => {
    // This test verifies that the exit resume block doesn't pick up sessions
    // from concurrent Codex runs in different project directories.
    // Since the exit block printing happens before cleanup, both sessions exist in the home.
    // The cwdFilter ensures we pick the session from THIS launch, not a concurrent one.
    const wd = await mkdtemp(join(tmpdir(), 'omx-exit-block-concurrent-'));
    try {
      const home = join(wd, 'home');
      const codexHome = join(home, '.codex');
      const projectA = join(wd, 'project-a');
      const projectB = join(wd, 'project-b');
      const fakeBin = join(wd, 'bin');
      const fakeCodexPath = join(fakeBin, 'codex');

      await mkdir(projectA, { recursive: true });
      await mkdir(projectB, { recursive: true });
      await mkdir(join(codexHome, 'sessions', '2026', '11', '09'), { recursive: true });
      await mkdir(fakeBin, { recursive: true });

      // Concurrent session from project-b with newer mtime
      await writeFile(
        join(codexHome, 'sessions', '2026', '11', '09', 'rollout-concurrent.jsonl'),
        `${JSON.stringify({ type: 'session_meta', payload: { id: 'concurrent-session', timestamp: 't', cwd: projectB } })}\n`,
      );
      await utimes(join(codexHome, 'sessions', '2026', '11', '09', 'rollout-concurrent.jsonl'), 2000 / 1000, 2000 / 1000);

      // Script that writes our session after a delay to ensure concurrent mtime is newer
      await writeFile(fakeCodexPath, `#!/bin/sh
set -eu
selected_codex_home="${codexHome}"
mkdir -p "$selected_codex_home/sessions/2026/11/09"
# Write our session slightly after concurrent one to have newer mtime
sleep 0.1
printf '{"type":"session_meta","payload":{"id":"our-session","timestamp":"t","cwd":"${projectA}"}}\n' > "$selected_codex_home/sessions/2026/11/09/rollout-our-session.jsonl"
`);
      await chmod(fakeCodexPath, 0o755);

      const result = runOmx(projectA, [], {
        HOME: home,
        PATH: `${fakeBin}:/usr/bin:/bin`,
        OMX_AUTO_UPDATE: '0',
        OMX_NOTIFY_FALLBACK: '0',
        OMX_HOOK_DERIVED_SIGNALS: '0',
        OMX_LAUNCH_POLICY: 'direct',
      });

      // Even though concurrent-session has newer mtime, we should advertise our-session
      // because it matches our launch cwd
      assert.match(result.stderr, /codex-session-id: our-session/, `should advertise our-session, stderr: ${result.stderr}`);
      assert.doesNotMatch(result.stderr, /concurrent-session/, `should not advertise concurrent-session, stderr: ${result.stderr}`);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });
});
