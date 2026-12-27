import { describe, it, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { HUD_RESIZE_RECONCILE_DELAY_SECONDS, HUD_TMUX_HEIGHT_LINES } from '../../hud/constants.js';
import { readHudPaneOwner } from '../../hud/tmux.js';
import { DETACHED_LAUNCH_CONTROL_PLANE_KEYS, DETACHED_TMUX_HISTORY_LIMIT, buildMadmaxDetachedLaunchContextKey } from '../index.js';
import {
  closeLaunchSessionBindingOnce,
  establishLaunchSessionBinding,
  finalizeBoundOnce,
  writeSessionStart,
  type LaunchSessionBinding,
} from '../../hooks/session.js';
import { assertCleanLeaderWorkspaceForWorkerWorktrees } from '../../team/worktree.js';
import { buildPtyScriptCommand, isRealScriptAvailable, isRealTmuxAvailable, withTempTmuxSession } from '../../team/__tests__/tmux-test-fixture.js';

const CLI_SPAWN_TIMEOUT_MS = 60_000;
const DARWIN_PTY_FINALIZATION_POLL_LIMIT = 600;
function buildRunOmxEnv(envOverrides: Record<string, string>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const key of Object.keys(env)) {
    if (
      key.startsWith('OMX_') ||
      key.startsWith('CODEX_') ||
      key === 'TMUX' ||
      key === 'TMUX_PANE' ||
      key === 'NODE_OPTIONS' ||
      key === 'NODE_TEST_CONTEXT'
    ) {
      delete env[key];
    }
  }
  return {
    ...env,
    ...envOverrides,
  };
}

function runOmx(
  cwd: string,
  argv: string[],
  envOverrides: Record<string, string> = {},
): { status: number | null; stdout: string; stderr: string; error: string } {
  const testDir = dirname(fileURLToPath(import.meta.url));
  const repoRoot = join(testDir, '..', '..', '..');
  const omxBin = join(repoRoot, 'dist', 'cli', 'omx.js');
  const result = spawnSync(process.execPath, [omxBin, ...argv], {
    cwd,
    encoding: 'utf-8',
    timeout: CLI_SPAWN_TIMEOUT_MS,
    killSignal: 'SIGKILL',
    env: buildRunOmxEnv(envOverrides),
  });
  return {
    status: result.status,
    stdout: result.stdout || '',
    stderr: result.stderr || '',
    error: result.error?.message || '',
  };
}


