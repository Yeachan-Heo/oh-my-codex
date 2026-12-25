import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  addGeneratedAgentsMarker,
  AGENTS_GUIDANCE_GENERATOR_VERSION,
  AGENTS_GUIDANCE_RECORD_SCHEMA_VERSION,
  classifyAgentsFile,
  guidanceSectionsMatch,
  hasOmxAgentsContract,
  hasOmxManagedAgentsSections,
  hasVersionedOmxAgentsOwnership,
  isKnownPristineLegacyAgentsGuidance,
  isOmxGeneratedAgentsMd,
  managedAgentsDelimiterError,
  managedAgentsDigest,
  modelTableSectionsMatch,
  OMX_AGENTS_CONTRACT_HEADING,
  OMX_GENERATED_AGENTS_MARKER,
  extractUserOmxPolicyBlocks,
  OMX_MANAGED_AGENTS_END_MARKER,
  OMX_MANAGED_AGENTS_START_MARKER,
  OMX_USER_POLICY_END_MARKER,
  OMX_USER_POLICY_START_MARKER,
  OMX_USER_POLICY_PROJECTION_END_MARKER,
  OMX_USER_POLICY_PROJECTION_START_MARKER,
  parseAgentsGuidanceRecord,
  planGuidanceChange,
  type OwnershipRecord,
  preserveUserOmxPolicyBlocks,
  removeDetachedModelTableSections,
  serializeAgentsGuidanceRecord,
  upsertExternalPolicyProjection,
  upsertManagedAgentsBlock,
  userPolicyDelimiterError,
} from '../agents-md.js';
import {
  OMX_MODELS_END_MARKER,
  OMX_MODELS_START_MARKER,
} from '../agents-model-table.js';

