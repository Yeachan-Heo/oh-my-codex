import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { it } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { isTmuxAvailable, readReplyPaneIdentity, sendToPane } from '../tmux-detector.js';

it('preserves a guarded draft ending in ; before a direct Markdown bullet and two submits', {
  skip: process.platform !== 'linux' || !isTmuxAvailable() ? 'requires Linux and tmux' : false,
}, async () => {
  const root = mkdtempSync('/tmp/omx-composer-');
  const socket = join(root, 'socket');
  const input = join(root, 'input');
  const previous = process.env.TMUX;
  const tmux = (...args: string[]) => execFileSync('tmux', ['-S', socket, ...args], {
    encoding: 'utf8', timeout: 3000,
  }).trim();
  try {
    const pane = tmux('-f', '/dev/null', 'new-session', '-d', '-P', '-F', '#{pane_id}', '-c', root,
      'stty raw -echo && exec cat > input');
    process.env.TMUX = `${socket},${tmux('display-message', '-p', '#{pid}')},0`;
    tmux('set-option', '-p', '-t', pane, '@omx_pane_instance_id', 'probe');
    const expectedIdentity = readReplyPaneIdentity(pane, 'probe');
    assert.ok(expectedIdentity);
    for (let i = 0; i < 200 && !existsSync(input); i++) await wait(10);
    assert.ok(existsSync(input), 'raw recorder did not start');

    // A successful tmux exit alone cannot detect a dropped terminal semicolon (#4330).
    assert.equal(sendToPane(pane, '<draft;', false, { expectedIdentity }), true);
    assert.equal(sendToPane(pane, '>', false, { expectedIdentity }), true);
    assert.equal(sendToPane(pane, '- review this'), true);
    assert.equal(sendToPane(pane, 'END', false), true);
    for (let i = 0; i < 200 && !readFileSync(input, 'utf8').endsWith('END'); i++) await wait(10);
    assert.equal(readFileSync(input, 'utf8'), '<draft;>- review this\r\rEND');
  } finally {
    if (previous === undefined) delete process.env.TMUX;
    else process.env.TMUX = previous;
    spawnSync('tmux', ['-S', socket, 'kill-server'], { timeout: 3000 });
    rmSync(root, { recursive: true, force: true });
  }
});
