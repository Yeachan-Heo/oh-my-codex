import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import TOML from '@iarna/toml';
import { resolveCodexConfigPathForLaunch } from '../cli/codex-home.js';
import { canonicalizeOriginCwd } from '../leader/contract.js';
import { getBaseStateDir } from '../mcp/state-paths.js';

export const REQUIRED_CODEX_GOAL_TOOLS = ['get_goal', 'create_goal', 'update_goal'] as const;

export type CodexGoalToolName = typeof REQUIRED_CODEX_GOAL_TOOLS[number];

export const CODEX_GOAL_TOOL_CATALOG_FILE = 'codex-goal-tool-catalog.json';
export const CODEX_GOAL_TOOL_CATALOG_SCHEMA_VERSION = 1;

export type CodexGoalToolCapabilityStatus = 'available' | 'unavailable' | 'unknown';
export type CodexGoalToolCapabilitySource =
  | 'hook_payload_available_tools'
  | 'codex_config_features_goals'
  | 'persisted_tool_catalog'
  | 'unverified';
export type CodexGoalToolCapabilityReason =
  | 'tool_catalog_missing_tools'
  | 'tool_catalog_unreadable'
  | 'config_goals_feature_disabled'
  | 'config_goals_feature_unset'
  | 'config_unreadable'
  | 'capability_unverified';

export interface CodexGoalToolCapability {
  status: CodexGoalToolCapabilityStatus;
  source: CodexGoalToolCapabilitySource;
  reason?: CodexGoalToolCapabilityReason;
  missingTools: CodexGoalToolName[];
  observedTools?: string[];
  configPath?: string;
}

export interface PersistedCodexGoalToolCatalog {
  schema_version: typeof CODEX_GOAL_TOOL_CATALOG_SCHEMA_VERSION;
  cwd: string;
  session_id?: string;
  observed_at: string;
  source: 'hook_payload_available_tools';
  available_tools: string[];
}

const CANONICAL_GOAL_TOOL_BY_NAME: Readonly<Record<string, CodexGoalToolName>> = {
  get_goal: 'get_goal',
  'functions.get_goal': 'get_goal',
  functionsget_goal: 'get_goal',
  mcp__omx_goal__get_goal: 'get_goal',
  create_goal: 'create_goal',
  'functions.create_goal': 'create_goal',
  functionscreate_goal: 'create_goal',
  mcp__omx_goal__create_goal: 'create_goal',
  update_goal: 'update_goal',
  'functions.update_goal': 'update_goal',
  functionsupdate_goal: 'update_goal',
  mcp__omx_goal__update_goal: 'update_goal',
};

export function canonicalizeCodexGoalToolName(name: string): CodexGoalToolName | null {
  const trimmed = name.trim();
  return CANONICAL_GOAL_TOOL_BY_NAME[trimmed] ?? null;
}

function readToolNameEntry(entry: unknown): string {
  if (typeof entry === 'string') return entry.trim();
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return '';
  const record = entry as Record<string, unknown>;
  const value = record.name ?? record.tool_name ?? record.toolName;
  return typeof value === 'string' ? value.trim() : '';
}

export function readAvailableToolNamesFromPayload(payload: Record<string, unknown> | null | undefined): string[] | null {
  if (!payload) return null;
  const raw = payload.available_tools ?? payload.availableTools ?? payload.tools;
  if (!Array.isArray(raw)) return null;
  return raw
    .map(readToolNameEntry)
    .filter((name) => name.length > 0);
}

export function buildCodexGoalToolCapabilityFromCatalog(
  tools: readonly string[],
  source: CodexGoalToolCapabilitySource = 'hook_payload_available_tools',
): CodexGoalToolCapability {
  const recognized = new Set<CodexGoalToolName>();
  for (const tool of tools) {
    const canonical = canonicalizeCodexGoalToolName(tool);
    if (canonical) recognized.add(canonical);
  }
  const missingTools = REQUIRED_CODEX_GOAL_TOOLS.filter((tool) => !recognized.has(tool));
  return missingTools.length === 0
    ? {
      status: 'available',
      source,
      missingTools,
      observedTools: [...tools],
    }
    : {
      status: 'unavailable',
      source,
      reason: 'tool_catalog_missing_tools',
      missingTools: [...missingTools],
      observedTools: [...tools],
    };
}

