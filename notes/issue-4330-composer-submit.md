# tmux composer submission: research for #4330

## Status and decisions (2026-12-25)

The owner accepted the boundary below on 2026-12-25:

- Callers share tmux text encoding (`src/utils/tmux-literal.ts`). Each caller keeps its own pane identity, ownership and readiness checks, and its own submit plan.
- The shared `compose(insert, settleMs, action)` step is not being built now. The defects found so far were fixed without it, and the remaining sequences differ.
- Submit keys stay as they are until the remaining `C-m` callers (hook SDK, notification replies, Hermes bridge, Ralph fallback watcher) are tested against live Claude Code in a separate issue.
- New sender defects get their own issue.

The insertion defects reproduced below are fixed: #4601, #4822, #4828 and #4833 for leading dashes and trailing semicolons; #4844, #4853, #4858, #4875 and #4881 for line breaks. #4605 removed question-answer injection into panes, so the `question/renderer.ts` row and the 250 ms question timing no longer apply.

Everything below is the original research record. Its probe asserts the behavior before those fixes and imports helpers that no longer exist, so it does not run on current dev. Current byte-level coverage is in `src/notifications/__tests__/tmux-composer.test.ts`.

## Original finding

At dev `25894074`, start with hook plugin `tmux.sendKeys`, not a global change to Enter timing. A Markdown bullet fails before submission there but succeeds through the notification sender. This is a literal insertion defect, **not** evidence of the unsent Codex draft from #4328. Implementation awaits owner review in a separate change.

## Reproduction

After `npm ci && npm run build`, run in Bash on Linux with tmux. The private server feeds a raw byte recorder, not a shell prompt. Poll the recorder at each checkpoint because a successful tmux command can return before `cat` writes the bytes. The assertions describe the observed baseline, not desired future behavior.

```bash
(
set -eu
unset TMUX TMUX_PANE
# A custom marker such as "review" would reject both SDK inputs before tmux.
unset OMX_HOOK_PLUGIN_LOOP_MARKER
export OMX_TEAM_SEND_STRATEGY=auto
TMUX_TMPDIR=$(mktemp -d /tmp/omx-4330.XXXXXXXX) || exit 1
export TMUX_TMPDIR
trap 'tmux kill-server || :; rm -rf "$TMUX_TMPDIR"' EXIT
tmux -f /dev/null new-session -s probe -d 'stty raw -echo; touch "$TMUX_TMPDIR/ready"; exec cat > "$TMUX_TMPDIR/input"'
tmux set-option -p -t %0 @omx_team_pane_owner_id probe
tmux set-option -p -t %0 @omx_pane_instance_id probe
export PROBE_PID=$(tmux display-message -p -t %0 '#{pane_pid}')
node --input-type=module <<'JS'
import assert from 'node:assert/strict';
import { sendToWorker } from './dist/team/tmux-session.js';
import { existsSync, readFileSync } from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';
import { createHookPluginTmuxApi } from './dist/hooks/extensibility/sdk/tmux.js';
import { readReplyPaneIdentity, sendToPane } from './dist/notifications/tmux-detector.js';
import { formatQuestionAnswerForInjection, injectQuestionAnswerToPane } from './dist/question/renderer.js';
const cwd = process.env.TMUX_TMPDIR;
for (let i = 0; i < 100 && !existsSync(`${cwd}/ready`); i++) await wait(10);
assert.ok(existsSync(`${cwd}/ready`));
async function expectBytes(expected) {
  const input = `${cwd}/input`;
  for (let i = 0; i < 200; i++) {
    if (existsSync(input) && readFileSync(input, 'utf8') === expected) return;
    await wait(10);
  }
  assert.equal(readFileSync(input, 'utf8'), expected);
}
const sdk = createHookPluginTmuxApi({cwd, sideEffectsEnabled:true, pluginName:'probe', event:{event:'probe'}});
const send = text => sdk.sendKeys({paneId:'%0', text, cooldownMs:0, submit:true});
const failed = await send('- review this');
console.log(failed);
assert.equal(failed.reason, 'tmux_failed');
assert.ok(failed.error.includes('unknown option'), failed.error);
assert.equal(sendToPane('%0', '- review this'), true);
assert.equal((await send('review this')).ok, true);
assert.equal(sendToPane('%0', 'select 1;'), true);
assert.equal(sendToPane('%0', 'select 1; ok'), true);
for (const text of [';', 'end\\;', 'end\\\\;']) {
  assert.equal(sendToPane('%0', text), true);
}
for (const text of ['<draft;', '>']) {
  assert.equal(sendToPane('%0', text, false), true);
}
const staged = '- review this\r\rreview this [OMX_TMUX_INJECT]\r\rselect 1\r\rselect 1; ok\r\r'
  + '\r\rend;\r\rend\\;\r\r<draft>';
await expectBytes(staged);
const answer = { kind: 'other', value: 'select 1;', other_text: 'select 1;' };
assert.equal(formatQuestionAnswerForInjection(answer), '[omx question answered] select 1;');
assert.equal(injectQuestionAnswerToPane('%0', answer), true);
const bytes = staged + '[omx question answered] select 1\r';
await expectBytes(bytes);
console.log(JSON.stringify(readFileSync(`${cwd}/input`, 'utf8')));
for (const text of ['a;b', 'a;', ';']) {
  await sendToWorker('probe', 1, text, '%0', 'claude', Number(process.env.PROBE_PID), 'probe');
}
const workerBytes = bytes + 'a;b\ra\r\r';
await expectBytes(workerBytes);
const expectedIdentity = readReplyPaneIdentity('%0', 'probe');
assert.ok(expectedIdentity);
for (const deps of [{ expectedIdentity }, {}]) {
  for (const text of ['<draft;', '>']) {
    assert.equal(sendToPane('%0', text, false, deps), true);
  }
}
await expectBytes(workerBytes + '<draft;><draft>');
JS
)
```

