import { readSubagentOutput } from '../subagents/output.js';

export const HELP = `Usage: omx subagents output <thread-id> [options]

Print the exact final report of a completed native subagent turn.
The output is read from Codex's rollout file under $CODEX_HOME and verified
against the sha256 recorded in subagent-tracking.json. Nothing is copied into .omx.

Options:
  --turn <turn-id>     Select an older completed turn (default: latest turn)
  -h, --help           Show this help

On a missing rollout, unreadable file, or sha256 mismatch the command exits
non-zero and prints an "output unavailable: <reason>" line on stderr so callers
can keep the soft-text fallback with that explicit notice.
`;

export interface ParsedSubagentsArgs {
  threadId: string;
  turnId?: string;
}

export function parseSubagentsArgs(args: string[]): ParsedSubagentsArgs {
  let subcommand: string | undefined;
  let threadId: string | undefined;
  let turnId: string | undefined;

  for (let index = 0; index < args.length; index += 1) {
    const token = args[index] ?? '';
    const separator = token.indexOf('=');
    const flag = separator < 0 ? token : token.slice(0, separator);
    if (flag === '--turn') {
      const value = separator < 0 ? args[++index] : token.slice(separator + 1);
      if (!value?.trim() || (separator < 0 && value.startsWith('-'))) {
        throw new Error('Missing value after --turn.');
      }
      if (turnId) throw new Error('Duplicate --turn option.');
      turnId = value.trim();
      continue;
    }
    if (token.startsWith('-')) throw new Error(`Unknown option: ${token}`);
    if (!subcommand) {
      subcommand = token.trim();
      if (!subcommand) throw new Error(`Missing subagents subcommand.\n${HELP}`);
      if (subcommand !== 'output') {
        throw new Error(`Unknown subagents subcommand: ${subcommand}\n${HELP}`);
      }
      continue;
    }
    if (!token.trim()) throw new Error(`Missing subagent thread id.\n${HELP}`);
    if (threadId) throw new Error(`Unexpected positional argument: ${token}`);
    threadId = token.trim();
  }

  if (!subcommand) throw new Error(`Missing subagents subcommand.\n${HELP}`);
  if (!threadId) throw new Error(`Missing subagent thread id.\n${HELP}`);
  return {
    threadId,
    ...(turnId ? { turnId } : {}),
  };
}

export async function subagentsCommand(args: string[]): Promise<void> {
  if (args.some((token) => token === '--help' || token === '-h') || args[0] === 'help') {
    console.log(HELP.trim());
    return;
  }
  const parsed = parseSubagentsArgs(args);
  const result = await readSubagentOutput(
    process.cwd(),
    parsed.threadId,
    parsed.turnId ? { turnId: parsed.turnId } : {},
  );
  if (!result.available) {
    process.stderr.write(`output unavailable: ${result.reason}\n`);
    process.exitCode = 1;
    return;
  }
  await new Promise<void>((resolve, reject) => {
    process.stdout.write(result.text, (error) => (error ? reject(error) : resolve()));
  });
}
