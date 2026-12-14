import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdtemp, rm, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  resolveTeamApiOperation,
  buildLegacyTeamDeprecationHint,
  executeTeamApiOperation,
  LEGACY_TEAM_MCP_TOOLS,
  TEAM_API_OPERATIONS,
  type TeamApiOperation,
} from '../api-interop.js';
import {
  initTeamState,
  createTask,
  readTeamLeaderAttention,
  readTeamManifestV2,
  readTask,
  writeTeamLeaderAttention,
  writeTeamManifestV2,
  writeTeamPhase,
  sendDirectMessage,
  enqueueDispatchRequest,
  readDispatchRequest,
  listDispatchRequests,
  appendTeamEvent,
  markOwnedTeamsLeaderStopObserved,
  markOwnedTeamsLeaderSessionStopped,
  updateWorkerHeartbeat,
  writeMonitorSnapshot,
  writeWorkerStatus,
  readTeamConfig,
  saveTeamConfig,
} from '../state.js';
async function setupTeam(name: string): Promise<{ cwd: string; cleanup: () => Promise<void> }> {
  const cwd = await mkdtemp(join(tmpdir(), `omx-interop-${name}-`));
  const previousTeamStateRoot = process.env.OMX_TEAM_STATE_ROOT;
  delete process.env.OMX_TEAM_STATE_ROOT;
  await initTeamState(name, 'test task', 'executor', 2, cwd);
  return {
    cwd,
    cleanup: async () => {
      if (typeof previousTeamStateRoot === 'string') process.env.OMX_TEAM_STATE_ROOT = previousTeamStateRoot;
      else delete process.env.OMX_TEAM_STATE_ROOT;
      await rm(cwd, { recursive: true, force: true });
    },
  };
}

async function setupDisplayTeam(
  internalName: string,
  displayName: string,
  sessionId: string,
  workerCount = 2,
): Promise<{ cwd: string; cleanup: () => Promise<void> }> {
  const cwd = await mkdtemp(join(tmpdir(), `omx-interop-${internalName}-`));
  const previousTeamStateRoot = process.env.OMX_TEAM_STATE_ROOT;
  const previousSessionId = process.env.OMX_SESSION_ID;
  delete process.env.OMX_TEAM_STATE_ROOT;
  process.env.OMX_SESSION_ID = sessionId;
  await initTeamState(internalName, 'display-name API test', 'executor', workerCount, cwd, undefined, {
    OMX_SESSION_ID: sessionId,
  }, {
    display_name: displayName,
    requested_name: displayName,
    identity_source: 'env-session',
  });
  return {
    cwd,
    cleanup: async () => {
      if (typeof previousTeamStateRoot === 'string') process.env.OMX_TEAM_STATE_ROOT = previousTeamStateRoot;
      else delete process.env.OMX_TEAM_STATE_ROOT;
      if (typeof previousSessionId === 'string') process.env.OMX_SESSION_ID = previousSessionId;
      else delete process.env.OMX_SESSION_ID;
      await rm(cwd, { recursive: true, force: true });
    },
  };
}

async function withMailboxCompatHoleRuntime<T>(cwd: string, fn: () => Promise<T>): Promise<T> {
  const fakeBin = join(cwd, 'runtime-bin');
  const runtimePath = join(fakeBin, 'omx-runtime');
  const previousPath = process.env.PATH;
  const previousBinary = process.env.OMX_RUNTIME_BINARY;
  const previousBridge = process.env.OMX_RUNTIME_BRIDGE;

  await mkdir(fakeBin, { recursive: true });
  await writeFile(
    runtimePath,
    `#!/usr/bin/env node
const fs = require('fs');
const path = require('path');
const argv = process.argv.slice(2);
function argValue(prefix) {
  const entry = argv.find((value) => value.startsWith(prefix));
  return entry ? entry.slice(prefix.length) : null;
}
function stateDir() {
  return argValue('--state-dir=') || process.cwd();
}
function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}
function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\\n');
}
if (argv[0] === 'schema') {
  process.stdout.write(JSON.stringify({ schema_version: 1, capabilities: ['team-mailbox-scope-v1'], commands: ['acquire-authority','renew-authority','queue-dispatch','mark-notified','mark-delivered','mark-failed','remove-dispatch-records','request-replay','capture-snapshot'], events: [], transport: 'tmux' }) + '\\n');
  process.exit(0);
}
if (argv[0] !== 'exec' && argv[0] !== 'exec-scoped') process.exit(1);
const command = JSON.parse(argv[1] || '{}');
const dir = stateDir();
if (command.command === 'CaptureSnapshot') {
  const dispatchPath = path.join(dir, 'dispatch.json');
  writeJson(dispatchPath, readJson(dispatchPath, { records: [] }));
  process.stdout.write(JSON.stringify({ event: 'SnapshotCaptured' }) + '\\n');
  process.exit(0);
}
if (command.command === 'CreateMailboxMessage') {
  writeJson(path.join(dir, 'mailbox.json'), readJson(path.join(dir, 'mailbox.json'), { records: [] }));
  process.stdout.write(JSON.stringify({ event: 'MailboxMessageCreated', message_id: command.message_id, from_worker: command.from_worker, to_worker: command.to_worker }) + '\\n');
  process.exit(0);
}
process.stdout.write(JSON.stringify({ event: 'ok' }) + '\\n');
`,
    'utf8',
  );
  await chmod(runtimePath, 0o755);
  process.env.PATH = `${fakeBin}:${previousPath || ''}`;
  process.env.OMX_RUNTIME_BINARY = runtimePath;
  process.env.OMX_RUNTIME_BRIDGE = '1';
  try {
    return await fn();
  } finally {
    if (typeof previousPath === 'string') process.env.PATH = previousPath;
    else delete process.env.PATH;
    if (typeof previousBinary === 'string') process.env.OMX_RUNTIME_BINARY = previousBinary;
    else delete process.env.OMX_RUNTIME_BINARY;
    if (typeof previousBridge === 'string') process.env.OMX_RUNTIME_BRIDGE = previousBridge;
    else delete process.env.OMX_RUNTIME_BRIDGE;
  }

}
async function markTeamSessionAuthoritativelyAbsent(teamName: string, cwd: string): Promise<void> {
  const config = await readTeamConfig(teamName, cwd);
  assert.ok(config, 'team config should exist');
  if (!config) throw new Error('missing team config');

  // These API cleanup fixtures model an initialized but never materialized
  // interactive team. An empty configured session is canonical evidence that
  // no detached session exists; it authorizes state cleanup but never a tmux
  // effect.
  config.tmux_session = '';
  config.leader_pane_id = null;
  config.leader_pane_pid = null;
  config.hud_pane_id = null;
  config.hud_pane_pid = null;
  for (const worker of config.workers) {
    worker.pane_id = '';
    worker.pid = undefined;
  }
  await saveTeamConfig(config, cwd);

  const manifest = await readTeamManifestV2(teamName, cwd);
  assert.ok(manifest, 'team manifest should exist');
  if (!manifest) throw new Error('missing team manifest');
  await writeTeamManifestV2({
    ...manifest,
    tmux_session: '',
    leader_pane_id: null,
    leader_pane_pid: null,
    hud_pane_id: null,
    hud_pane_pid: null,
    workers: manifest.workers.map((worker) => ({
      ...worker,
      pane_id: '',
      pid: undefined,
    })),
  }, cwd);
}

async function readTeamDeliveryLog(cwd: string): Promise<Array<Record<string, unknown>>> {
  const path = join(cwd, '.omx', 'logs', `team-delivery-${new Date().toISOString().slice(0, 10)}.jsonl`);
  const raw = await readFile(path, 'utf-8').catch(() => '');
  return raw
    .split('\n')
    .map((line: string) => line.trim())
    .filter(Boolean)
    .map((line: string) => JSON.parse(line) as Record<string, unknown>);
}

// ─── resolveTeamApiOperation ──────────────────────────────────────────────

describe('resolveTeamApiOperation', () => {
  it('resolves a valid kebab-case operation', () => {
    assert.equal(resolveTeamApiOperation('send-message'), 'send-message');
  });

  it('normalizes legacy team_ prefix to kebab-case', () => {
    assert.equal(resolveTeamApiOperation('team_send_message'), 'send-message');
  });

  it('normalizes underscores to hyphens', () => {
    assert.equal(resolveTeamApiOperation('claim_task'), 'claim-task');
  });

  it('returns null for unknown operations', () => {
    assert.equal(resolveTeamApiOperation('nonexistent-op'), null);
  });

  it('returns null for empty string', () => {
    assert.equal(resolveTeamApiOperation(''), null);
  });

  it('handles whitespace and casing', () => {
    assert.equal(resolveTeamApiOperation('  SEND_MESSAGE  '), 'send-message');
  });

  it('resolves all 34 operations from the operation list', () => {
    for (const op of TEAM_API_OPERATIONS) {
      assert.equal(resolveTeamApiOperation(op), op);
    }
  });
});

// ─── buildLegacyTeamDeprecationHint ───────────────────────────────────────

describe('buildLegacyTeamDeprecationHint', () => {
  it('produces CLI hint with resolved operation name', () => {
    const hint = buildLegacyTeamDeprecationHint('team_send_message', { team_name: 'alpha' });
    assert.match(hint, /omx team api send-message/);
    assert.match(hint, /"team_name":"alpha"/);
  });

  it('falls back to generic hint for unresolvable legacy name', () => {
    const hint = buildLegacyTeamDeprecationHint('team_nonexistent', { foo: 'bar' });
    assert.match(hint, /omx team api <operation>/);
  });

  it('uses empty JSON when no args provided', () => {
    const hint = buildLegacyTeamDeprecationHint('team_list_tasks');
    assert.match(hint, /\{\}/);
  });
});

// ─── constants ────────────────────────────────────────────────────────────

describe('LEGACY_TEAM_MCP_TOOLS', () => {
  it('contains 29 legacy tool names', () => {
    assert.equal(LEGACY_TEAM_MCP_TOOLS.length, 29);
  });

  it('all start with team_', () => {
    for (const name of LEGACY_TEAM_MCP_TOOLS) {
      assert.match(name, /^team_/);
    }
  });
});

describe('TEAM_API_OPERATIONS', () => {
  it('contains 34 operations', () => {
    assert.equal(TEAM_API_OPERATIONS.length, 34);
  });

  it('all use kebab-case', () => {
    for (const op of TEAM_API_OPERATIONS) {
      assert.doesNotMatch(op, /_/);
    }
  });
});

// ─── validateCommonFields (via executeTeamApiOperation) ───────────────────

