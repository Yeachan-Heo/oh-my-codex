/**
 * Config.toml generator/merger for oh-my-codex
 * Merges OMX MCP server entries and feature flags into existing config.toml
 *
 * TOML structure reminder: bare key=value pairs after a [table] header belong
 * to that table.  Top-level (root-table) keys MUST appear before the first
 * [table] header.  This generator therefore splits its output into:
 *   1. Top-level keys  (notify, model_reasoning_effort, developer_instructions)
 *   2. [features] flags
 *   3. [table] sections (shell_environment_policy.set, mcp_servers, tui)
 */

import { join, resolve } from "path";
import TOML from "@iarna/toml";
import { updateCodexConfig } from "./config-file.js";
import { analyzeTomlSource, type TomlSourceLexicalAnalysis } from "../utils/toml-source.js";
import { canonicalizeComparablePath } from "../utils/paths.js";
import { DEFAULT_LEADER_MODEL } from "./models.js";
import type { UnifiedMcpRegistryServer } from "./mcp-registry.js";
import {
  DEFAULT_CODEX_HOOK_FEATURE_FLAG,
  CODEX_HOOK_FEATURE_FLAGS,
  CODEX_PLUGIN_SCOPED_HOOKS_FEATURE_FLAG,
  formatCodexHookFeatureFlagLine,
  normalizeCodexHookFeatureFlag,
  type CodexHookFeatureFlag,
  type CodexPluginHookFeatureFlag,
} from "./codex-feature-flags.js";
import {
  OMX_FIRST_PARTY_MCP_SERVER_NAMES,
  getOmxFirstPartySetupMcpServers,
} from "./omx-first-party-mcp.js";
import {
  buildManagedCodexHookTrustState,
  escapeTomlBasicString,
  ManagedCodexHooksPlanError,
  type CodexHooksJsonTrustStateEntry,
  type ManagedCodexHookTrustState,
  type ManagedCodexHookOptions,
  type ManagedCodexHookCoordinateMove,
} from "./codex-hooks.js";

import type { HudPreset } from "../hud/types.js";

interface MergeOptions {
  includeTui?: boolean;
  codexHooksFile?: string;
  codexHomeDir?: string;
  hookCommandPlatform?: ManagedCodexHookOptions["platform"];
  codexHooksContent?: string | null;
  /** Trust keys scanned from the already-planned final hooks.json content. */
  managedHookTrustState?: Record<string, ManagedCodexHookTrustState>;
  /** Trust keys scanned from the prior hooks.json content for proof-based cleanup. */
  priorManagedHookTrustState?: Record<string, ManagedCodexHookTrustState>;
  /** Exact historical hooks.json state extracted by a strict hooks plan. */
  legacyHookTrustState?: Record<string, CodexHooksJsonTrustStateEntry>;
  codexHookFeatureFlag?: CodexHookFeatureFlag;
  modelOverride?: string;
  sharedMcpServers?: UnifiedMcpRegistryServer[];
  sharedMcpRegistrySource?: string;
  verbose?: boolean;
  statusLinePreset?: HudPreset;
  forceStatusLinePreset?: boolean;
  notifyCommand?: string[] | false;
  includeFirstPartyMcp?: boolean;
  preserveExistingFirstPartyMcp?: boolean;
  /**
   * Preserve an existing root `model_reasoning_effort` instead of rewriting it
   * to the managed default. Setup passes true so an explicit user choice
   * (direct edit or `omx reasoning <mode>`) survives setup/update (issue #3630).
   */
  preserveReasoningEffort?: boolean;
}

function escapeTomlString(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// ---------------------------------------------------------------------------
// Top-level OMX keys (must live before any [table] header)
// ---------------------------------------------------------------------------

/** Keys we own at the TOML root level. Used for upsert + strip. */
const OMX_TOP_LEVEL_KEYS = [
  "notify",
  "model_reasoning_effort",
  "developer_instructions",
] as const;

export const DEFAULT_SETUP_MODEL = DEFAULT_LEADER_MODEL;

const LEGACY_SEEDED_MODEL_CONTEXT_WINDOW = 250000;
const LEGACY_SEEDED_MODEL_AUTO_COMPACT_TOKEN_LIMIT = 200000;
const OMX_SEEDED_BEHAVIORAL_DEFAULTS_START_MARKER =
  "# oh-my-codex seeded behavioral defaults (uninstall removes unchanged defaults)";
const OMX_SEEDED_BEHAVIORAL_DEFAULTS_END_MARKER =
  "# End oh-my-codex seeded behavioral defaults";

export const OMX_DEVELOPER_INSTRUCTIONS =
  "You have oh-my-codex installed. AGENTS.md is the orchestration brain and main control surface. Follow AGENTS.md for skill/keyword routing, $name workflow invocation, and role-specialized subagents; when the native surface exposes `agent_type` role routing, set `agent_type` to an installed role and never omit it for OMX work. When it reports `role_routing_unavailable` and adapted Ralplan authority is requested, do not fabricate `agent_type`; run `omx ralplan preflight --json` and stop on `unsupported_documented_leader_proof`. Ordinary work remains under its own workflow gates. Never fake the role via a prompt label or infer authority from session/thread/pointer/transcript/cwd state. Use outcome-first, concise progress updates: state the target result, constraints, validation evidence, and stop condition before adding process detail. Native subagents live in .codex/agents and may handle independent parallel subtasks within one Codex session or team pane. Skills load from .codex/skills, not native-agent TOMLs. Treat installed prompts as narrower execution surfaces under AGENTS.md authority.";

/**
 * Previous wrapped Codex plugin-mode developer_instructions default (before #4863).
 * Plugin setup replaces an installed value only when it exactly matches this text;
 * any diverged or custom value is preserved.
 */
export const PREVIOUS_OMX_PLUGIN_DEVELOPER_INSTRUCTIONS =
  '<omx version="1">You have oh-my-codex installed through Codex plugin mode. AGENTS.md is the orchestration brain and main control surface. Follow AGENTS.md for skill/keyword routing and $name workflow invocation. When the native surface exposes `agent_type` role routing, set `agent_type` to an installed role and never omit it for OMX work. When it reports `role_routing_unavailable` and adapted Ralplan authority is requested, do not fabricate `agent_type`; run `omx ralplan preflight --json` and stop on `unsupported_documented_leader_proof`. Ordinary work remains under its own workflow gates. Never fake the role via a prompt label or infer authority from session/thread/pointer/transcript/cwd state. Registered Codex plugin marketplace surfaces supply OMX workflows and plugin-scoped companion resources when the plugin is installed; native agent roles are installed as setup-owned Codex agent TOML files in plugin mode so agent_type routing works. User-installed skills may still live under ~/.codex/skills. Use outcome-first, concise progress updates: state the target result, constraints, validation evidence, and stop condition before adding process detail.</omx>';

/**
 * Historically shipped OMX developer_instructions values.
 * When upgrading, any value matching one of these is treated as OMX-managed and refreshed
 * to the current version. Only values NOT in this set are preserved as user-customizations.
 * This allows users to get default updates across OMX releases while still preserving
 * genuinely custom developer_instructions.
 */
const KNOWN_OMX_DEVELOPER_INSTRUCTIONS_VALUES: ReadonlySet<string> = new Set([
  OMX_DEVELOPER_INSTRUCTIONS,
  PREVIOUS_OMX_PLUGIN_DEVELOPER_INSTRUCTIONS,
  // Previous OMX versions before AGENTS.md orchestration guidance:
  "You have oh-my-codex installed. AGENTS.md is your orchestration brain and the main orchestration surface. Use skill/keyword routing like $name plus spawned role-specialized subagents for specialized work. Codex native subagents are available via .codex/agents and may be used for independent parallel subtasks within a single session or team pane. Skills are loaded from installed SKILL.md files under .codex/skills, not from native agent TOMLs. Use workflow skills via $name when explicitly invoked or clearly routed by AGENTS.md. Treat installed prompts as narrower internal execution surfaces under AGENTS.md authority, even when user-facing docs prefer $name keywords.",
  // Earlier version with simplified guidance
  "You have oh-my-codex installed. AGENTS.md is the orchestration brain and main control surface. Follow AGENTS.md for skill/keyword routing and $name workflow invocation. When the native surface exposes `agent_type` role routing, set `agent_type` to an installed role and never omit it for OMX work. When it reports `role_routing_unavailable` and adapted Ralplan authority is requested, do not fabricate `agent_type`; run `omx ralplan preflight --json` and stop on `unsupported_documented_leader_proof`. Ordinary work remains under its own workflow gates. Never fake the role via a prompt label or infer authority from session/thread/pointer/transcript/cwd state. Registered Codex plugin marketplace surfaces supply OMX workflows and plugin-scoped companion resources when the plugin is installed; native agent roles are installed as setup-owned Codex agent TOML files in plugin mode so agent_type routing works. User-installed skills may still live under ~/.codex/skills. Use outcome-first, concise progress updates: state the target result, constraints, validation evidence, and stop condition before adding process detail.",
]);

export const OMX_PLUGIN_DEVELOPER_INSTRUCTIONS =
  '<omx version="1">\n' +
  "Follow the applicable `AGENTS.md` and active OMX skill for workflow routing and execution gates.\n" +
  "For native subagent launches, set `agent_type` when the current tool schema exposes it, and choose a role available in that runtime. When waiting for a native subagent, set `timeout_ms` to 600000.\n" +
  "Do not infer tool capability or authority from prompt labels or session state.\n" +
  "</omx>";
const SHARED_MCP_REGISTRY_MARKER = "oh-my-codex (OMX) Shared MCP Registry Sync";
const SHARED_MCP_REGISTRY_END_MARKER =
  "# End oh-my-codex shared MCP registry sync";

export type LegacyMultiAgentKey =
  | "features.multi_agent"
  | "agents.max_threads"
  | "agents.max_depth";

export type LegacyKeyState =
  | "absent"
  | "retained-legacy"
  | "custom"
  | "invalid/duplicate";

export type LegacyReasonCode =
  | "key-absent"
  | "exact-legacy-value"
  | "custom-value"
  | "toml-parse-error"
  | "toml-duplicate-key";

export interface LegacyKeyAssessment {
  key: LegacyMultiAgentKey;
  state: LegacyKeyState;
  reasonCode: LegacyReasonCode;
  value?: unknown;
}

export interface LegacyMultiAgentAnalysis {
  assessments: Record<LegacyMultiAgentKey, LegacyKeyAssessment>;
}

const LEGACY_MULTI_AGENT_KEYS: readonly LegacyMultiAgentKey[] = [
  "features.multi_agent",
  "agents.max_threads",
  "agents.max_depth",
];

const LEGACY_MULTI_AGENT_VALUES: Record<LegacyMultiAgentKey, unknown> = {
  "features.multi_agent": true,
  "agents.max_threads": 6,
  "agents.max_depth": 2,
};

export function analyzeLegacyMultiAgentConfig(
  configText: string,
): LegacyMultiAgentAnalysis {
  let parsed: Record<string, unknown>;
  try {
    parsed = TOML.parse(configText) as Record<string, unknown>;
  } catch (error) {
    const reasonCode: LegacyReasonCode =
      /duplicate|redefine|already defined/i.test(String(error))
        ? "toml-duplicate-key"
        : "toml-parse-error";
    return {
      assessments: Object.fromEntries(
        LEGACY_MULTI_AGENT_KEYS.map((key) => [
          key,
          { key, state: "invalid/duplicate", reasonCode },
        ]),
      ) as Record<LegacyMultiAgentKey, LegacyKeyAssessment>,
    };
  }

  return {
    assessments: Object.fromEntries(
      LEGACY_MULTI_AGENT_KEYS.map((key) => {
        const [table, entry] = key.split(".");
        const value = isRecord(parsed[table]) ? parsed[table][entry] : undefined;
        if (value === undefined) {
          return [key, { key, state: "absent", reasonCode: "key-absent" }];
        }
        if (value === LEGACY_MULTI_AGENT_VALUES[key]) {
          return [
            key,
            {
              key,
              state: "retained-legacy",
              reasonCode: "exact-legacy-value",
              value,
            },
          ];
        }
        return [
          key,
          { key, state: "custom", reasonCode: "custom-value", value },
        ];
      }),
    ) as Record<LegacyMultiAgentKey, LegacyKeyAssessment>,
  };
}

const OMX_EXPLORE_ROUTING_DEFAULT = "0";
const OMX_EXPLORE_CMD_ENV = "USE_OMX_EXPLORE_CMD";
const DEFAULT_LAUNCHER_MCP_STARTUP_TIMEOUT_SEC = 15;
const STATUS_LINE_FOCUSED_FIELDS: readonly string[] = [
  "model-with-reasoning",
  "git-branch",
  "context-remaining",
  "total-input-tokens",
  "total-output-tokens",
  "five-hour-limit",
  "weekly-limit",
];

// `full` is currently identical to `focused`. It is reserved for future
// expansion as Codex CLI adds support for additional status_line fields.
export const STATUS_LINE_PRESETS: Record<HudPreset, readonly string[]> = {
  minimal: ["model-with-reasoning", "git-branch"],
  focused: STATUS_LINE_FOCUSED_FIELDS,
  full: STATUS_LINE_FOCUSED_FIELDS,
};

export const DEFAULT_STATUS_LINE_PRESET: HudPreset = "focused";

export function statusLineForPreset(
  preset: HudPreset = DEFAULT_STATUS_LINE_PRESET,
): string {
  const fields =
    STATUS_LINE_PRESETS[preset] ??
    STATUS_LINE_PRESETS[DEFAULT_STATUS_LINE_PRESET];
  return `status_line = [${fields.map((field) => `"${field}"`).join(", ")}]`;
}

// Marker comment OMX emits immediately above any status_line it owns. New writes
// always include it; the customized-section detector keys on this marker so a
// user-edited status_line that happens to byte-match a preset literal (e.g.
// `["model-with-reasoning", "git-branch"]` matching the `minimal` preset) is
// still recognized as a user customization and preserved.
const OMX_MANAGED_STATUS_LINE_MARKER = "# omx:managed-status-line";

// Pre-marker installs only ever shipped the seven-field `focused` array.
// Treat that exact value as OMX-managed for backward compatibility so
// upgrades/preset switches still strip the legacy line. Any other preset
// literal without the marker is assumed user-written.
const LEGACY_OMX_STATUS_LINE = statusLineForPreset(
  DEFAULT_STATUS_LINE_PRESET,
);

// Set of every status_line literal OMX itself can emit today. Used together
// with the marker comment: if a status_line is preceded by the marker AND
// its value is a known OMX preset, it is OMX-managed. If the marker is
// present but the value is something else, the user edited the value (and
// left the marker untouched) — treat as a user customization and preserve.
const OMX_PRESET_STATUS_LINE_VALUES: ReadonlySet<string> = new Set(
  (Object.keys(STATUS_LINE_PRESETS) as HudPreset[]).map((preset) =>
    statusLineForPreset(preset),
  ),
);
const LEGACY_OMX_TEAM_RUN_TABLE_PATTERN =
  /^\s*\[mcp_servers\.(?:"omx_team_run"|omx_team_run)\]\s*$/m;
const OMX_CONFIG_MARKER = "oh-my-codex (OMX) Configuration";
const OMX_CONFIG_START_MARKER = `# ${OMX_CONFIG_MARKER}`;
const OMX_CONFIG_END_MARKER = "# End oh-my-codex";

const CODEX_MODEL_AVAILABILITY_NUX_TABLE_PATTERN = /^\s*\[tui\.model_availability_nux\]\s*(?:#.*)?$/;
const TOML_TABLE_HEADER_PATTERN = /^\s*\[\[?[^\]]+\]?\]\s*(?:#.*)?$/;

export function stripCodexModelAvailabilityNux(config: string): string {
  const lines = config.split(/\r?\n/);
  const result: string[] = [];
  let removed = false;

  for (let i = 0; i < lines.length;) {
    if (CODEX_MODEL_AVAILABILITY_NUX_TABLE_PATTERN.test(lines[i])) {
      removed = true;
      i += 1;
      while (i < lines.length && !TOML_TABLE_HEADER_PATTERN.test(lines[i])) {
        i += 1;
      }
      continue;
    }

    result.push(lines[i]);
    i += 1;
  }

  return removed ? result.join("\n") : config;
}

export async function cleanCodexModelAvailabilityNuxIfNeeded(
  configPath: string,
): Promise<boolean> {
  const { changed } = await updateCodexConfig(configPath, (current) =>
    current === null ? null : stripCodexModelAvailabilityNux(current),
  );
  return changed;
}

export function hasLegacyOmxTeamRunTable(config: string): boolean {
  return LEGACY_OMX_TEAM_RUN_TABLE_PATTERN.test(config);
}
function stripLegacyOmxTeamRunTable(config: string): string {
  const lines = config.split(/\r?\n/);
  const result: string[] = [];
  for (let i = 0; i < lines.length; ) {
    const line = lines[i];
    if (!LEGACY_OMX_TEAM_RUN_TABLE_PATTERN.test(line)) {
      result.push(line);
      i += 1;
      continue;
    }
    // Retired table found: drop any immediately preceding OMX comment or
    // blank lines (mirrors stripOrphanedOmxSections), then the table header
    // and its body up to the next [table] header.
    while (result.length > 0) {
      const last = result[result.length - 1];
      if (last.trim() === "" || /^#\s*(OMX|oh-my-codex)/i.test(last)) {
        result.pop();
      } else {
        break;
      }
    }
    i += 1;
    // Consume the table body up to the next [table] header, but never past
    // the OMX block footer — the end marker is a comment, not a header, and
    // must survive a last-table removal (issue #3447).
    while (i < lines.length && !/^\s*\[/.test(lines[i])) {
      if (lines[i].trim() === OMX_CONFIG_END_MARKER) break;
      i += 1;
    }
  }
  return result.join("\n");
}

function unwrapTomlString(value: string | undefined): string | undefined {
  if (!value) return undefined;
  if (value.startsWith('"') && value.endsWith('"')) {
    return value.slice(1, -1);
  }
  return undefined;
}

/**
 * Properly parse a TOML-formatted string value to extract its actual string content.
 * Handles basic strings (double-quoted), literal strings (single-quoted), and multiline variants.
 * Uses TOML parser to ensure correct handling of escapes and special characters.
 */
function parseTomlStringValue(tomlValue: string): string | undefined {
  if (!tomlValue) return undefined;
  try {
    // Create a temporary TOML document to parse the value correctly
    // Use a unique key name to avoid collisions
    const parsed = TOML.parse(`key = ${tomlValue}`) as Record<string, unknown>;
    const val = parsed.key;
    return typeof val === "string" ? val : undefined;
  } catch {
    return undefined;
  }
}

export function getRootModelName(config: string): string | undefined {
  return unwrapTomlString(parseRootKeyValues(config).get("model"));
}

const ROOT_TABLE_HEADER_PATTERN = /^\s*\[\[?[^\]]+\]?\]\s*$/;
const ROOT_KEY_ASSIGNMENT_PATTERN = /^\s*([A-Za-z0-9_-]+)\s*=\s*(.*)$/;

type RootLevelEntry = {
  key?: string;
  lines: string[];
};

function parseStandaloneToml(snippet: string): boolean {
  try {
    TOML.parse(snippet);
    return true;
  } catch {
    return false;
  }
}

function splitRootLevelEntries(config: string): {
  entries: RootLevelEntry[];
  remainder: string[];
} {
  const lines = config.split(/\r?\n/);
  const entries: RootLevelEntry[] = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index];
    if (ROOT_TABLE_HEADER_PATTERN.test(line)) break;

    const match = line.match(ROOT_KEY_ASSIGNMENT_PATTERN);
    if (!match) {
      entries.push({ lines: [line] });
      index += 1;
      continue;
    }

    const entryLines = [line];
    while (
      !parseStandaloneToml(entryLines.join("\n")) &&
      index + entryLines.length < lines.length
    ) {
      entryLines.push(lines[index + entryLines.length]);
    }

    entries.push({ key: match[1], lines: entryLines });
    index += entryLines.length;
  }

  return { entries, remainder: lines.slice(index) };
}

function parseRootKeyValues(config: string): Map<string, string> {
  const values = new Map<string, string>();
  const { entries } = splitRootLevelEntries(config);

  for (const entry of entries) {
    if (!entry.key) continue;
    const [firstLine, ...rest] = entry.lines;
    const match = firstLine.match(ROOT_KEY_ASSIGNMENT_PATTERN);
    if (!match) continue;
    const value = [match[2], ...rest].join("\n").trim();
    values.set(entry.key, value);
  }

  return values;
}

function getDefaultNotifyCommand(pkgRoot: string): string[] {
  return ["node", join(pkgRoot, "dist", "scripts", "notify-hook.js")];
}

export function formatTomlStringArray(values: readonly string[]): string {
  return `[${values.map((value) => `"${escapeTomlString(value)}"`).join(", ")}]`;
}

export function getRootTomlArray(config: string, key: string): string[] | null {
  const raw = parseRootKeyValues(config).get(key);
  if (!raw) return null;
  try {
    const parsed = TOML.parse(`${key} = ${raw}`) as Record<string, unknown>;
    const value = parsed[key];
    if (
      !Array.isArray(value) ||
      !value.every((item) => typeof item === "string")
    ) {
      return null;
    }
    return value as string[];
  } catch {
    return null;
  }
}

function resolveNotifyEntrypoint(command: readonly string[]): string | undefined {
  if (!/(?:^|[\\/])node(?:\.exe)?$/i.test(command[0] ?? "")) {
    return command[0];
  }
  return command.slice(1).find((arg) => !arg.startsWith("-"));
}

function getPreviousNotifyWrapperValue(
  command: readonly string[],
): string | undefined {
  for (let index = 0; index < command.length; index += 1) {
    const part = command[index];
    if (part === "--previous-notify") {
      return command[index + 1];
    }
    if (part.startsWith("--previous-notify=")) {
      return part.slice("--previous-notify=".length);
    }
  }
  return undefined;
}

