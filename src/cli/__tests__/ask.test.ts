import { describe, it, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parse as parseToml } from '@iarna/toml';
import { parseAskArgs } from '../ask.js';
import { throngViaMiseUnsupportedMessage } from '../../scripts/throng-via-mise.js';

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

function runProviderAdvisorScript(
  cwd: string,
  argv: string[],
  envOverrides: Record<string, string> = {},
  nodeArgs: string[] = [],
): { status: number | null; stdout: string; stderr: string; error?: string } {
  const testDir = dirname(fileURLToPath(import.meta.url));
  const repoRoot = join(testDir, '..', '..', '..');
  const scriptPath = join(repoRoot, 'dist', 'scripts', 'run-provider-advisor.js');
  const r = spawnSync(process.execPath, [...nodeArgs, scriptPath, ...argv], {
    cwd,
    encoding: 'utf-8',
    env: { ...process.env, ...envOverrides },
  });
  return { status: r.status, stdout: r.stdout || '', stderr: r.stderr || '', error: r.error?.message };
}

async function writePlatformPreload(root: string, platform: string, arch: string): Promise<string> {
  const preloadPath = join(root, 'platform-override.cjs');
  // Simulate the platform only in the advisor process. The omx CLI loads native
  // bindings for the real host, and NODE_OPTIONS reaches every Node child.
  await writeFile(preloadPath, [
    "if (require('node:path').basename(process.argv[1] ?? '') === 'run-provider-advisor.js') {",
    `  Object.defineProperty(process, 'platform', { value: ${JSON.stringify(platform)} });`,
    `  Object.defineProperty(process, 'arch', { value: ${JSON.stringify(arch)} });`,
    '}',
    '',
  ].join('\n'));
  return preloadPath;
}

function nodeOptionsForPreload(preloadPath: string): string {
  return `--require ${JSON.stringify(preloadPath.replaceAll('\\', '/'))}`;
}


function normalizeDarwinTmpPath(value: string): string {
  return process.platform === 'darwin' ? value.replaceAll('/private/var/', '/var/') : value;
}

function shouldSkipForSpawnPermissions(err?: string): boolean {
  return typeof err === 'string' && /(EPERM|EACCES)/i.test(err);
}

async function createAskRoleFixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'omx-ask-role-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const home = join(root, 'home');
  const project = join(root, 'project');
  const bin = join(root, 'bin');
  await Promise.all([home, project, bin].map((dir) => mkdir(dir)));
  await writeFile(join(bin, 'codex'), [
    '#!/usr/bin/env node',
    'if (process.argv[2] === "--version") console.log("codex-cli 0.999.0");',
    'if (process.argv[2] === "features") console.log("hooks stable true\\nplugin_hooks experimental true\\ngoals experimental true");',
    '',
  ].join('\n'), { mode: 0o755 });
  await writeFile(join(bin, 'claude'), [
    '#!/usr/bin/env node',
    'if (process.argv[2] === "--version") process.exit(0);',
    'require("node:fs").writeFileSync(process.env.OMX_ASK_TEST_CAPTURE, JSON.stringify({',
    '  args: process.argv.slice(2), task: process.env.OMX_ASK_ORIGINAL_TASK,',
    '}));',
    '',
  ].join('\n'), { mode: 0o755 });
  const env = {
    HOME: home,
    USERPROFILE: home,
    CODEX_HOME: '',
    PATH: [bin, process.env.PATH].filter(Boolean).join(delimiter),
    OMX_NATIVE_AUTO_FETCH: '0',
    OMX_ASK_ADVISOR_SCRIPT: '',
    OMX_ASK_TEST_CAPTURE: join(root, 'provider.json'),
  };
  return { root, home, project, env };
}

async function assertAskRole(
  cwd: string,
  env: Record<string, string>,
  role: string,
  instructions: string,
): Promise<void> {
  const task = 'Summarize the findings.\nPreserve this line break.';
  const res = runOmx(cwd, ['ask', 'claude', `--agent-prompt=${role}`, '--prompt', task], env);
  assert.equal(res.status, 0, res.stderr || res.stdout);
  assert.deepEqual(JSON.parse(await readFile(env.OMX_ASK_TEST_CAPTURE, 'utf8')), {
    args: ['-p', '--', instructions + '\n\n' + task],
    task,
  });
}

