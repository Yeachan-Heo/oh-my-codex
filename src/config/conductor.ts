import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { codexHome } from '../utils/paths.js';

export interface ConductorConfig {
  enabled: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Conductor is strict by default; only an explicit boolean false opts out. */
export function readConductorConfig(codexHomeOverride?: string): ConductorConfig {
  const configPath = join(codexHomeOverride || codexHome(), '.omx-config.json');
  if (!existsSync(configPath)) return { enabled: true };

  try {
    const parsed: unknown = JSON.parse(readFileSync(configPath, 'utf-8'));
    if (!isRecord(parsed) || !isRecord(parsed.conductor)) return { enabled: true };
    return { enabled: parsed.conductor.enabled !== false };
  } catch {
    return { enabled: true };
  }
}