function isOmxDispatcherMetadataCommand(command: readonly string[] | null | undefined): boolean {
  if (!command) return false;
  const entrypoint = resolveNotifyEntrypoint(command);
  if (!entrypoint || !/(?:^|[\\/])notify-dispatcher\.js$/.test(entrypoint)) {
    return false;
  }
  const metadataIndex = command.indexOf("--metadata");
  const metadataPath = metadataIndex >= 0 ? command[metadataIndex + 1] : undefined;
  return typeof metadataPath === "string" && /(?:^|[\\/])(?:\.omx[\\/])?notify-dispatch\.json$/.test(metadataPath);
}

function isOmxManagedPayloadText(value: string): boolean {
  const containsManagedPackageNotify =
    /(?:^|[\\/])notify-(?:hook|dispatcher)\.js(?:\s|$|["'])/.test(
      value,
    ) && /(?:^|[\\/])oh-my-codex(?:[\\/]|$)/.test(value);
  const containsDispatcherMetadataNotify =
    /(?:^|[\\/])notify-dispatcher\.js(?:\s|$|["'])/.test(value) &&
    /--metadata(?:\s|=)/.test(value) &&
    /(?:^|[\\/])(?:\.omx[\\/])?notify-dispatch\.json(?:\s|$|["'])/.test(value);
  return containsManagedPackageNotify || containsDispatcherMetadataNotify;
}

function parseJsonString(value: string): unknown | undefined {
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  const first = trimmed[0];
  if (first !== "[" && first !== "{" && first !== '"') return undefined;
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return undefined;
  }
}

function containsOmxManagedNotifyPayload(
  value: unknown,
  pkgRoot: string | undefined,
  depth = 0,
): boolean {
  if (depth > 8 || value == null) return false;
  if (typeof value === "string") {
    const parsed = parseJsonString(value);
    if (parsed !== undefined && parsed !== value) {
      return containsOmxManagedNotifyPayload(parsed, pkgRoot, depth + 1);
    }
    return isOmxManagedPayloadText(value);
  }
  if (Array.isArray(value)) {
    if (value.every((item) => typeof item === "string")) {
      const nestedCommand = value as string[];
      return (
        isOmxManagedNotifyCommand(nestedCommand, pkgRoot) ||
        isOmxDispatcherMetadataCommand(nestedCommand) ||
        isOmxManagedPreviousNotifyWrapper(nestedCommand, pkgRoot)
      );
    }
    return value.some((item) =>
      containsOmxManagedNotifyPayload(item, pkgRoot, depth + 1),
    );
  }
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    return [
      record.previousNotify,
      record.previous_notify,
      record.notify,
      record.command,
      record.argv,
      record.args,
    ].some((item) => containsOmxManagedNotifyPayload(item, pkgRoot, depth + 1));
  }
  return false;
}

function isOmxManagedPreviousNotifyWrapper(
  command: readonly string[] | null | undefined,
  pkgRoot?: string,
): boolean {
  if (!command) return false;
  if (!command.some((part) => part === "turn-ended")) return false;
  const previousNotify = getPreviousNotifyWrapperValue(command);
  if (!previousNotify) return false;

  return containsOmxManagedNotifyPayload(previousNotify, pkgRoot);
}

export function isOmxManagedNotifyCommand(
  command: readonly string[] | null | undefined,
  pkgRoot?: string,
): boolean {
  if (!command) return false;
  if (isOmxDispatcherMetadataCommand(command)) return true;
  const entrypoint = resolveNotifyEntrypoint(command);
  if (!entrypoint) return false;
  if (!/(?:^|[\\/])notify-(?:hook|dispatcher)\.js$/.test(entrypoint)) {
    return false;
  }
  const managedScripts = pkgRoot
    ? new Set([
        resolve(pkgRoot, "dist", "scripts", "notify-hook.js"),
        resolve(pkgRoot, "dist", "scripts", "notify-dispatcher.js"),
      ])
    : new Set<string>();
  if (pkgRoot && managedScripts.has(resolve(entrypoint))) return true;
  return /(?:^|[\\/])oh-my-codex(?:[\\/]|$)/.test(entrypoint);
}

export function sanitizePreviousNotifyCommand(
  command: readonly string[] | null | undefined,
  pkgRoot?: string,
): string[] | null {
  if (!command || command.length === 0) return null;
  if (isOmxManagedNotifyCommand(command, pkgRoot)) return null;
  if (isOmxManagedPreviousNotifyWrapper(command, pkgRoot)) return null;
  return [...command];
}

function getOmxTopLevelLines(
  pkgRoot: string,
  existingConfig = "",
  modelOverride?: string,
  notifyCommand: string[] | false = getDefaultNotifyCommand(pkgRoot),
  preservedReasoningEffort?: string,
  preservedDeveloperInstructions?: string,
): string[] {
  const rootValues = parseRootKeyValues(existingConfig);

  const reasoningEffortLine =
    preservedReasoningEffort !== undefined
      ? `model_reasoning_effort = ${preservedReasoningEffort}`
      : 'model_reasoning_effort = "medium"';

  // Preserve custom developer_instructions if provided, otherwise use OMX default
  const developerInstructionsValue =
    preservedDeveloperInstructions !== undefined
      ? preservedDeveloperInstructions
      : `"${escapeTomlString(OMX_DEVELOPER_INSTRUCTIONS)}"`;

  const lines = [
    "# oh-my-codex top-level settings (must be before any [table])",
    ...(notifyCommand === false
      ? []
      : [`notify = ${formatTomlStringArray(notifyCommand)}`]),
    reasoningEffortLine,
    `developer_instructions = ${developerInstructionsValue}`,
  ];

  const existingModel = rootValues.get("model");
  const selectedModel =
    modelOverride ?? unwrapTomlString(existingModel) ?? DEFAULT_SETUP_MODEL;

  if (modelOverride || !existingModel) {
    lines.push(`model = "${selectedModel}"`);
  }

  return lines;
}

type SeededBehavioralDefaultsState =
  | "absent"
  | "exact-pair"
  | "exact-context-singleton"
  | "exact-auto-singleton"
  | "bounded-nonremovable"
  | "malformed-or-ambiguous";

type SourceSpan = Readonly<{ start: number; end: number }>;
type SourceLine = Readonly<{ content: string; start: number; end: number }>;

interface SeededBehavioralDefaultsAnalysis {
  state: SeededBehavioralDefaultsState;
  spans: readonly SourceSpan[];
}

function sourceLines(config: string): SourceLine[] {
  const lines: SourceLine[] = [];
  let start = 0;
  for (let index = 0; index < config.length; index += 1) {
    if (config[index] !== "\n") continue;
    lines.push({
      content: config.slice(start, index - (index > start && config[index - 1] === "\r" ? 1 : 0)),
      start,
      end: index + 1,
    });
    start = index + 1;
  }
  if (start < config.length) lines.push({ content: config.slice(start), start, end: config.length });
  return lines;
}

function analyzeOmxSeededBehavioralDefaults(config: string): SeededBehavioralDefaultsAnalysis {
  const lines = sourceLines(config);
  const firstTable = lines.findIndex((line) => TOML_TABLE_HEADER_PATTERN.test(line.content));
  const boundary = firstTable < 0 ? lines.length : firstTable;
  const starts = lines.map((line, index) => ({ line, index }))
    .filter(({ line }) => line.content === OMX_SEEDED_BEHAVIORAL_DEFAULTS_START_MARKER);
  const ends = lines.map((line, index) => ({ line, index }))
    .filter(({ line }) => line.content === OMX_SEEDED_BEHAVIORAL_DEFAULTS_END_MARKER);
  if (starts.length === 0 && ends.length === 0) return { state: "absent", spans: [] };
  if (starts.length !== 1 || ends.length !== 1 || starts[0].index >= ends[0].index) {
    return { state: "malformed-or-ambiguous", spans: [] };
  }

  const rootText = lines.slice(0, boundary).map((line) => line.content).join("\n");
  let entryStart = 0;
  const rootEntries = splitRootLevelEntries(rootText).entries.map((entry) => {
    const indexed = { entry, start: entryStart, end: entryStart + entry.lines.length };
    entryStart = indexed.end;
    return indexed;
  });
  const isStandaloneRootMarker = (index: number): boolean =>
    index < boundary && rootEntries.some(({ entry, start, end }) =>
      !entry.key && start === index && end === index + 1,
    );

  const start = starts[0];
  const end = ends[0];
  if (!isStandaloneRootMarker(start.index) || !isStandaloneRootMarker(end.index)) {
    return { state: "malformed-or-ambiguous", spans: [] };
  }

  const block = lines.slice(start.index, end.index + 1);
  const exact = (body: readonly string[]): boolean =>
    block.length === body.length + 2 &&
    block[0].content === OMX_SEEDED_BEHAVIORAL_DEFAULTS_START_MARKER &&
    block.at(-1)?.content === OMX_SEEDED_BEHAVIORAL_DEFAULTS_END_MARKER &&
    body.every((line, index) => block[index + 1].content === line);
  const blockSpan = [{ start: start.line.start, end: end.line.end }];
  const markerSpans = [
    { start: start.line.start, end: start.line.end },
    { start: end.line.start, end: end.line.end },
  ];
  if (exact([
    `model_context_window = ${LEGACY_SEEDED_MODEL_CONTEXT_WINDOW}`,
    `model_auto_compact_token_limit = ${LEGACY_SEEDED_MODEL_AUTO_COMPACT_TOKEN_LIMIT}`,
  ])) {
    const hasOutsideDuplicate = rootEntries.some(({ entry, start: entryStart, end: entryEnd }) =>
      (entryEnd <= start.index || entryStart > end.index) &&
      (entry.key === "model_context_window" || entry.key === "model_auto_compact_token_limit"),
    );
    return hasOutsideDuplicate
      ? { state: "malformed-or-ambiguous", spans: [] }
      : { state: "exact-pair", spans: blockSpan };
  }
  type SingletonState =
    | "exact"
    | "bounded-nonremovable"
    | "malformed-or-ambiguous";

  const singletonState = (singletonKey: string, siblingKey: string): SingletonState => {
    let singletonDuplicates = 0;
    let siblingCount = 0;
    let invalidSibling = false;
    for (const { entry, start: entryStart, end: entryEnd } of rootEntries) {
      const outside = entryEnd <= start.index || entryStart > end.index;
      if (outside && entry.key === singletonKey) singletonDuplicates += 1;
      if (outside && entry.key === siblingKey) {
        siblingCount += 1;
        invalidSibling ||= !parseStandaloneToml(entry.lines.join("\n"));
      }
    }
    if (singletonDuplicates > 0 || siblingCount > 1 || invalidSibling) return "malformed-or-ambiguous";
    return siblingCount === 1 ? "exact" : "bounded-nonremovable";
  };
  if (exact([`model_context_window = ${LEGACY_SEEDED_MODEL_CONTEXT_WINDOW}`])) {
    const state = singletonState("model_context_window", "model_auto_compact_token_limit");
    return state === "exact"
      ? { state: "exact-context-singleton", spans: blockSpan }
      : state === "bounded-nonremovable"
        ? { state, spans: markerSpans }
        : { state, spans: [] };
  }
  if (exact([`model_auto_compact_token_limit = ${LEGACY_SEEDED_MODEL_AUTO_COMPACT_TOKEN_LIMIT}`])) {
    const state = singletonState("model_auto_compact_token_limit", "model_context_window");
    return state === "exact"
      ? { state: "exact-auto-singleton", spans: blockSpan }
      : state === "bounded-nonremovable"
        ? { state, spans: markerSpans }
        : { state, spans: [] };
  }
  return { state: "bounded-nonremovable", spans: markerSpans };
}

export function hasExactOmxSeededBehavioralDefaultsPair(config: string): boolean {
  return analyzeOmxSeededBehavioralDefaults(config).state === "exact-pair";
}

export function stripOmxSeededBehavioralDefaults(config: string): string {
  return [...analyzeOmxSeededBehavioralDefaults(config).spans]
    .sort((left, right) => right.start - left.start)
    .reduce((result, span) => result.slice(0, span.start) + result.slice(span.end), config);
}

function stripRootLevelKeys(config: string, keys: readonly string[]): string {
  const { entries, remainder } = splitRootLevelEntries(config);

  const filteredEntries = entries.filter((entry) => {
    if (
      keys.some((key) =>
        OMX_TOP_LEVEL_KEYS.includes(key as (typeof OMX_TOP_LEVEL_KEYS)[number]),
      ) &&
      entry.lines.length === 1 &&
      entry.lines[0].trim() ===
        "# oh-my-codex top-level settings (must be before any [table])"
    ) {
      return false;
    }

    return !entry.key || !keys.includes(entry.key);
  });

  const result = [
    ...filteredEntries.flatMap((entry) => entry.lines),
    ...remainder,
  ];

  if (result.length === 0) {
    return "";
  }

  return result.join("\n");
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function stripOrphanedManagedNotify(config: string, pkgRoot: string): string {
  const rootNotify = getRootTomlArray(config, "notify");
  if (
    rootNotify &&
    !isOmxManagedNotifyCommand(rootNotify, pkgRoot)
  ) {
    return config;
  }
  const managedHookPath = escapeRegExp(resolve(pkgRoot, "dist", "scripts", "notify-hook.js"));
  return config
    .replace(
      new RegExp(`^\\s*notify\\s*=\\s*\\["node",\\s*"${managedHookPath}"\\]\\s*$(\\n)?`, "gm"),
      "",
    )
    .replace(
      /^\s*notify\s*=\s*\["node",\s*".*notify-hook\.js"\]\s*$(\n)?/gm,
      "",
    )
    .replace(
      /\n?\s*"node",\s*\n\s*".*notify-hook\.js",\s*\n\s*\]\s*(?=\n|$)/g,
      "",
    );
}

/**
 * Remove any existing OMX-owned top-level keys so we can re-insert them
 * cleanly. Also removes the comment line that precedes them.
 */
export function stripOmxTopLevelKeys(config: string): string {
  return stripRootLevelKeys(config, OMX_TOP_LEVEL_KEYS);
}

// ---------------------------------------------------------------------------
// [features] upsert
// ---------------------------------------------------------------------------

function isFeatureFlagLine(line: string, featureFlag: string): boolean {
  return new RegExp(`^\\s*${featureFlag}\\s*=`).test(line);
}

function isAnyCodexHookFeatureFlagLine(line: string): boolean {
  return CODEX_HOOK_FEATURE_FLAGS.some((flag) => isFeatureFlagLine(line, flag));
}

function isAnyPluginModeHookFeatureFlagLine(line: string): boolean {
  return isAnyCodexHookFeatureFlagLine(line)
    || isFeatureFlagLine(line, CODEX_PLUGIN_SCOPED_HOOKS_FEATURE_FLAG);
}

function upsertFeatureFlagLineInSection(
  lines: string[],
  featuresStart: number,
  sectionEnd: number,
  featureFlag: string,
  aliases: (line: string) => boolean,
): { sectionEnd: number; featureFlagIndex: number } {
  let featureFlagIdx = -1;
  let fallbackAliasIdx = -1;

  for (let i = featuresStart + 1; i < sectionEnd; i++) {
    if (isFeatureFlagLine(lines[i], featureFlag)) {
      featureFlagIdx = i;
    } else if (aliases(lines[i]) && fallbackAliasIdx < 0) {
      fallbackAliasIdx = i;
    }
  }

  if (featureFlagIdx < 0 && fallbackAliasIdx >= 0) {
    featureFlagIdx = fallbackAliasIdx;
  }

  if (featureFlagIdx >= 0) {
    lines[featureFlagIdx] = `${featureFlag} = true`;
  } else {
    lines.splice(sectionEnd, 0, `${featureFlag} = true`);
    featureFlagIdx = sectionEnd;
    sectionEnd += 1;
  }

  for (let i = sectionEnd - 1; i > featuresStart; i--) {
    if (i !== featureFlagIdx && aliases(lines[i])) {
      lines.splice(i, 1);
      sectionEnd -= 1;
      if (featureFlagIdx > i) featureFlagIdx -= 1;
    }
  }

  return { sectionEnd, featureFlagIndex: featureFlagIdx };
}

function upsertCodexHookFeatureFlagInSection(
  lines: string[],
  featuresStart: number,
  sectionEnd: number,
  codexHookFeatureFlag: CodexHookFeatureFlag,
): { sectionEnd: number; featureFlagIndex: number } {
  const featureFlag = normalizeCodexHookFeatureFlag(codexHookFeatureFlag);
  return upsertFeatureFlagLineInSection(
    lines,
    featuresStart,
    sectionEnd,
    featureFlag,
    isAnyCodexHookFeatureFlagLine,
  );
}

function upsertPluginScopedHookFeatureFlagInSection(
  lines: string[],
  featuresStart: number,
  sectionEnd: number,
  featureFlag: CodexPluginHookFeatureFlag,
): { sectionEnd: number; featureFlagIndex: number } {
  return upsertFeatureFlagLineInSection(
    lines,
    featuresStart,
    sectionEnd,
    featureFlag,
    isAnyPluginModeHookFeatureFlagLine,
  );
}

function upsertFeatureFlags(
  config: string,
  codexHookFeatureFlag: CodexHookFeatureFlag = DEFAULT_CODEX_HOOK_FEATURE_FLAG,
): string {
  const lines = config.split(/\r?\n/);
  const featuresStart = lines.findIndex((line) =>
    /^\s*\[features\]\s*$/.test(line),
  );
  const hookFeatureFlagLine = formatCodexHookFeatureFlagLine(
    codexHookFeatureFlag,
  );

  if (featuresStart < 0) {
    const base = config.trimEnd();
    const featureBlock = [
      "[features]",
      hookFeatureFlagLine,
      "goals = true",
      "",
    ].join("\n");
    if (base.length === 0) {
      return featureBlock;
    }
    return `${base}\n${featureBlock}`;
  }

  let sectionEnd = lines.length;
  for (let i = featuresStart + 1; i < lines.length; i++) {
    if (/^\s*\[\[?[^\]]+\]?\]\s*$/.test(lines[i])) {
      sectionEnd = i;
      break;
    }
  }

  // Remove deprecated collab, singular goal flags, and obsolete child_agents_md (Codex 0.159.2+).
  for (let i = sectionEnd - 1; i > featuresStart; i--) {
    if (/^\s*(?:collab|goal|child_agents_md)\s*=/.test(lines[i])) {
      lines.splice(i, 1);
      sectionEnd -= 1;
    }
  }

  ({ sectionEnd } = upsertCodexHookFeatureFlagInSection(
    lines,
    featuresStart,
    sectionEnd,
    codexHookFeatureFlag,
  ));

  let goalsIdx = -1;
  for (let i = featuresStart + 1; i < sectionEnd; i++) {
    if (/^\s*goals\s*=/.test(lines[i])) {
      goalsIdx = i;
    }
  }
  if (goalsIdx >= 0) {
    lines[goalsIdx] = "goals = true";
  } else {
    lines.splice(sectionEnd, 0, "goals = true");
  }

  return lines.join("\n");
}

const OMX_HOOK_TRUST_START_MARKER = "# OMX-owned Codex hook trust state";
const OMX_HOOK_TRUST_END_MARKER = "# End OMX-owned Codex hook trust state";
const OMX_PROJECT_TRUST_START_MARKER =
  "# OMX-synced Codex project trust state (from runtime CODEX_HOME)";
const OMX_PROJECT_TRUST_END_MARKER =
  "# End OMX-synced Codex project trust state";

function isPlainTomlRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;
}

function safeParseToml(content: string): Record<string, unknown> | undefined {
  try {
    const parsed = TOML.parse(content);
    return isPlainTomlRecord(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

function projectHookTrustState(config: string): Record<string, unknown> | undefined {
  const hooks = safeParseToml(config)?.hooks;
  const state = isPlainTomlRecord(hooks) ? hooks.state : undefined;
  return isPlainTomlRecord(state) ? state : undefined;
}


function projectTrustSemanticView(config: string): { source: string; prefix: string } | undefined {
  const hasLeadingBom = config.startsWith("\uFEFF");
  const source = hasLeadingBom ? config.slice(1) : config;
  if (source.includes("\uFEFF")) return undefined;
  return { source, prefix: hasLeadingBom ? "\uFEFF" : "" };
}

interface ProjectTrustMarkerRange extends SourceSpan {
  payloadStart: number;
  payloadEnd: number;
}

function projectTrustMarkerRange(config: string): ProjectTrustMarkerRange | undefined {
  const lexical = analyzeTomlSource(config);
  if (!lexical.isUnambiguous) return undefined;
  const lines = sourceLines(config);
  const starts = lines.filter((line, index) =>
    lexical.lineStartsOutsideMultiline[index] && line.content.trim() === OMX_PROJECT_TRUST_START_MARKER
  );
  const ends = lines.filter((line, index) =>
    lexical.lineStartsOutsideMultiline[index] && line.content.trim() === OMX_PROJECT_TRUST_END_MARKER
  );
  if (starts.length === 0 && ends.length === 0) return { start: config.length, end: config.length, payloadStart: config.length, payloadEnd: config.length };
  if (starts.length !== 1 || ends.length !== 1 || starts[0]!.start >= ends[0]!.start) return undefined;
  const start = starts[0]!;
  const end = ends[0]!;
  return { start: start.start, end: end.end, payloadStart: start.end, payloadEnd: end.start };
}

function hasInlineProjectTrustMarkerComment(config: string): boolean {
  const lexical = analyzeTomlSource(config);
  return sourceLines(config).some((line, index) => {
    if (!lexical.lineStartsOutsideMultiline[index]) return false;
    const trimmed = line.content.trim();
    return (trimmed.startsWith(OMX_PROJECT_TRUST_START_MARKER) && trimmed !== OMX_PROJECT_TRUST_START_MARKER) ||
      (trimmed.startsWith(OMX_PROJECT_TRUST_END_MARKER) && trimmed !== OMX_PROJECT_TRUST_END_MARKER);
  });
}

function projectTrustHeaderPath(line: string): string[] | undefined {
  if (/^\s*\[\[/.test(line)) return undefined;
  const header = parseTomlSourceTableHeader(line);
  if (!header?.parsed) return undefined;
  const path: string[] = [];
  let cursor: unknown = header.parsed;
  while (isPlainTomlRecord(cursor)) {
    const keys = Object.keys(cursor);
    if (keys.length === 0) return path;
    if (keys.length !== 1) return undefined;
    const key = keys[0]!;
    path.push(key);
    cursor = cursor[key];
  }
  return path;
}

function dominantProjectTrustEol(source: string): string {
  const crlfCount = (source.match(/\r\n/g) ?? []).length;
  const lfCount = (source.match(/(?<!\r)\n/g) ?? []).length;
  return crlfCount > lfCount ? "\r\n" : "\n";
}

function projectTrustPayloadIsSemanticallyEmpty(payload: string): boolean {
  const parsed = safeParseToml(payload);
  return parsed !== undefined && Object.keys(parsed).length === 0;
}

interface ProjectTrustPayloadHeader extends ProjectTrustHeader {
  kind: "project" | "hook";
}

function projectTrustValueAtPath(
  source: Record<string, unknown>,
  path: readonly string[],
): unknown {
  let value: unknown = source;
  for (const key of path) {
    if (!isPlainTomlRecord(value)) return undefined;
    value = value[key];
  }
  return value;
}

/**
 * Marker contents are an ownership boundary, not general TOML. Reject every
 * source form that OMX did not emit rather than rebuilding it and losing data.
 */
function inventoryProjectTrustPayload(
  payload: string,
  projectHooksPath: string,
): { parsed: Record<string, unknown>; headers: ProjectTrustPayloadHeader[] } | undefined {
  const parsed = safeParseToml(payload);
  const lexical = analyzeTomlSource(payload);
  const headers = projectTrustHeaders(payload, { start: 0, end: payload.length });
  if (!parsed || !lexical.isUnambiguous || !headers) return undefined;
  if (Object.keys(parsed).some((key) => key !== "projects" && key !== "hooks")) return undefined;

  const lines = sourceLines(payload);
  const headerStarts = new Set(headers.map((header) => header.start));
  for (const [index, line] of lines.entries()) {
    if (!lexical.lineStartsOutsideMultiline[index]) return undefined;
    const isHeader = headerStarts.has(line.start);
    const isBlankOrComment = line.content.trim() === "" || /^\s*#/.test(line.content);
    if (isHeader || isBlankOrComment) {
      if (isHeader && lexical.lineHasTomlComment[index]) return undefined;
      continue;
    }
    if (lexical.lineHasTomlComment[index]) return undefined;
    const priorHeader = headers.some((header) => header.start < line.start);
    if (!priorHeader) return undefined;
  }

  const managedHeaders: ProjectTrustPayloadHeader[] = [];
  for (const header of headers) {
    if (header.path[0] === "projects" && header.path.length >= 2) {
      if (!isPlainTomlRecord(projectTrustValueAtPath(parsed, header.path))) return undefined;
      managedHeaders.push({ ...header, kind: "project" });
      continue;
    }
    if (
      header.path[0] === "hooks" &&
      header.path[1] === "state" &&
      header.path.length === 3 &&
      header.path[2]!.startsWith(`${projectHooksPath}:`)
    ) {
      const value = projectTrustValueAtPath(parsed, header.path);
      if (!isPlainTomlRecord(value) || typeof value.trusted_hash !== "string" || value.trusted_hash.length === 0 || Object.keys(value).some((key) => key !== "trusted_hash")) return undefined;
      managedHeaders.push({ ...header, kind: "hook" });
      continue;
    }
    return undefined;
  }
  if (!projectTrustPayloadProjectFamiliesAreValid(managedHeaders)) return undefined;
  if (!projectTrustPayloadNestedStructuresAreExplicit(parsed, managedHeaders)) return undefined;
  return { parsed, headers: managedHeaders };
}

function projectTrustSourceNestedStructuresAreExplicit(
  parsed: Record<string, unknown>,
  headers: readonly ProjectTrustHeader[],
): boolean {
  const projects = parsed.projects;
  if (projects === undefined) return true;
  if (!isPlainTomlRecord(projects)) return false;

  const hasHeader = (path: readonly string[]): boolean =>
    headers.some((header) => projectTrustEqual(header.path, path));
  const visit = (value: Record<string, unknown>, path: readonly string[]): boolean => {
    for (const [key, child] of Object.entries(value)) {
      if (!isPlainTomlRecord(child)) continue;
      const childPath = [...path, key];
      if (!hasHeader(childPath) || !visit(child, childPath)) return false;
    }
    return true;
  };

  return Object.entries(projects).every(([key, value]) =>
    isPlainTomlRecord(value) && hasHeader(["projects", key]) && visit(value, ["projects", key])
  );
}

function projectTrustPayloadNestedStructuresAreExplicit(
  parsed: Record<string, unknown>,
  headers: readonly ProjectTrustPayloadHeader[],
): boolean {
  const hasHeader = (path: readonly string[]): boolean =>
    headers.some((header) => header.kind === "project" && projectTrustEqual(header.path, path));
  const visit = (value: Record<string, unknown>, path: readonly string[]): boolean => {
    for (const [key, child] of Object.entries(value)) {
      if (!isPlainTomlRecord(child)) continue;
      const childPath = [...path, key];
      if (!hasHeader(childPath) || !visit(child, childPath)) return false;
    }
    return true;
  };

  return headers
    .filter((header) => header.kind === "project" && header.path.length === 2)
    .every((header) => {
      const value = projectTrustValueAtPath(parsed, header.path);
      return isPlainTomlRecord(value) && visit(value, header.path);
    });
}

interface ProjectTrustPayloadTableSpan {
  source: string;
  gap: string;
}

function projectTrustPayloadTableSpan(source: string): ProjectTrustPayloadTableSpan {
  const lines = sourceLines(source);
  const lastBodyLine = lines
    .slice(1)
    .reverse()
    .find((line) => line.content.trim() !== "" && !/^\s*#/.test(line.content));
  if (!lastBodyLine) return { source, gap: "" };
  const bodyEnd = lastBodyLine.end;
  return { source: source.slice(0, bodyEnd), gap: source.slice(bodyEnd) };
}

function projectTrustPayloadTableBodyHasCommentsOrBlanks(source: string): boolean {
  return sourceLines(source).some(
    (line) => line.content.trim() === "" || /^\s*#/.test(line.content),
  );
}
function reconcileProjectTrustPayload(
  payload: string,
  payloadInventory: { parsed: Record<string, unknown>; headers: ProjectTrustPayloadHeader[] },
  externalProjects: Record<string, unknown>,
  runtimeProjects: Record<string, unknown>,
  runtimeHooksState: Record<string, unknown>,
  externalHookTrustState: Record<string, unknown>,
  projectHooksPath: string,
  eol: string,
  preserveUnchanged: boolean,
): string | undefined {
  const { headers } = payloadInventory;
  const payloadProjectKeys = new Set(headers.filter((header) => header.kind === "project").map((header) => header.path[1]!));
  const replacementByHeader = new Map<number, string | undefined>();

  for (const key of payloadProjectKeys) {
    const projectHeaders = headers.filter((header) => header.kind === "project" && header.path[1] === key);
    const parent = projectHeaders.find((header) => header.path.length === 2);
    const payloadValue = projectTrustValueAtPath(payloadInventory.parsed, ["projects", key]);
    const externalValue = externalProjects[key];
    const runtimeValue = runtimeProjects[key];
    if (externalValue !== undefined) {
      if (!projectTrustEqual(payloadValue, externalValue) || (runtimeValue !== undefined && !projectTrustEqual(runtimeValue, externalValue))) return undefined;
      for (const header of projectHeaders) replacementByHeader.set(header.start, undefined);
      continue;
    }
    if (preserveUnchanged && projectTrustEqual(payloadValue, runtimeValue)) continue;
    if (runtimeValue === undefined) {
      for (const header of projectHeaders) replacementByHeader.set(header.start, undefined);
      continue;
    }
    if (!parent || projectHeaders.length !== 1 || !isPlainTomlRecord(runtimeValue)) return undefined;
    const rendered = renderProjectTrust(key, runtimeValue);
    if (!rendered) return undefined;
    replacementByHeader.set(parent.start, rendered.replaceAll("\n", eol));
  }

  for (const header of headers.filter((candidate) => candidate.kind === "hook")) {
    const key = header.path[2]!;
    const payloadValue = projectTrustValueAtPath(payloadInventory.parsed, header.path);
    const runtimeValue = runtimeHooksState[key];
    const externalValue = externalHookTrustState[key];
    if (externalValue !== undefined) {
      if (!projectTrustEqual(payloadValue, externalValue)) return undefined;
      replacementByHeader.set(header.start, undefined);
      continue;
    }
    if (preserveUnchanged && projectTrustEqual(payloadValue, runtimeValue)) continue;

    if (!isPlainTomlRecord(runtimeValue) || typeof runtimeValue.trusted_hash !== "string" || runtimeValue.trusted_hash.length === 0) {
      replacementByHeader.set(header.start, undefined);
      continue;
    }
    replacementByHeader.set(header.start, `[hooks.state."${escapeTomlBasicString(key)}"]${eol}trusted_hash = "${escapeTomlBasicString(runtimeValue.trusted_hash)}"`);
  }

  const leadingGap = payload.slice(0, headers[0]?.start ?? payload.length);
  const parts: string[] = headers.length === 0 ? [] : [leadingGap];
  let trailingGap = headers.length === 0 ? leadingGap : "";
  const appendPart = (part: string): void => {
    if (!part) return;
    const previous = parts.at(-1);
    if (previous && !/(?:\r\n|\n)$/.test(previous) && !/^(?:\r\n|\n)/.test(part)) parts.push(eol);
    parts.push(part);
  };
  for (const [index, header] of headers.entries()) {
    const next = headers[index + 1];
    const segmentEnd = next?.start ?? payload.length;
    const span = projectTrustPayloadTableSpan(payload.slice(header.start, segmentEnd));
    const replacement = replacementByHeader.has(header.start) ? replacementByHeader.get(header.start) : span.source;
    const tableBody = span.source.slice(header.end - header.start);
    if (
      replacement !== undefined &&
      replacement !== span.source &&
      projectTrustPayloadTableBodyHasCommentsOrBlanks(tableBody)
    ) {
      return undefined;
    }
    if (!next) {
      trailingGap = span.gap;
      if (replacement !== undefined) appendPart(replacement);
      continue;
    }
    if (replacement !== undefined) appendPart(replacement);
    if (span.gap) appendPart(span.gap);
  }
  const additions: string[] = [];
  for (const [key, value] of Object.entries(runtimeProjects).sort(([left], [right]) => left.localeCompare(right))) {
    if (externalProjects[key] !== undefined || payloadProjectKeys.has(key)) continue;
    if (!isPlainTomlRecord(value)) return undefined;
    const rendered = renderProjectTrust(key, value);
    if (!rendered) return undefined;
    additions.push(`${rendered.replaceAll("\n", eol)}${eol}`);
  }
  for (const [key, value] of Object.entries(runtimeHooksState).sort(([left], [right]) => left.localeCompare(right))) {
    if (!key.startsWith(`${projectHooksPath}:`) || externalHookTrustState[key] !== undefined || headers.some((header) => header.kind === "hook" && header.path[2] === key)) continue;

    if (!isPlainTomlRecord(value) || typeof value.trusted_hash !== "string" || value.trusted_hash.length === 0) continue;
    additions.push(`[hooks.state."${escapeTomlBasicString(key)}"]${eol}trusted_hash = "${escapeTomlBasicString(value.trusted_hash)}"${eol}`);
  }
  let reconciled = parts.join("");
  if (additions.length > 0 && reconciled && !/(?:\r\n|\n)$/.test(reconciled)) reconciled += eol;
  reconciled += additions.join("");
  if (trailingGap && reconciled && !/(?:\r\n|\n)$/.test(reconciled) && !/^(?:\r\n|\n)/.test(trailingGap)) reconciled += eol;
  reconciled += trailingGap;
  reconciled = reconciled.replace(/(?:\r\n|\n)$/, "");
  return Object.keys(safeParseToml(reconciled) ?? {}).length === 0 ? "" : reconciled;
}

interface ProjectTrustHeader extends SourceSpan {
  path: string[];
}

function projectTrustHeaders(config: string, region: SourceSpan): ProjectTrustHeader[] | undefined {
  const lexical = analyzeTomlSource(config);
  if (!lexical.isUnambiguous) return undefined;
  const lines = sourceLines(config);
  const headers: ProjectTrustHeader[] = [];
  for (const [index, line] of lines.entries()) {
    if (line.start < region.start || line.start >= region.end || !lexical.lineStartsOutsideMultiline[index]) continue;
    if (!/^\s*\[/.test(line.content)) continue;
    const path = projectTrustHeaderPath(line.content);
    if (!path) {
      if (/^\s*\[\[?\s*(?:projects|"projects"|'projects')/.test(line.content)) return undefined;
      continue;
    }
    headers.push({ start: line.start, end: line.end, path });
  }
  return headers;
}

interface ProjectTrustSourceInventory {
  projects: Record<string, unknown>;
  headers: ProjectTrustHeader[];
}

function inventoryProjectTrustSource(config: string): ProjectTrustSourceInventory | undefined {
  const parsed = safeParseToml(config);
  if (!parsed) return undefined;
  const projects = parsed.projects;
  if (projects !== undefined && !isPlainTomlRecord(projects)) return undefined;
  const headers = projectTrustHeaders(config, { start: 0, end: config.length });
  if (!headers) return undefined;
  const projectHeaders = headers.filter((header) => header.path[0] === "projects");
  if (projectHeaders.some((header) => header.path.length < 2)) return undefined;
  for (const key of Object.keys(projects ?? {})) {
    if (projectHeaders.filter((header) => header.path.length === 2 && header.path[1] === key).length !== 1) {
      return undefined;
    }
  }
  if (!projectTrustSourceNestedStructuresAreExplicit(parsed, projectHeaders)) return undefined;
  return { projects: projects ?? {}, headers };
}

function projectTrustCandidateIsSafe(
  candidate: string,
  external: string,
  runtimeProjects: Record<string, unknown>,
): boolean {
  const marker = projectTrustMarkerRange(candidate);
  const inventory = inventoryProjectTrustSource(candidate);
  const externalInventory = inventoryProjectTrustSource(external);
  if (!inventory || !externalInventory) return false;
  const hasMarker = marker !== undefined && marker.start !== marker.end;
  const hasEquivalentExternalBytes = (actual: string): boolean => {
    if (actual === external) return true;
    return splitProjectTrustTrailingEols(actual).body === splitProjectTrustTrailingEols(external).body;
  };
  if (hasMarker) {
    const candidateExternal = `${candidate.slice(0, marker.start)}${candidate.slice(marker.end)}`;
    if (!hasEquivalentExternalBytes(candidateExternal) && !(candidate.startsWith(external) && candidate.slice(marker.end).length === 0 && /^(?:\r\n|\n)+$/.test(candidate.slice(external.length, marker.start)))) return false;
  } else if (!hasEquivalentExternalBytes(candidate)) {
    return false;
  }
  const expectedProjects = { ...externalInventory.projects, ...runtimeProjects };
  if (!projectTrustEqual(inventory.projects, expectedProjects)) return false;
  for (const [key, value] of Object.entries(expectedProjects)) {
    if (!projectTrustEqual(inventory.projects[key], value)) return false;
    if (inventory.headers.filter((header) => header.path[0] === "projects" && header.path.length === 2 && header.path[1] === key).length !== 1) return false;
  }
  return true;
}

function projectTrustPayloadProjectFamiliesAreValid(
  headers: readonly ProjectTrustPayloadHeader[],
): boolean {
  const projectKeys = new Set(
    headers.filter((header) => header.kind === "project").map((header) => header.path[1]!),
  );
  for (const key of projectKeys) {
    const family = headers.filter((header) => header.kind === "project" && header.path[1] === key);
    const parents = family.filter((header) => header.path.length === 2);
    if (parents.length !== 1 || !projectTrustFamilyIsContiguous(headers, parents[0]!)) return false;
  }
  return true;
}
function projectTrustFamilyIsContiguous(headers: readonly ProjectTrustHeader[], parent: ProjectTrustHeader): boolean {
  const first = headers.indexOf(parent);
  let ended = false;
  for (let index = first + 1; index < headers.length; index += 1) {
    const path = headers[index]!.path;
    const belongsToFamily = path[0] === "projects" && path[1] === parent.path[1];
    if (!belongsToFamily) {
      ended = true;
      continue;
    }
    if (ended || path.length < 3) return false;
  }
  return true;
}

function projectTrustEqual(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (left instanceof Date || right instanceof Date) {
    return left instanceof Date && right instanceof Date && left.constructor === right.constructor && String(left) === String(right);
  }
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) && Array.isArray(right) && left.length === right.length && left.every((value, index) => projectTrustEqual(value, right[index]));
  }
  if (!isPlainTomlRecord(left) || !isPlainTomlRecord(right)) return false;
  const leftKeys = Object.keys(left).sort();
  const rightKeys = Object.keys(right).sort();
  return leftKeys.length === rightKeys.length && leftKeys.every((key, index) => key === rightKeys[index] && projectTrustEqual(left[key], right[key]));
}

function canRenderFlatProjectTrust(entry: Record<string, unknown>): boolean {
  const isValue = (value: unknown): boolean => {
    if (Array.isArray(value)) return value.every(isValue);
    return !isPlainTomlRecord(value);
  };
  return Object.values(entry).every(isValue);
}

function renderProjectTrust(projectKey: string, entry: Record<string, unknown>): string | undefined {
  if (!canRenderFlatProjectTrust(entry)) return undefined;
  const serialized = TOML.stringify({ [projectKey]: entry } as TOML.JsonMap);
  const body = serialized.split(/\r?\n/).filter((line) => !/^\s*\[/.test(line) && line.trim() !== "").join("\n");
  return body ? `[projects."${escapeTomlBasicString(projectKey)}"]\n${body}` : undefined;
}

function splitProjectTrustTrailingEols(source: string): { body: string; trailingEols: string } {
  const match = source.match(/(?:(?:\r\n|\n))*$/);
  const trailingEols = match?.[0] ?? "";
  return { body: source.slice(0, source.length - trailingEols.length), trailingEols };
}

function appendProjectTrustMarker(base: string, payload: string, eol: string, trailingEols: string): string {
  if (!payload) return `${splitProjectTrustTrailingEols(base).body}${trailingEols}`;
  const { body } = splitProjectTrustTrailingEols(base);
  const separator = body ? `${eol}${eol}` : "";
  const block = `${OMX_PROJECT_TRUST_START_MARKER}${eol}${payload}${eol}${OMX_PROJECT_TRUST_END_MARKER}`;
  return `${body}${separator}${block}${trailingEols}`;
}

interface ProjectTrustState {
  projects: Record<string, unknown>;
  hooks: Record<string, unknown>;
}

function readRuntimeProjectTrust(config: string, projectHooksPath: string): ProjectTrustState | undefined {
  const runtime = projectTrustSemanticView(config);
  if (!runtime || hasInlineProjectTrustMarkerComment(runtime.source)) return undefined;
  const inventory = inventoryProjectTrustSource(runtime.source);
  if (!inventory) return undefined;
  const hooks = Object.fromEntries(
    Object.entries(projectHookTrustState(runtime.source) ?? {}).filter(([key]) => key.startsWith(`${projectHooksPath}:`)),
  );
  return { projects: inventory.projects, hooks };
}

/** Snapshot only trust data carried by the runtime config. */
export function captureProjectScopeTrustBaseline(config: string, projectHooksPath: string): string | undefined {
  const state = readRuntimeProjectTrust(config, projectHooksPath);
  if (!state) return undefined;
  const snapshot = TOML.stringify({ ...state } as TOML.JsonMap);
  return projectTrustEqual(safeParseToml(snapshot), state) ? snapshot : undefined;
}

function mergeRuntimeTrustEntries(
  current: Record<string, unknown>,
  launch: Record<string, unknown>,
  runtime: Record<string, unknown>,
): Record<string, unknown> {
  const entries = new Map(Object.entries(current));
  const launchEntries = new Map(Object.entries(launch));
  const runtimeEntries = new Map(Object.entries(runtime));
  for (const key of new Set([...launchEntries.keys(), ...runtimeEntries.keys()])) {
    const before = launchEntries.get(key);
    const after = runtimeEntries.get(key);
    if (projectTrustEqual(before, after) || !projectTrustEqual(entries.get(key), before)) continue;
    if (runtimeEntries.has(key)) entries.set(key, after);
    else entries.delete(key);
  }
  return Object.fromEntries(entries);
}

function reconcileProjectScopeTrustState(
  projectConfig: string,
  runtime: ProjectTrustState,
  projectHooksPath: string,
  requireExistingPayload: boolean,
  launch?: ProjectTrustState,
): string {
  const durable = projectTrustSemanticView(projectConfig);
  if (!durable || hasInlineProjectTrustMarkerComment(durable.source)) return projectConfig;
  const marker = projectTrustMarkerRange(durable.source);
  if (!marker) return projectConfig;
  const hasMarker = marker.start !== marker.end;
  const payload = durable.source.slice(marker.payloadStart, marker.payloadEnd);
  const payloadIsEmpty = projectTrustPayloadIsSemanticallyEmpty(payload);
  const payloadInventory = hasMarker
    ? inventoryProjectTrustPayload(payload, projectHooksPath)
    : { parsed: {} as Record<string, unknown>, headers: [] as ProjectTrustPayloadHeader[] };
  if (!payloadInventory) return projectConfig;
  if (requireExistingPayload && (!hasMarker || payloadIsEmpty)) return projectConfig;

  const external = hasMarker
    ? `${durable.source.slice(0, marker.start)}${durable.source.slice(marker.end)}`
    : durable.source;
  const trailingEols = splitProjectTrustTrailingEols(durable.source).trailingEols;
  const externalInventory = inventoryProjectTrustSource(external);
  if (!externalInventory) return projectConfig;
  const externalProjects = externalInventory.projects;
  const externalHooks = projectHookTrustState(external) ?? {};
  const headersBeforeMarker = projectTrustHeaders(durable.source, { start: 0, end: marker.start });
  const headersAfterMarker = projectTrustHeaders(durable.source, { start: marker.end, end: durable.source.length });
  if (!headersBeforeMarker || !headersAfterMarker) return projectConfig;
  const headers = [...headersBeforeMarker, ...headersAfterMarker];
  for (const key of Object.keys(externalProjects)) {
    const family = headers.filter((header) => header.path[0] === "projects" && header.path[1] === key);
    const parents = family.filter((header) => header.path.length === 2);
    if (parents.length !== 1) return projectConfig;
    const parentIsBeforeMarker = parents[0]!.start < marker.start;
    if (family.some((header) => (header.start < marker.start) !== parentIsBeforeMarker)) return projectConfig;
    if (!projectTrustFamilyIsContiguous(headers, parents[0]!)) return projectConfig;
  }
  let { projects, hooks } = runtime;
  if (launch) {
    const payloadProjects = payloadInventory.parsed.projects;
    const payloadHooks = projectTrustValueAtPath(payloadInventory.parsed, ["hooks", "state"]);
    const currentProjects = { ...(isPlainTomlRecord(payloadProjects) ? payloadProjects : {}), ...externalProjects };
    const currentHooks = { ...(isPlainTomlRecord(payloadHooks) ? payloadHooks : {}), ...externalHooks };
    projects = { ...mergeRuntimeTrustEntries(currentProjects, launch.projects, projects), ...externalProjects };
    hooks = { ...mergeRuntimeTrustEntries(currentHooks, launch.hooks, hooks), ...externalHooks };
    if (projectTrustEqual(currentProjects, projects) && projectTrustEqual(currentHooks, hooks)) return projectConfig;
  }
  const eol = dominantProjectTrustEol(durable.source);
  const nextPayload = reconcileProjectTrustPayload(
    payload,
    payloadInventory,
    externalProjects,
    projects,
    hooks,
    externalHooks,
    projectHooksPath,
    eol,
    launch !== undefined,
  );
  if (nextPayload === undefined) return projectConfig;
  if (!inventoryProjectTrustPayload(nextPayload, projectHooksPath)) return projectConfig;
  const candidate = appendProjectTrustMarker(external, nextPayload, eol, trailingEols);
  if (!projectTrustCandidateIsSafe(candidate, external, projects)) return projectConfig;
  return `${durable.prefix}${candidate}`;
}

/** Repairs only a uniquely parseable, nonempty project-sync payload before mirror creation. */
export function repairProjectScopeTrustStateForLaunch(projectConfig: string, projectHooksPath: string): string {
  const durable = projectTrustSemanticView(projectConfig);
  if (!durable) return projectConfig;
  const marker = projectTrustMarkerRange(durable.source);
  if (!marker || marker.start === marker.end) return projectConfig;
  const payload = durable.source.slice(marker.payloadStart, marker.payloadEnd);
  const runtime = readRuntimeProjectTrust(payload, projectHooksPath);
  return runtime ? reconcileProjectScopeTrustState(projectConfig, runtime, projectHooksPath, true) : projectConfig;
}

/** Conservatively persists runtime project and hook trust without rewriting external TOML. */
export function syncProjectScopeTrustStateFromRuntime(
  projectConfig: string,
  runtimeConfig: string,
  projectHooksPath: string,
): string {
  const runtime = readRuntimeProjectTrust(runtimeConfig, projectHooksPath);
  return runtime ? reconcileProjectScopeTrustState(projectConfig, runtime, projectHooksPath, false) : projectConfig;
}

/** Plan the session's trust edits once, then apply them to the config read under the write lock. */
export function planProjectScopeTrustWriteback(
  baseline: string,
  runtimeConfig: string,
  projectHooksPath: string,
): ((projectConfig: string) => string) | undefined {
  const snapshot = safeParseToml(baseline);
  if (!isPlainTomlRecord(snapshot?.projects) || !isPlainTomlRecord(snapshot.hooks)) return undefined;
  const launch = { projects: snapshot.projects, hooks: snapshot.hooks };
  const runtime = readRuntimeProjectTrust(runtimeConfig, projectHooksPath);
  if (!runtime || projectTrustEqual(launch, runtime)) return undefined;
  return (projectConfig) => reconcileProjectScopeTrustState(projectConfig, runtime, projectHooksPath, false, launch);
}

type ManagedCodexHookTrustStateMap = Record<string, ManagedCodexHookTrustState>;

interface HookTrustStateStripResult {
  config: string;
  preservedConflictKeys: Set<string>;
}

type ManagedHookTrustStateExpectations = ReadonlyMap<string, ReadonlySet<string>>;


interface TomlSourceKeySegment {
  key?: string;
  end: number;
  incomplete: boolean;
}

function skipTomlSourceWhitespace(line: string, index: number): number {
  let cursor = index;
  while (line[cursor] === " " || line[cursor] === "\t") cursor += 1;
  return cursor;
}

function parseTomlSourceKeySegment(
  line: string,
  index: number,
): TomlSourceKeySegment | undefined {
  const start = skipTomlSourceWhitespace(line, index);
  const first = line[start];
  if (!first) return undefined;
  if (first !== '"' && first !== "'") {
    const match = /^[A-Za-z0-9_-]+/.exec(line.slice(start));
    if (!match) return undefined;
    return { key: match[0], end: start + match[0].length, incomplete: false };
  }

  let cursor = start + 1;
  let escaped = false;
  for (; cursor < line.length; cursor += 1) {
    const character = line[cursor]!;
    if (first === '"' && escaped) {
      escaped = false;
      continue;
    }
    if (first === '"' && character === "\\") {
      escaped = true;
      continue;
    }
    if (character !== first) continue;
    const token = line.slice(start, cursor + 1);
    const parsed = safeParseToml(`${token} = true`);
    const keys = parsed ? Object.keys(parsed) : [];
    const hasKey = keys.length === 1;
    return {
      ...(hasKey ? { key: keys[0] } : {}),
      end: cursor + 1,
      incomplete: !hasKey,
    };
  }
  return { end: line.length, incomplete: true };
}

function isTomlSourceKey(segment: TomlSourceKeySegment, key: string): boolean {
  return segment.key === key;
}

function findTomlSourceAssignmentSeparator(line: string): number | undefined {
  let segment = parseTomlSourceKeySegment(line, 0);
  if (!segment || segment.incomplete) return undefined;
  let cursor = skipTomlSourceWhitespace(line, segment.end);
  while (line[cursor] === ".") {
    segment = parseTomlSourceKeySegment(line, cursor + 1);
    if (!segment || segment.incomplete) return undefined;
    cursor = skipTomlSourceWhitespace(line, segment.end);
  }
  return line[cursor] === "=" ? cursor : undefined;
}

function advancePastInlineTomlValue(line: string, index: number): number {
  let braces = 0;
  let brackets = 0;
  let quote: '"' | "'" | undefined;
  let escaped = false;
  for (let cursor = index; cursor < line.length; cursor += 1) {
    const character = line[cursor]!;
    if (quote) {
      if (quote === '"' && escaped) {
        escaped = false;
      } else if (quote === '"' && character === "\\") {
        escaped = true;
      } else if (character === quote) {
        quote = undefined;
      }
      continue;
    }
    if (character === '"' || character === "'") {
      quote = character;
      continue;
    }
    if (character === "#") return line.length;
    if (character === "{") {
      braces += 1;
      continue;
    }
    if (character === "}") {
      if (braces === 0 && brackets === 0) return cursor;
      braces = Math.max(0, braces - 1);
      continue;
    }
    if (character === "[") {
      brackets += 1;
      continue;
    }
    if (character === "]") {
      brackets = Math.max(0, brackets - 1);
      continue;
    }
    if (character === "," && braces === 0 && brackets === 0) return cursor + 1;
  }
  return line.length;
}

function inlineTomlTableMaySpellStateKey(line: string, index: number): boolean {
  let cursor = index;
  while (cursor < line.length) {
    cursor = skipTomlSourceWhitespace(line, cursor);
    // A comment cannot close the surrounding inline table.
    if (line[cursor] === "#") return true;
    if (line[cursor] === "}") return false;
    const segment = parseTomlSourceKeySegment(line, cursor);
    if (!segment) return true;
    if (segment.incomplete || isTomlSourceKey(segment, "state")) return true;
    cursor = skipTomlSourceWhitespace(line, segment.end);
    if (line[cursor] !== "=") return true;
    cursor = advancePastInlineTomlValue(line, cursor + 1);
    if (line[cursor] === "}") return false;
  }
  // The unclosed inline table can acquire a state member on a following
  // unparsed line, so it is not safe to strip the containing marker block.
  return true;
}

function lineMaySpellHooksState(line: string): boolean {
  let cursor = skipTomlSourceWhitespace(line, 0);
  if (line[cursor] === "[") {
    if (line[cursor + 1] === "[") {
      cursor = skipTomlSourceWhitespace(line, cursor + 2);
    } else {
      cursor = skipTomlSourceWhitespace(line, cursor + 1);
    }
  }
  const hooks = parseTomlSourceKeySegment(line, cursor);
  if (!hooks || !isTomlSourceKey(hooks, "hooks")) return false;
  cursor = skipTomlSourceWhitespace(line, hooks.end);
  if (line[cursor] === ".") {
    const state = parseTomlSourceKeySegment(line, cursor + 1);
    // A dangling dot can be completed by a following unparsed state key.
    return state === undefined || state.incomplete || isTomlSourceKey(state, "state");
  }
  if (line[cursor] !== "=") return false;
  cursor = skipTomlSourceWhitespace(line, cursor + 1);
  // A bare assignment or comment cannot prove that a following unparsed line
  // does not continue an inline hooks table with a state member.
  if (cursor >= line.length || line[cursor] === "#") return true;
  return line[cursor] === "{" && inlineTomlTableMaySpellStateKey(line, cursor + 1);
}

interface TomlSourceArrayTableOpener {
  firstKey: TomlSourceKeySegment | undefined;
  openerOnly: boolean;
}
/**
 * Detects a potential array-table opener without accepting malformed spacing
 * or extra opening brackets as TOML syntax. Array tables rooted at `hooks`
 * have no proof-owned representation, so their first key segment is enough
 * to retain a managed marker block rather than strip it.
 */
function parseTomlSourceArrayTableOpener(
  line: string,
): TomlSourceArrayTableOpener | undefined {
  let cursor = skipTomlSourceWhitespace(line, 0);
  if (line[cursor] !== "[") return undefined;

  const hasExactAdjacentOpener = line[cursor + 1] === "[";
  if (hasExactAdjacentOpener) {
    cursor += 2;
  } else {
    cursor = skipTomlSourceWhitespace(line, cursor + 1);
    if (line[cursor] !== "[") return undefined;
    cursor += 1;
  }

  cursor = skipTomlSourceWhitespace(line, cursor);
  while (line[cursor] === "[") {
    cursor = skipTomlSourceWhitespace(line, cursor + 1);
  }

  const firstKey = parseTomlSourceKeySegment(line, cursor);
  return {
    firstKey,
    openerOnly:
      firstKey === undefined &&
      (cursor >= line.length || line[cursor] === "#"),
  };
}

function hasIncompleteTomlSourceHooksKeyPrefix(line: string): boolean {
  let cursor = skipTomlSourceWhitespace(line, 0);
  let tableHeader = false;
  let arrayTableHeader = false;
  if (line[cursor] === "[") {
    tableHeader = true;
    if (line[cursor + 1] === "[") {
      arrayTableHeader = true;
      cursor = skipTomlSourceWhitespace(line, cursor + 2);
    } else {
      cursor = skipTomlSourceWhitespace(line, cursor + 1);
    }
  }
  const hooks = parseTomlSourceKeySegment(line, cursor);
  if (!hooks || !isTomlSourceKey(hooks, "hooks")) return false;
  cursor = skipTomlSourceWhitespace(line, hooks.end);
  if (!tableHeader) return cursor >= line.length || line[cursor] === "#";
  if (line[cursor] !== "]" || (arrayTableHeader && line[cursor + 1] !== "]")) {
    return true;
  }
  const suffix = line.slice(cursor + (arrayTableHeader ? 2 : 1)).trimStart();
  return suffix.length > 0 && !suffix.startsWith("#");
}

function isTomlSourceHooksKeyContinuationSeparator(line: string): boolean {
  const cursor = skipTomlSourceWhitespace(line, 0);
  return line[cursor] === "." || line[cursor] === "=" || line[cursor] === "[";
}

function isTomlSourceBlankOrComment(line: string): boolean {
  return /^\s*(?:#.*)?$/.test(line);
}

function isTomlSourceStandaloneOpeningBracket(line: string): boolean {
  const cursor = skipTomlSourceWhitespace(line, 0);
  if (line[cursor] !== "[") return false;
  const next = skipTomlSourceWhitespace(line, cursor + 1);
  return next >= line.length || line[next] === "#";
}

function firstTomlSourceKeyFollowingOpeningBrackets(
  line: string,
): TomlSourceKeySegment | undefined {
  let cursor = skipTomlSourceWhitespace(line, 0);
  while (line[cursor] === "[") {
    cursor = skipTomlSourceWhitespace(line, cursor + 1);
  }
  return parseTomlSourceKeySegment(line, cursor);
}

function lineMaySpellStateKey(line: string): boolean {
  const state = parseTomlSourceKeySegment(line, 0);
  return state !== undefined && (state.incomplete || isTomlSourceKey(state, "state"));
}

function isTomlSourceHooksTableHeader(
  parsed: Record<string, unknown> | undefined,
): boolean {
  const hooks = parsed?.hooks;
  return parsed !== undefined &&
    Object.keys(parsed).length === 1 &&
    isPlainTomlRecord(hooks) &&
    Object.keys(hooks).length === 0;
}

function hasUnprovenManagedMarkerHooksStateSyntax(
  source: TomlSourceLexicalAnalysis,
  managedMarkerRanges: readonly SourceSpan[],
  parsedStatementSpans: readonly SourceSpan[],
  parsedAssignmentSpans: readonly SourceSpan[],
): boolean {
  const parsedLines = new Set<number>();
  const parsedStatementStartLines = new Set<number>();
  for (const span of parsedStatementSpans) {
    parsedStatementStartLines.add(span.start);
    for (let index = span.start; index < span.end; index += 1) parsedLines.add(index);
  }
  const parsedAssignmentLines = new Set<number>();
  for (const span of parsedAssignmentSpans) {
    for (let index = span.start; index < span.end; index += 1) {
      parsedAssignmentLines.add(index);
    }
  }
  const managedContentLines = new Set<number>();
  for (const range of managedMarkerRanges) {
    for (let index = range.start + 1; index < range.end; index += 1) {
      managedContentLines.add(index);
    }
  }

  let insideHooksTable = false;
  let hasIncompleteHooksKeyPrefix = false;
  let hasIncompleteHooksArrayTableOpener = false;
  for (let index = 0; index < source.lines.length; index += 1) {
    if (!source.lineStartsOutsideMultiline[index]) {
      hasIncompleteHooksKeyPrefix = false;
      hasIncompleteHooksArrayTableOpener = false;
      continue;
    }
    const line = source.lines[index] ?? "";
    const isParsedAssignmentLine = parsedAssignmentLines.has(index);
    if (!isParsedAssignmentLine) {
      const header = parseTomlSourceTableHeader(line);
      if (header?.parsed) {
        insideHooksTable = isTomlSourceHooksTableHeader(header.parsed);
      }
    }
    if (!managedContentLines.has(index)) {
      hasIncompleteHooksKeyPrefix = false;
      hasIncompleteHooksArrayTableOpener = false;
      continue;
    }
    const isParsedStatementLine = parsedLines.has(index);
    const isParsedStatementStartLine = parsedStatementStartLines.has(index);
    if (hasIncompleteHooksKeyPrefix) {
      if (isTomlSourceBlankOrComment(line)) continue;
      if (isTomlSourceHooksKeyContinuationSeparator(line)) return true;
      hasIncompleteHooksKeyPrefix = false;
    }
    // Parsed statements can contain nested arrays whose standalone brackets and
    // quoted "hooks" values must not contribute to malformed-header tracking.
    if (hasIncompleteHooksArrayTableOpener && !isParsedStatementLine) {
      if (isTomlSourceBlankOrComment(line)) continue;
      const firstKey = firstTomlSourceKeyFollowingOpeningBrackets(line);
      if (firstKey) {
        if (isTomlSourceKey(firstKey, "hooks")) return true;
        hasIncompleteHooksArrayTableOpener = false;
      }
    }
    const arrayTableOpener = !isParsedStatementLine || isParsedStatementStartLine
      ? parseTomlSourceArrayTableOpener(line)
      : undefined;
    if (arrayTableOpener?.firstKey && isTomlSourceKey(arrayTableOpener.firstKey, "hooks")) {
      return true;
    }
    if (arrayTableOpener?.openerOnly && !isParsedStatementLine) {
      hasIncompleteHooksArrayTableOpener = true;
    }
    if (!isParsedStatementLine && isTomlSourceStandaloneOpeningBracket(line)) {
      hasIncompleteHooksArrayTableOpener = true;
    }
    if (isParsedStatementLine) continue;
    if (lineMaySpellHooksState(line) || (insideHooksTable && lineMaySpellStateKey(line))) {
      return true;
    }
    const hasIncompleteHooksPrefix = hasIncompleteTomlSourceHooksKeyPrefix(line);
    if (hasIncompleteHooksPrefix && /^\s*\[\[?/.test(line)) return true;
    hasIncompleteHooksKeyPrefix = hasIncompleteHooksPrefix;
  }
  return false;
}

interface TomlSourceTableHeader {
  parsed: Record<string, unknown> | undefined;
}

interface TomlSourceTableScope {
  parsed: Record<string, unknown> | undefined;
  hasComment: boolean;
}

interface ManagedHookTrustStateSourceRepresentation {
  start: number;
  end: number;
  stateEntryCount: number;
  value: unknown;
  hasComment: boolean;
  hasExactSemanticScope: boolean;
  insideManagedMarkerBlock: boolean;
}

// Plugin trust hashes can refer to a previous versioned cache snapshot. Clear
// only canonical OMX-namespace entries so Codex can re-evaluate current hooks;
// malformed state and every other plugin namespace remain fail-closed.
const OMX_PLUGIN_HOOK_TRUST_KEY_PREFIX =
  "oh-my-codex@oh-my-codex-local:hooks/hooks.json:";

function isOmxPluginHookTrustKey(key: string): boolean {
  return key.startsWith(OMX_PLUGIN_HOOK_TRUST_KEY_PREFIX) &&
    /^[a-z][a-z0-9_]*:\d+:\d+$/.test(key.slice(OMX_PLUGIN_HOOK_TRUST_KEY_PREFIX.length));
}

function isExactOmxPluginHookTrustRepresentation(
  key: string,
  representation: ManagedHookTrustStateSourceRepresentation,
): boolean {
  const value = representation.value;
  return isOmxPluginHookTrustKey(key) &&
    representation.stateEntryCount === 1 &&
    !representation.hasComment &&
    representation.hasExactSemanticScope &&
    isPlainTomlRecord(value) &&
    Object.keys(value).length === 1 &&
    typeof value.trusted_hash === "string" &&
    /^sha256:[a-f0-9]{64}$/.test(value.trusted_hash);
}

/**
 * Normalize a managed hook trust key by canonicalizing the hooksPath portion.
 * This ensures that the same hooks accessed through different paths (alias vs canonical)
 * generate equivalent keys for comparison purposes.
 * @param key Trust key in format "<hooksPath>:<eventName>:<groupIndex>:<handlerIndex>"
 * @returns Normalized key with canonicalized hooksPath
 */
function normalizeManagedhookTrustKey(key: string): string {
  const match = /^(.*):([a-z_]+):(\d+):(\d+)$/.exec(key);
  if (!match) return key;
  const hooksPath = match[1];
  const eventName = match[2];
  const groupIndex = match[3];
  const handlerIndex = match[4];
  const canonicalPath = canonicalizeComparablePath(hooksPath);
  return `${canonicalPath}:${eventName}:${groupIndex}:${handlerIndex}`;
}

function managedHookTrustStateExpectations(
  ...states: Array<ManagedCodexHookTrustStateMap | undefined>
): ManagedHookTrustStateExpectations {
  const expectations = new Map<string, Set<string>>();
  for (const state of states) {
    if (!state) continue;
    for (const [key, entry] of Object.entries(state)) {
      // Normalize the key to handle symlink aliases and canonical paths equivalently
      const normalizedKey = normalizeManagedhookTrustKey(key);
      const hashes = expectations.get(normalizedKey) ?? new Set<string>();
      hashes.add(entry.trusted_hash);
      expectations.set(normalizedKey, hashes);
    }
  }
  return expectations;
}

interface ManagedHookTrustCoordinate {
  family: string;
  groupIndex: number;
  handlerIndex: number;
}

function managedHookTrustCoordinate(key: string): ManagedHookTrustCoordinate | undefined {
  const match = /^(.*):([a-z_]+):(\d+):(\d+)$/.exec(key);
  if (!match) return undefined;
  return {
    family: `${match[1]}:${match[2]}`,
    groupIndex: Number(match[3]),
    handlerIndex: Number(match[4]),
  };
}

/** Rejects family fallback for handler coordinates beyond OMX's managed range. */
function isForeignHookTrustCoordinateBeyondManagedFamily(
  expectations: ManagedHookTrustStateExpectations,
  key: string,
): boolean {
  const normalizedKey = normalizeManagedhookTrustKey(key);
  const candidate = managedHookTrustCoordinate(normalizedKey);
  if (!candidate || expectations.has(normalizedKey)) return false;

  let maxGroupIndex = -1;
  let maxHandlerIndex = -1;
  let hasManagedFamily = false;
  for (const expectedKey of expectations.keys()) {
    const expected = managedHookTrustCoordinate(expectedKey);
    if (expected?.family !== candidate.family) continue;
    hasManagedFamily = true;
    maxGroupIndex = Math.max(maxGroupIndex, expected.groupIndex);
    maxHandlerIndex = Math.max(maxHandlerIndex, expected.handlerIndex);
  }
  return hasManagedFamily &&
    (candidate.groupIndex > maxGroupIndex || candidate.handlerIndex > maxHandlerIndex);
}

function expectedManagedHookTrustHashes(
  expectations: ManagedHookTrustStateExpectations,
  key: string,
  allowCoordinateDrift: boolean,
): ReadonlySet<string> | undefined {
  const normalizedKey = normalizeManagedhookTrustKey(key);
  const exact = expectations.get(normalizedKey);
  if (exact || !allowCoordinateDrift) return exact;
  const coordinate = managedHookTrustCoordinate(normalizedKey);
  if (!coordinate) return undefined;
  const hashes = new Set<string>();
  let maxGroupIndex = -1;
  let maxHandlerIndex = -1;
  for (const [expectedKey, expectedHashes] of expectations) {
    const expectedCoordinate = managedHookTrustCoordinate(expectedKey);
    if (expectedCoordinate?.family !== coordinate.family) continue;
    maxGroupIndex = Math.max(maxGroupIndex, expectedCoordinate.groupIndex);
    maxHandlerIndex = Math.max(maxHandlerIndex, expectedCoordinate.handlerIndex);
    for (const hash of expectedHashes) hashes.add(hash);
  }
  if (
    hashes.size === 0 ||
    coordinate.groupIndex > maxGroupIndex ||
    coordinate.handlerIndex > maxHandlerIndex
  ) return undefined;
  return hashes;
}

function tomlHooksStateValue(
  parsed: Record<string, unknown> | undefined,
): unknown {
  if (!parsed) return undefined;
  const hooks = parsed.hooks;
  if (!isPlainTomlRecord(hooks) || !Object.hasOwn(hooks, "state")) {
    return undefined;
  }
  return hooks.state;
}

function tomlHooksStateEntries(
  parsed: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  const state = tomlHooksStateValue(parsed);
  return isPlainTomlRecord(state) ? state : undefined;
}

function hasOnlyManagedHookTrustStateField(
  parsed: Record<string, unknown> | undefined,
  key: string,
): boolean {
  if (!parsed || Object.keys(parsed).length !== 1 || !Object.hasOwn(parsed, "hooks")) {
    return false;
  }
  const hooks = parsed.hooks;
  if (!isPlainTomlRecord(hooks) || Object.keys(hooks).length !== 1 || !Object.hasOwn(hooks, "state")) {
    return false;
  }
  const state = hooks.state;
  return isPlainTomlRecord(state) &&
    Object.keys(state).length === 1 &&
    Object.hasOwn(state, key);
}

function parseTomlSourceTableHeader(line: string): TomlSourceTableHeader | undefined {
  const start = line.search(/\S/);
  if (start === -1 || line[start] !== "[") return undefined;

  const array = line[start + 1] === "[";
  let quote: "\"" | "'" | undefined;
  let escaped = false;
  for (let index = start + (array ? 2 : 1); index < line.length; index += 1) {
    const character = line[index]!;
    if (quote === "\"") {
      if (escaped) {
        escaped = false;
      } else if (character === "\\") {
        escaped = true;
      } else if (character === quote) {
        quote = undefined;
      }
      continue;
    }
    if (quote === "'") {
      if (character === quote) quote = undefined;
      continue;
    }
    if (character === "\"" || character === "'") {
      quote = character;
      continue;
    }
    if (character !== "]") continue;

    const end = array ? index + 2 : index + 1;
    if (array && line[index + 1] !== "]") return undefined;
    const suffix = line.slice(end).trimStart();
    if (suffix.length > 0 && !suffix.startsWith("#")) return undefined;
    return { parsed: safeParseToml(line.slice(start, end)) };
  }
  return undefined;
}

function sourceRangeHasTomlComment(
  source: TomlSourceLexicalAnalysis,
  start: number,
  end: number,
): boolean {
  for (let index = start; index < end; index += 1) {
    if (source.lineHasTomlComment[index]) return true;
  }
  return false;
}

function collectMarkerRanges(
  source: TomlSourceLexicalAnalysis,
  startMarker: string,
  endMarker: string,
  includeUnterminatedRange = false,
  inertAssignmentSpans: readonly SourceSpan[] = [],
): SourceSpan[] {
  const isInsideInertAssignment = (line: number): boolean =>
    inertAssignmentSpans.some((span) => span.start <= line && line < span.end);
  const ranges: SourceSpan[] = [];
  for (let start = 0; start < source.lines.length; start += 1) {
    if (
      !source.lineStartsOutsideMultiline[start] ||
      isInsideInertAssignment(start) ||
      source.lines[start]?.trim() !== startMarker
    ) continue;
    // Repeated start banners are part of the same block; the first end closes it.
    const end = source.lines.findIndex(
      (line, index) =>
        index > start &&
        source.lineStartsOutsideMultiline[index] &&
        !isInsideInertAssignment(index) &&
        line.trim() === endMarker,
    );
    if (end === -1) {
      const hasRepeatedStartMarker = source.lines.some(
        (line, index) =>
          index !== start &&
          source.lineStartsOutsideMultiline[index] &&
          !isInsideInertAssignment(index) &&
          line.trim() === startMarker,
      );
      if (includeUnterminatedRange && !hasRepeatedStartMarker) {
        ranges.push({ start, end: source.lines.length });
      }
      continue;
    }
    ranges.push({ start, end });
    start = end;
  }
  return ranges;
}

function recordManagedMarkerHooksStateSourceSpan(
  spans: SourceSpan[],
  invalidSpans: SourceSpan[],
  source: TomlSourceLexicalAnalysis,
  start: number,
  end: number,
  parsed: Record<string, unknown> | undefined,
  insideManagedMarkerBlock: boolean,
  emptyParentHeaderTolerance?: ManagedMarkerHooksStateSpanTolerance,
): void {
  if (!insideManagedMarkerBlock) return;
  const state = tomlHooksStateValue(parsed);
  if (state === undefined) return;
  if (
    emptyParentHeaderTolerance !== undefined &&
    !emptyParentHeaderTolerance.emptyParentHeaderSeen &&
    emptyParentHeaderTolerance.uniqueEmptyParentHeader &&
    isPlainTomlRecord(state) &&
    Object.keys(state).length === 0 &&
    isEmptyParentHeaderStatementSpan(source, start, end)
  ) {
    emptyParentHeaderTolerance.emptyParentHeaderSeen = true;
    // A bare empty parent header such as `[hooks.state]` is semantically empty TOML
    // structure: it owns no trust entries, and child tables restate `hooks.state` in
    // their own headers. It cannot hide unmanaged state, so it is not a conflict.
    return;
  }
  const span = { start, end };
  spans.push(span);
  if (!isPlainTomlRecord(state) || Object.keys(state).length === 0) {
    invalidSpans.push(span);
  }
}

/**
 * Eligibility gate for tolerating one bare empty `[hooks.state]` parent header inside
 * the managed marker block. `emptyParentHeaderSeen` grants the tolerance at most once;
 * `uniqueEmptyParentHeader` is proven file-wide before any span is tolerated, so a
 * second definition (a real TOML duplicate-table error) never qualifies. Absence of a
 * tolerance object — for example for plain assignments — never authorizes a skip.
 */
interface ManagedMarkerHooksStateSpanTolerance {
  emptyParentHeaderSeen: boolean;
  uniqueEmptyParentHeader: boolean;
}

/**
 * Accepts only the exact whole-statement parse of a bare empty parent table header,
 * `[hooks.state]` (quoted-key variants included). Anything beyond that shape — empty
 * assignments or inline tables, a `[hooks]` scope holding an empty `state`, nested
 * tables under a deeper header, or unrelated statements — stays fail-closed.
 */
function isExactlyEmptyHooksStateParentHeader(
  parsed: Record<string, unknown> | undefined,
): boolean {
  if (!parsed) return false;
  return Object.keys(parsed).length === 1 &&
    isPlainTomlRecord(parsed.hooks) &&
    Object.keys(parsed.hooks).length === 1 &&
    Object.hasOwn(parsed.hooks, "state") &&
    isPlainTomlRecord(parsed.hooks.state) &&
    Object.keys(parsed.hooks.state).length === 0;
}

/**
 * Proves a span's statements reduce to exactly one lexically real empty `[hooks.state]`
 * table header line plus blank/comment lines. Parsed-shape equality alone is not
 * enough: `hooks.state = {}`, `hooks = { state = {} }`, and `[hooks]` scopes holding
 * `state = {}` parse to the same object but are not parent headers.
 */
function isEmptyParentHeaderStatementSpan(
  source: TomlSourceLexicalAnalysis,
  start: number,
  end: number,
): boolean {
  let sawHeader = false;
  for (let index = start; index < end; index += 1) {
    if (!source.lineStartsOutsideMultiline[index]) return false;
    const line = source.lines[index] ?? "";
    if (isTomlSourceBlankOrComment(line)) continue;
    if (sawHeader) return false;
    const header = parseTomlSourceTableHeader(line);
    if (!header || !isExactlyEmptyHooksStateParentHeader(header.parsed)) return false;
    sawHeader = true;
  }
  return sawHeader;
}

function countExactEmptyParentHeaderLines(
  source: TomlSourceLexicalAnalysis,
): number {
  let count = 0;
  for (const [index, line] of source.lines.entries()) {
    if (!source.lineStartsOutsideMultiline[index]) continue;
    if (isTomlSourceBlankOrComment(line)) continue;
    const header = parseTomlSourceTableHeader(line);
    if (header && isExactlyEmptyHooksStateParentHeader(header.parsed)) count += 1;
  }
  return count;
}

function addManagedHookTrustStateSourceRepresentations(
  representations: Map<string, ManagedHookTrustStateSourceRepresentation[]>,
  markerContainedHooksStateSpans: SourceSpan[],
  invalidMarkerContainedHooksStateSpans: SourceSpan[],
  source: TomlSourceLexicalAnalysis,
  start: number,
  end: number,
  parsed: Record<string, unknown> | undefined,
  insideManagedMarkerBlock: boolean,
  containingTableScope?: TomlSourceTableScope,
  fallbackKeys: readonly string[] = [],
  emptyParentHeaderTolerance?: ManagedMarkerHooksStateSpanTolerance,
): void {
  recordManagedMarkerHooksStateSourceSpan(
    markerContainedHooksStateSpans,
    invalidMarkerContainedHooksStateSpans,
    source,
    start,
    end,
    parsed,
    insideManagedMarkerBlock,
    emptyParentHeaderTolerance,
  );
  const state = tomlHooksStateEntries(parsed);
  const hasComment = sourceRangeHasTomlComment(source, start, end);
  if (state) {
    const stateEntryCount = Object.keys(state).length;
    for (const [key, value] of Object.entries(state)) {
      const hasExactSemanticScope = hasOnlyManagedHookTrustStateField(parsed, key) &&
        (!containingTableScope ||
          (!containingTableScope.hasComment &&
            hasOnlyManagedHookTrustStateField(containingTableScope.parsed, key)));
      const entries = representations.get(key) ?? [];
      entries.push({
        start,
        end,
        stateEntryCount,
        value,
        hasComment,
        hasExactSemanticScope,
        insideManagedMarkerBlock,
      });
      representations.set(key, entries);
    }
    return;
  }

  for (const key of fallbackKeys) {
    const entries = representations.get(key) ?? [];
    entries.push({
      start,
      end,
      stateEntryCount: 0,
      value: undefined,
      hasComment,
      hasExactSemanticScope: false,
      insideManagedMarkerBlock,
    });
    representations.set(key, entries);
  }
}

function collectManagedHookTrustStateSourceRepresentations(
  config: string,
): {
  source: TomlSourceLexicalAnalysis;
  representations: Map<string, ManagedHookTrustStateSourceRepresentation[]>;
  managedMarkerRanges: SourceSpan[];
  markerContainedHooksStateSpans: SourceSpan[];
  invalidMarkerContainedHooksStateSpans: SourceSpan[];
  parsedStatementSpans: SourceSpan[];
  parsedAssignmentSpans: SourceSpan[];
} {

  const source = analyzeTomlSource(config);
  const { lines } = source;
  const parsedAssignmentSpans: SourceSpan[] = [];
  for (let cursor = 0; cursor < lines.length; cursor += 1) {
    if (!source.lineStartsOutsideMultiline[cursor]) continue;
    const line = lines[cursor] ?? "";
    if (findTomlSourceAssignmentSeparator(line) === undefined) continue;

    for (let statementEnd = cursor + 1; statementEnd <= lines.length; statementEnd += 1) {
      if (!safeParseToml(lines.slice(cursor, statementEnd).join("\n"))) continue;
      parsedAssignmentSpans.push({ start: cursor, end: statementEnd });
      cursor = statementEnd - 1;
      break;
    }
  }
  const headers: Array<{ index: number; header: TomlSourceTableHeader }> = [];
  for (const [index, line] of lines.entries()) {
    if (!source.lineStartsOutsideMultiline[index]) continue;
    const header = parseTomlSourceTableHeader(line);
    if (parsedAssignmentSpans.some((span) => span.start < index && index < span.end)) continue;
    if (header) headers.push({ index, header });
  }

  const boundaries = new Set<number>(headers.map(({ index }) => index));
  for (const [index, line] of lines.entries()) {
    if (
      source.lineStartsOutsideMultiline[index] &&
      (line.trim() === OMX_HOOK_TRUST_END_MARKER ||
        line.trim() === OMX_CONFIG_END_MARKER)
    ) {
      boundaries.add(index);
    }
  }
  const sortedBoundaries = [...boundaries].sort((left, right) => left - right);
  const representations = new Map<string, ManagedHookTrustStateSourceRepresentation[]>();
  const markerContainedHooksStateSpans: SourceSpan[] = [];
  const invalidMarkerContainedHooksStateSpans: SourceSpan[] = [];
  const parsedStatementSpans: SourceSpan[] = [];
  const emptyParentHeaderTolerance: ManagedMarkerHooksStateSpanTolerance = {
    emptyParentHeaderSeen: false,
    uniqueEmptyParentHeader: countExactEmptyParentHeaderLines(source) === 1 &&
      safeParseToml(config) !== undefined,
  };

  const managedMarkerRanges = [
    ...collectMarkerRanges(
      source,
      OMX_HOOK_TRUST_START_MARKER,
      OMX_HOOK_TRUST_END_MARKER,
      false,
      parsedAssignmentSpans,
    ),
    ...collectMarkerRanges(
      source,
      OMX_CONFIG_START_MARKER,
      OMX_CONFIG_END_MARKER,
      true,
      parsedAssignmentSpans,
    ),
  ];
  const isInsideManagedMarkerBlock = (start: number, end: number): boolean =>
    managedMarkerRanges.some((range) => start > range.start && end <= range.end);
  const collectAssignments = (
    start: number,
    end: number,
    prefix: string | undefined,
    containingTableScope?: TomlSourceTableScope,
  ): void => {
    for (let cursor = start; cursor < end;) {
      const line = lines[cursor] ?? "";
      if (
        !source.lineStartsOutsideMultiline[cursor] ||
        line.trim().length === 0 ||
        isTomlSourceBlankOrComment(line) ||
        line.trim() === OMX_HOOK_TRUST_START_MARKER ||
        line.trim() === OMX_CONFIG_START_MARKER
      ) {
        cursor += 1;
        continue;
      }

      let parsed: Record<string, unknown> | undefined;
      let statementEnd = cursor + 1;
      for (; statementEnd <= end; statementEnd += 1) {
        const statement = lines.slice(cursor, statementEnd).join("\n");
        parsed = safeParseToml(prefix ? `${prefix}\n${statement}` : statement);
        if (parsed) break;
      }
      if (!parsed) {
        cursor += 1;
        continue;
      }
      parsedStatementSpans.push({ start: cursor, end: statementEnd });
      addManagedHookTrustStateSourceRepresentations(
        representations,
        markerContainedHooksStateSpans,
        invalidMarkerContainedHooksStateSpans,
        source,
        cursor,
        statementEnd,
        parsed,
        isInsideManagedMarkerBlock(cursor, statementEnd),
        containingTableScope,
      );
      cursor = statementEnd;
    }
  };

  const rootEnd = sortedBoundaries[0] ?? lines.length;
  collectAssignments(0, rootEnd, undefined);
  for (const { index, header } of headers) {
    const boundaryIndex = sortedBoundaries.findIndex((boundary) => boundary === index);
    const end = boundaryIndex === -1
      ? lines.length
      : (sortedBoundaries[boundaryIndex + 1] ?? lines.length);
    const tableScope = {
      parsed: safeParseToml(lines.slice(index, end).join("\n")),
      hasComment: sourceRangeHasTomlComment(source, index, end),
    };
    if (tableScope.parsed) parsedStatementSpans.push({ start: index, end });
    const insideManagedMarkerBlock = isInsideManagedMarkerBlock(index, end);
    recordManagedMarkerHooksStateSourceSpan(
      markerContainedHooksStateSpans,
      invalidMarkerContainedHooksStateSpans,
      source,
      index,
      end,
      tableScope.parsed,
      insideManagedMarkerBlock,
      emptyParentHeaderTolerance,
    );
    const headerState = tomlHooksStateEntries(header.parsed);
    const directKeys = Object.keys(headerState ?? {});
    if (directKeys.length > 0) {
      addManagedHookTrustStateSourceRepresentations(
        representations,
        markerContainedHooksStateSpans,
        invalidMarkerContainedHooksStateSpans,
        source,
        index,
        end,
        tableScope.parsed,
        insideManagedMarkerBlock,
        undefined,
        directKeys,
      );
      continue;
    }
    collectAssignments(index + 1, end, lines[index], tableScope);
  }

  return {
    source,
    representations,
    managedMarkerRanges,
    markerContainedHooksStateSpans,
    invalidMarkerContainedHooksStateSpans,
    parsedStatementSpans,
    parsedAssignmentSpans,
  };
}

export interface ManagedCodexHookTrustStateKeyRewrite {
  oldKey: string;
  newKey: string;
  trustedHash: string;
}

export interface ManagedCodexHookTrustStateCoordinateMigration {
  config: string;
  keyRewrites: ManagedCodexHookTrustStateKeyRewrite[];
}

function formatHookCoordinateMove(move: ManagedCodexHookCoordinateMove): string {
  return `${move.eventName} [${move.oldGroupIndex},${move.oldHandlerIndex}] -> ` +
    `[${move.newGroupIndex},${move.newHandlerIndex}] ` +
    `([hooks.state."${escapeTomlBasicString(move.oldKey)}"] -> ` +
    `[hooks.state."${escapeTomlBasicString(move.newKey)}"])`;
}

function unsafeHookTrustCoordinateMigration(
  moves: readonly ManagedCodexHookCoordinateMove[],
  reason: string,
): ManagedCodexHooksPlanError {
  const moveText = moves.map(formatHookCoordinateMove).join("; ");
  return new ManagedCodexHooksPlanError(
    "unsafe_managed_removal",
    `Cannot safely migrate foreign Codex hook trust state: ${reason}. ` +
      `Coordinate reorder and [hooks.state] keys to reconcile: ${moveText}. ` +
      "Verify each hook definition and reconcile only its existing trusted_hash; do not copy trust to a new or changed hook.",
    {
      reason,
      coordinateMoves: moves,
      keys: moves.flatMap((move) => [move.oldKey, move.newKey]),
    },
  );
}

/**
 * Rewrites only existing foreign trust tables whose stored hash still proves
 * the current hook definition. Missing trust remains missing; ambiguous or
 * opaque TOML and mismatched hashes fail closed.
 */
export function migrateManagedCodexHookTrustStateCoordinates(
  config: string,
  moves: readonly ManagedCodexHookCoordinateMove[],
): ManagedCodexHookTrustStateCoordinateMigration {
  if (moves.length === 0) return { config, keyRewrites: [] };

  const parsed = safeParseToml(config);
  if (!parsed) {
    throw unsafeHookTrustCoordinateMigration(
      moves,
      "config.toml is not unambiguously parseable",
    );
  }
  const entries = tomlHooksStateEntries(parsed);
  if (!entries) {
    if (tomlHooksStateValue(parsed) !== undefined) {
      throw unsafeHookTrustCoordinateMigration(moves, "[hooks.state] is not a plain table");
    }
    return { config, keyRewrites: [] };
  }

  const inventory = collectManagedHookTrustStateSourceRepresentations(config);
  if (!inventory.source.isUnambiguous) {
    throw unsafeHookTrustCoordinateMigration(
      moves,
      "config.toml contains ambiguous or opaque TOML source metadata",
    );
  }
  const movesByOldKey = new Map<string, ManagedCodexHookCoordinateMove>();
  const targetKeys = new Set<string>();
  for (const move of moves) {
    if (movesByOldKey.has(move.oldKey) || targetKeys.has(move.newKey)) {
      throw unsafeHookTrustCoordinateMigration(moves, "hook coordinates are not uniquely mapped");
    }
    movesByOldKey.set(move.oldKey, move);
    targetKeys.add(move.newKey);
  }

  const lineReplacements = new Map<number, string>();
  const keyRewrites: ManagedCodexHookTrustStateKeyRewrite[] = [];
  for (const move of moves) {
    if (Object.hasOwn(entries, move.newKey) && !movesByOldKey.has(move.newKey)) {
      // Do not remove or overwrite an occupied destination automatically: its
      // ownership is unknown, and leaving stale trust there could activate it
      // for the moved hook. Fail closed and require explicit reconciliation,
      // even when the old coordinate has no trust entry.
      throw unsafeHookTrustCoordinateMigration(
        moves,
        `destination trust key ${JSON.stringify(move.newKey)} is already occupied`,
      );
    }
    if (!Object.hasOwn(entries, move.oldKey)) continue;
    if (!move.expectedTrustedHash) {
      throw unsafeHookTrustCoordinateMigration(
        moves,
        `the moved ${move.eventName} hook has opaque or unsupported definition metadata`,
      );
    }

    const representations = inventory.representations.get(move.oldKey) ?? [];
    if (representations.length !== 1) {
      throw unsafeHookTrustCoordinateMigration(
        moves,
        `existing trust key ${JSON.stringify(move.oldKey)} has duplicate or unlocated source metadata`,
      );
    }
    const representation = representations[0]!;
    const value = entries[move.oldKey];
    if (
      !representation.hasExactSemanticScope ||
      representation.hasComment ||
      representation.stateEntryCount !== 1 ||
      !isPlainTomlRecord(value) ||
      Object.keys(value).some((key) => key !== "trusted_hash" && key !== "enabled") ||
      typeof value.trusted_hash !== "string" ||
      value.trusted_hash !== move.expectedTrustedHash ||
      (Object.hasOwn(value, "enabled") && typeof value.enabled !== "boolean")
    ) {
      throw unsafeHookTrustCoordinateMigration(
        moves,
        `trusted_hash or metadata for ${JSON.stringify(move.oldKey)} does not exactly match the current hook definition`,
      );
    }

    const line = inventory.source.lines[representation.start];
    const header = line === undefined ? undefined : parseTomlSourceTableHeader(line);
    if (!header || !hasOnlyManagedHookTrustStateField(header.parsed, move.oldKey)) {
      throw unsafeHookTrustCoordinateMigration(
        moves,
        `trust key ${JSON.stringify(move.oldKey)} is not represented by a standalone [hooks.state] table`,
      );
    }
    lineReplacements.set(
      representation.start,
      `[hooks.state."${escapeTomlBasicString(move.newKey)}"]`,
    );
    keyRewrites.push({
      oldKey: move.oldKey,
      newKey: move.newKey,
      trustedHash: value.trusted_hash,
    });
  }

  if (lineReplacements.size === 0) return { config, keyRewrites };
  const eol = config.includes("\r\n") ? "\r\n" : "\n";
  const lines = [...inventory.source.lines];
  for (const [lineIndex, replacement] of lineReplacements) {
    lines[lineIndex] = replacement;
  }
  return { config: lines.join(eol), keyRewrites };
}

/**
 * Removes only proof-owned managed trust entries before validating and applying
 * foreign hook coordinate moves. This keeps setup, uninstall, and doctor on the
 * same collision-checking path while preserving unknown destination trust.
 */
export function migrateManagedCodexHookTrustStateCoordinatesAfterRemovingManaged(
  config: string,
  moves: readonly ManagedCodexHookCoordinateMove[],
  options: {
    managedTrustState?: Record<string, ManagedCodexHookTrustState>;
    priorManagedHookTrustState?: Record<string, ManagedCodexHookTrustState>;
  } = {},
): ManagedCodexHookTrustStateCoordinateMigration {
  const configWithoutManagedTrust = stripManagedCodexHookTrustState(config, options);
  return migrateManagedCodexHookTrustStateCoordinates(
    configWithoutManagedTrust,
    moves,
  );
}

function isExactlyManagedHookTrustStateValue(
  value: unknown,
  expectedHashes: ReadonlySet<string>,
): boolean {
  return isPlainTomlRecord(value) &&
    Object.keys(value).length === 1 &&
    Object.hasOwn(value, "trusted_hash") &&
    typeof value.trusted_hash === "string" &&
    expectedHashes.has(value.trusted_hash);
}

function managedMarkerTrustStateConflicts(
  source: TomlSourceLexicalAnalysis,
  representations: ReadonlyMap<string, readonly ManagedHookTrustStateSourceRepresentation[]>,
  managedMarkerRanges: readonly SourceSpan[],
  markerContainedHooksStateSpans: readonly SourceSpan[],
  invalidMarkerContainedHooksStateSpans: readonly SourceSpan[],
  parsedStatementSpans: readonly SourceSpan[],
  parsedAssignmentSpans: readonly SourceSpan[],
  expectations: ManagedHookTrustStateExpectations,
): Set<string> {
  const conflicts = new Set<string>();
  const isInsideManagedMarkerRange = (span: SourceSpan): boolean =>
    managedMarkerRanges.some((range) => span.start > range.start && span.end <= range.end);
  if (invalidMarkerContainedHooksStateSpans.some(isInsideManagedMarkerRange) ||
    hasUnprovenManagedMarkerHooksStateSyntax(
      source,
      managedMarkerRanges,
      [...markerContainedHooksStateSpans, ...parsedStatementSpans],
      parsedAssignmentSpans,
    )) {
    conflicts.add("marker-contained hooks.state");
  }

  for (const [key, sourceRepresentations] of representations) {
    for (const representation of sourceRepresentations) {
      if (!isInsideManagedMarkerRange(representation)) continue;
      if (isForeignHookTrustCoordinateBeyondManagedFamily(expectations, key)) continue;
      const expectedHashes = expectedManagedHookTrustHashes(
        expectations,
        key,
        true,
      );
      const isExactOwnedRepresentation = expectedHashes !== undefined &&
        representation.stateEntryCount === 1 &&
        !representation.hasComment &&
        representation.hasExactSemanticScope &&
        isExactlyManagedHookTrustStateValue(representation.value, expectedHashes);
      if (
        !source.isUnambiguous ||
        (!isExactOwnedRepresentation && !isExactOmxPluginHookTrustRepresentation(key, representation))
      ) {
        conflicts.add(key);
      }
    }
  }
  return conflicts;
}

function removeManagedHookTrustStateFences(
  source: TomlSourceLexicalAnalysis,
  removed: Set<number>,
  preservedForeignTrustSpans: readonly SourceSpan[],
): void {
  const { lines } = source;
  for (let start = 0; start < lines.length; start += 1) {
    if (
      !source.lineStartsOutsideMultiline[start] ||
      lines[start]?.trim() !== OMX_HOOK_TRUST_START_MARKER
    ) continue;
    const end = lines.findIndex(
      (line, index) =>
        index > start &&
        source.lineStartsOutsideMultiline[index] &&
        line.trim() === OMX_HOOK_TRUST_END_MARKER,
    );
    if (end === -1) continue;

    let onlyOwnedMarkerContent = true;
    for (let index = start + 1; index < end; index += 1) {
      const trimmed = lines[index]!.trim();
      if (
        removed.has(index) ||
        trimmed.length === 0 ||
        trimmed === OMX_HOOK_TRUST_START_MARKER ||
        trimmed === "# Trusts only setup-managed native hook wrappers." ||
        preservedForeignTrustSpans.some((span) => span.start <= index && index < span.end)
      ) continue;
      onlyOwnedMarkerContent = false;
      break;
    }
    if (!onlyOwnedMarkerContent) continue;

    removed.add(end);
    for (let index = start; index < end; index += 1) {
      if (lines[index]?.trim() === OMX_HOOK_TRUST_START_MARKER) removed.add(index);
    }
    for (let index = start + 1; index < end; index += 1) {
      if (lines[index]?.trim() === "# Trusts only setup-managed native hook wrappers.") {
        removed.add(index);
      }
    }
    start = end;
  }
}

function stripProofManagedCodexHookTrustStateTables(
  config: string,
  expectations: ManagedHookTrustStateExpectations,
): HookTrustStateStripResult {
  const {
    source,
    representations,
    managedMarkerRanges,
    markerContainedHooksStateSpans,
    invalidMarkerContainedHooksStateSpans,
    parsedStatementSpans,
    parsedAssignmentSpans,
  } = collectManagedHookTrustStateSourceRepresentations(config);
  const preservedConflictKeys = managedMarkerTrustStateConflicts(
    source,
    representations,
    managedMarkerRanges,
    markerContainedHooksStateSpans,
    invalidMarkerContainedHooksStateSpans,
    parsedStatementSpans,
    parsedAssignmentSpans,
    expectations,
  );
  if (!source.isUnambiguous) {
    return { config, preservedConflictKeys };
  }
  const { lines } = source;
  const removals = new Map<string, SourceSpan>();
  const parsedConfigState = tomlHooksStateEntries(safeParseToml(config));

  for (const key of Object.keys(parsedConfigState ?? {})) {
    if (expectations.has(key) && !representations.has(key)) {
      preservedConflictKeys.add(key);
    }
  }

  for (const [key, sourceRepresentations] of representations) {
    const isExactOwnedRepresentation = (
      representation: ManagedHookTrustStateSourceRepresentation,
    ): boolean => {
      const expectedHashes = expectedManagedHookTrustHashes(
        expectations,
        key,
        representation.insideManagedMarkerBlock,
      );
      return (
        expectedHashes !== undefined &&
        representation.stateEntryCount === 1 &&
        !representation.hasComment &&
        representation.hasExactSemanticScope &&
        isExactlyManagedHookTrustStateValue(representation.value, expectedHashes)
      ) || isExactOmxPluginHookTrustRepresentation(key, representation);
    };
    if (!sourceRepresentations.some((representation) =>
      expectedManagedHookTrustHashes(
        expectations,
        key,
        representation.insideManagedMarkerBlock,
      ) !== undefined || isExactOmxPluginHookTrustRepresentation(key, representation)
    )) continue;
    const mayRemoveAll = sourceRepresentations.length === 1
      ? isExactOwnedRepresentation(sourceRepresentations[0]!)
      : sourceRepresentations.every(
        (representation) =>
          representation.insideManagedMarkerBlock &&
          isExactOwnedRepresentation(representation),
      );
    if (!mayRemoveAll) {
      preservedConflictKeys.add(key);
      continue;
    }
    for (const representation of sourceRepresentations) {
      removals.set(`${representation.start}:${representation.end}`, {
        start: representation.start,
        end: representation.end,
      });
    }
  }

  if (removals.size === 0) {
    return { config, preservedConflictKeys };
  }

  const removed = new Set<number>();
  for (const range of removals.values()) {
    for (let index = range.start; index < range.end; index += 1) {
      removed.add(index);
    }
  }
  const preservedForeignTrustSpans = [...representations].flatMap(([key, entries]) =>
    isForeignHookTrustCoordinateBeyondManagedFamily(expectations, key)
      ? entries
        .filter((entry) => entry.insideManagedMarkerBlock)
        .map(({ start, end }) => ({ start, end }))
      : []
  );
  removeManagedHookTrustStateFences(
    source,
    removed,
    preservedForeignTrustSpans,
  );
  return {
    config: lines.filter((_, index) => !removed.has(index)).join("\n").trimEnd(),
    preservedConflictKeys,
  };
}

function stripManagedCodexHookTrustStateForRefresh(
  config: string,
  priorManagedTrustState: ManagedCodexHookTrustStateMap | undefined,
  finalManagedTrustState: ManagedCodexHookTrustStateMap,
): HookTrustStateStripResult {
  return stripProofManagedCodexHookTrustStateTables(
    config,
    managedHookTrustStateExpectations(priorManagedTrustState, finalManagedTrustState),
  );
}

function rejectManagedCodexHookTrustStateConflicts(
  conflicts: ReadonlySet<string>,
): void {
  if (conflicts.size === 0) return;

  const keys = [...conflicts].sort((left, right) => left.localeCompare(right));
  throw new ManagedCodexHooksPlanError(
    "managed_trust_key_conflict",
    `Refusing to replace existing Codex hook trust state for ${keys.join(", ")}. Remove or reconcile the conflicting [hooks.state] entry before running setup.`,
    { keys },
  );
}

export function stripManagedCodexHookTrustState(
  config: string,
  options: {
    managedTrustState?: ManagedCodexHookTrustStateMap;
    priorManagedHookTrustState?: ManagedCodexHookTrustStateMap;
  } = {},
): string {
  const stripped = stripManagedCodexHookTrustStateForRefresh(
    config,
    options.priorManagedHookTrustState,
    options.managedTrustState ?? {},
  );
  rejectManagedCodexHookTrustStateConflicts(stripped.preservedConflictKeys);
  return stripped.config;
}

function renderManagedCodexHookTrustToml(
  managedTrustState: ManagedCodexHookTrustStateMap,
): string {
  return Object.entries(managedTrustState)
    .sort(([left], [right]) => left.localeCompare(right))
    .flatMap(([key, hookState]) => [
      `[hooks.state."${escapeTomlBasicString(key)}"]`,
      `trusted_hash = "${escapeTomlBasicString(hookState.trusted_hash)}"`,
      "",
    ])
    .join("\n")
    .trimEnd();
}

function identicalLegacyHookTrustStateEntry(
  existing: unknown,
  expected: CodexHooksJsonTrustStateEntry,
): boolean {
  if (!isPlainTomlRecord(existing)) return false;
  if (
    !Object.hasOwn(existing, "trusted_hash") ||
    typeof existing.trusted_hash !== "string" ||
    existing.trusted_hash !== expected.trusted_hash ||
    Object.keys(existing).some((key) => key !== "trusted_hash" && key !== "enabled")
  ) {
    return false;
  }
  return Object.hasOwn(existing, "enabled") === Object.hasOwn(expected, "enabled") &&
    existing.enabled === expected.enabled;
}

function legacyHookTrustStateConflict(keys: readonly string[], reason?: string): never {
  throw new ManagedCodexHooksPlanError(
    "managed_trust_key_conflict",
    `Refusing to migrate legacy Codex hook trust state into conflicting config.toml entries for ${keys.join(", ")}.`,
    { keys: [...keys], ...(reason ? { reason } : {}) },
  );
}

function appendLegacyHookTrustState(
  config: string,
  legacyTrustState: Record<string, CodexHooksJsonTrustStateEntry> | undefined,
): string {
  if (!legacyTrustState || Object.keys(legacyTrustState).length === 0) {
    return config;
  }

  const parsed = safeParseToml(config);
  const keys = Object.keys(legacyTrustState).sort((left, right) => left.localeCompare(right));
  if (!parsed) legacyHookTrustStateConflict(keys, "config_parse_failure");
  const hooks = parsed.hooks;
  if (hooks !== undefined && !isPlainTomlRecord(hooks)) {
    legacyHookTrustStateConflict(keys, "hooks_table_invalid");
  }
  const hookState = isPlainTomlRecord(hooks) ? hooks.state : undefined;
  if (hookState !== undefined && !isPlainTomlRecord(hookState)) {
    legacyHookTrustStateConflict(keys, "hooks_state_table_invalid");
  }
  const existingTrustState = isPlainTomlRecord(hookState) ? hookState : {};
  const entriesToAppend = Object.entries(legacyTrustState)
    .filter(([key]) => !Object.hasOwn(existingTrustState, key));
  const conflictingKeys = Object.entries(legacyTrustState)
    .filter(([key, expected]) =>
      Object.hasOwn(existingTrustState, key) &&
      !identicalLegacyHookTrustStateEntry(existingTrustState[key], expected)
    )
    .map(([key]) => key)
    .sort((left, right) => left.localeCompare(right));
  if (conflictingKeys.length > 0) legacyHookTrustStateConflict(conflictingKeys);
  const trustToml = entriesToAppend
    .sort(([left], [right]) => left.localeCompare(right))
    .flatMap(([key, state]) => [
      `[hooks.state."${escapeTomlBasicString(key)}"]`,
      `trusted_hash = "${escapeTomlBasicString(state.trusted_hash)}"`,
      ...(typeof state.enabled === "boolean" ? [`enabled = ${state.enabled}`] : []),
      "",
    ])
    .join("\n")
    .trimEnd();
  if (!trustToml) return config;

  const base = config.trimEnd();
  return [
    base,
    base ? "" : null,
    "# Migrated from legacy hooks.json state; kept in Codex config.toml because Codex 0.140 rejects top-level hooks.json state.",
    trustToml,
    "",
  ].filter((line): line is string => line !== null).join("\n");
}

function managedCodexHookOptionsFromMergeOptions(
  options: MergeOptions,
): ManagedCodexHookOptions {
  return {
    codexHomeDir: options.codexHomeDir,
    platform: options.hookCommandPlatform,
    hooksContent: options.codexHooksContent,
  };
}

function buildManagedCodexHookTrustStateForConfig(
  codexHooksFile: string | undefined,
  pkgRoot: string,
  options: ManagedCodexHookOptions = {},
  precomputedTrustState?: ManagedCodexHookTrustStateMap,
): ManagedCodexHookTrustStateMap {
  if (precomputedTrustState) return precomputedTrustState;
  if (!codexHooksFile) return {};
  return buildManagedCodexHookTrustState(codexHooksFile, pkgRoot, options);
}

export function upsertManagedCodexHookTrustState(
  config: string,
  pkgRoot: string,
  codexHooksFile: string | undefined,
  options: ManagedCodexHookOptions & {
    managedTrustState?: ManagedCodexHookTrustStateMap;
    priorManagedHookTrustState?: ManagedCodexHookTrustStateMap;
    legacyHookTrustState?: Record<string, CodexHooksJsonTrustStateEntry>;
  } = {},
): string {
  const managedTrustState = buildManagedCodexHookTrustStateForConfig(
    codexHooksFile,
    pkgRoot,
    options,
    options.managedTrustState,
  );
  const strippedResult = stripManagedCodexHookTrustStateForRefresh(
    config,
    options.priorManagedHookTrustState,
    managedTrustState,
  );
  rejectManagedCodexHookTrustStateConflicts(
    strippedResult.preservedConflictKeys,
  );
  const stripped = strippedResult.config.trimEnd();
  const hookTrustToml = renderManagedCodexHookTrustToml(managedTrustState);
  if (!hookTrustToml) {
    return appendLegacyHookTrustState(
      `${stripped}\n`,
      options.legacyHookTrustState,
    );
  }
  return appendLegacyHookTrustState(
    [
      stripped,
      "",
      OMX_HOOK_TRUST_START_MARKER,
      "# Trusts only setup-managed native hook wrappers.",
      hookTrustToml,
      OMX_HOOK_TRUST_END_MARKER,
      "",
    ].filter((line, index) => index !== 0 || line.length > 0).join("\n"),
    options.legacyHookTrustState,
  );
}

export function upsertPluginModeRuntimeFeatureFlags(
  config: string,
  codexHookFeatureFlag: CodexHookFeatureFlag = DEFAULT_CODEX_HOOK_FEATURE_FLAG,
  options: {
    pluginScopedHooks?: boolean;
    pluginHookFeatureFlag?: CodexPluginHookFeatureFlag;
    preserveNativeHooks?: boolean;
  } = {},
): string {
  const lines = config.split(/\r?\n/);
  const featuresStart = lines.findIndex((line) =>
    /^\s*\[features\]\s*$/.test(line),
  );
  const pluginHookFeatureFlag = options.pluginHookFeatureFlag ?? CODEX_PLUGIN_SCOPED_HOOKS_FEATURE_FLAG;
  const preserveNativeHooks = options.preserveNativeHooks && pluginHookFeatureFlag !== codexHookFeatureFlag;
  const hookFeatureFlagLine = options.pluginScopedHooks
    ? `${pluginHookFeatureFlag} = true`
    : formatCodexHookFeatureFlagLine(codexHookFeatureFlag);

  if (featuresStart < 0) {
    const base = config.trimEnd();
    const featureBlock = [
      "[features]",
      hookFeatureFlagLine,
      ...(options.pluginScopedHooks && preserveNativeHooks
        ? [formatCodexHookFeatureFlagLine(codexHookFeatureFlag)]
        : []),
      "goals = true",
      "",
    ].join("\n");
    if (base.length === 0) {
      return featureBlock;
    }
    return `${base}\n${featureBlock}`;
  }

  let sectionEnd = lines.length;
  for (let i = featuresStart + 1; i < lines.length; i++) {
    if (/^\s*\[\[?[^\]]+\]?\]\s*$/.test(lines[i])) {
      sectionEnd = i;
      break;
    }
  }

  // Remove the misspelled singular flag from unreleased PR builds before
  // upserting the supported plural Codex feature flag.
  for (let i = sectionEnd - 1; i > featuresStart; i--) {
    if (/^\s*goal\s*=/.test(lines[i])) {
      lines.splice(i, 1);
      sectionEnd -= 1;
    }
  }

  if (options.pluginScopedHooks) {
    ({ sectionEnd } = upsertPluginScopedHookFeatureFlagInSection(
      lines,
      featuresStart,
      sectionEnd,
      pluginHookFeatureFlag,
    ));
    if (preserveNativeHooks) {
      ({ sectionEnd } = upsertCodexHookFeatureFlagInSection(
        lines,
        featuresStart,
        sectionEnd,
        codexHookFeatureFlag,
      ));
    }
  } else {
    ({ sectionEnd } = upsertCodexHookFeatureFlagInSection(
      lines,
      featuresStart,
      sectionEnd,
      codexHookFeatureFlag,
    ));
  }

  let goalsIdx = -1;
  for (let i = featuresStart + 1; i < sectionEnd; i++) {
    if (/^\s*goals\s*=/.test(lines[i])) {
      goalsIdx = i;
    }
  }
  if (goalsIdx >= 0) {
    lines[goalsIdx] = "goals = true";
  } else {
    lines.splice(sectionEnd, 0, "goals = true");
  }

  return lines.join("\n");
}
interface TomlTableRange {
  start: number;
  end: number;
}

function findTomlTableRange(
  lines: string[],
  headerPattern: RegExp,
): TomlTableRange | undefined {
  const start = lines.findIndex((line) => headerPattern.test(line));
  if (start < 0) return undefined;

  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (/^\s*\[\[?[^\]]+\]?\]\s*$/.test(lines[i])) {
      end = i;
      break;
    }
  }

  return { start, end };
}

function tomlAssignmentKey(line: string): string | undefined {
  return line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=/)?.[1];
}

interface TomlTableEntryRange {
  key?: string;
  start: number;
  end: number;
}

function findTomlTableEntryRanges(
  lines: string[],
  start: number,
  end: number,
): TomlTableEntryRange[] {
  const ranges: TomlTableEntryRange[] = [];
  let index = start;

  while (index < end) {
    const key = tomlAssignmentKey(lines[index]);
    if (key === undefined) {
      ranges.push({ start: index, end: index + 1 });
      index += 1;
      continue;
    }

    let entryEnd = index + 1;
    while (
      !parseStandaloneToml(lines.slice(index, entryEnd).join("\n")) &&
      entryEnd < end
    ) {
      entryEnd += 1;
    }

    ranges.push({ key, start: index, end: entryEnd });
    index = entryEnd;
  }

  return ranges;
}

function collectTomlTableKeyEntries(
  lines: string[],
  range: TomlTableRange,
): { key: string; lines: string[] }[] {
  return findTomlTableEntryRanges(lines, range.start + 1, range.end)
    .filter(
      (
        entry,
      ): entry is TomlTableEntryRange & { key: string } =>
        entry.key !== undefined,
    )
    .map((entry) => ({
      key: entry.key,
      lines: lines.slice(entry.start, entry.end),
    }));
}

function stripTomlTableKey(
  lines: string[],
  headerPattern: RegExp,
  keyName: string,
): string[] {
  const range = findTomlTableRange(lines, headerPattern);
  if (!range) return lines;

  const filtered = [...lines];
  const entries = findTomlTableEntryRanges(
    filtered,
    range.start + 1,
    range.end,
  );
  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = entries[i];
    if (entry.key === keyName) {
      filtered.splice(entry.start, entry.end - entry.start);
    }
  }

  const newRange = findTomlTableRange(filtered, headerPattern);
  if (!newRange) return filtered;

  const sectionContent = filtered.slice(newRange.start + 1, newRange.end);
  if (sectionContent.every((line) => line.trim() === "")) {
    filtered.splice(newRange.start, newRange.end - newRange.start);
  }

  return filtered;
}

function upsertEnvSettings(config: string): string {
  const lines = config.split(/\r?\n/);
  const legacyEnvRange = findTomlTableRange(lines, /^\s*\[env\]\s*$/);
  const legacyEnvEntries =
    legacyEnvRange === undefined
      ? []
      : collectTomlTableKeyEntries(lines, legacyEnvRange);

  if (legacyEnvRange !== undefined) {
    lines.splice(
      legacyEnvRange.start,
      legacyEnvRange.end - legacyEnvRange.start,
    );
  }

  const shellEnvSetRange = findTomlTableRange(
    lines,
    /^\s*\[shell_environment_policy\.set\]\s*$/,
  );
  if (shellEnvSetRange === undefined) {
    const base = lines.join("\n").trimEnd();
    const envLines = legacyEnvEntries.flatMap((entry) => entry.lines);
    if (
      legacyEnvEntries.every(
        (entry) => entry.key !== OMX_EXPLORE_CMD_ENV,
      )
    ) {
      envLines.push(
        `${OMX_EXPLORE_CMD_ENV} = "${OMX_EXPLORE_ROUTING_DEFAULT}"`,
      );
    }
    const envBlock = [
      "[shell_environment_policy.set]",
      ...envLines,
      "",
    ].join("\n");
    if (base.length === 0) return envBlock;
    return `${base}\n\n${envBlock}`;
  }

  const shellEnvKeys = new Set<string>();
  for (let i = shellEnvSetRange.start + 1; i < shellEnvSetRange.end; i++) {
    const key = tomlAssignmentKey(lines[i]);
    if (key !== undefined) shellEnvKeys.add(key);
  }

  const linesToInsert: string[] = [];
  for (const entry of legacyEnvEntries) {
    if (!shellEnvKeys.has(entry.key)) {
      linesToInsert.push(...entry.lines);
      shellEnvKeys.add(entry.key);
    }
  }

  if (!shellEnvKeys.has(OMX_EXPLORE_CMD_ENV)) {
    linesToInsert.push(
      `${OMX_EXPLORE_CMD_ENV} = "${OMX_EXPLORE_ROUTING_DEFAULT}"`,
    );
  }

  if (linesToInsert.length > 0) {
    lines.splice(shellEnvSetRange.end, 0, ...linesToInsert);
  }

  return lines.join("\n");
}

/**
 * Remove OMX-owned feature flags from the [features] section.
 * If `preserveMultiAgent` is set, retain multi_agent unchanged.
 * If the section becomes empty after removal, remove the section header too.
 */
export function stripOmxFeatureFlags(
  config: string,
  options: { preserveMultiAgent?: boolean } = {},
): string {
  const lines = config.split(/\r?\n/);
  const featuresStart = lines.findIndex((line) =>
    /^\s*\[features\]\s*$/.test(line),
  );

  if (featuresStart < 0) return config;

  let sectionEnd = lines.length;
  for (let i = featuresStart + 1; i < lines.length; i++) {
    if (/^\s*\[\[?[^\]]+\]?\]\s*$/.test(lines[i])) {
      sectionEnd = i;
      break;
    }
  }

  const omxFlags = [
    ...(options.preserveMultiAgent ? [] : ["multi_agent"]),
    "child_agents_md",
    "hooks",
    "codex_hooks",
    "plugin_hooks",
    "goals",
    "goal",
    "collab",
  ];
  const filtered: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (i > featuresStart && i < sectionEnd) {
      const isOmxFlag = omxFlags.some((f) =>
        new RegExp(`^\\s*${f}\\s*=`).test(lines[i]),
      );
      if (isOmxFlag) continue;
    }
    filtered.push(lines[i]);
  }

  // If [features] section is now empty, remove the header too
  const newFeaturesStart = filtered.findIndex((l) =>
    /^\s*\[features\]\s*$/.test(l),
  );
  if (newFeaturesStart >= 0) {
    let newSectionEnd = filtered.length;
    for (let i = newFeaturesStart + 1; i < filtered.length; i++) {
      if (/^\s*\[\[?[^\]]+\]?\]\s*$/.test(filtered[i])) {
        newSectionEnd = i;
        break;
      }
    }
    const sectionContent = filtered.slice(newFeaturesStart + 1, newSectionEnd);
    if (sectionContent.every((l) => l.trim() === "")) {
      filtered.splice(newFeaturesStart, newSectionEnd - newFeaturesStart);
    }
  }

  return filtered.join("\n");
}

/**
 * Preserve native Codex hook enablement without re-adding other OMX feature
 * flags. Used by uninstall when user-owned hooks remain in hooks.json.
 */
export function upsertCodexHooksFeatureFlag(
  config: string,
  codexHookFeatureFlag: CodexHookFeatureFlag = DEFAULT_CODEX_HOOK_FEATURE_FLAG,
): string {
  const lines = config.split(/\r?\n/);
  const featuresStart = lines.findIndex((line) =>
    /^\s*\[features\]\s*$/.test(line),
  );
  const hookFeatureFlagLine = formatCodexHookFeatureFlagLine(
    codexHookFeatureFlag,
  );

  if (featuresStart < 0) {
    const base = config.trimEnd();
    const featureBlock = ["[features]", hookFeatureFlagLine, ""].join("\n");
    return base.length === 0 ? featureBlock : `${base}\n${featureBlock}`;
  }

  let sectionEnd = lines.length;
  for (let i = featuresStart + 1; i < lines.length; i++) {
    if (/^\s*\[\[?[^\]]+\]?\]\s*$/.test(lines[i])) {
      sectionEnd = i;
      break;
    }
  }

  upsertCodexHookFeatureFlagInSection(
    lines,
    featuresStart,
    sectionEnd,
    codexHookFeatureFlag,
  );

  return lines.join("\n");
}

export function stripOmxEnvSettings(config: string): string {
  let lines = config.split(/\r?\n/);
  lines = stripTomlTableKey(lines, /^\s*\[env\]\s*$/, OMX_EXPLORE_CMD_ENV);
  lines = stripTomlTableKey(
    lines,
    /^\s*\[shell_environment_policy\.set\]\s*$/,
    OMX_EXPLORE_CMD_ENV,
  );
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// Orphaned OMX table sections (no marker block)
// ---------------------------------------------------------------------------

function isOmxFirstPartyMcpSection(tableName: string): boolean {
  const match = tableName.match(/^mcp_servers\.(?:"([^"]+)"|([A-Za-z0-9_-]+))$/);
  const name = match?.[1] ?? match?.[2];
  return Boolean(
    name &&
      ((OMX_FIRST_PARTY_MCP_SERVER_NAMES as readonly string[]).includes(name) ||
        name === "omx_team_run"),
  );
}


/**
 * Strip first-party OMX MCP table sections that exist outside the marker block.
 * This covers legacy configs that were written before markers were added,
 * or configs where the marker was accidentally removed.
 */
function stripOrphanedOmxSections(config: string): string {
  const lines = config.split(/\r?\n/);
  const result: string[] = [];

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const tableMatch = line.match(/^\s*\[([^\]]+)\]\s*$/);

    if (tableMatch) {
      const tableName = tableMatch[1];
      // Note: [tui] is NOT stripped here because it could be user-owned.
      // The marker-based stripExistingOmxBlocks already handles [tui]
      // when it lives inside the OMX marker block.
      const isOmxSection = isOmxFirstPartyMcpSection(tableName);

      if (isOmxSection) {
        // Remove preceding OMX comment lines and blank lines
        while (result.length > 0) {
          const last = result[result.length - 1];
          if (last.trim() === "" || /^#\s*(OMX|oh-my-codex)/i.test(last)) {
            result.pop();
          } else {
            break;
          }
        }

        // Skip table header + all key=value / comment / blank lines until next section
        i++;
        while (i < lines.length && !/^\s*\[/.test(lines[i])) {
          i++;
        }
        continue;
      }
    }

    result.push(line);
    i++;
  }

  return result.join("\n");
}

export function hasFirstPartyOmxMcpRegistrations(config: string): boolean {
  const firstPartyNames = new Set<string>([
    ...OMX_FIRST_PARTY_MCP_SERVER_NAMES,
    "omx_team_run",
  ]);
  for (const line of config.split(/\r?\n/)) {
    const match = line.match(/^\s*\[mcp_servers\.(?:"([^"]+)"|([A-Za-z0-9_-]+))\]\s*$/);
    const name = match?.[1] ?? match?.[2];
    if (name && firstPartyNames.has(name)) return true;
  }
  return false;
}

export function extractFirstPartyOmxMcpSections(config: string): string {
  const lines = config.split(/\r?\n/);
  const sections: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const tableMatch = lines[i].match(/^\s*\[([^\]]+)\]\s*$/);
    if (!tableMatch || !isOmxFirstPartyMcpSection(tableMatch[1])) {
      i += 1;
      continue;
    }

    const sectionLines: string[] = [];
    sectionLines.push(lines[i]);
    i += 1;
    while (i < lines.length && !/^\s*\[/.test(lines[i])) {
      sectionLines.push(lines[i]);
      i += 1;
    }
    sections.push(sectionLines.join("\n").trimEnd());
  }

  return sections.filter(Boolean).join("\n\n");
}

export function stripFirstPartyOmxMcpSections(config: string): string {
  const lines = config.split(/\r?\n/);
  const result: string[] = [];

  for (let index = 0; index < lines.length; ) {
    const tableMatch = lines[index].match(/^\s*\[([^\]]+)\]\s*$/);
    if (tableMatch && isOmxFirstPartyMcpSection(tableMatch[1])) {
      index += 1;
      while (index < lines.length && !/^\s*\[/.test(lines[index])) {
        index += 1;
      }
      continue;
    }

    result.push(lines[index]);
    index += 1;
  }

  return result.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd();
}

function extractCustomizedTuiSectionsFromOmxBlocks(config: string): string[] {
  const sections: string[] = [];
  let searchStart = 0;

  while (true) {
    const markerIdx = config.indexOf(OMX_CONFIG_MARKER, searchStart);
    if (markerIdx < 0) break;

    const endIdx = config.indexOf(OMX_CONFIG_END_MARKER, markerIdx);
    if (endIdx < 0) break;

    const blockLines = config.slice(markerIdx, endIdx).split(/\r?\n/);

    for (let i = 0; i < blockLines.length; i++) {
      if (!/^\s*\[tui\]\s*$/.test(blockLines[i])) continue;

      const tuiLines = [blockLines[i].trim()];
      let hasCustomizedStatusLine = false;
      let lastNonBlankBeforeStatusLine: string | undefined;

      for (let j = i + 1; j < blockLines.length; j++) {
        if (/^\s*\[\[?[^\]]+\]?\]\s*$/.test(blockLines[j])) break;

        const trimmed = blockLines[j].trim();
        if (!trimmed) continue;

        tuiLines.push(trimmed);
        if (/^status_line\s*=/.test(trimmed)) {
          // OMX-managed when:
          //   1. Preceded by the managed-status-line marker AND the value is
          //      a known OMX preset literal (post-marker installs). If the
          //      marker is present but the value isn't a preset, the user
          //      edited the value and left the marker — treat as customized.
          //   2. No marker but the value byte-matches the legacy seven-field
          //      default (pre-marker installs only ever shipped focused).
          // Anything else inside an OMX-marker block is treated as a user
          // customization and preserved across rebuild.
          const hasMarker =
            lastNonBlankBeforeStatusLine === OMX_MANAGED_STATUS_LINE_MARKER;
          const matchesPreset = OMX_PRESET_STATUS_LINE_VALUES.has(trimmed);
          const isManagedByMarker = hasMarker && matchesPreset;
          const isManagedByLegacyValue =
            !hasMarker && trimmed === LEGACY_OMX_STATUS_LINE;
          if (!isManagedByMarker && !isManagedByLegacyValue) {
            hasCustomizedStatusLine = true;
          }
        }
        lastNonBlankBeforeStatusLine = trimmed;
      }

      if (hasCustomizedStatusLine) {
        sections.push(tuiLines.join("\n"));
      }
    }

    searchStart = endIdx + OMX_CONFIG_END_MARKER.length;
  }

  return sections;
}

function upsertTuiStatusLine(
  config: string,
  preset: HudPreset = DEFAULT_STATUS_LINE_PRESET,
  options: { forceStatusLinePreset?: boolean } = {},
): {
  cleaned: string;
  hadExistingTui: boolean;
} {
  const lines = config.split(/\r?\n/);
  const sections: Array<{ start: number; end: number }> = [];

  for (let i = 0; i < lines.length; i++) {
    if (!/^\s*\[tui\]\s*$/.test(lines[i])) continue;

    let end = lines.length;
    for (let j = i + 1; j < lines.length; j++) {
      if (/^\s*\[\[?[^\]]+\]?\]\s*$/.test(lines[j])) {
        end = j;
        break;
      }
    }
    sections.push({ start: i, end });
    i = end - 1;
  }

  if (sections.length === 0) {
    return { cleaned: config, hadExistingTui: false };
  }

  const preservedKeyLines: string[] = [];
  const seenKeys = new Set<string>();
  let preservedStatusLine: string | undefined;

  for (const section of sections) {
    let lastNonBlankBeforeStatusLine: string | undefined;

    for (let i = section.start + 1; i < section.end; i++) {
      const line = lines[i];
      const trimmed = line.trim();
      if (!trimmed) continue;
      if (trimmed.startsWith("#")) {
        lastNonBlankBeforeStatusLine = trimmed;
        continue;
      }

      const keyMatch = trimmed.match(/^([A-Za-z0-9_-]+)\s*=/);
      if (!keyMatch) {
        lastNonBlankBeforeStatusLine = trimmed;
        continue;
      }

      const key = keyMatch[1];
      
      // Accumulate all lines of the entry (handles multi-line arrays and values)
      const entryLines = [trimmed];
      while (
        !parseStandaloneToml(entryLines.join("\n")) &&
        i + 1 < section.end
      ) {
        i += 1;
        entryLines.push(lines[i].trim());
      }
      const entryContent = entryLines.join("\n");
      
      if (key === "status_line") {
        const hasMarker =
          lastNonBlankBeforeStatusLine === OMX_MANAGED_STATUS_LINE_MARKER;
        const isManagedByMarker =
          hasMarker && OMX_PRESET_STATUS_LINE_VALUES.has(entryContent);
        const isManagedByLegacyValue =
          !hasMarker && entryContent === LEGACY_OMX_STATUS_LINE;
        const isOmxManagedStatusLine =
          isManagedByMarker || isManagedByLegacyValue;

        if (!options.forceStatusLinePreset || !isOmxManagedStatusLine) {
          preservedStatusLine ??= entryContent;
        }
        lastNonBlankBeforeStatusLine = entryContent;
        continue;
      }
      if (seenKeys.has(key)) {
        lastNonBlankBeforeStatusLine = entryContent;
        continue;
      }
      seenKeys.add(key);
      preservedKeyLines.push(entryContent);
      lastNonBlankBeforeStatusLine = entryContent;
    }
  }

  // When OMX is supplying the status_line (no user-preserved value),
  // emit the managed-status-line marker comment alongside it so the
  // customized-section detector can unambiguously tell our writes apart
  // from a user edit on the next merge.
  const mergedSection = preservedStatusLine
    ? ["[tui]", ...preservedKeyLines, preservedStatusLine]
    : [
        "[tui]",
        ...preservedKeyLines,
        OMX_MANAGED_STATUS_LINE_MARKER,
        statusLineForPreset(preset),
      ];
  const firstStart = sections[0].start;
  const rebuilt: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    const section = sections.find((candidate) => candidate.start === i);
    if (section) {
      if (i === firstStart) {
        if (rebuilt.length > 0 && rebuilt[rebuilt.length - 1].trim() !== "") {
          rebuilt.push("");
        }
        rebuilt.push(...mergedSection, "");
      }

      i = section.end - 1;
      continue;
    }

    rebuilt.push(lines[i]);
  }

  return {
    cleaned: rebuilt.join("\n").replace(/\n{3,}/g, "\n\n"),
    hadExistingTui: true,
  };
}
/**
 * Collapse duplicate `[tui]` tables to a single verbatim first table.
 *
 * The launch repair uses this instead of `upsertTuiStatusLine` so the first
 * table — including any surrounding OMX marker comments that precede the next
 * [table] header — is preserved byte-for-byte and no status line is injected.
 */
