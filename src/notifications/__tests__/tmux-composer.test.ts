import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { it } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { createHookPluginTmuxApi } from '../../hooks/extensibility/sdk/tmux.js';
import { sendToWorker } from '../../team/tmux-session.js';
import { notifyWorkerPaneOutcome } from '../../team/scaling.js';
import { isTmuxAvailable, readReplyPaneIdentity, sendToPane } from '../tmux-detector.js';
import { queuePaneInput, sendPaneInput } from '../../scripts/notify-hook/team-tmux-guard.js';
import { buildSendKeysArgv } from '../../scripts/tmux-hook-engine.js';

const requiresTmux = {
  skip: process.platform !== 'linux' || !isTmuxAvailable() ? 'requires Linux and tmux' : false,
};

async function recordInput(
  send: (pane: string, root: string) => Promise<void>,
  { bracketedPaste = false } = {},
): Promise<string> {
  const root = mkdtempSync('/tmp/omx-composer-');
  const socket = join(root, 'socket');
  const input = join(root, 'input');
  const previous = process.env.TMUX;
  const tmux = (...args: string[]) => execFileSync('tmux', ['-S', socket, ...args], {
    encoding: 'utf8', timeout: 3000,
  }).trim();
  try {
    const enablePaste = bracketedPaste ? "printf '\\033[?2004h' && " : '';
    const pane = tmux('-f', '/dev/null', 'new-session', '-d', '-P', '-F', '#{pane_id}', '-c', root,
      `stty raw -echo && ${enablePaste}exec cat > input`);
    process.env.TMUX = `${socket},${tmux('display-message', '-p', '#{pid}')},0`;
    tmux('set-option', '-p', '-t', pane, '@omx_pane_instance_id', 'probe');
    for (let i = 0; i < 200 && !existsSync(input); i++) await wait(10);
    assert.ok(existsSync(input), 'raw recorder did not start');

    await send(pane, root);
    assert.equal(sendToPane(pane, 'END', false), true);
    for (let i = 0; i < 200 && !readFileSync(input, 'utf8').endsWith('END'); i++) await wait(10);
    return readFileSync(input, 'utf8');
  } finally {
    if (previous === undefined) delete process.env.TMUX;
    else process.env.TMUX = previous;
    spawnSync('tmux', ['-S', socket, 'kill-server'], { timeout: 3000 });
    rmSync(root, { recursive: true, force: true });
  }
}

it('preserves a guarded draft ending in ; before a direct Markdown bullet and two submits', requiresTmux, async () => {
  const bytes = await recordInput(async (pane) => {
    const expectedIdentity = readReplyPaneIdentity(pane, 'probe');
    assert.ok(expectedIdentity);
    // A successful tmux exit alone cannot detect a dropped terminal semicolon (#4330).
    assert.equal(sendToPane(pane, '<draft;', false, { expectedIdentity }), true);
    assert.equal(sendToPane(pane, '>', false, { expectedIdentity }), true);
    assert.equal(sendToPane(pane, '- review this'), true);
  });
  assert.equal(bytes, '<draft;>- review this\r\rEND');
});

it('keeps LF and CRLF out of guarded and direct notification drafts without submitting', requiresTmux, async () => {
  const bytes = await recordInput(async (pane) => {
    const expectedIdentity = readReplyPaneIdentity(pane, 'probe');
    assert.ok(expectedIdentity);
    assert.equal(sendToPane(pane, 'guarded\r\none\ntwo', false, { expectedIdentity }), true);
    assert.equal(sendToPane(pane, '|direct\none\r\ntwo', false), true);
  });
  assert.equal(bytes, 'guarded one two|direct one twoEND');
});

it('keeps lone CR out of guarded and direct notification drafts without submitting', requiresTmux, async () => {
  const bytes = await recordInput(async (pane) => {
    const expectedIdentity = readReplyPaneIdentity(pane, 'probe');
    assert.ok(expectedIdentity);
    // A lone CR is a submit key in a raw TUI composer, not literal draft text.
    assert.equal(sendToPane(pane, 'guarded\rone', false, { expectedIdentity }), true);
    assert.equal(sendToPane(pane, '|direct\rtwo', false), true);
  });
  assert.equal(bytes, 'guarded one|direct twoEND');
});