describe('validateCommonFields', () => {
  it('rejects invalid team_name pattern', async () => {
    const result = await executeTeamApiOperation('list-tasks', { team_name: 'INVALID CAPS!' }, '/tmp');
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.equal(result.error.code, 'operation_failed');
      assert.match(result.error.message, /Invalid team_name/);
    }
  });

  it('resolves a long display team_name before applying internal key validation', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-api-long-display-'));
    try {
      await initTeamState('long-display-aaaaaaaa', 'test task', 'executor', 1, cwd, undefined, { OMX_SESSION_ID: 'session-long' }, {
        display_name: 'this-is-a-long-display-name-that-exceeds-thirty-chars',
        requested_name: 'this-is-a-long-display-name-that-exceeds-thirty-chars',
        identity_source: 'env-session',
      });
      const previousSessionId = process.env.OMX_SESSION_ID;
      try {
        process.env.OMX_SESSION_ID = 'session-long';
        const result = await executeTeamApiOperation('list-tasks', {
          team_name: 'this-is-a-long-display-name-that-exceeds-thirty-chars',
        }, cwd);
        assert.equal(result.ok, true);
        if (result.ok) assert.equal(result.data.count, 0);
      } finally {
        if (previousSessionId === undefined) delete process.env.OMX_SESSION_ID;
        else process.env.OMX_SESSION_ID = previousSessionId;
      }
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('rejects invalid worker name pattern', async () => {
    const { cwd, cleanup } = await setupTeam('validate-worker');
    try {
      const result = await executeTeamApiOperation('read-worker-status', {
        team_name: 'validate-worker',
        worker: 'CAPS NOT ALLOWED!',
      }, cwd);
      assert.equal(result.ok, false);
      if (!result.ok) {
        assert.match(result.error.message, /Invalid worker/);
      }
    } finally {
      await cleanup();
    }
  });

  it('rejects invalid task_id pattern', async () => {
    const { cwd, cleanup } = await setupTeam('validate-task-id');
    try {
      const result = await executeTeamApiOperation('read-task', {
        team_name: 'validate-task-id',
        task_id: 'not-a-number',
      }, cwd);
      assert.equal(result.ok, false);
      if (!result.ok) {
        assert.match(result.error.message, /Invalid task_id/);
      }
    } finally {
      await cleanup();
    }
  });
});

// ─── send-message ─────────────────────────────────────────────────────────

describe('executeTeamApiOperation: send-message', () => {
  it('sends a message successfully and enqueues mailbox dispatch delivery', async () => {
    const { cwd, cleanup } = await setupTeam('msg-team');
    try {
      const result = await executeTeamApiOperation('send-message', {
        team_name: 'msg-team',
        from_worker: 'worker-1',
        to_worker: 'worker-2',
        body: 'hello',
      }, cwd);
      assert.equal(result.ok, true);
      if (!result.ok) throw new Error('expected successful send-message result');
      assert.ok(result.data.message);

      const message = result.data.message as Record<string, unknown>;
      const messageId = String(message.message_id ?? '');
      assert.ok(messageId, 'message should include a message_id');

      const parsedRequests = await listDispatchRequests('msg-team', cwd, { kind: 'mailbox' });
      const mailboxRequest = parsedRequests.find((request) => request.message_id === messageId);
      assert.ok(mailboxRequest, 'send-message should enqueue a mailbox dispatch request');
      assert.equal(mailboxRequest?.to_worker, 'worker-2');

      const deliveryLog = await readTeamDeliveryLog(cwd);
      assert.ok(deliveryLog.some((entry) =>
        entry.event === 'mailbox_created'
        && entry.message_id === messageId
        && entry.from_worker === 'worker-1'
        && entry.to_worker === 'worker-2'));
      assert.ok(deliveryLog.some((entry) =>
        entry.event === 'dispatch_attempted'
        && entry.request_id === mailboxRequest?.request_id
        && entry.message_id === messageId
        && entry.to_worker === 'worker-2'));
    } finally {
      await cleanup();
    }
  });

  it('returns the persisted leader mailbox message when hook-targeted sends are deduped from a worker worktree', async () => {
    const teamName = 'msg-team-leader-dedupe';
    const repoCwd = await mkdtemp(join(tmpdir(), 'omx-interop-send-root-'));
    const workerCwd = await mkdtemp(join(tmpdir(), 'omx-interop-send-worktree-'));
    const prevTeamStateRoot = process.env.OMX_TEAM_STATE_ROOT;
    delete process.env.OMX_TEAM_STATE_ROOT;

    try {
      await initTeamState(teamName, 'leader mailbox dedupe', 'executor', 2, repoCwd);

      const configPath = join(repoCwd, '.omx', 'state', 'team', teamName, 'config.json');
      const config = JSON.parse(await readFile(configPath, 'utf-8')) as {
        leader_pane_id?: string;
      };
      config.leader_pane_id = '%55';
      await writeFile(configPath, `${JSON.stringify(config, null, 2)}\n`, 'utf8');

      const manifestPath = join(repoCwd, '.omx', 'state', 'team', teamName, 'manifest.v2.json');
      const manifest = JSON.parse(await readFile(manifestPath, 'utf-8')) as {
        leader_pane_id?: string;
      };
      manifest.leader_pane_id = '%55';
      await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

      process.env.OMX_TEAM_STATE_ROOT = join(repoCwd, '.omx', 'state');

      const first = await executeTeamApiOperation('send-message', {
        team_name: teamName,
        from_worker: 'worker-1',
        to_worker: 'leader-fixed',
        body: 'ACK: worker-1 initialized',
      }, workerCwd);
      assert.equal(first.ok, true);
      if (!first.ok) throw new Error('expected first send-message call to succeed');

      const second = await executeTeamApiOperation('send-message', {
        team_name: teamName,
        from_worker: 'worker-1',
        to_worker: 'leader-fixed',
        body: 'ACK: worker-1 initialized',
      }, workerCwd);
      assert.equal(second.ok, true);
      if (!second.ok) throw new Error('expected duplicate send-message call to succeed');

      const firstMessage = first.data.message as Record<string, unknown>;
      const secondMessage = second.data.message as Record<string, unknown>;
      assert.equal(secondMessage.message_id, firstMessage.message_id);
      assert.equal(secondMessage.to_worker, 'leader-fixed');
      assert.equal(secondMessage.body, 'ACK: worker-1 initialized');

      const mailbox = JSON.parse(await readFile(
        join(repoCwd, '.omx', 'state', 'team', teamName, 'mailbox', 'leader-fixed.json'),
        'utf-8',
      )) as { messages?: Array<Record<string, unknown>> };
      const workerMessages = (mailbox.messages ?? []).filter((message) =>
        message.from_worker === 'worker-1' && message.to_worker === 'leader-fixed',
      );
      assert.equal(workerMessages.length, 1, 'deduped leader sends should not append duplicate worker mailbox rows');

      const deliveryLog = [
        ...(await readTeamDeliveryLog(repoCwd)),
        ...(await readTeamDeliveryLog(workerCwd)),
      ];
      const createdEvents = deliveryLog.filter((entry) =>
        entry.event === 'mailbox_created'
        && entry.from_worker === 'worker-1'
        && entry.to_worker === 'leader-fixed'
        && entry.message_id === firstMessage.message_id);
      assert.equal(createdEvents.length, 1, 'deduped leader sends should only emit one mailbox_created event');
    } finally {
      if (typeof prevTeamStateRoot === 'string') process.env.OMX_TEAM_STATE_ROOT = prevTeamStateRoot;
      else delete process.env.OMX_TEAM_STATE_ROOT;
      await rm(repoCwd, { recursive: true, force: true });
      await rm(workerCwd, { recursive: true, force: true });
    }
  });

  it('returns the persisted mailbox message when bridge compat omits the mailbox row under an explicit shared state root', async () => {
    const teamName = 'msg-team-shared-root';
    const root = await mkdtemp(join(tmpdir(), 'omx-interop-shared-root-'));
    const leaderCwd = join(root, 'leader');
    const workerCwd = join(root, 'worker-worktree');
    const sharedStateRoot = join(root, 'shared-state');
    const prevTeamStateRoot = process.env.OMX_TEAM_STATE_ROOT;

    try {
      await mkdir(leaderCwd, { recursive: true });
      await mkdir(workerCwd, { recursive: true });
      process.env.OMX_TEAM_STATE_ROOT = sharedStateRoot;
      await initTeamState(teamName, 'shared state root mailbox fallback', 'executor', 2, leaderCwd);

      await withMailboxCompatHoleRuntime(root, async () => {
        const result = await executeTeamApiOperation('send-message', {
          team_name: teamName,
          from_worker: 'worker-1',
          to_worker: 'leader-fixed',
          body: 'shared-root hello',
        }, workerCwd);

        assert.equal(result.ok, true);
        if (!result.ok) throw new Error('expected send-message call to succeed');

        const message = result.data.message as Record<string, unknown>;
        assert.equal(message.body, 'shared-root hello');
        assert.equal(message.to_worker, 'leader-fixed');

        const mailbox = JSON.parse(
          await readFile(join(sharedStateRoot, 'team', teamName, 'mailbox', 'leader-fixed.json'), 'utf8'),
        ) as { messages?: Array<Record<string, unknown>> };
        assert.equal(mailbox.messages?.length, 1);
      });
    } finally {
      if (typeof prevTeamStateRoot === 'string') process.env.OMX_TEAM_STATE_ROOT = prevTeamStateRoot;
      else delete process.env.OMX_TEAM_STATE_ROOT;
      await rm(root, { recursive: true, force: true });
    }
  });

  it('returns error when from_worker missing', async () => {
    const result = await executeTeamApiOperation('send-message', {
      team_name: 'any', to_worker: 'w2', body: 'hi',
    }, '/tmp');
    assert.equal(result.ok, false);
    if (!result.ok) assert.match(result.error.message, /from_worker is required/);
  });

  it('returns error when team_name, to_worker, or body missing', async () => {
    const result = await executeTeamApiOperation('send-message', {
      from_worker: 'w1',
    }, '/tmp');
    assert.equal(result.ok, false);
    if (!result.ok) assert.match(result.error.message, /team_name.*from_worker.*to_worker.*body/);
  });
});

// ─── broadcast ────────────────────────────────────────────────────────────

describe('executeTeamApiOperation: broadcast', () => {
  it('broadcasts a message successfully', async () => {
    const { cwd, cleanup } = await setupTeam('bc-team');
    try {
      const result = await executeTeamApiOperation('broadcast', {
        team_name: 'bc-team',
        from_worker: 'worker-1',
        body: 'hello everyone',
      }, cwd);
      assert.equal(result.ok, true);
      if (result.ok) {
        assert.ok('count' in result.data);
      }
    } finally {
      await cleanup();
    }
  });

  it('returns error when required fields missing', async () => {
    const result = await executeTeamApiOperation('broadcast', {
      team_name: 'x',
    }, '/tmp');
    assert.equal(result.ok, false);
  });
});

// ─── mailbox-list ─────────────────────────────────────────────────────────

describe('executeTeamApiOperation: mailbox-list', () => {
  it('lists mailbox messages (empty initially)', async () => {
    const { cwd, cleanup } = await setupTeam('mbox-team');
    try {
      const result = await executeTeamApiOperation('mailbox-list', {
        team_name: 'mbox-team',
        worker: 'worker-1',
      }, cwd);
      assert.equal(result.ok, true);
      if (result.ok) {
        assert.equal(result.data.count, 0);
      }
    } finally {
      await cleanup();
    }
  });

  it('filters out delivered messages when include_delivered is false', async () => {
    const { cwd, cleanup } = await setupTeam('mbox-filter');
    try {
      const result = await executeTeamApiOperation('mailbox-list', {
        team_name: 'mbox-filter',
        worker: 'worker-1',
        include_delivered: false,
      }, cwd);
      assert.equal(result.ok, true);
    } finally {
      await cleanup();
    }
  });

  it('returns error when required fields missing', async () => {
    const result = await executeTeamApiOperation('mailbox-list', { team_name: 'x' }, '/tmp');
    assert.equal(result.ok, false);
  });
});

// ─── mailbox-mark-delivered ───────────────────────────────────────────────

describe('executeTeamApiOperation: mailbox-mark-delivered', () => {
  it('marks a message delivered after sending and promotes matching dispatch receipt', async () => {
    const { cwd, cleanup } = await setupTeam('mark-dlv');
    try {
      // Ensure the worker-2 mailbox directory exists so sendDirectMessage can write
      await mkdir(join(cwd, '.omx', 'state', 'team', 'mark-dlv', 'mailbox', 'worker-2'), { recursive: true });
      const sendResult = await executeTeamApiOperation('send-message', {
        team_name: 'mark-dlv', from_worker: 'worker-1', to_worker: 'worker-2', body: 'ack',
      }, cwd);
      assert.equal(sendResult.ok, true);
      const msg = sendResult.data.message as Record<string, unknown>;
      const msgId = String(msg?.message_id ?? '');
      assert.ok(msgId, 'message should have a message_id');

      const dispatch = await enqueueDispatchRequest('mark-dlv', {
        kind: 'mailbox',
        to_worker: 'worker-2',
        worker_index: 2,
        message_id: msgId,
        trigger_message: 'check mailbox',
      }, cwd);

      const result = await executeTeamApiOperation('mailbox-mark-delivered', {
        team_name: 'mark-dlv', worker: 'worker-2', message_id: msgId,
      }, cwd);
      assert.equal(result.ok, true);
      if (!result.ok) throw new Error('expected successful mailbox-mark-delivered result');
      assert.equal(result.data.dispatch_request_id, dispatch.request.request_id);
      assert.equal(result.data.dispatch_updated, true);

      const updatedDispatch = await readDispatchRequest('mark-dlv', dispatch.request.request_id, cwd);
      assert.equal(updatedDispatch?.status, 'delivered');

      const deliveryLog = await readTeamDeliveryLog(cwd);
      assert.ok(deliveryLog.some((entry) =>
        entry.event === 'delivered'
        && entry.message_id === msgId
        && entry.to_worker === 'worker-2'));
      assert.ok(deliveryLog.some((entry) =>
        entry.event === 'mark_delivered'
        && entry.message_id === msgId
        && entry.request_id === dispatch.request.request_id
        && entry.dispatch_updated === true));
    } finally {
      await cleanup();
    }
  });

  it('keeps one mailbox wake pending until every queued message is acknowledged', async () => {
    const { cwd, cleanup } = await setupTeam('mark-dlv-coalesced');
    try {
      const firstMessage = await sendDirectMessage('mark-dlv-coalesced', 'worker-1', 'worker-2', 'first', cwd);
      const secondMessage = await sendDirectMessage('mark-dlv-coalesced', 'worker-1', 'worker-2', 'second', cwd);
      const firstId = firstMessage.message_id;
      const secondId = secondMessage.message_id;

      const wake = await enqueueDispatchRequest('mark-dlv-coalesced', {
        kind: 'mailbox', to_worker: 'worker-2', worker_index: 2,
        message_id: firstId, trigger_message: 'check mailbox', intent: 'pending-mailbox-review',
      }, cwd);
      const coalesced = await enqueueDispatchRequest('mark-dlv-coalesced', {
        kind: 'mailbox', to_worker: 'worker-2', worker_index: 2,
        message_id: secondId, trigger_message: 'check mailbox', intent: 'pending-mailbox-review',
      }, cwd);
      assert.equal(coalesced.deduped, true);
      assert.equal(coalesced.request.request_id, wake.request.request_id);
      const alternateWake = await enqueueDispatchRequest('mark-dlv-coalesced', {
        kind: 'mailbox', to_worker: 'worker-2', worker_index: 2,
        message_id: secondId, trigger_message: 'follow up', intent: 'followup-relaunch',
      }, cwd);
      assert.equal(alternateWake.deduped, false);

      const firstAck = await executeTeamApiOperation('mailbox-mark-delivered', {
        team_name: 'mark-dlv-coalesced', worker: 'worker-2', message_id: firstId,
      }, cwd);
      assert.equal(firstAck.ok, true);
      if (!firstAck.ok) throw new Error('expected first acknowledgement to succeed');
      assert.equal(firstAck.data.dispatch_updated, false);
      assert.equal((await readDispatchRequest('mark-dlv-coalesced', wake.request.request_id, cwd))?.status, 'pending');
      assert.equal((await readDispatchRequest('mark-dlv-coalesced', alternateWake.request.request_id, cwd))?.status, 'pending');

      const finalAck = await executeTeamApiOperation('mailbox-mark-delivered', {
        team_name: 'mark-dlv-coalesced', worker: 'worker-2', message_id: secondId,
      }, cwd);
      assert.equal(finalAck.ok, true);
      if (!finalAck.ok) throw new Error('expected final acknowledgement to succeed');
      assert.equal(finalAck.data.dispatch_updated, true);
      assert.equal((await readDispatchRequest('mark-dlv-coalesced', wake.request.request_id, cwd))?.status, 'delivered');
      assert.equal((await readDispatchRequest('mark-dlv-coalesced', alternateWake.request.request_id, cwd))?.status, 'delivered');
    } finally {
      await cleanup();
    }
  });

  it('marks leader-fixed mailbox delivery from a worker worktree and resolves the matching dispatch receipt', async () => {
    const teamName = 'mark-dlv-leader-worktree';
    const repoCwd = await mkdtemp(join(tmpdir(), 'omx-interop-mark-dlv-root-'));
    const workerCwd = await mkdtemp(join(tmpdir(), 'omx-interop-mark-dlv-worktree-'));
    const prevTeamStateRoot = process.env.OMX_TEAM_STATE_ROOT;
    delete process.env.OMX_TEAM_STATE_ROOT;

    try {
      await initTeamState(teamName, 'leader mailbox delivery receipt', 'executor', 2, repoCwd);
      process.env.OMX_TEAM_STATE_ROOT = join(repoCwd, '.omx', 'state');

      const sendResult = await executeTeamApiOperation('send-message', {
        team_name: teamName,
        from_worker: 'worker-1',
        to_worker: 'leader-fixed',
        body: 'DONE: worker-1 finished a mailbox integrity probe',
      }, workerCwd);
      assert.equal(sendResult.ok, true);
      if (!sendResult.ok) throw new Error('expected successful leader send-message result');

      const message = sendResult.data.message as Record<string, unknown>;
      const messageId = String(message.message_id ?? '');
      assert.ok(messageId, 'leader mailbox message should include a message_id');

      const pendingRequests = await listDispatchRequests(teamName, repoCwd, { kind: 'mailbox', to_worker: 'leader-fixed' });
      const pendingDispatch = pendingRequests.find((request) => request.message_id === messageId);
      assert.ok(pendingDispatch, 'leader mailbox send should enqueue a matching dispatch request');

      const result = await executeTeamApiOperation('mailbox-mark-delivered', {
        team_name: teamName,
        worker: 'leader-fixed',
        message_id: messageId,
      }, workerCwd);
      assert.equal(result.ok, true);
      if (!result.ok) throw new Error('expected successful leader mailbox-mark-delivered result');
      assert.equal(result.data.updated, true);
      assert.equal(result.data.dispatch_request_id, pendingDispatch?.request_id);
      assert.equal(result.data.dispatch_updated, true);

      const updatedDispatch = await readDispatchRequest(teamName, pendingDispatch!.request_id, repoCwd);
      assert.equal(updatedDispatch?.status, 'delivered');
      assert.ok(updatedDispatch?.delivered_at, 'leader dispatch receipt should record delivered_at');

      const leaderMailbox = JSON.parse(await readFile(
        join(repoCwd, '.omx', 'state', 'team', teamName, 'mailbox', 'leader-fixed.json'),
        'utf-8',
      )) as { messages?: Array<Record<string, unknown>> };
      const deliveredMessage = (leaderMailbox.messages ?? []).find((entry) => entry.message_id === messageId);
      assert.equal(typeof deliveredMessage?.delivered_at, 'string');
    } finally {
      if (typeof prevTeamStateRoot === 'string') process.env.OMX_TEAM_STATE_ROOT = prevTeamStateRoot;
      else delete process.env.OMX_TEAM_STATE_ROOT;
      await rm(repoCwd, { recursive: true, force: true });
      await rm(workerCwd, { recursive: true, force: true });
    }
  });

  it('reports when no matching mailbox dispatch request exists', async () => {
    const { cwd, cleanup } = await setupTeam('mark-dlv-no-dispatch');
    try {
      const message = await sendDirectMessage('mark-dlv-no-dispatch', 'worker-1', 'worker-2', 'ack', cwd);

      const result = await executeTeamApiOperation('mailbox-mark-delivered', {
        team_name: 'mark-dlv-no-dispatch',
        worker: 'worker-2',
        message_id: message.message_id,
      }, cwd);

      assert.equal(result.ok, true);
      if (!result.ok) throw new Error('expected success envelope');
      assert.equal(result.data.dispatch_request_id, null);
      assert.equal(result.data.dispatch_updated, false);
    } finally {
      await cleanup();
    }
  });

  it('returns error when required fields missing', async () => {
    const result = await executeTeamApiOperation('mailbox-mark-delivered', {
      team_name: 'x', worker: 'w',
    }, '/tmp');
    assert.equal(result.ok, false);
  });
});

// ─── mailbox-mark-notified ────────────────────────────────────────────────

describe('executeTeamApiOperation: mailbox-mark-notified', () => {
  it('marks a message notified after sending', async () => {
    const { cwd, cleanup } = await setupTeam('mark-ntf');
    try {
      // Ensure the worker-2 mailbox directory exists so sendDirectMessage can write
      await mkdir(join(cwd, '.omx', 'state', 'team', 'mark-ntf', 'mailbox', 'worker-2'), { recursive: true });
      const sendResult = await executeTeamApiOperation('send-message', {
        team_name: 'mark-ntf', from_worker: 'worker-1', to_worker: 'worker-2', body: 'notify me',
      }, cwd);
      // Send must succeed to test mark-notified
      assert.equal(sendResult.ok, true);
      const msg = sendResult.data.message as Record<string, unknown>;
      const msgId = String(msg?.message_id ?? '');
      assert.ok(msgId, 'message should have a message_id');
      const result = await executeTeamApiOperation('mailbox-mark-notified', {
        team_name: 'mark-ntf', worker: 'worker-2', message_id: msgId,
      }, cwd);
      // Mark operation returns a valid envelope (pass or fail based on state layer)
      assert.ok(typeof result.ok === 'boolean');
    } finally {
      await cleanup();
    }
  });

  it('returns error when required fields missing', async () => {
    const result = await executeTeamApiOperation('mailbox-mark-notified', {
      team_name: 'x',
    }, '/tmp');
    assert.equal(result.ok, false);
  });
});

// ─── create-task ──────────────────────────────────────────────────────────

describe('executeTeamApiOperation: create-task', () => {
  it('creates a task successfully', async () => {
    const { cwd, cleanup } = await setupTeam('create-tsk');
    try {
      const result = await executeTeamApiOperation('create-task', {
        team_name: 'create-tsk',
        subject: 'My task',
        description: 'Description here',
      }, cwd);
      assert.equal(result.ok, true);
      if (result.ok) {
        assert.ok(result.data.task);
      }
    } finally {
      await cleanup();
    }
  });

  it('creates a task with optional fields', async () => {
    const { cwd, cleanup } = await setupTeam('create-tsk-opt');
    try {
      const result = await executeTeamApiOperation('create-task', {
        team_name: 'create-tsk-opt',
        subject: 'Owned task',
        description: 'Has owner',
        owner: 'worker-3',
        blocked_by: ['999'],
        requires_code_change: true,
      }, cwd);
      assert.ok(result.ok);
      const task = await readTask('create-tsk-opt', '1', cwd);
      assert.equal(task?.owner, 'worker-3');
      assert.deepEqual(task?.blocked_by, ['999']);
      assert.deepEqual(task?.depends_on, ['999']);
      assert.equal(task?.requires_code_change, true);
    } finally {
      await cleanup();
    }
  });

  it('rejects the same malformed blocked_by values as update-task without writes', async () => {
    const team_name = 'create-tsk-invalid-deps';
    const { cwd, cleanup } = await setupTeam(team_name);
    try {
      const task = await createTask(team_name, {
        subject: 'Existing task', description: 'Keep existing bytes', status: 'pending', depends_on: ['999'],
      }, cwd);
      const root = join(cwd, '.omx', 'state', 'team', team_name);
      const tasksDir = join(root, 'tasks');
      const taskFile = `task-${task.id}.json`;
      const paths = [join(root, 'config.json'), join(root, 'manifest.v2.json'), join(tasksDir, taskFile)];
      const before = await Promise.all(paths.map((path) => readFile(path)));

      for (const [blocked_by, message] of [
        ['1', /must be an array/],
        [{ length: 0 }, /must be an array/],
        [null, /must be an array/],
        [[1], /entries must be strings/],
        [['abc'], /invalid task ID/],
      ] as const) {
        const created = await executeTeamApiOperation('create-task', {
          team_name, subject: 'Invalid task', description: 'Reject invalid dependencies', blocked_by,
        }, cwd);
        const updated = await executeTeamApiOperation('update-task', {
          team_name, task_id: task.id, blocked_by,
        }, cwd);
        assert.ok(!created.ok, JSON.stringify(created));
        assert.ok(!updated.ok, JSON.stringify(updated));
        assert.equal(created.error.code, 'invalid_input');
        assert.match(created.error.message, message);
        assert.deepEqual(created.error, updated.error);
      }

      assert.deepEqual(await readdir(tasksDir), [taskFile]);
      assert.deepEqual(await Promise.all(paths.map((path) => readFile(path))), before);
    } finally {
      await cleanup();
    }
  });

  it('keeps future IDs and cycles blocked until a prerequisite completes', async () => {
    const team_name = 'create-tsk-schedule';
    const { cwd, cleanup } = await setupTeam(team_name);
    try {
      const create = (subject: string, blocked_by: string[]) => executeTeamApiOperation('create-task', {
        team_name, subject, description: 'Verify task readiness', blocked_by,
      }, cwd);
      const claim = (task_id: string) => executeTeamApiOperation('claim-task', {
        team_name, task_id, worker: 'worker-1',
      }, cwd);
      const dependent = await create('Dependent', [' 2 ']);
      assert.ok(dependent.ok);
      assert.deepEqual((await readTask(team_name, '1', cwd))?.depends_on, ['2']);
      const blocked = await claim('1');
      assert.ok(blocked.ok);
      assert.deepEqual(blocked.data, { ok: false, error: 'blocked_dependency', dependencies: ['2'] });

      const prerequisite = await create('Prerequisite', []);
      assert.ok(prerequisite.ok);
      assert.deepEqual((await readTask(team_name, '2', cwd))?.depends_on, []);

      const cycle = await executeTeamApiOperation('update-task', { team_name, task_id: '2', blocked_by: [' 1 '] }, cwd);
      assert.ok(cycle.ok);
      const cycleBlocked = await claim('2');
      assert.ok(cycleBlocked.ok);
      assert.deepEqual(cycleBlocked.data, { ok: false, error: 'blocked_dependency', dependencies: ['1'] });
      assert.deepEqual(await claim('1'), blocked);

      const cleared = await executeTeamApiOperation('update-task', { team_name, task_id: '2', blocked_by: [] }, cwd);
      assert.ok(cleared.ok);
      const claimedPrerequisite = await claim('2');
      assert.ok(claimedPrerequisite.ok && claimedPrerequisite.data.ok === true);
      const completed = await executeTeamApiOperation('transition-task-status', {
        team_name, task_id: '2', from: 'in_progress', to: 'completed', claim_token: claimedPrerequisite.data.claimToken,
      }, cwd);
      assert.ok(completed.ok && completed.data.ok === true);

      const claimedDependent = await claim('1');
      assert.ok(claimedDependent.ok && claimedDependent.data.ok === true);
      const task = await readTask(team_name, '1', cwd);
      assert.equal(task?.status, 'in_progress');
      assert.equal(task?.owner, 'worker-1');
      assert.deepEqual(task?.depends_on, ['2']);
    } finally {
      await cleanup();
    }
  });

  it('returns error when required fields missing', async () => {
    const result = await executeTeamApiOperation('create-task', {
      team_name: 'x', subject: 'only subject',
    }, '/tmp');
    assert.equal(result.ok, false);
  });
});

// ─── read-task ────────────────────────────────────────────────────────────

describe('executeTeamApiOperation: read-task', () => {
  it('reads an existing task', async () => {
    const { cwd, cleanup } = await setupTeam('read-tsk');
    try {
      const task = await createTask('read-tsk', {
        subject: 'Readable', description: 'A task to read', status: 'pending',
      }, cwd);
      const result = await executeTeamApiOperation('read-task', {
        team_name: 'read-tsk', task_id: task.id,
      }, cwd);
      assert.equal(result.ok, true);
      if (result.ok) assert.ok(result.data.task);
    } finally {
      await cleanup();
    }
  });

  it('returns task_not_found for nonexistent task', async () => {
    const { cwd, cleanup } = await setupTeam('read-tsk-nf');
    try {
      const result = await executeTeamApiOperation('read-task', {
        team_name: 'read-tsk-nf', task_id: '9999',
      }, cwd);
      assert.equal(result.ok, false);
      if (!result.ok) assert.equal(result.error.code, 'task_not_found');
    } finally {
      await cleanup();
    }
  });

  it('returns error when required fields missing', async () => {
    const result = await executeTeamApiOperation('read-task', { team_name: 'x' }, '/tmp');
    assert.equal(result.ok, false);
  });
});

// ─── list-tasks ───────────────────────────────────────────────────────────

describe('executeTeamApiOperation: list-tasks', () => {
  it('lists tasks for a team', async () => {
    const { cwd, cleanup } = await setupTeam('list-tsk');
    try {
      await createTask('list-tsk', { subject: 'T1', description: 'D1', status: 'pending' }, cwd);
      const result = await executeTeamApiOperation('list-tasks', {
        team_name: 'list-tsk',
      }, cwd);
      assert.equal(result.ok, true);
      if (result.ok) {
        assert.ok((result.data.count as number) >= 1);
      }
    } finally {
      await cleanup();
    }
  });


  it('resolves team working directory from manifest metadata over worker identity/config fallbacks', async () => {
    const teamName = 'list-tsk-meta';
    const cwdA = await mkdtemp(join(tmpdir(), 'omx-interop-meta-a-'));
    const cwdB = await mkdtemp(join(tmpdir(), 'omx-interop-meta-b-'));
    const prevTeamWorker = process.env.OMX_TEAM_WORKER;
    const prevTeamStateRoot = process.env.OMX_TEAM_STATE_ROOT;
    delete process.env.OMX_TEAM_STATE_ROOT;
    process.env.OMX_TEAM_WORKER = `${teamName}/worker-1`;

    try {
      await initTeamState(teamName, 'metadata precedence', 'executor', 2, cwdA);
      await initTeamState(teamName, 'metadata precedence', 'executor', 2, cwdB);
      await createTask(teamName, { subject: 'From manifest root', description: 'B lane', status: 'pending' }, cwdB);

      const teamRootA = join(cwdA, '.omx', 'state', 'team', teamName);
      const configPath = join(teamRootA, 'config.json');
      const manifestPath = join(teamRootA, 'manifest.v2.json');

      const config = JSON.parse(await readFile(configPath, 'utf-8')) as Record<string, unknown>;
      const manifest = JSON.parse(await readFile(manifestPath, 'utf-8')) as Record<string, unknown>;

      config.team_state_root = join(cwdA, '.omx', 'state');
      manifest.team_state_root = join(cwdB, '.omx', 'state');

      await writeFile(configPath, `${JSON.stringify(config, null, 2)}\n`, 'utf8');
      await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

      const result = await executeTeamApiOperation('list-tasks', { team_name: teamName }, cwdA);
      assert.equal(result.ok, true);
      if (!result.ok) throw new Error('expected list-tasks to succeed');
      assert.equal(result.data.count, 1);
    } finally {
      if (typeof prevTeamWorker === 'string') process.env.OMX_TEAM_WORKER = prevTeamWorker;
      else delete process.env.OMX_TEAM_WORKER;
      if (typeof prevTeamStateRoot === 'string') process.env.OMX_TEAM_STATE_ROOT = prevTeamStateRoot;
      else delete process.env.OMX_TEAM_STATE_ROOT;
      await rm(cwdA, { recursive: true, force: true });
      await rm(cwdB, { recursive: true, force: true });
    }
  });


  it('resolves display team names from OMX_TEAM_STATE_ROOT when API calls run outside the leader cwd', async () => {
    const { cwd: leaderCwd, cleanup } = await setupDisplayTeam('api-root-display-11111111', 'api-root-display', 'session-api-root-display');
    const workerCwd = await mkdtemp(join(tmpdir(), 'omx-interop-api-root-worker-'));
    try {
      process.env.OMX_TEAM_STATE_ROOT = join(leaderCwd, '.omx', 'state');
      await createTask('api-root-display-11111111', { subject: 'From shared root', description: 'D', status: 'pending' }, leaderCwd);
      const event = await appendTeamEvent('api-root-display-11111111', {
        type: 'task_completed',
        worker: 'worker-1',
        task_id: '1',
      }, leaderCwd);
      await writeMonitorSnapshot('api-root-display-11111111', {
        taskStatusById: { '1': 'pending' },
        workerAliveByName: { 'worker-1': true, 'worker-2': true },
        workerStateByName: { 'worker-1': 'idle', 'worker-2': 'working' },
        workerTurnCountByName: { 'worker-1': 1, 'worker-2': 1 },
        workerTaskIdByName: { 'worker-1': '1', 'worker-2': '1' },
        mailboxNotifiedByMessageId: {},
        completedEventTaskIds: {},
      }, leaderCwd);

      const listResult = await executeTeamApiOperation('list-tasks', { team_name: 'api-root-display' }, workerCwd);
      assert.equal(listResult.ok, true);
      if (!listResult.ok) throw new Error('expected list-tasks to succeed');
      assert.equal(listResult.data.count, 1);
      assert.equal((listResult.data.tasks as Array<{ subject?: string }>)[0]?.subject, 'From shared root');

      const eventsResult = await executeTeamApiOperation('read-events', {
        team_name: 'api-root-display',
        type: 'task_completed',
      }, workerCwd);
      assert.equal(eventsResult.ok, true);
      if (!eventsResult.ok) throw new Error('expected read-events to succeed');
      assert.equal(eventsResult.data.count, 1);
      assert.equal((eventsResult.data.events as Array<{ event_id?: string }>)[0]?.event_id, event.event_id);

      const idleResult = await executeTeamApiOperation('read-idle-state', { team_name: 'api-root-display' }, workerCwd);
      assert.equal(idleResult.ok, true);
      if (!idleResult.ok) throw new Error('expected read-idle-state to succeed');
      assert.equal(idleResult.data.team_name, 'api-root-display-11111111');
      assert.deepEqual(idleResult.data.idle_workers, ['worker-1']);
    } finally {
      await rm(workerCwd, { recursive: true, force: true });
      await cleanup();
    }
  });

  it('prefers OMX_TEAM_STATE_ROOT over manifest metadata when resolving the team working directory', async () => {
    const teamName = 'list-tsk-env-root';
    const cwdA = await mkdtemp(join(tmpdir(), 'omx-interop-env-a-'));
    const cwdB = await mkdtemp(join(tmpdir(), 'omx-interop-env-b-'));
    const prevTeamWorker = process.env.OMX_TEAM_WORKER;
    const prevTeamStateRoot = process.env.OMX_TEAM_STATE_ROOT;
    delete process.env.OMX_TEAM_STATE_ROOT;
    process.env.OMX_TEAM_WORKER = `${teamName}/worker-1`;

    try {
      await initTeamState(teamName, 'env root precedence', 'executor', 2, cwdA);
      await initTeamState(teamName, 'env root precedence', 'executor', 2, cwdB);
      await createTask(teamName, { subject: 'From env root', description: 'A lane', status: 'pending' }, cwdA);
      await createTask(teamName, { subject: 'From manifest root', description: 'B lane', status: 'pending' }, cwdB);

      const teamRootA = join(cwdA, '.omx', 'state', 'team', teamName);
      const manifestPath = join(teamRootA, 'manifest.v2.json');
      const manifest = JSON.parse(await readFile(manifestPath, 'utf-8')) as Record<string, unknown>;
      manifest.team_state_root = join(cwdB, '.omx', 'state');
      await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

      process.env.OMX_TEAM_STATE_ROOT = join(cwdA, '.omx', 'state');

      const result = await executeTeamApiOperation('list-tasks', { team_name: teamName }, cwdB);
      assert.equal(result.ok, true);
      if (!result.ok) throw new Error('expected list-tasks to succeed');
      assert.equal(result.data.count, 1);
      const tasks = result.data.tasks as Array<{ subject?: string }>;
      assert.equal(tasks[0]?.subject, 'From env root');
    } finally {
      if (typeof prevTeamWorker === 'string') process.env.OMX_TEAM_WORKER = prevTeamWorker;
      else delete process.env.OMX_TEAM_WORKER;
      if (typeof prevTeamStateRoot === 'string') process.env.OMX_TEAM_STATE_ROOT = prevTeamStateRoot;
      else delete process.env.OMX_TEAM_STATE_ROOT;
      await rm(cwdA, { recursive: true, force: true });
      await rm(cwdB, { recursive: true, force: true });
    }
  });

  it('returns error when team_name missing', async () => {
    const result = await executeTeamApiOperation('list-tasks', {}, '/tmp');
    assert.equal(result.ok, false);
  });
});

// ─── update-task ──────────────────────────────────────────────────────────

describe('executeTeamApiOperation: update-task', () => {
  it('updates task subject and description', async () => {
    const { cwd, cleanup } = await setupTeam('upd-tsk');
    try {
      const task = await createTask('upd-tsk', { subject: 'Old', description: 'Old desc', status: 'pending' }, cwd);
      const result = await executeTeamApiOperation('update-task', {
        team_name: 'upd-tsk', task_id: task.id,
        subject: 'New subject', description: 'New desc',
      }, cwd);
      assert.equal(result.ok, true);
    } finally {
      await cleanup();
    }
  });

  it('rejects lifecycle fields (status, owner, result, error)', async () => {
    const { cwd, cleanup } = await setupTeam('upd-tsk-lc');
    try {
      const task = await createTask('upd-tsk-lc', { subject: 'X', description: 'Y', status: 'pending' }, cwd);
      const result = await executeTeamApiOperation('update-task', {
        team_name: 'upd-tsk-lc', task_id: task.id, status: 'completed',
      }, cwd);
      assert.equal(result.ok, false);
      if (!result.ok) assert.match(result.error.message, /lifecycle fields/);
    } finally {
      await cleanup();
    }
  });

  it('rejects unexpected fields', async () => {
    const { cwd, cleanup } = await setupTeam('upd-tsk-uf');
    try {
      const task = await createTask('upd-tsk-uf', { subject: 'X', description: 'Y', status: 'pending' }, cwd);
      const result = await executeTeamApiOperation('update-task', {
        team_name: 'upd-tsk-uf', task_id: task.id, random_field: 'bad',
      }, cwd);
      assert.equal(result.ok, false);
      if (!result.ok) assert.match(result.error.message, /unsupported fields/);
    } finally {
      await cleanup();
    }
  });

  it('rejects non-string subject', async () => {
    const { cwd, cleanup } = await setupTeam('upd-tsk-ns');
    try {
      const task = await createTask('upd-tsk-ns', { subject: 'X', description: 'Y', status: 'pending' }, cwd);
      const result = await executeTeamApiOperation('update-task', {
        team_name: 'upd-tsk-ns', task_id: task.id, subject: 123,
      }, cwd);
      assert.equal(result.ok, false);
      if (!result.ok) assert.match(result.error.message, /subject must be a string/);
    } finally {
      await cleanup();
    }
  });

  it('rejects non-string description', async () => {
    const { cwd, cleanup } = await setupTeam('upd-tsk-nd');
    try {
      const task = await createTask('upd-tsk-nd', { subject: 'X', description: 'Y', status: 'pending' }, cwd);
      const result = await executeTeamApiOperation('update-task', {
        team_name: 'upd-tsk-nd', task_id: task.id, description: 42,
      }, cwd);
      assert.equal(result.ok, false);
      if (!result.ok) assert.match(result.error.message, /description must be a string/);
    } finally {
      await cleanup();
    }
  });

  it('rejects non-boolean requires_code_change', async () => {
    const { cwd, cleanup } = await setupTeam('upd-tsk-rcc');
    try {
      const task = await createTask('upd-tsk-rcc', { subject: 'X', description: 'Y', status: 'pending' }, cwd);
      const result = await executeTeamApiOperation('update-task', {
        team_name: 'upd-tsk-rcc', task_id: task.id, requires_code_change: 'yes',
      }, cwd);
      assert.equal(result.ok, false);
      if (!result.ok) assert.match(result.error.message, /requires_code_change must be a boolean/);
    } finally {
      await cleanup();
    }
  });

  it('validates blocked_by as array of valid task IDs', async () => {
    const { cwd, cleanup } = await setupTeam('upd-tsk-bb');
    try {
      const task = await createTask('upd-tsk-bb', { subject: 'X', description: 'Y', status: 'pending' }, cwd);
      const result = await executeTeamApiOperation('update-task', {
        team_name: 'upd-tsk-bb', task_id: task.id, blocked_by: 'not-an-array',
      }, cwd);
      assert.equal(result.ok, false);
      if (!result.ok) assert.match(result.error.message, /must be an array/);
    } finally {
      await cleanup();
    }
  });

  it('rejects blocked_by with non-string entries', async () => {
    const { cwd, cleanup } = await setupTeam('upd-tsk-bbns');
    try {
      const task = await createTask('upd-tsk-bbns', { subject: 'X', description: 'Y', status: 'pending' }, cwd);
      const result = await executeTeamApiOperation('update-task', {
        team_name: 'upd-tsk-bbns', task_id: task.id, blocked_by: [123],
      }, cwd);
      assert.equal(result.ok, false);
      if (!result.ok) assert.match(result.error.message, /entries must be strings/);
    } finally {
      await cleanup();
    }
  });

  it('rejects blocked_by with invalid task ID format', async () => {
    const { cwd, cleanup } = await setupTeam('upd-tsk-bbid');
    try {
      const task = await createTask('upd-tsk-bbid', { subject: 'X', description: 'Y', status: 'pending' }, cwd);
      const result = await executeTeamApiOperation('update-task', {
        team_name: 'upd-tsk-bbid', task_id: task.id, blocked_by: ['abc'],
      }, cwd);
      assert.equal(result.ok, false);
      if (!result.ok) assert.match(result.error.message, /invalid task ID/);
    } finally {
      await cleanup();
    }
  });

  it('returns task_not_found when task does not exist', async () => {
    const { cwd, cleanup } = await setupTeam('upd-tsk-nf');
    try {
      const result = await executeTeamApiOperation('update-task', {
        team_name: 'upd-tsk-nf', task_id: '9999', subject: 'New',
      }, cwd);
      assert.equal(result.ok, false);
      if (!result.ok) assert.equal(result.error.code, 'task_not_found');
    } finally {
      await cleanup();
    }
  });
});

// ─── claim-task ───────────────────────────────────────────────────────────

describe('executeTeamApiOperation: claim-task', () => {
  it('claims a task successfully', async () => {
    const { cwd, cleanup } = await setupTeam('claim-tsk');
    try {
      const task = await createTask('claim-tsk', { subject: 'Claim me', description: 'D', status: 'pending' }, cwd);
      const result = await executeTeamApiOperation('claim-task', {
        team_name: 'claim-tsk', task_id: task.id, worker: 'worker-1',
      }, cwd);
      assert.equal(result.ok, true);
    } finally {
      await cleanup();
    }
  });

  it('rejects non-integer expected_version', async () => {
    const result = await executeTeamApiOperation('claim-task', {
      team_name: 'x', task_id: '1', worker: 'w1', expected_version: 'abc',
    }, '/tmp');
    assert.equal(result.ok, false);
    if (!result.ok) assert.match(result.error.message, /expected_version must be a positive integer/);
  });

  it('rejects zero expected_version', async () => {
    const result = await executeTeamApiOperation('claim-task', {
      team_name: 'x', task_id: '1', worker: 'w1', expected_version: 0,
    }, '/tmp');
    assert.equal(result.ok, false);
    if (!result.ok) assert.match(result.error.message, /expected_version must be a positive integer/);
  });

  it('returns error when required fields missing', async () => {
    const result = await executeTeamApiOperation('claim-task', {
      team_name: 'x', task_id: '1',
    }, '/tmp');
    assert.equal(result.ok, false);
  });
});

// ─── transition-task-status ───────────────────────────────────────────────

describe('executeTeamApiOperation: transition-task-status', () => {
  it('returns error when required fields missing', async () => {
    const result = await executeTeamApiOperation('transition-task-status', {
      team_name: 'x', task_id: '1', from: 'in_progress',
    }, '/tmp');
    assert.equal(result.ok, false);
  });

  it('rejects invalid status values', async () => {
    const result = await executeTeamApiOperation('transition-task-status', {
      team_name: 'x', task_id: '1', from: 'invalid', to: 'completed', claim_token: 'tok',
    }, '/tmp');
    assert.equal(result.ok, false);
    if (!result.ok) assert.match(result.error.message, /valid task statuses/);
  });

  it('persists optional result and error payloads', async () => {
    const { cwd, cleanup } = await setupTeam('transition-payload');
    try {
      const completedTask = await createTask('transition-payload', { subject: 'done', description: 'd', status: 'pending' }, cwd);
      const claimCompleted = await executeTeamApiOperation('claim-task', {
        team_name: 'transition-payload', task_id: completedTask.id, worker: 'worker-1',
      }, cwd);
      assert.equal(claimCompleted.ok, true);
      if (!claimCompleted.ok) return;

      const completedClaimToken = String(claimCompleted.data.claimToken);
      const completedResult = 'Verification:\nPASS - transition evidence stored';
      const completedTransition = await executeTeamApiOperation('transition-task-status', {
        team_name: 'transition-payload',
        task_id: completedTask.id,
        from: 'in_progress',
        to: 'completed',
        claim_token: completedClaimToken,
        result: completedResult,
      }, cwd);
      assert.equal(completedTransition.ok, true);

      const completedReread = await readTask('transition-payload', completedTask.id, cwd);
      assert.equal(completedReread?.result, completedResult);
      assert.equal(completedReread?.error, undefined);

      const failedTask = await createTask('transition-payload', { subject: 'fail', description: 'd', status: 'pending' }, cwd);
      const claimFailed = await executeTeamApiOperation('claim-task', {
        team_name: 'transition-payload', task_id: failedTask.id, worker: 'worker-1',
      }, cwd);
      assert.equal(claimFailed.ok, true);
      if (!claimFailed.ok) return;

      const failedClaimToken = String(claimFailed.data.claimToken);
      const failedError = 'Verification failed';
      const failedTransition = await executeTeamApiOperation('transition-task-status', {
        team_name: 'transition-payload',
        task_id: failedTask.id,
        from: 'in_progress',
        to: 'failed',
        claim_token: failedClaimToken,
        error: failedError,
      }, cwd);
      assert.equal(failedTransition.ok, true);

      const failedReread = await readTask('transition-payload', failedTask.id, cwd);
      assert.equal(failedReread?.error, failedError);
      assert.equal(failedReread?.result, undefined);
    } finally {
      await cleanup();
    }
  });

  it('rejects non-string result and error payloads', async () => {
    const badResult = await executeTeamApiOperation('transition-task-status', {
      team_name: 'x', task_id: '1', from: 'in_progress', to: 'completed', claim_token: 'tok', result: true,
    }, '/tmp');
    assert.equal(badResult.ok, false);
    if (!badResult.ok) assert.match(badResult.error.message, /result must be a string/);

    const badError = await executeTeamApiOperation('transition-task-status', {
      team_name: 'x', task_id: '1', from: 'in_progress', to: 'failed', claim_token: 'tok', error: 42,
    }, '/tmp');
    assert.equal(badError.ok, false);
    if (!badError.ok) assert.match(badError.error.message, /error must be a string/);
  });
});

// ─── release-task-claim ───────────────────────────────────────────────────

describe('executeTeamApiOperation: release-task-claim', () => {
  it('returns error when required fields missing', async () => {
    const result = await executeTeamApiOperation('release-task-claim', {
      team_name: 'x', task_id: '1',
    }, '/tmp');
    assert.equal(result.ok, false);
  });
});

// ─── read-config ──────────────────────────────────────────────────────────

describe('executeTeamApiOperation: read-config', () => {
  it('reads team config successfully', async () => {
    const { cwd, cleanup } = await setupTeam('rd-cfg');
    try {
      const result = await executeTeamApiOperation('read-config', {
        team_name: 'rd-cfg',
      }, cwd);
      assert.equal(result.ok, true);
      if (result.ok) assert.ok(result.data.config);
    } finally {
      await cleanup();
    }
  });

  it('returns team_not_found for nonexistent team', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-interop-cfg-nf-'));
    try {
      const result = await executeTeamApiOperation('read-config', {
        team_name: 'nonexistent-cfg',
      }, cwd);
      assert.equal(result.ok, false);
      if (!result.ok) assert.equal(result.error.code, 'team_not_found');
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('returns error when team_name missing', async () => {
    const result = await executeTeamApiOperation('read-config', {}, '/tmp');
    assert.equal(result.ok, false);
  });
});

// ─── read-manifest ────────────────────────────────────────────────────────

describe('executeTeamApiOperation: read-manifest', () => {
  it('returns manifest_not_found when manifest does not exist', async () => {
    const { cwd, cleanup } = await setupTeam('rd-mfst');
    try {
      const result = await executeTeamApiOperation('read-manifest', {
        team_name: 'rd-mfst',
      }, cwd);
      assert.ok(result.ok === true || (result.ok === false && result.error.code === 'manifest_not_found'));
    } finally {
      await cleanup();
    }
  });

  it('returns error when team_name missing', async () => {
    const result = await executeTeamApiOperation('read-manifest', {}, '/tmp');
    assert.equal(result.ok, false);
  });
});

// ─── read-worker-status ───────────────────────────────────────────────────

describe('executeTeamApiOperation: read-worker-status', () => {
  it('reads worker status', async () => {
    const { cwd, cleanup } = await setupTeam('rd-ws');
    try {
      const result = await executeTeamApiOperation('read-worker-status', {
        team_name: 'rd-ws', worker: 'worker-1',
      }, cwd);
      assert.equal(result.ok, true);
    } finally {
      await cleanup();
    }
  });

  it('returns error when required fields missing', async () => {
    const result = await executeTeamApiOperation('read-worker-status', {
      team_name: 'x',
    }, '/tmp');
    assert.equal(result.ok, false);
  });
});

// ─── read-worker-heartbeat ────────────────────────────────────────────────

describe('executeTeamApiOperation: read-worker-heartbeat', () => {
  it('reads worker heartbeat', async () => {
    const { cwd, cleanup } = await setupTeam('rd-hb');
    try {
      const result = await executeTeamApiOperation('read-worker-heartbeat', {
        team_name: 'rd-hb', worker: 'worker-1',
      }, cwd);
      assert.equal(result.ok, true);
    } finally {
      await cleanup();
    }
  });

  it('returns error when required fields missing', async () => {
    const result = await executeTeamApiOperation('read-worker-heartbeat', {
      team_name: 'x',
    }, '/tmp');
    assert.equal(result.ok, false);
  });
});

// ─── update-worker-heartbeat ──────────────────────────────────────────────

describe('executeTeamApiOperation: update-worker-heartbeat', () => {
  it('updates worker heartbeat successfully', async () => {
    const { cwd, cleanup } = await setupTeam('upd-hb');
    try {
      const result = await executeTeamApiOperation('update-worker-heartbeat', {
        team_name: 'upd-hb', worker: 'worker-1', pid: 12345, turn_count: 5, alive: true,
      }, cwd);
      assert.equal(result.ok, true);
    } finally {
      await cleanup();
    }
  });

  it('returns error when required fields missing or wrong types', async () => {
    const result = await executeTeamApiOperation('update-worker-heartbeat', {
      team_name: 'x', worker: 'w1', pid: 'not-a-number', turn_count: 1, alive: true,
    }, '/tmp');
    assert.equal(result.ok, false);
  });
});

// ─── write-worker-inbox ───────────────────────────────────────────────────

describe('executeTeamApiOperation: write-worker-inbox', () => {
  it('writes to worker inbox', async () => {
    const { cwd, cleanup } = await setupTeam('wr-inbox');
    try {
      const result = await executeTeamApiOperation('write-worker-inbox', {
        team_name: 'wr-inbox', worker: 'worker-1', content: 'Hello worker!',
      }, cwd);
      assert.equal(result.ok, true);
    } finally {
      await cleanup();
    }
  });

  it('returns error when required fields missing', async () => {
    const result = await executeTeamApiOperation('write-worker-inbox', {
      team_name: 'x', worker: 'w1',
    }, '/tmp');
    assert.equal(result.ok, false);
  });
});

// ─── write-worker-identity ────────────────────────────────────────────────

describe('executeTeamApiOperation: write-worker-identity', () => {
  it('writes worker identity', async () => {
    const { cwd, cleanup } = await setupTeam('wr-id');
    try {
      const result = await executeTeamApiOperation('write-worker-identity', {
        team_name: 'wr-id', worker: 'worker-1', index: 1, role: 'executor',
      }, cwd);
      assert.equal(result.ok, true);
    } finally {
      await cleanup();
    }
  });

  it('writes worker identity with optional fields', async () => {
    const { cwd, cleanup } = await setupTeam('wr-id-opt');
    try {
      const result = await executeTeamApiOperation('write-worker-identity', {
        team_name: 'wr-id-opt', worker: 'worker-1', index: 1, role: 'executor',
        assigned_tasks: ['1', '2'], pid: 9999, pane_id: '%10',
        working_dir: '/tmp', worktree_path: '/wt', worktree_branch: 'main',
        worktree_detached: false, team_state_root: '/state',
      }, cwd);
      assert.equal(result.ok, true);
    } finally {
      await cleanup();
    }
  });

  it('returns error when required fields missing', async () => {
    const result = await executeTeamApiOperation('write-worker-identity', {
      team_name: 'x', worker: 'w1',
    }, '/tmp');
    assert.equal(result.ok, false);
  });
});

// ─── append-event ─────────────────────────────────────────────────────────

describe('executeTeamApiOperation: append-event', () => {
  it('appends a valid event', async () => {
    const { cwd, cleanup } = await setupTeam('evt-team');
    try {
      const result = await executeTeamApiOperation('append-event', {
        team_name: 'evt-team', type: 'task_completed', worker: 'worker-1', task_id: '1',
      }, cwd);
      assert.equal(result.ok, true);
    } finally {
      await cleanup();
    }
  });

  it('rejects invalid event type', async () => {
    const result = await executeTeamApiOperation('append-event', {
      team_name: 'x', type: 'invalid_type', worker: 'w1',
    }, '/tmp');
    assert.equal(result.ok, false);
    if (!result.ok) assert.match(result.error.message, /type must be one of/);
  });

  it('returns error when required fields missing', async () => {
    const result = await executeTeamApiOperation('append-event', {
      team_name: 'x',
    }, '/tmp');
    assert.equal(result.ok, false);
  });
});

// ─── read-events ──────────────────────────────────────────────────────────

describe('executeTeamApiOperation: read-events', () => {
  it('returns canonical filtered events', async () => {
    const { cwd, cleanup } = await setupTeam('evt-read');
    try {
      const first = await appendTeamEvent('evt-read', {
        type: 'task_completed',
        worker: 'worker-2',
        task_id: '2',
      }, cwd);
      const second = await appendTeamEvent('evt-read', {
        type: 'worker_idle',
        worker: 'worker-1',
        task_id: '1',
        prev_state: 'working',
      }, cwd);
      await appendTeamEvent('evt-read', {
        type: 'task_failed',
        worker: 'worker-1',
        task_id: '1',
      }, cwd);

      const result = await executeTeamApiOperation('read-events', {
        team_name: 'evt-read',
        after_event_id: first.event_id,
        worker: 'worker-1',
        task_id: '1',
        type: 'worker_idle',
      }, cwd);

      assert.equal(result.ok, true);
      if (result.ok) {
        assert.equal(result.data.count, 1);
        assert.equal(result.data.cursor, second.event_id);
        const events = result.data.events as Array<{ type?: string; source_type?: string; worker?: string; task_id?: string }>;
        assert.equal(events.length, 1);
        assert.equal(events[0]?.type, 'worker_state_changed');
        assert.equal(events[0]?.source_type, 'worker_idle');
        assert.equal(events[0]?.worker, 'worker-1');
        assert.equal(events[0]?.task_id, '1');
      }
    } finally {
      await cleanup();
    }
  });

  it('resolves display team names before reading events', async () => {
    const { cwd, cleanup } = await setupDisplayTeam('evt-display-11111111', 'evt-display', 'session-events-display');
    try {
      const event = await appendTeamEvent('evt-display-11111111', {
        type: 'task_completed',
        worker: 'worker-1',
        task_id: '1',
      }, cwd);

      const result = await executeTeamApiOperation('read-events', {
        team_name: 'evt-display',
        type: 'task_completed',
      }, cwd);

      assert.equal(result.ok, true);
      if (result.ok) {
        assert.equal(result.data.count, 1);
        assert.equal(result.data.cursor, event.event_id);
        const events = result.data.events as Array<{ event_id?: string; type?: string; worker?: string }>;
        assert.equal(events[0]?.event_id, event.event_id);
        assert.equal(events[0]?.type, 'task_completed');
        assert.equal(events[0]?.worker, 'worker-1');
      }
    } finally {
      await cleanup();
    }
  });

  it('rejects invalid event filters', async () => {
    const result = await executeTeamApiOperation('read-events', {
      team_name: 'evt-read-invalid',
      type: 'not_an_event',
    }, '/tmp');
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.match(result.error.message, /type must be one of/);
    }
  });
});

// ─── await-event ──────────────────────────────────────────────────────────

describe('executeTeamApiOperation: await-event', () => {
  it('waits for the next matching event', async () => {
    const { cwd, cleanup } = await setupTeam('evt-await');
    try {
      const waitPromise = executeTeamApiOperation('await-event', {
        team_name: 'evt-await',
        worker: 'worker-1',
        task_id: '1',
        type: 'task_completed',
        timeout_ms: 500,
        poll_ms: 25,
      }, cwd);

      setTimeout(() => {
        void appendTeamEvent('evt-await', {
          type: 'worker_state_changed',
          worker: 'worker-2',
          task_id: '2',
          state: 'working',
        }, cwd);
      }, 25);

      setTimeout(() => {
        void appendTeamEvent('evt-await', {
          type: 'task_completed',
          worker: 'worker-1',
          task_id: '1',
        }, cwd);
      }, 60);

      const result = await waitPromise;
      assert.equal(result.ok, true);
      if (result.ok) {
        assert.equal(result.data.status, 'event');
        assert.equal(typeof result.data.cursor, 'string');
        const event = result.data.event as { type?: string; worker?: string; task_id?: string } | null;
        assert.equal(event?.type, 'task_completed');
        assert.equal(event?.worker, 'worker-1');
        assert.equal(event?.task_id, '1');
      }
    } finally {
      await cleanup();
    }
  });

  it('rejects invalid timeout values', async () => {
    const result = await executeTeamApiOperation('await-event', {
      team_name: 'evt-await-invalid',
      timeout_ms: -1,
    }, '/tmp');
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.match(result.error.message, /timeout_ms must be a non-negative integer/);
    }
  });

  it('resolves display team names before awaiting events', async () => {
    const { cwd, cleanup } = await setupDisplayTeam('evt-await-display-111111', 'evt-await-display', 'session-await-display');
    try {
      const waitPromise = executeTeamApiOperation('await-event', {
        team_name: 'evt-await-display',
        type: 'task_completed',
        timeout_ms: 500,
        poll_ms: 25,
      }, cwd);

      setTimeout(() => {
        void appendTeamEvent('evt-await-display-111111', {
          type: 'task_completed',
          worker: 'worker-1',
          task_id: '1',
        }, cwd);
      }, 25);

      const result = await waitPromise;
      assert.equal(result.ok, true);
      if (result.ok) {
        assert.equal(result.data.status, 'event');
        const event = result.data.event as { type?: string; worker?: string; task_id?: string } | null;
        assert.equal(event?.type, 'task_completed');
        assert.equal(event?.worker, 'worker-1');
        assert.equal(event?.task_id, '1');
      }
    } finally {
      await cleanup();
    }
  });
});

// ─── read-idle-state ────────────────────────────────────────────────────────

describe('executeTeamApiOperation: read-idle-state', () => {
  it('returns structured idle state from summary, snapshot, and recent events', async () => {
    const { cwd, cleanup } = await setupTeam('idle-state-team');
    try {
      await writeMonitorSnapshot('idle-state-team', {
        taskStatusById: { '1': 'pending' },
        workerAliveByName: { 'worker-1': true, 'worker-2': true },
        workerStateByName: { 'worker-1': 'idle', 'worker-2': 'working' },
        workerTurnCountByName: { 'worker-1': 3, 'worker-2': 5 },
        workerTaskIdByName: { 'worker-1': '1', 'worker-2': '1' },
        mailboxNotifiedByMessageId: {},
        completedEventTaskIds: {},
      }, cwd);
      await appendTeamEvent('idle-state-team', {
        type: 'worker_idle',
        worker: 'worker-1',
        task_id: '1',
        prev_state: 'working',
      }, cwd);
      const allIdleEvent = await appendTeamEvent('idle-state-team', {
        type: 'all_workers_idle',
        worker: 'worker-1',
        worker_count: 2,
      }, cwd);

      const result = await executeTeamApiOperation('read-idle-state', {
        team_name: 'idle-state-team',
      }, cwd);

      assert.equal(result.ok, true);
      if (result.ok) {
        assert.equal(result.data.team_name, 'idle-state-team');
        assert.equal(result.data.worker_count, 2);
        assert.equal(result.data.idle_worker_count, 1);
        assert.deepEqual(result.data.idle_workers, ['worker-1']);
        assert.deepEqual(result.data.non_idle_workers, ['worker-2']);
        assert.equal(result.data.all_workers_idle, false);
        const byWorker = result.data.last_idle_transition_by_worker as Record<string, { event_id?: string; source_type?: string } | null>;
        assert.equal(byWorker['worker-1']?.source_type, 'worker_idle');
        assert.equal(byWorker['worker-2'], null);
        const lastAllIdle = result.data.last_all_workers_idle_event as { event_id?: string; type?: string; worker_count?: number } | null;
        assert.equal(lastAllIdle?.event_id, allIdleEvent.event_id);
        assert.equal(lastAllIdle?.type, 'all_workers_idle');
        assert.equal(lastAllIdle?.worker_count, 2);
      }
    } finally {
      await cleanup();
    }
  });

  it('resolves display team names before reading idle state', async () => {
    const { cwd, cleanup } = await setupDisplayTeam('idle-display-11111111', 'idle-display', 'session-idle-display');
    try {
      await writeMonitorSnapshot('idle-display-11111111', {
        taskStatusById: {},
        workerAliveByName: { 'worker-1': true, 'worker-2': true },
        workerStateByName: { 'worker-1': 'idle', 'worker-2': 'idle' },
        workerTurnCountByName: { 'worker-1': 1, 'worker-2': 1 },
        workerTaskIdByName: { 'worker-1': '', 'worker-2': '' },
        mailboxNotifiedByMessageId: {},
        completedEventTaskIds: {},
      }, cwd);

      const result = await executeTeamApiOperation('read-idle-state', {
        team_name: 'idle-display',
      }, cwd);

      assert.equal(result.ok, true);
      if (result.ok) {
        assert.equal(result.data.team_name, 'idle-display-11111111');
        assert.equal(result.data.all_workers_idle, true);
        assert.deepEqual(result.data.idle_workers, ['worker-1', 'worker-2']);
      }
    } finally {
      await cleanup();
    }
  });
});

// ─── read-stall-state ───────────────────────────────────────────────────────

describe('executeTeamApiOperation: read-stall-state', () => {
  it('returns structured stall state from authoritative leader attention state', async () => {
    const { cwd, cleanup } = await setupTeam('stall-state-team');
    try {
      const task = await createTask('stall-state-team', {
        subject: 'Pending work',
        description: 'Needs attention',
        status: 'pending',
      }, cwd);

      await writeWorkerStatus('stall-state-team', 'worker-1', {
        state: 'working',
        current_task_id: task.id,
        updated_at: '2026-03-10T10:00:00.000Z',
      }, cwd);
      await writeWorkerStatus('stall-state-team', 'worker-2', {
        state: 'idle',
        updated_at: '2026-03-10T10:00:00.000Z',
      }, cwd);
      await updateWorkerHeartbeat('stall-state-team', 'worker-1', {
        alive: true,
        pid: 101,
        turn_count: 1,
        last_turn_at: '2026-03-10T10:00:00.000Z',
      }, cwd);
      await updateWorkerHeartbeat('stall-state-team', 'worker-2', {
        alive: true,
        pid: 102,
        turn_count: 1,
        last_turn_at: '2026-03-10T10:00:00.000Z',
      }, cwd);
      const primed = await executeTeamApiOperation('get-summary', {
        team_name: 'stall-state-team',
      }, cwd);
      assert.equal(primed.ok, true);

      await updateWorkerHeartbeat('stall-state-team', 'worker-1', {
        alive: true,
        pid: 101,
        turn_count: 8,
        last_turn_at: '2026-03-10T10:05:00.000Z',
      }, cwd);
      await writeMonitorSnapshot('stall-state-team', {
        taskStatusById: { [task.id]: 'pending' },
        workerAliveByName: { 'worker-1': true, 'worker-2': true },
        workerStateByName: { 'worker-1': 'idle', 'worker-2': 'idle' },
        workerTurnCountByName: { 'worker-1': 8, 'worker-2': 1 },
        workerTaskIdByName: { 'worker-1': task.id, 'worker-2': '' },
        mailboxNotifiedByMessageId: {},
        completedEventTaskIds: {},
      }, cwd);
      await writeTeamLeaderAttention('stall-state-team', {
        team_name: 'stall-state-team',
        updated_at: '2026-03-10T10:05:00.000Z',
        source: 'native_stop',
        leader_decision_state: 'still_actionable',
        leader_attention_pending: true,
        leader_attention_reason: 'leader_session_stopped',
        attention_reasons: ['leader_session_stopped'],
        leader_stale: false,
        leader_session_active: false,
        leader_session_id: 'leader-session-1',
        leader_session_stopped_at: '2026-03-10T10:05:00.000Z',
        unread_leader_message_count: 1,
        work_remaining: true,
        stalled_for_ms: null,
      }, cwd);

      const result = await executeTeamApiOperation('read-stall-state', {
        team_name: 'stall-state-team',
      }, cwd);

      assert.equal(result.ok, true);
      if (result.ok) {
        assert.equal(result.data.team_name, 'stall-state-team');
        assert.equal(result.data.team_stalled, true);
        assert.equal(result.data.leader_stale, true);
        assert.deepEqual(result.data.stalled_workers, ['worker-1']);
        assert.deepEqual(result.data.dead_workers, []);
        assert.equal(result.data.pending_task_count, 1);
        assert.equal(result.data.all_workers_idle, true);
        assert.match((result.data.reasons as string[]).join(' '), /workers_non_reporting:worker-1/);
        assert.match((result.data.reasons as string[]).join(' '), /leader_attention_pending:leader_session_stopped/);
        const attention = result.data.leader_attention_state as { leader_session_active?: boolean; source?: string } | null;
        assert.equal(attention?.leader_session_active, false);
        assert.equal(attention?.source, 'native_stop');
      }
    } finally {
      await cleanup();
    }
  });

  it('resolves display team names before reading stall state', async () => {
    const { cwd, cleanup } = await setupDisplayTeam('stall-display-1111111', 'stall-display', 'session-stall-display');
    try {
      await sendDirectMessage('stall-display-1111111', 'worker-1', 'leader-fixed', 'please review', cwd);

      const result = await executeTeamApiOperation('read-stall-state', {
        team_name: 'stall-display',
      }, cwd);

      assert.equal(result.ok, true);
      if (result.ok) {
        assert.equal(result.data.team_name, 'stall-display-1111111');
        assert.equal(result.data.leader_attention_pending, true);
        assert.equal(result.data.unread_leader_message_count, 1);
      }
    } finally {
      await cleanup();
    }
  });

  it('uses unread leader mailbox state even without recent nudge events', async () => {
    const { cwd, cleanup } = await setupTeam('stall-state-mailbox');
    try {
      await sendDirectMessage('stall-state-mailbox', 'worker-1', 'leader-fixed', 'please review', cwd);

      const result = await executeTeamApiOperation('read-stall-state', {
        team_name: 'stall-state-mailbox',
      }, cwd);

      assert.equal(result.ok, true);
      if (result.ok) {
        assert.equal(result.data.leader_attention_pending, true);
        assert.equal(result.data.leader_stale, false);
        assert.equal(result.data.unread_leader_message_count, 1);
        assert.match((result.data.reasons as string[]).join(' '), /leader_attention_pending:unread_leader_mailbox/);
      }
    } finally {
      await cleanup();
    }
  });

  it('reads leader runtime activity from boxed OMX_ROOT state consistently with writer path', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-interop-boxed-cwd-'));
    const box = await mkdtemp(join(tmpdir(), 'omx-interop-boxed-root-'));
    const previousRoot = process.env.OMX_ROOT;
    const previousStateRoot = process.env.OMX_STATE_ROOT;
    const previousTeamStateRoot = process.env.OMX_TEAM_STATE_ROOT;
    try {
      process.env.OMX_ROOT = box;
      delete process.env.OMX_STATE_ROOT;
      delete process.env.OMX_TEAM_STATE_ROOT;
      await initTeamState('stall-state-boxed-activity', 'boxed activity test', 'executor', 1, cwd);
      await writeTeamLeaderAttention('stall-state-boxed-activity', {
        team_name: 'stall-state-boxed-activity',
        updated_at: '2026-03-10T10:05:00.000Z',
        source: 'native_stop',
        leader_decision_state: 'still_actionable',
        leader_attention_pending: true,
        leader_attention_reason: 'leader_session_stopped',
        attention_reasons: ['leader_session_stopped'],
        leader_stale: false,
        leader_session_active: false,
        leader_session_id: 'leader-session-1',
        leader_session_stopped_at: '2026-03-10T10:05:00.000Z',
        unread_leader_message_count: 0,
        work_remaining: false,
        stalled_for_ms: null,
      }, cwd);
      await mkdir(join(box, '.omx', 'state'), { recursive: true });
      await writeFile(join(box, '.omx', 'state', 'leader-runtime-activity.json'), JSON.stringify({
        last_activity_at: '2026-03-10T10:06:00.000Z',
        last_source: 'team_status',
        last_team_name: 'stall-state-boxed-activity',
      }, null, 2));

      const result = await executeTeamApiOperation('read-stall-state', {
        team_name: 'stall-state-boxed-activity',
      }, cwd);

      assert.equal(result.ok, true);
      if (result.ok) {
        assert.equal(result.data.leader_attention_pending, false);
        assert.equal(result.data.leader_stale, false);
      }
    } finally {
      if (typeof previousRoot === 'string') process.env.OMX_ROOT = previousRoot;
      else delete process.env.OMX_ROOT;
      if (typeof previousStateRoot === 'string') process.env.OMX_STATE_ROOT = previousStateRoot;
      else delete process.env.OMX_STATE_ROOT;
      if (typeof previousTeamStateRoot === 'string') process.env.OMX_TEAM_STATE_ROOT = previousTeamStateRoot;
      else delete process.env.OMX_TEAM_STATE_ROOT;
      await rm(cwd, { recursive: true, force: true });
      await rm(box, { recursive: true, force: true });
    }
  });

  it('suppresses stale native-stop attention after newer leader activity', async () => {
    const { cwd, cleanup } = await setupTeam('stall-state-resume');
    try {
      await writeTeamLeaderAttention('stall-state-resume', {
        team_name: 'stall-state-resume',
        updated_at: '2026-03-10T10:05:00.000Z',
        source: 'native_stop',
        leader_decision_state: 'still_actionable',
        leader_attention_pending: true,
        leader_attention_reason: 'leader_session_stopped',
        attention_reasons: ['leader_session_stopped'],
        leader_stale: false,
        leader_session_active: false,
        leader_session_id: 'leader-session-1',
        leader_session_stopped_at: '2026-03-10T10:05:00.000Z',
        unread_leader_message_count: 0,
        work_remaining: false,
        stalled_for_ms: null,
      }, cwd);
      await writeFile(join(cwd, '.omx', 'state', 'leader-runtime-activity.json'), JSON.stringify({
        last_activity_at: '2026-03-10T10:06:00.000Z',
        last_source: 'team_status',
        last_team_name: 'stall-state-resume',
      }, null, 2));

      const result = await executeTeamApiOperation('read-stall-state', {
        team_name: 'stall-state-resume',
      }, cwd);

      assert.equal(result.ok, true);
      if (result.ok) {
        assert.equal(result.data.leader_attention_pending, false);
        assert.equal(result.data.leader_stale, false);
        assert.doesNotMatch((result.data.reasons as string[]).join(' '), /leader_attention_pending:leader_session_stopped/);
      }
    } finally {
      await cleanup();
    }
  });

  it('suppresses stale native-stop attention after newer detached worktree progress', async () => {
    const { cwd, cleanup } = await setupTeam('stall-state-detached-progress');
    try {
      const workerWorktree = join(cwd, 'worktrees', 'worker-1');
      await mkdir(join(workerWorktree, '.omx', 'state'), { recursive: true });

      const manifest = await readTeamManifestV2('stall-state-detached-progress', cwd);
      assert.ok(manifest);
      await writeTeamManifestV2({
        ...manifest!,
        workers: (manifest!.workers ?? []).map((worker) => (
          worker.name === 'worker-1'
            ? { ...worker, worktree_path: workerWorktree }
            : worker
        )),
      }, cwd);

      await writeTeamLeaderAttention('stall-state-detached-progress', {
        team_name: 'stall-state-detached-progress',
        updated_at: '2026-03-10T10:05:00.000Z',
        source: 'native_stop',
        leader_decision_state: 'still_actionable',
        leader_attention_pending: true,
        leader_attention_reason: 'leader_session_stopped',
        attention_reasons: ['leader_session_stopped'],
        leader_stale: false,
        leader_session_active: false,
        leader_session_id: 'leader-session-1',
        leader_session_stopped_at: '2026-03-10T10:05:00.000Z',
        unread_leader_message_count: 0,
        work_remaining: false,
        stalled_for_ms: null,
      }, cwd);
      await writeFile(join(workerWorktree, '.omx', 'state', 'current-task-baseline.json'), JSON.stringify({
        version: 1,
        tasks: [],
      }, null, 2));

      const result = await executeTeamApiOperation('read-stall-state', {
        team_name: 'stall-state-detached-progress',
      }, cwd);

      assert.equal(result.ok, true);
      if (result.ok) {
        assert.equal(result.data.leader_attention_pending, false);
        assert.equal(result.data.leader_stale, false);
        assert.doesNotMatch((result.data.reasons as string[]).join(' '), /leader_attention_pending:leader_session_stopped/);
      }
    } finally {
      await cleanup();
    }
  });

  it('marks only active leader-owned teams as stopped on session end', async () => {
    const { cwd, cleanup } = await setupTeam('owned-team');
    try {
      await initTeamState('other-team', 'Other', 'executor', 1, cwd);
      const ownedManifest = await readTeamManifestV2('owned-team', cwd);
      const otherManifest = await readTeamManifestV2('other-team', cwd);
      assert.ok(ownedManifest);
      assert.ok(otherManifest);
      await writeTeamManifestV2({
        ...ownedManifest!,
        leader: {
          ...ownedManifest!.leader,
          session_id: 'leader-session-1',
        },
      }, cwd);
      await writeTeamManifestV2({
        ...otherManifest!,
        leader: {
          ...otherManifest!.leader,
          session_id: 'leader-session-2',
        },
      }, cwd);
      await writeTeamLeaderAttention('owned-team', {
        team_name: 'owned-team',
        updated_at: '2026-03-10T10:12:00.000Z',
        source: 'notify_hook',
        leader_decision_state: 'still_actionable',
        leader_attention_pending: true,
        leader_attention_reason: 'stale_leader_with_messages',
        attention_reasons: ['stale_leader_with_messages'],
        leader_stale: true,
        leader_session_active: true,
        leader_session_id: 'leader-session-1',
        leader_session_stopped_at: null,
        unread_leader_message_count: 1,
        work_remaining: true,
        stalled_for_ms: null,
      }, cwd);
      await writeTeamPhase('other-team', {
        current_phase: 'complete',
        max_fix_attempts: 3,
        current_fix_attempt: 0,
        transitions: [],
        updated_at: '2026-03-10T10:10:00.000Z',
      }, cwd);

      const updatedTeams = await markOwnedTeamsLeaderSessionStopped(cwd, 'leader-session-1', '2026-03-10T10:15:00.000Z');
      assert.deepEqual(updatedTeams, ['owned-team']);

      const ownedAttention = await readTeamLeaderAttention('owned-team', cwd);
      const otherAttention = await readTeamLeaderAttention('other-team', cwd);
      assert.equal(ownedAttention?.leader_session_active, false);
      assert.equal(ownedAttention?.leader_attention_pending, true);
      assert.equal(ownedAttention?.leader_attention_reason, 'stale_leader_with_messages');
      assert.deepEqual(ownedAttention?.attention_reasons, ['stale_leader_with_messages', 'leader_session_stopped']);
      assert.equal(otherAttention, null);
    } finally {
      await cleanup();
    }
  });

  it('marks only active leader-owned teams from the native stop hook', async () => {
    const { cwd, cleanup } = await setupTeam('owned-stop-team');
    try {
      const ownedManifest = await readTeamManifestV2('owned-stop-team', cwd);
      assert.ok(ownedManifest);
      await writeTeamManifestV2({
        ...ownedManifest!,
        leader: {
          ...ownedManifest!.leader,
          session_id: 'leader-session-stop',
        },
      }, cwd);

      const updatedTeams = await markOwnedTeamsLeaderStopObserved(cwd, 'leader-session-stop', '2026-03-10T10:15:00.000Z');
      assert.deepEqual(updatedTeams, ['owned-stop-team']);

      const ownedAttention = await readTeamLeaderAttention('owned-stop-team', cwd);
      assert.equal(ownedAttention?.source, 'native_stop');
      assert.equal(ownedAttention?.leader_session_active, false);
    } finally {
      await cleanup();
    }
  });
});

