import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmod, cp, link, mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, relative, sep } from 'node:path';
import { buildMergedConfig } from '../../config/generator.js';
import type { CatalogManifest } from '../../catalog/schema.js';
import { getSetupInstallableSkillNames } from '../../catalog/installable.js';
import { reconcileNativeSessionStart, writeSessionStart } from '../../hooks/session.js';
import { readSubagentTrackingState, recordSubagentTurnForSession } from '../../subagents/tracker.js';
import { materializePackagedOmxPluginCache, resolvePackagedOmxMarketplace } from '../plugin-marketplace.js';
import {
  buildOmxPluginMcpManifest,
  OMX_FIRST_PARTY_MCP_ENTRYPOINTS,
  OMX_FIRST_PARTY_MCP_PLUGIN_TARGETS,
  OMX_FIRST_PARTY_MCP_SERVER_NAMES,
  OMX_PLUGIN_MCP_COMMAND,
  OMX_PLUGIN_MCP_SERVE_SUBCOMMAND,
} from '../../config/omx-first-party-mcp.js';

type PackageJson = {
  version: string;
};


type PluginManifest = {
  name?: string;
  version?: string;
  skills?: string;
  agents?: string;
  prompts?: string;
  hooks?: string;
  mcpServers?: string;
  apps?: string;
  interface?: {
    displayName?: string;
    shortDescription?: string;
    longDescription?: string;
    developerName?: string;
    category?: string;
  };
};

type Marketplace = {
  name?: string;
  interface?: { displayName?: string };
  plugins?: Array<{
    name?: string;
    source?: { source?: string; path?: string };
    policy?: { installation?: string; authentication?: string };
    category?: string;
  }>;
};

const root = process.cwd();
const pluginName = 'oh-my-codex';
const pluginRoot = join(root, 'plugins', pluginName);
const pluginManifestPath = join(pluginRoot, '.codex-plugin', 'plugin.json');
const pluginMcpPath = join(pluginRoot, '.mcp.json');
const pluginAppsPath = join(pluginRoot, '.app.json');
const pluginHooksPath = join(pluginRoot, 'hooks', 'hooks.json');
const pluginHookLauncherPath = join(pluginRoot, 'hooks', 'codex-native-hook.mjs');
const marketplacePath = join(root, '.agents', 'plugins', 'marketplace.json');
const omxBin = join(root, 'dist', 'cli', 'omx.js');

type PluginMcpManifest = {
  mcpServers?: Record<string, {
    command?: string;
    args?: string[];
    enabled?: boolean;
  }>;
};

type PluginAppsManifest = {
  apps?: Record<string, unknown>;
};

async function readJson<T>(path: string): Promise<T> {
  return JSON.parse(await readFile(path, 'utf-8')) as T;
}

async function writeJson(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(value, null, 2), 'utf-8');
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function listFiles(dir: string, base = dir): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = await Promise.all(entries.map(async (entry) => {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) return listFiles(fullPath, base);
    if (entry.isFile()) return [relative(base, fullPath).split(sep).join('/')];
    return [];
  }));
  return files.flat().sort();
}

async function writeOmxShim(binDir: string): Promise<void> {
  await mkdir(binDir, { recursive: true });

  if (process.platform === 'win32') {
    await writeFile(
      join(binDir, 'omx.cmd'),
      `@echo off\r\n"${process.execPath}" "${omxBin}" %*\r\n`,
      'utf-8',
    );
    return;
  }

  const shimPath = join(binDir, 'omx');
  await writeFile(
    shimPath,
    `#!/bin/sh\nexec "${process.execPath}" "${omxBin}" "$@"\n`,
    'utf-8',
  );
  await chmod(shimPath, 0o755);
}

async function createPluginMirrorFixtureRoot(): Promise<string> {
  const fixtureRoot = await mkdtemp(join(tmpdir(), 'omx-plugin-mirror-fixture-'));
  await Promise.all([
    mkdir(join(fixtureRoot, 'plugins'), { recursive: true }),
    mkdir(join(fixtureRoot, 'src', 'catalog'), { recursive: true }),
  ]);
  await Promise.all([
    cp(join(root, 'package.json'), join(fixtureRoot, 'package.json')),
    cp(join(root, 'plugins', pluginName), join(fixtureRoot, 'plugins', pluginName), { recursive: true }),
    cp(join(root, 'skills'), join(fixtureRoot, 'skills'), { recursive: true }),
    cp(join(root, 'templates'), join(fixtureRoot, 'templates'), { recursive: true }),
    cp(join(root, 'src', 'catalog', 'manifest.json'), join(fixtureRoot, 'src', 'catalog', 'manifest.json')),
  ]);
  return fixtureRoot;
}

async function assertSyncPluginRepairsMissingHooksPointer(): Promise<void> {
  const fixtureRoot = await createPluginMirrorFixtureRoot();
  try {
    const fixtureManifestPath = join(fixtureRoot, 'plugins', pluginName, '.codex-plugin', 'plugin.json');
    const fixtureHooksPath = join(fixtureRoot, 'plugins', pluginName, 'hooks', 'hooks.json');
    const originalManifest = await readFile(fixtureManifestPath, 'utf-8');
    const manifest = JSON.parse(originalManifest) as PluginManifest;
    delete manifest.hooks;
    await writeFile(fixtureManifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf-8');

    const result = spawnSync(process.execPath, [join(root, 'dist', 'scripts', 'sync-plugin-mirror.js')], {
      cwd: fixtureRoot,
      encoding: 'utf-8',
      env: {
        ...process.env,
        OMX_AUTO_UPDATE: '0',
      },
    });

    assert.equal(result.status, 0, result.stderr || result.stdout);
    const repairedManifest = await readJson<PluginManifest>(fixtureManifestPath);
    assert.equal(repairedManifest.hooks, './hooks/hooks.json');

    const hooksManifest = await readJson<{ hooks?: Record<string, Array<{ matcher?: string }>> }>(fixtureHooksPath);
    const preToolUseEntries = hooksManifest.hooks?.PreToolUse ?? [];
    assert.notEqual(preToolUseEntries.length, 0, 'fixture sync should keep PreToolUse hook entries');
    assert.deepEqual(
      preToolUseEntries.map((entry) => entry.matcher).filter((matcher): matcher is string => typeof matcher === 'string'),
      [],
      'fixture sync must not reintroduce a Bash-only PreToolUse matcher',
    );
  } finally {
    await rm(fixtureRoot, { recursive: true, force: true });
  }
}

async function assertSyncPluginCheckRejectsLauncherWithoutContract(): Promise<void> {
  const fixtureRoot = await createPluginMirrorFixtureRoot();
  try {
    const fixtureHookLauncherPath = join(fixtureRoot, 'plugins', pluginName, 'hooks', 'codex-native-hook.mjs');
    const launcher = await readFile(fixtureHookLauncherPath, 'utf-8');
    await writeFile(
      fixtureHookLauncherPath,
      launcher
        .replace('omx-plugin-hook-launcher:v1', 'omx-plugin-hook-launcher:missing')
        .replace("import { spawn } from 'node:child_process';", "import { createHmac } from 'node:crypto';\nimport { spawn } from 'node:child_process';"),
      'utf-8',
    );

    const result = spawnSync(process.execPath, [join(root, 'dist', 'scripts', 'sync-plugin-mirror.js'), '--check'], {
      cwd: fixtureRoot,
      encoding: 'utf-8',
      env: {
        ...process.env,
        OMX_AUTO_UPDATE: '0',
      },
    });

    assert.notEqual(result.status, 0, 'sync-plugin-mirror --check should reject launcher contract drift');
    assert.match(result.stderr, /plugin_bundle_metadata_out_of_sync/);
    assert.match(result.stderr, /kind=hook-launcher/);
    assert.match(result.stderr, /prohibitedMarkers/);
  } finally {
    await rm(fixtureRoot, { recursive: true, force: true });
  }
}

async function assertPluginHookEventsAlignWithLauncher(): Promise<void> {
  const hooksManifest = await readJson<{ hooks?: Record<string, unknown> }>(pluginHooksPath);
  const launcher = await readFile(pluginHookLauncherPath, 'utf-8');
  const eventSetMatch = launcher.match(/const CODEX_HOOK_EVENT_NAMES = new Set\(\[([\s\S]*?)\]\);/);
  assert.ok(eventSetMatch, 'plugin hook launcher should declare a CODEX_HOOK_EVENT_NAMES set');
  const launcherEvents = Array.from(eventSetMatch[1].matchAll(/'([^']+)'/g), (match) => match[1]).sort();
  assert.deepEqual(
    launcherEvents,
    Object.keys(hooksManifest.hooks ?? {}).sort(),
    'plugin hook launcher event allowlist must stay aligned with generated plugin hooks manifest',
  );
}

async function assertPluginHookLaunchesPostCompactFromCache(): Promise<void> {
  const cacheRoot = await mkdtemp(join(tmpdir(), 'omx-plugin-hook-cache-'));
  const cachePluginRoot = join(cacheRoot, pluginName, 'local');
  const shimDir = join(cacheRoot, 'bin');
  await cp(pluginRoot, cachePluginRoot, { recursive: true });
  await writeOmxShim(shimDir);

  try {
    const payload = JSON.stringify({
      hook_event_name: 'PostCompact',
      session_id: 'omx-plugin-hook-postcompact-smoke',
      transcript_path: join(cacheRoot, 'missing-transcript.jsonl'),
      cwd: cacheRoot,
    });
    const result = spawnSync(process.execPath, [join(cachePluginRoot, 'hooks', 'codex-native-hook.mjs')], {
      cwd: cachePluginRoot,
      encoding: 'utf-8',
      input: payload,
      env: {
        ...process.env,
        PATH: `${shimDir}${delimiter}${process.env.PATH || ''}`,
        OMX_AUTO_UPDATE: '0',
        OMX_NOTIFY_FALLBACK: '0',
        OMX_HOOK_DERIVED_SIGNALS: '0',
        OMX_ROOT: join(cacheRoot, '.omx-root'),
        OMX_SESSION_ID: 'omx-plugin-hook-postcompact-smoke',
        OMX_SOURCE_CWD: cacheRoot,
        OMX_ENTRY_PATH: omxBin,
        OMX_CODEX_LAUNCH_ID: 'omx-plugin-hook-postcompact-smoke-launch',
        OMX_STARTUP_CWD: cacheRoot,
      },
    });

    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.equal(result.stdout, '', 'PostCompact plugin hook launcher should emit no stdout');
    assert.doesNotMatch(result.stderr, /MODULE_NOT_FOUND|Cannot find module/);
  } finally {
    await rm(cacheRoot, { recursive: true, force: true });
  }
}

async function assertPluginHookDelegatesPostCompactToPinnedCommand(): Promise<void> {
  const cacheRoot = await mkdtemp(join(tmpdir(), 'omx-plugin-hook-delegate-'));
  const cachePluginRoot = join(cacheRoot, pluginName, 'local');
  const recorderPath = join(cacheRoot, 'record-hook.mjs');
  const argsPath = join(cacheRoot, 'recorded-args.json');
  const stdinPath = join(cacheRoot, 'recorded-stdin.json');
  await cp(pluginRoot, cachePluginRoot, { recursive: true });
  await writeFile(
    recorderPath,
    [
      "import { writeFileSync } from 'node:fs';",
      "const chunks = [];",
      "for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk));",
      `writeFileSync(${JSON.stringify(argsPath)}, JSON.stringify(process.argv.slice(2)));`,
      `writeFileSync(${JSON.stringify(stdinPath)}, Buffer.concat(chunks));`,
      "",
    ].join('\n'),
    'utf-8',
  );
  await writeJson(join(cachePluginRoot, 'hooks', 'omx-command.json'), {
    command: process.execPath,
    argsPrefix: [recorderPath],
  });

  try {
    const payload = JSON.stringify({
      hook_event_name: 'PostCompact',
      session_id: 'omx-plugin-hook-postcompact-delegate',
      transcript_path: join(cacheRoot, 'missing-transcript.jsonl'),
      cwd: cacheRoot,
    });
    const result = spawnSync(process.execPath, [join(cachePluginRoot, 'hooks', 'codex-native-hook.mjs')], {
      cwd: cachePluginRoot,
      encoding: 'utf-8',
      input: payload,
      env: {
        ...process.env,
        OMX_AUTO_UPDATE: '0',
        OMX_NOTIFY_FALLBACK: '0',
        OMX_HOOK_DERIVED_SIGNALS: '0',
        OMX_ROOT: join(cacheRoot, '.omx-root'),
        OMX_SESSION_ID: 'omx-plugin-hook-postcompact-delegate',
        OMX_SOURCE_CWD: cacheRoot,
        OMX_ENTRY_PATH: omxBin,
        OMX_CODEX_LAUNCH_ID: 'omx-plugin-hook-postcompact-delegate-launch',
        OMX_STARTUP_CWD: cacheRoot,
      },
    });

    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.equal(result.stdout, '', 'PostCompact plugin hook launcher should emit no stdout when delegate is quiet');
    assert.deepEqual(JSON.parse(await readFile(argsPath, 'utf-8')), ['codex-native-hook']);
    assert.deepEqual(JSON.parse(await readFile(stdinPath, 'utf-8')), JSON.parse(payload));
  } finally {
    await rm(cacheRoot, { recursive: true, force: true });
  }
}

async function assertPluginCacheLaunchable(entrypoint: string): Promise<void> {
  const cacheRoot = await mkdtemp(join(tmpdir(), 'omx-plugin-cache-'));
  const cachePluginRoot = join(cacheRoot, pluginName, 'local');
  const shimDir = join(cacheRoot, 'bin');
  await cp(pluginRoot, cachePluginRoot, { recursive: true });
  await writeOmxShim(shimDir);

  try {
    const result = spawnSync(OMX_PLUGIN_MCP_COMMAND, [OMX_PLUGIN_MCP_SERVE_SUBCOMMAND, entrypoint], {
      cwd: cachePluginRoot,
      encoding: 'utf-8',
      input: '',
      env: {
        ...process.env,
        PATH: `${shimDir}${delimiter}${process.env.PATH || ''}`,
        OMX_AUTO_UPDATE: '0',
        OMX_NOTIFY_FALLBACK: '0',
        OMX_HOOK_DERIVED_SIGNALS: '0',
      },
    });

    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.equal(result.stderr.trim(), '', `${entrypoint} should not fail when launched from a cache-style plugin root`);
  } finally {
    await rm(cacheRoot, { recursive: true, force: true });
  }
}

function parseSingleJsonStdout(stdout: string): Record<string, unknown> {
  const trimmed = stdout.trim();
  assert.notEqual(trimmed, '');
  assert.equal(trimmed.split('\n').length, 1);
  return JSON.parse(trimmed) as Record<string, unknown>;
}

const OVERSIZED_STDIN_SYSTEM_MESSAGE = 'OMX native hook rejected oversized stdin JSON before parsing; maxBytes=1048576.';

function buildExactBytePluginHookPayload(eventName: 'PreToolUse' | 'PostToolUse', sessionId: string, byteLength: number): string {
  const base = JSON.stringify({ hook_event_name: eventName, session_id: sessionId, unicode: '😀é', padding: '' });
  const paddingBytes = byteLength - Buffer.byteLength(base, 'utf8');
  assert.ok(paddingBytes >= 0);
  const payload = JSON.stringify({ hook_event_name: eventName, session_id: sessionId, unicode: '😀é', padding: 'x'.repeat(paddingBytes) });
  assert.equal(Buffer.byteLength(payload, 'utf8'), byteLength);
  assert.notEqual(payload.length, Buffer.byteLength(payload, 'utf8'));
  return payload;
}

function oversizedToolHookOutput(eventName: 'PreToolUse' | 'PostToolUse'): Record<string, unknown> {
  return eventName === 'PreToolUse'
    ? { systemMessage: OVERSIZED_STDIN_SYSTEM_MESSAGE, hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: OVERSIZED_STDIN_SYSTEM_MESSAGE } }
    : {};
}
async function withPluginCacheCopy<T>(run: (cachePluginRoot: string, cacheRoot: string) => Promise<T>): Promise<T> {
  const cacheRoot = await mkdtemp(join(tmpdir(), 'omx-plugin-hook-cache-'));
  const cachePluginRoot = join(cacheRoot, pluginName, 'local');
  await cp(pluginRoot, cachePluginRoot, { recursive: true });
  try {
    return await run(cachePluginRoot, cacheRoot);
  } finally {
    await rm(cacheRoot, { recursive: true, force: true });
  }
}