it('preserves trailing semicolons in direct and guarded notification drafts', requiresTmux, async () => {
  const bytes = await recordInput(async (pane) => {
    const expectedIdentity = readReplyPaneIdentity(pane, 'probe');
    assert.ok(expectedIdentity);
    assert.equal(sendToPane(pane, '<draft;', false), true);
    assert.equal(sendToPane(pane, '>', false), true);
    assert.equal(sendToPane(pane, '<guarded;', false, { expectedIdentity }), true);
    assert.equal(sendToPane(pane, '>', false, { expectedIdentity }), true);
    for (const text of ['select 1;', ';', 'end\\;', 'end\\\\;']) {
      assert.equal(sendToPane(pane, text), true);
    }
  });
  assert.equal(
    bytes,
    '<draft;><guarded;>select 1;\r\r;\r\rend\\;\r\rend\\\\;\r\rEND',
  );
});

it('idle worker sends a literal bullet with one Claude submit vs two Codex submits', requiresTmux, async (t) => {
  const previous = process.env.OMX_TEAM_SEND_STRATEGY;
  t.after(() => {
    if (previous === undefined) delete process.env.OMX_TEAM_SEND_STRATEGY;
    else process.env.OMX_TEAM_SEND_STRATEGY = previous;
  });
  process.env.OMX_TEAM_SEND_STRATEGY = 'auto';
  const bytes = await recordInput(async (pane) => {
    execFileSync('tmux', ['set-option', '-p', '-t', pane, '@omx_team_pane_owner_id', 'probe']);
    const pid = Number(execFileSync('tmux', ['display-message', '-p', '-t', pane, '#{pane_pid}']));
    await sendToWorker('probe', 1, '- review; now', pane, 'claude', pid, 'probe');
    await sendToWorker('probe', 1, '- review; now', pane, 'codex', pid, 'probe');
    await sendToWorker('probe', 1, 'a;', pane, 'claude', pid, 'probe');
  });
  assert.equal(bytes, '- review; now\r- review; now\r\ra;\rEND');
});

it('tmux hook literal argv keeps option-like prompts and trailing semicolons', requiresTmux, async () => {
  const bytes = await recordInput(async (pane, root) => {
    const tmux = (...args: string[]) => execFileSync('tmux', ['-S', join(root, 'socket'), ...args], {
      encoding: 'utf8', timeout: 3000,
    });
    for (const text of ['- review this', 'review;']) {
      const argvs = buildSendKeysArgv({ paneTarget: pane, prompt: text, dryRun: false });
      assert.ok(argvs);
      for (const argv of [argvs.typeArgv, ...argvs.submitArgv]) tmux(...argv);
    }
  });
  assert.equal(bytes, '- review this\r\rreview;\r\rEND');
});

it('hook SDK marks each insertion but submits only the second payload', requiresTmux, async () => {
  const bytes = await recordInput(async (paneId, cwd) => {
    const sdk = createHookPluginTmuxApi({
      cwd, pluginName: 'composer-probe', sideEffectsEnabled: true,
      event: { schema_version: '1', event: 'session-start', timestamp: new Date().toISOString(), source: 'native', context: {} },
    });
    const draft = await sdk.sendKeys({ paneId, text: 'draft;', submit: false, cooldownMs: 0 });
    assert.ok(draft.ok, draft.error ?? draft.reason);
    const submit = await sdk.sendKeys({ paneId, text: 'review this', cooldownMs: 0 });
    assert.ok(submit.ok, submit.error ?? submit.reason);
  });
  assert.equal(bytes, 'draft; [OMX_TMUX_INJECT]review this [OMX_TMUX_INJECT]\r\rEND');
});

it('keeps LF and lone CR out of hook SDK direct drafts without submitting', requiresTmux, async () => {
  const bytes = await recordInput(async (paneId, cwd) => {
    const sdk = createHookPluginTmuxApi({
      cwd, pluginName: 'composer-probe', sideEffectsEnabled: true,
      event: { schema_version: '1', event: 'session-start', timestamp: new Date().toISOString(), source: 'native', context: {} },
    });
    const draft = await sdk.sendKeys({ paneId, text: 'sdk\rdraft\nline\r\nend', submit: false, cooldownMs: 0 });
    assert.ok(draft.ok, draft.error ?? draft.reason);
  });
  assert.equal(bytes, 'sdk draft line end [OMX_TMUX_INJECT]END');
});

