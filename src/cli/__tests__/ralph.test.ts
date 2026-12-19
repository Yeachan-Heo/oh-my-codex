import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  RALPH_HELP,
  assertRequiredRalphPrdJson,
  buildRalphAppendInstructions,
  buildRalphChangedFilesSeedContents,
  extractRalphTaskDescription,
  filterRalphCodexArgs,
  isRalphPrdMode,
  normalizeRalphCliArgs,
  readMatchedApprovedRalphExecutionHint,
  resolveApprovedRalphExecutionHint,
} from '../ralph.js';
import type { ApprovedExecutionLaunchHint } from '../../planning/artifacts.js';

describe('extractRalphTaskDescription', () => {
  it('returns plain task text from positional args', () => {
    assert.equal(extractRalphTaskDescription(['fix', 'the', 'bug']), 'fix the bug');
  });
  it('returns default when args are empty', () => {
    assert.equal(extractRalphTaskDescription([]), 'ralph-cli-launch');
  });
  it('reuses approved launch hint task when no explicit task is supplied', () => {
    assert.equal(extractRalphTaskDescription([], 'Execute approved issue 1072 plan'), 'Execute approved issue 1072 plan');
  });
  it('excludes --model value from task text', () => {
    assert.equal(extractRalphTaskDescription(['--model', 'gpt-5', 'fix', 'the', 'bug']), 'fix the bug');
  });
  it('supports -- separator', () => {
    assert.equal(extractRalphTaskDescription(['--model', 'gpt-5', '--', 'fix', '--weird-name']), 'fix --weird-name');
  });
});

describe('resolveApprovedRalphExecutionHint', () => {
  it('reuses the approved hint for follow-up launches without explicit task text', () => {
    assert.equal(resolveApprovedRalphExecutionHint(approvedHint, 'ralph-cli-launch'), approvedHint);
  });

  it('reuses the approved hint when the explicit task matches the approved handoff', () => {
    assert.equal(resolveApprovedRalphExecutionHint(approvedHint, 'Execute approved issue 1072 plan'), approvedHint);
  });

  it('drops the approved hint for unrelated explicit Ralph tasks', () => {
    assert.equal(resolveApprovedRalphExecutionHint(approvedHint, 'Refactor unrelated queue handling'), null);
  });
});

