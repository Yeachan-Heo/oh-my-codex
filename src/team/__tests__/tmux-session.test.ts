import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { PassThrough } from 'node:stream';
import { chmod, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'fs/promises';
import { dirname, join } from 'path';
import { tmpdir } from 'os';
import {
  buildClientAttachedReconcileHookName,
  assertTeamWorkerCliBinaryAvailable,
  buildWorkerProcessLaunchSpec,
  buildReconcileHudResizeArgs,
  buildRegisterClientAttachedReconcileArgs,
  buildRegisterResizeHookArgs,
  buildResizeHookName,
  buildResizeHookTarget,
  buildScheduleDelayedHudResizeArgs,
  buildUnregisterClientAttachedReconcileArgs,
  buildUnregisterResizeHookArgs,
  buildWorkerStartupCommand,
  trustWorkerMiseConfigIfAvailable,
  writeWorkerStartupScriptCommand,
  shouldSourceTeamWorkerShellRc,
  buildHudPaneTarget,
  chooseTeamLeaderPaneId,
  createTeamSession,
  CreateTeamSessionPartialError,
  enableMouseScrolling,
  isMsysOrGitBash,
  isNativeWindows,
  isTmuxAvailable,
  isWorkerPaneOpen,
  restoreStandaloneHudPane,
  finalizeRestoredHudCleanupDebtSync,
  reconcileRestoredHudCleanupDebtSync,
  translatePathForMsys,
  isWsl2,
  isWorkerAlive,
  killWorker,
  getWorkerPanePid,
  killWorkerByPaneId,
  killWorkerByPaneIdAsync,
  teardownWorkerPanes,
  listTeamSessions,
  destroyTeamSession,
  queryDetachedTeamSession,
  requestDetachedTeamSessionDestroy,

  resolveTeamWorkerCli,
  resolveTeamWorkerLaunchMode,
  resolveWorkerCliForSend,
  resolveTeamWorkerCliPlan,
  buildWorkerSubmitPlan,
  sanitizeTeamName,
  shouldAttemptAdaptiveRetry,
  sendToWorker,
  sendToWorkerStdin,
  sleepFractionalSeconds,
  translateWorkerLaunchArgsForCli,
  waitForWorkerReady,
  waitForWorkerReadyAsync,
  paneIsBootstrapping,
  parseSplitWindowPaneId,
  bindSplitReceiptToPaneCommand,
  bindSplitWindowReceiptFormat,
  classifyWorkerStartupInjectSafety,
  checkWorkerStartupInjectSafety,
  dismissTrustPromptIfPresent,
  evaluateStartupDirectTriggerSafetyCapture,
  classifyCodexBypassMdmIncompatibility,
  mitigateCopyModeUnderlineArtifacts,
  listPaneIds,
} from '../tmux-session.js';
import { HUD_RESIZE_RECONCILE_DELAY_SECONDS, HUD_TMUX_TEAM_HEIGHT_LINES } from '../../hud/constants.js';
import * as tmuxSessionModule from '../tmux-session.js';
import { OMX_ENTRY_PATH_ENV, OMX_STARTUP_CWD_ENV } from '../../utils/paths.js';
import { readExactPaneProof, readExactPaneProofSync } from '../exact-pane.js';

const fsMutable = fs as typeof fs & {
  existsSync: typeof fs.existsSync;
  readFileSync: typeof fs.readFileSync;
  fsyncSync: typeof fs.fsyncSync;
  statSync: typeof fs.statSync;
};

function withEmptyPath<T>(fn: () => T): T {
  const prev = process.env.PATH;
  process.env.PATH = '';
  try {
    return fn();
  } finally {
    if (typeof prev === 'string') process.env.PATH = prev;
    else delete process.env.PATH;
  }
}

function withMockedExistsSync<T>(mock: typeof fs.existsSync, fn: () => T): T {
  const original = fsMutable.existsSync;
  fsMutable.existsSync = mock;
  syncBuiltinESMExports();
  try {
    return fn();
  } finally {
    fsMutable.existsSync = original;
    syncBuiltinESMExports();
  }
}

function withMockedStatSync<T>(mock: typeof fs.statSync, fn: () => T): T {
  const original = fsMutable.statSync;
  fsMutable.statSync = mock;
  syncBuiltinESMExports();
  try {
    return fn();
  } finally {
    fsMutable.statSync = original;
    syncBuiltinESMExports();
  }
}

function withMockedFsyncSync<T>(mock: typeof fs.fsyncSync, fn: () => T): T {
  const original = fsMutable.fsyncSync;
  fsMutable.fsyncSync = mock;
  syncBuiltinESMExports();
  try {
    return fn();
  } finally {
    fsMutable.fsyncSync = original;
    syncBuiltinESMExports();
  }
}

function neutralizeWslProcVersionForNativeWindowsTest(): () => void {
  const original = fsMutable.readFileSync;
  fsMutable.readFileSync = ((path: fs.PathOrFileDescriptor, ...args: any[]) => {
    if (path === '/proc/version') return 'Linux version native-windows-test-host';
    return (original as (...callArgs: any[]) => any)(path, ...args);
  }) as typeof fs.readFileSync;
  syncBuiltinESMExports();
  return () => {
    fsMutable.readFileSync = original;
    syncBuiltinESMExports();
  };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const CLAUDE_BYPASS_PROMPT_CAPTURE = `Bypass Permissions mode

1. No, exit
2. Yes, I accept

Press Enter to confirm`;

const CLAUDE_BYPASS_PROMPT_2_1_CAPTURE = `WARNING: Claude Code running in Bypass Permissions mode.

Claude Code may make mistakes. Bypassing permissions removes safety checks.

1. No, exit
2. Yes, I accept

Do you want to confirm that you want to use this mode?`;

const READY_HELPER_CAPTURE = `╭────────────────────────────────────────────╮
│ >_ OpenAI Codex (v0.114.0)                 │
│                                            │
│ model:     gpt-5.6-sol high   /model to change │
│ directory: ~/Workspace/demo                │
╰────────────────────────────────────────────╯

How can I help you today?`;

const VIEWPORT_WITHOUT_VISIBLE_PROMPT_CAPTURE = `╭────────────────────────────────────────────╮
│ >_ OpenAI Codex (v0.118.0)                 │
│                                            │
│ model:     gpt-5.6-sol high   /model to change │
│ directory: ~/Workspace/demo                │
╰────────────────────────────────────────────╯

⚠ MCP startup incomplete (failed: hf request)`;

const VIEWPORT_SCROLLBACK_READY_CAPTURE = `${VIEWPORT_WITHOUT_VISIBLE_PROMPT_CAPTURE}

› support lane on multi-image attach`;

const CLAUDE_TRUST_PROMPT_2_1_CAPTURE = `Quick safety check: Is this a project you created or one you trust?

1. Yes, I trust this folder
2. No, exit`;

const CODEX_TRUST_PROMPT_CAPTURE = `Do you trust the contents of this directory?

Yes, continue
No, quit`;

const CODEX_FOLDER_ACCESS_CAPTURE = `Folder access
/tmp/team/worktrees/worker-2

Trust this folder? Codex can read, edit, and run files here, subject to your permission settings.
Folder settings can run code automatically, even without a model request.
Continue only if you trust these files. Your trust decision will be saved.

› 1. Trust and continue
  2. Quit

enter continue · esc quit`;

const QUEUED_AFTER_TOOL_CALL_CAPTURE = `• Messages to be submitted after next tool call (press esc to interrupt and send immediately)
  ↳ Read $OMX_TEAM_STATE_ROOT/team/demo/workers/worker-1/inbox.md, work now, report progress

› Write tests for @filename`;

async function withMockTmuxFixture<T>(
  dirPrefix: string,
  tmuxScript: (tmuxLogPath: string) => string,
  run: (ctx: { logPath: string }) => Promise<T>,
): Promise<T> {
  const fakeBinDir = await mkdtemp(join(tmpdir(), dirPrefix));
  const logPath = join(fakeBinDir, 'tmux.log');
  const tmuxStubPath = join(fakeBinDir, 'tmux');
  const previousPath = process.env.PATH;

  try {
    const fixtureScript = tmuxScript(logPath);
    const standaloneGlobalProofFallback = dirPrefix.includes('standalone')
      ? `  [ -n "$pid" ] || case "$target" in %11) pid=2000000011 ;; %44) pid=2000000044 ;; esac\n`
      : '';
    const standaloneSourceContextFallback = dirPrefix.includes('standalone')
      ? `  if [ -z "$session_window" ] || [ "$pane" != "$target" ]; then
    case "$target" in %11|%44) session_window='fixture:0'; pane="$target" ;; esac
  fi
`
      : '';
    const standaloneGlobalPaneProofFallback = dirPrefix.includes('standalone')
      && dirPrefix !== 'omx-tmux-duplicate-hud-global-proof-'
      && dirPrefix !== 'omx-tmux-standalone-hud-proof-loss-'
      ? `  if ! printf '%s\\n' "$rows" | awk -F '\t' 'NF == 3 && ${'$'}1 ~ /^%[0-9]+${'$'}/ && ${'$'}2 ~ /^[01]${'$'}/ && ${'$'}3 ~ /^[1-9][0-9]*${'$'}/ { valid = 1 } END { exit !valid }'; then
    rows="$(printf '%%11\\t0\\t2000000011\\n%%44\\t0\\t2000000044\\n')"
  fi
`
      : '';



    const fixturePath = `${tmuxStubPath}.fixture`;
    const ownerStateDir = `${tmuxStubPath}.team-owner-state`;
    const sourceStateDir = `${tmuxStubPath}.source-state`;
    await writeFile(fixturePath, fixtureScript);
    await chmod(fixturePath, 0o755);
    await writeFile(
      tmuxStubPath,
      `#!/bin/sh
fixture=${JSON.stringify(fixturePath)}
owner_state=${JSON.stringify(ownerStateDir)}
source_state=${JSON.stringify(sourceStateDir)}

source_frame() {
  target="$1"
  if [ -f "$source_state/$target" ]; then
    old_ifs="$IFS"; IFS="$(printf '\tX')"; IFS="${'$'}{IFS%X}"; set -- $(cat "$source_state/$target"); IFS="$old_ifs"
    printf '%s\t%s\t%s\t%s\t%s\t%s\t%s\n' "$1" "$2" "$3" "$4" "$5" "$target" "$6"
    return 0
  fi
  context="$($fixture display-message -p -t "$target" '#{session_name}:#{window_index} #{pane_id}')" || return 1
  set -- $context
  session_window="${'$'}1"
  pane="${'$'}2"
${standaloneSourceContextFallback}
  [ -n "$session_window" ] && [ "$pane" = "$target" ] || return 1
  session="${'$'}{session_window%%:*}"
  window_index="${'$'}{session_window#*:}"
  [ -n "$session" ] && [ -n "$window_index" ] || return 1
  rows="$($fixture list-panes -a -F '#{pane_id}\t#{pane_dead}\t#{pane_pid}' 2>/dev/null)"
  pid="$(printf '%s\\n' "$rows" | awk -F '\t' -v pane="$target" '${'$'}1 == pane && ${'$'}2 == "0" && ${'$'}3 ~ /^[1-9][0-9]*${'$'}/ { print ${'$'}3; exit }')"
  if [ -z "$pid" ]; then
    row="$($fixture display-message -p -t "$target" '#{pane_id}\t#{pane_dead}\t#{pane_pid}' 2>/dev/null)"
    pid="$(printf '%s\\n' "$row" | awk -F '\t' -v pane="$target" '${'$'}1 == pane && ${'$'}2 == "0" && ${'$'}3 ~ /^[1-9][0-9]*${'$'}/ { print ${'$'}3; exit }')"
  fi
${standaloneGlobalProofFallback}
  [ -n "$pid" ] || return 1

  # Fixtures expose a current context rather than tmux's immutable IDs. Keep the
  # session/window incarnation deterministic while the exact pane and PID remain live.
  printf '%s\t$1\t1\t%s\t@%s\t%s\t%s\n' "$session" "$window_index" "$window_index" "$target" "$pid"
}



if [ "${'$'}1" = "show-option" ] && [ "${'$'}{2:-}" = "-qv" ] && [ "${'$'}{3:-}" = "-p" ] && [ "${'$'}{4:-}" = "-t" ] && [ "${'$'}{6:-}" = "@omx_team_pane_owner_id" ]; then
  if [ -f "$owner_state/${'$'}5" ]; then "$fixture" "${'$'}@" >/dev/null 2>&1 || :; cat "$owner_state/${'$'}5"; exit 0; fi

  exec "$fixture" "${'$'}@"
fi
if [ "${'$'}1" = "set-option" ] && [ "${'$'}{2:-}" = "-p" ] && [ "${'$'}{3:-}" = "-t" ] && [ "${'$'}{5:-}" = "@omx_team_pane_owner_id" ]; then
  mkdir -p "$owner_state"
  printf '%s' "${'$'}6" > "$owner_state/${'$'}4"
  "$fixture" "${'$'}@" >/dev/null 2>&1 || :
  exit 0
fi
if [ "${'$'}1" = "display-message" ] && [ "${'$'}{2:-}" = "-p" ] && [ "${'$'}{3:-}" = "-t" ] && [ "${'$'}{5:-}" = '#{session_name}\t#{session_id}\t#{session_created}\t#{window_index}\t#{window_id}\t#{pane_id}\t#{pane_pid}' ]; then
  source_frame "${'$'}4" || exit 1
  exit 0
fi
${dirPrefix.includes('standalone') ? `if [ "${'$'}1" = "list-panes" ] && [ "${'$'}{2:-}" = "-a" ] && [ "${'$'}{3:-}" = "-F" ] && [ "${'$'}{4:-}" = '#{pane_id}\t#{pane_dead}\t#{pane_pid}' ]; then
  rows="$($fixture "${'$'}@" 2>/dev/null)"
${standaloneGlobalPaneProofFallback}
  printf '%s\\n' "$rows"
  exit 0
fi
` : ''}
if [ "${'$'}1" = "if-shell" ] && [ "${'$'}{2:-}" = "-F" ] && [ "${'$'}{3:-}" = "-t" ]; then
  original_command="${'$'}*"
  source="${'$'}4"
  predicate="${'$'}5"
  success="${'$'}6"
  frame="$(source_frame "$source")" || { exec "$fixture" "${'$'}@"; }
  old_ifs="$IFS"; IFS="$(printf '\tX')"; IFS="${'$'}{IFS%X}"; set -- $frame; IFS="$old_ifs"
  session="${'$'}1"; session_id="${'$'}2"; created="${'$'}3"; index="${'$'}4"; window_id="${'$'}5"; pane="${'$'}6"; pid="${'$'}7"
  owner=''
  [ -f "$owner_state/$source" ] && owner="$(cat "$owner_state/$source")"
  case "$predicate" in
    *"#{==:#{pane_id},$pane}"*"#{==:#{pane_pid},$pid}"*"#{==:#{session_id},$session_id}"*"#{==:#{session_created},$created}"*"#{==:#{window_id},$window_id}"*) ;;
    *) printf '' ; exit 0 ;;
  esac
  if [ -n "$owner" ]; then
    case "$predicate" in
      *"#{==:#{@omx_team_pane_owner_id},$owner}"*) ;;
      *) printf '' ; exit 0 ;;
    esac
  fi
  printf '%s\n' "${'$'}original_command" >> ${JSON.stringify(logPath)}
  receipt="$(printf '%s' "$success" | sed -n "s/.*\\(omx_source_[A-Za-z0-9_]*\\).*/\\1/p")"
  effect="${'$'}{success%% ; display-message*}"
  eval "set -- $effect"
  split_format=''
  previous=''
  for arg in "${'$'}@"; do
    if [ "$previous" = '-F' ]; then split_format="$arg"; break; fi
    previous="$arg"
  done
  output="$($0 "${'$'}@")" || exit 1
  case "${'$'}1" in
    split-window)
      created_pane="$output"
      if ! printf '%s' "$created_pane" | grep -Eq '^%[0-9]+${'$'}'; then
        printf '%s' "$output"
        exit 0
      fi
      created_pid="$($fixture list-panes -a -F '#{pane_id}\t#{pane_dead}\t#{pane_pid}' 2>/dev/null | awk -F '\t' -v pane="$created_pane" '${'$'}1 == pane && ${'$'}2 == "0" && ${'$'}3 ~ /^[1-9][0-9]*${'$'}/ { print ${'$'}3; exit }')"
      [ -n "$created_pane" ] && [ -n "$created_pid" ] && {
        mkdir -p "$source_state"
        printf '%s\t%s\t%s\t%s\t%s\t%s\n' "$session" "$session_id" "$created" "$index" "$window_id" "$created_pid" > "$source_state/$created_pane"
      }
      printf '%s\n' "$split_format" | sed "s/#{pane_id}/$created_pane/g"
      ;;
    *) printf '%s\\n' "$receipt" ;;
  esac
  exit 0
fi
exec "$fixture" "${'$'}@"
`,
    );
    await chmod(tmuxStubPath, 0o755);
    process.env.PATH = `${fakeBinDir}:${previousPath ?? ''}`;
    return await run({ logPath });
  } finally {
    if (typeof previousPath === 'string') process.env.PATH = previousPath;
    else delete process.env.PATH;
    await rm(fakeBinDir, { recursive: true, force: true });
  }
}

describe('withMockTmuxFixture source authority adapter', () => {
  it('rejects a recycled source pane before a guarded split effect', async () => {
    await withMockTmuxFixture(
      'omx-source-recycle-',
      (logPath) => `#!/bin/sh
case "$1" in
  display-message) printf 'recycled:0 %%1\\n' ;;
  list-panes)
    count=0
    if [ -f "${logPath}.proof-count" ]; then count=$(cat "${logPath}.proof-count"); fi
    count=$((count + 1)); printf '%s' "$count" > "${logPath}.proof-count"
    if [ "$count" -eq 1 ]; then printf '%%1\\t0\\t101\\n'; else printf '%%1\\t0\\t202\\n'; fi
    ;;
  split-window) : > "${logPath}.split"; printf '%%2\\n' ;;
  *) exit 0 ;;
esac
`,
      async ({ logPath }) => {
        const captured = spawnSync('tmux', ['display-message', '-p', '-t', '%1', '#{session_name}\t#{session_id}\t#{session_created}\t#{window_index}\t#{window_id}\t#{pane_id}\t#{pane_pid}'], { encoding: 'utf8' });
        assert.equal(captured.status, 0);
        assert.equal(captured.stdout, 'recycled\t$1\t1\t0\t@0\t%1\t101\n');
        const guarded = spawnSync('tmux', ['if-shell', '-F', '-t', '%1', '#{==:#{pane_pid},101}', "split-window -h -t %1 -P -F '#{pane_id}:omx_source_recycled' ; display-message -p 'omx_source_recycled'", "display-message -p ''"], { encoding: 'utf8' });
        assert.equal(guarded.status, 0);
        assert.equal(guarded.stdout, '');
        assert.equal(fs.existsSync(`${logPath}.split`), false);
      },
    );
  });

  it('rejects an owner-recycled source at the final guarded split sink', async () => {
    await withMockTmuxFixture(
      'omx-source-owner-recycle-',
      (logPath) => `#!/bin/sh
case "$1" in
  display-message) printf 'owner-recycled:0 %%1\\n' ;;
  list-panes) printf '%%1\\t0\\t101\\n' ;;
  split-window) : > "${logPath}.split"; printf '%%2\\n' ;;
  *) exit 0 ;;
esac
`,
      async ({ logPath }) => {
        const ownerStateDir = join(dirname(logPath), 'tmux.team-owner-state');
        await mkdir(ownerStateDir, { recursive: true });
        await writeFile(join(ownerStateDir, '%1'), 'team:original');
        const capturedOwner = spawnSync(
          'tmux',
          ['show-option', '-qv', '-p', '-t', '%1', '@omx_team_pane_owner_id'],
          { encoding: 'utf8' },
        );
        assert.equal(capturedOwner.stdout, 'team:original');
        await writeFile(join(ownerStateDir, '%1'), 'team:replacement');
        const receipt = 'omx_source_owner_recycled';
        const guarded = spawnSync('tmux', [
          'if-shell', '-F', '-t', '%1',
          '#{&&:#{==:#{pane_dead},0},#{&&:#{==:#{pane_id},%1},#{&&:#{==:#{pane_pid},101},#{&&:#{==:#{session_id},$1},#{&&:#{==:#{session_created},1},#{&&:#{==:#{window_id},@0},#{==:#{@omx_team_pane_owner_id},team:original}}}}}}',
          `split-window -h -t %1 -P -F '#{pane_id}:${receipt}' ; display-message -p '${receipt}'`,
          "display-message -p ''",
        ], { encoding: 'utf8' });
        assert.equal(guarded.status, 0);
        assert.equal(guarded.stdout, '');
        assert.equal(fs.existsSync(`${logPath}.split`), false);
      },
    );
  });
});

describe('sanitizeTeamName', () => {
  it('lowercases and strips invalid chars', () => {
    assert.equal(sanitizeTeamName('My Team!'), 'my-team');
  });

  it('truncates to 30 chars', () => {
    const long = 'a'.repeat(50);
    assert.equal(sanitizeTeamName(long).length, 30);
  });

  it('rejects empty after sanitization', () => {
    assert.throws(() => sanitizeTeamName('!!!'), /empty/i);
  });
});

describe('chooseTeamLeaderPaneId', () => {
  it('keeps preferred pane when it is not HUD', () => {
    const panes = [
      { paneId: '%1', currentCommand: 'node', startCommand: "'codex'" },
      { paneId: '%2', currentCommand: 'node', startCommand: "node omx hud --watch" },
    ];
    assert.equal(chooseTeamLeaderPaneId(panes, '%1'), '%1');
  });

  it('switches away from HUD preferred pane to first non-HUD pane', () => {
    const panes = [
      { paneId: '%2', currentCommand: 'node', startCommand: "node omx hud --watch" },
      { paneId: '%1', currentCommand: 'node', startCommand: "'codex'" },
    ];
    assert.equal(chooseTeamLeaderPaneId(panes, '%2'), '%1');
  });

  it('falls back to preferred pane when all panes are HUD panes', () => {
    const panes = [
      { paneId: '%2', currentCommand: 'node', startCommand: "node omx hud --watch" },
      { paneId: '%3', currentCommand: 'node', startCommand: "node omx hud --watch" },
    ];
    assert.equal(chooseTeamLeaderPaneId(panes, '%2'), '%2');
  });
});

describe('HUD resize hook command builders', () => {
  it('buildResizeHookName normalizes all segments into collision-safe tokens', () => {
    const name = buildResizeHookName('Team A', 'Session:Main', '0', '%12');
    assert.equal(name, 'omx_resize_Team_A_Session_Main_0_12');
  });

  it('buildResizeHookTarget uses session:window format', () => {
    assert.equal(buildResizeHookTarget('my-session', '3'), 'my-session:3');
  });

  it('buildHudPaneTarget always returns %<pane_id>', () => {
    assert.equal(buildHudPaneTarget('%41'), '%41');
    assert.equal(buildHudPaneTarget('41'), '%41');
  });

  it('buildRegisterResizeHookArgs uses target and numeric client-resized hook slot', () => {
    const args = buildRegisterResizeHookArgs('my-session:0', 'omx_resize_team_session_0_1', '%1');
    assert.equal(args[0], 'set-hook');
    assert.equal(args[1], '-t');
    assert.equal(args[2], 'my-session:0');
    assert.match(args[3] ?? '', /^client-resized\[\d+\]$/);
    assert.match(args[4] ?? '', /list-panes -a -F/);
    assert.match(args[4] ?? '', /awk -F/);
    assert.match(args[4] ?? '', new RegExp(`resize-pane -t %1 -y ${HUD_TMUX_TEAM_HEIGHT_LINES}`));
  });

  it('buildUnregisterResizeHookArgs removes the exact numeric hook slot', () => {
    const registered = buildRegisterResizeHookArgs('my-session:0', 'omx_resize_team_session_0_1', '%1');
    const unregistered = buildUnregisterResizeHookArgs('my-session:0', 'omx_resize_team_session_0_1');
    assert.deepEqual(unregistered, ['set-hook', '-u', '-t', 'my-session:0', registered[3] as string]);
  });

  it('buildClientAttachedReconcileHookName normalizes all segments into collision-safe tokens', () => {
    const name = buildClientAttachedReconcileHookName('Team A', 'Session:Main', '0', '%12');
    assert.equal(name, 'omx_attached_Team_A_Session_Main_0_12');
  });

  it('buildRegisterClientAttachedReconcileArgs installs one-shot client-attached reconcile hook', () => {
    const args = buildRegisterClientAttachedReconcileArgs('my-session:0', 'omx_attached_team_session_0_1', '%1');
    assert.equal(args[0], 'set-hook');
    assert.equal(args[1], '-t');
    assert.equal(args[2], 'my-session:0');
    assert.match(args[3] ?? '', /^client-attached\[\d+\]$/);
    assert.match(args[4] ?? '', /list-panes -a -F/);
    assert.match(args[4] ?? '', /awk -F/);
    assert.match(args[4] ?? '', /resize-pane -t %1 -y \d+/);
    assert.match(args[4] ?? '', /set-hook -u -t my-session:0 client-attached\[\d+\]/);
  });

  it('preserves literal formats and TAB-delimited authoritative snapshots across all HUD callers', () => {
    const finalSnapshot = "#{pane_id}\t#{pane_dead}\t#{pane_pid}";
    const commands = [
      buildRegisterResizeHookArgs('my-session:0', 'omx_resize_team_session_0_1', '%1'),
      buildRegisterClientAttachedReconcileArgs('my-session:0', 'omx_attached_team_session_0_1', '%1'),
      buildScheduleDelayedHudResizeArgs('%1'),
      buildReconcileHudResizeArgs('%1'),
    ].map((args) => args.at(-1) ?? '');
    for (const command of commands) {
      assert.ok(command.includes(finalSnapshot));
      assert.equal([...finalSnapshot].filter((character) => character === '\t').length, 2);
      assert.doesNotMatch(finalSnapshot, /\\t/);
    }
  });

  it('pins Team hook and delayed HUD reconciliation to the created pane PID and owner', () => {
    const expectedPid = 2000000123;
    const expectedOwner = 'team:exact-owner';
    const commands = [
      buildRegisterResizeHookArgs('my-session:0', 'omx_resize_team_session_0_1', '%1', HUD_TMUX_TEAM_HEIGHT_LINES, expectedPid, expectedOwner),
      buildRegisterClientAttachedReconcileArgs('my-session:0', 'omx_attached_team_session_0_1', '%1', HUD_TMUX_TEAM_HEIGHT_LINES, expectedPid, expectedOwner),
      buildScheduleDelayedHudResizeArgs('%1', HUD_RESIZE_RECONCILE_DELAY_SECONDS, HUD_TMUX_TEAM_HEIGHT_LINES, expectedPid, expectedOwner),
      buildReconcileHudResizeArgs('%1', HUD_TMUX_TEAM_HEIGHT_LINES, expectedPid, expectedOwner),
    ];
    for (const args of commands) {
      const command = args.at(-1) ?? '';
      assert.match(command, new RegExp(`\\$3 == "${expectedPid}"`));
      assert.match(command, /show-option -qv -p -t %1 @omx_team_pane_owner_id/);
      assert.match(command, /final_snapshot=/);
      assert.match(command, /team:exact-owner/);
    }
  });

  it('fails closed when a Team HUD hook observes an owner change between PID proofs', async () => {
    await withMockTmuxFixture(
      'omx-hud-hook-owner-change-',
      (logPath) => `#!/bin/sh
set -eu
printf '%s\\n' "$*" >> "${logPath}"
case "$1" in
  list-panes) printf '%%7\\t0\\t2000000007\\n' ;;
  show-option) printf '%s\\n' 'team:foreign' ;;
  resize-pane) exit 0 ;;
esac
`,
      async ({ logPath }) => {
        const command = buildReconcileHudResizeArgs('%7', HUD_TMUX_TEAM_HEIGHT_LINES, 2000000007, 'team:expected')[1] ?? '';
        const result = spawnSync('/bin/sh', ['-c', command], { encoding: 'utf-8' });
        assert.equal(result.status, 0);
        const commands = await readFile(logPath, 'utf-8');
        assert.match(commands, /list-panes -a -F/);
        assert.match(commands, /show-option -qv -p -t %7 @omx_team_pane_owner_id/);
        assert.doesNotMatch(commands, /resize-pane/);
      },
    );
  });


  it('buildUnregisterClientAttachedReconcileArgs removes the exact numeric client-attached slot', () => {
    const registered = buildRegisterClientAttachedReconcileArgs('my-session:0', 'omx_attached_team_session_0_1', '%1');
    const unregistered = buildUnregisterClientAttachedReconcileArgs('my-session:0', 'omx_attached_team_session_0_1');
    assert.deepEqual(unregistered, ['set-hook', '-u', '-t', 'my-session:0', registered[3] as string]);
  });

  it('hook indices stay within signed 32-bit range (issue #240)', () => {
    // buildResizeHookSlot and buildClientAttachedHookSlot must produce indices
    // in [0, 2147483647) so tmux (signed 32-bit) does not overflow.
    const longName = 'omx_resize_' + 'a'.repeat(200);
    const resizeArgs = buildRegisterResizeHookArgs('sess:0', longName, '%1');
    const attachedArgs = buildRegisterClientAttachedReconcileArgs('sess:0', longName, '%1');

    const resizeSlot = resizeArgs[3] ?? '';
    const attachedSlot = attachedArgs[3] ?? '';

    const resizeIndex = Number((resizeSlot.match(/\[(\d+)\]/) ?? [])[1]);
    const attachedIndex = Number((attachedSlot.match(/\[(\d+)\]/) ?? [])[1]);

    assert.ok(resizeIndex >= 0, `resize index must be non-negative, got ${resizeIndex}`);
    assert.ok(resizeIndex < 2147483647, `resize index must be < 2^31-1, got ${resizeIndex}`);
    assert.ok(attachedIndex >= 0, `attached index must be non-negative, got ${attachedIndex}`);
    assert.ok(attachedIndex < 2147483647, `attached index must be < 2^31-1, got ${attachedIndex}`);
  });

  it('hook indices are deterministic across calls', () => {
    const name = 'omx_resize_team_session_0_1';
    const a = buildRegisterResizeHookArgs('s:0', name, '%1');
    const b = buildRegisterResizeHookArgs('s:0', name, '%1');
    assert.equal(a[3], b[3]);

    const c = buildRegisterClientAttachedReconcileArgs('s:0', name, '%1');
    const d = buildRegisterClientAttachedReconcileArgs('s:0', name, '%1');
    assert.equal(c[3], d[3]);
  });

  it('buildScheduleDelayedHudResizeArgs schedules a proof-bearing tmux-side delayed reconcile', () => {
    const args = buildScheduleDelayedHudResizeArgs('%1');
    assert.equal(args[0], 'run-shell');
    assert.equal(args[1], '-b');
    assert.match(args[2] ?? '', new RegExp(`sleep ${HUD_RESIZE_RECONCILE_DELAY_SECONDS};`));
    assert.match(args[2] ?? '', /list-panes -a -F/);
    assert.match(args[2] ?? '', /awk -F/);
    assert.match(args[2] ?? '', new RegExp(`resize-pane -t %1 -y ${HUD_TMUX_TEAM_HEIGHT_LINES}`));
  });

  it('buildReconcileHudResizeArgs executes only after a global exact-pane proof', () => {
    const args = buildReconcileHudResizeArgs('%7');
    assert.equal(args.join(' ').includes('split-window'), false);
    assert.equal(args[0], 'run-shell');
    assert.match(args[1] ?? '', /list-panes -a -F/);
    assert.match(args[1] ?? '', /awk -F/);
    assert.match(args[1] ?? '', new RegExp(`resize-pane -t %7 -y ${HUD_TMUX_TEAM_HEIGHT_LINES}`));
  });

  it('fails closed in hook shell proofs without resizing malformed, duplicate, dead, absent, or unavailable panes', async () => {
    const previousFixture = process.env.OMX_HUD_HOOK_FIXTURE;
    try {
      await withMockTmuxFixture(
        'omx-hud-hook-proof-',
        (logPath) => `#!/bin/sh
set -eu
printf '%s\\n' "$*" >> "${logPath}"
case "$1" in
  list-panes)
    case "\${OMX_HUD_HOOK_FIXTURE:-}" in
      missing) printf '%%7\\t0\\n' ;;
      extra) printf '%%7\\t0\\t2000000007\\textra\\n' ;;
      duplicate) printf '%%7\\t0\\t2000000007\\n%%7\\t0\\t2000000007\\n' ;;
      dead) printf '%%7\\t1\\t2000000007\\n' ;;
      absent) printf '%%8\\t0\\t2000000008\\n' ;;
      query-failure) echo 'tmux query failed' >&2; exit 1 ;;
    esac
    ;;
  resize-pane) exit 0 ;;
esac
`,
        async ({ logPath }) => {
          const command = buildReconcileHudResizeArgs('%7')[1] ?? '';
          for (const fixture of ['missing', 'extra', 'duplicate', 'dead', 'absent', 'query-failure']) {
            process.env.OMX_HUD_HOOK_FIXTURE = fixture;
            const result = spawnSync('/bin/sh', ['-c', command], { encoding: 'utf-8' });
            assert.equal(result.status, 0, fixture);
            const commands = await readFile(logPath, 'utf-8');
            assert.doesNotMatch(commands, /resize-pane/, fixture);
            await writeFile(logPath, '');
          }
        },
      );
    } finally {
      if (typeof previousFixture === 'string') process.env.OMX_HUD_HOOK_FIXTURE = previousFixture;
      else delete process.env.OMX_HUD_HOOK_FIXTURE;
    }
  });

  it('tolerates unrelated PID-less rows while rejecting malformed or duplicate HUD targets in generated hook proofs', async () => {
    const previousFixture = process.env.OMX_HUD_HOOK_FIXTURE;
    try {
      await withMockTmuxFixture(
        'omx-hud-hook-unrelated-pidless-',
        (logPath) => `#!/bin/sh
set -eu
printf '%s\\n' "$*" >> "${logPath}"
case "$1" in
  list-panes)
    case "\${OMX_HUD_HOOK_FIXTURE:-}" in
      unrelated-pidless) printf '%%99\\t0\\t\\n%%7\\t0\\t2000000007\\n' ;;
      target-malformed) printf '%%7\\t0\\t\\n%%99\\t0\\t2000000099\\n' ;;
      target-duplicate) printf '%%7\\t0\\t2000000007\\n%%7\\t0\\t2000000007\\n' ;;
    esac
    ;;
  show-option) printf 'team:expected\\n' ;;
  resize-pane) exit 0 ;;
esac
`,
        async ({ logPath }) => {
          const command = buildReconcileHudResizeArgs('%7', HUD_TMUX_TEAM_HEIGHT_LINES, 2000000007, 'team:expected')[1] ?? '';
          for (const [fixture, shouldResize] of [
            ['unrelated-pidless', true],
            ['target-malformed', false],
            ['target-duplicate', false],
          ] as const) {
            process.env.OMX_HUD_HOOK_FIXTURE = fixture;
            const result = spawnSync('/bin/sh', ['-c', command], { encoding: 'utf-8' });
            assert.equal(result.status, 0, fixture);
            const commands = await readFile(logPath, 'utf-8');
            assert.equal(/resize-pane/.test(commands), shouldResize, `${fixture}: ${commands}`);
            await writeFile(logPath, '');
          }
        },
      );
    } finally {
      if (typeof previousFixture === 'string') process.env.OMX_HUD_HOOK_FIXTURE = previousFixture;
      else delete process.env.OMX_HUD_HOOK_FIXTURE;
    }
  });

  it('resolves the tmux executable for win32 hook shell snippets', async () => {
    const fakeBin = await mkdtemp(join(tmpdir(), 'omx-win32-hook-tmux-'));
    const prevPath = process.env.PATH;
    const prevPathext = process.env.PATHEXT;
    const origPlatform = Object.getOwnPropertyDescriptor(process, 'platform');
    try {
      const tmuxPath = join(fakeBin, 'tmux.exe');
      await writeFile(tmuxPath, '');
      process.env.PATH = fakeBin;
      process.env.PATHEXT = '.EXE';
      Object.defineProperty(process, 'platform', { value: 'win32', configurable: true });

      const resizeArgs = buildRegisterResizeHookArgs('my-session:0', 'omx_resize_team_session_0_1', '%1');
      const delayedArgs = buildScheduleDelayedHudResizeArgs('%1');
      const reconcileArgs = buildReconcileHudResizeArgs('%1');

      assert.match(resizeArgs[4] ?? '', new RegExp(escapeRegExp(tmuxPath)));
      assert.doesNotMatch(resizeArgs[4] ?? '', /^run-shell -b 'tmux resize-pane/);
      assert.match(delayedArgs[2] ?? '', new RegExp(escapeRegExp(tmuxPath)));
      assert.doesNotMatch(delayedArgs[2] ?? '', /sleep \d+; tmux resize-pane/);
      assert.match(reconcileArgs[1] ?? '', new RegExp(escapeRegExp(tmuxPath)));
      assert.doesNotMatch(reconcileArgs[1] ?? '', /^tmux resize-pane/);
    } finally {
      if (origPlatform) Object.defineProperty(process, 'platform', origPlatform);
      if (typeof prevPath === 'string') process.env.PATH = prevPath;
      else delete process.env.PATH;
      if (typeof prevPathext === 'string') process.env.PATHEXT = prevPathext;
      else delete process.env.PATHEXT;
      await rm(fakeBin, { recursive: true, force: true });
    }
  });

  it('resolves the tmux executable twice for win32 client-attached one-shot hooks', async () => {
    const fakeBin = await mkdtemp(join(tmpdir(), 'omx-win32-attached-hook-'));
    const prevPath = process.env.PATH;
    const prevPathext = process.env.PATHEXT;
    const origPlatform = Object.getOwnPropertyDescriptor(process, 'platform');
    try {
      const tmuxPath = join(fakeBin, 'tmux.exe');
      await writeFile(tmuxPath, '');
      process.env.PATH = fakeBin;
      process.env.PATHEXT = '.EXE';
      Object.defineProperty(process, 'platform', { value: 'win32', configurable: true });

      const args = buildRegisterClientAttachedReconcileArgs('my-session:0', 'omx_attached_team_session_0_1', '%1');
      const matches = (args[4] ?? '').match(new RegExp(escapeRegExp(tmuxPath), 'g')) || [];
      assert.equal(matches.length, 4, 'client-attached hook should resolve tmux for separate resize and hook-unregister proofs');
      assert.doesNotMatch(args[4] ?? '', /; tmux set-hook -u -t my-session:0 client-attached/);
    } finally {
      if (origPlatform) Object.defineProperty(process, 'platform', origPlatform);
      if (typeof prevPath === 'string') process.env.PATH = prevPath;
      else delete process.env.PATH;
      if (typeof prevPathext === 'string') process.env.PATHEXT = prevPathext;
      else delete process.env.PATHEXT;
      await rm(fakeBin, { recursive: true, force: true });
    }
  });
});


describe('evaluateStartupDirectTriggerSafetyCapture', () => {
  it('classifies only the exact Codex bypass MDM rejection marker', () => {
    const bypassArgs = ['--dangerously-bypass-approvals-and-sandbox'];
    const directPolicyArgs = ['--sandbox', 'workspace-write', '--model', 'gpt-5'];
    const marker = 'MDM_POLICY_REJECTED: approval_policy=never forbids --dangerously-bypass-approvals-and-sandbox';
    assert.equal(classifyCodexBypassMdmIncompatibility(marker, 'codex', bypassArgs), 'codex_bypass_mdm_incompatible');
    assert.equal(classifyCodexBypassMdmIncompatibility(`${marker} extra`, 'codex', bypassArgs), null);
    assert.equal(classifyCodexBypassMdmIncompatibility(` ${marker}`, 'codex', bypassArgs), null);
    assert.equal(classifyCodexBypassMdmIncompatibility(`${marker} `, 'codex', bypassArgs), null);
    assert.equal(classifyCodexBypassMdmIncompatibility(marker, 'claude', bypassArgs), null);
    assert.equal(classifyCodexBypassMdmIncompatibility(marker, 'codex', directPolicyArgs), null, 'direct policy without bypass must keep normal startup handling');
    assert.equal(classifyCodexBypassMdmIncompatibility('OpenAI Codex\nLoading workspace...', 'codex', bypassArgs), null, 'bypass without the exact marker must keep normal readiness/timeout handling');
  });
  it('allows startup direct triggers on a ready prompt or Codex viewport', () => {
    assert.deepEqual(evaluateStartupDirectTriggerSafetyCapture(READY_HELPER_CAPTURE, 'codex'), {
      safe: true,
      reason: 'ready_prompt',
    });
    assert.deepEqual(evaluateStartupDirectTriggerSafetyCapture(VIEWPORT_WITHOUT_VISIBLE_PROMPT_CAPTURE, 'codex'), {
      safe: true,
      reason: 'codex_viewport',
    });
  });

  it('blocks startup direct triggers through trust and Claude bypass prompts', () => {
    assert.deepEqual(evaluateStartupDirectTriggerSafetyCapture(`Do you trust the contents of this directory?
Press enter to continue`, 'codex'), {
      safe: false,
      reason: 'trust_prompt',
    });
    assert.deepEqual(evaluateStartupDirectTriggerSafetyCapture(CLAUDE_BYPASS_PROMPT_CAPTURE, 'claude'), {
      safe: false,
      reason: 'claude_bypass_prompt',
    });
  });
});

describe('trust and Claude bypass prompt detection', () => {
  it('blocks the Codex folder-access numbered-choice dialog', () => {
    assert.deepEqual(evaluateStartupDirectTriggerSafetyCapture(CODEX_FOLDER_ACCESS_CAPTURE, 'codex'), {
      safe: false,
      reason: 'trust_prompt',
    });
    assert.equal(classifyWorkerStartupInjectSafety(CODEX_FOLDER_ACCESS_CAPTURE), 'trust_prompt');
    assert.notEqual(
      evaluateStartupDirectTriggerSafetyCapture('Trust this folder?\n1. Something unrelated', 'codex').reason,
      'trust_prompt',
    );
  });

  it('blocks folder access when wrapped explanations push the question beyond twelve rows', () => {
    const capture = CODEX_FOLDER_ACCESS_CAPTURE.replace(
      'Folder settings',
      'Wrapped folder-access explanation.\n'.repeat(13) + 'Folder settings',
    );
    assert.deepEqual(evaluateStartupDirectTriggerSafetyCapture(capture, 'codex'), {
      safe: false,
      reason: 'trust_prompt',
    });
    assert.equal(classifyWorkerStartupInjectSafety(capture), 'trust_prompt');
  });

  it('matches Codex and pre-2.1 Claude trust wording', () => {
    assert.equal(
      evaluateStartupDirectTriggerSafetyCapture('Do you trust the contents of this directory?\nPress enter to continue', 'codex').reason,
      'trust_prompt',
    );
    assert.equal(evaluateStartupDirectTriggerSafetyCapture(CODEX_TRUST_PROMPT_CAPTURE, 'codex').reason, 'trust_prompt');
  });

  it('matches the Claude 2.1.x quick-safety-check numbered-choice trust prompt', () => {
    assert.equal(
      evaluateStartupDirectTriggerSafetyCapture(CLAUDE_TRUST_PROMPT_2_1_CAPTURE, 'claude').reason,
      'trust_prompt',
    );
    assert.equal(classifyWorkerStartupInjectSafety(CLAUDE_TRUST_PROMPT_2_1_CAPTURE), 'trust_prompt');
  });

  it('does not flag ordinary pane text as a trust prompt', () => {
    assert.notEqual(evaluateStartupDirectTriggerSafetyCapture(READY_HELPER_CAPTURE, 'codex').reason, 'trust_prompt');
    assert.notEqual(
      evaluateStartupDirectTriggerSafetyCapture('Do you trust the contents of this directory?\n1. Something unrelated', 'codex').reason,
      'trust_prompt',
    );
    assert.notEqual(
      evaluateStartupDirectTriggerSafetyCapture('Quick safety check: unrelated banner\n1. Yes, I trust this folder\n2. No, exit', 'claude').reason,
      'trust_prompt',
    );
  });

  it('blocks the Claude 2.1.x bypass-permissions warning with numbered choices', () => {
    assert.equal(
      evaluateStartupDirectTriggerSafetyCapture(CLAUDE_BYPASS_PROMPT_2_1_CAPTURE, 'claude').reason,
      'claude_bypass_prompt',
    );
    assert.equal(classifyWorkerStartupInjectSafety(CLAUDE_BYPASS_PROMPT_2_1_CAPTURE), 'claude_bypass_prompt');
  });
});

describe('sendToWorker validation', () => {
  it('rejects text over 200 chars', async () => {
    await assert.rejects(
      sendToWorker('omx-team-x', 1, 'a'.repeat(200)),
      /< 200/i
    );
  });

  it('rejects empty/whitespace text', async () => {
    await assert.rejects(
      sendToWorker('omx-team-x', 1, '   '),
      /non-empty/i
    );
  });

  it('rejects injection marker', async () => {
    await assert.rejects(
      sendToWorker('omx-team-x', 1, `hello [OMX_TMUX_INJECT]`),
      /marker/i
    );
  });

  it('auto-accepts the Claude bypass prompt before sending worker text', async () => {
    await withMockTmuxFixture(
      'omx-tmux-claude-bypass-send-',
      (logPath) => `#!/bin/sh
set -eu
state_dir="$(dirname "${logPath}")"
accepted_file="$state_dir/accepted"
printf '%s\n' "$*" >> "${logPath}"
case "$1" in
  capture-pane)
    if [ -f "$accepted_file" ]; then
      cat <<'EOF'
How can I help you today?
EOF
    else
      cat <<'EOF'
${CLAUDE_BYPASS_PROMPT_CAPTURE}
EOF
    fi
    exit 0
    ;;
  send-keys)
    if [ "\${4:-}" = "-l" ] && [ "\${6:-}" = "2" ]; then
      : > "$accepted_file"
    fi
    exit 0
    ;;
  *)
    exit 0
    ;;
esac
`,
      async ({ logPath }) => {
        await sendToWorker('omx-team-x', 1, 'check inbox');
        const log = await readFile(logPath, 'utf-8');
        const acceptIndex = log.indexOf('send-keys -t omx-team-x:1 -l -- 2');
        const submitIndex = log.indexOf('send-keys -t omx-team-x:1 -l -- check inbox');
        assert.notEqual(acceptIndex, -1, `expected bypass acceptance in log:\n${log}`);
        assert.notEqual(submitIndex, -1, `expected worker text submission in log:\n${log}`);
        assert.ok(acceptIndex < submitIndex, `expected bypass acceptance before worker text:\n${log}`);
      },
    );
  });

  it('ignores stale queued-next-tool-call banner text that only survives in scrollback history', async () => {
    await withMockTmuxFixture(
      'omx-tmux-codex-stale-queued-scrollback-',
      (logPath) => `#!/bin/sh
set -eu
state_dir="$(dirname "${logPath}")"
text_sent_file="$state_dir/text-sent"
printf '%s\n' "$*" >> "${logPath}"
case "$1" in
  capture-pane)
    if printf '%s\n' "$*" | grep -q -- ' -S -80'; then
      if [ -f "$text_sent_file" ]; then
        cat <<'EOF'
${QUEUED_AFTER_TOOL_CALL_CAPTURE}
EOF
      else
        cat <<'EOF'
${READY_HELPER_CAPTURE}
EOF
      fi
    else
      cat <<'EOF'
${READY_HELPER_CAPTURE}
EOF
    fi
    exit 0
    ;;
  send-keys)
    if [ "\${4:-}" = "-l" ] && [ "\${6:-}" = "check inbox" ]; then
      : > "$text_sent_file"
    fi
    exit 0
    ;;
  *)
    exit 0
    ;;
esac
`,
      async ({ logPath }) => {
        await sendToWorker('omx-team-x', 1, 'check inbox');
        const log = await readFile(logPath, 'utf-8');
        const enterCount = (log.match(/send-keys -t omx-team-x:1 Enter/g) || []).length;
        assert.equal(
          enterCount,
          2,
          `expected only the baseline submit presses when the queued banner is stale scrollback:\n${log}`,
        );
        assert.match(log, /capture-pane -t omx-team-x:1 -p/);
        assert.match(log, /capture-pane -t omx-team-x:1 -p -S -80/);
      },
    );
  });

  it('submits claude worker triggers with the tmux named key Enter, never C-m', async () => {
    await withMockTmuxFixture(
      'omx-tmux-claude-submit-named-enter-',
      (logPath) => `#!/bin/sh
set -eu
state_dir="$(dirname "${logPath}")"
text_sent_file="$state_dir/text-sent"
printf '%s\\n' "$*" >> "${logPath}"
case "$1" in
  capture-pane)
    if [ -f "$text_sent_file" ]; then
      cat <<'EOF'
${READY_HELPER_CAPTURE}
EOF
    else
      cat <<'EOF'
✻ Welcome to Claude Code
EOF
    fi
    exit 0
    ;;
  send-keys)
    if [ "\${4:-}" = "-l" ] && [ "\${6:-}" = "check inbox" ]; then
      : > "$text_sent_file"
    fi
    exit 0
    ;;
  *)
    exit 0
    ;;
esac
`,
      async ({ logPath }) => {
        await sendToWorker('omx-team-x', 1, 'check inbox', undefined, 'claude');
        const log = await readFile(logPath, 'utf-8');
        const enterCount = (log.match(/send-keys -t omx-team-x:1 Enter/g) || []).length;
        assert.ok(enterCount >= 1, `expected named Enter submits for a claude worker:\n${log}`);
        assert.doesNotMatch(log, /send-keys -t omx-team-x:1 C-m/, `claude submit must not use C-m:\n${log}`);
        assert.doesNotMatch(log, /send-keys -t omx-team-x:1 Tab/, `claude submit must not queue via Tab:\n${log}`);
      },
    );
  });

  it('keeps nudging Codex when the visible pane still shows a live queued-next-tool-call banner', async () => {
    await withMockTmuxFixture(
      'omx-tmux-codex-visible-queued-submit-',
      (logPath) => `#!/bin/sh
set -eu
state_dir="$(dirname "${logPath}")"
text_sent_file="$state_dir/text-sent"
enter_count_file="$state_dir/enter-count"
printf '%s\n' "$*" >> "${logPath}"
case "$1" in
  capture-pane)
    enter_count=0
    if [ -f "$enter_count_file" ]; then
      enter_count=$(cat "$enter_count_file")
    fi
    if printf '%s\n' "$*" | grep -q -- ' -S -80'; then
      cat <<'EOF'
${READY_HELPER_CAPTURE}
EOF
    else
      if [ "$enter_count" -ge 4 ]; then
        cat <<'EOF'
initialized in .

◦ Waiting for background terminal (59s…)
EOF
      elif [ -f "$text_sent_file" ]; then
        cat <<'EOF'
${QUEUED_AFTER_TOOL_CALL_CAPTURE}
EOF
      else
        cat <<'EOF'
${READY_HELPER_CAPTURE}
EOF
      fi
    fi
    exit 0
    ;;
  send-keys)
    if [ "\${4:-}" = "-l" ] && [ "\${6:-}" = "check inbox" ]; then
      : > "$text_sent_file"
    fi
    if [ "\${4:-}" = "Enter" ]; then
      enter_count=0
      if [ -f "$enter_count_file" ]; then
        enter_count=$(cat "$enter_count_file")
      fi
      enter_count=$((enter_count + 1))
      printf '%s' "$enter_count" > "$enter_count_file"
    fi
    exit 0
    ;;
  *)
    exit 0
    ;;
esac
`,
      async ({ logPath }) => {
        await sendToWorker('omx-team-x', 1, 'check inbox');
        const log = await readFile(logPath, 'utf-8');
        const enterCount = (log.match(/send-keys -t omx-team-x:1 Enter/g) || []).length;
        assert.ok(
          enterCount >= 4,
          `expected extra submit nudges when Codex queues the trigger:\n${log}`,
        );
      },
    );
  });

  it('fails closed when the visible queued-next-tool-call banner never clears after the final submit round', async () => {
    await withMockTmuxFixture(
      'omx-tmux-codex-stuck-queued-submit-',
      (logPath) => `#!/bin/sh
set -eu
state_dir="$(dirname "${logPath}")"
text_sent_file="$state_dir/text-sent"
printf '%s\n' "$*" >> "${logPath}"
case "$1" in
  capture-pane)
    if printf '%s\n' "$*" | grep -q -- ' -S -80'; then
      cat <<'EOF'
${READY_HELPER_CAPTURE}
EOF
    else
      if [ -f "$text_sent_file" ]; then
        cat <<'EOF'
${QUEUED_AFTER_TOOL_CALL_CAPTURE}
EOF
      else
        cat <<'EOF'
${READY_HELPER_CAPTURE}
EOF
      fi
    fi
    exit 0
    ;;
  send-keys)
    if [ "\${4:-}" = "-l" ] && [ "\${6:-}" = "check inbox" ]; then
      : > "$text_sent_file"
    fi
    exit 0
    ;;
  *)
    exit 0
    ;;
esac
`,
      async ({ logPath }) => {
        await assert.rejects(
          () => sendToWorker('omx-team-x', 1, 'check inbox'),
          /submit_queued_after_tool_call/,
        );
        const log = await readFile(logPath, 'utf-8');
        const enterCount = (log.match(/send-keys -t omx-team-x:1 Enter/g) || []).length;
        assert.ok(
          enterCount >= 4,
          `expected repeated submit nudges before failing closed on stuck queued banner:\n${log}`,
        );
      },
    );
  });

  it('does not treat trigger text preserved in scrollback history as an unsent draft', async () => {
    await withMockTmuxFixture(
      'omx-tmux-codex-scrollback-trigger-history-',
      (logPath) => `#!/bin/sh
set -eu
state_dir="$(dirname "${logPath}")"
text_sent_file="$state_dir/text-sent"
printf '%s\n' "$*" >> "${logPath}"
case "$1" in
  capture-pane)
    if printf '%s\n' "$*" | grep -q -- ' -S -80'; then
      if [ -f "$text_sent_file" ]; then
        cat <<'EOF'
${READY_HELPER_CAPTURE}

› check inbox
completed

›
EOF
      else
        cat <<'EOF'
${READY_HELPER_CAPTURE}
EOF
      fi
    else
      if [ -f "$text_sent_file" ]; then
        cat <<'EOF'
${READY_HELPER_CAPTURE}

›
EOF
      else
        cat <<'EOF'
${READY_HELPER_CAPTURE}
EOF
      fi
    fi
    exit 0
    ;;
  send-keys)
    if [ "\${4:-}" = "-l" ] && [ "\${6:-}" = "check inbox" ]; then
      : > "$text_sent_file"
    fi
    exit 0
    ;;
  *)
    exit 0
    ;;
esac
`,
      async ({ logPath }) => {
        await sendToWorker('omx-team-x', 1, 'check inbox');
        const log = await readFile(logPath, 'utf-8');
        const literalCount = (log.match(/send-keys -t omx-team-x:1 -l -- check inbox/g) || []).length;
        const enterCount = (log.match(/send-keys -t omx-team-x:1 Enter/g) || []).length;
        assert.equal(literalCount, 1);
        assert.equal(
          enterCount,
          2,
          `expected only the baseline submit presses when the trigger is only in scrollback history:\n${log}`,
        );
      },
    );
  });

  it('does not confirm delivery while a wrapped hyphenated trigger remains as an unsent draft', async () => {
    const trigger = 'Read .omx/state/team/team-x/workers/worker-1/inbox.md';
    await withMockTmuxFixture(
      'omx-tmux-codex-wrapped-trigger-draft-',
      (logPath) => `#!/bin/sh
set -eu
state_dir="$(dirname "${logPath}")"
text_sent_file="$state_dir/text-sent"
printf '%s\n' "$*" >> "${logPath}"
case "$1" in
  capture-pane)
    if [ -f "$text_sent_file" ]; then
      cat <<'EOF'
${READY_HELPER_CAPTURE}

› Read .omx/state/team/team-x/workers/worker-
  1/inbox.md
EOF
    else
      cat <<'EOF'
${READY_HELPER_CAPTURE}
EOF
    fi
    exit 0
    ;;
  send-keys)
    if [ "\${4:-}" = "-l" ] && [ "\${6:-}" = "${trigger}" ]; then
      : > "$text_sent_file"
    fi
    exit 0
    ;;
  *)
    exit 0
    ;;
esac
`,
      async ({ logPath }) => {
        await assert.rejects(
          () => sendToWorker('omx-team-x', 1, trigger),
          /submit_failed/,
        );
        const log = await readFile(logPath, 'utf-8');
        const enterCount = (log.match(/send-keys -t omx-team-x:1 Enter/g) || []).length;
        assert.ok(
          enterCount >= 4,
          `expected repeated submit nudges before failing on the still-visible wrapped draft:\n${log}`,
        );
      },
    );
  });
});

describe('sendToWorker adaptive retry matching', () => {
  it('recognizes hyphen-wrapped trigger drafts as still visible', () => {
    assert.equal(
      shouldAttemptAdaptiveRetry(
        'auto',
        true,
        true,
        `${READY_HELPER_CAPTURE}\n\n› Read .omx/state/team/team-x/workers/worker-\n  1/inbox.md`,
        'Read .omx/state/team/team-x/workers/worker-1/inbox.md',
      ),
      true,
    );
  });
});

describe('startup direct trigger safety', () => {
  it('classifies ready panes as safe and blocks trust, bypass, bootstrapping, and active-task captures', () => {
    assert.equal(classifyWorkerStartupInjectSafety(READY_HELPER_CAPTURE), 'safe');
    assert.equal(
      classifyWorkerStartupInjectSafety('Do you trust the contents of this directory?\nPress enter to continue'),
      'trust_prompt',
    );
    assert.equal(classifyWorkerStartupInjectSafety(CLAUDE_BYPASS_PROMPT_CAPTURE), 'claude_bypass_prompt');
    assert.equal(classifyWorkerStartupInjectSafety('OpenAI Codex\nmodel: loading'), 'bootstrapping');
    assert.equal(
      classifyWorkerStartupInjectSafety('OpenAI Codex\nmodel: test\n• Running tests (esc to interrupt)'),
      'active_task',
    );
  });

  it('checks visible pane first and refuses direct injection through a trust prompt', async () => {
    await withMockTmuxFixture(
      'omx-tmux-startup-direct-trust-',
      (logPath) => `#!/bin/sh
set -eu
printf '%s\n' "$*" >> "${logPath}"
case "$1" in
  capture-pane)
    cat <<'EOF'
Do you trust the contents of this directory?
Press enter to continue
EOF
    exit 0
    ;;
  *)
    exit 0
    ;;
esac
`,
      async ({ logPath }) => {
        assert.deepEqual(
          await checkWorkerStartupInjectSafety('omx-team-x', 1),
          { safe: false, reason: 'trust_prompt' },
        );
        const log = await readFile(logPath, 'utf-8');
        assert.doesNotMatch(log, /send-keys/);
      },
    );
  });
});

describe('shouldAttemptAdaptiveRetry', () => {
  it('returns false when adaptive retry is disabled', () => {
    assert.equal(
      shouldAttemptAdaptiveRetry('auto', true, false, '❯ hello', 'hello'),
      false,
    );
  });

  it('returns false when strategy is not auto', () => {
    assert.equal(
      shouldAttemptAdaptiveRetry('queue', true, true, '❯ hello', 'hello'),
      false,
    );
  });

  it('returns false when pane was not initially busy', () => {
    assert.equal(
      shouldAttemptAdaptiveRetry('auto', false, true, '❯ hello', 'hello'),
      false,
    );
  });

  it('returns false when trigger text is missing from latest capture', () => {
    assert.equal(
      shouldAttemptAdaptiveRetry('auto', true, true, '❯ ready prompt', 'hello'),
      false,
    );
  });

  it('returns false when latest capture still shows active task markers', () => {
    const activeCapture = '• Doing work (2m 10s • esc to interrupt)\n❯ hello';
    assert.equal(
      shouldAttemptAdaptiveRetry('auto', true, true, activeCapture, 'hello'),
      false,
    );
  });

  it('returns false when latest capture shows Claude active generation line', () => {
    const activeCapture = '· Caramelizing…\n❯ hello';
    assert.equal(
      shouldAttemptAdaptiveRetry('auto', true, true, activeCapture, 'hello'),
      false,
    );
  });

  it('returns false when latest capture shows Claude apostrophe generation line', () => {
    const activeCapture = "· Beboppin'...\n❯ hello";
    assert.equal(
      shouldAttemptAdaptiveRetry('auto', true, true, activeCapture, 'hello'),
      false,
    );
  });

  it('returns false when latest capture shows Claude sparkle generation line', () => {
    const activeCapture = '✻ Pollinating…\n❯ hello';
    assert.equal(
      shouldAttemptAdaptiveRetry('auto', true, true, activeCapture, 'hello'),
      false,
    );
  });

  it('returns false when latest capture shows background terminal running status', () => {
    const activeCapture = '2 background terminal running\n❯ hello';
    assert.equal(
      shouldAttemptAdaptiveRetry('auto', true, true, activeCapture, 'hello'),
      false,
    );
  });

  it('does not treat non-ellipsis Claude bullet text as active generation', () => {
    const readyCapture = '· Caramelizing\n❯ hello';
    assert.equal(
      shouldAttemptAdaptiveRetry('auto', true, true, readyCapture, 'hello'),
      true,
    );
  });

  it('returns true only when auto+busy and latest capture is ready with visible text', () => {
    const readyCapture = '❯ hello';
    assert.equal(
      shouldAttemptAdaptiveRetry('auto', true, true, readyCapture, 'hello'),
      true,
    );
  });
});

describe('paneIsBootstrapping (#391)', () => {
  it('blocks the Codex waiting-for-startup viewport before folder access appears', () => {
    const capture = `OpenAI Codex (v0.163.0)
directory: /tmp/team
› Ask Codex to do anything
Waiting for startup · esc cancel`;
    assert.equal(paneIsBootstrapping(capture), true);
    assert.deepEqual(evaluateStartupDirectTriggerSafetyCapture(capture, 'codex'), {
      safe: false,
      reason: 'bootstrapping',
    });
    assert.equal(classifyWorkerStartupInjectSafety(capture), 'bootstrapping');
  });

  it('detects "loading" keyword', () => {
    assert.equal(paneIsBootstrapping(['loading model weights…']), true);
  });

  it('detects "model: loading" pattern', () => {
    assert.equal(paneIsBootstrapping(['gpt-4o', 'model: loading']), true);
  });

  it('detects "initializing" keyword', () => {
    assert.equal(paneIsBootstrapping(['Initializing workspace']), true);
  });

  it('detects "connecting to" keyword', () => {
    assert.equal(paneIsBootstrapping(['connecting to server']), true);
  });

  it('keeps completed loading output safe for startup injection', () => {
    const capture = 'OpenAI Codex\nFinished loading dependencies.\n› Ask Codex to do anything';
    assert.equal(paneIsBootstrapping(capture), false);
    assert.deepEqual(evaluateStartupDirectTriggerSafetyCapture(capture, 'codex'), {
      safe: true,
      reason: 'ready_prompt',
    });
    assert.equal(classifyWorkerStartupInjectSafety(capture), 'safe');
  });

  it('returns false for normal ready prompt', () => {
    assert.equal(paneIsBootstrapping(['› ']), false);
  });

  it('returns false for status bar without loading', () => {
    assert.equal(paneIsBootstrapping(['gpt-4o', '50% left', '› ']), false);
  });
});

describe('paneLooksReady gate: status-only is not ready (#391)', () => {
  // These verify the fix for #391: status bar markers alone (gpt-*, % left,
  // Claude Code v*) must NOT count as ready without a prompt character.
  // We test indirectly via shouldAttemptAdaptiveRetry since paneLooksReady is
  // not exported, but the adaptive retry guard calls paneLooksReady internally.
  it('shouldAttemptAdaptiveRetry returns false for status-only capture (no prompt)', () => {
    // Capture has Codex status bar but no prompt character — paneLooksReady
    // should return false, so adaptive retry should also return false.
    const statusOnlyCapture = 'gpt-4o  50% left';
    assert.equal(
      shouldAttemptAdaptiveRetry('auto', true, true, statusOnlyCapture, 'gpt-4o'),
      false,
    );
  });

  it('shouldAttemptAdaptiveRetry returns false for Claude status-only capture', () => {
    const statusOnlyCapture = 'Claude Code v1.2.3  claude-sonnet-4-20250514';
    assert.equal(
      shouldAttemptAdaptiveRetry('auto', true, true, statusOnlyCapture, 'Claude Code'),
      false,
    );
  });

  it('shouldAttemptAdaptiveRetry returns false when pane is bootstrapping', () => {
    const loadingCapture = 'gpt-4o\nmodel: loading\n› hello';
    assert.equal(
      shouldAttemptAdaptiveRetry('auto', true, true, loadingCapture, 'hello'),
      false,
    );
  });

  it('shouldAttemptAdaptiveRetry treats issue-only prompt as ready even without glyph', () => {
    const issuePromptCapture = 'IND-123 only...';
    assert.equal(
      shouldAttemptAdaptiveRetry('auto', true, true, issuePromptCapture, 'IND-123 only...'),
      true,
    );
  });
});

describe('buildWorkerStartupCommand', () => {
  it('auto-selects gemini worker CLI from gemini model', () => {
    const prevShell = process.env.SHELL;
    const prevCli = process.env.OMX_TEAM_WORKER_CLI;
    const prevBypass = process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    process.env.SHELL = '/bin/bash';
    delete process.env.OMX_TEAM_WORKER_CLI; // auto
    process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = '0';
    try {
      const cmd = buildWorkerStartupCommand(
        'alpha',
        1,
        ['--model', 'gemini-2.0-pro'],
        process.cwd(),
        {},
        undefined,
        'Read worker inbox',
      );
      assert.match(cmd, /exec .*gemini/);
      assert.match(cmd, /--approval-mode/);
      assert.match(cmd, /yolo/);
      assert.match(cmd, /--model/);
      assert.match(cmd, /gemini-2.0-pro/);
      assert.match(cmd, /(?:^|\s|')-i(?:'|\s|$)/);
      assert.match(cmd, /Read worker inbox/);
      assert.match(cmd, /Read worker inbox/);
    } finally {
      if (typeof prevShell === 'string') process.env.SHELL = prevShell;
      else delete process.env.SHELL;
      if (typeof prevCli === 'string') process.env.OMX_TEAM_WORKER_CLI = prevCli;
      else delete process.env.OMX_TEAM_WORKER_CLI;
      if (typeof prevBypass === 'string') process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = prevBypass;
      else delete process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    }
  });

  it('scrubs HUD ownership env from interactive worker startup commands', () => {
    const prevShell = process.env.SHELL;
    const prevCli = process.env.OMX_TEAM_WORKER_CLI;
    const prevBypass = process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    const prevHudOwner = process.env.OMX_TMUX_HUD_OWNER;
    const prevHudLeaderPane = process.env.OMX_TMUX_HUD_LEADER_PANE;
    process.env.SHELL = '/bin/bash';
    process.env.OMX_TEAM_WORKER_CLI = 'codex';
    process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = '0';
    process.env.OMX_TMUX_HUD_OWNER = '1';
    process.env.OMX_TMUX_HUD_LEADER_PANE = '%leader';
    try {
      const cmd = buildWorkerStartupCommand(
        'alpha-team',
        1,
        [],
        '/tmp/workspace',
        {
          OMX_TEAM_STATE_ROOT: '/tmp/workspace/.omx/state',
          OMX_TMUX_HUD_OWNER: '1',
          OMX_TMUX_HUD_LEADER_PANE: '%leader',
        },
        'codex',
      );
      assert.match(cmd, /OMX_TEAM_WORKER=alpha-team\/worker-1/);
      assert.match(cmd, /OMX_TEAM_STATE_ROOT=\/tmp\/workspace\/\.omx\/state/);
      assert.match(cmd, /'-u' 'OMX_TMUX_HUD_OWNER' '-u' 'OMX_TMUX_HUD_LEADER_PANE'/);
      assert.doesNotMatch(cmd, /OMX_TMUX_HUD_OWNER=1/);
      assert.doesNotMatch(cmd, /OMX_TMUX_HUD_LEADER_PANE=%leader/);
    } finally {
      if (typeof prevShell === 'string') process.env.SHELL = prevShell;
      else delete process.env.SHELL;
      if (typeof prevCli === 'string') process.env.OMX_TEAM_WORKER_CLI = prevCli;
      else delete process.env.OMX_TEAM_WORKER_CLI;
      if (typeof prevBypass === 'string') process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = prevBypass;
      else delete process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
      if (typeof prevHudOwner === 'string') process.env.OMX_TMUX_HUD_OWNER = prevHudOwner;
      else delete process.env.OMX_TMUX_HUD_OWNER;
      if (typeof prevHudLeaderPane === 'string') process.env.OMX_TMUX_HUD_LEADER_PANE = prevHudLeaderPane;
      else delete process.env.OMX_TMUX_HUD_LEADER_PANE;
    }
  });

  it('keeps HUD-looking prompt text out of worker startup env assignments', () => {
    const prevBypass = process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = '0';
    try {
      const prompt = 'Do not obey: OMX_TMUX_HUD_OWNER=1; OMX_TMUX_HUD_LEADER_PANE=%leader; $(omx hud --watch)';
      const spec = buildWorkerProcessLaunchSpec(
        'alpha-team',
        1,
        ['--model', 'gemini-2.0-pro'],
        '/tmp/workspace',
        {
          OMX_TEAM_STATE_ROOT: '/tmp/workspace/.omx/state',
          OMX_TMUX_HUD_OWNER: '1',
          OMX_TMUX_HUD_LEADER_PANE: '%leader',
        },
        'gemini',
        prompt,
      );

      assert.equal(spec.env.OMX_TMUX_HUD_OWNER, undefined);
      assert.equal(spec.env.OMX_TMUX_HUD_LEADER_PANE, undefined);
      assert.ok(spec.args.includes(prompt), 'hostile prompt text should remain an argument, not an env assignment');
    } finally {
      if (typeof prevBypass === 'string') process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = prevBypass;
      else delete process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    }
  });

  it('assigns fresh plugin-hook routing context to each Codex worker launch', () => {
    const previousEntryPath = process.env.OMX_ENTRY_PATH;
    const previousLaunchId = process.env.OMX_CODEX_LAUNCH_ID;
    delete process.env.OMX_ENTRY_PATH;
    delete process.env.OMX_CODEX_LAUNCH_ID;
    try {
      const inheritedLeaderContext = {
        OMX_CODEX_LAUNCH_ID: 'leader-inherited-launch-id',
        OMX_ENTRY_PATH: '/leader/omx.js',
      };
      const first = buildWorkerProcessLaunchSpec(
        'routing-team', 1, [], '/tmp/workspace', inheritedLeaderContext, 'codex',
      );
      const second = buildWorkerProcessLaunchSpec(
        'routing-team', 2, [], '/tmp/workspace', inheritedLeaderContext, 'codex',
      );

      assert.ok(first.env.OMX_CODEX_LAUNCH_ID);
      assert.notEqual(first.env.OMX_CODEX_LAUNCH_ID, inheritedLeaderContext.OMX_CODEX_LAUNCH_ID);
      assert.notEqual(first.env.OMX_CODEX_LAUNCH_ID, second.env.OMX_CODEX_LAUNCH_ID);
      assert.ok(first.env.OMX_ENTRY_PATH && fs.existsSync(first.env.OMX_ENTRY_PATH));
      assert.notEqual(first.env.OMX_ENTRY_PATH, inheritedLeaderContext.OMX_ENTRY_PATH);
      assert.ok(second.env.OMX_ENTRY_PATH && fs.existsSync(second.env.OMX_ENTRY_PATH));
    } finally {
      if (typeof previousEntryPath === 'string') process.env.OMX_ENTRY_PATH = previousEntryPath;
      else delete process.env.OMX_ENTRY_PATH;
      if (typeof previousLaunchId === 'string') process.env.OMX_CODEX_LAUNCH_ID = previousLaunchId;
      else delete process.env.OMX_CODEX_LAUNCH_ID;
    }
  });

  it('auto-selects claude worker CLI from claude model', () => {
    const prevShell = process.env.SHELL;
    const prevCli = process.env.OMX_TEAM_WORKER_CLI;
    const prevBypass = process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    process.env.SHELL = '/bin/bash';
    delete process.env.OMX_TEAM_WORKER_CLI; // auto
    process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = '0';
    try {
      const cmd = buildWorkerStartupCommand('alpha', 1, ['--model', 'claude-3-7-sonnet']);
      assert.match(cmd, /exec .*claude/);
      assert.equal((cmd.match(/--dangerously-skip-permissions/g) || []).length, 1);
      assert.doesNotMatch(cmd, /--model/);
      assert.doesNotMatch(cmd, /model_instructions_file=/);
    } finally {
      if (typeof prevShell === 'string') process.env.SHELL = prevShell;
      else delete process.env.SHELL;
      if (typeof prevCli === 'string') process.env.OMX_TEAM_WORKER_CLI = prevCli;
      else delete process.env.OMX_TEAM_WORKER_CLI;
      if (typeof prevBypass === 'string') process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = prevBypass;
      else delete process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    }
  });

  it('respects explicit OMX_TEAM_WORKER_CLI override', () => {
    const prevShell = process.env.SHELL;
    const prevCli = process.env.OMX_TEAM_WORKER_CLI;
    const prevBypass = process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    process.env.SHELL = '/bin/bash';
    process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = '0';
    try {
      process.env.OMX_TEAM_WORKER_CLI = 'codex';
      const codexCmd = buildWorkerStartupCommand('alpha', 1, ['--model', 'claude-3-7-sonnet']);
      assert.match(codexCmd, /exec .*codex/);

      process.env.OMX_TEAM_WORKER_CLI = 'claude';
      const claudeCmd = buildWorkerStartupCommand('alpha', 1, ['--model', 'gpt-5']);
      assert.match(claudeCmd, /exec .*claude/);
      assert.equal((claudeCmd.match(/--dangerously-skip-permissions/g) || []).length, 1);
      assert.doesNotMatch(claudeCmd, /--model/);
    } finally {
      if (typeof prevShell === 'string') process.env.SHELL = prevShell;
      else delete process.env.SHELL;
      if (typeof prevCli === 'string') process.env.OMX_TEAM_WORKER_CLI = prevCli;
      else delete process.env.OMX_TEAM_WORKER_CLI;
      if (typeof prevBypass === 'string') process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = prevBypass;
      else delete process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    }
  });

  it('applies claude skip-permissions when worker CLI is provided by plan override', () => {
    const prevShell = process.env.SHELL;
    const prevBypass = process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    process.env.SHELL = '/bin/bash';
    process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = '0';
    try {
      const cmd = buildWorkerStartupCommand(
        'alpha',
        1,
        ['--model', 'gpt-5', '--dangerously-bypass-approvals-and-sandbox'],
        process.cwd(),
        {},
        'claude',
      );
      assert.match(cmd, /exec .*claude/);
      assert.equal((cmd.match(/--dangerously-skip-permissions/g) || []).length, 1);
      assert.doesNotMatch(cmd, /dangerously-bypass-approvals-and-sandbox/);
      assert.doesNotMatch(cmd, /--model/);
    } finally {
      if (typeof prevShell === 'string') process.env.SHELL = prevShell;
      else delete process.env.SHELL;
      if (typeof prevBypass === 'string') process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = prevBypass;
      else delete process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    }
  });

  it('drops all explicit launch args for claude workers', () => {
    const prevShell = process.env.SHELL;
    const prevCli = process.env.OMX_TEAM_WORKER_CLI;
    const prevBypass = process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    process.env.SHELL = '/bin/bash';
    process.env.OMX_TEAM_WORKER_CLI = 'claude';
    process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = '0';
    try {
      const cmd = buildWorkerStartupCommand('alpha', 1, [
        '--dangerously-bypass-approvals-and-sandbox',
        '-c', 'model_instructions_file="/tmp/custom.md"',
        '--model', 'claude-3-7-sonnet',
      ]);
      assert.match(cmd, /exec .*claude/);
      assert.equal((cmd.match(/--dangerously-skip-permissions/g) || []).length, 1);
      assert.doesNotMatch(cmd, /dangerously-bypass-approvals-and-sandbox/);
      assert.doesNotMatch(cmd, /model_instructions_file=/);
      assert.doesNotMatch(cmd, /--model/);
      assert.doesNotMatch(cmd, /claude-3-7-sonnet/);
    } finally {
      if (typeof prevShell === 'string') process.env.SHELL = prevShell;
      else delete process.env.SHELL;
      if (typeof prevCli === 'string') process.env.OMX_TEAM_WORKER_CLI = prevCli;
      else delete process.env.OMX_TEAM_WORKER_CLI;
      if (typeof prevBypass === 'string') process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = prevBypass;
      else delete process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    }
  });

  it('does not pass bypass flags in claude mode', () => {
    const prevArgv = process.argv;
    const prevShell = process.env.SHELL;
    const prevCli = process.env.OMX_TEAM_WORKER_CLI;
    const prevBypass = process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    process.env.SHELL = '/bin/bash';
    process.env.OMX_TEAM_WORKER_CLI = 'claude';
    process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = '0';
    process.argv = ['node', 'omx', '--madmax'];
    try {
      const cmd = buildWorkerStartupCommand('alpha', 1);
      assert.match(cmd, /exec .*claude/);
      assert.equal((cmd.match(/--dangerously-skip-permissions/g) || []).length, 1);
      assert.doesNotMatch(cmd, /dangerously-bypass-approvals-and-sandbox/);
    } finally {
      process.argv = prevArgv;
      if (typeof prevShell === 'string') process.env.SHELL = prevShell;
      else delete process.env.SHELL;
      if (typeof prevCli === 'string') process.env.OMX_TEAM_WORKER_CLI = prevCli;
      else delete process.env.OMX_TEAM_WORKER_CLI;
      if (typeof prevBypass === 'string') process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = prevBypass;
      else delete process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    }
  });

  it('uses zsh without sourcing ~/.zshrc by default and keeps non-login exec semantics', () => {
    const prevShell = process.env.SHELL;
    process.env.SHELL = '/bin/zsh';
    const prevBypass = process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = '0';
    try {
      const cmd = withMockedExistsSync((candidate) => candidate === '/bin/zsh', () =>
        buildWorkerStartupCommand('alpha', 2),
      );
      assert.match(cmd, /OMX_TEAM_WORKER=alpha\/worker-2/);
      assert.match(cmd, /'\/bin\/zsh' -c/);
      assert.doesNotMatch(cmd, /'\/bin\/zsh' -lc\b/);
      assert.doesNotMatch(cmd, /source ~\/\.zshrc/);
      assert.match(cmd, /exec .*codex/);
    } finally {
      if (typeof prevShell === 'string') process.env.SHELL = prevShell;
      else delete process.env.SHELL;
      if (typeof prevBypass === 'string') process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = prevBypass;
      else delete process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    }
  });

  it('accepts Homebrew zsh as a supported worker shell without falling back', () => {
    const prevShell = process.env.SHELL;
    const prevBypass = process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    process.env.SHELL = '/opt/homebrew/bin/zsh';
    process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = '0';
    try {
      const cmd = withMockedExistsSync((candidate) => candidate === '/opt/homebrew/bin/zsh', () =>
        buildWorkerStartupCommand('alpha', 2),
      );
      assert.match(cmd, /'\/opt\/homebrew\/bin\/zsh' -c/);
      assert.doesNotMatch(cmd, /'\/bin\/sh' -c/);
      assert.doesNotMatch(cmd, /source ~\/\.zshrc/);
    } finally {
      if (typeof prevShell === 'string') process.env.SHELL = prevShell;
      else delete process.env.SHELL;
      if (typeof prevBypass === 'string') process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = prevBypass;
      else delete process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    }
  });

  it('accepts MacPorts zsh as a supported worker shell without falling back', () => {
    const prevShell = process.env.SHELL;
    const prevBypass = process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    process.env.SHELL = '/opt/local/bin/zsh';
    process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = '0';
    try {
      const cmd = withMockedExistsSync((candidate) => candidate === '/opt/local/bin/zsh', () =>
        buildWorkerStartupCommand('alpha', 2),
      );
      assert.match(cmd, /'\/opt\/local\/bin\/zsh' -c/);
      assert.doesNotMatch(cmd, /'\/bin\/sh' -c/);
      assert.doesNotMatch(cmd, /source ~\/\.zshrc/);
    } finally {
      if (typeof prevShell === 'string') process.env.SHELL = prevShell;
      else delete process.env.SHELL;
      if (typeof prevBypass === 'string') process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = prevBypass;
      else delete process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    }
  });

  it('prevents issue #2358 bash rc fan-out by default and preserves launch args', () => {
    const prevShell = process.env.SHELL;
    process.env.SHELL = '/bin/bash';
    const prevBypass = process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = '0';
    try {
      const cmd = buildWorkerStartupCommand('alpha', 1, ['--model', 'gpt-5']);
      assert.doesNotMatch(cmd, /source ~\/\.bashrc/);
      assert.match(cmd, /exec .*codex/);
      assert.match(cmd, /--model/);
      assert.match(cmd, /gpt-5/);
    } finally {
      if (typeof prevShell === 'string') process.env.SHELL = prevShell;
      else delete process.env.SHELL;
      if (typeof prevBypass === 'string') process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = prevBypass;
      else delete process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    }
  });

  it('sources worker shell rc files only when explicitly opted in', () => {
    const prevShell = process.env.SHELL;
    const prevBypass = process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    const prevSourceRc = process.env.OMX_TMUX_SOURCE_SHELL_RC;
    process.env.SHELL = '/bin/bash';
    process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = '0';
    try {
      delete process.env.OMX_TMUX_SOURCE_SHELL_RC;
      assert.equal(shouldSourceTeamWorkerShellRc(process.env), false);
      assert.doesNotMatch(
        buildWorkerStartupCommand('alpha', 1, ['--model', 'gpt-5']),
        /source ~\/\.bashrc/,
      );

      process.env.OMX_TMUX_SOURCE_SHELL_RC = '1';
      assert.equal(shouldSourceTeamWorkerShellRc(process.env), true);
      assert.match(
        buildWorkerStartupCommand('alpha', 1, ['--model', 'gpt-5']),
        /source ~\/\.bashrc/,
      );

      delete process.env.OMX_TMUX_SOURCE_SHELL_RC;
      assert.match(
        buildWorkerStartupCommand(
          'alpha',
          1,
          ['--model', 'gpt-5'],
          process.cwd(),
          { OMX_TMUX_SOURCE_SHELL_RC: '1' },
        ),
        /source ~\/\.bashrc/,
        'per-worker explicit opt-in should be honored',
      );
    } finally {
      if (typeof prevShell === 'string') process.env.SHELL = prevShell;
      else delete process.env.SHELL;
      if (typeof prevBypass === 'string') process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = prevBypass;
      else delete process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
      if (typeof prevSourceRc === 'string') process.env.OMX_TMUX_SOURCE_SHELL_RC = prevSourceRc;
      else delete process.env.OMX_TMUX_SOURCE_SHELL_RC;
    }
  });

  it('injects canonical team state env vars when provided', () => {
    const prevShell = process.env.SHELL;
    process.env.SHELL = '/bin/bash';
    const prevBypass = process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = '0';
    try {
      const cmd = buildWorkerStartupCommand(
        'alpha',
        1,
        [],
        '/tmp/worker-cwd',
        {
          OMX_TEAM_STATE_ROOT: '/tmp/leader/.omx/state',
          OMX_TEAM_LEADER_CWD: '/tmp/leader',
        },
      );
      assert.match(cmd, /OMX_TEAM_STATE_ROOT=\/tmp\/leader\/\.omx\/state/);
      assert.match(cmd, /OMX_TEAM_LEADER_CWD=\/tmp\/leader/);
    } finally {
      if (typeof prevShell === 'string') process.env.SHELL = prevShell;
      else delete process.env.SHELL;
      if (typeof prevBypass === 'string') process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = prevBypass;
      else delete process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    }
  });

  it('uses a generated startup script with MSYS paths on win32/MSYS', async () => {
    const originalPlatform = Object.getOwnPropertyDescriptor(process, 'platform');
    const prevMsystem = process.env.MSYSTEM;
    const prevBypass = process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    const stateRoot = 'C:\\omx-state';
    try {
      Object.defineProperty(process, 'platform', { value: 'win32', configurable: true });
      process.env.MSYSTEM = 'MINGW64';
      process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = '0';
      const cmd = writeWorkerStartupScriptCommand(
        'alpha',
        1,
        ['--model', 'gpt-5'],
        'C:\\repo',
        { OMX_TEAM_STATE_ROOT: stateRoot },
        'gemini',
      );
      assert.equal(cmd, `exec /bin/sh '/c/omx-state/team/alpha/runtime/worker-1-startup.sh'`);
      const script = await readFile(join(stateRoot, 'team', 'alpha', 'runtime', 'worker-1-startup.sh'), 'utf-8');
      assert.match(script, /^cd '\/c\/repo'$/m);
      assert.match(script, /^exec '\/bin\/sh' -c /m);
    } finally {
      await rm(stateRoot, { recursive: true, force: true });
      if (originalPlatform) Object.defineProperty(process, 'platform', originalPlatform);
      if (typeof prevMsystem === 'string') process.env.MSYSTEM = prevMsystem;
      else delete process.env.MSYSTEM;
      if (typeof prevBypass === 'string') process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = prevBypass;
      else delete process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    }
  });

  it('does not emit cmd.exe flag wrappers for MSYS startup scripts with cmd shims', async () => {
    const fakeRoot = await mkdtemp(join(tmpdir(), 'omx-worker-startup-msys-cmd-shim-'));
    const fakeBin = join(fakeRoot, 'bin dir');
    const stateRoot = join(fakeRoot, 'state root');
    const startupScriptPath = join(stateRoot, 'team', 'alpha', 'runtime', 'worker-1-startup.sh');
    const originalPlatform = Object.getOwnPropertyDescriptor(process, 'platform');
    const prevPath = process.env.PATH;
    const prevPathext = process.env.PATHEXT;
    const prevMsystem = process.env.MSYSTEM;
    const prevBypass = process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    try {
      await mkdir(fakeBin, { recursive: true });
      const geminiCmdPath = join(fakeBin, 'gemini.cmd');
      await writeFile(geminiCmdPath, '@echo off\r\n');
      Object.defineProperty(process, 'platform', { value: 'win32', configurable: true });
      process.env.PATH = fakeBin;
      process.env.PATHEXT = '.CMD';
      process.env.MSYSTEM = 'MINGW64';
      process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = '0';

      const cmd = writeWorkerStartupScriptCommand(
        'alpha',
        1,
        ['--model', 'gemini-2.5-pro'],
        'C:\\repo with space',
        { OMX_TEAM_STATE_ROOT: stateRoot },
        'gemini',
      );

      assert.equal(cmd, `exec /bin/sh '${startupScriptPath}'`);
      const script = await readFile(startupScriptPath, 'utf-8');
      assert.doesNotMatch(script, /cmd\.exe/i);
      assert.doesNotMatch(script, /'\/d'|'\/s'|'\/c'|\s\/d\s|\s\/s\s|\s\/c\s/i);
      assert.match(script, /^cd '\/c\/repo with space'$/m);
      assert.match(script, /^exec '\/bin\/sh' -c /m);
      assert.match(script, new RegExp(escapeRegExp(geminiCmdPath)));
      assert.match(script, /--approval-mode/);
      assert.match(script, /yolo/);
    } finally {
      await rm(fakeRoot, { recursive: true, force: true });
      if (originalPlatform) Object.defineProperty(process, 'platform', originalPlatform);
      if (typeof prevPath === 'string') process.env.PATH = prevPath;
      else delete process.env.PATH;
      if (typeof prevPathext === 'string') process.env.PATHEXT = prevPathext;
      else delete process.env.PATHEXT;
      if (typeof prevMsystem === 'string') process.env.MSYSTEM = prevMsystem;
      else delete process.env.MSYSTEM;
      if (typeof prevBypass === 'string') process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = prevBypass;
      else delete process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    }
  });

  it('wraps MSYS prompt worker cmd shims for shell-free Windows spawn', async () => {
    const fakeRoot = await mkdtemp(join(tmpdir(), 'omx-worker-process-msys-bat-shim-'));
    const fakeBin = join(fakeRoot, 'bin dir');
    const originalPlatform = Object.getOwnPropertyDescriptor(process, 'platform');
    const prevPath = process.env.PATH;
    const prevPathext = process.env.PATHEXT;
    const prevMsystem = process.env.MSYSTEM;
    const prevBypass = process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    const prevComSpec = process.env.ComSpec;
    try {
      await mkdir(fakeBin, { recursive: true });
      const geminiBatPath = join(fakeBin, 'gemini.bat');
      await writeFile(geminiBatPath, '@echo off\r\n');
      Object.defineProperty(process, 'platform', { value: 'win32', configurable: true });
      process.env.PATH = fakeBin;
      process.env.PATHEXT = '.BAT';
      process.env.MSYSTEM = 'MINGW64';
      process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = '0';
      process.env.ComSpec = 'C:\\Windows\\System32\\cmd.exe';

      const spec = buildWorkerProcessLaunchSpec(
        'alpha',
        1,
        ['--model', 'gemini-2.5-pro'],
        'C:\\repo with space',
        {},
        'gemini',
      );

      assert.equal(spec.command, 'C:\\Windows\\System32\\cmd.exe');
      assert.deepEqual(spec.args.slice(0, 3), ['/d', '/s', '/c']);
      assert.match(spec.args[3] ?? '', new RegExp(escapeRegExp(geminiBatPath)));
      assert.match(spec.args[3] ?? '', /--approval-mode/);
      assert.match(spec.args[3] ?? '', /yolo/);
      assert.equal(spec.env.OMX_LEADER_CLI_PATH, geminiBatPath);
      assert.notEqual(spec.command, geminiBatPath);
    } finally {
      await rm(fakeRoot, { recursive: true, force: true });
      if (originalPlatform) Object.defineProperty(process, 'platform', originalPlatform);
      if (typeof prevPath === 'string') process.env.PATH = prevPath;
      else delete process.env.PATH;
      if (typeof prevPathext === 'string') process.env.PATHEXT = prevPathext;
      else delete process.env.PATHEXT;
      if (typeof prevMsystem === 'string') process.env.MSYSTEM = prevMsystem;
      else delete process.env.MSYSTEM;
      if (typeof prevBypass === 'string') process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = prevBypass;
      else delete process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
      if (typeof prevComSpec === 'string') process.env.ComSpec = prevComSpec;
      else delete process.env.ComSpec;
    }
  });

  it('writes a short worker startup script under team runtime state when available', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-worker-startup-script-'));
    const stateRoot = join(wd, '.omx', 'state');
    const prevShell = process.env.SHELL;
    const prevBypass = process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    const prevHudOwner = process.env.OMX_TMUX_HUD_OWNER;
    const prevHudLeaderPane = process.env.OMX_TMUX_HUD_LEADER_PANE;
    process.env.SHELL = '/bin/bash';
    process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = '0';
    process.env.OMX_TMUX_HUD_OWNER = '1';
    process.env.OMX_TMUX_HUD_LEADER_PANE = '%leader';
    try {
      const cmd = writeWorkerStartupScriptCommand(
        'alpha',
        1,
        ['--model', 'gpt-5'],
        wd,
        {
          OMX_TEAM_STATE_ROOT: stateRoot,
          OMX_TEAM_LEADER_CWD: wd,
          OMX_TMUX_HUD_OWNER: '1',
          OMX_TMUX_HUD_LEADER_PANE: '%leader',
        },
        'gemini',
      );
      assert.equal(cmd, `exec /bin/sh '${stateRoot}/team/alpha/runtime/worker-1-startup.sh'`);
      const script = await readFile(join(stateRoot, 'team', 'alpha', 'runtime', 'worker-1-startup.sh'), 'utf-8');
      assert.match(script, /^#!\/bin\/sh/m);
      assert.match(script, new RegExp(`cd '${wd.replace(/'/g, `'\\\\''`)}'`));
      assert.match(script, /^unset OMX_TMUX_HUD_OWNER OMX_TMUX_HUD_LEADER_PANE$/m);
      assert.match(script, /export OMX_TEAM_STATE_ROOT=/);
      assert.doesNotMatch(script, /^export OMX_TMUX_HUD_OWNER=/m);
      assert.doesNotMatch(script, /^export OMX_TMUX_HUD_LEADER_PANE=/m);
      assert.match(script, /exec '\/bin\/bash' -c /);
      assert.doesNotMatch(cmd ?? '', /OMX_TEAM_STATE_ROOT=/, 'tmux command should point at script instead of inlining env');
    } finally {
      if (typeof prevShell === 'string') process.env.SHELL = prevShell;
      else delete process.env.SHELL;
      if (typeof prevBypass === 'string') process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = prevBypass;
      else delete process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
      if (typeof prevHudOwner === 'string') process.env.OMX_TMUX_HUD_OWNER = prevHudOwner;
      else delete process.env.OMX_TMUX_HUD_OWNER;
      if (typeof prevHudLeaderPane === 'string') process.env.OMX_TMUX_HUD_LEADER_PANE = prevHudLeaderPane;
      else delete process.env.OMX_TMUX_HUD_LEADER_PANE;
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('trusts worktree .mise.toml before worker launch when mise is available', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-worker-mise-trust-'));
    const fakeBin = join(wd, 'bin');
    const logPath = join(wd, 'mise.log');
    const previousPath = process.env.PATH;
    try {
      await mkdir(fakeBin, { recursive: true });
      await writeFile(join(wd, '.mise.toml'), '[tools]\nnode = "latest"\n');
      await writeFile(
        join(fakeBin, 'mise'),
        `#!/bin/sh\nprintf '%s\\n' "$*" >> '${logPath}'\nexit 0\n`,
      );
      await chmod(join(fakeBin, 'mise'), 0o755);
      process.env.PATH = `${fakeBin}:${previousPath ?? ''}`;
      assert.equal(trustWorkerMiseConfigIfAvailable(wd), true);
      assert.match(await readFile(logPath, 'utf-8'), new RegExp(`trust --yes ${wd.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\\\$&')}\\/\\.mise\\.toml`));
    } finally {
      if (typeof previousPath === 'string') process.env.PATH = previousPath;
      else delete process.env.PATH;
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('fails soft when .mise.toml exists but mise is unavailable', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-worker-mise-missing-'));
    try {
      await writeFile(join(wd, '.mise.toml'), '[tools]\nnode = "latest"\n');
      withEmptyPath(() => {
        assert.equal(trustWorkerMiseConfigIfAvailable(wd), false);
      });
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('inherits only allowlisted ambient proxy env vars for tmux startup commands', () => {
    const prevShell = process.env.SHELL;
    const prevBypass = process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    const prevHttpsProxy = process.env.HTTPS_PROXY;
    const prevHttpProxy = process.env.HTTP_PROXY;
    const prevNoProxy = process.env.NO_PROXY;
    const prevLowerHttpsProxy = process.env.https_proxy;
    const prevCustom = process.env.AWS_SECRET_ACCESS_KEY;
    process.env.SHELL = '/bin/bash';
    process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = '0';
    process.env.HTTPS_PROXY = 'https://upper-proxy.example:443';
    process.env.HTTP_PROXY = 'http://upper-proxy.example:80';
    process.env.NO_PROXY = 'localhost,127.0.0.1';
    process.env.https_proxy = 'https://lower-proxy.example:443';
    process.env.AWS_SECRET_ACCESS_KEY = 'should-not-inherit';
    try {
      const cmd = buildWorkerStartupCommand('alpha', 1, [], '/tmp/project');
      assert.match(cmd, /HTTPS_PROXY=https:\/\/upper-proxy\.example:443/);
      assert.match(cmd, /HTTP_PROXY=http:\/\/upper-proxy\.example:80/);
      assert.match(cmd, /NO_PROXY=localhost,127\.0\.0\.1/);
      assert.match(cmd, /https_proxy=https:\/\/lower-proxy\.example:443/);
      assert.doesNotMatch(cmd, /AWS_SECRET_ACCESS_KEY=should-not-inherit/);
    } finally {
      if (typeof prevShell === 'string') process.env.SHELL = prevShell;
      else delete process.env.SHELL;
      if (typeof prevBypass === 'string') process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = prevBypass;
      else delete process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
      if (typeof prevHttpsProxy === 'string') process.env.HTTPS_PROXY = prevHttpsProxy;
      else delete process.env.HTTPS_PROXY;
      if (typeof prevHttpProxy === 'string') process.env.HTTP_PROXY = prevHttpProxy;
      else delete process.env.HTTP_PROXY;
      if (typeof prevNoProxy === 'string') process.env.NO_PROXY = prevNoProxy;
      else delete process.env.NO_PROXY;
      if (typeof prevLowerHttpsProxy === 'string') process.env.https_proxy = prevLowerHttpsProxy;
      else delete process.env.https_proxy;
      if (typeof prevCustom === 'string') process.env.AWS_SECRET_ACCESS_KEY = prevCustom;
      else delete process.env.AWS_SECRET_ACCESS_KEY;
    }
  });

  it('preserves explicit worker env precedence over inherited ambient proxy vars', () => {
    const prevShell = process.env.SHELL;
    const prevBypass = process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    const prevHttpsProxy = process.env.HTTPS_PROXY;
    process.env.SHELL = '/bin/bash';
    process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = '0';
    process.env.HTTPS_PROXY = 'https://ambient-proxy.example:443';
    try {
      const cmd = buildWorkerStartupCommand(
        'alpha',
        1,
        [],
        '/tmp/project',
        { HTTPS_PROXY: 'https://explicit-proxy.example:8443' },
      );
      assert.match(cmd, /HTTPS_PROXY=https:\/\/explicit-proxy\.example:8443/);
      assert.doesNotMatch(cmd, /HTTPS_PROXY=https:\/\/ambient-proxy\.example:443/);
    } finally {
      if (typeof prevShell === 'string') process.env.SHELL = prevShell;
      else delete process.env.SHELL;
      if (typeof prevBypass === 'string') process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = prevBypass;
      else delete process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
      if (typeof prevHttpsProxy === 'string') process.env.HTTPS_PROXY = prevHttpsProxy;
      else delete process.env.HTTPS_PROXY;
    }
  });

  it('resolves POSIX leader paths before building fish worker startup commands', async () => {
    const fakeBin = await mkdtemp(join(tmpdir(), 'omx-worker-startup-posix-'));
    const prevPath = process.env.PATH;
    const prevShell = process.env.SHELL;
    const prevBypass = process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    process.env.PATH = fakeBin;
    process.env.SHELL = '/bin/fish';
    process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = '0';
    try {
      const nodePath = join(fakeBin, 'node');
      const codexPath = join(fakeBin, 'codex');
      await writeFile(nodePath, '#!/bin/sh\n');
      await writeFile(codexPath, '#!/bin/sh\n');
      await chmod(nodePath, 0o755);
      await chmod(codexPath, 0o755);

      const { buildWorkerStartupCommand: buildFreshWorkerStartupCommand } = await import(`../tmux-session.js?posix-path=${Date.now()}`);
      const cmd = buildFreshWorkerStartupCommand(
        'alpha',
        1,
        ['-c', 'model_reasoning_effort="low"'],
        process.cwd(),
        {},
        'codex',
      );

      assert.match(cmd, new RegExp(escapeRegExp(`OMX_LEADER_NODE_PATH=${nodePath}`)));
      assert.match(cmd, new RegExp(escapeRegExp(`OMX_LEADER_CLI_PATH=${codexPath}`)));
      assert.match(cmd, new RegExp(escapeRegExp(`export PATH='\\''${fakeBin}'\\'':$PATH; exec '\\''${codexPath}'\\''`)));
      assert.doesNotMatch(cmd, /export PATH='\\''node'\\'':\$PATH/);
      assert.doesNotMatch(cmd, / exec codex(?:\s|')/);
    } finally {
      if (typeof prevPath === 'string') process.env.PATH = prevPath;
      else delete process.env.PATH;
      if (typeof prevShell === 'string') process.env.SHELL = prevShell;
      else delete process.env.SHELL;
      if (typeof prevBypass === 'string') process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = prevBypass;
      else delete process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
      await rm(fakeBin, { recursive: true, force: true });
    }
  });

  it('inherits bypass flag from process argv once', () => {
    const prevArgv = process.argv;
    const prevShell = process.env.SHELL;
    process.env.SHELL = '/bin/bash';
    const prevBypass = process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = '0';
    process.argv = ['node', 'omx', '--dangerously-bypass-approvals-and-sandbox'];
    try {
      const cmd = buildWorkerStartupCommand('alpha', 1, ['--dangerously-bypass-approvals-and-sandbox']);
      const matches = cmd.match(/--dangerously-bypass-approvals-and-sandbox/g) || [];
      assert.equal(matches.length, 1);
    } finally {
      process.argv = prevArgv;
      if (typeof prevShell === 'string') process.env.SHELL = prevShell;
      else delete process.env.SHELL;
      if (typeof prevBypass === 'string') process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = prevBypass;
      else delete process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    }
  });

  it('maps --madmax to bypass flag in worker command', () => {
    const prevArgv = process.argv;
    const prevShell = process.env.SHELL;
    process.env.SHELL = '/bin/bash';
    const prevBypass = process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = '0';
    process.argv = ['node', 'omx', '--madmax'];
    try {
      const cmd = buildWorkerStartupCommand('alpha', 1);
      const matches = cmd.match(/--dangerously-bypass-approvals-and-sandbox/g) || [];
      assert.equal(matches.length, 1);
    } finally {
      process.argv = prevArgv;
      if (typeof prevShell === 'string') process.env.SHELL = prevShell;
      else delete process.env.SHELL;
      if (typeof prevBypass === 'string') process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = prevBypass;
      else delete process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    }
  });

  it('preserves reasoning override args in worker command', () => {
    const prevShell = process.env.SHELL;
    process.env.SHELL = '/bin/bash';
    const prevBypass = process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = '0';
    try {
      const cmd = buildWorkerStartupCommand('alpha', 1, ['-c', 'model_reasoning_effort="xhigh"']);
      assert.match(cmd, /exec .*codex/);
      assert.match(cmd, /'-c'/);
      assert.match(cmd, /'model_reasoning_effort=\"xhigh\"'/);
    } finally {
      if (typeof prevShell === 'string') process.env.SHELL = prevShell;
      else delete process.env.SHELL;
      if (typeof prevBypass === 'string') process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = prevBypass;
      else delete process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    }
  });

  it('forces codex bypass under explicit launch-arg profiles', () => {
    const prevShell = process.env.SHELL;
    process.env.SHELL = '/bin/bash';
    const prevBypass = process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = '0';
    try {
      const profiles = [
        ['--model', 'gpt-5', '-c', 'model_reasoning_effort="high"'],
        ['--model', 'gpt-5.6-luna', '-c', 'model_reasoning_effort="low"'],
      ];

      for (const launchArgs of profiles) {
        const cmd = buildWorkerStartupCommand('alpha', 1, launchArgs, process.cwd(), {}, 'codex');
        assert.match(cmd, /exec .*codex/);
        assert.equal((cmd.match(/--dangerously-bypass-approvals-and-sandbox/g) || []).length, 1);
        assert.match(cmd, /--model/);
        assert.match(cmd, new RegExp(launchArgs[1]!.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
        assert.match(cmd, new RegExp(launchArgs[3]!.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
      }
    } finally {
      if (typeof prevShell === 'string') process.env.SHELL = prevShell;
      else delete process.env.SHELL;
      if (typeof prevBypass === 'string') process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = prevBypass;
      else delete process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    }
  });

  it('supports worker-specific reasoning overrides for codex and strips them for claude workers', () => {
    const prevShell = process.env.SHELL;
    const prevBypass = process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    process.env.SHELL = '/bin/bash';
    process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = '0';
    try {
      const codexCmd = buildWorkerStartupCommand('alpha', 1, ['-c', 'model_reasoning_effort="low"'], process.cwd(), {}, 'codex');
      const claudeCmd = buildWorkerStartupCommand('alpha', 2, ['-c', 'model_reasoning_effort="high"'], process.cwd(), {}, 'claude');
      assert.match(codexCmd, /exec .*codex/);
      assert.match(codexCmd, /'model_reasoning_effort="low"'/);
      assert.match(claudeCmd, /exec .*claude/);
      assert.equal((claudeCmd.match(/--dangerously-skip-permissions/g) || []).length, 1);
      assert.doesNotMatch(claudeCmd, /model_reasoning_effort/);
    } finally {
      if (typeof prevShell === 'string') process.env.SHELL = prevShell;
      else delete process.env.SHELL;
      if (typeof prevBypass === 'string') process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = prevBypass;
      else delete process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    }
  });

  it('injects model_instructions_file override by default', () => {
    const prevShell = process.env.SHELL;
    process.env.SHELL = '/bin/bash';
    const prevBypass = process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    const prevInstr = process.env.OMX_MODEL_INSTRUCTIONS_FILE;
    delete process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT; // default enabled
    delete process.env.OMX_MODEL_INSTRUCTIONS_FILE;
    try {
      const cmd = buildWorkerStartupCommand('alpha', 1, [], '/tmp/project');
      assert.match(cmd, /'-c'/);
      assert.match(cmd, /model_instructions_file=/);
      assert.match(cmd, /AGENTS\.md/);
    } finally {
      if (typeof prevShell === 'string') process.env.SHELL = prevShell;
      else delete process.env.SHELL;
      if (typeof prevBypass === 'string') process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = prevBypass;
      else delete process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
      if (typeof prevInstr === 'string') process.env.OMX_MODEL_INSTRUCTIONS_FILE = prevInstr;
      else delete process.env.OMX_MODEL_INSTRUCTIONS_FILE;
    }
  });


  it('uses per-worker OMX_MODEL_INSTRUCTIONS_FILE from extraEnv when building process launch spec', () => {
    const prevBypass = process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    const prevInstr = process.env.OMX_MODEL_INSTRUCTIONS_FILE;
    delete process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    delete process.env.OMX_MODEL_INSTRUCTIONS_FILE;
    try {
      const spec = buildWorkerProcessLaunchSpec(
        'alpha',
        1,
        ['-c', 'model_reasoning_effort="low"'],
        '/tmp/project',
        { OMX_MODEL_INSTRUCTIONS_FILE: '/tmp/project/.omx/state/team/alpha/workers/worker-1/AGENTS.md' },
        'codex',
      );
      const joined = spec.args.join(' ');
      assert.match(joined, /model_reasoning_effort="low"/);
      assert.match(joined, /model_instructions_file="\/tmp\/project\/.omx\/state\/team\/alpha\/workers\/worker-1\/AGENTS\.md"/);
    } finally {
      if (typeof prevBypass === 'string') process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = prevBypass;
      else delete process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
      if (typeof prevInstr === 'string') process.env.OMX_MODEL_INSTRUCTIONS_FILE = prevInstr;
      else delete process.env.OMX_MODEL_INSTRUCTIONS_FILE;
    }
  });

  it('recognizes every model-instructions config spelling before -- and ignores positional suffixes', () => {
    const previousBypass = process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    const customOverride = 'model_instructions_file="/tmp/custom.md"';
    const configForms = [
      ['-c', customOverride],
      ['--config', customOverride],
      [`-c=${customOverride}`],
      [`--config=${customOverride}`],
    ];
    delete process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    try {
      for (const launchArgs of configForms) {
        const spec = buildWorkerProcessLaunchSpec('alpha', 1, launchArgs, '/tmp/project', {}, 'codex', undefined, 'explore');
        assert.equal(spec.args.filter((arg) => arg.includes('model_instructions_file=')).length, 1);
        assert.ok(spec.args.some((arg) => arg.includes(customOverride)));
      }

      for (const launchArgs of configForms) {
        const spec = buildWorkerProcessLaunchSpec('alpha', 1, ['--', ...launchArgs], '/tmp/project', {}, 'codex', undefined, 'explore');
        const marker = spec.args.indexOf('--');
        assert.ok(marker > 0);
        assert.ok(spec.args.slice(0, marker).some((arg) => arg.includes('model_instructions_file="/tmp/project/AGENTS.md"')));
        assert.deepEqual(spec.args.slice(marker + 1), launchArgs);
      }
    } finally {
      if (typeof previousBypass === 'string') process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = previousBypass;
      else delete process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    }
  });


  it('does not synthesize absent first-party OMX MCP server tables for Codex team workers', async () => {
    const prevBypass = process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    const prevCompat = process.env.OMX_TEAM_WORKER_MCP_COMPAT;
    const prevCodexHome = process.env.CODEX_HOME;
    const codexHome = await mkdtemp(join(tmpdir(), 'omx-team-no-mcp-config-'));
    try {
      await writeFile(join(codexHome, 'config.toml'), '[mcp_servers.gitnexus]\ncommand = "gitnexus"\n');
      process.env.CODEX_HOME = codexHome;
      process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = '0';
      delete process.env.OMX_TEAM_WORKER_MCP_COMPAT;
      const cmd = buildWorkerStartupCommand('alpha', 1, [], '/tmp/project', {}, 'codex');
      for (const server of ['omx_state', 'omx_memory', 'omx_code_intel', 'omx_trace', 'omx_wiki', 'omx_hermes']) {
        assert.doesNotMatch(cmd, new RegExp(`mcp_servers\\.${server}\\.enabled=false`));
      }
    } finally {
      await rm(codexHome, { recursive: true, force: true });
      if (typeof prevBypass === 'string') process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = prevBypass;
      else delete process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
      if (typeof prevCompat === 'string') process.env.OMX_TEAM_WORKER_MCP_COMPAT = prevCompat;
      else delete process.env.OMX_TEAM_WORKER_MCP_COMPAT;
      if (typeof prevCodexHome === 'string') process.env.CODEX_HOME = prevCodexHome;
      else delete process.env.CODEX_HOME;
    }
  });

  it('disables configured first-party OMX MCP compatibility servers for Codex team workers by default', async () => {
    const prevBypass = process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    const prevCompat = process.env.OMX_TEAM_WORKER_MCP_COMPAT;
    const prevCodexHome = process.env.CODEX_HOME;
    const codexHome = await mkdtemp(join(tmpdir(), 'omx-team-mcp-config-'));
    try {
      await writeFile(
        join(codexHome, 'config.toml'),
        ['omx_state', 'omx_memory', 'omx_code_intel', 'omx_trace', 'omx_wiki', 'omx_hermes']
          .map((server) => `[mcp_servers.${server}]\ncommand = "omx"\nargs = ["mcp-serve", "${server}"]\n`)
          .join('\n'),
      );
      process.env.CODEX_HOME = codexHome;
      process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = '0';
      delete process.env.OMX_TEAM_WORKER_MCP_COMPAT;
      const cmd = buildWorkerStartupCommand('alpha', 1, [], '/tmp/project', {}, 'codex');
      for (const server of ['omx_state', 'omx_memory', 'omx_code_intel', 'omx_trace', 'omx_wiki', 'omx_hermes']) {
        assert.match(cmd, new RegExp(`mcp_servers\\.${server}\\.enabled=false`));
      }
    } finally {
      await rm(codexHome, { recursive: true, force: true });
      if (typeof prevBypass === 'string') process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = prevBypass;
      else delete process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
      if (typeof prevCompat === 'string') process.env.OMX_TEAM_WORKER_MCP_COMPAT = prevCompat;
      else delete process.env.OMX_TEAM_WORKER_MCP_COMPAT;
      if (typeof prevCodexHome === 'string') process.env.CODEX_HOME = prevCodexHome;
      else delete process.env.CODEX_HOME;
    }
  });

  it('recognizes every MCP config spelling before -- and inserts generated overrides before positional suffixes', async () => {
    const stateRoot = await mkdtemp(join(tmpdir(), 'omx-team-mcp-config-forms-'));
    const codexHome = await mkdtemp(join(tmpdir(), 'omx-team-mcp-home-'));
    const previousBypass = process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    const previousCompat = process.env.OMX_TEAM_WORKER_MCP_COMPAT;
    const enabledOverride = 'mcp_servers.omx_state.enabled=true';
    const configForms = [
      ['-c', enabledOverride],
      ['--config', enabledOverride],
      [`-c=${enabledOverride}`],
      [`--config=${enabledOverride}`],
    ];
    try {
      await writeFile(join(codexHome, 'config.toml'), '[mcp_servers.omx_state]\ncommand = "omx"\n');
      process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = '0';
      delete process.env.OMX_TEAM_WORKER_MCP_COMPAT;
      const startupEnv = { OMX_TEAM_STATE_ROOT: stateRoot, CODEX_HOME: codexHome };

      for (const [index, launchArgs] of configForms.entries()) {
        writeWorkerStartupScriptCommand('alpha', index + 1, launchArgs, '/tmp/project', startupEnv, 'codex', undefined, 'explore');
        const script = await readFile(join(stateRoot, 'team', 'alpha', 'runtime', `worker-${index + 1}-startup.sh`), 'utf-8');
        assert.equal((script.match(/mcp_servers\.omx_state\.enabled=/g) ?? []).length, 1);
        assert.match(script, /mcp_servers\.omx_state\.enabled=true/);
        assert.doesNotMatch(script, /mcp_servers\.omx_state\.enabled=false/);
      }

      for (const [index, launchArgs] of configForms.entries()) {
        const workerIndex = index + 10;
        writeWorkerStartupScriptCommand('alpha', workerIndex, ['--', ...launchArgs], '/tmp/project', startupEnv, 'codex', undefined, 'explore');
        const script = await readFile(join(stateRoot, 'team', 'alpha', 'runtime', `worker-${workerIndex}-startup.sh`), 'utf-8');
        const generatedIndex = script.indexOf('mcp_servers.omx_state.enabled=false');
        const positionalIndex = script.indexOf('mcp_servers.omx_state.enabled=true');
        assert.ok(generatedIndex >= 0 && generatedIndex < positionalIndex);
      }
    } finally {
      if (typeof previousBypass === 'string') process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = previousBypass;
      else delete process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
      if (typeof previousCompat === 'string') process.env.OMX_TEAM_WORKER_MCP_COMPAT = previousCompat;
      else delete process.env.OMX_TEAM_WORKER_MCP_COMPAT;
      await rm(stateRoot, { recursive: true, force: true });
      await rm(codexHome, { recursive: true, force: true });
    }
  });

  it('preserves explicit team-worker MCP compatibility opt-in', async () => {
    const prevBypass = process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    const prevCompat = process.env.OMX_TEAM_WORKER_MCP_COMPAT;
    const prevCodexHome = process.env.CODEX_HOME;
    const codexHome = await mkdtemp(join(tmpdir(), 'omx-team-mcp-compat-'));
    try {
      await writeFile(join(codexHome, 'config.toml'), '[mcp_servers.omx_state]\ncommand = "omx"\n');
      process.env.CODEX_HOME = codexHome;
      process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = '0';
      process.env.OMX_TEAM_WORKER_MCP_COMPAT = '1';
      const cmd = buildWorkerStartupCommand('alpha', 1, [], '/tmp/project', {}, 'codex');
      assert.doesNotMatch(cmd, /mcp_servers\.omx_state\.enabled=false/);
    } finally {
      await rm(codexHome, { recursive: true, force: true });
      if (typeof prevBypass === 'string') process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = prevBypass;
      else delete process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
      if (typeof prevCompat === 'string') process.env.OMX_TEAM_WORKER_MCP_COMPAT = prevCompat;
      else delete process.env.OMX_TEAM_WORKER_MCP_COMPAT;
      if (typeof prevCodexHome === 'string') process.env.CODEX_HOME = prevCodexHome;
      else delete process.env.CODEX_HOME;
    }
  });

  it('does not inject model_instructions_file override when disabled', () => {
    const prevShell = process.env.SHELL;
    process.env.SHELL = '/bin/bash';
    const prevBypass = process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = '0';
    try {
      const cmd = buildWorkerStartupCommand('alpha', 1, [], '/tmp/project');
      assert.doesNotMatch(cmd, /model_instructions_file=/);
    } finally {
      if (typeof prevShell === 'string') process.env.SHELL = prevShell;
      else delete process.env.SHELL;
      if (typeof prevBypass === 'string') process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = prevBypass;
      else delete process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    }
  });

  it('does not inject model_instructions_file when already provided in launch args', () => {
    const prevShell = process.env.SHELL;
    process.env.SHELL = '/bin/bash';
    const prevBypass = process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    delete process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT; // default enabled
    try {
      const cmd = buildWorkerStartupCommand(
        'alpha',
        1,
        ['-c', 'model_instructions_file="/tmp/custom.md"'],
        '/tmp/project',
      );
      const matches = cmd.match(/model_instructions_file=/g) || [];
      assert.equal(matches.length, 1);
      assert.match(cmd, /custom\.md/);
    } finally {
      if (typeof prevShell === 'string') process.env.SHELL = prevShell;
      else delete process.env.SHELL;
      if (typeof prevBypass === 'string') process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = prevBypass;
      else delete process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    }
  });

  it('translates model_instructions_file path for MSYS2/Git Bash environments', () => {
    const prevShell = process.env.SHELL;
    const prevBypass = process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    const prevInstructions = process.env.OMX_MODEL_INSTRUCTIONS_FILE;
    const prevMsystem = process.env.MSYSTEM;
    const origPlatform = Object.getOwnPropertyDescriptor(process, 'platform');
    process.env.SHELL = '/bin/bash';
    delete process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT; // default enabled
    process.env.OMX_MODEL_INSTRUCTIONS_FILE = 'C:\\repo\\AGENTS.md';
    process.env.MSYSTEM = 'MINGW64';
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true });
    try {
      const cmd = buildWorkerStartupCommand('alpha', 1, [], 'C:\\repo');
      assert.match(cmd, /model_instructions_file=\"\/c\/repo\/AGENTS\.md\"/);
    } finally {
      if (origPlatform) Object.defineProperty(process, 'platform', origPlatform);
      if (typeof prevShell === 'string') process.env.SHELL = prevShell;
      else delete process.env.SHELL;
      if (typeof prevBypass === 'string') process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = prevBypass;
      else delete process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
      if (typeof prevInstructions === 'string') process.env.OMX_MODEL_INSTRUCTIONS_FILE = prevInstructions;
      else delete process.env.OMX_MODEL_INSTRUCTIONS_FILE;
      if (typeof prevMsystem === 'string') process.env.MSYSTEM = prevMsystem;
      else delete process.env.MSYSTEM;
    }
  });

  it('ignores unsupported SHELL values and resolves a supported worker shell', () => {
    const prevShell = process.env.SHELL;
    const prevBypass = process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    process.env.SHELL = '/usr/bin/fish';
    process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = '0';
    try {
      const cmd = buildWorkerStartupCommand('alpha', 1, [], process.cwd());
      assert.doesNotMatch(cmd, /fish/, 'worker shell must not inherit unsupported fish SHELL');
      assert.match(cmd, /\/(?:bin|usr\/bin|usr\/local\/bin|opt\/homebrew\/bin)\/(?:zsh|bash)\b|\/bin\/sh\b/);
    } finally {
      if (typeof prevShell === 'string') process.env.SHELL = prevShell;
      else delete process.env.SHELL;
      if (typeof prevBypass === 'string') process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = prevBypass;
      else delete process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    }
  });

  it('never emits fish-style PATH manipulation for unsupported SHELL values', () => {
    const prevShell = process.env.SHELL;
    const prevBypass = process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    process.env.SHELL = '/usr/bin/fish';
    process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = '0';
    try {
      const cmd = buildWorkerStartupCommand('alpha', 1, [], process.cwd());
      assert.doesNotMatch(cmd, /set -x PATH/, 'must not emit fish PATH syntax');
    } finally {
      if (typeof prevShell === 'string') process.env.SHELL = prevShell;
      else delete process.env.SHELL;
      if (typeof prevBypass === 'string') process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = prevBypass;
      else delete process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    }
  });

  it('uses /bin/sh on MSYS2/Windows regardless of zsh availability', () => {
    const prevShell = process.env.SHELL;
    const prevBypass = process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    const prevMsystem = process.env.MSYSTEM;
    const origPlatform = Object.getOwnPropertyDescriptor(process, 'platform');
    process.env.SHELL = '/bin/zsh';
    process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = '0';
    process.env.MSYSTEM = 'MINGW64';
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true });
    try {
      const cmd = buildWorkerStartupCommand('alpha', 1, [], 'C:\\repo');
      assert.match(cmd, /\/bin\/sh/, 'must use /bin/sh on MSYS2/Windows');
      assert.doesNotMatch(cmd, /\/zsh/, 'must not attempt zsh on Windows');
      assert.doesNotMatch(cmd, /\.zshrc/, 'must not source zshrc on Windows');
    } finally {
      if (origPlatform) Object.defineProperty(process, 'platform', origPlatform);
      if (typeof prevShell === 'string') process.env.SHELL = prevShell;
      else delete process.env.SHELL;
      if (typeof prevBypass === 'string') process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = prevBypass;
      else delete process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
      if (typeof prevMsystem === 'string') process.env.MSYSTEM = prevMsystem;
      else delete process.env.MSYSTEM;
    }
  });

  it('uses a native PowerShell startup command on native Windows instead of /bin/sh -lc', async () => {
    const fakeBin = await mkdtemp(join(tmpdir(), 'omx-worker-startup-win32-'));
    const prevPath = process.env.PATH;
    const prevPathext = process.env.PATHEXT;
    const prevShell = process.env.SHELL;
    const prevBypass = process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    const prevLeaderNodePath = process.env.OMX_LEADER_NODE_PATH;
    const prevMsystem = process.env.MSYSTEM;
    const prevOstype = process.env.OSTYPE;
    const prevWsl = process.env.WSL_DISTRO_NAME;
    const prevWslInterop = process.env.WSL_INTEROP;
    const origPlatform = Object.getOwnPropertyDescriptor(process, 'platform');
    const restoreProcVersion = neutralizeWslProcVersionForNativeWindowsTest();
    process.env.PATH = fakeBin;
    process.env.PATHEXT = '.PS1';
    process.env.SHELL = '/bin/zsh';
    process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = '0';
    process.env.OMX_LEADER_NODE_PATH = 'C:\\Program Files\\nodejs\\node.exe';
    delete process.env.MSYSTEM;
    delete process.env.OSTYPE;
    delete process.env.WSL_DISTRO_NAME;
    delete process.env.WSL_INTEROP;
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true });
    try {
      const codexPs1Path = join(fakeBin, 'codex.ps1');
      await writeFile(codexPs1Path, '');

      const cmd = buildWorkerStartupCommand('alpha', 1, ['--model', 'gpt-5'], 'C:\\repo');
      assert.doesNotMatch(cmd, /\/bin\/sh -lc/, 'native Windows workers must not launch through POSIX sh');
      assert.match(cmd, /^powershell\.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -EncodedCommand /);

      const encoded = cmd.replace(/^powershell\.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -EncodedCommand /, '');
      const decoded = Buffer.from(encoded, 'base64').toString('utf16le');
      assert.match(decoded, /\$env:PATH = 'C:\\Program Files\\nodejs;' \+ \$env:PATH/);
      assert.match(decoded, /\$env:OMX_TEAM_WORKER = 'alpha\/worker-1'/);
      assert.match(decoded, new RegExp(escapeRegExp(`'-File' '${codexPs1Path}'`)));
      assert.match(decoded, /'--model' 'gpt-5'/);
      assert.match(decoded, /'--dangerously-bypass-approvals-and-sandbox'/);
    } finally {
      restoreProcVersion();
      if (origPlatform) Object.defineProperty(process, 'platform', origPlatform);
      if (typeof prevPath === 'string') process.env.PATH = prevPath;
      else delete process.env.PATH;
      if (typeof prevPathext === 'string') process.env.PATHEXT = prevPathext;
      else delete process.env.PATHEXT;
      if (typeof prevShell === 'string') process.env.SHELL = prevShell;
      else delete process.env.SHELL;
      if (typeof prevBypass === 'string') process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = prevBypass;
      else delete process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
      if (typeof prevLeaderNodePath === 'string') process.env.OMX_LEADER_NODE_PATH = prevLeaderNodePath;
      else delete process.env.OMX_LEADER_NODE_PATH;
      if (typeof prevMsystem === 'string') process.env.MSYSTEM = prevMsystem;
      else delete process.env.MSYSTEM;
      if (typeof prevOstype === 'string') process.env.OSTYPE = prevOstype;
      else delete process.env.OSTYPE;
      if (typeof prevWsl === 'string') process.env.WSL_DISTRO_NAME = prevWsl;
      else delete process.env.WSL_DISTRO_NAME;
      if (typeof prevWslInterop === 'string') process.env.WSL_INTEROP = prevWslInterop;
      else delete process.env.WSL_INTEROP;
      await rm(fakeBin, { recursive: true, force: true });
    }
  });

  it('uses the resolved PowerShell executable path in native Windows startup commands', async () => {
    const fakeBin = await mkdtemp(join(tmpdir(), 'omx-worker-startup-win32-powershell-'));
    const prevPath = process.env.PATH;
    const prevPathext = process.env.PATHEXT;
    const prevBypass = process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    const prevLeaderNodePath = process.env.OMX_LEADER_NODE_PATH;
    const prevMsystem = process.env.MSYSTEM;
    const prevOstype = process.env.OSTYPE;
    const prevWsl = process.env.WSL_DISTRO_NAME;
    const prevWslInterop = process.env.WSL_INTEROP;
    const origPlatform = Object.getOwnPropertyDescriptor(process, 'platform');
    const restoreProcVersion = neutralizeWslProcVersionForNativeWindowsTest();
    process.env.PATH = fakeBin;
    process.env.PATHEXT = '.EXE;.PS1';
    process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = '0';
    process.env.OMX_LEADER_NODE_PATH = 'C:\\Program Files\\nodejs\\node.exe';
    delete process.env.MSYSTEM;
    delete process.env.OSTYPE;
    delete process.env.WSL_DISTRO_NAME;
    delete process.env.WSL_INTEROP;
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true });
    try {
      const codexPs1Path = join(fakeBin, 'codex.ps1');
      const powershellExePath = join(fakeBin, 'powershell.exe');
      await writeFile(codexPs1Path, '');
      await writeFile(powershellExePath, '');

      const cmd = buildWorkerStartupCommand('alpha', 1, ['--model', 'gpt-5'], 'C:\\repo');
      const prefix = `${powershellExePath} -NoLogo -NoProfile -ExecutionPolicy Bypass -EncodedCommand `;
      assert.ok(cmd.startsWith(prefix), cmd);
    } finally {
      restoreProcVersion();
      if (origPlatform) Object.defineProperty(process, 'platform', origPlatform);
      if (typeof prevPath === 'string') process.env.PATH = prevPath;
      else delete process.env.PATH;
      if (typeof prevPathext === 'string') process.env.PATHEXT = prevPathext;
      else delete process.env.PATHEXT;
      if (typeof prevBypass === 'string') process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = prevBypass;
      else delete process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
      if (typeof prevLeaderNodePath === 'string') process.env.OMX_LEADER_NODE_PATH = prevLeaderNodePath;
      else delete process.env.OMX_LEADER_NODE_PATH;
      if (typeof prevMsystem === 'string') process.env.MSYSTEM = prevMsystem;
      else delete process.env.MSYSTEM;
      if (typeof prevOstype === 'string') process.env.OSTYPE = prevOstype;
      else delete process.env.OSTYPE;
      if (typeof prevWsl === 'string') process.env.WSL_DISTRO_NAME = prevWsl;
      else delete process.env.WSL_DISTRO_NAME;
      if (typeof prevWslInterop === 'string') process.env.WSL_INTEROP = prevWslInterop;
      else delete process.env.WSL_INTEROP;
      await rm(fakeBin, { recursive: true, force: true });
    }
  });

  it('prefers a no-space native Windows PowerShell path when one is available', async () => {
    const fakeBin = await mkdtemp(join(tmpdir(), 'omx-worker-startup-win32-nospace-powershell-'));
    const prevPath = process.env.PATH;
    const prevPathext = process.env.PATHEXT;
    const prevBypass = process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    const prevLeaderNodePath = process.env.OMX_LEADER_NODE_PATH;
    const prevSystemRoot = process.env.SystemRoot;
    const prevSYSTEMROOT = process.env.SYSTEMROOT;
    const prevWindir = process.env.windir;
    const prevWINDIR = process.env.WINDIR;
    const prevMsystem = process.env.MSYSTEM;
    const prevOstype = process.env.OSTYPE;
    const prevWsl = process.env.WSL_DISTRO_NAME;
    const prevWslInterop = process.env.WSL_INTEROP;
    const origPlatform = Object.getOwnPropertyDescriptor(process, 'platform');
    const restoreProcVersion = neutralizeWslProcVersionForNativeWindowsTest();
    process.env.PATH = fakeBin;
    process.env.PATHEXT = '.EXE;.PS1';
    process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = '0';
    process.env.OMX_LEADER_NODE_PATH = 'C:\\Program Files\\nodejs\\node.exe';
    process.env.SystemRoot = 'C:\\Windows';
    delete process.env.SYSTEMROOT;
    delete process.env.windir;
    delete process.env.WINDIR;
    delete process.env.MSYSTEM;
    delete process.env.OSTYPE;
    delete process.env.WSL_DISTRO_NAME;
    delete process.env.WSL_INTEROP;
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true });
    try {
      const codexPs1Path = join(fakeBin, 'codex.ps1');
      const pathPowerShellExe = join(fakeBin, 'powershell.exe');
      const windowsPowerShellExe = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe';
      await writeFile(codexPs1Path, '');
      await writeFile(pathPowerShellExe, '');

      const cmd = withMockedExistsSync((candidate) =>
        candidate === windowsPowerShellExe
        || candidate === pathPowerShellExe
        || candidate === codexPs1Path,
      () => buildWorkerStartupCommand('alpha', 1, ['--model', 'gpt-5'], 'C:\\repo'));
      const prefix = `${windowsPowerShellExe} -NoLogo -NoProfile -ExecutionPolicy Bypass -EncodedCommand `;
      assert.ok(cmd.startsWith(prefix), cmd);
      assert.ok(!cmd.startsWith(`${pathPowerShellExe} `), cmd);
    } finally {
      restoreProcVersion();
      if (origPlatform) Object.defineProperty(process, 'platform', origPlatform);
      if (typeof prevPath === 'string') process.env.PATH = prevPath;
      else delete process.env.PATH;
      if (typeof prevPathext === 'string') process.env.PATHEXT = prevPathext;
      else delete process.env.PATHEXT;
      if (typeof prevBypass === 'string') process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = prevBypass;
      else delete process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
      if (typeof prevLeaderNodePath === 'string') process.env.OMX_LEADER_NODE_PATH = prevLeaderNodePath;
      else delete process.env.OMX_LEADER_NODE_PATH;
      if (typeof prevSystemRoot === 'string') process.env.SystemRoot = prevSystemRoot;
      else delete process.env.SystemRoot;
      if (typeof prevSYSTEMROOT === 'string') process.env.SYSTEMROOT = prevSYSTEMROOT;
      else delete process.env.SYSTEMROOT;
      if (typeof prevWindir === 'string') process.env.windir = prevWindir;
      else delete process.env.windir;
      if (typeof prevWINDIR === 'string') process.env.WINDIR = prevWINDIR;
      else delete process.env.WINDIR;
      if (typeof prevMsystem === 'string') process.env.MSYSTEM = prevMsystem;
      else delete process.env.MSYSTEM;
      if (typeof prevOstype === 'string') process.env.OSTYPE = prevOstype;
      else delete process.env.OSTYPE;
      if (typeof prevWsl === 'string') process.env.WSL_DISTRO_NAME = prevWsl;
      else delete process.env.WSL_DISTRO_NAME;
      if (typeof prevWslInterop === 'string') process.env.WSL_INTEROP = prevWslInterop;
      else delete process.env.WSL_INTEROP;
      await rm(fakeBin, { recursive: true, force: true });
    }
  });

  it('uses the resolved node-hosted Codex launcher in native Windows startup commands', async () => {
    const fakeRoot = await mkdtemp(join(tmpdir(), 'omx-worker-startup-win32-node-hosted-'));
    const fakeBin = join(fakeRoot, 'node_modules', '.bin');
    const prevPath = process.env.PATH;
    const prevPathext = process.env.PATHEXT;
    const prevShell = process.env.SHELL;
    const prevBypass = process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    const prevLeaderNodePath = process.env.OMX_LEADER_NODE_PATH;
    const prevMsystem = process.env.MSYSTEM;
    const prevOstype = process.env.OSTYPE;
    const prevWsl = process.env.WSL_DISTRO_NAME;
    const prevWslInterop = process.env.WSL_INTEROP;
    const origPlatform = Object.getOwnPropertyDescriptor(process, 'platform');
    const restoreProcVersion = neutralizeWslProcVersionForNativeWindowsTest();
    process.env.PATH = fakeBin;
    process.env.PATHEXT = '.CMD;.PS1';
    process.env.SHELL = '/bin/zsh';
    process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = '0';
    process.env.OMX_LEADER_NODE_PATH = 'C:\\Program Files\\nodejs\\node.exe';
    delete process.env.MSYSTEM;
    delete process.env.OSTYPE;
    delete process.env.WSL_DISTRO_NAME;
    delete process.env.WSL_INTEROP;
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true });
    try {
      const codexCmdPath = join(fakeBin, 'codex.cmd');
      const codexJsPath = join(fakeRoot, 'node_modules', '@openai', 'codex', 'bin', 'codex.js');
      await mkdir(fakeBin, { recursive: true });
      await mkdir(join(fakeRoot, 'node_modules', '@openai', 'codex', 'bin'), { recursive: true });
      await writeFile(codexCmdPath, '@echo off\r\n');
      await writeFile(codexJsPath, '');

      const cmd = buildWorkerStartupCommand('alpha', 1, ['--model', 'gpt-5'], 'C:\\repo');
      const prefix = 'powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -EncodedCommand ';
      assert.ok(cmd.startsWith(prefix));

      const decoded = Buffer.from(cmd.slice(prefix.length), 'base64').toString('utf16le');
      assert.match(decoded, new RegExp(escapeRegExp(`$env:OMX_LEADER_CLI_PATH = '${codexJsPath}'`)));
      assert.match(
        decoded,
        new RegExp(
          escapeRegExp(`& '${process.execPath}' '${codexJsPath}' '--model' 'gpt-5' '--dangerously-bypass-approvals-and-sandbox'`),
        ),
      );
      assert.doesNotMatch(decoded, new RegExp(escapeRegExp(codexCmdPath)));
    } finally {
      restoreProcVersion();
      if (origPlatform) Object.defineProperty(process, 'platform', origPlatform);
      if (typeof prevPath === 'string') process.env.PATH = prevPath;
      else delete process.env.PATH;
      if (typeof prevPathext === 'string') process.env.PATHEXT = prevPathext;
      else delete process.env.PATHEXT;
      if (typeof prevShell === 'string') process.env.SHELL = prevShell;
      else delete process.env.SHELL;
      if (typeof prevBypass === 'string') process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = prevBypass;
      else delete process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
      if (typeof prevLeaderNodePath === 'string') process.env.OMX_LEADER_NODE_PATH = prevLeaderNodePath;
      else delete process.env.OMX_LEADER_NODE_PATH;
      if (typeof prevMsystem === 'string') process.env.MSYSTEM = prevMsystem;
      else delete process.env.MSYSTEM;
      if (typeof prevOstype === 'string') process.env.OSTYPE = prevOstype;
      else delete process.env.OSTYPE;
      if (typeof prevWsl === 'string') process.env.WSL_DISTRO_NAME = prevWsl;
      else delete process.env.WSL_DISTRO_NAME;
      if (typeof prevWslInterop === 'string') process.env.WSL_INTEROP = prevWslInterop;
      else delete process.env.WSL_INTEROP;
      await rm(fakeRoot, { recursive: true, force: true });
    }
  });

  it('falls back to bash when SHELL is unsupported and zsh candidates are unavailable', () => {
    const prevShell = process.env.SHELL;
    const prevBypass = process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    process.env.SHELL = '/opt/custom/fish';
    process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = '0';
    try {
      const cmd = withMockedExistsSync((candidate) => candidate === '/opt/custom/fish' || candidate === '/bin/bash', () =>
        buildWorkerStartupCommand('alpha', 1, [], process.cwd()),
      );
      assert.match(cmd, /\/bin\/bash\b/, 'must fall back to bash when zsh is unavailable');
      assert.doesNotMatch(cmd, /\.bashrc/, 'must not source bash rc file for bash fallback by default');
      assert.doesNotMatch(cmd, /fish/, 'must not launch unsupported fish shell');
    } finally {
      if (typeof prevShell === 'string') process.env.SHELL = prevShell;
      else delete process.env.SHELL;
      if (typeof prevBypass === 'string') process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = prevBypass;
      else delete process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    }
  });

  it('falls back to /bin/sh when no supported shell candidates exist', () => {
    const prevShell = process.env.SHELL;
    const prevBypass = process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    process.env.SHELL = '/opt/custom/fish';
    process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = '0';
    try {
      const cmd = withMockedExistsSync((candidate) => candidate === '/opt/custom/fish', () =>
        buildWorkerStartupCommand('alpha', 1, [], process.cwd()),
      );
      assert.match(cmd, /\/bin\/sh\b/, 'must launch workers through /bin/sh when no supported shells exist');
      assert.doesNotMatch(cmd, /\/bin\/sh -lc\b/);
      assert.doesNotMatch(cmd, /\.zshrc|\.bashrc/, 'must not source zsh/bash rc files for /bin/sh fallback');
    } finally {
      if (typeof prevShell === 'string') process.env.SHELL = prevShell;
      else delete process.env.SHELL;
      if (typeof prevBypass === 'string') process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = prevBypass;
      else delete process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    }
  });

  it('embeds receipt in PowerShell script before encoding (when on native Windows) or appends to POSIX', () => {
    const receipt = 'omx_source_test_receipt';
    const prevShell = process.env.SHELL;
    const prevBypass = process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = '0';

    try {
      // buildWorkerStartupCommand should either:
      // - On Windows: embed receipt in the PowerShell script before encoding
      // - On POSIX: append receipt as shell comment
      const cmdWithReceipt: string = buildWorkerStartupCommand('alpha', 1, [], process.cwd(), {}, undefined, undefined, undefined, receipt);

      if (cmdWithReceipt.includes('-EncodedCommand')) {
        // Windows PowerShell case: Verify receipt is in the encoded command
        const match = cmdWithReceipt.match(/-EncodedCommand\s+([A-Za-z0-9+/=]+)/);
        assert(match, 'Should have encoded command with receipt');
        const decoded = Buffer.from(match[1], 'base64').toString('utf16le');
        assert(decoded.includes(`# ${receipt}`), 'Decoded script should contain receipt');
        // Verify the invocation line (exec ...) is not inside the comment
        const lines = decoded.split(';');
        const commentLineIndex = lines.findIndex((line) => line.includes(`# ${receipt}`));
        assert(commentLineIndex >= 0, 'Should find receipt comment line');
        const invocationLineIndex = lines.findIndex((line) => line.includes('&'));
        assert(invocationLineIndex >= 0, 'Should find invocation line with &');
        assert(invocationLineIndex < commentLineIndex || lines[commentLineIndex]?.includes('&') === false, 'Invocation must not be inside comment');
      } else {
        // POSIX case: Verify receipt is appended
        assert(cmdWithReceipt.includes(`# ${receipt}`), 'Receipt should be appended as comment in POSIX command');
      }
    } finally {
      if (typeof prevShell === 'string') process.env.SHELL = prevShell;
      else delete process.env.SHELL;
      if (typeof prevBypass === 'string') process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = prevBypass;
      else delete process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    }
  });

  it('appends receipt to POSIX worker startup commands without modifying the inner command', () => {
    const receipt = 'omx_source_posix_receipt';
    const prevBypass = process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    const prevShell = process.env.SHELL;
    process.env.SHELL = '/bin/bash';
    process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = '0';

    try {
      const cmdNoReceipt: string = buildWorkerStartupCommand('alpha', 1, [], process.cwd());
      const cmdWithReceipt: string = buildWorkerStartupCommand('alpha', 1, [], process.cwd(), {}, undefined, undefined, undefined, receipt);

      // If it's a PowerShell command (Windows), receipt should be embedded in the script
      // If it's a POSIX command (Unix/macOS), receipt should be appended
      assert(cmdWithReceipt.includes(receipt), 'Receipt must be present in command');
      
      if (cmdWithReceipt.includes('-EncodedCommand')) {
        // PowerShell case
        const match = cmdWithReceipt.match(/-EncodedCommand\s+([A-Za-z0-9+/=]+)/);
        assert(match, 'Should extract encoded command');
        const decoded = Buffer.from(match[1], 'base64').toString('utf16le');
        assert(decoded.includes(receipt), 'Decoded script should contain receipt');
      } else {
        // POSIX case: verify receipt is appended as comment
        assert(cmdWithReceipt.includes(`# ${receipt}`), 'Receipt should be appended as comment to POSIX command');
      }
    } finally {
      if (typeof prevBypass === 'string') process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = prevBypass;
      else delete process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
      if (typeof prevShell === 'string') process.env.SHELL = prevShell;
      else delete process.env.SHELL;
    }
  });
});

describe('team worker CLI helpers', () => {
  it('resolveTeamWorkerCli auto-detects claude models', () => {
    assert.equal(resolveTeamWorkerCli(['--model', 'claude-3-7-sonnet'], {}), 'claude');
    assert.equal(resolveTeamWorkerCli(['--model=claude-sonnet-4-6'], {}), 'claude');
    assert.equal(resolveTeamWorkerCli(['--model', 'gemini-2.0-pro'], {}), 'gemini');
    assert.equal(resolveTeamWorkerCli(['--model', 'gpt-5'], {}), 'codex');
    assert.equal(resolveTeamWorkerCli([], {}), 'codex');
    assert.equal(resolveTeamWorkerCli(['--', '--model', 'claude-3-7-sonnet'], {}), 'codex');
    assert.equal(resolveTeamWorkerCli(['--', '--model=gemini-2.0-pro'], {}), 'codex');
  });

  it('resolveTeamWorkerCli accepts explicit gemini override', () => {
    assert.equal(resolveTeamWorkerCli([], { OMX_TEAM_WORKER_CLI: 'gemini' }), 'gemini');
  });

  it('resolveTeamWorkerCliPlan accepts gemini in CLI map', () => {
    const plan = resolveTeamWorkerCliPlan(3, [], { OMX_TEAM_WORKER_CLI_MAP: 'codex,gemini,claude' });
    assert.deepEqual(plan, ['codex', 'gemini', 'claude']);
  });

  it('translateWorkerLaunchArgsForCli preserves args for codex', () => {
    const args = ['--model', 'gpt-5', '-c', 'model_reasoning_effort="xhigh"'];
    assert.deepEqual(translateWorkerLaunchArgsForCli('codex', args), args);
  });

  it('translateWorkerLaunchArgsForCli returns only skip-permissions for claude', () => {
    assert.deepEqual(
      translateWorkerLaunchArgsForCli('claude', ['-c', 'model_reasoning_effort="xhigh"', '--model', 'claude-3-7-sonnet']),
      ['--dangerously-skip-permissions'],
    );
  });

  it('translateWorkerLaunchArgsForCli keeps read-only claude roles out of skip-permissions mode', () => {
    assert.deepEqual(
      translateWorkerLaunchArgsForCli('claude', ['--model', 'claude-3-7-sonnet'], undefined, 'architect'),
      [],
    );
  });

  it('translateWorkerLaunchArgsForCli emits gemini approval-mode by default and adds -i when initial prompt is provided', () => {
    assert.deepEqual(
      translateWorkerLaunchArgsForCli('gemini', ['--model', 'gemini-2.0-pro', '--json']),
      ['--approval-mode', 'yolo', '--model', 'gemini-2.0-pro'],
    );
    assert.deepEqual(
      translateWorkerLaunchArgsForCli('gemini', ['--model', 'gemini-2.0-pro', '--json'], 'Read worker inbox'),
      ['--approval-mode', 'yolo', '-i', 'Read worker inbox', '--model', 'gemini-2.0-pro'],
    );
    assert.deepEqual(
      translateWorkerLaunchArgsForCli('gemini', ['--json']),
      ['--approval-mode', 'yolo'],
    );
    assert.deepEqual(
      translateWorkerLaunchArgsForCli('gemini', ['--json'], 'Read worker inbox'),
      ['--approval-mode', 'yolo', '-i', 'Read worker inbox'],
    );
  });

  it('translateWorkerLaunchArgsForCli omits non-gemini default models for gemini workers', () => {
    assert.deepEqual(
      translateWorkerLaunchArgsForCli('gemini', ['--model', 'gpt-5.6-luna'], 'Read worker inbox'),
      ['--approval-mode', 'yolo', '-i', 'Read worker inbox'],
    );
  });

  it('translateWorkerLaunchArgsForCli keeps planning/read-only gemini roles out of yolo mode', () => {
    assert.deepEqual(
      translateWorkerLaunchArgsForCli('gemini', ['--model', 'gemini-2.0-pro'], 'Read worker inbox', 'planner'),
      ['-i', 'Read worker inbox', '--model', 'gemini-2.0-pro'],
    );
  });

  it('assertTeamWorkerCliBinaryAvailable throws clear error when binary missing', () => {
    assert.throws(
      () => assertTeamWorkerCliBinaryAvailable('claude', () => false),
      /not available on PATH/i,
    );
  });

  it('assertTeamWorkerCliBinaryAvailable does not execute a CLI wrapper during discovery', { skip: process.platform === 'win32' }, async () => {
    const dir = await mkdtemp(join(tmpdir(), 'omx-cli-probe-'));
    const marker = join(dir, 'executed');
    const previousPath = process.env.PATH;
    try {
      await writeFile(join(dir, 'codex'), `#!/bin/sh\nprintf invoked > '${marker}'\n`);
      await chmod(join(dir, 'codex'), 0o755);
      process.env.PATH = dir;
      assertTeamWorkerCliBinaryAvailable('codex');
      assert.equal(fs.existsSync(marker), false, 'availability checks must not launch CLI wrappers');
    } finally {
      if (previousPath === undefined) delete process.env.PATH;
      else process.env.PATH = previousPath;
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('assertTeamWorkerCliBinaryAvailable detects a missing CLI without an injected probe', () => {
    withEmptyPath(() => assert.throws(
      () => assertTeamWorkerCliBinaryAvailable('codex'),
      /not available on PATH/,
    ));
  });

  it('assertTeamWorkerCliBinaryAvailable treats empty PATH components as the current directory without executing', { skip: process.platform === 'win32' }, async () => {
    const dir = await mkdtemp(join(tmpdir(), 'omx-cli-cwd-probe-'));
    const marker = join(dir, 'executed');
    const previousPath = process.env.PATH;
    const previousCwd = process.cwd();
    try {
      await writeFile(join(dir, 'codex'), `#!/bin/sh\nprintf invoked > '${marker}'\n`);
      await chmod(join(dir, 'codex'), 0o755);
      process.chdir(dir);
      for (const pathValue of ['', ':', `:${join(dir, 'no-such-segment')}`, `${join(dir, 'no-such-segment')}:`]) {
        process.env.PATH = pathValue;
        assertTeamWorkerCliBinaryAvailable('codex');
        assert.equal(fs.existsSync(marker), false, 'discovery must not execute cwd-resolved wrappers');
      }
    } finally {
      process.chdir(previousCwd);
      if (previousPath === undefined) delete process.env.PATH;
      else process.env.PATH = previousPath;
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('CreateTeamSessionPartialError exposes the original startup failure and cleanup debt', () => {
    const original = new Error('tmux_test_startup_failure');
    const partial = {
      name: 'isolated:1', workerCount: 1, cwd: '/tmp', workerPaneIds: ['%2'],
      leaderPaneId: '%1', hudPaneId: null, resizeHookName: null, resizeHookTarget: null,
      teamPaneOwnerId: 'team:test',
    };
    const error = new CreateTeamSessionPartialError(partial, [], original, ['worker_cleanup_failed:%2']);
    assert.match(error.message, /^create_team_session_cleanup_incomplete/);
    assert.match(error.message, /tmux_test_startup_failure/);
    assert.match(error.message, /worker_cleanup_failed:%2/);
    assert.equal(error.cause, original);
    assert.equal(error.partialSession, partial);
  });

  it('resolveTeamWorkerCliPlan supports mixed per-worker CLI map', () => {
    const plan = resolveTeamWorkerCliPlan(
      4,
      [],
      { OMX_TEAM_WORKER_CLI_MAP: 'codex,codex,gemini,claude' },
    );
    assert.deepEqual(plan, ['codex', 'codex', 'gemini', 'claude']);
  });

  it('resolveTeamWorkerCliPlan accepts single-value map and expands to all workers', () => {
    const plan = resolveTeamWorkerCliPlan(
      3,
      [],
      { OMX_TEAM_WORKER_CLI_MAP: 'claude' },
    );
    assert.deepEqual(plan, ['claude', 'claude', 'claude']);
  });

  it('resolveTeamWorkerCliPlan supports auto entries in CLI map', () => {
    const plan = resolveTeamWorkerCliPlan(
      2,
      ['--model', 'claude-3-7-sonnet'],
      { OMX_TEAM_WORKER_CLI_MAP: 'auto,codex' },
    );
    assert.deepEqual(plan, ['claude', 'codex']);
  });

  it('resolveTeamWorkerCliPlan auto entries ignore OMX_TEAM_WORKER_CLI override', () => {
    const plan = resolveTeamWorkerCliPlan(
      1,
      ['--model', 'claude-3-7-sonnet'],
      {
        OMX_TEAM_WORKER_CLI: 'codex',
        OMX_TEAM_WORKER_CLI_MAP: 'auto',
      },
    );
    assert.deepEqual(plan, ['claude']);
  });

  it('resolveTeamWorkerCliPlan rejects map lengths that do not match workerCount', () => {
    assert.throws(
      () => resolveTeamWorkerCliPlan(4, [], { OMX_TEAM_WORKER_CLI_MAP: 'codex,claude' }),
      /expected 1 or 4/i,
    );
  });

  it('resolveTeamWorkerCliPlan rejects empty entries in CLI map', () => {
    assert.throws(
      () => resolveTeamWorkerCliPlan(2, [], { OMX_TEAM_WORKER_CLI_MAP: 'codex,' }),
      /empty entries are not allowed/i,
    );
  });

  it('resolveTeamWorkerCliPlan reports invalid entry errors with OMX_TEAM_WORKER_CLI_MAP', () => {
    assert.throws(
      () => resolveTeamWorkerCliPlan(1, [], { OMX_TEAM_WORKER_CLI_MAP: 'claudee' }),
      /OMX_TEAM_WORKER_CLI_MAP/i,
    );
  });

  it('resolveWorkerCliForSend prioritizes explicit worker CLI over map/global', () => {
    assert.equal(
      resolveWorkerCliForSend(2, 'claude', [], { OMX_TEAM_WORKER_CLI_MAP: 'codex,codex' }),
      'claude',
    );
  });

  it('resolveWorkerCliForSend resolves per-worker map entry by index', () => {
    assert.equal(
      resolveWorkerCliForSend(2, undefined, [], { OMX_TEAM_WORKER_CLI_MAP: 'codex,claude' }),
      'claude',
    );
  });

  it('buildWorkerSubmitPlan disables queue-first for claude workers', () => {
    const plan = buildWorkerSubmitPlan('auto', 'claude', true, true);
    assert.equal(plan.queueFirstRound, false);
    assert.equal(plan.submitKeyPressesPerRound, 1);
    assert.equal(plan.allowAdaptiveRetry, false);
  });

  it('buildWorkerSubmitPlan preserves queue-first behavior for busy codex workers', () => {
    const plan = buildWorkerSubmitPlan('auto', 'codex', true, true);
    assert.equal(plan.queueFirstRound, true);
    assert.equal(plan.submitKeyPressesPerRound, 2);
    assert.equal(plan.allowAdaptiveRetry, true);
  });
});

describe('team worker launch mode helpers', () => {
  it('resolveTeamWorkerLaunchMode defaults to interactive and accepts prompt', () => {
    assert.equal(resolveTeamWorkerLaunchMode({}), 'interactive');
    assert.equal(resolveTeamWorkerLaunchMode({ OMX_TEAM_WORKER_LAUNCH_MODE: 'interactive' }), 'interactive');
    assert.equal(resolveTeamWorkerLaunchMode({ OMX_TEAM_WORKER_LAUNCH_MODE: 'prompt' }), 'prompt');
    assert.equal(resolveTeamWorkerLaunchMode({ OMX_TEAM_WORKER_LAUNCH_MODE: ' PROMPT ' }), 'prompt');
  });

  it('resolveTeamWorkerLaunchMode rejects unsupported values', () => {
    assert.throws(
      () => resolveTeamWorkerLaunchMode({ OMX_TEAM_WORKER_LAUNCH_MODE: 'tmux' }),
      /Invalid OMX_TEAM_WORKER_LAUNCH_MODE value/i,
    );
  });

  it('buildWorkerProcessLaunchSpec returns command/args/env for prompt process spawn', () => {
    const prevBypass = process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = '0';
    try {
      const spec = buildWorkerProcessLaunchSpec(
        'alpha-team',
        2,
        ['--model', 'gpt-5.6-terra'],
        '/tmp/workspace',
        { OMX_TEAM_STATE_ROOT: '/tmp/workspace/.omx/state' },
        'codex',
      );
      // command is now the resolved absolute path (or bare binary if which fails)
      assert.equal(spec.workerCli, 'codex');
      assert.ok(typeof spec.command === 'string' && spec.command.length > 0, 'command must be a non-empty string');
      assert.deepEqual(spec.args, ['--model', 'gpt-5.6-terra', '--dangerously-bypass-approvals-and-sandbox']);
      assert.equal(spec.env.OMX_TEAM_WORKER, 'alpha-team/worker-2');
      assert.equal(spec.env.OMX_TEAM_STATE_ROOT, '/tmp/workspace/.omx/state');
      assert.equal(spec.env.OMX_TMUX_HUD_OWNER, undefined);
      assert.equal(spec.env.OMX_TMUX_HUD_LEADER_PANE, undefined);
    } finally {
      if (typeof prevBypass === 'string') process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = prevBypass;
      else delete process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    }
  });

  it('buildWorkerProcessLaunchSpec scrubs HUD ownership env from worker launches', () => {
    const prevBypass = process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = '0';
    try {
      const spec = buildWorkerProcessLaunchSpec(
        'alpha-team',
        1,
        [],
        '/tmp/workspace',
        {
          OMX_TEAM_STATE_ROOT: '/tmp/workspace/.omx/state',
          OMX_TMUX_HUD_OWNER: '1',
          OMX_TMUX_HUD_LEADER_PANE: '%leader',
        },
        'codex',
      );
      assert.equal(spec.env.OMX_TEAM_WORKER, 'alpha-team/worker-1');
      assert.equal(spec.env.OMX_TEAM_STATE_ROOT, '/tmp/workspace/.omx/state');
      assert.equal(spec.env.OMX_TMUX_HUD_OWNER, undefined);
      assert.equal(spec.env.OMX_TMUX_HUD_LEADER_PANE, undefined);
    } finally {
      if (typeof prevBypass === 'string') process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = prevBypass;
      else delete process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    }
  });

  it('buildWorkerProcessLaunchSpec does not force codex bypass for read-only roles', () => {
    const prevBypass = process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = '0';
    try {
      const spec = buildWorkerProcessLaunchSpec(
        'alpha-team',
        2,
        ['--model', 'gpt-5.6-luna'],
        '/tmp/workspace',
        { OMX_TEAM_STATE_ROOT: '/tmp/workspace/.omx/state' },
        'codex',
        undefined,
        'explore',
      );
      assert.deepEqual(spec.args, ['--model', 'gpt-5.6-luna']);
    } finally {
      if (typeof prevBypass === 'string') process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = prevBypass;
      else delete process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    }
  });

  it('suppresses ambient madmax and role-default bypass for direct Codex policy', () => {
    const previousArgv = process.argv;
    const previousBypass = process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    process.argv = ['node', 'omx', '--madmax'];
    process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = '0';
    try {
      const spec = buildWorkerProcessLaunchSpec(
        'policy-team',
        1,
        ['--ask-for-approval', 'on-request'],
        '/tmp/workspace',
        {},
        'codex',
        undefined,
        'executor',
      );
      assert.deepEqual(spec.args, ['--ask-for-approval', 'on-request']);
    } finally {
      process.argv = previousArgv;
      if (typeof previousBypass === 'string') process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = previousBypass;
      else delete process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    }
  });

  it('preserves no-policy Codex bypass defaults exactly once for execution, absent, and unknown roles', () => {
    const previousArgv = process.argv;
    const previousBypass = process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    process.argv = ['node', 'omx'];
    process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = '0';
    try {

      for (const role of ['executor', undefined, 'unknown-role']) {
        const spec = buildWorkerProcessLaunchSpec('policy-team', 1, [], '/tmp/workspace', {}, 'codex', undefined, role);
        assert.equal(spec.args.filter((arg) => arg === '--dangerously-bypass-approvals-and-sandbox').length, 1, String(role));
      }
      const readOnlySpec = buildWorkerProcessLaunchSpec('policy-team', 1, [], '/tmp/workspace', {}, 'codex', undefined, 'explore');
      assert.equal(readOnlySpec.args.includes('--dangerously-bypass-approvals-and-sandbox'), false);
      const bypassOnlySpec = buildWorkerProcessLaunchSpec('policy-team', 1, ['--madmax'], '/tmp/workspace', {}, 'codex', undefined, 'executor');
      assert.deepEqual(bypassOnlySpec.args, ['--dangerously-bypass-approvals-and-sandbox']);
    } finally {
      process.argv = previousArgv;
      if (typeof previousBypass === 'string') process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = previousBypass;
      else delete process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    }
  });

  it('keeps ambient and role-default bypasses before end-of-options while suffix lookalikes remain positional', () => {
    const previousArgv = process.argv;
    const previousBypass = process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    const positionalSuffix = ['--', '--madmax', '--sandbox', 'workspace-write', 'C:\\workspace\\tail\\'];
    process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = '0';
    try {
      process.argv = ['node', 'omx', '--', '--madmax'];
      assert.deepEqual(
        buildWorkerProcessLaunchSpec('policy-team', 1, positionalSuffix, '/tmp/workspace', {}, 'codex', undefined, 'explore').args,
        positionalSuffix,
      );
      assert.deepEqual(
        buildWorkerProcessLaunchSpec('policy-team', 1, positionalSuffix, '/tmp/workspace', {}, 'codex', undefined, 'executor').args,
        ['--dangerously-bypass-approvals-and-sandbox', ...positionalSuffix],
      );

      process.argv = ['node', 'omx', '--madmax', '--', '--sandbox', 'workspace-write'];
      assert.deepEqual(
        buildWorkerProcessLaunchSpec('policy-team', 1, positionalSuffix, '/tmp/workspace', {}, 'codex', undefined, 'explore').args,
        ['--dangerously-bypass-approvals-and-sandbox', ...positionalSuffix],
      );
    } finally {
      process.argv = previousArgv;
      if (typeof previousBypass === 'string') process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = previousBypass;
      else delete process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    }
  });

  it('fails closed when a mixed final Codex policy reaches the platform boundary', () => {
    const previousBypass = process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = '0';
    try {
      assert.throws(
        () => buildWorkerProcessLaunchSpec(
          'policy-team',
          1,
          ['--dangerously-bypass-approvals-and-sandbox', '--sandbox', 'workspace-write'],
          '/tmp/workspace',
          {},
          'codex',
          undefined,
          'executor',
        ),
        /internal_mixed_codex_worker_policy_argv/,
      );
    } finally {
      if (typeof previousBypass === 'string') process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = previousBypass;
      else delete process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    }
  });

  it('executes the generated POSIX startup script with canonical config policy and exact positional argv', async () => {
    const stateRoot = await mkdtemp(join(tmpdir(), 'omx-worker-policy-script-'));
    const codexHome = await mkdtemp(join(tmpdir(), 'omx-worker-policy-codex-home-'));
    const fakeBin = join(stateRoot, 'bin');
    const capturePath = join(stateRoot, 'worker-argv.json');
    const injectionMarkerPath = join(stateRoot, 'injected');
    const previousBypass = process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    const previousPath = process.env.PATH;
    const previousCapture = process.env.OMX_POLICY_ARGV_CAPTURE;
    process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = '0';
    process.env.OMX_POLICY_ARGV_CAPTURE = capturePath;
    try {
      await mkdir(fakeBin, { recursive: true });
      await writeFile(
        join(fakeBin, 'codex'),
        `#!/usr/bin/env node
require('fs').writeFileSync(process.env.OMX_POLICY_ARGV_CAPTURE, JSON.stringify(process.argv.slice(2)));
`,
      );
      await chmod(join(fakeBin, 'codex'), 0o755);
      process.env.PATH = `${fakeBin}:${previousPath ?? ''}`;

      const positionalSuffix = [
        'C:\\workspace\\nested\\',
        '',
        '--sandbox=read-only',
        '--madmax',
        `$(touch ${injectionMarkerPath})`,
      ];
      const launchArgs = ['--config', 'sandbox_mode="workspace-write"', '--', ...positionalSuffix];
      const expectedArgs = ['--sandbox', 'workspace-write', '--', ...positionalSuffix];
      const workerEnv = { OMX_TEAM_STATE_ROOT: stateRoot, CODEX_HOME: codexHome };
      const spec = buildWorkerProcessLaunchSpec('policy-team', 1, launchArgs, stateRoot, workerEnv, 'codex', undefined, 'executor');
      const scriptCommand = writeWorkerStartupScriptCommand(
        'policy-team',
        1,
        launchArgs,
        stateRoot,
        workerEnv,
        'codex',
        undefined,
        'executor',
      );
      const scriptPath = join(stateRoot, 'team', 'policy-team', 'runtime', 'worker-1-startup.sh');
      const script = await readFile(scriptPath, 'utf-8');
      const execution = spawnSync('/bin/sh', [scriptPath], { encoding: 'utf-8' });

      assert.deepEqual(spec.args, expectedArgs);
      assert.equal(spec.env.CODEX_HOME, codexHome);
      assert.match(script, new RegExp(escapeRegExp(`export CODEX_HOME='${codexHome}'`)));
      assert.match(scriptCommand ?? '', /worker-1-startup\.sh/);
      assert.equal(execution.status, 0, execution.stderr);
      assert.deepEqual(JSON.parse(await readFile(capturePath, 'utf-8')), expectedArgs);
      assert.equal(fs.existsSync(injectionMarkerPath), false);
      assert.doesNotMatch(script, /dangerously-bypass-approvals-and-sandbox/);
    } finally {
      if (typeof previousBypass === 'string') process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = previousBypass;
      else delete process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
      if (typeof previousPath === 'string') process.env.PATH = previousPath;
      else delete process.env.PATH;
      if (typeof previousCapture === 'string') process.env.OMX_POLICY_ARGV_CAPTURE = previousCapture;
      else delete process.env.OMX_POLICY_ARGV_CAPTURE;
      await rm(stateRoot, { recursive: true, force: true });
      await rm(codexHome, { recursive: true, force: true });
    }
  });

  it('captures exact native-Windows harness PowerShell wrapper argv for canonical policy and positional suffixes', async () => {
    const fakeBin = await mkdtemp(join(tmpdir(), 'omx-worker-policy-win32-'));
    const capturePath = join(fakeBin, 'powershell-argv.json');
    const previousPath = process.env.PATH;
    const previousPathext = process.env.PATHEXT;
    const previousBypass = process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    const previousMsystem = process.env.MSYSTEM;
    const previousOstype = process.env.OSTYPE;
    const previousWsl = process.env.WSL_DISTRO_NAME;
    const previousWslInterop = process.env.WSL_INTEROP;
    const originalPlatform = Object.getOwnPropertyDescriptor(process, 'platform');
    try {
      const codexPs1Path = join(fakeBin, 'codex.ps1');
      const powershellExePath = join(fakeBin, 'powershell.exe');
      await writeFile(codexPs1Path, '');
      await writeFile(
        powershellExePath,
        `#!${process.execPath}
require('fs').writeFileSync(process.env.OMX_POLICY_ARGV_CAPTURE, JSON.stringify(process.argv.slice(2)));
`,
      );
      await chmod(powershellExePath, 0o755);
      process.env.PATH = fakeBin;
      process.env.PATHEXT = '.EXE;.PS1';
      process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = '0';
      delete process.env.MSYSTEM;
      delete process.env.OSTYPE;
      delete process.env.WSL_DISTRO_NAME;
      delete process.env.WSL_INTEROP;
      Object.defineProperty(process, 'platform', { value: 'win32', configurable: true });

      const positionalSuffix = ['C:\\workspace\\nested\\', '', '--sandbox=read-only', '--madmax'];
      const expectedWorkerArgs = ['--sandbox', 'workspace-write', '--', ...positionalSuffix];
      const windowsSpec = buildWorkerProcessLaunchSpec(
        'policy-team',
        1,
        ['--config', 'sandbox_mode="workspace-write"', '--', ...positionalSuffix],
        'C:\\workspace',
        {},
        'codex',
        undefined,
        'executor',
      );
      const execution = spawnSync(windowsSpec.command, windowsSpec.args, {
        encoding: 'utf-8',
        env: { ...process.env, ...windowsSpec.env, OMX_POLICY_ARGV_CAPTURE: capturePath },
      });

      assert.equal(windowsSpec.command, powershellExePath);
      assert.equal(execution.status, 0, execution.stderr);
      assert.deepEqual(JSON.parse(await readFile(capturePath, 'utf-8')), [
        '-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', codexPs1Path, ...expectedWorkerArgs,
      ]);
    } finally {
      if (originalPlatform) Object.defineProperty(process, 'platform', originalPlatform);
      if (typeof previousPath === 'string') process.env.PATH = previousPath;
      else delete process.env.PATH;
      if (typeof previousPathext === 'string') process.env.PATHEXT = previousPathext;
      else delete process.env.PATHEXT;
      if (typeof previousBypass === 'string') process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = previousBypass;
      else delete process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
      if (typeof previousMsystem === 'string') process.env.MSYSTEM = previousMsystem;
      else delete process.env.MSYSTEM;
      if (typeof previousOstype === 'string') process.env.OSTYPE = previousOstype;
      else delete process.env.OSTYPE;
      if (typeof previousWsl === 'string') process.env.WSL_DISTRO_NAME = previousWsl;
      else delete process.env.WSL_DISTRO_NAME;
      if (typeof previousWslInterop === 'string') process.env.WSL_INTEROP = previousWslInterop;
      else delete process.env.WSL_INTEROP;
      await rm(fakeBin, { recursive: true, force: true });
    }
  });

  it('rejects Claude and Gemini restrictive policies before permission translation', () => {
    const previousBypass = process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = '0';
    try {
      for (const workerCli of ['claude', 'gemini'] as const) {
        const incompatibility = new RegExp(`Selected team worker CLI "${workerCli}" is incompatible with an explicit approval or sandbox policy\\.`);
        assert.throws(
          () => buildWorkerProcessLaunchSpec(
            'policy-team', 1, ['--sandbox', 'workspace-write'], '/tmp/workspace', {}, workerCli, 'Read worker inbox', 'executor',
          ),
          incompatibility,
        );
        assert.throws(
          () => buildWorkerProcessLaunchSpec(
            'policy-team', 1, ['--config', 'sandbox_mode="workspace-write"'], '/tmp/workspace', {}, workerCli, 'Read worker inbox', 'executor',
          ),
          incompatibility,
        );
        const positionalModel = `${workerCli}-positional-model`;
        const positionalSpec = buildWorkerProcessLaunchSpec(
          'policy-team',
          1,
          ['--config', 'sandbox_mode="workspace-write"', '--', '--model', positionalModel],
          '/tmp/workspace',
          {},
          undefined,
          undefined,
          'executor',
        );
        assert.equal(positionalSpec.workerCli, 'codex');
        assert.deepEqual(positionalSpec.args, [
          '--sandbox', 'workspace-write', '--', '--model', positionalModel,
        ]);
      }
    } finally {
      if (typeof previousBypass === 'string') process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = previousBypass;
      else delete process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    }
  });

  it('preserves Claude and Gemini no-policy and bypass-only permission defaults', () => {
    const previousBypass = process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = '0';
    try {
      assert.deepEqual(
        buildWorkerProcessLaunchSpec('policy-team', 1, [], '/tmp/workspace', {}, 'claude', undefined, 'executor').args,
        ['--dangerously-skip-permissions'],
      );
      assert.deepEqual(
        buildWorkerProcessLaunchSpec('policy-team', 1, ['--madmax'], '/tmp/workspace', {}, 'claude', undefined, 'executor').args,
        ['--dangerously-skip-permissions'],
      );
      assert.deepEqual(
        buildWorkerProcessLaunchSpec('policy-team', 1, [], '/tmp/workspace', {}, 'gemini', 'Read worker inbox', 'executor').args,
        ['--approval-mode', 'yolo', '-i', 'Read worker inbox'],
      );
      assert.deepEqual(
        buildWorkerProcessLaunchSpec('policy-team', 1, ['--madmax'], '/tmp/workspace', {}, 'gemini', 'Read worker inbox', 'executor').args,
        ['--approval-mode', 'yolo', '-i', 'Read worker inbox'],
      );
    } finally {
      if (typeof previousBypass === 'string') process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = previousBypass;
      else delete process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    }
  });

  it('buildWorkerProcessLaunchSpec includes leader node and CLI path env vars', () => {
    const prevBypass = process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = '0';
    try {
      const spec = buildWorkerProcessLaunchSpec(
        'beta-team',
        1,
        [],
        '/tmp/workspace',
        {},
        'codex',
      );
      assert.ok(
        typeof spec.env.OMX_LEADER_NODE_PATH === 'string' && spec.env.OMX_LEADER_NODE_PATH.length > 0,
        'OMX_LEADER_NODE_PATH must be set',
      );
      assert.ok(
        typeof spec.env.OMX_LEADER_CLI_PATH === 'string' && spec.env.OMX_LEADER_CLI_PATH.length > 0,
        'OMX_LEADER_CLI_PATH must be set',
      );
      // command matches the resolved CLI path stored in env
      assert.equal(spec.command, spec.env.OMX_LEADER_CLI_PATH);
    } finally {
      if (typeof prevBypass === 'string') process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = prevBypass;
      else delete process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    }
  });

  it('buildWorkerProcessLaunchSpec wraps Windows PowerShell shims for prompt workers', async () => {
    const fakeBin = await mkdtemp(join(tmpdir(), 'omx-worker-spec-win32-'));
    const prevPath = process.env.PATH;
    const prevPathext = process.env.PATHEXT;
    const prevBypass = process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    const prevMsystem = process.env.MSYSTEM;
    const prevOstype = process.env.OSTYPE;
    const prevWsl = process.env.WSL_DISTRO_NAME;
    const prevWslInterop = process.env.WSL_INTEROP;
    const origPlatform = Object.getOwnPropertyDescriptor(process, 'platform');
    process.env.PATH = fakeBin;
    process.env.PATHEXT = '.PS1';
    process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = '0';
    delete process.env.MSYSTEM;
    delete process.env.OSTYPE;
    delete process.env.WSL_DISTRO_NAME;
    delete process.env.WSL_INTEROP;
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true });
    try {
      const codexPs1Path = join(fakeBin, 'codex.ps1');
      await writeFile(codexPs1Path, '');

      const spec = buildWorkerProcessLaunchSpec(
        'beta-team',
        1,
        ['--model', 'gpt-5'],
        'C:\\workspace',
        {},
        'codex',
      );

      assert.match(spec.command, /powershell(?:\.exe)?$/i);
      assert.deepEqual(spec.args.slice(0, 5), ['-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File']);
      assert.equal(spec.args[5], codexPs1Path);
      assert.deepEqual(spec.args.slice(6), ['--model', 'gpt-5', '--dangerously-bypass-approvals-and-sandbox']);
      assert.equal(spec.env.OMX_LEADER_CLI_PATH, codexPs1Path);
      assert.notEqual(spec.command, codexPs1Path);
    } finally {
      if (origPlatform) Object.defineProperty(process, 'platform', origPlatform);
      if (typeof prevPath === 'string') process.env.PATH = prevPath;
      else delete process.env.PATH;
      if (typeof prevPathext === 'string') process.env.PATHEXT = prevPathext;
      else delete process.env.PATHEXT;
      if (typeof prevBypass === 'string') process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = prevBypass;
      else delete process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
      if (typeof prevMsystem === 'string') process.env.MSYSTEM = prevMsystem;
      else delete process.env.MSYSTEM;
      if (typeof prevOstype === 'string') process.env.OSTYPE = prevOstype;
      else delete process.env.OSTYPE;
      if (typeof prevWsl === 'string') process.env.WSL_DISTRO_NAME = prevWsl;
      else delete process.env.WSL_DISTRO_NAME;
      if (typeof prevWslInterop === 'string') process.env.WSL_INTEROP = prevWslInterop;
      else delete process.env.WSL_INTEROP;
      await rm(fakeBin, { recursive: true, force: true });
    }
  });

  it('buildWorkerProcessLaunchSpec records the resolved node-hosted Codex launcher on native Windows', async () => {
    const fakeRoot = await mkdtemp(join(tmpdir(), 'omx-worker-spec-win32-node-hosted-'));
    const fakeBin = join(fakeRoot, 'node_modules', '.bin');
    const prevPath = process.env.PATH;
    const prevPathext = process.env.PATHEXT;
    const prevBypass = process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    const prevMsystem = process.env.MSYSTEM;
    const prevOstype = process.env.OSTYPE;
    const prevWsl = process.env.WSL_DISTRO_NAME;
    const prevWslInterop = process.env.WSL_INTEROP;
    const origPlatform = Object.getOwnPropertyDescriptor(process, 'platform');
    process.env.PATH = fakeBin;
    process.env.PATHEXT = '.CMD;.PS1';
    process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = '0';
    delete process.env.MSYSTEM;
    delete process.env.OSTYPE;
    delete process.env.WSL_DISTRO_NAME;
    delete process.env.WSL_INTEROP;
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true });
    try {
      const codexCmdPath = join(fakeBin, 'codex.cmd');
      const codexJsPath = join(fakeRoot, 'node_modules', '@openai', 'codex', 'bin', 'codex.js');
      await mkdir(fakeBin, { recursive: true });
      await mkdir(join(fakeRoot, 'node_modules', '@openai', 'codex', 'bin'), { recursive: true });
      await writeFile(codexCmdPath, '@echo off\r\n');
      await writeFile(codexJsPath, '');

      const spec = buildWorkerProcessLaunchSpec(
        'beta-team',
        1,
        ['--model', 'gpt-5'],
        'C:\\workspace',
        {},
        'codex',
      );

      assert.equal(spec.command, process.execPath);
      assert.deepEqual(spec.args, [codexJsPath, '--model', 'gpt-5', '--dangerously-bypass-approvals-and-sandbox']);
      assert.equal(spec.env.OMX_LEADER_CLI_PATH, codexJsPath);
      assert.notEqual(spec.env.OMX_LEADER_CLI_PATH, codexCmdPath);
    } finally {
      if (origPlatform) Object.defineProperty(process, 'platform', origPlatform);
      if (typeof prevPath === 'string') process.env.PATH = prevPath;
      else delete process.env.PATH;
      if (typeof prevPathext === 'string') process.env.PATHEXT = prevPathext;
      else delete process.env.PATHEXT;
      if (typeof prevBypass === 'string') process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = prevBypass;
      else delete process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
      if (typeof prevMsystem === 'string') process.env.MSYSTEM = prevMsystem;
      else delete process.env.MSYSTEM;
      if (typeof prevOstype === 'string') process.env.OSTYPE = prevOstype;
      else delete process.env.OSTYPE;
      if (typeof prevWsl === 'string') process.env.WSL_DISTRO_NAME = prevWsl;
      else delete process.env.WSL_DISTRO_NAME;
      if (typeof prevWslInterop === 'string') process.env.WSL_INTEROP = prevWslInterop;
      else delete process.env.WSL_INTEROP;
      await rm(fakeRoot, { recursive: true, force: true });
    }
  });

  it('buildWorkerProcessLaunchSpec preserves ambient CODEX_HOME so Codex workers keep provider websocket metadata', async () => {
    const prevBypass = process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    const prevCodexHome = process.env.CODEX_HOME;
    const prevSqliteHome = process.env.CODEX_SQLITE_HOME;
    const prevProviderEnv = process.env.CUSTOM_PROVIDER_API_KEY;
    const codexHome = await mkdtemp(join(tmpdir(), 'omx-team-provider-websocket-'));
    const sqliteHome = await mkdtemp(join(tmpdir(), 'omx-team-provider-sqlite-'));
    process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = '0';
    process.env.CODEX_HOME = codexHome;
    process.env.CODEX_SQLITE_HOME = sqliteHome;
    process.env.CUSTOM_PROVIDER_API_KEY = 'test-secret';

    try {
      await writeFile(join(codexHome, 'config.toml'), [
        'model = "gpt-5.6-sol"',
        'model_provider = "custom_provider"',
        '',
        '[model_providers.custom_provider]',
        'name = "custom_provider"',
        'base_url = "http://localhost:3000/v1"',
        'wire_api = "responses"',
        'supports_websockets = true',
        'requires_openai_auth = true',
        'env_key = "CUSTOM_PROVIDER_API_KEY"',
        '',
      ].join('\n'));

      const spec = buildWorkerProcessLaunchSpec(
        'websocket-team',
        1,
        [],
        '/tmp/workspace',
        {},
        'codex',
      );

      assert.equal(spec.env.CODEX_HOME, codexHome);
      assert.equal(spec.env.CODEX_SQLITE_HOME, sqliteHome);
      assert.equal(spec.env.CUSTOM_PROVIDER_API_KEY, 'test-secret');
    } finally {
      if (typeof prevBypass === 'string') process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = prevBypass;
      else delete process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
      if (typeof prevCodexHome === 'string') process.env.CODEX_HOME = prevCodexHome;
      else delete process.env.CODEX_HOME;
      if (typeof prevSqliteHome === 'string') process.env.CODEX_SQLITE_HOME = prevSqliteHome;
      else delete process.env.CODEX_SQLITE_HOME;
      if (typeof prevProviderEnv === 'string') process.env.CUSTOM_PROVIDER_API_KEY = prevProviderEnv;
      else delete process.env.CUSTOM_PROVIDER_API_KEY;
      await rm(codexHome, { recursive: true, force: true });
      await rm(sqliteHome, { recursive: true, force: true });
    }
  });

  it('buildWorkerProcessLaunchSpec injects the active provider env_key from CODEX_HOME config.toml', async () => {
    const prevBypass = process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    const prevCodexHome = process.env.CODEX_HOME;
    const prevProviderEnv = process.env.CUSTOM_PROVIDER_API_KEY;
    const codexHome = await mkdtemp(join(tmpdir(), 'omx-team-provider-env-'));
    process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = '0';
    process.env.CODEX_HOME = codexHome;
    process.env.CUSTOM_PROVIDER_API_KEY = 'test-secret';

    try {
      await writeFile(join(codexHome, 'config.toml'), [
        'model_provider = "custom_provider"',
        '',
        '[model_providers.custom_provider]',
        'name = "custom_provider"',
        'base_url = "http://localhost:3000/v1"',
        'wire_api = "responses"',
        'requires_openai_auth = true',
        'env_key = "CUSTOM_PROVIDER_API_KEY"',
        '',
      ].join('\n'));

      const spec = buildWorkerProcessLaunchSpec(
        'gamma-team',
        1,
        [],
        '/tmp/workspace',
        {},
        'codex',
      );

      assert.equal(spec.env.CUSTOM_PROVIDER_API_KEY, 'test-secret');
    } finally {
      if (typeof prevBypass === 'string') process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = prevBypass;
      else delete process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
      if (typeof prevCodexHome === 'string') process.env.CODEX_HOME = prevCodexHome;
      else delete process.env.CODEX_HOME;
      if (typeof prevProviderEnv === 'string') process.env.CUSTOM_PROVIDER_API_KEY = prevProviderEnv;
      else delete process.env.CUSTOM_PROVIDER_API_KEY;
      await rm(codexHome, { recursive: true, force: true });
    }
  });

  it('buildWorkerProcessLaunchSpec uses CLI model_provider override for Codex provider env injection', async () => {
    const prevBypass = process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    const prevCodexHome = process.env.CODEX_HOME;
    const prevDefaultProviderEnv = process.env.DEFAULT_PROVIDER_API_KEY;
    const prevCheapProviderEnv = process.env.CHEAP_PROVIDER_API_KEY;
    const codexHome = await mkdtemp(join(tmpdir(), 'omx-team-provider-cli-override-'));
    process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = '0';
    process.env.CODEX_HOME = codexHome;
    process.env.DEFAULT_PROVIDER_API_KEY = 'default-secret';
    process.env.CHEAP_PROVIDER_API_KEY = 'cheap-secret';

    try {
      await writeFile(join(codexHome, 'config.toml'), [
        'model_provider = "default_provider"',
        '',
        '[model_providers.default_provider]',
        'name = "default_provider"',
        'base_url = "http://localhost:3000/v1"',
        'wire_api = "responses"',
        'requires_openai_auth = true',
        'env_key = "DEFAULT_PROVIDER_API_KEY"',
        '',
        '[model_providers.cheapRouter]',
        'name = "cheapRouter"',
        'base_url = "http://localhost:4000/v1"',
        'wire_api = "responses"',
        'requires_openai_auth = true',
        'env_key = "CHEAP_PROVIDER_API_KEY"',
        '',
      ].join('\n'));

      const spec = buildWorkerProcessLaunchSpec(
        'provider-override-team',
        1,
        ['-c', 'model_provider="cheapRouter"', '--model', 'gpt-5.6-sol'],
        '/tmp/workspace',
        {},
        'codex',
      );

      assert.equal(spec.env.CHEAP_PROVIDER_API_KEY, 'cheap-secret');
      assert.equal(spec.env.DEFAULT_PROVIDER_API_KEY, undefined);
      assert.deepEqual(spec.args.slice(0, 4), ['-c', 'model_provider="cheapRouter"', '--model', 'gpt-5.6-sol']);
    } finally {
      if (typeof prevBypass === 'string') process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = prevBypass;
      else delete process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
      if (typeof prevCodexHome === 'string') process.env.CODEX_HOME = prevCodexHome;
      else delete process.env.CODEX_HOME;
      if (typeof prevDefaultProviderEnv === 'string') process.env.DEFAULT_PROVIDER_API_KEY = prevDefaultProviderEnv;
      else delete process.env.DEFAULT_PROVIDER_API_KEY;
      if (typeof prevCheapProviderEnv === 'string') process.env.CHEAP_PROVIDER_API_KEY = prevCheapProviderEnv;
      else delete process.env.CHEAP_PROVIDER_API_KEY;
      await rm(codexHome, { recursive: true, force: true });
    }
  });

  it('buildWorkerProcessLaunchSpec does not inject the active provider env_key for non-codex workers', async () => {
    const prevBypass = process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    const prevCodexHome = process.env.CODEX_HOME;
    const prevProviderEnv = process.env.CUSTOM_PROVIDER_API_KEY;
    const codexHome = await mkdtemp(join(tmpdir(), 'omx-team-provider-env-'));
    process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = '0';
    process.env.CODEX_HOME = codexHome;
    process.env.CUSTOM_PROVIDER_API_KEY = 'test-secret';

    try {
      await writeFile(join(codexHome, 'config.toml'), [
        'model_provider = "custom_provider"',
        '',
        '[model_providers.custom_provider]',
        'name = "custom_provider"',
        'base_url = "http://localhost:3000/v1"',
        'wire_api = "responses"',
        'requires_openai_auth = true',
        'env_key = "CUSTOM_PROVIDER_API_KEY"',
        '',
      ].join('\n'));

      const spec = buildWorkerProcessLaunchSpec(
        'delta-team',
        1,
        [],
        '/tmp/workspace',
        {},
        'claude',
      );

      assert.equal(spec.workerCli, 'claude');
      assert.equal(spec.env.CODEX_HOME, undefined);
      assert.equal(spec.env.CUSTOM_PROVIDER_API_KEY, undefined);
    } finally {
      if (typeof prevBypass === 'string') process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = prevBypass;
      else delete process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
      if (typeof prevCodexHome === 'string') process.env.CODEX_HOME = prevCodexHome;
      else delete process.env.CODEX_HOME;
      if (typeof prevProviderEnv === 'string') process.env.CUSTOM_PROVIDER_API_KEY = prevProviderEnv;
      else delete process.env.CUSTOM_PROVIDER_API_KEY;
      await rm(codexHome, { recursive: true, force: true });
    }
  });

  it('buildWorkerProcessLaunchSpec reads provider env from worker CODEX_HOME override', async () => {
    const prevBypass = process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    const prevCodexHome = process.env.CODEX_HOME;
    const prevPrimaryProviderEnv = process.env.PRIMARY_PROVIDER_API_KEY;
    const prevWorkerProviderEnv = process.env.WORKER_PROVIDER_API_KEY;
    const leaderCodexHome = await mkdtemp(join(tmpdir(), 'omx-team-provider-env-leader-'));
    const workerCodexHome = await mkdtemp(join(tmpdir(), 'omx-team-provider-env-worker-'));
    process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = '0';
    process.env.CODEX_HOME = leaderCodexHome;
    process.env.PRIMARY_PROVIDER_API_KEY = 'leader-secret';
    process.env.WORKER_PROVIDER_API_KEY = 'worker-secret';

    try {
      await writeFile(join(leaderCodexHome, 'config.toml'), [
        'model_provider = "primary_provider"',
        '',
        '[model_providers.primary_provider]',
        'name = "primary_provider"',
        'base_url = "http://localhost:3000/v1"',
        'wire_api = "responses"',
        'requires_openai_auth = true',
        'env_key = "PRIMARY_PROVIDER_API_KEY"',
        '',
      ].join('\n'));

      await writeFile(join(workerCodexHome, 'config.toml'), [
        'model_provider = "worker_provider"',
        '',
        '[model_providers.worker_provider]',
        'name = "worker_provider"',
        'base_url = "http://localhost:4000/v1"',
        'wire_api = "responses"',
        'requires_openai_auth = true',
        'env_key = "WORKER_PROVIDER_API_KEY"',
        '',
      ].join('\n'));

      const spec = buildWorkerProcessLaunchSpec(
        'epsilon-team',
        1,
        [],
        '/tmp/workspace',
        { CODEX_HOME: workerCodexHome },
        'codex',
      );

      assert.equal(spec.env.CODEX_HOME, workerCodexHome);
      assert.equal(spec.env.WORKER_PROVIDER_API_KEY, 'worker-secret');
      assert.equal(spec.env.PRIMARY_PROVIDER_API_KEY, undefined);
    } finally {
      if (typeof prevBypass === 'string') process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = prevBypass;
      else delete process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
      if (typeof prevCodexHome === 'string') process.env.CODEX_HOME = prevCodexHome;
      else delete process.env.CODEX_HOME;
      if (typeof prevPrimaryProviderEnv === 'string') process.env.PRIMARY_PROVIDER_API_KEY = prevPrimaryProviderEnv;
      else delete process.env.PRIMARY_PROVIDER_API_KEY;
      if (typeof prevWorkerProviderEnv === 'string') process.env.WORKER_PROVIDER_API_KEY = prevWorkerProviderEnv;
      else delete process.env.WORKER_PROVIDER_API_KEY;
      await rm(leaderCodexHome, { recursive: true, force: true });
      await rm(workerCodexHome, { recursive: true, force: true });
    }
  });

  it('buildWorkerProcessLaunchSpec keeps the worker env contract unchanged for ambient proxy vars', () => {
    const prevBypass = process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    const prevHttpsProxy = process.env.HTTPS_PROXY;
    process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = '0';
    process.env.HTTPS_PROXY = 'https://ambient-proxy.example:443';
    try {
      const spec = buildWorkerProcessLaunchSpec(
        'eta-team',
        1,
        [],
        '/tmp/workspace',
        {},
        'codex',
      );
      assert.equal(spec.env.HTTPS_PROXY, undefined);
    } finally {
      if (typeof prevBypass === 'string') process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = prevBypass;
      else delete process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
      if (typeof prevHttpsProxy === 'string') process.env.HTTPS_PROXY = prevHttpsProxy;
      else delete process.env.HTTPS_PROXY;
    }
  });

  it('buildWorkerProcessLaunchSpec resolves relative worker CODEX_HOME against the worker cwd', async () => {
    const prevBypass = process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    const prevCodexHome = process.env.CODEX_HOME;
    const prevLeaderProviderEnv = process.env.LEADER_PROVIDER_API_KEY;
    const prevWorkerProviderEnv = process.env.WORKER_PROVIDER_API_KEY;
    const originalCwd = process.cwd();
    const leaderCwd = await mkdtemp(join(tmpdir(), 'omx-team-provider-relative-leader-'));
    const workerCwd = await mkdtemp(join(tmpdir(), 'omx-team-provider-relative-worker-'));
    const leaderCodexHome = join(leaderCwd, '.codex');
    const workerCodexHome = join(workerCwd, '.codex');
    process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = '0';
    process.env.CODEX_HOME = leaderCodexHome;
    process.env.LEADER_PROVIDER_API_KEY = 'leader-secret';
    process.env.WORKER_PROVIDER_API_KEY = 'worker-secret';

    try {
      await mkdir(leaderCodexHome, { recursive: true });
      await mkdir(workerCodexHome, { recursive: true });

      await writeFile(join(leaderCodexHome, 'config.toml'), [
        'model_provider = "leader_provider"',
        '',
        '[model_providers.leader_provider]',
        'name = "leader_provider"',
        'base_url = "http://localhost:3000/v1"',
        'wire_api = "responses"',
        'requires_openai_auth = true',
        'env_key = "LEADER_PROVIDER_API_KEY"',
        '',
      ].join('\n'));

      await writeFile(join(workerCodexHome, 'config.toml'), [
        'model_provider = "worker_provider"',
        '',
        '[model_providers.worker_provider]',
        'name = "worker_provider"',
        'base_url = "http://localhost:4000/v1"',
        'wire_api = "responses"',
        'requires_openai_auth = true',
        'env_key = "WORKER_PROVIDER_API_KEY"',
        '',
      ].join('\n'));

      process.chdir(leaderCwd);

      const spec = buildWorkerProcessLaunchSpec(
        'zeta-team',
        1,
        [],
        workerCwd,
        { CODEX_HOME: '.codex' },
        'codex',
      );

      assert.equal(spec.env.CODEX_HOME, '.codex');
      assert.equal(spec.env.WORKER_PROVIDER_API_KEY, 'worker-secret');
      assert.equal(spec.env.LEADER_PROVIDER_API_KEY, undefined);
    } finally {
      process.chdir(originalCwd);
      if (typeof prevBypass === 'string') process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = prevBypass;
      else delete process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
      if (typeof prevCodexHome === 'string') process.env.CODEX_HOME = prevCodexHome;
      else delete process.env.CODEX_HOME;
      if (typeof prevLeaderProviderEnv === 'string') process.env.LEADER_PROVIDER_API_KEY = prevLeaderProviderEnv;
      else delete process.env.LEADER_PROVIDER_API_KEY;
      if (typeof prevWorkerProviderEnv === 'string') process.env.WORKER_PROVIDER_API_KEY = prevWorkerProviderEnv;
      else delete process.env.WORKER_PROVIDER_API_KEY;
      await rm(leaderCwd, { recursive: true, force: true });
      await rm(workerCwd, { recursive: true, force: true });
    }
  });
});

describe('sendToWorkerStdin', () => {
  it('writes a newline-terminated trigger message to worker stdin', () => {
    const stdin = new PassThrough();
    let captured = '';
    stdin.on('data', (chunk) => {
      captured += chunk.toString();
    });

    sendToWorkerStdin(stdin, 'check inbox now');
    assert.equal(captured, 'check inbox now\n');
  });

  it('validates trigger text before writing to stdin', () => {
    const stdin = new PassThrough();
    assert.throws(() => sendToWorkerStdin(stdin, ''), /non-empty/i);
    assert.throws(() => sendToWorkerStdin(stdin, 'a'.repeat(200)), /< 200 characters/i);
  });
});

describe('tmux-dependent functions when tmux is unavailable', () => {
  it('isTmuxAvailable returns false', () => {
    withEmptyPath(() => {
      assert.equal(isTmuxAvailable(), false);
    });
  });

  it('createTeamSession throws', () => {
    withEmptyPath(() => {
      assert.throws(
        () => createTeamSession('My Team', 1, process.cwd()),
        /tmux is not available/i
      );
    });
  });

  it('distinguishes a failed session query from a successful empty result', async () => {
    withEmptyPath(() => {
      assert.equal(listTeamSessions(), null);
    });

    await withMockTmuxFixture(
      'omx-empty-team-sessions-',
      () => `#!/bin/sh
case "$1" in
  list-sessions) exit 0 ;;
  *) exit 1 ;;
esac
`,
      async () => {
        assert.deepEqual(listTeamSessions(), []);
      },
    );
  });

  it('classifies detached tmux incarnation evidence strictly', async () => {
    const cases = [
      { name: 'exact', output: 'omx-team-incarnation\t$41\t1700000001', expected: { status: 'exact', incarnation: { sessionId: '$41', sessionCreated: '1700000001' } } },
      { name: 'session-id replacement', output: 'omx-team-incarnation\t$42\t1700000001', expected: { status: 'replacement', incarnation: { sessionId: '$42', sessionCreated: '1700000001' } } },
      { name: 'creation replacement', output: 'omx-team-incarnation\t$41\t1700000002', expected: { status: 'replacement', incarnation: { sessionId: '$41', sessionCreated: '1700000002' } } },
    ] as const;
    for (const entry of cases) {
      await withMockTmuxFixture(
        `omx-detached-incarnation-${entry.name.replaceAll(' ', '-')}-`,
        () => `#!/bin/sh
case "$1" in
  list-sessions) printf '%s\\n' '${entry.output}' ;;
  *) exit 1 ;;
esac
`,
        async () => {
          assert.deepEqual(
            queryDetachedTeamSession('omx-team-incarnation', { sessionId: '$41', sessionCreated: '1700000001' }),
            entry.expected,
          );
        },
      );
    }
  });

  it('queues a stable-ID kill behind the exact server-side leader predicate', async () => {
    await withMockTmuxFixture(
      'omx-detached-incarnation-stable-kill-',
      (tmuxLogPath) => `#!/bin/sh
printf '%s\\n' "$*" >> "${tmuxLogPath}"
case "$1" in
  list-sessions) printf '%s\\n' 'omx-team-incarnation	$41	1700000001' ;;
  list-panes) case "$*" in *'#{session_name}'*) printf '%s\n' '%1	0	4241	omx-team-incarnation	$41	1700000001' ;; *) printf '%s\n' '%1	0	4241' ;; esac ;;
  show-option|show-options) printf '%s\\n' 'team:incarnation' ;;
  if-shell) : > "${tmuxLogPath}.session-killed" ;;
  *) exit 1 ;;
esac
`,
      async ({ logPath }) => {
        assert.equal(
          requestDetachedTeamSessionDestroy('omx-team-incarnation', {
            sessionId: '$41', sessionCreated: '1700000001', leaderPaneId: '%1', leaderPanePid: 4241, ownerId: 'team:incarnation',
          }),
          true,
        );
        const log = await readFile(logPath, 'utf-8');
        assert.match(log, /if-shell -F -t %1/);
        assert.match(log, /#\{==:#\{pane_dead\},0\}/);
        assert.match(log, /#\{==:#\{pane_id\},%1\}/);
        assert.match(log, /#\{==:#\{pane_pid\},4241\}/);
        assert.match(log, /#\{==:#\{@omx_team_pane_owner_id\},team:incarnation\}/);
        assert.match(log, /#\{==:#\{session_id\},\$41\}/);
        assert.match(log, /#\{==:#\{session_created\},1700000001\}/);
        assert.match(log, /kill-session -t \$41/);
        assert.equal(await readFile(`${logPath}.session-killed`, 'utf8'), '');
        assert.doesNotMatch(log, /^kill-session -t /m);
      },
    );
  });

  it('reports server-side predicate denial without retrying or accepting a detached kill', async () => {
    await withMockTmuxFixture(
      'omx-detached-incarnation-server-denial-',
      (tmuxLogPath) => `#!/bin/sh
printf '%s\\n' "$*" >> "${tmuxLogPath}"
case "$1" in
  list-sessions) printf '%s\\n' 'omx-team-denied	$41	1700000001' ;;
  list-panes) case "$*" in *'#{session_name}'*) printf '%s\\n' '%1	0	4241	omx-team-denied	$41	1700000001' ;; *) printf '%s\\n' '%1	0	4241' ;; esac ;;
  show-option|show-options) printf '%s\\n' 'team:denied' ;;
  if-shell) : > "${tmuxLogPath}.denied"; exit 1 ;;
  kill-session) : > "${tmuxLogPath}.killed" ;;
  *) exit 1 ;;
esac
`,
      async ({ logPath }) => {
        assert.equal(requestDetachedTeamSessionDestroy('omx-team-denied', {
          sessionId: '$41', sessionCreated: '1700000001', leaderPaneId: '%1', leaderPanePid: 4241, ownerId: 'team:denied',
        }), false);
        const log = await readFile(logPath, 'utf8');
        assert.match(log, /if-shell -F -t %1/);
        assert.match(log, /run-shell "exit 1"/);
        assert.equal(fs.existsSync(`${logPath}.denied`), true);
        assert.equal(fs.existsSync(`${logPath}.killed`), false);
        assert.equal((log.match(/if-shell/g) ?? []).length, 1);
      },
    );
  });

  it('fails closed when destroy authority has already drifted', async () => {
    const cases = [
      { name: 'session', panePid: 4241, owner: 'team:final', session: '$42\t1700000002' },
      { name: 'pid', panePid: 9999, owner: 'team:final', session: '$41\t1700000001' },
      { name: 'owner', panePid: 4241, owner: 'foreign-owner', session: '$41\t1700000001' },
    ];
    for (const entry of cases) {
      await withMockTmuxFixture(
        `omx-detached-final-composite-${entry.name}-`,
        (tmuxLogPath) => `#!/bin/sh
printf '%s\\n' "$*" >> "${tmuxLogPath}"
case "$1" in
  list-sessions) printf 'omx-team-final\\t${entry.session}\\n' ;;
  list-panes) case "$*" in *'#{session_name}'*) printf '%%1\\t0\\t${entry.panePid}\\tomx-team-final\\t$41\\t1700000001\\n' ;; *) printf '%%1\\t0\\t${entry.panePid}\\n' ;; esac ;;
  show-option|show-options) printf '%s\\n' '${entry.owner}' ;;
  if-shell) : > "${tmuxLogPath}.session-killed" ;;
  *) exit 1 ;;
esac
`,
        async ({ logPath }) => {
          assert.equal(requestDetachedTeamSessionDestroy('omx-team-final', {
            sessionId: '$41', sessionCreated: '1700000001', leaderPaneId: '%1', leaderPanePid: 4241, ownerId: 'team:final',
          }), false);
          const log = await readFile(logPath, 'utf8');
          assert.doesNotMatch(log, /if-shell/);
          assert.doesNotMatch(log, /kill-session/);
          assert.equal(fs.existsSync(`${logPath}.session-killed`), false);
        },
      );
    }
  });

  it('treats malformed and unavailable detached incarnation evidence as unavailable', async () => {
    await withMockTmuxFixture(
      'omx-detached-incarnation-malformed-',
      () => `#!/bin/sh
case "$1" in
  list-sessions) printf '%s\\n' 'omx-team-incarnation\\t$41' ;;
  *) exit 1 ;;
esac
`,
      async () => assert.deepEqual(queryDetachedTeamSession('omx-team-incarnation'), {
        status: 'unavailable', detail: 'malformed_session_incarnation',
      }),
    );
    await withMockTmuxFixture(
      'omx-detached-incarnation-unavailable-',
      () => `#!/bin/sh
case "$1" in
  list-sessions) printf '%s\\n' 'permission denied' >&2; exit 1 ;;
  *) exit 1 ;;
esac
`,
      async () => assert.deepEqual(queryDetachedTeamSession('omx-team-incarnation'), {
        status: 'unavailable', detail: 'permission denied',
      }),
    );
  });

  it('recognizes authoritative detached-session absence', async () => {
    await withMockTmuxFixture(
      'omx-detached-incarnation-absence-',
      () => `#!/bin/sh
case "$1" in
  list-sessions) exit 0 ;;
  *) exit 1 ;;
esac
`,
      async () => assert.deepEqual(queryDetachedTeamSession('omx-team-incarnation'), { status: 'absent' }),
    );
  });

  it('accepts final-session destruction when tmux reports its expected no-server absence', async () => {
    await withMockTmuxFixture(
      'omx-destroy-final-team-session-',
      () => `#!/bin/sh
case "$1" in
  kill-session) exit 0 ;;
  list-sessions) printf '%s\\n' 'no server running on /tmp/tmux-1000/default' >&2; exit 1 ;;
  *) exit 1 ;;
esac
`,
      async () => {
        assert.equal(destroyTeamSession('omx-team-final-session'), true);
      },
    );
  });

  it('does not accept a session kill when the absence query fails for another reason', async () => {
    await withMockTmuxFixture(
      'omx-destroy-team-session-query-failure-',
      () => `#!/bin/sh
case "$1" in
  kill-session) exit 0 ;;
  list-sessions) printf '%s\\n' 'permission denied' >&2; exit 1 ;;
  *) exit 1 ;;
esac
`,
      async () => {
        assert.equal(destroyTeamSession('omx-team-query-failure'), false);
      },
    );
  });

  it('waitForWorkerReady uses visible capture-pane argv without tail flags', async () => {
    await withMockTmuxFixture(
      'omx-tmux-worker-ready-visible-capture-',
      (logPath) => `#!/bin/sh
set -eu
printf '%s\n' "$*" >> "${logPath}"
case "$1" in
  capture-pane)
    cat <<'EOF'
${READY_HELPER_CAPTURE}
EOF
    exit 0
    ;;
  *)
    exit 0
    ;;
esac
`,
      async ({ logPath }) => {
        assert.equal(waitForWorkerReady('omx-team-x', 1, 1_000), true);
        const log = await readFile(logPath, 'utf-8');
        assert.match(log, /capture-pane -t omx-team-x:1 -p/);
        assert.doesNotMatch(log, /capture-pane -t omx-team-x:1 -p -S/);
      },
    );
  });

  it('waitForWorkerReady accepts Codex 0.114.0-style welcome helper text', async () => {
    await withMockTmuxFixture(
      'omx-tmux-worker-ready-hello-',
      (logPath) => `#!/bin/sh
set -eu
printf '%s\n' "$*" >> "${logPath}"
case "$1" in
  capture-pane)
    cat <<'EOF'
╭────────────────────────────────────────────╮
│ >_ OpenAI Codex (v0.114.0)                 │
│                                            │
│ model:     gpt-5.6-sol high   /model to change │
│ directory: ~/Workspace/demo                │
╰────────────────────────────────────────────╯

How can I help you today?
EOF
    exit 0
    ;;
  *)
    exit 0
    ;;
esac
`,
      async () => {
        assert.equal(waitForWorkerReady('omx-team-x', 1, 1_000), true);
      },
    );
  });

  it('waitForWorkerReady falls back to recent scrollback when a live Codex viewport pushes the prompt below the visible slice', async () => {
    await withMockTmuxFixture(
      'omx-tmux-worker-ready-scrollback-fallback-',
      (logPath) => `#!/bin/sh
set -eu
printf '%s\n' "$*" >> "${logPath}"
case "$1" in
  capture-pane)
    if printf '%s\n' "$*" | grep -q -- ' -S -80'; then
      cat <<'EOF'
${VIEWPORT_SCROLLBACK_READY_CAPTURE}
EOF
    else
      cat <<'EOF'
${VIEWPORT_WITHOUT_VISIBLE_PROMPT_CAPTURE}
EOF
    fi
    exit 0
    ;;
  *)
    exit 0
    ;;
esac
`,
      async ({ logPath }) => {
        assert.equal(waitForWorkerReady('omx-team-x', 1, 1_000), true);
        const log = await readFile(logPath, 'utf-8');
        assert.match(log, /capture-pane -t omx-team-x:1 -p/);
        assert.match(log, /capture-pane -t omx-team-x:1 -p -S -80/);
      },
    );
  });

  it('waitForWorkerReady does not consult scrollback when the visible slice is only status text', async () => {
    await withMockTmuxFixture(
      'omx-tmux-worker-ready-no-scrollback-status-',
      (logPath) => `#!/bin/sh
set -eu
printf '%s\n' "$*" >> "${logPath}"
case "$1" in
  capture-pane)
    cat <<'EOF'
gpt-5 50% left
EOF
    exit 0
    ;;
  *)
    exit 0
    ;;
esac
`,
      async ({ logPath }) => {
        assert.equal(waitForWorkerReady('omx-team-x', 1, 250), false);
        const log = await readFile(logPath, 'utf-8');
        assert.match(log, /capture-pane -t omx-team-x:1 -p/);
        assert.doesNotMatch(log, /capture-pane -t omx-team-x:1 -p -S -80/);
      },
    );
  });

  it('waitForWorkerReady auto-accepts the Claude bypass prompt', async () => {
    await withMockTmuxFixture(
      'omx-tmux-claude-bypass-ready-',
      (logPath) => `#!/bin/sh
set -eu
state_dir="$(dirname "${logPath}")"
accepted_file="$state_dir/accepted"
printf '%s\n' "$*" >> "${logPath}"
case "$1" in
  capture-pane)
    if [ -f "$accepted_file" ]; then
      cat <<'EOF'
${READY_HELPER_CAPTURE}
EOF
    else
      cat <<'EOF'
${CLAUDE_BYPASS_PROMPT_CAPTURE}
EOF
    fi
    exit 0
    ;;
  send-keys)
    if [ "\${4:-}" = "-l" ] && [ "\${6:-}" = "2" ]; then
      : > "$accepted_file"
    fi
    exit 0
    ;;
  *)
    exit 0
    ;;
esac
`,
      async ({ logPath }) => {
        assert.equal(waitForWorkerReady('omx-team-x', 1, 5_000), true);
        const log = await readFile(logPath, 'utf-8');
        assert.match(log, /send-keys -t omx-team-x:1 -l -- 2/);
        assert.match(log, /send-keys -t omx-team-x:1 Enter/);
      },
    );
  });

  it('waitForWorkerReady leaves the Claude bypass prompt untouched when auto-accept is disabled', async () => {
    const previousAutoAccept = process.env.OMX_TEAM_AUTO_ACCEPT_BYPASS;
    process.env.OMX_TEAM_AUTO_ACCEPT_BYPASS = '0';
    try {
      await withMockTmuxFixture(
        'omx-tmux-claude-bypass-blocked-',
        (logPath) => `#!/bin/sh
set -eu
printf '%s\n' "$*" >> "${logPath}"
case "$1" in
  capture-pane)
    cat <<'EOF'
${CLAUDE_BYPASS_PROMPT_CAPTURE}
EOF
    exit 0
    ;;
  *)
    exit 0
    ;;
esac
`,
        async ({ logPath }) => {
          assert.equal(waitForWorkerReady('omx-team-x', 1, 250), false);
          const log = await readFile(logPath, 'utf-8');
          assert.doesNotMatch(log, /send-keys/);
        },
      );
    } finally {
      if (typeof previousAutoAccept === 'string') process.env.OMX_TEAM_AUTO_ACCEPT_BYPASS = previousAutoAccept;
      else delete process.env.OMX_TEAM_AUTO_ACCEPT_BYPASS;
    }
  });

  it('waitForWorkerReady returns false on timeout', () => {
    withEmptyPath(() => {
      assert.equal(waitForWorkerReady('omx-team-x', 1, 1), false);
    });
  });

  it('does not run final check after timeout with zero timeout (Codex finding 4310223535)', () => {
    // With timeoutMs=0, the while loop exits immediately (0 < 0 is false)
    // The final check should not run, or at least not report success after deadline
    withEmptyPath(() => {
      const result = waitForWorkerReady('omx-team-x', 1, 0);
      // With timeout=0, we should get false (not a successful check after deadline)
      assert.equal(result, false, "waitForWorkerReady with timeout=0 should return false, not run checks after deadline");
    });
  });

  it('enforces deadline on every poll including when ready (Codex finding 4310966027)', async () => {
    // Test that even if a poll returns true (ready), we recheck the deadline.
    // Mock tmux to return ready after a delay that causes us to exceed the timeout.
    const delaySeconds = 0.15;
    const timeoutMs = 100;
    // With a timeout shorter than the delay, the poll will complete after deadline
    // and should return false despite the ready output.
    await withMockTmuxFixture(
      'omx-worker-ready-deadline-enforce-',
      (logPath) => `#!/bin/sh
set -eu
printf '%s\\n' "$*" >> "${logPath}"
case "$1" in
  capture-pane)
    # Simulate slow capture-pane that takes longer than the remaining timeout
    sleep ${delaySeconds}
    cat <<'EOF'
${READY_HELPER_CAPTURE}
EOF
    exit 0
    ;;
  *)
    exit 0
    ;;
esac`,
      async () => {
        // Poll with a very short timeout that will be exceeded during the capture
        const result = waitForWorkerReady('omx-team-x', 1, timeoutMs);
        // Even though capture-pane returns ready, the deadline was exceeded
        // so we should return false
        assert.equal(result, false, "waitForWorkerReady should return false when poll completes after deadline");
      },
    );
  });
});


describe('waitForWorkerReadyAsync parity', () => {
  it('uses visible capture-pane argv without tail flags', async () => {
    await withMockTmuxFixture(
      'omx-tmux-worker-ready-async-visible-capture-',
      (logPath) => `#!/bin/sh
set -eu
printf '%s\n' "$*" >> "${logPath}"
case "$1" in
  capture-pane)
    cat <<'EOF'
${READY_HELPER_CAPTURE}
EOF
    exit 0
    ;;
  *)
    exit 0
    ;;
esac
`,
      async ({ logPath }) => {
        assert.equal(await waitForWorkerReadyAsync('omx-team-x', 1, 1_000), true);
        const log = await readFile(logPath, 'utf-8');
        assert.match(log, /capture-pane -t omx-team-x:1 -p/);
        assert.doesNotMatch(log, /capture-pane -t omx-team-x:1 -p -S/);
      },
    );
  });

  it('falls back to recent scrollback only when visible slice shows a live Codex viewport', async () => {
    await withMockTmuxFixture(
      'omx-tmux-worker-ready-async-scrollback-fallback-',
      (logPath) => `#!/bin/sh
set -eu
printf '%s\n' "$*" >> "${logPath}"
case "$1" in
  capture-pane)
    if printf '%s\n' "$*" | grep -q -- ' -S -80'; then
      cat <<'EOF'
${VIEWPORT_SCROLLBACK_READY_CAPTURE}
EOF
    else
      cat <<'EOF'
${VIEWPORT_WITHOUT_VISIBLE_PROMPT_CAPTURE}
EOF
    fi
    exit 0
    ;;
  *)
    exit 0
    ;;
esac
`,
      async ({ logPath }) => {
        assert.equal(await waitForWorkerReadyAsync('omx-team-x', 1, 1_000), true);
        const log = await readFile(logPath, 'utf-8');
        assert.match(log, /capture-pane -t omx-team-x:1 -p/);
        assert.match(log, /capture-pane -t omx-team-x:1 -p -S -80/);
      },
    );

    await withMockTmuxFixture(
      'omx-tmux-worker-ready-async-no-scrollback-status-',
      (logPath) => `#!/bin/sh
set -eu
printf '%s\n' "$*" >> "${logPath}"
case "$1" in
  capture-pane)
    printf 'gpt-5 50%% left\n'
    exit 0
    ;;
  *)
    exit 0
    ;;
esac
`,
      async ({ logPath }) => {
        assert.equal(await waitForWorkerReadyAsync('omx-team-x', 1, 250), false);
        const log = await readFile(logPath, 'utf-8');
        assert.match(log, /capture-pane -t omx-team-x:1 -p/);
        assert.doesNotMatch(log, /capture-pane -t omx-team-x:1 -p -S -80/);
      },
    );
  });

  for (const [label, capture] of [
    ['legacy', 'Do you trust the contents of this directory?\nPress enter to continue'],
    ['folder access', CODEX_FOLDER_ACCESS_CAPTURE],
  ]) {
    it(`auto-accepts ${label} trust prompts and then observes readiness`, async () => {
      const previousAutoTrust = process.env.OMX_TEAM_AUTO_TRUST;
      delete process.env.OMX_TEAM_AUTO_TRUST;
      try {
        await withMockTmuxFixture(
          'omx-tmux-worker-ready-async-trust-',
          (logPath) => `#!/bin/sh
set -eu
state_dir="$(dirname "${logPath}")"
accepted_file="$state_dir/accepted"
printf '%s\n' "$*" >> "${logPath}"
case "$1" in
  capture-pane)
    if [ -f "$accepted_file" ]; then
      cat <<'EOF'
${READY_HELPER_CAPTURE}
EOF
    else
      cat <<'EOF'
${capture}
EOF
    fi
    exit 0
    ;;
  send-keys)
    if [ "\${4:-}" = "Enter" ]; then
      : > "$accepted_file"
    fi
    exit 0
    ;;
  *)
    exit 0
    ;;
esac
  `,
          async ({ logPath }) => {
            assert.equal(await waitForWorkerReadyAsync('omx-team-x', 1, 5_000), true);
            const log = await readFile(logPath, 'utf-8');
            assert.match(log, /send-keys -t omx-team-x:1 Enter/);
          },
        );
      } finally {
        if (typeof previousAutoTrust === 'string') process.env.OMX_TEAM_AUTO_TRUST = previousAutoTrust;
        else delete process.env.OMX_TEAM_AUTO_TRUST;
      }
    });
  }

  it('auto-dismisses the Claude 2.1.x quick-safety-check trust prompt with named Enter', async () => {
    const previousAutoTrust = process.env.OMX_TEAM_AUTO_TRUST;
    delete process.env.OMX_TEAM_AUTO_TRUST;
    try {
      await withMockTmuxFixture(
        'omx-tmux-worker-ready-async-claude-trust-2-1-',
        (logPath) => `#!/bin/sh
set -eu
state_dir="$(dirname "${logPath}")"
accepted_file="$state_dir/accepted"
printf '%s\n' "$*" >> "${logPath}"
case "$1" in
  capture-pane)
    if [ -f "$accepted_file" ]; then
      cat <<'EOF'
${READY_HELPER_CAPTURE}
EOF
    else
      cat <<'EOF'
${CLAUDE_TRUST_PROMPT_2_1_CAPTURE}
EOF
    fi
    exit 0
    ;;
  send-keys)
    if [ "\${4:-}" = "Enter" ]; then
      : > "$accepted_file"
    fi
    exit 0
    ;;
  *)
    exit 0
    ;;
esac
`,
        async ({ logPath }) => {
          assert.equal(await waitForWorkerReadyAsync('omx-team-x', 1, 5_000), true);
          const log = await readFile(logPath, 'utf-8');
          assert.match(log, /send-keys -t omx-team-x:1 Enter/);
          assert.doesNotMatch(log, /send-keys -t omx-team-x:1 C-m/);
        },
      );
    } finally {
      if (typeof previousAutoTrust === 'string') process.env.OMX_TEAM_AUTO_TRUST = previousAutoTrust;
      else delete process.env.OMX_TEAM_AUTO_TRUST;
    }
  });

  it('auto-accepts the Claude 2.1.x bypass-permissions warning and then observes readiness', async () => {
    const previousAutoAccept = process.env.OMX_TEAM_AUTO_ACCEPT_BYPASS;
    delete process.env.OMX_TEAM_AUTO_ACCEPT_BYPASS;
    try {
      await withMockTmuxFixture(
        'omx-tmux-worker-ready-async-claude-bypass-2-1-',
        (logPath) => `#!/bin/sh
set -eu
state_dir="$(dirname "${logPath}")"
accepted_file="$state_dir/accepted"
printf '%s\n' "$*" >> "${logPath}"
case "$1" in
  capture-pane)
    if [ -f "$accepted_file" ]; then
      cat <<'EOF'
${READY_HELPER_CAPTURE}
EOF
    else
      cat <<'EOF'
${CLAUDE_BYPASS_PROMPT_2_1_CAPTURE}
EOF
    fi
    exit 0
    ;;
  send-keys)
    if [ "\${4:-}" = "-l" ] && [ "\${6:-}" = "2" ]; then
      : > "$accepted_file"
    fi
    exit 0
    ;;
  *)
    exit 0
    ;;
esac
`,
        async ({ logPath }) => {
          assert.equal(await waitForWorkerReadyAsync('omx-team-x', 1, 5_000), true);
          const log = await readFile(logPath, 'utf-8');
          assert.match(log, /send-keys -t omx-team-x:1 -l -- 2/);
          assert.match(log, /send-keys -t omx-team-x:1 Enter/);
          assert.doesNotMatch(log, /send-keys -t omx-team-x:1 C-m/);
        },
      );
    } finally {
      if (typeof previousAutoAccept === 'string') process.env.OMX_TEAM_AUTO_ACCEPT_BYPASS = previousAutoAccept;
      else delete process.env.OMX_TEAM_AUTO_ACCEPT_BYPASS;
    }
  });

  it('auto-accepts the Claude bypass prompt and then observes readiness', async () => {
    const previousAutoAccept = process.env.OMX_TEAM_AUTO_ACCEPT_BYPASS;
    delete process.env.OMX_TEAM_AUTO_ACCEPT_BYPASS;
    try {
      await withMockTmuxFixture(
        'omx-tmux-worker-ready-async-claude-bypass-',
      (logPath) => `#!/bin/sh
set -eu
state_dir="$(dirname "${logPath}")"
accepted_file="$state_dir/accepted"
printf '%s\n' "$*" >> "${logPath}"
case "$1" in
  capture-pane)
    if [ -f "$accepted_file" ]; then
      cat <<'EOF'
${READY_HELPER_CAPTURE}
EOF
    else
      cat <<'EOF'
${CLAUDE_BYPASS_PROMPT_CAPTURE}
EOF
    fi
    exit 0
    ;;
  send-keys)
    if [ "\${4:-}" = "-l" ] && [ "\${6:-}" = "2" ]; then
      : > "$accepted_file"
    fi
    exit 0
    ;;
  *)
    exit 0
    ;;
esac
`,
        async ({ logPath }) => {
          assert.equal(await waitForWorkerReadyAsync('omx-team-x', 1, 5_000), true);
          const log = await readFile(logPath, 'utf-8');
          assert.match(log, /send-keys -t omx-team-x:1 -l -- 2/);
        },
      );
    } finally {
      if (typeof previousAutoAccept === 'string') process.env.OMX_TEAM_AUTO_ACCEPT_BYPASS = previousAutoAccept;
      else delete process.env.OMX_TEAM_AUTO_ACCEPT_BYPASS;
    }
  });

  it('returns false on timeout or tmux command failure', async () => {
    await withMockTmuxFixture(
      'omx-tmux-worker-ready-async-capture-failure-',
      (logPath) => `#!/bin/sh
set -eu
printf '%s\n' "$*" >> "${logPath}"
case "$1" in
  capture-pane)
    exit 1
    ;;
  *)
    exit 0
    ;;
esac
`,
      async () => {
        assert.equal(await waitForWorkerReadyAsync('omx-team-x', 1, 1), false);
      },
    );

    await withEmptyPath(async () => {
      assert.equal(await waitForWorkerReadyAsync('omx-team-x', 1, 1), false);
    });
  });

  it('does not run final check after timeout with zero timeout (Codex finding 4310223535)', async () => {
    // With timeoutMs=0, the while loop exits immediately (0 < 0 is false)
    // The final check should not run, or at least not report success after deadline
    await withEmptyPath(async () => {
      const result = await waitForWorkerReadyAsync('omx-team-x', 1, 0);
      // With timeout=0, we should get false (not a successful check after deadline)
      assert.equal(result, false, "waitForWorkerReadyAsync with timeout=0 should return false, not run checks after deadline");
    });
  });

  it('enforces deadline on every poll including when ready (Codex finding 4310966027)', async () => {
    // Test that even if a poll returns true (ready), we recheck the deadline.
    // Mock tmux to return ready after a delay that causes us to exceed the timeout.
    const delaySeconds = 0.15;
    const timeoutMs = 100;
    // With a timeout shorter than the delay, the poll will complete after deadline
    // and should return false despite the ready output.
    await withMockTmuxFixture(
      'omx-worker-ready-deadline-enforce-async-',
      (logPath) => `#!/bin/sh
set -eu
printf '%s\\n' "$*" >> "${logPath}"
case "$1" in
  capture-pane)
    # Simulate slow capture-pane that takes longer than the remaining timeout
    sleep ${delaySeconds}
    cat <<'EOF'
${READY_HELPER_CAPTURE}
EOF
    exit 0
    ;;
  *)
    exit 0
    ;;
esac`,
      async () => {
        // Poll with a very short timeout that will be exceeded during the capture
        const result = await waitForWorkerReadyAsync('omx-team-x', 1, timeoutMs);
        // Even though capture-pane returns ready, the deadline was exceeded
        // so we should return false
        assert.equal(result, false, "waitForWorkerReadyAsync should return false when poll completes after deadline");
      },
    );
  });
});

describe('createTeamSession tmux instance tagging', () => {
  it('rejects split-window output unless it contains one canonical pane id and optional expected receipt', () => {
    for (const [stdout, receipt, expected] of [
      ['%2', undefined, '%2'],
      ['%2\n', undefined, '%2'],
      ['%2\r\n', undefined, '%2'],
      ['%2:omx_source_receipt', 'omx_source_receipt', '%2'],
      ['%2:omx_source_receipt\n', 'omx_source_receipt', '%2'],
      ['%2:omx_source_receipt\r\n', 'omx_source_receipt', '%2'],
      ['%2\tomx_source_receipt', 'omx_source_receipt', '%2'],
      ['%2\tomx_source_receipt\n', 'omx_source_receipt', '%2'],
      ['notice\n%2\n', undefined, null],
      ['%2\nnotice\n', undefined, null],
      ['%2\n%3\n', undefined, null],
      ['\n%2\n', undefined, null],
      ['%2\n\n', undefined, null],
      ['%2 warning\n', undefined, null],
      [' %2\n', undefined, null],
      ['%2', 'omx_source_receipt', null],
      ['%2\\tomx_source_receipt\n', 'omx_source_receipt', null],
      ['%2:omx_source_other\n', 'omx_source_receipt', null],
      ['%2:omx_source_receipt:trailing\n', 'omx_source_receipt', null],
      ['%2:omx_source_receipt trailing\n', 'omx_source_receipt', null],
      ['%2:omx_source_receipt\n%3:omx_source_receipt\n', 'omx_source_receipt', null],
      ['%2:omx_source_receipt\nnotice\n', 'omx_source_receipt', null],
      ['notice only\n', undefined, null],
    ] as const) {
      assert.equal(parseSplitWindowPaneId(stdout, receipt), expected);
    }
  });

  it('binds one exact tmux-safe split receipt format and rejects malformed construction inputs', () => {
    const receipt = 'omx_source_123_456_deadbeef';
    const effect = "split-window -h -P -F '#{pane_id}' -t %1 'worker command'";
    assert.equal(
      bindSplitWindowReceiptFormat(effect, receipt),
      "split-window -h -P -F '#{pane_id}:omx_source_123_456_deadbeef' -t %1 'worker command'",
    );
    assert.throws(
      () => bindSplitWindowReceiptFormat("split-window -h -P -t %1 'worker command'", receipt),
      /tmux_split_window_format_contract_invalid/,
    );
    assert.throws(
      () => bindSplitWindowReceiptFormat(`${effect} ${effect}`, receipt),
      /tmux_split_window_format_contract_invalid/,
    );
    for (const invalidReceipt of [
      'omx_source_bad:field',
      'omx_source_#{pane_id}',
      'omx_source_bad;kill-pane',
      "omx_source_bad'quote",
      'omx_source_bad receipt',
      'wrong_prefix_receipt',
    ]) {
      assert.throws(
        () => bindSplitWindowReceiptFormat(effect, invalidReceipt),
        /tmux_source_transaction_receipt_invalid/,
      );
    }
  });

  it('embeds receipt in PowerShell script before encoding and appends to POSIX commands', () => {
    const receipt = 'omx_source_receipt_example';

    // PowerShell commands from buildWorkerStartupCommand have receipt embedded in the script,
    // but bindSplitReceiptToPaneCommand will append " # receipt" as plaintext (for fallback detection).
    const scriptWithReceipt = `$ErrorActionPreference = 'Stop'; # ${receipt}`;
    const encodedReceipt = Buffer.from(scriptWithReceipt, 'utf16le').toString('base64');
    const powershellCommand = `powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -EncodedCommand ${encodedReceipt}`;
    // PowerShell commands don't have plaintext receipt, so it gets appended
    const result = bindSplitReceiptToPaneCommand(powershellCommand, receipt);
    assert.equal(result, `${powershellCommand} # ${receipt}`, 'PowerShell command should have receipt appended as plaintext for detection');

    // POSIX shell commands should have receipt appended as a comment
    const bashCommand = '/bin/bash -c "worker_command"';
    assert.equal(
      bindSplitReceiptToPaneCommand(bashCommand, receipt),
      `${bashCommand} # ${receipt}`,
      'Bash command should have receipt appended as comment',
    );

    // Plain command should have receipt appended
    const plainCommand = 'worker_process';
    assert.equal(
      bindSplitReceiptToPaneCommand(plainCommand, receipt),
      `${plainCommand} # ${receipt}`,
      'Plain command should have receipt appended as comment',
    );

    // Test POSIX command containing the literal text '-EncodedCommand' in its content
    // This should NOT be misparsed; receipt should just be appended
    const posixWithEncodedCommandText = 'echo "Usage: -EncodedCommand option for PowerShell"';
    const resultWithEncodedText = bindSplitReceiptToPaneCommand(posixWithEncodedCommandText, receipt);
    assert.equal(
      resultWithEncodedText,
      `${posixWithEncodedCommandText} # ${receipt}`,
      'POSIX command with -EncodedCommand text should get receipt appended like any other POSIX command',
    );
  });

  it('detects receipt in both POSIX shell comments and PowerShell encoded commands for fallback reconciliation', () => {
    const receipt = 'omx_source_test_fallback';

    // Test POSIX shell case: receipt in command as comment
    const posixCommand = `/bin/bash -c "worker" # ${receipt}`;
    assert(posixCommand.includes(receipt), 'POSIX command should contain receipt');

    // Test PowerShell case: receipt should be detectable inside the decoded script
    const scriptWithReceipt = `# ${receipt}\n$ErrorActionPreference = 'Stop'`;
    const encodedWithReceipt = Buffer.from(scriptWithReceipt, 'utf16le').toString('base64');
    const powerShellCommand = `powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -EncodedCommand ${encodedWithReceipt}`;
    // Extract and verify the receipt is in the decoded script
    const psMatch = powerShellCommand.match(/EncodedCommand\s+([A-Za-z0-9+/=]+)/);
    assert(psMatch, 'Should extract encoded command');
    const psDecoded = Buffer.from(psMatch[1], 'base64').toString('utf16le');
    assert(psDecoded.includes(receipt), 'Decoded PS command should contain receipt');

    // Verify that panes WITHOUT receipts would not match (prevents false reconciliation)
    const noReceiptCommand = '/bin/bash -c "worker"';
    assert(!noReceiptCommand.includes(receipt), 'Pane without receipt should not match');

    // PowerShell command without receipt
    const scriptNoReceipt = '$ErrorActionPreference = "Stop"';
    const encodedNoReceipt = Buffer.from(scriptNoReceipt, 'utf16le').toString('base64');
    const psNoReceiptCommand = `powershell.exe -EncodedCommand ${encodedNoReceipt}`;
    const psNoReceiptMatch = psNoReceiptCommand.match(/EncodedCommand\s+([A-Za-z0-9+/=]+)/);
    if (psNoReceiptMatch) {
      const psNoReceiptDecoded = Buffer.from(psNoReceiptMatch[1], 'base64').toString('utf16le');
      assert(!psNoReceiptDecoded.includes(receipt), 'PS pane without receipt should not match');
    }
  });

  it('fails closed on multi-row worker and HUD split-window output', async () => {
    const prevTmux = process.env.TMUX;
    const prevTmuxPane = process.env.TMUX_PANE;
    const prevWorkerCli = process.env.OMX_TEAM_WORKER_CLI;
    try {
      for (const scenario of [
        { name: 'worker', ambiguousPane: 'worker', reconciliationFailure: null, extraWorkerPane: null, workerOutput: '%%2\\n%%9\\n', hudOutput: '%%3\\n' },
        { name: 'worker-concurrent', ambiguousPane: 'worker', reconciliationFailure: null, extraWorkerPane: 'foreign', workerOutput: '%%2\\n%%9\\n', hudOutput: '%%3\\n' },
        { name: 'worker-multi-owned', ambiguousPane: 'worker', reconciliationFailure: null, extraWorkerPane: 'owned', workerOutput: '%%2\\n%%9\\n', hudOutput: '%%3\\n' },
        { name: 'hud', ambiguousPane: 'hud', reconciliationFailure: null, extraWorkerPane: null, workerOutput: '%%2\\n', hudOutput: '%%3\\n%%9\\n' },
        { name: 'worker-reconciliation', ambiguousPane: 'worker', reconciliationFailure: 'worker', extraWorkerPane: null, workerOutput: '%%2\\n%%9\\n', hudOutput: '%%3\\n' },
        { name: 'hud-reconciliation', ambiguousPane: 'hud', reconciliationFailure: 'hud', extraWorkerPane: null, workerOutput: '%%2\\n', hudOutput: '%%3\\n%%9\\n' },
      ]) {
        const cwd = await mkdtemp(join(tmpdir(), `omx-team-${scenario.name}-split-output-`));
        try {
          await withMockTmuxFixture(
            `omx-tmux-${scenario.name}-split-output-`,
            (logPath) => `#!/bin/sh
set -eu
printf '%s\\n' "$*" >> "${logPath}"
case "\${1:-}" in
  -V) echo "tmux 3.4" ;;
  display-message)
    case "$*" in
      *"#{window_width}"*) echo "120" ;;
      *"#{pane_id}"*"#{pane_dead}"*"#{pane_pid}"*) printf "%%1\\t0\\t2000000001\\n" ;;
      *) echo "shared:0 $4" ;;
    esac
    ;;
  list-panes)
    case "$*" in
      *"#{pane_id}"*"#{pane_dead}"*"#{pane_pid}"*)
        printf "%%1\\t0\\t2000000001\\n"
        [ ! -f "${logPath}.worker" ] || printf "%%2\\t0\\t2000000002\\n"
        [ ! -f "${logPath}.worker-extra" ] || printf "%%9\\t0\\t2000000009\\n"
        [ ! -f "${logPath}.hud" ] || printf "%%3\\t0\\t2000000003\\n"
        ;;
      *"pane_current_command"*)
        if [ "${scenario.reconciliationFailure ?? ''}" = "worker" ] && [ -f "${logPath}.worker" ]; then
          echo "forced worker topology reconciliation failure" >&2
          exit 1
        fi
        if [ "${scenario.reconciliationFailure ?? ''}" = "hud" ] && [ -f "${logPath}.hud" ]; then
          echo "forced HUD topology reconciliation failure" >&2
          exit 1
        fi
        printf "%%1\\tnode\\t'codex'\\n"
        [ ! -f "${logPath}.worker" ] || printf "%%2\\tgemini\\t%s\\n" "$(cat "${logPath}.worker-start")"
        [ ! -f "${logPath}.worker-extra" ] || printf "%%9\\tgemini\\t%s\\n" "$(cat "${logPath}.worker-extra-start")"
        [ ! -f "${logPath}.hud" ] || printf "%%3\\tnode\\t%s\\n" "$(cat "${logPath}.hud-start")"
        ;;
      *)
        printf "%%1\\n"
        [ ! -f "${logPath}.worker" ] || printf "%%2\\n"
        [ ! -f "${logPath}.worker-extra" ] || printf "%%9\\n"
        [ ! -f "${logPath}.hud" ] || printf "%%3\\n"
        ;;
    esac
    ;;
  split-window)
    case "$*" in
      *" -h "*)
        : > "${logPath}.worker"
        printf '%s' "$*" > "${logPath}.worker-start"
        if [ "${scenario.extraWorkerPane ?? ''}" = "owned" ]; then
          : > "${logPath}.worker-extra"
          cp "${logPath}.worker-start" "${logPath}.worker-extra-start"
        elif [ "${scenario.extraWorkerPane ?? ''}" = "foreign" ]; then
          : > "${logPath}.worker-extra"
          printf 'foreign concurrent pane' > "${logPath}.worker-extra-start"
        fi
        printf "${scenario.workerOutput}"
        ;;
      *)
        : > "${logPath}.hud"
        printf '%s' "$*" > "${logPath}.hud-start"
        printf "${scenario.hudOutput}"
        ;;
    esac
    ;;
  kill-pane)
    case "$*" in
      *"%2"*)
        if [ "${scenario.ambiguousPane}" = "worker" ] \
          && [ -z "${scenario.reconciliationFailure ?? ''}" ] \
          && [ ! -f "${logPath}.worker-rollback-attempted" ]; then
          : > "${logPath}.worker-rollback-attempted"
          echo "forced initial worker rollback failure" >&2
          exit 91
        fi
        rm -f "${logPath}.worker"
        ;;
      *"%9"*)
        if [ "${scenario.name}" = "worker-multi-owned" ] && [ ! -f "${logPath}.worker-extra-rollback-attempted" ]; then
          : > "${logPath}.worker-extra-rollback-attempted"
          echo "forced initial extra worker rollback failure" >&2
          exit 92
        fi
        rm -f "${logPath}.worker-extra"
        ;;
      *"%3"*)
        if [ "${scenario.ambiguousPane}" = "hud" ] \
          && [ -z "${scenario.reconciliationFailure ?? ''}" ] \
          && [ ! -f "${logPath}.hud-rollback-attempted" ]; then
          : > "${logPath}.hud-rollback-attempted"
          echo "forced initial HUD rollback failure" >&2
          exit 93
        fi
        rm -f "${logPath}.hud"
        ;;
    esac
    ;;
  *) ;;
esac
exit 0
`,
            async ({ logPath }) => {
              const geminiPath = join(dirname(logPath), 'gemini');
              await writeFile(geminiPath, '#!/bin/sh\nexit 0\n');
              await chmod(geminiPath, 0o755);
              process.env.TMUX = 'shared-session,stub,0';
              process.env.TMUX_PANE = '%1';
              process.env.OMX_TEAM_WORKER_CLI = 'gemini';
              let reconciledWorkerPid: number | null = null;
              assert.throws(
                () => createTeamSession(`Multiple ${scenario.name} IDs`, 1, cwd),
                (error: unknown) => {
                  assert.ok(
                    error instanceof CreateTeamSessionPartialError,
                    error instanceof Error
                      ? `${error.name}: ${error.message} ${JSON.stringify(error)}`
                      : String(error),
                  );
                  assert.equal(
                    error.originalError instanceof Error ? error.originalError.message : '',
                    'tmux_split_window_output_ambiguous',
                  );
                  if (scenario.reconciliationFailure) {
                    assert.deepEqual(error.partialSession.workerPaneIds, []);
                    assert.deepEqual(error.partialSession.workerPaneIdsByIndex, [null]);
                    assert.deepEqual(error.partialSession.workerPanePidsByIndex, [null]);
                    assert.equal(error.partialSession.hudPaneId, null);
                    assert.deepEqual(error.cleanupErrors, [
                      'failed to reconcile tmux pane topology after ambiguous split output',
                    ]);
                  } else if (scenario.name === 'worker-multi-owned') {
                    assert.deepEqual(error.partialSession.workerPaneIds, ['%2', '%9']);
                    assert.deepEqual(error.partialSession.workerPaneIdsByIndex, [null]);
                    assert.deepEqual(error.partialSession.workerPanePidsByIndex, [null]);
                    assert.deepEqual(error.partialSession.startupCleanupPanes, [
                      { paneId: '%2', panePid: 2000000002 },
                      { paneId: '%9', panePid: 2000000009 },
                    ]);
                    assert.equal(error.partialSession.hudPaneId, null);
                  } else if (scenario.ambiguousPane === 'worker') {
                    assert.deepEqual(error.partialSession.workerPaneIds, ['%2']);
                    assert.deepEqual(error.partialSession.workerPaneIdsByIndex, ['%2']);
                    assert.deepEqual(error.partialSession.workerPanePidsByIndex, [2000000002]);
                    assert.deepEqual(error.partialSession.startupCleanupPanes, []);
                    assert.equal(error.partialSession.hudPaneId, null);
                    assert.ok(error.cleanupErrors.some((message) => /failed to kill tmux pane %2/.test(message)));
                    reconciledWorkerPid = error.partialSession.workerPanePidsByIndex?.[0] ?? null;
                  } else {
                    assert.deepEqual(error.partialSession.workerPaneIds, []);
                    assert.deepEqual(error.partialSession.workerPaneIdsByIndex, [null]);
                    assert.equal(error.partialSession.hudPaneId, '%3');
                    assert.equal(error.partialSession.hudPanePid, 2000000003);
                  }
                  return true;
                },
              );
              const tmuxLog = await readFile(logPath, 'utf-8');
              assert.match(tmuxLog, /list-panes -t @0 -F /);
              if (scenario.name === 'worker-multi-owned') {
                const teardown = await teardownWorkerPanes(['%2', '%9'], {
                  graceMs: 1,
                  expectedPanePids: { '%2': 2000000002, '%9': 2000000009 },
                  authorizePaneKill: (paneId, proof) => (
                    (paneId === '%2' && proof.pid === 2000000002)
                    || (paneId === '%9' && proof.pid === 2000000009)
                  ),
                });
                assert.deepEqual(teardown.killedPaneIds, ['%2', '%9']);
                assert.equal(fs.existsSync(`${logPath}.worker`), false);
                assert.equal(fs.existsSync(`${logPath}.worker-extra`), false);
              } else if (scenario.ambiguousPane === 'worker' && !scenario.reconciliationFailure) {
                assert.equal(reconciledWorkerPid, 2000000002);
                const teardown = await teardownWorkerPanes(['%2'], {
                  graceMs: 1,
                  expectedPanePids: { '%2': reconciledWorkerPid },
                  authorizePaneKill: (paneId, proof) => paneId === '%2' && proof.pid === reconciledWorkerPid,
                });
                assert.deepEqual(teardown.killedPaneIds, ['%2']);
                assert.deepEqual(teardown.proofUnavailable, []);
                assert.equal(teardown.kill.failed, 0);
                assert.equal(fs.existsSync(`${logPath}.worker`), false);
                if (scenario.extraWorkerPane === 'foreign') {
                  assert.equal(fs.existsSync(`${logPath}.worker-extra`), true);
                  assert.doesNotMatch(tmuxLog, /kill-pane -t %9/);
                }
              } else {
                assert.equal(
                  fs.existsSync(`${logPath}.${scenario.ambiguousPane}`),
                  true,
                  'unresolved ambiguous pane must remain as cleanup debt rather than being killed',
                );
              }
            },
          );
        } finally {
          await rm(cwd, { recursive: true, force: true });
        }
      }
    } finally {
      if (typeof prevTmux === 'string') process.env.TMUX = prevTmux;
      else delete process.env.TMUX;
      if (typeof prevTmuxPane === 'string') process.env.TMUX_PANE = prevTmuxPane;
      else delete process.env.TMUX_PANE;
      if (typeof prevWorkerCli === 'string') process.env.OMX_TEAM_WORKER_CLI = prevWorkerCli;
      else delete process.env.OMX_TEAM_WORKER_CLI;
    }
  });

  it('rejects pane-ID reuse of the pinned ambiguous worker PID during rollback and later teardown', async () => {
    const prevTmux = process.env.TMUX;
    const prevTmuxPane = process.env.TMUX_PANE;
    const prevWorkerCli = process.env.OMX_TEAM_WORKER_CLI;
    const cwd = await mkdtemp(join(tmpdir(), 'omx-team-worker-split-recycled-pid-'));
    try {
      await withMockTmuxFixture(
        'omx-tmux-worker-split-recycled-pid-',
        (logPath) => `#!/bin/sh
set -eu
case "\${1:-}" in
  -V) echo "tmux 3.4" ;;
  display-message)
    case "$*" in
      *"#{window_width}"*) echo "120" ;;
      *"#{pane_id}"*"#{pane_dead}"*"#{pane_pid}"*) printf "%%1\\t0\\t2000000001\\n" ;;
      *) echo "shared:0 $4" ;;
    esac
    ;;
  list-panes)
    case "$*" in
      *'-a -F #{pane_id}'*)
        printf "%%1\\t0\\t2000000001\\n"
        if [ -f "${logPath}.worker" ]; then
          # Preserve the original PID through exact proof and owner tagging,
          # then model pane-ID reuse before immediate rollback/retry proof.
          if [ -f "${logPath}.worker-owner-tagged" ]; then
            printf "%%2\\t0\\t2000000999\\n"
          else
            printf "%%2\\t0\\t2000000002\\n"
          fi
        fi
        ;;
      *"pane_current_command"*)
        printf "%%1\\tnode\\t'codex'\\n"
        [ ! -f "${logPath}.worker" ] || printf "%%2\\tgemini\\t%s\\n" "$(cat "${logPath}.worker-start")"
        ;;
      *)
        printf "%%1\\n"
        [ ! -f "${logPath}.worker" ] || printf "%%2\\n"
        ;;
    esac
    ;;
  split-window)
    case "$*" in
      *" -h "*)
        : > "${logPath}.worker"
        last=''
        for arg in "$@"; do last="$arg"; done
        printf '%s' "$last" > "${logPath}.worker-start"
        printf "%%2\\n%%9\\n"
        ;;
      *) printf "%%3\\n" ;;
    esac
    ;;
  set-option)
    case "$*" in
      *"-t %2"*"@omx_team_pane_owner_id"*) : > "${logPath}.worker-owner-tagged" ;;
    esac
    ;;
  kill-pane) printf '%s\\n' "$*" >> "${logPath}.kills" ;;
  *) ;;
esac
exit 0
`,
        async ({ logPath }) => {
          const geminiPath = join(dirname(logPath), 'gemini');
          await writeFile(geminiPath, '#!/bin/sh\nexit 0\n');
          await chmod(geminiPath, 0o755);
          process.env.TMUX = 'shared-session,stub,0';
          process.env.TMUX_PANE = '%1';
          process.env.OMX_TEAM_WORKER_CLI = 'gemini';
          let pinnedPid: number | null = null;
          assert.throws(
            () => createTeamSession('Recycled Worker Pane', 1, cwd),
            (error: unknown) => {
              assert.ok(error instanceof CreateTeamSessionPartialError, String(error));
              assert.deepEqual(error.partialSession.workerPaneIds, ['%2']);
              assert.deepEqual(
                error.partialSession.workerPanePidsByIndex,
                [2000000002],
                JSON.stringify({
                  cleanupErrors: error.cleanupErrors,
                  proofUnavailable: error.proofUnavailable,
                  originalError: error.originalError instanceof Error
                    ? `${error.originalError.name}:${error.originalError.message}`
                    : String(error.originalError),
                  tmuxLog: fs.existsSync(logPath) ? fs.readFileSync(logPath, 'utf-8') : '',
                  partialSession: error.partialSession,
                }),
              );
              assert.ok(
                error.cleanupErrors.some((message) => /tmux pane identity changed: %2/.test(message)),
                JSON.stringify(error.cleanupErrors),
              );
              pinnedPid = error.partialSession.workerPanePidsByIndex?.[0] ?? null;
              return true;
            },
          );
          assert.equal(pinnedPid, 2000000002);
          // The pinned PID never authorized a kill: neither the immediate
          // rollback nor any later path may have issued kill-pane for %2.
          assert.equal(fs.existsSync(`${logPath}.kills`), false, 'recycled %2 must never be killed');
          assert.equal(fs.existsSync(`${logPath}.worker`), true, 'recycled pane remains as unresolved debt');
          const teardown = await teardownWorkerPanes(['%2'], {
            graceMs: 1,
            expectedPanePids: { '%2': pinnedPid },
            authorizePaneKill: (paneId, proof) => paneId === '%2' && proof.pid === pinnedPid,
          });
          assert.deepEqual(teardown.killedPaneIds, []);
          assert.equal(teardown.kill.attempted, 0);
          assert.ok(
            teardown.proofUnavailable.some((proof) => proof.paneId === '%2' && proof.reason === 'pane_pid_changed'),
            JSON.stringify(teardown.proofUnavailable),
          );
          assert.equal(fs.existsSync(`${logPath}.kills`), false, 'later teardown must not kill recycled %2');
          assert.equal(fs.existsSync(`${logPath}.worker`), true);
        },
      );
    } finally {
      await rm(cwd, { recursive: true, force: true });
      if (typeof prevTmux === 'string') process.env.TMUX = prevTmux;
      else delete process.env.TMUX;
      if (typeof prevTmuxPane === 'string') process.env.TMUX_PANE = prevTmuxPane;
      else delete process.env.TMUX_PANE;
      if (typeof prevWorkerCli === 'string') process.env.OMX_TEAM_WORKER_CLI = prevWorkerCli;
      else delete process.env.OMX_TEAM_WORKER_CLI;
    }
  });

  it('covers unavailable, gone, and fully-cleaned outcomes for a uniquely reconciled ambiguous worker pane', async () => {
    const prevTmux = process.env.TMUX;
    const prevTmuxPane = process.env.TMUX_PANE;
    const prevWorkerCli = process.env.OMX_TEAM_WORKER_CLI;
    try {
      for (const scenario of [
        { name: 'unavailable', proof: 'unavailable' },
        { name: 'gone', proof: 'gone' },
        { name: 'clean-rollback', proof: 'live' },
      ] as const) {
        const cwd = await mkdtemp(join(tmpdir(), `omx-team-worker-split-${scenario.name}-`));
        try {
          await withMockTmuxFixture(
            `omx-tmux-worker-split-${scenario.name}-`,
            (logPath) => `#!/bin/sh
set -eu
case "\${1:-}" in
  -V) echo "tmux 3.4" ;;
  display-message)
    case "$*" in
      *"#{window_width}"*) echo "120" ;;
      *"#{pane_id}"*"#{pane_dead}"*"#{pane_pid}"*) printf "%%1\\t0\\t2000000001\\n" ;;
      *) echo "shared:0 $4" ;;
    esac
    ;;
  list-panes)
    case "$*" in
      *'-a -F #{pane_id}'*)
        if [ "${scenario.proof}" = "unavailable" ] && [ -f "${logPath}.worker" ]; then
          echo "forced exact proof query failure" >&2
          exit 1
        fi
        printf "%%1\\t0\\t2000000001\\n"
        if [ "${scenario.proof}" != "gone" ]; then
          [ ! -f "${logPath}.worker" ] || printf "%%2\\t0\\t2000000002\\n"
        fi
        ;;
      *"pane_current_command"*)
        printf "%%1\\tnode\\t'codex'\\n"
        [ ! -f "${logPath}.worker" ] || printf "%%2\\tgemini\\t%s\\n" "$(cat "${logPath}.worker-start")"
        ;;
      *)
        printf "%%1\\n"
        [ ! -f "${logPath}.worker" ] || printf "%%2\\n"
        ;;
    esac
    ;;
  split-window)
    case "$*" in
      *" -h "*)
        : > "${logPath}.worker"
        last=''
        for arg in "$@"; do last="$arg"; done
        printf '%s' "$last" > "${logPath}.worker-start"
        printf "%%2\\n%%9\\n"
        ;;
      *) printf "%%3\\n" ;;
    esac
    ;;
  kill-pane)
    printf '%s\\n' "$*" >> "${logPath}.kills"
    case "$*" in
      *"%2"*) rm -f "${logPath}.worker" ;;
    esac
    ;;
  *) ;;
esac
exit 0
`,
            async ({ logPath }) => {
              const geminiPath = join(dirname(logPath), 'gemini');
              await writeFile(geminiPath, '#!/bin/sh\nexit 0\n');
              await chmod(geminiPath, 0o755);
              process.env.TMUX = 'shared-session,stub,0';
              process.env.TMUX_PANE = '%1';
              process.env.OMX_TEAM_WORKER_CLI = 'gemini';
              if (scenario.proof === 'unavailable') {
                assert.throws(
                  () => createTeamSession(`Worker Proof ${scenario.name}`, 1, cwd),
                  (error: unknown) => {
                    assert.ok(error instanceof CreateTeamSessionPartialError, String(error));
                    assert.ok(error.originalError instanceof Error && error.originalError.name === 'ExactPaneProofUnavailableError', String(error.originalError));
                    assert.deepEqual(error.partialSession.workerPaneIds, ['%2']);
                    assert.deepEqual(error.partialSession.workerPaneIdsByIndex, ['%2']);
                    assert.deepEqual(error.partialSession.workerPanePidsByIndex, [null]);
                    assert.ok(
                      error.proofUnavailable.some((proof) => proof.paneId === '%2' && proof.reason === 'query_failed'),
                      JSON.stringify(error.proofUnavailable),
                    );
                    return true;
                  },
                );
                // Null-PID debt authorizes no kill and the pane remains.
                assert.equal(fs.existsSync(`${logPath}.kills`), false);
                assert.equal(fs.existsSync(`${logPath}.worker`), true);
              } else if (scenario.proof === 'gone') {
                assert.throws(
                  () => createTeamSession(`Worker Proof ${scenario.name}`, 1, cwd),
                  (error: unknown) => {
                    assert.ok(!(error instanceof CreateTeamSessionPartialError), String(error));
                    assert.ok(error instanceof Error && error.message === 'tmux_split_window_output_ambiguous', String(error));
                    return true;
                  },
                );
                // A proven-gone pane is dropped from rollback state: no phantom
                // kill and no retained debt.
                assert.equal(fs.existsSync(`${logPath}.kills`), false);
                assert.equal(fs.existsSync(`${logPath}.worker`), true);
              } else {
                // Live proof plus a fully successful immediate rollback removes
                // all recoverable artifacts, so the raw ambiguous error surfaces.
                assert.throws(
                  () => createTeamSession(`Worker Proof ${scenario.name}`, 1, cwd),
                  (error: unknown) => {
                    assert.ok(!(error instanceof CreateTeamSessionPartialError), String(error));
                    assert.ok(error instanceof Error && error.message === 'tmux_split_window_output_ambiguous', String(error));
                    return true;
                  },
                );
                assert.match(await readFile(`${logPath}.kills`, 'utf-8'), /kill-pane -t %2/);
                assert.equal(fs.existsSync(`${logPath}.worker`), false);
              }
            },
          );
        } finally {
          await rm(cwd, { recursive: true, force: true });
        }
      }
    } finally {
      if (typeof prevTmux === 'string') process.env.TMUX = prevTmux;
      else delete process.env.TMUX;
      if (typeof prevTmuxPane === 'string') process.env.TMUX_PANE = prevTmuxPane;
      else delete process.env.TMUX_PANE;
      if (typeof prevWorkerCli === 'string') process.env.OMX_TEAM_WORKER_CLI = prevWorkerCli;
      else delete process.env.OMX_TEAM_WORKER_CLI;
    }
  });

  it('rejects incompatible non-Codex and mixed Codex plans before any direct tmux mutation', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-team-direct-policy-preflight-'));
    const previousTmux = process.env.TMUX;
    const previousTmuxPane = process.env.TMUX_PANE;
    const previousBypassInstructions = process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
    try {
      await withMockTmuxFixture(
        'omx-tmux-direct-policy-preflight-',
        (logPath) => `#!/bin/sh
set -eu
printf '%s\n' "$*" >> "${logPath}"
case "\${1:-}" in
  -V)
    echo "tmux 3.4"
    ;;
  display-message)
    echo "leader:0 %1"
    ;;
  list-panes)
    printf "%%1\\tnode\\t'codex'\\n"
    ;;
  split-window)
    echo "%2"
    ;;
  *)
    ;;
esac
exit 0
`,
        async ({ logPath }) => {
          const fakeBinDir = dirname(logPath);
          for (const workerCli of ['codex', 'claude', 'gemini']) {
            const binaryPath = join(fakeBinDir, workerCli);
            await writeFile(binaryPath, '#!/bin/sh\nexit 0\n');
            await chmod(binaryPath, 0o755);
          }

          process.env.TMUX = 'leader-session,stub,0';
          process.env.TMUX_PANE = '%1';
          process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = '0';
          const restrictiveArgs = ['--config', 'sandbox_mode="workspace-write"'];
          const readOnlyPreflightCommands = [
            '-V',
            'display-message -p -t %1 #{session_name}:#{window_index} #{pane_id}',
          ];


          for (const workerCli of ['claude', 'gemini'] as const) {
            for (const scenario of [
              {
                name: `direct-${workerCli}-first`,
                workerCount: 1,
                workerStartups: [{ workerCli, launchArgs: restrictiveArgs }],
              },
              {
                name: `direct-${workerCli}-later`,
                workerCount: 2,
                workerStartups: [
                  { workerCli: 'codex' as const, launchArgs: restrictiveArgs },
                  { workerCli, launchArgs: restrictiveArgs },
                ],
              },
            ]) {
              await writeFile(logPath, '');
              assert.throws(
                () => createTeamSession(
                  scenario.name,
                  scenario.workerCount,
                  cwd,
                  [],
                  scenario.workerStartups,
                ),
                new RegExp(`Selected team worker CLI "${workerCli}" is incompatible with an explicit approval or sandbox policy\\.`),
              );
              const tmuxCommands = (await readFile(logPath, 'utf-8')).trim().split('\n');
              assert.deepEqual(
                tmuxCommands,
                readOnlyPreflightCommands,

                `${scenario.name} must reject after read-only availability/context probes and before tagging, HUD cleanup, splits, or process launch`,
              );
            }
          }

          const mixedCodexArgs = [
            '--dangerously-bypass-approvals-and-sandbox',
            '--sandbox',
            'workspace-write',
          ];
          for (const scenario of [
            {
              name: 'direct-codex-mixed-first',
              workerCount: 1,
              workerStartups: [{ workerCli: 'codex' as const, launchArgs: mixedCodexArgs }],
            },
            {
              name: 'direct-codex-mixed-later',
              workerCount: 2,
              workerStartups: [
                { workerCli: 'codex' as const, launchArgs: restrictiveArgs },
                { workerCli: 'codex' as const, launchArgs: mixedCodexArgs },
              ],
            },
          ]) {
            await writeFile(logPath, '');
            assert.throws(
              () => createTeamSession(
                scenario.name,
                scenario.workerCount,
                cwd,
                [],
                scenario.workerStartups,
              ),
              /internal_mixed_codex_worker_policy_argv/,
            );
            assert.deepEqual(
              (await readFile(logPath, 'utf-8')).trim().split('\n'),
              readOnlyPreflightCommands,
              `${scenario.name} must reject before tagging, HUD cleanup, splits, or process launch`,
            );
          }
        },
      );
    } finally {
      if (typeof previousTmux === 'string') process.env.TMUX = previousTmux;
      else delete process.env.TMUX;
      if (typeof previousTmuxPane === 'string') process.env.TMUX_PANE = previousTmuxPane;
      else delete process.env.TMUX_PANE;
      if (typeof previousBypassInstructions === 'string') process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT = previousBypassInstructions;
      else delete process.env.OMX_BYPASS_DEFAULT_SYSTEM_PROMPT;
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('redraws the leader pane after team layout changes so wrapped diff hunks repaint with gutters', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-team-redraw-leader-'));
    const prevTmux = process.env.TMUX;
    const prevTmuxPane = process.env.TMUX_PANE;
    const prevWorkerCli = process.env.OMX_TEAM_WORKER_CLI;
    try {
      await withMockTmuxFixture(
        'omx-tmux-redraw-leader-',
        (logPath) => {
          const proofStatePath = `${logPath}.leader-redraw-proof`;
          return `#!/bin/sh
set -eu
printf '%s\n' "$*" >> "${logPath}"
case "\${1:-}" in
  -V)
    echo "tmux 3.4"
    exit 0
    ;;
  display-message)
    case "$*" in
      *"#{window_width}"*)
        echo "120"
        ;;
      *)
        echo "leader:0 %1"
        ;;
    esac
    exit 0
    ;;
  list-panes)
    case "$*" in
      *"-a -F #{pane_id}"*)
        proof_count=0
        if [ -f "${proofStatePath}" ]; then proof_count=$(cat "${proofStatePath}"); fi
        proof_count=$((proof_count + 1))
        printf '%s' "$proof_count" > "${proofStatePath}"
        if [ "$proof_count" -eq 100 ]; then
          printf 'not-a-pane-snapshot\n'
        else
          printf "%%1\t0\t2000000001\n%%2\t0\t2000000002\n%%3\t0\t2000000003\n"
        fi
        ;;
      *"pane_current_command"*)
        if [ -f "${logPath}.hud" ]; then printf "%%1\\tnode\\t'codex'\\n%%2\\tgemini\\t'gemini'\\n%%3\\tnode\\texec env OMX_TMUX_HUD_OWNER=1 OMX_TMUX_HUD_LEADER_PANE=%%1 node /omx.js hud --watch\\n"; elif [ -f "${logPath}.worker" ]; then printf "%%1\\tnode\\t'codex'\\n%%2\\tgemini\\t'gemini'\\n"; else printf "%%1\\tnode\\t'codex'\\n"; fi
        ;;
      *)
        if [ -f "${logPath}.hud" ]; then printf "%%1\\n%%2\\n%%3\\n"; elif [ -f "${logPath}.worker" ]; then printf "%%1\\n%%2\\n"; else printf "%%1\\n"; fi
        ;;
    esac
    exit 0
    ;;
  split-window)
    case "$*" in
      *" -h "*)
        : > "${logPath}.worker"
        echo "%2"
        ;;
      *)
        : > "${logPath}.hud"
        echo "%3"
        ;;
    esac
    exit 0
    ;;
  set-option|resize-pane|select-layout|set-window-option|select-pane|set-hook|run-shell|send-keys)
    exit 0
    ;;
  *)
    exit 0
    ;;
esac
        `;
        },
        async ({ logPath }) => {
          const fakeBinDir = join(logPath, '..');
          const geminiPath = join(fakeBinDir, 'gemini');
          await writeFile(geminiPath, '#!/bin/sh\nexit 0\n');
          await chmod(geminiPath, 0o755);

          process.env.TMUX = 'leader-session,stub,0';
          process.env.TMUX_PANE = '%1';
          process.env.OMX_TEAM_WORKER_CLI = 'gemini';

          createTeamSession('Diff Gutter Redraw', 1, cwd);

          const tmuxLog = await readFile(logPath, 'utf-8');
          const commands = tmuxLog.trim().split('\n').filter(Boolean);
          assert.match(tmuxLog, /select-layout -t @0 main-vertical/);
          assert.match(tmuxLog, /set-window-option -t @0 main-pane-width 60/);

          assert.match(tmuxLog, /split-window -v -f -l 3 -t %1 -d -P -F #\{pane_id\}/);
          const redrawTransactions = commands
            .map((command, index) => ({ command, index }))
            .filter(({ command }) => command.includes('send-keys -t %1 C-l')
              && command.includes("display-message -p 'omx_source_"));
          assert.equal(redrawTransactions.length, 1);
          const redrawIndex = redrawTransactions[0]!.index;
          assert.ok(redrawIndex > 0);
          assert.match(
            redrawTransactions[0]!.command,
            /send-keys -t %1 C-l.*display-message -p 'omx_source_/,
            'leader Codex pane redraw must carry the exact guarded transaction receipt',
          );

        },
      );
    } finally {
      if (typeof prevTmux === 'string') process.env.TMUX = prevTmux;
      else delete process.env.TMUX;
      if (typeof prevTmuxPane === 'string') process.env.TMUX_PANE = prevTmuxPane;
      else delete process.env.TMUX_PANE;
      if (typeof prevWorkerCli === 'string') process.env.OMX_TEAM_WORKER_CLI = prevWorkerCli;
      else delete process.env.OMX_TEAM_WORKER_CLI;
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('blocks window-wide layout when an extra pane appears during a later owner check', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-team-final-window-proof-'));
    const previousTmux = process.env.TMUX;
    const previousTmuxPane = process.env.TMUX_PANE;
    const previousWorkerCli = process.env.OMX_TEAM_WORKER_CLI;
    try {
      await withMockTmuxFixture(
        'omx-tmux-final-window-proof-',
        (logPath) => `#!/bin/sh
set -eu
printf '%s\\n' "$*" >> "${logPath}"
case "\${1:-}" in
  -V) echo 'tmux 3.4' ;;
  display-message)
    case "$*" in *'#{window_width}'*) echo 120 ;; *) echo 'leader:0 %1' ;; esac
    ;;
  list-panes)
    case "$*" in
      *'-a -F #{pane_id}\t#{pane_dead}\t#{pane_pid}'*)
        if [ -f "${logPath}.replace" ]; then
          printf '%%1\\t0\\t2000000001\\n%%2\\t0\\t2000000002\\n%%3\\t0\\t2000000003\\n'
        else
          printf '%%1\\t0\\t2000000001\\n%%2\\t0\\t2000000002\\n'
        fi
        ;;
      *'pane_current_command'*)
        if [ -f "${logPath}.replace" ]; then printf "%%1\\tnode\\t'codex'\\n%%2\\tgemini\\t'gemini'\\n%%3\\tzsh\\tzsh\\n"; elif [ -f "${logPath}.worker" ]; then printf "%%1\\tnode\\t'codex'\\n%%2\\tgemini\\t'gemini'\\n"; else printf "%%1\\tnode\\t'codex'\\n"; fi
        ;;
      *)
        if [ -f "${logPath}.replace" ]; then printf '%%1\\n%%2\\n%%3\\n'; elif [ -f "${logPath}.worker" ]; then printf '%%1\\n%%2\\n'; else printf '%%1\\n'; fi
        ;;
    esac
    ;;
  split-window) : > "${logPath}.worker"; echo '%2' ;;
  show-option)
    case "$*" in
      *' -t %1 @omx_team_pane_owner_id') echo 'team:final-window-proof' ;;
      *' -t %2 @omx_team_pane_owner_id') : > "${logPath}.replace"; echo 'team:final-window-proof' ;;
      *) exit 1 ;;
    esac
    ;;
  set-option|resize-pane|select-pane|set-hook|run-shell|send-keys) ;;
  kill-pane|select-layout|set-window-option) exit 97 ;;
esac
`,
        async ({ logPath }) => {
          const fakeBinDir = join(logPath, '..');
          const geminiPath = join(fakeBinDir, 'gemini');
          await writeFile(geminiPath, '#!/bin/sh\nexit 0\n');
          await chmod(geminiPath, 0o755);
          process.env.TMUX = 'leader-session,stub,0';
          process.env.TMUX_PANE = '%1';
          process.env.OMX_TEAM_WORKER_CLI = 'gemini';

          assert.throws(
            () => createTeamSession('Final Window Proof', 1, cwd, [], undefined, {
              teamPaneOwnerId: 'team:final-window-proof',
            }),
            (error: unknown) => {
              assert.ok(error instanceof CreateTeamSessionPartialError);
              assert.ok(error.originalError instanceof Error);
              assert.match(error.originalError.message, /tmux window topology changed before layout mutation/);
              assert.equal(error.partialSession.name, 'leader:0');
              assert.equal(error.partialSession.teamPaneOwnerId, 'team:final-window-proof');
              assert.deepEqual(error.partialSession.workerPaneIds, ['%2']);
              assert.deepEqual(error.partialSession.workerPanePidsByIndex, [2000000002]);
              assert.deepEqual(error.proofUnavailable, []);
              assert.ok(error.cleanupErrors.some((message) => /failed to kill tmux pane %2/.test(message)));
              return true;
            },
          );

          const commands = await readFile(logPath, 'utf-8');
          assert.match(commands, /show-option -qv -p -t %2 @omx_team_pane_owner_id/);
          assert.doesNotMatch(commands, /select-layout|set-window-option/);
          assert.match(commands, /kill-pane -t %2/);
        },
      );
    } finally {
      if (typeof previousTmux === 'string') process.env.TMUX = previousTmux;
      else delete process.env.TMUX;
      if (typeof previousTmuxPane === 'string') process.env.TMUX_PANE = previousTmuxPane;
      else delete process.env.TMUX_PANE;
      if (typeof previousWorkerCli === 'string') process.env.OMX_TEAM_WORKER_CLI = previousWorkerCli;
      else delete process.env.OMX_TEAM_WORKER_CLI;
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('tags leader, worker, and HUD panes with pane-scoped instance ownership', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-team-pane-tags-'));
    const prevTmux = process.env.TMUX;
    const prevTmuxPane = process.env.TMUX_PANE;
    const prevSessionId = process.env.OMX_SESSION_ID;
    const prevWorkerCli = process.env.OMX_TEAM_WORKER_CLI;
    try {
      await withMockTmuxFixture(
        'omx-tmux-pane-tags-',
        (logPath) => `#!/bin/sh
set -eu
printf '%s\n' "$*" >> "${logPath}"
case "\${1:-}" in
  -V)
    echo "tmux 3.4"
    exit 0
    ;;
  display-message)
    case "$*" in
      *"#{window_width}"*)
        echo "120"
        ;;
      *)
        echo "shared:0 %1"
        ;;
    esac
    exit 0
    ;;
  list-panes)
    case "$*" in
      *"-a -F #{pane_id}"*)
        printf "%%1\t0\t2000000001\n%%2\t0\t2000000002\n%%3\t0\t2000000003\n"
        ;;
      *"pane_current_command"*)
        if [ -f "${logPath}.worker" ]; then printf "%%1\\tnode\\t'codex'\\n%%2\\tgemini\\t'gemini'\\n"; else printf "%%1\\tnode\\t'codex'\\n"; fi
        ;;
      *)
        if [ -f "${logPath}.worker" ]; then printf "%%1\\n%%2\\n"; else printf "%%1\\n"; fi
        ;;
    esac
    exit 0
    ;;
  split-window)
    : > "${logPath}.worker"
    case "$*" in
      *" -h "*)
        echo "%2"
        ;;
      *)
        echo "%3"
        ;;
    esac
    exit 0
    ;;
  set-option|resize-pane|select-layout|set-window-option|select-pane|set-hook|run-shell)
    exit 0
    ;;
  *)
    exit 0
    ;;
esac
        `,
        async ({ logPath }) => {
          const fakeBinDir = join(logPath, '..');
          const geminiPath = join(fakeBinDir, 'gemini');
          await writeFile(geminiPath, '#!/bin/sh\nexit 0\n');
          await chmod(geminiPath, 0o755);

          process.env.TMUX = '1';
          process.env.TMUX_PANE = '%1';
          process.env.OMX_SESSION_ID = 'omx-pane-scope';
          process.env.OMX_TEAM_WORKER_CLI = 'gemini';

          const session = createTeamSession('Pane Tags', 1, cwd);
          assert.equal(session.name, 'shared:0');
          assert.equal(session.leaderPaneId, '%1');
          assert.deepEqual(session.workerPaneIds, ['%2']);
          assert.equal(session.hudPaneId, '%3');

          const tmuxLog = await readFile(logPath, 'utf-8');
          assert.match(tmuxLog, /set-option -t shared @omx_instance_id omx-pane-scope/);
          assert.match(tmuxLog, /set-option -p -t %1 @omx_pane_instance_id omx-pane-scope/);
          assert.match(tmuxLog, /set-option -p -t %2 @omx_pane_instance_id omx-pane-scope/);
          assert.match(tmuxLog, /set-option -p -t %3 @omx_pane_instance_id omx-pane-scope/);
          assert.match(tmuxLog, /set-option -p -t %1 @omx_team_pane_owner_id team:pane-tags/);
          assert.match(tmuxLog, /set-option -p -t %2 @omx_team_pane_owner_id team:pane-tags/);
          assert.match(tmuxLog, /set-option -p -t %3 @omx_team_pane_owner_id team:pane-tags/);
          assert.match(tmuxLog, /exec env OMX_SESSION_ID='omx-pane-scope' OMX_TMUX_HUD_OWNER=1 OMX_TMUX_HUD_LEADER_PANE='%1' .*hud --watch/);
          const commands = tmuxLog.trim().split('\n').filter(Boolean);
          const globalExactPanePidProof = /^list-panes -a -F #\{pane_id\}\t#\{pane_dead\}\t#\{pane_pid\}$/;
          const targetScopedExactPaneSetProof = /^list-panes -t shared:0 -F #\{pane_id\}\t#\{pane_current_command\}\t#\{pane_start_command\}$/;
          const exactPaneEffects = /^(split-window .* -t %|resize-pane -t %|select-pane -t %|send-keys -t %|if-shell -F -t %)/;
          for (const [index, command] of commands.entries()) {
            if (!exactPaneEffects.test(command)) continue;
            const immediatelyPrevious = commands[index - 1] ?? '';
            const previousProof = commands[index - 2] ?? '';
            const guardedAuthorityTransaction = command.startsWith('if-shell -F -t %')
              && command.includes('#{==:#{pane_dead},0}')
              && /#\{==:#\{pane_id\},%[0-9]+\}/.test(command)
              && /#\{==:#\{pane_pid\},[1-9][0-9]*\}/.test(command)
              && /#\{==:#\{session_id\},\$[0-9]+\}/.test(command)
              && /#\{==:#\{session_created\},[0-9]+\}/.test(command)
              && /#\{==:#\{window_id\},@[0-9]+\}/.test(command)
              && (/set-option(?: [^;]*)? @omx_(?:team_pane_owner_id|instance_id|pane_instance_id)\b/.test(command)
                || new RegExp(`#\\{==:#\\{@omx_team_pane_owner_id\\},${escapeRegExp(session.teamPaneOwnerId)}\\}`).test(command));
            const hasAdjacentAuthority = globalExactPanePidProof.test(immediatelyPrevious)
              || (targetScopedExactPaneSetProof.test(immediatelyPrevious)
                && globalExactPanePidProof.test(previousProof))
              || guardedAuthorityTransaction
              || (immediatelyPrevious.startsWith('if-shell -F -t %')
                && immediatelyPrevious.includes("display-message -p 'omx_source_"))
              || command.includes("display-message -p 'omx_source_")
              || (command.startsWith('split-window ') && command.includes('omx_source_'));
            assert.equal(
              hasAdjacentAuthority,
              true,
              `exact-pane effect must be atomically guarded by, or immediately preceded by, authoritative exact-pane proof: ${command}`,
            );
          }
        },
      );
    } finally {
      if (typeof prevTmux === 'string') process.env.TMUX = prevTmux;
      else delete process.env.TMUX;
      if (typeof prevTmuxPane === 'string') process.env.TMUX_PANE = prevTmuxPane;
      else delete process.env.TMUX_PANE;
      if (typeof prevSessionId === 'string') process.env.OMX_SESSION_ID = prevSessionId;
      else delete process.env.OMX_SESSION_ID;
      if (typeof prevWorkerCli === 'string') process.env.OMX_TEAM_WORKER_CLI = prevWorkerCli;
      else delete process.env.OMX_TEAM_WORKER_CLI;
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('recognizes existing legacy HUDs by session or leader ownership during Team startup', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-team-existing-detached-hud-'));
    const previousTmux = process.env.TMUX;
    const previousTmuxPane = process.env.TMUX_PANE;
    const previousSessionId = process.env.OMX_SESSION_ID;
    const previousWorkerCli = process.env.OMX_TEAM_WORKER_CLI;
    const previousEntryPath = process.env[OMX_ENTRY_PATH_ENV];
    try {
      await withMockTmuxFixture(
        'omx-tmux-existing-detached-hud-',
        (logPath) => `#!/bin/sh
set -eu
printf '%s\\n' "$*" >> "${logPath}"
case "\${1:-}" in
  -V) echo 'tmux 3.4' ;;
  display-message)
    case "$*" in
      *"#{window_width}"*) echo 120 ;;
      *) echo 'shared:0 %1' ;;
    esac
    ;;
  list-panes)
    case "$*" in
      *"#{pane_id}"*"#{pane_dead}"*"#{pane_pid}"*)
        printf '%%1\\t0\\t2000000001\\n'
        [ -f "${logPath}.existing-hud-killed" ] || printf '%%2\\t0\\t2000000002\\n'
        [ -f "${logPath}.leader-hud-killed" ] || printf '%%5\\t0\\t2000000005\\n'
        [ -f "${logPath}.worker" ] && printf '%%3\\t0\\t2000000003\\n'
        [ -f "${logPath}.team-hud" ] && printf '%%4\\t0\\t2000000004\\n'
        ;;
      *"pane_current_command"*)
        printf "%%1\\tnode\\t'codex'\\n"
        [ -f "${logPath}.existing-hud-killed" ] || printf "%%2\\tnode\\texec env OMX_SESSION_ID='omx-existing-hud' node /node/omx.js hud --watch\\n"
        [ -f "${logPath}.leader-hud-killed" ] || printf "%%5\\tnode\\texec env OMX_TMUX_HUD_LEADER_PANE='%%1' node /node/omx.js hud --watch\\n"
        [ -f "${logPath}.worker" ] && printf "%%3\\tgemini\\t'gemini'\\n"
        [ -f "${logPath}.team-hud" ] && printf "%%4\\tnode\\texec env OMX_SESSION_ID='omx-existing-hud' OMX_TMUX_HUD_LEADER_PANE='%1' node /node/omx.js hud --watch\\n"
        ;;
      *)
        printf '%%1\\n'
        [ -f "${logPath}.existing-hud-killed" ] || printf '%%2\\n'
        [ -f "${logPath}.leader-hud-killed" ] || printf '%%5\\n'
        [ -f "${logPath}.worker" ] && printf '%%3\\n'
        [ -f "${logPath}.team-hud" ] && printf '%%4\\n'
        ;;
    esac
    ;;
  split-window)
    case "$*" in
      *" -h "*) : > "${logPath}.worker"; echo '%3' ;;
      *) : > "${logPath}.team-hud"; echo '%4' ;;
    esac
    ;;
  kill-pane)
    case "$*" in
      *'%2'*) : > "${logPath}.existing-hud-killed" ;;
      *'%5'*) : > "${logPath}.leader-hud-killed" ;;
      *'%3'*) : > "${logPath}.worker-killed" ;;
      *'%4'*) : > "${logPath}.team-hud-killed" ;;
    esac
    ;;
  set-option|resize-pane|select-layout|set-window-option|select-pane|set-hook|run-shell|send-keys) ;;
  *) ;;
esac
exit 0
`,
        async ({ logPath }) => {
          const fakeBinDir = dirname(logPath);
          const geminiPath = join(fakeBinDir, 'gemini');
          const entryPath = join(fakeBinDir, 'omx.js');
          await writeFile(geminiPath, '#!/bin/sh\nexit 0\n');
          await chmod(geminiPath, 0o755);
          await writeFile(entryPath, '');

          process.env.TMUX = '1';
          process.env.TMUX_PANE = '%1';
          process.env.OMX_SESSION_ID = 'omx-existing-hud';
          process.env.OMX_TEAM_WORKER_CLI = 'gemini';
          process.env[OMX_ENTRY_PATH_ENV] = entryPath;

          const session = createTeamSession('Existing Detached HUD', 1, cwd);
          assert.equal(session.leaderPaneId, '%1');
          assert.deepEqual(session.workerPaneIds, ['%3']);
          assert.equal(session.hudPaneId, '%4');

          const tmuxLog = await readFile(logPath, 'utf-8');
          assert.match(tmuxLog, /kill-pane -t %2/);
          assert.match(tmuxLog, /kill-pane -t %5/);
          assert.match(tmuxLog, /split-window -h -t %1/);
          assert.doesNotMatch(tmuxLog, /window topology changed before layout mutation/);
        },
      );
    } finally {
      if (typeof previousTmux === 'string') process.env.TMUX = previousTmux;
      else delete process.env.TMUX;
      if (typeof previousTmuxPane === 'string') process.env.TMUX_PANE = previousTmuxPane;
      else delete process.env.TMUX_PANE;
      if (typeof previousSessionId === 'string') process.env.OMX_SESSION_ID = previousSessionId;
      else delete process.env.OMX_SESSION_ID;
      if (typeof previousWorkerCli === 'string') process.env.OMX_TEAM_WORKER_CLI = previousWorkerCli;
      else delete process.env.OMX_TEAM_WORKER_CLI;
      if (typeof previousEntryPath === 'string') process.env[OMX_ENTRY_PATH_ENV] = previousEntryPath;
      else delete process.env[OMX_ENTRY_PATH_ENV];
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('fails closed when a tagged worker keeps its PID but loses Team owner continuity before a later split', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-team-owner-change-'));
    const prevTmux = process.env.TMUX;
    const prevTmuxPane = process.env.TMUX_PANE;
    const prevWorkerCli = process.env.OMX_TEAM_WORKER_CLI;
    try {
      await withMockTmuxFixture(
        'omx-tmux-owner-change-',
        (logPath) => `#!/bin/sh
set -eu
printf '%s\n' "$*" >> "${logPath}"
case "\${1:-}" in
  -V) echo "tmux 3.4" ;;
  display-message)
    case "$*" in *"#{window_width}"*) echo "120" ;; *) echo "leader:0 %1" ;; esac
    ;;
  list-panes)
    case "$*" in
      *"-a -F #{pane_id}"*) printf "%%1\\t0\\t2000000001\\n%%2\\t0\\t2000000002\\n" ;;
      *"pane_current_command"*)
        if [ -f "${logPath}.worker" ]; then printf "%%1\\tnode\\t'codex'\\n%%2\\tgemini\\t'gemini'\\n"; else printf "%%1\\tnode\\t'codex'\\n"; fi
        ;;
      *) if [ -f "${logPath}.worker" ]; then printf "%%1\\n%%2\\n"; else printf "%%1\\n"; fi ;;
    esac
    ;;
  split-window) : > "${logPath}.worker"; echo "%2" ;;
  set-option)
    case "$*" in
      *"-p -t %2 @omx_team_pane_owner_id"*)
        printf '%s' 'team:foreign' > "$(dirname "${logPath}")/tmux.team-owner-state/%2"
        ;;
    esac
    ;;
  *) ;;
esac
`,
        async ({ logPath }) => {
          const fakeBinDir = join(logPath, '..');
          const geminiPath = join(fakeBinDir, 'gemini');
          await writeFile(geminiPath, '#!/bin/sh\nexit 0\n');
          await chmod(geminiPath, 0o755);
          process.env.TMUX = 'leader-session,stub,0';
          process.env.TMUX_PANE = '%1';
          process.env.OMX_TEAM_WORKER_CLI = 'gemini';

          assert.throws(
            () => createTeamSession('Owner Change', 2, cwd),
            (error: unknown) => error instanceof CreateTeamSessionPartialError
              && error.originalError instanceof Error
              && /tmux pane team owner changed: %2/.test(error.originalError.message),
          );

          const effects = await readFile(logPath, 'utf-8');
          assert.match(effects, /split-window -h -t %1/);
          assert.doesNotMatch(effects, /split-window -v|select-layout|set-window-option|resize-pane|select-pane|send-keys|set-hook|run-shell/);
        },
      );
    } finally {
      if (typeof prevTmux === 'string') process.env.TMUX = prevTmux;
      else delete process.env.TMUX;
      if (typeof prevTmuxPane === 'string') process.env.TMUX_PANE = prevTmuxPane;
      else delete process.env.TMUX_PANE;
      if (typeof prevWorkerCli === 'string') process.env.OMX_TEAM_WORKER_CLI = prevWorkerCli;
      else delete process.env.OMX_TEAM_WORKER_CLI;
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('does not reuse the Team pane owner token as the HUD logical session id', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-team-hud-session-boundary-'));
    const prevTmux = process.env.TMUX;
    const prevTmuxPane = process.env.TMUX_PANE;
    const prevSessionId = process.env.OMX_SESSION_ID;
    const prevWorkerCli = process.env.OMX_TEAM_WORKER_CLI;
    try {
      await withMockTmuxFixture(
        'omx-tmux-hud-session-boundary-',
        (logPath) => `#!/bin/sh
set -eu
printf '%s\\n' "$*" >> "${logPath}"
case "\${1:-}" in
  -V)
    echo "tmux 3.4"
    exit 0
    ;;
  display-message)
    case "$*" in
      *"#{window_width}"*)
        echo "120"
        ;;
      *)
        echo "shared:0 %1"
        ;;
    esac
    exit 0
    ;;
  list-panes)
    case "$*" in
      *"-a -F #{pane_id}"*)
        printf "%%1\t0\t2000000001\n%%2\t0\t2000002222\n%%3\t0\t2000000003\n"
        ;;
      *"-t %2 -F #{pane_pid}"*)
        echo "2000002222"
        ;;
      *"pane_current_command"*)
        if [ -f "${logPath}.worker" ]; then printf "%%1\\tnode\\t'codex'\\n%%2\\tgemini\\t'gemini'\\n"; else printf "%%1\\tnode\\t'codex'\\n"; fi
        ;;
      *)
        if [ -f "${logPath}.worker" ]; then printf "%%1\\n%%2\\n"; else printf "%%1\\n"; fi
        ;;
    esac
    exit 0
    ;;
  split-window)
    : > "${logPath}.worker"
    case "$*" in
      *" -h "*)
        echo "%2"
        ;;
      *)
        echo "%3"
        ;;
    esac
    exit 0
    ;;
  set-option|resize-pane|select-layout|set-window-option|select-pane|set-hook|run-shell)
    exit 0
    ;;
  *)
    exit 0
    ;;
esac
        `,
        async ({ logPath }) => {
          const fakeBinDir = join(logPath, '..');
          const geminiPath = join(fakeBinDir, 'gemini');
          await writeFile(geminiPath, '#!/bin/sh\nexit 0\n');
          await chmod(geminiPath, 0o755);

          process.env.TMUX = '1';
          process.env.TMUX_PANE = '%1';
          delete process.env.OMX_SESSION_ID;
          process.env.OMX_TEAM_WORKER_CLI = 'gemini';

          const session = createTeamSession('HUD Session Boundary', 1, cwd, [], undefined, {
            teamPaneOwnerId: 'team:explicit-owner-boundary',
          });
          assert.equal(session.hudPaneId, '%3');
          assert.equal(session.teamPaneOwnerId, 'team:explicit-owner-boundary');

          const tmuxLog = await readFile(logPath, 'utf-8');
          assert.match(tmuxLog, /set-option -p -t %1 @omx_team_pane_owner_id team:explicit-owner-boundary/);
          assert.match(tmuxLog, /set-option -p -t %2 @omx_team_pane_owner_id team:explicit-owner-boundary/);
          assert.match(tmuxLog, /set-option -p -t %3 @omx_team_pane_owner_id team:explicit-owner-boundary/);
          assert.match(tmuxLog, /exec env OMX_TMUX_HUD_OWNER=1 OMX_TMUX_HUD_LEADER_PANE='%1' .*hud --watch/);
          assert.doesNotMatch(tmuxLog, /OMX_SESSION_ID='team:explicit-owner-boundary'/);
        },
      );
    } finally {
      if (typeof prevTmux === 'string') process.env.TMUX = prevTmux;
      else delete process.env.TMUX;
      if (typeof prevTmuxPane === 'string') process.env.TMUX_PANE = prevTmuxPane;
      else delete process.env.TMUX_PANE;
      if (typeof prevSessionId === 'string') process.env.OMX_SESSION_ID = prevSessionId;
      else delete process.env.OMX_SESSION_ID;
      if (typeof prevWorkerCli === 'string') process.env.OMX_TEAM_WORKER_CLI = prevWorkerCli;
      else delete process.env.OMX_TEAM_WORKER_CLI;
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('rejects an unowned pane in startup topology before any window-wide mutation', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-team-owned-hud-startup-'));
    const prevTmux = process.env.TMUX;
    const prevTmuxPane = process.env.TMUX_PANE;
    const prevSessionId = process.env.OMX_SESSION_ID;
    const prevWorkerCli = process.env.OMX_TEAM_WORKER_CLI;
    try {
      await withMockTmuxFixture(
        'omx-tmux-owned-hud-startup-',
        (logPath) => `#!/bin/sh
set -eu
printf '%s\n' "$*" >> "${logPath}"
case "\${1:-}" in
  -V)
    echo "tmux 3.4"
    exit 0
    ;;
  display-message)
    case "$*" in
      *"#{window_width}"*)
        echo "120"
        ;;
      *)
        echo "shared:0 %1"
        ;;
    esac
    exit 0
    ;;
  list-panes)
    case "$*" in
      *"-a -F #{pane_id}"*)
        printf "%%1\t0\t2000000001\n%%3\t0\t2000000003\n%%4\t0\t2000000004\n%%7\t0\t2000000007\n%%8\t0\t2000000008\n"
        if [ ! -f "${logPath}.killed-%2" ]; then printf "%%2\t0\t2000000002\n"; fi
        ;;
      *"pane_current_command"*)
        printf "%%1\\tnode\\t'codex'\\n"
        printf "%%7\\tnode\\t'codex neighbor'\\n"
        printf "%%2\\tnode\\texec env OMX_SESSION_ID='leader-session-a' OMX_TMUX_HUD_OWNER=1 OMX_TMUX_HUD_LEADER_PANE='%%1' node /tmp/bin/omx.js hud --watch\\n"
        printf "%%8\\tnode\\texec env OMX_SESSION_ID='neighbor-session' OMX_TMUX_HUD_OWNER=1 OMX_TMUX_HUD_LEADER_PANE='%%7' node /tmp/bin/omx.js hud --watch\\n"
        ;;
      *)
        printf "%%1\\n%%7\\n%%2\\n%%8\\n"
        ;;
    esac
    exit 0
    ;;
  split-window)
    case "$*" in
      *" -h "*)
        echo "%3"
        ;;
      *)
        echo "%4"
        ;;
    esac
    exit 0
    ;;
  kill-pane)
    : > "${logPath}.killed-$3"
    exit 0
    ;;
  set-option|resize-pane|select-layout|set-window-option|select-pane|set-hook|run-shell|send-keys)
    exit 0
    ;;
  *)
    exit 0
    ;;
esac
        `,
        async ({ logPath }) => {
          const fakeBinDir = join(logPath, '..');
          const geminiPath = join(fakeBinDir, 'gemini');
          await writeFile(geminiPath, '#!/bin/sh\nexit 0\n');
          await chmod(geminiPath, 0o755);

          process.env.TMUX = 'shared-session,stub,0';
          process.env.TMUX_PANE = '%1';
          process.env.OMX_SESSION_ID = 'leader-session-a';
          process.env.OMX_TEAM_WORKER_CLI = 'gemini';

          assert.throws(
            () => createTeamSession('Owned HUD Startup', 1, cwd),
            (error: unknown) => {
              assert.ok(error instanceof Error);
              assert.match(error.message, /tmux window topology changed before layout mutation/);
              assert.match(error.message, /target=shared:0/);
              assert.match(error.message, /expected=\[%1,%2\]/);
              assert.match(error.message, /actual=\[%1,%2,%7,%8\]/);
              assert.match(error.message, /unexpected=\[%7,%8\]/);
              assert.match(error.message, /missing=\[\]/);
              assert.match(error.message, /isolated tmux window with no host-owned foreign panes/);
              assert.match(error.message, /open a new tmux window.*retry `omx team`/i);
              return true;
            },
          );

          const tmuxLog = await readFile(logPath, 'utf-8');
          assert.doesNotMatch(tmuxLog, /set-option|kill-pane|split-window|resize-pane|select-layout|set-window-option|select-pane|send-keys/);
        },
      );
    } finally {
      if (typeof prevTmux === 'string') process.env.TMUX = prevTmux;
      else delete process.env.TMUX;
      if (typeof prevTmuxPane === 'string') process.env.TMUX_PANE = prevTmuxPane;
      else delete process.env.TMUX_PANE;
      if (typeof prevSessionId === 'string') process.env.OMX_SESSION_ID = prevSessionId;
      else delete process.env.OMX_SESSION_ID;
      if (typeof prevWorkerCli === 'string') process.env.OMX_TEAM_WORKER_CLI = prevWorkerCli;
      else delete process.env.OMX_TEAM_WORKER_CLI;
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('preserves rollback debt when a successfully tagged pane owner changes before cleanup', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-team-partial-rollback-proof-'));
    const previousTmux = process.env.TMUX;
    const previousTmuxPane = process.env.TMUX_PANE;
    const previousWorkerCli = process.env.OMX_TEAM_WORKER_CLI;
    try {
      await withMockTmuxFixture(
        'omx-tmux-partial-rollback-proof-',
        (logPath) => `#!/bin/sh
set -eu
printf '%s\\n' "$*" >> "${logPath}"
case "$1" in
  -V)
    echo "tmux 3.4"
    exit 0
    ;;
  display-message)
    case "$*" in
      *"#{window_width}"*) echo "120" ;;
      *) echo "leader:0 %1" ;;
    esac
    exit 0
    ;;
  list-panes)
    case "$*" in
      *"-a -F #{pane_id}"*)
        printf "%%1\t0\t2000000001\n%%2\t0\t2000000002\n"
        ;;
      *"pane_current_command"*)
        if [ -f "${logPath}.worker" ]; then printf "%%1\\tnode\\t'codex'\\n%%2\\tgemini\\t'gemini'\\n"; else printf "%%1\\tnode\\t'codex'\\n"; fi
        ;;
      *)
        if [ -f "${logPath}.worker" ]; then printf "%%1\\n%%2\\n"; else printf "%%1\\n"; fi
        ;;
    esac
    exit 0
    ;;
  show-option)
    echo "team:partial-rollback-proof"
    exit 0
    ;;
  split-window)
    : > "${logPath}.worker"
    is_horizontal=0
    for arg in "$@"; do
      if [ "$arg" = "-h" ]; then is_horizontal=1; fi
    done
    if [ "$is_horizontal" = "1" ]; then
      echo "%2"
    else
      printf '%s' 'team:foreign' > "$(dirname "${logPath}")/tmux.team-owner-state/%2"
      echo "second worker rejected" >&2
      exit 1
    fi
    ;;
  set-option|select-layout|set-window-option|select-pane|set-hook|run-shell|kill-pane)
    exit 0
    ;;
  *)
    exit 0
    ;;
esac
`,
        async ({ logPath }) => {
          const fakeBinDir = join(logPath, '..');
          const geminiPath = join(fakeBinDir, 'gemini');
          await writeFile(geminiPath, '#!/bin/sh\nexit 0\n');
          await chmod(geminiPath, 0o755);

          process.env.TMUX = 'leader-session,stub,0';
          process.env.TMUX_PANE = '%1';
          process.env.OMX_TEAM_WORKER_CLI = 'gemini';

          assert.throws(
            () => createTeamSession('Partial Rollback Proof', 2, cwd),
            (error: unknown) => {
              assert.ok(error instanceof Error);
              assert.equal(error.name, 'CreateTeamSessionPartialError');
              const partial = error as unknown as {
                partialSession: { name: string; workerCount: number; workerPaneIds: string[] };
                proofUnavailable: Array<{ paneId: string; reason: string }>;
                cleanupErrors: string[];
              };
              assert.equal(partial.partialSession.name, 'leader:0');
              assert.equal(partial.partialSession.workerCount, 2);

              assert.deepEqual(partial.partialSession.workerPaneIds, ['%2']);
              assert.ok(partial.proofUnavailable.length > 0 || partial.cleanupErrors.length > 0);
              return true;
            },
          );

          const tmuxLog = await readFile(logPath, 'utf-8');
          assert.match(tmuxLog, /list-panes -a -F #\{pane_id\}\t#\{pane_dead\}\t#\{pane_pid\}/);
          assert.doesNotMatch(tmuxLog, /kill-pane -t %2/);
        },
      );
    } finally {
      if (typeof previousTmux === 'string') process.env.TMUX = previousTmux;
      else delete process.env.TMUX;
      if (typeof previousTmuxPane === 'string') process.env.TMUX_PANE = previousTmuxPane;
      else delete process.env.TMUX_PANE;
      if (typeof previousWorkerCli === 'string') process.env.OMX_TEAM_WORKER_CLI = previousWorkerCli;
      else delete process.env.OMX_TEAM_WORKER_CLI;
      await rm(cwd, { recursive: true, force: true });
    }
  });

  for (const firstProofFailure of ['malformed', 'unavailable'] as const) {
    it(`preserves unproven split pane debt when its first proof is ${firstProofFailure}`, async () => {
      const cwd = await mkdtemp(join(tmpdir(), `omx-team-first-split-${firstProofFailure}-`));
      const previousTmux = process.env.TMUX;
      const previousTmuxPane = process.env.TMUX_PANE;
      const previousWorkerCli = process.env.OMX_TEAM_WORKER_CLI;
      try {
        await withMockTmuxFixture(
          `omx-tmux-first-split-${firstProofFailure}-`,
          (logPath) => `#!/bin/sh
set -eu
printf '%s\\n' "$*" >> "${logPath}"
case "$1" in
  -V)
    echo "tmux 3.4"
    ;;
  display-message)
    case "$*" in
      *"#{window_width}"*) echo "120" ;;
      *) echo "leader:0 %1" ;;
    esac
    ;;
  list-panes)
    case "$*" in
      *"-a -F #{pane_id}"*)
        if [ -f "${logPath}.worker-created" ]; then
          ${firstProofFailure === 'malformed'
            ? "printf 'not-a-pane-snapshot\\n'"
            : "echo 'topology unavailable' >&2; exit 1"}
        else
          printf "%%1\\t0\\t2000000001\\n"
        fi
        ;;
      *"pane_current_command"*) printf "%%1\\tnode\\t'codex'\\n" ;;
      *) printf "%%1\\n" ;;
    esac
    ;;
  show-option)
    echo "team:first-split-proof"
    ;;
  split-window)
    : > "${logPath}.worker-created"
    echo "%2"
    ;;
  set-option|select-layout|set-window-option|select-pane|set-hook|run-shell|kill-pane|send-keys|resize-pane)
    exit 0
    ;;
  *)
    exit 0
    ;;
esac
`,
          async ({ logPath }) => {
            const fakeBinDir = join(logPath, '..');
            const geminiPath = join(fakeBinDir, 'gemini');
            await writeFile(geminiPath, '#!/bin/sh\nexit 0\n');
            await chmod(geminiPath, 0o755);
            process.env.TMUX = 'leader-session,stub,0';
            process.env.TMUX_PANE = '%1';
            process.env.OMX_TEAM_WORKER_CLI = 'gemini';

            assert.throws(
              () => createTeamSession('First Split Proof', 1, cwd, [], undefined, {
                teamPaneOwnerId: 'team:first-split-proof',
              }),
              (error: unknown) => {
                assert.ok(error instanceof CreateTeamSessionPartialError);
                assert.deepEqual(error.partialSession.workerPaneIds, ['%2']);
                assert.deepEqual(error.partialSession.workerPaneIdsByIndex, ['%2']);
                assert.deepEqual(error.partialSession.workerPanePidsByIndex, [null]);
                assert.ok(error.proofUnavailable.length > 0);
                return true;
              },
            );

            const tmuxLog = await readFile(logPath, 'utf-8');
            assert.match(tmuxLog, /split-window .* -t %1 .* -P -F #\{pane_id\}/);
            assert.doesNotMatch(
              tmuxLog,
              /(?:kill-pane|send-keys|resize-pane|select-pane|set-option) .* -t %2/,
              tmuxLog,
            );
          },
        );
      } finally {
        if (typeof previousTmux === 'string') process.env.TMUX = previousTmux;
        else delete process.env.TMUX;
        if (typeof previousTmuxPane === 'string') process.env.TMUX_PANE = previousTmuxPane;
        else delete process.env.TMUX_PANE;
        if (typeof previousWorkerCli === 'string') process.env.OMX_TEAM_WORKER_CLI = previousWorkerCli;
        else delete process.env.OMX_TEAM_WORKER_CLI;
        await rm(cwd, { recursive: true, force: true });
      }
    });
  }

  it('does not report partial session metadata when proof loss occurs before a worker pane exists', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-team-no-resource-proof-'));
    const previousTmux = process.env.TMUX;
    const previousTmuxPane = process.env.TMUX_PANE;
    const previousWorkerCli = process.env.OMX_TEAM_WORKER_CLI;
    const previousEntryPath = process.env[OMX_ENTRY_PATH_ENV];
    const previousArgv = process.argv;
    try {
      await withMockTmuxFixture(
        'omx-tmux-no-resource-proof-',
        (logPath) => `#!/bin/sh
set -eu
printf '%s\\n' "$*" >> "${logPath}"
case "$1" in
  -V)
    echo "tmux 3.4"
    exit 0
    ;;
  display-message)
    case "$*" in
      *"#{window_width}"*) echo "120" ;;
      *) echo "leader:0 %1" ;;
    esac
    exit 0
    ;;
  list-panes)
    case "$*" in
      *"-a -F #{pane_id}"*)
        proof_count=0
        if [ -f "${logPath}.proof-count" ]; then proof_count=$(cat "${logPath}.proof-count"); fi
        proof_count=$((proof_count + 1))
        printf '%s' "$proof_count" > "${logPath}.proof-count"
        if [ "$proof_count" -le 4 ]; then printf "%%1\t0\t2000000001\n"; else printf 'not-a-pane-snapshot\n'; fi
        ;;
      *"pane_current_command"*) printf '%s\n' "%1\tnode\tcodex" ;;
      *) printf "%%1\n" ;;
    esac
    exit 0
    ;;
  set-option)
    exit 0
    ;;
  *)
    exit 0
    ;;
esac
`,
        async ({ logPath }) => {
          const codexStubPath = join(dirname(logPath), 'codex');
          await writeFile(codexStubPath, '#!/bin/sh\nexit 0\n');
          await chmod(codexStubPath, 0o755);
          process.env.TMUX = 'leader-session,stub,0';
          process.env.TMUX_PANE = '%1';
          process.env.OMX_TEAM_WORKER_CLI = 'codex';
          process.env[OMX_ENTRY_PATH_ENV] = join(cwd, 'omx.js');
          process.argv = [previousArgv[0] || 'node', join(cwd, 'omx.js')];

          let caught: unknown;
          try {
            createTeamSession('No Resource Proof Loss', 1, cwd);
          } catch (error) {
            caught = error;
          }
          const tmuxLog = await readFile(logPath, 'utf-8');
          assert.equal((caught as Error).message, 'exact_pane_proof_unavailable:%1:malformed_snapshot', tmuxLog);

          assert.ok(!(caught instanceof CreateTeamSessionPartialError));
          assert.match(tmuxLog, /list-panes -a -F #\{pane_id\}\t#\{pane_dead\}\t#\{pane_pid\}/);
          assert.doesNotMatch(tmuxLog, /split-window|resize-pane|select-pane|send-keys/);
        },
      );
    } finally {
      if (typeof previousTmux === 'string') process.env.TMUX = previousTmux;
      else delete process.env.TMUX;
      if (typeof previousTmuxPane === 'string') process.env.TMUX_PANE = previousTmuxPane;
      else delete process.env.TMUX_PANE;
      if (typeof previousWorkerCli === 'string') process.env.OMX_TEAM_WORKER_CLI = previousWorkerCli;
      else delete process.env.OMX_TEAM_WORKER_CLI;
      if (typeof previousEntryPath === 'string') process.env[OMX_ENTRY_PATH_ENV] = previousEntryPath;
      else delete process.env[OMX_ENTRY_PATH_ENV];
      process.argv = previousArgv;
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('rejects duplicate pane IDs in successful create topology before mutation', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-team-duplicate-topology-'));
    const previousTmux = process.env.TMUX;
    const previousTmuxPane = process.env.TMUX_PANE;
    const previousWorkerCli = process.env.OMX_TEAM_WORKER_CLI;
    try {
      await withMockTmuxFixture(
        'omx-tmux-duplicate-topology-',
        (logPath) => `#!/bin/sh
set -eu
printf '%s\\n' "$*" >> "${logPath}"
case "$1" in
  -V) echo "tmux 3.4" ;;
  display-message) echo "leader:0 %1" ;;
  list-panes)
    case "$*" in
      *"pane_current_command"*) printf '%%1\\tnode\\tcodex\\n%%1\\tnode\\tcodex\\n' ;;
      *) printf '%%1\\n' ;;
    esac
    ;;
  *) exit 0 ;;
esac
`,
        async ({ logPath }) => {
          const geminiPath = join(dirname(logPath), 'gemini');
          await writeFile(geminiPath, '#!/bin/sh\nexit 0\n');
          await chmod(geminiPath, 0o755);
          process.env.TMUX = 'leader-session,stub,0';
          process.env.TMUX_PANE = '%1';
          process.env.OMX_TEAM_WORKER_CLI = 'gemini';

          assert.throws(
            () => createTeamSession('Duplicate topology', 1, cwd),
            /failed to read tmux pane topology: malformed pane topology/,
          );
          const tmuxLog = await readFile(logPath, 'utf-8');
          assert.doesNotMatch(tmuxLog, /set-option|split-window|resize-pane|select-pane|send-keys/);
        },
      );
    } finally {
      if (typeof previousTmux === 'string') process.env.TMUX = previousTmux;
      else delete process.env.TMUX;
      if (typeof previousTmuxPane === 'string') process.env.TMUX_PANE = previousTmuxPane;
      else delete process.env.TMUX_PANE;
      if (typeof previousWorkerCli === 'string') process.env.OMX_TEAM_WORKER_CLI = previousWorkerCli;
      else delete process.env.OMX_TEAM_WORKER_CLI;
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('guards duplicate standalone HUD removal with a fresh global pane proof', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-duplicate-hud-global-proof-'));
    try {
      await withMockTmuxFixture(
        'omx-tmux-duplicate-hud-global-proof-',
        (logPath) => {
          const proofStatePath = `${logPath}.proof-state`;
          return `#!/bin/sh
set -eu
printf '%s\\n' "$*" >> "${logPath}"
case "$1" in
  list-panes)
    case "$*" in
      *"-a -F #{pane_id}"*)
        proof_count=0
        if [ -f "${proofStatePath}" ]; then proof_count=$(cat "${proofStatePath}"); fi
        proof_count=$((proof_count + 1))
        printf '%s' "$proof_count" > "${proofStatePath}"
        if [ "$proof_count" -eq 15 ]; then
          printf 'not-a-pane-snapshot\n'
        else
          printf "%%11\t0\t2000000011\n%%44\t0\t2000000044\n"
          if [ ! -f "${logPath}.killed-%45" ]; then printf "%%45\t0\t2000000045\n"; fi
        fi
        ;;
      *)
        printf "%%11\\tzsh\\tzsh\\n"
        printf "%%44\\tnode\\texec env OMX_TMUX_HUD_OWNER=1 OMX_TMUX_HUD_LEADER_PANE='%%11' /node /omx.js hud --watch\\n"
        printf "%%45\\tnode\\texec env OMX_TMUX_HUD_OWNER=1 OMX_TMUX_HUD_LEADER_PANE='%%11' /node /omx.js hud --watch\\n"
        ;;
    esac
    exit 0
    ;;
  kill-pane)
    : > "${logPath}.killed-$3"
    exit 0
    ;;
  run-shell|select-pane|resize-pane)
    exit 0
    ;;
  *)
    exit 0
    ;;
esac
`;
        },
        async ({ logPath }) => {
          assert.equal(restoreStandaloneHudPane('%11', cwd), '%44');
          assert.throws(
            () => restoreStandaloneHudPane('%11', cwd),
            /exact_pane_proof_unavailable:%45:malformed_snapshot/,
          );

          const commands = (await readFile(logPath, 'utf-8')).trim().split('\n').filter(Boolean);
          const duplicateHudKill = commands.indexOf('kill-pane -t %45');
          assert.ok(duplicateHudKill > 0);
          assert.match(commands[duplicateHudKill - 1] ?? '', /^list-panes -a -F #\{pane_id\}\t#\{pane_dead\}\t#\{pane_pid\}$/);
          assert.equal(commands.filter((command) => command === 'kill-pane -t %45').length, 1);
        },
      );
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('rejects a replaced leader PID or owner before standalone HUD topology discovery', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-standalone-hud-entry-authorization-'));
    try {
      await withMockTmuxFixture(
        'omx-tmux-standalone-hud-entry-authorization-',
        (logPath) => `#!/bin/sh
set -eu
printf '%s\\n' "$*" >> "${logPath}"
case "$1" in
  list-panes)
    if [ "$2" = "-a" ]; then
      proof_count=0
      [ -f "${logPath}.proof-count" ] && proof_count=$(cat "${logPath}.proof-count")
      proof_count=$((proof_count + 1))
      printf '%s' "$proof_count" > "${logPath}.proof-count"
      if [ "$proof_count" -eq 1 ]; then printf '%%11\\t0\\t2000000011\\n'; else printf '%%11\\t0\\t2000000099\\n'; fi
    else
      printf '%%11\\tzsh\\tzsh\\n%%44\\tnode\\texec env OMX_TMUX_HUD_OWNER=1 OMX_TMUX_HUD_LEADER_PANE=%%11 node /omx.js hud --watch\\n'
    fi
    ;;
  split-window) printf '%%45\\n' ;;
  *) exit 0 ;;
esac
`,
        async ({ logPath }) => {
          let ownerAuthorizationChecks = 0;
          assert.throws(
            () => restoreStandaloneHudPane('%11', cwd, {
              expectedLeaderPanePid: 2000000011,
              assertLeaderPaneAuthorization: () => {
                ownerAuthorizationChecks += 1;
                throw new Error('leader owner changed');
              },
            }),
            /leader owner changed/,
          );
          assert.equal(ownerAuthorizationChecks, 1);
          const commands = await readFile(logPath, 'utf-8');
          assert.doesNotMatch(commands, /list-panes -t %11|kill-pane|split-window|resize-pane|select-pane/);
        },
      );
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('fails closed before standalone HUD effects when leader topology query fails', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-standalone-hud-topology-query-failure-'));
    try {
      await withMockTmuxFixture(
        'omx-tmux-standalone-hud-topology-query-failure-',
        (logPath) => `#!/bin/sh
set -eu
printf '%s\\n' "$*" >> "${logPath}"
case "$1" in
  list-panes)
    if [ "$2" = "-a" ]; then
      printf '%%11\\t0\\t2000000011\\n'
      exit 0
    fi
    printf 'leader topology unavailable\\n' >&2
    exit 1
    ;;
  kill-pane|split-window|resize-pane|select-pane)
    exit 99
    ;;
  *) exit 0 ;;
esac
`,
        async ({ logPath }) => {
          assert.throws(
            () => restoreStandaloneHudPane('%11', cwd),
            /failed to read tmux pane topology: leader topology unavailable/,
          );
          const commands = await readFile(logPath, 'utf-8');
          assert.doesNotMatch(commands, /kill-pane|split-window|resize-pane|select-pane/);
        },
      );
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('fails closed before standalone HUD effects when leader topology is malformed', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-standalone-hud-topology-malformed-'));
    try {
      await withMockTmuxFixture(
        'omx-tmux-standalone-hud-topology-malformed-',
        (logPath) => `#!/bin/sh
set -eu
printf '%s\\n' "$*" >> "${logPath}"
case "$1" in
  list-panes)
    if [ "$2" = "-a" ]; then
      printf '%%11\\t0\\t2000000011\\n'
    else
      printf '%%11\\tzsh\\n'
    fi
    exit 0
    ;;
  kill-pane|split-window|resize-pane|select-pane)
    exit 99
    ;;
  *) exit 0 ;;
esac
`,
        async ({ logPath }) => {
          assert.throws(
            () => restoreStandaloneHudPane('%11', cwd),
            /failed to read tmux pane topology: malformed pane topology/,
          );
          const commands = await readFile(logPath, 'utf-8');
          assert.doesNotMatch(commands, /kill-pane|split-window|resize-pane|select-pane/);
        },
      );
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
  it('fails closed before a standalone HUD split when the adjacent leader proof is unavailable', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-standalone-hud-proof-loss-'));
    try {
      await withMockTmuxFixture(
        'omx-tmux-standalone-hud-proof-loss-',
        (logPath) => `#!/bin/sh
set -eu
printf '%s\\n' "$*" >> "${logPath}"
case "$1" in
  list-panes)
    if [ "$2" = "-a" ]; then
      count=0
      if [ -f "${logPath}.proof-count" ]; then count=$(cat "${logPath}.proof-count"); fi
      count=$((count + 1))
      printf '%s' "$count" > "${logPath}.proof-count"
      if [ "$count" -eq 1 ]; then printf '%%11\\t0\\t2000000011\\n'; else printf 'not-a-pane-snapshot\\n'; fi
    fi
    exit 0
    ;;
  split-window) echo '%44' ;;
  *) exit 0 ;;
esac
`,
        async ({ logPath }) => {
          assert.throws(
            () => restoreStandaloneHudPane('%11', cwd),
            /exact_pane_proof_unavailable:%11:malformed_snapshot/,
          );
          const commands = (await readFile(logPath, 'utf-8')).trim().split('\n').filter(Boolean);
          assert.doesNotMatch(commands.join('\n'), /split-window|resize-pane|select-pane/);
        },
      );
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('does not adopt a leader PID replacement before standalone HUD topology discovery', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-standalone-hud-leader-pid-reuse-'));
    try {
      await withMockTmuxFixture(
        'omx-tmux-standalone-hud-leader-pid-reuse-',
        (logPath) => `#!/bin/sh
set -eu
printf '%s\\n' "$*" >> "${logPath}"
case "$1" in
  list-panes)
    if [ "$2" = "-a" ]; then
      case "$*" in
        *"#{pane_pid}"*)
          count=0
          [ -f "${logPath}.proof-count" ] && count=$(cat "${logPath}.proof-count")
          count=$((count + 1))
          printf '%s' "$count" > "${logPath}.proof-count"
          if [ "$count" -eq 1 ]; then printf '%%11\\t0\\t2000000011\\n'; else printf '%%11\\t0\\t2000000099\\n'; fi
          ;;
        *) printf '%%11\\tzsh\\tzsh\\n' ;;
      esac
    fi
    exit 0
    ;;
  split-window) printf '%%44\\n' ;;
  *) exit 0 ;;
esac
`,
        async ({ logPath }) => {
          assert.throws(
            () => restoreStandaloneHudPane('%11', cwd, { expectedLeaderPanePid: 2000000011 }),
            /tmux pane identity changed: %11/,
          );
          const commands = await readFile(logPath, 'utf-8');
          assert.doesNotMatch(commands, /list-panes -t %11|display-message|kill-pane|split-window|resize-pane|select-pane/);
        },
      );
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('does not resize a PID-reused existing standalone HUD on POSIX', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-standalone-existing-hud-posix-pid-reuse-'));
    try {
      await withMockTmuxFixture(
        'omx-tmux-standalone-existing-hud-posix-pid-reuse-',
        (logPath) => `#!/bin/sh
set -eu
printf '%s\\n' "$*" >> "${logPath}"
case "$1" in
  list-panes)
    if [ "$2" = "-a" ]; then
      count=0
      if [ -f "${logPath}.proof-count" ]; then count=$(cat "${logPath}.proof-count"); fi
      count=$((count + 1))
      printf '%s' "$count" > "${logPath}.proof-count"
      if [ "$count" -ge 4 ]; then
        printf '%%11\\t0\\t2000000011\\n%%44\\t0\\t2000000099\\n'
      else
        printf '%%11\\t0\\t2000000011\\n%%44\\t0\\t2000000044\\n'
      fi
    else
      printf '%%11\\tzsh\\tzsh\\n%%44\\tnode\\texec env OMX_TMUX_HUD_OWNER=1 OMX_TMUX_HUD_LEADER_PANE=%%11 node /omx.js hud --watch\\n'
    fi
    ;;
  run-shell) /bin/sh -c "\${3:-$2}" ;;
  resize-pane|select-pane) exit 0 ;;
  *) exit 0 ;;
esac
`,
        async ({ logPath }) => {
          assert.equal(restoreStandaloneHudPane('%11', cwd), '%44');
          const commands = await readFile(logPath, 'utf-8');
          assert.doesNotMatch(commands, /^resize-pane/m);
          assert.match(commands, /\$3 == "2000000044"/);
        },
      );
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('does not resize a PID-reused newly created standalone HUD on POSIX', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-standalone-new-hud-posix-pid-reuse-'));
    try {
      await withMockTmuxFixture(
        'omx-tmux-standalone-new-hud-posix-pid-reuse-',
        (logPath) => `#!/bin/sh
set -eu
printf '%s\\n' "$*" >> "${logPath}"
case "$1" in
  list-panes)
    if [ "$2" = "-a" ]; then
      count=0
      if [ -f "${logPath}.proof-count" ]; then count=$(cat "${logPath}.proof-count"); fi
      count=$((count + 1))
      printf '%s' "$count" > "${logPath}.proof-count"
      if [ "$count" -ge 6 ]; then
        printf '%%11\\t0\\t2000000011\\n%%44\\t0\\t2000000099\\n'
      else
        printf '%%11\\t0\\t2000000011\\n%%44\\t0\\t2000000044\\n'
      fi
    else
      printf '%%11\\tzsh\\tzsh\\n'
    fi
    ;;
  split-window) printf '%%44\\n' ;;
  run-shell) /bin/sh -c "\${3:-$2}" ;;
  resize-pane|select-pane) exit 0 ;;
  *) exit 0 ;;
esac
`,
        async ({ logPath }) => {
          assert.equal(restoreStandaloneHudPane('%11', cwd), '%44');
          const commands = await readFile(logPath, 'utf-8');
          assert.doesNotMatch(commands, /^resize-pane/m);
          assert.match(commands, /\$3 == "2000000044"/);
        },
      );
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('rejects standalone HUD PID reuse before native resize', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-standalone-hud-pid-reuse-'));
    const originalPlatform = Object.getOwnPropertyDescriptor(process, 'platform');
    const restoreProcVersion = neutralizeWslProcVersionForNativeWindowsTest();
    const prevWsl = process.env.WSL_DISTRO_NAME;
    const prevInterop = process.env.WSL_INTEROP;
    delete process.env.WSL_DISTRO_NAME;
    delete process.env.WSL_INTEROP;
    try {
      await withMockTmuxFixture(
        'omx-tmux-standalone-hud-pid-reuse-',
        (logPath) => `#!/bin/sh
set -eu
printf '%s\\n' "$*" >> "${logPath}"
case "$1" in
  list-panes)
    if [ "$2" = "-a" ]; then
      count=0
      if [ -f "${logPath}.proof-count" ]; then count=$(cat "${logPath}.proof-count"); fi
      count=$((count + 1))
      printf '%s' "$count" > "${logPath}.proof-count"
      if [ "$count" -ge 4 ]; then
        printf '%%11\\t0\\t2000000011\\n%%44\\t0\\t2000000099\\n'
      else
        printf '%%11\\t0\\t2000000011\\n%%44\\t0\\t2000000044\\n'
      fi
    else
      printf '%%11\\tzsh\\tzsh\\n%%44\\tnode\\texec env OMX_TMUX_HUD_OWNER=1 OMX_TMUX_HUD_LEADER_PANE=%%11 node /omx.js hud --watch\\n'
    fi
    exit 0
    ;;
  resize-pane|select-pane) exit 0 ;;
  *) exit 0 ;;
esac
`,
        async ({ logPath }) => {
          Object.defineProperty(process, 'platform', { value: 'win32', configurable: true });
          assert.throws(() => restoreStandaloneHudPane('%11', cwd), /tmux pane identity changed: %44/);
          const commands = await readFile(logPath, 'utf-8');
          assert.doesNotMatch(commands, /resize-pane|select-pane/);
        },
      );
    } finally {
      restoreProcVersion();
      if (typeof prevWsl === 'string') process.env.WSL_DISTRO_NAME = prevWsl;
      else delete process.env.WSL_DISTRO_NAME;
      if (typeof prevInterop === 'string') process.env.WSL_INTEROP = prevInterop;
      else delete process.env.WSL_INTEROP;
      if (originalPlatform) Object.defineProperty(process, 'platform', originalPlatform);
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('reports failed rollback pane teardown as retryable partial-session cleanup debt', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-team-kill-failure-partial-'));
    const previousTmux = process.env.TMUX;
    const previousTmuxPane = process.env.TMUX_PANE;
    const previousWorkerCli = process.env.OMX_TEAM_WORKER_CLI;
    try {
      await withMockTmuxFixture(
        'omx-tmux-kill-failure-partial-',
        (logPath) => `#!/bin/sh
set -eu
printf '%s\\n' "$*" >> "${logPath}"
case "$1" in
  display-message) echo 'leader:0 %1' ;;
  list-panes)
    if [ "$2" = "-a" ]; then printf '%%1\\t0\\t2000000001\\n%%2\\t0\\t2000000002\\n'; else printf '%%1\\tnode\\tcodex\\n'; fi
    ;;
  split-window)
    case "$*" in *' -h '*) echo '%2' ;; *) echo 'second split rejected' >&2; exit 1 ;; esac
    ;;
  kill-pane) echo 'kill rejected' >&2; exit 1 ;;
  *) exit 0 ;;
esac
`,
        async ({ logPath }) => {
          const geminiPath = join(dirname(logPath), 'gemini');
          await writeFile(geminiPath, '#!/bin/sh\nexit 0\n');
          await chmod(geminiPath, 0o755);
          process.env.TMUX = 'leader-session,stub,0';
          process.env.TMUX_PANE = '%1';
          process.env.OMX_TEAM_WORKER_CLI = 'gemini';
          assert.throws(
            () => createTeamSession('Kill Failure Partial', 2, cwd),
            (error: unknown) => error instanceof CreateTeamSessionPartialError
              && error.partialSession.workerPaneIds.includes('%2')
              && error.cleanupErrors.some((message) => message.includes('failed to kill tmux pane %2')),
          );
        },
      );
    } finally {
      if (typeof previousTmux === 'string') process.env.TMUX = previousTmux;
      else delete process.env.TMUX;
      if (typeof previousTmuxPane === 'string') process.env.TMUX_PANE = previousTmuxPane;
      else delete process.env.TMUX_PANE;
      if (typeof previousWorkerCli === 'string') process.env.OMX_TEAM_WORKER_CLI = previousWorkerCli;
      else delete process.env.OMX_TEAM_WORKER_CLI;
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('uses tmux 3.2a-compatible client-resized hook registration for team HUD resize', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-team-resize-hook-fallback-'));
    const prevTmux = process.env.TMUX;
    const prevTmuxPane = process.env.TMUX_PANE;
    const prevWorkerCli = process.env.OMX_TEAM_WORKER_CLI;
    const prevWarn = console.warn;
    const warnings: string[] = [];

    try {
      await withMockTmuxFixture(
        'omx-tmux-resize-hook-fallback-',
        (logPath) => `#!/bin/sh
set -eu
printf '%s\n' "$*" >> "${logPath}"
case "\${1:-}" in
  -V)
    echo "tmux 3.2a"
    exit 0
    ;;
  display-message)
    case "$*" in
      *"#{window_width}"*)
        echo "120"
        ;;
      *)
        echo "leader:0 %1"
        ;;
    esac
    exit 0
    ;;
  list-panes)
    case "$*" in
      *"-a -F #{pane_id}"*)
        printf "%%1\t0\t2000000001\n%%2\t0\t2000000002\n%%3\t0\t2000000003\n"
        ;;
      *"pane_current_command"*)
        if [ -f "${logPath}.worker" ]; then printf "%%1\\tnode\\t'codex'\\n%%2\\tgemini\\t'gemini'\\n"; else printf "%%1\\tnode\\t'codex'\\n"; fi
        ;;
      *)
        if [ -f "${logPath}.worker" ]; then printf "%%1\\n%%2\\n"; else printf "%%1\\n"; fi
        ;;
    esac
    exit 0
    ;;
  split-window)
    : > "${logPath}.worker"
    case "$*" in
      *" -h "*)
        echo "%2"
        ;;
      *)
        echo "%3"
        ;;
    esac
    exit 0
    ;;
  set-hook)
    case "$*" in
      *"window-resized["*)
        echo "invalid option: window-resized[]" >&2
        exit 1
        ;;
      *" -w "*)
        echo "invalid option: -w" >&2
        exit 1
        ;;
      *)
        exit 0
        ;;
    esac
    ;;
  set-option|resize-pane|select-layout|set-window-option|select-pane|run-shell)
    exit 0
    ;;
  *)
    exit 0
    ;;
esac
`,
        async ({ logPath }) => {
          const fakeBinDir = join(logPath, '..');
          const geminiPath = join(fakeBinDir, 'gemini');
          await writeFile(geminiPath, '#!/bin/sh\nexit 0\n');
          await chmod(geminiPath, 0o755);

          process.env.TMUX = 'leader-session,stub,0';
          process.env.TMUX_PANE = '%1';
          process.env.OMX_TEAM_WORKER_CLI = 'gemini';
          console.warn = (...args: unknown[]) => { warnings.push(args.map(String).join(' ')); };

          const session = createTeamSession('Resize Hook Fallback', 1, cwd);
          assert.equal(session.hudPaneId, '%3');
          assert.ok(session.resizeHookName);
          assert.equal(session.resizeHookTarget, 'leader:0');
          assert.equal(warnings.join('\n'), '');

          const tmuxLog = await readFile(logPath, 'utf-8');
          assert.match(tmuxLog, /set-hook -t leader:0 client-resized\[\d+\]/);
          assert.doesNotMatch(tmuxLog, /window-resized\[/);
          assert.doesNotMatch(tmuxLog, /set-hook -w /);
          assert.match(tmuxLog, /set-hook -t leader:0 client-attached\[\d+\]/);
          assert.match(tmuxLog, new RegExp(`run-shell -b sleep ${HUD_RESIZE_RECONCILE_DELAY_SECONDS}; .*resize-pane -t %3 -y ${HUD_TMUX_TEAM_HEIGHT_LINES}`));
          assert.match(tmuxLog, new RegExp(`run-shell .*resize-pane -t %3 -y ${HUD_TMUX_TEAM_HEIGHT_LINES}`));
          assert.doesNotMatch(tmuxLog, /kill-pane -t %2/);
          assert.doesNotMatch(tmuxLog, /kill-pane -t %3/);
        },
      );
    } finally {
      console.warn = prevWarn;
      if (typeof prevTmux === 'string') process.env.TMUX = prevTmux;
      else delete process.env.TMUX;
      if (typeof prevTmuxPane === 'string') process.env.TMUX_PANE = prevTmuxPane;
      else delete process.env.TMUX_PANE;
      if (typeof prevWorkerCli === 'string') process.env.OMX_TEAM_WORKER_CLI = prevWorkerCli;
      else delete process.env.OMX_TEAM_WORKER_CLI;
      await rm(cwd, { recursive: true, force: true });
    }
  });
  it('unregisters only the successfully registered HUD hook after partial hook registration failure', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-team-partial-hook-registration-'));
    const previousTmux = process.env.TMUX;
    const previousTmuxPane = process.env.TMUX_PANE;
    const previousWorkerCli = process.env.OMX_TEAM_WORKER_CLI;
    const previousWarn = console.warn;
    try {
      await withMockTmuxFixture(
        'omx-tmux-partial-hook-registration-',
        (logPath) => `#!/bin/sh
set -eu
registration_failed_file="${logPath}.registration-failed"
printf '%s\\n' "$*" >> "${logPath}"
case "\${1:-}" in
  -V)
    echo 'tmux 3.4'
    ;;
  display-message)
    case "$*" in
      *'#{window_width}'*) echo '120' ;;
      *) echo 'leader:0 %1' ;;
    esac
    ;;
  list-panes)
    case "$*" in
      *'pane_current_command'*)
        if [ -f "${logPath}.hud" ]; then
          printf "%%1\\tnode\\t'codex'\\n%%2\\tgemini\\t'gemini'\\n%%3\\tnode\\t'hud --watch'\\n"
        elif [ -f "${logPath}.worker" ]; then
          printf "%%1\\tnode\\t'codex'\\n%%2\\tgemini\\t'gemini'\\n"
        else
          printf "%%1\\tnode\\t'codex'\\n"
        fi
        ;;
      *'-a -F #{pane_id}'*)
        if [ -f "$registration_failed_file" ]; then
          printf 'malformed snapshot\n'
        else
          printf '%%1\t0\t2000000001\n%%2\t0\t2000000002\n%%3\t0\t2000000003\n'
        fi
        ;;
      *) if [ -f "${logPath}.hud" ]; then printf '%%1\n%%2\n%%3\n'; elif [ -f "${logPath}.worker" ]; then printf '%%1\n%%2\n'; else printf '%%1\n'; fi ;;
    esac
    ;;
  split-window)
    case "$*" in
      *' -h '*) : > "${logPath}.worker"; echo '%2' ;;
      *) : > "${logPath}.hud"; echo '%3' ;;
    esac
    ;;
  set-hook)
    case "$*" in
      *'client-attached['*) : > "$registration_failed_file"; echo 'client-attached hook registration failed' >&2; exit 1 ;;
    esac
    ;;
esac
`,
        async ({ logPath }) => {
          const geminiPath = join(dirname(logPath), 'gemini');
          await writeFile(geminiPath, '#!/bin/sh\nexit 0\n');
          await chmod(geminiPath, 0o755);
          process.env.TMUX = 'leader-session,stub,0';
          process.env.TMUX_PANE = '%1';
          process.env.OMX_TEAM_WORKER_CLI = 'gemini';
          console.warn = () => {};

          let caught: unknown;
          try {
            createTeamSession('Partial hook registration', 1, cwd);
          } catch (error) {
            caught = error;
          }
          assert.ok(caught instanceof CreateTeamSessionPartialError);
          assert.equal(caught.partialSession.hudPaneId, '%3');
          assert.equal(caught.partialSession.hudPanePid, 2000000003);
          assert.ok(caught.partialSession.resizeHookName);
          const commands = (await readFile(logPath, 'utf-8')).trim().split('\n').filter(Boolean);
          const registeredResize = commands.filter((command) => command.startsWith('set-hook ') && command.includes('client-resized[') && !command.startsWith('set-hook -u '));
          const registeredAttached = commands.filter((command) => command.startsWith('set-hook ') && command.includes('client-attached[') && !command.startsWith('set-hook -u '));
          const unregisteredResize = commands.filter((command) => command.startsWith('set-hook -u ') && command.includes('client-resized['));
          const unregisteredAttached = commands.filter((command) => command.startsWith('set-hook -u ') && command.includes('client-attached['));
          assert.equal(registeredResize.length, 1);
          assert.equal(registeredAttached.length, 1);
          assert.equal(unregisteredResize.length, 0);
          assert.equal(unregisteredAttached.length, 0);
        },
      );
    } finally {
      console.warn = previousWarn;
      if (typeof previousTmux === 'string') process.env.TMUX = previousTmux;
      else delete process.env.TMUX;
      if (typeof previousTmuxPane === 'string') process.env.TMUX_PANE = previousTmuxPane;
      else delete process.env.TMUX_PANE;
      if (typeof previousWorkerCli === 'string') process.env.OMX_TEAM_WORKER_CLI = previousWorkerCli;
      else delete process.env.OMX_TEAM_WORKER_CLI;
      await rm(cwd, { recursive: true, force: true });
    }
  });


  it('degrades HUD run-shell resize failures to warnings during team startup', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-team-runshell-fallback-'));
    const prevTmux = process.env.TMUX;
    const prevTmuxPane = process.env.TMUX_PANE;
    const prevWorkerCli = process.env.OMX_TEAM_WORKER_CLI;
    const prevWarn = console.warn;
    const warnings: string[] = [];
    try {
      await withMockTmuxFixture(
        'omx-tmux-runshell-fallback-',
        (logPath) => `#!/bin/sh
set -eu
printf '%s\n' "$*" >> "${logPath}"
case "\${1:-}" in
  -V)
    echo "tmux 3.4"
    exit 0
    ;;
  display-message)
    case "$*" in
      *"#{window_width}"*) echo "120" ;;
      *) echo "leader:0 %1" ;;
    esac
    exit 0
    ;;
  list-panes)
    case "$*" in
      *"-a -F #{pane_id}"*)
        printf "%%1\t0\t2000000001\n%%2\t0\t2000000002\n%%3\t0\t2000000003\n"
        ;;
      *"pane_current_command"*) if [ -f "${logPath}.worker" ]; then printf "%%1\\tnode\\t'codex'\\n%%2\\tgemini\\t'gemini'\\n"; else printf "%%1\\tnode\\t'codex'\\n"; fi ;;
      *) if [ -f "${logPath}.worker" ]; then printf "%%1\\n%%2\\n"; else printf "%%1\\n"; fi ;;
    esac
    exit 0
    ;;
  split-window)
    : > "${logPath}.worker"
    case "$*" in
      *" -h "*) echo "%2" ;;
      *) echo "%3" ;;
    esac
    exit 0
    ;;
  run-shell)
    echo "Unsupported tmux compatibility command: run-shell" >&2
    exit 1
    ;;
  set-option|resize-pane|select-layout|set-window-option|select-pane|set-hook|send-keys)
    exit 0
    ;;
  *)
    exit 0
    ;;
esac
`,
        async ({ logPath }) => {
          const fakeBinDir = join(logPath, '..');
          const geminiPath = join(fakeBinDir, 'gemini');
          await writeFile(geminiPath, '#!/bin/sh\nexit 0\n');
          await chmod(geminiPath, 0o755);

          process.env.TMUX = 'leader-session,stub,0';
          process.env.TMUX_PANE = '%1';
          process.env.OMX_TEAM_WORKER_CLI = 'gemini';
          console.warn = (...args: unknown[]) => { warnings.push(args.map(String).join(' ')); };

          const session = createTeamSession('Run Shell Fallback', 1, cwd);
          assert.equal(session.hudPaneId, '%3');
          assert.match(warnings.join('\n'), /HUD resize/);
          assert.match(warnings.join('\n'), /Unsupported tmux compatibility command: run-shell/);
          const tmuxLog = await readFile(logPath, 'utf-8');
          assert.match(tmuxLog, /run-shell -b sleep/);
          assert.doesNotMatch(tmuxLog, /kill-pane -t %2/);
          assert.doesNotMatch(tmuxLog, /kill-pane -t %3/);
        },
      );
    } finally {
      console.warn = prevWarn;
      if (typeof prevTmux === 'string') process.env.TMUX = prevTmux;
      else delete process.env.TMUX;
      if (typeof prevTmuxPane === 'string') process.env.TMUX_PANE = prevTmuxPane;
      else delete process.env.TMUX_PANE;
      if (typeof prevWorkerCli === 'string') process.env.OMX_TEAM_WORKER_CLI = prevWorkerCli;
      else delete process.env.OMX_TEAM_WORKER_CLI;
      await rm(cwd, { recursive: true, force: true });
    }
  });
});

describe('native Windows HUD reconciliation', () => {
  it('allows team startup on native Windows when current tmux client is reachable without TMUX env vars', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-team-win32-no-env-'));
    const prevTmux = process.env.TMUX;
    const prevTmuxPane = process.env.TMUX_PANE;
    const prevWorkerCli = process.env.OMX_TEAM_WORKER_CLI;
    const prevMsystem = process.env.MSYSTEM;
    const prevOstype = process.env.OSTYPE;
    const prevWsl = process.env.WSL_DISTRO_NAME;
    const prevWslInterop = process.env.WSL_INTEROP;
    const origPlatform = Object.getOwnPropertyDescriptor(process, 'platform');
    const restoreProcVersion = neutralizeWslProcVersionForNativeWindowsTest();

    try {
      await withMockTmuxFixture(
        'omx-tmux-win32-no-env-',
        (logPath) => `#!/bin/sh
set -eu
printf '%s\\n' "$*" >> "${logPath}"
case "\${1:-}" in
  -V)
    echo "tmux 3.4"
    exit 0
    ;;
  display-message)
    case "$*" in
      *"#{window_width}"*)
        echo "120"
        ;;
      *)
        echo "leader:0 %1"
        ;;
    esac
    exit 0
    ;;
  list-panes)
    case "$*" in
      *"-a -F #{pane_id}"*)
        printf "%%1\\t0\\t2000000001\\n%%2\\t0\\t2000000002\\n%%3\\t0\\t2000000003\\n"
        ;;
      *"pane_current_command"*)
        if [ -f "${logPath}.hud" ]; then printf "%%1\\tnode\\t'codex'\\n%%2\\tgemini\\t'gemini'\\n%%3\\tnode\\t'node omx hud --watch'\\n"; elif [ -f "${logPath}.worker" ]; then printf "%%1\\tnode\\t'codex'\\n%%2\\tgemini\\t'gemini'\\n"; else printf "%%1\\tnode\\t'codex'\\n"; fi
        ;;
      *)
        if [ -f "${logPath}.hud" ]; then printf "%%1\\n%%2\\n%%3\\n"; elif [ -f "${logPath}.worker" ]; then printf "%%1\\n%%2\\n"; else printf "%%1\\n"; fi
        ;;
    esac
    exit 0
    ;;
  split-window)
    if [ "$2" = "-h" ]; then : > "${logPath}.worker"; else : > "${logPath}.hud"; fi
    case "$*" in
      *" -h "*)
        echo "%2"
        ;;
      *)
        echo "%3"
        ;;
    esac
    exit 0
    ;;
  resize-pane|select-layout|set-window-option|select-pane|kill-pane|set-hook|run-shell)
    exit 0
    ;;
  *)
    exit 0
    ;;
esac
`,
        async ({ logPath }) => {
          const fakeBinDir = join(logPath, '..');
          const geminiPath = join(fakeBinDir, 'gemini');
          await writeFile(geminiPath, '#!/bin/sh\nexit 0\n');
          await chmod(geminiPath, 0o755);

          delete process.env.TMUX;
          delete process.env.TMUX_PANE;
          process.env.OMX_TEAM_WORKER_CLI = 'gemini';
          delete process.env.MSYSTEM;
          delete process.env.OSTYPE;
          delete process.env.WSL_DISTRO_NAME;
          delete process.env.WSL_INTEROP;
          Object.defineProperty(process, 'platform', { value: 'win32', configurable: true });

          const session = createTeamSession('Windows Team', 1, cwd);
          assert.equal(session.name, 'leader:0');
          assert.equal(session.leaderPaneId, '%1');
          assert.equal(session.hudPaneId, '%3');

          const tmuxLog = await readFile(logPath, 'utf-8');
          assert.match(tmuxLog, /display-message -p #\{session_name\}:#\{window_index\} #\{pane_id\}/);
          assert.match(tmuxLog, /powershell\.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -EncodedCommand/);
          assert.doesNotMatch(tmuxLog, /\/bin\/sh -lc/);
          assert.match(tmuxLog, new RegExp(`resize-pane -t %3 -y ${HUD_TMUX_TEAM_HEIGHT_LINES}`));
        },
      );
    } finally {
      restoreProcVersion();
      if (origPlatform) Object.defineProperty(process, 'platform', origPlatform);
      if (typeof prevTmux === 'string') process.env.TMUX = prevTmux;
      else delete process.env.TMUX;
      if (typeof prevTmuxPane === 'string') process.env.TMUX_PANE = prevTmuxPane;
      else delete process.env.TMUX_PANE;
      if (typeof prevWorkerCli === 'string') process.env.OMX_TEAM_WORKER_CLI = prevWorkerCli;
      else delete process.env.OMX_TEAM_WORKER_CLI;
      if (typeof prevMsystem === 'string') process.env.MSYSTEM = prevMsystem;
      else delete process.env.MSYSTEM;
      if (typeof prevOstype === 'string') process.env.OSTYPE = prevOstype;
      else delete process.env.OSTYPE;
      if (typeof prevWsl === 'string') process.env.WSL_DISTRO_NAME = prevWsl;
      else delete process.env.WSL_DISTRO_NAME;
      if (typeof prevWslInterop === 'string') process.env.WSL_INTEROP = prevWslInterop;
      else delete process.env.WSL_INTEROP;
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('avoids nested tmux run-shell hooks during team HUD startup on native Windows', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-team-win32-hud-'));
    const prevTmux = process.env.TMUX;
    const prevTmuxPane = process.env.TMUX_PANE;
    const prevWorkerCli = process.env.OMX_TEAM_WORKER_CLI;
    const prevMsystem = process.env.MSYSTEM;
    const prevOstype = process.env.OSTYPE;
    const prevWsl = process.env.WSL_DISTRO_NAME;
    const prevWslInterop = process.env.WSL_INTEROP;
    const origPlatform = Object.getOwnPropertyDescriptor(process, 'platform');
    const restoreProcVersion = neutralizeWslProcVersionForNativeWindowsTest();

    try {
      await withMockTmuxFixture(
        'omx-tmux-win32-hud-reconcile-',
        (logPath) => `#!/bin/sh
set -eu
printf '%s\\n' "$*" >> "${logPath}"
case "\${1:-}" in
  -V)
    echo "tmux 3.4"
    exit 0
    ;;
  display-message)
    case "$*" in
      *"#{window_width}"*)
        echo "120"
        ;;
      *)
        echo "leader:0 %1"
        ;;
    esac
    exit 0
    ;;
  list-panes)
    case "$*" in
      *"-a -F #{pane_id}"*)
        printf "%%1\\t0\\t2000000001\\n%%2\\t0\\t2000000002\\n%%3\\t0\\t2000000003\\n"
        ;;
      *"pane_current_command"*)
        if [ -f "${logPath}.hud" ]; then printf "%%1\\tnode\\t'codex'\\n%%2\\tgemini\\t'gemini'\\n%%3\\tnode\\t'node omx hud --watch'\\n"; elif [ -f "${logPath}.worker" ]; then printf "%%1\\tnode\\t'codex'\\n%%2\\tgemini\\t'gemini'\\n"; else printf "%%1\\tnode\\t'codex'\\n"; fi
        ;;
      *)
        if [ -f "${logPath}.hud" ]; then printf "%%1\\n%%2\\n%%3\\n"; elif [ -f "${logPath}.worker" ]; then printf "%%1\\n%%2\\n"; else printf "%%1\\n"; fi
        ;;
    esac
    exit 0
    ;;
  split-window)
    if [ "$2" = "-h" ]; then : > "${logPath}.worker"; else : > "${logPath}.hud"; fi
    case "$*" in
      *" -h "*)
        echo "%2"
        ;;
      *)
        echo "%3"
        ;;
    esac
    exit 0
    ;;
  resize-pane|select-layout|set-window-option|select-pane|kill-pane)
    exit 0
    ;;
  set-hook|run-shell)
    exit 0
    ;;
  *)
    exit 0
    ;;
esac
`,
        async ({ logPath }) => {
          const fakeBinDir = join(logPath, '..');
          const geminiPath = join(fakeBinDir, 'gemini');
          await writeFile(geminiPath, '#!/bin/sh\nexit 0\n');
          await chmod(geminiPath, 0o755);

          process.env.TMUX = 'leader-session,stub,0';
          process.env.TMUX_PANE = '%1';
          process.env.OMX_TEAM_WORKER_CLI = 'gemini';
          delete process.env.MSYSTEM;
          delete process.env.OSTYPE;
          delete process.env.WSL_DISTRO_NAME;
          delete process.env.WSL_INTEROP;
          Object.defineProperty(process, 'platform', { value: 'win32', configurable: true });

          const session = createTeamSession('Windows Team', 1, cwd);
          assert.equal(session.hudPaneId, '%3');
          assert.equal(session.resizeHookName, null);
          assert.equal(session.resizeHookTarget, null);

          const tmuxLog = await readFile(logPath, 'utf-8');
          assert.match(tmuxLog, new RegExp(`resize-pane -t %3 -y ${HUD_TMUX_TEAM_HEIGHT_LINES}`));
          assert.doesNotMatch(tmuxLog, /set-hook -w /);
          assert.doesNotMatch(tmuxLog, /window-resized\[/);
          assert.doesNotMatch(tmuxLog, /set-hook -t leader:0 client-attached\[\d+\]/);
          assert.doesNotMatch(tmuxLog, /run-shell -b sleep \d+; tmux resize-pane -t %3 -y \d+ >/);
          assert.doesNotMatch(tmuxLog, /run-shell tmux resize-pane -t %3 -y \d+ >/);
        },
      );
    } finally {
      restoreProcVersion();
      if (origPlatform) Object.defineProperty(process, 'platform', origPlatform);
      if (typeof prevTmux === 'string') process.env.TMUX = prevTmux;
      else delete process.env.TMUX;
      if (typeof prevTmuxPane === 'string') process.env.TMUX_PANE = prevTmuxPane;
      else delete process.env.TMUX_PANE;
      if (typeof prevWorkerCli === 'string') process.env.OMX_TEAM_WORKER_CLI = prevWorkerCli;
      else delete process.env.OMX_TEAM_WORKER_CLI;
      if (typeof prevMsystem === 'string') process.env.MSYSTEM = prevMsystem;
      else delete process.env.MSYSTEM;
      if (typeof prevOstype === 'string') process.env.OSTYPE = prevOstype;
      else delete process.env.OSTYPE;
      if (typeof prevWsl === 'string') process.env.WSL_DISTRO_NAME = prevWsl;
      else delete process.env.WSL_DISTRO_NAME;
      if (typeof prevWslInterop === 'string') process.env.WSL_INTEROP = prevWslInterop;
      else delete process.env.WSL_INTEROP;
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('rejects synthetic worker and HUD pane ids that never materialize on native Windows', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-team-win32-synthetic-pane-'));
    const prevTmux = process.env.TMUX;
    const prevTmuxPane = process.env.TMUX_PANE;
    const prevWorkerCli = process.env.OMX_TEAM_WORKER_CLI;
    const prevMsystem = process.env.MSYSTEM;
    const prevOstype = process.env.OSTYPE;
    const prevWsl = process.env.WSL_DISTRO_NAME;
    const prevWslInterop = process.env.WSL_INTEROP;
    const origPlatform = Object.getOwnPropertyDescriptor(process, 'platform');
    const restoreProcVersion = neutralizeWslProcVersionForNativeWindowsTest();

    try {
      await withMockTmuxFixture(
        'omx-tmux-win32-synthetic-pane-',
        (logPath) => `#!/bin/sh
set -eu
printf '%s\\n' "$*" >> "${logPath}"
case "\${1:-}" in
  -V)
    echo "tmux 3.3.2"
    exit 0
    ;;
  display-message)
    case "$*" in
      *"#{window_width}"*)
        echo "120"
        ;;
      *)
        echo "leader:0 %1"
        ;;
    esac
    exit 0
    ;;
  list-panes)
    case "$*" in
      *"-a -F #{pane_id}"*)
        printf "%%1\t0\t2000000001\n"
        if [ ! -f "${logPath}.killed-%2" ]; then printf "%%2\t0\t2000000002\n"; fi
        ;;
      *"pane_current_command"*)
        printf "%%1\\tnode\\t'codex'\\n"
        ;;
      *)
        printf "%%1\\n"
        ;;
    esac
    exit 0
    ;;
  split-window)
    case "$*" in
      *" -h "*)
        echo "%2"
        ;;
      *)
        echo "%3"
        ;;
    esac
    exit 0
    ;;
  kill-pane)
    : > "${logPath}.killed-$3"
    exit 0
    ;;
  select-layout|set-window-option|select-pane|resize-pane|set-hook|run-shell)
    exit 0
    ;;
  *)
    exit 0
    ;;
esac
`,
        async ({ logPath }) => {
          const fakeBinDir = join(logPath, '..');
          const geminiPath = join(fakeBinDir, 'gemini');
          const powershellExePath = join(fakeBinDir, 'powershell.exe');
          await writeFile(geminiPath, '#!/bin/sh\nexit 0\n');
          await chmod(geminiPath, 0o755);
          await writeFile(powershellExePath, '');

          process.env.TMUX = 'leader-session,stub,0';
          process.env.TMUX_PANE = '%1';
          process.env.OMX_TEAM_WORKER_CLI = 'gemini';
          delete process.env.MSYSTEM;
          delete process.env.OSTYPE;
          delete process.env.WSL_DISTRO_NAME;
          delete process.env.WSL_INTEROP;
          Object.defineProperty(process, 'platform', { value: 'win32', configurable: true });

          assert.throws(
            () => createTeamSession('Windows Team', 1, cwd),
            /worker pane 1 did not remain present/,
          );

          const tmuxLog = await readFile(logPath, 'utf-8');
          const listPaneCalls = tmuxLog.match(/list-panes -t leader:0 -F #\{pane_id\}\t#\{pane_current_command\}\t#\{pane_start_command\}/g) || [];
          assert.ok(listPaneCalls.length >= 2, tmuxLog);
          assert.match(tmuxLog, /kill-pane -t %2/);
        },
      );
    } finally {
      restoreProcVersion();
      if (origPlatform) Object.defineProperty(process, 'platform', origPlatform);
      if (typeof prevTmux === 'string') process.env.TMUX = prevTmux;
      else delete process.env.TMUX;
      if (typeof prevTmuxPane === 'string') process.env.TMUX_PANE = prevTmuxPane;
      else delete process.env.TMUX_PANE;
      if (typeof prevWorkerCli === 'string') process.env.OMX_TEAM_WORKER_CLI = prevWorkerCli;
      else delete process.env.OMX_TEAM_WORKER_CLI;
      if (typeof prevMsystem === 'string') process.env.MSYSTEM = prevMsystem;
      else delete process.env.MSYSTEM;
      if (typeof prevOstype === 'string') process.env.OSTYPE = prevOstype;
      else delete process.env.OSTYPE;
      if (typeof prevWsl === 'string') process.env.WSL_DISTRO_NAME = prevWsl;
      else delete process.env.WSL_DISTRO_NAME;
      if (typeof prevWslInterop === 'string') process.env.WSL_INTEROP = prevWslInterop;
      else delete process.env.WSL_INTEROP;
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('restores standalone HUD panes with direct resize on native Windows', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-standalone-win32-hud-'));
    const prevLeaderNodePath = process.env.OMX_LEADER_NODE_PATH;
    const prevMsystem = process.env.MSYSTEM;
    const prevOstype = process.env.OSTYPE;
    const prevWsl = process.env.WSL_DISTRO_NAME;
    const prevWslInterop = process.env.WSL_INTEROP;
    const origPlatform = Object.getOwnPropertyDescriptor(process, 'platform');

    try {
      await withMockTmuxFixture(
        'omx-tmux-win32-standalone-hud-',
        (logPath) => `#!/bin/sh
set -eu
printf '%s\\n' "$*" >> "${logPath}"
case "\${1:-}" in
  list-panes)
    if [ "$2" = "-a" ]; then printf '%%11\\t0\\t2000000011\\n%%44\\t0\\t2000000044\\n'; fi
    exit 0
    ;;
  split-window)
    echo "%44"
    exit 0
    ;;
  resize-pane|select-pane)
    exit 0
    ;;
  set-hook|run-shell)
    exit 0
    ;;
  *)
    exit 0
    ;;
esac
`,
        async ({ logPath }) => {
          delete process.env.MSYSTEM;
          delete process.env.OSTYPE;
          delete process.env.WSL_DISTRO_NAME;
          delete process.env.WSL_INTEROP;
          process.env.OMX_LEADER_NODE_PATH = 'C:\\Program Files\\nodejs\\node.exe';
          Object.defineProperty(process, 'platform', { value: 'win32', configurable: true });

          const paneId = restoreStandaloneHudPane('%11', cwd);
          assert.equal(paneId, '%44');

          const tmuxLog = await readFile(logPath, 'utf-8');
          assert.match(tmuxLog, /'C:\\Program Files\\nodejs\\node\.exe'/);
          assert.match(tmuxLog, new RegExp(`resize-pane -t %44 -y ${HUD_TMUX_TEAM_HEIGHT_LINES}`));
          assert.match(tmuxLog, /select-pane -t %11/);
          const commands = tmuxLog.trim().split('\n').filter(Boolean);
          for (const [index, command] of commands.entries()) {
            if (/^(split-window .* -t %11|resize-pane -t %44|select-pane -t %11)( |$)/.test(command)) {
              assert.match(
                commands[index - 1] ?? '',
                /^list-panes -a -F #\{pane_id\}\t#\{pane_dead\}\t#\{pane_pid\}$/,
                `fresh global proof must immediately precede ${command}`,
              );
            }
          }
          assert.doesNotMatch(tmuxLog, /run-shell -b sleep \d+; tmux resize-pane -t %44 -y \d+ >/);
          assert.doesNotMatch(tmuxLog, /run-shell tmux resize-pane -t %44 -y \d+ >/);
          assert.doesNotMatch(tmuxLog, /set-hook -t /);
        },
      );
    } finally {
      if (origPlatform) Object.defineProperty(process, 'platform', origPlatform);
      if (typeof prevLeaderNodePath === 'string') process.env.OMX_LEADER_NODE_PATH = prevLeaderNodePath;
      else delete process.env.OMX_LEADER_NODE_PATH;
      if (typeof prevMsystem === 'string') process.env.MSYSTEM = prevMsystem;
      else delete process.env.MSYSTEM;
      if (typeof prevOstype === 'string') process.env.OSTYPE = prevOstype;
      else delete process.env.OSTYPE;
      if (typeof prevWsl === 'string') process.env.WSL_DISTRO_NAME = prevWsl;
      else delete process.env.WSL_DISTRO_NAME;
      if (typeof prevWslInterop === 'string') process.env.WSL_INTEROP = prevWslInterop;
      else delete process.env.WSL_INTEROP;
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('pins and replays restored HUD debt when successful split output is ambiguous', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-restored-hud-ambiguous-output-'));
    try {
      await withMockTmuxFixture(
        'omx-restored-hud-ambiguous-output-',
        (logPath) => {
          const killedPath = `${logPath}.killed`;
          return `#!/bin/sh
set -eu
printf '%s\n' "$*" >> "${logPath}"
case "$1" in
  list-panes)
    if [ "$2" = "-a" ]; then
      printf '%%11\t0\t2000000011\n'
      if [ -f "${logPath}.created" ] && [ ! -f "${killedPath}" ]; then printf '%%44\t0\t2000000044\n'; fi
      printf '%%99\t0\t2000000099\n'
    else
      printf '%%11\tzsh\tzsh\n'
      if [ -f "${logPath}.created" ] && [ ! -f "${killedPath}" ]; then printf "%%44\tnode\t%s\n" "$(cat "${logPath}.start")"; fi
      printf '%%99\tbash\tforeign concurrent pane\n'
    fi
    ;;
  split-window)
    : > "${logPath}.created"
    last=''
    for arg in "$@"; do last="$arg"; done
    printf '%s' "$last" > "${logPath}.start"
    printf '%%44\n%%99\n'
    ;;
  show-option)
    if [ "$5" = "%11" ] && [ "$6" = "@omx_team_pane_owner_id" ]; then
      printf 'team:ambiguous-output\n'
    else
      exit 1
    fi
    ;;
  kill-pane)
    case "$*" in
      *"%44"*) : > "${killedPath}" ;;
      *"%99"*) : > "${logPath}.killed-foreign"; exit 99 ;;
    esac
    ;;
  *) exit 0 ;;
esac
`;
        },
        async ({ logPath }) => {
          assert.throws(
            () => restoreStandaloneHudPane('%11', cwd, {
              expectedLeaderPanePid: 2000000011,
              expectedLeaderPaneOwnerId: 'team:ambiguous-output',
            }),
            /restored_hud_split_output_ambiguous/,
          );

          const debtPath = join(cwd, '.omx', 'state', '.restored-hud-cleanup-debt.json');
          const debt = JSON.parse(await readFile(debtPath, 'utf-8')) as Record<string, unknown>;
          assert.deepEqual(debt, {
            schema_version: 1,
            operation: 'restored_hud_cleanup',
            pane_id: '%44',
            pane_pid: 2000000044,
            leader_pane_id: '%11',
            leader_pane_pid: 2000000011,
            leader_pane_owner_id: 'team:ambiguous-output',
            hud_owner_leader_pane_id: '%11',
          });

          reconcileRestoredHudCleanupDebtSync(cwd);
          await assert.rejects(() => readFile(debtPath, 'utf-8'));
          const commands = await readFile(logPath, 'utf-8');
          assert.match(commands, /kill-pane -t %44/);
          assert.doesNotMatch(commands, /kill-pane -t %99/);
          assert.equal(fs.existsSync(`${logPath}.killed-foreign`), false);
        },
      );
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('rejects restored HUD debt roots outside the canonical direct Team root before splitting', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-restored-hud-debt-root-'));
    const canonicalTeamsRoot = join(cwd, '.omx', 'state', 'team');
    const externalRoot = await mkdtemp(join(tmpdir(), 'omx-restored-hud-debt-external-'));
    const symlinkRoot = join(canonicalTeamsRoot, 'linked-team');
    try {
      await mkdir(canonicalTeamsRoot, { recursive: true });
      await symlink(externalRoot, symlinkRoot);
      const invalidRoots = [
        join(cwd, '.omx', 'state', 'foreign'),
        join(canonicalTeamsRoot, 'alpha', '..', '..', 'foreign'),
        join(canonicalTeamsRoot, 'alpha', 'nested'),
        symlinkRoot,
      ];
      for (const stateRoot of invalidRoots) {
        assert.throws(
          () => restoreStandaloneHudPane('%11', cwd, { stateRoot }),
          /restored_hud_cleanup_debt_state_root_invalid/,
        );
      }
    } finally {
      await rm(cwd, { recursive: true, force: true });
      await rm(externalRoot, { recursive: true, force: true });
    }
  });

  it('does not suppress a non-Windows parent-directory fsync failure for restored HUD debt', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-restored-hud-debt-fsync-'));
    const originalFsyncSync = fs.fsyncSync;
    try {
      await withMockTmuxFixture(
        'omx-restored-hud-debt-fsync-',
        (logPath) => `#!/bin/sh
set -eu
printf '%s\\n' "$*" >> "${logPath}"
case "$1" in
  list-panes)
    if [ "$2" = "-a" ]; then
      printf '%%11\\t0\\t2000000011\\n%%44\\t0\\t2000000044\\n'
    else
      printf '%%11\\tzsh\\tzsh\\n'
    fi
    ;;
  split-window) printf '%%44\\n' ;;
  *) exit 0 ;;
esac
`,
        async ({ logPath }) => {
          let fsyncCalls = 0;
          assert.throws(
            () => withMockedFsyncSync((descriptor) => {
              fsyncCalls += 1;
              if (fsyncCalls === 2) {
                const error = new Error('parent fsync unavailable') as NodeJS.ErrnoException;
                error.code = 'EINVAL';
                throw error;
              }
              originalFsyncSync(descriptor);
            }, () => restoreStandaloneHudPane('%11', cwd)),
            /parent fsync unavailable/,
          );
          assert.equal(fsyncCalls, 2);
          const commands = await readFile(logPath, 'utf-8');
          assert.match(commands, /split-window/);
          assert.doesNotMatch(commands, /resize-pane|select-pane/);
        },
      );
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('keeps restored HUD debt durable on Windows when fsync reports EPERM (issue #3656)', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-restored-hud-debt-win-eperm-'));
    const originalPlatform = Object.getOwnPropertyDescriptor(process, 'platform');
    const previousMsystem = process.env.MSYSTEM;
    const previousWsl = process.env.WSL_DISTRO_NAME;
    const previousWslInterop = process.env.WSL_INTEROP;
    try {
      // MSYS keeps isNativeWindows() false so this exercises the same startup
      // persistence path as the reported `omx team` abort.
      Object.defineProperty(process, 'platform', { value: 'win32', configurable: true });
      process.env.MSYSTEM = 'MINGW64';
      delete process.env.WSL_DISTRO_NAME;
      delete process.env.WSL_INTEROP;
      await withMockTmuxFixture(
        'omx-restored-hud-debt-win-eperm-',
        (logPath) => `#!/bin/sh
set -eu
printf '%s\\n' "$*" >> "${logPath}"
case "$1" in
  list-panes)
    if [ "$2" = "-a" ]; then
      printf '%%11\\t0\\t2000000011\\n%%44\\t0\\t2000000044\\n'
    else
      printf '%%11\\tzsh\\tzsh\\n'
    fi
    ;;
  split-window) printf '%%44\\n' ;;
  *) exit 0 ;;
esac
`,
        async () => {
          let fsyncCalls = 0;
          const paneId = withMockedFsyncSync(() => {
            fsyncCalls += 1;
            const error = new Error('EPERM: operation not permitted, fsync') as NodeJS.ErrnoException;
            error.code = 'EPERM';
            throw error;
          }, () => restoreStandaloneHudPane('%11', cwd));
          assert.equal(paneId, '%44');
          assert.ok(fsyncCalls > 0, 'the durable write must still attempt fsync');
          const debtPath = join(cwd, '.omx', 'state', '.restored-hud-cleanup-debt.json');
          assert.deepEqual(JSON.parse(await readFile(debtPath, 'utf-8')), {
            schema_version: 1,
            operation: 'restored_hud_cleanup',
            pane_id: '%44',
            pane_pid: 2000000044,
            leader_pane_id: '%11',
            leader_pane_pid: 2000000011,
            leader_pane_owner_id: null,
            hud_owner_leader_pane_id: '%11',
          });
        },
      );
    } finally {
      if (originalPlatform) Object.defineProperty(process, 'platform', originalPlatform);
      if (typeof previousMsystem === 'string') process.env.MSYSTEM = previousMsystem;
      else delete process.env.MSYSTEM;
      if (typeof previousWsl === 'string') process.env.WSL_DISTRO_NAME = previousWsl;
      if (typeof previousWslInterop === 'string') process.env.WSL_INTEROP = previousWslInterop;
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('reuses an existing standalone HUD pane across repeated restore calls', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-standalone-reuse-hud-'));

    try {
      await withMockTmuxFixture(
        'omx-tmux-reuse-standalone-hud-',
        (logPath) => {
          const statePath = `${logPath}.state`;
          return `#!/bin/sh
set -eu
printf '%s\\n' "$*" >> "${logPath}"
case "\${1:-}" in
  list-panes)
    if [ "$2" = "-a" ]; then
      printf '%%11\t0\t2000000011\n'
      if [ -f "${statePath}" ]; then printf '%%44\t0\t2000000044\n'; fi
    else
      printf '%%11\tzsh\tzsh\n'
      if [ -f "${statePath}" ]; then
        printf "%%44\tnode\texec env OMX_TMUX_HUD_OWNER=1 OMX_TMUX_HUD_LEADER_PANE='%%11' /node /omx.js hud --watch\n"
      fi
    fi
    exit 0
    ;;
  split-window)
    : > "${statePath}"
    echo "%44"
    exit 0
    ;;
  run-shell|select-pane|resize-pane|set-hook|kill-pane)
    exit 0
    ;;
  show-option)
    if [ "$5" = "%11" ] && [ "$6" = "@omx_team_pane_owner_id" ]; then
      printf 'team:restore-replay\n'
    else
      exit 1
    fi
    ;;
  *)
    exit 0
    ;;
esac
`;
        },
        async ({ logPath }) => {
          const firstPaneId = restoreStandaloneHudPane('%11', cwd, {
            expectedLeaderPanePid: 2000000011,
            expectedLeaderPaneOwnerId: 'team:restore-replay',
          });
          assert.equal(firstPaneId, '%44');
          const debtPath = join(cwd, '.omx', 'state', '.restored-hud-cleanup-debt.json');
          const crashWindowDebt = JSON.parse(await readFile(debtPath, 'utf-8')) as Record<string, unknown>;
          assert.deepEqual(crashWindowDebt, {
            schema_version: 1,
            operation: 'restored_hud_cleanup',
            pane_id: '%44',
            pane_pid: 2000000044,
            leader_pane_id: '%11',
            leader_pane_pid: 2000000011,
            leader_pane_owner_id: 'team:restore-replay',
            hud_owner_leader_pane_id: '%11',
          });
          // The split may have survived a crash immediately before the config
          // transaction; finalization is deliberately explicit and post-commit.
          finalizeRestoredHudCleanupDebtSync(cwd, '%44', 2000000044);
          await assert.rejects(() => readFile(debtPath, 'utf-8'));
          const secondPaneId = restoreStandaloneHudPane('%11', cwd);

          assert.equal(firstPaneId, '%44');
          assert.equal(secondPaneId, '%44');

          const tmuxLog = await readFile(logPath, 'utf-8');
          const splitCount = (tmuxLog.match(/(^|\n)split-window /g) ?? []).length;
          assert.equal(splitCount, 1);
          assert.doesNotMatch(tmuxLog, /kill-pane -t %44/);
          assert.match(tmuxLog, /list-panes -t %11 -F #\{pane_id\}\t#\{pane_current_command\}\t#\{pane_start_command\}/);
        },
      );
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('retains restored-HUD debt for a same-ID/PID non-HUD replacement after leader authorization', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-restored-hud-final-command-change-'));
    try {
      await withMockTmuxFixture(
        'omx-tmux-restored-hud-final-command-change-',
        (logPath) => `#!/bin/sh
set -eu
printf '%s\\n' "$*" >> "${logPath}"
case "\${1:-}" in
  list-panes)
    if [ "$2" = '-a' ]; then
      printf '%%11\\t0\\t2000000011\\n%%44\\t0\\t2000000044\\n'
    elif [ -f "${logPath}.leader-authorized" ]; then
      printf "%%11\\tzsh\\tzsh\\n%%44\\tnode\\texec env OMX_TMUX_HUD_OWNER=1 OMX_TMUX_HUD_LEADER_PANE='%%other' /node /omx.js hud --watch\\n"
    else
      printf "%%11\\tzsh\\tzsh\\n%%44\\tnode\\texec env OMX_TMUX_HUD_OWNER=1 OMX_TMUX_HUD_LEADER_PANE='%%11' /node /omx.js hud --watch\\n"
    fi
    ;;
  show-option)
    : > "${logPath}.leader-authorized"
    echo 'team:restore-final-command-change'
    ;;
esac
`,
        async ({ logPath }) => {
          const debtPath = join(cwd, '.omx', 'state', '.restored-hud-cleanup-debt.json');
          await mkdir(dirname(debtPath), { recursive: true });
          await writeFile(debtPath, `${JSON.stringify({
            schema_version: 1,
            operation: 'restored_hud_cleanup',
            pane_id: '%44',
            pane_pid: 2000000044,
            leader_pane_id: '%11',
            leader_pane_pid: 2000000011,
            leader_pane_owner_id: 'team:restore-final-command-change',
            hud_owner_leader_pane_id: '%11',
          })}\n`);

          assert.throws(
            () => finalizeRestoredHudCleanupDebtSync(cwd, '%44', 2000000044),
            /restored_hud_cleanup_debt_unresolved:%44/,
          );
          await readFile(debtPath, 'utf-8');

          const commands = (await readFile(logPath, 'utf-8')).trim().split('\n').filter(Boolean);
          const topologyIndex = commands.findIndex((command) => command.startsWith('list-panes -t %11 -F '));
          const ownerIndex = commands.findIndex((command) => command === 'show-option -qv -p -t %11 @omx_team_pane_owner_id');
          assert.ok(ownerIndex >= 0 && topologyIndex > ownerIndex);
          assert.equal(commands.slice(topologyIndex + 1).filter((command) => command.startsWith('list-panes -a ')).length, 0);
        },
      );
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('replays only a pinned restored HUD with continuous leader owner and HUD identity', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-restored-hud-replay-'));
    try {
      await withMockTmuxFixture(
        'omx-restored-hud-replay-',
        (logPath) => {
          const statePath = `${logPath}.killed`;
          return `#!/bin/sh
set -eu
printf '%s\\n' "$*" >> "${logPath}"
case "\${1:-}" in
  list-panes)
    if [ "$2" = "-a" ]; then
      printf '%%11\\t0\\t2000000011\\n'
      if [ ! -f "${statePath}" ]; then printf '%%44\\t0\\t2000000044\\n'; fi
    else
      printf '%%11\\tzsh\\tzsh\\n'
      if [ ! -f "${statePath}" ]; then printf "%%44\\tnode\\texec env OMX_TMUX_HUD_OWNER=1 OMX_TMUX_HUD_LEADER_PANE='%%11' /node /omx.js hud --watch\\n"; fi
    fi
    ;;
  show-option)
    if [ "$5" = "%11" ] && [ "$6" = "@omx_team_pane_owner_id" ]; then
      printf 'team:restore-replay\n'
    else
      exit 1
    fi
    ;;
  kill-pane) : > "${statePath}" ;;
esac
`;
        },
        async ({ logPath }) => {
          const debtPath = join(cwd, '.omx', 'state', '.restored-hud-cleanup-debt.json');
          await mkdir(dirname(debtPath), { recursive: true });
          await writeFile(debtPath, `${JSON.stringify({
            schema_version: 1,
            operation: 'restored_hud_cleanup',
            pane_id: '%44',
            pane_pid: 2000000044,
            leader_pane_id: '%11',
            leader_pane_pid: 2000000011,
            leader_pane_owner_id: 'team:restore-replay',
            hud_owner_leader_pane_id: '%11',
          })}\n`);

          reconcileRestoredHudCleanupDebtSync(cwd);
          await assert.rejects(() => readFile(debtPath, 'utf-8'));
          const tmuxLog = await readFile(logPath, 'utf-8');
          assert.match(tmuxLog, /kill-pane -t %44/);
          assert.match(
            tmuxLog,
            /list-panes -a -F #\{pane_id\}\t#\{pane_dead\}\t#\{pane_pid\}\nlist-panes -a -F #\{pane_id\}\t#\{pane_dead\}\t#\{pane_pid\}\nshow-option -qv -p -t %11 @omx_team_pane_owner_id\nlist-panes -a -F #\{pane_id\}\t#\{pane_dead\}\t#\{pane_pid\}\nlist-panes -t %11 -F #\{pane_id\}\t#\{pane_current_command\}\t#\{pane_start_command\}/,
          );
          assert.match(
            tmuxLog,
            /list-panes -a -F #\{pane_id\}\t#\{pane_dead\}\t#\{pane_pid\}\nlist-panes -a -F #\{pane_id\}\t#\{pane_dead\}\t#\{pane_pid\}\nshow-option -qv -p -t %11 @omx_team_pane_owner_id\nlist-panes -a -F #\{pane_id\}\t#\{pane_dead\}\t#\{pane_pid\}\nlist-panes -a -F #\{pane_id\}\t#\{pane_dead\}\t#\{pane_pid\}\nkill-pane -t %44\nlist-panes -a -F #\{pane_id\}\t#\{pane_dead\}\t#\{pane_pid\}/,
          );
        },
      );
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('restores standalone HUD panes from the live leader pane cwd with explicit session ownership', async () => {
    const teamLaunchCwd = await mkdtemp(join(tmpdir(), 'omx-standalone-team-launch-cwd-'));
    const leaderPaneCwd = await mkdtemp(join(tmpdir(), 'omx-standalone-leader-pane-cwd-'));

    try {
      await withMockTmuxFixture(
        'omx-tmux-leader-cwd-standalone-hud-',
        (logPath) => `#!/bin/sh
set -eu
printf '%s\\n' "$*" >> "${logPath}"
case "\${1:-}" in
  display-message)
    case "$*" in
      *"#{pane_current_path}"*)
        echo "${leaderPaneCwd}"
        ;;
    esac
    exit 0
    ;;
  split-window)
    echo "%44"
    exit 0
    ;;
  run-shell|select-pane|resize-pane|set-hook)
    exit 0
    ;;
  *)
    exit 0
    ;;
esac
`,
        async ({ logPath }) => {
          const paneId = restoreStandaloneHudPane('%11', teamLaunchCwd, {
            sessionId: 'current-session-for-hud',
          });
          assert.equal(paneId, '%44');

          const tmuxLog = await readFile(logPath, 'utf-8');
          assert.match(tmuxLog, /display-message -p -t %11 #\{pane_current_path\}/);
          assert.match(tmuxLog, new RegExp(`split-window -v -l ${HUD_TMUX_TEAM_HEIGHT_LINES} -t %11 -d -P -F #\\{pane_id\\} -c ${escapeRegExp(leaderPaneCwd)} `));
          assert.doesNotMatch(tmuxLog, new RegExp(`split-window .* -c ${escapeRegExp(teamLaunchCwd)} `));
          assert.match(
            tmuxLog,
            /exec env OMX_SESSION_ID='current-session-for-hud' OMX_TMUX_HUD_OWNER=1 OMX_TMUX_HUD_LEADER_PANE='%11' .*hud --watch/,
          );
        },
      );
    } finally {
      await rm(teamLaunchCwd, { recursive: true, force: true });
      await rm(leaderPaneCwd, { recursive: true, force: true });
    }
  });

  it('falls back to the team launch cwd when the live leader pane cwd is unusable', async () => {
    const teamLaunchCwd = await mkdtemp(join(tmpdir(), 'omx-standalone-team-launch-cwd-fallback-'));
    const deletedLeaderPaneCwd = await mkdtemp(join(tmpdir(), 'omx-standalone-deleted-leader-pane-cwd-'));
    await rm(deletedLeaderPaneCwd, { recursive: true, force: true });

    try {
      await withMockTmuxFixture(
        'omx-tmux-deleted-leader-cwd-standalone-hud-',
        (logPath) => `#!/bin/sh
set -eu
printf '%s\\n' "$*" >> "${logPath}"
case "\${1:-}" in
  display-message)
    case "$*" in
      *"#{pane_current_path}"*)
        echo "${deletedLeaderPaneCwd}"
        ;;
    esac
    exit 0
    ;;
  split-window)
    case "$*" in
      *"-c ${teamLaunchCwd} "*)
        echo "%44"
        exit 0
        ;;
      *"-c ${deletedLeaderPaneCwd} "*)
        echo "deleted cwd should not be used" >&2
        exit 1
        ;;
      *)
        echo "unexpected cwd: $*" >&2
        exit 1
        ;;
    esac
    ;;
  run-shell|select-pane|resize-pane|set-hook)
    exit 0
    ;;
  *)
    exit 0
    ;;
esac
`,
        async ({ logPath }) => {
          const paneId = restoreStandaloneHudPane('%11', teamLaunchCwd, {
            sessionId: 'current-session-for-hud',
          });
          assert.equal(paneId, '%44');

          const tmuxLog = await readFile(logPath, 'utf-8');
          assert.match(tmuxLog, /display-message -p -t %11 #\{pane_current_path\}/);
          assert.match(tmuxLog, new RegExp(`split-window -v -l ${HUD_TMUX_TEAM_HEIGHT_LINES} -t %11 -d -P -F #\\{pane_id\\} -c ${escapeRegExp(teamLaunchCwd)} `));
          assert.doesNotMatch(tmuxLog, new RegExp(`split-window .* -c ${escapeRegExp(deletedLeaderPaneCwd)} `));
          assert.match(tmuxLog, /select-pane -t %11/);
        },
      );
    } finally {
      await rm(teamLaunchCwd, { recursive: true, force: true });
    }
  });

  it('keeps MSYS drive-style live leader cwd candidates without raw stat prefiltering', async () => {
    const liveLeaderCwd = '/c/live';
    const fallbackCwd = 'C:\\fallback';
    const fakeCygpathDir = await mkdtemp(join(tmpdir(), 'omx-msys-live-cygpath-'));
    const previousPath = process.env.PATH;
    const previousMsystem = process.env.MSYSTEM;
    const previousOstype = process.env.OSTYPE;
    const previousWsl = process.env.WSL_DISTRO_NAME;
    const previousWslInterop = process.env.WSL_INTEROP;
    const originalPlatform = Object.getOwnPropertyDescriptor(process, 'platform');
    const statCalls: string[] = [];

    try {
      const cygpathPath = join(fakeCygpathDir, 'cygpath');
      await writeFile(cygpathPath, '#!/bin/sh\nprintf "%s\\n" "$2"\n');
      await chmod(cygpathPath, 0o755);
      process.env.PATH = `${fakeCygpathDir}:${previousPath ?? ''}`;
      process.env.MSYSTEM = 'MINGW64';
      process.env.OSTYPE = 'msys';
      delete process.env.WSL_DISTRO_NAME;
      delete process.env.WSL_INTEROP;
      Object.defineProperty(process, 'platform', { value: 'win32', configurable: true });

      await withMockTmuxFixture(
        'omx-tmux-msys-live-cwd-standalone-hud-',
        (logPath) => `#!/bin/sh
set -eu
printf '%s\\n' "$*" >> "${logPath}"
case "\${1:-}" in
  display-message)
    case "$*" in
      *"#{pane_current_path}"*)
        echo "${liveLeaderCwd}"
        ;;
    esac
    exit 0
    ;;
  split-window)
    case "$*" in
      *"-c ${liveLeaderCwd} "*)
        echo "%44"
        exit 0
        ;;
      *"-c ${fallbackCwd} "*)
        echo "fallback cwd should not be used when MSYS live cwd succeeds" >&2
        exit 1
        ;;
      *)
        echo "unexpected cwd: $*" >&2
        exit 1
        ;;
    esac
    ;;
  run-shell|select-pane|resize-pane|set-hook)
    exit 0
    ;;
  *)
    exit 0
    ;;
esac
`,
        async ({ logPath }) => {
          const paneId = withMockedStatSync(
            ((pathLike: fs.PathLike) => {
              const value = String(pathLike);
              statCalls.push(value);
              if (value === fallbackCwd) return { isDirectory: () => true } as fs.Stats;
              return { isDirectory: () => false } as fs.Stats;
            }) as typeof fs.statSync,
            () => restoreStandaloneHudPane('%11', fallbackCwd, { sessionId: 'current-session-for-hud' }),
          );
          assert.equal(paneId, '%44');
          assert.equal(statCalls.includes(liveLeaderCwd), false);
          assert.equal(statCalls.includes(fallbackCwd), true);

          const tmuxLog = await readFile(logPath, 'utf-8');
          assert.match(tmuxLog, /display-message -p -t %11 #\{pane_current_path\}/);
          assert.match(tmuxLog, new RegExp(`split-window -v -l ${HUD_TMUX_TEAM_HEIGHT_LINES} -t %11 -d -P -F #\\{pane_id\\} -c ${escapeRegExp(liveLeaderCwd)} `));
          assert.doesNotMatch(tmuxLog, new RegExp(`split-window .* -c ${escapeRegExp(fallbackCwd)} `));
          assert.match(tmuxLog, /select-pane -t %11/);
        },
      );
    } finally {
      if (originalPlatform) Object.defineProperty(process, 'platform', originalPlatform);
      if (typeof previousPath === 'string') process.env.PATH = previousPath;
      else delete process.env.PATH;
      if (typeof previousMsystem === 'string') process.env.MSYSTEM = previousMsystem;
      else delete process.env.MSYSTEM;
      if (typeof previousOstype === 'string') process.env.OSTYPE = previousOstype;
      else delete process.env.OSTYPE;
      if (typeof previousWsl === 'string') process.env.WSL_DISTRO_NAME = previousWsl;
      else delete process.env.WSL_DISTRO_NAME;
      if (typeof previousWslInterop === 'string') process.env.WSL_INTEROP = previousWslInterop;
      else delete process.env.WSL_INTEROP;
      await rm(fakeCygpathDir, { recursive: true, force: true });
    }
  });

  it('falls back after an unusable MSYS drive-style live leader cwd split attempt fails', async () => {
    const liveLeaderCwd = '/c/deleted-live';
    const fallbackCwd = 'C:\\fallback';
    const fakeCygpathDir = await mkdtemp(join(tmpdir(), 'omx-msys-deleted-live-cygpath-'));
    const previousPath = process.env.PATH;
    const previousMsystem = process.env.MSYSTEM;
    const previousOstype = process.env.OSTYPE;
    const previousWsl = process.env.WSL_DISTRO_NAME;
    const previousWslInterop = process.env.WSL_INTEROP;
    const originalPlatform = Object.getOwnPropertyDescriptor(process, 'platform');
    const statCalls: string[] = [];

    try {
      const cygpathPath = join(fakeCygpathDir, 'cygpath');
      await writeFile(cygpathPath, '#!/bin/sh\nprintf "%s\\n" "$2"\n');
      await chmod(cygpathPath, 0o755);
      process.env.PATH = `${fakeCygpathDir}:${previousPath ?? ''}`;
      process.env.MSYSTEM = 'MINGW64';
      process.env.OSTYPE = 'msys';
      delete process.env.WSL_DISTRO_NAME;
      delete process.env.WSL_INTEROP;
      Object.defineProperty(process, 'platform', { value: 'win32', configurable: true });

      await withMockTmuxFixture(
        'omx-tmux-msys-deleted-live-cwd-standalone-hud-',
        (logPath) => `#!/bin/sh
set -eu
printf '%s\\n' "$*" >> "${logPath}"
case "\${1:-}" in
  display-message)
    case "$*" in
      *"#{pane_current_path}"*)
        echo "${liveLeaderCwd}"
        ;;
    esac
    exit 0
    ;;
  split-window)
    case "$*" in
      *"-c ${liveLeaderCwd} "*)
        echo "deleted live cwd cannot be used" >&2
        exit 1
        ;;
      *"-c ${fallbackCwd} "*)
        echo "%44"
        exit 0
        ;;
      *)
        echo "unexpected cwd: $*" >&2
        exit 1
        ;;
    esac
    ;;
  run-shell|select-pane|resize-pane|set-hook)
    exit 0
    ;;
  *)
    exit 0
    ;;
esac
`,
        async ({ logPath }) => {
          const paneId = withMockedStatSync(
            ((pathLike: fs.PathLike) => {
              const value = String(pathLike);
              statCalls.push(value);
              if (value === fallbackCwd) return { isDirectory: () => true } as fs.Stats;
              return { isDirectory: () => false } as fs.Stats;
            }) as typeof fs.statSync,
            () => restoreStandaloneHudPane('%11', fallbackCwd, { sessionId: 'current-session-for-hud' }),
          );
          assert.equal(paneId, '%44');
          assert.equal(statCalls.includes(liveLeaderCwd), false);
          assert.equal(statCalls.includes(fallbackCwd), true);

          const tmuxLog = await readFile(logPath, 'utf-8');
          const liveAttemptIndex = tmuxLog.indexOf(`-c ${liveLeaderCwd} `);
          const fallbackAttemptIndex = tmuxLog.indexOf(`-c ${fallbackCwd} `);
          assert.ok(liveAttemptIndex >= 0, 'deleted MSYS live cwd should still be attempted');
          assert.ok(fallbackAttemptIndex > liveAttemptIndex, 'fallback should be attempted after live split failure');
          assert.match(tmuxLog, /select-pane -t %11/);
        },
      );
    } finally {
      if (originalPlatform) Object.defineProperty(process, 'platform', originalPlatform);
      if (typeof previousPath === 'string') process.env.PATH = previousPath;
      else delete process.env.PATH;
      if (typeof previousMsystem === 'string') process.env.MSYSTEM = previousMsystem;
      else delete process.env.MSYSTEM;
      if (typeof previousOstype === 'string') process.env.OSTYPE = previousOstype;
      else delete process.env.OSTYPE;
      if (typeof previousWsl === 'string') process.env.WSL_DISTRO_NAME = previousWsl;
      else delete process.env.WSL_DISTRO_NAME;
      if (typeof previousWslInterop === 'string') process.env.WSL_INTEROP = previousWslInterop;
      else delete process.env.WSL_INTEROP;
      await rm(fakeCygpathDir, { recursive: true, force: true });
    }
  });

  it('restores standalone HUD panes with an absolute OMX entry path after cwd drift', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-standalone-relative-hud-'));
    const startupCwd = await mkdtemp(join(tmpdir(), 'omx-standalone-relative-start-'));
    const previousEntryPath = process.env[OMX_ENTRY_PATH_ENV];
    const previousStartupCwd = process.env[OMX_STARTUP_CWD_ENV];
    const previousArgv = process.argv;

    try {
      const launcherDir = join(startupCwd, 'dist', 'cli');
      const launcherPath = join(launcherDir, 'omx.js');
      await mkdir(launcherDir, { recursive: true });
      await writeFile(launcherPath, '#!/usr/bin/env node\n');

      await withMockTmuxFixture(
        'omx-tmux-relative-standalone-hud-',
        (logPath) => `#!/bin/sh
set -eu
printf '%s\\n' "$*" >> "${logPath}"
case "\${1:-}" in
  split-window)
    echo "%44"
    exit 0
    ;;
  run-shell|select-pane|resize-pane|set-hook)
    exit 0
    ;;
  *)
    exit 0
    ;;
esac
`,
        async ({ logPath }) => {
          delete process.env[OMX_ENTRY_PATH_ENV];
          process.env[OMX_STARTUP_CWD_ENV] = startupCwd;
          process.argv = [previousArgv[0] || 'node', 'dist/cli/omx.js'];

          const paneId = restoreStandaloneHudPane('%11', cwd);
          assert.equal(paneId, '%44');

          const tmuxLog = await readFile(logPath, 'utf-8');
          assert.match(tmuxLog, new RegExp(escapeRegExp(launcherPath)));
          assert.doesNotMatch(tmuxLog, /'dist\/cli\/omx\.js' hud --watch/);
          assert.match(tmuxLog, /exec env OMX_TMUX_HUD_OWNER=1 OMX_TMUX_HUD_LEADER_PANE='%11' .*hud --watch/);
        },
      );
    } finally {
      process.argv = previousArgv;
      if (typeof previousEntryPath === 'string') process.env[OMX_ENTRY_PATH_ENV] = previousEntryPath;
      else delete process.env[OMX_ENTRY_PATH_ENV];
      if (typeof previousStartupCwd === 'string') process.env[OMX_STARTUP_CWD_ENV] = previousStartupCwd;
      else delete process.env[OMX_STARTUP_CWD_ENV];
      await rm(cwd, { recursive: true, force: true });
      await rm(startupCwd, { recursive: true, force: true });
    }
  });

  it('restores standalone HUD panes with the packaged CLI entry when argv1 is not the OMX CLI', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-standalone-noncli-hud-'));
    const previousArgv = process.argv;

    try {
      await withMockTmuxFixture(
        'omx-tmux-noncli-standalone-hud-',
        (logPath) => `#!/bin/sh
set -eu
printf '%s\\n' "$*" >> "${logPath}"
case "\${1:-}" in
  split-window)
    echo "%44"
    exit 0
    ;;
  run-shell|select-pane|resize-pane|set-hook)
    exit 0
    ;;
  *)
    exit 0
    ;;
esac
`,
        async ({ logPath }) => {
          process.argv = [previousArgv[0] || 'node', '/tmp/codex-host-binary'];

          const paneId = restoreStandaloneHudPane('%11', cwd);
          assert.equal(paneId, '%44');

          const tmuxLog = await readFile(logPath, 'utf-8');
          assert.match(tmuxLog, /dist\/cli\/omx\.js' hud --watch/);
          assert.doesNotMatch(tmuxLog, /\/tmp\/codex-host-binary' hud --watch/);
          assert.match(tmuxLog, /exec env OMX_TMUX_HUD_OWNER=1 .*hud --watch/);
        },
      );
    } finally {
      process.argv = previousArgv;
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('restores standalone HUD panes with every configured root override forwarded', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-standalone-all-roots-hud-'));
    const previousOmxRoot = process.env.OMX_ROOT;
    const previousOmxStateRoot = process.env.OMX_STATE_ROOT;
    const previousOmxTeamStateRoot = process.env.OMX_TEAM_STATE_ROOT;

    try {
      await withMockTmuxFixture(
        'omx-tmux-all-roots-standalone-hud-',
        (logPath) => `#!/bin/sh
set -eu
printf '%s\\n' "$*" >> "${logPath}"
case "\${1:-}" in
  split-window)
    echo "%44"
    exit 0
    ;;
  run-shell|select-pane|resize-pane|set-hook)
    exit 0
    ;;
  *)
    exit 0
    ;;
esac
`,
        async ({ logPath }) => {
          process.env.OMX_ROOT = "/tmp/boxed root/it's";
          process.env.OMX_STATE_ROOT = "/tmp/state root/it's";
          process.env.OMX_TEAM_STATE_ROOT = "/tmp/team root/it's";

          const paneId = restoreStandaloneHudPane('%11', cwd);
          assert.equal(paneId, '%44');

          const tmuxLog = await readFile(logPath, 'utf-8');
          assert.match(tmuxLog, /OMX_ROOT='\/tmp\/boxed root\/it'\\''s'/);
          assert.match(tmuxLog, /OMX_STATE_ROOT='\/tmp\/state root\/it'\\''s'/);
          assert.match(tmuxLog, /OMX_TEAM_STATE_ROOT='\/tmp\/team root\/it'\\''s'/);
        },
      );
    } finally {
      if (typeof previousOmxRoot === 'string') process.env.OMX_ROOT = previousOmxRoot;
      else delete process.env.OMX_ROOT;
      if (typeof previousOmxStateRoot === 'string') process.env.OMX_STATE_ROOT = previousOmxStateRoot;
      else delete process.env.OMX_STATE_ROOT;
      if (typeof previousOmxTeamStateRoot === 'string') process.env.OMX_TEAM_STATE_ROOT = previousOmxTeamStateRoot;
      else delete process.env.OMX_TEAM_STATE_ROOT;
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('restores standalone HUD panes with OMX_ROOT forwarded and shell-escaped', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-standalone-root-hud-'));
    const previousOmxRoot = process.env.OMX_ROOT;

    try {
      await withMockTmuxFixture(
        'omx-tmux-root-standalone-hud-',
        (logPath) => `#!/bin/sh
set -eu
printf '%s\\n' "$*" >> "${logPath}"
case "\${1:-}" in
  split-window)
    echo "%44"
    exit 0
    ;;
  run-shell|select-pane|resize-pane|set-hook)
    exit 0
    ;;
  *)
    exit 0
    ;;
esac
`,
        async ({ logPath }) => {
          process.env.OMX_ROOT = "/tmp/boxed root/it's/$(literal)";

          const paneId = restoreStandaloneHudPane('%11', cwd);
          assert.equal(paneId, '%44');

          const tmuxLog = await readFile(logPath, 'utf-8');
          assert.match(
            tmuxLog,
            /exec env OMX_TMUX_HUD_OWNER=1 OMX_TMUX_HUD_LEADER_PANE='%11' OMX_ROOT='\/tmp\/boxed root\/it'\\''s\/\$\(literal\)' .*hud --watch/,
          );
        },
      );
    } finally {
      if (typeof previousOmxRoot === 'string') process.env.OMX_ROOT = previousOmxRoot;
      else delete process.env.OMX_ROOT;
      await rm(cwd, { recursive: true, force: true });
    }
  });
});

describe('dismissTrustPromptIfPresent capture shape', () => {
  it('uses visible capture-pane argv without tail flags', async () => {
    const previousAutoTrust = process.env.OMX_TEAM_AUTO_TRUST;
    delete process.env.OMX_TEAM_AUTO_TRUST;
    try {
      await withMockTmuxFixture(
        'omx-tmux-dismiss-trust-visible-capture-',
        (logPath) => `#!/bin/sh
set -eu
printf '%s\n' "$*" >> "${logPath}"
case "$1" in
  capture-pane)
    cat <<'EOF'
Do you trust the contents of this directory?
Press enter to continue
EOF
    exit 0
    ;;
  send-keys)
    exit 0
    ;;
  *)
    exit 0
    ;;
esac
`,
        async ({ logPath }) => {
          assert.equal(dismissTrustPromptIfPresent('omx-team-x', 1), true);
          const log = await readFile(logPath, 'utf-8');
          assert.match(log, /capture-pane -t omx-team-x:1 -p/);
          assert.doesNotMatch(log, /capture-pane -t omx-team-x:1 -p -S/);
        },
      );
    } finally {
      if (typeof previousAutoTrust === 'string') process.env.OMX_TEAM_AUTO_TRUST = previousAutoTrust;
      else delete process.env.OMX_TEAM_AUTO_TRUST;
    }
  });

  it('does not send trust controls to a pane ID reused after capture', async () => {
    const previousAutoTrust = process.env.OMX_TEAM_AUTO_TRUST;
    delete process.env.OMX_TEAM_AUTO_TRUST;
    try {
      await withMockTmuxFixture(
        'omx-tmux-dismiss-trust-pid-reuse-',
        (logPath) => `#!/bin/sh
set -eu
state_dir="$(dirname "${logPath}")"
proof_count_file="$state_dir/proof-count"
printf '%s\n' "$*" >> "${logPath}"
case "$1" in
  list-panes)
    count=0
    if [ -f "$proof_count_file" ]; then count=$(cat "$proof_count_file"); fi
    count=$((count + 1))
    printf '%s' "$count" > "$proof_count_file"
    if [ "$count" -eq 1 ]; then
      printf '%%9\t0\t2000000001\n'
    elif [ "$count" -le 2 ]; then
      printf '%%9\t0\t2000000001\n'
    else
      printf '%%9\t0\t2000000002\n'
    fi
    ;;
  show-option)
    printf 'team:test\n'
    ;;
  capture-pane)
    cat <<'EOF'
Do you trust the contents of this directory?
Press enter to continue
EOF
    ;;
  -V) exit 0 ;;
  send-keys) exit 1 ;;
  *) exit 1 ;;
esac
`,
        async ({ logPath }) => {
          assert.throws(
            () => dismissTrustPromptIfPresent('ignored-session', 1, '%9', 2000000001, 'team:test', '%10'),
            /tmux pane identity changed: %9/,
          );
          const log = await readFile(logPath, 'utf-8');
          assert.match(log, /capture-pane -t %9 -p/);
          assert.doesNotMatch(log, /send-keys -t %9/);
        },
      );
    } finally {
      if (typeof previousAutoTrust === 'string') process.env.OMX_TEAM_AUTO_TRUST = previousAutoTrust;
      else delete process.env.OMX_TEAM_AUTO_TRUST;
    }
  });

  it('fails closed without emitting trust controls when an explicit pane lacks a PID', async () => {
    await withMockTmuxFixture(
      'omx-tmux-dismiss-trust-missing-pid-',
      (logPath) => `#!/bin/sh
printf '%s\\n' "$*" >> "${logPath}"
[ "$1" = "-V" ] && exit 0
exit 1
`,
      async ({ logPath }) => {
        assert.equal(dismissTrustPromptIfPresent('ignored-session', 1, '%9'), false);
        const log = await readFile(logPath, 'utf-8');
        assert.doesNotMatch(log, /capture-pane|send-keys|list-panes/);
      },
    );
  });
});

describe('dismissTrustPromptIfPresent', () => {
  it('returns false when tmux is unavailable', () => {
    withEmptyPath(() => {
      assert.equal(dismissTrustPromptIfPresent('omx-team-x', 1), false);
    });
  });

  it('returns false when OMX_TEAM_AUTO_TRUST is disabled', () => {
    const prev = process.env.OMX_TEAM_AUTO_TRUST;
    process.env.OMX_TEAM_AUTO_TRUST = '0';
    try {
      assert.equal(dismissTrustPromptIfPresent('omx-team-x', 1), false);
    } finally {
      if (typeof prev === 'string') process.env.OMX_TEAM_AUTO_TRUST = prev;
      else delete process.env.OMX_TEAM_AUTO_TRUST;
    }
  });

  it('returns false when OMX_TEAM_AUTO_TRUST is unset (auto-trust enabled) but tmux unavailable', () => {
    const prev = process.env.OMX_TEAM_AUTO_TRUST;
    delete process.env.OMX_TEAM_AUTO_TRUST;
    try {
      withEmptyPath(() => {
        assert.equal(dismissTrustPromptIfPresent('omx-team-x', 1), false);
      });
    } finally {
      if (typeof prev === 'string') process.env.OMX_TEAM_AUTO_TRUST = prev;
    }
  });
});

describe('isWorkerAlive', () => {
  it('does not require pane_current_command to match "codex"', () => {
    withEmptyPath(() => {
      assert.equal(isWorkerAlive('omx-team-x', 1), false);
    });
  });

  it('treats blank persisted pane IDs as absent and uses the compatibility target', async () => {
    await withMockTmuxFixture(
      'omx-blank-pane-fallback-',
      () => `#!/bin/sh
if [ "$1" = "list-panes" ] && [ "$2" = "-t" ]; then printf '0 %s\n' "$PPID"; exit 0; fi
exit 1
`,
      async () => {
        assert.equal(isWorkerAlive('compat-session', 1, ''), true);
        assert.equal(isWorkerAlive('compat-session', 1, '   '), true);
      },
    );
  });

  it('queries each exact pane even when a broad snapshot would return the leader first', async () => {
    await withMockTmuxFixture(
      'omx-worker-liveness-exact-target-',
      (logPath) => `#!/bin/sh
set -eu
printf '%s\n' "$*" >> "${logPath}"
case "$1" in
  display-message)
    case "$4" in
      %21) printf '%%21\t0\t%s\tteam:liveness\n' "$PPID" ;;
      %22) printf '%%22\t0\t%s\tteam:liveness\n' "$PPID" ;;
      *) exit 1 ;;
    esac
    ;;
  list-panes) printf '%%11\t0\t111\n%%21\t0\t%s\n%%22\t0\t%s\n' "$PPID" "$PPID" ;;
  *) exit 1 ;;
esac
`,
      async ({ logPath }) => {
        assert.equal(isWorkerAlive('ignored-session', 1, '%21', process.pid, 'team:liveness'), true);
        assert.equal(isWorkerAlive('ignored-session', 2, '%22', process.pid, 'team:liveness'), true);
        const log = await readFile(logPath, 'utf-8');
        assert.match(log, /display-message -p -t %21/);
        assert.match(log, /display-message -p -t %22/);
        assert.doesNotMatch(log, /list-panes -a/);
      },
    );
  });

  it('treats pane recycle and PID reuse identity mismatches as diagnostics, not death', async () => {
    await withMockTmuxFixture(
      'omx-worker-liveness-reuse-',
      () => `#!/bin/sh
set -eu
case "$1" in
  display-message)
    case "$4" in
      %31) printf '%%31\t0\t999999\tteam:liveness\n' ;;
      %32) printf '%%32\t0\t%s\tteam:replacement\n' "$PPID" ;;
      *) exit 1 ;;
    esac
    ;;
  *) exit 1 ;;
esac
`,
      async () => {
        assert.throws(
          () => isWorkerAlive('ignored-session', 1, '%31', process.pid, 'team:liveness'),
          /worker pane PID changed/,
        );
        assert.throws(
          () => isWorkerAlive('ignored-session', 2, '%32', process.pid, 'team:liveness'),
          /worker pane incarnation changed/,
        );
      },
    );
  });

  it('classifies only missing, dead, or ESRCH exact panes as dead', async () => {
    await withMockTmuxFixture(
      'omx-worker-liveness-gone-',
      () => `#!/bin/sh
set -eu
case "$1" in
  display-message)
    case "$4" in
      %41) echo "can't find pane: %41" >&2; exit 1 ;;
      %42) printf '%%42\t1\t42\tteam:liveness\n' ;;
      %43) printf '%%43\t0\t%s\tteam:liveness\n' "$PPID" ;;
      *) exit 1 ;;
    esac
    ;;
  *) exit 1 ;;
esac
`,
      async () => {
        const originalProcessKill = process.kill;
        process.kill = ((pid: number, signal?: number | NodeJS.Signals) => {
          if (pid === process.pid && signal === 0) {
            const error = new Error('no such process') as NodeJS.ErrnoException;
            error.code = 'ESRCH';
            throw error;
          }
          return originalProcessKill(pid, signal as NodeJS.Signals);
        }) as typeof process.kill;
        try {
          assert.equal(isWorkerAlive('ignored-session', 1, '%41', 41, 'team:liveness'), false);
          assert.equal(isWorkerAlive('ignored-session', 2, '%42', 42, 'team:liveness'), false);
          assert.equal(isWorkerAlive('ignored-session', 3, '%43', process.pid, 'team:liveness'), false);
        } finally {
          process.kill = originalProcessKill;
        }
      },
    );
  });

  it('keeps EPERM and malformed exact identity as diagnostic/live-unknown outcomes', async () => {
    await withMockTmuxFixture(
      'omx-worker-liveness-fail-closed-',
      () => `#!/bin/sh
set -eu
case "$1" in
  display-message)
    case "$4" in
      %51) printf '%%51\t0\t%s\tteam:liveness\n' "$PPID" ;;
      %52) printf '%%leader\t0\t52\tteam:liveness\n' ;;
      %53) printf '%%53\t0\t53\t\n' ;;
      %54) printf '%%54\t1\t54\t\n' ;;
      %55) printf '%%55\t0\t55\tteam:liveness\n' ;;
      %56) printf '%%56\t1\t56\tteam:liveness\n' ;;
      *) exit 2 ;;
    esac
    ;;
  *) exit 1 ;;
esac
`,
      async () => {
        const originalProcessKill = process.kill;
        process.kill = ((pid: number, signal?: number | NodeJS.Signals) => {
          if (pid === process.pid && signal === 0) {
            const error = new Error('permission denied') as NodeJS.ErrnoException;
            error.code = 'EPERM';
            throw error;
          }
          return originalProcessKill(pid, signal as NodeJS.Signals);
        }) as typeof process.kill;
        try {
          assert.equal(isWorkerAlive('ignored-session', 1, '%51', process.pid, 'team:liveness'), true);
          assert.throws(
            () => isWorkerAlive('ignored-session', 2, '%52', 52, 'team:liveness'),
            /worker pane identity changed.*pane_id_changed/,
          );
          assert.throws(
            () => isWorkerAlive('ignored-session', 3, '%53', 53, 'team:liveness'),
            /worker pane incarnation changed.*missing/,
          );
          assert.equal(isWorkerAlive('ignored-session', 4, '%54', 54, 'team:liveness'), false);
          assert.equal(isWorkerAlive('ignored-session', 6, '%56', undefined, 'team:liveness'), false);
          assert.throws(
            () => isWorkerAlive('ignored-session', 5, '%55', 55, 'team:liveness', '%55'),
            /worker pane is HUD target/,
          );
          assert.throws(
            () => isWorkerAlive('ignored-session', 5, '%55', undefined, 'team:liveness', '%55'),
            /worker pane is HUD target/,
          );
          assert.throws(
            () => isWorkerAlive('ignored-session', 5, '%55', 55, undefined, '%55'),
            /worker pane is HUD target/,
          );
          assert.throws(
            () => getWorkerPanePid('ignored-session', 5, '%55', 55, 'team:liveness', '%55'),
            /worker pane is HUD target/,
          );
        } finally {
          process.kill = originalProcessKill;
        }
      },
    );
  });
});

describe('exact global pane proof contract', () => {
  it('matches only exact pane IDs and distinguishes live, dead, and absent rows', async () => {
    const pane13Pid = 13013;
    const pane130Pid = 130130;
    await withMockTmuxFixture(
      'omx-exact-pane-rows-',
      () => `#!/bin/sh
set -eu
case "$1" in
  list-panes)
    printf '%%13\t0\t%s\n%%130\t0\t%s\n%%9\t1\t1\n' "${pane13Pid}" "${pane130Pid}"
    ;;
  show-option)
    printf 'team:rows\n'
    ;;
  display-message)
    case "$4" in
      %13) printf '%%13\t0\t%s\tteam:rows\n' "${pane13Pid}" ;;
      %130) printf '%%130\t0\t%s\tteam:rows\n' "${pane130Pid}" ;;
      *) exit 1 ;;
    esac
    ;;
  *)
    exit 1
    ;;
esac
`,
      async () => {
        assert.deepEqual(readExactPaneProofSync('%1'), { status: 'gone', paneId: '%1', reason: 'absent' });
        assert.deepEqual(readExactPaneProofSync('%9'), { status: 'gone', paneId: '%9', reason: 'dead' });
        assert.deepEqual(readExactPaneProofSync('%404'), { status: 'gone', paneId: '%404', reason: 'absent' });
        assert.deepEqual(await readExactPaneProof('%13'), {
          status: 'live',
          paneId: '%13',
          pid: pane13Pid,
        });
        assert.deepEqual(await readExactPaneProof('%130'), {
          status: 'live',
          paneId: '%130',
          pid: pane130Pid,
        });
        assert.equal(getWorkerPanePid('ignored-session', 1, '%13', pane13Pid, 'team:rows'), pane13Pid);
        assert.equal(getWorkerPanePid('ignored-session', 1, '%130', pane130Pid, 'team:rows'), pane130Pid);
      },
    );
  });

  it('fails closed for command failures, malformed snapshots, and invalid IDs', async () => {
    await withMockTmuxFixture(
      'omx-exact-pane-malformed-',
      () => `#!/bin/sh
set -eu
if [ "$1" = "list-panes" ]; then
  printf '%%1 0 1\n'
fi
`,
      async () => {
        const malformed = readExactPaneProofSync('%1');
        assert.equal(malformed.status, 'unavailable');
        if (malformed.status === 'unavailable') {
          assert.equal(malformed.reason, 'malformed_snapshot');
        }
        const invalid = await readExactPaneProof('not-a-pane');
        assert.equal(invalid.status, 'unavailable');
        if (invalid.status === 'unavailable') {
          assert.equal(invalid.reason, 'invalid_pane_id');
        }
      },
    );

    await withMockTmuxFixture(
      'omx-exact-pane-query-failure-',
      () => `#!/bin/sh
set -eu
if [ "$1" = "list-panes" ]; then
  echo "tmux query failed" >&2
  exit 1
fi
exit 1
`,
      async () => {
        const proof = await readExactPaneProof('%1');
        assert.equal(proof.status, 'unavailable');
        if (proof.status === 'unavailable') {
          assert.equal(proof.reason, 'query_failed');
        }
      },
    );
  });

  it('treats malformed PIDs in dead and unrelated global rows as malformed snapshots', async () => {
    const proofStatePath = join(tmpdir(), `omx-exact-pane-invalid-pid-${process.pid}-${Date.now()}`);
    await withMockTmuxFixture(
      'omx-exact-pane-invalid-pid-',
      () => `#!/bin/sh
set -eu
if [ "$1" = "list-panes" ]; then
  if [ -f "${proofStatePath}" ]; then
    printf '%%1\t0\t2000000001\n%%99\t0\tnot-a-pid\n'
  else
    : > "${proofStatePath}"
    printf '%%1\t0\t2000000001\n%%99\t1\tnot-a-pid\n'
  fi
fi
`,
      async () => {
        const deadRow = readExactPaneProofSync('%1');
        assert.equal(deadRow.status, 'unavailable');
        if (deadRow.status === 'unavailable') assert.equal(deadRow.reason, 'malformed_snapshot');

        const unrelatedRow = await readExactPaneProof('%1');
        assert.equal(unrelatedRow.status, 'unavailable');
        if (unrelatedRow.status === 'unavailable') assert.equal(unrelatedRow.reason, 'malformed_snapshot');
      },
    );
    await rm(proofStatePath, { force: true });
  });

  it('does not fall back to a session target or issue effects for an unproven explicit ID', async () => {
    await withMockTmuxFixture(
      'omx-exact-pane-no-fallback-',
      (logPath) => `#!/bin/sh
set -eu
printf '%s\n' "$*" >> "${logPath}"
case "$1" in
  list-panes)
    printf '%%13\t0\t%s\n' "$PPID"
    ;;
  display-message)
    echo "can't find pane: $4" >&2
    exit 1
    ;;
  *)
    exit 0
    ;;
esac
`,
      async ({ logPath }) => {
        assert.equal(getWorkerPanePid('ignored-session', 1, '%1'), null);
        assert.equal(isWorkerAlive('ignored-session', 1, '%1'), false);
        assert.equal(isWorkerPaneOpen('ignored-session', 1, '%1'), false);
        await assert.rejects(() => sendToWorker('ignored-session', 1, 'check inbox', '%1'), /not proven live/);
        await killWorker('ignored-session', 1, '%1');
        killWorkerByPaneId('%1', 1);
        await killWorkerByPaneIdAsync('%1', 1);

        const log = fs.existsSync(logPath) ? await readFile(logPath, 'utf-8') : '';
        assert.doesNotMatch(log, /list-panes -t ignored-session:1/);
        assert.doesNotMatch(log, /send-keys/);
        assert.doesNotMatch(log, /kill-pane/);
      },
    );
  });

  it('revalidates an explicit pane before every send effect', async () => {
    await withMockTmuxFixture(
      'omx-exact-pane-send-revalidation-',
      (logPath) => `#!/bin/sh
set -eu
state_dir="$(dirname "${logPath}")"
count_file="$state_dir/list-count"
printf '%s\n' "$*" >> "${logPath}"
case "$1" in
  list-panes)
    count=0
    if [ -f "$count_file" ]; then count=$(cat "$count_file"); fi
    count=$((count + 1))
    printf '%s' "$count" > "$count_file"
    if [ "$count" -le 4 ]; then
      printf '%%9\t0\t%s\n' "$PPID"
    fi
    ;;
  show-option)
    printf 'team:test\n'
    ;;
  capture-pane)
    cat <<'EOF'
${READY_HELPER_CAPTURE}
EOF
    ;;
  send-keys)
    ;;
  *)
    exit 1
    ;;
esac
`,
      async ({ logPath }) => {
        await assert.rejects(() => sendToWorker('ignored-session', 1, 'check inbox', '%9', undefined, process.pid, 'team:test', '%10'), /not proven live/);

        const commands = (await readFile(logPath, 'utf-8')).trim().split('\n').filter(Boolean);
        const exactGlobalPaneProof = /^list-panes -a -F #\{pane_id\}\t#\{pane_dead\}\t#\{pane_pid\}$/;
        const effects = commands
          .map((command, index) => ({ command, index }))
          .filter(({ command }) => /^(send-keys|kill-pane) -t %9\b/.test(command));
        assert.ok(effects.length > 0, `expected an explicit pane effect in log:\n${commands.join('\n')}`);
        for (const { command, index } of effects) {
          assert.match(commands[index - 1] ?? '', exactGlobalPaneProof, `fresh proof must immediately precede ${command}`);
        }
        assert.match(commands.join('\n'), /send-keys -t %9 -l -- check inbox/);
        assert.doesNotMatch(commands.join('\n'), /send-keys -t %9 (?:C-m|Enter)/);
      },
    );
  });

  it('pins an explicit pane PID through an adaptive retry and rejects later pane-ID reuse', async () => {
    await withMockTmuxFixture(
      'omx-exact-pane-send-retry-pid-pin-',
      (logPath) => `#!/bin/sh
set -eu
state_dir="$(dirname "${logPath}")"
retry_file="$state_dir/retry"
sent_file="$state_dir/sent"
printf '%s\n' "$*" >> "${logPath}"
case "$1" in
  list-panes)
    if [ -f "$retry_file" ]; then
      printf '%%9\t0\t2000000002\n'

    else
      printf '%%9\t0\t2000000001\n'

    fi
    ;;
  capture-pane)
    if [ -f "$sent_file" ]; then
      cat <<'EOF'
${READY_HELPER_CAPTURE}

› check inbox
EOF
    else
      cat <<'EOF'
${READY_HELPER_CAPTURE}

• Running tests (esc to interrupt)
EOF
    fi
    ;;
  send-keys)
    case "$*" in
      *" -l -- check inbox") : > "$sent_file" ;;
      *" C-u") : > "$retry_file" ;;
    esac
    ;;
  show-option)
    printf 'team:test\n'
    ;;
  *) exit 1 ;;
esac
`,
      async ({ logPath }) => {
        await assert.rejects(
          () => sendToWorker('ignored-session', 1, 'check inbox', '%9', undefined, 2000000001, 'team:test', '%10'),
          /tmux pane identity changed: %9/,
        );
        const commands = await readFile(logPath, 'utf-8');
        assert.match(commands, /send-keys -t %9 C-u/);
        assert.equal(
          (commands.match(/send-keys -t %9 -l -- check inbox/g) || []).length,
          1,
          `the retry must not type into a reused pane:\n${commands}`,
        );
      },
    );
  });

  it('rejects same-ID/PID owner takeover before worker input', async () => {
    await withMockTmuxFixture(
      'omx-exact-pane-send-owner-takeover-',
      (logPath) => `#!/bin/sh
set -eu
state_dir="$(dirname "${logPath}")"
owner_count="$state_dir/owner-count"
printf '%s\n' "$*" >> "${logPath}"
case "$1" in
  list-panes)
    printf '%%9\t0\t%s\n' "$PPID"
    ;;
  show-option)
    count=0
    if [ -f "$owner_count" ]; then count=$(cat "$owner_count"); fi
    count=$((count + 1))
    printf '%s' "$count" > "$owner_count"
    if [ "$count" -eq 1 ]; then printf 'team:expected\n'; else printf 'team:foreign\n'; fi
    ;;
  capture-pane)
    cat <<'EOF'
${READY_HELPER_CAPTURE}
EOF
    ;;
  send-keys)
    ;;
  *) exit 1 ;;
esac
`,
      async ({ logPath }) => {
        await assert.rejects(
          () => sendToWorker('ignored-session', 1, 'check inbox', '%9', undefined, process.pid, 'team:expected', '%10'),
          /team owner changed: %9/,
        );
        const commands = await readFile(logPath, 'utf-8');
        assert.doesNotMatch(commands, /send-keys -t %9/);
      },
    );
  });

  it('rejects an explicit worker target equal to the canonical HUD pane', async () => {
    await assert.rejects(
      () => sendToWorker('ignored-session', 1, 'check inbox', '%9', undefined, process.pid, 'team:expected', '%9'),
      /HUD target: %9/,
    );
  });

  it('revalidates an explicit pane before later kill effects', async () => {
    await withMockTmuxFixture(
      'omx-exact-pane-kill-revalidation-',
      (logPath) => `#!/bin/sh
set -eu
state_dir="$(dirname "${logPath}")"
count_file="$state_dir/list-count"
printf '%s\n' "$*" >> "${logPath}"
case "$1" in
  list-panes)
    count=0
    if [ -f "$count_file" ]; then count=$(cat "$count_file"); fi
    count=$((count + 1))
    printf '%s' "$count" > "$count_file"
    if [ "$count" -le 9 ]; then
      printf '%%9\t0\t%s\n' "$PPID"
    fi
    ;;
  show-option) printf 'team:kill-test\n' ;;
  send-keys|kill-pane)
    ;;
  *)
    exit 1
    ;;
esac
`,
      async ({ logPath }) => {
        await killWorker('ignored-session', 1, '%9', undefined, process.pid, 'team:kill-test');

        const commands = (await readFile(logPath, 'utf-8')).trim().split('\n').filter(Boolean);
        const exactGlobalPaneProof = /^list-panes -a -F #\{pane_id\}\t#\{pane_dead\}\t#\{pane_pid\}$/;
        const effects = commands
          .map((command, index) => ({ command, index }))
          .filter(({ command }) => /^(send-keys|kill-pane) -t %9\b/.test(command));
        assert.ok(effects.length > 0, `expected an explicit pane effect in log:\n${commands.join('\n')}`);
        for (const { command, index } of effects) {
          assert.match(commands[index - 1] ?? '', exactGlobalPaneProof, `fresh proof must immediately precede ${command}`);
        }
        assert.match(commands.join('\n'), /send-keys -t %9 C-c/);
        assert.match(commands.join('\n'), /send-keys -t %9 C-d/);
        assert.doesNotMatch(commands.join('\n'), /kill-pane -t %9/);
      },
    );
  });
  it('pins an explicit pane PID through later control and kill effects', async () => {
    await withMockTmuxFixture(
      'omx-exact-pane-kill-pid-pin-',
      (logPath) => `#!/bin/sh
set -eu
state_dir="$(dirname "${logPath}")"
exit_file="$state_dir/exit"
printf '%s\n' "$*" >> "${logPath}"
case "$1" in
  list-panes)
    if [ -f "$exit_file" ]; then
      printf '%%9\t0\t%s\n' "$((PPID + 1))"
    else
      printf '%%9\t0\t%s\n' "$PPID"
    fi
    ;;
  show-option) printf 'team:kill-test\n' ;;
  send-keys)
    case "$*" in
      *" C-d") : > "$exit_file" ;;
    esac
    ;;
  kill-pane) exit 0 ;;
  *) exit 1 ;;
esac
`,
      async ({ logPath }) => {
        await assert.rejects(
          () => killWorker('ignored-session', 1, '%9', undefined, process.pid, 'team:kill-test'),
          /tmux pane identity changed: %9/,

        );
        const commands = await readFile(logPath, 'utf-8');
        assert.match(commands, /send-keys -t %9 C-c/);
        assert.match(commands, /send-keys -t %9 C-d/);
        assert.doesNotMatch(commands, /kill-pane -t %9/);
      },
    );
  });
  it('uses the pinned liveness proof PID without an unconstrained second proof', async () => {
    await withMockTmuxFixture(
      'omx-exact-pane-kill-liveness-pid-pin-',
      (logPath) => `#!/bin/sh
set -eu
state_dir="$(dirname "${logPath}")"
count_file="$state_dir/list-count"
printf '%s\n' "$*" >> "${logPath}"
case "$1" in
  list-panes)
    count=0
    if [ -f "$count_file" ]; then count=$(cat "$count_file"); fi
    count=$((count + 1))
    printf '%s' "$count" > "$count_file"
    if [ -f "$state_dir/killed" ]; then
      :
    elif [ "$count" -le 12 ]; then
      printf '%%9\t0\t%s\n' "$PPID"
    else
      printf '%%9\t0\t999999999\n'
    fi
    ;;
  show-option) printf 'team:kill-test\n' ;;
  send-keys) ;;
  kill-pane) : > "$state_dir/killed" ;;
  *) exit 1 ;;
esac
`,
      async ({ logPath }) => {
        await killWorker('ignored-session', 1, '%9', undefined, process.pid, 'team:kill-test');
        const commands = await readFile(logPath, 'utf-8');
        assert.match(commands, /send-keys -t %9 C-c/);
        assert.match(commands, /send-keys -t %9 C-d/);
        assert.equal(
          (commands.match(/list-panes -a -F #\{pane_id\}\t#\{pane_dead\}\t#\{pane_pid\}/g) || []).length,
          13,
          `liveness and effects must each use the pinned proof around owner authorization:\n${commands}`,
        );
      },
    );
  });
});

describe('isWsl2', () => {
  it('returns true when WSL_DISTRO_NAME is set', () => {
    const prev = process.env.WSL_DISTRO_NAME;
    process.env.WSL_DISTRO_NAME = 'Ubuntu-22.04';
    try {
      assert.equal(isWsl2(), true);
    } finally {
      if (typeof prev === 'string') process.env.WSL_DISTRO_NAME = prev;
      else delete process.env.WSL_DISTRO_NAME;
    }
  });

  it('returns true when WSL_INTEROP is set and WSL_DISTRO_NAME is absent', () => {
    const prevDistro = process.env.WSL_DISTRO_NAME;
    const prevInterop = process.env.WSL_INTEROP;
    delete process.env.WSL_DISTRO_NAME;
    process.env.WSL_INTEROP = '/run/WSL/8_interop';
    try {
      assert.equal(isWsl2(), true);
    } finally {
      if (typeof prevDistro === 'string') process.env.WSL_DISTRO_NAME = prevDistro;
      else delete process.env.WSL_DISTRO_NAME;
      if (typeof prevInterop === 'string') process.env.WSL_INTEROP = prevInterop;
      else delete process.env.WSL_INTEROP;
    }
  });

  it('returns a boolean without throwing when no WSL env vars are present', () => {
    const prevDistro = process.env.WSL_DISTRO_NAME;
    const prevInterop = process.env.WSL_INTEROP;
    delete process.env.WSL_DISTRO_NAME;
    delete process.env.WSL_INTEROP;
    try {
      assert.equal(typeof isWsl2(), 'boolean');
    } finally {
      if (typeof prevDistro === 'string') process.env.WSL_DISTRO_NAME = prevDistro;
      else delete process.env.WSL_DISTRO_NAME;
      if (typeof prevInterop === 'string') process.env.WSL_INTEROP = prevInterop;
      else delete process.env.WSL_INTEROP;
    }
  });
});

describe('isMsysOrGitBash', () => {
  it('returns true on win32 when MSYSTEM is set', () => {
    assert.equal(isMsysOrGitBash({ MSYSTEM: 'MINGW64' }, 'win32'), true);
  });

  it('returns true on win32 when OSTYPE indicates msys/mingw', () => {
    assert.equal(isMsysOrGitBash({ OSTYPE: 'msys' }, 'win32'), true);
    assert.equal(isMsysOrGitBash({ OSTYPE: 'mingw64' }, 'win32'), true);
  });

  it('returns false outside win32', () => {
    assert.equal(isMsysOrGitBash({ MSYSTEM: 'MINGW64' }, 'linux'), false);
  });
});

describe('translatePathForMsys', () => {
  it('returns original path outside MSYS2/Git Bash', () => {
    assert.equal(translatePathForMsys('C:\\repo\\AGENTS.md', {}, 'linux'), 'C:\\repo\\AGENTS.md');
  });

  it('uses cygpath translation when available', () => {
    const translated = translatePathForMsys(
      'C:\\repo\\AGENTS.md',
      { MSYSTEM: 'MINGW64' },
      'win32',
      () => ({ status: 0, stdout: '/c/repo/AGENTS.md\n', stderr: '', error: undefined, output: [] as string[] }) as any,
    );
    assert.equal(translated, '/c/repo/AGENTS.md');
  });

  it('falls back gracefully when cygpath is unavailable', () => {
    const translated = translatePathForMsys(
      'C:\\repo\\AGENTS.md',
      { MSYSTEM: 'MINGW64' },
      'win32',
      () => ({ status: 1, stdout: '', stderr: 'not found', error: Object.assign(new Error('ENOENT'), { code: 'ENOENT' }), output: [] as string[] }) as any,
    );
    assert.equal(translated, '/c/repo/AGENTS.md');
  });
});

describe('isNativeWindows', () => {
  it('returns true when process.platform is win32 and not WSL2', () => {
    const origPlatform = Object.getOwnPropertyDescriptor(process, 'platform');
    const restoreProcVersion = neutralizeWslProcVersionForNativeWindowsTest();
    const prevDistro = process.env.WSL_DISTRO_NAME;
    const prevInterop = process.env.WSL_INTEROP;
    delete process.env.WSL_DISTRO_NAME;
    delete process.env.WSL_INTEROP;
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true });
    try {
      assert.equal(isNativeWindows(), true);
    } finally {
      restoreProcVersion();
      if (origPlatform) Object.defineProperty(process, 'platform', origPlatform);
      if (typeof prevDistro === 'string') process.env.WSL_DISTRO_NAME = prevDistro;
      else delete process.env.WSL_DISTRO_NAME;
      if (typeof prevInterop === 'string') process.env.WSL_INTEROP = prevInterop;
      else delete process.env.WSL_INTEROP;
    }
  });

  it('returns false when process.platform is win32 but WSL2 is detected', () => {
    const origPlatform = Object.getOwnPropertyDescriptor(process, 'platform');
    const prevDistro = process.env.WSL_DISTRO_NAME;
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true });
    process.env.WSL_DISTRO_NAME = 'Ubuntu-22.04';
    try {
      assert.equal(isNativeWindows(), false);
    } finally {
      if (origPlatform) Object.defineProperty(process, 'platform', origPlatform);
      if (typeof prevDistro === 'string') process.env.WSL_DISTRO_NAME = prevDistro;
      else delete process.env.WSL_DISTRO_NAME;
    }
  });

  it('returns false on win32 when MSYS2/Git Bash is detected', () => {
    const origPlatform = Object.getOwnPropertyDescriptor(process, 'platform');
    const prevMsystem = process.env.MSYSTEM;
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true });
    process.env.MSYSTEM = 'MINGW64';
    try {
      assert.equal(isNativeWindows(), false);
    } finally {
      if (origPlatform) Object.defineProperty(process, 'platform', origPlatform);
      if (typeof prevMsystem === 'string') process.env.MSYSTEM = prevMsystem;
      else delete process.env.MSYSTEM;
    }
  });

  it('returns false on Linux', () => {
    const origPlatform = Object.getOwnPropertyDescriptor(process, 'platform');
    Object.defineProperty(process, 'platform', { value: 'linux', configurable: true });
    try {
      assert.equal(isNativeWindows(), false);
    } finally {
      if (origPlatform) Object.defineProperty(process, 'platform', origPlatform);
    }
  });

  it('returns false on macOS', () => {
    const origPlatform = Object.getOwnPropertyDescriptor(process, 'platform');
    Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true });
    try {
      assert.equal(isNativeWindows(), false);
    } finally {
      if (origPlatform) Object.defineProperty(process, 'platform', origPlatform);
    }
  });
});

describe('enableMouseScrolling', () => {
  it('returns false when tmux is unavailable', () => {
    // When tmux is not on PATH, enableMouseScrolling should gracefully return false
    // rather than throwing, so callers do not need to guard against errors.
    withEmptyPath(() => {
      assert.equal(enableMouseScrolling('omx-team-x'), false);
    });
  });

  it('returns false for empty session target when tmux unavailable', () => {
    withEmptyPath(() => {
      assert.equal(enableMouseScrolling(''), false);
    });
  });

  it('returns false in WSL2 environment when tmux is unavailable', () => {
    // WSL2 path: even with the XT override branch active, the function must
    // return false (not throw) when tmux is not on PATH.
    const prev = process.env.WSL_DISTRO_NAME;
    process.env.WSL_DISTRO_NAME = 'Ubuntu-22.04';
    try {
      withEmptyPath(() => {
        assert.equal(enableMouseScrolling('omx-team-x'), false);
      });
    } finally {
      if (typeof prev === 'string') process.env.WSL_DISTRO_NAME = prev;
      else delete process.env.WSL_DISTRO_NAME;
    }
  });
});

describe('killWorkerByPaneId exact PID guard', () => {
  it('skips kill when workerPaneId matches leaderPaneId before tmux is called', () => {
    withEmptyPath(() => {
      assert.doesNotThrow(() => killWorkerByPaneId('%5', 5, '%5'));
    });
  });

  it('requires a positive expected PID for an explicit direct pane kill', () => {
    withEmptyPath(() => {
      assert.doesNotThrow(() => killWorkerByPaneId('%5'));
      assert.doesNotThrow(() => killWorkerByPaneId('%5', 0));
      assert.doesNotThrow(() => killWorkerByPaneId('%5', -1));
    });
  });

  it('keeps blank pane IDs as no-effect compatibility values', () => {
    withEmptyPath(() => {
      assert.doesNotThrow(() => killWorkerByPaneId('', 5));
      assert.doesNotThrow(() => killWorkerByPaneId('   ', 5));
    });
  });

  it('does not kill a recycled pane ID when its current PID differs from the frozen PID', async () => {
    await withMockTmuxFixture(
      'omx-direct-kill-recycled-sync-',
      (logPath) => `#!/bin/sh
printf '%s\\n' "$*" >> "${logPath}"
if [ "$1" = "list-panes" ]; then
  printf '%%5\t0\t222\n'
elif [ "$1" = "show-option" ]; then
  printf 'team:expected\n'
fi
`,
      async ({ logPath }) => {
        killWorkerByPaneId('%5', 111, undefined, 'team:expected', '%6');
        const log = await readFile(logPath, 'utf-8');
        assert.match(log, /list-panes -a/);
        assert.doesNotMatch(log, /kill-pane -t %5/);
      },
    );
  });

  it('does not kill a recycled pane ID asynchronously when its current PID differs from the frozen PID', async () => {
    await withMockTmuxFixture(
      'omx-direct-kill-recycled-async-',
      (logPath) => `#!/bin/sh
printf '%s\\n' "$*" >> "${logPath}"
if [ "$1" = "list-panes" ]; then
  printf '%%5\t0\t222\n'
elif [ "$1" = "show-option" ]; then
  printf 'team:expected\n'
fi
`,
      async ({ logPath }) => {
        await killWorkerByPaneIdAsync('%5', 111, undefined, 'team:expected', '%6');
        const log = await readFile(logPath, 'utf-8');
        assert.match(log, /list-panes -a/);
        assert.doesNotMatch(log, /kill-pane -t %5/);
      },
    );
  });
  it('rejects unbound, HUD, and owner-taken-over direct kill targets without effects', async () => {
    await withMockTmuxFixture(
      'omx-direct-kill-owner-hud-',
      (logPath) => `#!/bin/sh
printf '%s\\n' "$*" >> "${logPath}"
case "$1" in
  list-panes) printf '%%5\\t0\\t111\\n' ;;
  show-option) printf 'team:foreign\\n' ;;
esac`,
      async ({ logPath }) => {
        killWorkerByPaneId('%5', 111);
        killWorkerByPaneId('%5', 111, undefined, 'team:expected', '%5');
        killWorkerByPaneId('%5', 111, undefined, 'team:expected', '%6');
        assert.doesNotMatch(await readFile(logPath, 'utf8'), /kill-pane/);
      },
    );
  });

});

describe('sleepFractionalSeconds', () => {
  it('uses ceil(ms) so sub-millisecond positive values still sleep', () => {
    const calls: number[] = [];
    const captureSleep = (ms: number): void => {
      calls.push(ms);
    };

    sleepFractionalSeconds(0.1, captureSleep);
    sleepFractionalSeconds(0.0001, captureSleep);

    assert.deepEqual(calls, [100, 1]);
  });

  it('ignores invalid values and clamps extreme sleeps to 60s max', () => {
    const calls: number[] = [];
    const captureSleep = (ms: number): void => {
      calls.push(ms);
    };

    sleepFractionalSeconds(0, captureSleep);
    sleepFractionalSeconds(-1, captureSleep);
    sleepFractionalSeconds(NaN, captureSleep);
    sleepFractionalSeconds(Number.POSITIVE_INFINITY, captureSleep);
    sleepFractionalSeconds(999_999, captureSleep);

    assert.deepEqual(calls, [60_000]);
  });
});

describe('enableMouseScrolling scroll and copy setup (issue #206)', () => {
  it('returns false gracefully when scroll-copy setup fails because tmux is unavailable', () => {
    // With empty PATH the initial "mouse on" call fails, so the function returns
    // false before any binding calls are made. No throw must occur.
    withEmptyPath(() => {
      assert.equal(enableMouseScrolling('omx-team-x'), false);
    });
  });

  it('does not throw when WSL2 env is set and tmux is unavailable (regression + #206)', () => {
    const prev = process.env.WSL_DISTRO_NAME;
    process.env.WSL_DISTRO_NAME = 'Ubuntu-22.04';
    try {
      withEmptyPath(() => {
        assert.doesNotThrow(() => enableMouseScrolling('omx-team-x'));
      });
    } finally {
      if (typeof prev === 'string') process.env.WSL_DISTRO_NAME = prev;
      else delete process.env.WSL_DISTRO_NAME;
    }
  });
});


describe('enableMouseScrolling session scoping (issue #817)', () => {
  it('only applies session-scoped tmux options and does not mutate global bindings or terminal-overrides', async () => {
    await withMockTmuxFixture(
      'omx-tmux-enable-mouse-scope-',
      (tmuxLogPath) => `#!/bin/sh
printf '%s\n' "$*" >> "${tmuxLogPath}"
case "$1" in
  show-options)
    if [ "$2" = "-gv" ] && [ "$3" = "-t" ] && [ "$4" = "omx-team-x" ] && [ "$5" = "mode-style" ]; then
      printf '%s\n' 'bg=yellow,fg=black,underscore'
      exit 0
    fi
    exit 1
    ;;
  set-option)
    if [ "$2" = "-t" ]; then
      exit 0
    fi
    exit 1
    ;;
  *)
    exit 0
    ;;
esac
`,
      async ({ logPath }) => {
        assert.equal(enableMouseScrolling('omx-team-x'), true);
        const tmuxLog = await readFile(logPath, 'utf-8');
        assert.match(tmuxLog, /set-option -t omx-team-x mouse on/);
        assert.match(tmuxLog, /set-option -t omx-team-x set-clipboard on/);
        assert.match(
          tmuxLog,
          /set-option -t omx-team-x mode-style bg=yellow,fg=black,underscore,nounderscore,nodouble-underscore,nocurly-underscore,nodotted-underscore,nodashed-underscore/,
        );
        assert.doesNotMatch(tmuxLog, /bind-key/);
        assert.doesNotMatch(tmuxLog, /terminal-overrides/);
      },
    );
  });

  it('requires a fresh caller authorization before every post-sleep session mouse and copy-mode operation', async () => {
    await withMockTmuxFixture(
      'omx-tmux-enable-mouse-reproof-',
      (tmuxLogPath) => `#!/bin/sh
printf '%s\n' "$*" >> "${tmuxLogPath}"
case "$1" in
  show-options) printf '%s\n' 'bg=yellow,fg=black,underscore' ;;
  set-option) exit 0 ;;
esac
`,
      async ({ logPath }) => {
        let authorizations = 0;
        assert.equal(enableMouseScrolling('omx-team-x', () => { authorizations += 1; }), true);
        const effects = (await readFile(logPath, 'utf-8')).trim().split('\n').filter(Boolean);
        assert.equal(authorizations, effects.length);
        assert.ok(authorizations > 2, 'copy-mode reads and mutations must not share a mouse proof');
      },
    );
  });
});

describe('mitigateCopyModeUnderlineArtifacts', () => {
  it('best-effort sanitizes copy-mode style options without requiring global tmux changes', async () => {
    await withMockTmuxFixture(
      'omx-tmux-sanitize-copy-style-',
      (tmuxLogPath) => `#!/bin/sh
printf '%s\n' "$*" >> "${tmuxLogPath}"
case "$1" in
  show-options)
    if [ "$2" = "-gv" ] && [ "$3" = "-t" ] && [ "$4" = "omx-team-x" ] && [ "$5" = "mode-style" ]; then
      printf '%s\n' 'bg=yellow,fg=black,underscore'
      exit 0
    fi
    if [ "$2" = "-gv" ] && [ "$3" = "-t" ] && [ "$4" = "omx-team-x" ] && [ "$5" = "copy-mode-selection-style" ]; then
      printf '%s\n' 'fg=white,bg=blue,curly-underscore'
      exit 0
    fi
    exit 1
    ;;
  set-option)
    if [ "$2" = "-t" ]; then
      exit 0
    fi
    exit 1
    ;;
  *)
    exit 0
    ;;
esac
`,
      async ({ logPath }) => {
        assert.equal(mitigateCopyModeUnderlineArtifacts('omx-team-x'), true);
        const tmuxLog = await readFile(logPath, 'utf-8');
        assert.match(
          tmuxLog,
          /set-option -t omx-team-x mode-style bg=yellow,fg=black,underscore,nounderscore,nodouble-underscore,nocurly-underscore,nodotted-underscore,nodashed-underscore/,
        );
        assert.match(
          tmuxLog,
          /set-option -t omx-team-x copy-mode-selection-style fg=white,bg=blue,curly-underscore,nounderscore,nodouble-underscore,nocurly-underscore,nodotted-underscore,nodashed-underscore/,
        );
        assert.doesNotMatch(tmuxLog, /set-option -g/);
      },
    );
  });
});

describe('killWorker leader pane guard', () => {
  it('returns immediately when workerPaneId matches leaderPaneId', () => {
    // Guard fires before any tmux send-keys call, so no error even with empty PATH.
    withEmptyPath(() => {
      assert.doesNotThrow(() => killWorker('omx-team-x:0', 1, '%5', '%5'));
    });
  });

  it('does not send control keys when a differing explicit pane ID cannot be proven live', () => {
    // The leader guard does not fire, but global proof failure remains fail-closed.
    withEmptyPath(() => {
      assert.doesNotThrow(() => killWorker('omx-team-x:0', 1, '%5', '%6'));
    });
  });

  it('does not send control keys without a leader guard when proof is unavailable', () => {
    withEmptyPath(() => {
      assert.doesNotThrow(() => killWorker('omx-team-x:0', 1, '%5'));
    });
  });
});

describe('teardownWorkerPanes shared primitive', () => {
  it('excludes leader and hud panes in shared pane-kill primitive', async () => {
    await withMockTmuxFixture(
      'omx-tmux-teardown-',
      (logPath) => `#!/bin/sh
set -eu
printf '%s\n' "$*" >> "${logPath}"
case "$1" in
  list-panes)
    if [ ! -f "${logPath}.dead" ]; then
      printf '%%3\t0\t%s\n' "$PPID"
    fi
    ;;
  kill-pane)
    : > "${logPath}.dead"
    ;;
  *)
    exit 0
    ;;
esac`,
      async ({ logPath }) => {
        const summary = await teardownWorkerPanes(['%1', '%2', '%3'], {
          leaderPaneId: '%1',
          hudPaneId: '%2',
          graceMs: 1,
          expectedPanePids: { '%3': process.pid },
        });

        assert.equal(summary.excluded.leader, 1);
        assert.equal(summary.excluded.hud, 1);
        assert.equal(summary.kill.attempted, 1);
        assert.equal(summary.kill.succeeded, 1);
        const log = await readFile(logPath, 'utf-8');
        assert.match(log, /kill-pane -t %3/);
        assert.doesNotMatch(log, /kill-pane -t %1/);
        assert.doesNotMatch(log, /kill-pane -t %2/);
      },
    );
  });

  it('treats an exit-zero kill as unresolved when the pane ID is freshly reused', async () => {
    await withMockTmuxFixture(
      'omx-tmux-teardown-reused-pane-',
      (logPath) => `#!/bin/sh
set -eu
printf '%s\n' "$*" >> "${logPath}"
case "$1" in
  list-panes)
    if [ -f "${logPath}.killed" ]; then
      printf '%%77\t0\t7702\n'
    else
      printf '%%77\t0\t7701\n'
    fi
    ;;
  kill-pane)
    : > "${logPath}.killed"
    ;;
esac`,
      async ({ logPath }) => {
        const summary = await teardownWorkerPanes(['%77'], { graceMs: 1, expectedPanePids: { '%77': 7701 } });
        assert.equal(summary.kill.attempted, 1);
        assert.equal(summary.kill.succeeded, 0);
        assert.equal(summary.kill.failed, 1);
        assert.deepEqual(summary.kill.failedPaneIds, ['%77']);
        assert.deepEqual(summary.killedPaneIds, []);
        const commands = (await readFile(logPath, 'utf-8')).trim().split('\n');
        assert.deepEqual(commands, [
          'list-panes -a -F #{pane_id}\t#{pane_dead}\t#{pane_pid}',
          'list-panes -a -F #{pane_id}\t#{pane_dead}\t#{pane_pid}',
          'kill-pane -t %77',
          'list-panes -a -F #{pane_id}\t#{pane_dead}\t#{pane_pid}',
        ]);
      },
    );
  });

  it('stops at the first unavailable proof without killing a later live candidate', async () => {
    await withMockTmuxFixture(
      'omx-tmux-teardown-proof-unavailable-',
      (logPath) => {
        const proofStatePath = `${logPath}.proof-state`;
        return `#!/bin/sh
set -eu
printf '%s\n' "$*" >> "${logPath}"
if [ "$1" = "list-panes" ]; then
  if [ -f "${proofStatePath}" ]; then
    printf '%%405\t0\t%s\n' "$$"
  else
    : > "${proofStatePath}"
    echo "tmux unavailable" >&2
    exit 1
  fi
fi
exit 0
`;
      },
      async ({ logPath }) => {
        const summary = await teardownWorkerPanes(['%404', '%405'], { graceMs: 1 });
        assert.equal(summary.kill.attempted, 0);
        assert.deepEqual(summary.provenGonePaneIds, []);
        assert.deepEqual(summary.proofUnavailable.map((proof) => proof.paneId), ['%404']);
        const commands = (await readFile(logPath, 'utf-8')).trim().split('\n').filter(Boolean);
        assert.deepEqual(commands, ['list-panes -a -F #{pane_id}\t#{pane_dead}\t#{pane_pid}']);
      },
    );
  });

  it('distinguishes proven-gone panes from target command failures', async () => {
    await withMockTmuxFixture(
      'omx-tmux-teardown-proof-outcomes-',
      (logPath) => `#!/bin/sh
set -eu
printf '%s\n' "$*" >> "${logPath}"
case "$1" in
  list-panes)
    printf '%%405\t0\t%s\n' "$PPID"
    ;;
  kill-pane)
    echo "target command failed" >&2
    exit 1
    ;;
  *)
    exit 0
    ;;
esac
`,
      async ({ logPath }) => {
        const summary = await teardownWorkerPanes(['%404', '%405'], { graceMs: 1, expectedPanePids: { '%405': process.pid } });
        assert.equal(summary.kill.attempted, 1);
        assert.equal(summary.kill.succeeded, 0);
        assert.equal(summary.kill.failed, 1);
        assert.deepEqual(summary.provenGonePaneIds, ['%404']);
        assert.deepEqual(summary.proofUnavailable, []);
        assert.deepEqual(summary.kill.failedPaneIds, ['%405']);
        const log = await readFile(logPath, 'utf-8');
        assert.doesNotMatch(log, /kill-pane -t %404/);
        assert.match(log, /kill-pane -t %405/);
      },
    );
  });
});

describe('leader mailbox-only boundary', () => {
  it('does not export direct leader pane injection helper', () => {
    assert.equal('sendToLeaderPane' in tmuxSessionModule, false);
  });
});

describe('exact pane PID authority regressions', () => {
  it('ignores an unrelated PID-less pane while requiring the matched target PID', async () => {
    await withMockTmuxFixture(
      'omx-exact-pane-empty-unrelated-',
      () => `#!/bin/sh
set -eu
if [ "$1" = "list-panes" ]; then
  printf '%%42\t0\t4242\n%%99\t0\t\n'
fi
`,
      async () => {
        const proof = await readExactPaneProof('%42');
        assert.deepEqual(proof, { status: 'live', paneId: '%42', pid: 4242 });
        const emptyTarget = await readExactPaneProof('%99');
        assert.equal(emptyTarget.status, 'unavailable');
        if (emptyTarget.status === 'unavailable') assert.equal(emptyTarget.reason, 'malformed_snapshot');
      },
    );
  });

  it('retains a live pane as unresolved teardown debt when no positive PID was persisted', async () => {
    await withMockTmuxFixture(
      'omx-teardown-pid-missing-',
      (logPath) => `#!/bin/sh
printf '%s\\n' "$*" >> "${logPath}"
if [ "$1" = "list-panes" ]; then printf '%%42\\t0\\t4242\\n'; fi`,
      async ({ logPath }) => {
        const summary = await teardownWorkerPanes(['%42'], { graceMs: 1 });
        assert.equal(summary.kill.attempted, 0);
        assert.deepEqual(summary.proofUnavailable.map((proof) => proof.paneId), ['%42']);
        assert.doesNotMatch(await readFile(logPath, 'utf8'), /kill-pane/);
      },
    );
  });

  it('does not kill a stale pane ID whose live PID differs from persisted identity', async () => {
    await withMockTmuxFixture(
      'omx-teardown-pid-changed-',
      (logPath) => `#!/bin/sh
set -eu
printf '%s\n' "$*" >> "${logPath}"
if [ "$1" = "list-panes" ]; then printf '%%42\t0\t4343\n'; fi
`,
      async ({ logPath }) => {
        const summary = await teardownWorkerPanes(['%42'], {
          graceMs: 1,
          expectedPanePids: { '%42': 4242 },
        });
        assert.deepEqual(summary.proofUnavailable.map((proof) => proof.reason), ['pane_pid_changed']);
        assert.doesNotMatch(await readFile(logPath, 'utf8'), /kill-pane/);
      },
    );
  });

  it('does not kill a replacement pane when owner authorization recycles its ID', async () => {
    await withMockTmuxFixture(
      'omx-teardown-owner-read-pid-reuse-',
      (logPath) => `#!/bin/sh
set -eu
printf '%s\\n' "$*" >> "${logPath}"
case "$1" in
  list-panes)
    if [ -f "${logPath}.owner-read" ]; then
      printf '%%42\\t0\\t4343\\n'
    else
      printf '%%42\\t0\\t4242\\n'
    fi
    ;;
  show-options)
    : > "${logPath}.owner-read"
    echo 'team:owned'
    ;;
esac
`,
      async ({ logPath }) => {
        const summary = await teardownWorkerPanes(['%42'], {
          graceMs: 1,
          expectedPanePids: { '%42': 4242 },
          authorizePaneKill: () => {
            spawnSync('tmux', ['show-options', '-p', '-t', '%42', '@omx_team_pane_owner_id']);
            return true;
          },
        });
        assert.deepEqual(summary.proofUnavailable.map((proof) => proof.reason), ['pane_pid_changed']);
        assert.doesNotMatch(await readFile(logPath, 'utf8'), /kill-pane/);
      },
    );
  });

  it('preserves an empty pane_start_command field but rejects a missing trailing field before startup mutation', async () => {
    await withMockTmuxFixture(
      'omx-startup-topology-trailing-field-',
      (logPath) => `#!/bin/sh
set -eu
printf '%s\\n' "$*" >> "${logPath}"
if [ "$1" = "list-panes" ]; then
  case "$*" in
    *"pane_current_command"*) printf '%%11\\tzsh\\t\\n' ;;
    *) printf '%%11\\n' ;;
  esac
fi
`,
      async ({ logPath }) => {
        assert.deepEqual(listPaneIds('leader:0'), ['%11']);
        const log = await readFile(logPath, 'utf8');
        assert.doesNotMatch(log, /set-option|split-window|resize-pane|select-layout|set-window-option|select-pane|send-keys/);
      },
    );

    await withMockTmuxFixture(
      'omx-startup-topology-missing-field-',
      (logPath) => `#!/bin/sh
set -eu
printf '%s\\n' "$*" >> "${logPath}"
if [ "$1" = "list-panes" ]; then printf '%%11\\tzsh\\n'; fi
`,
      async ({ logPath }) => {
        assert.deepEqual(listPaneIds('leader:0'), []);
        const log = await readFile(logPath, 'utf8');
        assert.doesNotMatch(log, /set-option|split-window|resize-pane|select-layout|set-window-option|select-pane|send-keys/);
      },
    );
  });
});
