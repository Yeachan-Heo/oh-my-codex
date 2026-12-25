import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it } from 'node:test';

const watcherScript = new URL('../../../dist/scripts/notify-fallback-watcher.js', import.meta.url).pathname;
const notifyHook = new URL('../../../dist/scripts/notify-hook.js', import.meta.url).pathname;
const hasTmux = spawnSync('tmux', ['-V']).status === 0;

function buildCleanNotifyEnv(overrides: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  return {
    ...process.env,
    OMX_TEAM_WORKER: '',
    OMX_TEAM_INTERNAL_WORKER: '',
    OMX_TEAM_STATE_ROOT: '',
    OMX_TEAM_LEADER_CWD: '',
    OMX_MODEL_INSTRUCTIONS_FILE: '',
    OMX_ROOT: '',
    OMX_STATE_ROOT: '',
    OMX_SOURCE_CWD: '',
    OMX_STARTUP_CWD: '',
    OMX_SESSION_ID: '',
    CODEX_SESSION_ID: '',
    TMUX: '',
    TMUX_PANE: '',
    ...overrides,
  };
}

it('accepts the matching Ralph pane authority and sends the first continue steer', { skip: !hasTmux }, async () => {
  const wd = await mkdtemp(join(tmpdir(), 'omx-ralph-real-tmux-'));
  const home = await mkdtemp(join(tmpdir(), 'omx-ralph-real-tmux-home-'));
  const tmuxDir = await mkdtemp(join(tmpdir(), 'omx-ralph-real-tmux-sock-'));
  const tmuxEnv = { ...process.env, TMUX_TMPDIR: tmuxDir, HOME: home };
  const tmux = (args: string[]) => execFileSync('tmux', args, { encoding: 'utf-8', env: tmuxEnv }).trim();
  try {
    const stateDir = join(wd, '.omx', 'state');
    await mkdir(stateDir, { recursive: true });
    const keepalive = join(wd, 'keepalive');
    await writeFile(keepalive, '#!/bin/sh\nexec sleep 300\n');
    await chmod(keepalive, 0o755);
    const paneId = tmux(['new-session', '-d', '-P', '-F', '#{pane_id}', '-s', 'ralph-live', '-x', '80', '-y', '20', keepalive]);
    tmux(['set-option', '-p', '-t', paneId, '@omx_ralph_pane_owner_id', 'ralph:owner']);
    // tmux may briefly report the launching shell or server as pane_current_command
    // before the start command execs. Wait until the pane is actually running the
    // script's final command so the snapshot matches the watcher authority check.
    const display = (format: string) => tmux(['display-message', '-p', '-t', paneId, format]);
    const readPaneAuthority = () => ({
      pane_id: display('#{pane_id}'),
      pane_pid: display('#{pane_pid}'),
      session_name: display('#{session_name}'),
      session_id: display('#{session_id}'),
      window_id: display('#{window_id}'),
      pane_current_command: display('#{pane_current_command}'),
      pane_start_command: display('#{pane_start_command}'),
    });
    const authorityDeadline = Date.now() + 10_000;
    let paneAuthority = readPaneAuthority();
    const paneCommandName = (command: string) => command.replace(/^.*[/\\]/, '');
    while (paneCommandName(paneAuthority.pane_current_command) !== 'sleep') {
      if (Date.now() >= authorityDeadline) {
        throw new Error(`tmux pane did not reach sleep command: ${paneAuthority.pane_current_command || '<empty>'}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
      paneAuthority = readPaneAuthority();
    }
    const { pane_id, pane_pid, session_name, session_id, window_id, pane_current_command, pane_start_command } = paneAuthority;
    await writeFile(join(stateDir, 'ralph-state.json'), JSON.stringify({
      active: true,
      current_phase: 'executing',
      tmux_pane_id: pane_id,
      tmux_pane_pid: Number(pane_pid),
      tmux_session_name: session_name,
      tmux_session_id: session_id,
      tmux_window_id: window_id,
      tmux_pane_owner_id: 'ralph:owner',
      tmux_pane_current_command: pane_current_command,
      tmux_pane_start_command: pane_start_command,
    }));
    await writeFile(join(stateDir, 'hud-state.json'), JSON.stringify({
      last_progress_at: new Date(Date.now() - 61_000).toISOString(),
    }));
    await writeFile(join(stateDir, 'notify-fallback-state.json'), JSON.stringify({
      ralph_continue_steer: { last_sent_at: '' },
    }));

    const run = spawnSync(
      process.execPath,
      [watcherScript, '--once', '--cwd', wd, '--notify-script', notifyHook, '--poll-ms', '50'],
      {
        cwd: wd,
        encoding: 'utf-8',
        timeout: 15_000,
        env: buildCleanNotifyEnv({ HOME: home, TMUX_TMPDIR: tmuxDir }),
      },
    );
    assert.equal(run.status, 0, run.stderr || run.stdout);

    const watcherState = JSON.parse(await readFile(join(stateDir, 'notify-fallback-state.json'), 'utf-8'));
    assert.equal(watcherState.ralph_continue_steer?.last_reason, 'sent', JSON.stringify(watcherState.ralph_continue_steer));
    assert.match(watcherState.ralph_continue_steer?.last_sent_at ?? '', /^\d{4}-\d{2}-\d{2}T/);
  } finally {
    try { tmux(['kill-server']); } catch {}
    await rm(wd, { recursive: true, force: true });
    await rm(home, { recursive: true, force: true });
    await rm(tmuxDir, { recursive: true, force: true });
  }
});
