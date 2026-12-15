/**
 * Model Configuration
 *
 * Reads per-mode model overrides and default-env overrides from .omx-config.json.
 *
 * Config format:
 * {
 *   "env": {
 *     "OMX_DEFAULT_FRONTIER_MODEL": "your-frontier-model",
 *     "OMX_DEFAULT_STANDARD_MODEL": "your-standard-model",
 *     "OMX_DEFAULT_SPARK_MODEL": "your-spark-model"
 *   },
 *   "models": {
 *     "default": "gpt-6-sol",
 *     "team": "gpt-6-sol"
 *   },
 *   "agentReasoning": {
 *     "architect": "xhigh"
 *   },
 *   "agentModels": {}
 * }
 *
 * Resolution:
 * - getModelForMode: models[mode] > models.default > main default (shell env > .omx-config.json env > config.toml root model > DEFAULT_LEADER_MODEL)
 * - Per-role agent model: agentModels[role] > tier env var (frontier/standard/spark) > built-in tier default
 *   (native TOML for built-in providers, Team worker fallback, AGENTS.md model table)
 */

import { parse as parseToml } from "@iarna/toml";
import { existsSync, readFileSync } from "fs";
import { join } from "path";
import { codexConfigPath, codexHome } from "../utils/paths.js";

export interface ModelsConfig {
	[mode: string]: string | undefined;
}

export interface OmxConfigEnv {
	[key: string]: string | undefined;
}

/** @deprecated Use the surface-specific per-agent or root reasoning exports instead. */
export const CANONICAL_REASONING_EFFORTS = [
	"low",
	"medium",
	"high",
	"xhigh",
] as const;
export type ConfiguredAgentReasoningEffort =
	(typeof CANONICAL_REASONING_EFFORTS)[number];

/** @deprecated Use ROOT_UNSUPPORTED_REASONING_EFFORTS for root diagnostics. */
export const AMBIGUOUS_UNSUPPORTED_REASONING_EFFORTS = [
	"max",
	"ultra",
] as const;
export type AmbiguousUnsupportedReasoningEffort =
	(typeof AMBIGUOUS_UNSUPPORTED_REASONING_EFFORTS)[number];

export const PER_AGENT_REASONING_EFFORTS = [
	"low",
	"medium",
	"high",
	"xhigh",
	"max",
] as const;
export type PerAgentReasoningEffort =
	(typeof PER_AGENT_REASONING_EFFORTS)[number];

export const ROOT_REASONING_EFFORTS = [
	"low",
	"medium",
	"high",
	"xhigh",
] as const;
export type RootReasoningEffort = (typeof ROOT_REASONING_EFFORTS)[number];

export const ROOT_UNSUPPORTED_REASONING_EFFORTS = ["max", "ultra"] as const;
export type RootUnsupportedReasoningEffort =
	(typeof ROOT_UNSUPPORTED_REASONING_EFFORTS)[number];

interface OmxConfigFile {
	agentReasoning?: Record<string, unknown>;
	agentModels?: Record<string, unknown>;
	env?: OmxConfigEnv;
	models?: ModelsConfig;
	qualityGates?: Record<string, unknown>;
}

interface CodexConfigFile {
	model?: unknown;
	model_provider?: unknown;
	model_providers?: Record<string, unknown>;
	profile?: unknown;
	profiles?: Record<string, Record<string, unknown>>;
}

export const OMX_DEFAULT_FRONTIER_MODEL_ENV = "OMX_DEFAULT_FRONTIER_MODEL";
export const OMX_DEFAULT_STANDARD_MODEL_ENV = "OMX_DEFAULT_STANDARD_MODEL";
export const OMX_DEFAULT_SPARK_MODEL_ENV = "OMX_DEFAULT_SPARK_MODEL";
export const OMX_SPARK_MODEL_ENV = "OMX_SPARK_MODEL";
export const OMX_TEAM_CHILD_MODEL_ENV = "OMX_TEAM_CHILD_MODEL";

function readOmxConfigFile(codexHomeOverride?: string): OmxConfigFile | null {
	const configPath = join(codexHomeOverride || codexHome(), ".omx-config.json");
	if (!existsSync(configPath)) return null;
	try {
		const raw = JSON.parse(readFileSync(configPath, "utf-8"));
		if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
		return raw as OmxConfigFile;
	} catch {
		return null;
	}
}

