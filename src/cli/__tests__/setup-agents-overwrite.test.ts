import { describe, it } from 'node:test';
import { execFileSync, spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { link, mkdtemp, mkdir, readFile, readlink, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { PassThrough } from 'node:stream';
import { setup } from '../setup.js';
import { agentsInit } from '../agents-init.js';
import { planGuidanceChange } from '../../utils/guidance-ownership.js';
import { uninstall } from '../uninstall.js';
import { writeSessionStart } from '../../hooks/session.js';
import {
  addGeneratedAgentsMarker,
  OMX_MANAGED_AGENTS_END_MARKER,
  OMX_MANAGED_AGENTS_START_MARKER,
  OMX_USER_POLICY_END_MARKER,
  OMX_USER_POLICY_START_MARKER,
} from '../../utils/agents-md.js';
import { resolveAgentsModelTableContext, upsertAgentsModelTable } from '../../utils/agents-model-table.js';

function setMockTty(value: boolean): () => void {
  Object.defineProperty(process.stdin, 'isTTY', {
    value,
    configurable: true,
  });
  Object.defineProperty(process.stdout, 'isTTY', {
    value,
    configurable: true,
  });
  return () => {
    delete (process.stdin as unknown as { isTTY?: boolean }).isTTY;
    delete (process.stdout as unknown as { isTTY?: boolean }).isTTY;
  };
}

function setMockTerminal(): {
  input: PassThrough;
  output: PassThrough;
  restore: () => void;
} {
  const previousStdin = Object.getOwnPropertyDescriptor(process, 'stdin');
  const previousStdout = Object.getOwnPropertyDescriptor(process, 'stdout');
  const input = new PassThrough();
  const output = new PassThrough();
  Object.defineProperty(input, 'isTTY', { value: true, configurable: true });
  Object.defineProperty(output, 'isTTY', { value: true, configurable: true });
  Object.defineProperty(process, 'stdin', { value: input, configurable: true, writable: true });
  Object.defineProperty(process, 'stdout', { value: output, configurable: true, writable: true });
  return {
    input,
    output,
    restore: () => {
      if (previousStdin) Object.defineProperty(process, 'stdin', previousStdin);
      if (previousStdout) Object.defineProperty(process, 'stdout', previousStdout);
      input.destroy();
      output.destroy();
    },
  };
}

function waitForStreamText(stream: PassThrough, needle: string): Promise<string> {
  return new Promise((resolve, reject) => {
    let text = '';
    const timer = setTimeout(() => {
      stream.off('data', onData);
      reject(new Error(`Timed out waiting for terminal prompt text: ${needle}`));
    }, 5000);
    const onData = (chunk: Buffer | string) => {
      text += chunk.toString();
      if (!text.includes(needle)) return;
      clearTimeout(timer);
      stream.off('data', onData);
      resolve(text);
    };
    stream.on('data', onData);
  });
}

function setMockHome(home: string): () => void {
  const previousHome = process.env.HOME;
  const previousCodexHome = process.env.CODEX_HOME;
  process.env.HOME = home;
  process.env.CODEX_HOME = join(home, '.codex');
  return () => {
    if (typeof previousHome === 'string') process.env.HOME = previousHome;
    else delete process.env.HOME;
    if (typeof previousCodexHome === 'string') process.env.CODEX_HOME = previousCodexHome;
    else delete process.env.CODEX_HOME;
  };
}

function normalizeDarwinTmpPath(value: string): string {
  return process.platform === 'darwin' ? value.replaceAll('/private/var/', '/var/') : value;
}

function countOccurrences(value: string, needle: string): number {
  return value.split(needle).length - 1;
}

async function runSetupWithCapturedLogs(
  cwd: string,
  options: Parameters<typeof setup>[0]
): Promise<string> {
  return runWithCapturedLogs(cwd, () => setup({
    installModePrompt: async (defaultMode) => defaultMode,
    modelUpgradePrompt: async () => false,
    ...options,
  }));
}

async function runWithCapturedLogs(cwd: string, run: () => Promise<unknown>): Promise<string> {
  const previousCwd = process.cwd();
  const logs: string[] = [];
  const originalLog = console.log;
  process.chdir(cwd);
  console.log = (...args: unknown[]) => {
    logs.push(args.map((arg) => String(arg)).join(' '));
  };
  try {
    await run();
    return logs.join('\n');
  } finally {
    console.log = originalLog;
    process.chdir(previousCwd);
  }
}

async function writeActiveSessionFixture(cwd: string): Promise<void> {
  await writeSessionStart(cwd, 'sess-test');
}

describe('omx setup AGENTS refresh behavior', () => {
  it('creates user-scope AGENTS.md and leaves project AGENTS.md untouched', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-setup-agents-'));
    const restoreTty = setMockTty(true);
    const home = join(wd, 'home');
    const restoreHome = setMockHome(home);
    const existing = '# project-owned agents file\n';
    try {
      await mkdir(join(wd, '.omx', 'state'), { recursive: true });
      await writeFile(join(wd, 'AGENTS.md'), existing);

      const output = await runSetupWithCapturedLogs(wd, {
        scope: 'user',
      });

      assert.match(output, /Generated AGENTS\.md in .*home\/\.codex\./);
      assert.match(output, /User scope leaves project AGENTS\.md unchanged\./);
      assert.match(output, /agents_md: updated=1, unchanged=0, backed_up=0, skipped=0, removed=0/);
      assert.equal(await readFile(join(wd, 'AGENTS.md'), 'utf-8'), existing);
      assert.equal(existsSync(join(home, '.codex', 'AGENTS.md')), true);
      assert.equal(existsSync(join(wd, '.omx', 'backups', 'setup')), false);
    } finally {
      restoreHome();
      restoreTty();
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('overwrites existing AGENTS.md in TTY after confirmation and moves the old file to a deterministic sibling backup', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-setup-agents-'));
    const restoreTty = setMockTty(true);
    const home = join(wd, 'home');
    const restoreHome = setMockHome(home);
    const existing = '# oh-my-codex - Intelligent Multi-Agent Orchestration\n\nUser-owned guidance.\n';
    try {
      await mkdir(join(wd, '.omx', 'state'), { recursive: true });
      await writeFile(join(wd, 'AGENTS.md'), existing);

      const output = await runSetupWithCapturedLogs(wd, {
        scope: 'project',
        agentsOverwritePrompt: async () => true,
      });

      const agentsContent = await readFile(join(wd, 'AGENTS.md'), 'utf-8');
      const backupPath = join(wd, '.AGENTS.md.bkup');
      assert.match(output, /Generated AGENTS\.md in project root\./);
      assert.match(normalizeDarwinTmpPath(output), new RegExp(`Backed up existing AGENTS\\.md to ${normalizeDarwinTmpPath(backupPath).replace(/[.*+?^${}()|[\\]\\\\]/g, '\\\\$&')}\\.`));
      assert.match(output, /agents_md: updated=1, unchanged=0, backed_up=1, skipped=0, removed=0/);
      assert.match(agentsContent, /^<!-- AUTONOMY DIRECTIVE — DO NOT REMOVE -->/);
      assert.match(agentsContent, /# oh-my-codex - Intelligent Multi-Agent Orchestration/);
      assert.doesNotMatch(agentsContent, /User-owned guidance\./);
      assert.equal(existsSync(backupPath), true);
      assert.equal(existsSync(join(wd, '.omx', 'backups', 'setup')), false);
      const backupContent = await readFile(backupPath, 'utf-8');
      assert.equal(backupContent, existing);
    } finally {
      restoreHome();
      restoreTty();
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('preserves access ACLs on interactive AGENTS backups', { skip: process.platform !== 'linux' }, async t => {
    if (['getfacl', 'setfacl'].some(tool => spawnSync(tool, ['--version']).status !== 0)) {
      return t.skip('requires Linux acl tools');
    }
    const wd = await mkdtemp(join(tmpdir(), 'omx-setup-agents-'));
    const restoreTty = setMockTty(true);
    const restoreHome = setMockHome(join(wd, 'home'));
    try {
      const path = join(wd, 'AGENTS.md');
      await writeFile(path, 'Personal guidance\n', { mode: 0o600 });
      execFileSync('setfacl', ['-m', 'u:65534:r--,g::---', path]);
      const acl = (file: string) => execFileSync('getfacl', ['-cn', file], { encoding: 'utf8' });
      const before = acl(path);
      await runSetupWithCapturedLogs(wd, { scope: 'project', agentsOverwritePrompt: async () => true });
      assert.equal(acl(join(wd, '.AGENTS.md.bkup')), before);
    } finally {
      restoreHome();
      restoreTty();
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('increments the deterministic sibling backup name when prior AGENTS backups already exist', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-setup-agents-'));
    const restoreTty = setMockTty(true);
    const home = join(wd, 'home');
    const restoreHome = setMockHome(home);
    const existing = '# keep me\n';
    try {
      await mkdir(join(wd, '.omx', 'state'), { recursive: true });
      await writeFile(join(wd, 'AGENTS.md'), existing);
      await writeFile(join(wd, '.AGENTS.md.bkup'), 'older backup\n');
      await writeFile(join(wd, '.AGENTS.md.bkup1'), 'older backup 1\n');

      const output = await runSetupWithCapturedLogs(wd, {
        scope: 'project',
        agentsOverwritePrompt: async () => true,
      });

      const backupPath = join(wd, '.AGENTS.md.bkup2');
      assert.match(normalizeDarwinTmpPath(output), new RegExp(`Backed up existing AGENTS\\.md to ${normalizeDarwinTmpPath(backupPath).replace(/[.*+?^${}()|[\\]\\\\]/g, '\\\\$&')}\\.`));
      assert.equal(await readFile(backupPath, 'utf-8'), existing);
    } finally {
      restoreHome();
      restoreTty();
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('refreshes the managed model table in non-interactive runs without requiring --force', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-setup-agents-'));
    const restoreTty = setMockTty(false);
    const home = join(wd, 'home');
    const restoreHome = setMockHome(home);
    const template = readFileSync(join(process.cwd(), 'templates', 'AGENTS.md'), 'utf-8');
    try {
      await mkdir(join(wd, '.omx', 'state'), { recursive: true });
      const existing = upsertAgentsModelTable(
        addGeneratedAgentsMarker(template),
        {
          frontierModel: 'legacy-frontier',
          frontierAgentModel: 'legacy-frontier',
          sparkModel: 'legacy-spark',
          subagentDefaultModel: 'legacy-frontier',
        },
      );
      await writeFile(join(wd, 'AGENTS.md'), existing);

      const output = await runSetupWithCapturedLogs(wd, {
        scope: 'project',
      });

      const agentsContent = await readFile(join(wd, 'AGENTS.md'), 'utf-8');
      const expectedContext = resolveAgentsModelTableContext(
        await readFile(join(wd, '.codex', 'config.toml'), 'utf-8'),
        { codexHomeOverride: join(wd, '.codex') },
      );

      assert.match(output, /Refreshed OMX-managed AGENTS\.md guidance in project root\./);
      assert.doesNotMatch(output, /Skipped AGENTS\.md overwrite/);
      assert.match(
        agentsContent,
        new RegExp(`\\| Leader\\/main session \\| config\\.toml root \\| \`${expectedContext.frontierModel}\` \\| high \\|`),
      );
      assert.match(
        agentsContent,
        new RegExp(`\\| \`explore\` \\| spark \\| \`${expectedContext.sparkModel}\` \\| medium \\|`),
      );
      assert.match(
        agentsContent,
        new RegExp(String.raw`\| \`executor\` \| standard \| \`${expectedContext.subagentDefaultModel}\` \| medium \| Code implementation, refactoring, feature work`),
      );
      assert.doesNotMatch(agentsContent, /legacy-frontier/);
      assert.doesNotMatch(agentsContent, /legacy-spark/);
    } finally {
      restoreHome();
      restoreTty();
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('keeps --merge-agents idempotent for already generated AGENTS.md and refreshes stale model rows', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-setup-agents-'));
    const restoreTty = setMockTty(false);
    const home = join(wd, 'home');
    const restoreHome = setMockHome(home);
    const template = readFileSync(join(process.cwd(), 'templates', 'AGENTS.md'), 'utf-8');
    try {
      await mkdir(join(wd, '.omx', 'state'), { recursive: true });
      const existing = upsertAgentsModelTable(
        addGeneratedAgentsMarker(template),
        {
          frontierModel: 'stale-frontier',
          frontierAgentModel: 'stale-frontier',
          sparkModel: 'stale-spark',
          subagentDefaultModel: 'stale-frontier',
        },
      );
      await writeFile(join(wd, 'AGENTS.md'), existing);

      const output = await runSetupWithCapturedLogs(wd, {
        scope: 'project',
        mergeAgents: true,
      });

      const agentsContent = await readFile(join(wd, 'AGENTS.md'), 'utf-8');
      const expectedContext = resolveAgentsModelTableContext(
        await readFile(join(wd, '.codex', 'config.toml'), 'utf-8'),
        { codexHomeOverride: join(wd, '.codex') },
      );

      assert.match(output, /Merged OMX-managed AGENTS\.md sections into project root\./);
      assert.equal(countOccurrences(agentsContent, '<!-- omx:generated:agents-md -->'), 1);
      assert.equal(countOccurrences(agentsContent, OMX_MANAGED_AGENTS_START_MARKER), 0);
      assert.equal(countOccurrences(agentsContent, OMX_MANAGED_AGENTS_END_MARKER), 0);
      assert.match(
        agentsContent,
        new RegExp(`\\| Leader\\/main session \\| config\\.toml root \\| \`${expectedContext.frontierModel}\` \\| high \\|`),
      );
      assert.match(
        agentsContent,
        new RegExp(`\\| \`explore\` \\| spark \\| \`${expectedContext.sparkModel}\` \\| medium \\|`),
      );
      assert.doesNotMatch(agentsContent, /stale-frontier/);
      assert.doesNotMatch(agentsContent, /stale-spark/);
    } finally {
      restoreHome();
      restoreTty();
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('refreshes only the explicit OMX-owned model block inside a user-authored AGENTS.md', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-setup-agents-'));
    const restoreTty = setMockTty(false);
    const home = join(wd, 'home');
    const restoreHome = setMockHome(home);
    try {
      await mkdir(join(wd, '.omx', 'state'), { recursive: true });
      // Start from a real generated table with stale model choices so ownership can be verified.
      const existing = upsertAgentsModelTable([
        '# Team Instructions',
        '',
        'Keep this custom guidance.',
        '',
        '<!-- OMX:MODELS:START -->',
        '<!-- OMX:MODELS:END -->',
        '',
        'Footer guidance stays user-owned.',
      ].join('\n'), {
        frontierModel: 'legacy-frontier', frontierAgentModel: 'legacy-frontier',
        sparkModel: 'legacy-spark', subagentDefaultModel: 'legacy-frontier',
      });
      await writeFile(join(wd, 'AGENTS.md'), existing);

      const output = await runSetupWithCapturedLogs(wd, {
        scope: 'project',
      });

      const agentsContent = await readFile(join(wd, 'AGENTS.md'), 'utf-8');
      const expectedContext = resolveAgentsModelTableContext(
        await readFile(join(wd, '.codex', 'config.toml'), 'utf-8'),
        { codexHomeOverride: join(wd, '.codex') },
      );

      assert.match(output, /Refreshed AGENTS\.md model capability table in project root\./);
      assert.match(agentsContent, /Keep this custom guidance\./);
      assert.match(agentsContent, /Footer guidance stays user-owned\./);
      assert.match(
        agentsContent,
        new RegExp(`\\| Leader\\/main session \\| config\\.toml root \\| \`${expectedContext.frontierModel}\` \\| high \\|`),
      );
      assert.doesNotMatch(agentsContent, /legacy-frontier/);
      assert.doesNotMatch(agentsContent, /<!-- omx:generated:agents-md -->/);
    } finally {
      restoreHome();
      restoreTty();
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('preserves a title-only user-authored AGENTS.md by default when no OMX markers exist', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-setup-agents-'));
    const restoreTty = setMockTty(false);
    const home = join(wd, 'home');
    const restoreHome = setMockHome(home);
    const existing = '# oh-my-codex - Intelligent Multi-Agent Orchestration\n\nUser-owned guidance.\n';
    try {
      await mkdir(join(wd, '.omx', 'state'), { recursive: true });
      await writeFile(join(wd, 'AGENTS.md'), existing);

      const output = await runSetupWithCapturedLogs(wd, {
        scope: 'project',
      });

      assert.match(output, /Skipped AGENTS\.md overwrite/);
      assert.match(output, /WARNING: Existing AGENTS\.md .* lacks OMX contract markers/);
      assert.match(output, /omx setup --scope project --merge-agents/);
      assert.doesNotMatch(output, /Refreshed AGENTS\.md model capability table/);
      assert.equal(await readFile(join(wd, 'AGENTS.md'), 'utf-8'), existing);
      assert.equal(existsSync(join(wd, '.omx', 'backups', 'setup')), false);
    } finally {
      restoreHome();
      restoreTty();
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('preserves symlinked user-scope AGENTS.md during plugin-mode cleanup', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-setup-plugin-agents-symlink-'));
    const restoreTty = setMockTty(false);
    const home = join(wd, 'home');
    const restoreHome = setMockHome(home);
    const dotfilesAgentsPath = join(wd, 'dotfiles', '.codex', 'AGENTS.md');
    const codexAgentsPath = join(home, '.codex', 'AGENTS.md');
    try {
      await mkdir(join(wd, '.omx', 'state'), { recursive: true });
      await mkdir(join(wd, 'dotfiles', '.codex'), { recursive: true });
      await mkdir(join(home, '.codex'), { recursive: true });
      await writeFile(
        dotfilesAgentsPath,
        addGeneratedAgentsMarker('# oh-my-codex - Intelligent Multi-Agent Orchestration\n\nDotfiles-owned guidance.\n'),
      );
      await symlink(dotfilesAgentsPath, codexAgentsPath);

      const output = await runSetupWithCapturedLogs(wd, {
        scope: 'user',
        installMode: 'plugin',
        force: true,
      });

      assert.match(output, /Plugin-mode AGENTS\.md defaults not selected; existing AGENTS\.md left untouched\./);
      assert.equal(await readlink(codexAgentsPath), dotfilesAgentsPath);
      assert.match(await readFile(codexAgentsPath, 'utf-8'), /Dotfiles-owned guidance\./);
      assert.match(output, /agents_md: updated=0, unchanged=0, backed_up=0, skipped=1, removed=0/);
    } finally {
      restoreHome();
      restoreTty();
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('merges plugin-mode OMX-managed sections into an unmarked user AGENTS.md when explicitly requested', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-setup-plugin-agents-merge-'));
    const restoreTty = setMockTty(false);
    const home = join(wd, 'home');
    const restoreHome = setMockHome(home);
    const codexAgentsPath = join(home, '.codex', 'AGENTS.md');
    const existing = '# Personal Instructions\n\nKeep this custom user guidance.\n';
    try {
      await mkdir(join(wd, '.omx', 'state'), { recursive: true });
      await mkdir(join(home, '.codex'), { recursive: true });
      await writeFile(codexAgentsPath, existing);

      const output = await runSetupWithCapturedLogs(wd, {
        scope: 'user',
        installMode: 'plugin',
        mergeAgents: true,
      });
      const agentsContent = await readFile(codexAgentsPath, 'utf-8');

      assert.match(output, /Merged plugin-mode OMX-managed AGENTS\.md sections into/);
      assert.match(output, /agents_md: updated=1, unchanged=0, backed_up=1, skipped=0, removed=0/);
      assert.match(agentsContent, /^# Personal Instructions/);
      assert.match(agentsContent, /Keep this custom user guidance\./);
      assert.match(agentsContent, new RegExp(OMX_MANAGED_AGENTS_START_MARKER));
      assert.match(agentsContent, new RegExp(OMX_MANAGED_AGENTS_END_MARKER));
      assert.match(agentsContent, /<!-- omx:generated:agents-md -->/);
      assert.match(agentsContent, /# oh-my-codex - Intelligent Multi-Agent Orchestration/);
      assert.equal(existsSync(join(home, '.omx', 'backups', 'setup')), true);
    } finally {
      restoreHome();
      restoreTty();
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('keeps plugin-mode explicit AGENTS.md merge idempotent on repeated runs', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-setup-plugin-agents-merge-'));
    const restoreTty = setMockTty(false);
    const home = join(wd, 'home');
    const restoreHome = setMockHome(home);
    const codexAgentsPath = join(home, '.codex', 'AGENTS.md');
    try {
      await mkdir(join(wd, '.omx', 'state'), { recursive: true });
      await mkdir(join(home, '.codex'), { recursive: true });
      await writeFile(codexAgentsPath, '# Personal Instructions\n\nKeep this custom user guidance.\n');

      await runSetupWithCapturedLogs(wd, {
        scope: 'user',
        installMode: 'plugin',
        mergeAgents: true,
      });
      const firstContent = await readFile(codexAgentsPath, 'utf-8');
      const output = await runSetupWithCapturedLogs(wd, {
        scope: 'user',
        installMode: 'plugin',
        mergeAgents: true,
      });
      const secondContent = await readFile(codexAgentsPath, 'utf-8');

      assert.equal(secondContent, firstContent);
      assert.ok(secondContent.startsWith('# Personal Instructions\n\nKeep this custom user guidance.\n'));
      assert.match(output, /Plugin-mode AGENTS\.md already up to date in/);
      assert.match(output, /agents_md: updated=0, unchanged=1, backed_up=0, skipped=0, removed=0/);
      assert.equal(countOccurrences(secondContent, OMX_MANAGED_AGENTS_START_MARKER), 1);
      assert.equal(countOccurrences(secondContent, OMX_MANAGED_AGENTS_END_MARKER), 1);
      assert.equal(countOccurrences(secondContent, '# oh-my-codex - Intelligent Multi-Agent Orchestration'), 1);
    } finally {
      restoreHome();
      restoreTty();
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('does not ask for plugin AGENTS defaults during explicit plugin-mode AGENTS.md merge', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-setup-plugin-agents-merge-prompt-'));
    const restoreTty = setMockTty(true);
    const home = join(wd, 'home');
    const restoreHome = setMockHome(home);
    const codexAgentsPath = join(home, '.codex', 'AGENTS.md');
    let promptCalls = 0;
    try {
      await mkdir(join(wd, '.omx', 'state'), { recursive: true });
      await mkdir(join(home, '.codex'), { recursive: true });
      await writeFile(codexAgentsPath, '# Personal Instructions\n');

      await runSetupWithCapturedLogs(wd, {
        scope: 'user',
        installMode: 'plugin',
        mergeAgents: true,
        pluginDeveloperInstructionsPrompt: async () => false,
        pluginAgentsMdPrompt: async () => {
          promptCalls += 1;
          return true;
        },
      });

      assert.equal(promptCalls, 0);
    } finally {
      restoreHome();
      restoreTty();
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('uses the plugin-defaults answer as the sole confirmation for a changed existing AGENTS.md', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-setup-plugin-agents-default-overwrite-'));
    const restoreTty = setMockTty(true);
    const home = join(wd, 'home');
    const restoreHome = setMockHome(home);
    const codexAgentsPath = join(home, '.codex', 'AGENTS.md');
    const existing = '# Local AGENTS instructions\n\nKeep this before replacement.\n';
    let defaultsPromptCalls = 0;
    let overwritePromptCalls = 0;
    try {
      await mkdir(join(wd, '.omx', 'state'), { recursive: true });
      await mkdir(join(home, '.codex'), { recursive: true });
      await writeFile(codexAgentsPath, existing);

      const output = await runSetupWithCapturedLogs(wd, {
        scope: 'user',
        installMode: 'plugin',
        persistedSetupReviewPrompt: async () => 'keep',
        pluginDeveloperInstructionsPrompt: async () => false,
        pluginAgentsMdPrompt: async () => {
          defaultsPromptCalls += 1;
          return true;
        },
        agentsOverwritePrompt: async () => {
          overwritePromptCalls += 1;
          return false;
        },
      });

      const updated = await readFile(codexAgentsPath, 'utf-8');
      const backupPath = join(home, '.codex', '.AGENTS.md.bkup');
      assert.equal(defaultsPromptCalls, 1);
      assert.equal(overwritePromptCalls, 0);
      assert.match(updated, /# oh-my-codex - Intelligent Multi-Agent Orchestration/);
      assert.doesNotMatch(updated, /Keep this before replacement\./);
      assert.equal(await readFile(backupPath, 'utf-8'), existing);
      assert.match(output, /agents_md: updated=1, unchanged=0, backed_up=1, skipped=0, removed=0/);
      assert.equal(existsSync(join(home, '.omx', 'backups', 'setup')), false);
    } finally {
      restoreHome();
      restoreTty();
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('checks hard-linked AGENTS.md only when plugin defaults are accepted', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-setup-plugin-hardlink-'));
    const home = join(wd, 'home');
    const restoreHome = setMockHome(home);
    const restoreTty = setMockTty(true);
    const path = join(home, '.codex', 'AGENTS.md');
    try {
      await mkdir(join(home, '.codex'), { recursive: true });
      await writeFile(path, '# Personal guidance\n');
      await link(path, join(home, 'personal.md'));
      let prompts = 0;
      const run = (accept: boolean) => runSetupWithCapturedLogs(wd, {
        scope: 'user',
        installMode: 'plugin',
        persistedSetupReviewPrompt: async () => 'keep',
        pluginDeveloperInstructionsPrompt: async () => false,
        pluginAgentsMdPrompt: async () => {
          prompts += 1;
          return accept;
        },
      });
      const output = await run(false);
      assert.equal(prompts, 1);
      assert.match(output, /Plugin-mode AGENTS\.md defaults not selected/);
      assert.ok(existsSync(join(home, '.codex', 'config.toml')));
      await assert.rejects(run(true), /Unverified guidance file/);
      assert.equal(prompts, 2);
      assert.equal((await stat(path)).nlink, 2);
      assert.equal(await readFile(path, 'utf-8'), '# Personal guidance\n');
    } finally {
      restoreTty();
      restoreHome();
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('leaves changed plugin-mode AGENTS.md untouched when defaults are declined', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-setup-plugin-agents-default-decline-'));
    const restoreTty = setMockTty(true);
    const home = join(wd, 'home');
    const restoreHome = setMockHome(home);
    const codexAgentsPath = join(home, '.codex', 'AGENTS.md');
    const existing = '# Local AGENTS instructions\n\nKeep this when declined.\n';
    let defaultsPromptCalls = 0;
    let overwritePromptCalls = 0;
    try {
      await mkdir(join(wd, '.omx', 'state'), { recursive: true });
      await mkdir(join(home, '.codex'), { recursive: true });
      await writeFile(codexAgentsPath, existing);

      const output = await runSetupWithCapturedLogs(wd, {
        scope: 'user',
        installMode: 'plugin',
        persistedSetupReviewPrompt: async () => 'keep',
        pluginDeveloperInstructionsPrompt: async () => false,
        pluginAgentsMdPrompt: async () => {
          defaultsPromptCalls += 1;
          return false;
        },
        agentsOverwritePrompt: async () => {
          overwritePromptCalls += 1;
          return true;
        },
      });

      assert.equal(defaultsPromptCalls, 1);
      assert.equal(overwritePromptCalls, 0);
      assert.equal(await readFile(codexAgentsPath, 'utf-8'), existing);
      assert.equal(existsSync(join(home, '.codex', '.AGENTS.md.bkup')), false);
      assert.equal(existsSync(join(home, '.omx', 'backups', 'setup')), false);
      assert.match(output, /agents_md: updated=0, unchanged=0, backed_up=0, skipped=1, removed=0/);
    } finally {
      restoreHome();
      restoreTty();
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('keeps new and unchanged plugin AGENTS defaults to one existing prompt each', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-setup-plugin-agents-default-new-unchanged-'));
    const restoreTty = setMockTty(true);
    const home = join(wd, 'home');
    const restoreHome = setMockHome(home);
    const codexAgentsPath = join(home, '.codex', 'AGENTS.md');
    let defaultsPromptCalls = 0;
    let overwritePromptCalls = 0;
    const options = {
      scope: 'user' as const,
      installMode: 'plugin' as const,
      persistedSetupReviewPrompt: async () => 'keep' as const,
      pluginDeveloperInstructionsPrompt: async () => false,
      pluginAgentsMdPrompt: async () => {
        defaultsPromptCalls += 1;
        return true;
      },
      agentsOverwritePrompt: async () => {
        overwritePromptCalls += 1;
        return false;
      },
    };
    try {
      await mkdir(join(wd, '.omx', 'state'), { recursive: true });

      const newOutput = await runSetupWithCapturedLogs(wd, options);
      const firstContent = await readFile(codexAgentsPath, 'utf-8');
      const unchangedOutput = await runSetupWithCapturedLogs(wd, options);

      assert.equal(defaultsPromptCalls, 2);
      assert.equal(overwritePromptCalls, 0);
      assert.match(newOutput, /agents_md: updated=1, unchanged=0, backed_up=0, skipped=0, removed=0/);
      assert.match(unchangedOutput, /agents_md: updated=0, unchanged=1, backed_up=0, skipped=0, removed=0/);
      assert.equal(await readFile(codexAgentsPath, 'utf-8'), firstContent);
      assert.equal(existsSync(join(home, '.codex', '.AGENTS.md.bkup')), false);
    } finally {
      restoreHome();
      restoreTty();
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('discloses replacement, keeps Enter=yes, and rejects malformed plugin-default answers', async () => {
    for (const { answer, accepted } of [
      { answer: '\n', accepted: true },
      { answer: 'n\n', accepted: false },
      { answer: 'maybe\n', accepted: false },
    ]) {
      const wd = await mkdtemp(join(tmpdir(), 'omx-setup-plugin-agents-default-prompt-contract-'));
      const home = join(wd, 'home');
      const restoreHome = setMockHome(home);
      const terminal = setMockTerminal();
      const codexAgentsPath = join(home, '.codex', 'AGENTS.md');
      const existing = '# Prompt contract fixture\n\nPrior content.\n';
      let overwritePromptCalls = 0;
      try {
        await mkdir(join(wd, '.omx', 'state'), { recursive: true });
        await mkdir(join(home, '.codex'), { recursive: true });
        await writeFile(codexAgentsPath, existing);

        const promptTextPromise = waitForStreamText(
          terminal.output,
          'Plugin mode: install/update OMX AGENTS.md defaults at',
        );
        const setupPromise = runSetupWithCapturedLogs(wd, {
          scope: 'user',
          installMode: 'plugin',
          persistedSetupReviewPrompt: async () => 'keep',
          pluginDeveloperInstructionsPrompt: async () => false,
          agentsOverwritePrompt: async () => {
            overwritePromptCalls += 1;
            return false;
          },
        });
        const promptText = await promptTextPromise;
        terminal.input.write(answer);
        const output = await setupPromise;

        assert.match(promptText, /If generated content differs, the existing AGENTS\.md will be backed up and replaced\./);
        assert.match(promptText, /\[Y\/n\]/);
        assert.equal(overwritePromptCalls, 0);
        if (accepted) {
          assert.match(await readFile(codexAgentsPath, 'utf-8'), /# oh-my-codex - Intelligent Multi-Agent Orchestration/);
          assert.equal(await readFile(join(home, '.codex', '.AGENTS.md.bkup'), 'utf-8'), existing);
          assert.match(output, /agents_md: updated=1, unchanged=0, backed_up=1, skipped=0, removed=0/);
        } else {
          assert.equal(await readFile(codexAgentsPath, 'utf-8'), existing);
          assert.equal(existsSync(join(home, '.codex', '.AGENTS.md.bkup')), false);
          assert.match(output, /agents_md: updated=0, unchanged=0, backed_up=0, skipped=1, removed=0/);
        }
      } finally {
        terminal.restore();
        restoreHome();
        await rm(wd, { recursive: true, force: true });
      }
    }
  });

  it('keeps forced plugin defaults on the setup backup path without prompting', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-setup-plugin-agents-default-force-'));
    const restoreTty = setMockTty(true);
    const home = join(wd, 'home');
    const restoreHome = setMockHome(home);
    const codexAgentsPath = join(home, '.codex', 'AGENTS.md');
    const existing = '# Existing force-path AGENTS.md\n\nPrior content.\n';
    let defaultsPromptCalls = 0;
    let overwritePromptCalls = 0;
    try {
      await mkdir(join(wd, '.omx', 'state'), { recursive: true });
      await mkdir(join(home, '.codex'), { recursive: true });
      await writeFile(codexAgentsPath, existing);

      const output = await runSetupWithCapturedLogs(wd, {
        scope: 'user',
        installMode: 'plugin',
        force: true,
        persistedSetupReviewPrompt: async () => 'keep',
        pluginDeveloperInstructionsPrompt: async () => false,
        pluginAgentsMdPrompt: async () => {
          defaultsPromptCalls += 1;
          return true;
        },
        agentsOverwritePrompt: async () => {
          overwritePromptCalls += 1;
          return true;
        },
      });

      const backupRoot = join(home, '.omx', 'backups', 'setup');
      const backupTimestamps = await readdir(backupRoot);
      const backupPath = join(backupRoot, backupTimestamps[0], '.codex', 'AGENTS.md');
      assert.equal(defaultsPromptCalls, 0);
      assert.equal(overwritePromptCalls, 0);
      assert.equal(await readFile(backupPath, 'utf-8'), existing);
      assert.equal(existsSync(join(home, '.codex', '.AGENTS.md.bkup')), false);
      assert.match(output, /agents_md: updated=1, unchanged=0, backed_up=1, skipped=0, removed=0/);
    } finally {
      restoreHome();
      restoreTty();
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('skips plugin-mode explicit AGENTS.md merge for symlinked user AGENTS.md', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-setup-plugin-agents-symlink-merge-'));
    const restoreTty = setMockTty(false);
    const home = join(wd, 'home');
    const restoreHome = setMockHome(home);
    const dotfilesAgentsPath = join(wd, 'dotfiles', '.codex', 'AGENTS.md');
    const codexAgentsPath = join(home, '.codex', 'AGENTS.md');
    const dotfilesContent = '# Dotfiles Instructions\n\nDotfiles-owned guidance.\n';
    try {
      await mkdir(join(wd, '.omx', 'state'), { recursive: true });
      await mkdir(join(wd, 'dotfiles', '.codex'), { recursive: true });
      await mkdir(join(home, '.codex'), { recursive: true });
      await writeFile(dotfilesAgentsPath, dotfilesContent);
      await symlink(dotfilesAgentsPath, codexAgentsPath);

      const output = await runSetupWithCapturedLogs(wd, {
        scope: 'user',
        installMode: 'plugin',
        mergeAgents: true,
      });

      assert.match(output, /Skipped plugin-mode AGENTS\.md merge for symlinked/);
      assert.equal(await readlink(codexAgentsPath), dotfilesAgentsPath);
      assert.equal(await readFile(dotfilesAgentsPath, 'utf-8'), dotfilesContent);
      assert.match(output, /agents_md: updated=0, unchanged=0, backed_up=0, skipped=1, removed=0/);
    } finally {
      restoreHome();
      restoreTty();
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('persists explicit false and clear policies when a plugin symlink skips the user AGENTS.md write', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-setup-plugin-agents-symlink-policy-'));
    const restoreTty = setMockTty(false);
    const home = join(wd, 'home');
    const restoreHome = setMockHome(home);
    const dotfilesAgentsPath = join(wd, 'dotfiles', '.codex', 'AGENTS.md');
    const codexAgentsPath = join(home, '.codex', 'AGENTS.md');
    const dotfilesContent = '# Dotfiles Instructions\n\nDotfiles-owned guidance.\n';
    try {
      await mkdir(join(wd, '.omx', 'state'), { recursive: true });
      await mkdir(join(wd, 'dotfiles', '.codex'), { recursive: true });
      await mkdir(join(home, '.codex'), { recursive: true });
      await writeFile(dotfilesAgentsPath, dotfilesContent);
      await symlink(dotfilesAgentsPath, codexAgentsPath);
      const statePath = join(wd, '.omx', 'setup-scope.json');

      for (const [mergeAgentsPolicy, expected] of [
        [{ kind: 'set', value: false }, false],
        [{ kind: 'clear' }, undefined],
      ] as const) {
        await writeFile(statePath, JSON.stringify({ scope: 'user', installMode: 'plugin', mcpMode: 'none', mergeAgents: true }));
        await runSetupWithCapturedLogs(wd, {
          scope: 'user',
          installMode: 'plugin',
          mergeAgentsPolicy,
        });
        assert.equal(await readlink(codexAgentsPath), dotfilesAgentsPath);
        assert.equal(await readFile(dotfilesAgentsPath, 'utf-8'), dotfilesContent);
        const persisted = JSON.parse(await readFile(statePath, 'utf-8')) as { mergeAgents?: boolean };
        assert.equal(persisted.mergeAgents, expected);
        assert.equal(Object.hasOwn(persisted, 'mergeAgents'), expected !== undefined);
      }
    } finally {
      restoreHome();
      restoreTty();
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('skips plugin-mode explicit AGENTS.md merge for broken symlinked user AGENTS.md', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-setup-plugin-agents-broken-symlink-merge-'));
    const restoreTty = setMockTty(false);
    const home = join(wd, 'home');
    const restoreHome = setMockHome(home);
    const missingAgentsPath = join(wd, 'dotfiles', '.codex', 'AGENTS.md');
    const codexAgentsPath = join(home, '.codex', 'AGENTS.md');
    try {
      await mkdir(join(wd, '.omx', 'state'), { recursive: true });
      await mkdir(join(home, '.codex'), { recursive: true });
      await symlink(missingAgentsPath, codexAgentsPath);

      const output = await runSetupWithCapturedLogs(wd, {
        scope: 'user',
        installMode: 'plugin',
        mergeAgents: true,
      });

      assert.match(output, /Skipped plugin-mode AGENTS\.md merge for symlinked/);
      assert.equal(await readlink(codexAgentsPath), missingAgentsPath);
      assert.equal(existsSync(missingAgentsPath), false);
      assert.match(output, /agents_md: updated=0, unchanged=0, backed_up=0, skipped=1, removed=0/);
    } finally {
      restoreHome();
      restoreTty();
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('skips plugin-mode AGENTS defaults for symlinked user AGENTS.md even when prompted overwrite would be accepted', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-setup-plugin-agents-symlink-default-'));
    const restoreTty = setMockTty(true);
    const home = join(wd, 'home');
    const restoreHome = setMockHome(home);
    const dotfilesAgentsPath = join(wd, 'dotfiles', '.codex', 'AGENTS.md');
    const codexAgentsPath = join(home, '.codex', 'AGENTS.md');
    const dotfilesContent = '# Dotfiles Instructions\n\nDotfiles-owned guidance.\n';
    let promptCalls = 0;
    try {
      await mkdir(join(wd, '.omx', 'state'), { recursive: true });
      await mkdir(join(wd, 'dotfiles', '.codex'), { recursive: true });
      await mkdir(join(home, '.codex'), { recursive: true });
      await writeFile(dotfilesAgentsPath, dotfilesContent);
      await symlink(dotfilesAgentsPath, codexAgentsPath);

      const output = await runSetupWithCapturedLogs(wd, {
        scope: 'user',
        installMode: 'plugin',
        pluginDeveloperInstructionsPrompt: async () => false,
        pluginAgentsMdPrompt: async () => {
          promptCalls += 1;
          return true;
        },
        agentsOverwritePrompt: async () => true,
      });

      assert.equal(promptCalls, 0);
      assert.match(output, /Plugin-mode AGENTS\.md defaults not selected; existing AGENTS\.md left untouched\./);
      assert.equal(await readlink(codexAgentsPath), dotfilesAgentsPath);
      assert.equal(await readFile(dotfilesAgentsPath, 'utf-8'), dotfilesContent);
      assert.match(output, /agents_md: updated=0, unchanged=0, backed_up=0, skipped=1, removed=0/);
    } finally {
      restoreHome();
      restoreTty();
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('skips plugin-mode AGENTS defaults for broken symlinked user AGENTS.md', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-setup-plugin-agents-broken-symlink-default-'));
    const restoreTty = setMockTty(false);
    const home = join(wd, 'home');
    const restoreHome = setMockHome(home);
    const missingAgentsPath = join(wd, 'dotfiles', '.codex', 'AGENTS.md');
    const codexAgentsPath = join(home, '.codex', 'AGENTS.md');
    try {
      await mkdir(join(wd, '.omx', 'state'), { recursive: true });
      await mkdir(join(home, '.codex'), { recursive: true });
      await symlink(missingAgentsPath, codexAgentsPath);

      const output = await runSetupWithCapturedLogs(wd, {
        scope: 'user',
        installMode: 'plugin',
        force: true,
        pluginDeveloperInstructionsPrompt: async () => false,
      });

      assert.match(output, /Plugin-mode AGENTS\.md defaults not selected; existing AGENTS\.md left untouched\./);
      assert.equal(await readlink(codexAgentsPath), missingAgentsPath);
      assert.equal(existsSync(missingAgentsPath), false);
      assert.match(output, /agents_md: updated=0, unchanged=0, backed_up=0, skipped=1, removed=0/);
    } finally {
      restoreHome();
      restoreTty();
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('preserves user-owned OMX policy blocks during forced plugin defaults refresh', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-setup-plugin-agents-policy-'));
    const restoreTty = setMockTty(false);
    const home = join(wd, 'home');
    const restoreHome = setMockHome(home);
    const codexAgentsPath = join(home, '.codex', 'AGENTS.md');
    const policyBlock = [
      OMX_USER_POLICY_START_MARKER,
      'Durable local operator rule: never drop this.',
      OMX_USER_POLICY_END_MARKER,
    ].join('\n');
    try {
      await mkdir(join(wd, '.omx', 'state'), { recursive: true });
      await mkdir(join(home, '.codex'), { recursive: true });
      await writeFile(codexAgentsPath, `# Local Instructions\n\n${policyBlock}\n`);

      const output = await runSetupWithCapturedLogs(wd, {
        scope: 'user',
        installMode: 'plugin',
        force: true,
        pluginDeveloperInstructionsPrompt: async () => false,
      });

      const agents = await readFile(codexAgentsPath, 'utf-8');
      assert.match(output, /Generated plugin-mode AGENTS\.md defaults/);
      assert.match(agents, /# oh-my-codex - Intelligent Multi-Agent Orchestration/);
      assert.match(agents, /Durable local operator rule: never drop this\./);
      assert.equal(countOccurrences(agents, OMX_USER_POLICY_START_MARKER), 1);
      assert.equal(countOccurrences(agents, OMX_USER_POLICY_END_MARKER), 1);
    } finally {
      restoreHome();
      restoreTty();
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('merges OMX-managed sections into an unmarked user-authored AGENTS.md when explicitly requested', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-setup-agents-'));
    const restoreTty = setMockTty(false);
    const home = join(wd, 'home');
    const restoreHome = setMockHome(home);
    const existing = '# Team Instructions\n\nKeep this custom guidance.\n';
    try {
      await mkdir(join(wd, '.omx', 'state'), { recursive: true });
      await writeFile(join(wd, 'AGENTS.md'), existing);

      const output = await runSetupWithCapturedLogs(wd, {
        scope: 'project',
        mergeAgents: true,
      });

      const agentsContent = await readFile(join(wd, 'AGENTS.md'), 'utf-8');

      assert.match(output, /Merged OMX-managed AGENTS\.md sections into project root\./);
      assert.match(output, /agents_md: updated=1, unchanged=0, backed_up=1, skipped=0, removed=0/);
      assert.match(agentsContent, /^# Team Instructions/);
      assert.match(agentsContent, /Keep this custom guidance\./);
      assert.match(agentsContent, new RegExp(OMX_MANAGED_AGENTS_START_MARKER));
      assert.match(agentsContent, new RegExp(OMX_MANAGED_AGENTS_END_MARKER));
      assert.match(agentsContent, /# oh-my-codex - Intelligent Multi-Agent Orchestration/);
      assert.equal(existsSync(join(wd, '.omx', 'backups', 'setup')), true);
    } finally {
      restoreHome();
      restoreTty();
      await rm(wd, { recursive: true, force: true });
    }
  });

  for (const [scope, installMode] of [['project', 'legacy'], ['user', 'plugin']] as const) {
    it(`preserves edits inside an installed ${scope} block on second merge and uninstall (#4523)`, async () => {
      const wd = await mkdtemp(join(tmpdir(), 'omx-setup-edited-agents-'));
      const restoreTty = setMockTty(false);
      const home = join(wd, 'home');
      const restoreHome = setMockHome(home);
      const path = join(scope === 'project' ? wd : join(home, '.codex'), 'AGENTS.md');
      const options = { scope, installMode, mergeAgents: true, mcpMode: 'none' } as const;
      try {
        await mkdir(join(home, '.codex'), { recursive: true });
        await writeFile(path, '# Local guidance\n');
        await runSetupWithCapturedLogs(wd, options);
        const installed = await readFile(path, 'utf-8');
        const start = installed.indexOf(OMX_MANAGED_AGENTS_START_MARKER);
        const end = installed.indexOf(OMX_MANAGED_AGENTS_END_MARKER);
        assert.ok(installed.startsWith('# Local guidance\n') && start > 0 && end > start);
        const edited = `${installed.slice(0, end)}Always run local checks.\n${installed.slice(end)}`;
        await writeFile(path, edited);

        await runSetupWithCapturedLogs(wd, { ...options, force: installMode === 'plugin' });
        assert.equal(await readFile(path, 'utf-8'), edited);
        await runWithCapturedLogs(wd, () => uninstall({ scope, keepConfig: true }));
        assert.equal(await readFile(path, 'utf-8'), edited);
      } finally {
        restoreHome();
        restoreTty();
        await rm(wd, { recursive: true, force: true });
      }
    });
  }

  it('keeps a replaced tracked file intact until the matching baseline is restored', async t => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-guidance-recovery-'));
    t.after(() => rm(wd, { recursive: true, force: true }));
    t.after(setMockHome(join(wd, 'home')));
    const path = join(wd, 'AGENTS.md');
    const record = join(wd, '.omx', 'agents-guidance.json');
    const options = { scope: 'project', installMode: 'legacy' } as const;
    await runSetupWithCapturedLogs(wd, options);
    const installed = await readFile(path, 'utf8');
    const baseline = await readFile(record, 'utf8');
    const local = 'Local edits from another tool.\n';
    await writeFile(path, local);
    for (const flags of [{ mergeAgents: true }, { force: true }]) {
      assert.match(await runSetupWithCapturedLogs(wd, { ...options, ...flags }), /WARNING: Skipped.*Local edits or an interrupted update/);
      assert.equal(await readFile(path, 'utf8'), local);
      assert.equal(await readFile(record, 'utf8'), baseline);
    }
    await writeFile(path, installed);
    assert.match(await runSetupWithCapturedLogs(wd, options), /agents_md: updated=0, unchanged=1/);
  });

  it('leaves orphaned and reversed AGENTS.md boundaries untouched on merge and uninstall (#4519)', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-setup-damaged-agents-'));
    const restoreTty = setMockTty(false);
    const restoreHome = setMockHome(join(wd, 'home'));
    const path = join(wd, 'AGENTS.md');
    const start = OMX_MANAGED_AGENTS_START_MARKER;
    const end = OMX_MANAGED_AGENTS_END_MARKER;
    const generated = addGeneratedAgentsMarker('# oh-my-codex - Intelligent Multi-Agent Orchestration\n');
    try {
      for (const [open, close] of [[start, ''], ['', end], [end, start]]) {
        const damaged = ['# Local guidance', open, generated, close, 'Keep this footer.', ''].join('\n');
        await writeFile(path, damaged);
        for (const dryRun of [true, false]) {
          const merged = await runSetupWithCapturedLogs(wd, {
            scope: 'project', installMode: 'legacy', mcpMode: 'none', mergeAgents: true, dryRun,
          });
          assert.equal(await readFile(path, 'utf-8'), damaged);
          const removed = await runWithCapturedLogs(wd, () => uninstall({ scope: 'project', keepConfig: true, dryRun }));
          assert.equal(await readFile(path, 'utf-8'), damaged);
          for (const output of [merged, removed]) {
            assert.match(output, /AGENTS\.md/i);
            assert.match(output, /repair|fix .*marker|restore .*delimiter/i);
          }
        }
      }
    } finally {
      restoreHome();
      restoreTty();
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('rebuilds Team rules and model rows together when toggling a generated installation', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-team-refresh-'));
    const restoreHome = setMockHome(join(wd, 'home'));
    try {
      for (const teamMode of ['disabled', 'enabled', 'disabled'] as const) {
        const refreshing = existsSync(join(wd, 'AGENTS.md'));
        const output = await runSetupWithCapturedLogs(wd, { scope: 'project', installMode: 'legacy', teamMode });
        if (refreshing) {
          assert.match(output, /Refreshed OMX-managed AGENTS\.md guidance in project root\./);
          assert.doesNotMatch(output, /Refreshed AGENTS\.md model capability table/);
        }
        const text = await readFile(join(wd, 'AGENTS.md'), 'utf8');
        assert.equal(text.includes('### Team protocol'), teamMode === 'enabled');
        assert.equal(text.includes('`team-executor`'), teamMode === 'enabled');
        assert.match(text, /USE CODEX NATIVE SUBAGENTS/);
      }
    } finally {
      restoreHome();
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('refuses automatic refresh and uninstall of edited short legacy directives', async t => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-legacy-directive-'));
    t.after(() => rm(wd, { recursive: true, force: true }));
    t.after(setMockHome(join(wd, 'home')));
    const path = join(wd, 'AGENTS.md');
    const original = [
      '<!-- AUTONOMY DIRECTIVE — DO NOT REMOVE -->', 'Keep my deployment rule.',
      '<!-- END AUTONOMY DIRECTIVE -->', '<!-- omx:generated:agents-md -->',
      '# oh-my-codex - Intelligent Multi-Agent Orchestration', '',
    ].join('\r\n');
    await writeFile(path, original);
    for (const force of [false, true]) {
      const output = await runSetupWithCapturedLogs(wd, { scope: 'project', installMode: 'legacy', force });
      assert.match(output, /Unrecognized legacy/);
      assert.equal(await readFile(path, 'utf8'), original);
    }
    assert.match(planGuidanceChange(path, 'project', 'inspect').problem ?? '', /legacy/);
    await runWithCapturedLogs(wd, () => uninstall({ scope: 'project', keepConfig: true }));
    assert.equal(await readFile(path, 'utf8'), original);
  });

  for (const layout of ['agents-init', 'model-only']) {
    it(`previews and merges ${layout} guidance with one model table and intact local notes`, async t => {
      const wd = await mkdtemp(join(tmpdir(), 'omx-merge-models-'));
      t.after(() => rm(wd, { recursive: true, force: true }));
      t.after(setMockHome(join(wd, 'home')));
      const path = join(wd, 'AGENTS.md');
      const opts = { scope: 'project', installMode: 'legacy', mergeAgents: true } as const;
      const local = 'Local rules\r\nKeep this note.';
      const scaffold = layout === 'agents-init';
      if (scaffold) await runWithCapturedLogs(wd, () => agentsInit());
      const before = scaffold
        ? (await readFile(path, 'utf8')).replace('## Local Notes', local)
        : `Header\r\n<!-- OMX:MODELS:START -->\r\n<!-- Auto-generated by omx setup -->\r\n<!-- OMX:MODELS:END -->\r\n${local}`;
      await writeFile(path, before);
      const preview = await runSetupWithCapturedLogs(wd, { ...opts, dryRun: true });
      assert.match(preview, /agents_md: updated=1/);
      assert.equal(await readFile(path, 'utf8'), before);
      assert.ok(!existsSync(join(wd, '.omx', 'agents-guidance.json')));
      await runSetupWithCapturedLogs(wd, opts);
      const merged = await readFile(path, 'utf8');
      for (const marker of [OMX_MANAGED_AGENTS_START_MARKER, OMX_MANAGED_AGENTS_END_MARKER,
        '<!-- OMX:MODELS:START -->', '<!-- OMX:MODELS:END -->', '# oh-my-codex - Intelligent Multi-Agent Orchestration', local]) {
        assert.equal(countOccurrences(merged, marker), 1, marker);
      }
      const tail = scaffold ? before.slice(before.indexOf('<!-- OMX:AGENTS-INIT:MANUAL:START -->')) : `\r\n${local}`;
      assert.ok(merged.endsWith(tail));
      if (!scaffold) assert.ok(merged.startsWith('Header\r\n'));
      assert.doesNotMatch(await readFile(join(wd, '.omx', 'agents-guidance.json'), 'utf8'), /Keep this note/);
      await runSetupWithCapturedLogs(wd, opts);
      if (scaffold) await runWithCapturedLogs(wd, () => agentsInit());
      assert.equal(await readFile(path, 'utf8'), merged);
      await runWithCapturedLogs(wd, () => uninstall({ scope: 'project', keepConfig: true }));
      assert.ok((await readFile(path, 'utf8')).endsWith(tail));
    });
  }

  it('keeps a child project merge intact when agents-init refreshes the parent', async t => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-child-merge-'));
    t.after(() => rm(wd, { recursive: true, force: true }));
    t.after(setMockHome(join(wd, 'home')));
    const parent = join(wd, 'parent');
    const child = join(parent, 'child');
    const path = join(child, 'AGENTS.md');
    const options = { scope: 'project', installMode: 'legacy', mergeAgents: true } as const;
    await mkdir(child, { recursive: true });
    await runWithCapturedLogs(parent, () => agentsInit());
    const scaffold = (await readFile(path, 'utf8')).replace('## Local Notes', 'Keep this child rule.');
    await writeFile(path, scaffold);
    await runSetupWithCapturedLogs(child, options);
    const merged = await readFile(path, 'utf8');
    assert.ok(merged.includes(OMX_MANAGED_AGENTS_START_MARKER));
    assert.ok(merged.includes('Keep this child rule.'));

    await writeFile(join(child, 'new-file.ts'), '');
    await runWithCapturedLogs(parent, () => agentsInit());
    assert.equal(await readFile(path, 'utf8'), merged);
    assert.match(await runSetupWithCapturedLogs(child, options), /agents_md: updated=0, unchanged=1/);
    await runWithCapturedLogs(child, () => uninstall({ scope: 'project', keepConfig: true }));
    assert.equal(await readFile(path, 'utf8'), scaffold);
    await runWithCapturedLogs(parent, () => agentsInit());
    const refreshed = await readFile(path, 'utf8');
    assert.match(refreshed, /new-file\.ts/);
    assert.match(refreshed, /Keep this child rule/);
  });

  it('tracks only the standalone model table and protects edits from refresh, merge and uninstall', async t => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-model-record-'));
    t.after(() => rm(wd, { recursive: true, force: true }));
    t.after(setMockHome(join(wd, 'home')));
    const path = join(wd, 'AGENTS.md');
    const record = join(wd, '.omx', 'agents-guidance.json');
    const options = { scope: 'project', installMode: 'legacy' } as const;
    const initial = 'Local header\r\n<!-- OMX:MODELS:START -->\n<!-- Auto-generated by omx setup -->\n<!-- OMX:MODELS:END -->\r\nLocal footer';
    await writeFile(path, initial);
    await runSetupWithCapturedLogs(wd, options);
    const installed = await readFile(path, 'utf8');
    assert.match(installed, /Leader\/main session/);
    const baseline = await readFile(record, 'utf8');
    assert.doesNotMatch(baseline, /Local header|Local footer/);
    const outside = installed.replace('Local header', 'Changed header');
    await writeFile(path, outside);
    assert.equal(planGuidanceChange(path, 'project', 'inspect').problem, undefined);
    const edited = outside.replace('<!-- OMX:MODELS:END -->', 'My local rule.\n<!-- OMX:MODELS:END -->');
    await writeFile(path, edited);
    assert.match(planGuidanceChange(path, 'project', 'inspect').problem ?? '', /Local edits/);
    for (const variant of [{}, { force: true }, { mergeAgents: true, dryRun: true }, { mergeAgents: true }]) {
      assert.match(await runSetupWithCapturedLogs(wd, { ...options, ...variant }), /Local edits/);
      assert.equal(await readFile(path, 'utf8'), edited);
    }
    await runWithCapturedLogs(wd, () => uninstall({ scope: 'project', keepConfig: true }));
    assert.equal(await readFile(path, 'utf8'), edited);
    assert.equal(await readFile(record, 'utf8'), baseline);
  });

  for (const layout of ['model-only', 'standalone', 'merged']) {
    it(`adopts unchanged ${layout} guidance without rewriting it and protects subsequent model overrides`, async t => {
      const wd = await mkdtemp(join(tmpdir(), 'omx-guidance-adoption-'));
      t.after(() => rm(wd, { recursive: true, force: true }));
      t.after(setMockHome(join(wd, 'home')));
      const path = join(wd, 'AGENTS.md');
      const record = join(wd, '.omx', 'agents-guidance.json');
      const options = { scope: 'project', installMode: 'legacy', mergeAgents: layout === 'merged' } as const;
      if (layout === 'model-only') {
        await writeFile(path, 'Header\r\n<!-- OMX:MODELS:START -->\n<!-- Auto-generated by omx setup -->\n<!-- OMX:MODELS:END -->\r\nFooter');
      } else if (layout === 'merged') {
        await writeFile(path, 'Project rules\n');
      }
      await runSetupWithCapturedLogs(wd, options);
      const original = await readFile(path, 'utf8');
      const before = await stat(path);
      await rm(record);
      await runSetupWithCapturedLogs(wd, { ...options, dryRun: true });
      assert.ok(!existsSync(record));
      assert.match(await runSetupWithCapturedLogs(wd, options), /agents_md: updated=0, unchanged=1/);
      assert.ok(existsSync(record));
      assert.equal((await stat(path)).ino, before.ino);
      const edited = original.replace(/(Leader\/main session \| config.toml root \| )`[^`]+`/, '$1`manual-model`');
      assert.notEqual(edited, original);
      await writeFile(path, edited);
      assert.match(await runSetupWithCapturedLogs(wd, options), /Local edits/);
      assert.equal(await readFile(path, 'utf8'), edited);
      if (layout === 'model-only') {
        await writeFile(path, original.replace('Header', 'Updated header'));
        await runWithCapturedLogs(wd, () => uninstall({ scope: 'project', keepConfig: true }));
        assert.equal(await readFile(path, 'utf8'), 'Updated header\r\n\r\nFooter');
        assert.ok(!existsSync(record));
      }
    });
  }

  it('protects project rules and policies from model markers outside an installed block', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-model-boundary-'));
    const restoreHome = setMockHome(join(wd, 'home'));
    const path = join(wd, 'AGENTS.md');
    const options = { scope: 'project', installMode: 'legacy', mcpMode: 'none' } as const;
    try {
      await writeFile(path, 'KEEP_PROJECT');
      await runSetupWithCapturedLogs(wd, { ...options, mergeAgents: true });
      const original = await readFile(path, 'utf8');
      const start = '<!-- OMX:MODELS:START -->';
      const end = '<!-- OMX:MODELS:END -->';
      for (const prefix of [start, [OMX_USER_POLICY_START_MARKER, start, 'KEEP_POLICY', end, OMX_USER_POLICY_END_MARKER].join('\n')]) {
        const before = `${prefix}\n${original}`;
        await writeFile(path, before);
        for (const dryRun of [true, false]) {
          await runSetupWithCapturedLogs(wd, { ...options, mergeAgents: false, dryRun });
          assert.ok(await readFile(path, 'utf8') === before);
          await runWithCapturedLogs(wd, () => uninstall({ scope: 'project', keepConfig: true, dryRun }));
          assert.ok(await readFile(path, 'utf8') === before);
        }
      }
    } finally {
      restoreHome();
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('keeps explicit AGENTS.md merge idempotent on repeated runs', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-setup-agents-'));
    const restoreTty = setMockTty(false);
    const home = join(wd, 'home');
    const restoreHome = setMockHome(home);
    try {
      await mkdir(join(wd, '.omx', 'state'), { recursive: true });
      await writeFile(join(wd, 'AGENTS.md'), '# Team Instructions\n\nKeep this custom guidance.\n');

      await runSetupWithCapturedLogs(wd, {
        scope: 'project',
        mergeAgents: true,
      });
      const firstContent = await readFile(join(wd, 'AGENTS.md'), 'utf-8');
      const output = await runSetupWithCapturedLogs(wd, {
        scope: 'project',
        mergeAgents: true,
      });
      const secondContent = await readFile(join(wd, 'AGENTS.md'), 'utf-8');

      assert.equal(secondContent, firstContent);
      assert.ok(secondContent.startsWith('# Team Instructions\n\nKeep this custom guidance.\n'));
      assert.match(output, /AGENTS\.md already up to date in project root\./);
      assert.match(output, /agents_md: updated=0, unchanged=1, backed_up=0, skipped=0, removed=0/);
      assert.equal(countOccurrences(secondContent, OMX_MANAGED_AGENTS_START_MARKER), 1);
      assert.equal(countOccurrences(secondContent, OMX_MANAGED_AGENTS_END_MARKER), 1);
      assert.equal(countOccurrences(secondContent, '# oh-my-codex - Intelligent Multi-Agent Orchestration'), 1);
    } finally {
      restoreHome();
      restoreTty();
      await rm(wd, { recursive: true, force: true });
    }
  });
  it('refreshes stale Conductor denial prose through the owner path and stays idempotent (#3635)', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-setup-agents-'));
    const restoreTty = setMockTty(false);
    const home = join(wd, 'home');
    const restoreHome = setMockHome(home);
    const template = readFileSync(join(process.cwd(), 'templates', 'AGENTS.md'), 'utf-8');
    const staleDenial = /native children are verification\/advice-only/i;
    const reachableWording =
      /may implement, mutate, and report bounded delegated work directly/i;
    const staleProofRequirement =
      /separate host-authenticated caller, parent, and target proof/i;
    try {
      await mkdir(join(wd, '.omx', 'state'), { recursive: true });

      // Pre-#3635 generated output denied ordinary native implementation/reporting (issue #3635).
      const staleGenerated = addGeneratedAgentsMarker(template).replace(
        'Under ordinary native support with inherited permissions, native children may implement, mutate, and report bounded delegated work directly',
        'While a Conductor workflow is active, native children are verification/advice-only',
      );
      const existing = [
        '# Team Instructions',
        '',
        'Keep this custom guidance.',
        '',
        OMX_MANAGED_AGENTS_START_MARKER,
        staleGenerated.trimEnd(),
        OMX_MANAGED_AGENTS_END_MARKER,
        '',
      ].join('\n');
      await writeFile(join(wd, 'AGENTS.md'), existing);
      assert.match(existing, staleDenial);
      const output = await runSetupWithCapturedLogs(wd, {
        scope: 'project',
        mergeAgents: true,
      });
      const agentsContent = await readFile(join(wd, 'AGENTS.md'), 'utf-8');

      assert.match(output, /Merged OMX-managed AGENTS\.md sections into project root\./);
      assert.match(agentsContent, reachableWording);
      assert.doesNotMatch(agentsContent, staleDenial);
      assert.doesNotMatch(agentsContent, staleProofRequirement);
      assert.match(agentsContent, /Keep this custom guidance\./);
      assert.equal(countOccurrences(agentsContent, OMX_MANAGED_AGENTS_START_MARKER), 1);

      const secondOutput = await runSetupWithCapturedLogs(wd, {
        scope: 'project',
        mergeAgents: true,
      });
      const secondContent = await readFile(join(wd, 'AGENTS.md'), 'utf-8');

      assert.equal(secondContent, agentsContent);
      assert.match(secondOutput, /AGENTS\.md already up to date in project root\./);
      assert.doesNotMatch(secondContent, staleDenial);
    } finally {
      restoreHome();
      restoreTty();
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('refreshes the managed model table inside an explicit merged AGENTS.md block', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-setup-agents-'));
    const restoreTty = setMockTty(false);
    const home = join(wd, 'home');
    const restoreHome = setMockHome(home);
    const template = readFileSync(join(process.cwd(), 'templates', 'AGENTS.md'), 'utf-8');
    try {
      await mkdir(join(wd, '.omx', 'state'), { recursive: true });
      const staleManaged = upsertAgentsModelTable(
        addGeneratedAgentsMarker(template),
        {
          frontierModel: 'legacy-frontier',
          frontierAgentModel: 'legacy-frontier',
          sparkModel: 'legacy-spark',
          subagentDefaultModel: 'legacy-frontier',
        },
      );
      const existing = [
        '# Team Instructions',
        '',
        'Keep this custom guidance.',
        '',
        OMX_MANAGED_AGENTS_START_MARKER,
        staleManaged.trimEnd(),
        OMX_MANAGED_AGENTS_END_MARKER,
        '',
      ].join('\n');
      await writeFile(join(wd, 'AGENTS.md'), existing);

      const output = await runSetupWithCapturedLogs(wd, {
        scope: 'project',
        mergeAgents: true,
      });
      const agentsContent = await readFile(join(wd, 'AGENTS.md'), 'utf-8');
      const expectedContext = resolveAgentsModelTableContext(
        await readFile(join(wd, '.codex', 'config.toml'), 'utf-8'),
        { codexHomeOverride: join(wd, '.codex') },
      );

      assert.match(output, /Merged OMX-managed AGENTS\.md sections into project root\./);
      assert.match(agentsContent, /Keep this custom guidance\./);
      assert.match(
        agentsContent,
        new RegExp(`\\| Leader\\/main session \\| config\\.toml root \\| \`${expectedContext.frontierModel}\` \\| high \\|`),
      );
      assert.doesNotMatch(agentsContent, /legacy-frontier/);
      assert.doesNotMatch(agentsContent, /legacy-spark/);
      assert.equal(countOccurrences(agentsContent, OMX_MANAGED_AGENTS_START_MARKER), 1);
    } finally {
      restoreHome();
      restoreTty();
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('skips explicit AGENTS.md merge during an active project session', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-setup-agents-'));
    const restoreTty = setMockTty(true);
    const home = join(wd, 'home');
    const restoreHome = setMockHome(home);
    const existing = '# active session file\n';
    try {
      await mkdir(join(wd, '.omx', 'state'), { recursive: true });
      await writeFile(join(wd, 'AGENTS.md'), existing);
      await writeActiveSessionFixture(wd);


      const output = await runSetupWithCapturedLogs(wd, {
        scope: 'project',
        mergeAgents: true,
      });

      assert.match(output, /WARNING: Active omx session detected/);
      assert.match(output, /Skipping AGENTS\.md overwrite to avoid corrupting runtime overlay\./);
      assert.match(output, /agents_md: updated=0, unchanged=0, backed_up=0, skipped=1, removed=0/);
      assert.equal(await readFile(join(wd, 'AGENTS.md'), 'utf-8'), existing);
      assert.equal(existsSync(join(wd, '.omx', 'backups', 'setup')), false);
      assert.deepEqual(
        JSON.parse(await readFile(join(wd, '.omx', 'setup-scope.json'), 'utf-8')),
        { scope: 'project', mcpMode: 'none', mergeAgents: true },
      );
    } finally {
      restoreHome();
      restoreTty();
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('persists explicit false and clear policies when an active session skips the project AGENTS.md write', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-setup-agents-active-policy-'));
    const restoreTty = setMockTty(false);
    const home = join(wd, 'home');
    const restoreHome = setMockHome(home);
    const existing = '# active session file\n';
    try {
      await mkdir(join(wd, '.omx', 'state'), { recursive: true });
      await writeFile(join(wd, 'AGENTS.md'), existing);
      await writeActiveSessionFixture(wd);

      const statePath = join(wd, '.omx', 'setup-scope.json');

      for (const [mergeAgentsPolicy, expected] of [
        [{ kind: 'set', value: false }, false],
        [{ kind: 'clear' }, undefined],
      ] as const) {
        await writeFile(statePath, JSON.stringify({ scope: 'project', mcpMode: 'none', mergeAgents: true }));
        await runSetupWithCapturedLogs(wd, {
          scope: 'project',
          mergeAgentsPolicy,
        });
        assert.equal(await readFile(join(wd, 'AGENTS.md'), 'utf-8'), existing);
        const persisted = JSON.parse(await readFile(statePath, 'utf-8')) as { mergeAgents?: boolean };
        assert.equal(persisted.mergeAgents, expected);
        assert.equal(Object.hasOwn(persisted, 'mergeAgents'), expected !== undefined);
      }
    } finally {
      restoreHome();
      restoreTty();
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('skips plugin-mode explicit AGENTS.md merge during an active project session', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-setup-plugin-agents-active-'));
    const restoreTty = setMockTty(false);
    const home = join(wd, 'home');
    const restoreHome = setMockHome(home);
    const existing = '# active plugin project file\n';
    try {
      await mkdir(join(wd, '.omx', 'state'), { recursive: true });
      await writeFile(join(wd, 'AGENTS.md'), existing);
      await writeActiveSessionFixture(wd);


      const output = await runSetupWithCapturedLogs(wd, {
        scope: 'project',
        installMode: 'plugin',
        mergeAgents: true,
      });

      assert.match(output, /WARNING: Active omx session detected/);
      assert.match(output, /Skipping AGENTS\.md overwrite to avoid corrupting runtime overlay\./);
      assert.match(output, /Stop the active session first, then re-run setup\./);
      assert.match(output, /agents_md: updated=0, unchanged=0, backed_up=0, skipped=1, removed=0/);
      assert.equal(await readFile(join(wd, 'AGENTS.md'), 'utf-8'), existing);
      assert.deepEqual(
        JSON.parse(await readFile(join(wd, '.omx', 'setup-scope.json'), 'utf-8')),
        { scope: 'project', installMode: 'plugin', mcpMode: 'none', mergeAgents: true },
      );
    } finally {
      restoreHome();
      restoreTty();
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('skips plugin-mode AGENTS defaults during an active project session', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-setup-plugin-agents-active-default-'));
    const restoreTty = setMockTty(true);
    const home = join(wd, 'home');
    const restoreHome = setMockHome(home);
    const existing = '# active plugin project file\n';
    try {
      await mkdir(join(wd, '.omx', 'state'), { recursive: true });
      await writeFile(join(wd, 'AGENTS.md'), existing);
      await writeActiveSessionFixture(wd);


      const output = await runSetupWithCapturedLogs(wd, {
        scope: 'project',
        installMode: 'plugin',
        force: true,
        pluginDeveloperInstructionsPrompt: async () => false,
      });

      assert.match(output, /WARNING: Active omx session detected/);
      assert.match(output, /Skipping AGENTS\.md overwrite to avoid corrupting runtime overlay\./);
      assert.match(output, /Stop the active session first, then re-run setup\./);
      assert.match(output, /agents_md: updated=0, unchanged=0, backed_up=0, skipped=1, removed=0/);
      assert.equal(await readFile(join(wd, 'AGENTS.md'), 'utf-8'), existing);
    } finally {
      restoreHome();
      restoreTty();
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('skips overwrite when confirmation is declined', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-setup-agents-'));
    const restoreTty = setMockTty(true);
    const home = join(wd, 'home');
    const restoreHome = setMockHome(home);
    const existing = '# keep this agents file\n';
    try {
      await mkdir(join(wd, '.omx', 'state'), { recursive: true });
      await writeFile(join(wd, 'AGENTS.md'), existing);

      const output = await runSetupWithCapturedLogs(wd, {
        scope: 'project',
        agentsOverwritePrompt: async () => false,
      });

      assert.match(output, /Skipped AGENTS\.md overwrite/);
      assert.match(output, /agents_md: updated=0, unchanged=0, backed_up=0, skipped=1, removed=0/);
      assert.equal(await readFile(join(wd, 'AGENTS.md'), 'utf-8'), existing);
      assert.equal(existsSync(join(wd, '.omx', 'backups', 'setup')), false);
    } finally {
      restoreHome();
      restoreTty();
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('skips overwrite during active session under refresh-first defaults', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-setup-agents-'));
    const restoreTty = setMockTty(true);
    const home = join(wd, 'home');
    const restoreHome = setMockHome(home);
    const existing = '# active session file\n';
    try {
      await mkdir(join(wd, '.omx', 'state'), { recursive: true });
      await writeFile(join(wd, 'AGENTS.md'), existing);
      await writeActiveSessionFixture(wd);

      const output = await runSetupWithCapturedLogs(wd, {
        scope: 'project',
      });

      assert.match(output, /WARNING: Active omx session detected/);
      assert.match(output, /Skipping AGENTS\.md overwrite to avoid corrupting runtime overlay\./);
      assert.match(output, /Stop the active session first, then re-run setup\./);
      assert.match(output, /agents_md: updated=0, unchanged=0, backed_up=0, skipped=1, removed=0/);
      assert.equal(await readFile(join(wd, 'AGENTS.md'), 'utf-8'), existing);
      assert.equal(existsSync(join(wd, '.omx', 'backups', 'setup')), false);
    } finally {
      restoreHome();
      restoreTty();
      await rm(wd, { recursive: true, force: true });
    }
  });
});
