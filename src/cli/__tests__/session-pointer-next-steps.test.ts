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
import { formatSessionPointerNextSteps } from '../session-pointer-guidance.js';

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

async function captureStderrAsync(run: () => Promise<void>): Promise<string> {
  const captured: string[] = [];
  const originalWrite = process.stderr.write.bind(process.stderr);
  (process.stderr as { write: (chunk: string) => boolean }).write = (chunk: string) => { captured.push(String(chunk)); return true; };
  try {
    await run();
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
      const established = await establishLaunchSessionBinding(wd, 'omx-live-owner', { pid: process.pid });
      assert.equal(established.kind, 'committed-released');
      if (established.kind !== 'committed-released') return;
      binding = established.binding;

      const result = runOmx(wd, ['--direct', '--version'], env);
      assert.notEqual(result.status, 0, result.error || result.stderr || result.stdout);
      const output = result.stderr;
      assert.match(output, /\[omx\] Next steps \((?:live unattached|uncertain identity-indeterminate) session pointer/);
      assert.match(output, /omx doctor/);
      if (process.platform === 'linux') {
        assert.match(output, /distinct user-specified OMX_ROOT values/);
      } else {
        assert.doesNotMatch(output, /distinct user-specified OMX_ROOT values/);
      }
      assert.doesNotMatch(output, /omx resume/);

      const resume = runOmx(wd, ['--direct', 'resume'], env);
      assert.notEqual(resume.status, 0, resume.error || resume.stderr || resume.stdout);
      if (process.platform === 'linux') {
        assert.match(resume.stderr, /Next steps \(live session pointer owner\)/);
      } else {
        assert.match(resume.stderr, /Next steps \(uncertain identity-indeterminate session pointer\)/);
      }
      assert.match(resume.stderr, /omx doctor/);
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

  it('propagates detached pointer classification into status-aware next steps', async () => {
    const stale = Object.assign(
      detachedLeaderFailureErrorForTest({ abortCode: 'session_pointer_unusable' }),
      { pointerStatus: 'stale-dead' },
    );
    const staleOutput = await captureStderrAsync(() => reportDetachedSessionPointerGuidance(stale, '/tmp'));
    assert.match(staleOutput, /\[omx\] Next steps \(stale-dead session pointer\):/);
    assert.ok(staleOutput.includes('omx session pointer recover --cwd "$PWD" --json'));
    assert.doesNotMatch(staleOutput, /distinct user-specified OMX_ROOT/);

    const malformed = Object.assign(
      detachedLeaderFailureErrorForTest({ abortCode: 'session_pointer_unusable' }),
      { pointerStatus: 'malformed' },
    );
    const malformedOutput = await captureStderrAsync(() => reportDetachedSessionPointerGuidance(malformed, '/tmp'));
    assert.match(malformedOutput, /\[omx\] Next steps \(uncertain malformed session pointer\):/);
    assert.match(malformedOutput, /Inspect only/);
    assert.doesNotMatch(malformedOutput, /forensic bytes/);

    const ownerConflict = detachedLeaderFailureErrorForTest({
      abortCode: 'session_pointer_owner_conflict',
      pointerStatus: 'identity-indeterminate',
      ownerOmxSessionId: 'not-an-omx-id',
      nativeSessionId: 'also-not-a-uuid',
    });
    assert.equal((ownerConflict as { pointerStatus?: string }).pointerStatus, 'identity-indeterminate');
    assert.equal((ownerConflict as { ownerOmxSessionId?: string }).ownerOmxSessionId, undefined);
  });

  it('links detached stale-owner guidance only when the exact pointer mapping revalidates', async () => {
    const wd = await createRepoCwd('omx-next-steps-detached-owner-');
    const ownerId = 'omx-detached-verified-owner';
    const nativeId = '01a2b3dc-31f9-7511-bbb9-ea1bbc713887';
    try {
      await writeSessionStart(wd, ownerId, {
        pid: 2_147_483_647,
        nativeSessionId: nativeId,
      });
      const ownerConflict = detachedLeaderFailureErrorForTest({
        abortCode: 'session_pointer_owner_conflict',
        pointerStatus: 'usable',
        ownerOmxSessionId: ownerId,
        nativeSessionId: nativeId,
      });
      const output = await captureStderrAsync(() => reportDetachedSessionPointerGuidance(ownerConflict, wd));
      assert.match(output, /Next steps \(verified-dead session pointer\)/);
      assert.match(output, new RegExp(`OMX session: ${ownerId}`));
      assert.match(output, new RegExp(`Native Codex session: ${nativeId}`));
      assert.match(output, new RegExp(`omx resume ${nativeId}`));
      assert.doesNotMatch(output, new RegExp(`omx resume ${ownerId}`));
      assert.equal((output.match(/omx resume/g) ?? []).length, 1);

      const changedMapping = detachedLeaderFailureErrorForTest({
        abortCode: 'session_pointer_owner_conflict',
        pointerStatus: 'usable',
        ownerOmxSessionId: ownerId,
        nativeSessionId: '01a2b3dc-31f9-7511-bbb9-ea1bbc713888',
      });
      const changedOutput = await captureStderrAsync(() => reportDetachedSessionPointerGuidance(changedMapping, wd));
      assert.match(changedOutput, /Next steps \(uncertain session pointer\)/);
      assert.doesNotMatch(changedOutput, /OMX session:/);
      assert.doesNotMatch(changedOutput, /Native Codex session:/);
      assert.doesNotMatch(changedOutput, /omx resume/);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('renders validated IDs for live owner guidance and shell-safe tmux targets', () => {
    const ownerId = 'omx-live-owner-1';
    const nativeId = '01a2b3dc-31f9-7511-bbb9-ea1bbc713887';
    const attached = formatSessionPointerNextSteps({
      status: 'live-attached', ownerOmxSessionId: ownerId, nativeSessionId: nativeId, tmuxSessionName: 'omx:owner-1',
    });
    assert.match(attached, new RegExp(`OMX session: ${ownerId}`));
    assert.match(attached, new RegExp(`Native Codex session: ${nativeId}`));
    assert.match(attached, /tmux attach-session -t 'omx:owner-1'/);
    assert.doesNotMatch(attached, /omx resume/);

    const unsafe = formatSessionPointerNextSteps({
      status: 'live-attached', ownerOmxSessionId: ownerId, nativeSessionId: nativeId, tmuxSessionName: 'bad; echo unsafe',
    });
    assert.match(unsafe, /Attach to the existing owner with `omx doctor` guidance/);
    assert.doesNotMatch(unsafe, /bad; echo unsafe/);

    const unattached = formatSessionPointerNextSteps({
      status: 'live-unattached', ownerOmxSessionId: ownerId, nativeSessionId: nativeId,
    });
    assert.match(unattached, new RegExp(`OMX session: ${ownerId}`));
    assert.match(unattached, new RegExp(`Native Codex session: ${nativeId}`));
    assert.match(unattached, /omx doctor/);
  });

  it('omits malformed transported IDs and never builds a resume command from them', () => {
    const stale = formatSessionPointerNextSteps({
      status: 'stale-dead', ownerOmxSessionId: 'omx-good', nativeSessionId: 'not-a-uuid',
    });
    assert.match(stale, /stale-dead session pointer/);
    assert.doesNotMatch(stale, /OMX session:/);
    assert.doesNotMatch(stale, /Native Codex session:/);
    assert.doesNotMatch(stale, /omx resume/);

    const live = formatSessionPointerNextSteps({
      status: 'live-attached', ownerOmxSessionId: 'unsafe; command', nativeSessionId: 'not-a-uuid', tmuxSessionName: 'omx-live',
    });
    assert.match(live, /live attached session pointer owner/);
    assert.doesNotMatch(live, /unsafe; command/);
    assert.doesNotMatch(live, /Native Codex session:/);
    assert.doesNotMatch(live, /omx resume/);
  });
});