describe('readMatchedApprovedRalphExecutionHint', () => {
  it('selects the matching approved Ralph hint when a PRD lists multiple launch hints', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-ralph-approved-context-'));
    try {
      await mkdir(join(cwd, '.omx', 'plans'), { recursive: true });
      await writeFile(
        join(cwd, '.omx', 'plans', 'prd-issue-909.md'),
        [
          '# PRD',
          '',
          'Launch via omx ralph "Execute alpha"',
          'Launch via omx ralph "Execute beta"',
        ].join('\n'),
      );
      await writeFile(join(cwd, '.omx', 'plans', 'test-spec-issue-909.md'), '# Test Spec\n');

      const hint = readMatchedApprovedRalphExecutionHint(cwd, 'Execute alpha');
      assert.ok(hint);
      assert.equal(hint?.task, 'Execute alpha');
      assert.equal(hint?.command, 'omx ralph "Execute alpha"');
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('fails closed for bare Ralph follow-up reuse when a PRD lists multiple Ralph launch hints', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-ralph-approved-context-'));
    try {
      await mkdir(join(cwd, '.omx', 'plans'), { recursive: true });
      await writeFile(
        join(cwd, '.omx', 'plans', 'prd-issue-909-bare.md'),
        [
          '# PRD',
          '',
          'Launch via omx ralph "Execute alpha"',
          'Launch via omx ralph "Execute beta"',
        ].join('\n'),
      );
      await writeFile(join(cwd, '.omx', 'plans', 'test-spec-issue-909-bare.md'), '# Test Spec\n');

      const hint = readMatchedApprovedRalphExecutionHint(cwd, 'ralph-cli-launch');
      assert.equal(hint, null);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
});

describe('isRalphPrdMode', () => {
  it('detects --prd flag usage', () => {
    assert.equal(isRalphPrdMode(['--prd', 'ship release checklist']), true);
  });

  it('detects --prd=value usage', () => {
    assert.equal(isRalphPrdMode(['--prd=ship release checklist']), true);
  });

  it('ignores non-prd Ralph runs', () => {
    assert.equal(isRalphPrdMode(['fix', 'the', 'bug']), false);
  });

  it('recognizes PRD options only before the first --', () => {
    assert.equal(isRalphPrdMode(['--', '--prd']), false);
    assert.equal(isRalphPrdMode(['--model', 'gpt-5', '--', '--prd=literal']), false);
    assert.equal(isRalphPrdMode(['--prd', '--', '--no-deslop']), true);
  });
});

describe('RALPH_HELP', () => {
  it('clarifies that prompt-side $ralph activation is separate from CLI --prd mode', () => {
    assert.match(RALPH_HELP, /Prompt-side `\$ralph` activation is separate from this CLI entrypoint/i);
    assert.match(RALPH_HELP, /does not imply `--prd` or the PRD\.json startup gate/i);
  });
});

describe('normalizeRalphCliArgs', () => {
  it('converts --prd value into positional task text', () => {
    assert.deepEqual(normalizeRalphCliArgs(['--prd', 'ship release checklist']), ['ship release checklist']);
  });
  it('converts --prd=value into positional task text', () => {
    assert.deepEqual(normalizeRalphCliArgs(['--prd=fix the bug']), ['fix the bug']);
  });
  it('preserves other flags and args', () => {
    assert.deepEqual(normalizeRalphCliArgs(['--model', 'gpt-5', '--prd', 'fix it']), ['--model', 'gpt-5', 'fix it']);
  });

  it('consumes Ralph flags before -- and forwards the entire suffix unchanged', () => {
    const suffix = ['--', '--prd', '--prd=literal', '--', '--no-deslop'];
    const args = normalizeRalphCliArgs(['--prd=explain', '--no-deslop', ...suffix]);
    assert.deepEqual(args, ['explain', '--no-deslop', ...suffix]);
    assert.deepEqual(filterRalphCodexArgs(args), ['explain', ...suffix]);
  });

  it('keeps inline flag-like task text in order without swallowing Codex options', () => {
    const options = ['-m', 'gpt-5', '--cd', '/work', '-i', 'a.png', 'b.png', '--sandbox', 'read-only'];
    const args = normalizeRalphCliArgs(['--prd=--', ...options, 'example', '--', '--no-deslop']);
    assert.deepEqual(args, [...options, '--', '--', 'example', '--no-deslop']);
    assert.equal(extractRalphTaskDescription(args), '-- example --no-deslop');
  });

  it('keeps PRD text separate from a preceding image list', () => {
    for (const prd of [['--prd=ship'], ['--prd', 'ship']]) {
      const args = normalizeRalphCliArgs(['-i', 'a.png', 'b.png', ...prd]);
      assert.deepEqual(args, ['-i', 'a.png', 'b.png', '--', 'ship']);
      assert.equal(extractRalphTaskDescription(args), 'ship');
    }
  });
});

describe('filterRalphCodexArgs', () => {
  it('consumes --prd so it is not forwarded to codex', () => {
    assert.deepEqual(filterRalphCodexArgs(['--prd', 'build', 'todo', 'app']), ['build', 'todo', 'app']);
  });
  it('consumes --PRD case-insensitively', () => {
    assert.deepEqual(filterRalphCodexArgs(['--PRD', '--model', 'gpt-5']), ['--model', 'gpt-5']);
  });
  it('preserves non-omx flags', () => {
    assert.deepEqual(filterRalphCodexArgs(['--model', 'gpt-5', '--yolo', 'fix', 'it']), ['--model', 'gpt-5', '--yolo', 'fix', 'it']);
  });
});


const approvedHint: ApprovedExecutionLaunchHint = {
  mode: 'ralph',
  command: 'omx ralph "Execute approved issue 1072 plan"',
  task: 'Execute approved issue 1072 plan',
  sourcePath: '.omx/plans/prd-issue-1072.md',
  testSpecPaths: ['.omx/plans/test-spec-issue-1072.md'],
  deepInterviewSpecPaths: ['.omx/specs/deep-interview-issue-1072.md'],
  repositoryContextSummary: {
    sourcePath: '.omx/plans/repo-context-issue-1072.md',
    content: 'Key files: src/cli/ralph.ts and src/planning/artifacts.ts',
    truncated: false,
  },
};

describe('assertRequiredRalphPrdJson', () => {
  it('throws when --prd mode starts without .omx/prd.json', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-ralph-prd-gate-'));
    try {
      assert.throws(
        () => assertRequiredRalphPrdJson(cwd, ['--prd', 'ship release checklist']),
        /Missing required PRD\.json at \.omx\/prd\.json/,
      );
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('still requires legacy .omx/prd.json even when canonical PRD markdown exists', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-ralph-prd-gate-'));
    try {
      await mkdir(join(cwd, '.omx', 'plans'), { recursive: true });
      await writeFile(join(cwd, '.omx', 'plans', 'prd-existing.md'), '# Existing canonical PRD\n');

      assert.throws(
        () => assertRequiredRalphPrdJson(cwd, ['--prd', 'ship release checklist']),
        /Missing required PRD\.json at \.omx\/prd\.json/,
      );
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('rejects completed stories without architect approval', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-ralph-prd-gate-'));
    try {
      await mkdir(join(cwd, '.omx'), { recursive: true });
      await writeFile(join(cwd, '.omx', 'prd.json'), JSON.stringify({
        project: 'Issue 1555',
        userStories: [{
          id: 'US-001',
          title: 'Guard story completion',
          passes: true,
        }],
      }, null, 2));

      assert.throws(
        () => assertRequiredRalphPrdJson(cwd, ['--prd', 'ship release checklist']),
        /marked passed\/completed without architect approval/,
      );
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('allows completed stories with architect approval recorded', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-ralph-prd-gate-'));
    try {
      await mkdir(join(cwd, '.omx'), { recursive: true });
      await writeFile(join(cwd, '.omx', 'prd.json'), JSON.stringify({
        project: 'Issue 1555',
        userStories: [{
          id: 'US-001',
          title: 'Guard story completion',
          status: 'completed',
          architect_review: { verdict: 'approve' },
        }],
      }, null, 2));

      assert.doesNotThrow(() => assertRequiredRalphPrdJson(cwd, ['--prd', 'ship release checklist']));
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('allows --prd mode when .omx/prd.json exists', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-ralph-prd-gate-'));
    try {
      await mkdir(join(cwd, '.omx'), { recursive: true });
      await writeFile(join(cwd, '.omx', 'prd.json'), JSON.stringify({
        project: 'Issue 1555',
        userStories: [],
      }, null, 2));

      assert.doesNotThrow(() => assertRequiredRalphPrdJson(cwd, ['--prd', 'ship release checklist']));
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('does not gate non-prd Ralph runs', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-ralph-prd-gate-'));
    try {
      assert.doesNotThrow(() => assertRequiredRalphPrdJson(cwd, ['fix', 'the', 'bug']));
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
});

describe('ralph deslop launch wiring', () => {
  it('consumes --no-deslop so it is not forwarded to codex', () => {
    assert.deepEqual(filterRalphCodexArgs(['--no-deslop', '--model', 'gpt-5', 'fix', 'it']), ['--model', 'gpt-5', 'fix', 'it']);
  });

  it('documents changed-files-only deslop guidance by default', () => {
    const instructions = buildRalphAppendInstructions('fix issue 920', {
      changedFilesPath: '.omx/ralph/changed-files.txt',
      noDeslop: false,
      approvedHint: null,
    });
    assert.match(instructions, /ai-slop-cleaner/i);
    assert.match(instructions, /changed files only/i);
    assert.match(instructions, /\.omx\/ralph\/changed-files\.txt/);
    assert.match(instructions, /standard mode/i);
    assert.match(instructions, /rerun the current tests\/build\/lint verification/i);
  });

  it('documents the --no-deslop opt-out when enabled', () => {
    const instructions = buildRalphAppendInstructions('fix issue 920', {
      changedFilesPath: '.omx/ralph/changed-files.txt',
      noDeslop: true,
      approvedHint: null,
    });
    assert.match(instructions, /--no-deslop/);
    assert.match(instructions, /skip the mandatory ai-slop-cleaner final pass/i);
    assert.match(instructions, /latest successful pre-deslop verification evidence/i);
  });
  it('requires conditional native subagent routing guidance', () => {
    const instructions = buildRalphAppendInstructions('fix issue 920', {
      changedFilesPath: '.omx/ralph/changed-files.txt',
      noDeslop: false,
      approvedHint: null,
    });
    assert.match(instructions, /When the native surface exposes `agent_type` role routing, every Codex native subagent dispatch MUST set `agent_type` to an installed OMX role/);
    assert.match(instructions, /never omit `agent_type` for generic OMX work/);
    assert.match(instructions, /role_routing_unavailable/);
    assert.match(instructions, /do not fabricate `agent_type`/);
    assert.match(instructions, /When it reports `role_routing_unavailable` and adapted Ralplan authority is requested, do not fabricate `agent_type`; run `omx ralplan preflight --json` and stop on `unsupported_documented_leader_proof`\. Ordinary work remains under its own workflow gates/);
    assert.doesNotMatch(instructions, /Before Ralplan-originated planning, state, HUD, runtime, or delegation work/);
    assert.match(instructions, /never fake the role via a prompt label/i);
    assert.match(instructions, /use `reasoning_effort` instead of `tier`/);
    assert.match(instructions, /LOW -> `low`/);
    assert.match(instructions, /STANDARD -> `medium`/);
    assert.match(instructions, /THOROUGH -> `xhigh`/);
    assert.match(instructions, /<ralph_native_subagents>/);
  });


  it('seeds the changed-files artifact with bounded-scope guidance', () => {
    const seed = buildRalphChangedFilesSeedContents();
    assert.match(seed, /mandatory final ai-slop-cleaner pass/i);
    assert.match(seed, /one repo-relative path per line/i);
    assert.match(seed, /strictly scoped/i);
  });
});
