import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { getSavedSubagentDisplayLimit } from '../subagents.js';

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function configPath(content: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'omx-subagent-config-'));
  tempDirs.push(dir);
  const path = join(dir, 'config.toml');
  writeFileSync(path, content);
  return path;
}

describe('getSavedSubagentDisplayLimit', () => {
  it('uses the spawned-agent limit from the agents table', () => {
    assert.deepEqual(getSavedSubagentDisplayLimit(configPath('[agents]\nmax_threads = 8\n')), { limit: 8 });
    assert.equal(
      getSavedSubagentDisplayLimit(configPath('[agents]\nmax_concurrent_threads_per_session = 9\n')).limit,
      9,
    );
  });

  it('prefers the V2 total-thread limit and excludes the root thread', () => {
    const path = configPath([
      '[agents]',
      'max_threads = 8',
      '',
      '[features.multi_agent_v2]',
      'max_concurrent_threads_per_session = 5',
      '',
    ].join('\n'));

    assert.equal(getSavedSubagentDisplayLimit(path).limit, 4);
  });

  it('preserves zero spawned-agent capacity', () => {
    assert.equal(getSavedSubagentDisplayLimit(configPath('[agents]\nmax_threads = 0\n')).limit, 0);
    assert.equal(
      getSavedSubagentDisplayLimit(configPath('[features.multi_agent_v2]\nmax_concurrent_threads_per_session = 1\n')).limit,
      0,
    );
  });

  it('falls back to the compact default when the setting is absent or invalid', () => {
    assert.deepEqual(getSavedSubagentDisplayLimit(join(tmpdir(), 'omx-config-does-not-exist.toml')), { limit: 12 });
    assert.deepEqual(getSavedSubagentDisplayLimit(configPath('not valid toml = [')), {
      limit: 12,
      warning: 'Codex config could not be read or parsed; using the saved-subagent display fallback.',
    });
  });
});
