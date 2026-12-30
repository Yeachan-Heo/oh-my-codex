import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  resolveSubagentOwnership,
  resolveSubagentOwnershipProof,
  resolveSubagentOwnershipToRootProof,
  memoizeSessionMetadataReader,
  type SessionMetadata,
} from '../ancestry.js';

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
  it('reuses exact-ID metadata evidence within one proof', async () => {
    const calls: string[] = [];
    const metadata = meta('root');
    const read = memoizeSessionMetadataReader(async (id) => {
      calls.push(id);
      return id === 'root' ? metadata : null;
    });
    const [first, second] = await Promise.all([read('root'), read('root')]);
    assert.equal(first, metadata);
    assert.equal(second, metadata);
    assert.deepEqual(calls, ['root']);
  });

  it('recognizes only selected root and explicit aliases as leader', async () => {
    const r = resolver(new Map([
      [ROOT, meta(ROOT, undefined, { source: 'cli' })],
      ['root-alias', meta('root-alias', undefined, { source: 'cli' })],
    ]), ROOT, ['root-alias']);
    assert.equal(await r.resolve(ROOT), 'leader');
    assert.equal(await r.resolve('root-alias'), 'leader');
    assert.equal(await r.resolve('child'), 'unknown');
  });

  it('requires exact root-shaped metadata for the selected root and aliases', async () => {
    const cases: Array<[string, SessionMetadata | null]> = [
      ['missing', null],
      ['child-shaped', meta('root-alias', undefined, { source: { subagent_spawn: {} } })],
      ['parented', meta('root-alias', 'parent', { source: 'cli' })],
      ['cyclic', meta('root-alias', 'root-alias', { source: 'cli' })],
      ['conflicting', {
        type: 'session_meta',
        payload: {
          id: 'root-alias',
          source: { subagent_spawn: { parent_thread_id: 'parent-b' } },
          parent_thread_id: 'parent-a',
        },
      }],
    ];
    for (const [label, rootMetadata] of cases) {
      const records = new Map<string, SessionMetadata | null>([['root-alias', rootMetadata]]);
      const r = resolver(records, ROOT, ['root-alias']);
      assert.equal(await r.resolve('root-alias'), 'unknown', label);
    }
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

  it('requires exact root metadata when the root ID comes from an event', async () => {
    const records = new Map<string, SessionMetadata>([
      ['leaf', meta('leaf', 'intermediate')],
      ['intermediate', meta('intermediate', ROOT, { source: { subagent_spawn: { parent_thread_id: ROOT } } })],
      [ROOT, meta(ROOT, undefined, { source: 'cli' })],
    ]);
    const base = {
      threadId: 'leaf', rootThreadId: 'intermediate',
      readSessionMeta: async (id: string) => records.get(id) ?? null,
    };
    assert.equal((await resolveSubagentOwnershipProof({ ...base, requireRootMetadata: true })).ownership, 'unknown',
      'an event naming an intermediate parent must not make it the worker root');
    const proof = await resolveSubagentOwnershipProof({ ...base, rootThreadId: ROOT, requireRootMetadata: true });
    assert.equal(proof.ownership, 'subagent');
    assert.deepEqual(proof.provenSubagentThreadIds, ['leaf', 'intermediate']);
  });

  it('does not accept absent or child-shaped metadata as proof of the root', async () => {
    for (const rootMetadata of [null, meta(ROOT), meta(ROOT, undefined, { source: { subagent: {} } })]) {
      const records = new Map<string, SessionMetadata | null>([
        ['leaf', meta('leaf', ROOT)],
        [ROOT, rootMetadata],
      ]);
      const proof = await resolveSubagentOwnershipProof({
        threadId: 'leaf', rootThreadId: ROOT, requireRootMetadata: true,
        readSessionMeta: async (id) => records.get(id) ?? null,
      });
      assert.equal(proof.ownership, 'unknown');
    }
  });

  it('discovers a proven root only by following exact Parent links to root metadata', async () => {
    const records = new Map<string, SessionMetadata>([
      ['leaf', meta('leaf', 'parent')],
      ['parent', meta('parent', ROOT)],
      [ROOT, meta(ROOT, undefined, { source: 'cli' })],
    ]);
    const proof = await resolveSubagentOwnershipToRootProof({
      threadId: 'leaf',
      readSessionMeta: async (id) => records.get(id) ?? null,
    });
    assert.equal(proof.ownership, 'subagent');
    assert.equal(proof.rootThreadId, ROOT);
    assert.deepEqual(proof.provenSubagentThreadIds, ['leaf', 'parent']);
    records.delete(ROOT);
    assert.equal((await resolveSubagentOwnershipToRootProof({
      threadId: 'leaf',
      readSessionMeta: async (id) => records.get(id) ?? null,
    })).ownership, 'unknown');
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