function dedupeTuiTables(config: string): string {
  const lines = config.split(/\r?\n/);
  const sections: Array<{ start: number; end: number }> = [];
  for (let i = 0; i < lines.length; i += 1) {
    if (!/^\s*\[tui\]\s*$/.test(lines[i])) continue;
    let end = lines.length;
    for (let j = i + 1; j < lines.length; j += 1) {
      if (/^\s*\[\[?[^\]]+\]?\]\s*$/.test(lines[j])) {
        end = j;
        break;
      }
      // The OMX block footer is comments, not a [table] header — stop before
      // it so dropping a trailing duplicate never swallows the end marker.
      if (lines[j].trim() === OMX_CONFIG_END_MARKER) {
        end = j;
        break;
      }
    }
    sections.push({ start: i, end });
    i = end - 1;
  }
  if (sections.length <= 1) return config;
  const droppedStarts = new Set(
    sections.slice(1).map((section) => section.start),
  );
  const rebuilt: string[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const dropped = sections.find((section) => section.start === i);
    if (dropped && droppedStarts.has(i)) {
      i = dropped.end - 1;
      continue;
    }
    rebuilt.push(lines[i]);
  }
  return rebuilt.join("\n").replace(/\n{3,}/g, "\n\n");
}

// ---------------------------------------------------------------------------
// OMX [table] sections block (appended at end of file)
// ---------------------------------------------------------------------------

