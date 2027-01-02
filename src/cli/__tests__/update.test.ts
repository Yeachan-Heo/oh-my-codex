import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { chmod, cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { tmpdir as osTmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  formatCodexUpdateFailure,
  isInstallVersionBump,
  isNewerVersion,
  maybeCheckAndPromptUpdate,
  readUserInstallStamp,
  resolveAutoUpdateMode,
  resolveCodexUpdateCommand,
  resolveInstalledCliEntry,
  formatDeferredSetupCommand,
  resolveSetupRefreshArgs,
  installDevRuntime,
  needsPluginSetupRefresh,
  runCodexUpdate,
  runDeferredGlobalUpdate,
  runGlobalUpdate,
  runImmediateUpdate,
  shouldCheckForUpdates,
  spawnInstalledSetupRefresh,
  writeUserInstallStamp,
  type RunCodexUpdateResult,
  type SetupRefreshGuidance,
  type UserInstallStamp,
} from '../update.js';
import { resolveCachedNativeBinaryPath } from '../native-assets.js';
import { renderAgentsTemplate } from '../setup.js';
import {
  GUIDANCE_SCHEMA_CHANNEL_ENV,
  GUIDANCE_SCHEMA_REVISION_ENV,
} from '../../utils/version.js';
import {
  isWorkingTreeInstall,
  resolveBunGlobalBin,
  resolvePackageManagerOwnership,
  type PackageManagerOwnership,
} from '../package-manager-ownership.js';
import { computeOmxPluginCacheClaimDigest, inspectLocalOmxMarketplaceRegistration, materializePackagedOmxPluginCache, resolvePackagedOmxMarketplace } from '../plugin-marketplace.js';

const tmpdir = (): string => realpathSync(osTmpdir());

const PACKAGE_NAME = 'oh-my-codex';
const frozenNpmOwnership: PackageManagerOwnership = {
  manager: 'npm',
  npmCommand: { kind: 'node-script', command: process.execPath, commandArgs: ['/configured/npm-cli.js'] },
  npmPrefix: '/configured',
  globalInstallRoot: '/configured/node_modules',
  packageRoot: '/configured/node_modules/oh-my-codex',
  environment: { OMX_UPDATE_TEST: '1' },
};

describe('isNewerVersion', () => {
  it('returns true when latest has higher major', () => {
    assert.equal(isNewerVersion('1.0.0', '2.0.0'), true);
  });

  it('returns true when latest has higher minor', () => {
    assert.equal(isNewerVersion('1.0.0', '1.1.0'), true);
  });

  it('returns true when latest has higher patch', () => {
    assert.equal(isNewerVersion('1.0.0', '1.0.1'), true);
  });

  it('returns false when versions are equal', () => {
    assert.equal(isNewerVersion('1.2.3', '1.2.3'), false);
  });

  it('returns false when current is ahead', () => {
    assert.equal(isNewerVersion('2.0.0', '1.9.9'), false);
  });

  it('returns false for invalid current version', () => {
    assert.equal(isNewerVersion('invalid', '1.0.0'), false);
  });

  it('returns false for invalid latest version', () => {
    assert.equal(isNewerVersion('1.0.0', 'invalid'), false);
  });

  it('handles v-prefixed versions', () => {
    assert.equal(isNewerVersion('v1.0.0', 'v1.0.1'), true);
  });

  it('returns false when major is lower even if minor/patch higher', () => {
    assert.equal(isNewerVersion('2.5.5', '1.9.9'), false);
  });
});

describe('shouldCheckForUpdates', () => {
  const INTERVAL_MS = 12 * 60 * 60 * 1000; // 12h

  it('returns true when state is null', () => {
    assert.equal(shouldCheckForUpdates(Date.now(), null), true);
  });

  it('returns true when last_checked_at is missing', () => {
    assert.equal(shouldCheckForUpdates(Date.now(), {} as never), true);
  });

  it('returns true when last_checked_at is invalid', () => {
    assert.equal(shouldCheckForUpdates(Date.now(), { last_checked_at: 'not-a-date' }), true);
  });

  it('returns false when checked within interval', () => {
    const now = Date.now();
    const recentCheck = new Date(now - INTERVAL_MS + 1000).toISOString();
    assert.equal(shouldCheckForUpdates(now, { last_checked_at: recentCheck }), false);
  });

  it('returns true when check is overdue', () => {
    const now = Date.now();
    const oldCheck = new Date(now - INTERVAL_MS - 1000).toISOString();
    assert.equal(shouldCheckForUpdates(now, { last_checked_at: oldCheck }), true);
  });

  it('returns true when exactly at interval boundary', () => {
    const now = Date.now();
    const exactCheck = new Date(now - INTERVAL_MS).toISOString();
    assert.equal(shouldCheckForUpdates(now, { last_checked_at: exactCheck }), true);
  });

  it('respects custom interval', () => {
    const now = Date.now();
    const customInterval = 60 * 1000;
    const recentCheck = new Date(now - 30 * 1000).toISOString();
    assert.equal(shouldCheckForUpdates(now, { last_checked_at: recentCheck }, customInterval), false);
  });
});

describe('resolveAutoUpdateMode', () => {
  it('defaults to prompt mode when the env var is unset', () => {
    const originalMode = process.env.OMX_AUTO_UPDATE;
    delete process.env.OMX_AUTO_UPDATE;

    try {
      assert.equal(resolveAutoUpdateMode(), 'prompt');
      assert.equal(resolveAutoUpdateMode(''), 'prompt');
    } finally {
      if (typeof originalMode === 'string') {
        process.env.OMX_AUTO_UPDATE = originalMode;
      }
    }
  });

  it('supports the explicit legacy disabled value', () => {
    assert.equal(resolveAutoUpdateMode('0'), 'disabled');
  });

  it('supports only defer for no-prompt mode and keeps other truthy values in prompt mode', () => {
    assert.equal(resolveAutoUpdateMode('defer'), 'defer');
    for (const value of ['1', 'true', 'false', 'off', 'no', 'never', 'disabled', 'deferred', 'always', 'auto', 'silent']) {
      assert.equal(resolveAutoUpdateMode(value), 'prompt');
    }
  });
});

describe('install stamp helpers', () => {
  it('treats missing prior stamp as a version bump', () => {
    assert.equal(isInstallVersionBump('0.14.0', null), true);
  });

  it('treats matching installed_version as not a bump', () => {
    assert.equal(
      isInstallVersionBump('0.14.0', {
        installed_version: '0.14.0',
        setup_completed_version: '0.14.0',
        updated_at: '2026-04-20T00:00:00.000Z',
      }),
      false,
    );
  });

  it('writes and reads the user-scope install stamp schema', async () => {
    const root = await mkdtemp(join(tmpdir(), 'omx-install-stamp-'));
    const stampPath = join(root, '.codex', '.omx', 'install-state.json');

    try {
      await writeUserInstallStamp(
        {
          installed_version: '0.14.0',
          setup_completed_version: '0.14.0',
          updated_at: '2026-04-20T00:00:00.000Z',
        },
        stampPath,
      );

      const parsed = await readUserInstallStamp(stampPath);
      assert.deepEqual(parsed, {
        installed_version: '0.14.0',
        setup_completed_version: '0.14.0',
        updated_at: '2026-04-20T00:00:00.000Z',
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('round-trips the setup package root and accepts legacy stamps without it', async () => {
    const root = await mkdtemp(join(tmpdir(), 'omx-install-stamp-root-'));
    const stampPath = join(root, 'install-state.json');
    try {
      await writeUserInstallStamp({
        installed_version: 'v0.31.7',
        setup_completed_version: '0.31.7',
        setup_completed_package_root: join(root, 'package'),
        updated_at: '2026-12-28T00:00:00.000Z',
      }, stampPath);
      assert.equal((await readUserInstallStamp(stampPath))?.setup_completed_package_root, join(root, 'package'));
      await writeFile(stampPath, JSON.stringify({
        installed_version: '0.31.7', setup_completed_version: '0.31.7', updated_at: '2026-12-28T00:00:00.000Z',
      }));
      assert.equal((await readUserInstallStamp(stampPath))?.setup_completed_package_root, undefined);
    } finally { await rm(root, { recursive: true, force: true }); }
  });
});

describe('local OMX marketplace registration inspection', () => {
  const expected = '/tmp/omx-active';
  const config = (sourceType: unknown, source: unknown) =>
    `[marketplaces."oh-my-codex-local"]\nsource_type = ${JSON.stringify(sourceType)}\nsource = ${JSON.stringify(source)}\n`;

  it('distinguishes missing, malformed, non-local, invalid, different, and matching registrations', () => {
    assert.equal(inspectLocalOmxMarketplaceRegistration(null, expected).status, 'missing');
    assert.equal(inspectLocalOmxMarketplaceRegistration('[broken', expected).status, 'malformed');
    assert.equal(inspectLocalOmxMarketplaceRegistration(config('git', expected), expected).status, 'non-local');
    for (const source of ['', '   ', ` ${expected}`, 'relative/path']) {
      assert.equal(inspectLocalOmxMarketplaceRegistration(config('local', source), expected).status, 'invalid-source');
    }
    assert.equal(inspectLocalOmxMarketplaceRegistration(config('local', '/tmp/other'), expected).status, 'different-root');
    assert.equal(inspectLocalOmxMarketplaceRegistration(config('local', expected), expected).status, 'matching');
  });

  it('treats missing or invalid expected roots as invalid without resolving relative paths', () => {
    assert.equal(inspectLocalOmxMarketplaceRegistration(config('local', expected), null).status, 'invalid-source');
    assert.equal(inspectLocalOmxMarketplaceRegistration(config('local', expected), 'relative').status, 'invalid-source');
    assert.equal(inspectLocalOmxMarketplaceRegistration(config('local', expected), 42 as unknown as string).status, 'invalid-source');
    assert.equal(inspectLocalOmxMarketplaceRegistration(config('local', 42), expected).status, 'invalid-source');
  });
});

describe('same-version plugin setup freshness predicate', () => {
  it('requires an enabled plugin and matching team-mode cache before skipping setup refresh', async () => {
    const root = await mkdtemp(join(tmpdir(), 'omx-update-missing-plugin-cache-'));
    const oldHome = process.env.CODEX_HOME;
    const codexHome = join(root, 'codex');
    const cwd = join(root, 'project');
    const packageRoot = process.cwd();
    const setupScopePath = join(cwd, '.omx', 'setup-scope.json');
    const configPath = join(codexHome, 'config.toml');
    const packagedMarketplace = await resolvePackagedOmxMarketplace(packageRoot);
    assert.ok(packagedMarketplace, 'test must run from the packaged repository root');
    const stamp: UserInstallStamp = {
      installed_version: '0.31.7',
      setup_completed_version: '0.31.7',
      setup_completed_package_root: packageRoot,
      updated_at: '2026-12-28T00:00:00.000Z',
    };

    try {
      process.env.CODEX_HOME = codexHome;
      await mkdir(join(cwd, '.omx'), { recursive: true });
      await mkdir(codexHome, { recursive: true });
      await writeFile(setupScopePath, JSON.stringify({ scope: 'user', installMode: 'plugin', teamMode: 'enabled' }));
      const marketplaceConfig = `[marketplaces."oh-my-codex-local"]\nsource_type = "local"\nsource = ${JSON.stringify(packageRoot)}\n`;
      const enabledConfig = `${marketplaceConfig}\n[plugins."oh-my-codex@oh-my-codex-local"]\nenabled = true\n`;
      await writeFile(configPath, enabledConfig);

      assert.equal(await needsPluginSetupRefresh(cwd, packageRoot, '0.31.7', stamp), true);
      const materialized = await materializePackagedOmxPluginCache(codexHome, packagedMarketplace, { teamMode: 'enabled' });
      assert.equal(materialized.status, 'materialized');
      assert.equal(await needsPluginSetupRefresh(cwd, packageRoot, '0.31.7', stamp), false);

      await writeFile(configPath, marketplaceConfig);
      assert.equal(await needsPluginSetupRefresh(cwd, packageRoot, '0.31.7', stamp), true, 'missing plugin enablement requires setup refresh');
      await writeFile(configPath, `${marketplaceConfig}\n[plugins."oh-my-codex@oh-my-codex-local"]\nenabled = false\n`);
      assert.equal(await needsPluginSetupRefresh(cwd, packageRoot, '0.31.7', stamp), true, 'disabled plugin requires setup refresh');
      await writeFile(configPath, enabledConfig);
      assert.equal(await needsPluginSetupRefresh(cwd, packageRoot, '0.31.7', stamp), false, 'enabled plugin with matching Team cache skips setup refresh');
    } finally {
      if (oldHome === undefined) delete process.env.CODEX_HOME;
      else process.env.CODEX_HOME = oldHome;
      await rm(root, { recursive: true, force: true });
    }
  });

  it('checks the project plugin cache instead of a matching user cache', async () => {
    const root = await mkdtemp(join(tmpdir(), 'omx-update-project-plugin-cache-'));
    const oldHome = process.env.CODEX_HOME;
    const userCodexHome = join(root, 'user-codex');
    const cwd = join(root, 'project');
    const projectCodexHome = join(cwd, '.codex');
    const packageRoot = process.cwd();
    const packagedMarketplace = await resolvePackagedOmxMarketplace(packageRoot);
    assert.ok(packagedMarketplace, 'test must run from the packaged repository root');
    const stamp: UserInstallStamp = {
      installed_version: '0.31.7',
      setup_completed_version: '0.31.7',
      setup_completed_package_root: packageRoot,
      updated_at: '2026-12-28T00:00:00.000Z',
    };

    try {
      process.env.CODEX_HOME = userCodexHome;
      await mkdir(join(cwd, '.omx'), { recursive: true });
      await mkdir(projectCodexHome, { recursive: true });
      await writeFile(join(cwd, '.omx', 'setup-scope.json'), JSON.stringify({
        scope: 'project',
        installMode: 'plugin',
        teamMode: 'enabled',
      }));
      await writeFile(join(projectCodexHome, 'config.toml'), `[marketplaces."oh-my-codex-local"]\nsource_type = "local"\nsource = ${JSON.stringify(packageRoot)}\n\n[plugins."oh-my-codex@oh-my-codex-local"]\nenabled = true\n`);

      const userCache = await materializePackagedOmxPluginCache(userCodexHome, packagedMarketplace, { teamMode: 'enabled' });
      assert.equal(userCache.status, 'materialized');
      assert.equal(await needsPluginSetupRefresh(cwd, packageRoot, '0.31.7', stamp), true, 'user cache cannot satisfy project setup freshness');

      const projectCache = await materializePackagedOmxPluginCache(projectCodexHome, packagedMarketplace, { teamMode: 'enabled' });
      assert.equal(projectCache.status, 'materialized');
      assert.equal(await needsPluginSetupRefresh(cwd, packageRoot, '0.31.7', stamp), false, 'project cache satisfies project setup freshness');
    } finally {
      if (oldHome === undefined) delete process.env.CODEX_HOME;
      else process.env.CODEX_HOME = oldHome;
      await rm(root, { recursive: true, force: true });
    }
  });

  it('refreshes for stale stamp, registration, or missing cache facts', async () => {
    const root = await mkdtemp(join(tmpdir(), 'omx-update-freshness-predicate-'));
    const oldHome = process.env.CODEX_HOME;
    const codexHome = join(root, 'codex');
    const packageRoot = join(root, 'active-package');
    const packageAlias = join(root, 'active-package-alias');
    const cwd = join(root, 'project');
    const configPath = join(codexHome, 'config.toml');
    const projectConfigPath = join(cwd, '.codex', 'config.toml');
    const setupScopePath = join(cwd, '.omx', 'setup-scope.json');
    const matchingConfig = `[marketplaces."oh-my-codex-local"]\nsource_type = "local"\nsource = ${JSON.stringify(packageRoot)}\n`;
    const aliasConfig = `[marketplaces."oh-my-codex-local"]\nsource_type = "local"\nsource = ${JSON.stringify(packageAlias)}\n`;
    const stamp = (overrides: Partial<UserInstallStamp> = {}): UserInstallStamp => ({
      installed_version: '0.31.7',
      setup_completed_version: '0.31.7',
      setup_completed_package_root: packageRoot,
      updated_at: '2026-12-28T00:00:00.000Z',
      ...overrides,
    });
    const scenarios: Array<{ name: string; config: string | null; configScope?: 'user' | 'project'; shadowUserConfig?: string; scope?: 'user' | 'project'; installMode?: 'plugin' | 'legacy'; activeRoot?: string | null; stamp: UserInstallStamp | null; expected: boolean | null }> = [
      { name: 'matching stamp and registration but missing cache', config: matchingConfig, stamp: stamp(), expected: true },
      { name: 'canonical stamp root alias but missing cache', config: matchingConfig, stamp: stamp({ setup_completed_package_root: packageAlias }), expected: true },
      { name: 'canonical live registration alias but missing cache', config: aliasConfig, stamp: stamp(), expected: true },
      {
        name: 'canonical aliases with a missing suffix',
        config: `[marketplaces.\"oh-my-codex-local\"]\nsource_type = \"local\"\nsource = ${JSON.stringify(join(packageAlias, 'not-created', 'package'))}\n`,
        activeRoot: join(packageRoot, 'not-created', 'package'),
        stamp: stamp({ setup_completed_package_root: join(packageAlias, 'not-created', 'package') }),
        expected: true,
      },
      { name: 'setup version drift', config: matchingConfig, stamp: stamp({ setup_completed_version: '0.31.6' }), expected: true },
      { name: 'setup package root drift', config: matchingConfig, stamp: stamp({ setup_completed_package_root: join(root, 'old-package') }), expected: true },
      { name: 'rootless stamp needs setup refresh', config: matchingConfig, stamp: stamp({ setup_completed_package_root: undefined }), expected: true },
      ...(['', '   ', ` ${packageRoot}`, 'relative/package'] as const).map((invalidRoot) => ({
        name: `invalid setup package root ${JSON.stringify(invalidRoot)}`,
        config: matchingConfig,
        stamp: stamp({ setup_completed_package_root: invalidRoot }),
        expected: true,
      })),
      { name: 'missing registration', config: null, stamp: stamp(), expected: true },
      { name: 'malformed registration', config: '[marketplaces.\n', stamp: stamp(), expected: true },
      { name: 'non-local registration', config: `[marketplaces."oh-my-codex-local"]\nsource_type = "git"\nsource = ${JSON.stringify(packageRoot)}\n`, stamp: stamp(), expected: true },
      ...(['', '   ', ` ${packageRoot}`, 'relative/package'] as const).map((invalidSource) => ({
        name: `invalid registration source ${JSON.stringify(invalidSource)}`,
        config: `[marketplaces."oh-my-codex-local"]\nsource_type = "local"\nsource = ${JSON.stringify(invalidSource)}\n`,
        stamp: stamp(),
        expected: true,
      })),
      {
        name: 'non-string registration source is rejected before path comparison',
        config: `[marketplaces.\"oh-my-codex-local\"]\nsource_type = \"local\"\nsource = 42\n`,
        stamp: stamp(),
        expected: true,
      },
      {
        name: 'non-string setup root is rejected before path comparison',
        config: matchingConfig,
        stamp: stamp({ setup_completed_package_root: 42 as unknown as string }),
        expected: true,
      },
      { name: 'different registration root', config: `[marketplaces."oh-my-codex-local"]\nsource_type = "local"\nsource = ${JSON.stringify(join(root, 'other-package'))}\n`, stamp: stamp(), expected: true },
      { name: 'missing active package root returns refresh without path resolution', config: matchingConfig, activeRoot: null, stamp: stamp(), expected: true },
      { name: 'project scope reads project config and detects missing cache', config: matchingConfig, configScope: 'project', shadowUserConfig: `[marketplaces."oh-my-codex-local"]\nsource_type = "local"\nsource = ${JSON.stringify(join(root, 'wrong-user-root'))}\n`, scope: 'project', stamp: stamp(), expected: true },
      { name: 'legacy setup mode does not use plugin freshness', config: matchingConfig, installMode: 'legacy', stamp: stamp(), expected: null },
    ];

    try {
      process.env.CODEX_HOME = codexHome;
      await mkdir(packageRoot, { recursive: true });
      await symlink(packageRoot, packageAlias);
      await mkdir(join(cwd, '.omx'), { recursive: true });
      await mkdir(codexHome, { recursive: true });
      for (const scenario of scenarios) {
        const scope = scenario.scope ?? 'user';
        await writeFile(setupScopePath, JSON.stringify({ scope, installMode: scenario.installMode ?? 'plugin' }));
        await rm(configPath, { force: true });
        await rm(projectConfigPath, { force: true });
        if (scenario.shadowUserConfig !== undefined) await writeFile(configPath, scenario.shadowUserConfig);
        if (scenario.config !== null) {
          const targetConfig = scenario.configScope === 'project' ? projectConfigPath : configPath;
          await mkdir(dirname(targetConfig), { recursive: true });
          await writeFile(targetConfig, scenario.config);
        }
        const result = await needsPluginSetupRefresh(cwd, scenario.activeRoot === undefined ? packageRoot : scenario.activeRoot, '0.31.7', scenario.stamp);
        assert.equal(result, scenario.expected, scenario.name);
      }
    } finally {
      if (oldHome === undefined) delete process.env.CODEX_HOME;
      else process.env.CODEX_HOME = oldHome;
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe('maybeCheckAndPromptUpdate', () => {
  async function withInteractiveTty(run: () => Promise<void>): Promise<void> {
    const originalStdinTty = process.stdin.isTTY;
    const originalStdoutTty = process.stdout.isTTY;

    Object.defineProperty(process.stdin, 'isTTY', {
      configurable: true,
      value: true,
    });
    Object.defineProperty(process.stdout, 'isTTY', {
      configurable: true,
      value: true,
    });

    try {
      await run();
    } finally {
      Object.defineProperty(process.stdin, 'isTTY', {
        configurable: true,
        value: originalStdinTty,
      });
      Object.defineProperty(process.stdout, 'isTTY', {
        configurable: true,
        value: originalStdoutTty,
      });
    }
  }

  it('stays silent and stamps the cadence for an unowned working-tree build', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-worktree-check-'));
    const statePath = join(cwd, '.omx', 'state', 'update-check.json');
    const originalMode = process.env.OMX_AUTO_UPDATE;
    const originalLog = console.log;
    const logs: string[] = [];
    let latestCalls = 0;
    console.log = (...args: unknown[]) => {
      logs.push(args.map((arg) => String(arg)).join(' '));
    };
    delete process.env.OMX_AUTO_UPDATE;

    try {
      await withInteractiveTty(async () => {
        await maybeCheckAndPromptUpdate(cwd, {
          getCurrentVersion: async () => '0.14.0',
          fetchLatestVersion: async () => {
            latestCalls += 1;
            return '0.14.1';
          },
          isWorkingTreeInstall: () => true,
          resolvePackageManagerOwnership: async () => null,
          askYesNo: async () => {
            throw new Error('an unowned build must never prompt for an update');
          },
        });
      });

      assert.deepEqual(logs, []);
      assert.equal(latestCalls, 0);
      const state = JSON.parse(await readFile(statePath, 'utf-8')) as { last_checked_at?: string };
      assert.ok(state.last_checked_at, 'the cadence must be stamped so the skip is not re-probed each launch');
    } finally {
      if (typeof originalMode === 'string') {
        process.env.OMX_AUTO_UPDATE = originalMode;
      }
      console.log = originalLog;
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('schedules a deferred update after a successful startup prompt', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-update-'));
    const originalMode = process.env.OMX_AUTO_UPDATE;
    const originalLog = console.log;
    const logs: string[] = [];
    let inlineUpdateCalls = 0;
    let setupRefreshCalls = 0;
    const deferredCwds: string[] = [];
    console.log = (...args: unknown[]) => {
      logs.push(args.map((arg) => String(arg)).join(' '));
    };
    delete process.env.OMX_AUTO_UPDATE;

    try {
      await withInteractiveTty(async () => {
        await maybeCheckAndPromptUpdate(cwd, {
          getCurrentVersion: async () => '0.8.9',
          fetchLatestVersion: async () => '0.9.0',
          askYesNo: async (question) => {
            assert.match(question, /Update after this session exits/);
            return true;
          },
          runGlobalUpdate: () => {
            inlineUpdateCalls += 1;
            return { ok: true, stderr: '' };
          },
          runDeferredGlobalUpdate: (deferredCwd) => {
            deferredCwds.push(deferredCwd);
            return { ok: true, stderr: '', logPath: join(deferredCwd, '.omx', 'logs', 'update-test.log') };
          },
          runSetupRefresh: async () => {
            setupRefreshCalls += 1;
            return { ok: true, stderr: '' };
          },
        });
      });

      assert.equal(inlineUpdateCalls, 0);
      assert.equal(setupRefreshCalls, 0);
      assert.deepEqual(deferredCwds, [cwd]);
      assert.match(logs.join('\n'), /Update scheduled after this session exits/);
      assert.match(logs.join('\n'), /Log: .*update-test\.log/);
    } finally {
      if (typeof originalMode === 'string') {
        process.env.OMX_AUTO_UPDATE = originalMode;
      } else {
        delete process.env.OMX_AUTO_UPDATE;
      }
      console.log = originalLog;
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('keeps startup update deferred so local setup is not refreshed inline', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-update-'));
    const originalMode = process.env.OMX_AUTO_UPDATE;
    const originalLog = console.log;
    const receivedCwds: string[] = [];
    console.log = () => undefined;
    delete process.env.OMX_AUTO_UPDATE;

    try {
      await withInteractiveTty(async () => {
        await maybeCheckAndPromptUpdate(cwd, {
          getCurrentVersion: async () => '0.13.0',
          fetchLatestVersion: async () => '0.13.1',
          askYesNo: async () => true,
          runDeferredGlobalUpdate: (deferredCwd) => {
            receivedCwds.push(deferredCwd);
            return { ok: true, stderr: '', logPath: join(deferredCwd, '.omx', 'logs', 'update-test.log') };
          },
          runSetupRefresh: async () => {
            throw new Error('startup setup refresh should be handled by the deferred updater');
          },
        });
      });

      assert.deepEqual(receivedCwds, [cwd]);
    } finally {
      if (typeof originalMode === 'string') {
        process.env.OMX_AUTO_UPDATE = originalMode;
      } else {
        delete process.env.OMX_AUTO_UPDATE;
      }
      console.log = originalLog;
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('schedules deferred update without a TTY prompt when OMX_AUTO_UPDATE=defer', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-update-'));
    const originalMode = process.env.OMX_AUTO_UPDATE;
    const originalStdinTty = process.stdin.isTTY;
    const originalStdoutTty = process.stdout.isTTY;
    const deferredCwds: string[] = [];

    process.env.OMX_AUTO_UPDATE = 'defer';
    Object.defineProperty(process.stdin, 'isTTY', {
      configurable: true,
      value: false,
    });
    Object.defineProperty(process.stdout, 'isTTY', {
      configurable: true,
      value: false,
    });

    try {
      await maybeCheckAndPromptUpdate(cwd, {
        getCurrentVersion: async () => '0.13.0',
        fetchLatestVersion: async () => '0.13.1',
        askYesNo: async () => {
          throw new Error('defer mode must not prompt');
        },
        runDeferredGlobalUpdate: (deferredCwd) => {
          deferredCwds.push(deferredCwd);
          return { ok: true, stderr: '', logPath: join(deferredCwd, '.omx', 'logs', 'update-test.log') };
        },
      });

      assert.deepEqual(deferredCwds, [cwd]);
    } finally {
      if (typeof originalMode === 'string') {
        process.env.OMX_AUTO_UPDATE = originalMode;
      } else {
        delete process.env.OMX_AUTO_UPDATE;
      }
      Object.defineProperty(process.stdin, 'isTTY', {
        configurable: true,
        value: originalStdinTty,
      });
      Object.defineProperty(process.stdout, 'isTTY', {
        configurable: true,
        value: originalStdoutTty,
      });
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('does not update or refresh setup when the prompt is declined', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-update-'));
    let updateAttempts = 0;
    let setupRefreshCalls = 0;

    try {
      await withInteractiveTty(async () => {
        await maybeCheckAndPromptUpdate(cwd, {
          getCurrentVersion: async () => '0.8.9',
          fetchLatestVersion: async () => '0.9.0',
          askYesNo: async () => false,
          runGlobalUpdate: () => {
            updateAttempts += 1;
            return { ok: true, stderr: '' };
          },
          runSetupRefresh: async () => {
            setupRefreshCalls += 1;
            return { ok: true, stderr: '' };
          },
        });
      });

      assert.equal(updateAttempts, 0);
      assert.equal(setupRefreshCalls, 0);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('reports scheduler diagnostics when startup deferral cannot be launched', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-update-'));
    const originalMode = process.env.OMX_AUTO_UPDATE;
    const originalLog = console.log;
    const logs: string[] = [];
    let setupRefreshCalls = 0;

    console.log = (...args: unknown[]) => {
      logs.push(args.map((arg) => String(arg)).join(' '));
    };
    delete process.env.OMX_AUTO_UPDATE;

    try {
      await withInteractiveTty(async () => {
        await maybeCheckAndPromptUpdate(cwd, {
          getCurrentVersion: async () => '0.8.9',
          fetchLatestVersion: async () => '0.9.0',
          askYesNo: async () => true,
          runDeferredGlobalUpdate: () => ({ ok: false, stderr: 'powershell not found', logPath: join(cwd, '.omx', 'logs', 'update-test.log') }),
          runSetupRefresh: async () => {
            setupRefreshCalls += 1;
            return { ok: true, stderr: '' };
          },
        });
      });

      assert.equal(setupRefreshCalls, 0);
      assert.match(logs.join('\n'), /Failed to schedule the deferred update/);
      assert.match(logs.join('\n'), /powershell not found/);
      assert.match(logs.join('\n'), /update-test\.log/);
    } finally {
      if (typeof originalMode === 'string') {
        process.env.OMX_AUTO_UPDATE = originalMode;
      } else {
        delete process.env.OMX_AUTO_UPDATE;
      }
      console.log = originalLog;
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('skips the update flow when the fetched version is not newer', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-update-'));
    let promptCalls = 0;
    let updateAttempts = 0;

    try {
      await withInteractiveTty(async () => {
        await maybeCheckAndPromptUpdate(cwd, {
          getCurrentVersion: async () => '0.8.9',
          fetchLatestVersion: async () => '0.8.9',
          askYesNo: async () => {
            promptCalls += 1;
            return true;
          },
          runGlobalUpdate: () => {
            updateAttempts += 1;
            return { ok: true, stderr: '' };
          },
          runSetupRefresh: async () => {
            throw new Error('setup refresh should not run when already up to date');
          },
        });
      });

      assert.equal(promptCalls, 0);
      assert.equal(updateAttempts, 0);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('repairs the native runtime cache on the passive up-to-date path (issue #3636)', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-update-hydrate-'));
    const originalLog = console.log;
    const originalMode = process.env.OMX_AUTO_UPDATE;
    const logs: string[] = [];
    let hydrateCalls = 0;
    let deferredCalls = 0;
    console.log = (...args: unknown[]) => {
      logs.push(args.map((arg) => String(arg)).join(' '));
    };
    process.env.OMX_AUTO_UPDATE = 'defer';

    try {
      await withInteractiveTty(async () => {
        await maybeCheckAndPromptUpdate(cwd, {
          getCurrentVersion: async () => '0.21.3',
          fetchLatestVersion: async () => '0.21.3',
          runGlobalUpdate: () => {
            throw new Error('no install should run when already up to date');
          },
          runDeferredGlobalUpdate: () => {
            deferredCalls += 1;
            return { ok: true, stderr: '', logPath: join(cwd, 'update.log') };
          },
          runSetupRefresh: async () => {
            throw new Error('no setup refresh should run when already up to date');
          },
          hydrateRuntime: async () => {
            hydrateCalls += 1;
            return undefined;
          },
        });
      });

      assert.equal(hydrateCalls, 1);
      assert.equal(deferredCalls, 0);
    } finally {
      if (typeof originalMode === 'string') {
        process.env.OMX_AUTO_UPDATE = originalMode;
      } else {
        delete process.env.OMX_AUTO_UPDATE;
      }
      console.log = originalLog;
      await rm(cwd, { recursive: true, force: true });
    }
    void logs;
  });

  it('treats a current dev install dev_base_version as the launch update baseline', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-update-dev-baseline-'));
    let promptCalls = 0;
    let updateAttempts = 0;

    try {
      await withInteractiveTty(async () => {
        await maybeCheckAndPromptUpdate(cwd, {
          getCurrentVersion: async () => '0.18.10',
          fetchLatestVersion: async () => '0.18.11',
          readUserInstallStamp: async () => ({
            installed_version: '0.18.10',
            setup_completed_version: '0.18.10',
            install_channel: 'dev',
            install_source: 'github:Yeachan-Heo/oh-my-codex#dev',
            install_revision: '8214377e3c1d',
            dev_base_version: '0.18.11',
            updated_at: '2026-06-09T20:21:24.070Z',
          }),
          askYesNo: async () => {
            promptCalls += 1;
            return true;
          },
          runDeferredGlobalUpdate: () => {
            updateAttempts += 1;
            return { ok: true, stderr: '', logPath: join(cwd, '.omx', 'logs', 'update-test.log') };
          },
        });
      });

      assert.equal(promptCalls, 0);
      assert.equal(updateAttempts, 0);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('does not infer a dev_base_version from launch-time latest alone', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-update-dev-baseline-missing-'));
    const originalCodexHome = process.env.CODEX_HOME;
    const codexHome = join(cwd, '.codex');
    const stampPath = join(codexHome, '.omx', 'install-state.json');
    let promptCalls = 0;
    let updateAttempts = 0;
    process.env.CODEX_HOME = codexHome;

    try {
      await mkdir(join(codexHome, '.omx'), { recursive: true });
      await writeFile(stampPath, JSON.stringify({
        installed_version: '0.18.10',
        setup_completed_version: '0.18.10',
        install_channel: 'dev',
        install_source: 'github:Yeachan-Heo/oh-my-codex#dev',
        install_revision: '8214377e3c1d',
        updated_at: '2026-06-09T20:21:24.070Z',
      }, null, 2));

      await withInteractiveTty(async () => {
        await maybeCheckAndPromptUpdate(cwd, {
          getCurrentVersion: async () => '0.18.10',
          fetchLatestVersion: async () => '0.18.11',
          askYesNo: async () => {
            promptCalls += 1;
            return false;
          },
          runDeferredGlobalUpdate: () => {
            updateAttempts += 1;
            return { ok: true, stderr: '', logPath: join(cwd, '.omx', 'logs', 'update-test.log') };
          },
        });
      });

      const unchangedStamp = JSON.parse(await readFile(stampPath, 'utf-8')) as { dev_base_version?: string };
      assert.equal(promptCalls, 1);
      assert.equal(updateAttempts, 0);
      assert.equal(unchangedStamp.dev_base_version, undefined);
    } finally {
      if (typeof originalCodexHome === 'string') {
        process.env.CODEX_HOME = originalCodexHome;
      } else {
        delete process.env.CODEX_HOME;
      }
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('uses the artifact version when it is newer than the stamped dev baseline', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-update-dev-baseline-outrun-'));
    let promptCalls = 0;
    let updateAttempts = 0;

    try {
      await withInteractiveTty(async () => {
        await maybeCheckAndPromptUpdate(cwd, {
          getCurrentVersion: async () => '0.18.12',
          fetchLatestVersion: async () => '0.18.13',
          readUserInstallStamp: async () => ({
            installed_version: '0.18.12',
            setup_completed_version: '0.18.12',
            install_channel: 'dev',
            install_source: 'github:Yeachan-Heo/oh-my-codex#dev',
            install_revision: '8214377e3c1d',
            dev_base_version: '0.18.11',
            updated_at: '2026-06-09T20:21:24.070Z',
          }),
          askYesNo: async (question) => {
            promptCalls += 1;
            assert.match(question, /v0\.18\.12 → v0\.18\.13/);
            return false;
          },
          runDeferredGlobalUpdate: () => {
            updateAttempts += 1;
            return { ok: true, stderr: '', logPath: join(cwd, '.omx', 'logs', 'update-test.log') };
          },
        });
      });

      assert.equal(promptCalls, 1);
      assert.equal(updateAttempts, 0);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('respects the passive launch-time cadence before checking npm', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-update-'));
    const statePath = join(cwd, '.omx', 'state', 'update-check.json');
    let latestCalls = 0;

    try {
      await mkdir(join(cwd, '.omx', 'state'), { recursive: true });
      await writeFile(statePath, JSON.stringify({
        last_checked_at: new Date().toISOString(),
        last_seen_latest: '9.9.9',
      }, null, 2));

      await withInteractiveTty(async () => {
        await maybeCheckAndPromptUpdate(cwd, {
          fetchLatestVersion: async () => {
            latestCalls += 1;
            return '9.9.9';
          },
          getCurrentVersion: async () => '0.14.0',
        });
      });

      assert.equal(latestCalls, 0);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
});

describe('frozen package-manager update ownership', () => {
  function okResult(stdout = '') {
    return { status: 0, signal: null, error: undefined, stdout, stderr: '', output: [null, stdout, ''], pid: 0 };
  }

  it('rejects legacy unowned update calls without selecting an ambient manager', () => {
    const calls: string[] = [];
    const result = runGlobalUpdate(((command: string) => {
      calls.push(command);
      return okResult();
    }) as unknown as typeof import('node:child_process').spawnSync);

    assert.equal(result.ok, false);
    assert.match(result.stderr, /validated package-manager ownership/);
    assert.deepEqual(calls, []);
  });

  it('requires ownership when the native updater remains selected beside an explicit setup seam', async () => {
    const result = await runImmediateUpdate('/tmp/omx-unowned-update', {
      getCurrentVersion: async () => '0.14.0',
      fetchLatestVersion: async () => '0.14.1',
      isWorkingTreeInstall: () => false,
      resolvePackageManagerOwnership: async () => null,
      runSetupRefresh: async () => ({ ok: true, stderr: '' }),
    });

    assert.equal(result.status, 'failed');
  });

  it('uses only the selected frozen npm command for dev packaging and installation', () => {
    const calls: Array<{ command: string; args: string[] }> = [];
    const owner: PackageManagerOwnership = {
      ...frozenNpmOwnership,
      npmCommand: { kind: 'node-script', command: '/configured/node', commandArgs: ['/configured/npm-cli.js'] },
    };
    const result = runGlobalUpdate('github:Yeachan-Heo/oh-my-codex#dev', ((command: string, args: readonly string[]) => {
      calls.push({ command, args: [...args] });
      return command === 'git' ? { ...okResult(), stdout: args[0] === 'rev-parse' ? '1234567890abcdef\n' : '' } : okResult();
    }) as typeof import('node:child_process').spawnSync, 'win32', owner);

    assert.equal(result.ok, false);
    assert.match(result.stderr, /npm pack did not produce/);
    assert.deepEqual(calls.map((call) => call.command), [
      'git', 'git', '/configured/node', '/configured/node', '/configured/node',
    ]);
    for (const call of calls.slice(2)) {
      assert.deepEqual(call.args.slice(0, 1), ['/configured/npm-cli.js']);
    }
  });

  it('preserves the full dev commit SHA from the clone for guidance links', () => {
    const fullRevision = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';
    let checkoutDir = '';
    const result = runGlobalUpdate('github:Yeachan-Heo/oh-my-codex#dev', ((command: string, args: readonly string[]) => {
      if (command === 'git' && args[0] === 'clone') {
        checkoutDir = String(args[args.length - 1]);
        mkdirSync(checkoutDir, { recursive: true });
        writeFileSync(join(checkoutDir, 'package.json'), JSON.stringify({ version: '9.9.9-dev' }));
        return okResult();
      }
      if (command === 'git' && args[0] === 'rev-parse') {
        return { ...okResult(), stdout: `${fullRevision}\n` };
      }
      if (args.includes('pack')) {
        writeFileSync(join(checkoutDir, 'omx.tgz'), 'tarball');
        return { ...okResult(), stdout: JSON.stringify([{ filename: 'omx.tgz' }]) };
      }
      if (command === 'cargo') {
        return { ...okResult(), status: null, error: new Error('ENOENT') };
      }
      return okResult();
    }) as typeof import('node:child_process').spawnSync, 'linux', frozenNpmOwnership);

    assert.equal(result.ok, true);
    assert.equal(result.revision, fullRevision);
  });

});

describe('dev update native runtime (#4255)', () => {
  const DEV_VERSION = '9.9.9-dev';
  type Spawn = typeof import('node:child_process').spawnSync;
  const ok = { status: 0, signal: null, error: undefined, stdout: '', stderr: '', output: [null, '', ''], pid: 0 };

  async function runDev(opts: { cargo: 'ok' | 'missing'; build?: 'ok' | 'fail'; cached?: boolean }) {
    const root = await mkdtemp(join(tmpdir(), 'omx-dev-runtime-'));
    const cacheDir = join(root, 'cache');
    // Real ownership environments strip native-cache settings; the cache must come from process.env.
    const env = { ...process.env, OMX_NATIVE_CACHE_DIR: cacheDir };
    const originalCacheDir = process.env.OMX_NATIVE_CACHE_DIR;
    process.env.OMX_NATIVE_CACHE_DIR = cacheDir;
    if (opts.cached) {
      const cached = resolveCachedNativeBinaryPath('omx-runtime', DEV_VERSION, process.platform, process.arch, env);
      mkdirSync(dirname(cached), { recursive: true });
      writeFileSync(cached, 'bin');
      writeFileSync(`${cached}.sha256`, `${createHash('sha256').update('bin').digest('hex')}\n`);
    }
    const commands: string[] = [];
    const logs: string[] = [];
    const originalLog = console.log;
    console.log = (...args: unknown[]) => { logs.push(args.join(' ')); };
    const spawn = ((command: string, args: readonly string[]) => {
      const joined = [command, ...args].join(' ');
      commands.push(joined);
      if (command === 'git' && args[0] === 'clone') {
        const checkout = String(args[args.length - 1]);
        mkdirSync(checkout, { recursive: true });
        writeFileSync(join(checkout, 'package.json'), JSON.stringify({ version: DEV_VERSION }));
      }
      if (args.includes('pack')) {
        const checkout = String(commands.find((c) => c.startsWith('git clone'))?.split(' ').pop());
        writeFileSync(join(checkout, 'omx.tgz'), 'tarball');
        return { ...ok, stdout: JSON.stringify([{ filename: 'omx.tgz' }]) };
      }
      if (command === 'cargo') return opts.cargo === 'ok' ? ok : { ...ok, status: null, error: new Error('ENOENT') };
      if (joined.includes('build:runtime')) {
        if (opts.build === 'fail') return { ...ok, status: 101, stderr: 'error: linker not found' };
        const checkout = String(commands.find((c) => c.startsWith('git clone'))?.split(' ').pop());
        mkdirSync(join(checkout, 'target', 'debug'), { recursive: true });
        writeFileSync(join(checkout, 'target', 'debug', process.platform === 'win32' ? 'omx-runtime.exe' : 'omx-runtime'), 'built');
      }
      return ok;
    }) as unknown as Spawn;
    try {
      const result = runGlobalUpdate('github:Yeachan-Heo/oh-my-codex#dev', spawn, 'linux', frozenNpmOwnership);
      return { result, commands, logs };
    } finally {
      console.log = originalLog;
      if (originalCacheDir === undefined) delete process.env.OMX_NATIVE_CACHE_DIR;
      else process.env.OMX_NATIVE_CACHE_DIR = originalCacheDir;
      await rm(root, { recursive: true, force: true });
    }
  }

  it('runtime present: skips the Rust build', async () => {
    const { commands, logs } = await runDev({ cargo: 'ok', cached: true });
    assert.equal(commands.some((c) => c === 'cargo --version' || c.includes('build:runtime')), false);
    assert.match(logs.join('\n'), /Reusing verified omx-runtime/);
  });

  it('build needed: announces the build before cargo runs, then builds', async () => {
    const { result, commands, logs } = await runDev({ cargo: 'ok', build: 'ok' });
    assert.ok(logs.indexOf('[omx] building TypeScript and Rust runtime') >= 0);
    assert.ok(commands.some((c) => c.includes('build:runtime')));
    assert.ok(result.runtime?.binary, 'built binary staged for cache publication');
    rmSync(dirname(result.runtime!.binary!), { recursive: true, force: true });
  });

  it('build failed or cargo missing: warns with the reason then uses the stable runtime', async () => {
    for (const [run, reason] of [[{ cargo: 'missing' as const }, /cargo was not found/], [{ cargo: 'ok' as const, build: 'fail' as const }, /cargo build failed: .*linker not found/]] as const) {
      const { result } = await runDev(run);
      assert.match(result.runtime?.failure ?? '', reason);
      const logs: string[] = [];
      const envs: NodeJS.ProcessEnv[] = [];
      const path = await installDevRuntime(result.runtime!, frozenNpmOwnership, {
        publish: async () => { throw new Error('nothing to publish'); },
        hydrate: async (options) => { envs.push(options?.env ?? {}); assert.equal(options?.stable, true); return '/cache/omx-runtime'; },
      }, (message) => logs.push(message));
      assert.equal(path, '/cache/omx-runtime');
      assert.match(logs[0], reason);
      assert.match(logs[0], /Falling back to the latest stable omx-runtime/);
      assert.match(logs[1], /Using the latest stable omx-runtime with this dev package/);
      assert.match(envs[0].OMX_NATIVE_RELEASE_BASE_URL ?? '', /releases\/latest\/download$/);
    }
  });

  it('publishes the built runtime into the native cache the restarted CLI reads', async () => {
    const originalCacheDir = process.env.OMX_NATIVE_CACHE_DIR;
    process.env.OMX_NATIVE_CACHE_DIR = '/custom/native-cache';
    const staged = await mkdtemp(join(tmpdir(), 'omx-runtime-'));
    writeFileSync(join(staged, 'omx-runtime'), 'built');
    const publishEnvs: Array<NodeJS.ProcessEnv | undefined> = [];
    try {
      const path = await installDevRuntime({ binary: join(staged, 'omx-runtime'), version: DEV_VERSION }, frozenNpmOwnership, {
        publish: async (_name, _version, _binary, env) => { publishEnvs.push(env); return '/custom/native-cache/omx-runtime'; },
        hydrate: async () => undefined,
      }, () => {});
      assert.equal(path, '/custom/native-cache/omx-runtime');
      assert.equal(publishEnvs[0]?.OMX_NATIVE_CACHE_DIR, '/custom/native-cache');
      assert.equal(existsSync(staged), false, 'staged runtime directory removed after publication');
    } finally {
      if (originalCacheDir === undefined) delete process.env.OMX_NATIVE_CACHE_DIR;
      else process.env.OMX_NATIVE_CACHE_DIR = originalCacheDir;
    }
  });

  it('fallback unavailable: prints an actionable warning and no ready claim', async () => {
    const logs: string[] = [];
    const path = await installDevRuntime({ failure: 'cargo was not found' }, frozenNpmOwnership, {
      publish: async () => undefined,
      hydrate: async () => { throw new Error('503 Service Unavailable'); },
    }, (message) => logs.push(message));
    assert.equal(path, undefined);
    const output = logs.join('\n');
    assert.match(output, /cargo was not found.*503 Service Unavailable/);
    assert.match(output, /Native runtime features remain disabled/);
    assert.match(output, /Install Rust.*omx update --dev/);
    assert.doesNotMatch(output, /ready|Using the latest stable|Built omx-runtime/);
  });
});

describe('runImmediateUpdate', () => {
  it('bypasses the passive cadence and updates immediately on explicit request', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-update-now-'));
    const statePath = join(cwd, '.omx', 'state', 'update-check.json');
    const stampPath = join(cwd, '.codex', '.omx', 'install-state.json');
    const originalCodexHome = process.env.CODEX_HOME;
    const originalLog = console.log;
    const logs: string[] = [];
    let setupCalls = 0;
    const refreshCwds: string[] = [];
    const installSources: string[] = [];
    let updateCalls = 0;
    let latestCalls = 0;

    console.log = (...args: unknown[]) => {
      logs.push(args.map((arg) => String(arg)).join(' '));
    };

    process.env.CODEX_HOME = join(cwd, '.codex');

    try {
      await mkdir(join(cwd, '.omx', 'state'), { recursive: true });
      await writeFile(statePath, JSON.stringify({
        last_checked_at: new Date().toISOString(),
        last_seen_latest: '0.14.1',
      }, null, 2));

      const result = await runImmediateUpdate(cwd, {
        resolvePackageManagerOwnership: async () => ({
          ...frozenNpmOwnership,
          packageRoot: join(cwd, 'installed-package'),
          environment: { ...frozenNpmOwnership.environment, CODEX_HOME: join(cwd, '.codex') },
        }),
        getCurrentVersion: async () => '0.14.0',
        fetchLatestVersion: async () => {
          latestCalls += 1;
          return '0.14.1';
        },
        runGlobalUpdate: (installSource) => {
          updateCalls += 1;
          installSources.push(installSource);
          return { ok: true, stderr: '' };
        },
        runSetupRefresh: async (refreshCwd) => {
          setupCalls += 1;
          refreshCwds.push(refreshCwd);
          return { ok: true, stderr: '' };
        },
      });

      assert.equal(result.status, 'updated');
      assert.equal(latestCalls, 1);
      assert.equal(updateCalls, 1);
      assert.deepEqual(installSources, [`${PACKAGE_NAME}@latest`]);
      assert.equal(setupCalls, 1);
      assert.deepEqual(refreshCwds, [cwd]);
      assert.match(logs.join('\n'), /Selected update channel: stable/);
      assert.match(logs.join('\n'), /Install source: oh-my-codex@latest/);
      assert.match(logs.join('\n'), /Running: npm install -g oh-my-codex@latest/);
      assert.match(logs.join('\n'), /Updated stable channel to v0\.14\.1/);

      const stamp = JSON.parse(await readFile(stampPath, 'utf-8')) as {
        installed_version: string;
        setup_completed_version: string;
        setup_completed_package_root: string;
        install_channel: string;
        install_source: string;
        install_revision: string;
      };
      assert.equal(stamp.installed_version, '0.14.1');
      assert.equal(stamp.setup_completed_version, '0.14.1');
      assert.equal(stamp.setup_completed_package_root, join(cwd, 'installed-package'));
    } finally {
      console.log = originalLog;
      if (typeof originalCodexHome === 'string') {
        process.env.CODEX_HOME = originalCodexHome;
      } else {
        delete process.env.CODEX_HOME;
      }
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('force-installs stable and refreshes setup when the expected plugin cache is missing', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-update-now-'));
    const stampPath = join(cwd, '.codex', '.omx', 'install-state.json');
    const originalCodexHome = process.env.CODEX_HOME;
    const originalLog = console.log;
    const logs: string[] = [];
    const installSources: string[] = [];
    let updateCalls = 0;
    let refreshCalls = 0;

    console.log = (...args: unknown[]) => {
      logs.push(args.map((arg) => String(arg)).join(' '));
    };
    process.env.CODEX_HOME = join(cwd, '.codex');

    try {
      const activeRoot = join(cwd, 'installed-package');
      await mkdir(join(cwd, '.omx'), { recursive: true });
      await mkdir(join(cwd, '.codex'), { recursive: true });
      await writeFile(join(cwd, '.omx', 'setup-scope.json'), JSON.stringify({ scope: 'user', installMode: 'plugin' }));
      await writeFile(join(cwd, '.codex', 'config.toml'), `[marketplaces."oh-my-codex-local"]\nsource_type = "local"\nsource = ${JSON.stringify(activeRoot)}\n`);
      await writeUserInstallStamp(
        {
          installed_version: '0.14.0',
          setup_completed_version: '0.14.0',
          setup_completed_package_root: activeRoot,
          install_channel: 'dev',
          install_source: 'preserve-this',
          updated_at: '2026-04-20T00:00:00.000Z',
        },
        stampPath,
      );

      const result = await runImmediateUpdate(cwd, {
        resolvePackageManagerOwnership: async () => ({
          ...frozenNpmOwnership,
          packageRoot: join(cwd, 'installed-package'),
          environment: { ...frozenNpmOwnership.environment, CODEX_HOME: join(cwd, '.codex') },
        }),
        getCurrentVersion: async () => '0.14.0',
        fetchLatestVersion: async () => '0.14.0',
        getInstalledVersionAfterUpdate: async () => '0.14.0',
        runGlobalUpdate: (installSource) => {
          updateCalls += 1;
          installSources.push(installSource);
          return { ok: true, stderr: '' };
        },
        runSetupRefresh: async () => {
          refreshCalls += 1;
          return { ok: true, stderr: '' };
        },
      });

      assert.equal(result.status, 'updated');
      assert.equal(updateCalls, 1);
      assert.equal(refreshCalls, 1);
      assert.deepEqual(installSources, [`${PACKAGE_NAME}@latest`]);
      const stamp = await readUserInstallStamp(stampPath);
      assert.equal(stamp?.setup_completed_version, '0.14.0');
      assert.equal(stamp?.setup_completed_package_root, activeRoot);
      assert.equal(stamp?.install_source, 'oh-my-codex@latest');
      assert.match(logs.join('\n'), /Selected update channel: stable/);
      assert.match(logs.join('\n'), /Running: npm install -g oh-my-codex@latest/);
    } finally {
      console.log = originalLog;
      if (typeof originalCodexHome === 'string') {
        process.env.CODEX_HOME = originalCodexHome;
      } else {
        delete process.env.CODEX_HOME;
      }
      await rm(cwd, { recursive: true, force: true });
    }
  });

  async function createSameVersionPluginFixture(prefix: string) {
    const root = await mkdtemp(join(tmpdir(), prefix));
    const codexHome = join(root, 'codex');
    const cwd = join(root, 'project');
    const packageRoot = process.cwd();
    const stampPath = join(codexHome, '.omx', 'install-state.json');
    const packagedMarketplace = await resolvePackagedOmxMarketplace(packageRoot);
    assert.ok(packagedMarketplace, 'test must run from the packaged repository root');
    const environment = { ...frozenNpmOwnership.environment, CODEX_HOME: codexHome };
    try {
      await mkdir(join(cwd, '.omx'), { recursive: true });
      await mkdir(codexHome, { recursive: true });
      await writeFile(join(cwd, '.omx', 'setup-scope.json'), JSON.stringify({ scope: 'user', installMode: 'plugin', teamMode: 'enabled' }));
      await writeFile(
        join(codexHome, 'config.toml'),
        `[marketplaces."oh-my-codex-local"]\nsource_type = "local"\nsource = ${JSON.stringify(packageRoot)}\n\n[plugins."oh-my-codex@oh-my-codex-local"]\nenabled = true\n`,
      );
      const materialized = await materializePackagedOmxPluginCache(codexHome, packagedMarketplace, { teamMode: 'enabled' });
      assert.equal(materialized.status, 'materialized');
    } catch (error) {
      await rm(root, { recursive: true, force: true });
      throw error;
    }
    return {
      cwd,
      packageRoot,
      stampPath,
      environment,
      cleanup: async () => {
        await rm(root, { recursive: true, force: true });
      },
    };
  }

  it('refreshes setup when a same-version dev install switches to stable', async () => {
    const fixture = await createSameVersionPluginFixture('omx-update-dev-to-stable-');
    try {
      const devStamp: UserInstallStamp = {
        installed_version: '0.31.7',
        setup_completed_version: '0.31.7',
        setup_completed_package_root: fixture.packageRoot,
        install_channel: 'dev',
        install_source: 'github:Yeachan-Heo/oh-my-codex#dev',
        install_revision: '8214377e3c1d',
        dev_base_version: '0.31.6',
        updated_at: '2026-12-28T00:00:00.000Z',
      };
      await writeUserInstallStamp(devStamp, fixture.stampPath);
      assert.equal(
        await needsPluginSetupRefresh(
          fixture.cwd,
          fixture.packageRoot,
          '0.31.7',
          await readUserInstallStamp(fixture.stampPath),
          fixture.environment,
        ),
        false,
      );
      const setupGuidance: Array<SetupRefreshGuidance | undefined> = [];
      const result = await runImmediateUpdate(fixture.cwd, {
        resolvePackageManagerOwnership: async () => ({
          ...frozenNpmOwnership,
          packageRoot: fixture.packageRoot,
          environment: fixture.environment,
        }),
        getCurrentVersion: async () => '0.31.7',
        fetchLatestVersion: async () => '0.31.7',
        getInstalledVersionAfterUpdate: async () => '0.31.7',
        runGlobalUpdate: () => ({ ok: true, stderr: '' }),
        hydrateRuntime: async () => undefined,
        runSetupRefresh: async (_refreshCwd, _refreshOwnership, guidance) => {
          setupGuidance.push(guidance);
          return { ok: true, stderr: '' };
        },
      });

      assert.equal(result.status, 'updated');
      assert.deepEqual(setupGuidance, [{ channel: 'stable', revision: null }]);
      const stamp = await readUserInstallStamp(fixture.stampPath);
      assert.equal(stamp?.install_channel, 'stable');
      assert.equal(stamp?.install_source, 'oh-my-codex@latest');
      assert.equal(stamp?.installed_version, '0.31.7');
      assert.equal(stamp?.setup_completed_version, '0.31.7');
      assert.equal(stamp?.setup_completed_package_root, fixture.packageRoot);
      assert.equal(stamp?.install_revision, undefined);
      assert.equal(stamp?.dev_base_version, undefined);
      assert.equal(Object.hasOwn(stamp ?? {}, 'install_revision'), false);
      assert.equal(Object.hasOwn(stamp ?? {}, 'dev_base_version'), false);
    } finally {
      await fixture.cleanup();
    }
  });

  it('skips setup when a same-version stable install is already current', async () => {
    const fixture = await createSameVersionPluginFixture('omx-update-stable-to-stable-');
    try {
      const stableStamp: UserInstallStamp = {
        installed_version: '0.31.7',
        setup_completed_version: '0.31.7',
        setup_completed_package_root: fixture.packageRoot,
        install_channel: 'stable',
        install_source: 'oh-my-codex@latest',
        updated_at: '2026-12-28T00:00:00.000Z',
      };
      await writeUserInstallStamp(stableStamp, fixture.stampPath);
      assert.equal(
        await needsPluginSetupRefresh(
          fixture.cwd,
          fixture.packageRoot,
          '0.31.7',
          await readUserInstallStamp(fixture.stampPath),
          fixture.environment,
        ),
        false,
      );
      let setupCalls = 0;
      const result = await runImmediateUpdate(fixture.cwd, {
        resolvePackageManagerOwnership: async () => ({
          ...frozenNpmOwnership,
          packageRoot: fixture.packageRoot,
          environment: fixture.environment,
        }),
        getCurrentVersion: async () => '0.31.7',
        fetchLatestVersion: async () => '0.31.7',
        getInstalledVersionAfterUpdate: async () => '0.31.7',
        runGlobalUpdate: () => ({ ok: true, stderr: '' }),
        hydrateRuntime: async () => undefined,
        runSetupRefresh: async () => {
          setupCalls += 1;
          return { ok: true, stderr: '' };
        },
      });

      assert.equal(result.status, 'up-to-date');
      assert.equal(setupCalls, 0);
      const stamp = await readUserInstallStamp(fixture.stampPath);
      assert.equal(stamp?.install_channel, 'stable');
      assert.equal(stamp?.installed_version, '0.31.7');
    } finally {
      await fixture.cleanup();
    }
  });

  it('runs the Codex update after an up-to-date OMX update when --codex is requested', async () => {
    const fixture = await createSameVersionPluginFixture('omx-update-codex-up-to-date-');
    const codexCalls: string[] = [];
    try {
      const stableStamp: UserInstallStamp = {
        installed_version: '0.31.7',
        setup_completed_version: '0.31.7',
        setup_completed_package_root: fixture.packageRoot,
        install_channel: 'stable',
        install_source: 'oh-my-codex@latest',
        updated_at: '2026-12-28T00:00:00.000Z',
      };
      await writeUserInstallStamp(stableStamp, fixture.stampPath);
      const result = await runImmediateUpdate(fixture.cwd, {
        resolvePackageManagerOwnership: async () => ({
          ...frozenNpmOwnership,
          packageRoot: fixture.packageRoot,
          environment: fixture.environment,
        }),
        getCurrentVersion: async () => '0.31.7',
        fetchLatestVersion: async () => '0.31.7',
        getInstalledVersionAfterUpdate: async () => '0.31.7',
        runGlobalUpdate: () => ({ ok: true, stderr: '' }),
        hydrateRuntime: async () => undefined,
        runSetupRefresh: async () => ({ ok: true, stderr: '' }),
        runCodexUpdate: (channel) => {
          codexCalls.push(channel);
          return { ok: true, manualCommand: 'codex update', reason: '' };
        },
      }, { codex: true });

      assert.equal(result.status, 'up-to-date');
      assert.deepEqual(codexCalls, ['stable']);
      assert.equal(result.codex?.ok, true);
    } finally {
      await fixture.cleanup();
    }
  });

  it('runs setup for registration-only drift and stamps the active package root', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-update-registration-drift-'));
    const stampPath = join(cwd, '.codex', '.omx', 'install-state.json');
    const processCodexHome = join(cwd, '.codex');
    const selectedCodexHome = join(cwd, 'selected-codex-home');
    const selectedStampPath = join(selectedCodexHome, '.omx', 'install-state.json');
    const oldHome = process.env.CODEX_HOME;
    const activeRoot = join(cwd, 'installed-package');
    let setupCalls = 0;
    try {
      process.env.CODEX_HOME = processCodexHome;
      await mkdir(join(cwd, '.omx'), { recursive: true });
      await mkdir(processCodexHome, { recursive: true });
      await mkdir(join(processCodexHome, '.omx'), { recursive: true });
      await mkdir(selectedCodexHome, { recursive: true });
      await writeFile(join(cwd, '.omx', 'setup-scope.json'), JSON.stringify({ scope: 'user' }));
      await mkdir(join(processCodexHome, 'prompts'), { recursive: true });
      await writeFile(join(processCodexHome, 'prompts', 'analyst.md'), 'legacy prompt marker');
      await writeFile(join(processCodexHome, 'config.toml'), `[marketplaces."oh-my-codex-local"]\nsource_type = "local"\nsource = ${JSON.stringify(activeRoot)}\n`);
      await writeFile(join(selectedCodexHome, 'config.toml'), `[marketplaces."oh-my-codex-local"]\nsource_type = "local"\nsource = ${JSON.stringify(join(cwd, 'old-package'))}\n`);
      const pluginSnapshot = join(selectedCodexHome, 'plugins', 'cache', 'oh-my-codex-local', 'oh-my-codex', '0.14.0');
      await mkdir(join(pluginSnapshot, '.codex-plugin'), { recursive: true });
      await writeFile(join(pluginSnapshot, '.codex-plugin', 'plugin.json'), JSON.stringify({ name: 'oh-my-codex', version: '0.14.0' }));
      const claimDigest = await computeOmxPluginCacheClaimDigest(pluginSnapshot);
      await writeFile(join(pluginSnapshot, '.omx-complete'), JSON.stringify({ version: '0.14.0', claimDigest }));
      await writeUserInstallStamp({
        installed_version: '0.14.0',
        setup_completed_version: '0.14.0',
        setup_completed_package_root: activeRoot,
        updated_at: '2026-04-20T00:00:00.000Z',
      }, selectedStampPath);
      const processStampSentinel = '{"process_home_stamp":"leave-byte-identical"}\n';
      await writeFile(stampPath, processStampSentinel);
      const selectedEnvironment = { ...frozenNpmOwnership.environment, CODEX_HOME: selectedCodexHome };
      assert.equal(
        await needsPluginSetupRefresh(cwd, activeRoot, '0.14.0', await readUserInstallStamp(selectedStampPath), selectedEnvironment),
        true,
      );
      const result = await runImmediateUpdate(cwd, {
        resolvePackageManagerOwnership: async () => ({
          ...frozenNpmOwnership,
          packageRoot: activeRoot,
          environment: selectedEnvironment,
        }),
        getCurrentVersion: async () => '0.14.0',
        getInstalledVersionAfterUpdate: async () => '0.14.0',
        fetchLatestVersion: async () => '0.14.0',
        runGlobalUpdate: () => ({ ok: true, stderr: '' }),
        runSetupRefresh: async () => {
          setupCalls += 1;
          await writeFile(join(selectedCodexHome, 'config.toml'), `[marketplaces."oh-my-codex-local"]\nsource_type = "local"\nsource = ${JSON.stringify(activeRoot)}\n`);
          return { ok: true, stderr: '' };
        },
      });
      assert.equal(result.status, 'updated');
      assert.equal(setupCalls, 1);
      const stamp = await readUserInstallStamp(selectedStampPath);
      assert.equal(stamp?.setup_completed_version, '0.14.0');
      assert.equal(stamp?.setup_completed_package_root, activeRoot);
      assert.equal(await readFile(stampPath, 'utf8'), processStampSentinel);

      const secondResult = await runImmediateUpdate(cwd, {
        resolvePackageManagerOwnership: async () => ({
          ...frozenNpmOwnership,
          packageRoot: activeRoot,
          environment: selectedEnvironment,
        }),
        getCurrentVersion: async () => '0.14.0',
        getInstalledVersionAfterUpdate: async () => '0.14.0',
        fetchLatestVersion: async () => '0.14.0',
        runGlobalUpdate: () => ({ ok: true, stderr: '' }),
        hydrateRuntime: async () => undefined,
        runSetupRefresh: async () => { setupCalls += 1; return { ok: true, stderr: '' }; },
      });
      assert.equal(secondResult.status, 'updated');
      assert.equal(setupCalls, 2);
      const refreshedStamp = await readUserInstallStamp(selectedStampPath);
      assert.equal(refreshedStamp?.setup_completed_version, '0.14.0');
      assert.equal(refreshedStamp?.setup_completed_package_root, activeRoot);
      assert.equal(await readFile(stampPath, 'utf8'), processStampSentinel);
    } finally {
      if (oldHome === undefined) delete process.env.CODEX_HOME;
      else process.env.CODEX_HOME = oldHome;
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('surfaces EISDIR on the same-version update path without setup or setup-stamp changes', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-update-unreadable-config-'));
    const stampPath = join(cwd, '.codex', '.omx', 'install-state.json');
    const oldHome = process.env.CODEX_HOME;
    const activeRoot = join(cwd, 'installed-package');
    let setupCalls = 0;
    const original = {
      installed_version: '0.14.0',
      setup_completed_version: '0.14.0',
      setup_completed_package_root: activeRoot,
      updated_at: '2026-04-20T00:00:00.000Z',
    };
    try {
      process.env.CODEX_HOME = join(cwd, '.codex');
      await mkdir(join(cwd, '.omx'), { recursive: true });
      await mkdir(join(cwd, '.codex'), { recursive: true });
      await writeFile(join(cwd, '.omx', 'setup-scope.json'), JSON.stringify({ scope: 'user', installMode: 'plugin' }));
      await mkdir(join(cwd, '.codex', 'config.toml'), { recursive: true });
      await writeUserInstallStamp(original, stampPath);
      await assert.rejects(runImmediateUpdate(cwd, {
        resolvePackageManagerOwnership: async () => ({
          ...frozenNpmOwnership,
          packageRoot: activeRoot,
          environment: { ...frozenNpmOwnership.environment, CODEX_HOME: join(cwd, '.codex') },
        }),
        getCurrentVersion: async () => '0.14.0',
        getInstalledVersionAfterUpdate: async () => '0.14.0',
        fetchLatestVersion: async () => '0.14.0',
        runGlobalUpdate: () => ({ ok: true, stderr: '' }),
        runSetupRefresh: async () => { setupCalls += 1; return { ok: true, stderr: '' }; },
      }), /Cannot read setup config .*EISDIR/);
      assert.equal(setupCalls, 0);
      assert.deepEqual(await readUserInstallStamp(stampPath), original);
    } finally {
      if (oldHome === undefined) delete process.env.CODEX_HOME;
      else process.env.CODEX_HOME = oldHome;
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('uses stable as a rollback path while preserving persisted setup preferences', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-update-now-'));
    const stampPath = join(cwd, '.codex', '.omx', 'install-state.json');
    const originalCodexHome = process.env.CODEX_HOME;
    const originalLog = console.log;
    const logs: string[] = [];
    const installSources: string[] = [];
    const setupArgs = resolveSetupRefreshArgs;
    let refreshCalls = 0;

    console.log = (...args: unknown[]) => {
      logs.push(args.map((arg) => String(arg)).join(' '));
    };
    process.env.CODEX_HOME = join(cwd, '.codex');

    try {
      await writeUserInstallStamp(
        {
          installed_version: '0.14.0',
          setup_completed_version: '0.13.9',
          updated_at: '2026-04-20T00:00:00.000Z',
        },
        stampPath,
      );
      await mkdir(join(cwd, '.omx'), { recursive: true });
      await writeFile(
        join(cwd, '.omx', 'setup-scope.json'),
        JSON.stringify({ scope: 'user', installMode: 'plugin', mcpMode: 'none', teamMode: 'disabled' }, null, 2),
      );

      const result = await runImmediateUpdate(cwd, {
        resolvePackageManagerOwnership: async () => ({ ...frozenNpmOwnership, packageRoot: join(cwd, 'installed-package') }),
        getCurrentVersion: async () => '0.14.0',
        fetchLatestVersion: async () => '0.14.0',
        runGlobalUpdate: (installSource) => {
          installSources.push(installSource);
          return { ok: true, stderr: '', revision: '1234567890ab' };
        },
        runSetupRefresh: async () => {
          refreshCalls += 1;
          assert.deepEqual(await setupArgs(cwd), [
            'setup',
            '--scope',
            'user',
            '--plugin',
            '--mcp',
            'none',
            '--disable-team',
          ]);
          return { ok: true, stderr: '' };
        },
      }, { channel: 'stable' });

      assert.equal(result.status, 'updated');
      assert.deepEqual(installSources, [`${PACKAGE_NAME}@latest`]);
      assert.equal(refreshCalls, 1);
      assert.match(logs.join('\n'), /Selected update channel: stable/);
      assert.match(logs.join('\n'), /Install source: oh-my-codex@latest/);

      const stamp = JSON.parse(await readFile(stampPath, 'utf-8')) as {
        installed_version: string;
        setup_completed_version: string;
        install_channel: string;
        install_source: string;
        install_revision: string;
        setup_completed_package_root: string;
      };
      assert.equal(stamp.installed_version, '0.14.0');
      assert.equal(stamp.setup_completed_version, '0.14.0');
      assert.equal(stamp.setup_completed_package_root, join(cwd, 'installed-package'));
    } finally {
      console.log = originalLog;
      if (typeof originalCodexHome === 'string') {
        process.env.CODEX_HOME = originalCodexHome;
      } else {
        delete process.env.CODEX_HOME;
      }
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('installs the upstream dev branch without implying npm latest', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-update-now-dev-'));
    const stampPath = join(cwd, '.codex', '.omx', 'install-state.json');
    const originalCodexHome = process.env.CODEX_HOME;
    const originalLog = console.log;
    const logs: string[] = [];
    const installSources: string[] = [];
    let latestCalls = 0;
    let refreshCalls = 0;

    console.log = (...args: unknown[]) => {
      logs.push(args.map((arg) => String(arg)).join(' '));
    };
    process.env.CODEX_HOME = join(cwd, '.codex');

    try {
      const result = await runImmediateUpdate(cwd, {
        resolvePackageManagerOwnership: async () => ({ ...frozenNpmOwnership, packageRoot: join(cwd, 'installed-package') }),
        getCurrentVersion: async () => '0.14.0',
        fetchLatestVersion: async () => {
          latestCalls += 1;
          return '0.14.0';
        },
        runGlobalUpdate: (installSource) => {
          installSources.push(installSource);
          return { ok: true, stderr: '', revision: '1234567890ab' };
        },
        runSetupRefresh: async () => {
          refreshCalls += 1;
          return { ok: true, stderr: '' };
        },
        getInstalledVersionAfterUpdate: async () => '0.15.0',
        getInstalledRevisionAfterUpdate: async () => null,
      }, { channel: 'dev' });

      assert.equal(result.status, 'updated');
      assert.equal(latestCalls, 1);
      assert.equal(refreshCalls, 1);
      assert.deepEqual(installSources, ['github:Yeachan-Heo/oh-my-codex#dev']);
      assert.match(logs.join('\n'), /Selected update channel: dev/);
      assert.match(logs.join('\n'), /Install source: github:Yeachan-Heo\/oh-my-codex#dev/);
      assert.match(logs.join('\n'), /Running: clone dev branch, run prepack, then npm install -g the packed tarball/);
      assert.match(logs.join('\n'), /start a new Codex session if \/skills still shows stale OMX plugin skill metadata/);
      assert.doesNotMatch(logs.join('\n'), /dev.*oh-my-codex@latest/i);

      const stamp = JSON.parse(await readFile(stampPath, 'utf-8')) as {
        installed_version: string;
        setup_completed_version: string;
        install_channel: string;
        install_source: string;
        install_revision: string;
        dev_base_version: string;
        setup_completed_package_root: string;
      };
      assert.equal(stamp.installed_version, '0.15.0');
      assert.equal(stamp.setup_completed_version, '0.15.0');
      assert.equal(stamp.install_channel, 'dev');
      assert.equal(stamp.install_source, 'github:Yeachan-Heo/oh-my-codex#dev');
      assert.equal(stamp.install_revision, '1234567890ab');
      assert.equal(stamp.dev_base_version, '0.15.0');
      assert.equal(stamp.setup_completed_package_root, join(cwd, 'installed-package'));
    } finally {
      console.log = originalLog;
      if (typeof originalCodexHome === 'string') {
        process.env.CODEX_HOME = originalCodexHome;
      } else {
        delete process.env.CODEX_HOME;
      }
      await rm(cwd, { recursive: true, force: true });
    }
  });


  it('records the latest release as dev display baseline when dev package.json lags behind', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-update-now-dev-baseline-'));
    const stampPath = join(cwd, '.codex', '.omx', 'install-state.json');
    const originalCodexHome = process.env.CODEX_HOME;
    process.env.CODEX_HOME = join(cwd, '.codex');

    try {
      const result = await runImmediateUpdate(cwd, {
        resolvePackageManagerOwnership: async () => ({ ...frozenNpmOwnership, packageRoot: join(cwd, 'installed-package') }),
        getCurrentVersion: async () => '0.18.10',
        fetchLatestVersion: async () => '0.18.11',
        runGlobalUpdate: () => ({ ok: true, stderr: '', revision: '4dd0f6455772' }),
        runSetupRefresh: async () => ({ ok: true, stderr: '' }),
        getInstalledVersionAfterUpdate: async () => '0.18.10',
        getInstalledRevisionAfterUpdate: async () => null,
      }, { channel: 'dev' });

      assert.equal(result.status, 'updated');
      const stamp = JSON.parse(await readFile(stampPath, 'utf-8')) as {
        installed_version: string;
        setup_completed_version: string;
        install_channel: string;
        install_revision: string;
        dev_base_version: string;
        setup_completed_package_root: string;
      };
      assert.equal(stamp.installed_version, '0.18.10');
      assert.equal(stamp.setup_completed_version, '0.18.10');
      assert.equal(stamp.install_channel, 'dev');
      assert.equal(stamp.install_revision, '4dd0f6455772');
      assert.equal(stamp.dev_base_version, '0.18.11');
      assert.equal(stamp.setup_completed_package_root, join(cwd, 'installed-package'));
    } finally {
      if (typeof originalCodexHome === 'string') {
        process.env.CODEX_HOME = originalCodexHome;
      } else {
        delete process.env.CODEX_HOME;
      }
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('continues explicit update when update-check state cannot be written', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-update-now-'));
    const originalCodexHome = process.env.CODEX_HOME;
    const originalLog = console.log;
    const logs: string[] = [];
    let updateCalls = 0;
    let refreshCalls = 0;

    console.log = (...args: unknown[]) => {
      logs.push(args.map((arg) => String(arg)).join(' '));
    };
    process.env.CODEX_HOME = join(cwd, '.codex');

    try {
      const result = await runImmediateUpdate(cwd, {
        resolvePackageManagerOwnership: async () => ({ ...frozenNpmOwnership, packageRoot: join(cwd, 'installed-package') }),
        getCurrentVersion: async () => '0.14.0',
        fetchLatestVersion: async () => '0.14.1',
        writeUpdateState: async () => {
          throw new Error('EACCES');
        },
        runGlobalUpdate: () => {
          updateCalls += 1;
          return { ok: true, stderr: '' };
        },
        runSetupRefresh: async () => {
          refreshCalls += 1;
          return { ok: true, stderr: '' };
        },
      });

      assert.equal(result.status, 'updated');
      assert.equal(updateCalls, 1);
      assert.equal(refreshCalls, 1);
      assert.match(logs.join('\n'), /Updated stable channel to v0\.14\.1/);
    } finally {
      console.log = originalLog;
      if (typeof originalCodexHome === 'string') {
        process.env.CODEX_HOME = originalCodexHome;
      } else {
        delete process.env.CODEX_HOME;
      }
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('fails without writing the success stamp when the fresh setup handoff fails', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-update-now-'));
    const stampPath = join(cwd, '.codex', '.omx', 'install-state.json');
    const originalCodexHome = process.env.CODEX_HOME;
    const originalLog = console.log;
    const logs: string[] = [];
    let refreshCalls = 0;

    console.log = (...args: unknown[]) => {
      logs.push(args.map((arg) => String(arg)).join(' '));
    };

    process.env.CODEX_HOME = join(cwd, '.codex');

    try {
      const oldStamp = {
        installed_version: '0.13.9',
        setup_completed_version: '0.13.8',
        setup_completed_package_root: join(cwd, 'old-package-root'),
        updated_at: '2026-12-27T00:00:00.000Z',
      } satisfies UserInstallStamp;
      await writeUserInstallStamp(oldStamp, stampPath);
      const result = await runImmediateUpdate(cwd, {
        resolvePackageManagerOwnership: async () => ({ ...frozenNpmOwnership, packageRoot: join(cwd, 'new-package-root') }),
        getCurrentVersion: async () => '0.14.0',
        fetchLatestVersion: async () => '0.14.1',
        runGlobalUpdate: () => ({ ok: true, stderr: '' }),
        runSetupRefresh: async () => {
          refreshCalls += 1;
          return { ok: false, stderr: 'updated setup exited 17' };
        },
      });

      assert.equal(result.status, 'failed');
      assert.equal(refreshCalls, 1);
      assert.match(logs.join('\n'), /Update installed, but the setup refresh failed/);
      assert.deepEqual(await readUserInstallStamp(stampPath), oldStamp);
    } finally {
      console.log = originalLog;
      if (typeof originalCodexHome === 'string') {
        process.env.CODEX_HOME = originalCodexHome;
      } else {
        delete process.env.CODEX_HOME;
      }
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('repairs a rootless legacy setup stamp and skips refresh on the next freshness check', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-update-legacy-rootless-'));
    const codexHome = join(cwd, 'codex-home');
    const packageRoot = join(cwd, 'active-package');
    const stampPath = join(codexHome, '.omx', 'install-state.json');
    const configPath = join(codexHome, 'config.toml');
    const originalCodexHome = process.env.CODEX_HOME;
    const originalLog = console.log;
    const logs: string[] = [];
    let refreshCalls = 0;
    let updateCalls = 0;

    console.log = (...args: unknown[]) => logs.push(args.map((arg) => String(arg)).join(' '));
    process.env.CODEX_HOME = codexHome;
    try {
      await mkdir(join(cwd, '.omx'), { recursive: true });
      await mkdir(codexHome, { recursive: true });
      await writeFile(join(cwd, '.omx', 'setup-scope.json'), JSON.stringify({ scope: 'user', installMode: 'plugin' }));
      await writeFile(configPath, `[marketplaces.\"oh-my-codex-local\"]\nsource_type = \"local\"\nsource = ${JSON.stringify(packageRoot)}\n`);
      await writeUserInstallStamp({
        installed_version: '0.31.7',
        setup_completed_version: '0.31.7',
        updated_at: '2026-12-28T00:00:00.000Z',
      }, stampPath);
      assert.equal(await needsPluginSetupRefresh(cwd, packageRoot, '0.31.7', await readUserInstallStamp(stampPath)), true);

      const result = await runImmediateUpdate(cwd, {
        resolvePackageManagerOwnership: async () => ({ ...frozenNpmOwnership, packageRoot }),
        getCurrentVersion: async () => '0.31.7',
        fetchLatestVersion: async () => '0.31.7',
        runGlobalUpdate: () => {
          updateCalls += 1;
          return { ok: true, stderr: '' };
        },
        getInstalledVersionAfterUpdate: async () => '0.31.7',
        hydrateRuntime: async () => undefined,
        runSetupRefresh: async () => {
          refreshCalls += 1;
          return { ok: true, stderr: '' };
        },
      });

      assert.equal(result.status, 'updated', logs.join('\n'));
      assert.equal(updateCalls, 1);
      assert.equal(refreshCalls, 1);
      const repairedStamp = await readUserInstallStamp(stampPath);
      assert.equal(repairedStamp?.setup_completed_version, '0.31.7');
      assert.equal(repairedStamp?.setup_completed_package_root, packageRoot);
      assert.equal(await needsPluginSetupRefresh(cwd, packageRoot, '0.31.7', repairedStamp), true);
      assert.match(logs.join('\n'), /Updated stable channel to v0\.31\.7/);
    } finally {
      console.log = originalLog;
      if (typeof originalCodexHome === 'string') process.env.CODEX_HOME = originalCodexHome;
      else delete process.env.CODEX_HOME;
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('does not advance setup provenance when explicit update has no validated active package root', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-update-missing-package-root-'));
    const stampPath = join(cwd, '.codex', '.omx', 'install-state.json');
    const originalCodexHome = process.env.CODEX_HOME;
    const originalLog = console.log;
    const logs: string[] = [];
    let refreshCalls = 0;

    console.log = (...args: unknown[]) => {
      logs.push(args.map((arg) => String(arg)).join(' '));
    };
    process.env.CODEX_HOME = join(cwd, '.codex');

    try {
      const oldStamp = {
        installed_version: '0.13.9',
        setup_completed_version: '0.13.8',
        setup_completed_package_root: join(cwd, 'old-package-root'),
        updated_at: '2026-12-27T00:00:00.000Z',
      } satisfies UserInstallStamp;
      await writeUserInstallStamp(oldStamp, stampPath);

      const result = await runImmediateUpdate(cwd, {
        resolvePackageManagerOwnership: async () => ({ ...frozenNpmOwnership, packageRoot: '' }),
        getCurrentVersion: async () => '0.14.0',
        fetchLatestVersion: async () => '0.14.1',
        runGlobalUpdate: () => ({ ok: true, stderr: '' }),
        runSetupRefresh: async (_refreshCwd, ownership) => {
          refreshCalls += 1;
          assert.equal(ownership?.packageRoot, '', 'the empty ownership root must stay unknown');
          return { ok: true, stderr: '' };
        },
      });

      assert.equal(result.status, 'failed');
      assert.equal(refreshCalls, 1);
      assert.match(logs.join('\n'), /validated active package root is unavailable; setup provenance was not stamped/);
      assert.deepEqual(await readUserInstallStamp(stampPath), oldStamp);
      assert.notEqual((await readUserInstallStamp(stampPath))?.setup_completed_package_root, cwd);
    } finally {
      console.log = originalLog;
      if (typeof originalCodexHome === 'string') {
        process.env.CODEX_HOME = originalCodexHome;
      } else {
        delete process.env.CODEX_HOME;
      }
      await rm(cwd, { recursive: true, force: true });
    }
  });
});

describe('runImmediateUpdate failure diagnostics', () => {
  it('reports npm stderr when explicit update fails', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-update-now-'));
    const originalLog = console.log;
    const logs: string[] = [];
    let refreshCalls = 0;

    console.log = (...args: unknown[]) => {
      logs.push(args.map((arg) => String(arg)).join(' '));
    };

    try {
      const result = await runImmediateUpdate(cwd, {
        getCurrentVersion: async () => '0.14.0',
        fetchLatestVersion: async () => '0.14.1',
        runGlobalUpdate: () => ({ ok: false, stderr: 'EPERM: file is locked\nmore detail' }),
        runSetupRefresh: async () => {
          refreshCalls += 1;
          return { ok: true, stderr: '' };
        },
      });

      assert.equal(result.status, 'failed');
      assert.equal(refreshCalls, 0);
      assert.match(logs.join('\n'), /Update failed while running the selected npm transaction \(npm install -g oh-my-codex@latest\)/);
      assert.match(logs.join('\n'), /npm stderr: EPERM: file is locked/);
      assert.match(logs.join('\n'), /ownership-safe recovery command: omx update/);
    } finally {
      console.log = originalLog;
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('refuses an explicit update on an unowned working-tree build instead of demanding a reinstall', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-worktree-update-'));
    const originalLog = console.log;
    const logs: string[] = [];
    let latestCalls = 0;

    console.log = (...args: unknown[]) => {
      logs.push(args.map((arg) => String(arg)).join(' '));
    };

    try {
      const result = await runImmediateUpdate(cwd, {
        getCurrentVersion: async () => '0.14.0',
        fetchLatestVersion: async () => {
          latestCalls += 1;
          return '0.14.1';
        },
        isWorkingTreeInstall: () => true,
        resolvePackageManagerOwnership: async () => null,
      });

      assert.equal(result.status, 'skipped');
      assert.equal(latestCalls, 0);
      assert.match(logs.join('\n'), /runs from a working tree/);
      assert.doesNotMatch(logs.join('\n'), /Reinstall OMX globally/);
    } finally {
      console.log = originalLog;
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('runs the Codex update after a skipped OMX update when --codex is requested', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-update-codex-skipped-'));
    const codexCalls: string[] = [];
    const logs: string[] = [];
    const originalLog = console.log;
    console.log = (...args: unknown[]) => {
      logs.push(args.map((arg) => String(arg)).join(' '));
    };
    try {
      const result = await runImmediateUpdate(cwd, {
        isWorkingTreeInstall: () => true,
        resolvePackageManagerOwnership: async () => null,
        runCodexUpdate: (channel) => {
          codexCalls.push(channel);
          return {
            ok: true,
            manualCommand: channel === 'dev' ? 'npm install -g @openai/codex@alpha' : 'codex update',
            reason: '',
          };
        },
      }, { codex: true });

      assert.equal(result.status, 'skipped');
      assert.deepEqual(codexCalls, ['stable']);
      assert.deepEqual(result.codex, { ok: true, manualCommand: 'codex update' });
      assert.match(logs.join('\n'), /\[omx\] Running: codex update/);
      assert.match(logs.join('\n'), /Codex CLI update completed with: codex update/);
    } finally {
      console.log = originalLog;
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('passes the dev channel to the Codex runner when --dev --codex is requested', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-update-codex-dev-'));
    const codexCalls: string[] = [];
    const logs: string[] = [];
    const originalLog = console.log;
    console.log = (...args: unknown[]) => {
      logs.push(args.map((arg) => String(arg)).join(' '));
    };
    try {
      const result = await runImmediateUpdate(cwd, {
        isWorkingTreeInstall: () => true,
        resolvePackageManagerOwnership: async () => null,
        runCodexUpdate: (channel) => {
          codexCalls.push(channel);
          return {
            ok: true,
            manualCommand: 'npm install -g @openai/codex@alpha',
            reason: '',
          };
        },
      }, { channel: 'dev', codex: true });

      assert.equal(result.status, 'skipped');
      assert.deepEqual(codexCalls, ['dev']);
      assert.deepEqual(result.codex, {
        ok: true,
        manualCommand: 'npm install -g @openai/codex@alpha',
      });
      assert.match(logs.join('\n'), /\[omx\] Running: npm install -g @openai\/codex@alpha/);
    } finally {
      console.log = originalLog;
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('never calls the Codex runner without --codex or when the OMX update fails', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-update-codex-not-called-'));
    let codexCalls = 0;
    try {
      const skipped = await runImmediateUpdate(cwd, {
        isWorkingTreeInstall: () => true,
        resolvePackageManagerOwnership: async () => null,
        runCodexUpdate: () => {
          codexCalls += 1;
          return { ok: true, manualCommand: 'codex update', reason: '' };
        },
      });
      assert.equal(skipped.status, 'skipped');
      assert.equal(skipped.codex, undefined);
      assert.equal(codexCalls, 0);

      const failed = await runImmediateUpdate(cwd, {
        isWorkingTreeInstall: () => false,
        resolvePackageManagerOwnership: async () => null,
        runCodexUpdate: () => {
          codexCalls += 1;
          return { ok: true, manualCommand: 'codex update', reason: '' };
        },
      }, { codex: true });
      assert.equal(failed.status, 'failed');
      assert.equal(failed.codex, undefined);
      assert.equal(codexCalls, 0);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('reports Codex failure after a completed OMX update and keeps the update', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-update-codex-failure-'));
    const codexHome = join(cwd, 'codex-home');
    const packageRoot = join(cwd, 'installed-package');
    const stampPath = join(codexHome, '.omx', 'install-state.json');
    const originalCodexHome = process.env.CODEX_HOME;
    const originalLog = console.log;
    const logs: string[] = [];
    process.env.CODEX_HOME = codexHome;
    console.log = (...args: unknown[]) => {
      logs.push(args.map((arg) => String(arg)).join(' '));
    };
    try {
      const result = await runImmediateUpdate(cwd, {
        resolvePackageManagerOwnership: async () => ({
          ...frozenNpmOwnership,
          packageRoot,
          environment: { ...frozenNpmOwnership.environment, CODEX_HOME: codexHome },
        }),
        isWorkingTreeInstall: () => false,
        getCurrentVersion: async () => '0.14.0',
        fetchLatestVersion: async () => '0.14.1',
        runGlobalUpdate: () => ({ ok: true, stderr: '' }),
        hydrateRuntime: async () => undefined,
        runSetupRefresh: async () => ({ ok: true, stderr: '' }),
        runCodexUpdate: (_channel): RunCodexUpdateResult => ({
          ok: false,
          manualCommand: 'codex update',
          reason: 'exited with status 9',
        }),
      }, { codex: true });

      assert.equal(result.status, 'updated');
      assert.deepEqual(result.codex, {
        ok: false,
        manualCommand: 'codex update',
        reason: 'exited with status 9',
      });
      assert.match(logs.join('\n'), /\[omx\] Running: codex update/);
      assert.match(logs.join('\n'), /Warning: failed to update Codex CLI \(exited with status 9\)\. Run `codex update` manually/);
      assert.match(logs.join('\n'), /completed oh-my-codex update was kept/);
      const stamp = await readUserInstallStamp(stampPath);
      assert.equal(stamp?.installed_version, '0.14.1');
    } finally {
      console.log = originalLog;
      if (typeof originalCodexHome === 'string') process.env.CODEX_HOME = originalCodexHome;
      else delete process.env.CODEX_HOME;
      await rm(cwd, { recursive: true, force: true });
    }
  });
});

describe('runCodexUpdate', () => {
  type Spawn = typeof import('node:child_process').spawnSync;
  const ok = { status: 0, signal: null, error: undefined, stdout: '', stderr: '', output: [null, '', ''], pid: 0 };

  it('runs codex update for stable and npm install -g @openai/codex@alpha for dev with inherited stdio', () => {
    assert.deepEqual(resolveCodexUpdateCommand('stable'), {
      command: 'codex',
      args: ['update'],
      manualCommand: 'codex update',
    });
    assert.deepEqual(resolveCodexUpdateCommand('dev'), {
      command: 'npm',
      args: ['install', '-g', '@openai/codex@alpha'],
      manualCommand: 'npm install -g @openai/codex@alpha',
    });

    const calls: Array<{ command: string; args: string[]; options: Record<string, unknown> }> = [];
    const stable = runCodexUpdate('stable', ((command: string, args: readonly string[], options: Record<string, unknown>) => {
      calls.push({ command, args: [...args], options });
      return { ...ok };
    }) as unknown as Spawn, 'linux');
    assert.deepEqual(calls.map(({ command, args }) => ({ command, args })), [{ command: 'codex', args: ['update'] }]);
    assert.equal(calls[0]?.options.stdio, 'inherit');
    assert.equal(Object.hasOwn(calls[0]?.options ?? {}, 'timeout'), false);
    assert.equal(stable.ok, true);
    assert.equal(stable.manualCommand, 'codex update');

    calls.length = 0;
    const dev = runCodexUpdate('dev', ((command: string, args: readonly string[], options: Record<string, unknown>) => {
      calls.push({ command, args: [...args], options });
      return { ...ok };
    }) as unknown as Spawn, 'linux');
    assert.deepEqual(calls.map(({ command, args }) => ({ command, args })), [
      { command: 'npm', args: ['install', '-g', '@openai/codex@alpha'] },
    ]);
    assert.equal(calls[0]?.options.stdio, 'inherit');
    assert.equal(Object.hasOwn(calls[0]?.options ?? {}, 'timeout'), false);
    assert.equal(dev.ok, true);
    assert.equal(dev.manualCommand, 'npm install -g @openai/codex@alpha');
  });

  it('treats a missing program as failure and names the manual command', () => {
    const result = runCodexUpdate('stable', (() => ({
      ...ok,
      status: null,
      error: Object.assign(new Error('spawn codex ENOENT'), { code: 'ENOENT' }),
    })) as unknown as Spawn, 'linux');
    assert.equal(result.ok, false);
    assert.match(result.reason, /ENOENT/);
    const warning = formatCodexUpdateFailure(result, 'updated');
    assert.match(warning, /Warning: failed to update Codex CLI/);
    assert.match(warning, /Run `codex update` manually/);
    assert.match(warning, /completed oh-my-codex update was kept/);
    assert.doesNotMatch(formatCodexUpdateFailure(result, 'skipped'), /kept/);
    assert.doesNotMatch(formatCodexUpdateFailure(result, 'up-to-date'), /kept/);
  });

  it('treats non-zero exit and signal as failure with the channel manual command', () => {
    const nonZero = runCodexUpdate('dev', (() => ({
      ...ok,
      status: 7,
    })) as unknown as Spawn, 'linux');
    assert.equal(nonZero.ok, false);
    assert.match(nonZero.reason, /exited with status 7/);
    const devWarning = formatCodexUpdateFailure(nonZero, 'updated');
    assert.match(devWarning, /Run `npm install -g @openai\/codex@alpha` manually/);
    assert.match(devWarning, /completed oh-my-codex update was kept/);
    assert.doesNotMatch(formatCodexUpdateFailure(nonZero, 'skipped'), /kept/);

    const signaled = runCodexUpdate('stable', (() => ({
      ...ok,
      status: null,
      signal: 'SIGTERM',
    })) as unknown as Spawn, 'linux');
    assert.equal(signaled.ok, false);
    assert.match(signaled.reason, /SIGTERM/);
    const signalWarning = formatCodexUpdateFailure(signaled, 'updated');
    assert.match(signalWarning, /Run `codex update` manually/);
    assert.match(signalWarning, /completed oh-my-codex update was kept/);
  });
});

it('reports the outcome of an immediate update in the CLI exit status', async (t) => {
  const cwd = await mkdtemp(join(tmpdir(), 'omx-update-cli-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const globalRoot = join(cwd, 'node_modules');
  const packageRoot = join(globalRoot, PACKAGE_NAME);
  const dist = fileURLToPath(new URL('../../', import.meta.url));
  await mkdir(packageRoot, { recursive: true });
  await cp(dist, join(packageRoot, 'dist'), {
    recursive: true,
    filter: (path) => !path.split(/[\\/]/).includes('__tests__') && !/\.(?:map|ts)$/.test(path),
  });
  await symlink(join(dirname(dist), 'node_modules'), join(packageRoot, 'node_modules'), 'junction');

  const cli = join(packageRoot, 'dist', 'cli', 'omx.js');
  const manifest = join(packageRoot, 'package.json');
  const npm = join(cwd, 'npm-double.cjs');
  const setup = join(packageRoot, 'setup-double.cjs');
  const registry = join(cwd, 'registry-double.mjs');
  await writeFile(registry, `
    globalThis.fetch = async (url) => {
      if (String(url) === 'https://registry.npmjs.org/oh-my-codex/latest') {
        return Response.json({ version: '1.0.1' });
      }
      return new Response(null, { status: 404 });
    };
  `);

  for (const { name, installExit, setupExit, expectedExit, diagnostic } of [
    { name: 'install failure', installExit: 13, setupExit: 0, expectedExit: 1, diagnostic: /npm stderr: fixture install denied/ },
    { name: 'setup failure', installExit: 0, setupExit: 17, expectedExit: 1, diagnostic: /Run `omx setup` with the new install.*exited with status 17/ },
    { name: 'success', installExit: 0, setupExit: 0, expectedExit: 0, diagnostic: /Updated stable channel to v1\.0\.1/ },
  ]) {
    await t.test(name, async () => {
      const pkg = { name: PACKAGE_NAME, type: 'module', version: '1.0.0', bin: { omx: 'dist/cli/omx.js' } };
      await writeFile(manifest, JSON.stringify(pkg));
      const installedManifest = JSON.stringify({ ...pkg, version: '1.0.1', bin: { omx: 'setup-double.cjs' } });
      await writeFile(npm, `
        const fs = require('node:fs');
        const args = process.argv.slice(2);
        if (args.join(' ') === 'root -g') console.log(${JSON.stringify(globalRoot)});
        else if (args.join(' ') === 'prefix -g') console.log(${JSON.stringify(cwd)});
        else if (args[0] === 'install' && args.includes('oh-my-codex@latest')) {
          if (${installExit}) {
            console.error('fixture install denied');
            process.exitCode = ${installExit};
          } else {
            fs.writeFileSync(${JSON.stringify(manifest)}, ${JSON.stringify(installedManifest)});
          }
        } else throw new Error('Unexpected npm arguments: ' + args.join(' '));
      `);
      await writeFile(setup, `
        if (process.argv[2] !== 'setup') throw new Error('Expected the setup command');
        console.log('fixture setup invoked');
        process.exitCode = ${setupExit};
      `);

      const child = spawnSync(process.execPath, ['--import', pathToFileURL(registry).href, cli, 'update'], {
        cwd,
        env: {
          CODEX_HOME: join(cwd, name),
          HOME: cwd,
          USERPROFILE: cwd,
          SystemRoot: process.env.SystemRoot,
          PATH: cwd,
          npm_execpath: npm,
        },
        encoding: 'utf8',
        timeout: 15_000,
      });
      const output = child.stdout + child.stderr;
      assert.ifError(child.error);
      assert.match(output, diagnostic);
      assert.equal(output.includes('fixture setup invoked'), installExit === 0, output);
      assert.equal(child.status, expectedExit, output);
    });
  }
});


it('handles omx update --codex with isolated stub binaries', async (t) => {
  const cwd = await mkdtemp(join(tmpdir(), 'omx-update-codex-cli-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const globalRoot = join(cwd, 'node_modules');
  const packageRoot = join(globalRoot, PACKAGE_NAME);
  const dist = fileURLToPath(new URL('../../', import.meta.url));
  await mkdir(packageRoot, { recursive: true });
  await cp(dist, join(packageRoot, 'dist'), {
    recursive: true,
    filter: (path) => !path.split(/[\\/]/).includes('__tests__') && !/\.(?:map|ts)$/.test(path),
  });
  await symlink(join(dirname(dist), 'node_modules'), join(packageRoot, 'node_modules'), 'junction');

  const cli = join(packageRoot, 'dist', 'cli', 'omx.js');
  const manifest = join(packageRoot, 'package.json');
  const npm = join(cwd, 'npm-double.cjs');
  const setup = join(packageRoot, 'setup-double.cjs');
  const registry = join(cwd, 'registry-double.mjs');
  const failMarker = join(cwd, 'fail-install');
  const codexLog = join(cwd, 'codex-invocations.jsonl');
  const codexHome = join(cwd, 'codex-home');
  const binDir = join(cwd, 'bin');
  await mkdir(binDir, { recursive: true });

  const pkg = { name: PACKAGE_NAME, type: 'module', version: '1.0.0', bin: { omx: 'dist/cli/omx.js' } };
  const installedManifest = JSON.stringify({ ...pkg, version: '1.0.1', bin: { omx: 'setup-double.cjs' } });
  await writeFile(registry, `
    globalThis.fetch = async (url) => {
      if (String(url) === 'https://registry.npmjs.org/oh-my-codex/latest') {
        return Response.json({ version: '1.0.1' });
      }
      return new Response(null, { status: 404 });
    };
  `);
  await writeFile(npm, `
    const fs = require('node:fs');
    const args = process.argv.slice(2);
    if (args.join(' ') === 'root -g') console.log(${JSON.stringify(globalRoot)});
    else if (args.join(' ') === 'prefix -g') console.log(${JSON.stringify(cwd)});
    else if (args[0] === 'install' && args.includes('oh-my-codex@latest')) {
      if (fs.existsSync(${JSON.stringify(failMarker)})) {
        console.error('fixture install denied');
        process.exitCode = 13;
      } else {
        fs.writeFileSync(${JSON.stringify(manifest)}, ${JSON.stringify(installedManifest)});
      }
    } else {
      console.error('Unexpected npm arguments: ' + args.join(' '));
      process.exitCode = 95;
    }
  `);
  await writeFile(setup, `
    if (process.argv[2] !== 'setup') throw new Error('Expected the setup command');
    console.log('fixture setup invoked');
  `);

  // Only stub programs are on PATH; the real host codex/npm cannot be reached.
  await writeFile(join(binDir, 'npm'), '#!/bin/sh\necho unexpected PATH npm invocation >&2\nexit 97\n');
  await chmod(join(binDir, 'npm'), 0o755);
  await writeFile(join(binDir, 'npm.cmd'), '@echo unexpected PATH npm invocation 1>&2\r\n@exit /b 97\r\n');
  const codexJs = join(cwd, 'codex-double.cjs');
  await writeFile(codexJs, `
    const fs = require('node:fs');
    fs.appendFileSync(process.env.FAKE_CODEX_LOG, JSON.stringify({ args: process.argv.slice(2) }) + '\\n');
    console.log('fixture-codex-output');
    if (process.env.FAKE_CODEX_SIGNAL) process.kill(process.pid, process.env.FAKE_CODEX_SIGNAL);
    if (process.env.FAKE_CODEX_EXIT) process.exitCode = Number(process.env.FAKE_CODEX_EXIT);
  `);
  const codexPosix = join(binDir, 'codex');
  const codexCmd = join(binDir, 'codex.cmd');
  const setCodexStub = async (present: boolean) => {
    if (!present) {
      await rm(codexPosix, { force: true });
      await rm(codexCmd, { force: true });
      return;
    }
    await writeFile(codexPosix, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(codexJs)} "$@"\n`);
    await chmod(codexPosix, 0o755);
    await writeFile(codexCmd, `@"${process.execPath}" "${codexJs}" %*\r\n`);
  };
  const resetCase = async () => {
    await writeFile(manifest, JSON.stringify(pkg));
    await rm(codexLog, { force: true });
    await rm(failMarker, { force: true });
    await rm(codexHome, { recursive: true, force: true });
  };
  const runUpdate = (args: string[], envOverrides: Record<string, string> = {}) => spawnSync(
    process.execPath,
    ['--import', pathToFileURL(registry).href, cli, ...args],
    {
      cwd,
      env: {
        CODEX_HOME: codexHome,
        HOME: cwd,
        USERPROFILE: cwd,
        SystemRoot: process.env.SystemRoot,
        ComSpec: process.env.ComSpec,
        PATH: binDir,
        npm_execpath: npm,
        FAKE_CODEX_LOG: codexLog,
        ...(process.env.TMPDIR ? { TMPDIR: process.env.TMPDIR } : {}),
        ...envOverrides,
      },
      encoding: 'utf8',
      timeout: 15_000,
    },
  );
  const readCodexInvocations = async (): Promise<Array<{ args: string[] }>> => {
    if (!existsSync(codexLog)) return [];
    const content = await readFile(codexLog, 'utf8');
    return content.trim().split('\n').filter(Boolean).map((line) => JSON.parse(line) as { args: string[] });
  };

  await t.test('without --codex leaves Codex untouched', async () => {
    await resetCase();
    await setCodexStub(true);
    const child = runUpdate(['update']);
    const output = child.stdout + child.stderr;
    assert.ifError(child.error);
    assert.equal(child.status, 0, output);
    assert.match(output, /Updated stable channel to v1\.0\.1/);
    assert.equal(existsSync(codexLog), false, output);
  });

  await t.test('runs codex update for --codex with stable flags in any order', async () => {
    for (const args of [
      ['update', '--codex'],
      ['update', '--codex', '--stable'],
      ['update', '--stable', '--codex'],
    ]) {
      await resetCase();
      await setCodexStub(true);
      const child = runUpdate(args);
      const output = child.stdout + child.stderr;
      assert.ifError(child.error);
      assert.equal(child.status, 0, output);
      assert.match(output, /fixture-codex-output/);
      assert.match(output, /Codex CLI update completed with: codex update/);
      assert.match(child.stdout, /fixture setup invoked/);
      assert.deepEqual(await readCodexInvocations(), [{ args: ['update'] }]);
    }
  });

  await t.test('exits 1 and warns with the manual command when codex exits non-zero', async () => {
    await resetCase();
    await setCodexStub(true);
    const child = runUpdate(['update', '--codex'], { FAKE_CODEX_EXIT: '7' });
    const output = child.stdout + child.stderr;
    assert.ifError(child.error);
    assert.equal(child.status, 1, output);
    assert.match(output, /fixture-codex-output/);
    assert.match(output, /Updated stable channel to v1\.0\.1/);
    assert.match(output, /Warning: failed to update Codex CLI/);
    assert.match(output, /Run `codex update` manually/);
    assert.match(output, /completed oh-my-codex update was kept/);
    assert.equal(JSON.parse(await readFile(manifest, 'utf8')).version, '1.0.1');
  });

  await t.test('exits 1 and warns with the manual command when codex is missing', async () => {
    await resetCase();
    await setCodexStub(false);
    const child = runUpdate(['update', '--codex']);
    const output = child.stdout + child.stderr;
    assert.ifError(child.error);
    assert.equal(child.status, 1, output);
    assert.match(output, /Updated stable channel to v1\.0\.1/);
    assert.match(output, /Warning: failed to update Codex CLI/);
    assert.match(output, /ENOENT/);
    assert.match(output, /Run `codex update` manually/);
    assert.match(output, /completed oh-my-codex update was kept/);
  });

  await t.test('exits 1 and warns when codex is terminated by a signal', async () => {
    await resetCase();
    await setCodexStub(true);
    const child = runUpdate(['update', '--codex'], { FAKE_CODEX_SIGNAL: 'SIGTERM' });
    const output = child.stdout + child.stderr;
    assert.ifError(child.error);
    assert.equal(child.status, 1, output);
    assert.match(output, /Warning: failed to update Codex CLI/);
    if (process.platform !== 'win32') assert.match(output, /SIGTERM/);
    assert.match(output, /Run `codex update` manually/);
    assert.match(output, /completed oh-my-codex update was kept/);
  });

  await t.test('does not run Codex when the OMX update fails', async () => {
    await resetCase();
    await setCodexStub(true);
    await writeFile(failMarker, 'fail\n');
    const child = runUpdate(['update', '--codex']);
    const output = child.stdout + child.stderr;
    assert.ifError(child.error);
    assert.equal(child.status, 1, output);
    assert.match(output, /fixture install denied/);
    assert.doesNotMatch(output, /failed to update Codex CLI/);
    assert.equal(existsSync(codexLog), false, output);
  });

  await t.test('rejects invalid flags before any update or Codex step starts', async () => {
    await resetCase();
    await setCodexStub(true);
    for (const args of [
      ['update', '--codex', '--bogus'],
      ['update', '--dev', '--stable', '--codex'],
    ]) {
      const child = runUpdate(args);
      const output = child.stdout + child.stderr;
      assert.ifError(child.error);
      assert.equal(child.status, 1, output);
      assert.equal((await readCodexInvocations()).length, 0, output);
      assert.equal(JSON.parse(await readFile(manifest, 'utf8')).version, '1.0.0');
      assert.equal(existsSync(join(codexHome, '.omx', 'install-state.json')), false);
    }
  });
});

describe('runDeferredGlobalUpdate', () => {
  it('launches a detached Node worker with a frozen ownership payload on Windows', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-deferred-update-'));
    const calls: Array<{ command: string; args: string[]; options: Record<string, unknown> }> = [];
    const listeners: string[] = [];
    const ownership: PackageManagerOwnership = {
      ...frozenNpmOwnership,
      environment: { ...frozenNpmOwnership.environment, CODEX_HOME: join(cwd, 'codex-home') },
    };

    try {
      const result = await runDeferredGlobalUpdate(
        cwd,
        ((command, args, options) => {
          calls.push({ command, args: args as string[], options: (options ?? {}) as Record<string, unknown> });
          return {
            once(event: string) {
              listeners.push(event);
              return this;
            },
            unref() {},
          } as unknown as ReturnType<typeof import('node:child_process').spawn>;
        }) as typeof import('node:child_process').spawn,
        'win32',
        12345,
        ownership,
      );

      assert.equal(result.ok, true);
      assert.match(result.logPath ?? '', /\.omx[\\/]logs[\\/]update-/);
      assert.equal(calls.length, 1);
      assert.equal(calls[0]?.command, process.execPath);
      assert.match(calls[0]?.args[0] ?? '', /update-worker\.js$/);
      const payloadPath = calls[0]?.args[1];
      assert.equal(typeof payloadPath, 'string');
      const payload = JSON.parse(await readFile(String(payloadPath), 'utf-8')) as {
        cwd: string;
        parentPid: number;
        ownership: PackageManagerOwnership;
        setupArgs: string[];
      };
      assert.deepEqual(payload, {
        cwd,
        logPath: result.logPath,
        parentPid: 12345,
        ownership,
        setupArgs: ['setup', '--scope', 'user', '--plugin'],
      });
      assert.deepEqual(listeners, ['error']);
      assert.equal(calls[0]?.options.detached, true);
      assert.equal(calls[0]?.options.stdio, 'ignore');
      assert.equal(calls[0]?.options.windowsHide, true);
      assert.equal(calls[0]?.options.cwd, cwd);
      assert.deepEqual(calls[0]?.options.env, ownership.environment);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('removes the frozen staged payload when the detached launcher emits an error', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-deferred-update-launcher-error-'));
    let payloadPath = '';

    try {
      const result = await runDeferredGlobalUpdate(
        cwd,
        ((_command, args) => {
          payloadPath = String((args as readonly string[])[1]);
          return {
            once(event: string, listener: (error: Error) => void) {
              if (event === 'error') listener(new Error('launcher failed'));
              return this;
            },
            unref() {},
          } as unknown as ReturnType<typeof import('node:child_process').spawn>;
        }) as typeof import('node:child_process').spawn,
        'linux',
        12345,
        frozenNpmOwnership,
      );

      assert.equal(result.ok, true);
      assert.equal(existsSync(payloadPath), false);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('preserves plugin setup delivery mode for deferred post-update refreshes', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-deferred-update-plugin-'));
    const calls: Array<{ command: string; args: string[]; options: Record<string, unknown> }> = [];

    try {
      await mkdir(join(cwd, '.omx'), { recursive: true });
      await writeFile(
        join(cwd, '.omx', 'setup-scope.json'),
        JSON.stringify({ scope: 'user', installMode: 'plugin', mcpMode: 'none', teamMode: 'disabled' }, null, 2),
      );

      const result = await runDeferredGlobalUpdate(
        cwd,
        ((command, args, options) => {
          calls.push({ command, args: args as string[], options: (options ?? {}) as Record<string, unknown> });
          return {
            once() {
              return this;
            },
            unref() {},
          } as unknown as ReturnType<typeof import('node:child_process').spawn>;
        }) as typeof import('node:child_process').spawn,
        'linux',
        12345,
        frozenNpmOwnership,
      );

      assert.equal(result.ok, true);
      assert.equal(calls.length, 1);
      const payload = JSON.parse(await readFile(calls[0]?.args[1] ?? '', 'utf-8')) as { setupArgs: string[] };
      assert.deepEqual(payload.setupArgs, ['setup', '--scope', 'user', '--plugin', '--mcp', 'none', '--disable-team']);
      assert.deepEqual((calls[0].options as { env?: NodeJS.ProcessEnv } | undefined)?.env, frozenNpmOwnership.environment);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('snapshots deferred setup refresh args when scheduling the detached updater', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-deferred-update-snapshot-'));
    const calls: Array<{ command: string; args: string[] }> = [];

    try {
      await mkdir(join(cwd, '.omx'), { recursive: true });
      const setupScopePath = join(cwd, '.omx', 'setup-scope.json');
      await writeFile(
        setupScopePath,
        JSON.stringify({ scope: 'user', installMode: 'plugin', mcpMode: 'none', teamMode: 'disabled' }, null, 2),
      );

      const result = await runDeferredGlobalUpdate(
        cwd,
        ((command, args) => {
          calls.push({ command, args: args as string[] });
          return {
            once() {
              return this;
            },
            unref() {},
          } as unknown as ReturnType<typeof import('node:child_process').spawn>;
        }) as typeof import('node:child_process').spawn,
        'linux',
        12345,
        frozenNpmOwnership,
      );

      await writeFile(
        setupScopePath,
        JSON.stringify({ scope: 'project', installMode: 'legacy', mcpMode: 'compat' }, null, 2),
      );

      assert.equal(result.ok, true);
      assert.equal(calls.length, 1);
      const payload = JSON.parse(await readFile(calls[0]?.args[1] ?? '', 'utf-8')) as { setupArgs: string[] };
      assert.deepEqual(payload.setupArgs, ['setup', '--scope', 'user', '--plugin', '--mcp', 'none', '--disable-team']);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('quotes deferred setup command arguments at the shell boundary', () => {
    const args = ['setup', '--scope', 'user project', '--mcp', "none'; echo pwned #", '--flag', ''];

    assert.equal(
      formatDeferredSetupCommand('linux', 'omx tool', args),
      "'omx tool' 'setup' '--scope' 'user project' '--mcp' 'none'\\''; echo pwned #' '--flag' ''",
    );
    assert.equal(
      formatDeferredSetupCommand('win32', 'omx tool', args),
      "& 'omx tool' 'setup' '--scope' 'user project' '--mcp' 'none''; echo pwned #' '--flag' ''",
    );
  });


describe('deferred update worker', () => {
  it('allows native agent refresh and removes the verified staging directory after execution', async () => {
    const root = await mkdtemp(join(tmpdir(), 'omx-update-worker-'));
    const globalRoot = join(root, 'global');
    const packageRoot = join(globalRoot, PACKAGE_NAME);
    const stage = join(root, 'omx-update-stage');

    const payloadPath = join(stage, 'transaction.json');
    const capturePath = join(root, 'setup-capture.json');
    const codexHome = join(root, 'codex-home');
    const stampPath = join(codexHome, '.omx', 'install-state.json');
    const npmCliPath = join(root, 'npm-cli.js');
    const cliPath = join(packageRoot, 'dist', 'cli.js');
    const workerPath = join(dirname(fileURLToPath(import.meta.url)), '..', 'update-worker.js');

    try {
      await mkdir(dirname(cliPath), { recursive: true });
      await writeFile(join(packageRoot, 'package.json'), JSON.stringify({ name: PACKAGE_NAME, version: '0.14.1', bin: { omx: 'dist/cli.js' } }));
      await writeFile(cliPath, [
        "import { existsSync, writeFileSync } from 'node:fs';",
        "writeFileSync(process.env.OMX_UPDATE_CAPTURE_PATH, JSON.stringify({ args: process.argv.slice(2), codexHome: process.env.CODEX_HOME, stampPresent: existsSync(process.env.OMX_UPDATE_STAMP_PATH) }));",
      ].join('\n'));
      await writeFile(npmCliPath, [
        "const args = process.argv.slice(2);",
        "if (args[0] === 'root') process.stdout.write(process.env.OMX_UPDATE_GLOBAL_ROOT + '\\n');",
        "else if (args[0] === 'prefix') process.stdout.write(process.env.OMX_UPDATE_PREFIX + '\\n');",
      ].join('\n'));
      await mkdir(stage, { recursive: true });
      await chmod(stage, 0o700);
      const ownership: PackageManagerOwnership = {
        manager: 'npm',
        npmCommand: { kind: 'node-script', command: process.execPath, commandArgs: [npmCliPath] },
        npmPrefix: root,
        globalInstallRoot: globalRoot,
        packageRoot,
        environment: {
          OMX_UPDATE_CAPTURE_PATH: capturePath,
          OMX_UPDATE_GLOBAL_ROOT: globalRoot,
          OMX_UPDATE_PREFIX: root,
          CODEX_HOME: codexHome,
          OMX_UPDATE_STAMP_PATH: stampPath,
        },
      };
      const serialized = JSON.stringify({ cwd: root, logPath: join(root, 'update.log'), parentPid: 999999, ownership, setupArgs: ['setup', '--scope', 'project'] });
      await writeFile(payloadPath, serialized, { mode: 0o600 });
      const digest = (contents: string | Buffer) => createHash('sha256').update(contents).digest('hex');
      const result = spawnSync(process.execPath, [workerPath, payloadPath, digest(serialized), digest(await readFile(workerPath))], {
        encoding: 'utf-8',
        timeout: 10000,
      });

      assert.equal(result.status, 0, result.stderr);
      assert.deepEqual(JSON.parse(await readFile(capturePath, 'utf-8')), {
        args: ['setup', '--scope', 'project'],
        codexHome,
        stampPresent: false,
      });
      const stamp = JSON.parse(await readFile(stampPath, 'utf-8')) as {
        installed_version: string;
        setup_completed_version: string;
        install_channel: string;
        install_source: string;
        package_manager: string;
        updated_at: string;
      };
      assert.deepEqual({ ...stamp, updated_at: undefined }, {
        installed_version: '0.14.1',
        setup_completed_version: '0.14.1',
        setup_completed_package_root: packageRoot,
        install_channel: 'stable',
        install_source: 'oh-my-codex@latest',
        package_manager: 'npm',
        updated_at: undefined,
      });
      assert.match(stamp.updated_at, /^\d{4}-\d{2}-\d{2}T/);
      await assert.rejects(readFile(payloadPath), { code: 'ENOENT' });
      await assert.rejects(readFile(stage), { code: 'ENOENT' });

      const failedSetupStamp = {
        installed_version: '0.14.0',
        setup_completed_version: '0.13.9',
        setup_completed_package_root: join(root, 'old-package-root'),
        updated_at: '2026-12-27T00:00:00.000Z',
      };
      await writeFile(stampPath, JSON.stringify(failedSetupStamp));
      await writeFile(cliPath, 'process.exitCode = 17;\n');
      await mkdir(stage, { mode: 0o700 });
      await writeFile(payloadPath, serialized, { mode: 0o600 });
      const setupFailure = spawnSync(process.execPath, [workerPath, payloadPath, digest(serialized), digest(await readFile(workerPath))], {
        encoding: 'utf-8',
        timeout: 10000,
      });
      assert.equal(setupFailure.status, 1, setupFailure.stderr);
      assert.deepEqual(JSON.parse(await readFile(stampPath, 'utf-8')), failedSetupStamp);
      assert.match(await readFile(join(root, 'update.log'), 'utf-8'), /Deferred update failed: setup exited 17/);
      await assert.rejects(readFile(stage), { code: 'ENOENT' });

      // An external launcher owns this Codex home. Updating must not replay the
      // persisted OMX setup, even if the preceding install used that setup.
      await rm(capturePath);
      await writeFile(stampPath, JSON.stringify({
        installed_version: '0.14.0',
        setup_completed_version: '0.13.9',
        setup_completed_package_root: join(root, 'old-package-root'),
        updated_at: '2026-12-27T00:00:00.000Z',
      }));
      await mkdir(stage, { mode: 0o700 });
      const externallyManaged = JSON.stringify({
        ...JSON.parse(serialized),
        setupArgs: null,
      });
      await writeFile(payloadPath, externallyManaged, { mode: 0o600 });
      const external = spawnSync(process.execPath, [workerPath, payloadPath, digest(externallyManaged), digest(await readFile(workerPath))], {
        encoding: 'utf-8',
        timeout: 10000,
      });
      assert.equal(external.status, 0, external.stderr);
      assert.equal(existsSync(capturePath), false);
      const externalStamp = JSON.parse(await readFile(stampPath, 'utf-8'));
      assert.equal(externalStamp.installed_version, '0.14.1');
      assert.equal(externalStamp.setup_completed_version, '0.13.9');
      assert.equal(externalStamp.setup_completed_package_root, join(root, 'old-package-root'));
      assert.match(await readFile(join(root, 'update.log'), 'utf-8'), /setup is managed by the launcher/);
      await assert.rejects(readFile(stage), { code: 'ENOENT' });

      await writeFile(join(packageRoot, 'package.json'), JSON.stringify({ name: 'unexpected-package', version: '0.14.1', bin: { omx: 'dist/cli.js' } }));
      await mkdir(stage, { recursive: true });
      await chmod(stage, 0o700);
      await writeFile(payloadPath, serialized, { mode: 0o600 });
      const rejected = spawnSync(process.execPath, [workerPath, payloadPath, digest(serialized), digest(await readFile(workerPath))], {
        encoding: 'utf-8',
        timeout: 10000,
      });
      assert.equal(rejected.status, 1, rejected.stderr);
      await assert.rejects(readFile(stage), { code: 'ENOENT' });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('rejects a worker whose frozen identity digest no longer matches', async () => {
    const root = await mkdtemp(join(tmpdir(), 'omx-update-worker-integrity-'));
    const stage = join(root, 'omx-update-integrity');

    const payloadPath = join(stage, 'transaction.json');
    const workerPath = join(dirname(fileURLToPath(import.meta.url)), '..', 'update-worker.js');

    try {
      await mkdir(stage, { recursive: true });
      await chmod(stage, 0o700);
      const serialized = '{}';
      await writeFile(payloadPath, serialized, { mode: 0o600 });
      const digest = (contents: string) => createHash('sha256').update(contents).digest('hex');
      const result = spawnSync(process.execPath, [workerPath, payloadPath, digest(serialized), digest('different worker')], {
        encoding: 'utf-8',
        timeout: 10000,
      });

      assert.equal(result.status, 1);
      assert.equal(existsSync(join(root, 'update.log')), false);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('rejects a signed deferred payload with an invalid parent transaction boundary', async () => {
    const root = await mkdtemp(join(tmpdir(), 'omx-update-worker-payload-'));
    const stage = join(root, 'omx-update-payload');

    const payloadPath = join(stage, 'transaction.json');
    const workerPath = join(dirname(fileURLToPath(import.meta.url)), '..', 'update-worker.js');

    try {
      await mkdir(stage, { recursive: true });
      await chmod(stage, 0o700);
      const serialized = JSON.stringify({ cwd: root, logPath: join(root, 'update.log'), parentPid: 0, setupArgs: [], ownership: frozenNpmOwnership });
      await writeFile(payloadPath, serialized, { mode: 0o600 });
      const digest = (contents: string | Buffer) => createHash('sha256').update(contents).digest('hex');
      const result = spawnSync(process.execPath, [workerPath, payloadPath, digest(serialized), digest(await readFile(workerPath))], {
        encoding: 'utf-8',
        timeout: 10000,
      });

      assert.equal(result.status, 1, result.stderr);
      assert.equal(await readFile(payloadPath, 'utf-8'), serialized);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('rejects a noncanonical payload path without removing its owner-only directory', async () => {
    const root = await mkdtemp(join(tmpdir(), 'omx-update-worker-noncanonical-'));
    const stage = join(root, 'omx-update-noncanonical');
    const payloadPath = join(stage, 'unrelated.json');
    const workerPath = join(dirname(fileURLToPath(import.meta.url)), '..', 'update-worker.js');

    try {
      await mkdir(stage, { recursive: true });
      await chmod(stage, 0o700);
      const serialized = '{}';
      await writeFile(payloadPath, serialized, { mode: 0o600 });
      const digest = (contents: string | Buffer) => createHash('sha256').update(contents).digest('hex');
      const result = spawnSync(process.execPath, [workerPath, payloadPath, digest(serialized), digest(await readFile(workerPath))], {
        encoding: 'utf-8',
        timeout: 10000,
      });

      assert.equal(result.status, 1, result.stderr);
      assert.equal(await readFile(payloadPath, 'utf-8'), serialized);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('preserves an owner-only directory outside the scheduler staging namespace', async () => {
    const root = await mkdtemp(join(tmpdir(), 'omx-update-worker-foreign-stage-'));
    const stage = join(root, 'foreign-stage');
    const payloadPath = join(stage, 'transaction.json');
    const workerPath = join(dirname(fileURLToPath(import.meta.url)), '..', 'update-worker.js');

    try {
      await mkdir(stage, { recursive: true });
      await chmod(stage, 0o700);
      const serialized = '{}';
      await writeFile(payloadPath, serialized, { mode: 0o600 });
      const digest = (contents: string | Buffer) => createHash('sha256').update(contents).digest('hex');
      const result = spawnSync(process.execPath, [workerPath, payloadPath, digest(serialized), digest(await readFile(workerPath))], {
        encoding: 'utf-8',
        timeout: 10000,
      });

      assert.equal(result.status, 1, result.stderr);
      assert.equal(await readFile(payloadPath, 'utf-8'), serialized);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
});

describe('post-update setup refresh handoff', () => {
  it('uses the installed package bin entry when resolving the refreshed CLI', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-update-bin-contract-'));
    const globalRoot = join(cwd, 'global-root');
    const packageRoot = join(globalRoot, PACKAGE_NAME);
    const cliRelativePath = join('dist', 'custom', 'omx-entry.js');
    const cliEntry = join(packageRoot, cliRelativePath);

    try {
      await mkdir(dirname(cliEntry), { recursive: true });
      await writeFile(
        join(packageRoot, 'package.json'),
        JSON.stringify({ name: PACKAGE_NAME, version: '0.14.1', bin: { omx: cliRelativePath } }, null, 2),
      );
      await writeFile(cliEntry, '#!/usr/bin/env node\n');

      assert.equal(await resolveInstalledCliEntry(globalRoot), cliEntry);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('falls back to the current published CLI layout when package metadata is unavailable', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-update-bin-fallback-'));
    const globalRoot = join(cwd, 'global-root');
    const cliEntry = join(globalRoot, PACKAGE_NAME, 'dist', 'cli', 'omx.js');

    try {
      await mkdir(dirname(cliEntry), { recursive: true });
      await writeFile(cliEntry, '#!/usr/bin/env node\n');

      assert.equal(await resolveInstalledCliEntry(globalRoot), cliEntry);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('returns null when neither package bin nor fallback CLI entry exists', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-update-bin-missing-'));

    try {
      assert.equal(await resolveInstalledCliEntry(join(cwd, 'global-root')), null);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('does not impose a timeout on the interactive setup refresh handoff', async () => {
    let receivedTimeout: unknown = Symbol('unset');
    const result = await spawnInstalledSetupRefresh(
      '/tmp/omx.js',
      '/tmp/project',
      ((_command, _args, options) => {
        receivedTimeout = options?.timeout;
        return { status: 0, error: undefined };
      }) as typeof import('node:child_process').spawnSync,
    );

    assert.equal(result.ok, true);
    assert.equal(receivedTimeout, undefined);
  });

  it('passes the frozen environment unchanged to the immediate update setup child', async () => {
    const frozenEnvironment: NodeJS.ProcessEnv = {
      CODEX_HOME: '/frozen/codex-home',
    };
    let receivedEnvironment: NodeJS.ProcessEnv | undefined;

    const result = await spawnInstalledSetupRefresh(
      '/tmp/omx.js',
      '/tmp/project',
      ((_command, _args, options) => {
        receivedEnvironment = options?.env;
        return { status: 0, error: undefined };
      }) as typeof import('node:child_process').spawnSync,
      process.execPath,
      frozenEnvironment,
    );

    assert.equal(result.ok, true);
    assert.deepEqual(receivedEnvironment, { CODEX_HOME: '/frozen/codex-home' });
  });

  it('passes persisted plugin setup choices to the updated CLI refresh', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-update-plugin-refresh-'));
    const received: Array<{ command: string; args: string[] }> = [];

    try {
      await mkdir(join(cwd, '.omx'), { recursive: true });
      await writeFile(
        join(cwd, '.omx', 'setup-scope.json'),
        JSON.stringify({ scope: 'user', installMode: 'plugin', mcpMode: 'none', teamMode: 'disabled' }, null, 2),
      );

      const result = await spawnInstalledSetupRefresh(
        '/tmp/omx.js',
        cwd,
        ((command, args) => {
          received.push({ command, args: args as string[] });
          return { status: 0, error: undefined };
        }) as typeof import('node:child_process').spawnSync,
      );

      assert.equal(result.ok, true);
      assert.equal(received[0]?.command, process.execPath);
      assert.deepEqual(received[0]?.args, [
        '/tmp/omx.js',
        'setup',
        '--scope',
        'user',
        '--plugin',
        '--mcp',
        'none',
        '--disable-team',
      ]);
      assert.deepEqual(await resolveSetupRefreshArgs(cwd), [
        'setup',
        '--scope',
        'user',
        '--plugin',
        '--mcp',
        'none',
        '--disable-team',
      ]);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('defaults an unconfigured update setup refresh to user-scope plugin delivery', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-update-default-plugin-refresh-'));
    const userCodexHome = await mkdtemp(join(tmpdir(), 'omx-update-default-plugin-home-'));

    try {
      assert.deepEqual(await resolveSetupRefreshArgs(cwd, userCodexHome), [
        'setup',
        '--scope',
        'user',
        '--plugin',
      ]);

      await mkdir(join(cwd, '.omx'), { recursive: true });
      await writeFile(
        join(cwd, '.omx', 'setup-scope.json'),
        JSON.stringify({ scope: 'user' }, null, 2),
      );
      assert.deepEqual(await resolveSetupRefreshArgs(cwd, userCodexHome), [
        'setup',
        '--scope',
        'user',
        '--plugin',
      ]);

      await writeFile(
        join(cwd, '.omx', 'setup-scope.json'),
        JSON.stringify({ scope: 'project' }, null, 2),
      );

      assert.deepEqual(await resolveSetupRefreshArgs(cwd, userCodexHome), [
        'setup',
        '--scope',
        'project',
      ]);
    } finally {
      await rm(cwd, { recursive: true, force: true });
      await rm(userCodexHome, { recursive: true, force: true });
    }
  });

  it('preserves a user legacy install when update starts from a folder without setup preferences', async () => {
    const setupFolder = await mkdtemp(join(tmpdir(), 'omx-update-legacy-setup-folder-'));
    const updateFolder = await mkdtemp(join(tmpdir(), 'omx-update-legacy-update-folder-'));
    const userCodexHome = await mkdtemp(join(tmpdir(), 'omx-update-legacy-codex-home-'));

    try {
      await mkdir(join(setupFolder, '.omx'), { recursive: true });
      await writeFile(
        join(setupFolder, '.omx', 'setup-scope.json'),
        JSON.stringify({ scope: 'user', installMode: 'legacy' }, null, 2),
      );
      const skillDir = join(userCodexHome, 'skills', 'legacy-example');
      await mkdir(skillDir, { recursive: true });
      await writeFile(
        join(skillDir, 'SKILL.md'),
        '---\nname: legacy-example\ndescription: "Existing user skill"\n---\n\nExisting legacy skill.\n',
      );
      const receiptDir = join(userCodexHome, '.omx', 'state', 'setup');
      await mkdir(receiptDir, { recursive: true });
      const receiptPath = join(receiptDir, 'installed-skills.json');
      await writeFile(
        receiptPath,
        JSON.stringify({ version: 1, skills: { 'legacy-example': { files: { 'SKILL.md': '0'.repeat(64) } } } }),
      );

      assert.deepEqual(await resolveSetupRefreshArgs(updateFolder, userCodexHome), [
        'setup',
        '--scope',
        'user',
        '--legacy',
      ]);

      await rm(receiptPath, { force: true });
      await writeFile(
        join(skillDir, 'SKILL.md'),
        '---\nname: legacy-example\ndescription: "[OMX] Existing user skill"\n---\n\nExisting legacy skill.\n',
      );
      assert.deepEqual(await resolveSetupRefreshArgs(updateFolder, userCodexHome), [
        'setup',
        '--scope',
        'user',
        '--legacy',
      ]);

      const pluginSnapshot = join(
        userCodexHome,
        'plugins',
        'cache',
        'oh-my-codex-local',
        'oh-my-codex',
        '0.31.7',
      );
      await mkdir(join(pluginSnapshot, '.codex-plugin'), { recursive: true });
      await writeFile(
        join(pluginSnapshot, '.codex-plugin', 'plugin.json'),
        JSON.stringify({ name: 'oh-my-codex', version: '0.31.7' }),
      );
      const claimDigest = await computeOmxPluginCacheClaimDigest(pluginSnapshot);
      await writeFile(
        join(pluginSnapshot, '.omx-complete'),
        JSON.stringify({ version: '0.31.7', claimDigest }),
      );
      assert.deepEqual(await resolveSetupRefreshArgs(updateFolder, userCodexHome), [
        'setup',
        '--scope',
        'user',
        '--plugin',
      ]);

      await rm(join(userCodexHome, 'plugins'), { recursive: true, force: true });
      await rm(skillDir, { recursive: true, force: true });
      const promptDir = join(userCodexHome, 'prompts');
      await mkdir(promptDir, { recursive: true });
      await writeFile(join(promptDir, 'architect.md'), '# Existing legacy prompt\n');
      assert.deepEqual(await resolveSetupRefreshArgs(updateFolder, userCodexHome), [
        'setup',
        '--scope',
        'user',
        '--legacy',
      ]);
    } finally {
      await rm(setupFolder, { recursive: true, force: true });
      await rm(updateFolder, { recursive: true, force: true });
      await rm(userCodexHome, { recursive: true, force: true });
    }
  });


  it('migrates legacy project-local scope when building update setup refresh args', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-update-plugin-legacy-scope-'));

    try {
      await mkdir(join(cwd, '.omx'), { recursive: true });
      await writeFile(
        join(cwd, '.omx', 'setup-scope.json'),
        JSON.stringify({ scope: 'project-local', installMode: 'plugin', mcpMode: 'none' }, null, 2),
      );

      assert.deepEqual(await resolveSetupRefreshArgs(cwd), [
        'setup',
        '--scope',
        'project',
        '--plugin',
        '--mcp',
        'none',
      ]);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('hands the installed channel and full revision to setup before writing the new stamp', async () => {
    const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
    const template = await readFile(join(repoRoot, 'templates', 'AGENTS.md'), 'utf-8');
    const untaggedVersion = '0.0.0-untagged';
    const oldRevision = '1111111111111111111111111111111111111111';
    const newRevision = '2222222222222222222222222222222222222222';
    const scenarios = [
      {
        label: 'stable to dev',
        channel: 'dev' as const,
        oldStamp: {
          installed_version: untaggedVersion,
          setup_completed_version: untaggedVersion,
          install_channel: 'stable',
        },
        installRevision: newRevision,
        expectedRevision: newRevision,
        expectedReference:
          `https://github.com/Yeachan-Heo/oh-my-codex/blob/${newRevision}/docs/guidance-schema.md`,
      },
      {
        label: 'dev to newer dev',
        channel: 'dev' as const,
        oldStamp: {
          installed_version: untaggedVersion,
          setup_completed_version: untaggedVersion,
          install_channel: 'dev',
          dev_base_version: untaggedVersion,
          install_revision: oldRevision,
        },
        installRevision: newRevision,
        expectedRevision: newRevision,
        expectedReference:
          `https://github.com/Yeachan-Heo/oh-my-codex/blob/${newRevision}/docs/guidance-schema.md`,
      },
      {
        label: 'dev to stable',
        channel: 'stable' as const,
        oldStamp: {
          installed_version: untaggedVersion,
          setup_completed_version: untaggedVersion,
          install_channel: 'dev',
          dev_base_version: untaggedVersion,
          install_revision: oldRevision,
        },
        installRevision: null,
        expectedRevision: null,
        expectedReference:
          `https://github.com/Yeachan-Heo/oh-my-codex/blob/v${untaggedVersion}/docs/guidance-schema.md`,
      },
      {
        label: 'dev without a full revision',
        channel: 'dev' as const,
        oldStamp: {
          installed_version: untaggedVersion,
          setup_completed_version: untaggedVersion,
          install_channel: 'dev',
          dev_base_version: untaggedVersion,
          install_revision: oldRevision,
        },
        installRevision: 'abcdef123456',
        expectedRevision: null,
        expectedReference:
          `https://github.com/Yeachan-Heo/oh-my-codex/blob/v${untaggedVersion}/docs/guidance-schema.md`,
      },
    ];
    const originalChannelEnv = process.env[GUIDANCE_SCHEMA_CHANNEL_ENV];
    const originalRevisionEnv = process.env[GUIDANCE_SCHEMA_REVISION_ENV];

    try {
      for (const manager of ['npm', 'bun'] as const) {
        const managerScenarios = manager === 'npm'
          ? scenarios
          : scenarios.filter((scenario) => scenario.channel === 'stable');
        for (const scenario of managerScenarios) {
          const cwd = await mkdtemp(join(tmpdir(), `omx-update-guidance-${manager}-`));
          try {
            const codexHome = join(cwd, 'codex-home');
            const stampPath = join(codexHome, '.omx', 'install-state.json');
            await mkdir(dirname(stampPath), { recursive: true });
            await writeFile(stampPath, JSON.stringify(scenario.oldStamp, null, 2));
            const packageRoot = join(cwd, 'installed-package');
            await mkdir(join(packageRoot, 'templates'), { recursive: true });
            await writeFile(
              join(packageRoot, 'package.json'),
              JSON.stringify({ name: 'oh-my-codex', version: untaggedVersion }),
            );
            await writeFile(join(packageRoot, 'templates', 'AGENTS.md'), template);
            const ownership: PackageManagerOwnership = manager === 'npm'
              ? {
                  ...frozenNpmOwnership,
                  packageRoot,
                  environment: { ...frozenNpmOwnership.environment, CODEX_HOME: codexHome },
                }
              : {
                  manager: 'bun',
                  bunCommand: '/configured/runtime/bun',
                  bunGlobalBin: '/configured/bun/bin',
                  bunShim: '/configured/bun/bin/omx',
                  bunInstallRoot: '/configured/bun',
                  npmPrefix: '/configured',
                  globalInstallRoot: '/configured/node_modules',
                  packageRoot,
                  environment: {
                    OMX_UPDATE_TEST: '1',
                    BUN_INSTALL: '/configured/bun',
                    CODEX_HOME: codexHome,
                  },
                };
            let childEnvironment: NodeJS.ProcessEnv | undefined;
            let renderedGuidance: string | undefined;
            let receivedGuidance: SetupRefreshGuidance | undefined;

            const result = await runImmediateUpdate(cwd, {
              resolvePackageManagerOwnership: async () => ownership,
              getCurrentVersion: async () => '0.0.0-previous',
              fetchLatestVersion: async () => untaggedVersion,
              runGlobalUpdate: () => ({
                ok: true,
                stderr: '',
                ...(scenario.installRevision ? { revision: scenario.installRevision } : {}),
              }),
              getInstalledVersionAfterUpdate: async () => untaggedVersion,
              getInstalledRevisionAfterUpdate: async () => null,
              hydrateRuntime: async () => undefined,
              runSetupRefresh: async (
                refreshCwd: string,
                refreshOwnership?: PackageManagerOwnership,
                guidance?: SetupRefreshGuidance,
              ) => {
                receivedGuidance = guidance;
                const spawned = await spawnInstalledSetupRefresh(
                  join(packageRoot, 'dist', 'cli', 'omx.js'),
                  refreshCwd,
                  ((_command, _args, options) => {
                    childEnvironment = options?.env;
                    return { status: 0, error: undefined };
                  }) as typeof spawnSync,
                  process.execPath,
                  refreshOwnership?.environment,
                  guidance,
                );
                assert.equal(spawned.ok, true);
                assert.ok(childEnvironment);
                const rendered = renderAgentsTemplate(
                  template,
                  'user',
                  'legacy',
                  'enabled',
                  { packageRoot, stampPath, env: childEnvironment },
                ).markdown;
                renderedGuidance = rendered.match(/^Canonical guidance schema: .*?\((https:\/\/[^)]+)\)\.$/m)?.[1];
                return spawned;
              },
            }, { channel: scenario.channel });

            assert.equal(result.status, 'updated', `${manager} ${scenario.label} must complete`);
            assert.deepEqual(receivedGuidance, {
              channel: scenario.channel,
              revision: scenario.expectedRevision,
            }, `${manager} ${scenario.label} guidance handoff`);
            assert.deepEqual(childEnvironment, {
              ...ownership.environment,
              [GUIDANCE_SCHEMA_CHANNEL_ENV]: scenario.channel,
              ...(scenario.expectedRevision
                ? { [GUIDANCE_SCHEMA_REVISION_ENV]: scenario.expectedRevision }
                : {}),
            }, `${manager} ${scenario.label} setup child environment`);
            assert.equal(
              renderedGuidance,
              scenario.expectedReference,
              `${manager} ${scenario.label} guidance link while old stamp is on disk`,
            );
            assert.equal(process.env[GUIDANCE_SCHEMA_CHANNEL_ENV], originalChannelEnv);
            assert.equal(process.env[GUIDANCE_SCHEMA_REVISION_ENV], originalRevisionEnv);
          } finally {
            await rm(cwd, { recursive: true, force: true });
          }
        }
      }
    } finally {
      if (originalChannelEnv === undefined) delete process.env[GUIDANCE_SCHEMA_CHANNEL_ENV];
      else process.env[GUIDANCE_SCHEMA_CHANNEL_ENV] = originalChannelEnv;
      if (originalRevisionEnv === undefined) delete process.env[GUIDANCE_SCHEMA_REVISION_ENV];
      else process.env[GUIDANCE_SCHEMA_REVISION_ENV] = originalRevisionEnv;
    }
  });

  it('leaves the install stamp unchanged when the setup refresh fails', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-update-guidance-failed-setup-'));
    try {
      const codexHome = join(cwd, 'codex-home');
      const stampPath = join(codexHome, '.omx', 'install-state.json');
      const oldStamp = {
        installed_version: '0.0.0-untagged',
        setup_completed_version: '0.0.0-untagged',
        install_channel: 'stable',
        updated_at: '2026-12-30T00:00:00.000Z',
      };
      await mkdir(dirname(stampPath), { recursive: true });
      await writeFile(stampPath, JSON.stringify(oldStamp, null, 2));
      let receivedGuidance: SetupRefreshGuidance | undefined;

      const result = await runImmediateUpdate(cwd, {
        resolvePackageManagerOwnership: async () => ({
          ...frozenNpmOwnership,
          packageRoot: join(cwd, 'installed-package'),
          environment: { ...frozenNpmOwnership.environment, CODEX_HOME: codexHome },
        }),
        getCurrentVersion: async () => '0.0.0-previous',
        fetchLatestVersion: async () => '0.0.0-untagged',
        runGlobalUpdate: () => ({
          ok: true,
          stderr: '',
          revision: '3333333333333333333333333333333333333333',
        }),
        getInstalledVersionAfterUpdate: async () => '0.0.0-untagged',
        getInstalledRevisionAfterUpdate: async () => null,
        hydrateRuntime: async () => undefined,
        runSetupRefresh: async (
          _refreshCwd: string,
          _refreshOwnership?: PackageManagerOwnership,
          guidance?: SetupRefreshGuidance,
        ) => {
          receivedGuidance = guidance;
          return { ok: false, stderr: 'setup failed' };
        },
      }, { channel: 'dev' });

      assert.equal(result.status, 'failed');
      assert.deepEqual(receivedGuidance, {
        channel: 'dev',
        revision: '3333333333333333333333333333333333333333',
      });
      assert.deepEqual(
        JSON.parse(await readFile(stampPath, 'utf-8')),
        oldStamp,
        'failed setup must leave the prior install stamp untouched',
      );
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
});

describe('persisted merge policy update replay', () => {
  it('replays valid scoped policies without force, even when a stale force field is present', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-update-merge-policy-'));
    try {
      await mkdir(join(cwd, '.omx'), { recursive: true });
      const statePath = join(cwd, '.omx', 'setup-scope.json');
      await writeFile(statePath, JSON.stringify({ scope: 'user', installMode: 'plugin', mergeAgents: true, force: true }));
      assert.deepEqual(await resolveSetupRefreshArgs(cwd), ['setup', '--scope', 'user', '--plugin', '--merge-agents']);

      await writeFile(statePath, JSON.stringify({ scope: 'project', mcpMode: 'compat', teamMode: 'disabled', mergeAgents: false }));
      assert.deepEqual(await resolveSetupRefreshArgs(cwd), ['setup', '--scope', 'project', '--mcp', 'compat', '--disable-team', '--no-merge-agents']);
      assert.doesNotMatch((await resolveSetupRefreshArgs(cwd)).join(' '), /--force/);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('does not replay malformed, unscoped, invalid-scope, or nonboolean merge policy records', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-update-merge-policy-invalid-'));
    const userCodexHome = await mkdtemp(join(tmpdir(), 'omx-update-merge-policy-invalid-home-'));
    try {
      await mkdir(join(cwd, '.omx'), { recursive: true });
      const statePath = join(cwd, '.omx', 'setup-scope.json');
		for (const [record, expected] of [
			[{ mergeAgents: true }, ["setup", "--scope", "user", "--plugin"]],
			[{ scope: "workspace", mergeAgents: true }, ["setup", "--scope", "user", "--plugin"]],
			[{ scope: "user", mergeAgents: "true" }, ["setup", "--scope", "user", "--plugin"]],
		] as const) {
			await writeFile(statePath, JSON.stringify(record));
			assert.deepEqual(await resolveSetupRefreshArgs(cwd, userCodexHome), expected);
		}
      await writeFile(statePath, '{ broken');
      assert.deepEqual(await resolveSetupRefreshArgs(cwd, userCodexHome), ['setup', '--scope', 'user', '--plugin']);
    } finally {
      await rm(cwd, { recursive: true, force: true });
      await rm(userCodexHome, { recursive: true, force: true });
    }
  });

  it('snapshots merge-policy argv in the detached Node-worker payload on every platform', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'omx-update-merge-policy-snapshot-'));
    const ownership: PackageManagerOwnership = {
      ...frozenNpmOwnership,
      environment: { ...frozenNpmOwnership.environment, CODEX_HOME: join(cwd, 'codex-home') },
    };
    const calls: Array<{ args: string[] }> = [];
    try {
      await mkdir(join(cwd, '.omx'), { recursive: true });
      await writeFile(join(cwd, '.omx', 'setup-scope.json'), JSON.stringify({ scope: 'user', mergeAgents: false, force: true }));
      for (const platform of ['linux', 'win32'] as NodeJS.Platform[]) {
        calls.length = 0;
        const result = await runDeferredGlobalUpdate(cwd, ((_, args) => {
          calls.push({ args: args as string[] });
          return { once() { return this; }, unref() {} } as unknown as ReturnType<typeof import('node:child_process').spawn>;
        }) as typeof import('node:child_process').spawn, platform, 12345, ownership);
        assert.equal(result.ok, true);
        const payload = JSON.parse(await readFile(calls[0]?.args[1] ?? '', 'utf-8')) as { setupArgs: string[] };
        assert.deepEqual(payload.setupArgs, ['setup', '--scope', 'user', '--plugin', '--no-merge-agents']);
      }
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
});

describe('package-manager ownership', () => {
  const executable = '/configured/node_modules/oh-my-codex/dist/cli/omx.js';
  const packageRoot = '/configured/node_modules/oh-my-codex';

  async function createNpmRuntimePrefixFixture(includeRuntimeNpm = true) {
    const root = await mkdtemp(join(tmpdir(), 'omx-npm-runtime-prefix-'));
    const nodeRuntime = join(root, 'node-runtime');
    const currentNodeExecutable = join(nodeRuntime, 'bin', 'node');
    const npmCli = join(nodeRuntime, 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js');
    const npmPrefix = join(root, 'global-prefix');
    const globalInstallRoot = join(npmPrefix, 'lib', 'node_modules');
    const currentPackageRoot = join(globalInstallRoot, 'oh-my-codex');
    const currentExecutable = join(currentPackageRoot, 'dist', 'cli', 'omx.js');
    const pathBin = join(root, 'path-bin');
    await mkdir(dirname(currentNodeExecutable), { recursive: true });
    await writeFile(currentNodeExecutable, '');
    if (includeRuntimeNpm) {
      await mkdir(dirname(npmCli), { recursive: true });
      await writeFile(npmCli, '');
    }
    await mkdir(dirname(currentExecutable), { recursive: true });
    await writeFile(currentExecutable, '');
    await mkdir(pathBin, { recursive: true });
    await writeFile(join(pathBin, 'npm'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    return { root, currentNodeExecutable, npmCli, npmPrefix, globalInstallRoot, currentPackageRoot, currentExecutable, pathBin };
  }

  function ownershipDependencies(stamp: 'npm' | 'bun' | undefined, roots: { npm?: string; bunBin?: string }) {
    return {
      currentExecutable: executable,
      currentPackageRoot: packageRoot,
      readInstallStamp: async () => stamp
        ? { installed_version: '0.20.3', updated_at: '2026-07-22T00:00:00.000Z', package_manager: stamp }
        : null,
      realpath: (path: string) => path,
      resolveNpmGlobalInstallRoot: () => roots.npm ?? null,
      resolveBunGlobalBin: () => roots.bunBin ?? null,
      resolveBunCommand: () => '/configured/runtime/bun',
      resolveNpmCommand: () => ({ kind: 'node-script' as const, command: '/canonical/node', commandArgs: ['/canonical/npm-cli.js'] }),
      resolveNpmPrefix: () => '/configured',
      environment: { OMX_UPDATE_TEST: '1' },
    };
  }

  it('classifies only package roots outside node_modules as working-tree builds', () => {
    const realpath = (path: string): string => (path === '/opt/homebrew/lib/node_modules/oh-my-codex'
      ? '/Users/dev/Workspace/oh-my-codex'
      : path);
    assert.equal(isWorkingTreeInstall('/opt/homebrew/lib/node_modules/oh-my-codex', 'darwin', realpath), true);
    assert.equal(isWorkingTreeInstall('/opt/homebrew/lib/node_modules/oh-my-codex', 'darwin', (path) => path), false);
    assert.equal(isWorkingTreeInstall('/root/.bun/install/global/node_modules/oh-my-codex', 'darwin', (path) => path), false);
    assert.equal(isWorkingTreeInstall('C:\\Users\\dev\\AppData\\Roaming\\npm\\node_modules\\oh-my-codex', 'win32', (path) => path), false);
    assert.equal(isWorkingTreeInstall('/Users/dev/Workspace/oh-my-codex', 'darwin', () => {
      throw new Error('unresolvable');
    }), false);
  });

  it('selects a validated npm owner from isolated roots', async () => {
    assert.deepEqual(await resolvePackageManagerOwnership(ownershipDependencies('npm', {
      npm: '/configured/node_modules',
    })), {
      manager: 'npm',
      npmCommand: { kind: 'node-script', command: '/canonical/node', commandArgs: ['/canonical/npm-cli.js'] },
      npmPrefix: '/configured',
      globalInstallRoot: '/configured/node_modules',
      packageRoot: '/configured/node_modules/oh-my-codex',
      environment: {},
    });
  });

  it('recovers an npm owner from a stale Bun stamp without deleting the stamp', async () => {
    const ownership = await resolvePackageManagerOwnership(ownershipDependencies('bun', {
      npm: '/configured/node_modules',
    }));

    assert.equal(ownership?.manager, 'npm');
  });

  it('freezes CODEX_HOME for deferred setup and update finalization', async () => {
    const ownership = await resolvePackageManagerOwnership({
      ...ownershipDependencies('npm', { npm: '/configured/node_modules' }),
      environment: { CODEX_HOME: '/configured/codex-home' },
    });
    assert.deepEqual(ownership?.environment, { CODEX_HOME: '/configured/codex-home' });
  });

  it('forwards either npm prefix spelling only when set', async () => {
    for (const [key, value] of [
      ['NPM_CONFIG_PREFIX', '/uppercase-prefix'],
      ['npm_config_prefix', '/lowercase-prefix'],
    ] as const) {
      const ownership = await resolvePackageManagerOwnership({
        ...ownershipDependencies('npm', { npm: '/configured/node_modules' }),
        environment: { [key]: value },
      });
      assert.equal(ownership?.environment[key], value);
      assert.deepEqual(Object.keys(ownership?.environment ?? {}), [key]);
    }

    const ownership = await resolvePackageManagerOwnership({
      ...ownershipDependencies('npm', { npm: '/configured/node_modules' }),
      environment: {},
    });
    assert.equal(ownership?.manager, 'npm');
    assert.deepEqual(ownership?.environment, {});
  });

  it('resolves a normal npm Node-shebang launch from its installed npm CLI without lifecycle provenance', async () => {
    let npmCommand: Extract<PackageManagerOwnership, { manager: 'npm' }>['npmCommand'] | undefined;
    const ownership = await resolvePackageManagerOwnership({
      ...ownershipDependencies('npm', { npm: '/fake/npm/lib/node_modules' }),
      currentExecutable: '/fake/npm/lib/node_modules/oh-my-codex/dist/cli/omx.js',
      currentPackageRoot: '/fake/npm/lib/node_modules/oh-my-codex',
      currentNodeExecutable: '/fake/npm/bin/node',
      resolveNpmCommand: () => null,
      resolveNpmGlobalInstallRoot: (command) => {
        npmCommand = command;
        return '/fake/npm/lib/node_modules';
      },
      resolveNpmPrefix: () => '/fake/npm',
      environment: {},
    });
    assert.deepEqual(npmCommand, {
      kind: 'node-script', command: '/fake/npm/bin/node', commandArgs: ['/fake/npm/lib/node_modules/npm/bin/npm-cli.js'],
    });
    assert.deepEqual(ownership, {
      manager: 'npm',
      npmCommand: npmCommand!,
      npmPrefix: '/fake/npm',
      globalInstallRoot: '/fake/npm/lib/node_modules',
      packageRoot: '/fake/npm/lib/node_modules/oh-my-codex',
      environment: {},
    });
    assert.equal(await resolvePackageManagerOwnership({
      ...ownershipDependencies('npm', { npm: '/fake/npm/lib/node_modules' }),
      currentExecutable: '/fake/npm/lib/node_modules/oh-my-codex/dist/cli/omx.js',
      currentPackageRoot: '/fake/npm/lib/node_modules/oh-my-codex',
      currentNodeExecutable: '/fake/npm/bin/node',
      resolveNpmCommand: () => null,
      realpath: (path) => {
        if (path.endsWith('/npm/bin/npm-cli.js')) throw new Error('missing npm CLI');
        return path;
      },
      environment: {},
    }), null, 'missing installed npm CLI must fail closed');
  });

  it('resolves npm from the Node runtime with a separate global prefix', async () => {
    const fixture = await createNpmRuntimePrefixFixture();
    let npmCommand: Extract<PackageManagerOwnership, { manager: 'npm' }>['npmCommand'] | undefined;
    try {
      assert.equal(existsSync(join(fixture.globalInstallRoot, 'npm', 'bin', 'npm-cli.js')), false);
      const ownership = await resolvePackageManagerOwnership({
        currentExecutable: fixture.currentExecutable,
        currentPackageRoot: fixture.currentPackageRoot,
        currentNodeExecutable: fixture.currentNodeExecutable,
        platform: 'darwin',
        readInstallStamp: async () => null,
        realpath: realpathSync,
        resolveNpmCommand: () => null,
        resolveNpmGlobalInstallRoot: (command) => {
          npmCommand = command;
          return fixture.globalInstallRoot;
        },
        resolveNpmPrefix: () => fixture.npmPrefix,
        resolveBunGlobalBin: () => null,
        resolveBunCommand: () => null,
        environment: { PATH: fixture.pathBin },
      });

      assert.deepEqual(npmCommand, {
        kind: 'node-script',
        command: fixture.currentNodeExecutable,
        commandArgs: [fixture.npmCli],
      });
      assert.equal(ownership?.manager, 'npm');
      assert.equal(ownership?.globalInstallRoot, fixture.globalInstallRoot);
      assert.equal(ownership?.npmPrefix, fixture.npmPrefix);
      assert.equal(ownership?.packageRoot, fixture.currentPackageRoot);
    } finally {
      await rm(fixture.root, { recursive: true, force: true });
    }
  });

  it('rejects a Node runtime npm whose reported global prefix does not contain the install root', async () => {
    const fixture = await createNpmRuntimePrefixFixture();
    const mismatchedPrefix = join(fixture.root, 'unrelated-prefix');
    await mkdir(mismatchedPrefix);
    let npmCommand: Extract<PackageManagerOwnership, { manager: 'npm' }>['npmCommand'] | undefined;
    try {
      const ownership = await resolvePackageManagerOwnership({
        currentExecutable: fixture.currentExecutable,
        currentPackageRoot: fixture.currentPackageRoot,
        currentNodeExecutable: fixture.currentNodeExecutable,
        platform: 'darwin',
        readInstallStamp: async () => null,
        realpath: realpathSync,
        resolveNpmCommand: () => null,
        resolveNpmGlobalInstallRoot: (command) => {
          npmCommand = command;
          return fixture.globalInstallRoot;
        },
        resolveNpmPrefix: () => mismatchedPrefix,
        resolveBunGlobalBin: () => null,
        resolveBunCommand: () => null,
        environment: { PATH: fixture.pathBin },
      });

      assert.deepEqual(npmCommand, {
        kind: 'node-script',
        command: fixture.currentNodeExecutable,
        commandArgs: [fixture.npmCli],
      });
      assert.equal(ownership, null);
    } finally {
      await rm(fixture.root, { recursive: true, force: true });
    }
  });

  it('does not trust an npm found only on PATH', async () => {
    const fixture = await createNpmRuntimePrefixFixture(false);
    let npmRootQueries = 0;
    try {
      assert.equal(existsSync(fixture.npmCli), false);
      assert.equal(existsSync(join(fixture.globalInstallRoot, 'npm', 'bin', 'npm-cli.js')), false);
      assert.equal(existsSync(join(fixture.pathBin, 'npm')), true);
      const ownership = await resolvePackageManagerOwnership({
        currentExecutable: fixture.currentExecutable,
        currentPackageRoot: fixture.currentPackageRoot,
        currentNodeExecutable: fixture.currentNodeExecutable,
        platform: 'darwin',
        readInstallStamp: async () => null,
        realpath: realpathSync,
        resolveNpmCommand: () => null,
        resolveNpmGlobalInstallRoot: () => {
          npmRootQueries += 1;
          return fixture.globalInstallRoot;
        },
        resolveNpmPrefix: () => fixture.npmPrefix,
        resolveBunGlobalBin: () => null,
        resolveBunCommand: () => null,
        environment: { PATH: fixture.pathBin },
      });

      assert.equal(ownership, null);
      assert.equal(npmRootQueries, 0);
    } finally {
      await rm(fixture.root, { recursive: true, force: true });
    }
  });

  it('resolves npm from the selected global OMX root before a Node runtime sibling on Windows', async () => {
    let npmCommand: Extract<PackageManagerOwnership, { manager: 'npm' }>['npmCommand'] | undefined;
    const ownership = await resolvePackageManagerOwnership({
      ...ownershipDependencies('npm', { npm: 'C:\\Users\\alice\\AppData\\Roaming\\npm\\node_modules' }),
      platform: 'win32',
      currentExecutable: 'C:\\Users\\alice\\AppData\\Roaming\\npm\\node_modules\\oh-my-codex\\dist\\cli\\omx.js',
      currentPackageRoot: 'C:\\Users\\alice\\AppData\\Roaming\\npm\\node_modules\\oh-my-codex',
      currentNodeExecutable: 'C:\\Program Files\\nodejs\\node.exe',
      resolveNpmCommand: () => null,
      resolveNpmGlobalInstallRoot: (command) => {
        npmCommand = command;
        return 'C:\\Users\\alice\\AppData\\Roaming\\npm\\node_modules';
      },
      resolveNpmPrefix: () => 'C:\\Users\\alice\\AppData\\Roaming\\npm',
      environment: {},
    });

    assert.deepEqual(npmCommand, {
      kind: 'node-script',
      command: 'C:\\Program Files\\nodejs\\node.exe',
      commandArgs: ['C:\\Users\\alice\\AppData\\Roaming\\npm\\node_modules\\npm\\bin\\npm-cli.js'],
    });
    assert.equal(ownership?.manager, 'npm');
  });

  it('resolves a normal Bun Node-shebang launch only from its configured install root and matching shim', async () => {
    const ownership = await resolvePackageManagerOwnership({
      ...ownershipDependencies('bun', { bunBin: '/fake/bun/bin' }),
      currentExecutable: '/fake/bun/install/global/node_modules/oh-my-codex/dist/cli/omx.js',
      currentPackageRoot: '/fake/bun/install/global/node_modules/oh-my-codex',
      bunInstallRoot: '/fake/bun',
      resolveBunCommand: () => null,
      environment: {},
      realpath: (path) => (({
        '/fake/bun/bin/omx': '/fake/bun/install/global/node_modules/oh-my-codex/dist/cli/omx.js',
      } as Record<string, string>)[path] ?? path),
    });
    assert.deepEqual(ownership, {
      manager: 'bun',
      bunCommand: '/fake/bun/bin/bun',
      bunGlobalBin: '/fake/bun/bin',
      bunShim: '/fake/bun/bin/omx',
      bunInstallRoot: '/fake/bun',
      npmPrefix: '/fake/bun/install/global/node_modules',
      globalInstallRoot: '/fake/bun/install/global/node_modules',
      packageRoot: '/fake/bun/install/global/node_modules/oh-my-codex',
      environment: { BUN_INSTALL: '/fake/bun' },
    });
    assert.equal(await resolvePackageManagerOwnership({
      ...ownershipDependencies('bun', { bunBin: '/fake/bun/bin' }),
      currentExecutable: '/fake/bun/install/global/node_modules/oh-my-codex/dist/cli/omx.js',
      currentPackageRoot: '/fake/bun/install/global/node_modules/oh-my-codex',
      resolveBunCommand: () => null,
      bunInstallRoot: undefined,
      environment: {},
    }), null, 'missing Bun command provenance must fail closed');
  });

  it('queries Bun global-bin under the frozen configured environment', () => {
    const calls: Array<{ command: string; args: string[]; environment: NodeJS.ProcessEnv | undefined }> = [];
    const bin = resolveBunGlobalBin(
      '/fake/bun/bin/bun',
      { BUN_INSTALL: '/fake/bun', PATH: '/frozen/path' },
      ((command, args, options) => {
        calls.push({ command, args: args as string[], environment: options?.env });
        return { status: 0, stdout: '/fake/bun/bin\n', stderr: '', error: undefined } as ReturnType<typeof import('node:child_process').spawnSync>;
      }) as typeof import('node:child_process').spawnSync,
    );

    assert.equal(bin, '/fake/bun/bin');
    assert.deepEqual(calls, [{
      command: '/fake/bun/bin/bun',
      args: ['pm', 'bin', '-g'],
      environment: { BUN_INSTALL: '/fake/bun', PATH: '/frozen/path' },
    }]);
  });

  it('resolves an unstamped Bun install after confirming its canonical shim and configured root', async () => {
    const ownership = await resolvePackageManagerOwnership({
      ...ownershipDependencies(undefined, { bunBin: '/fake/bun/bin' }),
      currentExecutable: '/fake/bun/install/global/node_modules/oh-my-codex/dist/cli/omx.js',
      currentPackageRoot: '/fake/bun/install/global/node_modules/oh-my-codex',
      bunInstallRoot: '/fake/bun',
      resolveBunCommand: () => '/fake/bun/bin/bun',
      environment: {},
      realpath: (path) => (({
        '/fake/bun/bin/omx': '/fake/bun/install/global/node_modules/oh-my-codex/dist/cli/omx.js',
      } as Record<string, string>)[path] ?? path),
    });

    assert.deepEqual(ownership, {
      manager: 'bun',
      bunCommand: '/fake/bun/bin/bun',
      bunGlobalBin: '/fake/bun/bin',
      bunShim: '/fake/bun/bin/omx',
      bunInstallRoot: '/fake/bun',
      npmPrefix: '/fake/bun/install/global/node_modules',
      globalInstallRoot: '/fake/bun/install/global/node_modules',
      packageRoot: '/fake/bun/install/global/node_modules/oh-my-codex',
      environment: { BUN_INSTALL: '/fake/bun' },
    });
  });

  it('recovers a Bun owner from a stale npm stamp without deleting the stamp', async () => {
    const ownership = await resolvePackageManagerOwnership({
      ...ownershipDependencies('npm', { bunBin: '/fake/bun/bin' }),
      currentExecutable: '/fake/bun/install/global/node_modules/oh-my-codex/dist/cli/omx.js',
      currentPackageRoot: '/fake/bun/install/global/node_modules/oh-my-codex',
      bunInstallRoot: '/fake/bun',
      resolveBunCommand: () => '/fake/bun/bin/bun',
      environment: {},
      realpath: (path) => (({
        '/fake/bun/bin/omx': '/fake/bun/install/global/node_modules/oh-my-codex/dist/cli/omx.js',
      } as Record<string, string>)[path] ?? path),
    });

    assert.equal(ownership?.manager, 'bun');
  });

  it('fails closed when npm and Bun ownership both validate, even with a manager stamp', async () => {
    for (const stamp of [undefined, 'npm', 'bun'] as const) {
      const ownership = await resolvePackageManagerOwnership({
        ...ownershipDependencies(stamp, {
          npm: '/fake/bun/install/global/node_modules',
          bunBin: '/fake/bun/bin',
        }),
        currentExecutable: '/fake/bun/install/global/node_modules/oh-my-codex/dist/cli/omx.js',
        currentPackageRoot: '/fake/bun/install/global/node_modules/oh-my-codex',
        bunInstallRoot: '/fake/bun',
        resolveBunCommand: () => '/fake/bun/bin/bun',
        resolveNpmPrefix: () => '/fake/bun/install/global',
        environment: {},
        realpath: (path) => (({
          '/fake/bun/bin/omx': '/fake/bun/install/global/node_modules/oh-my-codex/dist/cli/omx.js',
        } as Record<string, string>)[path] ?? path),
      });

      assert.equal(ownership, null);
    }
  });

  it('uses platform-correct canonical paths for a Windows Bun .cmd shim', async () => {
    const ownership = await resolvePackageManagerOwnership({
      ...ownershipDependencies('bun', { bunBin: 'C:\\Users\\alice\\.bun\\bin' }),
      platform: 'win32',
      bunInstallRoot: 'C:\\Users\\alice\\.bun',
      currentExecutable: 'C:\\Users\\alice\\.bun\\install\\global\\node_modules\\oh-my-codex\\dist\\cli\\omx.js',
      currentPackageRoot: 'C:\\Users\\alice\\.bun\\install\\global\\node_modules\\oh-my-codex',
      resolveBunCommand: () => null,
      environment: {},
      realpath: (path) => path,
    });
    assert.deepEqual(ownership, {
      manager: 'bun',
      bunCommand: 'C:\\Users\\alice\\.bun\\bin\\bun.exe',
      bunGlobalBin: 'C:\\Users\\alice\\.bun\\bin',
      bunShim: 'C:\\Users\\alice\\.bun\\bin\\omx.cmd',
      bunInstallRoot: 'C:\\Users\\alice\\.bun',
      npmPrefix: 'C:\\Users\\alice\\.bun\\install\\global\\node_modules',
      globalInstallRoot: 'C:\\Users\\alice\\.bun\\install\\global\\node_modules',
      packageRoot: 'C:\\Users\\alice\\.bun\\install\\global\\node_modules\\oh-my-codex',
      environment: { BUN_INSTALL: 'C:\\Users\\alice\\.bun' },
    });
  });

  it('derives a fresh Bun installation root from its canonical executable without ambient PATH lookup', async () => {
    const ownership = await resolvePackageManagerOwnership({
      ...ownershipDependencies('bun', { bunBin: 'C:\\Users\\alice\\.bun\\bin' }),
      platform: 'win32',
      currentExecutable: 'C:\\Users\\alice\\.bun\\install\\global\\node_modules\\oh-my-codex\\dist\\cli\\omx.js',
      currentPackageRoot: 'C:\\Users\\alice\\.bun\\install\\global\\node_modules\\oh-my-codex',
      bunInstallRoot: undefined,
      resolveBunCommand: () => 'C:\\Users\\alice\\.bun\\bin\\bun.exe',
      environment: {},
      realpath: (path) => path,
    });

    assert.deepEqual(ownership, {
      manager: 'bun',
      bunCommand: 'C:\\Users\\alice\\.bun\\bin\\bun.exe',
      bunGlobalBin: 'C:\\Users\\alice\\.bun\\bin',
      bunShim: 'C:\\Users\\alice\\.bun\\bin\\omx.cmd',
      bunInstallRoot: 'C:\\Users\\alice\\.bun',
      npmPrefix: 'C:\\Users\\alice\\.bun\\install\\global\\node_modules',
      globalInstallRoot: 'C:\\Users\\alice\\.bun\\install\\global\\node_modules',
      packageRoot: 'C:\\Users\\alice\\.bun\\install\\global\\node_modules\\oh-my-codex',
      environment: { BUN_INSTALL: 'C:\\Users\\alice\\.bun' },
    });
  });

  it('rejects Bun shim evidence when BUN_INSTALL cannot bind the command and global target', async () => {
    let npmCalls = 0;
    const ownership = await resolvePackageManagerOwnership({
      ...ownershipDependencies('bun', { bunBin: '/configured/bun/bin' }),
      bunInstallRoot: '/missing/developer-bun',
      currentExecutable: '/links/omx.js',
      currentPackageRoot: '/links/package',
      realpath: (path: string) => {
        if (path === '/missing/developer-bun') throw new Error('missing BUN_INSTALL');
        return path;
      },
      resolveNpmGlobalInstallRoot: () => { npmCalls += 1; return null; },
    });
    assert.equal(ownership, null);
    assert.equal(npmCalls, 1, 'A stale stamp cannot suppress independent live ownership validation.');
  });

  it('fails closed for missing, ambiguous, stale, or non-shim Bun ownership evidence', async () => {
    assert.equal(await resolvePackageManagerOwnership(ownershipDependencies(undefined, {})), null);
    assert.equal((await resolvePackageManagerOwnership(ownershipDependencies('bun', {
      npm: '/configured/node_modules',
    })))?.manager, 'npm', 'a stale Bun stamp must yield to one uniquely validated npm owner');
    assert.equal(await resolvePackageManagerOwnership({
      ...ownershipDependencies('bun', { bunBin: '/configured/bun/bin' }),
      resolveBunGlobalBin: () => '/configured/bun/bin',
      realpath: (path) => path,
    }), null);
    assert.equal(await resolvePackageManagerOwnership({
      ...ownershipDependencies('bun', { bunBin: '/fake/bun/bin' }),
      currentExecutable: '/fake/bun/install/global/node_modules/oh-my-codex/dist/cli/omx.js',
      currentPackageRoot: '/fake/bun/install/global/node_modules/oh-my-codex',
      bunInstallRoot: '/fake/bun',
      resolveBunCommand: () => '/other/bun',
      environment: {},
    }), null, 'Bun executable provenance must bind to the configured installation target.');
  });

  it('uses the frozen Bun command for stable and deferred updates and rejects Bun dev before spawning', async () => {
    const owner: PackageManagerOwnership = {
      manager: 'bun',
      bunCommand: '/configured/runtime/bun',
      bunGlobalBin: '/configured/bun/bin',
      bunShim: '/configured/bun/bin/omx',
      bunInstallRoot: '/configured/bun',
      globalInstallRoot: '/configured/node_modules',
      packageRoot: '/configured/node_modules/oh-my-codex',
      npmPrefix: '/configured',
      environment: { OMX_UPDATE_TEST: '1', BUN_INSTALL: '/configured/bun' },
    };
    const calls: Array<{ command: string; args: string[] }> = [];
    const spawnProcess = ((command: string, args: string[]) => {
      calls.push({ command, args });
      return { status: 0, stdout: '', stderr: '' };
    }) as typeof import('node:child_process').spawnSync;
    assert.deepEqual(runGlobalUpdate('oh-my-codex@latest', spawnProcess, 'linux', owner), { ok: true, stderr: '' });
    assert.deepEqual(calls, [{ command: '/configured/runtime/bun', args: ['add', '--global', '--ignore-scripts', 'oh-my-codex@latest'] }]);
    calls.length = 0;
    const incompleteOwner: PackageManagerOwnership = {
      ...owner,
      bunInstallRoot: undefined,
      environment: { OMX_UPDATE_TEST: '1' },
    };
    assert.deepEqual(runGlobalUpdate('oh-my-codex@latest', spawnProcess, 'linux', incompleteOwner), {
      ok: false,
      stderr: 'The package-manager ownership transaction is incomplete.',
    });
    assert.deepEqual(calls, []);
    assert.deepEqual(runGlobalUpdate('github:Yeachan-Heo/oh-my-codex#dev', spawnProcess, 'linux', owner), {
      ok: false, stderr: 'Bun dev updates are not yet supported',
    });
    assert.deepEqual(calls, []);

    const cwd = await mkdtemp(join(tmpdir(), 'omx-deferred-bun-'));
    try {
      const deferredCalls: Array<{ command: string; args: string[] }> = [];
      const deferredOwner: PackageManagerOwnership = {
        ...owner,
        environment: { ...owner.environment, CODEX_HOME: join(cwd, 'codex-home') },
      };
      const deferred = await runDeferredGlobalUpdate(cwd, ((command, args) => {
        deferredCalls.push({ command, args: args as string[] });
        return { once() { return this; }, unref() {} } as unknown as ReturnType<typeof import('node:child_process').spawn>;
      }) as typeof import('node:child_process').spawn, 'linux', 12345, deferredOwner);
      assert.equal(deferred.ok, true);
      assert.equal(deferredCalls[0]?.command, process.execPath);
      assert.match(deferredCalls[0]?.args[0] ?? '', /update-worker\.js$/);
      const payload = JSON.parse(await readFile(deferredCalls[0]?.args[1] ?? '', 'utf-8')) as { ownership: PackageManagerOwnership; setupArgs: string[] };
      assert.deepEqual(payload.ownership, deferredOwner);
      assert.deepEqual(payload.setupArgs, ['setup', '--scope', 'user', '--plugin']);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('rejects malformed frozen npm and Bun ownership before spawning a manager or deferred worker', async () => {
    const malformedOwners: PackageManagerOwnership[] = [
      {
        ...frozenNpmOwnership,
        npmCommand: { kind: 'node-script', command: '/untrusted/npm-launcher', commandArgs: [] },
      },
      {
        manager: 'bun',
        bunCommand: '/untrusted/bun-launcher',
        bunGlobalBin: '',
        bunShim: '',
        bunInstallRoot: '/configured/bun',
        globalInstallRoot: '/configured/node_modules',
        packageRoot: '/configured/node_modules/oh-my-codex',
        npmPrefix: '/configured',
        environment: { BUN_INSTALL: '/configured/bun' },
      },
    ];
    const cwd = await mkdtemp(join(tmpdir(), 'omx-malformed-frozen-ownership-'));
    try {
      for (const ownership of malformedOwners) {
        const managerCalls: string[] = [];
        const result = runGlobalUpdate('oh-my-codex@latest', ((command: string) => {
          managerCalls.push(command);
          return { status: 0, signal: null, error: undefined, stdout: '', stderr: '', output: [null, '', ''], pid: 0 };
        }) as typeof import('node:child_process').spawnSync, 'linux', ownership);
        assert.deepEqual(result, { ok: false, stderr: 'The package-manager ownership transaction is incomplete.' });
        assert.deepEqual(managerCalls, []);

        const workerCalls: string[] = [];
      const deferred = await runDeferredGlobalUpdate(cwd, ((command) => {
          workerCalls.push(command);
          return { once() { return this; }, unref() {} } as unknown as ReturnType<typeof import('node:child_process').spawn>;
        }) as typeof import('node:child_process').spawn, 'linux', 12345, ownership);
        assert.deepEqual(deferred.ok, false);
        assert.deepEqual(workerCalls, []);
      }
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
});
