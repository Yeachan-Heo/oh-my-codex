/**
 * Tests for shell command injection hardening in the tmux HUD launcher.
 *
 * The first describe block reproduces the vulnerability that existed when
 * launchTmuxPane() built a command string via template-literal interpolation
 * and passed it to execSync().  The second block verifies the hardened
 * buildTmuxSplitArgs() + shellEscape() approach is safe.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { shellEscape, buildTmuxSplitArgs } from '../index.js';
import { HUD_TMUX_HEIGHT_LINES } from '../constants.js';
import { buildHudWatchCommand } from '../tmux.js';

const runtimePrefix = shellEscape(process.execPath);


// ── Vulnerability demonstration (old code) ──────────────────────────────────

describe('VULNERABILITY – old string-interpolation approach', () => {
  /**
   * Reproduces the exact string construction from the original code:
   *   const cmd  = `node ${omxBin} hud --watch${presetArg}`;
   *   execSync(`tmux split-window -v -l 4 -c "${cwd}" '${cmd}'`);
   */
  function buildOldCommand(cwd: string, omxBin: string, preset?: string): string {
    const presetArg = preset ? ` --preset=${preset}` : '';
    const cmd = `node ${omxBin} hud --watch${presetArg}`;
    return `tmux split-window -v -l ${HUD_TMUX_HEIGHT_LINES} -c "${cwd}" '${cmd}'`;
  }

  it('cwd containing $() is injectable via double-quote context', () => {
    const maliciousCwd = '/tmp/foo"$(touch /tmp/pwned)"bar';
    const shellCmd = buildOldCommand(maliciousCwd, '/usr/bin/omx.js');

    // The double-quoted -c argument lets the shell evaluate $()
    assert.ok(
      shellCmd.includes('-c "/tmp/foo"$(touch /tmp/pwned)"bar"'),
      `Old code passes command substitution unescaped: ${shellCmd}`,
    );
  });

  it('cwd containing backticks is injectable via double-quote context', () => {
    const maliciousCwd = '/tmp/`id>/tmp/leak`';
    const shellCmd = buildOldCommand(maliciousCwd, '/usr/bin/omx.js');

    assert.ok(
      shellCmd.includes('`id>/tmp/leak`'),
      `Old code passes backtick command unescaped: ${shellCmd}`,
    );
  });

  it("omxBin containing single quote breaks out of the '-quoted command", () => {
    const maliciousOmx = "/tmp/it';touch /tmp/pwned;echo '/omx.js";
    const shellCmd = buildOldCommand('/home/user', maliciousOmx);

    // The injected single quote terminates the tmux shell-command argument
    // early, allowing arbitrary commands to follow.
    assert.ok(
      shellCmd.includes("'node /tmp/it';touch /tmp/pwned;echo '/omx.js"),
      `Old code allows single-quote breakout: ${shellCmd}`,
    );
  });
});

// ── Hardened implementation tests ───────────────────────────────────────────

describe('shellEscape', () => {
  it('wraps a plain string in single quotes', () => {
    assert.equal(shellEscape('/usr/bin/node'), "'/usr/bin/node'");
  });

  it('escapes embedded single quotes', () => {
    assert.equal(shellEscape("it's"), "'it'\\''s'");
  });

  it('handles multiple single quotes', () => {
    assert.equal(shellEscape("a'b'c"), "'a'\\''b'\\''c'");
  });

  it('passes through $() literally inside single quotes', () => {
    const escaped = shellEscape('$(whoami)');
    assert.equal(escaped, "'$(whoami)'");
  });

  it('passes through backticks literally inside single quotes', () => {
    const escaped = shellEscape('`id`');
    assert.equal(escaped, "'`id`'");
  });

  it('handles empty string', () => {
    assert.equal(shellEscape(''), "''");
  });
});

