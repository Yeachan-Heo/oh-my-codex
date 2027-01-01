import {
  buildDocumentRefreshAdvisoryOutput,
  evaluateStagedDocumentRefresh,
} from "../document-refresh/enforcer.js";
import {
  OMX_LORE_COMMIT_GUARD_ENV,
  isLoreCommitGuardEnabled,
  readConfiguredLoreCommitGuardValue,
} from "../config/commit-lore-guard.js";
import { resolveCodexExecutionSurface } from "./codex-execution-surface.js";
import {
  buildAdvisoryPreToolUseOutput,
  buildHudCapabilityWarningMessage,
  buildQuestionCapabilityWarningMessage,
  buildTeamCapabilityWarningMessage,
} from "../hooks/native/capability-warnings.js";

type CodexHookPayload = Record<string, unknown>;

type GitRepositorySelection = "current-cwd" | "explicit-target";

export interface NormalizedPreToolUsePayload {
  toolName: string;
  toolUseId: string;
  command: string;
  normalizedCommand: string;
  isBash: boolean;
}

export interface NormalizedPostToolUsePayload {
  toolName: string;
  toolUseId: string;
  command: string;
  normalizedCommand: string;
  isBash: boolean;
  rawToolResponse: unknown;
  parsedToolResponse: Record<string, unknown> | null;
  exitCode: number | null;
  stdoutText: string;
  stderrText: string;
}

export interface McpTransportFailureSignal {
  toolName: string;
  summary: string;
}

