import { accessSync, constants, lstatSync, unlinkSync } from 'fs';
import { readFile } from 'fs/promises';
import { withCrossProcessFileLock } from '../../../subagents/tracker.js';
import type { HookPluginSdk } from '../types.js';
import { hookPluginDataPath, hookPluginTmuxStatePath } from './paths.js';

type PluginData = Record<string, unknown>;

const stateDecoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

async function readData(dataPath: string): Promise<PluginData> {
  let contents: Buffer;
  try {
    contents = await readFile(dataPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw error;
  }

  let data: unknown;
  try {
    data = JSON.parse(stateDecoder.decode(contents));
  } catch {
    throw new Error(`Invalid JSON in hook plugin state file ${dataPath}`);
  }
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error(`Expected a JSON object in hook plugin state file ${dataPath}`);
  }
  return data as PluginData;
}

function unlinkIfExists(path: string): void {
  try {
    unlinkSync(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

function assertWritable(dataPath: string): void {
  // Atomic replacement would overwrite a link and bypass the file's write permissions.
  try {
    if (lstatSync(dataPath).isSymbolicLink()) {
      throw new Error(`Cannot replace a symbolic link at hook plugin state file ${dataPath}`);
    }
    accessSync(dataPath, constants.W_OK);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

function mutateData(
  dataPath: string,
  mutate: (data: PluginData) => PluginData | null | undefined,
): Promise<void> {
  return withCrossProcessFileLock(dataPath, async (lock) => {
    const next = mutate(await readData(dataPath));
    if (next === undefined) return;
    if (next === null) {
      lock.assertOwnership();
      unlinkIfExists(dataPath);
    } else {
      assertWritable(dataPath);
      lock.publish(JSON.stringify(next, null, 2));
    }
  });
}

export function normalizeHookPluginStateKey(key: string): string {
  const trimmed = key.trim();
  if (!trimmed) throw new Error('state key is required');
  if (trimmed.includes('..') || trimmed.startsWith('/')) {
    throw new Error('invalid state key');
  }
  return trimmed;
}

export function createHookPluginStateApi(
  cwd: string,
  pluginName: string,
): HookPluginSdk['state'] {
  const dataPath = hookPluginDataPath(cwd, pluginName);

  return {
    read: async <T = unknown>(key: string, fallback?: T): Promise<T | undefined> => {
      const safeKey = normalizeHookPluginStateKey(key);
      const data = await readData(dataPath);
      if (!(safeKey in data)) return fallback;
      return data[safeKey] as T;
    },
    write: async (key: string, value: unknown): Promise<void> => {
      const safeKey = normalizeHookPluginStateKey(key);
      await mutateData(dataPath, (data) => {
        data[safeKey] = value;
        return data;
      });
    },
    delete: async (key: string): Promise<void> => {
      const safeKey = normalizeHookPluginStateKey(key);
      await mutateData(dataPath, (data) => {
        if (!(safeKey in data)) return;
        delete data[safeKey];
        return data;
      });
    },
    all: async <T extends Record<string, unknown> = Record<string, unknown>>(): Promise<T> => {
      const data = await readData(dataPath);
      return data as T;
    },
  };
}

export async function clearHookPluginStateFiles(cwd: string, pluginName: string): Promise<void> {
  const dataPath = hookPluginDataPath(cwd, pluginName);
  const tmuxPath = hookPluginTmuxStatePath(cwd, pluginName);
  await mutateData(dataPath, () => null);
  unlinkIfExists(tmuxPath);
}
