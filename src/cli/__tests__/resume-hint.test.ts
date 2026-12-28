import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildResumeCommand, extractCodexDirectoryOverride, formatResumeBlock, resolveEffectiveSessionCwd, shellQuote } from '../resume-hint.js';
import { findLatestSession } from '../../session-history/search.js';
import { extractExplicitResumeSessionId, findResumeCodexSubcommandIndex, parseResumeCodexHomeSelection } from '../index.js';
import { type SessionState, writeSessionStart } from '../../hooks/session.js';

const SID = '01a1bee6-529f-7f43-bb86-e85cdc099614';
const SIDE_CHAT_SID = '01a1bee6-529f-7f43-bb86-e85cdc099615';
const LEADER_SID = '01a1bee6-529f-7f43-bb86-e85cdc099616';
const OMX_SID = 'omx-1750000000000-abc123';

async function writeRollout(home: string, name: string, id: string, mtime: number, cwd = '/x'): Promise<void> {
  const path = join(home, 'sessions', '2026', '11', '09', `rollout-${name}.jsonl`);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify({ type: 'session_meta', payload: { id, timestamp: 't', cwd } })}\n`);
  await utimes(path, mtime / 1000, mtime / 1000);
}

function makeSessionState(overrides: Partial<SessionState> = {}): SessionState {
  return {
    session_id: 'test-session',
    started_at: new Date(0).toISOString(),
    cwd: '/test',
    pid: process.pid,
    platform: process.platform,
    ...overrides,
  };
}

describe('resume block formatting', () => {
  it('plain launch uses only codex-native `resume <id>`', () => {
    const out = formatResumeBlock({ sessionId: SID, launchArgs: [], launchCwd: '/p' });
    assert.match(out, new RegExp(`codex-session-id: ${SID}`));
    assert.doesNotMatch(out, /\[omx\] omx-session-id:/);
    assert.match(out, new RegExp(`^  omx resume ${SID}$`, 'm'));
    assert.doesNotMatch(out, /--latest/);
  });

  it('madmax /exit prints isolated state line first, then a command that keeps --madmax/--high from the source cwd', () => {
    const out = formatResumeBlock({
      sessionId: SID,
      launchArgs: ['--madmax', '--high'],
      launchCwd: '/src/proj',
      madmaxStateDir: '/home/u/.omx-runs/run-1',
    });
    const lines = out.trimEnd().split('\n');
    assert.equal(lines[0], '[omx] madmax isolated state: /home/u/.omx-runs/run-1 (source: /src/proj)');
    assert.equal(lines.at(-1), `  cd /src/proj && omx --madmax --high resume ${SID}`);
  });

  it('keeps --low/--medium in the resume command with last reasoning flag winning', () => {
    const hint = (launchArgs: string[]) => formatResumeBlock({ sessionId: SID, launchArgs, launchCwd: '/p' });
    assert.match(hint(['--low']), new RegExp(`^  omx --low resume ${SID}$`, 'm'));
    assert.match(hint(['--medium']), new RegExp(`^  omx --medium resume ${SID}$`, 'm'));
    assert.match(hint(['--high', '--low']), new RegExp(`^  omx --low resume ${SID}$`, 'm'));
  });

  it('worktree variant prints IDs separately, prints the path on its own line, and cds into it', () => {
    const out = formatResumeBlock({
      sessionId: SID,
      omxSessionId: OMX_SID,
      launchArgs: ['--worktree', 'feat-x'],
      launchCwd: '/repo',
      worktree: { path: '/repo.omx-worktrees/feat x', name: 'feat-x' },
    });
    const lines = out.trimEnd().split('\n');
    assert.ok(lines.includes('[omx] worktree: feat-x'), out);
    assert.ok(lines.includes('[omx] path: /repo.omx-worktrees/feat x'), out);
    assert.ok(!lines.some((line) => line.startsWith('[omx] worktree:') && line.includes('(')), out);
    assert.ok(lines.includes(`[omx] codex-session-id: ${SID}`), out);
    assert.ok(lines.includes(`[omx] omx-session-id: ${OMX_SID}`), out);
    assert.match(out, new RegExp(`^  cd '/repo\\.omx-worktrees/feat x' && omx resume ${SID}$`, 'm'));
  });

  it('re-emits model flag but omits project flag for durable homes', () => {
    // When projectLocalHome is false (default after cleanup), --project should not be added
    assert.equal(
      buildResumeCommand({ sessionId: SID, launchArgs: ['--model', 'gpt-5'], launchCwd: '/p', projectLocalHome: false }),
      `omx --model gpt-5 resume ${SID}`,
    );
  });

  it('includes project flag only when explicitly requested (legacy support)', () => {
    // When projectLocalHome is true, --project is added
    assert.equal(
      buildResumeCommand({ sessionId: SID, launchArgs: ['--model', 'gpt-5'], launchCwd: '/p', projectLocalHome: true }),
      `omx --model gpt-5 --project resume ${SID}`,
    );
  });

  it('keeps an explicit --codex-home (absolute) from a resume launch', () => {
    assert.equal(
      buildResumeCommand({ sessionId: SID, launchArgs: ['resume', '--codex-home', 'homes/custom', SID], launchCwd: '/p' }),
      `omx resume --codex-home /p/homes/custom ${SID}`,
    );
    assert.equal(
      buildResumeCommand({ sessionId: SID, launchArgs: ['resume', '--codex-home=/abs/h', SID], launchCwd: '/p' }),
      `omx resume --codex-home /abs/h ${SID}`,
    );
  });

  it('printed --codex-home resume command round-trips through the resume parser', () => {
    const cmd = buildResumeCommand({ sessionId: SID, launchArgs: ['--madmax', 'resume', '--codex-home', '/abs/h', SID], launchCwd: '/p' })!;
    const args = cmd.replace(/^cd \S+ && /, '').split(' ').slice(1);
    assert.ok(findResumeCodexSubcommandIndex(args) >= 0, cmd);
    assert.equal(parseResumeCodexHomeSelection(args).explicitCodexHome, '/abs/h');
    assert.equal(extractExplicitResumeSessionId(args), SID);
  });

  it('without a session id says so and prints the resume --last fallback', () => {
    const out = formatResumeBlock({ sessionId: null, launchArgs: ['--madmax'], launchCwd: '/p' });
    assert.match(out, /No Codex session id was captured/);
    assert.match(out, /^\[omx\] To pick up the newest session in this context, run:$/m);
    assert.match(out, /^  omx resume --last$/m);
    assert.doesNotMatch(out, /resume (null|undefined|'')/);  
    assert.equal(buildResumeCommand({ sessionId: null, launchArgs: [], launchCwd: '/p' }), null);
  });

  it('without a session id in a worktree cds into the worktree for resume --last', () => {
    const out = formatResumeBlock({
      sessionId: null,
      launchArgs: ['--worktree', 'feat-x'],
      launchCwd: '/repo',
      worktree: { path: '/repo.omx-worktrees/feat x', name: 'feat-x' },
    });
    const lines = out.trimEnd().split('\n');
    assert.match(out, /No Codex session id was captured/);
    assert.ok(lines.includes('[omx] worktree: feat-x'), out);
    assert.ok(lines.includes('[omx] path: /repo.omx-worktrees/feat x'), out);
    assert.ok(lines.includes('[omx] To pick up the newest session in this context, run:'), out);
    assert.ok(lines.includes("  cd '/repo.omx-worktrees/feat x' && omx resume --last"), out);
  });

  it('when session owner pid equals current process, still suggests omx resume (normal foreground exit)', () => {
    const out = formatResumeBlock({
      sessionId: SID,
      launchArgs: [],
      launchCwd: '/p',
      ownerInfo: {
        pid: process.pid,  // Current process is about to exit
        platform: process.platform,
        tmuxSessionName: 'omx-detached-session',
        state: makeSessionState(),  // Session state for liveness classification
      },
    });
    assert.match(out, new RegExp(`codex-session-id: ${SID}`));
    assert.match(out, new RegExp(`omx resume ${SID}`));
    assert.doesNotMatch(out, /tmux attach/);
  });

  it('when session owner pid differs from current process and has tmux session, suggests tmux reattach', () => {
    const otherPid = process.ppid;
    const out = formatResumeBlock({
      sessionId: SID,
      launchArgs: [],
      launchCwd: '/p',
      ownerInfo: {
        pid: otherPid,  // Different process (detached owner)
        platform: process.platform,
        tmuxSessionName: 'omx-detached-session',
        state: makeSessionState({ pid: otherPid }),  // Session state for liveness classification
      },
    });
    assert.match(out, new RegExp(`codex-session-id: ${SID}`));
    assert.match(out, /tmux attach -t omx-detached-session/);
    assert.doesNotMatch(out, /omx resume/);
  });

  it('when session owner pid equals current process and no tmux session, still suggests omx resume', () => {
    const out = formatResumeBlock({
      sessionId: SID,
      launchArgs: [],
      launchCwd: '/p',
      ownerInfo: {
        pid: process.pid,  // Current process is about to exit
        platform: process.platform,
        // No tmuxSessionName
        state: makeSessionState(),  // Session state for liveness classification
      },
    });
    assert.match(out, new RegExp(`codex-session-id: ${SID}`));
    assert.match(out, new RegExp(`omx resume ${SID}`));
    assert.doesNotMatch(out, /omx doctor/);
    assert.doesNotMatch(out, /tmux attach/);
  });

  it('when session owner pid differs from current process and no tmux session, suggests omx doctor', () => {
    const otherPid = process.ppid;
    const out = formatResumeBlock({
      sessionId: SID,
      launchArgs: [],
      launchCwd: '/p',
      ownerInfo: {
        pid: otherPid,  // Different process (detached owner)
        platform: process.platform,
        // No tmuxSessionName
        state: makeSessionState({ pid: otherPid }),  // Session state for liveness classification
      },
    });
    assert.match(out, new RegExp(`codex-session-id: ${SID}`));
    assert.match(out, /omx doctor/);
    assert.doesNotMatch(out, /omx resume/);
    assert.doesNotMatch(out, /tmux attach/);
  });

  it('when session owner is dead (stale-dead), always suggests omx resume', () => {
    const out = formatResumeBlock({
      sessionId: SID,
      launchArgs: [],
      launchCwd: '/p',
      ownerInfo: {
        pid: 2147483647,  // Invalid PID that doesn't exist
        platform: process.platform,
        tmuxSessionName: 'omx-detached-session',
        state: makeSessionState({ pid: 2147483647 }),  // Session state with dead pid
      },
    });
    assert.match(out, new RegExp(`codex-session-id: ${SID}`));
    assert.match(out, new RegExp(`omx resume ${SID}`));
    assert.doesNotMatch(out, /tmux attach/);
  });

  it('tmux session name with special characters is properly quoted (detached owner)', () => {
    const otherPid = process.ppid;
    const command = buildResumeCommand({
      sessionId: SID,
      launchArgs: [],
      launchCwd: '/p',
      ownerInfo: {
        pid: otherPid,  // Different process (detached owner)
        platform: process.platform,
        tmuxSessionName: "session-with-'apostrophe",
        state: makeSessionState({ pid: otherPid }),
      },
    });
    // The command should have the tmux binary (possibly resolved to full path) and the session name properly quoted
    assert.ok(command, 'command should not be null');
    // Check for tmux attach with the quoted session name (allowing for path prefix)
    assert.match(command, /tmux attach -t.*apostrophe/);
    assert.match(command, /session-with-/);
  });

  it('when session owner state classifies as dead, suggests omx resume', () => {
    const command = buildResumeCommand({
      sessionId: SID,
      launchArgs: [],
      launchCwd: '/p',
      ownerInfo: {
        pid: 2147483647,  // Invalid PID
        platform: process.platform,
        tmuxSessionName: 'omx-detached-session',
        state: makeSessionState({ pid: 2147483647 }),  // Dead pid
      },
    });
    assert.equal(command, `omx resume ${SID}`);
  });

  it('without ownerInfo state, falls back to omx resume', () => {
    const command = buildResumeCommand({
      sessionId: SID,
      launchArgs: [],
      launchCwd: '/p',
      ownerInfo: {
        pid: process.pid,
        platform: process.platform,
        // No state provided - should fall back to omx resume
      },
    });
    // Without state, should suggest omx resume
    assert.equal(command, `omx resume ${SID}`);
  });

  it('uses psmux when tmux binary is not available on Windows (detached owner)', () => {
    // Test that platform-command resolution works
    const otherPid = process.ppid;
    const command = buildResumeCommand({
      sessionId: SID,
      launchArgs: [],
      launchCwd: '/p',
      ownerInfo: {
        pid: otherPid,  // Different process (detached owner)
        platform: 'win32',  // On Windows, may resolve to psmux
        tmuxSessionName: 'omx-session',
        state: makeSessionState({ pid: otherPid, platform: 'win32' }),
      },
    });
    // On Windows, it should use either 'tmux' or 'psmux' depending on what's available
    // At minimum, it should start with the resolved binary name and 'attach'
    assert.ok(command, 'command should not be null');
    assert.match(command, /(tmux|psmux) attach -t omx-session/);
  });

  it('detached owner without tmux session uses omx doctor', () => {
    // Detached owner without tmux should suggest omx doctor, not omx resume
    const otherPid = process.ppid;
    const command = buildResumeCommand({
      sessionId: SID,
      launchArgs: [],
      launchCwd: '/p',
      ownerInfo: {
        pid: otherPid,  // Different process (detached owner)
        platform: process.platform,
        // No tmuxSessionName
        state: makeSessionState({ pid: otherPid }),  // Different process - will classify as usable
      },
    });
    // Detached owner without tmux should use omx doctor
    assert.equal(command, 'omx doctor');
  });
});

describe('findLatestSession (backs `resume --last`)', () => {
  it('matches a symlinked cwd but skips a newer session in a different directory', async () => {
    const home = await mkdtemp(join(tmpdir(), 'omx-latest-alias-'));
    try {
      const project = join(home, 'project');
      const alias = join(home, 'alias');
      await mkdir(project);
      await symlink(project, alias, 'junction');
      await writeRollout(home, 'ours', 'ours', 1000, alias);
      await writeRollout(home, 'other', 'other', 2000, home);
      const result = await findLatestSession({ codexHomeDirs: [home], cwdFilter: await realpath(project) });
      assert.equal(result?.session_id, 'ours');
    } finally { await rm(home, { recursive: true, force: true }); }
  });

  it('returns null when no sessions exist', async () => {
    const home = await mkdtemp(join(tmpdir(), 'omx-latest-empty-'));
    try {
      assert.equal(await findLatestSession({ codexHomeDirs: [home] }), null);
    } finally { await rm(home, { recursive: true, force: true }); }
  });

  it('filters by cwd to avoid concurrent sessions from other launches', async () => {
    const home = await mkdtemp(join(tmpdir(), 'omx-latest-cwd-filter-'));
    try {
      await mkdir(join(home, 'sessions', '2026', '11', '09'), { recursive: true });
      const path1 = join(home, 'sessions', '2026', '11', '09', 'rollout-1.jsonl');
      const path2 = join(home, 'sessions', '2026', '11', '09', 'rollout-2.jsonl');
      
      // Write session from /project-a with older mtime
      await writeFile(path1, `${JSON.stringify({ type: 'session_meta', payload: { id: 'session-a', timestamp: 't', cwd: '/project-a' } })}
