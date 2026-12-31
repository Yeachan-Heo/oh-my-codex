import { existsSync, realpathSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import TOML from '@iarna/toml';
import { resolveCodexConfigPathForLaunch } from '../cli/codex-home.js';

export type CodexGoalToolCapabilityStatus = 'unavailable' | 'unknown';
export type CodexGoalToolCapabilityReason =
  | 'config_goals_feature_disabled'
  | 'capability_unverified';

export interface CodexGoalToolCapability {
  status: CodexGoalToolCapabilityStatus;
  reason?: CodexGoalToolCapabilityReason;
  configPath?: string;
}

interface ParsedCodexConfig {
  kind: 'ok' | 'missing' | 'unreadable';
  path: string;
  goals?: boolean;
  projects?: Record<string, unknown>;
}

interface TrustDecision {
  trustLevel?: string;
  key: string;
}

function canonicalPath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}

async function readCodexConfig(path: string): Promise<ParsedCodexConfig> {
  let raw: string;
  try {
    raw = await readFile(path, 'utf-8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return { kind: 'missing', path };
    }
    return { kind: 'unreadable', path };
  }
  let parsed: unknown;
  try {
    parsed = TOML.parse(raw);
  } catch {
    return { kind: 'unreadable', path };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { kind: 'unreadable', path };
  }
  const record = parsed as Record<string, unknown>;
  const features = record.features;
  if (features !== undefined && (typeof features !== 'object' || features === null || Array.isArray(features))) {
    return { kind: 'unreadable', path };
  }
  const goalsTable = features as Record<string, unknown> | undefined;
  const goals = goalsTable?.goals;
  if (goals !== undefined && typeof goals !== 'boolean') {
    return { kind: 'unreadable', path };
  }
  const projects = record.projects && typeof record.projects === 'object' && !Array.isArray(record.projects)
    ? record.projects as Record<string, unknown>
    : undefined;
  return {
    kind: 'ok',
    path,
    ...(goals !== undefined ? { goals } : {}),
    ...(projects ? { projects } : {}),
  };
}

function projectRootFor(cwd: string): string {
  let current = resolve(cwd);
  const start = current;
  while (true) {
    if (existsSync(join(current, '.git'))) return current;
    const parent = dirname(current);
    if (parent === current) return start;
    current = parent;
  }
}

function projectLayerDirs(cwd: string): string[] {
  const root = projectRootFor(cwd);
  const dirs: string[] = [];
  let current = resolve(cwd);
  while (true) {
    dirs.push(current);
    if (current === root) break;
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  dirs.reverse();
  return dirs;
}

function trustForPath(projects: Record<string, unknown> | undefined, path: string): TrustDecision | undefined {
  if (!projects) return undefined;
  for (const key of [...new Set([canonicalPath(path), resolve(path)])]) {
    const entry = projects[key];
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const trustLevel = (entry as Record<string, unknown>).trust_level;
    if (trustLevel === 'trusted' || trustLevel === 'untrusted') {
      return { trustLevel, key };
    }
  }
  return undefined;
}

function trustForProjectLayer(
  projects: Record<string, unknown> | undefined,
  dir: string,
  projectRoot: string,
): TrustDecision {
  const dirTrust = trustForPath(projects, dir);
  if (dirTrust) return dirTrust;
  const rootTrust = trustForPath(projects, projectRoot);
  if (rootTrust) return rootTrust;
  return { key: canonicalPath(projectRoot) };
}

/**
 * Resolves Codex's effective `[features].goals` setting from the same config
 * layers Codex loads: user config first, then trusted project layers from the
 * project root down to cwd. Missing or unparsable config returns unknown.
 */
export async function resolveCodexGoalToolCapability(cwd: string): Promise<CodexGoalToolCapability> {
  const userConfigPath = resolve(resolveCodexConfigPathForLaunch(cwd));
  const codexHome = canonicalPath(dirname(userConfigPath));
  const userConfig = await readCodexConfig(userConfigPath);
  if (userConfig.kind === 'unreadable') {
    return {
      status: 'unknown',
      reason: 'capability_unverified',
      configPath: userConfig.path,
    };
  }

  let effectiveGoals = userConfig.goals;
  let goalsConfigPath = effectiveGoals === undefined ? undefined : userConfig.path;
  const projects = userConfig.projects;
  const root = projectRootFor(cwd);

  for (const dir of projectLayerDirs(cwd)) {
    const dotCodex = join(dir, '.codex');
    if (canonicalPath(dotCodex) === codexHome) continue;
    const configPath = join(dotCodex, 'config.toml');
    if (!existsSync(configPath)) continue;
    const trust = trustForProjectLayer(projects, dir, root);
    if (trust.trustLevel !== 'trusted') continue;
    const layer = await readCodexConfig(configPath);
    if (layer.kind === 'unreadable') {
      return {
        status: 'unknown',
        reason: 'capability_unverified',
        configPath: layer.path,
      };
    }
    if (layer.kind === 'ok' && layer.goals !== undefined) {
      effectiveGoals = layer.goals;
      goalsConfigPath = layer.path;
    }
  }

  if (effectiveGoals === false) {
    return {
      status: 'unavailable',
      reason: 'config_goals_feature_disabled',
      ...(goalsConfigPath ? { configPath: goalsConfigPath } : {}),
    };
  }
  return {
    status: 'unknown',
    reason: 'capability_unverified',
    ...(effectiveGoals !== undefined && goalsConfigPath ? { configPath: goalsConfigPath } : {}),
  };
}

export function buildCodexGoalToolCapabilityErrorMessage(capability: CodexGoalToolCapability): string {
  const configPath = capability.configPath ?? 'the active Codex config.toml';
  const evidence = capability.reason === 'config_goals_feature_disabled'
    ? ` Codex config ${configPath} effectively disables [features].goals.`
    : '';
  return [
    'Ultragoal requires the native Codex goal tools get_goal, create_goal, and update_goal before it can mark a story in_progress,',
    `but the Codex config does not provide them.${evidence}`,
    'No Ultragoal story was marked in_progress.',
    `Recover by setting [features].goals = true in ${configPath}, refreshing the chat with \`/goal\` or starting a new session, then rerun \`omx ultragoal complete-goals\`.`,
    'If this session enabled goals at launch and all three tools are callable, rerun with `--goal-tools-confirmed`.',
  ].join(' ');
}
