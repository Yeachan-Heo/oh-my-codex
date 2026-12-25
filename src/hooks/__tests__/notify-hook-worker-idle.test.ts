import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmod, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const NOTIFY_HOOK_SCRIPT = new URL('../../../dist/scripts/notify-hook.js', import.meta.url);

async function withTempWorkingDir(run: (cwd: string) => Promise<void>): Promise<void> {
  const cwd = await mkdtemp(join(tmpdir(), 'omx-notify-worker-idle-'));
  try {
    await run(cwd);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

async function writeJson(path: string, value: unknown): Promise<void> {
  await mkdir(join(path, '..'), { recursive: true });
  await writeFile(path, JSON.stringify(value, null, 2));
}

function buildFakeTmux(tmuxLogPath: string): string {
  return `#!/usr/bin/env bash
set -eu
echo "$@" >> "${tmuxLogPath}"
cmd="$1"
shift || true
if [[ "$cmd" == "show-option" && "\${@: -1}" == "@omx_team_pane_owner_id" ]]; then
  printf '%s\n' 'team:test'
  exit 0
fi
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
if [[ "$cmd" == "list-panes" ]]; then
  for pane in $(seq 1 200); do
    printf '%%%s\t0\t%s\n' "$pane" "$((12000 + pane))"
  done
  exit 0
fi
exit 0
`;
}

function writeWorkerIdentityFixture(cwd: string, workerEnv: string): string {
  const [teamName, workerName] = workerEnv.split('/');
  assert.ok(teamName, 'worker env fixture should include a team name');
  assert.ok(workerName, 'worker env fixture should include a worker name');

  const stateRoot = join(cwd, '.omx', 'state');
  const configPath = join(stateRoot, 'team', teamName, 'config.json');
  if (existsSync(configPath)) {
    const config = JSON.parse(readFileSync(configPath, 'utf8')) as Record<string, unknown>;
    if (typeof config.leader_pane_id === 'string' && config.leader_pane_id.trim() !== '') {
      config.tmux_pane_owner_id = 'team:test';
      if (!(typeof config.leader_pane_pid === 'number' && config.leader_pane_pid > 0)) {
        const paneNumber = Number(config.leader_pane_id.slice(1));
        if (Number.isInteger(paneNumber) && paneNumber > 0) config.leader_pane_pid = 12000 + paneNumber;
      }
      writeFileSync(configPath, JSON.stringify(config, null, 2));
    }
  }
  const workerDir = join(stateRoot, 'team', teamName, 'workers', workerName);
  const identityPath = join(workerDir, 'identity.json');
  if (!existsSync(identityPath)) {
    mkdirSync(workerDir, { recursive: true });
    writeFileSync(identityPath, JSON.stringify({
      name: workerName,
      index: Number(workerName.replace(/^worker-/, '')) || 1,
      role: 'executor',
      assigned_tasks: [],
      worktree_path: cwd,
      team_state_root: stateRoot,
    }, null, 2));
  }
  return stateRoot;
}

function runNotifyHookAsWorker(
  cwd: string,
  fakeBinDir: string,
  workerEnv: string,
  extraEnv: Record<string, string> = {},
  options: { writeIdentity?: boolean } = {},
): ReturnType<typeof spawnSync> {
  const stateRoot = options.writeIdentity === false
    ? join(cwd, '.omx', 'state')
    : writeWorkerIdentityFixture(cwd, workerEnv);
  const payload = {
    cwd,
    type: 'agent-turn-complete',
    'thread-id': 'thread-worker',
    'turn-id': `turn-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    'input-messages': ['working'],
    'last-assistant-message': 'task done',
  };

  return spawnSync(process.execPath, [NOTIFY_HOOK_SCRIPT.pathname, JSON.stringify(payload)], {
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${fakeBinDir}:${process.env.PATH || ''}`,
      OMX_TEAM_WORKER: workerEnv,
      OMX_TEAM_INTERNAL_WORKER: workerEnv,
      OMX_TEAM_WORKER_IDLE_COOLDOWN_MS: '500',
      OMX_TEAM_ALL_IDLE_COOLDOWN_MS: '600000', // suppress all-idle to isolate per-worker
      TMUX: '',
      TMUX_PANE: '',
      // Isolate from inherited team env (same pattern as all-workers-idle tests)
      OMX_TEAM_STATE_ROOT: stateRoot,
      OMX_TEAM_LEADER_CWD: '',
      ...extraEnv,
    },
  });
}

