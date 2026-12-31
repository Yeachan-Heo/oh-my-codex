import { probeInstalledCodexFeatureList } from "./codex-feature-probe.js";
import { resolveUserCredentialSource } from "./launch-credential-provenance.js";
import { resolveCodexPluginHookFeatureFlag } from "../config/codex-feature-flags.js";
/**
 * omx doctor - Validate oh-my-codex installation
 */

import {
	createNativeHookClaimJournalDurability,
	recoverNativeHookClaimJournal,
	wrapNativeHookClaimJournalDurability,
	type NativeHookClaimJournalDurability,
} from "./native-hook-claim-journal.js";
import {
	emitDegradedDurabilityWarning,
	recordRegularFileSyncOutcome,
	type RegularFileDurabilityTracker,
} from "../utils/file-durability.js";
import { constants, existsSync, readFileSync, type Stats } from "fs";
import { createHash } from "crypto";
import { access, chown, lstat, mkdir, mkdtemp, readdir, readFile, rename, rmdir, rm } from "fs/promises";
import { spawnSync } from "child_process";
import { basename, dirname, join, relative, resolve } from "path";
import { tmpdir } from "os";
import {
	codexHome,
	codexConfigPath,
	codexPromptsDir,
	userSkillsDir,
	projectSkillsDir,
	omxStateDir,
	detectLegacySkillRootOverlap,
	codexAgentsDir,
	RUNTIME_CODEX_HOME_DIR_NAMES,
} from "../utils/paths.js";
import {
  readCanonicalSessionBindingSnapshot,
  isModeStateFilename,
  normalizeSessionId,
  verifiedSessionAliases,
  type CanonicalSessionBindingSnapshot,
  type StateRootSource,
} from "../mcp/state-paths.js";
import { inspectStateLocks } from "../state/mode-binding-lease.js";
import {
	classifySpawnError,
	spawnPlatformCommandSync,
} from "../utils/platform-command.js";
import { getCatalogExpectations } from "./catalog-contract.js";
import { parse as parseToml } from "@iarna/toml";
import {
	getBuiltinExploreHarnessUnsupportedReason,
	resolvePackagedExploreHarnessCommand,
	EXPLORE_BIN_ENV,
} from "./explore.js";
import { getPackageRoot } from "../utils/package.js";
import {
	analyzeLegacyMultiAgentConfig,
	hasExactOmxSeededBehavioralDefaultsPair,
	hasLegacyOmxTeamRunTable,
	migrateManagedCodexHookTrustStateCoordinatesAfterRemovingManaged,
} from "../config/generator.js";
import {
	MANAGED_HOOK_EVENTS,
	buildManagedCodexNativeHookCommand,
	buildManagedCodexNativeHookWindowsShimContent,
	classifyManagedCodexNativeHookWindowsShimOwnership,
	discoverCodexHookConfigPaths,
	getRuntimeCodexHomeMirrorLayout,
	isManagedCodexHookCommand,
	parseManagedCodexNativeHookWindowsShimCommand,
	planManagedCodexHooksRemoval,
	resolveWindowsPowerShellPath,
	type ManagedCodexHooksPlan,
	validateCodexHooksConfigStrict,
} from "../config/codex-hooks.js";
import { OMX_FIRST_PARTY_MCP_SERVER_NAMES } from "../config/omx-first-party-mcp.js";
import { getDefaultBridge, isBridgeEnabled } from "../runtime/bridge.js";
import {
	OMX_EXPLORE_CMD_ENV,
	isExploreCommandRoutingEnabled,
} from "../hooks/explore-routing.js";
import {
	OMX_LORE_COMMIT_GUARD_ENV,
	isLoreCommitGuardEnabled,
} from "../config/commit-lore-guard.js";
import { isLeaderRuntimeStale } from "../team/leader-activity.js";
import { matchesKnownPristineLegacyAgentsGuidance } from "./setup.js";
import { triagePrompt } from "../hooks/triage-heuristic.js";
import { readTriageConfig } from "../hooks/triage-config.js";
import {
	readPersistedSetupPreferences,
	type SetupInstallMode,
	type SetupMcpMode,
} from "./setup-preferences.js";
import {
	OMX_LOCAL_MARKETPLACE_NAME,
	OMX_LOCAL_PLUGIN_CONFIG_KEY,
	PLUGIN_LAUNCHER_RECOVERY_HINT,
	getUntrustedOmxPluginCacheRecoveryHint,
	discoverOmxPluginCacheDirs,
	expectedPackagedOmxSkillNames,
	getPinnedLauncherIncompatibilityReason,
	inspectLocalOmxMarketplaceRegistration,
	packagedOmxPluginVersion,
	omxPluginCacheProvenanceReason,
	pluginHookCacheMatchesPackaged,
	readOmxPluginCacheState,
	resolvePackagedOmxMarketplace,
} from "./plugin-marketplace.js";
import {
	type AgentsGuidanceRecordStatus,
	classifyAgentsFile,
	externalPolicyProjectionMatchesSource,
	externalPolicySourceMarkerError,
	hasOmxAgentsContract,
	planGuidanceChange,
	readAgentsGuidanceRecord,
	readExternalUserPolicySource,
} from "../utils/agents-md.js";
import {
	OMX_DEFAULT_SPARK_MODEL_ENV,
	OMX_SPARK_MODEL_ENV,
	getCodexConfigRootModelProvider,
	getConfiguredTeamLowComplexityModel,
	getEnvConfiguredSparkDefaultModel,
	getFrontierDefaultModel,
	getSparkDefaultModel,
	getStandardDefaultModel,
} from "../config/models.js";
import { AGENT_DEFINITIONS } from "../agents/definitions.js";
import { getInstallableNativeAgentNames, TEAM_MODE_NATIVE_AGENT_NAMES } from "../agents/policy.js";
import {
	generateAgentToml,
	hashGeneratedDeveloperInstructions,
	hashGeneratedDeveloperPrompt,
	isSafelyEditableNativeAgentToml,
	NATIVE_AGENT_MODEL_KEYS,
	shouldPreserveLegacyAgentToml,
} from "../agents/native-config.js";
import { readCatalogManifest } from "../catalog/reader.js";
import {
	defaultProcessInspectionProvider,
	isValidProcessIdentity,
	resolveSessionPointerContext,
	type ProcessInspectionProvider,
} from "../hooks/session.js";
import {
	resolveAuthoritativeTeamWorkerContext,
	resolveConductorPolicyRoot,
} from "../team/worker-provenance.js";

let doctorClaimJournalDurabilityOverride: NativeHookClaimJournalDurability | undefined;

/** @internal Test seam for deterministic claim-journal durability coverage. */
export function setDoctorClaimJournalDurabilityForTest(
	durability: NativeHookClaimJournalDurability | undefined,
): () => void {
	const previous = doctorClaimJournalDurabilityOverride;
	doctorClaimJournalDurabilityOverride = durability;
	return () => {
		doctorClaimJournalDurabilityOverride = previous;
	};
}

interface DoctorOptions {
	verbose?: boolean;
	force?: boolean;
	dryRun?: boolean;
	team?: boolean;
	repairState?: boolean;
}

export interface StateProjectionRepairResult {
	archived: string[];
	preserved: string[];
	skipped: string[];
}

export interface Check {
	name: string;
	status: "pass" | "warn" | "fail";
	message: string;
}

interface RepoArtifactIssue {
	path: string;
	type: "ownership" | "writability";
	reason: "root-owned" | "owner-mismatch" | "not-writable";
	uid?: number;
	gid?: number;
}

interface RepoArtifactStats {
	uid?: number;
	gid?: number;
	isSymbolicLink(): boolean;
	isDirectory(): boolean;
}

interface RepoArtifactScanOptions {
	currentUid?: number;
	currentGid?: number;
	maxExamples?: number;
	statPath?: (path: string) => Promise<RepoArtifactStats>;
	readDir?: (path: string) => Promise<string[]>;
	accessPath?: (path: string, mode: number) => Promise<void>;
}

interface RepoArtifactRepairOptions extends RepoArtifactScanOptions {
	chownPath?: (path: string, uid: number, gid: number) => Promise<void>;
}

const REPO_ARTIFACT_DIRS = [".omx", ".beads"] as const;


interface NativeHookDistSmokeOptions {
	packageRoot?: string;
	nodePath?: string;
	runner?: typeof spawnSync;
}

interface ProcessIdentityReadinessOptions {
	platform?: NodeJS.Platform;
	pid?: number;
	provider?: Pick<ProcessInspectionProvider, "observeProcess">;
}

export type DoctorSetupScope = "user" | "project";

export interface DoctorScopeResolution {
	scope: DoctorSetupScope;
	source: "persisted" | "config" | "default";
	installMode?: SetupInstallMode;
	mcpMode?: SetupMcpMode;
}

export interface DoctorPaths {
	codexHomeDir: string;
	configPath: string;
	hooksPath: string;
	promptsDir: string;
	skillsDir: string;
	agentsDir: string;
	stateDir: string;
}

export async function resolveDoctorScope(cwd: string): Promise<DoctorScopeResolution> {
	const persisted = await readPersistedSetupPreferences(cwd);
	if (persisted?.scope) {
		const inferred = await inferPluginInstallModeFromConfigForScope(cwd, persisted.scope);
		return {
			scope: persisted.scope,
			source: "persisted",
			installMode: persisted.installMode ?? inferred?.installMode,
			mcpMode: persisted.mcpMode ?? inferred?.mcpMode ?? "none",
		};
	}

	const inferredUser = await inferPluginInstallModeFromConfigForScope(cwd, "user");
	if (inferredUser) return inferredUser;

	const inferredProject = await inferPluginInstallModeFromConfigForScope(cwd, "project");
	if (inferredProject) return inferredProject;

	return { scope: "user", source: "default" };
}

async function inferPluginInstallModeFromConfigForScope(
	cwd: string,
	scope: DoctorSetupScope,
): Promise<DoctorScopeResolution | null> {
	const configPath =
		scope === "project" ? join(cwd, ".codex", "config.toml") : codexConfigPath();
	if (!existsSync(configPath)) return null;

	try {
		const configContent = await readFile(configPath, "utf-8");
		const { marketplace, plugin } = getParsedPluginMarketplaceConfig(configContent);
		if (!marketplace || marketplace.source_type !== "local") return null;
		if (!(await isTrustedOmxPluginMarketplaceSource(marketplace.source))) return null;
		if (plugin?.enabled !== true) return null;

		return {
			scope,
			source: "config",
			installMode: "plugin",
			mcpMode: inferPluginMcpModeFromConfig(configContent),
		};
	} catch {
		return null;
	}
}

async function isTrustedOmxPluginMarketplaceSource(source: unknown): Promise<boolean> {
	if (source === getPackageRoot()) return true;
	if (typeof source !== "string" || source.length === 0) return false;
	try {
		const packageJson = JSON.parse(
			await readFile(join(source, "package.json"), "utf-8"),
		) as { name?: unknown };
		return packageJson.name === "oh-my-codex";
	} catch {
		return false;
	}
}

function inferPluginMcpModeFromConfig(configContent: string): SetupMcpMode {
	const states = OMX_FIRST_PARTY_MCP_SERVER_NAMES.map((serverName) =>
		pluginMcpServerEnabled(configContent, serverName),
	);
	return states.length > 0 && states.every((state) => state === true)
		? "compat"
		: "none";
}

export function resolveDoctorPaths(cwd: string, scope: DoctorSetupScope): DoctorPaths {
	if (scope === "project") {
		const codexHomeDir = join(cwd, ".codex");
		return {
			codexHomeDir,
			configPath: join(codexHomeDir, "config.toml"),
			hooksPath: join(codexHomeDir, "hooks.json"),
			promptsDir: join(codexHomeDir, "prompts"),
			skillsDir: projectSkillsDir(cwd),
			agentsDir: codexAgentsDir(codexHomeDir),
			stateDir: omxStateDir(cwd),
		};
	}

	return {
		codexHomeDir: codexHome(),
		configPath: codexConfigPath(),
		hooksPath: join(codexHome(), "hooks.json"),
		promptsDir: codexPromptsDir(),
		skillsDir: userSkillsDir(),
		agentsDir: codexAgentsDir(),
		stateDir: omxStateDir(cwd),
	};
}

type BindingSelectorName = "OMX_SESSION_ID" | "CODEX_SESSION_ID" | "SESSION_ID";
const BINDING_SELECTOR_NAMES: readonly BindingSelectorName[] = [
  "OMX_SESSION_ID",
  "CODEX_SESSION_ID",
  "SESSION_ID",
];

const ROOT_SELECTOR_BY_SOURCE: Partial<Record<StateRootSource, string>> = {
  "team-env": "OMX_TEAM_STATE_ROOT",
  "omx-root-env": "OMX_ROOT",
  "omx-state-root-env": "OMX_STATE_ROOT",
};

function bindingEnvironmentRootSelector(env: NodeJS.ProcessEnv): { source: StateRootSource; selector: string } | undefined {
  if (env.OMX_TEAM_STATE_ROOT?.trim()) return { source: "team-env", selector: "OMX_TEAM_STATE_ROOT" };
  if (env.OMX_ROOT?.trim()) return { source: "omx-root-env", selector: "OMX_ROOT" };
  if (env.OMX_STATE_ROOT?.trim()) return { source: "omx-state-root-env", selector: "OMX_STATE_ROOT" };
  return undefined;
}

function printableBindingComponent(value: string): string {
  return value
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}



function safeSelectedSessionJsonLabel(_path: string | undefined): string | undefined {
  return _path ? "session.json" : undefined;
}
export function sanitizeBindingDiagnosticLine(value: string): string {
  const sanitized = printableBindingComponent(value);
  if (sanitized.length <= 240) return sanitized;
  return `${sanitized.slice(0, 239)}…`;
}

function selectorEvaluation(
  snapshot: CanonicalSessionBindingSnapshot,
  env: NodeJS.ProcessEnv,
): { nonblank: BindingSelectorName[]; bad: BindingSelectorName[]; unverified: BindingSelectorName[] } {
  const nonblank: BindingSelectorName[] = [];
  const bad: BindingSelectorName[] = [];
  const unverified: BindingSelectorName[] = [];
  const aliases = new Set(Object.values(snapshot.verifiedAliases ?? {}));
  // identity-indeterminate and non-runtime-owner snapshots carry no OMX authority, but the
  // recorded ids in session.json still let us tell a matching selector from a mismatch.
  const recordedIds = new Set(
    (snapshot.status === "identity-indeterminate" || snapshot.status === "non-runtime-owner") && snapshot.state
      ? Object.values(verifiedSessionAliases(snapshot.state))
      : [],
  );
  for (const name of BINDING_SELECTOR_NAMES) {
    const raw = env[name];
    if (typeof raw !== "string" || raw.trim() === "") continue;
    nonblank.push(name);
    const normalized = normalizeSessionId(raw);
    const accepted = snapshot.status === "stale-dead"
      ? normalized !== undefined && normalized === snapshot.verifiedAliases?.session_id
      : snapshot.status === "usable"
        ? normalized !== undefined && aliases.has(normalized)
        : false;
    if (accepted) continue;
    if (normalized !== undefined && recordedIds.has(normalized)) unverified.push(name);
    else bad.push(name);
  }
  return { nonblank, bad, unverified };
}


export const evaluateStateRootSessionBinding = selectorEvaluation;
function bindingRecoveryAction(
  snapshot: CanonicalSessionBindingSnapshot,
  rootSelector: string | undefined,
  badSelectors: readonly BindingSelectorName[],
): string {
  const rootClear = rootSelector ? `clear ${rootSelector} only if unintended; ` : "";
  const selectorFix = badSelectors.length > 0 ? "clear or correct listed selectors; " : "";
  if (snapshot.status === "resolution-error") {
    const resolutionRecovery = rootSelector
      ? `${rootClear}then relaunch from intended workspace`
      : "inspect runtime root policy and relaunch";
    return `${selectorFix}${resolutionRecovery}`;
  }
  if (snapshot.status === "absent") {
    return `${selectorFix}${rootClear}relaunch`;
  }
  if (snapshot.status === "read-error") {
    return `${selectorFix}${rootClear}inspect selected session.json path/access; relaunch`;
  }
  if (snapshot.status === "stale-dead") {
    return `${selectorFix}${rootClear}inspect selected session.json owner identity; run omx session pointer recover only for a positively dead, non-reused owner; reused or uncertain identity requires investigation; relaunch after resolution`;
  }
  if (snapshot.status === "non-runtime-owner") {
    return `${selectorFix}${rootClear}run omx session pointer recover to quarantine the live managed Codex daemon pointer; relaunch`;
  }
  return `${selectorFix}${rootClear}inspect selected session.json; verify owner; terminate only verified owner if necessary; relaunch`;
}

function compactCappedBindingRecoveryAction(
  snapshot: CanonicalSessionBindingSnapshot,
  rootSelector: string | undefined,
  badSelectors: readonly BindingSelectorName[],
): string {
  const selectorFix = badSelectors.length > 0 ? "clear or correct listed selectors;" : "";
  const rootClear = rootSelector ? `clear ${rootSelector} only if unintended;` : "";
  const ownerTermination = snapshot.status === "stale-dead"
    || snapshot.status === "foreign-cwd"
    || snapshot.status === "malformed"
    || snapshot.status === "identity-indeterminate"
    ? "terminate only verified owner if necessary;"
    : "";
  if (snapshot.status === "stale-dead") return `${selectorFix}${rootClear}recover only verified-dead non-reused owner;investigate reused/uncertain identity;relaunch`;
  if (snapshot.status === "non-runtime-owner") return `${selectorFix}${rootClear}run omx session pointer recover;relaunch`;
  if (ownerTermination) return `${selectorFix}${rootClear}${ownerTermination}relaunch`;
  if (snapshot.status === "read-error") return `${selectorFix}${rootClear}inspect;relaunch`;
  return `${selectorFix}${rootClear}relaunch`;
}

export function formatStateRootSessionBindingDiagnostic(
  snapshot: CanonicalSessionBindingSnapshot,
  env: NodeJS.ProcessEnv = process.env,
  badSelectors?: readonly BindingSelectorName[],
): string {
  const evaluation = selectorEvaluation(snapshot, env);
  const failedSelectors =
    badSelectors !== undefined
      ? BINDING_SELECTOR_NAMES.filter((name) => badSelectors.includes(name))
      : evaluation.bad;
  const unverifiedSelectors = evaluation.unverified.filter((name) => !failedSelectors.includes(name));
  const reportBadSelectors = failedSelectors;
  const inferred = snapshot.rootSource ? undefined : bindingEnvironmentRootSelector(env);
  const source = snapshot.rootSource ?? inferred?.source ?? "cwd-default";
  const rootSelector = ROOT_SELECTOR_BY_SOURCE[source] ?? inferred?.selector;
  const pointer = snapshot.status;
  const unsafe = (pointer !== "usable" && pointer !== "absent") || failedSelectors.length > 0 || unverifiedSelectors.length > 0;
  const hasUnverifiedSelectors = unverifiedSelectors.length > 0;
  const identityProbeReason =
    snapshot.liveness === "identity-indeterminate"
      ? "process-identity-indeterminate"
      : snapshot.liveness === "stale-dead"
        ? "stale-dead"
        : snapshot.liveness === "usable"
          ? "usable"
          : snapshot.liveness === "non-runtime-owner"
            ? "managed-daemon-not-runtime-owner"
          : undefined;
  const fields = [
    `src=${source}`,
    ...(rootSelector && unsafe ? [`root_selector=${rootSelector}`] : []),
    `ptr=${pointer}`,
    ...(unsafe ? ["binding check made no mutation"] : []),
    `fix=${bindingRecoveryAction(snapshot, rootSelector, failedSelectors)}`,
    ...(safeSelectedSessionJsonLabel(snapshot.selectedSessionJson)
      ? [`selected_session_json=${safeSelectedSessionJsonLabel(snapshot.selectedSessionJson)}`]
      : []),
    ...(reportBadSelectors.length > 0 ? [`bad_selectors=${reportBadSelectors.join(",")}`] : []),
    ...(hasUnverifiedSelectors && identityProbeReason ? [`unverified=${identityProbeReason}`] : []),
  ];
  const raw = fields.join(" ");
  if (raw.length <= 240 && !(rootSelector && unsafe)) return sanitizeBindingDiagnosticLine(raw);

  const staticFields = [
    `src=${source}`,
    ...(rootSelector && unsafe ? [`root_selector=${rootSelector}`] : []),
    `ptr=${pointer}`,
    ...(unsafe ? ["binding check made no mutation"] : []),
  ];
  // Capped output is assembled from whole fields; selector/session evidence is never
  // truncated. The tail form keeps the selected-path proof atomic when all selectors are present.
  const compactRecovery = compactCappedBindingRecoveryAction(snapshot, rootSelector, failedSelectors);
  const selectedSessionLabel = safeSelectedSessionJsonLabel(snapshot.selectedSessionJson);
  const badSelectorsField = reportBadSelectors.length > 0
    ? `bad_selectors=${reportBadSelectors.join(",")}`
    : undefined;
  const compactPointerCode = pointer === "identity-indeterminate"
    ? "indet"
    : pointer === "resolution-error"
      ? "resolve"
      : pointer === "missing-recorded-cwd"
        ? "missing"
        : pointer === "root-mismatch"
          ? "root"
          : pointer === "foreign-cwd"
            ? "foreign"
            : pointer === "stale-dead"
              ? "stale"
              : pointer === "read-error"
                ? "read"
                : pointer;
  if (rootSelector && unsafe) {
    const canonicalFields = [
      `src=${source}`,
      `root=${rootSelector}`,
      `clear=${rootSelector}-if-unintended`,
      `ptr=${compactPointerCode}`,
      ...(failedSelectors.length > 0 ? ["fix=clear/correct"] : []),
      "no-mutation",
      ...(compactRecovery.includes("terminate only verified owner if necessary")
        ? ["owner=terminate-verified-only-if-needed"]
        : []),
      ...(snapshot.status === "stale-dead"
        ? ["recover=dead-nonreused-only", "reused=investigate"]
        : []),
      ...(snapshot.status === "non-runtime-owner" ? ["recover=omx session pointer recover (managed Codex daemon)"] : []),
      ...(selectedSessionLabel ? ["selected=session.json"] : []),
      ...(badSelectorsField ? [badSelectorsField] : []),
      ...(hasUnverifiedSelectors && identityProbeReason ? [`unverified=${identityProbeReason}`] : []),
    ];
    const canonical = canonicalFields.join(";");
    if (canonical.length <= 240) return canonical;
    // Drop the owner advisory before any selector evidence so the line stays within the cap.
    return sanitizeBindingDiagnosticLine(
      canonicalFields.filter((field) => !field.startsWith("owner=")).join(";"),
    );
  }
  const buildCompactFields = (
    selectedEvidence: string | undefined,
    recovery: string,
    includeFixLabel = true,
  ): string[] => [
    ...staticFields,
    ...(includeFixLabel ? [`fix=${recovery}`] : [recovery]),
    ...(selectedEvidence ? [selectedEvidence] : []),
    ...(badSelectorsField ? [badSelectorsField] : []),
    ...(hasUnverifiedSelectors && identityProbeReason ? [`unverified=${identityProbeReason}`] : []),
  ];
  const compactWithFullEvidence = buildCompactFields(
    selectedSessionLabel ? `selected_session_json=${selectedSessionLabel}` : undefined,
    compactRecovery,
  ).join(";");
  if (compactWithFullEvidence.length <= 240) return sanitizeBindingDiagnosticLine(compactWithFullEvidence);

  const selectedTail = selectedSessionLabel ? "session.json" : undefined;
  const compactWithTailEvidence = buildCompactFields(selectedTail, compactRecovery).join(";");
  if (compactWithTailEvidence.length <= 240) return sanitizeBindingDiagnosticLine(compactWithTailEvidence);

  const compactWithoutFixLabel = buildCompactFields(selectedTail, compactRecovery, false).join(";");
  if (compactWithoutFixLabel.length <= 240) return sanitizeBindingDiagnosticLine(compactWithoutFixLabel);

  const compactPointer = pointer === "identity-indeterminate"
    ? "indet"
    : pointer === "resolution-error"
      ? "resolve"
      : pointer === "missing-recorded-cwd"
        ? "missing"
        : pointer === "root-mismatch"
          ? "root"
          : pointer === "foreign-cwd"
            ? "foreign"
            : pointer === "stale-dead"
              ? "stale"
              : pointer === "read-error"
                ? "read"
                : pointer;
  const fallbackFields = [
    `src=${source}`,
    ...(rootSelector && unsafe
      ? [`root=${rootSelector}`, `clear=${rootSelector}-if-unintended`]
      : []),
    `ptr=${compactPointer}`,
    ...(failedSelectors.length > 0 ? ["fix=clear/correct"] : []),
    "no-mutation",
    ...(compactRecovery.includes("terminate only verified owner if necessary")
      ? ["owner=terminate-verified-only-if-needed"]
      : []),
    ...(snapshot.status === "stale-dead"
      ? ["recover=dead-nonreused-only", "reused=investigate"]
      : []),
    ...(snapshot.status === "non-runtime-owner" ? ["recover=omx session pointer recover (managed Codex daemon)"] : []),
    ...(selectedSessionLabel ? ["selected=session.json"] : []),
    ...(badSelectorsField ? [badSelectorsField] : []),
    ...(hasUnverifiedSelectors && identityProbeReason ? [`unverified=${identityProbeReason}`] : []),
  ];
  return sanitizeBindingDiagnosticLine(fallbackFields.join(";"));
}

