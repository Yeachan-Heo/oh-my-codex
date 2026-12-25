import assert from 'node:assert/strict';
import { chmod, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { it } from 'node:test';
import { maybeNudgeLeaderForAllowedWorkerStop } from '../team-worker-stop.js';

function buildFakeTmux(tmuxLogPath: string, captureText: string): string {
  const escapedCapture = `'${captureText.replace(/'/g, `'\"'\"'`)}'`;
  return `#!/usr/bin/env bash
set -eu
echo "$@" >> "${tmuxLogPath}"
cmd="$1"
shift || true
if [[ "$cmd" == "show-option" && "\${@: -1}" == "@omx_team_pane_owner_id" ]]; then
  printf '%s\\n' 'team:test'
  exit 0
fi
if [[ "$cmd" == "display-message" ]]; then
  fmt=""
  while [[ "$#" -gt 0 ]]; do
    case "$1" in
      -p) ;;
      -t) shift ;;
      *) fmt="$1" ;;
    esac
    shift || true
  done
  case "$fmt" in
    "#{pane_in_mode}") echo "0" ;;
    "#{pane_id}") echo "%42" ;;
    "#{pane_current_path}") pwd ;;
    "#{pane_start_command}") echo "codex" ;;
    "#{pane_current_command}") echo "codex" ;;
    "#S") echo "omx-team-worker-stop" ;;
    *) ;;
  esac
  exit 0
fi
if [[ "$cmd" == "list-panes" ]]; then
  printf '%%10\\t0\\t12310\\n%%42\\t0\\t12345\\n'
  exit 0
fi
if [[ "$cmd" == "capture-pane" ]]; then
  printf '%s\\n' ${escapedCapture}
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
exit 0
`;
}

async function runWorkerStopNudge(captureText: string) {
  const root = await mkdtemp(join(tmpdir(), 'omx-worker-stop-queue-first-'));
  const previousPath = process.env.PATH;
  try {
    const stateDir = join(root, '.omx', 'state');
    const logsDir = join(root, '.omx', 'logs');
    const teamName = 'worker-stop-queue-first';
    const teamDir = join(stateDir, 'team', teamName);
    const fakeBinDir = join(root, 'fake-bin');
    const tmuxLogPath = join(root, 'tmux.log');
    await mkdir(fakeBinDir, { recursive: true });
    await writeFile(join(fakeBinDir, 'tmux'), buildFakeTmux(tmuxLogPath, captureText));
    await chmod(join(fakeBinDir, 'tmux'), 0o755);
    await mkdir(teamDir, { recursive: true });
    await writeFile(join(teamDir, 'manifest.v2.json'), JSON.stringify({
      name: teamName,
      tmux_session: 'omx-team-worker-stop',
      leader_pane_id: '%42',
      leader_pane_pid: 12345,
      tmux_pane_owner_id: 'team:test',
      workers: [{ name: 'worker-1', index: 1, pane_id: '%10', pid: 12310 }],
    }, null, 2));
    process.env.PATH = `${fakeBinDir}:${previousPath || ''}`;

    const result = await maybeNudgeLeaderForAllowedWorkerStop({
      stateDir,
      logsDir,
      workerContext: { teamName, workerName: 'worker-1' },
    });
    const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
    const nudgeState = JSON.parse(await readFile(join(teamDir, 'worker-stop-nudge.json'), 'utf-8'));
    return { result, tmuxLog, nudgeState };
  } finally {
    if (previousPath === undefined) delete process.env.PATH;
    else process.env.PATH = previousPath;
    await rm(root, { recursive: true, force: true });
  }
}

it('queues a busy leader worker-stop nudge with Tab and exactly one Enter', async () => {
  const { result, tmuxLog, nudgeState } = await runWorkerStopNudge('• Working… (esc to interrupt)');

  assert.equal(result.result, 'queued');
  assert.equal(nudgeState.delivery, 'queued');
  assert.match(tmuxLog, /send-keys -t %42 -l \[omx:team-notice-ledger:[a-f0-9]{24}\] Review current Team notices\./);
  const tabIndex = tmuxLog.indexOf('send-keys -t %42 Tab');
  const enterMatches = tmuxLog.match(/^send-keys -t %42 Enter$/gm) || [];
  assert.ok(tabIndex >= 0, `busy worker-stop nudge must queue with Tab:\n${tmuxLog}`);
  assert.equal(enterMatches.length, 1, `queue-first nudge must send exactly one Enter:\n${tmuxLog}`);
  const enterIndex = tmuxLog.indexOf('send-keys -t %42 Enter');
  assert.ok(enterIndex > tabIndex, `Tab must precede Enter:\n${tmuxLog}`);
});

it('keeps direct two-Enter submit for an idle leader worker-stop nudge', async () => {
  const { result, tmuxLog, nudgeState } = await runWorkerStopNudge('› ready');

  assert.equal(result.result, 'sent');
  assert.equal(nudgeState.delivery, 'sent');
  assert.doesNotMatch(tmuxLog, /send-keys -t %42 Tab/);
  const enterMatches = tmuxLog.match(/^send-keys -t %42 Enter$/gm) || [];
  assert.equal(enterMatches.length, 2, `idle nudge must keep two Enter submits:\n${tmuxLog}`);
});
