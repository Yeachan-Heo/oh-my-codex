import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { __setCrossProcessPublishBarrierForTest, __setCrossProcessQuarantineBarrierForTest, consumeDirectChildReopenContext, CrossProcessLockLostError, SILVER_RULE_GUIDANCE, buildSubagentResumeLedger, CROSS_PROCESS_LOCK_ARTIFACT_SWEEP_CAP, CROSS_PROCESS_LOCK_LEASE_MS, createSubagentTrackingState, crossProcessLockPath, DESCRIPTIVE_ADAPTED_PROVENANCE, fenceNativeSubagentAuthorities, forceGlobalAuthorityDenial, recordNativeSubagentAuthorityObservation, recordProvenSubagentTurnForSession, recordSubagentTurn, recordSubagentTurnForSession, NATIVE_SUBAGENT_PROVENANCE, readProcessStartIdentity, readSubagentTrackingState, readSubagentTrackingStateStrict, repairPersistedRootIdentity, revokeNativeSubagentAuthorities, selectReusableSubagentEntry, subagentTrackingPath, summarizeSubagentSession, withCrossProcessFileLockSync, writeSubagentTrackingState } from '../tracker.js';
import { LEADER_CONDUCTOR_BLOCK, LEADER_CONDUCTOR_COMPLETE_GUIDANCE, LEADER_CONDUCTOR_SILVER_RULE } from '../../leader/contract.js';
import { NATIVE_SUBAGENT_ROLE_ROUTING_MARKER_FILE, readRoleRoutingMarker, writeRoleRoutingMarker } from '../role-routing-marker.js';

const CROSS_PROCESS_LOCK_HOLDER_SOURCE = `
  const tracker = await import(process.env.OMX_TRACKER_MODULE_URL ?? '');
  const { existsSync, writeFileSync } = await import('node:fs');
  const resourcePath = process.env.OMX_LOCK_RESOURCE_PATH ?? '';
  const readyPath = process.env.OMX_LOCK_READY_PATH ?? '';
  const releasePath = process.env.OMX_LOCK_RELEASE_PATH ?? '';
  const publicationPath = process.env.OMX_LOCK_PUBLICATION_PATH ?? '';
  const waitArray = new Int32Array(new SharedArrayBuffer(4));

  tracker.withCrossProcessFileLockSync(resourcePath, () => {
    if (publicationPath) writeFileSync(publicationPath, 'successor\\n');
    writeFileSync(readyPath, 'ready\\n');
    const deadline = Date.now() + 5_000;
    while (!existsSync(releasePath)) {
      if (Date.now() >= deadline) throw new Error('Timed out waiting to release successor lock');
      Atomics.wait(waitArray, 0, 0, 5);
    }
  });
`;

const AUTHORITY_COMPETITOR_SOURCE = `
  const tracker = await import(process.env.OMX_TRACKER_MODULE_URL ?? '');
  const { writeFileSync } = await import('node:fs');
  const cwd = process.env.OMX_AUTHORITY_CWD ?? '';
  const readyPath = process.env.OMX_AUTHORITY_READY_PATH ?? '';
  const resultPath = process.env.OMX_AUTHORITY_RESULT_PATH ?? '';
  const operation = process.env.OMX_AUTHORITY_OPERATION ?? '';
  const waitArray = new Int32Array(new SharedArrayBuffer(4));
  let observedContention = false;
  for (let attempt = 0; attempt < 200; attempt += 1) {
    try {
      const result = operation === 'reopen'
        ? tracker.consumeDirectChildReopenContext(cwd, { sessionId: 'canonical', rootNativeSessionId: 'root', source: 'resume' })
        : tracker.recordNativeSubagentAuthorityObservation(cwd, { sessionIds: ['canonical', 'other-root'], childThreadId: 'child', parentThreadId: 'other-root', rootNativeSessionId: 'other-root', authorityEvidence: 'valid' });
      writeFileSync(resultPath, JSON.stringify({ observedContention, result: operation === 'reopen' ? result : 'revoked' }));
      process.exit(0);
    } catch {
      if (!observedContention) {
        observedContention = true;
        writeFileSync(readyPath, 'contended\\n');
      }
      Atomics.wait(waitArray, 0, 0, 25);
    }
  }
  throw new Error('Authority competitor never acquired the released lock');
`;

function spawnAuthorityCompetitor(cwd: string, operation: 'reopen' | 'revoke', readyPath: string, resultPath: string) {
  return spawn(process.execPath, ['--input-type=module', '--eval', AUTHORITY_COMPETITOR_SOURCE], {
    env: {
      ...process.env,
      OMX_TRACKER_MODULE_URL: new URL('../tracker.js', import.meta.url).href,
      OMX_AUTHORITY_CWD: cwd,
      OMX_AUTHORITY_OPERATION: operation,
      OMX_AUTHORITY_READY_PATH: readyPath,
      OMX_AUTHORITY_RESULT_PATH: resultPath,
    },
  });
}

function crossProcessLockClaim(
  token: string,
  pid: number,
  acquiredAtMs: number,
  host = hostname(),
  pidStartId?: string,
): string {
  return `${JSON.stringify({
    token,
    pid,
    host,
    acquired_at: new Date(acquiredAtMs).toISOString(),
    ...(pidStartId ? { pid_start_id: pidStartId } : {}),
  })}\n`;
}

function spawnCrossProcessLockHolder(
  resourcePath: string,
  readyPath: string,
  releasePath: string,
  publicationPath?: string,
) {
  return spawn(process.execPath, ['--input-type=module', '--eval', CROSS_PROCESS_LOCK_HOLDER_SOURCE], {
    env: {
      ...process.env,
      OMX_TRACKER_MODULE_URL: new URL('../tracker.js', import.meta.url).href,
      OMX_LOCK_RESOURCE_PATH: resourcePath,
      OMX_LOCK_READY_PATH: readyPath,
      OMX_LOCK_RELEASE_PATH: releasePath,
      ...(publicationPath ? { OMX_LOCK_PUBLICATION_PATH: publicationPath } : {}),
    },
  });
}

function waitForFileSync(path: string, timeoutMs = 1_000): void {
  const waitArray = new Int32Array(new SharedArrayBuffer(4));
  const deadline = Date.now() + timeoutMs;
  while (!existsSync(path)) {
    if (Date.now() >= deadline) throw new Error(`Timed out waiting for ${path}`);
    Atomics.wait(waitArray, 0, 0, 5);
  }
}

async function waitForChildExit(child: ReturnType<typeof spawn>): Promise<void> {
  if (child.exitCode !== null) return;
  await new Promise<void>((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', (code) => code === 0 ? resolve() : reject(new Error(`Lock-owner child exited with code ${code}`)));
  });
}

async function stopChild(child: ReturnType<typeof spawn> | undefined): Promise<void> {
  if (!child || child.exitCode !== null) return;
  await new Promise<void>((resolve) => {
    child.once('exit', resolve);
    child.kill();
  });
}

