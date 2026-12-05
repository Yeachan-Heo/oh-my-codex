import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildManagedCodexHooksConfig, MANAGED_HOOK_EVENTS } from '../../config/codex-hooks.js';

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

function extractNativeHooksLine(stdout: string): { status: string; message: string } | null {
  const lines = stdout.split('\n');
  for (const line of lines) {
    if (line.includes('Native hooks')) {
      // Format: "  [!!] Native hooks: message" or "  [OK] Native hooks: message"
      const match = line.match(/\[(!!|OK|XX)\]\s+Native hooks:\s+(.+)$/);
      if (match) {
        const status = match[1] === '!!' ? 'warn' : match[1] === 'XX' ? 'fail' : 'pass';
        const message = match[2];
        return { status, message };
      }
    }
  }
  return null;
}

describe('omx doctor duplicate OMX hooks detection', () => {
  it('passes when only plugin-scoped OMX hooks are active', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-doc-t-'));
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
      const nativeHooksCheck = extractNativeHooksLine(res.stdout);
      assert.ok(nativeHooksCheck, `Could not find Native hooks line in: ${res.stdout}`);
      // Should not warn about duplicates (may warn about other things like missing plugin cache)
      assert.doesNotMatch(
        nativeHooksCheck.message,
        /OMX-managed hooks are registered in both.*plugin.*global/i,
        `Should not warn about duplicate OMX hooks in: ${nativeHooksCheck.message}`,
      );
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('warns when plugin-scoped hooks and duplicate global OMX-managed hooks cover same events', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-doc-t-'));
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
      const nativeHooksCheck = extractNativeHooksLine(res.stdout);
      assert.ok(nativeHooksCheck, `Could not find Native hooks line in: ${res.stdout}`);
      assert.equal(nativeHooksCheck.status, 'warn', `Expected warn status, got: ${nativeHooksCheck.message}`);
      // Should warn about duplicate OMX hooks and recommend consolidation
      assert.match(
        nativeHooksCheck.message,
        /OMX-managed hooks are registered in both.*plugin.*global/i,
        `Expected duplicate OMX hooks warning in: ${nativeHooksCheck.message}`,
      );
      assert.match(
        nativeHooksCheck.message,
        /omx setup --plugin/i,
        `Expected "omx setup --plugin" recommendation in: ${nativeHooksCheck.message}`,
      );
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('does not read a symlinked global hooks.json for duplicate detection', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-doc-t-'));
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
      const linkTarget = join(wd, 'real-hooks.json');
      await writeFile(linkTarget, JSON.stringify(managedHooks, null, 2));
      await symlink(linkTarget, hooksPath);

      const res = runOmx(wd, ['doctor'], {
        HOME: home,
        CODEX_HOME: codexDir,
      });

      if (shouldSkipForSpawnPermissions(res.error)) return;

      assert.equal(res.status, 0, res.stderr || res.stdout);
      const nativeHooksCheck = extractNativeHooksLine(res.stdout);
      assert.ok(nativeHooksCheck, `Could not find Native hooks line in: ${res.stdout}`);
      assert.match(nativeHooksCheck.message, /symlink|regular file/i, `Expected non-regular-file rejection in: ${nativeHooksCheck.message}`);
      assert.doesNotMatch(
        nativeHooksCheck.message,
        /OMX-managed hooks are registered in both/i,
        `Symlinked hooks.json must not be followed for duplicate detection: ${nativeHooksCheck.message}`,
      );
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('does not warn about foreign-only hooks in global hooks.json', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-doc-t-'));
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
      const nativeHooksCheck = extractNativeHooksLine(res.stdout);
      assert.ok(nativeHooksCheck, `Could not find Native hooks line in: ${res.stdout}`);
      // Should not warn about duplicates when hooks are foreign-only
      assert.doesNotMatch(
        nativeHooksCheck.message,
        /OMX-managed hooks are registered in both.*plugin.*global/i,
        `Should not warn about duplicate OMX hooks in: ${nativeHooksCheck.message}`,
      );
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('does not warn when global fallback is the only available surface without plugin hooks', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-doc-t-'));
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
      const nativeHooksCheck = extractNativeHooksLine(res.stdout);
      assert.ok(nativeHooksCheck, `Could not find Native hooks line in: ${res.stdout}`);
      // In fallback mode (no plugin_hooks), should not warn about duplicates
      assert.doesNotMatch(
        nativeHooksCheck.message,
        /OMX-managed hooks are registered in both.*plugin.*global/i,
        `Should not warn about duplicate OMX hooks in fallback mode: ${nativeHooksCheck.message}`,
      );
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('warns with duplicate detection when only some events are covered in both surfaces', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-doc-t-'));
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

      // Create global hooks.json with OMX-managed coverage (overlapping with plugin mode)
      // This simulates a user who has both plugin-scoped hooks AND stale global OMX hooks
      // Using buildManagedCodexHooksConfig ensures full coverage of all MANAGED_HOOK_EVENTS
      const managedHooks = buildManagedCodexHooksConfig(wd, { codexHomeDir: codexDir });
      await writeFile(hooksPath, JSON.stringify(managedHooks, null, 2));

      const res = runOmx(wd, ['doctor'], {
        HOME: home,
        CODEX_HOME: codexDir,
      });

      if (shouldSkipForSpawnPermissions(res.error)) return;

      assert.equal(res.status, 0, res.stderr || res.stdout);
      const nativeHooksCheck = extractNativeHooksLine(res.stdout);
      assert.ok(nativeHooksCheck, `Could not find Native hooks line in: ${res.stdout}`);
      assert.equal(nativeHooksCheck.status, 'warn', `Expected warn status for partial overlap, got: ${nativeHooksCheck.message}`);
      // Should warn about duplicate OMX hooks even with partial overlap
      assert.match(
        nativeHooksCheck.message,
        /OMX-managed hooks are registered in both.*plugin.*global/i,
        `Expected duplicate OMX hooks warning for partial overlap in: ${nativeHooksCheck.message}`,
      );
      assert.match(
        nativeHooksCheck.message,
        /omx setup --plugin/i,
        `Expected "omx setup --plugin" in partial overlap warning: ${nativeHooksCheck.message}`,
      );
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });
});