function readCodexConfigFile(
	codexHomeOverride?: string,
	plannedConfig?: string,
): CodexConfigFile | null {
	const configPath = codexHomeOverride
		? join(codexHomeOverride, "config.toml")
		: codexConfigPath();
	if (plannedConfig === undefined && !existsSync(configPath)) return null;
	try {
		const raw = parseToml(plannedConfig ?? readFileSync(configPath, "utf-8"));
		if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
		return raw as CodexConfigFile;
	} catch {
		return null;
	}
}

function readModelsBlock(codexHomeOverride?: string): ModelsConfig | null {
	const config = readOmxConfigFile(codexHomeOverride);
	if (!config) return null;
	if (
		config.models &&
		typeof config.models === "object" &&
		!Array.isArray(config.models)
	) {
		return config.models;
	}
	return null;
}

/** Built-in agent tier defaults; the OMX_DEFAULT_*_MODEL env vars override them. */
export const DEFAULT_FRONTIER_MODEL = "gpt-6.3-astra";
export const DEFAULT_STANDARD_MODEL = "gpt-6.2-sol";
export const DEFAULT_SPARK_MODEL = "gpt-6-luna";
/** Main/leader session model that setup seeds into config.toml; not an agent tier. */
export const DEFAULT_LEADER_MODEL = "gpt-6.2-sol";

/**
 * Built-in provider IDs that come with Codex.
 * Custom/third-party providers are everything else.
 */
export const BUILTIN_PROVIDER_IDS = new Set([
	"openai", // Default OpenAI provider (when no model_provider is specified)
	"openai-chatgpt", // OpenAI subscription provider (set by `omx auth add`)
]) as ReadonlySet<string>;
export const GPT_5_6_MODEL_ALIASES = [
	"gpt-5.6-terra",
	"gpt-5.6-luna",
	"gpt-5.6-sol",
] as const;
export const KNOWN_CODEX_MODEL_ALIASES = [
	"gpt-6-astra",
	"gpt-6.2-astra",
	"gpt-6.3-astra",
	"gpt-6.2-sol",
	"gpt-6-sol",
	"gpt-6.1-sol",
	"gpt-6.1-terra",
	"gpt-6-luna",
	...GPT_5_6_MODEL_ALIASES,
] as const;
export type KnownCodexModelAlias = (typeof KNOWN_CODEX_MODEL_ALIASES)[number];

export function isKnownCodexModelAlias(
	model: string,
): model is KnownCodexModelAlias {
	return (KNOWN_CODEX_MODEL_ALIASES as readonly string[]).includes(model);
}

export const DEFAULT_TEAM_CHILD_MODEL = DEFAULT_STANDARD_MODEL;

function normalizeConfiguredValue(value: unknown): string | undefined {
	if (typeof value !== "string") return undefined;
	const trimmed = value.trim();
	return trimmed.length > 0 ? trimmed : undefined;
}

export function isAmbiguousUnsupportedReasoningEffort(
	value: string,
): value is AmbiguousUnsupportedReasoningEffort {
	return (
		AMBIGUOUS_UNSUPPORTED_REASONING_EFFORTS as readonly string[]
	).includes(value.toLowerCase());
}

export function isUnsupportedRootReasoningEffort(value: string): boolean {
	return (ROOT_UNSUPPORTED_REASONING_EFFORTS as readonly string[]).includes(
		value.toLowerCase(),
	);
}

export function normalizeUnsupportedRootReasoningEffort(
	value: string,
): RootUnsupportedReasoningEffort | undefined {
	const normalized = value.trim().toLowerCase();
	return (ROOT_UNSUPPORTED_REASONING_EFFORTS as readonly string[]).includes(
		normalized,
	)
		? (normalized as RootUnsupportedReasoningEffort)
		: undefined;
}

function normalizeAgentReasoningEffort(
	value: unknown,
): PerAgentReasoningEffort | undefined {
	const normalized = normalizeConfiguredValue(value)?.toLowerCase();
	if (
		normalized &&
		(PER_AGENT_REASONING_EFFORTS as readonly string[]).includes(normalized)
	) {
		return normalized as PerAgentReasoningEffort;
	}
	return undefined;
}

function normalizeAgentName(value: unknown): string | undefined {
	const normalized = normalizeConfiguredValue(value)?.toLowerCase();
	return normalized && /^[a-z0-9][a-z0-9_-]*$/.test(normalized)
		? normalized
		: undefined;
}

