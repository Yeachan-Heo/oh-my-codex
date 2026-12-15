import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { runWatchMode } from '../index.js';
import { OMX_TMUX_HUD_OWNER_ENV } from '../reconcile.js';
import { OMX_TMUX_HUD_LEADER_PANE_ENV, type TmuxPaneSnapshot } from '../tmux.js';
import type { HudFlags, HudRenderContext } from '../types.js';

const WATCH_FLAGS: HudFlags = {
  watch: true,
  json: false,
  tmux: false,
};

function emptyCtx(): HudRenderContext {
  return {
    version: null,
    gitBranch: null,
    ralph: null,
    ultrawork: null,
    autopilot: null,
    ralplan: null,
    deepInterview: null,
    autoresearch: null,
    ultraqa: null,
    team: null,
    metrics: null,
    hudNotify: null,
    session: null,
  };
}

function ownedHudPanes(heightLines = 2): TmuxPaneSnapshot[] {
  return [
    {
      paneId: '%1', currentCommand: 'codex', startCommand: 'codex', panePid: '101',
      sessionId: '$1', windowId: '@1', paneLeft: 0, paneTop: 0, paneWidth: 80,
      paneHeight: 20, paneBottom: 19, windowWidth: 80, windowHeight: 23,
    },
    {
      paneId: '%2', currentCommand: 'node', panePid: '102', sessionId: '$1', windowId: '@1',
      startCommand: "exec env OMX_SESSION_ID='detached-test' OMX_TMUX_HUD_OWNER='1' OMX_TMUX_HUD_LEADER_PANE='%1' node omx hud --watch",
      paneLeft: 0, paneTop: 21, paneWidth: 80, paneHeight: heightLines,
      paneBottom: 20 + heightLines, windowWidth: 80, windowHeight: 23,
    },
  ];
}

function ownedHudEnv(): NodeJS.ProcessEnv {
  return {
    TMUX: '/private/tmux-501/default,1,0',
    TMUX_PANE: '%2',
    OMX_SESSION_ID: 'detached-test',
    [OMX_TMUX_HUD_OWNER_ENV]: '1',
    [OMX_TMUX_HUD_LEADER_PANE_ENV]: '%1',
  };
}

function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve: () => void = () => {};
  const promise = new Promise<void>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