describe('parseAskArgs', () => {
  it('parses positional prompt form', () => {
    assert.deepEqual(parseAskArgs(['claude', 'review', 'this']), {
      provider: 'claude',
      prompt: 'review this',
    });
  });

  it('parses -p prompt form', () => {
    assert.deepEqual(parseAskArgs(['gemini', '-p', 'brainstorm', 'ideas']), {
      provider: 'gemini',
      prompt: 'brainstorm ideas',
    });
  });

  it('parses --print prompt form', () => {
    assert.deepEqual(parseAskArgs(['claude', '--print', 'review', 'this']), {
      provider: 'claude',
      prompt: 'review this',
    });
  });

  it('parses --prompt prompt form', () => {
    assert.deepEqual(parseAskArgs(['gemini', '--prompt', 'brainstorm', 'ideas']), {
      provider: 'gemini',
      prompt: 'brainstorm ideas',
    });
  });

  it('parses --agent-prompt with positional task text', () => {
    assert.deepEqual(parseAskArgs(['claude', '--agent-prompt', 'executor', 'review', 'this']), {
      provider: 'claude',
      prompt: 'review this',
      agentPromptRole: 'executor',
    });
  });

  it('parses --agent-prompt=<role> with --prompt task text', () => {
    assert.deepEqual(parseAskArgs(['gemini', '--agent-prompt=planner', '--prompt', 'brainstorm', 'ideas']), {
      provider: 'gemini',
      prompt: 'brainstorm ideas',
      agentPromptRole: 'planner',
    });
  });

  it('throws for invalid provider', () => {
    assert.throws(() => parseAskArgs(['openai', 'hello']), /Invalid provider/);
  });

  it('throws when prompt is missing', () => {
    assert.throws(() => parseAskArgs(['claude']), /Missing prompt text/);
  });

  it('throws when --agent-prompt role is missing', () => {
    assert.throws(() => parseAskArgs(['claude', '--agent-prompt', '--prompt', 'hello']), /Missing role after --agent-prompt/);
    assert.throws(() => parseAskArgs(['claude', '--agent-prompt= ', 'hello']), /Missing role after --agent-prompt=/);
  });

  it('parses Throng --model selector without leaking it into the prompt', () => {
    assert.deepEqual(parseAskArgs(['throng', '--model', 'codex/example-model@high', '--prompt', 'Review this design']), {
      provider: 'throng',
      prompt: 'Review this design',
      model: 'codex/example-model@high',
    });
    assert.deepEqual(parseAskArgs(['throng', '--model=codex/example-model@high', '-p', 'Review --model literal']), {
      provider: 'throng',
      prompt: 'Review --model literal',
      model: 'codex/example-model@high',
    });
    assert.deepEqual(parseAskArgs(['throng', '--via-mise', '--model', 'codex/example-model@high', 'task']), {
      provider: 'throng',
      prompt: 'task',
      model: 'codex/example-model@high',
      viaMise: true,
    });
    assert.deepEqual(parseAskArgs(['throng', '--model', 'codex/example-model@high', '--agent-prompt', 'planner', 'task']), {
      provider: 'throng',
      prompt: 'task',
      model: 'codex/example-model@high',
      agentPromptRole: 'planner',
    });
    assert.deepEqual(parseAskArgs(['throng', '-p', '--model', 'codex/literal']), {
      provider: 'throng',
      prompt: '--model codex/literal',
    });
    assert.deepEqual(parseAskArgs(['throng', 'explain', '--model', 'codex/literal']), {
      provider: 'throng',
      prompt: 'explain --model codex/literal',
    });
    assert.deepEqual(parseAskArgs(['claude', '--model', 'codex/literal']), {
      provider: 'claude',
      prompt: '--model codex/literal',
    });
    assert.throws(() => parseAskArgs(['throng', '--model', '--prompt', 'task']), /Missing model selector after --model/);
    assert.throws(() => parseAskArgs(['throng', '--model=', 'task']), /Missing model selector after --model=/);
  });
});

describe('Throng via-mise platform support', () => {
  it('supports Linux x64/arm64 and Windows x64', () => {
    for (const [platform, arch] of [
      ['linux', 'x64'],
      ['linux', 'arm64'],
      ['win32', 'x64'],
    ] as const) {
      assert.equal(throngViaMiseUnsupportedMessage(platform, arch), null);
    }
  });

  it('reports macOS and names other unsupported platform/arch pairs', () => {
    const macMessage = '[ask-throng] --via-mise has no Throng 0.6.8 build for macOS. Install Throng on PATH and omit --via-mise.';
    assert.equal(throngViaMiseUnsupportedMessage('darwin', 'arm64'), macMessage);
    assert.equal(throngViaMiseUnsupportedMessage('darwin', 'x64'), macMessage);
    assert.equal(
      throngViaMiseUnsupportedMessage('win32', 'arm64'),
      '[ask-throng] --via-mise has no Throng 0.6.8 build for win32/arm64. Install Throng on PATH and omit --via-mise.',
    );
    assert.equal(
      throngViaMiseUnsupportedMessage('freebsd', 'x64'),
      '[ask-throng] --via-mise has no Throng 0.6.8 build for freebsd/x64. Install Throng on PATH and omit --via-mise.',
    );
  });
});