`);
      await utimes(path1, 1000 / 1000, 1000 / 1000);
      
      // Write session from /project-b with newer mtime
      await writeFile(path2, `${JSON.stringify({ type: 'session_meta', payload: { id: 'session-b', timestamp: 't', cwd: '/project-b' } })}
`);
      await utimes(path2, 2000 / 1000, 2000 / 1000);
      
      // Without filter, should pick newest (session-b)
      const noFilter = await findLatestSession({ codexHomeDirs: [home] });
      assert.equal(noFilter?.session_id, 'session-b');
      
      // With filter for /project-a, should pick session-a even though it's older
      const withFilter = await findLatestSession({ codexHomeDirs: [home], cwdFilter: '/project-a' });
      assert.equal(withFilter?.session_id, 'session-a');
      
      // With filter for non-existent cwd, should return null
      const noMatch = await findLatestSession({ codexHomeDirs: [home], cwdFilter: '/project-c' });
      assert.equal(noMatch, null);
    } finally { await rm(home, { recursive: true, force: true }); }
  });

  it('extractCodexDirectoryOverride: extracts -C or --cd flags from args', () => {
    // Should extract -C flag with value
    assert.equal(extractCodexDirectoryOverride(['-C', '/other/dir', 'launch']), '/other/dir');
    
    // Should extract --cd flag with value
    assert.equal(extractCodexDirectoryOverride(['--cd', '/override', 'launch']), '/override');
    
    // Should extract --cd=value syntax
    assert.equal(extractCodexDirectoryOverride(['--cd=/path', 'launch']), '/path');
    
    // Should return undefined if no override
    assert.equal(extractCodexDirectoryOverride(['launch']), undefined);
    
    // Should return undefined if flag has no value
    assert.equal(extractCodexDirectoryOverride(['-C']), undefined);
  });

  it('resolveEffectiveSessionCwd: returns worktree path, then -C override, then launch cwd', () => {
    // When worktree is disabled and no override, should return launch cwd
    assert.equal(resolveEffectiveSessionCwd('/launch/cwd', false, undefined, undefined), '/launch/cwd');
    
    // When -C override is used but no worktree, should return override path
    assert.equal(resolveEffectiveSessionCwd('/launch/cwd', false, undefined, '/override/dir'), '/override/dir');
    
    // When worktree is enabled, should return worktree path (takes precedence over -C)
    assert.equal(resolveEffectiveSessionCwd('/launch/cwd', true, '/worktree/path', '/override/dir'), '/worktree/path');
    
    // When worktree is disabled and worktree path is undefined, should return launch cwd
    assert.equal(resolveEffectiveSessionCwd('/launch/cwd', false, undefined), '/launch/cwd');
  });

  it('worktree filter: findLatestSession picks correct session when filtering by effective cwd', async () => {
    const home = await mkdtemp(join(tmpdir(), 'omx-worktree-effective-cwd-'));
    try {
      await mkdir(join(home, 'sessions', '2026', '11', '09'), { recursive: true });
      const path1 = join(home, 'sessions', '2026', '11', '09', 'rollout-1.jsonl');
      const path2 = join(home, 'sessions', '2026', '11', '09', 'rollout-2.jsonl');
      
      // Write session from original launch cwd with older mtime
      await writeFile(path1, `${JSON.stringify({ type: 'session_meta', payload: { id: 'session-launch', timestamp: 't', cwd: '/repo' } })}
