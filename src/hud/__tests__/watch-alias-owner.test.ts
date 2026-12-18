import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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

async function withTimeout<T>(promise: Promise<T>, message: string, timeoutMs = 1000): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(message)), timeoutMs);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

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

function ownedPanesWithAlias(aliasSessionId: string): TmuxPaneSnapshot[] {
  return [
    {
      paneId: '%1', currentCommand: 'codex', startCommand: 'codex', panePid: '101',
      sessionId: '$1', windowId: '@1', paneLeft: 0, paneTop: 0, paneWidth: 80,
      paneHeight: 20, paneBottom: 19, windowWidth: 80, windowHeight: 23,
    },
    {
      paneId: '%2', currentCommand: 'node', panePid: '102', sessionId: '$1', windowId: '@1',
      startCommand: `exec env OMX_SESSION_ID='${aliasSessionId}' OMX_TMUX_HUD_OWNER='1' OMX_TMUX_HUD_LEADER_PANE='%1' node omx hud --watch`,
      paneLeft: 0, paneTop: 21, paneWidth: 80, paneHeight: 2,
      paneBottom: 22, windowWidth: 80, windowHeight: 23,
    },
  ];
}

describe('HUD watch verified session alias ownership', () => {
  it('keeps an alias-tagged HUD watcher alive when the leader pane is owned by the canonical session', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-hud-watch-alias-'));
    const root = join(cwd, '.omx', 'state');
    await mkdir(root, { recursive: true });
    await writeFile(join(root, 'session.json'), JSON.stringify({
      session_id: 'omx-canonical',
      native_session_id: 'codex-native-alias',
      cwd,
      state_root: root,
    }));

    let sigintHandler: (() => void) | undefined;
    let timerTick: (() => void) | undefined;
    let closed = false;
    const probedOwners: string[] = [];
    const hookOwnerIds: Array<string | undefined> = [];
    const firstHook = deferred();

    const promise = runWatchMode(cwd, WATCH_FLAGS, {
      isTTY: true,
      env: {
        TMUX: '/private/tmux-501/default,1,0',
        TMUX_PANE: '%2',
        OMX_SESSION_ID: 'codex-native-alias',
        OMX_STATE_ROOT: cwd,
        [OMX_TMUX_HUD_OWNER_ENV]: '1',
        [OMX_TMUX_HUD_LEADER_PANE_ENV]: '%1',
      },
      resolveWatchCwdFn: () => cwd,
      isOwnerAliveFn: async () => true,
      listCurrentWindowPanesFn: () => ownedPanesWithAlias('codex-native-alias'),
      readHudLeaderOwnerFn: (_leaderPaneId, ownerId) => {
        probedOwners.push(ownerId);
        return ownerId === 'omx-canonical' ? 'current' : 'mismatch';
      },
      readHudHookHealthFn: (input) => {
        hookOwnerIds.push(input.env?.OMX_SESSION_ID);
        firstHook.resolve();
        return 'healthy';
      },
      readAllStateFn: async () => emptyCtx(),
      readHudConfigFn: async () => ({ preset: 'focused', git: { display: 'repo-branch' }, statusLine: { preset: 'focused' } }),
      renderHudFn: () => 'frame',
      isSessionAttachedFn: () => true,
      closeOwnedPaneFn: () => { closed = true; },
      runAuthorityTickFn: async () => {},
      writeStdout: () => {},
      writeStderr: () => {},
      registerSigint: handler => { sigintHandler = handler; },
      setIntervalFn: handler => { timerTick = handler; return {} as ReturnType<typeof setInterval>; },
      clearIntervalFn: () => {},
    });

    try {
      const outcome = await withTimeout(Promise.race([
        firstHook.promise.then(() => 'healthy' as const),
        promise.then(() => 'stopped' as const),
      ]), 'first watch tick did not finish');

      assert.equal(outcome, 'healthy', 'alias-tagged HUD watcher must not close itself as owner-mismatched');
      assert.equal(closed, false, 'alias-tagged HUD watcher must not close its owned pane');
      assert.ok(probedOwners.includes('omx-canonical'), 'leader ownership must be checked with the canonical session id');
      assert.ok(hookOwnerIds.length > 0, 'hook health must be evaluated for the healthy HUD');
      assert.ok(hookOwnerIds.every((ownerId) => ownerId === 'omx-canonical'), 'hook health must use the canonical session id');
      assert.ok(timerTick, 'watch interval should remain registered');

      tick(timerTick);
      await flush();
    } finally {
      sigintHandler?.();
      await withTimeout(promise, 'watcher did not stop');
      await rm(cwd, { recursive: true, force: true });
    }
  });
});
