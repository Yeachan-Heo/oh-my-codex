import { existsSync } from "node:fs";
import { lstat, readFile } from "node:fs/promises";
import { join } from "node:path";
import { parse as parseToml } from "@iarna/toml";
import {
  CODEX_SESSION_START_HOOK_MATCHER,
  buildManagedCodexHookTrustState,
  isManagedCodexHookCommand,
  parseCodexHooksConfig,
} from "../config/codex-hooks.js";
import { codexHome } from "../utils/paths.js";
import { getPackageRoot } from "../utils/package.js";
import { resolveCodexHomeForLaunch } from "./codex-home.js";
import {
  OMX_LOCAL_PLUGIN_CONFIG_KEY,
  omxPluginCacheBase,
  packagedOmxPluginVersion,
  pluginHookCacheMatchesPackaged,
  readOmxPluginCacheState,
  resolvePackagedOmxMarketplace,
} from "./plugin-marketplace.js";

const REQUIRED_SESSION_START_SOURCES = [
  "startup",
  "resume",
  "clear",
  "compact",
  "fork",
] as const;

type NativeSessionContextHookReason =
  | "missing"
  | "disabled"
  | "untrusted"
  | "incomplete";

export interface NativeSessionContextHookInspection {
  ready: boolean;
  reason?: NativeSessionContextHookReason;
  detail?: string;
  warning?: string;
}