`);
      await utimes(path1, 1000 / 1000, 1000 / 1000);
      
      // Write session from worktree cwd with newer mtime (simulates a worktree launch)
      await writeFile(path2, `${JSON.stringify({ type: 'session_meta', payload: { id: 'session-worktree', timestamp: 't', cwd: '/repo/.omx-worktrees/feat-x' } })}
`);
      await utimes(path2, 2000 / 1000, 2000 / 1000);
      
      // Critical: If code reverts to using launchCwd instead of effectiveCwdForSession,
      // it would find session-launch instead of the correct session-worktree
      const effectiveCwd = resolveEffectiveSessionCwd('/repo', true, '/repo/.omx-worktrees/feat-x');
      const found = await findLatestSession({ codexHomeDirs: [home], cwdFilter: effectiveCwd });
      assert.equal(found?.session_id, 'session-worktree', 'must find session created in worktree cwd when filtering by effective cwd');
      
      // Verify the other case: when filtering by launch cwd, find the launch session
      const launchSession = await findLatestSession({ codexHomeDirs: [home], cwdFilter: '/repo' });
      assert.equal(launchSession?.session_id, 'session-launch', 'should find session-launch when filtering by launch cwd');
    } finally { await rm(home, { recursive: true, force: true }); }
  });

  it('picks the newest of several sessions across homes', async () => {
    const a = await mkdtemp(join(tmpdir(), 'omx-latest-a-'));
    const b = await mkdtemp(join(tmpdir(), 'omx-latest-b-'));
    try {
      await writeRollout(a, '1-old', 'old', 1_000_000);
      await writeRollout(a, '2-mid', 'mid', 2_000_000);
      await writeRollout(b, '3-new', 'new', 3_000_000);
      assert.equal((await findLatestSession({ codexHomeDirs: [a, b] }))?.session_id, 'new');
      assert.equal((await findLatestSession({ codexHomeDirs: [a] }))?.session_id, 'mid');
      assert.equal(await findLatestSession({ codexHomeDirs: [a, b], modifiedSinceMs: 4_000_000 }), null);
    } finally {
      await rm(a, { recursive: true, force: true });
      await rm(b, { recursive: true, force: true });
    }
  });

  it('finds session persisted from runtime home to durable home', async () => {
    const runtime = await mkdtemp(join(tmpdir(), 'omx-latest-runtime-'));
    const durable = await mkdtemp(join(tmpdir(), 'omx-latest-durable-'));
    try {
      // Write session to runtime home
      await writeRollout(runtime, 'sess1', 'sess1-id', 1_000_000);
      assert.equal((await findLatestSession({ codexHomeDirs: [runtime, durable] }))?.session_id, 'sess1-id');
      
      // Remove from runtime (simulate cleanup) and add to durable with newer mtime
      await rm(join(runtime, 'sessions'), { recursive: true, force: true });
      await writeRollout(durable, 'sess1', 'sess1-id', 2_000_000);
      
      // Should still find it in durable home
      assert.equal((await findLatestSession({ codexHomeDirs: [runtime, durable] }))?.session_id, 'sess1-id');
    } finally {
      await rm(runtime, { recursive: true, force: true });
      await rm(durable, { recursive: true, force: true });
    }
  });
});

describe('omx launch exit output (fake codex, isolated HOME)', () => {
  function run(args: string[], wd: string, fakeBin: string, extra: Record<string, string> = {}) {
    const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
    return spawnSync(process.execPath, [join(repoRoot, 'dist', 'cli', 'omx.js'), ...args], {
      cwd: wd,
      encoding: 'utf-8',
      env: {
        ...process.env,
        HOME: join(wd, 'home'),
        CODEX_HOME: join(wd, 'home', '.codex'),
        OMX_RUNS_DIR: join(wd, 'runs'),
        PATH: `${fakeBin}:${process.env.PATH ?? ''}`,
        OMX_AUTO_UPDATE: '0',
        OMX_NOTIFY_FALLBACK: '0',
        OMX_HOOK_DERIVED_SIGNALS: '0',
        OMX_LAUNCH_POLICY: 'direct',
        ...extra,
      },
    });
  }

  async function setup(writeSession: boolean, exitCode = 0) {
    const wd = await mkdtemp(join(tmpdir(), 'omx-exit-block-'));
    const fakeBin = join(wd, 'bin');
    await mkdir(fakeBin, { recursive: true });
    await mkdir(join(wd, 'home', '.codex'), { recursive: true });
    const script = writeSession
      ? `mkdir -p "$CODEX_HOME/sessions/2026/11/09"\nprintf '{"type":"session_meta","payload":{"id":"${SID}","cwd":"%s"}}\\n' "$PWD" > "$CODEX_HOME/sessions/2026/11/09/rollout-a.jsonl"\nexit ${exitCode}\n`
      : `exit ${exitCode}\n`;
    await writeFile(join(fakeBin, 'codex'), `#!/bin/sh\n${script}`, { mode: 0o755 });
    return { wd, fakeBin };
  }

  async function initGitFixture(wd: string): Promise<void> {
    await writeFile(join(wd, 'README.md'), '# fixture\n');
    for (const args of [
      ['init', '-q'],
      ['config', 'user.email', 'test@example.com'],
      ['config', 'user.name', 'test'],
      ['config', 'commit.gpgsign', 'false'],
      ['add', 'README.md'],
      ['commit', '-qm', 'init'],
    ]) {
      const r = spawnSync('git', args, { cwd: wd, encoding: 'utf-8' });
      if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.error?.message ?? r.stderr}`);
    }
  }

  async function cleanupWorktreeFixture(wd: string): Promise<void> {
    await rm(`${wd}.omx-worktrees`, { recursive: true, force: true });
    await rm(wd, { recursive: true, force: true });
  }

  it('normal /exit prints the resume block with omx resume', async () => {
    const { wd, fakeBin } = await setup(true);
    try {
      const r = run([], wd, fakeBin);
      assert.match(r.stderr, new RegExp(`codex-session-id: ${SID}`), r.stderr);
      assert.match(r.stderr, /^\[omx\] omx-session-id: omx-\d+-[a-z0-9]{6}$/m, r.stderr);
      // Normal foreground launch should print 'omx resume' even when owner is current process
      assert.match(r.stderr, new RegExp(`omx resume ${SID}`));
    } finally { await rm(wd, { recursive: true, force: true }); }
  });

  it('madmax /exit prints the block after the isolated-state line', async () => {
    const { wd, fakeBin } = await setup(true);
    try {
      const r = run(['--madmax', '--high'], wd, fakeBin);
      const stateAt = r.stderr.indexOf('[omx] madmax isolated state:');
      const blockAt = r.stderr.indexOf('codex-session-id:');
      assert.ok(stateAt >= 0 && blockAt > stateAt, r.stderr);
      // Normal foreground launch should print 'omx resume'
      assert.match(r.stderr, new RegExp(`cd /[^ ]+ && omx --madmax --high resume ${SID}`));
    } finally { await rm(wd, { recursive: true, force: true }); }
  });

  it('abnormal child exit still prints the block when a session id is known', async () => {
    const { wd, fakeBin } = await setup(true, 3);
    try {
      const r = run([], wd, fakeBin);
      // Even on abnormal exit, normal foreground launch should print 'omx resume'
      assert.match(r.stderr, new RegExp(`omx resume ${SID}`), r.stderr);
    } finally { await rm(wd, { recursive: true, force: true }); }
  });

  it('no captured session id says so and prints the resume --last fallback', async () => {
    const { wd, fakeBin } = await setup(false);
    try {
      const r = run([], wd, fakeBin);
      assert.match(r.stderr, /No Codex session id was captured/, r.stderr);
      assert.match(r.stderr, /^\[omx\] To pick up the newest session in this context, run:$/m, r.stderr);
      assert.match(r.stderr, /^  omx resume --last$/m, r.stderr);
    } finally { await rm(wd, { recursive: true, force: true }); }
  });

  it('no captured session id in a worktree prints the cd-prefixed resume --last fallback', async () => {
    const { wd, fakeBin } = await setup(false);
    try {
      await initGitFixture(wd);
      const r = run(['-w', 'feat-x'], wd, fakeBin);
      assert.match(r.stderr, /No Codex session id was captured/, r.stderr);
      assert.match(r.stderr, /^\[omx\] worktree: feat-x$/m, r.stderr);
      const pathMatch = r.stderr.match(/^\[omx\] path: (.+)$/m);
      assert.ok(pathMatch, r.stderr);
      const worktreePath = pathMatch[1]!.trim();
      assert.match(worktreePath, /\.omx-worktrees[\\/]launch-feat-x$/, r.stderr);
      assert.ok(
        r.stderr.split('\n').includes(`  cd ${shellQuote(worktreePath)} && omx resume --last`),
        r.stderr,
      );
    } finally { await cleanupWorktreeFixture(wd); }
  });

  it('worktree exit block prints Codex and OMX ids separately and worktree path on its own line', async () => {
    const { wd, fakeBin } = await setup(true);
    try {
      await initGitFixture(wd);
      const r = run(['-w', 'feat-x'], wd, fakeBin);
      assert.match(r.stderr, new RegExp(`codex-session-id: ${SID}`), r.stderr);
      assert.match(r.stderr, /^\[omx\] omx-session-id: omx-\d+-[a-z0-9]{6}$/m, r.stderr);
      assert.match(r.stderr, /^\[omx\] worktree: feat-x$/m, r.stderr);
      const pathMatch = r.stderr.match(/^\[omx\] path: (.+)$/m);
      assert.ok(pathMatch, r.stderr);
      const worktreePath = pathMatch[1]!.trim();
      assert.match(worktreePath, /\.omx-worktrees[\\/]launch-feat-x$/, r.stderr);
      assert.ok(
        r.stderr.split('\n').includes(`  cd ${shellQuote(worktreePath)} && omx resume ${SID}`),
        r.stderr,
      );
    } finally { await cleanupWorktreeFixture(wd); }
  });

  it('resume --last with no sessions errors clearly and does not launch codex', async () => {
    const { wd, fakeBin } = await setup(false);
    const invocationMarker = join(wd, 'codex-invoked');
    try {
      await writeFile(join(fakeBin, 'codex'), `#!/bin/sh\ntouch "${invocationMarker}"\nexit 0\n`, { mode: 0o755 });
      const r = run(['resume', '--last'], wd, fakeBin, {
        OMX_ROOT: '',
        OMX_STATE_ROOT: '',
        OMX_SESSION_ID: '',
      });
      assert.notEqual(r.status, 0);
      assert.match(r.stderr, /no eligible OMX sessions found/, r.stderr);
      await assert.rejects(readFile(invocationMarker), { code: 'ENOENT' });
    } finally { await rm(wd, { recursive: true, force: true }); }
  });

  it('omx resume <uuid> prints the resume block with that id', async () => {
    const { wd, fakeBin } = await setup(false);
    try {
      const r = run(['resume', SID], wd, fakeBin);
      assert.match(r.stderr, new RegExp(`codex-session-id: ${SID}`), r.stderr);
      assert.match(r.stderr, /^\[omx\] omx-session-id: omx-\d+-[a-z0-9]{6}$/m, r.stderr);
      assert.match(r.stderr, new RegExp(`^  omx resume ${SID}$`, 'm'), r.stderr);
    } finally { await rm(wd, { recursive: true, force: true }); }
  });

  it('omx --madmax resume <uuid> prints the madmax cd form', async () => {
    const { wd, fakeBin } = await setup(false);
    try {
      const r = run(['--madmax', 'resume', SID], wd, fakeBin);
      assert.match(r.stderr, new RegExp(`cd /[^ ]+ && omx --madmax resume ${SID}`), r.stderr);
    } finally { await rm(wd, { recursive: true, force: true }); }
  });

  it('omx resume --last prints the resolved session id', async () => {
    const { wd, fakeBin } = await setup(false);
    try {
      const omxSessionId = `omx-${Date.now()}-hint01`;
      await writeSessionStart(wd, omxSessionId, { nativeSessionId: SID });
      await rm(join(wd, '.omx', 'state', 'session.json'));
      const codexHome = join(wd, 'home', '.codex');
      const rollout = join(codexHome, 'sessions', '2026', '11', '09', 'rollout-a.jsonl');
      await mkdir(dirname(rollout), { recursive: true });
      await writeFile(rollout, `${JSON.stringify({ type: 'session_meta', payload: { id: SID, cwd: wd } })}\n`);
      // fake codex touches the rollout so it is newer than the launch start
      await writeFile(join(fakeBin, 'codex'), `#!/bin/sh\ntouch "${rollout}"\nexit 0\n`, { mode: 0o755 });
      const r = run(['resume', '--last'], wd, fakeBin, {
        OMX_ROOT: '',
        OMX_STATE_ROOT: '',
        OMX_SESSION_ID: '',
      });
      assert.match(r.stderr, new RegExp(`codex-session-id: ${SID}`), r.stderr);
      assert.match(r.stderr, /^\[omx\] omx-session-id: omx-\d+-[a-z0-9]{6}$/m, r.stderr);
      assert.match(r.stderr, new RegExp(`omx resume ${SID}`), r.stderr);
    } finally { await rm(wd, { recursive: true, force: true }); }
  });

  it('resumes a side-chat id through its resolved leader session in the exit hint', async () => {
    const { wd, fakeBin } = await setup(false);
    try {
      const rolloutDir = join(wd, 'home', '.codex', 'sessions', '2026', '11', '09');
      await mkdir(rolloutDir, { recursive: true });
      await writeFile(
        join(rolloutDir, `rollout-leader-${LEADER_SID}.jsonl`),
        `${JSON.stringify({ type: 'session_meta', payload: { id: LEADER_SID, session_id: LEADER_SID, cwd: wd } })}\n`,
      );
      await writeFile(
        join(rolloutDir, `rollout-side-${SIDE_CHAT_SID}.jsonl`),
        `${JSON.stringify({
          type: 'session_meta',
          payload: {
            id: SIDE_CHAT_SID,
            session_id: SIDE_CHAT_SID,
            forked_from_id: LEADER_SID,
            attached_thread: true,
            thread_source: 'tui_side_chat',
            cwd: wd,
          },
        })}\n`,
      );
      const r = run(['resume', SIDE_CHAT_SID], wd, fakeBin);
      assert.match(r.stderr, new RegExp(`codex-session-id: ${LEADER_SID}`), r.stderr);
      assert.match(r.stderr, new RegExp(`^  omx resume ${LEADER_SID}$`, 'm'), r.stderr);
      assert.doesNotMatch(r.stderr, new RegExp(`omx resume ${SIDE_CHAT_SID}`), r.stderr);
    } finally { await rm(wd, { recursive: true, force: true }); }
  });

  it('resolves a tracked thread id to its leader session in the exit hint', async () => {
    const { wd, fakeBin } = await setup(false);
    try {
      const stateDir = join(wd, '.omx', 'state');
      await mkdir(stateDir, { recursive: true });
      const now = new Date(0).toISOString();
      await writeFile(
        join(stateDir, 'subagent-tracking.json'),
        JSON.stringify({
          schemaVersion: 1,
          sessions: {
            'omx-session': {
              session_id: 'omx-session',
              leader_thread_id: LEADER_SID,
              updated_at: now,
              threads: {
                [LEADER_SID]: { thread_id: LEADER_SID, kind: 'leader', first_seen_at: now, last_seen_at: now, turn_count: 1 },
                [SIDE_CHAT_SID]: { thread_id: SIDE_CHAT_SID, kind: 'subagent', first_seen_at: now, last_seen_at: now, turn_count: 1 },
              },
            },
          },
        }),
      );
      const r = run(['resume', SIDE_CHAT_SID], wd, fakeBin);
      assert.match(r.stderr, new RegExp(`codex-session-id: ${LEADER_SID}`), r.stderr);
      assert.match(r.stderr, new RegExp(`^  omx resume ${LEADER_SID}$`, 'm'), r.stderr);
      assert.doesNotMatch(r.stderr, new RegExp(`omx resume ${SIDE_CHAT_SID}`), r.stderr);
    } finally { await rm(wd, { recursive: true, force: true }); }
  });

  it('labels an unresolvable side-chat id instead of presenting it as the leader session', async () => {
    const { wd, fakeBin } = await setup(false);
    try {
      const rolloutDir = join(wd, 'home', '.codex', 'sessions', '2026', '11', '09');
      await mkdir(rolloutDir, { recursive: true });
      await writeFile(
        join(rolloutDir, `rollout-side-${SIDE_CHAT_SID}.jsonl`),
        `${JSON.stringify({
          type: 'session_meta',
          payload: {
            id: SIDE_CHAT_SID,
            attached_thread: true,
            thread_source: 'tui_side_chat',
            cwd: wd,
          },
        })}\n`,
      );
      const r = run(['resume', SIDE_CHAT_SID], wd, fakeBin);
      assert.match(r.stderr, new RegExp(`Side-chat/thread id: ${SIDE_CHAT_SID}`), r.stderr);
      assert.match(r.stderr, /side-chat\/thread/i, r.stderr);
      assert.doesNotMatch(r.stderr, new RegExp(`codex-session-id: ${SIDE_CHAT_SID}`), r.stderr);
      assert.match(r.stderr, new RegExp(`^  omx resume ${SIDE_CHAT_SID}$`, 'm'), r.stderr);
    } finally { await rm(wd, { recursive: true, force: true }); }
  });

  it('exit block for project-scoped launch does not include --project flag', async () => {
    const { wd, fakeBin } = await setup(true);
    try {
      const r = run(['--project'], wd, fakeBin);
      // Should print resume block
      assert.match(r.stderr, new RegExp(`codex-session-id: ${SID}`), r.stderr);
      // Normal foreground launch should print 'omx resume'
      assert.match(r.stderr, new RegExp(`omx resume ${SID}`), r.stderr);
      // Should NOT include --project in the resume command
      assert.doesNotMatch(r.stderr, /--project/, r.stderr);
    } finally { await rm(wd, { recursive: true, force: true }); }
  });
});

describe('shellQuote escaping (round-trip through bash)', () => {
  function bashEvalRoundTrip(value: string): string {
    const result = spawnSync('bash', ['-c', `printf %s ${shellQuote(value)}`], { encoding: 'utf-8' });
    return result.stdout;
  }

  it('preserves path with apostrophe', () => {
    const path = "/tmp/user's repo";
    assert.equal(bashEvalRoundTrip(path), path);
  });

  it('preserves model name with apostrophe', () => {
    const modelName = "gpt-4o-mini's variant";
    assert.equal(bashEvalRoundTrip(modelName), modelName);
  });

  it('preserves plain value with apostrophe', () => {
    const value = "don't forget this";
    assert.equal(bashEvalRoundTrip(value), value);
  });

  it('preserves value with multiple apostrophes', () => {
    const value = "it's what's best";
    assert.equal(bashEvalRoundTrip(value), value);
  });
});
