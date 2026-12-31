import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { realpathSync } from 'node:fs';
import {
  buildCodexGoalToolCapabilityErrorMessage,
  resolveCodexGoalToolCapability,
} from '../codex-goal-capability.js';

async function withTempRepo<T>(run: (cwd: string) => Promise<T>): Promise<T> {
  const cwd = await mkdtemp(join(realpathSync(tmpdir()), 'omx-codex-goal-capability-'));
  try {
    return await run(cwd);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

async function withCodexHome<T>(home: string, run: () => Promise<T>): Promise<T> {
  const previous = process.env.CODEX_HOME;
  process.env.CODEX_HOME = home;
  try {
    return await run();
  } finally {
    if (previous === undefined) delete process.env.CODEX_HOME;
    else process.env.CODEX_HOME = previous;
  }
}

async function writeUserConfig(home: string, content: string): Promise<string> {
  await mkdir(home, { recursive: true });
  const path = join(home, 'config.toml');
  await writeFile(path, content);
  return path;
}

describe('codex goal tool capability', () => {
  it('treats goals = true with defer_goal_tools = true as unknown, not verified or blocked', async () => {
    await withTempRepo(async (cwd) => {
      const home = join(cwd, 'codex-home');
      await withCodexHome(home, async () => {
        await writeUserConfig(home, '[features]\ngoals = true\ndefer_goal_tools = true\n');
        const capability = await resolveCodexGoalToolCapability(cwd);
        assert.equal(capability.status, 'unknown');
        assert.equal(capability.reason, 'capability_unverified');
        assert.equal(capability.configPath, join(home, 'config.toml'));
      });
    });
  });

  it('blocks only on effective goals = false and reports the setting plus refresh recovery', async () => {
    await withTempRepo(async (cwd) => {
      const home = join(cwd, 'codex-home');
      await withCodexHome(home, async () => {
        const userConfig = await writeUserConfig(home, '[features]\ngoals = false\ndefer_goal_tools = false\n');
        const capability = await resolveCodexGoalToolCapability(cwd);
        assert.equal(capability.status, 'unavailable');
        assert.equal(capability.reason, 'config_goals_feature_disabled');
        assert.equal(capability.configPath, userConfig);
        const message = buildCodexGoalToolCapabilityErrorMessage(capability);
        assert.match(message, /get_goal, create_goal, and update_goal/);
        assert.match(message, /\[features\]\.goals = true/);
        assert.match(message, /refreshing the chat with `\/goal`/);
        assert.match(message, /in_progress/);
      });
    });
  });

  it('proceeds without any config and with an unparsable config', async () => {
    await withTempRepo(async (cwd) => {
      const home = join(cwd, 'codex-home');
      await withCodexHome(home, async () => {
        const missing = await resolveCodexGoalToolCapability(cwd);
        assert.equal(missing.status, 'unknown');

        const invalidPath = await writeUserConfig(home, '[features\ngoals = false\n');
        const unreadable = await resolveCodexGoalToolCapability(cwd);
        assert.equal(unreadable.status, 'unknown');
        assert.equal(unreadable.configPath, invalidPath);

        await writeUserConfig(home, '[features]\ngoals = "not-a-boolean"\n');
        const invalidType = await resolveCodexGoalToolCapability(cwd);
        assert.equal(invalidType.status, 'unknown');
        assert.equal(invalidType.configPath, join(home, 'config.toml'));
      });
    });
  });

  it('uses Codex layer precedence: trusted project config overrides user config, untrusted config is ignored', async () => {
    await withTempRepo(async (cwd) => {
      await mkdir(join(cwd, '.git'), { recursive: true });
      await mkdir(join(cwd, '.codex'), { recursive: true });
      await writeFile(join(cwd, '.codex', 'config.toml'), '[features]\ngoals = false\n');
      const home = join(cwd, 'codex-home');
      await withCodexHome(home, async () => {
        await writeUserConfig(home, '[features]\ngoals = true\n');
        const untrusted = await resolveCodexGoalToolCapability(cwd);
        assert.equal(untrusted.status, 'unknown');

        await writeUserConfig(home, `[features]\ngoals = true\n\n[projects."${cwd}"]\ntrust_level = "trusted"\n`);
        const trustedProjectFalse = await resolveCodexGoalToolCapability(cwd);
        assert.equal(trustedProjectFalse.status, 'unavailable');
        assert.equal(trustedProjectFalse.reason, 'config_goals_feature_disabled');
        assert.equal(trustedProjectFalse.configPath, join(cwd, '.codex', 'config.toml'));

        await writeFile(join(cwd, '.codex', 'config.toml'), '[features]\ngoals = true\n');
        await writeUserConfig(home, `[features]\ngoals = false\n\n[projects."${cwd}"]\ntrust_level = "trusted"\n`);
        const trustedProjectTrue = await resolveCodexGoalToolCapability(cwd);
        assert.equal(trustedProjectTrue.status, 'unknown');
      });
    });
  });

  it('uses project-local Codex home config when project setup scope selects .codex', async () => {
    await withTempRepo(async (cwd) => {
      await mkdir(join(cwd, '.omx'), { recursive: true });
      await mkdir(join(cwd, '.codex'), { recursive: true });
      await writeFile(join(cwd, '.omx', 'setup-scope.json'), `${JSON.stringify({ scope: 'project' })}\n`);
      await writeFile(join(cwd, '.codex', 'config.toml'), '[features]\ngoals = false\ndefer_goal_tools = true\n');
      const previous = process.env.CODEX_HOME;
      delete process.env.CODEX_HOME;
      try {
        const capability = await resolveCodexGoalToolCapability(cwd);
        assert.equal(capability.status, 'unavailable');
        assert.equal(capability.reason, 'config_goals_feature_disabled');
        assert.equal(capability.configPath, join(cwd, '.codex', 'config.toml'));
      } finally {
        if (previous !== undefined) process.env.CODEX_HOME = previous;
      }
    });
  });
});
