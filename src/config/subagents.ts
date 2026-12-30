import { existsSync, readFileSync } from 'node:fs';
import { parse as parseToml } from '@iarna/toml';
import { codexConfigPath } from '../utils/paths.js';

const DEFAULT_SAVED_SUBAGENT_DISPLAY_LIMIT = 12;

export interface SavedSubagentDisplayLimit {
  limit: number;
  warning?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function nonNegativeInteger(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
    ? value
    : undefined;
}

/**
 * Returns the configured number of spawned subagents that can fit in a
 * compact SessionStart reopen list. V2's feature-level limit takes precedence
 * and includes root.
 */
export function getSavedSubagentDisplayLimit(configPath = codexConfigPath()): SavedSubagentDisplayLimit {
  if (!existsSync(configPath)) return { limit: DEFAULT_SAVED_SUBAGENT_DISPLAY_LIMIT };

  try {
    const config = parseToml(readFileSync(configPath, 'utf8')) as unknown;
    if (!isRecord(config)) {
      return {
        limit: DEFAULT_SAVED_SUBAGENT_DISPLAY_LIMIT,
        warning: 'Codex config could not be parsed; using the saved-subagent display fallback.',
      };
    }

    const features = isRecord(config.features) ? config.features : undefined;
    const multiAgentV2 = isRecord(features?.multi_agent_v2)
      ? features.multi_agent_v2
      : undefined;
    const totalThreads = nonNegativeInteger(multiAgentV2?.max_concurrent_threads_per_session);
    if (totalThreads !== undefined) return { limit: Math.max(0, totalThreads - 1) };

    const agents = isRecord(config.agents) ? config.agents : undefined;
    const agentsLimit = nonNegativeInteger(
      agents?.max_concurrent_threads_per_session ?? agents?.max_threads,
    );
    if (agentsLimit !== undefined) return { limit: agentsLimit };
  } catch {
    return {
      limit: DEFAULT_SAVED_SUBAGENT_DISPLAY_LIMIT,
      warning: 'Codex config could not be read or parsed; using the saved-subagent display fallback.',
    };
  }

  return { limit: DEFAULT_SAVED_SUBAGENT_DISPLAY_LIMIT };
}