describe('omx ask', () => {
  it('only opts in to mise before the Throng prompt', () => {
    assert.deepEqual(parseAskArgs(['throng', '--via-mise', 'plan']), {
      provider: 'throng', prompt: 'plan', viaMise: true,
    });
    assert.deepEqual(parseAskArgs(['throng', '-p', '--via-mise']), {
      provider: 'throng', prompt: '--via-mise',
    });
    assert.throws(() => parseAskArgs(['throng', '--via-mise']), /Missing prompt/);
  });

  it('documents the GitLab-backed Throng version in CLI help', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-ask-help-'));
    try {
      const res = runOmx(wd, ['ask', '--help']);
      if (shouldSkipForSpawnPermissions(res.error)) return;
      assert.equal(res.status, 0, res.stderr || res.stdout);
      assert.match(res.stdout, /omx ask throng --via-mise/);
      assert.match(res.stdout, /Throng 0\.6\.8/);
      assert.match(res.stdout, /GitLab/);
      assert.doesNotMatch(res.stdout, /0\.5\.20/);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('accepts Throng installation consent before the prompt in either option order', () => {
    for (const args of [
      ['--agent-prompt', 'planner', '--via-mise', 'task'],
      ['--agent-prompt', 'planner', '--via-mise', '-p', 'task'],
      ['--via-mise', '--agent-prompt', 'planner', 'task'],
      ['--agent-prompt=planner', '--via-mise', '--prompt=task'],
    ]) {
      assert.deepEqual(parseAskArgs(['throng', ...args]), {
        provider: 'throng', prompt: 'task', agentPromptRole: 'planner', viaMise: true,
      });
    }
    assert.deepEqual(parseAskArgs(['throng', '--agent-prompt', 'planner', '-p', '--via-mise']), {
      provider: 'throng', prompt: '--via-mise', agentPromptRole: 'planner',
    });
    assert.deepEqual(parseAskArgs(['throng', 'explain', '--via-mise']), {
      provider: 'throng', prompt: 'explain --via-mise',
    });
    assert.deepEqual(parseAskArgs(['claude', '--via-mise']), {
      provider: 'claude', prompt: '--via-mise',
    });
  });

  it('reports a missing local mise binary before starting the Throng advisor', async (t) => {
    const root = await mkdtemp(join(tmpdir(), 'omx-ask-missing-mise-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    const bin = join(root, 'bin');
    await mkdir(bin);
    const preload = await writePlatformPreload(root, 'linux', 'x64');
    const res = runProviderAdvisorScript(root, ['throng', '--via-mise', '--prompt', 'task'], {
      PATH: bin,
    }, ['--require', preload]);
    assert.equal(res.status, 1, res.stderr || res.stdout);
    assert.match(res.stderr, /Missing required local CLI binary: mise/);
    assert.match(res.stderr, /verify with: mise --version/);
    assert.equal(res.stdout, '');
  });

  it('rejects --via-mise on an unsupported platform before touching mise or artifacts', async (t) => {
    const root = await mkdtemp(join(tmpdir(), 'omx-ask-unsupported-platform-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    const bin = join(root, 'bin');
    await mkdir(bin);
    const capture = join(root, 'mise-invoked');
    await writeFile(join(bin, 'mise'), [
      '#!/usr/bin/env node',
      'require("node:fs").writeFileSync(process.env.OMX_ASK_TEST_CAPTURE, process.argv.slice(2).join(" "));',
      'process.exit(0);',
      '',
    ].join('\n'), { mode: 0o755 });
    const preload = await writePlatformPreload(root, 'darwin', 'arm64');
    const res = runProviderAdvisorScript(root, ['throng', '--via-mise', '--prompt', 'task'], {
      PATH: bin,
      HOME: root,
      OMX_ASK_TEST_CAPTURE: capture,
    }, ['--require', preload]);
    assert.equal(res.status, 1, res.stderr || res.stdout);
    assert.equal(
      res.stderr.trim(),
      '[ask-throng] --via-mise has no Throng 0.6.8 build for macOS. Install Throng on PATH and omit --via-mise.',
    );
    assert.equal(res.stdout, '');
    assert.equal(existsSync(capture), false);
    assert.equal(existsSync(join(root, '.omx')), false);
  });

  it('keeps Throng without --via-mise available on unsupported platforms', async (t) => {
    const root = await mkdtemp(join(tmpdir(), 'omx-ask-throng-local-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    const bin = join(root, 'bin');
    await mkdir(bin);
    const capture = join(root, 'throng-invoked');
    await writeFile(join(bin, 'throng'), [
      '#!/usr/bin/env node',
      'if (process.argv[2] === "--version") process.exit(0);',
      'require("node:fs").writeFileSync(process.env.OMX_ASK_TEST_CAPTURE, process.argv.slice(2).join(" "));',
      '',
    ].join('\n'), { mode: 0o755 });
    const preload = await writePlatformPreload(root, 'darwin', 'arm64');
    const res = runProviderAdvisorScript(root, ['throng', '--prompt', 'task'], {
      PATH: [bin, process.env.PATH].filter(Boolean).join(delimiter),
      HOME: root,
      OMX_ASK_TEST_CAPTURE: capture,
    }, ['--require', preload]);
    assert.equal(res.status, 0, res.stderr || res.stdout);
    assert.equal(await readFile(capture, 'utf8'), '--mode plan -p -');
    assert.equal(existsSync(res.stdout.trim()), true, res.stdout);
  });

  it('simulates the platform for the advisor without breaking native bindings in the CLI', async (t) => {
    const { root, project, env } = await createAskRoleFixture(t);
    const preload = await writePlatformPreload(root, 'darwin', 'arm64');
    const res = runOmx(project, ['ask', 'throng', '--via-mise', '--prompt', 'task'], {
      ...env,
      NODE_OPTIONS: nodeOptionsForPreload(preload),
    });
    assert.equal(res.status, 1, res.stderr || res.stdout);
    assert.equal(res.stderr.trim(), throngViaMiseUnsupportedMessage('darwin', 'arm64'));
  });

  it('runs Throng in plan mode over stdin and preserves failures', { skip: process.platform === 'win32' }, async (t) => {
    const { root, project, env } = await createAskRoleFixture(t);
    const preload = await writePlatformPreload(root, 'linux', 'x64');
    const testEnv = { ...env, NODE_OPTIONS: nodeOptionsForPreload(preload) };
    for (const name of ['throng', 'mise']) {
      await writeFile(join(root, 'bin', name), [
        '#!/usr/bin/env node',
        'if (process.argv[2] === "--version") process.exit(0);',
        'const fs = require("node:fs");',
        'const input = fs.readFileSync(0, "utf8");',
        'fs.writeFileSync(process.env.OMX_ASK_TEST_CAPTURE, JSON.stringify({ args: process.argv.slice(2), input }));',
        'console.log("advisor output");',
        'process.exit(7);',
      ].join('\n'), { mode: 0o755 });
    }

    for (const install of [false, true]) {
      const task = install ? 'fix issue #42\n--yes' : '--via-mise';
      const result = runOmx(project, ['ask', 'throng', ...(install ? ['--via-mise'] : []), '-p', task], testEnv);
      assert.equal(result.status, 7, result.stderr);
      const captured = JSON.parse(await readFile(env.OMX_ASK_TEST_CAPTURE, 'utf8'));
      assert.deepEqual(captured, {
        args: [
          ...(install ? ['--no-config', 'x', 'gitlab:mattbusel/throng@0.6.8', '--', 'throng'] : []),
          '--mode', 'plan', '-p', '-',
        ],
        input: task,
      });
      assert.match(await readFile(result.stdout.trim(), 'utf8'), /advisor output/);
      assert.doesNotMatch(await readFile(result.stdout.trim(), 'utf8'), /Requested model/);
    }
  });

  it('forwards a per-call Throng --model selector and keeps the prompt on stdin', { skip: process.platform === 'win32' }, async (t) => {
    const { root, project, env } = await createAskRoleFixture(t);
    await writeFile(join(root, 'bin', 'throng'), [
      '#!/usr/bin/env node',
      'if (process.argv[2] === "--version") process.exit(0);',
      'const fs = require("node:fs");',
      'const input = fs.readFileSync(0, "utf8");',
      'fs.writeFileSync(process.env.OMX_ASK_TEST_CAPTURE, JSON.stringify({ args: process.argv.slice(2), input }));',
      'console.log("model advisor output");',
      '',
    ].join('\n'), { mode: 0o755 });

    const result = runOmx(project, ['ask', 'throng', '--model', 'codex/example-model@high', '--prompt', 'Review this --model design'], env);
    assert.equal(result.status, 0, result.stderr || result.stdout);
    const captured = JSON.parse(await readFile(env.OMX_ASK_TEST_CAPTURE, 'utf8'));
    assert.deepEqual(captured, {
      args: ['--mode', 'plan', '--model', 'codex/example-model@high', '-p', '-'],
      input: 'Review this --model design',
    });
    const artifact = await readFile(result.stdout.trim(), 'utf8');
    assert.match(artifact, /- Requested model: codex\/example-model@high/);
    assert.match(artifact, /## Final prompt\n\nReview this --model design/);
    assert.doesNotMatch(artifact, /Effective model/i);
    assert.match(artifact, /model advisor output/);
  });

  it('forwards --model with --via-mise in either option order and records the requested model', { skip: process.platform === 'win32' }, async (t) => {
    const { root, project, env } = await createAskRoleFixture(t);
    await writeFile(join(root, 'bin', 'mise'), [
      '#!/usr/bin/env node',
      'if (process.argv[2] === "--version") process.exit(0);',
      'const fs = require("node:fs");',
      'const input = fs.readFileSync(0, "utf8");',
      'fs.writeFileSync(process.env.OMX_ASK_TEST_CAPTURE, JSON.stringify({ args: process.argv.slice(2), input }));',
      'console.log("via-mise model advisor output");',
      '',
    ].join('\n'), { mode: 0o755 });
    const preload = await writePlatformPreload(root, 'linux', 'x64');
    const testEnv = { ...env, NODE_OPTIONS: nodeOptionsForPreload(preload) };
    const selector = 'codex/example-model@high';
    const optionOrders = [
      ['--via-mise', '--model', selector],
      ['--model', selector, '--via-mise'],
    ];
    const expectedArgs = [
      '--no-config', 'x', 'gitlab:mattbusel/throng@0.6.8', '--', 'throng',
      '--mode', 'plan', '--model', selector, '-p', '-',
    ];

    for (const options of optionOrders) {
      const result = runOmx(project, ['ask', 'throng', ...options, '--prompt', 'Review this --model design'], testEnv);
      assert.equal(result.status, 0, result.stderr || result.stdout);
      const captured = JSON.parse(await readFile(env.OMX_ASK_TEST_CAPTURE, 'utf8'));
      assert.deepEqual(captured, { args: expectedArgs, input: 'Review this --model design' });
      const artifact = await readFile(result.stdout.trim(), 'utf8');
      assert.match(artifact, /- Requested model: codex\/example-model@high/);
      assert.match(artifact, /## Final prompt\n\nReview this --model design/);
      assert.match(artifact, /via-mise model advisor output/);
    }

    const directCapture = join(root, 'direct-provider.json');
    for (const options of optionOrders) {
      const res = runProviderAdvisorScript(project, ['throng', ...options, '--prompt', 'task'], {
        PATH: testEnv.PATH,
        HOME: testEnv.HOME,
        OMX_ASK_TEST_CAPTURE: directCapture,
      }, ['--require', preload]);
      assert.equal(res.status, 0, res.stderr || res.stdout);
      const captured = JSON.parse(await readFile(directCapture, 'utf8'));
      assert.deepEqual(captured, { args: expectedArgs, input: 'task' });
      const artifact = await readFile(res.stdout.trim(), 'utf8');
      assert.match(artifact, /- Requested model: codex\/example-model@high/);
    }
  });

  it('documents Throng --model in omx ask --help', async (t) => {
    const { project, env } = await createAskRoleFixture(t);
    const result = runOmx(project, ['ask', '--help'], env);
    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.match(result.stdout, /omx ask throng --model/);
  });

  it('script usage documents provider-specific long flags from CLI help', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-ask-usage-'));
    try {
      const res = runProviderAdvisorScript(wd, []);
      if (shouldSkipForSpawnPermissions(res.error)) return;

      assert.equal(res.status, 1, res.stderr || res.stdout);
      assert.match(res.stderr, /claude --print/);
      assert.match(res.stderr, /gemini --prompt/);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('preserves child stdout/stderr and exact non-zero exit code', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-ask-contract-'));
    try {
      const res = runOmx(wd, ['ask', 'claude', 'pass-through'], {
        OMX_ASK_ADVISOR_SCRIPT: 'dist/scripts/fixtures/ask-advisor-stub.js',
        OMX_ASK_STUB_STDOUT: 'artifact-path-from-stub.md\n',
        OMX_ASK_STUB_STDERR: 'stub-warning-line\n',
        OMX_ASK_STUB_EXIT_CODE: '7',
      });
      if (shouldSkipForSpawnPermissions(res.error)) return;

      assert.equal(res.status, 7, res.stderr || res.stdout);
      assert.equal(res.stdout, 'artifact-path-from-stub.md\n');
      assert.equal(res.stderr, 'stub-warning-line\n');
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('resolves relative advisor override path from package root even on non-root cwd', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-ask-relative-'));
    try {
      const res = runOmx(wd, ['ask', 'gemini', 'relative-check'], {
        OMX_ASK_ADVISOR_SCRIPT: 'dist/scripts/fixtures/ask-advisor-stub.js',
        OMX_ASK_STUB_STDOUT: 'relative-override-ok\n',
        OMX_ASK_STUB_EXIT_CODE: '0',
      });
      if (shouldSkipForSpawnPermissions(res.error)) return;

      assert.equal(res.status, 0, res.stderr || res.stdout);
      assert.equal(res.stdout, 'relative-override-ok\n');
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('uses package-root advisor script path from non-package cwd and still writes artifact', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-ask-nonroot-'));
    try {
      const fakeBin = join(wd, 'bin');
      await mkdir(fakeBin, { recursive: true });
      await writeFile(
        join(fakeBin, 'claude'),
        '#!/bin/sh\nif [ "$1" = "--version" ]; then echo "fake-claude"; exit 0; fi\nif [ "$1" = "-p" ] && [ "$2" = "--" ]; then echo "NONROOT_DEFAULT_OK:$3"; exit 0; fi\necho "unexpected" 1>&2\nexit 3\n',
      );
      await chmod(join(fakeBin, 'claude'), 0o755);

      const res = runOmx(wd, ['ask', 'claude', 'non-root-default'], {
        PATH: `${fakeBin}:${process.env.PATH || ''}`,
      });
      if (shouldSkipForSpawnPermissions(res.error)) return;

      assert.equal(res.status, 0, res.stderr || res.stdout);
      const artifactPath = res.stdout.trim();
      assert.ok(normalizeDarwinTmpPath(artifactPath).startsWith(normalizeDarwinTmpPath(join(wd, '.omx', 'artifacts', 'claude-'))));
      assert.equal(existsSync(artifactPath), true);
      const artifact = await readFile(artifactPath, 'utf-8');
      assert.match(artifact, /NONROOT_DEFAULT_OK/);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('supports claude --print and gemini --prompt end-to-end through omx ask', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-ask-provider-flags-'));
    try {
      const fakeBin = join(wd, 'bin');
      await mkdir(fakeBin, { recursive: true });

      await writeFile(
        join(fakeBin, 'claude'),
        '#!/bin/sh\nif [ \"$1\" = \"--version\" ]; then echo \"fake-claude\"; exit 0; fi\nif [ \"$1\" = \"-p\" ] && [ \"$2\" = \"--\" ]; then echo \"CLAUDE_PRINT_OK:$3\"; exit 0; fi\necho \"unexpected\" 1>&2\nexit 3\n',
      );
      await chmod(join(fakeBin, 'claude'), 0o755);

      await writeFile(
        join(fakeBin, 'gemini'),
        '#!/bin/sh\nif [ \"$1\" = \"--version\" ]; then echo \"fake-gemini\"; exit 0; fi\nif [ \"$1\" = \"-p\" ]; then echo \"GEMINI_PROMPT_OK:$2\"; exit 0; fi\necho \"unexpected\" 1>&2\nexit 4\n',
      );
      await chmod(join(fakeBin, 'gemini'), 0o755);

      const env = {
        PATH: `${fakeBin}:${process.env.PATH || ''}`,
      };

      const claudeRes = runOmx(wd, ['ask', 'claude', '--print', 'claude-long-flag'], env);
      if (shouldSkipForSpawnPermissions(claudeRes.error)) return;
      assert.equal(claudeRes.status, 0, claudeRes.stderr || claudeRes.stdout);
      const claudeArtifactPath = claudeRes.stdout.trim();
      const claudeArtifact = await readFile(claudeArtifactPath, 'utf-8');
      assert.match(claudeArtifact, /CLAUDE_PRINT_OK:claude-long-flag/);

      const geminiRes = runOmx(wd, ['ask', 'gemini', '--prompt', 'gemini-long-flag'], env);
      assert.equal(geminiRes.status, 0, geminiRes.stderr || geminiRes.stdout);
      const geminiArtifactPath = geminiRes.stdout.trim();
      const geminiArtifact = await readFile(geminiArtifactPath, 'utf-8');
      assert.match(geminiArtifact, /GEMINI_PROMPT_OK:gemini-long-flag/);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('adds Claude skip-permissions for issue-work prompts only', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-ask-issue-permissions-'));
    try {
      const fakeBin = join(wd, 'bin');
      await mkdir(fakeBin, { recursive: true });

      await writeFile(
        join(fakeBin, 'claude'),
        '#!/bin/sh\nif [ \"$1\" = \"--version\" ]; then echo \"fake-claude\"; exit 0; fi\necho \"CLAUDE_ARGS:$*\"; exit 0\n',
      );
      await chmod(join(fakeBin, 'claude'), 0o755);

      const env = { PATH: `${fakeBin}:${process.env.PATH || ''}` };

      const issueRes = runOmx(wd, ['ask', 'claude', 'Investigate issue #1536 and summarize it'], env);
      if (shouldSkipForSpawnPermissions(issueRes.error)) return;
      assert.equal(issueRes.status, 0, issueRes.stderr || issueRes.stdout);
      const issueArtifactPath = issueRes.stdout.trim();
      const issueArtifact = await readFile(issueArtifactPath, 'utf-8');
      assert.match(issueArtifact, /CLAUDE_ARGS:--dangerously-skip-permissions -p -- Investigate issue #1536 and summarize it/);

      const genericRes = runOmx(wd, ['ask', 'claude', 'Summarize the README'], env);
      assert.equal(genericRes.status, 0, genericRes.stderr || genericRes.stdout);
      const genericArtifactPath = genericRes.stdout.trim();
      const genericArtifact = await readFile(genericArtifactPath, 'utf-8');
      assert.match(genericArtifact, /CLAUDE_ARGS:-p -- Summarize the README/);
      assert.doesNotMatch(genericArtifact, /--dangerously-skip-permissions/);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('injects --agent-prompt content into final prompt while keeping Original task raw', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-ask-agent-prompt-'));
    try {
      const fakeBin = join(wd, 'bin');
      const codexHome = join(wd, '.codex-home');
      const promptsDir = join(codexHome, 'prompts');
      await mkdir(fakeBin, { recursive: true });
      await mkdir(promptsDir, { recursive: true });

      await writeFile(
        join(promptsDir, 'executor.md'),
        'You are Executor.\nFollow strict verification rules.',
      );

      await writeFile(
        join(fakeBin, 'claude'),
        '#!/bin/sh\nif [ \"$1\" = \"--version\" ]; then echo \"fake-claude\"; exit 0; fi\nif [ \"$1\" = \"-p\" ] && [ \"$2\" = \"--\" ]; then echo \"CLAUDE_FINAL_PROMPT:$3\"; exit 0; fi\necho \"unexpected\" 1>&2\nexit 3\n',
      );
      await chmod(join(fakeBin, 'claude'), 0o755);

      const res = runOmx(
        wd,
        ['ask', 'claude', '--agent-prompt', 'executor', 'ship', 'feature'],
        { PATH: `${fakeBin}:${process.env.PATH || ''}`, CODEX_HOME: codexHome },
      );
      if (shouldSkipForSpawnPermissions(res.error)) return;

      assert.equal(res.status, 0, res.stderr || res.stdout);
      const artifactPath = res.stdout.trim();
      const artifact = await readFile(artifactPath, 'utf-8');
      assert.match(artifact, /## Original task\n\nship feature/);
      assert.match(artifact, /## Final prompt[\s\S]*You are Executor\./);
      assert.match(artifact, /## Final prompt[\s\S]*Follow strict verification rules\./);
      assert.match(artifact, /## Final prompt[\s\S]*ship feature/);
      assert.match(artifact, /CLAUDE_FINAL_PROMPT:/);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('separates Claude frontmatter agent prompts from CLI options', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-ask-agent-prompt-frontmatter-'));
    try {
      const fakeBin = join(wd, 'bin');
      const codexHome = join(wd, '.codex-home');
      const promptsDir = join(codexHome, 'prompts');
      await mkdir(fakeBin, { recursive: true });
      await mkdir(promptsDir, { recursive: true });

      await writeFile(
        join(promptsDir, 'executor.md'),
        '---\nname: executor\ndescription: test role\n---\n\nYou are Executor.',
      );

      await writeFile(
        join(fakeBin, 'claude'),
        '#!/bin/sh\nif [ "$1" = "--version" ]; then echo "fake-claude"; exit 0; fi\nif [ "$1" = "-p" ] && [ "$2" = "--" ]; then printf "CLAUDE_FRONTMATTER_OK:%s" "$3"; exit 0; fi\nif [ "$2" = "---" ]; then echo "unknown option \'---\'" 1>&2; exit 2; fi\necho "unexpected args:$*" 1>&2\nexit 3\n',
      );
      await chmod(join(fakeBin, 'claude'), 0o755);

      const res = runOmx(
        wd,
        ['ask', 'claude', '--agent-prompt', 'executor', 'ship', 'feature'],
        { PATH: `${fakeBin}:${process.env.PATH || ''}`, CODEX_HOME: codexHome },
      );
      if (shouldSkipForSpawnPermissions(res.error)) return;

      assert.equal(res.status, 0, res.stderr || res.stdout);
      const artifact = await readFile(res.stdout.trim(), 'utf-8');
      assert.match(artifact, /CLAUDE_FRONTMATTER_OK:---/);
      assert.match(artifact, /## Final prompt[\s\S]*name: executor/);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('keeps Gemini frontmatter prompts on its existing -p value path', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-ask-gemini-frontmatter-'));
    try {
      const fakeBin = join(wd, 'bin');
      const codexHome = join(wd, '.codex-home');
      const promptsDir = join(codexHome, 'prompts');
      await mkdir(fakeBin, { recursive: true });
      await mkdir(promptsDir, { recursive: true });

      await writeFile(
        join(promptsDir, 'planner.md'),
        '---\nname: planner\n---\n\nYou are Planner.',
      );

      await writeFile(
        join(fakeBin, 'gemini'),
        '#!/bin/sh\nif [ "$1" = "--version" ]; then echo "fake-gemini"; exit 0; fi\nif [ "$1" = "-p" ] && [ "$2" != "--" ]; then printf "GEMINI_FRONTMATTER_OK:%s" "$2"; exit 0; fi\necho "unexpected args:$*" 1>&2\nexit 4\n',
      );
      await chmod(join(fakeBin, 'gemini'), 0o755);

      const res = runOmx(
        wd,
        ['ask', 'gemini', '--agent-prompt', 'planner', 'plan', 'feature'],
        { PATH: `${fakeBin}:${process.env.PATH || ''}`, CODEX_HOME: codexHome },
      );
      if (shouldSkipForSpawnPermissions(res.error)) return;

      assert.equal(res.status, 0, res.stderr || res.stdout);
      const artifact = await readFile(res.stdout.trim(), 'utf-8');
      assert.match(artifact, /GEMINI_FRONTMATTER_OK:---/);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('keeps Claude permissions bypass before the separator for frontmatter issue prompts', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-ask-agent-prompt-frontmatter-bypass-'));
    try {
      const fakeBin = join(wd, 'bin');
      const codexHome = join(wd, '.codex-home');
      const promptsDir = join(codexHome, 'prompts');
      await mkdir(fakeBin, { recursive: true });
      await mkdir(promptsDir, { recursive: true });

      await writeFile(
        join(promptsDir, 'executor.md'),
        '---\nname: executor\n---\n\nYou are Executor.',
      );

      await writeFile(
        join(fakeBin, 'claude'),
        '#!/bin/sh\nif [ "$1" = "--version" ]; then echo "fake-claude"; exit 0; fi\nif [ "$1" = "--dangerously-skip-permissions" ] && [ "$2" = "-p" ] && [ "$3" = "--" ]; then printf "CLAUDE_BYPASS_FRONTMATTER_OK:%s" "$4"; exit 0; fi\necho "unexpected args:$*" 1>&2\nexit 3\n',
      );
      await chmod(join(fakeBin, 'claude'), 0o755);

      const res = runOmx(
        wd,
        ['ask', 'claude', '--agent-prompt', 'executor', 'Investigate issue #2337'],
        { PATH: `${fakeBin}:${process.env.PATH || ''}`, CODEX_HOME: codexHome },
      );
      if (shouldSkipForSpawnPermissions(res.error)) return;

      assert.equal(res.status, 0, res.stderr || res.stdout);
      const artifact = await readFile(res.stdout.trim(), 'utf-8');
      assert.match(artifact, /CLAUDE_BYPASS_FRONTMATTER_OK:---/);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  for (const mode of ['plugin', 'legacy'] as const) {
    for (const scope of ['project', 'user'] as const) {
      it('loads the executor role after clean ' + scope + ' ' + mode + ' setup', async (t) => {
        const { env, home, project, root } = await createAskRoleFixture(t);
        const userCodexHome = mode === 'plugin' ? join(root, 'custom-codex-home') : join(home, '.codex');
        if (mode === 'plugin') env.CODEX_HOME = userCodexHome;
        const setup = runOmx(project, ['setup', '--scope', scope, '--install-mode', mode], env);
        assert.equal(setup.status, 0, setup.stderr || setup.stdout);

        const roleHome = scope === 'project' ? join(project, '.codex') : userCodexHome;
        const markdownPath = join(roleHome, 'prompts', 'executor.md');
        let instructions: string;
        if (mode === 'plugin') {
          assert.equal(existsSync(markdownPath), false);
          const nativeRole = await readFile(join(roleHome, 'agents', 'executor.toml'), 'utf8');
          const developerInstructions = parseToml(nativeRole).developer_instructions;
          assert.ok(typeof developerInstructions === 'string');
          instructions = developerInstructions.trim();
        } else {
          const installed = (await readFile(markdownPath, 'utf8')).trim();
          instructions = `${installed}\n\nUse this ${scope}-scoped executor prompt.`;
          await writeFile(markdownPath, instructions);
        }
        assert.match(instructions, /You are Executor\./);
        // Project scope is inherited in subdirectories. User roles work outside the setup tree.
        const cwd = scope === 'project' ? join(project, 'src') : join(root, 'another-project');
        await mkdir(cwd);
        if (scope === 'project') env.CODEX_HOME = '';
        await assertAskRole(cwd, env, 'executor', instructions);
      });
    }
  }

  it('prefers scoped Markdown and native overrides over the packaged role', async (t) => {
    const { env, root, project } = await createAskRoleFixture(t);
    const packaged = await readFile(new URL('../../../prompts/executor.md', import.meta.url), 'utf8');
    await assertAskRole(project, env, 'executor', packaged.trim());

    env.CODEX_HOME = join(root, 'authoritative-codex-home');
    const agents = join(env.CODEX_HOME, 'agents');
    const prompts = join(env.CODEX_HOME, 'prompts');
    await mkdir(agents, { recursive: true });
    await mkdir(prompts);
    await mkdir(join(project, '.omx'), { recursive: true });
    await writeFile(join(project, '.omx', 'setup-scope.json'), '{"scope":"project","installMode":"plugin"}');
    const projectPrompts = join(project, '.codex', 'prompts');
    await mkdir(projectPrompts, { recursive: true });
    await writeFile(join(projectPrompts, 'executor.md'), 'Unselected project role');
    await writeFile(join(agents, 'executor.toml'), 'developer_instructions = "Local executor instructions"');
    await assertAskRole(project, env, 'EXECUTOR', 'Local executor instructions');

    const customRole = '7_Local_Advisor';
    const add = runOmx(project, ['agents', 'add', customRole, '--scope', 'user'], env);
    assert.equal(add.status, 0, add.stderr || add.stdout);
    const customPath = join(agents, `${customRole}.toml`);
    assert.equal(existsSync(customPath), true);
    await writeFile(customPath, [
      `name = "${customRole}"`,
      'description = "Local advisor"',
      "developer_instructions = '''\nLocal advisor.\nVerify the result.\n'''",
    ].join('\n'));
    await assertAskRole(project, env, customRole, 'Local advisor.\nVerify the result.');

    await writeFile(join(prompts, 'executor.md'), 'Legacy executor override');
    await assertAskRole(project, env, 'executor', 'Legacy executor override');
  });

  it('keeps the Team role unavailable when setup disables Team', async (t) => {
    const { env, project } = await createAskRoleFixture(t);
    const setup = runOmx(project, ['setup', '--scope', 'project', '--legacy', '--disable-team'], env);
    assert.equal(setup.status, 0, setup.stderr || setup.stdout);

    const res = runOmx(project, ['ask', 'claude', '--agent-prompt', 'team-executor', 'Summarize'], env);
    assert.equal(res.status, 1, res.stderr || res.stdout);
    assert.match(res.stderr, /--agent-prompt role "team-executor" not found/);
    assert.doesNotMatch(res.stderr, /Available roles: .*team-executor/);
    assert.equal(existsSync(env.OMX_ASK_TEST_CAPTURE), false);
  });

  it('reports unknown roles and rejects empty or invalid overrides before launching a provider', async (t) => {
    const { env, home, project } = await createAskRoleFixture(t);
    const agents = join(home, '.codex', 'agents');
    await mkdir(agents, { recursive: true });
    await writeFile(join(agents, 'local-advisor.toml'), 'developer_instructions = "Local advisor."');
    const ask = (role: string) => runOmx(project, ['ask', 'claude', '--agent-prompt', role, 'Summarize'], env);

    const unknown = ask('unknown-role');
    assert.equal(unknown.status, 1);
    assert.match(unknown.stderr, /--agent-prompt role "unknown-role" not found/);
    assert.match(unknown.stderr, /Available roles: .*executor.*local-advisor/);

    const invalidRole = ask('../executor');
    assert.equal(invalidRole.status, 1);
    assert.match(invalidRole.stderr, /invalid --agent-prompt role/);

    const native = join(agents, 'executor.toml');
    await writeFile(native, 'developer_instructions = " "');
    const emptyNative = ask('executor');
    assert.equal(emptyNative.status, 1);
    assert.match(emptyNative.stderr, /executor\.toml.*developer_instructions/);

    await writeFile(native, 'developer_instructions = [');
    const invalidNative = ask('executor');
    assert.equal(invalidNative.status, 1);
    assert.match(invalidNative.stderr, /invalid native .*TOML.*executor\.toml/);

    const prompts = join(home, '.codex', 'prompts');
    await mkdir(prompts);
    await writeFile(join(prompts, 'executor.md'), ' \n');
    const emptyMarkdown = ask('executor');
    assert.equal(emptyMarkdown.status, 1);
    assert.match(emptyMarkdown.stderr, /role "executor" is empty: .*executor\.md/);
    assert.equal(existsSync(env.OMX_ASK_TEST_CAPTURE), false);
  });
});
