import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { HUD_TMUX_HEIGHT_LINES } from '../constants.js';
import { buildTmuxSplitArgs } from '../index.js';
import { isRealTmuxAvailable, withTempTmuxSession } from '../../team/__tests__/tmux-test-fixture.js';

function cleanEnv(overrides: Record<string, string>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const key of Object.keys(env)) {
    if (key.startsWith('OMX_') || key.startsWith('CODEX_') || key === 'TMUX' || key === 'TMUX_PANE') {
      delete env[key];
    }
  }
  return { ...env, ...overrides };
}

describe('omx hud --tmux launch hooks', () => {
  it('splits the HUD pane detached so the leader pane keeps focus', () => {
    const args = buildTmuxSplitArgs(
      '/repo',
      '/repo/dist/cli/omx.js',
      undefined,
      'sess-a',
      undefined,
      '%1',
      HUD_TMUX_HEIGHT_LINES,
    );

    assert.ok(args.includes('-d'), `expected detached split-window args: ${args.join(' ')}`);
  });

  it('keeps the leader pane active after omx hud --tmux starts a HUD pane in real tmux', async (t) => {
    if (!isRealTmuxAvailable()) {
      t.skip('tmux is not installed');
      return;
    }

    await withTempTmuxSession({ useAmbientServer: false }, async (fixture) => {
      const wd = await mkdtemp(join(tmpdir(), 'omx-hud-tmux-focus-'));
      try {
        const home = join(wd, 'home');
        await mkdir(home, { recursive: true });
        await mkdir(join(wd, '.omx', 'state'), { recursive: true });
        const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
        const omxBin = join(repoRoot, 'dist', 'cli', 'omx.js');
        const result = spawnSync(process.execPath, [omxBin, 'hud', '--tmux'], {
          cwd: wd,
          encoding: 'utf-8',
          timeout: 60_000,
          killSignal: 'SIGKILL',
          env: cleanEnv({
            HOME: home,
            PATH: process.env.PATH ?? '/usr/bin:/bin',
            ...fixture.env,
            OMX_ROOT: wd,
            OMX_SESSION_ID: 'sess-a',
          }),
        });

        assert.equal(result.status, 0, result.error?.message || result.stderr || result.stdout);
        const panes = fixture.run(['list-panes', '-t', fixture.windowTarget, '-F', '#{pane_id}']).split('\n');
        assert.equal(panes.length, 2, 'expected omx hud --tmux to create one HUD pane');
        assert.equal(
          fixture.run(['display-message', '-p', '#{pane_id}']),
          fixture.leaderPaneId,
          'omx hud --tmux must not move focus to the new HUD pane',
        );
      } finally {
        await rm(wd, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
      }
    });
  });

  it('registers the resize hook for a newly split HUD pane', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-hud-tmux-launch-hook-'));
    try {
      const home = join(wd, 'home');
      const fakeBin = join(wd, 'bin');
      const tmuxLogPath = join(wd, 'tmux.log');
      const splitStatePath = join(wd, 'split.json');
      await mkdir(home, { recursive: true });
      await mkdir(fakeBin, { recursive: true });
      await mkdir(join(wd, '.omx', 'state'), { recursive: true });

      const fakeTmuxPath = join(fakeBin, 'tmux');
      await writeFile(fakeTmuxPath, `#!${process.execPath}
const fs = require('node:fs');
const args = process.argv.slice(2);
const logPath = ${JSON.stringify(tmuxLogPath)};
const splitStatePath = ${JSON.stringify(splitStatePath)};
const cwd = ${JSON.stringify(wd)};
fs.appendFileSync(logPath, 'tmux:' + args.join(' ') + '\\n');
const splitState = fs.existsSync(splitStatePath)
  ? JSON.parse(fs.readFileSync(splitStatePath, 'utf8'))
  : { split: false, command: 'node omx hud --watch' };
if (args[0] === 'split-window') {
  splitState.split = true;
  splitState.command = args.at(-1) || splitState.command;
  fs.writeFileSync(splitStatePath, JSON.stringify(splitState));
  process.exit(0);
}
if (args[0] === 'list-panes') {
  if (args.includes('-a')) {
    console.log(splitState.split ? '%1 0 1001\\n%2 0 1002' : '%1 0 1001');
    process.exit(0);
  }
  const format = args[args.length - 1];
  if (format === '#{pane_id}') {
    console.log(splitState.split ? '%1\\n%2' : '%1');
    process.exit(0);
  }
  if (format.includes('\\x1f')) {
    const sep = '\\x1f';
    const leader = ['%1', 'codex', '0', '0', '160', '50', '49', '160', '50', '$7', '@1', '0', '1001', 'codex', cwd];
    const rows = [leader.join(sep)];
    if (splitState.split) {
      rows.push(['%2', 'node', '0', '48', '160', ${HUD_TMUX_HEIGHT_LINES}, '49', '160', '50', '$7', '@1', '0', '1002', splitState.command, cwd].join(sep));
    }
    console.log(rows.join('\\n'));
    process.exit(0);
  }
  console.log(splitState.split ? '%1\\n%2' : '%1');
  process.exit(0);
}
if (args[0] === 'display-message') {
  const format = args[args.length - 1];
  if (format.includes('@omx_instance_id')) console.log('sess-a');
  else if (format.includes('#{session_id}|#{window_id}')) console.log('$7|@1');
  else if (format.includes('window_width') || format.includes('window_height')) console.log('160|50');
  else if (format === '#{pane_id}') console.log('%1');
  else console.log('0');
  process.exit(0);
}
if (args[0] === '-V') {
  console.log('tmux 3.6a');
  process.exit(0);
}
process.exit(0);
`);
      await chmod(fakeTmuxPath, 0o755);

      const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
      const omxBin = join(repoRoot, 'dist', 'cli', 'omx.js');
      const result = spawnSync(process.execPath, [omxBin, 'hud', '--tmux'], {
        cwd: wd,
        encoding: 'utf-8',
        timeout: 60_000,
        killSignal: 'SIGKILL',
        env: cleanEnv({
          HOME: home,
          PATH: `${fakeBin}:/usr/bin:/bin`,
          TMUX: '/tmp/tmux-test.sock,1,0',
          TMUX_PANE: '%1',
          OMX_SESSION_ID: 'sess-a',
        }),
      });

      assert.equal(result.status, 0, result.error?.message || result.stderr || result.stdout);
      const tmuxLog = await readFile(tmuxLogPath, 'utf-8');
      assert.match(tmuxLog, new RegExp(`tmux:split-window -v -l ${HUD_TMUX_HEIGHT_LINES} `));
      assert.match(
        tmuxLog,
        new RegExp(`tmux:set-hook -t \\$7 client-resized\\[\\d+\\] .*resize-pane -t %2 -y ${HUD_TMUX_HEIGHT_LINES}`),
        `new HUD split must install its resize hook\n${tmuxLog}`,
      );
    } finally {
      await rm(wd, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
    }
  });
});