export function checkStateRootSessionBinding(
  snapshot: CanonicalSessionBindingSnapshot,
  env: NodeJS.ProcessEnv = process.env,
): Check {
  const evaluation = selectorEvaluation(snapshot, env);
  // Codex also supplies a session ID outside OMX-managed sessions. Its presence
  // alone cannot establish a broken binding in an uninitialized workspace.
  // Keep explicit runtime roots/selectors and existing pointers fail-closed.
  if (
    snapshot.status === "absent" && snapshot.rootSource === "cwd-default" &&
    !bindingEnvironmentRootSelector(env) &&
    evaluation.nonblank.length === 1 && evaluation.nonblank[0] === "CODEX_SESSION_ID" &&
    normalizeSessionId(env.CODEX_SESSION_ID) !== undefined
  ) {
    return {
      name: "State root/session binding",
      status: "warn",
      message: "src=cwd-default ptr=absent; Codex session detected but may not be OMX-managed — non-OMX workflows do not require OMX binding. No OMX runtime authority verified; this condition alone does not indicate installation damage. For OMX features: run 'omx' to start an OMX-managed session.",
    };
  }
  let status: Check["status"] = "fail";
  if (
    snapshot.status === "absent" &&
    evaluation.bad.length === 0 &&
    evaluation.unverified.length === 0
  )
    status = "pass";
  else if (
    snapshot.status === "stale-dead" &&
    evaluation.bad.length === 0 &&
    evaluation.unverified.length === 0
  )
    status = "warn";
  else if (
    snapshot.status === "usable" &&
    evaluation.bad.length === 0 &&
    evaluation.unverified.length === 0
  )
    status = "pass";
  else if (
    snapshot.status === "non-runtime-owner" &&
    evaluation.bad.length === 0 &&
    evaluation.unverified.length === 0
  )
    status = "warn";
  const message = formatStateRootSessionBindingDiagnostic(snapshot, env, evaluation.bad);
  return { name: "State root/session binding", status, message };
}

function stateProjectionArchivePath(
	baseStateDir: string,
	sourcePath: string,
	archiveRoot: string,
): string {
	const relativePath = relative(baseStateDir, sourcePath);
	return join(archiveRoot, "state", relativePath);
}

async function collisionSafeArchivePath(path: string): Promise<string> {
	if (!existsSync(path)) return path;
	const suffix = path.endsWith(".json") ? ".json" : "";
	const stem = suffix ? path.slice(0, -suffix.length) : path;
	for (let index = 1; ; index += 1) {
		const candidate = `${stem}.${index}${suffix}`;
		if (!existsSync(candidate)) return candidate;
	}
}

/**
 * Archive non-authoritative mode-state projections without interpreting their
 * workflow contents. The canonical session pointer selects the one current
 * session scope; all other mode projection files are stale by ownership.
 */
export async function repairStateProjections(
	cwd: string,
	env: NodeJS.ProcessEnv = process.env,
): Promise<StateProjectionRepairResult> {
	const result: StateProjectionRepairResult = {
		archived: [],
		preserved: [],
		skipped: [],
	};
	const snapshot = await readCanonicalSessionBindingSnapshot(cwd, env);
	const baseStateDir = snapshot.baseStateDir;
	if (!baseStateDir || ["resolution-error", "read-error", "malformed", "missing-recorded-cwd", "root-mismatch", "foreign-cwd"].includes(snapshot.status)) {
		return result;
	}

	const currentSessionId = snapshot.state && ["usable", "identity-indeterminate"].includes(snapshot.status)
		? normalizeSessionId(snapshot.state.session_id)
		: undefined;
	const stateDirs = [baseStateDir];
	try {
		const sessionsRoot = join(baseStateDir, "sessions");
		const sessionEntries = await readdir(sessionsRoot, { withFileTypes: true });
		for (const entry of sessionEntries) {
			if (entry.isDirectory() && normalizeSessionId(entry.name) === entry.name) {
				stateDirs.push(join(sessionsRoot, entry.name));
			}
		}
	} catch {
		// A missing sessions directory is normal; the canonical root is enough.
	}
	const archiveRoot = join(dirname(baseStateDir), "archive");
	for (const stateDir of stateDirs) {
		const isRoot = stateDir === baseStateDir;
		const sessionId = isRoot ? undefined : basename(stateDir);
		const preserveDir = isRoot
			? currentSessionId === undefined
			: sessionId === currentSessionId;
		let entries: string[];
		try {
			entries = await readdir(stateDir);
		} catch {
			continue;
		}
		for (const entry of entries) {
			if (!isModeStateFilename(entry)) continue;
			const sourcePath = join(stateDir, entry);
			if (preserveDir) {
				result.preserved.push(sourcePath);
				continue;
			}
			try {
				const sourceStat = await lstat(sourcePath);
				if (!sourceStat.isFile()) {
					result.skipped.push(`${sourcePath}: not a regular projection file`);
					continue;
				}
				const destination = await collisionSafeArchivePath(
					stateProjectionArchivePath(baseStateDir, sourcePath, archiveRoot),
				);
				await mkdir(dirname(destination), { recursive: true });
				await rename(sourcePath, destination);
				result.archived.push(destination);
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				result.skipped.push(`${sourcePath}: ${message}`);
			}
		}
	}
	return result;
}

export async function doctor(options: DoctorOptions = {}): Promise<void> {
	if (options.team) {
		await doctorTeam();
		return;
	}

	const cwd = process.cwd();
  const bindingSnapshot = await readCanonicalSessionBindingSnapshot(cwd, process.env, {
    inspection: process.platform === "darwin",
  });
	const scopeResolution = await resolveDoctorScope(cwd);
	const paths = resolveDoctorPaths(cwd, scopeResolution.scope);
	if (options.repairState) {
		const repair = await repairStateProjections(cwd);
		console.log(
			`State projection repair: archived ${repair.archived.length}, preserved ${repair.preserved.length}, skipped ${repair.skipped.length}`,
		);
		for (const skipped of repair.skipped) console.log(`  skipped: ${skipped}`);
		console.log();
	}
	const recoveryTracker: RegularFileDurabilityTracker = { degraded: false };
	const recovery = await recoverNativeHookClaimJournal(
		paths.codexHomeDir,
		wrapNativeHookClaimJournalDurability(
			doctorClaimJournalDurabilityOverride ?? createNativeHookClaimJournalDurability(process.platform),
			recoveryTracker,
		),
	);
	recordRegularFileSyncOutcome(recoveryTracker, recovery.outcome);
	emitDegradedDurabilityWarning("native-hook claim-journal recovery", recoveryTracker);
	const scopeSourceMessage =
		scopeResolution.source === "persisted"
			? " (from .omx/setup-scope.json)"
			: scopeResolution.source === "config"
				? " (inferred from Codex plugin config)"
			: "";
	if (options.force) {
		if (options.dryRun) {
			const check = await checkRepoArtifactOwnership(cwd);
			if (check.status !== "pass") {
				console.log(`Dry run: ${check.message}`);
				console.log();
			}
		} else {
			const repair = await repairRepoArtifactOwnership(cwd);
			if (repair.repaired > 0 || repair.skipped.length > 0) {
				console.log(
					`Repo artifact ownership repair: ${repair.repaired} path(s) repaired${
						repair.skipped.length > 0
							? `, ${repair.skipped.length} skipped (${repair.skipped.join("; ")})`
							: ""
					}`,
				);
				console.log();
			}
		}
	}

	console.log("oh-my-codex doctor");
	console.log("==================\n");
	console.log(
		`Resolved setup scope: ${scopeResolution.scope}${scopeSourceMessage}`,
	);
	if (scopeResolution.installMode) {
		console.log(
			`Resolved setup install mode: ${scopeResolution.installMode}${scopeSourceMessage}`,
		);
	}
	if (scopeResolution.mcpMode) {
		console.log(
			`Resolved setup MCP mode: ${scopeResolution.mcpMode}${scopeSourceMessage}`,
		);
	}
	console.log();

	const checks: Check[] = [];

	// Check 1: Codex CLI installed
	checks.push(checkCodexCli());

	// Check 2: Node.js version
	checks.push(checkNodeVersion());

	const processIdentityCheck = checkProcessIdentityReadiness();
	if (processIdentityCheck) checks.push(processIdentityCheck);

	// Check 2.5: Explore harness readiness
	const exploreRoutingState = await resolveExploreRoutingState(paths.configPath);
	checks.push(
		checkExploreHarness(process.platform, process.env, {
			exploreRoutingEnabled: exploreRoutingState.enabled,
		}),
	);

	// Check 3: Codex home directory
	checks.push(checkDirectory("Codex home", paths.codexHomeDir));

	// Check 4: Config file
	const configCheck = await checkConfig(paths.configPath, scopeResolution.scope);
	checks.push(configCheck);
	const multiAgentCompatibilityCheck = await checkLegacyMultiAgentCompatibility(
		paths.configPath,
		scopeResolution.scope,
	);
	if (multiAgentCompatibilityCheck) checks.push(multiAgentCompatibilityCheck);

	// Check 4.1: unchanged OMX-seeded context defaults
	if (configCheck.status !== "fail") {
		const seededContextDefaultsCheck = await checkSeededContextDefaults(
			paths.configPath,
		);
		if (seededContextDefaultsCheck) checks.push(seededContextDefaultsCheck);
	}

	// Check 4.25: Native hooks coverage
	const nativeHooksCheck = await checkNativeHooks(paths.hooksPath, paths.configPath, {
		codexHomeDir: paths.codexHomeDir,
		installMode: scopeResolution.installMode,
	});
	checks.push(nativeHooksCheck);
	checks.push(await checkNativeHookDistSmoke());
	if (options.verbose) {
		const postCompactRuntimeCheck = await checkNativePostCompactHookRuntime(
			paths.hooksPath,
			cwd,
			paths.codexHomeDir,
			{ nativeHooksCheck },
		);
		if (postCompactRuntimeCheck) checks.push(postCompactRuntimeCheck);
	}
	const runtimeMirrorCheck = await checkNativeHookRuntimeMirrors(cwd, paths.hooksPath);
	if (runtimeMirrorCheck) checks.push(runtimeMirrorCheck);

	// Check 4.5: Explore routing default
	checks.push(checkExploreRoutingFromState(exploreRoutingState));

	// Check 4.6: Lore commit guard default
	checks.push(await checkLoreCommitGuard(paths.configPath));

	// Check 4.7: External process guards
	const externalProcessGuardCheck = await checkExternalCodexProcessGuards();
	if (externalProcessGuardCheck) checks.push(externalProcessGuardCheck);

	// Check 5: Prompts installed
	checks.push(
		await checkPrompts(paths.promptsDir, scopeResolution.installMode),
	);

	// Check 6: Skills installed
	checks.push(await checkSkills(paths, scopeResolution.installMode));
	if (scopeResolution.installMode === "plugin") {
		checks.push(await checkPluginVersionDiagnostics(paths.codexHomeDir));
	}

	// Check 6.25: Native reviewer roles required by RALPLAN/Autopilot
	const nativeReviewerRolesCheck = checkNativeReviewerRoles(
		paths,
		scopeResolution.installMode,
	);
	if (nativeReviewerRolesCheck) checks.push(nativeReviewerRolesCheck);

	// Check 6.4: Spark/model lane routing (issue #2757)
	checks.push(checkSparkRouting(paths));
	checks.push(await checkNativeAgentConfigDrift(paths, cwd));

	// Check 6.5: Legacy/current skill-root overlap
	if (scopeResolution.scope === "user") {
		checks.push(await checkLegacySkillRootOverlap());
	}

	// Check 7: AGENTS.md in project
	checks.push(
		await checkAgentsMd(
			scopeResolution.scope,
			paths.codexHomeDir,
			scopeResolution.installMode,
		),
	);

	// Check 8: State directory
  if (bindingSnapshot.status === "resolution-error") {
    checks.push({
      name: "State dir",
      status: "fail",
      message: "effective root unavailable (binding resolution-error)",
    });
  } else {
    checks.push(checkDirectory("State dir", bindingSnapshot.baseStateDir ?? paths.stateDir));
  }
  checks.push(checkStateRootSessionBinding(bindingSnapshot, process.env));
  if (process.platform === "darwin") {
    const locks = await inspectStateLocks(cwd, bindingSnapshot);
    checks.push({
      name: "State lock namespace",
      status: locks.severity,
      message: `${locks.status} — ${locks.message}`,
    });
    if (locks.severity === "fail") process.exitCode = 1;
  }
	checks.push(await checkRepoArtifactOwnership(cwd));
	checks.push(await checkCredentialProvenance(scopeResolution.scope, process.env));

	// Check 9: MCP servers configured
	checks.push(
		await checkMcpServers(
			paths.configPath,
			scopeResolution.installMode,
			scopeResolution.mcpMode,
		),
	);

	// Check 10: Prompt triage
	checks.push(checkPromptTriage());

	// Print results
	let passCount = 0;
	let warnCount = 0;
	let failCount = 0;

	for (const check of checks) {
		const icon =
			check.status === "pass"
				? "[OK]"
				: check.status === "warn"
					? "[!!]"
					: "[XX]";
		console.log(`  ${icon} ${check.name}: ${check.message}`);
		if (check.status === "pass") passCount++;
		else if (check.status === "warn") warnCount++;
		else failCount++;
	}

	console.log(
		`\nResults: ${passCount} passed, ${warnCount} warnings, ${failCount} failed`,
	);

	if (failCount > 0) {
		console.log('\nReview failed checks above. Follow the check-specific recovery guidance; inspect invalid or ambiguous hook documents manually because doctor will not modify them.');

	} else if (warnCount > 0) {
		console.log(
			"\nReview warnings above. Follow the check-specific recovery guidance.",
		);
	} else {
		console.log("\nAll checks passed! oh-my-codex is ready.");
	}
}

interface TeamDoctorIssue {
	code:
		| "delayed_status_lag"
		| "slow_shutdown"
		| "orphan_tmux_session"
		| "resume_blocker"
		| "prompt_resume_unavailable"
		| "stale_leader"
		| "worker_policy_root_unusable";
	message: string;
	severity: "warn" | "fail";
}

async function doctorTeam(): Promise<void> {
	console.log("oh-my-codex doctor --team");
	console.log("=========================\n");

	const issues = await collectTeamDoctorIssues(process.cwd());
	if (issues.length === 0) {
		console.log("  [OK] team diagnostics: no issues");
		console.log("\nAll team checks passed.");
		return;
	}

	const failureCount = issues.filter(
		(issue) => issue.severity === "fail",
	).length;
	const warningCount = issues.length - failureCount;

	for (const issue of issues) {
		const icon = issue.severity === "warn" ? "[!!]" : "[XX]";
		console.log(`  ${icon} ${issue.code}: ${issue.message}`);
	}

	console.log(`\nResults: ${warningCount} warnings, ${failureCount} failed`);
	// Ensure non-zero exit for `omx doctor --team` failures.
	if (failureCount > 0) process.exitCode = 1;
}

