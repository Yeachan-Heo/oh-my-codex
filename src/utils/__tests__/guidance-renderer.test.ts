import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { renderManagedProjectRootAgents } from '../../cli/agents-init.js';
import { upsertAgentsModelTable } from '../agents-model-table.js';
import { guidanceAgentDefinitions, renderGuidance } from '../guidance-renderer.js';

const template = readFileSync(new URL('../../../templates/AGENTS.md', import.meta.url), 'utf8');
const paraphrased = template
  .replace('THIS IS COMPLEMENTARY TO OMX TEAM MODE.', 'En modo de equipo,\nla delegación sigue disponible.')
  .replace('### Team protocol', '### Protocolo del equipo')
  .replace('### Cancellation boundary', '### Límites de cancelación')
  .replace('Role prompts under', 'Rôles disponibles dans')
  .replace('For prompt-side `$team`,', 'Desde el chat,\npara `$team`…')
  .replace('Registered Codex plugin marketplace surfaces', 'Plugin surfaces\nfrom the marketplace');

const variants = [
  ['U1', 'legacy', 'user', true], ['U2', 'legacy', 'user', false],
  ['P1', 'legacy', 'project', true], ['P2', 'legacy', 'project', false],
  ['U3', 'plugin', 'user', true], ['U4', 'plugin', 'user', false],
  ['P3', 'plugin', 'project', true], ['P4', 'plugin', 'project', false],
] as const;

for (const [cell, installMode, scope, teamEnabled] of variants) {
  describe(`${cell} ${installMode} ${scope} Team ${teamEnabled}`, () => {
    const context = { installMode, scope, teamEnabled };
    for (const source of [template, paraphrased]) {
      it(source === template ? 'selects the expected capabilities' : 'keeps them after copy edits', () => {
        const result = renderGuidance(source, context);
        assert.deepEqual(renderGuidance(source, context), result);
        assert.deepEqual(result.moduleIds, renderGuidance(template, context).moduleIds);
        assert.ok(result.moduleIds.includes('native-delegation'));
        assert.ok(result.moduleIds.includes(`${installMode}-discovery`));
        assert.deepEqual(result.moduleIds.filter(id => id.startsWith('team-')), teamEnabled ? [
          'team-delegation', 'team-markers', 'team-routing', 'team-launch',
          'team-coordination', 'team-ownership', 'team-protocol',
        ] : []);
        const { markdown } = result;
        assert.doesNotMatch(markdown, /OMX:MODULE:|\{\{/);
        assert.match(markdown, /USE CODEX NATIVE SUBAGENTS FOR INDEPENDENT PARALLEL SUBTASKS/);
        assert.match(markdown, /Rules: max 6 concurrent child agents/);
        assert.match(markdown, /Native Codex role settings/);
        assert.match(markdown, /<!-- OMX:GUIDANCE:VERIFYSEQ:START -->\nVerification loop:/);
        assert.match(markdown, /current, proven session scope/);
        assert.match(markdown, /resolves one exact writable scope/);
        assert.match(markdown, /<!-- OMX:RUNTIME:START --> \.\.\. <!-- OMX:RUNTIME:END -->/);
        assert.equal(markdown.includes('<!-- OMX:TEAM:WORKER:START -->'), teamEnabled);
        if (teamEnabled) {
          assert.match(markdown, /\$team/);
          assert.match(markdown, /attached tmux requirement/);
          assert.match(markdown, /direct `omx team` launch/);
          assert.match(markdown, /Team cancellation requires exact frozen Team root/);
        } else {
          assert.doesNotMatch(markdown, /team|equipo/i);
        }
        if (source === paraphrased) {
          assert.equal(markdown.includes('En modo de equipo,\nla delegación'), teamEnabled);
          assert.equal(markdown.includes('Protocolo del equipo'), teamEnabled);
          assert.match(markdown, /Límites de cancelación/);
        }
        const home = scope === 'user' ? '~/.codex' : './.codex';
        assert.ok(markdown.includes(`\`${home}/skills\``));
        assert.equal(markdown.includes('`~/.codex/skills`'), scope === 'user' || installMode === 'plugin');
        assert.equal(markdown.includes('plugin-scoped companion resources'), installMode === 'plugin');
        for (const dir of ['prompts', 'agents']) {
          assert.equal(markdown.includes(`\`${home}/${dir}\``), installMode === 'legacy');
        }
        const installed = upsertAgentsModelTable(markdown, {
          frontierModel: 'main-model', frontierAgentModel: 'frontier-model',
          sparkModel: 'spark-model', subagentDefaultModel: 'standard-model',
        }, guidanceAgentDefinitions(teamEnabled));
        assert.match(installed, /\| Leader\/main session \| config.toml root \| `main-model`/);
        assert.match(installed, /\| `executor` \|/);
        assert.equal(installed.includes('| `team-executor` |'), teamEnabled);
      });
    }
  });
}

describe('guidance source integrity', () => {
  const context = { installMode: 'legacy', scope: 'project', teamEnabled: true } as const;
  it('rejects duplicate, missing, and malformed canonical modules or references', () => {
    for (const [from, to] of [
      ['OMX:MODULE:team-delegation', 'OMX:MODULE:native-delegation'],
      ['<!-- OMX:MODULE:verification -->\n', ''],
      ['<!-- OMX:MODELS:END -->', ''],
      ['`researcher`', '`missing-role`'],
      ['$deep-interview', '$missing-workflow'],
      ['$analyze', '$missing-fallback'],
      ['Route explicit `$autopilot`', 'Route explicit `$missing-workflow`'],
      ['$plan --interview', '$missing-plan --interview'],
      ['$ai-slop-cleaner', '$missing-helper'],
      ['#durable-runtime-invariants-canonical-ssot', '#broken-anchor'],
      ['## Durable Runtime Invariants (canonical SSOT)', '## Broken heading'],
      ['`~/.codex/skills`', '`~/.codex/other`'],
      ['{{skillPaths}}', '{{broken}}'],
    ]) {
      assert.throws(() => renderGuidance(template.replace(from, to), context), /guidance/i, from);
    }
  });

  it('leaves paths outside discovery and manual agents-init notes untouched', async () => {
    const note = 'My team uses `~/.codex/prompts`.\n<!-- OMX:MODULE:user-note -->';
    const manual = `<!-- OMX:AGENTS-INIT:MANUAL:START -->\n${note}\n<!-- OMX:AGENTS-INIT:MANUAL:END -->`;
    const root = await renderManagedProjectRootAgents(manual);
    assert.ok(root.includes(manual));
    assert.ok(root.includes(renderGuidance(template, context).markdown));
    assert.equal(await renderManagedProjectRootAgents(root), root);
    assert.ok(renderGuidance(`${template}\nMy team uses \`~/.codex/prompts\`.`, context).markdown.endsWith('My team uses `~/.codex/prompts`.'));
  });
});