export function stripExistingOmxBlocks(
  config: string,
  options: {
    managedTrustState?: ManagedCodexHookTrustStateMap;
    priorManagedHookTrustState?: ManagedCodexHookTrustStateMap;
  } = {},
): {
  cleaned: string;
  removed: number;
} {
  const inventory = collectManagedHookTrustStateSourceRepresentations(config);
  const { source } = inventory;
  const markerRanges = collectMarkerRanges(
    source,
    OMX_CONFIG_START_MARKER,
    OMX_CONFIG_END_MARKER,
    false,
    inventory.parsedAssignmentSpans,
  );
  if (markerRanges.length === 0) return { cleaned: config, removed: 0 };
  const conflicts = managedMarkerTrustStateConflicts(
    source,
    inventory.representations,
    markerRanges,
    inventory.markerContainedHooksStateSpans,
    inventory.invalidMarkerContainedHooksStateSpans,
    inventory.parsedStatementSpans,
    inventory.parsedAssignmentSpans,
    managedHookTrustStateExpectations(
      options.priorManagedHookTrustState,
      options.managedTrustState,
    ),
  );
  rejectManagedCodexHookTrustStateConflicts(conflicts);
  if (!source.isUnambiguous) return { cleaned: config, removed: 0 };

  const lines = sourceLines(config);
  if (markerRanges.some((range) => !lines[range.start] || !lines[range.end])) {
    return { cleaned: config, removed: 0 };
  }
  const removalRanges = markerRanges.map((range) => {
    const startLine = lines[range.start]!;
    const endLine = lines[range.end]!;
    const previousLine = lines[range.start - 1];
    const start = previousLine && /^# =+$/.test(previousLine.content.trim())
      ? previousLine.start
      : startLine.start;
    return { start, end: endLine.end };
  });

  const segments: string[] = [];
  let cursor = 0;
  for (const range of removalRanges) {
    segments.push(config.slice(cursor, range.start));
    cursor = range.end;
  }
  segments.push(config.slice(cursor));

  const cleaned = segments
    .map((segment, index) =>
      index === 0
        ? segment.trimEnd()
        : index === segments.length - 1
        ? segment.trimStart()
        : segment.trim()
    )
    .filter(Boolean)
    .join("\n\n");
  return { cleaned, removed: markerRanges.length };
}