describe('notify-hook per-worker idle notification', () => {
  it('fires notification on working->idle transition', async () => {
    await withTempWorkingDir(async (cwd) => {
      const stateDir = join(cwd, '.omx', 'state');
      const logsDir = join(cwd, '.omx', 'logs');
      const teamName = 'idle-team';
      const teamDir = join(stateDir, 'team', teamName);
      const workersDir = join(teamDir, 'workers');
      const fakeBinDir = join(cwd, 'fake-bin');
      const fakeTmuxPath = join(fakeBinDir, 'tmux');
      const tmuxLogPath = join(cwd, 'tmux.log');

      await mkdir(logsDir, { recursive: true });
      await mkdir(fakeBinDir, { recursive: true });

      await writeJson(join(teamDir, 'config.json'), {
        name: teamName,
        tmux_session: 'devsess:0',
        workers: [
          { name: 'worker-1', index: 1, role: 'executor', assigned_tasks: [] },
        ],
      });

      // Worker is now idle
      await writeJson(join(workersDir, 'worker-1', 'status.json'), {
        state: 'idle',
        current_task_id: 'task-42',
        reason: 'task complete',
        updated_at: new Date().toISOString(),
      });

      // Previous state was working
      await writeJson(join(workersDir, 'worker-1', 'prev-notify-state.json'), {
        state: 'working',
        updated_at: new Date(Date.now() - 5000).toISOString(),
      });

      await writeFile(fakeTmuxPath, buildFakeTmux(tmuxLogPath));
      await chmod(fakeTmuxPath, 0o755);

      const result = runNotifyHookAsWorker(cwd, fakeBinDir, `${teamName}/worker-1`);
      assert.equal(result.status, 0, `notify-hook failed: ${result.stderr || result.stdout}`);

      if (existsSync(tmuxLogPath)) {
        const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
        assert.doesNotMatch(tmuxLog, /-t devsess:0/, 'should not target session for leader notify');
      }

      const eventsPath = join(teamDir, 'events', 'events.ndjson');
      assert.ok(existsSync(eventsPath), 'events.ndjson should exist for deferred leader notification');
      const events = (await readFile(eventsPath, 'utf-8')).trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
      const event = events.find((entry: { type?: string; reason?: string }) =>
        entry.type === 'leader_notification_deferred' && entry.reason === 'leader_pane_missing_no_injection');
      assert.ok(event, 'should emit deferred event with missing-pane reason');
      assert.equal(event.to_worker, 'leader-fixed');
      assert.equal(event.source_type, 'worker_idle');
      assert.equal(event.tmux_session, 'devsess:0');
      assert.equal(event.leader_pane_id, null);
      assert.equal(event.tmux_injection_attempted, false);
    });
  });

  it('fails closed instead of guessing the worker cwd .omx/state when identity is missing', async () => {
    await withTempWorkingDir(async (cwd) => {
      const stateDir = join(cwd, '.omx', 'state');
      const logsDir = join(cwd, '.omx', 'logs');
      const teamName = 'missing-identity-team';
      const teamDir = join(stateDir, 'team', teamName);
      const workersDir = join(teamDir, 'workers');
      const fakeBinDir = join(cwd, 'fake-bin');
      const fakeTmuxPath = join(fakeBinDir, 'tmux');
      const tmuxLogPath = join(cwd, 'tmux.log');

      await mkdir(logsDir, { recursive: true });
      await mkdir(fakeBinDir, { recursive: true });

      await writeJson(join(teamDir, 'config.json'), {
        name: teamName,
        tmux_session: 'missing-identity:0',
        leader_pane_id: '%77',
        leader_pane_pid: 12077,
        workers: [
          { name: 'worker-1', index: 1, role: 'executor', assigned_tasks: [] },
        ],
      });
      await writeJson(join(workersDir, 'worker-1', 'status.json'), {
        state: 'idle',
        current_task_id: 'task-42',
        reason: 'task complete',
        updated_at: new Date().toISOString(),
      });
      await writeJson(join(workersDir, 'worker-1', 'prev-notify-state.json'), {
        state: 'working',
        updated_at: new Date(Date.now() - 5000).toISOString(),
      });

      await writeFile(fakeTmuxPath, buildFakeTmux(tmuxLogPath));
      await chmod(fakeTmuxPath, 0o755);

      const result = runNotifyHookAsWorker(
        cwd,
        fakeBinDir,
        `${teamName}/worker-1`,
        { OMX_TEAM_STATE_ROOT: '' },
        { writeIdentity: false },
      );
      assert.equal(result.status, 0, `notify-hook failed: ${result.stderr || result.stdout}`);

      assert.equal(existsSync(join(workersDir, 'worker-1', 'heartbeat.json')), false, 'heartbeat should not be written without a validated worker identity');
      assert.equal(existsSync(join(workersDir, 'worker-1', 'worker-idle-notify.json')), false, 'idle notify state should not be written without a validated worker identity');
      assert.equal(existsSync(join(teamDir, 'all-workers-idle.json')), false, 'all-idle state should not be written without a validated worker identity');
      assert.equal(existsSync(join(teamDir, 'events', 'events.ndjson')), false, 'worker idle events should not be emitted without a validated worker identity');
      if (existsSync(tmuxLogPath)) {
        const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
        assert.doesNotMatch(tmuxLog, /send-keys/, 'missing identity must not inject leader notifications');
      }
    });
  });

  it('fires notification on working->done transition', async () => {
    await withTempWorkingDir(async (cwd) => {
      const stateDir = join(cwd, '.omx', 'state');
      const logsDir = join(cwd, '.omx', 'logs');
      const teamName = 'done-team';
      const teamDir = join(stateDir, 'team', teamName);
      const workersDir = join(teamDir, 'workers');
      const fakeBinDir = join(cwd, 'fake-bin');
      const fakeTmuxPath = join(fakeBinDir, 'tmux');
      const tmuxLogPath = join(cwd, 'tmux.log');

      await mkdir(logsDir, { recursive: true });
      await mkdir(fakeBinDir, { recursive: true });

      await writeJson(join(teamDir, 'config.json'), {
        name: teamName,
        tmux_session: 'done-sess:0',
        workers: [
          { name: 'worker-1', index: 1, role: 'executor', assigned_tasks: [] },
        ],
      });

      await writeJson(join(workersDir, 'worker-1', 'status.json'), {
        state: 'done',
        current_task_id: 'task-42',
        reason: 'task complete',
        updated_at: new Date().toISOString(),
      });
      await writeJson(join(workersDir, 'worker-1', 'prev-notify-state.json'), {
        state: 'working',
        updated_at: new Date(Date.now() - 5000).toISOString(),
      });

      await writeFile(fakeTmuxPath, buildFakeTmux(tmuxLogPath));
      await chmod(fakeTmuxPath, 0o755);

      const result = runNotifyHookAsWorker(cwd, fakeBinDir, `${teamName}/worker-1`);
      assert.equal(result.status, 0, `notify-hook failed: ${result.stderr || result.stdout}`);

      const eventsPath = join(teamDir, 'events', 'events.ndjson');
      assert.ok(existsSync(eventsPath), 'events.ndjson should exist for done-state leader notification');
      const events = (await readFile(eventsPath, 'utf-8')).trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
      const event = events.find((entry: { type?: string; reason?: string; worker?: string; to_worker?: string }) =>
        entry.type === 'leader_notification_deferred'
        && entry.reason === 'leader_pane_missing_no_injection'
        && entry.worker === 'worker-1'
        && entry.to_worker === 'leader-fixed');
      assert.ok(event, 'done transition should still notify the leader through the deferred path when no pane is available');
      assert.equal(event.tmux_session, 'done-sess:0');
      assert.equal(event.leader_pane_id, null);
      assert.equal(event.tmux_injection_attempted, false);
    });
  });


  it('does not inject worker-idle notification into a shell leader pane', async () => {
    await withTempWorkingDir(async (cwd) => {
      const stateDir = join(cwd, '.omx', 'state');
      const logsDir = join(cwd, '.omx', 'logs');
      const teamName = 'shell-idle-team';
      const teamDir = join(stateDir, 'team', teamName);
      const workersDir = join(teamDir, 'workers');
      const fakeBinDir = join(cwd, 'fake-bin');
      const fakeTmuxPath = join(fakeBinDir, 'tmux');
      const tmuxLogPath = join(cwd, 'tmux.log');

      await mkdir(logsDir, { recursive: true });
      await mkdir(fakeBinDir, { recursive: true });

      await writeJson(join(teamDir, 'config.json'), {
        name: teamName,
        tmux_session: 'devsess:21',
        leader_pane_id: '%79',
        leader_pane_pid: 12079,
        workers: [
          { name: 'worker-1', index: 1, role: 'executor', assigned_tasks: [] },
        ],
      });

      await writeJson(join(workersDir, 'worker-1', 'status.json'), {
        state: 'idle',
        current_task_id: 'task-42',
        reason: 'task complete',
        updated_at: new Date().toISOString(),
      });
      await writeJson(join(workersDir, 'worker-1', 'prev-notify-state.json'), {
        state: 'working',
        updated_at: new Date(Date.now() - 5000).toISOString(),
      });

      const fakeTmux = `#!/usr/bin/env bash
set -eu
echo "$@" >> "${tmuxLogPath}"
cmd="$1"
shift || true
if [[ "$cmd" == "show-option" && "\${@: -1}" == "@omx_team_pane_owner_id" ]]; then
  printf '%s\n' 'team:test'
  exit 0
fi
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
  if [[ "$format" == "#{pane_current_command}" && "$target" == "%79" ]]; then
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
  printf '%%79\t0\t12079\n'
  exit 0
fi
exit 0
`;
      await writeFile(fakeTmuxPath, fakeTmux);
      await chmod(fakeTmuxPath, 0o755);

      const result = runNotifyHookAsWorker(cwd, fakeBinDir, `${teamName}/worker-1`);
      assert.equal(result.status, 0, `notify-hook failed: ${result.stderr || result.stdout}`);

      const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
      assert.match(tmuxLog, /display-message -p -t %79 #\{pane_current_command\}/);
      assert.doesNotMatch(tmuxLog, /send-keys -t %79/, 'should not inject worker-idle into a shell pane');

      const eventsPath = join(teamDir, 'events', 'events.ndjson');
      const events = (await readFile(eventsPath, 'utf-8')).trim().split('\n').filter(Boolean).map((line) => JSON.parse(line));
      const deferred = events.find((entry: { type?: string; reason?: string }) =>
        entry.type === 'leader_notification_deferred' && entry.reason === 'leader_pane_shell_no_injection');
      assert.ok(deferred, 'should emit deferred shell-pane event');
      assert.equal(deferred.pane_current_command, 'zsh');

      const cooldown = JSON.parse(await readFile(join(workersDir, 'worker-1', 'worker-idle-notify.json'), 'utf-8'));
      assert.equal(cooldown.delivery, 'deferred_shell');
      assert.equal(cooldown.pane_current_command, 'zsh');
    });
  });

  it('injects worker-idle notification even while the leader pane has an active task', async () => {
    await withTempWorkingDir(async (cwd) => {
      const stateDir = join(cwd, '.omx', 'state');
      const logsDir = join(cwd, '.omx', 'logs');
      const teamName = 'busy-leader-worker-idle';
      const teamDir = join(stateDir, 'team', teamName);
      const workersDir = join(teamDir, 'workers');
      const fakeBinDir = join(cwd, 'fake-bin');
      const fakeTmuxPath = join(fakeBinDir, 'tmux');
      const tmuxLogPath = join(cwd, 'tmux.log');

      await mkdir(logsDir, { recursive: true });
      await mkdir(fakeBinDir, { recursive: true });

      await writeJson(join(teamDir, 'config.json'), {
        name: teamName,
        tmux_session: 'busy-worker-idle:0',
        leader_pane_id: '%81',
        leader_pane_pid: 12081,
        workers: [
          { name: 'worker-1', index: 1, role: 'executor', assigned_tasks: [] },
        ],
      });

      await writeJson(join(workersDir, 'worker-1', 'status.json'), {
        state: 'idle',
        current_task_id: 'task-42',
        reason: 'task complete',
        updated_at: new Date().toISOString(),
      });
      await writeJson(join(workersDir, 'worker-1', 'prev-notify-state.json'), {
        state: 'working',
        updated_at: new Date(Date.now() - 5000).toISOString(),
      });

      const fakeTmux = `#!/usr/bin/env bash
set -eu
echo "$@" >> "${tmuxLogPath}"
cmd="$1"
shift || true
if [[ "$cmd" == "show-option" && "\${@: -1}" == "@omx_team_pane_owner_id" ]]; then
  printf '%s\n' 'team:test'
  exit 0
fi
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
  if [[ "$format" == "#{pane_in_mode}" && "$target" == "%81" ]]; then
    echo "0"
    exit 0
  fi
  if [[ "$format" == "#{pane_current_command}" && "$target" == "%81" ]]; then
    echo "codex"
    exit 0
  fi
  exit 0
fi
if [[ "$cmd" == "capture-pane" ]]; then
  printf "• Running tests (2m 10s • esc to interrupt)\\n"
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
  printf '%%81\t0\t12081\n'
  exit 0
fi
exit 0
`;
      await writeFile(fakeTmuxPath, fakeTmux);
      await chmod(fakeTmuxPath, 0o755);

      const result = runNotifyHookAsWorker(cwd, fakeBinDir, `${teamName}/worker-1`);
      assert.equal(result.status, 0, `notify-hook failed: ${result.stderr || result.stdout}`);

      const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
      assert.match(tmuxLog, /capture-pane/, 'busy-pane reminders should still inspect pane state');
      assert.match(tmuxLog, /send-keys -t %81/, 'worker-state transition reminder should still inject into a busy leader pane');
      assert.match(tmuxLog, /send-keys -t %81 Tab/);
      assert.match(tmuxLog, /send-keys -t %81 Enter/);
      assert.ok(
        tmuxLog.indexOf('send-keys -t %81 Tab') < tmuxLog.indexOf('send-keys -t %81 Enter'),
        'busy leader worker-idle reminder should press Tab before Enter to queue',
      );
      const enterMatches = tmuxLog.match(/send-keys -t %81 Enter/g) || [];
      assert.equal(
        enterMatches.length,
        1,
        'busy leader worker-idle reminder should send one Enter after Tab to avoid duplicate submit',
      );

      const eventsPath = join(teamDir, 'events', 'events.ndjson');
      if (existsSync(eventsPath)) {
        const events = (await readFile(eventsPath, 'utf-8')).trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
        const deferred = events.find((entry: { type?: string; reason?: string }) =>
          entry.type === 'leader_notification_deferred' && entry.reason === 'pane_has_active_task');
        assert.equal(deferred, undefined, 'busy leader panes must not suppress worker-state transition reminders');
      }
    });
  });

  it('does not fire when worker was already idle (idle->idle)', async () => {
    await withTempWorkingDir(async (cwd) => {
      const stateDir = join(cwd, '.omx', 'state');
      const logsDir = join(cwd, '.omx', 'logs');
      const teamName = 'no-transition';
      const teamDir = join(stateDir, 'team', teamName);
      const workersDir = join(teamDir, 'workers');
      const fakeBinDir = join(cwd, 'fake-bin');
      const fakeTmuxPath = join(fakeBinDir, 'tmux');
      const tmuxLogPath = join(cwd, 'tmux.log');

      await mkdir(logsDir, { recursive: true });
      await mkdir(fakeBinDir, { recursive: true });

      await writeJson(join(teamDir, 'config.json'), {
        name: teamName,
        tmux_session: 'devsess:0',
        leader_pane_id: '%57',
        leader_pane_pid: 12057,
        workers: [
          { name: 'worker-1', index: 1, role: 'executor', assigned_tasks: [] },
        ],
      });

      // Worker is idle
      await writeJson(join(workersDir, 'worker-1', 'status.json'), {
        state: 'idle',
        updated_at: new Date().toISOString(),
      });

      // Previous state was also idle
      await writeJson(join(workersDir, 'worker-1', 'prev-notify-state.json'), {
        state: 'idle',
        updated_at: new Date(Date.now() - 5000).toISOString(),
      });

      await writeFile(fakeTmuxPath, buildFakeTmux(tmuxLogPath));
      await chmod(fakeTmuxPath, 0o755);

      const result = runNotifyHookAsWorker(cwd, fakeBinDir, `${teamName}/worker-1`);
      assert.equal(result.status, 0, `notify-hook failed: ${result.stderr || result.stdout}`);

      if (existsSync(tmuxLogPath)) {
        const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
        assert.doesNotMatch(tmuxLog, /worker-1 idle/, 'should NOT fire for idle->idle');
      }
    });
  });

  it('does not fire when worker is still working', async () => {
    await withTempWorkingDir(async (cwd) => {
      const stateDir = join(cwd, '.omx', 'state');
      const logsDir = join(cwd, '.omx', 'logs');
      const teamName = 'still-working';
      const teamDir = join(stateDir, 'team', teamName);
      const workersDir = join(teamDir, 'workers');
      const fakeBinDir = join(cwd, 'fake-bin');
      const fakeTmuxPath = join(fakeBinDir, 'tmux');
      const tmuxLogPath = join(cwd, 'tmux.log');

      await mkdir(logsDir, { recursive: true });
      await mkdir(fakeBinDir, { recursive: true });

      await writeJson(join(teamDir, 'config.json'), {
        name: teamName,
        tmux_session: 'devsess:0',
        leader_pane_id: '%58',
        leader_pane_pid: 12058,
        workers: [
          { name: 'worker-1', index: 1, role: 'executor', assigned_tasks: [] },
        ],
      });

      // Worker is still working
      await writeJson(join(workersDir, 'worker-1', 'status.json'), {
        state: 'working',
        updated_at: new Date().toISOString(),
      });

      await writeFile(fakeTmuxPath, buildFakeTmux(tmuxLogPath));
      await chmod(fakeTmuxPath, 0o755);

      const result = runNotifyHookAsWorker(cwd, fakeBinDir, `${teamName}/worker-1`);
      assert.equal(result.status, 0, `notify-hook failed: ${result.stderr || result.stdout}`);

      if (existsSync(tmuxLogPath)) {
        const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
        assert.doesNotMatch(tmuxLog, /worker-1 idle/, 'should NOT fire when worker is not idle');
      }
    });
  });

  it('respects per-worker cooldown', async () => {
    await withTempWorkingDir(async (cwd) => {
      const stateDir = join(cwd, '.omx', 'state');
      const logsDir = join(cwd, '.omx', 'logs');
      const teamName = 'cooldown-team';
      const teamDir = join(stateDir, 'team', teamName);
      const workersDir = join(teamDir, 'workers');
      const fakeBinDir = join(cwd, 'fake-bin');
      const fakeTmuxPath = join(fakeBinDir, 'tmux');
      const tmuxLogPath = join(cwd, 'tmux.log');

      await mkdir(logsDir, { recursive: true });
      await mkdir(fakeBinDir, { recursive: true });

      await writeJson(join(teamDir, 'config.json'), {
        name: teamName,
        tmux_session: 'devsess:0',
        leader_pane_id: '%59',
        leader_pane_pid: 12059,
        workers: [
          { name: 'worker-1', index: 1, role: 'executor', assigned_tasks: [] },
        ],
      });

      // Worker is idle with working->idle transition
      await writeJson(join(workersDir, 'worker-1', 'status.json'), {
        state: 'idle',
        updated_at: new Date().toISOString(),
      });
      await writeJson(join(workersDir, 'worker-1', 'prev-notify-state.json'), {
        state: 'working',
        updated_at: new Date(Date.now() - 5000).toISOString(),
      });

      // Pre-populate cooldown state with a recent notification
      await writeJson(join(workersDir, 'worker-1', 'worker-idle-notify.json'), {
        last_notified_at_ms: Date.now() - 100, // 100ms ago
        last_notified_at: new Date().toISOString(),
      });

      await writeFile(fakeTmuxPath, buildFakeTmux(tmuxLogPath));
      await chmod(fakeTmuxPath, 0o755);

      const result = runNotifyHookAsWorker(cwd, fakeBinDir, `${teamName}/worker-1`, {
        OMX_TEAM_WORKER_IDLE_COOLDOWN_MS: '600000', // 10 minute cooldown
      });
      assert.equal(result.status, 0, `notify-hook failed: ${result.stderr || result.stdout}`);

      if (existsSync(tmuxLogPath)) {
        const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
        assert.doesNotMatch(tmuxLog, /worker-1 idle/, 'cooldown should block per-worker idle notification');
      }
    });
  });

  it('can be disabled via OMX_TEAM_WORKER_IDLE_NOTIFY=false', async () => {
    await withTempWorkingDir(async (cwd) => {
      const stateDir = join(cwd, '.omx', 'state');
      const logsDir = join(cwd, '.omx', 'logs');
      const teamName = 'disabled-team';
      const teamDir = join(stateDir, 'team', teamName);
      const workersDir = join(teamDir, 'workers');
      const fakeBinDir = join(cwd, 'fake-bin');
      const fakeTmuxPath = join(fakeBinDir, 'tmux');
      const tmuxLogPath = join(cwd, 'tmux.log');

      await mkdir(logsDir, { recursive: true });
      await mkdir(fakeBinDir, { recursive: true });

      await writeJson(join(teamDir, 'config.json'), {
        name: teamName,
        tmux_session: 'devsess:0',
        leader_pane_id: '%61',
        leader_pane_pid: 12061,
        workers: [
          { name: 'worker-1', index: 1, role: 'executor', assigned_tasks: [] },
        ],
      });

      // Working->idle transition
      await writeJson(join(workersDir, 'worker-1', 'status.json'), {
        state: 'idle',
        updated_at: new Date().toISOString(),
      });
      await writeJson(join(workersDir, 'worker-1', 'prev-notify-state.json'), {
        state: 'working',
        updated_at: new Date(Date.now() - 5000).toISOString(),
      });

      await writeFile(fakeTmuxPath, buildFakeTmux(tmuxLogPath));
      await chmod(fakeTmuxPath, 0o755);

      const result = runNotifyHookAsWorker(cwd, fakeBinDir, `${teamName}/worker-1`, {
        OMX_TEAM_WORKER_IDLE_NOTIFY: 'false',
      });
      assert.equal(result.status, 0, `notify-hook failed: ${result.stderr || result.stdout}`);

      if (existsSync(tmuxLogPath)) {
        const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
        assert.doesNotMatch(tmuxLog, /worker-1 idle/, 'should NOT fire when disabled');
      }
    });
  });

  it('can be disabled via OMX_TEAM_WORKER_IDLE_NOTIFY=0', async () => {
    await withTempWorkingDir(async (cwd) => {
      const stateDir = join(cwd, '.omx', 'state');
      const logsDir = join(cwd, '.omx', 'logs');
      const teamName = 'disabled-zero';
      const teamDir = join(stateDir, 'team', teamName);
      const workersDir = join(teamDir, 'workers');
      const fakeBinDir = join(cwd, 'fake-bin');
      const fakeTmuxPath = join(fakeBinDir, 'tmux');
      const tmuxLogPath = join(cwd, 'tmux.log');

      await mkdir(logsDir, { recursive: true });
      await mkdir(fakeBinDir, { recursive: true });

      await writeJson(join(teamDir, 'config.json'), {
        name: teamName,
        tmux_session: 'devsess:0',
        workers: [{ name: 'worker-1', index: 1, role: 'executor', assigned_tasks: [] }],
      });

      await writeJson(join(workersDir, 'worker-1', 'status.json'), {
        state: 'idle',
        updated_at: new Date().toISOString(),
      });
      await writeJson(join(workersDir, 'worker-1', 'prev-notify-state.json'), {
        state: 'working',
        updated_at: new Date(Date.now() - 5000).toISOString(),
      });

      await writeFile(fakeTmuxPath, buildFakeTmux(tmuxLogPath));
      await chmod(fakeTmuxPath, 0o755);

      const result = runNotifyHookAsWorker(cwd, fakeBinDir, `${teamName}/worker-1`, {
        OMX_TEAM_WORKER_IDLE_NOTIFY: '0',
      });
      assert.equal(result.status, 0, `notify-hook failed: ${result.stderr || result.stdout}`);

      if (existsSync(tmuxLogPath)) {
        const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
        assert.doesNotMatch(tmuxLog, /worker-1 idle/, 'should NOT fire when disabled with 0');
      }
    });
  });

  it('can be disabled via OMX_TEAM_WORKER_IDLE_NOTIFY=off', async () => {
    await withTempWorkingDir(async (cwd) => {
      const stateDir = join(cwd, '.omx', 'state');
      const logsDir = join(cwd, '.omx', 'logs');
      const teamName = 'disabled-off';
      const teamDir = join(stateDir, 'team', teamName);
      const workersDir = join(teamDir, 'workers');
      const fakeBinDir = join(cwd, 'fake-bin');
      const fakeTmuxPath = join(fakeBinDir, 'tmux');
      const tmuxLogPath = join(cwd, 'tmux.log');

      await mkdir(logsDir, { recursive: true });
      await mkdir(fakeBinDir, { recursive: true });

      await writeJson(join(teamDir, 'config.json'), {
        name: teamName,
        tmux_session: 'devsess:0',
        workers: [{ name: 'worker-1', index: 1, role: 'executor', assigned_tasks: [] }],
      });

      await writeJson(join(workersDir, 'worker-1', 'status.json'), {
        state: 'idle',
        updated_at: new Date().toISOString(),
      });
      await writeJson(join(workersDir, 'worker-1', 'prev-notify-state.json'), {
        state: 'working',
        updated_at: new Date(Date.now() - 5000).toISOString(),
      });

      await writeFile(fakeTmuxPath, buildFakeTmux(tmuxLogPath));
      await chmod(fakeTmuxPath, 0o755);

      const result = runNotifyHookAsWorker(cwd, fakeBinDir, `${teamName}/worker-1`, {
        OMX_TEAM_WORKER_IDLE_NOTIFY: 'off',
      });
      assert.equal(result.status, 0, `notify-hook failed: ${result.stderr || result.stdout}`);

      if (existsSync(tmuxLogPath)) {
        const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
        assert.doesNotMatch(tmuxLog, /worker-1 idle/, 'should NOT fire when disabled with off');
      }
    });
  });

  it('writes worker_idle event to events.ndjson', async () => {
    await withTempWorkingDir(async (cwd) => {
      const stateDir = join(cwd, '.omx', 'state');
      const logsDir = join(cwd, '.omx', 'logs');
      const teamName = 'event-team';
      const teamDir = join(stateDir, 'team', teamName);
      const workersDir = join(teamDir, 'workers');
      const eventsDir = join(teamDir, 'events');
      const fakeBinDir = join(cwd, 'fake-bin');
      const fakeTmuxPath = join(fakeBinDir, 'tmux');
      const tmuxLogPath = join(cwd, 'tmux.log');

      await mkdir(logsDir, { recursive: true });
      await mkdir(eventsDir, { recursive: true });
      await mkdir(fakeBinDir, { recursive: true });

      await writeJson(join(teamDir, 'config.json'), {
        name: teamName,
        tmux_session: 'devsess:0',
        leader_pane_id: '%62',
        leader_pane_pid: 12062,
        workers: [
          { name: 'worker-1', index: 1, role: 'executor', assigned_tasks: [] },
        ],
      });

      await writeJson(join(workersDir, 'worker-1', 'status.json'), {
        state: 'idle',
        current_task_id: 'task-99',
        reason: 'finished',
        updated_at: new Date().toISOString(),
      });
      await writeJson(join(workersDir, 'worker-1', 'prev-notify-state.json'), {
        state: 'working',
        updated_at: new Date(Date.now() - 5000).toISOString(),
      });

      await writeFile(fakeTmuxPath, buildFakeTmux(tmuxLogPath));
      await chmod(fakeTmuxPath, 0o755);

      const result = runNotifyHookAsWorker(cwd, fakeBinDir, `${teamName}/worker-1`);
      assert.equal(result.status, 0, `notify-hook failed: ${result.stderr || result.stdout}`);

      const eventsPath = join(eventsDir, 'events.ndjson');
      assert.ok(existsSync(eventsPath), 'events.ndjson should exist');
      const content = await readFile(eventsPath, 'utf-8');
      const events = content.trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
      const workerIdleEvent = events.find((e: { type: string; orchestration_intent?: string }) => e.type === 'worker_idle');
      assert.ok(workerIdleEvent, 'should have a worker_idle event');
      assert.equal(workerIdleEvent.team, teamName);
      assert.equal(workerIdleEvent.worker, 'worker-1');
      assert.equal(workerIdleEvent.prev_state, 'working');
      assert.equal(workerIdleEvent.task_id, 'task-99');
      assert.equal(workerIdleEvent.reason, 'finished');
      assert.equal(workerIdleEvent.orchestration_intent, 'followup-reuse');
      assert.ok(workerIdleEvent.event_id, 'event should have an event_id');
      assert.ok(workerIdleEvent.created_at, 'event should have a created_at');

      const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
      assert.doesNotMatch(tmuxLog, /\[OMX_INTENT:/);
    });
  });

  it('targets leader_pane_id when available', async () => {
    await withTempWorkingDir(async (cwd) => {
      const stateDir = join(cwd, '.omx', 'state');
      const logsDir = join(cwd, '.omx', 'logs');
      const teamName = 'pane-team';
      const teamDir = join(stateDir, 'team', teamName);
      const workersDir = join(teamDir, 'workers');
      const fakeBinDir = join(cwd, 'fake-bin');
      const fakeTmuxPath = join(fakeBinDir, 'tmux');
      const tmuxLogPath = join(cwd, 'tmux.log');

      await mkdir(logsDir, { recursive: true });
      await mkdir(fakeBinDir, { recursive: true });

      await writeJson(join(teamDir, 'config.json'), {
        name: teamName,
        tmux_session: 'devsess:0',
        leader_pane_id: '%55',
        leader_pane_pid: 12055,
        workers: [
          { name: 'worker-1', index: 1, role: 'executor', assigned_tasks: [] },
        ],
      });

      await writeJson(join(workersDir, 'worker-1', 'status.json'), {
        state: 'idle',
        updated_at: new Date().toISOString(),
      });
      await writeJson(join(workersDir, 'worker-1', 'prev-notify-state.json'), {
        state: 'working',
        updated_at: new Date(Date.now() - 5000).toISOString(),
      });

      await writeFile(fakeTmuxPath, buildFakeTmux(tmuxLogPath));
      await chmod(fakeTmuxPath, 0o755);

      const result = runNotifyHookAsWorker(cwd, fakeBinDir, `${teamName}/worker-1`);
      assert.equal(result.status, 0, `notify-hook failed: ${result.stderr || result.stdout}`);

      const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
      assert.match(tmuxLog, /-t %55/, 'should target leader pane when available');
      assert.doesNotMatch(tmuxLog, /-t devsess:0/, 'should not target session when leader pane is available');
    });
  });

  it('does not fire for leader (non-team-worker) context', async () => {
    await withTempWorkingDir(async (cwd) => {
      const stateDir = join(cwd, '.omx', 'state');
      const logsDir = join(cwd, '.omx', 'logs');
      const teamName = 'leader-test';
      const teamDir = join(stateDir, 'team', teamName);
      const workersDir = join(teamDir, 'workers');
      const fakeBinDir = join(cwd, 'fake-bin');
      const fakeTmuxPath = join(fakeBinDir, 'tmux');
      const tmuxLogPath = join(cwd, 'tmux.log');

      await mkdir(logsDir, { recursive: true });
      await mkdir(fakeBinDir, { recursive: true });

      await writeJson(join(teamDir, 'config.json'), {
        name: teamName,
        tmux_session: 'devsess:0',
        leader_pane_id: '%70',
        leader_pane_pid: 12070,
        workers: [
          { name: 'worker-1', index: 1, role: 'executor', assigned_tasks: [] },
        ],
      });

      await writeJson(join(workersDir, 'worker-1', 'status.json'), {
        state: 'idle',
        updated_at: new Date().toISOString(),
      });
      await writeJson(join(workersDir, 'worker-1', 'prev-notify-state.json'), {
        state: 'working',
        updated_at: new Date(Date.now() - 5000).toISOString(),
      });

      await writeFile(fakeTmuxPath, buildFakeTmux(tmuxLogPath));
      await chmod(fakeTmuxPath, 0o755);

      // Run as LEADER (no OMX_TEAM_WORKER env var)
      const payload = {
        cwd,
        type: 'agent-turn-complete',
        'thread-id': 'thread-leader',
        'turn-id': `turn-${Date.now()}`,
        'input-messages': ['leader turn'],
        'last-assistant-message': 'done',
      };
      const result = spawnSync(process.execPath, [NOTIFY_HOOK_SCRIPT.pathname, JSON.stringify(payload)], {
        encoding: 'utf8',
        env: {
          ...process.env,
          PATH: `${fakeBinDir}:${process.env.PATH || ''}`,
          OMX_TEAM_WORKER: '',
          TMUX: '',
          TMUX_PANE: '',
        },
      });
      assert.equal(result.status, 0, `notify-hook failed: ${result.stderr || result.stdout}`);

      if (existsSync(tmuxLogPath)) {
        const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
        assert.doesNotMatch(tmuxLog, /worker-1 idle/, 'leader context should not send per-worker idle notification');
      }
    });
  });

  it('fires on first invocation when no prev state file exists (unknown->idle)', async () => {
    await withTempWorkingDir(async (cwd) => {
      const stateDir = join(cwd, '.omx', 'state');
      const logsDir = join(cwd, '.omx', 'logs');
      const teamName = 'first-run';
      const teamDir = join(stateDir, 'team', teamName);
      const workersDir = join(teamDir, 'workers');
      const fakeBinDir = join(cwd, 'fake-bin');
      const fakeTmuxPath = join(fakeBinDir, 'tmux');
      const tmuxLogPath = join(cwd, 'tmux.log');

      await mkdir(logsDir, { recursive: true });
      await mkdir(fakeBinDir, { recursive: true });

      await writeJson(join(teamDir, 'config.json'), {
        name: teamName,
        tmux_session: 'devsess:0',
        leader_pane_id: '%71',
        leader_pane_pid: 12071,
        workers: [
          { name: 'worker-1', index: 1, role: 'executor', assigned_tasks: [] },
        ],
      });

      // Worker is idle, but NO prev-notify-state.json exists
      await writeJson(join(workersDir, 'worker-1', 'status.json'), {
        state: 'idle',
        updated_at: new Date().toISOString(),
      });

      await writeFile(fakeTmuxPath, buildFakeTmux(tmuxLogPath));
      await chmod(fakeTmuxPath, 0o755);

      const result = runNotifyHookAsWorker(cwd, fakeBinDir, `${teamName}/worker-1`);
      assert.equal(result.status, 0, `notify-hook failed: ${result.stderr || result.stdout}`);

      assert.ok(existsSync(tmuxLogPath), 'tmux should have been called for unknown->idle');
      const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
      assert.match(tmuxLog, /worker-1 idle/, 'should fire on unknown->idle transition');
      assert.match(tmuxLog, /Next: read worker-1's latest message\/output, then assign the next concrete step or mark the task complete/, 'per-worker idle nudge should include a next action');
    });
  });

  it('does not fire when worker status is stale', async () => {
    await withTempWorkingDir(async (cwd) => {
      const stateDir = join(cwd, '.omx', 'state');
      const logsDir = join(cwd, '.omx', 'logs');
      const teamName = 'stale-status';
      const teamDir = join(stateDir, 'team', teamName);
      const workersDir = join(teamDir, 'workers');
      const fakeBinDir = join(cwd, 'fake-bin');
      const fakeTmuxPath = join(fakeBinDir, 'tmux');
      const tmuxLogPath = join(cwd, 'tmux.log');

      await mkdir(logsDir, { recursive: true });
      await mkdir(fakeBinDir, { recursive: true });

      await writeJson(join(teamDir, 'config.json'), {
        name: teamName,
        tmux_session: 'devsess:0',
        workers: [{ name: 'worker-1', index: 1, role: 'executor', assigned_tasks: [] }],
      });

      await writeJson(join(workersDir, 'worker-1', 'status.json'), {
        state: 'idle',
        updated_at: new Date(Date.now() - 10 * 60 * 1000).toISOString(),
      });
      await writeJson(join(workersDir, 'worker-1', 'prev-notify-state.json'), {
        state: 'working',
        updated_at: new Date(Date.now() - 11 * 60 * 1000).toISOString(),
      });
      await writeJson(join(workersDir, 'worker-1', 'heartbeat.json'), {
        pid: 123,
        last_turn_at: new Date().toISOString(),
        turn_count: 1,
        alive: true,
      });

      await writeFile(fakeTmuxPath, buildFakeTmux(tmuxLogPath));
      await chmod(fakeTmuxPath, 0o755);

      const result = runNotifyHookAsWorker(cwd, fakeBinDir, `${teamName}/worker-1`);
      assert.equal(result.status, 0, `notify-hook failed: ${result.stderr || result.stdout}`);

      if (existsSync(tmuxLogPath)) {
        const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
        assert.doesNotMatch(tmuxLog, /worker-1 idle/, 'stale status should suppress worker-idle notification');
      }
    });
  });

  it('existing all-workers-idle hook still fires alongside per-worker', async () => {
    await withTempWorkingDir(async (cwd) => {
      const stateDir = join(cwd, '.omx', 'state');
      const logsDir = join(cwd, '.omx', 'logs');
      const teamName = 'both-hooks';
      const teamDir = join(stateDir, 'team', teamName);
      const workersDir = join(teamDir, 'workers');
      const fakeBinDir = join(cwd, 'fake-bin');
      const fakeTmuxPath = join(fakeBinDir, 'tmux');
      const tmuxLogPath = join(cwd, 'tmux.log');

      await mkdir(logsDir, { recursive: true });
      await mkdir(fakeBinDir, { recursive: true });

      await writeJson(join(teamDir, 'config.json'), {
        name: teamName,
        tmux_session: 'devsess:0',
        leader_pane_id: '%63',
        leader_pane_pid: 12063,
        workers: [
          { name: 'worker-1', index: 1, role: 'executor', assigned_tasks: [] },
        ],
      });

      // Single worker: working->idle transition should fire BOTH hooks
      await writeJson(join(workersDir, 'worker-1', 'status.json'), {
        state: 'idle',
        updated_at: new Date().toISOString(),
      });
      await writeJson(join(workersDir, 'worker-1', 'prev-notify-state.json'), {
        state: 'working',
        updated_at: new Date(Date.now() - 5000).toISOString(),
      });

      await writeFile(fakeTmuxPath, buildFakeTmux(tmuxLogPath));
      await chmod(fakeTmuxPath, 0o755);

      const result = runNotifyHookAsWorker(cwd, fakeBinDir, `${teamName}/worker-1`, {
        OMX_TEAM_ALL_IDLE_COOLDOWN_MS: '500', // re-enable all-idle
      });
      assert.equal(result.status, 0, `notify-hook failed: ${result.stderr || result.stdout}`);

      assert.ok(existsSync(tmuxLogPath), 'tmux should have been called');
      const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
      assert.match(tmuxLog, /worker-1 idle/, 'per-worker idle should fire');
      assert.match(tmuxLog, /Next: read worker-1's latest message\/output, then assign the next concrete step or mark the task complete/, 'per-worker idle nudge should include a next action');
      assert.match(tmuxLog, /All 1 worker idle/, 'all-workers-idle should also fire');
      assert.match(tmuxLog, /Run `omx team status both-hooks` now, read unread worker messages, then assign the next concrete task, reconcile results, or shut the team down/, 'all-workers-idle nudge should tell the agent to execute the runtime status check directly');
      assert.doesNotMatch(tmuxLog, /Next: run omx team status both-hooks, read unread worker messages, then decide whether to assign the next concrete task, reconcile results, or shut the team down/, 'all-workers-idle nudge should not fall back to human-advisory wording');
    });
  });
});
