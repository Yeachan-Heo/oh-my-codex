import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { once } from 'node:events';

function readCiWorkflow(): string {
  const workflowPath = join(process.cwd(), '.github', 'workflows', 'ci.yml');
  assert.equal(existsSync(workflowPath), true, `missing workflow: ${workflowPath}`);
  return readFileSync(workflowPath, 'utf-8').replace(/\r\n/g, '\n');
}

function jobBlock(workflow: string, jobName: string): string {
  const startMatch = workflow.match(new RegExp(`(^|\n)  ${jobName}:\n`));
  assert.ok(startMatch?.index !== undefined, `missing CI job block for ${jobName}`);

  const start = startMatch.index + startMatch[1].length;
  const afterJobHeader = start + `  ${jobName}:\n`.length;
  const nextJobOffset = workflow.slice(afterJobHeader).search(/\n  [a-z0-9-]+:\n/);
  const end = nextJobOffset === -1 ? workflow.length : afterJobHeader + nextJobOffset;
  return workflow.slice(start, end);
}

function extractNamedFunction(source: string, name: string): string {
  const start = source.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `missing function ${name}`);
  const brace = source.indexOf('{', start);
  assert.ok(brace >= 0, `missing body for ${name}`);
  let depth = 0;
  for (let i = brace; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  assert.fail(`unclosed function ${name}`);
}

function loadFunction<T>(source: string, name: string): T {
  const fnSource = extractNamedFunction(source, name);
  return new Function(`${fnSource}\nreturn ${name};`)() as T;
}

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}

function createTaggedRepository(): { cwd: string; tagged: string; mainHead: string } {
  const cwd = mkdtempSync(join(tmpdir(), 'omx-trusted-publish-ancestry-'));
  try {
    git(cwd, ['init', '-b', 'main']);
    git(cwd, ['config', 'user.email', 'trusted-publish@example.test']);
    git(cwd, ['config', 'user.name', 'trusted-publish']);
    writeFileSync(join(cwd, 'README'), 'first\n');
    git(cwd, ['add', 'README']);
    git(cwd, ['commit', '-m', 'first']);
    const tagged = git(cwd, ['rev-parse', 'HEAD']);
    git(cwd, ['tag', '-a', 'v0.21.0', '-m', 'v0.21.0']);
    writeFileSync(join(cwd, 'README'), 'first\nsecond\n');
    git(cwd, ['add', 'README']);
    git(cwd, ['commit', '-m', 'second']);
    return { cwd, tagged, mainHead: git(cwd, ['rev-parse', 'HEAD']) };
  } catch (error) {
    rmSync(cwd, { recursive: true, force: true });
    throw error;
  }
}

const PUBLISH_JOB = 'publish-npm-trusted';
const EVIDENCE_JOB = 'verify-npm-candidate-ci';
const REPOSITORY = 'example/oh-my-codex';
const CANDIDATE_SHA = 'a'.repeat(40);
const ADVANCED_SHA = 'b'.repeat(40);

function candidateRun(sha = CANDIDATE_SHA) {
  return {
    id: 123,
    run_attempt: 1,
    path: '.github/workflows/ci.yml',
    repository: { full_name: REPOSITORY },
    head_repository: { full_name: REPOSITORY },
    event: 'push',
    head_branch: 'main',
    head_sha: sha,
    status: 'completed',
    conclusion: 'success',
  };
}

function candidateStatus(sha = CANDIDATE_SHA) {
  return {
    name: 'CI Status',
    run_id: 123,
    head_sha: sha,
    status: 'completed',
    conclusion: 'success',
    html_url: 'https://github.com/example/oh-my-codex/actions/runs/123/job/456',
  };
}

