import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { resolveSubagentOwnership, resolveSubagentOwnershipProof, type SessionMetadata } from '../ancestry.js';

const ROOT = 'root';
function meta(id: string, parent?: string, extra: Record<string, unknown> = {}): SessionMetadata {
  return {
    type: 'session_meta',
    payload: { id, ...(parent ? { parent_thread_id: parent } : {}), ...extra },
  };
}

function resolver(records: Map<string, SessionMetadata | null>, rootThreadId = ROOT, rootAliases: string[] = []) {
  const requested: string[] = [];
  return {
    requested,
      resolve: (threadId: string) => resolveSubagentOwnership({
      threadId,
      rootThreadId,
      rootAliases,
      readSessionMeta: async (id) => { requested.push(id); return records.get(id) ?? null; },
    }),
  };
}

describe('recursive subagent ownership proof', () => {
  it('recognizes only selected root and explicit aliases as leader', async () => {
    const r = resolver(new Map(), ROOT, ['root-alias']);
    assert.equal(await r.resolve(ROOT), 'leader');
    assert.equal(await r.resolve('root-alias'), 'leader');
    assert.equal(await r.resolve('child'), 'unknown');
  });

  it('proves root to first child from exact metadata', async () => {
    const r = resolver(new Map([['child', meta('child', ROOT)]]));
    assert.equal(await r.resolve('child'), 'subagent');
    assert.deepEqual(r.requested, ['child']);
  });

  it('follows nested supported Parent shapes to the selected root', async () => {
    const records = new Map<string, SessionMetadata>([
      ['leaf', meta('leaf', undefined, { source: { subagent_spawn: { parent_thread_id: 'parent' } } })],
      ['parent', meta('parent', undefined, { source: { subagent: { thread_spawn: { parent_thread_id: ROOT } } } })],
    ]);
    const r = resolver(records);
    assert.equal(await r.resolve('leaf'), 'subagent');
    assert.deepEqual(r.requested, ['leaf', 'parent']);
    const proof = await resolveSubagentOwnershipProof({
      threadId: 'leaf', rootThreadId: ROOT,
      readSessionMeta: async (id) => records.get(id) ?? null,
    });
    assert.equal(proof.ownership, 'subagent');
    assert.deepEqual(proof.provenSubagentThreadIds, ['leaf', 'parent']);
  });

  it('retries late metadata without retaining unknown state', async () => {
    const records = new Map<string, SessionMetadata | null>([['child', null]]);
    const r = resolver(records);
    assert.equal(await r.resolve('child'), 'unknown');
    records.set('child', meta('child', ROOT));
    assert.equal(await r.resolve('child'), 'subagent');
  });

  it('returns unknown for missing, unreadable, wrong-ID, or parentless metadata', async () => {
    const cases = [
      new Map<string, SessionMetadata | null>(),
      new Map([['child', null]]),
      new Map([['child', meta('other', ROOT)]]),
      new Map([['child', meta('child')]]),
    ];
    for (const records of cases) assert.equal(await resolver(records).resolve('child'), 'unknown');
    const throwing = await resolveSubagentOwnership({
      threadId: 'child', rootThreadId: ROOT, readSessionMeta: async () => { throw new Error('unreadable'); },
    });
    assert.equal(throwing, 'unknown');
  });

  it('rejects conflicting populated Parent fields', async () => {
    const r = resolver(new Map([['child', meta('child', ROOT, {
      source: { subagent: { parent_thread_id: 'other' } },
    })]]));
    assert.equal(await r.resolve('child'), 'unknown');
  });

  it('rejects cycles and chains ending at another root', async () => {
    const cycle = resolver(new Map([
      ['a', meta('a', 'b')], ['b', meta('b', 'a')],
    ]));
    assert.equal(await cycle.resolve('a'), 'unknown');
    const foreign = resolver(new Map([['child', meta('child', 'foreign-root')]]));
    assert.equal(await foreign.resolve('child'), 'unknown');
  });
});