async function collectTeamDoctorIssues(
	cwd: string,
): Promise<TeamDoctorIssue[]> {
	const issues: TeamDoctorIssue[] = [];
	const stateDir = omxStateDir(cwd);
	const teamsRoot = join(stateDir, "team");
	const nowMs = Date.now();
	const lagThresholdMs = 60_000;
	const shutdownThresholdMs = 30_000;
	const leaderStaleThresholdMs = 180_000;

	// Rust-first: if the runtime bridge is enabled, use Rust-authored readiness
	// and authority as the semantic truth source for runtime health.
	if (isBridgeEnabled()) {
		const bridge = getDefaultBridge(stateDir);
		const readiness = bridge.readReadiness();
		const authority = bridge.readAuthority();
		if (readiness && !readiness.ready) {
			for (const reason of readiness.reasons) {
				issues.push({
					code: "resume_blocker",
					message: `runtime not ready: ${reason}`,
					severity: "fail",
				});
			}
		}
		if (authority?.stale) {
			issues.push({
				code: "stale_leader",
				message: `authority stale (owner: ${authority.owner ?? "unknown"}): ${authority.stale_reason ?? "unknown reason"}`,
				severity: "fail",
			});
		}
	}

	const teamDirs: string[] = [];
	if (existsSync(teamsRoot)) {
		const entries = await readdir(teamsRoot, { withFileTypes: true });
		for (const e of entries) {
			if (e.isDirectory()) teamDirs.push(e.name);
		}
	}

	const tmuxSessions = listTeamTmuxSessions();
	const tmuxUnavailable = tmuxSessions === null;
	const knownTeamSessions = new Set<string>();

	for (const teamName of teamDirs) {
		const teamDir = join(teamsRoot, teamName);
		const manifestPath = join(teamDir, "manifest.v2.json");
		const configPath = join(teamDir, "config.json");

		let tmuxSession = `omx-team-${teamName}`;
		let workerLaunchMode: "interactive" | "prompt" = "interactive";
		let promptWorkers: Array<{ name?: string; pid?: number }> = [];
		if (existsSync(manifestPath)) {
			try {
				const raw = await readFile(manifestPath, "utf-8");
				const parsed = JSON.parse(raw) as {
					tmux_session?: string;
					policy?: { worker_launch_mode?: string };
					workers?: Array<{ name?: string; pid?: number }>;
				};
				if (
					typeof parsed.tmux_session === "string" &&
					parsed.tmux_session.trim() !== ""
				) {
					tmuxSession = parsed.tmux_session;
				}
				if (parsed.policy?.worker_launch_mode === "prompt") {
					workerLaunchMode = "prompt";
				}
				if (Array.isArray(parsed.workers)) promptWorkers = parsed.workers;
			} catch {
				// ignore malformed manifest
			}
		} else if (existsSync(configPath)) {
			try {
				const raw = await readFile(configPath, "utf-8");
				const parsed = JSON.parse(raw) as {
					tmux_session?: string;
					worker_launch_mode?: string;
					workers?: Array<{ name?: string; pid?: number }>;
				};
				if (
					typeof parsed.tmux_session === "string" &&
					parsed.tmux_session.trim() !== ""
				) {
					tmuxSession = parsed.tmux_session;
				}
				if (parsed.worker_launch_mode === "prompt") {
					workerLaunchMode = "prompt";
				}
				if (Array.isArray(parsed.workers)) promptWorkers = parsed.workers;
			} catch {
				// ignore malformed config
			}
		}

		knownTeamSessions.add(tmuxSession);

		if (workerLaunchMode === "prompt") {
			for (const worker of promptWorkers) {
				const pid = worker.pid ?? 0;
				if (Number.isFinite(pid) && pid > 0 && isPidAlive(pid)) {
					issues.push({
						code: "prompt_resume_unavailable",
						message: `${teamName}/${worker.name ?? "unknown"} pid ${pid} appears to be running, but doctor cannot verify that the PID still belongs to the original prompt-mode worker after CLI restart; if this is the original worker, shut it down or start a new team`,
						severity: "warn",
					});
				}
			}
		} else if (!tmuxUnavailable && !tmuxSessions.has(tmuxSession)) {
			// resume_blocker: only meaningful if tmux is available to query for interactive teams.
			issues.push({
				code: "resume_blocker",
				message: `${teamName} references missing tmux session ${tmuxSession}`,
				severity: "fail",
			});
		}

		// delayed_status_lag + slow_shutdown checks
		const workersRoot = join(teamDir, "workers");
		if (!existsSync(workersRoot)) continue;
		const workers = await readdir(workersRoot, { withFileTypes: true });
		for (const worker of workers) {
			if (!worker.isDirectory()) continue;
			const workerDir = join(workersRoot, worker.name);
			const statusPath = join(workerDir, "status.json");
			const heartbeatPath = join(workerDir, "heartbeat.json");
			const shutdownReqPath = join(workerDir, "shutdown-request.json");
			const shutdownAckPath = join(workerDir, "shutdown-ack.json");

			if (existsSync(statusPath) && existsSync(heartbeatPath)) {
				try {
					const [statusRaw, hbRaw] = await Promise.all([
						readFile(statusPath, "utf-8"),
						readFile(heartbeatPath, "utf-8"),
					]);
					const status = JSON.parse(statusRaw) as { state?: string };
					const hb = JSON.parse(hbRaw) as { last_turn_at?: string };
					const lastTurnMs = hb.last_turn_at
						? Date.parse(hb.last_turn_at)
						: NaN;
					if (
						status.state === "working" &&
						Number.isFinite(lastTurnMs) &&
						nowMs - lastTurnMs > lagThresholdMs
					) {
						issues.push({
							code: "delayed_status_lag",
							message: `${teamName}/${worker.name} working with stale heartbeat`,
							severity: "fail",
						});
					}
				} catch {
					// ignore malformed files
				}
			}

			if (existsSync(shutdownReqPath) && !existsSync(shutdownAckPath)) {
				try {
					const reqRaw = await readFile(shutdownReqPath, "utf-8");
					const req = JSON.parse(reqRaw) as { requested_at?: string };
					const reqMs = req.requested_at ? Date.parse(req.requested_at) : NaN;
					if (Number.isFinite(reqMs) && nowMs - reqMs > shutdownThresholdMs) {
						issues.push({
							code: "slow_shutdown",
							message: `${teamName}/${worker.name} has stale shutdown request without ack`,
							severity: "fail",
						});
					}
				} catch {
					// ignore malformed files
				}
			}

			// #3536: run the same runtime preflight the native hook applies. A
			// worker whose metadata cannot establish an authoritative context, or
			// whose verified state root still yields an unusable Conductor policy
			// root, would be denied at runtime while doctor reports all-pass.
			const identityPath = join(workerDir, "identity.json");
			if (existsSync(identityPath)) {
				try {
					const identity = JSON.parse(await readFile(identityPath, "utf-8")) as Record<string, unknown>;
					const manifestForWorker = existsSync(manifestPath)
						? JSON.parse(await readFile(manifestPath, "utf-8")) as Record<string, unknown>
						: {};
					const workerCwd = typeof identity.worktree_path === "string" && identity.worktree_path.trim() !== ""
						? identity.worktree_path.trim()
						: typeof identity.working_dir === "string" ? identity.working_dir.trim() : "";
					const identityStateRoot = typeof identity.team_state_root === "string" && identity.team_state_root.trim() !== ""
						? identity.team_state_root.trim()
						: stateDir;
					const leaderCwd = typeof manifestForWorker.leader_cwd === "string" ? manifestForWorker.leader_cwd.trim() : "";
					if (workerCwd) {
						const workerEnv = {
							OMX_TEAM_INTERNAL_WORKER: `${teamName}/${worker.name}`,
							OMX_TEAM_STATE_ROOT: identityStateRoot,
							OMX_TEAM_LEADER_CWD: leaderCwd,
						} as NodeJS.ProcessEnv;
						const evidence = await resolveAuthoritativeTeamWorkerContext(workerCwd, { env: workerEnv });
						if (!evidence) {
							issues.push({
								code: "worker_policy_root_unusable",
								message: `${teamName}/${worker.name} identity/config/manifest metadata does not establish an authoritative worker context; runtime authorization would deny this worker`,
								severity: "fail",
							});
						} else {
							const selectedStateDir = resolveSessionPointerContext(workerCwd, workerEnv).baseStateDir;
							const policyRoot = resolveConductorPolicyRoot(selectedStateDir, workerCwd, evidence);
							if (!policyRoot.valid) {
								issues.push({
									code: "worker_policy_root_unusable",
									message: `${teamName}/${worker.name} selected state root ${selectedStateDir} has no usable canonical session cwd and no verified Team-root binding; runtime authorization would deny this worker`,
									severity: "fail",
								});
							}
						}
					}
				} catch {
					// ignore malformed worker metadata
				}
			}
		}
	}

	// stale_leader: team has active workers but leader has no recent activity
	const hudStatePath = join(stateDir, "hud-state.json");
	const leaderActivityPath = join(stateDir, "leader-runtime-activity.json");
	if (
		(existsSync(hudStatePath) || existsSync(leaderActivityPath)) &&
		teamDirs.length > 0
	) {
		try {
			const leaderIsStale = await isLeaderRuntimeStale(
				stateDir,
				leaderStaleThresholdMs,
				nowMs,
			);

			if (leaderIsStale && !tmuxUnavailable) {
				// Check if any team tmux session has live worker panes
				for (const teamName of teamDirs) {
					const session = knownTeamSessions.has(`omx-team-${teamName}`)
						? `omx-team-${teamName}`
						: [...knownTeamSessions].find((s) => s.includes(teamName));
					if (!session || !tmuxSessions.has(session)) continue;
					issues.push({
						code: "stale_leader",
						message: `${teamName} has active tmux session but leader has no recent activity`,
						severity: "fail",
					});
				}
			}
		} catch {
			// ignore malformed HUD state
		}
	}

	// orphan_tmux_session: session exists but no matching team state
	if (!tmuxUnavailable) {
		for (const session of tmuxSessions) {
			if (!knownTeamSessions.has(session)) {
				issues.push({
					code: "orphan_tmux_session",
					message: `${session} exists without matching team state (possibly external project)`,
					severity: "warn",
				});
			}
		}
	}

	return dedupeIssues(issues);
}