function safeString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function safeInteger(value: unknown): number | null {
  if (typeof value === "number" && Number.isInteger(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number.parseInt(value.trim(), 10);
    if (Number.isInteger(parsed)) return parsed;
  }
  return null;
}

function safeObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function isNativeOutsideTmuxSurface(payload: CodexHookPayload): boolean {
  const cwd = safeString(payload.cwd).trim() || process.cwd();
  const surface = resolveCodexExecutionSurface(cwd, {
    hookEventName: "PreToolUse",
    payload,
    nativeSessionId: safeString(payload.session_id ?? payload.sessionId).trim(),
  });
  return surface.launcher === "native" && surface.transport === "outside-tmux";
}

function tryParseJsonString(value: unknown): Record<string, unknown> | null {
  const text = safeString(value).trim();
  if (!text) return null;
  try {
    return safeObject(JSON.parse(text));
  } catch {
    return null;
  }
}

function readCommand(payload: CodexHookPayload): string {
  const toolInput = safeObject(payload.tool_input);
  return safeString(toolInput?.command).trim();
}

export function normalizePreToolUsePayload(
  payload: CodexHookPayload,
): NormalizedPreToolUsePayload {
  const toolName = safeString(payload.tool_name).trim();
  const command = readCommand(payload);
  return {
    toolName,
    toolUseId: safeString(payload.tool_use_id).trim(),
    command,
    normalizedCommand: command,
    isBash: toolName === "Bash",
  };
}

export function normalizePostToolUsePayload(
  payload: CodexHookPayload,
): NormalizedPostToolUsePayload {
  const toolName = safeString(payload.tool_name).trim();
  const command = readCommand(payload);
  const rawToolResponse = payload.tool_response;
  const parsedToolResponse = tryParseJsonString(rawToolResponse) ?? safeObject(rawToolResponse);
  const exitCode = safeInteger(parsedToolResponse?.exit_code)
    ?? safeInteger(parsedToolResponse?.exitCode)
    ?? null;
  const rawToolResponseText = safeString(rawToolResponse).trim();
  const stdoutText = safeString(parsedToolResponse?.stdout).trim() || rawToolResponseText;
  const stderrText = safeString(parsedToolResponse?.stderr).trim();

  return {
    toolName,
    toolUseId: safeString(payload.tool_use_id).trim(),
    command,
    normalizedCommand: command,
    isBash: toolName === "Bash",
    rawToolResponse,
    parsedToolResponse,
    exitCode,
    stdoutText,
    stderrText,
  };
}

function matchesDestructiveFixture(command: string): boolean {
  return /(?:^|[;&|]\s*)rm\s+-rf\s+dist(?:\s|$)/.test(command);
}

function isMcpLikeToolName(toolName: string): boolean {
  return /^(mcp__|omx_(?:state|memory|trace|code_intel)\b|state_|project_memory_|notepad_|trace_)/i.test(toolName);
}

const MCP_TRANSPORT_FAILURE_PATTERNS = [
  /transport (?:closed|error|failed)/i,
  /server disconnected/i,
  /connection (?:closed|reset|lost)/i,
  /\beconnreset\b/i,
  /\bepipe\b/i,
  /broken pipe/i,
  /stream ended unexpectedly/i,
  /stdio .*closed/i,
  /pipe closed/i,
  /mcp(?: server)? .*closed/i,
];

type OmxParityCommand =
  | "state"
  | "notepad"
  | "project-memory"
  | "trace"
  | "code-intel";

function joinNonEmptyText(parts: string[]): string {
  return parts
    .filter(Boolean)
    .join("\n")
    .trim();
}

function structuredMcpTransportText(normalized: NormalizedPostToolUsePayload): string {
  return joinNonEmptyText([
    safeString(normalized.parsedToolResponse?.error),
    safeString(normalized.parsedToolResponse?.message),
    safeString(normalized.parsedToolResponse?.details),
  ]);
}

function hasMcpTransportContext(text: string): boolean {
  return /\bmcp\b/i.test(text)
    || /\bomx-(?:state|memory|trace|code-intel)-server\b/i.test(text);
}

function hasMcpTransportFailurePattern(text: string): boolean {
  return MCP_TRANSPORT_FAILURE_PATTERNS.some((pattern) => pattern.test(text));
}

export function detectMcpTransportFailure(
  payload: CodexHookPayload,
): McpTransportFailureSignal | null {
  const normalized = normalizePostToolUsePayload(payload);
  if (normalized.isBash) return null;

  const isMcpTool = isMcpLikeToolName(normalized.toolName);
  const structuredText = structuredMcpTransportText(normalized);
  const rawText = joinNonEmptyText([
    normalized.stderrText,
    normalized.stdoutText,
  ]);
  const combined = isMcpTool
    ? joinNonEmptyText([rawText, structuredText])
    : structuredText;

  if (!combined) return null;
  if (!isMcpTool && !hasMcpTransportContext(structuredText)) return null;
  if (!hasMcpTransportFailurePattern(combined)) return null;

  return {
    toolName: normalized.toolName,
    summary: combined,
  };
}

function resolveOmxParityTarget(toolName: string): { command: OmxParityCommand; tool: string } | null {
  const match = toolName.match(/^mcp__omx_(state|memory|trace|code_intel)__([a-z0-9_]+)$/i);
  if (!match) return null;

  const [, server, tool] = match;
  if (server === "state") {
    const stateTool = tool.replace(/^state_/, "").replace(/_/g, "-");
    return { command: "state", tool: stateTool };
  }
  if (server === "trace") return { command: "trace", tool };
  if (server === "code_intel") return { command: "code-intel", tool };
  if (server === "memory" && tool.startsWith("notepad_")) {
    return { command: "notepad", tool };
  }
  if (server === "memory" && tool.startsWith("project_memory_")) {
    return { command: "project-memory", tool };
  }
  return null;
}

function shellSingleQuote(value: string): string {
  return `'${value.replace(/'/g, `'\"'\"'`)}'`;
}

function buildOmxParityFallbackCommand(payload: CodexHookPayload, toolName: string): string | null {
  const target = resolveOmxParityTarget(toolName);
  if (!target) return null;
  const input = safeObject(payload.tool_input) ?? {};
  return `omx ${target.command} ${target.tool} --input ${shellSingleQuote(JSON.stringify(input))} --json`;
}

const LORE_TRAILER_PREFIXES = [
  "Constraint:",
  "Rejected:",
  "Confidence:",
  "Scope-risk:",
  "Reversibility:",
  "Directive:",
  "Tested:",
  "Not-tested:",
  "Related:",
] as const;

const OMX_COAUTHOR_TRAILER = "Co-authored-by: OmX <omx@oh-my-codex.dev>";

function isDoubleQuotedShellEscapeTarget(char: string | undefined): boolean {
  return char === "\"" || char === "\\" || char === "$" || char === "`" || char === "\n";
}

function tokenizeShellCommand(commandText: string): string[] | null {
  const trimmed = commandText.trim();
  if (!trimmed) return null;

  const tokens: string[] = [];
  let current = "";
  let quote: "'" | "\"" | null = null;
  let escaping = false;

  for (let index = 0; index < trimmed.length; index += 1) {
    const char = trimmed[index] ?? "";
    if (escaping) {
      current += char;
      escaping = false;
      continue;
    }

    if (quote === "'") {
      if (char === "'") quote = null;
      else current += char;
      continue;
    }

    if (quote === "\"") {
      if (char === "\"") quote = null;
      else if (char === "\\") {
        if (isDoubleQuotedShellEscapeTarget(trimmed[index + 1])) escaping = true;
        else current += char;
      }
      else current += char;
      continue;
    }

    if (/\s/.test(char)) {
      if (current) {
        tokens.push(current);
        current = "";
      }
      continue;
    }

    if (char === "'" || char === "\"") {
      quote = char;
      continue;
    }

    if (char === "\\") {
      escaping = true;
      continue;
    }

    current += char;
  }

  if (escaping || quote) return null;
  if (current) tokens.push(current);
  return tokens.length > 0 ? tokens : null;
}

interface ShellToken {
  value: string;
  startsCommand: boolean;
}

function tokenizeShellCommandWithBoundaries(commandText: string): ShellToken[] | null {
  const trimmed = commandText.trim();
  if (!trimmed) return null;

  const tokens: ShellToken[] = [];
  let current = "";
  let quote: "'" | "\"" | null = null;
  let escaping = false;
  let nextTokenStartsCommand = false;
  // Command substitution executes even inside double quotes, so we track an
  // active `"$(…)"` (paren depth) or `` "`…`" `` (backtick) substitution to
  // restore double-quote mode once it closes.
  let dquoteSubstParenDepth = 0;
  let backtickFromDquote = false;

  const pushCurrent = () => {
    if (!current) return;
    tokens.push({ value: current, startsCommand: tokens.length === 0 || nextTokenStartsCommand });
    current = "";
    nextTokenStartsCommand = false;
  };

  for (let index = 0; index < trimmed.length; index += 1) {
    const char = trimmed[index] ?? "";

    if (escaping) {
      current += char;
      escaping = false;
      continue;
    }

    if (quote === "'") {
      if (char === "'") {
        quote = null;
      } else {
        current += char;
      }
      continue;
    }

    if (quote === "\"") {
      if (char === "\"") quote = null;
      else if (char === "\\") {
        if (isDoubleQuotedShellEscapeTarget(trimmed[index + 1])) escaping = true;
        else current += char;
      }
      // Command substitution runs inside double quotes, so `"$(cmd …)"` and
      // `` "`cmd …`" `` are real invocations, not literal mentions. Treat the
      // opener as a command-position boundary and parse the substitution body
      // unquoted so the command-head walk resumes, then restore double-quote
      // mode when it closes. Parameter expansion (`${VAR}`), `$HOME`, and an
      // escaped `\$(` stay literal text (no false positive on `grep "(x"`).
      else if (char === "$" && trimmed[index + 1] === "(") {
        pushCurrent();
        nextTokenStartsCommand = true;
        index += 1;
        dquoteSubstParenDepth = 1;
        quote = null;
      }
      else if (char === "`") {
        pushCurrent();
        nextTokenStartsCommand = true;
        backtickFromDquote = true;
        quote = null;
      }
      else current += char;
      continue;
    }

    if (char === "\n" || char === ";" || char === "&" || char === "|") {
      pushCurrent();
      nextTokenStartsCommand = true;
      if ((char === "&" || char === "|") && trimmed[index + 1] === char) index += 1;
      continue;
    }

    // Grouping / command-substitution openers act as command-position
    // boundaries so the command-head walk resumes after them, mirroring the
    // legacy `[\n;&|(]` boundary set. This catches a real command immediately
    // after `(`, `((`, `$(` (command substitution), or a backtick — e.g.
    // `(apply_patch …)`, `true | (apply_patch …)`, `x=$(apply_patch …)`. We
    // are outside quotes here, so a literal like `grep "(apply_patch"` is left
    // intact and not split.
    // Closing backtick of a command substitution opened inside double quotes
    // ends the substitution and restores the surrounding double-quoted literal.
    if (char === "`" && backtickFromDquote) {
      pushCurrent();
      backtickFromDquote = false;
      quote = "\"";
      continue;
    }

    if (char === "(" || char === ")" || char === "`") {
      pushCurrent();
      nextTokenStartsCommand = true;
      // Track paren depth of a `"$(…)"` substitution opened inside double
      // quotes so the matching `)` restores double-quote mode (nested `$(`
      // and `(` inside it are balanced before we return to the literal).
      if (dquoteSubstParenDepth > 0) {
        if (char === "(") {
          dquoteSubstParenDepth += 1;
        } else if (char === ")") {
          dquoteSubstParenDepth -= 1;
          if (dquoteSubstParenDepth === 0) quote = "\"";
        }
      }
      continue;
    }

    // `{` is a group opener only as its own word (`{ apply_patch …; }`):
    // require an empty pending token (preceded by start/whitespace/boundary)
    // and a following whitespace/newline so brace expansion (`{a,b}`) and
    // parameter expansion (`${VAR}`) are left intact.
    if (char === "{" && current === "" && /\s/.test(trimmed[index + 1] ?? " ")) {
      nextTokenStartsCommand = true;
      continue;
    }

    if (/\s/.test(char)) {
      pushCurrent();
      continue;
    }

    if (char === "'" || char === "\"") {
      quote = char;
      continue;
    }

    if (char === "\\") {
      escaping = true;
      continue;
    }

    current += char;
  }

  if (escaping || quote) return null;
  pushCurrent();
  return tokens.length > 0 ? tokens : null;
}

interface GitCommitCommandParseResult {
  isGitCommit: boolean;
  inlineEnvironment: NodeJS.ProcessEnv;
  environmentStartsClean: boolean;
  unsetEnvironmentNames: string[];
  inlineMessage: string | null;
  repositorySelection: GitRepositorySelection;
  requiresExternalMessageSource: boolean;
}

function isInlineShellEnvAssignment(token: string): boolean {
  return /^[A-Za-z_][A-Za-z0-9_]*=.*$/u.test(token);
}

function isGitExecutableToken(token: string): boolean {
  const lowerToken = token.toLowerCase();
  if (lowerToken === "git" || lowerToken === "git.exe") return true;
  const normalized = token.replaceAll("\\", "/");
  const segments = normalized.split("/");
  const basename = (segments[segments.length - 1] ?? "").toLowerCase();
  return basename === "git" || basename === "git.exe";
}

function isEnvExecutableToken(token: string): boolean {
  const lowerToken = token.toLowerCase();
  if (lowerToken === "env") return true;
  const normalized = token.replaceAll("\\", "/");
  const segments = normalized.split("/");
  const basename = (segments[segments.length - 1] ?? "").toLowerCase();
  return basename === "env";
}

function envOptionConsumesNextValue(token: string): boolean {
  return token === "-u"
    || token === "--unset"
    || token === "-C"
    || token === "--chdir"
    || token === "-S"
    || token === "--split-string";
}

function tokenStartsCommand(tokens: ShellToken[], index: number): boolean {
  return index <= 0 || (tokens[index]?.startsCommand ?? false);
}

function nextCommandStart(tokens: ShellToken[], startIndex: number): number {
  let index = startIndex + 1;
  while (index < tokens.length && !tokenStartsCommand(tokens, index)) {
    index += 1;
  }
  return index;
}

function findGitCommandTokenIndex(tokens: ShellToken[]): number {
  for (let commandStart = 0; commandStart < tokens.length; commandStart = nextCommandStart(tokens, commandStart)) {
    let index = commandStart;
    const commandEnd = nextCommandStart(tokens, commandStart);

    while (index < commandEnd && isInlineShellEnvAssignment(tokens[index]?.value ?? "")) {
      index += 1;
    }

    while (index < commandEnd && isEnvExecutableToken(tokens[index]?.value ?? "")) {
      index += 1;
      while (index < commandEnd) {
        const token = tokens[index]?.value ?? "";
        if (token === "--") {
          index += 1;
          break;
        }
        if (isInlineShellEnvAssignment(token)) {
          index += 1;
          continue;
        }
        if (token === "-i" || token === "--ignore-environment" || token.startsWith("--unset=")) {
          index += 1;
          continue;
        }
        if (token.startsWith("-")) {
          index += envOptionConsumesNextValue(token) ? 2 : 1;
          continue;
        }
        break;
      }
      while (index < commandEnd && isInlineShellEnvAssignment(tokens[index]?.value ?? "")) {
        index += 1;
      }
    }

    if (index < commandEnd && isGitExecutableToken(tokens[index]?.value ?? "")) return index;
    if (commandEnd <= commandStart) break;
    commandStart = commandEnd - 1;
  }

  return -1;
}

const SHELL_COMMAND_WRAPPER_TOKENS = new Set(["sudo", "command", "exec"]);

// Detects a real `apply_patch` invocation at a shell command position using the
// same tokenized command-head walk the git commit guard uses
// (`findGitCommandTokenIndex`): after every statement boundary skip leading
// inline `NAME=VALUE` assignments, the `env` executable with its full option
// grammar (`-i`/`--ignore-environment`, `-u`/`--unset`/`--unset=`, `-C`/`-S`,
// `--`, interleaved assignments), and `sudo`/`command`/`exec` wrappers — in any
// order — then match when the resolved command token's basename is
// `apply_patch`. This blocks path-qualified (`/usr/bin/apply_patch`,
// `./apply_patch`), env-flag (`env -i apply_patch`, `env -u FOO apply_patch`),
// and reordered (`FOO=bar env apply_patch`, `exec env FOO=bar apply_patch`)
// forms, while read-only diagnostics that merely mention the literal token
// (e.g. `grep -n "apply_patch" file`) are not misread as write intent. Heredoc
// bodies are stripped first so patch payloads cannot break tokenization.
export function commandInvokesApplyPatch(command: string): boolean {
  const tokens = tokenizeShellCommandWithBoundaries(removeHereDocBodies(command));
  if (!tokens) return false;

  for (let commandStart = 0; commandStart < tokens.length; commandStart = nextCommandStart(tokens, commandStart)) {
    let index = commandStart;
    const commandEnd = nextCommandStart(tokens, commandStart);

    let advanced = true;
    while (advanced && index < commandEnd) {
      advanced = false;

      while (index < commandEnd && isInlineShellEnvAssignment(tokens[index]?.value ?? "")) {
        index += 1;
        advanced = true;
      }

      while (index < commandEnd && isEnvExecutableToken(tokens[index]?.value ?? "")) {
        index += 1;
        advanced = true;
        while (index < commandEnd) {
          const token = tokens[index]?.value ?? "";
          if (token === "--") {
            index += 1;
            break;
          }
          if (isInlineShellEnvAssignment(token)) {
            index += 1;
            continue;
          }
          if (token === "-i" || token === "--ignore-environment" || token.startsWith("--unset=")) {
            index += 1;
            continue;
          }
          if (token.startsWith("-")) {
            index += envOptionConsumesNextValue(token) ? 2 : 1;
            continue;
          }
          break;
        }
      }

      while (index < commandEnd && SHELL_COMMAND_WRAPPER_TOKENS.has((tokens[index]?.value ?? "").toLowerCase())) {
        index += 1;
        advanced = true;
      }
    }

    if (index < commandEnd && shellCommandBasename(tokens[index]?.value ?? "") === "apply_patch") return true;
    if (commandEnd <= commandStart) break;
    commandStart = commandEnd - 1;
  }

  return false;
}

function tokenValues(tokens: ShellToken[]): string[] {
  return tokens.map((token) => token.value);
}

function findCommandStart(tokens: ShellToken[], tokenIndex: number): number {
  let index = tokenIndex;
  while (index > 0 && !tokenStartsCommand(tokens, index)) {
    index -= 1;
  }
  return index;
}


interface InlineEnvironmentRead {
  inlineEnvironment: NodeJS.ProcessEnv;
  environmentStartsClean: boolean;
  unsetEnvironmentNames: string[];
}

function readUnsetEnvNameFromOption(token: string, nextToken: string | undefined): {
  name: string | null;
  consumedNext: boolean;
} {
  if (token === "-u" || token === "--unset") {
    return { name: nextToken ?? null, consumedNext: true };
  }
  if (token.startsWith("--unset=")) {
    return { name: token.slice("--unset=".length), consumedNext: false };
  }
  return { name: null, consumedNext: false };
}

function readInlineEnvironmentAssignments(tokens: ShellToken[], gitTokenIndex: number): InlineEnvironmentRead {
  const inlineEnvironment: NodeJS.ProcessEnv = {};
  const unsetEnvironmentNames = new Set<string>();
  let environmentStartsClean = false;
  const commandStart = findCommandStart(tokens, gitTokenIndex);
  const recordAssignment = (token: string) => {
    const separatorIndex = token.indexOf("=");
    const name = token.slice(0, separatorIndex);
    inlineEnvironment[name] = token.slice(separatorIndex + 1);
    unsetEnvironmentNames.delete(name);
  };
  const recordUnset = (name: string | null) => {
    if (!name) return;
    delete inlineEnvironment[name];
    unsetEnvironmentNames.add(name);
  };

  let index = commandStart;
  while (index < gitTokenIndex && isInlineShellEnvAssignment(tokens[index]?.value ?? "")) {
    recordAssignment(tokens[index]?.value ?? "");
    index += 1;
  }

  while (index < gitTokenIndex && isEnvExecutableToken(tokens[index]?.value ?? "")) {
    index += 1;
    while (index < gitTokenIndex) {
      const token = tokens[index]?.value ?? "";
      if (token === "--") {
        index += 1;
        break;
      }
      if (isInlineShellEnvAssignment(token)) {
        recordAssignment(token);
        index += 1;
        continue;
      }
      if (token === "-i" || token === "--ignore-environment") {
        environmentStartsClean = true;
        unsetEnvironmentNames.clear();
        index += 1;
        continue;
      }
      const unset = readUnsetEnvNameFromOption(token, tokens[index + 1]?.value);
      if (unset.name !== null || unset.consumedNext) {
        recordUnset(unset.name);
        index += unset.consumedNext ? 2 : 1;
        continue;
      }
      if (token.startsWith("-")) {
        index += envOptionConsumesNextValue(token) ? 2 : 1;
        continue;
      }
      break;
    }
    while (index < gitTokenIndex && isInlineShellEnvAssignment(tokens[index]?.value ?? "")) {
      recordAssignment(tokens[index]?.value ?? "");
      index += 1;
    }
  }

  return {
    inlineEnvironment,
    environmentStartsClean,
    unsetEnvironmentNames: [...unsetEnvironmentNames],
  };
}

function gitOptionConsumesNextValue(token: string): boolean {
  return token === "-c"
    || token === "-C"
    || token === "--git-dir"
    || token === "--work-tree"
    || token === "--namespace"
    || token === "--super-prefix"
    || token === "--exec-path"
    || token === "--config-env"
    || token === "--attr-source";
}

function gitOptionSelectsRepository(token: string): boolean {
  return token === "-C"
    || token === "--git-dir"
    || token === "--work-tree"
    || token.startsWith("--git-dir=")
    || token.startsWith("--work-tree=");
}

function gitOptionStopsBeforeSubcommand(token: string): boolean {
  return token === "-h"
    || token === "--help"
    || token === "--version"
    || token === "--html-path"
    || token === "--man-path"
    || token === "--info-path";
}

function findGitSubcommandIndex(tokens: string[], gitTokenIndex: number): number {
  let index = gitTokenIndex + 1;

  while (index < tokens.length) {
    const token = tokens[index] ?? "";
    if (!token) {
      index += 1;
      continue;
    }
    if (token === "--") {
      index += 1;
      break;
    }
    if (!token.startsWith("-")) break;
    if (gitOptionStopsBeforeSubcommand(token)) return -1;
    if (gitOptionConsumesNextValue(token)) {
      index += 2;
      continue;
    }
    index += 1;
  }

  return index < tokens.length ? index : -1;
}

function readGitRepositorySelection(tokens: string[], gitTokenIndex: number, subcommandIndex: number): GitRepositorySelection {
  for (let index = gitTokenIndex + 1; index < subcommandIndex; index += 1) {
    const token = tokens[index] ?? "";
    if (gitOptionSelectsRepository(token)) return "explicit-target";
    if (gitOptionConsumesNextValue(token)) index += 1;
  }
  return "current-cwd";
}

export function parseGitCommitCommand(commandText: string): GitCommitCommandParseResult {
  const shellTokens = tokenizeShellCommandWithBoundaries(commandText);
  const tokens = shellTokens ? tokenValues(shellTokens) : null;
  if (!tokens) {
    return {
      isGitCommit: false,
      inlineEnvironment: {},
      environmentStartsClean: false,
      unsetEnvironmentNames: [],
      inlineMessage: null,
      repositorySelection: "current-cwd",
      requiresExternalMessageSource: false,
    };
  }

  const gitTokenIndex = findGitCommandTokenIndex(shellTokens ?? []);
  if (gitTokenIndex < 0 || !isGitExecutableToken(tokens[gitTokenIndex] ?? "")) {
    return {
      isGitCommit: false,
      inlineEnvironment: {},
      environmentStartsClean: false,
      unsetEnvironmentNames: [],
      inlineMessage: null,
      repositorySelection: "current-cwd",
      requiresExternalMessageSource: false,
    };
  }

  const subcommandIndex = findGitSubcommandIndex(tokens, gitTokenIndex);
  if (subcommandIndex < 0 || tokens[subcommandIndex]?.toLowerCase() !== "commit") {
    return {
      isGitCommit: false,
      inlineEnvironment: {},
      environmentStartsClean: false,
      unsetEnvironmentNames: [],
      inlineMessage: null,
      repositorySelection: "current-cwd",
      requiresExternalMessageSource: false,
    };
  }

  const repositorySelection = readGitRepositorySelection(tokens, gitTokenIndex, subcommandIndex);
  const { inlineEnvironment, environmentStartsClean, unsetEnvironmentNames } = readInlineEnvironmentAssignments(shellTokens ?? [], gitTokenIndex);
  const messageParts: string[] = [];
  let requiresExternalMessageSource = false;
  const args = tokens.slice(subcommandIndex + 1);
  for (let index = 0; index < args.length; index += 1) {
    const token = args[index] ?? "";
    if (token === "-m" || token === "--message") {
      const nextValue = args[index + 1];
      if (typeof nextValue === "string") {
        messageParts.push(nextValue);
        index += 1;
      }
      continue;
    }
    if (token.startsWith("--message=")) {
      messageParts.push(token.slice("--message=".length));
      continue;
    }
    if (
      token === "-F"
      || token === "--file"
      || token === "-c"
      || token === "-C"
      || token === "--reuse-message"
      || token === "--reedit-message"
      || token === "--fixup"
      || token.startsWith("--fixup=")
      || token === "--squash"
      || token.startsWith("--squash=")
      || token === "--template"
      || token === "-t"
      || token.startsWith("--file=")
      || token.startsWith("--reuse-message=")
      || token.startsWith("--reedit-message=")
      || token.startsWith("--template=")
    ) {
      requiresExternalMessageSource = true;
    }
  }

  return {
    isGitCommit: true,
    inlineEnvironment,
    environmentStartsClean,
    unsetEnvironmentNames,
    inlineMessage: messageParts.length > 0 ? messageParts.join("\n\n").trim() : null,
    repositorySelection,
    requiresExternalMessageSource,
  };
}

function buildEffectiveLoreCommitGuardEnv(parsed: GitCommitCommandParseResult): NodeJS.ProcessEnv {
  const effectiveEnvironment: NodeJS.ProcessEnv = parsed.environmentStartsClean ? {} : { ...process.env };
  for (const name of parsed.unsetEnvironmentNames) {
    delete effectiveEnvironment[name];
  }
  for (const [name, value] of Object.entries(parsed.inlineEnvironment)) {
    if (typeof value === "string") effectiveEnvironment[name] = value;
  }

  if (
    !parsed.environmentStartsClean
    && !parsed.unsetEnvironmentNames.includes(OMX_LORE_COMMIT_GUARD_ENV)
    && typeof effectiveEnvironment[OMX_LORE_COMMIT_GUARD_ENV] !== "string"
  ) {
    const configuredValue = readConfiguredLoreCommitGuardValue(effectiveEnvironment);
    if (typeof configuredValue === "string") {
      effectiveEnvironment[OMX_LORE_COMMIT_GUARD_ENV] = configuredValue;
    }
  }
  return effectiveEnvironment;
}

function isLoreTrailerLine(line: string): boolean {
  return line === OMX_COAUTHOR_TRAILER
    || LORE_TRAILER_PREFIXES.some((prefix) => line.startsWith(prefix));
}

function splitParagraphs(text: string): string[] {
  return text
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean);
}