function readConfigEnvValue(
	key: string,
	codexHomeOverride?: string,
): string | undefined {
	const config = readOmxConfigFile(codexHomeOverride);
	if (
		!config ||
		!config.env ||
		typeof config.env !== "object" ||
		Array.isArray(config.env)
	) {
		return undefined;
	}
	return normalizeConfiguredValue(config.env[key]);
}

function readTeamLowComplexityOverride(
	codexHomeOverride?: string,
): string | undefined {
	const models = readModelsBlock(codexHomeOverride);
	if (!models) return undefined;
	for (const key of TEAM_LOW_COMPLEXITY_MODEL_KEYS) {
		const value = normalizeConfiguredValue(models[key]);
		if (value) return value;
	}
	return undefined;
}

/** Configured `models.team_low_complexity` (or alias-key) override, if any. */
export function getConfiguredTeamLowComplexityModel(
	codexHomeOverride?: string,
): string | undefined {
	return readTeamLowComplexityOverride(codexHomeOverride);
}

export function readConfiguredEnvOverrides(
	codexHomeOverride?: string,
): NodeJS.ProcessEnv {
	const config = readOmxConfigFile(codexHomeOverride);
	if (
		!config ||
		!config.env ||
		typeof config.env !== "object" ||
		Array.isArray(config.env)
	) {
		return {};
	}

	const resolved: NodeJS.ProcessEnv = {};
	for (const [key, value] of Object.entries(config.env)) {
		const normalized = normalizeConfiguredValue(value);
		if (normalized) resolved[key] = normalized;
	}
	return resolved;
}

export function readAgentReasoningOverrides(
	codexHomeOverride?: string,
): Record<string, PerAgentReasoningEffort> {
	const config = readOmxConfigFile(codexHomeOverride);
	const raw = config?.agentReasoning;
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};

	const resolved: Record<string, PerAgentReasoningEffort> = {};
	for (const [key, value] of Object.entries(raw)) {
		const role = normalizeAgentName(key);
		const effort = normalizeAgentReasoningEffort(value);
		if (role && effort) resolved[role] = effort;
	}
	return resolved;
}

export function getAgentReasoningOverride(
	agentName: string | undefined,
	codexHomeOverride?: string,
): PerAgentReasoningEffort | undefined {
	const normalized = normalizeAgentName(agentName);
	if (!normalized) return undefined;
	return readAgentReasoningOverrides(codexHomeOverride)[normalized];
}

export function readAgentModelOverrides(
	codexHomeOverride?: string,
): Record<string, string> {
	const config = readOmxConfigFile(codexHomeOverride);
	const raw = config?.agentModels;
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};

	const resolved: Record<string, string> = {};
	for (const [key, value] of Object.entries(raw)) {
		const role = normalizeAgentName(key);
		const model = normalizeConfiguredValue(value);
		if (role && model) resolved[role] = model;
	}
	return resolved;
}

export function getAgentModelOverride(
	agentName: string | undefined,
	codexHomeOverride?: string,
): string | undefined {
	const normalized = normalizeAgentName(agentName);
	if (!normalized) return undefined;
	return readAgentModelOverrides(codexHomeOverride)[normalized];
}

export function readActiveProviderEnvOverrides(
	env: NodeJS.ProcessEnv = process.env,
	codexHomeOverride?: string,
	activeProviderOverride?: string,
): NodeJS.ProcessEnv {
	const config = readCodexConfigFile(codexHomeOverride);
	if (!config) return {};

	const activeProvider =
		normalizeConfiguredValue(activeProviderOverride) ??
		normalizeConfiguredValue(config.model_provider);
	if (!activeProvider) return {};

	const providers = config.model_providers;
	if (!providers || typeof providers !== "object" || Array.isArray(providers)) {
		return {};
	}

	const providerConfig = providers[activeProvider];
	if (
		!providerConfig ||
		typeof providerConfig !== "object" ||
		Array.isArray(providerConfig)
	) {
		return {};
	}

	const envKey = normalizeConfiguredValue(
		(providerConfig as Record<string, unknown>).env_key,
	);
	if (!envKey) return {};

	const envValue = normalizeConfiguredValue(env[envKey]);
	return envValue ? { [envKey]: envValue } : {};
}

export function getEnvConfiguredMainDefaultModel(
	env: NodeJS.ProcessEnv = process.env,
	codexHomeOverride?: string,
): string | undefined {
	return (
		normalizeConfiguredValue(env[OMX_DEFAULT_FRONTIER_MODEL_ENV]) ??
		readConfigEnvValue(OMX_DEFAULT_FRONTIER_MODEL_ENV, codexHomeOverride)
	);
}