function isPidAlive(pid: number): boolean {
  if (!Number.isFinite(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ESRCH') return false;
    return false;
  }
}

function dedupeIssues(issues: TeamDoctorIssue[]): TeamDoctorIssue[] {
	const seen = new Set<string>();
	const out: TeamDoctorIssue[] = [];
	for (const issue of issues) {
		const key = `${issue.code}:${issue.message}`;
		if (seen.has(key)) continue;
		seen.add(key);
		out.push(issue);
	}
	return out;
}

function listTeamTmuxSessions(): Set<string> | null {
	const { result: res } = spawnPlatformCommandSync(
		"tmux",
		["list-sessions", "-F", "#{session_name}"],
		{ encoding: "utf-8" },
	);
	if (res.error) {
		// tmux binary unavailable or not executable.
		return null;
	}

	if (res.status !== 0) {
		const stderr = (res.stderr || "").toLowerCase();
		// tmux installed but no server/session is running.
		if (
			stderr.includes("no server running") ||
			stderr.includes("failed to connect to server")
		) {
			return new Set();
		}
		return null;
	}

	const sessions = (res.stdout || "")
		.split("\n")
		.map((s) => s.trim())
		.filter((s) => s.startsWith("omx-team-"));
	return new Set(sessions);
}

function checkCodexCli(): Check {
	const { result } = spawnPlatformCommandSync("codex", ["--version"], {
		encoding: "utf-8",
		stdio: ["pipe", "pipe", "pipe"],
	});
	if (result.error) {
		const code = (result.error as NodeJS.ErrnoException).code;
		const kind = classifySpawnError(result.error as NodeJS.ErrnoException);
		if (kind === "missing") {
			return {
				name: "Codex CLI",
				status: "fail",
				message: "not found - install from https://github.com/openai/codex",
			};
		}
		if (kind === "blocked") {
			return {
				name: "Codex CLI",
				status: "fail",
				message: `found but could not be executed in this environment (${code || "blocked"})`,
			};
		}
		return {
			name: "Codex CLI",
			status: "fail",
			message: `probe failed - ${result.error.message}`,
		};
	}
	if (result.status === 0) {
		const version = (result.stdout || "").trim();
		return {
			name: "Codex CLI",
			status: "pass",
			message: `installed (${version})`,
		};
	}
	const stderr = (result.stderr || "").trim();
	return {
		name: "Codex CLI",
		status: "fail",
		message:
			stderr !== ""
				? `probe failed - ${stderr}`
				: `probe failed with exit ${result.status}`,
	};
}

function checkNodeVersion(): Check {
	const major = parseInt(process.versions.node.split(".")[0] ?? "0", 10);
	if (isNaN(major)) {
		return {
			name: "Node.js",
			status: "fail",
			message: `v${process.versions.node} (unable to parse major version)`,
		};
	}
	if (major >= 20) {
		return {
			name: "Node.js",
			status: "pass",
			message: `v${process.versions.node}`,
		};
	}
	return {
		name: "Node.js",
		status: "fail",
		message: `v${process.versions.node} (need >= 20)`,
	};
}

export function checkProcessIdentityReadiness(
	options: ProcessIdentityReadinessOptions = {},
): Check | null {
	const platform = options.platform ?? process.platform;
	if (platform !== "darwin" && platform !== "win32") return null;

	const pid = options.pid ?? process.pid;
	const provider = options.provider ?? defaultProcessInspectionProvider;
	try {
		const observation = provider.observeProcess(pid, platform);
		if (
			observation.kind === "identity"
			&& isValidProcessIdentity(observation.identity)
			&& observation.identity.platform === platform
		) {
			return {
				name: "Process identity",
				status: "pass",
				message: "native process identity provider is ready",
			};
		}

		const reason = observation.kind === "identity"
			? isValidProcessIdentity(observation.identity)
				? "platform mismatch"
				: "provider response unverifiable"
			: observation.kind === "gone"
				? "current process not identified"
				: observation.kind === "denied"
					? "provider access denied"
					: observation.kind === "unsupported"
						? "provider unavailable"
						: "provider response unverifiable";
		// The native runtime is hydrated to the version-keyed cache, not shipped
		// in the npm tarball. The foreground repair command retries hydration and
		// surfaces its failure instead of looping through an opaque update.
		const remedy = observation.kind === "unsupported"
			? "run `omx native-runtime hydrate` in the foreground to retry native runtime hydration and report errors, then rerun doctor; session pointer recovery works without the native runtime"
			: "reinstall or update OMX and rerun doctor";
		return {
			name: "Process identity",
			status: "fail",
			message: `native process identity is unavailable (${reason}); ${remedy}`,
		};
	} catch {
		return {
			name: "Process identity",
			status: "fail",
			message: "native process identity is unavailable (provider response unverifiable); reinstall or update OMX and rerun doctor",
		};
	}
}

export function checkExploreHarness(
	platform: NodeJS.Platform = process.platform,
	env: NodeJS.ProcessEnv = process.env,
	options: { exploreRoutingEnabled?: boolean } = {},
): Check {
	const override = env[EXPLORE_BIN_ENV]?.trim();
	const exploreRoutingEnabled = options.exploreRoutingEnabled ?? isExploreCommandRoutingEnabled(env);
	if (!override && !exploreRoutingEnabled) {
		return {
			name: "Explore Harness",
			status: "pass",
			message:
				"skipped: omx explore is hard-deprecated and explore routing is disabled by default; use omx sparkshell for shell-native read-only evidence",
		};
	}

	const packageRoot = getPackageRoot();
	const manifestPath = join(packageRoot, "crates", "omx-explore", "Cargo.toml");
	if (!existsSync(manifestPath)) {
		return {
			name: "Explore Harness",
			status: "warn",
			message:
				"Rust harness sources not found in this install (omx explore unavailable until packaged or OMX_EXPLORE_BIN is set)",
		};
	}

	if (override) {
		const resolved = join(packageRoot, override);
		if (existsSync(override) || existsSync(resolved)) {
			return {
				name: "Explore Harness",
				status: "pass",
				message: `${EXPLORE_BIN_ENV} configured (${override})`,
			};
		}
		return {
			name: "Explore Harness",
			status: "warn",
			message: `OMX_EXPLORE_BIN is set but path was not found (${override})`,
		};
	}

	const unsupportedReason = getBuiltinExploreHarnessUnsupportedReason(
		platform,
		env,
	);
	if (unsupportedReason) {
		return {
			name: "Explore Harness",
			status: "warn",
			message: unsupportedReason,
		};
	}

	const packaged = resolvePackagedExploreHarnessCommand(packageRoot);
	if (packaged) {
		return {
			name: "Explore Harness",
			status: "pass",
			message: `ready (packaged native binary: ${packaged.command})`,
		};
	}

	const { result } = spawnPlatformCommandSync("cargo", ["--version"], {
		encoding: "utf-8",
		stdio: ["pipe", "pipe", "pipe"],
	});
	if (result.error) {
		const kind = classifySpawnError(result.error as NodeJS.ErrnoException);
		if (kind === "missing") {
			return {
				name: "Explore Harness",
				status: "warn",
				message: `Rust harness sources are packaged, but no compatible packaged prebuilt or cargo was found (install Rust or set ${EXPLORE_BIN_ENV} for omx explore)`,
			};
		}
		return {
			name: "Explore Harness",
			status: "warn",
			message: `Rust harness sources are packaged, but cargo probe failed (${result.error.message})`,
		};
	}

	if (result.status === 0) {
		const version = (result.stdout || "").trim();
		return {
			name: "Explore Harness",
			status: "pass",
			message: `ready (${version || "cargo available"})`,
		};
	}

	return {
		name: "Explore Harness",
		status: "warn",
		message: `Rust harness sources are packaged, but cargo probe failed with exit ${result.status} (install Rust or set ${EXPLORE_BIN_ENV})`,
	};
}

function checkDirectory(name: string, path: string): Check {
	if (existsSync(path)) {
		return { name, status: "pass", message: path };
	}
	return { name, status: "warn", message: `${path} (not created yet)` };
}
/**
 * Issue #3629: under project scope the launch resolves CODEX_HOME to the
 * per-session runtime mirror of <project>/.codex; Codex resolves credentials
 * from that CODEX_HOME only. Report whether credential provenance is available
 * (the caller's own auth.json, which launch seeds into the ephemeral mirror).
 * Stat-only: the credential file is never read, parsed, or logged.
 */
async function checkCredentialProvenance(scope: DoctorSetupScope, env: NodeJS.ProcessEnv): Promise<Check> {
	if (scope !== "project") {
		return {
			name: "Credential provenance",
			status: "pass",
			message: "user scope launches read credentials from the default Codex home",
		};
	}
	const explicit = typeof env.CODEX_HOME === "string" && env.CODEX_HOME.trim() !== "";
	const source = await resolveUserCredentialSource(env);
	if (source.status === "found") {
		return {
			name: "Credential provenance",
			status: "pass",
			message: explicit
				? "CODEX_HOME is explicit; its auth.json will be used as-is"
				: "user auth.json will be seeded into the project launch home (no copy into the project)",
		};
	}
	if (source.status === "unsafe") {
		return {
			name: "Credential provenance",
			status: explicit ? "pass" : "fail",
			message: explicit
				? "CODEX_HOME is explicit but its auth.json is not a regular readable file; log in with `codex login` or `omx auth`"
				: "auth.json in the default Codex home is not a regular readable file; project-scope launches will run unauthenticated — log in with `codex login` or `omx auth`",
		};
	}
	return {
		name: "Credential provenance",
		status: explicit ? "pass" : "fail",
		message: explicit
			? "CODEX_HOME is explicit but has no auth.json; log in with `codex login` or `omx auth`"
			: "no readable auth.json in the default Codex home; project-scope launches will run unauthenticated — log in with `codex login` or `omx auth`",
	};
}

function currentProcessUid(): number | undefined {
	return typeof process.getuid === "function" ? process.getuid() : undefined;
}

function currentProcessGid(): number | undefined {
	return typeof process.getgid === "function" ? process.getgid() : undefined;
}

function remediationCommand(repoRoot: string): string {
	return `sudo chown -R $(id -u):$(id -g) ${JSON.stringify(repoRoot)}`;
}

function formatArtifactPath(repoRoot: string, path: string): string {
	const rel = relative(repoRoot, path);
	return rel === "" ? "." : rel;
}

function formatArtifactIssue(repoRoot: string, issue: RepoArtifactIssue): string {
	const owner =
		typeof issue.uid === "number" && typeof issue.gid === "number"
			? ` uid=${issue.uid} gid=${issue.gid}`
			: "";
	return `${formatArtifactPath(repoRoot, issue.path)} (${issue.reason}${owner})`;
}

function shouldReportOwnerMismatch(
	uid: number | undefined,
	currentUid: number | undefined,
): boolean {
	if (currentUid === 0) return false;
	if (typeof uid !== "number") return false;
	if (uid === 0) return true;
	return typeof currentUid === "number" && uid !== currentUid;
}

function isOwnershipIssue(issue: RepoArtifactIssue): boolean {
	return issue.type === "ownership";
}

async function collectRepoArtifactOwnershipIssues(
	repoRoot: string,
	options: RepoArtifactScanOptions = {},
): Promise<RepoArtifactIssue[]> {
	if (process.platform === "win32") return [];
	const currentUid = options.currentUid ?? currentProcessUid();
	const maxExamples = options.maxExamples ?? 20;
	const statPath = options.statPath ?? lstat;
	const readDir = options.readDir ?? readdir;
	const accessPath = options.accessPath ?? access;
	const issues: RepoArtifactIssue[] = [];
	const visited = new Set<string>();

	async function visit(path: string): Promise<void> {
		if (issues.length >= maxExamples) return;
		let info: RepoArtifactStats;
		try {
			info = await statPath(path);
		} catch {
			return;
		}
		if (info.isSymbolicLink()) return;

		const uid = typeof info.uid === "number" ? info.uid : undefined;
		const gid = typeof info.gid === "number" ? info.gid : undefined;
		let reason: RepoArtifactIssue["reason"] | null = null;
		if (uid === 0) {
			if (currentUid !== 0) reason = "root-owned";
		} else if (shouldReportOwnerMismatch(uid, currentUid)) reason = "owner-mismatch";
		else {
			try {
				await accessPath(path, constants.W_OK);
			} catch {
				reason = "not-writable";
			}
		}
		if (reason) {
			issues.push({
				path,
				reason,
				type: reason === "not-writable" ? "writability" : "ownership",
				uid,
				gid,
			});
		}
		if (issues.length >= maxExamples || !info.isDirectory()) return;
		if (visited.has(path)) return;
		visited.add(path);

		let entries: string[];
		try {
			entries = await readDir(path);
		} catch {
			return;
		}
		for (const entry of entries) {
			await visit(join(path, entry));
			if (issues.length >= maxExamples) return;
		}
	}

	for (const dir of REPO_ARTIFACT_DIRS) {
		const root = join(repoRoot, dir);
		if (existsSync(root)) await visit(root);
	}
	return issues;
}

export async function checkRepoArtifactOwnership(
	repoRoot: string,
	options: RepoArtifactScanOptions = {},
): Promise<Check> {
	const issues = await collectRepoArtifactOwnershipIssues(repoRoot, options);
	if (issues.length === 0) {
		return {
			name: "Repo artifact ownership",
			status: "pass",
			message: "repo-local .omx/.beads artifacts are writable by the current user",
		};
	}

	const examples = issues
		.slice(0, options.maxExamples ?? 5)
		.map((issue) => formatArtifactIssue(repoRoot, issue))
		.join("; ");
	const repair = remediationCommand(repoRoot);
	return {
		name: "Repo artifact ownership",
		status: "warn",
		message: `${issues.length} root-owned, owner-mismatched, or non-writable repo artifact(s): ${examples}. Safe remediation: ${repair}. Automatic repair is only run by \"omx doctor --force\" when the repo root is owned by the current user.`,
	};
}

export async function repairRepoArtifactOwnership(
	repoRoot: string,
	options: RepoArtifactRepairOptions = {},
): Promise<{ repaired: number; skipped: string[] }> {
	if (process.platform === "win32") return { repaired: 0, skipped: [] };
	const currentUid = options.currentUid ?? currentProcessUid();
	const currentGid = options.currentGid ?? currentProcessGid();
	if (typeof currentUid !== "number" || typeof currentGid !== "number") {
		return { repaired: 0, skipped: ["current uid/gid unavailable"] };
	}
	const statPath = options.statPath ?? lstat;
	const repoInfo = await statPath(repoRoot);
	if (repoInfo.uid !== currentUid) {
		return { repaired: 0, skipped: ["repo root is not owned by the current user"] };
	}
	const issues = await collectRepoArtifactOwnershipIssues(repoRoot, {
		...options,
		currentUid,
		currentGid,
		maxExamples: Number.MAX_SAFE_INTEGER,
		statPath,
	});
	const ownershipIssues = issues.filter(isOwnershipIssue);
	const writabilityIssues = issues.filter((issue) => !isOwnershipIssue(issue));
	const chownPath = options.chownPath ?? chown;
	let repaired = 0;
	const skipped: string[] = [];
	for (const issue of writabilityIssues) {
		skipped.push(`${formatArtifactPath(repoRoot, issue.path)}: not writable by current user`);
	}
	for (const issue of ownershipIssues) {
		try {
			await chownPath(issue.path, currentUid, currentGid);
			repaired++;
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			skipped.push(`${formatArtifactPath(repoRoot, issue.path)}: ${message}`);
		}
	}
	return { repaired, skipped };
}

function validateToml(content: string): string | null {
	try {
		parseToml(content);
		return null;
	} catch (error) {
		if (error instanceof Error) {
			return error.message;
		}
		return "unknown TOML parse error";
	}
}

export async function checkLegacyMultiAgentCompatibility(
	configPath: string,
	scope: DoctorSetupScope,
): Promise<Check | null> {
	if (!existsSync(configPath)) return null;

	try {
		const content = await readFile(configPath, "utf-8");
		if (validateToml(content)) return null;

		const affected = Object.values(analyzeLegacyMultiAgentConfig(content).assessments).filter(
			(assessment) => assessment.state !== "absent",
		);
		if (affected.length === 0) return null;

		const details = affected
			.map(
				({ key, state, reasonCode }) =>
					`${key} (${state}; ${reasonCode})`,
			)
			.join(", ");
		return {
			name: "GPT-5.6 multi-agent compatibility",
			status: "warn",
			message:
				`${scope} scope config at ${configPath}: ${details}. ` +
				"OMX preserves these settings because historical ownership cannot be proven. " +
				`Back up ${configPath}, remove only keys you confirm OMX authored, rerun omx setup --scope ${scope}, then omx doctor. ` +
				"Setup does not auto-delete them.",
		};
	} catch {
		return null;
	}
}

async function checkConfig(configPath: string, scope: DoctorSetupScope): Promise<Check> {
	if (!existsSync(configPath)) {
		const resolvedConfigPath = resolve(configPath);
		const codexHomeHint = scope === "user" && process.env.CODEX_HOME
			&& resolvedConfigPath === resolve(codexConfigPath())
			? ` CODEX_HOME is set, so this is the active Codex config path.`
			: "";
		const setupTarget = scope === "project" ? "this project scope" : "this Codex home";
		return {
			name: "Config",
			status: "warn",
			message:
				`config.toml not found at ${resolvedConfigPath}.${codexHomeHint} ` +
				`This check did not create it; run "omx setup" for ${setupTarget} to repair.`,
		};
	}

	try {
		const content = await readFile(configPath, "utf-8");
		const tomlError = validateToml(content);

		if (tomlError) {
			const hint =
				tomlError.includes("Can't redefine existing key") ||
				tomlError.includes("duplicate") ||
				tomlError.includes("[tui]")
					? "possible duplicate TOML table such as [tui]"
					: "invalid TOML syntax";

			return {
				name: "Config",
				status: "fail",
				message: `invalid config.toml (${hint})`,
			};
		}

		if (hasLegacyOmxTeamRunTable(content)) {
			return {
				name: "Config",
				status: "warn",
				message:
					'retired [mcp_servers.omx_team_run] table still present; run "omx setup --force" to repair the config',
			};
		}

		const hasOmx = content.includes("omx_") || content.includes("oh-my-codex");
		if (hasOmx) {
			return {
				name: "Config",
				status: "pass",
				message: "config.toml has OMX entries",
			};
		}

		return {
			name: "Config",
			status: "warn",
			message:
				'config.toml exists but no OMX entries yet (expected before first setup; run "omx setup --force" once)',
		};
	} catch {
		return {
			name: "Config",
			status: "fail",
			message: "cannot read config.toml",
		};
	}
}

async function checkSeededContextDefaults(
	configPath: string,
): Promise<Check | null> {
	if (!existsSync(configPath)) return null;

	try {
		const content = await readFile(configPath, "utf-8");
		if (!hasExactOmxSeededBehavioralDefaultsPair(content)) return null;

		return {
			name: "Legacy OMX context defaults",
			status: "warn",
			message:
				"config.toml contains unchanged OMX-seeded context defaults; rerun \"omx setup\" to migrate them. Doctor did not rewrite config.",
		};
	} catch {
		return null;
	}
}

type ExploreRoutingState =
	| { source: "env"; enabled: boolean }
	| { source: "config"; enabled: boolean }
	| { source: "default"; enabled: false; reason: "missing-config" | "unset" }
	| { source: "unreadable"; enabled: false };

async function resolveExploreRoutingState(
	configPath: string,
	env: NodeJS.ProcessEnv = process.env,
): Promise<ExploreRoutingState> {
	const envValue = env[OMX_EXPLORE_CMD_ENV];
	if (typeof envValue === "string") {
		return { source: "env", enabled: isExploreCommandRoutingEnabled(env) };
	}

	if (!existsSync(configPath)) {
		return { source: "default", enabled: false, reason: "missing-config" };
	}

	try {
		const content = await readFile(configPath, "utf-8");
		const parsed = parseToml(content) as {
			env?: Record<string, unknown>;
			shell_environment_policy?: { set?: Record<string, unknown> };
		};
		const configuredValue =
			parsed?.shell_environment_policy?.set?.USE_OMX_EXPLORE_CMD ??
			parsed?.env?.USE_OMX_EXPLORE_CMD;

		if (typeof configuredValue === "string") {
			return {
				source: "config",
				enabled: isExploreCommandRoutingEnabled({
					USE_OMX_EXPLORE_CMD: configuredValue,
				}),
			};
		}

		return { source: "default", enabled: false, reason: "unset" };
	} catch {
		return { source: "unreadable", enabled: false };
	}
}

function checkExploreRoutingFromState(state: ExploreRoutingState): Check {
	if (state.source === "env") {
		if (state.enabled) {
			return {
				name: "Explore routing",
				status: "warn",
				message:
					"deprecated compatibility routing enabled by environment override; remove USE_OMX_EXPLORE_CMD or set it to 0 and use normal Codex repo inspection or omx sparkshell instead",
			};
		}
		return {
			name: "Explore routing",
			status: "pass",
			message:
				"deprecated compatibility routing disabled by environment override (recommended)",
		};
	}

	if (state.source === "config") {
		if (state.enabled) {
			return {
				name: "Explore routing",
				status: "warn",
				message:
					'deprecated compatibility routing enabled in config.toml; set USE_OMX_EXPLORE_CMD = "0" under [shell_environment_policy.set] and use normal Codex repo inspection or omx sparkshell instead',
			};
		}
		return {
			name: "Explore routing",
			status: "pass",
			message:
				"deprecated compatibility routing disabled in config.toml (recommended)",
		};
	}

	if (state.source === "unreadable") {
		return {
			name: "Explore routing",
			status: "fail",
			message: "cannot read config.toml for explore routing check",
		};
	}

	return {
		name: "Explore routing",
		status: "pass",
		message:
			state.reason === "missing-config"
				? "deprecated by default (config.toml not found yet)"
				: "deprecated by default",
	};
}

const LORE_COMMIT_GUARD_EXPLICIT_OPT_OUT_VALUES = new Set([
	"0",
	"false",
	"no",
	"off",
]);

async function checkLoreCommitGuard(configPath: string): Promise<Check> {
	const envValue = process.env[OMX_LORE_COMMIT_GUARD_ENV];
	if (typeof envValue === "string") {
		if (isLoreCommitGuardEnabled(process.env)) {
			return {
				name: "Lore commit guard",
				status: "pass",
				message: "enabled by environment opt-in",
			};
		}
		if (!isExplicitLoreCommitGuardOptOut(envValue)) {
			return {
				name: "Lore commit guard",
				status: "warn",
				message:
					"invalid environment value; Lore commit enforcement is disabled until OMX_LORE_COMMIT_GUARD is set to 1, true, yes, or on",
			};
		}
		return {
			name: "Lore commit guard",
			status: "pass",
			message: "disabled by environment/default opt-out; enable with OMX_LORE_COMMIT_GUARD=1",
		};
	}

	if (!existsSync(configPath)) {
		return {
			name: "Lore commit guard",
			status: "pass",
			message: "disabled by default (config.toml not found yet)",
		};
	}

	try {
		const content = await readFile(configPath, "utf-8");
		const parsed = parseToml(content) as {
			env?: Record<string, unknown>;
			shell_environment_policy?: { set?: Record<string, unknown> };
		};
		const configuredValue =
			parsed?.shell_environment_policy?.set?.[OMX_LORE_COMMIT_GUARD_ENV] ??
			parsed?.env?.[OMX_LORE_COMMIT_GUARD_ENV];

		if (typeof configuredValue === "string") {
			if (isLoreCommitGuardEnabled({
				[OMX_LORE_COMMIT_GUARD_ENV]: configuredValue,
			})) {
				return {
					name: "Lore commit guard",
					status: "pass",
					message: "enabled by config.toml opt-in",
				};
			}
			if (!isExplicitLoreCommitGuardOptOut(configuredValue)) {
				return {
					name: "Lore commit guard",
					status: "warn",
					message:
						'invalid config.toml value; Lore commit enforcement is disabled until OMX_LORE_COMMIT_GUARD = "1" (or true/yes/on) is set under [shell_environment_policy.set]',
				};
			}
			return {
				name: "Lore commit guard",
				status: "pass",
				message:
					'disabled in config.toml/default opt-out; set OMX_LORE_COMMIT_GUARD = "1" under [shell_environment_policy.set] to enable Lore commit enforcement',
			};
		}

		return {
			name: "Lore commit guard",
			status: "pass",
			message: "disabled by default",
		};
	} catch {
		return {
			name: "Lore commit guard",
			status: "fail",
			message: "cannot read config.toml for Lore commit guard check",
		};
	}
}

function isExplicitLoreCommitGuardOptOut(value: string): boolean {
	return LORE_COMMIT_GUARD_EXPLICIT_OPT_OUT_VALUES.has(
		value.trim().toLowerCase(),
	);
}

interface ExternalCodexProcessGuardOptions {
	platform?: NodeJS.Platform;
	homeDir?: string;
}

function decodeBasicXmlEntities(value: string): string {
	return value
		.replaceAll("&amp;", "&")
		.replaceAll("&lt;", "<")
		.replaceAll("&gt;", ">")
		.replaceAll("&quot;", '"')
		.replaceAll("&apos;", "'");
}

function extractPlistStrings(content: string): string[] {
	return [...content.matchAll(/<string>([^<]+)<\/string>/g)].map((match) =>
		decodeBasicXmlEntities(match[1]?.trim() ?? ""),
	);
}

function extractPlistLabel(content: string, fallback: string): string {
	const labelMatch = content.match(
		/<key>Label<\/key>\s*<string>([^<]+)<\/string>/,
	);
	return decodeBasicXmlEntities(labelMatch?.[1]?.trim() || fallback);
}

async function readExistingTextFile(path: string): Promise<string> {
	try {
		return await readFile(path, "utf-8");
	} catch {
		return "";
	}
}

function expandLaunchAgentPath(value: string, homeDir: string): string {
	if (value === "~") return homeDir;
	if (value.startsWith("~/")) return join(homeDir, value.slice(2));
	if (value === "$HOME") return homeDir;
	if (value.startsWith("$HOME/")) return join(homeDir, value.slice(6));
	if (value === "${HOME}") return homeDir;
	if (value.startsWith("${HOME}/")) return join(homeDir, value.slice(8));
	return value;
}

function classifyExternalCodexProcessGuard(
	plistContent: string,
	combinedContent: string,
): string | null {
	const lowerPlist = plistContent.toLowerCase();
	const lower = combinedContent.toLowerCase();
	if (
		lower.includes("codex-mcp-child-guard") ||
		lower.includes("codex_mcp_child_guard") ||
		combinedContent.includes("CODEX_MCP_GUARD_DEDUPE_APP_CHILDREN") ||
		(lower.includes("codex app-server") &&
			lower.includes("pgrep -p") &&
			lower.includes("kill"))
	) {
		return "Codex app-server MCP child dedupe";
	}
	if (
		(lowerPlist.includes("codex-xcode-mcp-guard") ||
			lowerPlist.includes("codex_xcode_mcp_guard")) &&
		lower.includes("xcodebuildmcp") &&
		lower.includes("kill")
	) {
		return "XcodeBuildMCP cleanup";
	}
	return null;
}

export async function checkExternalCodexProcessGuards(
	options: ExternalCodexProcessGuardOptions = {},
): Promise<Check | null> {
	const platform = options.platform ?? process.platform;
	if (platform !== "darwin") return null;

	const homeDir = options.homeDir ?? process.env.HOME;
	if (!homeDir) return null;

	const launchAgentsDir = join(homeDir, "Library", "LaunchAgents");
	if (!existsSync(launchAgentsDir)) return null;

	let entries: string[];
	try {
		entries = await readdir(launchAgentsDir);
	} catch {
		return null;
	}

	const findings: string[] = [];
	for (const entry of entries) {
		if (!entry.endsWith(".plist")) continue;
		const plistPath = join(launchAgentsDir, entry);
		const plistContent = await readExistingTextFile(plistPath);
		if (plistContent.trim() === "") continue;

		const loweredPlist = plistContent.toLowerCase();
		if (
			!loweredPlist.includes("codex") &&
			!loweredPlist.includes("mcp") &&
			!loweredPlist.includes("omx")
		) {
			continue;
		}

		let combinedContent = plistContent;
		for (const value of extractPlistStrings(plistContent)) {
			const expandedValue = expandLaunchAgentPath(value, homeDir);
			if (!expandedValue.startsWith("/")) continue;
			if (!existsSync(expandedValue)) continue;
			combinedContent += `\n${await readExistingTextFile(expandedValue)}`;
		}

		const reason = classifyExternalCodexProcessGuard(
			plistContent,
			combinedContent,
		);
		if (!reason) continue;

		const label = extractPlistLabel(plistContent, entry);
		findings.push(`${label} (${reason})`);
	}

	if (findings.length === 0) return null;

	return {
		name: "External process guards",
		status: "warn",
		message: `external LaunchAgent(s) may terminate Codex/MCP helper processes outside OMX setup ownership: ${findings.join(", ")}; unload/remove them before attributing SIGTERM or transport resets to standard OMX MCP configuration`,
	};
}

export interface NativeHookCheckContext {
	codexFeaturesListOutput?: string;
	codexHomeDir: string;
	installMode?: SetupInstallMode;
	platform?: NodeJS.Platform;
}


function isEnabledTomlValue(value: unknown): boolean {
	return value === true || (typeof value === "string" && ["1", "true", "yes", "on"].includes(value.trim().toLowerCase()));
}

function configHasOmxEntries(configContent: string): boolean {
	return configContent.includes("omx_") || configContent.includes("oh-my-codex");
}

export function configEnablesPluginScopedHooks(
	configContent: string,
	featuresListOutput = probeInstalledCodexFeatureList(),
	featuresProbeUnavailable = featuresListOutput === null,
): boolean {
	const featureFlag = featuresProbeUnavailable
		? null
		: resolveCodexPluginHookFeatureFlag({ featuresListOutput });
	// A completed probe is authoritative: when it selected a capability the
	// capability-specific checks below decide; when the listing resolved no
	// usable plugin hook capability (featureFlag null with a listing present),
	// stale config must not override that negative evidence. Config-only
	// inference is allowed only when the probe is genuinely unavailable
	// (no binary, spawn failure, timeout); it never claims verified runtime
	// capability on its own.
	const parse = (content: string) => {
		const parsed = parseToml(content) as {
			plugin_hooks?: unknown;
			features?: Record<string, unknown>;
		};
		const { plugin } = getParsedPluginMarketplaceConfig(content);
		return { parsed, pluginEnabled: plugin?.enabled === true };
	};
	const legacyPluginHooksEnabled = (content: string) => {
		const { parsed } = parse(content);
		return (
			isEnabledTomlValue(parsed.plugin_hooks) ||
			isEnabledTomlValue(parsed.features?.plugin_hooks)
		);
	};
	try {
		if (featureFlag === "plugin_hooks") {
			return legacyPluginHooksEnabled(configContent);
		}
		const { parsed, pluginEnabled } = parse(configContent);
		const nativeHooks = parsed.features?.hooks ?? parsed.features?.codex_hooks;
		if (featureFlag === "hooks") {
			return pluginEnabled && (nativeHooks === undefined || isEnabledTomlValue(nativeHooks));
		}
		if (!featuresProbeUnavailable) return false;
		// Probe unavailable: config-only inference from a trusted setup-written
		// configuration. Requires the enabled trusted plugin registration for
		// canonical hooks enablement; the retired spelling is accepted as the
		// legacy supported row.
		return (
			legacyPluginHooksEnabled(configContent) ||
			(pluginEnabled &&
				(nativeHooks === undefined || isEnabledTomlValue(nativeHooks)))
		);
	} catch {
		// Config is not parseable TOML: capability-aware last-resort regex using
		// the same spelling each known capability would accept, with the same
		// enabled-plugin proof requirement for the canonical spelling when the
		// probe is unavailable. Never a second trust-validation path.
		if (featureFlag === "plugin_hooks") {
			return /^\s*plugin_hooks\s*=\s*(?:true|1|"true"|"1"|"yes"|"on")\s*$/m.test(configContent);
		}
		if (featureFlag === "hooks") {
			return /^\s*hooks\s*=\s*(?:true|1|"true"|"1"|"yes"|"on")\s*$/m.test(configContent);
		}
		if (!featuresProbeUnavailable) return false;
		return /^\s*(?:plugin_hooks|hooks)\s*=\s*(?:true|1|"true"|"1"|"yes"|"on")\s*$/m.test(configContent);
	}
}

function trimNativeHookDetailTerminalPeriod(detail: string): string {
	return detail.endsWith(".") ? detail.slice(0, -1) : detail;
}

function formatNativeHookDiagnostics(
	diagnostics: readonly {
		eventName: string;
		groupIndex: number;
		handlerIndex?: number;
		message: string;
	}[],
): string {
	return diagnostics
		.map((diagnostic) => {
			const coordinate = `${diagnostic.eventName}[${diagnostic.groupIndex}]${
				diagnostic.handlerIndex === undefined
					? ""
					: `.${diagnostic.handlerIndex}`
			}`;
			return `${coordinate}: ${trimNativeHookDetailTerminalPeriod(diagnostic.message)}`;
		})
		.join("; ");
}

function isJsonRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

const WINDOWS_SHIM_SCAN_EVENTS = [
	"PreToolUse",
	"PermissionRequest",
	"PostToolUse",
	"PreCompact",
	"PostCompact",
	"SessionStart",
	"UserPromptSubmit",
	"SubagentStart",
	"SubagentStop",
	"Stop",
] as const;

function effectiveWindowsHookCommand(handler: Record<string, unknown>): string | null {
	const commandWindows = handler.commandWindows;
	if (typeof commandWindows === "string") return commandWindows;
	const commandWindowsSnakeCase = handler.command_windows;
	if (typeof commandWindowsSnakeCase === "string") return commandWindowsSnakeCase;
	return typeof handler.command === "string" ? handler.command : null;
}

function referencedWindowsNativeHookShimPaths(
	root: Record<string, unknown>,
	diagnostics: readonly {
		code: string;
		eventName: string;
		groupIndex: number;
		handlerIndex?: number;
	}[],
	codexHomeDir: string,
): string[] {
	if (!isJsonRecord(root.hooks)) return [];

	const skippedGroups = new Set(
		diagnostics
			.filter((diagnostic) => diagnostic.code === "invalid_matcher")
			.map((diagnostic) => `${diagnostic.eventName}:${diagnostic.groupIndex}`),
	);
	const skippedHandlers = new Set(
		diagnostics
			.filter((diagnostic) => diagnostic.code === "async_command" || diagnostic.code === "empty_command")
			.map((diagnostic) => `${diagnostic.eventName}:${diagnostic.groupIndex}:${diagnostic.handlerIndex}`),
	);
	const shimPaths = new Set<string>();
	for (const eventName of WINDOWS_SHIM_SCAN_EVENTS) {
		const eventGroups = root.hooks[eventName];
		if (!Array.isArray(eventGroups)) continue;
		for (const [groupIndex, group] of eventGroups.entries()) {
			if (skippedGroups.has(`${eventName}:${groupIndex}`) || !isJsonRecord(group) || !Array.isArray(group.hooks)) continue;
			for (const [handlerIndex, handler] of group.hooks.entries()) {
				if (
					skippedHandlers.has(`${eventName}:${groupIndex}:${handlerIndex}`) ||
					!isJsonRecord(handler) ||
					handler.type !== "command"
				) continue;
				const command = effectiveWindowsHookCommand(handler);
				if (!command) continue;
				const shimPath = parseManagedCodexNativeHookWindowsShimCommand(command, {
					platform: "win32",
					codexHomeDir,
				});
				if (shimPath) shimPaths.add(shimPath);
			}
		}
	}
	return [...shimPaths];
}

async function checkWindowsNativeHookShimParentTopology(
	shimPath: string,
	codexHomeDir: string,
): Promise<Check | null> {
	let ancestorPath = dirname(shimPath);
	for (;;) {
		try {
			const ancestorStat = await lstat(ancestorPath);
			if (ancestorStat.isSymbolicLink() || !ancestorStat.isDirectory()) {
				return {
					name: "Native hooks",
					status: "fail",
					message: `referenced Windows native hook shim at ${shimPath} has an unsafe parent topology at ${ancestorPath}; doctor will not follow or modify it`,
				};
			}
		} catch {
			return {
				name: "Native hooks",
				status: "fail",
				message: `referenced Windows native hook shim at ${shimPath} has a parent topology that cannot be safely validated; doctor will not follow or modify it`,
			};
		}
		if (ancestorPath === codexHomeDir) return null;
		const parentPath = dirname(ancestorPath);
		if (parentPath === ancestorPath) {
			return {
				name: "Native hooks",
				status: "fail",
				message: `referenced Windows native hook shim at ${shimPath} is outside the controlled Codex home topology; doctor will not follow or modify it`,
			};
		}
		ancestorPath = parentPath;
	}
}

async function checkWindowsNativeHookShims(
	root: Record<string, unknown>,
	diagnostics: Parameters<typeof referencedWindowsNativeHookShimPaths>[1],
	codexHomeDir: string,
	requireCurrent = false,
): Promise<Check | null> {
	const expected = Buffer.from(
		buildManagedCodexNativeHookWindowsShimContent(getPackageRoot()),
		"utf-8",
	);
	for (const shimPath of referencedWindowsNativeHookShimPaths(root, diagnostics, codexHomeDir)) {
		let shimContent: Buffer;
		try {
			const shimStat = await lstat(shimPath);
			if (shimStat.isSymbolicLink() || !shimStat.isFile()) {
				return {
					name: "Native hooks",
					status: "fail",
					message: `referenced Windows native hook shim at ${shimPath} is not a regular file; doctor will not follow or modify it`,
				};
			}
			if (shimStat.nlink !== 1) {
				return {
					name: "Native hooks",
					status: "fail",
					message: `referenced Windows native hook shim at ${shimPath} is hard-linked; doctor will not execute or modify it`,
				};
			}
			shimContent = await readFile(shimPath);
			const topologyCheck = await checkWindowsNativeHookShimParentTopology(
				shimPath,
				codexHomeDir,
			);
			if (topologyCheck) return topologyCheck;
		} catch (error) {
			const code = typeof error === "object" && error !== null && "code" in error
				? String(error.code)
				: undefined;
			return {
				name: "Native hooks",
				status: "fail",
				message: code === "ENOENT"
					? `referenced Windows native hook shim is missing at ${shimPath}; manually reinstall the matching oh-my-codex version because doctor will not create or modify shims`
					: `cannot read referenced Windows native hook shim at ${shimPath}; inspect it and manually reinstall the matching oh-my-codex version because doctor will not modify shims`,
			};
		}
		const ownership = classifyManagedCodexNativeHookWindowsShimOwnership(shimContent, expected);
		if (ownership === "modified") {
			return {
				name: "Native hooks",
				status: "fail",
				message: `referenced Windows native hook shim at ${shimPath} is not an exact current or complete historical generated shim; it may be modified, truncated, have extra content, or use ambiguous encoding. Manually reinstall the matching oh-my-codex version because doctor will not overwrite it`,
			};
		}
		if (requireCurrent && ownership !== "current") {
			return {
				name: "Native hooks",
				status: "warn",
				message: `referenced Windows native hook shim at ${shimPath} is a complete historical generated shim, but verbose execution requires exact current shim bytes; run "omx setup" to migrate it before retrying`,
			};
		}
	}
	return null;
}

const MANAGED_HOOK_TRUST_KEY_LABELS: Record<
	(typeof MANAGED_HOOK_EVENTS)[number],
	string
> = {
	SessionStart: "session_start",
	PreToolUse: "pre_tool_use",
	PostToolUse: "post_tool_use",
	UserPromptSubmit: "user_prompt_submit",
	PreCompact: "pre_compact",
	PostCompact: "post_compact",
	SubagentStart: "subagent_start",
	SubagentStop: "subagent_stop",
	Stop: "stop",
};

function getMissingManagedHookEventsFromPlan(
	plan: Pick<ManagedCodexHooksPlan, "priorTrustState">,
): (typeof MANAGED_HOOK_EVENTS)[number][] {
	return MANAGED_HOOK_EVENTS.filter((eventName) => {
		const label = MANAGED_HOOK_TRUST_KEY_LABELS[eventName];
		const keyPattern = new RegExp(`:${label}:\\d+:\\d+$`);
		return !Object.keys(plan.priorTrustState).some((key) => keyPattern.test(key));
	});
}

function getOmxManagedEventsCoverage(content: string, options: { matchPlugin?: boolean } = {}): Set<string> | null {
	try {
		const parsed = JSON.parse(content) as { hooks?: Record<string, unknown> };
		if (!parsed || typeof parsed !== "object" || typeof parsed.hooks !== "object" || parsed.hooks === null) {
			return new Set();
		}
		const covered = new Set<string>();
		for (const eventName of MANAGED_HOOK_EVENTS) {
			const entries = parsed.hooks?.[eventName];
			if (!Array.isArray(entries)) continue;
			const hasOmxCoverage = entries.some((entry) => {
				if (!entry || typeof entry !== "object") return false;
				const hooks = (entry as { hooks?: unknown }).hooks;
				if (!Array.isArray(hooks)) return false;
				return hooks.some((hook) => {
					if (!hook || typeof hook !== "object") return false;
					const command = (hook as { command?: unknown }).command;
					if (typeof command !== "string") return false;
					if (options.matchPlugin) {
						return command.includes("codex-native-hook.mjs");
					} else {
						return isManagedCodexHookCommand(command);
					}
				});
			});
			if (hasOmxCoverage) {
				covered.add(eventName);
			}
		}
		return covered;
	} catch {
		return null;
	}
}

function pluginHooksJsonHasNativeCoverage(content: string): boolean | null {
	const covered = getOmxManagedEventsCoverage(content, { matchPlugin: true });
	if (covered === null) return null;
	return covered.size === MANAGED_HOOK_EVENTS.length;
}

async function getUntrustedOmxPluginCacheEntryKind(cacheDir: string): Promise<"a symlink" | "a non-directory entry" | null> {
	try {
		const stats = await lstat(cacheDir);
		if (stats.isSymbolicLink()) return "a symlink";
		if (!stats.isDirectory()) return "a non-directory entry";
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "ENOENT") return null;
	}
	return null;
}