On tmux 3.2a, Node 22.18.0, the SDK reports `unknown option` and delivers neither text nor submit. The positive SDK control rules out a missing target or disabled plugin. `src/hooks/extensibility/sdk/tmux.ts` passes marked text directly after `-l`; `src/notifications/tmux-detector.ts` terminates options with `--`. A longer wait cannot fix rejected argv. The comparison exercises the transport directly, not reply-listener authorization. It does not measure TUI turn acceptance.

The notification sender is **not** a general literal reference. On the same server, `sendToPane` returns true for both SQL examples and delivers both submit keys each time, but loses the final `;` in `select 1;`. The interior `;` survives. The builder only normalizes line breaks here; `--` ends option parsing but does not protect a trailing tmux command separator. This is silent payload loss, not a missed submit. No timing adjustment would restore the byte.

The lone `;` delivers **only the two submit keys**. With one or two literal backslashes before the final semicolon, the semicolon arrives but one backslash disappears. All three calls return true. The recorder cannot establish what a live composer would do with those keys. Treat a dropped payload as a failed insertion even when the process exits successfully: an adapter unable to represent the text must decline it before sending keys.

With `pressEnter: false`, two successful insertions of `<draft;` and `>` produce `<draft>` before the next caller runs. The closing marker confirms the recorder received the second insertion. The loss therefore occurs even without submit or settle. Require `<draft;>` with no CR in the future insert-only regression.

