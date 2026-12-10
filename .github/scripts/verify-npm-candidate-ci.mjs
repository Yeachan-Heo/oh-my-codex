const releaseSha = (process.env.RELEASE_SHA ?? '').toLowerCase();
const dispatchSha = (process.env.DISPATCH_SHA ?? '').toLowerCase();
const statusSha = (process.env.CI_STATUS_SHA ?? '').toLowerCase();
const repository = process.env.GITHUB_REPOSITORY ?? '';

function requireSha(sha, name) {
  if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error(`${name} must be a full commit SHA`);
}

async function getJson(path, query = {}) {
  const url = new URL(`${process.env.GITHUB_API_URL}/repos/${repository}${path}`);
  for (const [key, value] of Object.entries(query)) url.searchParams.set(key, String(value));
  const response = await fetch(url, {
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
      'X-GitHub-Api-Version': '2022-11-28',
    },
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw new Error(`GitHub API returned ${response.status} for ${url.pathname}`);
  return response.json();
}

async function getPages(path, key, query = {}) {
  const items = [];
  // Filtered workflow-run searches return at most 1,000 results.
  for (let page = 1; page <= 10; page += 1) {
    const result = await getJson(path, { ...query, per_page: 100, page });
    if (!Array.isArray(result[key])) throw new Error(`GitHub API response is missing ${key}`);
    items.push(...result[key]);
    if (result[key].length < 100) return items;
  }
  throw new Error(`GitHub API ${key} results may be incomplete`);
}

function isCandidateRun(run) {
  return Number.isSafeInteger(run.id) && run.id > 0
    && Number.isSafeInteger(run.run_attempt) && run.run_attempt > 0
    && run.path?.split('@')[0] === '.github/workflows/ci.yml'
    && run.repository?.full_name?.toLowerCase() === repository.toLowerCase()
    && run.head_repository?.full_name?.toLowerCase() === repository.toLowerCase()
    && run.event === 'push' && run.head_branch === 'main' && run.head_sha === releaseSha
    && run.status === 'completed' && run.conclusion === 'success';
}

async function verifyDispatchJobs() {
  const runId = Number(process.env.GITHUB_RUN_ID);
  if (!Number.isSafeInteger(runId) || runId <= 0) throw new Error('invalid dispatch run ID');
  const jobs = await getPages(`/actions/runs/${runId}/jobs`, 'jobs', { filter: 'latest' });
  const statusJobs = jobs.filter((job) => job.name === 'CI Status');
  if (statusJobs.length !== 1 || statusJobs[0].conclusion !== 'success') {
    throw new Error('this dispatch has no successful CI Status job');
  }
  for (const job of jobs) {
    if (job.run_id !== runId || job.head_sha !== releaseSha) {
      throw new Error('dispatch job does not belong to the release SHA');
    }
    // These are the current gate and its downstream publish job, not CI lanes.
    if (job.name === 'Verify npm candidate CI' || job.name === 'Publish npm (trusted publishing)') continue;
    if (job.status !== 'completed' || !['success', 'skipped'].includes(job.conclusion)) {
      throw new Error(`dispatch job did not pass: ${job.name} (${job.status}/${job.conclusion})`);
    }
  }
}

async function verifyCandidateCi() {
  requireSha(releaseSha, 'release_sha');
  requireSha(dispatchSha, 'dispatch SHA');

  if (releaseSha === dispatchSha) {
    if (statusSha !== releaseSha || process.env.CI_STATUS_RESULT !== 'success') {
      throw new Error('this dispatch did not pass CI Status for the release SHA');
    }
    await verifyDispatchJobs();
    console.log(`CI Status passed in this dispatch for ${releaseSha}`);
    return;
  }

  const runs = await getPages('/actions/workflows/ci.yml/runs', 'workflow_runs', {
    branch: 'main', event: 'push', head_sha: releaseSha, status: 'success',
  });
  for (const run of runs.filter(isCandidateRun)) {
    const jobs = await getPages(`/actions/runs/${run.id}/jobs`, 'jobs', { filter: 'latest' });
    const statusJobs = jobs.filter((job) => job.name === 'CI Status');
    if (statusJobs.length !== 1) continue;
    const [status] = statusJobs;
    if (status.run_id !== run.id || status.head_sha !== releaseSha
      || status.status !== 'completed' || status.conclusion !== 'success') continue;

    // A rerun can start while the jobs are being read. Do not combine attempts.
    const current = await getJson(`/actions/runs/${run.id}`);
    if (!isCandidateRun(current) || current.id !== run.id || current.run_attempt !== run.run_attempt) continue;
    console.log(`Historical CI Status passed for ${releaseSha}: ${status.html_url}`);
    return;
  }
  throw new Error(`no successful main push CI Status found for ${releaseSha}`);
}

try {
  await verifyCandidateCi();
} catch (error) {
  console.error(`::error::refusing to publish: ${error.message}`);
  process.exitCode = 1;
}