function dispatchJobs() {
  return [
    { ...candidateStatus(), run_id: 456 },
    { ...candidateStatus(), run_id: 456, name: 'Test (Node 20 / team-state-runtime)' },
    { ...candidateStatus(), run_id: 456, name: 'Runtime Bridge', conclusion: 'skipped' },
    { ...candidateStatus(), run_id: 456, name: 'Verify npm candidate CI', status: 'in_progress', conclusion: null },
    { ...candidateStatus(), run_id: 456, name: 'Publish npm (trusted publishing)', status: 'queued', conclusion: null },
  ];
}

type ApiFixture = {
  runs?: unknown[][];
  jobs?: unknown[][];
  dispatchJobs?: unknown[][];
  currentRun?: unknown;
  statusCode?: number;
};

async function runEvidenceFixture(
  env: Record<string, string>,
  fixture: ApiFixture = {},
): Promise<{ evidencePassed: boolean; output: string; requests: URL[] }> {
  const requests: URL[] = [];
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '', 'http://127.0.0.1');
    requests.push(url);
    response.setHeader('content-type', 'application/json');
    if (request.headers.authorization !== 'Bearer fixture-token') {
      response.writeHead(401).end('{}');
      return;
    }
    if (fixture.statusCode) {
      response.writeHead(fixture.statusCode).end('{}');
      return;
    }
    const page = Number(url.searchParams.get('page') ?? '1') - 1;
    if (url.pathname.endsWith('/actions/workflows/ci.yml/runs')) {
      response.end(JSON.stringify({ workflow_runs: fixture.runs?.[page] ?? [] }));
    } else if (url.pathname.endsWith('/actions/runs/456/jobs')) {
      response.end(JSON.stringify({ jobs: fixture.dispatchJobs?.[page] ?? (page === 0 ? dispatchJobs() : []) }));
    } else if (url.pathname.endsWith('/actions/runs/123/jobs')) {
      response.end(JSON.stringify({ jobs: fixture.jobs?.[page] ?? [] }));
    } else if (url.pathname.endsWith('/actions/runs/123')) {
      response.end(JSON.stringify(fixture.currentRun ?? candidateRun()));
    } else {
      response.writeHead(404).end('{}');
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');

  try {
    const child = spawn(process.execPath, [join(process.cwd(), '.github/scripts/verify-npm-candidate-ci.mjs')], {
      env: {
        ...process.env,
        GITHUB_API_URL: `http://127.0.0.1:${address.port}`,
        GITHUB_REPOSITORY: REPOSITORY,
        GITHUB_TOKEN: 'fixture-token',
        GITHUB_RUN_ID: '456',
        RELEASE_SHA: CANDIDATE_SHA,
        DISPATCH_SHA: CANDIDATE_SHA,
        CI_STATUS_SHA: CANDIDATE_SHA,
        CI_STATUS_RESULT: 'success',
        ...env,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    child.stdout.on('data', (chunk: Buffer) => { output += chunk.toString(); });
    child.stderr.on('data', (chunk: Buffer) => { output += chunk.toString(); });
    const [code] = await once(child, 'close');
    return { evidencePassed: code === 0, output, requests };
  } finally {
    const closed = once(server, 'close');
    server.close();
    await closed;
  }
}

function stepBlock(job: string, stepName: string): string {
  const start = job.indexOf(`      - name: ${stepName}\n`);
  assert.ok(start >= 0, `missing step ${stepName}`);
  const next = job.indexOf('\n      - ', start + 1);
  return job.slice(start, next === -1 ? undefined : next);
}

function stepScript(job: string, stepName: string): string {
  const step = stepBlock(job, stepName);
  const run = step.match(/\n        run: \|\n([\s\S]*)/);
  assert.ok(run, `missing script in ${stepName}`);
  return run[1].split('\n').map((line) => line.startsWith('          ') ? line.slice(10) : line).join('\n');
}

describe('CI npm trusted publishing contract', () => {

  it('exposes dispatch inputs for an immutable release tag and bound commit SHA', () => {
    const workflow = readCiWorkflow();

    assert.match(workflow, /workflow_dispatch:\n\s+inputs:\n\s+release_tag:/);
    assert.match(workflow, /release_tag:\n\s+description: 'Immutable release tag to publish via npm trusted publishing, e\.g\. v0\.21\.0'\n\s+required: false\n\s+type: string/);
    assert.match(workflow, /release_sha:\n\s+description: 'Exact peeled commit SHA the immutable release_tag must resolve to'\n\s+required: false\n\s+type: string/);
  });

  it('does not cancel a trusted-publish dispatch when ordinary CI shares main', () => {
    const workflow = readCiWorkflow();
    assert.match(
      workflow,
      /group: \$\{\{ github\.event_name == 'workflow_dispatch' && format\('ci-dispatch-\{0\}', github\.event\.inputs\.release_tag \|\| github\.run_id\) \|\| format\('ci-\{0\}', github\.ref\) \}\}/,
    );
    assert.match(workflow, /cancel-in-progress: \$\{\{ github\.event_name != 'workflow_dispatch' \}\}/);
    assert.doesNotMatch(workflow, /^\s+cancel-in-progress:\s*true$/m);
  });

  it('requires candidate CI evidence before an explicit main dispatch can publish', () => {
    const workflow = readCiWorkflow();
    const evidenceJob = jobBlock(workflow, EVIDENCE_JOB);
    const publishJob = jobBlock(workflow, PUBLISH_JOB);
    const evidenceStep = stepBlock(evidenceJob, 'Verify CI evidence for the exact candidate');

    assert.match(jobBlock(workflow, 'ci-status'), /outputs:\n\s+sha: \$\{\{ github\.sha \}\}/);
    assert.match(evidenceJob, /needs: \[ci-status\]/);
    assert.match(evidenceJob, /^    if: \$\{\{ !cancelled\(\) && github\.event_name == 'workflow_dispatch' && github\.ref == 'refs\/heads\/main' && inputs\.release_tag != '' && inputs\.release_sha != '' \}\}$/m);
    assert.match(evidenceJob, /CI_STATUS_SHA: \$\{\{ needs\.ci-status\.outputs\.sha \}\}/);
    assert.match(evidenceJob, /CI_STATUS_RESULT: \$\{\{ needs\.ci-status\.result \}\}/);
    assert.match(evidenceJob, /DISPATCH_SHA: \$\{\{ github\.sha \}\}/);
    assert.match(evidenceJob, /uses: actions\/checkout@v7\n\s+with:\n\s+persist-credentials: false/);
    assert.match(evidenceStep, /run: node \.github\/scripts\/verify-npm-candidate-ci\.mjs/);
    assert.doesNotMatch(evidenceStep, /^\s+(?:if|continue-on-error):/m);
    assert.match(evidenceJob, /permissions:\n\s+actions: read\n\s+contents: read/);
    assert.doesNotMatch(evidenceJob, /id-token: write|continue-on-error/);
    assert.match(publishJob, /needs: \[verify-npm-candidate-ci\]/);
    assert.match(publishJob, /^    if: \$\{\{ !cancelled\(\) && needs\.verify-npm-candidate-ci\.result == 'success' && github\.event_name == 'workflow_dispatch' && github\.ref == 'refs\/heads\/main' && inputs\.release_tag != '' && inputs\.release_sha != '' \}\}$/m);
    assert.doesNotMatch(publishJob, /continue-on-error|actions:\s*(?:read|write)/);
    const publishStep = publishJob.indexOf('      - name: Publish to npm via trusted publishing');
    const tagStep = publishJob.indexOf('      - name: Verify tag is an ancestor of origin/main');
    const registryStep = publishJob.indexOf('      - name: Verify tag/package version and registry absence');
    assert.ok(tagStep >= 0 && tagStep < publishStep);
    assert.ok(registryStep >= 0 && registryStep < publishStep);
  });

  it('tests the dispatch commit in the jobs summarized by CI Status', () => {
    const workflow = readCiWorkflow();
    const statusJob = jobBlock(workflow, 'ci-status');
    const needs = statusJob.match(/needs: \[([^\]]+)\]/)?.[1].split(', ');
    assert.ok(needs);
    for (const name of needs) {
      const job = jobBlock(workflow, name);
      const checkout = job.match(/      - uses: actions\/checkout@v7(?:\n        with:\n(?:          .*\n)*)?/);
      assert.ok(checkout, `${name} must check out the dispatch commit`);
      assert.doesNotMatch(checkout[0], /\n\s+ref:/, `${name} must use the dispatch SHA`);
    }
  });

  it('accepts same-SHA evidence only for successful CI Status', async () => {
    const cases: Array<[string, Record<string, string>, boolean]> = [
      ['matching success', {}, true],
      ['uppercase SHA', { RELEASE_SHA: CANDIDATE_SHA.toUpperCase() }, true],
      ['matching failed', { CI_STATUS_RESULT: 'failure' }, false],
      ['matching pending', { CI_STATUS_RESULT: 'in_progress' }, false],
      ['different tested SHA', { CI_STATUS_SHA: ADVANCED_SHA }, false],
      ['abbreviated release SHA', { RELEASE_SHA: 'abc123' }, false],
    ];
    for (const [name, env, expected] of cases) {
      const result = await runEvidenceFixture(env);
      assert.equal(result.evidencePassed, expected, `${name}: ${result.output}`);
      assert.equal(result.requests.length, expected ? 1 : 0, name);
      if (expected) assert.equal(result.requests[0].searchParams.get('filter'), 'latest');
    }
  });

  it('rejects a cancelled or pending dispatch matrix leg even if CI Status is green', async () => {
    for (const job of [
      { ...dispatchJobs()[1], conclusion: 'cancelled' },
      { ...dispatchJobs()[1], status: 'queued', conclusion: null },
      { ...dispatchJobs()[1], head_sha: ADVANCED_SHA },
      { ...dispatchJobs()[1], run_id: 999 },
    ]) {
      const jobs = dispatchJobs();
      jobs[1] = job;
      const result = await runEvidenceFixture({}, { dispatchJobs: [jobs] });
      assert.equal(result.evidencePassed, false, JSON.stringify(job));
    }
    const missingStatus = await runEvidenceFixture({}, { dispatchJobs: [dispatchJobs().slice(1)] });
    assert.equal(missingStatus.evidencePassed, false);
    assert.equal((await runEvidenceFixture({}, { statusCode: 403 })).evidencePassed, false);
  });

  it('accepts only historical main push CI evidence for the bound SHA', async () => {
    const env = { DISPATCH_SHA: ADVANCED_SHA, CI_STATUS_SHA: ADVANCED_SHA, CI_STATUS_RESULT: 'failure' };
    const valid = { runs: [[candidateRun()]], jobs: [[candidateStatus()]] };
    const accepted = await runEvidenceFixture(env, valid);
    assert.equal(accepted.evidencePassed, true, accepted.output);
    assert.match(accepted.output, /actions\/runs\/123\/job\/456/);
    assert.equal(accepted.requests[0].searchParams.get('head_sha'), CANDIDATE_SHA);
    assert.equal(accepted.requests[0].searchParams.get('branch'), 'main');
    assert.equal(accepted.requests[0].searchParams.get('event'), 'push');
    assert.equal(accepted.requests[0].searchParams.get('status'), 'success');
    assert.equal(accepted.requests[1].searchParams.get('filter'), 'latest');

    const badRuns = [
      candidateRun(ADVANCED_SHA),
      { ...candidateRun(), event: 'pull_request' },
      { ...candidateRun(), head_branch: 'dev' },
      { ...candidateRun(), repository: { full_name: 'other/repo' } },
      { ...candidateRun(), head_repository: { full_name: 'other/repo' } },
      { ...candidateRun(), path: '.github/workflows/other.yml' },
      { ...candidateRun(), status: 'in_progress', conclusion: null },
      { ...candidateRun(), conclusion: 'failure' },
    ];
    for (const run of badRuns) {
      const result = await runEvidenceFixture(env, { runs: [[run]], jobs: [[candidateStatus()]] });
      assert.equal(result.evidencePassed, false, JSON.stringify(run));
    }
    const badJobs = [
      candidateStatus(ADVANCED_SHA),
      { ...candidateStatus(), run_id: 999 },
      { ...candidateStatus(), status: 'in_progress', conclusion: null },
      { ...candidateStatus(), conclusion: 'failure' },
      { ...candidateStatus(), conclusion: 'skipped' },
    ];
    for (const job of badJobs) {
      const result = await runEvidenceFixture(env, { runs: [[candidateRun()]], jobs: [[job]] });
      assert.equal(result.evidencePassed, false, JSON.stringify(job));
    }
    assert.equal((await runEvidenceFixture(env)).evidencePassed, false);
    assert.equal((await runEvidenceFixture(env, { ...valid, statusCode: 403 })).evidencePassed, false);
    assert.equal((await runEvidenceFixture(env, { ...valid, jobs: [[candidateStatus(), candidateStatus()]] })).evidencePassed, false);
    assert.equal((await runEvidenceFixture(env, { ...valid, currentRun: { ...candidateRun(), run_attempt: 2 } })).evidencePassed, false);
  });

  it('searches later pages of historical runs and latest jobs', async () => {
    const irrelevantRuns = Array.from({ length: 100 }, () => candidateRun(ADVANCED_SHA));
    const irrelevantJobs = Array.from({ length: 100 }, (_, index) => ({ name: `other ${index}` }));
    const result = await runEvidenceFixture(
      { DISPATCH_SHA: ADVANCED_SHA, CI_STATUS_SHA: ADVANCED_SHA },
      { runs: [irrelevantRuns, [candidateRun()]], jobs: [irrelevantJobs, [candidateStatus()]] },
    );
    assert.equal(result.evidencePassed, true, result.output);
    assert.equal(result.requests.filter((url) => url.pathname.endsWith('/runs')).length, 2);
    assert.equal(result.requests.filter((url) => url.pathname.endsWith('/jobs')).length, 2);
  });

  it('grants only the OIDC and read permissions trusted publishing needs', () => {
    const publishJob = jobBlock(readCiWorkflow(), PUBLISH_JOB);

    assert.match(publishJob, /permissions:\n\s+contents: read\n\s+id-token: write/);
    // No write surface beyond the OIDC token: contents stays read-only.
    assert.doesNotMatch(publishJob, /contents:\s*write/);
    assert.doesNotMatch(publishJob, /packages:\s*write/);
  });

  it('publishes tokenlessly with provenance and no secret or OTP fallback', () => {
    const publishJob = jobBlock(readCiWorkflow(), PUBLISH_JOB);

    assert.match(publishJob, /run: npm publish --access public --provenance\n/);

    // No npm token, no OTP, no non-provenance retry path.
    assert.doesNotMatch(publishJob, /NODE_AUTH_TOKEN/);
    assert.doesNotMatch(publishJob, /NPM_TOKEN/);
    assert.doesNotMatch(publishJob, /secrets\./);
    assert.doesNotMatch(publishJob, /_authToken/);
    assert.doesNotMatch(publishJob, /npm whoami/);
    assert.doesNotMatch(publishJob, /--otp/i);
    // The publish step must be the single tokenless attempt: no conditional retry.
    const publishSteps = publishJob.match(/npm publish[^\n]*/g) ?? [];
    assert.deepEqual(publishSteps, ['npm publish --access public --provenance']);
  });

  it('binds publication to the exact release tag and refuses mismatches', () => {
    const publishJob = jobBlock(readCiWorkflow(), PUBLISH_JOB);

    // Tag shape gate before any checkout.
    assert.match(publishJob, /\^v\[0-9\]\+\\\.\[0-9\]\+\\\.\[0-9\]\+\$/);
    // Checkout is pinned to the input tag with full history so origin/main can be fetched.
    assert.match(
      publishJob,
      /uses: actions\/checkout@v7\n\s+with:\n\s+ref: refs\/tags\/\$\{\{ inputs\.release_tag \}\}\n\s+fetch-depth: 0\n/,
    );
    assert.match(publishJob, /git fetch --no-tags origin \+refs\/heads\/main:refs\/remotes\/origin\/main/);
    assert.match(publishJob, /git rev-parse --verify refs\/remotes\/origin\/main/);
    assert.match(publishJob, /git rev-parse "refs\/tags\/\$RELEASE_TAG\^\{commit\}"/);
    assert.match(publishJob, /RELEASE_SHA: \$\{\{ inputs\.release_sha \}\}/);
    assert.match(publishJob, /EXPECTED_SHA=\$\(printf '%s' "\$RELEASE_SHA" \| tr 'A-F' 'a-f'\)/);
    assert.match(publishJob, /TAG_COMMIT" != "\$EXPECTED_SHA"/);
    assert.match(publishJob, /git rev-parse HEAD\)" != "\$EXPECTED_SHA"/);
    assert.match(publishJob, /git merge-base --is-ancestor "\$TAG_COMMIT" "\$MAIN_COMMIT"/);
    // Historical annotated tags on main must be publishable after main advances.
    assert.doesNotMatch(publishJob, /does not resolve to the main branch head/);
    assert.doesNotMatch(
      publishJob,
      /git rev-parse "\$RELEASE_TAG\^\{\}"\)" != "\$\(git rev-parse refs\/remotes\/origin\/main\)"/,
    );
    // Package version must equal the tag.
    assert.match(publishJob, /test "\$RELEASE_TAG" = "v\$VERSION"/);
  });

  it('binds historical CI to the tagged commit after main advances', async () => {
    const { cwd, tagged, mainHead } = createTaggedRepository();
    try {
      const peeledTag = git(cwd, ['rev-parse', 'v0.21.0^{}']);

      assert.equal(peeledTag, tagged);
      assert.notEqual(peeledTag, mainHead);
      git(cwd, ['merge-base', '--is-ancestor', peeledTag, mainHead]);
      const historicalEnv = {
        RELEASE_SHA: tagged,
        DISPATCH_SHA: mainHead,
        CI_STATUS_SHA: mainHead,
        CI_STATUS_RESULT: 'failure',
      };
      const evidence = await runEvidenceFixture(historicalEnv, {
        runs: [[candidateRun(tagged)]],
        jobs: [[candidateStatus(tagged)]],
        currentRun: candidateRun(tagged),
      });
      assert.equal(evidence.evidencePassed, true, evidence.output);
      const wrongEvidence = await runEvidenceFixture(historicalEnv, {
        runs: [[candidateRun(mainHead)]],
        jobs: [[candidateStatus(mainHead)]],
      });
      assert.equal(wrongEvidence.evidencePassed, false);

      git(cwd, ['checkout', '-q', '-b', 'unmerged']);
      writeFileSync(join(cwd, 'README'), 'first\nsecond\nside\n');
      git(cwd, ['add', 'README']);
      git(cwd, ['commit', '-m', 'side']);
      const side = git(cwd, ['rev-parse', 'HEAD']);
      assert.throws(() => git(cwd, ['merge-base', '--is-ancestor', side, mainHead]));
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('rejects a mismatched tag SHA or same-named branch checkout', {
    skip: process.platform !== 'linux',
  }, () => {
    const { cwd, tagged, mainHead } = createTaggedRepository();
    try {
      git(cwd, ['remote', 'add', 'origin', cwd]);
      git(cwd, ['branch', 'v0.21.0', mainHead]);
      const script = stepScript(jobBlock(readCiWorkflow(), PUBLISH_JOB), 'Verify tag is an ancestor of origin/main');
      const runTagGate = (releaseSha: string) => spawnSync('bash', ['-eo', 'pipefail', '-c', script], {
        cwd,
        env: { ...process.env, RELEASE_TAG: 'v0.21.0', RELEASE_SHA: releaseSha },
        encoding: 'utf8',
      });

      git(cwd, ['checkout', '-q', '--detach', 'refs/tags/v0.21.0']);
      assert.equal(runTagGate(tagged).status, 0);
      const wrongSha = runTagGate(mainHead);
      assert.notEqual(wrongSha.status, 0, 'a mismatched bound SHA must be rejected');
      assert.match(wrongSha.stdout, /not the bound release_sha/);
      git(cwd, ['checkout', '-q', '--detach', 'refs/heads/v0.21.0']);
      const wrongCheckout = runTagGate(tagged);
      assert.notEqual(wrongCheckout.status, 0, 'a same-named branch checkout must be rejected');
      assert.match(wrongCheckout.stdout, /checkout HEAD does not match/);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('enforces npm >= 11.5.1 and Node >= 22.14.0, rejecting 11.5.0', () => {
    const publishJob = jobBlock(readCiWorkflow(), PUBLISH_JOB);
    assert.match(publishJob, /node-version: 24/);
    assert.match(publishJob, /npm install -g npm@\^11\.5\.1/);
    assert.match(publishJob, /npm >= 11\.5\.1 is required for tokenless trusted publishing/);
    assert.match(publishJob, /Node >= 22\.14\.0 is required for tokenless trusted publishing/);
    assert.doesNotMatch(publishJob, /npm >= 11\.5\.0 is required/);

    const nodeMeetsTrustedPublish = loadFunction<(version: string) => boolean>(
      publishJob,
      'nodeMeetsTrustedPublish',
    );
    const npmMeetsTrustedPublish = loadFunction<(version: string) => boolean>(
      publishJob,
      'npmMeetsTrustedPublish',
    );

    assert.equal(npmMeetsTrustedPublish('11.5.0'), false);
    assert.equal(npmMeetsTrustedPublish('11.4.2'), false);
    assert.equal(npmMeetsTrustedPublish('11.5.1'), true);
    assert.equal(npmMeetsTrustedPublish('11.6.0'), true);
    assert.equal(npmMeetsTrustedPublish('12.0.0'), true);
    assert.equal(nodeMeetsTrustedPublish('20.19.0'), false);
    assert.equal(nodeMeetsTrustedPublish('22.13.1'), false);
    assert.equal(nodeMeetsTrustedPublish('22.14.0'), true);
    assert.equal(nodeMeetsTrustedPublish('24.4.0'), true);
  });

  it('verifies the version is absent from the registry before publishing and refuses blind retries', () => {
    const publishJob = jobBlock(readCiWorkflow(), PUBLISH_JOB);

    assert.match(publishJob, /npm view "oh-my-codex@\$VERSION" version --json/);
    assert.match(publishJob, /already exists on npm; refusing blind retry/);
    assert.match(publishJob, /npm view failed with a non-404 registry error; refusing to publish \(fail closed\)/);
    assert.match(publishJob, /if \(code\) \{\n\s+return code === 'E404' \? 'absent' : 'error';/);
    assert.doesNotMatch(publishJob, /if npm view "oh-my-codex@\$VERSION" version >\/dev\/null 2>&1; then/);
    assert.doesNotMatch(publishJob, /code === 'E404' \|\|/);
    // Pack is a dry run only: no artifact publication outside npm publish.
    assert.match(publishJob, /run: npm pack --dry-run\n/);

    const classifyNpmViewResult = loadFunction<(status: number | string, output: string) => string>(
      publishJob,
      'classifyNpmViewResult',
    );

    assert.equal(classifyNpmViewResult(0, '"0.21.0"'), 'exists');
    assert.equal(
      classifyNpmViewResult(1, JSON.stringify({ error: { code: 'E404', summary: 'Not Found' } })),
      'absent',
    );
    assert.equal(
      classifyNpmViewResult(
        1,
        "npm error code E404\nnpm error 404 Not Found - GET https://registry.npmjs.org/oh-my-codex/0.21.0\nnpm error 404  'oh-my-codex@0.21.0' is not in this registry.\n",
      ),
      'absent',
    );
    assert.equal(
      classifyNpmViewResult(
        1,
        "npm error 404 Not Found - GET https://registry.npmjs.org/oh-my-codex/0.21.0\nnpm error 404  'oh-my-codex@0.21.0' is not in this registry.\n",
      ),
      'absent',
    );
    assert.equal(
      classifyNpmViewResult(1, JSON.stringify({ error: { code: 'E401', summary: '404 Not Found' } })),
      'error',
    );
    assert.equal(
      classifyNpmViewResult(1, 'npm error code E401\nnpm error 404 Not Found - GET https://registry.npmjs.org/oh-my-codex/0.21.0'),
      'error',
    );
    assert.equal(
      classifyNpmViewResult(
        1,
        'npm error code E403\nnpm error 404  \'oh-my-codex@0.21.0\' is not in this registry.\n',
      ),
      'error',
    );
    assert.equal(classifyNpmViewResult(1, 'npm error code EAI_AGAIN\nnpm error request to https://registry.npmjs.org failed'), 'error');
    assert.equal(classifyNpmViewResult(1, 'npm error code E401\nnpm error Unable to authenticate'), 'error');
    assert.equal(classifyNpmViewResult(1, 'npm error code ETIMEDOUT'), 'error');
    assert.equal(classifyNpmViewResult(2, 'ENOTFOUND registry.npmjs.org'), 'error');
    assert.equal(classifyNpmViewResult(1, 'HTTP 404 Not Found from a proxy during E401'), 'error');
  });

  it('verifies registry publication with bounded retries after publishing', () => {
    const publishJob = jobBlock(readCiWorkflow(), PUBLISH_JOB);

    // Verify bounded retries window: 60 tries x 15s = 900s = 15 min
    assert.match(publishJob, /MAX_TRIES=60/);
    assert.match(publishJob, /SLEEP_INTERVAL=15/);
    assert.match(publishJob, /for i in \$\(seq 1 \$MAX_TRIES\); do/);
    assert.match(publishJob, /npm view "oh-my-codex@\$VERSION" version 2>\/dev\/null \|\| true/);
    assert.match(publishJob, /npm view oh-my-codex version dist-tags --json/);
    assert.match(publishJob, /npm did not expose oh-my-codex@\$VERSION within ~15 minutes/);
  });

  it('keeps ordinary push and pull_request CI free of any publish surface', () => {
    const workflow = readCiWorkflow();

    // The workflow still triggers on the same ordinary CI events.
    assert.match(workflow, /push:\n\s+branches: \[main, dev, experimental\/dev\]/);
    assert.match(workflow, /pull_request:\n\s+branches: \[main, dev, experimental\/dev\]/);

    // Only the dedicated publish job may run npm publish, and only via dispatch.
    const publishMentions = workflow.match(/npm publish[^\n]*/g) ?? [];
    assert.deepEqual(publishMentions, ['npm publish --access public --provenance']);

    // Only the evidence and publish jobs may reference release dispatch inputs.
    const withoutPublishJob = workflow.replace(jobBlock(workflow, PUBLISH_JOB), '');
    const withoutReleaseJobs = withoutPublishJob.replace(jobBlock(workflow, EVIDENCE_JOB), '');
    const jobsOnly = withoutReleaseJobs.slice(withoutReleaseJobs.indexOf('\njobs:'));
    assert.doesNotMatch(jobsOnly, /inputs\.release_tag/);
    assert.doesNotMatch(jobsOnly, /inputs\.release_sha/);
    assert.doesNotMatch(withoutPublishJob, /npm publish/);
  });
});
