import TOML from "@iarna/toml";
import {
	AGENT_DEFINITIONS,
	type AgentDefinition,
} from "../agents/definitions.js";
import { isNativeAgentInstallableStatus } from "../agents/policy.js";
import { tryReadCatalogManifest } from "../catalog/reader.js";
import { maskMarkdownFencedLines } from "../planning/markdown-structure.js";
import {
	DEFAULT_LEADER_MODEL,
	getAgentModelOverride,
	getAgentReasoningOverride,
	getCodexConfigEffectiveModel,
	getCodexConfigEffectiveModelProvider,
	getFrontierDefaultModel,
	getSparkDefaultModel,
	getStandardDefaultModel,
	isBuiltinProvider,
} from "../config/models.js";

export const OMX_MODELS_START_MARKER = "<!-- OMX:MODELS:START -->";
export const OMX_MODELS_END_MARKER = "<!-- OMX:MODELS:END -->";

const TEAM_MODEL_RESOLUTION_END = "</team_model_resolution>";

export interface AgentsModelTableContext {
	/** Main/leader session model: the config.toml root model. Not an agent tier. */
	frontierModel: string;
	leaderReasoningEffort?: string;
	/** Frontier agent tier model (planner, architect, researcher). */
	frontierAgentModel: string;
	sparkModel: string;
	subagentDefaultModel: string;
}

interface AgentsModelTableOptions {
	codexHomeOverride?: string;
}

function escapeTableCell(value: string): string {
	return value.replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
}

function formatRoleLabel(role: string): string {
	return role.includes(" ") ? role : `\`${role}\``;
}

function getAgentRecommendedModel(
	agent: AgentDefinition,
	context: AgentsModelTableContext,
	provider: { model?: string } | undefined,
	options: AgentsModelTableOptions = {},
): string | undefined {
	const modelOverride = getAgentModelOverride(
		agent.name,
		options.codexHomeOverride,
	);
	if (modelOverride) {
		return modelOverride;
	}
	if (provider) return provider.model;

	switch (agent.modelClass) {
		case "frontier":
			return context.frontierAgentModel;
		case "fast":
			return context.sparkModel;
		case "standard":
		default:
			return context.subagentDefaultModel;
	}
}

function getAgentReasoningEffort(
	agent: AgentDefinition,
	options: AgentsModelTableOptions = {},
): string {
	return (
		getAgentReasoningOverride(agent.name, options.codexHomeOverride) ??
		agent.reasoningEffort
	);
}

function getAgentUseCase(agent: AgentDefinition): string {
	return `${agent.description} (${agent.posture})`;
}

function buildTableRow(
	role: string,
	tier: string,
	model: string | undefined,
	reasoningEffort: string,
	useCase: string,
): string {
	const modelCell = model ? `\`${model}\`` : "provider default";
	return `| ${escapeTableCell(formatRoleLabel(role))} | ${escapeTableCell(tier)} | ${escapeTableCell(modelCell)} | ${escapeTableCell(reasoningEffort)} | ${escapeTableCell(useCase)} |`;
}

function getModelTableAgents(
	definitions: Record<string, AgentDefinition>,
): AgentDefinition[] {
	const manifest = tryReadCatalogManifest();
	if (!manifest) return Object.values(definitions);

	const installableAgentNames = new Set(
		manifest.agents
			.filter((agent) => isNativeAgentInstallableStatus(agent.status))
			.map((agent) => agent.name),
	);

	return Object.values(definitions).filter((agent) =>
		installableAgentNames.has(agent.name),
	);
}

const TIER_LABEL: Record<AgentDefinition["modelClass"], string> = {
	frontier: "frontier",
	standard: "standard",
	fast: "spark",
};

const TIER_ORDER: Record<AgentDefinition["modelClass"], number> = {
	frontier: 0,
	standard: 1,
	fast: 2,
};

/** Frontier, then standard, then spark; definition order is kept within a tier. */
function sortAgentsByTier(agents: AgentDefinition[]): AgentDefinition[] {
	return [...agents].sort(
		(a, b) => TIER_ORDER[a.modelClass] - TIER_ORDER[b.modelClass],
	);
}

