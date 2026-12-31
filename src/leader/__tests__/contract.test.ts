import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  LEADER_CONDUCTOR_BLOCK,
  LEADER_CONDUCTOR_COMPLETE_GUIDANCE,
  LEADER_CONDUCTOR_AUTHORITY_SUPPLEMENT,
  LEADER_CONDUCTOR_REVIEW_REPAIR_SUPPLEMENT,
  LEADER_CONDUCTOR_REOPEN_FALLBACK_SUPPLEMENT,
  LEADER_CONDUCTOR_DELEGATION_NOTE,
  LEADER_CONDUCTOR_GOLDEN_RULE,
  LEADER_CONDUCTOR_PHILOSOPHY,
  LEADER_CONDUCTOR_REUSE_AND_LEDGER_GUIDANCE,
  LEADER_CONDUCTOR_REUSE_AND_LEDGER_RULES,
  LEADER_CONDUCTOR_SILVER_RULE,
  actionKindForConductorArtifact,
  authorizeConductorAction,
  classifyConductorArtifactKind,
  LEADER_CONDUCTOR_ROLE_ROUTING_DEGRADE_BLOCK,
  LEADER_CONDUCTOR_UNSUPPORTED_NATIVE_DEGRADE_BLOCK,
  NATIVE_SUBAGENT_SUPPORT_BLOCKER_FILE,
  buildRoleRoutingUnavailableGuidance,
  buildRoleRoutingUnavailableCapabilityGuidance,
  buildUnsupportedNativeSubagentGuidance,
  buildUnsupportedNativeCapabilityGuidance,
  buildAutopilotUnsupportedNativeCapabilityGuidance,
  isNativeSubagentResultToolName,
  isNativeSubagentSpawnToolName,
  isRoleRoutingUnavailableEvidence,
  isUnsupportedNativeSubagentEvidence,
  isUnsupportedNativeSubagentEvidenceForScope,
  type RoleRoutingUnavailableMarker,
  resolveNativeSubagentSupportStatus,
  parseNativeSubagentResultDisposition,
  canonicalizeNativeCollaborationToolName,
  canonicalizeOriginCwd,
} from '../contract.js';

