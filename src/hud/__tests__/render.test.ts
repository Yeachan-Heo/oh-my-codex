import { describe, it, mock, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { getHudRenderMaxLines, renderHud } from '../render.js';
import type { HudRenderContext } from '../types.js';
import { setColorEnabled } from '../colors.js';

const RESET = '\x1b[0m';
const DIM = '\x1b[2m';
const GREEN = '\x1b[32m';
const YELLOW = '\x1b[33m';
const CYAN = '\x1b[36m';

function stripSgr(text: string): string {
  return text.replace(/\x1b\[[0-9;]*m/g, '');
}

afterEach(() => {
  mock.restoreAll();
  setColorEnabled(true);
});

function emptyCtx(): HudRenderContext {
  return {
    version: null,
    gitBranch: null,
    ralph: null,
    ultrawork: null,
    autopilot: null,
    ralplan: null,
    deepInterview: null,
    autoresearch: null,
    codeReview: null,
    ultraqa: null,
    team: null,
    metrics: null,
    hudNotify: null,
    session: null,
  };
}

// ── Empty context ─────────────────────────────────────────────────────────────

describe('renderHud – empty context', () => {
  it('shows "No active modes." when nothing is active', () => {
    const result = renderHud(emptyCtx(), 'focused');
    assert.ok(result.includes('No active modes.'));
  });

  it('includes the [OMX] label', () => {
    const result = renderHud(emptyCtx(), 'focused');
    assert.ok(result.includes('[OMX]'));
  });

  it('renders plain text with no ANSI escapes when colors are disabled', () => {
    setColorEnabled(false);
    const result = renderHud(emptyCtx(), 'focused');
    assert.equal(/\x1b\[[0-9;]*m/.test(result), false);
    assert.equal(result.includes('[OMX]'), true);
  });
});

// ── Version ───────────────────────────────────────────────────────────────────

describe('renderHud – stacked native agents', () => {
  it('keeps one live native agent per row below the HUD header in every preset', () => {
    mock.method(Date, 'now', () => Date.parse('2026-11-25T07:00:40.000Z'));
    const ctx = {
      ...emptyCtx(),
      nativeAgents: [
        { name: 'Banach', role: 'explore', firstSeenAt: '2026-11-25T07:00:00.000Z' },
        { name: 'Euler', role: 'executor', scope: 'HUD ownership', firstSeenAt: '2026-11-25T07:00:30.000Z' },
      ],
    };
    assert.equal(getHudRenderMaxLines(ctx), 4);
    for (const preset of ['minimal', 'focused', 'full'] as const) {
      const lines = stripSgr(renderHud(ctx, preset, { maxWidth: 64 })).split('\n');
      assert.match(lines[0], /agents:2/);
      assert.match(lines[1], /Banach.*explore.*40s/);
      assert.match(lines[2], /Euler.*executor.*10s.*HUD ownership/);
      assert.ok(lines.every(line => line.length <= 64));
    }
  });

  it('shows the side-panel agent path and turn count only when known and above one', () => {
    mock.method(Date, 'now', () => Date.parse('2026-11-25T07:00:40.000Z'));
    const ctx = {
      ...emptyCtx(),
      nativeAgents: [
        {
          name: 'Aristotle', role: 'executor', agentPath: '/root/hud_roster_check', turnCount: 3,
          firstSeenAt: '2026-11-25T07:00:00.000Z',
        },
        { name: 'Banach', role: 'explore', turnCount: 1, firstSeenAt: '2026-11-25T07:00:00.000Z' },
        { name: 'Euler', role: 'executor', agentPath: '/root/grouped/worker', firstSeenAt: '2026-11-25T07:00:30.000Z' },
      ],
    };
    const lines = stripSgr(renderHud(ctx, 'focused', { maxWidth: 96 })).split('\n');
    assert.match(lines[1], /● Aristotle \| executor \| 40s \| hud_roster_check \| turns:3$/);
    assert.match(lines[2], /● Banach\s+\| explore\s+\| 40s$/);
    assert.match(lines[3], /● Euler\s+\| executor \| 10s \| grouped\/worker$/);
  });

  it('aligns stacked native agent table columns across name, type, time, path, and turns', () => {
    mock.method(Date, 'now', () => Date.parse('2026-11-25T07:00:40.000Z'));
    const ctx = {
      ...emptyCtx(),
      nativeAgents: [
        {
          name: 'A', role: 'explore', agentPath: '/root/short', scope: 'hud', turnCount: 2,
          firstSeenAt: '2026-11-25T07:00:00.000Z',
        },
        {
          name: 'LongerAgent', role: 'executor', agentPath: '/root/very/long/agent/path', turnCount: 12,
          firstSeenAt: '2026-11-25T07:00:10.000Z',
        },
        {
          name: 'Mid', role: 'planner', agentPath: '/root/mid/path', turnCount: 2,
          firstSeenAt: '2026-11-25T07:00:20.000Z',
        },
      ],
    };
    const rows = stripSgr(renderHud(ctx, 'focused', { maxWidth: 120 })).split('\n').slice(1);
    assert.equal(rows.length, 3);
    const separators = rows.map(row => [...row.matchAll(/\|/g)].map(match => match.index));
    assert.deepEqual(separators[0], separators[1]);
    assert.deepEqual(separators[1], separators[2]);
    assert.match(rows[0], /A\s+\| explore\s+\| 40s \| short\s+\| hud\s+\| turns:2$/);
    assert.match(rows[1], /LongerAgent \| executor \| 30s \| very\/long\/agent\/path \| -\s+\| turns:12$/);
    assert.match(rows[2], /Mid\s+\| planner\s+\| 20s \| mid\/path\s+\| -\s+\| turns:2$/);
  });

  it('omits optional native agent columns that no row needs', () => {
    mock.method(Date, 'now', () => Date.parse('2026-11-25T07:00:40.000Z'));
    const ctx = {
      ...emptyCtx(),
      nativeAgents: [
        { name: 'Banach', role: 'explore', turnCount: 1, firstSeenAt: '2026-11-25T07:00:00.000Z' },
        { name: 'Euler', role: 'executor', agentPath: '/root/Euler', turnCount: 1, firstSeenAt: '2026-11-25T07:00:10.000Z' },
      ],
    };
    const rows = stripSgr(renderHud(ctx, 'focused', { maxWidth: 96 })).split('\n').slice(1);
    assert.deepEqual(rows, [
      '● Banach | explore  | 40s',
      '● Euler  | executor | 30s',
    ]);
    assert.ok(rows.every(row => !row.includes('turns:')));
    assert.ok(rows.every(row => !row.includes(' - ') && !row.includes('| -') && !row.endsWith(' |')));
  });

  it('deduplicates short nicknames and sanitizes native agent cells', () => {
    mock.method(Date, 'now', () => Date.parse('2026-11-25T07:00:40.000Z'));
    const ctx = {
      ...emptyCtx(),
      nativeAgents: [{
        name: 'Planner\n', role: 'Planner', agentPath: '/root/Planner', scope: 'safe\trole', turnCount: 1,
        firstSeenAt: '2026-11-25T07:00:00.000Z',
      }],
    };
    const rows = stripSgr(renderHud(ctx, 'focused', { maxWidth: 96 })).split('\n').slice(1);
    assert.deepEqual(rows, ['● Planner | 40s | saferole']);
    assert.doesNotMatch(rows[0], /[\x00-\x1f\x7f-\x9f]/);
  });

  it('drops trailing optional native agent columns to stay inside narrow widths', () => {
    mock.method(Date, 'now', () => Date.parse('2026-11-25T07:00:40.000Z'));
    const ctx = {
      ...emptyCtx(),
      nativeAgents: [
        {
          name: 'Aristotle', role: 'executor', agentPath: '/root/hud_roster_check', scope: 'hud', turnCount: 3,
          firstSeenAt: '2026-11-25T07:00:00.000Z',
        },
        {
          name: 'Banach', role: 'explore', agentPath: '/root/grouped/worker', turnCount: 1,
          firstSeenAt: '2026-11-25T07:00:10.000Z',
        },
      ],
    };
    const lines = stripSgr(renderHud(ctx, 'focused', { maxWidth: 40 })).split('\n');
    assert.ok(lines.every(line => line.length <= 40));
    const rows = lines.slice(1);
    assert.deepEqual(rows, [
      '● Aristotle | executor | 40s',
      '● Banach    | explore  | 30s',
    ]);
  });

  it('retains Team workers and fits native rows or overflow in the same height budget', () => {
    const ctx = {
      ...emptyCtx(),
      team: { active: true, workers: [{ name: 'worker-1', state: 'working' as const }] },
      nativeAgents: [{ name: 'Banach' }, { name: 'Euler' }],
    };
    const normal = stripSgr(renderHud(ctx, 'focused', { maxWidth: 36 })).split('\n');
    assert.match(normal[1], /worker-1 working/);
    assert.match(normal[2], /Banach/);
    assert.match(normal[3], /Euler/);
    const compact = stripSgr(renderHud(ctx, 'focused', { maxWidth: 36, maxLines: 3 })).split('\n');
    assert.equal(compact.length, 3);
    assert.match(compact[1], /worker-1 working/);
    assert.match(compact[2], /\+2 agents/);
  });
});

describe('renderHud – version', () => {
  it('strips the "v" prefix from a semver version', () => {
    const ctx = { ...emptyCtx(), version: 'v1.2.3' };
    const result = renderHud(ctx, 'focused');
    assert.ok(result.includes('[OMX#1.2.3]'));
  });

  it('keeps a plain version number as-is', () => {
    const ctx = { ...emptyCtx(), version: '2.0.0' };
    const result = renderHud(ctx, 'focused');
    assert.ok(result.includes('[OMX#2.0.0]'));
  });

  it('omits hash suffix when version is null', () => {
    const result = renderHud(emptyCtx(), 'focused');
    assert.ok(result.includes('[OMX]'));
    assert.ok(!result.includes('[OMX#'));
  });
});

// ── Git branch ────────────────────────────────────────────────────────────────

describe('renderHud – gitBranch', () => {
  it('renders the branch name wrapped in cyan', () => {
    const ctx = { ...emptyCtx(), gitBranch: 'main' };
    const result = renderHud(ctx, 'focused');
    assert.ok(result.includes(`${CYAN}main${RESET}`));
  });

  it('omits the branch element when null', () => {
    const result = renderHud(emptyCtx(), 'focused');
    assert.ok(!result.includes('main'));
  });
});

// ── GitGuardex finish ─────────────────────────────────────────────────────────────

describe('renderHud – GitGuardex finish', () => {
  it('renders the current finish step in every preset', () => {
    const ctx = {
      ...emptyCtx(),
      guardexFinish: {
        active: true as const,
        stage: 'ci',
        state: 'running',
        index: 6,
        total: 8,
        label: 'CI checks',
        updatedAt: new Date().toISOString(),
      },
    };

    for (const preset of ['minimal', 'focused', 'full'] as const) {
      assert.ok(stripSgr(renderHud(ctx, preset)).includes('gx:6/8 ci'));
    }
  });

  it('advances review animation at the one-second watch cadence', () => {
    const ctx = {
      ...emptyCtx(),
      guardexFinish: {
        active: true as const,
        stage: 'review',
        state: 'running',
        index: 4,
        total: 8,
        label: 'AI review',
        updatedAt: new Date().toISOString(),
      },
    };
    mock.method(Date, 'now', () => 0);
    const first = stripSgr(renderHud(ctx, 'focused'));
    mock.restoreAll();
    mock.method(Date, 'now', () => 1000);
    const second = stripSgr(renderHud(ctx, 'focused'));

    assert.match(first, /gx:4\/8 review [◐◓◑◒]/u);
    assert.match(second, /gx:4\/8 review [◐◓◑◒]/u);
    assert.notEqual(first, second);
  });

  it('does not animate a settled review phase', () => {
    const ctx = {
      ...emptyCtx(),
      guardexFinish: {
        active: true as const,
        stage: 'review',
        state: 'complete',
        index: 4,
        total: 8,
        label: 'AI review',
        updatedAt: new Date().toISOString(),
      },
    };

    assert.equal(stripSgr(renderHud(ctx, 'focused')).includes('◐'), false);
  });
});

// ── Ralph ─────────────────────────────────────────────────────────────────────

describe('renderHud – ralph', () => {
  it('renders ralph iteration info', () => {
    const ctx = { ...emptyCtx(), ralph: { active: true, iteration: 3, max_iterations: 10 } };
    const result = renderHud(ctx, 'focused');
    assert.ok(result.includes('ralph:3/10'));
  });

  it('falls back to a bare label when Ralph counters are unavailable', () => {
    const ctx = { ...emptyCtx(), ralph: { active: true } };
    const result = stripSgr(renderHud(ctx, 'focused'));
    assert.ok(result.includes('ralph'));
    assert.equal(result.includes('ralph:'), false);
  });

  it('omits ralph when null', () => {
    const result = renderHud(emptyCtx(), 'focused');
    assert.ok(!result.includes('ralph'));
  });
});

// ── Ultrawork ─────────────────────────────────────────────────────────────────

describe('renderHud – ultrawork', () => {
  it('renders "ultrawork" in cyan', () => {
    const ctx = { ...emptyCtx(), ultrawork: { active: true } };
    const result = renderHud(ctx, 'focused');
    assert.ok(result.includes(`${CYAN}ultrawork${RESET}`));
  });

  it('omits ultrawork when null', () => {
    const result = renderHud(emptyCtx(), 'focused');
    assert.ok(!result.includes('ultrawork'));
  });
});

// ── Autopilot ─────────────────────────────────────────────────────────────────

describe('renderHud – autopilot', () => {
  it('renders autopilot with the current phase', () => {
    const ctx = { ...emptyCtx(), autopilot: { active: true, current_phase: 'planning' } };
    const result = renderHud(ctx, 'focused');
    assert.ok(result.includes(`${YELLOW}autopilot:planning${RESET}`));
  });

  it('defaults phase to "active" when not set', () => {
    const ctx = { ...emptyCtx(), autopilot: { active: true } };
    const result = renderHud(ctx, 'focused');
    assert.ok(result.includes('autopilot:active'));
  });

  it('omits autopilot when null', () => {
    const result = renderHud(emptyCtx(), 'focused');
    assert.ok(!result.includes('autopilot'));
  });
});

// ── Ralplan ───────────────────────────────────────────────────────────────────

describe('renderHud – ralplan', () => {
  it('renders ralplan with the current phase', () => {
    const ctx = { ...emptyCtx(), ralplan: { active: true, current_phase: 'review' } };
    const result = renderHud(ctx, 'focused');
    assert.ok(result.includes(`${CYAN}ralplan:review${RESET}`));
  });

  it('renders iteration display when ralplan iteration is present', () => {
    const ctx = { ...emptyCtx(), ralplan: { active: true, iteration: 2, planning_complete: false } };
    const result = renderHud(ctx, 'focused');
    assert.ok(result.includes(`${CYAN}ralplan:2/?${RESET}`));
  });
});

// ── Deep interview ────────────────────────────────────────────────────────────

describe('renderHud – deepInterview', () => {
  it('renders interview with the current phase', () => {
    const ctx = { ...emptyCtx(), deepInterview: { active: true, current_phase: 'intent-first' } };
    const result = renderHud(ctx, 'focused');
    assert.ok(result.includes(`${YELLOW}interview:intent-first${RESET}`));
  });

  it('shows a lock suffix when input lock is active', () => {
    const ctx = { ...emptyCtx(), deepInterview: { active: true, current_phase: 'deep-interview', input_lock_active: true } };
    const result = renderHud(ctx, 'focused');
    assert.ok(result.includes('interview:deep-interview:lock'));
  });
});

// ── Autoresearch ──────────────────────────────────────────────────────────────

describe('renderHud – autoresearch', () => {
  it('renders research with the current phase', () => {
    const ctx = { ...emptyCtx(), autoresearch: { active: true, current_phase: 'running' } };
    const result = renderHud(ctx, 'focused');
    assert.ok(result.includes(`${CYAN}research:running${RESET}`));
  });
});

// ── Code review ───────────────────────────────────────────────────────────────

describe('renderHud – code-review', () => {
  it('renders code-review with the current phase', () => {
    const ctx = { ...emptyCtx(), codeReview: { active: true, current_phase: 'running' } };
    const result = renderHud(ctx, 'focused');
    assert.ok(result.includes(`${GREEN}code-review:running${RESET}`));
  });

  it('suppresses duplicate late autopilot code-review status', () => {
    const ctx = {
      ...emptyCtx(),
      autopilot: { active: true, current_phase: 'code-review' },
      codeReview: { active: true, current_phase: 'autopilot', source: 'autopilot' as const },
    };
    const result = stripSgr(renderHud(ctx, 'focused'));
    assert.ok(result.includes('autopilot:code-review'));
    assert.equal(result.includes('code-review:running'), false);
  });

  it('drops mismatched autopilot-derived late gate labels', () => {
    const ctx = {
      ...emptyCtx(),
      autopilot: { active: true, current_phase: 'code-review' },
      codeReview: { active: true, current_phase: 'autopilot', source: 'autopilot' as const },
      ultraqa: { active: true, current_phase: 'autopilot', source: 'autopilot' as const },
    };
    const result = stripSgr(renderHud(ctx, 'focused'));
    assert.ok(result.includes('autopilot:code-review'));
    assert.equal(result.includes('qa:autopilot'), false);
    assert.equal(result.includes('autopilot:ultraqa'), false);
  });

  it('keeps autopilot visible when only a mismatched derived late gate exists', () => {
    const ctx = {
      ...emptyCtx(),
      autopilot: { active: true, current_phase: 'code-review' },
      ultraqa: { active: true, current_phase: 'autopilot', source: 'autopilot' as const },
    };
    const result = stripSgr(renderHud(ctx, 'focused'));
    assert.ok(result.includes('autopilot:code-review'));
    assert.equal(result.includes('qa:autopilot'), false);
  });

  it('keeps canonical code-review distinct from an autopilot late phase', () => {
    const ctx = {
      ...emptyCtx(),
      autopilot: { active: true, current_phase: 'code-review' },
      codeReview: { active: true, current_phase: 'planning', source: 'canonical-skill' as const },
    };
    const result = stripSgr(renderHud(ctx, 'focused'));
    assert.ok(result.includes('autopilot:code-review'));
    assert.ok(result.includes('code-review:planning'));
  });
});

// ── Ultraqa ───────────────────────────────────────────────────────────────────

describe('renderHud – ultraqa', () => {
  it('renders qa with the current phase', () => {
    const ctx = { ...emptyCtx(), ultraqa: { active: true, current_phase: 'diagnose' } };
    const result = renderHud(ctx, 'focused');
    assert.ok(result.includes(`${GREEN}qa:diagnose${RESET}`));
  });

  it('suppresses duplicate late autopilot ultraqa status', () => {
    const ctx = {
      ...emptyCtx(),
      autopilot: { active: true, current_phase: 'ultraqa' },
      ultraqa: { active: true, current_phase: 'autopilot', source: 'autopilot' as const },
    };
    const result = stripSgr(renderHud(ctx, 'focused'));
    assert.ok(result.includes('autopilot:ultraqa'));
    assert.equal(result.includes('qa:autopilot'), false);
  });
});

// ── Team ──────────────────────────────────────────────────────────────────────

describe('renderHud – team', () => {
  it('colors reported working agents green', () => {
    const ctx = { ...emptyCtx(), team: { active: true, workers: [{ name: 'worker-1', state: 'working' as const }] } };
    assert.ok(renderHud(ctx, 'focused').includes(`${GREEN}worker-1 working${RESET}`));
  });

  it('aligns worker columns despite different names, states, roles, and missing task IDs', () => {
    const ctx = { ...emptyCtx(), team: { active: true, workers: [
      { name: 'worker-1', state: 'working' as const, taskId: '2', role: 'executor', paneId: '%9' },
      { name: 'worker-15', state: 'blocked' as const, role: 'verifier', paneId: '%100' },
      { name: 'reviewer', state: 'idle' as const, taskId: '123', role: 'reviewer', paneId: '%11' },
    ] } };
    const rows = stripSgr(renderHud(ctx, 'focused', { maxWidth: 100 })).split('\n').slice(1);
    assert.equal(rows.length, 3);
    const separators = rows.map(row => [...row.matchAll(/\|/g)].map(match => match.index));
    assert.deepEqual(separators[0], separators[1]);
    assert.deepEqual(separators[1], separators[2]);
    assert.equal(rows[0].indexOf('working'), rows[1].indexOf('blocked'));
    assert.equal(rows[1].indexOf('blocked'), rows[2].indexOf('idle'));
  });

  it('shows every worker on its own live-status row, including a fifteen-worker team', () => {
    const workers = Array.from({ length: 15 }, (_, i) => ({
      name: `worker-${i + 1}`,
      role: 'executor',
      state: 'working' as const,
      taskId: String(i + 1),
      paneId: `%${i + 10}`,
    }));
    const ctx = { ...emptyCtx(), team: { active: true, team_name: 'checkout', agent_count: 15, workers } };
    for (const preset of ['minimal', 'focused', 'full'] as const) {
      const lines = stripSgr(renderHud(ctx, preset, { maxWidth: 80 })).split('\n');
      assert.equal(getHudRenderMaxLines(ctx), 17);
      for (const worker of workers) {
        assert.equal(lines.filter(line => new RegExp(`${worker.name}\\s+working`).test(line)).length, 1);
        assert.ok(lines.some(line => line.includes(`task:${worker.taskId} `) && line.includes(worker.paneId)));
      }
      assert.ok(lines.every(line => line.length <= 80));
    }
  });

  it('refreshes worker states and drops the roster after the team stops', () => {
    const team = { active: true, team_name: 'checkout', workers: [{ name: 'worker-1', state: 'working' as const }] };
    assert.ok(stripSgr(renderHud({ ...emptyCtx(), team }, 'focused')).includes('worker-1 working'));
    const updated = { ...team, workers: [{ name: 'worker-1', state: 'done' as const }] };
    const result = stripSgr(renderHud({ ...emptyCtx(), team: updated }, 'focused'));
    assert.ok(result.includes('worker-1 done'));
    assert.ok(!result.includes('worker-1 working'));
    assert.ok(!renderHud({ ...emptyCtx(), team: { ...updated, active: false } }, 'focused').includes('worker-1'));
    assert.equal(getHudRenderMaxLines({ team: null, ultragoal: null }), 2);
  });

  it('bounds roster rows and reports overflow when a caller explicitly limits height', () => {
    const ctx = {
      ...emptyCtx(),
      team: {
        active: true,
        workers: Array.from({ length: 15 }, (_, i) => ({ name: `worker-${i + 1}`, state: 'unknown' as const })),
      },
    };
    const lines = stripSgr(renderHud(ctx, 'focused', { maxWidth: 48, maxLines: 4 })).split('\n');
    assert.equal(lines.length, 4);
    assert.ok(lines[3].includes('+13 workers'));
    assert.ok(lines.every(line => line.length <= 48));
  });

  it('keeps status and task visible before optional metadata on narrow panes', () => {
    const ctx = { ...emptyCtx(), team: { active: true, workers: [{
      name: 'worker-15', state: 'blocked' as const, taskId: '42',
      role: 'very-long-specialist-role', paneId: '%123',
    }] } };
    const result = stripSgr(renderHud(ctx, 'focused', { maxWidth: 48 }));
    assert.ok(result.includes('worker-15 blocked | task:42'));
    assert.ok(result.split('\n').every(line => line.length <= 48));
  });

  it('budgets identity, full status, and task before optional columns at 16 and 24 columns', () => {
    const workers = [
      { name: 'worker-20', state: 'blocked' as const, taskId: '42', role: 'executor', paneId: '%123' },
      { name: 'very-long-worker-name', state: 'draining' as const, taskId: '17', role: 'long-specialist-role' },
      { name: 'worker-1', state: 'idle' as const },
    ];
    for (const maxWidth of [16, 24]) {
      const rows = stripSgr(renderHud({ ...emptyCtx(), team: { active: true, workers } }, 'focused', { maxWidth })).split('\n').slice(1);
      assert.equal(rows.length, 3);
      assert.match(rows[0], /blocked.*(?:task:|#)42/);
      assert.match(rows[1], /draining.*(?:task:|#)17/);
      assert.match(rows[2], /idle/);
      assert.ok(rows.every(row => row.length <= maxWidth));
      assert.ok(rows.every(row => !row.includes('executor') && !row.includes('pane:')));
      assert.equal(rows[0].indexOf('blocked'), rows[1].indexOf('draining'));
    }
  });

  it('keeps the team name alongside the worker count in every preset', () => {
    const ctx = {
      ...emptyCtx(),
      version: '0.21.3',
      gitBranch: 'open-seo/main',
      team: { active: true, team_name: 'recodee-one-fifteen', agent_count: 15 },
    };
    for (const preset of ['minimal', 'focused', 'full'] as const) {
      const result = stripSgr(renderHud(ctx, preset));
      assert.ok(result.startsWith('[OMX#0.21.3] team:recodee-one-fifteen (15 workers) | open-seo/main'));
    }
  });

  it('keeps team identity ahead of long repository labels in narrow panes', () => {
    const ctx = {
      ...emptyCtx(),
      gitBranch: 'repository/feature/' + 'long-branch-'.repeat(20),
      team: { active: true, team_name: 'checkout', agent_count: 3 },
    };
    const result = stripSgr(renderHud(ctx, 'focused', { maxWidth: 48, maxLines: 1 }));
    assert.ok(result.startsWith('[OMX] team:checkout (3 workers)'));
    assert.ok(result.length <= 48);
  });

  it('sanitizes team names and omits invalid worker counts', () => {
    for (const count of [0, -1, 1.5, NaN, Infinity]) {
      const ctx = {
        ...emptyCtx(),
        team: { active: true, team_name: '  my\nteam\t  ', agent_count: count },
      };
      const result = stripSgr(renderHud(ctx, 'focused'));
      assert.equal(result, '[OMX] team:myteam');
    }
  });

  it('does not show inactive teams', () => {
    const ctx = { ...emptyCtx(), team: { active: false, team_name: 'finished', agent_count: 3 } };
    assert.ok(!renderHud(ctx, 'focused').includes('team:'));
  });

  it('includes the team name once in the combined ultragoal summary', () => {
    const ctx = {
      ...emptyCtx(),
      team: { active: true, team_name: 'checkout', agent_count: 3 },
      ultragoal: {
        active: true,
        total: 2,
        complete: 1,
        pending: 0,
        inProgress: 1,
        failed: 0,
        reviewBlocked: 0,
        needsUserDecision: 0,
        progressTotal: 2,
      },
    };
    const result = stripSgr(renderHud(ctx, 'focused'));
    assert.ok(result.includes('ultragoal 1/2 + team:checkout (3 workers)'));
    const crowded = { ...ctx, gitBranch: 'long-repository/'.repeat(12),
      ralph: { active: true, iteration: 2, max_iterations: 10 },
      ultrawork: { active: true }, autopilot: { active: true, current_phase: 'implementing' },
      ralplan: { active: true, current_phase: 'consensus' },
    };
    for (const preset of ['minimal', 'focused', 'full'] as const) {
      const narrow = stripSgr(renderHud(crowded, preset, { maxWidth: 55, maxLines: 3 }));
      assert.ok(narrow.startsWith('[OMX] ultragoal 1/2 + team:checkout (3 workers)'), narrow);
    }
    assert.equal(result.split('team:checkout').length - 1, 1);
  });

  it('renders agent count when count > 0', () => {
    const ctx = { ...emptyCtx(), team: { active: true, agent_count: 3 } };
    const result = renderHud(ctx, 'focused');
    assert.ok(result.includes(`${GREEN}team:3 workers${RESET}`));
  });

  it('renders team name when count is absent', () => {
    const ctx = { ...emptyCtx(), team: { active: true, team_name: 'my-team' } };
    const result = renderHud(ctx, 'focused');
    assert.ok(result.includes(`${GREEN}team:my-team${RESET}`));
  });

  it('renders bare "team" when neither count nor name is set', () => {
    const ctx = { ...emptyCtx(), team: { active: true } };
    const result = renderHud(ctx, 'focused');
    assert.ok(result.includes(`${GREEN}team${RESET}`));
  });

  it('skips the count branch when agent_count is 0', () => {
    const ctx = { ...emptyCtx(), team: { active: true, agent_count: 0 } };
    const result = renderHud(ctx, 'focused');
    assert.ok(!result.includes('workers'));
    // Falls through to bare "team"
    assert.ok(result.includes(`${GREEN}team${RESET}`));
  });

  it('omits team when null', () => {
    const result = renderHud(emptyCtx(), 'focused');
    assert.ok(!result.includes('team'));
  });
});

// ── Ultragoal ────────────────────────────────────────────────────────────────

describe('renderHud – ultragoal', () => {
  it('uses a distinct accent for the current ultragoal only', () => {
    const ctx = {
      ...emptyCtx(),
      ultragoal: {
        active: true,
        status: 'in_progress',
        total: 2,
        complete: 0,
        pending: 1,
        inProgress: 1,
        failed: 0,
        reviewBlocked: 0,
        needsUserDecision: 0,
        progressTotal: 2,
        activeGoal: {
          id: 'G001-active',
          title: 'Active goal highlight',
          objective: 'highlight current goal',
          status: 'in_progress',
          index: 1,
        },
        nextGoals: [{
          id: 'G002-next',
          title: 'Next goal',
          objective: 'lower priority',
          status: 'pending',
          index: 2,
        }],
      },
    };

    const result = renderHud(ctx, 'focused', { maxWidth: 220, maxLines: 3 });

    assert.ok(result.includes('\x1b[35mG001-active: Active goal highlight\x1b[0m'));
    assert.ok(!result.includes('\x1b[35mG002-next'));
  });

  it('preserves the current ultragoal accent under constrained-width truncation', () => {
    const ctx = {
      ...emptyCtx(),
      ultragoal: {
        active: true,
        status: 'in_progress',
        total: 2,
        complete: 0,
        pending: 1,
        inProgress: 1,
        failed: 0,
        reviewBlocked: 0,
        needsUserDecision: 0,
        progressTotal: 2,
        activeGoal: {
          id: 'G001-active',
          title: 'Active goal highlight that must stay accented',
          objective: 'highlight current goal',
          status: 'in_progress',
          index: 1,
        },
        nextGoals: [{
          id: 'G002-next',
          title: 'Lower priority next goal that may be truncated',
          objective: 'lower priority',
          status: 'pending',
          index: 2,
        }],
      },
    };

    const result = renderHud(ctx, 'focused', { maxWidth: 80, maxLines: 6 });

    assert.ok(result.includes('\x1b[35m'), 'active goal accent should survive width truncation');
    assert.ok(stripSgr(result).split('\n').length <= 3);
  });

  it('clamps active ultragoal output to the adaptive max even when callers request more lines', () => {
    const ctx = {
      ...emptyCtx(),
      ralplan: { active: true, current_phase: 'review' },
      ultraqa: { active: true, current_phase: 'adversarial-e2e' },
      ultragoal: {
        active: true,
        status: 'in_progress',
        total: 2,
        complete: 0,
        pending: 1,
        inProgress: 1,
        failed: 0,
        reviewBlocked: 0,
        needsUserDecision: 0,
        progressTotal: 2,
        activeGoal: {
          id: 'G001-active',
          title: 'Active HUD work',
          objective: 'keep active summary compact',
          status: 'in_progress',
          index: 1,
        },
      },
    };

    const result = renderHud(ctx, 'focused', { maxWidth: 40, maxLines: 6 });

    assert.ok(result.split('\n').length <= 3);
  });

  it('renders active ultragoal progress and title in English', () => {
    const ctx = {
      ...emptyCtx(),
      ultragoal: {
        active: true,
        status: 'in_progress',
        total: 5,
        complete: 2,
        pending: 2,
        inProgress: 1,
        failed: 0,
        reviewBlocked: 0,
        needsUserDecision: 0,
        progressTotal: 5,
        activeGoal: {
          id: 'G003-tests',
          title: 'HUD progress display',
          objective: 'show active ultragoal objective in OMX HUD',
          status: 'in_progress',
          index: 3,
        },
      },
      metrics: { total_turns: 12, session_turns: 12, last_activity: '' },
    };

    const result = stripSgr(renderHud(ctx, 'focused'));

    assert.ok(result.includes('ultragoal 2/5 ▶ G003-tests: HUD progress display'));
    assert.ok(!result.includes('objective: show active ultragoal objective in OMX HUD'));
    assert.ok(!result.includes('목표'));
  });

  it('omits ultragoal when null', () => {
    const result = renderHud(emptyCtx(), 'focused');
    assert.ok(!result.includes('ultragoal'));
  });

  it('defaults no-ultragoal rendering to the compact line budget', () => {
    const result = renderHud({
      ...emptyCtx(),
      gitBranch: 'feature/adaptive-hud-line-budget-with-a-very-long-name',
      ralplan: { active: true, current_phase: 'consensus-complete' },
      ultraqa: { active: true, current_phase: 'adversarial-verification' },
      metrics: { total_turns: 100, session_turns: 12, last_activity: '', session_total_tokens: 125000 },
      hudNotify: { turn_count: 12, last_turn_at: new Date().toISOString() },
      session: { session_id: 'sess', started_at: new Date().toISOString() },
    }, 'focused', { maxWidth: 80 });

    assert.ok(!stripSgr(result).includes('ultragoal'));
    assert.ok(result.split('\n').length <= 2);
  });

  it('combines active ultragoal and team into one non-duplicated focused summary', () => {
    const ctx = {
      ...emptyCtx(),
      team: { active: true, agent_count: 4, team_name: 'hud-fix' },
      ultragoal: {
        active: true,
        status: 'in_progress',
        total: 4,
        complete: 1,
        pending: 2,
        inProgress: 1,
        failed: 0,
        reviewBlocked: 0,
        needsUserDecision: 0,
        progressTotal: 4,
        activeGoal: {
          id: 'G002-team-hud',
          title: 'Fix combined HUD rendering',
          objective: 'avoid duplicate ultragoal and team HUD summaries',
          status: 'in_progress',
          index: 2,
        },
      },
    };

    const result = stripSgr(renderHud(ctx, 'focused', { maxWidth: 220, maxLines: 3 }));

    assert.equal((result.match(/team:hud-fix \(4 workers\)/g) ?? []).length, 1);
    assert.equal((result.match(/ultragoal 1\/4/g) ?? []).length, 1);
    assert.ok(result.includes('ultragoal 1/4 + team:hud-fix (4 workers) ▶ G002-team-hud: Fix combined HUD rendering'));
    assert.ok(!result.includes(' | team:hud-fix (4 workers) | ultragoal'));
    assert.ok(result.split('\n').length <= 3);
  });

  it('omits completed ultragoal plans instead of showing stale progress', () => {
    const ctx = {
      ...emptyCtx(),
      ultragoal: {
        active: false,
        status: 'complete',
        total: 2,
        complete: 2,
        pending: 0,
        inProgress: 0,
        failed: 0,
        reviewBlocked: 0,
        needsUserDecision: 0,
        progressTotal: 2,
      },
    };

    const result = renderHud(ctx, 'focused');
    assert.ok(!result.includes('ultragoal'));
  });

  it('truncates long ultragoal objectives', () => {
    const longObjective = 'show active ultragoal objective in OMX HUD '.repeat(8);
    const ctx = {
      ...emptyCtx(),
      ultragoal: {
        active: true,
        status: 'in_progress',
        total: 1,
        complete: 0,
        pending: 0,
        inProgress: 1,
        failed: 0,
        reviewBlocked: 0,
        needsUserDecision: 0,
        progressTotal: 1,
        activeGoal: {
          id: '',
          title: '',
          objective: longObjective,
          status: 'in_progress',
          index: 1,
        },
      },
    };

    const result = stripSgr(renderHud(ctx, 'focused'));
    assert.ok(result.includes('objective: show active ultragoal objective in OMX HUD'));
    assert.ok(result.includes('…'));
    assert.ok(!result.includes(longObjective));
  });

  it('keeps long ultragoal title/objective summaries compact without duplicate ellipses', () => {
    const repeatedText = 'Build example component with helper, install example package and app package on the target';
    const ctx = {
      ...emptyCtx(),
      ultragoal: {
        active: true,
        status: 'in_progress',
        total: 6,
        complete: 0,
        pending: 5,
        inProgress: 1,
        failed: 0,
        reviewBlocked: 0,
        needsUserDecision: 0,
        progressTotal: 6,
        activeGoal: {
          id: 'G004-example-long-goal-id',
          title: `${repeatedText}...`,
          objective: `${repeatedText}, run diagnostics, and collect logs`,
          status: 'in_progress',
          index: 4,
        },
      },
    };

    const result = stripSgr(renderHud(ctx, 'focused', { maxWidth: 120, maxLines: 3 }));

    assert.ok(result.includes('ultragoal 0/6 ▶ G004-example-long-goal-id: Build example component with helper…'));
    assert.ok(!result.includes('objective:'));
    assert.ok(!result.includes('...'));
    assert.ok(!result.includes('……'));
    assert.ok(result.split('\n').length <= 3);
  });

  it('renders active ultragoal and omits lower-priority pending items to protect compactness', () => {
    const ctx = {
      ...emptyCtx(),
      ralplan: { active: true, current_phase: 'review' },
      ultraqa: { active: true, current_phase: 'adversarial-e2e' },
      ultragoal: {
        active: true,
        status: 'in_progress',
        total: 5,
        complete: 1,
        pending: 3,
        inProgress: 1,
        failed: 0,
        reviewBlocked: 0,
        needsUserDecision: 0,
        progressTotal: 5,
        activeGoal: {
          id: 'G002-active',
          title: 'Active HUD status',
          objective: 'show three active workflow statuses in the OMX HUD without clipping',
          status: 'in_progress',
          index: 2,
        },
        nextGoals: [
          {
            id: 'G003-next',
            title: 'Next verification item',
            objective: 'verify the HUD pane',
            status: 'pending',
            index: 3,
          },
          {
            id: 'G004-qa',
            title: 'Run UltraQA matrix',
            objective: 'exercise adversarial scenarios',
            status: 'pending',
            index: 4,
          },
          {
            id: 'G005-docs',
            title: 'Document compact summary',
            objective: 'document behavior',
            status: 'pending',
            index: 5,
          },
        ],
      },
    };

    const result = stripSgr(renderHud(ctx, 'focused', { maxWidth: 260, maxLines: 6 }));

    assert.ok(result.startsWith('[OMX]'));
    assert.ok(result.includes('ralplan:review'));
    assert.ok(result.includes('qa:adversarial-e2e'));
    assert.ok(result.includes('G002-active: Active HUD status'));
    assert.ok(!result.includes('G003-next: Next verification item (pending)'));
    assert.ok(!result.includes('G004-qa: Run UltraQA matrix (pending)'));
    assert.ok(!result.includes('G005-docs: Document compact summary (pending)'));
    assert.ok(result.split('\n').length <= 3);
  });

  it('renders fewer pending ultragoal items without empty separators', () => {
    const ctx = {
      ...emptyCtx(),
      ultragoal: {
        active: true,
        status: 'in_progress',
        total: 2,
        complete: 0,
        pending: 1,
        inProgress: 1,
        failed: 0,
        reviewBlocked: 0,
        needsUserDecision: 0,
        progressTotal: 2,
        activeGoal: {
          id: 'G001-active',
          title: 'Active HUD work',
          objective: 'keep active summary compact',
          status: 'in_progress',
          index: 1,
        },
        nextGoals: [{
          id: 'G002-next',
          title: 'Only next item',
          objective: 'handle fewer pending goals',
          status: 'pending',
          index: 2,
        }],
      },
    };

    const result = stripSgr(renderHud(ctx, 'focused', { maxWidth: 180, maxLines: 3 }));

    assert.ok(result.includes('G001-active: Active HUD work'));
    assert.ok(!result.includes('G002-next: Only next item (pending)'));
    assert.ok(!result.includes(' ·  · '));
    assert.ok(!result.includes('objective:'));
  });
});

// ── Metrics – turns ───────────────────────────────────────────────────────────

describe('renderHud – metrics (turns)', () => {
  it('renders session turn count', () => {
    const ctx = {
      ...emptyCtx(),
      metrics: { total_turns: 100, session_turns: 5, last_activity: '' },
    };
    const result = renderHud(ctx, 'focused');
    assert.ok(result.includes('turns:5'));
  });

  it('omits turns when metrics is null', () => {
    const result = renderHud(emptyCtx(), 'focused');
    assert.ok(!result.includes('turns'));
  });

  it('does not render stale metrics (last_activity before session start)', () => {
    const ctx = {
      ...emptyCtx(),
      session: { session_id: 's1', started_at: '2024-06-01T10:00:00Z' },
      metrics: {
        total_turns: 50,
        session_turns: 3,
        last_activity: '2024-06-01T09:00:00Z',  // before session start
      },
    };
    const result = renderHud(ctx, 'focused');
    assert.ok(!result.includes('turns:3'));
  });
});

// ── Metrics – tokens ──────────────────────────────────────────────────────────

describe('renderHud – metrics (tokens)', () => {
  it('renders session_total_tokens formatted as "k"', () => {
    const ctx = {
      ...emptyCtx(),
      metrics: { total_turns: 10, session_turns: 3, last_activity: '', session_total_tokens: 5000 },
    };
    const result = renderHud(ctx, 'focused');
    assert.ok(result.includes('tokens:5.0k'));
  });

  it('sums input and output tokens when session_total_tokens is absent', () => {
    const ctx = {
      ...emptyCtx(),
      metrics: {
        total_turns: 10,
        session_turns: 3,
        last_activity: '',
        session_input_tokens: 2000,
        session_output_tokens: 3000,
      },
    };
    const result = renderHud(ctx, 'focused');
    assert.ok(result.includes('tokens:5.0k'));
  });

  it('formats values in millions', () => {
    const ctx = {
      ...emptyCtx(),
      metrics: { total_turns: 10, session_turns: 3, last_activity: '', session_total_tokens: 2_500_000 },
    };
    const result = renderHud(ctx, 'focused');
    assert.ok(result.includes('tokens:2.5M'));
  });

  it('formats small values without suffix', () => {
    const ctx = {
      ...emptyCtx(),
      metrics: { total_turns: 10, session_turns: 3, last_activity: '', session_total_tokens: 500 },
    };
    const result = renderHud(ctx, 'focused');
    assert.ok(result.includes('tokens:500'));
  });

  it('omits tokens when total is 0', () => {
    const ctx = {
      ...emptyCtx(),
      metrics: { total_turns: 10, session_turns: 3, last_activity: '', session_total_tokens: 0 },
    };
    const result = renderHud(ctx, 'focused');
    assert.ok(!result.includes('tokens'));
  });
});

// ── Metrics – quota ───────────────────────────────────────────────────────────

describe('renderHud – metrics (quota)', () => {
  it('renders both 5-hour and weekly limits', () => {
    const ctx = {
      ...emptyCtx(),
      metrics: {
        total_turns: 10,
        session_turns: 3,
        last_activity: '',
        five_hour_limit_pct: 42.7,
        weekly_limit_pct: 15.3,
      },
    };
    const result = renderHud(ctx, 'focused');
    assert.ok(result.includes('quota:5h:43%,wk:15%'));
  });

  it('renders only 5-hour limit when weekly is absent', () => {
    const ctx = {
      ...emptyCtx(),
      metrics: {
        total_turns: 10,
        session_turns: 3,
        last_activity: '',
        five_hour_limit_pct: 60,
      },
    };
    const result = renderHud(ctx, 'focused');
    assert.ok(result.includes('quota:5h:60%'));
    assert.ok(!result.includes('wk:'));
  });

  it('omits quota when both limits are absent', () => {
    const ctx = {
      ...emptyCtx(),
      metrics: { total_turns: 10, session_turns: 3, last_activity: '' },
    };
    const result = renderHud(ctx, 'focused');
    assert.ok(!result.includes('quota'));
  });

  it('omits quota when both limits are 0', () => {
    const ctx = {
      ...emptyCtx(),
      metrics: {
        total_turns: 10,
        session_turns: 3,
        last_activity: '',
        five_hour_limit_pct: 0,
        weekly_limit_pct: 0,
      },
    };
    const result = renderHud(ctx, 'focused');
    assert.ok(!result.includes('quota'));
  });
});

// ── HudNotify – last activity ─────────────────────────────────────────────────

describe('renderHud – hudNotify (last activity)', () => {
  it('renders last activity in seconds', () => {
    const fixedNow = 1_700_000_030_000;
    const lastTurnAt = new Date(fixedNow - 30_000).toISOString();
    mock.method(Date, 'now', () => fixedNow);

    const ctx = { ...emptyCtx(), hudNotify: { last_turn_at: lastTurnAt, turn_count: 5 } };
    const result = renderHud(ctx, 'focused');
    assert.ok(result.includes('last:30s ago'));
  });

  it('renders last activity in minutes', () => {
    const fixedNow = 1_700_000_120_000;
    const lastTurnAt = new Date(fixedNow - 120_000).toISOString();
    mock.method(Date, 'now', () => fixedNow);

    const ctx = { ...emptyCtx(), hudNotify: { last_turn_at: lastTurnAt, turn_count: 5 } };
    const result = renderHud(ctx, 'focused');
    assert.ok(result.includes('last:2m ago'));
  });

  it('omits last activity when hudNotify is null', () => {
    const result = renderHud(emptyCtx(), 'focused');
    assert.ok(!result.includes('last:'));
  });

  it('omits last activity when timestamp is invalid', () => {
    const ctx = { ...emptyCtx(), hudNotify: { last_turn_at: 'not-a-date', turn_count: 5 } };
    const result = renderHud(ctx, 'focused');
    assert.ok(!result.includes('last:'));
  });

  it('clamps future last activity timestamps to zero seconds', () => {
    const fixedNow = 1_700_000_000_000;
    const lastTurnAt = new Date(fixedNow + 120_000).toISOString();
    mock.method(Date, 'now', () => fixedNow);

    const ctx = { ...emptyCtx(), hudNotify: { last_turn_at: lastTurnAt, turn_count: 5 } };
    const result = renderHud(ctx, 'focused');
    assert.ok(result.includes('last:0s ago'));
  });
});

// ── Session duration ──────────────────────────────────────────────────────────

describe('renderHud – session duration', () => {
  it('renders session duration in seconds', () => {
    const fixedNow = 1_700_000_030_000;
    const startedAt = new Date(fixedNow - 30_000).toISOString();
    mock.method(Date, 'now', () => fixedNow);

    const ctx = { ...emptyCtx(), session: { session_id: 's1', started_at: startedAt } };
    const result = renderHud(ctx, 'focused');
    assert.ok(result.includes('session:30s'));
  });

  it('renders session duration in minutes', () => {
    const fixedNow = 1_700_000_300_000;
    const startedAt = new Date(fixedNow - 300_000).toISOString();  // 5 minutes
    mock.method(Date, 'now', () => fixedNow);

    const ctx = { ...emptyCtx(), session: { session_id: 's1', started_at: startedAt } };
    const result = renderHud(ctx, 'focused');
    assert.ok(result.includes('session:5m'));
  });

  it('renders session duration in hours and minutes', () => {
    const fixedNow = 1_700_010_920_000;
    const startedAt = new Date(fixedNow - 7_320_000).toISOString();  // 2h 2m
    mock.method(Date, 'now', () => fixedNow);

    const ctx = { ...emptyCtx(), session: { session_id: 's1', started_at: startedAt } };
    const result = renderHud(ctx, 'focused');
    assert.ok(result.includes('session:2h2m'));
  });

  it('carries rounded minutes into the hour', () => {
    const fixedNow = 1_700_010_920_000;
    mock.method(Date, 'now', () => fixedNow);
    const render = (elapsedMs: number) => renderHud(
      { ...emptyCtx(), session: { session_id: 's1', started_at: new Date(fixedNow - elapsedMs).toISOString() } },
      'focused',
    );

    // 59m 40s and 2h 59m 40s round up to the next hour
    assert.ok(render(3_580_000).includes('session:1h0m'));
    assert.ok(render(10_780_000).includes('session:3h0m'));
    assert.ok(render(3_560_000).includes('session:59m'));
    for (let elapsedSec = 60; elapsedSec < 4 * 3600; elapsedSec += 10) {
      assert.doesNotMatch(render(elapsedSec * 1000), /session:(\d+h)?60m/);
    }
  });

  it('omits session duration when session is null', () => {
    const result = renderHud(emptyCtx(), 'focused');
    assert.ok(!result.includes('session:'));
  });

  it('omits session duration when started_at is invalid', () => {
    const ctx = { ...emptyCtx(), session: { session_id: 's1', started_at: 'invalid-iso' } };
    const result = renderHud(ctx, 'focused');
    assert.ok(!result.includes('session:'));
  });

  it('clamps future started_at to zero seconds', () => {
    const fixedNow = 1_700_000_000_000;
    const startedAt = new Date(fixedNow + 120_000).toISOString();
    mock.method(Date, 'now', () => fixedNow);

    const ctx = { ...emptyCtx(), session: { session_id: 's1', started_at: startedAt } };
    const result = renderHud(ctx, 'focused');
    assert.ok(result.includes('session:0s'));
  });
});

// ── Total turns ───────────────────────────────────────────────────────────────

describe('renderHud – total turns (full preset)', () => {
  it('renders total-turns in full preset', () => {
    const ctx = {
      ...emptyCtx(),
      metrics: { total_turns: 200, session_turns: 5, last_activity: '' },
    };
    const result = renderHud(ctx, 'full');
    assert.ok(result.includes('total-turns:200'));
  });

  it('omits total-turns in focused preset', () => {
    const ctx = {
      ...emptyCtx(),
      metrics: { total_turns: 200, session_turns: 5, last_activity: '' },
    };
    const result = renderHud(ctx, 'focused');
    assert.ok(!result.includes('total-turns'));
  });

  it('omits total-turns when total_turns is 0', () => {
    const ctx = {
      ...emptyCtx(),
      metrics: { total_turns: 0, session_turns: 5, last_activity: '' },
    };
    const result = renderHud(ctx, 'full');
    assert.ok(!result.includes('total-turns'));
  });
});

// ── Presets ───────────────────────────────────────────────────────────────────

describe('renderHud – presets', () => {
  it('minimal preset includes gitBranch, ralph, ultrawork, team, turns', () => {
    const ctx = {
      ...emptyCtx(),
      gitBranch: 'feat/x',
      ralph: { active: true, iteration: 1, max_iterations: 5 },
      ultrawork: { active: true },
      ralplan: { active: true, current_phase: 'draft' },
      deepInterview: { active: true, current_phase: 'intent-first' },
      autoresearch: { active: true, current_phase: 'running' },
      ultraqa: { active: true, current_phase: 'qa' },
      team: { active: true, agent_count: 2 },
      metrics: { total_turns: 10, session_turns: 3, last_activity: '' },
    };
    const result = renderHud(ctx, 'minimal');
    assert.ok(result.includes('feat/x'));
    assert.ok(result.includes('ralph:1/5'));
    assert.ok(result.includes('ultrawork'));
    assert.ok(result.includes('ralplan:draft'));
    assert.ok(result.includes('interview:intent-first'));
    assert.ok(result.includes('research:running'));
    assert.ok(result.includes('qa:qa'));
    assert.ok(result.includes('workers'));
    assert.ok(result.includes('turns:3'));
  });

  it('minimal preset excludes autopilot and quota', () => {
    const ctx = {
      ...emptyCtx(),
      autopilot: { active: true, current_phase: 'exec' },
      metrics: {
        total_turns: 10,
        session_turns: 3,
        last_activity: '',
        five_hour_limit_pct: 50,
      },
    };
    const result = renderHud(ctx, 'minimal');
    assert.ok(!result.includes('autopilot'));
    assert.ok(!result.includes('quota'));
  });

  it('full preset includes all elements including total-turns', () => {
    const ctx = {
      ...emptyCtx(),
      metrics: { total_turns: 99, session_turns: 5, last_activity: '' },
    };
    const result = renderHud(ctx, 'full');
    assert.ok(result.includes('total-turns:99'));
  });

  it('focused preset is the default for unrecognised preset values', () => {
    // TypeScript prevents invalid values, but we can test the focused default
    const ctx = { ...emptyCtx(), autopilot: { active: true, current_phase: 'exec' } };
    // focused includes autopilot; minimal does not
    assert.ok(renderHud(ctx, 'focused').includes('autopilot'));
    assert.ok(!renderHud(ctx, 'minimal').includes('autopilot'));
  });
});

// ── Separator ─────────────────────────────────────────────────────────────────

describe('renderHud – separator', () => {
  it('joins multiple elements with a dim pipe separator', () => {
    const ctx = {
      ...emptyCtx(),
      gitBranch: 'main',
      ralph: { active: true, iteration: 2, max_iterations: 10 },
    };
    const result = renderHud(ctx, 'focused');
    // SEP = dim(' | ') = '\x1b[2m | \x1b[0m'
    assert.ok(result.includes(`${DIM} | ${RESET}`));
  });

  it('does not include the separator when only one element is present', () => {
    const ctx = { ...emptyCtx(), gitBranch: 'solo' };
    const result = renderHud(ctx, 'focused');
    assert.ok(!result.includes(' | '));
  });
});

describe('renderHud – wrapping', () => {
  it('wraps long HUD output across multiple lines when width is constrained', () => {
    const ctx = {
      ...emptyCtx(),
      gitBranch: 'feature/very-long-branch-name',
      ralph: { active: true, iteration: 3, max_iterations: 10 },
      ultrawork: { active: true },
      metrics: { session_turns: 12, total_turns: 12, last_activity: new Date().toISOString() },
      session: { session_id: 'sess-wrap-1', started_at: new Date().toISOString() },
      hudNotify: { last_turn_at: new Date().toISOString(), turn_count: 12 },
    };
    const result = stripSgr(renderHud(ctx, 'focused', { maxWidth: 32, maxLines: 5 }));
    assert.ok(result.includes('\n'));
    assert.ok(result.split('\n').length <= 5);
  });

  it('caps wrapped HUD output at the adaptive no-ultragoal line count', () => {
    const ctx = {
      ...emptyCtx(),
      gitBranch: 'feature/very-long-branch-name',
      ralph: { active: true, iteration: 3, max_iterations: 10 },
      ultrawork: { active: true },
      autopilot: { active: true, current_phase: 'planning' },
      ralplan: { active: true, current_phase: 'review' },
      deepInterview: { active: true, current_phase: 'intent-first' },
      autoresearch: { active: true, current_phase: 'running' },
      ultraqa: { active: true, current_phase: 'diagnose' },
      team: { active: true, agent_count: 3 },
      metrics: {
        session_turns: 12,
        total_turns: 12,
        last_activity: new Date().toISOString(),
        session_total_tokens: 10_000,
        five_hour_limit_pct: 80,
        weekly_limit_pct: 40,
      },
      session: { session_id: 'sess-wrap-2', started_at: new Date().toISOString() },
      hudNotify: { last_turn_at: new Date().toISOString(), turn_count: 12 },
    };
    const result = stripSgr(renderHud(ctx, 'full', { maxWidth: 22, maxLines: 3 }));
    assert.equal(result.split('\n').length, 2);
    assert.ok(result.includes('…'));
  });
});

// ── Sanitization ─────────────────────────────────────────────────────────────

describe('renderHud – sanitization', () => {
  it('strips terminal control characters from dynamic state text', () => {
    const injected = 'safe\x1b]8;;https://evil.example\x07click\x1b]8;;\x07\nnext';
    const ctx = {
      ...emptyCtx(),
      gitBranch: injected,
      autopilot: { active: true, current_phase: injected },
      ralplan: { active: true, current_phase: injected },
      deepInterview: { active: true, current_phase: injected, input_lock_active: true },
      autoresearch: { active: true, current_phase: injected },
      ultraqa: { active: true, current_phase: injected },
      team: { active: true, team_name: injected },
    };

    const plain = stripSgr(renderHud(ctx, 'focused'));
    assert.doesNotMatch(plain, /[\x00-\x1f\x7f-\x9f]/);
    assert.ok(plain.includes('safe]8;;https://evil.exampleclick]8;;next'));
  });
});
