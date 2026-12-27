import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { defaultProcessInspectionProvider } from '../../hooks/session.js';

const watcherScript = new URL('../../../dist/scripts/notify-fallback-watcher.js', import.meta.url).pathname;
const notifyHook = new URL('../../../dist/scripts/notify-hook.js', import.meta.url).pathname;
const AUTO_NUDGE_RESPONSE = 'continue with the current task only if it is already authorized';

function buildCleanNotifyEnv(overrides: Record<string, string> = {}): NodeJS.ProcessEnv {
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

async function writeJson(path: string, value: unknown): Promise<void> {
  await mkdir(join(path, '..'), { recursive: true });
  await writeFile(path, JSON.stringify(value, null, 2));
}

function liveTestSessionState(cwd: string, sessionId: string): Record<string, unknown> {
  const observation = defaultProcessInspectionProvider.observeProcess(process.pid, process.platform);
  assert.equal(observation.kind, 'identity', `expected process identity for pid ${process.pid}`);
  return {
    session_id: sessionId,
    cwd,
    pid: process.pid,
    platform: process.platform,
    identity_schema_version: 2,
    process_identity: observation.identity,
  };
}

function defaultAutoNudgePattern(targetPane: string): RegExp {
  return new RegExp(
    `send-keys -t ${targetPane} -l ${AUTO_NUDGE_RESPONSE.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&')} \\[OMX_TMUX_INJECT\\]`,
  );
}

function buildFakeTmux(tmuxLogPath: string): string {
  return `#!/usr/bin/env bash
set -eu
echo "$@" >> "${tmuxLogPath}"
cmd="$1"
shift || true
if [[ "$cmd" == "list-panes" && "$*" == *"#{pane_id} #{pane_pid}"* ]]; then
  printf '%%7 99999\\n'
  printf '%%1 1234\\n'
  exit 0
fi
if [[ "$cmd" == "list-panes" && "$#" -ge 3 && "$1" == "-a" && "$2" == "-F" ]]; then
  printf '%%42\\t0\\t4242\\n'
  printf '%%7\\t0\\t99999\\n'
  printf '%%1\\t0\\t1234\\n'
  exit 0
fi
if [[ "$cmd" == "show-option" && "\${@: -1}" == "@omx_ralph_pane_owner_id" ]]; then
  printf '%s\\n' 'ralph:owner'
  exit 0
fi
if [[ "$cmd" == "show-option" && "\${@: -1}" == "@omx_team_pane_owner_id" ]]; then
  printf '%s\\n' 'owner1'
  exit 0
fi
if [[ "$cmd" == "capture-pane" ]]; then
  exit 0
fi
if [[ "$cmd" == "display-message" ]]; then
  target=""
  fmt=""
  while [[ "$#" -gt 0 ]]; do
    case "$1" in
      -t)
        shift
        target="$1"
        ;;
      *)
        fmt="$1"
        ;;
    esac
    shift || true
  done
  if [[ "$fmt" == "#{pane_in_mode}" ]]; then
    echo "0"
    exit 0
  fi
  if [[ "$fmt" == "#{pane_id}" ]]; then
    echo "\${target:-%42}"
    exit 0
  fi
  if [[ "$fmt" == "#{pane_current_path}" ]]; then
    dirname "${tmuxLogPath}"
    exit 0
  fi
  if [[ "$fmt" == *"#{pane_id}"* && "$fmt" == *"#{session_id}"* && "$fmt" == *"#{window_id}"* ]]; then
    printf '%s\\037%s\\037%s\\037%s\\037%s\\037%s\\037%s\\037%s\\n' '%42' '4242' 'session-test' '$7' '@9' 'owner1' 'codex' 'codex'
    exit 0
  fi
  if [[ "$fmt" == "#{pane_current_command}" ]]; then
    echo "codex"
    exit 0
  fi
  if [[ "$fmt" == "#{pane_start_command}" ]]; then
    echo "codex"
    exit 0
  fi
  if [[ "$fmt" == "#S" ]]; then
    echo "\${OMX_TEST_TMUX_SESSION_NAME:-session-test}"
    exit 0
  fi
  exit 0
fi
if [[ "$cmd" == "set-buffer" ]]; then
  printf '%s' "\${@: -1}" > "${tmuxLogPath}.buffer"
  exit 0
fi
if [[ "$cmd" == "show-buffer" ]]; then
  if [[ -f "${tmuxLogPath}.buffer" ]]; then cat "${tmuxLogPath}.buffer"; fi
  exit 0
fi
if [[ "$cmd" == "paste-buffer" ]]; then
  target=""
  while [[ "$#" -gt 0 ]]; do
    case "$1" in
      -t) target="$2"; shift 2 ;;
      *) shift ;;
    esac
  done
  if [[ -f "${tmuxLogPath}.buffer" ]]; then
    echo "send-keys -t \${target} -l $(cat "${tmuxLogPath}.buffer")" >> "${tmuxLogPath}"
  fi
  exit 0
fi
if [[ "$cmd" == "delete-buffer" ]]; then
  rm -f "${tmuxLogPath}.buffer"
  exit 0
fi
if [[ "$cmd" == "send-keys" ]]; then
  exit 0
fi
if [[ "$cmd" == "list-panes" ]]; then
  target=""
  while [[ "$#" -gt 0 ]]; do
    case "$1" in
      -t)
        shift
        target="$1"
        ;;
    esac
    shift || true
  done
  if [[ -n "$target" ]]; then
    printf '%%42\\t1\\tcodex\\tcodex\\n'
    exit 0
  fi
  echo "%42 1"
  exit 0
fi
exit 0
`;
}

async function writeRacePreload(preloadPath: string): Promise<void> {
  await writeFile(preloadPath, [
    "import { appendFileSync, renameSync, writeFileSync } from 'node:fs';",
    "import fsp from 'node:fs/promises';",
    "import { syncBuiltinESMExports } from 'node:module';",
    "const triggerPath = process.env.OMX_TEST_RACE_TRIGGER_PATH || '';",
    "const hudPath = process.env.OMX_TEST_RACE_HUD_PATH || '';",
    "const hudContent = process.env.OMX_TEST_RACE_HUD_CONTENT || '';",
    "const triggerLog = process.env.OMX_TEST_RACE_TRIGGER_LOG || '';",
    'let triggered = false;',
    'const originalReadFile = fsp.readFile;',
    'fsp.readFile = function patchedReadFile(path, ...args) {',
    '  const result = originalReadFile.call(this, path, ...args);',
    '  if (!triggered && triggerPath && hudPath && String(path) === triggerPath) {',
    '    triggered = true;',
    '    const tempPath = `${hudPath}.${process.pid}.race.tmp`;',
    '    writeFileSync(tempPath, hudContent);',
    '    renameSync(tempPath, hudPath);',
    "    if (triggerLog) appendFileSync(triggerLog, `${String(path)}\\n`);",
    '  }',
    '  return result;',
    '};',
    'syncBuiltinESMExports();',
    '',
  ].join('\n'));
}

interface WatcherScenarioResult {
  watcherState: Record<string, any>;
  tmuxLog: string;
  triggerLog: string;
  hudState: Record<string, any>;
  autoNudgeState: Record<string, any> | null;
}

async function runWatcherScenario({
  updateHudDuringLeaderNudge,
  freshTurnAt,
}: {
  updateHudDuringLeaderNudge: boolean;
  freshTurnAt: string;
}): Promise<WatcherScenarioResult> {
  const wd = await mkdtemp(join(tmpdir(), 'omx-fallback-auto-nudge-race-'));
  const tempHome = await mkdtemp(join(tmpdir(), 'omx-fallback-auto-nudge-race-home-'));
  const fakeBinDir = join(wd, 'fakebin');
  const stateDir = join(wd, '.omx', 'state');
  const sessionStateDir = join(stateDir, 'sessions', 'sess-race');
  const teamDir = join(stateDir, 'team', 'alpha');
  const tmuxLogPath = join(wd, 'tmux.log');
  const preloadPath = join(wd, 'race-preload.mjs');
  const triggerLogPath = join(wd, 'trigger.log');
  const hudPath = join(sessionStateDir, 'hud-state.json');
  const nudgeStatePath = join(stateDir, 'team-leader-nudge.json');
  const watcherStatePath = join(stateDir, 'notify-fallback-state.json');
  const autoNudgeStatePath = join(sessionStateDir, 'auto-nudge-state.json');
  const codexHome = join(wd, 'codex-home');
  const sessionId = 'sess-race';
  const oldTurnAt = new Date(Date.now() - 10_000).toISOString();
  const lastMessage = 'Keep going and finish the cleanup from here.';

  try {
    await mkdir(join(wd, '.omx', 'logs'), { recursive: true });
    await mkdir(sessionStateDir, { recursive: true });
    await mkdir(join(teamDir, 'workers', 'w1'), { recursive: true });
    await mkdir(join(teamDir, 'tasks'), { recursive: true });
    await mkdir(fakeBinDir, { recursive: true });
    await mkdir(codexHome, { recursive: true });

    const fakeTmux = join(fakeBinDir, 'tmux');
    await writeFile(fakeTmux, buildFakeTmux(tmuxLogPath));
    await chmod(fakeTmux, 0o755);
    const fakeGit = join(fakeBinDir, 'git');
    await writeFile(fakeGit, '#!/bin/sh\nexit 0\n');
    await chmod(fakeGit, 0o755);

    await writeJson(join(codexHome, '.omx-config.json'), {
      autoNudge: { enabled: true, delaySec: 0, ttlMs: 30_000 },
    });
    await writeJson(join(stateDir, 'session.json'), liveTestSessionState(wd, sessionId));
    await writeJson(join(sessionStateDir, 'team-state.json'), {
      active: true,
      team_name: 'alpha',
      current_phase: 'executing',
    });
    await writeJson(join(teamDir, 'phase.json'), { current_phase: 'executing', updated_at: new Date().toISOString() });
    await writeJson(join(teamDir, 'manifest.v2.json'), {
      tmux_session: 'team-race:0',
      leader_pane_id: '%1',
      leader_pane_pid: 1234,
      tmux_pane_owner_id: 'owner1',
      leader: { session_id: sessionId },
      workers: [{ name: 'w1', pane_id: '%7' }],
    });
    await writeJson(join(teamDir, 'workers', 'w1', 'status.json'), {
      state: 'running',
      current_task_id: '1',
    });
    await writeJson(join(teamDir, 'workers', 'w1', 'heartbeat.json'), { turn_count: 1 });
    await writeJson(hudPath, {
      last_turn_at: oldTurnAt,
      turn_count: 7,
      last_agent_output: lastMessage,
    });
    await writeRacePreload(preloadPath);

    const priorNodeOptions = process.env.NODE_OPTIONS?.trim();
    const env = buildCleanNotifyEnv({
      HOME: tempHome,
      PATH: `${fakeBinDir}:${process.env.PATH || ''}`,
      CODEX_HOME: codexHome,
      OMX_SESSION_ID: sessionId,
      TMUX: '1',
      TMUX_PANE: '%42',
      OMX_NOTIFY_FALLBACK_AUTO_NUDGE_STALL_MS: '5000',
      NODE_OPTIONS: `${priorNodeOptions ? `${priorNodeOptions} ` : ''}--import=${pathToFileURL(preloadPath).href}`,
      ...(updateHudDuringLeaderNudge
        ? {
          OMX_TEST_RACE_TRIGGER_PATH: nudgeStatePath,
          OMX_TEST_RACE_HUD_PATH: hudPath,
          OMX_TEST_RACE_HUD_CONTENT: JSON.stringify({
            last_turn_at: freshTurnAt,
            turn_count: 8,
            last_agent_output: lastMessage,
          }, null, 2),
          OMX_TEST_RACE_TRIGGER_LOG: triggerLogPath,
        }
        : {}),
    });

    const result = spawnSync(
      process.execPath,
      [
        watcherScript,
        '--once',
        '--cwd', wd,
        '--notify-script', notifyHook,
        '--poll-ms', '50',
      ],
      {
        cwd: wd,
        encoding: 'utf-8',
        env,
        timeout: 15_000,
      },
    );
    assert.equal(result.status, 0, result.stderr || result.stdout);

    const watcherState = JSON.parse(await readFile(watcherStatePath, 'utf-8'));
    const tmuxLog = await readFile(tmuxLogPath, 'utf8').catch(() => '');
    const triggerLog = await readFile(triggerLogPath, 'utf8').catch(() => '');
    const hudState = JSON.parse(await readFile(hudPath, 'utf-8'));
    const autoNudgeState = await readFile(autoNudgeStatePath, 'utf-8')
      .then((content) => JSON.parse(content) as Record<string, any>)
      .catch(() => null);

    return { watcherState, tmuxLog, triggerLog, hudState, autoNudgeState };
  } finally {
    await rm(wd, { recursive: true, force: true });
    await rm(tempHome, { recursive: true, force: true });
  }
}

describe('notify-fallback watcher auto-nudge hud snapshot race', () => {
  it('does not auto-nudge a leader that completes a turn during the leader nudge tick', async () => {
    const freshTurnAt = new Date().toISOString();
    const result = await runWatcherScenario({
      updateHudDuringLeaderNudge: true,
      freshTurnAt,
    });

    assert.match(result.triggerLog, /team-leader-nudge\.json/, 'fixture should update hud-state during the leader nudge tick');
    assert.equal(result.hudState.turn_count, 8, 'fixture should persist the fresh turn count before auto-nudge');
    assert.equal(result.hudState.last_turn_at, freshTurnAt, 'fixture should persist the fresh turn timestamp before auto-nudge');

    assert.doesNotMatch(
      result.tmuxLog,
      defaultAutoNudgePattern('%42'),
      'watcher must not auto-nudge after the leader completed a turn mid-tick',
    );
    assert.notEqual(
      result.watcherState.fallback_auto_nudge?.last_reason,
      'sent',
      'watcher state must not report a sent auto-nudge after the leader completed a turn mid-tick',
    );
    assert.equal(
      result.autoNudgeState?.nudgeCount ?? 0,
      0,
      'auto-nudge state must not record a nudge after the leader completed a turn mid-tick',
    );
  });

  it('auto-nudges the stalled HUD turn when no turn completes during the leader nudge tick', async () => {
    const freshTurnAt = new Date().toISOString();
    const result = await runWatcherScenario({
      updateHudDuringLeaderNudge: false,
      freshTurnAt,
    });

    assert.match(
      result.tmuxLog,
      defaultAutoNudgePattern('%42'),
      'positive control must actually send an auto-nudge for the stalled HUD turn',
    );
    assert.equal(
      result.watcherState.fallback_auto_nudge?.last_reason,
      'sent',
      'positive control watcher state must report a sent auto-nudge',
    );
    assert.equal(result.autoNudgeState?.nudgeCount, 1, 'positive control must persist one auto-nudge');
    assert.equal(result.hudState.turn_count, 7, 'positive control fixture should keep the original HUD turn');
  });
});