The same comparison on dev `3c5873ff` (#4495) narrows this finding to the direct argv path. On the same pane, supplying `expectedIdentity` yields `<draft;>` and omitting it yields `<draft>`. All four calls return true. The guarded path quotes the payload inside an `if-shell` command rather than passing it directly to `send-keys`. Do not attribute the direct failure to guarded replies or pre-escape both transports indiscriminately. Require `<draft;><draft;>` across the two modes after migration.

The question renderer also returns true. Its formatter retains the answer's final `;`, but the recorder receives `[omx question answered] select 1` followed by one CR. This isolates the loss to delivery after formatting, even on the single named `Enter` path. For the eventual regression check, require `bytes.endsWith(formatQuestionAnswerForInjection(answer) + '\r')`; this fails on the baseline. The recorder cannot distinguish named `Enter` from `C-m` when both produce CR.

The Team worker path also loses terminal semicolons. With the real pane PID and matching owner tag, all three `sendToWorker` calls resolve, but the Claude plan delivers `a;b\ra\r\r` instead of `a;b\ra;\r;\r`. The last trigger delivers only Enter. Require the latter byte sequence in the future worker regression, retaining both identity checks. This tests the worker transport, not a running Claude session or the separate named-buffer dispatcher.

The probe pins `OMX_TEAM_SEND_STRATEGY=auto` inside the subshell. With `interrupt` instead, the same recorder receives `a;b\x03\ra\x03\r\x03\r`: a Ctrl-C before each Enter, with the same separator loss. Test that strategy separately rather than treating the extra bytes as insertion errors.

## Proposed boundary

Require byte fidelity after caller normalization, including leading dashes and trailing semicolons. Do not adopt the notification builder unchanged as a shared encoder. Before migration, run the probe against each supported tmux version with `select 1;`, `select 1; ok`, a lone `;` and a literal backslash before `;`. Require the original bytes followed by exactly the caller's submit sequence, or just the original bytes for insert-only. A successful process exit alone misses this defect.

Share literal argv construction first, including one tmux-safe payload encoding: `send-keys -t target -l -- payload` alone still drops a trailing `;`, so the encoder must represent it and backslash-adjacent separators rather than copying caller-specific sanitization or markers. Only where two callers need identical sequencing, use `compose(insert, settleMs, action)`: insert once, stop on failure, wait once after successful insertion only if an action follows, then invoke the caller's action once. Actions are absent (insert only), immediate submit, or queue. An action owns its actual keys, spacing and failure policy. Submit-only retries bypass insertion and settle. Return the failing stage to the caller; command success is not proof of consumption. Keep synchronous callers synchronous; do not build a runtime abstraction across languages or split an atomic transaction to fit this interface.

## Migration and regression checks

In order of proposed adoption; paths relative to `src/` except Rust. Exercise production entry points, recording effects and injected waits rather than matching source.

| Caller and current behavior | What to preserve and test |
| --- | --- |
| Hook SDK above: marked literal, 120 ms, `C-m`, 100 ms, `C-m` | First adopt option-safe argv. Reverse the failing probe expectation: require the complete marked bullet and two CRs. Keep target resolution, loop guard, cooldown/dedupe, either-submit success, no submit on failed insert or `submit:false`. |
| `notifications/reply-listener.ts` via `sendToPane`: same spacing and keys | Verify separator fidelity before reuse. Retain sanitization and per-effect identity predicate and receipt. Lose ownership after insert: no key reaches the replacement pane. Unlike SDK, stop on first failure. |
| `question/renderer.ts`: single and batch answers, 250 ms then one named `Enter` | Keep pane validation, answer formatting and one isolated key. Test both answer forms and failed insert. The merged value differs from the issue's 200 ms. Exclude Windows renderer shell launch. |
| `mcp/hermes-bridge.ts`: same notification argv builder, two `C-m` without explicit waits | Keep instance and pane-session checks, error mapping and current cadence. Test mismatched instance and ordered effects; do not silently inherit notification sleeps. |
| `scripts/notify-fallback-watcher.ts`: Ralph marked literal, 100 ms, `C-m`, 100 ms, `C-m` | Keep per-effect authority and receipt, cadence and progress checks. Test stale binding between sends. |
| `scripts/notify-hook/team-tmux-guard.ts` via `notify-hook.ts`, auto-nudge, tmux-injection, team-dispatch, team-leader-nudge, team-worker and team-worker-stop | Keep verified named buffer, guarded clear/paste, cleanup, PID/owner/HUD checks and caller-selected key/count/delay. Test buffer mismatch before clear, identity loss before paste or key, zero presses, submit-only retry, queue-first Tab and delayed Enter (including both delay sites), and separate `queuePaneInput` helper. `tmux-hook-engine.ts` builds argv, not a second sender. |
| `team/tmux-session.ts`: worker literal, 150 ms then 100 ms round wait on normal first attempt | Leave CLI plan outside. Test Claude single named Enter vs Codex repeated Enter or busy Tab then Enter, target re-resolution, queued/draft capture, strict failure and adaptive retry without duplicate initial typing. Preserve #3529; queue lifecycle #3195 is separate. |
| `team/scaling.ts`: scale-up outcome literal and named Enter in one guarded transaction | Leave intact. Test lost pane authority suppresses both effects. |
| `crates/omx-mux/src/tmux.rs`: normalized envelope literal, optional `C-m` presses with inter-press delay only | Separate native adapter; test leading dash independently, no-submit and configured repeat count. Do not infer a live TS caller from the backend alone. |

Exclude startup trust/update choices, redraw, interruption, EOF and standalone line clearing. A clear inside guarded paste is an insertion prerequisite, not a submit. Herdr agent input is not tmux.

## Timing decision

No additional delay for the reproduced failure. For question answers retain 250 ms: the renderer cites a 120 ms paste-burst window, so 120 ms itself has no margin and 250 ms is not a measured minimum. Before shortening, compare 120, 150, 200 and 250 ms in the same real CLI/version with short and burst payloads under idle and loaded conditions. Record actual insert-to-key intervals, draft residue, duplicate turns and exactly one accepted turn; keep queue tests separate. Choose the shortest consistently successful interval with margin above the observed boundary, or retain the existing value if inconclusive. No blanket delay, new settings, locks, state or retries.
