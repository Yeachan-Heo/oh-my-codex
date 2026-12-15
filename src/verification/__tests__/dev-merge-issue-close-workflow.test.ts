import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  buildMaintainerCloseComment,
  buildMaintainerPrComment,
  collectLinkedLocalIssueNumbers,
  isResourceNotAccessibleError,
  postMergedPrFollowUpComment,
} = require(join(process.cwd(), '.github', 'scripts', 'dev-merge-issue-close.cjs')) as {
  buildMaintainerCloseComment: ({ prNumber }: { prNumber: number }) => string;
  buildMaintainerPrComment: ({ issueNumbers }: { issueNumbers: number[] }) => string;
  collectLinkedLocalIssueNumbers: (input: {
    title?: string;
    body?: string;
    owner: string;
    repo: string;
  }) => number[];
  isResourceNotAccessibleError: (error: unknown) => boolean;
  postMergedPrFollowUpComment: (input: {
    github: {
      rest: { issues: { createComment: (args: Record<string, unknown>) => Promise<unknown> } };
    };
    core: { warning: (message: string) => void };
    owner: string;
    repo: string;
    prNumber: number;
    issueNumbers: number[];
  }) => Promise<{ posted: boolean; error?: unknown }>;
};

describe('dev merge issue close workflow', () => {
  const workflow = readFileSync('.github/workflows/dev-merge-issue-close.yml', 'utf8');
  const script = workflow.split('script: |\n')[1].split('\n').map(line => line.slice(12)).join('\n');
  const execute = new Function('require', 'github', 'context', 'core', `return (async () => {${script}})()`);
  const before = '2026-01-01T00:00:00Z';
  const mergedAt = '2026-01-01T00:00:01Z';
  const after = '2026-01-01T00:00:02Z';

  async function runMerge(edits: Record<string, unknown>, overrides: Record<string, unknown> = {}) {
    const pr = {
      number: 12, node_id: 'PR_12', merged: true, merged_at: mergedAt, merge_commit_sha: 'tip',
      base: { ref: 'dev', repo: { id: 1 } }, title: 'Fixes #7', body: 'Closes #8', ...overrides,
    };
    const calls: string[] = [];
    const github = {
      paginate: async () => [pr],
      graphql: async () => ({ node: { title: pr.title, body: pr.body, lastEditedAt: null, timelineItems: { nodes: [] }, ...edits } }),
      rest: {
        repos: { listPullRequestsAssociatedWithCommit: () => [pr] },
        pulls: { get: async () => ({ data: pr }) },
        issues: {
          get: async () => ({ data: { state: 'open' } }),
          createComment: async ({ issue_number }: { issue_number: number }) => calls.push(`comment ${issue_number}`),
          update: async ({ state, issue_number }: { state: string; issue_number: number }) => calls.push(`${state} ${issue_number}`),
        },
      },
    };
    const context = { repo: { owner: 'org', repo: 'project' }, payload: { after: 'tip', repository: { id: 1 } } };
    await execute(createRequire(join(process.cwd(), 'workflow.cjs')), github, context, { notice() {}, warning: assert.fail });
    return calls;
  }

  it('closes pre-merge title and body links before commenting on the PR', async () => {
    assert.deepEqual(await runMerge({ lastEditedAt: before, timelineItems: { nodes: [{ createdAt: before }] } }),
      ['comment 7', 'closed 7', 'comment 8', 'closed 8', 'comment 12']);
  });

  it('skips post-merge edits, same-second edits and missing rename evidence', async () => {
    assert.deepEqual(await runMerge({ lastEditedAt: after }), []);
    assert.deepEqual(await runMerge({ timelineItems: { nodes: [{ createdAt: after }] } }), []);
    assert.deepEqual(await runMerge({ lastEditedAt: mergedAt }), []);
    assert.deepEqual(await runMerge({ timelineItems: null }), []);
  });

  it('requires a confirmed local dev merge at the push tip', async () => {
    assert.deepEqual(await runMerge({}, { merge_commit_sha: 'other' }), []);
    assert.deepEqual(await runMerge({}, { merged: false }), []);
    assert.deepEqual(await runMerge({}, { base: { ref: 'main', repo: { id: 1 } } }), []);
    assert.deepEqual(await runMerge({}, { base: { ref: 'dev', repo: { id: 2 } } }), []);
  });

  it('extracts only explicitly linked local issues from PR title/body close keywords', () => {
    assert.deepEqual(
      collectLinkedLocalIssueNumbers({
        title: 'Fixes #1540, #1541',
        body: 'Resolves Yeachan-Heo/oh-my-codex#1542 and closes https://github.com/Yeachan-Heo/oh-my-codex/issues/1543',
        owner: 'Yeachan-Heo',
        repo: 'oh-my-codex',
      }),
      [1540, 1541, 1542, 1543],
    );
  });

  it('ignores unrelated references without close keywords or from other repositories', () => {
    assert.deepEqual(
      collectLinkedLocalIssueNumbers({
        title: 'Refs #1540',
        body: [
          'Mentions #1541 without a close keyword.',
          'Fixes octo/example#1542',
          'Discussion says maybe close #1543 later.',
        ].join('\n'),
        owner: 'Yeachan-Heo',
        repo: 'oh-my-codex',
      }),
      [],
    );
  });

  it('dedupes repeated references and provides a standard maintainer close comment', () => {
    assert.deepEqual(
      collectLinkedLocalIssueNumbers({
        title: 'Fixes #1540',
        body: 'Closes #1540 and resolves Yeachan-Heo/oh-my-codex#1540',
        owner: 'Yeachan-Heo',
        repo: 'oh-my-codex',
      }),
      [1540],
    );
    const comment = buildMaintainerCloseComment({ prNumber: 1550 });
    assert.match(
      comment,
      /Closing automatically because PR #1550 was merged into `dev` and explicitly referenced this issue in the PR title or body\./,
    );
    assert.match(comment, /A hot-fix build is available now\./);
    assert.match(comment, /`omx update --dev`/);
    assert.match(comment, /let us know whether it resolves the issue/);
    assert.match(comment, /\n\n—\n\*\[repo owner's gaebal-gajae \(clawdbot\) 🦞\]\*$/);
  });

  it('provides a matching PR summary comment after linked issues close', () => {
    const comment = buildMaintainerPrComment({ issueNumbers: [1540, 1541] });
    assert.match(
      comment,
      /Closed explicitly linked issues after this PR was merged into `dev`: #1540, #1541\./,
    );
    assert.match(comment, /A hot-fix build is available now\./);
    assert.match(comment, /Issue creators can try it with `omx update --dev`/);
    assert.match(comment, /let us know whether it resolves the issue/);
    assert.match(comment, /\n\n—\n\*\[repo owner's gaebal-gajae \(clawdbot\) 🦞\]\*$/);
  });
  it('posts the PR follow-up comment on the success path', async () => {
    const calls: Array<Record<string, unknown>> = [];
    const warnings: string[] = [];
    const github = {
      rest: {
        issues: {
          createComment: async (args: Record<string, unknown>) => {
            calls.push(args);
            return { data: { id: 1 } };
          },
        },
      },
    };
    const core = { warning: (message: string) => warnings.push(message) };

    const result = await postMergedPrFollowUpComment({
      github,
      core,
      owner: 'Yeachan-Heo',
      repo: 'oh-my-codex',
      prNumber: 2825,
      issueNumbers: [2824],
    });

    assert.deepEqual(result, { posted: true });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].owner, 'Yeachan-Heo');
    assert.equal(calls[0].repo, 'oh-my-codex');
    assert.equal(calls[0].issue_number, 2825);
    assert.match(String(calls[0].body), /Closed explicitly linked issue after this PR was merged into `dev`: #2824\./);
    assert.match(String(calls[0].body), /\n\n—\n\*\[repo owner's gaebal-gajae \(clawdbot\) 🦞\]\*$/);
    assert.deepEqual(warnings, []);
  });

  it('treats a 403 PR comment as best-effort and does not fail the workflow', async () => {
    const warnings: string[] = [];
    const error = Object.assign(new Error('Resource not accessible by integration'), { status: 403 });
    const github = {
      rest: {
        issues: {
          createComment: async () => {
            throw error;
          },
        },
      },
    };
    const core = { warning: (message: string) => warnings.push(message) };

    const result = await postMergedPrFollowUpComment({
      github,
      core,
      owner: 'Yeachan-Heo',
      repo: 'oh-my-codex',
      prNumber: 2825,
      issueNumbers: [2824],
    });

    assert.equal(result.posted, false);
    assert.equal(result.error, error);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /Skipped best-effort PR follow-up comment on #2825/);
    assert.match(warnings[0], /403 Resource not accessible by integration/);
    assert.match(warnings[0], /Linked issue closure already succeeded/);
  });

  it('detects the 403 resource-not-accessible error by status and message', () => {
    assert.equal(isResourceNotAccessibleError({ status: 403 }), true);
    assert.equal(isResourceNotAccessibleError({ message: 'Resource not accessible by integration' }), true);
    assert.equal(isResourceNotAccessibleError({ status: 404, message: 'Not Found' }), false);
    assert.equal(isResourceNotAccessibleError(undefined), false);
  });

});