export async function persistCodexGoalToolCatalogFromPayload(
  stateDir: string,
  payload: Record<string, unknown> | null | undefined,
  options: { cwd: string; sessionId?: string; now?: Date },
): Promise<boolean> {
  const tools = readAvailableToolNamesFromPayload(payload);
  if (!tools) return false;
  await mkdir(stateDir, { recursive: true });
  const record: PersistedCodexGoalToolCatalog = {
    schema_version: CODEX_GOAL_TOOL_CATALOG_SCHEMA_VERSION,
    cwd: options.cwd,
    ...(options.sessionId ? { session_id: options.sessionId } : {}),
    observed_at: (options.now ?? new Date()).toISOString(),
    source: 'hook_payload_available_tools',
    available_tools: tools,
  };
  await writeFile(join(stateDir, CODEX_GOAL_TOOL_CATALOG_FILE), `${JSON.stringify(record, null, 2)}\n`);
  return true;
}

async function readPersistedCodexGoalToolCatalog(
  cwd: string,
): Promise<{ kind: 'missing' } | { kind: 'invalid' } | { kind: 'ok'; tools: string[] }> {
  const stateDir = getBaseStateDir(cwd);
  const path = join(stateDir, CODEX_GOAL_TOOL_CATALOG_FILE);
  let raw: string;
  try {
    raw = await readFile(path, 'utf-8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { kind: 'missing' };
    return { kind: 'invalid' };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { kind: 'invalid' };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { kind: 'invalid' };
  const record = parsed as Partial<PersistedCodexGoalToolCatalog>;
  if (record.schema_version !== CODEX_GOAL_TOOL_CATALOG_SCHEMA_VERSION) return { kind: 'invalid' };
  if (!Array.isArray(record.available_tools) || !record.available_tools.every((tool) => typeof tool === 'string')) {
    return { kind: 'invalid' };
  }
  if (typeof record.cwd === 'string' && record.cwd.trim()) {
    const recorded = canonicalizeOriginCwd(record.cwd);
    const current = canonicalizeOriginCwd(cwd);
    if (recorded && current && recorded !== current) return { kind: 'missing' };
  }
  return { kind: 'ok', tools: record.available_tools };
}

function codexConfigCandidatePaths(cwd: string): string[] {
  const candidates = [resolve(cwd, '.codex', 'config.toml')];
  try {
    const launchPath = resolve(resolveCodexConfigPathForLaunch(cwd));
    if (!candidates.includes(launchPath)) candidates.push(launchPath);
  } catch {
    // Config path resolution is best-effort; unresolved paths provide no evidence.
  }
  return candidates;
}

type CodexConfigGoalsFeature =
  | { kind: 'enabled'; path: string }
  | { kind: 'disabled'; path: string }
  | { kind: 'unset'; path: string }
  | { kind: 'unreadable'; path: string }
  | { kind: 'missing' };

async function readCodexConfigGoalsFeature(cwd: string): Promise<CodexConfigGoalsFeature> {
  let sawReadableConfig = false;
  let lastReadablePath = '';
  for (const path of codexConfigCandidatePaths(cwd)) {
    let raw: string;
    try {
      raw = await readFile(path, 'utf-8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
      return { kind: 'unreadable', path };
    }
    let parsed: unknown;
    try {
      parsed = TOML.parse(raw);
    } catch {
      return { kind: 'unreadable', path };
    }
    sawReadableConfig = true;
    lastReadablePath = path;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue;
    const features = (parsed as Record<string, unknown>).features;
    if (!features || typeof features !== 'object' || Array.isArray(features)) continue;
    const goals = (features as Record<string, unknown>).goals;
    if (goals === true) return { kind: 'enabled', path };
    if (goals === false) return { kind: 'disabled', path };
  }
  if (sawReadableConfig) return { kind: 'unset', path: lastReadablePath };
  return { kind: 'missing' };
}

export async function resolveCodexGoalToolCapability(cwd: string): Promise<CodexGoalToolCapability> {
  const persisted = await readPersistedCodexGoalToolCatalog(cwd);
  if (persisted.kind === 'ok') {
    return buildCodexGoalToolCapabilityFromCatalog(persisted.tools, 'persisted_tool_catalog');
  }
  if (persisted.kind === 'invalid') {
    return {
      status: 'unknown',
      source: 'persisted_tool_catalog',
      reason: 'tool_catalog_unreadable',
      missingTools: [...REQUIRED_CODEX_GOAL_TOOLS],
    };
  }

  const config = await readCodexConfigGoalsFeature(cwd);
  if (config.kind === 'enabled') {
    return {
      status: 'available',
      source: 'codex_config_features_goals',
      missingTools: [],
      configPath: config.path,
    };
  }
  if (config.kind === 'disabled') {
    return {
      status: 'unavailable',
      source: 'codex_config_features_goals',
      reason: 'config_goals_feature_disabled',
      missingTools: [...REQUIRED_CODEX_GOAL_TOOLS],
      configPath: config.path,
    };
  }
  if (config.kind === 'unset') {
    return {
      status: 'unknown',
      source: 'codex_config_features_goals',
      reason: 'config_goals_feature_unset',
      missingTools: [...REQUIRED_CODEX_GOAL_TOOLS],
      configPath: config.path,
    };
  }
  if (config.kind === 'unreadable') {
    return {
      status: 'unknown',
      source: 'codex_config_features_goals',
      reason: 'config_unreadable',
      missingTools: [...REQUIRED_CODEX_GOAL_TOOLS],
      configPath: config.path,
    };
  }
  return {
    status: 'unknown',
    source: 'unverified',
    reason: 'capability_unverified',
    missingTools: [...REQUIRED_CODEX_GOAL_TOOLS],
  };
}

export function buildCodexGoalToolCapabilityErrorMessage(capability: CodexGoalToolCapability): string {
  const evidence = capability.reason === 'tool_catalog_missing_tools'
    ? ' The active Codex tool catalog does not expose all required native goal tools.'
    : capability.reason === 'tool_catalog_unreadable'
      ? ' The persisted native tool catalog evidence is unreadable and cannot confirm tool availability.'
      : capability.reason === 'config_goals_feature_disabled'
        ? ` Codex config ${capability.configPath ?? 'config.toml'} explicitly disables [features].goals.`
        : capability.reason === 'config_goals_feature_unset'
          ? ` Codex config ${capability.configPath ?? 'config.toml'} does not enable [features].goals.`
          : capability.reason === 'config_unreadable'
            ? ` Codex config ${capability.configPath ?? 'config.toml'} could not be read or parsed, so native goal-tool availability cannot be verified.`
            : ' The active Codex tool surface did not provide native goal-tool catalog or enabled [features].goals evidence.';
  const missing = capability.missingTools.length > 0
    ? ` Missing required native tool(s): ${capability.missingTools.join(', ')}.`
    : '';
  return [
    'Ultragoal requires the native Codex goal tools get_goal, create_goal, and update_goal before it can mark a story in_progress,',
    `but the active Codex surface does not provide them.${evidence}${missing}`,
    'No Ultragoal story was marked in_progress.',
    'Recover by enabling [features].goals = true in Codex config.toml and running from a Codex surface that provides get_goal, create_goal, and update_goal, then rerun `omx ultragoal complete-goals`.',
  ].join(' ');
}
