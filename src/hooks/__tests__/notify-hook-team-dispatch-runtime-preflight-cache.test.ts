import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  enqueueDispatchRequest,
  initTeamState,
  sendDirectMessage,
} from '../../team/state.js';

async function writeFakeRuntime(path: string, logPath: string, capabilities: string[]): Promise<void> {
  await writeFile(path, `#!/usr/bin/env node
const fs = require('fs');
fs.appendFileSync(${JSON.stringify(logPath)}, process.argv.slice(2).join(' ') + '\\n');
if (process.argv[2] === 'schema') {
  process.stdout.write(JSON.stringify({
    schema_version: 1,
    capabilities: ${JSON.stringify(capabilities)},
    commands: [
      'acquire-authority', 'renew-authority', 'queue-dispatch',
      'mark-notified', 'mark-delivered', 'mark-failed', 'remove-dispatch-records',
      'request-replay', 'capture-snapshot',
    ],
  }) + '\\n');
  process.exit(0);
}
process.exit(0);
`);
  await chmod(path, 0o755);
}

describe('notify-hook team dispatch runtime preflight caching', () => {
  it('reuses a successful runtime compatibility preflight across repeated deferred dispatch ticks', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-hook-team-dispatch-runtime-preflight-'));
    const previousRuntimeBinary = process.env.OMX_RUNTIME_BINARY;
    const previousRuntimeBridge = process.env.OMX_RUNTIME_BRIDGE;
    try {
      process.env.OMX_RUNTIME_BRIDGE = '0';
      await initTeamState('alpha', 'task', 'executor', 1, cwd);
      const msg = await sendDirectMessage('alpha', 'worker-1', 'leader-fixed', 'hello leader', cwd);
      await enqueueDispatchRequest('alpha', {
        kind: 'mailbox',
        to_worker: 'leader-fixed',
        message_id: msg.message_id,
        trigger_message: 'check leader mailbox',
      }, cwd);

      const runtimePath = join(cwd, 'omx-runtime');
      const runtimeLogPath = join(cwd, 'runtime.log');
      await writeFakeRuntime(runtimePath, runtimeLogPath, ['team-mailbox-scope-v1']);
      process.env.OMX_RUNTIME_BINARY = runtimePath;
      process.env.OMX_RUNTIME_BRIDGE = '1';

      const modulePath = new URL('../../../dist/scripts/notify-hook/team-dispatch.js', import.meta.url).pathname;
      const mod = await import(pathToFileURL(modulePath).href);
      const drain = () => mod.drainPendingTeamDispatch({
        cwd,
        maxPerTick: 5,
        injector: async () => ({ ok: true, reason: 'injected_for_test' }),
      });

      await drain();
      await drain();
      await drain();

      const calls = (await readFile(runtimeLogPath, 'utf-8'))
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean);
      const schemaProbes = calls.filter((line) => line === 'schema --json');
      assert.equal(
        schemaProbes.length,
        1,
        `repeated deferred dispatch ticks should probe runtime schema once per process; got ${schemaProbes.length} calls: ${JSON.stringify(calls)}`,
      );
    } finally {
      if (previousRuntimeBinary === undefined) delete process.env.OMX_RUNTIME_BINARY;
      else process.env.OMX_RUNTIME_BINARY = previousRuntimeBinary;
      if (previousRuntimeBridge === undefined) delete process.env.OMX_RUNTIME_BRIDGE;
      else process.env.OMX_RUNTIME_BRIDGE = previousRuntimeBridge;
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('revalidates runtime compatibility after the binary changes', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-hook-team-dispatch-runtime-preflight-swap-'));
    const previousRuntimeBinary = process.env.OMX_RUNTIME_BINARY;
    const previousRuntimeBridge = process.env.OMX_RUNTIME_BRIDGE;
    try {
      process.env.OMX_RUNTIME_BRIDGE = '0';
      await initTeamState('alpha', 'task', 'executor', 1, cwd);
      const msg = await sendDirectMessage('alpha', 'worker-1', 'leader-fixed', 'hello leader', cwd);
      await enqueueDispatchRequest('alpha', {
        kind: 'mailbox',
        to_worker: 'leader-fixed',
        message_id: msg.message_id,
        trigger_message: 'check leader mailbox',
      }, cwd);

      const runtimePath = join(cwd, 'omx-runtime');
      const runtimeLogPath = join(cwd, 'runtime.log');
      await writeFakeRuntime(runtimePath, runtimeLogPath, ['team-mailbox-scope-v1']);
      process.env.OMX_RUNTIME_BINARY = runtimePath;
      process.env.OMX_RUNTIME_BRIDGE = '1';

      const modulePath = new URL('../../../dist/scripts/notify-hook/team-dispatch.js', import.meta.url).pathname;
      const mod = await import(pathToFileURL(modulePath).href);
      const drain = () => mod.drainPendingTeamDispatch({
        cwd,
        maxPerTick: 5,
        injector: async () => ({ ok: true, reason: 'injected_for_test' }),
      });

      await drain();
      await writeFakeRuntime(runtimePath, runtimeLogPath, []);
      await assert.rejects(drain, /team-mailbox-scope-v1/);
    } finally {
      if (previousRuntimeBinary === undefined) delete process.env.OMX_RUNTIME_BINARY;
      else process.env.OMX_RUNTIME_BINARY = previousRuntimeBinary;
      if (previousRuntimeBridge === undefined) delete process.env.OMX_RUNTIME_BRIDGE;
      else process.env.OMX_RUNTIME_BRIDGE = previousRuntimeBridge;
      await rm(cwd, { recursive: true, force: true });
    }
  });
});
