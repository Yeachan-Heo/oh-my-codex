import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { execFileSync, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  closeLaunchSessionBindingOnce,
  establishLaunchSessionBinding,
  writeSessionStart,
  type LaunchSessionBinding,
} from '../../hooks/session.js';
import { detachedLeaderFailureErrorForTest, reportDetachedSessionPointerGuidance } from '../index.js';

const CLI_SPAWN_TIMEOUT_MS = 60_000;

function buildRunOmxEnv(envOverrides: Record<string, string>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const key of Object.keys(env)) {
    if (
      key.startsWith('OMX_') ||
      key.startsWith('CODEX_') ||
      key === 'TMUX' ||
      key === 'TMUX_PANE' ||
      key === 'NODE_OPTIONS' ||
      key === 'NODE_TEST_CONTEXT'
    ) {
      delete env[key];
    }
  }
  return { ...env, ...envOverrides };
}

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
    timeout: CLI_SPAWN_TIMEOUT_MS,
    killSignal: 'SIGKILL',
    env: buildRunOmxEnv(envOverrides),
  });
  return {
    status: result.status,
    stdout: result.stdout || '',
    stderr: result.stderr || '',
    error: result.error?.message || '',
  };
}

async function writeExecutable(path: string, content: string): Promise<void> {
  await writeFile(path, content, 'utf-8');
  await chmod(path, 0o755);
}

async function createLaunchEnv(wd: string): Promise<Record<string, string>> {
  const home = join(wd, 'home');
  const fakeBin = join(wd, 'bin');
  await mkdir(home, { recursive: true });
  await mkdir(fakeBin, { recursive: true });
  await writeExecutable(join(fakeBin, 'codex'), '#!/bin/sh\nexit 0\n');
  await writeExecutable(join(fakeBin, 'ps'), '#!/bin/sh\nexit 0\n');
  return {
    HOME: home,
    PATH: `${fakeBin}:/usr/bin:/bin`,
    NODE_OPTIONS: '',
    OMX_AUTO_UPDATE: '0',
    OMX_NOTIFY_FALLBACK: '0',
    OMX_HOOK_DERIVED_SIGNALS: '0',
    OMX_ROOT: '',
    OMX_STATE_ROOT: '',
    TMUX: '',
    TMUX_PANE: '',
  };
}

async function createRepoCwd(prefix: string): Promise<string> {
  const wd = await mkdtemp(join(tmpdir(), prefix));
  execFileSync('git', ['init'], { cwd: wd, stdio: 'ignore' });
  return wd;
}

function captureStderr(run: () => void): string {
  const captured: string[] = [];
  const originalWrite = process.stderr.write.bind(process.stderr);
  (process.stderr as { write: (chunk: string) => boolean }).write = (chunk: string) => {
    captured.push(String(chunk));
    return true;
  };
  try {
    run();
  } finally {
    (process.stderr as { write: (chunk: string) => boolean }).write = originalWrite;
  }
  return captured.join('');
}