describe('agents-md helpers', () => {
  it('inserts the generated marker after the autonomy directive block', () => {
    const content = [
      '<!-- AUTONOMY DIRECTIVE — DO NOT REMOVE -->',
      'YOU ARE AN AUTONOMOUS CODING AGENT. EXECUTE TASKS TO COMPLETION WITHOUT ASKING FOR PERMISSION.',
      'DO NOT STOP TO ASK "SHOULD I PROCEED?" — PROCEED. DO NOT WAIT FOR CONFIRMATION ON OBVIOUS NEXT STEPS.',
      'IF BLOCKED, TRY AN ALTERNATIVE APPROACH. ONLY ASK WHEN TRULY AMBIGUOUS OR DESTRUCTIVE.',
      '<!-- END AUTONOMY DIRECTIVE -->',
      '# oh-my-codex - Intelligent Multi-Agent Orchestration',
    ].join('\n');

    const result = addGeneratedAgentsMarker(content);

    assert.match(
      result,
      /<!-- END AUTONOMY DIRECTIVE -->\n<!-- omx:generated:agents-md -->\n# oh-my-codex - Intelligent Multi-Agent Orchestration/,
    );
  });

  it('preserves CRLF line endings when inserting the generated marker', () => {
    const content = [
      '<!-- AUTONOMY DIRECTIVE - DO NOT REMOVE -->',
      'directive body',
      '<!-- END AUTONOMY DIRECTIVE -->',
      '# Workspace instructions',
    ].join('\r\n');

    const result = addGeneratedAgentsMarker(content);

    assert.equal(
      result,
      [
        '<!-- AUTONOMY DIRECTIVE - DO NOT REMOVE -->',
        'directive body',
        '<!-- END AUTONOMY DIRECTIVE -->',
        OMX_GENERATED_AGENTS_MARKER,
        '# Workspace instructions',
      ].join('\r\n'),
    );
  });

  it('does not duplicate an existing generated marker', () => {
    const content = `header\n${OMX_GENERATED_AGENTS_MARKER}\nbody\n`;
    assert.equal(addGeneratedAgentsMarker(content), content);
  });

  it('does not treat a standalone generated marker as the full OMX contract', () => {
    const content = `header\n${OMX_GENERATED_AGENTS_MARKER}\nbody\n`;

    assert.equal(isOmxGeneratedAgentsMd(content), true);
    assert.equal(hasOmxAgentsContract(content), false);
  });

  it('treats autonomy-directive generated files as OMX-managed once marked', () => {
    const content = [
      '<!-- AUTONOMY DIRECTIVE — DO NOT REMOVE -->',
      'directive body',
      '<!-- END AUTONOMY DIRECTIVE -->',
      OMX_GENERATED_AGENTS_MARKER,
      '# oh-my-codex - Intelligent Multi-Agent Orchestration',
      'AGENTS.md is the top-level operating contract for the workspace.',
    ].join('\n');

    assert.equal(isOmxGeneratedAgentsMd(content), true);
    assert.equal(hasOmxAgentsContract(content), true);
  });

  it('does not treat title-only user AGENTS.md content as OMX-generated', () => {
    const content = [
      '# oh-my-codex - Intelligent Multi-Agent Orchestration',
      '',
      'User-authored guidance without any OMX ownership markers.',
    ].join('\n');

    assert.equal(isOmxGeneratedAgentsMd(content), false);
    assert.equal(hasOmxManagedAgentsSections(content), false);
    assert.equal(hasOmxAgentsContract(content), false);
  });

  it('recognizes explicit OMX-owned model table blocks as managed sections', () => {
    const content = [
      '# Shared ownership AGENTS',
      '',
      '<!-- OMX:MODELS:START -->',
      'managed table',
      '<!-- OMX:MODELS:END -->',
    ].join('\n');

    assert.equal(isOmxGeneratedAgentsMd(content), false);
    assert.equal(hasOmxManagedAgentsSections(content), true);
    assert.equal(hasOmxAgentsContract(content), false);
  });

  it('recognizes merged AGENTS blocks as carrying the OMX contract only when the generated marker is inside', () => {
    const content = [
      '# Shared ownership AGENTS',
      '',
      OMX_MANAGED_AGENTS_START_MARKER,
      '<!-- AUTONOMY DIRECTIVE — DO NOT REMOVE -->',
      '<!-- END AUTONOMY DIRECTIVE -->',
      OMX_GENERATED_AGENTS_MARKER,
      '# oh-my-codex - Intelligent Multi-Agent Orchestration',
      'AGENTS.md is the top-level operating contract for the workspace.',
      OMX_MANAGED_AGENTS_END_MARKER,
    ].join('\n');

    assert.equal(isOmxGeneratedAgentsMd(content), true);
    assert.equal(hasOmxManagedAgentsSections(content), true);
    assert.equal(hasOmxAgentsContract(content), true);
  });

  it('does not accept a generated marker plus heading without the semantic contract text', () => {
    const content = [
      OMX_GENERATED_AGENTS_MARKER,
      '# oh-my-codex - Intelligent Multi-Agent Orchestration',
      'User-authored text that happens to reuse the title.',
    ].join('\n');

    assert.equal(hasOmxAgentsContract(content), false);
    assert.equal(hasVersionedOmxAgentsOwnership(content), false);
  });

  it('recognizes versioned ownership when translated headings replace the legacy contract text', () => {
    const translated = [
      '<!-- AUTONOMY DIRECTIVE — DO NOT REMOVE -->',
      'directive body',
      '<!-- END AUTONOMY DIRECTIVE -->',
      OMX_GENERATED_AGENTS_MARKER,
      '# oh-my-codex - Orquestación Multi-Agente Inteligente',
      'Este archivo es el contrato operativo de nivel superior.',
      '<!-- OMX:GUIDANCE:OPERATING:START -->',
      'operating guidance',
      '<!-- OMX:GUIDANCE:OPERATING:END -->',
      '<!-- OMX:GUIDANCE:VERIFYSEQ:START -->',
      'verification guidance',
      '<!-- OMX:GUIDANCE:VERIFYSEQ:END -->',
      OMX_MODELS_START_MARKER,
      'model table',
      OMX_MODELS_END_MARKER,
    ].join('\n');

    assert.equal(hasVersionedOmxAgentsOwnership(translated), true);
    assert.equal(hasOmxAgentsContract(translated), true);
    assert.equal(isOmxGeneratedAgentsMd(translated), true);
  });

  it('recognizes older generated files through the legacy heading contract', () => {
    const legacy = [
      OMX_GENERATED_AGENTS_MARKER,
      OMX_AGENTS_CONTRACT_HEADING,
      'AGENTS.md is the top-level operating contract for the workspace.',
    ].join('\n');

    assert.equal(hasVersionedOmxAgentsOwnership(legacy), true);
    assert.equal(hasOmxAgentsContract(legacy), true);
  });

  it('recognizes versioned ownership inside a managed block with translated headings', () => {
    const translatedBlock = [
      OMX_GENERATED_AGENTS_MARKER,
      '# oh-my-codex - Orchestration multi-agents',
      '<!-- OMX:GUIDANCE:OPERATING:START -->',
      'operating guidance',
      '<!-- OMX:GUIDANCE:OPERATING:END -->',
      '<!-- OMX:GUIDANCE:VERIFYSEQ:START -->',
      'verification guidance',
      '<!-- OMX:GUIDANCE:VERIFYSEQ:END -->',
      OMX_MODELS_START_MARKER,
      OMX_MODELS_END_MARKER,
    ].join('\n');
    const content = [
      '# User wrapper',
      OMX_MANAGED_AGENTS_START_MARKER,
      translatedBlock,
      OMX_MANAGED_AGENTS_END_MARKER,
      'user footer',
    ].join('\n');

    assert.equal(hasVersionedOmxAgentsOwnership(content), true);
    assert.equal(hasOmxAgentsContract(content), true);
  });

  it('recognizes a matching versioned baseline record and rejects unknown versions', () => {
    const content = [
      OMX_GENERATED_AGENTS_MARKER,
      '# oh-my-codex - Contrato multiagente',
      'Texto generado traducido sin el encabezado legado.',
    ].join('\n');
    const record = parseAgentsGuidanceRecord(
      serializeAgentsGuidanceRecord(content, 'project') ?? '',
    );
    assert.notEqual(record, 'invalid');
    if (record === 'invalid') return;

    assert.equal(hasVersionedOmxAgentsOwnership(content), false);
    assert.equal(hasVersionedOmxAgentsOwnership(content, record), true);
    assert.equal(hasOmxAgentsContract(content, record), true);
    assert.equal(
      hasVersionedOmxAgentsOwnership(content, {
        ...record,
        managedSections: [{ id: 'generated-file', sha256: '0'.repeat(64) }],
      }),
      false,
    );
    assert.equal(
      hasVersionedOmxAgentsOwnership(content, {
        ...record,
        schemaVersion: 2,
      } as unknown as OwnershipRecord),
      false,
    );
  });

  it('accepts legacy single-digest ownership records during migration', () => {
    const generated = [
      OMX_GENERATED_AGENTS_MARKER,
      OMX_AGENTS_CONTRACT_HEADING,
      'AGENTS.md is the top-level operating contract for the workspace.',
    ].join('\n');
    const digest = managedAgentsDigest(generated);
    assert.ok(digest);
    const legacy = JSON.stringify({ version: 1, sha256: digest });
    const record = parseAgentsGuidanceRecord(legacy, 'project');
    assert.notEqual(record, 'invalid');
    if (record === 'invalid') return;

    assert.equal(record.scope, 'project');
    assert.equal(guidanceSectionsMatch(classifyAgentsFile(generated), record), true);
    assert.equal(hasVersionedOmxAgentsOwnership(generated, record), true);
    assert.equal(
      planGuidanceChange({
        operation: 'refresh',
        existing: generated,
        record,
        scope: 'project',
      }).action,
      'write',
    );
    assert.equal(
      planGuidanceChange({
        operation: 'uninstall',
        existing: generated,
        record,
        scope: 'project',
      }).action,
      'remove',
    );

    const edited = generated.replace(
      OMX_AGENTS_CONTRACT_HEADING,
      '# Locally edited generated guidance',
    );
    assert.notEqual(edited, generated);
    assert.equal(guidanceSectionsMatch(classifyAgentsFile(edited), record), false);
    assert.equal(
      planGuidanceChange({
        operation: 'refresh',
        existing: edited,
        record,
        scope: 'project',
      }).reason,
      'record-mismatch',
    );
    assert.equal(
      planGuidanceChange({
        operation: 'uninstall',
        existing: edited,
        record,
        scope: 'project',
      }).reason,
      'record-mismatch',
    );

    const wrapped = [
      '# User wrapper',
      OMX_MANAGED_AGENTS_START_MARKER,
      OMX_GENERATED_AGENTS_MARKER,
      OMX_AGENTS_CONTRACT_HEADING,
      OMX_MANAGED_AGENTS_END_MARKER,
      OMX_MODELS_START_MARKER,
      '| Model | table |',
      OMX_MODELS_END_MARKER,
    ].join('\n');
    const wrappedDigest = managedAgentsDigest(wrapped);
    assert.ok(wrappedDigest);
    const wrappedRecord = parseAgentsGuidanceRecord(
      JSON.stringify({ version: 1, sha256: wrappedDigest }),
      'project',
    );
    assert.notEqual(wrappedRecord, 'invalid');
    if (wrappedRecord !== 'invalid') {
      assert.equal(
        guidanceSectionsMatch(classifyAgentsFile(wrapped), wrappedRecord),
        true,
      );
    }

    assert.equal(
      parseAgentsGuidanceRecord(JSON.stringify({ version: 2, sha256: digest }), 'project'),
      'invalid',
    );
    assert.equal(parseAgentsGuidanceRecord(legacy), 'invalid');
  });

  it('matches legacy and versioned baselines when a padded policy block sits between adjacent generated lines', () => {
    const generated = [
      OMX_MANAGED_AGENTS_START_MARKER,
      OMX_GENERATED_AGENTS_MARKER,
      '# Managed guidance',
      'First adjacent line.',
      'Second adjacent line.',
      OMX_MANAGED_AGENTS_END_MARKER,
      '',
    ].join('\n');
    const policyBlock = [
      OMX_USER_POLICY_START_MARKER,
      'Keep durable operator guidance.',
      OMX_USER_POLICY_END_MARKER,
    ].join('\n');
    const withPolicy = generated.replace(
      'First adjacent line.\nSecond adjacent line.',
      `First adjacent line.\n\n${policyBlock}\n\nSecond adjacent line.`,
    );
    assert.notEqual(withPolicy, generated);

    const legacyDigest = managedAgentsDigest(generated);
    assert.ok(legacyDigest);
    const legacyRecord = parseAgentsGuidanceRecord(
      JSON.stringify({ version: 1, sha256: legacyDigest }),
      'project',
    );
    assert.notEqual(legacyRecord, 'invalid');
    if (legacyRecord === 'invalid') return;
    assert.equal(
      guidanceSectionsMatch(classifyAgentsFile(withPolicy), legacyRecord),
      true,
    );
    assert.notEqual(
      planGuidanceChange({
        operation: 'refresh',
        existing: withPolicy,
        incoming: generated,
        record: legacyRecord,
        scope: 'project',
      }).action,
      'conflict',
    );
    assert.equal(
      planGuidanceChange({
        operation: 'uninstall',
        existing: withPolicy,
        record: legacyRecord,
        scope: 'project',
      }).action,
      'remove',
    );

    const versionedRecord = parseAgentsGuidanceRecord(
      serializeAgentsGuidanceRecord(generated, 'project') ?? '',
      'project',
    );
    assert.notEqual(versionedRecord, 'invalid');
    if (versionedRecord === 'invalid') return;
    assert.equal(
      guidanceSectionsMatch(classifyAgentsFile(withPolicy), versionedRecord),
      true,
    );
  });

  it('requires the generated marker for versioned ownership', () => {
    const withoutGeneratedMarker = [
      '# oh-my-codex - Intelligent Multi-Agent Orchestration',
      '<!-- OMX:GUIDANCE:OPERATING:START -->',
      '<!-- OMX:GUIDANCE:OPERATING:END -->',
      '<!-- OMX:GUIDANCE:VERIFYSEQ:START -->',
      '<!-- OMX:GUIDANCE:VERIFYSEQ:END -->',
      OMX_MODELS_START_MARKER,
      OMX_MODELS_END_MARKER,
    ].join('\n');

    assert.equal(hasVersionedOmxAgentsOwnership(withoutGeneratedMarker), false);
    assert.equal(hasOmxAgentsContract(withoutGeneratedMarker), false);
  });

  it('does not accept a managed AGENTS block that lacks the generated contract marker', () => {
    const content = [
      '# Shared ownership AGENTS',
      '',
      OMX_MANAGED_AGENTS_START_MARKER,
      '# oh-my-codex - Intelligent Multi-Agent Orchestration',
      'AGENTS.md is the top-level operating contract for the workspace.',
      OMX_MANAGED_AGENTS_END_MARKER,
    ].join('\n');

    assert.equal(hasOmxAgentsContract(content), false);
  });

  it('extracts complete user-owned OMX policy blocks', () => {
    const content = [
      '# Local policy',
      OMX_USER_POLICY_START_MARKER,
      'Keep durable operator guidance.',
      OMX_USER_POLICY_END_MARKER,
      'after',
    ].join('\n');

    assert.deepEqual(extractUserOmxPolicyBlocks(content), [
      [
        OMX_USER_POLICY_START_MARKER,
        'Keep durable operator guidance.',
        OMX_USER_POLICY_END_MARKER,
      ].join('\n'),
    ]);
  });

  it('appends missing user-owned OMX policy blocks to regenerated content', () => {
    const existing = [
      '# Local policy',
      OMX_USER_POLICY_START_MARKER,
      'Keep durable operator guidance.',
      OMX_USER_POLICY_END_MARKER,
      '',
    ].join('\n');
    const regenerated = `${OMX_GENERATED_AGENTS_MARKER}\n# New defaults\n`;

    const result = preserveUserOmxPolicyBlocks(existing, regenerated);

    assert.match(result, /# New defaults\n\n<!-- USER:OMX:POLICY:START -->\nKeep durable operator guidance\.\n<!-- USER:OMX:POLICY:END -->\n$/);
  });

  it('preserves the placement of user-owned policy blocks when regenerated content changes', () => {
    const policyBlock = [
      OMX_USER_POLICY_START_MARKER,
      'Keep durable operator guidance.',
      OMX_USER_POLICY_END_MARKER,
    ].join('\n');
    const existing = [
      OMX_GENERATED_AGENTS_MARKER,
      '# Shared heading',
      '',
      policyBlock,
      '',
      'Old generated body',
      '',
      '## Tail section',
      '',
    ].join('\n');
    const regenerated = [
      OMX_GENERATED_AGENTS_MARKER,
      '# Shared heading',
      '',
      'New generated body',
      '',
      '## Tail section',
      '',
    ].join('\n');

    const result = preserveUserOmxPolicyBlocks(existing, regenerated);

    assert.equal(
      result,
      [
        OMX_GENERATED_AGENTS_MARKER,
        '# Shared heading',
        '',
        policyBlock,
        '',
        'New generated body',
        '',
        '## Tail section',
        '',
      ].join('\n'),
    );
  });

  it('does not duplicate a user-owned OMX policy block already present', () => {
    const policyBlock = [
      OMX_USER_POLICY_START_MARKER,
      'Keep durable operator guidance.',
      OMX_USER_POLICY_END_MARKER,
    ].join('\n');
    const existing = `# Local policy\n${policyBlock}\n`;
    const regenerated = `${OMX_GENERATED_AGENTS_MARKER}\n${policyBlock}\n`;

    assert.equal(preserveUserOmxPolicyBlocks(existing, regenerated), regenerated);
  });

  it('reports malformed user policy boundaries without quoting policy text', () => {
    for (const [boundaries, reason] of [
      [[OMX_USER_POLICY_START_MARKER], 'missing END'],
      [[OMX_USER_POLICY_END_MARKER], 'unexpected END'],
      [[OMX_USER_POLICY_END_MARKER, OMX_USER_POLICY_START_MARKER], 'unexpected END'],
      [[OMX_USER_POLICY_START_MARKER, OMX_USER_POLICY_START_MARKER, OMX_USER_POLICY_END_MARKER, OMX_USER_POLICY_END_MARKER], 'nested START'],
    ] as const) {
      const error = userPolicyDelimiterError(
        ['# Keep', ...boundaries, 'private-policy-text'].join('\n'),
      );
      assert.ok(error);
      assert.ok(error.includes(`Malformed USER:OMX:POLICY (${reason})`), error);
      assert.match(error, /Back up the file and pair each START with one END/);
      assert.doesNotMatch(error, /private-policy-text/);
    }
    assert.equal(userPolicyDelimiterError(`Keep\n${OMX_USER_POLICY_START_MARKER}\nrule\n${OMX_USER_POLICY_END_MARKER}\n`), undefined);
  });

  it('leaves a managed block unchanged when user policy boundaries are malformed', () => {
    const original = [
      '# Local policy',
      OMX_MANAGED_AGENTS_START_MARKER,
      OMX_GENERATED_AGENTS_MARKER,
      '# oh-my-codex - Intelligent Multi-Agent Orchestration',
      OMX_USER_POLICY_START_MARKER,
      'private-policy-text',
      OMX_MANAGED_AGENTS_END_MARKER,
    ].join('\n');

    assert.equal(
      upsertManagedAgentsBlock(original, `${OMX_GENERATED_AGENTS_MARKER}\n# Updated\n`),
      original,
    );
  });

  it('plans uninstall removal when the only owned section is a model table', () => {
    const content = [
      '# User guidance',
      '',
      OMX_MODELS_START_MARKER,
      '| Model | table |',
      OMX_MODELS_END_MARKER,
      '',
    ].join('\n');
    const serialized = serializeAgentsGuidanceRecord(content, 'project');
    assert.ok(serialized);
    const record = parseAgentsGuidanceRecord(serialized, 'project');
    assert.notEqual(record, 'invalid');
    if (record === 'invalid') return;

    const plan = planGuidanceChange({
      operation: 'uninstall',
      existing: content,
      record,
      scope: 'project',
    });
    assert.equal(plan.classification.modelRegionCount, 1);
    assert.equal(plan.action, 'remove');
  });

  it('excludes standalone user-owned OMX policy block separators from the managed digest', () => {
    const generated = [
      OMX_MANAGED_AGENTS_START_MARKER,
      '# Managed guidance',
      '',
      'First generated paragraph.',
      '',
      'Second generated paragraph.',
      OMX_MANAGED_AGENTS_END_MARKER,
      '',
    ].join('\n');
    const policyBlock = [
      OMX_USER_POLICY_START_MARKER,
      'Keep durable operator guidance.',
      OMX_USER_POLICY_END_MARKER,
    ].join('\n');
    const withPolicyBetween = generated.replace(
      'First generated paragraph.\n\nSecond generated paragraph.',
      `First generated paragraph.\n\n${policyBlock}\n\nSecond generated paragraph.`,
    );
    const edited = generated.replace(
      'First generated paragraph.',
      'Locally edited generated paragraph.',
    );

    assert.notEqual(withPolicyBetween, generated);
    assert.equal(
      managedAgentsDigest(withPolicyBetween),
      managedAgentsDigest(generated),
    );
    assert.notEqual(managedAgentsDigest(edited), managedAgentsDigest(generated));
  });

  it('ignores a standalone user policy block without a trailing blank line in the managed digest', () => {
    const generated = [
      OMX_MANAGED_AGENTS_START_MARKER,
      '# Managed guidance',
      '',
      'First generated paragraph.',
      '',
      'Second generated paragraph.',
      OMX_MANAGED_AGENTS_END_MARKER,
      '',
    ].join('\n');
    const policyBlock = [
      OMX_USER_POLICY_START_MARKER,
      'Keep durable operator guidance.',
      OMX_USER_POLICY_END_MARKER,
    ].join('\n');
    const withPolicyBetween = generated.replace(
      'First generated paragraph.\n\nSecond generated paragraph.',
      `First generated paragraph.\n\n${policyBlock}\nSecond generated paragraph.`,
    );

    assert.notEqual(withPolicyBetween, generated);
    assert.equal(
      managedAgentsDigest(withPolicyBetween),
      managedAgentsDigest(generated),
    );
  });

  it('ignores a standalone user policy block without a leading blank line in the managed digest', () => {
    const generated = [
      OMX_MANAGED_AGENTS_START_MARKER,
      '# Managed guidance',
      '',
      'First generated paragraph.',
      '',
      'Second generated paragraph.',
      OMX_MANAGED_AGENTS_END_MARKER,
      '',
    ].join('\n');
    const policyBlock = [
      OMX_USER_POLICY_START_MARKER,
      'Keep durable operator guidance.',
      OMX_USER_POLICY_END_MARKER,
    ].join('\n');
    const withPolicyBetween = generated.replace(
      'First generated paragraph.\n\nSecond generated paragraph.',
      `First generated paragraph.\n${policyBlock}\n\nSecond generated paragraph.`,
    );

    assert.notEqual(withPolicyBetween, generated);
    assert.equal(
      managedAgentsDigest(withPolicyBetween),
      managedAgentsDigest(generated),
    );
  });

  it('ignores blank-line padding around a standalone user policy block at the end of managed guidance', () => {
    const generated = [
      OMX_MANAGED_AGENTS_START_MARKER,
      '# Managed guidance',
      '',
      'First generated paragraph.',
      '',
      'Second generated paragraph.',
      OMX_MANAGED_AGENTS_END_MARKER,
      '',
    ].join('\n');
    const policyBlock = [
      OMX_USER_POLICY_START_MARKER,
      'Keep durable operator guidance.',
      OMX_USER_POLICY_END_MARKER,
    ].join('\n');
    const withPolicyBeforeEnd = generated.replace(
      `Second generated paragraph.\n${OMX_MANAGED_AGENTS_END_MARKER}`,
      `Second generated paragraph.\n\n${policyBlock}\n\n${OMX_MANAGED_AGENTS_END_MARKER}`,
    );

    assert.notEqual(withPolicyBeforeEnd, generated);
    assert.equal(
      managedAgentsDigest(withPolicyBeforeEnd),
      managedAgentsDigest(generated),
    );
  });

  it('ignores blank-line padding around a standalone user policy block at the start of managed guidance', () => {
    const generated = [
      OMX_MANAGED_AGENTS_START_MARKER,
      '# Managed guidance',
      '',
      'First generated paragraph.',
      '',
      'Second generated paragraph.',
      OMX_MANAGED_AGENTS_END_MARKER,
      '',
    ].join('\n');
    const policyBlock = [
      OMX_USER_POLICY_START_MARKER,
      'Keep durable operator guidance.',
      OMX_USER_POLICY_END_MARKER,
    ].join('\n');
    const withPolicyAfterStart = generated.replace(
      `${OMX_MANAGED_AGENTS_START_MARKER}\n# Managed guidance`,
      `${OMX_MANAGED_AGENTS_START_MARKER}\n\n${policyBlock}\n\n# Managed guidance`,
    );

    assert.notEqual(withPolicyAfterStart, generated);
    assert.equal(
      managedAgentsDigest(withPolicyAfterStart),
      managedAgentsDigest(generated),
    );
  });

  it('matches a managed baseline when a padded user policy block sits between adjacent generated lines', () => {
    const generated = [
      OMX_MANAGED_AGENTS_START_MARKER,
      '<section>',
      'Section body.',
      '<second>',
      'Second body.',
      OMX_MANAGED_AGENTS_END_MARKER,
      '',
    ].join('\n');
    const policyBlock = [
      OMX_USER_POLICY_START_MARKER,
      'Keep durable operator guidance.',
      OMX_USER_POLICY_END_MARKER,
    ].join('\n');
    const record = parseAgentsGuidanceRecord(
      serializeAgentsGuidanceRecord(generated, 'project') ?? '',
      'project',
    );
    assert.notEqual(record, 'invalid');
    if (record === 'invalid') return;

    const withPolicy = generated.replace(
      '<section>\nSection body.',
      `<section>\n\n${policyBlock}\n\nSection body.`,
    );
    assert.notEqual(withPolicy, generated);
    const plan = planGuidanceChange({
      operation: 'refresh',
      existing: withPolicy,
      incoming: generated,
      record,
      scope: 'project',
    });
    assert.notEqual(plan.action, 'conflict');

    const policyRecord = parseAgentsGuidanceRecord(
      serializeAgentsGuidanceRecord(withPolicy, 'project') ?? '',
      'project',
    );
    assert.notEqual(policyRecord, 'invalid');
    if (policyRecord === 'invalid') return;
    const movedPolicy = generated.replace(
      '<second>\nSecond body.',
      `<second>\n\n${policyBlock}\n\nSecond body.`,
    );
    assert.notEqual(movedPolicy, withPolicy);
    assert.equal(
      guidanceSectionsMatch(classifyAgentsFile(movedPolicy), policyRecord),
      true,
    );
  });

  it('ignores multiple blank lines around a standalone user policy block in the managed digest', () => {
    const generated = [
      OMX_MANAGED_AGENTS_START_MARKER,
      '# Managed guidance',
      '',
      'First generated paragraph.',
      '',
      'Second generated paragraph.',
      OMX_MANAGED_AGENTS_END_MARKER,
      '',
    ].join('\n');
    const policyBlock = [
      OMX_USER_POLICY_START_MARKER,
      'Keep durable operator guidance.',
      OMX_USER_POLICY_END_MARKER,
    ].join('\n');
    const variants = [
      generated.replace(
        `${OMX_MANAGED_AGENTS_START_MARKER}\n# Managed guidance`,
        `${OMX_MANAGED_AGENTS_START_MARKER}\n\n\n${policyBlock}\n\n\n# Managed guidance`,
      ),
      generated.replace(
        'First generated paragraph.\n\nSecond generated paragraph.',
        `First generated paragraph.\n\n\n${policyBlock}\n\n\nSecond generated paragraph.`,
      ),
      generated.replace(
        `Second generated paragraph.\n${OMX_MANAGED_AGENTS_END_MARKER}`,
        `Second generated paragraph.\n\n\n${policyBlock}\n\n\n${OMX_MANAGED_AGENTS_END_MARKER}`,
      ),
    ];
    for (const content of variants) {
      assert.notEqual(content, generated);
      assert.equal(
        managedAgentsDigest(content),
        managedAgentsDigest(generated),
      );
    }
  });

  it('ignores whitespace-only padding lines around a standalone user policy block in the managed digest', () => {
    const generated = [
      OMX_MANAGED_AGENTS_START_MARKER,
      '# Managed guidance',
      '',
      'First generated paragraph.',
      '',
      'Second generated paragraph.',
      OMX_MANAGED_AGENTS_END_MARKER,
      '',
    ].join('\n');
    const policyBlock = [
      OMX_USER_POLICY_START_MARKER,
      'Keep durable operator guidance.',
      OMX_USER_POLICY_END_MARKER,
    ].join('\n');
    const variants = [
      generated.replace(
        'First generated paragraph.\n\nSecond generated paragraph.',
        `First generated paragraph.\n \n${policyBlock}\n \nSecond generated paragraph.`,
      ),
      generated.replace(
        'First generated paragraph.\n\nSecond generated paragraph.',
        `First generated paragraph.\n\t\n${policyBlock}\n\t\nSecond generated paragraph.`,
      ),
      generated.replace(
        'First generated paragraph.\n\nSecond generated paragraph.',
        `First generated paragraph.\n\r\n${policyBlock}\r\n\r\nSecond generated paragraph.`,
      ),
    ];
    for (const content of variants) {
      assert.notEqual(content, generated);
      assert.equal(
        managedAgentsDigest(content),
        managedAgentsDigest(generated),
      );
    }
  });

  it('matches a managed baseline with six whitespace-padded policy blocks', () => {
    const generated = [
      OMX_MANAGED_AGENTS_START_MARKER,
      ...Array.from({ length: 6 }, (_, index) => [
        `Section ${index}`,
        `Body ${index}.`,
      ]).flat(),
      OMX_MANAGED_AGENTS_END_MARKER,
      '',
    ].join('\n');
    const record = parseAgentsGuidanceRecord(
      serializeAgentsGuidanceRecord(generated, 'project') ?? '',
      'project',
    );
    assert.notEqual(record, 'invalid');
    if (record === 'invalid') return;

    let withPolicies = generated;
    for (let index = 0; index < 6; index += 1) {
      const policyBlock = [
        OMX_USER_POLICY_START_MARKER,
        `Keep durable operator rule ${index}.`,
        OMX_USER_POLICY_END_MARKER,
      ].join('\n');
      const needle = `Section ${index}\nBody ${index}.`;
      assert.ok(withPolicies.includes(needle));
      withPolicies = withPolicies.replace(
        needle,
        `Section ${index}\n \n${policyBlock}\n \nBody ${index}.`,
      );
    }

    assert.notEqual(withPolicies, generated);
    assert.equal(
      guidanceSectionsMatch(classifyAgentsFile(withPolicies), record),
      true,
    );
  });

  it('ignores fenced marker examples when classifying managed boundaries and policy', () => {
    const fenced = [
      '```md',
      OMX_MANAGED_AGENTS_START_MARKER,
      OMX_USER_POLICY_START_MARKER,
      OMX_MODELS_START_MARKER,
      OMX_GENERATED_AGENTS_MARKER,
      '```',
    ].join('\n');
    const live = [
      OMX_MANAGED_AGENTS_START_MARKER,
      'OLD_GUIDANCE',
      OMX_MANAGED_AGENTS_END_MARKER,
    ].join('\n');
    const content = [fenced, '# Local notes', live].join('\n');

    assert.equal(managedAgentsDelimiterError(content), undefined);
    assert.equal(userPolicyDelimiterError(content), undefined);
    assert.equal(isOmxGeneratedAgentsMd(content), false);
    assert.equal(hasOmxAgentsContract(content), false);
    assert.deepEqual(extractUserOmxPolicyBlocks(content), []);
    assert.notEqual(managedAgentsDelimiterError(`${content}\n${OMX_MANAGED_AGENTS_START_MARKER}`), undefined);
    assert.notEqual(userPolicyDelimiterError(`${content}\n${OMX_USER_POLICY_END_MARKER}`), undefined);
  });

  it('updates the live managed block without targeting fenced marker examples', () => {
    const fenced = [
      '```md',
      OMX_MANAGED_AGENTS_START_MARKER,
      'EXAMPLE_ONLY',
      OMX_MANAGED_AGENTS_END_MARKER,
      '```',
    ].join('\n');
    const live = [
      OMX_MANAGED_AGENTS_START_MARKER,
      'OLD_GUIDANCE',
      OMX_MANAGED_AGENTS_END_MARKER,
    ].join('\n');
    const original = [fenced, '# Local notes', live].join('\n');

    assert.equal(
      upsertManagedAgentsBlock(original, 'NEW_GUIDANCE'),
      [fenced, '# Local notes', OMX_MANAGED_AGENTS_START_MARKER, 'NEW_GUIDANCE', OMX_MANAGED_AGENTS_END_MARKER].join('\n'),
    );
  });

  it('extracts only live user policy blocks and ignores fenced policy examples', () => {
    const livePolicy = [
      OMX_USER_POLICY_START_MARKER,
      'LIVE_POLICY',
      OMX_USER_POLICY_END_MARKER,
    ].join('\n');
    const content = [
      '```md',
      OMX_USER_POLICY_START_MARKER,
      'FENCED_EXAMPLE',
      OMX_USER_POLICY_END_MARKER,
      '```',
      livePolicy,
    ].join('\n');

    assert.deepEqual(extractUserOmxPolicyBlocks(content), [livePolicy]);
  });

  it('ignores indented code marker examples when classifying and updating managed blocks', () => {
    const indentedExample = [
      `    ${OMX_MANAGED_AGENTS_START_MARKER}`,
      `    ${OMX_USER_POLICY_START_MARKER}`,
      '    EXAMPLE_ONLY',
      `    ${OMX_USER_POLICY_END_MARKER}`,
      `    ${OMX_MANAGED_AGENTS_END_MARKER}`,
      `    ${OMX_GENERATED_AGENTS_MARKER}`,
    ].join('\n');
    const live = [
      OMX_MANAGED_AGENTS_START_MARKER,
      'OLD_GUIDANCE',
      OMX_MANAGED_AGENTS_END_MARKER,
    ].join('\n');
    const content = [indentedExample, '# Local notes', live].join('\n');

    assert.equal(managedAgentsDelimiterError(content), undefined);
    assert.equal(isOmxGeneratedAgentsMd(content), false);
    assert.deepEqual(extractUserOmxPolicyBlocks(content), []);
    const classification = classifyAgentsFile(content);
    assert.equal(classification.ownership, 'omx-managed-block');
    assert.equal(classification.managedRegionCount, 1);
    assert.deepEqual(classification.issues, []);
    assert.equal(
      upsertManagedAgentsBlock(content, 'NEW_GUIDANCE'),
      [indentedExample, '# Local notes', OMX_MANAGED_AGENTS_START_MARKER, 'NEW_GUIDANCE', OMX_MANAGED_AGENTS_END_MARKER].join('\n'),
    );
  });

  it('ignores inline code marker examples when classifying, hashing and updating managed blocks', () => {
    const inlineExamples = [
      `Literal markers: \`${OMX_MANAGED_AGENTS_START_MARKER}\` and \`${OMX_MANAGED_AGENTS_END_MARKER}\`.`,
      `Policy example: \`${OMX_USER_POLICY_START_MARKER}\` ... \`${OMX_USER_POLICY_END_MARKER}\`.`,
    ].join('\n');
    const managed = (example: string) => [
      '# User wrapper',
      inlineExamples,
      OMX_MANAGED_AGENTS_START_MARKER,
      '# Managed guidance',
      example,
      OMX_MANAGED_AGENTS_END_MARKER,
    ].join('\n');
    const pristine = managed('ORIGINAL_EXAMPLE');
    const edited = managed('EDITED_EXAMPLE');

    const classification = classifyAgentsFile(pristine);
    assert.equal(classification.ownership, 'omx-managed-block');
    assert.equal(classification.managedRegionCount, 1);
    assert.equal(classification.delimiterError, undefined);
    assert.deepEqual(classification.issues, []);
    assert.deepEqual(classification.policyBlocks, []);
    assert.equal(managedAgentsDelimiterError(pristine), undefined);
    assert.equal(userPolicyDelimiterError(pristine), undefined);
    assert.notEqual(managedAgentsDigest(pristine), managedAgentsDigest(edited));

    const record = parseAgentsGuidanceRecord(
      serializeAgentsGuidanceRecord(pristine, 'project') ?? '',
    );
    assert.notEqual(record, 'invalid');
    if (record === 'invalid') return;
    assert.equal(guidanceSectionsMatch(classifyAgentsFile(edited), record), false);
    const plan = planGuidanceChange({
      operation: 'refresh',
      existing: edited,
      record,
      scope: 'project',
    });
    assert.equal(plan.action, 'conflict');
    assert.equal(plan.reason, 'record-mismatch');

    assert.equal(
      upsertManagedAgentsBlock(pristine, 'NEW_GUIDANCE'),
      [
        '# User wrapper',
        inlineExamples,
        OMX_MANAGED_AGENTS_START_MARKER,
        'NEW_GUIDANCE',
        OMX_MANAGED_AGENTS_END_MARKER,
      ].join('\n'),
    );
  });

  it('hashes fenced and indented user policy marker examples as managed content', () => {
    const examples = [
      '```md',
      OMX_USER_POLICY_START_MARKER,
      'FENCED_EXAMPLE',
      OMX_USER_POLICY_END_MARKER,
      '```',
      `    ${OMX_USER_POLICY_START_MARKER}`,
      '    INDENTED_EXAMPLE',
      `    ${OMX_USER_POLICY_END_MARKER}`,
    ].join('\n');
    const managed = (example: string) => [
      OMX_MANAGED_AGENTS_START_MARKER,
      '# Managed guidance',
      example,
      OMX_MANAGED_AGENTS_END_MARKER,
    ].join('\n');
    const pristine = managed(examples);
    const edited = managed(examples
      .replace('FENCED_EXAMPLE', 'FENCED_EDIT')
      .replace('INDENTED_EXAMPLE', 'INDENTED_EDIT'));

    assert.equal(classifyAgentsFile(pristine).policyBlocks.length, 0);
    assert.equal(classifyAgentsFile(edited).policyBlocks.length, 0);
    assert.notEqual(managedAgentsDigest(pristine), managedAgentsDigest(edited));

    const record = parseAgentsGuidanceRecord(
      serializeAgentsGuidanceRecord(pristine, 'project') ?? '',
    );
    assert.notEqual(record, 'invalid');
    if (record === 'invalid') return;
    assert.equal(guidanceSectionsMatch(classifyAgentsFile(edited), record), false);
    const plan = planGuidanceChange({
      operation: 'refresh',
      existing: edited,
      record,
      scope: 'project',
    });
    assert.equal(plan.action, 'conflict');
    assert.equal(plan.reason, 'record-mismatch');
  });

  it('removes only detached model tables and preserves surrounding CRLF guidance', () => {
    const detached = [
      '# Personal rules',
      '',
      OMX_MODELS_START_MARKER,
      '| Role | Tier | Model | Reasoning Effort | Use Case |',
      OMX_MODELS_END_MARKER,
      '',
      'Footer rule.',
      '',
    ].join('\r\n');
    assert.equal(
      removeDetachedModelTableSections(detached),
      ['# Personal rules', '', 'Footer rule.', ''].join('\r\n'),
    );

    const nested = [
      OMX_MANAGED_AGENTS_START_MARKER,
      OMX_MODELS_START_MARKER,
      '| Role | Tier | Model | Reasoning Effort | Use Case |',
      OMX_MODELS_END_MARKER,
      OMX_MANAGED_AGENTS_END_MARKER,
      '',
    ].join('\n');
    assert.equal(removeDetachedModelTableSections(nested), nested);

    const ambiguous = `${detached}\n${detached}`;
    assert.equal(removeDetachedModelTableSections(ambiguous), ambiguous);
  });

  it('classifies multiple complete managed regions as valid only when the channel allows them', () => {
    const content = [
      OMX_MANAGED_AGENTS_START_MARKER,
      'FIRST_GUIDANCE',
      OMX_MANAGED_AGENTS_END_MARKER,
      OMX_MANAGED_AGENTS_START_MARKER,
      'SECOND_GUIDANCE',
      OMX_MANAGED_AGENTS_END_MARKER,
    ].join('\n');

    const singleRegion = classifyAgentsFile(content);
    assert.equal(singleRegion.ownership, 'malformed');
    assert.ok(singleRegion.delimiterError);
    assert.ok(singleRegion.issues.some((issue) => issue.code === 'ambiguous-agents'));

    const workerChannel = classifyAgentsFile(content, { allowMultipleManagedRegions: true });
    assert.equal(workerChannel.ownership, 'omx-managed-block');
    assert.equal(workerChannel.delimiterError, undefined);
    assert.deepEqual(workerChannel.issues, []);
    assert.equal(workerChannel.managedRegionCount, 2);
  });

  it('projects an external user policy section and detects projected-copy edits', () => {
    const managed = [
      '# Shared AGENTS',
      OMX_MANAGED_AGENTS_START_MARKER,
      OMX_GENERATED_AGENTS_MARKER,
      '# oh-my-codex - Intelligent Multi-Agent Orchestration',
      OMX_MANAGED_AGENTS_END_MARKER,
    ].join('\n')

    const projected = upsertExternalPolicyProjection(managed, 'Rule alpha\n')
    assert.match(projected, new RegExp(OMX_USER_POLICY_PROJECTION_START_MARKER))
    assert.match(projected, new RegExp(OMX_USER_POLICY_PROJECTION_END_MARKER))
    assert.match(projected, /Rule alpha/)

    const classification = classifyAgentsFile(projected)
    assert.equal(classification.delimiterError, undefined)
    assert.deepEqual(classification.sections.map((section) => section.id), [
      'managed-agents',
      'external-policy-projection',
    ])
    const serialized = serializeAgentsGuidanceRecord(projected, 'user')
    assert.ok(serialized)
    const record = parseAgentsGuidanceRecord(serialized, 'user')
    assert.notEqual(record, 'invalid')
    if (record === 'invalid') return
    assert.ok(guidanceSectionsMatch(classification, record))

    const updated = upsertExternalPolicyProjection(projected, 'Rule beta\n')
    assert.doesNotMatch(updated, /Rule alpha/)
    assert.match(updated, /Rule beta/)
    const updatedClassification = classifyAgentsFile(updated)
    assert.equal(
      updatedClassification.sections.find((s) => s.id === 'managed-agents')?.sha256,
      classification.sections.find((s) => s.id === 'managed-agents')?.sha256,
    )
    assert.equal(guidanceSectionsMatch(updatedClassification, record), false)

    const editedCopy = projected.replace('Rule alpha', 'Local projected edit')
    const editedPlan = planGuidanceChange({
      operation: 'refresh',
      existing: editedCopy,
      record,
      scope: 'user',
    })
    assert.equal(editedPlan.action, 'conflict')
    assert.equal(editedPlan.reason, 'record-mismatch')

    const unverifiedRefresh = planGuidanceChange({
      operation: 'refresh',
      existing: editedCopy,
      record: 'missing',
      scope: 'user',
      externalPolicyProjectionVerified: false,
    })
    assert.equal(unverifiedRefresh.action, 'conflict')
    assert.equal(unverifiedRefresh.reason, 'unverified-projection')

    const verifiedRefresh = planGuidanceChange({
      operation: 'refresh',
      existing: projected,
      record: 'missing',
      scope: 'user',
      externalPolicyProjectionVerified: true,
    })
    assert.equal(verifiedRefresh.action, 'write')
    assert.equal(verifiedRefresh.reason, 'refresh')

    const unverifiedUninstall = planGuidanceChange({
      operation: 'uninstall',
      existing: projected,
      record: 'missing',
      scope: 'user',
    })
    assert.equal(unverifiedUninstall.action, 'skip')
    assert.equal(unverifiedUninstall.reason, 'unverified-projection')

    const unverifiedLegacyUninstall = planGuidanceChange({
      operation: 'uninstall',
      existing: projected,
      record: 'missing',
      scope: 'user',
      externalPolicyProjectionVerified: true,
    })
    assert.equal(unverifiedLegacyUninstall.action, 'skip')
    assert.equal(unverifiedLegacyUninstall.reason, 'unverified-legacy')

    const verifiedUninstall = planGuidanceChange({
      operation: 'uninstall',
      existing: projected,
      record: 'missing',
      scope: 'user',
      externalPolicyProjectionVerified: true,
      legacyPristine: true,
    })
    assert.equal(verifiedUninstall.action, 'remove')
  })

  it('preserves CRLF user text when adding and refreshing the external policy projection', () => {
    const original = '# Personal wrapper\r\n\r\nKeep trailing spaces.  \r\n';
    const projected = upsertExternalPolicyProjection(original, 'Rule alpha\n');
    assert.ok(projected.startsWith(original));
    assert.equal(/(^|[^\r])\n/.test(projected), false);
    assert.match(projected, /Rule alpha/);

    const refreshed = upsertExternalPolicyProjection(projected, 'Rule beta\n');
    assert.ok(refreshed.startsWith(original));
    assert.equal(/(^|[^\r])\n/.test(refreshed), false);
    assert.match(refreshed, /Rule beta/);
    assert.doesNotMatch(refreshed, /Rule alpha/);
  });

  it('normalizes multi-line external policy source line endings to the target AGENTS.md file', () => {
    const crlfTarget = '# Personal wrapper\r\n\r\nKeep trailing spaces.  \r\n';
    const projectedCrlf = upsertExternalPolicyProjection(crlfTarget, 'Rule alpha\nRule beta\n');
    assert.ok(projectedCrlf.startsWith(crlfTarget));
    assert.equal(/(^|[^\r])\n/.test(projectedCrlf), false);
    assert.match(projectedCrlf, /Rule alpha\r\nRule beta/);

    const lfTarget = '# Personal wrapper\n\nKeep trailing spaces.  \n';
    const projectedLf = upsertExternalPolicyProjection(lfTarget, 'Rule alpha\r\nRule beta\r\n');
    assert.ok(projectedLf.startsWith(lfTarget));
    assert.equal(projectedLf.includes('\r'), false);
    assert.match(projectedLf, /Rule alpha\nRule beta/);
  });

  it('preserves CRLF delimiters when updating an existing managed block', () => {
    const original = [
      '# Wrapper',
      OMX_MANAGED_AGENTS_START_MARKER,
      'OLD_GUIDANCE',
      OMX_MANAGED_AGENTS_END_MARKER,
      '',
    ].join('\r\n');
    const updated = upsertManagedAgentsBlock(original, 'NEW_GUIDANCE\n');
    assert.equal(
      updated,
      [
        '# Wrapper',
        OMX_MANAGED_AGENTS_START_MARKER,
        'NEW_GUIDANCE',
        OMX_MANAGED_AGENTS_END_MARKER,
        '',
      ].join('\r\n'),
    );
  });

  it('ignores inline user policy position when verifying legacy generated baselines', () => {
    const generated = [
      OMX_GENERATED_AGENTS_MARKER,
      '',
      '# oh-my-codex - Intelligent Multi-Agent Orchestration',
      'AGENTS.md is the top-level operating contract for the workspace.',
      '',
    ].join('\n');
    const policy = [
      OMX_USER_POLICY_START_MARKER,
      'Keep this personal rule.',
      OMX_USER_POLICY_END_MARKER,
    ].join('\n');
    const legacyWithPolicyAtTop = generated.replace(
      '# oh-my-codex - Intelligent Multi-Agent Orchestration',
      `${policy}\n\n# oh-my-codex - Intelligent Multi-Agent Orchestration`,
    );
    assert.equal(
      managedAgentsDigest(legacyWithPolicyAtTop),
      managedAgentsDigest(generated),
    );
    const incoming = upsertManagedAgentsBlock(legacyWithPolicyAtTop, generated);

    assert.equal(legacyWithPolicyAtTop, incoming);
    const plan = planGuidanceChange({
      operation: 'refresh',
      existing: legacyWithPolicyAtTop,
      incoming,
      record: 'missing',
      scope: 'project',
    });
    assert.equal(plan.action, 'unchanged');
    assert.equal(plan.reason, 'content-current');
  })

  it('normalizes legacy model cells without shifting managed-region offsets', () => {
    const managed = (model: string, footer: string) => [
      '# Wrapper',
      OMX_MANAGED_AGENTS_START_MARKER,
      OMX_GENERATED_AGENTS_MARKER,
      '# oh-my-codex - Intelligent Multi-Agent Orchestration',
      'AGENTS.md is the top-level operating contract for the workspace.',
      OMX_MODELS_START_MARKER,
      '| Role | Tier | Model | Reasoning Effort | Use Case |',
      '| --- | --- | --- | --- | --- |',
      `| planner | frontier | ${model} | medium | Task sequencing |`,
      `| architect | frontier | ${model} | xhigh | System design |`,
      OMX_MODELS_END_MARKER,
      'Managed prose.',
      OMX_MANAGED_AGENTS_END_MARKER,
      footer,
    ].join('\n');
    const existing = managed('old', 'footer text');
    const incoming = managed('custom-longer-model-name', 'footer text');

    const refresh = planGuidanceChange({
      operation: 'refresh',
      existing,
      incoming,
      record: 'missing',
      scope: 'project',
    });
    assert.equal(refresh.action, 'write');
    assert.equal(refresh.reason, 'refresh');

    const edited = existing.replace('Managed prose.', 'Local managed edit.');
    const conflict = planGuidanceChange({
      operation: 'refresh',
      existing: edited,
      incoming,
      record: 'missing',
      scope: 'project',
    });
    assert.equal(conflict.action, 'conflict');
    assert.equal(conflict.reason, 'unverified-legacy');
  });

  it('classifies ownership and records per-section digests with versioned metadata', () => {
    const managed = [
      '# Shared AGENTS',
      OMX_MANAGED_AGENTS_START_MARKER,
      OMX_GENERATED_AGENTS_MARKER,
      '# oh-my-codex - Intelligent Multi-Agent Orchestration',
      OMX_MANAGED_AGENTS_END_MARKER,
      OMX_MODELS_START_MARKER,
      '| Model | table |',
      OMX_MODELS_END_MARKER,
    ].join('\n')

    const classification = classifyAgentsFile(managed)
    assert.equal(classification.ownership, 'omx-managed-block')
    assert.deepEqual(classification.sections.map((section) => section.id), [
      'managed-agents',
      'model-table',
    ])
    assert.equal(classification.delimiterError, undefined)

    const serialized = serializeAgentsGuidanceRecord(managed, 'project')
    assert.ok(serialized)
    const parsed = JSON.parse(serialized) as Record<string, unknown>
    assert.equal(parsed.schemaVersion, AGENTS_GUIDANCE_RECORD_SCHEMA_VERSION)
    assert.equal(parsed.generatorVersion, AGENTS_GUIDANCE_GENERATOR_VERSION)
    assert.equal(parsed.scope, 'project')
    const record = parseAgentsGuidanceRecord(serialized)
    assert.notEqual(record, 'invalid')
    if (record === 'invalid') return
    assert.equal(record.managedSections.length, 2)
    assert.ok(guidanceSectionsMatch(classification, record))

    const edited = managed.replace('| Model | table |', '| Model | local edit |')
    const editedClassification = classifyAgentsFile(edited)
    assert.equal(guidanceSectionsMatch(editedClassification, record), false)
    const refreshPlan = planGuidanceChange({
      operation: 'refresh',
      existing: edited,
      record,
      scope: 'project',
    })
    assert.equal(refreshPlan.action, 'conflict')
    assert.equal(refreshPlan.reason, 'record-mismatch')

    const uninstallPlan = planGuidanceChange({
      operation: 'uninstall',
      existing: edited,
      record,
      scope: 'project',
    })
    assert.equal(uninstallPlan.action, 'skip')
    assert.equal(uninstallPlan.reason, 'record-mismatch')

    const generatedFile = addGeneratedAgentsMarker(
      '# oh-my-codex - Intelligent Multi-Agent Orchestration\n',
    )
    const generatedRecord = parseAgentsGuidanceRecord(
      serializeAgentsGuidanceRecord(generatedFile, 'project') ?? '',
    )
    assert.notEqual(generatedRecord, 'invalid')
    if (generatedRecord !== 'invalid') {
      const wrapped = upsertManagedAgentsBlock('# Wrapper\n', generatedFile)
      assert.equal(
        guidanceSectionsMatch(classifyAgentsFile(wrapped), generatedRecord),
        true,
      )
    }

    const cleanUninstall = planGuidanceChange({
      operation: 'uninstall',
      existing: managed,
      record,
      scope: 'project',
    })
    assert.equal(cleanUninstall.action, 'remove')

    const wrongScope = parseAgentsGuidanceRecord(
      JSON.stringify({ ...parsed, scope: 'user' }),
    )
    assert.notEqual(wrongScope, 'invalid')
    if (wrongScope !== 'invalid') {
      const scopedPlan = planGuidanceChange({
        operation: 'uninstall',
        existing: managed,
        record: wrongScope,
        scope: 'project',
      })
      assert.equal(scopedPlan.action, 'skip')
      assert.equal(scopedPlan.reason, 'scope-mismatch')
    }

    const unknownVersion = parseAgentsGuidanceRecord(
      JSON.stringify({ ...parsed, schemaVersion: 2 }),
    )
    assert.equal(unknownVersion, 'invalid')
    assert.equal(serializeAgentsGuidanceRecord('# plain user guidance\n', 'user'), undefined)

    const malformed = planGuidanceChange({
      operation: 'refresh',
      existing: `${OMX_MANAGED_AGENTS_START_MARKER}\nmissing end`,
      record: 'missing',
      scope: 'project',
    })
    assert.equal(malformed.action, 'skip')
    assert.equal(malformed.reason, 'malformed')
    assert.equal(classifyAgentsFile(`${OMX_MANAGED_AGENTS_START_MARKER}\nmissing end`).ownership, 'malformed')

    const ambiguous = planGuidanceChange({
      operation: 'refresh',
      existing: `${OMX_MODELS_START_MARKER}\na\n${OMX_MODELS_END_MARKER}\n${OMX_MODELS_START_MARKER}\nb\n${OMX_MODELS_END_MARKER}\n`,
      record: 'missing',
      scope: 'project',
    })
    assert.equal(ambiguous.action, 'skip')
    assert.equal(ambiguous.reason, 'ambiguous')
  })

  it('detects whitespace-only local edits inside a managed section record', () => {
    const managed = [
      OMX_MANAGED_AGENTS_START_MARKER,
      OMX_GENERATED_AGENTS_MARKER,
      '# oh-my-codex - Intelligent Multi-Agent Orchestration',
      OMX_MANAGED_AGENTS_END_MARKER,
    ].join('\n')
    const record = parseAgentsGuidanceRecord(
      serializeAgentsGuidanceRecord(managed, 'project') ?? '',
      'project',
    )
    assert.notEqual(record, 'invalid')
    if (record === 'invalid') return

    const edited = managed.replace(
      '# oh-my-codex - Intelligent Multi-Agent Orchestration\n',
      '# oh-my-codex - Intelligent Multi-Agent Orchestration  \n',
    )
    assert.notEqual(edited, managed)
    assert.equal(guidanceSectionsMatch(classifyAgentsFile(edited), record), false)
    const refresh = planGuidanceChange({
      operation: 'refresh',
      existing: edited,
      record,
      scope: 'project',
    })
    assert.equal(refresh.action, 'conflict')
    assert.equal(refresh.reason, 'record-mismatch')
    const uninstall = planGuidanceChange({
      operation: 'uninstall',
      existing: edited,
      record,
      scope: 'project',
    })
    assert.equal(uninstall.action, 'skip')
    assert.equal(uninstall.reason, 'record-mismatch')
  })

  it('conflicts on local edits in a model-table-only AGENTS.md without a baseline', () => {
    const modelOnly = (heading: string, model: string) => [
      '# Team Instructions',
      '',
      OMX_MODELS_START_MARKER,
      heading,
      '',
      '| Role | Tier | Model | Reasoning Effort | Use Case |',
      '| --- | --- | --- | --- | --- |',
      `| leader | frontier | ${model} | high | Coordinator |`,
      OMX_MODELS_END_MARKER,
    ].join('\n')
    const existing = modelOnly('## Model Capability Table', 'old-model')
    const refreshed = modelOnly('## Model Capability Table', 'new-model')

    const refresh = planGuidanceChange({
      operation: 'refresh',
      existing,
      incoming: refreshed,
      record: 'missing',
      scope: 'project',
    })
    assert.equal(refresh.action, 'write')
    assert.equal(refresh.reason, 'refresh')

    const conflict = planGuidanceChange({
      operation: 'refresh',
      existing: modelOnly('## Locally edited heading', 'old-model'),
      incoming: refreshed,
      record: 'missing',
      scope: 'project',
    })
    assert.equal(conflict.action, 'conflict')
    assert.equal(conflict.reason, 'unverified-legacy')

    const legacy = [
      '# Team Instructions',
      '',
      OMX_MODELS_START_MARKER,
      '## Model Capability Table',
      '',
      '| Role | Model | Reasoning Effort | Use Case |',
      '| --- | --- | --- | --- |',
      '| leader | `old-model` | high | stale |',
      OMX_MODELS_END_MARKER,
    ].join('\n')
    const migrated = planGuidanceChange({
      operation: 'refresh',
      existing: legacy,
      incoming: refreshed,
      record: 'missing',
      scope: 'project',
    })
    assert.equal(migrated.action, 'write')
    assert.equal(migrated.reason, 'refresh')

    const editedLegacyHeader = legacy.replace(
      '| Role | Model | Reasoning Effort | Use Case |',
      '| Role | Model | Locally edited column | Use Case |',
    )
    const headerConflict = planGuidanceChange({
      operation: 'refresh',
      existing: editedLegacyHeader,
      incoming: refreshed,
      record: 'missing',
      scope: 'project',
    })
    assert.equal(headerConflict.action, 'conflict')
    assert.equal(headerConflict.reason, 'unverified-legacy')

    const headingConflict = planGuidanceChange({
      operation: 'refresh',
      existing: legacy.replace('## Model Capability Table', '## Locally edited heading'),
      incoming: refreshed,
      record: 'missing',
      scope: 'project',
    })
    assert.equal(headingConflict.action, 'conflict')
    assert.equal(headingConflict.reason, 'unverified-legacy')

    const roleConflict = planGuidanceChange({
      operation: 'refresh',
      existing: legacy.replace('| leader |', '| locally added role |'),
      incoming: refreshed,
      record: 'missing',
      scope: 'project',
    })
    assert.equal(roleConflict.action, 'conflict')
    assert.equal(roleConflict.reason, 'unverified-legacy')

    const legacyWithOldProviderNote = legacy.replace(
      '## Model Capability Table',
      '## Model Capability Table\n\nAuto-generated by `omx setup` from the current `config.toml` plus OMX model overrides.',
    )
    const oldProviderNoteMigration = planGuidanceChange({
      operation: 'refresh',
      existing: legacyWithOldProviderNote,
      incoming: refreshed,
      record: 'missing',
      scope: 'project',
    })
    assert.equal(oldProviderNoteMigration.action, 'write')
    assert.equal(oldProviderNoteMigration.reason, 'refresh')
  })

  it('refreshes a wrapper with a single-column placeholder model table without a baseline', () => {
    const existing = [
      '# User wrapper',
      '',
      OMX_MODELS_START_MARKER,
      '| Old model table |',
      OMX_MODELS_END_MARKER,
      '',
      OMX_USER_POLICY_PROJECTION_START_MARKER,
      'Rule from external source.',
      OMX_USER_POLICY_PROJECTION_END_MARKER,
      '',
      'Keep this footer.',
      '',
    ].join('\n')
    const incoming = [
      '# User wrapper',
      '',
      OMX_MODELS_START_MARKER,
      '## Model Capability Table',
      '',
      '| Role | Tier | Model | Reasoning Effort | Use Case |',
      '| --- | --- | --- | --- | --- |',
      '| leader | frontier | `gpt-5` | high | Coordinator |',
      OMX_MODELS_END_MARKER,
      '',
      'Keep this footer.',
      '',
    ].join('\n')
    const plan = planGuidanceChange({
      operation: 'refresh',
      existing,
      incoming,
      record: 'missing',
      scope: 'user',
    })
    assert.equal(plan.action, 'write')
    assert.equal(plan.reason, 'refresh')
  })

  it('recognizes pristine legacy guidance with a blank-padded policy block on an adjacent line boundary', () => {
    const generated = [
      OMX_MANAGED_AGENTS_START_MARKER,
      '<guidance_schema_contract>',
      'Canonical guidance schema here.',
      OMX_MANAGED_AGENTS_END_MARKER,
      '',
    ].join('\n');
    const policy = [
      OMX_USER_POLICY_START_MARKER,
      'Keep durable operator rule.',
      OMX_USER_POLICY_END_MARKER,
    ].join('\n');
    const padded = generated.replace(
      'Canonical guidance schema here.',
      `\n${policy}\n\nCanonical guidance schema here.`,
    );
    assert.notEqual(padded, generated);
    assert.equal(
      isKnownPristineLegacyAgentsGuidance(padded, [generated]),
      true,
    );

    const plan = planGuidanceChange({
      operation: 'refresh',
      existing: padded,
      incoming: generated,
      record: 'missing',
      scope: 'project',
    });
    assert.equal(plan.action, 'write');
    assert.equal(plan.reason, 'refresh');
  })

  it('treats config-derived provider prose in a model table as generated metadata', () => {
    const table = (providerNote: string) => [
      OMX_GENERATED_AGENTS_MARKER,
      OMX_MODELS_START_MARKER,
      '## Model Capability Table',
      '',
      providerNote,
      '',
      '| Role | Tier | Model | Reasoning Effort | Use Case |',
      '| --- | --- | --- | --- | --- |',
      '| planner | frontier | `gpt-a` | medium | Task sequencing |',
      OMX_MODELS_END_MARKER,
    ].join('\n')
    const builtin = table(
      'Auto-generated by `omx setup` from the current `config.toml` plus OMX model overrides. Precedence per role: `.omx-config.json` `agentModels[role]` > tier env var (`OMX_DEFAULT_FRONTIER_MODEL`, `OMX_DEFAULT_STANDARD_MODEL` or `OMX_DEFAULT_SPARK_MODEL`) > built-in tier default. The `config.toml` root model is the leader (main session) model only and does not affect agent tiers.',
    )
    const custom = table(
      'Auto-generated by `omx setup`. Native roles inherit the custom provider’s effective model unless pinned by `.omx-config.json` `agentModels[role]`. Tiers describe roles, not model selection.',
    )

    assert.equal(modelTableSectionsMatch(builtin, custom), true)
    assert.equal(
      modelTableSectionsMatch(builtin, custom.replace('Tiers describe roles', 'Tiers describe edited roles')),
      false,
    )
    const plan = planGuidanceChange({
      operation: 'refresh',
      existing: builtin,
      incoming: custom,
      record: 'missing',
      scope: 'project',
    })
    assert.equal(plan.action, 'write')
    assert.equal(plan.reason, 'refresh')
  })

  it('reports legacy refresh conflicts when a recordless file is not pristine', () => {
    const generated = [
      OMX_GENERATED_AGENTS_MARKER,
      OMX_AGENTS_CONTRACT_HEADING,
      'AGENTS.md is the top-level operating contract for the workspace.',
    ].join('\n')
    const conflict = planGuidanceChange({
      operation: 'refresh',
      existing: generated,
      record: 'missing',
      scope: 'project',
      legacyPristine: false,
    })
    assert.equal(conflict.action, 'conflict')
    assert.equal(conflict.reason, 'unverified-legacy')
    const pristine = planGuidanceChange({
      operation: 'refresh',
      existing: generated,
      record: 'missing',
      scope: 'project',
      legacyPristine: true,
    })
    assert.equal(pristine.action, 'write')
    assert.equal(pristine.reason, 'refresh')

    const incoming = `${generated}\n<!-- upstream refresh -->\n`
    const unverifiedIncoming = planGuidanceChange({
      operation: 'refresh',
      existing: generated,
      incoming,
      record: 'missing',
      scope: 'project',
    })
    assert.equal(unverifiedIncoming.action, 'conflict')
    assert.equal(unverifiedIncoming.reason, 'unverified-legacy')
    const pristineIncoming = planGuidanceChange({
      operation: 'refresh',
      existing: generated,
      incoming,
      record: 'missing',
      scope: 'project',
      legacyPristine: true,
    })
    assert.equal(pristineIncoming.action, 'write')
    assert.equal(pristineIncoming.reason, 'refresh')
  })
});
