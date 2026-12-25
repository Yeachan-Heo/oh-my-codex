import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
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

describe('notify-fallback watcher auto-nudge steady state', () => {
  it('reads persisted auto-nudge state once for an unchanged stalled HUD turn', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-fallback-auto-nudge-steady-'));
    const tempHome = await mkdtemp(join(tmpdir(), 'omx-fallback-auto-nudge-steady-home-'));
    const stateDir = join(wd, '.omx', 'state');
    const readLog = join(wd, 'reads.log');
    const preloadPath = join(wd, 'read-preload.mjs');
    const watcherStatePath = join(stateDir, 'notify-fallback-state.json');
    let child: ReturnType<typeof spawn> | undefined;

    try {
      await mkdir(join(wd, '.omx', 'logs'), { recursive: true });
      await mkdir(stateDir, { recursive: true });
      await writeFile(preloadPath, [
        "import { appendFileSync } from 'node:fs';",
        "import fsp from 'node:fs/promises';",
        "import { syncBuiltinESMExports } from 'node:module';",
        "const logPath = process.env.OMX_TEST_READ_LOG || '';",
        "const original = fsp.readFile;",
        "fsp.readFile = function patchedReadFile(path, ...args) {",
        '  if (logPath) appendFileSync(logPath, `${String(path)}\\n`);',
        '  return original.call(this, path, ...args);',
        '};',
        'syncBuiltinESMExports();',
        '',
      ].join('\n'));

      const lastTurnAt = new Date(Date.now() - 10_000).toISOString();
      await writeJson(join(stateDir, 'hud-state.json'), {
        last_turn_at: lastTurnAt,
        turn_count: 1,
        last_agent_output: 'hello',
      });
      await writeJson(join(stateDir, 'auto-nudge-state.json'), {
        nudgeCount: 1,
        lastNudgeAt: lastTurnAt,
        lastSignature: `hud:1|${lastTurnAt}|hello`,
        lastSemanticSignature: 'hello',
      });

      const priorNodeOptions = process.env.NODE_OPTIONS?.trim();
      child = spawn(
        process.execPath,
        [
          watcherScript,
          '--cwd', wd,
          '--notify-script', notifyHook,
          '--poll-ms', '50',
          '--idle-max-poll-ms', '50',
          '--parent-pid', String(process.pid),
          '--max-lifetime-ms', '10000',
        ],
        {
          cwd: wd,
          stdio: 'ignore',
          env: buildCleanNotifyEnv({
            HOME: tempHome,
            NODE_OPTIONS: `${priorNodeOptions ? `${priorNodeOptions} ` : ''}--import=${pathToFileURL(preloadPath).href}`,
            OMX_TEST_READ_LOG: readLog,
          }),
        },
      );

      await waitFor(async () => {
        try {
          const watcherState = JSON.parse(await readFile(watcherStatePath, 'utf-8'));
          return (watcherState.adaptive_poll?.idle_streak ?? 0) >= 5;
        } catch {
          return false;
        }
      });

      const watcherState = JSON.parse(await readFile(watcherStatePath, 'utf-8'));
      assert.equal(watcherState.fallback_auto_nudge?.last_reason, 'already_nudged_for_signature');
      assert.equal(watcherState.fallback_auto_nudge?.last_nudged_signature, `hud:1|${lastTurnAt}|hello`);

      const reads = (await readFile(readLog, 'utf-8')).split('\n').filter(Boolean);
      const autoNudgeReadSuffix = join('state', 'auto-nudge-state.json');
      const autoNudgeReads = reads.filter((path) => path.endsWith(autoNudgeReadSuffix));
      assert.ok(
        autoNudgeReads.length <= 1,
        `unchanged stalled turn should not re-read auto-nudge state every idle cycle; got ${autoNudgeReads.length} reads`,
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