describe('status-aware startup session-pointer next steps', () => {
  it('prints stale-dead diagnostic/recovery commands and preserves the pointer', async () => {
    const wd = await createRepoCwd('omx-next-steps-stale-dead-');
    try {
      const env = await createLaunchEnv(wd);
      await writeSessionStart(wd, 'stale-owner', { pid: 2_147_483_647 });
      const pointerPath = join(wd, '.omx', 'state', 'session.json');
      const before = await readFile(pointerPath, 'utf-8');

      const result = runOmx(wd, ['--direct', '--version'], env);
      assert.notEqual(result.status, 0, result.error || result.stderr || result.stdout);
      const output = result.stderr;
      assert.match(output, /\[omx\] Next steps \(stale-dead session pointer\):/);
      assert.ok(output.includes('omx session lock inspect --cwd "$PWD" --json'));
      assert.ok(output.includes('omx session pointer recover --cwd "$PWD" --json'));
      assert.match(output, /preserves its exact forensic bytes/);
      assert.match(output, /relaunch `omx` only after recovery succeeds/);
      assert.doesNotMatch(output, /distinct user-specified OMX_ROOT/);
      assert.doesNotMatch(output, /omx resume/);
      assert.equal(await readFile(pointerPath, 'utf-8'), before);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('prints live-owner attach guidance without suggesting resume under the occupied root', async () => {
    const wd = await createRepoCwd('omx-next-steps-live-owner-');
    let binding: LaunchSessionBinding | undefined;
    try {
      const env = await createLaunchEnv(wd);
      const established = await establishLaunchSessionBinding(wd, 'live-owner', { pid: process.pid });
      assert.equal(established.kind, 'committed-released');
      if (established.kind !== 'committed-released') return;
      binding = established.binding;

      const result = runOmx(wd, ['--direct', '--version'], env);
      assert.notEqual(result.status, 0, result.error || result.stderr || result.stdout);
      const output = result.stderr;
      assert.match(output, /\[omx\] Next steps \(live session pointer owner\):/);
      assert.match(output, /Attach to the existing owner session when available/);
      assert.match(output, /distinct user-specified OMX_ROOT values/);
      assert.doesNotMatch(output, /omx resume/);

      const resume = runOmx(wd, ['--direct', 'resume'], env);
      assert.notEqual(resume.status, 0, resume.error || resume.stderr || resume.stdout);
      assert.match(resume.stderr, /resume conflicts with an existing OMX runtime owner/);
      assert.match(resume.stderr, /Attach to the existing owner session when available/);
      assert.doesNotMatch(resume.stderr, /POSIX: OMX_ROOT/);
      assert.doesNotMatch(resume.stderr, /omx resume/);
    } finally {
      if (binding) await closeLaunchSessionBindingOnce(binding).catch(() => {});
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('prints inspection-only guidance for malformed, unknown-schema, and foreign-cwd pointers', async () => {
    for (const fixture of ['malformed', 'identity-indeterminate', 'foreign-cwd'] as const) {
      const wd = await createRepoCwd(`omx-next-steps-${fixture}-`);
      try {
        const env = await createLaunchEnv(wd);
        const stateDir = join(wd, '.omx', 'state');
        const pointerPath = join(stateDir, 'session.json');
        await mkdir(stateDir, { recursive: true });
        const body = fixture === 'malformed'
          ? '{ malformed\n'
          : JSON.stringify({
            session_id: 'indeterminate-owner',
            cwd: fixture === 'foreign-cwd' ? env.HOME : wd,
            pid: process.pid,
            started_at: new Date().toISOString(),
            platform: process.platform,
            ...(fixture === 'identity-indeterminate' ? { identity_schema_version: 3 } : {}),
          });
        await writeFile(pointerPath, body, 'utf-8');

        const result = runOmx(wd, ['--direct', '--version'], env);
        assert.notEqual(result.status, 0, result.error || result.stderr || result.stdout);
        const output = result.stderr;
        assert.match(output, new RegExp(`\\[omx\\] Next steps \\(uncertain ${fixture} session pointer\\):`));
        assert.match(output, /Inspect only; the pointer and any running process are preserved/);
        assert.ok(output.includes('omx session lock inspect --cwd "$PWD" --json'));
        assert.match(output, /run `omx doctor` for the exact pointer status/);
        assert.match(output, /Do not delete the pointer/);
        assert.match(output, /refuses uncertain owners/);
        assert.doesNotMatch(output, /distinct user-specified OMX_ROOT/);
        assert.doesNotMatch(output, /omx resume/);
        assert.equal(await readFile(pointerPath, 'utf-8'), body);
      } finally {
        await rm(wd, { recursive: true, force: true });
      }
    }
  });

  it('propagates detached pointer classification into status-aware next steps', () => {
    const stale = Object.assign(
      detachedLeaderFailureErrorForTest({ abortCode: 'session_pointer_unusable' }),
      { pointerStatus: 'stale-dead' },
    );
    const staleOutput = captureStderr(() => reportDetachedSessionPointerGuidance(stale, '/tmp'));
    assert.match(staleOutput, /\[omx\] Next steps \(stale-dead session pointer\):/);
    assert.ok(staleOutput.includes('omx session pointer recover --cwd "$PWD" --json'));
    assert.doesNotMatch(staleOutput, /distinct user-specified OMX_ROOT/);

    const malformed = Object.assign(
      detachedLeaderFailureErrorForTest({ abortCode: 'session_pointer_unusable' }),
      { pointerStatus: 'malformed' },
    );
    const malformedOutput = captureStderr(() => reportDetachedSessionPointerGuidance(malformed, '/tmp'));
    assert.match(malformedOutput, /\[omx\] Next steps \(uncertain malformed session pointer\):/);
    assert.match(malformedOutput, /Inspect only/);
    assert.doesNotMatch(malformedOutput, /forensic bytes/);
  });
});
