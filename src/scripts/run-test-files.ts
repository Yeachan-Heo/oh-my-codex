import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const DEFAULT_TEST_TIMEOUT_MS = 0;
const DEFAULT_RUNNER_TIMEOUT_MS = 30 * 60 * 1_000;
const DEFAULT_CI_TEST_CONCURRENCY = 1;
const DEFAULT_LOCAL_TEST_CONCURRENCY = 1;
const PRESERVED_TEST_ENV_KEYS = new Set([
  'OMX_EXPLORE_BIN',
  'OMX_RUNTIME_BINARY',
  'OMX_NODE_TEST_CONCURRENCY',
  'OMX_NODE_TEST_FORCE_EXIT',
  'OMX_NODE_TEST_PRESERVE_HOME',
  'OMX_NODE_TEST_PRESERVE_RUNTIME_ENV',
  'OMX_NODE_TEST_RUNNER_TIMEOUT_MS',
  'OMX_NODE_TEST_TIMEOUT_MS',
]);

type TestRunResult = {
  status: number | null;
  signal: NodeJS.Signals | null;
  errorMessage?: string;
  timedOut: boolean;
  abnormal: boolean;
};

function parseBooleanEnv(value: string | undefined): boolean {
  if (!value) return false;
  const normalized = value.trim().toLowerCase();
  return normalized === '1' || normalized === 'true' || normalized === 'yes' || normalized === 'on';
}

function collectTests(path: string, out: string[]): void {
  let stats;
  try {
    stats = statSync(path);
  } catch {
    return;
  }

  if (stats.isDirectory()) {
    for (const entry of readdirSync(path)) {
      collectTests(join(path, entry), out);
    }
    return;
  }

  if (stats.isFile() && path.endsWith('.test.js')) {
    out.push(path);
  }
}

function parseTimeoutMs(value: string | undefined, defaultTimeoutMs: number): number {
  if (!value) return defaultTimeoutMs;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) return defaultTimeoutMs;
  return Math.floor(parsed);
}

function isWindows(): boolean {
  return process.platform === 'win32';
}

function parseTestConcurrency(env: NodeJS.ProcessEnv): number | undefined {
  const rawValue = env.OMX_NODE_TEST_CONCURRENCY;
  if (rawValue) {
    const parsed = Number(rawValue);
    if (Number.isFinite(parsed) && parsed >= 1) return Math.floor(parsed);
    return undefined;
  }

  return env.CI === 'true' || env.GITHUB_ACTIONS === 'true'
    ? DEFAULT_CI_TEST_CONCURRENCY
    : DEFAULT_LOCAL_TEST_CONCURRENCY;
}

function shouldScrubRuntimeEnvKey(key: string): boolean {
  if (PRESERVED_TEST_ENV_KEYS.has(key)) return false;
  return (
    key.startsWith('OMX_') ||
    key.startsWith('OMXBOX_') ||
    key.startsWith('GJC_') ||
    key.startsWith('CODEX_') ||
    key === 'USE_OMX_EXPLORE_CMD' ||
    key === 'SESSION_ID' ||
    key === 'TMUX' ||
    key === 'TMUX_PANE'
  );
}

function buildChildEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const childEnv = { ...env };
  delete childEnv.NODE_TEST_CONTEXT;
  if (!parseBooleanEnv(env.OMX_NODE_TEST_PRESERVE_RUNTIME_ENV)) {
    for (const key of Object.keys(childEnv)) {
      if (shouldScrubRuntimeEnvKey(key)) {
        delete childEnv[key];
      }
    }
  }
  childEnv.OMX_TEST_RELAX_TMUX_TIMEOUT = '1';
  return childEnv;
}

const roots = process.argv.slice(2);
const targets = roots.length > 0 ? roots : ['dist'];
const files: string[] = [];
for (const target of targets) {
  collectTests(resolve(target), files);
}

files.sort();

if (files.length === 0) {
  console.error(`No test files found under: ${targets.join(', ')}`);
  process.exit(1);
}

const testTimeoutMs = parseTimeoutMs(process.env.OMX_NODE_TEST_TIMEOUT_MS, DEFAULT_TEST_TIMEOUT_MS);
const runnerTimeoutMs = parseTimeoutMs(process.env.OMX_NODE_TEST_RUNNER_TIMEOUT_MS, DEFAULT_RUNNER_TIMEOUT_MS);
const testConcurrency = parseTestConcurrency(process.env);
const forceExit = parseBooleanEnv(process.env.OMX_NODE_TEST_FORCE_EXIT);
const preserveHome = parseBooleanEnv(process.env.OMX_NODE_TEST_PRESERVE_HOME);
const sharedTestArgs = ['--test'];
if (testTimeoutMs > 0) {
  sharedTestArgs.push(`--test-timeout=${testTimeoutMs}`);
}
if (testConcurrency) {
  sharedTestArgs.push(`--test-concurrency=${testConcurrency}`);
}
if (forceExit) {
  sharedTestArgs.push('--test-force-exit', '--test-reporter=tap');
}

console.error(
  `[run-test-files] running ${files.length} test file(s) from ${targets.join(', ')}${
    testTimeoutMs > 0 ? ` with per-test timeout ${testTimeoutMs}ms` : ' with per-test timeout disabled'
  }${testConcurrency ? `, test concurrency ${testConcurrency}` : ', default test concurrency'}${
    forceExit ? ', force exit enabled' : ', force exit disabled'
  }${runnerTimeoutMs > 0 ? `, and runner timeout ${runnerTimeoutMs}ms` : ', and runner timeout disabled'}, with per-file process isolation and ${preserveHome ? 'caller home preserved' : 'isolated homes'}`,
);

