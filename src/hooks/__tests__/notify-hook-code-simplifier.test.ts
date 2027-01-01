import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmod, mkdtemp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildTmuxSessionName } from '../../cli/index.js';
import { defaultProcessInspectionProvider } from '../session.js';

const NOTIFY_HOOK_SCRIPT = new URL('../../../dist/scripts/notify-hook.js', import.meta.url);
const INHERITED_OMX_ENV_KEYS = [
  'OMX_ROOT',
  'OMX_STATE_ROOT',
  'OMX_SESSION_ID',
  'OMX_SOURCE_CWD',
  'OMX_STARTUP_CWD',
  'OMX_ENTRY_PATH',
] as const;

async function withTempWorkingDir(run: (cwd: string) => Promise<void>): Promise<void> {
  const cwd = await mkdtemp(join(tmpdir(), 'omx-code-simplifier-notify-'));
  try {
    await run(cwd);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

async function writeJson(path: string, value: unknown): Promise<void> {
  await writeFile(path, JSON.stringify(value, null, 2));
}

function fixtureProcessIdentity(pid: number) {
  const observation = defaultProcessInspectionProvider.observeProcess(pid, process.platform);
  assert.equal(observation.kind, 'identity', `expected process identity observation for pid ${pid}`);
  assert.equal(observation.identity.platform, process.platform, `expected ${process.platform} process identity for pid ${pid}`);
  return observation.identity;
}

function buildFakeTmux(tmuxLogPath: string): string {
  return `#!/usr/bin/env bash
set -eu
echo "$@" >> "${tmuxLogPath}"
cmd="\$1"
shift || true
if [[ "\$cmd" == "capture-pane" ]]; then
  if [[ -n "\${OMX_TEST_CAPTURE_FILE:-}" && -f "\${OMX_TEST_CAPTURE_FILE}" ]]; then
    cat "\${OMX_TEST_CAPTURE_FILE}"
  fi
  exit 0
fi
if [[ "\$cmd" == "set-buffer" ]]; then
  printf '%s' "\${@: -1}" > "${tmuxLogPath}.buffer"
  exit 0
fi
if [[ "\$cmd" == "show-buffer" ]]; then
  if [[ -f "${tmuxLogPath}.buffer" ]]; then cat "${tmuxLogPath}.buffer"; fi
  exit 0
fi
if [[ "\$cmd" == "paste-buffer" ]]; then
  target=""
  while [[ "\$#" -gt 0 ]]; do
    case "\$1" in
      -t) target="\$2"; shift 2 ;;
      *) shift ;;
    esac
  done
  if [[ -f "${tmuxLogPath}.buffer" ]]; then
    echo "send-keys -t \${target} -l $(cat "${tmuxLogPath}.buffer")" >> "${tmuxLogPath}"
  fi
  exit 0
fi
if [[ "\$cmd" == "delete-buffer" ]]; then
  rm -f "${tmuxLogPath}.buffer"
  exit 0
fi
if [[ "\$cmd" == "send-keys" ]]; then
  exit 0
fi
if [[ "\$cmd" == "show-option" ]]; then
  option="\${@: -1}"
  case "\$option" in
    @omx_team_pane_owner_id) echo "\${OMX_TEST_TMUX_OWNER:-}" ;;
    @omx_pane_instance_id) echo "\${OMX_TEST_TMUX_PANE_INSTANCE_ID:-}" ;;
    @omx_instance_id) echo "\${OMX_TEST_TMUX_INSTANCE_ID:-}" ;;
  esac
  exit 0
fi
if [[ "\$cmd" == "display-message" ]]; then
  target=""
  format=""
  while [[ "\$#" -gt 0 ]]; do
    case "\$1" in
      -p) shift ;;
      -t) target="\$2"; shift 2 ;;
      *) format="\$1"; shift ;;
    esac
  done
  if [[ "\$format" == "#{pane_in_mode}" ]]; then
    echo "0"
    exit 0
  fi
  if [[ "\$format" == "#{pane_current_command}" && "\$target" == "%99" ]]; then
    echo "node"
    exit 0
  fi
  if [[ "\$format" == "#{pane_start_command}" && "\$target" == "%99" ]]; then
    echo "codex --model gpt-5"
    exit 0
  fi
  if [[ "\$format" == "#S" ]]; then
    echo "\${OMX_TEST_TMUX_SESSION_NAME:-devsess}"
    exit 0
  fi
  exit 0
fi
if [[ "\$cmd" == "list-panes" ]]; then
  target=""
  while [[ "\$#" -gt 0 ]]; do
    case "\$1" in
      -t) target="\$2"; shift 2 ;;
      *) shift ;;
    esac
  done
  if [[ -n "\$target" && "\$target" == "\${OMX_TEST_TMUX_SESSION_NAME:-devsess}" ]]; then
    printf '%%99\t1\tnode\tcodex --model gpt-5\n'
    exit 0
  fi
  printf '%%99\t0\t%s\n%%100\t0\t10000\n' "\${OMX_TEST_TMUX_PANE_PID:-9999}"
  exit 0
fi
exit 0
`;
}

function runNotifyHook(
  cwd: string,
  fakeBinDir: string,
  codexHome: string,
  homeDir: string,
): ReturnType<typeof spawnSync> {
  const stateDir = join(cwd, '.omx', 'state');
  const sessionPath = join(stateDir, 'session.json');
  writeFileSync(sessionPath, JSON.stringify({
    session_id: 'sess-managed',
    native_session_id: 'thread-test',
    started_at: new Date().toISOString(),
    cwd,
    pid: process.pid,
    platform: process.platform,
    identity_schema_version: 2,
    process_identity: fixtureProcessIdentity(process.pid),
  }, null, 2));
  mkdirSync(join(codexHome, 'sessions'), { recursive: true });
  writeFileSync(
    join(codexHome, 'sessions', 'rollout-thread-test.jsonl'),
    `${JSON.stringify({ type: 'session_meta', payload: { id: 'thread-test', session_id: 'thread-test', cwd, source: 'cli' } })}\n`,
  );
  const payload = {
    cwd,
    type: 'agent-turn-complete',
    'thread-id': 'thread-test',
    'turn-id': `turn-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`,
    'session-id': 'sess-managed',
    'input-messages': ['test'],
    'last-assistant-message': 'done',
  };
  return spawnSync(process.execPath, [NOTIFY_HOOK_SCRIPT.pathname, JSON.stringify(payload)], {
    encoding: 'utf8',
    timeout: 15_000,
    env: {
      ...process.env,
      HOME: homeDir,
      PATH: `${fakeBinDir}:${process.env.PATH || ''}`,
      CODEX_HOME: codexHome,
      ...Object.fromEntries(INHERITED_OMX_ENV_KEYS.map((key) => [key, ''])),
      OMX_SESSION_ID: 'sess-managed',
      OMX_TEST_TMUX_SESSION_NAME: buildTmuxSessionName(cwd, 'sess-managed'),
      TMUX_PANE: '%99',
      TMUX: '1',
      OMX_TEST_CAPTURE_FILE: join(cwd, 'capture.txt'),
      OMX_TEAM_INTERNAL_WORKER: '',
      OMX_TEAM_WORKER: '',
      OMX_TEAM_LEADER_NUDGE_MS: '9999999',
      OMX_TEAM_LEADER_STALE_MS: '9999999',
    },
  });
}

describe('notify-hook code simplifier composer guard', () => {
  it('skips a busy managed pane instead of pasting and submitting the simplifier prompt', async () => {
    await withTempWorkingDir(async (cwd) => {
      const omxDir = join(cwd, '.omx');
      const stateDir = join(omxDir, 'state');
      const logsDir = join(omxDir, 'logs');
      const codexHome = join(cwd, 'codex-home');
      const homeDir = join(cwd, 'home');
      const fakeBinDir = join(cwd, 'fake-bin');
      const tmuxLogPath = join(cwd, 'tmux.log');
      const captureFile = join(cwd, 'capture.txt');

      await mkdir(logsDir, { recursive: true });
      await mkdir(stateDir, { recursive: true });
      await mkdir(join(homeDir, '.omx'), { recursive: true });
      await mkdir(codexHome, { recursive: true });
      await mkdir(fakeBinDir, { recursive: true });
      spawnSync('git', ['init', '-q'], { cwd });
      await writeFile(join(cwd, 'changed.ts'), 'export const value = 1;\n');
      await writeJson(join(homeDir, '.omx', 'config.json'), {
        codeSimplifier: { enabled: true },
      });
      await writeJson(join(codexHome, '.omx-config.json'), {
        autoNudge: { enabled: false },
      });
      await writeFile(captureFile, 'OpenAI Codex\n• Working… (esc to interrupt)\n›\n');
      await writeFile(join(fakeBinDir, 'tmux'), buildFakeTmux(tmuxLogPath));
      await chmod(join(fakeBinDir, 'tmux'), 0o755);

      const result = runNotifyHook(cwd, fakeBinDir, codexHome, homeDir);
      assert.equal(result.status, 0, `hook failed: ${result.stderr || result.stdout}`);

      const tmuxLog = existsSync(tmuxLogPath) ? await readFile(tmuxLogPath, 'utf-8') : '';
      assert.doesNotMatch(tmuxLog, /paste-buffer -t %99/, 'busy pane must not receive the simplifier prompt');
      assert.doesNotMatch(tmuxLog, /send-keys -t %99 Enter/, 'busy pane must not receive simplifier submit keys');
      assert.doesNotMatch(tmuxLog, /send-keys -t %99 -l/, 'busy pane must not receive typed simplifier text');

      const logFiles = (await readdir(logsDir)).filter((file) => file.startsWith('tmux-hook-') && file.endsWith('.jsonl'));
      const logLines = (await Promise.all(logFiles.map((file) => readFile(join(logsDir, file), 'utf-8')))).join('');
      assert.match(logLines, /"type":"code_simplifier_skipped"/);
      assert.match(logLines, /"reason":"pane_has_active_task"/);
      assert.doesNotMatch(logLines, /"type":"code_simplifier_triggered"/);
    });
  });
});
