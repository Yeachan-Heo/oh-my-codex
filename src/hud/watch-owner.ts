import { execFileSync } from 'node:child_process';
import { resolveTmuxBinaryForPlatform } from '../utils/platform-command.js';
import {
  classifySessionStateLiveness,
  readSessionPointer,
  resolveSessionPointerContext,
  type SessionState,
} from '../hooks/session.js';
import { VERIFIED_SESSION_BINDING_FIELDS } from '../mcp/state-paths.js';
import { killTmuxPaneIfCurrent, parseCanonicalTmuxPaneId, type TmuxPaneSnapshot } from './tmux.js';

function sessionStateMatchesOwnerId(state: SessionState, sessionId: string): boolean {
  return VERIFIED_SESSION_BINDING_FIELDS.some((field) => {
    const candidate = state[field];
    return typeof candidate === 'string' && candidate.trim() === sessionId;
  });
}

/** Unknown/replaced state is not proof that this watcher's owner has exited. */
export function createHudOwnerAliveProbe(
  env: NodeJS.ProcessEnv,
  deps: {
    readPointer?: typeof readSessionPointer;
    classify?: typeof classifySessionStateLiveness;
    execTmuxSync?: (args: string[]) => string;
  } = {},
): (cwd: string, observedPanes?: readonly TmuxPaneSnapshot[]) => Promise<boolean> {
  let owner: SessionState | undefined;
  const sessionId = env.OMX_SESSION_ID?.trim();
  const leader = parseCanonicalTmuxPaneId(env.OMX_TMUX_HUD_LEADER_PANE);
  const hud = parseCanonicalTmuxPaneId(env.TMUX_PANE);
  return async (cwd, observedPanes) => {
    if (!env.TMUX || env.OMX_TMUX_HUD_OWNER !== '1' || !leader || !hud || leader === hud) return true;
    // The watch loop already validated this tick's current window snapshot.
    // If both panes are live in it, no whole-server probe is needed. Owner
    // state still decides whether the session itself has died.
    const observedLivePanes = observedPanes
      ? (() => {
          const livePaneIds = new Set(
            observedPanes.filter(pane => pane.paneDead !== true).map(pane => pane.paneId),
          );
          return livePaneIds.has(leader) && livePaneIds.has(hud);
        })()
      : false;
    if (!observedLivePanes) {
      try {
        const exec = deps.execTmuxSync ?? ((args: string[]) => execFileSync(
          resolveTmuxBinaryForPlatform() || 'tmux', args,
          { env, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 1000, windowsHide: true },
        ));
        // Query the whole server: moving a leader to another window is not exit.
        // Require a complete, valid snapshot containing this HUD before reaping.
        const rows = exec(['list-panes', '-a', '-F', '#{pane_id}\t#{pane_dead}']).trim().split('\n');
        if (rows.every(row => /^%\d+\t[01]$/.test(row)) && rows.includes(`${hud}\t0`)) {
          if (!rows.includes(`${leader}\t0`)) return false;
        }
      } catch {
        // A failed tmux query is not evidence of a closed pane; try owner state.
      }
    }
    if (!sessionId) return true;
    try {
      const pointer = await (deps.readPointer ?? readSessionPointer)(resolveSessionPointerContext(cwd, env));
      const state = pointer.state;
      if (state && ['usable', 'stale-dead', 'identity-indeterminate'].includes(pointer.status)
        && Number.isSafeInteger(state.pid) && state.pid > 0
        && sessionStateMatchesOwnerId(state, sessionId)
        && (!state.tmux_pane_id || state.tmux_pane_id === leader)) {
        owner = state;
        // Only a reported death needs confirmation before reaping the HUD.
        if (pointer.status !== 'stale-dead') return true;
      }
      // Retain the exact owner across pointer removal/replacement at shutdown.
      // This also avoids reaping a still-running sibling that shares the cwd.
      return !owner || (deps.classify ?? classifySessionStateLiveness)(owner) !== 'stale-dead';
    } catch {
      return true;
    }
  };
}

export function closeOwnedHudPane(env: NodeJS.ProcessEnv): void {
  const paneId = parseCanonicalTmuxPaneId(env.TMUX_PANE);
  if (!env.TMUX || env.OMX_TMUX_HUD_OWNER !== '1' || !paneId
    || paneId === env.OMX_TMUX_HUD_LEADER_PANE) return;
  // Removing only our process's pane also handles remain-on-exit. A respawned
  // pane or a shell hosting a manually started watcher is never killed.
  killTmuxPaneIfCurrent(paneId, String(process.pid));
}