function splitBodyAndTrailerLines(text: string): {
  bodyText: string;
  trailerLines: string[];
} {
  const paragraphs = splitParagraphs(text);
  let trailerStart = paragraphs.length;

  while (trailerStart > 0) {
    const paragraph = paragraphs[trailerStart - 1] ?? "";
    const lines = paragraph
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
    if (lines.length === 0 || !lines.every((line) => isLoreTrailerLine(line))) break;
    trailerStart -= 1;
  }

  return {
    bodyText: paragraphs.slice(0, trailerStart).join("\n\n").trim(),
    trailerLines: paragraphs
      .slice(trailerStart)
      .flatMap((paragraph) => paragraph.split("\n"))
      .map((line) => line.trim())
      .filter(Boolean),
  };
}

function buildGitCommitComplianceErrors(message: string | null): string[] {
  if (!message) {
    return [
      "Provide the commit message inline with `git commit -m ...` so the pre-tool-use hook can validate Lore format before the command runs.",
    ];
  }

  const normalized = message.replace(/\r\n?/g, "\n").trim();
  if (!normalized) {
    return [
      "Provide a non-empty Lore-format commit message with an intent-first subject, narrative body, Lore trailers, and the OmX co-author trailer.",
    ];
  }

  const lines = normalized.split("\n");
  const errors: string[] = [];
  if (lines[0]?.trim() === "") {
    errors.push("Start the commit message with a non-empty intent-first subject line.");
  }
  if (lines.length < 2 || lines[1]?.trim() !== "") {
    errors.push("Add a blank line after the subject before the narrative body.");
  }

  const hasSubject = (lines[0]?.trim() ?? "") !== "";
  const hasBlankSeparator = lines.length >= 2 && lines[1]?.trim() === "";
  const { bodyText, trailerLines } = splitBodyAndTrailerLines(lines.slice(2).join("\n"));
  const hasOmxCoauthorTrailer = trailerLines.includes(OMX_COAUTHOR_TRAILER);
  const usesCompactLorePath = hasSubject && hasBlankSeparator && !bodyText && hasOmxCoauthorTrailer;
  if (!usesCompactLorePath) {
    if (!bodyText) {
      errors.push("Add a narrative body paragraph explaining the decision context.");
    }
    if (!trailerLines.some((line) => LORE_TRAILER_PREFIXES.some((prefix) => line.startsWith(prefix)))) {
      errors.push("Add at least one Lore trailer such as `Constraint:`, `Confidence:`, or `Tested:`.");
    }
  }
  if (!hasOmxCoauthorTrailer) {
    errors.push(`Add the required co-author trailer: \`${OMX_COAUTHOR_TRAILER}\`.`);
  }

  return errors;
}

