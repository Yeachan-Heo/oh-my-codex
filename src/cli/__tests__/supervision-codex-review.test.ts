import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { hitUsageLimit, parseArgs, runPass, skipReason, type Pr } from '../supervision-codex-review.js';

const pr = (over: Partial<Pr> = {}): Pr => ({
  number: 1, isDraft: false, headRefOid: 'h1', headCommittedDate: '2026-01-01T00:00:00Z',
  truncated: false, reviews: [], comments: [], ...over,
});
const c = (login: string, body: string, createdAt: string) => ({ author: { login }, body, createdAt });
const CODEX = 'chatgpt-codex-connector';
const review = (body: string, oid = 'h1') => ({ author: { login: CODEX }, body, commit: { oid }, submittedAt: '2026-01-01T00:00:00Z' });

const page = (nodes: unknown[], hasPreviousPage = false) => ({ pageInfo: { hasPreviousPage }, nodes });
const rawReview = (oid: string, body: string, inline: string[] = [], submittedAt = '') =>
  ({ author: { login: CODEX }, body, commit: { oid }, submittedAt, comments: { nodes: inline.map((b) => ({ body: b })) } });
const node = (number: number, over: Record<string, unknown> = {}) => ({
  number, isDraft: false, headRefOid: `h${number}`,
  commits: { nodes: [{ commit: { oid: `h${number}`, committedDate: '2026-01-01T00:00:00Z' } }] },
  comments: page([]), reviews: page([]), ...over,
});
const fakeGh = (nodes: unknown[], posts: string[]) => (args: string[]) => {
  if (args[1] === 'graphql') return JSON.stringify({ data: { repository: { pullRequests: { pageInfo: { hasNextPage: false, endCursor: '' }, nodes } } } });
  if (args[1] === 'user') return 'me\n';
  posts.push(args[1]);
  return '';
};

