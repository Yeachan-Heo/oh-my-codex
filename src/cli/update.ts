/**
 * Update orchestration for oh-my-codex.
 *
 * The launch-time checker is intentionally passive, non-fatal, and throttled.
 * The explicit `omx update` command uses the same executor but bypasses the
 * launch-time cadence so a user request always checks npm immediately.
 */

import { readFile, writeFile, mkdir, realpath } from 'fs/promises';
import { appendFileSync, chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'fs';
import { basename, dirname, join, relative, isAbsolute } from 'path';
import { homedir, tmpdir } from 'os';
import { createHash } from 'node:crypto';
import { spawn, spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
import { createInterface } from 'readline/promises';
import { getPackageRoot } from '../utils/package.js';
import {
  readPersistedSetupPreferencesSync,
  resolvePersistedSetupMergeAgents,
} from './setup-preferences.js';
import {
  isCompletePackageManagerOwnership,
  isWorkingTreeInstall,
  packageManagerOwnershipError,
  resolvePackageManagerOwnership,
  runNpmCommand,
  validatePackageManagerOwnership,
  type PackageManagerOwnership,
} from './package-manager-ownership.js';
import {
  readUserInstallStamp,
  writeUserInstallStamp,
  type UserInstallStamp,
} from '../scripts/postinstall-advisory.js';
import {
  GUIDANCE_SCHEMA_CHANNEL_ENV,
  GUIDANCE_SCHEMA_REVISION_ENV,
} from '../utils/version.js';
import { hydrateOmxRuntime, hydrateOmxRuntimeNonFatal } from '../scripts/postinstall.js';
import { publishLocalNativeBinary, resolveCachedNativeBinaryCandidatePaths } from './native-assets.js';
import { isVerifiedCachedRuntimeBinarySync } from '../runtime/bridge.js';
import { codexHome, omxUserInstallStampPath } from '../utils/paths.js';
import { spawnPlatformCommandSync } from '../utils/platform-command.js';
import { discoverOmxPluginCacheDirs, hasExpectedOmxPluginCache, hasLocalOmxPluginEnablement, inspectLocalOmxMarketplaceRegistration, resolvePackagedOmxMarketplace } from './plugin-marketplace.js';
import { sameFilePath } from '../utils/paths.js';
export {
  isInstallVersionBump,
  readUserInstallStamp,
  writeUserInstallStamp,
} from '../scripts/postinstall-advisory.js';
export type { UserInstallStamp } from '../scripts/postinstall-advisory.js';

export interface UpdateState {
  last_checked_at: string;
  last_seen_latest?: string;
}


interface LatestPackageInfo {
  version?: string;
}

interface PackageManifest {
  bin?: string | Record<string, string>;
  version?: string;
}

export interface CodexUpdateCommand {
  command: string;
  args: string[];
  manualCommand: string;
}

export interface RunCodexUpdateResult {
  ok: boolean;
  manualCommand: string;
  reason: string;
}

export interface CodexUpdateOutcome {
  ok: boolean;
  manualCommand: string;
  reason?: string;
}

export interface UpdateExecutionResult {
  status: 'updated' | 'scheduled' | 'up-to-date' | 'declined' | 'failed' | 'skipped' | 'unavailable';
  currentVersion: string | null;
  latestVersion: string | null;
  codex?: CodexUpdateOutcome;
}

export type UpdateChannel = 'stable' | 'dev';

export interface SetupRefreshGuidance {
  channel: UpdateChannel;
  revision: string | null;
}

function fullCommitRevision(value: string | null | undefined): string | null {
  const normalized = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return /^[0-9a-f]{40}$/.test(normalized) ? normalized : null;
}

export interface UpdateChannelConfig {
  channel: UpdateChannel;
  installSource: string;
}

/** Dev runtime outcome: `{}` already available, `binary` freshly built, `failure` could not build. */
export type DevRuntimeBuild = { binary?: string; version?: string; failure?: string };
type RunGlobalUpdateResult = { ok: boolean; stderr: string; revision?: string | null; runtime?: DevRuntimeBuild };
type RunSetupRefreshResult = { ok: boolean; stderr: string };
type RunDeferredUpdateResult = { ok: boolean; stderr: string; logPath?: string };
type SpawnSyncLike = typeof spawnSync;
type SpawnSyncOptions = NonNullable<Parameters<SpawnSyncLike>[2]>;
type SpawnLike = typeof spawn;
export type AutoUpdateMode = 'disabled' | 'prompt' | 'defer';

const PACKAGE_NAME = 'oh-my-codex';
const CHECK_INTERVAL_MS = 12 * 60 * 60 * 1000; // 12h
const STABLE_INSTALL_SOURCE = `${PACKAGE_NAME}@latest`;
const DEV_INSTALL_SOURCE = 'github:Yeachan-Heo/oh-my-codex#dev';
const DEV_REPOSITORY_URL = 'https://github.com/Yeachan-Heo/oh-my-codex.git';
const DEV_REPOSITORY_BRANCH = 'dev';
const STABLE_RELEASE_BASE_URL = 'https://github.com/Yeachan-Heo/oh-my-codex/releases/latest/download';
const DEV_UPDATE_TIMEOUT_MS = 300000;

export function resolveUpdateChannelConfig(channel: UpdateChannel = 'stable'): UpdateChannelConfig {
  if (channel === 'dev') {
    return { channel: 'dev', installSource: DEV_INSTALL_SOURCE };
  }
  return { channel: 'stable', installSource: STABLE_INSTALL_SOURCE };
}

export function resolveAutoUpdateMode(value = process.env.OMX_AUTO_UPDATE): AutoUpdateMode {
  const normalized = (value ?? '').trim().toLowerCase();
  if (!normalized) return 'prompt';
  if (normalized === '0') return 'disabled';
  if (normalized === 'defer') return 'defer';
  return 'prompt';
}

function parseSemver(version: string): [number, number, number] | null {
  const m = version.trim().match(/^v?(\d+)\.(\d+)\.(\d+)$/);
  if (!m) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

export function isNewerVersion(current: string, latest: string): boolean {
  const c = parseSemver(current);
  const l = parseSemver(latest);
  if (!c || !l) return false;
  if (l[0] !== c[0]) return l[0] > c[0];
  if (l[1] !== c[1]) return l[1] > c[1];
  return l[2] > c[2];
}

export function shouldCheckForUpdates(
  nowMs: number,
  state: UpdateState | null,
  intervalMs = CHECK_INTERVAL_MS
): boolean {
  if (!state?.last_checked_at) return true;
  const last = Date.parse(state.last_checked_at);
  if (!Number.isFinite(last)) return true;
  return (nowMs - last) >= intervalMs;
}

function updateStatePath(cwd: string): string {
  return join(cwd, '.omx', 'state', 'update-check.json');
}

async function readUpdateState(cwd: string): Promise<UpdateState | null> {
  const path = updateStatePath(cwd);
  if (!existsSync(path)) return null;
  try {
    const content = await readFile(path, 'utf-8');
    return JSON.parse(content) as UpdateState;
  } catch {
    return null;
  }
}

async function writeUpdateState(cwd: string, state: UpdateState): Promise<void> {
  const stateDir = join(cwd, '.omx', 'state');
  await mkdir(stateDir, { recursive: true });
  await writeFile(updateStatePath(cwd), JSON.stringify(state, null, 2));
}

async function fetchLatestVersion(timeoutMs = 3500): Promise<string | null> {
  const registryUrl = `https://registry.npmjs.org/${PACKAGE_NAME}/latest`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(registryUrl, { signal: controller.signal });
    if (!res.ok) return null;
    const body = await res.json() as LatestPackageInfo;
    return typeof body.version === 'string' ? body.version : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function getCurrentVersion(): Promise<string | null> {
  try {
    const pkgPath = join(getPackageRoot(), 'package.json');
    const content = await readFile(pkgPath, 'utf-8');
    const pkg = JSON.parse(content) as { version?: string };
    return typeof pkg.version === 'string' ? pkg.version : null;
  } catch {
    return null;
  }
}


function stableInstallArgs(ownership: PackageManagerOwnership, installSource: string): string[] {
  return ownership.manager === 'bun'
    ? ['add', '--global', '--ignore-scripts', installSource]
    : ['install', '--global', '--ignore-scripts', '--no-audit', '--no-progress', '--prefix', ownership.npmPrefix, installSource];
}

function runFrozenNpmInstall(
  ownership: Extract<PackageManagerOwnership, { manager: 'npm' }>,
  installSource: string,
  options: SpawnSyncOptions,
  spawnProcess: SpawnSyncLike,
): ReturnType<SpawnSyncLike> {
  return runNpmCommand(ownership.npmCommand, stableInstallArgs(ownership, installSource), options, spawnProcess);
}

function commandFailure(stderr: unknown, status: number | null, label: string): RunGlobalUpdateResult {
  const details = String(stderr || '').trim();
  return {
    ok: false,
    stderr: details || `${label} exited ${typeof status === 'number' ? status : 'without a status'}`,
  };
}

function buildDevRuntime(
  checkoutDir: string,
  ownership: Extract<PackageManagerOwnership, { manager: 'npm' }>,
  spawnProcess: SpawnSyncLike,
): DevRuntimeBuild {
  let version: string | undefined;
  try {
    version = (JSON.parse(readFileSync(join(checkoutDir, 'package.json'), 'utf-8')) as { version?: string }).version?.trim();
  } catch { /* no version: skip the cache lookup */ }
  if (version) {
    // Native-cache settings (OMX_NATIVE_CACHE_DIR, XDG_CACHE_HOME) are stripped from
    // ownership.environment; resolve the cache the way the restarted CLI will.
    const cached = resolveCachedNativeBinaryCandidatePaths('omx-runtime', version, process.platform, process.arch, process.env)
      .find(isVerifiedCachedRuntimeBinarySync);
    if (cached) {
      console.log(`[omx] Reusing verified omx-runtime (${cached}); skipping the Rust build.`);
      return {};
    }
  }
  console.log('[omx] building TypeScript and Rust runtime');
  const options = { cwd: checkoutDir, encoding: 'utf-8' as const, stdio: ['ignore', 'pipe', 'pipe'] as ['ignore', 'pipe', 'pipe'], timeout: DEV_UPDATE_TIMEOUT_MS, windowsHide: true };
  const cargo = spawnProcess('cargo', ['--version'], options);
  if (cargo.error || cargo.status !== 0) return { failure: 'cargo was not found' };
  const build = runNpmCommand(ownership.npmCommand, ['run', 'build:runtime'], { ...options, env: ownership.environment }, spawnProcess);
  if (build.error || build.status !== 0) {
    return { failure: `cargo build failed: ${build.error?.message ?? (String(build.stderr || '').trim().split('\n').pop() || `exit ${build.status}`)}` };
  }
  const binary = join(checkoutDir, 'target', 'debug', process.platform === 'win32' ? 'omx-runtime.exe' : 'omx-runtime');
  if (!version || !existsSync(binary)) return { failure: 'cargo build produced no omx-runtime binary' };
  // The checkout is deleted when the update finishes; stage the binary for cache publication.
  const staged = join(mkdtempSync(join(tmpdir(), 'omx-runtime-')), basename(binary));
  copyFileSync(binary, staged);
  return { binary: staged, version };
}

export async function installDevRuntime(
  runtime: DevRuntimeBuild,
  ownership?: PackageManagerOwnership,
  deps: {
    publish: typeof publishLocalNativeBinary;
    hydrate: typeof hydrateOmxRuntime;
  } = { publish: publishLocalNativeBinary, hydrate: hydrateOmxRuntime },
  log: (message: string) => void = (message) => console.log(message),
): Promise<string | undefined> {
  let failure = runtime.failure;
  if (runtime.binary && runtime.version) {
    try {
      const path = await deps.publish('omx-runtime', runtime.version, runtime.binary, process.env);
      if (path) {
        log(`[omx] Built omx-runtime for this dev package: ${path}`);
        return path;
      }
      failure = 'could not publish the built omx-runtime';
    } catch (error) {
      failure = `could not publish the built omx-runtime: ${error instanceof Error ? error.message : String(error)}`;
    } finally {
      rmSync(dirname(runtime.binary), { recursive: true, force: true });
    }
  } else if (!failure) {
    return undefined;
  }
  log(`[omx] Warning: ${failure}. Falling back to the latest stable omx-runtime.`);
  let fallbackFailure = 'no stable omx-runtime asset for this platform';
  try {
    const path = await deps.hydrate({
      packageRoot: ownership?.packageRoot,
      env: { ...process.env, OMX_NATIVE_RELEASE_BASE_URL: STABLE_RELEASE_BASE_URL },
      stable: true,
    });
    if (path) {
      log(`[omx] Using the latest stable omx-runtime with this dev package: ${path}`);
      return path;
    }
  } catch (error) {
    fallbackFailure = error instanceof Error ? error.message : String(error);
  }
  log(`[omx] Warning: omx-runtime is unavailable (${failure}; stable fallback failed: ${fallbackFailure}). Native runtime features remain disabled. Install Rust (https://rustup.rs), then re-run \`omx update --dev\`.`);
  return undefined;
}

function runDevGlobalUpdate(
  ownership: Extract<PackageManagerOwnership, { manager: 'npm' }>,
  spawnProcess: SpawnSyncLike = spawnSync,
): RunGlobalUpdateResult {
  const tempRoot = mkdtempSync(join(tmpdir(), 'omx-dev-update-'));
  const checkoutDir = join(tempRoot, 'checkout');

  try {
    const cloneResult = spawnProcess(
      'git',
      ['clone', '--depth', '1', '--branch', DEV_REPOSITORY_BRANCH, DEV_REPOSITORY_URL, checkoutDir],
      {
        encoding: 'utf-8',
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: DEV_UPDATE_TIMEOUT_MS,
        windowsHide: true,
      },
    );
    if (cloneResult.error) return { ok: false, stderr: cloneResult.error.message };
    if (cloneResult.status !== 0) {
      return commandFailure(cloneResult.stderr, cloneResult.status, 'git clone');
    }

    const revisionResult = spawnProcess(
      'git',
      ['rev-parse', 'HEAD'],
      {
        cwd: checkoutDir,
        encoding: 'utf-8',
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: 15000,
        windowsHide: true,
      },
    );
    const clonedRevision = revisionResult.status === 0
      ? String(revisionResult.stdout || '').trim()
      : null;
    const installRevision = /^[0-9a-f]{7,40}$/i.test(clonedRevision ?? '')
      ? String(clonedRevision)
      : null;

    const installResult = runNpmCommand(
      ownership.npmCommand,
      [
        'install',
        '--global=false',
        '--location=project',
        '--include=dev',
        '--ignore-scripts',
        '--no-audit',
        '--no-progress',
      ],
      {
        cwd: checkoutDir,
        encoding: 'utf-8',
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: DEV_UPDATE_TIMEOUT_MS,
        windowsHide: true,
        env: { ...ownership.environment, npm_config_global: 'false', npm_config_location: 'project' },
      },
      spawnProcess,
    );
    if (installResult.error) return { ok: false, stderr: installResult.error.message };
    if (installResult.status !== 0) {
      return commandFailure(installResult.stderr, installResult.status, 'npm install --include=dev');
    }

    const prepackResult = runNpmCommand(
      ownership.npmCommand,
      ['run', 'prepack'],
      {
        cwd: checkoutDir,
        encoding: 'utf-8',
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: DEV_UPDATE_TIMEOUT_MS,
        windowsHide: true,
        env: ownership.environment,
      },
      spawnProcess,
    );
    if (prepackResult.error) return { ok: false, stderr: prepackResult.error.message };
    if (prepackResult.status !== 0) {
      return commandFailure(prepackResult.stderr, prepackResult.status, 'npm run prepack');
    }

    const packResult = runNpmCommand(
      ownership.npmCommand,
      ['pack', '--ignore-scripts', '--json'],
      {
        cwd: checkoutDir,
        encoding: 'utf-8',
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: DEV_UPDATE_TIMEOUT_MS,
        windowsHide: true,
        env: ownership.environment,
      },
      spawnProcess,
    );
    if (packResult.error) return { ok: false, stderr: packResult.error.message };
    if (packResult.status !== 0) {
      return commandFailure(packResult.stderr, packResult.status, 'npm pack');
    }

    let tarballPath: string | null = null;
    try {
      const packed = JSON.parse(String(packResult.stdout || '[]')) as Array<{ filename?: string }>;
      const filename = packed[0]?.filename;
      if (typeof filename === 'string' && filename.trim() !== '') {
        tarballPath = join(checkoutDir, filename);
      }
    } catch {
      tarballPath = null;
    }
    if (!tarballPath || !existsSync(tarballPath)) {
      return { ok: false, stderr: 'npm pack did not produce an installable tarball.' };
    }

    const globalInstallResult = runNpmCommand(
      ownership.npmCommand,
      ['install', '--global', '--ignore-scripts', '--no-audit', '--no-progress', '--prefix', ownership.npmPrefix, tarballPath],
      {
        encoding: 'utf-8',
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: DEV_UPDATE_TIMEOUT_MS,
        windowsHide: true,
        env: ownership.environment,
      },
      spawnProcess,
    );
    if (globalInstallResult.error) {
      return { ok: false, stderr: globalInstallResult.error.message };
    }
    if (globalInstallResult.status !== 0) {
      return commandFailure(globalInstallResult.stderr, globalInstallResult.status, 'npm install -g dev tarball');
    }

    // Build last so a failed prepack/pack/install never leaks a staged runtime binary.
    return { ok: true, stderr: '', revision: installRevision, runtime: buildDevRuntime(checkoutDir, ownership, spawnProcess) };
  } finally {
    try {
      rmSync(tempRoot, { recursive: true, force: true });
    } catch {
      // Cleanup is best-effort. Do not mask a successful update or the primary
      // failure from git/npm with a transient temp-directory removal error.
    }
  }
}

export function runGlobalUpdate(
  installSourceOrSpawnProcess: string | SpawnSyncLike = STABLE_INSTALL_SOURCE,
  spawnProcessOrPlatform: SpawnSyncLike | NodeJS.Platform = spawnSync,
  _platform: NodeJS.Platform = process.platform,
  ownership?: PackageManagerOwnership,
): RunGlobalUpdateResult {
  if (typeof installSourceOrSpawnProcess === 'function') {
    return { ok: false, stderr: 'A validated package-manager ownership transaction is required before installing.' };
  }
  const installSource = installSourceOrSpawnProcess;
  const spawnProcess = typeof spawnProcessOrPlatform === 'function' ? spawnProcessOrPlatform : spawnSync;
  if (!ownership || !isCompletePackageManagerOwnership(ownership)) {
    return { ok: false, stderr: ownership ? 'The package-manager ownership transaction is incomplete.' : 'A validated package-manager ownership transaction is required before installing.' };
  }
  if (installSource === DEV_INSTALL_SOURCE) {
    return ownership.manager === 'bun'
      ? { ok: false, stderr: 'Bun dev updates are not yet supported' }
      : runDevGlobalUpdate(ownership, spawnProcess);
  }
  const result = ownership.manager === 'bun'
    ? spawnProcess(ownership.bunCommand, stableInstallArgs(ownership, installSource), {
      encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 120000, windowsHide: true, env: ownership.environment!,
    })
    : runFrozenNpmInstall(ownership, installSource, {
      encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 120000, windowsHide: true, env: ownership.environment!,
    }, spawnProcess);
  if (result.error) return { ok: false, stderr: result.error.message };
  if (result.status !== 0) {
    return { ok: false, stderr: String(result.stderr || '').trim() || `${ownership.manager} exited ${result.status}` };
  }
  return { ok: true, stderr: '' };
}

export function resolveCodexUpdateCommand(channel: UpdateChannel): CodexUpdateCommand {
  if (channel === 'dev') {
    return {
      command: 'npm',
      args: ['install', '-g', '@openai/codex@alpha'],
      manualCommand: 'npm install -g @openai/codex@alpha',
    };
  }
  return {
    command: 'codex',
    args: ['update'],
    manualCommand: 'codex update',
  };
}

export function runCodexUpdate(
  channel: UpdateChannel,
  spawnProcess: SpawnSyncLike = spawnSync,
  platform: NodeJS.Platform = process.platform,
  environment: NodeJS.ProcessEnv = process.env,
): RunCodexUpdateResult {
  const spec = resolveCodexUpdateCommand(channel);
  const { result } = spawnPlatformCommandSync(
    spec.command,
    spec.args,
    {
      encoding: 'utf-8',
      stdio: 'inherit',
      windowsHide: true,
      env: environment,
    },
    platform,
    environment,
    undefined,
    spawnProcess,
  );
  let reason = '';
  if (result.error) {
    reason = result.error.message;
  } else if (result.signal) {
    reason = `terminated by signal ${result.signal}`;
  } else if (result.status !== 0) {
    reason = `exited with status ${result.status ?? 'unknown'}`;
  }
  return { ok: reason === '', manualCommand: spec.manualCommand, reason };
}

export function formatCodexUpdateFailure(
  result: RunCodexUpdateResult,
  omxStatus?: UpdateExecutionResult['status'],
): string {
  const detail = result.reason ? ` (${result.reason})` : '';
  const kept = omxStatus === 'updated' ? ' The completed oh-my-codex update was kept.' : '';
  return `[omx] Warning: failed to update Codex CLI${detail}. Run \`${result.manualCommand}\` manually to update Codex CLI.${kept}`;
}

function hasOmxLegacySkillBadge(skillMdPath: string): boolean {
  try {
    const stats = lstatSync(skillMdPath);
    if (!stats.isFile() || stats.isSymbolicLink()) return false;
    const content = readFileSync(skillMdPath, 'utf-8');
    const frontmatter = content.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)?.[1];
    if (!frontmatter) return false;
    const rawDescription = frontmatter.match(/^description:\s*(.+)$/m)?.[1]?.trim();
    if (!rawDescription) return false;
    const description = rawDescription.startsWith('"') && rawDescription.endsWith('"')
      ? rawDescription.slice(1, -1)
      : rawDescription.startsWith("'") && rawDescription.endsWith("'")
        ? rawDescription.slice(1, -1)
        : rawDescription.replace(/\s+#.*$/, '').trim();
    return description.startsWith('[OMX] ');
  } catch {
    return false;
  }
}

// Folder preferences are local, but user prompts and skills are shared through CODEX_HOME.
// Existing OMX-managed assets must keep their legacy refresh mode across folder changes.
function hasExistingUserLegacyInstall(userCodexHome: string): boolean {
  const promptSourceDir = join(getPackageRoot(), 'prompts');
  const userPromptsDir = join(userCodexHome, 'prompts');
  try {
    for (const entry of readdirSync(promptSourceDir, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith('.md')) continue;
      try {
        const stats = lstatSync(join(userPromptsDir, entry.name));
        if (stats.isFile() && !stats.isSymbolicLink()) return true;
      } catch {
        // A missing prompt is not evidence of an existing legacy install.
      }
    }
  } catch {
    // A package without prompt assets cannot establish legacy prompt ownership.
  }

  const skillsDir = join(userCodexHome, 'skills');
  try {
    for (const entry of readdirSync(skillsDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const skillDir = join(skillsDir, entry.name);
      try {
        const stats = lstatSync(skillDir);
        if (stats.isDirectory() && !stats.isSymbolicLink() && hasOmxLegacySkillBadge(join(skillDir, 'SKILL.md'))) {
          return true;
        }
      } catch {
        // A disappearing or unreadable skill is not evidence of an installed legacy skill.
      }
    }
  } catch {
    // A missing user skills directory is the normal fresh-install case.
  }

  const receiptPaths = [
    join(userCodexHome, '.omx', 'state', 'setup', 'installed-skills.json'),
    join(homedir(), '.omx', 'state', 'setup', 'installed-skills.json'),
  ];
  for (const receiptPath of receiptPaths) {
    let skills: Record<string, unknown>;
    try {
      const receipt = JSON.parse(readFileSync(receiptPath, 'utf-8')) as {
        version?: unknown;
        skills?: unknown;
      };
      if (receipt.version !== 1 || !receipt.skills || typeof receipt.skills !== 'object' || Array.isArray(receipt.skills)) {
        continue;
      }
      skills = receipt.skills as Record<string, unknown>;
    } catch {
      // Ignore missing or malformed receipts and keep looking for a valid legacy install.
      continue;
    }
    for (const [skillName, installed] of Object.entries(skills)) {
      if (basename(skillName) !== skillName || skillName === '.' || skillName === '..') continue;
      if (!installed || typeof installed !== 'object' || !('files' in installed)) continue;
      const files = (installed as { files?: unknown }).files;
      if (!files || typeof files !== 'object' || Array.isArray(files) || Object.keys(files).length === 0) continue;
      try {
        const skillDir = join(skillsDir, skillName);
        const skillDirStats = lstatSync(skillDir);
        const skillMdStats = lstatSync(join(skillDir, 'SKILL.md'));
        if (skillDirStats.isDirectory() && !skillDirStats.isSymbolicLink() && skillMdStats.isFile() && !skillMdStats.isSymbolicLink()) {
          return true;
        }
      } catch {
        // A missing or unreadable recorded skill is not evidence of an installed legacy skill.
      }
    }
  }
  return false;
}

export async function resolveSetupRefreshArgs(cwd: string, userCodexHome = codexHome()): Promise<string[]> {
  const preferences = readPersistedSetupPreferencesSync(cwd);
  const args = ['setup'];
  const scope = preferences?.scope ?? 'user';
  const shouldDetectUserMode = scope === 'user' && !preferences?.installMode;
  const installedPlugin = shouldDetectUserMode && (await discoverOmxPluginCacheDirs(userCodexHome)).length > 0;
  args.push('--scope', scope);
  if (preferences?.installMode === 'plugin') {
    args.push('--plugin');
  } else if (preferences?.installMode === 'legacy') {
    args.push('--legacy');
  } else if (scope === 'user') {
    args.push(installedPlugin || !hasExistingUserLegacyInstall(userCodexHome) ? '--plugin' : '--legacy');
  }
  if (preferences?.mcpMode) {
    args.push('--mcp', preferences.mcpMode);
  }
  if (preferences?.teamMode === 'disabled') {
    args.push('--disable-team');
  } else if (preferences?.teamMode === 'enabled') {
    args.push('--enable-team');
  }
  const mergeAgents = resolvePersistedSetupMergeAgents(preferences, preferences?.scope ?? 'user');
  if (mergeAgents === true) {
    args.push('--merge-agents');
  } else if (mergeAgents === false) {
    args.push('--no-merge-agents');
  }
  return args;
}

function quotePosixShellArg(value: string): string {
  return value === '' ? "''" : `'${value.replace(/'/g, "'\\''")}'`;
}

function quotePowerShellArg(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

/** Compatibility formatter retained for existing callers; deferred updates use update-worker instead. */
export function formatDeferredSetupCommand(
  platform: NodeJS.Platform,
  command: string,
  args: string[],
): string {
  const argv = [command, ...args];
  return platform === 'win32'
    ? `& ${argv.map(quotePowerShellArg).join(' ')}`
    : argv.map(quotePosixShellArg).join(' ');
}

function formatUpdateLogPath(date = new Date()): string {
  return `update-${date.toISOString().replace(/[:.]/g, '-')}.log`;
}

interface DeferredUpdatePayload {
  cwd: string;
  logPath: string;
  parentPid: number;
  ownership: PackageManagerOwnership;
  setupArgs: string[] | null;
}

export async function runDeferredGlobalUpdate(
  cwd: string,
  spawnProcess: SpawnLike = spawn,
  platform: NodeJS.Platform = process.platform,
  parentPid = process.pid,
  ownership?: PackageManagerOwnership,
): Promise<RunDeferredUpdateResult> {
  const logPath = join(cwd, '.omx', 'logs', formatUpdateLogPath());
  if (!isCompletePackageManagerOwnership(ownership)) {
    return { ok: false, stderr: 'The package-manager ownership transaction is incomplete.', logPath };
  }
  let stage: string | undefined;
  try {
    mkdirSync(dirname(logPath), { recursive: true });
    stage = mkdtempSync(join(tmpdir(), 'omx-update-'));
    if (platform !== 'win32') chmodSync(stage, 0o700);
    const payloadPath = join(stage, 'transaction.json');
    // A launcher like Cue owns the generated CODEX_HOME. Freeze its handoff
    // in the same payload as ownership, not in the npm worker's environment.
    const setupArgs = process.env.OMX_DEFERRED_UPDATE_SETUP === 'external'
      ? null
      : await resolveSetupRefreshArgs(cwd, ownership.environment?.CODEX_HOME || join(homedir(), '.codex'));
    const payload: DeferredUpdatePayload = { cwd, logPath, parentPid, ownership, setupArgs };
    const serialized = JSON.stringify(payload);
    writeFileSync(payloadPath, serialized, { encoding: 'utf-8', mode: 0o600, flag: 'wx' });
    const canonicalStage = realpathSync(stage);
    const canonicalPayload = realpathSync(payloadPath);
    const stageStat = lstatSync(stage);
    const payloadStat = lstatSync(payloadPath);
    if (
      !stageStat.isDirectory()
      || stageStat.isSymbolicLink()
      || (platform !== 'win32' && ((stageStat.mode & 0o077) !== 0 || (typeof process.getuid === 'function' && stageStat.uid !== process.getuid())))
      || canonicalPayload !== join(canonicalStage, 'transaction.json')
      || payloadStat.isSymbolicLink()
      || !payloadStat.isFile()
      || (platform !== 'win32' && (payloadStat.mode & 0o077) !== 0)
    ) throw new Error('Deferred update payload is not a canonical owner-only staged file.');
    const bundledWorker = join(dirname(fileURLToPath(import.meta.url)), 'update-worker.js');
    const workerCandidate = existsSync(bundledWorker) ? bundledWorker : join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'dist', 'cli', 'update-worker.js');
    const workerPath = realpathSync(workerCandidate);
    if (lstatSync(workerCandidate).isSymbolicLink() || !lstatSync(workerPath).isFile()) throw new Error('Deferred update worker is not a regular canonical file.');
    const payloadFingerprint = createHash('sha256').update(readFileSync(canonicalPayload)).digest('hex');
    const workerFingerprint = createHash('sha256').update(readFileSync(workerPath)).digest('hex');
    const stagedDirectory = stage;
    const child = spawnProcess(process.execPath, [workerPath, payloadPath, payloadFingerprint, workerFingerprint], {
      cwd, detached: true, env: ownership.environment, stdio: 'ignore', windowsHide: true,
    });
    child.once('error', (error) => {
      try {
        appendFileSync(logPath, `[omx] Deferred update launcher failed: ${error.message}\n`, 'utf-8');
      } catch {
        // The scheduler must not become fatal when diagnostics cannot be persisted.
      }
      try {
        rmSync(stagedDirectory, { recursive: true, force: true });
      } catch {
        // The asynchronous launcher failure must not throw into the caller.
      }
    });
    child.unref();
    stage = undefined;
    return { ok: true, stderr: '', logPath };
  } catch (error) {
    if (stage) {
      try {
        rmSync(stage, { recursive: true, force: true });
      } catch {
        // Preserve the original scheduling failure when cleanup cannot complete.
      }
    }
    return { ok: false, stderr: error instanceof Error ? error.message : String(error), logPath };
  }
}

function formatDeferredUpdateFailure(
  stderr: string,
  logPath?: string,
  manager: PackageManagerOwnership['manager'] = 'npm',
): string {
  return [
    '[omx] Failed to schedule the deferred update.',
    stderr.trim() ? `[omx] scheduler error: ${stderr.trim()}` : undefined,
    logPath ? `[omx] Intended log: ${logPath}` : undefined,
    `[omx] Retry with the selected ${manager} owner through: omx update`,
  ].filter((line): line is string => typeof line === 'string').join('\n');
}

function summarizeUpdateFailure(
  stderr: string,
  installSource = STABLE_INSTALL_SOURCE,
  logPath?: string,
  manager: PackageManagerOwnership['manager'] = 'npm',
): string {
  const details = stderr.trim().split(/\r?\n/).filter(Boolean).slice(0, 3).join(' | ');
  if (installSource === DEV_INSTALL_SOURCE) {
    return [
      `[omx] Update failed while building and installing the dev channel from ${DEV_REPOSITORY_URL}#${DEV_REPOSITORY_BRANCH}.`,
      details ? `[omx] update stderr: ${details}` : undefined,
      logPath ? `[omx] Full log: ${logPath}` : undefined,
      '[omx] You can retry manually with: omx update --dev',
    ].filter((line): line is string => typeof line === 'string').join('\n');
  }
  const installCommand = `${manager === 'bun' ? 'bun add -g' : 'npm install -g'} ${installSource}`;
  return [
    `[omx] Update failed while running the selected ${manager} transaction (${installCommand}).`,
    details ? `[omx] ${manager} stderr: ${details}` : undefined,
    logPath ? `[omx] Full log: ${logPath}` : undefined,
    '[omx] Retry through the ownership-safe recovery command: omx update',
  ].filter((line): line is string => typeof line === 'string').join('\n');
}

async function askYesNo(question: string): Promise<boolean> {
  if (!process.stdin.isTTY || !process.stdout.isTTY) return false;
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = (await rl.question(question)).trim().toLowerCase();
    return answer === '' || answer === 'y' || answer === 'yes';
  } finally {
    rl.close();
  }
}

interface UpdateDependencies {
  askYesNo: typeof askYesNo;
  fetchLatestVersion: typeof fetchLatestVersion;
  getCurrentVersion: typeof getCurrentVersion;
  getInstalledVersionAfterUpdate: typeof getInstalledVersionAfterUpdate;
  getInstalledRevisionAfterUpdate: typeof getInstalledRevisionAfterUpdate;
  isWorkingTreeInstall: () => boolean;
  readUserInstallStamp: typeof readUserInstallStamp;
  resolvePackageManagerOwnership: () => Promise<PackageManagerOwnership | null>;
  runGlobalUpdate: (installSource: string, ownership?: PackageManagerOwnership) => RunGlobalUpdateResult;
  runCodexUpdate: (channel: UpdateChannel) => RunCodexUpdateResult;
  runDeferredGlobalUpdate: (cwd: string, ownership?: PackageManagerOwnership) => RunDeferredUpdateResult | Promise<RunDeferredUpdateResult>;
  runSetupRefresh: (cwd: string, ownership?: PackageManagerOwnership, guidance?: SetupRefreshGuidance) => Promise<RunSetupRefreshResult>;
  hydrateRuntime: (ownership?: PackageManagerOwnership) => Promise<string | undefined>;
  installDevRuntime: (runtime: DevRuntimeBuild, ownership?: PackageManagerOwnership) => Promise<string | undefined>;
  writeUpdateState: typeof writeUpdateState;
}

async function resolveCurrentPackageManagerOwnership(): Promise<PackageManagerOwnership | null> {
  return resolvePackageManagerOwnership({
    currentPackageRoot: getPackageRoot(),
    readInstallStamp: readUserInstallStamp,
  });
}

const defaultUpdateDependencies: UpdateDependencies = {
  askYesNo,
  fetchLatestVersion,
  getCurrentVersion,
  getInstalledVersionAfterUpdate,
  getInstalledRevisionAfterUpdate,
  isWorkingTreeInstall: () => isWorkingTreeInstall(getPackageRoot()),
  readUserInstallStamp,
  resolvePackageManagerOwnership: resolveCurrentPackageManagerOwnership,
  runGlobalUpdate: (installSource, ownership) => runGlobalUpdate(installSource, spawnSync, process.platform, ownership),
  runCodexUpdate: (channel) => runCodexUpdate(channel),
  runDeferredGlobalUpdate: (cwd, ownership) => runDeferredGlobalUpdate(cwd, spawn, process.platform, process.pid, ownership),
  runSetupRefresh,
  hydrateRuntime: (ownership) => hydrateOmxRuntimeNonFatal({
    packageRoot: ownership?.packageRoot,
    env: ownership?.environment,
  }),
  installDevRuntime: (runtime, ownership) => installDevRuntime(runtime, ownership),
  writeUpdateState,
}

function stripLeadingV(version: string): string {
  return version.trim().replace(/^v/i, '');
}

async function writeSuccessfulInstallStamp(
  installedVersion: string,
  packageRoot: string,
  metadata: {
    channel?: UpdateChannel;
    source?: string;
    revision?: string | null;
    devBaseVersion?: string | null;
    packageManager?: PackageManagerOwnership['manager'];
  } = {},
  stampPath?: string,
): Promise<void> {
  await writeUserInstallStamp({
    installed_version: stripLeadingV(installedVersion),
    setup_completed_version: stripLeadingV(installedVersion),
    setup_completed_package_root: packageRoot,
    ...(metadata.channel ? { install_channel: metadata.channel } : {}),
    ...(metadata.source ? { install_source: metadata.source } : {}),
    ...(metadata.revision ? { install_revision: metadata.revision } : {}),
    ...(metadata.devBaseVersion ? { dev_base_version: stripLeadingV(metadata.devBaseVersion) } : {}),
    ...(metadata.packageManager ? { package_manager: metadata.packageManager } : {}),
    updated_at: new Date().toISOString(),
  }, stampPath);
}


function doesSetupStampMatchVersion(
  currentVersion: string,
  stamp: UserInstallStamp | null,
): boolean {
  return stripLeadingV(stamp?.setup_completed_version ?? '') === stripLeadingV(currentVersion);
}

function validAbsolutePath(value: unknown): value is string {
  return typeof value === 'string' && value !== '' && value === value.trim() && isAbsolute(value);
}

export async function needsPluginSetupRefresh(
  cwd: string,
  activeRoot: string | null,
  currentVersion: string,
  stamp: UserInstallStamp | null,
  environment: NodeJS.ProcessEnv = process.env,
): Promise<boolean | null> {
  const selectedCodexHome = environment.CODEX_HOME || join(homedir(), '.codex');
  const preferences = readPersistedSetupPreferencesSync(cwd);
  const args = await resolveSetupRefreshArgs(cwd, selectedCodexHome);
  if (!args.includes('--plugin')) return null;
  if (!validAbsolutePath(activeRoot)) return true;
  const stampRootMatches = validAbsolutePath(stamp?.setup_completed_package_root)
    && sameFilePath(stamp.setup_completed_package_root, activeRoot);
  if (!doesSetupStampMatchVersion(currentVersion, stamp) || !stampRootMatches) return true;
  const scopeIndex = args.indexOf('--scope');
  const scope = scopeIndex >= 0 ? args[scopeIndex + 1] : 'user';
  const setupCodexHome = scope === 'project' ? join(cwd, '.codex') : selectedCodexHome;
  const configPath = join(setupCodexHome, 'config.toml');
  let content: string | null = null;
  try {
    content = await readFile(configPath, 'utf-8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw new Error(`Cannot read setup config ${configPath}: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
    }
  }
  if (inspectLocalOmxMarketplaceRegistration(content, activeRoot).status !== 'matching') return true;
  if (content === null || !hasLocalOmxPluginEnablement(content)) return true;
  const packagedMarketplace = await resolvePackagedOmxMarketplace(activeRoot);
  if (!packagedMarketplace) return true;
  return !(await hasExpectedOmxPluginCache(setupCodexHome, packagedMarketplace, {
    teamMode: preferences?.teamMode,
  }));
}

function resolveUpdateCheckBaseline(
  currentVersion: string | null,
  stamp: UserInstallStamp | null,
): string | null {
  if (!currentVersion) return null;
  const current = stripLeadingV(currentVersion);
  const stampVersion = stripLeadingV(stamp?.setup_completed_version ?? stamp?.installed_version ?? '');
  const devBaseVersion = stripLeadingV(stamp?.dev_base_version ?? '');

  // Launch-time update checks must not synthesize dev_base_version from npm
  // latest alone. A dev baseline is install metadata, so only a matching dev
  // stamp written by a successful dev update can raise the comparison baseline.
  if (
    stamp?.install_channel === 'dev' &&
    stampVersion === current &&
    devBaseVersion &&
    isNewerVersion(current, devBaseVersion)
  ) {
    return devBaseVersion;
  }

  return currentVersion;
}


async function getInstalledVersionAfterUpdate(ownership?: PackageManagerOwnership): Promise<string | null> {
  const globalInstallRoot = ownership?.globalInstallRoot;
  if (!globalInstallRoot) return null;
  try {
    const content = await readFile(join(globalInstallRoot, PACKAGE_NAME, 'package.json'), 'utf-8');
    const pkg = JSON.parse(content) as PackageManifest;
    return typeof pkg.version === 'string' && pkg.version.trim() !== '' ? pkg.version : null;
  } catch {
    return null;
  }
}

async function getInstalledRevisionAfterUpdate(ownership?: PackageManagerOwnership): Promise<string | null> {
  const globalInstallRoot = ownership?.globalInstallRoot;
  if (!globalInstallRoot) return null;
  try {
    const content = await readFile(join(globalInstallRoot, PACKAGE_NAME, 'package.json'), 'utf-8');
    const pkg = JSON.parse(content) as { gitHead?: string };
    const revision = typeof pkg.gitHead === 'string' ? pkg.gitHead.trim() : '';
    return /^[0-9a-f]{7,40}$/i.test(revision) ? revision : null;
  } catch {
    return null;
  }
}

async function resolveCliEntryWithinPackage(packageRoot: string, relativePath: string): Promise<string | null> {
  if (relativePath.trim() === '' || isAbsolute(relativePath)) return null;
  try {
    const cliEntry = await realpath(join(packageRoot, relativePath));
    const relation = relative(packageRoot, cliEntry);
    return relation !== '' && !relation.startsWith('..') && !isAbsolute(relation) ? cliEntry : null;
  } catch {
    return null;
  }
}

export async function resolveInstalledCliEntry(globalInstallRoot: string): Promise<string | null> {
  const packageRoot = join(globalInstallRoot, PACKAGE_NAME);
  let packageRootRealpath: string;
  try {
    packageRootRealpath = await realpath(packageRoot);
  } catch {
    return null;
  }
  try {
    const content = await readFile(join(packageRootRealpath, 'package.json'), 'utf-8');
    const pkg = JSON.parse(content) as PackageManifest;
    const cliRelativePath = typeof pkg.bin === 'string'
      ? pkg.bin
      : pkg.bin && typeof pkg.bin === 'object' ? pkg.bin.omx : undefined;
    return typeof cliRelativePath === 'string'
      ? resolveCliEntryWithinPackage(packageRootRealpath, cliRelativePath)
      : null;
  } catch {
    return resolveCliEntryWithinPackage(packageRootRealpath, join('dist', 'cli', 'omx.js'));
  }
}

function setupRefreshChildEnvironment(
  environment: NodeJS.ProcessEnv,
  guidance: SetupRefreshGuidance,
): NodeJS.ProcessEnv {
  const childEnvironment: NodeJS.ProcessEnv = {
    ...environment,
    [GUIDANCE_SCHEMA_CHANNEL_ENV]: guidance.channel,
  };
  const revision = guidance.channel === 'dev' ? fullCommitRevision(guidance.revision) : null;
  if (revision) {
    childEnvironment[GUIDANCE_SCHEMA_REVISION_ENV] = revision;
  } else {
    delete childEnvironment[GUIDANCE_SCHEMA_REVISION_ENV];
  }
  return childEnvironment;
}

export async function spawnInstalledSetupRefresh(
  cliEntry: string,
  cwd: string,
  spawnProcess: SpawnSyncLike = spawnSync,
  command = process.execPath,
  environment: NodeJS.ProcessEnv = process.env,
  guidance?: SetupRefreshGuidance,
): Promise<RunSetupRefreshResult> {
  const setupCodexHome = environment.CODEX_HOME || join(homedir(), '.codex');
  const setupArgs = await resolveSetupRefreshArgs(cwd, setupCodexHome);
  const result = spawnProcess(command, [cliEntry, ...setupArgs], {
    cwd,
    env: guidance ? setupRefreshChildEnvironment(environment, guidance) : environment,
    stdio: 'inherit',
    windowsHide: true,
  });

  if (result.error) {
    return { ok: false, stderr: result.error.message };
  }

  if (result.status !== 0) {
    return {
      ok: false,
      stderr: `The updated setup refresh exited with status ${result.status}.`,
    };
  }

  return { ok: true, stderr: '' };
}

async function runSetupRefresh(
  cwd: string,
  ownership?: PackageManagerOwnership,
  guidance?: SetupRefreshGuidance,
): Promise<RunSetupRefreshResult> {
  if (!ownership || !ownership.packageRoot) return { ok: false, stderr: 'A frozen package-manager ownership transaction is required for setup refresh.' };
  const cliEntry = await validatePackageManagerOwnership(ownership);
  if (!cliEntry) {
    return { ok: false, stderr: `Frozen manager, package root, or bin ownership validation failed before setup refresh under ${join(ownership.globalInstallRoot, PACKAGE_NAME)}.` };
  }
  return spawnInstalledSetupRefresh(
    cliEntry,
    cwd,
    spawnSync,
    process.execPath,
    ownership.environment,
    guidance,
  );
}

function workingTreeInstallNotice(): string {
  return `[omx] This build runs from a working tree (${getPackageRoot()}), which no package manager owns. Self-update is refused; pull and rebuild the checkout instead.`;
}

/** Stamp the cadence even when the check is skipped so an unowned build is not re-probed every launch. */
async function recordUpdateCheck(dependencies: UpdateDependencies, cwd: string, nowMs: number): Promise<void> {
  try {
    await dependencies.writeUpdateState(cwd, { last_checked_at: new Date(nowMs).toISOString() });
  } catch {
    // Cadence bookkeeping must never block or fail a launch.
  }
}

async function executeUpdate(
  options: {
    cwd: string;
    dependencies: UpdateDependencies;
    prompt: boolean;
    immediate: boolean;
    channel?: UpdateChannel;
    forceInstall?: boolean;
    nowMs?: number;
  },
): Promise<UpdateExecutionResult> {
  const {
    cwd,
    dependencies,
    prompt,
    immediate,
    channel = 'stable',
    forceInstall = false,
    nowMs = Date.now(),
  } = options;
  const channelConfig = resolveUpdateChannelConfig(channel);
  const usesNativeTransaction = immediate
    ? dependencies.runGlobalUpdate === defaultUpdateDependencies.runGlobalUpdate
      || dependencies.runSetupRefresh === defaultUpdateDependencies.runSetupRefresh
    : dependencies.runDeferredGlobalUpdate === defaultUpdateDependencies.runDeferredGlobalUpdate;
  const shouldResolveOwnership = usesNativeTransaction
    || dependencies.resolvePackageManagerOwnership !== defaultUpdateDependencies.resolvePackageManagerOwnership;
  const ownership = shouldResolveOwnership
    ? await dependencies.resolvePackageManagerOwnership()
    : null;
  if (shouldResolveOwnership && !ownership) {
    if (dependencies.isWorkingTreeInstall()) {
      if (immediate) console.log(workingTreeInstallNotice());
      else await recordUpdateCheck(dependencies, cwd, nowMs);
      return { status: 'skipped', currentVersion: null, latestVersion: null };
    }
    console.log(packageManagerOwnershipError());
    return { status: 'failed', currentVersion: null, latestVersion: null };
  }
  const installStampPath = ownership?.environment.CODEX_HOME
    ? omxUserInstallStampPath(ownership.environment.CODEX_HOME)
    : undefined;
  if (ownership?.manager === 'bun' && channel === 'dev') {
    console.log('[omx] Bun dev updates are not yet supported');
    return { status: 'failed', currentVersion: null, latestVersion: null };
  }
  const [current, latest] = await Promise.all([
    dependencies.getCurrentVersion(),
    channel === 'stable' || !forceInstall || channel === 'dev' ? dependencies.fetchLatestVersion() : Promise.resolve(null),
  ]);
  const installStamp = await dependencies.readUserInstallStamp(installStampPath);
  const updateCheckBaseline = !forceInstall
    ? resolveUpdateCheckBaseline(current, installStamp)
    : current;

  try {
    await dependencies.writeUpdateState(cwd, {
      last_checked_at: new Date(nowMs).toISOString(),
      last_seen_latest: latest ?? undefined,
    });
  } catch {
    // Update-check state is advisory only. Do not fail installs or explicit updates
    // just because the current working directory is read-only or unavailable.
  }

  if (!forceInstall && (!updateCheckBaseline || !latest)) {
    if (immediate) {
      console.log('[omx] Unable to determine the latest oh-my-codex version. Try again later.');
    }
    return { status: 'unavailable', currentVersion: current, latestVersion: latest };
  }

  if (!forceInstall && updateCheckBaseline && latest && !isNewerVersion(updateCheckBaseline, latest)) {
    // Same version, nothing to install — but the version-keyed native cache
    // may still be empty (issue #3636: `omx update` on macOS arm64 reinstalled
    // 0.21.3 yet never hydrated omx-runtime, so doctor kept failing). Repair
    // the cache before reporting up-to-date so the check is not a no-op for
    // this failure mode. Passive update checks share the repair.
    await dependencies.hydrateRuntime(ownership ?? undefined);
    if (immediate) {
      console.log(`[omx] oh-my-codex is already up to date (v${updateCheckBaseline}).`);
    }
    return { status: 'up-to-date', currentVersion: current, latestVersion: latest };
  }

  if (prompt) {
    const approved = await dependencies.askYesNo(
      immediate
        ? `[omx] Update available: v${updateCheckBaseline} → v${latest}. Update now? [Y/n] `
        : `[omx] Update available: v${updateCheckBaseline} → v${latest}. Update after this session exits? [Y/n] `,
    );
    if (!approved) {
      return { status: 'declined', currentVersion: current, latestVersion: latest };
    }
  }

  if (!immediate) {
    const deferredResult = await dependencies.runDeferredGlobalUpdate(cwd, ownership ?? undefined);
    if (!deferredResult.ok) {
      console.log(formatDeferredUpdateFailure(deferredResult.stderr, deferredResult.logPath, ownership?.manager));
      return { status: 'failed', currentVersion: current, latestVersion: latest };
    }
    console.log('[omx] Update scheduled after this session exits.');
    if (deferredResult.logPath) {
      console.log(`[omx] Log: ${deferredResult.logPath}`);
    }
    return { status: 'scheduled', currentVersion: current, latestVersion: latest };
  }

  console.log(`[omx] Selected update channel: ${channelConfig.channel}`);
  console.log(`[omx] Install source: ${channelConfig.installSource}`);
  if (channelConfig.channel === 'dev') {
    console.log('[omx] Running: clone dev branch, run prepack, then npm install -g the packed tarball');
  } else {
    console.log(`[omx] Running: ${ownership?.manager === 'bun' ? 'bun add -g' : 'npm install -g'} ${channelConfig.installSource}`);
  }
  const result = dependencies.runGlobalUpdate(channelConfig.installSource, ownership ?? undefined);

  if (!result.ok) {
    console.log(summarizeUpdateFailure(result.stderr, channelConfig.installSource, undefined, ownership?.manager));
    return { status: 'failed', currentVersion: current, latestVersion: latest };
  }

  // Installation already replaced the package with --ignore-scripts. Repair
  // the version-keyed native cache before setup so a setup failure cannot
  // strand the successfully installed package without omx-runtime.
  if (channelConfig.channel === 'dev' && result.runtime) {
    await dependencies.installDevRuntime(result.runtime, ownership ?? undefined);
  } else {
    await dependencies.hydrateRuntime(ownership ?? undefined);
  }

  const installedVersion = await dependencies.getInstalledVersionAfterUpdate(ownership ?? undefined);
  const postInstallStamp = await dependencies.readUserInstallStamp(installStampPath);
  const sameVersionStableReinstall = channelConfig.channel === 'stable'
    && current !== null
    && installedVersion !== null
    && stripLeadingV(current) === stripLeadingV(installedVersion);
  if (sameVersionStableReinstall && installedVersion && postInstallStamp?.install_channel !== 'dev') {
    const refresh = await needsPluginSetupRefresh(cwd, ownership?.packageRoot ?? null, installedVersion, postInstallStamp, ownership?.environment);
    if (refresh === false) {
      await writeUserInstallStamp({
        ...(postInstallStamp ?? { installed_version: stripLeadingV(installedVersion), updated_at: new Date().toISOString() }),
        installed_version: stripLeadingV(installedVersion),
        install_channel: 'stable',
        install_source: channelConfig.installSource,
        ...(ownership?.manager ? { package_manager: ownership.manager } : {}),
        updated_at: new Date().toISOString(),
      }, installStampPath);
      console.log(`[omx] Reinstalled stable package v${stripLeadingV(current)}; setup is current. Restart to use current code.`);
      return { status: 'up-to-date', currentVersion: current, latestVersion: latest };
    }
  }

  const installedRevision = channelConfig.channel === 'dev'
    ? ((await dependencies.getInstalledRevisionAfterUpdate(ownership ?? undefined)) ?? result.revision ?? null)
    : null;
  const guidanceRevision = channelConfig.channel === 'dev'
    ? (fullCommitRevision(installedRevision) ?? fullCommitRevision(result.revision))
    : null;
  const setupRefreshResult = await dependencies.runSetupRefresh(cwd, ownership ?? undefined, {
    channel: channelConfig.channel,
    revision: guidanceRevision,
  });
  if (!setupRefreshResult.ok) {
    console.log(
      `[omx] Update installed, but the setup refresh failed. Run \`omx setup\` with the new install. (${setupRefreshResult.stderr})`,
    );
    return { status: 'failed', currentVersion: current, latestVersion: latest };
  }
  const devBaseVersion = channelConfig.channel === 'dev'
    ? (latest && installedVersion
        ? (isNewerVersion(latest, installedVersion) ? installedVersion : latest)
        : latest)
    : null;
  const stampVersion = channelConfig.channel === 'stable'
    ? (latest ?? installedVersion ?? current)
    : installedVersion;
  if (stampVersion) {
    if (!validAbsolutePath(ownership?.packageRoot)) {
      console.log('[omx] Update completed, but the validated active package root is unavailable; setup provenance was not stamped.');
      return { status: 'failed', currentVersion: current, latestVersion: latest };
    }
    await writeSuccessfulInstallStamp(stampVersion, ownership.packageRoot, {
      channel: channelConfig.channel,
      source: channelConfig.installSource,
      revision: channelConfig.channel === 'dev' ? installedRevision : null,
      devBaseVersion,
      packageManager: ownership?.manager,
    }, installStampPath);
  } else if (channelConfig.channel === 'dev') {
    console.log(
      '[omx] Dev update completed, but the installed package version could not be determined for the setup stamp.',
    );
  }
  const versionSummary = channelConfig.channel === 'stable' && latest
    ? ` to v${latest}`
    : '';
  console.log(
    `[omx] Updated ${channelConfig.channel} channel${versionSummary}. Restart to use new code.`,
  );
  if (channelConfig.channel === 'dev') {
    console.log('[omx] Dev display version may differ from the package/plugin manifest version; start a new Codex session if /skills still shows stale OMX plugin skill metadata.');
  }
  return { status: 'updated', currentVersion: current, latestVersion: latest };
}

export async function runImmediateUpdate(
  cwd = process.cwd(),
  dependencies: Partial<UpdateDependencies> = {},
  options: { channel?: UpdateChannel; codex?: boolean } = {},
): Promise<UpdateExecutionResult> {
  const updateDependencies = { ...defaultUpdateDependencies, ...dependencies };
  const channel = options.channel ?? 'stable';
  const result = await executeUpdate({
    cwd,
    dependencies: updateDependencies,
    prompt: false,
    immediate: true,
    channel,
    forceInstall: true,
  });
  if (!options.codex || result.status === 'failed') return result;
  console.log(`[omx] Running: ${resolveCodexUpdateCommand(channel).manualCommand}`);
  const codexResult = updateDependencies.runCodexUpdate(channel);
  if (!codexResult.ok) {
    console.log(formatCodexUpdateFailure(codexResult, result.status));
    return {
      ...result,
      codex: {
        ok: false,
        manualCommand: codexResult.manualCommand,
        ...(codexResult.reason ? { reason: codexResult.reason } : {}),
      },
    };
  }
  console.log(`[omx] Codex CLI update completed with: ${codexResult.manualCommand}`);
  return {
    ...result,
    codex: { ok: true, manualCommand: codexResult.manualCommand },
  };
}

export async function maybeCheckAndPromptUpdate(
  cwd: string,
  dependencies: Partial<UpdateDependencies> = {},
): Promise<void> {
  const updateDependencies = { ...defaultUpdateDependencies, ...dependencies };
  const autoUpdateMode = resolveAutoUpdateMode();
  if (autoUpdateMode === 'disabled') return;
  if (autoUpdateMode === 'prompt' && (!process.stdin.isTTY || !process.stdout.isTTY)) return;

  const now = Date.now();
  const state = await readUpdateState(cwd);
  if (!shouldCheckForUpdates(now, state)) return;

  await executeUpdate({
    cwd,
    dependencies: updateDependencies,
    prompt: autoUpdateMode === 'prompt',
    immediate: false,
    nowMs: now,
  });
}