function buildGitCommitEnforcementOutput(commandText: string): Record<string, unknown> | null {
  const parsed = parseGitCommitCommand(commandText);
  if (!parsed.isGitCommit) return null;

  if (!isLoreCommitGuardEnabled(buildEffectiveLoreCommitGuardEnv(parsed))) return null;

  const errors = parsed.requiresExternalMessageSource
    ? [
      "Use inline `git commit -m ...` paragraphs for Lore-format commits in this path; file/editor/reuse/fixup message sources are not inspectable safely from pre-tool-use enforcement.",
    ]
    : buildGitCommitComplianceErrors(parsed.inlineMessage);

  if (errors.length === 0) return null;

  return {
    decision: "block",
    reason:
      "git commit is blocked until the inline commit message satisfies the Lore format and includes the required OmX co-author trailer.",
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
    },
    systemMessage: [
      "git commit is blocked until the inline commit message follows the Lore protocol and includes `Co-authored-by: OmX <omx@oh-my-codex.dev>`.",
      ...errors.map((error) => `- ${error}`),
    ].join("\n"),
  };
}


function buildDocumentRefreshPreToolUseOutput(
  commandText: string,
  cwd: string,
): Record<string, unknown> | null {
  const parsed = parseGitCommitCommand(commandText);
  if (!parsed.isGitCommit) return null;

  if (parsed.repositorySelection !== "current-cwd") return null;

  const warning = evaluateStagedDocumentRefresh(cwd, parsed.inlineMessage);
  if (!warning) return null;

  return buildDocumentRefreshAdvisoryOutput(warning, "PreToolUse");
}


export const SLOPPY_FALLBACK_PHRASE_PATTERNS = [
  /\bquick hack\b/i,
  /\bhacky\b/i,
  /\bworkaround for now\b/i,
  /\btemporary workaround\b/i,
  /\btemporary fallback\b/i,
  /\bjust bypass\b/i,
  /\bjust skip\b/i,
  /\bskip (?:the )?(?:failing )?(?:test|validation|checks?)\b/i,
  /\bfallback if (?:it|this|that) fails\b/i,
  /\bfor now,? just\b/i,
  /\bbypass (?:the )?(?:failing )?(?:test|validation|checks?)\b/i,
] as const;

export const SLOPPY_FALLBACK_IMPLEMENTATION_CONTEXT_PATTERNS = [
  /\badd\b/i,
  /\bimplement\b/i,
  /\bpatch\b/i,
  /\bwrite\b/i,
  /\bchange\b/i,
  /\bfix\b/i,
  /\bbypass\b/i,
  /\bfallback\b/i,
  /\bworkaround\b/i,
  /\bskip\b/i,
  /\bdisable\b/i,
] as const;

export const SLOPPY_FALLBACK_GROUNDING_PATTERNS = [
  /\btested\b/i,
  /\btests? pass(?:ed)?\b/i,
  /\bnpm (?:run )?test\b/i,
  /\bnode --test\b/i,
  /\bunit tests?\b/i,
  /\bintegration tests?\b/i,
  /\bregression tests?\b/i,
  /\bcoverage\b/i,
  /\bspec(?:ification)?\b/i,
  /\bADR\b/,
  /\barchitecture\b/i,
  /\barchitect\b/i,
  /\bdesign\b/i,
  /\bbecause\b/i,
  /\bcompatib(?:le|ility)\b/i,
  /\bbackward-compatible\b/i,
  /\bfail-safe\b/i,
  /\bfailsafe\b/i,
  /\benvironment issue\b/i,
  /\benv(?:ironment)? problem\b/i,
  /\buser approved\b/i,
  /\bapproved by (?:the )?user\b/i,
  /(?:^|\s)#\d+\b/,
  /\bPR\s*#?\d+\b/i,
] as const;

const READ_ONLY_COMMAND_TOKENS = new Set([
  "cat",
  "find",
  "grep",
  "head",
  "less",
  "ls",
  "rg",
  "sed",
  "tail",
]);

function commandStartsWithReadOnlyInspection(command: string): boolean {
  if (commandHasWriteLikeIntent(command)) return false;
  const tokens = tokenizeShellCommand(command);
  if (!tokens || tokens.length === 0) return false;
  let commandToken = tokens[0] ?? "";
  if (commandToken === "env") {
    const nextCommand = tokens.find((token, index) => index > 0 && !token.startsWith("-") && !isInlineShellEnvAssignment(token));
    commandToken = nextCommand ?? commandToken;
  }
  const basename = commandToken.replace(/\\/g, "/").split("/").pop()?.toLowerCase() ?? commandToken.toLowerCase();
  if (!READ_ONLY_COMMAND_TOKENS.has(basename)) return false;
  if (basename === "sed" && tokens.some((token) => token === "-i" || token.startsWith("-i"))) return false;
  if (basename === "cat" && /(?:^|[;&|]\s*)cat\b[\s\S]{0,200}>\s*[^\s&|;]+/.test(command)) return false;
  return !/\|\s*(?:sh|bash|zsh|python3?|node|perl|ruby|apply_patch)\b/i.test(command);
}

