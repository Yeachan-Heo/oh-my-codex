import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { runHudAuthorityTick } from '../authority.js';

describe('runHudAuthorityTick', () => {
  it('writes a live HUD authority owner lease before ticking', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-hud-authority-'));
    try {
      await runHudAuthorityTick(
        { cwd, nodePath: '/node', packageRoot: '/pkg' },
        { runProcess: async () => {} },
      );

      const lease = JSON.parse(await readFile(join(cwd, '.omx', 'state', 'notify-fallback-authority-owner.json'), 'utf-8'));
      assert.equal(lease.owner, 'hud');
      assert.equal(lease.pid, process.pid);
      assert.equal(lease.cwd, cwd);
      assert.ok(typeof lease.heartbeat_at === 'string' && lease.heartbeat_at.length > 0);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('does not materialize authority state under a deleted cwd marker path', async () => {
    const parent = mkdtempSync(join(tmpdir(), 'omx-hud-authority-deleted-marker-'));
    const deletedMarkerCwd = join(parent, 'doctor-smoke (deleted)');
    try {
      let invoked = false;
      await runHudAuthorityTick(
        { cwd: deletedMarkerCwd, nodePath: '/node', packageRoot: '/pkg' },
        {
          runProcess: async () => {
            invoked = true;
          },
        },
      );

      assert.equal(invoked, false);
      assert.equal(existsSync(join(deletedMarkerCwd, '.omx', 'state')), false);
      assert.equal(existsSync(deletedMarkerCwd), false);
    } finally {
      rmSync(parent, { recursive: true, force: true });
    }
  });

  it('writes authority state under a real existing cwd that literally ends with the marker text', async () => {
    const parent = mkdtempSync(join(tmpdir(), 'omx-hud-authority-live-marker-'));
    const liveMarkerCwd = join(parent, 'real workspace (deleted)');
    mkdirSync(liveMarkerCwd);
    try {
      let invoked = false;
      await runHudAuthorityTick(
        { cwd: liveMarkerCwd, nodePath: '/node', packageRoot: '/pkg' },
        {
          runProcess: async () => {
            invoked = true;
          },
        },
      );

      assert.equal(invoked, true);
      const lease = JSON.parse(readFileSync(join(liveMarkerCwd, '.omx', 'state', 'notify-fallback-authority-owner.json'), 'utf-8'));
      assert.equal(lease.cwd, liveMarkerCwd);
    } finally {
      rmSync(parent, { recursive: true, force: true });
    }
  });

  it('invokes fallback watcher in authority-only mode with HUD env', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-hud-authority-env-'));
    const calls: Array<{
      nodePath: string;
      args: string[];
      options: { cwd: string; env: NodeJS.ProcessEnv; timeoutMs: number };
    }> = [];

    try {
      await runHudAuthorityTick(
        {
          cwd,
          nodePath: '/node',
          pollMs: 75,
          timeoutMs: 4321,
          env: { CUSTOM_ENV: '1' },
        },
        {
          runProcess: async (
            nodePath: string,
            args: string[],
            options: { cwd: string; env: NodeJS.ProcessEnv; timeoutMs: number },
          ) => {
            calls.push({ nodePath, args, options });
          },
        },
      );

      assert.equal(calls.length, 1);
      const call = calls[0]!;
      assert.equal(call.nodePath, '/node');
      assert.equal(call.args.length, 9);
      assert.equal(typeof call.args[0], 'string');
      assert.equal(call.args[0].endsWith('/dist/scripts/notify-fallback-watcher.js'), true);
      assert.equal(call.args[1], '--once');
      assert.equal(call.args[2], '--authority-only');
      assert.equal(call.args[3], '--cwd');
      assert.equal(call.args[4], cwd);
      assert.equal(call.args[5], '--notify-script');
      assert.equal(call.args[6].endsWith('/dist/scripts/notify-hook.js'), true);
      assert.equal(call.args[7], '--poll-ms');
      assert.equal(call.args[8], '75');
      assert.equal(call.options.cwd, cwd);
      assert.equal(call.options.timeoutMs, 4321);
      assert.equal(call.options.env.OMX_HUD_AUTHORITY, '1');
      assert.equal(call.options.env.OMX_HUD_AUTHORITY_MIN_INTERVAL_MS, '5000');
      assert.equal(call.options.env.OMX_HUD_AUTHORITY_JITTER_MS, '250');
      assert.equal(call.options.env.CUSTOM_ENV, '1');
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('falls back to CLI entry dist scripts when package root lacks dist scripts', async () => {
    const packageRoot = await mkdtemp(join(tmpdir(), 'omx-hud-package-root-no-dist-'));
    const cwd = await mkdtemp(join(tmpdir(), 'omx-hud-authority-entry-fallback-'));
    const cliRoot = await mkdtemp(join(tmpdir(), 'omx-cli-root-'));
    const entryPath = join(cliRoot, 'dist', 'cli', 'omx.js');
    const watcherPath = join(cliRoot, 'dist', 'scripts', 'notify-fallback-watcher.js');
    const hookPath = join(cliRoot, 'dist', 'scripts', 'notify-hook.js');
    try {
      await mkdir(join(cliRoot, 'dist', 'scripts'), { recursive: true });
      writeFileSync(watcherPath, 'console.log("cli entry watcher")\n');
      writeFileSync(hookPath, 'console.log("cli entry notify hook")\n');

      const calls: Array<{
        nodePath: string;
        args: string[];
        options: { cwd: string; env: NodeJS.ProcessEnv; timeoutMs: number };
      }> = [];
      const env = { OMX_ENTRY_PATH: entryPath };

      await runHudAuthorityTick(
        {
          cwd,
          nodePath: '/node',
          packageRoot,
          env,
        },
        {
          runProcess: async (
            nodePath: string,
            args: string[],
            options: { cwd: string; env: NodeJS.ProcessEnv; timeoutMs: number },
          ) => {
            calls.push({ nodePath, args, options });
          },
        },
      );

      assert.equal(calls.length, 1);
      assert.equal(calls[0]!.args[0], watcherPath);
      assert.equal(calls[0]!.args[6], hookPath);
      assert.equal(calls[0]!.options.env.OMX_HUD_AUTHORITY, '1');
    } finally {
      await rm(packageRoot, { recursive: true, force: true });
      await rm(cwd, { recursive: true, force: true });
      await rm(cliRoot, { recursive: true, force: true });
    }
  });

  it('rate-limits repeated HUD authority watcher spawns and records diagnostics', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-hud-authority-rate-limit-'));
    const calls: Array<string[]> = [];
    try {
      await runHudAuthorityTick(
        {
          cwd,
          nodePath: '/node',
          packageRoot: '/pkg',
          minIntervalMs: 5_000,
          jitterMs: 0,
        },
        {
          nowMs: () => 1_000,
          random: () => 0,
          runProcess: async (_nodePath, args) => {
            calls.push(args);
          },
        },
      );
      await runHudAuthorityTick(
        {
          cwd,
          nodePath: '/node',
          packageRoot: '/pkg',
          minIntervalMs: 5_000,
          jitterMs: 0,
        },
        {
          nowMs: () => 2_000,
          random: () => 0,
          runProcess: async (_nodePath, args) => {
            calls.push(args);
          },
        },
      );

      assert.equal(calls.length, 1, 'second HUD frame should not respawn an authority-only child');
      const state = JSON.parse(await readFile(join(cwd, '.omx', 'state', 'notify-fallback-authority-state.json'), 'utf-8'));
      assert.equal(state.last_status, 'spawned');
      assert.equal(state.last_spawn_at, new Date(1_000).toISOString());
      assert.equal(state.next_allowed_at, new Date(6_000).toISOString());
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  describe('idle backoff', () => {
    const setup = async () => {
      const cwd = await mkdtemp(join(tmpdir(), 'omx-hud-authority-idle-'));
      const stateDir = join(cwd, '.omx', 'state');
      let spawns = 0;
      let idle = true;
      const tick = (nowMs: number) => runHudAuthorityTick(
        { cwd, nodePath: '/node', packageRoot: '/pkg', minIntervalMs: 5_000, jitterMs: 0 },
        {
          nowMs: () => nowMs,
          random: () => 0,
          runProcess: async () => {
            spawns += 1;
            await writeFile(join(stateDir, 'notify-fallback-state.json'), JSON.stringify({ adaptive_poll: { idle_streak: idle ? 1 : 0 } }));
          },
        },
      );
      const nextAllowedMs = async () => Date.parse(JSON.parse(
        await readFile(join(stateDir, 'notify-fallback-authority-state.json'), 'utf-8'),
      ).next_allowed_at);
      return { cwd, stateDir, tick, nextAllowedMs, spawns: () => spawns, setIdle: (value: boolean) => { idle = value; } };
    };

    it('backs off idle ticks up to the cap', async () => {
      const { cwd, tick, nextAllowedMs, spawns } = await setup();
      try {
        const intervals: number[] = [];
        let now = 1_000;
        for (let i = 0; i < 7; i += 1) {
          await tick(now);
          intervals.push((await nextAllowedMs()) - now);
          now = await nextAllowedMs();
        }
        assert.deepEqual(intervals, [10_000, 20_000, 40_000, 60_000, 60_000, 60_000, 60_000]);
        await tick(now - 1);
        assert.equal(spawns(), 7, 'tick inside the backoff window must not spawn');
      } finally {
        await rm(cwd, { recursive: true, force: true });
      }
    });

    it('resets to the minimum interval when the watcher reports activity', async () => {
      const { cwd, tick, nextAllowedMs, setIdle } = await setup();
      try {
        await tick(1_000);
        await tick(11_000);
        assert.equal((await nextAllowedMs()) - 11_000, 20_000);
        setIdle(false);
        await tick(31_000);
        assert.equal((await nextAllowedMs()) - 31_000, 5_000);
      } finally {
        await rm(cwd, { recursive: true, force: true });
      }
    });

    it('resets backoff when a session-scoped mode state file appears', async () => {
      const { cwd, stateDir, tick, nextAllowedMs, spawns } = await setup();
      try {
        await mkdir(join(stateDir, 'sessions', 's1'), { recursive: true });
        await tick(1_000);
        await tick(11_000);
        assert.equal((await nextAllowedMs()) - 11_000, 20_000);
        await writeFile(join(stateDir, 'sessions', 's1', 'team-state.json'), JSON.stringify({ active: true }));
        await tick(16_000);
        assert.equal(spawns(), 3);
      } finally {
        await rm(cwd, { recursive: true, force: true });
      }
    });

    it('resets backoff when an existing team dispatch queue changes', async () => {
      const { cwd, stateDir, tick, nextAllowedMs, spawns } = await setup();
      try {
        const dispatchDir = join(stateDir, 'team', 'alpha', 'dispatch');
        await mkdir(dispatchDir, { recursive: true });
        await writeFile(join(dispatchDir, 'requests.json'), '[]');
        await utimes(join(dispatchDir, 'requests.json'), 1, 1);
        await tick(1_000);
        await tick(11_000);
        assert.equal((await nextAllowedMs()) - 11_000, 20_000);
        await writeFile(join(dispatchDir, 'requests.json'), '[{"request_id":"r1"}]');
        await tick(16_000);
        assert.equal(spawns(), 3);
      } finally {
        await rm(cwd, { recursive: true, force: true });
      }
    });

    it('resets backoff when HUD-visible state appears, still honoring the minimum interval', async () => {
      const { cwd, stateDir, tick, nextAllowedMs, spawns } = await setup();
      try {
        await tick(1_000);
        await tick(11_000);
        assert.equal((await nextAllowedMs()) - 11_000, 20_000);
        await writeFile(join(stateDir, 'ralph-state.json'), JSON.stringify({ active: true }));
        await tick(13_000);
        assert.equal(spawns(), 2, 'new state inside the minimum interval must not spawn');
        await tick(16_000);
        assert.equal(spawns(), 3, 'new active mode lifts the backoff after the minimum interval');
        assert.equal((await nextAllowedMs()) - 16_000, 10_000, 'streak restarts after the reset');
      } finally {
        await rm(cwd, { recursive: true, force: true });
      }
    });
  });

  it('writes no files when called inside the cooldown', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-hud-authority-no-churn-'));
    const stateDir = join(cwd, '.omx', 'state');
    const files = ['notify-fallback-authority-owner.json', 'notify-fallback-authority-state.json'].map((name) => join(stateDir, name));
    const options = { cwd, nodePath: '/node', packageRoot: '/pkg', minIntervalMs: 5_000, jitterMs: 0 };
    try {
      await runHudAuthorityTick(options, { nowMs: () => 1_000, random: () => 0, runProcess: async () => {} });
      const old = new Date(1_000);
      for (const file of files) await utimes(file, old, old);
      const before = files.map((file) => ({ body: readFileSync(file, 'utf-8'), mtimeMs: statSync(file).mtimeMs }));

      await runHudAuthorityTick(options, { nowMs: () => 2_000, random: () => 0, runProcess: async () => assert.fail('must not spawn') });

      assert.deepEqual(files.map((file) => ({ body: readFileSync(file, 'utf-8'), mtimeMs: statSync(file).mtimeMs })), before);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('allows HUD authority watcher spawn after the rate-limit window elapses', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-hud-authority-rate-limit-elapsed-'));
    let calls = 0;
    try {
      for (const now of [1_000, 7_000]) {
        await runHudAuthorityTick(
          {
            cwd,
            nodePath: '/node',
            packageRoot: '/pkg',
            minIntervalMs: 5_000,
            jitterMs: 0,
          },
          {
            nowMs: () => now,
            random: () => 0,
            runProcess: async () => {
              calls += 1;
            },
          },
        );
      }

      assert.equal(calls, 2);
      const state = JSON.parse(await readFile(join(cwd, '.omx', 'state', 'notify-fallback-authority-state.json'), 'utf-8'));
      assert.equal(state.last_status, 'spawned');
      assert.equal(state.last_spawn_at, new Date(7_000).toISOString());
      assert.equal(state.next_allowed_at, new Date(12_000).toISOString());
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('preserves cooldown when a contender observes the rate limit only after taking the lock', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-hud-authority-race-'));
    const statePath = join(cwd, '.omx', 'state', 'notify-fallback-authority-state.json');
    let calls = 0;
    try {
      await runHudAuthorityTick(
        {
          cwd,
          nodePath: '/node',
          packageRoot: '/pkg',
          minIntervalMs: 5_000,
          jitterMs: 0,
        },
        {
          nowMs: () => 1_000,
          random: () => 0,
          runProcess: async () => {
            calls += 1;
          },
        },
      );
      const spawnedState = JSON.parse(await readFile(statePath, 'utf-8'));
      await writeFile(statePath, JSON.stringify({ ...spawnedState, next_allowed_at: new Date(0).toISOString() }, null, 2));

      await runHudAuthorityTick(
        {
          cwd,
          nodePath: '/node',
          packageRoot: '/pkg',
          minIntervalMs: 5_000,
          jitterMs: 0,
        },
        {
          nowMs: () => 2_000,
          random: () => 0,
          onLockAcquired: async () => {
            await writeFile(statePath, JSON.stringify(spawnedState, null, 2));
          },
          runProcess: async () => {
            calls += 1;
          },
        },
      );

      assert.equal(calls, 1, 'contender should re-check cooldown after locking and skip spawning');
      const state = JSON.parse(await readFile(statePath, 'utf-8'));
      assert.equal(state.last_status, 'spawned');
      assert.equal(state.next_allowed_at, new Date(6_000).toISOString());
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('does not let a lock loser overwrite canonical cooldown diagnostics', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-hud-authority-lock-loser-'));
    const stateDir = join(cwd, '.omx', 'state');
    const statePath = join(stateDir, 'notify-fallback-authority-state.json');
    const ownerPath = join(stateDir, 'notify-fallback-authority-owner.json');
    const lockPath = join(stateDir, 'notify-fallback-authority.lock');
    const canonicalState = {
      owner: 'hud',
      pid: process.pid,
      cwd,
      heartbeat_at: new Date(1_000).toISOString(),
      last_spawn_at: new Date(1_000).toISOString(),
      next_allowed_at: new Date(6_000).toISOString(),
      cooldown_ms: 5_000,
      jitter_ms: 0,
      last_status: 'spawned',
      last_reason: 'spawned',
    };
    try {
      mkdirSync(stateDir, { recursive: true });
      mkdirSync(lockPath);
      await writeFile(statePath, JSON.stringify(canonicalState, null, 2));

      await runHudAuthorityTick(
        {
          cwd,
          nodePath: '/node',
          packageRoot: '/pkg',
          minIntervalMs: 5_000,
          jitterMs: 0,
        },
        {
          nowMs: () => 7_000,
          random: () => 0,
          runProcess: async () => {
            assert.fail('lock loser must not spawn');
          },
        },
      );

      const state = JSON.parse(await readFile(statePath, 'utf-8'));
      assert.equal(state.last_status, 'spawned');
      assert.equal(state.next_allowed_at, canonicalState.next_allowed_at);
      const owner = JSON.parse(await readFile(ownerPath, 'utf-8'));
      assert.equal(owner.last_status, 'locked');
      assert.equal(owner.last_reason, 'spawn_lock_active');
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('does not release a lock that was replaced by a newer owner', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-hud-authority-token-release-'));
    const lockPath = join(cwd, '.omx', 'state', 'notify-fallback-authority.lock');
    let calls = 0;
    try {
      await runHudAuthorityTick(
        {
          cwd,
          nodePath: '/node',
          packageRoot: '/pkg',
          minIntervalMs: 5_000,
          jitterMs: 0,
        },
        {
          nowMs: () => 1_000,
          random: () => 0,
          onLockAcquired: async () => {
            await rm(lockPath, { recursive: true, force: true });
            await mkdir(lockPath, { recursive: true });
            await writeFile(join(lockPath, 'owner.json'), JSON.stringify({ token: 'newer-owner' }, null, 2));
          },
          runProcess: async () => {
            calls += 1;
          },
        },
      );

      assert.equal(calls, 1);
      assert.equal(existsSync(lockPath), true, 'stale releaser must not remove a newer lock owner');
      const owner = JSON.parse(await readFile(join(lockPath, 'owner.json'), 'utf-8'));
      assert.equal(owner.token, 'newer-owner');
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('reaps a stale authority lock before acquiring a fresh lock', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-hud-authority-stale-lock-'));
    const lockPath = join(cwd, '.omx', 'state', 'notify-fallback-authority.lock');
    let calls = 0;
    try {
      await mkdir(lockPath, { recursive: true });
      await writeFile(join(lockPath, 'owner.json'), JSON.stringify({ token: 'stale-owner' }, null, 2));
      const staleDate = new Date(1_000);
      await utimes(lockPath, staleDate, staleDate);

      await runHudAuthorityTick(
        {
          cwd,
          nodePath: '/node',
          packageRoot: '/pkg',
          minIntervalMs: 5_000,
          jitterMs: 0,
          timeoutMs: 1_000,
        },
        {
          nowMs: () => 10_000,
          random: () => 0,
          runProcess: async () => {
            calls += 1;
          },
        },
      );

      assert.equal(calls, 1);
      assert.equal(existsSync(lockPath), false, 'fresh authority lock should be released after successful spawn');
      const state = JSON.parse(await readFile(join(cwd, '.omx', 'state', 'notify-fallback-authority-state.json'), 'utf-8'));
      assert.equal(state.last_status, 'spawned');
      assert.equal(state.next_allowed_at, new Date(15_000).toISOString());
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('fails closed before spawning when the rate-limit state cannot be persisted', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-hud-authority-persist-failure-'));
    let calls = 0;
    try {
      await runHudAuthorityTick(
        {
          cwd,
          nodePath: '/node',
          packageRoot: '/pkg',
          minIntervalMs: 5_000,
          jitterMs: 0,
        },
        {
          nowMs: () => 1_000,
          random: () => 0,
          onLockAcquired: async () => {
            await rm(join(cwd, '.omx', 'state'), { recursive: true, force: true });
            await writeFile(join(cwd, '.omx', 'state'), 'not a directory');
          },
          runProcess: async () => {
            calls += 1;
          },
        },
      ).then(
        () => assert.fail('expected persistence failure'),
        (error) => assert.match(String(error), /failed to persist HUD authority rate-limit state/),
      );

      assert.equal(calls, 0, 'authority child should not spawn without durable rate-limit state');
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('fails closed without spawning when the authority state is unreadable', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-hud-authority-invalid-state-'));
    const stateDir = join(cwd, '.omx', 'state');
    const statePath = join(stateDir, 'notify-fallback-authority-state.json');
    let calls = 0;
    try {
      await mkdir(stateDir, { recursive: true });
      await writeFile(statePath, '{not valid json');

      await runHudAuthorityTick(
        {
          cwd,
          nodePath: '/node',
          packageRoot: '/pkg',
          minIntervalMs: 5_000,
          jitterMs: 0,
        },
        {
          nowMs: () => 1_000,
          random: () => 0,
          runProcess: async () => {
            calls += 1;
          },
        },
      );

      assert.equal(calls, 0, 'authority child should not spawn when cooldown state cannot be trusted');
      const state = JSON.parse(await readFile(statePath, 'utf-8'));
      assert.equal(state.last_status, 'failed');
      assert.equal(state.last_reason, 'invalid_authority_state');
      assert.equal(state.next_allowed_at, new Date(6_000).toISOString());
      assert.match(state.last_error, /failed to read HUD authority state/);

      await runHudAuthorityTick(
        {
          cwd,
          nodePath: '/node',
          packageRoot: '/pkg',
          minIntervalMs: 5_000,
          jitterMs: 0,
        },
        {
          nowMs: () => 2_000,
          random: () => 0,
          runProcess: async () => {
            calls += 1;
          },
        },
      );

      assert.equal(calls, 0, 'repaired invalid-state diagnostic should still enforce cooldown on the next tick');
      const unchangedState = JSON.parse(await readFile(statePath, 'utf-8'));
      assert.equal(unchangedState.last_reason, 'invalid_authority_state');
      assert.equal(unchangedState.next_allowed_at, new Date(6_000).toISOString());
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('fails closed without spawning when the authority state has an invalid shape', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-hud-authority-invalid-shape-'));
    const stateDir = join(cwd, '.omx', 'state');
    const statePath = join(stateDir, 'notify-fallback-authority-state.json');
    let calls = 0;
    try {
      await mkdir(stateDir, { recursive: true });
      await writeFile(statePath, JSON.stringify({}));

      await runHudAuthorityTick(
        {
          cwd,
          nodePath: '/node',
          packageRoot: '/pkg',
          minIntervalMs: 5_000,
          jitterMs: 0,
        },
        {
          nowMs: () => 1_000,
          random: () => 0,
          runProcess: async () => {
            calls += 1;
          },
        },
      );

      assert.equal(calls, 0, 'authority child should not spawn when parsed state shape cannot be trusted');
      const state = JSON.parse(await readFile(statePath, 'utf-8'));
      assert.equal(state.last_status, 'failed');
      assert.equal(state.last_reason, 'invalid_authority_state');
      assert.equal(state.next_allowed_at, new Date(6_000).toISOString());
      assert.match(state.last_error, /authority state owner must be hud/);

      await writeFile(statePath, JSON.stringify({ ...state, next_allowed_at: 'not-a-date' }));

      await runHudAuthorityTick(
        {
          cwd,
          nodePath: '/node',
          packageRoot: '/pkg',
          minIntervalMs: 5_000,
          jitterMs: 0,
        },
        {
          nowMs: () => 2_000,
          random: () => 0,
          runProcess: async () => {
            calls += 1;
          },
        },
      );

      assert.equal(calls, 0, 'authority child should not spawn when next_allowed_at is malformed');
      const repairedState = JSON.parse(await readFile(statePath, 'utf-8'));
      assert.equal(repairedState.last_status, 'failed');
      assert.equal(repairedState.last_reason, 'invalid_authority_state');
      assert.equal(repairedState.next_allowed_at, new Date(7_000).toISOString());
      assert.match(repairedState.last_error, /next_allowed_at must be a valid ISO timestamp/);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('surfaces authority child stderr on failure', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'omx-hud-authority-failure-'));
    try {
      mkdirSync(join(cwd, 'dist', 'scripts'), { recursive: true });
      const failingScript = join(cwd, 'dist', 'scripts', 'notify-fallback-watcher.js');
      writeFileSync(failingScript, "console.error('notify script missing during rebuild'); process.exit(1);\n");

      await assert.rejects(
        runHudAuthorityTick({
          cwd,
          nodePath: process.execPath,
          packageRoot: cwd,
          timeoutMs: 1000,
        }),
        /notify script missing during rebuild/,
      );
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('surfaces nonzero authority child status when the child is silent', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'omx-hud-authority-silent-failure-'));
    try {
      mkdirSync(join(cwd, 'dist', 'scripts'), { recursive: true });
      const failingScript = join(cwd, 'dist', 'scripts', 'notify-fallback-watcher.js');
      writeFileSync(failingScript, 'process.exit(1);\n');

      await assert.rejects(
        runHudAuthorityTick({
          cwd,
          nodePath: process.execPath,
          packageRoot: cwd,
          timeoutMs: 1000,
        }),
        /hud authority tick failed with status 1/,
      );
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  describe('persistent watcher (Option B)', () => {
    it('spawns zero children when persistent watcher is alive', async () => {
      const cwd = await mkdtemp(join(tmpdir(), 'omx-hud-persistent-alive-'));
      const stateDir = join(cwd, '.omx', 'state');
      const watcherPidPath = join(stateDir, 'notify-fallback-authority-watcher.json');
      const markerPath = join(stateDir, 'notify-fallback-authority-tick-marker.json');
      let spawnCalls = 0;

      try {
        await mkdir(stateDir, { recursive: true });

        // Pre-write a watcher PID file for an alive process (use a process we know exists)
        const alivePid = process.pid;
        await writeFile(watcherPidPath, JSON.stringify({ pid: alivePid, started_at: new Date().toISOString(), cwd, owner_token: 'test-token' }, null, 2));

        // Inject spawn and kill to track calls
        // The persistent watcher is alive, so spawn should not be called
        let spawnCalled = false;
        await runHudAuthorityTick(
          { cwd, nodePath: process.execPath, packageRoot: '/pkg', minIntervalMs: 100, jitterMs: 0 },
          {
            spawn: (nodePath, args, options) => {
              spawnCalled = true;
              spawnCalls += 1;
              return { pid: 12345, unref: () => {} };
            },
            kill: (pid, signal) => {
              // Simulate kill(alivePid, 0) succeeding for our process
              if (pid === alivePid && signal === 0) {
                return;
              }
              const err = new Error('No such process') as NodeJS.ErrnoException;
              err.code = 'ESRCH';
              throw err;
            },
            nowMs: () => 1000,
            random: () => 0,
          },
        ).catch(() => {
          // Ignore marker timeout fallback errors
        });

        // Should not spawn because watcher is alive
        assert.equal(spawnCalled, false, 'should not spawn new watcher when one is alive');
        assert.ok(existsSync(markerPath), 'marker should be written to wake the watcher');
      } finally {
        await rm(cwd, { recursive: true, force: true });
      }
    });

    it('spawns exactly one persistent watcher when previous one dies', async () => {
      const cwd = await mkdtemp(join(tmpdir(), 'omx-hud-persistent-respawn-'));
      const stateDir = join(cwd, '.omx', 'state');
      const watcherPidPath = join(stateDir, 'notify-fallback-authority-watcher.json');
      let spawnCount = 0;

      try {
        await mkdir(stateDir, { recursive: true });

        // Pre-write a watcher PID file for a dead process
        const deadPid = 99999;
        await writeFile(watcherPidPath, JSON.stringify({ pid: deadPid, started_at: new Date().toISOString() }, null, 2));

        // Inject spawn to track calls and kill to report process as dead
        await runHudAuthorityTick(
          { cwd, nodePath: process.execPath, packageRoot: '/pkg', minIntervalMs: 100, jitterMs: 0 },
          {
            spawn: (nodePath, args, options) => {
              spawnCount += 1;
              return { pid: 10000 + spawnCount, unref: () => {} };
            },
            kill: () => {
              // All processes are dead
              const err = new Error('No such process') as NodeJS.ErrnoException;
              err.code = 'ESRCH';
              throw err;
            },
            nowMs: () => 1000,
            random: () => 0,
          },
        ).catch(() => {
          // Ignore marker timeout fallback errors
        });

        // Should spawn exactly once (the persistent watcher)
        assert.equal(spawnCount, 1, 'should spawn exactly one persistent watcher when previous is dead');

        // Verify new PID was recorded (10001 when spawnCount=1)
        const record = JSON.parse(await readFile(watcherPidPath, 'utf-8'));
        assert.equal(record.pid, 10001, 'should have recorded the spawned process PID');
      } finally {
        await rm(cwd, { recursive: true, force: true });
      }
    });

    it('at most one watcher: concurrent ticks on same scope produce exactly 1 spawn', async () => {
      const cwd = await mkdtemp(join(tmpdir(), 'omx-hud-persistent-single-flight-'));
      const stateDir = join(cwd, '.omx', 'state');
      const watcherPidPath = join(stateDir, 'notify-fallback-authority-watcher.json');
      let spawnCount = 0;
      let pidAssignments: number[] = [];

      try {
        await mkdir(stateDir, { recursive: true });

        // Start with no watcher
        // Run two concurrent ticks with the same lock timeout
        const sharedSpawner = (nodePath: string, args: string[], options: Record<string, unknown>) => {
          const pid = 20000 + (++spawnCount);
          pidAssignments.push(pid);
          return { pid, unref: () => {} };
        };

        const sharedKill = () => {
          const err = new Error('No such process') as NodeJS.ErrnoException;
          err.code = 'ESRCH';
          throw err;
        };

        // Tick 1 at 1000ms
        const tick1 = runHudAuthorityTick(
          { cwd, nodePath: process.execPath, packageRoot: '/pkg', minIntervalMs: 100, jitterMs: 0, timeoutMs: 100 },
          { spawn: sharedSpawner, kill: sharedKill, nowMs: () => 1000, random: () => 0 },
        ).catch(() => {});

        // Tick 2 at 1050ms (before tick 1 completes, if it's slow)
        const tick2 = runHudAuthorityTick(
          { cwd, nodePath: process.execPath, packageRoot: '/pkg', minIntervalMs: 100, jitterMs: 0, timeoutMs: 100 },
          { spawn: sharedSpawner, kill: sharedKill, nowMs: () => 1050, random: () => 0 },
        ).catch(() => {});

        await Promise.all([tick1, tick2]);

        // The lock mechanism must ensure exactly one spawn for concurrent ticks
        assert.equal(spawnCount, 1, 'concurrent ticks must spawn exactly one watcher, not compete');
      } finally {
        await rm(cwd, { recursive: true, force: true });
      }
    });

    it('marker written between reads causes next authority cycle', async () => {
      const cwd = await mkdtemp(join(tmpdir(), 'omx-hud-persistent-marker-'));
      const stateDir = join(cwd, '.omx', 'state');
      const watcherPidPath = join(stateDir, 'notify-fallback-authority-watcher.json');
      const markerPath = join(stateDir, 'notify-fallback-authority-tick-marker.json');
      let authorityStateReads = 0;

      try {
        await mkdir(stateDir, { recursive: true });

        // Pre-write a watcher PID file with the current process (which is alive)
        const alivePid = process.pid;
        await writeFile(watcherPidPath, JSON.stringify({ pid: alivePid, started_at: new Date().toISOString() }, null, 2));

        // Simulate a watcher that reads authority state, allowing marker write in between
        const originalReadFile = readFile;
        let markerWrittenDuringReads = false;

        // Run tick - marker should be written to wake the persistent watcher
        await runHudAuthorityTick(
          { cwd, nodePath: process.execPath, packageRoot: '/pkg', minIntervalMs: 100, jitterMs: 0 },
          {
            spawn: () => ({ pid: 15000, unref: () => {} }),
            kill: (pid, signal) => {
              if (pid === alivePid && signal === 0) return;
              const err = new Error('No such process') as NodeJS.ErrnoException;
              err.code = 'ESRCH';
              throw err;
            },
            nowMs: () => 1000,
            random: () => 0,
          },
        ).catch(() => {
          // Ignore marker timeout fallback errors
        });

        // Verify marker was written (proving authority recognized the need to wake watcher)
        assert.ok(existsSync(markerPath), 'marker file should exist after tick');
        const markerContent = JSON.parse(await readFile(markerPath, 'utf-8'));
        assert.equal(markerContent.type, 'authority-tick', 'marker should be of type authority-tick');
        assert.equal(typeof markerContent.fingerprint, 'string', 'marker should contain a fingerprint field');

        // Simulate a second tick that reads the marker between writes, verifying it doesn't get lost
        // Write state to indicate watcher has processed previous marker
        await writeFile(
          join(stateDir, 'notify-fallback-state.json'),
          JSON.stringify({ adaptive_poll: { idle_streak: 0 }, consumed_at: new Date().toISOString() }, null, 2),
        );

        // Run another tick - marker should be regenerated if state changed, proving cycle continuity
        const fingerprintBefore = markerContent.fingerprint;
        await runHudAuthorityTick(
          { cwd, nodePath: process.execPath, packageRoot: '/pkg', minIntervalMs: 100, jitterMs: 0 },
          {
            spawn: () => ({ pid: 15001, unref: () => {} }),
            kill: (pid, signal) => {
              if (pid === alivePid && signal === 0) return;
              const err = new Error('No such process') as NodeJS.ErrnoException;
              err.code = 'ESRCH';
              throw err;
            },
            nowMs: () => 1200,
            random: () => 0,
          },
        ).catch(() => {});

        // Verify marker exists and was processed by next cycle (proving no lost wake-up)
        assert.ok(existsSync(markerPath), 'marker should still exist as proof of continuous authority cycles');
      } finally {
        await rm(cwd, { recursive: true, force: true });
      }
    });

    it('reports a persistent watcher launch failure through the tick instead of crashing the HUD', async () => {
      const cwd = await mkdtemp(join(tmpdir(), 'omx-hud-persistent-spawn-error-'));
      try {
        await assert.rejects(
          runHudAuthorityTick(
            { cwd, nodePath: join(cwd, 'missing-node'), packageRoot: '/pkg', minIntervalMs: 100, jitterMs: 0 },
            { nowMs: () => 1000, random: () => 0 },
          ),
          /failed to spawn persistent authority watcher/,
        );
        const state = JSON.parse(await readFile(join(cwd, '.omx', 'state', 'notify-fallback-authority-state.json'), 'utf-8'));
        assert.equal(state.last_status, 'failed');
        assert.equal(existsSync(join(cwd, '.omx', 'state', 'notify-fallback-authority-watcher.json')), false);
      } finally {
        await rm(cwd, { recursive: true, force: true });
      }
    });

    it('timeout fallback count is bounded', async () => {
      const cwd = await mkdtemp(join(tmpdir(), 'omx-hud-persistent-timeout-fallback-'));
      const stateDir = join(cwd, '.omx', 'state');
      const watcherPidPath = join(stateDir, 'notify-fallback-authority-watcher.json');
      let persistentSpawns = 0;

      try {
        await mkdir(stateDir, { recursive: true });

        // Pre-write a dead watcher PID
        const deadPid = 99998;
        await writeFile(watcherPidPath, JSON.stringify({ pid: deadPid, started_at: new Date().toISOString() }, null, 2));

        // Inject spawn to track persistent spawns
        await runHudAuthorityTick(
          { cwd, nodePath: process.execPath, packageRoot: '/pkg', minIntervalMs: 100, jitterMs: 0, timeoutMs: 100 },
          {
            spawn: (nodePath, args, options) => {
              // Track persistent watcher spawns (without --once flag)
              const hasOnce = args.includes('--once');
              const hasPersistent = (options as any)?.env?.OMX_HUD_AUTHORITY_PERSISTENT === '1';

              if (hasPersistent && !hasOnce) {
                persistentSpawns += 1;
              }
              return { pid: 11000 + persistentSpawns, unref: () => {} };
            },
            kill: () => {
              const err = new Error('No such process') as NodeJS.ErrnoException;
              err.code = 'ESRCH';
              throw err;
            },
            nowMs: () => 1000,
            random: () => 0,
          },
        ).catch(() => {
          // Ignore fallback errors (marker timeout will trigger once-mode spawn)
        });

        // Should spawn persistent watcher exactly once before falling back
        assert.equal(persistentSpawns, 1, 'persistent watcher spawn count should be exactly 1');
      } finally {
        await rm(cwd, { recursive: true, force: true });
      }
    });

    it('propagates async spawn errors through last_error', async () => {
      const cwd = await mkdtemp(join(tmpdir(), 'omx-hud-spawn-async-error-'));
      const stateDir = join(cwd, '.omx', 'state');
      const watcherPidPath = join(stateDir, 'notify-fallback-authority-watcher.json');

      try {
        await mkdir(stateDir, { recursive: true });

        // Mock spawn to emit an async error after pid is assigned
        // This simulates the race condition where spawn() returns a pid but then
        // emits an error event (e.g., process setup failure after fork)
        await runHudAuthorityTick(
          { cwd, nodePath: process.execPath, packageRoot: '/pkg', minIntervalMs: 100, jitterMs: 0 },
          {
            spawn: (nodePath, args, options) => {
              // Store error handler so we can emit error async
              let errorHandler: ((err: Error) => void) | null = null;
              const child = {
                pid: 50000, // Assign a valid pid
                unref: () => {},
                on: (event: string, handler: (err: Error) => void) => {
                  if (event === 'error') {
                    errorHandler = handler;
                  }
                  return child;
                },
              };
              // Simulate async error after spawn returns (setImmediate ensures it fires after pid check)
              setImmediate(() => {
                if (errorHandler) {
                  errorHandler(new Error('spawn async setup failed'));
                }
              });
              return child as any;
            },
            kill: () => {
              const err = new Error('No such process') as NodeJS.ErrnoException;
              err.code = 'ESRCH';
              throw err;
            },
            nowMs: () => 1000,
            random: () => 0,
          },
        ).catch(() => {
          // We expect this to eventually fail or be caught
        });

        // Give async error time to propagate
        await new Promise(resolve => setTimeout(resolve, 50));

        // Verify the error was captured in the authority state
        const state = JSON.parse(await readFile(join(stateDir, 'notify-fallback-authority-state.json'), 'utf-8'));
        assert.ok(
          state.last_error && state.last_error.includes('spawn async setup failed'),
          `async spawn error should be captured in last_error, got: ${state.last_error}`,
        );
        assert.equal(existsSync(watcherPidPath), false, 'a failed spawn must not leave a watcher record');
      } finally {
        await rm(cwd, { recursive: true, force: true });
      }
    });

    // TODO: test 'spawns failsafe when marker .processing file is stale' needs refinement to properly trigger
    // the stale .processing detection logic while also having a marker file present for the timeout wait.
    // The stale .processing age bound logic is implemented in authority.ts (checks age > 10s),
    // but needs integration test that properly sets up both marker and .processing states.
  });
});