function pluginHookEnv(overrides: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  const env = { ...process.env };
  for (const key of [
    'OMX_TEAM_STATE_ROOT',
    'OMX_ROOT',
    'OMX_STATE_ROOT',
    'OMX_SESSION_ID',
    'CODEX_SESSION_ID',
    'OMX_ENTRY_PATH',
    'OMX_CODEX_LAUNCH_ID',
    'OMX_STARTUP_CWD',
  ]) {
    delete env[key];
  }
  return {
    ...env,
    OMX_ENTRY_PATH: omxBin,
    OMX_CODEX_LAUNCH_ID: 'omx-plugin-layout-launch',
    OMX_STARTUP_CWD: root,
    ...overrides,
  };
}

function runPluginNativeHook(
  cachePluginRoot: string,
  input: string,
  env: NodeJS.ProcessEnv = {},
) {
  return spawnSync(process.execPath, [join(cachePluginRoot, 'hooks', 'codex-native-hook.mjs')], {
    cwd: cachePluginRoot,
    input,
    encoding: 'utf-8',
    stdio: ['pipe', 'pipe', 'pipe'],
    env: pluginHookEnv(env),
  });
}

describe('official Codex plugin layout', () => {
  it('defines a plugin manifest under a plugin root and keeps .codex-plugin limited to plugin.json', async () => {
    const pkg = await readJson<PackageJson>(join(root, 'package.json'));
    const manifest = await readJson<PluginManifest>(pluginManifestPath);
    const manifestRaw = await readJson<Record<string, unknown>>(pluginManifestPath);
    const codexPluginEntries = await readdir(join(pluginRoot, '.codex-plugin'));

    assert.deepEqual(codexPluginEntries.sort(), ['plugin.json']);
    assert.equal(manifest.name, pluginName);
    assert.equal(manifest.name, pluginRoot.split(sep).at(-1));
    assert.equal(manifest.version, pkg.version);
    assert.equal(manifest.skills, './skills/');
    assert.equal(manifest.mcpServers, './.mcp.json');
    assert.equal(manifest.apps, './.app.json');
    assert.equal(manifestRaw.templates, undefined, 'plugin manifest should not include templates key');
    assert.equal(manifest.interface?.displayName, 'oh-my-codex');
    assert.equal(manifest.interface?.category, 'Developer Tools');
    assert.ok(manifest.interface?.shortDescription, 'expected short interface description');
    assert.ok(manifest.interface?.longDescription, 'expected long interface description');
    assert.ok(manifest.interface?.developerName, 'expected developerName');
  });

  it('repairs a missing plugin hooks manifest pointer during plugin sync', async () => {
    await assertSyncPluginRepairsMissingHooksPointer();
  });

  it('rejects plugin hook launcher drift during plugin sync check', async () => {
    await assertSyncPluginCheckRejectsLauncherWithoutContract();
  });

  it('keeps generated plugin hook events aligned with the launcher allowlist', async () => {
    await assertPluginHookEventsAlignWithLauncher();
  });

  it('ships plugin-scoped hooks and disabled-by-default MCP compatibility metadata', async () => {
    const [mcpManifest, appsManifest, hooksManifest] = await Promise.all([
      readJson<PluginMcpManifest>(pluginMcpPath),
      readJson<PluginAppsManifest>(pluginAppsPath),
      readJson<{ hooks?: Record<string, Array<{ matcher?: string; hooks?: Array<{ command?: string }> }>> }>(pluginHooksPath),
    ]);
    const expectedPluginMcpManifest = buildOmxPluginMcpManifest();

    const pluginManifest = await readJson<PluginManifest>(pluginManifestPath);
    assert.equal(pluginManifest.agents, undefined);
    assert.equal(pluginManifest.prompts, undefined);
    assert.equal(pluginManifest.hooks, './hooks/hooks.json');
    assert.equal(hooksManifest.hooks?.SessionStart?.[0]?.matcher, 'startup|resume|clear|compact|fork');
    assert.deepEqual(appsManifest, { apps: {} });
    const hookCommands = Object.values(hooksManifest.hooks ?? {})
      .flatMap((entries) => entries)
      .flatMap((entry) => entry.hooks ?? [])
      .map((hook) => hook.command);
    assert.ok(
      hookCommands.every((command) => command === 'node "${PLUGIN_ROOT}/hooks/codex-native-hook.mjs"'),
      'plugin hooks should use Codex PLUGIN_ROOT instead of setup-owned .codex/hooks.json',
    );
    assert.equal(
      hooksManifest.hooks?.PreToolUse?.some((entry) => typeof entry.matcher === 'string'),
      false,
      'plugin PreToolUse hooks must cover non-Bash tools just like setup-owned native hooks',
    );
    assert.deepEqual(mcpManifest, expectedPluginMcpManifest);

    for (const [serverName, server] of Object.entries(mcpManifest.mcpServers ?? {})) {
      assert.equal(server.command, OMX_PLUGIN_MCP_COMMAND, `${serverName} should run via omx`);
      assert.notEqual(server.command, 'node', `${serverName} should not depend on a bare node command`);
      assert.equal(server.enabled, false, `${serverName} should be disabled by default`);
      assert.equal(server.args?.length, 2, `${serverName} should have serve subcommand + public target args`);
      assert.equal(server.args?.[0], OMX_PLUGIN_MCP_SERVE_SUBCOMMAND, `${serverName} should launch through omx mcp-serve`);
      const target = server.args?.[1];
      assert.ok(target, `${serverName} should declare a public target`);
      assert.equal(target?.includes('..'), false, `${serverName} should not depend on path traversal outside the plugin root`);
      assert.equal(OMX_FIRST_PARTY_MCP_PLUGIN_TARGETS.includes(target ?? ''), true, `${serverName} should use a stable public OMX MCP target`);
      assert.equal(target?.endsWith('-server.js'), false, `${serverName} should not expose internal dist filenames in plugin metadata`);
    }
  });

  it('keeps the Windows plugin hook launcher on direct node.exe spawn instead of shell wrapping', async () => {
    const launcher = await readFile(pluginHookLauncherPath, 'utf-8');

    assert.match(launcher, /function buildSpawnOptions\(command, extraEnv = \{\}\)/);
    assert.match(launcher, /extname\(command\)\.toLowerCase\(\)/);
    assert.match(launcher, /extension === '\.exe' \|\| extension === '\.com'/);
    assert.match(launcher, /return \{ \.\.\.options, windowsHide: true \};/);
    assert.match(launcher, /return \{ \.\.\.options, shell: true, windowsHide: true \};/);
    assert.doesNotMatch(launcher, /shell:\s*process\.platform === 'win32'/);
  });

  it('no-ops plugin hooks when Codex was not launched through omx', async () => {
    await withPluginCacheCopy(async (cachePluginRoot, cacheRoot) => {
      const calledPath = join(cacheRoot, 'called.txt');
      const commandPath = join(cacheRoot, process.platform === 'win32' ? 'record-called.cmd' : 'record-called.sh');
      if (process.platform === 'win32') {
        await writeFile(commandPath, `@echo off\r\necho called > "${calledPath}"\r\necho {}\r\n`, 'utf-8');
      } else {
        await writeFile(commandPath, `#!/bin/sh\necho called > "${calledPath}"\nprintf '{}\\n'\n`, 'utf-8');
        await chmod(commandPath, 0o755);
      }

      const userPrompt = runPluginNativeHook(
        cachePluginRoot,
        JSON.stringify({ hook_event_name: 'UserPromptSubmit', prompt: '$ralplan smoke' }),
        {
          OMX_ENTRY_PATH: '',
          OMX_CODEX_LAUNCH_ID: '',
          OMX_NATIVE_HOOK_COMMAND: commandPath,
        },
      );

      assert.equal(userPrompt.status, 0, userPrompt.stderr || userPrompt.stdout);
      assert.equal(userPrompt.stdout, '');
      await assert.rejects(readFile(calledPath, 'utf-8'), { code: 'ENOENT' });

      const stop = runPluginNativeHook(
        cachePluginRoot,
        JSON.stringify({ hook_event_name: 'Stop', session_id: 'plain-codex-stop' }),
        {
          OMX_ENTRY_PATH: '',
          OMX_CODEX_LAUNCH_ID: '',
          OMX_NATIVE_HOOK_COMMAND: commandPath,
        },
      );

      assert.equal(stop.status, 0, stop.stderr || stop.stdout);
      assert.deepEqual(parseSingleJsonStdout(stop.stdout), {});
      await assert.rejects(readFile(calledPath, 'utf-8'), { code: 'ENOENT' });

      const subagentStop = runPluginNativeHook(
        cachePluginRoot,
        JSON.stringify({
          hook_event_name: 'SubagentStop',
          session_id: 'plain-codex-parent',
          agent_id: 'plain-codex-child',
          turn_id: 'plain-codex-child-turn',
        }),
        {
          OMX_ENTRY_PATH: '',
          OMX_CODEX_LAUNCH_ID: '',
          OMX_NATIVE_HOOK_COMMAND: commandPath,
        },
      );

      assert.equal(subagentStop.status, 0, subagentStop.stderr || subagentStop.stdout);
      assert.deepEqual(parseSingleJsonStdout(subagentStop.stdout), {});
      await assert.rejects(readFile(calledPath, 'utf-8'), { code: 'ENOENT' });

      const oversizedUserPrompt = runPluginNativeHook(
        cachePluginRoot,
        JSON.stringify({
          hook_event_name: 'UserPromptSubmit',
          prompt: 'x'.repeat(2 * 1024 * 1024),
        }),
        {
          OMX_ENTRY_PATH: '',
          OMX_CODEX_LAUNCH_ID: '',
          OMX_NATIVE_HOOK_COMMAND: commandPath,
        },
      );

      assert.equal(oversizedUserPrompt.error, undefined, oversizedUserPrompt.error?.message ?? '');
      assert.equal(oversizedUserPrompt.status, 0, oversizedUserPrompt.stderr || oversizedUserPrompt.stdout);
      assert.equal(oversizedUserPrompt.stdout, '');
      await assert.rejects(readFile(calledPath, 'utf-8'), { code: 'ENOENT' });
      for (const eventName of ['PreToolUse', 'PostToolUse'] as const) {
        const result = runPluginNativeHook(
          cachePluginRoot,
          buildExactBytePluginHookPayload(eventName, `plain-${eventName}`, 1024 * 1024 + 1),
          { OMX_ENTRY_PATH: '', OMX_CODEX_LAUNCH_ID: '', OMX_NATIVE_HOOK_COMMAND: commandPath },
        );
        assert.equal(result.status, 0, result.stderr || result.stdout);
        assert.equal(result.stdout, '');
        await assert.rejects(readFile(calledPath, 'utf-8'), { code: 'ENOENT' });
      }


      const oversizedStop = runPluginNativeHook(
        cachePluginRoot,
        JSON.stringify({
          hook_event_name: 'Stop',
          session_id: 'plain-codex-oversized-stop',
          padding: 'x'.repeat(2 * 1024 * 1024),
        }),
        {
          OMX_ENTRY_PATH: '',
          OMX_CODEX_LAUNCH_ID: '',
          OMX_NATIVE_HOOK_COMMAND: commandPath,
        },
      );

      assert.equal(oversizedStop.error, undefined, oversizedStop.error?.message ?? '');
      assert.equal(oversizedStop.status, 0, oversizedStop.stderr || oversizedStop.stdout);
      assert.deepEqual(parseSingleJsonStdout(oversizedStop.stdout), {});
      await assert.rejects(readFile(calledPath, 'utf-8'), { code: 'ENOENT' });
    });
  });

  it('delegates ordinary Desktop events only for matching session transcripts', async () => {
    await withPluginCacheCopy(async (cachePluginRoot, cacheRoot) => {
      const codexHome = join(cacheRoot, 'codex-home');
      const sessionsDir = join(codexHome, 'sessions', '2026', '01', '01');
      const cwd = join(cacheRoot, 'project');
      const transcriptPath = join(sessionsDir, 'root.jsonl');
      const rootId = 'desktop-root';
      const metadata = { id: rootId, cwd, originator: 'Codex Desktop', source: 'vscode' };
      const sessionMeta = (payload: unknown) => `${JSON.stringify({ type: 'session_meta', payload })}\n`;
      const recorderPath = join(cacheRoot, 'record-desktop-hook.mjs');
      const callsPath = join(cacheRoot, 'desktop-hook-calls.jsonl');
      await mkdir(sessionsDir, { recursive: true });
      await mkdir(cwd);
      await writeFile(transcriptPath, sessionMeta(metadata));
      await writeFile(recorderPath, `
        import { appendFileSync, readFileSync } from 'node:fs';
        const call = {
          args: process.argv.slice(2),
          sessionId: process.env.OMX_NATIVE_HOOK_DESKTOP_SESSION_ID,
          input: readFileSync(0).toString('base64'),
        };
        appendFileSync(${JSON.stringify(callsPath)}, JSON.stringify(call) + '\\n');
        process.stdout.write('{"systemMessage":"recorded"}\\n');
      `);
      await writeJson(join(cachePluginRoot, 'hooks', 'omx-command.json'), {
        command: process.execPath,
        argsPrefix: [recorderPath],
      });
      const hookEnv = {
        CODEX_HOME: codexHome,
        OMX_ENTRY_PATH: '',
        OMX_CODEX_LAUNCH_ID: '',
        OMX_NATIVE_HOOK_COMMAND: '',
        OMX_NATIVE_HOOK_DOCTOR_SMOKE: '',
        OMX_NATIVE_HOOK_DESKTOP_SESSION_ID: 'inherited-route-id',
        OMX_TEAM_WORKER: '',
        OMX_TEAM_INTERNAL_WORKER: '',
      };
      const payload = { cwd, session_id: rootId, transcript_path: transcriptPath };
      const childId = 'desktop-child';
      const childTranscript = join(sessionsDir, 'child.jsonl');
      const olderChildTranscript = join(sessionsDir, 'older-child.jsonl');
      const longTranscript = join(sessionsDir, 'long-root.jsonl');
      const childMetadata = {
        ...metadata,
        id: childId,
        source: { subagent: { thread_spawn: { parent_thread_id: rootId } } },
      };
      await writeFile(childTranscript, sessionMeta({ ...childMetadata, session_id: rootId }));
      await writeFile(olderChildTranscript, sessionMeta(childMetadata));
      await writeFile(longTranscript, sessionMeta({ ...metadata, base_instructions: 'x'.repeat(96 * 1024) }));
      const events = [
        { hook_event_name: 'SessionStart', source: 'startup' },
        { hook_event_name: 'UserPromptSubmit', prompt: 'Desktop 🧪', transcript_path: longTranscript },
        { prompt: 'x'.repeat(96 * 1024), hook_event_name: 'UserPromptSubmit' },
        { hook_event_name: 'PreToolUse', tool_name: 'Read' },
        { hook_event_name: 'PostToolUse', tool_name: 'Read' },
        { tool_response: 'x'.repeat(96 * 1024), hook_event_name: 'PostToolUse', tool_name: 'Read' },
        { hook_event_name: 'PreCompact' },
        { hook_event_name: 'PostCompact' },
        { hook_event_name: 'SubagentStart', agent_id: childId, transcript_path: childTranscript },
        { hook_event_name: 'SubagentStart', agent_id: childId, transcript_path: olderChildTranscript, session_id: childId },
        { hook_event_name: 'SubagentStop', agent_id: childId, agent_transcript_path: childTranscript },
        { hook_event_name: 'SubagentStop', agent_id: childId, transcript_path: null, agent_transcript_path: childTranscript },
        { hook_event_name: 'SubagentStop', agent_id: childId, session_id: childId, transcript_path: olderChildTranscript },
        { hook_event_name: 'Stop' },
      ];
      const expected = [];
      for (const event of events) {
        const input = `${JSON.stringify({ ...payload, ...event }, null, 2)}\n`;
        const result = runPluginNativeHook(cachePluginRoot, input, hookEnv);
        assert.equal(result.status, 0, `${event.hook_event_name}: ${result.stderr || result.stdout}`);
        assert.equal(result.stdout, event.hook_event_name.endsWith('Compact') ? '' : '{"systemMessage":"recorded"}\n', event.hook_event_name);
        expected.push({ args: ['codex-native-hook'], sessionId: rootId, input: Buffer.from(input).toString('base64') });
      }
      const recorded = await readFile(callsPath, 'utf8');
      assert.deepEqual(recorded.trimEnd().split('\n').map((line) => JSON.parse(line)), expected);

      const outsideTranscript = join(cacheRoot, 'outside.jsonl');
      const corruptTranscript = join(sessionsDir, 'corrupt.jsonl');
      const oversizedTranscript = join(sessionsDir, 'oversized.jsonl');
      const foreignTranscript = join(sessionsDir, 'cli.jsonl');
      const wrongRootTranscript = join(sessionsDir, 'wrong-root.jsonl');
      await Promise.all([
        writeFile(outsideTranscript, sessionMeta(metadata)),
        writeFile(corruptTranscript, `{corrupt\n${sessionMeta(metadata)}`),
        writeFile(oversizedTranscript, sessionMeta({ ...metadata, base_instructions: 'x'.repeat(1024 * 1024) })),
        writeFile(foreignTranscript, sessionMeta({ ...metadata, originator: 'codex_cli_rs' })),
        writeFile(wrongRootTranscript, sessionMeta({ ...metadata, session_id: 'foreign-root' })),
        writeJson(join(cwd, '.omx', 'state', 'plugin-hook-routing', 'inherited-launch.json'), {
          routing: 'omx-plugin-hook-routing-only:v1', ownerSessionId: 'cli-owner',
        }),
      ]);
      const stop = { hook_event_name: 'Stop', ...payload };
      const rejected: Array<[string, string, NodeJS.ProcessEnv?]> = [
        ['malformed input', JSON.stringify(stop).slice(0, -1)],
        ['oversized input', JSON.stringify({ ...stop, padding: 'x'.repeat(1024 * 1024) })],
        ['corrupt transcript', JSON.stringify({ ...stop, transcript_path: corruptTranscript })],
        ['oversized transcript metadata', JSON.stringify({ ...stop, transcript_path: oversizedTranscript })],
        ['outside Codex sessions', JSON.stringify({ ...stop, transcript_path: outsideTranscript })],
        ['other originator', JSON.stringify({ ...stop, transcript_path: foreignTranscript })],
        ['other metadata root', JSON.stringify({ ...stop, transcript_path: wrongRootTranscript })],
        ['other session ID', JSON.stringify({ ...stop, session_id: 'foreign-root' })],
        ['other working directory', JSON.stringify({ ...stop, cwd: cacheRoot })],
        ['uncorrelated CLI launch', JSON.stringify(stop), { OMX_ENTRY_PATH: omxBin, OMX_CODEX_LAUNCH_ID: 'inherited-launch' }],
        ['wrong child fallback', JSON.stringify({
          ...payload, hook_event_name: 'SubagentStop', agent_id: 'other-child',
          transcript_path: null, agent_transcript_path: childTranscript,
        })],
      ];
      if (process.platform !== 'win32') {
        const escapePath = join(sessionsDir, 'escape.jsonl');
        await symlink(outsideTranscript, escapePath);
        rejected.push(['symlink outside Codex sessions', JSON.stringify({ ...stop, transcript_path: escapePath })]);
      }
      for (const [reason, input, env] of rejected) {
        const result = runPluginNativeHook(cachePluginRoot, input, { ...hookEnv, ...env });
        assert.equal(result.status, 0, `${reason}: ${result.stderr || result.stdout}`);
        assert.equal(result.stdout, '{}\n', reason);
      }
      const wrongChild = runPluginNativeHook(cachePluginRoot, JSON.stringify({
        ...payload, hook_event_name: 'SubagentStart', agent_id: 'other-child', transcript_path: childTranscript,
      }), hookEnv);
      assert.equal(wrongChild.status, 0, wrongChild.stderr || wrongChild.stdout);
      assert.equal(wrongChild.stdout, '');
      assert.equal(await readFile(callsPath, 'utf8'), recorded);

      const cliInput = JSON.stringify({
        ...payload, hook_event_name: 'SubagentStart', session_id: childId,
        agent_id: childId, transcript_path: childTranscript,
      });
      await writeJson(join(cwd, '.omx', 'state', 'plugin-hook-routing', 'bound-cli.json'), {
        routing: 'omx-plugin-hook-routing-only:v1', ownerSessionId: rootId,
      });
      const cli = runPluginNativeHook(cachePluginRoot, cliInput, {
        ...hookEnv, OMX_ENTRY_PATH: omxBin, OMX_CODEX_LAUNCH_ID: 'bound-cli',
      });
      assert.equal(cli.status, 0, cli.stderr || cli.stdout);
      const routed = (await readFile(callsPath, 'utf8')).trimEnd().split('\n');
      assert.equal(routed.length, expected.length + 1);
      assert.deepEqual(JSON.parse(routed.at(-1)!), {
        args: ['codex-native-hook'], sessionId: '', input: Buffer.from(cliInput).toString('base64'),
      });
    });
  });

  it('binds a Paseo root only with matching app-server, daemon and transcript', {
    skip: process.platform !== 'darwin' && process.platform !== 'linux',
  }, async () => {
    const home = await mkdtemp(join(tmpdir(), 'omx-paseo-'));
    try {
      const marketplace = await resolvePackagedOmxMarketplace(root);
      assert.ok(marketplace);
      const { cacheDir } = await materializePackagedOmxPluginCache(home, marketplace);
      assert.ok(cacheDir);
      const cwd = join(home, 'project');
      const transcript = join(home, 'sessions', 'root.jsonl');
      const pointer = join(cwd, '.omx', 'state', 'session.json');
      const agent = '12345678-1234-1234-1234-123456789abc';
      const id = 'paseo-root';
      await mkdir(cwd);
      await mkdir(dirname(transcript));
      await writeFile(transcript, JSON.stringify({
        type: 'session_meta', payload: { id, session_id: id, cwd, originator: 'codex_cli_rs', source: 'vscode' },
      }) + '\n');
      // Stub only the launcher's two process queries. Keep the delegate and
      // native owner checks real, with the test runner as the live owner.
      const preload = join(home, 'processes.cjs');
      await writeFile(preload, `
        const cp = require('node:child_process');
        const original = cp.execFileSync;
        cp.execFileSync = (file, args, options) => {
          if (file !== '/bin/ps' || !args.includes('ppid=,command=')) return original(file, args, options);
          if (args.at(-1) === String(process.ppid)) return '987654 ' + process.env.TEST_SERVER;
          if (args.at(-1) === '987654') return '1 ' + process.env.TEST_DAEMON;
          throw new Error('unexpected PID');
        };
        require('node:module').syncBuiltinESMExports();
      `);
      const server = `/usr/bin/codex app-server -c shell_environment_policy.set.PASEO_AGENT_ID="${agent}" --enable goals`;
      const start = (env: NodeJS.ProcessEnv = {}, session = id, source = 'startup') => {
        const result = runPluginNativeHook(cacheDir, JSON.stringify({
          cwd, hook_event_name: 'SessionStart', source, session_id: session,
          session_pid: process.pid, transcript_path: transcript,
        }), {
          CODEX_HOME: home, OMX_ENTRY_PATH: '', OMX_CODEX_LAUNCH_ID: '', OMX_NATIVE_HOOK_COMMAND: '',
          PASEO_AGENT_ID: agent, TEST_SERVER: server, TEST_DAEMON: 'Paseo Daemon',
          NODE_OPTIONS: `--require="${preload}"`, ...env,
        });
        assert.equal(result.status, 0, result.stderr || result.stdout);
      };
      start({ TEST_DAEMON: 'other host' });
      start({ TEST_SERVER: 'codex exec' });
      start({ PASEO_AGENT_ID: agent.replace('1', '2') });
      start({ PASEO_AGENT_ID: '' });
      start({}, 'another-thread');
      await assert.rejects(readFile(pointer), { code: 'ENOENT' });
      start();
      assert.equal((await readJson<{ native_session_id: string }>(pointer)).native_session_id, id);
      start({}, id, 'resume');
      assert.equal((await readJson<{ session_id: string }>(pointer)).session_id, id);
    } finally {
      await rm(home, { recursive: true, force: true });
    }
  });

  it('uses the real Desktop delegate to save and reopen a direct child without taking over another chat', async () => {
    const cacheRoot = await mkdtemp(join(tmpdir(), 'omx-desktop-hook-'));
    try {
      const codexHome = join(cacheRoot, 'codex-home');
      const cwd = join(cacheRoot, 'project');
      const sessions = join(codexHome, 'sessions');
      const rootId = 'desktop-owner';
      const childId = 'desktop-direct-child';
      const foreignId = 'desktop-foreign-chat';
      const cliCwd = join(cacheRoot, 'cli-launch');
      const rootPath = join(sessions, 'root.jsonl');
      const childPath = join(sessions, 'child.jsonl');
      const foreignPath = join(sessions, 'foreign.jsonl');
      const foreignChildPath = join(sessions, 'foreign-child.jsonl');
      const contenderPath = join(sessions, 'contender.jsonl');
      await mkdir(sessions, { recursive: true });
      await mkdir(cwd);
      await mkdir(cliCwd);
      const writeTranscript = (path: string, metadata: Record<string, unknown>) => writeFile(
        path,
        `${JSON.stringify({ type: 'session_meta', payload: { cwd, originator: 'Codex Desktop', ...metadata } })}\n`,
      );
      await writeTranscript(rootPath, { id: rootId, session_id: rootId, source: 'vscode' });
      await writeTranscript(foreignPath, { id: foreignId, session_id: foreignId, source: 'vscode' });
      await writeTranscript(contenderPath, { id: foreignId, session_id: foreignId, source: 'vscode', cwd: cliCwd });
      await writeTranscript(childPath, {
        id: childId,
        session_id: rootId,
        source: { subagent: { thread_spawn: { parent_thread_id: rootId, agent_role: 'executor' } } },
      });
      await writeTranscript(foreignChildPath, {
        id: 'foreign-child',
        session_id: foreignId,
        source: { subagent: { thread_spawn: { parent_thread_id: foreignId } } },
      });
      const marketplace = await resolvePackagedOmxMarketplace(root);
      assert.ok(marketplace);
      const installation = await materializePackagedOmxPluginCache(codexHome, marketplace);
      assert.equal(installation.status, 'materialized');
      const cachePluginRoot = installation.cacheDir;
      assert.ok(cachePluginRoot);
      const hookEnv = {
        CODEX_HOME: codexHome,
        OMX_ENTRY_PATH: '',
        OMX_CODEX_LAUNCH_ID: '',
        OMX_NATIVE_HOOK_COMMAND: '',
        OMX_TEAM_WORKER: '',
        OMX_TEAM_INTERNAL_WORKER: '',
      };
      const invoke = (payload: Record<string, unknown>) => {
        const result = runPluginNativeHook(cachePluginRoot, JSON.stringify({
          cwd, session_id: rootId, session_pid: process.pid, transcript_path: rootPath, ...payload,
        }), hookEnv);
        assert.equal(result.status, 0, result.stderr || result.stdout);
        return result.stdout.trim() ? parseSingleJsonStdout(result.stdout) : null;
      };
      invoke({ hook_event_name: 'SessionStart', source: 'startup' });
      const pointerPath = join(cwd, '.omx', 'state', 'session.json');
      const owner = await readJson<{ session_id: string; native_session_id: string }>(pointerPath);
      assert.equal(owner.native_session_id, rootId);
      const trackerBefore = await readSubagentTrackingState(cwd);

      await writeSessionStart(cliCwd, 'cli-launch-in-progress', { pid: process.pid });
      const cliPointer = join(cliCwd, '.omx', 'state', 'session.json');
      const cliPointerBytes = await readFile(cliPointer);
      invoke({
        hook_event_name: 'SessionStart', source: 'startup', cwd: cliCwd,
        session_id: foreignId, transcript_path: contenderPath,
      });
      assert.deepEqual(await readFile(cliPointer), cliPointerBytes);
      const cliOwner = await reconcileNativeSessionStart(cliCwd, 'cli-native', { pid: process.pid });
      assert.equal(cliOwner.session_id, 'cli-launch-in-progress');
      assert.equal(cliOwner.native_session_id, 'cli-native');

      invoke({
        hook_event_name: 'SessionStart', source: 'startup', session_id: foreignId, transcript_path: foreignPath,
      });
      invoke({
        hook_event_name: 'SubagentStart', session_id: foreignId, agent_id: 'foreign-child',
        transcript_path: foreignChildPath, turn_id: 'foreign-start',
      });
      invoke({
        hook_event_name: 'UserPromptSubmit', session_id: foreignId, transcript_path: foreignPath,
        prompt: 'This event belongs to a different Desktop chat.', turn_id: 'foreign-turn',
      });
      assert.deepEqual(await readJson(pointerPath), owner);
      assert.deepEqual(await readSubagentTrackingState(cwd), trackerBefore);

      invoke({
        hook_event_name: 'SubagentStart', agent_id: childId, agent_type: 'executor',
        transcript_path: childPath, turn_id: 'child-turn',
      });
      invoke({
        hook_event_name: 'SubagentStop', agent_id: childId, agent_type: 'executor',
        transcript_path: null, agent_transcript_path: childPath, turn_id: 'child-turn',
      });
      const tracker = await readSubagentTrackingState(cwd);
      const child = tracker.sessions[owner.session_id]?.threads[childId];
      assert.equal(child?.direct_child_parent_id, rootId);
      assert.equal(child?.direct_child_root_id, rootId);
      assert.equal(child?.status, 'closed');
      const resume = invoke({ hook_event_name: 'SessionStart', source: 'resume', available_tools: ['resume_agent'] });
      assert.match(JSON.stringify(resume), /resume_agent.*desktop-direct-child/);
    } finally {
      await rm(cacheRoot, { recursive: true, force: true });
    }
  });

  it('emits a JSON no-op for oversized plugin SubagentStop input', async () => {
    await withPluginCacheCopy(async (cachePluginRoot, cacheRoot) => {
      const cwd = join(cacheRoot, 'project');
      const launchId = 'oversized-subagent-stop';
      await mkdir(cwd);
      await writeJson(join(cwd, 'state/plugin-hook-routing', `${launchId}.json`), {
        routing: 'omx-plugin-hook-routing-only:v1',
        ownerSessionId: 'native-root',
      });

      const result = runPluginNativeHook(cachePluginRoot, JSON.stringify({
        hook_event_name: 'SubagentStop',
        cwd,
        session_id: 'native-root',
        agent_id: 'native-child',
        padding: 'x'.repeat(2 * 1024 * 1024),
      }), {
        OMX_ROOT: cwd,
        OMX_ENTRY_PATH: omxBin,
        OMX_CODEX_LAUNCH_ID: launchId,
      });

      assert.equal(result.error, undefined, result.error?.message ?? '');
      assert.equal(result.status, 0, result.stderr || result.stdout);
      assert.deepEqual(parseSingleJsonStdout(result.stdout), {});
    });
  });

  it('emits a JSON no-op when a plugin SubagentStop launcher fails', async () => {
    await withPluginCacheCopy(async (cachePluginRoot, cacheRoot) => {
      const cwd = join(cacheRoot, 'project');
      const launchId = 'failing-subagent-stop';
      await mkdir(cwd);
      await writeJson(join(cwd, 'state/plugin-hook-routing', `${launchId}.json`), {
        routing: 'omx-plugin-hook-routing-only:v1',
        ownerSessionId: 'native-root',
      });
      const payload = JSON.stringify({
        hook_event_name: 'SubagentStop',
        cwd,
        session_id: 'native-root',
        agent_id: 'native-child',
        turn_id: 'native-child-turn',
      });
      const hookEnv = {
        OMX_ROOT: cwd,
        OMX_ENTRY_PATH: omxBin,
        OMX_CODEX_LAUNCH_ID: launchId,
      };

      for (const command of [join(cacheRoot, 'missing-omx'), process.execPath]) {
        const result = runPluginNativeHook(cachePluginRoot, payload, {
          ...hookEnv,
          OMX_NATIVE_HOOK_COMMAND: command,
        });
        assert.equal(result.status, 0, result.stderr || result.stdout);
        assert.deepEqual(parseSingleJsonStdout(result.stdout), {});
      }

      await writeFile(join(cachePluginRoot, 'hooks/omx-command.json'), '{invalid json', 'utf-8');
      const malformedLauncher = runPluginNativeHook(cachePluginRoot, payload, {
        ...hookEnv,
        OMX_NATIVE_HOOK_COMMAND: '',
      });
      assert.equal(malformedLauncher.status, 0, malformedLauncher.stderr || malformedLauncher.stdout);
      assert.deepEqual(parseSingleJsonStdout(malformedLauncher.stdout), {});
    });
  });

  it('no-ops plugin hooks for nested plain Codex sessions that inherit omx launch env', async () => {
    await withPluginCacheCopy(async (cachePluginRoot, cacheRoot) => {
      const calledPath = join(cacheRoot, 'called.txt');
      const commandPath = join(cacheRoot, process.platform === 'win32' ? 'record-inherited-called.cmd' : 'record-inherited-called.sh');
      if (process.platform === 'win32') {
        await writeFile(commandPath, `@echo off\r\necho %* > "${calledPath}"\r\necho {}\r\n`, 'utf-8');
      } else {
        await writeFile(commandPath, `#!/bin/sh\necho "$@" > "${calledPath}"\nprintf '{}\\n'\n`, 'utf-8');
        await chmod(commandPath, 0o755);
      }

      const inheritedEnv = {
        OMX_ROOT: join(cacheRoot, '.omx-root'),
        OMX_ENTRY_PATH: omxBin,
        OMX_CODEX_LAUNCH_ID: 'inherited-launch-token',
        OMX_NATIVE_HOOK_COMMAND: commandPath,
        CODEX_HOME: join(cacheRoot, 'codex-home'),
      };
      const owner = runPluginNativeHook(
        cachePluginRoot,
        JSON.stringify({
          hook_event_name: 'UserPromptSubmit',
          session_id: 'owner-codex-session',
          session_pid: 111,
          prompt: '$ralplan smoke',
        }),
        inheritedEnv,
      );

      assert.equal(owner.status, 0, owner.stderr || owner.stdout);
      assert.equal((await readFile(calledPath, 'utf-8')).trim(), 'codex-native-hook');
      const routingPath = join(cacheRoot, '.omx-root', 'state', 'plugin-hook-routing', 'inherited-launch-token.json');
      assert.deepEqual(JSON.parse(await readFile(routingPath, 'utf-8')), {
        routing: 'omx-plugin-hook-routing-only:v1',
        ownerSessionId: 'owner-codex-session',
      });
      await assert.rejects(readFile(join(cacheRoot, 'codex-home', '.omx', 'native-anchor-auth.key'), 'utf-8'), { code: 'ENOENT' });
      await rm(calledPath, { force: true });

      const nestedPlainCodex = runPluginNativeHook(
        cachePluginRoot,
        JSON.stringify({
          hook_event_name: 'UserPromptSubmit',
          session_id: 'nested-plain-codex-session',
          session_pid: 222,
          prompt: '$ralplan nested',
        }),
        inheritedEnv,
      );

      assert.equal(nestedPlainCodex.status, 0, nestedPlainCodex.stderr || nestedPlainCodex.stdout);
      assert.equal(nestedPlainCodex.stdout, '');
      await assert.rejects(readFile(calledPath, 'utf-8'), { code: 'ENOENT' });
      const childTranscriptPath = join(cacheRoot, 'child-transcript.jsonl');
      await writeFile(childTranscriptPath, `${JSON.stringify({
        type: 'session_meta',
        payload: {
          id: 'child-codex-session',
          session_id: 'child-codex-session',
          source: { subagent: { thread_spawn: { parent_thread_id: 'owner-codex-session' } } },
        },
      })}\n`, 'utf-8');
      const child = runPluginNativeHook(
        cachePluginRoot,
        JSON.stringify({
          hook_event_name: 'SessionStart',
          session_id: 'child-codex-session',
          transcript_path: childTranscriptPath,
        }),
        inheritedEnv,
      );
      assert.equal(child.status, 0, child.stderr || child.stdout);
      assert.equal((await readFile(calledPath, 'utf-8')).trim(), 'codex-native-hook');
      await rm(calledPath, { force: true });
      for (const agentId of ['foreign-child', 'child-codex-session']) {
        const result = runPluginNativeHook(cachePluginRoot, JSON.stringify({
          hook_event_name: 'SubagentStart',
          session_id: 'child-codex-session',
          agent_id: agentId,
          transcript_path: childTranscriptPath,
        }), inheritedEnv);
        assert.equal(result.status, 0, result.stderr || result.stdout);
        if (agentId === 'foreign-child') {
          await assert.rejects(readFile(calledPath, 'utf-8'), { code: 'ENOENT' });
        } else {
          assert.equal((await readFile(calledPath, 'utf-8')).trim(), 'codex-native-hook');
          await rm(calledPath, { force: true });
        }
      }
      for (const eventName of ['PreToolUse', 'PostToolUse'] as const) {
        const result = runPluginNativeHook(
          cachePluginRoot,
          buildExactBytePluginHookPayload(eventName, `nested-${eventName}`, 1024 * 1024 + 1),
          inheritedEnv,
        );
        assert.equal(result.status, 0, result.stderr || result.stdout);
        assert.equal(result.stdout, '');
        await assert.rejects(readFile(calledPath, 'utf-8'), { code: 'ENOENT' });
      }
    });
  });

  it('routes nested SubagentStop only for a tracked parent of the launch owner', async () => {
    await withPluginCacheCopy(async (cachePluginRoot, cacheRoot) => {
      const cwd = join(cacheRoot, 'project');
      await mkdir(cwd);
      await writeSessionStart(cwd, 'omx-root', { nativeSessionId: 'native-root', pid: process.pid });
      await recordSubagentTurnForSession(cwd, { sessionId: 'omx-root', threadId: 'native-parent', kind: 'subagent' });
      const pointerPath = join(cwd, '.omx/state/session.json');
      const pointer = await readFile(pointerPath, 'utf8');
      const routingPath = join(cwd, 'state/plugin-hook-routing/nested-stop.json');
      await writeJson(routingPath, { routing: 'omx-plugin-hook-routing-only:v1', ownerSessionId: 'native-root' });
      await writeJson(join(cachePluginRoot, 'hooks/omx-command.json'), { command: process.execPath, argsPrefix: [omxBin] });
      const hookEnv = { OMX_ROOT: cwd, OMX_CODEX_LAUNCH_ID: 'nested-stop', CODEX_HOME: join(cacheRoot, 'codex-home') };
      const payload = {
        hook_event_name: 'SubagentStop', cwd, session_id: 'native-parent', agent_id: 'native-grandchild',
        turn_id: 'grandchild-turn', transcript_path: null, agent_transcript_path: null,
      };
      const before = await readSubagentTrackingState(cwd);
      for (const overrides of [
        { session_id: 'untracked-parent' },
        { session_id: 'foreign-parent' },
      ]) {
        const result = runPluginNativeHook(cachePluginRoot, JSON.stringify({ ...payload, ...overrides }), hookEnv);
        assert.equal(result.status, 0, result.stderr || result.stdout);
        assert.deepEqual(await readSubagentTrackingState(cwd), before);
      }
      await writeJson(routingPath, { routing: 'omx-plugin-hook-routing-only:v1', ownerSessionId: 'foreign-root' });
      const foreign = runPluginNativeHook(cachePluginRoot, JSON.stringify(payload), hookEnv);
      assert.equal(foreign.status, 0, foreign.stderr || foreign.stdout);
      assert.deepEqual(await readSubagentTrackingState(cwd), before);
      await writeJson(routingPath, { routing: 'omx-plugin-hook-routing-only:v1', ownerSessionId: 'native-root' });
      const nested = runPluginNativeHook(cachePluginRoot, JSON.stringify(payload), hookEnv);
      assert.equal(nested.status, 0, nested.stderr || nested.stdout);
      const state = await readSubagentTrackingState(cwd);
      const child = state.sessions['omx-root']!.threads['native-grandchild'];
      assert.ok(child?.completed_at);
      assert.equal(child.kind, 'subagent');
      assert.equal(child.last_completed_turn_id, 'grandchild-turn');
      assert.equal(child.direct_child_root_id, undefined);
      assert.equal(state.sessions['native-parent'], undefined);
      assert.equal(await readFile(pointerPath, 'utf8'), pointer);
    });
  });

  it('routes nested SubagentStop from a Team worker launch through that worker tracker partition', async () => {
    await withPluginCacheCopy(async (cachePluginRoot, cacheRoot) => {
      const cwd = join(cacheRoot, 'project');
      const workerSessionId = 'team-worker-session';
      const trackedParentId = 'worker-native-child';
      const calledPath = join(cacheRoot, 'called.txt');
      const delegatePath = join(cacheRoot, 'record-delegate.mjs');
      await mkdir(cwd);
      await writeSessionStart(cwd, 'team-leader-session', { nativeSessionId: 'native-leader', pid: process.pid });
      await recordSubagentTurnForSession(cwd, {
        sessionId: workerSessionId,
        threadId: trackedParentId,
        kind: 'subagent',
      });
      await writeFile(
        delegatePath,
        "import { writeFileSync } from 'node:fs';\nwriteFileSync(process.env.OMX_PLUGIN_SENTINEL, 'delegated');\n",
        'utf-8',
      );
      await writeJson(join(cachePluginRoot, 'hooks/omx-command.json'), {
        command: process.execPath,
        argsPrefix: [delegatePath],
      });
      const routingPath = join(cwd, 'state/plugin-hook-routing/team-worker-launch.json');
      await writeJson(routingPath, {
        routing: 'omx-plugin-hook-routing-only:v1',
        ownerSessionId: workerSessionId,
      });
      const hookEnv = {
        OMX_ROOT: cwd,
        OMX_CODEX_LAUNCH_ID: 'team-worker-launch',
        OMX_PLUGIN_SENTINEL: calledPath,
      };
      const payload = {
        hook_event_name: 'SubagentStop',
        cwd,
        session_id: trackedParentId,
        agent_id: 'nested-worker-child',
        turn_id: 'nested-worker-turn',
      };

      const tracked = runPluginNativeHook(cachePluginRoot, JSON.stringify(payload), hookEnv);
      assert.equal(tracked.status, 0, tracked.stderr || tracked.stdout);
      assert.equal((await readFile(calledPath, 'utf-8')).trim(), 'delegated');
      await rm(calledPath, { force: true });

      const deeperParentId = 'nested-worker-grandchild';
      const transcriptPath = join(cacheRoot, 'nested-worker-grandchild.jsonl');
      await writeFile(transcriptPath, `${JSON.stringify({
        type: 'session_meta',
        payload: {
          id: deeperParentId,
          source: { subagent: { thread_spawn: { parent_thread_id: trackedParentId } } },
        },
      })}\n`, 'utf-8');
      const nestedStart = runPluginNativeHook(cachePluginRoot, JSON.stringify({
        hook_event_name: 'SessionStart',
        cwd,
        session_id: deeperParentId,
        transcript_path: transcriptPath,
      }), hookEnv);
      assert.equal(nestedStart.status, 0, nestedStart.stderr || nestedStart.stdout);
      assert.equal((await readFile(calledPath, 'utf-8')).trim(), 'delegated');
      await rm(calledPath, { force: true });

      const untracked = runPluginNativeHook(
        cachePluginRoot,
        JSON.stringify({ ...payload, session_id: 'untracked-worker-child' }),
        hookEnv,
      );
      assert.equal(untracked.status, 0, untracked.stderr || untracked.stdout);
      await assert.rejects(readFile(calledPath, 'utf-8'), { code: 'ENOENT' });

      await recordSubagentTurnForSession(cwd, {
        sessionId: trackedParentId,
        threadId: deeperParentId,
        kind: 'subagent',
      });
      const deeper = runPluginNativeHook(
        cachePluginRoot,
        JSON.stringify({
          ...payload,
          session_id: deeperParentId,
          agent_id: 'nested-worker-great-grandchild',
          turn_id: 'nested-worker-deeper-turn',
        }),
        hookEnv,
      );
      assert.equal(deeper.status, 0, deeper.stderr || deeper.stdout);
      assert.equal((await readFile(calledPath, 'utf-8')).trim(), 'delegated');
    });
  });

  it('rejects unsafe plugin routing records without delegating and keeps Stop schema-safe', async () => {
    await withPluginCacheCopy(async (cachePluginRoot, cacheRoot) => {
      const calledPath = join(cacheRoot, 'called.txt');
      const commandPath = join(cacheRoot, 'record-called.sh');
      await writeFile(commandPath, `#!/bin/sh\necho called > ${JSON.stringify(calledPath)}\nprintf '{}\\n'\n`, 'utf-8');
      await chmod(commandPath, 0o755);
      const routingDir = join(cacheRoot, '.omx-root', 'state', 'plugin-hook-routing');
      const routingPath = join(routingDir, 'unsafe-routing.json');
      const targetPath = join(cacheRoot, 'routing-target.json');
      const environment = {
        OMX_ROOT: join(cacheRoot, '.omx-root'),
        OMX_ENTRY_PATH: omxBin,
        OMX_CODEX_LAUNCH_ID: 'unsafe-routing',
        OMX_NATIVE_HOOK_COMMAND: commandPath,
      };
      const validRecord = JSON.stringify({ routing: 'omx-plugin-hook-routing-only:v1', ownerSessionId: 'owner-session' });
      await mkdir(routingDir, { recursive: true });
      await writeFile(targetPath, validRecord, 'utf-8');

      const cases: Array<[string, () => Promise<void>]> = [
        ['malformed', async () => { await writeFile(routingPath, '{', 'utf-8'); }],
        ['oversized', async () => { await writeFile(routingPath, 'x'.repeat(4097), 'utf-8'); }],
        ['symlink', async () => { await symlink(targetPath, routingPath); }],
        ['hardlink', async () => { await link(targetPath, routingPath); }],
        ['replacement', async () => { await writeFile(routingPath, JSON.stringify({ routing: 'omx-plugin-hook-routing-only:v1', ownerSessionId: 'replacement-session' }), 'utf-8'); }],
      ];
      for (const [name, setup] of cases) {
        await rm(routingPath, { force: true });
        await setup();
        const result = runPluginNativeHook(cachePluginRoot, JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: 'owner-session' }), environment);
        assert.equal(result.status, 0, `${name}: ${result.stderr || result.stdout}`);
        assert.equal(result.stdout, '', name);
        await assert.rejects(readFile(calledPath, 'utf-8'), { code: 'ENOENT' }, name);
      }

      await rm(routingPath, { force: true });
      await writeFile(routingPath, '{', 'utf-8');
      const stop = runPluginNativeHook(cachePluginRoot, JSON.stringify({ hook_event_name: 'Stop', session_id: 'owner-session' }), environment);
      assert.equal(stop.status, 0, stop.stderr || stop.stdout);
      assert.deepEqual(parseSingleJsonStdout(stop.stdout), {});
      await assert.rejects(readFile(calledPath, 'utf-8'), { code: 'ENOENT' });
    });
  });

  it('emits Stop JSON when the plugin hook pinned launcher is invalid', async () => {
    await withPluginCacheCopy(async (cachePluginRoot) => {
      await writeFile(join(cachePluginRoot, 'hooks', 'omx-command.json'), '{"command":', 'utf-8');

      const result = runPluginNativeHook(cachePluginRoot, JSON.stringify({
        hook_event_name: 'Stop',
        session_id: 'sess-plugin-invalid-launcher-stop',
      }));

      assert.equal(result.status, 0, result.stderr || result.stdout);
      assert.match(result.stderr, /invalid plugin hook launcher/);
      const output = parseSingleJsonStdout(result.stdout);
      assert.equal(output.decision, 'block');
      assert.equal(output.stopReason, 'plugin_stop_hook_launcher_failure');
    });
  });

  it('emits Stop JSON when the plugin hook command cannot spawn', async () => {
    await withPluginCacheCopy(async (cachePluginRoot, cacheRoot) => {
      const result = runPluginNativeHook(
        cachePluginRoot,
        JSON.stringify({ hook_event_name: 'Stop', session_id: 'sess-plugin-missing-command-stop' }),
        {
          OMX_NATIVE_HOOK_COMMAND: join(cacheRoot, 'bin', 'missing-omx-command'),
        },
      );

      assert.equal(result.status, 0, result.stderr || result.stdout);
      const output = parseSingleJsonStdout(result.stdout);
      assert.equal(output.decision, 'block');
      assert.equal(output.stopReason, 'plugin_stop_hook_launcher_spawn_error');
    });
  });

  it('emits Stop JSON when the launched plugin hook command exits before producing stdout', async () => {
    await withPluginCacheCopy(async (cachePluginRoot, cacheRoot) => {
      const commandPath = join(cacheRoot, process.platform === 'win32' ? 'empty-failure.cmd' : 'empty-failure.sh');
      if (process.platform === 'win32') {
        await writeFile(commandPath, '@echo off\r\nexit /b 1\r\n', 'utf-8');
      } else {
        await writeFile(commandPath, '#!/bin/sh\nexit 1\n', 'utf-8');
        await chmod(commandPath, 0o755);
      }

      const result = runPluginNativeHook(
        cachePluginRoot,
        JSON.stringify({ hook_event_name: 'Stop', session_id: 'sess-plugin-false-command-stop' }),
        { OMX_NATIVE_HOOK_COMMAND: commandPath },
      );

      assert.equal(result.status, 0, result.stderr || result.stdout);
      const output = parseSingleJsonStdout(result.stdout);
      assert.equal(output.decision, 'block');
      assert.match(String(output.stopReason ?? ''), /plugin_stop_hook_launcher_(?:exit|stdin_error)/);
    });
  });

  it('emits Stop JSON when the launched plugin hook command exits successfully without stdout', async () => {
    await withPluginCacheCopy(async (cachePluginRoot, cacheRoot) => {
      const commandPath = join(cacheRoot, process.platform === 'win32' ? 'empty-ok.cmd' : 'empty-ok.sh');
      if (process.platform === 'win32') {
        await writeFile(commandPath, '@echo off\r\nexit /b 0\r\n', 'utf-8');
      } else {
        await writeFile(commandPath, '#!/bin/sh\nexit 0\n', 'utf-8');
        await chmod(commandPath, 0o755);
      }

      const result = runPluginNativeHook(
        cachePluginRoot,
        JSON.stringify({ hook_event_name: 'Stop', session_id: 'sess-plugin-empty-ok-stop' }),
        { OMX_NATIVE_HOOK_COMMAND: commandPath },
      );

      assert.equal(result.status, 0, result.stderr || result.stdout);
      const output = parseSingleJsonStdout(result.stdout);
      assert.equal(output.decision, 'block');
      assert.equal(output.stopReason, 'plugin_stop_hook_launcher_empty_stdout');
    });
  });

  it('replaces partial Stop child stdout with fallback Stop JSON', async () => {
    await withPluginCacheCopy(async (cachePluginRoot, cacheRoot) => {
      const commandPath = join(cacheRoot, process.platform === 'win32' ? 'partial.cmd' : 'partial.sh');
      if (process.platform === 'win32') {
        await writeFile(commandPath, '@echo off\r\n<nul set /p=PARTIAL\r\nexit /b 2\r\n', 'utf-8');
      } else {
        await writeFile(commandPath, '#!/bin/sh\nprintf PARTIAL\nexit 2\n', 'utf-8');
        await chmod(commandPath, 0o755);
      }

      const result = runPluginNativeHook(
        cachePluginRoot,
        JSON.stringify({ hook_event_name: 'Stop', session_id: 'sess-plugin-partial-stop' }),
        { OMX_NATIVE_HOOK_COMMAND: commandPath },
      );

      assert.equal(result.status, 0, result.stderr || result.stdout);
      assert.doesNotMatch(result.stdout, /PARTIAL/);
      const output = parseSingleJsonStdout(result.stdout);
      assert.equal(output.decision, 'block');
      assert.equal(output.stopReason, 'plugin_stop_hook_launcher_invalid_stdout');
    });
  });

  it('preserves valid Stop child JSON even when the child exits nonzero', async () => {
    await withPluginCacheCopy(async (cachePluginRoot, cacheRoot) => {
      const commandPath = join(cacheRoot, process.platform === 'win32' ? 'valid-json-exit.cmd' : 'valid-json-exit.sh');
      if (process.platform === 'win32') {
        await writeFile(commandPath, '@echo off\r\necho {"decision":"block","stopReason":"child_valid_json"}\r\nexit /b 7\r\n', 'utf-8');
      } else {
        await writeFile(commandPath, `#!/bin/sh
printf '{"decision":"block","stopReason":"child_valid_json"}\n'
exit 7
`, 'utf-8');
        await chmod(commandPath, 0o755);
      }

      const result = runPluginNativeHook(
        cachePluginRoot,
        JSON.stringify({ hook_event_name: 'Stop', session_id: 'sess-plugin-valid-json-exit-stop' }),
        { OMX_NATIVE_HOOK_COMMAND: commandPath },
      );

      assert.equal(result.status, 0, result.stderr || result.stdout);
      const output = parseSingleJsonStdout(result.stdout);
      assert.equal(output.decision, 'block');
      assert.equal(output.stopReason, 'child_valid_json');
      assert.doesNotMatch(result.stdout, /plugin_stop_hook_launcher/);
    });
  });
  it('forwards the complete valid Stop child decision unchanged', async () => {
    await withPluginCacheCopy(async (cachePluginRoot, cacheRoot) => {
      const childOutput = {
        decision: 'block',
        reason: 'Autopilot workflow is still active.',
        stopReason: 'autopilot_ultragoal',
        systemMessage: 'Autopilot diagnostic: complete the active workflow before stopping.',
      };
      const childJson = JSON.stringify(childOutput);
      const commandPath = join(cacheRoot, process.platform === 'win32' ? 'complete-valid-json.cmd' : 'complete-valid-json.sh');
      if (process.platform === 'win32') {
        await writeFile(commandPath, `@echo off\r\necho ${childJson}\r\nexit /b 0\r\n`, 'utf-8');
      } else {
        await writeFile(commandPath, `#!/bin/sh
printf '${childJson}\n'
`, 'utf-8');
        await chmod(commandPath, 0o755);
      }

      const result = runPluginNativeHook(
        cachePluginRoot,
        JSON.stringify({ hook_event_name: 'Stop', session_id: 'sess-plugin-complete-valid-json-stop' }),
        { OMX_NATIVE_HOOK_COMMAND: commandPath },
      );

      assert.equal(result.status, 0, result.stderr || result.stdout);
      assert.equal(result.stderr, '');
      const output = parseSingleJsonStdout(result.stdout);
      assert.deepEqual(Object.keys(output).sort(), ['decision', 'reason', 'stopReason', 'systemMessage']);
      assert.deepEqual(output, childOutput);
    });
  });

  it('preserves valid pretty-printed Stop child JSON', async () => {
    await withPluginCacheCopy(async (cachePluginRoot, cacheRoot) => {
      const commandPath = join(cacheRoot, process.platform === 'win32' ? 'pretty-valid-json.cmd' : 'pretty-valid-json.sh');
      if (process.platform === 'win32') {
        await writeFile(commandPath, '@echo off\r\necho {\r\necho   "decision": "block",\r\necho   "stopReason": "pretty_child_json"\r\necho }\r\nexit /b 0\r\n', 'utf-8');
      } else {
        await writeFile(commandPath, `#!/bin/sh
printf '{\n'
printf '  "decision": "block",\n'
printf '  "stopReason": "pretty_child_json"\n'
printf '}\n'
`, 'utf-8');
        await chmod(commandPath, 0o755);
      }

      const result = runPluginNativeHook(
        cachePluginRoot,
        JSON.stringify({ hook_event_name: 'Stop', session_id: 'sess-plugin-pretty-valid-json-stop' }),
        { OMX_NATIVE_HOOK_COMMAND: commandPath },
      );

      assert.equal(result.status, 0, result.stderr || result.stdout);
      const output = parseSingleJsonStdout(result.stdout);
      assert.equal(output.decision, 'block');
      assert.equal(output.stopReason, 'pretty_child_json');
      assert.doesNotMatch(result.stdout, /plugin_stop_hook_launcher_invalid_stdout/);
    });
  });

  it('preserves valid Stop child JSON when stdout includes prior launcher noise', async () => {
    await withPluginCacheCopy(async (cachePluginRoot, cacheRoot) => {
      const commandPath = join(cacheRoot, process.platform === 'win32' ? 'noisy-valid-json.cmd' : 'noisy-valid-json.sh');
      if (process.platform === 'win32') {
        await writeFile(commandPath, '@echo off\r\necho runtime notice before json\r\necho {"decision":"block","stopReason":"autopilot_ultragoal"}\r\nexit /b 0\r\n', 'utf-8');
      } else {
        await writeFile(commandPath, `#!/bin/sh
printf 'runtime notice before json\n'
printf '{"decision":"block","stopReason":"autopilot_ultragoal"}\n'
`, 'utf-8');
        await chmod(commandPath, 0o755);
      }

      const result = runPluginNativeHook(
        cachePluginRoot,
        JSON.stringify({
          hook_event_name: 'Stop',
          session_id: 'omx-1783508412223-c32f1l',
          cwd: cacheRoot,
        }),
        { OMX_NATIVE_HOOK_COMMAND: commandPath },
      );

      assert.equal(result.status, 0, result.stderr || result.stdout);
      assert.doesNotMatch(result.stdout, /runtime notice before json/);
      const output = parseSingleJsonStdout(result.stdout);
      assert.equal(output.decision, 'block');
      assert.equal(output.stopReason, 'autopilot_ultragoal');
      assert.doesNotMatch(result.stdout, /plugin_stop_hook_launcher_invalid_stdout/);
    });
  });

  it('rejects Stop child JSON when later stdout noise follows it', async () => {
    await withPluginCacheCopy(async (cachePluginRoot, cacheRoot) => {
      const commandPath = join(cacheRoot, process.platform === 'win32' ? 'valid-json-trailing-noise.cmd' : 'valid-json-trailing-noise.sh');
      if (process.platform === 'win32') {
        await writeFile(commandPath, '@echo off\r\necho {"decision":"block","stopReason":"child_valid_json"}\r\necho trailing runtime noise\r\nexit /b 0\r\n', 'utf-8');
      } else {
        await writeFile(commandPath, `#!/bin/sh
printf '{"decision":"block","stopReason":"child_valid_json"}\n'
printf 'trailing runtime noise\n'
`, 'utf-8');
        await chmod(commandPath, 0o755);
      }

      const result = runPluginNativeHook(
        cachePluginRoot,
        JSON.stringify({ hook_event_name: 'Stop', session_id: 'sess-plugin-trailing-noise-stop' }),
        { OMX_NATIVE_HOOK_COMMAND: commandPath },
      );

      assert.equal(result.status, 0, result.stderr || result.stdout);
      assert.doesNotMatch(result.stdout, /trailing runtime noise/);
      const output = parseSingleJsonStdout(result.stdout);
      assert.equal(output.decision, 'block');
      assert.equal(output.stopReason, 'plugin_stop_hook_launcher_invalid_stdout');
    });
  });

  it('rejects Stop child JSON when an earlier JSON decision is followed by noise and final JSON', async () => {
    await withPluginCacheCopy(async (cachePluginRoot, cacheRoot) => {
      const commandPath = join(cacheRoot, process.platform === 'win32' ? 'json-noise-json.cmd' : 'json-noise-json.sh');
      if (process.platform === 'win32') {
        await writeFile(commandPath, '@echo off\r\necho {"decision":"block","stopReason":"first_json"}\r\necho trailing runtime noise\r\necho {"decision":"block","stopReason":"second_json"}\r\nexit /b 0\r\n', 'utf-8');
      } else {
        await writeFile(commandPath, `#!/bin/sh
printf '{"decision":"block","stopReason":"first_json"}\n'
printf 'trailing runtime noise\n'
printf '{"decision":"block","stopReason":"second_json"}\n'
`, 'utf-8');
        await chmod(commandPath, 0o755);
      }

      const result = runPluginNativeHook(
        cachePluginRoot,
        JSON.stringify({ hook_event_name: 'Stop', session_id: 'sess-plugin-json-noise-json-stop' }),
        { OMX_NATIVE_HOOK_COMMAND: commandPath },
      );

      assert.equal(result.status, 0, result.stderr || result.stdout);
      assert.doesNotMatch(result.stdout, /first_json/);
      assert.doesNotMatch(result.stdout, /second_json/);
      assert.doesNotMatch(result.stdout, /trailing runtime noise/);
      const output = parseSingleJsonStdout(result.stdout);
      assert.equal(output.decision, 'block');
      assert.equal(output.stopReason, 'plugin_stop_hook_launcher_invalid_stdout');
    });
  });

  it('rejects pretty Stop child JSON followed by final JSON log noise', async () => {
    await withPluginCacheCopy(async (cachePluginRoot, cacheRoot) => {
      const commandPath = join(cacheRoot, process.platform === 'win32' ? 'pretty-json-final-log.cmd' : 'pretty-json-final-log.sh');
      if (process.platform === 'win32') {
        await writeFile(commandPath, '@echo off\r\necho {\r\necho   "decision": "block",\r\necho   "stopReason": "real_block"\r\necho }\r\necho {"level":"info"}\r\nexit /b 0\r\n', 'utf-8');
      } else {
        await writeFile(commandPath, `#!/bin/sh
printf '{\n'
printf '  "decision": "block",\n'
printf '  "stopReason": "real_block"\n'
printf '}\n'
printf '{"level":"info"}\n'
`, 'utf-8');
        await chmod(commandPath, 0o755);
      }

      const result = runPluginNativeHook(
        cachePluginRoot,
        JSON.stringify({ hook_event_name: 'Stop', session_id: 'sess-plugin-pretty-json-final-log-stop' }),
        { OMX_NATIVE_HOOK_COMMAND: commandPath },
      );

      assert.equal(result.status, 0, result.stderr || result.stdout);
      assert.doesNotMatch(result.stdout, /real_block/);
      assert.doesNotMatch(result.stdout, /level/);
      const output = parseSingleJsonStdout(result.stdout);
      assert.equal(output.decision, 'block');
      assert.equal(output.stopReason, 'plugin_stop_hook_launcher_invalid_stdout');
    });
  });

  it('replaces oversized Stop child stdout with fallback Stop JSON', async () => {
    await withPluginCacheCopy(async (cachePluginRoot, cacheRoot) => {
      const commandPath = join(cacheRoot, process.platform === 'win32' ? 'oversized-stop-stdout.cmd' : 'oversized-stop-stdout.sh');
      if (process.platform === 'win32') {
        await writeFile(commandPath, '@echo off\r\nfor /L %%i in (1,1,1100000) do <nul set /p=x\r\n', 'utf-8');
      } else {
        await writeFile(commandPath, `#!/bin/sh
head -c 1100000 /dev/zero | tr '\0' x
`, 'utf-8');
        await chmod(commandPath, 0o755);
      }

      const result = runPluginNativeHook(
        cachePluginRoot,
        JSON.stringify({ hook_event_name: 'Stop', session_id: 'sess-plugin-oversized-stdout-stop' }),
        { OMX_NATIVE_HOOK_COMMAND: commandPath },
      );

      assert.equal(result.status, 0, result.stderr || result.stdout);
      assert.ok(result.stdout.length < 2000, 'oversized child stdout should not leak to Stop stdout');
      const output = parseSingleJsonStdout(result.stdout);
      assert.equal(output.decision, 'block');
      assert.equal(output.stopReason, 'plugin_stop_hook_launcher_stdout_oversized');
    });
  });

  it('emits Stop JSON for malformed Stop-looking stdin before invalid launcher failure', async () => {
    await withPluginCacheCopy(async (cachePluginRoot) => {
      await writeFile(join(cachePluginRoot, 'hooks', 'omx-command.json'), '{"command":', 'utf-8');

      const result = runPluginNativeHook(cachePluginRoot, '{"hook_event_name":"Stop","session_id":"sess-plugin-malformed-stop",');

      assert.equal(result.status, 0, result.stderr || result.stdout);
      const output = parseSingleJsonStdout(result.stdout);
      assert.equal(output.decision, 'block');
      assert.equal(output.stopReason, 'plugin_stop_hook_launcher_failure');
    });
  });

  it('emits Stop JSON for the core-supported name alias before invalid launcher failure', async () => {
    await withPluginCacheCopy(async (cachePluginRoot) => {
      await writeFile(join(cachePluginRoot, 'hooks', 'omx-command.json'), '{"command":', 'utf-8');

      const result = runPluginNativeHook(cachePluginRoot, '{"name":"Stop","session_id":"sess-plugin-malformed-name-stop",');

      assert.equal(result.status, 0, result.stderr || result.stdout);
      const output = parseSingleJsonStdout(result.stdout);
      assert.equal(output.decision, 'block');
      assert.equal(output.stopReason, 'plugin_stop_hook_launcher_failure');
    });
  });

  it('emits no stdout and exits zero when the plugin PreCompact pinned launcher is invalid', async () => {
    await withPluginCacheCopy(async (cachePluginRoot) => {
      await writeFile(join(cachePluginRoot, 'hooks', 'omx-command.json'), '{"command":', 'utf-8');

      const result = runPluginNativeHook(cachePluginRoot, JSON.stringify({
        hook_event_name: 'PreCompact',
        session_id: 'sess-plugin-invalid-launcher-precompact',
      }));

      assert.equal(result.status, 0, result.stderr || result.stdout);
      assert.equal(result.stdout, '');
      assert.match(result.stderr, /invalid plugin hook launcher/);
    });
  });

  it('emits no stdout and exits zero when the plugin PostCompact command cannot spawn', async () => {
    await withPluginCacheCopy(async (cachePluginRoot, cacheRoot) => {
      const result = runPluginNativeHook(
        cachePluginRoot,
        JSON.stringify({ hook_event_name: 'PostCompact', session_id: 'sess-plugin-missing-command-postcompact' }),
        {
          OMX_NATIVE_HOOK_COMMAND: join(cacheRoot, 'bin', 'missing-omx-command'),
        },
      );

      assert.equal(result.status, 0, result.stderr || result.stdout);
      assert.equal(result.stdout, '');
    });
  });

  it('keeps non-Stop plugin hook launcher failures fail-closed without Stop JSON', async () => {
    await withPluginCacheCopy(async (cachePluginRoot) => {
      await writeFile(join(cachePluginRoot, 'hooks', 'omx-command.json'), '{"command":', 'utf-8');

      const result = runPluginNativeHook(cachePluginRoot, JSON.stringify({
        hook_event_name: 'UserPromptSubmit',
        session_id: 'sess-plugin-invalid-launcher-user-prompt',
        prompt: 'hello',
      }));

      assert.equal(result.status, 1);
      assert.equal(result.stdout, '');
      assert.match(result.stderr, /invalid plugin hook launcher/);
    });
  });

  it('propagates non-Stop plugin hook child exit failures even when stdout is valid JSON', async () => {
    await withPluginCacheCopy(async (cachePluginRoot, cacheRoot) => {
      const commandPath = join(cacheRoot, process.platform === 'win32' ? 'pretool-child-exit-one.cmd' : 'pretool-child-exit-one.sh');
      if (process.platform === 'win32') {
        await writeFile(commandPath, '@echo off\r\necho {"systemMessage":"blocked"}\r\nexit /b 1\r\n', 'utf-8');
      } else {
        await writeFile(commandPath, '#!/bin/sh\nprintf \'{"systemMessage":"blocked"}\\n\'\nexit 1\n', 'utf-8');
        await chmod(commandPath, 0o755);
      }

      const result = runPluginNativeHook(cachePluginRoot, JSON.stringify({
        hook_event_name: 'PreToolUse',
        session_id: 'sess-plugin-pretool-child-exit-one',
        tool_name: 'Edit',
        tool_input: { file_path: 'src/runtime.ts', old_string: 'a', new_string: 'b' },
      }), {
        OMX_NATIVE_HOOK_COMMAND: commandPath,
      });

      assert.equal(result.status, 1, result.stderr || result.stdout);
      assert.deepEqual(parseSingleJsonStdout(result.stdout), {
        systemMessage: 'blocked',
      });
      assert.equal(result.stderr.trim(), '');
    });
  });

  it('does not classify valid non-Stop plugin JSON with nested Stop text as Stop', async () => {
    await withPluginCacheCopy(async (cachePluginRoot) => {
      await writeFile(join(cachePluginRoot, 'hooks', 'omx-command.json'), '{"command":', 'utf-8');

      const result = runPluginNativeHook(cachePluginRoot, JSON.stringify({
        hook_event_name: 'PreToolUse',
        session_id: 'sess-plugin-nested-stop-text',
        tool_input: { name: 'Stop' },
      }));

      assert.equal(result.status, 1);
      assert.equal(result.stdout, '');
      assert.match(result.stderr, /invalid plugin hook launcher/);
    });
  });

  it('does not classify malformed non-Stop plugin JSON with nested Stop text as Stop', async () => {
    await withPluginCacheCopy(async (cachePluginRoot) => {
      await writeFile(join(cachePluginRoot, 'hooks', 'omx-command.json'), '{"command":', 'utf-8');

      const result = runPluginNativeHook(
        cachePluginRoot,
        '{"hook_event_name":"PreToolUse","session_id":"sess-plugin-malformed-non-stop","tool_input":{"name":"Stop"},',
      );

      assert.equal(result.status, 1);
      assert.equal(result.stdout, '');
      assert.match(result.stderr, /invalid plugin hook launcher/);
    });
  });

  it('emits no-op JSON for oversized plugin Stop stdin when no active workflow state is present', async () => {
    await withPluginCacheCopy(async (cachePluginRoot) => {
      const oversizedStop = `{"hook_event_name":"Stop","padding":"${'x'.repeat(1024 * 1024 + 1)}`;
      const result = runPluginNativeHook(cachePluginRoot, oversizedStop);

      assert.equal(result.status, 0, result.stderr || result.stdout);
      assert.deepEqual(parseSingleJsonStdout(result.stdout), {});
    });
  });

  it('preserves Stop output when trailing whitespace makes plugin stdin oversized', async () => {
    await withPluginCacheCopy(async (cachePluginRoot) => {
      const payload = JSON.stringify({
        cwd: cachePluginRoot,
        session_id: 'framed-stop',
        padding: 'x'.repeat(96 * 1024),
        hook_event_name: 'Stop',
      });
      const input = payload + ' '.repeat(1024 * 1024 + 1 - Buffer.byteLength(payload));
      for (const launchId of ['framed-stop-launch', '']) {
        const result = runPluginNativeHook(cachePluginRoot, input, {
          OMX_ENTRY_PATH: launchId ? omxBin : '',
          OMX_CODEX_LAUNCH_ID: launchId,
          OMX_NATIVE_HOOK_COMMAND: join(cachePluginRoot, 'unexpected-delegate'),
        });
        assert.equal(result.status, 0, result.stderr || result.stdout);
        assert.deepEqual(parseSingleJsonStdout(result.stdout), {});
        assert.equal(result.stderr, '');
      }
    });
  });

  it('blocks oversized plugin Stop stdin when current session autopilot state is active', async () => {
    await withPluginCacheCopy(async (cachePluginRoot) => {
      const sessionId = 'sess-plugin-oversized-active';
      await writeJson(join(cachePluginRoot, '.omx', 'state', 'session.json'), { session_id: sessionId });
      await writeJson(join(cachePluginRoot, '.omx', 'state', 'sessions', sessionId, 'autopilot-state.json'), {
        active: true,
        current_phase: 'execution',
      });
      const oversizedStop = `{"hook_event_name":"Stop","cwd":"${cachePluginRoot}","session_id":"${sessionId}","padding":"${'x'.repeat(1024 * 1024 + 1)}`;
      const result = runPluginNativeHook(cachePluginRoot, oversizedStop);

      assert.equal(result.status, 0, result.stderr || result.stdout);
      const output = parseSingleJsonStdout(result.stdout);
      assert.equal(output.decision, 'block');
      assert.equal(output.stopReason, 'plugin_stop_hook_stdin_oversized_active_workflow');
    });
  });

  it('does not let unrelated terminal run-state suppress active plugin Autopilot oversized Stop blocking', async () => {
    await withPluginCacheCopy(async (cachePluginRoot) => {
      const sessionId = 'sess-plugin-oversized-unrelated-terminal';
      await writeJson(join(cachePluginRoot, '.omx', 'state', 'session.json'), { session_id: sessionId });
      await writeJson(join(cachePluginRoot, '.omx', 'state', 'sessions', sessionId, 'autopilot-state.json'), {
        active: true,
        current_phase: 'execution',
      });
      await writeJson(join(cachePluginRoot, '.omx', 'state', 'sessions', sessionId, 'run-state.json'), {
        mode: 'ralph',
        active: false,
        outcome: 'finish',
      });
      const oversizedStop = `{"hook_event_name":"Stop","cwd":"${cachePluginRoot}","session_id":"${sessionId}","padding":"${'x'.repeat(1024 * 1024 + 1)}`;
      const result = runPluginNativeHook(cachePluginRoot, oversizedStop);

      assert.equal(result.status, 0, result.stderr || result.stdout);
      const output = parseSingleJsonStdout(result.stdout);
      assert.equal(output.decision, 'block');
      assert.equal(output.stopReason, 'plugin_stop_hook_stdin_oversized_active_workflow');
    });
  });

  it('emits no-op JSON for oversized plugin Stop stdin when terminal Autopilot run-state shadows stale active state', async () => {
    await withPluginCacheCopy(async (cachePluginRoot) => {
      const sessionId = 'sess-plugin-oversized-terminal-autopilot';
      await writeJson(join(cachePluginRoot, '.omx', 'state', 'session.json'), { session_id: sessionId });
      await writeJson(join(cachePluginRoot, '.omx', 'state', 'sessions', sessionId, 'autopilot-state.json'), {
        active: true,
        current_phase: 'execution',
      });
      await writeJson(join(cachePluginRoot, '.omx', 'state', 'sessions', sessionId, 'run-state.json'), {
        mode: 'autopilot',
        active: false,
        outcome: 'blocked_on_user',
      });
      const oversizedStop = `{"hook_event_name":"Stop","cwd":"${cachePluginRoot}","session_id":"${sessionId}","padding":"${'x'.repeat(1024 * 1024 + 1)}`;
      const result = runPluginNativeHook(cachePluginRoot, oversizedStop);

      assert.equal(result.status, 0, result.stderr || result.stdout);
      assert.deepEqual(parseSingleJsonStdout(result.stdout), {});
    });
  });

  it('checks the Autopilot run identity before honoring terminal oversized Stop evidence', async () => {
    await withPluginCacheCopy(async (cachePluginRoot) => {
      const sessionId = 'sess-oversized-successor';
      const root = join(cachePluginRoot, '.omx', 'state');
      const dir = join(root, 'sessions', sessionId);
      const started = '2026-04-01T00:00:00Z';
      await writeJson(join(root, 'session.json'), { session_id: sessionId });
      const payload = JSON.stringify({ hook_event_name: 'Stop', cwd: cachePluginRoot, session_id: sessionId,
        padding: 'x'.repeat(1024 * 1024 + 1) });
      await writeJson(join(dir, 'autopilot-state.json'), {
        mode: 'autopilot', active: true, session_id: sessionId, started_at: started,
        task_description: 'x'.repeat(1024 * 1024 + 1),
      });
      const large = runPluginNativeHook(cachePluginRoot, payload);
      assert.equal(large.status, 0);
      assert.equal(parseSingleJsonStdout(large.stdout).decision, 'block');
      await writeJson(join(dir, 'autopilot-state.json'), {
        mode: 'autopilot', active: true, current_phase: 'deep-interview', started_at: started, session_id: sessionId,
      });
      for (const time of [started, '2099-01-01T00:00:00Z']) {
        await writeJson(join(dir, 'run-state.json'), {
          mode: 'autopilot', active: false, outcome: 'cancelled', started_at: time,
        });
        const result = runPluginNativeHook(cachePluginRoot, payload);
        assert.equal(result.status, 0, result.stderr);
        const output = parseSingleJsonStdout(result.stdout);
        if (time === started) assert.deepEqual(output, {});
        else assert.equal(output.decision, 'block');
      }
      await writeJson(join(dir, 'autopilot-state.json'), {
        mode: 'autopilot', active: true, session_id: sessionId, started_at: started,
        task_description: 'x'.repeat(1024 * 1024 + 1),
      });
      const largeSuccessor = runPluginNativeHook(cachePluginRoot, payload);
      assert.equal(largeSuccessor.status, 0);
      assert.equal(parseSingleJsonStdout(largeSuccessor.stdout).decision, 'block');
      await writeJson(join(dir, 'autopilot-state.json'), {
        mode: 'autopilot', active: true, session_id: sessionId, started_at: started,
        task_description: 'x'.repeat(8 * 1024 * 1024),
      });
      const overLimit = runPluginNativeHook(cachePluginRoot, payload);
      assert.equal(overLimit.status, 0);
      assert.deepEqual(parseSingleJsonStdout(overLimit.stdout), {});
      for (const [owner, session] of [[sessionId, 'other'], ['', 'other'], ['other', sessionId]]) {
        await writeJson(join(dir, 'autopilot-state.json'), {
          mode: 'autopilot', active: true, session_id: session, owner_omx_session_id: owner, started_at: started,
        });
        const output = runPluginNativeHook(cachePluginRoot, payload);
        assert.equal(output.status, 0);
        assert.deepEqual(parseSingleJsonStdout(output.stdout), {});
      }
      if (process.platform !== 'win32') {
        await rm(join(dir, 'autopilot-state.json'));
        const target = join(cachePluginRoot, 'untrusted');
        await writeJson(target, { mode: 'autopilot', active: true, started_at: started });
        await symlink(target, join(dir, 'autopilot-state.json'));
        const output = runPluginNativeHook(cachePluginRoot, payload);
        assert.equal(output.status, 0);
        assert.deepEqual(parseSingleJsonStdout(output.stdout), {});
      }
    });
  });

  it('detects active plugin Autopilot state for oversized Stop under OMX_ROOT', async () => {
    await withPluginCacheCopy(async (cachePluginRoot, cacheRoot) => {
      const sessionId = 'sess-plugin-oversized-omx-root';
      const omxRoot = join(cacheRoot, 'boxed-root');
      await writeJson(join(omxRoot, '.omx', 'state', 'session.json'), { session_id: sessionId });
      await writeJson(join(omxRoot, '.omx', 'state', 'sessions', sessionId, 'autopilot-state.json'), {
        active: true,
        current_phase: 'execution',
      });
      const oversizedStop = `{"hook_event_name":"Stop","cwd":"${cachePluginRoot}","session_id":"${sessionId}","padding":"${'x'.repeat(1024 * 1024 + 1)}`;
      const result = runPluginNativeHook(cachePluginRoot, oversizedStop, { OMX_ROOT: omxRoot });

      assert.equal(result.status, 0, result.stderr || result.stdout);
      const output = parseSingleJsonStdout(result.stdout);
      assert.equal(output.decision, 'block');
      assert.equal(output.stopReason, 'plugin_stop_hook_stdin_oversized_active_workflow');
    });
  });

  it('emits no-op JSON for oversized plugin Stop stdin when terminal OMX_ROOT Autopilot state overrides stale cwd active state', async () => {
    await withPluginCacheCopy(async (cachePluginRoot, cacheRoot) => {
      const sessionId = 'sess-plugin-oversized-omx-root-terminal';
      const omxRoot = join(cacheRoot, 'boxed-root-terminal');
      await writeJson(join(omxRoot, '.omx', 'state', 'session.json'), { session_id: sessionId });
      await writeJson(join(omxRoot, '.omx', 'state', 'sessions', sessionId, 'run-state.json'), {
        mode: 'autopilot',
        outcome: 'blocked_on_user',
      });
      await writeJson(join(cachePluginRoot, '.omx', 'state', 'session.json'), { session_id: sessionId });
      await writeJson(join(cachePluginRoot, '.omx', 'state', 'sessions', sessionId, 'autopilot-state.json'), {
        active: true,
        current_phase: 'execution',
      });
      const oversizedStop = `{"hook_event_name":"Stop","cwd":"${cachePluginRoot}","session_id":"${sessionId}","padding":"${'x'.repeat(1024 * 1024 + 1)}`;
      const result = runPluginNativeHook(cachePluginRoot, oversizedStop, { OMX_ROOT: omxRoot });

      assert.equal(result.status, 0, result.stderr || result.stdout);
      assert.deepEqual(parseSingleJsonStdout(result.stdout), {});
    });
  });

  it('emits no-op JSON for oversized plugin Stop stdin when Autopilot state is active but terminal by phase', async () => {
    await withPluginCacheCopy(async (cachePluginRoot) => {
      const sessionId = 'sess-plugin-oversized-terminal-phase';
      await writeJson(join(cachePluginRoot, '.omx', 'state', 'session.json'), { session_id: sessionId });
      await writeJson(join(cachePluginRoot, '.omx', 'state', 'sessions', sessionId, 'autopilot-state.json'), {
        active: true,
        current_phase: 'complete',
      });
      const oversizedStop = `{"hook_event_name":"Stop","cwd":"${cachePluginRoot}","session_id":"${sessionId}","padding":"${'x'.repeat(1024 * 1024 + 1)}`;
      const result = runPluginNativeHook(cachePluginRoot, oversizedStop);

      assert.equal(result.status, 0, result.stderr || result.stdout);
      assert.deepEqual(parseSingleJsonStdout(result.stdout), {});
    });
  });

  it('emits no-op JSON when stale plugin session state cwd does not match oversized Stop cwd', async () => {
    await withPluginCacheCopy(async (cachePluginRoot, cacheRoot) => {
      const sessionId = 'sess-plugin-oversized-stale-cwd';
      await writeJson(join(cachePluginRoot, '.omx', 'state', 'session.json'), {
        session_id: sessionId,
        cwd: join(cacheRoot, 'different-cwd'),
      });
      await writeJson(join(cachePluginRoot, '.omx', 'state', 'sessions', sessionId, 'autopilot-state.json'), {
        active: true,
        current_phase: 'execution',
      });
      const oversizedStop = `{"hook_event_name":"Stop","cwd":"${cachePluginRoot}","session_id":"${sessionId}","padding":"${'x'.repeat(1024 * 1024 + 1)}`;
      const result = runPluginNativeHook(cachePluginRoot, oversizedStop);

      assert.equal(result.status, 0, result.stderr || result.stdout);
      assert.deepEqual(parseSingleJsonStdout(result.stdout), {});
    });
  });

  it('delegates plugin tool hooks through the UTF-8 byte limit, then locally denies PreToolUse and skips PostToolUse', async () => {
    await withPluginCacheCopy(async (cachePluginRoot, cacheRoot) => {
      const capturePath = join(cacheRoot, 'captured-stdin.json');
      const sentinelPath = join(cacheRoot, 'delegated.txt');
      const commandPath = join(cacheRoot, 'capture-tool-hook.mjs');
      const launcherPath = join(cacheRoot, process.platform === 'win32' ? 'capture-tool-hook.cmd' : 'capture-tool-hook.sh');
      await writeFile(commandPath, `import { writeFileSync } from 'node:fs';
const chunks = [];
process.stdin.on('data', (chunk) => chunks.push(chunk));
process.stdin.on('end', () => {
  writeFileSync(process.env.CAPTURE_PATH, Buffer.concat(chunks));
  writeFileSync(process.env.SENTINEL_PATH, 'delegated');
  process.stdout.write('{}\\n');
});
`, 'utf-8');
      if (process.platform === 'win32') {
        await writeFile(launcherPath, `@echo off\r\n"${process.execPath}" "${commandPath}" %*\r\n`, 'utf-8');
      } else {
        await writeFile(launcherPath, `#!/bin/sh\nexec "${process.execPath}" "${commandPath}" "$@"\n`, 'utf-8');
        await chmod(launcherPath, 0o755);
      }
      for (const eventName of ['PreToolUse', 'PostToolUse'] as const) {
        const sessionId = `owned-${eventName.toLowerCase()}-😀é`;
        for (const byteLength of [1024 * 1024 - 1, 1024 * 1024]) {
          const input = buildExactBytePluginHookPayload(eventName, sessionId, byteLength);
          const result = runPluginNativeHook(cachePluginRoot, input, {
            OMX_CODEX_LAUNCH_ID: `owned-${eventName}-${byteLength}`,
            OMX_NATIVE_HOOK_COMMAND: launcherPath,
            CAPTURE_PATH: capturePath,
            SENTINEL_PATH: sentinelPath,
          });
          assert.equal(result.status, 0, result.stderr || result.stdout);
          assert.equal(result.stdout, '{}\n');
          assert.deepEqual(await readFile(capturePath), Buffer.from(input));
          await rm(capturePath, { force: true });
          await rm(sentinelPath, { force: true });
        }
        const input = buildExactBytePluginHookPayload(eventName, sessionId, 1024 * 1024 + 1);
        const result = runPluginNativeHook(cachePluginRoot, input, {
          OMX_CODEX_LAUNCH_ID: `owned-oversized-${eventName}`,
          OMX_NATIVE_HOOK_COMMAND: launcherPath,
          CAPTURE_PATH: capturePath,
          SENTINEL_PATH: sentinelPath,
        });
        assert.equal(result.status, 0, result.stderr || result.stdout);
        assert.equal(result.stderr, '');
        assert.deepEqual(parseSingleJsonStdout(result.stdout), oversizedToolHookOutput(eventName));
        await assert.rejects(readFile(sentinelPath, 'utf-8'), { code: 'ENOENT' });
        await assert.rejects(readFile(capturePath), { code: 'ENOENT' });
      }
    });
  });

  it('fails oversized non-Stop plugin stdin without Stop JSON', async () => {
    await withPluginCacheCopy(async (cachePluginRoot) => {
      const result = runPluginNativeHook(
        cachePluginRoot,
        `{"hook_event_name":"UserPromptSubmit","session_id":"sess-plugin-oversized-non-stop","padding":"${'x'.repeat(1024 * 1024 + 1)}`,
      );

      assert.equal(result.status, 1);
      assert.equal(result.stdout, '');
      assert.match(result.stderr, /plugin hook stdin exceeded/);
    });
  });

  it('forwards under-cap plugin hook stdin bytes unchanged to the delegated command', async () => {
    await withPluginCacheCopy(async (cachePluginRoot, cacheRoot) => {
      const capturePath = join(cacheRoot, 'captured-stdin.json');
      const commandPath = join(cacheRoot, 'capture-hook.mjs');
      const launcherPath = join(cacheRoot, process.platform === 'win32' ? 'capture-hook.cmd' : 'capture-hook.sh');
      await writeFile(
        commandPath,
        `import { writeFileSync } from 'node:fs';
const chunks = [];
process.stdin.on('data', (chunk) => chunks.push(chunk));
process.stdin.on('end', () => {
  writeFileSync(process.env.CAPTURE_PATH, Buffer.concat(chunks));
  process.stdout.write('{}\\n');
});
`,
        'utf-8',
      );
      if (process.platform === 'win32') {
        await writeFile(launcherPath, `@echo off\r\n"${process.execPath}" "${commandPath}" %*\r\n`, 'utf-8');
      } else {
        await writeFile(launcherPath, `#!/bin/sh\nexec "${process.execPath}" "${commandPath}" "$@"\n`, 'utf-8');
        await chmod(launcherPath, 0o755);
      }

      const input = JSON.stringify({
        hook_event_name: 'Stop',
        session_id: 'sess-plugin-forward-stdin',
        payload: 'keep these bytes unchanged',
      });
      const result = runPluginNativeHook(cachePluginRoot, input, {
        OMX_NATIVE_HOOK_COMMAND: launcherPath,
        CAPTURE_PATH: capturePath,
      });

      assert.equal(result.status, 0, result.stderr || result.stdout);
      assert.deepEqual(parseSingleJsonStdout(result.stdout), {});
      assert.equal(await readFile(capturePath, 'utf-8'), input);
    });
  });

  it('keeps plugin MCP metadata aligned with the explicit compat setup-managed MCP roster', async () => {
    const mcpManifest = await readJson<PluginMcpManifest>(pluginMcpPath);
    const defaultConfig = buildMergedConfig('', root, { includeTui: false });
    assert.doesNotMatch(
      defaultConfig,
      /^\[mcp_servers\.omx_state\]$/m,
      'default setup config should stay CLI-first without first-party MCP tables',
    );
    const mergedConfig = buildMergedConfig('', root, { includeTui: false, includeFirstPartyMcp: true });
    const setupManagedServers = [...mergedConfig.matchAll(/^\[mcp_servers\.(omx_[^\]]+)\]$/gm)]
      .map((match) => match[1])
      .sort();

    assert.deepEqual(
      setupManagedServers,
      [...OMX_FIRST_PARTY_MCP_SERVER_NAMES].sort(),
      'setup should expose the canonical first-party OMX MCP roster',
    );
    assert.deepEqual(setupManagedServers, Object.keys(mcpManifest.mcpServers ?? {}).sort());

    const targetToEntrypoint = new Map(
      OMX_FIRST_PARTY_MCP_PLUGIN_TARGETS.map((target, index) => [target, OMX_FIRST_PARTY_MCP_ENTRYPOINTS[index]]),
    );

    for (const [serverName, server] of Object.entries(mcpManifest.mcpServers ?? {})) {
      const target = server.args?.[1] ?? '';
      const entrypoint = targetToEntrypoint.get(target);
      assert.ok(entrypoint, `${serverName} should expose a canonical public target`);
      assert.match(
        mergedConfig,
        new RegExp(`\\[mcp_servers\\.${escapeRegex(serverName)}\\][\\s\\S]*?${escapeRegex(entrypoint)}`),
        `${serverName} should stay aligned with the setup-managed MCP entrypoint`,
      );
    }
  });

  it('launches plugin MCP public targets from a cache-style plugin root via the installed omx CLI', async () => {
    for (const target of OMX_FIRST_PARTY_MCP_PLUGIN_TARGETS) {
      await assertPluginCacheLaunchable(target);
    }
  });

  it('launches the plugin-scoped native hook for PostCompact from a cache-style plugin root', async () => {
    await assertPluginHookLaunchesPostCompactFromCache();
  });

  it('delegates PostCompact plugin hook payloads to the pinned launcher command', async () => {
    await assertPluginHookDelegatesPostCompactToPinnedCommand();
  });

  it('does not stage setup-owned hook or runtime directories inside the plugin', async () => {
    const pluginEntries = await readdir(pluginRoot);

    assert.equal(pluginEntries.includes('.codex'), false, 'official plugin should not ship setup-owned .codex hook assets');
    assert.equal(pluginEntries.includes('.omx'), false, 'official plugin should not ship runtime hook directories');
    assert.equal(pluginEntries.includes('hooks.json'), false, 'official plugin hook metadata should stay under hooks/');
    assert.equal(pluginEntries.includes('hooks'), true, 'official plugin should ship plugin-scoped lifecycle hooks');
    await stat(pluginHookLauncherPath);
  });

  it('registers the plugin in the repo marketplace with explicit source, policy, and category', async () => {
    const marketplace = await readJson<Marketplace>(marketplacePath);
    const entry = marketplace.plugins?.find((candidate) => candidate.name === pluginName);

    assert.equal(marketplace.name, 'oh-my-codex-local');
    assert.equal(marketplace.interface?.displayName, 'oh-my-codex Local Plugins');
    assert.ok(entry, 'expected marketplace entry for oh-my-codex');
    assert.equal(entry.source?.source, 'local');
    assert.equal(entry.source?.path, './plugins/oh-my-codex');
    assert.equal(entry.policy?.installation, 'AVAILABLE');
    assert.equal(entry.policy?.authentication, 'ON_INSTALL');
    assert.equal(entry.category, 'Developer Tools');
  });

  it('mirrors exactly the setup-installable skill subset from the canonical root skills', async () => {
    const manifest = await readJson<CatalogManifest>(join(root, 'src', 'catalog', 'manifest.json'));
    const expectedSkillNames = [...getSetupInstallableSkillNames(manifest)].sort();

    const pluginSkillEntries = await readdir(join(pluginRoot, 'skills'), { withFileTypes: true });
    const actualSkillNames = pluginSkillEntries
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();

    assert.deepEqual(actualSkillNames, expectedSkillNames);
    assert.ok(actualSkillNames.includes('worker'), 'internal setup-installed worker skill should be mirrored');
    assert.ok(actualSkillNames.includes('performance-goal'), 'performance-goal should be available through setup/plugin skill delivery');
    assert.equal(actualSkillNames.includes('autoresearch-goal'), false, 'autoresearch-goal is a sunset stub; should not be mirrored');
    assert.equal(actualSkillNames.includes('autopilot'), true, 'autopilot is canonical and should be mirrored');
    assert.equal(actualSkillNames.includes('ralph'), false, 'ralph is a sunset stub; should not be mirrored');
    assert.equal(actualSkillNames.includes('ultrawork'), false, 'ultrawork is a sunset stub; should not be mirrored');
    assert.equal(actualSkillNames.includes('pipeline'), false, 'pipeline is a sunset stub; should not be mirrored');
    assert.ok(actualSkillNames.includes('ultragoal'), 'ultragoal should remain available through setup/plugin skill delivery');
    assert.equal(actualSkillNames.includes('ecomode'), false, 'deprecated skills should not be mirrored');
    assert.equal(actualSkillNames.includes('swarm'), false, 'deprecated skills should not be mirrored');
    assert.equal(actualSkillNames.includes('configure-discord'), false, 'merged notification aliases should not be mirrored');

    for (const skillName of expectedSkillNames) {
      const rootSkillDir = join(root, 'skills', skillName);
      const pluginSkillDir = join(pluginRoot, 'skills', skillName);
      const [rootStat, pluginStat] = await Promise.all([stat(rootSkillDir), stat(pluginSkillDir)]);
      assert.equal(rootStat.isDirectory(), true, `${skillName} root skill should be a directory`);
      assert.equal(pluginStat.isDirectory(), true, `${skillName} plugin skill should be a directory`);

      const [rootFiles, pluginFiles] = await Promise.all([
        listFiles(rootSkillDir),
        listFiles(pluginSkillDir),
      ]);
      assert.deepEqual(pluginFiles, rootFiles, `${skillName} plugin file list should match root skill`);

      for (const file of rootFiles) {
        const [rootContent, pluginContent] = await Promise.all([
          readFile(join(rootSkillDir, file), 'utf-8'),
          readFile(join(pluginSkillDir, file), 'utf-8'),
        ]);
        assert.equal(pluginContent, rootContent, `${skillName}/${file} should match canonical root skill file`);
      }
    }
  });

  it('documents marketplace-aware cache semantics without replacing full setup', async () => {
    const staleCachePath = '~/.codex/plugins/cache/omc/oh-my-codex';
    const docsToCheck = [
      'README.md',
      'docs/troubleshooting.md',
      'docs/hooks-extension.md',
      'skills/doctor/SKILL.md',
      'skills/omx-setup/SKILL.md',
      'plugins/oh-my-codex/skills/doctor/SKILL.md',
      'plugins/oh-my-codex/skills/omx-setup/SKILL.md',
    ];

    for (const docPath of docsToCheck) {
      const content = await readFile(join(root, docPath), 'utf-8');
      assert.equal(content.includes(staleCachePath), false, `${docPath} should not hard-code stale omc cache path`);
    }

    const combinedDocs = await Promise.all(docsToCheck.map((docPath) => readFile(join(root, docPath), 'utf-8')));
    const combined = combinedDocs.join('\n');
    assert.match(combined, /plugins\/cache\/\$MARKETPLACE_NAME\/oh-my-codex\/\$VERSION\//);
    assert.match(combined, /\bplugin mode requires\b[^.\n]*\bOMX CLI\b[^.\n]*\bscoped setup\b/i);
    assert.match(combined, /\blegacy setup installs\b[^.\n]*\bstandalone prompts\b[^.\n]*\bskills\b[^.\n]*\bnative agent TOMLs\b/i);
    assert.match(combined, /plugin-scoped companion metadata for official Codex lifecycle hooks/i);
    assert.match(combined, /legacy\/fallback native Codex hook registrations|legacy setup mode installs prompts\/native agents and \.codex\/hooks\.json/i);
  });

  it('fails sync:plugin:check when plugin template is missing', async () => {
    const fixtureRoot = await createPluginMirrorFixtureRoot();
    try {
      const pluginTemplatesPath = join(fixtureRoot, 'plugins', pluginName, 'templates', 'AGENTS.md');
      // Remove the template file to simulate it being missing
      await rm(pluginTemplatesPath);
      // Should fail in check mode
      let failed = false;
      try {
        const { syncPluginMirror } = await import('../../scripts/sync-plugin-mirror.js');
        await syncPluginMirror({ root: fixtureRoot, check: true });
      } catch (e) {
        failed = true;
        const error = e instanceof Error ? e.message : String(e);
        assert.match(error, /plugin_template_out_of_sync/);
        assert.match(error, /missing/);
      }
      assert.equal(failed, true, 'expected check mode to fail when template is missing');
    } finally {
      await rm(fixtureRoot, { recursive: true, force: true });
    }
  });

  it('fails sync:plugin:check when plugin template is stale', async () => {
    const fixtureRoot = await createPluginMirrorFixtureRoot();
    try {
      const pluginTemplatesPath = join(fixtureRoot, 'plugins', pluginName, 'templates', 'AGENTS.md');
      // Corrupt the template file to simulate it being stale
      await writeFile(pluginTemplatesPath, 'corrupted content');
      // Should fail in check mode
      let failed = false;
      try {
        const { syncPluginMirror } = await import('../../scripts/sync-plugin-mirror.js');
        await syncPluginMirror({ root: fixtureRoot, check: true });
      } catch (e) {
        failed = true;
        const error = e instanceof Error ? e.message : String(e);
        assert.match(error, /plugin_template_out_of_sync/);
        assert.match(error, /stale/);
      }
      assert.equal(failed, true, 'expected check mode to fail when template is stale');
    } finally {
      await rm(fixtureRoot, { recursive: true, force: true });
    }
  });

  it('includes template changes in the changed result', async () => {
    const fixtureRoot = await createPluginMirrorFixtureRoot();
    try {
      const pluginTemplatesPath = join(fixtureRoot, 'plugins', pluginName, 'templates', 'AGENTS.md');
      // Remove the template file to simulate it being missing
      await rm(pluginTemplatesPath);
      // Sync should report changed=true even if skills and metadata already match
      const { syncPluginMirror } = await import('../../scripts/sync-plugin-mirror.js');
      const result = await syncPluginMirror({ root: fixtureRoot, verbose: false });
      assert.equal(result.changed, true, 'expected changed=true when template was missing and needed to be synced');
    } finally {
      await rm(fixtureRoot, { recursive: true, force: true });
    }
  });

  it('fails sync:plugin:check when extra files exist in templates directory', async () => {
    const fixtureRoot = await createPluginMirrorFixtureRoot();
    try {
      const pluginTemplatesDir = join(fixtureRoot, 'plugins', pluginName, 'templates');
      // Create an extra file in the templates directory
      await writeFile(join(pluginTemplatesDir, 'extra-file.txt'), 'stray file');
      // Should fail in check mode
      let failed = false;
      try {
        const { syncPluginMirror } = await import('../../scripts/sync-plugin-mirror.js');
        await syncPluginMirror({ root: fixtureRoot, check: true });
      } catch (e) {
        failed = true;
        const error = e instanceof Error ? e.message : String(e);
        assert.match(error, /plugin_template_out_of_sync/);
        assert.match(error, /templates directory must contain exactly/);
      }
      assert.equal(failed, true, 'expected check mode to fail when extra files exist in templates/');
      // Sync mode should remove the extra file and report changed=true
      const { syncPluginMirror } = await import('../../scripts/sync-plugin-mirror.js');
      const result = await syncPluginMirror({ root: fixtureRoot, verbose: false });
      assert.equal(result.changed, true, 'expected changed=true when extra files were removed');
      // Verify the extra file is gone
      const files = await readdir(pluginTemplatesDir);
      assert.deepEqual(files.sort(), ['AGENTS.md'], 'expected only AGENTS.md to remain');
    } finally {
      await rm(fixtureRoot, { recursive: true, force: true });
    }
  });
});