function untrustedOmxPluginCacheRecoveryMessage(cacheDir: string, entryKind: "a symlink" | "a non-directory entry"): string {
	return `expected plugin cache path ${cacheDir} is ${entryKind}; automatic repair preserves unverified content; ${getUntrustedOmxPluginCacheRecoveryHint(cacheDir)}`;
}

async function checkPluginScopedNativeHooks(
	codexHomeDir: string,
	setupHooksPath: string,
): Promise<Check> {
	const setupHooksPathDescription = existsSync(setupHooksPath)
		? `existing hooks.json at ${setupHooksPath} is retained read-only and validated separately because plugin-scoped hooks are enabled`
		: `setup-owned hooks.json is intentionally absent at ${setupHooksPath}`;
	const packagedMarketplace = await resolvePackagedOmxMarketplace(getPackageRoot());
	if (!packagedMarketplace) {
		return {
			name: "Native hooks",
			status: "warn",
			message:
				`plugin-scoped hooks are enabled and ${setupHooksPathDescription}, but packaged ${OMX_LOCAL_MARKETPLACE_NAME} metadata was not found`,
		};
	}

	const version = await packagedOmxPluginVersion(packagedMarketplace);
	const expectedCacheDir = version
		? join(codexHomeDir, "plugins", "cache", OMX_LOCAL_MARKETPLACE_NAME, "oh-my-codex", version)
		: join(codexHomeDir, "plugins", "cache", OMX_LOCAL_MARKETPLACE_NAME, "oh-my-codex", "<version>");
	const expectedHooksPath = join(expectedCacheDir, "hooks", "hooks.json");
	const expectedHookLauncherPath = join(expectedCacheDir, "hooks", "codex-native-hook.mjs");
	const expectedPinnedLauncherPath = join(expectedCacheDir, "hooks", "omx-command.json");
	const untrustedCacheEntryKind = await getUntrustedOmxPluginCacheEntryKind(expectedCacheDir);
	if (untrustedCacheEntryKind) {
		return {
			name: "Native hooks",
			status: "warn",
			message: `plugin-scoped hooks are enabled, but ${untrustedOmxPluginCacheRecoveryMessage(expectedCacheDir, untrustedCacheEntryKind)}`,
		};
	}
	const state = await readOmxPluginCacheState(expectedCacheDir);

	if (!state) {
		if (existsSync(join(expectedCacheDir, ".codex-plugin", "plugin.json"))) {
			const launcherIncompat = await getPinnedLauncherIncompatibilityReason(expectedCacheDir, packagedMarketplace);
			if (launcherIncompat) {
				return {
					name: "Native hooks",
					status: "warn",
					message:
						`plugin-scoped hooks are enabled, but cached launcher in ${expectedCacheDir} is incompatible (${launcherIncompat.reason}); ${setupHooksPathDescription}; run \`${PLUGIN_LAUNCHER_RECOVERY_HINT}\``,
				};
			}
		}
		return {
			name: "Native hooks",
			status: "warn",
			message:
				`plugin-scoped hooks are enabled, but the expected Codex plugin cache manifest is missing at ${join(expectedCacheDir, ".codex-plugin", "plugin.json")}; ${setupHooksPathDescription}; run \`${PLUGIN_LAUNCHER_RECOVERY_HINT}\` to refresh the plugin cache`,
		};
	}

	if (state.hooksPointer !== "./hooks/hooks.json") {
		return {
			name: "Native hooks",
			status: "warn",
			message:
				`plugin-scoped hooks are enabled, but the Codex plugin cache manifest points hooks to ${String(state.hooksPointer)} instead of ./hooks/hooks.json at ${expectedHooksPath}; run \`${PLUGIN_LAUNCHER_RECOVERY_HINT}\` to refresh the plugin cache`,
		};
	}

	for (const expectedPath of [expectedHooksPath, expectedHookLauncherPath, expectedPinnedLauncherPath]) {
		if (!existsSync(expectedPath)) {
			if (expectedPath === expectedPinnedLauncherPath) {
				const launcherIncompat = await getPinnedLauncherIncompatibilityReason(expectedCacheDir, packagedMarketplace);
				if (launcherIncompat) {
					return {
						name: "Native hooks",
						status: "warn",
						message:
							`plugin-scoped hooks are enabled, but cached launcher in ${expectedCacheDir} is incompatible (${launcherIncompat.reason}); ${setupHooksPathDescription}; run \`${PLUGIN_LAUNCHER_RECOVERY_HINT}\``,
					};
				}
			}
			return {
				name: "Native hooks",
				status: "warn",
				message:
					`plugin-scoped hooks are enabled, but expected plugin hook file is missing at ${expectedPath}; ${setupHooksPathDescription}; run \`${PLUGIN_LAUNCHER_RECOVERY_HINT}\` to refresh the plugin cache`,
			};
		}
	}

	if (!(await pluginHookCacheMatchesPackaged(expectedCacheDir, packagedMarketplace))) {
		const launcherIncompat = await getPinnedLauncherIncompatibilityReason(expectedCacheDir, packagedMarketplace);
		if (launcherIncompat) {
			return {
				name: "Native hooks",
				status: "warn",
				message:
					`plugin-scoped hooks are enabled, but cached launcher in ${expectedCacheDir} is incompatible (${launcherIncompat.reason}); ${setupHooksPathDescription}; run \`${PLUGIN_LAUNCHER_RECOVERY_HINT}\``,
			};
		}
		return {
			name: "Native hooks",
			status: "warn",
			message:
				`plugin-scoped hooks are enabled, but cached plugin hook files or pinned hook launcher in ${expectedCacheDir} do not match the packaged plugin; ${setupHooksPathDescription}; run \`${PLUGIN_LAUNCHER_RECOVERY_HINT}\` to refresh the plugin cache`,
		};
	}

	let hookContent: string;
	try {
		hookContent = await readFile(expectedHooksPath, "utf-8");
	} catch {
		return {
			name: "Native hooks",
			status: "fail",
			message: `cannot read plugin-scoped hooks.json at ${expectedHooksPath}`,
		};
	}

	const hasCoverage = pluginHooksJsonHasNativeCoverage(hookContent);
	if (hasCoverage === null) {
		return {
			name: "Native hooks",
			status: "fail",
			message: `invalid plugin-scoped hooks.json at ${expectedHooksPath}`,
		};
	}
	if (!hasCoverage) {
		return {
			name: "Native hooks",
			status: "warn",
			message:
				`plugin-scoped hooks.json at ${expectedHooksPath} is missing OMX native coverage for one or more events; run \`${PLUGIN_LAUNCHER_RECOVERY_HINT}\` to refresh the plugin cache`,
		};
	}

	const smokeCwd = await mkdtemp(join(tmpdir(), "omx-doctor-plugin-hook-"));
	try {
		const payload = JSON.stringify({
			hook_event_name: "UserPromptSubmit",
			session_id: "omx-doctor-plugin-hook-smoke",
			transcript_path: join(smokeCwd, "nonexistent-transcript.jsonl"),
			cwd: smokeCwd,
			prompt: "doctor plugin hook smoke test",
		});
		const result = spawnSync(process.execPath, [expectedHookLauncherPath], {
			cwd: smokeCwd,
			encoding: "utf-8",
			env: {
				...process.env,
				OMX_NATIVE_HOOK_DOCTOR_SMOKE: "1",
				OMX_ROOT: join(smokeCwd, ".omx-doctor-root"),
				OMX_SESSION_ID: "omx-doctor-plugin-hook-smoke",
				OMX_SOURCE_CWD: smokeCwd,
				OMX_ENTRY_PATH: join(getPackageRoot(), "dist", "cli", "omx.js"),
				OMX_CODEX_LAUNCH_ID: "omx-doctor-plugin-hook-smoke-launch",
				OMX_STARTUP_CWD: smokeCwd,
			},
			input: payload,
			timeout: 5_000,
		});
		if (result.error) {
			return {
				name: "Native hooks",
				status: "fail",
				message: `plugin-scoped native hook smoke failed to run from ${expectedHookLauncherPath} (${result.error.message})`,
			};
		}
		if (result.status !== 0) {
			const detail = (result.stderr || result.stdout || `exit ${result.status}`).trim();
			return {
				name: "Native hooks",
				status: "fail",
				message: `plugin-scoped native hook smoke failed from ${expectedHookLauncherPath} (${detail})`,
			};
		}
	} finally {
		await rm(smokeCwd, { recursive: true, force: true });
	}

	return {
		name: "Native hooks",
		status: "pass",
		message:
			`plugin-scoped hooks are enabled; ${setupHooksPathDescription}, and plugin cache native hook coverage smoke passed via ${expectedHooksPath}`,
	};
}

function decodeStrictUtf8(bytes: Buffer): string | null {
	try {
		const content = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
		return Buffer.from(content, "utf-8").equals(bytes) ? content : null;
	} catch {
		return null;
	}
}

async function combinePluginAndGlobalNativeHookChecks(
	plugin: Check,
	global: Check | null,
	hooksPath?: string,
): Promise<Check> {
	if (!global) return plugin;

	// Check for duplicate OMX-managed coverage when both plugin and global hooks exist
	let duplicateWarning: string | null = null;
	if (hooksPath && existsSync(hooksPath)) {
		try {
			const hooksStat = await lstat(hooksPath);
			if (hooksStat.isSymbolicLink() || !hooksStat.isFile()) throw new Error("not a regular file");
			const globalContent = decodeStrictUtf8(await readFile(hooksPath));
			if (globalContent !== null) {
				const globalCovered = getOmxManagedEventsCoverage(globalContent, { matchPlugin: false });
				if (globalCovered !== null && globalCovered.size > 0) {
					// Global hooks have OMX-managed coverage; warn about duplicate surfaces
					const coveredList = Array.from(globalCovered).join(", ");
					duplicateWarning = `OMX-managed hooks are registered in both plugin-scoped cache and global ${hooksPath} for events: ${coveredList}; run \`omx setup --plugin\` to consolidate all hooks into plugin-scoped registry`;
				}
			}
		} catch {
			// If we can't read the file, just skip the duplicate check
		}
	}

	const status = plugin.status === "fail" || global.status === "fail"
		? "fail"
		: plugin.status === "warn" || global.status === "warn" || duplicateWarning
			? "warn"
			: "pass";

	let message = `${plugin.message}; existing global hooks.json: ${global.message}`;
	if (duplicateWarning) {
		message += `; ${duplicateWarning}`;
	}

	return {
		name: "Native hooks",
		status,
		message,
	};
}

function combineNativeHookIntegrityAndRemovalChecks(
	integrityCheck: Check | null,
	removalCheck: Check,
): Check {
	if (!integrityCheck) return removalCheck;
	return {
		name: "Native hooks",
		status: integrityCheck.status === "fail" || removalCheck.status === "fail"
			? "fail"
			: "warn",
		message: `${integrityCheck.message}; ${removalCheck.message}`,
	};
}

async function checkExistingNativeHooks(
	hooksPath: string,
	context: NativeHookCheckContext,
	configPath?: string,
): Promise<Check> {
	const platform = context.platform ?? process.platform;
	try {
		const hooksStat = await lstat(hooksPath);
		if (hooksStat.isSymbolicLink() || !hooksStat.isFile()) {
			return {
				name: "Native hooks",
				status: "fail",
				message: `hooks.json at ${hooksPath} is not a regular file; doctor will not follow or modify it`,
			};
		}
		const content = decodeStrictUtf8(await readFile(hooksPath));
		if (content === null) {
			return {
				name: "Native hooks",
				status: "fail",
				message: `hooks.json at ${hooksPath} is not valid UTF-8; inspect the file manually because doctor will not modify it`,
			};
		}
		const validation = validateCodexHooksConfigStrict(content, {
			platform,
			codexHomeDir: context.codexHomeDir,
		});
		if (!validation.ok) {
			return {
				name: "Native hooks",
				status: "fail",
				message: `hooks.json failed strict load validation (${validation.error.code}): ${trimNativeHookDetailTerminalPeriod(validation.error.message)}; inspect the file manually because doctor will not modify it`,
			};
		}

		const removalPlan = planManagedCodexHooksRemoval(content, hooksPath, {
			platform,
			codexHomeDir: context.codexHomeDir,
		});
		const windowsShimCheck = platform === "win32"
			? await checkWindowsNativeHookShims(
				validation.root,
				validation.diagnostics,
				context.codexHomeDir,
			)
			: null;
		if (!removalPlan.ok) {
			const removalIsCoordinateOnly = removalPlan.error.code === "unsafe_managed_removal";
			const removalCheck: Check = {
				name: "Native hooks",
				status: removalIsCoordinateOnly ? "warn" : "fail",
				message: removalIsCoordinateOnly
					? `hooks.json has OMX entries that cannot be safely removed (${removalPlan.error.code}): ${trimNativeHookDetailTerminalPeriod(removalPlan.error.message)}. Remediation: reconcile the exact hook order and [hooks.state] keys shown above, then rerun "omx setup --plugin" or "omx uninstall"; doctor will not overwrite or remove the files`
					: `hooks.json has ambiguous or untrusted OMX ownership (${removalPlan.error.code}): ${trimNativeHookDetailTerminalPeriod(removalPlan.error.message)}; inspect the file manually because doctor will not overwrite or remove it`,
			};
			return combineNativeHookIntegrityAndRemovalChecks(windowsShimCheck, removalCheck);
		}
		if (removalPlan.coordinateMoves.length > 0) {
			let configContent = "";
			if (configPath && existsSync(configPath)) {
				try {
					const decoded = decodeStrictUtf8(await readFile(configPath));
					if (decoded === null) throw new Error("config.toml is not valid UTF-8");
					configContent = decoded;
				} catch (error) {
					const detail = error instanceof Error ? error.message : String(error);
					return combineNativeHookIntegrityAndRemovalChecks(windowsShimCheck, {
						name: "Native hooks",
						status: "warn",
						message: `hooks.json removal shifts foreign hook coordinates, but doctor could not verify [hooks.state] in ${configPath}: ${detail}. Remediation: inspect config.toml and reconcile the exact keys before running "omx setup --plugin" or "omx uninstall"`,
					});
				}
			}
			try {
				migrateManagedCodexHookTrustStateCoordinatesAfterRemovingManaged(
					configContent,
					removalPlan.coordinateMoves,
					{
						priorManagedHookTrustState: removalPlan.priorTrustState,
						managedTrustState: removalPlan.finalTrustState,
					},
				);
			} catch (error) {
				const detail = error instanceof Error ? error.message : String(error);
				const errorCode = typeof error === "object" && error !== null &&
					"code" in error && typeof error.code === "string"
					? ` (${error.code})`
					: "";
				return combineNativeHookIntegrityAndRemovalChecks(windowsShimCheck, {
					name: "Native hooks",
					status: "warn",
					message: `Foreign hook trust migration is unsafe${errorCode}: ${detail} Remediation: restore the current hook definition and matching trusted_hash or manually reconcile the listed [hooks.state] keys, then rerun "omx setup --plugin" or "omx uninstall"`,
				});
			}
		}
		if (windowsShimCheck) return windowsShimCheck;
		const legacyTrustStateEntries = Object.keys(removalPlan.legacyTrustState).length;
		if (legacyTrustStateEntries > 0) {
			return {
				name: "Native hooks",
				status: "warn",
				message: `hooks.json contains ${legacyTrustStateEntries} exact historical OMX hook trust-state ${legacyTrustStateEntries === 1 ? "entry that requires" : "entries that require"} migration; run "omx setup" to migrate ${legacyTrustStateEntries === 1 ? "it" : "them"} after reviewing the configuration`,
			};
		}

		if (validation.diagnostics.length > 0) {
			return {
				name: "Native hooks",
				status: "warn",
				message: `hooks.json discovery warnings: ${formatNativeHookDiagnostics(validation.diagnostics)}; Codex may ignore the listed entries, and doctor will not modify them`,
			};
		}

		const missingEvents = getMissingManagedHookEventsFromPlan(removalPlan);
		if (
			removalPlan.hasForeignHooks &&
			removalPlan.removedCount === 0 &&
			missingEvents.length === MANAGED_HOOK_EVENTS.length
		) {
			return {
				name: "Native hooks",
				status: "pass",
				message:
					"hooks.json contains valid foreign hook entries and no OMX-managed wrappers; doctor will preserve the user-owned configuration",
			};
		}
		if (missingEvents.length > 0) {
			return {
				name: "Native hooks",
				status: "warn",
				message: `hooks.json is missing OMX-managed coverage for ${missingEvents.join(", ")}; run "omx setup" to restore native hooks${removalPlan.hasForeignHooks ? "; valid foreign hooks will be preserved" : ""}`,
			};
		}

		return {
			name: "Native hooks",
			status: "pass",
			message: `hooks.json includes OMX-managed coverage for all native hook events${removalPlan.hasForeignHooks ? "; valid foreign hooks will be preserved" : ""}`,
		};
	} catch {
		return {
			name: "Native hooks",
			status: "fail",
			message: "cannot read hooks.json",
		};
	}
}