export function stripExistingSharedMcpRegistryBlock(config: string): {
  cleaned: string;
  removed: number;
} {
  let cleaned = config;
  let removed = 0;

  while (true) {
    const markerIdx = cleaned.indexOf(SHARED_MCP_REGISTRY_MARKER);
    if (markerIdx < 0) break;

    let blockStart = cleaned.lastIndexOf("\n", markerIdx);
    blockStart = blockStart >= 0 ? blockStart + 1 : 0;

    const previousLineEnd = blockStart - 1;
    if (previousLineEnd >= 0) {
      const previousLineStart = cleaned.lastIndexOf("\n", previousLineEnd - 1);
      const previousLine = cleaned.slice(
        previousLineStart + 1,
        previousLineEnd,
      );
      if (/^# =+$/.test(previousLine.trim())) {
        blockStart = previousLineStart >= 0 ? previousLineStart + 1 : 0;
      }
    }

    let blockEnd = cleaned.length;
    const endIdx = cleaned.indexOf(SHARED_MCP_REGISTRY_END_MARKER, markerIdx);
    if (endIdx >= 0) {
      const endLineBreak = cleaned.indexOf("\n", endIdx);
      blockEnd = endLineBreak >= 0 ? endLineBreak + 1 : cleaned.length;
    }

    const before = cleaned.slice(0, blockStart).trimEnd();
    const after = cleaned.slice(blockEnd).trimStart();
    cleaned = [before, after].filter(Boolean).join("\n\n");
    removed += 1;
  }

  return { cleaned, removed };
}