function commandHasWriteLikeIntent(command: string): boolean {
  return /\bapply_patch\b/.test(command)
    || /(?:^|[;&|]\s*)(?:cat|printf|echo)\b[\s\S]{0,200}>\s*[^\s&|;]+/.test(command)
    || /\btee\s+(?:-a\s+)?[^\s&|;]+/.test(command)
    || /\bsed\s+(?:[^\n;&|]*\s)?-i(?:\b|['"])/.test(command)
    || /\b(?:python3?|node|perl|ruby)\b[\s\S]{0,240}\b(?:writeFileSync|writeFile|write_text|open\([^)]*["']w|File\.write|Path\()/.test(command)
    || /<<['"]?[A-Za-z0-9_ -]+['"]?[\s\S]*(?:^|\n)(?:\+\+\+\s|---\s|import\s|export\s|function\s|const\s|class\s|interface\s)/m.test(command);
}

export function hasAnyPattern(text: string, patterns: readonly RegExp[]): boolean {
  return patterns.some((pattern) => pattern.test(text));
}

function detectSloppyFallbackFraming(command: string): boolean {
  const trimmed = command.trim();
  if (!trimmed) return false;
  if (commandStartsWithReadOnlyInspection(trimmed)) return false;
  if (!commandHasWriteLikeIntent(trimmed)) return false;
  if (!hasAnyPattern(trimmed, SLOPPY_FALLBACK_PHRASE_PATTERNS)) return false;
  if (!hasAnyPattern(trimmed, SLOPPY_FALLBACK_IMPLEMENTATION_CONTEXT_PATTERNS)) return false;
  if (hasAnyPattern(trimmed, SLOPPY_FALLBACK_GROUNDING_PATTERNS)) return false;
  return true;
}

function buildSloppyFallbackPreToolUseOutput(commandText: string): Record<string, unknown> | null {
  if (!detectSloppyFallbackFraming(commandText)) return null;
  return {
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
    },
    systemMessage:
      "Sloppy fallback/workaround framing detected: don't make potential slop. Consult an architect for a concrete architecture, or ask the user if this is an environment issue before adding bypass/fallback code.",
  };
}

function removeHereDocBodies(command: string): string {
  const lines = command.split(/\r?\n/);
  const retained: string[] = [];
  let pendingDelimiter: string | null = null;

  for (const line of lines) {
    if (pendingDelimiter) {
      if (line.trim() === pendingDelimiter) {
        pendingDelimiter = null;
      }
      continue;
    }

    retained.push(line);
    const match = /<<-?\s*(?:"([^"]+)"|'([^']+)'|([A-Za-z0-9_.-]+))/.exec(line);
    if (match) pendingDelimiter = match[1] || match[2] || match[3] || null;
  }

  return retained.join("\n");
}

function questionInvocationRequiresPaneTarget(args: readonly string[]): boolean {
  let help = false;
  let ui = false;
  let answerQuestionId = false;
  let hasArgument = false;

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index] ?? "";
    if (/^\d*[<>]/.test(arg)) {
      if (/^\d*[<>]+$/.test(arg)) index += 1;
      continue;
    }
    if (arg === "--help" || arg === "-h" || arg === "help") {
      help = true;
      continue;
    }
    if (arg === "--ui") {
      ui = true;
      hasArgument = true;
      continue;
    }
    if (arg === "--input" || arg === "--answer" || arg === "--session-id" || arg === "--state-path") {
      hasArgument = true;
      // Skip the value; it may be a shell substitution tokenized as a new command.
      index += 1;
      continue;
    }
    if (arg === "--answer-question-id") {
      answerQuestionId = true;
      hasArgument = true;
      index += 1;
      continue;
    }
    if (arg.startsWith("--input=")) {
      hasArgument = true;
      continue;
    }
    if (arg.startsWith("--answer-question-id=")) {
      answerQuestionId = true;
      hasArgument = true;
      continue;
    }
    if (arg.startsWith("--answer=") || arg.startsWith("--session-id=") || arg.startsWith("--state-path=")) {
      hasArgument = true;
      continue;
    }
    hasArgument = true;
  }

  if (help) return false;
  if (answerQuestionId && !ui) return false;
  // Bare `omx question` (or with only redirections) prints help.
  return hasArgument;
}

function commandInvokesOmxQuestion(command: string): boolean {
  const tokens = tokenizeShellCommandWithBoundaries(removeHereDocBodies(command))
    ?.map((token) => ({ ...token, value: token.value.toLowerCase() }))
    ?? [];

  for (let commandStart = 0; commandStart < tokens.length; commandStart = nextCommandStart(tokens, commandStart)) {
    const commandEnd = nextCommandStart(tokens, commandStart);
    let index = commandStart;

    while (index < commandEnd && isInlineShellEnvAssignment(tokens[index]?.value ?? "")) {
      index += 1;
    }

    while (index < commandEnd && isEnvExecutableToken(tokens[index]?.value ?? "")) {
      index += 1;
      while (index < commandEnd) {
        const token = tokens[index]?.value ?? "";
        if (token === "--") {
          index += 1;
          break;
        }
        if (isInlineShellEnvAssignment(token)) {
          index += 1;
          continue;
        }
        if (token === "-i" || token === "--ignore-environment" || token.startsWith("--unset=")) {
          index += 1;
          continue;
        }
        if (token.startsWith("-")) {
          index += envOptionConsumesNextValue(token) ? 2 : 1;
          continue;
        }
        break;
      }
    }

    const rawToken = tokens[index]?.value || "";
    const token = rawToken.replace(/\\/g, "/").split("/").pop() || "";
    let questionArgsStart = -1;
    if ((token === "omx" || token === "omx.js") && tokens[index + 1]?.value === "question") {
      questionArgsStart = index + 2;
    } else if (
      (token === "node" || token === "node.exe")
      && /(?:^|\/)omx\.js$/.test(tokens[index + 1]?.value || "")
      && tokens[index + 2]?.value === "question"
    ) {
      questionArgsStart = index + 3;
    }
    if (questionArgsStart < 0) continue;
    const questionArgs = tokens.slice(questionArgsStart, commandEnd).map((item) => item.value);
    if (questionInvocationRequiresPaneTarget(questionArgs)) return true;
  }

  return false;
}

function isQuestionReturnPaneAssignment(token: string): boolean {
  const equalsIndex = token.indexOf('=');
  if (equalsIndex <= 0) return false;
  const name = token.slice(0, equalsIndex);
  if (!['OMX_QUESTION_RETURN_PANE', 'OMX_LEADER_PANE_ID', 'TMUX_PANE'].includes(name)) return false;
  const value = token.slice(equalsIndex + 1);
  return /^%\d+$/.test(value) || /^\$\{?TMUX_PANE\}?$/.test(value);
}

function hasInheritedQuestionReturnPaneBridge(): boolean {
  // Intentionally trust only the explicit bridge envs that question renderer
  // already accepts outside tmux; TMUX_PANE alone is not stable across all
  // Bash/background-terminal tool paths that this enforcement protects.
  const explicitPane = safeString(
    process.env.OMX_QUESTION_RETURN_PANE || process.env.OMX_LEADER_PANE_ID,
  ).trim();
  return /^%\d+$/.test(explicitPane);
}

function commandHasPowerShellQuestionReturnPane(command: string): boolean {
  return /\$env:(?:OMX_QUESTION_RETURN_PANE|OMX_LEADER_PANE_ID)\s*=\s*(?:['"]?%\d+['"]?|\$env:TMUX_PANE)\b/i.test(command)
    || /\$env:TMUX_PANE\s*=\s*['"]?%\d+['"]?/i.test(command);
}

function commandHasQuestionReturnPane(command: string): boolean {
  if (commandHasPowerShellQuestionReturnPane(command)) return true;
  const tokens = tokenizeShellCommand(command) ?? [];
  const localBridgeTokens = tokens.filter((token) => {
    const equalsIndex = token.indexOf('=');
    if (equalsIndex <= 0) return false;
    const name = token.slice(0, equalsIndex);
    return name === 'OMX_QUESTION_RETURN_PANE' || name === 'OMX_LEADER_PANE_ID';
  });
  if (localBridgeTokens.length > 0) {
    // A command-local bridge assignment overrides the inherited environment for the
    // invoked process, so its validity — not the inherited pane — governs the decision.
    return localBridgeTokens.every(isQuestionReturnPaneAssignment);
  }
  if (hasInheritedQuestionReturnPaneBridge()) return true;
  return tokens.some(isQuestionReturnPaneAssignment);
}

const OMX_SUBCOMMAND_SHELLS = new Set(["sh", "bash", "zsh", "dash"]);
const SHELL_RESERVED_COMMAND_PREFIXES = new Set([
  "if",
  "then",
  "else",
  "elif",
  "do",
  "while",
  "until",
  "!",
  "{",
  "(",
  ")",
]);
const SUDO_OPTIONS_WITH_VALUE = new Set([
  "-u",
  "-g",
  "-h",
  "-p",
  "-C",
  "-T",
  "-r",
  "-t",
  "-U",
  "-D",
  "-R",
  "--user",
  "--group",
  "--host",
  "--prompt",
  "--close-from",
  "--command-timeout",
  "--role",
  "--type",
  "--other-user",
  "--chdir",
  "--chroot",
  "--login-class",
]);
const TIMEOUT_OPTIONS_WITH_VALUE = new Set(["-s", "--signal", "-k", "--kill-after"]);
const NPX_OPTIONS_WITH_VALUE = new Set(["-p", "--package", "-c", "--call", "--shell"]);
const EXEC_OPTIONS_WITH_VALUE = new Set(["-a"]);
const SHELL_OPTIONS_WITH_VALUE = new Set(["-o", "+o", "-O", "+O", "--rcfile", "--init-file"]);
const NODE_OPTIONS_WITH_VALUE = new Set([
  "-r",
  "--require",
  "--import",
  "--loader",
  "--experimental-loader",
  "--input-type",
  "--env-file",
  "--env-file-if-exists",
  "-C",
  "--conditions",
  "--title",
  "--disable-warning",
  "--redirect-warnings",
  "--openssl-config",
  "--icu-data-dir",
  "--diagnostic-dir",
  "--watch-path",
  "--test-reporter",
  "--test-reporter-destination",
  "--test-concurrency",
  "--inspect-port",
]);
const NODE_CODE_EXECUTION_OPTIONS = new Set(["-e", "--eval", "-p", "--print"]);
const NO_OPTIONS_WITH_VALUE: ReadonlySet<string> = new Set();

function skipCommandOptions(
  tokens: ShellToken[],
  startIndex: number,
  commandEnd: number,
  optionsWithValue: ReadonlySet<string>,
): number {
  let index = startIndex;
  while (index < commandEnd) {
    const token = tokens[index]?.value ?? "";
    if (token === "--") return Math.min(index + 1, commandEnd);
    if (!token.startsWith("-") || token === "-") break;
    index = Math.min(index + (optionsWithValue.has(token) ? 2 : 1), commandEnd);
  }
  return index;
}

function skipTimeoutCommandPrefix(tokens: ShellToken[], startIndex: number, commandEnd: number): number {
  let index = skipCommandOptions(tokens, startIndex, commandEnd, TIMEOUT_OPTIONS_WITH_VALUE);
  if (index < commandEnd) index += 1;
  return Math.min(index, commandEnd);
}

interface OmxSubcommandHereDoc {
  delimiter: string;
  stripLeadingTabs: boolean;
}

function matchShellRedirectionOperator(
  command: string,
  index: number,
): { operator: string; length: number } | null {
  const triple = command.slice(index, index + 3);
  if (triple === "<<<" || triple === "<<-" || triple === "&>>") {
    return { operator: triple, length: 3 };
  }
  const pair = command.slice(index, index + 2);
  if (
    pair === "<<"
    || pair === ">>"
    || pair === ">|"
    || pair === "<>"
    || pair === "<&"
    || pair === ">&"
    || pair === "&>"
  ) {
    return { operator: pair, length: 2 };
  }
  const single = command[index];
  if (single === "<" || single === ">") return { operator: single, length: 1 };
  return null;
}

// Local shell pre-pass for the omx team/hud detector: remove heredoc bodies
// (honoring quotes, comments, arithmetic, here-strings, multiple heredocs per
// line and `<<-` tab indentation), redirection operator+target pairs,
// comments (the tokenizer would read their quotes as shell quotes), and
// heredocs nested in double-quoted `$(...)` command substitutions while
// preserving quoted text. Shared removeHereDocBodies and the tokenizer stay
// unchanged for the question/apply_patch/git guards.
function prepareOmxSubcommandShellCommand(command: string): string {
  const readHereDocDelimiter = (start: number): { delimiter: string; nextIndex: number } => {
    let cursor = start;
    while (cursor < command.length && (command[cursor] === " " || command[cursor] === "\t")) cursor += 1;
    let delimiter = "";
    while (cursor < command.length) {
      const current = command[cursor] ?? "";
      if (current === "'" || current === "\"") {
        const closeQuote = current;
        cursor += 1;
        while (cursor < command.length && command[cursor] !== closeQuote) {
          if (closeQuote === "\"" && command[cursor] === "\\" && cursor + 1 < command.length) {
            delimiter += command[cursor + 1] ?? "";
            cursor += 2;
            continue;
          }
          delimiter += command[cursor] ?? "";
          cursor += 1;
        }
        if (cursor < command.length) cursor += 1;
        continue;
      }
      if (current === "\\" && cursor + 1 < command.length) {
        delimiter += command[cursor + 1] ?? "";
        cursor += 2;
        continue;
      }
      if (/\s/.test(current) || current === ";" || current === "&" || current === "|" || current === "<" || current === ">" || current === "(" || current === ")") {
        break;
      }
      delimiter += current;
      cursor += 1;
    }
    return { delimiter, nextIndex: cursor };
  };

  const scanRedirectionTarget = (start: number): { text: string; nextIndex: number } => {
    let cursor = start;
    while (cursor < command.length && (command[cursor] === " " || command[cursor] === "\t")) cursor += 1;
    if (cursor >= command.length) return { text: "", nextIndex: cursor };
    const out: string[] = [];
    while (cursor < command.length) {
      const current = command[cursor] ?? "";
      if (/\s/.test(current) || current === ";" || current === "&" || current === "|" || current === "(" || current === ")") {
        break;
      }
      if ((current === "<" || current === ">") && command[cursor + 1] === "(") {
        const process = scanTargetProcessSubstitution(cursor);
        out.push(process.text);
        cursor = process.nextIndex;
        continue;
      }
      if (current === "<" || current === ">") break;
      if (current === "'") {
        cursor += 1;
        while (cursor < command.length && command[cursor] !== "'") cursor += 1;
        if (cursor < command.length) cursor += 1;
        continue;
      }
      if (current === "\"") {
        const quoted = scanTargetDoubleQuoted(cursor + 1);
        out.push(quoted.text);
        cursor = quoted.nextIndex;
        continue;
      }
      if (current === "\\" && cursor + 1 < command.length) {
        cursor += 2;
        continue;
      }
      if (current === "\\") {
        cursor += 1;
        continue;
      }
      if (current === "`") {
        const backtick = scanTargetBacktick(cursor);
        out.push(backtick.text);
        cursor = backtick.nextIndex;
        continue;
      }
      if (current === "$" && command[cursor + 1] === "(" && command[cursor + 2] === "(") {
        const arithmetic = scanTargetArithmetic(cursor);
        out.push(arithmetic.text);
        cursor = arithmetic.nextIndex;
        continue;
      }
      if (current === "$" && command[cursor + 1] === "(") {
        const nested = scanShellCode(cursor + 2, true);
        out.push("$(", nested.text);
        if (nested.nextIndex < command.length && command[nested.nextIndex] === ")") {
          out.push(")");
          cursor = nested.nextIndex + 1;
        } else {
          cursor = nested.nextIndex;
        }
        continue;
      }
      cursor += 1;
    }
    return { text: out.join(""), nextIndex: cursor };
  };

  const skipHereDocBodies = (start: number, pendingHereDocs: readonly OmxSubcommandHereDoc[]): number => {
    let cursor = start;
    for (const hereDoc of pendingHereDocs) {
      while (cursor <= command.length) {
        let lineEnd = cursor;
        while (lineEnd < command.length && command[lineEnd] !== "\n") lineEnd += 1;
        const line = command.slice(cursor, lineEnd).replace(/\r$/, "");
        const candidate = hereDoc.stripLeadingTabs ? line.replace(/^\t+/, "") : line;
        cursor = lineEnd < command.length ? lineEnd + 1 : lineEnd;
        if (candidate === hereDoc.delimiter || lineEnd >= command.length) break;
      }
    }
    return cursor;
  };

  function scanTargetProcessSubstitution(startIndex: number): { text: string; nextIndex: number } {
    const opener = command.slice(startIndex, startIndex + 2);
    const nested = scanShellCode(startIndex + 2, true);
    const out = [opener, nested.text];
    if (nested.nextIndex < command.length && command[nested.nextIndex] === ")") {
      out.push(")");
      return { text: out.join(""), nextIndex: nested.nextIndex + 1 };
    }
    return { text: out.join(""), nextIndex: nested.nextIndex };
  }

  function scanTargetBacktick(startIndex: number): { text: string; nextIndex: number } {
    const nested = scanShellCode(startIndex + 1, false, true);
    const out = ["`", nested.text];
    if (nested.nextIndex < command.length && command[nested.nextIndex] === "`") {
      out.push("`");
      return { text: out.join(""), nextIndex: nested.nextIndex + 1 };
    }
    return { text: out.join(""), nextIndex: nested.nextIndex };
  }

  function scanTargetArithmetic(startIndex: number): { text: string; nextIndex: number } {
    const out: string[] = [];
    let index = startIndex + 3;
    let parenDepth = 2;
    while (index < command.length && parenDepth > 0) {
      const char = command[index] ?? "";
      if (char === "\\" && index + 1 < command.length) {
        index += 2;
        continue;
      }
      if (char === "'") {
        index += 1;
        while (index < command.length && command[index] !== "'") index += 1;
        if (index < command.length) index += 1;
        continue;
      }
      if (char === "\"") {
        const quoted = scanTargetDoubleQuoted(index + 1);
        out.push(quoted.text);
        index = quoted.nextIndex;
        continue;
      }
      if (char === "`") {
        const backtick = scanTargetBacktick(index);
        out.push(backtick.text);
        index = backtick.nextIndex;
        continue;
      }
      if (char === "$" && command[index + 1] === "(" && command[index + 2] !== "(") {
        const nested = scanShellCode(index + 2, true);
        out.push("$(", nested.text);
        if (nested.nextIndex < command.length && command[nested.nextIndex] === ")") {
          out.push(")");
          index = nested.nextIndex + 1;
        } else {
          index = nested.nextIndex;
        }
        continue;
      }
      if (char === "(") parenDepth += 1;
      else if (char === ")") parenDepth -= 1;
      index += 1;
    }
    return { text: out.join(""), nextIndex: index };
  }

  function scanTargetDoubleQuoted(startIndex: number): { text: string; nextIndex: number } {
    const out: string[] = [];
    let index = startIndex;
    while (index < command.length) {
      const char = command[index] ?? "";
      if (char === "\\" && index + 1 < command.length) {
        index += 2;
        continue;
      }
      if (char === "\"") {
        index += 1;
        return { text: out.join(""), nextIndex: index };
      }
      if (char === "$" && command[index + 1] === "(" && command[index + 2] === "(") {
        const arithmetic = scanTargetArithmetic(index);
        out.push(arithmetic.text);
        index = arithmetic.nextIndex;
        continue;
      }
      if (char === "$" && command[index + 1] === "(") {
        const nested = scanShellCode(index + 2, true);
        out.push("$(", nested.text);
        if (nested.nextIndex < command.length && command[nested.nextIndex] === ")") {
          out.push(")");
          index = nested.nextIndex + 1;
        } else {
          index = nested.nextIndex;
        }
        continue;
      }
      if (char === "`") {
        const backtick = scanTargetBacktick(index);
        out.push(backtick.text);
        index = backtick.nextIndex;
        continue;
      }
      index += 1;
    }
    return { text: out.join(""), nextIndex: index };
  }

  function scanDoubleQuoted(startIndex: number): { text: string; nextIndex: number } {
    const out: string[] = [];
    let index = startIndex;
    while (index < command.length) {
      const char = command[index] ?? "";
      if (char === "\\" && index + 1 < command.length) {
        out.push(char, command[index + 1] ?? "");
        index += 2;
        continue;
      }
      if (char === "\"") {
        out.push(char);
        index += 1;
        return { text: out.join(""), nextIndex: index };
      }
      if (char === "$" && command[index + 1] === "(" && command[index + 2] !== "(") {
        const nested = scanShellCode(index + 2, true);
        out.push("$(", nested.text);
        if (nested.nextIndex < command.length && command[nested.nextIndex] === ")") {
          out.push(")");
          index = nested.nextIndex + 1;
        } else {
          index = nested.nextIndex;
        }
        continue;
      }
      out.push(char);
      index += 1;
    }
    return { text: out.join(""), nextIndex: index };
  }

  function scanShellCode(startIndex: number, stopAtClosingParen: boolean, stopAtBacktick = false): { text: string; nextIndex: number } {
    const out: string[] = [];
    let index = startIndex;
    let atWordBoundary = true;
    let arithmeticParenDepth = 0;
    let parenDepth = 0;
    let pendingHereDocs: OmxSubcommandHereDoc[] = [];

    while (index < command.length) {
      const char = command[index] ?? "";

      if (stopAtBacktick && char === "`") {
        return { text: out.join(""), nextIndex: index };
      }

      if (arithmeticParenDepth > 0) {
        if (char === "(") arithmeticParenDepth += 1;
        else if (char === ")") arithmeticParenDepth -= 1;
        out.push(char);
        index += 1;
        continue;
      }

      if (char === "'") {
        out.push(char);
        index += 1;
        while (index < command.length && command[index] !== "'") {
          out.push(command[index] ?? "");
          index += 1;
        }
        if (index < command.length) {
          out.push(command[index] ?? "");
          index += 1;
        }
        atWordBoundary = false;
        continue;
      }

      if (char === "\"") {
        const quoted = scanDoubleQuoted(index + 1);
        out.push("\"", quoted.text);
        index = quoted.nextIndex;
        atWordBoundary = false;
        continue;
      }

      if (char === "\\" && index + 1 < command.length) {
        out.push(char, command[index + 1] ?? "");
        index += 2;
        atWordBoundary = false;
        continue;
      }

      if (atWordBoundary && char === "#") {
        while (index < command.length && command[index] !== "\n") index += 1;
        continue;
      }

      if (char === "$" && command[index + 1] === "(" && command[index + 2] === "(") {
        out.push("$", "(", "(");
        index += 3;
        arithmeticParenDepth = 2;
        atWordBoundary = false;
        continue;
      }

      if (char === "(" && command[index + 1] === "(") {
        out.push("(", "(");
        index += 2;
        arithmeticParenDepth = 2;
        atWordBoundary = false;
        continue;
      }

      let operatorIndex = index;
      if (atWordBoundary) {
        let digitsEnd = index;
        while (digitsEnd < command.length && /[0-9]/.test(command[digitsEnd] ?? "")) digitsEnd += 1;
        if (digitsEnd > index && matchShellRedirectionOperator(command, digitsEnd)) {
          operatorIndex = digitsEnd;
        }
      }
      const redirection = matchShellRedirectionOperator(command, operatorIndex);
      if (redirection) {
        index = operatorIndex + redirection.length;
        if (redirection.operator === "<<" || redirection.operator === "<<-") {
          const { delimiter, nextIndex } = readHereDocDelimiter(index);
          if (delimiter) {
            pendingHereDocs.push({
              delimiter,
              stripLeadingTabs: redirection.operator === "<<-",
            });
          }
          index = nextIndex;
        } else {
          const target = scanRedirectionTarget(index);
          out.push(target.text);
          index = target.nextIndex;
        }
        atWordBoundary = true;
        continue;
      }

      if (char === "\n") {
        out.push(char);
        index += 1;
        atWordBoundary = true;
        if (pendingHereDocs.length > 0) {
          index = skipHereDocBodies(index, pendingHereDocs);
          pendingHereDocs = [];
        }
        continue;
      }

      if (/\s/.test(char)) {
        out.push(char);
        index += 1;
        atWordBoundary = true;
        continue;
      }

      if (char === ")" && stopAtClosingParen && parenDepth === 0) {
        return { text: out.join(""), nextIndex: index };
      }

      if (char === "(") {
        parenDepth += 1;
        out.push(char);
        index += 1;
        atWordBoundary = true;
        continue;
      }

      if (char === ")") {
        if (parenDepth > 0) parenDepth -= 1;
        out.push(char);
        index += 1;
        atWordBoundary = true;
        continue;
      }

      if (char === ";" || char === "&" || char === "|") {
        out.push(char);
        index += 1;
        atWordBoundary = true;
        continue;
      }

      out.push(char);
      index += 1;
      atWordBoundary = false;
    }

    return { text: out.join(""), nextIndex: index };
  }

  return scanShellCode(0, false).text;
}

function firstLineStartsOmxSubcommand(command: string, subcommand: "team" | "hud"): boolean {
  const firstLine = command.split(/\r?\n/, 1)[0]?.trim() ?? "";
  const words = (firstLine.match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map((word) =>
    word.replace(/^["']|["']$/g, "").toLowerCase(),
  );
  let index = 0;
  while (index < words.length && isInlineShellEnvAssignment(words[index] ?? "")) index += 1;
  const executable = shellCommandBasename(words[index] ?? "");
  if ((executable === "omx" || executable === "omx.js") && words[index + 1] === subcommand) return true;
  if (
    (executable === "node" || executable === "node.exe")
    && /(?:^|\/)omx\.js$/.test(words[index + 1] ?? "")
    && words[index + 2] === subcommand
  ) {
    return true;
  }
  return false;
}

function commandInvokesOmxSubcommand(command: string, subcommand: "team" | "hud", depth = 0): boolean {
  if (depth > 3) return false;
  const normalizedCommand = prepareOmxSubcommandShellCommand(command).replace(/\\\r?\n/g, "");
  const tokens = tokenizeShellCommandWithBoundaries(normalizedCommand);
  if (!tokens) return firstLineStartsOmxSubcommand(normalizedCommand, subcommand);

  for (let commandStart = 0; commandStart < tokens.length; commandStart = nextCommandStart(tokens, commandStart)) {
    const commandEnd = nextCommandStart(tokens, commandStart);
    let index = commandStart;

    let advanced = true;
    while (advanced && index < commandEnd) {
      advanced = false;

      while (index < commandEnd && isInlineShellEnvAssignment(tokens[index]?.value ?? "")) {
        index += 1;
        advanced = true;
      }

      while (index < commandEnd && isEnvExecutableToken(tokens[index]?.value ?? "")) {
        index += 1;
        advanced = true;
        while (index < commandEnd) {
          const token = tokens[index]?.value ?? "";
          if (token === "--") {
            index += 1;
            break;
          }
          if (isInlineShellEnvAssignment(token)) {
            index += 1;
            continue;
          }
          if (token === "-i" || token === "--ignore-environment" || token.startsWith("--unset=")) {
            index += 1;
            continue;
          }
          if (token.startsWith("-")) {
            index += envOptionConsumesNextValue(token) ? 2 : 1;
            continue;
          }
          break;
        }
      }

      while (index < commandEnd) {
        const token = tokens[index]?.value ?? "";
        const lowerToken = token.toLowerCase();
        const wrapper = shellCommandBasename(token);
        if (SHELL_RESERVED_COMMAND_PREFIXES.has(lowerToken)) {
          index += 1;
          advanced = true;
          continue;
        }
        if (wrapper === "sudo") {
          index = skipCommandOptions(tokens, index + 1, commandEnd, SUDO_OPTIONS_WITH_VALUE);
          advanced = true;
          continue;
        }
        if (wrapper === "timeout") {
          index = skipTimeoutCommandPrefix(tokens, index + 1, commandEnd);
          advanced = true;
          continue;
        }
        if (wrapper === "npx") {
          let npxIndex = index + 1;
          let npxCallScript: string | null = null;
          while (npxIndex < commandEnd) {
            const npxToken = tokens[npxIndex]?.value ?? "";
            if (npxToken === "--") {
              npxIndex = Math.min(npxIndex + 1, commandEnd);
              break;
            }
            if (!npxToken.startsWith("-") || npxToken === "-") break;
            if (npxToken === "-c" || npxToken === "--call") {
              npxCallScript = npxIndex + 1 < commandEnd ? (tokens[npxIndex + 1]?.value ?? "") : "";
              npxIndex = Math.min(npxIndex + 2, commandEnd);
              break;
            }
            if (npxToken.startsWith("--call=")) {
              npxCallScript = npxToken.slice("--call=".length);
              npxIndex += 1;
              break;
            }
            npxIndex = Math.min(npxIndex + (NPX_OPTIONS_WITH_VALUE.has(npxToken) ? 2 : 1), commandEnd);
          }
          if (npxCallScript !== null && commandInvokesOmxSubcommand(npxCallScript, subcommand, depth + 1)) return true;
          index = npxIndex;
          advanced = true;
          continue;
        }
        if (wrapper === "command") {
          const nextIndex = skipCommandOptions(tokens, index + 1, commandEnd, NO_OPTIONS_WITH_VALUE);
          let lookupOnly = false;
          for (let optionIndex = index + 1; optionIndex < nextIndex; optionIndex += 1) {
            const optionToken = tokens[optionIndex]?.value ?? "";
            if (!optionToken.startsWith("--") && /[vV]/.test(optionToken)) {
              lookupOnly = true;
              break;
            }
          }
          index = lookupOnly ? commandEnd : nextIndex;
          advanced = true;
          continue;
        }
        if (wrapper === "exec") {
          index = skipCommandOptions(tokens, index + 1, commandEnd, EXEC_OPTIONS_WITH_VALUE);
          advanced = true;
          continue;
        }
        if (wrapper === "nohup" || wrapper === "time") {
          index = skipCommandOptions(tokens, index + 1, commandEnd, NO_OPTIONS_WITH_VALUE);
          advanced = true;
          continue;
        }
        if (SHELL_COMMAND_WRAPPER_TOKENS.has(lowerToken)) {
          index += 1;
          advanced = true;
          continue;
        }
        break;
      }
    }

    if (index < commandEnd) {
      const executable = shellCommandBasename(tokens[index]?.value ?? "");
      const nextToken = index + 1 < commandEnd ? (tokens[index + 1]?.value ?? "").toLowerCase() : "";
      if ((executable === "omx" || executable === "omx.js") && nextToken === subcommand) return true;
      if (executable === "node" || executable === "node.exe") {
        let nodeIndex = index + 1;
        let usesEval = false;
        while (nodeIndex < commandEnd) {
          const token = tokens[nodeIndex]?.value ?? "";
          if (token === "--") {
            nodeIndex += 1;
            break;
          }
          if (!token.startsWith("-") || token === "-") break;
          if (
            NODE_CODE_EXECUTION_OPTIONS.has(token)
            || token.startsWith("--eval=")
            || token.startsWith("--print=")
          ) {
            usesEval = true;
            break;
          }
          nodeIndex = Math.min(nodeIndex + (NODE_OPTIONS_WITH_VALUE.has(token) ? 2 : 1), commandEnd);
        }
        if (!usesEval && nodeIndex < commandEnd) {
          const script = tokens[nodeIndex]?.value.toLowerCase() ?? "";
          const scriptSubcommand = nodeIndex + 1 < commandEnd ? (tokens[nodeIndex + 1]?.value ?? "").toLowerCase() : "";
          if (/(?:^|\/)omx\.js$/.test(script) && scriptSubcommand === subcommand) return true;
        }
      }
      if (OMX_SUBCOMMAND_SHELLS.has(executable)) {
        let shellIndex = index + 1;
        let commandStringIndex = -1;
        while (shellIndex < commandEnd) {
          const token = tokens[shellIndex]?.value ?? "";
          if (token === "--") {
            shellIndex += 1;
            break;
          }
          if (token === "-" || !token.startsWith("-")) break;
          if (SHELL_OPTIONS_WITH_VALUE.has(token)) {
            shellIndex += 2;
            continue;
          }
          if (token.startsWith("--")) {
            shellIndex += 1;
            continue;
          }
          if (token.slice(1).includes("c")) {
            commandStringIndex = shellIndex + 1;
            break;
          }
          shellIndex += 1;
        }
        if (commandStringIndex >= 0 && commandStringIndex < commandEnd) {
          const script = tokens[commandStringIndex]?.value ?? "";
          if (commandInvokesOmxSubcommand(script, subcommand, depth + 1)) return true;
        }
      }
    }

    if (commandEnd <= commandStart) break;
    commandStart = commandEnd - 1;
  }

  return false;
}

function commandInvokesOmxTeam(command: string): boolean {
  return commandInvokesOmxSubcommand(command, "team");
}

function commandInvokesOmxHud(command: string): boolean {
  return commandInvokesOmxSubcommand(command, "hud");
}

function buildNativeOmxHudPreToolUseEnforcementOutput(
  command: string,
  payload: CodexHookPayload,
): Record<string, unknown> | null {
  if (!isNativeOutsideTmuxSurface(payload) || !commandInvokesOmxHud(command)) return null;
  // #3497: capability warning only — do not lock PreToolUse.
  return buildAdvisoryPreToolUseOutput(buildHudCapabilityWarningMessage());
}

function buildNativeOmxTeamPreToolUseEnforcementOutput(
  command: string,
  payload: CodexHookPayload,
): Record<string, unknown> | null {
  if (!isNativeOutsideTmuxSurface(payload) || !commandInvokesOmxTeam(command)) return null;
  // #3497: team-only features warn cleanly when tmux is absent; never lock.
  return buildAdvisoryPreToolUseOutput(
    buildTeamCapabilityWarningMessage(`Original command: ${command}`),
  );
}

export type OmxQuestionPreToolUseClassification =
  | { kind: "not-question" }
  | { kind: "allowed" }
  | { kind: "denied"; output: Record<string, unknown> };

export function classifyOmxQuestionPreToolUse(
  command: string,
  payload: CodexHookPayload,
): OmxQuestionPreToolUseClassification {
  if (!commandInvokesOmxQuestion(command)) return { kind: "not-question" };

  if (isNativeOutsideTmuxSurface(payload)) {
    // #3497: advisory capability warning, not a hard PreToolUse lock.
    return {
      kind: "denied",
      output: buildAdvisoryPreToolUseOutput(buildQuestionCapabilityWarningMessage(command)),
    };
  }

  if (commandHasQuestionReturnPane(command)) return { kind: "allowed" };

  return {
    kind: "denied",
    output: buildAdvisoryPreToolUseOutput(
      `Capability warning: omx question Bash invocations should preserve the leader pane return target with an explicit verified \`%pane\` value (for example \`OMX_QUESTION_RETURN_PANE=%42\`) or run in the session-owned attached tmux pane. Do not rely on an unverified inherited \`$TMUX_PANE\`, which may be stale and point at another window. Original command: ${command}`,
    ),
  };
}

function buildOmxQuestionPreToolUseEnforcementOutput(
  command: string,
  payload: CodexHookPayload,
): Record<string, unknown> | null {
  const classification = classifyOmxQuestionPreToolUse(command, payload);
  return classification.kind === "denied" ? classification.output : null;
}

export function buildNativePreToolUseOutput(
  payload: CodexHookPayload,
): Record<string, unknown> | null {
  const normalized = normalizePreToolUsePayload(payload);
  if (!normalized.isBash) return null;
  const gitCommitEnforcement = buildGitCommitEnforcementOutput(normalized.normalizedCommand);
  if (gitCommitEnforcement) return gitCommitEnforcement;
  const hudEnforcement = buildNativeOmxHudPreToolUseEnforcementOutput(normalized.normalizedCommand, payload);
  if (hudEnforcement) return hudEnforcement;
  const teamEnforcement = buildNativeOmxTeamPreToolUseEnforcementOutput(normalized.normalizedCommand, payload);
  if (teamEnforcement) return teamEnforcement;
  const questionEnforcement = buildOmxQuestionPreToolUseEnforcementOutput(normalized.normalizedCommand, payload);
  if (questionEnforcement) return questionEnforcement;
  const documentRefreshWarning = buildDocumentRefreshPreToolUseOutput(
    normalized.normalizedCommand,
    safeString(payload.cwd).trim() || process.cwd(),
  );
  if (documentRefreshWarning) return documentRefreshWarning;
  const sloppyFallbackWarning = buildSloppyFallbackPreToolUseOutput(normalized.normalizedCommand);
  if (sloppyFallbackWarning) return sloppyFallbackWarning;
  if (!matchesDestructiveFixture(normalized.normalizedCommand)) return null;

  return {
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
    },
    systemMessage:
      "Destructive Bash command detected (`rm -rf dist`). Confirm the target and expected side effects before running it.",
  };
}

function containsHardFailure(text: string): boolean {
  return /command not found|permission denied|no such file or directory/i.test(text);
}

function hasActionableBashHardFailure(normalized: NormalizedPostToolUsePayload): boolean {
  if (containsHardFailure(normalized.stderrText)) return true;
  if (normalized.exitCode === null || normalized.exitCode === 0) return false;
  return containsHardFailure(`${normalized.stderrText}\n${normalized.stdoutText}`);
}

function isShellEnvAssignment(token: string): boolean {
  return /^[A-Za-z_][A-Za-z0-9_]*=.*/.test(token);
}

function shellCommandBasename(token: string): string {
  const normalized = token.replace(/\\/g, "/");
  return (normalized.split("/").pop() || normalized).toLowerCase();
}

function skipEnvWrapper(tokens: string[]): number {
  let index = 0;
  while (isShellEnvAssignment(tokens[index] || "")) index += 1;
  if (!isEnvExecutableToken(tokens[index] || "")) return index;

  index += 1;
  while (index < tokens.length) {
    const token = tokens[index] || "";
    if (token === "--") {
      index += 1;
      break;
    }
    if (isShellEnvAssignment(token)) {
      index += 1;
      continue;
    }
    if (envOptionConsumesNextValue(token)) {
      index += 2;
      continue;
    }
    if (token === "-i" || token === "--ignore-environment" || token.startsWith("-u") && token.length > 2) {
      index += 1;
      continue;
    }
    break;
  }
  return index;
}

function skipGhGlobalOptions(tokens: string[], startIndex: number): number {
  let index = startIndex;
  const optionsWithValue = new Set(["--repo", "-R", "--hostname", "--config-dir"]);
  while (index < tokens.length) {
    const token = tokens[index] || "";
    if (optionsWithValue.has(token)) {
      index += 2;
      continue;
    }
    if (/^(?:--repo|--hostname|--config-dir)=/.test(token)) {
      index += 1;
      continue;
    }
    if (token.startsWith("-") && token !== "-") {
      index += 1;
      continue;
    }
    break;
  }
  return index;
}

function isReviewableGhPrChecksTokens(tokens: string[]): boolean {
  const commandIndex = skipEnvWrapper(tokens);
  const basename = shellCommandBasename(tokens[commandIndex] || "");
  if (basename !== "gh" && basename !== "gh.exe") return false;
  const subcommandIndex = skipGhGlobalOptions(tokens, commandIndex + 1);
  return tokens[subcommandIndex] === "pr" && tokens[subcommandIndex + 1] === "checks";
}

function isReviewableNonZeroBashCommand(command: string): boolean {
  const boundaryTokens = tokenizeShellCommandWithBoundaries(removeHereDocBodies(command));
  if (!boundaryTokens) return false;
  for (let commandStart = 0; commandStart < boundaryTokens.length; commandStart = nextCommandStart(boundaryTokens, commandStart)) {
    const commandEnd = nextCommandStart(boundaryTokens, commandStart);
    const commandTokens = boundaryTokens.slice(commandStart, commandEnd).map((candidate) => candidate.value);
    if (isReviewableGhPrChecksTokens(commandTokens)) return true;
  }
  return false;
}

export function buildNativePostToolUseOutput(
  payload: CodexHookPayload,
): Record<string, unknown> | null {
  const normalized = normalizePostToolUsePayload(payload);
  const mcpTransportFailure = normalized.isBash ? null : detectMcpTransportFailure(payload);
  if (mcpTransportFailure) {
    const fallbackCommand = buildOmxParityFallbackCommand(payload, mcpTransportFailure.toolName);
    const fallbackText = fallbackCommand
      ? `Retry via CLI parity with \`${fallbackCommand}\`.`
      : "Retry via the matching OMX CLI parity surface instead of retrying the MCP transport blindly.";
    return {
      decision: "block",
      reason: "The MCP tool appears to have lost its transport/server connection. Preserve state, debug the transport failure, and use OMX CLI/file-backed fallbacks instead of retrying blindly.",
      hookSpecificOutput: {
        hookEventName: "PostToolUse",
        additionalContext:
          `Clear MCP transport-death signal detected. Preserve current team/runtime state. ${fallbackText} OMX MCP servers are plain Node stdio processes, so they still shut down when stdin/transport closes. If this happened during team runtime, inspect first with \`omx team status <team>\` or \`omx team api read-stall-state --input '{"team_name":"<team>"}' --json\`, and only force cleanup after capturing needed state. For root-cause debugging, rerun with \`OMX_MCP_TRANSPORT_DEBUG=1\` to log why the stdio transport closed.`,
      },
    };
  }

  if (!normalized.isBash) return null;

  const combined = `${normalized.stderrText}\n${normalized.stdoutText}`.trim();
  if (hasActionableBashHardFailure(normalized)) {
    return {
      decision: "block",
      reason: "The Bash output indicates a command/setup failure that should be fixed before retrying.",
      hookSpecificOutput: {
        hookEventName: "PostToolUse",
        additionalContext:
          "Bash reported `command not found`, `permission denied`, or a missing file/path. Verify the command, dependency installation, PATH, file permissions, and referenced paths before retrying.",
      },
    };
  }

  if (
    normalized.exitCode !== null
    && normalized.exitCode !== 0
    && combined.length > 0
    && !containsHardFailure(combined)
    && isReviewableNonZeroBashCommand(normalized.normalizedCommand)
  ) {
    return {
      decision: "block",
      reason: "The Bash command returned a non-zero exit code but produced useful output that should be reviewed before retrying.",
      hookSpecificOutput: {
        hookEventName: "PostToolUse",
        additionalContext:
          "The Bash output appears informative despite the non-zero exit code. Review and report the output before retrying instead of assuming the command simply failed.",
      },
    };
  }

  return null;
}
