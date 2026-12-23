import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, utimes } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { deliverNotifyFallback, NOTIFY_FALLBACK_RETENTION_MS } from '../notify-fallback-delivery.js';

const watcherScript = new URL('../../../dist/scripts/notify-fallback-watcher.js', import.meta.url).pathname;
const notifyHook = new URL('../../../dist/scripts/notify-hook.js', import.meta.url).pathname;

function buildCleanNotifyEnv(overrides: Record<string, string> = {}): NodeJS.ProcessEnv {
  return {
    ...process.env,
    OMX_TEAM_WORKER: '',
    OMX_TEAM_INTERNAL_WORKER: '',
    OMX_TEAM_STATE_ROOT: '',
    OMX_TEAM_LEADER_CWD: '',
    OMX_MODEL_INSTRUCTIONS_FILE: '',
    OMX_ROOT: '',
    OMX_STATE_ROOT: '',
    OMX_SOURCE_CWD: '',
    OMX_STARTUP_CWD: '',
    TMUX: '',
    TMUX_PANE: '',
    ...overrides,
  };
}

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(predicate: () => Promise<boolean>, timeoutMs = 4000, stepMs = 25): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await sleep(stepMs);
  }
  throw new Error(`waitFor timed out after ${timeoutMs}ms`);
}

