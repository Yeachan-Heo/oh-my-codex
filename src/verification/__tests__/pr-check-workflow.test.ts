import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

describe('pr-check workflow', () => {
  it('keeps the lightweight PR checks and adds non-blocking dev-base guidance for main-based PRs', () => {
    const workflowPath = join(process.cwd(), '.github', 'workflows', 'pr-check.yml');
    assert.equal(existsSync(workflowPath), true, `missing workflow: ${workflowPath}`);

    const workflow = readFileSync(workflowPath, 'utf-8');
    assert.match(workflow, /name:\s*PR Check/);
    assert.match(workflow, /pull_request:\s*\n\s*types:\s*\[opened, synchronize, reopened, edited\]/);
    assert.match(workflow, /\npermissions: \{\}/);
    assert.doesNotMatch(workflow, /pull_request_target|: write|head\.repo/);
    assert.match(workflow, /draft-check:/);

    const guidanceSection = workflow.match(/base-branch-guidance:[\s\S]*/)?.[0] ?? '';
    assert.match(guidanceSection, /base-branch-guidance:/);
    assert.match(guidanceSection, /name:\s*PR Base Guidance/);
    assert.match(guidanceSection, /if:\s*github\.event\.pull_request\.base\.ref == 'main'/);
    assert.match(guidanceSection, /permissions:\s*\{\}/);
    assert.match(guidanceSection, /::warning title=Retarget normal PRs to dev::/);
    assert.match(guidanceSection, /Normal contributions should target `dev`\./);
    assert.match(guidanceSection, /Maintainer-directed `main` PRs are still allowed\./);
    assert.match(guidanceSection, /GITHUB_STEP_SUMMARY/);
    assert.doesNotMatch(guidanceSection, /github\.rest\.(issues|pulls)\.(createComment|addLabels|removeLabel)/);
    assert.doesNotMatch(guidanceSection, /core\.setFailed/);
  });

  it('labels current fork heads from GitHub metadata only', () => {
    const workflow = readFileSync('.github/workflows/pr-size-label.yml', 'utf8');
    assert.match(workflow, /workflow_run:\s*workflows: \[PR Check\]\s*types: \[completed\]/);
    assert.match(workflow, /workflow_run.event == 'pull_request'/);
    assert.match(workflow, /workflow_run.conclusion == 'success'/);
    assert.match(workflow, /pull-requests: write/);
    assert.doesNotMatch(workflow, /checkout|download-artifact|issues: write/);
    assert.match(workflow, /pr.head.repo\?\.id === run.head_repository.id/);
    assert.match(workflow, /pr.head.sha === run.head_sha/);
    assert.match(workflow, /pulls.get[\s\S]*if \(!matches\(pr\)\) return;[\s\S]*issues.addLabels/);
  });
});
