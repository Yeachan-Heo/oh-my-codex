import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmod, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { initTeamState, enqueueDispatchRequest, readDispatchRequest } from '../../team/state.js';
import { maybeNudgeTeamLeader, setLeaderNudgeTestHooksForTests } from '../../scripts/notify-hook/team-leader-nudge.js';

const NOTIFY_HOOK_SCRIPT = new URL('../../../dist/scripts/notify-hook.js', import.meta.url);

async function withTempWorkingDir(run: (cwd: string) => Promise<void>): Promise<void> {
  const cwd = await mkdtemp(join(tmpdir(), 'omx-notify-team-nudge-'));
  try {
    await run(cwd);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

async function writeJson(path: string, value: unknown): Promise<void> {
  let persisted = value;
  if (path.endsWith('/config.json') && value && typeof value === 'object' && !Array.isArray(value)) {
    const config = value as Record<string, unknown>;
    if (!Object.prototype.hasOwnProperty.call(config, 'tmux_pane_owner_id')
      && typeof config.name === 'string' && config.name.trim()) {
      persisted = { ...config, tmux_pane_owner_id: `team:${config.name.trim()}` };
    }
  }
  await writeFile(path, JSON.stringify(persisted, null, 2));
}

async function writeCanonicalTeamFixture(
  cwd: string,
  {
    teamName,
    sessionId,
    ownerSessionId,
    coarseState = 'missing',
  }: {
    teamName: string;
    sessionId: string;
    ownerSessionId: string;
    coarseState?: 'missing' | 'inactive' | 'active';
  },
): Promise<void> {
  const stateDir = join(cwd, '.omx', 'state');
  const teamDir = join(stateDir, 'team', teamName);
  const workersDir = join(teamDir, 'workers');
  const nowIso = new Date().toISOString();

  await mkdir(join(cwd, '.omx', 'logs'), { recursive: true });
  await mkdir(workersDir, { recursive: true });

  await writeJson(join(stateDir, 'session.json'), { session_id: sessionId });
  if (coarseState !== 'missing') {
    await writeJson(join(stateDir, 'team-state.json'), {
      active: coarseState === 'active',
      team_name: teamName,
      current_phase: 'team-exec',
    });
  }
  await writeJson(join(stateDir, 'hud-state.json'), {
    last_turn_at: nowIso,
    turn_count: 1,
  });
  await writeJson(join(teamDir, 'manifest.v2.json'), {
    schema_version: 2,
    name: teamName,
    task: 'canonical notify fallback repro',
    leader: {
      session_id: ownerSessionId,
      worker_id: 'leader-fixed',
      role: 'coordinator',
    },
    policy: {
      worker_launch_mode: 'interactive',
      display_mode: 'split_pane',
      dispatch_mode: 'hook_preferred_with_fallback',
      dispatch_ack_timeout_ms: 2000,
    },
    governance: {
      delegation_only: false,
      plan_approval_required: false,
      nested_teams_allowed: false,
      one_team_per_leader_session: true,
      cleanup_requires_all_workers_inactive: true,
    },
    lifecycle_profile: 'default',
    permissions_snapshot: {
      approval_mode: 'never',
      sandbox_mode: 'danger-full-access',
      network_access: true,
    },
    tmux_session: `${teamName}:0`,
    leader_pane_id: '%97',
    leader_pane_pid: 12097,
    tmux_pane_owner_id: `team:${teamName}`,
    hud_pane_id: null,
    resize_hook_name: null,
    resize_hook_target: null,
    worker_count: 2,
    next_task_id: 1,
    workers: [
      { name: 'worker-1', index: 1, pane_id: '%1', role: 'executor' },
      { name: 'worker-2', index: 2, pane_id: '%2', role: 'executor' },
    ],
    created_at: nowIso,
  });
  await writeJson(join(teamDir, 'phase.json'), {
    current_phase: 'team-exec',
    updated_at: nowIso,
    transitions: [],
  });
  for (const worker of ['worker-1', 'worker-2']) {
    await mkdir(join(workersDir, worker), { recursive: true });
    await writeJson(join(workersDir, worker, 'status.json'), {
      state: 'idle',
      updated_at: nowIso,
    });
  }
}


async function withProcessEnv(env: Record<string, string>, run: () => Promise<void>): Promise<void> {
  const previous: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(env)) {
    previous[key] = process.env[key];
    process.env[key] = value;
  }
  try {
    await run();
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

async function writeTerminalEpochPhase(stateDir: string, teamName: string): Promise<void> {
  const now = new Date().toISOString();
  await writeJson(join(stateDir, 'team', teamName, 'phase.json'), {
    current_phase: 'team-exec',
    updated_at: now,
    transitions: [],
    terminal_epoch: now,
    terminal_reason: 'shutdown_gate_passed',
  });
}

async function assertTerminalEpochPersistenceRace(
  boundary: 'beforeLeaderAttentionRename' | 'beforeGlobalNudgeStateRename' | 'afterGlobalNudgeStateRename',
): Promise<void> {
  await withTempWorkingDir(async (cwd) => {
    const stateDir = join(cwd, '.omx', 'state');
    const logsDir = join(cwd, '.omx', 'logs');
    const teamName = `term-race-${
      boundary === 'beforeLeaderAttentionRename'
        ? 'before-attention'
        : boundary === 'beforeGlobalNudgeStateRename'
          ? 'before-global'
          : 'after-global'
    }`;
    const teamDir = join(stateDir, 'team', teamName);

    await writeLeaderNudgeRaceFixture(cwd, teamName);
    await writeJson(join(teamDir, 'phase.json'), {
      current_phase: 'team-exec',
      updated_at: new Date().toISOString(),
      transitions: [],
    });

    const triggerShutdown = async () => {
      await writeTerminalEpochPhase(stateDir, teamName);
    };
    try {
      if (boundary === 'beforeLeaderAttentionRename') {
        setLeaderNudgeTestHooksForTests({ beforeLeaderAttentionRename: triggerShutdown });
      } else if (boundary === 'beforeGlobalNudgeStateRename') {
        setLeaderNudgeTestHooksForTests({ beforeGlobalNudgeStateRename: triggerShutdown });
      } else {
        setLeaderNudgeTestHooksForTests({ afterGlobalNudgeStateRename: triggerShutdown });
      }
      await maybeNudgeTeamLeader({
        cwd,
        stateDir,
        logsDir,
        preComputedLeaderStale: false,
        preComputedWorkerPaneStatus: {
          teamName,
          tmuxSession: `${teamName}:0`,
          alive: true,
          paneCount: 1,
        },
        allowFreshMailboxNudges: false,
        source: 'notify_fallback_watcher',
      });
    } finally {
      setLeaderNudgeTestHooksForTests();
    }

    assert.equal(
      existsSync(join(teamDir, 'leader-attention.json')),
      false,
      `terminal_epoch shutdown at ${boundary} must not leave leader-attention.json behind`,
    );
    const nudgeStatePath = join(stateDir, 'team-leader-nudge.json');
    if (existsSync(nudgeStatePath)) {
      const nudgeState = JSON.parse(await readFile(nudgeStatePath, 'utf-8'));
      assert.equal(nudgeState.progress_by_team?.[teamName], undefined);
      assert.equal(nudgeState.last_nudged_by_team?.[teamName], undefined);
      assert.equal(nudgeState.last_idle_nudged_by_team?.[teamName], undefined);
    }
    const deliveryLog = await readTeamDeliveryLog(cwd);
    assert.ok(deliveryLog.some((entry) =>
      entry.event === 'nudge_triggered'
      && entry.team === teamName
      && entry.to_worker === 'leader-fixed'
      && entry.result === 'suppressed'
      && entry.reason === 'team_state_gone_or_shutdown',
    ), `terminal_epoch shutdown at ${boundary} should record diagnostic suppression`);
  });
}

async function writeLeaderNudgeRaceFixture(cwd: string, teamName: string): Promise<void> {
  const stateDir = join(cwd, '.omx', 'state');
  const logsDir = join(cwd, '.omx', 'logs');
  const teamDir = join(stateDir, 'team', teamName);
  await mkdir(join(teamDir, 'mailbox'), { recursive: true });
  await mkdir(logsDir, { recursive: true });
  await writeJson(join(stateDir, 'team-state.json'), {
    active: true,
    team_name: teamName,
    current_phase: 'team-exec',
  });
  await writeJson(join(teamDir, 'config.json'), {
    name: teamName,
    tmux_session: `${teamName}:0`,
    leader_pane_id: '',
    workers: [{ name: 'worker-1', index: 1, pane_id: '%11' }],
  });
  await mkdir(join(teamDir, 'workers', 'worker-1'), { recursive: true });
  await writeJson(join(teamDir, 'workers', 'worker-1', 'status.json'), {
    state: 'idle',
    updated_at: new Date().toISOString(),
  });
  await writeJson(join(teamDir, 'mailbox', 'leader-fixed.json'), {
    worker: 'leader-fixed',
    messages: [
      {
        message_id: `${teamName}-msg-1`,
        from_worker: 'worker-1',
        to_worker: 'leader-fixed',
        body: 'please review',
        created_at: '2026-02-14T00:00:00.000Z',
      },
    ],
  });
}

async function readNudgeState(cwd: string): Promise<Record<string, any>> {
  const nudgeStatePath = join(cwd, '.omx', 'state', 'team-leader-nudge.json');
  return JSON.parse(await readFile(nudgeStatePath, 'utf-8'));
}

async function readTeamDeliveryLog(cwd: string): Promise<Array<Record<string, unknown>>> {
  const path = join(cwd, '.omx', 'logs', `team-delivery-${new Date().toISOString().slice(0, 10)}.jsonl`);
  const raw = await readFile(path, 'utf-8').catch(() => '');
  return raw
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

function buildFakeTmux(tmuxLogPath: string): string {
  return `#!/usr/bin/env bash
set -eu
echo "$@" >> "${tmuxLogPath}"
cmd="$1"
shift || true
if [[ "$cmd" == "display-message" ]]; then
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
if [[ "$cmd" == "show-option" ]]; then
  target=""
  while [[ "$#" -gt 0 ]]; do
    case "$1" in
      -t) target="$2"; shift 2 ;;
      *) shift ;;
    esac
  done
  node -e 'const fs=require("fs"),path=require("path"),root=process.argv[1],target=process.argv[2],teamRoot=path.join(root,".omx","state","team");for(const team of fs.readdirSync(teamRoot,{withFileTypes:true}).filter(entry=>entry.isDirectory()).map(entry=>entry.name)){const dir=path.join(teamRoot,team),manifest=path.join(dir,"manifest.v2.json"),config=path.join(dir,"config.json"),source=fs.existsSync(manifest)?manifest:config;if(!fs.existsSync(source))continue;try{const raw=JSON.parse(fs.readFileSync(source,"utf8"));if(raw.leader_pane_id===target){process.stdout.write(String(raw.tmux_pane_owner_id||"team:"+team));break;}}catch{}}' "$(dirname "$(dirname "$0")")" "$target"
  exit 0
fi
if [[ "$cmd" == "list-panes" ]]; then
  for pane in $(seq 1 200); do
    printf '%%%s\t0\t%s\n' "$pane" "$((12000 + pane))"
  done
  exit 0
fi
exit 0
`;
}

function buildFakeTmuxWithListPanes(tmuxLogPath: string, listPaneLines: string[]): string {
  const escapedLines = listPaneLines
    .map((line) => line.replaceAll('\\', '\\\\').replaceAll('"', '\\"'))
    .join('\\n');
  return `#!/usr/bin/env bash
set -eu
echo "$@" >> "${tmuxLogPath}"
cmd="$1"
shift || true
if [[ "$cmd" == "display-message" ]]; then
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
if [[ "$cmd" == "show-option" ]]; then
  target=""
  while [[ "$#" -gt 0 ]]; do
    case "$1" in
      -t) target="$2"; shift 2 ;;
      *) shift ;;
    esac
  done
  node -e 'const fs=require("fs"),path=require("path"),root=process.argv[1],target=process.argv[2],teamRoot=path.join(root,".omx","state","team");for(const team of fs.readdirSync(teamRoot,{withFileTypes:true}).filter(entry=>entry.isDirectory()).map(entry=>entry.name)){const dir=path.join(teamRoot,team),manifest=path.join(dir,"manifest.v2.json"),config=path.join(dir,"config.json"),source=fs.existsSync(manifest)?manifest:config;if(!fs.existsSync(source))continue;try{const raw=JSON.parse(fs.readFileSync(source,"utf8"));if(raw.leader_pane_id===target){process.stdout.write(String(raw.tmux_pane_owner_id||"team:"+team));break;}}catch{}}' "$(dirname "$(dirname "$0")")" "$target"
  exit 0
fi
if [[ "$cmd" == "list-panes" ]]; then
  printf "%b\\n" "${escapedLines}"
  exit 0
fi
exit 0
`;
}

function fakeTmuxOwnerOptionHandler(ownerId: string): string {
  return `if [[ "$cmd" == "show-option" ]]; then
  echo "${ownerId}"
  exit 0
fi`;
}

function runNotifyHook(
  cwd: string,
  fakeBinDir: string,
  extraEnv: Record<string, string> = {},
): ReturnType<typeof spawnSync> {
  const sessionPath = join(cwd, '.omx', 'state', 'session.json');
  if (!existsSync(sessionPath)) {
    mkdirSync(join(cwd, '.omx', 'state'), { recursive: true });
    writeFileSync(sessionPath, JSON.stringify({ session_id: extraEnv.OMX_SESSION_ID || 'thread-test', native_session_id: 'thread-test', cwd }));
  }
  const sessionState = JSON.parse(readFileSync(sessionPath, 'utf8')) as { session_id?: string; native_session_id?: string; cwd?: string };
  if (sessionState.native_session_id !== 'thread-test' || !sessionState.cwd) {
    writeFileSync(sessionPath, JSON.stringify({ ...sessionState, native_session_id: 'thread-test', cwd }));
  }
  const codexHome = extraEnv.CODEX_HOME || join(cwd, '.codex');
  mkdirSync(join(codexHome, 'sessions'), { recursive: true });
  writeFileSync(
    join(codexHome, 'sessions', 'rollout-thread-test.jsonl'),
    `${JSON.stringify({ type: 'session_meta', payload: { id: 'thread-test', session_id: 'thread-test', cwd, source: 'cli' } })}\n`,
  );
  const payload = {
    cwd,
    type: 'agent-turn-complete',
    'thread-id': 'thread-test',
    session_id: sessionState.session_id,
    'turn-id': `turn-${Date.now()}`,
    'input-messages': ['test'],
    'last-assistant-message': 'output',
  };

  return spawnSync(process.execPath, [NOTIFY_HOOK_SCRIPT.pathname, JSON.stringify(payload)], {
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${fakeBinDir}:${process.env.PATH || ''}`,
      OMX_TEAM_LEADER_NUDGE_MS: '10000',
      OMX_TEAM_LEADER_STALE_MS: '10000',
      OMX_TEAM_WORKER: '',
      OMX_TEAM_STATE_ROOT: '',
      OMX_TEAM_LEADER_CWD: '',
      OMX_MODEL_INSTRUCTIONS_FILE: '',
      CODEX_HOME: codexHome,
      TMUX: '',
      TMUX_PANE: '',
      ...extraEnv,
    },
  });
}

describe('notify-hook leader-side authority handoff', () => {
  it('does not inject leader nudge from notify-hook when team is active and stale', async () => {
    await withTempWorkingDir(async (cwd) => {
      const omxDir = join(cwd, '.omx');
      const stateDir = join(omxDir, 'state');
      const logsDir = join(omxDir, 'logs');
      const teamName = 'handoff-alpha';
      const teamDir = join(stateDir, 'team', teamName);
      const mailboxDir = join(teamDir, 'mailbox');
      const fakeBinDir = join(cwd, 'fake-bin');
      const fakeTmuxPath = join(fakeBinDir, 'tmux');
      const tmuxLogPath = join(cwd, 'tmux.log');

      await mkdir(logsDir, { recursive: true });
      await mkdir(mailboxDir, { recursive: true });
      await mkdir(fakeBinDir, { recursive: true });

      await writeJson(join(stateDir, 'team-state.json'), {
        active: true,
        team_name: teamName,
        current_phase: 'team-exec',
      });
      await writeJson(join(teamDir, 'config.json'), {
        name: teamName,
        tmux_session: 'handoff-sess:0',
        leader_pane_id: '%91',
        leader_pane_pid: 12091,
        tmux_pane_owner_id: 'team:handoff-alpha',
      });
      await writeJson(join(stateDir, 'hud-state.json'), {
        last_turn_at: new Date(Date.now() - 300_000).toISOString(),
        turn_count: 1,
      });
      await writeJson(join(mailboxDir, 'leader-fixed.json'), {
        worker: 'leader-fixed',
        messages: [
          {
            message_id: 'm1',
            from_worker: 'worker-1',
            to_worker: 'leader-fixed',
            body: 'ACK',
            created_at: '2026-02-14T00:00:00.000Z',
          },
        ],
      });

      await writeFile(fakeTmuxPath, buildFakeTmux(tmuxLogPath).replace(
        'if [[ "$cmd" == "show-option" ]]; then',
        'if [[ "$cmd" == "show-option" ]]; then\n  echo "team:foreign"\n  exit 0\nfi\nif [[ "$cmd" == "show-option" ]]; then',
      ));
      await chmod(fakeTmuxPath, 0o755);

      const result = runNotifyHook(cwd, fakeBinDir, {
        OMX_SESSION_ID: 'sess-canonical-missing',
      });
      assert.equal(result.status, 0, `notify-hook failed: ${result.stderr || result.stdout}`);

      const tmuxLog = await readFile(tmuxLogPath, 'utf-8').catch(() => '');
      assert.doesNotMatch(tmuxLog, /send-keys/, 'a same-ID/PID foreign owner must not receive leader input');
    });
  });

  it('defers leader nudges without tmux reads when the persisted owner token is missing or malformed', async () => {
    for (const owner of [undefined, 17] as const) {
      await withTempWorkingDir(async (cwd) => {
        const stateDir = join(cwd, '.omx', 'state');
        const logsDir = join(cwd, '.omx', 'logs');
        const teamName = 'owner-required';
        const teamDir = join(stateDir, 'team', teamName);
        const fakeBinDir = join(cwd, 'fake-bin');
        const tmuxLogPath = join(cwd, 'tmux.log');
        await mkdir(logsDir, { recursive: true });
        await mkdir(fakeBinDir, { recursive: true });
        await mkdir(teamDir, { recursive: true });
        await writeJson(join(stateDir, 'team-state.json'), {
          active: true,
          team_name: teamName,
          current_phase: 'team-exec',
        });
        const config: Record<string, unknown> = {
          name: teamName,
          tmux_session: `${teamName}:0`,
          leader_pane_id: '%91',
          leader_pane_pid: 12091,
        };
        config.tmux_pane_owner_id = owner === undefined ? null : owner;
        await writeJson(join(teamDir, 'config.json'), config);
        await writeFile(join(fakeBinDir, 'tmux'), buildFakeTmux(tmuxLogPath));
        await chmod(join(fakeBinDir, 'tmux'), 0o755);

        const result = runNotifyHook(cwd, fakeBinDir, { OMX_SESSION_ID: 'sess-canonical-missing' });
        assert.equal(result.status, 0, `notify-hook failed: ${result.stderr || result.stdout}`);
        assert.equal(existsSync(tmuxLogPath), false, 'missing or malformed persisted owner must not capture or send tmux input');
        const delivery = await readTeamDeliveryLog(cwd);
        assert.ok(delivery.some((entry) => entry.reason === 'leader_pane_owner_missing_no_injection'), 'owner absence must be durably deferred');
      });
    }
  });

  it('does not drain pending dispatch requests from notify-hook leader context', async () => {
    await withTempWorkingDir(async (cwd) => {
      const fakeBinDir = join(cwd, 'fake-bin');
      const fakeTmuxPath = join(fakeBinDir, 'tmux');
      const tmuxLogPath = join(cwd, 'tmux.log');
      await mkdir(join(cwd, '.omx', 'logs'), { recursive: true });
      await mkdir(fakeBinDir, { recursive: true });
      await writeFile(fakeTmuxPath, buildFakeTmux(tmuxLogPath));
      await chmod(fakeTmuxPath, 0o755);

      await initTeamState('handoff-dispatch', 'task', 'executor', 1, cwd);
      const queued = await enqueueDispatchRequest('handoff-dispatch', {
        kind: 'inbox',
        to_worker: 'worker-1',
        worker_index: 1,
        trigger_message: 'dispatch ping',
      }, cwd);

      const result = runNotifyHook(cwd, fakeBinDir, {
        OMX_SESSION_ID: 'sess-canonical-inactive',
      });
      assert.equal(result.status, 0, `notify-hook failed: ${result.stderr || result.stdout}`);

      const request = await readDispatchRequest('handoff-dispatch', queued.request.request_id, cwd);
      assert.equal(request?.status, 'failed');
    });
  });

  it('does not nudge stale leader when recent team status activity proves the leader is active', async () => {
    await withTempWorkingDir(async (cwd) => {
      const omxDir = join(cwd, '.omx');
      const stateDir = join(omxDir, 'state');
      const logsDir = join(omxDir, 'logs');
      const teamName = 'beta-active-status';
      const teamDir = join(stateDir, 'team', teamName);
      const workersDir = join(teamDir, 'workers');
      const fakeBinDir = join(cwd, 'fake-bin');
      const fakeTmuxPath = join(fakeBinDir, 'tmux');
      const tmuxLogPath = join(cwd, 'tmux.log');

      await mkdir(logsDir, { recursive: true });
      await mkdir(join(workersDir, 'worker-1'), { recursive: true });
      await mkdir(fakeBinDir, { recursive: true });

      await writeJson(join(stateDir, 'team-state.json'), {
        active: true,
        team_name: teamName,
        current_phase: 'team-exec',
      });
      await writeJson(join(teamDir, 'config.json'), {
        name: teamName,
        tmux_session: 'omx-team-beta-active-status',
        leader_pane_id: '%92',
        leader_pane_pid: 12092,
        workers: [
          { name: 'worker-1', index: 1, pane_id: '%10' },
        ],
      });
      await writeJson(join(stateDir, 'hud-state.json'), {
        last_turn_at: new Date(Date.now() - 300_000).toISOString(),
        turn_count: 5,
      });
      await writeJson(join(stateDir, 'leader-runtime-activity.json'), {
        last_activity_at: new Date(Date.now() - 5_000).toISOString(),
        last_team_status_at: new Date(Date.now() - 5_000).toISOString(),
        last_source: 'team_status',
        last_team_name: teamName,
      });
      await writeJson(join(workersDir, 'worker-1', 'status.json'), {
        state: 'working',
        current_task_id: '1',
        updated_at: new Date().toISOString(),
      });

      await writeFile(fakeTmuxPath, buildFakeTmuxWithListPanes(tmuxLogPath, ['%10 12345']));
      await chmod(fakeTmuxPath, 0o755);

      const result = runNotifyHook(cwd, fakeBinDir, {
        OMX_SESSION_ID: 'sess-current',
      });
      assert.equal(result.status, 0, `notify-hook failed: ${result.stderr || result.stdout}`);

      if (existsSync(tmuxLogPath)) {
        const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
        assert.doesNotMatch(tmuxLog, /Team beta-active-status:/);
        assert.doesNotMatch(tmuxLog, /leader stale/);
      }
    });
  });
});

describe('notify-hook team leader nudge', () => {

  it('disables leader nudges when deep-interview state is active', async () => {
    await withTempWorkingDir(async (cwd) => {
      const omxDir = join(cwd, '.omx');
      const stateDir = join(omxDir, 'state');
      const logsDir = join(omxDir, 'logs');
      const teamName = 'deep-interview-suppressed';
      const teamDir = join(stateDir, 'team', teamName);
      const mailboxDir = join(teamDir, 'mailbox');
      const fakeBinDir = join(cwd, 'fake-bin');
      const fakeTmuxPath = join(fakeBinDir, 'tmux');
      const tmuxLogPath = join(cwd, 'tmux.log');
      const sessionId = 'sess-deep-interview-suppressed';

      await mkdir(logsDir, { recursive: true });
      await mkdir(mailboxDir, { recursive: true });
      await mkdir(join(stateDir, 'sessions', sessionId), { recursive: true });
      await mkdir(fakeBinDir, { recursive: true });
      await writeJson(join(stateDir, 'session.json'), { session_id: sessionId });
      await writeJson(join(stateDir, 'sessions', sessionId, 'deep-interview-state.json'), {
        active: true,
        mode: 'deep-interview',
        current_phase: 'deep-interview',
        session_id: sessionId,
      });
      await writeJson(join(stateDir, 'team-state.json'), {
        active: true,
        team_name: teamName,
        current_phase: 'team-exec',
      });
      await writeJson(join(teamDir, 'config.json'), {
        name: teamName,
        tmux_session: 'deep-interview-suppressed:0',
        leader_pane_id: '%97',
        leader_pane_pid: 12097,
      });
      await writeJson(join(stateDir, 'hud-state.json'), {
        last_turn_at: new Date(Date.now() - 300_000).toISOString(),
        turn_count: 1,
      });
      await writeJson(join(mailboxDir, 'leader-fixed.json'), {
        worker: 'leader-fixed',
        messages: [{ message_id: 'msg-1', from_worker: 'worker-1', to_worker: 'leader-fixed', body: 'review', created_at: new Date().toISOString() }],
      });

      await writeFile(fakeTmuxPath, buildFakeTmux(tmuxLogPath));
      await chmod(fakeTmuxPath, 0o755);

      const result = runNotifyHook(cwd, fakeBinDir, {
        OMX_SESSION_ID: sessionId,
      });
      assert.equal(result.status, 0, `notify-hook failed: ${result.stderr || result.stdout}`);
      const tmuxLog = await readFile(tmuxLogPath, 'utf-8').catch(() => '');
      assert.doesNotMatch(tmuxLog, /send-keys -t %97 -l Team deep-interview-suppressed:/);
    });
  });

  it('sends immediate all-workers-idle nudge for active team (leader context)', async () => {
    await withTempWorkingDir(async (cwd) => {
      const omxDir = join(cwd, '.omx');
      const stateDir = join(omxDir, 'state');
      const logsDir = join(omxDir, 'logs');
      const teamName = 'idle-alpha';
      const teamDir = join(stateDir, 'team', teamName);
      const workersDir = join(teamDir, 'workers');
      const fakeBinDir = join(cwd, 'fake-bin');
      const fakeTmuxPath = join(fakeBinDir, 'tmux');
      const tmuxLogPath = join(cwd, 'tmux.log');

      await mkdir(logsDir, { recursive: true });
      await mkdir(workersDir, { recursive: true });
      await mkdir(fakeBinDir, { recursive: true });

      await writeJson(join(stateDir, 'team-state.json'), {
        active: true,
        team_name: teamName,
        current_phase: 'team-exec',
      });
      await writeJson(join(teamDir, 'config.json'), {
        name: teamName,
        tmux_session: 'idle-sess:0',
        leader_pane_id: '%99',
        leader_pane_pid: 12099,
        workers: [
          { name: 'worker-1', index: 1, role: 'executor', assigned_tasks: [] },
          { name: 'worker-2', index: 2, role: 'executor', assigned_tasks: [] },
        ],
      });
      await writeJson(join(stateDir, 'hud-state.json'), {
        last_turn_at: new Date().toISOString(),
        turn_count: 1,
      });
      await mkdir(join(workersDir, 'worker-1'), { recursive: true });
      await writeJson(join(workersDir, 'worker-1', 'status.json'), {
        state: 'idle',
        updated_at: new Date().toISOString(),
      });
      await mkdir(join(workersDir, 'worker-2'), { recursive: true });
      await writeJson(join(workersDir, 'worker-2', 'status.json'), {
        state: 'idle',
        updated_at: new Date().toISOString(),
      });

      await writeFile(fakeTmuxPath, buildFakeTmux(tmuxLogPath));
      await chmod(fakeTmuxPath, 0o755);

      const result = runNotifyHook(cwd, fakeBinDir, {
        OMX_SESSION_ID: 'sess-canonical-inactive',
      });
      assert.equal(result.status, 0, `notify-hook failed: ${result.stderr || result.stdout}`);

      const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
      assert.match(tmuxLog, /send-keys/);
      assert.match(tmuxLog, /-t %99/, 'should target leader pane when present');
      assert.match(tmuxLog, /\[OMX\] All 2 workers idle/, 'should emit all-workers-idle nudge');
      assert.doesNotMatch(tmuxLog, /\[OMX_INTENT:/, 'should keep orchestration intent out of injected display text');
      assert.match(tmuxLog, /\[OMX_TMUX_INJECT\]/, 'should include injection marker');
      const submitMatches = tmuxLog.match(/send-keys -t %99 Enter/g) || [];
      assert.equal(submitMatches.length, 2, 'leader nudge should submit with isolated double Enter');
      assert.ok(!/send-keys[^\n]*-l[^\n]*Enter/.test(tmuxLog), 'must not mix literal payload with submit keypresses');

      const eventsPath = join(teamDir, 'events', 'events.ndjson');
      assert.ok(existsSync(eventsPath), 'events.ndjson should exist');
      const eventsContent = await readFile(eventsPath, 'utf-8');
      const events = eventsContent.trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
      const nudgeEvent = events.find((e: { type: string; orchestration_intent?: string }) => e.type === 'team_leader_nudge');
      assert.ok(nudgeEvent, 'should have team_leader_nudge event');
      assert.equal(nudgeEvent.reason, 'done_waiting_on_leader');
      assert.equal(nudgeEvent.orchestration_intent, 'done-review-or-shutdown');
    });
  });

  it('suggests shutdown when all workers are idle and the current task set is complete', async () => {
    await withTempWorkingDir(async (cwd) => {
      const omxDir = join(cwd, '.omx');
      const stateDir = join(omxDir, 'state');
      const logsDir = join(omxDir, 'logs');
      const teamName = 'idle-shutdown';
      const teamDir = join(stateDir, 'team', teamName);
      const workersDir = join(teamDir, 'workers');
      const tasksDir = join(teamDir, 'tasks');
      const fakeBinDir = join(cwd, 'fake-bin');
      const fakeTmuxPath = join(fakeBinDir, 'tmux');
      const tmuxLogPath = join(cwd, 'tmux.log');
      const nowIso = new Date().toISOString();

      await mkdir(logsDir, { recursive: true });
      await mkdir(workersDir, { recursive: true });
      await mkdir(tasksDir, { recursive: true });
      await mkdir(fakeBinDir, { recursive: true });

      await writeJson(join(stateDir, 'team-state.json'), {
        active: true,
        team_name: teamName,
        current_phase: 'team-exec',
      });
      await writeJson(join(teamDir, 'config.json'), {
        name: teamName,
        tmux_session: 'idle-shutdown:0',
        leader_pane_id: '%96',
        leader_pane_pid: 12096,
        workers: [
          { name: 'worker-1', index: 1, pane_id: '%10', role: 'executor' },
          { name: 'worker-2', index: 2, pane_id: '%11', role: 'executor' },
        ],
      });
      await writeJson(join(stateDir, 'hud-state.json'), {
        last_turn_at: nowIso,
        turn_count: 1,
      });
      await writeJson(join(tasksDir, 'task-1.json'), {
        id: '1',
        subject: 'Done',
        description: 'completed work item',
        status: 'completed',
        owner: 'worker-1',
        created_at: nowIso,
      });
      for (const worker of ['worker-1', 'worker-2']) {
        await mkdir(join(workersDir, worker), { recursive: true });
        await writeJson(join(workersDir, worker, 'status.json'), {
          state: 'idle',
          updated_at: nowIso,
        });
      }

      await writeFile(fakeTmuxPath, buildFakeTmuxWithListPanes(tmuxLogPath, ['%96\t0\t12096', '%10\t0\t12010', '%11\t0\t12011']));
      await chmod(fakeTmuxPath, 0o755);

      const result = runNotifyHook(cwd, fakeBinDir, {
        OMX_SESSION_ID: 'sess-canonical-missing',
      });
      assert.equal(result.status, 0, `notify-hook failed: ${result.stderr || result.stdout}`);

      const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
      assert.match(tmuxLog, /\[OMX\] All 2 workers idle\./);
      assert.match(tmuxLog, /Team idle-shutdown looks complete\./);
      assert.match(tmuxLog, /Next: decide whether to reconcile\/merge results or gracefully shut down: omx team shutdown idle-shutdown\./);
      assert.doesNotMatch(tmuxLog, /keep polling/);
    });
  });

  it('suggests reusing the team when follow-up tasks are pending and worker panes are still reusable', async () => {
    await withTempWorkingDir(async (cwd) => {
      const omxDir = join(cwd, '.omx');
      const stateDir = join(omxDir, 'state');
      const logsDir = join(omxDir, 'logs');
      const teamName = 'idle-followup-reuse';
      const teamDir = join(stateDir, 'team', teamName);
      const workersDir = join(teamDir, 'workers');
      const tasksDir = join(teamDir, 'tasks');
      const fakeBinDir = join(cwd, 'fake-bin');
      const fakeTmuxPath = join(fakeBinDir, 'tmux');
      const tmuxLogPath = join(cwd, 'tmux.log');
      const nowIso = new Date().toISOString();

      await mkdir(logsDir, { recursive: true });
      await mkdir(workersDir, { recursive: true });
      await mkdir(tasksDir, { recursive: true });
      await mkdir(fakeBinDir, { recursive: true });

      await writeJson(join(stateDir, 'team-state.json'), {
        active: true,
        team_name: teamName,
        current_phase: 'team-exec',
      });
      await writeJson(join(teamDir, 'config.json'), {
        name: teamName,
        tmux_session: 'idle-followup-reuse:0',
        leader_pane_id: '%97',
        leader_pane_pid: 12097,
        workers: [
          { name: 'worker-1', index: 1, pane_id: '%10', role: 'executor' },
          { name: 'worker-2', index: 2, pane_id: '%11', role: 'executor' },
        ],
      });
      await writeJson(join(stateDir, 'hud-state.json'), {
        last_turn_at: nowIso,
        turn_count: 1,
      });
      await writeJson(join(tasksDir, 'task-2.json'), {
        id: '2',
        subject: 'Follow-up',
        description: 'queued follow-up task',
        status: 'pending',
        created_at: nowIso,
      });
      for (const worker of ['worker-1', 'worker-2']) {
        await mkdir(join(workersDir, worker), { recursive: true });
        await writeJson(join(workersDir, worker, 'status.json'), {
          state: 'idle',
          updated_at: nowIso,
        });
      }

      await writeFile(fakeTmuxPath, buildFakeTmuxWithListPanes(tmuxLogPath, ['%97\t0\t12097', '%10\t0\t12010', '%11\t0\t12011']));
      await chmod(fakeTmuxPath, 0o755);

      const result = runNotifyHook(cwd, fakeBinDir, {
        OMX_SESSION_ID: 'sess-canonical-inactive',
      });
      assert.equal(result.status, 0, `notify-hook failed: ${result.stderr || result.stdout}`);

      const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
      assert.match(tmuxLog, /\[OMX\] All 2 workers idle/);
      assert.match(tmuxLog, /Team idle-followup-reuse has idle workers ready\./);
      assert.match(tmuxLog, /Next: assign the next follow-up task to this idle team\./);
      assert.doesNotMatch(tmuxLog, /launch a new team/);
    });
  });

  it('suggests launching a new team when follow-up tasks are pending but worker panes are no longer reusable', async () => {
    await withTempWorkingDir(async (cwd) => {
      const omxDir = join(cwd, '.omx');
      const stateDir = join(omxDir, 'state');
      const logsDir = join(omxDir, 'logs');
      const teamName = 'idle-followup-relaunch';
      const teamDir = join(stateDir, 'team', teamName);
      const workersDir = join(teamDir, 'workers');
      const tasksDir = join(teamDir, 'tasks');
      const fakeBinDir = join(cwd, 'fake-bin');
      const fakeTmuxPath = join(fakeBinDir, 'tmux');
      const tmuxLogPath = join(cwd, 'tmux.log');
      const nowIso = new Date().toISOString();

      await mkdir(logsDir, { recursive: true });
      await mkdir(workersDir, { recursive: true });
      await mkdir(tasksDir, { recursive: true });
      await mkdir(fakeBinDir, { recursive: true });

      await writeJson(join(stateDir, 'team-state.json'), {
        active: true,
        team_name: teamName,
        current_phase: 'team-exec',
      });
      await writeJson(join(teamDir, 'config.json'), {
        name: teamName,
        tmux_session: 'idle-followup-relaunch:0',
        leader_pane_id: '%98',
        leader_pane_pid: 12098,
        workers: [
          { name: 'worker-1', index: 1, pane_id: '%10', role: 'executor' },
          { name: 'worker-2', index: 2, pane_id: '%11', role: 'executor' },
        ],
      });
      await writeJson(join(stateDir, 'hud-state.json'), {
        last_turn_at: nowIso,
        turn_count: 1,
      });
      await writeJson(join(tasksDir, 'task-2.json'), {
        id: '2',
        subject: 'Follow-up',
        description: 'queued follow-up task',
        status: 'pending',
        created_at: nowIso,
      });
      for (const worker of ['worker-1', 'worker-2']) {
        await mkdir(join(workersDir, worker), { recursive: true });
        await writeJson(join(workersDir, worker, 'status.json'), {
          state: 'idle',
          updated_at: nowIso,
        });
      }

      await writeFile(fakeTmuxPath, buildFakeTmuxWithListPanes(tmuxLogPath, ['%98\t0\t12098']));
      await chmod(fakeTmuxPath, 0o755);

      const result = runNotifyHook(cwd, fakeBinDir);
      assert.equal(result.status, 0, `notify-hook failed: ${result.stderr || result.stdout}`);

      const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
      assert.match(tmuxLog, /\[OMX\] All 2 workers idle/);
      assert.match(tmuxLog, /Team idle-followup-relaunch has follow-up work ready\./);
      assert.match(tmuxLog, /Next: launch a new team for the next task set\./);
      assert.doesNotMatch(tmuxLog, /idle workers ready/);
    });
  });

  it('falls back to global team-state when session-scoped state is active but team-state.json remains global', async () => {
    await withTempWorkingDir(async (cwd) => {
      const omxDir = join(cwd, '.omx');
      const stateDir = join(omxDir, 'state');
      const logsDir = join(omxDir, 'logs');
      const sessionId = 'sess-idle-fallback';
      const sessionDir = join(stateDir, 'sessions', sessionId);
      const teamName = 'idle-global-fallback';
      const teamDir = join(stateDir, 'team', teamName);
      const workersDir = join(teamDir, 'workers');
      const fakeBinDir = join(cwd, 'fake-bin');
      const fakeTmuxPath = join(fakeBinDir, 'tmux');
      const tmuxLogPath = join(cwd, 'tmux.log');

      await mkdir(logsDir, { recursive: true });
      await mkdir(sessionDir, { recursive: true });
      await mkdir(workersDir, { recursive: true });
      await mkdir(fakeBinDir, { recursive: true });

      await writeJson(join(stateDir, 'session.json'), { session_id: sessionId });
      await writeJson(join(stateDir, 'team-state.json'), {
        active: true,
        team_name: teamName,
        current_phase: 'team-exec',
      });
      await writeJson(join(teamDir, 'config.json'), {
        name: teamName,
        tmux_session: 'idle-global:0',
        leader_pane_id: '%97',
        leader_pane_pid: 12097,
        workers: [
          { name: 'worker-1', index: 1, role: 'executor', assigned_tasks: [] },
          { name: 'worker-2', index: 2, role: 'executor', assigned_tasks: [] },
        ],
      });
      await writeJson(join(stateDir, 'hud-state.json'), {
        last_turn_at: new Date().toISOString(),
        turn_count: 1,
      });
      for (const worker of ['worker-1', 'worker-2']) {
        await mkdir(join(workersDir, worker), { recursive: true });
        await writeJson(join(workersDir, worker, 'status.json'), {
          state: 'idle',
          updated_at: new Date().toISOString(),
        });
      }

      await writeFile(fakeTmuxPath, buildFakeTmux(tmuxLogPath));
      await chmod(fakeTmuxPath, 0o755);

      const result = runNotifyHook(cwd, fakeBinDir);
      assert.equal(result.status, 0, `notify-hook failed: ${result.stderr || result.stdout}`);

      const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
      assert.match(tmuxLog, /send-keys/);
      assert.match(tmuxLog, /-t %97/, 'should still target the leader pane');
      assert.match(tmuxLog, /\[OMX\] All 2 workers idle/, 'global team-state fallback should still fire idle nudge');
    });
  });

  it('falls back to canonical team state when coarse team-state is missing', async () => {
    await withTempWorkingDir(async (cwd) => {
      const fakeBinDir = join(cwd, 'fake-bin');
      const fakeTmuxPath = join(fakeBinDir, 'tmux');
      const tmuxLogPath = join(cwd, 'tmux.log');

      await mkdir(fakeBinDir, { recursive: true });
      await writeCanonicalTeamFixture(cwd, {
        teamName: 'canonical-missing',
        sessionId: 'sess-canonical-missing',
        ownerSessionId: 'sess-canonical-missing',
      });
      await writeFile(fakeTmuxPath, buildFakeTmux(tmuxLogPath));
      await chmod(fakeTmuxPath, 0o755);

      const result = runNotifyHook(cwd, fakeBinDir, {
        OMX_SESSION_ID: 'sess-canonical-missing',
      });
      assert.equal(result.status, 0, `notify-hook failed: ${result.stderr || result.stdout}`);

      const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
      assert.match(tmuxLog, /send-keys/);
      assert.match(tmuxLog, /-t %97/, 'should target canonical leader pane');
      assert.match(tmuxLog, /\[OMX\] All 2 workers idle/, 'canonical fallback should still fire idle nudge');
    });
  });

  it('does not let stale root deep-interview state suppress session-scoped leader nudges', async () => {
    await withTempWorkingDir(async (cwd) => {
      const fakeBinDir = join(cwd, 'fake-bin');
      const fakeTmuxPath = join(fakeBinDir, 'tmux');
      const tmuxLogPath = join(cwd, 'tmux.log');
      const sessionId = 'sess-stale-root-deep-interview';
      const stateDir = join(cwd, '.omx', 'state');

      await mkdir(fakeBinDir, { recursive: true });
      await writeCanonicalTeamFixture(cwd, {
        teamName: 'stale-root-di',
        sessionId,
        ownerSessionId: sessionId,
      });
      await writeJson(join(stateDir, 'deep-interview-state.json'), {
        active: true,
        current_phase: 'intent-first',
        session_id: 'other-session',
      });
      await writeFile(fakeTmuxPath, buildFakeTmux(tmuxLogPath));
      await chmod(fakeTmuxPath, 0o755);

      const result = runNotifyHook(cwd, fakeBinDir, {
        OMX_SESSION_ID: sessionId,
      });
      assert.equal(result.status, 0, `notify-hook failed: ${result.stderr || result.stdout}`);

      const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
      assert.match(tmuxLog, /send-keys/);
      assert.match(tmuxLog, /\[OMX\] All 2 workers idle/, 'session-scoped nudge should ignore stale root deep-interview state');
    });
  });

  it('falls back to canonical team state when coarse team-state is inactive', async () => {
    await withTempWorkingDir(async (cwd) => {
      const fakeBinDir = join(cwd, 'fake-bin');
      const fakeTmuxPath = join(fakeBinDir, 'tmux');
      const tmuxLogPath = join(cwd, 'tmux.log');

      await mkdir(fakeBinDir, { recursive: true });
      await writeCanonicalTeamFixture(cwd, {
        teamName: 'canonical-inactive',
        sessionId: 'sess-canonical-inactive',
        ownerSessionId: 'sess-canonical-inactive',
        coarseState: 'inactive',
      });
      await writeFile(fakeTmuxPath, buildFakeTmux(tmuxLogPath));
      await chmod(fakeTmuxPath, 0o755);

      const result = runNotifyHook(cwd, fakeBinDir, {
        OMX_SESSION_ID: 'sess-canonical-inactive',
      });
      assert.equal(result.status, 0, `notify-hook failed: ${result.stderr || result.stdout}`);

      const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
      assert.match(tmuxLog, /send-keys/);
      assert.match(tmuxLog, /-t %97/, 'should still target canonical leader pane');
      assert.match(tmuxLog, /\[OMX\] All 2 workers idle/, 'inactive coarse state should still fall back canonically');
    });
  });

  it('ignores invalid team_name before canonical leader follow-up team path joins', async () => {
    await withTempWorkingDir(async (cwd) => {
      const fakeBinDir = join(cwd, 'fake-bin');
      const fakeTmuxPath = join(fakeBinDir, 'tmux');
      const tmuxLogPath = join(cwd, 'tmux.log');

      await mkdir(fakeBinDir, { recursive: true });
      await writeCanonicalTeamFixture(cwd, {
        teamName: 'canonical-safe',
        sessionId: 'sess-canonical-safe',
        ownerSessionId: 'sess-canonical-safe',
        coarseState: 'inactive',
      });
      const teamRoot = join(cwd, '.omx', 'state', 'team');
      await mkdir(join(teamRoot, '..-bad-team'), { recursive: true });
      await writeJson(join(teamRoot, '..-bad-team', 'manifest.v2.json'), {
        schema_version: 2,
        name: '..-bad-team',
        task: 'invalid canonical fallback fixture',
        leader: { session_id: 'sess-canonical-safe', worker_id: 'leader-fixed', role: 'coordinator' },
        tmux_session: 'bad:0',
        leader_pane_id: '%666',
        leader_pane_pid: 12666,
        hud_pane_id: null,
        resize_hook_name: null,
        resize_hook_target: null,
        worker_count: 1,
        next_task_id: 1,
        workers: [{ name: 'worker-1', index: 1, pane_id: '%666', role: 'executor' }],
        created_at: new Date().toISOString(),
        policy: {
          worker_launch_mode: 'interactive',
          display_mode: 'split_pane',
          dispatch_mode: 'hook_preferred_with_fallback',
          dispatch_ack_timeout_ms: 2000,
        },
        governance: {
          delegation_only: false,
          plan_approval_required: false,
          nested_teams_allowed: false,
          one_team_per_leader_session: true,
          cleanup_requires_all_workers_inactive: true,
        },
        lifecycle_profile: 'default',
        permissions_snapshot: {
          approval_mode: 'never',
          sandbox_mode: 'danger-full-access',
          network_access: true,
        },
      });
      await writeJson(join(teamRoot, '..-bad-team', 'phase.json'), {
        current_phase: 'team-exec',
        updated_at: new Date().toISOString(),
        transitions: [],
      });
      await writeFile(fakeTmuxPath, buildFakeTmux(tmuxLogPath));
      await chmod(fakeTmuxPath, 0o755);

      const result = runNotifyHook(cwd, fakeBinDir, {
        OMX_SESSION_ID: 'sess-canonical-safe',
      });
      assert.equal(result.status, 0, `notify-hook failed: ${result.stderr || result.stdout}`);

      const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
      assert.match(tmuxLog, /-t %97/, 'should still target the valid canonical leader pane');
      assert.doesNotMatch(tmuxLog, /%666/, 'invalid canonical team names must be ignored before joins');
      assert.match(tmuxLog, /\[OMX\] All 2 workers idle/, 'valid canonical fallback should still fire idle nudge');
    });
  });

  it('nudges leader via tmux send-keys when team is active and mailbox has messages', async () => {
    await withTempWorkingDir(async (cwd) => {
      const omxDir = join(cwd, '.omx');
      const stateDir = join(omxDir, 'state');
      const logsDir = join(omxDir, 'logs');
      const teamName = 'alpha';
      const teamDir = join(stateDir, 'team', teamName);
      const mailboxDir = join(teamDir, 'mailbox');
      const fakeBinDir = join(cwd, 'fake-bin');
      const fakeTmuxPath = join(fakeBinDir, 'tmux');
      const tmuxLogPath = join(cwd, 'tmux.log');

      await mkdir(logsDir, { recursive: true });
      await mkdir(mailboxDir, { recursive: true });
      await mkdir(fakeBinDir, { recursive: true });

      await writeJson(join(stateDir, 'team-state.json'), {
        active: true,
        team_name: teamName,
        current_phase: 'team-exec',
      });
      await writeJson(join(teamDir, 'config.json'), {
        name: teamName,
        tmux_session: 'devsess:0',
        leader_pane_id: '%91',
        leader_pane_pid: 12091,
      });
      await writeJson(join(mailboxDir, 'leader-fixed.json'), {
        worker: 'leader-fixed',
        messages: [
          {
            message_id: 'm1',
            from_worker: 'worker-1',
            to_worker: 'leader-fixed',
            body: 'ACK',
            created_at: '2026-02-14T00:00:00.000Z',
          },
        ],
      });

      await writeFile(fakeTmuxPath, buildFakeTmux(tmuxLogPath));
      await chmod(fakeTmuxPath, 0o755);

      const result = runNotifyHook(cwd, fakeBinDir);
      assert.equal(result.status, 0, `notify-hook failed: ${result.stderr || result.stdout}`);

      const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
      assert.match(tmuxLog, /send-keys/);
      assert.match(tmuxLog, /-t %91/);
      assert.doesNotMatch(tmuxLog, /-t devsess:0/);
      assert.match(tmuxLog, /Team alpha:/);
      assert.match(tmuxLog, /\[OMX_TMUX_INJECT\]/, 'should include injection marker');

      const deliveryLog = await readTeamDeliveryLog(cwd);
      assert.ok(deliveryLog.some((entry) =>
        entry.event === 'nudge_triggered'
        && entry.source === 'notify_hook'
        && entry.team === teamName
        && entry.to_worker === 'leader-fixed'
        && entry.transport === 'send-keys'
        && entry.result === 'sent'));
    });
  });

  it('suppresses leader mailbox nudge when team state disappears before injection', async () => {
    await withTempWorkingDir(async (cwd) => {
      const omxDir = join(cwd, '.omx');
      const stateDir = join(omxDir, 'state');
      const logsDir = join(omxDir, 'logs');
      const teamName = 'leader-nudge-teardown-race';
      const teamDir = join(stateDir, 'team', teamName);
      const mailboxDir = join(teamDir, 'mailbox');
      const fakeBinDir = join(cwd, 'fake-bin');
      const fakeTmuxPath = join(fakeBinDir, 'tmux');
      const tmuxLogPath = join(cwd, 'tmux.log');

      await mkdir(logsDir, { recursive: true });
      await mkdir(mailboxDir, { recursive: true });
      await mkdir(fakeBinDir, { recursive: true });

      await writeJson(join(stateDir, 'team-state.json'), {
        active: true,
        team_name: teamName,
        current_phase: 'team-exec',
      });
      await writeJson(join(teamDir, 'config.json'), {
        name: teamName,
        tmux_session: 'leader-nudge-teardown-race:0',
        leader_pane_id: '%91',
        leader_pane_pid: 12091,
        workers: [{ name: 'worker-1', index: 1, pane_id: '%11' }],
      });
      await writeJson(join(mailboxDir, 'leader-fixed.json'), {
        worker: 'leader-fixed',
        messages: [
          {
            message_id: 'late-after-shutdown',
            from_worker: 'worker-1',
            to_worker: 'leader-fixed',
            body: 'Done; please review',
            created_at: '2026-02-14T00:00:00.000Z',
          },
        ],
      });

      const quotedTeamDir = JSON.stringify(teamDir);
      await writeFile(fakeTmuxPath, `#!/usr/bin/env bash
set -eu
echo "$@" >> "${tmuxLogPath}"
cmd="$1"
shift || true
if [[ "$cmd" == "display-message" ]]; then
  target=""
  format=""
  while (($#)); do
    case "$1" in
      -p) shift ;;
      -t) target="$2"; shift 2 ;;
      *) format="$1"; shift ;;
    esac
  done
  case "$format" in
    "#{pane_id}") echo "$target" ;;
    "#{pane_in_mode}") echo "0" ;;
    "#{pane_current_command}") echo "codex" ;;
    "#{pane_start_command}") echo "codex" ;;
    "#S") echo "leader-nudge-teardown-race" ;;
    *) echo "" ;;
  esac
  exit 0