export async function checkNativeHooks(
	hooksPath: string,
	configPath: string,
	context: NativeHookCheckContext,
): Promise<Check> {
	if (existsSync(configPath) && context.installMode === "plugin") {
		try {
			const configContent = await readFile(configPath, "utf-8");
			if (configEnablesPluginScopedHooks(configContent, context.codexFeaturesListOutput)) {
				const globalCheck = existsSync(hooksPath)
					? await checkExistingNativeHooks(hooksPath, context, configPath)
					: null;
				return await combinePluginAndGlobalNativeHookChecks(
					await checkPluginScopedNativeHooks(context.codexHomeDir, hooksPath),
					globalCheck,
					hooksPath,
				);
			}
		} catch {
			// Fall through to the hooks.json checks; the dedicated config check will
			// report read failures separately.
		}
	}

	if (!existsSync(hooksPath)) {
		if (existsSync(configPath)) {
			try {
				const configContent = await readFile(configPath, "utf-8");
				if (context.installMode === "plugin" && configHasOmxEntries(configContent)) {
					return {
						name: "Native hooks",
						status: "warn",
						message:
							`plugin mode is using legacy native hook fallback, but expected setup-owned hooks.json is missing at ${hooksPath}; run "omx setup --plugin" to restore the fallback hook file, or rerun setup on a Codex build with plugin-scoped hooks support`,
					};
				}

				if (configHasOmxEntries(configContent)) {
					return {
						name: "Native hooks",
						status: "warn",
						message:
							`expected setup-owned hooks.json is missing at ${hooksPath} even though config.toml has OMX entries; run "omx setup" to restore native hook coverage`,
					};
				}
			} catch {
				// Fall through to the neutral first-setup path when config cannot be read here;
				// the dedicated config check will report read failures separately.
			}
		}

		return {
			name: "Native hooks",
			status: "pass",
			message: "hooks.json not found yet (expected before first setup)",
		};
	}

	return checkExistingNativeHooks(hooksPath, context, configPath);
}

export async function checkNativeHookDistSmoke(
	options: NativeHookDistSmokeOptions = {},
): Promise<Check> {
	const packageRoot = options.packageRoot ?? getPackageRoot();
	const nodePath = options.nodePath ?? process.execPath;
	const runner = options.runner ?? spawnSync;
	const scriptPath = join(packageRoot, "dist", "scripts", "codex-native-hook.js");

	if (!existsSync(scriptPath)) {
		return {
			name: "Native hook dist smoke",
			status: "fail",
			message: `installed native hook script is missing at ${scriptPath}; reinstall oh-my-codex and run "omx setup"`,
		};
	}

	const smokeCwd = await mkdtemp(join(tmpdir(), "omx-doctor-native-hook-dist-"));
	try {
		const payload = JSON.stringify({
			hook_event_name: "UserPromptSubmit",
			session_id: "omx-doctor-native-hook-dist-smoke",
			transcript_path: join(smokeCwd, "nonexistent-transcript.jsonl"),
			cwd: smokeCwd,
			prompt: "doctor smoke test",
		});
		const result = runner(nodePath, [scriptPath], {
			cwd: smokeCwd,
			encoding: "utf-8",
			env: {
				...process.env,
				OMX_NATIVE_HOOK_DOCTOR_SMOKE: "1",
				OMX_ROOT: join(smokeCwd, ".omx-doctor-root"),
				OMX_SESSION_ID: "omx-doctor-native-hook-dist-smoke",
				OMX_SOURCE_CWD: smokeCwd,
				OMX_STARTUP_CWD: smokeCwd,
			},
			input: payload,
			timeout: 5_000,
		});

		if (result.error) {
			return {
				name: "Native hook dist smoke",
				status: "fail",
				message: `installed native hook dist smoke failed to run (${result.error.message}); reinstall oh-my-codex and run "omx setup"`,
			};
		}
		if (result.status !== 0) {
			const stderr = (result.stderr || "").trim();
			const stdout = (result.stdout || "").trim();
			const detail = stderr || stdout || `exit ${result.status}`;
			return {
				name: "Native hook dist smoke",
				status: "fail",
				message: `installed native hook dist failed a minimal UserPromptSubmit smoke (${detail}); reinstall the matching oh-my-codex version and then run "omx setup"`,
			};
		}

		return {
			name: "Native hook dist smoke",
			status: "pass",
			message:
				"installed dist/scripts/codex-native-hook.js parsed and accepted a minimal UserPromptSubmit payload",
		};
	} finally {
		await rm(smokeCwd, { recursive: true, force: true });
	}
}

export function classifyPostCompactHookStdout(stdout: string): Check | null {
	const trimmed = stdout.trim();
	if (trimmed === "") return null;

	try {
		JSON.parse(trimmed);
		return {
			name: "Native PostCompact hook",
			status: "fail",
			message:
				"PostCompact hook emitted JSON stdout, but OMX PostCompact must emit no stdout until Codex defines a supported PostCompact output contract; rerun \"omx setup\" after upgrading",
		};
	} catch (error) {
		return {
			name: "Native PostCompact hook",
			status: "fail",
			message: `PostCompact hook emitted invalid JSON stdout (${error instanceof Error ? error.message : String(error)}); rerun "omx setup" after upgrading`,
		};
	}
}

interface PostCompactSmokeSpawnInvocation {
	command: string;
	args: string[];
	shell: boolean;
}

export function buildPostCompactSmokeSpawnInvocation(
	expectedCommand: string,
	options: {
		platform?: NodeJS.Platform;
		env?: NodeJS.ProcessEnv;
	} = {},
): PostCompactSmokeSpawnInvocation {
	const platform = options.platform ?? process.platform;
	if (platform === "win32") {
		return {
			command: resolveWindowsPowerShellPath(options.env),
			args: [
				"-NoProfile",
				"-ExecutionPolicy",
				"Bypass",
				"-Command",
				expectedCommand,
			],
			shell: false,
		};
	}

	return {
		command: expectedCommand,
		args: [],
		shell: true,
	};
}

function buildInMemoryWindowsShimSmokeInvocation(
	expectedShimContent: Buffer,
	options: { env?: NodeJS.ProcessEnv } = {},
): PostCompactSmokeSpawnInvocation | null {
	const shimSource = decodeStrictUtf8(expectedShimContent);
	if (shimSource === null) return null;

	const encodedShimBytes = expectedShimContent.toString("base64");
	const command = [
		"$ErrorActionPreference = 'Stop'",
		`$omxShimSource = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${encodedShimBytes}'))`,
		"if ($omxShimSource.Length -gt 0 -and [int][char]$omxShimSource[0] -eq 0xFEFF) { $omxShimSource = $omxShimSource.Substring(1) }",
		"& ([ScriptBlock]::Create($omxShimSource))",
		"exit $LASTEXITCODE",
	].join("; ");
	return {
		command: resolveWindowsPowerShellPath(options.env),
		args: [
			"-NoProfile",
			"-ExecutionPolicy",
			"Bypass",
			"-EncodedCommand",
			Buffer.from(command, "utf16le").toString("base64"),
		],
		shell: false,
	};
}

interface SmokeDirectoryIdentity {
	dev: number;
	ino: number;
}

function smokeDirectoryIdentity(stat: Stats): SmokeDirectoryIdentity | null {
	if (
		!stat.isDirectory() ||
		stat.isSymbolicLink() ||
		(process.platform !== "win32" && (stat.mode & 0o077) !== 0)
	) return null;
	return { dev: stat.dev, ino: stat.ino };
}

async function readSmokeDirectoryIdentity(
	smokeCwd: string,
): Promise<SmokeDirectoryIdentity | null> {
	try {
		return smokeDirectoryIdentity(await lstat(smokeCwd));
	} catch {
		return null;
	}
}

function sameSmokeDirectoryIdentity(
	expected: SmokeDirectoryIdentity,
	actual: SmokeDirectoryIdentity | null,
): boolean {
	return actual !== null && actual.dev === expected.dev && actual.ino === expected.ino;
}

function smokeDirectorySafetyCheck(message: string): Check {
	return {
		name: "Native PostCompact hook",
		status: "warn",
		message,
	};
}

async function cleanupSmokeDirectoryIfUnchanged(
	smokeCwd: string,
	identity: SmokeDirectoryIdentity,
): Promise<Check | null> {
	if (!sameSmokeDirectoryIdentity(identity, await readSmokeDirectoryIdentity(smokeCwd))) {
		return smokeDirectorySafetyCheck(
			"temporary PostCompact smoke directory changed during validation; doctor preserved it for manual recovery and skipped cleanup for safety",
		);
	}
	try {
		// Only remove the empty, identity-checked directory. Never recursively remove
		// a directory that another process could have replaced or populated.
		await rmdir(smokeCwd);
		return null;
	} catch {
		return smokeDirectorySafetyCheck(
			"temporary PostCompact smoke directory could not be removed without recursive deletion; doctor preserved it for manual recovery",
		);
	}
}

function inMemoryWindowsShimSmokeCheck(): Check {
	return {
		name: "Native PostCompact hook",
		status: "warn",
		message: "doctor could not build an in-memory Windows native hook smoke command from exact validated shim bytes; doctor skipped execution for safety",
	};
}

interface NativePostCompactHookRuntimeOptions {
	nativeHooksCheck?: Check;
	platform?: NodeJS.Platform;
	expectedCommand?: string;
	runner?: typeof spawnSync;
	beforeWindowsShimSmoke?: (paths: {
		canonicalShimPath: string;
		smokeCwd: string;
	}) => void | Promise<void>;
}

function getManagedPostCompactHookCommands(
	content: string,
	platform: NodeJS.Platform,
	codexHomeDir: string,
): string[] | null {
	const validation = validateCodexHooksConfigStrict(content, {
		platform,
		codexHomeDir,
	});
	if (!validation.ok) return null;
	return validation.discoveredCommands
		.filter((command) => command.eventName === "PostCompact")
		.map((command) => command.command)
		.filter((command) =>
			isManagedCodexHookCommand(command) ||
			(platform === "win32" && parseManagedCodexNativeHookWindowsShimCommand(command, {
				platform,
				codexHomeDir,
			}) !== null),
		);
}

function currentPostCompactCommandCheck(): Check {
	return {
		name: "Native PostCompact hook",
		status: "warn",
		message:
			"effective PostCompact OMX command does not match this installation's managed hook command; doctor skipped execution for safety, and rerunning \"omx setup\" should refresh stale hooks.json entries",
	};
}

function skippedPostCompactIntegrityCheck(integrityCheck: Check): Check {
	return {
		name: "Native PostCompact hook",
		status: integrityCheck.status === "fail" ? "fail" : "warn",
		message: `${integrityCheck.message}; doctor skipped execution because native hook integrity validation did not pass`,
	};
}

export async function checkNativePostCompactHookRuntime(
	hooksPath: string,
	cwd: string,
	codexHomeDir: string,
	options: NativePostCompactHookRuntimeOptions = {},
): Promise<Check | null> {
	if (!existsSync(hooksPath)) return null;
	if (options.nativeHooksCheck && options.nativeHooksCheck.status !== "pass") return null;

	const platform = options.platform ?? process.platform;
	const expectedCommand = options.expectedCommand ?? buildManagedCodexNativeHookCommand(getPackageRoot(), {
		codexHomeDir,
		platform,
	});
	let content: string | null;
	try {
		content = decodeStrictUtf8(await readFile(hooksPath));
	} catch {
		return null;
	}
	if (content === null) return null;

	const postCompactCommands = getManagedPostCompactHookCommands(content, platform, codexHomeDir);
	if (postCompactCommands === null || postCompactCommands.length === 0) return null;
	const uniqueCommands = [...new Set(postCompactCommands)];
	if (uniqueCommands.length !== 1 || uniqueCommands[0] !== expectedCommand) {
		return currentPostCompactCommandCheck();
	}

	const smokeCwd = await mkdtemp(join(tmpdir(), "omx-doctor-postcompact-"));
	const smokeDirectory = await readSmokeDirectoryIdentity(smokeCwd);
	if (!smokeDirectory) {
		return smokeDirectorySafetyCheck(
			"temporary PostCompact smoke directory could not be validated; doctor preserved it for manual recovery and skipped execution for safety",
		);
	}
	let primaryResult: Check | null = null;
	let primaryError: Error | null = null;
	try {
		primaryResult = await (async (): Promise<Check> => {
		const revalidatedIntegrity = await checkExistingNativeHooks(hooksPath, {
			codexHomeDir,
			platform,
		});
		if (revalidatedIntegrity.status !== "pass") {
			return skippedPostCompactIntegrityCheck(revalidatedIntegrity);
		}

		let revalidatedContent: string | null;
		try {
			revalidatedContent = decodeStrictUtf8(await readFile(hooksPath));
		} catch {
			return {
				name: "Native PostCompact hook",
				status: "warn",
				message: "hooks.json changed during verbose validation; doctor skipped execution for safety",
			};
		}
		if (revalidatedContent === null) {
			return {
				name: "Native PostCompact hook",
				status: "warn",
				message: "hooks.json changed during verbose validation; doctor skipped execution for safety",
			};
		}
		const revalidatedCommands = getManagedPostCompactHookCommands(
			revalidatedContent,
			platform,
			codexHomeDir,
		);
		if (
			revalidatedCommands === null ||
			revalidatedCommands.length === 0 ||
			new Set(revalidatedCommands).size !== 1 ||
			revalidatedCommands[0] !== expectedCommand
		) {
			return currentPostCompactCommandCheck();
		}

		if (platform === "win32") {
			const validation = validateCodexHooksConfigStrict(revalidatedContent, {
				platform,
				codexHomeDir,
			});
			if (!validation.ok) {
				return {
					name: "Native PostCompact hook",
					status: "warn",
					message: "hooks.json changed during verbose validation; doctor skipped execution for safety",
				};
			}
			const currentShimCheck = await checkWindowsNativeHookShims(
				validation.root,
				validation.diagnostics,
				codexHomeDir,
				true,
			);
			if (currentShimCheck) return skippedPostCompactIntegrityCheck(currentShimCheck);
		}

		let smokeInvocation: PostCompactSmokeSpawnInvocation;
		if (platform === "win32") {
			const canonicalShimPath = parseManagedCodexNativeHookWindowsShimCommand(expectedCommand, {
				platform,
				codexHomeDir,
			});
			if (!canonicalShimPath) return currentPostCompactCommandCheck();

			const expectedShimContent = Buffer.from(
				buildManagedCodexNativeHookWindowsShimContent(getPackageRoot()),
				"utf-8",
			);
			const inMemoryInvocation = buildInMemoryWindowsShimSmokeInvocation(expectedShimContent);
			if (!inMemoryInvocation) return inMemoryWindowsShimSmokeCheck();
			smokeInvocation = inMemoryInvocation;
			try {
				await options.beforeWindowsShimSmoke?.({ canonicalShimPath, smokeCwd });
			} catch {
				return smokeDirectorySafetyCheck(
					"Windows native hook changed during validation; doctor skipped execution for safety",
				);
			}
		} else {
			smokeInvocation = buildPostCompactSmokeSpawnInvocation(expectedCommand, { platform });
		}
		if (!sameSmokeDirectoryIdentity(smokeDirectory, await readSmokeDirectoryIdentity(smokeCwd))) {
			return smokeDirectorySafetyCheck(
				"temporary PostCompact smoke directory changed during validation; doctor preserved it for manual recovery and skipped execution for safety",
			);
		}

		const payload = JSON.stringify({
			hook_event_name: "PostCompact",
			cwd: smokeCwd,
			session_id: "omx-doctor-postcompact-smoke",
		});
		const result = (options.runner ?? spawnSync)(smokeInvocation.command, smokeInvocation.args, {
			cwd,
			encoding: "utf-8",
			env: {
				...process.env,
				OMX_NATIVE_HOOK_DOCTOR_SMOKE: "1",
				OMX_ROOT: smokeCwd,
				OMX_SESSION_ID: "omx-doctor-postcompact-smoke",
				OMX_SOURCE_CWD: smokeCwd,
				OMX_STARTUP_CWD: smokeCwd,
			},
			input: payload,
			shell: smokeInvocation.shell,
			timeout: 5_000,
		});
		if (result.error) {
			return {
				name: "Native PostCompact hook",
				status: "fail",
				message: `PostCompact hook smoke validation failed to run (${result.error.message})`,
			};
		}
		if (result.status !== 0) {
			const stderr = (result.stderr || "").trim();
			return {
				name: "Native PostCompact hook",
				status: "fail",
				message: `PostCompact hook smoke validation exited ${result.status}${stderr ? `: ${stderr}` : ""}`,
			};
		}

		const stdoutCheck = classifyPostCompactHookStdout(result.stdout || "");
		if (stdoutCheck) return stdoutCheck;

		return {
			name: "Native PostCompact hook",
			status: "pass",
			message:
				"verbose smoke validation confirmed the effective PostCompact hook exits successfully with no stdout",
		};
		})();
	} catch (error) {
		primaryError = error instanceof Error ? error : new Error(String(error));
		throw primaryError;
	} finally {
		const cleanupCheck = await cleanupSmokeDirectoryIfUnchanged(smokeCwd, smokeDirectory);
		if (cleanupCheck) {
			if (primaryResult) {
				if (primaryResult.status === "pass") primaryResult.status = cleanupCheck.status;
				primaryResult.message = `${primaryResult.message}; ${cleanupCheck.message}`;
			} else if (primaryError) {
				primaryError.message = `${primaryError.message}; ${cleanupCheck.message}`;
			}
		}
	}
	return primaryResult;
}

async function checkNativeHookRuntimeMirrors(
	cwd: string,
	hooksPath: string,
): Promise<Check | null> {
	if (!existsSync(hooksPath)) return null;

	const discovery = await discoverCodexHookConfigPaths(cwd);
	const runtimeMirrors = discovery.skipped.filter(
		(entry) => entry.reason === "runtime_codex_home_mirror",
	);
	const runtimeMirrorCount = runtimeMirrors.length;
	if (runtimeMirrorCount === 0) return null;

	const observedLayouts = new Set(
		runtimeMirrors
			.map((entry) => getRuntimeCodexHomeMirrorLayout(entry.path, cwd))
			.filter((layout): layout is NonNullable<typeof layout> => layout !== null),
	);
	const layouts = RUNTIME_CODEX_HOME_DIR_NAMES.filter((layout) => observedLayouts.has(layout));
	const layoutLabel = layouts.length > 0
		? `.omx/runtime/${layouts.join(" and ")}`
		: ".omx/runtime";
	const verb = layouts.length > 1 ? "contain" : "contains";
	return {
		name: "Native hook runtime mirrors",
		status: "warn",
		message:
			`${layoutLabel} ${verb} ${runtimeMirrorCount} hooks.json runtime mirror${runtimeMirrorCount === 1 ? "" : "s"} skipped by hook discovery; cleanup or relaunch so external hook review tools do not see duplicate native hook surfaces`,
	};
}

async function checkPrompts(
	dir: string,
	installMode?: SetupInstallMode,
): Promise<Check> {
	if (installMode === "plugin") {
		return {
			name: "Prompts",
			status: "pass",
			message:
				"plugin mode intentionally omits setup-owned prompts; Codex plugin discovery supplies workflow surfaces",
		};
	}

	const expectations = getCatalogExpectations();
	if (!existsSync(dir)) {
		return {
			name: "Prompts",
			status: "warn",
			message: "prompts directory not found",
		};
	}
	try {
		const files = await readdir(dir);
		const mdFiles = files.filter((f) => f.endsWith(".md"));
		if (mdFiles.length >= expectations.promptMin) {
			return {
				name: "Prompts",
				status: "pass",
				message: `${mdFiles.length} agent prompts installed`,
			};
		}
		return {
			name: "Prompts",
			status: "warn",
			message: `${mdFiles.length} prompts (expected >= ${expectations.promptMin})`,
		};
	} catch {
		return {
			name: "Prompts",
			status: "fail",
			message: "cannot read prompts directory",
		};
	}
}

