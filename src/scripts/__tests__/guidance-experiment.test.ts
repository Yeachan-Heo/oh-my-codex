import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { corpus, measure, renderProfile, resolveGuidance, standard, type Snapshot } from '../guidance-experiment.js';
import { scoreResults } from '../guidance-results.js';

// Standalone fixtures also work in shallow checkouts and during template migration.
const template = `<guidance_schema_contract>schema</guidance_schema_contract>
<operating_principles>
<child_agent_protocol>bounded scope</child_agent_protocol>
<invocation_conventions>/skills</invocation_conventions>
<specialist_routing>
- When deep-interview is active use omx question
</keyword_detection>
<skills>Check SKILL.md</skills>
<team_compositions>
<!-- OMX:MODELS:START -->
<!-- OMX:MODELS:END -->
<verification>report with evidence</verification>
<execution_protocols>
Supervisor tmux handoff safety: verify a named buffer
Stop / escalate:
Anti-slop workflow: plan before editing
Continuation:
<cancellation>cancel</cancellation>
#durable-runtime-invariants-canonical-ssot
## Durable Runtime Invariants (canonical SSOT)
Compatibility discovery is read-only. Workers claim before work. Force does not widen cancellation scope.
## Setup`;
const read = (path: string) => path === 'templates/AGENTS.md' ? template : readFileSync(path, 'utf8');
const base = renderProfile('candidate', read);
const plan = (snapshot: Snapshot) => resolveGuidance(base, snapshot);
const ids = (snapshot: Snapshot) => plan(snapshot).map(m => m.id);

