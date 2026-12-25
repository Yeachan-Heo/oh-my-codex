import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';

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
    OMX_SESSION_ID: '',
    CODEX_SESSION_ID: '',
    TMUX: '',
    TMUX_PANE: '',
    ...overrides,
  };
}

async function writeJson(path: string, value: unknown): Promise<void> {
  await mkdir(join(path, '..'), { recursive: true });
  await writeFile(path, JSON.stringify(value, null, 2));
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
  const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()));
  const timedOut = await Promise.race([
    exited.then(() => false),
    sleep(timeoutMs).then(() => true),
  ]);
  if (timedOut) throw new Error(`process ${child.pid ?? 'unknown'} did not exit within ${timeoutMs}ms`);
}

describe('notify-fallback watcher terminal dispatch requests', () => {
  it('stays idle and skips drain-tick logs for teams with only terminal requests', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-fallback-terminal-dispatch-'));
    const tempHome = await mkdtemp(join(tmpdir(), 'omx-fallback-terminal-dispatch-home-'));
    const stateDir = join(wd, '.omx', 'state');
    const teamDir = join(stateDir, 'team', 'done');
    const watcherStatePath = join(stateDir, 'notify-fallback-state.json');
    const logPath = join(wd, '.omx', 'logs', `notify-fallback-${new Date().toISOString().split('T')[0]}.jsonl`);
    let child: ReturnType<typeof spawn> | undefined;

    try {
      await mkdir(join(teamDir, 'dispatch'), { recursive: true });
      await mkdir(join(wd, '.omx', 'logs'), { recursive: true });
      await writeJson(join(teamDir, 'config.json'), { tmux_session: 'done:0' });
      await writeJson(join(teamDir, 'dispatch', 'requests.json'), [
        {
          request_id: 'req-done',
          kind: 'mailbox',
          team_name: 'done',
          trigger_message: 'check mailbox',
          to_worker: 'worker-1',
          status: 'delivered',
          message_id: 'msg-done',
          transport_preference: 'hook_preferred_with_fallback',
          fallback_allowed: true,
          attempt_count: 1,
          created_at: '2026-01-01T00:00:00.000Z',
          updated_at: '2026-01-01T00:00:00.000Z',
        },
      ]);

      child = spawn(
        process.execPath,
        [
          watcherScript,
          '--cwd', wd,
          '--notify-script', notifyHook,
          '--poll-ms', '50',
          '--idle-max-poll-ms', '200',
          '--parent-pid', String(process.pid),
          '--max-lifetime-ms', '10000',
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
          return watcherState.adaptive_poll?.current_ms === 200
            && (watcherState.adaptive_poll?.idle_streak ?? 0) >= 3;
        } catch {
          return false;
        }
      });

      const watcherState = JSON.parse(await readFile(watcherStatePath, 'utf-8'));
      assert.equal(
        watcherState.dispatch_drain?.last_result?.skipped,
        1,
        'terminal dispatch requests should still be counted as skipped in watcher state',
      );

      const logEntries = (await readFile(logPath, 'utf-8'))
        .trim()
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line));
      const drainEvents = logEntries.filter((entry: { type?: string }) => entry.type === 'dispatch_drain_tick');
      assert.equal(
        drainEvents.length,
        0,
        'terminal dispatch requests must not emit a dispatch_drain_tick log on every idle cycle',
      );
    } finally {
      if (child && isPidAlive(child.pid)) {
        child.kill('SIGTERM');
        await waitForExit(child, 4000).catch(() => {});
      }
      await rm(wd, { recursive: true, force: true });
      await rm(tempHome, { recursive: true, force: true });
    }
  });
});
