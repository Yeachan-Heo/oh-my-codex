import { before, describe, it, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, type ExecFileOptions } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const tsc = fileURLToPath(new URL('../../../node_modules/typescript/bin/tsc', import.meta.url));
let codeIntel: typeof import('../code-intel-server.js');

before(async () => {
  const previous = process.env.OMX_CODE_INTEL_SERVER_DISABLE_AUTO_START;
  process.env.OMX_CODE_INTEL_SERVER_DISABLE_AUTO_START = '1';
  try {
    codeIntel = await import('../code-intel-server.js');
  } finally {
    if (previous === undefined) delete process.env.OMX_CODE_INTEL_SERVER_DISABLE_AUTO_START;
    else process.env.OMX_CODE_INTEL_SERVER_DISABLE_AUTO_START = previous;
  }
});

async function makeProjectDirectory(t: TestContext, parent = tmpdir()): Promise<string> {
  const directory = await mkdtemp(join(parent, 'omx-code-intel-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

function runInstalledTsc(_command: string, args: string[], options: ExecFileOptions) {
  return execFileAsync(process.execPath, [tsc, ...args.slice(1)], { ...options, encoding: 'utf8' });
}

const REQUIRED_TOOLS = [
  'lsp_diagnostics',
  'lsp_diagnostics_directory',
  'lsp_document_symbols',
  'lsp_workspace_symbols',
  'lsp_hover',
  'lsp_find_references',
  'lsp_servers',
  'ast_grep_search',
  'ast_grep_replace',
] as const;

describe('mcp/code-intel-server module contract', () => {
  it('declares expected MCP tools and diagnostics command shape', async () => {
    const src = await readFile(join(process.cwd(), 'src/mcp/code-intel-server.ts'), 'utf8');

    const toolNames = Array.from(src.matchAll(/name:\s*'([^']+)'/g)).map((m) => m[1]);
    for (const tool of REQUIRED_TOOLS) {
      assert.ok(toolNames.includes(tool), `missing tool declaration: ${tool}`);
    }

    assert.match(src, /const args = \['--noEmit', '--pretty', 'false', '--incremental', 'true', '--tsBuildInfoFile', tsBuildInfoFile\]/);
    assert.match(src, /new Server\(\s*\{ name: 'omx-code-intel', version: '0\.1\.0' \}/);
  });

  it('delegates stdio lifecycle bootstrapping to the shared MCP bootstrap helper', async () => {
    const src = await readFile(join(process.cwd(), 'src/mcp/code-intel-server.ts'), 'utf8');

    assert.match(src, /autoStartStdioMcpServer\('code_intel', server\)/);
    assert.doesNotMatch(src, /new StdioServerTransport\(\)/);
    assert.doesNotMatch(src, /server\.connect\(transport\)\.catch\(console\.error\);/);
  });

  it('applies ast-grep rewrites only when dryRun=false', async () => {
    const src = await readFile(join(process.cwd(), 'src/mcp/code-intel-server.ts'), 'utf8');
    assert.match(src, /export function buildAstGrepRunArgs/);
    assert.match(src, /if \(!options\.dryRun\) \{\s*args\.push\('--update-all'\);/);
    assert.match(src, /args\.push\('--rewrite', options\.replacement\);/);
  });

  it('keeps dry-run/search behavior distinct from apply mode', async () => {
    const src = await readFile(join(process.cwd(), 'src/mcp/code-intel-server.ts'), 'utf8');
    assert.match(src, /if \(options\.replacement\) \{/);
    assert.match(src, /else \{\s*args\.push\('--json'\);/);
  });

  it('skips tsc diagnostics when the project has no tsconfig', async (t) => {
    const projectDir = await makeProjectDirectory(t);
    let called = false;
    const result = await codeIntel.runTscDiagnostics('', projectDir, undefined, async () => {
      called = true;
      throw new Error('tsc runner should not be called without a tsconfig');
    });
    assert.equal(called, false);
    assert.deepEqual(result, { diagnostics: [], command: 'tsc skipped: no tsconfig found' });
  });

  it('redirects incremental build-info writes outside the workspace for tsc diagnostics', async (t) => {
    const projectDir = await makeProjectDirectory(t);
    await writeFile(join(projectDir, 'tsconfig.json'), '{"compilerOptions":{"incremental":true}}\n');
    let observedArgs: string[] = [];
    await codeIntel.runTscDiagnostics('', projectDir, undefined, async (_command, args) => {
      observedArgs = args;
      return { stdout: '', stderr: '' };
    });
    assert.deepEqual(observedArgs.slice(0, 5), ['tsc', '--noEmit', '--pretty', 'false', '--incremental']);
    assert.equal(observedArgs[5], 'true');
    assert.equal(observedArgs[6], '--tsBuildInfoFile');
    assert.ok(observedArgs[7]);
    assert.equal(resolve(observedArgs[7]).startsWith(resolve(projectDir)), false);
    assert.equal(existsSync(observedArgs[7]), false);
  });
});

describe('tsc diagnostics with the installed compiler', () => {
  it('limits single-file diagnostics to the requested path and severity', async (t) => {
    const directory = await makeProjectDirectory(t, process.cwd());
    const a = join(directory, 'a', 'index.ts');
    const b = join(directory, 'b', 'index.ts');
    await mkdir(join(directory, 'a'));
    await mkdir(join(directory, 'b'));
    await symlink(join(directory, 'b'), join(directory, 'alias'), 'junction');
    await writeFile(join(directory, 'tsconfig.json'), JSON.stringify({
      compilerOptions: { types: [], skipLibCheck: true },
      files: ['a/index.ts', 'b/index.ts'],
    }));
    await writeFile(a, 'export const a = 1;');
    await writeFile(b, 'export const b: number = "bad";');

    const upper = join(directory, 'B', 'index.ts');
    const caseInsensitive = existsSync(upper);
    if (!caseInsensitive) {
      await mkdir(join(directory, 'B'));
      await writeFile(upper, 'export const other = 1;');
    }

    // Compile the relative request independently to exercise tsconfig resolution.
    let compilation: ReturnType<typeof runInstalledTsc> | undefined;
    const runOnce = (...args: Parameters<typeof runInstalledTsc>) => compilation ??= runInstalledTsc(...args);
    const error = { file: b, code: 'TS2322', severity: 'error' };
    for (const [file, severity, expected, runDiagnosticsCommand = runOnce] of [
      [relative(process.cwd(), a), undefined, [], runInstalledTsc],
      [a, undefined, []],
      [b, undefined, [error]],
      [b, 'error', [error]],
      [b, 'warning', []],
      [join(directory, 'alias', 'index.ts'), undefined, [error]],
      [upper, undefined, caseInsensitive ? [error] : []],
    ] as const) {
      await t.test(`${file} (${severity ?? 'all'})`, async () => {
        const result = await codeIntel.handleCodeIntelToolCall(
          { params: { name: 'lsp_diagnostics', arguments: { file, severity } } },
          { runDiagnosticsCommand },
        );
        assert.ok(!('isError' in result && result.isError), result.content[0].text);
        const payload = JSON.parse(result.content[0].text);
        assert.equal(payload.diagnosticCount, expected.length);
        assert.deepEqual(payload.diagnostics.map(({ file, code, severity }: typeof error) => ({ file, code, severity })), expected);
      });
    }
  });

  it('keeps TS5083 in single-file results without adding a file location', async (t) => {
    const directory = await makeProjectDirectory(t);
    const file = join(directory, 'index.ts');
    await writeFile(join(directory, 'tsconfig.json'), '{"extends":"./missing-base.json","compilerOptions":{"types":[]}}');
    await writeFile(file, 'export const value = 1;\n');

    const result = await codeIntel.handleCodeIntelToolCall(
      { params: { name: 'lsp_diagnostics', arguments: { file } } },
      { runDiagnosticsCommand: runInstalledTsc },
    );

    assert.ok(!('isError' in result && result.isError), result.content[0].text);
    const payload = JSON.parse(result.content[0].text);
    assert.equal(payload.diagnosticCount, 1);
    const [{ message, ...diagnostic }] = payload.diagnostics;
    assert.deepEqual(diagnostic, { severity: 'error', code: 'TS5083' });
    assert.match(message, /Cannot read file .*missing-base\.json/);
  });

  it('keeps file diagnostics grouped with their source location', async (t) => {
    const directory = await makeProjectDirectory(t);
    const file = join(directory, 'index.ts');
    await writeFile(join(directory, 'tsconfig.json'), '{"compilerOptions":{"types":[]}}');
    await writeFile(file, 'export const value: number = "wrong";\n');

    const result = await codeIntel.handleCodeIntelToolCall(
      { params: { name: 'lsp_diagnostics_directory', arguments: { directory } } },
      { runDiagnosticsCommand: runInstalledTsc },
    );

    assert.ok(!('isError' in result && result.isError), result.content[0].text);
    const payload = JSON.parse(result.content[0].text);
    assert.equal(payload.totalErrors, 1);
    assert.equal(payload.fileCount, 1);
    const [{ message, ...diagnostic }] = payload.diagnosticsByFile['index.ts'];
    assert.deepEqual(diagnostic, { file, line: 1, character: 14, severity: 'error', code: 'TS2322' });
    assert.match(message, /Type 'string' is not assignable to type 'number'/);
  });

  it('returns zero diagnostics for a clean configured project', async (t) => {
    const directory = await makeProjectDirectory(t);
    await writeFile(join(directory, 'tsconfig.json'), '{"compilerOptions":{"types":[]}}');
    await writeFile(join(directory, 'index.ts'), 'export const value: number = 1;\n');

    const result = await codeIntel.runTscDiagnostics('', directory, undefined, runInstalledTsc);

    assert.ok('diagnostics' in result, JSON.stringify(result));
    assert.deepEqual(result.diagnostics, []);
    assert.match(result.command, /^npx tsc /);
  });
});

describe('tsc diagnostics backend failures', () => {
  const failures = [
    {
      name: 'exit 42, even with a diagnostic in stdout',
      script: 'console.log("error TS5083: incomplete output"); console.error("fixture failed"); process.exitCode = 42;',
      expected: /exited with code 42: fixture failed/,
    },
    {
      name: 'exit 1 without TypeScript diagnostics',
      script: 'console.error("fixture could not load tsc"); process.exitCode = 1;',
      expected: /exited with code 1: fixture could not load tsc/,
    },
    {
      name: 'a missing executable',
      missingExecutable: true,
      expected: /could not start .*ENOENT/,
    },
    {
      name: 'a missing executable in single-file diagnostics',
      missingExecutable: true,
      singleFile: true,
      expected: /could not start .*ENOENT/,
    },
    {
      name: 'a timed-out backend',
      script: 'setInterval(() => {}, 1000);',
      limits: { timeout: 200 },
      expected: /timed out/,
    },
    {
      name: 'a backend terminated by a signal',
      script: 'process.kill(process.pid, "SIGTERM");',
      skip: process.platform === 'win32',
      expected: /terminated by SIGTERM/,
    },
    {
      name: 'output above the limit, even with a diagnostic in the retained prefix',
      script: 'process.stdout.write("error TS5083: incomplete output\\n" + "x".repeat(2048));',
      limits: { maxBuffer: 1024 },
      expected: /exceeded its output limit .*stdout maxBuffer/,
    },
  ];

  for (const fixture of failures) {
    it(`returns a tool error for ${fixture.name}`, { skip: fixture.skip }, async (t) => {
      const directory = await makeProjectDirectory(t);
      await writeFile(join(directory, 'tsconfig.json'), '{}');
      const file = join(directory, 'index.ts');
      await writeFile(file, 'export {};\n');
      const params = fixture.singleFile
        ? { name: 'lsp_diagnostics', arguments: { file } }
        : { name: 'lsp_diagnostics_directory', arguments: { directory } };
      const result = await codeIntel.handleCodeIntelToolCall(
        { params },
        {
          runDiagnosticsCommand: (_command, _args, options) => execFileAsync(
            fixture.missingExecutable ? join(directory, 'missing-npx') : process.execPath,
            fixture.script ? ['-e', fixture.script] : [],
            { ...options, ...fixture.limits },
          ),
        },
      );

      assert.ok('isError' in result && result.isError, result.content[0].text);
      assert.match(JSON.parse(result.content[0].text).error, fixture.expected);
    });
  }
});