interface SessionStartCoverage {
  managedCommands: number;
  missingSources: string[];
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isEnabledTomlValue(value: unknown): boolean {
  return value === true ||
    (typeof value === "string" &&
      ["1", "true", "yes", "on"].includes(value.trim().toLowerCase()));
}

function isDisabledTomlValue(value: unknown): boolean {
  return value === false ||
    (typeof value === "string" &&
      ["0", "false", "no", "off"].includes(value.trim().toLowerCase()));
}

function configDisablesNativeHooks(config: Record<string, unknown>): boolean {
  const features = isPlainRecord(config.features) ? config.features : undefined;
  const candidates = [
    config.hooks,
    config.codex_hooks,
    config.plugin_hooks,
    features?.hooks,
    features?.codex_hooks,
    features?.plugin_hooks,
  ];
  const present = candidates.filter((value) => value !== undefined);
  if (present.length === 0) return false;
  return present.some(isDisabledTomlValue) && !present.some(isEnabledTomlValue);
}

function matcherCoversAllSessionStartSources(matcher: unknown): boolean {
  if (matcher === undefined || matcher === null) return true;
  if (typeof matcher !== "string") return false;
  try {
    const regex = new RegExp(matcher);
    return REQUIRED_SESSION_START_SOURCES.every((source) => regex.test(source));
  } catch {
    return false;
  }
}

function inspectSessionStartCoverage(
  content: string,
  managedCommandMatches: (command: string) => boolean,
): SessionStartCoverage {
  const parsed = parseCodexHooksConfig(content);
  if (!parsed) return { managedCommands: 0, missingSources: [...REQUIRED_SESSION_START_SOURCES] };
  const entries = parsed.hooks.SessionStart;
  if (!Array.isArray(entries)) {
    return { managedCommands: 0, missingSources: [...REQUIRED_SESSION_START_SOURCES] };
  }

  let managedCommands = 0;
  let bestMissing: string[] | null = null;
  for (const entry of entries) {
    if (!isPlainRecord(entry) || !Array.isArray(entry.hooks)) continue;
    const hasManagedCommand = entry.hooks.some((hook) =>
      isPlainRecord(hook) &&
      hook.type === "command" &&
      typeof hook.command === "string" &&
      managedCommandMatches(hook.command),
    );
    if (!hasManagedCommand) continue;
    managedCommands += 1;
    const missing = matcherCoversAllSessionStartSources(entry.matcher)
      ? []
      : REQUIRED_SESSION_START_SOURCES.filter((source) => {
          try {
            return !new RegExp(String(entry.matcher)).test(source);
          } catch {
            return true;
          }
        });
    if (missing.length === 0) return { managedCommands, missingSources: [] };
    if (!bestMissing || missing.length < bestMissing.length) bestMissing = missing;
  }

  return {
    managedCommands,
    missingSources: bestMissing ?? [...REQUIRED_SESSION_START_SOURCES],
  };
}

function legacyHookTrustIsCurrent(
  content: string,
  hooksPath: string,
  config: Record<string, unknown> | undefined,
  pkgRoot: string,
  codexHomeDir: string,
): boolean {
  let expected: Record<string, { trusted_hash: string }>;
  try {
    expected = buildManagedCodexHookTrustState(hooksPath, pkgRoot, {
      codexHomeDir,
      hooksContent: content,
    });
  } catch {
    return false;
  }
  const expectedEntries = Object.entries(expected);
  if (expectedEntries.length === 0) return false;
  const hooks = config && isPlainRecord(config.hooks) ? config.hooks : undefined;
  const state = hooks && isPlainRecord(hooks.state) ? hooks.state : undefined;
  if (!state) return false;
  return expectedEntries.every(([key, trust]) => {
    const actual = state[key];
    return isPlainRecord(actual) &&
      actual.enabled !== false &&
      actual.trusted_hash === trust.trusted_hash;
  });
}

async function inspectLegacyHooks(
  hooksPath: string,
  config: Record<string, unknown> | undefined,
  pkgRoot: string,
  codexHomeDir: string,
): Promise<{ status: "missing" | "incomplete" | "untrusted" | "ready"; detail: string }> {
  if (!existsSync(hooksPath)) {
    return { status: "missing", detail: "hooks.json is missing in the active Codex home" };
  }
  try {
    const stats = await lstat(hooksPath);
    if (stats.isSymbolicLink() || !stats.isFile()) {
      return {
        status: "untrusted",
        detail: "hooks.json in the active Codex home is not a regular file",
      };
    }
    const content = await readFile(hooksPath, "utf-8");
    const coverage = inspectSessionStartCoverage(content, isManagedCodexHookCommand);
    if (coverage.managedCommands === 0) {
      return {
        status: "missing",
        detail: "hooks.json in the active Codex home has no OMX-managed SessionStart hook",
      };
    }
    if (coverage.missingSources.length > 0) {
      return {
        status: "incomplete",
        detail: `managed SessionStart matcher does not cover ${coverage.missingSources.join(", ")} (expected ${CODEX_SESSION_START_HOOK_MATCHER})`,
      };
    }
    if (!legacyHookTrustIsCurrent(content, hooksPath, config, pkgRoot, codexHomeDir)) {
      return {
        status: "untrusted",
        detail: "managed hooks in the active Codex home do not have matching trusted hashes in config.toml",
      };
    }
    return { status: "ready", detail: `managed SessionStart hook is trusted at ${hooksPath}` };
  } catch {
    return {
      status: "untrusted",
      detail: "hooks.json in the active Codex home could not be read",
    };
  }
}

async function inspectPluginHooks(
  config: Record<string, unknown> | undefined,
  codexHomeDir: string,
  pkgRoot: string,
): Promise<{ configured: boolean; status: "missing" | "incomplete" | "untrusted" | "ready"; detail: string }> {
  const plugins = config && isPlainRecord(config.plugins) ? config.plugins : undefined;
  const pluginConfig = plugins && isPlainRecord(plugins[OMX_LOCAL_PLUGIN_CONFIG_KEY])
    ? plugins[OMX_LOCAL_PLUGIN_CONFIG_KEY] as Record<string, unknown>
    : undefined;
  const configured = pluginConfig?.enabled === true;
  if (!configured) {
    return {
      configured: false,
      status: "missing",
      detail: "the OMX plugin is not enabled in config.toml",
    };
  }

  const packaged = await resolvePackagedOmxMarketplace(pkgRoot);
  if (!packaged) {
    return {
      configured: true,
      status: "untrusted",
      detail: "packaged OMX plugin metadata is unavailable",
    };
  }
  const version = await packagedOmxPluginVersion(packaged);
  const cacheDir = join(omxPluginCacheBase(codexHomeDir), version ?? "<version>");
  const state = await readOmxPluginCacheState(cacheDir, version ?? undefined);
  if (!state || state.hooksPointer !== "./hooks/hooks.json") {
    return {
      configured: true,
      status: "untrusted",
      detail: "the OMX plugin hook cache is missing or untrusted",
    };
  }
  if (!(await pluginHookCacheMatchesPackaged(cacheDir, packaged))) {
    return {
      configured: true,
      status: "untrusted",
      detail: "the OMX plugin hook cache does not match the packaged launcher",
    };
  }
  const hooksPath = join(cacheDir, "hooks", "hooks.json");
  try {
    const content = await readFile(hooksPath, "utf-8");
    const coverage = inspectSessionStartCoverage(
      content,
      (command) => command.includes("codex-native-hook.mjs"),
    );
    if (coverage.managedCommands === 0 || coverage.missingSources.length > 0) {
      return {
        configured: true,
        status: "incomplete",
        detail: "the plugin-scoped SessionStart hook does not cover all SessionStart sources",
      };
    }
    return {
      configured: true,
      status: "ready",
      detail: `plugin-scoped SessionStart hook is ready at ${hooksPath}`,
    };
  } catch {
    return {
      configured: true,
      status: "untrusted",
      detail: "the plugin-scoped hooks.json could not be read",
    };
  }
}

function buildWarning(
  reason: NativeSessionContextHookReason,
  detail: string,
): string {
  return [
    `[omx] warning: native Codex SessionStart hooks are ${reason === "incomplete" ? "incomplete" : reason} (${detail}).`,
    "OMX session context (directives, active modes, project memory, Team/Ralph context, and launch guidance) is delivered only through native SessionStart hooks, so it will be missing in this session.",
    "OMX does not inject a -c model_instructions_file fallback because that replaces Codex's base prompt and shared server behavior.",
    "Run `omx setup` to install or refresh the native hooks, and trust them in Codex if prompted before launching.",
  ].join("\n");
}

export async function inspectNativeSessionContextHooks(options: {
  cwd: string;
  env?: NodeJS.ProcessEnv;
  pkgRoot?: string;
  codexHomeDir?: string;
}): Promise<NativeSessionContextHookInspection> {
  const env = options.env ?? process.env;
  const pkgRoot = options.pkgRoot ?? getPackageRoot();
  const codexHomeDir = options.codexHomeDir ??
    resolveCodexHomeForLaunch(options.cwd, env) ??
    codexHome();
  const configPath = join(codexHomeDir, "config.toml");

  let config: Record<string, unknown> | undefined;
  if (existsSync(configPath)) {
    try {
      const parsed = parseToml(await readFile(configPath, "utf-8"));
      if (isPlainRecord(parsed)) config = parsed;
    } catch {
      return {
        ready: false,
        reason: "untrusted",
        detail: "config.toml could not be parsed",
        warning: buildWarning("untrusted", "config.toml could not be parsed"),
      };
    }
  }

  if (configDisablesNativeHooks(config ?? {})) {
    const detail = "native hooks are disabled in config.toml";
    return {
      ready: false,
      reason: "disabled",
      detail,
      warning: buildWarning("disabled", detail),
    };
  }

  const [legacy, plugin] = await Promise.all([
    inspectLegacyHooks(join(codexHomeDir, "hooks.json"), config, pkgRoot, codexHomeDir),
    inspectPluginHooks(config, codexHomeDir, pkgRoot),
  ]);
  if (legacy.status === "ready" || plugin.status === "ready") {
    return { ready: true };
  }

  const candidates = [
    ...(legacy.status === "incomplete" ? [legacy] : []),
    ...(plugin.configured && plugin.status === "incomplete" ? [plugin] : []),
    ...(legacy.status === "untrusted" ? [legacy] : []),
    ...(plugin.configured && plugin.status === "untrusted" ? [plugin] : []),
  ];
  const chosen = candidates[0] ?? legacy;
  const reason: NativeSessionContextHookReason =
    chosen.status === "incomplete"
      ? "incomplete"
      : chosen.status === "untrusted"
        ? "untrusted"
        : "missing";
  return {
    ready: false,
    reason,
    detail: chosen.detail,
    warning: buildWarning(reason, chosen.detail),
  };
}

export async function warnIfNativeSessionContextHooksUnavailable(
  cwd: string,
  env: NodeJS.ProcessEnv = process.env,
  options: { codexHomeDir?: string } = {},
): Promise<void> {
  const inspection = await inspectNativeSessionContextHooks({
    cwd,
    env,
    ...(options.codexHomeDir ? { codexHomeDir: options.codexHomeDir } : {}),
  }).catch(() => null);
  if (inspection && !inspection.ready && inspection.warning) {
    process.stderr.write(`${inspection.warning}\n`);
  }
}