fi
if [[ "$cmd" == "list-panes" ]]; then
  printf '%%91\t0\t12091\n'
  exit 0
fi
if [[ "$cmd" == "show-option" ]]; then
  echo "team:leader-nudge-teardown-race"
  exit 0
fi
if [[ "$cmd" == "capture-pane" ]]; then
  rm -rf ${quotedTeamDir}
  echo "› Ready"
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
exit 0
`);
      await chmod(fakeTmuxPath, 0o755);

      const result = runNotifyHook(cwd, fakeBinDir);
      assert.equal(result.status, 0, `notify-hook failed: ${result.stderr || result.stdout}`);

      assert.equal(existsSync(teamDir), false, 'teardown race should remove the canonical team state');
      const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
      assert.doesNotMatch(tmuxLog, /send-keys -t %91 -l Team leader-nudge-teardown-race:/);
      assert.doesNotMatch(tmuxLog, /paste-buffer -t %91/);

      const nudgeStatePath = join(stateDir, 'team-leader-nudge.json');
      if (existsSync(nudgeStatePath)) {
        const nudgeState = JSON.parse(await readFile(nudgeStatePath, 'utf-8'));
        assert.equal(nudgeState.progress_by_team?.[teamName], undefined);
        assert.equal(nudgeState.last_nudged_by_team?.[teamName], undefined);
        assert.equal(nudgeState.last_idle_nudged_by_team?.[teamName], undefined);
      }
      assert.equal(
        existsSync(join(teamDir, 'leader-attention.json')),
        false,
        'removed team must not get recreated by leader-attention bookkeeping',
      );

      const deliveryLog = await readTeamDeliveryLog(cwd);
      assert.ok(deliveryLog.some((entry) =>
        entry.event === 'nudge_triggered'
        && entry.team === teamName
        && entry.to_worker === 'leader-fixed'
        && entry.transport === 'none'
        && entry.result === 'suppressed'
        && entry.reason === 'team_state_gone_or_shutdown'),
      'teardown-race leader mailbox nudge should be diagnostic suppression, not an actionable injection');
    });
  });

  it('does not persist bookkeeping when team is removed after the final liveness check', async () => {
    await withTempWorkingDir(async (cwd) => {
      const omxDir = join(cwd, '.omx');
      const stateDir = join(omxDir, 'state');
      const logsDir = join(omxDir, 'logs');
      const teamName = 'leader-nudge-late-persist-race';
      const teamDir = join(stateDir, 'team', teamName);
      const mailboxDir = join(teamDir, 'mailbox');
      const fakeBinDir = join(cwd, 'fake-bin');
      const fakeTmuxPath = join(fakeBinDir, 'tmux');
      const tmuxLogPath = join(cwd, 'tmux.log');

      await mkdir(logsDir, { recursive: true });
      await mkdir(mailboxDir, { recursive: true });
      await mkdir(fakeBinDir, { recursive: true });

      await writeJson(join(stateDir, 'team-state.json'), {
        active: true,
        team_name: teamName,
        current_phase: 'team-exec',
      });
      await writeJson(join(teamDir, 'config.json'), {
        name: teamName,
        tmux_session: 'leader-nudge-late-persist-race:0',
        leader_pane_id: '%91',
        leader_pane_pid: 12091,
        workers: [{ name: 'worker-1', index: 1, pane_id: '%11' }],
      });
      await writeJson(join(mailboxDir, 'leader-fixed.json'), {
        worker: 'leader-fixed',
        messages: [
          {
            message_id: 'late-persist-race',
            from_worker: 'worker-1',
            to_worker: 'leader-fixed',
            body: 'please review before shutdown completes',
            created_at: '2026-02-14T00:00:00.000Z',
          },
        ],
      });

      await writeFile(fakeTmuxPath, buildFakeTmuxWithListPanes(tmuxLogPath, ['%91\t0\t12091', '%11\t0\t12345']));
      await chmod(fakeTmuxPath, 0o755);

      try {
        setLeaderNudgeTestHooksForTests({
          beforeLeaderAttentionRename: async () => {
            await rm(teamDir, { recursive: true, force: true });
          },
        });
        await withProcessEnv({
          PATH: `${fakeBinDir}:${process.env.PATH || ''}`,
          OMX_TEAM_LEADER_NUDGE_MS: '10000',
          OMX_TEAM_LEADER_STALE_MS: '10000',
        }, async () => {
          await maybeNudgeTeamLeader({
            cwd,
            stateDir,
            logsDir,
            preComputedLeaderStale: true,
          });
        });
      } finally {
        setLeaderNudgeTestHooksForTests();
      }

      assert.equal(existsSync(teamDir), false, 'test seam should remove canonical team state during persistence');
      assert.equal(
        existsSync(join(teamDir, 'leader-attention.json')),
        false,
        'guarded persistence must not recreate leader-attention.json for the removed team',
      );

      const nudgeStatePath = join(stateDir, 'team-leader-nudge.json');
      if (existsSync(nudgeStatePath)) {
        const nudgeState = JSON.parse(await readFile(nudgeStatePath, 'utf-8'));
        assert.equal(nudgeState.progress_by_team?.[teamName], undefined);
        assert.equal(nudgeState.last_nudged_by_team?.[teamName], undefined);
        assert.equal(nudgeState.last_idle_nudged_by_team?.[teamName], undefined);
      }

      const deliveryLog = await readTeamDeliveryLog(cwd);
      assert.ok(deliveryLog.some((entry) =>
        entry.event === 'nudge_triggered'
        && entry.team === teamName
        && entry.to_worker === 'leader-fixed'
        && entry.transport === 'none'
        && entry.result === 'suppressed'
        && entry.reason === 'team_state_gone_or_shutdown'),
      'late persistence race should emit diagnostic suppression instead of stale bookkeeping');
    });
  });

  it('rolls back team nudge bookkeeping when shutdown wins immediately before global nudge-state write', async () => {
    await withTempWorkingDir(async (cwd) => {
      const stateDir = join(cwd, '.omx', 'state');
      const logsDir = join(cwd, '.omx', 'logs');
      const teamName = 'nudge-before-global-race';
      const preservedTeam = 'preserved-live-team';
      const fakeBinDir = join(cwd, 'fake-bin');
      const fakeTmuxPath = join(fakeBinDir, 'tmux');

      await writeLeaderNudgeRaceFixture(cwd, teamName);
      await mkdir(fakeBinDir, { recursive: true });
      await writeFile(fakeTmuxPath, buildFakeTmuxWithListPanes(join(cwd, 'tmux.log'), ['%11 12345']));
      await chmod(fakeTmuxPath, 0o755);
      await writeJson(join(stateDir, 'team-leader-nudge.json'), {
        progress_by_team: { [preservedTeam]: { signature: 'keep' } },
        last_nudged_by_team: { [preservedTeam]: { at: '2026-02-14T00:00:00.000Z' } },
        last_idle_nudged_by_team: { [preservedTeam]: { at: '2026-02-14T00:00:00.000Z' } },
      });

      try {
        setLeaderNudgeTestHooksForTests({
          beforeGlobalNudgeStateRename: async () => {
            await rm(join(stateDir, 'team', teamName), { recursive: true, force: true });
          },
        });
        await withProcessEnv({
          PATH: `${fakeBinDir}:${process.env.PATH || ''}`,
          OMX_TEAM_LEADER_NUDGE_MS: '10000',
          OMX_TEAM_LEADER_STALE_MS: '10000',
        }, async () => {
          await maybeNudgeTeamLeader({
            cwd,
            stateDir,
            logsDir,
            preComputedLeaderStale: true,
          });
        });
      } finally {
        setLeaderNudgeTestHooksForTests();
      }

      assert.equal(existsSync(join(stateDir, 'team', teamName)), false);
      assert.equal(existsSync(join(stateDir, 'team', teamName, 'leader-attention.json')), false);
      const nudgeState = await readNudgeState(cwd);
      assert.equal(nudgeState.progress_by_team?.[teamName], undefined);
      assert.equal(nudgeState.last_nudged_by_team?.[teamName], undefined);
      assert.equal(nudgeState.last_idle_nudged_by_team?.[teamName], undefined);
      assert.deepEqual(nudgeState.progress_by_team?.[preservedTeam], { signature: 'keep' });
      assert.equal(nudgeState.last_nudged_by_team?.[preservedTeam]?.at, '2026-02-14T00:00:00.000Z');
      assert.equal(nudgeState.last_idle_nudged_by_team?.[preservedTeam]?.at, '2026-02-14T00:00:00.000Z');
    });
  });

  it('rolls back team nudge bookkeeping when shutdown wins during global nudge-state write', async () => {
    await withTempWorkingDir(async (cwd) => {
      const stateDir = join(cwd, '.omx', 'state');
      const logsDir = join(cwd, '.omx', 'logs');
      const teamName = 'nudge-during-global-race';
      const preservedTeam = 'preserved-live-team';
      const fakeBinDir = join(cwd, 'fake-bin');
      const fakeTmuxPath = join(fakeBinDir, 'tmux');

      await writeLeaderNudgeRaceFixture(cwd, teamName);
      await mkdir(fakeBinDir, { recursive: true });
      await writeFile(fakeTmuxPath, buildFakeTmuxWithListPanes(join(cwd, 'tmux.log'), ['%11 12345']));
      await chmod(fakeTmuxPath, 0o755);
      await writeJson(join(stateDir, 'team-leader-nudge.json'), {
        progress_by_team: { [preservedTeam]: { signature: 'keep' } },
        last_nudged_by_team: { [preservedTeam]: { at: '2026-02-14T00:00:00.000Z' } },
        last_idle_nudged_by_team: { [preservedTeam]: { at: '2026-02-14T00:00:00.000Z' } },
      });

      try {
        setLeaderNudgeTestHooksForTests({
          afterGlobalNudgeStateRename: async () => {
            await rm(join(stateDir, 'team', teamName), { recursive: true, force: true });
          },
        });
        await withProcessEnv({
          PATH: `${fakeBinDir}:${process.env.PATH || ''}`,
          OMX_TEAM_LEADER_NUDGE_MS: '10000',
          OMX_TEAM_LEADER_STALE_MS: '10000',
        }, async () => {
          await maybeNudgeTeamLeader({
            cwd,
            stateDir,
            logsDir,
            preComputedLeaderStale: true,
          });
        });
      } finally {
        setLeaderNudgeTestHooksForTests();
      }

      assert.equal(existsSync(join(stateDir, 'team', teamName)), false);
      assert.equal(existsSync(join(stateDir, 'team', teamName, 'leader-attention.json')), false);
      const nudgeState = await readNudgeState(cwd);
      assert.equal(nudgeState.progress_by_team?.[teamName], undefined);
      assert.equal(nudgeState.last_nudged_by_team?.[teamName], undefined);
      assert.equal(nudgeState.last_idle_nudged_by_team?.[teamName], undefined);
      assert.deepEqual(nudgeState.progress_by_team?.[preservedTeam], { signature: 'keep' });
      assert.equal(nudgeState.last_nudged_by_team?.[preservedTeam]?.at, '2026-02-14T00:00:00.000Z');
      assert.equal(nudgeState.last_idle_nudged_by_team?.[preservedTeam]?.at, '2026-02-14T00:00:00.000Z');
    });
  });

  it('revalidates terminal_epoch before leader-attention rename', async () => {
    await assertTerminalEpochPersistenceRace('beforeLeaderAttentionRename');
  });

  it('revalidates terminal_epoch before global nudge-state rename', async () => {
    await assertTerminalEpochPersistenceRace('beforeGlobalNudgeStateRename');
  });

  it('revalidates terminal_epoch after global nudge-state rename and rolls back', async () => {
    await assertTerminalEpochPersistenceRace('afterGlobalNudgeStateRename');
  });

  it('injects leader nudge into a busy live Codex pane so the message can queue', async () => {
    await withTempWorkingDir(async (cwd) => {
      const omxDir = join(cwd, '.omx');
      const stateDir = join(omxDir, 'state');
      const logsDir = join(omxDir, 'logs');
      const teamName = 'busy-live-pane';
      const teamDir = join(stateDir, 'team', teamName);
      const mailboxDir = join(teamDir, 'mailbox');
      const fakeBinDir = join(cwd, 'fake-bin');
      const fakeTmuxPath = join(fakeBinDir, 'tmux');
      const tmuxLogPath = join(cwd, 'tmux.log');

      await mkdir(logsDir, { recursive: true });
      await mkdir(mailboxDir, { recursive: true });
      await mkdir(fakeBinDir, { recursive: true });

      await writeJson(join(stateDir, 'team-state.json'), {
        active: true,
        team_name: teamName,
        current_phase: 'team-exec',
      });
      await writeJson(join(teamDir, 'config.json'), {
        name: teamName,
        tmux_session: 'busy-live-pane:0',
        leader_pane_id: '%93',
        leader_pane_pid: 12093,
        tmux_pane_owner_id: `team:${teamName}`,
      });
      await writeJson(join(mailboxDir, 'leader-fixed.json'), {
        worker: 'leader-fixed',
        messages: [
          {
            message_id: 'busy-msg-1',
            from_worker: 'worker-1',
            to_worker: 'leader-fixed',
            body: 'Need leader review',
            created_at: '2026-03-12T00:00:00.000Z',
          },
        ],
      });

      const fakeTmux = `#!/usr/bin/env bash
