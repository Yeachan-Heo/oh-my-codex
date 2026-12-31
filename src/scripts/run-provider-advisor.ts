#!/usr/bin/env node
import { mkdir, writeFile } from 'fs/promises';
import { join } from 'path';
import process from 'process';
import { spawnSync } from 'child_process';
import { CLAUDE_SKIP_PERMISSIONS_FLAG } from '../cli/constants.js';
import { THRONG_VIA_MISE_MISE_SPEC, throngViaMiseUnsupportedMessage } from './throng-via-mise.js';

const PROVIDER_BINARIES: Record<string, string> = {
  claude: 'claude',
  gemini: 'gemini',
  throng: 'throng',
};
const ASK_ORIGINAL_TASK_ENV = 'OMX_ASK_ORIGINAL_TASK';
const ISSUE_WORK_PROMPT_PATTERNS = [
  /\bgh\s+issue\b/i,
  /\b(?:fix|work on|work|investigate|implement|triage|debug|review|handle)\s+issue\s*#?\d+\b/i,
  /\bissue\s*#\d+\b/i,
];

function usage(): void {
  console.error('Usage: omx ask <claude|gemini|throng> "<prompt>"');
  console.error('Legacy direct usage: node scripts/run-provider-advisor.js <claude|gemini|throng> <prompt...>');
  console.error('                 or: node scripts/run-provider-advisor.js claude --print "<prompt>"');
  console.error('                 or: node scripts/run-provider-advisor.js gemini --prompt "<prompt>"');
  console.error('                 or: node scripts/run-provider-advisor.js throng --model <selector> --prompt "<prompt>"');
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'task';
}

function timestampToken(date = new Date()): string {
  return date.toISOString().replace(/[:.]/g, '-');
}

function parseArgs(argv: string[]): { provider: string; prompt: string; viaMise?: boolean; model?: string } {
  const [providerRaw, ...rest] = argv;
  const provider = (providerRaw || '').toLowerCase();

  if (!provider || !(provider in PROVIDER_BINARIES)) {
    usage();
    process.exit(1);
  }

  if (rest.length === 0) {
    usage();
    process.exit(1);
  }

  let index = 0;
  let viaMise = false;
  let model: string | undefined;
  if (provider === 'throng') {
    while (index < rest.length) {
      const token = rest[index];
      if (token === '--via-mise') {
        viaMise = true;
        index += 1;
        continue;
      }
      if (token === '--model') {
        const selector = rest[index + 1]?.trim();
        if (!selector || selector.startsWith('-')) {
          usage();
          process.exit(1);
        }
        model = selector;
        index += 2;
        continue;
      }
      if (token.startsWith('--model=')) {
        const selector = token.slice('--model='.length).trim();
        if (!selector || selector.startsWith('-')) {
          usage();
          process.exit(1);
        }
        model = selector;
        index += 1;
        continue;
      }
      break;
    }
  }

  const promptTokens = rest.slice(index);
  if (promptTokens.length === 0) {
    usage();
    process.exit(1);
  }

  const isPromptFlag = promptTokens[0] === '-p' || promptTokens[0] === '--print' || promptTokens[0] === '--prompt';
  const prompt = (isPromptFlag ? promptTokens.slice(1) : promptTokens).join(' ').trim();
  if (!prompt) {
    usage();
    process.exit(1);
  }

  return {
    provider,
    prompt,
    ...(viaMise ? { viaMise: true } : {}),
    ...(model ? { model } : {}),
  };
}

function ensureBinary(binary: string): void {
  const probe = spawnSync(binary, ['--version'], {
    stdio: 'ignore',
    encoding: 'utf8',
      windowsHide: true,
    });

  if (probe.error && (probe.error as NodeJS.ErrnoException).code === 'ENOENT') {
    const verify = `${binary} --version`;
    console.error(`[ask-${binary}] Missing required local CLI binary: ${binary}`);
    console.error(`[ask-${binary}] Install/configure ${binary} CLI, then verify with: ${verify}`);
    process.exit(1);
  }
}

function shouldUseClaudeIssuePermissionsBypass(provider: string, prompt: string): boolean {
  if (provider !== 'claude') return false;
  const trimmed = prompt.trim();
  if (trimmed === '') return false;
  return ISSUE_WORK_PROMPT_PATTERNS.some((pattern) => pattern.test(trimmed));
}