describe('subagents/tracker', () => {
  it('tracks leader and subagent threads per session and computes active windows', () => {
    let state = createSubagentTrackingState();
    state = recordSubagentTurn(state, {
      sessionId: 'sess-1',
      threadId: 'leader-thread',
      turnId: 'turn-1',
      timestamp: '2026-03-17T00:00:00.000Z',
      mode: 'ralph',
    });
    state = recordSubagentTurn(state, {
      sessionId: 'sess-1',
      threadId: 'sub-thread-1',
      turnId: 'turn-2',
      timestamp: '2026-03-17T00:00:30.000Z',
      mode: 'ralph',
    });
    state = recordSubagentTurn(state, {
      sessionId: 'sess-1',
      threadId: 'sub-thread-2',
      turnId: 'turn-3',
      timestamp: '2026-03-17T00:01:00.000Z',
      mode: 'ralph',
    });

    const active = summarizeSubagentSession(state, 'sess-1', {
      now: '2026-03-17T00:01:15.000Z',
      activeWindowMs: 60_000,
    });
    assert.deepEqual(active, {
      sessionId: 'sess-1',
      leaderThreadId: 'leader-thread',
      allThreadIds: ['leader-thread', 'sub-thread-1', 'sub-thread-2'],
      allSubagentThreadIds: ['sub-thread-1', 'sub-thread-2'],
      activeSubagentThreadIds: ['sub-thread-1', 'sub-thread-2'],
      savedSubagents: [
        {
          agentId: 'sub-thread-1',
          threadId: 'sub-thread-1',
          role: 'ralph',
          laneId: 'ralph',
          status: 'available',
        },
        {
          agentId: 'sub-thread-2',
          threadId: 'sub-thread-2',
          role: 'ralph',
          laneId: 'ralph',
          status: 'available',
        },
      ],
      updatedAt: '2026-03-17T00:01:00.000Z',
    });

    const drained = summarizeSubagentSession(state, 'sess-1', {
      now: '2026-03-17T00:03:30.000Z',
      activeWindowMs: 60_000,
    });
    assert.deepEqual(drained?.activeSubagentThreadIds, []);
  });

  it('authorizes only attested direct children for persisted reopen', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'omx-3284-tracker-authority-'));
    try {
      const path = subagentTrackingPath(cwd);
      mkdirSync(join(cwd, '.omx', 'state'), { recursive: true });
      writeFileSync(path, JSON.stringify({ schemaVersion: 1, sessions: { root: { session_id: 'root', updated_at: '2026-07-23T00:00:00.000Z', threads: {
        root: { thread_id: 'root', kind: 'subagent', first_seen_at: '2026-07-23T00:00:00.000Z', last_seen_at: '2026-07-23T00:00:00.000Z', turn_count: 1 },
        direct: { thread_id: 'direct', kind: 'subagent', provenance_kind: NATIVE_SUBAGENT_PROVENANCE, direct_child_root_id: 'root', direct_child_parent_id: 'root', status: 'available', first_seen_at: '2026-07-23T00:00:00.000Z', last_seen_at: '2026-07-23T00:00:00.000Z', turn_count: 1 },
        nested: { thread_id: 'nested', kind: 'subagent', provenance_kind: NATIVE_SUBAGENT_PROVENANCE, direct_child_root_id: 'root', direct_child_parent_id: 'direct', status: 'available', first_seen_at: '2026-07-23T00:00:00.000Z', last_seen_at: '2026-07-23T00:00:00.000Z', turn_count: 1 },
        revoked: { thread_id: 'revoked', kind: 'subagent', provenance_kind: NATIVE_SUBAGENT_PROVENANCE, direct_child_root_id: 'root', direct_child_parent_id: 'root', reopen_authority_revoked: true, status: 'available', first_seen_at: '2026-07-23T00:00:00.000Z', last_seen_at: '2026-07-23T00:00:00.000Z', turn_count: 1 },
      } } } }));
      const context = consumeDirectChildReopenContext(cwd, { sessionId: 'root', rootNativeSessionId: 'root', source: 'resume', availableTools: ['resume_agent'] }) ?? '';
      assert.match(context, /resume_agent\("direct"\)/);
      assert.doesNotMatch(context, /resume_agent\("root"\)|resume_agent\("nested"\)|resume_agent\("revoked"\)/);
      const persisted = JSON.parse(readFileSync(path, 'utf8'));
      assert.equal(persisted.sessions.root.threads.direct.resume_requested_at, undefined);
      assert.equal(persisted.sessions.root.threads.root.resume_requested_at, undefined);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('limits conflicting direct-child revocation to the selected root scope', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'omx-3284-tracker-conflict-'));
    try {
      recordNativeSubagentAuthorityObservation(cwd, { sessionIds: ['canonical', 'root-a'], childThreadId: 'child', parentThreadId: 'root-a', rootNativeSessionId: 'root-a' });
      recordNativeSubagentAuthorityObservation(cwd, { sessionIds: ['canonical', 'root-b'], childThreadId: 'child', parentThreadId: 'root-b', rootNativeSessionId: 'root-b' });
      const state = JSON.parse(readFileSync(subagentTrackingPath(cwd), 'utf8'));
      assert.equal(state.sessions.canonical.threads.child.reopen_authority_revoked, true);
      assert.equal(state.sessions['root-a'].threads.child.reopen_authority_revoked, undefined,
        'the prior root partition is outside the newly selected root scope');
      assert.equal(state.sessions['root-b'], undefined, 'conflicting root evidence must not create a positive child row');
      assert.equal(state.sessions.canonical.threads.child.reopen_authority_conflict_reason, 'root_or_parent_mismatch');
      recordNativeSubagentAuthorityObservation(cwd, { sessionIds: ['canonical', 'root-a'], childThreadId: 'child', parentThreadId: 'root-a', rootNativeSessionId: 'root-a' });
      const repaired = JSON.parse(readFileSync(subagentTrackingPath(cwd), 'utf8'));
      assert.equal(repaired.sessions.canonical.threads.child.reopen_authority_revoked, undefined);
      assert.equal(repaired.sessions['root-a'].threads.child.reopen_authority_revoked, undefined);
      assert.match(consumeDirectChildReopenContext(cwd, { sessionId: 'canonical', rootNativeSessionId: 'root-a', source: 'resume', availableTools: ['resume_agent'] }) ?? '', /resume_agent\("child"\)/);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('scopes ID-based revocation to the selected root when thread IDs collide', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'omx-5002-tracker-scoped-revoke-'));
    try {
      for (const [sessionId, rootId] of [['canonical-a', 'root-a'], ['canonical-b', 'root-b']] as const) {
        recordNativeSubagentAuthorityObservation(cwd, {
          sessionIds: [sessionId, rootId], childThreadId: 'shared-child',
          parentThreadId: rootId, rootNativeSessionId: rootId, authorityEvidence: 'valid',
        });
      }

      revokeNativeSubagentAuthorities(cwd, ['shared-child'], 'identity_untrusted', 'root-a');

      const state = JSON.parse(readFileSync(subagentTrackingPath(cwd), 'utf8'));
      assert.equal(state.sessions['canonical-a'].threads['shared-child'].reopen_authority_revoked, true);
      assert.equal(state.sessions['canonical-b'].threads['shared-child'].reopen_authority_revoked, undefined);
      assert.equal(state.sessions['root-b'].threads['shared-child'].reopen_authority_revoked, undefined);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('keeps malformed tracker bytes unchanged across authority reads and writes', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'omx-3284-tracker-malformed-'));
    try {
      const path = subagentTrackingPath(cwd);
      mkdirSync(join(cwd, '.omx', 'state'), { recursive: true });
      const malformed = '{not-json\n';
      writeFileSync(path, malformed);
      assert.throws(() => recordNativeSubagentAuthorityObservation(cwd, { sessionIds: ['root'], childThreadId: 'child', parentThreadId: 'root', rootNativeSessionId: 'root' }));
      assert.match(consumeDirectChildReopenContext(cwd, { sessionId: 'root', rootNativeSessionId: 'root', source: 'resume' }) ?? '', /malformed_tracker_state/);
      assert.equal(readFileSync(path, 'utf8'), malformed);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('denies a leader-colliding attested child without bookkeeping', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'omx-3284-tracker-leader-collision-'));
    try {
      const path = subagentTrackingPath(cwd);
      mkdirSync(join(cwd, '.omx', 'state'), { recursive: true });
      writeFileSync(path, JSON.stringify({ schemaVersion: 1, sessions: { root: { session_id: 'root', leader_thread_id: 'child', updated_at: '2026-07-23T00:00:00.000Z', threads: {
        child: { thread_id: 'child', kind: 'subagent', provenance_kind: NATIVE_SUBAGENT_PROVENANCE, direct_child_root_id: 'root', direct_child_parent_id: 'root', status: 'available', first_seen_at: '2026-07-23T00:00:00.000Z', last_seen_at: '2026-07-23T00:00:00.000Z', turn_count: 1 },
      } } } }));
      assert.equal(consumeDirectChildReopenContext(cwd, { sessionId: 'root', rootNativeSessionId: 'root', source: 'resume' }), null);
      const state = JSON.parse(readFileSync(path, 'utf8'));
      assert.equal(state.sessions.root.threads.child.resume_requested_at, undefined);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('denies malformed valid-JSON authority evidence without rewriting bytes', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'omx-3284-tracker-malformed-authority-'));
    try {
      const path = subagentTrackingPath(cwd);
      mkdirSync(join(cwd, '.omx', 'state'), { recursive: true });
      const raw = JSON.stringify({ schemaVersion: 1, sessions: { root: { session_id: 'root', updated_at: '2026-07-23T00:00:00.000Z', threads: {
        child: { thread_id: 'child', kind: 'subagent', provenance_kind: NATIVE_SUBAGENT_PROVENANCE, direct_child_root_id: 'root', direct_child_parent_id: 'root', reopen_authority_revoked: 'false', status: 'available', first_seen_at: '2026-07-23T00:00:00.000Z', last_seen_at: '2026-07-23T00:00:00.000Z', turn_count: 1 },
      } } } });
      writeFileSync(path, raw);
      assert.match(consumeDirectChildReopenContext(cwd, { sessionId: 'root', rootNativeSessionId: 'root', source: 'resume' }) ?? '', /malformed_tracker_state/);
      assert.equal(readFileSync(path, 'utf8'), raw);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('denies malformed status authority evidence without rewriting bytes', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'omx-3284-tracker-malformed-status-'));
    try {
      const path = subagentTrackingPath(cwd);
      mkdirSync(join(cwd, '.omx', 'state'), { recursive: true });
      const raw = JSON.stringify({ schemaVersion: 1, sessions: { root: { session_id: 'root', updated_at: '2026-07-23T00:00:00.000Z', threads: {
        child: { thread_id: 'child', kind: 'subagent', provenance_kind: NATIVE_SUBAGENT_PROVENANCE, direct_child_root_id: 'root', direct_child_parent_id: 'root', status: 'bogus', first_seen_at: '2026-07-23T00:00:00.000Z', last_seen_at: '2026-07-23T00:00:00.000Z', turn_count: 1 },
      } } } });
      writeFileSync(path, raw);
      assert.match(consumeDirectChildReopenContext(cwd, { sessionId: 'root', rootNativeSessionId: 'root', source: 'resume' }) ?? '', /malformed_tracker_state/);
      assert.equal(readFileSync(path, 'utf8'), raw);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('denies an unattested descriptive correlation view', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'omx-3284-tracker-partial-correlation-'));
    try {
      const path = subagentTrackingPath(cwd);
      mkdirSync(join(cwd, '.omx', 'state'), { recursive: true });
      const common = { thread_id: 'child', kind: 'subagent', status: 'available', first_seen_at: '2026-07-23T00:00:00.000Z', last_seen_at: '2026-07-23T00:00:00.000Z', turn_count: 1 };
      writeFileSync(path, JSON.stringify({ schemaVersion: 1, sessions: {
        canonical: { session_id: 'canonical', updated_at: '2026-07-23T00:00:00.000Z', threads: { child: { ...common, provenance_kind: NATIVE_SUBAGENT_PROVENANCE, direct_child_root_id: 'root', direct_child_parent_id: 'root' } } },
        correlation: { session_id: 'correlation', updated_at: '2026-07-23T00:00:00.000Z', threads: { child: common } },
      } }));
      assert.equal(consumeDirectChildReopenContext(cwd, { sessionId: 'canonical', rootNativeSessionId: 'root', source: 'resume' }), null);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('denies cross-partition authority disagreement', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'omx-3284-tracker-partition-disagreement-'));
    try {
      const path = subagentTrackingPath(cwd);
      mkdirSync(join(cwd, '.omx', 'state'), { recursive: true });
      const thread = { thread_id: 'child', kind: 'subagent', provenance_kind: NATIVE_SUBAGENT_PROVENANCE, direct_child_root_id: 'root', direct_child_parent_id: 'root', status: 'available', first_seen_at: '2026-07-23T00:00:00.000Z', last_seen_at: '2026-07-23T00:00:00.000Z', turn_count: 1 };
      writeFileSync(path, JSON.stringify({ schemaVersion: 1, sessions: {
        canonical: { session_id: 'canonical', updated_at: '2026-07-23T00:00:00.000Z', threads: { child: thread } },
        correlation: { session_id: 'correlation', updated_at: '2026-07-23T00:00:00.000Z', threads: { child: { ...thread, direct_child_root_id: 'foreign', direct_child_parent_id: 'foreign' } } },
      } }));
      assert.equal(consumeDirectChildReopenContext(cwd, { sessionId: 'canonical', rootNativeSessionId: 'root', source: 'resume' }), null);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('preserves attested authority on pointerless descriptive reobservation', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'omx-3284-tracker-pointerless-'));
    try {
      recordNativeSubagentAuthorityObservation(cwd, { sessionIds: ['canonical', 'root'], childThreadId: 'child', parentThreadId: 'root', rootNativeSessionId: 'root' });
      recordNativeSubagentAuthorityObservation(cwd, { sessionIds: ['canonical', 'root'], childThreadId: 'child', parentThreadId: 'root' });
      const state = JSON.parse(readFileSync(subagentTrackingPath(cwd), 'utf8'));
      assert.equal(state.sessions.canonical.threads.child.reopen_authority_revoked, undefined);
      assert.match(consumeDirectChildReopenContext(cwd, { sessionId: 'canonical', rootNativeSessionId: 'root', source: 'resume', availableTools: ['resume_agent'] }) ?? '', /resume_agent\("child"\)/);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('revokes cached authority after an identity-untrusted reobservation', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'omx-3284-tracker-untrusted-reobserve-'));
    try {
      recordNativeSubagentAuthorityObservation(cwd, { sessionIds: ['canonical', 'root'], childThreadId: 'child', parentThreadId: 'root', rootNativeSessionId: 'root', authorityEvidence: 'valid' });
      recordNativeSubagentAuthorityObservation(cwd, { sessionIds: ['canonical', 'root'], childThreadId: 'child', parentThreadId: 'root', authorityEvidence: 'untrusted' });
      const state = JSON.parse(readFileSync(subagentTrackingPath(cwd), 'utf8'));
      assert.equal(state.sessions.canonical.threads.child.reopen_authority_revoked, true);
      assert.equal(state.sessions.root.threads.child.reopen_authority_revoked, true);
      assert.equal(consumeDirectChildReopenContext(cwd, { sessionId: 'canonical', rootNativeSessionId: 'root', source: 'resume' }), null);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('allows legacy adapted descriptive records to coexist with a newly attested child', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'omx-3284-tracker-legacy-coexist-'));
    try {
      const path = subagentTrackingPath(cwd);
      mkdirSync(join(cwd, '.omx', 'state'), { recursive: true });
      writeFileSync(path, JSON.stringify({ schemaVersion: 1, sessions: { canonical: { session_id: 'canonical', updated_at: '2026-07-23T00:00:00.000Z', threads: {
        legacy: { thread_id: 'legacy', kind: 'subagent', provenance_kind: 'adapted', status: 'available', first_seen_at: '2026-07-23T00:00:00.000Z', last_seen_at: '2026-07-23T00:00:00.000Z', turn_count: 1 },
      } } } }));
      recordNativeSubagentAuthorityObservation(cwd, { sessionIds: ['canonical', 'root'], childThreadId: 'child', parentThreadId: 'root', rootNativeSessionId: 'root', authorityEvidence: 'valid' });
      const context = consumeDirectChildReopenContext(cwd, { sessionId: 'canonical', rootNativeSessionId: 'root', source: 'resume', availableTools: ['resume_agent'] }) ?? '';
      assert.match(context, /resume_agent\("child"\)/);
      assert.doesNotMatch(context, /resume_agent\("legacy"\)/);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('ignores a same-child adapted legacy peer when validating a newly attested child', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'omx-3284-tracker-adapted-peer-'));
    try {
      const path = subagentTrackingPath(cwd);
      mkdirSync(join(cwd, '.omx', 'state'), { recursive: true });
      writeFileSync(path, JSON.stringify({ schemaVersion: 1, sessions: {
        correlation: { session_id: 'correlation', updated_at: '2026-07-23T00:00:00.000Z', threads: {
          child: { thread_id: 'child', kind: 'subagent', provenance_kind: DESCRIPTIVE_ADAPTED_PROVENANCE, status: 'available', first_seen_at: '2026-07-23T00:00:00.000Z', last_seen_at: '2026-07-23T00:00:00.000Z', turn_count: 1 },
        } },
      } }));
      recordNativeSubagentAuthorityObservation(cwd, { sessionIds: ['canonical', 'root'], childThreadId: 'child', parentThreadId: 'root', rootNativeSessionId: 'root', authorityEvidence: 'valid' });
      const context = consumeDirectChildReopenContext(cwd, { sessionId: 'canonical', rootNativeSessionId: 'root', source: 'resume', availableTools: ['resume_agent'] }) ?? '';
      assert.match(context, /resume_agent\("child"\)/);
      const persisted = JSON.parse(readFileSync(path, 'utf8'));
      assert.equal(persisted.sessions.correlation.threads.child.provenance_kind, DESCRIPTIVE_ADAPTED_PROVENANCE);
      assert.equal(persisted.sessions.correlation.threads.child.direct_child_root_id, undefined);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('keeps the generic shared writer fail closed on malformed authority bytes', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'omx-3284-tracker-generic-writer-'));
    try {
      const path = subagentTrackingPath(cwd);
      mkdirSync(join(cwd, '.omx', 'state'), { recursive: true });
      const raw = JSON.stringify({ schemaVersion: 1, sessions: { root: { session_id: 'root', updated_at: '2026-07-23T00:00:00.000Z', threads: {
        child: { thread_id: 'child', kind: 'subagent', provenance_kind: NATIVE_SUBAGENT_PROVENANCE, direct_child_root_id: 'root', direct_child_parent_id: 'root', reopen_authority_revoked: 'false', status: 'available', first_seen_at: '2026-07-23T00:00:00.000Z', last_seen_at: '2026-07-23T00:00:00.000Z', turn_count: 1 },
      } } } });
      writeFileSync(path, raw);
      const strict = await readSubagentTrackingStateStrict(cwd);
      assert.equal(strict.ok, false);
      const tolerantState = createSubagentTrackingState();
      await assert.rejects(writeSubagentTrackingState(cwd, tolerantState));
      assert.equal(readFileSync(path, 'utf8'), raw);
      assert.match(consumeDirectChildReopenContext(cwd, { sessionId: 'root', rootNativeSessionId: 'root', source: 'resume' }) ?? '', /malformed_tracker_state/);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('denies a canonical-key-colliding attested child without destructive reclassification', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'omx-3284-tracker-canonical-collision-'));
    try {
      const path = subagentTrackingPath(cwd);
      mkdirSync(join(cwd, '.omx', 'state'), { recursive: true });
      writeFileSync(path, JSON.stringify({ schemaVersion: 1, sessions: { canonical: { session_id: 'canonical', updated_at: '2026-07-23T00:00:00.000Z', threads: {
        canonical: { thread_id: 'canonical', kind: 'subagent', provenance_kind: NATIVE_SUBAGENT_PROVENANCE, direct_child_root_id: 'root', direct_child_parent_id: 'root', resume_requested_at: '2026-07-23T00:02:00.000Z', status: 'available', first_seen_at: '2026-07-23T00:00:00.000Z', last_seen_at: '2026-07-23T00:00:00.000Z', turn_count: 1 },
      } } } }));
      const context = consumeDirectChildReopenContext(cwd, { sessionId: 'canonical', rootNativeSessionId: 'root', source: 'resume' }) ?? '';
      assert.doesNotMatch(context, /resume_agent\("canonical"\)/);
      const persisted = JSON.parse(readFileSync(path, 'utf8'));
      assert.equal(persisted.sessions.canonical.threads.canonical.kind, 'subagent');
      assert.equal(persisted.sessions.canonical.threads.canonical.reopen_authority_revoked, true);
      assert.equal(persisted.sessions.canonical.threads.canonical.reopen_authority_conflict_reason, 'canonical_root_collision');
      assert.equal(persisted.sessions.canonical.threads.canonical.resume_requested_at, undefined);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('keeps a legacy plain canonical-key collision as ambiguous without revocation or reclassification', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'omx-3284-tracker-legacy-collision-'));
    try {
      const path = subagentTrackingPath(cwd);
      mkdirSync(join(cwd, '.omx', 'state'), { recursive: true });
      writeFileSync(path, JSON.stringify({ schemaVersion: 1, sessions: { canonical: { session_id: 'canonical', updated_at: '2026-07-23T00:00:00.000Z', threads: {
        canonical: { thread_id: 'canonical', kind: 'subagent', resume_requested_at: '2026-07-23T00:02:00.000Z', status: 'closed', first_seen_at: '2026-07-23T00:00:00.000Z', last_seen_at: '2026-07-23T00:00:00.000Z', turn_count: 1 },
      } } } }));
      const context = consumeDirectChildReopenContext(cwd, { sessionId: 'canonical', rootNativeSessionId: 'root', source: 'resume' }) ?? '';
      assert.doesNotMatch(context, /resume_agent\("canonical"\)/);
      const persisted = JSON.parse(readFileSync(path, 'utf8'));
      assert.equal(persisted.sessions.canonical.threads.canonical.kind, 'subagent');
      assert.equal(persisted.sessions.canonical.threads.canonical.reopen_authority_revoked, undefined);
      assert.equal(persisted.sessions.canonical.threads.canonical.resume_requested_at, undefined);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('denies an adapted peer view recorded with leader kind', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'omx-3284-tracker-adapted-leader-'));
    try {
      const path = subagentTrackingPath(cwd);
      mkdirSync(join(cwd, '.omx', 'state'), { recursive: true });
      const attested = { thread_id: 'child', kind: 'subagent', provenance_kind: NATIVE_SUBAGENT_PROVENANCE, direct_child_root_id: 'root', direct_child_parent_id: 'root', status: 'available', first_seen_at: '2026-07-23T00:00:00.000Z', last_seen_at: '2026-07-23T00:00:00.000Z', turn_count: 1 };
      writeFileSync(path, JSON.stringify({ schemaVersion: 1, sessions: {
        canonical: { session_id: 'canonical', updated_at: '2026-07-23T00:00:00.000Z', threads: { child: attested } },
        correlation: { session_id: 'correlation', updated_at: '2026-07-23T00:00:00.000Z', threads: {
          child: { thread_id: 'child', kind: 'leader', provenance_kind: DESCRIPTIVE_ADAPTED_PROVENANCE, status: 'available', first_seen_at: '2026-07-23T00:00:00.000Z', last_seen_at: '2026-07-23T00:00:00.000Z', turn_count: 1 },
        } },
      } }));
      assert.equal(consumeDirectChildReopenContext(cwd, { sessionId: 'canonical', rootNativeSessionId: 'root', source: 'resume' }), null);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('denies an adapted peer view colliding with the session leader boundary', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'omx-3284-tracker-adapted-leader-boundary-'));
    try {
      const path = subagentTrackingPath(cwd);
      mkdirSync(join(cwd, '.omx', 'state'), { recursive: true });
      const attested = { thread_id: 'child', kind: 'subagent', provenance_kind: NATIVE_SUBAGENT_PROVENANCE, direct_child_root_id: 'root', direct_child_parent_id: 'root', status: 'available', first_seen_at: '2026-07-23T00:00:00.000Z', last_seen_at: '2026-07-23T00:00:00.000Z', turn_count: 1 };
      writeFileSync(path, JSON.stringify({ schemaVersion: 1, sessions: {
        canonical: { session_id: 'canonical', updated_at: '2026-07-23T00:00:00.000Z', threads: { child: attested } },
        correlation: { session_id: 'correlation', leader_thread_id: 'child', updated_at: '2026-07-23T00:00:00.000Z', threads: {
          child: { thread_id: 'child', kind: 'subagent', provenance_kind: DESCRIPTIVE_ADAPTED_PROVENANCE, status: 'available', first_seen_at: '2026-07-23T00:00:00.000Z', last_seen_at: '2026-07-23T00:00:00.000Z', turn_count: 1 },
        } },
      } }));
      assert.equal(consumeDirectChildReopenContext(cwd, { sessionId: 'canonical', rootNativeSessionId: 'root', source: 'resume' }), null);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('keeps the legacy notice silent when an authority-bearing denial is present in another partition', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'omx-3284-tracker-mixed-notice-'));
    try {
      const path = subagentTrackingPath(cwd);
      mkdirSync(join(cwd, '.omx', 'state'), { recursive: true });
      writeFileSync(path, JSON.stringify({ schemaVersion: 1, sessions: {
        canonical: { session_id: 'canonical', updated_at: '2026-07-23T00:00:00.000Z', threads: {
          legacy: { thread_id: 'legacy', kind: 'subagent', provenance_kind: DESCRIPTIVE_ADAPTED_PROVENANCE, status: 'available', first_seen_at: '2026-07-23T00:00:00.000Z', last_seen_at: '2026-07-23T00:00:00.000Z', turn_count: 1 },
        } },
        correlation: { session_id: 'correlation', updated_at: '2026-07-23T00:00:00.000Z', threads: {
          legacy: { thread_id: 'legacy', kind: 'subagent', provenance_kind: NATIVE_SUBAGENT_PROVENANCE, direct_child_root_id: 'root', direct_child_parent_id: 'root', reopen_authority_revoked: true, status: 'available', first_seen_at: '2026-07-23T00:00:00.000Z', last_seen_at: '2026-07-23T00:00:00.000Z', turn_count: 1 },
        } },
      } }));
      assert.equal(consumeDirectChildReopenContext(cwd, { sessionId: 'canonical', rootNativeSessionId: 'root', source: 'resume' }), null);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('rejects malformed proposed state in the generic writer even without an existing tracker', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'omx-3284-tracker-malformed-proposed-'));
    try {
      const path = subagentTrackingPath(cwd);
      const malformedProposed = { schemaVersion: 1, sessions: { root: { session_id: 'root', updated_at: '2026-07-23T00:00:00.000Z', threads: {
        child: { thread_id: 'child', kind: 'subagent', provenance_kind: NATIVE_SUBAGENT_PROVENANCE, direct_child_root_id: 'root', direct_child_parent_id: 'root', reopen_authority_revoked: 'false', status: 'available', first_seen_at: '2026-07-23T00:00:00.000Z', last_seen_at: '2026-07-23T00:00:00.000Z', turn_count: 1 },
      } } } };
      await assert.rejects(writeSubagentTrackingState(cwd, malformedProposed as never));
      assert.equal(existsSync(path), false);
      const validState = recordSubagentTurn(createSubagentTrackingState(), { sessionId: 'root', threadId: 'child', kind: 'subagent' });
      await writeSubagentTrackingState(cwd, validState);
      assert.equal(existsSync(path), true);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('refuses a stale generic write that would roll back a newer authority revocation', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'omx-3284-tracker-stale-generic-write-'));
    try {
      const path = subagentTrackingPath(cwd);
      recordNativeSubagentAuthorityObservation(cwd, { sessionIds: ['canonical', 'root'], childThreadId: 'child', parentThreadId: 'root', rootNativeSessionId: 'root', authorityEvidence: 'valid' });
      // A descriptive caller snapshots the tracker outside the lock.
      const stale = await readSubagentTrackingState(cwd);
      // A competing negative observation revokes that authority.
      revokeNativeSubagentAuthorities(cwd, ['child'], 'foreign_parent');
      assert.equal(JSON.parse(readFileSync(path, 'utf8')).sessions.canonical.threads.child.reopen_authority_revoked, true);
      // Publishing the stale snapshot must not resurrect the revoked authority.
      await assert.rejects(writeSubagentTrackingState(cwd, stale), /Stale subagent tracker authority state/);
      const persisted = JSON.parse(readFileSync(path, 'utf8'));
      assert.equal(persisted.sessions.canonical.threads.child.reopen_authority_revoked, true);
      assert.equal(consumeDirectChildReopenContext(cwd, { sessionId: 'canonical', rootNativeSessionId: 'root', source: 'resume' }), null);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('still allows a descriptive generic write when authority has not moved', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'omx-3284-tracker-descriptive-write-ok-'));
    try {
      recordNativeSubagentAuthorityObservation(cwd, { sessionIds: ['canonical', 'root'], childThreadId: 'child', parentThreadId: 'root', rootNativeSessionId: 'root', authorityEvidence: 'valid' });
      const snapshot = await readSubagentTrackingState(cwd);
      const descriptive = recordSubagentTurn(snapshot, { sessionId: 'canonical', threadId: 'child', kind: 'subagent' });
      await writeSubagentTrackingState(cwd, descriptive);
      assert.match(consumeDirectChildReopenContext(cwd, { sessionId: 'canonical', rootNativeSessionId: 'root', source: 'resume', availableTools: ['resume_agent'] }) ?? '', /resume_agent\("child"\)/);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('leaves an uncorrelated partition untouched when a thread id collides with the canonical key', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'omx-3284-tracker-uncorrelated-collision-'));
    try {
      const path = subagentTrackingPath(cwd);
      mkdirSync(join(cwd, '.omx', 'state'), { recursive: true });
      writeFileSync(path, JSON.stringify({ schemaVersion: 1, sessions: {
        canonical: { session_id: 'canonical', updated_at: '2026-07-23T00:00:00.000Z', threads: {} },
        unrelated: { session_id: 'unrelated', leader_thread_id: 'foreign-root', updated_at: '2026-07-23T00:00:00.000Z', threads: {
          canonical: { thread_id: 'canonical', kind: 'subagent', provenance_kind: NATIVE_SUBAGENT_PROVENANCE, direct_child_root_id: 'foreign-root', direct_child_parent_id: 'foreign-root', resume_requested_at: '2026-07-23T00:02:00.000Z', resume_completed_at: '2026-07-23T00:03:00.000Z', status: 'available', first_seen_at: '2026-07-23T00:00:00.000Z', last_seen_at: '2026-07-23T00:00:00.000Z', turn_count: 1 },
        } },
      } }));
      assert.equal(consumeDirectChildReopenContext(cwd, { sessionId: 'canonical', rootNativeSessionId: 'root', source: 'resume' }), null);
      const persisted = JSON.parse(readFileSync(path, 'utf8'));
      const foreignChild = persisted.sessions.unrelated.threads.canonical;
      assert.equal(foreignChild.reopen_authority_revoked, undefined);
      assert.equal(foreignChild.reopen_authority_conflict_reason, undefined);
      assert.equal(foreignChild.direct_child_root_id, 'foreign-root');
      assert.equal(foreignChild.resume_requested_at, '2026-07-23T00:02:00.000Z');
      assert.equal(foreignChild.resume_completed_at, '2026-07-23T00:03:00.000Z');
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('still quarantines a canonical-key collision inside a correlated partition', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'omx-3284-tracker-correlated-collision-'));
    try {
      const path = subagentTrackingPath(cwd);
      mkdirSync(join(cwd, '.omx', 'state'), { recursive: true });
      writeFileSync(path, JSON.stringify({ schemaVersion: 1, sessions: {
        correlated: { session_id: 'correlated', leader_thread_id: 'root', updated_at: '2026-07-23T00:00:00.000Z', threads: {
          root: { thread_id: 'root', kind: 'leader', status: 'available', first_seen_at: '2026-07-23T00:00:00.000Z', last_seen_at: '2026-07-23T00:00:00.000Z', turn_count: 1 },
          canonical: { thread_id: 'canonical', kind: 'subagent', provenance_kind: NATIVE_SUBAGENT_PROVENANCE, direct_child_root_id: 'root', direct_child_parent_id: 'root', resume_requested_at: '2026-07-23T00:02:00.000Z', status: 'available', first_seen_at: '2026-07-23T00:00:00.000Z', last_seen_at: '2026-07-23T00:00:00.000Z', turn_count: 1 },
        } },
      } }));
      assert.equal(consumeDirectChildReopenContext(cwd, { sessionId: 'canonical', rootNativeSessionId: 'root', source: 'resume' }), null);
      const collided = JSON.parse(readFileSync(path, 'utf8')).sessions.correlated.threads.canonical;
      assert.equal(collided.kind, 'subagent');
      assert.equal(collided.reopen_authority_revoked, true);
      assert.equal(collided.reopen_authority_conflict_reason, 'canonical_root_collision');
      assert.equal(collided.resume_requested_at, undefined);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('keeps authority denied when a revocation could not be published', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'omx-3284-tracker-authority-fence-'));
    try {
      recordNativeSubagentAuthorityObservation(cwd, { sessionIds: ['canonical', 'root'], childThreadId: 'child', parentThreadId: 'root', rootNativeSessionId: 'root', authorityEvidence: 'valid' });
      assert.match(consumeDirectChildReopenContext(cwd, { sessionId: 'canonical', rootNativeSessionId: 'root', source: 'resume', availableTools: ['resume_agent'] }) ?? '', /resume_agent\("child"\)/);
      // Simulate a revocation whose transaction failed: the tracker still shows
      // valid authority, but the fence records the unpublished denial.
      fenceNativeSubagentAuthorities(cwd, ['child'], 'identity_untrusted_revocation_failed');
      assert.equal(JSON.parse(readFileSync(subagentTrackingPath(cwd), 'utf8')).sessions.canonical.threads.child.reopen_authority_revoked, undefined);
      assert.equal(consumeDirectChildReopenContext(cwd, { sessionId: 'canonical', rootNativeSessionId: 'root', source: 'resume' }), null);
      // Once the revocation is durably applied, the fence is released.
      revokeNativeSubagentAuthorities(cwd, ['child'], 'identity_untrusted');
      assert.equal(consumeDirectChildReopenContext(cwd, { sessionId: 'canonical', rootNativeSessionId: 'root', source: 'resume' }), null);
      assert.equal(JSON.parse(readFileSync(subagentTrackingPath(cwd), 'utf8')).sessions.canonical.threads.child.reopen_authority_revoked, true);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('fails closed for every id when the authority fence is unreadable', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'omx-3284-tracker-fence-unreadable-'));
    try {
      recordNativeSubagentAuthorityObservation(cwd, { sessionIds: ['canonical', 'root'], childThreadId: 'child', parentThreadId: 'root', rootNativeSessionId: 'root', authorityEvidence: 'valid' });
      writeFileSync(`${subagentTrackingPath(cwd)}.authority-fence.json`, '{ not json');
      assert.match(
        consumeDirectChildReopenContext(cwd, { sessionId: 'canonical', rootNativeSessionId: 'root', source: 'resume' }) ?? '',
        /unreadable_authority_fence/,
      );
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('refuses a fresh generic write that would grant or remove reopen authority', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'omx-3284-tracker-fresh-generic-authority-'));
    try {
      recordNativeSubagentAuthorityObservation(cwd, { sessionIds: ['canonical', 'root'], childThreadId: 'child', parentThreadId: 'root', rootNativeSessionId: 'root', authorityEvidence: 'valid' });
      revokeNativeSubagentAuthorities(cwd, ['child'], 'foreign_parent');
      // A FRESH read still must not let the descriptive writer lift a revocation.
      const fresh = await readSubagentTrackingState(cwd);
      delete fresh.sessions.canonical!.threads.child!.reopen_authority_revoked;
      delete fresh.sessions.canonical!.threads.child!.reopen_authority_conflict_reason;
      delete fresh.sessions.canonical!.threads.child!.reopen_authority_conflict_at;
      await assert.rejects(writeSubagentTrackingState(cwd, fresh), /Stale subagent tracker authority state/);
      assert.equal(consumeDirectChildReopenContext(cwd, { sessionId: 'canonical', rootNativeSessionId: 'root', source: 'resume' }), null);
      // A fresh read must equally not let it GRANT authority. Attaching a fresh
      // attestation to a previously unattested thread is refused as a stale
      // authority change rather than published.
      const granting = await readSubagentTrackingState(cwd);
      const plain = recordSubagentTurn(granting, { sessionId: 'canonical', threadId: 'newcomer', kind: 'subagent' });
      plain.sessions.canonical!.threads.newcomer!.provenance_kind = NATIVE_SUBAGENT_PROVENANCE;
      plain.sessions.canonical!.threads.newcomer!.direct_child_root_id = 'root';
      plain.sessions.canonical!.threads.newcomer!.direct_child_parent_id = 'root';
      await assert.rejects(writeSubagentTrackingState(cwd, plain), /Stale subagent tracker authority state/);
      assert.equal(consumeDirectChildReopenContext(cwd, { sessionId: 'canonical', rootNativeSessionId: 'root', source: 'resume' }), null);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('refuses a generic write that would mint authority into a fresh tracker', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'omx-3284-tracker-mint-authority-'));
    try {
      const minted = recordSubagentTurn(createSubagentTrackingState(), { sessionId: 'canonical', threadId: 'child', kind: 'subagent' });
      minted.sessions.canonical!.threads.child!.provenance_kind = NATIVE_SUBAGENT_PROVENANCE;
      minted.sessions.canonical!.threads.child!.direct_child_root_id = 'root';
      minted.sessions.canonical!.threads.child!.direct_child_parent_id = 'root';
      await assert.rejects(writeSubagentTrackingState(cwd, minted), /Stale subagent tracker authority state/);
      assert.equal(existsSync(subagentTrackingPath(cwd)), false);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('lets a fresh generic write set a descriptive leader_thread_id but never mint authority', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'omx-3284-tracker-mint-leader-'));
    try {
      // leader_thread_id alone is descriptive lifecycle data that legitimate
      // first writers set; it never makes a thread an eligible reopen target.
      const descriptive = recordSubagentTurn(createSubagentTrackingState(), { sessionId: 'canonical', threadId: 'child', kind: 'subagent', leaderThreadId: 'thread-leader' });
      await writeSubagentTrackingState(cwd, descriptive);
      assert.doesNotMatch(consumeDirectChildReopenContext(cwd, { sessionId: 'canonical', rootNativeSessionId: 'root', source: 'resume' }) ?? '', /resume_agent\(/);
      // Attaching attestation to that same fresh create is refused.
      rmSync(subagentTrackingPath(cwd), { force: true });
      const minted = recordSubagentTurn(createSubagentTrackingState(), { sessionId: 'canonical', threadId: 'child', kind: 'subagent', leaderThreadId: 'thread-leader' });
      minted.sessions.canonical!.threads.child!.provenance_kind = NATIVE_SUBAGENT_PROVENANCE;
      minted.sessions.canonical!.threads.child!.direct_child_root_id = 'root';
      minted.sessions.canonical!.threads.child!.direct_child_parent_id = 'root';
      await assert.rejects(writeSubagentTrackingState(cwd, minted), /Stale subagent tracker authority state/);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('denies every reopen target after a forced global authority denial', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'omx-3284-tracker-global-denial-'));
    try {
      recordNativeSubagentAuthorityObservation(cwd, { sessionIds: ['canonical', 'root'], childThreadId: 'child', parentThreadId: 'root', rootNativeSessionId: 'root', authorityEvidence: 'valid' });
      assert.match(consumeDirectChildReopenContext(cwd, { sessionId: 'canonical', rootNativeSessionId: 'root', source: 'resume', availableTools: ['resume_agent'] }) ?? '', /resume_agent\("child"\)/);
      // Simulates both the tracker revocation AND the locked fence failing.
      assert.equal(forceGlobalAuthorityDenial(cwd, 'identity_untrusted_denial_escalated'), true);
      assert.match(
        consumeDirectChildReopenContext(cwd, { sessionId: 'canonical', rootNativeSessionId: 'root', source: 'resume' }) ?? '',
        /unreadable_authority_fence/,
      );
      // The escalated denial survives an unrelated successful revocation.
      revokeNativeSubagentAuthorities(cwd, ['other'], 'identity_untrusted');
      assert.match(
        consumeDirectChildReopenContext(cwd, { sessionId: 'canonical', rootNativeSessionId: 'root', source: 'resume' }) ?? '',
        /unreadable_authority_fence/,
      );
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('refuses a generic write that would roll an authorized child back to available', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'omx-3284-tracker-status-rollback-'));
    try {
      recordNativeSubagentAuthorityObservation(cwd, { sessionIds: ['canonical', 'root'], childThreadId: 'child', parentThreadId: 'root', rootNativeSessionId: 'root', authorityEvidence: 'valid' });
      const snapshot = await readSubagentTrackingState(cwd);
      snapshot.sessions.canonical!.threads.child!.status = 'unavailable';
      await assert.rejects(writeSubagentTrackingState(cwd, snapshot), /Stale subagent tracker authority state/);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('never destroys an unreadable global fence during an unrelated revocation clear', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'omx-3284-tracker-fence-preserved-'));
    try {
      recordNativeSubagentAuthorityObservation(cwd, { sessionIds: ['canonical', 'root'], childThreadId: 'a', parentThreadId: 'root', rootNativeSessionId: 'root', authorityEvidence: 'valid' });
      recordNativeSubagentAuthorityObservation(cwd, { sessionIds: ['canonical', 'root'], childThreadId: 'b', parentThreadId: 'root', rootNativeSessionId: 'root', authorityEvidence: 'valid' });
      const fencePath = `${subagentTrackingPath(cwd)}.authority-fence.json`;
      writeFileSync(fencePath, '{ not json');
      // An unrelated revocation must not delete the global denial.
      revokeNativeSubagentAuthorities(cwd, ['a'], 'identity_untrusted');
      assert.equal(existsSync(fencePath), true);
      assert.match(
        consumeDirectChildReopenContext(cwd, { sessionId: 'canonical', rootNativeSessionId: 'root', source: 'resume' }) ?? '',
        /unreadable_authority_fence/,
      );
      // A no-op revocation for an unknown id must not clear it either.
      revokeNativeSubagentAuthorities(cwd, ['nonexistent'], 'identity_untrusted');
      assert.equal(existsSync(fencePath), true);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('does not weaken an unreadable global fence when a later fence records more ids', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'omx-3284-tracker-fence-no-weaken-'));
    try {
      recordNativeSubagentAuthorityObservation(cwd, { sessionIds: ['canonical', 'root'], childThreadId: 'child', parentThreadId: 'root', rootNativeSessionId: 'root', authorityEvidence: 'valid' });
      const fencePath = `${subagentTrackingPath(cwd)}.authority-fence.json`;
      writeFileSync(fencePath, '{ not json');
      assert.equal(fenceNativeSubagentAuthorities(cwd, ['other'], 'identity_untrusted_revocation_failed'), true);
      assert.match(
        consumeDirectChildReopenContext(cwd, { sessionId: 'canonical', rootNativeSessionId: 'root', source: 'resume' }) ?? '',
        /unreadable_authority_fence/,
      );
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('clears only fully reconciled fence ids and keeps the rest denied', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'omx-3284-tracker-fence-partial-clear-'));
    try {
      recordNativeSubagentAuthorityObservation(cwd, { sessionIds: ['canonical', 'root'], childThreadId: 'a', parentThreadId: 'root', rootNativeSessionId: 'root', authorityEvidence: 'valid' });
      recordNativeSubagentAuthorityObservation(cwd, { sessionIds: ['canonical', 'root'], childThreadId: 'b', parentThreadId: 'root', rootNativeSessionId: 'root', authorityEvidence: 'valid' });
      assert.equal(fenceNativeSubagentAuthorities(cwd, ['a', 'b'], 'identity_untrusted_revocation_failed'), true);
      assert.equal(consumeDirectChildReopenContext(cwd, { sessionId: 'canonical', rootNativeSessionId: 'root', source: 'resume' }), null);
      revokeNativeSubagentAuthorities(cwd, ['a'], 'identity_untrusted');
      // `b` is still fenced, so it must not be emitted even though its tracker
      // record still looks valid.
      assert.equal(consumeDirectChildReopenContext(cwd, { sessionId: 'canonical', rootNativeSessionId: 'root', source: 'resume' }), null);
      const fence = JSON.parse(readFileSync(`${subagentTrackingPath(cwd)}.authority-fence.json`, 'utf8'));
      assert.deepEqual(fence.ids, ['b']);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('adopts only eligible direct children into a fresh canonical launch and preserves saved retry state', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'omx-tracker-reopen-adoption-'));
    try {
      const path = subagentTrackingPath(cwd);
      const context = { sessionId: 'new-launch', rootNativeSessionId: 'root', source: 'resume', availableTools: ['resume_agent'] };
      for (const childThreadId of ['child', 'unavailable', 'fenced', 'new-launch']) {
        recordNativeSubagentAuthorityObservation(cwd, {
          sessionIds: ['old-launch', 'root'], childThreadId, parentThreadId: 'root', rootNativeSessionId: 'root',
        });
      }
      const retryTimestamp = '2026-07-23T00:00:00.000Z';
      await recordSubagentTurnForSession(cwd, {
        sessionId: 'old-launch', threadId: 'unavailable', status: 'unavailable',
        resumeRequestedAt: retryTimestamp, resumeFailedAt: retryTimestamp, resumeFailureReason: 'host refused retry',
      });
      assert.equal(fenceNativeSubagentAuthorities(cwd, ['fenced'], 'test fence'), true);
      const before = await readSubagentTrackingState(cwd);

      const guidance = consumeDirectChildReopenContext(cwd, context) ?? '';
      assert.match(guidance, /resume_agent\("child"\)/);
      assert.match(guidance, /unavailable \(status: unavailable; last failure: host refused retry\)/);
      assert.match(guidance, /"unavailable" \(status: unavailable; last failure: host refused retry\)/);
      assert.ok(guidance.includes(LEADER_CONDUCTOR_SILVER_RULE));
      assert.doesNotMatch(guidance, /resume_agent\("(?:fenced|new-launch|root)"\)/);
      const adopted = await readSubagentTrackingState(cwd);
      const newPartition = adopted.sessions['new-launch'];
      assert.equal(newPartition?.leader_thread_id, 'root');
      assert.deepEqual(Object.keys(newPartition?.threads ?? {}).sort(), ['child', 'unavailable']);
      assert.deepEqual(newPartition?.threads.child, before.sessions.root?.threads.child);
      assert.equal(newPartition?.threads.unavailable?.status, 'unavailable');
      assert.equal(newPartition?.threads.unavailable?.resume_requested_at, retryTimestamp);
      assert.equal(newPartition?.threads.unavailable?.resume_failed_at, retryTimestamp);
      assert.equal(adopted.sessions['old-launch']?.threads['new-launch']?.reopen_authority_revoked, true);

      const committed = readFileSync(path, 'utf8');
      assert.equal(consumeDirectChildReopenContext(cwd, context), guidance);
      assert.equal(readFileSync(path, 'utf8'), committed, 'replaying startup does not make a new resume request or rewrite adopted evidence');
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('adopts the latest lifecycle for direct children with divergent attested views', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'omx-tracker-reopen-lifecycle-'));
    try {
      const now = Date.now();
      const startedAt = new Date(now - 3_000).toISOString();
      const completedAt = new Date(now - 2_000).toISOString();
      const activeAt = new Date(now - 1_000).toISOString();
      const closedAt = new Date(now).toISOString();
      for (const childThreadId of ['closed-child', 'active-child']) {
        recordNativeSubagentAuthorityObservation(cwd, {
          sessionIds: ['old-launch', 'root'], childThreadId, parentThreadId: 'root', rootNativeSessionId: 'root',
          authorityEvidence: 'valid', nativeStart: { turnId: 'first-turn' }, timestamp: startedAt,
        });
        await recordSubagentTurnForSession(cwd, {
          sessionId: 'old-launch', threadId: childThreadId, turnId: 'first-turn',
          timestamp: childThreadId === 'closed-child' ? closedAt : completedAt,
          completed: true, completionSource: 'native_stop_event',
        });
      }
      await recordSubagentTurnForSession(cwd, {
        sessionId: 'root', threadId: 'active-child', turnId: 'first-turn', timestamp: completedAt,
        completed: true, completionSource: 'native_stop_event',
      });
      await recordSubagentTurnForSession(cwd, {
        sessionId: 'old-launch', threadId: 'active-child', turnId: 'later-turn', timestamp: activeAt,
      });
      const before = await readSubagentTrackingState(cwd);
      assert.deepEqual(summarizeSubagentSession(before, 'root', { now: activeAt })?.activeSubagentThreadIds, ['closed-child']);

      const guidance = consumeDirectChildReopenContext(cwd, {
        sessionId: 'new-launch', rootNativeSessionId: 'root', source: 'resume', availableTools: ['resume_agent'],
      }) ?? '';
      assert.match(guidance, /resume_agent\("active-child"\) \(status: available\)\n  - resume_agent\("closed-child"\) \(status: closed\)/);

      const adopted = await readSubagentTrackingState(cwd);
      const newThreads = adopted.sessions['new-launch']?.threads;
      assert.deepEqual(newThreads?.['closed-child'], before.sessions['old-launch']?.threads['closed-child']);
      assert.deepEqual(newThreads?.['active-child'], before.sessions['old-launch']?.threads['active-child']);
      assert.deepEqual(summarizeSubagentSession(adopted, 'new-launch', { now: activeAt })?.activeSubagentThreadIds, ['active-child']);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('requires an exact native-root partition and excludes contradictory views during adoption', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'omx-tracker-reopen-denied-adoption-'));
    try {
      const path = subagentTrackingPath(cwd);
      const context = { sessionId: 'new-launch', rootNativeSessionId: 'root', source: 'resume', availableTools: ['resume_agent'] };
      const observation = { childThreadId: 'child', parentThreadId: 'root', rootNativeSessionId: 'root' };
      recordNativeSubagentAuthorityObservation(cwd, { ...observation, sessionIds: ['old-launch'] });
      const oldLaunch = readFileSync(path, 'utf8');
      assert.match(consumeDirectChildReopenContext(cwd, { ...context, sessionId: 'old-launch' }) ?? '', /resume_agent\("child"\)/);
      assert.equal(consumeDirectChildReopenContext(cwd, context), null, 'missing matching root partition');
      assert.equal(readFileSync(path, 'utf8'), oldLaunch);

      await recordSubagentTurnForSession(cwd, { sessionId: 'root', threadId: 'root', kind: 'leader' });
      const noChildInRoot = readFileSync(path, 'utf8');
      assert.equal(consumeDirectChildReopenContext(cwd, context), null, 'the matching root partition has no direct child authority');
      assert.equal(readFileSync(path, 'utf8'), noChildInRoot);

      recordNativeSubagentAuthorityObservation(cwd, { ...observation, sessionIds: ['old-launch', 'root'] });
      await recordSubagentTurnForSession(cwd, { sessionId: 'conflicting', threadId: 'other', kind: 'subagent', leaderThreadId: 'child' });
      const conflict = readFileSync(path, 'utf8');
      assert.equal(consumeDirectChildReopenContext(cwd, context), null, 'a conflicting view blocks adoption');
      assert.equal(readFileSync(path, 'utf8'), conflict);
      assert.equal((await readSubagentTrackingState(cwd)).sessions['new-launch'], undefined);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('repairs a root inversion even when the canonical tracker partition is missing', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'omx-3284-tracker-native-only-repair-'));
    try {
      const path = subagentTrackingPath(cwd);
      mkdirSync(join(cwd, '.omx', 'state'), { recursive: true });
      writeFileSync(path, JSON.stringify({ schemaVersion: 1, sessions: { root: { session_id: 'root', leader_thread_id: 'turn-like-foreign', updated_at: '2026-07-23T00:00:00.000Z', threads: {
        root: { thread_id: 'root', kind: 'subagent', status: 'closed', first_seen_at: '2026-07-23T00:00:00.000Z', last_seen_at: '2026-07-23T00:00:00.000Z', turn_count: 1 },
      } } } }));
      assert.equal(consumeDirectChildReopenContext(cwd, { sessionId: 'canonical', rootNativeSessionId: 'root', source: 'resume' }), null);
      const persisted = JSON.parse(readFileSync(path, 'utf8'));
      assert.equal(persisted.sessions.root.threads.root.kind, 'leader');
      assert.equal(persisted.sessions.root.leader_thread_id, 'root');
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('repairs a root inversion through the decoupled repair entrypoint', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'omx-3284-tracker-decoupled-repair-'));
    try {
      const path = subagentTrackingPath(cwd);
      mkdirSync(join(cwd, '.omx', 'state'), { recursive: true });
      writeFileSync(path, JSON.stringify({ schemaVersion: 1, sessions: { root: { session_id: 'root', leader_thread_id: 'turn-like-foreign', updated_at: '2026-07-23T00:00:00.000Z', threads: {
        root: { thread_id: 'root', kind: 'subagent', status: 'closed', first_seen_at: '2026-07-23T00:00:00.000Z', last_seen_at: '2026-07-23T00:00:00.000Z', turn_count: 1 },
      } } } }));
      assert.equal(repairPersistedRootIdentity(cwd, { sessionId: 'canonical', rootNativeSessionId: 'root' }), true);
      const persisted = JSON.parse(readFileSync(path, 'utf8'));
      assert.equal(persisted.sessions.root.threads.root.kind, 'leader');
      assert.equal(persisted.sessions.root.leader_thread_id, 'root');
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('surfaces an explicit notice when only legacy non-authoritative records are excluded', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'omx-3284-tracker-legacy-notice-'));
    try {
      const path = subagentTrackingPath(cwd);
      mkdirSync(join(cwd, '.omx', 'state'), { recursive: true });
      writeFileSync(path, JSON.stringify({ schemaVersion: 1, sessions: { canonical: { session_id: 'canonical', updated_at: '2026-07-23T00:00:00.000Z', threads: {
        legacy: { thread_id: 'legacy', kind: 'subagent', provenance_kind: DESCRIPTIVE_ADAPTED_PROVENANCE, status: 'available', first_seen_at: '2026-07-23T00:00:00.000Z', last_seen_at: '2026-07-23T00:00:00.000Z', turn_count: 1 },
      } } } }));
      const context = consumeDirectChildReopenContext(cwd, { sessionId: 'canonical', rootNativeSessionId: 'root', source: 'resume' }) ?? '';
      assert.match(context, /\[Persisted subagent reopen\]/);
      assert.match(context, /excluded as non-authoritative or legacy/);
      assert.doesNotMatch(context, /resume_agent\(/);
      const persisted = JSON.parse(readFileSync(path, 'utf8'));
      assert.equal(persisted.sessions.canonical.threads.legacy.resume_requested_at, undefined);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('prevents descriptive writers from normalizing malformed authority into reopen access', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'omx-3284-tracker-shared-writer-'));
    try {
      const path = subagentTrackingPath(cwd);
      mkdirSync(join(cwd, '.omx', 'state'), { recursive: true });
      const raw = JSON.stringify({ schemaVersion: 1, sessions: { root: { session_id: 'root', updated_at: '2026-07-23T00:00:00.000Z', threads: {
        child: { thread_id: 'child', kind: 'subagent', provenance_kind: NATIVE_SUBAGENT_PROVENANCE, direct_child_root_id: 'root', direct_child_parent_id: 'root', reopen_authority_revoked: 'false', status: 'available', first_seen_at: '2026-07-23T00:00:00.000Z', last_seen_at: '2026-07-23T00:00:00.000Z', turn_count: 1 },
      } } } });
      writeFileSync(path, raw);
      await assert.rejects(recordSubagentTurnForSession(cwd, { sessionId: 'root', threadId: 'other', kind: 'subagent' }));
      assert.equal(readFileSync(path, 'utf8'), raw);
      assert.match(consumeDirectChildReopenContext(cwd, { sessionId: 'root', rootNativeSessionId: 'root', source: 'resume' }) ?? '', /malformed_tracker_state/);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('counts omission caps from authorized targets and warnings only', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'omx-3284-tracker-caps-'));
    const codexHome = mkdtempSync(join(tmpdir(), 'omx-3284-tracker-codex-home-'));
    const previousCodexHome = process.env.CODEX_HOME;
    process.env.CODEX_HOME = codexHome;
    writeFileSync(join(codexHome, 'config.toml'), '[agents]\nmax_threads = 12\n');
    try {
      const path = subagentTrackingPath(cwd);
      mkdirSync(join(cwd, '.omx', 'state'), { recursive: true });
      const threads: Record<string, unknown> = {};
      for (let index = 0; index < 14; index += 1) threads[`child-${index}`] = { thread_id: `child-${index}`, kind: 'subagent', provenance_kind: NATIVE_SUBAGENT_PROVENANCE, direct_child_root_id: 'root', direct_child_parent_id: 'root', status: 'available', first_seen_at: '2026-07-23T00:00:00.000Z', last_seen_at: `2026-07-23T00:${String(index).padStart(2, '0')}:00.000Z`, turn_count: 1 };
      for (let index = 0; index < 10; index += 1) threads[`warning-${index}`] = { thread_id: `warning-${index}`, kind: 'subagent', provenance_kind: NATIVE_SUBAGENT_PROVENANCE, direct_child_root_id: 'root', direct_child_parent_id: 'root', status: 'unavailable', first_seen_at: '2026-07-23T00:00:00.000Z', last_seen_at: '2026-07-23T00:00:00.000Z', turn_count: 1 };
      threads.legacy = { thread_id: 'legacy', kind: 'subagent', status: 'available', first_seen_at: '2026-07-23T00:00:00.000Z', last_seen_at: '2026-07-23T00:00:00.000Z', turn_count: 1 };
      writeFileSync(path, JSON.stringify({ schemaVersion: 1, sessions: { root: { session_id: 'root', updated_at: '2026-07-23T00:00:00.000Z', threads } } }));
      const context = consumeDirectChildReopenContext(cwd, { sessionId: 'root', rootNativeSessionId: 'root', source: 'resume' }) ?? '';
      assert.match(context, /2 more available saved subagent id\(s\) omitted/);
      assert.match(context, /2 more warning\(s\) omitted/);
      assert.doesNotMatch(context, /resume_agent\("legacy"\)/);
    } finally {
      if (previousCodexHome === undefined) delete process.env.CODEX_HOME;
      else process.env.CODEX_HOME = previousCodexHome;
      rmSync(codexHome, { recursive: true, force: true });
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('selects saved-child continuation guidance from the native tool inventory', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'omx-3866-tracker-no-resume-tool-'));
    try {
      const path = subagentTrackingPath(cwd);
      mkdirSync(join(cwd, '.omx', 'state'), { recursive: true });
      writeFileSync(path, JSON.stringify({ schemaVersion: 1, sessions: { root: { session_id: 'root', updated_at: '2026-07-23T00:00:00.000Z', threads: {
        child: { thread_id: 'child', kind: 'subagent', provenance_kind: NATIVE_SUBAGENT_PROVENANCE, direct_child_root_id: 'root', direct_child_parent_id: 'root', status: 'available', first_seen_at: '2026-07-23T00:00:00.000Z', last_seen_at: '2026-07-23T00:00:00.000Z', turn_count: 1 },
      } } } }));
      // With partial availableTools not including resume_agent, availability is unknown:
      // guidance lists targets and explicitly checks availability before requiring invocation (issue #3866)
      const contextUnknown = consumeDirectChildReopenContext(cwd, { sessionId: 'root', rootNativeSessionId: 'root', source: 'resume', availableTools: ['Read', 'Edit'] }) ?? '';
      assert.match(contextUnknown, /Unknown: native child continuation tool availability could not be determined/);
      assert.match(contextUnknown, /"child"/);
      assert.match(contextUnknown, /If the native resume_agent tool is callable, use it to reopen the exact saved ID/);
      const retryIndex = contextUnknown.indexOf('retry each verified saved agent marked Unavailable once');
      const replacementIndex = contextUnknown.indexOf('creating a replacement');
      const leaderIndex = contextUnknown.indexOf('Use the Leader for delegated work only if subagents still cannot be created');
      assert.ok(retryIndex >= 0 && retryIndex < replacementIndex && replacementIndex < leaderIndex, 'SessionStart orders retry, one same-assignment replacement, then Leader fallback');
      assert.match(contextUnknown, /use followup_task with target set to the exact saved child ID/);
      assert.match(contextUnknown, /Use send_message for that purpose only if its tool description says it starts a turn/);
      
      // Without availableTools provided, availability is also unknown (no inventory to check)
      const contextNoInventory = consumeDirectChildReopenContext(cwd, { sessionId: 'root', rootNativeSessionId: 'root', source: 'resume' }) ?? '';
      assert.match(contextNoInventory, /Unknown: native child continuation tool availability could not be determined/);
      assert.match(contextNoInventory, /"child"/);
      
      // With resume_agent explicitly in availableTools, guidance instructs the call
      const contextWithTool = consumeDirectChildReopenContext(cwd, { sessionId: 'root', rootNativeSessionId: 'root', source: 'resume', availableTools: ['read', 'resume_agent', 'edit'] }) ?? '';
      assert.match(contextWithTool, /Reopen these persisted subagents/);
      assert.match(contextWithTool, /resume_agent\("child"\)/);
      assert.doesNotMatch(contextWithTool, /Unknown/);

      const resume = { sessionId: 'root', rootNativeSessionId: 'root', source: 'resume' };
      for (const name of ['followup_task', 'collaboration.followup_task', 'collaborationfollowup_task']) {
        const context = consumeDirectChildReopenContext(cwd, { ...resume, availableTools: [name] }) ?? '';
        assert.match(context, /use the native collaboration followup_task tool with its exact ID as target/);
        assert.match(context, /"child"/);
        assert.doesNotMatch(context.split('Conductor Philosophy')[0], /Unknown|resume_agent|send_message/);
      }

      const sendMessageOnly = consumeDirectChildReopenContext(cwd, {
        ...resume, availableTools: ['collaboration.send_message'],
      }) ?? '';
      assert.match(sendMessageOnly, /Unknown: native child continuation tool availability/);
      assert.match(sendMessageOnly, /only if its tool description says it starts a turn/);
      assert.match(sendMessageOnly, /A queue-only send_message cannot reopen it/);

      const persistedToolFailure = {
        status: 'unsupported', reason: 'multi_agent_v1_unavailable',
        source: 'persisted_support_blocker', evidenceSummary: 'unknown tool: collaboration.followup_task',
      };
      const blocked = consumeDirectChildReopenContext(cwd, {
        ...resume, availableTools: ['collaboration.followup_task'], unsupportedNativeSubagentEvidence: persistedToolFailure,
      }) ?? '';
      assert.match(blocked, /Warning: native subagent continuation is unavailable/);
      assert.doesNotMatch(blocked.split('Conductor Philosophy')[0], /followup_task|send_message|resume_agent/);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('handles tool inventory with object entry shapes (name/tool_name/toolName fields)', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'omx-3866-tracker-tool-objects-'));
    try {
      const path = subagentTrackingPath(cwd);
      mkdirSync(join(cwd, '.omx', 'state'), { recursive: true });
      writeFileSync(path, JSON.stringify({ schemaVersion: 1, sessions: { root: { session_id: 'root', updated_at: '2026-07-23T00:00:00.000Z', threads: {
        child: { thread_id: 'child', kind: 'subagent', provenance_kind: NATIVE_SUBAGENT_PROVENANCE, direct_child_root_id: 'root', direct_child_parent_id: 'root', status: 'available', first_seen_at: '2026-07-23T00:00:00.000Z', last_seen_at: '2026-07-23T00:00:00.000Z', turn_count: 1 },
      } } } }));
      
      // Object entry with 'name' field
      const contextNameField = consumeDirectChildReopenContext(cwd, { sessionId: 'root', rootNativeSessionId: 'root', source: 'resume', availableTools: [{ name: 'Read' }, { name: 'resume_agent' }, { name: 'Edit' }] }) ?? '';
      assert.match(contextNameField, /Reopen these persisted subagents/);
      assert.match(contextNameField, /resume_agent\("child"\)/);
      
      // Object entry with 'tool_name' field
      const contextToolName = consumeDirectChildReopenContext(cwd, { sessionId: 'root', rootNativeSessionId: 'root', source: 'resume', availableTools: [{ tool_name: 'Read' }, { tool_name: 'resume_agent' }] }) ?? '';
      assert.match(contextToolName, /Reopen these persisted subagents/);
      assert.match(contextToolName, /resume_agent\("child"\)/);
      
      // Object entry with 'toolName' field
      const contextToolNameCamel = consumeDirectChildReopenContext(cwd, { sessionId: 'root', rootNativeSessionId: 'root', source: 'resume', availableTools: [{ toolName: 'Read' }, { toolName: 'resume_agent' }] }) ?? '';
      assert.match(contextToolNameCamel, /Reopen these persisted subagents/);
      assert.match(contextToolNameCamel, /resume_agent\("child"\)/);
      
      // Object entry without matching fields (unknown)
      const contextEmptyObject = consumeDirectChildReopenContext(cwd, { sessionId: 'root', rootNativeSessionId: 'root', source: 'resume', availableTools: [{ name: undefined, tool_name: undefined, toolName: undefined }] }) ?? '';
      assert.match(contextEmptyObject, /Unknown: native child continuation tool availability could not be determined/);
      assert.match(contextEmptyObject, /If the native resume_agent tool is callable/);
      const retryIndex = contextEmptyObject.indexOf('retry each verified saved agent marked Unavailable once');
      const replacementIndex = contextEmptyObject.indexOf('creating a replacement');
      const leaderIndex = contextEmptyObject.indexOf('Use the Leader for delegated work only if subagents still cannot be created');
      assert.ok(retryIndex >= 0 && retryIndex < replacementIndex && replacementIndex < leaderIndex);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('emits the canonical Silver Rule when no saved subagent is reopenable', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'omx-4250-tracker-no-reopen-target-'));
    try {
      const path = subagentTrackingPath(cwd);
      mkdirSync(join(cwd, '.omx', 'state'), { recursive: true });
      writeFileSync(path, JSON.stringify({ schemaVersion: 1, sessions: { root: { session_id: 'root', updated_at: '2026-07-23T00:00:00.000Z', threads: {
        child: { thread_id: 'child', kind: 'subagent', provenance_kind: NATIVE_SUBAGENT_PROVENANCE, direct_child_root_id: 'root', direct_child_parent_id: 'root', status: 'unavailable', first_seen_at: '2026-07-23T00:00:00.000Z', last_seen_at: '2026-07-23T00:00:00.000Z', turn_count: 1 },
      } } } }));
      const context = consumeDirectChildReopenContext(cwd, { sessionId: 'root', rootNativeSessionId: 'root', source: 'resume', availableTools: ['resume_agent'] }) ?? '';
      assert.match(context, /No saved agent is currently reopenable/);
      assert.match(context, /"child"/);
      assert.ok(context.includes(LEADER_CONDUCTOR_SILVER_RULE), 'no-reopen-target SessionStart carries the canonical Silver Rule');
      assert.ok(context.includes(LEADER_CONDUCTOR_BLOCK), 'generated SessionStart guidance carries all exact canonical Conductor blocks');
      assert.ok(context.includes(LEADER_CONDUCTOR_COMPLETE_GUIDANCE), 'generated SessionStart guidance carries all supplemental safeguards');
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('keeps saved-agent descriptions but omits Conductor recovery requirements when opted out', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'omx-conductor-disabled-tracker-'));
    try {
      const path = subagentTrackingPath(cwd);
      mkdirSync(join(cwd, '.omx', 'state'), { recursive: true });
      mkdirSync(join(cwd, '.codex'), { recursive: true });
      writeFileSync(join(cwd, '.omx', 'setup-scope.json'), JSON.stringify({ scope: 'project' }));
      writeFileSync(join(cwd, '.codex', '.omx-config.json'), JSON.stringify({ conductor: { enabled: false } }));
      writeFileSync(path, JSON.stringify({ schemaVersion: 1, sessions: { root: { session_id: 'root', updated_at: '2026-07-23T00:00:00.000Z', threads: {
        child: { thread_id: 'child', kind: 'subagent', provenance_kind: NATIVE_SUBAGENT_PROVENANCE, direct_child_root_id: 'root', direct_child_parent_id: 'root', status: 'unavailable', first_seen_at: '2026-07-23T00:00:00.000Z', last_seen_at: '2026-07-23T00:00:00.000Z', turn_count: 1 },
      } } } }));
      const context = consumeDirectChildReopenContext(cwd, { sessionId: 'root', rootNativeSessionId: 'root', source: 'resume', availableTools: ['resume_agent'] }) ?? '';
      assert.match(context, /saved subagent ids found: 1/);
      assert.match(context, /No saved agent is currently reopenable/);
      assert.doesNotMatch(context, /retry each verified saved agent marked Unavailable once|attempt one replacement for the same verified assignment|Use the Leader only if subagent creation still fails/);
      assert.doesNotMatch(context, /Conductor Philosophy/);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('keeps resume and followup availability descriptive when Conductor is opted out', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'omx-conductor-disabled-continuation-'));
    try {
      const path = subagentTrackingPath(cwd);
      mkdirSync(join(cwd, '.omx', 'state'), { recursive: true });
      mkdirSync(join(cwd, '.codex'), { recursive: true });
      writeFileSync(join(cwd, '.omx', 'setup-scope.json'), JSON.stringify({ scope: 'project' }));
      writeFileSync(join(cwd, '.codex', '.omx-config.json'), JSON.stringify({ conductor: { enabled: false } }));

      const unavailableEvidence = {
        status: 'unsupported' as const,
        reason: 'native_subagents_unsupported' as const,
        source: 'hook_payload_capability' as const,
        evidenceSummary: 'native subagent continuation unavailable',
      };
      for (const { tool, availability, unsupportedNativeSubagentEvidence } of [
        { tool: 'resume_agent', availability: 'Native resume_agent is callable; saved persisted subagent ids and metadata:', unsupportedNativeSubagentEvidence: undefined },
        { tool: 'collaboration.followup_task', availability: 'Native followup_task is callable; saved persisted subagent ids and metadata:', unsupportedNativeSubagentEvidence: undefined },
        { tool: 'resume_agent', availability: 'Warning: native subagent continuation is unavailable on this host.', unsupportedNativeSubagentEvidence: unavailableEvidence },
        { tool: undefined, availability: 'Unknown: native child continuation tool availability could not be determined from this hook.', unsupportedNativeSubagentEvidence: undefined },
      ]) {
        writeFileSync(path, JSON.stringify({ schemaVersion: 1, sessions: { root: { session_id: 'root', updated_at: '2026-07-23T00:00:00.000Z', threads: {
          child: { thread_id: 'child', kind: 'subagent', provenance_kind: NATIVE_SUBAGENT_PROVENANCE, direct_child_root_id: 'root', direct_child_parent_id: 'root', status: 'available', first_seen_at: '2026-07-23T00:00:00.000Z', last_seen_at: '2026-07-23T00:00:00.000Z', turn_count: 1 },
        } } } }));
        const context = consumeDirectChildReopenContext(cwd, {
          sessionId: 'root',
          rootNativeSessionId: 'root',
          source: 'resume',
          availableTools: tool ? [tool] : undefined,
          unsupportedNativeSubagentEvidence,
        }) ?? '';
        assert.ok(context.includes(availability));
        assert.match(context, /"child"/);
        assert.match(context, /status: available/);
        assert.match(context, /Required independent reviewers must start clean/);
        assert.ok(!context.includes(LEADER_CONDUCTOR_COMPLETE_GUIDANCE));
        assert.doesNotMatch(context, /Reopen these persisted subagents|resume_agent\("child"\)|When there is work for a saved child, use the native collaboration followup_task|On newer collaboration surfaces, use followup_task|retry each verified saved agent marked Unavailable once|attempt one replacement for the same verified assignment|Use the Leader only if subagent creation still fails/);
      }
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('emits unavailable warning when explicit unsupported native subagent evidence is provided', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'omx-3866-tracker-unsupported-evidence-'));
    try {
      const path = subagentTrackingPath(cwd);
      mkdirSync(join(cwd, '.omx', 'state'), { recursive: true });
      writeFileSync(path, JSON.stringify({ schemaVersion: 1, sessions: { root: { session_id: 'root', updated_at: '2026-07-23T00:00:00.000Z', threads: {
        child: { thread_id: 'child', kind: 'subagent', provenance_kind: NATIVE_SUBAGENT_PROVENANCE, direct_child_root_id: 'root', direct_child_parent_id: 'root', status: 'available', first_seen_at: '2026-07-23T00:00:00.000Z', last_seen_at: '2026-07-23T00:00:00.000Z', turn_count: 1 },
      } } } }));
      
      // With explicit unsupported evidence, resume_agent is unavailable even with tool in inventory
      const unsupportedEvidence = { status: 'unsupported', reason: 'native_subagents_unsupported' as const, source: 'hook_payload_capability' as const, evidenceSummary: 'test evidence' };
      const contextUnavailable = consumeDirectChildReopenContext(cwd, {
        sessionId: 'root',
        rootNativeSessionId: 'root',
        source: 'resume',
        availableTools: ['read', 'resume_agent', 'edit'],
        unsupportedNativeSubagentEvidence: unsupportedEvidence,
      }) ?? '';
      
      // Should emit warning about unavailable resume_agent
      assert.match(contextUnavailable, /Warning: native subagent continuation is unavailable/);
      assert.doesNotMatch(contextUnavailable, /resume_agent\(/);
      assert.match(contextUnavailable, /retry each verified saved agent marked Unavailable once/);
      assert.match(contextUnavailable, /creating a replacement/);
      assert.ok(contextUnavailable.includes(LEADER_CONDUCTOR_SILVER_RULE), 'SessionStart carries the canonical Silver Rule verbatim');
      assert.ok(contextUnavailable.includes(LEADER_CONDUCTOR_BLOCK), 'generated SessionStart warning carries all exact canonical Conductor blocks');
      assert.ok(contextUnavailable.includes(LEADER_CONDUCTOR_COMPLETE_GUIDANCE), 'generated SessionStart warning carries all supplemental safeguards');
      assert.equal(SILVER_RULE_GUIDANCE, `- ${LEADER_CONDUCTOR_SILVER_RULE}`);
      assert.match(contextUnavailable, /it never reviews or self-reviews/);
      assert.match(contextUnavailable, /A clean replacement reviews requested fixes/);
      
      // With unsupported evidence but without availableTools, still unavailable (not unknown)
      const contextUnavailableNoTools = consumeDirectChildReopenContext(cwd, {
        sessionId: 'root',
        rootNativeSessionId: 'root',
        source: 'resume',
        unsupportedNativeSubagentEvidence: unsupportedEvidence,
      }) ?? '';
      assert.match(contextUnavailableNoTools, /Warning: native subagent continuation is unavailable/);
      assert.doesNotMatch(contextUnavailableNoTools, /Unknown:/);
      
      // Without unsupported evidence, back to unknown state (no tools in inventory)
      const contextUnknown = consumeDirectChildReopenContext(cwd, { sessionId: 'root', rootNativeSessionId: 'root', source: 'resume' }) ?? '';
      assert.match(contextUnknown, /Unknown: native child continuation tool availability could not be determined/);
      assert.match(contextUnknown, /creating a replacement/);
      assert.match(contextUnknown, /A clean replacement reviews requested fixes/);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('caps available targets in unavailable SessionStart context and keeps every unavailable id', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'omx-tracker-unavailable-display-cap-'));
    const codexHome = mkdtempSync(join(tmpdir(), 'omx-tracker-unavailable-display-cap-home-'));
    const previousCodexHome = process.env.CODEX_HOME;
    process.env.CODEX_HOME = codexHome;
    writeFileSync(join(codexHome, 'config.toml'), '[features.multi_agent_v2]\nmax_concurrent_threads_per_session = 3\n');
    try {
      const path = subagentTrackingPath(cwd);
      mkdirSync(join(cwd, '.omx', 'state'), { recursive: true });
      const threads: Record<string, unknown> = {};
      for (let index = 0; index < 3; index += 1) {
        threads[`available-${index}`] = { thread_id: `available-${index}`, kind: 'subagent', provenance_kind: NATIVE_SUBAGENT_PROVENANCE, direct_child_root_id: 'root', direct_child_parent_id: 'root', status: 'available', first_seen_at: '2026-07-23T00:00:00.000Z', last_seen_at: `2026-07-23T00:0${index}:00.000Z`, turn_count: 1 };
      }
      for (let index = 0; index < 3; index += 1) {
        threads[`unavailable-${index}`] = { thread_id: `unavailable-${index}`, kind: 'subagent', provenance_kind: NATIVE_SUBAGENT_PROVENANCE, direct_child_root_id: 'root', direct_child_parent_id: 'root', status: 'unavailable', first_seen_at: '2026-07-23T00:00:00.000Z', last_seen_at: `2026-07-23T00:1${index}:00.000Z`, turn_count: 1 };
      }
      writeFileSync(path, JSON.stringify({ schemaVersion: 1, sessions: { root: { session_id: 'root', updated_at: '2026-07-23T00:00:00.000Z', threads } } }));

      // This is the generated SessionStart context, with native continuation explicitly unavailable.
      const context = consumeDirectChildReopenContext(cwd, {
        sessionId: 'root',
        rootNativeSessionId: 'root',
        source: 'resume',
        unsupportedNativeSubagentEvidence: {
          status: 'unsupported',
          reason: 'native_subagents_unsupported',
          source: 'hook_payload_capability',
          evidenceSummary: 'test evidence',
        },
      }) ?? '';

      assert.match(context, /Warning: native subagent continuation is unavailable/);
      assert.match(context, /"available-2"/);
      assert.match(context, /"available-1"/);
      assert.doesNotMatch(context, /"available-0"/);
      assert.match(context, /1 more available saved subagent id\(s\) omitted/);
      for (let index = 0; index < 3; index += 1) assert.match(context, new RegExp(`Unavailable: \\"unavailable-${index}\\"`));
      assert.match(context, /Required independent reviewers must start clean; never substitute the Leader\/author/);
    } finally {
      if (previousCodexHome === undefined) delete process.env.CODEX_HOME;
      else process.env.CODEX_HOME = previousCodexHome;
      rmSync(codexHome, { recursive: true, force: true });
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('revokes direct-child authority when an authoritative observation moves it under a nested parent', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'omx-3284-tracker-direct-to-nested-'));
    try {
      recordNativeSubagentAuthorityObservation(cwd, { sessionIds: ['canonical', 'root'], childThreadId: 'child', parentThreadId: 'root', rootNativeSessionId: 'root' });
      recordNativeSubagentAuthorityObservation(cwd, { sessionIds: ['canonical', 'nested-parent'], childThreadId: 'child', parentThreadId: 'nested-parent', rootNativeSessionId: 'root' });
      const state = JSON.parse(readFileSync(subagentTrackingPath(cwd), 'utf8'));
      assert.equal(state.sessions.canonical.threads.child.reopen_authority_revoked, true);
      assert.equal(state.sessions.root.threads.child.reopen_authority_revoked, true);
      assert.equal(state.sessions['nested-parent'], undefined, 'incomplete nested proof must not create a child row');
      assert.equal(consumeDirectChildReopenContext(cwd, { sessionId: 'canonical', rootNativeSessionId: 'root', source: 'resume' }), null);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('repairs a complete nested chain while revoking a stale direct-child binding', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'omx-5002-tracker-direct-to-proven-nested-'));
    try {
      recordNativeSubagentAuthorityObservation(cwd, {
        sessionIds: ['canonical', 'root'],
        childThreadId: 'leaf',
        parentThreadId: 'root',
        rootNativeSessionId: 'root',
        authorityEvidence: 'valid',
      });
      recordSubagentTurnForSession(cwd, {
        sessionId: 'root', threadId: 'parent', kind: 'leader', completed: true,
        completionSource: 'native_stop_event', timestamp: '2026-12-30T18:00:00.000Z',
      });

      assert.equal(recordNativeSubagentAuthorityObservation(cwd, {
        sessionIds: ['canonical', 'root', 'parent'],
        childThreadId: 'leaf',
        parentThreadId: 'parent',
        rootNativeSessionId: 'root',
        authorityEvidence: 'valid',
        provenSubagentThreadIds: ['leaf', 'parent'],
        nativeStart: { turnId: 'nested-start' },
      }), true);

      const state = JSON.parse(readFileSync(subagentTrackingPath(cwd), 'utf8'));
      assert.equal(state.sessions.root.leader_thread_id, 'root');
      assert.equal(state.sessions.root.threads.root.kind, 'leader');
      assert.equal(state.sessions.root.threads.parent.kind, 'subagent');
      assert.equal(state.sessions.root.threads.parent.completed_at, '2026-12-30T18:00:00.000Z');
      assert.equal(state.sessions.root.threads.parent.completion_source, 'native_stop_event');
      assert.equal(state.sessions.root.threads.leaf.kind, 'subagent');
      assert.equal(state.sessions.root.threads.leaf.reopen_authority_revoked, true);
      assert.equal(consumeDirectChildReopenContext(cwd, {
        sessionId: 'canonical', rootNativeSessionId: 'root', source: 'resume',
      }), null);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('keeps same-ID bindings in a foreign root partition when repairing a proven nested chain', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'omx-5002-tracker-foreign-scope-repair-'));
    try {
      recordNativeSubagentAuthorityObservation(cwd, {
        sessionIds: ['canonical-a', 'root-a'], childThreadId: 'shared-child',
        parentThreadId: 'root-a', rootNativeSessionId: 'root-a', authorityEvidence: 'valid',
      });
      recordNativeSubagentAuthorityObservation(cwd, {
        sessionIds: ['canonical-b', 'root-b'], childThreadId: 'foreign-child',
        parentThreadId: 'root-b', rootNativeSessionId: 'root-b', authorityEvidence: 'valid',
      });
      type TestState = { sessions: Record<string, { threads: Record<string, Record<string, unknown>> }> };
      const state = JSON.parse(readFileSync(subagentTrackingPath(cwd), 'utf8')) as TestState;
      state.sessions['canonical-a'].threads['shared-child'].direct_child_root_id = 'root-b';
      state.sessions['canonical-a'].threads['shared-child'].direct_child_parent_id = 'root-b';
      const foreignThread = state.sessions['canonical-b'].threads['foreign-child'];
      delete state.sessions['canonical-b'].threads['foreign-child'];
      state.sessions['canonical-b'].threads['shared-child'] = { ...foreignThread, thread_id: 'shared-child' };
      const foreignRootThread = state.sessions['root-b'].threads['foreign-child'];
      delete state.sessions['root-b'].threads['foreign-child'];
      state.sessions['root-b'].threads['shared-child'] = { ...foreignRootThread, thread_id: 'shared-child' };
      writeFileSync(subagentTrackingPath(cwd), JSON.stringify(state));

      assert.equal(recordNativeSubagentAuthorityObservation(cwd, {
        sessionIds: ['canonical-a', 'root-a', 'parent-a'],
        childThreadId: 'shared-child',
        parentThreadId: 'parent-a',
        rootNativeSessionId: 'root-a',
        authorityEvidence: 'valid',
        provenSubagentThreadIds: ['shared-child', 'parent-a'],
      }), true);

      const repaired = JSON.parse(readFileSync(subagentTrackingPath(cwd), 'utf8')) as TestState;
      assert.equal(repaired.sessions['canonical-a'].threads['shared-child'].reopen_authority_revoked, true);
      assert.equal(repaired.sessions['root-b'].threads['shared-child'].direct_child_root_id, 'root-b');
      assert.equal(repaired.sessions['root-b'].threads['shared-child'].reopen_authority_revoked, undefined);
      assert.equal(repaired.sessions['canonical-b'].threads['shared-child'].direct_child_root_id, 'root-b');
      assert.equal(repaired.sessions['canonical-b'].threads['shared-child'].reopen_authority_revoked, undefined);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('linearizes revocation before reopen as a denied operation', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'omx-3284-tracker-revoke-first-'));
    try {
      recordNativeSubagentAuthorityObservation(cwd, { sessionIds: ['canonical', 'root'], childThreadId: 'child', parentThreadId: 'root', rootNativeSessionId: 'root' });
      recordNativeSubagentAuthorityObservation(cwd, { sessionIds: ['canonical', 'other-root'], childThreadId: 'child', parentThreadId: 'other-root', rootNativeSessionId: 'other-root' });
      assert.equal(consumeDirectChildReopenContext(cwd, { sessionId: 'canonical', rootNativeSessionId: 'root', source: 'resume' }), null);
      const state = JSON.parse(readFileSync(subagentTrackingPath(cwd), 'utf8'));
      assert.equal(state.sessions.canonical.threads.child.resume_requested_at, undefined);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('linearizes reopen before a later revocation and denies subsequent reopen', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'omx-3284-tracker-reopen-first-'));
    try {
      recordNativeSubagentAuthorityObservation(cwd, { sessionIds: ['canonical', 'root'], childThreadId: 'child', parentThreadId: 'root', rootNativeSessionId: 'root' });
      const first = consumeDirectChildReopenContext(cwd, { sessionId: 'canonical', rootNativeSessionId: 'root', source: 'resume', availableTools: ['resume_agent'] }) ?? '';
      assert.match(first, /resume_agent\("child"\)/);
      // Discovery is read-only: listing a reopen handle must not record a resume request.
      assert.equal(JSON.parse(readFileSync(subagentTrackingPath(cwd), 'utf8')).sessions.canonical.threads.child.resume_requested_at, undefined);
      recordNativeSubagentAuthorityObservation(cwd, { sessionIds: ['canonical', 'other-root'], childThreadId: 'child', parentThreadId: 'other-root', rootNativeSessionId: 'other-root' });
      assert.equal(consumeDirectChildReopenContext(cwd, { sessionId: 'canonical', rootNativeSessionId: 'root', source: 'resume' }), null);
      const revoked = JSON.parse(readFileSync(subagentTrackingPath(cwd), 'utf8'));
      assert.equal(revoked.sessions.canonical.threads.child.resume_requested_at, undefined);
      assert.equal(revoked.sessions.canonical.threads.child.reopen_authority_revoked, true);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('serializes a queued reopen behind revocation publication', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'omx-3284-tracker-contended-revoke-first-'));
    const readyPath = join(cwd, 'reopen-contended');
    const resultPath = join(cwd, 'reopen-result.json');
    let competitor: ReturnType<typeof spawn> | undefined;
    try {
      recordNativeSubagentAuthorityObservation(cwd, { sessionIds: ['canonical', 'root'], childThreadId: 'child', parentThreadId: 'root', rootNativeSessionId: 'root', authorityEvidence: 'valid' });
      __setCrossProcessPublishBarrierForTest(() => {
        competitor = spawnAuthorityCompetitor(cwd, 'reopen', readyPath, resultPath);
        waitForFileSync(readyPath, 10_000);
      });
      recordNativeSubagentAuthorityObservation(cwd, { sessionIds: ['canonical', 'other-root'], childThreadId: 'child', parentThreadId: 'other-root', rootNativeSessionId: 'other-root', authorityEvidence: 'valid' });
      __setCrossProcessPublishBarrierForTest(null);
      assert.ok(competitor);
      await waitForChildExit(competitor);
      const result = JSON.parse(readFileSync(resultPath, 'utf8'));
      assert.equal(result.observedContention, true);
      assert.equal(result.result, null);
      const state = JSON.parse(readFileSync(subagentTrackingPath(cwd), 'utf8'));
      assert.equal(state.sessions.canonical.threads.child.resume_requested_at, undefined);
      assert.equal(state.sessions.canonical.threads.child.reopen_authority_revoked, true);
    } finally {
      __setCrossProcessPublishBarrierForTest(null);
      await stopChild(competitor);
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('never grants fresh authority from absent or untrusted evidence', () => {
    for (const authorityEvidence of ['absent', 'untrusted'] as const) {
      const cwd = mkdtempSync(join(tmpdir(), `omx-3284-tracker-${authorityEvidence}-fresh-`));
      try {
        assert.equal(recordNativeSubagentAuthorityObservation(cwd, {
          sessionIds: ['canonical', 'root'], childThreadId: 'child', parentThreadId: 'root',
          rootNativeSessionId: 'root', authorityEvidence,
        }), false);
        assert.equal(existsSync(subagentTrackingPath(cwd)), false);
      } finally {
        rmSync(cwd, { recursive: true, force: true });
      }
    }
  });

  it('does not infer parent or child ownership when the selected root is absent', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'omx-5002-tracker-no-root-'));
    try {
      assert.equal(recordNativeSubagentAuthorityObservation(cwd, {
        sessionIds: ['canonical'],
        childThreadId: 'child',
        parentThreadId: 'unproven-parent',
        rootNativeSessionId: '',
        authorityEvidence: 'absent',
      }), false);
      assert.equal(existsSync(subagentTrackingPath(cwd)), false);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('records the proven root Leader when the first exact native event is nested', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'omx-5002-tracker-nested-first-'));
    try {
      assert.equal(recordNativeSubagentAuthorityObservation(cwd, {
        sessionIds: ['root', 'parent'],
        childThreadId: 'leaf',
        parentThreadId: 'parent',
        rootNativeSessionId: 'root',
        authorityEvidence: 'valid',
        provenSubagentThreadIds: ['leaf', 'parent'],
        nativeStart: { turnId: 'leaf-start' },
      }), true);
      const state = JSON.parse(readFileSync(subagentTrackingPath(cwd), 'utf8'));
      assert.equal(state.sessions.root.leader_thread_id, 'root');
      assert.equal(state.sessions.root.threads.root.kind, 'leader');
      assert.equal(state.sessions.root.threads.parent.kind, 'subagent');
      assert.equal(state.sessions.root.threads.leaf.kind, 'subagent');
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('revokes a stale direct-child grant when a Stop proves nested ancestry', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'omx-5002-tracker-nested-stop-first-'));
    try {
      recordNativeSubagentAuthorityObservation(cwd, {
        sessionIds: ['root'],
        childThreadId: 'leaf',
        parentThreadId: 'root',
        rootNativeSessionId: 'root',
        authorityEvidence: 'valid',
      });
      await recordProvenSubagentTurnForSession(cwd, {
        sessionId: 'root',
        threadId: 'leaf',
        turnId: 'leaf-stop',
        kind: 'subagent',
        ownershipProven: true,
        leaderThreadId: 'root',
        completed: true,
        completionSource: 'native_stop_event',
      }, 'root', [], ['leaf', 'parent']);
      const state = JSON.parse(readFileSync(subagentTrackingPath(cwd), 'utf8'));
      assert.equal(state.sessions.root.leader_thread_id, 'root');
      assert.equal(state.sessions.root.threads.root.kind, 'leader');
      assert.equal(state.sessions.root.threads.parent.kind, 'subagent');
      assert.equal(state.sessions.root.threads.leaf.kind, 'subagent');
      assert.equal(state.sessions.root.threads.leaf.reopen_authority_revoked, true);
      assert.equal(consumeDirectChildReopenContext(cwd, {
        sessionId: 'root', rootNativeSessionId: 'root', source: 'resume',
      }), null);
      assert.equal(state.sessions.root.threads.leaf.completion_source, 'native_stop_event');
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('propagates proven leaf completion into an existing ancestor partition', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'omx-5002-tracker-ancestor-completion-'));
    try {
      await recordSubagentTurnForSession(cwd, {
        sessionId: 'root', threadId: 'root', kind: 'leader',
      });
      await recordSubagentTurnForSession(cwd, {
        sessionId: 'parent', threadId: 'parent', kind: 'leader',
      });

      await recordProvenSubagentTurnForSession(cwd, {
        sessionId: 'root', threadId: 'leaf', kind: 'subagent', ownershipProven: true,
        leaderThreadId: 'root', completed: true, completionSource: 'native_stop_event',
        timestamp: '2026-12-30T18:30:00.000Z',
      }, 'root', [], ['leaf', 'parent']);

      const state = JSON.parse(readFileSync(subagentTrackingPath(cwd), 'utf8'));
      assert.equal(state.sessions.parent.threads.parent.kind, 'subagent');
      assert.equal(state.sessions.parent.threads.leaf.kind, 'subagent');
      assert.equal(state.sessions.parent.threads.leaf.completed_at, '2026-12-30T18:30:00.000Z');
      assert.equal(state.sessions.parent.threads.leaf.completion_source, 'native_stop_event');
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('can record an explicitly spawned subagent as subagent even when it is the first seen thread', () => {
    let state = createSubagentTrackingState();
    state = recordSubagentTurn(state, {
      sessionId: 'sess-ralplan',
      threadId: 'thread-architect',
      timestamp: '2026-05-28T17:59:43.270Z',
      mode: 'architect',
      kind: 'subagent',
    });
    state = recordSubagentTurn(state, {
      sessionId: 'sess-ralplan',
      threadId: 'thread-critic',
      timestamp: '2026-05-28T18:01:49.547Z',
      mode: 'critic',
      kind: 'subagent',
    });

    const summary = summarizeSubagentSession(state, 'sess-ralplan', {
      now: '2026-05-28T18:02:00.000Z',
      activeWindowMs: 120_000,
    });

    assert.equal(state.sessions['sess-ralplan']?.leader_thread_id, undefined);
    assert.equal(state.sessions['sess-ralplan']?.threads['thread-architect']?.kind, 'subagent');
    assert.equal(state.sessions['sess-ralplan']?.threads['thread-critic']?.kind, 'subagent');
    assert.deepEqual(summary?.allSubagentThreadIds, ['thread-architect', 'thread-critic']);
  });

  it('keeps an explicitly spawned first-seen subagent as subagent after a generic follow-up turn', () => {
    let state = createSubagentTrackingState();
    state = recordSubagentTurn(state, {
      sessionId: 'sess-ralplan',
      threadId: 'thread-architect',
      timestamp: '2026-05-28T17:59:43.270Z',
      mode: 'architect',
      kind: 'subagent',
    });
    state = recordSubagentTurn(state, {
      sessionId: 'sess-ralplan',
      threadId: 'thread-architect',
      turnId: 'turn-after-session-start',
      timestamp: '2026-05-28T18:00:05.000Z',
      mode: 'architect',
    });

    assert.equal(state.sessions['sess-ralplan']?.leader_thread_id, undefined);
    assert.equal(state.sessions['sess-ralplan']?.threads['thread-architect']?.kind, 'subagent');
    assert.equal(state.sessions['sess-ralplan']?.threads['thread-architect']?.turn_count, 2);
    assert.equal(state.sessions['sess-ralplan']?.threads['thread-architect']?.last_turn_id, 'turn-after-session-start');
  });

  it('reopens a completed native subagent on later turn activity without counting each activity as a turn', () => {
    let state = createSubagentTrackingState();
    state = recordSubagentTurn(state, {
      sessionId: 'sess-ralplan',
      threadId: 'thread-planner',
      kind: 'subagent',
      provenanceKind: NATIVE_SUBAGENT_PROVENANCE,
      mode: 'planner',
      nativeStarted: true,
      turnId: 'planner-turn-1',
      timestamp: '2026-05-28T17:59:40.000Z',
    });
    state = recordSubagentTurn(state, {
      sessionId: 'sess-ralplan',
      threadId: 'thread-planner',
      turnId: 'planner-turn-1',
      completed: true,
      completionSource: 'native_stop_event',
      timestamp: '2026-05-28T18:00:00.000Z',
    });
    assert.equal(state.sessions['sess-ralplan']?.threads['thread-planner']?.status, 'closed');
    assert.equal(state.sessions['sess-ralplan']?.threads['thread-planner']?.native_started_at, '2026-05-28T17:59:40.000Z');
    assert.equal(state.sessions['sess-ralplan']?.threads['thread-planner']?.turn_count, 2);

    state = recordSubagentTurn(state, {
      sessionId: 'sess-ralplan',
      threadId: 'thread-planner',
      kind: 'subagent',
      activityOnly: true,
      turnId: 'planner-turn-2',
      timestamp: '2026-05-28T18:01:00.000Z',
    });
    const resumed = state.sessions['sess-ralplan']?.threads['thread-planner'];
    assert.ok(resumed);
    assert.equal(resumed.completed_at, undefined);
    assert.equal(resumed.status, undefined);
    assert.equal(resumed.native_started_at, '2026-05-28T17:59:40.000Z');
    assert.equal(resumed.turn_count, 2);
    assert.equal(resumed.last_turn_id, 'planner-turn-2');
    assert.equal(resumed.last_seen_at, '2026-05-28T18:01:00.000Z');

    const recentActivity = recordSubagentTurn(state, {
      sessionId: 'sess-ralplan',
      threadId: 'thread-planner',
      kind: 'subagent',
      activityOnly: true,
      turnId: 'planner-turn-2',
      timestamp: '2026-05-28T18:01:10.000Z',
    });
    assert.deepEqual(
      recentActivity.sessions['sess-ralplan']?.threads['thread-planner'],
      resumed,
      'recent activity on an already-active turn does not churn tracker timestamps',
    );

    const untracked = recordSubagentTurn(createSubagentTrackingState(), {
      sessionId: 'sess-ralplan',
      threadId: 'missing-child',
      kind: 'subagent',
      activityOnly: true,
      timestamp: '2026-05-28T18:01:00.000Z',
    });
    assert.deepEqual(untracked.sessions, {});
  });

  it('does not promote existing subagent evidence when the same thread later acts as a parent', () => {
    let state = createSubagentTrackingState();
    state = recordSubagentTurn(state, {
      sessionId: 'sess-ralplan',
      threadId: 'thread-architect',
      timestamp: '2026-05-28T17:59:43.270Z',
      mode: 'architect',
      kind: 'subagent',
    });
    state = recordSubagentTurn(state, {
      sessionId: 'sess-ralplan',
      threadId: 'thread-architect',
      timestamp: '2026-05-28T18:00:10.000Z',
      mode: 'architect',
      kind: 'leader',
    });

    assert.equal(state.sessions['sess-ralplan']?.leader_thread_id, undefined);
    assert.equal(state.sessions['sess-ralplan']?.threads['thread-architect']?.kind, 'subagent');
  });

  it('does not promote a known subagent when it becomes an immediate parent', () => {
    let state = createSubagentTrackingState();
    state = recordSubagentTurn(state, {
      sessionId: 'sess-ralplan',
      threadId: 'thread-architect',
      timestamp: '2026-05-28T17:59:43.270Z',
      mode: 'architect',
      kind: 'subagent',
    });
    state = recordSubagentTurn(state, {
      sessionId: 'sess-ralplan',
      threadId: 'thread-researcher',
      timestamp: '2026-05-28T18:00:10.000Z',
      mode: 'researcher',
      kind: 'subagent',
      leaderThreadId: 'thread-architect',
    });

    const summary = summarizeSubagentSession(state, 'sess-ralplan', {
      now: '2026-05-28T18:00:11.000Z',
      activeWindowMs: 120_000,
    });

    assert.equal(state.sessions['sess-ralplan']?.leader_thread_id, undefined);
    assert.equal(state.sessions['sess-ralplan']?.threads['thread-architect']?.kind, 'subagent');
    assert.equal(state.sessions['sess-ralplan']?.threads['thread-researcher']?.kind, 'subagent');
    assert.deepEqual(summary?.allSubagentThreadIds, ['thread-architect', 'thread-researcher']);
  });

  it('does not downgrade a known leader when later native metadata claims the same thread as subagent', () => {
    let state = createSubagentTrackingState();
    state = recordSubagentTurn(state, {
      sessionId: 'sess-ralplan',
      threadId: 'thread-leader',
      timestamp: '2026-05-28T17:59:40.000Z',
      mode: 'ralplan',
    });
    state = recordSubagentTurn(state, {
      sessionId: 'sess-ralplan',
      threadId: 'thread-leader',
      timestamp: '2026-05-28T17:59:43.270Z',
      mode: 'architect',
      kind: 'subagent',
    });

    assert.equal(state.sessions['sess-ralplan']?.leader_thread_id, 'thread-leader');
    assert.equal(state.sessions['sess-ralplan']?.threads['thread-leader']?.kind, 'leader');
  });

  it('excludes a corrupt leader thread from trusted subagent summaries even when kind is subagent', () => {
    const state = createSubagentTrackingState();
    state.sessions['sess-corrupt'] = {
      session_id: 'sess-corrupt',
      leader_thread_id: 'thread-leader',
      updated_at: '2026-05-28T19:04:17.000Z',
      threads: {
        'thread-leader': {
          thread_id: 'thread-leader',
          kind: 'subagent',
          first_seen_at: '2026-05-28T19:04:17.000Z',
          last_seen_at: '2026-05-28T19:04:17.000Z',
          turn_count: 2,
        },
        'thread-child': {
          thread_id: 'thread-child',
          kind: 'subagent',
          first_seen_at: '2026-05-28T19:04:18.000Z',
          last_seen_at: '2026-05-28T19:04:18.000Z',
          turn_count: 1,
        },
      },
    };

    const summary = summarizeSubagentSession(state, 'sess-corrupt', {
      now: '2026-05-28T19:04:19.000Z',
      activeWindowMs: 120_000,
    });

    assert.deepEqual(summary?.allSubagentThreadIds, ['thread-child']);
    assert.deepEqual(summary?.activeSubagentThreadIds, ['thread-child']);
  });

  it('reconciles completed subagent threads before reporting active wait state', () => {
    let state = createSubagentTrackingState();
    state = recordSubagentTurn(state, {
      sessionId: 'sess-1',
      threadId: 'leader-thread',
      turnId: 'turn-1',
      timestamp: '2026-03-17T00:00:00.000Z',
      mode: 'ralplan',
    });
    state = recordSubagentTurn(state, {
      sessionId: 'sess-1',
      threadId: 'sub-thread-1',
      turnId: 'turn-2',
      timestamp: '2026-03-17T00:00:30.000Z',
      mode: 'architect',
    });
    state = recordSubagentTurn(state, {
      sessionId: 'sess-1',
      threadId: 'sub-thread-1',
      turnId: 'turn-3',
      timestamp: '2026-03-17T00:00:45.000Z',
      mode: 'architect',
      completed: true,
      completionSource: 'notify-fallback-watcher',
    });

    const summary = summarizeSubagentSession(state, 'sess-1', {
      now: '2026-03-17T00:01:00.000Z',
      activeWindowMs: 120_000,
    });

    assert.deepEqual(summary?.allSubagentThreadIds, ['sub-thread-1']);
    assert.deepEqual(summary?.activeSubagentThreadIds, []);
    assert.equal(state.sessions['sess-1']?.threads['sub-thread-1']?.completion_source, 'notify-fallback-watcher');
  });

  it('preserves explicit unavailable and closed status in summaries even when threads are still recent', () => {
    let state = createSubagentTrackingState();
    state = recordSubagentTurn(state, {
      sessionId: 'sess-1',
      threadId: 'leader-thread',
      turnId: 'turn-1',
      timestamp: '2026-03-17T00:00:00.000Z',
      mode: 'ralplan',
    });
    state = recordSubagentTurn(state, {
      sessionId: 'sess-1',
      threadId: 'sub-thread-unavailable',
      turnId: 'turn-2',
      timestamp: '2026-03-17T00:00:30.000Z',
      mode: 'architect',
      status: 'unavailable',
    });
    state = recordSubagentTurn(state, {
      sessionId: 'sess-1',
      threadId: 'sub-thread-closed',
      turnId: 'turn-3',
      timestamp: '2026-03-17T00:00:45.000Z',
      mode: 'critic',
      status: 'closed',
    });

    const summary = summarizeSubagentSession(state, 'sess-1', {
      now: '2026-03-17T00:01:00.000Z',
      activeWindowMs: 120_000,
    });

    const ledger = buildSubagentResumeLedger(state, 'sess-1', {
      now: '2026-03-17T00:01:00.000Z',
      activeWindowMs: 120_000,
    });

    assert.deepEqual(summary?.activeSubagentThreadIds, []);
    assert.deepEqual(summary?.savedSubagents, [
      {
        agentId: 'sub-thread-closed',
        threadId: 'sub-thread-closed',
        role: 'critic',
        laneId: 'critic',
        status: 'closed',
      },
      {
        agentId: 'sub-thread-unavailable',
        threadId: 'sub-thread-unavailable',
        role: 'architect',
        laneId: 'architect',
        status: 'unavailable',
      },
    ]);
    assert.deepEqual(ledger?.activeSubagentThreadIds, []);
  });

  it('reactivates a notify-fallback-completed subagent thread after a later non-complete turn', () => {
    let state = createSubagentTrackingState();
    state = recordSubagentTurn(state, {
      sessionId: 'sess-1',
      threadId: 'leader-thread',
      turnId: 'turn-1',
      timestamp: '2026-03-17T00:00:00.000Z',
      mode: 'ralplan',
    });
    state = recordSubagentTurn(state, {
      sessionId: 'sess-1',
      threadId: 'sub-thread-1',
      turnId: 'turn-2',
      timestamp: '2026-03-17T00:00:30.000Z',
      mode: 'architect',
      completed: true,
      completionSource: 'notify-fallback-watcher',
    });
    state = recordSubagentTurn(state, {
      sessionId: 'sess-1',
      threadId: 'sub-thread-1',
      turnId: 'turn-3',
      timestamp: '2026-03-17T00:01:00.000Z',
      mode: 'architect',
    });

    const summary = summarizeSubagentSession(state, 'sess-1', {
      now: '2026-03-17T00:01:15.000Z',
      activeWindowMs: 120_000,
    });
    const ledger = buildSubagentResumeLedger(state, 'sess-1', {
      now: '2026-03-17T00:01:15.000Z',
      activeWindowMs: 120_000,
    });
    const thread = state.sessions['sess-1']?.threads['sub-thread-1'];

    assert.deepEqual(summary?.activeSubagentThreadIds, ['sub-thread-1']);
    assert.deepEqual(summary?.savedSubagents, [
      {
        agentId: 'sub-thread-1',
        threadId: 'sub-thread-1',
        role: 'architect',
        laneId: 'architect',
        status: 'available',
      },
    ]);
    assert.deepEqual(ledger?.activeSubagentThreadIds, ['sub-thread-1']);
    assert.equal(ledger?.savedSubagents[0]?.status, 'available');
    assert.equal(thread?.status, undefined);
    assert.equal(thread?.completed_at, undefined);
    assert.equal(thread?.last_completed_turn_id, undefined);
    assert.equal(thread?.completion_source, undefined);
    assert.equal(thread?.last_turn_id, 'turn-3');
  });

  it('records role and lane metadata for restart resume/reuse summaries', () => {
    let state = createSubagentTrackingState();
    state = recordSubagentTurn(state, {
      sessionId: 'sess-conductor',
      threadId: 'thread-leader',
      timestamp: '2026-06-29T00:00:00.000Z',
      mode: 'ralph',
      kind: 'leader',
    });
    state = recordSubagentTurn(state, {
      sessionId: 'sess-conductor',
      threadId: 'thread-executor',
      timestamp: '2026-06-29T00:00:30.000Z',
      mode: 'executor',
      role: 'executor',
      provenanceKind: NATIVE_SUBAGENT_PROVENANCE,
      laneId: 'implementation-fix',
      scope: 'runtime hook guard',
      agentNickname: 'worker-1',
      kind: 'subagent',
      leaderThreadId: 'thread-leader',
    });

    const summary = summarizeSubagentSession(state, 'sess-conductor', {
      now: '2026-06-29T00:01:00.000Z',
      activeWindowMs: 120_000,
    });

    assert.deepEqual(summary?.savedSubagents, [
      {
        agentId: 'thread-executor',
        threadId: 'thread-executor',
        role: 'executor',
        laneId: 'implementation-fix',
        scope: 'runtime hook guard',
        agentNickname: 'worker-1',
        status: 'available',
      },
    ]);
    assert.equal(state.sessions['sess-conductor']?.threads['thread-executor']?.role, 'executor');
    assert.equal(state.sessions['sess-conductor']?.threads['thread-executor']?.lane_id, 'implementation-fix');
    assert.equal(state.sessions['sess-conductor']?.threads['thread-executor']?.provenance_kind, NATIVE_SUBAGENT_PROVENANCE);
  });

  it('builds a reusable ledger that preserves unavailable status and handoff summaries', () => {
    let state = createSubagentTrackingState();
    state = recordSubagentTurn(state, {
      sessionId: 'sess-conductor',
      threadId: 'thread-leader',
      timestamp: '2026-06-29T00:00:00.000Z',
      mode: 'ralph',
      kind: 'leader',
    });
    state = recordSubagentTurn(state, {
      sessionId: 'sess-conductor',
      threadId: 'thread-architect',
      timestamp: '2026-06-29T00:00:30.000Z',
      mode: 'architect',
      role: 'architect',
      laneId: 'plan-review',
      scope: 'runtime hook guard',
      agentNickname: 'reviewer-1',
      kind: 'subagent',
      leaderThreadId: 'thread-leader',
      lastHandoffSummary: 'architect reviewed v1 and requested reuse of the same lane',
      status: 'available',
    });
    state = recordSubagentTurn(state, {
      sessionId: 'sess-conductor',
      threadId: 'thread-critic',
      timestamp: '2026-06-29T00:01:00.000Z',
      mode: 'critic',
      role: 'critic',
      laneId: 'risk-review',
      scope: 'runtime hook guard',
      kind: 'subagent',
      leaderThreadId: 'thread-leader',
      lastHandoffSummary: 'critic paused pending planner response',
      status: 'unavailable',
    });

    const ledger = buildSubagentResumeLedger(state, 'sess-conductor', {
      now: '2026-06-29T00:01:30.000Z',
      activeWindowMs: 120_000,
    });

    assert.ok(ledger);
    assert.deepEqual(
      ledger?.resumeTargets.map((entry) => entry.agentId),
      ['thread-architect', 'thread-critic'],
    );
    assert.equal(ledger?.savedSubagents.find((entry) => entry.agentId === 'thread-architect')?.status, 'available');
    assert.equal(ledger?.savedSubagents.find((entry) => entry.agentId === 'thread-architect')?.lastHandoffSummary, 'architect reviewed v1 and requested reuse of the same lane');
    assert.equal(ledger?.savedSubagents.find((entry) => entry.agentId === 'thread-critic')?.status, 'unavailable');
    assert.equal(ledger?.savedSubagents.find((entry) => entry.agentId === 'thread-critic')?.lastHandoffSummary, 'critic paused pending planner response');
    assert.deepEqual(
      selectReusableSubagentEntry(ledger?.resumeTargets ?? [], {
        role: 'architect',
        laneId: 'plan-review',
        scope: 'runtime hook guard',
      })?.agentId,
      'thread-architect',
    );
    assert.equal(
      selectReusableSubagentEntry(
        [
          {
            agentId: 'thread-executor',
            threadId: 'thread-executor',
            role: 'executor',
            laneId: 'plan-review',
            scope: 'runtime hook guard',
            status: 'available',
            lastSeenAt: '2026-06-29T00:01:25.000Z',
          },
          {
            agentId: 'thread-architect',
            threadId: 'thread-architect',
            role: 'architect',
            laneId: 'plan-review',
            scope: 'runtime hook guard',
            status: 'closed',
            lastSeenAt: '2026-06-29T00:01:20.000Z',
          },
        ],
        {
          role: 'architect',
          laneId: 'plan-review',
          scope: 'runtime hook guard',
        },
      )?.agentId,
      'thread-architect',
    );
    assert.equal(
      selectReusableSubagentEntry(
        [
          {
            agentId: 'thread-critic',
            threadId: 'thread-critic',
            role: 'critic',
            laneId: 'risk-review',
            scope: 'runtime hook guard',
            status: 'unavailable',
          },
        ],
        {
          role: 'critic',
          laneId: 'risk-review',
          scope: 'runtime hook guard',
        },
      ),
      null,
    );
    assert.equal(
      selectReusableSubagentEntry(
        [
          {
            agentId: 'thread-executor',
            threadId: 'thread-executor',
            role: 'executor',
            laneId: 'plan-review',
            scope: 'runtime hook guard',
            status: 'available',
          },
        ],
        {
          role: 'architect',
          laneId: 'plan-review',
          scope: 'runtime hook guard',
        },
      ),
      null,
    );
    assert.deepEqual(
      ledger?.unavailableSubagents.map((entry) => entry.agentId),
      ['thread-critic'],
    );
  });

  it('preserves explicit closed ledger status so older available lanes win reuse selection', () => {
    let state = createSubagentTrackingState();
    state = recordSubagentTurn(state, {
      sessionId: 'sess-conductor',
      threadId: 'thread-leader',
      timestamp: '2026-06-29T00:00:00.000Z',
      mode: 'ralph',
      kind: 'leader',
    });
    state = recordSubagentTurn(state, {
      sessionId: 'sess-conductor',
      threadId: 'thread-available-older',
      timestamp: '2026-06-29T00:00:30.000Z',
      mode: 'executor',
      role: 'executor',
      laneId: 'implementation-fix',
      scope: 'conductor reuse ledger',
      kind: 'subagent',
      leaderThreadId: 'thread-leader',
      status: 'available',
    });
    state = recordSubagentTurn(state, {
      sessionId: 'sess-conductor',
      threadId: 'thread-closed-recent',
      timestamp: '2026-06-29T00:01:30.000Z',
      mode: 'executor',
      role: 'executor',
      laneId: 'implementation-fix',
      scope: 'conductor reuse ledger',
      kind: 'subagent',
      leaderThreadId: 'thread-leader',
      status: 'closed',
    });

    const ledger = buildSubagentResumeLedger(state, 'sess-conductor', {
      now: '2026-06-29T00:01:45.000Z',
      activeWindowMs: 120_000,
    });

    assert.ok(ledger);
    assert.equal(ledger.savedSubagents.find((entry) => entry.agentId === 'thread-closed-recent')?.status, 'closed');
    assert.deepEqual(
      ledger.resumeTargets.map((entry) => entry.agentId),
      ['thread-available-older', 'thread-closed-recent'],
    );
    assert.equal(
      selectReusableSubagentEntry(ledger.resumeTargets, {
        role: 'executor',
        laneId: 'implementation-fix',
        scope: 'conductor reuse ledger',
      })?.agentId,
      'thread-available-older',
    );
  });

  it('does not let a stale owner release a successor lock', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-subagent-tracker-'));
    const resourcePath = join(cwd, 'lock-resource');
    const lockPath = crossProcessLockPath(resourcePath);
    const successorReadyPath = join(cwd, 'successor-ready');
    const successorReleasePath = join(cwd, 'successor-release');
    let successor: ReturnType<typeof spawn> | undefined;
    try {
      withCrossProcessFileLockSync(resourcePath, () => {
        writeFileSync(lockPath, crossProcessLockClaim('expired-owner-token', process.pid, Date.now() - CROSS_PROCESS_LOCK_LEASE_MS - 1, 'remote-test-host'));
        successor = spawnCrossProcessLockHolder(resourcePath, successorReadyPath, successorReleasePath);
        waitForFileSync(successorReadyPath);
      });

      assert.ok(successor);
      const successorClaim = JSON.parse(readFileSync(lockPath, 'utf-8')) as { token?: unknown; pid?: unknown };
      assert.equal(successorClaim.pid, successor.pid);
      assert.notEqual(successorClaim.token, 'expired-owner-token');
      assert.ok(existsSync(lockPath));

      writeFileSync(successorReleasePath, 'release\n');
      await waitForChildExit(successor);
      assert.equal(existsSync(lockPath), false);
    } finally {
      await stopChild(successor);
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('removes displaced quarantine and release artifacts when a replacement wins restoration', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-subagent-tracker-'));
    const resourcePath = join(cwd, 'lock-resource');
    const lockPath = crossProcessLockPath(resourcePath);
    try {
      writeFileSync(lockPath, crossProcessLockClaim('stale-remote-token', process.pid, Date.now() - CROSS_PROCESS_LOCK_LEASE_MS - 1, 'remote-test-host'));
      __setCrossProcessQuarantineBarrierForTest((replacementPath, quarantinedPath) => {
        writeFileSync(quarantinedPath, crossProcessLockClaim('fresh-replacement-token', process.pid, Date.now()));
        writeFileSync(replacementPath, crossProcessLockClaim('fresh-successor-token', process.pid, Date.now()));
      });
      assert.throws(
        () => withCrossProcessFileLockSync(resourcePath, () => 'must not acquire', { maxAttempts: 1, retryMs: 1 }),
        /Timed out waiting for cross-process lock/,
      );
      assert.deepEqual(readdirSync(cwd).filter((entry) => entry.endsWith('.quarantine') || entry.endsWith('.release')), []);
      await rm(lockPath, { force: true });

      __setCrossProcessQuarantineBarrierForTest((replacementPath, quarantinedPath) => {
        writeFileSync(quarantinedPath, crossProcessLockClaim('release-replacement-token', process.pid, Date.now()));
        writeFileSync(replacementPath, crossProcessLockClaim('release-successor-token', process.pid, Date.now()));
      });
      assert.equal(withCrossProcessFileLockSync(resourcePath, () => 'released'), 'released');
      assert.deepEqual(readdirSync(cwd).filter((entry) => entry.endsWith('.quarantine') || entry.endsWith('.release')), []);
    } finally {
      __setCrossProcessQuarantineBarrierForTest(null);
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('sweeps only lease-aged parseable lock displacement artifacts', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-subagent-tracker-'));
    const resourcePath = join(cwd, 'lock-resource');
    const lockPath = crossProcessLockPath(resourcePath);
    const oldQuarantinePath = `${lockPath}.${Date.now() - CROSS_PROCESS_LOCK_LEASE_MS - 1}.fixture.quarantine`;
    const freshReleasePath = `${lockPath}.${Date.now()}.fixture.release`;
    const malformedTimestampPath = `${lockPath}.notanumber.fixture.quarantine`;
    try {
      writeFileSync(oldQuarantinePath, 'old\n');
      writeFileSync(freshReleasePath, 'fresh\n');
      writeFileSync(malformedTimestampPath, 'malformed\n');

      assert.equal(withCrossProcessFileLockSync(resourcePath, () => 'swept'), 'swept');

      assert.equal(existsSync(oldQuarantinePath), false);
      assert.equal(existsSync(freshReleasePath), true);
      assert.equal(existsSync(malformedTimestampPath), true);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('bounds the displacement-artifact sweep by a fixed per-acquisition cap, oldest-first', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-subagent-tracker-'));
    const resourcePath = join(cwd, 'lock-resource');
    const lockPath = crossProcessLockPath(resourcePath);
    const overflow = 5;
    const total = CROSS_PROCESS_LOCK_ARTIFACT_SWEEP_CAP + overflow;
    const base = Date.now() - CROSS_PROCESS_LOCK_LEASE_MS - total - 1;
    const artifactPaths: string[] = [];
    try {
      for (let i = 0; i < total; i += 1) {
        // Distinct ascending timestamps so oldest-first ordering is deterministic.
        const path = `${lockPath}.${base + i}.fixture-${String(i).padStart(4, '0')}.quarantine`;
        writeFileSync(path, `artifact-${i}\n`);
        artifactPaths.push(path);
      }
      // First acquisition removes exactly CAP oldest artifacts (bounded work).
      assert.equal(withCrossProcessFileLockSync(resourcePath, () => 'first'), 'first');
      const remainingAfterFirst = artifactPaths.filter((path) => existsSync(path));
      assert.equal(remainingAfterFirst.length, overflow);
      // Survivors are the newest ones (deterministic oldest-first cap).
      assert.deepEqual(remainingAfterFirst, artifactPaths.slice(CROSS_PROCESS_LOCK_ARTIFACT_SWEEP_CAP));
      // A subsequent acquisition drains the remaining backlog.
      assert.equal(withCrossProcessFileLockSync(resourcePath, () => 'second'), 'second');
      assert.deepEqual(artifactPaths.filter((path) => existsSync(path)), []);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('treats an already-removed displaced release artifact as a clean terminal cleanup', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-subagent-tracker-'));
    const resourcePath = join(cwd, 'lock-resource');
    try {
      // Simulate a concurrent bounded sweep unlinking the in-flight displaced .release
      // between the release rename and its restore attempt: cleanup must fence to a clean
      // terminal outcome (never throw from cleanup after a successful publication).
      __setCrossProcessQuarantineBarrierForTest((_lockPath, quarantinedPath) => {
        rmSync(quarantinedPath, { force: true });
      });
      assert.equal(withCrossProcessFileLockSync(resourcePath, () => 'published'), 'published');
      assert.equal(existsSync(crossProcessLockPath(resourcePath)), false);
    } finally {
      __setCrossProcessQuarantineBarrierForTest(null);
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('reclaims a dead-owner cross-process lock', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-subagent-tracker-'));
    const resourcePath = join(cwd, 'lock-resource');
    try {
      const child = spawn(process.execPath, ['--eval', '']);
      const deadOwnerPid = child.pid;
      await waitForChildExit(child);
      assert.ok(deadOwnerPid);
      await writeFile(
        crossProcessLockPath(resourcePath),
        crossProcessLockClaim('dead-owner-token', deadOwnerPid, Date.now()),
      );

      assert.equal(withCrossProcessFileLockSync(resourcePath, () => 'dead lock recovered'), 'dead lock recovered');
      assert.equal(existsSync(crossProcessLockPath(resourcePath)), false);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('does not steal a live different-pid lock within its lease', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-subagent-tracker-'));
    const resourcePath = join(cwd, 'lock-resource');
    const lockPath = crossProcessLockPath(resourcePath);
    const liveOwner = spawn(process.execPath, ['--eval', 'setInterval(() => {}, 1_000)']);
    let operationRan = false;
    try {
      assert.ok(liveOwner.pid);
      const claim = crossProcessLockClaim('live-owner-token', liveOwner.pid, Date.now());
      await writeFile(lockPath, claim);

      assert.throws(
        () => withCrossProcessFileLockSync(resourcePath, () => {
          operationRan = true;
        }, { maxAttempts: 2, retryMs: 1 }),
        /Timed out waiting for cross-process lock/,
      );
      assert.equal(operationRan, false);
      assert.equal(readFileSync(lockPath, 'utf-8'), claim);
    } finally {
      await stopChild(liveOwner);
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('fences a stalled claimant after a remote-lease successor publishes', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-subagent-tracker-'));
    const resourcePath = join(cwd, 'lock-resource');
    const lockPath = crossProcessLockPath(resourcePath);
    const successorReadyPath = join(cwd, 'successor-ready');
    const successorReleasePath = join(cwd, 'successor-release');
    const publicationPath = join(cwd, 'publication');
    let successor: ReturnType<typeof spawn> | undefined;
    try {
      assert.throws(
        () => withCrossProcessFileLockSync(resourcePath, (context) => {
          writeFileSync(
            lockPath,
            crossProcessLockClaim('stalled-remote-token', process.pid, Date.now() - CROSS_PROCESS_LOCK_LEASE_MS - 1, 'remote-test-host'),
          );
          successor = spawnCrossProcessLockHolder(resourcePath, successorReadyPath, successorReleasePath, publicationPath);
          waitForFileSync(successorReadyPath);
          context.assertOwnership();
          writeFileSync(publicationPath, 'stale predecessor\n');
        }),
        CrossProcessLockLostError,
      );
      assert.ok(successor);
      assert.equal(readFileSync(publicationPath, 'utf-8'), 'successor\n');
      assert.ok(existsSync(lockPath));
    } finally {
      if (successor) {
        writeFileSync(successorReleasePath, 'release\n');
        await waitForChildExit(successor);
      }
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('prevents a fenced predecessor from publishing after its staged slot is swept', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-subagent-tracker-'));
    const resourcePath = join(cwd, 'lock-resource');
    const lockPath = crossProcessLockPath(resourcePath);
    let barrierRuns = 0;
    try {
      __setCrossProcessPublishBarrierForTest(() => {
        barrierRuns += 1;
        writeFileSync(
          lockPath,
          crossProcessLockClaim('stalled-remote-token', process.pid, Date.now() - CROSS_PROCESS_LOCK_LEASE_MS - 1, 'remote-test-host'),
        );
        withCrossProcessFileLockSync(resourcePath, (context) => {
          context.publish('S_B');
        }, { maxAttempts: 2, retryMs: 1 });
      });

      assert.throws(
        () => withCrossProcessFileLockSync(resourcePath, (context) => {
          context.publish('S_A');
        }),
        CrossProcessLockLostError,
      );
      assert.equal(barrierRuns, 1);
      assert.equal(readFileSync(resourcePath, 'utf-8'), 'S_B');
    } finally {
      __setCrossProcessPublishBarrierForTest(null);
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('rejects publication when the claim is replaced but the stage is not yet swept', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-subagent-tracker-'));
    const resourcePath = join(cwd, 'lock-resource');
    try {
      __setCrossProcessPublishBarrierForTest(() => {
        writeFileSync(crossProcessLockPath(resourcePath), crossProcessLockClaim('successor-token', process.pid, Date.now(), 'remote-test-host'));
      });
      assert.throws(
        () => withCrossProcessFileLockSync(resourcePath, (context) => context.publish('S_A')),
        CrossProcessLockLostError,
      );
      assert.equal(existsSync(resourcePath), false);
    } finally {
      __setCrossProcessPublishBarrierForTest(null);
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('reports lock loss when a successor sweeps a staged slot before publication opens it', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-subagent-tracker-'));
    const resourcePath = join(cwd, 'lock-resource');
    const lockPath = crossProcessLockPath(resourcePath);
    try {
      withCrossProcessFileLockSync(resourcePath, (context) => {
        writeFileSync(
          lockPath,
          crossProcessLockClaim('stalled-remote-token', process.pid, Date.now() - CROSS_PROCESS_LOCK_LEASE_MS - 1, 'remote-test-host'),
        );
        withCrossProcessFileLockSync(resourcePath, (successor) => {
          successor.publish('S_B');
        }, { maxAttempts: 2, retryMs: 1 });
        assert.throws(() => context.publish('S_A'), CrossProcessLockLostError);
      });
      assert.equal(readFileSync(resourcePath, 'utf-8'), 'S_B');
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('creates no stage after a committed publish and republishes without duplicates', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-subagent-tracker-'));
    const resourcePath = join(cwd, 'lock-resource');
    try {
      withCrossProcessFileLockSync(resourcePath, (context) => {
        context.publish('one');
        assert.deepEqual(readdirSync(cwd).filter((entry) => entry.includes('.stage.')), []);
        context.publish('two');
      });
      assert.equal(readFileSync(resourcePath, 'utf-8'), 'two');
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('releases the lock when removing the stage fails', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-subagent-tracker-'));
    const resourcePath = join(cwd, 'lock-resource');
    let stageDir = '';
    try {
      assert.throws(() => withCrossProcessFileLockSync(resourcePath, () => {
        const stage = readdirSync(cwd).find((entry) => entry.includes('.stage.'));
        assert.ok(stage);
        stageDir = join(cwd, stage);
        rmSync(stageDir);
        mkdirSync(stageDir);
        writeFileSync(join(stageDir, 'pin'), '');
      }));
      assert.equal(existsSync(crossProcessLockPath(resourcePath)), false);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('recovers despite an abandoned legacy recovery guard', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-subagent-tracker-'));
    const resourcePath = join(cwd, 'lock-resource');
    const lockPath = crossProcessLockPath(resourcePath);
    try {
      await mkdir(`${lockPath}.guard`);
      await writeFile(lockPath, '');
      assert.equal(withCrossProcessFileLockSync(resourcePath, () => 'guard ignored'), 'guard ignored');
      assert.equal(existsSync(lockPath), false);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('does not use local pid liveness to reclaim a remote claim before its lease', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-subagent-tracker-'));
    const resourcePath = join(cwd, 'lock-resource');
    const lockPath = crossProcessLockPath(resourcePath);
    const deadOwner = spawn(process.execPath, ['--eval', '']);
    try {
      const deadOwnerPid = deadOwner.pid;
      await waitForChildExit(deadOwner);
      assert.ok(deadOwnerPid);
      const freshRemoteClaim = crossProcessLockClaim('fresh-remote-token', deadOwnerPid, Date.now(), 'remote-test-host');
      await writeFile(lockPath, freshRemoteClaim);
      assert.throws(
        () => withCrossProcessFileLockSync(resourcePath, () => 'must not run', { maxAttempts: 2, retryMs: 1 }),
        /Timed out waiting for cross-process lock/,
      );
      assert.equal(readFileSync(lockPath, 'utf-8'), freshRemoteClaim);

      await writeFile(lockPath, crossProcessLockClaim('expired-remote-token', deadOwnerPid, Date.now() - CROSS_PROCESS_LOCK_LEASE_MS - 1, 'remote-test-host'));
      assert.equal(withCrossProcessFileLockSync(resourcePath, () => 'remote lease recovered'), 'remote lease recovered');
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('reclaims a same-host claim held by a reused live pid', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-subagent-tracker-'));
    const resourcePath = join(cwd, 'lock-resource');
    const lockPath = crossProcessLockPath(resourcePath);
    const pidStartId = readProcessStartIdentity(process.pid);
    try {
      if (!pidStartId) return;
      await writeFile(
        lockPath,
        crossProcessLockClaim(
          'reused-pid-token',
          process.pid,
          Date.now(),
          hostname(),
          'bogus-pid-start-id',
        ),
      );
      assert.equal(
        withCrossProcessFileLockSync(resourcePath, () => 'reused pid recovered', { maxAttempts: 1, retryMs: 1 }),
        'reused pid recovered',
      );
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('uses the lease fallback for legacy same-host claims without a process identity', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-subagent-tracker-'));
    const resourcePath = join(cwd, 'lock-resource');
    const lockPath = crossProcessLockPath(resourcePath);
    try {
      await writeFile(
        lockPath,
        crossProcessLockClaim('expired-legacy-token', process.pid, Date.now() - CROSS_PROCESS_LOCK_LEASE_MS - 1),
      );
      assert.equal(
        withCrossProcessFileLockSync(resourcePath, () => 'legacy lease recovered', { maxAttempts: 1, retryMs: 1 }),
        'legacy lease recovered',
      );

      const freshLegacyClaim = crossProcessLockClaim('fresh-legacy-token', process.pid, Date.now());
      await writeFile(lockPath, freshLegacyClaim);
      assert.throws(
        () => withCrossProcessFileLockSync(resourcePath, () => 'must not run', { maxAttempts: 2, retryMs: 1 }),
        /Timed out waiting for cross-process lock/,
      );
      assert.equal(readFileSync(lockPath, 'utf-8'), freshLegacyClaim);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('does not steal a live same-host identity-matched claim after its lease or mistake its token for ours', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-subagent-tracker-'));
    const resourcePath = join(cwd, 'lock-resource');
    const lockPath = crossProcessLockPath(resourcePath);
    const pidStartId = readProcessStartIdentity(process.pid);
    try {
      if (!pidStartId) return;
      const reusedPidClaim = crossProcessLockClaim(
        'reused-pid-token',
        process.pid,
        Date.now() - CROSS_PROCESS_LOCK_LEASE_MS - 1,
        hostname(),
        pidStartId,
      );
      await writeFile(lockPath, reusedPidClaim);
      assert.throws(
        () => withCrossProcessFileLockSync(resourcePath, () => 'must not run', { maxAttempts: 2, retryMs: 1 }),
        /Timed out waiting for cross-process lock/,
      );
      assert.equal(readFileSync(lockPath, 'utf-8'), reusedPidClaim);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('recovers empty, partial, and malformed cross-process lock claims', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-subagent-tracker-'));
    const resourcePath = join(cwd, 'lock-resource');
    const lockPath = crossProcessLockPath(resourcePath);
    try {
      for (const malformedLock of ['', '{"token":"partial"', 'not valid json\n']) {
        await writeFile(lockPath, malformedLock);
        assert.equal(
          withCrossProcessFileLockSync(resourcePath, () => 'malformed lock recovered', { maxAttempts: 1, retryMs: 1 }),
          'malformed lock recovered',
        );
        assert.equal(existsSync(lockPath), false);
      }
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('uses the shared recoverable lock for role-routing markers', async () => {
    const baseStateDir = await mkdtemp(join(tmpdir(), 'omx-role-routing-marker-'));
    const nowMs = Date.now();
    try {
      await writeFile(
        crossProcessLockPath(join(baseStateDir, NATIVE_SUBAGENT_ROLE_ROUTING_MARKER_FILE)),
        crossProcessLockClaim('expired-marker-token', process.pid, nowMs - CROSS_PROCESS_LOCK_LEASE_MS - 1, 'remote-test-host'),
      );
      writeRoleRoutingMarker(baseStateDir, {
        schema_version: 1,
        cwd: '/workspace/project',
        session_id: 'sess-role-routing-marker',
        parent_thread_id: 'thread-parent',
        observed_at: new Date(nowMs).toISOString(),
        expires_at: new Date(nowMs + 60_000).toISOString(),
      });
      assert.equal(
        readRoleRoutingMarker(baseStateDir, {
          cwd: '/workspace/project',
          sessionId: 'sess-role-routing-marker',
          parentThreadId: 'thread-parent',
          nowMs,
        })?.session_id,
        'sess-role-routing-marker',
      );
    } finally {
      await rm(baseStateDir, { recursive: true, force: true });
    }
  });

  it('reclaims a same-host claim after a reboot changes the boot id', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-subagent-tracker-'));
    const resourcePath = join(cwd, 'lock-resource');
    const lockPath = crossProcessLockPath(resourcePath);
    const pidStartId = readProcessStartIdentity(process.pid);
    try {
      if (!pidStartId) return;
      const starttime = pidStartId.slice(pidStartId.indexOf(':') + 1);
      const rebootedClaim = crossProcessLockClaim(
        'pre-reboot-token',
        process.pid,
        Date.now(),
        hostname(),
        `pre-reboot-boot-id:${starttime}`,
      );
      await writeFile(lockPath, rebootedClaim);
      assert.equal(
        withCrossProcessFileLockSync(resourcePath, () => 'reboot recovered', { maxAttempts: 1, retryMs: 1 }),
        'reboot recovered',
      );
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('fences a stalled role-routing marker writer after a successor publishes and leaves no temp artifacts', async () => {
    const baseStateDir = await mkdtemp(join(tmpdir(), 'omx-role-routing-marker-'));
    const markerPath = join(baseStateDir, NATIVE_SUBAGENT_ROLE_ROUTING_MARKER_FILE);
    const lockPath = crossProcessLockPath(markerPath);
    const nowMs = Date.now();
    let barrierRuns = 0;
    const markerFor = (sessionId: string) => ({
      schema_version: 1 as const,
      cwd: '/workspace/project',
      session_id: sessionId,
      parent_thread_id: 'thread-parent',
      observed_at: new Date(nowMs).toISOString(),
      expires_at: new Date(nowMs + 60_000).toISOString(),
    });
    try {
      __setCrossProcessPublishBarrierForTest(() => {
        barrierRuns += 1;
        writeFileSync(
          lockPath,
          crossProcessLockClaim('stalled-marker-token', process.pid, nowMs - CROSS_PROCESS_LOCK_LEASE_MS - 1, 'remote-test-host'),
        );
        writeRoleRoutingMarker(baseStateDir, markerFor('sess-successor'));
      });

      assert.throws(() => writeRoleRoutingMarker(baseStateDir, markerFor('sess-stalled')), CrossProcessLockLostError);
      assert.equal(barrierRuns, 1);
      assert.equal(
        readRoleRoutingMarker(baseStateDir, { cwd: '/workspace/project', sessionId: 'sess-successor', parentThreadId: 'thread-parent', nowMs })?.session_id,
        'sess-successor',
      );
      assert.equal(
        readRoleRoutingMarker(baseStateDir, { cwd: '/workspace/project', sessionId: 'sess-stalled', parentThreadId: 'thread-parent', nowMs }),
        null,
      );
      assert.deepEqual(
        readdirSync(baseStateDir).filter((entry) => entry.includes('.stage.') || entry.endsWith('.tmp')),
        [],
      );
    } finally {
      __setCrossProcessPublishBarrierForTest(null);
      await rm(baseStateDir, { recursive: true, force: true });
    }
  });

});