set -eu
echo "$@" >> "${tmuxLogPath}"
cmd="$1"
shift || true
${fakeTmuxOwnerOptionHandler(`team:${teamName}`)}
if [[ "$cmd" == "display-message" ]]; then
  target=""
  format=""
  while (($#)); do
    case "$1" in
      -p) shift ;;
      -t) target="$2"; shift 2 ;;
      *) format="$1"; shift ;;
    esac
  done
  if [[ "$format" == "#{pane_in_mode}" && "$target" == "%93" ]]; then
    echo "0"
    exit 0
  fi
  if [[ "$format" == "#{pane_current_command}" && "$target" == "%93" ]]; then
    echo "codex"
    exit 0
  fi
  exit 0
fi
if [[ "$cmd" == "capture-pane" ]]; then
  cat <<'EOF'
OpenAI Codex
• Working… (esc to interrupt)
›
EOF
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
  printf '%%93\t0\t12093\n'
  exit 0
fi
exit 0
`;
      await writeFile(fakeTmuxPath, fakeTmux);
      await chmod(fakeTmuxPath, 0o755);

      const result = runNotifyHook(cwd, fakeBinDir);
      assert.equal(result.status, 0, `notify-hook failed: ${result.stderr || result.stdout}`);

      const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
      assert.match(tmuxLog, /display-message -p -t %93 #\{pane_in_mode\}/);
      assert.match(tmuxLog, /capture-pane -t %93 -p\n/);
      assert.match(tmuxLog, /send-keys -t %93 -l \[omx:team-notice-ledger:[a-f0-9]{24}\] Review current Team notices\./);
      assert.match(tmuxLog, /send-keys -t %93 Tab/);
      assert.match(tmuxLog, /send-keys -t %93 Enter/);
      assert.ok(
        tmuxLog.indexOf('send-keys -t %93 Tab') < tmuxLog.indexOf('send-keys -t %93 Enter'),
        'busy leader queue path should press Tab before Enter',
      );
      assert.match(tmuxLog, /\[OMX_TMUX_INJECT\]/, 'should keep the injection marker on busy-pane sends');
      assert.doesNotMatch(tmuxLog, /send-keys -t %93 -l .*busy-live-pane/, 'busy queued wake must not retain a Team reference in model-visible input');
      const ledger = JSON.parse(await readFile(join(stateDir, 'team', 'notice-ledger.json'), 'utf-8')) as {
        notices?: Record<string, { teamName?: string; noticeClass?: string; presentedAt?: string }>;
      };
      assert.ok(Object.values(ledger.notices ?? {}).some((notice) =>
        notice.teamName === teamName && notice.noticeClass === 'mailbox' && notice.presentedAt === undefined));

      const eventsPath = join(teamDir, 'events', 'events.ndjson');
      assert.ok(existsSync(eventsPath), 'events.ndjson should exist');
      const events = (await readFile(eventsPath, 'utf-8')).trim().split('\n').filter(Boolean).map((line) => JSON.parse(line));
      assert.ok(events.some((entry: { type?: string; reason?: string }) =>
        entry.type === 'team_leader_nudge' && entry.reason === 'new_mailbox_message'));
      assert.ok(!events.some((entry: { type?: string; reason?: string }) =>
        entry.type === 'leader_notification_deferred' && entry.reason === 'pane_has_active_task'));
    });
  });

  it('surfaces ack-like mailbox replies without work-start evidence as missing-start nudges', async () => {
    await withTempWorkingDir(async (cwd) => {
      const omxDir = join(cwd, '.omx');
      const stateDir = join(omxDir, 'state');
      const logsDir = join(omxDir, 'logs');
      const teamName = 'ack-missing-start';
      const teamDir = join(stateDir, 'team', teamName);
      const mailboxDir = join(teamDir, 'mailbox');
      const workersDir = join(teamDir, 'workers');
      const fakeBinDir = join(cwd, 'fake-bin');
      const fakeTmuxPath = join(fakeBinDir, 'tmux');
      const tmuxLogPath = join(cwd, 'tmux.log');

      await mkdir(logsDir, { recursive: true });
      await mkdir(mailboxDir, { recursive: true });
      await mkdir(join(workersDir, 'worker-1'), { recursive: true });
      await mkdir(fakeBinDir, { recursive: true });

      await writeJson(join(stateDir, 'team-state.json'), {
        active: true,
        team_name: teamName,
        current_phase: 'team-exec',
      });
      await writeJson(join(teamDir, 'config.json'), {
        name: teamName,
        tmux_session: 'ack-sess:0',
        leader_pane_id: '%94',
        leader_pane_pid: 12094,
        workers: [
          { name: 'worker-1', index: 1, role: 'executor', assigned_tasks: ['1'] },
        ],
      });
      await writeJson(join(mailboxDir, 'leader-fixed.json'), {
        worker: 'leader-fixed',
        messages: [
          {
            message_id: 'ack-1',
            from_worker: 'worker-1',
            to_worker: 'leader-fixed',
            body: 'on it',
            created_at: '2026-02-14T00:00:00.000Z',
          },
        ],
      });

      await writeFile(fakeTmuxPath, buildFakeTmux(tmuxLogPath));
      await chmod(fakeTmuxPath, 0o755);

      const result = runNotifyHook(cwd, fakeBinDir);
      assert.equal(result.status, 0, `notify-hook failed: ${result.stderr || result.stdout}`);

      const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
      assert.match(tmuxLog, /worker-1 said "on it"/);
      assert.match(tmuxLog, /no start evidence/);
      assert.match(tmuxLog, /status: unknown/);
      assert.match(tmuxLog, /Next: check worker-1 msg\/output, confirm task in omx team status ack-missing-start/);
      assert.doesNotMatch(tmuxLog, /\[OMX_INTENT:/);

      const eventsPath = join(teamDir, 'events', 'events.ndjson');
      const events = (await readFile(eventsPath, 'utf-8')).trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
      const nudgeEvent = events.find((e: { type?: string; reason?: string; orchestration_intent?: string }) =>
        e.type === 'team_leader_nudge' && e.reason === 'ack_without_start_evidence');
      assert.ok(nudgeEvent, 'should emit an ack_without_start_evidence leader nudge');
      assert.equal(nudgeEvent.orchestration_intent, 'followup-relaunch');
    });
  });

  it('does not classify ack-like replies as missing-start after a worker has claimed work', async () => {
    await withTempWorkingDir(async (cwd) => {
      const omxDir = join(cwd, '.omx');
      const stateDir = join(omxDir, 'state');
      const logsDir = join(omxDir, 'logs');
      const teamName = 'ack-with-start';
      const teamDir = join(stateDir, 'team', teamName);
      const mailboxDir = join(teamDir, 'mailbox');
      const workersDir = join(teamDir, 'workers');
      const tasksDir = join(teamDir, 'tasks');
      const fakeBinDir = join(cwd, 'fake-bin');
      const fakeTmuxPath = join(fakeBinDir, 'tmux');
      const tmuxLogPath = join(cwd, 'tmux.log');

      await mkdir(logsDir, { recursive: true });
      await mkdir(mailboxDir, { recursive: true });
      await mkdir(join(workersDir, 'worker-1'), { recursive: true });
      await mkdir(tasksDir, { recursive: true });
      await mkdir(fakeBinDir, { recursive: true });

      await writeJson(join(stateDir, 'team-state.json'), {
        active: true,
        team_name: teamName,
        current_phase: 'team-exec',
      });
      await writeJson(join(teamDir, 'config.json'), {
        name: teamName,
        tmux_session: 'ack-started:0',
        leader_pane_id: '%95',
        leader_pane_pid: 12095,
        workers: [
          { name: 'worker-1', index: 1, role: 'executor', assigned_tasks: ['1'] },
        ],
      });
      await writeJson(join(stateDir, 'hud-state.json'), {
        last_turn_at: new Date().toISOString(),
        turn_count: 1,
      });
      await writeJson(join(workersDir, 'worker-1', 'status.json'), {
        state: 'working',
        current_task_id: '1',
        updated_at: new Date().toISOString(),
      });
      await writeJson(join(tasksDir, 'task-1.json'), {
        id: '1',
        subject: 'Investigate failure',
        description: 'trace ack without start',
        status: 'in_progress',
        owner: 'worker-1',
        created_at: new Date().toISOString(),
      });
      await writeJson(join(mailboxDir, 'leader-fixed.json'), {
        worker: 'leader-fixed',
        messages: [
          {
            message_id: 'ack-2',
            from_worker: 'worker-1',
            to_worker: 'leader-fixed',
            body: 'on it',
            created_at: '2026-02-14T00:00:00.000Z',
          },
        ],
      });

      await writeFile(fakeTmuxPath, buildFakeTmux(tmuxLogPath));
      await chmod(fakeTmuxPath, 0o755);

      const result = runNotifyHook(cwd, fakeBinDir);
      assert.equal(result.status, 0, `notify-hook failed: ${result.stderr || result.stdout}`);

      const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
      assert.doesNotMatch(tmuxLog, /no start evidence/);
      assert.match(tmuxLog, /Team ack-with-start: 1 msg\(s\) for leader\./);
      assert.match(tmuxLog, /Next: read messages; keep orchestrating; if done, gracefully shut down: omx team shutdown ack-with-start\./);

      const eventsPath = join(teamDir, 'events', 'events.ndjson');
      const events = (await readFile(eventsPath, 'utf-8')).trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
      const nudgeEvent = events.find((e: { type?: string; reason?: string; orchestration_intent?: string }) => e.type === 'team_leader_nudge');
      assert.equal(nudgeEvent?.reason, 'new_mailbox_message');
    });
  });



  it('does not re-nudge for the same fresh mailbox message on repeated notify-hook runs', async () => {
    await withTempWorkingDir(async (cwd) => {
      const omxDir = join(cwd, '.omx');
      const stateDir = join(omxDir, 'state');
      const logsDir = join(omxDir, 'logs');
      const teamName = 'fresh-mailbox-bounded';
      const teamDir = join(stateDir, 'team', teamName);
      const mailboxDir = join(teamDir, 'mailbox');
      const fakeBinDir = join(cwd, 'fake-bin');
      const fakeTmuxPath = join(fakeBinDir, 'tmux');
      const tmuxLogPath = join(cwd, 'tmux.log');

      await mkdir(logsDir, { recursive: true });
      await mkdir(mailboxDir, { recursive: true });
      await mkdir(fakeBinDir, { recursive: true });

      await writeJson(join(stateDir, 'team-state.json'), {
        active: true,
        team_name: teamName,
        current_phase: 'team-exec',
      });
      await writeJson(join(teamDir, 'config.json'), {
        name: teamName,
        tmux_session: 'fresh-mailbox-bounded:0',
        leader_pane_id: '%97',
        leader_pane_pid: 12097,
        workers: [
          { name: 'worker-1', index: 1, role: 'executor', assigned_tasks: ['1'] },
        ],
      });
      await writeJson(join(stateDir, 'hud-state.json'), {
        last_turn_at: new Date().toISOString(),
        turn_count: 1,
      });
      await writeJson(join(mailboxDir, 'leader-fixed.json'), {
        worker: 'leader-fixed',
        messages: [
          {
            message_id: 'same-msg-1',
            from_worker: 'worker-1',
            to_worker: 'leader-fixed',
            body: 'please review',
            created_at: '2026-02-14T00:00:00.000Z',
          },
        ],
      });

      await writeFile(fakeTmuxPath, buildFakeTmux(tmuxLogPath));
      await chmod(fakeTmuxPath, 0o755);

      const first = runNotifyHook(cwd, fakeBinDir, { OMX_TEAM_LEADER_NUDGE_MS: '600000' });
      assert.equal(first.status, 0, `notify-hook failed: ${first.stderr || first.stdout}`);
      const second = runNotifyHook(cwd, fakeBinDir, { OMX_TEAM_LEADER_NUDGE_MS: '600000' });
      assert.equal(second.status, 0, `notify-hook failed: ${second.stderr || second.stdout}`);

      const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
      const sends = tmuxLog.match(/send-keys -t %97 -l Team fresh-mailbox-bounded: 1 msg\(s\) for leader\./g) || [];
      assert.equal(sends.length, 1, 'same mailbox message should not trigger repeated non-stale nudges');
    });
  });

  it('does not inject leader nudge into a shell pane', async () => {
    await withTempWorkingDir(async (cwd) => {
      const omxDir = join(cwd, '.omx');
      const stateDir = join(omxDir, 'state');
      const logsDir = join(omxDir, 'logs');
      const teamName = 'shell-guard';
      const teamDir = join(stateDir, 'team', teamName);
      const mailboxDir = join(teamDir, 'mailbox');
      const fakeBinDir = join(cwd, 'fake-bin');
      const fakeTmuxPath = join(fakeBinDir, 'tmux');
      const tmuxLogPath = join(cwd, 'tmux.log');

      await mkdir(logsDir, { recursive: true });
      await mkdir(mailboxDir, { recursive: true });
      await mkdir(fakeBinDir, { recursive: true });

      await writeJson(join(stateDir, 'team-state.json'), {
        active: true,
        team_name: teamName,
        current_phase: 'team-exec',
      });
      await writeJson(join(teamDir, 'config.json'), {
        name: teamName,
        tmux_session: 'shell-guard:0',
        leader_pane_id: '%71',
        leader_pane_pid: 12071,
      });
      await writeJson(join(mailboxDir, 'leader-fixed.json'), {
        worker: 'leader-fixed',
        messages: [
          {
            message_id: 'm1',
            from_worker: 'worker-1',
            to_worker: 'leader-fixed',
            body: 'ACK',
            created_at: '2026-02-14T00:00:00.000Z',
          },
        ],
      });

      const fakeTmux = `#!/usr/bin/env bash