const childEnv = buildChildEnv(process.env);

function reportAbnormalExit(file: string, signal: NodeJS.Signals | null, errorMessage?: string): void {
  if (errorMessage) {
    console.error(`[run-test-files] node --test error for ${file}: ${errorMessage}`);
  }
  console.error(
    `[run-test-files] node --test did not exit normally for ${file}${signal ? ` (signal: ${signal})` : ''}. `
      + `Roots: ${targets.join(', ')}. Test files: ${files.length}. `
      + `Per-test timeout: ${testTimeoutMs > 0 ? `${testTimeoutMs}ms` : 'disabled'}. `
      + `Test concurrency: ${testConcurrency ?? 'default'}. `
      + `Force exit: ${forceExit ? 'enabled' : 'disabled'}. `
      + `Runner timeout: ${runnerTimeoutMs > 0 ? `${runnerTimeoutMs}ms` : 'disabled'}.`,
  );
}

function signalChild(child: ChildProcess, signal: NodeJS.Signals): void {
  try {
    if (!isWindows() && child.pid) {
      process.kill(-child.pid, signal);
    } else {
      child.kill(signal);
    }
  } catch {
    try {
      child.kill(signal);
    } catch {
      // Ignore kill races. The child might have exited between detection and termination.
    }
  }
}

function terminateChild(child: ChildProcess): void {
  signalChild(child, 'SIGTERM');
  signalChild(child, 'SIGKILL');
  child.stdout?.destroy();
  child.stderr?.destroy();
}

function runFileWithForceExit(file: string, env: NodeJS.ProcessEnv): Promise<TestRunResult> {
  return new Promise((resolveRun) => {
    let childError: Error | undefined;
    let timedOut = false;

    const child = spawn(process.execPath, [...sharedTestArgs, file], {
      stdio: ['ignore', 'pipe', 'pipe'],
      env,
      detached: !isWindows(),
    });
    child.stdout?.pipe(process.stdout, { end: false });
    child.stderr?.pipe(process.stderr, { end: false });

    child.once('error', (error) => {
      childError = error;
      terminateChild(child);
    });

    const runnerTimer = runnerTimeoutMs > 0 ? setTimeout(() => {
      timedOut = true;
      terminateChild(child);
    }, runnerTimeoutMs) : undefined;

    child.once('exit', (status) => {
      // A slow log consumer can delay stdio close after Node finishes executing.
      clearTimeout(runnerTimer);
      if (status === null && !timedOut) terminateChild(child);
    });

    // Wait for Node's result and its stdio to close before removing the test home.
    child.once('close', (status, signal) => {
      clearTimeout(runnerTimer);
      const abnormal = !timedOut && (status === null || childError !== undefined);
      if (timedOut || abnormal) {
        const errorMessage = timedOut ? `runner timeout ${runnerTimeoutMs}ms elapsed` : childError?.message;
        reportAbnormalExit(file, signal, errorMessage);
      }
      resolveRun({ status: timedOut || abnormal ? 1 : status, signal, timedOut, abnormal });
    });
  });
}

function runFileSync(file: string, env: NodeJS.ProcessEnv): TestRunResult {
  const result = spawnSync(process.execPath, [...sharedTestArgs, file], {
    stdio: 'inherit',
    env,
    timeout: runnerTimeoutMs > 0 ? runnerTimeoutMs : undefined,
    killSignal: 'SIGTERM',
  });

  const timedOut = (result.error as NodeJS.ErrnoException | undefined)?.code === 'ETIMEDOUT';
  if (result.status !== 0 && (result.error || typeof result.status !== 'number')) {
    reportAbnormalExit(file, result.signal, result.error?.message);
  }

  return {
    status: result.status,
    signal: result.signal,
    errorMessage: result.error?.message,
    timedOut,
    abnormal: Boolean(result.error || typeof result.status !== 'number'),
  };
}

async function main(): Promise<void> {
  const failedFiles: string[] = [];
  let abnormalExit = false;
  let runnerTimedOut = false;

  for (const file of files) {
    // Runtime env scrubbing does not isolate personal config or plugin caches.
    // Keep tool paths and temporary-directory settings, but start each file with
    // an empty home unless the caller explicitly opts into home diagnostics.
    const home = preserveHome ? undefined : mkdtempSync(join(tmpdir(), 'omx-node-test-home-'));
    const env = home ? { ...childEnv, HOME: home, USERPROFILE: home } : childEnv;
    let result: TestRunResult;
    try {
      result = forceExit ? await runFileWithForceExit(file, env) : runFileSync(file, env);
    } finally {
      if (home) rmSync(home, { recursive: true, force: true });
    }

    if (result.status === 0) {
      continue;
    }

    failedFiles.push(file);
    abnormalExit = abnormalExit || result.abnormal;
    runnerTimedOut = runnerTimedOut || result.timedOut;
  }

  if (failedFiles.length > 0 || runnerTimedOut) {
    const failureSummary = failedFiles.length === 0 && runnerTimedOut
      ? `runner timed out with 0 of ${files.length} test file(s) failed`
      : `${failedFiles.length} of ${files.length} test file(s) failed${abnormalExit ? ' or timed out' : ''}${runnerTimedOut ? '; runner timed out' : ''}`;
    console.error(
      `[run-test-files] ${failureSummary}:`,
    );
    for (const file of failedFiles) {
      console.error(`[run-test-files]   ${file}`);
    }
    // Let the forwarded test output flush before the wrapper exits.
    process.exitCode = 1;
  }
}

await main();