describe('buildTmuxSplitArgs – shell injection hardening', () => {
  it('produces correct argv for normal inputs', () => {
    const args = buildTmuxSplitArgs('/home/user/project', '/usr/local/bin/omx.js');
    assert.deepEqual(args, [
      'split-window', '-v', '-l', String(HUD_TMUX_HEIGHT_LINES),
      // split height should come from shared HUD constants
      '-d', '-c', '/home/user/project',
      `exec env OMX_TMUX_HUD_OWNER= OMX_TMUX_HUD_LEADER_PANE='' ${runtimePrefix} '/usr/local/bin/omx.js' hud --watch`,
    ]);
  });

  it('starts HUD watch via exec so tmux shell wrappers cannot accumulate bash processes (#2420)', () => {
    const args = buildTmuxSplitArgs('/home/user/project', '/usr/local/bin/omx.js');
    const cmd = args[7];
    assert.match(cmd, /^exec /);
    assert.doesNotMatch(cmd, /^env /);
  });

  it('cwd is an isolated array element – never shell-interpreted', () => {
    const maliciousCwd = '/tmp/foo"$(touch /tmp/pwned)"bar';
    const args = buildTmuxSplitArgs(maliciousCwd, '/usr/bin/omx.js');

    // cwd is element [5], passed directly to execFileSync as a tmux arg.
    // tmux receives it as a literal string – no shell expansion.
    assert.equal(args[6], maliciousCwd);

    // The shell command (element [6]) does NOT contain cwd at all.
    assert.ok(!args[7].includes(maliciousCwd));
  });

  it('cwd with backticks is isolated from the shell command', () => {
    const maliciousCwd = '/tmp/`id>/tmp/leak`';
    const args = buildTmuxSplitArgs(maliciousCwd, '/usr/bin/omx.js');
    assert.equal(args[6], maliciousCwd);
    assert.ok(!args[7].includes('`id'));
  });

  it("omxBin with single quote is properly escaped in command string", () => {
    const maliciousOmx = "/tmp/it's/omx.js";
    const args = buildTmuxSplitArgs('/home/user', maliciousOmx);
    const cmd = args[7];

    // The single quote must be escaped, not a raw breakout.
    assert.ok(
      cmd.includes("'\\''"),
      `Expected escaped single quote in: ${cmd}`,
    );
    assert.equal(cmd, `exec env OMX_TMUX_HUD_OWNER= OMX_TMUX_HUD_LEADER_PANE='' ${runtimePrefix} '/tmp/it'\\''s/omx.js' hud --watch`);
  });

  it('omxBin with $() is neutralised by single-quote wrapping', () => {
    const maliciousOmx = '/tmp/$(id)/omx.js';
    const args = buildTmuxSplitArgs('/home/user', maliciousOmx);
    const cmd = args[7];

    // Inside single quotes, $() is literal.
    assert.equal(cmd, `exec env OMX_TMUX_HUD_OWNER= OMX_TMUX_HUD_LEADER_PANE='' ${runtimePrefix} '/tmp/$(id)/omx.js' hud --watch`);
  });

  it('omxBin with backticks is neutralised by single-quote wrapping', () => {
    const maliciousOmx = '/tmp/`whoami`/omx.js';
    const args = buildTmuxSplitArgs('/home/user', maliciousOmx);
    const cmd = args[7];

    assert.equal(cmd, `exec env OMX_TMUX_HUD_OWNER= OMX_TMUX_HUD_LEADER_PANE='' ${runtimePrefix} '/tmp/\`whoami\`/omx.js' hud --watch`);
  });

  it("omxBin with ';command' breakout attempt is neutralised", () => {
    const maliciousOmx = "/tmp/x';touch /tmp/pwned;echo '/omx.js";
    const args = buildTmuxSplitArgs('/home/user', maliciousOmx);
    const cmd = args[7];

    // The shell-escape wraps the entire path in single quotes with internal
    // quotes escaped as '\''.  In a POSIX shell the result is a single word;
    // the semicolons never act as command separators.
    //
    // Raw expected value: exec node '/tmp/x'\\'';touch /tmp/pwned;echo '\\''/omx.js' hud --watch
    assert.equal(
      cmd,
      `exec env OMX_TMUX_HUD_OWNER= OMX_TMUX_HUD_LEADER_PANE='' ${runtimePrefix} '/tmp/x'\\'';touch /tmp/pwned;echo '\\''/omx.js' hud --watch`,
    );

    // Both original single quotes are escaped (two '\'' sequences).
    // Each '\'' is: end-quote, backslash-escaped-quote, start-quote
    const escapeCount = (cmd.match(/'\\''/g) || []).length;
    assert.equal(escapeCount, 2, `Expected 2 escape sequences, got ${escapeCount}`);
  });

  it('preset is appended safely', () => {
    const args = buildTmuxSplitArgs('/home/user', '/usr/bin/omx.js', 'minimal');
    const cmd = args[7];
    assert.ok(cmd.endsWith('--preset=minimal'));
  });

  it('absent preset produces no --preset flag', () => {
    const args = buildTmuxSplitArgs('/home/user', '/usr/bin/omx.js');
    const cmd = args[7];
    assert.ok(!cmd.includes('--preset'));
  });

  it('invalid preset is dropped (defense in depth)', () => {
    const args = buildTmuxSplitArgs(
      '/home/user',
      '/usr/bin/omx.js',
      'minimal;touch /tmp/pwned',
    );
    const cmd = args[7];
    assert.equal(cmd, `exec env OMX_TMUX_HUD_OWNER= OMX_TMUX_HUD_LEADER_PANE='' ${runtimePrefix} '/usr/bin/omx.js' hud --watch`);
    assert.ok(!cmd.includes('--preset='));
  });

  it('prepends OMX_SESSION_ID when provided', () => {
    const args = buildTmuxSplitArgs('/home/user', '/usr/bin/omx.js', 'focused', 'sess-managed');
    const cmd = args[7];
    assert.equal(cmd, `exec env OMX_SESSION_ID='sess-managed' OMX_TMUX_HUD_OWNER= OMX_TMUX_HUD_LEADER_PANE='' ${runtimePrefix} '/usr/bin/omx.js' hud --watch --preset=focused`);
  });

  it('forwards OMX_ROOT with OMX_SESSION_ID using shell-safe quoting', () => {
    const args = buildTmuxSplitArgs(
      '/home/user',
      '/usr/bin/omx.js',
      'focused',
      'sess managed',
      "/tmp/boxed root/it's/$(literal)",
    );
    const cmd = args[7];
    assert.equal(
      cmd,
      `exec env OMX_SESSION_ID='sess managed' OMX_TMUX_HUD_OWNER= OMX_ROOT='/tmp/boxed root/it'\\''s/$(literal)' OMX_TMUX_HUD_LEADER_PANE='' ${runtimePrefix} '/usr/bin/omx.js' hud --watch --preset=focused`,
    );
  });

  it('omits OMX_ROOT when unset while preserving existing OMX_SESSION_ID behavior', () => {
    const args = buildTmuxSplitArgs('/home/user', '/usr/bin/omx.js', undefined, 'sess-managed');
    const cmd = args[7];
    assert.equal(cmd, `exec env OMX_SESSION_ID='sess-managed' OMX_TMUX_HUD_OWNER= OMX_TMUX_HUD_LEADER_PANE='' ${runtimePrefix} '/usr/bin/omx.js' hud --watch`);
    assert.doesNotMatch(cmd, /OMX_ROOT=/);
  });

  for (const leaderPaneId of [undefined, 'malformed']) {
    it(`clears inherited ownership for ${leaderPaneId === undefined ? 'missing' : 'malformed'} leaders in the executed shell command`, { skip: process.platform === 'win32' }, () => {
      const args = buildTmuxSplitArgs(process.cwd(), '-', undefined, 'sess-managed', undefined, leaderPaneId);
      const cmd = args.at(-1)!;
      const output = execFileSync('sh', ['-c', cmd], {
        encoding: 'utf8',
        env: {
          ...process.env,
          OMX_TMUX_HUD_OWNER: '1',
          OMX_TMUX_HUD_LEADER_PANE: '%99',
        },
        input: 'console.log(JSON.stringify({ owner: process.env.OMX_TMUX_HUD_OWNER, leader: process.env.OMX_TMUX_HUD_LEADER_PANE }));',
      });
      assert.deepEqual(JSON.parse(output), { owner: '', leader: '' });
    });
  }

  it('tags tmux-launched HUD panes with the emitting leader pane', () => {
    const args = buildTmuxSplitArgs('/home/user', '/usr/bin/omx.js', undefined, 'sess-managed', undefined, '%1');
    const cmd = args.at(-1) ?? '';
    assert.deepEqual(args.slice(0, 8), ['split-window', '-v', '-l', String(HUD_TMUX_HEIGHT_LINES), '-t', '%1', '-d', '-c']);
    assert.equal(cmd, `exec env OMX_SESSION_ID='sess-managed' OMX_TMUX_HUD_OWNER=1 OMX_TMUX_HUD_LEADER_PANE='%1' ${runtimePrefix} '/usr/bin/omx.js' hud --watch`);
  });
});

describe('buildHudWatchCommand', () => {
  it('forwards exact leader binding, OMX_ROOT, and OMX_TMUX_HUD_OWNER for reconciled HUD panes with shell-safe quoting', () => {
    const cmd = buildHudWatchCommand(
      '/usr/bin/omx.js',
      'minimal',
      'sess managed',
      "/tmp/boxed root/it's/$(literal)",
      '%42',
    );
    assert.equal(
      cmd,
      `exec env OMX_SESSION_ID='sess managed' OMX_TMUX_HUD_OWNER='1' OMX_TMUX_HUD_LEADER_PANE='%42' OMX_ROOT='/tmp/boxed root/it'\\''s/$(literal)' ${runtimePrefix} '/usr/bin/omx.js' hud --watch '--preset=minimal'`,
    );
  });

  it('explicitly clears ownership when no leader or session is supplied', () => {
    const cmd = buildHudWatchCommand('/usr/bin/omx.js');
    assert.equal(cmd, `exec env OMX_TMUX_HUD_OWNER='' OMX_TMUX_HUD_LEADER_PANE='' ${runtimePrefix} '/usr/bin/omx.js' hud --watch`);
  });

  it('forwards every configured root override verbatim', () => {
    const cmd = buildHudWatchCommand(
      '/usr/bin/omx.js',
      'focused',
      'sess-a',
      '/boxed-root',
      '%42',
      { omxStateRoot: '/state-root', omxTeamStateRoot: '/team-root' },
    );
    assert.match(cmd, /OMX_ROOT='\/boxed-root'/);
    assert.match(cmd, /OMX_STATE_ROOT='\/state-root'/);
    assert.match(cmd, /OMX_TEAM_STATE_ROOT='\/team-root'/);
  });
});