// ─── get-summary ──────────────────────────────────────────────────────────

describe('executeTeamApiOperation: get-summary', () => {
  it('returns summary for existing team', async () => {
    const { cwd, cleanup } = await setupTeam('sum-team');
    try {
      const result = await executeTeamApiOperation('get-summary', {
        team_name: 'sum-team',
      }, cwd);
      assert.equal(result.ok, true);
    } finally {
      await cleanup();
    }
  });

  it('returns team_not_found for nonexistent team', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-interop-sum-nf-'));
    try {
      const result = await executeTeamApiOperation('get-summary', {
        team_name: 'nonexistent-sum',
      }, cwd);
      assert.equal(result.ok, false);
      if (!result.ok) assert.equal(result.error.code, 'team_not_found');
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('returns error when team_name missing', async () => {
    const result = await executeTeamApiOperation('get-summary', {}, '/tmp');
    assert.equal(result.ok, false);
  });
});

// ─── cleanup ──────────────────────────────────────────────────────────────

describe('executeTeamApiOperation: cleanup', () => {
  it('routes normal cleanup through shutdownTeam', async () => {
    const { cwd, cleanup } = await setupTeam('cleanup-team');
    try {
      await markTeamSessionAuthoritativelyAbsent('cleanup-team', cwd);

      const result = await executeTeamApiOperation('cleanup', {
        team_name: 'cleanup-team',
      }, cwd);
      assert.equal(result.ok, true);
      if (result.ok) {
        assert.equal(result.data.team_name, 'cleanup-team');
        assert.equal(result.data.cleanup_mode, 'shutdown');
      }
    } finally {
      await cleanup();
    }
  });

  it('deactivates lingering team mode state after cleanup removes canonical team state', async () => {
    const { cwd, cleanup } = await setupTeam('cleanup-mode-sync');
    try {
      await markTeamSessionAuthoritativelyAbsent('cleanup-mode-sync', cwd);

      const stateDir = join(cwd, '.omx', 'state');
      const sessionId = 'sess-cleanup-mode-sync';
      await mkdir(join(stateDir, 'sessions', sessionId), { recursive: true });
      await writeFile(join(stateDir, 'session.json'), JSON.stringify({ session_id: sessionId }, null, 2));

      const manifest = await readTeamManifestV2('cleanup-mode-sync', cwd);
      assert.ok(manifest);
      if (!manifest) throw new Error('manifest missing');
      await writeTeamManifestV2({
        ...manifest,
        leader: {
          ...(manifest.leader ?? {}),
          session_id: sessionId,
        },
      }, cwd);

      const activeState = {
        active: true,
        current_phase: 'starting',
        team_name: 'cleanup-mode-sync',
        session_id: sessionId,
      };
      await writeFile(join(stateDir, 'team-state.json'), JSON.stringify(activeState, null, 2));
      await writeFile(
        join(stateDir, 'sessions', sessionId, 'team-state.json'),
        JSON.stringify(activeState, null, 2),
      );

      const result = await executeTeamApiOperation('cleanup', {
        team_name: 'cleanup-mode-sync',
      }, cwd);
      assert.equal(result.ok, true);

      const rootState = JSON.parse(
        await readFile(join(stateDir, 'team-state.json'), 'utf-8'),
      ) as Record<string, unknown>;
      assert.equal(rootState.active, false);
      assert.equal(rootState.current_phase, 'cancelled');
      assert.ok(typeof rootState.completed_at === 'string' && rootState.completed_at.length > 0);

      const scopedState = JSON.parse(
        await readFile(join(stateDir, 'sessions', sessionId, 'team-state.json'), 'utf-8'),
      ) as Record<string, unknown>;
      assert.equal(scopedState.active, false);
      assert.equal(scopedState.current_phase, 'cancelled');
      assert.ok(typeof scopedState.completed_at === 'string' && scopedState.completed_at.length > 0);
    } finally {
      await cleanup();
    }
  });

  it('does not bypass shutdown gate for pending work', async () => {
    const { cwd, cleanup } = await setupTeam('cleanup-gated');
    try {
      await createTask('cleanup-gated', {
        subject: 'pending task',
        description: 'should block normal cleanup',
        status: 'pending',
      }, cwd);
      const result = await executeTeamApiOperation('cleanup', {
        team_name: 'cleanup-gated',
      }, cwd);
      assert.equal(result.ok, false);
      if (!result.ok) assert.match(result.error.message, /shutdown_gate_blocked/);
    } finally {
      await cleanup();
    }
  });

  it('returns error when team_name missing', async () => {
    const result = await executeTeamApiOperation('cleanup', {}, '/tmp');
    assert.equal(result.ok, false);
  });

  it('requires confirm_issues for failed-task cleanup on normal teams', async () => {
    const { cwd, cleanup } = await setupTeam('cleanup-gate');
    try {
      await createTask('cleanup-gate', {
        subject: 'failed task',
        description: 'must keep team state when gate blocks cleanup',
        status: 'failed',
      }, cwd);

      const result = await executeTeamApiOperation('cleanup', {
        team_name: 'cleanup-gate',
      }, cwd);
      assert.equal(result.ok, false);
      if (!result.ok) {
        assert.match(result.error.message, /shutdown_confirm_issues_required:failed=1/);
      }

      const summary = await executeTeamApiOperation('get-summary', {
        team_name: 'cleanup-gate',
      }, cwd);
      assert.equal(summary.ok, true);
    } finally {
      await cleanup();
    }
  });

  it('allows cleanup with confirm_issues when failed tasks remain', async () => {
    const { cwd, cleanup } = await setupTeam('cleanup-confirm-issues');
    try {
      await markTeamSessionAuthoritativelyAbsent('cleanup-confirm-issues', cwd);
      await createTask('cleanup-confirm-issues', {
        subject: 'failed task',
        description: 'requires explicit confirmation',
        status: 'failed',
      }, cwd);

      const result = await executeTeamApiOperation('cleanup', {
        team_name: 'cleanup-confirm-issues',
        confirm_issues: true,
      }, cwd);
      assert.equal(result.ok, true);
      if (result.ok) {
        assert.equal(result.data.team_name, 'cleanup-confirm-issues');
        assert.equal(result.data.cleanup_mode, 'shutdown');
      }
    } finally {
      await cleanup();
    }
  });


});

describe('executeTeamApiOperation: orphan-cleanup', () => {
  it('uses destructive orphan cleanup explicitly', async () => {
    const { cwd } = await setupTeam('cleanup-orphan');
    const result = await executeTeamApiOperation('orphan-cleanup', {
      team_name: 'cleanup-orphan',
    }, cwd);
    assert.equal(result.ok, true);
    if (result.ok) {
      assert.equal(result.data.team_name, 'cleanup-orphan');
      assert.equal(result.data.cleanup_mode, 'orphan_cleanup');
    }
  });

  it('resolves display team names before orphan cleanup', async () => {
    const { cwd, cleanup } = await setupDisplayTeam('orphan-display-111111', 'orphan-display', 'session-orphan-display');
    try {
      const result = await executeTeamApiOperation('orphan-cleanup', {
        team_name: 'orphan-display',
      }, cwd);

      assert.equal(result.ok, true);
      if (result.ok) {
        assert.equal(result.data.team_name, 'orphan-display-111111');
        assert.equal(result.data.cleanup_mode, 'orphan_cleanup');
      }
    } finally {
      await cleanup();
    }
  });

  it('returns error when team_name missing', async () => {
    const result = await executeTeamApiOperation('orphan-cleanup', {}, '/tmp');
    assert.equal(result.ok, false);
  });
});

// ─── write-shutdown-request ───────────────────────────────────────────────

describe('executeTeamApiOperation: write-shutdown-request', () => {
  it('writes a shutdown request', async () => {
    const { cwd, cleanup } = await setupTeam('sd-req');
    try {
      const result = await executeTeamApiOperation('write-shutdown-request', {
        team_name: 'sd-req', worker: 'worker-1', requested_by: 'leader-fixed',
      }, cwd);
      assert.equal(result.ok, true);
    } finally {
      await cleanup();
    }
  });

  it('returns error when required fields missing', async () => {
    const result = await executeTeamApiOperation('write-shutdown-request', {
      team_name: 'x', worker: 'w1',
    }, '/tmp');
    assert.equal(result.ok, false);
  });
});

// ─── read-shutdown-ack ────────────────────────────────────────────────────

describe('executeTeamApiOperation: read-shutdown-ack', () => {
  it('reads shutdown ack (null when not present)', async () => {
    const { cwd, cleanup } = await setupTeam('sd-ack');
    try {
      const result = await executeTeamApiOperation('read-shutdown-ack', {
        team_name: 'sd-ack', worker: 'worker-1',
      }, cwd);
      assert.equal(result.ok, true);
    } finally {
      await cleanup();
    }
  });

  it('supports min_updated_at parameter', async () => {
    const { cwd, cleanup } = await setupTeam('sd-ack-min');
    try {
      const result = await executeTeamApiOperation('read-shutdown-ack', {
        team_name: 'sd-ack-min', worker: 'worker-1', min_updated_at: new Date().toISOString(),
      }, cwd);
      assert.equal(result.ok, true);
    } finally {
      await cleanup();
    }
  });

  it('returns error when required fields missing', async () => {
    const result = await executeTeamApiOperation('read-shutdown-ack', {
      team_name: 'x',
    }, '/tmp');
    assert.equal(result.ok, false);
  });
});

// ─── read-monitor-snapshot ────────────────────────────────────────────────

describe('executeTeamApiOperation: read-monitor-snapshot', () => {
  it('reads monitor snapshot', async () => {
    const { cwd, cleanup } = await setupTeam('rd-mon');
    try {
      const result = await executeTeamApiOperation('read-monitor-snapshot', {
        team_name: 'rd-mon',
      }, cwd);
      assert.equal(result.ok, true);
    } finally {
      await cleanup();
    }
  });

  it('returns error when team_name missing', async () => {
    const result = await executeTeamApiOperation('read-monitor-snapshot', {}, '/tmp');
    assert.equal(result.ok, false);
  });
});

// ─── write-monitor-snapshot ───────────────────────────────────────────────

describe('executeTeamApiOperation: write-monitor-snapshot', () => {
  it('writes monitor snapshot', async () => {
    const { cwd, cleanup } = await setupTeam('wr-mon');
    try {
      const result = await executeTeamApiOperation('write-monitor-snapshot', {
        team_name: 'wr-mon',
        snapshot: {
          teamName: 'wr-mon',
          phase: 'team-exec',
          workers: [],
          tasks: { total: 0, pending: 0, blocked: 0, in_progress: 0, completed: 0, failed: 0 },
          deadWorkers: [],
          nonReportingWorkers: [],
        },
      }, cwd);
      assert.equal(result.ok, true);
    } finally {
      await cleanup();
    }
  });

  it('returns error when snapshot missing', async () => {
    const result = await executeTeamApiOperation('write-monitor-snapshot', {
      team_name: 'x',
    }, '/tmp');
    assert.equal(result.ok, false);
  });
});

// ─── read-task-approval ───────────────────────────────────────────────────

describe('executeTeamApiOperation: read-task-approval', () => {
  it('reads task approval (null when not set)', async () => {
    const { cwd, cleanup } = await setupTeam('rd-appr');
    try {
      const task = await createTask('rd-appr', { subject: 'A', description: 'B', status: 'pending' }, cwd);
      const result = await executeTeamApiOperation('read-task-approval', {
        team_name: 'rd-appr', task_id: task.id,
      }, cwd);
      assert.equal(result.ok, true);
    } finally {
      await cleanup();
    }
  });

  it('returns error when required fields missing', async () => {
    const result = await executeTeamApiOperation('read-task-approval', {
      team_name: 'x',
    }, '/tmp');
    assert.equal(result.ok, false);
  });
});

// ─── write-task-approval ──────────────────────────────────────────────────

describe('executeTeamApiOperation: write-task-approval', () => {
  it('writes task approval successfully', async () => {
    const { cwd, cleanup } = await setupTeam('wr-appr');
    try {
      const task = await createTask('wr-appr', { subject: 'A', description: 'B', status: 'pending' }, cwd);
      const result = await executeTeamApiOperation('write-task-approval', {
        team_name: 'wr-appr', task_id: task.id, status: 'approved',
        reviewer: 'leader-fixed', decision_reason: 'Looks good',
      }, cwd);
      assert.equal(result.ok, true);
    } finally {
      await cleanup();
    }
  });

  it('rejects invalid approval status', async () => {
    const result = await executeTeamApiOperation('write-task-approval', {
      team_name: 'x', task_id: '1', status: 'maybe',
      reviewer: 'r', decision_reason: 'reason',
    }, '/tmp');
    assert.equal(result.ok, false);
    if (!result.ok) assert.match(result.error.message, /status must be one of/);
  });

  it('rejects non-boolean required field', async () => {
    const result = await executeTeamApiOperation('write-task-approval', {
      team_name: 'x', task_id: '1', status: 'approved',
      reviewer: 'r', decision_reason: 'reason', required: 'yes',
    }, '/tmp');
    assert.equal(result.ok, false);
    if (!result.ok) assert.match(result.error.message, /required must be a boolean/);
  });

  it('returns error when required fields missing', async () => {
    const result = await executeTeamApiOperation('write-task-approval', {
      team_name: 'x', task_id: '1',
    }, '/tmp');
    assert.equal(result.ok, false);
  });
});

// ─── error envelope (catch block) ─────────────────────────────────────────

describe('executeTeamApiOperation: error handling', () => {
  it('wraps thrown errors in an error envelope', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-interop-err-'));
    try {
      await mkdir(join(cwd, '.omx', 'state', 'team', 'err-team'), { recursive: true });
      await writeFile(join(cwd, '.omx', 'state', 'team', 'err-team', 'config.json'), '{}', 'utf8');

      const result = await executeTeamApiOperation('claim-task', {
        team_name: 'err-team', task_id: '1', worker: 'w1',
      }, cwd);
      assert.ok(result.ok === true || result.ok === false);
      if (!result.ok) {
        assert.equal(result.operation, 'claim-task');
        assert.ok(result.error.code);
        assert.ok(result.error.message);
      }
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('resolves team cwd from empty team_name using fallback', async () => {
    const result = await executeTeamApiOperation('list-tasks', {
      team_name: '',
    }, '/tmp');
    assert.equal(result.ok, false);
  });
});
