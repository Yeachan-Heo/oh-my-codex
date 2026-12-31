import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'fs/promises';
import { existsSync, mkdirSync, writeFileSync } from 'fs';
import { dirname, join } from 'path';
import { tmpdir } from 'os';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
import { VISUAL_NEXT_ACTIONS_LIMIT } from '../../visual/constants.js';
import { writeSessionStart } from '../session.js';
import { readAllState } from '../../hud/state.js';
import { readSubagentTrackingState, recordSubagentTurnForSession, recordNativeSubagentAuthorityObservation } from '../../subagents/tracker.js';

function runNotifyHook(payload: Record<string, unknown>, env: NodeJS.ProcessEnv = {}) {
  const testDir = dirname(fileURLToPath(import.meta.url));
  const repoRoot = join(testDir, '..', '..', '..');
  const cwd = typeof payload.cwd === 'string' ? payload.cwd : '';
  const codexHome = env.CODEX_HOME || (cwd ? join(cwd, '.codex') : '');
  const threadId = String(payload['thread-id'] ?? payload.thread_id ?? payload.session_id ?? payload['session-id'] ?? '');
  if (codexHome && threadId) {
    mkdirSync(join(codexHome, 'sessions'), { recursive: true });
    writeFileSync(
      join(codexHome, 'sessions', `rollout-${threadId}.jsonl`),
      `${JSON.stringify({ type: 'session_meta', payload: { id: threadId, session_id: threadId, cwd, source: 'cli' } })}\n`,
    );
  }
  return spawnSync(process.execPath, ['dist/scripts/notify-hook.js', JSON.stringify(payload)], {
    cwd: repoRoot,
    encoding: 'utf-8',
    env: {
      ...process.env,
      ...(codexHome ? { CODEX_HOME: codexHome } : {}),
      OMX_TEAM_WORKER: '',
      TMUX: '',
      TMUX_PANE: '',
      ...env,
    },
  });
}