function buildProviderLaunchArgs(provider: string, prompt: string, originalTask: string): string[] {
  const promptArgs = provider === 'claude'
    ? ['-p', '--', prompt]
    : ['-p', prompt];

  return shouldUseClaudeIssuePermissionsBypass(provider, originalTask)
    ? [CLAUDE_SKIP_PERMISSIONS_FLAG, ...promptArgs]
    : promptArgs;
}

function buildSummary(exitCode: number, output: string): string {
  if (exitCode === 0) {
    return 'Provider completed successfully. Review the raw output for details.';
  }

  const firstLine = output
    .split('\n')
    .map((line) => line.trim())
    .find(Boolean);

  return firstLine
    ? `Provider command failed (exit ${exitCode}): ${firstLine}`
    : `Provider command failed with exit code ${exitCode}.`;
}

function buildActionItems(exitCode: number): string[] {
  if (exitCode === 0) {
    return ['Review the response and extract decisions you want to apply.', 'Capture follow-up implementation tasks if needed.'];
  }

  return ['Inspect the raw output error details.', 'Fix CLI/auth/environment issues and rerun the command.'];
}

async function writeArtifact({ provider, originalTask, finalPrompt, rawOutput, exitCode, model }: {
  provider: string;
  originalTask: string;
  finalPrompt: string;
  rawOutput: string;
  exitCode: number;
  model?: string;
}): Promise<string> {
  const root = process.cwd();
  const artifactDir = join(root, '.omx', 'artifacts');
  const slug = slugify(originalTask);
  const timestamp = timestampToken();
  const artifactPath = join(artifactDir, `${provider}-${slug}-${timestamp}.md`);

  const summary = buildSummary(exitCode, rawOutput);
  const actionItems = buildActionItems(exitCode);

  const body = [
    `# ${provider} advisor artifact`,
    '',
    `- Provider: ${provider}`,
    `- Exit code: ${exitCode}`,
    `- Created at: ${new Date().toISOString()}`,
    ...(model ? [`- Requested model: ${model}`] : []),
    '',
    '## Original task',
    '',
    originalTask,
    '',
    '## Final prompt',
    '',
    finalPrompt,
    '',
    '## Raw output',
    '',
    '```text',
    rawOutput || '(no output)',
    '```',
    '',
    '## Concise summary',
    '',
    summary,
    '',
    '## Action items',
    '',
    ...actionItems.map((item) => `- ${item}`),
    '',
  ].join('\n');

  await mkdir(artifactDir, { recursive: true });
  await writeFile(artifactPath, body, 'utf8');
  return artifactPath;
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const { provider, prompt, viaMise = false, model } = parseArgs(argv);
  if (viaMise) {
    const unsupported = throngViaMiseUnsupportedMessage(process.platform, process.arch);
    if (unsupported) {
      console.error(unsupported);
      process.exit(1);
    }
    if (model) {
      console.error('[ask-throng] --model is not compatible with --via-mise. Install Throng on PATH and omit --via-mise to select a model per call.');
      process.exit(1);
    }
  }
  const binary = viaMise ? 'mise' : PROVIDER_BINARIES[provider];
  const originalTask = process.env[ASK_ORIGINAL_TASK_ENV] ?? prompt;

  ensureBinary(binary);

  const launchArgs = provider === 'throng'
    ? [
        ...(viaMise ? ['--no-config', 'x', THRONG_VIA_MISE_MISE_SPEC, '--', 'throng'] : []),
        '--mode', 'plan',
        ...(model ? ['--model', model] : []),
        '-p', '-',
      ]
    : buildProviderLaunchArgs(provider, prompt, originalTask);

  const run = spawnSync(binary, launchArgs, {
    encoding: 'utf8',
    maxBuffer: 10 * 1024 * 1024,
    input: provider === 'throng' ? prompt : undefined,
    windowsHide: true,
  });

  const stdout = run.stdout || '';
  const stderr = run.stderr || '';
  const rawOutput = [stdout, stderr].filter(Boolean).join(stdout && stderr ? '\n\n' : '');
  const exitCode = typeof run.status === 'number' ? run.status : 1;

  const artifactPath = await writeArtifact({
    provider,
    originalTask,
    finalPrompt: prompt,
    rawOutput,
    exitCode,
    ...(model ? { model } : {}),
  });

  console.log(artifactPath);

  if (run.error) {
    console.error(`[ask-${provider}] ${run.error.message}`);
  }

  if (exitCode !== 0) {
    process.exit(exitCode);
  }
}

main().catch((error) => {
  console.error(`[run-provider-advisor] ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
