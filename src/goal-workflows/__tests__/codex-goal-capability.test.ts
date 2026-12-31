import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { realpathSync } from 'node:fs';
import {
  buildCodexGoalToolCapabilityErrorMessage,
  buildCodexGoalToolCapabilityFromCatalog,
  CODEX_GOAL_TOOL_CATALOG_FILE,
  canonicalizeCodexGoalToolName,
  persistCodexGoalToolCatalogFromPayload,
  readAvailableToolNamesFromPayload,
  resolveCodexGoalToolCapability,
} from '../codex-goal-capability.js';
import { dispatchCodexNativeHook } from '../../scripts/codex-native-hook.js';
import { getBaseStateDir } from '../../mcp/state-paths.js';

async function withTempRepo<T>(run: (cwd: string) => Promise<T>): Promise<T> {
  const cwd = await mkdtemp(join(realpathSync(tmpdir()), 'omx-codex-goal-capability-'));
  try {
    return await run(cwd);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

describe('codex goal tool capability', () => {
  it('classifies catalog tool names including namespaced and flattened goal tool forms', () => {
    assert.equal(canonicalizeCodexGoalToolName('get_goal'), 'get_goal');
    assert.equal(canonicalizeCodexGoalToolName('functions.create_goal'), 'create_goal');
    assert.equal(canonicalizeCodexGoalToolName('functionsupdate_goal'), 'update_goal');
    assert.equal(canonicalizeCodexGoalToolName('mcp__omx_goal__update_goal'), 'update_goal');
    assert.equal(canonicalizeCodexGoalToolName('functionsget_goal_extra'), null);

    const available = buildCodexGoalToolCapabilityFromCatalog([
      'Read',
      'get_goal',
      'functions.create_goal',
      'mcp__omx_goal__update_goal',
    ]);
    assert.equal(available.status, 'available');
    assert.deepEqual(available.missingTools, []);

    const missing = buildCodexGoalToolCapabilityFromCatalog(['get_goal', 'update_goal']);
    assert.equal(missing.status, 'unavailable');
    assert.deepEqual(missing.missingTools, ['create_goal']);
    assert.equal(missing.reason, 'tool_catalog_missing_tools');
    const message = buildCodexGoalToolCapabilityErrorMessage(missing);
    assert.match(message, /get_goal, create_goal, and update_goal/);
    assert.match(message, /Missing required native tool\(s\): create_goal/);
    assert.match(message, /in_progress/);
    assert.match(message, /\[features\]\.goals = true/);
  });

  it('reads tool names from hook payload array entries with string and object shapes', () => {
    assert.deepEqual(
      readAvailableToolNamesFromPayload({
        available_tools: ['Read', { name: 'get_goal' }, { tool_name: 'create_goal' }, { toolName: 'update_goal' }],
      }),
      ['Read', 'get_goal', 'create_goal', 'update_goal'],
    );
    assert.equal(readAvailableToolNamesFromPayload({ availableTools: 'not-an-array' }), null);
    assert.equal(readAvailableToolNamesFromPayload({}), null);
  });

  it('persists the active hook payload catalog and prefers it over config fallback', async () => {
    await withTempRepo(async (cwd) => {
      await mkdir(join(cwd, '.codex'), { recursive: true });
      await writeFile(join(cwd, '.codex', 'config.toml'), '[features]\ngoals = true\n');

      await dispatchCodexNativeHook({
        hook_event_name: 'SessionStart',
        cwd,
        session_id: 'native-goal-catalog-session',
        source: 'startup',
        available_tools: ['Read', 'get_goal', 'create_goal'],
      }, { cwd });

      const stateDir = getBaseStateDir(cwd);
      const persisted = JSON.parse(await readFile(join(stateDir, CODEX_GOAL_TOOL_CATALOG_FILE), 'utf-8')) as {
        available_tools: string[];
        cwd: string;
        source: string;
      };
      assert.deepEqual(persisted.available_tools, ['Read', 'get_goal', 'create_goal']);
      assert.equal(persisted.cwd, cwd);
      assert.equal(persisted.source, 'hook_payload_available_tools');

      const capability = await resolveCodexGoalToolCapability(cwd);
      assert.equal(capability.status, 'unavailable');
      assert.equal(capability.reason, 'tool_catalog_missing_tools');
      assert.deepEqual(capability.missingTools, ['update_goal']);

      await dispatchCodexNativeHook({
        hook_event_name: 'PreToolUse',
        cwd,
        session_id: 'native-goal-catalog-session',
        tool_name: 'Bash',
        tool_input: { command: 'true' },
        available_tools: ['get_goal', 'functions.create_goal', 'functions.update_goal'],
      }, { cwd });
      const available = await resolveCodexGoalToolCapability(cwd);
      assert.equal(available.status, 'available');
      assert.deepEqual(available.missingTools, []);
    });
  });

  it('falls back to deterministic Codex config evidence and fails closed without it', async () => {
    await withTempRepo(async (cwd) => {
      const missingConfig = await resolveCodexGoalToolCapability(cwd);
      assert.equal(missingConfig.status, 'unknown');
      assert.equal(missingConfig.reason, 'capability_unverified');

      await mkdir(join(cwd, '.codex'), { recursive: true });
      await writeFile(join(cwd, '.codex', 'config.toml'), '[features]\ngoals = false\n');
      const disabled = await resolveCodexGoalToolCapability(cwd);
      assert.equal(disabled.status, 'unavailable');
      assert.equal(disabled.reason, 'config_goals_feature_disabled');

      await writeFile(join(cwd, '.codex', 'config.toml'), '[features]\ngoals = "maybe"\n');
      const unset = await resolveCodexGoalToolCapability(cwd);
      assert.equal(unset.status, 'unknown');
      assert.equal(unset.reason, 'config_goals_feature_unset');

      await writeFile(join(cwd, '.codex', 'config.toml'), '[features\ngoals = true\n');
      const unreadable = await resolveCodexGoalToolCapability(cwd);
      assert.equal(unreadable.status, 'unknown');
      assert.equal(unreadable.reason, 'config_unreadable');

      await writeFile(join(cwd, '.codex', 'config.toml'), '[features]\ngoals = true\n');
      const enabled = await resolveCodexGoalToolCapability(cwd);
      assert.equal(enabled.status, 'available');

      await mkdir(getBaseStateDir(cwd), { recursive: true });
      await writeFile(join(getBaseStateDir(cwd), CODEX_GOAL_TOOL_CATALOG_FILE), '{broken');
      const corruptCatalog = await resolveCodexGoalToolCapability(cwd);
      assert.equal(corruptCatalog.status, 'unknown');
      assert.equal(corruptCatalog.reason, 'tool_catalog_unreadable');
    });
  });

  it('ignores persisted catalogs from another workspace cwd', async () => {
    await withTempRepo(async (cwd) => {
      await persistCodexGoalToolCatalogFromPayload(getBaseStateDir(cwd), {
        available_tools: ['get_goal', 'create_goal', 'update_goal'],
      }, { cwd: join(cwd, 'other-workspace') });
      await mkdir(join(cwd, '.codex'), { recursive: true });
      await writeFile(join(cwd, '.codex', 'config.toml'), '[features]\ngoals = false\n');
      const capability = await resolveCodexGoalToolCapability(cwd);
      assert.equal(capability.status, 'unavailable');
      assert.equal(capability.reason, 'config_goals_feature_disabled');
    });
  });
});