it('hook SDK never submits a pending draft alone when inserting a Markdown bullet', requiresTmux, async () => {
  const bytes = await recordInput(async (paneId, cwd) => {
    const sdk = createHookPluginTmuxApi({
      cwd, pluginName: 'composer-probe', sideEffectsEnabled: true,
      event: { schema_version: '1', event: 'session-start', timestamp: new Date().toISOString(), source: 'native', context: {} },
    });
    const draft = await sdk.sendKeys({ paneId, text: 'pending', submit: false, cooldownMs: 0 });
    assert.ok(draft.ok, draft.error ?? draft.reason);
    const bullet = await sdk.sendKeys({ paneId, text: '- review this', cooldownMs: 0 });
    assert.ok(bullet.ok, bullet.error ?? bullet.reason);
  });
  assert.equal(bytes, 'pending [OMX_TMUX_INJECT]- review this [OMX_TMUX_INJECT]\r\rEND');
});

it('scaling guarded send-keys preserves leading dashes and trailing separators', requiresTmux, async () => {
  const messages = ['- review; now', 'select 1;', '--', ';'];
  const bytes = await recordInput(async (pane, root) => {
    const tmux = (...args: string[]) => execFileSync('tmux', ['-S', join(root, 'socket'), ...args], {
      encoding: 'utf8', timeout: 3000,
    }).trim();
    tmux('set-option', '-p', '-t', pane, '@omx_team_pane_owner_id', 'probe');
    const [pidText, sessionName, sessionId, windowId] = tmux(
      'display-message', '-p', '-t', pane, '#{pane_pid}\t#{session_name}\t#{session_id}\t#{window_id}',
    ).split('\t');
    assert.ok(pidText && sessionName && sessionId && windowId);
    for (const message of messages) {
      const outcome = await notifyWorkerPaneOutcome(
        sessionName, message, pane, Number(pidText), 'probe', sessionId, windowId,
      );
      assert.ok(outcome.ok, `${message}: ${outcome.reason}`);
    }
  });
  assert.equal(bytes, '- review; now\rselect 1;\r--\r;\rEND');
});

it('scaling guarded send-keys keeps CR/LF out of the literal composer payload', requiresTmux, async () => {
  const bytes = await recordInput(async (pane, root) => {
    const tmux = (...args: string[]) => execFileSync('tmux', ['-S', join(root, 'socket'), ...args], {
      encoding: 'utf8', timeout: 3000,
    }).trim();
    tmux('set-option', '-p', '-t', pane, '@omx_team_pane_owner_id', 'probe');
    const [pidText, sessionName, sessionId, windowId] = tmux(
      'display-message', '-p', '-t', pane, '#{pane_pid}\t#{session_name}\t#{session_id}\t#{window_id}',
    ).split('\t');
    assert.ok(pidText && sessionName && sessionId && windowId);
    const outcome = await notifyWorkerPaneOutcome(
      sessionName, 'first\r\nsecond\nthird\rfourth\n', pane, Number(pidText), 'probe', sessionId, windowId,
    );
    assert.ok(outcome.ok, outcome.reason);
  });
  assert.equal(bytes, 'first second third fourth \rEND');
});

it('Team keeps a multiline draft inside paste brackets without submitting', requiresTmux, async () => {
  const bytes = await recordInput(async (pane) => {
    const draft = await sendPaneInput({
      paneTarget: pane, exactPaneId: pane, prompt: 'one\ntwo', submitKeyPresses: 0,
    });
    assert.ok(draft.ok, draft.error ?? draft.reason);
  }, { bracketedPaste: true });
  assert.equal(bytes, '\x15\x1b[200~one\rtwo\x1b[201~END');
});

it('Team collapses CRLF into one line break inside paste brackets', requiresTmux, async () => {
  const bytes = await recordInput(async (pane) => {
    const draft = await sendPaneInput({
      paneTarget: pane, exactPaneId: pane, prompt: 'one\r\ntwo', submitKeyPresses: 0,
    });
    assert.ok(draft.ok, draft.error ?? draft.reason);
  }, { bracketedPaste: true });
  assert.equal(bytes, '\x15\x1b[200~one\rtwo\x1b[201~END');
});

it('Team clears and pastes each prompt but sends Tab only for queued input', requiresTmux, async () => {
  const bytes = await recordInput(async (pane) => {
    const target = { paneTarget: pane, exactPaneId: pane };
    const direct = await sendPaneInput({ ...target, prompt: '- review this', submitKeyPresses: 1 });
    assert.ok(direct.ok, direct.error ?? direct.reason);
    const queued = await queuePaneInput({ ...target, prompt: 'review; later' });
    assert.ok(queued.ok, queued.error ?? queued.reason);
  });
  assert.equal(bytes, '\x15- review this\r\x15review; later\t\rEND');
});