function normalizeDarwinTmpPath(value: string): string {
  return process.platform === 'darwin' ? value.replaceAll('/private/var/', '/var/') : value;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function shouldSkipForSpawnPermissions(_err: string): false {
  // These integration fixtures are contractual: EPERM/EACCES is a failure,
  // not a pass. Node's test runner has no portable dynamic skip here.
  return false;
}

async function createGitRepo(wd: string): Promise<string> {
  const repo = join(wd, 'repo');
  await mkdir(repo, { recursive: true });
  execFileSync('git', ['init'], { cwd: repo, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repo, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: repo, stdio: 'ignore' });
  await writeFile(join(repo, 'README.md'), 'fixture\n');
  execFileSync('git', ['add', 'README.md'], { cwd: repo, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', 'init'], { cwd: repo, stdio: 'ignore' });
  return repo;
}

async function writeExecutable(path: string, content: string): Promise<void> {
  await writeFile(path, content);
  await chmod(path, 0o755);
}

// The owned watcher installs its own hooks and probes panes on every tick.
// Hold only that process while measuring the launcher's stored hook in isolation.
async function gateHudWatcher(bin: string): Promise<void> {
  await writeExecutable(join(bin, 'node'), `#!/bin/sh
if [ "$2" = hud ] && [ "$3" = --watch ]; then
  printf '%s:%s\\n' "$OMX_TMUX_HUD_OWNER" "$OMX_TMUX_HUD_LEADER_PANE" > "$0.owner"
  while [ ! -f "$0.release" ]; do sleep 0.1; done
fi
exec "${process.execPath}" "$@"
`);
}
async function wrapFakeTmuxWithDetachedLeader(fakeTmuxPath: string): Promise<void> {
  const implementationPath = `${fakeTmuxPath}.impl`;
  await rename(fakeTmuxPath, implementationPath);
  await writeExecutable(fakeTmuxPath, `#!/bin/sh
if [ "$1" = "display-message" ] && [ "$2" = "-p" ] && [ "$3" = "-t" ] && case "$5" in *'#{session_created}'*'#{window_id}'*'#{pane_pid}'*) true;; *) false;; esac; then
  session=$(cat "$0.detached-session-name" 2>/dev/null || printf omx-test)
  leader_pid=$(cat "$0.detached-leader-pid" 2>/dev/null || printf 123)
  printf '%s\t$1\t1\t0\t@1\t%s\t%s\n' "$session" "$4" "$leader_pid"
  exit 0
fi
if [ "$1" = "set-option" ] && [ "$2" = "-t" ] && [ "$4" = "@omx_instance_id" ]; then
  printf '%s' "$5" > "$0.detached-owner-id"
fi
if [ "$1" = "display-message" ] && [ "$2" = "-p" ] && [ "$3" = "-t" ] && case "$5" in *'#{pane_dead}'*'#{@omx_instance_id}'*) true;; *) false;; esac; then
  session=$(cat "$0.detached-session-name" 2>/dev/null || printf omx-test)
  leader_pid=$(cat "$0.detached-leader-pid" 2>/dev/null || printf 123)
  pane=$(cat "$0.detached-leader-pane" 2>/dev/null || printf '%%12')
  if [ "\${OMX_TEST_DETACHED_OWNER_VISIBILITY_RACE:-}" = 'persistent' ]; then owner='foreign-owner'; else owner=$(cat "$0.detached-owner-id" 2>/dev/null || printf ''); fi
  printf '0\t%s\t%s\t%s\t$1\t1\t@1\t%s\n' "$pane" "$leader_pid" "$session" "$owner"
  exit 0
fi
if [ "$1" = "list-panes" ] && case "$*" in *'#{session_created}'*'#{@omx_instance_id}'*) true;; *) false;; esac; then
  ${JSON.stringify(implementationPath)} "$@" >/dev/null 2>&1 || true
  session=$(cat "$0.detached-session-name" 2>/dev/null || printf omx-test)
  owner=$(cat "$0.detached-owner-id" 2>/dev/null || printf '')
  leader_pid=$(cat "$0.detached-leader-pid" 2>/dev/null || printf 123)
  pane=$(cat "$0.detached-leader-pane" 2>/dev/null || printf '%%12')
  printf '%s\t0\t%s\t%s\t$1\t1\t%s\n' "$pane" "$leader_pid" "$session" "$owner"
  exit 0
fi
if [ "$1" = "if-shell" ] && [ "$2" = "-F" ] && [ "$3" = "-t" ]; then
  if [ -f "$0.detached-recycled" ] && [ "$4" = "%99" ]; then ${JSON.stringify(implementationPath)} __nested_hud_guard_denied__ %99 999 '$2' @2; exit 0; fi
  ${JSON.stringify(implementationPath)} "$@" >/dev/null 2>&1 || true
  success="$6"
  receipt=$(printf '%s' "$success" | sed -n 's/.*\\(omx_detached_[A-Za-z0-9-]*\\).*/\\1/p')
  case "\${OMX_TEST_DETACHED_RECYCLE:-}" in
    split) case "$success" in *split-window*) exit 0;; esac ;;
    finalization) case "$*" in
      *split-window*) : > "$0.detached-split-seen" ;;
      *"if-shell -F -t '%99'"*) if [ -f "$0.detached-split-seen" ]; then
        ${JSON.stringify(implementationPath)} __recycled__ %99 999 '$2' @2
        : > "$0.detached-recycled"
        eval "set -- $success"
        "$0" "$@" >/dev/null
      fi ;;
    esac ;;
  esac
  [ -n "$receipt" ] || exit 1
  case "$success" in
    *split-window*) printf '%%99\t456\t$1\t$2\t1\t@1\t%s\n' "$receipt" ;;
    *) printf '%s\n' "$receipt" ;;
  esac
  exit 0
fi
if [ "$1" = "list-panes" ] && case "$*" in *'#{pane_id}'*'#{pane_dead}'*'#{pane_pid}'*) true;; *) false;; esac; then
  leader_pid=$(cat "$0.detached-leader-pid" 2>/dev/null || printf '')
  [ -n "$leader_pid" ] || exit 1
  pane=$(cat "$0.detached-leader-pane" 2>/dev/null || printf '%%12')
  printf '%s\t0\t%s\n' "$pane" "$leader_pid"
  exit 0
fi
output=$(${JSON.stringify(implementationPath)} "$@")
status=$?
printf '%s' "$output"
if [ -n "$output" ]; then printf '\n'; fi
if [ "$status" -eq 0 ] && [ "$1" = "new-session" ]; then
  previous=''
  for arg in "$@"; do
    if [ "$previous" = '-s' ]; then printf '%s' "$arg" > $0.detached-session-name; break; fi
    previous="$arg"
  done
  for last_arg do :; done
  pane=$(printf '%s' "$output" | sed -n '1p')
  TMUX=/tmp/omx-test-tmux,1,0 TMUX_PANE="$pane" nohup /bin/sh -c 'eval "exec $1"' sh "$last_arg" </dev/null >"$0.detached-leader.log" 2>&1 &
  leader_pid=$!
  printf '%s' "$leader_pid" > "$0.detached-leader-pid"
  printf '%s' "$pane" > "$0.detached-leader-pane"
  (while kill -0 "$leader_pid" 2>/dev/null; do sleep 0.02; done; printf done > ${JSON.stringify(`${fakeTmuxPath}.leader-done`)}) </dev/null >/dev/null 2>&1 &
fi
exit "$status"
`);
}

async function createLaunchFixture(
  wd: string,
  tmuxScript: (tmuxLogPath: string) => string,
): Promise<{ env: Record<string, string>; tmuxLogPath: string; leaderDonePath: string }> {
  const home = join(wd, 'home');
  const fakeBin = join(wd, 'bin');
  const tmuxLogPath = join(wd, 'tmux.log');
  const leaderDonePath = join(wd, 'leader-done');

  await mkdir(home, { recursive: true });
  await mkdir(fakeBin, { recursive: true });
  await writeExecutable(
    join(fakeBin, 'codex'),
    '#!/bin/sh\nprintf \'fake-codex:%s\\n\' "$*"\nsleep 1\n',
  );
  await writeExecutable(join(fakeBin, 'ps'), '#!/bin/sh\nexit 0\n');
  const tmuxImpl = join(fakeBin, 'tmux-impl');
  await writeExecutable(tmuxImpl, tmuxScript(tmuxLogPath));
  await writeExecutable(join(fakeBin, 'tmux'), `#!/bin/sh
if [ "$1" = "display-message" ] && [ "$2" = "-p" ] && [ "$3" = "-t" ] && case "$5" in *'#{session_created}'*'#{window_id}'*'#{pane_pid}'*) true;; *) false;; esac; then
  session=$(cat "$0.detached-session-name" 2>/dev/null || printf omx-test)
  leader_pid=$(cat "$0.detached-leader-pid" 2>/dev/null || printf 123)
  printf '%s\t$1\t1\t0\t@1\t%s\t%s\n' "$session" "$4" "$leader_pid"
  exit 0
fi
if [ "$1" = "set-option" ] && [ "$2" = "-t" ] && [ "$4" = "@omx_instance_id" ]; then
  printf '%s' "$5" > "$0.detached-owner-id"
fi
if [ "$1" = "display-message" ] && [ "$2" = "-p" ] && [ "$3" = "-t" ] && case "$5" in *'#{pane_dead}'*'#{@omx_instance_id}'*) true;; *) false;; esac; then
  session=$(cat "$0.detached-session-name" 2>/dev/null || printf omx-test)
  leader_pid=$(cat "$0.detached-leader-pid" 2>/dev/null || printf 123)
  pane=$(cat "$0.detached-leader-pane" 2>/dev/null || printf '%%12')
  if [ "\${OMX_TEST_DETACHED_OWNER_VISIBILITY_RACE:-}" = 'persistent' ]; then owner='foreign-owner'; else owner=$(cat "$0.detached-owner-id" 2>/dev/null || printf ''); fi
  printf '0\t%s\t%s\t%s\t$1\t1\t@1\t%s\n' "$pane" "$leader_pid" "$session" "$owner"
  exit 0
fi
if [ "$1" = "list-panes" ] && case "$*" in *'#{session_created}'*'#{@omx_instance_id}'*) true;; *) false;; esac; then
  ${JSON.stringify(tmuxImpl)} "$@" >/dev/null 2>&1 || true
  session=$(cat "$0.detached-session-name" 2>/dev/null || printf omx-test)
  owner=$(cat "$0.detached-owner-id" 2>/dev/null || printf '')
  leader_pid=$(cat "$0.detached-leader-pid" 2>/dev/null || printf 123)
  pane=$(cat "$0.detached-leader-pane" 2>/dev/null || printf '%%12')
  printf '%s\t0\t%s\t%s\t$1\t1\t%s\n' "$pane" "$leader_pid" "$session" "$owner"
  exit 0
fi
if [ "$1" = "list-panes" ] && case "$*" in *'#{pane_id}'*'#{pane_dead}'*'#{pane_pid}'*) true;; *) false;; esac; then
  leader_pid=$(cat "$0.detached-leader-pid" 2>/dev/null || printf '')
  [ -n "$leader_pid" ] || exit 1
  pane=$(cat "$0.detached-leader-pane" 2>/dev/null || printf '%%12')
  printf '%s\t0\t%s\n' "$pane" "$leader_pid"
  exit 0
fi
if [ "$1" = "if-shell" ] && [ "$2" = "-F" ] && [ "$3" = "-t" ]; then
  if [ -f "$0.detached-recycled" ] && [ "$4" = "%99" ]; then ${JSON.stringify(tmuxImpl)} __nested_hud_guard_denied__ %99 999 '$2' @2; exit 0; fi
  ${JSON.stringify(tmuxImpl)} "$@" >/dev/null 2>&1 || true
  success="$6"
  receipt=$(printf '%s' "$success" | sed -n 's/.*\\(omx_detached_[A-Za-z0-9-]*\\).*/\\1/p')
  if [ -n "\${OMX_TEST_DETACHED_OWNER_VISIBILITY_RACE:-}" ] && case "$success" in *"@omx_instance_id"*) true;; *) false;; esac; then
    owner=$(printf '%s' "$success" | sed -n "s/.*@omx_instance_id '\\([^']*\\)'.*/\\1/p")
    [ -n "$owner" ] && printf '%s' "$owner" > "$0.detached-owner-id"
    if [ "\${OMX_TEST_DETACHED_OWNER_VISIBILITY_RACE:-}" = 'persistent' ]; then printf foreign-owner > "$0.detached-owner-id"; fi
  fi
  if [ -n "\${OMX_TEST_DETACHED_OWNER_VISIBILITY_RACE:-}" ] && case "$5" in *'@omx_instance_id,'*) true;; *) false;; esac; then
    expected_owner=$(printf '%s' "$5" | sed -n 's/.*@omx_instance_id,\\([^}]*\\).*/\\1/p')
    expected_session=$(printf '%s' "$5" | sed -n 's/.*session_name,\\([^}]*\\).*/\\1/p')
    owner=$(cat "$0.detached-owner-id" 2>/dev/null || printf '')
    session=$(cat "$0.detached-session-name" 2>/dev/null || printf '')
    [ "$owner" = "$expected_owner" ] && [ "$session" = "$expected_session" ] || exit 0
  fi
  if [ "\${OMX_TEST_DETACHED_OWNER_VISIBILITY_RACE:-}" = 'once' ] && [ ! -f "$0.detached-owner-visibility-race" ]; then
    case "$success" in
      *"set-option"*"history-limit"*) : > "$0.detached-owner-visibility-race"; exit 0 ;;
    esac
  fi
  if [ "\${OMX_TEST_DETACHED_OWNER_VISIBILITY_RACE:-}" = 'persistent' ] && case "$5" in *'@omx_instance_id'*) true;; *) false;; esac; then
    exit 0
  fi
  case "\${OMX_TEST_DETACHED_RECYCLE:-}" in
    split) case "$success" in *split-window*) exit 0;; esac ;;
    finalization) case "$*" in
      *split-window*) : > "$0.detached-split-seen" ;;
      *"if-shell -F -t '%99'"*) if [ -f "$0.detached-split-seen" ]; then
        ${JSON.stringify(tmuxImpl)} __recycled__ %99 999 '$2' @2
        : > "$0.detached-recycled"
        eval "set -- $success"
        "$0" "$@" >/dev/null
      fi ;;
    esac ;;
  esac
  [ -n "$receipt" ] || exit 1
  case "$success" in
    *split-window*) printf '%%99\t456\t$1\t$2\t1\t@1\t%s\n' "$receipt" ;;
    *) printf '%s\n' "$receipt" ;;
  esac
  exit 0
fi
output=$(${JSON.stringify(tmuxImpl)} "$@")
status=$?
printf '%s' "$output"
if [ "$status" -eq 0 ] && [ "$1" = "new-session" ]; then
  previous=''
  for arg in "$@"; do
    if [ "$previous" = '-s' ]; then printf '%s' "$arg" > $0.detached-session-name; break; fi
    previous="$arg"
  done
  for last_arg do :; done
  previous=''
  for arg in "$@"; do
    if [ "$previous" = '-e' ]; then export "$arg"; fi
    previous="$arg"
  done
  pane=$(printf '%s' "$output" | sed -n '1p')
  TMUX=/tmp/omx-test-tmux,1,0 TMUX_PANE="$pane" nohup /bin/sh -c 'eval "exec $1"' sh "$last_arg" </dev/null >"$0.detached-leader.log" 2>&1 &
  leader_pid=$!
  printf '%s' "$leader_pid" > "$0.detached-leader-pid"
  printf '%s' "$pane" > "$0.detached-leader-pane"
  (while kill -0 "$leader_pid" 2>/dev/null; do sleep 0.02; done; printf done > ${JSON.stringify(join(wd, 'leader-done'))}) </dev/null >/dev/null 2>&1 &
fi
exit "$status"
`);

  return {
    tmuxLogPath,
    leaderDonePath,
    env: {
      HOME: home,
      PATH: `${fakeBin}:/usr/bin:/bin`,
      OMX_AUTO_UPDATE: '0',
      OMX_NOTIFY_FALLBACK: '0',
      OMX_HOOK_DERIVED_SIGNALS: '0',
      OMX_ROOT: '',
      OMX_STATE_ROOT: '',
      OMXBOX_ACTIVE: '',
      OMX_SOURCE_CWD: '',
      OMX_MADMAX_DETACHED_CONTEXT: '',
    },
  };
}

function startHeldOmx(
  cwd: string,
  envOverrides: Record<string, string>,
): ReturnType<typeof spawn> {
  const testDir = dirname(fileURLToPath(import.meta.url));
  const repoRoot = join(testDir, '..', '..', '..');
  return spawn(process.execPath, [join(repoRoot, 'dist', 'cli', 'omx.js'), '--direct', '--version'], {
    cwd,
    env: buildRunOmxEnv(envOverrides),
    stdio: 'inherit',
  });
}

async function waitForPath(path: string, expectedLines: number = 1, timeoutMs: number = 6_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (existsSync(path)) {
      const contents = await readFile(path, 'utf-8').catch(() => '');
      if (contents.trim().split('\n').filter(Boolean).length >= expectedLines) return;
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`timed out waiting for ${path}`);
}

function parseShimTmuxArgv(contents: string): string[][] {
  return contents
    .split('tmux argv:\n')
    .slice(1)
    // A later header proves an earlier segment was interrupted by an
    // interleaving write; only an unfinished final segment is incomplete.
    .filter((record, index, records) => index < records.length - 1 || record.includes('\nend tmux argv\n'))
    .map((record) => record.split('\nend tmux argv')[0]!.split('\n').filter(Boolean));
}

// The detached HUD pane runs its own `omx hud --watch` loop, which probes
// attach state with `display-message ... #{session_attached}` roughly once per
// second through the fixture tmux shim. That heartbeat is intentional attach
// detection independent of the launch/ownership machinery under test, so
// quiescence comparisons must ignore it; otherwise a 1s poll can land inside
// a 250ms quiet window and spuriously fail the launch/ownership assertion.
function normalizeShimLogForQuiescence(contents: string): string {
  return parseShimTmuxArgv(contents)
    .filter((argv) => !(argv[0] === 'display-message' && argv.includes('#{session_attached}')))
    .map((argv) => `tmux argv:\n${argv.join('\n')}\nend tmux argv\n`)
    .join('');
}

async function assertShimLogQuiescent(path: string, quietPeriodMs: number, message: string): Promise<void> {
  const before = await readFile(path, 'utf-8').catch(() => '');
  await new Promise((resolve) => setTimeout(resolve, quietPeriodMs));
  assert.equal(
    normalizeShimLogForQuiescence(await readFile(path, 'utf-8').catch(() => '')),
    normalizeShimLogForQuiescence(before),
    message,
  );
}

async function waitForServerLogSubstring(
  readServerLog: () => Promise<string>,
  offset: number,
  needle: string,
  timeoutMs = 3_000,
  intervalMs = 25,
): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  let lastWindow = '';
  while (Date.now() <= deadline) {
    const log = await readServerLog();
    lastWindow = log.slice(offset);
    if (lastWindow.includes(needle)) return lastWindow;
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  throw new Error(
    `timed out after ${timeoutMs}ms waiting for ${JSON.stringify(needle)} in private tmux server log; tail=${JSON.stringify(lastWindow.slice(-2_000))}`,
  );
}

async function stopHeldOmx(child: ReturnType<typeof spawn>, releasePath: string): Promise<void> {
  await rm(releasePath, { force: true });
  await new Promise<void>((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', () => resolve());
  });
}

async function createHeldCodexFixture(wd: string): Promise<{
  env: Record<string, string>;
  releasePath: string;
  rootsPath: string;
}> {
  const home = join(wd, 'home');
  const fakeBin = join(wd, 'bin');
  const releasePath = join(wd, 'hold');
  const rootsPath = join(wd, 'roots.log');
  await mkdir(home, { recursive: true });
  await mkdir(fakeBin, { recursive: true });
  await writeFile(releasePath, 'hold\n');
  await writeExecutable(
    join(fakeBin, 'codex'),
    `#!/bin/sh
printf '%s\\n' "$OMX_ROOT" >> "${rootsPath}"
while [ -f "${releasePath}" ]; do sleep 1; done
`,
  );
  await writeExecutable(join(fakeBin, 'ps'), '#!/bin/sh\nexit 0\n');
  return {
    releasePath,
    rootsPath,
    env: {
      HOME: home,
      PATH: `${fakeBin}:/usr/bin:/bin`,
      OMX_AUTO_UPDATE: '0',
      OMX_NOTIFY_FALLBACK: '0',
      OMX_HOOK_DERIVED_SIGNALS: '0',
      OMX_ROOT: '',
      OMX_STATE_ROOT: '',
      TMUX: '',
      TMUX_PANE: '',
    },
  };
}

function skipUnlessPrivateRealTmux(t: TestContext): boolean {
  if (isRealTmuxAvailable()) return true;
  assert.equal(process.env.CI, undefined, 'CI must provide tmux for the private-server detached launch regression');
  t.skip('tmux is not installed');
  return false;
}
function skipUnlessScriptAvailable(t: TestContext): boolean {
  if (process.platform === 'win32') { t.skip('PTY launch harness requires posix script(1)'); return false; }
  if (isRealScriptAvailable()) return true;
  assert.equal(process.env.CI, undefined, 'CI must provide script(1) for the PTY launch regression');
  t.skip('script(1) is not installed');
  return false;
}

describe('private tmux shim log framing', () => {
  const record = (argv: string[]): string => `tmux argv:\n${argv.join('\n')}\nend tmux argv\n`;
  const snapshot = ['list-panes', '-a', '-F', '#{pane_id}\t#{pane_dead}\t#{pane_pid}'];
  const heartbeat = ['display-message', '-p', '-t', '%7', '#{session_attached}'];

  it('ignores unfinished heartbeat records and completed attach probes', () => {
    const baseline = record(snapshot);
    for (const tail of [
      'tmux argv:\n',
      'tmux argv:\ndisplay-message\n-p\n',
      'tmux argv:\ndisplay-message\n-p\n-t\n%7\n#{session_attached}\n',
      'tmux argv:\ndisplay-message\n-p\n-t\n%7\n#{session_attached}\nend tmux arg',
    ]) {
      assert.deepEqual(parseShimTmuxArgv(baseline + tail), [snapshot]);
      assert.equal(normalizeShimLogForQuiescence(baseline + tail), baseline);
    }
    assert.equal(normalizeShimLogForQuiescence(baseline + record(heartbeat)), baseline);
  });

  it('preserves a completed snapshot when a heartbeat header interleaves its trailer', () => {
    const interleaved = `tmux argv:\n${snapshot.join('\n')}\n${record(heartbeat)}end tmux argv\n`;

    assert.deepEqual(parseShimTmuxArgv(interleaved), [snapshot, heartbeat]);
    assert.equal(normalizeShimLogForQuiescence(interleaved), record(snapshot));

    const unfinishedTail = 'tmux argv:\ndisplay-message\n-p\n';
    assert.deepEqual(parseShimTmuxArgv(interleaved + unfinishedTail), [snapshot, heartbeat]);
    assert.equal(normalizeShimLogForQuiescence(interleaved + unfinishedTail), record(snapshot));
  });

  it('still detects complete pane snapshots and guarded resize commands', () => {
    const baseline = record(snapshot);
    for (const argv of [snapshot, ['if-shell', '-F', '-t', '%7', '1', 'resize-pane -t %8 -y 2', '']]) {
      const complete = record(argv);
      const unfinished = complete.slice(0, complete.indexOf('\nend tmux argv'));
      assert.equal(normalizeShimLogForQuiescence(baseline + unfinished), baseline);
      assert.notEqual(normalizeShimLogForQuiescence(baseline + complete), baseline);
      assert.deepEqual(parseShimTmuxArgv(baseline + complete).at(-1), argv.filter(Boolean));
    }
    assert.deepEqual(parseShimTmuxArgv(normalizeShimLogForQuiescence(baseline + record(heartbeat) + baseline)), [snapshot, snapshot]);
  });
});

describe('omx launch fallback when tmux is unavailable', () => {
  it('surfaces direct Codex startup stderr and preserves the child exit code', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-launch-child-error-'));
    try {
      const home = join(wd, 'home');
      const fakeBin = join(wd, 'bin');

      await mkdir(home, { recursive: true });
      await mkdir(fakeBin, { recursive: true });
      await writeExecutable(
        join(fakeBin, 'codex'),
        `#!/bin/sh
printf 'codex-startup-boom\\n' >&2
exit 42
`,
      );
      await writeExecutable(join(fakeBin, 'ps'), '#!/bin/sh\nexit 0\n');

      const result = runOmx(wd, ['--direct', '--version'], {
        HOME: home,
        PATH: `${fakeBin}:/usr/bin:/bin`,
        OMX_AUTO_UPDATE: '0',
        OMX_NOTIFY_FALLBACK: '0',
        OMX_HOOK_DERIVED_SIGNALS: '0',
        TMUX: '',
        TMUX_PANE: '',
      });

      if (shouldSkipForSpawnPermissions(result.error)) return;

      assert.equal(result.status, 42, result.error || result.stderr || result.stdout);
      assert.match(result.stderr, /codex-startup-boom/);
      assert.match(result.stderr, /\[omx\] codex exited with code 42/);
    } finally {
      await rm(wd, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
    }
  });

  it('reports a missing Codex executable instead of exiting silently', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-launch-missing-codex-'));
    try {
      const home = join(wd, 'home');
      const fakeBin = join(wd, 'bin');

      await mkdir(home, { recursive: true });
      await mkdir(fakeBin, { recursive: true });
      await writeExecutable(join(fakeBin, 'ps'), '#!/bin/sh\nexit 0\n');

      const result = runOmx(wd, ['--direct', '--version'], {
        HOME: home,
        PATH: `${fakeBin}:/usr/bin:/bin`,
        OMX_AUTO_UPDATE: '0',
        OMX_NOTIFY_FALLBACK: '0',
        OMX_HOOK_DERIVED_SIGNALS: '0',
        TMUX: '',
        TMUX_PANE: '',
      });

      if (shouldSkipForSpawnPermissions(result.error)) return;

      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /failed to launch codex: executable not found in PATH/);
      assert.notEqual(result.stderr.trim(), '');
    } finally {
      await rm(wd, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
    }
  });

  it('launches codex directly without tmux ENOENT noise', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-launch-fallback-'));
    try {
      const home = join(wd, 'home');
      const fakeBin = join(wd, 'bin');
      const fakeCodexPath = join(fakeBin, 'codex');
      const fakePsPath = join(fakeBin, 'ps');

      await mkdir(home, { recursive: true });
      await mkdir(fakeBin, { recursive: true });
      await writeFile(
        fakeCodexPath,
        '#!/bin/sh\nprintf \'fake-codex:%s\\n\' \"$*\"\n',
      );
      await chmod(fakeCodexPath, 0o755);
      await writeFile(fakePsPath, '#!/bin/sh\nexit 0\n');
      await chmod(fakePsPath, 0o755);

      const result = runOmx(
        wd,
        ['--xhigh', '--madmax'],
        {
          HOME: home,
          PATH: `${fakeBin}:/usr/bin:/bin`,
          OMX_AUTO_UPDATE: '0',
          OMX_NOTIFY_FALLBACK: '0',
          OMX_HOOK_DERIVED_SIGNALS: '0',
        },
      );

      if (shouldSkipForSpawnPermissions(result.error)) return;

      assert.equal(result.status, 0, result.error || result.stderr || result.stdout);
      assert.match(result.stdout, /fake-codex:.*--dangerously-bypass-approvals-and-sandbox/);
      assert.match(result.stdout, /fake-codex:.*model_reasoning_effort="xhigh"/);
      assert.doesNotMatch(result.stderr, /spawnSync tmux ENOENT/);
    } finally {
      await rm(wd, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
    }
  });

  it('passes literal max and ultra after -- with raw config args to Codex launch unchanged', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-launch-reasoning-passthrough-'));
    try {
      const home = join(wd, 'home');
      const fakeBin = join(wd, 'bin');
      const fakeCodexPath = join(fakeBin, 'codex');
      const fakePsPath = join(fakeBin, 'ps');
      const fakeCapturePath = join(wd, 'fake-codex-argv.json');
      await mkdir(home, { recursive: true });
      await mkdir(fakeBin, { recursive: true });
      await writeFile(
        fakeCodexPath,
        [
          '#!/bin/sh',
          `exec "$NODE_BINARY" -e 'require("node:fs").writeFileSync(process.env.OMX_FAKE_CODEX_CAPTURE_PATH, JSON.stringify(process.argv.slice(1)))' -- "$@"`,
          '',
        ].join('\n'),
      );
      await chmod(fakeCodexPath, 0o755);
      await writeFile(fakePsPath, '#!/bin/sh\nexit 0\n');
      await chmod(fakePsPath, 0o755);

      const result = runOmx(
        wd,
        [
          '--direct',
          '-c',
          'model_reasoning_effort=MAX',
          '--',
          '--max',
          '--ultra',
          '-c',
          'model_reasoning_effort="ultra"',
          '-c',
          'model_reasoning_effort=future',
          'suffix argument with spaces',
          '',
          '--',
          'after second marker',
        ],
        {
          HOME: home,
          PATH: `${fakeBin}:/usr/bin:/bin`,
          NODE_OPTIONS: '',
          OMX_AUTO_UPDATE: '0',
          OMX_NOTIFY_FALLBACK: '0',
          OMX_HOOK_DERIVED_SIGNALS: '0',
          NODE_BINARY: process.execPath,
          OMX_FAKE_CODEX_CAPTURE_PATH: fakeCapturePath,
          TMUX: '',
          TMUX_PANE: '',
        },
      );

      if (shouldSkipForSpawnPermissions(result.error)) return;
      assert.equal(result.status, 0, result.error || result.stderr || result.stdout);
      const capturedArgv = JSON.parse(await readFile(fakeCapturePath, 'utf-8')) as string[];
      assert.equal(capturedArgv.indexOf('--'), 3);
      assert.equal(capturedArgv.filter((arg) => arg.startsWith('model_instructions_file=')).length, 0);
      assert.deepEqual(capturedArgv, [
        '-c',
        'model_reasoning_effort=MAX',
        '--no-daemon',
        '--',
        '--max',
        '--ultra',
        '-c',
        'model_reasoning_effort="ultra"',
        '-c',
        'model_reasoning_effort=future',
        'suffix argument with spaces',
        '',
        '--',
        'after second marker',
      ]);
    } finally {
      await rm(wd, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
    }
  });

  it('keeps an explicit user model_instructions_file and ignores legacy env overrides on leader launch', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-launch-model-instructions-override-'));
    try {
      const home = join(wd, 'home');
      const fakeBin = join(wd, 'bin');
      const fakeCapturePath = join(wd, 'fake-codex-argv.json');
      await mkdir(home, { recursive: true });
      await mkdir(fakeBin, { recursive: true });
      await writeExecutable(
        join(fakeBin, 'codex'),
        [
          '#!/bin/sh',
          `exec "$NODE_BINARY" -e 'require("node:fs").writeFileSync(process.env.OMX_FAKE_CODEX_CAPTURE_PATH, JSON.stringify({ argv: process.argv.slice(1), startupHint: process.env.OMX_STARTUP_MODEL_INSTRUCTIONS_FILE ?? null }))' -- "$@"`,
          '',
        ].join('\n'),
      );
      await writeExecutable(join(fakeBin, 'ps'), '#!/bin/sh\nexit 0\n');
      const args = [
        '--direct',
        '-c',
        'model_instructions_file="/tmp/custom instructions.md"',
        '--model',
        'gpt-5',
      ];
      const result = runOmx(wd, args, {
        HOME: home,
        PATH: `${fakeBin}:/usr/bin:/bin`,
        NODE_OPTIONS: '',
        OMX_AUTO_UPDATE: '0',
        OMX_NOTIFY_FALLBACK: '0',
        OMX_HOOK_DERIVED_SIGNALS: '0',
        OMX_MODEL_INSTRUCTIONS_FILE: '/tmp/ignored instructions.md',
        OMX_BYPASS_DEFAULT_SYSTEM_PROMPT: '0',
        NODE_BINARY: process.execPath,
        OMX_FAKE_CODEX_CAPTURE_PATH: fakeCapturePath,
        TMUX: '',
        TMUX_PANE: '',
      });
      if (shouldSkipForSpawnPermissions(result.error)) return;
      assert.equal(result.status, 0, result.error || result.stderr || result.stdout);
      const captured = JSON.parse(await readFile(fakeCapturePath, 'utf-8')) as {
        argv: string[];
        startupHint: string | null;
      };
      assert.deepEqual(captured.argv, [...args.slice(1), '--no-daemon']);
      assert.equal(captured.argv.filter((arg) => arg.startsWith('model_instructions_file=')).length, 1);
      assert.equal(captured.startupHint, null);
    } finally {
      await rm(wd, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
    }
  });

  it('treats image values as variadic when detecting resume launches', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-launch-image-resume-'));
    try {
      const home = join(wd, 'home');
      const fakeBin = join(wd, 'bin');
      const fakeCapturePath = join(wd, 'fake-codex.json');
      await mkdir(join(wd, '.omx'), { recursive: true });
      await mkdir(join(wd, '.codex'), { recursive: true });
      await mkdir(home, { recursive: true });
      await mkdir(fakeBin, { recursive: true });
      await writeFile(join(wd, '.omx', 'setup-scope.json'), JSON.stringify({ scope: 'project' }));
      await writeFile(join(wd, '.codex', 'state_5.sqlite'), 'resume-only-sentinel');
      await writeExecutable(
        join(fakeBin, 'codex'),
        `#!/bin/sh
exec "$NODE_BINARY" -e 'const fs = require("node:fs"); const path = require("node:path"); fs.writeFileSync(process.env.OMX_FAKE_CODEX_CAPTURE_PATH, JSON.stringify({ argv: process.argv.slice(1), hasResumeSqlite: fs.existsSync(path.join(process.env.CODEX_HOME, "state_5.sqlite")) }))' -- "$@"
`,
      );

      const cases: Array<{ args: string[]; resumes: boolean }> = [
        { args: ['-i', 'resume'], resumes: false },
        { args: ['--image', 'resume'], resumes: false },
        { args: ['--image=resume'], resumes: false },
        { args: ['-iresume'], resumes: false },
        { args: ['-i=resume'], resumes: false },
        { args: ['-i', 'screenshot.png', 'resume'], resumes: false },
        { args: ['--image', 'screenshot.png', 'resume'], resumes: false },
        { args: ['--image=screenshot.png', 'resume'], resumes: true },
        { args: ['-iscreenshot.png', 'resume'], resumes: true },
        { args: ['-i=screenshot.png', 'resume'], resumes: true },
        { args: ['-i', 'one.png', '-i', 'two.png', 'resume'], resumes: false },
        { args: ['--image', 'one.png', '--image', 'two.png', 'resume'], resumes: false },
        { args: ['-i', 'one.png,two.png', 'resume'], resumes: false },
        { args: ['--image', 'one.png,two.png', 'resume'], resumes: false },
        { args: ['--image', 'one.png', '--model', 'gpt-review', 'resume'], resumes: true },
        { args: ['--image=one.png', '--model=gpt-review', 'resume'], resumes: true },
      ];

      for (const testCase of cases) {
        const result = runOmx(
          wd,
          ['--direct', ...testCase.args],
          {
            HOME: home,
            PATH: `${fakeBin}:/usr/bin:/bin`,
            NODE_BINARY: process.execPath,
            OMX_AUTO_UPDATE: '0',
            OMX_BYPASS_DEFAULT_SYSTEM_PROMPT: '0',
            OMX_HOOK_DERIVED_SIGNALS: '0',
            OMX_NOTIFY_FALLBACK: '0',
            OMX_FAKE_CODEX_CAPTURE_PATH: fakeCapturePath,
          },
        );

        if (shouldSkipForSpawnPermissions(result.error)) return;
        assert.equal(result.status, 0, `${JSON.stringify(testCase.args)}: ${result.error || result.stderr || result.stdout}`);
        const captured = JSON.parse(await readFile(fakeCapturePath, 'utf-8')) as {
          argv: string[];
          hasResumeSqlite: boolean;
        };
        assert.deepEqual(captured.argv, [...testCase.args, '--no-daemon']);
        assert.equal(captured.hasResumeSqlite, testCase.resumes, JSON.stringify(testCase.args));
      }
    } finally {
      await rm(wd, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
    }
  });

  it('preserves user-global AGENTS for project-only resume without prior runtime homes', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-project-resume-agents-'));
    try {
      const home = join(wd, 'home');
      const fakeBin = join(wd, 'bin');
      const fakeCapturePath = join(wd, 'fake-codex.json');
      await mkdir(join(home, '.codex'), { recursive: true });
      await mkdir(fakeBin, { recursive: true });
      await writeFile(join(home, '.codex', 'AGENTS.md'), 'project resume global guidance\n');
      await writeExecutable(
        join(fakeBin, 'codex'),
        `#!/bin/sh
exec "$NODE_BINARY" -e 'const fs = require("node:fs"); const path = require("node:path"); fs.writeFileSync(process.env.OMX_FAKE_CODEX_CAPTURE_PATH, JSON.stringify({ argv: process.argv.slice(1), globalAgents: fs.readFileSync(path.join(process.env.CODEX_HOME, "AGENTS.md"), "utf-8") }))' -- "$@"
`,
      );

      const result = runOmx(
        wd,
        ['--direct', 'resume', '--project'],
        {
          HOME: home,
          USERPROFILE: home,
          PATH: `${fakeBin}:/usr/bin:/bin`,
          NODE_BINARY: process.execPath,
          OMX_AUTO_UPDATE: '0',
          OMX_BYPASS_DEFAULT_SYSTEM_PROMPT: '0',
          OMX_HOOK_DERIVED_SIGNALS: '0',
          OMX_NOTIFY_FALLBACK: '0',
          OMX_FAKE_CODEX_CAPTURE_PATH: fakeCapturePath,
        },
      );

      if (shouldSkipForSpawnPermissions(result.error)) return;
      assert.equal(result.status, 0, result.error || result.stderr || result.stdout);
      const captured = JSON.parse(await readFile(fakeCapturePath, 'utf-8')) as {
        argv: string[];
        globalAgents: string;
      };
      assert.deepEqual(captured.argv, ['resume', '--no-daemon']);
      assert.equal(captured.globalAgents, 'project resume global guidance\n');
    } finally {
      await rm(wd, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
    }
  });
});

describe('ordinary launch root collision guidance', () => {
  it('keeps the cwd default for the first launch and fails the second and third launches closed with explicit-root guidance', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-launch-root-conflict-'));
    let binding: LaunchSessionBinding | undefined;
    try {
      execFileSync('git', ['init'], { cwd: wd, stdio: 'ignore' });
      const fixture = await createHeldCodexFixture(wd);
      // This collision is expected to classify a live owner. The shared fixture's
      // fake `ps` intentionally returns no identity data, so use the real probe.
      await rm(join(wd, 'bin', 'ps'));
      const established = await establishLaunchSessionBinding(wd, 'first-standard-launch', { pid: process.pid });
      assert.equal(established.kind, 'committed-released');
      if (established.kind !== 'committed-released') return;
      binding = established.binding;

      const second = runOmx(wd, ['--direct', '--version'], fixture.env);
      const third = runOmx(wd, ['--direct', '--version'], fixture.env);
      if (shouldSkipForSpawnPermissions(second.error) || shouldSkipForSpawnPermissions(third.error)) return;
      for (const result of [second, third]) {
        assert.notEqual(result.status, 0, result.stderr || result.stdout);
        assert.match(result.stderr, /session_pointer_owner_conflict/);
        if (process.platform === 'linux') {
          assert.match(result.stderr, /concurrent conversations in this checkout require distinct user-specified OMX_ROOT values/);
          assert.match(result.stderr, /POSIX: OMX_ROOT="\$HOME\/\.omx\/instances\/second-conversation" omx/);
          assert.match(result.stderr, /PowerShell: \$env:OMX_ROOT = "\$HOME\/\.omx\/instances\/second-conversation"; omx/);
          assert.match(result.stderr, /cmd\.exe: set "OMX_ROOT=%USERPROFILE%\\\.omx\\instances\\second-conversation" && omx/);
          assert.match(result.stderr, /OMX does not reroute or allocate one automatically/);
        } else {
          assert.match(result.stderr, /Next steps \(uncertain identity-indeterminate session pointer\)/);
          assert.doesNotMatch(result.stderr, /distinct user-specified OMX_ROOT/);
        }
      }
      const resume = runOmx(wd, ['--direct', 'resume'], fixture.env);
      if (!shouldSkipForSpawnPermissions(resume.error)) {
        assert.notEqual(resume.status, 0, resume.stderr || resume.stdout);
        assert.match(resume.stderr, /session_pointer_owner_conflict/);
        assert.doesNotMatch(resume.stderr, /concurrent conversations in this checkout require distinct user-specified OMX_ROOT values/);
      }
      await finalizeBoundOnce(binding, 'test');
    } finally {
      if (binding) await closeLaunchSessionBindingOnce(binding).catch(() => {});
      await rm(wd, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
    }
  });

  it('keeps explicit roots literal: distinct roots launch independently while a shared root remains fatal without reroute guidance', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-launch-explicit-roots-'));
    execFileSync('git', ['init'], { cwd: wd, stdio: 'ignore' });
    let first: ReturnType<typeof spawn> | undefined;
    let second: ReturnType<typeof spawn> | undefined;
    try {
      const fixture = await createHeldCodexFixture(wd);
      const firstRoot = join(wd, 'first-root');
      const secondRoot = join(wd, 'second-root');
      first = startHeldOmx(wd, { ...fixture.env, OMX_ROOT: firstRoot });
      second = startHeldOmx(wd, { ...fixture.env, OMX_ROOT: secondRoot });
      await waitForPath(fixture.rootsPath, 2);
      assert.deepEqual(
        new Set((await readFile(fixture.rootsPath, 'utf-8')).trim().split('\n')),
        new Set([firstRoot, secondRoot]),
      );

      const collision = runOmx(wd, ['--direct', '--version'], { ...fixture.env, OMX_ROOT: firstRoot });
      if (shouldSkipForSpawnPermissions(collision.error)) return;
      assert.notEqual(collision.status, 0, collision.stderr || collision.stdout);
      assert.match(collision.stderr, /session_pointer_owner_conflict/);
      assert.doesNotMatch(collision.stderr, /concurrent conversations in this checkout require distinct user-specified OMX_ROOT values/);
      assert.doesNotMatch(collision.stderr, /reroute or allocate one automatically/);

      await stopHeldOmx(first, fixture.releasePath);
      first = undefined;
      if (second.exitCode === null) {
        await new Promise<void>((resolve) => second!.once('exit', () => resolve()));
      }
      second = undefined;
    } finally {
      if (first) first.kill('SIGKILL');
      if (second) second.kill('SIGKILL');
      await rm(wd, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
    }
  });

  it('keeps different checkout defaults independent and fails closed on stale default-pointer evidence', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-launch-root-stale-'));
    let firstBinding: LaunchSessionBinding | undefined;
    let secondBinding: LaunchSessionBinding | undefined;
    try {
      const firstCheckout = join(wd, 'first-checkout');
      const secondCheckout = join(wd, 'second-checkout');
      await mkdir(firstCheckout, { recursive: true });
      await mkdir(secondCheckout, { recursive: true });
      execFileSync('git', ['init'], { cwd: firstCheckout, stdio: 'ignore' });
      execFileSync('git', ['init'], { cwd: secondCheckout, stdio: 'ignore' });

      const firstEstablished = await establishLaunchSessionBinding(firstCheckout, 'first-checkout-owner', { pid: process.pid });
      const secondEstablished = await establishLaunchSessionBinding(secondCheckout, 'second-checkout-owner', { pid: process.pid });
      assert.equal(firstEstablished.kind, 'committed-released');
      assert.equal(secondEstablished.kind, 'committed-released');
      if (firstEstablished.kind !== 'committed-released' || secondEstablished.kind !== 'committed-released') return;
      firstBinding = firstEstablished.binding;
      secondBinding = secondEstablished.binding;
      assert.match(await readFile(join(firstCheckout, '.omx', 'state', 'session.json'), 'utf-8'), /first-checkout-owner/);
      assert.match(await readFile(join(secondCheckout, '.omx', 'state', 'session.json'), 'utf-8'), /second-checkout-owner/);
      await finalizeBoundOnce(firstBinding, 'test');
      await finalizeBoundOnce(secondBinding, 'test');

      await writeSessionStart(firstCheckout, 'stale-owner', { pid: 2_147_483_647 });
      const fixture = await createHeldCodexFixture(wd);
      await rm(fixture.releasePath, { force: true });
      const relaunch = runOmx(firstCheckout, ['--direct', '--version'], fixture.env);
      if (shouldSkipForSpawnPermissions(relaunch.error)) return;
      assert.notEqual(relaunch.status, 0, relaunch.error || relaunch.stderr || relaunch.stdout);
      assert.match(relaunch.stderr, /session_pointer_unusable|stale-dead/);
      assert.match(await readFile(join(firstCheckout, '.omx', 'state', 'session.json'), 'utf-8'), /stale-owner/);
    } finally {
      if (firstBinding) await closeLaunchSessionBindingOnce(firstBinding).catch(() => {});
      if (secondBinding) await closeLaunchSessionBindingOnce(secondBinding).catch(() => {});
      await rm(wd, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
    }
  });
});

describe('opt-in isolated OMX state launches', () => {
  async function writeStateIsolationConfig(home: string, parent: string): Promise<void> {
    await mkdir(join(home, '.omx'), { recursive: true });
    await writeFile(
      join(home, '.omx', 'config.toml'),
      `[omx.stateIsolation]\nparent = ${JSON.stringify(parent)}\n`,
    );
  }

  it('allocates a child root, reports it, and leaves it available for inspection', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-launch-isolated-state-notice-'));
    try {
      execFileSync('git', ['init'], { cwd: wd, stdio: 'ignore' });
      const fixture = await createHeldCodexFixture(wd);
      await rm(fixture.releasePath, { force: true });
      const instances = join(wd, 'instances');
      await writeStateIsolationConfig(fixture.env.HOME, instances);

      const result = runOmx(wd, ['--direct', '--version'], fixture.env);
      if (shouldSkipForSpawnPermissions(result.error)) return;
      assert.equal(result.status, 0, result.error || result.stderr || result.stdout);
      const isolatedRoot = (await readFile(fixture.rootsPath, 'utf-8')).trim();
      assert.equal(dirname(isolatedRoot), instances);
      assert.ok(existsSync(isolatedRoot));
      assert.equal(existsSync(join(isolatedRoot, '.omx', 'state')), true);
      assert.match(result.stderr, /\[omx\] isolated state root: /);
      assert.ok(result.stderr.includes(isolatedRoot));
      assert.match(result.stderr, /remove this directory after the session exits/);
    } finally {
      await rm(wd, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
    }
  });

  it('gives concurrent standard launches distinct roots under the configured parent', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-launch-isolated-state-concurrent-'));
    let first: ReturnType<typeof spawn> | undefined;
    let second: ReturnType<typeof spawn> | undefined;
    try {
      execFileSync('git', ['init'], { cwd: wd, stdio: 'ignore' });
      const fixture = await createHeldCodexFixture(wd);
      const instances = join(wd, 'instances');
      await writeStateIsolationConfig(fixture.env.HOME, instances);

      first = startHeldOmx(wd, fixture.env);
      await waitForPath(fixture.rootsPath, 1);
      second = startHeldOmx(wd, fixture.env);
      await waitForPath(fixture.rootsPath, 2);

      const roots = (await readFile(fixture.rootsPath, 'utf-8')).trim().split('\n');
      assert.equal(new Set(roots).size, 2);
      for (const root of roots) {
        assert.equal(dirname(root), instances);
        assert.equal(existsSync(join(root, '.omx', 'state', 'session.json')), true);
      }

      await stopHeldOmx(first, fixture.releasePath);
      first = undefined;
      if (second.exitCode === null) {
        await new Promise<void>((resolve) => second!.once('exit', () => resolve()));
      }
      second = undefined;
    } finally {
      if (first) first.kill('SIGKILL');
      if (second) second.kill('SIGKILL');
      await rm(wd, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
    }
  });

  it('keeps explicit OMX_ROOT literal and colliding when state isolation is configured', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-launch-isolated-state-explicit-root-'));
    let first: ReturnType<typeof spawn> | undefined;
    try {
      execFileSync('git', ['init'], { cwd: wd, stdio: 'ignore' });
      const fixture = await createHeldCodexFixture(wd);
      const instances = join(wd, 'instances');
      await writeStateIsolationConfig(fixture.env.HOME, instances);
      const explicitRoot = join(wd, 'explicit-root');

      first = startHeldOmx(wd, { ...fixture.env, OMX_ROOT: explicitRoot });
      await waitForPath(fixture.rootsPath, 1);
      assert.equal((await readFile(fixture.rootsPath, 'utf-8')).trim(), explicitRoot);

      const collision = runOmx(wd, ['--direct', '--version'], { ...fixture.env, OMX_ROOT: explicitRoot });
      if (shouldSkipForSpawnPermissions(collision.error)) return;
      assert.notEqual(collision.status, 0, collision.stderr || collision.stdout);
      assert.match(collision.stderr, /session_pointer_owner_conflict/);
      assert.doesNotMatch(collision.stderr, /isolated state root:/);
      assert.equal(existsSync(instances), false);

      await stopHeldOmx(first, fixture.releasePath);
      first = undefined;
    } finally {
      if (first) first.kill('SIGKILL');
      await rm(wd, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
    }
  });

  it('does not redirect nested sessions or resume launches', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-launch-isolated-state-skip-'));
    let binding: LaunchSessionBinding | undefined;
    try {
      execFileSync('git', ['init'], { cwd: wd, stdio: 'ignore' });
      const fixture = await createHeldCodexFixture(wd);
      const instances = join(wd, 'instances');
      await writeStateIsolationConfig(fixture.env.HOME, instances);

      await rm(fixture.releasePath, { force: true });
      const nested = runOmx(wd, ['--direct', '--version'], {
        ...fixture.env,
        OMX_SESSION_ID: 'parent-live-session',
      });
      if (shouldSkipForSpawnPermissions(nested.error)) return;
      assert.equal(nested.status, 0, nested.error || nested.stderr || nested.stdout);
      assert.doesNotMatch(nested.stderr, /isolated state root:/);
      assert.equal((await readFile(fixture.rootsPath, 'utf-8')).trim(), '');
      assert.equal(existsSync(instances), false);

      const freeResume = runOmx(wd, ['--direct', 'resume'], fixture.env);
      assert.equal(freeResume.status, 0, freeResume.error || freeResume.stderr || freeResume.stdout);
      assert.doesNotMatch(freeResume.stderr, /isolated state root:/);
      assert.equal((await readFile(fixture.rootsPath, 'utf-8')).trim(), '');
      assert.equal(existsSync(instances), false);

      const established = await establishLaunchSessionBinding(wd, 'occupied-default-root', { pid: process.pid });
      assert.equal(established.kind, 'committed-released');
      if (established.kind !== 'committed-released') return;
      binding = established.binding;
      const resume = runOmx(wd, ['--direct', 'resume'], fixture.env);
      if (!shouldSkipForSpawnPermissions(resume.error)) {
        assert.notEqual(resume.status, 0, resume.stderr || resume.stdout);
        assert.match(resume.stderr, /session_pointer_owner_conflict/);
        assert.doesNotMatch(resume.stderr, /isolated state root:/);
        assert.equal(existsSync(instances), false);
      }
    } finally {
      if (binding) await closeLaunchSessionBindingOnce(binding).catch(() => {});
      await rm(wd, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
    }
  });
});

describe('omx --worktree disposable state root', () => {
  it('keeps launch worktree state under the worktree root by default', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-launch-worktree-state-'));
    try {
      const repo = await createGitRepo(wd);
      const home = join(wd, 'home');
      const fakeBin = join(wd, 'bin');
      await mkdir(home, { recursive: true });
      await mkdir(fakeBin, { recursive: true });
      await writeExecutable(
        join(fakeBin, 'codex'),
        `#!/bin/sh
printf 'fake-codex-omx-root:%s\n' "$OMX_ROOT"
printf 'fake-codex:%s\n' "$*"
`,
      );
      await writeExecutable(join(fakeBin, 'ps'), '#!/bin/sh\nexit 0\n');

      const result = runOmx(repo, ['--direct', '--worktree', '--version'], {
        HOME: home,
        PATH: `${fakeBin}:/usr/bin:/bin`,
        OMX_AUTO_UPDATE: '0',
        OMX_NOTIFY_FALLBACK: '0',
        OMX_HOOK_DERIVED_SIGNALS: '0',
        OMX_ROOT: '',
        OMX_STATE_ROOT: '',
        TMUX: '',
        TMUX_PANE: '',
      });

      if (shouldSkipForSpawnPermissions(result.error)) return;

      const worktreePath = join(dirname(repo), `${basename(repo)}.omx-worktrees`, 'launch-detached');
      assert.equal(result.status, 0, result.error || result.stderr || result.stdout);
      assert.match(
        normalizeDarwinTmpPath(result.stdout),
        new RegExp(`fake-codex-omx-root:${escapeRegExp(normalizeDarwinTmpPath(worktreePath))}`),
      );
      assert.equal(existsSync(join(worktreePath, '.omx', 'state')), true);
      assert.equal(existsSync(join(repo, '.omx')), false);
      assert.equal(execFileSync('git', ['status', '--porcelain'], { cwd: worktreePath, encoding: 'utf-8' }), '');
      assertCleanLeaderWorkspaceForWorkerWorktrees(worktreePath);

      const relaunch = runOmx(repo, ['--direct', '--worktree', '--version'], {
        HOME: home,
        PATH: `${fakeBin}:/usr/bin:/bin`,
        OMX_AUTO_UPDATE: '0',
        OMX_NOTIFY_FALLBACK: '0',
        OMX_HOOK_DERIVED_SIGNALS: '0',
        OMX_ROOT: '',
        OMX_STATE_ROOT: '',
        TMUX: '',
        TMUX_PANE: '',
      });
      assert.equal(relaunch.status, 0, relaunch.error || relaunch.stderr || relaunch.stdout);
      assert.doesNotMatch(`${relaunch.stdout}${relaunch.stderr}`, /dirty/i);
    } finally {
      await rm(wd, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
    }
  });

  it('preserves explicit OMX_ROOT for launch worktree state', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-launch-worktree-explicit-root-'));
    try {
      const repo = await createGitRepo(wd);
      const explicitRoot = join(wd, 'explicit-root');
      const home = join(wd, 'home');
      const fakeBin = join(wd, 'bin');
      await mkdir(home, { recursive: true });
      await mkdir(fakeBin, { recursive: true });
      await writeExecutable(
        join(fakeBin, 'codex'),
        `#!/bin/sh
printf 'fake-codex-omx-root:%s\n' "$OMX_ROOT"
printf 'fake-codex:%s\n' "$*"
`,
      );
      await writeExecutable(join(fakeBin, 'ps'), '#!/bin/sh\nexit 0\n');

      const result = runOmx(repo, ['--direct', '--worktree', '--version'], {
        HOME: home,
        PATH: `${fakeBin}:/usr/bin:/bin`,
        OMX_AUTO_UPDATE: '0',
        OMX_NOTIFY_FALLBACK: '0',
        OMX_HOOK_DERIVED_SIGNALS: '0',
        OMX_ROOT: explicitRoot,
        OMX_STATE_ROOT: '',
        TMUX: '',
        TMUX_PANE: '',
      });

      if (shouldSkipForSpawnPermissions(result.error)) return;

      assert.equal(result.status, 0, result.error || result.stderr || result.stdout);
      assert.match(result.stdout, new RegExp(`fake-codex-omx-root:${escapeRegExp(explicitRoot)}`));
      assert.equal(existsSync(join(explicitRoot, '.omx', 'state')), true);
      assert.equal(existsSync(join(repo, '.omx')), false);
    } finally {
      await rm(wd, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
    }
  });

  it('keeps direct madmax worktree launches bound to the boxed run root', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-launch-madmax-worktree-root-'));
    try {
      const repo = await createGitRepo(wd);
      const runs = join(wd, 'runs');
      const home = join(wd, 'home');
      const fakeBin = join(wd, 'bin');
      await mkdir(home, { recursive: true });
      await mkdir(fakeBin, { recursive: true });
      await writeExecutable(
        join(fakeBin, 'codex'),
        `#!/bin/sh
printf 'fake-codex-pwd:%s\n' "$PWD"
printf 'fake-codex-omx-root:%s\n' "$OMX_ROOT"
printf 'fake-codex-box:%s\n' "$OMXBOX_ACTIVE"
printf 'fake-codex-source:%s\n' "$OMX_SOURCE_CWD"
printf 'fake-codex-context:%s\n' "$OMX_MADMAX_DETACHED_CONTEXT"
printf 'fake-codex:%s\n' "$*"
`,
      );
      await writeExecutable(join(fakeBin, 'ps'), '#!/bin/sh\nexit 0\n');

      const result = runOmx(repo, ['--direct', '--madmax', '--worktree', '--version'], {
        HOME: home,
        PATH: `${fakeBin}:/usr/bin:/bin`,
        OMX_AUTO_UPDATE: '0',
        OMX_NOTIFY_FALLBACK: '0',
        OMX_HOOK_DERIVED_SIGNALS: '0',
        OMX_RUNS_DIR: runs,
        OMX_ROOT: '',
        OMX_STATE_ROOT: '',
        TMUX: '',
        TMUX_PANE: '',
      });

      if (shouldSkipForSpawnPermissions(result.error)) return;

      const worktreePath = join(dirname(repo), `${basename(repo)}.omx-worktrees`, 'launch-detached');
      const normalizedStdout = normalizeDarwinTmpPath(result.stdout);
      assert.equal(result.status, 0, result.error || result.stderr || result.stdout);
      assert.match(
        normalizedStdout,
        new RegExp(`fake-codex-pwd:${escapeRegExp(normalizeDarwinTmpPath(worktreePath))}`),
      );
      const rootMatch = normalizedStdout.match(/fake-codex-omx-root:(.*)/);
      assert.ok(rootMatch, normalizedStdout);
      const boxedRoot = rootMatch[1];
      assert.match(boxedRoot, new RegExp(`^${escapeRegExp(normalizeDarwinTmpPath(runs))}/run-`));
      assert.notEqual(boxedRoot, normalizeDarwinTmpPath(repo));
      assert.notEqual(boxedRoot, normalizeDarwinTmpPath(worktreePath));
      assert.match(normalizedStdout, /fake-codex-box:1/);
      assert.match(
        normalizedStdout,
        new RegExp(`fake-codex-source:${escapeRegExp(normalizeDarwinTmpPath(repo))}`),
      );
      assert.match(normalizedStdout, /fake-codex-context:[0-9a-f]{32}/);
    } finally {
      await rm(wd, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
    }
  });
});

describe('Hermes MCP tmux bridge launch', () => {
  it('creates a detached tmux session without attach-session under OMX_HERMES_MCP_BRIDGE', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-launch-hermes-bridge-'));
    try {
      const { env, tmuxLogPath } = await createLaunchFixture(
        wd,
        (logPath) => `#!/bin/sh
printf 'tmux:%s\n' "$*" >> "${logPath}"
case "$1" in
  -V|list-sessions)
    printf 'tmux 3.4\n'
    exit 0
    ;;
  has-session)
    exit 1
    ;;
  new-session)
    printf '%%12\n'
    exit 0
    ;;
  split-window)
    printf 'hud-pane\n'
    exit 0
    ;;
  display-message)
    if [ "$2" = '-p' ] && [ "$3" = '#{socket_path}' ]; then
      printf '/tmp/tmux-test.sock\n'
    else
      printf '0\n'
    fi
    exit 0
    ;;
  show-options)
    printf 'off\n'
    exit 0
    ;;
  set-option|set-hook|kill-session|run-shell|resize-pane)
    exit 0
    ;;
  attach-session)
    printf 'attach must not be called for Hermes MCP bridge\n' >&2
    exit 99
    ;;
esac
exit 0
`,
      );

      const result = runOmx(wd, ['--tmux', 'bridge prompt'], {
        ...env,
        OMX_HERMES_MCP_BRIDGE: '1',
        TMUX: '',
        TMUX_PANE: '',
      });

      if (shouldSkipForSpawnPermissions(result.error)) return;

      const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
      assert.equal(result.status, 0, result.error || result.stderr || result.stdout);
      assert.match(tmuxLog, /tmux:new-session /);
      assert.match(tmuxLog, /tmux:if-shell -F -t %12 .*split-window/);
      assert.doesNotMatch(tmuxLog, /tmux:attach-session/);
      assert.doesNotMatch(result.stderr, /failed to attach detached tmux session/);
    } finally {
      await rm(wd, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
    }
  });
});

describe('omx launcher when tmux is available', () => {
  it('reports one coherent detached owner conflict without printing a generic resume hint', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-launch-detached-pointer-conflict-'));
    const nativeSessionId = '01a2b3dc-31f9-7511-bbb9-ea1bbc713887';
    const ownerSessionId = 'omx-existing-owner';
    let ownerBinding: LaunchSessionBinding | undefined;
    try {
      const owner = await establishLaunchSessionBinding(wd, ownerSessionId, {
        pid: process.pid,
        nativeSessionId,
      });
      assert.equal(owner.kind, 'committed-released');
      if (owner.kind !== 'committed-released') return;
      ownerBinding = owner.binding;
      const pointerPath = join(wd, '.omx', 'state', 'session.json');
      const pointerBefore = await readFile(pointerPath, 'utf-8');

      const { env } = await createLaunchFixture(
        wd,
        () => `#!/bin/sh
case "$1" in
  -V) printf 'tmux 3.4\\n'; exit 0 ;;
  has-session) exit 1 ;;
  new-session) printf '%%12\\n'; exit 0 ;;
  split-window) printf '%%99\\n'; exit 0 ;;
  display-message) if [ "$2" = '-p' ] && [ "$3" = '#{socket_path}' ]; then printf '/tmp/tmux-test.sock\\n'; else printf '0\\n'; fi; exit 0 ;;
  list-panes) printf '%%12\\t0\\t%s\\n' "$$"; exit 0 ;;
  show-options) printf 'off\\n'; exit 0 ;;
  set-option|set-hook|attach-session|kill-session|run-shell|resize-pane) exit 0 ;;
esac
exit 0
`,
      );

      const result = runOmx(wd, ['--tmux'], {
        ...env,
        OMX_ROOT: wd,
        TMUX: '',
        TMUX_PANE: '',
      });

      assert.equal(result.status, 1, result.error || result.stderr || result.stdout);
      if (process.platform === 'linux') {
        assert.match(result.stderr, /session_pointer_owner_conflict/);
        assert.match(result.stderr, /Next steps \(live unattached session pointer owner\)/);
        assert.match(result.stderr, new RegExp(`OMX session: ${ownerSessionId}`));
        assert.match(result.stderr, new RegExp(`Native Codex session: ${nativeSessionId}`));
      } else {
        assert.match(result.stderr, /Next steps \(uncertain identity-indeterminate session pointer\)/);
        assert.doesNotMatch(result.stderr, /OMX session:|Native Codex session:/);
      }
      assert.equal((result.stderr.match(/Next steps/g) ?? []).length, 1, result.stderr);
      assert.doesNotMatch(result.stderr, /No Codex session id was captured|omx resume --last/);
      assert.equal(await readFile(pointerPath, 'utf-8'), pointerBefore);
    } finally {
      if (ownerBinding) await closeLaunchSessionBindingOnce(ownerBinding).catch(() => {});
      await rm(wd, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
    }
  });

  it('restores an enlarged detached HUD on the first larger client attach', async (t) => {
    if (!skipUnlessPrivateRealTmux(t)) return;
    const wd = await mkdtemp(join(tmpdir(), 'omx-launch-private-real-tmux-'));
    try {
      await withTempTmuxSession(async (fixture) => {
        const home = join(wd, 'home');
        const bin = join(wd, 'bin');
        const shimLogPath = join(wd, 'private-tmux-shim.log');
        await mkdir(home, { recursive: true });
        await mkdir(bin, { recursive: true });
        await writeExecutable(join(bin, 'codex'), '#!/bin/sh\nsleep 300\n');
        await fixture.createPathShim(bin, shimLogPath);
        await gateHudWatcher(bin);

        const result = runOmx(wd, ['--madmax', '--tmux'], {
          HOME: home,
          PATH: `${bin}:${process.env.PATH ?? ''}`,
          OMX_AUTO_UPDATE: '0',
          OMX_NOTIFY_FALLBACK: '0',
          OMX_HOOK_DERIVED_SIGNALS: '0',
          OMX_HERMES_MCP_BRIDGE: '1',
          OMX_LAUNCH_POLICY: 'direct',
          TMUX: '',
          TMUX_PANE: '',
        });
        assert.equal(result.status, 0, result.error || result.stderr || result.stdout);

        const launchedSession = fixture.run(['list-sessions', '-F', '#{session_name}'])
          .split('\n')
          .find((name) => name.startsWith('omx-') && name !== fixture.sessionName);
        assert.ok(launchedSession, 'compiled launcher must create its detached session on the private server');
        // tmux 3.2a does not expose session_width/session_height; the detached window is the session geometry.
        assert.equal(
          fixture.run(['display-message', '-p', '-t', launchedSession, '#{window_width}x#{window_height}']),
          '80x24',
          'the detached session must remain at its initial geometry before any client attaches',
        );
        const panes = fixture.run(['list-panes', '-t', launchedSession, '-F', '#{pane_id}\t#{pane_height}\t#{pane_start_command}'])
          .split('\n')
          .map((line) => line.split('\t'));
        const hud = panes.find(([, , command]) => command.includes('OMX_DETACHED_HUD_OPERATION='));
        assert.ok(hud, 'HUD split must carry its operation marker');
        const leader = panes.find((pane) => pane !== hud);
        assert.ok(leader);
        const splitOwner = readHudPaneOwner({
          paneId: hud[0],
          startCommand: hud[2],
          currentCommand: fixture.run(['display-message', '-p', '-t', hud[0], '#{pane_current_command}']),
        });
        assert.equal(splitOwner.leaderPaneId, leader[0], 'tmux must expose the captured leader to HUD reconciliation');
        await waitForPath(join(bin, 'node.owner'));
        const watcherOwner = (await readFile(join(bin, 'node.owner'), 'utf8')).trim();
        assert.equal(Number(hud[1]), HUD_TMUX_HEIGHT_LINES, 'authorized direct reconciliation must resize the HUD');
        assert.equal(
          fixture.run(['show-options', '-v', '-t', launchedSession, 'history-limit']),
          String(DETACHED_TMUX_HISTORY_LIMIT),
          'direct leader mutation must receive its receipt and set session history',
        );

        const hooks = fixture.run(['show-hooks', '-t', launchedSession]);
        assert.match(hooks, /client-resized\[[0-9]+\].*run-shell -b/);
        assert.match(hooks, /tmux if-shell -F -t/);
        assert.match(hooks, /OMX_DETACHED_HUD_OPERATION=/);
        const storedPaneFormat = hooks.match(/##\{pane_id\}\\t##\{pane_dead\}\\t##\{pane_pid\}/)?.[0] ?? '';
        assert.equal(storedPaneFormat, '##{pane_id}\\t##{pane_dead}\\t##{pane_pid}', 'stored hook display must retain one outer format escape and encode TAB bytes');
        const executablePaneFormat = storedPaneFormat.replaceAll('##{', '#{').replaceAll('\\t', '\t');
        assert.equal(executablePaneFormat, '#{pane_id}\t#{pane_dead}\t#{pane_pid}', 'one outer tmux format pass must decode the stored format into the executable nested argv');
        const clientAttachedHookSlots = [...hooks.matchAll(/client-attached\[[0-9]+\]/g)].map(([slot]) => slot);
        for (const hookSlot of clientAttachedHookSlots) {
          fixture.run(['set-hook', '-u', '-t', launchedSession, hookSlot]);
        }
        const installedHooks = fixture.run(['show-hooks', '-t', launchedSession]);
        const storedResizeHookSlots = [...installedHooks.matchAll(/^client-resized\[[0-9]+\]/gm)].map(([slot]) => slot);
        assert.equal(storedResizeHookSlots.length, 1, 'exactly one installed client-resized hook must remain for the natural resize trigger');
        assert.match(installedHooks, /client-resized\[[0-9]+\].*run-shell -b/);
        assert.doesNotMatch(installedHooks, /client-attached\[[0-9]+\]/, 'the resize trigger must not be conflated with client-attached hook execution');

        await new Promise((resolve) => setTimeout(resolve, (HUD_RESIZE_RECONCILE_DELAY_SECONDS * 1_000) + 250));
        const launchPaneSnapshots = parseShimTmuxArgv(await readFile(shimLogPath, 'utf-8'))
          .filter((argv) => argv[0] === 'list-panes' && argv[1] === '-a');
        assert.ok(launchPaneSnapshots.length >= 2, 'the direct and delayed launch reconciliations must both complete before the stored-hook baseline is cleared');
        await assertShimLogQuiescent(shimLogPath, 250, 'launch and delayed reconciliation must settle before clearing the stored-hook baseline');
        await writeFile(shimLogPath, '');
        assert.equal(await readFile(shimLogPath, 'utf-8'), '', 'the shim baseline must start after launch and reconciliation activity settles');

        fixture.run(['resize-pane', '-t', hud[0]!, '-y', '7']);
        assert.equal(Number(fixture.run(['display-message', '-p', '-t', hud[0]!, '#{pane_height}'])), 7, 'the detached HUD must be enlarged before the restore trigger');
        assert.equal(fixture.run(['display-message', '-p', '-t', launchedSession, '#{window_width}x#{window_height}']), '80x24', 'enlarging the detached HUD must not attach a client');
        fixture.triggerClientResize(launchedSession, { cols: 121, rows: 41 });
        await new Promise((resolve) => setTimeout(resolve, (HUD_RESIZE_RECONCILE_DELAY_SECONDS * 1_000) + 250));
        await assertShimLogQuiescent(shimLogPath, 250, 'the stored client-resized hook must finish both its immediate and delayed passes before assertions');
        assert.equal(Number(fixture.run(['display-message', '-p', '-t', hud[0]!, '#{pane_height}'])), HUD_TMUX_HEIGHT_LINES, 'the first larger client attach must restore the enlarged detached HUD');

        const paneSnapshots = parseShimTmuxArgv(await readFile(shimLogPath, 'utf-8'))
          .filter((argv) => argv[0] === 'list-panes' && argv[1] === '-a');
        assert.equal(paneSnapshots.length, 2, 'only the explicitly triggered stored client-resized hook may produce the post-baseline immediate and delayed pane snapshots');
        for (const argv of paneSnapshots) {
          assert.deepEqual(argv, ['list-panes', '-a', '-F', executablePaneFormat], 'post-baseline stored client-resized hook execution must preserve the exact executable TAB-delimited nested argv');
        }

        // Now let the real watcher correct a fresh mismatch without the launch hook.
        fixture.run(['set-hook', '-u', '-t', launchedSession, storedResizeHookSlots[0]!]);
        const height = () => Number(fixture.run(['display-message', '-p', '-t', hud[0]!, '#{pane_height}']));
        fixture.run(['resize-pane', '-t', hud[0]!, '-y', '7']);
        assert.equal(height(), 7);
        await writeFile(join(bin, 'node.release'), '');
        const deadline = Date.now() + 8_000;
        while (height() !== HUD_TMUX_HEIGHT_LINES && Date.now() < deadline) {
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
        const detachedHeight = height();

        // triggerClientResize has already detached. Keep a client connected while
        // the running watcher recovers from a second mismatch, not just startup.
        const client = spawn('tmux', ['-S', fixture.socketPath, '-C', 'attach-session', '-t', launchedSession], {
          env: { ...process.env, TMUX: undefined, TMUX_PANE: undefined },
          stdio: ['pipe', 'ignore', 'inherit'],
        });
        try {
          client.stdin.write('refresh-client -C 209,58\n');
          const geometry = () => fixture.run(['display-message', '-p', '-t', hud[0]!, '#{session_attached}:#{window_width}x#{window_height}']);
          const attachedBy = Date.now() + 5_000;
          while (geometry() !== '1:209x58' && Date.now() < attachedBy) {
            await new Promise((resolve) => setTimeout(resolve, 100));
          }
          assert.equal(geometry(), '1:209x58');
          await new Promise((resolve) => setTimeout(resolve, (HUD_RESIZE_RECONCILE_DELAY_SECONDS * 1_000) + 250));
          const identities = () => fixture.run(['list-panes', '-t', launchedSession, '-F', '#{pane_id}:#{pane_pid}']);
          const before = identities();
          assert.equal(fixture.run([
            'resize-pane', '-t', hud[0]!, '-y', '28', ';',
            'display-message', '-p', '-t', hud[0]!, '#{pane_height}',
          ]), '28');
          const restoredBy = Date.now() + 8_000;
          while (height() !== HUD_TMUX_HEIGHT_LINES && Date.now() < restoredBy) {
            await new Promise((resolve) => setTimeout(resolve, 100));
          }
          assert.equal(height(), HUD_TMUX_HEIGHT_LINES, 'attached watcher must recover without another client resize');
          assert.equal(watcherOwner, `1:${leader[0]}`);
          assert.equal(detachedHeight, HUD_TMUX_HEIGHT_LINES, 'owned watcher must restore the detached HUD');
          assert.equal(geometry(), '1:209x58');
          assert.equal(identities(), before);
        } finally {
          client.kill();
        }
      });
    } finally {
      await rm(wd, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
    }
  });

  it('records the guarded resize command without an unknown-command parser error', async (t) => {
    if (!skipUnlessPrivateRealTmux(t)) return;
    const wd = await mkdtemp(join(tmpdir(), 'omx-launch-private-real-tmux-'));
    try {
      await withTempTmuxSession({ serverLog: true }, async (fixture) => {
        const home = join(wd, 'home');
        const bin = join(wd, 'bin');
        const shimLogPath = join(wd, 'private-tmux-shim.log');
        await mkdir(home, { recursive: true });
        await mkdir(bin, { recursive: true });
        await writeExecutable(join(bin, 'codex'), '#!/bin/sh\nsleep 300\n');
        await fixture.createPathShim(bin, shimLogPath);
        await gateHudWatcher(bin);

        const result = runOmx(wd, ['--madmax', '--tmux'], {
          HOME: home,
          PATH: `${bin}:${process.env.PATH ?? ''}`,
          OMX_AUTO_UPDATE: '0',
          OMX_NOTIFY_FALLBACK: '0',
          OMX_HOOK_DERIVED_SIGNALS: '0',
          OMX_HERMES_MCP_BRIDGE: '1',
          OMX_LAUNCH_POLICY: 'direct',
          TMUX: '',
          TMUX_PANE: '',
        });
        assert.equal(result.status, 0, result.error || result.stderr || result.stdout);

        const launchedSession = fixture.run(['list-sessions', '-F', '#{session_name}'])
          .split('\n')
          .find((name) => name.startsWith('omx-') && name !== fixture.sessionName);
        assert.ok(launchedSession, 'compiled launcher must create its detached session on the private server');
        const panes = fixture.run(['list-panes', '-t', launchedSession, '-F', '#{pane_id}\t#{pane_height}\t#{pane_start_command}'])
          .split('\n')
          .map((line) => line.split('\t'));
        const hud = panes.find(([, , command]) => command.includes('OMX_DETACHED_HUD_OPERATION='));
        assert.ok(hud, 'HUD split must carry its operation marker');
        const hooks = fixture.run(['show-hooks', '-t', launchedSession]);
        const storedPaneFormat = hooks.match(/##\{pane_id\}\\t##\{pane_dead\}\\t##\{pane_pid\}/)?.[0] ?? '';
        const executablePaneFormat = storedPaneFormat.replaceAll('##{', '#{').replaceAll('\\t', '\t');
        assert.equal(executablePaneFormat, '#{pane_id}\t#{pane_dead}\t#{pane_pid}', 'one outer tmux format pass must decode the stored format into the executable nested argv');
        const clientAttachedHookSlots = [...hooks.matchAll(/client-attached\[[0-9]+\]/g)].map(([slot]) => slot);
        for (const hookSlot of clientAttachedHookSlots) {
          fixture.run(['set-hook', '-u', '-t', launchedSession, hookSlot]);
        }
        const installedHooks = fixture.run(['show-hooks', '-t', launchedSession]);
        const storedResizeHookSlots = [...installedHooks.matchAll(/^client-resized\[[0-9]+\]/gm)].map(([slot]) => slot);
        assert.equal(storedResizeHookSlots.length, 1, 'exactly one installed client-resized hook must remain for the natural resize trigger');

        await new Promise((resolve) => setTimeout(resolve, (HUD_RESIZE_RECONCILE_DELAY_SECONDS * 1_000) + 250));
        const launchPaneSnapshots = parseShimTmuxArgv(await readFile(shimLogPath, 'utf-8'))
          .filter((argv) => argv[0] === 'list-panes' && argv[1] === '-a');
        assert.ok(launchPaneSnapshots.length >= 2, 'the direct and delayed launch reconciliations must both complete before the stored-hook baseline is cleared');
        await assertShimLogQuiescent(shimLogPath, 250, 'launch and delayed reconciliation must settle before clearing the stored-hook baseline');
        await writeFile(shimLogPath, '');

        const probeOffset = (await fixture.readServerLog()).length;
        const probe = fixture.runResult([
          'if-shell', '-F', '-t', fixture.leaderPaneId, '1',
          'tmux display-message -p omx-oracle-probe', '',
        ]);
        assert.equal(probe.error, '', 'the positive-control tmux client must start successfully');
        assert.notEqual(probe.status, 0, 'tmux must reject the deliberately malformed selected command list');
        assert.ok(
          probe.stderr === '' || /unknown command: tmux/.test(probe.stderr),
          `accepted probe stderr is empty or the same parse diagnostic, got ${JSON.stringify(probe.stderr)}`,
        );
        assert.equal(fixture.sessionExists(), true, 'the private tmux server must remain alive after the malformed client command');
        assert.equal(
          fixture.run(['display-message', '-p', '-t', fixture.leaderPaneId, '#{pane_id}']),
          fixture.leaderPaneId,
          'a successful post-probe command must prove the server remains responsive',
        );
        await waitForServerLogSubstring(fixture.readServerLog, probeOffset, 'unknown command: tmux', 3_000, 25);

        const triggerOffset = (await fixture.readServerLog()).length;
        fixture.run(['resize-pane', '-t', hud[0]!, '-y', '7']);
        assert.equal(Number(fixture.run(['display-message', '-p', '-t', hud[0]!, '#{pane_height}'])), 7, 'the detached HUD must be enlarged before the parser oracle trigger');
        fixture.triggerClientResize(launchedSession, { cols: 121, rows: 41 });
        await new Promise((resolve) => setTimeout(resolve, (HUD_RESIZE_RECONCILE_DELAY_SECONDS * 1_000) + 250));
        await assertShimLogQuiescent(shimLogPath, 250, 'the stored client-resized hook must finish both its immediate and delayed passes before assertions');
        const paneSnapshots = parseShimTmuxArgv(await readFile(shimLogPath, 'utf-8'))
          .filter((argv) => argv[0] === 'list-panes' && argv[1] === '-a');
        assert.equal(paneSnapshots.length, 2, 'only the explicitly triggered stored client-resized hook may produce the post-baseline immediate and delayed pane snapshots');
        for (const argv of paneSnapshots) {
          assert.deepEqual(argv, ['list-panes', '-a', '-F', executablePaneFormat], 'post-baseline stored client-resized hook execution must preserve the exact executable TAB-delimited nested argv');
        }

        const triggerWindow = (await fixture.readServerLog()).slice(triggerOffset);
        assert.ok(
          triggerWindow.includes(`resize-pane -t ${hud[0]} -y ${HUD_TMUX_HEIGHT_LINES}`),
          'the server-log window must cover the stored hook resize command',
        );
        assert.doesNotMatch(
          triggerWindow,
          /unknown command: tmux/,
          'the triggered guarded sink must parse as a bare tmux command-list entry (#3292)',
        );
      });
    } finally {
      await rm(wd, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
    }
  });

  it('denies detached HUD mutation after the pane owner changes', async (t) => {
    if (!skipUnlessPrivateRealTmux(t)) return;
    const wd = await mkdtemp(join(tmpdir(), 'omx-launch-private-real-tmux-'));
    try {
      await withTempTmuxSession(async (fixture) => {
        const home = join(wd, 'home');
        const bin = join(wd, 'bin');
        const shimLogPath = join(wd, 'private-tmux-shim.log');
        const foreignSession = 'foreign-control';
        let launchedSession: string | undefined;
        let originalOwner: string | undefined;
        await mkdir(home, { recursive: true });
        await mkdir(bin, { recursive: true });
        await writeExecutable(join(bin, 'codex'), '#!/bin/sh\nsleep 300\n');
        await fixture.createPathShim(bin, shimLogPath);
        await gateHudWatcher(bin);
        fixture.run(['new-session', '-d', '-s', foreignSession, 'sleep 300']);
        const foreignBefore = fixture.run(['list-panes', '-t', foreignSession, '-F', '#{pane_id}\t#{pane_pid}\t#{pane_height}']);

        try {
          const result = runOmx(wd, ['--madmax', '--tmux'], {
            HOME: home,
            PATH: `${bin}:${process.env.PATH ?? ''}`,
            OMX_AUTO_UPDATE: '0',
            OMX_NOTIFY_FALLBACK: '0',
            OMX_HOOK_DERIVED_SIGNALS: '0',
            OMX_HERMES_MCP_BRIDGE: '1',
            OMX_LAUNCH_POLICY: 'direct',
            TMUX: '',
            TMUX_PANE: '',
          });
          assert.equal(result.status, 0, result.error || result.stderr || result.stdout);

          launchedSession = fixture.run(['list-sessions', '-F', '#{session_name}'])
            .split('\n')
            .find((name) => name.startsWith('omx-') && name !== fixture.sessionName);
          assert.ok(launchedSession, 'compiled launcher must create its detached session on the private server');
          const panes = fixture.run(['list-panes', '-t', launchedSession, '-F', '#{pane_id}\t#{pane_height}\t#{pane_start_command}'])
            .split('\n')
            .map((line) => line.split('\t'));
          const hud = panes.find(([, , command]) => command.includes('OMX_DETACHED_HUD_OPERATION='));
          assert.ok(hud, 'HUD split must carry its operation marker');
          const hooks = fixture.run(['show-hooks', '-t', launchedSession]);
          const storedPaneFormat = hooks.match(/##\{pane_id\}\\t##\{pane_dead\}\\t##\{pane_pid\}/)?.[0] ?? '';
          const executablePaneFormat = storedPaneFormat.replaceAll('##{', '#{').replaceAll('\\t', '\t');
          assert.equal(executablePaneFormat, '#{pane_id}\t#{pane_dead}\t#{pane_pid}', 'one outer tmux format pass must decode the stored format into the executable nested argv');
          const clientAttachedHookSlots = [...hooks.matchAll(/client-attached\[[0-9]+\]/g)].map(([slot]) => slot);
          for (const hookSlot of clientAttachedHookSlots) {
            fixture.run(['set-hook', '-u', '-t', launchedSession, hookSlot]);
          }
          const installedHooks = fixture.run(['show-hooks', '-t', launchedSession]);
          const storedResizeHookSlots = [...installedHooks.matchAll(/^client-resized\[[0-9]+\]/gm)].map(([slot]) => slot);
          assert.equal(storedResizeHookSlots.length, 1, 'exactly one installed client-resized hook must remain for the natural resize trigger');

          await new Promise((resolve) => setTimeout(resolve, (HUD_RESIZE_RECONCILE_DELAY_SECONDS * 1_000) + 250));
          const launchPaneSnapshots = parseShimTmuxArgv(await readFile(shimLogPath, 'utf-8'))
            .filter((argv) => argv[0] === 'list-panes' && argv[1] === '-a');
          assert.ok(launchPaneSnapshots.length >= 2, 'the direct and delayed launch reconciliations must both complete before the stored-hook baseline is cleared');
          await assertShimLogQuiescent(shimLogPath, 250, 'launch and delayed reconciliation must settle before clearing the stored-hook baseline');
          await writeFile(shimLogPath, '');

          originalOwner = fixture.run(['show-options', '-v', '-t', launchedSession, '@omx_instance_id']);
          assert.ok(originalOwner, 'the detached session must retain its original pane owner before the denial trigger');
          fixture.run(['resize-pane', '-t', hud[0]!, '-y', '7']);
          assert.equal(Number(fixture.run(['display-message', '-p', '-t', hud[0]!, '#{pane_height}'])), 7, 'the detached HUD must be enlarged before the authority denial trigger');
          fixture.run(['set-option', '-t', launchedSession, '@omx_instance_id', 'foreign-owner']);
          await writeFile(shimLogPath, '');
          fixture.triggerClientResize(launchedSession, { cols: 122, rows: 42 });
          await new Promise((resolve) => setTimeout(resolve, (HUD_RESIZE_RECONCILE_DELAY_SECONDS * 1_000) + 250));
          await assertShimLogQuiescent(shimLogPath, 250, 'the stored client-resized hook must finish both its immediate and delayed passes before assertions');
          const paneSnapshots = parseShimTmuxArgv(await readFile(shimLogPath, 'utf-8'))
            .filter((argv) => argv[0] === 'list-panes' && argv[1] === '-a');
          assert.equal(paneSnapshots.length, 2, 'only the explicitly triggered stored client-resized hook may produce the post-baseline immediate and delayed pane snapshots');
          for (const argv of paneSnapshots) {
            assert.deepEqual(argv, ['list-panes', '-a', '-F', executablePaneFormat], 'post-baseline stored client-resized hook execution must preserve the exact executable TAB-delimited nested argv');
          }
          assert.equal(Number(fixture.run(['display-message', '-p', '-t', hud[0]!, '#{pane_height}'])), 7, 'the foreign pane owner must deny the deferred HUD mutation');
          assert.equal(fixture.run(['list-panes', '-t', foreignSession, '-F', '#{pane_id}\t#{pane_pid}\t#{pane_height}']), foreignBefore, 'the denial trigger must not affect a foreign session');
        } finally {
          if (launchedSession && originalOwner && fixture.sessionExists(launchedSession)) {
            fixture.run(['set-option', '-t', launchedSession, '@omx_instance_id', originalOwner]);
            assert.equal(fixture.run(['show-options', '-v', '-t', launchedSession, '@omx_instance_id']), originalOwner, 'the original detached pane owner must be restored before fixture teardown');
          }
        }
      });
    } finally {
      await rm(wd, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
    }
  });

  it('cleans a poisoned private tmux server before replaying a held child and Stop', async (t) => {
    if (!skipUnlessPrivateRealTmux(t)) return;
    const wd = await realpath(await mkdtemp(join(tmpdir(), 'omx-launch-private-poisoned-server-')));
    try {
      await withTempTmuxSession(async (fixture) => {
        const home = join(wd, 'home');
        const bin = join(wd, 'bin');
        const releasePath = join(wd, 'child-release');
        const capturePath = join(wd, 'child-b-env.log');
        const poisonRuns = join(wd, 'poison-runs');
        const shimLogPath = join(wd, 'private-tmux-shim.log');
        const poisonEnv = Object.fromEntries(
          DETACHED_LAUNCH_CONTROL_PLANE_KEYS.map((key) => [
            key,
            key === 'OMX_RUNS_DIR' ? poisonRuns : `poison-${key.toLowerCase()}`,
          ]),
        ) as Record<string, string>;
        await mkdir(home, { recursive: true });
        await mkdir(bin, { recursive: true });
        await writeFile(releasePath, 'hold\n');
        const captureLines = DETACHED_LAUNCH_CONTROL_PLANE_KEYS
          .map((key) => `printf '%s=%s\\n' '${key}' "$${key}"`)
          .join('\n');
        await writeExecutable(
          join(bin, 'codex'),
          `#!/bin/sh
{
${captureLines}
} > ${JSON.stringify(capturePath)}
while [ -f ${JSON.stringify(releasePath)} ]; do sleep 1; done
`,
        );
        await fixture.createPathShim(bin, shimLogPath);
        for (const key of DETACHED_LAUNCH_CONTROL_PLANE_KEYS) {
          fixture.run(['set-environment', '-g', key, poisonEnv[key]!]);
        }

        const result = runOmx(wd, ['--madmax', '--tmux'], {
          ...poisonEnv,
          HOME: home,
          PATH: `${bin}:${process.env.PATH ?? ''}`,
          OMX_AUTO_UPDATE: '0',
          OMX_NOTIFY_FALLBACK: '0',
          OMX_HOOK_DERIVED_SIGNALS: '0',
          OMX_HERMES_MCP_BRIDGE: '1',
          OMX_LAUNCH_POLICY: 'direct',
          TMUX: '',
          TMUX_PANE: '',
        });
        assert.equal(result.status, 0, result.error || result.stderr || result.stdout);
        assert.doesNotMatch(`${result.stderr}\n${result.stdout}`, /scope|pointer|state root.*error/i);
        await waitForPath(capturePath, 1, 15_000);

        const captured = Object.fromEntries(
          (await readFile(capturePath, 'utf-8')).trim().split('\n').map((line) => {
            const separator = line.indexOf('=');
            return [line.slice(0, separator), line.slice(separator + 1)];
          }),
        ) as Record<string, string>;
        assert.deepEqual(Object.keys(captured), [...DETACHED_LAUNCH_CONTROL_PLANE_KEYS]);
        assert.match(captured.OMX_SESSION_ID ?? '', /^omx-/);
        assert.equal(captured.CODEX_SESSION_ID, '');
        assert.equal(captured.SESSION_ID, '');
        // For detached launches, HUD is always marked as owned (OMX_TMUX_HUD_OWNER='1')
        // even when leaderPaneId is not yet available. The leader pane ID will be captured
        // from new-session and passed to the HUD on the next control plane rebuild. See #4323.
        assert.equal(captured.OMX_TMUX_HUD_OWNER, '1');
        assert.equal(captured.OMX_TMUX_HUD_LEADER_PANE, '');
        assert.match(captured.OMX_ROOT ?? '', new RegExp(`^${escapeRegExp(poisonRuns)}/run-`));
        assert.equal(captured.OMX_STATE_ROOT, '');
        assert.equal(captured.OMX_TEAM_STATE_ROOT, '');
        assert.equal(captured.OMXBOX_ACTIVE, '1');
        assert.equal(captured.OMX_SOURCE_CWD, wd);
        assert.match(captured.OMX_MADMAX_DETACHED_CONTEXT ?? '', /^[0-9a-f]{32}$/);
        assert.equal(captured.OMX_RUNS_DIR, poisonRuns);
        assert.equal(captured.OMX_TEAM_LEADER_CWD, '');
        assert.equal(captured.OMX_TEAM_WORKER, '');
        assert.equal(captured.OMX_TEAM_INTERNAL_WORKER, '');

        const launchedSession = fixture.run(['list-sessions', '-F', '#{session_name}'])
          .split('\n')
          .find((name) => name.startsWith('omx-') && name !== fixture.sessionName);
        assert.ok(launchedSession, 'compiled launcher must create a detached session on the private server');
        assert.equal(
          fixture.run(['show-options', '-v', '-t', launchedSession, 'history-limit']),
          String(DETACHED_TMUX_HISTORY_LIMIT),
        );

        const sessionJsonPath = join(captured.OMX_ROOT, '.omx', 'state', 'session.json');
        await waitForPath(sessionJsonPath);
        const sessionJsonBeforeStop = await readFile(sessionJsonPath, 'utf-8');
        const sessionStateBeforeStop = JSON.parse(sessionJsonBeforeStop) as {
          session_id?: string;
          tmux_session_name?: string;
          tmux_pane_id?: string;
        };
        assert.equal(sessionStateBeforeStop.session_id, captured.OMX_SESSION_ID);
        assert.equal(sessionStateBeforeStop.tmux_session_name, launchedSession);
        assert.match(sessionStateBeforeStop.tmux_pane_id ?? '', /^%[0-9]+$/);
        const stop = spawnSync(
          process.execPath,
          [join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'scripts', 'codex-native-hook.js')],
          {
            cwd: wd,
            input: JSON.stringify({
              hook_event_name: 'Stop',
              source: 'codex-app',
              cwd: wd,
              session_id: captured.OMX_SESSION_ID,
              thread_id: 'poisoned-server-child-b',
              turn_id: 'stop-poisoned-server-child-b',
            }),
            encoding: 'utf-8',
            env: buildRunOmxEnv({
              ...captured,
              HOME: home,
              PATH: `${bin}:${process.env.PATH ?? ''}`,
              OMX_AUTO_UPDATE: '0',
              OMX_NOTIFY_FALLBACK: '0',
              OMX_HOOK_DERIVED_SIGNALS: '0',
              TMUX: '',
              TMUX_PANE: '',
            }),
          },
        );
        assert.equal(stop.status, 0, stop.stderr || stop.stdout);
        assert.doesNotMatch(`${stop.stderr}\n${stop.stdout}`, /scope|pointer|state root.*error/i);
        const stopOutput = JSON.parse(stop.stdout.trim()) as { decision?: string; stopReason?: string };
        assert.deepEqual(stopOutput, {}, 'a clean held-child Stop must be a JSON no-op');
        assert.notEqual(stopOutput.decision, 'block');
        const sessionJsonAfterStop = await readFile(sessionJsonPath, 'utf-8');
        const sessionStateAfterStop = JSON.parse(sessionJsonAfterStop) as { session_id?: string; tmux_session_name?: string };
        assert.equal(sessionStateAfterStop.session_id, captured.OMX_SESSION_ID);
        assert.equal(sessionStateAfterStop.tmux_session_name, launchedSession);
        assert.equal(sessionJsonAfterStop, sessionJsonBeforeStop, 'a no-op Stop must preserve the live B session pointer');

        const activeRecordPath = join(
          captured.OMX_RUNS_DIR,
          'active-detached',
          `${captured.OMX_MADMAX_DETACHED_CONTEXT}.json`,
        );
        assert.equal(existsSync(activeRecordPath), true, 'leader must retain its active record while child B is live');
        await rm(releasePath, { force: true });
        for (let attempt = 0; attempt < 300 && fixture.sessionExists(launchedSession); attempt += 1) {
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
        assert.equal(fixture.sessionExists(launchedSession), false, 'released child must clean up its detached tmux session');
        await waitForPath(join(captured.OMX_ROOT, '.omx', 'logs', 'session-history.jsonl'));
        assert.equal(existsSync(activeRecordPath), false, 'released child must remove its active record');
        assert.match(
          await readFile(join(captured.OMX_ROOT, '.omx', 'logs', 'session-history.jsonl'), 'utf-8'),
          new RegExp(escapeRegExp(captured.OMX_SESSION_ID)),
        );
      });
    } finally {
      await rm(wd, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
    }
  });

  it('does not let the outer launcher fabricate leader-owned active records', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-launch-madmax-reuse-'));
    const holdPath = join(wd, 'hold-child');
    let leaderDone: string | undefined;
    try {
      const runs = join(wd, 'runs');
      const madmaxRoot = join(wd, 'madmax-root');
      // Bind the context after the run directory exists, as the launcher does.
      // Before creation its lexical path can differ from its real macOS path.
      await mkdir(madmaxRoot, { recursive: true });
      const madmaxContext = buildMadmaxDetachedLaunchContextKey(wd, ['--madmax', '--tmux'], madmaxRoot);
      await writeFile(join(madmaxRoot, '.omxbox-run.json'), JSON.stringify({
        cwd: madmaxRoot,
        source_cwd: wd,
        detached_launch_context: madmaxContext,
      }));
      const activeMarker = join(wd, 'active-session');
      const instanceMarker = join(wd, 'active-instance');
      const { env, tmuxLogPath, leaderDonePath } = await createLaunchFixture(
        wd,
        (logPath) => `#!/bin/sh
printf 'tmux:%s\n' "$*" >> "${logPath}"
case "$1" in
  -V)
    printf 'tmux 3.4\n'
    exit 0
    ;;
  has-session)
    test -f "${activeMarker}"
    exit $?
    ;;
  new-session)
    prev=''
    for arg in "$@"; do
      if [ "$prev" = '-s' ]; then printf '%s\n' "$arg" > "${activeMarker}"; fi
      prev="$arg"
    done
    printf '%%12\n'
    exit 0
    ;;
  split-window)
    printf 'hud-pane\n'
    exit 0
    ;;
  list-panes)
    session=$(cat "${activeMarker}")
    instance=$(cat "${instanceMarker}")
    printf '%%12\t0\t4242\t%s\t$1\t100\t%s\n' "$session" "$instance"
    exit 0
    ;;
  display-message)
    if [ "$2" = '-p' ] && [ "$3" = '#{socket_path}' ]; then
      printf '/tmp/tmux-test.sock\n'
    elif [ "$2" = '-p' ] && [ "$5" = '#{session_name}' ]; then
      cat "${activeMarker}"
    elif [ "$2" = '-p' ] && [ "$5" = '#{session_attached}' ]; then
      printf '1\n'
    else
      printf '0\n'
    fi
    exit 0
    ;;
  show-options)
    if [ "$5" = '@omx_instance_id' ]; then
      cat "${instanceMarker}"
      exit 0
    fi
    printf 'off\n'
    exit 0
    ;;
  set-option)
    if [ "$4" = '@omx_instance_id' ]; then
      printf '%s\n' "$5" > "${instanceMarker}"
    fi
    exit 0
    ;;
  set-hook|attach-session|kill-session|run-shell|resize-pane)
    exit 0
    ;;
esac
exit 0
`,
      );

      // Reuse is meaningful only while the first detached leader is alive.
      // A fixed one-second fake Codex lifetime can end during verification.
      leaderDone = leaderDonePath;
      await writeFile(holdPath, 'hold\n');
      await writeExecutable(join(wd, 'bin', 'codex'), `#!${process.execPath}
const { existsSync } = require('node:fs');
const timer = setInterval(() => {
  if (existsSync(${JSON.stringify(holdPath)})) return;
  clearInterval(timer);
}, 20);
`);

      const baseEnv = {
        ...env,
        OMX_RUNS_DIR: runs,
        OMX_ROOT: madmaxRoot,
        OMXBOX_ACTIVE: '1',
        OMX_SOURCE_CWD: wd,
        OMX_MADMAX_DETACHED_CONTEXT: madmaxContext,
        OMX_LAUNCH_POLICY: 'direct',
        TMUX: '',
        TMUX_PANE: '',
      };
      const first = runOmx(wd, ['--madmax', '--tmux'], baseEnv);
      if (shouldSkipForSpawnPermissions(first.error)) return;
      assert.equal(first.status, 0, first.error || first.stderr || first.stdout);

      const second = runOmx(wd, ['--madmax', '--tmux'], baseEnv);
      if (shouldSkipForSpawnPermissions(second.error)) return;
      assert.equal(second.status, 0, second.error || second.stderr || second.stdout);
      assert.match(second.stderr, /madmax detached launch already active for this context/);

      const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
      assert.match(tmuxLog, new RegExp(`-e OMX_MADMAX_DETACHED_CONTEXT=${escapeRegExp(madmaxContext)}`));
      assert.match(tmuxLog, new RegExp(`-e OMX_RUNS_DIR=${escapeRegExp(runs)}`));
      assert.equal((tmuxLog.match(/tmux:new-session/g) || []).length, 1);
      assert.equal((tmuxLog.match(/tmux:has-session/g) || []).length, 0);
      assert.ok((tmuxLog.match(/tmux:list-panes/g) || []).length >= 2);
      assert.equal((tmuxLog.match(/tmux:attach-session/g) || []).length, 2);
      const activeRecord = await readFile(join(runs, 'active-detached', `${madmaxContext}.json`), 'utf-8');
      assert.match(activeRecord, /"tmux_session_name"/);
      assert.match(activeRecord, /"session_id"/);
      assert.match(activeRecord, /"tmux_pane_id": "%12"/);
      assert.match(activeRecord, /"leader_pid"/);
      assert.match(activeRecord, /"base_state_root"/);
      assert.equal(JSON.parse(activeRecord).base_state_root, await realpath(join(madmaxRoot, '.omx', 'state')));
      assert.match(activeRecord, /"lifecycle_phase": "ready"/);
    } finally {
      await rm(holdPath, { force: true });
      if (leaderDone && existsSync(join(wd, 'bin', 'tmux.detached-leader-pid'))) await waitForPath(leaderDone);
      await rm(wd, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
    }
  });

  it('records boxed runtime identity in the leader-owned active record', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-launch-madmax-worktree-detached-'));
    try {
      const repo = await createGitRepo(wd);
      const runs = join(wd, 'runs');
      const instanceMarker = join(wd, 'active-instance');
      const sessionMarker = join(wd, 'active-session-name');

      const { env, tmuxLogPath, leaderDonePath } = await createLaunchFixture(
        wd,
        (logPath) => `#!/bin/sh
printf 'tmux:%s\n' "$*" >> "${logPath}"
case "$1" in
  -V)
    printf 'tmux 3.4\n'
    exit 0
    ;;
  has-session)
    exit 1
    ;;
  new-session)
    prev=''
    for arg in "$@"; do
      if [ "$prev" = '-s' ]; then printf '%s' "$arg" > "${sessionMarker}"; fi
      prev="$arg"
    done
    printf '%%77\n'
    exit 0
    ;;

  split-window)
    printf '%%78\n'
    exit 0
    ;;
  list-panes)
    instance=$(cat "${instanceMarker}")
    printf '%%77\t0\t4242\t%s\t$1\t100\t%s\n' "$(cat "${sessionMarker}")" "$instance"
    exit 0
    ;;

  display-message)
    if [ "$2" = '-p' ] && [ "$3" = '#{socket_path}' ]; then
      printf '/tmp/tmux-test.sock\n'
    elif [ "$2" = '-p' ] && [ "$5" = '#{session_name}' ]; then
      printf 'detached-session\n'
    elif [ "$2" = '-p' ] && [ "$5" = '#{session_attached}' ]; then
      printf '1\n'
    else
      printf '0\n'
    fi
    exit 0
    ;;
  show-options)
    if [ "$5" = '@omx_instance_id' ] && [ -f "${instanceMarker}" ]; then
      cat "${instanceMarker}"
      exit 0
    fi
    printf 'off\n'
    exit 0
    ;;
  set-option)
    if [ "$4" = '@omx_instance_id' ]; then
      printf '%s\n' "$5" > "${instanceMarker}"
    fi
    exit 0
    ;;
  set-hook|attach-session|kill-session|run-shell|resize-pane)
    exit 0
    ;;
esac
exit 0
`,
      );

      const result = runOmx(repo, ['--madmax', '--worktree', '--tmux'], {
        ...env,
        OMX_RUNS_DIR: runs,
        TMUX: '',
        TMUX_PANE: '',
      });
      if (shouldSkipForSpawnPermissions(result.error)) return;
      assert.equal(result.status, 0, result.error || result.stderr || result.stdout);

      const activeFiles = await readdir(join(runs, 'active-detached'));
      assert.equal(activeFiles.length, 1);
      const activeRecord = JSON.parse(await readFile(join(runs, 'active-detached', activeFiles[0]!), 'utf-8')) as { source_cwd: string; worktree_cwd?: string; leader_pid?: number; lifecycle_phase?: string };
      const worktreePath = join(dirname(repo), `${basename(repo)}.omx-worktrees`, 'launch-detached');
      assert.equal(normalizeDarwinTmpPath(activeRecord.source_cwd), normalizeDarwinTmpPath(worktreePath));
      assert.equal(typeof activeRecord.leader_pid, 'number');
      assert.equal(activeRecord.lifecycle_phase, 'ready');
      const tmuxLog = normalizeDarwinTmpPath(await readFile(tmuxLogPath, 'utf-8'));
      assert.match(tmuxLog, /__detached-session-leader/);
      assert.match(tmuxLog, /-e OMXBOX_ACTIVE=1/);
      assert.match(tmuxLog, new RegExp(`-e OMX_SOURCE_CWD=${escapeRegExp(normalizeDarwinTmpPath(repo))}`));
      await waitForPath(leaderDonePath);
    } finally {
      await rm(wd, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
    }
  });

  it('does not mutate a stale active-detached tmux session without OMX ownership proof', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-launch-madmax-stale-active-'));
    try {
      const runs = join(wd, 'runs');
      const activeDir = join(runs, 'active-detached');
      await mkdir(activeDir, { recursive: true });
      await writeFile(
        join(activeDir, 'boxed-context-under-test.json'),
        `${JSON.stringify({
          version: 1,
          context_key: 'boxed-context-under-test',
          created_at: new Date().toISOString(),
          source_cwd: wd,
          argv: ['--madmax', '--tmux'],
          run_dir: wd,
          tmux_session_name: 'user-owned-session',
          session_id: 'expected-omx-session-id',
          tmux_pane_id: '%99',
        })}\n`,
      );
      const { env, tmuxLogPath, leaderDonePath } = await createLaunchFixture(
        wd,
        (logPath) => `#!/bin/sh
printf 'tmux:%s\n' "$*" >> "${logPath}"
case "$1" in
  -V)
    printf 'tmux 3.4\n'
    exit 0
    ;;
  has-session)
    exit 0
    ;;
  new-session)
    printf '%%12\n'
    exit 0
    ;;
  split-window)
    printf 'hud-pane\n'
    exit 0
    ;;
  display-message)
    if [ "$2" = '-p' ] && [ "$3" = '#{socket_path}' ]; then
      printf '/tmp/tmux-test.sock\n'
    elif [ "$2" = '-p' ] && [ "$5" = '#{session_name}' ]; then
      printf 'user-owned-session\n'
    else
      printf '0\n'
    fi
    exit 0
    ;;
  show-options)
    if [ "$5" = '@omx_instance_id' ]; then
      printf 'different-session-id\n'
      exit 0
    fi
    printf 'off\n'
    exit 0
    ;;
  set-option|set-hook|attach-session|kill-session|run-shell|resize-pane)
    exit 0
    ;;
esac
exit 0
`,
      );

      const result = runOmx(wd, ['--madmax', '--tmux'], {
        ...env,
        OMX_RUNS_DIR: runs,
        OMXBOX_ACTIVE: '1',
        OMX_MADMAX_DETACHED_CONTEXT: 'boxed-context-under-test',
        OMX_LAUNCH_POLICY: 'direct',
        TMUX: '',
        TMUX_PANE: '',
      });

      if (shouldSkipForSpawnPermissions(result.error)) return;
      assert.equal(result.status, 0, result.error || result.stderr || result.stdout);
      await waitForPath(leaderDonePath);
      const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
      assert.doesNotMatch(tmuxLog, /tmux:set-option .* -t user-owned-session .*history-limit/);
      assert.doesNotMatch(tmuxLog, /tmux:clear-history .*user-owned-session|tmux:clear-history .*%99/);
      assert.match(tmuxLog, /tmux:new-session /);
    } finally {
      await rm(wd, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
    }
  });

  it('does not reuse the same active-detached lock for independent --madmax --high launches', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-launch-madmax-independent-high-'));
    const holdPath = join(wd, 'hold');
    let leaderDone: string | null = null;
    try {
      const runs = join(wd, 'runs');
      const sessionMarker = join(wd, 'independent-session');
      const instanceMarker = join(wd, 'independent-instance');

      const { env, tmuxLogPath, leaderDonePath } = await createLaunchFixture(
        wd,
        (logPath) => `#!/bin/sh
printf 'tmux:%s\n' "$*" >> "${logPath}"
case "$1" in
  -V) printf 'tmux 3.4\n'; exit 0 ;;
  has-session) exit 1 ;;
  new-session) prev=''; for arg in "$@"; do if [ "$prev" = '-s' ]; then printf '%s' "$arg" > "${sessionMarker}"; fi; prev="$arg"; done; printf '%%12\n'; exit 0 ;;

  split-window) printf 'hud-pane\n'; exit 0 ;;
  display-message) if [ "$2" = '-p' ] && [ "$3" = '#{socket_path}' ]; then printf '/tmp/tmux-test.sock\n'; else printf '0\n'; fi; exit 0 ;;
  list-panes) printf '%%12\t0\t4242\t%s\t$1\t100\t%s\n' "$(cat "${sessionMarker}")" "$(cat "${instanceMarker}")"; exit 0 ;;
  show-options) printf 'off\n'; exit 0 ;;
  set-option) if [ "$4" = '@omx_instance_id' ]; then printf '%s' "$5" > "${instanceMarker}"; fi; exit 0 ;;
  set-hook|attach-session|kill-session|run-shell|resize-pane) exit 0 ;;
esac
exit 0
`,
      );
      leaderDone = leaderDonePath;
      await writeFile(holdPath, 'hold\n');
      await writeExecutable(join(wd, 'bin', 'codex'), `#!${process.execPath}
const { existsSync } = require('node:fs');
const timer = setInterval(() => {
  if (existsSync(${JSON.stringify(holdPath)})) return;
  clearInterval(timer);
}, 20);
`);
      const baseEnv = {
        ...env,
        OMX_RUNS_DIR: runs,
        OMX_LAUNCH_POLICY: 'direct',
        TMUX: '',
        TMUX_PANE: '',
      };

      const first = runOmx(wd, ['--madmax', '--high', '--tmux'], baseEnv);
      const second = runOmx(wd, ['--madmax', '--high', '--tmux'], baseEnv);
      if (shouldSkipForSpawnPermissions(first.error) || shouldSkipForSpawnPermissions(second.error)) return;
      assert.equal(first.status, 0, first.error || first.stderr || first.stdout);
      assert.equal(second.status, 0, second.error || second.stderr || second.stdout);
      assert.doesNotMatch(first.stderr + second.stderr, /timed out waiting for madmax detached launch context lock/);
      assert.doesNotMatch(second.stderr, /madmax detached launch already active for this context/);

      const registryEntries = (await readFile(join(runs, 'registry.jsonl'), 'utf-8'))
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line) as { detached_launch_context: string });
      assert.equal(registryEntries.length, 2);
      assert.notEqual(
        registryEntries[0]!.detached_launch_context,
        registryEntries[1]!.detached_launch_context,
        'independent launches must get distinct active-detached lock identities',
      );
      const activeDetachedEntries = await readdir(join(runs, 'active-detached'));
      assert.equal(activeDetachedEntries.filter((entry) => entry.endsWith('.json')).length, 2);
      assert.equal(activeDetachedEntries.filter((entry) => entry.endsWith('.lock')).length, 0);

      const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
      assert.equal((tmuxLog.match(/tmux:new-session/g) || []).length, 2);
    } finally {
      await rm(holdPath, { force: true });
      if (leaderDone && existsSync(join(wd, 'bin', 'tmux.detached-leader-pid'))) await waitForPath(leaderDone);
      await rm(wd, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
    }
  });

  it('allows distinct madmax detached launch contexts to create separate sessions', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-launch-madmax-distinct-'));
    try {
      const runs = join(wd, 'runs');
      const { env, tmuxLogPath } = await createLaunchFixture(
        wd,
        (logPath) => `#!/bin/sh
printf 'tmux:%s\n' "$*" >> "${logPath}"
case "$1" in
  -V) printf 'tmux 3.4\n'; exit 0 ;;
  has-session) exit 1 ;;
  new-session) printf '%%12\n'; exit 0 ;;
  split-window) printf 'hud-pane\n'; exit 0 ;;
  display-message) if [ "$2" = '-p' ] && [ "$3" = '#{socket_path}' ]; then printf '/tmp/tmux-test.sock\n'; else printf '0\n'; fi; exit 0 ;;
  show-options) printf 'off\n'; exit 0 ;;
  set-option|set-hook|attach-session|kill-session|run-shell|resize-pane) exit 0 ;;
esac
exit 0
`,
      );
      const baseEnv = {
        ...env,
        OMX_RUNS_DIR: runs,
        OMX_LAUNCH_POLICY: 'direct',
        TMUX: '',
        TMUX_PANE: '',
      };
      const first = runOmx(wd, ['--madmax', '--tmux'], baseEnv);
      const second = runOmx(wd, ['--madmax', '--xhigh', '--tmux'], baseEnv);
      if (shouldSkipForSpawnPermissions(first.error) || shouldSkipForSpawnPermissions(second.error)) return;
      assert.equal(first.status, 0, first.error || first.stderr || first.stdout);
      assert.equal(second.status, 0, second.error || second.stderr || second.stdout);
      const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
      assert.equal((tmuxLog.match(/tmux:new-session/g) || []).length, 2);
    } finally {
      await rm(wd, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
    }
  });

  it('denies detached HUD finalization when the receipted pane id is recycled', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-launch-detached-hud-recycle-'));
    try {
      const { env, tmuxLogPath } = await createLaunchFixture(
        wd,
        (logPath) => `#!/bin/sh
printf 'tmux:%s\n' "$*" >> "${logPath}"
case "$1" in
  -V) printf 'tmux 3.4\n'; exit 0 ;;
  has-session) exit 1 ;;
  new-session) printf '%%12\n'; exit 0 ;;
  split-window) printf '%%99\n'; exit 0 ;;
  display-message) printf '0\n'; exit 0 ;;
  show-options) printf 'off\n'; exit 0 ;;
  set-option|set-hook|attach-session|kill-session|run-shell|resize-pane) exit 0 ;;
esac
exit 0
`,
      );
      const result = runOmx(wd, ['--madmax', '--tmux'], {
        ...env,
        OMX_LAUNCH_POLICY: 'direct',
        OMX_TEST_DETACHED_RECYCLE: 'finalization',
        TMUX: '',
        TMUX_PANE: '',
      });
      if (shouldSkipForSpawnPermissions(result.error)) return;

      assert.equal(result.status, 0, result.error || result.stderr || result.stdout);
      const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
      assert.match(tmuxLog, /tmux:if-shell -F -t %12 .*OMX_DETACHED_HUD_OPERATION=/);
      assert.match(tmuxLog, /if-shell -F -t '%99' .*456.*\$1.*@1.*OMX_DETACHED_HUD_OPERATION=/);
      assert.match(tmuxLog, /^tmux:__nested_hud_guard_denied__ %99 999 \$2 @2$/m);
      assert.doesNotMatch(tmuxLog, /run-shell -b ['"]run-shell -b /);
      assert.doesNotMatch(tmuxLog, /^tmux:resize-pane .*%99/m);
    } finally {
      await rm(wd, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
    }
  });

  it('retries the idempotent first owner-guarded mutation after a successful session tag', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-launch-detached-owner-visibility-'));
    try {
      const { env, tmuxLogPath } = await createLaunchFixture(
        wd,
        (logPath) => `#!/bin/sh
printf 'tmux:%s\n' "$*" >> "${logPath}"
case "$1" in
  -V) printf 'tmux 3.4\n'; exit 0 ;;
  has-session) exit 1 ;;
  new-session) printf '%%12\n'; exit 0 ;;
  split-window) printf '%%99\n'; exit 0 ;;
  display-message) printf '0\n'; exit 0 ;;
  show-options) printf 'off\n'; exit 0 ;;
  set-option|set-hook|attach-session|kill-session|run-shell|resize-pane) exit 0 ;;
esac
exit 0
`,
      );
      const result = runOmx(wd, ['--madmax', '--tmux'], {
        ...env,
        OMX_LAUNCH_POLICY: 'direct',
        OMX_TEST_DETACHED_OWNER_VISIBILITY_RACE: 'once',
        TMUX: '',
        TMUX_PANE: '',
      });
      if (shouldSkipForSpawnPermissions(result.error)) return;

      assert.equal(result.status, 0, result.error || result.stderr || result.stdout);
      const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
      assert.equal(
        (tmuxLog.match(/tmux:if-shell -F -t %12 .*set-option.*history-limit/g) || []).length,
        3,
        'the first session history mutation must retry once; the pane history mutation must remain separately guarded',
      );
    } finally {
      await rm(wd, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
    }
  });

  it('keeps rollback owner-guarded when post-tag owner visibility never becomes available', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-launch-detached-owner-denial-'));
    try {
      const { env, tmuxLogPath } = await createLaunchFixture(
        wd,
        (logPath) => `#!/bin/sh
printf 'tmux:%s\n' "$*" >> "${logPath}"
case "$1" in
  -V) printf 'tmux 3.4\n'; exit 0 ;;
  has-session) exit 1 ;;
  new-session) printf '%%12\n'; exit 0 ;;
  split-window) printf '%%99\n'; exit 0 ;;
  display-message) printf '0\n'; exit 0 ;;
  show-options) printf 'off\n'; exit 0 ;;
  set-option|set-hook|attach-session|kill-session|run-shell|resize-pane) exit 0 ;;
esac
exit 0
`,
      );
      const result = runOmx(wd, ['--madmax', '--tmux'], {
        ...env,
        OMX_LAUNCH_POLICY: 'direct',
        OMX_TEST_DETACHED_OWNER_VISIBILITY_RACE: 'persistent',
        TMUX: '',
        TMUX_PANE: '',
      });
      if (shouldSkipForSpawnPermissions(result.error)) return;

      assert.notEqual(result.status, 0, result.error || result.stderr || result.stdout);
      assert.match(result.stderr, /detached leader authority blocked tmux mutation set-option history-limit/);
      assert.match(result.stderr, /owner expected .* observed "foreign-owner"/);
      const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
      assert.match(tmuxLog, /tmux:if-shell -F -t %12 .*kill-session/);
      assert.doesNotMatch(tmuxLog, /^tmux:kill-session/m, 'rollback must not issue an unguarded kill-session mutation');
    } finally {
      await rm(wd, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
    }
  });

  it('launches --madmax through explicitly requested detached tmux so HUD bootstrap can run', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-launch-tmux-'));
    try {
      const home = join(wd, 'home');
      const fakeBin = join(wd, 'bin');
      const fakeCodexPath = join(fakeBin, 'codex');
      const fakePsPath = join(fakeBin, 'ps');
      const fakeTmuxPath = join(fakeBin, 'tmux');
      const tmuxLogPath = join(wd, 'tmux.log');

      await mkdir(home, { recursive: true });
      await mkdir(fakeBin, { recursive: true });
      await writeFile(
        fakeCodexPath,
        '#!/bin/sh\nprintf \'fake-codex:%s\\n\' \"$*\"\n',
      );
      await chmod(fakeCodexPath, 0o755);
      await writeFile(fakePsPath, '#!/bin/sh\nexit 0\n');
      await chmod(fakePsPath, 0o755);
      await writeFile(
        fakeTmuxPath,
        `#!/bin/sh
printf 'tmux:%s\n' "$*" >> "${tmuxLogPath}"
case "$1" in
  -V)
    printf 'tmux 3.4\\n'
    exit 0
    ;;
  new-session)
    printf '%%12\n'
    exit 0
    ;;
  split-window)
    printf 'hud-pane\\n'
    exit 0
    ;;
  display-message)
    if [ "$2" = '-p' ] && [ "$3" = '#{socket_path}' ]; then
      printf '/tmp/tmux-test.sock\\n'
    else
      printf '0\\n'
    fi
    exit 0
    ;;
  show-options)
    printf 'off\\n'
    exit 0
    ;;
  set-option|set-hook|attach-session|kill-session|run-shell|resize-pane)
    exit 0
    ;;
esac
exit 0
`,
      );
      await chmod(fakeTmuxPath, 0o755);
      await wrapFakeTmuxWithDetachedLeader(fakeTmuxPath);

      const result = runOmx(
        wd,
        ['--madmax', '--tmux'],
        {
          HOME: home,
          PATH: `${fakeBin}:/usr/bin:/bin`,
          OMX_AUTO_UPDATE: '0',
          OMX_NOTIFY_FALLBACK: '0',
          OMX_HOOK_DERIVED_SIGNALS: '0',
          OMX_LAUNCH_POLICY: 'direct',
          TMUX: '',
          TMUX_PANE: '',
        },
      );

      if (shouldSkipForSpawnPermissions(result.error)) return;

      const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
      assert.doesNotMatch(tmuxLog, /tmux:show-options -gv history-limit/);
      assert.doesNotMatch(tmuxLog, /tmux:set-option -g[q ]+history-limit/);
      assert.match(tmuxLog, /tmux:new-session .* -s /);
      assert.match(tmuxLog, new RegExp(`tmux:if-shell -F -t %12 .*set-option.*history-limit.*${DETACHED_TMUX_HISTORY_LIMIT}`));
      assert.match(tmuxLog, new RegExp(`tmux:if-shell -F -t %12 .*set-option.*-pq.*%12.*history-limit.*${DETACHED_TMUX_HISTORY_LIMIT}`));
      assert.match(
        tmuxLog,
        /tmux:if-shell -F -t %12 .*set-hook.*client-detached\[[0-9]+\].*clear-history -t %12/,
      );
      assert.match(tmuxLog, new RegExp(`tmux:if-shell -F -t %12 .*split-window.*-v.*-l.*${HUD_TMUX_HEIGHT_LINES}.*-t.*%12`));
      assert.equal(result.status, 0, result.error || result.stderr || result.stdout);
      await waitForPath(`${fakeTmuxPath}.leader-done`);
    } finally {
      await rm(wd, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
    }
  });

  it('preserves parent provider env without replaying terminal state over an OMX-created tmux pane', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-launch-tmux-parent-env-'));
    try {
      const home = join(wd, 'home');
      const fakeBin = join(wd, 'bin');
      const envLogPath = join(wd, 'codex-env.log');
      const tmuxLogPath = join(wd, 'tmux.log');

      await mkdir(home, { recursive: true });
      await mkdir(fakeBin, { recursive: true });
      await writeExecutable(
        join(fakeBin, 'codex'),
        `#!/bin/sh
{
  printf 'custom=%s\n' "$CUSTOM_LLM_API_KEY"
  printf 'marker=%s\n' "$IS_GAJAE_SLOP_GENERATOR"
  printf 'term=%s\n' "$TERM"
  printf 'term_program=%s\n' "$TERM_PROGRAM"
  printf 'term_program_version=%s\n' "$TERM_PROGRAM_VERSION"
  printf 'colorterm=%s\n' "$COLORTERM"
  printf 'tmux=%s\n' "$TMUX"
  printf 'tmux_pane=%s\n' "$TMUX_PANE"
  printf 'columns=%s\n' "\${COLUMNS-unset}"
  printf 'lines=%s\n' "\${LINES-unset}"
  printf 'terminfo=%s\n' "\${TERMINFO-unset}"
  printf 'terminfo_dirs=%s\n' "\${TERMINFO_DIRS-unset}"
  printf 'termcap=%s\n' "\${TERMCAP-unset}"
} > "${envLogPath}"
exit 130
`,
      );
      await writeExecutable(join(fakeBin, 'ps'), '#!/bin/sh\nexit 0\n');
      await writeExecutable(
        join(fakeBin, 'tmux'),
        `#!/bin/sh
printf 'tmux:%s\n' "$*" >> "${tmuxLogPath}"
case "$1" in
  -V)
    printf 'tmux 3.4\\n'
    exit 0
    ;;
  new-session)
    last=''
    for arg in "$@"; do last="$arg"; done
    env -u COLORTERM \
      TERM=tmux-256color \
      TERM_PROGRAM=tmux \
      TERM_PROGRAM_VERSION=3.4 \
      TMUX=/tmp/tmux-test.sock,123,0 \
      TMUX_PANE=%12 \
      COLUMNS=211 \
      LINES=77 \
      TERMINFO=/tmp/server-terminfo \
      TERMINFO_DIRS=/tmp/server-terminfo-dirs \
      TERMCAP=server-termcap \
      nohup /bin/sh -c "$last" </dev/null >/tmp/omx-test-provider-leader.log 2>&1 &
    printf '%%12\n'
    exit 0
    ;;
  split-window)
    printf 'hud-pane\\n'
    exit 0
    ;;
  display-message)
    if [ "$2" = '-p' ] && [ "$3" = '#{socket_path}' ]; then
      printf '/tmp/tmux-test.sock\\n'
    else
      printf '0\\n'
    fi
    exit 0
    ;;
  show-options)
    printf 'off\\n'
    exit 0
    ;;
  set-option|set-hook|attach-session|kill-session|run-shell|resize-pane)
    exit 0
    ;;
esac
exit 0
`,
      );
      await wrapFakeTmuxWithDetachedLeader(join(fakeBin, 'tmux'));

      const result = runOmx(
        wd,
        ['--tmux', '--madmax'],
        {
          HOME: home,
          PATH: `${fakeBin}:/usr/bin:/bin`,
          OMX_AUTO_UPDATE: '0',
          OMX_NOTIFY_FALLBACK: '0',
          OMX_HOOK_DERIVED_SIGNALS: '0',
          TERM: 'xterm-256color',
          TERM_PROGRAM: 'WarpTerminal',
          TERM_PROGRAM_VERSION: 'outer-terminal-version',
          TERMINFO: '/tmp/outer-terminfo',
          TERMINFO_DIRS: '/tmp/outer-terminfo-dirs',
          TERMCAP: 'outer-termcap',
          COLORTERM: 'truecolor',
          COLUMNS: '200',
          LINES: '60',
          TMUX: '',
          TMUX_PANE: '',
          CUSTOM_LLM_API_KEY: 'fake-provider-key',
          IS_GAJAE_SLOP_GENERATOR: '1',
        },
      );

      if (shouldSkipForSpawnPermissions(result.error)) return;

      assert.equal(result.status, 0, result.error || result.stderr || result.stdout);
      const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
      assert.match(tmuxLog, /__detached-session-leader/);
      assert.doesNotMatch(tmuxLog, /fake-provider-key|CUSTOM_LLM_API_KEY=/);
    } finally {
      await rm(wd, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
    }
  });

  it('refreshes a previous Team pane owner before launching a new direct session', async (t) => {
    if (!skipUnlessPrivateRealTmux(t)) return;
    const wd = await mkdtemp(join(tmpdir(), 'omx-launch-pane-owner-'));
    try {
      await withTempTmuxSession(async (fixture) => {
        const home = join(wd, 'home');
        const bin = join(wd, 'bin');
        const snapshot = join(wd, 'owner-snapshot');
        await mkdir(home, { recursive: true });
        await mkdir(bin, { recursive: true });
        await fixture.createPathShim(bin);
        await writeExecutable(join(bin, 'codex'), `#!/bin/sh
printf '%s\\n' "$OMX_SESSION_ID" > "$OMX_TEST_INSTANCE_SNAPSHOT"
tmux display-message -p -t "$TMUX_PANE" '#{@omx_instance_id}\t#{@omx_pane_instance_id}' >> "$OMX_TEST_INSTANCE_SNAPSHOT"
`);
        const pane = fixture.leaderPaneId;
        const originalPid = fixture.run(['display-message', '-p', '-t', pane, '#{pane_pid}']);
        fixture.run(['set-option', '-t', fixture.sessionName, '@omx_instance_id', 'previous-team-owner']);
        fixture.run(['set-option', '-p', '-t', pane, '@omx_pane_instance_id', 'previous-team-owner']);
        const result = runOmx(wd, ['--direct', '--version'], {
          HOME: home,
          PATH: `${bin}:${process.env.PATH ?? ''}`,
          OMX_AUTO_UPDATE: '0',
          OMX_NOTIFY_FALLBACK: '0',
          OMX_HOOK_DERIVED_SIGNALS: '0',
          OMX_TEST_INSTANCE_SNAPSHOT: snapshot,
          ...fixture.env,
        });
        assert.equal(result.status, 0, result.error || result.stderr || result.stdout);
        const [launchedOwner, tags] = (await readFile(snapshot, 'utf8')).trim().split('\n');
        assert.ok(launchedOwner);
        assert.notEqual(launchedOwner, 'previous-team-owner');
        assert.equal(tags, `${launchedOwner}\t${launchedOwner}`, 'Codex must inherit the new pane and session ownership');
        assert.equal(fixture.run(['display-message', '-p', '-t', pane, '#{pane_pid}']), originalPid);
      });
    } finally {
      await rm(wd, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
    }
  });

  it('launches directly with --direct and skips detached tmux bootstrap', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-launch-direct-'));
    try {
      const { env, tmuxLogPath } = await createLaunchFixture(
        wd,
        (tmuxLogPath) => `#!/bin/sh
printf 'tmux:%s\n' "$*" >> "${tmuxLogPath}"
case "$1" in
  -V|list-sessions)
    exit 0
    ;;
esac
exit 0
`,
      );

      const result = runOmx(
        wd,
        ['--direct', '--madmax'],
        {
          ...env,
          TMUX: '',
          TMUX_PANE: '',
        },
      );

      if (shouldSkipForSpawnPermissions(result.error)) return;

      const tmuxLog = await readFile(tmuxLogPath, 'utf-8').catch(() => '');
      assert.equal(result.status, 0, result.error || result.stderr || result.stdout);
      assert.match(result.stdout, /fake-codex:.*--dangerously-bypass-approvals-and-sandbox/);
      assert.doesNotMatch(tmuxLog, /new-session|split-window|attach-session/);
    } finally {
      await rm(wd, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
    }
  });

  it('launches directly from OMX_LAUNCH_POLICY=direct and skips detached tmux bootstrap', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-launch-env-direct-'));
    try {
      const { env, tmuxLogPath } = await createLaunchFixture(
        wd,
        (tmuxLogPath) => `#!/bin/sh
printf 'tmux:%s\n' "$*" >> "${tmuxLogPath}"
exit 0
`,
      );

      const result = runOmx(
        wd,
        ['--madmax'],
        {
          ...env,
          OMX_LAUNCH_POLICY: 'direct',
          TMUX: '',
          TMUX_PANE: '',
        },
      );

      if (shouldSkipForSpawnPermissions(result.error)) return;

      const tmuxLog = await readFile(tmuxLogPath, 'utf-8').catch(() => '');
      assert.equal(result.status, 0, result.error || result.stderr || result.stdout);
      assert.match(result.stdout, /fake-codex:.*--dangerously-bypass-approvals-and-sandbox/);
      assert.doesNotMatch(tmuxLog, /new-session|split-window|attach-session/);
    } finally {
      await rm(wd, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
    }
  });

  it('launches directly inside tmux with --direct and skips HUD/mouse/extended-key tmux calls', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-launch-inside-tmux-direct-'));
    try {
      const { env, tmuxLogPath } = await createLaunchFixture(
        wd,
        (tmuxLogPath) => `#!/bin/sh
printf 'tmux:%s\n' "$*" >> "${tmuxLogPath}"
exit 0
`,
      );

      const result = runOmx(
        wd,
        ['--direct', '--madmax'],
        {
          ...env,
          TMUX: '/tmp/tmux-1000/default,123,0',
          TMUX_PANE: '%1',
        },
      );

      if (shouldSkipForSpawnPermissions(result.error)) return;

      const tmuxLog = await readFile(tmuxLogPath, 'utf-8').catch(() => '');
      assert.equal(result.status, 0, result.error || result.stderr || result.stdout);
      assert.match(result.stdout, /fake-codex:.*--dangerously-bypass-approvals-and-sandbox/);
      assert.doesNotMatch(tmuxLog, /split-window|show-options|extended-keys|mouse on/);
    } finally {
      await rm(wd, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
    }
  });

  it('fails closed on an incomplete synthetic HUD split source inside tmux', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-launch-inside-tmux-managed-'));
    try {
      const { env, tmuxLogPath } = await createLaunchFixture(
        wd,
        (tmuxLogPath) => `#!/bin/sh
state="${tmuxLogPath}.hud-created"
proof="${tmuxLogPath}.hud-proof"
marker="${tmuxLogPath}.hud-marker"
printf 'tmux:%s\n' "$*" >> "${tmuxLogPath}"
case "$1" in
  list-panes)
    case "$*" in
      *'#{pane_id}'*'#{pane_start_command}'*)
        if [ -f "$state" ]; then printf '%%1\tcodex\n%%2\tOMX_TMUX_SPLIT_OPERATION_MARKER='\''%s'\''; export OMX_TMUX_SPLIT_OPERATION_MARKER; exec env OMX_TMUX_HUD_OWNER=1 OMX_TMUX_HUD_LEADER_PANE='\''%%1'\'' node hud\n' "$(cat "$marker")"; else printf '%%1\tcodex\n'; fi
        ;;
      *'#{pane_id}\t#{pane_dead}\t#{pane_pid}'*)
        printf '%%1\t0\t101\n%%2\t0\t202\n'
        ;;
      *'#{pane_id}'*)
        if [ -f "$state" ]; then printf '%%1\n%%2\n'; else printf '%%1\n'; fi
        ;;
    esac
    exit 0
    ;;
  split-window)
    printf '%%2\n'
    exit 0
    ;;
  if-shell)
    [ "$2" = '-F' ] && [ "$3" = '-t' ] && [ "$4" = '%1' ] || exit 1
    case "$5" in *'#{pane_pid},101'*'#{session_id},$7'*'#{window_id},@1'*) ;; *) exit 1 ;; esac
    success="$6"
    receipt=\${success##*display-message -p }
    receipt=\${receipt%% *}
    split_marker=$(printf '%s' "$success" | sed -n "s/.*OMX_TMUX_SPLIT_OPERATION_MARKER='\\([^']*\\)'.*/\\1/p")
    [ -n "$split_marker" ] || exit 1
    printf '%s' "$split_marker" > "$marker"
    : > "$state"
    printf '%s\n' "$receipt"
    exit 0
    ;;
  display-message)
    case "$*" in
      *'#{socket_path}'*) printf '/tmp/tmux-test.sock\n' ;;
      *'#{pane_id}'*'#{pane_dead}'*'#{pane_pid}'*'#{session_id}'*'#{window_id}'*) printf '%%1\t0\t101\t$7\t@1\n' ;;
      *'#{session_id}'*'#{window_id}'*) printf '$7\t@1\n' ;;
      *'#S'*) printf 'managed-session\n' ;;
      *) printf '0\n' ;;
    esac
    exit 0
    ;;
  show-options)
    if [ "$2" = '-g' ] && [ "$3" = '-v' ]; then cat "$proof" 2>/dev/null || true; else printf 'off\n'; fi
    exit 0
    ;;
  set-option)
    if [ "$2" = '-g' ]; then printf '%s\n' "$4" > "$proof"; fi
    exit 0
    ;;
  kill-pane)
    exit 0
    ;;
esac
exit 0
`,
      );

      const result = runOmx(
        wd,
        ['--madmax'],
        {
          ...env,
          TMUX: '/tmp/tmux-1000/default,123,0',
          TMUX_PANE: '%1',
        },
      );

      if (shouldSkipForSpawnPermissions(result.error)) return;

      const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
      assert.equal(result.status, 0, result.error || result.stderr || result.stdout);
      assert.match(result.stdout, /fake-codex:.*--dangerously-bypass-approvals-and-sandbox/);
      assert.doesNotMatch(tmuxLog, /tmux:if-shell -F -t %1 .*split-window/);
      assert.match(tmuxLog, /tmux:set-option -t managed-session mouse on/);
      assert.match(tmuxLog, /tmux:set-option -sq extended-keys always/);
    } finally {
      await rm(wd, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
    }
  });

  it('reaps a stale-session HUD pane on the same leader before an inside-tmux launch', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-launch-inside-tmux-stale-hud-'));
    try {
      const home = join(wd, 'home');
      const fakeBin = join(wd, 'bin');
      const killedPath = join(wd, 'stale-hud-killed');
      const tmuxLogPath = join(wd, 'tmux.log');
      await mkdir(home, { recursive: true });
      await mkdir(fakeBin, { recursive: true });
      await writeExecutable(
        join(fakeBin, 'codex'),
        '#!/bin/sh\nprintf \'fake-codex:%s\\n\' "$*"\n',
      );
      await writeExecutable(join(fakeBin, 'ps'), '#!/bin/sh\nexit 0\n');
      await writeExecutable(
        join(fakeBin, 'tmux'),
        `#!${process.execPath}
const fs = require('node:fs');
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(tmuxLogPath)}, 'tmux:' + args.join(' ') + '\\n');
const killed = () => fs.existsSync(${JSON.stringify(killedPath)});
const cwd = ${JSON.stringify(wd)};
const staleCommand = "exec env OMX_SESSION_ID='sess-old' OMX_TMUX_HUD_OWNER='1' OMX_TMUX_HUD_LEADER_PANE='%1' node omx hud --watch";
const rows = [
  ['%1', 'codex', '0', '0', '80', '30', '29', '80', '30', '$7', '@1', '0', '1001', 'codex', cwd],
  ...(killed() ? [] : [['%2', 'node', '0', '30', '80', '3', '32', '80', '30', '$7', '@1', '0', '1002', staleCommand, cwd]]),
];
if (args[0] === 'list-panes') {
  const fmt = args[args.length - 1];
  console.log((fmt === '#{pane_id}' ? rows.map((row) => row[0]) : rows.map((row) => row.join('\\x1f'))).join('\\n'));
  process.exit(0);
}
if (args[0] === 'kill-pane') {
  if (args.includes('%2')) fs.writeFileSync(${JSON.stringify(killedPath)}, '1');
  process.exit(0);
}
if (args[0] === 'display-message') {
  const fmt = args[args.length - 1];
  if (fmt === '#{window_width}|#{window_height}') console.log('80|30');
  else if (fmt === '#{socket_path}') console.log('/tmp/tmux-test.sock');
  else if (fmt === '#S') console.log('managed-session');
  else if (fmt === '#{pane_id}') console.log('%1');
  else if (fmt.includes('#{session_id}') && fmt.includes('#{window_id}')) console.log('$7|@1');
  else console.log('0');
  process.exit(0);
}
process.exit(0);
`,
      );
      const env: Record<string, string> = {
        HOME: home,
        PATH: `${fakeBin}:/usr/bin:/bin`,
        OMX_AUTO_UPDATE: '0',
        OMX_NOTIFY_FALLBACK: '0',
        OMX_HOOK_DERIVED_SIGNALS: '0',
        OMX_ROOT: '',
        OMX_STATE_ROOT: '',
        OMXBOX_ACTIVE: '',
        OMX_SOURCE_CWD: '',
        OMX_MADMAX_DETACHED_CONTEXT: '',
      };

      const result = runOmx(
        wd,
        ['--madmax'],
        {
          ...env,
          TMUX: '/tmp/tmux-1000/default,123,0',
          TMUX_PANE: '%1',
        },
      );

      if (shouldSkipForSpawnPermissions(result.error)) return;

      const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
      assert.equal(result.status, 0, result.error || result.stderr || result.stdout);
      assert.match(result.stdout, /fake-codex:/);
      assert.match(tmuxLog, /tmux:kill-pane -t %2/);
      assert.doesNotMatch(tmuxLog, /tmux:split-window/);
    } finally {
      await rm(wd, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
    }
  });

  it('sizes the launch-time HUD split for active ultragoal state', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-launch-inside-tmux-ultragoal-height-'));
    try {
      const home = join(wd, 'home');
      const fakeBin = join(wd, 'bin');
      const tmuxLogPath = join(wd, 'tmux.log');
      const proofPath = join(wd, 'tmux-proof');
      await mkdir(home, { recursive: true });
      await mkdir(fakeBin, { recursive: true });
      await writeExecutable(join(fakeBin, 'codex'), '#!/bin/sh\nprintf \'fake-codex:%s\\n\' "$*"\n');
      await writeExecutable(join(fakeBin, 'ps'), '#!/bin/sh\nexit 0\n');
      await writeExecutable(
        join(fakeBin, 'tmux'),
        `#!${process.execPath}
const fs = require('node:fs');
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(tmuxLogPath)}, 'tmux:' + args.join(' ') + '\\n');
const cwd = ${JSON.stringify(wd)};
const proofPath = ${JSON.stringify(proofPath)};
const leaderRow = ['%1', 'codex', '0', '0', '80', '30', '29', '160', '50', '$7', '@1', '0', '1001', 'codex', cwd];
if (args[0] === 'list-panes') {
  const fmt = args[args.length - 1];
  if (fmt === '#{pane_id}') console.log('%1');
  else console.log(leaderRow.join('\\x1f'));
  process.exit(0);
}
if (args[0] === 'display-message') {
  const fmt = args[args.length - 1];
  if (fmt === '#{pane_id}|#{pane_dead}|#{pane_pid}|#{session_id}|#{window_id}') console.log('%1|0|1001|$7|@1');
  else if (fmt === '#{window_width}|#{window_height}') console.log('160|50');
  else if (fmt === '#{socket_path}') console.log('/tmp/tmux-test.sock');
  else if (fmt === '#S') console.log('managed-session');
  else if (fmt === '#{pane_id}') console.log('%1');
  else if (fmt === '#{session_id}|#{window_id}') console.log('$7|@1');
  else console.log('0');
  process.exit(0);
}
if (args[0] === 'set-option' && args.includes('-g')) {
  fs.writeFileSync(proofPath, args.at(-1) || '');
  process.exit(0);
}
if (args[0] === 'show-options') {
  if (fs.existsSync(proofPath)) console.log(fs.readFileSync(proofPath, 'utf8'));
  process.exit(0);
}
if (args[0] === '-V') {
  console.log('tmux 3.6a');
  process.exit(0);
}
process.exit(0);
`,
      );
      await mkdir(join(wd, '.omx', 'ultragoal'), { recursive: true });
      await writeFile(
        join(wd, '.omx', 'ultragoal', 'goals.json'),
        JSON.stringify({
          activeGoalId: 'G001',
          goals: [{ id: 'G001', title: 'Keep HUD visible', objective: 'launch sizing', status: 'in_progress' }],
        }),
      );
      const env: Record<string, string> = {
        HOME: home,
        PATH: `${fakeBin}:/usr/bin:/bin`,
        OMX_AUTO_UPDATE: '0',
        OMX_NOTIFY_FALLBACK: '0',
        OMX_HOOK_DERIVED_SIGNALS: '0',
        OMX_ROOT: '',
        OMX_STATE_ROOT: '',
        OMXBOX_ACTIVE: '',
        OMX_SOURCE_CWD: '',
        OMX_MADMAX_DETACHED_CONTEXT: '',
      };

      const result = runOmx(wd, ['--madmax'], {
        ...env,
        TMUX: '/tmp/tmux-1000/default,123,0',
        TMUX_PANE: '%1',
      });

      if (shouldSkipForSpawnPermissions(result.error)) return;
      const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
      assert.equal(result.status, 0, result.error || result.stderr || result.stdout);
      assert.match(tmuxLog, /split-window -v -l 3 -d -t %1/);
    } finally {
      await rm(wd, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
    }
  });

  it('sizes the detached launch-time HUD split for active team workers', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-launch-detached-team-height-'));
    try {
      const home = join(wd, 'home');
      const fakeBin = join(wd, 'bin');
      const fakeCodexPath = join(fakeBin, 'codex');
      const fakePsPath = join(fakeBin, 'ps');
      const fakeTmuxPath = join(fakeBin, 'tmux');
      const tmuxLogPath = join(wd, 'tmux.log');
      const stateRoot = join(wd, '.omx', 'state');

      await mkdir(home, { recursive: true });
      await mkdir(fakeBin, { recursive: true });
      await mkdir(join(stateRoot, 'team', 'alpha'), { recursive: true });
      await writeFile(join(stateRoot, 'skill-active-state.json'), JSON.stringify({
        active: true,
        skill: 'team',
        phase: 'team-exec',
        active_skills: [{ skill: 'team', phase: 'team-exec', active: true }],
      }));
      await writeFile(join(stateRoot, 'team-state.json'), JSON.stringify({
        active: true,
        team_name: 'alpha',
      }));
      await writeFile(join(stateRoot, 'team', 'alpha', 'manifest.v2.json'), JSON.stringify({
        name: 'alpha',
        workers: [{ name: 'worker-1' }, { name: 'worker-2' }],
      }));
      await writeExecutable(fakeCodexPath, '#!/bin/sh\nprintf \'fake-codex:%s\\n\' "$*"\n');
      await writeExecutable(fakePsPath, '#!/bin/sh\nexit 0\n');
      await writeExecutable(
        fakeTmuxPath,
        `#!/bin/sh
printf 'tmux:%s\\n' "$*" >> "${tmuxLogPath}"
case "$1" in
  -V)
    printf 'tmux 3.6a\\n'
    exit 0
    ;;
  new-session)
    printf '%%12\\n'
    exit 0
    ;;
  split-window)
    printf 'hud-pane\\n'
    exit 0
    ;;
  display-message)
    if [ "$2" = '-p' ] && [ "$3" = '#{socket_path}' ]; then
      printf '/tmp/tmux-test.sock\\n'
    elif [ "$2" = '-p' ] && [ "$3" = '-t' ] && [ "$5" = '#{window_width}|#{window_height}' ]; then
      printf '120|50\\n'
    else
      printf '0\\n'
    fi
    exit 0
    ;;
  show-options)
    printf 'off\\n'
    exit 0
    ;;
  set-option|set-hook|attach-session|kill-session|run-shell|resize-pane|select-pane)
    exit 0
    ;;
esac
exit 0
`,
      );
      await wrapFakeTmuxWithDetachedLeader(fakeTmuxPath);

      const result = runOmx(
        wd,
        ['--tmux'],
        {
          HOME: home,
          PATH: `${fakeBin}:/usr/bin:/bin`,
          OMX_AUTO_UPDATE: '0',
          OMX_NOTIFY_FALLBACK: '0',
          OMX_HOOK_DERIVED_SIGNALS: '0',
          TMUX: '',
          TMUX_PANE: '',
        },
      );

      if (shouldSkipForSpawnPermissions(result.error)) return;

      const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
      assert.equal(result.status, 0, result.error || result.stderr || result.stdout);
      assert.match(tmuxLog, /'split-window' '-v' '-l' '4' /);
      assert.match(tmuxLog, /resize-pane -t %99 -y 4/);
    } finally {
      await rm(wd, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
    }
  });

  it('sizes the detached launch-time HUD split for active ultragoal state', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-launch-detached-ultragoal-height-'));
    try {
      const home = join(wd, 'home');
      const fakeBin = join(wd, 'bin');
      const fakeCodexPath = join(fakeBin, 'codex');
      const fakePsPath = join(fakeBin, 'ps');
      const fakeTmuxPath = join(fakeBin, 'tmux');
      const tmuxLogPath = join(wd, 'tmux.log');

      await mkdir(home, { recursive: true });
      await mkdir(fakeBin, { recursive: true });
      await mkdir(join(wd, '.omx', 'ultragoal'), { recursive: true });
      await writeFile(
        join(wd, '.omx', 'ultragoal', 'goals.json'),
        JSON.stringify({
          activeGoalId: 'G001',
          goals: [{ id: 'G001', title: 'Keep HUD visible', objective: 'launch sizing', status: 'in_progress' }],
        }),
      );
      await writeExecutable(fakeCodexPath, '#!/bin/sh\nprintf \'fake-codex:%s\\n\' "$*"\n');
      await writeExecutable(fakePsPath, '#!/bin/sh\nexit 0\n');
      await writeExecutable(
        fakeTmuxPath,
        `#!/bin/sh
printf 'tmux:%s\\n' "$*" >> "${tmuxLogPath}"
case "$1" in
  -V)
    printf 'tmux 3.6a\\n'
    exit 0
    ;;
  new-session)
    printf '%%12\\n'
    exit 0
    ;;
  split-window)
    printf 'hud-pane\\n'
    exit 0
    ;;
  display-message)
    if [ "$2" = '-p' ] && [ "$3" = '#{socket_path}' ]; then
      printf '/tmp/tmux-test.sock\\n'
    else
      printf '0\\n'
    fi
    exit 0
    ;;
  show-options)
    printf 'off\\n'
    exit 0
    ;;
  set-option|set-hook|attach-session|kill-session|run-shell|resize-pane|select-pane)
    exit 0
    ;;
esac
exit 0
`,
      );
      await wrapFakeTmuxWithDetachedLeader(fakeTmuxPath);

      const result = runOmx(
        wd,
        ['--madmax', '--tmux'],
        {
          HOME: home,
          PATH: `${fakeBin}:/usr/bin:/bin`,
          OMX_AUTO_UPDATE: '0',
          OMX_NOTIFY_FALLBACK: '0',
          OMX_HOOK_DERIVED_SIGNALS: '0',
          TMUX: '',
          TMUX_PANE: '',
        },
      );

      if (shouldSkipForSpawnPermissions(result.error)) return;

      const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
      assert.equal(result.status, 0, result.error || result.stderr || result.stdout);
      assert.match(tmuxLog, /'split-window' '-v' '-l' '3' /);
      assert.match(tmuxLog, /resize-pane -t %99 -y 3/);
    } finally {
      await rm(wd, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
    }
  });

  it('does not probe an existing tmux server before detached tmux startup', async () => {

    const wd = await mkdtemp(join(tmpdir(), 'omx-launch-tmux-missing-socket-'));
    try {
      const home = join(wd, 'home');
      const fakeBin = join(wd, 'bin');
      const fakeCodexPath = join(fakeBin, 'codex');
      const fakePsPath = join(fakeBin, 'ps');
      const fakeTmuxPath = join(fakeBin, 'tmux');
      const tmuxLogPath = join(wd, 'tmux.log');

      await mkdir(home, { recursive: true });
      await mkdir(fakeBin, { recursive: true });
      await writeFile(
        fakeCodexPath,
        '#!/bin/sh\nprintf \'fake-codex:%s\\n\' "$*"\n',
      );
      await chmod(fakeCodexPath, 0o755);
      await writeFile(fakePsPath, '#!/bin/sh\nexit 0\n');
      await chmod(fakePsPath, 0o755);
      await writeFile(
        fakeTmuxPath,
        `#!/bin/sh
printf 'tmux:%s\n' "$*" >> "${tmuxLogPath}"
case "$1" in
  -V)
    printf 'tmux 3.6a\n'
    exit 0
    ;;

  new-session)
    printf '%%12\n'
    exit 0
    ;;
  split-window)
    printf 'hud-pane\n'
    exit 0
    ;;
  display-message)
    if [ "$2" = '-p' ] && [ "$3" = '#{socket_path}' ]; then
      printf '/tmp/tmux-test.sock\n'
    else
      printf '0\n'
    fi
    exit 0
    ;;
  show-options)
    printf 'off\n'
    exit 0
    ;;
  set-option|set-hook|attach-session|kill-session|run-shell|resize-pane|select-pane)
    exit 0
    ;;
esac
exit 0
`,
      );
      await chmod(fakeTmuxPath, 0o755);
      await wrapFakeTmuxWithDetachedLeader(fakeTmuxPath);

      const result = runOmx(
        wd,
        ['--madmax', '--tmux'],
        {
          HOME: home,
          PATH: `${fakeBin}:/usr/bin:/bin`,
          OMX_AUTO_UPDATE: '0',
          OMX_NOTIFY_FALLBACK: '0',
          OMX_HOOK_DERIVED_SIGNALS: '0',
          TMUX: '',
          TMUX_PANE: '',
        },
      );

      if (shouldSkipForSpawnPermissions(result.error)) return;

      const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
      assert.equal(result.status, 0, result.error || result.stderr || result.stdout);
      assert.doesNotMatch(tmuxLog, /tmux:list-sessions/);

      assert.match(tmuxLog, /tmux:new-session .* -s /);
      assert.doesNotMatch(result.stderr, /server\/socket is unusable/);
    } finally {
      await rm(wd, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
    }
  });

  it('does not fall back directly when a later detached tmux operation fails', async () => {

    const wd = await mkdtemp(join(tmpdir(), 'omx-launch-tmux-stale-socket-'));
    try {
      const home = join(wd, 'home');
      const fakeBin = join(wd, 'bin');
      const fakeCodexPath = join(fakeBin, 'codex');
      const fakePsPath = join(fakeBin, 'ps');
      const fakeTmuxPath = join(fakeBin, 'tmux');
      const tmuxLogPath = join(wd, 'tmux.log');
      const runsPath = join(wd, 'runs');


      await mkdir(home, { recursive: true });
      await mkdir(fakeBin, { recursive: true });
      await writeFile(
        fakeCodexPath,
        '#!/bin/sh\nprintf \'fake-codex:%s\\n\' "$*"\n',
      );
      await chmod(fakeCodexPath, 0o755);
      await writeFile(fakePsPath, '#!/bin/sh\nexit 0\n');
      await chmod(fakePsPath, 0o755);
      await writeFile(
        fakeTmuxPath,
        `#!/bin/sh
printf 'tmux:%s\n' "$*" >> "${tmuxLogPath}"
case "$1" in
  -V)
    printf 'tmux:d0-runs:%s\n' "$(test -e "${runsPath}" && printf present || printf missing)" >> "${tmuxLogPath}"

    printf 'tmux 3.6a\n'
    exit 0
    ;;
  new-session)
    printf 'tmux-new-session-diagnostic\n' >&2
    exit 1
    ;;

esac
printf 'unexpected tmux command: %s\n' "$*" >&2
exit 1
`,
      );
      await chmod(fakeTmuxPath, 0o755);
      await wrapFakeTmuxWithDetachedLeader(fakeTmuxPath);

      const result = runOmx(
        wd,
        ['--madmax', '--tmux'],
        {
          HOME: home,
          PATH: `${fakeBin}:/usr/bin:/bin`,
          OMX_AUTO_UPDATE: '0',
          OMX_NOTIFY_FALLBACK: '0',
          OMX_HOOK_DERIVED_SIGNALS: '0',
          OMX_RUNS_DIR: runsPath,

          TMUX: '',
          TMUX_PANE: '',
        },
      );

      if (shouldSkipForSpawnPermissions(result.error)) return;

      const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
      assert.equal(result.status, 1, result.error || result.stderr || result.stdout);
      assert.match(result.stderr, /detached launch safety failure during inert-session/);
      // #3723: the bounded stderr summary and exit status lead; tmux -e values never surface.
      assert.match(result.stderr, /inert-session \(new-session\): tmux-new-session-diagnostic \| status=1 \| Command failed/);
      assert.match(result.stderr, /Command failed: \[path\] new-session \[argv redacted\]/);
      assert.doesNotMatch(result.stderr, /OMX_SESSION_ID|dangerously-bypass/);
      assert.doesNotMatch(result.stdout, /fake-codex/);
      assert.match(tmuxLog, /tmux:-V/);
      assert.match(tmuxLog, /tmux:d0-runs:missing/);
      assert.match(tmuxLog, /tmux:new-session/);
      assert.doesNotMatch(tmuxLog, /tmux:list-sessions|attach-session/);
    } finally {
      await rm(wd, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
    }
  });

  it('preserves detached ownership when attaching the released tmux session fails', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-launch-tmux-attach-fail-'));
    try {
      const home = join(wd, 'home');
      const fakeBin = join(wd, 'bin');
      const fakeCodexPath = join(fakeBin, 'codex');
      const fakePsPath = join(fakeBin, 'ps');
      const fakeTmuxPath = join(fakeBin, 'tmux');
      const tmuxLogPath = join(wd, 'tmux.log');

      await mkdir(home, { recursive: true });
      await mkdir(fakeBin, { recursive: true });
      await writeFile(
        fakeCodexPath,
        '#!/bin/sh\nprintf \'fake-codex:%s\\n\' "$*"\n',
      );
      await chmod(fakeCodexPath, 0o755);
      await writeFile(fakePsPath, '#!/bin/sh\nexit 0\n');
      await chmod(fakePsPath, 0o755);
      await writeFile(
        fakeTmuxPath,
        `#!/bin/sh
printf 'tmux:%s\n' "$*" >> "${tmuxLogPath}"
case "$1" in
  -V|list-sessions)
    exit 0
    ;;
  new-session)
    printf '%%12\n'
    exit 0
    ;;
  split-window)
    printf 'hud-pane\n'
    exit 0
    ;;
  display-message)
    if [ "$2" = '-p' ] && [ "$3" = '#{socket_path}' ]; then
      printf '/tmp/tmux-test.sock\n'
    else
      printf '0\n'
    fi
    exit 0
    ;;
  show-options)
    printf 'off\n'
    exit 0
    ;;
  attach-session)
    printf 'error connecting to /tmp/tmux-1000/default (Operation not permitted)\n' >&2
    exit 1
    ;;
  set-option|set-hook|kill-session|run-shell|resize-pane|select-pane)
    exit 0
    ;;
esac
exit 0
`,
      );
      await chmod(fakeTmuxPath, 0o755);
      await wrapFakeTmuxWithDetachedLeader(fakeTmuxPath);

      const result = runOmx(
        wd,
        ['--madmax', '--tmux'],
        {
          HOME: home,
          PATH: `${fakeBin}:/usr/bin:/bin`,
          OMX_AUTO_UPDATE: '0',
          OMX_NOTIFY_FALLBACK: '0',
          OMX_HOOK_DERIVED_SIGNALS: '0',
          TMUX: '',
          TMUX_PANE: '',
        },
      );

      if (shouldSkipForSpawnPermissions(result.error)) return;
      await waitForPath(`${fakeTmuxPath}.leader-done`);

      const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
      assert.equal(result.status, 1, result.error || result.stderr || result.stdout);
      assert.match(result.stderr, /detached launch safety failure during post-release-attach/);
      assert.match(tmuxLog, /tmux:attach-session -t /);
      assert.doesNotMatch(tmuxLog, /tmux:kill-session -t /);
    } finally {
      await rm(wd, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
    }
  });

  it('does not probe or fall back after a released WSL attach returns immediately', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-launch-tmux-attach-noop-'));
    try {
      const { env, tmuxLogPath } = await createLaunchFixture(
        wd,
        (tmuxLogPath) => `#!/bin/sh
printf 'tmux:%s\n' "$*" >> "${tmuxLogPath}"
case "$1" in
  -V|list-sessions)
    exit 0
    ;;
  new-session)
    printf '%%12\n'
    exit 0
    ;;
  split-window)
    printf 'hud-pane\n'
    exit 0
    ;;
  display-message)
    if [ "$2" = '-p' ] && [ "$3" = '#{socket_path}' ]; then
      printf '/tmp/tmux-test.sock\n'
    else
      printf '0\n'
    fi
    exit 0
    ;;
  show-options)
    printf 'off\n'
    exit 0
    ;;
  set-option|set-hook|attach-session|kill-session|run-shell|resize-pane|select-pane)
    exit 0
    ;;
esac
exit 0
`,
      );

      const result = runOmx(
        wd,
        ['--madmax', '--tmux'],
        {
          ...env,
          TMUX: '',
          TMUX_PANE: '',
          WSL_DISTRO_NAME: 'Ubuntu',
          WSL_INTEROP: '/run/WSL/1_interop',
          WT_SESSION: 'windows-terminal-session',
        },
      );

      if (shouldSkipForSpawnPermissions(result.error)) return;

      const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
      assert.equal(result.status, 0, result.error || result.stderr || result.stdout);
      assert.doesNotMatch(result.stderr, /Falling back to direct Codex launch|attach-session returned immediately/);
      assert.match(tmuxLog, /tmux:attach-session -t /);
      assert.doesNotMatch(tmuxLog, /tmux:display-message -p -t .* #\{session_attached\}|tmux:kill-session -t/);
    } finally {
      await rm(wd, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
    }
  });

  it('preserves the requested cwd through detached tmux launch when an unsupported SHELL value falls back away from rc-driven cwd drift', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-launch-tmux-cwd-'));
    try {
      const home = join(wd, 'home');
      const fakeBin = join(wd, 'bin');
      const fakeCodexPath = join(fakeBin, 'codex');
      const fakePsPath = join(fakeBin, 'ps');
      const fakeTmuxPath = join(fakeBin, 'tmux');
      const tmuxLogPath = join(wd, 'tmux.log');
      const codexLogPath = join(wd, 'codex.log');

      await mkdir(home, { recursive: true });
      await mkdir(fakeBin, { recursive: true });
      await writeFile(join(home, '.profile'), 'cd ..\n');
      await writeFile(join(home, '.zshrc'), 'cd ..\n');
      await writeFile(join(home, '.bashrc'), 'cd ..\n');
      await writeFile(
        fakeCodexPath,
        `#!/bin/sh
printf 'codex:%s\\n' "$*" >> "${codexLogPath}"
printf 'codex-pwd:%s\\n' "$(pwd)" >> "${codexLogPath}"
exit 0
`,
      );
      await chmod(fakeCodexPath, 0o755);
      await writeFile(fakePsPath, '#!/bin/sh\nexit 0\n');
      await chmod(fakePsPath, 0o755);
      await writeFile(
        fakeTmuxPath,
        `#!/bin/sh
printf 'tmux:%s\n' "$*" >> "${tmuxLogPath}"
cmd="$1"
shift || true
case "$cmd" in
  -V)
    printf 'tmux 3.4\\n'
    exit 0
    ;;
  new-session)
    printf '%%12\n'
    exit 0
    ;;
  split-window)
    printf 'hud-pane\\n'
    exit 0
    ;;
  display-message)
    if [ "$1" = '-p' ] && [ "$2" = '#{socket_path}' ]; then
      printf '/tmp/tmux-test.sock\\n'
    else
      printf '0\\n'
    fi
    exit 0
    ;;
  show-options)
    printf 'off\\n'
    exit 0
    ;;
  set-option|set-hook|attach-session|kill-session|run-shell|resize-pane|select-pane)
    exit 0
    ;;
esac
exit 0
`,
      );
      await chmod(fakeTmuxPath, 0o755);
      await wrapFakeTmuxWithDetachedLeader(fakeTmuxPath);

      const result = runOmx(
        wd,
        ['--madmax', '--tmux'],
        {
          HOME: home,
          SHELL: '/definitely/missing-shell',
          PATH: `${fakeBin}:/usr/bin:/bin`,
          OMX_AUTO_UPDATE: '0',
          OMX_NOTIFY_FALLBACK: '0',
          OMX_HOOK_DERIVED_SIGNALS: '0',
          TMUX: '',
          TMUX_PANE: '',
        },
      );

      if (shouldSkipForSpawnPermissions(result.error)) return;
      await waitForPath(`${fakeTmuxPath}.leader-done`);

      const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
      assert.match(tmuxLog, /\/bin\/sh/);
      assert.match(tmuxLog, /__detached-session-leader/);
      assert.equal(result.status, 0, result.error || result.stderr || result.stdout);
    } finally {
      await rm(wd, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
    }
  });

  it('falls back to /bin/sh for detached tmux launch when SHELL drifts to an unsupported path', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-launch-tmux-shell-fallback-'));
    try {
      const home = join(wd, 'home');
      const fakeBin = join(wd, 'bin');
      const fakeCodexPath = join(fakeBin, 'codex');
      const fakePsPath = join(fakeBin, 'ps');
      const fakeTmuxPath = join(fakeBin, 'tmux');
      const tmuxLogPath = join(wd, 'tmux.log');
      const codexLogPath = join(wd, 'codex.log');

      await mkdir(home, { recursive: true });
      await mkdir(fakeBin, { recursive: true });
      await writeFile(join(home, '.profile'), 'cd ..\n');
      await writeFile(
        fakeCodexPath,
        `#!/bin/sh
printf 'codex:%s\\n' "$*" >> "${codexLogPath}"
printf 'codex-pwd:%s\\n' "$(pwd)" >> "${codexLogPath}"
exit 0
`,
      );
      await chmod(fakeCodexPath, 0o755);
      await writeFile(fakePsPath, '#!/bin/sh\nexit 0\n');
      await chmod(fakePsPath, 0o755);
      await writeFile(
        fakeTmuxPath,
        `#!/bin/sh
printf 'tmux:%s\n' "$*" >> "${tmuxLogPath}"
cmd="$1"
shift || true
case "$cmd" in
  -V)
    printf 'tmux 3.4\\n'
    exit 0
    ;;
  new-session)
    printf '%%12\n'
    exit 0
    ;;
  split-window)
    printf 'hud-pane\\n'
    exit 0
    ;;
  display-message)
    if [ "$1" = '-p' ] && [ "$2" = '#{socket_path}' ]; then
      printf '/tmp/tmux-test.sock\\n'
    else
      printf '0\\n'
    fi
    exit 0
    ;;
  show-options)
    printf 'off\\n'
    exit 0
    ;;
  set-option|set-hook|attach-session|kill-session|run-shell|resize-pane|select-pane)
    exit 0
    ;;
esac
exit 0
`,
      );
      await chmod(fakeTmuxPath, 0o755);
      await wrapFakeTmuxWithDetachedLeader(fakeTmuxPath);

      const result = runOmx(
        wd,
        ['--madmax', '--tmux'],
        {
          HOME: home,
          SHELL: '/bin/not-a-real-shell',
          PATH: `${fakeBin}:/usr/bin:/bin`,
          OMX_AUTO_UPDATE: '0',
          OMX_NOTIFY_FALLBACK: '0',
          OMX_HOOK_DERIVED_SIGNALS: '0',
          TMUX: '',
          TMUX_PANE: '',
        },
      );

      if (shouldSkipForSpawnPermissions(result.error)) return;

      const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
      assert.match(tmuxLog, /\/bin\/sh/);
      assert.doesNotMatch(tmuxLog, /not-a-real-shell/);
      assert.match(tmuxLog, /__detached-session-leader/);
      assert.equal(result.status, 0, result.error || result.stderr || result.stdout);
      await waitForPath(`${fakeTmuxPath}.leader-done`);
    } finally {
      await rm(wd, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
    }
  });


  it('keeps finalization authority in the real detached leader process through child exit', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-detached-leader-process-'));
    const home = join(wd, 'home');
    const fakeBin = join(wd, 'bin');
    const fakeChild = join(wd, 'fake-codex.sh');
    const childReady = join(wd, 'child-ready');
    const childRelease = join(wd, 'child-release');
    const childEnv = join(wd, 'child-env');
    const descendantPidPath = join(wd, 'descendant-pid');
    const readyPath = join(wd, '.omx', 'runtime', 'detached-release', 'ready');
    const omxBin = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'dist', 'cli', 'omx.js');
    const sessionId = 'omx-detached-leader-process';
    try {
      await mkdir(home, { recursive: true });
      await mkdir(fakeBin, { recursive: true });
      await writeExecutable(join(fakeBin, 'tmux'), `#!/bin/sh
if [ "$1" = "list-panes" ]; then
  printf '%s\t0\t%s\n' "$TMUX_PANE" "$PPID"
fi
exit 0
`);
      await writeExecutable(fakeChild, `#!/bin/sh\nprintf '%s' "$OMX_NOTIFY_TEMP_CONTRACT" > ${JSON.stringify(childEnv)}\n(sh -c 'trap "" TERM; while :; do sleep 1; done') &\nprintf '%s' "$!" > ${JSON.stringify(descendantPidPath)}\nprintf ready > ${JSON.stringify(childReady)}\nwhile [ ! -f ${JSON.stringify(childRelease)} ]; do sleep 0.02; done\nexit 0\n`);
      const payload = Buffer.from(JSON.stringify({
        cwd: wd,
        sessionName: 'omx-detached-leader-process',
        sessionId,
        codexCmd: fakeChild,
        readyPath,
        preLaunchOptions: {
          notifyTempContract: {
            active: true,
            selectors: ['custom:test-provider'],
            canonicalSelectors: ['custom:test-provider'],
            warnings: [],
            source: 'cli',
          },
          enableNotifyFallbackAuthority: false,
          worktreeDirty: false,
          shouldAttach: true,
        },
      })).toString('base64url');
      const leader = spawn(process.execPath, [omxBin, '__detached-session-leader', payload], {
        cwd: wd,
        env: buildRunOmxEnv({
          HOME: home,
          TMUX: '/tmp/fake-tmux,1,0',
          TMUX_PANE: '%3202',
          PATH: `${fakeBin}:/usr/bin:/bin`,
          OMX_AUTO_UPDATE: '0',
          OMX_NOTIFY_FALLBACK: '0',
          OMX_HOOK_DERIVED_SIGNALS: '0',
        }),
        stdio: ['ignore', 'inherit', 'inherit'],
      });
      await waitForPath(readyPath);
      const ready = JSON.parse(await readFile(readyPath, 'utf-8')) as { nonce: string; sessionId: string; sessionName: string; leaderPid: number };
      await writeFile(`${readyPath}.release`, `${JSON.stringify({ version: 1, kind: 'release', nonce: `${ready.nonce}-foreign`, sessionId: ready.sessionId, sessionName: ready.sessionName, leaderPid: ready.leaderPid })}\n`);
      await new Promise((resolveWait) => setTimeout(resolveWait, 100));
      assert.equal(existsSync(childReady), false);
      await writeFile(`${readyPath}.release`, `${JSON.stringify({ version: 1, kind: 'release', nonce: ready.nonce, sessionId: ready.sessionId, sessionName: ready.sessionName, leaderPid: ready.leaderPid })}\n`);
      await waitForPath(childReady);
      assert.match(await readFile(childEnv, 'utf-8'), /custom:test-provider/);
      await waitForPath(descendantPidPath);
      const descendantPid = Number.parseInt((await readFile(descendantPidPath, 'utf-8')).trim(), 10);
      assert.equal(Number.isSafeInteger(descendantPid) && descendantPid > 0, true);
      assert.equal(existsSync(readyPath), true);
      const sessionState = JSON.parse(await readFile(join(wd, '.omx', 'state', 'session.json'), 'utf-8')) as {
        tmux_session_name?: string;
        tmux_pane_id?: string;
      };
      assert.equal(sessionState.tmux_session_name, 'omx-detached-leader-process');
      assert.equal(sessionState.tmux_pane_id, '%3202');
      assert.equal(existsSync(join(wd, '.omx', 'state', 'detached-active-record.json')), true);
      await writeFile(childRelease, 'release\n');
      const exitCode = await new Promise<number | null>((resolveExit, rejectExit) => {
        leader.once('error', rejectExit);
        leader.once('exit', resolveExit);
      });
      assert.equal(exitCode, 0);
      assert.throws(() => process.kill(descendantPid, 0), (error: unknown) => (error as NodeJS.ErrnoException).code === 'ESRCH');
      const terminalReport = JSON.parse(await readFile(readyPath, 'utf-8')) as {
        version: number;
        kind: string;
        nonce: string;
        sessionId: string;
        sessionName: string;
        paneId: string;
        leaderPid: number;
        finalized: boolean;
      };
      assert.deepEqual(terminalReport, {
        version: 1,
        kind: 'terminal',
        nonce: ready.nonce,
        sessionId: ready.sessionId,
        sessionName: ready.sessionName,
        leaderPid: ready.leaderPid,
        paneId: '%3202',
        finalized: true,
        exitStatus: 0,
      });
      assert.equal(existsSync(join(wd, '.omx', 'state', 'session.json')), false);
      assert.equal(existsSync(join(wd, '.omx', 'state', 'detached-active-record.json')), false);
      assert.equal(existsSync(readyPath), true);
      await rm(readyPath, { force: true });
      assert.match(await readFile(join(wd, '.omx', 'logs', 'session-history.jsonl'), 'utf-8'), new RegExp(sessionId));
    } finally {
      await rm(wd, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
    }
  });

  it('returns the attached client to the shell with the child status after a normal detached child exit', async (t) => {
    if (!skipUnlessPrivateRealTmux(t)) return;
    if (!skipUnlessScriptAvailable(t)) return;
    const wd = await mkdtemp(join(tmpdir(), 'omx-launch-detached-e2e-'));
    try {
      await withTempTmuxSession(async (fixture) => {
        const home = join(wd, 'home');
        const bin = join(wd, 'bin');
        await mkdir(home, { recursive: true });
        await mkdir(bin, { recursive: true });
        // The PTY is required for detached attach behavior, but it would also
        // trigger OMX's unrelated one-time interactive star prompt. Mark it
        // handled so this harness deterministically exercises only launch exit.
        await mkdir(join(home, '.omx', 'state'), { recursive: true });
        await writeFile(join(home, '.omx', 'state', 'star-prompt.json'), '{"prompted_at":"2026-01-01T00:00:00.000Z"}\n');
        await fixture.createPathShim(bin);
        const omxBin = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'dist', 'cli', 'omx.js');
        const runPtyLaunch = (childExitStatus: number, remainOnExit: string): { status: number | null; output: string; error: string } => {
          writeFileSync(join(bin, 'codex'), `#!/bin/sh\nsleep 1\nexit ${childExitStatus}\n`, { mode: 0o755 });
          // Simulate a user tmux config that would retain the dead leader pane.
          fixture.run(['set-option', '-g', 'remain-on-exit', remainOnExit]);
          const envPrefix = [
            'unset TMUX TMUX_PANE',
            'export OMX_TEST_DETACHED_TRACE=1',
            `export OMX_TEST_DETACHED_TRACE_PATH=${JSON.stringify(join(wd, 'detached-trace.log'))}`,
            `export HOME=${JSON.stringify(home)}`,
            `export PATH=${JSON.stringify(bin)}:$PATH`,
            'export OMX_AUTO_UPDATE=0',
            'export OMX_NOTIFY_FALLBACK=0',
            'export OMX_HOOK_DERIVED_SIGNALS=0',
            'export TERM=xterm-256color',
          ].join('; ');
          const command = `${envPrefix}; cd ${JSON.stringify(wd)} || exit 125; ${JSON.stringify(process.execPath)} ${JSON.stringify(omxBin)} --tmux ${JSON.stringify('e2e prompt')}; child_status=$?; printf '\n%s:%s\n' 'omx-follow-up' "$child_status"; exit "$child_status"`;
          if (process.platform === 'darwin') {
            const result = fixture.runPtyResult(command, { pollLimit: DARWIN_PTY_FINALIZATION_POLL_LIMIT });
            let diagnostics = '';
            if (result.error) {
              const sessions = fixture.runResult(['list-sessions', '-F', '#{session_name}']);
              for (const session of sessions.stdout.split('\n').filter((name) => name.startsWith('omx-'))) {
                const panes = fixture.runResult([
                  'list-panes', '-t', session, '-F', '#{pane_id}\t#{pane_dead}\t#{pane_dead_status}\t#{pane_pid}\t#{pane_current_command}\t#{@omx_instance_id}\t#{@omx_hud_owner}',
                ]);
                diagnostics += `\n[${session}]\n${panes.stdout}`;
                for (const paneLine of panes.stdout.split('\n').filter(Boolean)) {
                  const [paneId] = paneLine.split('\t', 1);
                  if (!paneId) continue;
                  diagnostics += `\n[${paneLine}]\n${fixture.runResult(['capture-pane', '-p', '-t', paneId, '-S', '-']).stdout}`;
                }
              }
              const tracePath = join(wd, 'detached-trace.log');
              if (existsSync(tracePath)) diagnostics += `\n[detached-trace]\n${readFileSync(tracePath, 'utf-8')}`;
            }
            return { status: result.status, output: `${result.stdout}\n${result.stderr}${diagnostics}`, error: result.error };
          }
          const ptyCommand = buildPtyScriptCommand(command);
          const result = spawnSync(
            ptyCommand.executable,
            ptyCommand.args,
            {
              encoding: 'utf-8',
              timeout: 120_000,
              killSignal: 'SIGKILL',
              env: buildRunOmxEnv({ TMUX: '', TMUX_PANE: '' }),
            },
          );
          return { status: result.status, output: `${result.stdout || ''}\n${result.stderr || ''}`, error: result.error?.message ?? '' };
        };
        const listOmxSessions = (): string[] => fixture.run(['list-sessions', '-F', '#{session_name}'])
          .split('\n')
          .filter((name) => name.startsWith('omx-') && name !== fixture.sessionName);

        const zero = runPtyLaunch(0, 'on');
        assert.equal(zero.error, '', `zero-status PTY capture and cleanup must succeed: ${zero.error}\n${zero.output}`);
        assert.equal(zero.status, 0, `zero-status attached launch must return to the shell successfully:\n${zero.output}`);
        assert.match(zero.output, /omx-follow-up:0/, `zero-status launch must leave a usable shell for a follow-up command:\n${zero.output}`);
        assert.deepEqual(listOmxSessions(), [], 'zero-status exit must destroy the owned detached session despite remain-on-exit=on');

        const seven = runPtyLaunch(7, 'failed');
        assert.equal(seven.error, '', `nonzero-status PTY capture and cleanup must succeed: ${seven.error}\n${seven.output}`);
        assert.equal(seven.status, 7, `nonzero child status must propagate to the invoking shell:\n${seven.output}`);
        assert.match(seven.output, /omx-follow-up:7/, `nonzero launch must leave a usable shell for a follow-up command:\n${seven.output}`);
        assert.deepEqual(listOmxSessions(), [], 'nonzero exit must destroy the owned detached session despite remain-on-exit=failed');
      });
    } finally {
      await rm(wd, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
    }
  });
});