async function checkLegacySkillRootOverlap(): Promise<Check> {
	const overlap = await detectLegacySkillRootOverlap();
	if (!overlap.legacyExists) {
		return {
			name: "Legacy skill roots",
			status: "pass",
			message: "no ~/.agents/skills overlap detected",
		};
	}

	if (overlap.sameResolvedTarget) {
		return {
			name: "Legacy skill roots",
			status: "pass",
			message: `~/.agents/skills links to canonical ${overlap.canonicalDir}; treating both paths as one shared skill root`,
		};
	}

	if (overlap.overlappingSkillNames.length === 0) {
		return {
			name: "Legacy skill roots",
			status: "pass",
			message: `shared ~/.agents/skills exists (${overlap.legacySkillCount} skills) alongside canonical ${overlap.canonicalDir}; no duplicate skill names detected`,
		};
	}

	const mismatchMessage =
		overlap.mismatchedSkillNames.length > 0
			? `; ${overlap.mismatchedSkillNames.length} differ in SKILL.md content`
			: "";
	return {
		name: "Legacy skill roots",
		status: "warn",
		message: `${overlap.overlappingSkillNames.length} overlapping skill names between ${overlap.canonicalDir} and ${overlap.legacyDir}${mismatchMessage}; Codex Enable/Disable Skills may show duplicates until ~/.agents/skills is cleaned up`,
	};
}

function getParsedPluginMarketplaceConfig(content: string): {
	marketplace: { source_type?: unknown; source?: unknown } | null;
	plugin: { enabled?: unknown } | null;
} {
	const parsed = parseToml(content) as {
		marketplaces?: Record<string, { source_type?: unknown; source?: unknown }>;
		plugins?: Record<string, { enabled?: unknown }>;
	};
	return {
		marketplace: parsed.marketplaces?.[OMX_LOCAL_MARKETPLACE_NAME] ?? null,
		plugin: parsed.plugins?.[OMX_LOCAL_PLUGIN_CONFIG_KEY] ?? null,
	};
}

async function checkPluginMarketplaceRegistration(
	configPath: string,
	codexHomeDir: string,
): Promise<Check> {
	if (!existsSync(configPath)) {
		return {
			name: "Skills",
			status: "warn",
			message: `plugin mode selected, but ${OMX_LOCAL_MARKETPLACE_NAME} is not registered because config.toml is missing; run "omx setup --plugin --force"`,
		};
	}

	let content: string;
	let registrationStatus: ReturnType<typeof inspectLocalOmxMarketplaceRegistration>;
	try {
		content = await readFile(configPath, "utf-8");
		registrationStatus = inspectLocalOmxMarketplaceRegistration(content, getPackageRoot());
	} catch (error) {
		return {
			name: "Skills",
			status: "fail",
			message: `cannot read or parse config.toml for plugin marketplace registration: ${error instanceof Error ? error.message : String(error)}`,
		};
	}
	if (registrationStatus.status === "malformed") {
		return {
			name: "Skills",
			status: "warn",
			message: `Codex marketplace ${OMX_LOCAL_MARKETPLACE_NAME} registration is malformed in config.toml; repair it with "omx setup --plugin --force"`,
		};
	}
	if (registrationStatus.status === "missing") {
		return {
			name: "Skills",
			status: "warn",
			message: `plugin mode selected, but Codex marketplace ${OMX_LOCAL_MARKETPLACE_NAME} is not registered; run "omx setup --plugin --force"`,
		};
	}
	if (registrationStatus.status === "non-local") {
		return {
			name: "Skills",
			status: "warn",
			message: `Codex marketplace ${OMX_LOCAL_MARKETPLACE_NAME} has a non-local source type; source ${String(registrationStatus.source ?? "unknown")}; expected local source root ${getPackageRoot()}; run "omx setup --plugin --force"`,
		};
	}
	if (registrationStatus.status !== "matching") {
		return {
			name: "Skills",
			status: "warn",
			message: `Codex marketplace ${OMX_LOCAL_MARKETPLACE_NAME} registration status is ${registrationStatus.status}; source ${String(registrationStatus.source ?? "unknown")}; expected local source root ${getPackageRoot()}; run "omx setup --plugin --force"`,
		};
	}
	const marketplaceRegistrationSummary = `live marketplace registration status matching; source ${String(registrationStatus.source ?? "unknown")}; expected local source root ${getPackageRoot()}`;
	const { plugin } = getParsedPluginMarketplaceConfig(content);
	if (plugin?.enabled !== true) {
		return {
			name: "Skills",
			status: "warn",
			message: `Codex plugin ${OMX_LOCAL_PLUGIN_CONFIG_KEY} is not enabled; ${marketplaceRegistrationSummary}; run "omx setup --plugin --force"`,
		};
	}
	const packagedMarketplace = await resolvePackagedOmxMarketplace(getPackageRoot());
	if (!packagedMarketplace) {
		return {
			name: "Skills",
			status: "warn",
			message: `plugin mode selected, but packaged ${OMX_LOCAL_MARKETPLACE_NAME} metadata was not found; ${marketplaceRegistrationSummary}; reinstall oh-my-codex or run from a package that includes plugins/`,
		};
	}

	try {
		const [packagedManifestVersion, expectedSkillNames, cacheDirs] =
			await Promise.all([
				packagedOmxPluginVersion(packagedMarketplace),
				expectedPackagedOmxSkillNames(packagedMarketplace),
				discoverOmxPluginCacheDirs(codexHomeDir),
			]);
		if (!packagedManifestVersion) {
			return {
				name: "Skills",
				status: "warn",
				message: `packaged ${OMX_LOCAL_MARKETPLACE_NAME} plugin has no manifest version; ${marketplaceRegistrationSummary}; reinstall oh-my-codex`,
			};
		}
		if (!expectedSkillNames || expectedSkillNames.length === 0) {
			return {
				name: "Skills",
				status: "warn",
				message: `packaged ${OMX_LOCAL_MARKETPLACE_NAME} plugin has no skills mirror; ${marketplaceRegistrationSummary}; reinstall oh-my-codex`,
			};
		}
		const expectedCacheDir = join(
			codexHomeDir,
			"plugins",
			"cache",
			OMX_LOCAL_MARKETPLACE_NAME,
			"oh-my-codex",
			packagedManifestVersion,
		);
		const untrustedCacheEntryKind = await getUntrustedOmxPluginCacheEntryKind(expectedCacheDir);
		if (untrustedCacheEntryKind) {
			return {
				name: "Skills",
				status: "warn",
				message: `plugin marketplace ${OMX_LOCAL_MARKETPLACE_NAME} has ${untrustedOmxPluginCacheRecoveryMessage(expectedCacheDir, untrustedCacheEntryKind)}; ${marketplaceRegistrationSummary}; so /skills can discover OMX plugin skills`,
			};
		}
		if (existsSync(expectedCacheDir)) {
			const provenanceReason = await omxPluginCacheProvenanceReason(
				expectedCacheDir,
				packagedMarketplace,
				packagedManifestVersion,
			);
			if (provenanceReason && !provenanceReason.startsWith("plugin manifest version is not ")) {
				return {
					name: "Skills",
					status: "warn",
					message: `plugin marketplace ${OMX_LOCAL_MARKETPLACE_NAME} cache provenance is invalid: ${provenanceReason}; ${marketplaceRegistrationSummary}; run ${PLUGIN_LAUNCHER_RECOVERY_HINT} so /skills can discover OMX plugin skills`,
				};
			}
		}
		const cacheStates = (
			await Promise.all(cacheDirs.map((dir) => readOmxPluginCacheState(dir)))
		).filter((state) => state !== null);
		const packagedManifestSummary = {
			manifestVersion: packagedManifestVersion,
			skillNames: expectedSkillNames,
		};
		const readyCache = cacheStates.find(
			(state) =>
				state.manifestVersion === packagedManifestSummary.manifestVersion &&
				state.skillsPointer === "./skills/" &&
				JSON.stringify(state.skillNames) ===
					JSON.stringify(packagedManifestSummary.skillNames),
		);
		if (!readyCache) {
			const staleManifestCache = cacheStates.find(
				(state) =>
					state.skillsPointer === "./skills/" &&
					JSON.stringify(state.skillNames) ===
						JSON.stringify(packagedManifestSummary.skillNames) &&
					state.manifestVersion !== packagedManifestSummary.manifestVersion,
			);
			const detail = staleManifestCache
				? `installed Codex plugin cache manifest version ${String(staleManifestCache.manifestVersion)} does not match packaged version ${packagedManifestSummary.manifestVersion}`
				: cacheStates.length === 0
					? "no installed Codex plugin cache was found"
					: "installed Codex plugin cache is missing the packaged skills mirror";
			return {
				name: "Skills",
				status: "warn",
				message: `plugin marketplace ${OMX_LOCAL_MARKETPLACE_NAME} is registered, but ${detail}; ${marketplaceRegistrationSummary}; run ${PLUGIN_LAUNCHER_RECOVERY_HINT} so /skills can discover OMX plugin skills`,
			};
		}

		return {
			name: "Skills",
			status: "pass",
			message: `plugin marketplace ${OMX_LOCAL_MARKETPLACE_NAME} registered; OMX skills are supplied by ${readyCache.cacheDir}; ${marketplaceRegistrationSummary}`,
		};
	} catch (error) {
		return {
			name: "Skills",
			status: "fail",
			message: `cannot inspect plugin cache for marketplace ${OMX_LOCAL_MARKETPLACE_NAME}: ${error instanceof Error ? error.message : String(error)}; ${marketplaceRegistrationSummary}`,
		};
	}
}

async function readDoctorInstallStamp(codexHomeDir: string): Promise<{
	install_channel?: string;
	dev_base_version?: string;
	install_revision?: string;
	setup_completed_version?: string;
	setup_completed_package_root?: string;
} | null> {
	try {
		const parsed = JSON.parse(
			await readFile(join(codexHomeDir, ".omx", "install-state.json"), "utf-8"),
		) as {
			install_channel?: unknown;
			dev_base_version?: unknown;
			install_revision?: unknown;
			setup_completed_version?: unknown;
			setup_completed_package_root?: unknown;
		};
		return {
			...(typeof parsed.install_channel === "string" ? { install_channel: parsed.install_channel } : {}),
			...(typeof parsed.dev_base_version === "string" ? { dev_base_version: parsed.dev_base_version } : {}),
			...(typeof parsed.install_revision === "string" ? { install_revision: parsed.install_revision } : {}),
			...(typeof parsed.setup_completed_version === "string" ? { setup_completed_version: parsed.setup_completed_version } : {}),
			...(typeof parsed.setup_completed_package_root === "string" ? { setup_completed_package_root: parsed.setup_completed_package_root } : {}),
		};
	} catch {
		return null;
	}
}

export async function checkPluginVersionDiagnostics(
	codexHomeDir: string,
): Promise<Check> {
	const [stamp, packagedMarketplace] = await Promise.all([
		readDoctorInstallStamp(codexHomeDir),
		resolvePackagedOmxMarketplace(getPackageRoot()),
	]);
	let activeVersion = "unknown";
	try {
		const packageJson = JSON.parse(readFileSync(join(getPackageRoot(), "package.json"), "utf-8")) as { version?: unknown };
		if (typeof packageJson.version === "string") activeVersion = packageJson.version;
	} catch { /* package identity remains explicitly unknown */ }
	const stampSummary = `setup stamp version ${stamp?.setup_completed_version ?? "unknown"}; setup stamp root ${stamp?.setup_completed_package_root ?? "unknown/unverifiable"}`;
	const cacheDirs = await discoverOmxPluginCacheDirs(codexHomeDir);
	const cacheStates = (await Promise.all(cacheDirs.map((dir) => readOmxPluginCacheState(dir)))
	).filter((state) => state !== null);
	let observedCacheVersions = [...new Set(cacheStates.map((state) => String(state.manifestVersion)))];
	let observedCacheSummary = `observed installed cache manifest version(s) ${observedCacheVersions.length > 0 ? observedCacheVersions.join(", ") : "none/unknown"}`;
	const packageSummary = `active package v${activeVersion} at ${getPackageRoot()}`;
	if (!packagedMarketplace) {
		return {
			name: "Plugin versions",
			status: "warn",
			message: `packaged ${OMX_LOCAL_MARKETPLACE_NAME} metadata was not found; expected packaged plugin version unknown; ${packageSummary}; ${observedCacheSummary}; ${stampSummary}; reinstall oh-my-codex`,
		};
	}
	const manifestVersion = await packagedOmxPluginVersion(packagedMarketplace);
	if (!manifestVersion) {
		return {
			name: "Plugin versions",
			status: "warn",
			message: `packaged plugin manifest has no version; expected packaged plugin version unknown; ${packageSummary}; ${observedCacheSummary}; ${stampSummary}; reinstall oh-my-codex`,
		};
	}

	const cacheDir = join(
		codexHomeDir,
		"plugins",
		"cache",
		OMX_LOCAL_MARKETPLACE_NAME,
		"oh-my-codex",
		manifestVersion,
	);
	const expectedCacheState = await readOmxPluginCacheState(cacheDir);
	if (expectedCacheState && !observedCacheVersions.includes(String(expectedCacheState.manifestVersion))) {
		observedCacheVersions = [...observedCacheVersions, String(expectedCacheState.manifestVersion)];
		observedCacheSummary = `observed installed cache manifest version(s) ${observedCacheVersions.join(", ")}`;
	}
	const identitySummary = `${packageSummary}; ${observedCacheSummary}; expected packaged plugin version ${manifestVersion}`;
	const untrustedCacheEntryKind = await getUntrustedOmxPluginCacheEntryKind(cacheDir);
	if (untrustedCacheEntryKind) {
		return {
			name: "Plugin versions",
			status: "warn",
			message: `${untrustedOmxPluginCacheRecoveryMessage(cacheDir, untrustedCacheEntryKind)}; ${identitySummary}; ${stampSummary}`,
		};
	}
	if (existsSync(cacheDir)) {
		const provenanceReason = await omxPluginCacheProvenanceReason(
			cacheDir,
			packagedMarketplace,
			manifestVersion,
		);
		if (provenanceReason && !provenanceReason.startsWith("plugin manifest version is not ")) {
			return {
				name: "Plugin versions",
				status: "warn",
				message: `expected cache directory ${cacheDir} has invalid plugin cache provenance: ${provenanceReason}; run ${PLUGIN_LAUNCHER_RECOVERY_HINT} to refresh the plugin cache; ${identitySummary}; ${stampSummary}`,
			};
		}
	}
	const cacheState = expectedCacheState;
	if (cacheState?.manifestVersion !== manifestVersion) {
		return {
			name: "Plugin versions",
			status: "warn",
			message: `expected cache directory ${cacheDir} is not materialized with packaged plugin manifest version ${manifestVersion}; run \`${PLUGIN_LAUNCHER_RECOVERY_HINT}\` to refresh the plugin cache; ${identitySummary}; ${stampSummary}`,
		};
	}
	if (stamp?.install_channel === "dev") {
		const devDisplay = stamp.dev_base_version && stamp.install_revision
			? `v${stamp.dev_base_version}-dev-${stamp.install_revision.slice(0, 12)}`
			: null;
		const stampDetail = [
			`package/plugin manifest version ${manifestVersion}`,
			devDisplay ? `dev display version ${devDisplay}` : null,
			stamp.dev_base_version ? `dev_base_version ${stamp.dev_base_version}` : null,
			stamp.install_revision ? `install_revision ${stamp.install_revision}` : null,
		].filter(Boolean).join("; ");
		return {
			name: "Plugin versions",
			status: "pass",
			message: `${identitySummary}; ${stampSummary}; ${stampDetail}; Codex may keep current-session plugin skill metadata until a new Codex session starts`,
		};
	}

	return {
		name: "Plugin versions",
		status: "pass",
		message: `${identitySummary}; ${stampSummary}; cache directory version matches packaged plugin manifest version ${manifestVersion}`,
	};
}

const REQUIRED_NATIVE_REVIEWER_ROLES = ["architect", "critic"] as const;
type NativeReviewerRole = typeof REQUIRED_NATIVE_REVIEWER_ROLES[number];

function getParsedAgentTables(
	configPath: string,
): Record<string, unknown> | null {
	if (!existsSync(configPath)) return null;
	try {
		const parsed = parseToml(readFileSync(configPath, "utf-8")) as {
			agents?: unknown;
		};
		return parsed.agents &&
			typeof parsed.agents === "object" &&
			!Array.isArray(parsed.agents)
			? (parsed.agents as Record<string, unknown>)
			: null;
	} catch {
		return null;
	}
}

