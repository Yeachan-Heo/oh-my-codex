#!/usr/bin/env node
import { existsSync } from "node:fs";
import { cp, lstat, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import {
	getSetupInstallableSkillNames,
	isCatalogInstallableStatus,
} from "../catalog/installable.js";
import { readCatalogManifest } from "../catalog/reader.js";
import {
	assertSkillMirror,
	compareSkillMirror,
} from "../catalog/skill-mirror.js";
import {
	CODEX_ADDITIONAL_CONTEXT_LIMIT_DISABLED,
	CODEX_SESSION_START_HOOK_MATCHER,
	MANAGED_HOOK_EVENTS,
	codexHookSupportsAdditionalContextLimit,
} from "../config/codex-hooks.js";
import { buildOmxPluginMcpManifest } from "../config/omx-first-party-mcp.js";

export interface SyncPluginMirrorOptions {
	root?: string;
	check?: boolean;
	verbose?: boolean;
}

export interface SyncPluginMirrorResult {
	checked: boolean;
	mirroredSkillNames: string[];
	changed: boolean;
}

type JsonValue =
	| null
	| boolean
	| number
	| string
	| JsonValue[]
	| { [key: string]: JsonValue };

type PluginManifest = {
	name?: string;
	version?: string;
	skills?: string;
	mcpServers?: string;
	apps?: string;
	agents?: string;
	prompts?: string;
	hooks?: string;
	[key: string]: JsonValue | undefined;
};

type PackageJson = {
	version?: string;
};

const PLUGIN_NAME = "oh-my-codex";
const SETUP_OWNED_PLUGIN_MANIFEST_FIELDS = [
	"agents",
	"prompts",
] as const;
const OMX_PLUGIN_HOOK_COMMAND =
	'node "${PLUGIN_ROOT}/hooks/codex-native-hook.mjs"';
// The launcher itself must not shell-wrap node.exe on Windows; see GH #2858.
const OMX_PLUGIN_HOOK_LAUNCHER_CONTRACT_MARKER =
	"omx-plugin-hook-launcher:v1";
const OMX_PLUGIN_HOOK_ROUTING_ONLY_MARKER =
	"omx-plugin-hook-routing-only:v1";
// Plugin-scoped Codex hooks intentionally mirror the setup-managed lifecycle
// roster today while using PLUGIN_ROOT-local launch commands. If plugin and
// setup hook coverage diverge, split this alias into a plugin-owned roster.
const PLUGIN_HOOK_EVENTS = MANAGED_HOOK_EVENTS;
type PluginHookEventName = (typeof PLUGIN_HOOK_EVENTS)[number];

async function readJsonFile<T>(path: string): Promise<T> {
	return JSON.parse(await readFile(path, "utf-8")) as T;
}

function stringifyJson(value: unknown): string {
	return `${JSON.stringify(value, null, 2)}\n`;
}

function commandHook(eventName: PluginHookEventName, timeout?: number): JsonValue {
	return {
		type: "command",
		command: OMX_PLUGIN_HOOK_COMMAND,
		...(typeof timeout === "number" ? { timeout } : {}),
		...(codexHookSupportsAdditionalContextLimit(eventName)
			? { additionalContextLimit: CODEX_ADDITIONAL_CONTEXT_LIMIT_DISABLED }
			: {}),
	};
}

function pluginHookEntry(eventName: PluginHookEventName): JsonValue {
	const base = {
		hooks: [commandHook(eventName, eventName === "Stop" ? 30 : undefined)],
	};
	if (eventName === "SessionStart") {
		return { ...base, matcher: CODEX_SESSION_START_HOOK_MATCHER };
	}
	return base;
}

function buildOmxPluginHooksManifest(): JsonValue {
	return {
		hooks: Object.fromEntries(
			PLUGIN_HOOK_EVENTS.map((eventName) => [
				eventName,
				[pluginHookEntry(eventName)],
			]),
		),
	};
}

function assertDeepJsonEqual(
	actual: unknown,
	expected: unknown,
	label: string,
): void {
	const actualJson = stringifyJson(actual);
	const expectedJson = stringifyJson(expected);
	if (actualJson !== expectedJson) {
		throw new Error(
			[
				"plugin_bundle_metadata_out_of_sync",
				`kind=${label}`,
				`expected=${expectedJson.trim()}`,
				`actual=${actualJson.trim()}`,
			].join("\n"),
		);
	}
}

function assertPluginHookLauncherContractMarkerPresent(
	path: string,
	content: string,
): void {
	const requiredMarkers = [
		OMX_PLUGIN_HOOK_LAUNCHER_CONTRACT_MARKER,
		OMX_PLUGIN_HOOK_ROUTING_ONLY_MARKER,
	];
	const missingMarkers = requiredMarkers.filter(
		(marker) => !content.includes(marker),
	);
	const prohibitedPatterns = [
		/\bnative-anchor\b/i,
		/\bcreateHmac\b/i,
		/\bhmac\b/i,
		/\brandomBytes\b/i,
		/\blaunch-claim\b/i,
		/\bsignature\b/i,
		/\bclaim(?:ed)?\b/i,
	];
	const prohibitedMarkers = prohibitedPatterns
		.filter((pattern) => pattern.test(content))
		.map((pattern) => pattern.source);
	if (missingMarkers.length > 0 || prohibitedMarkers.length > 0) {
		throw new Error(
			[
				"plugin_bundle_metadata_out_of_sync",
				"kind=hook-launcher",
				`path=${path}`,
				`missingMarkers=${JSON.stringify(missingMarkers)}`,
				`prohibitedMarkers=${JSON.stringify(prohibitedMarkers)}`,
			].join("\n"),
		);
	}
}

function getPluginPaths(root: string): {
	pluginRoot: string;
	pluginSkillsDir: string;
	pluginTemplatesDir: string;
	pluginMcpPath: string;
	pluginAppsPath: string;
	pluginManifestPath: string;
	pluginHooksPath: string;
	pluginHookLauncherPath: string;
} {
	const pluginRoot = join(root, "plugins", PLUGIN_NAME);
	return {
		pluginRoot,
		pluginSkillsDir: join(pluginRoot, "skills"),
		pluginTemplatesDir: join(pluginRoot, "templates"),
		pluginMcpPath: join(pluginRoot, ".mcp.json"),
		pluginAppsPath: join(pluginRoot, ".app.json"),
		pluginManifestPath: join(pluginRoot, ".codex-plugin", "plugin.json"),
		pluginHooksPath: join(pluginRoot, "hooks", "hooks.json"),
		pluginHookLauncherPath: join(pluginRoot, "hooks", "codex-native-hook.mjs"),
	};
}

/**
 * Compare the source and plugin template files
 * Returns null if they match, otherwise returns a description of the difference
 */
async function comparePluginTemplate(
	root: string,
	pluginTemplatesDir: string,
): Promise<string | null> {
	const sourceTemplatePath = join(root, "templates", "AGENTS.md");
	const pluginTemplatePath = join(pluginTemplatesDir, "AGENTS.md");

	// Verify that pluginTemplatesDir is a real directory (not a symlink)
	let pluginTemplatesDirStats;
	try {
		pluginTemplatesDirStats = await lstat(pluginTemplatesDir);
	} catch {
		return "missing";
	}
	if (!pluginTemplatesDirStats.isDirectory() || pluginTemplatesDirStats.isSymbolicLink()) {
		return "invalid: templates directory is a symlink or not a directory";
	}

	// Verify that AGENTS.md is a real file (not a symlink, with single link)
	let pluginAgentsStats;
	try {
		pluginAgentsStats = await lstat(pluginTemplatePath);
	} catch {
		return "missing";
	}
	if (!pluginAgentsStats.isFile() || pluginAgentsStats.isSymbolicLink() || pluginAgentsStats.nlink !== 1) {
		return "invalid: AGENTS.md is a symlink or not a regular file";
	}

	// Verify that templates directory contains exactly ['AGENTS.md']
	const templateFiles = (await readdir(pluginTemplatesDir)).sort();
	if (templateFiles.length !== 1 || templateFiles[0] !== "AGENTS.md") {
		return "invalid: templates directory must contain exactly 'AGENTS.md'";
	}

	const sourceContent = await readFile(sourceTemplatePath, "utf-8");
	const pluginContent = await readFile(pluginTemplatePath, "utf-8");

	if (sourceContent !== pluginContent) {
		return "stale";
	}

	return null;
}

async function assertRootSkillCatalogConsistency(
	root: string,
	skillNames: readonly string[],
): Promise<void> {
	const manifest = readCatalogManifest(root);
	const rootSkillsDir = join(root, "skills");
	const manifestByName = new Map(
		manifest.skills.map((skill) => [skill.name, skill]),
	);
	const expectedSkillNames = new Set(skillNames);

	for (const skillName of skillNames) {
		const skillMd = join(rootSkillsDir, skillName, "SKILL.md");
		if (!existsSync(skillMd)) {
			throw new Error(`canonical_skill_missing: skills/${skillName}/SKILL.md`);
		}
	}

	const rootEntries = await readdir(rootSkillsDir, { withFileTypes: true });
	const unlistedSkillDirs = rootEntries
		.filter((entry) => entry.isDirectory())
		.map((entry) => entry.name)
		.filter(
			(skillName) =>
				!manifestByName.has(skillName) && !expectedSkillNames.has(skillName),
		)
		.sort();
	if (unlistedSkillDirs.length > 0) {
		throw new Error(
			[
				"canonical_skill_catalog_out_of_sync",
				"message=root skill directories must be listed in the catalog or explicitly included by setup policy",
				`skills=${JSON.stringify(unlistedSkillDirs)}`,
			].join("\n"),
		);
	}

	const nonInstallableRootSkillDirs = rootEntries
		.filter((entry) => entry.isDirectory())
		.map((entry) => entry.name)
		.filter((skillName) => {
			if (expectedSkillNames.has(skillName)) return false;
			const status = manifestByName.get(skillName)?.status;
			return status !== "alias" && status !== "merged" && status !== "deprecated";
		})
		.sort();
	if (nonInstallableRootSkillDirs.length > 0) {
		throw new Error(
			[
				"canonical_skill_catalog_out_of_sync",
				"message=root skill directories excluded from plugin must be alias, merged, or deprecated catalog entries",
				`skills=${JSON.stringify(nonInstallableRootSkillDirs)}`,
			].join("\n"),
		);
	}

	const installableMissingFromSetup = manifest.skills
		.filter((skill) => isCatalogInstallableStatus(skill.status))
		.map((skill) => skill.name)
		.filter((skillName) => !expectedSkillNames.has(skillName))
		.sort();
	if (installableMissingFromSetup.length > 0) {
		throw new Error(
			[
				"canonical_skill_catalog_out_of_sync",
				"message=installable catalog skills must be included in plugin/setup installable skill set",
				`skills=${JSON.stringify(installableMissingFromSetup)}`,
			].join("\n"),
		);
	}
}

async function buildExpectedPluginManifest(
	root: string,
): Promise<PluginManifest> {
	const { pluginManifestPath } = getPluginPaths(root);
	const [manifest, pkg] = await Promise.all([
		readJsonFile<PluginManifest>(pluginManifestPath),
		readJsonFile<PackageJson>(join(root, "package.json")),
	]);
	return {
		...manifest,
		name: PLUGIN_NAME,
		version: pkg.version,
		skills: "./skills/",
		mcpServers: "./.mcp.json",
		apps: "./.app.json",
		hooks: "./hooks/hooks.json",
	};
}

async function assertPluginManifestPolicy(
	root: string,
	manifest: PluginManifest,
): Promise<void> {
	const pkg = await readJsonFile<PackageJson>(join(root, "package.json"));
	const expectedFields: Pick<
		PluginManifest,
		"name" | "version" | "skills" | "mcpServers" | "apps" | "hooks"
	> = {
		name: PLUGIN_NAME,
		version: pkg.version,
		skills: "./skills/",
		mcpServers: "./.mcp.json",
		apps: "./.app.json",
		hooks: "./hooks/hooks.json",
	};

	for (const [field, expectedValue] of Object.entries(expectedFields)) {
		if (manifest[field] !== expectedValue) {
			throw new Error(
				[
					"plugin_bundle_metadata_out_of_sync",
					"kind=plugin-manifest",
					`field=${field}`,
					`expected=${JSON.stringify(expectedValue)}`,
					`actual=${JSON.stringify(manifest[field])}`,
				].join("\n"),
			);
		}
	}

	for (const field of SETUP_OWNED_PLUGIN_MANIFEST_FIELDS) {
		if (manifest[field] !== undefined) {
			throw new Error(
				[
					"plugin_bundle_metadata_out_of_sync",
					"kind=plugin-manifest",
					`field=${field}`,
					"message=setup-owned agents/prompts must not be plugin-scoped",
				].join("\n"),
			);
		}
	}
}

async function assertPluginMetadata(root: string): Promise<void> {
	const {
		pluginMcpPath,
		pluginAppsPath,
		pluginManifestPath,
		pluginHooksPath,
		pluginHookLauncherPath,
	} = getPluginPaths(root);
	const [actualMcp, actualApps, actualManifest, actualHooks, actualHookLauncher] =
		await Promise.all([
			readJsonFile<unknown>(pluginMcpPath),
			readJsonFile<unknown>(pluginAppsPath),
			readJsonFile<PluginManifest>(pluginManifestPath),
			readJsonFile<unknown>(pluginHooksPath),
			readFile(pluginHookLauncherPath, "utf-8"),
		]);

	assertDeepJsonEqual(actualMcp, buildOmxPluginMcpManifest(), "mcp-manifest");
	assertDeepJsonEqual(actualApps, { apps: {} }, "apps-manifest");
	assertDeepJsonEqual(actualHooks, buildOmxPluginHooksManifest(), "hooks-manifest");
	assertPluginHookLauncherContractMarkerPresent(
		pluginHookLauncherPath,
		actualHookLauncher,
	);
	await assertPluginManifestPolicy(root, actualManifest);
}

async function writePluginMetadata(
	root: string,
	verbose = false,
): Promise<boolean> {
	const {
		pluginMcpPath,
		pluginAppsPath,
		pluginManifestPath,
		pluginHooksPath,
	} = getPluginPaths(root);
	const expectedMcp = buildOmxPluginMcpManifest();
	const expectedApps = { apps: {} };
	const expectedManifest = await buildExpectedPluginManifest(root);
	const expectedHooks = buildOmxPluginHooksManifest();
	const writes = [
		{
			path: pluginMcpPath,
			content: stringifyJson(expectedMcp),
			label: "plugin MCP manifest",
		},
		{
			path: pluginAppsPath,
			content: stringifyJson(expectedApps),
			label: "plugin apps manifest",
		},
		{
			path: pluginManifestPath,
			content: stringifyJson(expectedManifest),
			label: "plugin manifest",
		},
		{
			path: pluginHooksPath,
			content: stringifyJson(expectedHooks),
			label: "plugin hooks manifest",
		},
	];
	let changed = false;

	for (const write of writes) {
		const existing = existsSync(write.path)
			? await readFile(write.path, "utf-8")
			: null;
		if (existing !== write.content) {
			await mkdir(dirname(write.path), { recursive: true });
			await writeFile(write.path, write.content);
			changed = true;
			if (verbose) console.log(`synced ${write.label}`);
		}
	}

	return changed;
}

export async function syncPluginMirror(
	options: SyncPluginMirrorOptions = {},
): Promise<SyncPluginMirrorResult> {
	const root = options.root ?? process.cwd();
	const manifest = readCatalogManifest(root);
	const skillNames = [...getSetupInstallableSkillNames(manifest)].sort();
	const rootSkillsDir = join(root, "skills");
	const { pluginSkillsDir, pluginTemplatesDir } = getPluginPaths(root);

	await assertRootSkillCatalogConsistency(root, skillNames);

	if (options.check) {
		await assertSkillMirror(rootSkillsDir, pluginSkillsDir, skillNames);
		await assertPluginMetadata(root);
		// Verify the plugin template matches the source template
		const templateMismatch = await comparePluginTemplate(root, pluginTemplatesDir);
		if (templateMismatch !== null) {
			throw new Error(
				[
					"plugin_template_out_of_sync",
					`reason=${templateMismatch}`,
					`expected=templates/AGENTS.md`,
					`actual=plugins/${PLUGIN_NAME}/templates/AGENTS.md`,
				].join("\n"),
			);
		}
		return { checked: true, mirroredSkillNames: skillNames, changed: false };
	}

	const beforeSkillsMatch =
		(await compareSkillMirror(rootSkillsDir, pluginSkillsDir, skillNames)) ===
		null;

	await rm(pluginSkillsDir, { recursive: true, force: true });
	await mkdir(pluginSkillsDir, { recursive: true });

	for (const skillName of skillNames) {
		await cp(join(rootSkillsDir, skillName), join(pluginSkillsDir, skillName), {
			recursive: true,
		});
		if (options.verbose) {
			console.log(
				`mirrored skills/${skillName} -> plugins/${PLUGIN_NAME}/skills/${skillName}`,
			);
		}
	}

	// Sync templates directory to make plugin skill contract links resolve correctly
	const beforeTemplateMatch = (await comparePluginTemplate(root, pluginTemplatesDir)) === null;
	await rm(pluginTemplatesDir, { recursive: true, force: true });
	await mkdir(pluginTemplatesDir, { recursive: true });
	await cp(join(root, "templates", "AGENTS.md"), join(pluginTemplatesDir, "AGENTS.md"));
	if (options.verbose) {
		console.log(
			`synced templates/AGENTS.md -> plugins/${PLUGIN_NAME}/templates/AGENTS.md`,
		);
	}

	const metadataChanged = await writePluginMetadata(root, options.verbose);

	await assertSkillMirror(rootSkillsDir, pluginSkillsDir, skillNames);
	await assertPluginMetadata(root);
	return {
		checked: false,
		mirroredSkillNames: skillNames,
		changed: !beforeSkillsMatch || metadataChanged || !beforeTemplateMatch,
	};
}

function parseArgs(argv: string[]): SyncPluginMirrorOptions {
	return {
		check: argv.includes("--check"),
		verbose: argv.includes("--verbose"),
	};
}

export function isDirectCliInvocation(
	importMetaUrl: string,
	argvPath: string | undefined,
): boolean {
	if (!argvPath) return false;
	return fileURLToPath(importMetaUrl) === resolve(argvPath);
}

if (isDirectCliInvocation(import.meta.url, process.argv[1])) {
	syncPluginMirror(parseArgs(process.argv.slice(2)))
		.then((result) => {
			const action = result.checked ? "verified" : "synced";
			console.log(
				`[sync-plugin-mirror] ${action} ${result.mirroredSkillNames.length} canonical skill director${result.mirroredSkillNames.length === 1 ? "y" : "ies"} and plugin metadata`,
			);
		})
		.catch((error: unknown) => {
			console.error(error instanceof Error ? error.message : String(error));
			process.exitCode = 1;
		});
}
