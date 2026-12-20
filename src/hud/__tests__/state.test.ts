import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import childProcess, { execFileSync } from 'node:child_process';
import fs, { existsSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { mkdtemp, mkdir, rename, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, relative } from 'node:path';
import { renderHud } from '../render.js';
import { readCurrentSessionId } from '../../mcp/state-paths.js';
import { sameFilePath } from '../../utils/paths.js';
import { recordSkillActivation } from '../../hooks/keyword-detector.js';
import { createSubagentTrackingState, recordSubagentTurn, writeSubagentTrackingState } from '../../subagents/tracker.js';
import {
  buildGitBranchLabel,
  readGitBranch,
  readAllState,
  readHudLayoutProjection,
  readTeamState,
  readHudNotifyState,
  readSessionState,
  readRalphState,
  readRalplanState,
  readUltragoalState,
  readDeepInterviewState,
  readAutoresearchState,
  readUltraqaState,
  readGuardexFinishState,
  readHudConfig,
  normalizeHudConfig,
} from '../state.js';

function gitRunnerFromMap(map: Record<string, string | Error>) {
  return (_cwd: string, args: string[]) => {
    const command = 'git ' + args.join(' ');
    const value = map[command];
    if (value instanceof Error) return null;
    if (value === undefined) throw new Error('Unexpected command: ' + command);
    return value;
  };
}

async function withWindowsPlatform(run: () => Promise<void> | void): Promise<void> {
  const originalPlatform = Object.getOwnPropertyDescriptor(process, 'platform');
  Object.defineProperty(process, 'platform', { value: 'win32', configurable: true });
  try {
    await run();
  } finally {
    if (originalPlatform) {
      Object.defineProperty(process, 'platform', originalPlatform);
    }
  }
}

function stripSgr(text: string): string {
  return text.replace(/\x1b\[[0-9;]*m/g, '');
}

async function withTempRepo(prefix: string, run: (cwd: string) => Promise<void>): Promise<void> {
  const cwd = await mkdtemp(join(tmpdir(), prefix));
  try {
    await run(cwd);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

async function writeModeState(cwd: string, mode: string, state: unknown): Promise<void> {
  const stateDir = join(cwd, '.omx', 'state');
  await mkdir(stateDir, { recursive: true });
  await writeFile(join(stateDir, mode + '-state.json'), JSON.stringify(state));
}

async function writeGuardexFinishEvents(cwd: string, runId: string, events: unknown[]): Promise<void> {
  const runDir = join(cwd, '.omx', 'state', 'finish-runs');
  await mkdir(runDir, { recursive: true });
  await writeFile(join(runDir, `${runId}.jsonl`), `${events.map(event => JSON.stringify(event)).join('\n')}\n`);
}

describe('readGuardexFinishState', () => {
  it('reads the latest non-pending phase from a live finish process', async () => {
    await withTempRepo('omx-hud-guardex-finish-', async (cwd) => {
      const runId = `finish-test-${process.pid}-12345678`;
      const timestamp = new Date().toISOString();
      await writeGuardexFinishEvents(cwd, runId, [
        { schemaVersion: 1, runId, timestamp, stage: 'cleanup', state: 'pending', index: 8, total: 8, label: 'Cleanup' },
        { schemaVersion: 1, runId, timestamp, stage: 'review', state: 'running', index: 4, total: 8, label: 'AI review' },
      ]);

      assert.deepEqual(await readGuardexFinishState(cwd), {
        active: true,
        stage: 'review',
        state: 'running',
        index: 4,
        total: 8,
        label: 'AI review',
        updatedAt: timestamp,
      });
      assert.equal((await readAllState(cwd)).guardexFinish, null);
      const enabledConfig = normalizeHudConfig({ guardex: { enabled: true } });
      assert.equal((await readAllState(cwd, enabledConfig)).guardexFinish?.stage, 'review');
    });
  });

  it('shares Git layout misses with Guardex but discovers a new repo on the next frame', async (t) => {
    await withTempRepo('omx-hud-guardex-layout-', async (cwd) => {
      const nested = join(cwd, 'src');
      await mkdir(nested);
      const config = normalizeHudConfig({ guardex: { enabled: true } });
      const runId = `finish-test-${process.pid}-12345678`;
      await writeGuardexFinishEvents(cwd, runId, [
        { schemaVersion: 1, runId, timestamp: new Date().toISOString(), stage: 'review', state: 'running', index: 4, total: 8, label: 'AI review' },
      ]);
      const probe = t.mock.method(fs, 'statSync');
      syncBuiltinESMExports();
      try {
        const before = await readAllState(nested, config);
        assert.equal(before.guardexFinish, null);
        assert.equal(probe.mock.calls.filter(call => call.arguments[0] === join(nested, '.git')).length, 1);

        await mkdir(join(cwd, '.git'));
        probe.mock.resetCalls();
        const frame = await readAllState(nested, config);
        assert.equal(frame.guardexFinish?.stage, 'review');
        assert.equal(probe.mock.calls.filter(call => call.arguments[0] === join(nested, '.git')).length, 1);
      } finally {
        probe.mock.restore();
        syncBuiltinESMExports();
      }
    });
  });

  it('hides a finish run after its terminal cleanup event', async () => {
    await withTempRepo('omx-hud-guardex-finished-', async (cwd) => {
      const runId = `finish-test-${process.pid}-12345678`;
      await writeGuardexFinishEvents(cwd, runId, [
        { schemaVersion: 1, runId, timestamp: new Date().toISOString(), stage: 'cleanup', state: 'finished', index: 8, total: 8, label: 'Cleanup' },
      ]);

      assert.equal(await readGuardexFinishState(cwd), null);
    });
  });

  it('ignores malformed trailing JSON and keeps the last valid live phase', async () => {
    await withTempRepo('omx-hud-guardex-partial-', async (cwd) => {
      const runId = `finish-test-${process.pid}-12345678`;
      const runDir = join(cwd, '.omx', 'state', 'finish-runs');
      await mkdir(runDir, { recursive: true });
      await writeFile(join(runDir, `${runId}.jsonl`), [
        JSON.stringify({ schemaVersion: 1, runId, timestamp: new Date().toISOString(), stage: 'ci', state: 'running', index: 6, total: 8, label: 'CI checks' }),
        '{"schemaVersion":1,"stage":',
      ].join('\n'));

      assert.equal((await readGuardexFinishState(cwd))?.stage, 'ci');
    });
  });

  it('hides an abandoned run whose finish process is no longer alive', async () => {
    await withTempRepo('omx-hud-guardex-abandoned-', async (cwd) => {
      const runId = 'finish-test-2147483647-12345678';
      await writeGuardexFinishEvents(cwd, runId, [
        { schemaVersion: 1, runId, timestamp: new Date().toISOString(), stage: 'merge', state: 'running', index: 7, total: 8, label: 'Merge' },
      ]);

      assert.equal(await readGuardexFinishState(cwd), null);
    });
  });

  it('bounds metadata reads when historical finish streams accumulate', async () => {
    await withTempRepo('omx-hud-guardex-bounded-', async (cwd) => {
      const timestamp = new Date().toISOString();
      for (let index = 0; index < 40; index += 1) {
        const startedAt = (Date.now() - index).toString(36);
        const runId = `finish-${startedAt}-${process.pid}-${String(index).padStart(8, '0')}`;
        await writeGuardexFinishEvents(cwd, runId, [
          { schemaVersion: 1, runId, timestamp, stage: 'review', state: 'running', index: 4, total: 8, label: 'AI review' },
        ]);
      }

      let metadataReads = 0;
      const state = await readGuardexFinishState(cwd, {
        statFile: async path => {
          metadataReads += 1;
          return stat(path);
        },
      });

      assert.equal(state?.stage, 'review');
      assert.equal(metadataReads, 32);
    });
  });
});

describe('readHudConfig', () => {
  it('loads the project-local config when invoked from a nested directory', async () => {
    await withTempRepo('omx-hud-config-nested-', async (cwd) => {
      initGitRepo(cwd);
      const nested = join(cwd, 'packages', 'app');
      await mkdir(join(cwd, '.omx'), { recursive: true });
      await mkdir(nested, { recursive: true });
      await writeFile(join(cwd, '.omx', 'hud-config.json'), JSON.stringify({ guardex: { enabled: true } }));

      assert.equal((await readHudConfig(nested)).guardex?.enabled, true);
    });
  });
});

function initGitRepo(cwd: string): void {
  execFileSync('git', ['init'], { cwd, stdio: 'ignore' });
  execFileSync('git', ['checkout', '-b', 'safe-branch'], { cwd, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'Test User'], { cwd, stdio: 'ignore' });
  execFileSync('git', ['remote', 'add', 'origin', 'https://github.com/acme/origin-repo.git'], { cwd, stdio: 'ignore' });
  execFileSync('git', ['commit', '--allow-empty', '-m', 'init'], { cwd, stdio: 'ignore' });
}

async function createWorktreePointerFixture(cwd: string, options: { withOrigin?: boolean } = {}): Promise<void> {
  const gitDir = join(cwd, '.git-admin', 'worktrees', 'feature');
  const commonDir = join(cwd, '.git-admin');
  await mkdir(commonDir, { recursive: true });
  await mkdir(join(gitDir, 'logs', 'refs', 'heads'), { recursive: true });
  await writeFile(join(cwd, '.git'), `gitdir: ${relative(cwd, gitDir)}\n`);
  await writeFile(join(gitDir, 'HEAD'), 'ref: refs/heads/worktree-branch\n');
  await writeFile(join(gitDir, 'commondir'), '../..\n');
  if (options.withOrigin !== false) {
    await writeFile(join(commonDir, 'config'), [
      '[remote "origin"]',
      '  url = git@github.com:acme/worktree-repo.git',
      '',
    ].join('\n'));
  }
}

describe('readGitBranch', () => {
  it('returns null in a non-git directory without printing git fatal noise', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-hud-state-'));
    const stderrChunks: string[] = [];
    const originalWrite = process.stderr.write.bind(process.stderr);

    const patchedWrite = ((chunk: string | Uint8Array, encodingOrCallback?: BufferEncoding | ((err?: Error | null) => void), callback?: (err?: Error | null) => void) => {
      const text = typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf-8');
      stderrChunks.push(text);
      if (typeof encodingOrCallback === 'function') encodingOrCallback(null);
      if (typeof callback === 'function') callback(null);
      return true;
    }) as typeof process.stderr.write;

    process.stderr.write = patchedWrite;

    try {
      assert.equal(readGitBranch(cwd), null);
    } finally {
      process.stderr.write = originalWrite;
      await rm(cwd, { recursive: true, force: true });
    }

    assert.equal(stderrChunks.join('').includes('not a git repository'), false);
  });

  it('uses the Windows fast path for worktree .git file pointers', async () => {
    await withTempRepo('omx-hud-worktree-branch-', async (cwd) => {
      await createWorktreePointerFixture(cwd);
      await withWindowsPlatform(() => {
        assert.equal(readGitBranch(cwd), 'worktree-branch');
      });
    });
  });
});

describe('buildGitBranchLabel', () => {
  it('keeps the branch when origin lookup fails', () => {
    const gitRunner = gitRunnerFromMap({
      'git rev-parse --abbrev-ref HEAD': 'fix/hud-regression',
      'git remote get-url origin': new Error('missing origin'),
      'git remote': '',
      'git rev-parse --show-toplevel': new Error('no top-level'),
    });

    assert.equal(buildGitBranchLabel('/repo', undefined, gitRunner), 'fix/hud-regression');
  });

  it('prefers configured remoteName over origin', () => {
    const gitRunner = gitRunnerFromMap({
      'git rev-parse --abbrev-ref HEAD': 'feature/test',
      'git remote get-url upstream': 'git@github.com:acme/upstream-repo.git',
      'git remote get-url origin': 'git@github.com:acme/origin-repo.git',
    });

    assert.equal(buildGitBranchLabel('/repo', {
      preset: 'focused',
      git: { display: 'repo-branch', remoteName: 'upstream' },
      statusLine: { preset: 'focused' },
    }, gitRunner), 'upstream-repo/feature/test');
  });

  it('prefers origin over first-remote fallback', () => {
    const gitRunner = gitRunnerFromMap({
      'git rev-parse --abbrev-ref HEAD': 'feature/test',
      'git remote get-url origin': 'https://github.com/acme/origin-repo.git',
    });

    assert.equal(buildGitBranchLabel('/repo', undefined, gitRunner), 'origin-repo/feature/test');
  });

  it('falls back to the first resolvable remote when origin is absent', () => {
    const gitRunner = gitRunnerFromMap({
      'git rev-parse --abbrev-ref HEAD': 'feature/test',
      'git remote get-url origin': new Error('missing origin'),
      'git remote': 'upstream\nbackup',
      'git remote get-url upstream': 'https://github.com/acme/upstream-repo.git',
    });

    assert.equal(buildGitBranchLabel('/repo', undefined, gitRunner), 'upstream-repo/feature/test');
  });

  it('probes a failed remote only once when fallback names overlap', () => {
    for (const remoteName of ['origin', 'upstream']) {
      const probes: string[] = [];
      const runner = gitRunnerFromMap({
        'git rev-parse --abbrev-ref HEAD': 'main',
        'git remote get-url origin': new Error('unavailable'),
        'git remote get-url upstream': new Error('unavailable'),
        'git remote': remoteName,
        'git rev-parse --show-toplevel': '/tmp/project',
      });
      const label = buildGitBranchLabel('/repo', {
        preset: 'focused',
        git: { display: 'repo-branch', remoteName },
        statusLine: { preset: 'focused' },
      }, (cwd, args) => {
        if (args[1] === 'get-url') probes.push(args[2]);
        return runner(cwd, args);
      });
      assert.equal(label, 'project/main');
      assert.deepEqual(probes, remoteName === 'origin' ? ['origin'] : ['upstream', 'origin']);
    }
  });

  it('falls back to repo basename when no remote resolves', () => {
    const gitRunner = gitRunnerFromMap({
      'git rev-parse --abbrev-ref HEAD': 'feature/test',
      'git remote get-url origin': new Error('missing origin'),
      'git remote': 'upstream',
      'git remote get-url upstream': new Error('missing upstream'),
      'git rev-parse --show-toplevel': '/tmp/project-repo',
    });

    assert.equal(buildGitBranchLabel('/repo', undefined, gitRunner), 'project-repo/feature/test');
  });

  it('omits repo prefix in branch display mode', () => {
    const gitRunner = gitRunnerFromMap({
      'git rev-parse --abbrev-ref HEAD': 'feature/test',
    });

    assert.equal(buildGitBranchLabel('/repo', {
      preset: 'focused',
      git: { display: 'branch' },
      statusLine: { preset: 'focused' },
    }, gitRunner), 'feature/test');
  });

  it('uses explicit repoLabel before any git remote lookup', () => {
    const gitRunner = gitRunnerFromMap({
      'git rev-parse --abbrev-ref HEAD': 'feature/test',
    });

    assert.equal(buildGitBranchLabel('/repo', {
      preset: 'focused',
      git: { display: 'repo-branch', repoLabel: 'manual' },
      statusLine: { preset: 'focused' },
    }, gitRunner), 'manual/feature/test');
  });

  it('does not execute shell metacharacters from config.git.remoteName in the non-Windows fallback path', { skip: process.platform === 'win32' }, async () => {
    await withTempRepo('omx-hud-remote-name-shell-', async (cwd) => {
      initGitRepo(cwd);
      const markerPath = join(cwd, 'remote-name-injected');
      const maliciousRemoteName = `origin; touch ${markerPath}`;

      const label = buildGitBranchLabel(cwd, {
        preset: 'focused',
        git: { display: 'repo-branch', remoteName: maliciousRemoteName },
        statusLine: { preset: 'focused' },
      });

      assert.equal(label, 'origin-repo/safe-branch');
      assert.equal(existsSync(markerPath), false);
    });
  });

  it('resolves the Windows worktree pointer once for the branch and common-dir remote', async (t) => {
    await withTempRepo('omx-hud-worktree-remote-', async (cwd) => {
      await createWorktreePointerFixture(cwd);
      await withWindowsPlatform(() => {
        const probe = t.mock.method(fs, 'statSync');
        syncBuiltinESMExports();
        try {
          assert.equal(buildGitBranchLabel(cwd), 'worktree-repo/worktree-branch');
          assert.equal(probe.mock.calls.filter(call => call.arguments[0] === join(cwd, '.git')).length, 1);
        } finally {
          probe.mock.restore();
          syncBuiltinESMExports();
        }
      });
    });
  });

  it('reads missing Windows config files once per refresh and notices a new remote', async (t) => {
    await withTempRepo('omx-hud-worktree-top-', async (cwd) => {
      await createWorktreePointerFixture(cwd, { withOrigin: false });
      const common = join(cwd, '.git-admin');
      await withWindowsPlatform(() => {
        const probe = t.mock.method(fs, 'readFileSync');
        syncBuiltinESMExports();
        try {
          assert.equal(buildGitBranchLabel(cwd), `${basename(cwd)}/worktree-branch`);
          const configs = [join(common, 'worktrees', 'feature', 'config'), join(common, 'config')];
          assert.deepEqual(probe.mock.calls.map(call => String(call.arguments[0])).filter(path => configs.includes(path)), configs);
        } finally {
          probe.mock.restore();
          syncBuiltinESMExports();
        }
      });
      await writeFile(join(common, 'config'), remoteConfig('https://github.com/acme/new-origin.git'));
      await withWindowsPlatform(() => {
        assert.equal(buildGitBranchLabel(cwd), 'new-origin/worktree-branch');
      });
    });
  });
});


type CountingGitState = { branch: string | null; remoteUrl: string };

function countingGitRunner(state: CountingGitState) {
  const calls: string[] = [];
  const runner = (_cwd: string, args: string[]) => {
    const command = args.join(' ');
    calls.push(command);
    if (command === 'rev-parse --abbrev-ref HEAD') return state.branch;
    if (command === 'remote get-url origin') return state.remoteUrl;
    throw new Error('Unexpected command: git ' + command);
  };
  return { runner, calls };
}

function remoteConfig(url: string): string {
  return ['[remote "origin"]', `  url = ${url}`, ''].join('\n');
}

async function createPlainGitDirFixture(cwd: string, branch: string, url: string): Promise<void> {
  const gitDir = join(cwd, '.git');
  await mkdir(gitDir, { recursive: true });
  await writeFile(join(gitDir, 'HEAD'), `ref: refs/heads/${branch}\n`);
  await writeFile(join(gitDir, 'config'), remoteConfig(url));
}

// git replaces HEAD and config by renaming a freshly written <file>.lock over them.
async function rewriteLikeGit(path: string, content: string): Promise<void> {
  await writeFile(`${path}.lock`, content);
  await rename(`${path}.lock`, path);
}

describe('buildGitBranchLabel caching', () => {
  it('reuses the label while HEAD and config are unchanged', async () => {
    await withTempRepo('omx-hud-label-cache-hit-', async (cwd) => {
      await createPlainGitDirFixture(cwd, 'main', 'https://github.com/acme/first-repo.git');
      const { runner, calls } = countingGitRunner({ branch: 'main', remoteUrl: 'https://github.com/acme/first-repo.git' });

      assert.equal(buildGitBranchLabel(cwd, undefined, runner), 'first-repo/main');
      assert.equal(calls.length, 2);
      assert.equal(buildGitBranchLabel(cwd, undefined, runner), 'first-repo/main');
      assert.equal(buildGitBranchLabel(cwd, undefined, runner), 'first-repo/main');
      assert.equal(calls.length, 2);
    });
  });

  it('recomputes an unchanged label once the cache entry is 30 seconds old', async (t) => {
    await withTempRepo('omx-hud-label-cache-ttl-', async (cwd) => {
      await createPlainGitDirFixture(cwd, 'main', 'https://github.com/acme/first-repo.git');
      const state = { branch: 'main', remoteUrl: 'https://github.com/acme/first-repo.git' };
      const { runner, calls } = countingGitRunner(state);
      let now = 1_700_000_000_000;
      t.mock.method(Date, 'now', () => now);

      assert.equal(buildGitBranchLabel(cwd, undefined, runner), 'first-repo/main');
      // A change the fingerprint cannot see, such as an insteadOf rule in the global config.
      state.remoteUrl = 'https://github.com/acme/rewritten-repo.git';
      now += 29_999;
      assert.equal(buildGitBranchLabel(cwd, undefined, runner), 'first-repo/main');
      assert.equal(calls.length, 2);
      now += 1;
      assert.equal(buildGitBranchLabel(cwd, undefined, runner), 'rewritten-repo/main');
      assert.equal(calls.length, 4);
    });
  });

  it('walks ancestors once per Windows label lookup without throwing for missing .git entries', async (t) => {
    await withTempRepo('omx-hud-no-layout-', async (cwd) => {
      const probe = t.mock.method(fs, 'statSync');
      const git = t.mock.method(childProcess, 'execFileSync', () => 'main\n');
      syncBuiltinESMExports();
      try {
        await withWindowsPlatform(() => {
          const config = normalizeHudConfig({ git: { display: 'branch' } });
          for (const count of [1, 2]) {
            assert.equal(buildGitBranchLabel(cwd, config), 'main');
            assert.equal(git.mock.callCount(), count);
            const calls = probe.mock.calls.filter(call => call.arguments[0] === join(cwd, '.git'));
            assert.equal(calls.length, count);
            assert.ifError(calls[count - 1].error);
          }
        });
      } finally {
        git.mock.restore();
        probe.mock.restore();
        syncBuiltinESMExports();
      }
    });
  });

  it('stats each git fingerprint file once without throwing for absent reftables on a cache hit', async (t) => {
    await withTempRepo('omx-hud-label-cache-stats-', async (cwd) => {
      await createPlainGitDirFixture(cwd, 'main', 'https://github.com/acme/first-repo.git');
      const { runner } = countingGitRunner({ branch: 'main', remoteUrl: 'https://github.com/acme/first-repo.git' });
      buildGitBranchLabel(cwd, undefined, runner);

      const probe = t.mock.method(fs, 'statSync');
      syncBuiltinESMExports();
      try {
        assert.equal(buildGitBranchLabel(cwd, undefined, runner), 'first-repo/main');
        for (const file of ['HEAD', 'config', 'reftable/tables.list']) {
          const calls = probe.mock.calls.filter(call => call.arguments[0] === join(cwd, '.git', file));
          assert.equal(calls.length, 1, file);
          assert.ifError(calls[0].error);
        }
      } finally {
        probe.mock.restore();
        syncBuiltinESMExports();
      }
    });
  });

  it('recomputes after a backward clock adjustment', async (t) => {
    await withTempRepo('omx-hud-label-cache-clock-back-', async (cwd) => {
      await createPlainGitDirFixture(cwd, 'main', 'https://github.com/acme/first-repo.git');
      const state = { branch: 'main', remoteUrl: 'https://github.com/acme/first-repo.git' };
      const { runner, calls } = countingGitRunner(state);
      let now = 1_700_000_000_000;
      t.mock.method(Date, 'now', () => now);

      assert.equal(buildGitBranchLabel(cwd, undefined, runner), 'first-repo/main');
      assert.equal(calls.length, 2);
      // Simulate a backward clock adjustment (e.g., NTP correction)
      now -= 5_000;
      // A change the fingerprint cannot see. The cache should be invalidated
      // even though the age is negative, preventing stale labels during time adjustments.
      state.remoteUrl = 'https://github.com/acme/rewritten-repo.git';
      assert.equal(buildGitBranchLabel(cwd, undefined, runner), 'rewritten-repo/main');
      assert.equal(calls.length, 4);
    });
  });

  it('recomputes after HEAD is replaced, even with the same size and mtime', async () => {
    await withTempRepo('omx-hud-label-cache-head-', async (cwd) => {
      await createPlainGitDirFixture(cwd, 'main', 'https://github.com/acme/first-repo.git');
      const headPath = join(cwd, '.git', 'HEAD');
      const fixedSeconds = 1_700_000_000;
      await utimes(headPath, fixedSeconds, fixedSeconds);
      const state = { branch: 'main', remoteUrl: 'https://github.com/acme/first-repo.git' };
      const { runner, calls } = countingGitRunner(state);

      assert.equal(buildGitBranchLabel(cwd, undefined, runner), 'first-repo/main');
      const before = await stat(headPath);

      state.branch = 'next';
      await writeFile(`${headPath}.lock`, 'ref: refs/heads/next\n');
      await utimes(`${headPath}.lock`, fixedSeconds, fixedSeconds);
      await rename(`${headPath}.lock`, headPath);
      const after = await stat(headPath);
      assert.equal(after.size, before.size);
      assert.equal(after.mtimeMs, before.mtimeMs);
      assert.notEqual(after.ino, before.ino);

      assert.equal(buildGitBranchLabel(cwd, undefined, runner), 'first-repo/next');
      assert.equal(calls.length, 4);
    });
  });

  it('recomputes after the remote url in config changes', async () => {
    await withTempRepo('omx-hud-label-cache-remote-', async (cwd) => {
      await createPlainGitDirFixture(cwd, 'main', 'https://github.com/acme/first-repo.git');
      const state = { branch: 'main', remoteUrl: 'https://github.com/acme/first-repo.git' };
      const { runner, calls } = countingGitRunner(state);

      assert.equal(buildGitBranchLabel(cwd, undefined, runner), 'first-repo/main');

      state.remoteUrl = 'https://github.com/acme/renamed-repository.git';
      await rewriteLikeGit(join(cwd, '.git', 'config'), remoteConfig(state.remoteUrl));

      assert.equal(buildGitBranchLabel(cwd, undefined, runner), 'renamed-repository/main');
      assert.equal(calls.length, 4);
    });
  });

  it('recomputes after the common-dir config of a worktree changes', async () => {
    await withTempRepo('omx-hud-label-cache-worktree-', async (cwd) => {
      await createWorktreePointerFixture(cwd);
      const state = { branch: 'worktree-branch', remoteUrl: 'git@github.com:acme/worktree-repo.git' };
      const { runner, calls } = countingGitRunner(state);

      assert.equal(buildGitBranchLabel(cwd, undefined, runner), 'worktree-repo/worktree-branch');
      assert.equal(buildGitBranchLabel(cwd, undefined, runner), 'worktree-repo/worktree-branch');
      assert.equal(calls.length, 2);

      state.remoteUrl = 'git@github.com:acme/moved-repository.git';
      await rewriteLikeGit(join(cwd, '.git-admin', 'config'), remoteConfig(state.remoteUrl));

      assert.equal(buildGitBranchLabel(cwd, undefined, runner), 'moved-repository/worktree-branch');
      assert.equal(calls.length, 4);
    });
  });

  it('keeps one cached label per git display config', async () => {
    await withTempRepo('omx-hud-label-cache-config-', async (cwd) => {
      await createPlainGitDirFixture(cwd, 'main', 'https://github.com/acme/first-repo.git');
      const { runner, calls } = countingGitRunner({ branch: 'main', remoteUrl: 'https://github.com/acme/first-repo.git' });
      const branchOnly = { preset: 'focused', git: { display: 'branch' }, statusLine: { preset: 'focused' } } as const;

      assert.equal(buildGitBranchLabel(cwd, undefined, runner), 'first-repo/main');
      assert.equal(buildGitBranchLabel(cwd, branchOnly, runner), 'main');
      assert.equal(calls.length, 3);
      assert.equal(buildGitBranchLabel(cwd, undefined, runner), 'first-repo/main');
      assert.equal(buildGitBranchLabel(cwd, branchOnly, runner), 'main');
      assert.equal(calls.length, 3);
    });
  });

  it('does not cache when there is no git layout', async () => {
    await withTempRepo('omx-hud-label-cache-nogit-', async (cwd) => {
      const { runner, calls } = countingGitRunner({ branch: 'main', remoteUrl: 'https://github.com/acme/first-repo.git' });

      assert.equal(buildGitBranchLabel(cwd, undefined, runner), 'first-repo/main');
      assert.equal(buildGitBranchLabel(cwd, undefined, runner), 'first-repo/main');
      assert.equal(calls.length, 4);
    });
  });

  it('does not cache a null label', async () => {
    await withTempRepo('omx-hud-label-cache-null-', async (cwd) => {
      await createPlainGitDirFixture(cwd, 'main', 'https://github.com/acme/first-repo.git');
      const state: CountingGitState = { branch: null, remoteUrl: 'https://github.com/acme/first-repo.git' };
      const { runner, calls } = countingGitRunner(state);

      assert.equal(buildGitBranchLabel(cwd, undefined, runner), null);
      assert.equal(buildGitBranchLabel(cwd, undefined, runner), null);
      assert.equal(calls.length, 2);

      // The first commit creates refs/heads/main without touching HEAD or config.
      state.branch = 'main';
      assert.equal(buildGitBranchLabel(cwd, undefined, runner), 'first-repo/main');
    });
  });

  it('shows a branch switch and a remote change from real git on the next call', { skip: process.platform === 'win32' }, async () => {
    await withTempRepo('omx-hud-label-cache-realgit-', async (cwd) => {
      initGitRepo(cwd);

      assert.equal(buildGitBranchLabel(cwd), 'origin-repo/safe-branch');
      execFileSync('git', ['checkout', '-b', 'other-branch'], { cwd, stdio: 'ignore' });
      assert.equal(buildGitBranchLabel(cwd), 'origin-repo/other-branch');
      execFileSync('git', ['remote', 'set-url', 'origin', 'https://github.com/acme/renamed-repo.git'], { cwd, stdio: 'ignore' });
      assert.equal(buildGitBranchLabel(cwd), 'renamed-repo/other-branch');
      execFileSync('git', ['checkout', '--detach'], { cwd, stdio: 'ignore' });
      assert.equal(buildGitBranchLabel(cwd), 'renamed-repo/HEAD');
    });
  });

  it('shows a branch switch in a reftable repository and its linked worktree', { skip: process.platform === 'win32' }, async (t) => {
    await withTempRepo('omx-hud-label-cache-reftable-', async (cwd) => {
      try {
        execFileSync('git', ['init', '--ref-format=reftable'], { cwd, stdio: 'ignore' });
      } catch {
        t.skip('git does not support --ref-format=reftable');
        return;
      }
      const git = (dir: string, ...args: string[]) => execFileSync('git', args, { cwd: dir, stdio: 'ignore' });
      git(cwd, 'config', 'user.email', 'test@example.com');
      git(cwd, 'config', 'user.name', 'Test User');
      git(cwd, 'remote', 'add', 'origin', 'https://github.com/acme/reftable-repo.git');
      git(cwd, 'checkout', '-b', 'first-branch');
      git(cwd, 'commit', '--allow-empty', '-m', 'init');

      const headPath = join(cwd, '.git', 'HEAD');
      const headBefore = await stat(headPath);
      assert.equal(buildGitBranchLabel(cwd), 'reftable-repo/first-branch');
      git(cwd, 'checkout', '-b', 'second-branch');
      const headAfter = await stat(headPath);
      assert.equal(headAfter.ino, headBefore.ino);
      assert.equal(headAfter.mtimeMs, headBefore.mtimeMs);
      assert.equal(buildGitBranchLabel(cwd), 'reftable-repo/second-branch');

      const worktree = join(cwd, 'linked');
      git(cwd, 'worktree', 'add', '-b', 'linked-branch', worktree);
      assert.equal(buildGitBranchLabel(worktree), 'reftable-repo/linked-branch');
      git(worktree, 'checkout', '-b', 'linked-next');
      assert.equal(buildGitBranchLabel(worktree), 'reftable-repo/linked-next');
      assert.equal(buildGitBranchLabel(cwd), 'reftable-repo/second-branch');
    });
  });
});


describe('readUltragoalState', { concurrency: false }, () => {
  it('summarizes active ultragoal progress from goals.json', async () => {
    await withTempRepo('omx-hud-ultragoal-', async (cwd) => {
      const ultragoalDir = join(cwd, '.omx', 'ultragoal');
      await mkdir(ultragoalDir, { recursive: true });
      await writeFile(join(ultragoalDir, 'goals.json'), JSON.stringify({
        version: 1,
        activeGoalId: 'G002-hud-progress',
        goals: [
          { id: 'G001-plan', title: 'Plan', objective: 'Create the plan', status: 'complete' },
          { id: 'G002-hud-progress', title: 'HUD progress display', objective: 'show active ultragoal objective in OMX HUD', status: 'in_progress' },
          { id: 'G003-tests', title: 'Tests', objective: 'Validate the HUD display', status: 'pending' },
        ],
      }));

      const state = await readUltragoalState(cwd);

      assert.deepEqual(state, {
        active: true,
        status: 'in_progress',
        total: 3,
        complete: 1,
        pending: 1,
        inProgress: 1,
        failed: 0,
        reviewBlocked: 0,
        needsUserDecision: 0,
        progressTotal: 3,
        activeGoal: {
          id: 'G002-hud-progress',
          title: 'HUD progress display',
          objective: 'show active ultragoal objective in OMX HUD',
          status: 'in_progress',
          index: 2,
        },
        ongoingGoals: [
          {
            id: 'G002-hud-progress',
            title: 'HUD progress display',
            objective: 'show active ultragoal objective in OMX HUD',
            status: 'in_progress',
            index: 2,
          },
          {
            id: 'G003-tests',
            title: 'Tests',
            objective: 'Validate the HUD display',
            status: 'pending',
            index: 3,
          },
        ],
        nextGoals: [
          {
            id: 'G003-tests',
            title: 'Tests',
            objective: 'Validate the HUD display',
            status: 'pending',
            index: 3,
          },
        ],
      });
    });
  });

  it('treats aggregate completion as terminal for HUD while preserving microgoal bookkeeping counts', async () => {
    await withTempRepo('omx-hud-ultragoal-aggregate-active-', async (cwd) => {
      const ultragoalDir = join(cwd, '.omx', 'ultragoal');
      await mkdir(ultragoalDir, { recursive: true });
      await writeFile(join(ultragoalDir, 'goals.json'), JSON.stringify({
        version: 1,
        activeGoalId: 'G002-running',
        aggregateCompletion: {
          status: 'complete',
          completedAt: '2026-06-01T12:00:00.000Z',
          evidence: 'task-scoped Codex aggregate completed after strict reconciliation',
        },
        goals: [
          { id: 'G001-done', title: 'Done', objective: 'Completed prior work', status: 'complete' },
          { id: 'G002-running', title: 'Running', objective: 'Finish active repo-native work', status: 'in_progress' },
          { id: 'G003-pending', title: 'Pending', objective: 'Finish follow-up work', status: 'pending' },
        ],
      }));

      const state = await readUltragoalState(cwd);

      assert.equal(state?.active, false);
      assert.equal(state?.status, 'complete');
      assert.equal(state?.activeGoal, undefined);
      assert.equal(state?.complete, 1);
      assert.equal(state?.inProgress, 1);
      assert.equal(state?.pending, 1);
      assert.deepEqual(state?.ongoingGoals, []);
    });
  });
  it('treats reconciled task-scoped aggregate completion as inactive in HUD state', async () => {
    await withTempRepo('omx-hud-ultragoal-aggregate-reconciled-', async (cwd) => {
      const ultragoalDir = join(cwd, '.omx', 'ultragoal');
      await mkdir(ultragoalDir, { recursive: true });
      await writeFile(join(ultragoalDir, 'goals.json'), JSON.stringify({
        version: 1,
        aggregateCompletion: {
          status: 'complete',
          completedAt: '2026-06-01T12:00:00.000Z',
          evidence: 'task-scoped Codex aggregate completed and active microgoal row was reconciled',
        },
        goals: [
          { id: 'G001-reconciled', title: 'Reconciled', objective: 'Finish active repo-native work', status: 'complete', completedAt: '2026-06-01T12:00:00.000Z' },
        ],
      }));

      const state = await readUltragoalState(cwd);

      assert.equal(state?.active, false);
      assert.equal(state?.status, 'complete');
      assert.equal(state?.activeGoal, undefined);
      assert.equal(state?.complete, 1);
      assert.equal(state?.inProgress, 0);
      assert.equal(state?.pending, 0);
      assert.deepEqual(state?.ongoingGoals, []);
    });
  });

  it('treats superseded pending ultragoal goals as terminal for HUD activity', async () => {
    await withTempRepo('omx-hud-ultragoal-superseded-terminal-', async (cwd) => {
      const ultragoalDir = join(cwd, '.omx', 'ultragoal');
      await mkdir(ultragoalDir, { recursive: true });
      await writeFile(join(ultragoalDir, 'goals.json'), JSON.stringify({
        version: 1,
        activeGoalId: 'G002-old-pending',
        goals: [
          { id: 'G001-done', title: 'Done', objective: 'Completed accepted replacement', status: 'complete' },
          { id: 'G002-old-pending', title: 'Old pending', objective: 'Superseded work that should not remain active in HUD', status: 'pending', steeringStatus: 'superseded', supersededBy: ['G001-done'] },
        ],
      }));

      const state = await readUltragoalState(cwd);

      assert.equal(state?.active, false);
      assert.equal(state?.status, 'complete');
      assert.equal(state?.pending, 0);
      assert.equal(state?.activeGoal, undefined);
      assert.deepEqual(state?.ongoingGoals, []);
      assert.deepEqual(state?.nextGoals, []);
    });
  });

  it('keeps superseded ultragoal goals active until replacements are declared', async () => {
    await withTempRepo('omx-hud-ultragoal-superseded-without-replacements-', async (cwd) => {
      const ultragoalDir = join(cwd, '.omx', 'ultragoal');
      await mkdir(ultragoalDir, { recursive: true });
      await writeFile(join(ultragoalDir, 'goals.json'), JSON.stringify({
        version: 1,
        activeGoalId: 'G002-old-pending',
        goals: [
          { id: 'G001-done', title: 'Done', objective: 'Completed prior work', status: 'complete' },
          { id: 'G002-old-pending', title: 'Old pending', objective: 'Superseded work without an auditable replacement', status: 'pending', steeringStatus: 'superseded' },
        ],
      }));

      const state = await readUltragoalState(cwd);

      assert.equal(state?.active, true);
      assert.equal(state?.status, 'pending');
      assert.equal(state?.pending, 1);
      assert.equal(state?.activeGoal?.id, 'G002-old-pending');
      assert.deepEqual(state?.ongoingGoals?.map((goal) => goal.id), ['G002-old-pending']);
    });
  });

  it('keeps superseded ultragoal goals active until every replacement is resolved', async () => {
    await withTempRepo('omx-hud-ultragoal-superseded-unresolved-replacement-', async (cwd) => {
      const ultragoalDir = join(cwd, '.omx', 'ultragoal');
      await mkdir(ultragoalDir, { recursive: true });
      await writeFile(join(ultragoalDir, 'goals.json'), JSON.stringify({
        version: 1,
        activeGoalId: 'G002-old-pending',
        goals: [
          { id: 'G001-done', title: 'Done', objective: 'Completed prior work', status: 'complete' },
          { id: 'G002-old-pending', title: 'Old pending', objective: 'Superseded work with unfinished replacements', status: 'pending', steeringStatus: 'superseded', supersededBy: ['G003-real-pending'] },
          { id: 'G003-real-pending', title: 'Real pending', objective: 'Finish replacement work', status: 'pending', supersedes: ['G002-old-pending'] },
        ],
      }));

      const state = await readUltragoalState(cwd);

      assert.equal(state?.active, true);
      assert.equal(state?.status, 'pending');
      assert.equal(state?.pending, 2);
      assert.equal(state?.activeGoal?.id, 'G002-old-pending');
      assert.deepEqual(state?.ongoingGoals?.map((goal) => goal.id), ['G002-old-pending', 'G003-real-pending']);
    });
  });

  it('falls through resolved superseded activeGoalId to genuinely active pending ultragoal goals', async () => {
    await withTempRepo('omx-hud-ultragoal-superseded-with-active-pending-', async (cwd) => {
      const ultragoalDir = join(cwd, '.omx', 'ultragoal');
      await mkdir(ultragoalDir, { recursive: true });
      await writeFile(join(ultragoalDir, 'goals.json'), JSON.stringify({
        version: 1,
        activeGoalId: 'G002-old-pending',
        goals: [
          { id: 'G001-done', title: 'Done', objective: 'Completed old work', status: 'complete' },
          { id: 'G002-old-pending', title: 'Old pending', objective: 'Superseded work that should not remain active in HUD', status: 'pending', steeringStatus: 'superseded', supersededBy: ['G003-replacement-done'] },
          { id: 'G003-replacement-done', title: 'Replacement done', objective: 'Completed replacement work', status: 'complete', supersedes: ['G002-old-pending'] },
          { id: 'G004-real-pending', title: 'Real pending', objective: 'Still-active follow-up work', status: 'pending' },
        ],
      }));

      const state = await readUltragoalState(cwd);

      assert.equal(state?.active, true);
      assert.equal(state?.status, 'pending');
      assert.equal(state?.pending, 1);
      assert.equal(state?.activeGoal?.id, 'G004-real-pending');
      assert.deepEqual(state?.ongoingGoals?.map((goal) => goal.id), ['G004-real-pending']);
    });
  });

  it('shows active ultragoal plus the next three pending goals', async () => {
    await withTempRepo('omx-hud-ultragoal-next-pending-', async (cwd) => {
      const ultragoalDir = join(cwd, '.omx', 'ultragoal');
      await mkdir(ultragoalDir, { recursive: true });
      await writeFile(join(ultragoalDir, 'goals.json'), JSON.stringify({
        version: 1,
        activeGoalId: 'G004-active',
        goals: [
          { id: 'G001-done', title: 'Done', objective: 'Complete old work', status: 'complete' },
          { id: 'G002-previous-pending', title: 'Previous pending', objective: 'Do previous pending', status: 'pending' },
          { id: 'G003-running', title: 'Running one', objective: 'Do running one', status: 'in_progress' },
          { id: 'G004-active', title: 'Active selected', objective: 'Do active selected', status: 'in_progress' },
          { id: 'G005-pending', title: 'Pending two', objective: 'Do pending two', status: 'pending' },
          { id: 'G006-blocked', title: 'Blocked one', objective: 'Resolve blocker', status: 'review_blocked' },
          { id: 'G007-pending', title: 'Pending three', objective: 'Do pending three', status: 'pending' },
          { id: 'G008-pending', title: 'Pending four', objective: 'Do pending four', status: 'pending' },
          { id: 'G009-pending', title: 'Hidden pending five', objective: 'Do pending five', status: 'pending' },
        ],
      }));

      const state = await readUltragoalState(cwd);

      assert.deepEqual(state?.ongoingGoals?.map((goal) => goal.id), [
        'G004-active',
        'G005-pending',
        'G007-pending',
        'G008-pending',
      ]);
      assert.deepEqual(state?.nextGoals?.map((goal) => goal.id), [
        'G005-pending',
        'G007-pending',
        'G008-pending',
      ]);
    });
  });

  it('handles fewer than three pending ultragoal goals gracefully', async () => {
    await withTempRepo('omx-hud-ultragoal-fewer-pending-', async (cwd) => {
      const ultragoalDir = join(cwd, '.omx', 'ultragoal');
      await mkdir(ultragoalDir, { recursive: true });
      await writeFile(join(ultragoalDir, 'goals.json'), JSON.stringify({
        version: 1,
        activeGoalId: 'G002-active',
        goals: [
          { id: 'G001-done', title: 'Done', objective: 'Complete old work', status: 'complete' },
          { id: 'G002-active', title: 'Active selected', objective: 'Do active selected', status: 'in_progress' },
          { id: 'G003-pending', title: 'Only pending', objective: 'Do only pending', status: 'pending' },
        ],
      }));

      const state = await readUltragoalState(cwd);

      assert.deepEqual(state?.ongoingGoals?.map((goal) => goal.id), ['G002-active', 'G003-pending']);
      assert.deepEqual(state?.nextGoals?.map((goal) => goal.id), ['G003-pending']);
    });
  });

  it('returns null when no ultragoal plan exists', async () => {
    await withTempRepo('omx-hud-ultragoal-missing-', async (cwd) => {
      assert.equal(await readUltragoalState(cwd), null);
    });
  });

  it('returns null for malformed ultragoal JSON', async () => {
    await withTempRepo('omx-hud-ultragoal-malformed-', async (cwd) => {
      const ultragoalDir = join(cwd, '.omx', 'ultragoal');
      await mkdir(ultragoalDir, { recursive: true });
      await writeFile(join(ultragoalDir, 'goals.json'), '{bad json');

      assert.equal(await readUltragoalState(cwd), null);
    });
  });
});

describe('readRalphState scope precedence', () => {
  it('prefers session-scoped Ralph state when session.json points to a session', async () => {
    await withTempRepo('omx-hud-ralph-session-', async (cwd) => {
      const rootStateDir = join(cwd, '.omx', 'state');
      const sessionId = 'sess-hud';
      const sessionStateDir = join(rootStateDir, 'sessions', sessionId);
      await mkdir(sessionStateDir, { recursive: true });
      await writeFile(join(rootStateDir, 'session.json'), JSON.stringify({ session_id: sessionId, cwd, state_root: rootStateDir }));
      await writeFile(join(rootStateDir, 'ralph-state.json'), JSON.stringify({ active: true, iteration: 9, max_iterations: 10 }));
      await writeFile(join(sessionStateDir, 'ralph-state.json'), JSON.stringify({ active: true, iteration: 2, max_iterations: 10 }));

      const state = await readRalphState(cwd);
      assert.ok(state);
      assert.equal(state?.iteration, 2);
    });
  });

  it('does not fall back to root Ralph state when current session has no Ralph state file', async () => {
    await withTempRepo('omx-hud-ralph-fallback-', async (cwd) => {
      const rootStateDir = join(cwd, '.omx', 'state');
      const sessionId = 'sess-fallback';
      await mkdir(join(rootStateDir, 'sessions', sessionId), { recursive: true });
      await writeFile(join(rootStateDir, 'session.json'), JSON.stringify({ session_id: sessionId, cwd, state_root: rootStateDir }));
      await writeFile(join(rootStateDir, 'ralph-state.json'), JSON.stringify({ active: true, iteration: 4, max_iterations: 10 }));

      const state = await readRalphState(cwd);
      assert.equal(state, null);
    });
  });

  it('ignores session.json authority when it points at another worktree cwd', async () => {
    await withTempRepo('omx-hud-ralph-cwd-mismatch-', async (cwd) => {
      const rootStateDir = join(cwd, '.omx', 'state');
      const sessionId = 'sess-mismatch';
      await mkdir(join(rootStateDir, 'sessions', sessionId), { recursive: true });
      await writeFile(join(rootStateDir, 'session.json'), JSON.stringify({
        session_id: sessionId,
        cwd: join(cwd, '..', 'other-worktree'),
      }));
      await writeFile(join(rootStateDir, 'ralph-state.json'), JSON.stringify({ active: true, iteration: 4, max_iterations: 10 }));

      const state = await readRalphState(cwd);
      assert.ok(state);
      assert.equal(state?.iteration, 4);
    });
  });

  it('treats session-scoped inactive Ralph state as authoritative over active root fallback', async () => {
    await withTempRepo('omx-hud-ralph-authority-', async (cwd) => {
      const rootStateDir = join(cwd, '.omx', 'state');
      const sessionId = 'sess-authority';
      const sessionStateDir = join(rootStateDir, 'sessions', sessionId);
      await mkdir(sessionStateDir, { recursive: true });
      await writeFile(join(rootStateDir, 'session.json'), JSON.stringify({ session_id: sessionId, cwd, state_root: rootStateDir }));
      await writeFile(join(rootStateDir, 'ralph-state.json'), JSON.stringify({ active: true, iteration: 8, max_iterations: 10 }));
      await writeFile(join(sessionStateDir, 'ralph-state.json'), JSON.stringify({ active: false, current_phase: 'cancelled' }));

      const state = await readRalphState(cwd);
      assert.equal(state, null);
    });
  });

  it('does not treat another session-scoped Ralph state as active for the current session', async () => {
    await withTempRepo('omx-hud-ralph-other-session-', async (cwd) => {
      const rootStateDir = join(cwd, '.omx', 'state');
      const currentSessionId = 'sess-current';
      const otherSessionId = 'sess-other';
      await mkdir(join(rootStateDir, 'sessions', currentSessionId), { recursive: true });
      await mkdir(join(rootStateDir, 'sessions', otherSessionId), { recursive: true });
      await writeFile(join(rootStateDir, 'session.json'), JSON.stringify({ session_id: currentSessionId, cwd, state_root: rootStateDir }));
      await writeFile(join(rootStateDir, 'sessions', otherSessionId, 'ralph-state.json'), JSON.stringify({
        active: true,
        iteration: 7,
        max_iterations: 10,
      }));

      const state = await readRalphState(cwd);
      assert.equal(state, null);
    });
  });
});

describe('additional HUD mode state readers', () => {
  it('reads active ralplan state', async () => {
    await withTempRepo('omx-hud-ralplan-', async (cwd) => {
      await writeModeState(cwd, 'ralplan', { active: true, current_phase: 'review', iteration: 2, planning_complete: false });
      const state = await readRalplanState(cwd);
      assert.deepEqual(state, { active: true, current_phase: 'review', iteration: 2, planning_complete: false });
    });
  });

  it('returns null for inactive ralplan state', async () => {
    await withTempRepo('omx-hud-ralplan-inactive-', async (cwd) => {
      await writeModeState(cwd, 'ralplan', { active: false, current_phase: 'complete' });
      assert.equal(await readRalplanState(cwd), null);
    });
  });

  it('prefers session-scoped ralplan state over root fallback', async () => {
    await withTempRepo('omx-hud-ralplan-session-', async (cwd) => {
      const rootStateDir = join(cwd, '.omx', 'state');
      const sessionId = 'sess-ralplan-authority';
      const sessionStateDir = join(rootStateDir, 'sessions', sessionId);
      await mkdir(sessionStateDir, { recursive: true });
      await writeFile(join(rootStateDir, 'session.json'), JSON.stringify({ session_id: sessionId, cwd, state_root: rootStateDir }));
      await writeFile(join(rootStateDir, 'ralplan-state.json'), JSON.stringify({ active: true, current_phase: 'draft', iteration: 9 }));
      await writeFile(join(sessionStateDir, 'ralplan-state.json'), JSON.stringify({ active: true, current_phase: 'critic-review', iteration: 2, planning_complete: false }));

      const state = await readRalplanState(cwd);
      assert.deepEqual(state, { active: true, current_phase: 'critic-review', iteration: 2, planning_complete: false });
    });
  });

  it('reads deep-interview input lock from nested state payload', async () => {
    await withTempRepo('omx-hud-interview-', async (cwd) => {
      await writeModeState(cwd, 'deep-interview', { active: true, current_phase: 'intent-first', input_lock: { active: true } });
      const state = await readDeepInterviewState(cwd);
      assert.deepEqual(state, { active: true, current_phase: 'intent-first', input_lock: { active: true }, input_lock_active: true });
    });
  });

  it('reads active autoresearch state', async () => {
    await withTempRepo('omx-hud-autoresearch-', async (cwd) => {
      await writeModeState(cwd, 'autoresearch', { active: true, current_phase: 'running' });
      assert.deepEqual(await readAutoresearchState(cwd), { active: true, current_phase: 'running' });
    });
  });

  it('reads active ultraqa state', async () => {
    await withTempRepo('omx-hud-ultraqa-', async (cwd) => {
      await writeModeState(cwd, 'ultraqa', { active: true, current_phase: 'diagnose' });
      assert.deepEqual(await readUltraqaState(cwd), { active: true, current_phase: 'diagnose' });
    });
  });

  it('reads hud notify state from the current session scope', async () => {
    await withTempRepo('omx-hud-notify-session-', async (cwd) => {
      const rootStateDir = join(cwd, '.omx', 'state');
      const sessionId = 'sess-hud-notify';
      const sessionStateDir = join(rootStateDir, 'sessions', sessionId);
      await mkdir(sessionStateDir, { recursive: true });
      await writeFile(join(rootStateDir, 'session.json'), JSON.stringify({ session_id: sessionId, cwd, state_root: rootStateDir }));
      await writeFile(join(rootStateDir, 'hud-state.json'), JSON.stringify({ last_turn_at: 'root', turn_count: 99 }));
      await writeFile(join(sessionStateDir, 'hud-state.json'), JSON.stringify({ last_turn_at: 'session', turn_count: 2 }));

      const state = await readHudNotifyState(cwd);
      assert.deepEqual(state, { last_turn_at: 'session', turn_count: 2 });
    });
  });

  it('keeps hud notify pinned to the canonical OMX session when session metadata also carries a native session id', async () => {
    await withTempRepo('omx-hud-notify-native-meta-', async (cwd) => {
      const rootStateDir = join(cwd, '.omx', 'state');
      const canonicalSessionId = 'omx-canonical-session';
      const nativeSessionId = 'codex-native-session';
      const canonicalDir = join(rootStateDir, 'sessions', canonicalSessionId);
      const nativeDir = join(rootStateDir, 'sessions', nativeSessionId);
      await mkdir(canonicalDir, { recursive: true });
      await mkdir(nativeDir, { recursive: true });
      await writeFile(join(rootStateDir, 'session.json'), JSON.stringify({
        session_id: canonicalSessionId,
        native_session_id: nativeSessionId,
        cwd,
        state_root: rootStateDir,
      }));
      await writeFile(join(canonicalDir, 'hud-state.json'), JSON.stringify({ last_turn_at: 'canonical', turn_count: 3 }));
      await writeFile(join(nativeDir, 'hud-state.json'), JSON.stringify({ last_turn_at: 'native', turn_count: 99 }));

      const state = await readHudNotifyState(cwd);
      assert.deepEqual(state, { last_turn_at: 'canonical', turn_count: 3 });
    });
  });

  it('prefers OMX_SESSION_ID over stale session.json for hud notify state', async () => {
    await withTempRepo('omx-hud-notify-env-session-', async (cwd) => {
      const rootStateDir = join(cwd, '.omx', 'state');
      const activeSessionId = 'sess-active';
      const staleSessionId = 'sess-stale';
      const activeDir = join(rootStateDir, 'sessions', activeSessionId);
      const staleDir = join(rootStateDir, 'sessions', staleSessionId);
      await mkdir(activeDir, { recursive: true });
      await mkdir(staleDir, { recursive: true });
      await writeFile(join(rootStateDir, 'session.json'), JSON.stringify({
        session_id: staleSessionId,
        cwd: join(cwd, '..', 'other-worktree'),
      }));
      await writeFile(join(rootStateDir, 'hud-state.json'), JSON.stringify({ last_turn_at: 'root', turn_count: 99 }));
      await writeFile(join(activeDir, 'hud-state.json'), JSON.stringify({ last_turn_at: 'active', turn_count: 5 }));
      await writeFile(join(staleDir, 'hud-state.json'), JSON.stringify({ last_turn_at: 'stale', turn_count: 1 }));

      const previousSessionId = process.env.OMX_SESSION_ID;
      process.env.OMX_SESSION_ID = activeSessionId;
      try {
        const state = await readHudNotifyState(cwd);
        assert.deepEqual(state, { last_turn_at: 'active', turn_count: 5 });
      } finally {
        if (typeof previousSessionId === 'string') process.env.OMX_SESSION_ID = previousSessionId;
        else delete process.env.OMX_SESSION_ID;
      }
    });
  });
});

it('readAllState probes the session only for metadata and one current ID per frame', async (t) => {
  await withTempRepo('omx-hud-frame-', async (cwd) => {
    const dir = join(cwd, '.omx', 'state');
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'session.json'), JSON.stringify({
      session_id: 'hud-frame', started_at: new Date().toISOString(), cwd, pid: process.pid,
    }));
    const kill = t.mock.method(process, 'kill');
    const probes = () => kill.mock.calls.filter(({ arguments: [pid, signal] }) =>
      pid === process.pid && signal === 0).length;

    await readSessionState(cwd);
    await readCurrentSessionId(cwd);
    const perFrame = probes();
    assert.ok(perFrame > 0);
    for (let frame = 0; frame < 2; frame++) {
      kill.mock.resetCalls();
      await readAllState(cwd);
      assert.equal(probes(), perFrame);
    }
  });
});

it('readAllState bounds authority probes with an environment-selected session per frame', async (t) => {
  await withTempRepo('omx-hud-frame-authority-', async (cwd) => {
    const dir = join(cwd, '.omx', 'state');
    const sessionId = 'hud-frame-authority';
    const sessionDir = join(dir, 'sessions', sessionId);
    await mkdir(sessionDir, { recursive: true });
    await writeFile(join(dir, 'session.json'), JSON.stringify({
      session_id: sessionId, started_at: new Date().toISOString(), cwd, state_root: dir, pid: process.pid,
    }));
    await writeFile(join(dir, 'hud-state.json'), JSON.stringify({ last_turn_at: 'root', turn_count: 99 }));
    const envKeys = ['OMX_SESSION_ID', 'OMX_ROOT', 'OMX_STATE_ROOT', 'OMX_TEAM_STATE_ROOT'];
    const previousEnv = envKeys.map(key => process.env[key]);
    const kill = t.mock.method(process, 'kill');
    try {
      for (const key of envKeys) delete process.env[key];
      process.env.OMX_SESSION_ID = sessionId;
      for (let frame = 1; frame <= 2; frame++) {
        const scopedState = { last_turn_at: 'session', turn_count: frame };
        await writeFile(join(sessionDir, 'hud-state.json'), JSON.stringify(scopedState));
        kill.mock.resetCalls();
        const state = await readAllState(cwd);
        const probes = kill.mock.calls.filter(({ arguments: [pid, signal] }) =>
          pid === process.pid && signal === 0).length;
        assert.ok(probes > 0 && probes <= 4, `expected bounded authority probes, got ${probes}`);
        assert.deepEqual(state.hudNotify, scopedState);
      }
    } finally {
      kill.mock.restore();
      for (const [index, key] of envKeys.entries()) {
        const previous = previousEnv[index];
        if (typeof previous === 'string') process.env[key] = previous;
        else delete process.env[key];
      }
    }
  });
});

describe('readAllState runtime snapshot', () => {
  it('refreshes snapshot JSON without probing for a runtime executable', async (t) => {
    await withTempRepo('omx-hud-snapshot-', async (cwd) => {
      const dir = join(cwd, '.omx', 'state');
      await mkdir(dir, { recursive: true });
      const file = join(dir, 'snapshot.json');
      const { OMX_RUNTIME_BINARY, OMX_RUNTIME_BRIDGE } = process.env;
      const probe = t.mock.method(fs, 'existsSync');
      syncBuiltinESMExports();
      try {
        delete process.env.OMX_RUNTIME_BINARY;
        process.env.OMX_RUNTIME_BRIDGE = '1';
        await writeFile(file, '{');
        assert.equal((await readAllState(cwd)).runtimeSnapshot, null);
        await writeFile(file, '{"revision":2}');
        assert.deepEqual((await readAllState(cwd)).runtimeSnapshot, { revision: 2 });
        process.env.OMX_RUNTIME_BRIDGE = '0';
        assert.equal((await readAllState(cwd)).runtimeSnapshot, null);
        const binaries = probe.mock.calls.filter(({ arguments: [path] }) =>
          ['omx-runtime', 'omx-runtime.exe'].includes(basename(String(path))));
        assert.equal(binaries.length, 0);
      } finally {
        probe.mock.restore();
        syncBuiltinESMExports();
        if (OMX_RUNTIME_BINARY === undefined) delete process.env.OMX_RUNTIME_BINARY;
        else process.env.OMX_RUNTIME_BINARY = OMX_RUNTIME_BINARY;
        if (OMX_RUNTIME_BRIDGE === undefined) delete process.env.OMX_RUNTIME_BRIDGE;
        else process.env.OMX_RUNTIME_BRIDGE = OMX_RUNTIME_BRIDGE;
      }
    });
  });
});

describe('readAllState canonical skill precedence', () => {
  it('does not surface stale session mode detail when canonical skill state is inactive in legacy shape', async () => {
    await withTempRepo('omx-hud-canonical-inactive-', async (cwd) => {
      const rootStateDir = join(cwd, '.omx', 'state');
      const sessionId = 'sess-canonical-off';
      const sessionDir = join(rootStateDir, 'sessions', sessionId);
      await mkdir(sessionDir, { recursive: true });
      await writeFile(join(rootStateDir, 'session.json'), JSON.stringify({ session_id: sessionId, cwd, state_root: rootStateDir }));
      await writeFile(join(sessionDir, 'skill-active-state.json'), JSON.stringify({
        active: false,
        skill: 'ralph',
        phase: 'completing',
        session_id: sessionId,
      }));
      await writeFile(join(sessionDir, 'ralph-state.json'), JSON.stringify({
        active: true,
        iteration: 2,
        max_iterations: 5,
        current_phase: 'executing',
      }));

      const state = await readAllState(cwd);
      assert.equal(state.ralph, null);
    });
  });

  it('uses canonical session skill state to suppress stale root fallback while preserving session detail', async () => {
    await withTempRepo('omx-hud-canonical-session-', async (cwd) => {
      const rootStateDir = join(cwd, '.omx', 'state');
      const sessionId = 'sess-current';
      const sessionDir = join(rootStateDir, 'sessions', sessionId);
      await mkdir(sessionDir, { recursive: true });
      await writeFile(join(rootStateDir, 'session.json'), JSON.stringify({ session_id: sessionId, cwd, state_root: rootStateDir }));
      await writeFile(join(rootStateDir, 'ralph-state.json'), JSON.stringify({
        active: true,
        iteration: 9,
        max_iterations: 10,
        current_phase: 'stale-root',
      }));
      await writeFile(join(sessionDir, 'skill-active-state.json'), JSON.stringify({
        active: true,
        skill: 'team',
        phase: 'running',
        session_id: sessionId,
        active_skills: [{ skill: 'team', phase: 'running', active: true, session_id: sessionId }],
      }));
      await writeFile(join(sessionDir, 'team-state.json'), JSON.stringify({
        active: true,
        team_name: 'alpha',
      }));

      const state = await readAllState(cwd);
      assert.equal(state.ralph, null);
      assert.deepEqual(state.team, { active: true, team_name: 'alpha', current_phase: 'running' });
    });
  });

  it('reads and refreshes only the active session team roster without migrating team state', async () => {
    await withTempRepo('omx-hud-team-roster-', async (cwd) => {
      const root = join(cwd, '.omx', 'state');
      const sessionId = 'sess-roster';
      const sessionDir = join(root, 'sessions', sessionId);
      const teamDir = join(root, 'team', 'alpha');
      const workerDir = join(teamDir, 'workers', 'worker-1');
      await mkdir(sessionDir, { recursive: true });
      await mkdir(workerDir, { recursive: true });
      await writeFile(join(root, 'session.json'), JSON.stringify({ session_id: sessionId, cwd, state_root: root }));
      const activation = { active: true, skill: 'team', phase: 'team-exec', session_id: sessionId,
        active_skills: [{ skill: 'team', phase: 'team-exec', active: true, session_id: sessionId }] };
      await writeFile(join(sessionDir, 'skill-active-state.json'), JSON.stringify(activation));
      await writeFile(join(sessionDir, 'team-state.json'), JSON.stringify({ active: true, team_name: 'alpha' }));
      await writeFile(join(root, 'team-state.json'), JSON.stringify({ active: true, team_name: 'other-session' }));
      await writeFile(join(teamDir, 'config.json'), JSON.stringify({ name: 'alpha', workers: [
        { name: 'worker-1', role: 'executor', pane_id: '%10' },
        { name: 'worker-2', role: 'verifier' },
        { name: '../../outside' },
        null,
      ] }));
      const updatedAt = new Date().toISOString();
      await writeFile(join(workerDir, 'status.json'), JSON.stringify({ state: 'working', current_task_id: '7', updated_at: updatedAt }));

      const state = await readAllState(cwd);
      assert.equal(state.team?.team_name, 'alpha');
      assert.equal(state.team?.workers?.length, 2);
      assert.deepEqual(state.team?.workers?.[0], { name: 'worker-1', role: 'executor', paneId: '%10', state: 'working', taskId: '7', updatedAt });
      assert.equal(state.team?.workers?.[1].state, 'unknown');
      assert.equal(existsSync(join(teamDir, 'manifest.v2.json')), false, 'HUD reads must not migrate team config');

      await writeFile(join(workerDir, 'status.json'), JSON.stringify({ state: 'done', updated_at: updatedAt }));
      assert.equal((await readAllState(cwd)).team?.workers?.[0].state, 'done');
      await writeFile(join(workerDir, 'status.json'), 'malformed');
      assert.equal((await readAllState(cwd)).team?.workers?.[0].state, 'unknown');
      await writeFile(join(teamDir, 'manifest.v2.json'), JSON.stringify({ name: 'alpha', workers: [{ name: 'worker-3' }] }));
      assert.deepEqual((await readAllState(cwd)).team?.workers?.map(worker => worker.name), ['worker-3'], 'canonical manifest membership wins over legacy config');
      await writeFile(join(sessionDir, 'skill-active-state.json'), JSON.stringify({ ...activation, active: false, active_skills: [] }));
      assert.equal((await readAllState(cwd)).team, null);
    });
  });

  it('reads descendant HUD membership and statuses from the selected ancestor or explicit root', async () => {
    await withTempRepo('omx-hud-descendant-roster-', async cwd => {
      const descendant = join(cwd, 'packages', 'app');
      const root = join(cwd, '.omx', 'state');
      const sessionId = 'sess-ancestor-roster';
      const sessionDir = join(root, 'sessions', sessionId);
      const teamDir = join(root, 'team', 'alpha');
      const workerDir = join(teamDir, 'workers', 'worker-1');
      const shadowTeam = join(descendant, '.omx', 'state', 'team', 'alpha');
      await mkdir(sessionDir, { recursive: true });
      await mkdir(workerDir, { recursive: true });
      await mkdir(join(shadowTeam, 'workers', 'worker-1'), { recursive: true });
      await writeFile(join(root, 'session.json'), JSON.stringify({ session_id: sessionId, cwd, state_root: root }));
      await writeFile(join(sessionDir, 'team-state.json'), JSON.stringify({ active: true, team_name: 'alpha' }));
      await writeFile(join(sessionDir, 'skill-active-state.json'), JSON.stringify({ active: true, skill: 'team', phase: 'team-exec', session_id: sessionId,
        active_skills: [{ skill: 'team', phase: 'team-exec', active: true, session_id: sessionId }] }));
      const config = { name: 'alpha', workers: [{ name: 'worker-1', role: 'executor', pane_id: '%10' }] };
      await writeFile(join(teamDir, 'config.json'), JSON.stringify(config));
      await writeFile(join(shadowTeam, 'config.json'), JSON.stringify({ name: 'alpha', workers: [{ name: 'worker-1', role: 'wrong-root' }] }));
      await writeFile(join(shadowTeam, 'workers', 'worker-1', 'status.json'), JSON.stringify({ state: 'done', updated_at: new Date().toISOString() }));
      const keys = ['OMX_SESSION_ID', 'OMX_ROOT', 'OMX_STATE_ROOT', 'OMX_TEAM_STATE_ROOT'] as const;
      const saved = keys.map(key => process.env[key]);
      try {
        for (const selector of [undefined, 'OMX_ROOT', 'OMX_STATE_ROOT', 'OMX_TEAM_STATE_ROOT'] as const) {
          for (const key of keys) delete process.env[key];
          process.env.OMX_SESSION_ID = sessionId;
          if (selector) process.env[selector] = selector === 'OMX_TEAM_STATE_ROOT' ? root : cwd;
          await writeFile(join(workerDir, 'status.json'), JSON.stringify({ state: 'working', current_task_id: '7', updated_at: new Date().toISOString() }));
          for (const team of [await readTeamState(descendant), (await readAllState(descendant)).team]) {
            assert.equal(team?.workers?.length, 1, selector ?? 'ancestor session');
            assert.equal(team?.workers?.[0].role, 'executor', selector ?? 'ancestor session');
            assert.equal(team?.workers?.[0].state, 'working', selector ?? 'ancestor session');
            assert.equal(team?.workers?.[0].taskId, '7', selector ?? 'ancestor session');
          }
          await writeFile(join(workerDir, 'status.json'), JSON.stringify({ state: 'blocked', updated_at: new Date().toISOString() }));
          assert.equal((await readAllState(descendant)).team?.workers?.[0].state, 'blocked');
          assert.equal(existsSync(join(teamDir, 'manifest.v2.json')), false);
        }
      } finally {
        keys.forEach((key, index) => {
          const previous = saved[index];
          if (previous === undefined) delete process.env[key];
          else process.env[key] = previous;
        });
      }
    });
  });

  it('probes and prefers canonical team phase only while the team is visible', async (t) => {
    await withTempRepo('omx-hud-canonical-team-phase-', async (cwd) => {
      const rootStateDir = join(cwd, '.omx', 'state');
      const sessionId = 'sess-team-phase';
      const sessionDir = join(rootStateDir, 'sessions', sessionId);
      const teamDir = join(rootStateDir, 'team', 'alpha');
      await mkdir(sessionDir, { recursive: true });
      await mkdir(teamDir, { recursive: true });
      await writeFile(join(rootStateDir, 'session.json'), JSON.stringify({ session_id: sessionId, cwd, state_root: rootStateDir }));
      await writeFile(join(sessionDir, 'skill-active-state.json'), JSON.stringify({
        active: true,
        skill: 'team',
        phase: 'starting',
        session_id: sessionId,
        active_skills: [{ skill: 'team', phase: 'starting', active: true, session_id: sessionId }],
      }));
      await writeFile(join(sessionDir, 'team-state.json'), JSON.stringify({
        active: true,
        team_name: 'alpha',
        current_phase: 'starting',
      }));
      await writeFile(join(teamDir, 'phase.json'), JSON.stringify({
        current_phase: 'team-exec',
        max_fix_attempts: 3,
        current_fix_attempt: 0,
        transitions: [],
        updated_at: new Date().toISOString(),
      }));

      const state = await readAllState(cwd);
      assert.deepEqual(state.team, { active: true, team_name: 'alpha', current_phase: 'team-exec' });

      await rm(join(sessionDir, 'skill-active-state.json'));
      const probe = t.mock.method(fs, 'existsSync');
      syncBuiltinESMExports();
      try {
        assert.equal((await readAllState(cwd)).team, null);
        assert.equal(probe.mock.calls.filter(call => call.arguments[0] === join(teamDir, 'phase.json')).length, 0);
      } finally {
        probe.mock.restore();
        syncBuiltinESMExports();
      }
    });
  });

  it('reads canonical team phase from the selected ancestor state root instead of a descendant shadow root', async () => {
    await withTempRepo('omx-hud-team-phase-root-', async (cwd) => {
      const descendant = join(cwd, 'packages', 'app');
      const rootStateDir = join(cwd, '.omx', 'state');
      const sessionId = 'sess-team-phase-root';
      const sessionDir = join(rootStateDir, 'sessions', sessionId);
      const teamDir = join(rootStateDir, 'team', 'alpha');
      const shadowTeamDir = join(descendant, '.omx', 'state', 'team', 'alpha');
      await mkdir(sessionDir, { recursive: true });
      await mkdir(teamDir, { recursive: true });
      await mkdir(shadowTeamDir, { recursive: true });
      await writeFile(join(rootStateDir, 'session.json'), JSON.stringify({
        session_id: sessionId,
        cwd,
        state_root: rootStateDir,
      }));
      await writeFile(join(sessionDir, 'skill-active-state.json'), JSON.stringify({
        active: true,
        skill: 'team',
        phase: 'starting',
        session_id: sessionId,
        active_skills: [{ skill: 'team', phase: 'starting', active: true, session_id: sessionId }],
      }));
      await writeFile(join(sessionDir, 'team-state.json'), JSON.stringify({
        active: true,
        team_name: 'alpha',
        current_phase: 'starting',
      }));
      await writeFile(join(teamDir, 'phase.json'), JSON.stringify({
        current_phase: 'team-exec',
        max_fix_attempts: 3,
        current_fix_attempt: 0,
        transitions: [],
        updated_at: new Date().toISOString(),
      }));
      await writeFile(join(shadowTeamDir, 'phase.json'), JSON.stringify({
        current_phase: 'team-verify',
        max_fix_attempts: 3,
        current_fix_attempt: 0,
        transitions: [],
        updated_at: new Date().toISOString(),
      }));

      const keys = ['OMX_SESSION_ID', 'OMX_ROOT', 'OMX_STATE_ROOT', 'OMX_TEAM_STATE_ROOT'] as const;
      const saved = keys.map(key => process.env[key]);
      try {
        for (const key of keys) delete process.env[key];
        process.env.OMX_SESSION_ID = sessionId;
        const state = await readAllState(descendant);
        assert.deepEqual(state.team, { active: true, team_name: 'alpha', current_phase: 'team-exec' });
      } finally {
        keys.forEach((key, index) => {
          const previous = saved[index];
          if (previous === undefined) delete process.env[key];
          else process.env[key] = previous;
        });
      }
    });
  });

  it('keeps session-scoped ralplan phase authoritative over stale canonical autopilot phase', async () => {
    await withTempRepo('omx-hud-ralplan-session-authority-', async (cwd) => {
      const rootStateDir = join(cwd, '.omx', 'state');
      const sessionId = 'sess-ralplan-advanced';
      const sessionDir = join(rootStateDir, 'sessions', sessionId);
      await mkdir(sessionDir, { recursive: true });
      await writeFile(join(rootStateDir, 'session.json'), JSON.stringify({ session_id: sessionId, cwd, state_root: rootStateDir }));
      await writeFile(join(sessionDir, 'skill-active-state.json'), JSON.stringify({
        active: true,
        skill: 'autopilot',
        phase: 'ralplan',
        session_id: sessionId,
        active_skills: [{ skill: 'autopilot', phase: 'ralplan', active: true, session_id: sessionId }],
      }));
      await writeFile(join(sessionDir, 'autopilot-state.json'), JSON.stringify({
        active: true,
        mode: 'autopilot',
        current_phase: 'code-review',
        session_id: sessionId,
      }));

      const state = await readAllState(cwd);
      assert.deepEqual(state.autopilot, { active: true, mode: 'autopilot', current_phase: 'code-review', session_id: sessionId });
      assert.equal(stripSgr(renderHud(state, 'focused')).includes('autopilot:code-review'), true);
    });
  });

  it('uses canonical phase only when active mode detail has no phase', async () => {
    await withTempRepo('omx-hud-canonical-fill-missing-phase-', async (cwd) => {
      const rootStateDir = join(cwd, '.omx', 'state');
      const sessionId = 'sess-missing-phase';
      const sessionDir = join(rootStateDir, 'sessions', sessionId);
      await mkdir(sessionDir, { recursive: true });
      await writeFile(join(rootStateDir, 'session.json'), JSON.stringify({ session_id: sessionId, cwd, state_root: rootStateDir }));
      await writeFile(join(sessionDir, 'skill-active-state.json'), JSON.stringify({
        active: true,
        skill: 'ralplan',
        phase: 'critic_review',
        session_id: sessionId,
        active_skills: [{ skill: 'ralplan', phase: 'critic_review', active: true, session_id: sessionId }],
      }));
      await writeFile(join(sessionDir, 'ralplan-state.json'), JSON.stringify({
        active: true,
        iteration: 2,
        session_id: sessionId,
      }));

      const state = await readAllState(cwd);
      assert.deepEqual(state.ralplan, { active: true, iteration: 2, session_id: sessionId, current_phase: 'critic-review' });
    });
  });

  it('surfaces code-review from canonical skill-active without detail state', async () => {
    await withTempRepo('omx-hud-canonical-code-review-', async (cwd) => {
      const rootStateDir = join(cwd, '.omx', 'state');
      const sessionId = 'sess-code-review';
      const sessionDir = join(rootStateDir, 'sessions', sessionId);
      await mkdir(sessionDir, { recursive: true });
      await writeFile(join(rootStateDir, 'session.json'), JSON.stringify({ session_id: sessionId, cwd, state_root: rootStateDir }));
      await writeFile(join(sessionDir, 'skill-active-state.json'), JSON.stringify({
        active: true,
        skill: 'code-review',
        phase: 'planning',
        session_id: sessionId,
        active_skills: [{ skill: 'code-review', phase: 'planning', active: true, session_id: sessionId }],
      }));

      const state = await readAllState(cwd);
      assert.deepEqual(state.codeReview, { active: true, current_phase: 'planning', source: 'canonical-skill' });
    });
  });

  it('surfaces real keyword-activated ultragoal phase in state and HUD before goals exist', async () => {
    await withTempRepo('omx-hud-keyword-ultragoal-', async (cwd) => {
      const rootStateDir = join(cwd, '.omx', 'state');
      const sessionId = 'sess-ultragoal-keyword';
      await mkdir(join(rootStateDir, 'sessions', sessionId), { recursive: true });
      await writeFile(join(rootStateDir, 'session.json'), JSON.stringify({ session_id: sessionId, cwd, state_root: rootStateDir }));

      await recordSkillActivation({
        stateDir: rootStateDir,
        sourceCwd: cwd,
        text: '$ultragoal create goals for HUD',
        sessionId,
        nowIso: '2026-06-01T00:00:00.000Z',
      });

      const state = await readAllState(cwd);
      const ultragoal = { ...(state.ultragoal as unknown as Record<string, unknown>) };
      delete ultragoal.tmux_pane_id;
      delete ultragoal.tmux_pane_set_at;
      assert.deepEqual(ultragoal, {
        active: true,
        mode: 'ultragoal',
        current_phase: 'planning',
        started_at: '2026-06-01T00:00:00.000Z',
        updated_at: '2026-06-01T00:00:00.000Z',
        session_id: sessionId,
      });
      const rendered = stripSgr(renderHud(state, 'focused'));
      assert.ok(rendered.includes('ultragoal:planning'));
    });
  });

  it('surfaces real keyword-activated code-review phase in state and HUD', async () => {
    await withTempRepo('omx-hud-keyword-code-review-', async (cwd) => {
      const rootStateDir = join(cwd, '.omx', 'state');
      const sessionId = 'sess-code-review-keyword';
      await mkdir(join(rootStateDir, 'sessions', sessionId), { recursive: true });
      await writeFile(join(rootStateDir, 'session.json'), JSON.stringify({ session_id: sessionId, cwd, state_root: rootStateDir }));

      await recordSkillActivation({
        stateDir: rootStateDir,
        sourceCwd: cwd,
        text: '$code-review inspect HUD',
        sessionId,
        nowIso: '2026-06-01T00:00:00.000Z',
      });

      const state = await readAllState(cwd);
      assert.deepEqual(state.codeReview, { active: true, current_phase: 'planning', source: 'canonical-skill' });
      const rendered = stripSgr(renderHud(state, 'focused'));
      assert.ok(rendered.includes('code-review:planning'));
    });
  });

  it('derives late-gate HUD statuses from active Autopilot child phases', async () => {
    await withTempRepo('omx-hud-autopilot-late-gates-', async (cwd) => {
      const rootStateDir = join(cwd, '.omx', 'state');
      const sessionId = 'sess-autopilot-late';
      const sessionDir = join(rootStateDir, 'sessions', sessionId);
      await mkdir(sessionDir, { recursive: true });
      await writeFile(join(rootStateDir, 'session.json'), JSON.stringify({ session_id: sessionId, cwd, state_root: rootStateDir }));
      await writeFile(join(sessionDir, 'skill-active-state.json'), JSON.stringify({
        active: true,
        skill: 'autopilot',
        phase: 'code-review',
        session_id: sessionId,
        active_skills: [{ skill: 'autopilot', phase: 'code-review', active: true, session_id: sessionId }],
      }));
      await writeFile(join(sessionDir, 'autopilot-state.json'), JSON.stringify({
        active: true,
        mode: 'autopilot',
        current_phase: 'code-review',
      }));

      const codeReviewState = await readAllState(cwd);
      assert.deepEqual(codeReviewState.codeReview, { active: true, current_phase: 'autopilot', source: 'autopilot' });
      assert.equal(codeReviewState.ultraqa, null);

      await writeFile(join(sessionDir, 'autopilot-state.json'), JSON.stringify({
        active: true,
        mode: 'autopilot',
        current_phase: 'ultraqa',
      }));
      const ultraqaState = await readAllState(cwd);
      assert.equal(ultraqaState.codeReview, null);
      assert.deepEqual(ultraqaState.ultraqa, { active: true, current_phase: 'autopilot', source: 'autopilot' });
    });
  });

  it('suppresses stale root late-gate detail without session authority', async () => {
    await withTempRepo('omx-hud-late-gate-stale-root-', async (cwd) => {
      const rootStateDir = join(cwd, '.omx', 'state');
      const sessionId = 'sess-late-gate-stale';
      const sessionDir = join(rootStateDir, 'sessions', sessionId);
      await mkdir(sessionDir, { recursive: true });
      await writeFile(join(rootStateDir, 'session.json'), JSON.stringify({ session_id: sessionId, cwd, state_root: rootStateDir }));
      await writeFile(join(rootStateDir, 'code-review-state.json'), JSON.stringify({ active: true, current_phase: 'stale-root' }));
      await writeFile(join(rootStateDir, 'ultraqa-state.json'), JSON.stringify({ active: true, current_phase: 'stale-root' }));
      await writeFile(join(sessionDir, 'skill-active-state.json'), JSON.stringify({
        active: true,
        skill: 'autopilot',
        phase: 'ralplan',
        session_id: sessionId,
        active_skills: [{ skill: 'autopilot', phase: 'ralplan', active: true, session_id: sessionId }],
      }));
      await writeFile(join(sessionDir, 'autopilot-state.json'), JSON.stringify({
        active: true,
        mode: 'autopilot',
        current_phase: 'ralplan',
      }));

      const state = await readAllState(cwd);
      assert.equal(state.codeReview, null);
      assert.equal(state.ultraqa, null);
      assert.deepEqual(state.autopilot, { active: true, mode: 'autopilot', current_phase: 'ralplan' });
    });
  });

  it('reads only the current session’s recent, incomplete native agents for the stacked roster', async () => {
    await withTempRepo('omx-hud-native-roster-', async (cwd) => {
      const stateDir = join(cwd, '.omx', 'state');
      const sessionId = 'sess-native-roster';
      await mkdir(stateDir, { recursive: true });
      await writeFile(join(stateDir, 'session.json'), JSON.stringify({ session_id: sessionId, cwd, state_root: stateDir }));
      const timestamp = new Date().toISOString();
      const longRunning = new Date(Date.parse(timestamp) - 10 * 60_000).toISOString();
      const entries = [
        { threadId: 'leader', kind: 'leader' as const },
        { threadId: 'fresh-1', agentNickname: 'Banach', role: 'explore' },
        { threadId: 'fresh-2', agentNickname: 'Euler', mode: 'executor', scope: 'HUD ownership' },
        { threadId: 'completed', completed: true },
        { threadId: 'closed', status: 'closed' as const },
        { threadId: 'stale', timestamp: '2000-01-01T00:00:00.000Z' },
        { threadId: 'long-running', agentNickname: 'Curie', nativeStarted: true, timestamp: longRunning },
        { threadId: 'lost-stop', agentNickname: 'Lost stop', nativeStarted: true, timestamp: '2020-01-01T00:00:00.000Z' },
        { threadId: 'other-session', sessionId: 'sess-other', agentNickname: 'Wrong pane' },
      ];
      const tracking = entries.reduce((state, entry) => recordSubagentTurn(state, {
        sessionId, timestamp, kind: 'subagent', ...entry,
      }), createSubagentTrackingState());
      await writeSubagentTrackingState(cwd, tracking);
      const state = await readAllState(cwd);
      assert.deepEqual(state.nativeAgents, [
        { name: 'Banach', role: 'explore', firstSeenAt: timestamp },
        { name: 'Euler', role: 'executor', scope: 'HUD ownership', firstSeenAt: timestamp },
        { name: 'Curie', firstSeenAt: longRunning },
      ]);
      assert.equal((await readHudLayoutProjection(cwd)).nativeAgentCount, 3);
    });
  });

  it('projects native agent path and multi-turn counts into the HUD roster', async () => {
    await withTempRepo('omx-hud-native-agent-path-', async (cwd) => {
      const stateDir = join(cwd, '.omx', 'state');
      const sessionId = 'sess-native-agent-path';
      await mkdir(stateDir, { recursive: true });
      await writeFile(join(stateDir, 'session.json'), JSON.stringify({ session_id: sessionId, cwd, state_root: stateDir }));
      const timestamp = new Date().toISOString();
      const tracking = [1, 2].reduce((state) => recordSubagentTurn(state, {
        sessionId,
        threadId: 'path-agent',
        kind: 'subagent',
        agentNickname: 'Aristotle',
        role: 'executor',
        agentPath: '/root/hud_roster_check',
        timestamp,
      }), createSubagentTrackingState());
      await writeSubagentTrackingState(cwd, tracking);
      const state = await readAllState(cwd);
      assert.deepEqual(state.nativeAgents, [{
        name: 'Aristotle',
        role: 'executor',
        agentPath: '/root/hud_roster_check',
        turnCount: 2,
        firstSeenAt: timestamp,
      }]);
      const rendered = renderHud(state, 'focused');
      assert.ok(rendered.includes('hud_roster_check'));
      assert.ok(rendered.includes('turns:2'));
    });
  });

  it('checks reviewer activity once for both review evidence and native agents when autopilot is inactive', async (t) => {
    await withTempRepo('omx-hud-inactive-autopilot-live-review-', async (cwd) => {
      const rootStateDir = join(cwd, '.omx', 'state');
      const sessionId = 'sess-inactive-autopilot-review';
      const sessionDir = join(rootStateDir, 'sessions', sessionId);
      await mkdir(sessionDir, { recursive: true });
      await writeFile(join(rootStateDir, 'session.json'), JSON.stringify({ session_id: sessionId, cwd, state_root: rootStateDir }));
      await writeFile(join(sessionDir, 'skill-active-state.json'), JSON.stringify({
        active: false,
        skill: 'autopilot',
        phase: 'reviewing',
        session_id: sessionId,
      }));
      await writeFile(join(sessionDir, 'autopilot-state.json'), JSON.stringify({
        active: false,
        mode: 'autopilot',
        current_phase: 'reviewing',
        session_id: sessionId,
      }));

      let tracking = createSubagentTrackingState();
      tracking = recordSubagentTurn(tracking, {
        sessionId,
        threadId: 'thread-leader',
        kind: 'leader',
        timestamp: '2026-06-25T00:00:00.000Z',
      });
      const reviewerSeenAt = new Date(Date.now() - 10_000).toISOString();
      tracking = recordSubagentTurn(tracking, {
        sessionId,
        threadId: 'thread-code-reviewer',
        kind: 'subagent',
        leaderThreadId: 'thread-leader',
        mode: 'code-reviewer',
        timestamp: reviewerSeenAt,
      });
      await writeSubagentTrackingState(cwd, tracking);

      const parse = t.mock.method(Date, 'parse');
      const state = await readAllState(cwd);
      assert.equal(parse.mock.calls.filter(({ arguments: args }) => args[0] === reviewerSeenAt).length, 1);
      assert.equal(state.nativeAgents?.[0]?.role, 'code-reviewer');
      assert.equal(state.autopilot, null);
      assert.deepEqual(state.codeReview, { active: true, current_phase: 'reviewing', source: 'subagent-tracking' });
      assert.equal(stripSgr(renderHud(state, 'focused')).includes('code-review:reviewing'), true);
    });
  });

  it('does not surface live code-reviewer subagent evidence over active Autopilot planning', async () => {
    await withTempRepo('omx-hud-active-autopilot-live-review-', async (cwd) => {
      const rootStateDir = join(cwd, '.omx', 'state');
      const sessionId = 'sess-active-autopilot-review';
      const sessionDir = join(rootStateDir, 'sessions', sessionId);
      await mkdir(sessionDir, { recursive: true });
      await writeFile(join(rootStateDir, 'session.json'), JSON.stringify({ session_id: sessionId, cwd, state_root: rootStateDir }));
      await writeFile(join(sessionDir, 'skill-active-state.json'), JSON.stringify({
        active: true,
        skill: 'autopilot',
        phase: 'planning',
        session_id: sessionId,
        active_skills: [{ skill: 'autopilot', phase: 'planning', active: true, session_id: sessionId }],
      }));
      await writeFile(join(sessionDir, 'autopilot-state.json'), JSON.stringify({
        active: true,
        mode: 'autopilot',
        current_phase: 'planning',
        session_id: sessionId,
      }));

      let tracking = createSubagentTrackingState();
      tracking = recordSubagentTurn(tracking, {
        sessionId,
        threadId: 'thread-leader',
        kind: 'leader',
        timestamp: '2026-06-25T00:00:00.000Z',
      });
      tracking = recordSubagentTurn(tracking, {
        sessionId,
        threadId: 'thread-code-reviewer',
        kind: 'subagent',
        leaderThreadId: 'thread-leader',
        mode: 'code-reviewer',
        timestamp: new Date().toISOString(),
      });
      await writeSubagentTrackingState(cwd, tracking);

      const state = await readAllState(cwd);
      assert.deepEqual(state.autopilot, { active: true, mode: 'autopilot', current_phase: 'planning', session_id: sessionId });
      assert.equal(state.codeReview, null);
      const rendered = stripSgr(renderHud(state, 'focused'));
      assert.equal(rendered.includes('autopilot:planning'), true);
      assert.equal(rendered.includes('code-review:reviewing'), false);
    });
  });

  it('does not surface completed code-reviewer subagent history over inactive canonical state', async () => {
    await withTempRepo('omx-hud-inactive-autopilot-completed-review-', async (cwd) => {
      const rootStateDir = join(cwd, '.omx', 'state');
      const sessionId = 'sess-inactive-autopilot-completed-review';
      const sessionDir = join(rootStateDir, 'sessions', sessionId);
      await mkdir(sessionDir, { recursive: true });
      await writeFile(join(rootStateDir, 'session.json'), JSON.stringify({ session_id: sessionId, cwd, state_root: rootStateDir }));
      await writeFile(join(sessionDir, 'skill-active-state.json'), JSON.stringify({
        active: false,
        skill: 'autopilot',
        phase: 'reviewing',
        session_id: sessionId,
      }));

      let tracking = createSubagentTrackingState();
      tracking = recordSubagentTurn(tracking, {
        sessionId,
        threadId: 'thread-leader',
        kind: 'leader',
        timestamp: '2026-06-25T00:00:00.000Z',
      });
      tracking = recordSubagentTurn(tracking, {
        sessionId,
        threadId: 'thread-code-reviewer',
        kind: 'subagent',
        leaderThreadId: 'thread-leader',
        mode: 'code-reviewer',
        completed: true,
        timestamp: new Date().toISOString(),
      });
      await writeSubagentTrackingState(cwd, tracking);

      const state = await readAllState(cwd);
      assert.equal(state.autopilot, null);
      assert.equal(state.codeReview, null);
    });
  });

  it('surfaces approved combined workflow state from canonical multi-skill data', async () => {
    await withTempRepo('omx-hud-canonical-combined-', async (cwd) => {
      const rootStateDir = join(cwd, '.omx', 'state');
      const sessionId = 'sess-combined';
      const sessionDir = join(rootStateDir, 'sessions', sessionId);
      await mkdir(sessionDir, { recursive: true });
      await writeFile(join(rootStateDir, 'session.json'), JSON.stringify({ session_id: sessionId, cwd, state_root: rootStateDir }));
      await writeFile(join(sessionDir, 'skill-active-state.json'), JSON.stringify({
        active: true,
        skill: 'team',
        phase: 'running',
        session_id: sessionId,
        active_skills: [
          { skill: 'team', phase: 'running', active: true, session_id: sessionId },
          { skill: 'ralph', phase: 'executing', active: true, session_id: sessionId },
        ],
      }));
      await writeFile(join(sessionDir, 'team-state.json'), JSON.stringify({
        active: true,
        team_name: 'alpha',
      }));
      await writeFile(join(sessionDir, 'ralph-state.json'), JSON.stringify({
        active: true,
        iteration: 2,
        max_iterations: 5,
      }));

      const state = await readAllState(cwd);
      assert.deepEqual(state.team, { active: true, team_name: 'alpha', current_phase: 'running' });
      assert.deepEqual(state.ralph, {
        active: true,
        iteration: 2,
        max_iterations: 5,
        current_phase: 'executing',
      });
    });
  });

  it('renders the Ultragoal plan alongside Team without probing shadowed session detail', async (t) => {
    await withTempRepo('omx-hud-ultragoal-team-combined-', async (cwd) => {
      const rootStateDir = join(cwd, '.omx', 'state');
      const sessionId = 'sess-ultragoal-team';
      const sessionDir = join(rootStateDir, 'sessions', sessionId);
      const ultragoalDir = join(cwd, '.omx', 'ultragoal');
      await mkdir(sessionDir, { recursive: true });
      await mkdir(ultragoalDir, { recursive: true });
      await writeFile(join(rootStateDir, 'session.json'), JSON.stringify({ session_id: sessionId, cwd, state_root: rootStateDir }));
      await writeFile(join(sessionDir, 'skill-active-state.json'), JSON.stringify({
        active: true,
        skill: 'ultragoal',
        phase: 'running',
        session_id: sessionId,
        active_skills: [
          { skill: 'ultragoal', phase: 'running', active: true, session_id: sessionId },
          { skill: 'team', phase: 'team-exec', active: true, session_id: sessionId },
        ],
      }));
      await writeFile(join(sessionDir, 'team-state.json'), JSON.stringify({
        active: true,
        team_name: 'hud-fix',
        agent_count: 3,
      }));
      await writeFile(join(ultragoalDir, 'goals.json'), JSON.stringify({
        version: 1,
        activeGoalId: 'G002-team-hud',
        goals: [
          { id: 'G001-inspect', title: 'Inspect HUD', objective: 'Inspect combined state', status: 'complete' },
          { id: 'G002-team-hud', title: 'Patch team HUD', objective: 'Fix duplicate team and ultragoal summaries', status: 'in_progress' },
        ],
      }));

      const detail = join(sessionDir, 'ultragoal-state.json');
      await writeFile(detail, JSON.stringify({ active: true, current_phase: 'executing' }));
      const probe = t.mock.method(fs.promises, 'readFile');
      syncBuiltinESMExports();
      let state;
      try {
        state = await readAllState(cwd);
        assert.equal(probe.mock.calls.filter(call => call.arguments[0] === detail).length, 0);
      } finally {
        probe.mock.restore();
        syncBuiltinESMExports();
      }
      assert.deepEqual(state.team, {
        active: true,
        team_name: 'hud-fix',
        agent_count: 3,
        current_phase: 'team-exec',
      });
      assert.equal(state.ultragoal?.active, true);
      assert.equal(state.ultragoal?.activeGoal?.id, 'G002-team-hud');
      assert.equal(state.ultragoal?.complete, 1);

      await writeFile(join(ultragoalDir, 'goals.json'), '{malformed');
      assert.equal((await readAllState(cwd)).ultragoal?.current_phase, 'executing');
    });
  });

  it('does not surface root autopilot detail when a session exists but has no session canonical or detail state', async () => {
    await withTempRepo('omx-hud-root-mirror-autopilot-session-missing-', async (cwd) => {
      const rootStateDir = join(cwd, '.omx', 'state');
      const sessionId = 'sess-autopilot-root-mirror';
      const sessionDir = join(rootStateDir, 'sessions', sessionId);
      await mkdir(sessionDir, { recursive: true });
      await writeFile(join(rootStateDir, 'session.json'), JSON.stringify({ session_id: sessionId, cwd, state_root: rootStateDir }));
      await writeFile(join(rootStateDir, 'skill-active-state.json'), JSON.stringify({
        active: true,
        skill: 'autopilot',
        phase: 'deep-interview',
        session_id: sessionId,
        active_skills: [{ skill: 'autopilot', phase: 'deep-interview', active: true, session_id: sessionId }],
      }));
      await writeFile(join(rootStateDir, 'autopilot-state.json'), JSON.stringify({
        active: true,
        mode: 'autopilot',
        current_phase: 'deep-interview',
        session_id: sessionId,
      }));

      const state = await readAllState(cwd);

      assert.equal(state.autopilot, null);
    });
  });

  it('surfaces root autopilot detail when no usable session exists', async () => {
    await withTempRepo('omx-hud-root-autopilot-no-session-', async (cwd) => {
      const rootStateDir = join(cwd, '.omx', 'state');
      await mkdir(rootStateDir, { recursive: true });
      await writeFile(join(rootStateDir, 'skill-active-state.json'), JSON.stringify({
        active: true,
        skill: 'autopilot',
        phase: 'deep-interview',
        active_skills: [{ skill: 'autopilot', phase: 'deep-interview', active: true }],
      }));
      await writeFile(join(rootStateDir, 'autopilot-state.json'), JSON.stringify({
        active: true,
        mode: 'autopilot',
        current_phase: 'deep-interview',
      }));

      const previousSessionId = process.env.OMX_SESSION_ID;
      delete process.env.OMX_SESSION_ID;
      try {
        const state = await readAllState(cwd);

        assert.equal(state.autopilot?.active, true);
        assert.equal(state.autopilot?.current_phase, 'deep-interview');
      } finally {
        if (typeof previousSessionId === 'string') process.env.OMX_SESSION_ID = previousSessionId;
      }
    });
  });

  it('does not resurrect root terminal autopilot detail when session file is missing', async () => {
    await withTempRepo('omx-hud-root-terminal-autopilot-', async (cwd) => {
      const rootStateDir = join(cwd, '.omx', 'state');
      const sessionId = 'sess-autopilot-root-terminal';
      const sessionDir = join(rootStateDir, 'sessions', sessionId);
      await mkdir(sessionDir, { recursive: true });
      await writeFile(join(rootStateDir, 'session.json'), JSON.stringify({ session_id: sessionId, cwd, state_root: rootStateDir }));
      await writeFile(join(rootStateDir, 'skill-active-state.json'), JSON.stringify({
        active: true,
        skill: 'autopilot',
        phase: 'deep-interview',
        session_id: sessionId,
        active_skills: [{ skill: 'autopilot', phase: 'deep-interview', active: true, session_id: sessionId }],
      }));
      await writeFile(join(rootStateDir, 'autopilot-state.json'), JSON.stringify({
        active: false,
        mode: 'autopilot',
        current_phase: 'complete',
        session_id: sessionId,
        completed_at: '2026-05-30T00:00:00.000Z',
      }));

      const state = await readAllState(cwd);

      assert.equal(state.autopilot, null);
    });
  });

  it('skips noncanonical mode details and reads newly visible detail on the next frame', async (t) => {
    await withTempRepo('omx-hud-detail-probes-', async (cwd) => {
      const root = join(cwd, '.omx', 'state');
      const sessionId = 'sess-detail-probes';
      const dir = join(root, 'sessions', sessionId);
      await mkdir(dir, { recursive: true });
      await writeFile(join(root, 'session.json'), JSON.stringify({ session_id: sessionId, cwd, state_root: root }));
      await writeFile(join(dir, 'ralph-state.json'), JSON.stringify({ active: true, iteration: 4 }));
      const modes = ['ralph', 'ultrawork', 'autopilot', 'ralplan', 'deep-interview', 'autoresearch', 'ultraqa', 'team', 'ultragoal'];
      const files = modes.map(mode => join(dir, `${mode}-state.json`));
      const probe = t.mock.method(fs.promises, 'readFile');
      syncBuiltinESMExports();
      try {
        assert.equal((await readAllState(cwd)).ralph, null);
        assert.deepEqual(await readHudLayoutProjection(cwd), { ultragoalActive: false, teamWorkerCount: 0 });
        assert.equal(probe.mock.calls.filter(call => files.includes(String(call.arguments[0]))).length, 0);

        await writeFile(join(dir, 'skill-active-state.json'), JSON.stringify({
          active: true, skill: 'ralph', phase: 'planning', session_id: sessionId,
        }));
        assert.equal((await readAllState(cwd)).ralph?.iteration, 4);
        for (const skill of ['team', 'ultragoal'] as const) {
          await writeFile(join(dir, `${skill}-state.json`), JSON.stringify({ active: true, current_phase: 'executing' }));
          await writeFile(join(dir, 'skill-active-state.json'), JSON.stringify({ active: true, skill, session_id: sessionId }));
          assert.equal((await readAllState(cwd))[skill]?.current_phase, 'executing');
        }
      } finally {
        probe.mock.restore();
        syncBuiltinESMExports();
      }
    });
  });

  it('reports stale current-autopilot when authoritative HUD state is inactive', async () => {
    await withTempRepo('omx-hud-current-autopilot-stale-', async (cwd) => {
      const rootStateDir = join(cwd, '.omx', 'state');
      const sessionId = 'sess-current-autopilot-stale';
      const sessionDir = join(rootStateDir, 'sessions', sessionId);
      await mkdir(sessionDir, { recursive: true });
      await writeFile(join(rootStateDir, 'session.json'), JSON.stringify({ session_id: sessionId, cwd, state_root: rootStateDir }));
      await writeFile(join(rootStateDir, 'current-autopilot.json'), JSON.stringify({
        active: true,
        current_phase: 'complete',
        session_id: sessionId,
        tmux_pane_id: '%10',
      }));

      const state = await readAllState(cwd);
      const rendered = stripSgr(renderHud(state, 'focused'));

      assert.equal(state.autopilot, null);
      assert.equal(state.staleAutopilot?.active, true);
      assert.equal(state.staleAutopilot?.source, 'current-autopilot-stale');
      assert.equal(state.staleAutopilot?.current_phase, 'complete');
      assert.equal(state.staleAutopilot?.session_id, sessionId);
      assert.equal(state.staleAutopilot?.tmux_pane_id, '%10');
      assert.match(rendered, /autopilot:stale:complete/);
      assert.doesNotMatch(rendered, /No active modes/);
    });
  });

  it('skips the autopilot mirror until authoritative detail becomes inactive', async (t) => {
    await withTempRepo('omx-hud-current-autopilot-authoritative-', async (cwd) => {
      const rootStateDir = join(cwd, '.omx', 'state');
      const sessionId = 'sess-current-autopilot-authoritative';
      const sessionDir = join(rootStateDir, 'sessions', sessionId);
      await mkdir(sessionDir, { recursive: true });
      await writeFile(join(rootStateDir, 'session.json'), JSON.stringify({ session_id: sessionId, cwd, state_root: rootStateDir }));
      await writeFile(join(sessionDir, 'skill-active-state.json'), JSON.stringify({
        active: true,
        skill: 'autopilot',
        phase: 'ralplan',
        session_id: sessionId,
        active_skills: [{ skill: 'autopilot', phase: 'ralplan', active: true, session_id: sessionId }],
      }));
      await writeFile(join(sessionDir, 'autopilot-state.json'), JSON.stringify({
        active: true,
        mode: 'autopilot',
        current_phase: 'ralplan',
        session_id: sessionId,
      }));
      await writeFile(join(rootStateDir, 'current-autopilot.json'), JSON.stringify({
        active: true,
        current_phase: 'complete',
        session_id: sessionId,
        tmux_pane_id: '%10',
      }));

      const probe = t.mock.method(fs.promises, 'readFile');
      syncBuiltinESMExports();
      try {
        const state = await readAllState(cwd);
        const rendered = stripSgr(renderHud(state, 'focused'));
        assert.equal(state.staleAutopilot, null);
        assert.equal(state.autopilot?.current_phase, 'ralplan');
        assert.match(rendered, /autopilot:ralplan/);
        assert.doesNotMatch(rendered, /autopilot:stale/);
        const mirror = join(rootStateDir, 'current-autopilot.json');
        assert.equal(probe.mock.calls.filter(call => call.arguments[0] === mirror).length, 0);

        await writeFile(join(sessionDir, 'autopilot-state.json'), JSON.stringify({ active: false }));
        const next = await readAllState(cwd);
        assert.equal(next.autopilot, null);
        assert.equal(next.staleAutopilot?.current_phase, 'complete');
      } finally {
        probe.mock.restore();
        syncBuiltinESMExports();
      }
    });
  });

  it('does not surface root canonical workflow entries without current-session ownership', async () => {
    await withTempRepo('omx-hud-root-stale-owner-', async (cwd) => {
      const rootStateDir = join(cwd, '.omx', 'state');
      const sessionId = 'sess-current-hud';
      const sessionDir = join(rootStateDir, 'sessions', sessionId);
      await mkdir(sessionDir, { recursive: true });
      await writeFile(join(rootStateDir, 'session.json'), JSON.stringify({ session_id: sessionId, cwd, state_root: rootStateDir }));
      await writeFile(join(rootStateDir, 'skill-active-state.json'), JSON.stringify({
        active: true,
        skill: 'autopilot',
        phase: 'deep-interview',
        active_skills: [
          { skill: 'autopilot', phase: 'deep-interview', active: true },
          { skill: 'ralplan', phase: 'planning', active: true, session_id: 'sess-other-hud' },
        ],
      }));
      await writeFile(join(rootStateDir, 'autopilot-state.json'), JSON.stringify({
        active: true,
        mode: 'autopilot',
        current_phase: 'deep-interview',
      }));
      await writeFile(join(rootStateDir, 'ralplan-state.json'), JSON.stringify({
        active: true,
        current_phase: 'planning',
      }));

      const state = await readAllState(cwd);

      assert.equal(state.autopilot, null);
      assert.equal(state.ralplan, null);
    });
  });

  it('does not resurrect terminal autopilot from stale canonical skill-active phase', async () => {
    await withTempRepo('omx-hud-canonical-autopilot-terminal-', async (cwd) => {
      const rootStateDir = join(cwd, '.omx', 'state');
      const sessionId = 'sess-autopilot-terminal';
      const sessionDir = join(rootStateDir, 'sessions', sessionId);
      await mkdir(sessionDir, { recursive: true });
      await writeFile(join(rootStateDir, 'session.json'), JSON.stringify({ session_id: sessionId, cwd, state_root: rootStateDir }));
      await writeFile(join(sessionDir, 'skill-active-state.json'), JSON.stringify({
        active: true,
        skill: 'autopilot',
        phase: 'ralph',
        session_id: sessionId,
        active_skills: [{ skill: 'autopilot', phase: 'ralph', active: true, session_id: sessionId }],
      }));
      await writeFile(join(sessionDir, 'autopilot-state.json'), JSON.stringify({
        active: false,
        mode: 'autopilot',
        current_phase: 'complete',
        completed_at: '2026-05-07T00:00:00.000Z',
      }));

      const state = await readAllState(cwd);
      assert.equal(state.autopilot, null);
    });
  });

  it('suppresses stale autoresearch detail when canonical session skill state excludes it', async () => {
    await withTempRepo('omx-hud-canonical-autoresearch-', async (cwd) => {
      const rootStateDir = join(cwd, '.omx', 'state');
      const sessionId = 'sess-autoresearch-off';
      const sessionDir = join(rootStateDir, 'sessions', sessionId);
      await mkdir(sessionDir, { recursive: true });
      await writeFile(join(rootStateDir, 'session.json'), JSON.stringify({ session_id: sessionId, cwd, state_root: rootStateDir }));
      await writeFile(join(rootStateDir, 'autoresearch-state.json'), JSON.stringify({
        active: true,
        current_phase: 'running',
      }));
      await writeFile(join(sessionDir, 'skill-active-state.json'), JSON.stringify({
        active: true,
        skill: 'team',
        phase: 'running',
        session_id: sessionId,
        active_skills: [{ skill: 'team', phase: 'running', active: true, session_id: sessionId }],
      }));
      await writeFile(join(sessionDir, 'team-state.json'), JSON.stringify({
        active: true,
        team_name: 'gamma',
      }));

      const state = await readAllState(cwd);
      assert.equal(state.autoresearch, null);
      assert.deepEqual(state.team, { active: true, team_name: 'gamma', current_phase: 'running' });
    });
  });

  it('binds canonical HUD state to OMX_SESSION_ID instead of stale session.json/root fallback', async () => {
    await withTempRepo('omx-hud-canonical-env-session-', async (cwd) => {
      const rootStateDir = join(cwd, '.omx', 'state');
      const activeSessionId = 'sess-active';
      const staleSessionId = 'sess-stale';
      const activeDir = join(rootStateDir, 'sessions', activeSessionId);
      await mkdir(activeDir, { recursive: true });
      await writeFile(join(rootStateDir, 'session.json'), JSON.stringify({
        session_id: staleSessionId,
        cwd: join(cwd, '..', 'other-worktree'),
      }));
      await writeFile(join(rootStateDir, 'ralph-state.json'), JSON.stringify({
        active: true,
        iteration: 9,
        max_iterations: 10,
        current_phase: 'stale-root',
      }));
      await writeFile(join(activeDir, 'skill-active-state.json'), JSON.stringify({
        active: true,
        skill: 'team',
        phase: 'running',
        session_id: activeSessionId,
        active_skills: [{ skill: 'team', phase: 'running', active: true, session_id: activeSessionId }],
      }));
      await writeFile(join(activeDir, 'team-state.json'), JSON.stringify({
        active: true,
        team_name: 'env-authority',
      }));

      const previousSessionId = process.env.OMX_SESSION_ID;
      process.env.OMX_SESSION_ID = activeSessionId;
      try {
        const state = await readAllState(cwd);
        assert.equal(state.session, null);
        assert.equal(state.ralph, null);
        assert.deepEqual(state.team, {
          active: true,
          team_name: 'env-authority',
          current_phase: 'running',
        });
        assert.equal(state.hudNotify, null);
      } finally {
        if (typeof previousSessionId === 'string') process.env.OMX_SESSION_ID = previousSessionId;
        else delete process.env.OMX_SESSION_ID;
      }
    });
  });

  it('uses OMX_TEAM_STATE_ROOT canonical skill state to suppress stale team-root mode detail', async () => {
    await withTempRepo('omx-hud-canonical-team-root-', async (cwd) => {
      const teamStateRoot = join(cwd, 'team-state-root');
      const sessionId = 'sess-team-root-canonical';
      const sessionDir = join(teamStateRoot, 'sessions', sessionId);
      await mkdir(sessionDir, { recursive: true });
      await writeFile(join(teamStateRoot, 'session.json'), JSON.stringify({ session_id: sessionId, cwd, state_root: teamStateRoot }));
      await writeFile(join(sessionDir, 'skill-active-state.json'), JSON.stringify({
        active: false,
        skill: 'ralplan',
        phase: 'completed',
        session_id: sessionId,
        active_skills: [],
      }));
      await writeFile(join(sessionDir, 'ralplan-state.json'), JSON.stringify({
        active: true,
        current_phase: 'stale-planning',
      }));

      const previousTeamStateRoot = process.env.OMX_TEAM_STATE_ROOT;
      const previousOmxRoot = process.env.OMX_ROOT;
      const previousOmxStateRoot = process.env.OMX_STATE_ROOT;
      const previousSessionId = process.env.OMX_SESSION_ID;
      try {
        process.env.OMX_TEAM_STATE_ROOT = teamStateRoot;
        delete process.env.OMX_ROOT;
        delete process.env.OMX_STATE_ROOT;
        process.env.OMX_SESSION_ID = sessionId;

        const state = await readAllState(cwd);
        assert.equal(state.ralplan, null);
      } finally {
        if (typeof previousTeamStateRoot === 'string') process.env.OMX_TEAM_STATE_ROOT = previousTeamStateRoot;
        else delete process.env.OMX_TEAM_STATE_ROOT;
        if (typeof previousOmxRoot === 'string') process.env.OMX_ROOT = previousOmxRoot;
        else delete process.env.OMX_ROOT;
        if (typeof previousOmxStateRoot === 'string') process.env.OMX_STATE_ROOT = previousOmxStateRoot;
        else delete process.env.OMX_STATE_ROOT;
        if (typeof previousSessionId === 'string') process.env.OMX_SESSION_ID = previousSessionId;
        else delete process.env.OMX_SESSION_ID;
      }
    });
  });

  it('uses OMX_TEAM_STATE_ROOT session.json for session-scoped canonical HUD state without OMX_SESSION_ID', async () => {
    await withTempRepo('omx-hud-canonical-team-root-session-json-', async (cwd) => {
      const teamStateRoot = join(cwd, 'team-state-root');
      const sessionId = 'sess-team-root-session-json';
      const sessionDir = join(teamStateRoot, 'sessions', sessionId);
      await mkdir(sessionDir, { recursive: true });
      await writeFile(join(teamStateRoot, 'session.json'), JSON.stringify({ session_id: sessionId, cwd, state_root: teamStateRoot }));
      await writeFile(join(sessionDir, 'skill-active-state.json'), JSON.stringify({
        active: true,
        skill: 'ralplan',
        phase: 'planning',
        session_id: sessionId,
        active_skills: [{ skill: 'ralplan', phase: 'planning', active: true, session_id: sessionId }],
      }));
      await writeFile(join(sessionDir, 'ralplan-state.json'), JSON.stringify({
        active: true,
        current_phase: 'planning',
      }));
      const sourceStateDir = join(cwd, '.omx', 'state');
      await mkdir(sourceStateDir, { recursive: true });
      await writeFile(join(sourceStateDir, 'session.json'), JSON.stringify({
        session_id: 'sess-stale-source-root',
        cwd: join(cwd, '..', 'other-worktree'),
      }));

      const previousTeamStateRoot = process.env.OMX_TEAM_STATE_ROOT;
      const previousOmxRoot = process.env.OMX_ROOT;
      const previousOmxStateRoot = process.env.OMX_STATE_ROOT;
      const previousSessionId = process.env.OMX_SESSION_ID;
      try {
        process.env.OMX_TEAM_STATE_ROOT = teamStateRoot;
        delete process.env.OMX_ROOT;
        delete process.env.OMX_STATE_ROOT;
        delete process.env.OMX_SESSION_ID;

        const state = await readAllState(cwd);
        assert.deepEqual(state.ralplan, {
          active: true,
          current_phase: 'planning',
        });
      } finally {
        if (typeof previousTeamStateRoot === 'string') process.env.OMX_TEAM_STATE_ROOT = previousTeamStateRoot;
        else delete process.env.OMX_TEAM_STATE_ROOT;
        if (typeof previousOmxRoot === 'string') process.env.OMX_ROOT = previousOmxRoot;
        else delete process.env.OMX_ROOT;
        if (typeof previousOmxStateRoot === 'string') process.env.OMX_STATE_ROOT = previousOmxStateRoot;
        else delete process.env.OMX_STATE_ROOT;
        if (typeof previousSessionId === 'string') process.env.OMX_SESSION_ID = previousSessionId;
        else delete process.env.OMX_SESSION_ID;
      }
    });
  });

  it('does not let source-root session.json suppress authoritative team-root HUD fallback', async () => {
    await withTempRepo('omx-hud-canonical-team-root-ignore-source-session-', async (cwd) => {
      const teamStateRoot = join(cwd, 'team-state-root');
      await mkdir(teamStateRoot, { recursive: true });
      await writeFile(join(teamStateRoot, 'skill-active-state.json'), JSON.stringify({
        active: true,
        skill: 'ralplan',
        phase: 'planning',
        active_skills: [{ skill: 'ralplan', phase: 'planning', active: true }],
      }));
      await writeFile(join(teamStateRoot, 'ralplan-state.json'), JSON.stringify({
        active: true,
        current_phase: 'planning',
      }));
      const sourceStateDir = join(cwd, '.omx', 'state');
      await mkdir(join(sourceStateDir, 'sessions', 'sess-source-current'), { recursive: true });
      await writeFile(join(sourceStateDir, 'session.json'), JSON.stringify({
        session_id: 'sess-source-current',
        cwd,
      }));

      const previousTeamStateRoot = process.env.OMX_TEAM_STATE_ROOT;
      const previousOmxRoot = process.env.OMX_ROOT;
      const previousOmxStateRoot = process.env.OMX_STATE_ROOT;
      const previousSessionId = process.env.OMX_SESSION_ID;
      try {
        process.env.OMX_TEAM_STATE_ROOT = teamStateRoot;
        delete process.env.OMX_ROOT;
        delete process.env.OMX_STATE_ROOT;
        delete process.env.OMX_SESSION_ID;

        const state = await readAllState(cwd);
        assert.deepEqual(state.ralplan, {
          active: true,
          current_phase: 'planning',
        });
      } finally {
        if (typeof previousTeamStateRoot === 'string') process.env.OMX_TEAM_STATE_ROOT = previousTeamStateRoot;
        else delete process.env.OMX_TEAM_STATE_ROOT;
        if (typeof previousOmxRoot === 'string') process.env.OMX_ROOT = previousOmxRoot;
        else delete process.env.OMX_ROOT;
        if (typeof previousOmxStateRoot === 'string') process.env.OMX_STATE_ROOT = previousOmxStateRoot;
        else delete process.env.OMX_STATE_ROOT;
        if (typeof previousSessionId === 'string') process.env.OMX_SESSION_ID = previousSessionId;
        else delete process.env.OMX_SESSION_ID;
      }
    });
  });

  it('preserves root fallback when no usable session or OMX_SESSION_ID exists', async () => {
    await withTempRepo('omx-hud-canonical-root-fallback-', async (cwd) => {
      const rootStateDir = join(cwd, '.omx', 'state');
      await mkdir(rootStateDir, { recursive: true });
      await writeFile(join(rootStateDir, 'session.json'), JSON.stringify({
        session_id: 'sess-stale',
        cwd: join(cwd, '..', 'other-worktree'),
      }));
      await writeFile(join(rootStateDir, 'ralph-state.json'), JSON.stringify({
        active: true,
        iteration: 4,
        max_iterations: 10,
        current_phase: 'executing',
      }));
      await writeFile(join(rootStateDir, 'skill-active-state.json'), JSON.stringify({
        active: true,
        skill: 'ralph',
        phase: 'executing',
        active_skills: [{ skill: 'ralph', phase: 'executing', active: true }],
      }));

      const previousSessionId = process.env.OMX_SESSION_ID;
      delete process.env.OMX_SESSION_ID;
      try {
        const state = await readAllState(cwd);
        assert.deepEqual(state.ralph, {
          active: true,
          iteration: 4,
          max_iterations: 10,
          current_phase: 'executing',
        });
      } finally {
        if (typeof previousSessionId === 'string') process.env.OMX_SESSION_ID = previousSessionId;
      }
    });
  });
});

describe('readHudLayoutProjection', () => {
  it('discovers the layout-projection session scope from one pointer read', async (t) => {
    await withTempRepo('omx-hud-layout-scope-once-', async (cwd) => {
      const stateRoot = join(cwd, '.omx', 'state');
      const sessionId = 'sess-layout-once';
      const sessionDir = join(stateRoot, 'sessions', sessionId);
      await mkdir(sessionDir, { recursive: true });
      const pointerPath = join(stateRoot, 'session.json');
      await writeFile(pointerPath, JSON.stringify({ session_id: sessionId, cwd, state_root: stateRoot }));
      await writeFile(join(sessionDir, 'skill-active-state.json'), JSON.stringify({
        active: false,
        skill: 'team',
        phase: 'complete',
        session_id: sessionId,
        active_skills: [],
      }));
      const previousSessionId = process.env.OMX_SESSION_ID;
      process.env.OMX_SESSION_ID = sessionId;
      const syncProbe = t.mock.method(fs, 'readFileSync');
      const asyncProbe = t.mock.method(fs.promises, 'readFile');
      syncBuiltinESMExports();
      try {
        assert.deepEqual(await readHudLayoutProjection(cwd), { ultragoalActive: false, teamWorkerCount: 0 });
        const reads = [...syncProbe.mock.calls, ...asyncProbe.mock.calls];
        assert.equal(
          reads.filter(({ arguments: [path] }) => typeof path === 'string' && sameFilePath(path, pointerPath)).length,
          1,
          'layout projection must resolve its session scope without rediscovering the same pointer',
        );
      } finally {
        syncProbe.mock.restore();
        asyncProbe.mock.restore();
        syncBuiltinESMExports();
        if (typeof previousSessionId === 'string') process.env.OMX_SESSION_ID = previousSessionId;
        else delete process.env.OMX_SESSION_ID;
      }
    });
  });

  it('matches render-state precedence for Ultragoal artifacts and canonical Team membership', async () => {
    await withTempRepo('omx-hud-layout-projection-', async (cwd) => {
      const stateRoot = join(cwd, '.omx', 'state');
      const sessionId = 'sess-layout-projection';
      const sessionDir = join(stateRoot, 'sessions', sessionId);
      const teamDir = join(stateRoot, 'team', 'alpha');
      const ultragoalDir = join(cwd, '.omx', 'ultragoal');
      await mkdir(sessionDir, { recursive: true });
      await mkdir(teamDir, { recursive: true });
      await mkdir(ultragoalDir, { recursive: true });
      await writeFile(join(stateRoot, 'session.json'), JSON.stringify({ session_id: sessionId, cwd, state_root: stateRoot }));
      await writeFile(join(sessionDir, 'skill-active-state.json'), JSON.stringify({
        active: true,
        skill: 'team',
        phase: 'team-exec',
        session_id: sessionId,
        active_skills: [{ skill: 'team', phase: 'team-exec', active: true, session_id: sessionId }],
      }));
      await writeFile(join(sessionDir, 'ultragoal-state.json'), JSON.stringify({ active: false }));
      await writeFile(join(sessionDir, 'team-state.json'), JSON.stringify({ active: true, team_name: 'alpha' }));
      await writeFile(join(ultragoalDir, 'goals.json'), JSON.stringify({
        activeGoalId: 'G001',
        goals: [{ id: 'G001', title: 'Keep HUD visible', objective: 'exercise artifact precedence', status: 'in_progress' }],
      }));
      await writeFile(join(teamDir, 'config.json'), JSON.stringify({
        name: 'alpha',
        workers: [{ name: 'legacy-worker' }],
      }));
      await writeFile(join(teamDir, 'manifest.v2.json'), JSON.stringify({
        name: 'alpha',
        workers: [
          { name: 'worker-1' },
          { name: 'worker-2' },
          { name: 'worker-1' },
          { name: '../../outside' },
          null,
        ],
      }));

      const projection = await readHudLayoutProjection(cwd);
      const state = await readAllState(cwd);

      assert.deepEqual(projection, { ultragoalActive: true, teamWorkerCount: 2 });
      assert.equal(projection.ultragoalActive, state.ultragoal?.active === true);
      assert.equal(projection.teamWorkerCount, state.team?.workers?.length ?? 0);
    });
  });

  it('falls through a malformed Ultragoal artifact to active canonical session state', async () => {
    await withTempRepo('omx-hud-layout-projection-malformed-', async (cwd) => {
      const stateRoot = join(cwd, '.omx', 'state');
      const sessionId = 'sess-layout-malformed';
      const sessionDir = join(stateRoot, 'sessions', sessionId);
      const ultragoalDir = join(cwd, '.omx', 'ultragoal');
      await mkdir(sessionDir, { recursive: true });
      await mkdir(ultragoalDir, { recursive: true });
      await writeFile(join(stateRoot, 'session.json'), JSON.stringify({ session_id: sessionId, cwd, state_root: stateRoot }));
      await writeFile(join(sessionDir, 'skill-active-state.json'), JSON.stringify({
        active: true,
        skill: 'ultragoal',
        phase: 'executing',
        session_id: sessionId,
        active_skills: [{ skill: 'ultragoal', phase: 'executing', active: true, session_id: sessionId }],
      }));
      await writeFile(join(sessionDir, 'ultragoal-state.json'), JSON.stringify({ active: true }));
      await writeFile(join(ultragoalDir, 'goals.json'), '{malformed');

      assert.deepEqual(await readHudLayoutProjection(cwd), {
        ultragoalActive: true,
        teamWorkerCount: 0,
      });
    });
  });

  it('suppresses inactive canonical state and uses legacy Team config when the manifest is malformed', async () => {
    await withTempRepo('omx-hud-layout-projection-inactive-', async (cwd) => {
      const stateRoot = join(cwd, '.omx', 'state');
      const sessionId = 'sess-layout-inactive';
      const sessionDir = join(stateRoot, 'sessions', sessionId);
      const teamDir = join(stateRoot, 'team', 'alpha');
      await mkdir(sessionDir, { recursive: true });
      await mkdir(teamDir, { recursive: true });
      await writeFile(join(stateRoot, 'session.json'), JSON.stringify({ session_id: sessionId, cwd, state_root: stateRoot }));
      await writeFile(join(sessionDir, 'skill-active-state.json'), JSON.stringify({
        active: true,
        skill: 'team',
        phase: 'team-exec',
        session_id: sessionId,
        active_skills: [{ skill: 'team', phase: 'team-exec', active: true, session_id: sessionId }],
      }));
      await writeFile(join(sessionDir, 'ultragoal-state.json'), JSON.stringify({ active: true }));
      await writeFile(join(sessionDir, 'team-state.json'), JSON.stringify({ active: true, team_name: 'alpha' }));
      await writeFile(join(teamDir, 'manifest.v2.json'), '{malformed');
      await writeFile(join(teamDir, 'config.json'), JSON.stringify({
        name: 'alpha',
        workers: [{ name: 'worker-1' }, { name: 'worker-2' }],
      }));

      assert.deepEqual(await readHudLayoutProjection(cwd), {
        ultragoalActive: false,
        teamWorkerCount: 2,
      });

      await writeFile(join(sessionDir, 'skill-active-state.json'), JSON.stringify({
        active: false,
        skill: 'team',
        phase: 'complete',
        session_id: sessionId,
        active_skills: [],
      }));

      assert.deepEqual(await readHudLayoutProjection(cwd), {
        ultragoalActive: false,
        teamWorkerCount: 0,
      });
    });
  });
});

describe('readAllState metrics root', () => {
  it('reads HUD metrics from the selected OMX_ROOT instead of the project cwd', async () => {
    await withTempRepo('omx-hud-metrics-root-', async (cwd) => {
      const runtimeRoot = join(cwd, 'runtime-root');
      const lastActivity = new Date().toISOString();
      await mkdir(join(runtimeRoot, '.omx'), { recursive: true });
      await mkdir(join(cwd, '.omx'), { recursive: true });
      await writeFile(join(runtimeRoot, '.omx', 'metrics.json'), JSON.stringify({
        total_turns: 7,
        session_turns: 3,
        last_activity: lastActivity,
      }));
      await writeFile(join(cwd, '.omx', 'metrics.json'), JSON.stringify({
        total_turns: 99,
        session_turns: 99,
        last_activity: lastActivity,
      }));

      const previousOmxRoot = process.env.OMX_ROOT;
      const previousOmxStateRoot = process.env.OMX_STATE_ROOT;
      const previousTeamStateRoot = process.env.OMX_TEAM_STATE_ROOT;
      try {
        process.env.OMX_ROOT = runtimeRoot;
        delete process.env.OMX_STATE_ROOT;
        delete process.env.OMX_TEAM_STATE_ROOT;

        const state = await readAllState(cwd);
        assert.equal(state.metrics?.total_turns, 7);
        assert.equal(state.metrics?.session_turns, 3);
      } finally {
        if (typeof previousOmxRoot === 'string') process.env.OMX_ROOT = previousOmxRoot;
        else delete process.env.OMX_ROOT;
        if (typeof previousOmxStateRoot === 'string') process.env.OMX_STATE_ROOT = previousOmxStateRoot;
        else delete process.env.OMX_STATE_ROOT;
        if (typeof previousTeamStateRoot === 'string') process.env.OMX_TEAM_STATE_ROOT = previousTeamStateRoot;
        else delete process.env.OMX_TEAM_STATE_ROOT;
      }
    });
  });
});
