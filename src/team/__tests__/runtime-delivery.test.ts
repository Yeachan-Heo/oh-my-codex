import { afterEach, beforeEach, describe, it, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fsPromises, { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { monitorTeam } from '../runtime.js';
import {
  initTeamState, createTask, readTeamConfig, saveTeamConfig, claimTask, transitionTaskStatus,
  readMonitorSnapshot, writeMonitorSnapshot, writeWorkerStatus, updateTask, readTask, readTeamPhase, writeTeamPhase,
  cleanupTeamState, teamEventLogPath,
} from '../state.js';

const team = 'delivery-gate';
describe('monitorTeam code delivery success gate', () => {
  let repo: string;
  let worker: string;
  let previousRoot: string | undefined;
  const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  async function commit(cwd: string, file: string) {
    await writeFile(join(cwd, file), `${file}\n`);
    git(cwd, 'add', file);
    git(cwd, 'commit', '-m', file);
  }
  beforeEach(async () => {
    previousRoot = process.env.OMX_TEAM_STATE_ROOT;
    delete process.env.OMX_TEAM_STATE_ROOT;
    repo = await mkdtemp(join(tmpdir(), 'omx-runtime-delivery-'));
    worker = await mkdtemp(join(tmpdir(), 'omx-runtime-delivery-worker-'));
    git(repo, 'init');
    git(repo, 'config', 'user.email', 'test@example.com');
    git(repo, 'config', 'user.name', 'Test');
    await writeFile(join(repo, '.git/info/exclude'), '.omx/\n');
    await commit(repo, 'README.md');
    git(repo, 'worktree', 'add', '-b', 'worker-delivery', worker, 'HEAD');
    await initTeamState(team, 'code delivery', 'executor', 1, repo);
    const config = (await readTeamConfig(team, repo))!;
    config.workers[0] = { ...config.workers[0], assigned_tasks: ['1'], working_dir: worker, worktree_path: worker, worktree_repo_root: repo };
    await saveTeamConfig(config, repo);
    await createTask(team, {
      subject: 'delivered work', description: 'work', status: 'pending', owner: 'worker-1',
    }, repo);
    await writeFile(join(repo, '.omx/state/team-state.json'), JSON.stringify({ active: true, current_phase: 'team-exec', team_name: team }));
  });
  afterEach(async () => {
    if (previousRoot === undefined) delete process.env.OMX_TEAM_STATE_ROOT;
    else process.env.OMX_TEAM_STATE_ROOT = previousRoot;
    await rm(worker, { recursive: true, force: true });
    await rm(repo, { recursive: true, force: true });
  });
  async function rootState() {
    return JSON.parse(await readFile(join(repo, '.omx/state/team-state.json'), 'utf8'));
  }

  async function rebaseMetadata(path: string) {
    return Promise.all((await readdir(path)).sort().map(async (name) => [name, await readFile(join(path, name), 'utf8')]));
  }

  async function completeTask(taskId = '1', requiresCodeChange = true) {
    await updateTask(team, taskId, { requires_code_change: requiresCodeChange }, repo);
    const claim = await claimTask(team, taskId, 'worker-1', null, repo);
    assert.ok(claim.ok, JSON.stringify(claim));
    assert.equal(git(worker, 'status', '--porcelain', '--untracked-files=all'), '');
    let result = 'Verification: PASS `git status --porcelain --untracked-files=all` for no-change research.';
    if (requiresCodeChange) {
      const verifiedHead = git(worker, 'rev-parse', 'HEAD');
      await mkdir(join(worker, '.omx/evidence'), { recursive: true });
      const evidencePath = `.omx/evidence/task-${taskId}.json`;
      await writeFile(join(worker, evidencePath), JSON.stringify({
        teamName: team, taskId, claimTokenSha256: createHash('sha256').update(claim.claimToken).digest('hex'),
        verifiedHead, summary: 'Verified committed worker output',
        verification: [{ command: 'git status --porcelain --untracked-files=all', result: 'passed', output: 'Clean worktree' }],
        unverified: [],
      }));
      result = `Verification: PASS \`git status --porcelain --untracked-files=all\` for committed worker output.\nEVIDENCE_RECORDED: ${evidencePath}`;
    }
    const completed = await transitionTaskStatus(team, taskId, 'in_progress', 'completed', claim.claimToken, repo, { result });
    assert.ok(completed.ok, JSON.stringify(completed));
    await writeWorkerStatus(team, 'worker-1', { state: 'done', updated_at: new Date().toISOString() }, repo);
  }

  function pauseMonitorsAtEvents(t: TestContext) {
    const logPath = teamEventLogPath(team, repo);
    const appendOnDisk = fsPromises.appendFile;
    const pauses = new Map<string, () => Promise<void>>();
    t.mock.method(fsPromises, 'appendFile', async (...args: Parameters<typeof appendOnDisk>) => {
      const [file, data] = args;
      if (file === logPath && typeof data === 'string') {
        for (const [eventType, pause] of pauses) {
          if (!data.includes(`"type":"${eventType}"`)) continue;
          pauses.delete(eventType);
          await pause();
          break;
        }
      }
      return await appendOnDisk(...args);
    });
    syncBuiltinESMExports();
    t.after(() => {
      t.mock.restoreAll();
      syncBuiltinESMExports();
    });

    return {
      start(eventType: string) {
        let signalPaused!: () => void;
        let resume!: () => void;
        const paused = new Promise<void>((resolve) => { signalPaused = resolve; });
        const resumePoll = new Promise<void>((resolve) => { resume = resolve; });
        pauses.set(eventType, async () => {
          signalPaused();
          await resumePoll;
        });
        const delayed = monitorTeam(team, repo);
        const reached = Promise.race([paused, delayed.then(() => assert.fail(`monitor never emitted ${eventType}`))]);
        return { delayed, reached, resume };
      },
    };
  }

  it('keeps unverified pending delivery nonterminal on read-only monitor without mutating state', async () => {
    await commit(worker, 'feature.txt');
    const head = git(repo, 'rev-parse', 'HEAD');
    const snapshot = await monitorTeam(team, repo, { readOnly: true });
    assert.equal(snapshot?.phase, 'team-exec');
    assert.equal((await readTask(team, '1', repo))?.status, 'pending');
    assert.equal((await rootState()).active, true);
    assert.equal(git(repo, 'rev-parse', 'HEAD'), head);
    assert.equal(await readMonitorSnapshot(team, repo), null);
    assert.equal(git(worker, 'rev-parse', 'HEAD') === head, false);
  });

  it('completes after successful integration and on subsequent contained read-only delivery', async () => {
    await commit(worker, 'feature.txt');
    await completeTask();
    const snapshot = await monitorTeam(team, repo);
    assert.equal(snapshot?.phase, 'complete');
    assert.equal(await readFile(join(repo, 'feature.txt'), 'utf8'), 'feature.txt\n');
    assert.equal((await rootState()).active, false);
    assert.equal((await monitorTeam(team, repo, { readOnly: true }))?.phase, 'complete');
  });

  it('rechecks delivery when work completes before phase publication with a stale failure receipt', async (t) => {
    await commit(worker, 'feature.txt');
    await writeWorkerStatus(team, 'worker-1', { state: 'working', updated_at: new Date().toISOString() }, repo);
    assert.equal((await monitorTeam(team, repo))?.phase, 'team-exec');
    const previous = await readMonitorSnapshot(team, repo);
    const phase = await readTeamPhase(team, repo);
    assert.ok(previous && phase);
    await writeMonitorSnapshot(team, { ...previous, integrationByWorker: { 'worker-1': { status: 'integration_failed' } } }, repo);
    await writeTeamPhase(team, { ...phase, current_fix_attempt: phase.max_fix_attempts }, repo);

    const stateRoot = join(repo, '.omx', 'state');
    const statusPath = join(stateRoot, 'team', team, 'workers', 'worker-1', 'status.json');
    const phaseLock = join(stateRoot, '.team-locks', `${team}.membership`);
    let scanned = false;
    let completedBeforePublication = false;
    const readFileFromDisk = fsPromises.readFile;
    const mkdirOnDisk = fsPromises.mkdir;
    t.mock.method(fsPromises, 'readFile', async (...args: Parameters<typeof readFile>) => {
      const content = await readFileFromDisk(...args);
      if (args[0] === statusPath) scanned = true;
      return content;
    });
    t.mock.method(fsPromises, 'mkdir', async (...args: Parameters<typeof mkdir>) => {
      // A working worker has no eligible Git handoff. Its next membership lock
      // acquisition is for phase publication, after delivery was classified.
      if (scanned && !completedBeforePublication && args[0] === phaseLock) {
        completedBeforePublication = true;
        await completeTask();
      }
      return await mkdirOnDisk(...args);
    });
    syncBuiltinESMExports();
    try {
      const snapshot = await monitorTeam(team, repo);
      assert.equal(completedBeforePublication, true);
      assert.equal(snapshot?.phase, 'complete');
      assert.equal(snapshot?.tasks.completed, 1);
      assert.equal(await readFile(join(repo, 'feature.txt'), 'utf8'), 'feature.txt\n');
    } finally {
      t.mock.restoreAll();
      syncBuiltinESMExports();
    }
  });

  it('accepts recorded cherry-pick delivery even when source HEAD is not an ancestor', async () => {
    await commit(worker, 'feature.txt');
    const workerHead = git(worker, 'rev-parse', 'HEAD');
    await commit(repo, 'leader.txt');
    await completeTask();
    assert.equal((await monitorTeam(team, repo))?.phase, 'complete');
    const snapshot = await readMonitorSnapshot(team, repo);
    assert.ok(snapshot);
    const delivery = snapshot.integrationByWorker?.['worker-1'];
    assert.equal(delivery?.last_integrated_head, workerHead);
    assert.equal(delivery?.delivery_leader_commit, git(repo, 'rev-parse', 'HEAD'));
    // Cross-rebase can leave the worktree on the leader history after delivery.
    git(worker, 'reset', '--hard', workerHead);
    assert.throws(() => git(repo, 'merge-base', '--is-ancestor', git(worker, 'rev-parse', 'HEAD'), 'HEAD'), { status: 1 });
    assert.equal((await monitorTeam(team, repo, { readOnly: true }))?.phase, 'complete');
    await writeMonitorSnapshot(team, { ...snapshot, integrationByWorker: {} }, repo);
    assert.equal((await monitorTeam(team, repo, { readOnly: true }))?.phase, 'team-verify');
  });

  it('preserves a newer receipt when an overlapping poll has already cherry-picked the worker', { timeout: 15_000 }, async (t) => {
    await commit(worker, 'feature.txt');
    const workerHead = git(worker, 'rev-parse', 'HEAD');
    await commit(repo, 'leader.txt');
    await completeTask();

    const readReceipt = async () => {
      const delivery = (await readMonitorSnapshot(team, repo))?.integrationByWorker?.['worker-1'];
      return [delivery?.last_integrated_head, delivery?.delivery_leader_commit];
    };
    const { delayed, reached, resume } = pauseMonitorsAtEvents(t).start('worker_cherry_pick_applied');
    try {
      await reached;
      assert.notEqual(git(repo, 'rev-parse', 'HEAD'), workerHead);
      assert.deepEqual(await readReceipt(), [undefined, undefined]);
      // Contain the original worker commit so the next monitor records it directly.
      git(repo, 'merge', '--no-ff', '-m', 'Merge worker history', workerHead);
      assert.equal((await monitorTeam(team, repo))?.phase, 'complete');
      assert.deepEqual(await readReceipt(), [workerHead, workerHead]);
    } finally {
      resume();
      await delayed;
    }
    assert.deepEqual(await readReceipt(), [workerHead, workerHead]);
  });

  it('keeps a successful cherry-pick receipt when an overlapping poll retries the same commit', { timeout: 15_000 }, async (t) => {
    await commit(worker, 'feature.txt');
    const workerHead = git(worker, 'rev-parse', 'HEAD');
    await commit(repo, 'leader.txt');
    await completeTask();

    const { delayed, reached, resume } = pauseMonitorsAtEvents(t).start('worker_cherry_pick_applied');
    let deliveryHead: string;
    try {
      await reached;
      deliveryHead = git(repo, 'rev-parse', 'HEAD');
      assert.notEqual(deliveryHead, workerHead);
      await monitorTeam(team, repo);
    } finally {
      resume();
      await delayed;
    }

    const receipt = (await readMonitorSnapshot(team, repo))?.integrationByWorker?.['worker-1'];
    assert.equal(receipt?.last_integrated_head, workerHead);
    assert.equal(receipt?.delivery_leader_commit, deliveryHead);
    assert.equal((await monitorTeam(team, repo, { readOnly: true }))?.phase, 'complete');
    assert.equal((await monitorTeam(team, repo))?.phase, 'complete');
  });

  for (const rewriteDelivery of [false, true]) {
    const name = rewriteDelivery
      ? 'keeps the replacement receipt when an overlapping poll clears an invalidated delivery'
      : 'keeps the delivered prefix when an overlapping poll sees a verified follow-up';
    it(name, { timeout: 30_000 }, async (t) => {
      await commit(worker, 'feature.txt');
      const firstSource = git(worker, 'rev-parse', 'HEAD');
      await commit(repo, 'leader.txt');
      await completeTask();
      const followup = await createTask(team, {
        subject: 'Follow-up output', description: 'Verify the next worker commit', status: 'pending',
      }, repo);

      let invalidatedDelivery: string | undefined;
      if (rewriteDelivery) {
        const beforeDelivery = git(repo, 'rev-parse', 'HEAD');
        await monitorTeam(team, repo);
        const oldReceipt = (await readMonitorSnapshot(team, repo))?.integrationByWorker?.['worker-1'];
        assert.equal(oldReceipt?.last_integrated_head, firstSource);
        const oldDelivery = oldReceipt.delivery_leader_commit;
        assert.ok(oldDelivery);
        assert.equal(oldDelivery, git(repo, 'rev-parse', 'HEAD'));
        // Restore the verified worker source and replace the leader's delivery in real Git history.
        git(worker, 'reset', '--hard', firstSource);
        git(repo, 'reset', '--hard', beforeDelivery);
        await commit(repo, 'rewritten-leader.txt');
        assert.throws(() => git(repo, 'merge-base', '--is-ancestor', oldDelivery, 'HEAD'), { status: 1 });
        invalidatedDelivery = oldDelivery;
      }

      const { delayed, reached, resume } = pauseMonitorsAtEvents(t).start('worker_cherry_pick_applied');
      let firstDelivery: string;
      let followupSource: string;
      try {
        await reached;
        firstDelivery = git(repo, 'rev-parse', 'HEAD');
        assert.notEqual(firstDelivery, invalidatedDelivery);
        const beforeRetry = (await readMonitorSnapshot(team, repo))?.integrationByWorker?.['worker-1'];
        assert.equal(beforeRetry?.delivery_leader_commit, invalidatedDelivery);
        assert.equal(await readFile(join(repo, 'feature.txt'), 'utf8'), 'feature.txt\n');
        await commit(worker, 'followup.txt');
        followupSource = git(worker, 'rev-parse', 'HEAD');
        await completeTask(followup.id);

        assert.equal((await monitorTeam(team, repo))?.phase, 'team-fix');
        const retry = (await readMonitorSnapshot(team, repo))?.integrationByWorker?.['worker-1'];
        assert.equal(retry?.status, 'cherry_pick_conflict');
        assert.equal(retry.conflict_commit, firstSource);
        assert.equal(retry.last_seen_head, followupSource);
        assert.equal(retry.last_integrated_head, undefined);
        assert.equal(retry.delivery_leader_commit, undefined);
        assert.equal(git(repo, 'rev-parse', 'HEAD'), firstDelivery);
      } finally {
        resume();
        await delayed;
      }

      assert.equal((await monitorTeam(team, repo))?.phase, 'complete');
      assert.equal(git(repo, 'rev-parse', 'HEAD^'), firstDelivery);
      assert.equal(await readFile(join(repo, 'followup.txt'), 'utf8'), 'followup.txt\n');
      const receipt = (await readMonitorSnapshot(team, repo))?.integrationByWorker?.['worker-1'];
      assert.equal(receipt?.last_integrated_head, followupSource);
      assert.equal(receipt?.delivery_leader_commit, git(repo, 'rev-parse', 'HEAD'));
    });
  }

  for (const [observationCase, name] of [
    ['timestamp', 'keeps a follow-up receipt across an overlapping timestamp-only poll'],
    ['leader HEAD', 'keeps a follow-up receipt across an overlapping leader HEAD observation'],
    ['contained prefix', 'advances a concurrently recorded contained delivery prefix'],
  ] as const) {
    it(name, { timeout: 15_000 }, async (t) => {
      await commit(worker, 'initial.txt');
      const initialSource = git(worker, 'rev-parse', 'HEAD');
      git(repo, 'merge', '--ff-only', initialSource);
      await commit(repo, 'leader.txt');
      await completeTask();
      const followup = await createTask(team, {
        subject: 'Follow-up output', description: 'Verify the next worker commit', status: 'pending',
      }, repo);
      if (observationCase === 'contained prefix') {
        await writeWorkerStatus(team, 'worker-1', { state: 'working', updated_at: new Date().toISOString() }, repo);
      }
      await monitorTeam(team, repo);
      const snapshot = await readMonitorSnapshot(team, repo);
      const original = snapshot?.integrationByWorker?.['worker-1'];
      assert.ok(snapshot);
      const starting = original && { ...original, updated_at: '2000-01-01T00:00:00.000Z' };
      if (observationCase === 'contained prefix') {
        assert.equal(starting, undefined);
      } else {
        assert.ok(starting);
        await writeMonitorSnapshot(team, { ...snapshot, integrationByWorker: { 'worker-1': starting } }, repo);
      }
      if (observationCase === 'leader HEAD') await commit(repo, 'leader-advanced.txt');
      await writeWorkerStatus(team, 'worker-1', { state: 'idle', updated_at: new Date().toISOString() }, repo);

      const monitors = pauseMonitorsAtEvents(t);
      const observation = monitors.start('worker_state_changed');
      let delivery: typeof observation | undefined;
      let source: string;
      let leaderDelivery: string;
      try {
        await observation.reached;
        await commit(worker, 'followup.txt');
        source = git(worker, 'rev-parse', 'HEAD');
        await completeTask(followup.id);
        delivery = monitors.start('worker_cherry_pick_applied');
        await delivery.reached;
        leaderDelivery = git(repo, 'rev-parse', 'HEAD');
        assert.notEqual(leaderDelivery, source);
        assert.equal(await readFile(join(repo, 'followup.txt'), 'utf8'), 'followup.txt\n');

        observation.resume();
        await observation.delayed;
        const observed = await readMonitorSnapshot(team, repo);
        assert.equal(observed?.workerStateByName['worker-1'], 'idle');
        const prefix = observed.integrationByWorker?.['worker-1'];
        assert.equal(prefix?.status, 'idle');
        assert.equal(prefix.last_integrated_head, initialSource);
        assert.equal(prefix.delivery_leader_commit, initialSource);
        if (starting) {
          assert.deepEqual(
            { ...prefix, last_leader_head: starting.last_leader_head, updated_at: starting.updated_at },
            starting,
          );
        }
        await writeWorkerStatus(team, 'worker-1', { state: 'working', updated_at: new Date().toISOString() }, repo);
      } finally {
        observation.resume();
        delivery?.resume();
        await Promise.all([observation.delayed, delivery?.delayed]);
      }

      assert.equal(git(worker, 'rev-parse', 'HEAD'), source);
      assert.throws(() => git(repo, 'merge-base', '--is-ancestor', source, 'HEAD'), { status: 1 });
      const receipt = (await readMonitorSnapshot(team, repo))?.integrationByWorker?.['worker-1'];
      await writeWorkerStatus(team, 'worker-1', { state: 'done', updated_at: new Date().toISOString() }, repo);
      assert.equal((await monitorTeam(team, repo))?.phase, 'complete');
      assert.equal(receipt?.last_integrated_head, source);
      assert.equal(receipt?.delivery_leader_commit, leaderDelivery);
      assert.equal(git(repo, 'rev-parse', 'HEAD'), leaderDelivery);
    });
  }

  it('keeps a cherry-pick receipt when an overlapping poll observes a manual rebase', { timeout: 15_000 }, async (t) => {
    await commit(worker, 'feature.txt');
    const sourceHead = git(worker, 'rev-parse', 'HEAD');
    await commit(repo, 'leader.txt');
    await completeTask();

    const { delayed, reached, resume } = pauseMonitorsAtEvents(t).start('worker_cherry_pick_applied');
    let deliveryHead: string;
    let metadataPath: string;
    let metadata: string[][];
    try {
      await reached;
      deliveryHead = git(repo, 'rev-parse', 'HEAD');
      assert.notEqual(deliveryHead, sourceHead);
      assert.equal(await readFile(join(repo, 'feature.txt'), 'utf8'), 'feature.txt\n');
      assert.throws(() => git(worker, 'rebase', '--reapply-cherry-picks', '--empty=keep', '--exec', 'false', deliveryHead), { status: 1 });
      metadataPath = git(worker, 'rev-parse', '--git-path', 'rebase-merge');
      assert.equal(await readFile(join(metadataPath, 'orig-head'), 'utf8'), `${sourceHead}\n`);
      metadata = await rebaseMetadata(metadataPath);

      assert.equal((await monitorTeam(team, repo))?.phase, 'team-fix');
      const blocker = (await readMonitorSnapshot(team, repo))?.integrationByWorker?.['worker-1'];
      assert.equal(blocker?.status, 'rebase_conflict');
      assert.equal(blocker.pending_rebase_leader_head, undefined);
      assert.equal(blocker.delivery_leader_commit, undefined);
    } finally {
      resume();
      await delayed;
    }

    const receipt = (await readMonitorSnapshot(team, repo))?.integrationByWorker?.['worker-1'];
    assert.equal((await monitorTeam(team, repo, { readOnly: true }))?.phase, 'team-fix');
    assert.deepEqual(await rebaseMetadata(metadataPath), metadata);
    git(worker, 'rebase', '--abort');
    assert.equal(git(worker, 'rev-parse', 'HEAD'), sourceHead);
    assert.equal((await monitorTeam(team, repo))?.phase, 'complete');
    assert.equal(receipt?.last_integrated_head, sourceHead);
    assert.equal(receipt?.delivery_leader_commit, deliveryHead);
    assert.equal(git(repo, 'rev-parse', 'HEAD'), deliveryHead);
    assert.equal((await monitorTeam(team, repo, { readOnly: true }))?.phase, 'complete');
  });

  it('retains a first merge and cross-rebase across an overlapping manual operation', { timeout: 15_000 }, async (t) => {
    await commit(worker, 'feature.txt');
    const source = git(worker, 'rev-parse', 'HEAD');
    await completeTask();

    const delivery = pauseMonitorsAtEvents(t).start('worker_cross_rebase_applied');
    let mergeHead: string;
    try {
      await delivery.reached;
      mergeHead = git(repo, 'rev-parse', 'HEAD');
      assert.notEqual(mergeHead, source);
      assert.equal(git(repo, 'rev-parse', 'HEAD^2'), source);
      assert.equal(git(worker, 'rev-parse', 'HEAD'), mergeHead);
      assert.throws(() => git(worker, 'rebase', '--exec', 'false', 'HEAD^'), { status: 1 });
      const metadataPath = git(worker, 'rev-parse', '--git-path', 'rebase-merge');
      const metadata = await rebaseMetadata(metadataPath);

      assert.equal((await monitorTeam(team, repo))?.phase, 'team-fix');
      const observed = (await readMonitorSnapshot(team, repo))?.integrationByWorker?.['worker-1'];
      assert.equal(observed?.status, 'rebase_conflict');
      assert.match(observed.rebase_error!, /Finish or abort it manually/);
      assert.equal(observed.pending_rebase_leader_head, undefined);
      assert.equal(observed.delivery_leader_commit, undefined);
      assert.deepEqual(await rebaseMetadata(metadataPath), metadata);
      git(worker, 'rebase', '--abort');
      assert.equal(git(worker, 'rev-parse', 'HEAD'), mergeHead);
    } finally {
      delivery.resume();
      await delivery.delayed;
    }

    const receipt = (await readMonitorSnapshot(team, repo))?.integrationByWorker?.['worker-1'];
    assert.equal((await monitorTeam(team, repo))?.phase, 'complete');
    assert.equal(receipt?.last_integrated_head, source);
    assert.equal(receipt?.delivery_leader_commit, mergeHead);
    assert.equal(receipt?.last_rebased_leader_head, mergeHead);
    assert.equal(git(repo, 'rev-parse', 'HEAD'), mergeHead);
  });

  it('does not write an in-flight delivery receipt into a recreated team', { timeout: 15_000 }, async (t) => {
    await commit(worker, 'feature.txt');
    await commit(repo, 'leader.txt');
    await completeTask();
    const original = await readTeamConfig(team, repo);
    assert.ok(original?.team_instance_id);

    const { delayed, reached, resume } = pauseMonitorsAtEvents(t).start('worker_cherry_pick_applied');
    try {
      await reached;
      await cleanupTeamState(team, repo);
      const replacement = await initTeamState(team, 'Replacement team', 'executor', 1, repo);
      assert.notEqual(replacement.team_instance_id, original.team_instance_id);
      await monitorTeam(team, repo);
      assert.deepEqual((await readMonitorSnapshot(team, repo))?.integrationByWorker, {});
    } finally {
      resume();
      await delayed;
    }
    assert.deepEqual((await readMonitorSnapshot(team, repo))?.integrationByWorker, {});
  });

  it('invalidates rewritten-away cherry-pick delivery even after an intervening nonterminal poll', async () => {
    await commit(worker, 'feature.txt');
    await commit(repo, 'leader.txt');
    const beforeDelivery = git(repo, 'rev-parse', 'HEAD');
    await completeTask();
    const sentinel = await createTask(team, {
      subject: 'final delivery verification', description: 'Keep the team active during the history rewrite', status: 'pending',
    }, repo);
    await monitorTeam(team, repo);
    assert.equal((await readTask(team, sentinel.id, repo))?.owner, undefined);
    const proof = (await readMonitorSnapshot(team, repo))!.integrationByWorker!['worker-1'].delivery_leader_commit;
    assert.equal(proof, git(repo, 'rev-parse', 'HEAD'));
    assert.equal(await readFile(join(repo, 'feature.txt'), 'utf8'), 'feature.txt\n');
    assert.equal((await rootState()).active, true);
    git(repo, 'reset', '--hard', beforeDelivery);
    // The unowned sentinel keeps the team nonterminal without blocking worker handoff.
    assert.notEqual((await monitorTeam(team, repo, { readOnly: true }))?.phase, 'complete');
    assert.equal((await rootState()).active, true);
    await assert.rejects(readFile(join(repo, 'feature.txt')), { code: 'ENOENT' });
    // An intervening poll must restore delivery or leave honest debt, never reuse the lost receipt.
    assert.notEqual((await monitorTeam(team, repo))?.phase, 'complete');
    assert.equal((await rootState()).active, true);
    // Verify the current source again if cross-rebase changed it during the first delivery.
    await completeTask(sentinel.id);
    const readOnly = await monitorTeam(team, repo, { readOnly: true });
    if (readOnly?.phase === 'complete') assert.equal(await readFile(join(repo, 'feature.txt'), 'utf8'), 'feature.txt\n');
    assert.equal((await monitorTeam(team, repo))?.phase, 'complete');
    assert.equal(await readFile(join(repo, 'feature.txt'), 'utf8'), 'feature.txt\n');
  });

  it('observes a clean initial-break manual rebase as undelivered without changing the operation', async () => {
    const base = git(repo, 'rev-parse', 'HEAD');
    await commit(worker, 'feature.txt');
    const source = git(worker, 'rev-parse', 'HEAD');
    await commit(repo, 'leader.txt');
    await completeTask();
    const editor = join(repo, '.git', 'initial-break.cjs');
    await writeFile(editor, 'const fs=require("node:fs");const p=process.argv[2];fs.writeFileSync(p,"break\\n"+fs.readFileSync(p,"utf8"));');
    execFileSync('git', ['rebase', '-i', '--onto', git(repo, 'rev-parse', 'HEAD'), base], {
      cwd: worker, env: { ...process.env, GIT_SEQUENCE_EDITOR: `${process.execPath} ${editor}` }, stdio: 'pipe',
    });
    const metadataPath = git(worker, 'rev-parse', '--git-path', 'rebase-merge');
    assert.equal(await readFile(join(metadataPath, 'orig-head'), 'utf8'), `${source}\n`);
    assert.match(await readFile(join(metadataPath, 'git-rebase-todo'), 'utf8'), new RegExp(`pick ${source.slice(0, 7)}`));
    assert.throws(() => git(repo, 'merge-base', '--is-ancestor', source, 'HEAD'));
    const head = git(worker, 'rev-parse', 'HEAD');
    git(repo, 'merge-base', '--is-ancestor', head, 'HEAD');
    assert.equal(git(worker, 'status', '--porcelain', '--untracked-files=all'), '');
    const snapshotBefore = await readMonitorSnapshot(team, repo);
    assert.deepEqual(snapshotBefore?.integrationByWorker ?? {}, {});
    const metadata = await rebaseMetadata(metadataPath);
    const phasePath = join(repo, '.omx/state/team', team, 'phase.json');
    const phaseBefore = await readFile(phasePath, 'utf8');
    const rootBefore = await rootState();
    const readOnly = await monitorTeam(team, repo, { readOnly: true });
    assert.notEqual(readOnly?.phase, 'complete');
    assert.deepEqual(await readMonitorSnapshot(team, repo), snapshotBefore);
    assert.equal(await readFile(phasePath, 'utf8'), phaseBefore);
    assert.deepEqual(await rootState(), rootBefore);
    assert.deepEqual(await rebaseMetadata(metadataPath), metadata);
    assert.notEqual((await monitorTeam(team, repo))?.phase, 'complete');
    assert.equal(git(worker, 'rev-parse', 'HEAD'), head);
    assert.deepEqual(await rebaseMetadata(metadataPath), metadata);
    assert.match((await readMonitorSnapshot(team, repo))!.integrationByWorker!['worker-1'].rebase_error!, /Finish or abort it manually/);
  });

  for (const rootOwner of ['matching', 'already-reopened', 'unrelated', 'epoch-fenced', 'stopped'] as const) {
    it(`reconciles rewritten delivery debt only for an ordinary completed ${rootOwner} root`, async () => {
      await commit(worker, 'feature.txt');
      const verifiedHead = git(worker, 'rev-parse', 'HEAD');
      await commit(repo, 'leader.txt');
      const beforeDelivery = git(repo, 'rev-parse', 'HEAD');
      await completeTask();
      assert.equal((await monitorTeam(team, repo))?.phase, 'complete');
      const sealed = await rootState();
      assert.equal(sealed.active, false);
      assert.equal(sealed.current_phase, 'complete');
      assert.ok(sealed.completed_at);
      assert.notEqual(git(worker, 'rev-parse', 'HEAD'), verifiedHead, 'initial diverged delivery cross-rebased the source');
      if (rootOwner === 'unrelated') {
        await writeFile(join(repo, '.omx/state/team-state.json'), JSON.stringify({ ...sealed, team_name: 'another-team' }));
      }
      if (rootOwner === 'stopped') {
        await writeFile(join(repo, '.omx/state/team-state.json'), JSON.stringify({ ...sealed, current_phase: 'cancelled' }));
      }
      if (rootOwner === 'epoch-fenced' || rootOwner === 'already-reopened' || rootOwner === 'stopped') {
        const phasePath = join(repo, '.omx/state/team', team, 'phase.json');
        const phase = JSON.parse(await readFile(phasePath, 'utf8'));
        await writeFile(phasePath, JSON.stringify(rootOwner === 'epoch-fenced' || rootOwner === 'stopped'
          ? { ...phase, current_phase: rootOwner === 'stopped' ? 'cancelled' : 'complete', terminal_epoch: new Date().toISOString(), terminal_reason: 'forced_shutdown' }
          : { ...phase, current_phase: 'team-verify' }));
      }
      const rootBefore = await readFile(join(repo, '.omx/state/team-state.json'), 'utf8');
      git(repo, 'reset', '--hard', beforeDelivery);
      await commit(repo, 'independent.txt');
      const lock = git(worker, 'rev-parse', '--git-path', 'index.lock');
      await writeFile(lock, 'hold cross-rebase after invalidation');
      try {
        const readOnly = await monitorTeam(team, repo, { readOnly: true });
        if (rootOwner !== 'epoch-fenced') assert.notEqual(readOnly?.phase, 'complete');
        assert.equal(await readFile(join(repo, '.omx/state/team-state.json'), 'utf8'), rootBefore);
        const snapshot = await monitorTeam(team, repo);
        if (rootOwner === 'epoch-fenced') assert.equal(snapshot?.phase, 'complete');
        else if (rootOwner === 'stopped') assert.equal(snapshot?.phase, 'cancelled');
        else assert.notEqual(snapshot?.phase, 'complete');
        if (rootOwner === 'matching' || rootOwner === 'already-reopened') {
          const reopened = await rootState();
          assert.equal(reopened.active, true);
          assert.equal(reopened.current_phase, snapshot?.phase);
          assert.equal(reopened.completed_at, undefined);
          assert.equal(reopened.team_name, team);
        } else {
          assert.equal(await readFile(join(repo, '.omx/state/team-state.json'), 'utf8'), rootBefore);
        }
      } finally {
        await rm(lock, { force: true });
      }
    });
  }

  it('refreshes the source/receipt pair when externally contained follow-up output replaces an older delivery', async () => {
    await commit(worker, 'feature.txt');
    await commit(repo, 'leader.txt');
    await completeTask();
    const followup = await createTask(team, { subject: 'follow-up output', description: 'Keep delivery active', status: 'pending' }, repo);
    await monitorTeam(team, repo);
    const receipt = (await readMonitorSnapshot(team, repo))!.integrationByWorker!['worker-1'].delivery_leader_commit!;
    await commit(worker, 'followup.txt');
    const followupHead = git(worker, 'rev-parse', 'HEAD');
    await completeTask(followup.id);
    const sentinel = await createTask(team, { subject: 'final research check', description: 'Keep the team active', status: 'pending' }, repo);
    git(repo, 'merge', '--ff-only', followupHead);
    await monitorTeam(team, repo);
    const contained = (await readMonitorSnapshot(team, repo))!.integrationByWorker!['worker-1'];
    git(repo, 'reset', '--hard', receipt);
    await commit(repo, 'independent.txt');
    git(repo, 'merge-base', '--is-ancestor', receipt, 'HEAD');
    await assert.rejects(readFile(join(repo, 'followup.txt')), { code: 'ENOENT' });
    await completeTask(sentinel.id, false);
    assert.notEqual((await monitorTeam(team, repo, { readOnly: true }))?.phase, 'complete');
    assert.equal((await rootState()).active, true);
    assert.equal(contained.last_integrated_head, followupHead);
    assert.equal(contained.delivery_leader_commit, followupHead);
    const writable = await monitorTeam(team, repo);
    if (writable?.phase === 'complete') assert.equal(await readFile(join(repo, 'followup.txt'), 'utf8'), 'followup.txt\n');
    else assert.equal((await rootState()).active, true);
  });

  for (const readOnly of [true, false]) {
    it(`vetoes configured-hidden untracked output on ${readOnly ? 'read-only' : 'normal'} monitoring`, async () => {
      await commit(worker, 'feature.txt');
      await completeTask();
      const sentinel = await createTask(team, { subject: 'final check', description: 'Keep the team active', status: 'pending' }, repo);
      await monitorTeam(team, repo);
      await completeTask(sentinel.id, false);
      git(worker, 'config', 'status.showUntrackedFiles', 'no');
      const head = git(worker, 'rev-parse', 'HEAD');
      await writeFile(join(worker, 'hidden.txt'), 'unverified hidden output');
      assert.equal(git(worker, 'status', '--porcelain'), '');
      assert.notEqual((await monitorTeam(team, repo, { readOnly }))?.phase, 'complete');
      assert.equal(git(worker, 'rev-parse', 'HEAD'), head);
      assert.equal((await rootState()).active, true);
      await assert.rejects(readFile(join(repo, 'hidden.txt')), { code: 'ENOENT' });
    });
  }

  for (const readOnly of [true, false]) {
    it(`vetoes configured-hidden submodule dirt on ${readOnly ? 'read-only' : 'normal'} monitoring`, async () => {
      const submodule = await mkdtemp(join(tmpdir(), 'omx-delivery-submodule-'));
      try {
        git(submodule, 'init');
        git(submodule, 'config', 'user.email', 'test@example.com');
        git(submodule, 'config', 'user.name', 'Test');
        await commit(submodule, 'nested.txt');
        git(worker, '-c', 'protocol.file.allow=always', 'submodule', 'add', submodule, 'nested');
        git(worker, 'commit', '-am', 'add submodule');
        await completeTask();
        const sentinel = await createTask(team, { subject: 'final check', description: 'Keep the team active', status: 'pending' }, repo);
        await monitorTeam(team, repo);
        await completeTask(sentinel.id, false);
        git(worker, 'config', 'submodule.nested.ignore', 'all');
        const head = git(worker, 'rev-parse', 'HEAD');
        await writeFile(join(worker, 'nested/unverified.txt'), 'unverified nested output');
        assert.equal(git(worker, 'status', '--porcelain'), '');
        assert.notEqual((await monitorTeam(team, repo, { readOnly }))?.phase, 'complete');
        assert.equal(git(worker, 'rev-parse', 'HEAD'), head);
        assert.equal((await rootState()).active, true);
        assert.equal(await readFile(join(worker, 'nested/unverified.txt'), 'utf8'), 'unverified nested output');
      } finally {
        await rm(submodule, { recursive: true, force: true });
      }
    });
  }

  it('does not alias a clean late commit onto the earlier delivery receipt after cross-rebase', async () => {
    await commit(worker, 'feature.txt');
    const deliveredSource = git(worker, 'rev-parse', 'HEAD');
    await commit(repo, 'leader.txt');
    await completeTask();
    const realGit = execFileSync('which', ['git'], { encoding: 'utf8' }).trim();
    const bin = await mkdtemp(join(tmpdir(), 'omx-delivery-git-shim-'));
    const previousPath = process.env.PATH;
    const injected = join(bin, 'injected');
    try {
      await writeFile(join(bin, 'git'), `#!${process.execPath}
const fs = require('node:fs');
const { spawnSync } = require('node:child_process');
const args = process.argv.slice(2);
function git(args) {
  const result = spawnSync(${JSON.stringify(realGit)}, args, { stdio: 'inherit' });
  if (result.status !== 0) process.exit(result.status ?? 1);
}
if (process.cwd() === fs.realpathSync(${JSON.stringify(worker)}) && args[0] === 'rebase' && args[1] !== '--abort' && !fs.existsSync(${JSON.stringify(injected)})) {
  fs.writeFileSync(${JSON.stringify(join(worker, 'late.txt'))}, 'late unpublished output\\n');
  git(['add', 'late.txt']);
  git(['commit', '-m', 'late clean commit before actual rebase']);
  fs.writeFileSync(${JSON.stringify(injected)}, 'injected');
}
git(args);
`, { mode: 0o755 });
      process.env.PATH = `${bin}:${previousPath}`;
      const snapshot = await monitorTeam(team, repo);
      assert.equal(existsSync(injected), true);
      assert.notEqual(snapshot?.phase, 'complete');
      const delivery = (await readMonitorSnapshot(team, repo))!.integrationByWorker!['worker-1'];
      assert.equal(delivery.last_integrated_head, deliveredSource);
      assert.notEqual(git(worker, 'rev-parse', 'HEAD'), deliveredSource);
      assert.equal(git(worker, 'status', '--porcelain', '--untracked-files=all'), '');
      assert.equal(await readFile(join(worker, 'late.txt'), 'utf8'), 'late unpublished output\n');
      await assert.rejects(readFile(join(repo, 'late.txt')), { code: 'ENOENT' });
      assert.notEqual((await monitorTeam(team, repo, { readOnly: true }))?.phase, 'complete');
      assert.equal((await rootState()).active, true);
    } finally {
      if (previousPath === undefined) delete process.env.PATH;
      else process.env.PATH = previousPath;
      await rm(bin, { recursive: true, force: true });
    }
  });

  for (const observeRebase of [false, true]) {
    const name = observeRebase
      ? 'keeps a completed cross-rebase across concurrent rebase diagnostics'
      : 'vetoes terminal success on cross-rebase index.lock failure and retries on a quiet second poll';
    it(name, { timeout: 15_000 }, async (t) => {
      await commit(worker, 'feature.txt');
      const sourceHead = git(worker, 'rev-parse', 'HEAD');
      await commit(repo, 'leader.txt');
      await completeTask();
      const lock = git(worker, 'rev-parse', '--git-path', 'index.lock');
      await writeFile(lock, 'held by regression test');
      const first = await monitorTeam(team, repo);
      assert.equal(first?.phase, 'team-fix');
      const failed = (await readMonitorSnapshot(team, repo))!.integrationByWorker!['worker-1'];
      assert.equal(failed.status, 'rebase_conflict');
      assert.ok(failed.pending_rebase_leader_head);
      assert.match(failed.rebase_error!, /index.lock/);
      assert.equal((await rootState()).active, true);
      assert.equal((await monitorTeam(team, repo, { readOnly: true }))?.phase, 'team-fix');
      const leaderHead = git(repo, 'rev-parse', 'HEAD');
      await rm(lock);

      if (observeRebase) {
        const retry = pauseMonitorsAtEvents(t).start('worker_cross_rebase_applied');
        try {
          await retry.reached;
          assert.equal(git(worker, 'rev-parse', 'HEAD'), leaderHead);
          assert.notEqual(leaderHead, sourceHead);
          assert.throws(() => git(worker, 'rebase', '--exec', 'false', 'HEAD^'), { status: 1 });
          const metadataPath = git(worker, 'rev-parse', '--git-path', 'rebase-merge');
          const metadata = await rebaseMetadata(metadataPath);
          assert.equal((await monitorTeam(team, repo))?.phase, 'team-fix');
          const observed = (await readMonitorSnapshot(team, repo))!.integrationByWorker!['worker-1'];
          assert.match(observed.rebase_error!, /Finish or abort it manually/);
          assert.deepEqual({ ...observed, rebase_error: failed.rebase_error }, failed);
          assert.deepEqual(await rebaseMetadata(metadataPath), metadata);
          git(worker, 'rebase', '--abort');
          assert.equal(git(worker, 'rev-parse', 'HEAD'), leaderHead);
        } finally {
          retry.resume();
          await retry.delayed;
        }
      }

      assert.equal((await monitorTeam(team, repo))?.phase, 'complete');
      assert.equal(git(repo, 'rev-parse', 'HEAD'), leaderHead, 'retry does not require fresh leader advancement');
      const resolved = (await readMonitorSnapshot(team, repo))!.integrationByWorker!['worker-1'];
      assert.equal(resolved.pending_rebase_leader_head, undefined);
      assert.equal(resolved.rebase_error, undefined);
      assert.equal(resolved.last_rebased_leader_head, leaderHead);
      assert.equal(resolved.last_integrated_head, sourceHead);
      assert.equal(resolved.delivery_leader_commit, leaderHead);
      assert.equal((await rootState()).active, false);
    });
  }

  for (const lateChange of ['committed', 'hidden-untracked'] as const) {
    it(`does not cross-rebase ${lateChange} undelivered work on a pending retry with a live receipt`, async () => {
      await commit(worker, 'feature.txt');
      await commit(repo, 'leader.txt');
      await completeTask();
      const lock = git(worker, 'rev-parse', '--git-path', 'index.lock');
      await writeFile(lock, 'held by regression test');
      assert.equal((await monitorTeam(team, repo))?.phase, 'team-fix');
      await rm(lock);
      const pending = (await readMonitorSnapshot(team, repo))!.integrationByWorker!['worker-1'];
      git(worker, 'config', 'status.showUntrackedFiles', 'no');
      await writeFile(join(worker, 'unpublished.txt'), 'unverified output');
      if (lateChange === 'committed') {
        git(worker, 'add', 'unpublished.txt');
        git(worker, 'commit', '-m', 'unverified follow-up');
      }
      const head = git(worker, 'rev-parse', 'HEAD');
      assert.equal((await monitorTeam(team, repo))?.phase, 'team-fix');
      assert.equal(git(worker, 'rev-parse', 'HEAD'), head);
      assert.equal((await readMonitorSnapshot(team, repo))!.integrationByWorker!['worker-1'].pending_rebase_leader_head, pending.pending_rebase_leader_head);
      assert.equal(await readFile(join(worker, 'unpublished.txt'), 'utf8'), 'unverified output');
      await assert.rejects(readFile(join(repo, 'unpublished.txt')), { code: 'ENOENT' });
      assert.equal((await rootState()).active, true);
    });
  }

  for (const unfinishedRebase of [false, true]) {
    it(`redelivers lost pending-rebase receipts on a quiet poll${unfinishedRebase ? ' only after operator cleanup of an unfinished rebase' : ''}`, async () => {
      await commit(worker, 'feature.txt');
      const sourceHead = git(worker, 'rev-parse', 'HEAD');
      await commit(repo, 'leader.txt');
      const beforeDelivery = git(repo, 'rev-parse', 'HEAD');
      await completeTask();
      const lock = git(worker, 'rev-parse', '--git-path', 'index.lock');
      await writeFile(lock, 'held by regression test');
      assert.equal((await monitorTeam(team, repo))?.phase, 'team-fix');
      const failed = (await readMonitorSnapshot(team, repo))!.integrationByWorker!['worker-1'];
      assert.equal(failed.last_integrated_head, sourceHead);
      assert.ok(failed.pending_rebase_leader_head);
      assert.match(failed.rebase_error!, /index.lock/);
      await rm(lock);
      let unfinishedHead: string | undefined;
      let unfinishedMetadata: string | undefined;
      let unfinishedMetadataBefore: string[][] | undefined;
      if (unfinishedRebase) {
        // Identical orig-head/onto can be manually recreated; they do not prove operation ownership.
        assert.throws(() => git(worker, 'rebase', '--reapply-cherry-picks', '--empty=keep', '--exec', 'false', failed.pending_rebase_leader_head!));
        unfinishedHead = git(worker, 'rev-parse', 'HEAD');
        unfinishedMetadata = git(worker, 'rev-parse', '--git-path', 'rebase-merge');
        unfinishedMetadataBefore = await rebaseMetadata(unfinishedMetadata);
        assert.notEqual(unfinishedHead, sourceHead);
        await writeFile(join(worker, 'manual-resolution.txt'), 'preserve this manual work');
      }
      git(repo, 'reset', '--hard', beforeDelivery);
      await assert.rejects(readFile(join(repo, 'feature.txt')), { code: 'ENOENT' });
      assert.equal((await monitorTeam(team, repo, { readOnly: true }))?.phase, 'team-fix');
      if (unfinishedRebase) {
        for (let poll = 0; poll < 2; poll++) {
          assert.equal((await monitorTeam(team, repo))?.phase, 'team-fix');
          assert.equal(git(worker, 'rev-parse', 'HEAD'), unfinishedHead);
          assert.deepEqual(await rebaseMetadata(unfinishedMetadata!), unfinishedMetadataBefore);
          assert.equal(await readFile(join(worker, 'manual-resolution.txt'), 'utf8'), 'preserve this manual work');
          assert.equal(git(repo, 'rev-parse', 'HEAD'), beforeDelivery);
          assert.match((await readMonitorSnapshot(team, repo))!.integrationByWorker!['worker-1'].rebase_error!, /Finish or abort it manually/);
        }
        // Only the operator may discard this operation; clean, metadata-free recovery can then resume.
        git(worker, 'rebase', '--abort');
        await rm(join(worker, 'manual-resolution.txt'));
      }
      assert.equal((await monitorTeam(team, repo))?.phase, 'complete');
      assert.equal(await readFile(join(repo, 'feature.txt'), 'utf8'), 'feature.txt\n');
      const resolved = (await readMonitorSnapshot(team, repo))!.integrationByWorker!['worker-1'];
      assert.equal(resolved.pending_rebase_leader_head, undefined);
      assert.equal(resolved.rebase_error, undefined);
      assert.equal(resolved.last_integrated_head, sourceHead);
      assert.equal(resolved.delivery_leader_commit, git(repo, 'rev-parse', 'HEAD'));
      assert.equal(git(worker, 'status', '--porcelain'), '');
      assert.equal((await rootState()).active, false);
    });
  }

  it('preserves an unrelated conflicting manual rebase and staged resolution while the old receipt remains live', async () => {
    const base = git(repo, 'rev-parse', 'HEAD');
    await commit(worker, 'feature.txt');
    await commit(repo, 'leader.txt');
    await completeTask();
    const lock = git(worker, 'rev-parse', '--git-path', 'index.lock');
    await writeFile(lock, 'held by regression test');
    assert.equal((await monitorTeam(team, repo))?.phase, 'team-fix');
    await rm(lock);
    const pending = (await readMonitorSnapshot(team, repo))!.integrationByWorker!['worker-1'];
    git(repo, 'merge-base', '--is-ancestor', pending.delivery_leader_commit!, 'HEAD');
    git(worker, 'checkout', '-b', 'manual-target', base);
    await writeFile(join(worker, 'README.md'), 'unrelated target\n');
    git(worker, 'commit', '-am', 'manual target');
    git(worker, 'checkout', 'worker-delivery');
    await writeFile(join(worker, 'README.md'), 'unrelated source\n');
    git(worker, 'commit', '-am', 'manual source');
    assert.throws(() => git(worker, 'rebase', 'manual-target'));
    await writeFile(join(worker, 'README.md'), 'operator conflict resolution\n');
    git(worker, 'add', 'README.md');
    const metadataPath = git(worker, 'rev-parse', '--git-path', 'rebase-merge');
    const metadata = await rebaseMetadata(metadataPath);
    const head = git(worker, 'rev-parse', 'HEAD');
    const index = git(worker, 'diff', '--cached');
    for (let poll = 0; poll < 2; poll++) {
      const snapshot = await monitorTeam(team, repo);
      assert.deepEqual(await rebaseMetadata(metadataPath), metadata);
      assert.equal(snapshot?.phase, 'team-fix');
      assert.equal(git(worker, 'rev-parse', 'HEAD'), head);
      assert.equal(git(worker, 'diff', '--cached'), index);
      assert.equal(await readFile(join(worker, 'README.md'), 'utf8'), 'operator conflict resolution\n');
      assert.equal((await rootState()).active, true);
      const preserved = (await readMonitorSnapshot(team, repo))!.integrationByWorker!['worker-1'];
      assert.equal(preserved.pending_rebase_leader_head, pending.pending_rebase_leader_head);
      assert.equal(preserved.delivery_leader_commit, pending.delivery_leader_commit);
      assert.match(preserved.rebase_error!, /Finish or abort it manually/);
    }
  });

  it('keeps lost-receipt pending state sticky while the worker is active or dirty, without checkpointing', async () => {
    await commit(worker, 'feature.txt');
    const sourceHead = git(worker, 'rev-parse', 'HEAD');
    await commit(repo, 'leader.txt');
    const beforeDelivery = git(repo, 'rev-parse', 'HEAD');
    await completeTask();
    const lock = git(worker, 'rev-parse', '--git-path', 'index.lock');
    await writeFile(lock, 'held by regression test');
    assert.equal((await monitorTeam(team, repo))?.phase, 'team-fix');
    await rm(lock);
    git(repo, 'reset', '--hard', beforeDelivery);
    await writeWorkerStatus(team, 'worker-1', { state: 'working', updated_at: new Date().toISOString() }, repo);
    assert.equal((await monitorTeam(team, repo))?.phase, 'team-fix');
    assert.equal(git(repo, 'rev-parse', 'HEAD'), beforeDelivery);
    await writeWorkerStatus(team, 'worker-1', { state: 'done', updated_at: new Date().toISOString() }, repo);
    await writeFile(join(worker, 'unverified.txt'), 'do not publish');
    git(worker, 'config', 'status.showUntrackedFiles', 'no');
    for (let poll = 0; poll < 2; poll++) {
      assert.equal((await monitorTeam(team, repo))?.phase, 'team-fix');
      assert.equal(git(worker, 'rev-parse', 'HEAD'), sourceHead);
      assert.equal(git(repo, 'rev-parse', 'HEAD'), beforeDelivery);
      assert.ok((await readMonitorSnapshot(team, repo))!.integrationByWorker!['worker-1'].pending_rebase_leader_head);
    }
    await rm(join(worker, 'unverified.txt'));
    assert.equal((await monitorTeam(team, repo))?.phase, 'complete');
    await assert.rejects(readFile(join(repo, 'unverified.txt')), { code: 'ENOENT' });
    assert.equal(await readFile(join(repo, 'feature.txt'), 'utf8'), 'feature.txt\n');
  });

  it('allows genuinely no-change research worktrees to complete', async () => {
    await completeTask('1', false);
    assert.equal((await monitorTeam(team, repo, { readOnly: true }))?.phase, 'complete');
  });

  it('preserves a diverged merge-commit integration failure through rebase and never seals root success', async () => {
    await commit(worker, 'feature.txt');
    git(worker, 'checkout', '-b', 'worker-side');
    await commit(worker, 'side.txt');
    git(worker, 'checkout', 'worker-delivery');
    await commit(worker, 'other.txt');
    git(worker, 'merge', '--no-ff', '-m', 'worker merge commit', 'worker-side');
    await commit(repo, 'leader.txt');
    await completeTask();
    const snapshot = await monitorTeam(team, repo);
    assert.equal(snapshot?.phase, 'team-fix');
    const persisted = (await readMonitorSnapshot(team, repo))!;
    assert.equal(persisted.integrationByWorker?.['worker-1']?.status, 'cherry_pick_conflict');
    assert.equal((await rootState()).active, true);
    const phasePath = join(repo, '.omx/state/team', team, 'phase.json');
    const beforePhase = await readFile(phasePath, 'utf8');
    const beforeSnapshot = JSON.stringify(persisted);
    assert.equal((await monitorTeam(team, repo, { readOnly: true }))?.phase, 'team-fix');
    assert.equal(await readFile(phasePath, 'utf8'), beforePhase);
    assert.equal(JSON.stringify(await readMonitorSnapshot(team, repo)), beforeSnapshot);
    assert.equal((await rootState()).active, true);
  });

  it('persisted integration_failed vetoes read-only success even when worker head is contained', async () => {
    await commit(worker, 'feature.txt');
    await completeTask();
    const sentinel = await createTask(team, {
      subject: 'final research check', description: 'Keep the team active before the persisted failure',
      status: 'pending', requires_code_change: false,
    }, repo);
    assert.notEqual((await monitorTeam(team, repo))?.phase, 'complete');
    assert.equal((await rootState()).active, true);
    git(repo, 'merge-base', '--is-ancestor', git(worker, 'rev-parse', 'HEAD'), 'HEAD');
    const persisted = (await readMonitorSnapshot(team, repo))!;
    persisted.integrationByWorker!['worker-1'].status = 'integration_failed';
    await writeMonitorSnapshot(team, persisted, repo);
    await completeTask(sentinel.id, false);
    const result = await monitorTeam(team, repo, { readOnly: true });
    assert.equal(result?.phase, 'team-fix');
    assert.equal((await rootState()).active, true);
    assert.equal((await readMonitorSnapshot(team, repo))?.integrationByWorker?.['worker-1']?.status, 'integration_failed');
  });
});