set -eu
echo "$@" >> "${tmuxLogPath}"
cmd="$1"
shift || true
${fakeTmuxOwnerOptionHandler(`team:${teamName}`)}
if [[ "$cmd" == "display-message" ]]; then
  target=""
  format=""
  while (($#)); do
    case "$1" in
      -p) shift ;;
      -t) target="$2"; shift 2 ;;
      *) format="$1"; shift ;;
    esac
  done
  if [[ "$format" == "#{pane_current_command}" && "$target" == "%71" ]]; then
    echo "zsh"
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
  printf '%%71\t0\t12071\n'
  exit 0
fi
exit 0
`;
      await writeFile(fakeTmuxPath, fakeTmux);
      await chmod(fakeTmuxPath, 0o755);

      const result = runNotifyHook(cwd, fakeBinDir);
      assert.equal(result.status, 0, `notify-hook failed: ${result.stderr || result.stdout}`);

      const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
      assert.match(tmuxLog, /display-message -p -t %71 #\{pane_current_command\}/);
      assert.doesNotMatch(tmuxLog, /send-keys -t %71/, 'should not inject into a shell pane');

      const eventsPath = join(teamDir, 'events', 'events.ndjson');
      const events = (await readFile(eventsPath, 'utf-8')).trim().split('\n').filter(Boolean).map((line) => JSON.parse(line));
      const deferred = events.find((entry: { type?: string; reason?: string }) =>
        entry.type === 'leader_notification_deferred' && entry.reason === 'leader_pane_shell_no_injection');
      assert.ok(deferred, 'should emit deferred event for shell-pane leader');
      assert.equal(deferred.pane_current_command, 'zsh');
    });
  });

  it('injects leader nudge even while the leader pane has an active task', async () => {
    await withTempWorkingDir(async (cwd) => {
      const omxDir = join(cwd, '.omx');
      const stateDir = join(omxDir, 'state');
      const logsDir = join(omxDir, 'logs');
      const teamName = 'busy-leader-queue';
      const teamDir = join(stateDir, 'team', teamName);
      const mailboxDir = join(teamDir, 'mailbox');
      const fakeBinDir = join(cwd, 'fake-bin');
      const fakeTmuxPath = join(fakeBinDir, 'tmux');
      const tmuxLogPath = join(cwd, 'tmux.log');

      await mkdir(logsDir, { recursive: true });
      await mkdir(mailboxDir, { recursive: true });
      await mkdir(fakeBinDir, { recursive: true });

      await writeJson(join(stateDir, 'team-state.json'), {
        active: true,
        team_name: teamName,
        current_phase: 'team-exec',
      });
      await writeJson(join(teamDir, 'config.json'), {
        name: teamName,
        tmux_session: 'busy-leader-queue:0',
        leader_pane_id: '%73',
        leader_pane_pid: 12073,
      });
      await writeJson(join(mailboxDir, 'leader-fixed.json'), {
        worker: 'leader-fixed',
        messages: [
          {
            message_id: 'm1',
            from_worker: 'worker-1',
            to_worker: 'leader-fixed',
            body: 'please review queued message',
            created_at: '2026-03-12T00:00:00.000Z',
          },
        ],
      });

      const fakeTmux = `#!/usr/bin/env bash
