import { existsSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { getPackageRoot } from './package.js';
import { omxUserInstallStampPath } from './paths.js';

interface PackageVersionMetadata {
  version?: string;
}

interface InstallVersionMetadata {
  installed_version?: string;
  setup_completed_version?: string;
  install_channel?: string;
  install_revision?: string;
  dev_base_version?: string;
}

function stripLeadingV(version: string): string {
  return version.trim().replace(/^v/i, '');
}

function normalizeRevision(value: string | null | undefined): string | null {
  const normalized = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return /^[0-9a-f]{7,40}$/i.test(normalized) ? normalized : null;
}

function fullRevision(value: string | null | undefined): string | null {
  const normalized = normalizeRevision(value);
  return normalized && normalized.length === 40 ? normalized : null;
}

function shortRevision(value: string | null | undefined): string | null {
  const normalized = typeof value === 'string' ? value.trim() : '';
  if (!/^[0-9a-f]{7,40}$/i.test(normalized)) return null;
  return normalized.slice(0, 12);
}

function readJsonFile(path: string): Record<string, unknown> | null {
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, 'utf-8')) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export function readPackageVersion(packageRoot = getPackageRoot()): string | null {
  const pkg = readJsonFile(join(packageRoot, 'package.json')) as PackageVersionMetadata | null;
  return typeof pkg?.version === 'string' && pkg.version.trim() !== ''
    ? stripLeadingV(pkg.version)
    : null;
}

const GUIDANCE_SCHEMA_REPOSITORY_BASE = 'https://github.com/Yeachan-Heo/oh-my-codex/blob';
const GUIDANCE_SCHEMA_DOCUMENT_PATH = 'docs/guidance-schema.md';
export const GUIDANCE_SCHEMA_CHANNEL_ENV = 'OMX_GUIDANCE_SCHEMA_CHANNEL';
export const GUIDANCE_SCHEMA_REVISION_ENV = 'OMX_GUIDANCE_SCHEMA_REVISION';

interface GuidanceSchemaReferenceOptions {
  packageRoot?: string;
  stampPath?: string;
  env?: NodeJS.ProcessEnv;
}

function readInstallVersionMetadata(stampPath = omxUserInstallStampPath()): InstallVersionMetadata | null {
  return readJsonFile(stampPath) as InstallVersionMetadata | null;
}

function readCurrentDevInstallBaseVersion(stamp: InstallVersionMetadata | null): string {
  return typeof stamp?.setup_completed_version === 'string'
    ? stripLeadingV(stamp.setup_completed_version)
    : typeof stamp?.installed_version === 'string'
      ? stripLeadingV(stamp.installed_version)
      : '';
}

function readGitRevision(packageRoot: string): string | null {
  try {
    return shortRevision(execFileSync('git', ['rev-parse', '--short=12', 'HEAD'], {
      cwd: packageRoot,
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 3000,
    }));
  } catch {
    return null;
  }
}

function readGitFullRevision(packageRoot: string): string | null {
  try {
    return fullRevision(execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: packageRoot,
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 3000,
    }));
  } catch {
    return null;
  }
}

function readPackageGitHead(packageRoot: string): string | null {
  const pkg = readJsonFile(join(packageRoot, 'package.json')) as { gitHead?: unknown } | null;
  return typeof pkg?.gitHead === 'string' ? fullRevision(pkg.gitHead) : null;
}

function resolveCurrentDevInstallFullRevision(
  packageRoot: string,
  version: string,
  options: { stampPath?: string; env?: NodeJS.ProcessEnv },
): string | null {
  const stamp = readInstallVersionMetadata(options.stampPath);
  if (stamp?.install_channel !== 'dev' || readCurrentDevInstallBaseVersion(stamp) !== version) return null;

  const revision = normalizeRevision(stamp.install_revision);
  if (!revision) return null;
  if (revision.length === 40) return revision;

  const env = options.env ?? process.env;
  const candidates = [
    fullRevision(env.OMX_VERSION_REVISION),
    fullRevision(env.OMX_GIT_REVISION),
    readGitFullRevision(packageRoot),
    readPackageGitHead(packageRoot),
  ];
  for (const candidate of candidates) {
    if (candidate && candidate.startsWith(revision)) return candidate;
  }
  return null;
}

export function resolveGuidanceSchemaReference(
  options: GuidanceSchemaReferenceOptions = {},
): string {
  const packageRoot = options.packageRoot ?? getPackageRoot();
  const version = readPackageVersion(packageRoot);
  if (!version) {
    throw new Error(`Unable to resolve installed OMX version for guidance schema reference from ${packageRoot}`);
  }
  const env = options.env ?? process.env;
  const overrideChannel = env[GUIDANCE_SCHEMA_CHANNEL_ENV]?.trim().toLowerCase();
  const resolvedRevision = overrideChannel === 'stable'
    ? null
    : overrideChannel === 'dev'
      ? fullRevision(env[GUIDANCE_SCHEMA_REVISION_ENV])
      : resolveCurrentDevInstallFullRevision(packageRoot, version, options);
  const reference = resolvedRevision ?? `v${version}`;
  return `${GUIDANCE_SCHEMA_REPOSITORY_BASE}/${reference}/${GUIDANCE_SCHEMA_DOCUMENT_PATH}`;
}

export function resolveOmxDisplayVersionSync(options: {
  packageRoot?: string;
  stampPath?: string;
  env?: NodeJS.ProcessEnv;
} = {}): string | null {
  const packageRoot = options.packageRoot ?? getPackageRoot();
  const version = readPackageVersion(packageRoot);
  if (!version) return null;

  const env = options.env ?? process.env;
  const explicitRevision = shortRevision(env.OMX_VERSION_REVISION)
    ?? shortRevision(env.OMX_GIT_REVISION);
  const stamp = readInstallVersionMetadata(options.stampPath);
  const stampVersion = readCurrentDevInstallBaseVersion(stamp);
  const devBaseVersion = typeof stamp?.dev_base_version === 'string'
    ? stripLeadingV(stamp.dev_base_version)
    : '';
  const isCurrentDevInstall = stamp?.install_channel === 'dev'
    && stampVersion === version;
  if (isCurrentDevInstall) {
    const displayVersion = devBaseVersion || version;
    const revision = shortRevision(stamp.install_revision) ?? explicitRevision ?? readGitRevision(packageRoot);
    return revision ? `v${displayVersion}-dev-${revision}` : `v${displayVersion}-dev`;
  }

  return `v${version}`;
}