function isPidAlive(pid: number | undefined): boolean {
  if (!pid || !Number.isFinite(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function waitForExit(child: ReturnType<typeof spawn>, timeoutMs = 4000): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  await Promise.race([
    once(child, 'exit'),
    sleep(timeoutMs).then(() => {
      throw new Error(`process ${child.pid ?? 'unknown'} did not exit within ${timeoutMs}ms`);
    }),
  ]);
}

async function readJsonLines(path: string): Promise<Array<Record<string, unknown>>> {
  const content = await readFile(path, 'utf-8').catch(() => '');
  return content
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

async function backdateTree(path: string, time: Date): Promise<void> {
  for (const entry of await readdir(path, { withFileTypes: true })) {
    const child = join(path, entry.name);
    if (entry.isDirectory()) await backdateTree(child, time);
    await utimes(child, time, time);
  }
  await utimes(path, time, time);
}

describe('notify-fallback watcher delivery compaction', () => {
  it('does not rescan the delivery store on repeated idle cycles', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-fallback-compaction-idle-'));
    const tempHome = await mkdtemp(join(tmpdir(), 'omx-fallback-compaction-idle-home-'));
    const externalStore = await mkdtemp(join(tmpdir(), 'omx-fallback-compaction-external-'));
    const watcherStatePath = join(wd, '.omx', 'state', 'notify-fallback-state.json');
    const logPath = join(wd, '.omx', 'logs', `notify-fallback-${new Date().toISOString().split('T')[0]}.jsonl`);
    let child: ReturnType<typeof spawn> | undefined;

    try {
      await mkdir(join(wd, '.omx', 'logs'), { recursive: true });
      await mkdir(join(wd, '.omx', 'state'), { recursive: true });
      await symlink(externalStore, join(wd, '.omx', 'state', 'notify-fallback-delivery-v1'), 'dir');

      child = spawn(
        process.execPath,
        [
          watcherScript,
          '--cwd',
          wd,
          '--notify-script',
          notifyHook,
          '--poll-ms',
          '50',
          '--idle-max-poll-ms',
          '50',
          '--parent-pid',
          String(process.pid),
          '--max-lifetime-ms',
          '5000',
        ],
        {
          cwd: wd,
          stdio: 'ignore',
          env: buildCleanNotifyEnv({ HOME: tempHome }),
        },
      );

      await waitFor(async () => {
        try {
          const watcherState = JSON.parse(await readFile(watcherStatePath, 'utf-8'));
          return (watcherState.adaptive_poll?.idle_streak ?? 0) >= 4;
        } catch {
          return false;
        }
      }, 4000, 25);

      const entries = await readJsonLines(logPath);
      const compactionSkips = entries.filter((entry) => (
        entry.type === 'fallback_notify_claim' && entry.reason === 'compaction_io_skip'
      ));
      assert.equal(compactionSkips.length, 1);
    } finally {
      if (child && isPidAlive(child.pid)) {
        child.kill('SIGTERM');
        await waitForExit(child, 4000).catch(() => {});
      }
      await rm(wd, { recursive: true, force: true });
      await rm(tempHome, { recursive: true, force: true });
      await rm(externalStore, { recursive: true, force: true });
    }
  });

  it('compacts expired records at watcher start while preserving live duplicate suppression', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-fallback-compaction-start-'));
    const tempHome = await mkdtemp(join(tmpdir(), 'omx-fallback-compaction-start-home-'));
    const stateDir = join(wd, '.omx', 'state');
    const sid = randomUUID();
    const oldNow = Date.now() - NOTIFY_FALLBACK_RETENTION_MS - 60_000;
    const freshNow = Date.now();

    try {
      await mkdir(join(wd, '.omx', 'logs'), { recursive: true });
      await mkdir(stateDir, { recursive: true });

      let expiredSpawns = 0;
      const expiredOptions = {
        stateDir,
        threadId: `thread-expired-${sid}`,
        turnId: 'turn-expired',
        eventTimestampMs: oldNow,
        rolloutPath: '/rollout-expired.jsonl',
        watcherMode: 'persistent' as const,
        deadlineAtMs: oldNow + 100_000,
        now: () => oldNow,
        spawnHook: async () => {
          expiredSpawns += 1;
          return { spawned: true, childPid: 100 + expiredSpawns, status: 0, signal: null };
        },
      };
      assert.equal((await deliverNotifyFallback(expiredOptions)).kind, 'acquired_effect');

      let freshSpawns = 0;
      const freshOptions = {
        stateDir,
        threadId: `thread-fresh-${sid}`,
        turnId: 'turn-fresh',
        eventTimestampMs: freshNow,
        rolloutPath: '/rollout-fresh.jsonl',
        watcherMode: 'persistent' as const,
        deadlineAtMs: freshNow + 100_000,
        now: () => freshNow,
        spawnHook: async () => {
          freshSpawns += 1;
          return { spawned: true, childPid: 200 + freshSpawns, status: 0, signal: null };
        },
      };
      assert.equal((await deliverNotifyFallback(freshOptions)).kind, 'acquired_effect');
      assert.equal(expiredSpawns, 1);
      assert.equal(freshSpawns, 1);

      await backdateTree(join(stateDir, 'notify-fallback-delivery-v1'), new Date(oldNow));

      const result = spawnSync(
        process.execPath,
        [watcherScript, '--once', '--cwd', wd, '--notify-script', notifyHook, '--poll-ms', '50'],
        { encoding: 'utf-8', env: buildCleanNotifyEnv({ HOME: tempHome }) },
      );
      assert.equal(result.status, 0, result.stderr || result.stdout);

      let expiredRetrySpawns = 0;
      const expiredRetry = await deliverNotifyFallback({
        ...expiredOptions,
        eventTimestampMs: Date.now(),
        deadlineAtMs: Date.now() + 100_000,
        now: () => Date.now(),
        spawnHook: async () => {
          expiredRetrySpawns += 1;
          return { spawned: true, childPid: 300 + expiredRetrySpawns, status: 0, signal: null };
        },
      });
      assert.equal(expiredRetry.kind, 'acquired_effect');
      assert.equal(expiredRetrySpawns, 1);

      let duplicateSpawns = 0;
      const duplicate = await deliverNotifyFallback({
        ...freshOptions,
        eventTimestampMs: Date.now(),
        deadlineAtMs: Date.now() + 100_000,
        now: () => Date.now(),
        spawnHook: async () => {
          duplicateSpawns += 1;
          return { spawned: true, childPid: 400 + duplicateSpawns, status: 0, signal: null };
        },
      });
      assert.equal(duplicate.kind, 'terminal_delivered');
      assert.equal(duplicateSpawns, 0);
    } finally {
      await rm(wd, { recursive: true, force: true });
      await rm(tempHome, { recursive: true, force: true });
    }
  });
});
