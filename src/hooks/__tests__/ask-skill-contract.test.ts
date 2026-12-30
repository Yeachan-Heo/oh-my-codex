import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { ASK_USAGE, parseAskArgs } from '../../cli/ask.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '../../..');
const askSkill = readFileSync(join(root, 'skills/ask/SKILL.md'), 'utf-8');
const pluginAskSkill = readFileSync(join(root, 'plugins/oh-my-codex/skills/ask/SKILL.md'), 'utf-8');
const skillsDocs = readFileSync(join(root, 'docs/skills.html'), 'utf-8');

describe('ask skill contract', () => {
  it('lists claude, gemini, and throng with their CLI invocations', () => {
    assert.match(askSkill, /description: Ask a local external advisor CLI \(Claude, Gemini, or Throng\)/);
    for (const provider of ['claude', 'gemini', 'throng']) {
      assert.ok(
        askSkill.includes(`$ask ${provider} <question or task>`),
        `missing $ask usage for ${provider}`,
      );
      assert.ok(
        askSkill.includes(`omx ask ${provider} "<question or task>"`),
        `missing omx ask usage for ${provider}`,
      );
      assert.ok(
        askSkill.includes(`omx ask ${provider} "{{ARGUMENTS}}"`),
        `missing local CLI command for ${provider}`,
      );
    }
    assert.ok(askSkill.includes('omx ask throng --via-mise "<question or task>"'));
    assert.ok(askSkill.includes('omx ask throng --via-mise "{{ARGUMENTS}}"'));
    assert.match(ASK_USAGE, /omx ask throng --via-mise "<prompt>"/);
    assert.deepEqual(parseAskArgs(['throng', '--via-mise', 'review', 'this']), {
      provider: 'throng',
      prompt: 'review this',
      viaMise: true,
    });
  });

  it('documents the provider-prefixed artifact path written by the advisor', () => {
    assert.ok(askSkill.includes('.omx/artifacts/<provider>-<slug>-<timestamp>.md'));
    assert.doesNotMatch(askSkill, /ask-<backend>/);
  });

  it('keeps the plugin mirror byte-identical and public skill docs aligned', () => {
    assert.equal(pluginAskSkill, askSkill);
    assert.ok(
      skillsDocs.includes('Ask a local external advisor CLI (Claude, Gemini, or Throng) and capture a reusable artifact'),
    );
  });
});
