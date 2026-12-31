import { spawnSync } from 'child_process';
import { existsSync } from 'fs';
import { readFile, readdir } from 'fs/promises';
import { isAbsolute, join } from 'path';
import { constants as osConstants } from 'os';
import { parse as parseToml } from '@iarna/toml';
import { NATIVE_AGENT_NAME_PATTERN, TEAM_MODE_NATIVE_AGENT_NAMES } from '../agents/policy.js';
import { getPackageRoot } from '../utils/package.js';
import { codexAgentsDir, codexHome } from '../utils/paths.js';
import { resolveCodexHomeForLaunch } from './codex-home.js';

export const ASK_USAGE = [
  'Usage: omx ask <claude|gemini|throng> <question or task>',
  '   or: omx ask <claude|gemini|throng> -p "<prompt>"',
  '   or: omx ask throng --model "codex/<model>@<effort>" --prompt "<prompt>" (Throng 0.6+, on PATH or with --via-mise)',
  '   or: omx ask throng --via-mise "<prompt>" (download Throng 0.6.8 from GitLab via mise and run in plan mode)',
  '   or: omx ask claude --print "<prompt>"',
  '   or: omx ask gemini --prompt "<prompt>"',
  '   or: omx ask <claude|gemini|throng> --agent-prompt <role> "<prompt>"',
  '   or: omx ask <claude|gemini|throng> --agent-prompt=<role> --prompt "<prompt>"',
].join('\n');

const ASK_PROVIDERS = ['claude', 'gemini', 'throng'] as const;
type AskProvider = typeof ASK_PROVIDERS[number];
const ASK_PROVIDER_SET = new Set<string>(ASK_PROVIDERS);
const ASK_ADVISOR_SCRIPT_ENV = 'OMX_ASK_ADVISOR_SCRIPT';
const ASK_AGENT_PROMPT_FLAG = '--agent-prompt';
const ASK_ORIGINAL_TASK_ENV = 'OMX_ASK_ORIGINAL_TASK';

export interface ParsedAskArgs {
  provider: AskProvider;
  prompt: string;
  agentPromptRole?: string;
  viaMise?: boolean;
  model?: string;
}

function askUsageError(reason: string): Error {
  return new Error(`${reason}\n${ASK_USAGE}`);
}

function parseNativeRoleInstructions(content: string, path: string): string {
  let instructions: unknown;
  try {
    instructions = parseToml(content).developer_instructions;
  } catch (error) {
    throw new Error(`[ask] invalid native agent TOML: ${path}`, { cause: error });
  }

  const prompt = typeof instructions === 'string' ? instructions.trim() : '';
  if (!prompt) {
    throw new Error(`[ask] ${path} must define non-empty developer_instructions.`);
  }
  return prompt;
}

async function resolveAgentPromptContent(
  role: string,
  packageRoot: string,
): Promise<string> {
  const roleName = role.trim();
  if (!NATIVE_AGENT_NAME_PATTERN.test(roleName)) {
    throw new Error(`[ask] invalid --agent-prompt role "${role}". Use letters, digits, hyphens, or underscores, starting with a letter or digit.`);
  }

  const codexHomeDir = resolveCodexHomeForLaunch(process.cwd())?.trim() || codexHome();
  const lowercaseRole = roleName.toLowerCase();
  // Preserve the legacy case-insensitive lookup and prefer the exact native agent name.
  const sources = [
    { dir: join(codexHomeDir, 'prompts'), extension: '.md', names: new Set([lowercaseRole, roleName]) },
    { dir: codexAgentsDir(codexHomeDir), extension: '.toml', names: new Set([roleName, lowercaseRole]) },
    {
      dir: join(packageRoot, 'prompts'),
      extension: '.md',
      names: [lowercaseRole],
      excludedRoles: TEAM_MODE_NATIVE_AGENT_NAMES,
    },
  ];
  for (const { dir, extension, names, excludedRoles } of sources) {
    for (const name of names) {
      if (excludedRoles?.has(name)) continue;
      const path = join(dir, `${name}${extension}`);
      let content: string;
      try {
        content = await readFile(path, 'utf-8');
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
        throw error;
      }

      if (extension === '.toml') return parseNativeRoleInstructions(content, path);
      const prompt = content.trim();
      if (!prompt) {
        throw new Error(`[ask] --agent-prompt role "${name}" is empty: ${path}`);
      }
      return prompt;
    }
  }

  const discoveredRoles = await Promise.all(sources.map(async ({ dir, extension, excludedRoles }) => {
    const files = await readdir(dir).catch(() => []);
    return files
      .filter((file) => file.endsWith(extension))
      .map((file) => file.slice(0, -extension.length))
      .filter((name) => NATIVE_AGENT_NAME_PATTERN.test(name) && !excludedRoles?.has(name));
  }));
  const availableRoles = [...new Set(discoveredRoles.flat())].sort();
  const availableSuffix = availableRoles.length > 0
    ? ` Available roles: ${availableRoles.join(', ')}.`
    : '';
  const searched = sources.map(({ dir }) => dir).join(', ');
  throw new Error(`[ask] --agent-prompt role "${roleName}" not found in ${searched}.${availableSuffix}`);
}