set -eu
echo "$@" >> "${tmuxLogPath}"
cmd="$1"
shift || true
${fakeTmuxOwnerOptionHandler(`team:${teamName}`)}
if [[ "$cmd" == "display-message" ]]; then
  target=""
  format=""
  while (($#)); do
    case "$1" in
      -p) shift ;;
      -t) target="$2"; shift 2 ;;
      *) format="$1"; shift ;;
    esac
  done
  if [[ "$format" == "#{pane_in_mode}" && "$target" == "%73" ]]; then
    echo "0"
    exit 0
  fi
  if [[ "$format" == "#{pane_current_command}" && "$target" == "%73" ]]; then
    echo "codex"
    exit 0
  fi
  exit 0
fi
if [[ "$cmd" == "capture-pane" ]]; then
  printf "• Running tests (3m 12s • esc to interrupt)\\n"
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
  printf '%%73\t0\t12073\n'
  exit 0
fi
exit 0
`;
      await writeFile(fakeTmuxPath, fakeTmux);
      await chmod(fakeTmuxPath, 0o755);

      const result = runNotifyHook(cwd, fakeBinDir);
      assert.equal(result.status, 0, `notify-hook failed: ${result.stderr || result.stdout}`);

      const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
      assert.match(tmuxLog, /capture-pane/);
      assert.match(tmuxLog, /send-keys -t %73/, 'should inject into a busy leader pane so Codex can queue the message');
      assert.match(tmuxLog, /send-keys -t %73 Tab/);
      assert.match(tmuxLog, /send-keys -t %73 Enter/);
      assert.ok(
        tmuxLog.indexOf('send-keys -t %73 Tab') < tmuxLog.indexOf('send-keys -t %73 Enter'),
        'busy leader queue path should press Tab before Enter',
      );

      const eventsPath = join(teamDir, 'events', 'events.ndjson');
      if (existsSync(eventsPath)) {
        const events = (await readFile(eventsPath, 'utf-8')).trim().split('\n').filter(Boolean).map((line) => JSON.parse(line));
        const deferred = events.find((entry: { type?: string; reason?: string }) =>
          entry.type === 'leader_notification_deferred' && entry.reason === 'pane_has_active_task');
        assert.equal(deferred, undefined, 'busy leader pane should no longer defer notifications');
      }
    });
  });

  it('defers leader nudge when capture-pane cannot verify readiness despite authoritative live-pane proof', async () => {
    await withTempWorkingDir(async (cwd) => {
      const omxDir = join(cwd, '.omx');
      const stateDir = join(omxDir, 'state');
      const logsDir = join(omxDir, 'logs');
      const teamName = 'capture-failure-live-leader';
      const teamDir = join(stateDir, 'team', teamName);
      const mailboxDir = join(teamDir, 'mailbox');
      const fakeBinDir = join(cwd, 'fake-bin');
      const fakeTmuxPath = join(fakeBinDir, 'tmux');
      const tmuxLogPath = join(cwd, 'tmux.log');

      await mkdir(logsDir, { recursive: true });
      await mkdir(mailboxDir, { recursive: true });
      await mkdir(fakeBinDir, { recursive: true });

      await writeJson(join(stateDir, 'team-state.json'), {
        active: true,
        team_name: teamName,
        current_phase: 'team-exec',
      });
      await writeJson(join(teamDir, 'config.json'), {
        name: teamName,
        tmux_session: 'capture-failure-live-leader:0',
        leader_pane_id: '%74',
        leader_pane_pid: 12074,
      });
      await writeJson(join(mailboxDir, 'leader-fixed.json'), {
        worker: 'leader-fixed',
        messages: [
          {
            message_id: 'm1',
            from_worker: 'worker-1',
            to_worker: 'leader-fixed',
            body: 'please review capture failure path',
            created_at: '2026-03-12T00:00:00.000Z',
          },
        ],
      });

      const fakeTmux = `#!/usr/bin/env bash
set -eu
echo "$@" >> "${tmuxLogPath}"
cmd="$1"
shift || true
${fakeTmuxOwnerOptionHandler(`team:${teamName}`)}
if [[ "$cmd" == "display-message" ]]; then
  target=""
  format=""
  while (($#)); do
    case "$1" in
      -p) shift ;;
      -t) target="$2"; shift 2 ;;
      *) format="$1"; shift ;;
    esac
  done
  if [[ "$format" == "#{pane_in_mode}" && "$target" == "%74" ]]; then
    echo "0"
    exit 0
  fi
  if [[ "$format" == "#{pane_current_command}" && "$target" == "%74" ]]; then
    echo "codex"
    exit 0
  fi
  exit 0
fi
if [[ "$cmd" == "capture-pane" ]]; then
  echo "capture failed" >&2
  exit 1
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
  printf '%%74\t0\t12074\n'
  exit 0
fi
exit 0
`;
      await writeFile(fakeTmuxPath, fakeTmux);
      await chmod(fakeTmuxPath, 0o755);

      const result = runNotifyHook(cwd, fakeBinDir);
      assert.equal(result.status, 0, `notify-hook failed: ${result.stderr || result.stdout}`);

      const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
      assert.match(tmuxLog, /list-panes -a -F #\{pane_id\}\t#\{pane_dead\}\t#\{pane_pid\}/, 'should retain authoritative exact-pane live proof');
      assert.match(tmuxLog, /display-message -p -t %74 #\{pane_current_command\}/, 'should query the exact pane command before capture readiness');
      assert.match(tmuxLog, /capture-pane -t %74 -p\n/);
      assert.doesNotMatch(tmuxLog, /(?:set-buffer|paste-buffer|send-keys)/, 'capture readiness failure must suppress all input-effect tmux commands');

      const eventsPath = join(teamDir, 'events', 'events.ndjson');
      const events = (await readFile(eventsPath, 'utf-8')).trim().split('\n').filter(Boolean).map((line) => JSON.parse(line));
      const deferred = events.find((entry: { type?: string; reason?: string; pane_current_command?: string; tmux_injection_attempted?: boolean }) =>
        entry.type === 'leader_notification_deferred' && entry.reason === 'pane_readiness_unverified');
      assert.ok(deferred, 'capture readiness failure should emit a fail-closed deferred event');
      assert.equal(deferred.pane_current_command, 'codex');
      assert.equal(deferred.tmux_injection_attempted, false);

      const deliveryLog = await readTeamDeliveryLog(cwd);
      assert.ok(deliveryLog.some((entry) =>
        entry.event === 'nudge_triggered'
        && entry.team === teamName
        && entry.to_worker === 'leader-fixed'
        && entry.transport === 'none'
        && entry.result === 'deferred'
        && entry.reason === 'pane_readiness_unverified'), 'capture readiness failure should record a fail-closed delivery receipt');
    });
  });

  it('suppresses duplicate visible leader injection when the pane already shows the same classified state', async () => {
    await withTempWorkingDir(async (cwd) => {
      const omxDir = join(cwd, '.omx');
      const stateDir = join(omxDir, 'state');
      const logsDir = join(omxDir, 'logs');
      const teamName = 'same-classified-state';
      const teamDir = join(stateDir, 'team', teamName);
      const mailboxDir = join(teamDir, 'mailbox');
      const fakeBinDir = join(cwd, 'fake-bin');
      const fakeTmuxPath = join(fakeBinDir, 'tmux');
      const tmuxLogPath = join(cwd, 'tmux.log');

      await mkdir(logsDir, { recursive: true });
      await mkdir(mailboxDir, { recursive: true });
      await mkdir(fakeBinDir, { recursive: true });

      await writeJson(join(stateDir, 'team-state.json'), {
        active: true,
        team_name: teamName,
        current_phase: 'team-exec',
      });
      await writeJson(join(teamDir, 'config.json'), {
        name: teamName,
        tmux_session: 'same-classified-state:0',
        leader_pane_id: '%75',
        leader_pane_pid: 12075,
      });
      await writeJson(join(mailboxDir, 'leader-fixed.json'), {
        worker: 'leader-fixed',
        messages: [
          {
            message_id: 'same-classified-msg',
            from_worker: 'worker-1',
            to_worker: 'leader-fixed',
            body: 'please review latest output',
            created_at: '2026-03-12T00:00:00.000Z',
          },
        ],
      });

      const fakeTmux = `#!/usr/bin/env bash
set -eu
echo "$@" >> "${tmuxLogPath}"
cmd="$1"
shift || true
${fakeTmuxOwnerOptionHandler(`team:${teamName}`)}
if [[ "$cmd" == "display-message" ]]; then
  target=""
  format=""
  while (($#)); do
    case "$1" in
      -p) shift ;;
      -t) target="$2"; shift 2 ;;
      *) format="$1"; shift ;;
    esac
  done
  if [[ "$format" == "#{pane_in_mode}" && "$target" == "%75" ]]; then
    echo "0"
    exit 0
  fi
  if [[ "$format" == "#{pane_current_command}" && "$target" == "%75" ]]; then
    echo "codex"
    exit 0
  fi
  exit 0
fi
if [[ "$cmd" == "capture-pane" ]]; then
  cat <<'EOF'
Team same-classified-state: 1 msg(s) for leader. Next: read messages; keep orchestrating; if done, gracefully shut down: omx team shutdown same-classified-state.
EOF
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
  printf '%%75\t0\t12075\n'
  exit 0
fi
exit 0
`;
      await writeFile(fakeTmuxPath, fakeTmux);
      await chmod(fakeTmuxPath, 0o755);

      const result = runNotifyHook(cwd, fakeBinDir);
      assert.equal(result.status, 0, `notify-hook failed: ${result.stderr || result.stdout}`);

      const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
      assert.match(tmuxLog, /capture-pane -t %75 -p\n/);
      assert.doesNotMatch(tmuxLog, /send-keys -t %75 -l Team same-classified-state: 1 msg\(s\) for leader\./, 'same visible classified state should not be reinjected');

      const eventsPath = join(teamDir, 'events', 'events.ndjson');
      const events = (await readFile(eventsPath, 'utf-8')).trim().split('\n').filter(Boolean).map((line) => JSON.parse(line));
      const nudgeEvent = events.find((entry: { type?: string; reason?: string; orchestration_intent?: string }) =>
        entry.type === 'team_leader_nudge' && entry.reason === 'new_mailbox_message');
      assert.ok(nudgeEvent, 'suppressed visible sends should still emit leader nudge events');
      assert.equal(nudgeEvent.orchestration_intent, 'pending-mailbox-review');

      const deliveryLog = await readTeamDeliveryLog(cwd);
      assert.ok(deliveryLog.some((entry) =>
        entry.event === 'nudge_triggered'
        && entry.team === teamName
        && entry.to_worker === 'leader-fixed'
        && entry.result === 'suppressed'
        && entry.reason === 'new_mailbox_message'
        && entry.suppression_reason === 'pane_already_shows_same_classified_state'));
    });
  });

  it('does not inject leader nudge while leader pane is in copy-mode', async () => {
    await withTempWorkingDir(async (cwd) => {
      const omxDir = join(cwd, '.omx');
      const stateDir = join(omxDir, 'state');
      const logsDir = join(omxDir, 'logs');
      const teamName = 'scroll-guard';
      const teamDir = join(stateDir, 'team', teamName);
      const mailboxDir = join(teamDir, 'mailbox');
      const fakeBinDir = join(cwd, 'fake-bin');
      const fakeTmuxPath = join(fakeBinDir, 'tmux');
      const tmuxLogPath = join(cwd, 'tmux.log');

      await mkdir(logsDir, { recursive: true });
      await mkdir(mailboxDir, { recursive: true });
      await mkdir(fakeBinDir, { recursive: true });

      await writeJson(join(stateDir, 'team-state.json'), {
        active: true,
        team_name: teamName,
        current_phase: 'team-exec',
      });
      await writeJson(join(teamDir, 'config.json'), {
        name: teamName,
        tmux_session: 'scroll-guard:0',
        leader_pane_id: '%72',
        leader_pane_pid: 12072,
      });
      await writeJson(join(mailboxDir, 'leader-fixed.json'), {
        worker: 'leader-fixed',
        messages: [
          {
            message_id: 'm1',
            from_worker: 'worker-1',
            to_worker: 'leader-fixed',
            body: 'follow up',
            created_at: '2026-03-12T00:00:00.000Z',
          },
        ],
      });

      const fakeTmux = `#!/usr/bin/env bash
set -eu
echo "$@" >> "${tmuxLogPath}"
cmd="$1"
shift || true
${fakeTmuxOwnerOptionHandler(`team:${teamName}`)}
if [[ "$cmd" == "display-message" ]]; then
  target=""
  format=""
  while (($#)); do
    case "$1" in
      -p) shift ;;
      -t) target="$2"; shift 2 ;;
      *) format="$1"; shift ;;
    esac
  done
  if [[ "$format" == "#{pane_in_mode}" && "$target" == "%72" ]]; then
    echo "1"
    exit 0
  fi
  if [[ "$format" == "#{pane_current_command}" && "$target" == "%72" ]]; then
    echo "codex"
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
  printf '%%72\t0\t12072\n'
  exit 0
