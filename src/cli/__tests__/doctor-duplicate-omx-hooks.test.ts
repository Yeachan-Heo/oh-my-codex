import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildManagedCodexHooksConfig } from '../../config/codex-hooks.js';

function runOmx(
  cwd: string,
  argv: string[],
  envOverrides: Record<string, string> = {},
): { status: number | null; stdout: string; stderr: string; error?: string } {
  const testDir = dirname(fileURLToPath(import.meta.url));
  const repoRoot = join(testDir, '..', '..', '..');
  const omxBin = join(repoRoot, 'dist', 'cli', 'omx.js');
  const r = spawnSync(process.execPath, [omxBin, ...argv], {
    cwd,
    encoding: 'utf-8',
    env: { ...process.env, ...envOverrides },
  });
  return { status: r.status, stdout: r.stdout || '', stderr: r.stderr || '', error: r.error?.message };
}

function shouldSkipForSpawnPermissions(err?: string): boolean {
  return typeof err === 'string' && /(EPERM|EACCES)/i.test(err);
}

describe('omx doctor duplicate OMX hooks detection', () => {
  it('passes when only plugin-scoped OMX hooks are active', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-doctor-plugin-only-'));
    try {
      const home = join(wd, 'home');
      const codexDir = join(home, '.codex');
      const configPath = join(codexDir, 'config.toml');
      await mkdir(codexDir, { recursive: true });

      // Create a valid plugin-mode config with plugin_hooks enabled
      await writeFile(
        configPath,
        `
omx_enabled = true

[features]
plugin_hooks = true
goals = true
`.trimStart(),
      );

      // No global hooks.json - only plugin hooks
      const res = runOmx(wd, ['doctor'], {
        HOME: home,
        CODEX_HOME: codexDir,
      });

      if (shouldSkipForSpawnPermissions(res.error)) return;

      assert.equal(res.status, 0, res.stderr || res.stdout);
      // Should not warn about duplicates when only plugin hooks exist
      assert.doesNotMatch(res.stdout, /duplicate.*OMX.*hooks/i);
      assert.doesNotMatch(res.stdout, /omx setup --plugin/i);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('warns when plugin-scoped hooks and duplicate global OMX-managed hooks cover same events', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-doctor-duplicate-hooks-'));
    try {
      const home = join(wd, 'home');
      const codexDir = join(home, '.codex');
      const configPath = join(codexDir, 'config.toml');
      const hooksPath = join(codexDir, 'hooks.json');
      const omxStateDir = join(wd, '.omx');
      const preferencesPath = join(omxStateDir, 'state', 'setup-preferences.json');
      await mkdir(codexDir, { recursive: true });
      await mkdir(join(omxStateDir, 'state'), { recursive: true });

      // Create plugin-mode config with marketplace pointing to OMX package root
      const testDir = dirname(fileURLToPath(import.meta.url));
      const repoRoot = join(testDir, '..', '..', '..');
      await writeFile(
        configPath,
        `
omx_enabled = true

[marketplaces."oh-my-codex-local"]
source_type = "local"
source = "${repoRoot}"

[plugins."oh-my-codex@oh-my-codex-local"]
enabled = true

[features]
goals = true
`.trimStart(),
      );

      // Set persisted preferences to plugin mode
      await writeFile(
        preferencesPath,
        JSON.stringify({ scope: 'user', installMode: 'plugin' }, null, 2),
      );

      // Create global hooks.json with OMX-managed coverage (stale from earlier setup)
      const managedHooks = buildManagedCodexHooksConfig(wd, { codexHomeDir: codexDir });
      await writeFile(hooksPath, JSON.stringify(managedHooks, null, 2));

      const res = runOmx(wd, ['doctor'], {
        HOME: home,
        CODEX_HOME: codexDir,
      });

      if (shouldSkipForSpawnPermissions(res.error)) return;

      assert.equal(res.status, 0, res.stderr || res.stdout);
      // Should warn about duplicate OMX hooks
      assert.match(
        res.stdout,
        /OMX-managed.*both.*plugin|duplicate.*OMX.*hooks/i,
        `Expected warning about duplicate hooks in: ${res.stdout}`,
      );
      // Should recommend omx setup --plugin
      assert.match(
        res.stdout,
        /omx setup --plugin/i,
        `Expected "omx setup --plugin" recommendation in: ${res.stdout}`,
      );
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('does not warn about foreign-only hooks in global hooks.json', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-doctor-foreign-hooks-'));
    try {
      const home = join(wd, 'home');
      const codexDir = join(home, '.codex');
      const configPath = join(codexDir, 'config.toml');
      const hooksPath = join(codexDir, 'hooks.json');
      await mkdir(codexDir, { recursive: true });

      // Create plugin-mode config
      await writeFile(
        configPath,
        `
omx_enabled = true

[features]
plugin_hooks = true
goals = true
`.trimStart(),
      );

      // Create global hooks.json with ONLY foreign (non-OMX) hooks
      const foreignHooks = {
        hooks: {
          SessionStart: [
            {
              hooks: [
                {
                  type: 'command',
                  command: 'echo "user hook"',
                },
              ],
            },
          ],
        },
      };
      await writeFile(hooksPath, JSON.stringify(foreignHooks, null, 2));

      const res = runOmx(wd, ['doctor'], {
        HOME: home,
        CODEX_HOME: codexDir,
      });

      if (shouldSkipForSpawnPermissions(res.error)) return;

      assert.equal(res.status, 0, res.stderr || res.stdout);
      // Should NOT warn about duplicates when hooks are foreign-only
      assert.doesNotMatch(
        res.stdout,
        /duplicate.*OMX.*hook|OMX.*hook.*covered.*both/i,
        `Should not warn about foreign-only hooks in: ${res.stdout}`,
      );
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('does not warn when global fallback is the only available surface without plugin hooks', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-doctor-global-fallback-'));
    try {
      const home = join(wd, 'home');
      const codexDir = join(home, '.codex');
      const configPath = join(codexDir, 'config.toml');
      const hooksPath = join(codexDir, 'hooks.json');
      await mkdir(codexDir, { recursive: true });

      // Create legacy config WITHOUT plugin_hooks (fallback mode)
      await writeFile(
        configPath,
        `
omx_enabled = true

[features]
hooks = true
`.trimStart(),
      );

      // Create global hooks.json with OMX-managed coverage
      const managedHooks = buildManagedCodexHooksConfig(wd, { codexHomeDir: codexDir });
      await writeFile(hooksPath, JSON.stringify(managedHooks, null, 2));

      const res = runOmx(wd, ['doctor'], {
        HOME: home,
        CODEX_HOME: codexDir,
      });

      if (shouldSkipForSpawnPermissions(res.error)) return;

      assert.equal(res.status, 0, res.stderr || res.stdout);
      // Should NOT warn about duplicates when plugin hooks aren't available (fallback mode)
      assert.doesNotMatch(
        res.stdout,
        /duplicate.*OMX.*hook|OMX.*hook.*covered.*both/i,
        `Should not warn about fallback hooks in: ${res.stdout}`,
      );
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('warns with duplicate detection when only some events are covered in both surfaces', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-doctor-partial-duplicate-'));
    try {
      const home = join(wd, 'home');
      const codexDir = join(home, '.codex');
      const configPath = join(codexDir, 'config.toml');
      const hooksPath = join(codexDir, 'hooks.json');
      await mkdir(codexDir, { recursive: true });

      // Create plugin-mode config
      await writeFile(
        configPath,
        `
omx_enabled = true

[features]
plugin_hooks = true
goals = true
`.trimStart(),
      );

      // Create global hooks.json with partial OMX-managed coverage (e.g., only SessionStart)
      const partialHooks = {
        hooks: {
          SessionStart: [
            {
              hooks: [
                {
                  type: 'command',
                  command: 'node /repo/dist/scripts/codex-native-hook.js',
                },
              ],
            },
          ],
        },
      };
      await writeFile(hooksPath, JSON.stringify(partialHooks, null, 2));

      const res = runOmx(wd, ['doctor'], {
        HOME: home,
        CODEX_HOME: codexDir,
      });

      if (shouldSkipForSpawnPermissions(res.error)) return;

      assert.equal(res.status, 0, res.stderr || res.stdout);
      // Should warn about duplicate even if only partial overlap
      assert.match(
        res.stdout,
        /duplicate|OMX.*hooks.*registered.*both|SessionStart/i,
        `Expected warning about partial duplicate coverage in: ${res.stdout}`,
      );
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });
});
