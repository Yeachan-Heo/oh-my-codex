import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

function githubScript(workflow: string) {
  const script = workflow.split('script: |\n')[1].split('\n\n  base-branch-guidance:')[0];
  return new Function('github', 'context', 'core', `return (async () => {${script}})()`);
}

describe('pr-check workflow', () => {
  it('runs draft checks without write permissions and keeps nonblocking main guidance', async () => {
    const workflow = readFileSync('.github/workflows/pr-check.yml', 'utf8');
    const lines = workflow.split('\n').map(line => line.trim());
    assert.ok(lines.includes('name: PR Check'));
    assert.ok(lines.includes('pull_request:'));
    assert.ok(lines.includes('types: [opened, synchronize, reopened, edited]'));
    assert.deepEqual(lines.filter(line => line.startsWith('permissions:')), ['permissions: {}', 'permissions: {}']);
    assert.ok(!lines.includes('pull_request_target:'));
    assert.ok(!lines.some(line => line.endsWith(': write')));
    assert.ok(lines.includes("if: github.event.pull_request.base.ref == 'main'"));
    const guidance = workflow.split('  base-branch-guidance:')[1];
    assert.ok(guidance.includes('::warning title=Retarget normal PRs to dev::'));
    assert.ok(guidance.includes('Normal contributions should target `dev`.'));
    assert.ok(guidance.includes('Maintainer-directed `main` PRs are still allowed.'));
    assert.ok(guidance.includes('GITHUB_STEP_SUMMARY'));
    assert.ok(!guidance.includes('github.rest') && !guidance.includes('core.setFailed'));
    const execute = githubScript(workflow);
    const notices: string[] = [];
    for (const draft of [false, true]) {
      await execute({}, { payload: { pull_request: { draft } } }, { notice: (text: string) => notices.push(text) });
      assert.deepEqual(notices, draft ? ['This PR is still in draft state.'] : []);
    }
  });

  const workflow = readFileSync('.github/workflows/pr-size-label.yml', 'utf8');
  const execute = githubScript(workflow);
  const head = { repo: { id: 2 }, ref: 'topic', sha: 'current' };
  const pr = { number: 42, state: 'open', head, additions: 40, deletions: 10, labels: [{ name: 'size/S' }, { name: 'bug' }] };

  async function label(candidates: typeof pr[], current = pr) {
    const calls: unknown[] = [];
    const list = () => candidates;
    const github = {
      paginate: async (method: typeof list, params: unknown) => {
        assert.equal(method, list);
        assert.deepEqual(params, { owner: 'org', repo: 'project', state: 'open', head: 'fork:topic' });
        return candidates;
      },
      rest: {
        pulls: { list, get: async () => ({ data: current }) },
        issues: {
          removeLabel: async (args: unknown) => calls.push(['remove', args]),
          addLabels: async (args: unknown) => calls.push(['add', args]),
        },
      },
    };
    const run = { head_repository: { id: 2, owner: { login: 'fork' } }, head_branch: 'topic', head_sha: 'current', pull_requests: [] };
    await execute(github, { repo: { owner: 'org', repo: 'project' }, payload: { workflow_run: run } }, { notice() {} });
    return calls;
  }

  it('labels a current fork PR even without run associations, preserving unrelated labels', async () => {
    const lines = workflow.split('\n').map(line => line.trim());
    assert.ok(lines.includes('workflow_run:'));
    assert.ok(lines.includes('workflows: [PR Check]'));
    assert.ok(lines.includes('types: [completed]'));
    assert.ok(lines.includes("github.event.workflow_run.event == 'pull_request' &&"));
    assert.ok(lines.includes("github.event.workflow_run.conclusion == 'success' &&"));
    assert.deepEqual(lines.filter(line => line.endsWith(': write')), ['pull-requests: write']);
    assert.deepEqual(lines.filter(line => line.startsWith('- uses:')), ['- uses: actions/github-script@v9']);
    assert.deepEqual(await label([pr]), [
      ['remove', { owner: 'org', repo: 'project', issue_number: 42, name: 'size/S' }],
      ['add', { owner: 'org', repo: 'project', issue_number: 42, labels: ['size/M'] }],
    ]);
  });

  it('skips ambiguous candidates and rechecks the open head before changing labels', async () => {
    assert.deepEqual(await label([pr, { ...pr, number: 43 }]), []);
    for (const changed of [
      { ...pr, state: 'closed' },
      { ...pr, head: { ...head, sha: 'new' } },
      { ...pr, head: { ...head, ref: 'other' } },
      { ...pr, head: { ...head, repo: { id: 3 } } },
    ]) {
      assert.deepEqual(await label([changed]), []);
      assert.deepEqual(await label([pr], changed), []);
    }
  });
});