async function withTimeout(promise: Promise<void>, message: string, timeoutMs = 1000): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(message)), timeoutMs);
  });
  try {
    await Promise.race([promise, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// The watch loop runs the authority tick at most once per 5s; jump the clock so each manual tick is due.
const realNow = Date.now;
let skewMs = 0;
function tick(handler: (() => void) | undefined): void {
  skewMs += 5_000;
  handler?.();
}

beforeEach(() => {
  skewMs = 0;
  mock.method(Date, 'now', () => realNow() + skewMs);
});

afterEach(() => {
  mock.restoreAll();
  process.exitCode = undefined;
});

describe('runWatchMode detached attachment gating (closes #3577)', () => {
  async function checkRepairShutdown(reason: 'SIGINT' | 'owner loss') {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-watch-interrupt-'));
    const entry = join(cwd, 'omx.js');
    let interrupt!: () => void;
    let tick!: () => void;
    let ownerAlive = true;
    let pid = 0;
    try {
      await writeFile(entry, `
        setTimeout(() => process.exit(), 30000);
        import('node:fs').then(fs => fs.writeFileSync('repair.pid', String(process.pid)));
      `);
      const watch = runWatchMode(cwd, WATCH_FLAGS, {
        isTTY: true,
        env: { ...process.env, ...ownedHudEnv(), OMX_ENTRY_PATH: entry },
        resolveWatchCwdFn: () => cwd,
        isOwnerAliveFn: async () => ownerAlive,
        closeOwnedPaneFn: () => {},
        setIntervalFn: handler => { tick = handler; return {} as ReturnType<typeof setInterval>; },
        clearIntervalFn: () => {},
        readHudLeaderOwnerFn: () => 'current',
        isSessionAttachedFn: () => true,
        readHudConfigFn: async () => ({ preset: 'focused', git: { display: 'repo-branch' }, statusLine: { preset: 'focused' } }),
        readAllStateFn: async () => emptyCtx(),
        listCurrentWindowPanesFn: () => ownedHudPanes(),
        readHudHookHealthFn: () => 'repair_needed',
        repairTimeoutMs: 30000,
        runAuthorityTickFn: async () => {},
        writeStdout: () => {},
        registerSigint: handler => { interrupt = handler; },
      });
      const wait = () => new Promise(resolve => setTimeout(resolve, 20));
      for (let i = 0; i < 250 && !pid; i++) {
        await wait();
        pid = Number(await readFile(join(cwd, 'repair.pid'), 'utf8').catch(() => ''));
      }
      assert.ok(pid > 0, 'repair did not start');
      process.kill(pid, 0);
      if (reason === 'SIGINT') {
        interrupt();
      } else {
        ownerAlive = false;
        tick();
      }
      await withTimeout(watch, 'watcher did not stop');
      for (let i = 0; i < 100; i++) {
        try { process.kill(pid, 0); } catch (error) {
          assert.equal((error as NodeJS.ErrnoException).code, 'ESRCH');
          pid = 0;
          return;
        }
        await wait();
      }
      assert.fail(`repair still running after ${reason}`);
    } finally {
      interrupt?.();
      if (pid) { try { process.kill(pid, 'SIGKILL'); } catch {} }
      await rm(cwd, { recursive: true, force: true });
    }
  }

  for (const reason of ['SIGINT', 'owner loss'] as const) {
    it(`terminates a detached repair on ${reason} before its timeout`, () => checkRepairShutdown(reason));
  }

  it('finishes SIGINT cleanup without waiting for the initial owner probe', async () => {
    const probe = deferred();
    const effects: string[] = [];
    let interrupt!: () => void;
    const watch = runWatchMode('/repo', WATCH_FLAGS, {
      isTTY: true,
      env: ownedHudEnv(),
      isOwnerAliveFn: async () => {
        effects.push('probe');
        await probe.promise;
        return false;
      },
      closeOwnedPaneFn: () => effects.push('close'),
      registerSigint: handler => {
        interrupt = handler;
        return () => effects.push('unregister');
      },
      setIntervalFn: () => ({} as ReturnType<typeof setInterval>),
      clearIntervalFn: () => effects.push('clear'),
      writeStdout: chunk => effects.push(chunk),
    });
    interrupt();
    try {
      await withTimeout(watch, 'SIGINT blocked on the initial owner probe');
    } finally {
      probe.resolve();
    }
    await flush();
    assert.deepEqual(effects, ['\x1b[?25l', 'probe', 'clear', 'unregister', '\x1b[?25h\x1b[2J\x1b[H']);
  });

  for (const stage of ['owner', 'config', 'state', 'projection', 'authority'] as const) {
    it(`discards an owned watcher tick interrupted by SIGINT during ${stage} lookup`, async () => {
      let interrupt!: () => void;
      let interval!: () => void;
      const effects: string[] = [];
      const watch = runWatchMode('/repo', WATCH_FLAGS, {
        isTTY: true,
        env: ownedHudEnv(),
        isOwnerAliveFn: async () => {
          if (stage !== 'owner') return true;
          interrupt();
          return false;
        },
        closeOwnedPaneFn: () => effects.push('close'),
        readHudLeaderOwnerFn: () => 'current',
        isSessionAttachedFn: () => false,
        readHudConfigFn: async () => {
          if (stage === 'config') {
            interrupt();
            throw new Error('late config failure');
          }
          return { preset: 'focused', git: { display: 'repo-branch' }, statusLine: { preset: 'focused' } };
        },
        readAllStateFn: async () => {
          if (stage === 'state') interrupt();
          return emptyCtx();
        },
        readHudLayoutProjectionFn: async () => {
          interrupt();
          return { ultragoalActive: true, teamWorkerCount: 0 };
        },
        listCurrentWindowPanesFn: () => { effects.push('probe'); return ownedHudPanes(); },
        readHudHookHealthFn: () => 'healthy',
        resizeTmuxPaneFn: () => { effects.push('resize'); return false; },
        reconcileTmuxHudFn: async () => { effects.push('repair'); },
        renderHudFn: () => 'frame',
        runAuthorityTickFn: async () => {
          effects.push('authority');
          if (stage === 'authority') {
            interrupt();
            throw new Error('late authority failure');
          }
        },
        writeStdout: chunk => effects.push(chunk),
        writeStderr: chunk => effects.push(chunk),
        registerSigint: handler => { interrupt = handler; },
        setIntervalFn: handler => { interval = handler; return {} as ReturnType<typeof setInterval>; },
        clearIntervalFn: () => {},
      });
      if (stage === 'projection') {
        await flush();
        tick(interval);
      }
      await withTimeout(watch, 'SIGINT should stop the watcher');
      await flush();
      assert.equal(process.exitCode, undefined);
      assert.equal(effects.at(-1), '\x1b[?25h\x1b[2J\x1b[H');
    });
  }

  it('overwrites an oversized attached HUD without clearing until resize is authorized', async () => {
    let stop: (() => void) | undefined;
    let timerTick: (() => void) | undefined;
    let current = false;
    let frame = 0;
    const events: string[] = [];
    const panes = ownedHudPanes(28);
    for (const pane of panes) pane.windowHeight = 49;
    const promise = runWatchMode('/repo', WATCH_FLAGS, {
      isTTY: true,
      env: ownedHudEnv(),
      isOwnerAliveFn: async () => true,
      isSessionAttachedFn: () => true,
      readHudLeaderOwnerFn: () => current ? 'current' : 'unknown',
      listCurrentWindowPanesFn: () => panes,
      readHudHookHealthFn: () => 'healthy',
      readAllStateFn: async () => emptyCtx(),
      readHudConfigFn: async () => ({ preset: 'focused', git: { display: 'repo-branch' }, statusLine: { preset: 'focused' } }),
      renderHudFn: () => `frame ${++frame}`,
      resizeTmuxPaneFn: (id, height) => { events.push(`resize ${id} ${height}`); return true; },
      registerHudResizeHookFn: () => true,
      clearTmuxPaneHistoryFn: () => true,
      reconcileTmuxHudFn: async () => { events.push('repair'); },
      runAuthorityTickFn: async () => {},
      writeStdout: text => { events.push(text); },
      registerSigint: handler => { stop = handler; },
      setIntervalFn: handler => { timerTick = handler; return {} as ReturnType<typeof setInterval>; },
      clearIntervalFn: () => {},
    });
    try {
      await flush();
      events.length = 0;
      tick(timerTick);
      await flush();
      assert.deepEqual(events, ['\x1b[Hframe 2\x1b[K\x1b[J']);
      current = true;
      events.length = 0;
      tick(timerTick);
      await flush();
      assert.deepEqual(events, ['\x1b[3J\x1b[2J\x1b[H', 'resize %2 2', '\x1b[Hframe 3\x1b[K\x1b[J']);
    } finally {
      stop?.();
      await promise;
    }
  });

  it('uses the layout projection to resize an owned HUD while detached', async () => {
    let sigintHandler: (() => void) | undefined;
    let timerTick: (() => void) | undefined;
    let projectionReads = 0;
    let paneHeight = 2;
    const resized: number[] = [];
    const hooks: number[] = [];
    const secondAuthority = deferred();
    let authorityCalls = 0;

    const promise = runWatchMode('/repo', WATCH_FLAGS, {
      isTTY: true,
      env: ownedHudEnv(),
      isOwnerAliveFn: async () => true,
      readHudLeaderOwnerFn: () => 'current',
      isSessionAttachedFn: () => false,
      listCurrentWindowPanesFn: () => ownedHudPanes(paneHeight),
      readHudHookHealthFn: () => 'healthy',
      readAllStateFn: async () => emptyCtx(),
      readHudLayoutProjectionFn: async () => {
        projectionReads += 1;
        return { ultragoalActive: true, teamWorkerCount: 0 };
      },
      readHudConfigFn: async () => ({ preset: 'focused', git: { display: 'repo-branch' }, statusLine: { preset: 'focused' } }),
      renderHudFn: () => 'frame',
      resizeTmuxPaneFn: (_paneId, heightLines) => {
        resized.push(heightLines);
        paneHeight = heightLines;
        return true;
      },
      registerHudResizeHookFn: (_hudPaneId, _leaderPaneId, heightLines) => {
        hooks.push(heightLines);
        return true;
      },
      clearTmuxPaneHistoryFn: () => true,
      reconcileTmuxHudFn: async () => {},
      runAuthorityTickFn: async () => {
        authorityCalls += 1;
        if (authorityCalls === 2) secondAuthority.resolve();
      },
      writeStdout: () => {},
      writeStderr: () => {},
      registerSigint: (handler) => { sigintHandler = handler; },
      setIntervalFn: (handler) => {
        timerTick = handler;
        return ({}) as ReturnType<typeof setInterval>;
      },
      clearIntervalFn: () => {},
    });

    await flush();
    tick(timerTick);
    await withTimeout(secondAuthority.promise, 'detached layout projection tick should complete');
    sigintHandler?.();
    await promise;

    assert.equal(projectionReads, 1);
    assert.deepEqual(resized, [3]);
    assert.deepEqual(hooks, [3]);
  });

  it('avoids full state and render reads after the first owned-HUD frame while detached', async () => {
    let sigintHandler: (() => void) | undefined;
    let timerTick: (() => void) | undefined;
    let configReads = 0;
    let stateReads = 0;
    let renders = 0;
    let projectionReads = 0;
    let repairs = 0;
    const fourthAuthority = deferred();
    let authorityCalls = 0;

    const promise = runWatchMode('/repo', WATCH_FLAGS, {
      isTTY: true,
      env: ownedHudEnv(),
      isOwnerAliveFn: async () => true,
      readHudLeaderOwnerFn: () => 'current',
      isSessionAttachedFn: () => false,
      listCurrentWindowPanesFn: () => ownedHudPanes(),
      readHudHookHealthFn: () => 'healthy',
      readHudConfigFn: async () => {
        configReads += 1;
        return { preset: 'focused', git: { display: 'repo-branch' }, statusLine: { preset: 'focused' } };
      },
      readAllStateFn: async () => {
        stateReads += 1;
        return emptyCtx();
      },
      readHudLayoutProjectionFn: async () => {
        projectionReads += 1;
        return { ultragoalActive: false, teamWorkerCount: 0 };
      },
      renderHudFn: () => {
        renders += 1;
        return 'frame';
      },
      reconcileTmuxHudFn: async () => { repairs += 1; },
      runAuthorityTickFn: async () => {
        authorityCalls += 1;
        if (authorityCalls === 4) fourthAuthority.resolve();
      },
      writeStdout: () => {},
      writeStderr: () => {},
      registerSigint: (handler) => { sigintHandler = handler; },
      setIntervalFn: (handler) => {
        timerTick = handler;
        return ({}) as ReturnType<typeof setInterval>;
      },
      clearIntervalFn: () => {},
    });

    await flush();
    tick(timerTick);
    await flush();
    tick(timerTick);
    await flush();
    tick(timerTick);
    await withTimeout(fourthAuthority.promise, 'three detached projection ticks should complete');
    sigintHandler?.();
    await promise;

    assert.equal(configReads, 1);
    assert.equal(stateReads, 1);
    assert.equal(renders, 1);
    assert.equal(projectionReads, 3);
    assert.equal(repairs, 0);
  });

  it('requests repair when an owned detached HUD is missing a required hook', async () => {
    let sigintHandler: (() => void) | undefined;
    let timerTick: (() => void) | undefined;
    let hookChecks = 0;
    let repairs = 0;
    const repairStarted = deferred();

    const promise = runWatchMode('/repo', WATCH_FLAGS, {
      isTTY: true,
      env: ownedHudEnv(),
      isOwnerAliveFn: async () => true,
      readHudLeaderOwnerFn: () => 'current',
      isSessionAttachedFn: () => false,
      listCurrentWindowPanesFn: () => ownedHudPanes(),
      readHudHookHealthFn: () => {
        hookChecks += 1;
        return hookChecks === 1 ? 'healthy' : 'repair_needed';
      },
      readAllStateFn: async () => emptyCtx(),
      readHudLayoutProjectionFn: async () => ({ ultragoalActive: false, teamWorkerCount: 0 }),
      readHudConfigFn: async () => ({ preset: 'focused', git: { display: 'repo-branch' }, statusLine: { preset: 'focused' } }),
      renderHudFn: () => 'frame',
      reconcileTmuxHudFn: async () => {
        repairs += 1;
        repairStarted.resolve();
      },
      runAuthorityTickFn: async () => {},
      writeStdout: () => {},
      writeStderr: () => {},
      registerSigint: (handler) => { sigintHandler = handler; },
      setIntervalFn: (handler) => {
        timerTick = handler;
        return ({}) as ReturnType<typeof setInterval>;
      },
      clearIntervalFn: () => {},
    });

    await flush();
    tick(timerTick);
    await withTimeout(repairStarted.promise, 'missing hook should request detached HUD repair');
    sigintHandler?.();
    await promise;

    assert.equal(hookChecks, 2);
    assert.equal(repairs, 1);
  });

  for (const leader of ['', ' %1 ', '%2']) {
    it(`renders an oversized attached HUD without ownership when the leader is ${JSON.stringify(leader)}`, async () => {
      const effects: string[] = [];
      let interrupt!: () => void;
      const panes = ownedHudPanes(28);
      for (const pane of panes) pane.windowHeight = 49;
      const watch = runWatchMode('/repo', WATCH_FLAGS, {
        isTTY: true,
        env: { ...ownedHudEnv(), [OMX_TMUX_HUD_LEADER_PANE_ENV]: leader },
        isSessionAttachedFn: () => true,
        readHudLeaderOwnerFn: () => { effects.push('probe'); return 'current'; },
        listCurrentWindowPanesFn: () => { effects.push('layout'); return panes; },
        readHudHookHealthFn: () => { effects.push('hook'); return 'repair_needed'; },
        resizeTmuxPaneFn: () => { effects.push('resize'); return true; },
        reconcileTmuxHudFn: async () => { effects.push('repair'); },
        readHudConfigFn: async () => ({ preset: 'focused', git: { display: 'repo-branch' }, statusLine: { preset: 'focused' } }),
        readAllStateFn: async () => emptyCtx(),
        renderHudFn: () => { effects.push('render'); return 'frame'; },
        runAuthorityTickFn: async () => { interrupt(); },
        registerSigint: handler => { interrupt = handler; },
        writeStdout: () => {},
      });
      await withTimeout(watch, 'unowned watcher should still run the authority tick');
      assert.deepEqual(effects, ['render']);
    });
  }

  for (const pane of [' %2 ', '%02']) {
    it(`does not repair from a noncanonical watcher pane ${JSON.stringify(pane)}`, async () => {
      const effects: string[] = [];
      let interrupt!: () => void;
      await withTimeout(runWatchMode('/repo', WATCH_FLAGS, {
        isTTY: true,
        env: { ...ownedHudEnv(), TMUX_PANE: pane },
        isOwnerAliveFn: async () => true,
        isSessionAttachedFn: () => true,
        readHudLeaderOwnerFn: () => 'current',
        listCurrentWindowPanesFn: () => { effects.push('layout'); return ownedHudPanes(); },
        readHudHookHealthFn: () => 'repair_needed',
        reconcileTmuxHudFn: async () => { effects.push('repair'); },
        readHudConfigFn: async () => ({ preset: 'focused', git: { display: 'repo-branch' }, statusLine: { preset: 'focused' } }),
        readAllStateFn: async () => emptyCtx(),
        renderHudFn: () => { effects.push('render'); return 'frame'; },
        runAuthorityTickFn: async () => { interrupt(); },
        registerSigint: handler => { interrupt = handler; },
        writeStdout: () => {},
      }), 'watcher should still render');
      assert.deepEqual(effects, ['render']);
    });
  }

  it('leaves an oversized attached owned HUD with an empty leader identity untouched (#4320)', async () => {
    const effects: string[] = [];
    let interrupt!: () => void;
    const panes = ownedHudPanes(28);
    for (const pane of panes) {
      pane.windowWidth = pane.paneWidth = 209;
      pane.windowHeight = 58;
    }
    Object.assign(panes[0]!, { paneHeight: 29, paneBottom: 28 });
    Object.assign(panes[1]!, { paneTop: 30, paneBottom: 57 });
    const watch = runWatchMode('/repo', WATCH_FLAGS, {
      isTTY: true,
      env: { ...ownedHudEnv(), [OMX_TMUX_HUD_LEADER_PANE_ENV]: '' },
      isSessionAttachedFn: () => true,
      readHudLeaderOwnerFn: () => { effects.push('probe'); return 'current'; },
      listCurrentWindowPanesFn: () => { effects.push('layout'); return panes; },
      readHudHookHealthFn: () => { effects.push('hook'); return 'repair_needed'; },
      readHudConfigFn: async () => ({ preset: 'focused', git: { display: 'repo-branch' }, statusLine: { preset: 'focused' } }),
      readAllStateFn: async () => emptyCtx(),
      renderHudFn: () => { effects.push('render'); return 'frame'; },
      resizeTmuxPaneFn: () => { effects.push('resize'); return true; },
      registerHudResizeHookFn: () => { effects.push('hook-write'); return true; },
      reconcileTmuxHudFn: async () => { effects.push('repair'); },
      closeOwnedPaneFn: () => effects.push('close'),
      runAuthorityTickFn: async () => { interrupt(); },
      registerSigint: handler => { interrupt = handler; },
      writeStdout: () => {},
    });
    await withTimeout(watch, 'unowned watcher should finish after rendering');
    assert.deepEqual(effects, ['render']);
  });

  it('closes its exact owned pane without mutation when leader ownership mismatches', async () => {
    let closes = 0;
    let repairs = 0;
    let resizes = 0;
    let hookWrites = 0;
    let stateReads = 0;

    await runWatchMode('/repo', WATCH_FLAGS, {
      isTTY: true,
      env: ownedHudEnv(),
      isOwnerAliveFn: async () => true,
      readHudLeaderOwnerFn: () => 'mismatch',
      isSessionAttachedFn: () => false,
      readAllStateFn: async () => {
        stateReads += 1;
        return emptyCtx();
      },
      readHudConfigFn: async () => ({ preset: 'focused', git: { display: 'repo-branch' }, statusLine: { preset: 'focused' } }),
      renderHudFn: () => 'frame',
      resizeTmuxPaneFn: () => { resizes += 1; return true; },
      registerHudResizeHookFn: () => { hookWrites += 1; return true; },
      reconcileTmuxHudFn: async () => { repairs += 1; },
      closeOwnedPaneFn: () => { closes += 1; },
      runAuthorityTickFn: async () => {},
      writeStdout: () => {},
      writeStderr: () => {},
      registerSigint: () => {},
      setIntervalFn: () => ({}) as ReturnType<typeof setInterval>,
      clearIntervalFn: () => {},
    });

    assert.equal(closes, 1);
    assert.equal(stateReads, 0);
    assert.equal(repairs, 0);
    assert.equal(resizes, 0);
    assert.equal(hookWrites, 0);
  });

  for (const [initialOwner, changedOwner, hookHealth] of [
    ['current', 'mismatch', 'repair_needed'],
    ['current', 'unknown', 'repair_needed'],
    ['unknown', 'mismatch', 'repair_needed'],
    ['current', 'mismatch', 'healthy'],
    ['current', 'dead', 'repair_needed'],
    ['current', 'dead', 'healthy'],
  ] as const) {
    it(`handles ${initialOwner} to ${changedOwner} during state read with ${hookHealth} hooks`, async () => {
      let stateRead = false;
      let interrupt!: () => void;
      const effects: string[] = [];
      const watch = runWatchMode('/repo', WATCH_FLAGS, {
        isTTY: true,
        env: ownedHudEnv(),
        isOwnerAliveFn: async () => !stateRead || changedOwner !== 'dead',
        readHudLeaderOwnerFn: () => stateRead && changedOwner !== 'dead' ? changedOwner : initialOwner,
        isSessionAttachedFn: () => true,
        readHudConfigFn: async () => ({ preset: 'focused', git: { display: 'repo-branch' }, statusLine: { preset: 'focused' } }),
        readAllStateFn: async () => {
          stateRead = true;
          return emptyCtx();
        },
        listCurrentWindowPanesFn: () => ownedHudPanes(),
        readHudHookHealthFn: () => hookHealth,
        reconcileTmuxHudFn: async () => { effects.push('repair'); },
        closeOwnedPaneFn: () => effects.push('close'),
        runAuthorityTickFn: async () => { effects.push('authority'); },
        renderHudFn: () => 'frame',
        writeStdout: () => {},
        registerSigint: handler => { interrupt = handler; },
      });
      await flush();
      interrupt();
      await watch;
      assert.deepEqual(effects, changedOwner === 'unknown' ? ['authority'] : ['close']);
    });
  }

  for (const scenario of ['missing HUD pane id', 'replacement hook probe'] as const) {
    it(`stops before authority on a post-frame owner mismatch: ${scenario}`, async () => {
      const displaced = scenario === 'replacement hook probe';
      const effects: string[] = [];
      let stateRead = false;
      let interrupt!: () => void;
      const watch = runWatchMode('/repo', WATCH_FLAGS, {
        isTTY: true,
        env: { ...ownedHudEnv(), TMUX_PANE: displaced ? '%3' : undefined },
        isOwnerAliveFn: async () => true,
        readHudLeaderOwnerFn: () => !displaced && stateRead ? 'mismatch' : 'current',
        isSessionAttachedFn: () => true,
        readHudConfigFn: async () => ({ preset: 'focused', git: { display: 'repo-branch' }, statusLine: { preset: 'focused' } }),
        readAllStateFn: async () => {
          stateRead = true;
          return emptyCtx();
        },
        listCurrentWindowPanesFn: target => target === '%3'
          ? [{ ...ownedHudPanes()[1]!, paneId: '%3', panePid: '103', windowId: '@2' }]
          : ownedHudPanes(),
        readHudHookHealthFn: ({ hudPaneId }) => {
          effects.push(`probe ${hudPaneId}`);
          return 'owner_mismatch';
        },
        reconcileTmuxHudFn: async () => { effects.push('repair'); },
        closeOwnedPaneFn: () => effects.push('close'),
        runAuthorityTickFn: async () => { effects.push('authority'); },
        renderHudFn: () => 'frame',
        writeStdout: () => {},
        registerSigint: handler => { interrupt = handler; },
      });
      await flush();
      interrupt();
      await watch;
      assert.deepEqual(effects, displaced ? ['probe %2', 'close'] : ['close']);
    });
  }

  it('suppresses repair, resize, and hook writes while leader ownership is unknown', async () => {
    let sigintHandler: (() => void) | undefined;
    let timerTick: (() => void) | undefined;
    let hookChecks = 0;
    let repairs = 0;
    let resizes = 0;
    let hookWrites = 0;
    let closes = 0;
    const secondAuthority = deferred();
    let authorityCalls = 0;

    const promise = runWatchMode('/repo', WATCH_FLAGS, {
      isTTY: true,
      env: ownedHudEnv(),
      isOwnerAliveFn: async () => true,
      readHudLeaderOwnerFn: () => 'unknown',
      isSessionAttachedFn: () => false,
      listCurrentWindowPanesFn: () => ownedHudPanes(),
      readHudHookHealthFn: () => {
        hookChecks += 1;
        return hookChecks === 1 ? 'healthy' : 'repair_needed';
      },
      readAllStateFn: async () => ({
        ...emptyCtx(),
        ultragoal: {
          active: true,
          status: 'in_progress',
          total: 1,
          complete: 0,
          pending: 0,
          inProgress: 1,
          failed: 0,
          reviewBlocked: 0,
          needsUserDecision: 0,
          progressTotal: 1,
        },
      }),
      readHudLayoutProjectionFn: async () => ({ ultragoalActive: true, teamWorkerCount: 0 }),
      readHudConfigFn: async () => ({ preset: 'focused', git: { display: 'repo-branch' }, statusLine: { preset: 'focused' } }),
      renderHudFn: () => 'frame',
      resizeTmuxPaneFn: () => { resizes += 1; return true; },
      registerHudResizeHookFn: () => { hookWrites += 1; return true; },
      reconcileTmuxHudFn: async () => { repairs += 1; },
      closeOwnedPaneFn: () => { closes += 1; },
      runAuthorityTickFn: async () => {
        authorityCalls += 1;
        if (authorityCalls === 2) secondAuthority.resolve();
      },
      writeStdout: () => {},
      writeStderr: () => {},
      registerSigint: (handler) => { sigintHandler = handler; },
      setIntervalFn: (handler) => {
        timerTick = handler;
        return ({}) as ReturnType<typeof setInterval>;
      },
      clearIntervalFn: () => {},
    });

    await flush();
    tick(timerTick);
    await withTimeout(secondAuthority.promise, 'unknown owner tick should remain observational');
    sigintHandler?.();
    await promise;

    assert.equal(hookChecks, 2);
    assert.equal(repairs, 0);
    assert.equal(resizes, 0);
    assert.equal(hookWrites, 0);
    assert.equal(closes, 0);
  });

  it('backs off failed direct resizes of an enlarged attached HUD along with fallback repair',
    () => checkPersistentMismatch(false));

  it('backs off successful direct resizes when the attached HUD stays enlarged',
    () => checkPersistentMismatch(true));

  async function checkPersistentMismatch(resizeSucceeded: boolean) {
    let stop: (() => void) | undefined;
    let timerTick: (() => void) | undefined;
    const attempts: string[] = [];
    const panes = ownedHudPanes(28);
    for (const pane of panes) {
      pane.windowHeight = 58;
      pane.windowWidth = pane.paneWidth = 209;
    }
    Object.assign(panes[0]!, { paneHeight: 29, paneBottom: 28 });
    Object.assign(panes[1]!, { paneTop: 30, paneBottom: 57 });
    const promise = runWatchMode('/repo', WATCH_FLAGS, {
      isTTY: true,
      env: ownedHudEnv(),
      isOwnerAliveFn: async () => true,
      readHudLeaderOwnerFn: () => 'current',
      isSessionAttachedFn: () => true,
      listCurrentWindowPanesFn: () => panes,
      readHudHookHealthFn: () => 'healthy',
      isHudOwnerCurrentFn: () => true,
      readAllStateFn: async () => emptyCtx(),
      readHudConfigFn: async () => ({ preset: 'focused', git: { display: 'repo-branch' }, statusLine: { preset: 'focused' } }),
      renderHudFn: () => 'frame',
      resizeTmuxPaneFn: (id, height) => { attempts.push(`${id}:${height}`); return resizeSucceeded; },
      registerHudResizeHookFn: () => true,
      clearTmuxPaneHistoryFn: () => true,
      reconcileTmuxHudFn: async () => { attempts.push('repair'); return false; },
      runAuthorityTickFn: async () => {},
      writeStdout: text => { if (text.includes('\x1b[2J')) attempts.push('clear'); },
      writeStderr: assert.fail,
      registerSigint: handler => { stop = handler; },
      setIntervalFn: handler => {
        timerTick = handler;
        return {} as ReturnType<typeof setInterval>;
      },
      clearIntervalFn: () => {},
    });
    try {
      await flush();
      tick(timerTick);
      await flush();
      const attempt = resizeSucceeded ? ['clear', '%2:2'] : ['clear', '%2:2', 'repair'];
      const twice = [...attempt, ...attempt];
      assert.deepEqual(attempts, twice);
      skewMs += 1000;
      timerTick?.();
      await flush();
      assert.deepEqual(attempts, twice);
      tick(timerTick);
      await flush();
      assert.deepEqual(attempts, [...twice, ...attempt]);
    } finally {
      stop?.();
      await promise;
    }
  }

  it('backs off identical failed detached repair attempts', async () => {
    let sigintHandler: (() => void) | undefined;
    let timerTick: (() => void) | undefined;
    let repairs = 0;
    let authorityCalls = 0;
    const secondAuthority = deferred();
    const secondRepair = deferred();

    const promise = runWatchMode('/repo', WATCH_FLAGS, {
      isTTY: true,
      env: ownedHudEnv(),
      isOwnerAliveFn: async () => true,
      readHudLeaderOwnerFn: () => 'current',
      isSessionAttachedFn: () => false,
      listCurrentWindowPanesFn: () => ownedHudPanes(),
      readHudHookHealthFn: () => 'repair_needed',
      readAllStateFn: async () => emptyCtx(),
      readHudLayoutProjectionFn: async () => ({ ultragoalActive: false, teamWorkerCount: 0 }),
      readHudConfigFn: async () => ({ preset: 'focused', git: { display: 'repo-branch' }, statusLine: { preset: 'focused' } }),
      renderHudFn: () => 'frame',
      reconcileTmuxHudFn: async () => {
        repairs += 1;
        if (repairs === 2) secondRepair.resolve();
        return false;
      },
      runAuthorityTickFn: async () => {
        authorityCalls += 1;
        if (authorityCalls === 2) secondAuthority.resolve();
      },
      writeStdout: () => {},
      writeStderr: () => {},
      registerSigint: (handler) => { sigintHandler = handler; },
      setIntervalFn: (handler) => {
        timerTick = handler;
        return ({}) as ReturnType<typeof setInterval>;
      },
      clearIntervalFn: () => {},
    });

    await flush();
    assert.equal(repairs, 1);
    timerTick?.();
    await flush();
    assert.equal(repairs, 1);
    await new Promise((resolve) => setTimeout(resolve, 1_050));
    timerTick?.();
    await withTimeout(secondRepair.promise, 'failed repair should retry after backoff');
    sigintHandler?.();
    await promise;

    assert.equal(repairs, 2);
  });

  it('reuses session attachment from the pane snapshot without a separate probe', async () => {
    let sigintHandler: (() => void) | undefined;
    let timerTick: (() => void) | undefined;
    let stateReads = 0;
    let projectionReads = 0;
    const panes = ownedHudPanes();
    for (const pane of panes) pane.sessionAttached = false;

    const promise = runWatchMode('/repo', WATCH_FLAGS, {
      isTTY: true,
      env: ownedHudEnv(),
      isOwnerAliveFn: async () => true,
      readHudLeaderOwnerFn: () => 'current',
      listCurrentWindowPanesFn: () => panes,
      readHudHookHealthFn: () => 'healthy',
      readAllStateFn: async () => { stateReads += 1; return emptyCtx(); },
      readHudLayoutProjectionFn: async () => { projectionReads += 1; return { ultragoalActive: false, teamWorkerCount: 0 }; },
      readHudConfigFn: async () => ({ preset: 'focused', git: { display: 'repo-branch' }, statusLine: { preset: 'focused' } }),
      renderHudFn: () => 'frame',
      registerHudResizeHookFn: () => true,
      reconcileTmuxHudFn: async () => {},
      runAuthorityTickFn: async () => {},
      writeStdout: () => {},
      writeStderr: () => {},
      registerSigint: handler => { sigintHandler = handler; },
      setIntervalFn: handler => { timerTick = handler; return {} as ReturnType<typeof setInterval>; },
      clearIntervalFn: () => {},
    });

    await flush();
    assert.equal(stateReads, 1, 'first render reads state while attached by default');

    tick(timerTick);
    await flush();
    assert.equal(stateReads, 1, 'detached snapshot skips full state reads without falling back to an attached probe');
    assert.equal(projectionReads, 1, 'detached snapshot uses the layout projection');

    for (const pane of panes) pane.sessionAttached = true;
    tick(timerTick);
    await flush();
    assert.equal(stateReads, 2, 'reattached snapshot resumes full state reads');

    sigintHandler?.();
    await promise;
  });

  it('skips render-only work while detached but keeps the authority tick running', async () => {
    const writes: string[] = [];
    let stateReads = 0;
    let authorityCalls = 0;
    let attachmentQueries = 0;
    let sigintHandler: (() => void) | undefined;
    let timerTick: (() => void) | undefined;
    const secondAuthorityStarted = deferred();

    const promise = runWatchMode('/tmp', WATCH_FLAGS, {
      isTTY: true,
      env: {},
      isSessionAttachedFn: () => {
        attachmentQueries += 1;
        return false;
      },
      readAllStateFn: async () => {
        stateReads += 1;
        return emptyCtx();
      },
      readHudConfigFn: async () => ({ preset: 'focused', git: { display: 'repo-branch' }, statusLine: { preset: 'focused' } }),
      renderHudFn: () => 'frame',
      runAuthorityTickFn: async () => {
        authorityCalls += 1;
        if (authorityCalls === 2) secondAuthorityStarted.resolve();
      },
      writeStdout: (text) => { writes.push(text); },
      writeStderr: () => {},
      registerSigint: (handler) => { sigintHandler = handler; },
      setIntervalFn: (handler) => {
        timerTick = handler;
        return ({}) as ReturnType<typeof setInterval>;
      },
      clearIntervalFn: () => {},
    });

    await flush();
    assert.ok(timerTick, 'interval tick should be registered');
    tick(timerTick);
    await withTimeout(secondAuthorityStarted.promise, 'second authority tick should run while detached');
    sigintHandler?.();
    await promise;

    // The very first frame renders unconditionally so an attached client (or a
    // first render before any detach) never sees an empty pane.
    assert.equal(stateReads, 1, 'detached ticks must not re-read HUD state');
    assert.equal(authorityCalls, 2, 'authority tick must keep running while detached');
    assert.ok(attachmentQueries >= 2, 'attachment must be queried each tick');
    assert.equal(writes.filter((chunk) => chunk.includes('frame')).length, 1, 'only the first frame may be written while detached');
  });

  it('renders immediately on the first tick after a client reattaches', async () => {
    const writes: string[] = [];
    let stateReads = 0;
    let sigintHandler: (() => void) | undefined;
    let timerTick: (() => void) | undefined;
    const thirdReadStarted = deferred();
    const secondReadDone = deferred();

    let attached = false;
    const promise = runWatchMode('/tmp', WATCH_FLAGS, {
      isTTY: true,
      env: {},
      isSessionAttachedFn: () => attached,
      readAllStateFn: async () => {
        stateReads += 1;
        if (stateReads === 2) secondReadDone.resolve();
        if (stateReads === 3) thirdReadStarted.resolve();
        return emptyCtx();
      },
      readHudConfigFn: async () => ({ preset: 'focused', git: { display: 'repo-branch' }, statusLine: { preset: 'focused' } }),
      renderHudFn: () => `frame:${stateReads}`,
      runAuthorityTickFn: async () => {},
      writeStdout: (text) => { writes.push(text); },
      writeStderr: () => {},
      registerSigint: (handler) => { sigintHandler = handler; },
      setIntervalFn: (handler) => {
        timerTick = handler;
        return ({}) as ReturnType<typeof setInterval>;
      },
      clearIntervalFn: () => {},
    });

    await flush();
    // Detached tick: suppressed render.
    attached = false;
    tick(timerTick);
    await flush();
    assert.equal(stateReads, 1, 'detached tick must not read state');

    // Reattach: the next tick renders immediately with fresh state.
    attached = true;
    tick(timerTick);
    await withTimeout(secondReadDone.promise, 'reattached tick must render immediately');
    sigintHandler?.();
    await promise;

    assert.equal(stateReads, 2);
    assert.ok(writes.some((chunk) => chunk.includes('frame:2')), 'reattached frame must be written');
  });

  it('keeps rendering every tick while attached (no behavior change when attached)', async () => {
    const writes: string[] = [];
    let stateReads = 0;
    let sigintHandler: (() => void) | undefined;
    let timerTick: (() => void) | undefined;
    const thirdReadStarted = deferred();

    const promise = runWatchMode('/tmp', WATCH_FLAGS, {
      isTTY: true,
      env: {},
      isSessionAttachedFn: () => true,
      readAllStateFn: async () => {
        stateReads += 1;
        if (stateReads === 3) thirdReadStarted.resolve();
        return emptyCtx();
      },
      readHudConfigFn: async () => ({ preset: 'focused', git: { display: 'repo-branch' }, statusLine: { preset: 'focused' } }),
      renderHudFn: () => 'frame',
      runAuthorityTickFn: async () => {},
      writeStdout: (text) => { writes.push(text); },
      writeStderr: () => {},
      registerSigint: (handler) => { sigintHandler = handler; },
      setIntervalFn: (handler) => {
        timerTick = handler;
        return ({}) as ReturnType<typeof setInterval>;
      },
      clearIntervalFn: () => {},
    });

    await flush();
    tick(timerTick);
    tick(timerTick);
    await withTimeout(thirdReadStarted.promise, 'attached ticks must keep rendering');
    sigintHandler?.();
    await promise;

    assert.equal(stateReads, 3);
    assert.equal(writes.filter((chunk) => chunk.includes('frame')).length, 3);
  });

  it('fails open and renders when the attachment probe throws', async () => {
    const writes: string[] = [];
    let stateReads = 0;
    let sigintHandler: (() => void) | undefined;
    let timerTick: (() => void) | undefined;
    const secondReadStarted = deferred();

    const promise = runWatchMode('/tmp', WATCH_FLAGS, {
      isTTY: true,
      env: {},
      isSessionAttachedFn: () => {
        throw new Error('no server running');
      },
      readAllStateFn: async () => {
        stateReads += 1;
        if (stateReads === 2) secondReadStarted.resolve();
        return emptyCtx();
      },
      readHudConfigFn: async () => ({ preset: 'focused', git: { display: 'repo-branch' }, statusLine: { preset: 'focused' } }),
      renderHudFn: () => 'frame',
      runAuthorityTickFn: async () => {},
      writeStdout: (text) => { writes.push(text); },
      writeStderr: () => {},
      registerSigint: (handler) => { sigintHandler = handler; },
      setIntervalFn: (handler) => {
        timerTick = handler;
        return ({}) as ReturnType<typeof setInterval>;
      },
      clearIntervalFn: () => {},
    });

    await flush();
    tick(timerTick);
    await withTimeout(secondReadStarted.promise, 'failing probe must fall back to rendering');
    sigintHandler?.();
    await promise;

    assert.equal(stateReads, 2);
  });

  it('does not clear the terminal or write control sequences while detached', async () => {
    const writes: string[] = [];
    let sigintHandler: (() => void) | undefined;
    let timerTick: (() => void) | undefined;
    const secondAuthority = deferred();

    let authorityCalls = 0;
    const promise = runWatchMode('/tmp', WATCH_FLAGS, {
      isTTY: true,
      env: {},
      isSessionAttachedFn: () => false,
      readAllStateFn: async () => emptyCtx(),
      readHudConfigFn: async () => ({ preset: 'focused', git: { display: 'repo-branch' }, statusLine: { preset: 'focused' } }),
      renderHudFn: () => 'frame',
      runAuthorityTickFn: async () => {
        authorityCalls += 1;
        if (authorityCalls === 2) secondAuthority.resolve();
      },
      writeStdout: (text) => { writes.push(text); },
      writeStderr: () => {},
      registerSigint: (handler) => { sigintHandler = handler; },
      setIntervalFn: (handler) => {
        timerTick = handler;
        return ({}) as ReturnType<typeof setInterval>;
      },
      clearIntervalFn: () => {},
    });

    await flush();
    tick(timerTick);
    await withTimeout(secondAuthority.promise, 'second detached tick should complete');
    sigintHandler?.();
    await promise;

    // Only the initial hide-cursor + first-frame clear, never a per-tick '\x1b[H' repaint.
    assert.equal(writes.filter((chunk) => chunk === '\x1b[H').length, 0, 'detached ticks must not repaint');
  });
  it('binds the default attachment probe to the injected env, not inherited process.env', async () => {
    // Regression for the review blocker on PR #3579: the default
    // isSessionAttachedFn used the inherited process.env, so a test (or any
    // caller) that injects env: {} while running inside tmux still consulted
    // the ambient TMUX/TMUX_PANE and could suppress renders. The default probe
    // must see only dependencies.env.
    const previousTmux = process.env.TMUX;
    const previousTmuxPane = process.env.TMUX_PANE;
    let stateReads = 0;
    let sigintHandler: (() => void) | undefined;
    let timerTick: (() => void) | undefined;
    const secondReadDone = deferred();

    process.env.TMUX = '/tmp/tmux-1000/default,1,0';
    process.env.TMUX_PANE = '%7';

    let promise: Promise<void>;
    try {
      promise = runWatchMode('/tmp', WATCH_FLAGS, {
        isTTY: true,
        // Injected env has no TMUX: the default probe must treat this as
        // attached even though process.env still carries tmux variables.
        env: {},
        readAllStateFn: async () => {
          stateReads += 1;
          if (stateReads === 2) secondReadDone.resolve();
          return emptyCtx();
        },
        readHudConfigFn: async () => ({ preset: 'focused', git: { display: 'repo-branch' }, statusLine: { preset: 'focused' } }),
        renderHudFn: () => 'frame',
        runAuthorityTickFn: async () => {},
        writeStdout: () => {},
        writeStderr: () => {},
        registerSigint: (handler) => { sigintHandler = handler; },
        setIntervalFn: (handler) => {
          timerTick = handler;
          return ({}) as ReturnType<typeof setInterval>;
        },
        clearIntervalFn: () => {},
      });

      await flush();
      assert.ok(timerTick, 'interval tick should be registered');
      // Second tick must render: injected env has no TMUX, so the default
      // probe must answer "attached" regardless of the ambient tmux env.
      tick(timerTick);
      await withTimeout(secondReadDone.promise, 'injected env (no TMUX) must keep rendering despite inherited tmux env');
      sigintHandler?.();
      await promise;
    } finally {
      if (typeof previousTmux === 'string') process.env.TMUX = previousTmux;
      else delete process.env.TMUX;
      if (typeof previousTmuxPane === 'string') process.env.TMUX_PANE = previousTmuxPane;
      else delete process.env.TMUX_PANE;
    }

    assert.equal(stateReads, 2, 'ticks under an injected non-tmux env must keep rendering');
  });

  it('suppresses detached renders through the injected env when it describes tmux', async () => {
    // The mirror case: an injected env that DOES describe tmux must drive
    // suppression, proving the default probe reads dependencies.env (and not
    // merely "always attached because tests run without ambient tmux").
    const execStubHome = process.env.HOME;
    let attachmentProbes = 0;
    let stateReads = 0;
    let sigintHandler: (() => void) | undefined;
    let timerTick: (() => void) | undefined;
    const secondAuthority = deferred();
    let authorityCalls = 0;

    // Point PATH at a fake tmux that answers session_attached=0 for any pane,
    // so the default probe (which shells out to tmux) observes "detached".
    const fakeBin = await mkdtemp(join(tmpdir(), 'omx-hud-env-bind-'));
    const tmuxPath = join(fakeBin, 'tmux');
    await writeFile(tmuxPath, '#!/bin/sh\nif [ "$1" = "display-message" ]; then printf \'0\\n\'; exit 0; fi\nexit 0\n');
    await chmod(tmuxPath, 0o755);
    const previousPath = process.env.PATH;

    let promise: Promise<void>;
    try {
      process.env.PATH = `${fakeBin}${delimiter}${previousPath ?? ''}`;
      // Track probe executions by observing state reads: suppressed ticks do
      // not read state, so the only way tick 2 completes without a second
      // read is a detached answer from the injected env.
      promise = runWatchMode('/tmp', WATCH_FLAGS, {
        isTTY: true,
        env: { TMUX: '/tmp/tmux-1000/default,1,0', TMUX_PANE: '%7', CI: '1', PATH: process.env.PATH, HOME: execStubHome ?? '' },
        readAllStateFn: async () => {
          stateReads += 1;
          return emptyCtx();
        },
        readHudConfigFn: async () => ({ preset: 'focused', git: { display: 'repo-branch' }, statusLine: { preset: 'focused' } }),
        renderHudFn: () => 'frame',
        runAuthorityTickFn: async () => {
          authorityCalls += 1;
          attachmentProbes += 1;
          if (authorityCalls === 2) secondAuthority.resolve();
        },
        writeStdout: () => {},
        writeStderr: () => {},
        registerSigint: (handler) => { sigintHandler = handler; },
        setIntervalFn: (handler) => {
          timerTick = handler;
          return ({}) as ReturnType<typeof setInterval>;
        },
        clearIntervalFn: () => {},
      });

      await flush();
      assert.ok(timerTick, 'interval tick should be registered');
      tick(timerTick);
      await withTimeout(secondAuthority.promise, 'second detached tick should complete without a state read');
      sigintHandler?.();
      await promise;
    } finally {
      process.env.PATH = previousPath;
      await rm(fakeBin, { recursive: true, force: true });
    }

    assert.equal(stateReads, 1, 'detached ticks under an injected tmux env must not re-read HUD state');
    assert.ok(attachmentProbes >= 2, 'authority tick must keep running while detached');
  });
});