function getCodexConfigRootModel(
	codexHomeOverride?: string,
): string | undefined {
	return normalizeConfiguredValue(
		readCodexConfigFile(codexHomeOverride)?.model,
	);
}

/**
 * Check if a model is explicitly configured at the root level.
 * This is used to determine if we should suppress astra guidance for custom providers.
 */
export function isModelConfiguredAtRoot(codexHomeOverride?: string): boolean {
	return !!getCodexConfigRootModel(codexHomeOverride);
}

/**
 * Resolve the effective configured model, considering profile-specific overrides.
 * If a profile is active, profile-specific model takes precedence.
 * Falls back to root-level model if no profile is set or profile has no override.
 * Returns undefined if no model is configured at either level.
 */
export function getCodexConfigEffectiveModel(
	codexHomeOverride?: string,
	plannedConfig?: string,
): string | undefined {
	const config = readCodexConfigFile(codexHomeOverride, plannedConfig);
	if (!config) return undefined;

	const activeProfile = normalizeConfiguredValue(config.profile);
	if (activeProfile) {
		const profiles = config.profiles;
		if (profiles && typeof profiles === "object" && !Array.isArray(profiles)) {
			const profileConfig = profiles[activeProfile];
			if (
				profileConfig &&
				typeof profileConfig === "object" &&
				!Array.isArray(profileConfig)
			) {
				const profileModel = normalizeConfiguredValue(profileConfig.model);
				if (profileModel) {
					return profileModel;
				}
			}
		}
	}

	return normalizeConfiguredValue(config.model);
}

export function getCodexConfigRootModelProvider(
	codexHomeOverride?: string,
): string | undefined {
	return normalizeConfiguredValue(
		readCodexConfigFile(codexHomeOverride)?.model_provider,
	);
}

/**
 * Resolve the effective model provider, considering profile-specific overrides.
 * If a profile is active, profile-specific model_provider takes precedence.
 * Falls back to root-level model_provider if no profile is set or profile has no override.
 */
export function getCodexConfigEffectiveModelProvider(
	codexHomeOverride?: string,
	plannedConfig?: string,
): string | undefined {
	const config = readCodexConfigFile(codexHomeOverride, plannedConfig);
	if (!config) return undefined;

	const activeProfile = normalizeConfiguredValue(config.profile);
	if (activeProfile) {
		const profiles = config.profiles;
		if (profiles && typeof profiles === "object" && !Array.isArray(profiles)) {
			const profileConfig = profiles[activeProfile];
			if (
				profileConfig &&
				typeof profileConfig === "object" &&
				!Array.isArray(profileConfig)
			) {
				const profileProvider = normalizeConfiguredValue(
					profileConfig.model_provider,
				);
				if (profileProvider) {
					return profileProvider;
				}
			}
		}
	}

	return normalizeConfiguredValue(config.model_provider);
}

/**
 * Check if a provider ID is a built-in provider.
 */
export function isBuiltinProvider(providerId: string | undefined): boolean {
	if (!providerId) return true; // Empty/undefined means default OpenAI
	return BUILTIN_PROVIDER_IDS.has(providerId);
}

export function getEnvConfiguredStandardDefaultModel(
	env: NodeJS.ProcessEnv = process.env,
	codexHomeOverride?: string,
): string | undefined {
	return (
		normalizeConfiguredValue(env[OMX_DEFAULT_STANDARD_MODEL_ENV]) ??
		readConfigEnvValue(OMX_DEFAULT_STANDARD_MODEL_ENV, codexHomeOverride)
	);
}

export function getEnvConfiguredSparkDefaultModel(
	env: NodeJS.ProcessEnv = process.env,
	codexHomeOverride?: string,
): string | undefined {
	return (
		normalizeConfiguredValue(env[OMX_DEFAULT_SPARK_MODEL_ENV]) ??
		normalizeConfiguredValue(env[OMX_SPARK_MODEL_ENV]) ??
		readConfigEnvValue(OMX_DEFAULT_SPARK_MODEL_ENV, codexHomeOverride) ??
		readConfigEnvValue(OMX_SPARK_MODEL_ENV, codexHomeOverride)
	);
}

export function getTeamChildModel(codexHomeOverride?: string): string {
	return (
		normalizeConfiguredValue(process.env[OMX_TEAM_CHILD_MODEL_ENV]) ??
		readConfigEnvValue(OMX_TEAM_CHILD_MODEL_ENV, codexHomeOverride) ??
		DEFAULT_TEAM_CHILD_MODEL
	);
}

