import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  CORE_ROLE_CONTRACTS,
  PROMPT_REFACTOR_MARKER_CONTRACTS,
  ROOT_TEMPLATE_CONTRACTS,
} from '../prompt-guidance-contract.js';
import { renderAgentsTemplate } from '../../cli/setup.js';
import { assertContractSurface, loadSurface, listTrackedAgentSurfaces } from './prompt-guidance-test-helpers.js';

describe('prompt guidance contract', () => {
  for (const contract of [...ROOT_TEMPLATE_CONTRACTS, ...CORE_ROLE_CONTRACTS]) {
    it(`${contract.id} satisfies the core prompt-guidance contract`, () => {
      assertContractSurface(contract);
    });
  }

  it('tracked AGENTS surfaces lock agent-owned reversible OMX/runtime actions', () => {
    for (const surface of listTrackedAgentSurfaces()) {
      const content = loadSurface(surface);
      assert.match(content, /Do not ask or instruct humans to perform ordinary non-destructive, reversible actions/i);
      assert.match(content, /Treat OMX runtime manipulation, state transitions, and ordinary command execution as agent responsibilities/i);
      assert.doesNotMatch(content, /Run `omx setup` to install all components\. Run `omx doctor` to verify installation\./);
    }
  });

  it('keeps the Conductor native capability contract reachable under inherited permissions (#3635)', () => {
    const content = loadSurface('templates/AGENTS.md');
    assert.match(content, /under ordinary native support with inherited permissions/i);
    assert.match(content, /may implement, mutate, and report bounded delegated work directly/i);
    assert.match(content, /reporting back through the native result surface is ordinary completion/i);
    assert.match(content, /Scope the Main-root Conductor write restriction to the Main lane only/i);
    assert.match(content, /local state, task text, session fields, trackers, or child provenance remain routing\/diagnostic data/i);
    assert.match(content, /return a bounded read-only result or blocker with the supported recovery path/i);
    assert.doesNotMatch(content, /native children are verification\/advice-only/i);
    assert.doesNotMatch(content, /child-to-leader reporting also requires separate host-authenticated caller, parent, and target proof/i);
    assert.doesNotMatch(content, /collaboration reporting and source\/product mutations remain denied/i);
  });

  it('documents strict-default Conductor opt-out without weakening real authority invariants', () => {
    const template = loadSurface('templates/AGENTS.md');
    const pluginMirror = loadSurface('plugins/oh-my-codex/templates/AGENTS.md');
    assert.equal(pluginMirror, template, 'plugin AGENTS mirror must match the source template');
    for (const [label, content] of [
      ['template', template],
      ['plugin mirror', pluginMirror],
    ] as const) {
      assert.match(content, /Conductor is strict by default/ , `${label} keeps strict default`);
      assert.match(content, /active `\.omx-config\.json` explicitly sets `conductor\.enabled` to `false`/, `${label} documents explicit opt-out`);
      assert.match(content, /Continue ordinary workflow execution within actual permissions and its own workflow gates/, `${label} permits ordinary workflow execution`);
      assert.match(content, /sandbox, approval, cross-session ownership, privileged-operation, role-authenticity, or review-evidence requirements/, `${label} preserves authority and evidence invariants`);
      assert.match(content, /missing independent review remains unavailable and must not be claimed as passed/i, `${label} keeps missing-review warning`);
    }

    for (const scope of ['user', 'project'] as const) {
      for (const installMode of ['legacy', 'plugin'] as const) {
        for (const teamMode of ['enabled', 'disabled'] as const) {
          const rendered = renderAgentsTemplate(template, scope, installMode, teamMode).markdown;
          assert.match(rendered, /Conductor is strict by default/);
          assert.match(rendered, /active `\.omx-config\.json` explicitly sets `conductor\.enabled` to `false`/);
          assert.match(rendered, /Continue ordinary workflow execution within actual permissions/);
          assert.match(rendered, /role-authenticity, or review-evidence requirements/);
        }
      }
    }
  });

  it('keeps capability guidance free of semver-pinned Codex claims', () => {
    const pinnedCapabilityClaim = /Codex\s+\d+\.\d+\.\d+\s+does not expose/;
    for (const surface of listTrackedAgentSurfaces()) {
      const content = loadSurface(surface);
      assert.doesNotMatch(
        content,
        pinnedCapabilityClaim,
        `${surface} must state the delegation capability gate by capability, not by a pinned Codex version (issue #3545)`,
      );
    }
  });

  it('tracked AGENTS and core prompt surfaces stay action-first and avoid permission-seeking softeners', () => {
    const banned = [/if you[’']d like/i, /if you want/i, /would you like/i, /let me know if you want/i];

    for (const surface of [...listTrackedAgentSurfaces(), ...CORE_ROLE_CONTRACTS.map((contract) => contract.path)]) {
      const content = loadSurface(surface);
      for (const pattern of banned) {
        assert.doesNotMatch(content, pattern, `${surface} should not contain permission-seeking softeners matching ${pattern}`);
      }
    }
  });

  it('defines one ask boundary across all eight production AGENTS renders (#4863)', () => {
    const template = loadSurface('templates/AGENTS.md');
    const askBoundary = /ASK only when blocked by missing information or authority, or by destructive, irreversible, credential-gated, external-production, or materially scope-changing actions\./gi;
    for (const scope of ['user', 'project'] as const) {
      for (const installMode of ['legacy', 'plugin'] as const) {
        for (const teamMode of ['enabled', 'disabled'] as const) {
          const label = `${scope}/${installMode}/${teamMode}`;
          const rendered = renderAgentsTemplate(template, scope, installMode, teamMode).markdown;
          assert.equal(
            (rendered.match(askBoundary) ?? []).length,
            1,
            `${label} must define the ask boundary once`,
          );
          assert.doesNotMatch(
            rendered,
            /ONLY ASK WHEN TRULY AMBIGUOUS OR DESTRUCTIVE/,
            `${label} banner must defer to the single ask boundary`,
          );
          const stopLine = rendered.match(/^Stop \/ escalate:.*$/m)?.[0];
          assert.ok(stopLine, `${label} missing Stop / escalate line`);
          assert.match(stopLine, /ASK boundary/i, `${label} Stop / escalate must defer to the single ask boundary`);
          assert.doesNotMatch(
            stopLine,
            /materially branching|irreversible, destructive/i,
            `${label} Stop / escalate must not define a competing ask boundary`,
          );
        }
      }
    }
  });

  it('defines single delegation and verification statements across all eight production AGENTS renders (#4863)', () => {
    const template = loadSurface('templates/AGENTS.md');
    const delegationStatement = /Use Codex native subagents for independent, bounded implementation, research, review, or verification subtasks when they materially improve quality, speed, correctness, or throughput; never delegate trivial work or avoid reading the code\./gi;
    for (const scope of ['user', 'project'] as const) {
      for (const installMode of ['legacy', 'plugin'] as const) {
        for (const teamMode of ['enabled', 'disabled'] as const) {
          const label = `${scope}/${installMode}/${teamMode}`;
          const rendered = renderAgentsTemplate(template, scope, installMode, teamMode).markdown;
          assert.equal(
            (rendered.match(delegationStatement) ?? []).length,
            1,
            `${label} must state the delegation boundary once`,
          );
          assert.doesNotMatch(
            rendered,
            /USE CODEX NATIVE SUBAGENTS FOR INDEPENDENT PARALLEL SUBTASKS|- Delegate only when it materially improves/i,
            `${label} must not restate a competing delegation boundary`,
          );
          const verificationBlock = rendered.match(/<verification>[\s\S]*?<\/verification>/)?.[0] ?? '';
          const outsideVerification = rendered.replace(verificationBlock, '');
          assert.match(verificationBlock, /Verify before claiming completion\./, `${label} verification statement`);
          assert.match(verificationBlock, /required repository\/workflow checks/, `${label} verification checks`);
          assert.doesNotMatch(
            verificationBlock,
            /do not claim completion without fresh evidence/i,
            `${label} verification block must not repeat the claim boundary`,
          );
          assert.doesNotMatch(
            outsideVerification,
            /required repository\/workflow checks|passing tests or explicit gaps|collected verification evidence|do not claim completion without fresh evidence/i,
            `${label} must not restate verification outside <verification>`,
          );
        }
      }
    }
  });

  it('removes the unused runtime-overlay contract and maintainer keyword-registry path (#4863)', () => {
    const template = loadSurface('templates/AGENTS.md');
    const schema = loadSurface('docs/guidance-schema.md');
    assert.doesNotMatch(schema, /OMX:RUNTIME/);
    assert.doesNotMatch(schema, /runtime overlay/i);
    assert.equal(
      PROMPT_REFACTOR_MARKER_CONTRACTS.some((contract) =>
        contract.id === 'runtime-overlay-markers'
        || contract.markers.some((marker) => marker.includes('OMX:RUNTIME'))),
      false,
      'removed runtime overlay marker contract must not remain registered',
    );
    for (const scope of ['user', 'project'] as const) {
      for (const installMode of ['legacy', 'plugin'] as const) {
        for (const teamMode of ['enabled', 'disabled'] as const) {
          const label = `${scope}/${installMode}/${teamMode}`;
          const rendered = renderAgentsTemplate(template, scope, installMode, teamMode).markdown;
          assert.doesNotMatch(rendered, /OMX:RUNTIME/, `${label} must not reference the removed runtime overlay contract`);
          assert.doesNotMatch(
            rendered,
            /src\/hooks\/keyword-registry\.ts/,
            `${label} must not ship the maintainer keyword-registry path`,
          );
        }
      }
    }
  });

  it('planner Autopilot handoff requires user approval for tickets and real planning artifact paths (#5130)', () => {
    const content = loadSurface('prompts/planner.md');
    assert.match(content, /`--ticket: yes\|no` handoff field/);
    assert.match(content, /It defaults to `no`/);
    assert.match(content, /handoff must state the user asked for tickets or approved creating them in this task/);
    assert.match(content, /project actively uses its configured tracker/);
    assert.match(content, /without that statement, create no issues/i);
    assert.match(content, /\.omx\/plans\/prd-<slug>\.md/);
    assert.match(content, /\.omx\/plans\/test-spec-<slug>\.md/);
    assert.match(content, /write and revise both named/);
    assert.match(content, /same slug/);
    assert.match(content, /only when one exists/);
    assert.match(content, /never invent a spec file/);
    assert.match(content, /otherwise into the named PRD/);
    assert.match(content, /For standalone planning, including `\$plan`, save the plan to `\.omx\/plans\/\{name\}\.md`/);
    assert.match(content, /Standalone planning does not create tracker issues/);
    assert.doesNotMatch(content, /write only the exact `\.omx\/specs\/<name>\.md` section and `\.omx\/plans\/<name>\.md` artifact/);
    assert.doesNotMatch(content, /If yes and the project actively uses its configured tracker, create tracker issues/);
  });

  it('keeps AUTO-CONTINUE vs ASK autonomy steering in AGENTS.md only', () => {
    for (const surface of listTrackedAgentSurfaces()) {
      const content = loadSurface(surface);
      assert.match(content, /AUTO-CONTINUE.*clear.*already-requested.*low-risk.*reversible.*local/i);
      assert.match(
        content,
        /ASK only.*destructive.*irreversible.*credential-gated.*external-production.*materially scope-changing/i,
      );
      assert.match(content, /AUTO-CONTINUE branches.*permission-handoff phrasing/i);
    }

    for (const contract of CORE_ROLE_CONTRACTS) {
      const content = loadSurface(contract.path);
      assert.doesNotMatch(content, /AUTO-CONTINUE.*already-requested/i);
      assert.doesNotMatch(content, /ASK only.*credential-gated/i);
    }
  });
});
