import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs, { copyFile, mkdtemp, mkdir, readFile, readlink, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { PassThrough } from 'node:stream';
import { renderAgentsTemplate, setup } from '../setup.js';
import { writeSessionStart } from '../../hooks/session.js';
import {
  addGeneratedAgentsMarker,
  agentsGuidanceRecordPath,
  classifyAgentsFile,
  managedAgentsDigest,
  OMX_MANAGED_AGENTS_END_MARKER,
  OMX_MANAGED_AGENTS_START_MARKER,
  OMX_USER_POLICY_END_MARKER,
  OMX_USER_POLICY_START_MARKER,
  serializeAgentsGuidanceRecord,
} from '../../utils/agents-md.js';
import { OMX_MODELS_END_MARKER, OMX_MODELS_START_MARKER, resolveAgentsModelTableContext, upsertAgentsModelTable } from '../../utils/agents-model-table.js';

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
  const previousCwd = process.cwd();
  const logs: string[] = [];
  const originalLog = console.log;
  process.chdir(cwd);
  console.log = (...args: unknown[]) => {
    logs.push(args.map((arg) => String(arg)).join(' '));
  };
  try {
    await setup({
      installModePrompt: async (defaultMode) => defaultMode,
      modelUpgradePrompt: async () => false,
      ...options,
    });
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
    const template = renderAgentsTemplate(
      readFileSync(join(process.cwd(), 'templates', 'AGENTS.md'), 'utf-8'),
      'project',
      'legacy',
      'enabled',
    ).markdown;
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

      assert.match(output, /Refreshed AGENTS\.md model capability table in project root\./);
      assert.doesNotMatch(output, /Skipped AGENTS\.md overwrite/);
      assert.match(
        agentsContent,
        new RegExp(`\\| Leader\\/main session \\| config\\.toml root \\| \`${expectedContext.frontierModel}\` \\| medium \\|`),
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
      const baseline = serializeAgentsGuidanceRecord(existing, 'project');
      assert.ok(baseline);
      await writeFile(join(wd, '.omx', 'agents-guidance.json'), baseline);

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
        new RegExp(`\\| Leader\\/main session \\| config\\.toml root \\| \`${expectedContext.frontierModel}\` \\| medium \\|`),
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
      const existing = [
        '# Team Instructions',
        '',
        'Keep this custom guidance.',
        '',
        '<!-- OMX:MODELS:START -->',
        '## Model Capability Table',
        '',
        '| Role | Model | Reasoning Effort | Use Case |',
        '| --- | --- | --- | --- |',
        '| Leader/main session | config.toml root | `legacy-frontier` | high | stale |',
        '<!-- OMX:MODELS:END -->',
        '',
        'Footer guidance stays user-owned.',
      ].join('\n');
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
        new RegExp(`\\| Leader\\/main session \\| config\\.toml root \\| \`${expectedContext.frontierModel}\` \\| medium \\|`),
      );
      assert.doesNotMatch(agentsContent, /legacy-frontier/);
      assert.doesNotMatch(agentsContent, /<!-- omx:generated:agents-md -->/);
    } finally {
      restoreHome();
      restoreTty();
      await rm(wd, { recursive: true, force: true });
    }
  });

  for (const installMode of ['legacy', 'plugin'] as const) {
    it(`does not duplicate an explicit model table when merging ${installMode}-mode AGENTS guidance`, async () => {
      const wd = await realpath(await mkdtemp(join(tmpdir(), 'omx-setup-agents-merge-model-')));
      const restoreTty = setMockTty(false);
      const home = join(wd, 'home');
      const restoreHome = setMockHome(home);
      try {
        await mkdir(join(wd, '.omx', 'state'), { recursive: true });
        const agentsPath = join(wd, 'AGENTS.md');
        const existing = [
          '# Team Instructions',
          '',
          'Keep this custom guidance.',
          '',
          OMX_MODELS_START_MARKER,
          '## Model Capability Table',
          '',
          '| Role | Tier | Model | Reasoning Effort | Use Case |',
          '| --- | --- | --- | --- | --- |',
          '| Leader/main session | config.toml root | `legacy-frontier` | high | stale |',
          OMX_MODELS_END_MARKER,
          '',
          'Footer guidance stays user-owned.',
          '',
        ].join('\n');
        await writeFile(agentsPath, existing);
        const options = {
          scope: 'project',
          installMode,
          teamMode: 'enabled',
          mergeAgents: true,
        } as const;

        const output = await runSetupWithCapturedLogs(wd, options);
        const agentsContent = await readFile(agentsPath, 'utf-8');
        const expectedContext = resolveAgentsModelTableContext(
          await readFile(join(wd, '.codex', 'config.toml'), 'utf-8'),
          { codexHomeOverride: join(wd, '.codex') },
        );

        assert.match(output, /Merged/);
        assert.equal(countOccurrences(agentsContent, OMX_MODELS_START_MARKER), 1);
        assert.equal(countOccurrences(agentsContent, OMX_MODELS_END_MARKER), 1);
        assert.equal(countOccurrences(agentsContent, OMX_MANAGED_AGENTS_START_MARKER), 1);
        assert.equal(countOccurrences(agentsContent, OMX_MANAGED_AGENTS_END_MARKER), 1);
        assert.match(agentsContent, /Keep this custom guidance\./);
        assert.match(agentsContent, /Footer guidance stays user-owned\./);
        assert.match(
          agentsContent,
          new RegExp(`\\| Leader\\/main session \\| config\\.toml root \\| \`${expectedContext.frontierModel}\` \\|`),
        );
        assert.doesNotMatch(agentsContent, /legacy-frontier/);
        const recordPath = join(wd, '.omx', 'agents-guidance.json');
        assert.equal(existsSync(recordPath), true);

        const secondOutput = await runSetupWithCapturedLogs(wd, options);
        assert.equal(await readFile(agentsPath, 'utf-8'), agentsContent);
        assert.match(secondOutput, /already up to date/);
      } finally {
        restoreHome();
        restoreTty();
        await rm(wd, { recursive: true, force: true });
      }
    });
  }

  it('does not duplicate a detached model table when refreshing a managed AGENTS block', async () => {
    const wd = await realpath(await mkdtemp(join(tmpdir(), 'omx-setup-agents-refresh-model-')));
    const restoreTty = setMockTty(false);
    const home = join(wd, 'home');
    const restoreHome = setMockHome(home);
    try {
      await mkdir(join(wd, '.omx', 'state'), { recursive: true });
      const agentsPath = join(wd, 'AGENTS.md');
      const existing = [
        '# Team Instructions',
        '',
        'Keep this custom guidance.',
        '',
        OMX_MODELS_START_MARKER,
        '## Model Capability Table',
        '',
        '| Role | Tier | Model | Reasoning Effort | Use Case |',
        '| --- | --- | --- | --- | --- |',
        '| Leader/main session | config.toml root | `legacy-frontier` | high | stale |',
        OMX_MODELS_END_MARKER,
        '',
        OMX_MANAGED_AGENTS_START_MARKER,
        'OLD_GUIDANCE',
        OMX_MANAGED_AGENTS_END_MARKER,
        '',
        'Footer guidance stays user-owned.',
        '',
      ].join('\n');
      await writeFile(agentsPath, existing);
      const recordPath = join(wd, '.omx', 'agents-guidance.json');
      const baseline = serializeAgentsGuidanceRecord(existing, 'project');
      assert.ok(baseline);
      await writeFile(recordPath, baseline);

      await runSetupWithCapturedLogs(wd, {
        scope: 'project',
        installMode: 'legacy',
        teamMode: 'disabled',
      });
      const agentsContent = await readFile(agentsPath, 'utf-8');

      assert.equal(countOccurrences(agentsContent, OMX_MODELS_START_MARKER), 1);
      assert.equal(countOccurrences(agentsContent, OMX_MODELS_END_MARKER), 1);
      assert.equal(countOccurrences(agentsContent, OMX_MANAGED_AGENTS_START_MARKER), 1);
      assert.equal(countOccurrences(agentsContent, OMX_MANAGED_AGENTS_END_MARKER), 1);
      assert.match(agentsContent, /Keep this custom guidance\./);
      assert.match(agentsContent, /Footer guidance stays user-owned\./);
      assert.doesNotMatch(agentsContent, /legacy-frontier/);
      assert.doesNotMatch(agentsContent, /OLD_GUIDANCE/);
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

  it('prompts once for new plugin AGENTS defaults and skips the prompt when content is unchanged', async () => {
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

      assert.equal(defaultsPromptCalls, 1);
      assert.equal(overwritePromptCalls, 0);
      assert.match(newOutput, /agents_md: updated=1, unchanged=0, backed_up=0, skipped=0, removed=0/);
      assert.match(unchangedOutput, /Plugin-mode AGENTS\.md defaults already up to date/);
      assert.match(unchangedOutput, /agents_md: updated=0, unchanged=1, backed_up=0, skipped=0, removed=0/);
      assert.equal(await readFile(codexAgentsPath, 'utf-8'), firstContent);
      assert.equal(existsSync(join(home, '.codex', '.AGENTS.md.bkup')), false);
    } finally {
      restoreHome();
      restoreTty();
      await rm(wd, { recursive: true, force: true });
    }
  });

  for (const scope of ['user', 'project'] as const) {
    it(`does not prompt when ${scope}-scope plugin AGENTS defaults are already up to date`, async () => {
      const wd = await mkdtemp(join(tmpdir(), `omx-setup-plugin-agents-unchanged-${scope}-`));
      const restoreTty = setMockTty(true);
      const home = join(wd, 'home');
      const restoreHome = setMockHome(home);
      const agentsPath = scope === 'project' ? join(wd, 'AGENTS.md') : join(home, '.codex', 'AGENTS.md');
      try {
        await mkdir(join(wd, '.omx', 'state'), { recursive: true });
        const baseOptions = {
          scope,
          installMode: 'plugin' as const,
          persistedSetupReviewPrompt: async () => 'keep' as const,
          pluginDeveloperInstructionsPrompt: async () => false,
        };
        await runSetupWithCapturedLogs(wd, {
          ...baseOptions,
          pluginAgentsMdPrompt: async () => true,
        });
        const generated = await readFile(agentsPath, 'utf-8');
        let promptCalls = 0;

        const output = await runSetupWithCapturedLogs(wd, {
          ...baseOptions,
          pluginAgentsMdPrompt: async () => {
            promptCalls += 1;
            return true;
          },
        });

        assert.equal(promptCalls, 0);
        assert.match(output, /Plugin-mode AGENTS\.md defaults already up to date/);
        assert.match(output, /agents_md: updated=0, unchanged=1, backed_up=0, skipped=0, removed=0/);
        assert.equal(await readFile(agentsPath, 'utf-8'), generated);
      } finally {
        restoreHome();
        restoreTty();
        await rm(wd, { recursive: true, force: true });
      }
    });

    it(`prompts once when ${scope}-scope plugin AGENTS defaults differ from existing content`, async () => {
      const wd = await mkdtemp(join(tmpdir(), `omx-setup-plugin-agents-diff-${scope}-`));
      const restoreTty = setMockTty(true);
      const home = join(wd, 'home');
      const restoreHome = setMockHome(home);
      const agentsPath = scope === 'project' ? join(wd, 'AGENTS.md') : join(home, '.codex', 'AGENTS.md');
      const existing = '# Local AGENTS guidance\n\nKeep this content.\n';
      let promptCalls = 0;
      try {
        await mkdir(join(wd, '.omx', 'state'), { recursive: true });
        await mkdir(join(agentsPath, '..'), { recursive: true });
        await writeFile(agentsPath, existing);

        const output = await runSetupWithCapturedLogs(wd, {
          scope,
          installMode: 'plugin',
          persistedSetupReviewPrompt: async () => 'keep',
          pluginDeveloperInstructionsPrompt: async () => false,
          pluginAgentsMdPrompt: async () => {
            promptCalls += 1;
            return false;
          },
        });

        assert.equal(promptCalls, 1);
        assert.match(output, /Plugin-mode AGENTS\.md defaults not selected/);
        assert.match(output, /agents_md: updated=0, unchanged=0, backed_up=0, skipped=1, removed=0/);
        assert.equal(await readFile(agentsPath, 'utf-8'), existing);
      } finally {
        restoreHome();
        restoreTty();
        await rm(wd, { recursive: true, force: true });
      }
    });
  }

  it('refreshes generated-only plugin AGENTS model-table drift without prompting while user edits still prompt', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-setup-plugin-agents-model-drift-'));
    const restoreTty = setMockTty(true);
    const home = join(wd, 'home');
    const restoreHome = setMockHome(home);
    const codexAgentsPath = join(home, '.codex', 'AGENTS.md');
    const configPath = join(home, '.codex', 'config.toml');
    const recordPath = agentsGuidanceRecordPath(codexAgentsPath);
    const baseOptions = {
      scope: 'user' as const,
      installMode: 'plugin' as const,
      persistedSetupReviewPrompt: async () => 'keep' as const,
      pluginDeveloperInstructionsPrompt: async () => false,
    };
    try {
      await mkdir(join(wd, '.omx', 'state'), { recursive: true });
      await mkdir(join(home, '.codex'), { recursive: true });
      await writeFile(configPath, 'model_reasoning_effort = "xhigh"\n');
      await runSetupWithCapturedLogs(wd, {
        ...baseOptions,
        pluginAgentsMdPrompt: async () => true,
      });
      const generated = await readFile(codexAgentsPath, 'utf-8');
      assert.match(generated, /\| Leader\/main session \| config\.toml root \| `[^`]+` \| xhigh \|/);

      await writeFile(configPath, 'model_reasoning_effort = "high"\n');
      let promptCalls = 0;
      const refreshOutput = await runSetupWithCapturedLogs(wd, {
        ...baseOptions,
        pluginAgentsMdPrompt: async () => {
          promptCalls += 1;
          return false;
        },
      });
      const refreshed = await readFile(codexAgentsPath, 'utf-8');
      const outsideModelTable = (content: string) =>
        content.replace(/<!-- OMX:MODELS:START -->[\s\S]*?<!-- OMX:MODELS:END -->/, '<model-table>');

      assert.equal(promptCalls, 0);
      assert.match(refreshOutput, /Refreshed plugin-mode AGENTS\.md model capability table in/);
      assert.match(refreshOutput, /agents_md: updated=1, unchanged=0, backed_up=1, skipped=0, removed=0/);
      assert.match(refreshed, /\| Leader\/main session \| config\.toml root \| `[^`]+` \| high \|/);
      assert.doesNotMatch(refreshed, /\| Leader\/main session \| config\.toml root \| `[^`]+` \| xhigh \|/);
      assert.equal(outsideModelTable(refreshed), outsideModelTable(generated));

      const edited = `${refreshed}\nCustom user guidance stays.\n`;
      await writeFile(codexAgentsPath, edited);
      const editedRecord = serializeAgentsGuidanceRecord(edited, 'user');
      assert.ok(editedRecord);
      await writeFile(recordPath, editedRecord);
      await writeFile(configPath, 'model_reasoning_effort = "medium"\n');
      const editedOutput = await runSetupWithCapturedLogs(wd, {
        ...baseOptions,
        pluginAgentsMdPrompt: async () => {
          promptCalls += 1;
          return false;
        },
      });

      assert.equal(promptCalls, 1);
      assert.equal(await readFile(codexAgentsPath, 'utf-8'), edited);
      assert.match(editedOutput, /Plugin-mode AGENTS\.md defaults not selected/);
      assert.match(editedOutput, /agents_md: updated=0, unchanged=0, backed_up=0, skipped=1, removed=0/);
    } finally {
      restoreHome();
      restoreTty();
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('refreshes baseline-less plugin AGENTS model-table provider drift without a conflict', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-setup-plugin-agents-provider-drift-'));
    const restoreTty = setMockTty(true);
    const home = join(wd, 'home');
    const restoreHome = setMockHome(home);
    const codexAgentsPath = join(home, '.codex', 'AGENTS.md');
    const configPath = join(home, '.codex', 'config.toml');
    const recordPath = agentsGuidanceRecordPath(codexAgentsPath);
    const baseOptions = {
      scope: 'user' as const,
      installMode: 'plugin' as const,
      persistedSetupReviewPrompt: async () => 'keep' as const,
      pluginDeveloperInstructionsPrompt: async () => false,
    };
    try {
      await mkdir(join(wd, '.omx', 'state'), { recursive: true });
      await mkdir(join(home, '.codex'), { recursive: true });
      await writeFile(configPath, 'model = "gpt-6.2-sol"\n');
      await runSetupWithCapturedLogs(wd, {
        ...baseOptions,
        pluginAgentsMdPrompt: async () => true,
      });
      const generated = await readFile(codexAgentsPath, 'utf-8');
      assert.match(generated, /Auto-generated by `omx setup` from the current `config\.toml`/);

      await rm(recordPath);
      const currentConfig = await readFile(configPath, 'utf-8');
      await writeFile(configPath, `model_provider = "openrouter"\n${currentConfig}`);
      let promptCalls = 0;
      const output = await runSetupWithCapturedLogs(wd, {
        ...baseOptions,
        pluginAgentsMdPrompt: async () => {
          promptCalls += 1;
          return false;
        },
      });
      const refreshed = await readFile(codexAgentsPath, 'utf-8');

      assert.equal(promptCalls, 0);
      assert.doesNotMatch(output, /Local edits detected/);
      assert.match(output, /Refreshed plugin-mode AGENTS\.md model capability table in/);
      assert.match(refreshed, /Auto-generated by `omx setup`\. Native roles inherit the custom provider’s effective model/);
      assert.equal(existsSync(`${codexAgentsPath}.bak`), false);
      assert.equal(existsSync(recordPath), true);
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

  for (const scope of ['user', 'project'] as const) {
    it(`preserves user text outside managed sections during ${scope}-scope plugin defaults refresh`, async () => {
      const wd = await mkdtemp(join(tmpdir(), `omx-setup-plugin-managed-wrapper-${scope}-`));
      const restoreTty = setMockTty(false);
      const home = join(wd, 'home');
      const restoreHome = setMockHome(home);
      try {
        await mkdir(join(wd, '.omx', 'state'), { recursive: true });
        const baseOptions = {
          scope,
          installMode: 'plugin' as const,
          teamMode: 'enabled' as const,
          pluginDeveloperInstructionsPrompt: async () => false,
        };
        await runSetupWithCapturedLogs(wd, baseOptions);
        const agentsPath = scope === 'project' ? join(wd, 'AGENTS.md') : join(home, '.codex', 'AGENTS.md');
        const generated = await readFile(agentsPath, 'utf-8');
        const wrapped = [
          '# Repository-local instructions',
          '',
          'Keep this user wrapper.',
          '',
          OMX_MANAGED_AGENTS_START_MARKER,
          generated.trimEnd(),
          OMX_MANAGED_AGENTS_END_MARKER,
          '',
          'Footer guidance stays user-owned.',
          '',
        ].join('\n');
        await writeFile(agentsPath, wrapped);
        const recordPath = agentsGuidanceRecordPath(agentsPath);
        await mkdir(dirname(recordPath), { recursive: true });
        const baseline = serializeAgentsGuidanceRecord(wrapped, scope);
        assert.ok(baseline);
        await writeFile(recordPath, baseline);

        await runSetupWithCapturedLogs(wd, { ...baseOptions, teamMode: 'disabled' });

        const refreshed = await readFile(agentsPath, 'utf-8');
        assert.match(refreshed, /Keep this user wrapper\./);
        assert.match(refreshed, /Footer guidance stays user-owned\./);
        assert.match(refreshed, new RegExp(OMX_MANAGED_AGENTS_START_MARKER));
        assert.match(refreshed, new RegExp(OMX_MANAGED_AGENTS_END_MARKER));
        assert.doesNotMatch(refreshed, /\$team/);
      } finally {
        restoreHome();
        restoreTty();
        await rm(wd, { recursive: true, force: true });
      }
    });
  }

  for (const scope of ['user', 'project'] as const) {
    it(`preserves user wrapper around a detached model table during ${scope}-scope plugin refresh`, async () => {
      const wd = await realpath(await mkdtemp(join(tmpdir(), `omx-setup-plugin-detached-model-${scope}-`)));
      const restoreTty = setMockTty(false);
      const home = join(wd, 'home');
      const restoreHome = setMockHome(home);
      try {
        await mkdir(join(wd, '.omx', 'state'), { recursive: true });
        await runSetupWithCapturedLogs(wd, {
          scope,
          installMode: 'legacy',
          teamMode: 'disabled',
        });
        const agentsPath = scope === 'project' ? join(wd, 'AGENTS.md') : join(home, '.codex', 'AGENTS.md');
        const generated = await readFile(agentsPath, 'utf-8');
        const modelBlock = generated.match(/<!-- OMX:MODELS:START -->[\s\S]*?<!-- OMX:MODELS:END -->/)?.[0];
        assert.ok(modelBlock);
        const policyBlock = `${OMX_USER_POLICY_START_MARKER}\nKeep this durable policy.\n${OMX_USER_POLICY_END_MARKER}`;
        const wrapper = `# Repository-local instructions\n\nKeep this user wrapper.\n\n${policyBlock}\n\n`;
        const footer = `\n\nFooter guidance stays user-owned.\n`;
        await writeFile(agentsPath, `${wrapper}${modelBlock}${footer}`);
        await rm(agentsGuidanceRecordPath(agentsPath), { force: true });

        const output = await runSetupWithCapturedLogs(wd, {
          scope,
          installMode: 'plugin',
          teamMode: 'enabled',
          pluginAgentsMdPrompt: async () => true,
          pluginDeveloperInstructionsPrompt: async () => false,
        });

        const refreshed = await readFile(agentsPath, 'utf-8');
        assert.ok(refreshed.startsWith(wrapper));
        assert.ok(refreshed.endsWith(footer));
        assert.equal(refreshed.split(policyBlock).length, 2);
        assert.equal(refreshed.split(OMX_MODELS_START_MARKER).length, 2);
        assert.equal(refreshed.split(OMX_MODELS_END_MARKER).length, 2);
        assert.match(refreshed, /\| `team-executor` \|/);
        assert.equal(refreshed.includes(OMX_MANAGED_AGENTS_START_MARKER), false);
        assert.match(output, /agents_md: updated=1/);
      } finally {
        restoreHome();
        restoreTty();
        await rm(wd, { recursive: true, force: true });
      }
    });
  }
  it('preserves a user wrapper around a standalone model table during plugin-mode defaults refresh', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-setup-plugin-wrapper-model-'));
    const restoreTty = setMockTty(false);
    const home = join(wd, 'home');
    const restoreHome = setMockHome(home);
    try {
      await mkdir(join(wd, '.omx', 'state'), { recursive: true });
      const agentsPath = join(wd, 'AGENTS.md');
      const stale = upsertAgentsModelTable(
        '# Repository-local instructions\n\nKeep this user wrapper.\n\n',
        {
          frontierModel: 'stale-frontier',
          frontierAgentModel: 'stale-frontier',
          sparkModel: 'stale-spark',
          subagentDefaultModel: 'stale-frontier',
        },
      );
      const existing = `${stale.trimEnd()}\n\nFooter guidance stays user-owned.\n`;
      await writeFile(agentsPath, existing);
      const recordPath = agentsGuidanceRecordPath(agentsPath);
      await mkdir(dirname(recordPath), { recursive: true });
      const baseline = serializeAgentsGuidanceRecord(existing, 'project');
      assert.ok(baseline);
      await writeFile(recordPath, baseline);

      await runSetupWithCapturedLogs(wd, {
        scope: 'project',
        installMode: 'plugin',
        teamMode: 'enabled',
        pluginDeveloperInstructionsPrompt: async () => false,
        pluginAgentsMdPrompt: async () => true,
      });

      const refreshed = await readFile(agentsPath, 'utf-8');
      const expectedContext = resolveAgentsModelTableContext(
        await readFile(join(wd, '.codex', 'config.toml'), 'utf-8'),
        { codexHomeOverride: join(wd, '.codex') },
      );
      assert.match(refreshed, /Keep this user wrapper\./);
      assert.match(refreshed, /Footer guidance stays user-owned\./);
      assert.ok(
        refreshed.includes(`| Leader/main session | config.toml root | \`${expectedContext.frontierModel}\` |`),
      );
      assert.doesNotMatch(refreshed, /stale-frontier/);
      assert.doesNotMatch(refreshed, /<!-- omx:generated:agents-md -->/);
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
  it('preserves CRLF user guidance byte-for-byte when merging managed sections', async () => {
    const wd = await realpath(await mkdtemp(join(tmpdir(), 'omx-setup-agents-crlf-')));
    const restoreTty = setMockTty(false);
    const home = join(wd, 'home');
    const restoreHome = setMockHome(home);
    const existing = '# Team Instructions\r\n\r\nKeep this custom guidance.  \r\n';
    try {
      await mkdir(join(wd, '.omx', 'state'), { recursive: true });
      await writeFile(join(wd, 'AGENTS.md'), existing);

      const options = { scope: 'project', installMode: 'legacy', teamMode: 'disabled', mergeAgents: true } as const;
      await runSetupWithCapturedLogs(wd, options);
      const merged = await readFile(join(wd, 'AGENTS.md'), 'utf-8');

      assert.ok(merged.startsWith(existing));
      assert.ok(merged.includes(`\r\n${OMX_MANAGED_AGENTS_START_MARKER}\r\n`));
      assert.equal(/(^|[^\r])\n/.test(merged), false, 'inserted guidance should keep CRLF line endings');

      await runSetupWithCapturedLogs(wd, options);
      assert.equal(await readFile(join(wd, 'AGENTS.md'), 'utf-8'), merged);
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
      const baseline = serializeAgentsGuidanceRecord(existing, 'project');
      assert.ok(baseline);
      await writeFile(join(wd, '.omx', 'agents-guidance.json'), baseline);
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
      const baseline = serializeAgentsGuidanceRecord(existing, 'project');
      assert.ok(baseline);
      await writeFile(join(wd, '.omx', 'agents-guidance.json'), baseline);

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
        new RegExp(`\\| Leader\\/main session \\| config\\.toml root \\| \`${expectedContext.frontierModel}\` \\| medium \\|`),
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

  it('refreshes only the explicit OMX-owned model block in a user-authored AGENTS.md when Team mode is disabled', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-setup-agents-team-disabled-model-'));
    const restoreTty = setMockTty(false);
    const home = join(wd, 'home');
    const restoreHome = setMockHome(home);
    try {
      await mkdir(join(wd, '.omx', 'state'), { recursive: true });
      const existing = [
        '# Team Instructions',
        '',
        'Keep this custom guidance.',
        '',
        '<!-- OMX:MODELS:START -->',
        '## Model Capability Table',
        '',
        '| Role | Model | Reasoning Effort | Use Case |',
        '| --- | --- | --- | --- |',
        '| Leader/main session | config.toml root | `legacy-frontier` | high | stale |',
        '<!-- OMX:MODELS:END -->',
        '',
        'Footer guidance stays user-owned.',
      ].join('\n');
      await writeFile(join(wd, 'AGENTS.md'), existing);

      const output = await runSetupWithCapturedLogs(wd, {
        scope: 'project',
        installMode: 'legacy',
        teamMode: 'disabled',
      });

      const agentsContent = await readFile(join(wd, 'AGENTS.md'), 'utf-8');
      const expectedContext = resolveAgentsModelTableContext(
        await readFile(join(wd, '.codex', 'config.toml'), 'utf-8'),
        { codexHomeOverride: join(wd, '.codex') },
      );

      assert.match(output, /Refreshed AGENTS\.md model capability table in project root\./);
      assert.match(agentsContent, /^# Team Instructions/);
      assert.match(agentsContent, /Keep this custom guidance\./);
      assert.match(agentsContent, /Footer guidance stays user-owned\./);
      assert.match(
        agentsContent,
        new RegExp(`\\| Leader\\/main session \\| config\\.toml root \\| \`${expectedContext.frontierModel}\` \\| medium \\|`),
      );
      assert.doesNotMatch(agentsContent, /legacy-frontier/);
      assert.equal(countOccurrences(agentsContent, '<!-- OMX:MODELS:START -->'), 1);
      assert.equal(countOccurrences(agentsContent, OMX_MANAGED_AGENTS_START_MARKER), 0);
      assert.doesNotMatch(agentsContent, /<!-- omx:generated:agents-md -->/);
    } finally {
      restoreHome();
      restoreTty();
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('refreshes only the live model table when AGENTS.md contains fenced marker examples', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-setup-agents-fenced-model-markers-'));
    const restoreTty = setMockTty(false);
    const home = join(wd, 'home');
    const restoreHome = setMockHome(home);
    try {
      await mkdir(join(wd, '.omx', 'state'), { recursive: true });
      const fencedManaged = [
        '```md',
        OMX_MANAGED_AGENTS_START_MARKER,
        'FENCED_MANAGED_EXAMPLE',
        OMX_MANAGED_AGENTS_END_MARKER,
        '```',
      ].join('\n');
      const fencedModel = [
        '```md',
        OMX_MODELS_START_MARKER,
        'FENCED_MODEL_EXAMPLE',
        OMX_MODELS_END_MARKER,
        '```',
      ].join('\n');
      const existing = [
        '# Team Instructions',
        '',
        'Keep this custom guidance.',
        '',
        fencedManaged,
        '',
        fencedModel,
        '',
        OMX_MODELS_START_MARKER,
        '| Role | Model | Reasoning Effort | Use Case |',
        '| --- | --- | --- | --- |',
        '| Leader/main session | config.toml root | `legacy-frontier` | high | stale |',
        OMX_MODELS_END_MARKER,
        '',
        'Footer guidance stays user-owned.',
      ].join('\n');
      await writeFile(join(wd, 'AGENTS.md'), existing);

      const output = await runSetupWithCapturedLogs(wd, {
        scope: 'project',
        installMode: 'legacy',
        teamMode: 'disabled',
      });

      const agentsContent = await readFile(join(wd, 'AGENTS.md'), 'utf-8');
      const expectedContext = resolveAgentsModelTableContext(
        await readFile(join(wd, '.codex', 'config.toml'), 'utf-8'),
        { codexHomeOverride: join(wd, '.codex') },
      );
      assert.match(output, /Refreshed AGENTS\.md model capability table in project root\./);
      assert.ok(agentsContent.includes(fencedManaged));
      assert.ok(agentsContent.includes(fencedModel));
      assert.match(agentsContent, /^# Team Instructions/);
      assert.match(agentsContent, /Keep this custom guidance\./);
      assert.match(agentsContent, /Footer guidance stays user-owned\./);
      assert.doesNotMatch(agentsContent, /legacy-frontier/);
      assert.match(
        agentsContent,
        new RegExp(`\\| Leader\\/main session \\| config\\.toml root \\| \`${expectedContext.frontierModel}\` \\|`),
      );
      const classification = classifyAgentsFile(agentsContent);
      assert.equal(classification.managedRegionCount, 0);
      assert.equal(classification.modelRegionCount, 1);
      assert.match(
        agentsContent.slice(
          classification.modelRegions[0].start,
          classification.modelRegions[0].end,
        ),
        /## Model Capability Table/,
      );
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

  for (const scope of ['user', 'project'] as const) {
    const modes = [
      { name: 'legacy', options: { installMode: 'legacy', teamMode: 'disabled' } },
      { name: 'legacy merge', options: { installMode: 'legacy', teamMode: 'disabled', mergeAgents: true } },
      { name: 'plugin defaults', options: { installMode: 'plugin', force: true, pluginDeveloperInstructionsPrompt: async () => false } },
      { name: 'plugin merge', options: { installMode: 'plugin', mergeAgents: true } },
    ] as const;
    for (const mode of modes) {
      it(`preserves malformed USER:OMX:POLICY in ${scope}-scope AGENTS.md during ${mode.name} setup`, async () => {
        const wd = await mkdtemp(join(tmpdir(), `omx-setup-${scope}-malformed-policy-`));
        const restoreTty = setMockTty(false);
        const home = join(wd, 'home');
        const restoreHome = setMockHome(home);
        try {
          await mkdir(join(wd, '.omx', 'state'), { recursive: true });
          const agentsPath = scope === 'project'
            ? join(wd, 'AGENTS.md')
            : join(home, '.codex', 'AGENTS.md');
          await mkdir(join(agentsPath, '..'), { recursive: true });
          const original = [
            '# Locally owned guidance',
            '<!-- omx:generated:agents-md -->',
            '# oh-my-codex - Intelligent Multi-Agent Orchestration',
            'AGENTS.md is the top-level operating contract for the workspace.',
            OMX_USER_POLICY_START_MARKER,
            'private-rule-4523',
          ].join('\n');
          await writeFile(agentsPath, original);

          for (const dryRun of [true, false]) {
            const warnings: string[] = [];
            const originalWarn = console.warn;
            console.warn = (...args: unknown[]) => {
              warnings.push(args.map(String).join(' '));
            };
            let output = '';
            try {
              output = await runSetupWithCapturedLogs(wd, {
                scope,
                ...mode.options,
                dryRun,
              });
            } finally {
              console.warn = originalWarn;
            }
            const combined = `${output}\n${warnings.join('\n')}`;
            assert.equal(await readFile(agentsPath, 'utf-8'), original);
            assert.ok(combined.includes(agentsPath), combined);
            assert.match(combined, /Malformed USER:OMX:POLICY \(missing END\)/);
            assert.match(combined, /Back up the file and pair each START with one END/);
            assert.doesNotMatch(combined, /private-rule-4523/);
            assert.match(output, /agents_md: updated=0, unchanged=0, backed_up=0, skipped=1, removed=0/);
          }
        } finally {
          restoreHome();
          restoreTty();
          await rm(wd, { recursive: true, force: true });
        }
      });
    }
  }

	for (const scope of ['user', 'project'] as const) {
	  it(`preserves malformed OMX:AGENTS boundaries in ${scope}-scope plugin-mode AGENTS.md defaults`, async () => {
	    const wd = await mkdtemp(join(tmpdir(), `omx-setup-${scope}-plugin-malformed-managed-`));
	    const restoreTty = setMockTty(false);
	    const home = join(wd, 'home');
	    const restoreHome = setMockHome(home);
	    try {
	      await mkdir(join(wd, '.omx', 'state'), { recursive: true });
	      const agentsPath = scope === 'project'
	        ? join(wd, 'AGENTS.md')
	        : join(home, '.codex', 'AGENTS.md');
	      await mkdir(join(agentsPath, '..'), { recursive: true });
	      const original = [
	        '# Locally owned guidance',
	        '<!-- omx:generated:agents-md -->',
	        '# oh-my-codex - Intelligent Multi-Agent Orchestration',
	        'AGENTS.md is the top-level operating contract for the workspace.',
	        OMX_MANAGED_AGENTS_START_MARKER,
	        OMX_USER_POLICY_START_MARKER,
	        'private-rule-4523',
	        OMX_USER_POLICY_END_MARKER,
	      ].join('\n');
	      await writeFile(agentsPath, original);

	      for (const dryRun of [true, false]) {
	        const warnings: string[] = [];
	        const originalWarn = console.warn;
	        console.warn = (...args: unknown[]) => {
	          warnings.push(args.map(String).join(' '));
	        };
	        let output = '';
	        try {
	          output = await runSetupWithCapturedLogs(wd, {
	            scope,
	            installMode: 'plugin',
	            force: true,
	            pluginDeveloperInstructionsPrompt: async () => false,
	            dryRun,
	          });
	        } finally {
	          console.warn = originalWarn;
	        }
	        const combined = `${output}\n${warnings.join('\n')}`;
	        assert.equal(await readFile(agentsPath, 'utf-8'), original);
	        assert.ok(combined.includes(agentsPath), combined);
	        assert.match(combined, /Malformed OMX:AGENTS managed block|Missing END\. Repair the managed block/);
	        assert.match(combined, /Missing END\. Repair the managed block/);
	        assert.doesNotMatch(combined, /private-rule-4523/);
	        assert.match(output, /agents_md: updated=0, unchanged=0, backed_up=0, skipped=1, removed=0/);
	      }
	    } finally {
	      restoreHome();
	      restoreTty();
	      await rm(wd, { recursive: true, force: true });
	    }
	  });
	}

	for (const scope of ['project', 'user'] as const) {
	  it(`backs up ${scope}-scope edits inside a managed AGENTS.md region on forced refresh and re-checks them after recovery`, async () => {
      const wd = await realpath(await mkdtemp(join(tmpdir(), `omx-setup-${scope}-managed-edit-`)));
      const restoreTty = setMockTty(false);
      const home = join(wd, 'home');
      const restoreHome = setMockHome(home);
      try {
        await mkdir(join(wd, '.omx', 'state'), { recursive: true });
        const options = { scope, installMode: 'legacy', teamMode: 'disabled' } as const;
        await runSetupWithCapturedLogs(wd, options);
        const agentsPath = scope === 'project'
          ? join(wd, 'AGENTS.md')
          : join(home, '.codex', 'AGENTS.md');
        const recordPath = scope === 'project'
          ? join(wd, '.omx', 'agents-guidance.json')
          : join(home, '.codex', '.omx', 'agents-guidance.json');
        const generated = await readFile(agentsPath, 'utf-8');
        const edited = generated.replace(
          '# oh-my-codex - Intelligent Multi-Agent Orchestration',
          '# locally edited managed guidance',
        );
        assert.notEqual(edited, generated);
        const originalRecord = existsSync(recordPath)
          ? await readFile(recordPath, 'utf-8')
          : undefined;
        await writeFile(agentsPath, edited);

        const output = await runSetupWithCapturedLogs(wd, options);
        assert.equal(await readFile(agentsPath, 'utf-8'), edited);
        assert.match(output, /Local edits detected inside the OMX-managed AGENTS\.md region/);
        assert.match(output, /Skipping AGENTS\.md refresh to preserve them\./);
        assert.match(output, /agents_md: updated=0, unchanged=0, backed_up=0, skipped=1, removed=0/);
        assert.equal(existsSync(recordPath), true);
        assert.equal(await readFile(recordPath, 'utf-8'), originalRecord);

        const backupPath = `${agentsPath}.bak`;
        assert.equal(existsSync(backupPath), true);
        assert.equal(await readFile(backupPath, 'utf-8'), edited);
        const forcedBackupPath = `${backupPath}.1`;
        const forced = await runSetupWithCapturedLogs(wd, { ...options, force: true });
        assert.match(forced, /Local edits detected inside the OMX-managed AGENTS\.md region/);
        assert.match(forced, /Backed up local AGENTS\.md edits to /);
        assert.ok(forced.includes(`Recover local edits with: cp ${forcedBackupPath} ${agentsPath}`));
        assert.equal(await readFile(forcedBackupPath, 'utf-8'), edited);
        const refreshed = await readFile(agentsPath, 'utf-8');
        assert.notEqual(refreshed, edited);
        assert.match(refreshed, /# oh-my-codex - Intelligent Multi-Agent Orchestration/);
        assert.equal(await readFile(recordPath, 'utf-8'), originalRecord);

        await copyFile(backupPath, agentsPath);
        const afterRecovery = await runSetupWithCapturedLogs(wd, options);
        assert.equal(await readFile(agentsPath, 'utf-8'), edited);
        assert.match(afterRecovery, /Local edits detected inside the OMX-managed AGENTS\.md region/);
        assert.match(afterRecovery, /Skipping AGENTS\.md refresh to preserve them\./);
      } finally {
        restoreHome();
        restoreTty();
        await rm(wd, { recursive: true, force: true });
      }
    });
  }

  for (const scope of ['project', 'user'] as const) {
    it(`saves an AGENTS.md conflict backup and recovers cleanly for ${scope} scope`, async () => {
      const wd = await realpath(await mkdtemp(join(tmpdir(), `omx-setup-${scope}-conflict-recovery-`)));
      const restoreTty = setMockTty(false);
      const home = join(wd, 'home');
      const restoreHome = setMockHome(home);
      try {
        await mkdir(join(wd, '.omx', 'state'), { recursive: true });
        const options = { scope, installMode: 'legacy', teamMode: 'disabled' } as const;
        await runSetupWithCapturedLogs(wd, options);
        const agentsPath = scope === 'project'
          ? join(wd, 'AGENTS.md')
          : join(home, '.codex', 'AGENTS.md');
        const recordPath = scope === 'project'
          ? join(wd, '.omx', 'agents-guidance.json')
          : join(home, '.codex', '.omx', 'agents-guidance.json');
        const generated = await readFile(agentsPath, 'utf-8');
        const edited = generated.replace(
          '# oh-my-codex - Intelligent Multi-Agent Orchestration',
          '# locally edited managed guidance',
        );
        assert.notEqual(edited, generated);
        await writeFile(agentsPath, edited);

        const dryRunOutput = await runSetupWithCapturedLogs(wd, { ...options, dryRun: true });
        assert.equal(await readFile(agentsPath, 'utf-8'), edited);
        const backupPath = `${agentsPath}.bak`;
        assert.equal(existsSync(backupPath), false);
        assert.match(dryRunOutput, /Would save conflicted AGENTS\.md backup/);

        const dryRunForceOutput = await runSetupWithCapturedLogs(wd, { ...options, force: true, dryRun: true });
        assert.equal(await readFile(agentsPath, 'utf-8'), edited);
        assert.equal(existsSync(backupPath), false);
        assert.match(dryRunForceOutput, /Would back up local AGENTS\.md edits to /);
        assert.match(dryRunForceOutput, /agents_md: updated=1, unchanged=0, backed_up=1, skipped=0, removed=0/);

        const conflictOutput = await runSetupWithCapturedLogs(wd, options);
        assert.equal(await readFile(agentsPath, 'utf-8'), edited);
        assert.equal(existsSync(backupPath), true);
        assert.equal(await readFile(backupPath, 'utf-8'), edited);
        assert.match(conflictOutput, /Saved conflicted AGENTS\.md backup/);
        assert.match(conflictOutput, /agents_md: updated=0, unchanged=0, backed_up=0, skipped=1, removed=0/);
        const recoveryLine = conflictOutput.split('\n').find((line) => line.includes('Recovery:'));
        assert.ok(recoveryLine, conflictOutput);
        assert.ok(recoveryLine.includes(`omx setup --scope ${scope} --force`), recoveryLine);
        assert.doesNotMatch(conflictOutput, /locally edited managed guidance/);

        const repeatOutput = await runSetupWithCapturedLogs(wd, options);
        assert.equal(await readFile(agentsPath, 'utf-8'), edited);
        assert.equal(await readFile(backupPath, 'utf-8'), edited);
        assert.match(repeatOutput, /Local edits detected inside the OMX-managed AGENTS\.md region/);
        assert.equal(existsSync(`${backupPath}.1`), true);

        const recovered = await runSetupWithCapturedLogs(wd, { ...options, force: true });
        assert.match(recovered, /agents_md: updated=1/);
        const regenerated = await readFile(agentsPath, 'utf-8');
        assert.notEqual(regenerated, edited);
        assert.match(regenerated, /# oh-my-codex - Intelligent Multi-Agent Orchestration/);
        assert.equal(await readFile(backupPath, 'utf-8'), edited);
      } finally {
        restoreHome();
        restoreTty();
        await rm(wd, { recursive: true, force: true });
      }
    });
  }

  it('prints a shell-safe recovery command when the AGENTS.md path contains spaces', async () => {
    const wd = await realpath(await mkdtemp(join(tmpdir(), 'omx setup conflict ')));
    const restoreTty = setMockTty(false);
    const home = join(wd, 'home');
    const restoreHome = setMockHome(home);
    try {
      await mkdir(join(wd, '.omx', 'state'), { recursive: true });
      const options = { scope: 'project', installMode: 'legacy', teamMode: 'disabled' } as const;
      await runSetupWithCapturedLogs(wd, options);
      const agentsPath = join(wd, 'AGENTS.md');
      const generated = await readFile(agentsPath, 'utf-8');
      const edited = generated.replace(
        '# oh-my-codex - Intelligent Multi-Agent Orchestration',
        '# locally edited managed guidance',
      );
      assert.notEqual(edited, generated);
      await writeFile(agentsPath, edited);

      const forced = await runSetupWithCapturedLogs(wd, { ...options, force: true });
      const recoveryLine = forced.split('\n').find((line) => line.includes('Recover local edits with: '));
      assert.ok(recoveryLine, forced);
      const recoveryCommand = recoveryLine.slice('  Recover local edits with: '.length);
      assert.ok(recoveryCommand.startsWith('cp '), recoveryLine);
      const restored = spawnSync('bash', ['-c', recoveryCommand], { encoding: 'utf8' });
      assert.equal(restored.status, 0, restored.stderr);
      assert.equal(await readFile(agentsPath, 'utf-8'), edited);
    } finally {
      restoreHome();
      restoreTty();
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('skips a dangling .bak symlink when writing the AGENTS.md conflict backup', async () => {
    const wd = await realpath(await mkdtemp(join(tmpdir(), 'omx-setup-dangling-conflict-backup-')));
    const restoreTty = setMockTty(false);
    const home = join(wd, 'home');
    const restoreHome = setMockHome(home);
    try {
      await mkdir(join(wd, '.omx', 'state'), { recursive: true });
      const options = { scope: 'project', installMode: 'legacy', teamMode: 'disabled' } as const;
      await runSetupWithCapturedLogs(wd, options);
      const agentsPath = join(wd, 'AGENTS.md');
      const generated = await readFile(agentsPath, 'utf-8');
      const edited = generated.replace(
        '# oh-my-codex - Intelligent Multi-Agent Orchestration',
        '# locally edited managed guidance',
      );
      assert.notEqual(edited, generated);
      await writeFile(agentsPath, edited);

      const danglingTarget = join(wd, 'missing-backup-target');
      const backupPath = `${agentsPath}.bak`;
      await symlink(danglingTarget, backupPath);

      const conflict = await runSetupWithCapturedLogs(wd, options);
      assert.equal(await readFile(agentsPath, 'utf-8'), edited);
      assert.equal(await readlink(backupPath), danglingTarget);
      assert.equal(existsSync(danglingTarget), false);
      const fallbackBackup = `${backupPath}.1`;
      assert.equal(await readFile(fallbackBackup, 'utf-8'), edited);
      assert.ok(conflict.includes(`Saved conflicted AGENTS.md backup at ${fallbackBackup}.`), conflict);
      assert.match(conflict, /Recovery: omx setup --scope project --force/);
      assert.match(conflict, /agents_md: updated=0, unchanged=0, backed_up=0, skipped=1, removed=0/);

      const forced = await runSetupWithCapturedLogs(wd, { ...options, force: true });
      assert.equal(await readlink(backupPath), danglingTarget);
      assert.equal(existsSync(danglingTarget), false);
      const forcedBackup = `${backupPath}.2`;
      assert.equal(await readFile(forcedBackup, 'utf-8'), edited);
      assert.ok(forced.includes(`Recover local edits with: cp ${forcedBackup} ${agentsPath}`), forced);
      assert.match(forced, /agents_md: updated=1, unchanged=0, backed_up=1, skipped=0, removed=0/);
    } finally {
      restoreHome();
      restoreTty();
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('preserves local edits in the managed model table during refresh', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-setup-model-edit-'));
    const restoreTty = setMockTty(false);
    const home = join(wd, 'home');
    const restoreHome = setMockHome(home);
    try {
      await mkdir(join(wd, '.omx', 'state'), { recursive: true });
      const options = { scope: 'project', installMode: 'legacy', teamMode: 'enabled' } as const;
      await runSetupWithCapturedLogs(wd, options);
      const agentsPath = join(wd, 'AGENTS.md');
      const recordPath = join(wd, '.omx', 'agents-guidance.json');
      const generated = await readFile(agentsPath, 'utf-8');
      const edited = generated.replace(
        '## Model Capability Table',
        '## Locally edited model table heading',
      );
      assert.notEqual(edited, generated);
      const originalRecord = existsSync(recordPath)
        ? await readFile(recordPath, 'utf-8')
        : undefined;
      await writeFile(agentsPath, edited);

      const output = await runSetupWithCapturedLogs(wd, options);
      assert.equal(await readFile(agentsPath, 'utf-8'), edited);
      assert.match(output, /Local edits detected inside the OMX-managed AGENTS\.md region/);
      assert.match(output, /agents_md: updated=0, unchanged=0, backed_up=0, skipped=1, removed=0/);
      assert.equal(existsSync(recordPath), true);
      assert.equal(await readFile(recordPath, 'utf-8'), originalRecord);
    } finally {
      restoreHome();
      restoreTty();
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('backs up local edits outside the managed model table in team mode on forced refresh', async () => {
    const wd = await realpath(await mkdtemp(join(tmpdir(), 'omx-setup-team-outside-model-edit-')));
    const restoreTty = setMockTty(false);
    const home = join(wd, 'home');
    const restoreHome = setMockHome(home);
    try {
      await mkdir(join(wd, '.omx', 'state'), { recursive: true });
      const options = { scope: 'project', installMode: 'legacy', teamMode: 'enabled' } as const;
      await runSetupWithCapturedLogs(wd, options);
      const agentsPath = join(wd, 'AGENTS.md');
      const recordPath = join(wd, '.omx', 'agents-guidance.json');
      const generated = await readFile(agentsPath, 'utf-8');
      const edited = generated.replace(
        '# oh-my-codex - Intelligent Multi-Agent Orchestration',
        '# locally edited guidance outside the model table',
      );
      assert.notEqual(edited, generated);
      const originalRecord = await readFile(recordPath, 'utf-8');
      await writeFile(agentsPath, edited);

      const output = await runSetupWithCapturedLogs(wd, options);
      assert.equal(await readFile(agentsPath, 'utf-8'), edited);
      assert.match(output, /Local edits detected inside the OMX-managed AGENTS\.md region/);
      assert.match(output, /agents_md: updated=0, unchanged=0, backed_up=0, skipped=1, removed=0/);
      assert.equal(await readFile(recordPath, 'utf-8'), originalRecord);

      const backupPath = `${agentsPath}.bak`;
      assert.equal(existsSync(backupPath), true);
      const forcedBackupPath = `${backupPath}.1`;
      const forced = await runSetupWithCapturedLogs(wd, { ...options, force: true });
      assert.match(forced, /Local edits detected inside the OMX-managed AGENTS\.md region/);
      assert.ok(forced.includes(`Recover local edits with: cp ${forcedBackupPath} ${agentsPath}`));
      assert.equal(await readFile(forcedBackupPath, 'utf-8'), edited);
      assert.notEqual(await readFile(agentsPath, 'utf-8'), edited);
      assert.equal(await readFile(recordPath, 'utf-8'), originalRecord);
    } finally {
      restoreHome();
      restoreTty();
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('does not treat a policy block inserted between generated paragraphs as a local managed edit', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-setup-policy-between-paragraphs-'));
    const restoreTty = setMockTty(false);
    const home = join(wd, 'home');
    const restoreHome = setMockHome(home);
    try {
      await mkdir(join(wd, '.omx', 'state'), { recursive: true });
      const options = { scope: 'project', installMode: 'legacy', teamMode: 'disabled' } as const;
      await runSetupWithCapturedLogs(wd, options);
      const agentsPath = join(wd, 'AGENTS.md');
      const generated = await readFile(agentsPath, 'utf-8');
      const heading = '# oh-my-codex - Intelligent Multi-Agent Orchestration';
      const policyBlock = [
        OMX_USER_POLICY_START_MARKER,
        'Keep durable operator guidance.',
        OMX_USER_POLICY_END_MARKER,
      ].join('\n');
      const withPolicy = generated.replace(
        `${heading}\n\n`,
        `${heading}\n\n${policyBlock}\n\n`,
      );
      assert.notEqual(withPolicy, generated);
      await writeFile(agentsPath, withPolicy);

      const output = await runSetupWithCapturedLogs(wd, options);

      assert.doesNotMatch(output, /Local edits detected inside the OMX-managed AGENTS\.md region/);
      assert.match(output, /AGENTS\.md already up to date in project root\./);
      const refreshed = await readFile(agentsPath, 'utf-8');
      assert.equal(refreshed, withPolicy);
      assert.equal(countOccurrences(refreshed, OMX_USER_POLICY_START_MARKER), 1);
      assert.match(refreshed, /Keep durable operator guidance\./);
    } finally {
      restoreHome();
      restoreTty();
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('does not treat a multi-blank-padded policy block inside managed content as a local edit', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-setup-policy-multi-blank-'));
    const restoreTty = setMockTty(false);
    const home = join(wd, 'home');
    const restoreHome = setMockHome(home);
    try {
      await mkdir(join(wd, '.omx', 'state'), { recursive: true });
      const options = { scope: 'project', installMode: 'legacy', teamMode: 'disabled' } as const;
      await runSetupWithCapturedLogs(wd, options);
      const agentsPath = join(wd, 'AGENTS.md');
      const generated = await readFile(agentsPath, 'utf-8');
      const heading = '# oh-my-codex - Intelligent Multi-Agent Orchestration';
      const policyBlock = [
        OMX_USER_POLICY_START_MARKER,
        'Keep durable operator guidance.',
        OMX_USER_POLICY_END_MARKER,
      ].join('\n');
      const withPolicy = generated.replace(
        `${heading}\n\n`,
        `${heading}\n\n\n${policyBlock}\n\n\n`,
      );
      assert.notEqual(withPolicy, generated);
      await writeFile(agentsPath, withPolicy);

      const output = await runSetupWithCapturedLogs(wd, options);

      assert.doesNotMatch(output, /Local edits detected inside the OMX-managed AGENTS\.md region/);
      assert.match(output, /AGENTS\.md already up to date in project root\./);
      const refreshed = await readFile(agentsPath, 'utf-8');
      assert.equal(refreshed, withPolicy);
      assert.equal(countOccurrences(refreshed, OMX_USER_POLICY_START_MARKER), 1);
      assert.match(refreshed, /Keep durable operator guidance\./);
      assert.equal(existsSync(`${agentsPath}.bak`), false);
    } finally {
      restoreHome();
      restoreTty();
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('does not treat whitespace-padded policy block separators as a local managed edit', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-setup-policy-whitespace-padding-'));
    const restoreTty = setMockTty(false);
    const home = join(wd, 'home');
    const restoreHome = setMockHome(home);
    try {
      await mkdir(join(wd, '.omx', 'state'), { recursive: true });
      const options = { scope: 'project', installMode: 'legacy', teamMode: 'disabled' } as const;
      await runSetupWithCapturedLogs(wd, options);
      const agentsPath = join(wd, 'AGENTS.md');
      const generated = await readFile(agentsPath, 'utf-8');
      const heading = '# oh-my-codex - Intelligent Multi-Agent Orchestration';
      for (const [name, eol, blankLine] of [
        ['space', '\n', ' \n'],
        ['tab', '\n', '\t\n'],
        ['crlf', '\r\n', '\r\n'],
      ] as const) {
        const policyBlock = [
          OMX_USER_POLICY_START_MARKER,
          'Keep durable operator guidance.',
          OMX_USER_POLICY_END_MARKER,
        ].join(eol);
        const withPolicy = generated.replace(
          `${heading}\n\n`,
          `${heading}\n${blankLine}${policyBlock}${eol}${blankLine}`,
        );
        assert.notEqual(withPolicy, generated, name);
        await writeFile(agentsPath, withPolicy);

        const output = await runSetupWithCapturedLogs(wd, options);

        assert.doesNotMatch(output, /Local edits detected inside the OMX-managed AGENTS\.md region/, name);
        assert.match(output, /AGENTS\.md already up to date in project root\./, name);
        assert.equal(existsSync(`${agentsPath}.bak`), false, name);
        assert.equal(await readFile(agentsPath, 'utf-8'), withPolicy, name);
      }
    } finally {
      restoreHome();
      restoreTty();
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('does not treat a padded policy block between adjacent generated lines as a local edit', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-setup-policy-adjacent-lines-'));
    const restoreTty = setMockTty(false);
    const home = join(wd, 'home');
    const restoreHome = setMockHome(home);
    try {
      await mkdir(join(wd, '.omx', 'state'), { recursive: true });
      const options = { scope: 'project', installMode: 'legacy', teamMode: 'disabled' } as const;
      await runSetupWithCapturedLogs(wd, options);
      const agentsPath = join(wd, 'AGENTS.md');
      const generated = await readFile(agentsPath, 'utf-8');
      assert.ok(generated.includes('<guidance_schema_contract>\nCanonical guidance schema:'));
      assert.ok(generated.includes('<authority>\nRFC 2119 terms:'));
      const policyBlock = [
        OMX_USER_POLICY_START_MARKER,
        'Keep durable operator guidance.',
        OMX_USER_POLICY_END_MARKER,
      ].join('\n');
      const withPolicy = generated.replace(
        '<guidance_schema_contract>\nCanonical guidance schema:',
        `<guidance_schema_contract>\n\n${policyBlock}\n\nCanonical guidance schema:`,
      );
      assert.notEqual(withPolicy, generated);
      await writeFile(agentsPath, withPolicy);

      const output = await runSetupWithCapturedLogs(wd, options);

      assert.doesNotMatch(output, /Local edits detected inside the OMX-managed AGENTS\.md region/);
      assert.equal(existsSync(`${agentsPath}.bak`), false);
      assert.equal(await readFile(agentsPath, 'utf-8'), withPolicy);

      const movedPolicy = generated.replace(
        '<authority>\nRFC 2119 terms:',
        `<authority>\n\n${policyBlock}\n\nRFC 2119 terms:`,
      );
      await writeFile(agentsPath, movedPolicy);
      const movedOutput = await runSetupWithCapturedLogs(wd, options);

      assert.doesNotMatch(movedOutput, /Local edits detected inside the OMX-managed AGENTS\.md region/);
      assert.equal(existsSync(`${agentsPath}.bak`), false);
      assert.equal(await readFile(agentsPath, 'utf-8'), movedPolicy);
    } finally {
      restoreHome();
      restoreTty();
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('does not treat five padded policy blocks between generated lines as a local edit', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-setup-multiple-policy-blocks-'));
    const restoreTty = setMockTty(false);
    const home = join(wd, 'home');
    const restoreHome = setMockHome(home);
    try {
      await mkdir(join(wd, '.omx', 'state'), { recursive: true });
      const options = { scope: 'project', installMode: 'legacy', teamMode: 'disabled' } as const;
      await runSetupWithCapturedLogs(wd, options);
      const agentsPath = join(wd, 'AGENTS.md');
      const generated = await readFile(agentsPath, 'utf-8');
      const boundaries = [
        ['<guidance_schema_contract>', 'Canonical guidance schema:'],
        ['<authority>', 'RFC 2119 terms:'],
        ['<operating_principles>', '- Solve the task directly'],
        ['<child_agent_protocol>', 'Leader vs worker:'],
        ['<model_routing>', 'Route by task shape:'],
      ];
      let withPolicies = generated;
      boundaries.forEach(([before, after], index) => {
        const policyBlock = [
          OMX_USER_POLICY_START_MARKER,
          `Keep durable operator rule ${index}.`,
          OMX_USER_POLICY_END_MARKER,
        ].join('\n');
        const needle = `${before}\n${after}`;
        assert.ok(withPolicies.includes(needle));
        withPolicies = withPolicies.replace(needle, `${before}\n\n${policyBlock}\n\n${after}`);
      });
      assert.notEqual(withPolicies, generated);
      await writeFile(agentsPath, withPolicies);

      const output = await runSetupWithCapturedLogs(wd, options);

      assert.doesNotMatch(output, /Local edits detected inside the OMX-managed AGENTS\.md region/);
      assert.match(output, /AGENTS\.md already up to date in project root\./);
      assert.equal(await readFile(agentsPath, 'utf-8'), withPolicies);
      assert.equal(existsSync(`${agentsPath}.bak`), false);
    } finally {
      restoreHome();
      restoreTty();
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('does not treat six whitespace-padded policy blocks between generated lines as a local edit', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-setup-many-policy-blocks-'));
    const restoreTty = setMockTty(false);
    const home = join(wd, 'home');
    const restoreHome = setMockHome(home);
    try {
      await mkdir(join(wd, '.omx', 'state'), { recursive: true });
      const options = { scope: 'project', installMode: 'legacy', teamMode: 'disabled' } as const;
      await runSetupWithCapturedLogs(wd, options);
      const agentsPath = join(wd, 'AGENTS.md');
      const generated = await readFile(agentsPath, 'utf-8');
      const boundaries = [
        ['<guidance_schema_contract>', 'Canonical guidance schema:'],
        ['<authority>', 'RFC 2119 terms:'],
        ['<operating_principles>', '- Solve the task directly'],
        ['<child_agent_protocol>', 'Leader vs worker:'],
        ['<model_routing>', 'Route by task shape:'],
        ['<delegation_rules>', 'Choose the lane before acting:'],
      ];
      let withPolicies = generated;
      boundaries.forEach(([before, after], index) => {
        const policyBlock = [
          OMX_USER_POLICY_START_MARKER,
          `Keep durable operator rule ${index}.`,
          OMX_USER_POLICY_END_MARKER,
        ].join('\n');
        const needle = `${before}\n${after}`;
        assert.ok(withPolicies.includes(needle));
        withPolicies = withPolicies.replace(needle, `${before}\n \n${policyBlock}\n \n${after}`);
      });
      assert.notEqual(withPolicies, generated);
      await writeFile(agentsPath, withPolicies);

      const output = await runSetupWithCapturedLogs(wd, options);

      assert.doesNotMatch(output, /Local edits detected inside the OMX-managed AGENTS\.md region/);
      assert.match(output, /AGENTS\.md already up to date in project root\./);
      assert.equal(await readFile(agentsPath, 'utf-8'), withPolicies);
      assert.equal(existsSync(`${agentsPath}.bak`), false);
    } finally {
      restoreHome();
      restoreTty();
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('does not treat a blank-padded policy block after the managed boundary as a local edit', async () => {
    const wd = await realpath(await mkdtemp(join(tmpdir(), 'omx-setup-policy-after-managed-start-')));
    const restoreTty = setMockTty(false);
    const home = join(wd, 'home');
    const restoreHome = setMockHome(home);
    try {
      await mkdir(join(wd, '.omx', 'state'), { recursive: true });
      const agentsPath = join(wd, 'AGENTS.md');
      await writeFile(agentsPath, '# Existing local guidance\n');
      const options = {
        scope: 'project',
        installMode: 'legacy',
        teamMode: 'disabled',
        mergeAgents: true,
      } as const;
      await runSetupWithCapturedLogs(wd, options);
      const generated = await readFile(agentsPath, 'utf-8');
      const policyBlock = [
        OMX_USER_POLICY_START_MARKER,
        'Keep durable operator guidance.',
        OMX_USER_POLICY_END_MARKER,
      ].join('\n');
      const withPolicy = generated.replace(
        `${OMX_MANAGED_AGENTS_START_MARKER}\n`,
        `${OMX_MANAGED_AGENTS_START_MARKER}\n\n${policyBlock}\n\n`,
      );
      assert.notEqual(withPolicy, generated);
      await writeFile(agentsPath, withPolicy);

      const output = await runSetupWithCapturedLogs(wd, options);

      assert.doesNotMatch(output, /Local edits detected inside the OMX-managed AGENTS\.md region/);
      assert.match(output, /agents_md: updated=0, unchanged=1, backed_up=0, skipped=0, removed=0/);
      const refreshed = await readFile(agentsPath, 'utf-8');
      assert.equal(refreshed, withPolicy);
      assert.equal(countOccurrences(refreshed, OMX_USER_POLICY_START_MARKER), 1);
      assert.match(refreshed, /Keep durable operator guidance\./);
      assert.equal(existsSync(`${agentsPath}.bak`), false);
    } finally {
      restoreHome();
      restoreTty();
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('preserves inserted user policy blocks in place when managed AGENTS content is unchanged', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-setup-policy-placement-'));
    const restoreTty = setMockTty(false);
    const home = join(wd, 'home');
    const restoreHome = setMockHome(home);
    try {
      await mkdir(join(wd, '.omx', 'state'), { recursive: true });
      const options = { scope: 'project', installMode: 'legacy', teamMode: 'disabled' } as const;
      await runSetupWithCapturedLogs(wd, options);
      const agentsPath = join(wd, 'AGENTS.md');
      const generated = await readFile(agentsPath, 'utf-8');
      const heading = '# oh-my-codex - Intelligent Multi-Agent Orchestration';
      const firstPolicy = [
        OMX_USER_POLICY_START_MARKER,
        'First durable operator rule.',
        OMX_USER_POLICY_END_MARKER,
      ].join('\n');
      const secondPolicy = [
        OMX_USER_POLICY_START_MARKER,
        'Second durable operator rule.',
        OMX_USER_POLICY_END_MARKER,
      ].join('\n');
      const withPolicies = generated
        .replace(`${heading}\n\n`, `${heading}\n\n${firstPolicy}\n\n`)
        .replace('## Setup', `${secondPolicy}\n\n## Setup`);
      assert.ok(withPolicies.includes(firstPolicy));
      assert.ok(withPolicies.includes(secondPolicy));
      await writeFile(agentsPath, withPolicies);

      const output = await runSetupWithCapturedLogs(wd, options);

      assert.equal(await readFile(agentsPath, 'utf-8'), withPolicies);
      assert.equal(countOccurrences(withPolicies, OMX_USER_POLICY_START_MARKER), 2);
      assert.match(output, /agents_md: updated=0, unchanged=1, backed_up=0, skipped=0, removed=0/);
    } finally {
      restoreHome();
      restoreTty();
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('preserves inserted user policy placement when regenerated AGENTS content changes', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-setup-policy-placement-refresh-'));
    const restoreTty = setMockTty(false);
    const home = join(wd, 'home');
    const restoreHome = setMockHome(home);
    const previousModel = process.env.OMX_DEFAULT_FRONTIER_MODEL;
    try {
      await mkdir(join(wd, '.omx', 'state'), { recursive: true });
      const options = { scope: 'project', installMode: 'legacy', teamMode: 'disabled' } as const;
      await runSetupWithCapturedLogs(wd, options);
      const agentsPath = join(wd, 'AGENTS.md');
      const generated = await readFile(agentsPath, 'utf-8');
      const heading = '# oh-my-codex - Intelligent Multi-Agent Orchestration';
      const policyBlock = [
        OMX_USER_POLICY_START_MARKER,
        'Keep durable operator rule in place.',
        OMX_USER_POLICY_END_MARKER,
      ].join('\n');
      const withPolicy = generated.replace(
        `${heading}\n\n`,
        `${heading}\n\n${policyBlock}\n\n`,
      );
      await writeFile(agentsPath, withPolicy);
      process.env.OMX_DEFAULT_FRONTIER_MODEL = 'placement-refresh-model';

      const output = await runSetupWithCapturedLogs(wd, options);

      const refreshed = await readFile(agentsPath, 'utf-8');
      assert.match(output, /agents_md: updated=1/);
      assert.match(refreshed, /placement-refresh-model/);
      assert.equal(refreshed.split(policyBlock).length - 1, 1);
      assert.ok(refreshed.indexOf(heading) < refreshed.indexOf(policyBlock));
      assert.ok(refreshed.indexOf(policyBlock) < refreshed.indexOf('## Working agreements'));
    } finally {
      if (previousModel === undefined) delete process.env.OMX_DEFAULT_FRONTIER_MODEL;
      else process.env.OMX_DEFAULT_FRONTIER_MODEL = previousModel;
      restoreHome();
      restoreTty();
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('refreshes a verified managed AGENTS.md region when a standalone user policy block has no trailing blank line', async () => {
    const wd = await realpath(await mkdtemp(join(tmpdir(), 'omx-setup-policy-separator-')));
    const restoreTty = setMockTty(false);
    const home = join(wd, 'home');
    const restoreHome = setMockHome(home);
    const previousModel = process.env.OMX_DEFAULT_FRONTIER_MODEL;
    try {
      await mkdir(join(wd, '.omx', 'state'), { recursive: true });
      await writeFile(join(wd, 'AGENTS.md'), '# User header\n\nKeep user guidance.\n');
      const options = { scope: 'project', installMode: 'legacy', teamMode: 'disabled', mergeAgents: true } as const;
      await runSetupWithCapturedLogs(wd, options);
      const agentsPath = join(wd, 'AGENTS.md');
      const recordPath = join(wd, '.omx', 'agents-guidance.json');
      const generated = await readFile(agentsPath, 'utf-8');
      const originalRecord = await readFile(recordPath, 'utf-8');
      const heading = '# oh-my-codex - Intelligent Multi-Agent Orchestration';
      const policyBlock = [
        OMX_USER_POLICY_START_MARKER,
        'Keep durable operator rule in place.',
        OMX_USER_POLICY_END_MARKER,
      ].join('\n');
      const withPolicy = generated.replace(
        `${heading}\n\n`,
        `${heading}\n\n${policyBlock}\n`,
      );
      assert.notEqual(withPolicy, generated);
      await writeFile(agentsPath, withPolicy);
      process.env.OMX_DEFAULT_FRONTIER_MODEL = 'policy-separator-refresh-model';

      const output = await runSetupWithCapturedLogs(wd, options);

      const refreshed = await readFile(agentsPath, 'utf-8');
      assert.match(output, /agents_md: updated=1/);
      assert.doesNotMatch(output, /Local edits detected inside/);
      assert.match(refreshed, /policy-separator-refresh-model/);
      assert.equal(countOccurrences(refreshed, policyBlock), 1);
      assert.ok(refreshed.startsWith('# User header\n\nKeep user guidance.\n'));
      assert.ok(refreshed.includes(OMX_MANAGED_AGENTS_START_MARKER));
      assert.ok(refreshed.includes(OMX_MANAGED_AGENTS_END_MARKER));
      assert.equal(existsSync(`${agentsPath}.bak`), false);
      assert.notEqual(await readFile(recordPath, 'utf-8'), originalRecord);
    } finally {
      if (previousModel === undefined) delete process.env.OMX_DEFAULT_FRONTIER_MODEL;
      else process.env.OMX_DEFAULT_FRONTIER_MODEL = previousModel;
      restoreHome();
      restoreTty();
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('refreshes a verified managed AGENTS.md region when a standalone user policy block has no leading blank line', async () => {
    const wd = await realpath(await mkdtemp(join(tmpdir(), 'omx-setup-policy-leading-separator-')));
    const restoreTty = setMockTty(false);
    const home = join(wd, 'home');
    const restoreHome = setMockHome(home);
    const previousModel = process.env.OMX_DEFAULT_FRONTIER_MODEL;
    try {
      await mkdir(join(wd, '.omx', 'state'), { recursive: true });
      await writeFile(join(wd, 'AGENTS.md'), '# User header\r\n\r\nKeep user guidance.  \r\n');
      const options = { scope: 'project', installMode: 'legacy', teamMode: 'disabled', mergeAgents: true } as const;
      await runSetupWithCapturedLogs(wd, options);
      const agentsPath = join(wd, 'AGENTS.md');
      const recordPath = join(wd, '.omx', 'agents-guidance.json');
      const generated = await readFile(agentsPath, 'utf-8');
      const originalRecord = await readFile(recordPath, 'utf-8');
      const heading = '# oh-my-codex - Intelligent Multi-Agent Orchestration';
      const policyBlock = [
        OMX_USER_POLICY_START_MARKER,
        'Keep durable operator rule in place.',
        OMX_USER_POLICY_END_MARKER,
      ].join('\r\n');
      const withPolicy = generated.replace(
        `${heading}\r\n\r\n`,
        `${heading}\r\n${policyBlock}\r\n\r\n`,
      );
      assert.notEqual(withPolicy, generated);
      await writeFile(agentsPath, withPolicy);
      process.env.OMX_DEFAULT_FRONTIER_MODEL = 'policy-leading-separator-refresh-model';

      const output = await runSetupWithCapturedLogs(wd, options);

      const refreshed = await readFile(agentsPath, 'utf-8');
      assert.match(output, /agents_md: updated=1/);
      assert.doesNotMatch(output, /Local edits detected inside/);
      assert.match(refreshed, /policy-leading-separator-refresh-model/);
      assert.equal(countOccurrences(refreshed, policyBlock), 1);
      assert.ok(refreshed.startsWith('# User header\r\n\r\nKeep user guidance.  \r\n'));
      assert.ok(refreshed.indexOf(policyBlock) > refreshed.indexOf(heading));
      assert.equal(/(^|[^\r])\n/.test(refreshed), false, 'refresh should keep CRLF line endings');
      assert.equal(existsSync(`${agentsPath}.bak`), false);
      assert.notEqual(await readFile(recordPath, 'utf-8'), originalRecord);
    } finally {
      if (previousModel === undefined) delete process.env.OMX_DEFAULT_FRONTIER_MODEL;
      else process.env.OMX_DEFAULT_FRONTIER_MODEL = previousModel;
      restoreHome();
      restoreTty();
      await rm(wd, { recursive: true, force: true });
    }
  });

  for (const scope of ['project', 'user'] as const) {
    it(`does not treat trailing blank-line padding around a ${scope}-scope user policy block as a managed edit`, async () => {
      const wd = await realpath(await mkdtemp(join(tmpdir(), `omx-setup-${scope}-policy-end-padding-`)));
      const restoreTty = setMockTty(false);
      const home = join(wd, 'home');
      const restoreHome = setMockHome(home);
      try {
        await mkdir(join(wd, '.omx', 'state'), { recursive: true });
        const options = { scope, installMode: 'legacy', teamMode: 'disabled' } as const;
        await runSetupWithCapturedLogs(wd, options);
        const agentsPath = scope === 'project'
          ? join(wd, 'AGENTS.md')
          : join(home, '.codex', 'AGENTS.md');
        const generated = await readFile(agentsPath, 'utf-8');
        const policyBlock = [
          OMX_USER_POLICY_START_MARKER,
          'Keep durable operator guidance.',
          OMX_USER_POLICY_END_MARKER,
        ].join('\n');
        const withPolicy = `${generated}\n${policyBlock}\n\n`;
        assert.notEqual(withPolicy, generated);
        await writeFile(agentsPath, withPolicy);

        const output = await runSetupWithCapturedLogs(wd, options);

        assert.equal(await readFile(agentsPath, 'utf-8'), withPolicy);
        assert.doesNotMatch(output, /Local edits detected inside/);
        assert.doesNotMatch(output, /Saved conflicted AGENTS\.md backup/);
        assert.match(output, /agents_md: updated=0, unchanged=1, backed_up=0, skipped=0, removed=0/);
        assert.equal(countOccurrences(await readFile(agentsPath, 'utf-8'), policyBlock), 1);
        assert.equal(existsSync(`${agentsPath}.bak`), false);
      } finally {
        restoreHome();
        restoreTty();
        await rm(wd, { recursive: true, force: true });
      }
    });
  }

  it('preserves inline policy across repeated Team-enabled legacy refreshes', async () => {
    const wd = await realpath(await mkdtemp(join(tmpdir(), 'omx-setup-team-enabled-policy-')));
    const restoreTty = setMockTty(false);
    const home = join(wd, 'home');
    const restoreHome = setMockHome(home);
    try {
      await mkdir(join(wd, '.omx', 'state'), { recursive: true });
      const options = { scope: 'project', installMode: 'legacy', teamMode: 'enabled' } as const;
      await runSetupWithCapturedLogs(wd, options);
      const agentsPath = join(wd, 'AGENTS.md');
      const generated = await readFile(agentsPath, 'utf-8');
      const heading = '# oh-my-codex - Intelligent Multi-Agent Orchestration';
      const policyBlock = [
        OMX_USER_POLICY_START_MARKER,
        'Keep durable operator guidance.',
        OMX_USER_POLICY_END_MARKER,
      ].join('\n');
      const withPolicy = generated.replace(
        `${heading}\n\n`,
        `${heading}\n\n${policyBlock}\n\n`,
      );
      assert.notEqual(withPolicy, generated);
      await writeFile(agentsPath, withPolicy);

      const output = await runSetupWithCapturedLogs(wd, options);
      assert.equal(await readFile(agentsPath, 'utf-8'), withPolicy);
      assert.match(output, /agents_md: updated=0, unchanged=1, backed_up=0, skipped=0, removed=0/);

      const forced = await runSetupWithCapturedLogs(wd, { ...options, force: true });
      assert.equal(await readFile(agentsPath, 'utf-8'), withPolicy);
      assert.match(forced, /agents_md: updated=0, unchanged=1, backed_up=0, skipped=0, removed=0/);
    } finally {
      restoreHome();
      restoreTty();
      await rm(wd, { recursive: true, force: true });
    }
  });

  for (const scope of ['project', 'user'] as const) {
    for (const installMode of ['legacy', 'plugin'] as const) {
      it(`records an AGENTS.md baseline on an unchanged ${installMode} refresh for ${scope} scope`, async () => {
        const wd = await realpath(await mkdtemp(join(tmpdir(), `omx-setup-${scope}-${installMode}-unchanged-baseline-`)));
        const restoreTty = setMockTty(false);
        const home = join(wd, 'home');
        const restoreHome = setMockHome(home);
        try {
          await mkdir(join(wd, '.omx', 'state'), { recursive: true });
          const options = {
            scope,
            installMode,
            teamMode: 'disabled',
            pluginAgentsMdPrompt: async () => true,
            pluginDeveloperInstructionsPrompt: async () => false,
          } as const;
          await runSetupWithCapturedLogs(wd, options);
          const agentsPath = scope === 'project'
            ? join(wd, 'AGENTS.md')
            : join(home, '.codex', 'AGENTS.md');
          const recordPath = scope === 'project'
            ? join(wd, '.omx', 'agents-guidance.json')
            : join(home, '.codex', '.omx', 'agents-guidance.json');
          const generated = await readFile(agentsPath, 'utf-8');
          assert.equal(existsSync(recordPath), true);
          await rm(recordPath);

          const unchanged = await runSetupWithCapturedLogs(wd, options);
          assert.equal(await readFile(agentsPath, 'utf-8'), generated);
          assert.match(unchanged, /agents_md: updated=0, unchanged=1, backed_up=0, skipped=0, removed=0/);
          assert.equal(existsSync(recordPath), true);

          const edited = generated.replace(
            '# oh-my-codex - Intelligent Multi-Agent Orchestration',
            '# locally edited after baseline was re-established',
          );
          assert.notEqual(edited, generated);
          await writeFile(agentsPath, edited);
          const conflict = await runSetupWithCapturedLogs(wd, options);
          assert.equal(await readFile(agentsPath, 'utf-8'), edited);
          assert.match(conflict, /Local edits detected inside the OMX-managed AGENTS\.md region/);
          assert.match(conflict, /agents_md: updated=0, unchanged=0, backed_up=0, skipped=1, removed=0/);
        } finally {
          restoreHome();
          restoreTty();
          await rm(wd, { recursive: true, force: true });
        }
      });
    }
  }

    it('backs up local edits in plugin-mode AGENTS.md defaults on forced refresh', async () => {
    const wd = await realpath(await mkdtemp(join(tmpdir(), 'omx-setup-plugin-managed-edit-')));
    const restoreTty = setMockTty(false);
    const home = join(wd, 'home');
    const restoreHome = setMockHome(home);
    try {
      await mkdir(join(wd, '.omx', 'state'), { recursive: true });
      const options = {
        scope: 'project',
        installMode: 'plugin',
        force: true,
        pluginDeveloperInstructionsPrompt: async () => false,
      } as const;
      await runSetupWithCapturedLogs(wd, options);
      const agentsPath = join(wd, 'AGENTS.md');
      const recordPath = join(wd, '.omx', 'agents-guidance.json');
      const generated = await readFile(agentsPath, 'utf-8');
      const edited = generated.replace(
        '# oh-my-codex - Intelligent Multi-Agent Orchestration',
        '# locally edited plugin default',
      );
      assert.notEqual(edited, generated);
      const originalRecord = await readFile(recordPath, 'utf-8');
      await writeFile(agentsPath, edited);

      const backupPath = `${agentsPath}.bak`;
      const dryRunForceOutput = await runSetupWithCapturedLogs(wd, { ...options, dryRun: true });
      assert.equal(await readFile(agentsPath, 'utf-8'), edited);
      assert.equal(existsSync(backupPath), false);
      assert.match(dryRunForceOutput, /Would back up local AGENTS\.md edits to /);
      assert.match(dryRunForceOutput, /agents_md: updated=1, unchanged=0, backed_up=1, skipped=0, removed=0/);
      const output = await runSetupWithCapturedLogs(wd, options);
      assert.match(output, /Local edits detected inside the OMX-managed AGENTS\.md region/);
      assert.match(output, /Backed up local AGENTS\.md edits to /);
      assert.ok(output.includes(`Recover local edits with: cp ${backupPath} ${agentsPath}`));
      assert.equal(await readFile(backupPath, 'utf-8'), edited);
      const refreshed = await readFile(agentsPath, 'utf-8');
      assert.notEqual(refreshed, edited);
      assert.match(refreshed, /# oh-my-codex - Intelligent Multi-Agent Orchestration/);
      assert.match(output, /agents_md: updated=1, unchanged=0, backed_up=1, skipped=0, removed=0/);
      assert.equal(await readFile(recordPath, 'utf-8'), originalRecord);
    } finally {
      restoreHome();
      restoreTty();
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('preserves a user edit made between planning and applying an AGENTS.md refresh', async (t) => {
    const wd = await realpath(await mkdtemp(join(tmpdir(), 'omx-setup-concurrent-managed-')));
    const restoreTty = setMockTty(false);
    const home = join(wd, 'home');
    const restoreHome = setMockHome(home);
    try {
      await mkdir(join(wd, '.omx', 'state'), { recursive: true });
      await runSetupWithCapturedLogs(wd, {
        scope: 'project',
        installMode: 'legacy',
        teamMode: 'enabled',
      });
      const agentsPath = join(wd, 'AGENTS.md');
      const recordPath = join(wd, '.omx', 'agents-guidance.json');
      const before = await readFile(agentsPath, 'utf-8');
      const originalRecord = await readFile(recordPath, 'utf-8');
      const concurrentEdit = `${before}\n# concurrent user edit\n`;
      let injected = false;
      const originalCopyFile = fs.copyFile;
      t.mock.method(fs, 'copyFile', async (...args: unknown[]) => {
        const result = await Reflect.apply(originalCopyFile, fs, args);
        if (!injected && args[0] === agentsPath) {
          injected = true;
          await writeFile(agentsPath, concurrentEdit);
        }
        return result;
      });
      syncBuiltinESMExports();

      const output = await runSetupWithCapturedLogs(wd, {
        scope: 'project',
        installMode: 'legacy',
        teamMode: 'disabled',
      });

      assert.equal(injected, true);
      assert.equal(await readFile(agentsPath, 'utf-8'), concurrentEdit);
      assert.match(output, /changed during setup; skipping AGENTS model table/);
      assert.equal(await readFile(recordPath, 'utf-8'), originalRecord);
    } finally {
      t.mock.restoreAll();
      syncBuiltinESMExports();
      restoreHome();
      restoreTty();
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('preserves an AGENTS.md replaced by a different file with the same content', async (t) => {
    const wd = await realpath(await mkdtemp(join(tmpdir(), 'omx-setup-concurrent-identity-')));
    const restoreTty = setMockTty(false);
    const home = join(wd, 'home');
    const restoreHome = setMockHome(home);
    try {
      await mkdir(join(wd, '.omx', 'state'), { recursive: true });
      await runSetupWithCapturedLogs(wd, {
        scope: 'project',
        installMode: 'legacy',
        teamMode: 'enabled',
      });
      const agentsPath = join(wd, 'AGENTS.md');
      const recordPath = join(wd, '.omx', 'agents-guidance.json');
      const before = await readFile(agentsPath, 'utf-8');
      const originalRecord = await readFile(recordPath, 'utf-8');
      let injected = false;
      const originalCopyFile = fs.copyFile;
      t.mock.method(fs, 'copyFile', async (...args: unknown[]) => {
        const result = await Reflect.apply(originalCopyFile, fs, args);
        if (!injected && args[0] === agentsPath) {
          injected = true;
          const replacement = join(wd, 'AGENTS.replacement.md');
          await writeFile(replacement, before);
          await fs.rename(replacement, agentsPath);
        }
        return result;
      });
      syncBuiltinESMExports();

      const output = await runSetupWithCapturedLogs(wd, {
        scope: 'project',
        installMode: 'legacy',
        teamMode: 'disabled',
      });

      assert.equal(injected, true);
      assert.equal(await readFile(agentsPath, 'utf-8'), before);
      assert.match(output, /changed during setup; skipping AGENTS model table/);
      assert.equal(await readFile(recordPath, 'utf-8'), originalRecord);
    } finally {
      t.mock.restoreAll();
      syncBuiltinESMExports();
      restoreHome();
      restoreTty();
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('keeps AGENTS.md and its ownership baseline when a content write fails partway', async (t) => {
    const wd = await realpath(await mkdtemp(join(tmpdir(), 'omx-setup-partial-content-write-')));
    const restoreTty = setMockTty(false);
    const home = join(wd, 'home');
    const restoreHome = setMockHome(home);
    try {
      await mkdir(join(wd, '.omx', 'state'), { recursive: true });
      await runSetupWithCapturedLogs(wd, {
        scope: 'project',
        installMode: 'legacy',
        teamMode: 'enabled',
      });
      const agentsPath = join(wd, 'AGENTS.md');
      const recordPath = join(wd, '.omx', 'agents-guidance.json');
      const originalAgents = await readFile(agentsPath, 'utf-8');
      const originalRecord = await readFile(recordPath, 'utf-8');
      let partialWrites = 0;
      const originalWriteFile = fs.writeFile;
      t.mock.method(fs, 'writeFile', async (...args: unknown[]) => {
        const [path, data] = args as [string, string | Uint8Array];
        if (typeof data === 'string' && data.includes('<!-- omx:generated:agents-md -->')) {
          partialWrites += 1;
          await Reflect.apply(originalWriteFile, fs, [path, data.slice(0, 64)]);
          throw new Error('simulated partial AGENTS.md write failure');
        }
        return Reflect.apply(originalWriteFile, fs, args);
      });
      syncBuiltinESMExports();

      await assert.rejects(
        () => runSetupWithCapturedLogs(wd, {
          scope: 'project',
          installMode: 'legacy',
          teamMode: 'disabled',
        }),
        /simulated partial AGENTS\.md write failure/,
      );

      assert.equal(partialWrites, 1);
      assert.equal(await readFile(agentsPath, 'utf-8'), originalAgents);
      assert.equal(await readFile(recordPath, 'utf-8'), originalRecord);
      const leftovers = (await readdir(wd)).filter((name) => name.startsWith('.AGENTS.md.omx-tmp-'));
      assert.deepEqual(leftovers, []);

      t.mock.restoreAll();
      syncBuiltinESMExports();
      await runSetupWithCapturedLogs(wd, {
        scope: 'project',
        installMode: 'legacy',
        teamMode: 'disabled',
      });
      assert.notEqual(await readFile(agentsPath, 'utf-8'), originalAgents);
      assert.notEqual(await readFile(recordPath, 'utf-8'), originalRecord);
    } finally {
      t.mock.restoreAll();
      syncBuiltinESMExports();
      restoreHome();
      restoreTty();
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('refreshes a legacy AGENTS.md that has an inline policy block without a baseline', async () => {
    const wd = await realpath(await mkdtemp(join(tmpdir(), 'omx-setup-legacy-policy-no-baseline-')));
    const restoreTty = setMockTty(false);
    const home = join(wd, 'home');
    const restoreHome = setMockHome(home);
    try {
      await mkdir(join(wd, '.omx', 'state'), { recursive: true });
      const options = {
        scope: 'project',
        installMode: 'legacy',
        teamMode: 'disabled',
      } as const;
      await runSetupWithCapturedLogs(wd, options);
      const agentsPath = join(wd, 'AGENTS.md');
      const recordPath = join(wd, '.omx', 'agents-guidance.json');
      const generated = await readFile(agentsPath, 'utf-8');
      await rm(recordPath);
      const policy = [
        OMX_USER_POLICY_START_MARKER,
        'Keep this personal rule.',
        OMX_USER_POLICY_END_MARKER,
      ].join('\n');
      const withPolicy = generated.replace(
        '# oh-my-codex - Intelligent Multi-Agent Orchestration',
        `${policy}\n\n# oh-my-codex - Intelligent Multi-Agent Orchestration`,
      );
      await writeFile(agentsPath, withPolicy);

      const output = await runSetupWithCapturedLogs(wd, options);

      const refreshed = await readFile(agentsPath, 'utf-8');
      assert.match(output, /agents_md: updated=0, unchanged=1, backed_up=0, skipped=0, removed=0/);
      assert.equal(refreshed, withPolicy);
      assert.equal(countOccurrences(refreshed, policy), 1);
      assert.equal(existsSync(recordPath), true);
    } finally {
      restoreHome();
      restoreTty();
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('preserves an edited legacy AGENTS.md that has no ownership baseline', async () => {
    const wd = await realpath(await mkdtemp(join(tmpdir(), 'omx-setup-legacy-no-baseline-edit-')));
    const restoreTty = setMockTty(false);
    const home = join(wd, 'home');
    const restoreHome = setMockHome(home);
    try {
      await mkdir(join(wd, '.omx', 'state'), { recursive: true });
      const options = {
        scope: 'project',
        installMode: 'legacy',
        teamMode: 'disabled',
      } as const;
      await runSetupWithCapturedLogs(wd, options);
      const agentsPath = join(wd, 'AGENTS.md');
      const recordPath = join(wd, '.omx', 'agents-guidance.json');
      const generated = await readFile(agentsPath, 'utf-8');
      await rm(recordPath);
      const edited = generated.replace(
        '# oh-my-codex - Intelligent Multi-Agent Orchestration',
        '# locally edited legacy guidance without a baseline',
      );
      assert.notEqual(edited, generated);
      await writeFile(agentsPath, edited);

      const output = await runSetupWithCapturedLogs(wd, options);

      assert.equal(await readFile(agentsPath, 'utf-8'), edited);
      assert.match(output, /Local edits detected inside the OMX-managed AGENTS\.md region/);
      assert.match(output, /agents_md: updated=0, unchanged=0, backed_up=0, skipped=1, removed=0/);
      assert.equal(await readFile(`${agentsPath}.bak`, 'utf-8'), edited);
      assert.equal(existsSync(recordPath), false);
    } finally {
      restoreHome();
      restoreTty();
      await rm(wd, { recursive: true, force: true });
    }
  });

  for (const installMode of ['legacy', 'plugin'] as const) {
    it(`refreshes a pristine legacy ${installMode} AGENTS.md after a Team mode change without an ownership baseline`, async () => {
      const wd = await realpath(await mkdtemp(join(tmpdir(), `omx-setup-legacy-pristine-${installMode}-`)));
      const restoreTty = setMockTty(false);
      const home = join(wd, 'home');
      const restoreHome = setMockHome(home);
      try {
        await mkdir(join(wd, '.omx', 'state'), { recursive: true });
        const options = {
          scope: 'project',
          installMode,
          teamMode: 'disabled',
          pluginAgentsMdPrompt: async () => true,
          pluginDeveloperInstructionsPrompt: async () => false,
        } as const;
        await runSetupWithCapturedLogs(wd, options);
        const agentsPath = join(wd, 'AGENTS.md');
        const recordPath = join(wd, '.omx', 'agents-guidance.json');
        const generated = await readFile(agentsPath, 'utf-8');
        await rm(recordPath);

        const output = await runSetupWithCapturedLogs(wd, { ...options, teamMode: 'enabled' });

        const refreshed = await readFile(agentsPath, 'utf-8');
        assert.notEqual(refreshed, generated);
        assert.doesNotMatch(output, /Local edits detected inside/);
        assert.match(output, /agents_md: updated=1/);
        assert.equal(existsSync(`${agentsPath}.bak`), false);
        assert.equal(existsSync(recordPath), true);
      } finally {
        restoreHome();
        restoreTty();
        await rm(wd, { recursive: true, force: true });
      }
    });
  }

  for (const scope of ['user', 'project'] as const) {
    it(`refreshes generated Team guidance when legacy setup enables Team mode in ${scope} scope`, async () => {
      const wd = await realpath(await mkdtemp(join(tmpdir(), `omx-setup-team-enable-${scope}-`)));
      const restoreTty = setMockTty(false);
      const home = join(wd, 'home');
      const restoreHome = setMockHome(home);
      try {
        await mkdir(join(wd, '.omx', 'state'), { recursive: true });
        const options = { scope, installMode: 'legacy', teamMode: 'disabled' } as const;
        await runSetupWithCapturedLogs(wd, options);
        const agentsPath = scope === 'project'
          ? join(wd, 'AGENTS.md')
          : join(home, '.codex', 'AGENTS.md');
        const disabled = await readFile(agentsPath, 'utf-8');
        assert.doesNotMatch(disabled, /### Team protocol/);

        const enabledOutput = await runSetupWithCapturedLogs(wd, { ...options, teamMode: 'enabled' });
        const enabled = await readFile(agentsPath, 'utf-8');
        assert.match(enabled, /### Team protocol/);
        assert.match(enabled, /omx team api \.\.\. --json/);
        assert.match(enabledOutput, /agents_md: updated=1/);

        const repeatedOutput = await runSetupWithCapturedLogs(wd, { ...options, teamMode: 'enabled' });
        assert.equal(await readFile(agentsPath, 'utf-8'), enabled);
        assert.match(repeatedOutput, /agents_md: updated=0, unchanged=1, backed_up=0, skipped=0, removed=0/);
      } finally {
        restoreHome();
        restoreTty();
        await rm(wd, { recursive: true, force: true });
      }
    });
  }

  it('preserves an edited legacy managed AGENTS.md block that has no ownership baseline', async () => {
    const wd = await realpath(await mkdtemp(join(tmpdir(), 'omx-setup-legacy-merged-no-baseline-edit-')));
    const restoreTty = setMockTty(false);
    const home = join(wd, 'home');
    const restoreHome = setMockHome(home);
    try {
      await mkdir(join(wd, '.omx', 'state'), { recursive: true });
      const agentsPath = join(wd, 'AGENTS.md');
      await writeFile(agentsPath, '# Existing local guidance\n');
      const options = {
        scope: 'project',
        installMode: 'legacy',
        teamMode: 'disabled',
        mergeAgents: true,
      } as const;
      await runSetupWithCapturedLogs(wd, options);
      const recordPath = join(wd, '.omx', 'agents-guidance.json');
      const generated = await readFile(agentsPath, 'utf-8');
      assert.match(generated, /<!-- OMX:AGENTS:START -->/);
      await rm(recordPath);
      const edited = generated.replace(
        'AGENTS.md is the top-level operating contract for the workspace.',
        'locally edited legacy managed guidance without a baseline',
      );
      assert.notEqual(edited, generated);
      await writeFile(agentsPath, edited);

      const output = await runSetupWithCapturedLogs(wd, options);

      assert.equal(await readFile(agentsPath, 'utf-8'), edited);
      assert.match(output, /Local edits detected inside the OMX-managed AGENTS\.md region/);
      assert.match(output, /agents_md: updated=0, unchanged=0, backed_up=0, skipped=1, removed=0/);
      assert.equal(await readFile(`${agentsPath}.bak`, 'utf-8'), edited);
      assert.equal(existsSync(recordPath), false);
    } finally {
      restoreHome();
      restoreTty();
      await rm(wd, { recursive: true, force: true });
    }
  });

  for (const mode of [
    { name: 'generated file', options: { installMode: 'legacy', teamMode: 'disabled' } },
    { name: 'managed block', options: { installMode: 'legacy', teamMode: 'disabled', mergeAgents: true } },
  ] as const) {
    it(`preserves local edits in a legacy model table without an ownership baseline (${mode.name})`, async () => {
      const wd = await realpath(await mkdtemp(join(tmpdir(), 'omx-setup-legacy-model-edit-')));
      const restoreTty = setMockTty(false);
      const home = join(wd, 'home');
      const restoreHome = setMockHome(home);
      try {
        await mkdir(join(wd, '.omx', 'state'), { recursive: true });
        if (mode.name === 'managed block') {
          await writeFile(join(wd, 'AGENTS.md'), '# Existing local guidance\n');
        }
        const options = { scope: 'project', ...mode.options } as const;
        await runSetupWithCapturedLogs(wd, options);
        const agentsPath = join(wd, 'AGENTS.md');
        const recordPath = join(wd, '.omx', 'agents-guidance.json');
        const generated = await readFile(agentsPath, 'utf-8');
        await rm(recordPath);
        const edited = generated.replace('| Leader/main session |', '| Leader/main session | LOCALLY EDITED |');
        assert.notEqual(edited, generated);
        await writeFile(agentsPath, edited);

        const output = await runSetupWithCapturedLogs(wd, options);

        assert.equal(await readFile(agentsPath, 'utf-8'), edited);
        assert.match(output, /Local edits detected inside the OMX-managed AGENTS\.md region/);
        assert.match(output, /agents_md: updated=0, unchanged=0, backed_up=0, skipped=1, removed=0/);
        assert.equal(await readFile(`${agentsPath}.bak`, 'utf-8'), edited);
        assert.equal(existsSync(recordPath), false);
      } finally {
        restoreHome();
        restoreTty();
        await rm(wd, { recursive: true, force: true });
      }
    });
  }

  it('preserves local edits in a legacy model-table-only AGENTS.md without an ownership baseline', async () => {
    const wd = await realpath(await mkdtemp(join(tmpdir(), 'omx-setup-legacy-model-only-edit-')));
    const restoreTty = setMockTty(false);
    const home = join(wd, 'home');
    const restoreHome = setMockHome(home);
    try {
      await mkdir(join(wd, '.omx', 'state'), { recursive: true });
      const agentsPath = join(wd, 'AGENTS.md');
      const recordPath = join(wd, '.omx', 'agents-guidance.json');
      await writeFile(agentsPath, [
        '# Team Instructions',
        '',
        'Keep this custom guidance.',
        '',
        OMX_MODELS_START_MARKER,
        '## Model Capability Table',
        '',
        '| Role | Model | Reasoning Effort | Use Case |',
        '| --- | --- | --- | --- |',
        '| Leader/main session | config.toml root | `legacy-frontier` | high | stale |',
        OMX_MODELS_END_MARKER,
        '',
        'Footer guidance stays user-owned.',
      ].join('\n'));
      const options = { scope: 'project', installMode: 'legacy', teamMode: 'disabled' } as const;
      await runSetupWithCapturedLogs(wd, options);
      const generated = await readFile(agentsPath, 'utf-8');
      assert.doesNotMatch(generated, /<!-- omx:generated:agents-md -->/);
      assert.doesNotMatch(generated, /<!-- OMX:AGENTS:START -->/);
      await rm(recordPath);
      const edited = generated.replace(
        '## Model Capability Table',
        '## Locally edited model table heading',
      );
      assert.notEqual(edited, generated);
      await writeFile(agentsPath, edited);

      const output = await runSetupWithCapturedLogs(wd, options);

      assert.equal(await readFile(agentsPath, 'utf-8'), edited);
      assert.match(output, /Local edits detected inside the OMX-managed AGENTS\.md region/);
      assert.match(output, /agents_md: updated=0, unchanged=0, backed_up=0, skipped=1, removed=0/);
      assert.equal(await readFile(`${agentsPath}.bak`, 'utf-8'), edited);
      assert.equal(existsSync(recordPath), false);
    } finally {
      restoreHome();
      restoreTty();
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('preserves local edits in a legacy model-table-only AGENTS.md when setup switches to merge-agents', async () => {
    const wd = await realpath(await mkdtemp(join(tmpdir(), 'omx-setup-legacy-model-only-merge-edit-')));
    const restoreTty = setMockTty(false);
    const home = join(wd, 'home');
    const restoreHome = setMockHome(home);
    try {
      await mkdir(join(wd, '.omx', 'state'), { recursive: true });
      const agentsPath = join(wd, 'AGENTS.md');
      const recordPath = join(wd, '.omx', 'agents-guidance.json');
      await writeFile(agentsPath, [
        '# Team Instructions',
        '',
        'Keep this custom guidance.',
        '',
        OMX_MODELS_START_MARKER,
        '## Model Capability Table',
        '',
        '| Role | Model | Reasoning Effort | Use Case |',
        '| --- | --- | --- | --- |',
        '| Leader/main session | config.toml root | `legacy-frontier` | high | stale |',
        OMX_MODELS_END_MARKER,
        '',
        'Footer guidance stays user-owned.',
      ].join('\n'));
      const options = { scope: 'project', installMode: 'legacy', teamMode: 'disabled' } as const;
      await runSetupWithCapturedLogs(wd, options);
      const generated = await readFile(agentsPath, 'utf-8');
      assert.doesNotMatch(generated, /<!-- OMX:AGENTS:START -->/);
      await rm(recordPath);
      const edited = generated.replace(
        '## Model Capability Table',
        '## Locally edited model table heading',
      );
      assert.notEqual(edited, generated);
      await writeFile(agentsPath, edited);

      const output = await runSetupWithCapturedLogs(wd, { ...options, mergeAgents: true });

      assert.equal(await readFile(agentsPath, 'utf-8'), edited);
      assert.match(output, /Local edits detected inside the OMX-managed AGENTS\.md region/);
      assert.match(output, /Skipping AGENTS\.md refresh to preserve them\. Recovery: omx setup --scope project --force/);
      assert.match(output, /agents_md: updated=0, unchanged=0, backed_up=0, skipped=1, removed=0/);
      assert.equal(await readFile(`${agentsPath}.bak`, 'utf-8'), edited);
      assert.equal(existsSync(recordPath), false);
    } finally {
      restoreHome();
      restoreTty();
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('preserves local edits to a model-table use case in a legacy model-table-only AGENTS.md when setup switches to merge-agents', async () => {
    const wd = await realpath(await mkdtemp(join(tmpdir(), 'omx-setup-legacy-model-only-use-case-')));
    const restoreTty = setMockTty(false);
    const home = join(wd, 'home');
    const restoreHome = setMockHome(home);
    try {
      await mkdir(join(wd, '.omx', 'state'), { recursive: true });
      const agentsPath = join(wd, 'AGENTS.md');
      const recordPath = join(wd, '.omx', 'agents-guidance.json');
      await writeFile(agentsPath, [
        '# Team Instructions',
        '',
        'Keep this custom guidance.',
        '',
        OMX_MODELS_START_MARKER,
        '## Model Capability Table',
        '',
        '| Role | Model | Reasoning Effort | Use Case |',
        '| --- | --- | --- | --- |',
        '| Leader/main session | config.toml root | `legacy-frontier` | high | stale |',
        OMX_MODELS_END_MARKER,
        '',
        'Footer guidance stays user-owned.',
      ].join('\n'));
      const options = { scope: 'project', installMode: 'legacy', teamMode: 'disabled' } as const;
      await runSetupWithCapturedLogs(wd, options);
      const generated = await readFile(agentsPath, 'utf-8');
      assert.doesNotMatch(generated, /<!-- omx:generated:agents-md -->/);
      await rm(recordPath);
      const edited = generated.replace(
        'Primary leader/orchestrator for planning, coordination, and delegation.',
        'Locally edited model-table use case.',
      );
      assert.notEqual(edited, generated);
      await writeFile(agentsPath, edited);

      const output = await runSetupWithCapturedLogs(wd, { ...options, mergeAgents: true });

      assert.equal(await readFile(agentsPath, 'utf-8'), edited);
      assert.match(output, /Local edits detected inside the OMX-managed AGENTS\.md region/);
      assert.match(output, /Skipping AGENTS\.md refresh to preserve them\. Recovery: omx setup --scope project --force/);
      assert.match(output, /agents_md: updated=0, unchanged=0, backed_up=0, skipped=1, removed=0/);
      assert.equal(await readFile(`${agentsPath}.bak`, 'utf-8'), edited);
      assert.equal(existsSync(recordPath), false);
    } finally {
      restoreHome();
      restoreTty();
      await rm(wd, { recursive: true, force: true });
    }
  });

  for (const variant of [
    { name: 'ordinary refresh', mergeAgents: false },
    { name: 'merge-agents switch', mergeAgents: true },
  ] as const) {
    it(`preserves a locally edited model-table header in a legacy model-table-only AGENTS.md without an ownership baseline (${variant.name})`, async () => {
      const wd = await realpath(await mkdtemp(join(tmpdir(), 'omx-setup-legacy-model-only-header-edit-')));
      const restoreTty = setMockTty(false);
      const home = join(wd, 'home');
      const restoreHome = setMockHome(home);
      try {
        await mkdir(join(wd, '.omx', 'state'), { recursive: true });
        const agentsPath = join(wd, 'AGENTS.md');
        const recordPath = join(wd, '.omx', 'agents-guidance.json');
        await writeFile(agentsPath, [
          '# Team Instructions',
          '',
          'Keep this custom guidance.',
          '',
          OMX_MODELS_START_MARKER,
          '## Model Capability Table',
          '',
          '| Role | Model | Reasoning Effort | Use Case |',
          '| --- | --- | --- | --- |',
          '| Leader/main session | config.toml root | `legacy-frontier` | high | stale |',
          OMX_MODELS_END_MARKER,
          '',
          'Footer guidance stays user-owned.',
        ].join('\n'));
        const options = { scope: 'project', installMode: 'legacy', teamMode: 'disabled' } as const;
        await runSetupWithCapturedLogs(wd, options);
        const generated = await readFile(agentsPath, 'utf-8');
        assert.doesNotMatch(generated, /<!-- omx:generated:agents-md -->/);
        await rm(recordPath);
        const edited = generated.replace(
          '| Role | Tier | Model | Reasoning Effort | Use Case |',
          '| Role | Tier | Model | Locally edited column | Use Case |',
        );
        assert.notEqual(edited, generated);
        await writeFile(agentsPath, edited);

        const output = await runSetupWithCapturedLogs(
          wd,
          variant.mergeAgents ? { ...options, mergeAgents: true } : options,
        );

        assert.equal(await readFile(agentsPath, 'utf-8'), edited);
        assert.match(output, /Local edits detected inside the OMX-managed AGENTS\.md region/);
        assert.match(output, /Skipping AGENTS\.md refresh to preserve them\. Recovery: omx setup --scope project --force/);
        assert.match(output, /agents_md: updated=0, unchanged=0, backed_up=0, skipped=1, removed=0/);
        assert.equal(await readFile(`${agentsPath}.bak`, 'utf-8'), edited);
        assert.equal(existsSync(recordPath), false);
      } finally {
        restoreHome();
        restoreTty();
        await rm(wd, { recursive: true, force: true });
      }
    });
  }

  for (const variant of [
    { name: 'ordinary refresh', mergeAgents: false },
    { name: 'merge-agents switch', mergeAgents: true },
  ] as const) {
    it(`preserves a locally edited four-column model-table header without an ownership baseline (${variant.name})`, async () => {
      const wd = await realpath(await mkdtemp(join(tmpdir(), 'omx-setup-legacy-model-only-4col-header-edit-')));
      const restoreTty = setMockTty(false);
      const home = join(wd, 'home');
      const restoreHome = setMockHome(home);
      try {
        await mkdir(join(wd, '.omx', 'state'), { recursive: true });
        const agentsPath = join(wd, 'AGENTS.md');
        const recordPath = join(wd, '.omx', 'agents-guidance.json');
        const edited = [
          '# Team Instructions',
          '',
          'Keep this custom guidance.',
          '',
          OMX_MODELS_START_MARKER,
          '## Model Capability Table',
          '',
          '| Role | Model | Locally edited column | Use Case |',
          '| --- | --- | --- | --- |',
          '| Leader/main session | `legacy-frontier` | high | stale |',
          OMX_MODELS_END_MARKER,
          '',
          'Footer guidance stays user-owned.',
        ].join('\n');
        await writeFile(agentsPath, edited);
        const options = { scope: 'project', installMode: 'legacy', teamMode: 'disabled' } as const;

        const output = await runSetupWithCapturedLogs(
          wd,
          variant.mergeAgents ? { ...options, mergeAgents: true } : options,
        );

        assert.equal(await readFile(agentsPath, 'utf-8'), edited);
        assert.match(output, /Local edits detected inside the OMX-managed AGENTS\.md region/);
        assert.match(output, /Skipping AGENTS\.md refresh to preserve them\. Recovery: omx setup --scope project --force/);
        assert.match(output, /agents_md: updated=0, unchanged=0, backed_up=0, skipped=1, removed=0/);
        assert.equal(await readFile(`${agentsPath}.bak`, 'utf-8'), edited);
        assert.equal(existsSync(recordPath), false);
      } finally {
        restoreHome();
        restoreTty();
        await rm(wd, { recursive: true, force: true });
      }
    });
  }

  for (const variant of [
    { name: 'ordinary refresh', mergeAgents: false },
    { name: 'merge-agents switch', mergeAgents: true },
  ] as const) {
    it(`preserves a locally edited model-table heading in a legacy four-column model-table-only AGENTS.md without an ownership baseline (${variant.name})`, async () => {
      const wd = await realpath(await mkdtemp(join(tmpdir(), 'omx-setup-legacy-model-only-4col-heading-edit-')));
      const restoreTty = setMockTty(false);
      const home = join(wd, 'home');
      const restoreHome = setMockHome(home);
      try {
        await mkdir(join(wd, '.omx', 'state'), { recursive: true });
        const agentsPath = join(wd, 'AGENTS.md');
        const recordPath = join(wd, '.omx', 'agents-guidance.json');
        const edited = [
          '# Team Instructions',
          '',
          'Keep this custom guidance.',
          '',
          OMX_MODELS_START_MARKER,
          '## Locally edited model table heading',
          '',
          '| Role | Model | Reasoning Effort | Use Case |',
          '| --- | --- | --- | --- |',
          '| Leader/main session | `legacy-frontier` | high | stale |',
          OMX_MODELS_END_MARKER,
          '',
          'Footer guidance stays user-owned.',
        ].join('\n');
        await writeFile(agentsPath, edited);
        const options = { scope: 'project', installMode: 'legacy', teamMode: 'disabled' } as const;

        const output = await runSetupWithCapturedLogs(
          wd,
          variant.mergeAgents ? { ...options, mergeAgents: true } : options,
        );

        assert.equal(await readFile(agentsPath, 'utf-8'), edited);
        assert.match(output, /Local edits detected inside the OMX-managed AGENTS\.md region/);
        assert.match(output, /Skipping AGENTS\.md refresh to preserve them\. Recovery: omx setup --scope project --force/);
        assert.match(output, /agents_md: updated=0, unchanged=0, backed_up=0, skipped=1, removed=0/);
        assert.equal(await readFile(`${agentsPath}.bak`, 'utf-8'), edited);
        assert.equal(existsSync(recordPath), false);
      } finally {
        restoreHome();
        restoreTty();
        await rm(wd, { recursive: true, force: true });
      }
    });
  }

  it('preserves a deleted model-table row in a legacy model-table-only AGENTS.md when setup switches to merge-agents', async () => {
    const wd = await realpath(await mkdtemp(join(tmpdir(), 'omx-setup-legacy-model-only-delete-row-')));
    const restoreTty = setMockTty(false);
    const home = join(wd, 'home');
    const restoreHome = setMockHome(home);
    try {
      await mkdir(join(wd, '.omx', 'state'), { recursive: true });
      const agentsPath = join(wd, 'AGENTS.md');
      const recordPath = join(wd, '.omx', 'agents-guidance.json');
      await writeFile(agentsPath, [
        '# Team Instructions',
        '',
        'Keep this custom guidance.',
        '',
        OMX_MODELS_START_MARKER,
        '## Model Capability Table',
        '',
        '| Role | Model | Reasoning Effort | Use Case |',
        '| --- | --- | --- | --- |',
        '| Leader/main session | config.toml root | `legacy-frontier` | high | stale |',
        OMX_MODELS_END_MARKER,
        '',
        'Footer guidance stays user-owned.',
      ].join('\n'));
      const options = { scope: 'project', installMode: 'legacy', teamMode: 'disabled' } as const;
      await runSetupWithCapturedLogs(wd, options);
      const generated = await readFile(agentsPath, 'utf-8');
      assert.doesNotMatch(generated, /<!-- omx:generated:agents-md -->/);
      await rm(recordPath);
      const edited = generated
        .split('\n')
        .filter((line) => !line.startsWith('| `designer` |'))
        .join('\n');
      assert.notEqual(edited, generated);
      await writeFile(agentsPath, edited);

      const output = await runSetupWithCapturedLogs(wd, { ...options, mergeAgents: true });

      assert.equal(await readFile(agentsPath, 'utf-8'), edited);
      assert.match(output, /Local edits detected inside the OMX-managed AGENTS\.md region/);
      assert.match(output, /Skipping AGENTS\.md refresh to preserve them\. Recovery: omx setup --scope project --force/);
      assert.match(output, /agents_md: updated=0, unchanged=0, backed_up=0, skipped=1, removed=0/);
      assert.equal(await readFile(`${agentsPath}.bak`, 'utf-8'), edited);
      assert.equal(existsSync(recordPath), false);
    } finally {
      restoreHome();
      restoreTty();
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('refreshes local-config model cells in a legacy managed AGENTS.md without a baseline', async () => {
    const wd = await realpath(await mkdtemp(join(tmpdir(), 'omx-setup-legacy-model-config-')));
    const restoreTty = setMockTty(false);
    const home = join(wd, 'home');
    const restoreHome = setMockHome(home);
    const savedEnv = {
      frontier: process.env.OMX_DEFAULT_FRONTIER_MODEL,
      standard: process.env.OMX_DEFAULT_STANDARD_MODEL,
      spark: process.env.OMX_DEFAULT_SPARK_MODEL,
    };
    const restoreEnv = () => {
      for (const [key, value] of [
        ['OMX_DEFAULT_FRONTIER_MODEL', savedEnv.frontier],
        ['OMX_DEFAULT_STANDARD_MODEL', savedEnv.standard],
        ['OMX_DEFAULT_SPARK_MODEL', savedEnv.spark],
      ] as const) {
        if (typeof value === 'string') process.env[key] = value;
        else delete process.env[key];
      }
    };
    try {
      await mkdir(join(wd, '.omx', 'state'), { recursive: true });
      delete process.env.OMX_DEFAULT_FRONTIER_MODEL;
      delete process.env.OMX_DEFAULT_STANDARD_MODEL;
      delete process.env.OMX_DEFAULT_SPARK_MODEL;
      const options = {
        scope: 'project',
        installMode: 'legacy',
        teamMode: 'disabled',
        mergeAgents: true,
      } as const;
      await writeFile(join(wd, 'AGENTS.md'), '# Existing local guidance\n');
      await runSetupWithCapturedLogs(wd, options);
      const agentsPath = join(wd, 'AGENTS.md');
      const recordPath = join(wd, '.omx', 'agents-guidance.json');
      const generated = await readFile(agentsPath, 'utf-8');
      await writeFile(agentsPath, `${generated}\n${'user footer '.repeat(300)}\n`);
      await rm(recordPath);
      process.env.OMX_DEFAULT_FRONTIER_MODEL = 'custom-long-frontier-model-name';
      process.env.OMX_DEFAULT_STANDARD_MODEL = 'custom-long-standard-model-name';

      const output = await runSetupWithCapturedLogs(wd, options);

      const refreshed = await readFile(agentsPath, 'utf-8');
      assert.match(output, /agents_md: updated=1, unchanged=0, backed_up=1, skipped=0, removed=0/);
      assert.match(refreshed, /custom-long-frontier-model-name/);
      assert.match(refreshed, /# Existing local guidance/);
      assert.equal(existsSync(recordPath), true);
    } finally {
      restoreEnv();
      restoreHome();
      restoreTty();
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('refreshes and migrates legacy single-digest AGENTS.md ownership records without a conflict', async () => {
    const wd = await realpath(await mkdtemp(join(tmpdir(), 'omx-setup-legacy-record-')));
    const restoreTty = setMockTty(false);
    const home = join(wd, 'home');
    const restoreHome = setMockHome(home);
    try {
      await mkdir(join(wd, '.omx', 'state'), { recursive: true });
      const initialOptions = {
        scope: 'project',
        installMode: 'legacy',
        teamMode: 'enabled',
      } as const;
      await runSetupWithCapturedLogs(wd, initialOptions);
      const agentsPath = join(wd, 'AGENTS.md');
      const recordPath = join(wd, '.omx', 'agents-guidance.json');
      const generated = await readFile(agentsPath, 'utf-8');
      const digest = managedAgentsDigest(generated);
      assert.ok(digest);
      await writeFile(recordPath, JSON.stringify({ version: 1, sha256: digest }) + '\n');

      const output = await runSetupWithCapturedLogs(wd, {
        ...initialOptions,
        teamMode: 'disabled',
      });
      assert.doesNotMatch(output, /Local edits detected inside the OMX-managed AGENTS\.md region/);
      assert.match(output, /agents_md: updated=1/);
      const record = JSON.parse(await readFile(recordPath, 'utf-8')) as Record<string, unknown>;
      assert.equal(record.schemaVersion, 1);
      assert.equal(record.scope, 'project');
      assert.ok(Array.isArray(record.managedSections) && record.managedSections.length > 0);
      assert.equal(record.version, undefined);
    } finally {
      restoreHome();
      restoreTty();
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('refreshes and migrates a legacy single-digest baseline when a padded user policy block sits between adjacent generated lines', async () => {
    const wd = await realpath(await mkdtemp(join(tmpdir(), 'omx-setup-legacy-record-policy-')));
    const restoreTty = setMockTty(false);
    const home = join(wd, 'home');
    const restoreHome = setMockHome(home);
    try {
      await mkdir(join(wd, '.omx', 'state'), { recursive: true });
      const options = {
        scope: 'project',
        installMode: 'legacy',
        teamMode: 'enabled',
      } as const;
      await runSetupWithCapturedLogs(wd, options);
      const agentsPath = join(wd, 'AGENTS.md');
      const recordPath = join(wd, '.omx', 'agents-guidance.json');
      const generated = await readFile(agentsPath, 'utf-8');
      const digest = managedAgentsDigest(generated);
      assert.ok(digest);
      await writeFile(recordPath, JSON.stringify({ version: 1, sha256: digest }) + '\n');

      const firstLine = 'You are running with oh-my-codex (OMX), a coordination layer for Codex CLI.';
      const anchor = 'This AGENTS.md is the top-level operating contract for the workspace.';
      const policyBlock = [
        OMX_USER_POLICY_START_MARKER,
        'Keep durable operator guidance.',
        OMX_USER_POLICY_END_MARKER,
      ].join('\n');
      const withPolicy = generated.replace(
        `${firstLine}\n${anchor}`,
        `${firstLine}\n\n${policyBlock}\n\n${anchor}`,
      );
      assert.notEqual(withPolicy, generated);
      await writeFile(agentsPath, withPolicy);

      const output = await runSetupWithCapturedLogs(wd, options);

      const refreshed = await readFile(agentsPath, 'utf-8');
      assert.doesNotMatch(output, /Local edits detected inside the OMX-managed AGENTS\.md region/);
      assert.match(output, /AGENTS\.md already up to date/);
      assert.equal(existsSync(`${agentsPath}.bak`), false);
      assert.equal(refreshed, withPolicy);
      assert.equal(countOccurrences(refreshed, policyBlock), 1);
      const record = JSON.parse(await readFile(recordPath, 'utf-8')) as Record<string, unknown>;
      assert.equal(record.schemaVersion, 1);
      assert.equal(record.scope, 'project');
      assert.ok(Array.isArray(record.managedSections) && record.managedSections.length > 0);
      assert.equal(record.version, undefined);
    } finally {
      restoreHome();
      restoreTty();
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('preserves a user edit made while an AGENTS.md overwrite prompt is open', async () => {
    const wd = await realpath(await mkdtemp(join(tmpdir(), 'omx-setup-concurrent-overwrite-')));
    const restoreTty = setMockTty(false);
    const home = join(wd, 'home');
    const restoreHome = setMockHome(home);
    try {
      await mkdir(join(wd, '.omx', 'state'), { recursive: true });
      const agentsPath = join(wd, 'AGENTS.md');
      const initial = '# Local repository guidance\n';
      const edited = '# Local repository guidance edited during prompt\n';
      await writeFile(agentsPath, initial);

      const output = await runSetupWithCapturedLogs(wd, {
        scope: 'project',
        installMode: 'legacy',
        teamMode: 'disabled',
        agentsOverwritePrompt: async (path) => {
          assert.equal(path, agentsPath);
          await writeFile(agentsPath, edited);
          return true;
        },
      });

      assert.equal(await readFile(agentsPath, 'utf-8'), edited);
      assert.match(output, /changed during setup; skipped AGENTS\.md overwrite/);
      assert.equal(existsSync(join(wd, '.omx', 'agents-guidance.json')), false);
    } finally {
      restoreHome();
      restoreTty();
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('writes versioned per-section AGENTS.md ownership records', async () => {
    const wd = await realpath(await mkdtemp(join(tmpdir(), 'omx-setup-versioned-record-')));
    const restoreTty = setMockTty(false);
    const home = join(wd, 'home');
    const restoreHome = setMockHome(home);
    try {
      await mkdir(join(wd, '.omx', 'state'), { recursive: true });
      await runSetupWithCapturedLogs(wd, {
        scope: 'project',
        installMode: 'legacy',
        teamMode: 'enabled',
      });
      const recordPath = join(wd, '.omx', 'agents-guidance.json');
      const record = JSON.parse(await readFile(recordPath, 'utf-8')) as {
        schemaVersion: unknown;
        generatorVersion: unknown;
        scope: unknown;
        managedSections: Array<{ id: unknown; sha256: unknown }>;
      };
      assert.equal(record.schemaVersion, 1);
      assert.equal(typeof record.generatorVersion, 'string');
      assert.ok(typeof record.generatorVersion === 'string' && record.generatorVersion.length > 0);
      assert.equal(record.scope, 'project');
      const ids = record.managedSections.map((section) => section.id);
      assert.ok(ids.includes('generated-file'), ids.join(','));
      assert.ok(ids.includes('model-table'), ids.join(','));
      for (const section of record.managedSections) {
        assert.equal(typeof section.id, 'string');
        assert.match(String(section.sha256), /^[0-9a-f]{64}$/);
      }
    } finally {
      restoreHome();
      restoreTty();
      await rm(wd, { recursive: true, force: true });
    }
  });

  for (const installMode of ['legacy', 'plugin'] as const) {
    it(`preserves an unsupported-version AGENTS.md baseline on an unchanged ${installMode} refresh`, async () => {
      const wd = await realpath(await mkdtemp(join(tmpdir(), `omx-setup-${installMode}-unknown-record-`)));
      const restoreTty = setMockTty(false);
      const home = join(wd, 'home');
      const restoreHome = setMockHome(home);
      try {
        await mkdir(join(wd, '.omx', 'state'), { recursive: true });
        const options = {
          scope: 'project',
          installMode,
          teamMode: 'disabled',
          pluginAgentsMdPrompt: async () => true,
          pluginDeveloperInstructionsPrompt: async () => false,
        } as const;
        await runSetupWithCapturedLogs(wd, options);
        const agentsPath = join(wd, 'AGENTS.md');
        const recordPath = join(wd, '.omx', 'agents-guidance.json');
        const generated = await readFile(agentsPath, 'utf-8');
        const baseline = JSON.parse(await readFile(recordPath, 'utf-8')) as Record<string, unknown>;
        const unsupported = `${JSON.stringify({ ...baseline, schemaVersion: 2 }, null, 2)}\n`;
        await writeFile(recordPath, unsupported);

        const output = await runSetupWithCapturedLogs(wd, options);
        assert.equal(await readFile(agentsPath, 'utf-8'), generated);
        assert.equal(await readFile(recordPath, 'utf-8'), unsupported);
        assert.match(output, /unsupported schema version|ownership baseline is invalid/i);
        assert.match(output, /agents_md: updated=0, unchanged=0, backed_up=0, skipped=1, removed=0/);

        const backupPath = `${agentsPath}.bak`;
        assert.equal(existsSync(backupPath), true);
        const dryRunForceOutput = await runSetupWithCapturedLogs(wd, { ...options, force: true, dryRun: true });
        assert.equal(await readFile(agentsPath, 'utf-8'), generated);
        assert.equal(await readFile(recordPath, 'utf-8'), unsupported);
        assert.equal(existsSync(`${backupPath}.1`), false);
        assert.match(dryRunForceOutput, /Would back up local AGENTS\.md edits to /);
        assert.match(dryRunForceOutput, /agents_md: updated=0, unchanged=1, backed_up=0, skipped=0, removed=0/);
      } finally {
        restoreHome();
        restoreTty();
        await rm(wd, { recursive: true, force: true });
      }
    });
  }

  for (const installMode of ['legacy', 'plugin'] as const) {
    it(`reports an unsupported baseline when a conflicted ${installMode} AGENTS.md refresh has incoming changes`, async () => {
      const wd = await realpath(await mkdtemp(join(tmpdir(), `omx-setup-${installMode}-changed-unknown-record-`)));
      const restoreTty = setMockTty(false);
      const home = join(wd, 'home');
      const restoreHome = setMockHome(home);
      try {
        await mkdir(join(wd, '.omx', 'state'), { recursive: true });
        const options = {
          scope: 'project',
          installMode,
          teamMode: 'disabled',
          pluginAgentsMdPrompt: async () => true,
          pluginDeveloperInstructionsPrompt: async () => false,
        } as const;
        await runSetupWithCapturedLogs(wd, options);
        const agentsPath = join(wd, 'AGENTS.md');
        const recordPath = join(wd, '.omx', 'agents-guidance.json');
        const generated = await readFile(agentsPath, 'utf-8');
        const baseline = JSON.parse(await readFile(recordPath, 'utf-8')) as Record<string, unknown>;
        const unsupported = `${JSON.stringify({ ...baseline, schemaVersion: 2 }, null, 2)}\n`;
        await writeFile(recordPath, unsupported);

        const output = await runSetupWithCapturedLogs(wd, { ...options, teamMode: 'enabled' });

        assert.equal(await readFile(agentsPath, 'utf-8'), generated);
        assert.equal(await readFile(recordPath, 'utf-8'), unsupported);
        assert.match(output, /recorded AGENTS\.md ownership baseline is invalid or has an unsupported schema version/i);
        assert.doesNotMatch(output, /Local edits detected inside/);
        assert.match(output, /agents_md: updated=0, unchanged=0, backed_up=0, skipped=1, removed=0/);
        assert.equal(await readFile(`${agentsPath}.bak`, 'utf-8'), generated);
      } finally {
        restoreHome();
        restoreTty();
        await rm(wd, { recursive: true, force: true });
      }
    });
  }
});