describe('supervision codex-review-loop', () => {
  it('dry run is the default; --post and --watch N are parsed', () => {
    assert.deepEqual(parseArgs([]), { repo: '', post: false, watch: 0, help: false });
    assert.deepEqual(parseArgs(['--post', '--watch', '60', '--repo', 'a/b']), { repo: 'a/b', post: true, watch: 60, help: false });
    assert.equal(parseArgs(['-h']).help, true);
    assert.throws(() => parseArgs(['--watch', 'x']));
    assert.equal(parseArgs(['--repeat-every-seconds', '60']).watch, 60);
    assert.throws(() => parseArgs(['--repeat-every-seconds', 'x']), /--repeat-every-seconds needs/);
  });
  for (const flag of ['--repeat-every-seconds', '--watch']) {
    it(`rejects ${flag} intervals that would overflow Node timers`, () => {
      assert.equal(parseArgs([flag, '2147483.647']).watch, 2147483.647);
      assert.throws(() => parseArgs([flag, '2147483.648']), /exceeds the maximum interval/);
    });
  }
  it('rejects a missing or flag-like --repo/--watch value', () => {
    assert.throws(() => parseArgs(['--repo']), /--repo needs a value/);
    assert.throws(() => parseArgs(['--repo', '--post']), /--repo needs a value/);
    assert.throws(() => parseArgs(['--watch']), /--watch needs a value/);
    assert.throws(() => parseArgs(['--watch', '-5']), /--watch needs a value/);
  });
  it('needs a trigger when the head has no review and no pending trigger', () => {
    assert.equal(skipReason(pr()), null);
  });
  it('skips draft PRs', () => {
    assert.equal(skipReason(pr({ isDraft: true })), 'draft');
  });
  it('skips a PR with a Codex review on its head, but not one on an older head', () => {
    assert.ok(skipReason(pr({ reviews: [review('looks fine')] })));
    assert.equal(skipReason(pr({ reviews: [review('looks fine', 'old')] })), null);
  });
  it('does not count empty, failed, or non-connector reviews', () => {
    assert.equal(skipReason(pr({ reviews: [review('')] })), null);
    assert.equal(skipReason(pr({ reviews: [review('{"status":"failed"}')] })), null);
    assert.equal(skipReason(pr({ reviews: [review('You have reached your Codex usage limits')] })), null);
    assert.equal(skipReason(pr({ reviews: [review('To use Codex here, create an environment for this repo')] })), null);
    assert.equal(skipReason(pr({ reviews: [{ author: { login: `${CODEX}-fake` }, body: 'x', commit: { oid: 'h1' }, submittedAt: '' }] })), null);
  });
  it('skips a PR with an @codex trigger since the head, not one before it', () => {
    assert.ok(skipReason(pr({ comments: [c('me', '@codex review', '2026-01-02T00:00:00Z')] })));
    assert.equal(skipReason(pr({ comments: [c('me', '@codex review', '2025-12-31T00:00:00Z')] })), null);
  });
  it('stops on a usage-limit reply to our own trigger only', () => {
    const now = Date.parse('2026-01-02T01:00:00Z');
    const reply = c(`${CODEX}[bot]`, 'You have reached your Codex usage limits', '2026-01-02T00:30:00Z');
    const mine = pr({ comments: [c('me', '@codex review', '2026-01-02T00:00:00Z'), reply] });
    const theirs = pr({ comments: [c('other', '@codex review', '2026-01-02T00:00:00Z'), reply] });
    assert.equal(hitUsageLimit([mine], 'me', now), true);
    assert.equal(hitUsageLimit([theirs], 'me', now), false);
    assert.equal(hitUsageLimit([mine], 'me', now + 25 * 3600_000), false);
  });

  describe('runPass', () => {
    const nodes = [
      node(1),
      node(2, { reviews: page([rawReview('h2', '')]) }),
      node(3, { reviews: page([rawReview('h3', 'ok')]) }),
      node(4, { isDraft: true }),
    ];
    it('repeating a dry run does not POST', async () => {
      const posts: string[] = [];
      const lines: string[] = [];
      await runPass('o/r', parseArgs(['--repeat-every-seconds', '60']).post, (l) => lines.push(l), fakeGh(nodes, posts));
      assert.deepEqual(posts, []);
      assert.match(lines.join('\n'), /#1 would post/);
    });
    for (const flag of ['--post-codex-review-comment', '--post']) {
      it(`${flag} POSTs only to PRs that need a review (failed review does not count)`, async () => {
        const posts: string[] = [];
        await runPass('o/r', parseArgs([flag]).post, () => {}, fakeGh(nodes, posts));
        assert.deepEqual(posts, ['repos/o/r/issues/1/comments', 'repos/o/r/issues/2/comments']);
      });
    }
    it('stops the pass on a usage-limit reply to our own trigger', async () => {
      const posts: string[] = [];
      const lines: string[] = [];
      const now = Date.now();
      const limited = node(5, { comments: page([ 
        { author: { login: 'me' }, body: '@codex review', createdAt: new Date(now - 3600_000).toISOString() },
        { author: { login: `${CODEX}[bot]` }, body: 'usage limits reached', createdAt: new Date(now - 1800_000).toISOString() },
      ]) });
      await runPass('o/r', true, (l) => lines.push(l), fakeGh([node(1), limited], posts));
      assert.deepEqual(posts, []);
      assert.match(lines.join('\n'), /usage limit/);
    });
    it('posts on a restored head whose old trigger has a later connector review', async () => {
      const posts: string[] = [];
      const old = node(6, { comments: page([c('me', '@codex review', '2026-01-02T00:00:00Z')]), reviews: page([rawReview('old', 'ok', [], '2026-01-03T00:00:00Z')]) });
      await runPass('o/r', true, () => {}, fakeGh([old], posts));
      assert.deepEqual(posts, ['repos/o/r/issues/6/comments']);
    });
    it('stops on a usage-limit reply sent as an empty review with an inline comment', async () => {
      const posts: string[] = [];
      const lines: string[] = [];
      const now = Date.now();
      const limited = node(8, {
        comments: page([c('me', '@codex review', new Date(now - 3600_000).toISOString())]),
        reviews: page([rawReview('h8', '', ['You have reached your Codex usage limits'], new Date(now - 1800_000).toISOString())]),
      });
      await runPass('o/r', true, (l) => lines.push(l), fakeGh([node(1), limited], posts));
      assert.deepEqual(posts, []);
      assert.match(lines.join('\n'), /usage limit/);
    });
    it('skips a PR whose comment or review history is truncated', async () => {
      const posts: string[] = [];
      const lines: string[] = [];
      await runPass('o/r', true, (l) => lines.push(l), fakeGh([node(7, { reviews: page([], true) })], posts));
      assert.deepEqual(posts, []);
      assert.match(lines.join('\n'), /#7 skip: history truncated/);
    });
  });
});
