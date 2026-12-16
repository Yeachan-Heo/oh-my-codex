import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { it } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { createHookPluginTmuxApi } from '../../hooks/extensibility/sdk/tmux.js';
import { sendToWorker } from '../../team/tmux-session.js';
import { injectQuestionAnswersToPane } from '../../question/renderer.js';
import { isTmuxAvailable, readReplyPaneIdentity, sendToPane } from '../tmux-detector.js';
import { queuePaneInput, sendPaneInput } from '../../scripts/notify-hook/team-tmux-guard.js';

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
    // #4330 probe: shortening each CRLF below to CR leaves a raw CR in both
    // drafts on tmux 3.2a. Don't encode that as the intended draft contract.
    assert.equal(sendToPane(pane, 'guarded\r\none\ntwo', false, { expectedIdentity }), true);
    assert.equal(sendToPane(pane, '|direct\none\r\ntwo', false), true);
  });
  assert.equal(bytes, 'guarded one two|direct one twoEND');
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

it('question returns send one carriage return per single answer or batch', requiresTmux, async () => {
  const bytes = await recordInput(async (pane) => {
    const option = (value: string) => ({
      kind: 'option' as const, value, selected_labels: [value], selected_values: [value],
    });
    const first = { question_id: 'first', answer: option('proceed') };
    const second = { question_id: 'second', answer: option('Enter') };
    const third = { question_id: 'third', answer: option('select 1;') };
    assert.equal(injectQuestionAnswersToPane(pane, [first]), true);
    assert.equal(injectQuestionAnswersToPane(pane, [first, second]), true);
    assert.equal(injectQuestionAnswersToPane(pane, [third]), true);
  });
  assert.equal(bytes, '[omx question answered] proceed\r[omx question answered] first: proceed; second: Enter\r[omx question answered] select 1;\rEND');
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

it('Team keeps a multiline draft inside paste brackets without submitting', requiresTmux, async () => {
  const bytes = await recordInput(async (pane) => {
    const draft = await sendPaneInput({
      paneTarget: pane, exactPaneId: pane, prompt: 'one\ntwo', submitKeyPresses: 0,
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