function configHasNativeReviewerRole(
	configPath: string,
	role: NativeReviewerRole,
): boolean {
	const agents = getParsedAgentTables(configPath);
	if (!agents) return false;
	const value = agents[role];
	return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function agentTomlDefinesRole(path: string, role: NativeReviewerRole): boolean {
	if (!existsSync(path)) return false;
	try {
		const parsed = parseToml(readFileSync(path, "utf-8")) as { name?: unknown };
		if (typeof parsed.name === "string" && parsed.name.trim() !== "") {
			return parsed.name.trim() === role;
		}
		return basename(path, ".toml") === role;
	} catch {
		return false;
	}
}

function nativeReviewerRoleAvailable(
	paths: DoctorPaths,
	role: NativeReviewerRole,
): boolean {
	return agentTomlDefinesRole(join(paths.agentsDir, `${role}.toml`), role)
		|| configHasNativeReviewerRole(paths.configPath, role);
}

function formatNativeRoleFileList(roles: readonly NativeReviewerRole[]): string {
	const files = roles.map((role) => `${role}.toml`);
	if (files.length <= 1) return files[0] ?? "";
	return `${files.slice(0, -1).join(", ")} and ${files.at(-1)}`;
}

function checkNativeReviewerRoles(
	paths: DoctorPaths,
	installMode?: SetupInstallMode,
): Check | null {
	if (installMode !== "plugin") return null;

	const missingRequired = REQUIRED_NATIVE_REVIEWER_ROLES.filter(
		(role) => !nativeReviewerRoleAvailable(paths, role),
	);
	if (missingRequired.length > 0) {
		return {
			name: "Native reviewer roles",
			status: "fail",
			message:
				`plugin mode supplies skills/hooks, but required RALPLAN/Autopilot native reviewer role(s) are unavailable: ${missingRequired.join(", ")}. ` +
				`Install ${formatNativeRoleFileList(missingRequired)} under ${paths.agentsDir} or define equivalent [agents.<role>] entries in ${paths.configPath}; ` +
				`otherwise role-specific subagent calls may degrade to prompt-only/default subagents`,
		};
	}

	return {
		name: "Native reviewer roles",
		status: "pass",
		message:
			`required RALPLAN/Autopilot native reviewer roles are available (${REQUIRED_NATIVE_REVIEWER_ROLES.join(", ")})`,
	};
}

interface InstalledAgentModelInfo {
	exists: boolean;
	modelProvider?: string;
}

function readInstalledAgentModelInfo(tomlPath: string): InstalledAgentModelInfo {
	if (!existsSync(tomlPath)) return { exists: false };
	try {
		const parsed = parseToml(readFileSync(tomlPath, "utf-8")) as {
			model_provider?: unknown;
		};
		return {
			exists: true,
			modelProvider:
				typeof parsed.model_provider === "string" &&
				parsed.model_provider.trim() !== ""
					? parsed.model_provider.trim()
					: undefined,
		};
	} catch {
		return { exists: true };
	}
}

function resolveSparkModelSource(codexHomeOverride?: string): string {
	const envDefault = process.env[OMX_DEFAULT_SPARK_MODEL_ENV];
	if (typeof envDefault === "string" && envDefault.trim() !== "") {
		return `${OMX_DEFAULT_SPARK_MODEL_ENV} env`;
	}
	const envLegacy = process.env[OMX_SPARK_MODEL_ENV];
	if (typeof envLegacy === "string" && envLegacy.trim() !== "") {
		return `${OMX_SPARK_MODEL_ENV} env`;
	}
	if (getEnvConfiguredSparkDefaultModel(process.env, codexHomeOverride)) {
		return ".omx-config.json env";
	}
	if (getConfiguredTeamLowComplexityModel(codexHomeOverride)) {
		return ".omx-config.json models.team_low_complexity";
	}
	return "built-in default";
}

function getInstallableSparkLaneAgentNames(): string[] {
	try {
		const installable = getInstallableNativeAgentNames(
			readCatalogManifest(getPackageRoot()),
		);
		return Object.values(AGENT_DEFINITIONS)
			.filter(
				(agent) => agent.modelClass === "fast" && installable.has(agent.name),
			)
			.map((agent) => agent.name)
			.sort();
	} catch {
		return Object.values(AGENT_DEFINITIONS)
			.filter((agent) => agent.modelClass === "fast")
			.map((agent) => agent.name)
			.sort();
	}
}

/**
 * Surface effective Spark/model lane routing and flag the common reasons the
 * `gpt-5.6-luna` quota stays unused even though resolution is wired
 * (issue #2757): a missing/stale installed Spark-lane agent toml, a model that
 * diverges from the resolved Spark default, or a non-default provider that does
 * not draw from native Spark quota.
 */
export function checkSparkRouting(paths: DoctorPaths): Check {
	const name = "Spark quota routing";
	const codexHomeOverride = paths.codexHomeDir;
	const sparkModel = getSparkDefaultModel(codexHomeOverride);
	const frontierModel = getFrontierDefaultModel(codexHomeOverride);
	const standardModel = getStandardDefaultModel(codexHomeOverride);
	const sparkSource = resolveSparkModelSource(codexHomeOverride);
	const rootProvider = getCodexConfigRootModelProvider(codexHomeOverride);

	const laneSummary =
		`lanes: frontier=\`${frontierModel}\`, standard=\`${standardModel}\`, ` +
		`spark=\`${sparkModel}\` (source: ${sparkSource})`;

	const sparkAgents = getInstallableSparkLaneAgentNames();
	if (sparkAgents.length === 0) {
		return {
			name,
			status: "warn",
			message:
				`${laneSummary}; no installable Spark-eligible (fast) native agent is defined, ` +
				`so native subagents will not consume Spark quota`,
		};
	}

	const problems: string[] = [];
	const wired: string[] = [];
	for (const agentName of sparkAgents) {
		const info = readInstalledAgentModelInfo(
			join(paths.agentsDir, `${agentName}.toml`),
		);
		if (!info.exists) continue;
		if (info.modelProvider && rootProvider && info.modelProvider !== rootProvider) {
			problems.push(
				`${agentName}.toml pins model_provider \`${info.modelProvider}\` but config.toml selects \`${rootProvider}\``,
			);
			continue;
		}
		if (info.modelProvider && info.modelProvider !== "openai") {
			problems.push(
				`${agentName}.toml routes Spark via non-default model_provider \`${info.modelProvider}\`; native Codex Spark quota only moves when Spark is served by the default provider`,
			);
			continue;
		}
		wired.push(
			`${agentName}${info.modelProvider ? ` (provider: ${info.modelProvider})` : ""}`,
		);
	}

	if (problems.length > 0) {
		return {
			name,
			status: "warn",
			message: `${laneSummary}; quota routing issue(s): ${problems.join("; ")}`,
		};
	}

	return {
		name,
		status: "pass",
		message:
			`${laneSummary}; provider quota routing is valid for installed Spark-lane role(s): ${wired.join(", ") || "none found"}. ` +
			`Model-field drift is reported by Native agent configuration.`,
	};
}

interface NativeAgentManifestEntry {
	sha256?: string;
	developerInstructionsSha256?: string;
	developerInstructionsPromptSha256?: string;
	generatedResolvedModel?: string;
}

export async function checkNativeAgentConfigDrift(paths: DoctorPaths, cwd: string): Promise<Check> {
	const name = "Native agent configuration";
	const root = getPackageRoot();
	let roleNames: string[];
	const teamModeEnabled = (await readPersistedSetupPreferences(cwd))?.teamMode !== "disabled";
	try {
		roleNames = [...getInstallableNativeAgentNames(readCatalogManifest(root))]
			.filter((role) => teamModeEnabled || !TEAM_MODE_NATIVE_AGENT_NAMES.has(role))
			.sort();
	} catch (error) {
		return { name, status: "warn", message: `cannot determine installable native agent roles: ${String(error)}` };
	}
	let manifest: Record<string, NativeAgentManifestEntry> = {};
	try {
		const parsed = JSON.parse(readFileSync(join(paths.agentsDir, "..", ".omx", "native-agents.json"), "utf-8")) as {
			version?: unknown; files?: unknown;
		};
		if (parsed.version === 1 && parsed.files && typeof parsed.files === "object") {
			manifest = parsed.files as Record<string, NativeAgentManifestEntry>;
		}
	} catch {
		// An absent/legacy manifest is diagnosed per-file below; doctor remains read-only.
	}

	const issues: string[] = [];
	const ready: string[] = [];
	for (const role of roleNames) {
		const agent = AGENT_DEFINITIONS[role];
		const promptPath = join(root, "prompts", `${role}.md`);
		const agentPath = join(paths.agentsDir, `${role}.toml`);
		if (!agent || !existsSync(promptPath)) continue;
		if (!existsSync(agentPath)) {
			issues.push(`${role}.toml is missing; run \`omx setup\` to install/update generated files`);
			continue;
		}
		let content: string;
		try {
			content = readFileSync(agentPath, "utf-8");
		} catch (error) {
			issues.push(`${role}.toml is unreadable (${error instanceof Error ? error.message : String(error)}); check file permissions`);
			continue;
		}
		let installed: Record<string, unknown>;
		try {
			installed = parseToml(content) as Record<string, unknown>;
		} catch {
			issues.push(`${role}.toml is malformed TOML; doctor cannot safely classify or update it`);
			continue;
		}
		const entry = manifest[`${role}.toml`];
		const fullHash = createHash("sha256").update(content).digest("hex");
		const markerOwned = content.split(/\r?\n/, 1)[0]?.trim() === `# oh-my-codex agent: ${role}`;
		const manifestOwned = typeof entry?.sha256 === "string" && entry.sha256.toLowerCase() === fullHash;
		if (installed.name !== role || (!markerOwned && !manifestOwned)) {
			issues.push(`${role}.toml is not a proven OMX-generated file; no automatic rewrite is safe`);
			continue;
		}
		const expectedContent = generateAgentToml(agent, readFileSync(promptPath, "utf-8"), {
			codexHomeOverride: paths.codexHomeDir,
		});
		const expected = parseToml(expectedContent) as Record<string, unknown>;
		const actualInstructions = typeof installed.developer_instructions === "string"
			? installed.developer_instructions
			: undefined;
		const expectedInstructions = typeof expected.developer_instructions === "string"
			? expected.developer_instructions
			: undefined;
		if (actualInstructions === undefined || expectedInstructions === undefined) {
			issues.push(`${role}.toml has no readable developer_instructions body`);
			continue;
		}
		const actualBodyHash = hashGeneratedDeveloperInstructions(actualInstructions);
		const expectedBodyHash = hashGeneratedDeveloperInstructions(expectedInstructions);
		const digest = entry?.developerInstructionsSha256;
		const promptDigest = entry?.developerInstructionsPromptSha256;
		const bodyMatchesPrevious = actualBodyHash === digest || (
			promptDigest !== undefined &&
			promptDigest === hashGeneratedDeveloperPrompt(actualInstructions, entry?.generatedResolvedModel)
		);
		const preserveFile = shouldPreserveLegacyAgentToml(installed, expected, manifestOwned);
		const bodyNeedsRefresh = actualBodyHash !== expectedBodyHash && (
			bodyMatchesPrevious || (!digest && !promptDigest && manifestOwned)
		);
		const safeToPatch = !preserveFile && isSafelyEditableNativeAgentToml(content, role, bodyNeedsRefresh);
		const drift: string[] = [];
		for (const field of NATIVE_AGENT_MODEL_KEYS) {
			if (installed[field] !== expected[field]) drift.push(field);
		}
		if (preserveFile) {
			const promptNote = bodyNeedsRefresh ? ", including the previous generated developer_instructions" : "";
			issues.push(
				`${role}.toml has no model fields set and no matching install hash; setup preserves the entire file${promptNote}. ` +
				"To regenerate it, move it to a backup location before running `omx setup` in the same scope",
			);
		} else if (drift.length > 0) {
			issues.push(safeToPatch
				? `${role}.toml has unsupported/stale ${drift.join(", ")} value(s); set role/tier models in .omx-config.json and run \`omx setup\``
				: `${role}.toml has ${drift.join(", ")} drift, but its valid TOML source layout is unsafe for the needed automatic refresh; setup preserves it. Keep model choices in .omx-config.json and repair the TOML source layout without changing developer_instructions`);
		}
		if (digest || promptDigest) {
			if (!bodyMatchesPrevious) {
				issues.push(`${role}.toml contains a customized user developer_instructions version; setup preserves it`);
			} else if (actualBodyHash !== expectedBodyHash && !preserveFile) {
				issues.push(safeToPatch
					? `${role}.toml has the previous generated developer_instructions version; run \`omx setup\` to refresh it`
					: `${role}.toml has an older generated developer_instructions version, but its valid TOML body representation is unsafe for automatic replacement; setup preserves it`);
			}
		} else if (actualBodyHash !== expectedBodyHash) {
			issues.push(manifestOwned
				? safeToPatch
					? `${role}.toml has a previous generated developer_instructions version; run \`omx setup\` to refresh it`
					: `${role}.toml has a previous generated developer_instructions version, but its valid TOML body representation is unsafe for automatic replacement; setup preserves it`
				: `${role}.toml developer_instructions provenance is ambiguous (legacy manifest has no prompt baseline); doctor preserves the body`);
		}
		if (drift.length === 0 && actualBodyHash === expectedBodyHash) ready.push(role);
	}
	return issues.length > 0
		? { name, status: "warn", message: issues.join("; ") }
		: { name, status: "pass", message: `generated model fields and prompt bodies match for ${ready.length} installable role(s)` };
}

async function checkSkills(
	paths: DoctorPaths,
	installMode?: SetupInstallMode,
): Promise<Check> {
	if (installMode === "plugin") {
		return checkPluginMarketplaceRegistration(
			paths.configPath,
			paths.codexHomeDir,
		);
	}

	const expectations = getCatalogExpectations();
	if (!existsSync(paths.skillsDir)) {
		return {
			name: "Skills",
			status: "warn",
			message: "skills directory not found",
		};
	}
	try {
		const entries = await readdir(paths.skillsDir, { withFileTypes: true });
		const skillDirs = entries.filter((e) => e.isDirectory());
		if (skillDirs.length >= expectations.skillMin) {
			return {
				name: "Skills",
				status: "pass",
				message: `${skillDirs.length} skills installed`,
			};
		}
		return {
			name: "Skills",
			status: "warn",
			message: `${skillDirs.length} skills (expected >= ${expectations.skillMin})`,
		};
	} catch {
		return {
			name: "Skills",
			status: "fail",
			message: "cannot read skills directory",
		};
	}
}

function checkGuidanceBoundaries(
	content: string,
	path: string,
	record: AgentsGuidanceRecordStatus,
	scope: DoctorSetupScope,
	externalPolicyProjectionVerified?: boolean,
	legacyPristine?: boolean,
): Check | undefined {
	const plan = planGuidanceChange({
		operation: "refresh",
		existing: content,
		record,
		scope,
		externalPolicyProjectionVerified,
		legacyPristine,
	});
	const classification = plan.classification;
	const delimiterError = classification.delimiterError;
	if (delimiterError) {
		const userReason = /^Malformed USER:OMX:POLICY \(([^)]+)\)/.exec(delimiterError)?.[1];
		if (userReason) return policyWarning(path, userReason);
		if (!delimiterError.startsWith("Malformed ")) {
			return {
				name: "AGENTS.md",
				status: "warn",
				message: `Malformed OMX:AGENTS managed block in ${path}. ${delimiterError}`,
			};
		}
		return {
			name: "AGENTS.md",
			status: "warn",
			message: `Malformed AGENTS.md guidance in ${path}. ${delimiterError}`,
		};
	}
	const issue = classification.issues[0];
	if (issue) {
		return {
			name: "AGENTS.md",
			status: "warn",
			message: `Ambiguous AGENTS.md guidance in ${path}. ${issue.nextStep}`,
		};
	}
	if (plan.action === "conflict") {
		const recovery = plan.reason === "unverified-legacy"
			? `Back up local edits, then run "omx setup --scope ${scope} --force" to regenerate the managed content or restore the generated content before refreshing.`
			: "Back up local edits, then reconcile or remove the AGENTS.md ownership baseline before refreshing.";
		return {
			name: "AGENTS.md",
			status: "warn",
			message: `${plan.message} Path: ${path}. ${recovery}`,
		};
	}
}

function policyWarning(path: string, reason: string): Check {
	return {
		name: "AGENTS.md",
		status: "warn",
		message: `Malformed USER:OMX:POLICY (${reason}) in ${path}. Back up the file and pair each START with one END without nesting before setup, update or uninstall.`,
	};
}

async function legacyAgentsGuidancePristine(
	content: string,
	record: AgentsGuidanceRecordStatus,
	scope: DoctorSetupScope,
	codexHomeDir: string,
): Promise<boolean | undefined> {
	if (record !== "missing") return undefined;
	const classification = classifyAgentsFile(content);
	if (classification.sections.length === 0) return undefined;
	if (
		!classification.hasGeneratedMarker &&
		classification.managedRegions.length === 0 &&
		classification.modelRegions.length === 0
	) return undefined;
	return matchesKnownPristineLegacyAgentsGuidance(content, scope, getPackageRoot(), {
		codexHomeDir,
	});
}

async function inspectExternalUserPolicySource(
	content: string,
	scope: DoctorSetupScope,
	codexHomeDir: string,
): Promise<{ projectionVerified: boolean; warning?: Check }> {
	if (scope !== "user") return { projectionVerified: false };
	let source: string | undefined;
	try {
		source = await readExternalUserPolicySource(codexHomeDir);
	} catch (error) {
		return {
			projectionVerified: false,
			warning: {
				name: "AGENTS.md",
				status: "warn",
				message: `${error instanceof Error ? error.message : "Cannot verify external user policy source."} Fix the source path, then rerun setup.`,
			},
		};
	}
	if (source === undefined) return { projectionVerified: false };
	const markerError = externalPolicySourceMarkerError(source);
	if (markerError) {
		return {
			projectionVerified: false,
			warning: { name: "AGENTS.md", status: "warn", message: markerError },
		};
	}
	return {
		projectionVerified: externalPolicyProjectionMatchesSource(content, source),
	};
}

async function checkAgentsMd(
	scope: DoctorSetupScope,
	codexHomeDir: string,
	installMode?: SetupInstallMode,
): Promise<Check> {
	const scopeFlag = scope === "project" ? "--scope project" : "--scope user";
	const repairMessage =
		`OMX AGENTS contract markers missing; file may have been overwritten by another tool. ` +
		`Run "omx setup ${scopeFlag} --merge-agents" to preserve local guidance while restoring OMX-managed sections, ` +
		`or "omx setup ${scopeFlag} --force" to replace it after backup.`;
	const pluginMissingAgentsRepairMessage =
		`persistent AGENTS.md is missing in plugin mode; native SessionStart hooks deliver only session runtime context, ` +
		`so durable orchestration guidance is degraded. Run "omx setup ${scopeFlag} --force" and accept AGENTS.md defaults`;

	if (scope === "user") {
		const userAgentsMd = join(codexHomeDir, "AGENTS.md");
		if (existsSync(userAgentsMd)) {
			const content = readFileSync(userAgentsMd, "utf-8");
			const record = await readAgentsGuidanceRecord(userAgentsMd, "user");
			const externalSource = await inspectExternalUserPolicySource(
				content,
				"user",
				codexHomeDir,
			);
			if (externalSource.warning) return externalSource.warning;
			const warning = checkGuidanceBoundaries(
				content,
				userAgentsMd,
				record,
				"user",
				externalSource.projectionVerified,
				await legacyAgentsGuidancePristine(content, record, "user", codexHomeDir),
			);
			if (warning) return warning;
			if (installMode === "plugin") {
				if (!hasOmxAgentsContract(content, record)) {
					return {
						name: "AGENTS.md",
						status: "warn",
						message: `${repairMessage} Path: ${userAgentsMd}`,
					};
				}
				return {
					name: "AGENTS.md",
					status: "pass",
					message: `persistent plugin-mode AGENTS.md found in ${userAgentsMd}`,
				};
			}
			if (!hasOmxAgentsContract(content, record)) {
				return {
					name: "AGENTS.md",
					status: "warn",
					message: `${repairMessage} Path: ${userAgentsMd}`,
				};
			}
			return {
				name: "AGENTS.md",
				status: "pass",
				message: `found OMX contract in ${userAgentsMd}`,
			};
		}
		if (installMode === "plugin") {
			return {
				name: "AGENTS.md",
				status: "fail",
				message: `${pluginMissingAgentsRepairMessage}. Path: ${userAgentsMd}`,
			};
		}
		return {
			name: "AGENTS.md",
			status: "warn",
			message: `not found in ${userAgentsMd} (run omx setup --scope user)`,
		};
	}

	const projectAgentsMd = join(process.cwd(), "AGENTS.md");
	if (existsSync(projectAgentsMd)) {
		const content = readFileSync(projectAgentsMd, "utf-8");
		const record = await readAgentsGuidanceRecord(projectAgentsMd, "project");
		const warning = checkGuidanceBoundaries(
			content,
			projectAgentsMd,
			record,
			"project",
			false,
			await legacyAgentsGuidancePristine(content, record, "project", codexHomeDir),
		);
		if (warning) return warning;
		if (installMode === "plugin") {
			if (!hasOmxAgentsContract(content, record)) {
				return {
					name: "AGENTS.md",
					status: "warn",
					message: `${repairMessage} Path: ${projectAgentsMd}`,
				};
			}
			return {
				name: "AGENTS.md",
				status: "pass",
				message: "persistent plugin-mode AGENTS.md found in project root",
			};
		}
		if (!hasOmxAgentsContract(content, record)) {
			return {
				name: "AGENTS.md",
				status: "warn",
				message: `${repairMessage} Path: ${projectAgentsMd}`,
			};
		}
		return {
			name: "AGENTS.md",
			status: "pass",
			message: "found OMX contract in project root",
		};
	}
	if (installMode === "plugin") {
		return {
			name: "AGENTS.md",
			status: "fail",
			message: `${pluginMissingAgentsRepairMessage}. Path: ${projectAgentsMd}`,
		};
	}
	return {
		name: "AGENTS.md",
		status: "warn",
		message:
			"not found in project root (run omx agents-init . or omx setup --scope project)",
	};
}

function checkPromptTriage(): Check {
	try {
		const config = readTriageConfig();

		if (config.status === "disabled") {
			return {
				name: "Prompt triage",
				status: "warn",
				message: `disabled via ${config.path}`,
			};
		}

		if (config.status === "invalid") {
			return {
				name: "Prompt triage",
				status: "warn",
				message: `config file malformed at ${config.path} — fails closed to disabled`,
			};
		}

		// Smoke test: verify the classifier is callable and returns the expected shape.
		const decision = triagePrompt("hello");
		const validLanes = new Set(["HEAVY", "LIGHT", "PASS"]);
		if (
			!decision ||
			typeof decision !== "object" ||
			!validLanes.has(decision.lane)
		) {
			return {
				name: "Prompt triage",
				status: "fail",
				message: `classifier returned unexpected shape (lane: ${String(decision?.lane)})`,
			};
		}

		const sourceLabel =
			config.status === "defaulted" ? "enabled (default)" : "enabled";
		return {
			name: "Prompt triage",
			status: "pass",
			message: `config: ${sourceLabel}`,
		};
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		return {
			name: "Prompt triage",
			status: "fail",
			message: `module load error — ${msg}`,
		};
	}
}

function escapeRegExp(value: string): string {
	return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function pluginMcpServerEnabled(content: string, serverName: string): boolean | null {
	const headerPattern = new RegExp(
		`^\\s*\\[plugins\\.${escapeRegExp(JSON.stringify(OMX_LOCAL_PLUGIN_CONFIG_KEY))}\\.mcp_servers\\.${escapeRegExp(serverName)}\\]\\s*$`,
	);
	const lines = content.split(/\r?\n/);
	const start = lines.findIndex((line) => headerPattern.test(line));
	if (start < 0) return null;
	for (let index = start + 1; index < lines.length; index += 1) {
		const line = lines[index];
		if (/^\s*\[/.test(line)) break;
		const enabledMatch = line.match(/^\s*enabled\s*=\s*(true|false)\s*$/);
		if (enabledMatch) return enabledMatch[1] === "true";
	}
	return null;
}

function describePluginMcpState(content: string, mcpMode?: SetupMcpMode): Check {
	const states = OMX_FIRST_PARTY_MCP_SERVER_NAMES.map((serverName) =>
		pluginMcpServerEnabled(content, serverName),
	);
	const enabledCount = states.filter((state) => state === true).length;
	const disabledCount = states.filter((state) => state === false).length;
	const missingCount = states.filter((state) => state === null).length;
	const expectedEnabled = mcpMode === "compat";

	if (expectedEnabled && missingCount === 0 && enabledCount === states.length) {
		return {
			name: "MCP Servers",
			status: "pass",
			message: `plugin MCP compatibility enabled by setup MCP mode compat (${enabledCount}/${states.length} first-party servers enabled)`,
		};
	}

	if (!expectedEnabled && enabledCount === 0) {
		return {
			name: "MCP Servers",
			status: "pass",
			message: `CLI-first plugin mode: first-party MCP compatibility explicitly disabled (${enabledCount}/${states.length} first-party servers enabled; ${disabledCount} disabled, ${missingCount} omitted)`,
		};
	}

	return {
		name: "MCP Servers",
		status: "warn",
		message: `plugin MCP compatibility overrides are incomplete or mixed (enabled=${enabledCount}, disabled=${disabledCount}, missing=${missingCount}); run "omx setup --plugin --force --mcp ${mcpMode ?? "none"}" to repair`,
	};
}

async function checkMcpServers(
	configPath: string,
	installMode?: SetupInstallMode,
	mcpMode?: SetupMcpMode,
): Promise<Check> {
	if (!existsSync(configPath)) {
		if (installMode === "plugin") {
			return {
				name: "MCP Servers",
				status: "warn",
				message:
					'plugin mode selected, but config.toml is missing; run "omx setup --plugin --force" to register plugin discovery',
			};
		}
		return {
			name: "MCP Servers",
			status: "warn",
			message: "config.toml not found",
		};
	}
	try {
		const content = await readFile(configPath, "utf-8");
		const mcpCount = (content.match(/\[mcp_servers\./g) || []).length;
		if (hasLegacyOmxTeamRunTable(content)) {
			return {
				name: "MCP Servers",
				status: "warn",
				message: `${mcpCount} servers configured, but retired [mcp_servers.omx_team_run] is not supported; run "omx setup --force" to repair the config`,
			};
		}
		if (installMode === "plugin") {
			return describePluginMcpState(content, mcpMode);
		}
		if (mcpCount > 0) {
			const hasOmx = OMX_FIRST_PARTY_MCP_SERVER_NAMES.some((name) =>
				content.includes(`[mcp_servers.${name}]`),
			);
			if (hasOmx) {
				return {
					name: "MCP Servers",
					status: "pass",
					message: `${mcpCount} servers configured; first-party OMX MCP compatibility is explicitly present`,
				};
			}
			return {
				name: "MCP Servers",
				status: "pass",
				message: `${mcpCount} user-managed MCP server(s) preserved; first-party OMX MCP omitted by default`,
			};
		}
		return {
			name: "MCP Servers",
			status: "pass",
			message: "CLI-first default: no first-party OMX MCP servers configured",
		};
	} catch {
		return {
			name: "MCP Servers",
			status: "fail",
			message: "cannot read config.toml",
		};
	}
}