fi
exit 0
`;
      await writeFile(fakeTmuxPath, fakeTmux);
      await chmod(fakeTmuxPath, 0o755);

      const result = runNotifyHook(cwd, fakeBinDir);
      assert.equal(result.status, 0, `notify-hook failed: ${result.stderr || result.stdout}`);

      const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
      assert.match(tmuxLog, /display-message -p -t %72 #\{pane_in_mode\}/);
      assert.doesNotMatch(tmuxLog, /send-keys -t %72/, 'should not inject into a scrolling leader pane');

      const eventsPath = join(teamDir, 'events', 'events.ndjson');
      const events = (await readFile(eventsPath, 'utf-8')).trim().split('\n').filter(Boolean).map((line) => JSON.parse(line));
      const deferred = events.find((entry: { type?: string; reason?: string }) =>
        entry.type === 'leader_notification_deferred' && entry.reason === 'scroll_active');
      assert.ok(deferred, 'should emit deferred event for scrolling leader pane');
    });
  });

  it('syncs stale root team-state to inactive when team-local phase is already terminal', async () => {
    await withTempWorkingDir(async (cwd) => {
      const omxDir = join(cwd, '.omx');
      const stateDir = join(omxDir, 'state');
      const logsDir = join(omxDir, 'logs');
      const teamName = 'terminal-sync';
      const teamDir = join(stateDir, 'team', teamName);
      const fakeBinDir = join(cwd, 'fake-bin');
      const fakeTmuxPath = join(fakeBinDir, 'tmux');
      const tmuxLogPath = join(cwd, 'tmux.log');

      await mkdir(logsDir, { recursive: true });
      await mkdir(teamDir, { recursive: true });
      await mkdir(fakeBinDir, { recursive: true });

      await writeJson(join(stateDir, 'team-state.json'), {
        active: true,
        team_name: teamName,
        current_phase: 'team-exec',
      });
      await writeJson(join(teamDir, 'phase.json'), {
        current_phase: 'complete',
        transitions: [
          { from: 'team-verify', to: 'complete', at: '2026-03-09T19:20:19.088Z' },
        ],
        updated_at: '2026-03-09T19:20:19.088Z',
      });

      await writeFile(fakeTmuxPath, buildFakeTmux(tmuxLogPath));
      await chmod(fakeTmuxPath, 0o755);

      const result = runNotifyHook(cwd, fakeBinDir);
      assert.equal(result.status, 0, `notify-hook failed: ${result.stderr || result.stdout}`);

      const syncedState = JSON.parse(await readFile(join(stateDir, 'team-state.json'), 'utf-8'));
      assert.equal(syncedState.active, false);
      assert.equal(syncedState.current_phase, 'complete');
      assert.equal(syncedState.completed_at, '2026-03-09T19:20:19.088Z');

      if (existsSync(tmuxLogPath)) {
        const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
        assert.doesNotMatch(tmuxLog, /send-keys/, 'must not nudge a terminal team');
      }
    });
  });

  it('does not nudge completed teams on reopen even when config and idle worker state still exist', async () => {
    await withTempWorkingDir(async (cwd) => {
      const omxDir = join(cwd, '.omx');
      const stateDir = join(omxDir, 'state');
      const logsDir = join(omxDir, 'logs');
      const teamName = 'completed-reopen';
      const teamDir = join(stateDir, 'team', teamName);
      const workersDir = join(teamDir, 'workers');
      const fakeBinDir = join(cwd, 'fake-bin');
      const fakeTmuxPath = join(fakeBinDir, 'tmux');
      const tmuxLogPath = join(cwd, 'tmux.log');
      const completedAt = '2026-03-21T08:40:35.471Z';

      await mkdir(logsDir, { recursive: true });
      await mkdir(workersDir, { recursive: true });
      await mkdir(fakeBinDir, { recursive: true });

      await writeJson(join(stateDir, 'team-state.json'), {
        active: false,
        team_name: teamName,
        current_phase: 'complete',
        completed_at: completedAt,
      });
      await writeJson(join(teamDir, 'config.json'), {
        name: teamName,
        tmux_session: 'completed-reopen:0',
        leader_pane_id: '%91',
        leader_pane_pid: 12091,
        workers: [
          { name: 'worker-1', index: 1, pane_id: '%10', role: 'executor' },
          { name: 'worker-2', index: 2, pane_id: '%11', role: 'executor' },
        ],
      });
      await writeJson(join(teamDir, 'phase.json'), {
        current_phase: 'complete',
        transitions: [{ from: 'team-verify', to: 'complete', at: completedAt }],
        updated_at: completedAt,
      });
      for (const worker of ['worker-1', 'worker-2']) {
        await mkdir(join(workersDir, worker), { recursive: true });
        await writeJson(join(workersDir, worker, 'status.json'), {
          state: 'idle',
          updated_at: new Date().toISOString(),
        });
      }

      await writeFile(fakeTmuxPath, buildFakeTmux(tmuxLogPath));
      await chmod(fakeTmuxPath, 0o755);

      const result = runNotifyHook(cwd, fakeBinDir);
      assert.equal(result.status, 0, `notify-hook failed: ${result.stderr || result.stdout}`);

      if (existsSync(tmuxLogPath)) {
        const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
        assert.doesNotMatch(tmuxLog, /send-keys/, 'completed teams must not re-nudge on reopen');
      }
    });
  });

  it('does not nudge a team owned by another session', async () => {
    await withTempWorkingDir(async (cwd) => {
      const omxDir = join(cwd, '.omx');
      const stateDir = join(omxDir, 'state');
      const logsDir = join(omxDir, 'logs');
      const teamName = 'other-session-team';
      const teamDir = join(stateDir, 'team', teamName);
      const workersDir = join(teamDir, 'workers');
      const fakeBinDir = join(cwd, 'fake-bin');
      const fakeTmuxPath = join(fakeBinDir, 'tmux');
      const tmuxLogPath = join(cwd, 'tmux.log');
      const nowIso = new Date().toISOString();

      await mkdir(logsDir, { recursive: true });
      await mkdir(workersDir, { recursive: true });
      await mkdir(fakeBinDir, { recursive: true });

      await writeJson(join(stateDir, 'session.json'), { session_id: 'sess-current' });
      await writeJson(join(stateDir, 'team-state.json'), {
        active: true,
        team_name: teamName,
        current_phase: 'team-exec',
      });
      await writeJson(join(teamDir, 'manifest.v2.json'), {
        schema_version: 2,
        name: teamName,
        task: 'session ownership repro',
        leader: {
          session_id: 'sess-other',
          worker_id: 'leader-fixed',
          role: 'coordinator',
        },
        policy: {
          worker_launch_mode: 'interactive',
          display_mode: 'split_pane',
          dispatch_mode: 'hook_preferred_with_fallback',
          dispatch_ack_timeout_ms: 2000,
        },
        tmux_session: 'other-session-team:0',
        leader_pane_id: '%94',
        leader_pane_pid: 12094,
        worker_count: 2,
        workers: [
          { name: 'worker-1', index: 1, pane_id: '%10', role: 'executor' },
          { name: 'worker-2', index: 2, pane_id: '%11', role: 'executor' },
        ],
        created_at: nowIso,
      });
      for (const worker of ['worker-1', 'worker-2']) {
        await mkdir(join(workersDir, worker), { recursive: true });
        await writeJson(join(workersDir, worker, 'status.json'), {
          state: 'idle',
          updated_at: nowIso,
        });
      }

      await writeFile(fakeTmuxPath, buildFakeTmux(tmuxLogPath));
      await chmod(fakeTmuxPath, 0o755);

      const result = runNotifyHook(cwd, fakeBinDir);
      assert.equal(result.status, 0, `notify-hook failed: ${result.stderr || result.stdout}`);

      if (existsSync(tmuxLogPath)) {
        const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
        assert.doesNotMatch(tmuxLog, /send-keys/, 'must not nudge teams owned by another session');
      }
    });
  });

  it('does not nudge a canonical-only team when owner session is blank', async () => {
    await withTempWorkingDir(async (cwd) => {
      const fakeBinDir = join(cwd, 'fake-bin');
      const fakeTmuxPath = join(fakeBinDir, 'tmux');
      const tmuxLogPath = join(cwd, 'tmux.log');

      await mkdir(fakeBinDir, { recursive: true });
      await writeCanonicalTeamFixture(cwd, {
        teamName: 'ownerless-team',
        sessionId: 'sess-current',
        ownerSessionId: '',
      });
      await writeFile(fakeTmuxPath, buildFakeTmux(tmuxLogPath));
      await chmod(fakeTmuxPath, 0o755);

      const result = runNotifyHook(cwd, fakeBinDir);
      assert.equal(result.status, 0, `notify-hook failed: ${result.stderr || result.stdout}`);

      if (existsSync(tmuxLogPath)) {
        const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
        assert.doesNotMatch(tmuxLog, /send-keys/, 'ownerless canonical teams must not nudge');
      }
    });
  });

  it('nudges when worker panes are alive and leader is stale (no recent HUD turn)', async () => {
    await withTempWorkingDir(async (cwd) => {
      const omxDir = join(cwd, '.omx');
      const stateDir = join(omxDir, 'state');
      const logsDir = join(omxDir, 'logs');
      const teamName = 'beta';
      const teamDir = join(stateDir, 'team', teamName);
      const fakeBinDir = join(cwd, 'fake-bin');
      const fakeTmuxPath = join(fakeBinDir, 'tmux');
      const tmuxLogPath = join(cwd, 'tmux.log');

      await mkdir(logsDir, { recursive: true });
      await mkdir(join(teamDir, 'mailbox'), { recursive: true });
      await mkdir(fakeBinDir, { recursive: true });

      await writeJson(join(stateDir, 'team-state.json'), {
        active: true,
        team_name: teamName,
        current_phase: 'team-exec',
      });
      await writeJson(join(teamDir, 'config.json'), {
        name: teamName,
        tmux_session: 'omx-team-beta',
        leader_pane_id: '%92',
        leader_pane_pid: 12092,
      });

      // Leader HUD state is stale (last turn 5 minutes ago)
      await writeJson(join(stateDir, 'hud-state.json'), {
        last_turn_at: new Date(Date.now() - 300_000).toISOString(),
        turn_count: 5,
      });

      // No mailbox messages — but worker panes alive should trigger nudge
      await writeFile(fakeTmuxPath, buildFakeTmux(tmuxLogPath));
      await chmod(fakeTmuxPath, 0o755);

      const result = runNotifyHook(cwd, fakeBinDir);
      assert.equal(result.status, 0, `notify-hook failed: ${result.stderr || result.stdout}`);

      const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
      assert.match(tmuxLog, /send-keys/);
      assert.match(tmuxLog, /Team beta:/);
      assert.match(tmuxLog, /leader stale, \d+ worker pane\(s\) still active\./);
      assert.match(tmuxLog, /Next: check messages; keep orchestrating; if done, gracefully shut down: omx team shutdown beta\./);
      assert.doesNotMatch(tmuxLog, /keep polling/);
      assert.match(tmuxLog, /\[OMX_TMUX_INJECT\]/, 'should include injection marker');
    });
  });

  it('does not nudge when only team progress-stall heuristics fire (former fallback threshold)', async () => {
    await withTempWorkingDir(async (cwd) => {
      const omxDir = join(cwd, '.omx');
      const stateDir = join(omxDir, 'state');
      const logsDir = join(omxDir, 'logs');
      const teamName = 'stalled-progress';
      const teamDir = join(stateDir, 'team', teamName);
      const workersDir = join(teamDir, 'workers');
      const tasksDir = join(teamDir, 'tasks');
      const fakeBinDir = join(cwd, 'fake-bin');
      const fakeTmuxPath = join(fakeBinDir, 'tmux');
      const tmuxLogPath = join(cwd, 'tmux.log');
      const nowIso = new Date().toISOString();

      await mkdir(logsDir, { recursive: true });
      await mkdir(tasksDir, { recursive: true });
      await mkdir(join(workersDir, 'worker-1'), { recursive: true });
      await mkdir(fakeBinDir, { recursive: true });

      await writeJson(join(stateDir, 'team-state.json'), {
        active: true,
        team_name: teamName,
        current_phase: 'team-exec',
      });
      await writeJson(join(teamDir, 'config.json'), {
        name: teamName,
        tmux_session: 'omx-team-stalled-progress',
        leader_pane_id: '%90',
        leader_pane_pid: 12090,
        workers: [
          { name: 'worker-1', index: 1, pane_id: '%10' },
          { name: 'worker-2', index: 2, pane_id: '%11' },
        ],
      });
      await writeJson(join(stateDir, 'hud-state.json'), {
        last_turn_at: new Date(Date.now() - 300_000).toISOString(),
        turn_count: 4,
      });
      await writeJson(join(tasksDir, 'task-1.json'), {
        id: '1',
        subject: 'Investigate stall',
        description: 'worker-1 owns the active task',
        status: 'in_progress',
        owner: 'worker-1',
        created_at: nowIso,
      });
      await writeJson(join(tasksDir, 'task-2.json'), {
        id: '2',
        subject: 'Follow-up',
        description: 'still pending',
        status: 'pending',
        created_at: nowIso,
      });
      await writeJson(join(workersDir, 'worker-1', 'status.json'), {
        state: 'working',
        current_task_id: '1',
        updated_at: nowIso,
      });
      await writeJson(join(workersDir, 'worker-1', 'heartbeat.json'), {
        last_turn_at: nowIso,
        turn_count: 2,
        alive: true,
      });

      const stalledSignature = JSON.stringify({
        tasks: [
          { id: '1', owner: 'worker-1', status: 'in_progress' },
          { id: '2', owner: '', status: 'pending' },
        ],
        workers: [
          {
            worker: 'worker-1',
            state: 'working',
            current_task_id: '1',
            status_missing: false,
            turn_count: 2,
            heartbeat_missing: false,
          },
          {
            worker: 'worker-2',
            state: 'unknown',
            current_task_id: '',
            status_missing: true,
            turn_count: null,
            heartbeat_missing: true,
          },
        ],
      });
      await writeJson(join(stateDir, 'team-leader-nudge.json'), {
        last_nudged_by_team: {
          [teamName]: {
            at: new Date(Date.now() - 5_000).toISOString(),
            last_message_id: '',
            reason: 'new_mailbox_message',
          },
        },
        progress_by_team: {
          [teamName]: {
            signature: stalledSignature,
            last_progress_at: new Date(Date.now() - 180_000).toISOString(),
          },
        },
      });

      await writeFile(fakeTmuxPath, buildFakeTmuxWithListPanes(tmuxLogPath, ['%10 12345', '%11 12346']));
      await chmod(fakeTmuxPath, 0o755);

      const result = runNotifyHook(cwd, fakeBinDir, {
        OMX_TEAM_LEADER_NUDGE_MS: '30000',
      });
      assert.equal(result.status, 0, `notify-hook failed: ${result.stderr || result.stdout}`);

      const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
      assert.doesNotMatch(tmuxLog, /worker panes stalled/);
      assert.doesNotMatch(tmuxLog, /no progress 3m/);
      assert.doesNotMatch(tmuxLog, /keep polling/);
      assert.doesNotMatch(tmuxLog, /\[OMX_INTENT:/);

      const eventsPath = join(teamDir, 'events', 'events.ndjson');
      const eventsRaw = await readFile(eventsPath, 'utf-8').catch(() => '');
      const events = eventsRaw.trim() ? eventsRaw.trim().split('\n').filter(Boolean).map(line => JSON.parse(line)) : [];
      const nudgeEvent = events.find((e: { type?: string }) => e.type === 'team_leader_nudge');
      assert.equal(nudgeEvent, undefined);
    });
  });

  it('does not nudge on progress-stall heuristics before the leader becomes stale', async () => {
    await withTempWorkingDir(async (cwd) => {
      const omxDir = join(cwd, '.omx');
      const stateDir = join(omxDir, 'state');
      const logsDir = join(omxDir, 'logs');
      const teamName = 'stalled-before-stale';
      const teamDir = join(stateDir, 'team', teamName);
      const workersDir = join(teamDir, 'workers');
      const tasksDir = join(teamDir, 'tasks');
      const fakeBinDir = join(cwd, 'fake-bin');
      const fakeTmuxPath = join(fakeBinDir, 'tmux');
      const tmuxLogPath = join(cwd, 'tmux.log');
      const nowIso = new Date().toISOString();

      await mkdir(logsDir, { recursive: true });
      await mkdir(tasksDir, { recursive: true });
      await mkdir(join(workersDir, 'worker-1'), { recursive: true });
      await mkdir(fakeBinDir, { recursive: true });

      await writeJson(join(stateDir, 'team-state.json'), {
        active: true,
        team_name: teamName,
        current_phase: 'team-exec',
      });
      await writeJson(join(teamDir, 'config.json'), {
        name: teamName,
        tmux_session: 'omx-team-stalled-before-stale',
        leader_pane_id: '%89',
        leader_pane_pid: 12089,
        workers: [
          { name: 'worker-1', index: 1, pane_id: '%10' },
          { name: 'worker-2', index: 2, pane_id: '%11' },
        ],
      });
      await writeJson(join(stateDir, 'hud-state.json'), {
        last_turn_at: nowIso,
        turn_count: 4,
      });
      await writeJson(join(tasksDir, 'task-1.json'), {
        id: '1',
        subject: 'Investigate stall',
        description: 'worker-1 owns the active task',
        status: 'in_progress',
        owner: 'worker-1',
        created_at: nowIso,
      });
      await writeJson(join(tasksDir, 'task-2.json'), {
        id: '2',
        subject: 'Follow-up',
        description: 'still pending',
        status: 'pending',
        created_at: nowIso,
      });
      await writeJson(join(workersDir, 'worker-1', 'status.json'), {
        state: 'working',
        current_task_id: '1',
        updated_at: nowIso,
      });
      await writeJson(join(workersDir, 'worker-1', 'heartbeat.json'), {
        last_turn_at: nowIso,
        turn_count: 2,
        alive: true,
      });

      const stalledSignature = JSON.stringify({
        tasks: [
          { id: '1', owner: 'worker-1', status: 'in_progress' },
          { id: '2', owner: '', status: 'pending' },
        ],
        workers: [
          {
            worker: 'worker-1',
            state: 'working',
            current_task_id: '1',
            status_missing: false,
            turn_count: 2,
            heartbeat_missing: false,
          },
          {
            worker: 'worker-2',
            state: 'unknown',
            current_task_id: '',
            status_missing: true,
            turn_count: null,
            heartbeat_missing: true,
          },
        ],
      });
      await writeJson(join(stateDir, 'team-leader-nudge.json'), {
        last_nudged_by_team: {
          [teamName]: {
            at: new Date(Date.now() - 5_000).toISOString(),
            last_message_id: '',
            reason: 'new_mailbox_message',
          },
        },
        progress_by_team: {
          [teamName]: {
            signature: stalledSignature,
            last_progress_at: new Date(Date.now() - 180_000).toISOString(),
          },
        },
      });

      await writeFile(fakeTmuxPath, buildFakeTmuxWithListPanes(tmuxLogPath, ['%10 12345', '%11 12346']));
      await chmod(fakeTmuxPath, 0o755);

      const result = runNotifyHook(cwd, fakeBinDir, {
        OMX_TEAM_LEADER_NUDGE_MS: '30000',
        OMX_TEAM_LEADER_STALE_MS: '60000',
      });
      assert.equal(result.status, 0, `notify-hook failed: ${result.stderr || result.stdout}`);

      const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
      assert.doesNotMatch(tmuxLog, /worker panes stalled/);
      assert.doesNotMatch(tmuxLog, /no progress 3m/);
      assert.doesNotMatch(tmuxLog, /keep polling/);
      assert.doesNotMatch(tmuxLog, /leader stale/);

      const eventsPath = join(teamDir, 'events', 'events.ndjson');
      const eventsRaw = await readFile(eventsPath, 'utf-8').catch(() => '');
      const events = eventsRaw.trim() ? eventsRaw.trim().split('\n').filter(Boolean).map(line => JSON.parse(line)) : [];
      const nudgeEvent = events.find((e: { type?: string }) => e.type === 'team_leader_nudge');
      assert.equal(nudgeEvent, undefined);
    });
  });



  it('does not nudge after the deprecated worker-turn stall window elapses', async () => {
    await withTempWorkingDir(async (cwd) => {
      const omxDir = join(cwd, '.omx');
      const stateDir = join(omxDir, 'state');
      const logsDir = join(omxDir, 'logs');
      const teamName = 'worker-turn-stall-threshold';
      const teamDir = join(stateDir, 'team', teamName);
      const workersDir = join(teamDir, 'workers');
      const tasksDir = join(teamDir, 'tasks');
      const fakeBinDir = join(cwd, 'fake-bin');
      const fakeTmuxPath = join(fakeBinDir, 'tmux');
      const tmuxLogPath = join(cwd, 'tmux.log');
      const nowIso = new Date().toISOString();

      await mkdir(logsDir, { recursive: true });
      await mkdir(tasksDir, { recursive: true });
      await mkdir(join(workersDir, 'worker-1'), { recursive: true });
      await mkdir(fakeBinDir, { recursive: true });

      await writeJson(join(stateDir, 'team-state.json'), {
        active: true,
        team_name: teamName,
        current_phase: 'team-exec',
      });
      await writeJson(join(teamDir, 'config.json'), {
        name: teamName,
        tmux_session: 'omx-team-worker-turn-stall-threshold',
        leader_pane_id: '%86',
        leader_pane_pid: 12086,
        workers: [
          { name: 'worker-1', index: 1, pane_id: '%10' },
        ],
      });
      await writeJson(join(stateDir, 'hud-state.json'), {
        last_turn_at: nowIso,
        turn_count: 4,
      });
      await writeJson(join(tasksDir, 'task-1.json'), {
        id: '1',
        subject: 'Investigate stall',
        description: 'worker-1 owns the active task',
        status: 'in_progress',
        owner: 'worker-1',
        created_at: nowIso,
      });
      await writeJson(join(workersDir, 'worker-1', 'status.json'), {
        state: 'working',
        current_task_id: '1',
        updated_at: nowIso,
      });
      await writeJson(join(workersDir, 'worker-1', 'heartbeat.json'), {
        last_turn_at: nowIso,
        turn_count: 5,
        alive: true,
      });

      const previousSignature = JSON.stringify({
        tasks: [
          { id: '1', owner: 'worker-1', status: 'in_progress' },
        ],
        workers: [
          {
            worker: 'worker-1',
            state: 'working',
            current_task_id: '1',
            status_missing: false,
            turn_count: 5,
            heartbeat_missing: false,
          },
        ],
      });
      await writeJson(join(stateDir, 'team-leader-nudge.json'), {
        last_nudged_by_team: {
          [teamName]: {
            at: new Date(Date.now() - 60_000).toISOString(),
            last_message_id: '',
            reason: 'new_mailbox_message',
          },
        },
        progress_by_team: {
          [teamName]: {
            signature: previousSignature,
            last_progress_at: new Date(Date.now() - 45_000).toISOString(),
          },
        },
      });

      await writeFile(fakeTmuxPath, buildFakeTmuxWithListPanes(tmuxLogPath, ['%10 12345']));
      await chmod(fakeTmuxPath, 0o755);

      const result = runNotifyHook(cwd, fakeBinDir, {
        OMX_TEAM_LEADER_NUDGE_MS: '30000',
        OMX_TEAM_LEADER_STALE_MS: '60000',
      });
      assert.equal(result.status, 0, `notify-hook failed: ${result.stderr || result.stdout}`);

      const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
      assert.doesNotMatch(tmuxLog, /worker panes stalled/);
      assert.doesNotMatch(tmuxLog, /no progress 45s/);
    });
  });

  it('does not nudge stalled team when an in-progress worker is still advancing heartbeat turns', async () => {
    await withTempWorkingDir(async (cwd) => {
      const omxDir = join(cwd, '.omx');
      const stateDir = join(omxDir, 'state');
      const logsDir = join(omxDir, 'logs');
      const teamName = 'active-turns-no-stall';
      const teamDir = join(stateDir, 'team', teamName);
      const workersDir = join(teamDir, 'workers');
      const tasksDir = join(teamDir, 'tasks');
      const fakeBinDir = join(cwd, 'fake-bin');
      const fakeTmuxPath = join(fakeBinDir, 'tmux');
      const tmuxLogPath = join(cwd, 'tmux.log');
      const nowIso = new Date().toISOString();

      await mkdir(logsDir, { recursive: true });
      await mkdir(tasksDir, { recursive: true });
      await mkdir(join(workersDir, 'worker-1'), { recursive: true });
      await mkdir(fakeBinDir, { recursive: true });

      await writeJson(join(stateDir, 'team-state.json'), {
        active: true,
        team_name: teamName,
        current_phase: 'team-exec',
      });
      await writeJson(join(teamDir, 'config.json'), {
        name: teamName,
        tmux_session: 'omx-team-active-turns-no-stall',
        leader_pane_id: '%87',
        leader_pane_pid: 12087,
        workers: [
          { name: 'worker-1', index: 1, pane_id: '%10' },
          { name: 'worker-2', index: 2, pane_id: '%11' },
        ],
      });
      await writeJson(join(stateDir, 'hud-state.json'), {
        last_turn_at: nowIso,
        turn_count: 4,
      });
      await writeJson(join(tasksDir, 'task-1.json'), {
        id: '1',
        subject: 'Investigate stall',
        description: 'worker-1 owns the active task',
        status: 'in_progress',
        owner: 'worker-1',
        created_at: nowIso,
      });
      await writeJson(join(tasksDir, 'task-2.json'), {
        id: '2',
        subject: 'Follow-up',
        description: 'still pending',
        status: 'pending',
        created_at: nowIso,
      });
      await writeJson(join(workersDir, 'worker-1', 'status.json'), {
        state: 'working',
        current_task_id: '1',
        updated_at: nowIso,
      });
      await writeJson(join(workersDir, 'worker-1', 'heartbeat.json'), {
        last_turn_at: nowIso,
        turn_count: 8,
        alive: true,
      });

      const previousSignature = JSON.stringify({
        tasks: [
          { id: '1', owner: 'worker-1', status: 'in_progress' },
          { id: '2', owner: '', status: 'pending' },
        ],
        workers: [
          {
            worker: 'worker-1',
            state: 'working',
            current_task_id: '1',
            status_missing: false,
            turn_count: 2,
            heartbeat_missing: false,
          },
          {
            worker: 'worker-2',
            state: 'unknown',
            current_task_id: '',
            status_missing: true,
            turn_count: null,
            heartbeat_missing: true,
          },
        ]
      });
      await writeJson(join(stateDir, 'team-leader-nudge.json'), {
        last_nudged_by_team: {
          [teamName]: {
            at: new Date(Date.now() - 5_000).toISOString(),
            last_message_id: '',
            reason: 'new_mailbox_message',
          },
        },
        progress_by_team: {
          [teamName]: {
            signature: previousSignature,
            last_progress_at: new Date(Date.now() - 180_000).toISOString(),
          },
        },
      });

      await writeFile(fakeTmuxPath, buildFakeTmuxWithListPanes(tmuxLogPath, ['%10 12345', '%11 12346']));
      await chmod(fakeTmuxPath, 0o755);

      const result = runNotifyHook(cwd, fakeBinDir, {
        OMX_TEAM_LEADER_NUDGE_MS: '30000',
        OMX_TEAM_LEADER_STALE_MS: '60000',
      });
      assert.equal(result.status, 0, `notify-hook failed: ${result.stderr || result.stdout}`);

      const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
      assert.doesNotMatch(tmuxLog, /active-turns-no-stall: worker panes stalled, no progress/);
      assert.doesNotMatch(tmuxLog, /active-turns-no-stall: leader stale, no progress/);
    });
  });

  it('bounds repeated stalled-team nudges before leader stale by cooldown', async () => {
    await withTempWorkingDir(async (cwd) => {
      const omxDir = join(cwd, '.omx');
      const stateDir = join(omxDir, 'state');
      const logsDir = join(omxDir, 'logs');
      const teamName = 'stalled-before-stale-bounded';
      const teamDir = join(stateDir, 'team', teamName);
      const workersDir = join(teamDir, 'workers');
      const tasksDir = join(teamDir, 'tasks');
      const fakeBinDir = join(cwd, 'fake-bin');
      const fakeTmuxPath = join(fakeBinDir, 'tmux');
      const tmuxLogPath = join(cwd, 'tmux.log');
      const nowIso = new Date().toISOString();

      await mkdir(logsDir, { recursive: true });
      await mkdir(tasksDir, { recursive: true });
      await mkdir(join(workersDir, 'worker-1'), { recursive: true });
      await mkdir(fakeBinDir, { recursive: true });

      await writeJson(join(stateDir, 'team-state.json'), {
        active: true,
        team_name: teamName,
        current_phase: 'team-exec',
      });
      await writeJson(join(teamDir, 'config.json'), {
        name: teamName,
        tmux_session: 'omx-team-stalled-before-stale-bounded',
        leader_pane_id: '%88',
        leader_pane_pid: 12088,
        workers: [
          { name: 'worker-1', index: 1, pane_id: '%10' },
          { name: 'worker-2', index: 2, pane_id: '%11' },
        ],
      });
      await writeJson(join(stateDir, 'hud-state.json'), {
        last_turn_at: nowIso,
        turn_count: 4,
      });
      await writeJson(join(tasksDir, 'task-1.json'), {
        id: '1',
        subject: 'Investigate stall',
        description: 'worker-1 owns the active task',
        status: 'in_progress',
        owner: 'worker-1',
        created_at: nowIso,
      });
      await writeJson(join(tasksDir, 'task-2.json'), {
        id: '2',
        subject: 'Follow-up',
        description: 'still pending',
        status: 'pending',
        created_at: nowIso,
      });
      await writeJson(join(workersDir, 'worker-1', 'status.json'), {
        state: 'working',
        current_task_id: '1',
        updated_at: nowIso,
      });
      await writeJson(join(workersDir, 'worker-1', 'heartbeat.json'), {
        last_turn_at: nowIso,
        turn_count: 2,
        alive: true,
      });

      const stalledSignature = JSON.stringify({
        tasks: [
          { id: '1', owner: 'worker-1', status: 'in_progress' },
          { id: '2', owner: '', status: 'pending' },
        ],
        workers: [
          {
            worker: 'worker-1',
            state: 'working',
            current_task_id: '1',
            status_missing: false,
            turn_count: 2,
            heartbeat_missing: false,
          },
          {
            worker: 'worker-2',
            state: 'unknown',
            current_task_id: '',
            status_missing: true,
            turn_count: null,
            heartbeat_missing: true,
          },
        ],
      });
      await writeJson(join(stateDir, 'team-leader-nudge.json'), {
        progress_by_team: {
          [teamName]: {
            signature: stalledSignature,
            last_progress_at: new Date(Date.now() - 180_000).toISOString(),
          },
        },
      });

      await writeFile(fakeTmuxPath, buildFakeTmuxWithListPanes(tmuxLogPath, ['%10 12345', '%11 12346']));
      await chmod(fakeTmuxPath, 0o755);

      const first = runNotifyHook(cwd, fakeBinDir, {
        OMX_TEAM_LEADER_NUDGE_MS: '30000',
        OMX_TEAM_LEADER_STALE_MS: '60000',
      });
      assert.equal(first.status, 0, `notify-hook failed: ${first.stderr || first.stdout}`);

      const second = runNotifyHook(cwd, fakeBinDir, {
        OMX_TEAM_LEADER_NUDGE_MS: '30000',
        OMX_TEAM_LEADER_STALE_MS: '60000',
      });
      assert.equal(second.status, 0, `notify-hook failed: ${second.stderr || second.stdout}`);

      const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
      const sends = tmuxLog.match(/send-keys -t %88 -l Team stalled-before-stale-bounded: worker panes stalled, no progress/g) || [];
      assert.equal(sends.length, 0, 'stall/progress heuristics should not produce leader nudges');
      assert.doesNotMatch(tmuxLog, /worker panes stalled/);
    });
  });

  it('does not treat leader and HUD panes as active worker panes when worker pane ids are known', async () => {
    await withTempWorkingDir(async (cwd) => {
      const omxDir = join(cwd, '.omx');
      const stateDir = join(omxDir, 'state');
      const logsDir = join(omxDir, 'logs');
      const teamName = 'stale-no-workers';
      const teamDir = join(stateDir, 'team', teamName);
      const fakeBinDir = join(cwd, 'fake-bin');
      const fakeTmuxPath = join(fakeBinDir, 'tmux');
      const tmuxLogPath = join(cwd, 'tmux.log');

      await mkdir(logsDir, { recursive: true });
      await mkdir(join(teamDir, 'mailbox'), { recursive: true });
      await mkdir(fakeBinDir, { recursive: true });

      await writeJson(join(stateDir, 'team-state.json'), {
        active: true,
        team_name: teamName,
        current_phase: 'team-exec',
      });
      await writeJson(join(teamDir, 'config.json'), {
        name: teamName,
        tmux_session: 'omx-team-stale-no-workers',
        leader_pane_id: '%92',
        leader_pane_pid: 12092,
        hud_pane_id: '%93',
        workers: [
          { name: 'worker-1', index: 1, pane_id: '%10' },
          { name: 'worker-2', index: 2, pane_id: '%11' },
        ],
      });

      await writeJson(join(stateDir, 'hud-state.json'), {
        last_turn_at: new Date(Date.now() - 300_000).toISOString(),
        turn_count: 5,
      });

      await writeFile(fakeTmuxPath, buildFakeTmuxWithListPanes(tmuxLogPath, ['%92 12345', '%93 12346']));
      await chmod(fakeTmuxPath, 0o755);

      const result = runNotifyHook(cwd, fakeBinDir);
      assert.equal(result.status, 0, `notify-hook failed: ${result.stderr || result.stdout}`);

      const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
      assert.doesNotMatch(tmuxLog, /send-keys -t %92 -l Team stale-no-workers: leader stale,/);
    });
  });

  it('does not send a generic periodic leader nudge when the leader is not stale', async () => {
    await withTempWorkingDir(async (cwd) => {
      const omxDir = join(cwd, '.omx');
      const stateDir = join(omxDir, 'state');
      const logsDir = join(omxDir, 'logs');
      const teamName = 'fresh-leader';
      const teamDir = join(stateDir, 'team', teamName);
      const fakeBinDir = join(cwd, 'fake-bin');
      const fakeTmuxPath = join(fakeBinDir, 'tmux');
      const tmuxLogPath = join(cwd, 'tmux.log');

      await mkdir(logsDir, { recursive: true });
      await mkdir(join(teamDir, 'mailbox'), { recursive: true });
      await mkdir(fakeBinDir, { recursive: true });

      await writeJson(join(stateDir, 'team-state.json'), {
        active: true,
        team_name: teamName,
        current_phase: 'team-exec',
      });
      await writeJson(join(teamDir, 'config.json'), {
        name: teamName,
        tmux_session: 'omx-team-fresh',
        leader_pane_id: '%95',
        leader_pane_pid: 12095,
      });
      await writeJson(join(stateDir, 'hud-state.json'), {
        last_turn_at: new Date().toISOString(),
        turn_count: 2,
      });

      await writeFile(fakeTmuxPath, buildFakeTmux(tmuxLogPath));
      await chmod(fakeTmuxPath, 0o755);

      const result = runNotifyHook(cwd, fakeBinDir, { OMX_TEAM_LEADER_NUDGE_MS: '30000' });
      assert.equal(result.status, 0, `notify-hook failed: ${result.stderr || result.stdout}`);

      if (existsSync(tmuxLogPath)) {
        const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
        assert.doesNotMatch(tmuxLog, /Team fresh-leader/, 'non-stale leader should not receive generic periodic follow-up');
      }
    });
  });

  it('uses a 30s cadence for stale leader follow-up nudges', async () => {
    await withTempWorkingDir(async (cwd) => {
      const omxDir = join(cwd, '.omx');
      const stateDir = join(omxDir, 'state');
      const logsDir = join(omxDir, 'logs');
      const teamName = 'stale-cadence';
      const teamDir = join(stateDir, 'team', teamName);
      const fakeBinDir = join(cwd, 'fake-bin');
      const fakeTmuxPath = join(fakeBinDir, 'tmux');
      const tmuxLogPath = join(cwd, 'tmux.log');
      const now = Date.now();

      await mkdir(logsDir, { recursive: true });
      await mkdir(join(teamDir, 'mailbox'), { recursive: true });
      await mkdir(fakeBinDir, { recursive: true });

      await writeJson(join(stateDir, 'team-state.json'), {
        active: true,
        team_name: teamName,
        current_phase: 'team-exec',
      });
      await writeJson(join(teamDir, 'config.json'), {
        name: teamName,
        tmux_session: 'omx-team-stale-cadence',
        leader_pane_id: '%96',
        leader_pane_pid: 12096,
      });

      const staleHud = {
        last_turn_at: new Date(now - 300_000).toISOString(),
        turn_count: 5,
      };

      await writeJson(join(stateDir, 'hud-state.json'), staleHud);
      await mkdir(join(stateDir, 'sessions', 'thread-test'), { recursive: true });
      await writeJson(join(stateDir, 'sessions', 'thread-test', 'hud-state.json'), staleHud);
      await writeJson(join(stateDir, 'team-leader-nudge.json'), {
        last_nudged_by_team: {
          [teamName]: {
            at: new Date(now - 20_000).toISOString(),
            last_message_id: '',
          },
        },
      });

      await writeFile(fakeTmuxPath, buildFakeTmux(tmuxLogPath));
      await chmod(fakeTmuxPath, 0o755);

      const blocked = runNotifyHook(cwd, fakeBinDir, { OMX_TEAM_LEADER_NUDGE_MS: '30000' });
      assert.equal(blocked.status, 0, `notify-hook failed: ${blocked.stderr || blocked.stdout}`);

      if (existsSync(tmuxLogPath)) {
        const firstLog = await readFile(tmuxLogPath, 'utf-8');
        assert.doesNotMatch(firstLog, /Team stale-cadence:/, 'stale follow-up should be blocked inside the 30s window');
      }

      await writeJson(join(stateDir, 'hud-state.json'), staleHud);
      await writeJson(join(stateDir, 'sessions', 'thread-test', 'hud-state.json'), staleHud);
      await writeJson(join(stateDir, 'team-leader-nudge.json'), {
        last_nudged_by_team: {
          [teamName]: {
            at: new Date(now - 31_000).toISOString(),
            last_message_id: '',
          },
        },
      });

      const allowed = runNotifyHook(cwd, fakeBinDir, { OMX_TEAM_LEADER_NUDGE_MS: '30000' });
      assert.equal(allowed.status, 0, `notify-hook failed: ${allowed.stderr || allowed.stdout}`);

      const finalLog = await readFile(tmuxLogPath, 'utf-8');
      assert.match(finalLog, /Team stale-cadence:/);
      assert.match(finalLog, /Team stale-cadence: leader stale, \d+ worker pane\(s\) still active\./);
    });
  });

  it('suppresses stale leader follow-up when detached worktree progress is still fresh', async () => {
    await withTempWorkingDir(async (cwd) => {
      const omxDir = join(cwd, '.omx');
      const stateDir = join(omxDir, 'state');
      const logsDir = join(omxDir, 'logs');
      const teamName = 'fresh-detached-progress';
      const teamDir = join(stateDir, 'team', teamName);
      const workersDir = join(teamDir, 'workers');
      const tasksDir = join(teamDir, 'tasks');
      const workerWorktree = join(cwd, 'worktrees', 'worker-1');
      const fakeBinDir = join(cwd, 'fake-bin');
      const fakeTmuxPath = join(fakeBinDir, 'tmux');
      const tmuxLogPath = join(cwd, 'tmux.log');

      await mkdir(logsDir, { recursive: true });
      await mkdir(tasksDir, { recursive: true });
      await mkdir(join(workersDir, 'worker-1'), { recursive: true });
      await mkdir(join(workerWorktree, '.omx', 'state'), { recursive: true });
      await mkdir(fakeBinDir, { recursive: true });

      await writeJson(join(stateDir, 'team-state.json'), {
        active: true,
        team_name: teamName,
        current_phase: 'team-exec',
      });
      await writeJson(join(teamDir, 'config.json'), {
        name: teamName,
        tmux_session: 'omx-team-fresh-detached-progress',
        leader_pane_id: '%99',
        leader_pane_pid: 12099,
        workers: [
          { name: 'worker-1', index: 1, pane_id: '%10', worktree_path: workerWorktree },
        ],
      });
      await writeJson(join(stateDir, 'hud-state.json'), {
        last_turn_at: new Date(Date.now() - 300_000).toISOString(),
        turn_count: 5,
      });
      await writeJson(join(tasksDir, 'task-1.json'), {
        id: '1',
        subject: 'Apply detached fix',
        description: 'keep going',
        status: 'in_progress',
        owner: 'worker-1',
        created_at: new Date(Date.now() - 300_000).toISOString(),
      });
      await writeJson(join(workersDir, 'worker-1', 'status.json'), {
        state: 'working',
        current_task_id: '1',
        updated_at: new Date(Date.now() - 300_000).toISOString(),
      });
      await writeJson(join(workersDir, 'worker-1', 'heartbeat.json'), {
        last_turn_at: new Date(Date.now() - 300_000).toISOString(),
        turn_count: 2,
        alive: true,
      });
      await writeJson(join(stateDir, 'team-leader-nudge.json'), {
        last_nudged_by_team: {
          [teamName]: {
            at: new Date(Date.now() - 60_000).toISOString(),
            last_message_id: '',
            reason: 'stale_leader_panes_alive',
          },
        },
        progress_by_team: {
          [teamName]: {
            signature: JSON.stringify({
              tasks: [{ id: '1', owner: 'worker-1', status: 'in_progress' }],
              workers: [{
                worker: 'worker-1',
                state: 'working',
                current_task_id: '1',
                status_missing: false,
                turn_count: 2,
                heartbeat_missing: false,
              }],
            }),
            last_progress_at: new Date(Date.now() - 300_000).toISOString(),
          },
        },
      });
      await writeJson(join(workerWorktree, '.omx', 'state', 'current-task-baseline.json'), {
        version: 1,
        tasks: [],
      });

      await writeFile(fakeTmuxPath, buildFakeTmuxWithListPanes(tmuxLogPath, ['%10 12345']));
      await chmod(fakeTmuxPath, 0o755);

      const result = runNotifyHook(cwd, fakeBinDir, {
        OMX_TEAM_LEADER_NUDGE_MS: '30000',
        OMX_TEAM_LEADER_STALE_MS: '60000',
      });
      assert.equal(result.status, 0, `notify-hook failed: ${result.stderr || result.stdout}`);

      if (existsSync(tmuxLogPath)) {
        const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
        assert.doesNotMatch(tmuxLog, /Team fresh-detached-progress: leader stale,/);
      }
    });
  });

  it('emits team_leader_nudge event to events.ndjson when nudge fires', async () => {
    await withTempWorkingDir(async (cwd) => {
      const omxDir = join(cwd, '.omx');
      const stateDir = join(omxDir, 'state');
      const logsDir = join(omxDir, 'logs');
      const teamName = 'gamma';
      const teamDir = join(stateDir, 'team', teamName);
      const eventsDir = join(teamDir, 'events');
      const mailboxDir = join(teamDir, 'mailbox');
      const fakeBinDir = join(cwd, 'fake-bin');
      const fakeTmuxPath = join(fakeBinDir, 'tmux');
      const tmuxLogPath = join(cwd, 'tmux.log');

      await mkdir(logsDir, { recursive: true });
      await mkdir(eventsDir, { recursive: true });
      await mkdir(mailboxDir, { recursive: true });
      await mkdir(fakeBinDir, { recursive: true });

      await writeJson(join(stateDir, 'team-state.json'), {
        active: true,
        team_name: teamName,
        current_phase: 'team-exec',
      });
      await writeJson(join(teamDir, 'config.json'), {
        name: teamName,
        tmux_session: 'omx-team-gamma',
        leader_pane_id: '%93',
        leader_pane_pid: 12093,
      });
      await writeJson(join(mailboxDir, 'leader-fixed.json'), {
        worker: 'leader-fixed',
        messages: [
          {
            message_id: 'msg-99',
            from_worker: 'worker-1',
            to_worker: 'leader-fixed',
            body: 'Task complete',
            created_at: '2026-02-14T00:00:00.000Z',
          },
        ],
      });

      await writeFile(fakeTmuxPath, buildFakeTmux(tmuxLogPath));
      await chmod(fakeTmuxPath, 0o755);

      const result = runNotifyHook(cwd, fakeBinDir);
      assert.equal(result.status, 0, `notify-hook failed: ${result.stderr || result.stdout}`);

      // Verify event was written
      const eventsPath = join(eventsDir, 'events.ndjson');
      assert.ok(existsSync(eventsPath), 'events.ndjson should exist after nudge');
      const eventsContent = await readFile(eventsPath, 'utf-8');
      const events = eventsContent.trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
      const nudgeEvent = events.find((e: { type: string; orchestration_intent?: string }) => e.type === 'team_leader_nudge');
      assert.ok(nudgeEvent, 'should have a team_leader_nudge event');
      assert.equal(nudgeEvent.team, teamName);
      assert.equal(nudgeEvent.worker, 'leader-fixed');
      assert.ok(nudgeEvent.reason, 'event should have a reason');
      assert.notEqual(nudgeEvent.reason, 'leader_pane_missing_no_injection');
      assert.ok(nudgeEvent.orchestration_intent, 'event should record an orchestration intent');
    });
  });

  it('defers leader nudge when leader_pane_id is missing', async () => {
    await withTempWorkingDir(async (cwd) => {
      const omxDir = join(cwd, '.omx');
      const stateDir = join(omxDir, 'state');
      const logsDir = join(omxDir, 'logs');
      const teamName = 'gamma-missing-pane';
      const teamDir = join(stateDir, 'team', teamName);
      const eventsDir = join(teamDir, 'events');
      const mailboxDir = join(teamDir, 'mailbox');
      const fakeBinDir = join(cwd, 'fake-bin');
      const fakeTmuxPath = join(fakeBinDir, 'tmux');
      const tmuxLogPath = join(cwd, 'tmux.log');

      await mkdir(logsDir, { recursive: true });
      await mkdir(eventsDir, { recursive: true });
      await mkdir(mailboxDir, { recursive: true });
      await mkdir(fakeBinDir, { recursive: true });

      await writeJson(join(stateDir, 'team-state.json'), {
        active: true,
        team_name: teamName,
        current_phase: 'team-exec',
      });
      await writeJson(join(teamDir, 'config.json'), {
        name: teamName,
        tmux_session: 'devsess:0',
      });
      await writeJson(join(mailboxDir, 'leader-fixed.json'), {
        worker: 'leader-fixed',
        messages: [
          {
            message_id: 'msg-missing-pane',
            from_worker: 'worker-1',
            to_worker: 'leader-fixed',
            body: 'Task complete',
            created_at: '2026-02-14T00:00:00.000Z',
          },
        ],
      });

      await writeFile(fakeTmuxPath, buildFakeTmux(tmuxLogPath));
      await chmod(fakeTmuxPath, 0o755);

      const result = runNotifyHook(cwd, fakeBinDir);
      assert.equal(result.status, 0, `notify-hook failed: ${result.stderr || result.stdout}`);

      if (existsSync(tmuxLogPath)) {
        const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
        assert.doesNotMatch(tmuxLog, /send-keys -t .*devsess/, 'must not fall back to session target');
      }

      const eventsPath = join(eventsDir, 'events.ndjson');
      assert.ok(existsSync(eventsPath), 'events.ndjson should exist');
      const eventsContent = await readFile(eventsPath, 'utf-8');
      const events = eventsContent.trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
      const deferred = events.find((e: { type?: string; reason?: string }) =>
        e.type === 'leader_notification_deferred' && e.reason === 'leader_pane_missing_no_injection');
      assert.ok(deferred);
      assert.equal(deferred.type, 'leader_notification_deferred');
      assert.equal(deferred.worker, 'leader-fixed');
      assert.equal(deferred.to_worker, 'leader-fixed');
      assert.equal(deferred.source_type, 'leader_nudge');
      assert.equal(deferred.tmux_session, 'devsess:0');
      assert.equal(deferred.leader_pane_id, null);
      assert.equal(deferred.orchestration_intent, 'pending-mailbox-review');
      assert.equal(deferred.tmux_injection_attempted, false);

      const nudgeStatePath = join(stateDir, 'team-leader-nudge.json');
      assert.ok(existsSync(nudgeStatePath), 'nudge state should still advance on deferred leader visibility');
      const nudgeState = JSON.parse(await readFile(nudgeStatePath, 'utf-8'));
      assert.ok(nudgeState.last_nudged_by_team?.[teamName]?.at);
      assert.equal(nudgeState.last_nudged_by_team?.[teamName]?.orchestration_intent, 'pending-mailbox-review');

      const leaderAttentionPath = join(stateDir, 'team', teamName, 'leader-attention.json');
      assert.ok(existsSync(leaderAttentionPath), 'leader attention state should be written from notify-hook');
      const leaderAttention = JSON.parse(await readFile(leaderAttentionPath, 'utf-8'));
      assert.equal(leaderAttention.source, 'notify_hook');
      assert.equal(leaderAttention.team_name, teamName);
      assert.equal(leaderAttention.leader_decision_state, 'still_actionable');
      assert.equal(leaderAttention.leader_attention_pending, true);
      assert.equal(leaderAttention.leader_attention_reason, 'new_mailbox_message');
      assert.deepEqual(leaderAttention.attention_reasons, ['new_mailbox_message']);
      assert.equal(leaderAttention.leader_session_active, true);
      assert.equal(leaderAttention.leader_session_stopped_at, null);
    });
  });

  it('bounds repeated all-workers-idle nudges by cooldown', async () => {
    await withTempWorkingDir(async (cwd) => {
      const omxDir = join(cwd, '.omx');
      const stateDir = join(omxDir, 'state');
      const logsDir = join(omxDir, 'logs');
      const teamName = 'idle-bounded';
      const teamDir = join(stateDir, 'team', teamName);
      const workersDir = join(teamDir, 'workers');
      const fakeBinDir = join(cwd, 'fake-bin');
      const fakeTmuxPath = join(fakeBinDir, 'tmux');
      const tmuxLogPath = join(cwd, 'tmux.log');

      await mkdir(logsDir, { recursive: true });
      await mkdir(workersDir, { recursive: true });
      await mkdir(fakeBinDir, { recursive: true });

      await writeJson(join(stateDir, 'team-state.json'), {
        active: true,
        team_name: teamName,
        current_phase: 'team-exec',
      });
      await writeJson(join(teamDir, 'config.json'), {
        name: teamName,
        tmux_session: 'idle-bounded:0',
        leader_pane_id: '%98',
        leader_pane_pid: 12098,
        workers: [
          { name: 'worker-1', index: 1, role: 'executor', assigned_tasks: [] },
          { name: 'worker-2', index: 2, role: 'executor', assigned_tasks: [] },
        ],
      });
      await writeJson(join(stateDir, 'hud-state.json'), {
        last_turn_at: new Date().toISOString(),
        turn_count: 1,
      });
      for (const worker of ['worker-1', 'worker-2']) {
        await mkdir(join(workersDir, worker), { recursive: true });
        await writeJson(join(workersDir, worker, 'status.json'), {
          state: 'idle',
          updated_at: new Date().toISOString(),
        });
      }

      await writeFile(fakeTmuxPath, buildFakeTmux(tmuxLogPath));
      await chmod(fakeTmuxPath, 0o755);

      const first = runNotifyHook(cwd, fakeBinDir, { OMX_TEAM_LEADER_ALL_IDLE_COOLDOWN_MS: '600000' });
      assert.equal(first.status, 0, `notify-hook failed: ${first.stderr || first.stdout}`);
      const second = runNotifyHook(cwd, fakeBinDir, { OMX_TEAM_LEADER_ALL_IDLE_COOLDOWN_MS: '600000' });
      assert.equal(second.status, 0, `notify-hook failed: ${second.stderr || second.stdout}`);

      const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
      const sends = tmuxLog.match(/send-keys -t %98 -l \[OMX\] All 2 workers idle/g) || [];
      assert.equal(sends.length, 1, 'cooldown should keep repeated all-workers-idle leader nudges bounded');
      assert.doesNotMatch(tmuxLog, /\[OMX_INTENT:/);
    });
  });

  it('does not nudge when no active team state exists', async () => {
    await withTempWorkingDir(async (cwd) => {
      const omxDir = join(cwd, '.omx');
      const stateDir = join(omxDir, 'state');
      const logsDir = join(omxDir, 'logs');
      const fakeBinDir = join(cwd, 'fake-bin');
      const fakeTmuxPath = join(fakeBinDir, 'tmux');
      const tmuxLogPath = join(cwd, 'tmux.log');

      await mkdir(logsDir, { recursive: true });
      await mkdir(stateDir, { recursive: true });
      await mkdir(fakeBinDir, { recursive: true });

      // No team-state.json — no active team
      await writeFile(fakeTmuxPath, buildFakeTmux(tmuxLogPath));
      await chmod(fakeTmuxPath, 0o755);

      const result = runNotifyHook(cwd, fakeBinDir);
      assert.equal(result.status, 0, `notify-hook failed: ${result.stderr || result.stdout}`);

      // tmux log should not contain display-message for any team nudge
      const hasLog = existsSync(tmuxLogPath);
      if (hasLog) {
        const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
        assert.doesNotMatch(tmuxLog, /Team .+: leader stale/);
      }
    });
  });

  it('includes stale_leader_with_messages reason when both conditions met', async () => {
    await withTempWorkingDir(async (cwd) => {
      const omxDir = join(cwd, '.omx');
      const stateDir = join(omxDir, 'state');
      const logsDir = join(omxDir, 'logs');
      const teamName = 'delta';
      const teamDir = join(stateDir, 'team', teamName);
      const eventsDir = join(teamDir, 'events');
      const mailboxDir = join(teamDir, 'mailbox');
      const fakeBinDir = join(cwd, 'fake-bin');
      const fakeTmuxPath = join(fakeBinDir, 'tmux');
      const tmuxLogPath = join(cwd, 'tmux.log');

      await mkdir(logsDir, { recursive: true });
      await mkdir(eventsDir, { recursive: true });
      await mkdir(mailboxDir, { recursive: true });
      await mkdir(fakeBinDir, { recursive: true });

      await writeJson(join(stateDir, 'team-state.json'), {
        active: true,
        team_name: teamName,
        current_phase: 'team-exec',
      });
      await writeJson(join(teamDir, 'config.json'), {
        name: teamName,
        tmux_session: 'omx-team-delta',
        leader_pane_id: '%94',
        leader_pane_pid: 12094,
      });

      // Leader stale
      await writeJson(join(stateDir, 'hud-state.json'), {
        last_turn_at: new Date(Date.now() - 300_000).toISOString(),
        turn_count: 3,
      });

      // Mailbox has messages
      await writeJson(join(mailboxDir, 'leader-fixed.json'), {
        worker: 'leader-fixed',
        messages: [
          {
            message_id: 'combo-msg',
            from_worker: 'worker-2',
            to_worker: 'leader-fixed',
            body: 'done',
            created_at: '2026-02-14T00:00:00.000Z',
          },
        ],
      });

      await writeFile(fakeTmuxPath, buildFakeTmux(tmuxLogPath));
      await chmod(fakeTmuxPath, 0o755);

      const result = runNotifyHook(cwd, fakeBinDir);
      assert.equal(result.status, 0, `notify-hook failed: ${result.stderr || result.stdout}`);

      const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
      assert.match(tmuxLog, /Team delta: leader stale, \d+ pane\(s\) active, 1 msg\(s\) pending\./);
      assert.match(tmuxLog, /Next: read messages; keep orchestrating; if done, gracefully shut down: omx team shutdown delta\./);
      assert.doesNotMatch(tmuxLog, /keep polling/);
      assert.match(tmuxLog, /\[OMX_TMUX_INJECT\]/, 'should include injection marker');

      // Verify event reason
      const eventsPath = join(eventsDir, 'events.ndjson');
      assert.ok(existsSync(eventsPath), 'events.ndjson should exist');
      const eventsContent = await readFile(eventsPath, 'utf-8');
      const events = eventsContent.trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
      const nudgeEvent = events.find((e: { type: string }) => e.type === 'team_leader_nudge');
      assert.ok(nudgeEvent);
      assert.equal(nudgeEvent.reason, 'stale_leader_with_messages');
    });
  });

  it('rejects invalid team_name before leader follow-up team path joins', async () => {
    await withTempWorkingDir(async (cwd) => {
      const omxDir = join(cwd, '.omx');
      const stateDir = join(omxDir, 'state');
      const logsDir = join(omxDir, 'logs');
      const fakeBinDir = join(cwd, 'fake-bin');
      const fakeTmuxPath = join(fakeBinDir, 'tmux');
      const tmuxLogPath = join(cwd, 'tmux.log');
      const validTeamName = 'valid-team';
      const validTeamDir = join(stateDir, 'team', validTeamName);
      const workersDir = join(validTeamDir, 'workers');
      const nowIso = new Date().toISOString();

      await mkdir(logsDir, { recursive: true });
      await mkdir(workersDir, { recursive: true });
      await mkdir(fakeBinDir, { recursive: true });

      await writeJson(join(stateDir, 'session.json'), { session_id: 'sess-current' });
      await writeJson(join(stateDir, 'team-state.json'), {
        active: true,
        team_name: '../team/valid-team',
        current_phase: 'team-exec',
      });
      await writeJson(join(validTeamDir, 'manifest.v2.json'), {
        schema_version: 2,
        name: validTeamName,
        task: 'invalid team path repro',
        leader: {
          session_id: 'sess-current',
          worker_id: 'leader-fixed',
          role: 'coordinator',
        },
        policy: {
          worker_launch_mode: 'interactive',
          display_mode: 'split_pane',
          dispatch_mode: 'hook_preferred_with_fallback',
          dispatch_ack_timeout_ms: 2000,
        },
        tmux_session: 'valid-team:0',
        leader_pane_id: '%94',
        leader_pane_pid: 12094,
        worker_count: 1,
        workers: [
          { name: 'worker-1', index: 1, pane_id: '%10', role: 'executor' },
        ],
        created_at: nowIso,
      });
      await mkdir(join(workersDir, 'worker-1'), { recursive: true });
      await writeJson(join(workersDir, 'worker-1', 'status.json'), {
        state: 'idle',
        updated_at: nowIso,
      });

      await writeFile(fakeTmuxPath, buildFakeTmux(tmuxLogPath));
      await chmod(fakeTmuxPath, 0o755);

      const result = runNotifyHook(cwd, fakeBinDir, {
        OMX_SESSION_ID: 'sess-current',
      });
      assert.equal(result.status, 0, `notify-hook failed: ${result.stderr || result.stdout}`);

      if (existsSync(tmuxLogPath)) {
        const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
        assert.doesNotMatch(tmuxLog, /send-keys/, 'invalid team_name must not be used for leader follow-up path resolution');
      }
    });
  });

  it('reads team config, mailbox, session state, and events from the selected state root', async () => {
    await withTempWorkingDir(async (cwd) => {
      const stateDir = join(cwd, 'selected-state');
      const logsDir = join(cwd, 'selected-logs');
      const teamName = 'root-scoped-team';
      const teamDir = join(stateDir, 'team', teamName);
      const workersDir = join(teamDir, 'workers', 'worker-1');
      const mailboxDir = join(teamDir, 'mailbox');
      const fakeBinDir = join(cwd, 'fake-bin');
      const fakeTmuxPath = join(fakeBinDir, 'tmux');
      const tmuxLogPath = join(cwd, 'tmux.log');
      const nowIso = new Date().toISOString();

      await mkdir(logsDir, { recursive: true });
      await mkdir(workersDir, { recursive: true });
      await mkdir(mailboxDir, { recursive: true });
      await mkdir(fakeBinDir, { recursive: true });

      await writeJson(join(stateDir, 'session.json'), { session_id: 'sess-root' });
      await writeJson(join(stateDir, 'team-state.json'), {
        active: true,
        team_name: teamName,
        current_phase: 'team-exec',
      });
      await writeJson(join(teamDir, 'config.json'), {
        name: teamName,
        tmux_session: `${teamName}:0`,
        leader_pane_id: '',
        leader_pane_pid: 12093,
        workers: [{ name: 'worker-1', index: 1, pane_id: '%11' }],
      });
      await writeJson(join(workersDir, 'status.json'), {
        state: 'working',
        current_task_id: '1',
        updated_at: nowIso,
      });
      await writeJson(join(mailboxDir, 'leader-fixed.json'), {
        worker: 'leader-fixed',
        messages: [
          {
            message_id: 'root-scoped-msg-1',
            from_worker: 'worker-1',
            to_worker: 'leader-fixed',
            body: 'please review the root-scoped task',
            created_at: '2026-02-14T00:00:00.000Z',
          },
        ],
      });

      await writeFile(fakeTmuxPath, buildFakeTmux(tmuxLogPath));
      await chmod(fakeTmuxPath, 0o755);

      await withProcessEnv({
        PATH: `${fakeBinDir}:${process.env.PATH || ''}`,
        OMX_TEAM_STATE_ROOT: stateDir,
        OMX_SESSION_ID: '',
        CODEX_SESSION_ID: '',
        SESSION_ID: '',
        OMX_TEAM_LEADER_NUDGE_MS: '10000',
        OMX_TEAM_LEADER_STALE_MS: '10000',
      }, async () => {
        await maybeNudgeTeamLeader({
          cwd,
          stateDir,
          logsDir,
          preComputedLeaderStale: true,
        });
      });

      const defaultRootTeamDir = join(cwd, '.omx', 'state', 'team', teamName);
      assert.equal(
        existsSync(join(defaultRootTeamDir, 'leader-attention.json')),
        false,
        'leader nudge must not write attention state under the cwd default root',
      );
      assert.equal(
        existsSync(join(defaultRootTeamDir, 'events', 'events.ndjson')),
        false,
        'leader nudge must not write events under the cwd default root',
      );

      const attentionPath = join(teamDir, 'leader-attention.json');
      assert.equal(existsSync(attentionPath), true, 'leader attention should be persisted under the selected state root');
      const attention = JSON.parse(await readFile(attentionPath, 'utf-8'));
      assert.equal(attention.team_name, teamName);
      assert.equal(attention.leader_attention_reason, 'stale_leader_with_messages');

      const eventsPath = join(teamDir, 'events', 'events.ndjson');
      assert.equal(existsSync(eventsPath), true, 'deferred leader event should be written under the selected state root');
      const events = (await readFile(eventsPath, 'utf-8'))
        .trim()
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line) as { type?: string; reason?: string });
      assert.ok(events.some((event) => (
        event.type === 'leader_notification_deferred'
        && event.reason === 'leader_pane_missing_no_injection'
      )));

      const nudgeState = JSON.parse(await readFile(join(stateDir, 'team-leader-nudge.json'), 'utf-8'));
      assert.equal(nudgeState.last_nudged_by_team?.[teamName]?.reason, 'stale_leader_with_messages');
      assert.equal(nudgeState.progress_by_team?.[teamName]?.signature !== undefined, true);
    });
  });
});