function getExistingSharedMcpRegistryBlocks(config: string): string[] {
  const blocks: string[] = [];
  let cursor = 0;

  while (cursor < config.length) {
    const markerIdx = config.indexOf(SHARED_MCP_REGISTRY_MARKER, cursor);
    if (markerIdx < 0) break;

    let blockStart = config.lastIndexOf("\n", markerIdx);
    blockStart = blockStart >= 0 ? blockStart + 1 : 0;

    const previousLineEnd = blockStart - 1;
    if (previousLineEnd >= 0) {
      const previousLineStart = config.lastIndexOf("\n", previousLineEnd - 1);
      const previousLine = config.slice(previousLineStart + 1, previousLineEnd);
      if (/^# =+$/.test(previousLine.trim())) {
        blockStart = previousLineStart >= 0 ? previousLineStart + 1 : 0;
      }
    }

    let blockEnd = config.length;
    const endIdx = config.indexOf(SHARED_MCP_REGISTRY_END_MARKER, markerIdx);
    if (endIdx >= 0) {
      const endLineBreak = config.indexOf("\n", endIdx);
      blockEnd = endLineBreak >= 0 ? endLineBreak + 1 : config.length;
    }

    blocks.push(config.slice(blockStart, blockEnd));
    cursor = blockEnd;
  }

  return blocks;
}