function parseLeaderConfig(config: string) {
	// @iarna/toml rejects TOML 1.0 mixed arrays in unrelated tables.
	// Only cut at a possible table header if the prefix parses independently.
	for (const boundary of config.matchAll(/^[ \t]*\[/gm)) {
		try {
			return TOML.parse(config.slice(0, boundary.index));
		} catch {
			// The bracket may be inside a multiline string or array.
		}
	}
	return TOML.parse(config);
}

export function resolveAgentsModelTableContext(
	configTomlContent: string,
	options: {
		codexHomeOverride?: string;
		env?: NodeJS.ProcessEnv;
	} = {},
): AgentsModelTableContext {
	const { codexHomeOverride, env = process.env } = options;

	// The leader row is the config.toml root model (setup seeds DEFAULT_LEADER_MODEL). Agent tiers
	// come only from the tier env vars or the built-in tier defaults, never from the root model.
	let frontierModel: string = DEFAULT_LEADER_MODEL;
	let leaderReasoningEffort: string | undefined;
	try {
		const { model, model_reasoning_effort } = parseLeaderConfig(configTomlContent);
		if (typeof model === "string") frontierModel = model;
		if (typeof model_reasoning_effort === "string") {
			leaderReasoningEffort = model_reasoning_effort;
		}
	} catch {
		// Keep the leader defaults when the config cannot be parsed.
	}
	const frontierAgentModel = getFrontierDefaultModel(codexHomeOverride, env);
	const sparkModel = getSparkDefaultModel(codexHomeOverride, env);
	const subagentDefaultModel = getStandardDefaultModel(codexHomeOverride, env);

	return {
		frontierModel,
		...(leaderReasoningEffort ? { leaderReasoningEffort } : {}),
		frontierAgentModel,
		sparkModel,
		subagentDefaultModel,
	};
}

export function buildAgentsModelTable(
	context: AgentsModelTableContext,
	definitions: Record<string, AgentDefinition> = AGENT_DEFINITIONS,
	options: AgentsModelTableOptions = {},
): string {
	const customProvider = isBuiltinProvider(getCodexConfigEffectiveModelProvider(options.codexHomeOverride))
		? undefined
		: { model: getCodexConfigEffectiveModel(options.codexHomeOverride) };
	const rows = [
		buildTableRow(
			"Leader/main session",
			"config.toml root",
			context.frontierModel,
			context.leaderReasoningEffort ?? "high",
			"Primary leader/orchestrator for planning, coordination, and delegation.",
		),
		...sortAgentsByTier(getModelTableAgents(definitions)).map((agent) =>
			buildTableRow(
				agent.name,
				TIER_LABEL[agent.modelClass],
				getAgentRecommendedModel(agent, context, customProvider, options),
				getAgentReasoningEffort(agent, options),
				getAgentUseCase(agent),
			),
		),
	];

	return [
		"## Model Capability Table",
		"",
		customProvider
			? "Auto-generated by `omx setup`. Native roles inherit the custom provider’s effective model unless pinned by `.omx-config.json` `agentModels[role]`. Tiers describe roles, not model selection."
			: "Auto-generated by `omx setup` from the current `config.toml` plus OMX model overrides. Precedence per role: `.omx-config.json` `agentModels[role]` > tier env var (`OMX_DEFAULT_FRONTIER_MODEL`, `OMX_DEFAULT_STANDARD_MODEL` or `OMX_DEFAULT_SPARK_MODEL`) > built-in tier default. The `config.toml` root model is the leader (main session) model only and does not affect agent tiers.",
		"",
		"| Role | Tier | Model | Reasoning Effort | Use Case |",
		"| --- | --- | --- | --- | --- |",
		...rows,
	].join("\n");
}

export function renderAgentsModelTableBlock(
	context: AgentsModelTableContext,
	definitions: Record<string, AgentDefinition> = AGENT_DEFINITIONS,
	options: AgentsModelTableOptions = {},
): string {
	return [
		OMX_MODELS_START_MARKER,
		buildAgentsModelTable(context, definitions, options),
		OMX_MODELS_END_MARKER,
	].join("\n");
}

export function upsertAgentsModelTable(
	content: string,
	context: AgentsModelTableContext,
	definitions: Record<string, AgentDefinition> = AGENT_DEFINITIONS,
	options: AgentsModelTableOptions = {},
): string {
	const newline = content.includes("\r\n") ? "\r\n" : "\n";
	const block = renderAgentsModelTableBlock(context, definitions, options).replaceAll("\n", newline);
	const visible = maskMarkdownFencedLines(content);
	const startIndex = visible.indexOf(OMX_MODELS_START_MARKER);
	const endIndex = visible.indexOf(OMX_MODELS_END_MARKER);

	if (startIndex >= 0 && endIndex > startIndex) {
		const replaceEnd = endIndex + OMX_MODELS_END_MARKER.length;
		return `${content.slice(0, startIndex)}${block}${content.slice(replaceEnd)}`;
	}

	const insertionAnchor = `${TEAM_MODEL_RESOLUTION_END}${newline}${newline}---`;
	const insertionIndex = visible.indexOf(insertionAnchor);
	if (insertionIndex >= 0) {
		return `${content.slice(0, insertionIndex)}${TEAM_MODEL_RESOLUTION_END}${newline}${newline}${block}${newline}${newline}---${content.slice(insertionIndex + insertionAnchor.length)}`;
	}

	const trailingNewline = content.endsWith("\n") ? "" : newline;
	return `${content}${trailingNewline}${newline}${block}${newline}`;
}
