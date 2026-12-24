import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import fs, { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { writeSessionStart } from '../../hooks/session.js';
import { agentsInit } from '../agents-init.js';

function runOmx(
  cwd: string,
  argv: string[],
): { status: number | null; stdout: string; stderr: string; error?: string } {
  const testDir = dirname(fileURLToPath(import.meta.url));
  const repoRoot = join(testDir, '..', '..', '..');
  const omxBin = join(repoRoot, 'dist', 'cli', 'omx.js');
  const result = spawnSync(process.execPath, [omxBin, ...argv], {
    cwd,
    encoding: 'utf-8',
    env: { ...process.env },
  });
  return {
    status: result.status,
    stdout: result.stdout || '',
    stderr: result.stderr || '',
    error: result.error?.message,
  };
}

function shouldSkipForSpawnPermissions(err?: string): boolean {
  return typeof err === 'string' && /(EPERM|EACCES)/i.test(err);
}

async function withCwd<T>(cwd: string, fn: () => Promise<T>): Promise<T> {
  const previous = process.cwd();
  process.chdir(cwd);
  try {
    return await fn();
  } finally {
    process.chdir(previous);
  }
}

async function writeActiveSessionFixture(cwd: string): Promise<void> {
  await writeSessionStart(cwd, 'sess-test');
}

describe('omx agents-init', () => {
  it('preserves inline USER:OMX:POLICY blocks across agents-init refreshes', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-agents-init-'));
    try {
      await mkdir(join(wd, 'src'), { recursive: true });
      await writeFile(join(wd, 'package.json'), '{"name":"fixture"}\n');
      const initial = runOmx(wd, ['agents-init']);
      assert.equal(initial.status, 0, initial.stderr);
      const policy = '<!-- USER:OMX:POLICY:START -->\nPRIVATE_POLICY_RULE\n<!-- USER:OMX:POLICY:END -->';
      const manualStart = '<!-- OMX:AGENTS-INIT:MANUAL:START -->';
      const files = [join(wd, 'AGENTS.md'), join(wd, 'src', 'AGENTS.md')];
      for (const file of files) {
        const current = await readFile(file, 'utf8');
        const next = current
          .replace('## Local Notes', '## Local Notes\n- Keep this manual note.')
          .replace(manualStart, `${policy}\n\n${manualStart}`);
        assert.notEqual(next, current);
        await writeFile(file, next);
      }
      await writeFile(join(wd, 'src', 'new-file.ts'), 'export const value = 1;\n');

      const refreshed = runOmx(wd, ['agents-init']);
      assert.equal(refreshed.status, 0, refreshed.stderr);
      assert.doesNotMatch(refreshed.stdout + refreshed.stderr, /PRIVATE_POLICY_RULE/);
      for (const file of files) {
        const text = await readFile(file, 'utf8');
        assert.equal(text.split('PRIVATE_POLICY_RULE').length - 1, 1);
        assert.ok(text.includes(policy));
        assert.ok(text.includes('- Keep this manual note.'));
      }
      assert.match(await readFile(join(wd, 'src', 'AGENTS.md'), 'utf8'), /new-file\.ts/);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('skips malformed USER:OMX:POLICY boundaries even on forced refresh', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-agents-init-'));
    try {
      await mkdir(join(wd, 'src'), { recursive: true });
      await writeFile(join(wd, 'package.json'), '{"name":"fixture"}\n');
      const initial = runOmx(wd, ['agents-init']);
      assert.equal(initial.status, 0, initial.stderr);
      const manualStart = '<!-- OMX:AGENTS-INIT:MANUAL:START -->';
      const fixtures = [
        [join(wd, 'AGENTS.md'), '<!-- USER:OMX:POLICY:START -->\nPRIVATE_ROOT_POLICY\n'],
        [join(wd, 'src', 'AGENTS.md'), '<!-- USER:OMX:POLICY:END -->\n'],
      ];
      for (const [file, malformed] of fixtures) {
        const current = await readFile(file, 'utf8');
        await writeFile(file, current.replace(manualStart, `${malformed}\n${manualStart}`));
      }
      for (const flags of [[], ['--force', '--dry-run'], ['--force']]) {
        const result = runOmx(wd, ['agents-init', ...flags]);
        assert.equal(result.status, 0, result.stderr);
        assert.doesNotMatch(result.stdout + result.stderr, /PRIVATE_ROOT_POLICY/);
        assert.match(result.stdout, /skipped \.\/AGENTS\.md \(Malformed USER:OMX:POLICY/);
        assert.match(result.stdout, /skipped src\/AGENTS\.md \(Malformed USER:OMX:POLICY/);
        for (const [file, malformed] of fixtures) {
          assert.ok((await readFile(file, 'utf8')).includes(malformed));
        }
        assert.equal(existsSync(join(wd, '.omx', 'backups', 'agents-init')), false);
      }
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('preserves guidance before a managed header or between duplicate headers', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-agents-init-'));
    try {
      const marker = '<!-- OMX:AGENTS-INIT:MANAGED -->';
      const scaffold = `${marker}\r\n# Layout\r\n<!-- OMX:AGENTS-INIT:MANUAL:START -->\r\nNotes\r\n<!-- OMX:AGENTS-INIT:MANUAL:END -->\r\n`;
      const fixtures = [
        ['.', `private rule\r\n${scaffold}`],
        ['child', `${marker}\r\nprivate rule\r\n${scaffold}`],
      ];
      for (const [dir, text] of fixtures) {
        await mkdir(join(wd, dir), { recursive: true });
        await writeFile(join(wd, dir, 'AGENTS.md'), text);
      }
      for (const flags of [[], ['--force', '--dry-run'], ['--force']]) {
        const result = runOmx(wd, ['agents-init', ...flags]);
        assert.equal(result.status, 0, result.stderr);
        assert.doesNotMatch(result.stdout + result.stderr, /private rule/);
        for (const [dir, text] of fixtures) {
          assert.equal(await readFile(join(wd, dir, 'AGENTS.md'), 'utf8'), text);
          assert.ok(result.stdout.includes(`skipped ${dir}/AGENTS.md (restore one MANAGED`), result.stdout);
        }
        assert.equal(existsSync(join(wd, '.omx', 'backups', 'agents-init')), false);
      }
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('preserves malformed manual blocks even on forced adoption', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-agents-init-'));
    try {
      const marker = '<!-- OMX:AGENTS-INIT:MANAGED -->';
      const start = '<!-- OMX:AGENTS-INIT:MANUAL:START -->';
      const end = '<!-- OMX:AGENTS-INIT:MANUAL:END -->';
      const fixtures = [
        ['.', start],
        ['orphan', end],
        ['reversed', end + start],
        ['nested', start + start + end],
        ['duplicate', start + end + start + end],
        ['missing', ''],
      ];
      for (const [dir, markers] of fixtures) {
        await mkdir(join(wd, dir), { recursive: true });
        await writeFile(join(wd, dir, 'AGENTS.md'), `${marker}\r\nprivate rule\r\n${markers}`);
      }
      for (const flags of [[], ['--force', '--dry-run'], ['--force']]) {
        const result = runOmx(wd, ['agents-init', ...flags]);
        assert.equal(result.status, 0, result.stderr);
        assert.doesNotMatch(result.stdout + result.stderr, /private rule/);
        for (const [dir, markers] of fixtures) {
          assert.equal(await readFile(join(wd, dir, 'AGENTS.md'), 'utf8'), `${marker}\r\nprivate rule\r\n${markers}`);
          assert.ok(result.stdout.includes(`skipped ${dir}/AGENTS.md (restore one`), result.stdout);
        }
        assert.equal(existsSync(join(wd, '.omx', 'backups', 'agents-init')), false);
      }
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('skips a concurrently created root file and continues to children', async (t) => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-agents-init-'));
    try {
      await withCwd(wd, async () => {
        const path = join(process.cwd(), 'AGENTS.md');
        await mkdir('child');
        const original = fs.writeFile;
        t.mock.method(fs, 'writeFile', async (...args: unknown[]) => {
          if (args[0] === path) await original(path, 'Concurrent note');
          return Reflect.apply(original, fs, args);
        });
        syncBuiltinESMExports();
        await agentsInit({ force: true });
        assert.equal(await readFile(path, 'utf8'), 'Concurrent note');
        assert.ok(existsSync(join('child', 'AGENTS.md')));
      });
    } finally {
      t.mock.restoreAll();
      syncBuiltinESMExports();
      await rm(wd, { recursive: true, force: true });
    }
  });

  for (const timing of ['before', 'after']) {
    it(`skips root deletion ${timing} backup copy and continues to children`, async (t) => {
      const wd = await mkdtemp(join(tmpdir(), 'omx-agents-init-'));
      try {
        await withCwd(wd, async () => {
          const path = join(process.cwd(), 'AGENTS.md');
          await mkdir('child');
          await writeFile(path, 'Existing notes');
          const original = fs.copyFile;
          t.mock.method(fs, 'copyFile', async (...args: unknown[]) => {
            if (args[0] === path && timing === 'before') await rm(path);
            await Reflect.apply(original, fs, args);
            if (args[0] === path && timing === 'after') await rm(path);
          });
          syncBuiltinESMExports();
          await agentsInit({ force: true });
          assert.equal(existsSync(path), false);
          assert.ok(existsSync(join('child', 'AGENTS.md')));
        });
      } finally {
        t.mock.restoreAll();
        syncBuiltinESMExports();
        await rm(wd, { recursive: true, force: true });
      }
    });
  }

  for (const phase of ['render', 'backup']) {
    it(`preserves a manual edit made during ${phase} even with --force`, async (t) => {
      const wd = await mkdtemp(join(tmpdir(), 'omx-agents-init-'));
      try {
        await withCwd(wd, async () => {
          const path = join(process.cwd(), 'AGENTS.md');
          const initial = '<!-- OMX:AGENTS-INIT:MANAGED -->\n# Old scaffold\n<!-- OMX:AGENTS-INIT:MANUAL:START -->\nOld note\n<!-- OMX:AGENTS-INIT:MANUAL:END -->\n';
          const edited = initial.replace('Old note', 'New note');
          await writeFile(path, initial);
          let injected = false;
          const method = phase === 'render' ? 'readFile' : 'copyFile';
          const original = fs[method];
          t.mock.method(fs, method, async (...args: unknown[]) => {
            const result = await Reflect.apply(original, fs, args);
            if (!injected && args[0] === path) {
              injected = true;
              await writeFile(path, edited);
            }
            return result;
          });
          syncBuiltinESMExports();
          await agentsInit({ force: true });
          assert.ok(injected);
          assert.equal(await readFile(path, 'utf8'), edited);
        });
      } finally {
        t.mock.restoreAll();
        syncBuiltinESMExports();
        await rm(wd, { recursive: true, force: true });
      }
    });
  }

  it('creates a managed root AGENTS.md plus direct-child AGENTS.md files while skipping ignored directories', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-agents-init-'));
    try {
      await mkdir(join(wd, 'src'), { recursive: true });
      await mkdir(join(wd, 'docs'), { recursive: true });
      await mkdir(join(wd, 'node_modules', 'dep'), { recursive: true });
      await mkdir(join(wd, 'dist'), { recursive: true });
      await writeFile(join(wd, 'src', 'index.ts'), 'export const value = 1;\n');
      await writeFile(join(wd, 'docs', 'guide.md'), '# guide\n');
      await writeFile(join(wd, 'package.json'), '{"name":"fixture"}\n');

      await withCwd(wd, async () => {
        await agentsInit();
      });

      const rootAgents = await readFile(join(wd, 'AGENTS.md'), 'utf-8');
      const srcAgents = await readFile(join(wd, 'src', 'AGENTS.md'), 'utf-8');
      const docsAgents = await readFile(join(wd, 'docs', 'AGENTS.md'), 'utf-8');

      assert.match(rootAgents, /OMX:AGENTS-INIT:MANAGED/);
      assert.ok(!rootAgents.includes('OMX:OPTION:'));
      assert.ok(rootAgents.includes('### Team protocol'));
      assert.match(rootAgents, /<!-- AUTONOMY DIRECTIVE — DO NOT REMOVE -->/);
      assert.match(rootAgents, /<!-- END AUTONOMY DIRECTIVE -->\n\n# oh-my-codex - Intelligent Multi-Agent Orchestration/);
      assert.match(rootAgents, /# oh-my-codex - Intelligent Multi-Agent Orchestration/);
      assert.match(rootAgents, /\.\/\.codex/);
      assert.match(srcAgents, /<!-- Parent: ..\/AGENTS\.md -->/);
      assert.match(srcAgents, /`index\.ts`/);
      assert.match(docsAgents, /`guide\.md`/);
      assert.equal(existsSync(join(wd, 'node_modules', 'AGENTS.md')), false);
      assert.equal(existsSync(join(wd, 'dist', 'AGENTS.md')), false);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('omits Team-only guidance from the project root when persisted setup disables Team', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-agents-init-'));
    try {
      await mkdir(join(wd, '.omx'), { recursive: true });
      await writeFile(
        join(wd, '.omx', 'setup-scope.json'),
        JSON.stringify({ scope: 'project', installMode: 'legacy', teamMode: 'disabled' }) + '\n',
      );

      await withCwd(wd, async () => {
        await agentsInit();
      });

      const rootAgents = await readFile(join(wd, 'AGENTS.md'), 'utf-8');
      assert.doesNotMatch(rootAgents, /\$team|### Team protocol|Reserve `worker`/);
      assert.ok(!rootAgents.includes('OMX:OPTION:'));
      assert.ok(rootAgents.includes('USE CODEX NATIVE SUBAGENTS ONLY UNDER THE SINGLE DELEGATION STATEMENT'));
      assert.ok(rootAgents.includes('Outside active `swarm` mode, use `executor`'));
      assert.ok(rootAgents.includes('<!-- OMX:AGENTS-INIT:MANUAL:START -->'));
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('renders plugin-mode discovery from persisted setup preferences', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-agents-init-'));
    try {
      await mkdir(join(wd, '.omx'), { recursive: true });
      await writeFile(
        join(wd, '.omx', 'setup-scope.json'),
        JSON.stringify({ scope: 'project', installMode: 'plugin', teamMode: 'enabled' }) + '\n',
      );

      await withCwd(wd, async () => {
        await agentsInit();
      });

      const rootAgents = await readFile(join(wd, 'AGENTS.md'), 'utf-8');
      assert.ok(rootAgents.includes('Registered Codex plugin marketplace surfaces'));
      assert.ok(rootAgents.includes('`./.codex/skills` for project scope, or `~/.codex/skills`'));
      assert.ok(rootAgents.includes('### Team protocol'));
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  for (const [label, body] of [
    ['indented CRLF notes', '\r\n\r\n    npm test  \r\n\r\n'],
    ['intentionally blank notes', '\n\n'],
  ]) {
    it(`preserves ${label} byte-for-byte across agents-init refreshes`, async () => {
      const wd = await mkdtemp(join(tmpdir(), 'omx-agents-init-'));
      try {
        await withCwd(wd, async () => {
          await mkdir('src');
          const options = { targetPath: 'src' };
          await agentsInit(options);
          const path = join('src', 'AGENTS.md');
          const initial = await readFile(path, 'utf8');
          const start = '<!-- OMX:AGENTS-INIT:MANUAL:START -->';
          const manual = `${start}${body}<!-- OMX:AGENTS-INIT:MANUAL:END -->\n`;
          await writeFile(path, initial.slice(0, initial.indexOf(start)) + manual);
          await writeFile(join('src', 'added.ts'), '');
          await agentsInit(options);
          const refreshed = await readFile(path, 'utf8');
          assert.ok(refreshed.includes('`added.ts`'));
          assert.equal(refreshed.slice(refreshed.indexOf(start)), manual);
          await agentsInit(options);
          assert.equal(await readFile(path, 'utf8'), refreshed);
        });
      } finally {
        await rm(wd, { recursive: true, force: true });
      }
    });
  }

  it('skips appended guidance after MANUAL:END even on forced refresh', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-agents-init-'));
    try {
      await mkdir(join(wd, 'src'));
      await withCwd(wd, () => agentsInit());
      const paths = [join(wd, 'AGENTS.md'), join(wd, 'src', 'AGENTS.md')];
      const edited = await Promise.all(paths.map(async path => {
        const text = await readFile(path, 'utf8') + '\r\nPrivate appended rule\r\n';
        await writeFile(path, text);
        return text;
      }));
      for (const flags of [[], ['--dry-run', '--force'], ['--force']]) {
        const result = runOmx(wd, ['agents-init', ...flags]);
        assert.equal(result.status, 0, result.stderr);
        for (const [index, path] of paths.entries()) {
          assert.equal(await readFile(path, 'utf8'), edited[index]);
        }
        assert.match(result.stdout, /skipped \.\/AGENTS\.md .*move local notes/);
        assert.match(result.stdout, /skipped src\/AGENTS\.md .*move local notes/);
        assert.doesNotMatch(result.stdout + result.stderr, /Private appended rule/);
        assert.equal(existsSync(join(wd, '.omx', 'backups')), false);
      }
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('still refreshes a whitespace-only sibling when another file has appended guidance', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-agents-init-'));
    try {
      await withCwd(wd, async () => {
        await mkdir('alpha');
        await mkdir('beta');
        await agentsInit();
        const protectedPath = join('alpha', 'AGENTS.md');
        const refreshPath = join('beta', 'AGENTS.md');
        const edited = await readFile(protectedPath, 'utf8') + 'Keep this rule';
        await writeFile(protectedPath, edited);
        await writeFile(refreshPath, '\r\n \t\r\n', { flag: 'a' });
        await writeFile(join('beta', 'added.ts'), '');

        await agentsInit({ force: true });

        assert.equal(await readFile(protectedPath, 'utf8'), edited);
        assert.ok((await readFile(refreshPath, 'utf8')).includes('`added.ts`'));
      });
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('refreshes managed subtree files while preserving the manual notes block', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-agents-init-'));
    try {
      await mkdir(join(wd, 'src', 'lib'), { recursive: true });
      await writeFile(join(wd, 'src', 'index.ts'), 'export const index = true;\n');

      await withCwd(wd, async () => {
        await agentsInit({ targetPath: 'src' });
      });

      const agentsPath = join(wd, 'src', 'AGENTS.md');
      const initial = await readFile(agentsPath, 'utf-8');
      const customized = initial.replace(
        '- Add subtree-specific constraints, ownership notes, and test commands here.',
        '- Preserve this custom manual note.',
      );
      await writeFile(agentsPath, customized);
      await writeFile(join(wd, 'src', 'new-file.ts'), 'export const newer = true;\n');

      await withCwd(wd, async () => {
        await agentsInit({ targetPath: 'src' });
      });

      const refreshed = await readFile(agentsPath, 'utf-8');
      assert.match(refreshed, /Preserve this custom manual note\./);
      assert.match(refreshed, /`new-file\.ts`/);
      assert.equal(existsSync(join(wd, 'src', 'lib', 'AGENTS.md')), true);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('skips unmanaged AGENTS.md files by default but can adopt them with --force and a backup', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-agents-init-'));
    const original = '# custom root guidance\n';
    try {
      await mkdir(join(wd, 'src'), { recursive: true });
      await writeFile(join(wd, 'AGENTS.md'), original);
      await writeFile(join(wd, 'src', 'index.ts'), 'export const x = 1;\n');

      await withCwd(wd, async () => {
        await agentsInit();
      });
      assert.equal(await readFile(join(wd, 'AGENTS.md'), 'utf-8'), original);
      assert.equal(existsSync(join(wd, 'src', 'AGENTS.md')), true);

      await withCwd(wd, async () => {
        await agentsInit({ force: true });
      });

      const adopted = await readFile(join(wd, 'AGENTS.md'), 'utf-8');
      assert.match(adopted, /OMX:AGENTS-INIT:MANAGED/);
      const backupRoot = join(wd, '.omx', 'backups', 'agents-init');
      assert.equal(existsSync(backupRoot), true);
      const timestamps = await readdir(backupRoot);
      assert.equal(timestamps.length > 0, true);
      const backupContent = await readFile(join(backupRoot, timestamps[0], 'AGENTS.md'), 'utf-8');
      assert.equal(backupContent, original);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('protects project-root AGENTS.md during an active OMX session', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-agents-init-'));
    try {
      await mkdir(join(wd, '.omx', 'state'), { recursive: true });
      await mkdir(join(wd, 'src'), { recursive: true });
      await writeFile(join(wd, 'AGENTS.md'), '# unmanaged\n');
      await writeFile(join(wd, 'src', 'index.ts'), 'export const x = 1;\n');
      await writeActiveSessionFixture(wd);

      await withCwd(wd, async () => {
        await agentsInit({ force: true });
      });

      assert.equal(await readFile(join(wd, 'AGENTS.md'), 'utf-8'), '# unmanaged\n');
      assert.equal(existsSync(join(wd, 'src', 'AGENTS.md')), true);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('exposes help for agents-init and the deepinit alias', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-agents-init-'));
    try {
      const helpRes = runOmx(wd, ['agents-init', '--help']);
      if (shouldSkipForSpawnPermissions(helpRes.error)) return;
      assert.equal(helpRes.status, 0, helpRes.stderr || helpRes.stdout);
      assert.match(helpRes.stdout, /Usage: omx agents-init/);

      const aliasRes = runOmx(wd, ['deepinit', '--help']);
      if (shouldSkipForSpawnPermissions(aliasRes.error)) return;
      assert.equal(aliasRes.status, 0, aliasRes.stderr || aliasRes.stdout);
      assert.match(aliasRes.stdout, /Usage: omx agents-init/);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });
});