export function extractSharedMcpRegistryServersFromConfig(config: string): {
  servers: UnifiedMcpRegistryServer[];
  sourcePath?: string;
} {
  const servers: UnifiedMcpRegistryServer[] = [];
  let sourcePath: string | undefined;

  for (const block of getExistingSharedMcpRegistryBlocks(config)) {
    sourcePath ??= block.match(/^# Source:\s*(.+?)\s*$/m)?.[1];

    let parsed: unknown;
    try {
      parsed = TOML.parse(block);
    } catch {
      continue;
    }

    if (!isRecord(parsed) || !isRecord(parsed.mcp_servers)) continue;

    for (const [name, value] of Object.entries(parsed.mcp_servers)) {
      if (!isRecord(value) || typeof value.command !== "string") continue;
      const args = Array.isArray(value.args)
        ? value.args.filter((arg): arg is string => typeof arg === "string")
        : [];
      const enabled =
        typeof value.enabled === "boolean" ? value.enabled : true;
      const timeoutCandidate =
        typeof value.startup_timeout_sec === "number"
          ? value.startup_timeout_sec
          : value.startupTimeoutSec;
      const startupTimeoutSec =
        typeof timeoutCandidate === "number" && Number.isFinite(timeoutCandidate)
          ? timeoutCandidate
          : undefined;

      servers.push({
        name,
        command: value.command,
        args,
        enabled,
        ...(startupTimeoutSec !== undefined ? { startupTimeoutSec } : {}),
      });
    }
  }

  return { servers, sourcePath };
}

function toMcpServerTableKey(name: string): string {
  if (/^[A-Za-z0-9_-]+$/.test(name)) {
    return `mcp_servers.${name}`;
  }
  return `mcp_servers."${escapeTomlString(name)}"`;
}

function configHasMcpServer(config: string, name: string): boolean {
  const tableName = toMcpServerTableKey(name).replace(
    /[.*+?^${}()|[\]\\]/g,
    "\\$&",
  );
  return new RegExp(`^\\s*\\[${tableName}\\]\\s*$`, "m").test(config);
}

function launcherCommandBasename(command: string): string {
  return (
    command.replace(/\\/g, "/").trim().split("/").pop()?.toLowerCase() ?? ""
  );
}

function isLauncherBackedMcpCommand(
  command: string,
  args: readonly string[],
): boolean {
  const base = launcherCommandBasename(command);
  if (base === "npx" || base === "uvx") {
    return true;
  }

  return base === "npm" && args[0]?.toLowerCase() === "exec";
}

interface LauncherTimeoutRepairTarget {
  insertAt: number;
}

function findLauncherTimeoutRepairTargets(
  config: string,
): LauncherTimeoutRepairTarget[] {
  const lines = config.split(/\r?\n/);
  const targets: LauncherTimeoutRepairTarget[] = [];

  for (let start = 0; start < lines.length; start += 1) {
    const isMcpSection = /^\s*\[mcp_servers\./.test(lines[start] ?? "");
    if (!isMcpSection) continue;

    let end = lines.length;
    for (let i = start + 1; i < lines.length; i += 1) {
      if (/^\s*\[\[?[^\]]+\]?\]\s*$/.test(lines[i] ?? "")) {
        end = i;
        break;
      }
    }

    let parsed: unknown;
    try {
      parsed = TOML.parse(lines.slice(start, end).join("\n"));
    } catch {
      start = end - 1;
      continue;
    }

    const mcpServers = (parsed as { mcp_servers?: Record<string, unknown> })
      .mcp_servers;
    const [name, value] = Object.entries(mcpServers ?? {})[0] ?? [];
    if (
      !name ||
      name.startsWith("omx_") ||
      typeof value !== "object" ||
      !value
    ) {
      start = end - 1;
      continue;
    }

    const section = value as Record<string, unknown>;
    const command =
      typeof section.command === "string" ? section.command : undefined;
    const args =
      Array.isArray(section.args) &&
      section.args.every((item) => typeof item === "string")
        ? (section.args as string[])
        : [];
    const hasStartupTimeout =
      (typeof section.startup_timeout_sec === "number" &&
        Number.isFinite(section.startup_timeout_sec)) ||
      (typeof section.startupTimeoutSec === "number" &&
        Number.isFinite(section.startupTimeoutSec));

    if (
      !command ||
      hasStartupTimeout ||
      !isLauncherBackedMcpCommand(command, args)
    ) {
      start = end - 1;
      continue;
    }

    let insertAt = end;
    while (insertAt > start + 1 && (lines[insertAt - 1] ?? "").trim() === "") {
      insertAt -= 1;
    }

    targets.push({ insertAt });
    start = end - 1;
  }

  return targets;
}

function addDefaultLauncherMcpStartupTimeouts(config: string): string {
  const targets = findLauncherTimeoutRepairTargets(config);
  if (targets.length === 0) return config;

  const lines = config.split(/\r?\n/);
  for (const target of [...targets].reverse()) {
    lines.splice(
      target.insertAt,
      0,
      `startup_timeout_sec = ${DEFAULT_LAUNCHER_MCP_STARTUP_TIMEOUT_SEC}`,
    );
  }

  return lines.join("\n");
}

function getSharedMcpRegistryBlock(
  servers: UnifiedMcpRegistryServer[],
  sourcePath: string | undefined,
  existingConfig: string,
): string {
  if (servers.length === 0) return "";
  const deduped = servers.filter(
    (server) => !configHasMcpServer(existingConfig, server.name),
  );
  if (deduped.length === 0) return "";

  const lines = [
    "# ============================================================",
    `# ${SHARED_MCP_REGISTRY_MARKER}`,
    "# Managed by omx setup - edit the registry file instead",
  ];
  if (sourcePath) {
    lines.push(`# Source: ${sourcePath}`);
  }
  lines.push(
    "# ============================================================",
    "",
  );

  for (const server of deduped) {
    lines.push(`# Shared MCP Server: ${server.name}`);
    lines.push(`[${toMcpServerTableKey(server.name)}]`);
    lines.push(`command = "${escapeTomlString(server.command)}"`);
    lines.push(
      `args = [${server.args
        .map((arg) => `"${escapeTomlString(arg)}"`)
        .join(", ")}]`,
    );
    lines.push(`enabled = ${server.enabled ? "true" : "false"}`);
    if (typeof server.startupTimeoutSec === "number") {
      lines.push(`startup_timeout_sec = ${server.startupTimeoutSec}`);
    }
    lines.push("");
  }

  lines.push("# ============================================================");
  lines.push(SHARED_MCP_REGISTRY_END_MARKER);
  return lines.join("\n");
}

export function mergeSharedMcpRegistryBlock(
  config: string,
  servers: UnifiedMcpRegistryServer[],
  sourcePath?: string,
): string {
  const stripped = stripExistingSharedMcpRegistryBlock(config);
  const existing = stripped.cleaned;
  const sharedRegistryBlock = getSharedMcpRegistryBlock(
    servers,
    sourcePath,
    existing,
  );
  const body = existing.trimEnd();
  const merged = sharedRegistryBlock
    ? body
      ? `${body}\n\n${sharedRegistryBlock}\n`
      : `${sharedRegistryBlock}\n`
    : body
      ? `${body}\n`
      : "";
  return addDefaultLauncherMcpStartupTimeouts(merged);
}

/**
 * OMX table-section block (MCP servers, TUI).
 * Contains ONLY [table] sections — no bare keys.
 */
function getOmxTablesBlock(
  pkgRoot: string,
  includeTui = true,
  statusLinePreset: HudPreset = DEFAULT_STATUS_LINE_PRESET,
  codexHooksFile?: string,
  hookOptions: ManagedCodexHookOptions = {},
  managedHookTrustState?: ManagedCodexHookTrustStateMap,
  includeFirstPartyMcp = false,
): string {
  const lines = [
    "",
    "# ============================================================",
    "# oh-my-codex (OMX) Configuration",
    "# Managed by omx setup - manual edits preserved on next setup",
    "# ============================================================",
  ];

  if (includeFirstPartyMcp) {
    for (const server of getOmxFirstPartySetupMcpServers(pkgRoot)) {
      lines.push("");
      lines.push(server.title);
      lines.push(`[mcp_servers.${server.name}]`);
      lines.push(`command = "${escapeTomlString(server.command)}"`);
      lines.push(
        `args = [${server.args
          .map((arg) => `"${escapeTomlString(arg)}"`)
          .join(", ")}]`,
      );
      lines.push(`enabled = ${server.enabled ? "true" : "false"}`);
      if (typeof server.startupTimeoutSec === "number") {
        lines.push(`startup_timeout_sec = ${server.startupTimeoutSec}`);
      }
    }
  }

  const hookTrustToml = renderManagedCodexHookTrustToml(
    buildManagedCodexHookTrustStateForConfig(
      codexHooksFile,
      pkgRoot,
      hookOptions,
      managedHookTrustState,
    ),
  );
  if (hookTrustToml) {
    lines.push("");
    lines.push("# OMX-owned Codex hook trust state");
    lines.push("# Trusts only setup-managed native hook wrappers.");
    lines.push(hookTrustToml);
    lines.push("# End OMX-owned Codex hook trust state");
  }

  lines.push(
    ...(includeTui
      ? [
          "",
          "# OMX TUI StatusLine (Codex CLI v0.101.0+)",
          "[tui]",
          OMX_MANAGED_STATUS_LINE_MARKER,
          statusLineForPreset(statusLinePreset),
          "",
        ]
      : [""]),
  );
  lines.push("# ============================================================");
  lines.push("# End oh-my-codex");
  lines.push("");
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Merge OMX config into existing config.toml
 * Preserves existing user settings, appends OMX block if not present.
 *
 * Layout:
 *   1. OMX top-level keys (notify, model_reasoning_effort, developer_instructions)
 *   2. [features] with hooks + goals
 *   3. [shell_environment_policy.set] with defaulted deprecated explore-routing opt-out
 *   4. … user sections …
 *   5. OMX [table] sections (mcp_servers, tui)
 */
export function buildMergedConfig(
  existingConfig: string,
  pkgRoot: string,
  options: MergeOptions = {},
): string {
  let existing = stripOmxSeededBehavioralDefaults(existingConfig);
  const hookOptions = managedCodexHookOptionsFromMergeOptions(options);
  const managedTrustState = buildManagedCodexHookTrustStateForConfig(
    options.codexHooksFile,
    pkgRoot,
    hookOptions,
    options.managedHookTrustState,
  );
  const preflightHookTrustStrip = stripManagedCodexHookTrustStateForRefresh(
    existing,
    options.priorManagedHookTrustState,
    managedTrustState,
  );
  rejectManagedCodexHookTrustStateConflicts(
    preflightHookTrustStrip.preservedConflictKeys,
  );
  const preservedFirstPartyMcpSections =
    options.preserveExistingFirstPartyMcp === true &&
    options.includeFirstPartyMcp !== true
      ? extractFirstPartyOmxMcpSections(existing)
      : "";
  const includeTui = options.includeTui !== false;
  const statusLinePreset =
    options.statusLinePreset ?? DEFAULT_STATUS_LINE_PRESET;
  const customizedManagedTuiSections =
    extractCustomizedTuiSectionsFromOmxBlocks(existing);

  if (existing.includes(OMX_CONFIG_MARKER)) {
    const stripped = stripExistingOmxBlocks(existing, {
      managedTrustState,
      priorManagedHookTrustState: options.priorManagedHookTrustState,
    });
    existing = stripped.cleaned;
    if (customizedManagedTuiSections.length > 0) {
      existing = `${existing.trimEnd()}\n\n${customizedManagedTuiSections.join("\n\n")}\n`;
    }
  }
  if (existing.includes(SHARED_MCP_REGISTRY_MARKER)) {
    const stripped = stripExistingSharedMcpRegistryBlock(existing);
    existing = stripped.cleaned;
  }

  const userNotifyToPreserve =
    options.notifyCommand === false &&
    !isOmxManagedNotifyCommand(getRootTomlArray(existing, "notify"), pkgRoot)
      ? getRootTomlArray(existing, "notify")
      : null;
  const userReasoningEffortToPreserve =
    options.preserveReasoningEffort === true
      ? parseRootKeyValues(existing).get("model_reasoning_effort")
      : undefined;
  // Preserve custom developer_instructions only if it differs from ALL known OMX defaults.
  // This allows users to get updates to the default guidance across OMX releases while
  // preserving genuinely custom values.
  const existingDeveloperInstructions = parseRootKeyValues(existing).get(
    "developer_instructions",
  );
  let userDeveloperInstructionsToPreserve: string | undefined = undefined;
  if (existingDeveloperInstructions) {
    const parsedValue = parseTomlStringValue(existingDeveloperInstructions);
    // Only preserve if the parsed value doesn't match any known OMX default
    if (parsedValue && !KNOWN_OMX_DEVELOPER_INSTRUCTIONS_VALUES.has(parsedValue)) {
      userDeveloperInstructionsToPreserve = existingDeveloperInstructions;
    }
  }
  existing = stripOmxTopLevelKeys(existing).trimStart();
  if (userNotifyToPreserve) {
    existing = `${`notify = ${formatTomlStringArray(userNotifyToPreserve)}`}\n${existing.trimStart()}`;
  }
  if (userReasoningEffortToPreserve !== undefined) {
    existing = stripRootLevelKeys(existing, ["model_reasoning_effort"]);
  }
  if (userDeveloperInstructionsToPreserve !== undefined) {
    existing = stripRootLevelKeys(existing, ["developer_instructions"]);
  }
  existing = stripOrphanedManagedNotify(existing, pkgRoot).trimStart();
  const hookTrustStrip = stripManagedCodexHookTrustStateForRefresh(
    existing,
    options.priorManagedHookTrustState,
    managedTrustState,
  );
  rejectManagedCodexHookTrustStateConflicts(
    hookTrustStrip.preservedConflictKeys,
  );
  existing = hookTrustStrip.config;
  if (options.modelOverride) {
    existing = stripRootLevelKeys(existing, ["model"]);
  }
  existing = stripOrphanedOmxSections(existing);
  if (preservedFirstPartyMcpSections) {
    existing = `${existing.trimEnd()}\n\n${preservedFirstPartyMcpSections}\n`;
  }
  existing = upsertFeatureFlags(existing, options.codexHookFeatureFlag);
  existing = upsertEnvSettings(existing);
  const tuiUpsert = includeTui
    ? upsertTuiStatusLine(existing, statusLinePreset, {
        forceStatusLinePreset: options.forceStatusLinePreset,
      })
    : { cleaned: existing, hadExistingTui: false };
  existing = tuiUpsert.cleaned;

  const topLines = getOmxTopLevelLines(
    pkgRoot,
    existing,
    options.modelOverride,
    options.notifyCommand === undefined
      ? getDefaultNotifyCommand(pkgRoot)
      : options.notifyCommand,
    options.preserveReasoningEffort === true
      ? userReasoningEffortToPreserve
      : undefined,
    userDeveloperInstructionsToPreserve,
  );
  const tablesBlock = getOmxTablesBlock(
    pkgRoot,
    includeTui && !tuiUpsert.hadExistingTui,
    statusLinePreset,
    options.codexHooksFile,
    hookOptions,
    managedTrustState,
    options.includeFirstPartyMcp === true,
  );
  const sharedRegistryBlock = getSharedMcpRegistryBlock(
    options.sharedMcpServers ?? [],
    options.sharedMcpRegistrySource,
    existing,
  );

  let body = existing.trim();
  if (sharedRegistryBlock) {
    body = body ? `${body}\n\n${sharedRegistryBlock}` : sharedRegistryBlock;
  }
  const bodySeparator = body.length > 0 && !/^\s*\[/.test(body) ? "\n" : "\n\n";

  const merged = addDefaultLauncherMcpStartupTimeouts(
    topLines.join("\n") + bodySeparator + body + "\n" + tablesBlock,
  );
  return appendLegacyHookTrustState(merged, options.legacyHookTrustState);
}

/**
 * Detect and repair upgrade-era managed config incompatibilities in config.toml.
 *
 * After an omx version upgrade the OLD setup code (still loaded in memory)
 * may leave a config with duplicate [tui] sections or the retired
 * [mcp_servers.omx_team_run] table. Codex rejects duplicate tables and newer
 * OMX builds no longer ship the team MCP entrypoint, so we repair both before
 * the CLI is spawned.
 *
 * The repair is surgical: only the detected targets are changed — missing
 * launcher-backed MCP `startup_timeout_sec` entries are added, retired
 * `[mcp_servers.omx_team_run]` tables are dropped, and duplicate `[tui]`
 * tables are deduplicated. Everything else is preserved byte-for-byte,
 * including user-owned `notify` and `model_reasoning_effort` values, managed
 * hook trust state, and any existing OMX managed block; a config that never
 * had an OMX block does not get one injected (see issue #3447).
 *
 * `pkgRoot` and `options` are retained for API compatibility; the surgical
 * repair does not rebuild the managed block, so it never needs them.
 *
 * Returns `true` if a repair was performed.
 */
export async function repairConfigIfNeeded(
  configPath: string,
  _pkgRoot: string,
  _options: MergeOptions = {},
): Promise<boolean> {
  const { changed } = await updateCodexConfig(configPath, (current) =>
    current === null ? null : repairConfigText(current),
  );
  return changed;
}

function repairConfigText(content: string): string {
  const tuiCount = (content.match(/^\s*\[tui\]\s*$/gm) || []).length;
  const hasLegacyTeamRunTable = hasLegacyOmxTeamRunTable(content);
  const hasLauncherTimeoutGap =
    findLauncherTimeoutRepairTargets(content).length > 0;
  if (tuiCount <= 1 && !hasLegacyTeamRunTable && !hasLauncherTimeoutGap)
    return content;

  let repaired = content;
  if (hasLauncherTimeoutGap) {
    repaired = addDefaultLauncherMcpStartupTimeouts(repaired);
  }
  if (hasLegacyTeamRunTable) {
    repaired = stripLegacyOmxTeamRunTable(repaired);
  }
  if (tuiCount > 1) {
    repaired = dedupeTuiTables(repaired);
  }
  if (repaired === content) return content;
  // The surgical helpers normalize to LF internally; write back with the
  // original file's dominant line ending so a CRLF config stays CRLF.
  const newline = dominantNewline(content);
  if (newline === "\r\n") {
    repaired = repaired.replace(/\r?\n/g, "\r\n");
  }
  return repaired;
}

function dominantNewline(text: string): "\r\n" | "\n" {
  const crlf = (text.match(/\r\n/g) ?? []).length;
  const lf = (text.match(/\n/g) ?? []).length - crlf;
  return crlf >= lf ? "\r\n" : "\n";
}

export async function mergeConfig(
  configPath: string,
  pkgRoot: string,
  options: MergeOptions = {},
): Promise<void> {
  await updateCodexConfig(configPath, (existing) => buildMergedConfig(existing ?? "", pkgRoot, options));
  if (options.verbose) {
    console.log(`  Written to ${configPath}`);
  }
}