/**
 * Get the envvar-backed main/default model.
 * Resolution: OMX_DEFAULT_FRONTIER_MODEL > config.toml model > DEFAULT_LEADER_MODEL
 */
export function getMainDefaultModel(codexHomeOverride?: string): string {
	return (
		getEnvConfiguredMainDefaultModel(process.env, codexHomeOverride) ??
		getCodexConfigRootModel(codexHomeOverride) ??
		DEFAULT_LEADER_MODEL
	);
}

/**
 * Get the frontier-tier agent model (planner, architect, researcher).
 * Resolution: OMX_DEFAULT_FRONTIER_MODEL > DEFAULT_FRONTIER_MODEL. The config.toml root model is the
 * main/leader session model only and never affects agent tiers.
 */
export function getFrontierDefaultModel(
	codexHomeOverride?: string,
	env: NodeJS.ProcessEnv = process.env,
): string {
	return (
		getEnvConfiguredMainDefaultModel(env, codexHomeOverride) ??
		DEFAULT_FRONTIER_MODEL
	);
}

/**
 * Get the standard-tier agent model (every non-frontier, non-spark role).
 * Resolution: OMX_DEFAULT_STANDARD_MODEL > DEFAULT_STANDARD_MODEL. Never inherits frontier or the root model.
 */
export function getStandardDefaultModel(
	codexHomeOverride?: string,
	env: NodeJS.ProcessEnv = process.env,
): string {
	return (
		getEnvConfiguredStandardDefaultModel(env, codexHomeOverride) ??
		DEFAULT_STANDARD_MODEL
	);
}

/**
 * Resolve the tier model for an agent's modelClass: tier env var > built-in tier default.
 * Spark follows the spark chain (OMX_DEFAULT_SPARK_MODEL > legacy keys > DEFAULT_SPARK_MODEL).
 */
export function getModelClassDefaultModel(
	modelClass: "frontier" | "standard" | "fast",
	codexHomeOverride?: string,
	env: NodeJS.ProcessEnv = process.env,
): string {
	switch (modelClass) {
		case "frontier":
			return getFrontierDefaultModel(codexHomeOverride, env);
		case "fast":
			return getSparkDefaultModel(codexHomeOverride, env);
		case "standard":
			return getStandardDefaultModel(codexHomeOverride, env);
	}
}

/**
 * Get the configured model for a specific mode.
 * Resolution: mode-specific override > "default" key > OMX_DEFAULT_FRONTIER_MODEL > DEFAULT_FRONTIER_MODEL
 */
export function getModelForMode(
	mode: string,
	codexHomeOverride?: string,
): string {
	const models = readModelsBlock(codexHomeOverride);
	const modeValue = normalizeConfiguredValue(models?.[mode]);
	if (modeValue) return modeValue;

	const defaultValue = normalizeConfiguredValue(models?.default);
	if (defaultValue) return defaultValue;

	return getMainDefaultModel(codexHomeOverride);
}

const TEAM_LOW_COMPLEXITY_MODEL_KEYS = [
	"team_low_complexity",
	"team-low-complexity",
	"teamLowComplexity",
];

/**
 * Get the envvar-backed spark/low-complexity default model.
 * Spark never inherits the configured main model: DEFAULT_SPARK_MODEL is the cheapest built-in default.
 * Resolution: OMX_DEFAULT_SPARK_MODEL > OMX_SPARK_MODEL > explicit low-complexity key(s) > DEFAULT_SPARK_MODEL
 */
export function getSparkDefaultModel(
	codexHomeOverride?: string,
	env: NodeJS.ProcessEnv = process.env,
): string {
	const explicitOverride = getEnvConfiguredSparkDefaultModel(
		env,
		codexHomeOverride,
	);
	if (explicitOverride) return explicitOverride;

	const lowComplexityOverride =
		readTeamLowComplexityOverride(codexHomeOverride);
	if (lowComplexityOverride) return lowComplexityOverride;

	return DEFAULT_SPARK_MODEL;
}

/**
 * Get the low-complexity team worker model.
 * Resolution: explicit low-complexity key(s) > OMX_DEFAULT_SPARK_MODEL > OMX_SPARK_MODEL > DEFAULT_SPARK_MODEL
 */
export function getTeamLowComplexityModel(codexHomeOverride?: string): string {
	return (
		readTeamLowComplexityOverride(codexHomeOverride) ??
		getSparkDefaultModel(codexHomeOverride)
	);
}