describe('notify-hook session-scoped iteration updates', () => {
  it('does not mutate root active mode state when current session scope exists only in session.json', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-notify-root-fallback-'));
    try {
      const stateDir = join(wd, '.omx', 'state');
      const sessionId = 'sess-current';
      await mkdir(stateDir, { recursive: true });

      await writeFile(join(stateDir, 'session.json'), JSON.stringify({ session_id: sessionId, cwd: wd }));
      await writeFile(join(stateDir, 'team-state.json'), JSON.stringify({
        active: true,
        iteration: 41,
        max_iterations: 100,
        current_phase: 'executing',
      }));

      const result = runNotifyHook({
        cwd: wd,
        type: 'agent-turn-complete',
        thread_id: 'th-root',
        turn_id: 'tu-root',
        input_messages: [],
        last_assistant_message: 'ok',
      });
      assert.equal(result.status, 0, result.stderr || result.stdout);

      const rootState = JSON.parse(await readFile(join(stateDir, 'team-state.json'), 'utf-8'));
      assert.equal(rootState.iteration, 41);
      assert.equal(rootState.last_turn_at, undefined);
      assert.equal(existsSync(join(stateDir, 'sessions', sessionId, 'team-state.json')), false);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('increments iteration for active session-scoped mode states', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-notify-test-'));
    try {
      const stateDir = join(wd, '.omx', 'state');
      const sessionId = 'sess1';
      const sessionScopedDir = join(stateDir, 'sessions', sessionId);
      await mkdir(sessionScopedDir, { recursive: true });

      await writeFile(join(stateDir, 'session.json'), JSON.stringify({ session_id: sessionId, native_session_id: 'th', cwd: wd }));
      await writeFile(join(sessionScopedDir, 'team-state.json'), JSON.stringify({ active: true, iteration: 0 }));

      const result = runNotifyHook({
        cwd: wd,
        type: 'agent-turn-complete',
        thread_id: 'th',
        turn_id: 'tu',
        input_messages: [],
        last_assistant_message: 'ok',
      }, { OMX_SESSION_ID: sessionId });
      assert.equal(result.status, 0, result.stderr || result.stdout);

      const updated = JSON.parse(await readFile(join(sessionScopedDir, 'team-state.json'), 'utf-8'));
      assert.equal(updated.iteration, 1);
      assert.ok(typeof updated.last_turn_at === 'string' && updated.last_turn_at.length > 0);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('auto-expands active Ralph max_iterations by 10 when the run is still progressing', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-notify-test-'));
    try {
      const stateDir = join(wd, '.omx', 'state');
      const sessionId = 'sess1';
      const sessionScopedDir = join(stateDir, 'sessions', sessionId);
      await mkdir(sessionScopedDir, { recursive: true });

      await writeFile(join(stateDir, 'session.json'), JSON.stringify({ session_id: sessionId, native_session_id: 'th2', cwd: wd }));
      await writeFile(join(sessionScopedDir, 'ralph-state.json'), JSON.stringify({
        active: true,
        iteration: 1,
        max_iterations: 2,
        current_phase: 'executing',
      }));

      const result = runNotifyHook({
        cwd: wd,
        type: 'agent-turn-complete',
        thread_id: 'th2',
        turn_id: 'tu2',
        input_messages: [],
        last_assistant_message: 'ok',
      }, { OMX_SESSION_ID: sessionId });
      assert.equal(result.status, 0, result.stderr || result.stdout);

      const updated = JSON.parse(await readFile(join(sessionScopedDir, 'ralph-state.json'), 'utf-8'));
      assert.equal(updated.iteration, 2);
      assert.equal(updated.active, true);
      assert.equal(updated.current_phase, 'executing');
      assert.equal(updated.max_iterations, 12);
      assert.equal(updated.stop_reason, undefined);
      assert.equal(updated.completed_at, undefined);
      assert.equal(updated.max_iterations_auto_expand_count, 1);
      assert.ok(typeof updated.max_iterations_auto_expanded_at === 'string' && updated.max_iterations_auto_expanded_at.length > 0);
      assert.ok(typeof updated.last_turn_at === 'string' && updated.last_turn_at.length > 0);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('still marks non-Ralph modes complete when max_iterations is reached', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-notify-test-'));
    try {
      const stateDir = join(wd, '.omx', 'state');
      const sessionId = 'sess1';
      const sessionScopedDir = join(stateDir, 'sessions', sessionId);
      await mkdir(sessionScopedDir, { recursive: true });

      await writeFile(join(stateDir, 'session.json'), JSON.stringify({ session_id: sessionId, native_session_id: 'th2', cwd: wd }));
      await writeFile(join(sessionScopedDir, 'team-state.json'), JSON.stringify({
        active: true,
        iteration: 1,
        max_iterations: 2,
        current_phase: 'executing',
      }));

      const result = runNotifyHook({
        cwd: wd,
        type: 'agent-turn-complete',
        thread_id: 'th2',
        turn_id: 'tu2',
        input_messages: [],
        last_assistant_message: 'ok',
      }, { OMX_SESSION_ID: sessionId });
      assert.equal(result.status, 0, result.stderr || result.stdout);

      const updated = JSON.parse(await readFile(join(sessionScopedDir, 'team-state.json'), 'utf-8'));
      assert.equal(updated.iteration, 2);
      assert.equal(updated.active, false);
      assert.equal(updated.current_phase, 'complete');
      assert.equal(updated.stop_reason, 'max_iterations_reached');
      assert.ok(typeof updated.completed_at === 'string' && updated.completed_at.length > 0);
      assert.ok(typeof updated.last_turn_at === 'string' && updated.last_turn_at.length > 0);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('writes hud progress timestamps for leader turns', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-notify-hud-progress-'));
    try {
      const stateDir = join(wd, '.omx', 'state');
      await mkdir(stateDir, { recursive: true });
      await writeFile(join(wd, '.omx', 'managed'), 'test fixture managed workspace');
      await writeFile(join(stateDir, 'session.json'), JSON.stringify({
        session_id: 'codex-progress',
        native_session_id: 'th-progress',
        cwd: wd,
      }));

      const result = runNotifyHook({
        cwd: wd,
        session_id: 'codex-progress',
        type: 'agent-turn-complete',
        thread_id: 'th-progress',
        turn_id: 'tu-progress',
        input_messages: [],
        last_assistant_message: 'ok',
      });
      assert.equal(result.status, 0, result.stderr || result.stdout);

      const hudState = JSON.parse(await readFile(join(stateDir, 'sessions', 'codex-progress', 'hud-state.json'), 'utf-8')) as Record<string, unknown>;
      assert.ok(typeof hudState.last_turn_at === 'string' && hudState.last_turn_at.length > 0);
      assert.ok(typeof hudState.last_progress_at === 'string' && hudState.last_progress_at.length > 0);
      assert.equal(hudState.last_progress_at, hudState.last_turn_at);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('prefers the canonical OMX session scope over a different native payload session id for notify sidefiles', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-notify-canonical-session-'));
    try {
      const stateDir = join(wd, '.omx', 'state');
      const canonicalSessionId = 'omx-canonical-session';
      const nativeSessionId = 'codex-native-session';
      const canonicalDir = join(stateDir, 'sessions', canonicalSessionId);
      await mkdir(canonicalDir, { recursive: true });
      await writeFile(join(stateDir, 'session.json'), JSON.stringify({
        session_id: canonicalSessionId,
        native_session_id: nativeSessionId,
        started_at: new Date().toISOString(),
        cwd: wd,
      }));

      const result = runNotifyHook({
        cwd: wd,
        session_id: nativeSessionId,
        type: 'agent-turn-complete',
        thread_id: nativeSessionId,
        turn_id: 'tu-canonical',
        input_messages: [],
        last_assistant_message: 'ok',
      });
      assert.equal(result.status, 0, result.stderr || result.stdout);

      assert.equal(existsSync(join(canonicalDir, 'hud-state.json')), true);
      assert.equal(existsSync(join(canonicalDir, 'notify-hook-state.json')), true);
      assert.equal(existsSync(join(stateDir, 'sessions', nativeSessionId, 'hud-state.json')), false);
      assert.equal(existsSync(join(stateDir, 'sessions', nativeSessionId, 'notify-hook-state.json')), false);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });


  it('prefers the invocation OMX session id over the persisted canonical session for notify sidefiles when a fork scope exists', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-notify-fork-session-'));
    try {
      const stateDir = join(wd, '.omx', 'state');
      const canonicalSessionId = 'omx-canonical-session';
      const forkSessionId = 'omx-fork-session';
      const nativeSessionId = 'codex-native-session';
      const forkDir = join(stateDir, 'sessions', forkSessionId);
      await mkdir(forkDir, { recursive: true });
      await writeFile(join(stateDir, 'session.json'), JSON.stringify({
        session_id: canonicalSessionId,
        native_session_id: nativeSessionId,
        started_at: new Date().toISOString(),
        cwd: wd,
      }));

      const result = runNotifyHook({
        cwd: wd,
        session_id: nativeSessionId,
        type: 'agent-turn-complete',
        thread_id: nativeSessionId,
        turn_id: 'tu-fork',
        input_messages: ['$ultragoal continue'],
        last_assistant_message: 'ok',
      }, { OMX_SESSION_ID: forkSessionId });
      assert.equal(result.status, 0, result.stderr || result.stdout);

      assert.equal(existsSync(join(forkDir, 'hud-state.json')), true);
      assert.equal(existsSync(join(forkDir, 'notify-hook-state.json')), true);
      const forkSkillState = JSON.parse(await readFile(join(forkDir, 'skill-active-state.json'), 'utf8'));
      assert.equal(forkSkillState.owner_codex_session_id, nativeSessionId);
      const forkWorkflowState = JSON.parse(await readFile(join(forkDir, 'ultragoal-state.json'), 'utf8'));
      assert.equal(forkWorkflowState.owner_codex_session_id, nativeSessionId);

      const second = runNotifyHook({
        cwd: wd,
        session_id: nativeSessionId,
        type: 'agent-turn-complete',
        thread_id: nativeSessionId,
        turn_id: 'tu-fork-second',
        input_messages: [],
        last_assistant_message: 'continuing',
      }, { OMX_SESSION_ID: forkSessionId });
      assert.equal(second.status, 0, second.stderr || second.stdout);
      const forkWorkflowAfterSecond = JSON.parse(await readFile(join(forkDir, 'ultragoal-state.json'), 'utf8'));
      assert.equal(forkWorkflowAfterSecond.owner_codex_session_id, nativeSessionId);
      assert.equal(existsSync(join(stateDir, 'sessions', canonicalSessionId, 'hud-state.json')), false);
      assert.equal(existsSync(join(stateDir, 'sessions', canonicalSessionId, 'notify-hook-state.json')), false);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('rejects a foreign-owned notify fork before receipts, activation, or Ralph mutation', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-notify-fork-owner-conflict-'));
    try {
      const stateDir = join(wd, '.omx', 'state');
      const canonicalSessionId = 'omx-canonical-owner';
      const payloadSessionId = 'codex-payload-owner';
      const forkSessionId = 'omx-existing-fork';
      const forkDir = join(stateDir, 'sessions', forkSessionId);
      await mkdir(forkDir, { recursive: true });
      await writeFile(join(wd, '.omx', 'managed'), 'test fixture managed workspace');
      await writeFile(join(stateDir, 'session.json'), JSON.stringify({
        session_id: canonicalSessionId,
        native_session_id: payloadSessionId,
        cwd: wd,
      }));
      const ralphPath = join(forkDir, 'ralph-state.json');
      const originalRalph = JSON.stringify({
        mode: 'ralph',
        session_id: forkSessionId,
        owner_codex_session_id: payloadSessionId,
        active: true,
        iteration: 7,
        current_phase: 'executing',
        active_skills: [{
          skill: 'ralph',
          session_id: forkSessionId,
          owner_codex_session_id: 'foreign-codex-owner',
        }],
      }, null, 2);
      await writeFile(ralphPath, originalRalph);

      const result = runNotifyHook({
        cwd: wd,
        session_id: payloadSessionId,
        type: 'agent-turn-complete',
        thread_id: 'th-owner-conflict',
        turn_id: 'tu-owner-conflict',
        input_messages: ['$ralph continue'],
        last_assistant_message: 'ok',
      }, { OMX_SESSION_ID: forkSessionId });
      assert.equal(result.status, 0, result.stderr || result.stdout);

      assert.equal(await readFile(ralphPath, 'utf8'), originalRalph);
      assert.equal(existsSync(join(forkDir, 'notify-hook-state.json')), false);
      assert.equal(existsSync(join(forkDir, 'hud-state.json')), false);
      assert.equal(existsSync(join(forkDir, 'skill-active-state.json')), false);
      const diagnostics = await readFile(join(wd, '.omx', 'logs', `omx-${new Date().toISOString().slice(0, 10)}.jsonl`), 'utf8');
      const rejectionLines = diagnostics.split('\n').filter((line) => line.includes('prompt_session_provenance_rejected'));
      assert.equal(rejectionLines.length, 1);
      assert.match(rejectionLines[0], /"reason":"owner_conflict"/);
      assert.doesNotMatch(rejectionLines[0], /foreign-codex-owner|codex-payload-owner|omx-existing-fork|\$ralph/);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('rejects malformed notify target state before receipts or overwrite', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-notify-malformed-target-'));
    try {
      const stateDir = join(wd, '.omx', 'state');
      const forkId = 'malformed-fork';
      const forkDir = join(stateDir, 'sessions', forkId);
      await mkdir(forkDir, { recursive: true });
      await writeFile(join(wd, '.omx', 'managed'), 'test fixture managed workspace');
      await writeFile(join(stateDir, 'session.json'), JSON.stringify({ session_id: 'canonical', native_session_id: 'payload-owner' }));
      const malformedPath = join(forkDir, 'ralph-state.json');
      await writeFile(malformedPath, '{ malformed');
      const result = runNotifyHook({ cwd: wd, session_id: 'payload-owner', type: 'agent-turn-complete', turn_id: 'malformed-turn', input_messages: [] }, { OMX_SESSION_ID: forkId });
      assert.equal(result.status, 0, result.stderr || result.stdout);
      assert.equal(await readFile(malformedPath, 'utf8'), '{ malformed');
      assert.equal(existsSync(join(forkDir, 'notify-hook-state.json')), false);
      assert.equal(existsSync(join(forkDir, 'hud-state.json')), false);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('persists visual-verdict feedback from runtime assistant output', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-notify-visual-'));
    try {
      await mkdir(join(wd, '.omx', 'state'), { recursive: true });
      await writeFile(join(wd, '.omx', 'managed'), 'test fixture managed workspace');
      const sessionId = 'sessVisual';
      const result = runNotifyHook({
        cwd: wd,
        session_id: sessionId,
        type: 'agent-turn-complete',
        thread_id: sessionId,
        turn_id: 'tu-visual',
        input_messages: [],
        last_assistant_message: [
          'Visual verdict ready:',
          '```json',
          JSON.stringify({
            score: 84,
            verdict: 'revise',
            category_match: true,
            differences: [
              'Primary CTA is 3px too low',
              'Card corner radius is too round',
            ],
            suggestions: [
              'Move primary CTA up by 3px',
              'Set card border-radius to 8px',
            ],
            reasoning: 'Core layout is close, but CTA alignment and shape still differ.',
          }, null, 2),
          '```',
        ].join('\n'),
      });
      assert.equal(result.status, 0, result.stderr || result.stdout);

      const progressPath = join(wd, '.omx', 'state', 'sessions', sessionId, 'ralph-progress.json');
      assert.equal(existsSync(progressPath), true);
      const progress = JSON.parse(await readFile(progressPath, 'utf-8')) as {
        visual_feedback?: Array<{
          score: number;
          verdict: string;
          qualitative_feedback?: { next_actions?: string[] };
        }>;
      };

      assert.equal(Array.isArray(progress.visual_feedback), true);
      assert.equal(progress.visual_feedback?.length, 1);
      assert.equal(progress.visual_feedback?.[0]?.score, 84);
      assert.equal(progress.visual_feedback?.[0]?.verdict, 'revise');
      assert.equal(
        (progress.visual_feedback?.[0]?.qualitative_feedback?.next_actions?.length || 0) <= VISUAL_NEXT_ACTIONS_LIMIT,
        true,
      );
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('suppresses managed unmatched owner sidefiles without creating either an owner or canonical receipt scope', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-notify-managed-unmatched-'));
    const home = join(wd, 'home');
    const fakeBinDir = join(wd, 'bin');
    const canonicalSessionId = 'omx-canonical';
    const ownerSessionId = 'omx-unmatched-owner';
    try {
      const stateDir = join(wd, '.omx', 'state');
      const canonicalDir = join(stateDir, 'sessions', canonicalSessionId);
      await mkdir(canonicalDir, { recursive: true });
      await mkdir(fakeBinDir, { recursive: true });
      await writeFile(join(wd, '.omx', 'managed'), 'test fixture managed workspace');
      await writeFile(join(stateDir, 'session.json'), JSON.stringify({
        session_id: canonicalSessionId,
        cwd: wd,
      }, null, 2));
      await writeFile(join(canonicalDir, 'hud-state.json'), JSON.stringify({ turn_count: 7 }, null, 2));
      const fakeTmux = join(fakeBinDir, 'tmux');
      await writeFile(fakeTmux, `#!/usr/bin/env bash
set -eu
case "$*" in
  *"display-message -p -t %owner-pane #S") printf 'managed-session\\n' ;;
  *"show-option -qv -p -t %owner-pane @omx_pane_instance_id") printf '${ownerSessionId}\\n' ;;
  *) exit 0 ;;
esac
`);
      await chmod(fakeTmux, 0o755);

      const result = spawnSync(process.execPath, ['dist/scripts/notify-hook.js', JSON.stringify({
        cwd: wd,
        session_id: canonicalSessionId,
        type: 'agent-turn-complete',
        thread_id: 'th-managed-unmatched',
        turn_id: 'tu-managed-unmatched',
        input_messages: [],
        last_assistant_message: 'Waiting for user input.',
      })], {
        cwd: join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..'),
        encoding: 'utf-8',
        env: {
          ...process.env,
          HOME: home,
          CODEX_HOME: join(home, '.codex'),
          OMX_SESSION_ID: ownerSessionId,
          OMX_TEAM_WORKER: '',
          TMUX: '/tmp/tmux-1000/default,1,0',
          TMUX_PANE: '%owner-pane',
          PATH: `${fakeBinDir}:${process.env.PATH || ''}`,
        },
      });
      assert.equal(result.status, 0, result.stderr || result.stdout);

      assert.deepEqual(
        JSON.parse(await readFile(join(canonicalDir, 'hud-state.json'), 'utf-8')),
        { turn_count: 7 },
      );
      assert.equal(existsSync(join(canonicalDir, 'notify-hook-state.json')), false);
      assert.equal(existsSync(join(canonicalDir, 'idle-notif-cooldown.json')), false);
      assert.equal(existsSync(join(canonicalDir, 'session-idle-hook-state.json')), false);
      assert.equal(existsSync(join(canonicalDir, 'lifecycle-notif-state.json')), false);
      assert.equal(existsSync(join(stateDir, 'sessions', ownerSessionId)), false);
      assert.equal(existsSync(join(home, '.omx', 'state', 'reply-session-registry.jsonl')), false);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('rejects a missing notify fork without creating the requested target', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-notify-missing-fork-'));
    try {
      const stateDir = join(wd, '.omx', 'state');
      const canonicalSessionId = 'omx-canonical';
      const payloadSessionId = 'codex-owner';
      await mkdir(join(stateDir, 'sessions', canonicalSessionId), { recursive: true });
      await writeFile(join(wd, '.omx', 'managed'), 'test fixture managed workspace');
      await writeFile(join(stateDir, 'session.json'), JSON.stringify({
        session_id: canonicalSessionId,
        native_session_id: payloadSessionId,
        cwd: wd,
      }));

      const result = runNotifyHook({
        cwd: wd,
        session_id: payloadSessionId,
        type: 'agent-turn-complete',
        input_messages: [],
        last_assistant_message: 'ok',
      }, { OMX_SESSION_ID: 'fork-missing' });
      assert.equal(result.status, 0, result.stderr || result.stdout);
      assert.equal(existsSync(join(stateDir, 'sessions', 'fork-missing')), false);
      const diagnostics = await readFile(join(wd, '.omx', 'logs', `omx-${new Date().toISOString().slice(0, 10)}.jsonl`), 'utf-8');
      assert.match(diagnostics, /"reason":"notify_fork_missing"/);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('rejects no-input leader turns before creating a session scope', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-notify-no-input-reject-'));
    try {
      const stateDir = join(wd, '.omx', 'state');
      await mkdir(stateDir, { recursive: true });
      await writeFile(join(wd, '.omx', 'managed'), 'test fixture managed workspace');

      const result = runNotifyHook({
        cwd: wd,
        type: 'agent-turn-complete',
        input_messages: [],
        last_assistant_message: 'ok',
      });
      assert.equal(result.status, 0, result.stderr || result.stdout);
      assert.equal(existsSync(join(stateDir, 'sessions')), false);
      const diagnostics = await readFile(join(wd, '.omx', 'logs', `omx-${new Date().toISOString().slice(0, 10)}.jsonl`), 'utf-8');
      assert.match(diagnostics, /"reason":"payload_session_absent"/);
      assert.equal(diagnostics.includes(wd), false);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('rejects malformed owner environment before foreign state mutation', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-notify-malformed-owner-'));
    try {
      const stateDir = join(wd, '.omx', 'state');
      const canonicalSessionId = 'omx-canonical';
      const payloadSessionId = 'codex-owner';
      const canonicalDir = join(stateDir, 'sessions', canonicalSessionId);
      await mkdir(canonicalDir, { recursive: true });
      await writeFile(join(wd, '.omx', 'managed'), 'test fixture managed workspace');
      await writeFile(join(stateDir, 'session.json'), JSON.stringify({
        session_id: canonicalSessionId,
        native_session_id: payloadSessionId,
        cwd: wd,
      }));
      await writeFile(join(canonicalDir, 'hud-state.json'), JSON.stringify({ turn_count: 7 }));

      const result = runNotifyHook({
        cwd: wd,
        session_id: payloadSessionId,
        type: 'agent-turn-complete',
        input_messages: [],
        last_assistant_message: 'ok',
      }, { OMX_SESSION_ID: '../malformed-owner' });
      assert.equal(result.status, 0, result.stderr || result.stdout);
      assert.deepEqual(JSON.parse(await readFile(join(canonicalDir, 'hud-state.json'), 'utf-8')), { turn_count: 7 });
      assert.equal(existsSync(join(stateDir, 'sessions', 'malformed-owner')), false);
      const diagnostics = await readFile(join(wd, '.omx', 'logs', `omx-${new Date().toISOString().slice(0, 10)}.jsonl`), 'utf-8');
      assert.match(diagnostics, /"reason":"owner_env_invalid"/);
      assert.equal(diagnostics.includes('../malformed-owner'), false);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('writes HUD metrics under OMX_ROOT instead of the project cwd', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-notify-metrics-root-'));
    try {
      const runtimeRoot = join(wd, 'runtime-root');
      const stateDir = join(runtimeRoot, '.omx', 'state');
      await mkdir(join(wd, '.omx'), { recursive: true });
      await mkdir(stateDir, { recursive: true });
      await writeFile(join(wd, '.omx', 'setup-scope.json'), '{}');
      await writeFile(join(stateDir, 'session.json'), JSON.stringify({
        session_id: 'sess-metrics-root',
        native_session_id: 'th-metrics-root',
        cwd: wd,
        state_root: stateDir,
      }));

      const result = runNotifyHook({
        cwd: wd,
        type: 'agent-turn-complete',
        thread_id: 'th-metrics-root',
        turn_id: 'tu-metrics-root',
        input_messages: [],
        last_assistant_message: 'ok',
      }, {
        OMX_SESSION_ID: 'sess-metrics-root',
        OMX_ROOT: runtimeRoot,
        OMX_STATE_ROOT: '',
        OMX_TEAM_STATE_ROOT: '',
      });
      assert.equal(result.status, 0, result.stderr || result.stdout);

      const rootMetrics = JSON.parse(await readFile(join(runtimeRoot, '.omx', 'metrics.json'), 'utf-8'));
      assert.equal(rootMetrics.total_turns, 1);
      assert.equal(rootMetrics.session_turns, 1);
      assert.equal(existsSync(join(wd, '.omx', 'metrics.json')), false);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('preserves native SubagentStop completion when a trailing child turn-complete notify arrives', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-notify-native-child-terminal-'));
    try {
      const sessionId = 'sess-native-child-terminal';
      const root = 'codex-root';
      const child = 'codex-child';
      await writeSessionStart(wd, sessionId, { nativeSessionId: root, pid: process.pid });
      recordNativeSubagentAuthorityObservation(wd, {
        sessionIds: [sessionId],
        childThreadId: child,
        parentThreadId: root,
        rootNativeSessionId: root,
        authorityEvidence: 'valid',
        nativeStart: { turnId: 'child-turn-1' },
      });
      await recordSubagentTurnForSession(wd, {
        sessionId,
        threadId: child,
        turnId: 'child-turn-1',
        completed: true,
        completionSource: 'native_stop_event',
      });
      const before = (await readSubagentTrackingState(wd)).sessions[sessionId]?.threads[child];
      assert.ok(before?.completed_at);
      assert.equal(before?.status, 'closed');

      const result = runNotifyHook({
        cwd: wd,
        type: 'agent-turn-complete',
        session_id: root,
        thread_id: child,
        turn_id: 'child-turn-1',
        input_messages: [],
        last_assistant_message: 'done',
      });
      assert.equal(result.status, 0, result.stderr || result.stdout);

      const after = (await readSubagentTrackingState(wd)).sessions[sessionId]?.threads[child];
      assert.equal(after?.completed_at, before.completed_at);
      assert.equal(after?.status, 'closed');
      assert.equal(after?.native_started_at, before.native_started_at);
      assert.equal((await readAllState(wd)).nativeAgents?.some((agent) => agent.name === child), false);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('writes notify-hook logs under OMX_ROOT instead of the project cwd', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-notify-logs-root-'));
    try {
      const runtimeRoot = join(wd, 'runtime-root');
      const stateDir = join(runtimeRoot, '.omx', 'state');
      await mkdir(join(wd, '.omx'), { recursive: true });
      await mkdir(stateDir, { recursive: true });
      await writeFile(join(wd, '.omx', 'setup-scope.json'), '{}');
      await writeFile(join(stateDir, 'session.json'), JSON.stringify({
        session_id: 'sess-logs-root',
        cwd: wd,
        state_root: stateDir,
      }));

      const result = runNotifyHook({
        cwd: wd,
        type: 'agent-turn-complete',
        thread_id: 'sess-logs-root',
        turn_id: 'tu-logs-root',
        input_messages: [],
        last_assistant_message: '## Verification Report\n**Status**: PASS\nAll good.',
      }, {
        OMX_SESSION_ID: 'sess-logs-root',
        OMX_ROOT: runtimeRoot,
        OMX_STATE_ROOT: '',
        OMX_TEAM_STATE_ROOT: '',
      });
      assert.equal(result.status, 0, result.stderr || result.stdout);

      const rootLog = join(runtimeRoot, '.omx', 'logs', `notify-hook-${new Date().toISOString().split('T')[0]}.jsonl`);
      assert.equal(existsSync(rootLog), true, `expected notify-hook log under ${rootLog}`);
      assert.match(await readFile(rootLog, 'utf-8'), /visual_verdict_persisted/);
      assert.equal(existsSync(join(wd, '.omx', 'logs')), false);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('does not activate another chat\'s session state for a thread-only turn-complete notify', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-notify-foreign-thread-'));
    try {
      const stateDir = join(wd, '.omx', 'state');
      const sessionId = 'chat-b-session';
      const threadB = 'chat-b-thread';
      const threadA = 'chat-a-thread';
      const sessionDir = join(stateDir, 'sessions', sessionId);
      await mkdir(sessionDir, { recursive: true });
      await writeFile(join(wd, '.omx', 'managed'), 'test fixture managed workspace');
      await writeFile(join(stateDir, 'session.json'), JSON.stringify({
        session_id: sessionId,
        native_session_id: threadB,
        started_at: new Date().toISOString(),
        cwd: wd,
      }));

      const result = runNotifyHook({
        cwd: wd,
        type: 'agent-turn-complete',
        'thread-id': threadA,
        'turn-id': 'turn-a',
        'input-messages': ['$ralplan design the fix'],
        'last-assistant-message': 'Plan ready',
      });
      assert.equal(result.status, 0, result.stderr || result.stdout);
      assert.equal(existsSync(join(sessionDir, 'ralplan-state.json')), false);
      assert.equal(existsSync(join(sessionDir, 'skill-active-state.json')), false);
      assert.equal(existsSync(join(sessionDir, 'notify-hook-state.json')), false);
      assert.equal(existsSync(join(stateDir, 'sessions', threadA)), false);

      const diagnostics = await readFile(join(wd, '.omx', 'logs', `omx-${new Date().toISOString().slice(0, 10)}.jsonl`), 'utf-8');
      assert.match(diagnostics, /"reason":"notify_thread_unbound"/);
      assert.equal(diagnostics.includes(threadA), false);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('keeps a thread-only turn-complete notify bound to the selected session alias', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-notify-bound-thread-'));
    try {
      const stateDir = join(wd, '.omx', 'state');
      const canonicalSessionId = 'omx-canonical-alias';
      const nativeSessionId = 'codex-native-alias';
      const sessionDir = join(stateDir, 'sessions', canonicalSessionId);
      await mkdir(sessionDir, { recursive: true });
      await writeFile(join(wd, '.omx', 'managed'), 'test fixture managed workspace');
      await writeFile(join(stateDir, 'session.json'), JSON.stringify({
        session_id: canonicalSessionId,
        native_session_id: nativeSessionId,
        started_at: new Date().toISOString(),
        cwd: wd,
      }));

      const result = runNotifyHook({
        cwd: wd,
        type: 'agent-turn-complete',
        'thread-id': nativeSessionId,
        'turn-id': 'turn-bound',
        'input-messages': ['$ralplan design the fix'],
        'last-assistant-message': 'Plan ready',
      });
      assert.equal(result.status, 0, result.stderr || result.stdout);
      const mode = JSON.parse(await readFile(join(sessionDir, 'ralplan-state.json'), 'utf-8')) as Record<string, unknown>;
      assert.equal(mode.session_id, canonicalSessionId);
      assert.equal(mode.owner_codex_session_id, nativeSessionId);
      assert.equal(mode.thread_id, nativeSessionId);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('suppresses a tracked child thread turn-complete notify without mutating the parent session', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-notify-child-thread-'));
    try {
      const stateDir = join(wd, '.omx', 'state');
      const sessionId = 'chat-parent-session';
      const rootThread = 'chat-parent-thread';
      const childThread = 'chat-child-thread';
      const sessionDir = join(stateDir, 'sessions', sessionId);
      await mkdir(sessionDir, { recursive: true });
      await writeFile(join(wd, '.omx', 'managed'), 'test fixture managed workspace');
      await writeFile(join(stateDir, 'session.json'), JSON.stringify({
        session_id: sessionId,
        native_session_id: rootThread,
        started_at: new Date().toISOString(),
        cwd: wd,
      }));
      await recordSubagentTurnForSession(wd, {
        sessionId,
        threadId: childThread,
        kind: 'subagent',
      });

      const result = runNotifyHook({
        cwd: wd,
        type: 'agent-turn-complete',
        'thread-id': childThread,
        'turn-id': 'turn-child',
        'input-messages': ['$ralplan design the fix'],
        'last-assistant-message': 'Child done',
      });
      assert.equal(result.status, 0, result.stderr || result.stdout);
      assert.equal(existsSync(join(sessionDir, 'ralplan-state.json')), false);
      assert.equal(existsSync(join(sessionDir, 'skill-active-state.json')), false);
      assert.equal(existsSync(join(sessionDir, 'notify-hook-state.json')), false);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('authorizes session-less notify through OMX_SESSION_ID when the pointer has no native id', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-notify-owner-env-no-native-'));
    try {
      const stateDir = join(wd, '.omx', 'state');
      const sessionId = 'omx-session-no-native';
      const threadId = 'notify-thread-no-native';
      const sessionDir = join(stateDir, 'sessions', sessionId);
      await mkdir(sessionDir, { recursive: true });
      await writeFile(join(wd, '.omx', 'managed'), 'test fixture managed workspace');
      await writeFile(join(stateDir, 'session.json'), JSON.stringify({
        session_id: sessionId,
        owner_codex_session_id: threadId,
        started_at: new Date().toISOString(),
        cwd: wd,
      }));

      const result = runNotifyHook({
        cwd: wd,
        type: 'agent-turn-complete',
        'thread-id': threadId,
        'turn-id': 'turn-owner-env-no-native',
        'input-messages': ['$ralplan design the fix'],
        'last-assistant-message': 'Plan ready',
      }, { OMX_SESSION_ID: sessionId });
      assert.equal(result.status, 0, result.stderr || result.stdout);
      const mode = JSON.parse(await readFile(join(sessionDir, 'ralplan-state.json'), 'utf-8')) as Record<string, unknown>;
      assert.equal(mode.session_id, sessionId);
      assert.equal(mode.thread_id, threadId);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('authorizes session-less notify through OMX_SESSION_ID when the pointer native id differs', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-notify-owner-env-alias-'));
    try {
      const stateDir = join(wd, '.omx', 'state');
      const sessionId = 'omx-session-stable';
      const oldNativeId = 'codex-native-old';
      const newThreadId = 'codex-thread-new';
      const sessionDir = join(stateDir, 'sessions', sessionId);
      await mkdir(sessionDir, { recursive: true });
      await writeFile(join(wd, '.omx', 'managed'), 'test fixture managed workspace');
      await writeFile(join(stateDir, 'session.json'), JSON.stringify({
        session_id: sessionId,
        native_session_id: oldNativeId,
        owner_codex_session_id: newThreadId,
        started_at: new Date().toISOString(),
        cwd: wd,
      }));

      const result = runNotifyHook({
        cwd: wd,
        type: 'agent-turn-complete',
        'thread-id': newThreadId,
        'turn-id': 'turn-owner-env-alias',
        'input-messages': ['$ralplan design the fix'],
        'last-assistant-message': 'Plan ready',
      }, { OMX_SESSION_ID: sessionId });
      assert.equal(result.status, 0, result.stderr || result.stdout);
      const mode = JSON.parse(await readFile(join(sessionDir, 'ralplan-state.json'), 'utf-8')) as Record<string, unknown>;
      assert.equal(mode.session_id, sessionId);
      assert.equal(mode.thread_id, newThreadId);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });
});