describe('leader conductor contract', () => {
  it('preserves the canonical philosophy, Golden Rule, and Silver Rule literals byte-for-byte', () => {
    assert.equal(LEADER_CONDUCTOR_PHILOSOPHY, 'Conductor Philosophy\n\nThe core principle of OMX is: You are the conductor, not the performer.');
    assert.equal(LEADER_CONDUCTOR_GOLDEN_RULE, 'Golden Rule\nNEVER make code changes directly. ALWAYS delegate to specialized agents. Your role is to guide, review, and orchestrate.\nAgents have specialized roles. The architect sees the big picture, the executor writes the code, and the verifier proves it works. Respecting this division ensures higher quality output.');
    assert.equal(LEADER_CONDUCTOR_SILVER_RULE, 'Silver Rule (subagent re-use): For follow-up on the same verified assignment (at minimum: same agent type and scope), reuse or resume its assigned agent whenever the host can continue that exact agent, before spawning a replacement. Required first-round reviewers start clean and do not inherit the Leader/author context (protocol V1 fork_context=false, protocol V2 fork_turns="none"). After restart or a network error (HTTP 4XX), retry each verified saved agent marked Unavailable up to two times before creating a replacement. If the subagent capacity limit is full, close confirmed stale or completed subagents, then retry creating the needed subagent. Use the Leader for delegated work only if subagents still cannot be created.');
    assert.match(LEADER_CONDUCTOR_DELEGATION_NOTE, /under ordinary native support/i);
    assert.match(LEADER_CONDUCTOR_DELEGATION_NOTE, /specialized agents may implement, mutate, and report directly/i);
    assert.match(LEADER_CONDUCTOR_DELEGATION_NOTE, /Keep real sandbox, approval, cross-session ownership, and privileged-operation boundaries intact/i);
    assert.match(LEADER_CONDUCTOR_AUTHORITY_SUPPLEMENT, /Main delegates product edits and coordinates independent reviews; it never reviews or self-reviews\./i);
    assert.doesNotMatch(LEADER_CONDUCTOR_AUTHORITY_SUPPLEMENT, /may review delegated results/);
    assert.match(LEADER_CONDUCTOR_AUTHORITY_SUPPLEMENT, /Route broad repository, issue, pull-request, and commit discovery to explore/i);
    assert.match(LEADER_CONDUCTOR_AUTHORITY_SUPPLEMENT, /Main owns orchestration, transport, and ledger writes/i);
    assert.doesNotMatch(LEADER_CONDUCTOR_AUTHORITY_SUPPLEMENT, /PR #\d+/);
  });

  it('exports the exact complete block followed by separate supplemental guidance', () => {
    assert.deepEqual(LEADER_CONDUCTOR_REUSE_AND_LEDGER_RULES, [
      'Conductor mode is a Main-root contract only; typed subagents never receive this block.',
      'Use .omx/state/subagent-tracking.json as the source of truth for saved subagent ids and recovery order.',
      'On SessionStart, use native continuation guidance and exact saved IDs for eligible continuations.',
      'Conductor is the Leader\'s delegation contract, not a separate workflow phase. The active workflow state determines the phase; phase-specific instructions remain in force. Autopilot rework stays exempt. Ralplan consensus planning may activate Conductor.',
    ]);

    assert.equal(
      LEADER_CONDUCTOR_BLOCK,
      [LEADER_CONDUCTOR_PHILOSOPHY, LEADER_CONDUCTOR_GOLDEN_RULE, LEADER_CONDUCTOR_SILVER_RULE].join('\n\n'),
    );
    assert.equal(LEADER_CONDUCTOR_BLOCK, 'Conductor Philosophy\n\nThe core principle of OMX is: You are the conductor, not the performer.\n\nGolden Rule\nNEVER make code changes directly. ALWAYS delegate to specialized agents. Your role is to guide, review, and orchestrate.\nAgents have specialized roles. The architect sees the big picture, the executor writes the code, and the verifier proves it works. Respecting this division ensures higher quality output.\n\nSilver Rule (subagent re-use): For follow-up on the same verified assignment (at minimum: same agent type and scope), reuse or resume its assigned agent whenever the host can continue that exact agent, before spawning a replacement. Required first-round reviewers start clean and do not inherit the Leader/author context (protocol V1 fork_context=false, protocol V2 fork_turns="none"). After restart or a network error (HTTP 4XX), retry each verified saved agent marked Unavailable up to two times before creating a replacement. If the subagent capacity limit is full, close confirmed stale or completed subagents, then retry creating the needed subagent. Use the Leader for delegated work only if subagents still cannot be created.');
    assert.equal(
      LEADER_CONDUCTOR_COMPLETE_GUIDANCE,
      [LEADER_CONDUCTOR_BLOCK, LEADER_CONDUCTOR_REOPEN_FALLBACK_SUPPLEMENT, LEADER_CONDUCTOR_AUTHORITY_SUPPLEMENT, LEADER_CONDUCTOR_REVIEW_REPAIR_SUPPLEMENT, LEADER_CONDUCTOR_DELEGATION_NOTE, LEADER_CONDUCTOR_REUSE_AND_LEDGER_GUIDANCE].join('\n\n'),
    );
    assert.equal(LEADER_CONDUCTOR_COMPLETE_GUIDANCE.split(LEADER_CONDUCTOR_REVIEW_REPAIR_SUPPLEMENT).length - 1, 1);
    assert.ok(LEADER_CONDUCTOR_BLOCK.includes(LEADER_CONDUCTOR_SILVER_RULE));
  });

  it('exports separate conductor reuse and ledger guidance', () => {
    assert.equal(
      LEADER_CONDUCTOR_REUSE_AND_LEDGER_GUIDANCE,
      [
        'Conductor reuse and ledger guidance:',
        '- Conductor mode is a Main-root contract only; typed subagents never receive this block.',
        '- Use .omx/state/subagent-tracking.json as the source of truth for saved subagent ids and recovery order.',
        '- On SessionStart, use native continuation guidance and exact saved IDs for eligible continuations.',
        '- Conductor is the Leader\'s delegation contract, not a separate workflow phase. The active workflow state determines the phase; phase-specific instructions remain in force. Autopilot rework stays exempt. Ralplan consensus planning may activate Conductor.',
      ].join('\n'),
    );
    const retryIndex = LEADER_CONDUCTOR_COMPLETE_GUIDANCE.indexOf('retry each verified saved agent marked Unavailable up to two times');
    const replacementIndex = LEADER_CONDUCTOR_COMPLETE_GUIDANCE.indexOf('before creating a replacement.');
    const leaderIndex = LEADER_CONDUCTOR_COMPLETE_GUIDANCE.indexOf('Use the Leader for delegated work only if subagents still cannot be created.');
    assert.ok(retryIndex >= 0 && retryIndex < replacementIndex && replacementIndex < leaderIndex);
    assert.equal(LEADER_CONDUCTOR_COMPLETE_GUIDANCE.split('retry each verified saved agent marked Unavailable up to two times').length - 1, 1);
    assert.equal(LEADER_CONDUCTOR_COMPLETE_GUIDANCE.split('before creating a replacement.').length - 1, 1);
    assert.equal(LEADER_CONDUCTOR_COMPLETE_GUIDANCE.split('Use the Leader for delegated work only if subagents still cannot be created').length - 1, 1);
    assert.ok(LEADER_CONDUCTOR_COMPLETE_GUIDANCE.length < 3100, 'supplemental guidance stays compact around the exact canonical contract');
  });

  it('preserves independent review and repair re-review safeguards in supplemental guidance', () => {
    assert.match(LEADER_CONDUCTOR_REVIEW_REPAIR_SUPPLEMENT, /re-review only an authorized repair with ownership and scope confirmed/i);
    assert.match(LEADER_CONDUCTOR_REVIEW_REPAIR_SUPPLEMENT, /otherwise run a fresh full review/i);
    assert.match(LEADER_CONDUCTOR_REVIEW_REPAIR_SUPPLEMENT, /authorized same-scope source-only repairs, reuse first-round reviewer lanes when available/i);
    assert.match(LEADER_CONDUCTOR_REVIEW_REPAIR_SUPPLEMENT, /changed source with new evidence, never the old verdict/i);
    assert.match(LEADER_CONDUCTOR_REVIEW_REPAIR_SUPPLEMENT, /clean replacement reviews requested fixes, keeps unresolved requests open, and checks for newly introduced CRITICAL\/HIGH regressions/i);
    assert.match(LEADER_CONDUCTOR_REVIEW_REPAIR_SUPPLEMENT, /With unchanged inputs and no verified handle, report "independent review unavailable"; create a replacement only under the Silver Rule retry\/replacement conditions/i);
    assert.equal(LEADER_CONDUCTOR_REVIEW_REPAIR_SUPPLEMENT.split('retry each verified saved agent marked Unavailable up to two times').length - 1, 0);
  });

  it('classifies and authorizes Conductor writes by phase/lane/action/artifact, not path alone', () => {
    const stateLedger = classifyConductorArtifactKind('.omx/state/sessions/sess-1/subagent-tracking.json');
    assert.equal(stateLedger, 'ledger');
    assert.equal(classifyConductorArtifactKind('.omx/state/subagent-tracking.json'), 'ledger');
    assert.equal(classifyConductorArtifactKind('src/subagent-tracking.json'), 'implementation-source-package-git');
    assert.equal(classifyConductorArtifactKind('subagent-tracking.json'), 'implementation-source-package-git');
    assert.equal(classifyConductorArtifactKind('.omx/plans/subagent-tracking.json'), 'substantive-plan-spec-interview-review-qa');
    assert.equal(authorizeConductorAction({
      phase: 'autopilot-supervision',
      laneKind: 'main-conductor',
      actionKind: actionKindForConductorArtifact(stateLedger),
      artifactKind: stateLedger,
    }).allowed, true);

    const plan = classifyConductorArtifactKind('.omx/plans/conductor-main-root-orchestration-fix.md');
    assert.equal(plan, 'substantive-plan-spec-interview-review-qa');
    assert.equal(authorizeConductorAction({
      phase: 'ralplan',
      laneKind: 'main-conductor',
      actionKind: actionKindForConductorArtifact(plan),
      artifactKind: plan,
    }).allowed, false);
    assert.equal(authorizeConductorAction({
      phase: 'ralplan',
      laneKind: 'typed-subagent',
      actionKind: actionKindForConductorArtifact(plan),
      artifactKind: plan,
    }).allowed, true);

    const source = classifyConductorArtifactKind('src/scripts/codex-native-hook.ts');
    assert.equal(source, 'implementation-source-package-git');
    assert.equal(authorizeConductorAction({
      phase: 'autopilot-supervision',
      laneKind: 'main-conductor',
      actionKind: actionKindForConductorArtifact(source),
      artifactKind: source,
    }).allowed, false);
    assert.equal(authorizeConductorAction({
      phase: 'autopilot-supervision',
      laneKind: 'performer-carveout',
      actionKind: actionKindForConductorArtifact(source),
      artifactKind: source,
    }).allowed, true);
  });

  it('resolves native subagent support from explicit runtime evidence only', () => {
    assert.equal(NATIVE_SUBAGENT_SUPPORT_BLOCKER_FILE, 'native-subagent-support.json');
    assert.equal(
      resolveNativeSubagentSupportStatus({
        payload: { omx_runtime_capabilities: { native_subagents: false, multi_agent_v1: false } },
      }).status,
      'unsupported',
    );
    // #3119: a present-but-incomplete tool inventory is NOT explicit negative
    // evidence. It must resolve to `unknown` (never `unsupported`), and carry
    // observed-name provenance for diagnosis.
    const incompleteInventory = resolveNativeSubagentSupportStatus({ payload: { available_tools: ['Read', 'Edit'] } });
    assert.equal(incompleteInventory.status, 'unknown');
    assert.equal(incompleteInventory.reason, undefined);
    assert.equal(incompleteInventory.source, 'hook_payload_available_tools');
    assert.equal(incompleteInventory.evidenceSummary, 'Read, Edit');
    assert.equal(
      resolveNativeSubagentSupportStatus({ payload: {} }).status,
      'unknown',
    );
    assert.equal(
      resolveNativeSubagentSupportStatus({ payload: { available_tools: ['Read', 'multi_agent_v1.spawn_agent'] } }).status,
      'supported',
    );
  });

  it('resolves role routing unavailability from explicit capability and scoped marker evidence', () => {
    const capabilityEvidence = resolveNativeSubagentSupportStatus({
      payload: { omx_runtime_capabilities: { native_subagents: true, multi_agent_v1: true, role_routing: false } },
    });
    assert.equal(capabilityEvidence.status, 'role_routing_unavailable');
    assert.equal(capabilityEvidence.source, 'hook_payload_capability');
    assert.equal(isRoleRoutingUnavailableEvidence(capabilityEvidence), true);
    assert.equal(isUnsupportedNativeSubagentEvidence(capabilityEvidence), false);

    const marker: RoleRoutingUnavailableMarker = {
      schema_version: 1,
      cwd: '/repo',
      session_id: 'sess-1',
      parent_thread_id: 'parent-1',
      observed_at: '2026-07-09T00:00:00.000Z',
      expires_at: '2026-07-10T00:00:00.000Z',
      evidence: 'spawn tool accepted no native role routing',
    };
    const markerEvidence = resolveNativeSubagentSupportStatus({
      cwd: '/repo',
      sessionId: 'sess-1',
      nowMs: Date.parse('2026-07-09T12:00:00.000Z'),
      persistedRoleRoutingMarker: marker,
    });
    assert.equal(markerEvidence.status, 'role_routing_unavailable');
    assert.equal(markerEvidence.source, 'persisted_role_routing_marker');
    assert.equal(markerEvidence.evidenceSummary, marker.evidence);
  });

  it('renders role-routing guidance that fails closed only for adapted Ralplan authority', () => {
    const guidance = buildRoleRoutingUnavailableGuidance({
      status: 'role_routing_unavailable',
      source: 'persisted_role_routing_marker',
      evidenceSummary: 'spawn tool accepted no native role routing',
    });
    assert.match(guidance, /When adapted Ralplan authority is requested, run `omx ralplan preflight --json` and stop on `unsupported_documented_leader_proof`/);
    assert.match(guidance, /Ordinary native sessions and ordinary work remain under their own workflow gates/);
    assert.match(guidance, /Do not fabricate agent_type/);
    assert.doesNotMatch(guidance, /Before Ralplan planner, reviewer, HUD, runtime, or delegation work/);
    assert.doesNotMatch(guidance, /PROCEED|role-intent ledger/);
    assert.match(guidance, /Evidence: spawn tool accepted no native role routing/);
    assert.match(LEADER_CONDUCTOR_ROLE_ROUTING_DEGRADE_BLOCK, /reviewed alternative workflow/);
  });

  it('recognizes namespaced collaboration spawn tools and rejects near-miss names (#3119)', () => {
    // Terminology drift: the current Codex App surface exposes delegation as
    // `collaboration.spawn_agent`. Presence of any namespaced spawn tool (or the
    // legacy `task` alias) is native delegation support.
    for (const toolName of ['collaboration.spawn_agent', 'spawn_agent', 'multi_agent_v1.spawn_agent', 'task']) {
      assert.equal(
        resolveNativeSubagentSupportStatus({ payload: { available_tools: ['Read', toolName] } }).status,
        'supported',
        toolName,
      );
    }
    // Object-form tool descriptors are recognized by name.
    assert.equal(
      resolveNativeSubagentSupportStatus({ payload: { available_tools: [{ name: 'collaboration.spawn_agent' }] } }).status,
      'supported',
    );
    // Companion collaboration tools without a spawn tool are not, by themselves,
    // proof of support: absence of a spawn surface stays `unknown`, not `unsupported`.
    const companionsOnly = resolveNativeSubagentSupportStatus({
      payload: { available_tools: ['collaboration.followup_task', 'collaboration.wait_agent'] },
    });
    assert.equal(companionsOnly.status, 'unknown');
    assert.equal(companionsOnly.reason, undefined);
    // Near-miss names must NOT be treated as spawn tools.
    for (const toolName of ['respawn_agent', 'spawn_agentx', 'agent', 'spawn_agent_helper']) {
      assert.equal(
        resolveNativeSubagentSupportStatus({ payload: { available_tools: ['Read', toolName] } }).status,
        'unknown',
        toolName,
      );
    }
    // A live delegation surface outranks an incomplete inventory: a spawn tool
    // present alongside a future capacity blocker still resolves `supported`.
    assert.equal(
      resolveNativeSubagentSupportStatus({
        nowMs: Date.parse('2026-07-11T00:00:00.000Z'),
        payload: { available_tools: ['collaboration.spawn_agent'] },
        persistedCapacityBlocker: { reason: 'agent_thread_limit_reached', expires_at: '2026-07-12T00:00:00.000Z' },
      }).status,
      'supported',
    );
    // But an incomplete inventory alongside a live capacity blocker keeps the
    // stronger capacity evidence (delegation exists, temporarily exhausted).
    assert.equal(
      resolveNativeSubagentSupportStatus({
        nowMs: Date.parse('2026-07-11T00:00:00.000Z'),
        payload: { available_tools: ['Read', 'Edit'] },
        persistedCapacityBlocker: { reason: 'agent_thread_limit_reached', expires_at: '2026-07-12T00:00:00.000Z' },
      }).reason,
      'agent_thread_limit_reached',
    );
  });

  it('canonicalizes only the finite known flattened collaboration tool names', () => {
    const known = new Map([
      ['collaborationspawn_agent', 'collaboration.spawn_agent'],
      ['collaborationclose_agent', 'collaboration.close_agent'],
      ['collaborationlist_agents', 'collaboration.list_agents'],
      ['collaborationfollowup_task', 'collaboration.followup_task'],
      ['collaborationwait_agent', 'collaboration.wait_agent'],
      ['collaborationsend_message', 'collaboration.send_message'],
      ['collaborationinterrupt_agent', 'collaboration.interrupt_agent'],
    ]);
    for (const [flattened, dotted] of known) {
      assert.equal(canonicalizeNativeCollaborationToolName(flattened), dotted);
      assert.equal(canonicalizeNativeCollaborationToolName(dotted), dotted);
    }
    // Unknown or near-miss flattened names pass through unchanged (fail-closed).
    for (const name of ['collaborationbogus_thing', 'collaborationspawn_agentx', 'xcollaborationspawn_agent', 'collaborationlist_agent', 'collaborationspawnagent', 'collaboration']) {
      assert.equal(canonicalizeNativeCollaborationToolName(name), name);
    }
  });

  it('recognizes flattened known collaboration spawn and result tool names', () => {
    assert.equal(isNativeSubagentSpawnToolName('collaborationspawn_agent'), true);
    for (const toolName of ['collaborationspawn_agent', 'collaborationlist_agents', 'collaborationfollowup_task', 'collaborationwait_agent']) {
      assert.equal(isNativeSubagentResultToolName(toolName), true, toolName);
    }
    // close/send/interrupt keep dotted parity: they are not spawn or result tools.
    for (const toolName of ['collaborationclose_agent', 'collaborationsend_message', 'collaborationinterrupt_agent']) {
      assert.equal(isNativeSubagentSpawnToolName(toolName), false, toolName);
      assert.equal(isNativeSubagentResultToolName(toolName), false, toolName);
    }
    // Unknown flattened names remain unrecognized.
    for (const toolName of ['collaborationbogus_thing', 'collaborationspawn_agentx', 'collaborationlist_agent']) {
      assert.equal(isNativeSubagentSpawnToolName(toolName), false, toolName);
      assert.equal(isNativeSubagentResultToolName(toolName), false, toolName);
    }
  });

  it('detects native subagent support from flattened available_tools names', () => {
    assert.equal(
      resolveNativeSubagentSupportStatus({ payload: { available_tools: ['Read', 'collaborationspawn_agent'] } }).status,
      'supported',
    );
    assert.equal(
      resolveNativeSubagentSupportStatus({ payload: { available_tools: [{ name: 'collaborationspawn_agent' }] } }).status,
      'supported',
    );
    const companionsOnly = resolveNativeSubagentSupportStatus({
      payload: { available_tools: ['collaborationfollowup_task', 'collaborationwait_agent'] },
    });
    assert.equal(companionsOnly.status, 'unknown');
  });

  it('parses flattened collaboration result dispositions like their dotted forms', () => {
    for (const toolName of ['collaborationspawn_agent', 'collaborationlist_agents', 'collaborationfollowup_task', 'collaborationwait_agent']) {
      assert.equal(
        parseNativeSubagentResultDisposition(toolName, { success: true, status: 'completed', error: null }).kind,
        'success',
        toolName,
      );
    }
    assert.equal(
      parseNativeSubagentResultDisposition('collaborationspawn_agent', 'collab spawn failed: agent thread limit reached').kind,
      'capacity',
    );
    assert.equal(
      parseNativeSubagentResultDisposition('collaborationspawn_agent', 'unknown tool is unavailable').kind,
      'unsupported',
    );
  });

  it('parses structured collaboration dispositions without child-output prose poisoning', () => {
    for (const toolName of [
      'collaboration.spawn_agent',
      'collaboration.list_agents',
      'collaboration.followup_task',
      'collaboration.wait_agent',
    ]) {
      const disposition = parseNativeSubagentResultDisposition(toolName, {
        success: true,
        status: 'completed',
        output: 'Child report: the optional plugin is unavailable, unsupported, and not found.',
      });
      assert.equal(disposition.kind, 'success', toolName);
    }
    assert.equal(parseNativeSubagentResultDisposition('collaboration.wait_agent', {
      success: true,
      status: 'completed',
      error: null,
      output: 'Child says optional support is unavailable.',
    }).kind, 'success');
  });

  it('keeps nested collaboration lifecycle evidence non-authoritative and non-failing', () => {
    for (const toolName of ['collaboration.list_agents', 'collaborationlist_agents']) {
      const disposition = parseNativeSubagentResultDisposition(toolName, {
        agents: [
          { agent_name: '/root', agent_status: 'running' },
          {
            agent_name: '/root/reviewer',
            agent_status: {
              completed: 'Child report discusses an unavailable and unsupported optional adapter.',
            },
          },
        ],
      });
      assert.equal(disposition.kind, 'unknown', toolName);
    }
  });

  it('handles contradictory structured result fields deterministically', () => {
    assert.equal(parseNativeSubagentResultDisposition('collaboration.wait_agent', {
      success: true,
      status: 'failed',
      error: 'agent thread limit reached',
    }).kind, 'capacity');
    assert.equal(parseNativeSubagentResultDisposition('collaboration.followup_task', {
      success: true,
      status: 'failed',
      error: 'unknown tool is unavailable',
    }).kind, 'unsupported');
  });

  it('limits legacy prose classification to spawn results', () => {
    assert.equal(
      parseNativeSubagentResultDisposition('multi_agent_v1.spawn_agent', 'unknown tool is unavailable').kind,
      'unsupported',
    );
    for (const toolName of [
      'collaboration.list_agents',
      'collaboration.followup_task',
      'collaboration.wait_agent',
    ]) {
      assert.equal(
        parseNativeSubagentResultDisposition(toolName, 'successful child output says a dependency is unavailable').kind,
        'unknown',
        toolName,
      );
    }
  });

  it('ignores structured failure prose from provably unrelated tools', () => {
    assert.equal(parseNativeSubagentResultDisposition('Bash', {
      success: false,
      status: 'failed',
      error: 'optional plugin is unsupported and unavailable',
    }).kind, 'unknown');
  });

  it('recognizes scoped unsupported native blocker evidence and renders blocker guidance', () => {
    const evidence = resolveNativeSubagentSupportStatus({
      cwd: '/repo',
      sessionId: 'sess-1',
      persistedSupportBlocker: {
        status: 'unsupported',
        reason: 'multi_agent_v1_unavailable',
        cwd: '/repo',
        session_id: 'sess-1',
        error_summary: 'multi_agent_v1.spawn_agent unavailable',
      },
    });

    assert.equal(evidence.status, 'unsupported');
    assert.equal(evidence.reason, 'multi_agent_v1_unavailable');
    assert.equal(isUnsupportedNativeSubagentEvidence(evidence), true);
    assert.match(buildUnsupportedNativeSubagentGuidance(evidence), /report the workflow blocked/);
    assert.match(buildUnsupportedNativeSubagentGuidance(evidence), /Do not call multi_agent_v1\.close_agent/);
    assert.match(buildUnsupportedNativeCapabilityGuidance(evidence), /Do not call multi_agent_v1\.close_agent/);
    assert.match(buildUnsupportedNativeCapabilityGuidance(evidence), /Conductor is disabled\. Continue ordinary workflow execution within actual sandbox, approval, cross-session ownership, and privileged-operation boundaries/);
    assert.doesNotMatch(buildUnsupportedNativeCapabilityGuidance(evidence), /Strict Conductor remains active: Main must not perform product edits/);
    assert.match(buildAutopilotUnsupportedNativeCapabilityGuidance(evidence), /Native independent final review remains unavailable/);
    assert.match(buildAutopilotUnsupportedNativeCapabilityGuidance(evidence), /Continue ordinary workflow execution within actual sandbox/);
    assert.match(buildAutopilotUnsupportedNativeCapabilityGuidance(evidence), /Do not call multi_agent_v1\.close_agent/);
    assert.doesNotMatch(buildAutopilotUnsupportedNativeCapabilityGuidance(evidence), /Main-root source\/package\/git edits/);
    assert.match(LEADER_CONDUCTOR_UNSUPPORTED_NATIVE_DEGRADE_BLOCK, /Strict Conductor remains active: Main must not perform product edits/i);
    assert.match(LEADER_CONDUCTOR_UNSUPPORTED_NATIVE_DEGRADE_BLOCK, /recover on a supported native surface/i);
    assert.doesNotMatch(LEADER_CONDUCTOR_UNSUPPORTED_NATIVE_DEGRADE_BLOCK, /Do not enter or preserve strict Main-root Conductor delegation/);
    assert.match(LEADER_CONDUCTOR_UNSUPPORTED_NATIVE_DEGRADE_BLOCK, /permission for Main-root source\/package\/git edits/);
  });

  it('keeps disabled role-routing guidance permissive for ordinary work and strict on authority evidence', () => {
    const guidance = buildRoleRoutingUnavailableCapabilityGuidance({
      status: 'role_routing_unavailable',
      source: 'persisted_role_routing_marker',
      evidenceSummary: 'typed role routing unavailable',
    });
    assert.match(guidance, /Continue ordinary workflow execution within actual sandbox, approval, cross-session ownership, and privileged-operation boundaries/);
    assert.match(guidance, /Do not fabricate agent_type/);
    assert.match(guidance, /omx ralplan preflight --json/);
    assert.match(guidance, /Do not claim independent review passed without review evidence/);
    assert.doesNotMatch(guidance, /Strict Conductor remains active|Conductor Philosophy|Main-root source\/package\/git edits/);
  });

  it('ignores stale or mismatched unsupported native blocker evidence', () => {
    assert.equal(
      resolveNativeSubagentSupportStatus({
        cwd: '/repo-a',
        sessionId: 'sess-1',
        persistedSupportBlocker: {
          status: 'unsupported',
          reason: 'multi_agent_v1_unavailable',
          cwd: '/repo-b',
          session_id: 'sess-1',
        },
      }).status,
      'unknown',
    );
    assert.equal(
      resolveNativeSubagentSupportStatus({
        nowMs: Date.parse('2026-07-09T00:00:00.000Z'),
        persistedCapacityBlocker: {
          reason: 'agent_thread_limit_reached',
          expires_at: '2026-07-08T00:00:00.000Z',
        },
      }).status,
      'unknown',
    );
    assert.equal(
      resolveNativeSubagentSupportStatus({
        nowMs: Date.parse('2026-07-09T00:00:00.000Z'),
        persistedCapacityBlocker: {
          reason: 'agent_thread_limit_reached',
        },
      }).status,
      'unknown',
    );
    assert.equal(
      resolveNativeSubagentSupportStatus({
        nowMs: Date.parse('2026-07-09T00:00:00.000Z'),
        persistedSupportBlocker: {
          status: 'unsupported',
          reason: 'agent_thread_limit_reached',
          expires_at: '2026-07-10T00:00:00.000Z',
        },
      }).status,
      'unknown',
    );
    const capacityOnlyEvidence = resolveNativeSubagentSupportStatus({
      nowMs: Date.parse('2026-07-09T00:00:00.000Z'),
      persistedCapacityBlocker: {
        reason: 'agent_thread_limit_reached',
        expires_at: '2026-07-10T00:00:00.000Z',
      },
    });
    assert.equal(capacityOnlyEvidence.status, 'unknown');
    assert.equal(capacityOnlyEvidence.reason, 'agent_thread_limit_reached');
    assert.equal(capacityOnlyEvidence.source, 'capacity_blocker');
    assert.equal(
      resolveNativeSubagentSupportStatus({
        nowMs: Date.parse('2026-07-09T00:00:00.000Z'),
        payload: { available_tools: ['Read', 'multi_agent_v1.spawn_agent'] },
        persistedCapacityBlocker: {
          reason: 'agent_thread_limit_reached',
          expires_at: '2026-07-10T00:00:00.000Z',
        },
      }).status,
      'supported',
    );
    assert.equal(
      isUnsupportedNativeSubagentEvidence({
        status: 'unsupported',
        reason: 'agent_thread_limit_reached',
        source: 'capacity_blocker',
        expires_at: '2026-07-10T00:00:00.000Z',
      }),
      false,
    );
    assert.equal(
      isUnsupportedNativeSubagentEvidence({
        status: 'unsupported',
        reason: 'multi_agent_v1_unavailable',
      }),
      false,
    );
    assert.equal(
      isUnsupportedNativeSubagentEvidenceForScope({
        status: 'unsupported',
        reason: 'multi_agent_v1_unavailable',
        source: 'post_tool_failure',
        session_id: 'sess-1',
      }),
      false,
    );
    assert.equal(
      isUnsupportedNativeSubagentEvidenceForScope({
        status: 'unsupported',
        reason: 'multi_agent_v1_unavailable',
        source: 'post_tool_failure',
        session_id: 'sess-1',
      }, { sessionId: 'sess-2' }),
      false,
    );
    assert.equal(
      isUnsupportedNativeSubagentEvidenceForScope({
        status: 'unsupported',
        reason: 'multi_agent_v1_unavailable',
        source: 'post_tool_failure',
        session_id: 'sess-1',
      }, { sessionId: 'sess-1' }),
      true,
    );
  });

  it('canonicalizes symlinked and nonexistent-leaf origins while rejecting ELOOP identities', async () => {
    const root = await mkdtemp(join(tmpdir(), 'omx-contract-canonical-origin-'));
    const realWorkspace = join(root, 'real-workspace');
    const aliasWorkspace = join(root, 'alias-workspace');
    const loopA = join(root, 'loop-a');
    const loopB = join(root, 'loop-b');
    try {
      await mkdir(realWorkspace);
      await symlink(realWorkspace, aliasWorkspace, 'dir');
      await symlink('loop-a', loopA);
      await symlink('loop-b', loopB);

      assert.equal(
        canonicalizeOriginCwd(join(aliasWorkspace, 'missing', 'leaf')),
        canonicalizeOriginCwd(join(realWorkspace, 'missing', 'leaf')),
      );
      assert.equal(canonicalizeOriginCwd(loopA), null);
      assert.equal(canonicalizeOriginCwd(loopB), null);
      assert.equal(canonicalizeOriginCwd(undefined), null);
      assert.equal(canonicalizeOriginCwd(''), null);

      assert.equal(
        resolveNativeSubagentSupportStatus({
          cwd: aliasWorkspace,
          persistedSupportBlocker: {
            status: 'unsupported',
            reason: 'multi_agent_v1_unavailable',
            cwd: realWorkspace,
          },
        }).status,
        'unsupported',
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
