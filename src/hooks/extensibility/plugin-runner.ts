import { readFileSync, rmSync, writeSync } from 'fs';
import { basename, dirname } from 'path';
import { pathToFileURL } from 'url';
import { createHookPluginSdk } from './sdk.js';
import { readStdin } from './plugin-runner-stdin.js';
import type { HookEventEnvelope, HookPluginModule } from './types.js';

interface RunnerRequest {
  cwd: string;
  pluginId?: string;
  pluginPath: string;
  event: HookEventEnvelope;
  sideEffectsEnabled?: boolean;
  stateRoot?: string;
}

interface RunnerResult {
  ok: boolean;
  plugin: string;
  reason: string;
  error?: string;
}

const RESULT_PREFIX = '__OMX_PLUGIN_RESULT__ ';

function emitResult(result: RunnerResult): void {
  writeSync(process.stdout.fd, `${RESULT_PREFIX}${JSON.stringify(result)}\n`);
}

function finish(result: RunnerResult, exitCode: number): void {
  process.exitCode = exitCode;
  emitResult(result);
  process.exit(exitCode);
}

// The runner leads its own process group. If the caller is SIGKILLed (e.g. Codex
// kills the hook's group on timeout) the runner is reparented: take the group down.
function exitWithCaller(): void {
  if (process.platform === 'win32') return;
  const callerPid = process.ppid;
  setInterval(() => {
    if (process.ppid !== callerPid) process.kill(-process.pid, 'SIGKILL');
  }, 500).unref();
}

async function main(): Promise<void> {
  exitWithCaller();
  // The dispatcher passes the request as a file; stdin is the fallback.
  const requestPath = process.argv[2];
  const raw = requestPath ? readFileSync(requestPath, 'utf-8').trim() : await readStdin();
  // The request carries prompt payloads: delete it now so an interrupted caller cannot leak it.
  if (requestPath) rmSync(dirname(requestPath), { recursive: true, force: true });
  if (!raw) {
    finish({ ok: false, plugin: 'unknown', reason: 'empty_request' }, 1);
    return;
  }

  let request: RunnerRequest;
  try {
    request = JSON.parse(raw) as RunnerRequest;
  } catch {
    finish({ ok: false, plugin: 'unknown', reason: 'invalid_json' }, 1);
    return;
  }

  const pluginId = (request.pluginId || basename(request.pluginPath || 'unknown')).trim() || 'unknown';

  try {
    const moduleUrl = `${pathToFileURL(request.pluginPath).href}?t=${Date.now()}`;
    const loaded = await import(moduleUrl) as HookPluginModule;
    if (typeof loaded.onHookEvent !== 'function') {
      finish({ ok: false, plugin: pluginId, reason: 'invalid_export' }, 1);
      return;
    }

    const sdk = createHookPluginSdk({
      cwd: request.cwd,
      pluginName: pluginId,
      event: request.event,
      sideEffectsEnabled: request.sideEffectsEnabled !== false,
      stateRoot: request.stateRoot,
    });

    await Promise.resolve(loaded.onHookEvent(request.event, sdk));
    finish({ ok: true, plugin: pluginId, reason: 'ok' }, 0);
  } catch (error) {
    finish({
      ok: false,
      plugin: pluginId,
      reason: 'runner_error',
      error: error instanceof Error ? error.message : String(error),
    }, 1);
  }
}

await main().catch((error) => {
  finish({
    ok: false,
    plugin: 'unknown',
    reason: 'runner_error',
    error: error instanceof Error ? error.message : String(error),
  }, 1);
});