export function parseAskArgs(args: readonly string[]): ParsedAskArgs {
  const [providerRaw, ...rest] = args;
  const provider = (providerRaw || '').toLowerCase();

  if (!provider || !ASK_PROVIDER_SET.has(provider)) {
    throw askUsageError(`Invalid provider "${providerRaw || ''}". Expected one of: ${ASK_PROVIDERS.join(', ')}.`);
  }

  if (rest.length === 0) {
    throw askUsageError('Missing prompt text.');
  }

  let viaMise = false;
  let agentPromptRole: string | undefined;
  let model: string | undefined;
  let prompt = '';

  for (let i = 0; i < rest.length; i += 1) {
    const token = rest[i];
    if (provider === 'throng' && !prompt && token === '--via-mise') {
      viaMise = true;
      continue;
    }
    if (provider === 'throng' && !prompt && token === '--model') {
      const selector = rest[i + 1]?.trim();
      if (!selector || selector.startsWith('-')) {
        throw askUsageError('Missing model selector after --model.');
      }
      model = selector;
      i += 1;
      continue;
    }
    if (provider === 'throng' && !prompt && token.startsWith('--model=')) {
      const selector = token.slice('--model='.length).trim();
      if (!selector || selector.startsWith('-')) {
        throw askUsageError('Missing model selector after --model=.');
      }
      model = selector;
      continue;
    }
    if (token === ASK_AGENT_PROMPT_FLAG) {
      const role = rest[i + 1]?.trim();
      if (!role || role.startsWith('-')) {
        throw askUsageError('Missing role after --agent-prompt.');
      }
      agentPromptRole = role;
      i += 1;
      continue;
    }
    if (token.startsWith(`${ASK_AGENT_PROMPT_FLAG}=`)) {
      const role = token.slice(`${ASK_AGENT_PROMPT_FLAG}=`.length).trim();
      if (!role) {
        throw askUsageError('Missing role after --agent-prompt=');
      }
      agentPromptRole = role;
      continue;
    }
    if (token === '-p' || token === '--print' || token === '--prompt') {
      prompt = rest.slice(i + 1).join(' ').trim();
      break;
    }
    if (token.startsWith('-p=') || token.startsWith('--print=') || token.startsWith('--prompt=')) {
      const inlinePrompt = token.split('=').slice(1).join('=').trim();
      const remainder = rest.slice(i + 1).join(' ').trim();
      prompt = [inlinePrompt, remainder].filter(Boolean).join(' ').trim();
      break;
    }
    prompt = [prompt, token].filter(Boolean).join(' ').trim();
  }

  if (!prompt) {
    throw askUsageError('Missing prompt text.');
  }

  return {
    provider: provider as AskProvider,
    prompt,
    ...(viaMise ? { viaMise: true } : {}),
    ...(agentPromptRole ? { agentPromptRole } : {}),
    ...(model ? { model } : {}),
  };
}

export function resolveAskAdvisorScriptPath(
  packageRoot = getPackageRoot(),
  env: NodeJS.ProcessEnv = process.env,
): string {
  const override = env[ASK_ADVISOR_SCRIPT_ENV]?.trim();
  if (override) {
    return isAbsolute(override) ? override : join(packageRoot, override);
  }
  return join(packageRoot, 'dist', 'scripts', 'run-provider-advisor.js');
}

function resolveSignalExitCode(signal: NodeJS.Signals | null): number {
  if (!signal) return 1;
  const signalNumber = osConstants.signals[signal];
  if (typeof signalNumber === 'number' && Number.isFinite(signalNumber)) {
    return 128 + signalNumber;
  }
  return 1;
}

export async function askCommand(args: string[]): Promise<void> {
  if (args[0] === '--help' || args[0] === '-h') {
    console.log(ASK_USAGE);
    return;
  }

  const parsed = parseAskArgs(args);
  const packageRoot = getPackageRoot();
  const advisorScriptPath = resolveAskAdvisorScriptPath(packageRoot);

  if (!existsSync(advisorScriptPath)) {
    throw new Error(`[ask] advisor script not found: ${advisorScriptPath}`);
  }

  let finalPrompt = parsed.prompt;
  if (parsed.agentPromptRole) {
    const agentPromptContent = await resolveAgentPromptContent(parsed.agentPromptRole, packageRoot);
    finalPrompt = `${agentPromptContent}\n\n${parsed.prompt}`;
  }

  const child = spawnSync(
    process.execPath,
    [
      advisorScriptPath,
      parsed.provider,
      ...(parsed.viaMise ? ['--via-mise'] : []),
      ...(parsed.model ? ['--model', parsed.model] : []),
      // Keep literal prompt text distinct from installation consent.
      ...(parsed.provider === 'throng' ? ['--prompt'] : []),
      finalPrompt,
    ],
    {
      cwd: process.cwd(),
      env: {
        ...process.env,
        [ASK_ORIGINAL_TASK_ENV]: parsed.prompt,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );

  if (child.stdout && child.stdout.length > 0) {
    process.stdout.write(child.stdout);
  }
  if (child.stderr && child.stderr.length > 0) {
    process.stderr.write(child.stderr);
  }

  if (child.error) {
    throw new Error(`[ask] failed to launch advisor script: ${child.error.message}`);
  }

  const status = typeof child.status === 'number'
    ? child.status
    : resolveSignalExitCode(child.signal);

  if (status !== 0) {
    process.exitCode = status;
  }
}