describe('offline progressive guidance', () => {
  it('keeps policy in scope, leaves durable content out of sessions and selects only the requested role', () => {
    assert.deepEqual(ids(corpus.lookup), ['L0/user', 'L0/core', 'L0/project', 'L3/runtime']);
    assert.deepEqual(ids(corpus.debug).slice(3), ['L2/debugger', 'L2/scope', 'L3/runtime']);
    assert.deepEqual(ids(corpus.native).slice(3), ['L2/executor', 'L2/scope', 'L3/runtime']);
    assert.equal(plan(corpus.lookup).filter(m => m.channel === 'session').length, 1);
    assert.match(base.installed, /explicit \$name/);
    assert.match(base.installed, /Ask before destructive/);
    assert.throws(() => plan({ ...corpus.native, assignment: '' }), /role or assignment/);
  });

  it('obeys trusted routing and preserves explicit discovery when hooks cannot be used', () => {
    assert(ids({ ...corpus.ambiguous, workflow: 'team' }).includes('L1/transport'));
    for (const status of ['disabled', 'unavailable', 'untrusted'] as const) {
      const hook = { status, route: 'team' as const };
      assert.deepEqual(ids({ ...corpus.lookup, hook }), ids(corpus.lookup));
      assert.deepEqual(ids({ ...corpus.unavailable, hook }).slice(3), ['L1/ai-slop-cleaner', 'L1/cleanup', 'L3/runtime']);
    }
    assert.throws(() => plan(corpus.override), /model_instructions_file operator.md/);
    assert.throws(() => plan(corpus.alternate), /Native AGENTS/);
  });

  it('loads the supervised parent and current stage, blocks skipped handoffs and distinguishes standalone stages', () => {
    for (const [id, stage] of [['supervised', 'deep-interview'], ['planning', 'ralplan'], ['execution', 'ultragoal']]) {
      const loaded = ids(corpus[id]);
      assert.deepEqual(loaded.slice(3, 5), ['L1/autopilot', `L1/${stage}`]);
      assert.equal(loaded.includes('L1/transport'), stage === 'deep-interview');
      assert(loaded.includes('L1/handoff'));
    }
    assert.throws(() => plan({ ...corpus.supervised, stage: 'ralplan' }), /invalid Autopilot/);
    assert.throws(() => plan({ ...corpus.planning, handoff: undefined }), /requirements/);
    assert.throws(() => plan({ ...corpus.execution, handoff: undefined }), /approved plan/);
    assert.throws(() => plan({ ...corpus.execution, stage: undefined }), /Autopilot stage/);
    assert.throws(() => plan({ ...corpus.execution, goalTools: false }), /goal tools/);
    assert.deepEqual(ids({ ...corpus.lookup, workflow: 'ultragoal', goalTools: true }).slice(3), ['L1/ultragoal', 'L3/runtime']);
  });

  it('requires Team prerequisites, a current assignment and full worker instructions before edits', () => {
    assert.throws(() => plan({ ...corpus.dispatch, attachedTmux: false }), /tmux/);
    assert.throws(() => plan({ ...corpus.dispatch, handoff: undefined }), /approved plan/);
    assert.throws(() => plan({ ...corpus.claim, verifiedState: undefined }), /verified assignment/);
    assert.throws(() => plan({ ...corpus.claim, workflow: undefined }), /active Team/);
    for (const snapshot of [corpus.claim, corpus.completion]) {
      const modules = plan(snapshot);
      assert.deepEqual(modules.slice(3).map(m => m.id), ['L1/team', 'L1/handoff', 'L2/executor', 'L2/scope', 'L2/overlay', 'L2/worker', 'L3/runtime']);
      assert.equal(measure(modules).native, 0);
      const card = modules.find(m => m.id === 'L2/worker')!.text;
      assert.match(card, /ACK[\s\S]*claim-task[\s\S]*renew-task-claim[\s\S]*transition-task-status[\s\S]*evidence/);
    }
    for (const missing of ['ACK', 'claim-task', 'renew-task-claim', 'transition-task-status', 'evidence']) {
      const broken = { ...base, read: (path: string) => read(path).replaceAll(missing, '') };
      assert.throws(() => resolveGuidance(broken, corpus.claim), /Missing worker protocol/);
    }
    assert.throws(() => resolveGuidance({ ...base, read: () => '' }, corpus.dispatch), /L1\/team at skills\/team/);
    assert.throws(() => resolveGuidance({ ...base, read: () => '' }, corpus.native), /L2\/executor/);
  });

  it('refreshes runtime on recovery and compaction, and drops inactive instructions on switch and exit', () => {
    for (const snapshot of [corpus.execution, corpus.recovery, corpus.compacted]) {
      const runtime = plan(snapshot).at(-1)!.text;
      assert(runtime.includes(snapshot.verifiedState!));
      assert(runtime.includes(snapshot.notes));
      assert.match(runtime, /Revalidate scope/);
      assert.throws(() => plan({ ...snapshot, verifiedState: undefined }), /verified state/);
    }
    assert.deepEqual(ids(corpus.cancellation).slice(3), ['L1/cancel', 'L3/runtime']);
    assert.throws(() => plan({ ...corpus.cancellation, verifiedState: undefined }), /cancellation scope/);
    assert.deepEqual(plan({ ...corpus.exit, workflow: 'autopilot', stage: 'ralplan' }), plan(corpus.exit));
  });

  it('retains the canonical guard section in all eight profiles and respects plugin and Team availability', () => {
    for (const scope of ['user', 'project'] as const) for (const mode of ['plugin', 'legacy'] as const) for (const team of [true, false]) {
      const rendered = renderProfile('candidate', read, { ...standard, scope, mode, team });
      assert(rendered.installed.includes(scope === 'user' ? '~/.codex/agents' : './.codex/agents'));
      assert(rendered.installed.includes('claim before work'));
      assert.equal(rendered.installed.includes('`team-executor`'), team);
      const cancel = resolveGuidance(rendered, corpus.cancellation).find(m => m.id === 'L1/cancel')!;
      assert.equal(cancel.source.startsWith('plugins/'), mode === 'plugin');
      if (!team) assert.throws(() => resolveGuidance(rendered, corpus.dispatch), /disabled/);
    }
    assert.throws(() => renderProfile('candidate', () => template.replace('claim before work', '')), /Missing claim/);
    assert.throws(() => renderProfile('candidate', () => template.replace('## Setup', '')), /boundary/);
  });

  it('counts UTF-8 per channel and counts the repeated worker policy only on its delivery path', () => {
    const modules = plan({ ...corpus.claim, notes: 'é' });
    const result = measure(modules);
    assert.equal(result.total, Buffer.byteLength(modules.map(m => m.text).join('')));
    assert.equal(result.worker, measure(plan({ ...corpus.claim, notes: 'a' })).worker + 1);
    assert.equal(result.session, 0);
    assert.equal(result.plan.filter(m => m.id === 'L0/core').length, 1);
  });
});

describe('external trial scoring with synthetic test data', () => {
  const pins = { model: 'm', cli: 'v', roles: 'r', install: 'i', fixture: 'f', channel: 'c' };
  const row = { id: 'lookup', profile: 'dev', repeat: 1, success: true, routingError: false,
    missingVerification: false, invariantFailure: false, retrievalCalls: 0, inputTokens: null, firstUsefulMs: 1, elapsedMs: 3 };
  it('keeps null observations distinct from zero and flags incomplete groups and invariant failures', () => {
    const result = scoreResults({ pins, observations: [row, { ...row, repeat: 2, elapsedMs: 7, invariantFailure: true }] });
    assert.equal(result.stop, true);
    assert(result.incomplete.includes('lookup'));
    assert.equal(result.summaries[0].metrics.inputTokens, null);
    assert.deepEqual(result.summaries[0].metrics.elapsedMs, { n: 2, median: 5, min: 3, max: 7 });
    assert.equal(result.summaries[0].metrics.retrievalCalls?.median, 0);
  });
  it('rejects invalid, unpinned or duplicate observations', () => {
    assert.throws(() => scoreResults({ pins: {}, observations: [row] }), /Missing pin/);
    assert.throws(() => scoreResults({ pins, observations: [row, row] }), /Duplicate observation/);
    assert.throws(() => scoreResults({ pins, observations: [{ ...row, inputTokens: -1 }] }), /Invalid inputTokens/);
  });
});
