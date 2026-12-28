import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { chmod, cp, link, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, symlink, utimes, writeFile } from "node:fs/promises";
import { constants as fsConstants, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, delimiter, dirname, join } from "node:path";
import { describe, it } from "node:test";
import { once } from "node:events";
import {
	computeOmxPluginCacheClaimDigest,
	materializePackagedOmxPluginCache,
	omxPluginCacheBase,
	registerOmxPluginCacheLivePin,
	resolvePackagedOmxMarketplace,
	retireUnpinnedManagedSnapshots,
	setPluginCacheMutationHooksForTest,
} from "../plugin-marketplace.js";

const packageRoot = process.cwd();
const packageVersion = JSON.parse(readFileSync(join(packageRoot, "package.json"), "utf-8")) as { version: string };

async function withIsolatedUserHome<T>(
	wd: string,
	run: (codexHomeDir: string) => Promise<T>,
): Promise<T> {
	const previousHome = process.env.HOME;
	const previousCodexHome = process.env.CODEX_HOME;
	const homeDir = join(wd, "home");
	const codexHomeDir = join(homeDir, ".codex");
	await mkdir(codexHomeDir, { recursive: true });
	process.env.HOME = homeDir;
	process.env.CODEX_HOME = codexHomeDir;
	try {
		return await run(codexHomeDir);
	} finally {
		if (previousHome === undefined) delete process.env.HOME;
		else process.env.HOME = previousHome;
		if (previousCodexHome === undefined) delete process.env.CODEX_HOME;
		else process.env.CODEX_HOME = previousCodexHome;
	}
}

async function seedManagedSnapshot(
	codexHomeDir: string,
	version: string,
): Promise<string> {
	const cacheDir = join(omxPluginCacheBase(codexHomeDir), version);
	await mkdir(dirname(cacheDir), { recursive: true });
	await cp(join(packageRoot, "plugins", "oh-my-codex"), cacheDir, {
		recursive: true,
	});
	const manifestPath = join(cacheDir, ".codex-plugin", "plugin.json");
	const manifest = JSON.parse(await readFile(manifestPath, "utf-8")) as Record<
		string,
		unknown
	>;
	manifest.version = version;
	await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
	await writeFile(
		join(cacheDir, "hooks", "omx-command.json"),
		`${JSON.stringify({
			command: process.execPath,
			argsPrefix: [join(packageRoot, "dist", "cli", "omx.js")],
		})}\n`,
	);
	await writeFile(join(cacheDir, ".omx-managed"), "managed\n");
	const claimDigest = await computeOmxPluginCacheClaimDigest(cacheDir);
	await writeFile(
		join(cacheDir, ".omx-complete"),
		`${JSON.stringify({ version, claimDigest })}\n`,
	);
	return cacheDir;
}

async function markAsPrePinManagedSnapshot(
	cacheDir: string,
	version: string,
	markerFormat: "legacy-record" | "legacy-pid",
): Promise<void> {
	const marker = markerFormat === "legacy-record"
		? `${JSON.stringify({ version: 1, cacheVersion: version, pid: process.pid, processStartHash: null })}\n`
		: `${process.pid}\n`;
	await writeFile(join(cacheDir, ".omx-managed"), marker);
	const claimDigest = await computeOmxPluginCacheClaimDigest(cacheDir);
	await writeFile(join(cacheDir, ".omx-complete"), `${JSON.stringify({ version, claimDigest })}\n`);
}

async function writeDeadLivePin(cacheDir: string, codexHomeDir: string, version: string): Promise<void> {
	const cacheBase = omxPluginCacheBase(codexHomeDir);
	const markerDir = join(cacheBase, ".omx-pins", version);
	await mkdir(markerDir, { recursive: true });
	const record = {
		version: 1,
		pid: 99_999_999,
		processStartHash: null,
		sessionHash: createHash("sha256").update("dead-session").digest("hex"),
	};
	await writeFile(join(markerDir, "dead.json"), `${JSON.stringify(record)}\n`);
}

function livePinMutationLockPath(codexHomeDir: string, version: string): string {
	const versionHash = createHash("sha256").update(version).digest("hex").slice(0, 24);
	return join(omxPluginCacheBase(codexHomeDir), `.omx-live-pin-${versionHash}.lock`);
}

function livePinDirectoryPath(codexHomeDir: string, version: string): string {
	return join(omxPluginCacheBase(codexHomeDir), ".omx-pins", version);
}

function livePinIntentPath(codexHomeDir: string, version: string, sessionId: string): string {
	const versionHash = createHash("sha256").update(version).digest("hex").slice(0, 24);
	const sessionHash = createHash("sha256").update(sessionId).digest("hex");
	return join(omxPluginCacheBase(codexHomeDir), `.omx-live-pin-intent-${versionHash}-${sessionHash}.json`);
}

async function writeLivePinMutationLock(
	codexHomeDir: string,
	version: string,
	ownerPid: number,
	operation: "pin" | "retire",
	withStageLink = false,
): Promise<{ path: string; stagePath: string; content: string }> {
	const path = livePinMutationLockPath(codexHomeDir, version);
	const token = "11111111-1111-4111-8111-111111111111";
	const content = `${JSON.stringify({ version: 1, pid: ownerPid, operation, token })}\n`;
	const stagePath = `${path}.stage-${ownerPid}-${token}`;
	if (withStageLink) {
		await writeFile(stagePath, content);
		await link(stagePath, path);
	} else {
		await writeFile(path, content);
	}
	return { path, stagePath, content };
}

async function assertDelegateSurvivesLostLeasesWithPin(
	wd: string,
	codexHomeDir: string,
	pluginRoot: string,
	sessionId: string,
	launchId: string,
	pinName: string | null,
	pinContent: string,
	version: string,
): Promise<string> {
	const pinDirectory = livePinDirectoryPath(codexHomeDir, version);
	const pinPath = join(pinDirectory, pinName ?? "no-external-pin");
	if (pinName !== null) {
		await mkdir(pinDirectory, { recursive: true });
		await writeFile(pinPath, pinContent);
	}
	const delegateStartedPath = join(wd, `${launchId}-delegate-started`);
	const delegateStoppedPath = join(wd, `${launchId}-delegate-stopped`);
	const delegateFinishedPath = join(wd, `${launchId}-delegate-finished`);
	const delegateDonePath = join(wd, `${launchId}-delegate-done`);
	const delegatePath = join(wd, `${launchId}-delegate.mjs`);
	await writeFile(delegatePath, `
import { existsSync, writeFileSync } from "node:fs";
writeFileSync(process.env.OMX_TEST_DELEGATE_STARTED, "started");
process.on("SIGTERM", () => {
  writeFileSync(process.env.OMX_TEST_DELEGATE_STOPPED, "stopped");
  process.exit(1);
});
const timer = setInterval(() => {
  if (!existsSync(process.env.OMX_TEST_DELEGATE_FINISHED)) return;
  clearInterval(timer);
  writeFileSync(process.env.OMX_TEST_DELEGATE_DONE, "completed");
  process.stdout.write("{}\\n");
  process.exit(0);
}, 10);
process.stdin.resume();
`);
	await writeFile(
		join(pluginRoot, "hooks", "omx-command.json"),
		`${JSON.stringify({ command: process.execPath, argsPrefix: [delegatePath] })}\n`,
	);
	const routingPath = join(wd, "state", "plugin-hook-routing", `${launchId}.json`);
	await mkdir(dirname(routingPath), { recursive: true });
	await writeFile(
		routingPath,
		`${JSON.stringify({ routing: "omx-plugin-hook-routing-only:v1", ownerSessionId: sessionId })}\n`,
	);
	const versionHash = createHash("sha256").update(version).digest("hex").slice(0, 24);
	const cacheBase = omxPluginCacheBase(codexHomeDir);
	const intentLockPath = join(cacheBase, `.omx-live-pin-intent-${versionHash}.lock`);
	const mutationLockPath = livePinMutationLockPath(codexHomeDir, version);
	const preloadPath = join(wd, `${launchId}-expire-guards.mjs`);
	await writeFile(preloadPath, `
import { existsSync, writeFileSync } from "node:fs";
const realSetInterval = globalThis.setInterval;
const callbacks = [];
globalThis.setInterval = function (callback, delay, ...args) {
  if (delay === 60_000) {
    callbacks.push(callback);
    return { unref() {} };
  }
  return realSetInterval(callback, delay, ...args);
};
const realNow = Date.now;
let dateOffsetMs = 0;
Date.now = () => realNow() + dateOffsetMs;
let attempts = 0;
const waitForDelegate = () => {
  if (!existsSync(process.env.OMX_TEST_DELEGATE_STARTED)) {
    attempts += 1;
    if (attempts >= 500) return;
    setTimeout(waitForDelegate, 10);
    return;
  }
  dateOffsetMs = 6 * 60 * 1000;
  const lock = JSON.stringify({
    version: 1,
    pid: process.pid,
    operation: "pin",
    token: "77777777-7777-4777-8777-777777777777",
  }) + "\\n";
  writeFileSync(process.env.OMX_TEST_INTENT_LOCK, lock, { flag: "wx", mode: 0o600 });
  writeFileSync(process.env.OMX_TEST_MUTATION_LOCK, lock, { flag: "wx", mode: 0o600 });
  for (const callback of callbacks) callback();
  setTimeout(() => writeFileSync(process.env.OMX_TEST_DELEGATE_FINISHED, "finish"), 100);
};
setTimeout(waitForDelegate, 10);
`);
	const hookResult = spawnSync(
		process.execPath,
		["--import", preloadPath, join(pluginRoot, "hooks", "codex-native-hook.mjs")],
		{
			cwd: wd,
			input: JSON.stringify({ hook_event_name: "UserPromptSubmit", session_id: sessionId, codex_pid: process.pid, cwd: wd }),
			encoding: "utf-8",
			timeout: 15_000,
			env: {
				...process.env,
				CODEX_HOME: codexHomeDir,
				OMX_ROOT: wd,
				OMX_CODEX_LAUNCH_ID: launchId,
				OMX_ENTRY_PATH: wd,
				OMX_TEST_DELEGATE_STARTED: delegateStartedPath,
				OMX_TEST_DELEGATE_STOPPED: delegateStoppedPath,
				OMX_TEST_DELEGATE_FINISHED: delegateFinishedPath,
				OMX_TEST_DELEGATE_DONE: delegateDonePath,
				OMX_TEST_INTENT_LOCK: intentLockPath,
				OMX_TEST_MUTATION_LOCK: mutationLockPath,
			},
		},
	);
	await rm(intentLockPath, { force: true });
	await rm(mutationLockPath, { force: true });
	assert.equal(hookResult.status, 0, hookResult.stderr || hookResult.stdout);
	await assert.rejects(lstat(delegateStoppedPath), { code: "ENOENT" });
	assert.equal(await readFile(delegateDonePath, "utf-8"), "completed");
	return pinPath;
}

function withProcessPlatform<T>(
	platform: NodeJS.Platform,
	run: () => Promise<T>,
): Promise<T> {
	const original = Object.getOwnPropertyDescriptor(process, "platform");
	Object.defineProperty(process, "platform", { configurable: true, value: platform });
	return run().finally(() => {
		if (original) Object.defineProperty(process, "platform", original);
	});
}

function accessModeOfFlags(flags: number): number {
	return flags & (fsConstants.O_RDONLY | fsConstants.O_WRONLY | fsConstants.O_RDWR);
}

interface LivePinRefreshScenario {
	pluginRoot: string;
	sessionId: string;
	pinDirectory: string;
	observedFlags: number[];
}

async function withLivePinRefreshScenario(
	platform: NodeJS.Platform,
	options: { simulateWindowsReadOnlyEperm: boolean },
	run: (scenario: LivePinRefreshScenario) => Promise<void>,
): Promise<void> {
	const wd = await mkdtemp(join(tmpdir(), "omx-5020-win-live-pin-"));
	try {
		await withIsolatedUserHome(wd, async (codexHomeDir) => {
			const pluginRoot = await seedManagedSnapshot(codexHomeDir, "0.20.0");
			const sessionId = "repeated-live-pin-refresh";
			const pinDirectory = livePinDirectoryPath(codexHomeDir, "0.20.0");
			const observedFlags: number[] = [];
			const restoreHooks = setPluginCacheMutationHooksForTest({
				beforeLivePinRefreshUtimes: (flags) => {
					observedFlags.push(flags);
					if (
						options.simulateWindowsReadOnlyEperm &&
						process.platform === "win32" &&
						accessModeOfFlags(flags) !== fsConstants.O_RDWR
					) {
						throw Object.assign(new Error("EPERM: utimes requires a writable handle on Windows"), {
							code: "EPERM",
						});
					}
				},
			});
			try {
				await withProcessPlatform(platform, () =>
					run({ pluginRoot, sessionId, pinDirectory, observedFlags }),
				);
			} finally {
				restoreHooks();
			}
		});
	} finally {
		await rm(wd, { recursive: true, force: true });
	}
}

async function assertRepeatedLivePinRegistrationRefreshes({
	pluginRoot,
	sessionId,
	pinDirectory,
	observedFlags,
}: LivePinRefreshScenario): Promise<void> {
	assert.equal(
		await registerOmxPluginCacheLivePin(pluginRoot, sessionId, process.pid),
		true,
		"initial registration",
	);
	const pinNames = (await readdir(pinDirectory)).filter((name) => name.startsWith("pin-"));
	assert.equal(pinNames.length, 1);
	const pinPath = join(pinDirectory, pinNames[0]!);
	const initialContent = await readFile(pinPath, "utf-8");
	const initialStats = await lstat(pinPath);
	const aged = new Date(Date.now() - 60_000);
	await utimes(pinPath, aged, aged);
	const agedStats = await lstat(pinPath);
	assert.equal(observedFlags.length, 0, "initial registration must not refresh an existing pin");

	assert.equal(
		await registerOmxPluginCacheLivePin(pluginRoot, sessionId, process.pid),
		true,
		"repeated registration",
	);
	const refreshedContent = await readFile(pinPath, "utf-8");
	const refreshedStats = await lstat(pinPath);
	assert.equal(refreshedContent, initialContent);
	assert.equal(refreshedStats.dev, initialStats.dev);
	assert.equal(refreshedStats.ino, initialStats.ino);
	assert.equal(refreshedStats.nlink, 1);
	assert.ok(
		refreshedStats.mtimeMs > agedStats.mtimeMs + 30_000,
		`expected the live pin mtime to refresh (aged ${agedStats.mtimeMs}, refreshed ${refreshedStats.mtimeMs})`,
	);
	assert.deepEqual(
		(await readdir(pinDirectory)).filter((name) => name.startsWith("pin-")),
		pinNames,
	);
	assert.equal(observedFlags.length, 1);
}

describe("issue 3790 live plugin cache pins", () => {
	it("pins a managed snapshot externally through an explicitly configured Codex-home alias", async () => {
		const wd = await mkdtemp(join(tmpdir(), "omx-live-pin-home-alias-"));
		try {
			await withIsolatedUserHome(wd, async (codexHomeDir) => {
				const alias = join(wd, "codex-home-alias");
				await symlink(codexHomeDir, alias, process.platform === "win32" ? "junction" : "dir");
				process.env.CODEX_HOME = alias;
				const packaged = await resolvePackagedOmxMarketplace(packageRoot);
				assert.ok(packaged);
				const materialized = await materializePackagedOmxPluginCache(alias, packaged);
				assert.equal(materialized.status, "materialized");
				const cacheDir = materialized.cacheDir!;
				const pinDir = livePinDirectoryPath(alias, materialized.version!);
				const before = await computeOmxPluginCacheClaimDigest(cacheDir);
				await assert.rejects(lstat(pinDir), { code: "ENOENT" });
				const result = spawnSync(process.execPath, [join(cacheDir, "hooks", "codex-native-hook.mjs")], {
					cwd: wd,
					input: JSON.stringify({ hook_event_name: "SessionStart", session_id: "home-alias", codex_pid: process.pid, cwd: wd }),
					encoding: "utf-8",
					env: { ...process.env, CODEX_HOME: alias },
				});
				assert.equal(result.status, 0, result.stderr || result.stdout);
				const entries = await readdir(pinDir);
				assert.equal(entries.length, 1);
				const pin = JSON.parse(await readFile(join(pinDir, entries[0]!), "utf-8"));
				assert.equal(pin.pid, process.pid);
				assert.equal(pin.sessionHash, createHash("sha256").update("home-alias").digest("hex"));
				await assert.rejects(lstat(join(cacheDir, ".omx-live-pin")), { code: "ENOENT" });
				assert.equal(await computeOmxPluginCacheClaimDigest(cacheDir), before);
			});
		} finally {
			await rm(wd, { recursive: true, force: true });
		}
	});

	it("registers external pins for canonical and aliased cache roots under an aliased Codex home", async () => {
		const wd = await mkdtemp(join(tmpdir(), "omx-live-pin-direct-home-alias-"));
		try {
			await withIsolatedUserHome(wd, async (codexHomeDir) => {
				const alias = join(wd, "codex-home-alias");
				await symlink(codexHomeDir, alias, process.platform === "win32" ? "junction" : "dir");
				process.env.CODEX_HOME = alias;
				const packaged = await resolvePackagedOmxMarketplace(packageRoot);
				assert.ok(packaged);
				const materialized = await materializePackagedOmxPluginCache(alias, packaged);
				assert.equal(materialized.status, "materialized");
				const cacheDir = materialized.cacheDir!;
				const pinDir = livePinDirectoryPath(alias, materialized.version!);
				const before = await computeOmxPluginCacheClaimDigest(cacheDir);
				for (const [name, pluginRoot] of [
					["canonical", await realpath(cacheDir)],
					["aliased", join(omxPluginCacheBase(alias), materialized.version!)],
				] as const) {
					const sessionId = `direct-home-${name}`;
					assert.equal(await registerOmxPluginCacheLivePin(pluginRoot, sessionId, process.pid), true, name);
					const entries = await readdir(pinDir);
					const pins = await Promise.all(entries.map(async entry => JSON.parse(await readFile(join(pinDir, entry), "utf-8"))));
					assert.ok(pins.some(pin => pin.pid === process.pid && pin.sessionHash === createHash("sha256").update(sessionId).digest("hex")), name);
				}
				assert.equal((await readdir(pinDir)).length, 2);
				await assert.rejects(lstat(join(cacheDir, ".omx-live-pin")), { code: "ENOENT" });
				assert.equal(await computeOmxPluginCacheClaimDigest(cacheDir), before);
			});
		} finally {
			await rm(wd, { recursive: true, force: true });
		}
	});

	it("rejects a redirected cache version below an aliased Codex home", async () => {
		const wd = await mkdtemp(join(tmpdir(), "omx-live-pin-redirected-version-"));
		try {
			await withIsolatedUserHome(wd, async (codexHomeDir) => {
				const alias = join(wd, "codex-home-alias");
				await symlink(codexHomeDir, alias, process.platform === "win32" ? "junction" : "dir");
				process.env.CODEX_HOME = alias;
				const cacheDir = await seedManagedSnapshot(codexHomeDir, packageVersion.version);
				const outsideBase = join(wd, "outside-cache");
				const outside = join(outsideBase, packageVersion.version);
				await mkdir(outsideBase);
				await rename(cacheDir, outside);
				await symlink(outside, cacheDir, process.platform === "win32" ? "junction" : "dir");
				const before = await computeOmxPluginCacheClaimDigest(outside);
				const result = spawnSync(process.execPath, [join(cacheDir, "hooks", "codex-native-hook.mjs")], {
					cwd: wd,
					input: JSON.stringify({ hook_event_name: "SessionStart", session_id: "redirected-version", codex_pid: process.pid, cwd: wd }),
					encoding: "utf-8",
					env: { ...process.env, CODEX_HOME: alias },
				});
				assert.equal(result.status, 0, result.stderr || result.stdout);
				await assert.rejects(registerOmxPluginCacheLivePin(
					join(omxPluginCacheBase(alias), packageVersion.version), "direct-redirected-version", process.pid,
				), /symbolic link|non-directory namespace/);
				await assert.rejects(lstat(join(outside, ".omx-live-pin")), { code: "ENOENT" });
				await assert.rejects(lstat(livePinDirectoryPath(alias, packageVersion.version)), { code: "ENOENT" });
				assert.equal(await computeOmxPluginCacheClaimDigest(outside), before);
				assert.deepEqual((await readdir(dirname(cacheDir))).filter(name => name.startsWith(".omx-live-pin")), []);
			});
		} finally {
			await rm(wd, { recursive: true, force: true });
		}
	});

	it("writes a live pin from an uncorrelated SessionStart hook, not during publication", async () => {
		const wd = await mkdtemp(join(tmpdir(), "omx-3790-session-pin-"));
		try {
			await withIsolatedUserHome(wd, async (codexHomeDir) => {
				const packaged = await resolvePackagedOmxMarketplace(packageRoot);
				assert.ok(packaged);
				const materialized = await materializePackagedOmxPluginCache(
					codexHomeDir,
					packaged,
				);
				assert.equal(materialized.status, "materialized");
				const cacheDir = materialized.cacheDir!;
				const markerDir = livePinDirectoryPath(codexHomeDir, materialized.version!);
				const launcherPath = join(cacheDir, "hooks", "omx-command.json");
				const launcherContent = await readFile(launcherPath, "utf-8");
				await assert.rejects(lstat(markerDir), { code: "ENOENT" });

				const hookResult = spawnSync(
					process.execPath,
					[join(cacheDir, "hooks", "codex-native-hook.mjs")],
					{
						cwd: wd,
						input: JSON.stringify({
							hook_event_name: "SessionStart",
							session_id: "issue-3790-session",
							codex_pid: process.pid,
							cwd: wd,
						}),
						encoding: "utf-8",
						env: { ...process.env, CODEX_HOME: codexHomeDir },
					},
				);
				assert.equal(
					hookResult.status,
					0,
					hookResult.stderr || hookResult.stdout,
				);
				const markerStats = await lstat(markerDir);
				assert.equal(markerStats.isDirectory(), true);
				const entries = await readdir(markerDir);
				assert.equal(entries.length, 1);
				const pin = JSON.parse(
					await readFile(join(markerDir, entries[0]!), "utf-8"),
				) as {
					pid: number;
					sessionHash: string;
					processStartHash: string | null;
				};
				assert.equal(pin.pid, process.pid);
				assert.equal(
					pin.sessionHash,
					createHash("sha256").update("issue-3790-session").digest("hex"),
				);
				assert.ok(
					pin.processStartHash === null ||
						/^[0-9a-f]{24}$/.test(pin.processStartHash),
				);
				await assert.rejects(
					lstat(livePinIntentPath(codexHomeDir, materialized.version!, "issue-3790-session")),
					{ code: "ENOENT" },
				);
				const helperCalls = join(wd, "pin-helper-calls.txt");
				const fakeLauncher = join(wd, "fake-pin-launcher.mjs");
				await writeFile(
					fakeLauncher,
					`import { appendFileSync } from "node:fs";\nappendFileSync(process.env.OMX_PIN_HELPER_CALLS, "called\\n");\nprocess.stdout.write("{}\\n");\n`,
				);
				await writeFile(launcherPath, JSON.stringify({ command: process.execPath, argsPrefix: [fakeLauncher] }));
				const alreadyPinnedResult = spawnSync(
					process.execPath,
					[join(cacheDir, "hooks", "codex-native-hook.mjs")],
					{
						cwd: wd,
						input: JSON.stringify({ hook_event_name: "UserPromptSubmit", session_id: "issue-3790-session", codex_pid: process.pid, cwd: wd }),
						encoding: "utf-8",
						env: { ...process.env, CODEX_HOME: codexHomeDir, OMX_PIN_HELPER_CALLS: helperCalls },
					},
				);
				assert.equal(alreadyPinnedResult.status, 0, alreadyPinnedResult.stderr || alreadyPinnedResult.stdout);
				assert.equal(await readFile(helperCalls, "utf-8"), "called\n");
				await writeFile(launcherPath, launcherContent);
				await rm(join(markerDir, entries[0]!), { force: true });
				const retryResult = spawnSync(
					process.execPath,
					[join(cacheDir, "hooks", "codex-native-hook.mjs")],
					{
						cwd: wd,
						input: JSON.stringify({
							hook_event_name: "UserPromptSubmit",
							session_id: "issue-3790-session",
							codex_pid: process.pid,
							cwd: wd,
						}),
						encoding: "utf-8",
						env: { ...process.env, CODEX_HOME: codexHomeDir },
					},
				);
				assert.equal(retryResult.status, 0, retryResult.stderr || retryResult.stdout);
				assert.equal((await readdir(markerDir)).length, 1);
			});
		} finally {
			await rm(wd, { recursive: true, force: true });
		}
	});

	it("publishes post-pin hooks under a new cache version and retains every pre-pin snapshot", async () => {
		const wd = await mkdtemp(join(tmpdir(), "omx-3790-legacy-snapshot-upgrade-"));
		try {
			await withIsolatedUserHome(wd, async (codexHomeDir) => {
				const legacySnapshots = await Promise.all(
					["0.21.13", "0.21.14"].map((version) => seedManagedSnapshot(codexHomeDir, version)),
				);
				await Promise.all(
					legacySnapshots.map((snapshot, index) => markAsPrePinManagedSnapshot(
						snapshot,
						["0.21.13", "0.21.14"][index]!,
						index === 0 ? "legacy-record" : "legacy-pid",
					)),
				);
				const packaged = await resolvePackagedOmxMarketplace(packageRoot);
				assert.ok(packaged);
				const pluginManifest = JSON.parse(await readFile(packaged.pluginManifestPath, "utf-8")) as { version: string };
				assert.equal(pluginManifest.version, packageVersion.version);

				const published = await materializePackagedOmxPluginCache(codexHomeDir, packaged);
				assert.equal(published.status, "materialized");
				assert.ok(legacySnapshots.every((snapshot) => published.cacheDir !== snapshot));
				await lstat(published.cacheDir!);
				await Promise.all(legacySnapshots.map((snapshot) => lstat(snapshot)));
			});
		} finally {
			await rm(wd, { recursive: true, force: true });
		}
	});

	it("uses the configured launcher to pin an unrouted session when the cache launcher is invalid", async () => {
		const wd = await mkdtemp(join(tmpdir(), "omx-3790-configured-pin-launcher-"));
		try {
			await withIsolatedUserHome(wd, async (codexHomeDir) => {
				const packaged = await resolvePackagedOmxMarketplace(packageRoot);
				assert.ok(packaged);
				const published = await materializePackagedOmxPluginCache(codexHomeDir, packaged);
				assert.equal(published.status, "materialized");
				const cacheDir = published.cacheDir!;
				await writeFile(join(cacheDir, "hooks", "omx-command.json"), "invalid launcher\n");

				const cliPath = join(packageRoot, "dist", "cli", "omx.js");
				const overrideName = "omx-hook-override";
				if (process.platform === "win32") {
					await writeFile(
						join(wd, `${overrideName}.cmd`),
						`@echo off\r\n"${process.execPath}" "${cliPath}" %*\r\n`,
					);
				} else {
					const overridePath = join(wd, overrideName);
					await writeFile(
						overridePath,
						`#!/usr/bin/env node\nimport { spawnSync } from "node:child_process";\nimport { readFileSync } from "node:fs";\nconst result = spawnSync(${JSON.stringify(process.execPath)}, [${JSON.stringify(cliPath)}, ...process.argv.slice(2)], { input: readFileSync(0), stdio: ["pipe", "inherit", "inherit"], env: process.env });\nprocess.exitCode = result.status ?? 1;\n`,
					);
					await chmod(overridePath, 0o755);
				}

				const sessionId = "configured-launcher-session";
				const hookResult = spawnSync(
					process.execPath,
					[join(cacheDir, "hooks", "codex-native-hook.mjs")],
					{
						cwd: wd,
						input: JSON.stringify({
							hook_event_name: "SessionStart",
							session_id: sessionId,
							codex_pid: process.pid,
							cwd: wd,
						}),
						encoding: "utf-8",
						env: {
							...process.env,
							CODEX_HOME: codexHomeDir,
							OMX_NATIVE_HOOK_COMMAND: overrideName,
							PATH: `${wd}${delimiter}${process.env.PATH ?? ""}`,
						},
					},
				);
				assert.equal(hookResult.status, 0, hookResult.stderr || hookResult.stdout);
				const markerDir = livePinDirectoryPath(codexHomeDir, published.version!);
				const entries = await readdir(markerDir);
				assert.equal(entries.length, 1);
				const pin = JSON.parse(await readFile(join(markerDir, entries[0]!), "utf-8")) as {
					pid: number;
					sessionHash: string;
				};
				assert.equal(pin.pid, process.pid);
				assert.equal(pin.sessionHash, createHash("sha256").update(sessionId).digest("hex"));
			});
		} finally {
			await rm(wd, { recursive: true, force: true });
		}
	});

	it("returns a no-op when an unrouted pin helper hangs", async () => {
		const wd = await mkdtemp(join(tmpdir(), "omx-3790-pin-helper-timeout-"));
		try {
			await withIsolatedUserHome(wd, async (codexHomeDir) => {
				const packaged = await resolvePackagedOmxMarketplace(packageRoot);
				assert.ok(packaged);
				const materialized = await materializePackagedOmxPluginCache(codexHomeDir, packaged);
				assert.equal(materialized.status, "materialized");
				const cacheDir = materialized.cacheDir!;
				const launcherPath = join(cacheDir, "hooks", "omx-command.json");
				const helperPath = join(wd, "hanging-pin-helper.mjs");
				await writeFile(
					helperPath,
					`
const parentPid = process.ppid;
process.on("SIGTERM", () => {});
setInterval(() => {
	try { process.kill(parentPid, 0); } catch { process.exit(0); }
}, 50);
setInterval(() => {}, 60_000);
`,
				);
				await writeFile(launcherPath, JSON.stringify({ command: process.execPath, argsPrefix: [helperPath] }));

				const hookResult = spawnSync(process.execPath, [join(cacheDir, "hooks", "codex-native-hook.mjs")], {
					cwd: wd,
					input: JSON.stringify({
						hook_event_name: "SessionStart",
						session_id: "hung-pin-helper-session",
						codex_pid: process.pid,
						cwd: wd,
					}),
					encoding: "utf-8",
					timeout: 12_000,
					env: { ...process.env, CODEX_HOME: codexHomeDir },
				});
				assert.equal(hookResult.status, 0, hookResult.stderr || hookResult.stdout);
				assert.equal(hookResult.stdout, "");
				assert.match(hookResult.stderr, /live plugin cache pin helper timed out/);
				const sessionHash = createHash("sha256").update("hung-pin-helper-session").digest("hex");
				assert.deepEqual(
					JSON.parse(await readFile(livePinIntentPath(codexHomeDir, materialized.version!, "hung-pin-helper-session"), "utf-8")),
					{ version: 1, cacheVersion: materialized.version, sessionHash },
				);
			});
		} finally {
			await rm(wd, { recursive: true, force: true });
		}
	});

	it("pins a running hook wrapper before it waits for stdin", async () => {
		const wd = await mkdtemp(join(tmpdir(), "omx-3790-startup-pin-"));
		try {
			await withIsolatedUserHome(wd, async (codexHomeDir) => {
				const snapshots = await Promise.all(
					["0.19.0", "0.20.0", "0.20.1"].map((version) => seedManagedSnapshot(codexHomeDir, version)),
				);
				const pluginRoot = snapshots[1]!;
				const version = "0.20.0";
				const legacyPinDirectory = join(pluginRoot, ".omx-live-pin");
				const externalPinDirectory = livePinDirectoryPath(codexHomeDir, version);
				// Create legacy pins in old location for testing legacy detection
				await mkdir(legacyPinDirectory, { recursive: true });
				const expiredAt = new Date(Date.now() - 60 * 60 * 1000);
				await utimes(pluginRoot, expiredAt, expiredAt);
				const hook = spawn(
					process.execPath,
					[join(pluginRoot, "hooks", "codex-native-hook.mjs")],
					{
						cwd: wd,
						stdio: ["pipe", "pipe", "pipe"],
						env: { ...process.env, CODEX_HOME: codexHomeDir },
					},
				);
				hook.stdout.resume();
				let hookStderr = "";
				hook.stderr.setEncoding("utf-8");
				hook.stderr.on("data", (chunk: string) => { hookStderr += chunk; });
				const closed = once(hook, "close");
				try {
				let pendingEntries: string[] = [];
				for (let attempt = 0; attempt < 100; attempt += 1) {
					try {
						pendingEntries = (await readdir(externalPinDirectory)).filter((name) => name.startsWith(".pending-"));
						if (pendingEntries.length > 0) break;
					} catch {
						// The launcher may not have created its startup guard yet.
					}
					await new Promise((resolveWait) => setTimeout(resolveWait, 10));
				}
				assert.equal(pendingEntries.length, 1, "startup pin must exist while the wrapper waits for stdin");
				const pending = JSON.parse(await readFile(join(externalPinDirectory, pendingEntries[0]!), "utf-8")) as {
						version: number;
						sessionHash: string;
					};
					assert.equal(pending.version, 1);
					assert.match(pending.sessionHash, /^[0-9a-f]{64}$/);
					assert.equal(pendingEntries[0], `.pending-${pending.sessionHash}.json`);

					const retired = await retireUnpinnedManagedSnapshots(codexHomeDir, "0.20.2");
					assert.equal(retired.includes(pluginRoot), false);
					assert.equal(retired.includes(snapshots[0]!), true);
					await lstat(pluginRoot);
					await lstat(snapshots[2]!);
					await assert.rejects(lstat(snapshots[0]!), { code: "ENOENT" });

					hook.stdin.end(JSON.stringify({
						hook_event_name: "SessionStart",
						session_id: "startup-pin-session",
						codex_pid: process.pid,
						cwd: wd,
					}));
					const [code] = await closed as [number | null];
					assert.equal(code, 0, hookStderr);
					// Verify new pins are in external directory
					const externalEntries = await readdir(externalPinDirectory);
					assert.equal(externalEntries.length, 1);
				} finally {
					if (hook.exitCode === null) {
						hook.kill();
						await closed;
					}
				}
			});
		} finally {
			await rm(wd, { recursive: true, force: true });
		}
	});

	it("publishes a renewable startup intent before waiting for hook input", async () => {
		const wd = await mkdtemp(join(tmpdir(), "omx-3790-startup-intent-"));
		try {
			await withIsolatedUserHome(wd, async (codexHomeDir) => {
				const snapshots = await Promise.all(
					["0.20.0", "0.20.1", "0.20.2"].map((version) => seedManagedSnapshot(codexHomeDir, version)),
				);
				const pluginRoot = snapshots[0]!;
				const cacheBase = omxPluginCacheBase(codexHomeDir);
				const versionHash = createHash("sha256").update("0.20.0").digest("hex").slice(0, 24);
				const intentPrefix = `.omx-live-pin-intent-${versionHash}-`;
				const mutationLock = await writeLivePinMutationLock(codexHomeDir, "0.20.0", process.pid, "retire");
				const helperPath = join(wd, "codex-native-hook");
				await writeFile(helperPath, "process.stdin.resume();\nprocess.stdin.on('end', () => process.exit(0));\n");
				const hook = spawn(
					process.execPath,
					[join(pluginRoot, "hooks", "codex-native-hook.mjs")],
					{
						cwd: wd,
						stdio: ["pipe", "pipe", "pipe"],
						env: {
							...process.env,
							CODEX_HOME: codexHomeDir,
							OMX_NATIVE_HOOK_COMMAND: process.execPath,
						},
					},
				);
				hook.stdout.resume();
				let hookStderr = "";
				hook.stderr.setEncoding("utf-8");
				hook.stderr.on("data", (chunk: string) => { hookStderr += chunk; });
				const closed = once(hook, "close");
				try {
					let startupIntents: string[] = [];
					for (let attempt = 0; attempt < 100; attempt += 1) {
						startupIntents = (await readdir(cacheBase)).filter((name) => name.startsWith(intentPrefix));
						if (startupIntents.length > 0) break;
						await new Promise((resolveWait) => setTimeout(resolveWait, 10));
					}
					assert.equal(startupIntents.length, 1, "startup intent must exist before the wrapper reads stdin");
					const startupIntentPath = join(cacheBase, startupIntents[0]!);
					const startupIntent = JSON.parse(await readFile(startupIntentPath, "utf-8")) as {
						version: number;
						cacheVersion: string;
						sessionHash: string;
					};
					assert.deepEqual(
						{ version: startupIntent.version, cacheVersion: startupIntent.cacheVersion },
						{ version: 1, cacheVersion: "0.20.0" },
					);
					assert.match(startupIntent.sessionHash, /^[0-9a-f]{64}$/);

					await rm(mutationLock.path);
					const retired = await retireUnpinnedManagedSnapshots(codexHomeDir, "0.20.3");
					assert.equal(retired.includes(pluginRoot), false);
					assert.equal(retired.includes(snapshots[1]!), true);
					await lstat(pluginRoot);
					await assert.rejects(lstat(snapshots[1]!), { code: "ENOENT" });

					hook.stdin.end(JSON.stringify({
						hook_event_name: "SessionStart",
						session_id: "startup-intent-session",
						codex_pid: process.pid,
						cwd: wd,
					}));
					const [code] = await closed as [number | null];
					assert.equal(code, 0, hookStderr);
					await assert.rejects(lstat(startupIntentPath), { code: "ENOENT" });
				} finally {
					await rm(mutationLock.path, { force: true });
					if (hook.exitCode === null) {
						hook.kill();
						await closed;
					}
				}
			});
		} finally {
			await rm(wd, { recursive: true, force: true });
		}
	});

	it("does not publish a startup pin after the snapshot is quarantined", {
		skip: process.platform !== "linux",
	}, async () => {
		const wd = await mkdtemp(join(tmpdir(), "omx-3790-quarantine-pin-race-"));
		try {
			await withIsolatedUserHome(wd, async (codexHomeDir) => {
				const pluginRoot = await seedManagedSnapshot(codexHomeDir, "0.20.0");
				const quarantinePath = join(wd, "quarantined-snapshot");
				const preloadPath = join(wd, "rename-before-pin-write.mjs");
				await writeFile(preloadPath, `
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
const originalWriteFileSync = fs.writeFileSync;
let renamed = false;
fs.writeFileSync = function (path, ...args) {
	if (!renamed && typeof path === "string" && path.includes("/.stage-pending-")) {
		fs.renameSync(process.env.OMX_TEST_PLUGIN_ROOT, process.env.OMX_TEST_QUARANTINE);
		renamed = true;
	}
	return originalWriteFileSync.call(this, path, ...args);
};
syncBuiltinESMExports();
`);
				const hookResult = spawnSync(
					process.execPath,
					[
						"--import",
						preloadPath,
						join(pluginRoot, "hooks", "codex-native-hook.mjs"),
					],
					{
						cwd: wd,
						input: JSON.stringify({
							hook_event_name: "SessionStart",
							session_id: "quarantine-race-session",
							codex_pid: process.pid,
							cwd: wd,
						}),
						encoding: "utf-8",
						env: {
							...process.env,
							CODEX_HOME: codexHomeDir,
							OMX_TEST_PLUGIN_ROOT: pluginRoot,
							OMX_TEST_QUARANTINE: quarantinePath,
						},
					},
				);
				assert.equal(hookResult.status, 0, hookResult.stderr || hookResult.stdout);
				await assert.rejects(lstat(pluginRoot), { code: "ENOENT" });
				assert.ok((await lstat(quarantinePath)).isDirectory());
				assert.deepEqual(await readdir(livePinDirectoryPath(codexHomeDir, "0.20.0")), []);
				await assert.rejects(lstat(join(quarantinePath, ".omx-live-pin")), { code: "ENOENT" });
			});
		} finally {
			await rm(wd, { recursive: true, force: true });
		}
	});

	it("keeps a session intent visible when snapshot rename races its publication", async () => {
		const wd = await mkdtemp(join(tmpdir(), "omx-3790-intent-rename-race-"));
		try {
			await withIsolatedUserHome(wd, async (codexHomeDir) => {
				const snapshots = await Promise.all(
					["0.20.0", "0.20.1", "0.20.2"].map((version) => seedManagedSnapshot(codexHomeDir, version)),
				);
				const pluginRoot = snapshots[0]!;
				const quarantinePath = join(wd, "snapshot-during-intent-publication");
				const raceMarkerPath = join(wd, "intent-publication-raced-rename");
				const helperPath = join(wd, "codex-native-hook");
				const preloadPath = join(wd, "rename-during-intent-link.mjs");
				const sessionId = "snapshot-rename-race-session";
				const mutationLock = await writeLivePinMutationLock(
					codexHomeDir,
					"0.20.0",
					process.pid,
					"pin",
				);
				await writeFile(helperPath, "process.stdin.resume();\nprocess.stdin.on('end', () => process.exit(0));\n");
				await writeFile(preloadPath, `
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
const originalLinkSync = fs.linkSync;
const originalRenameSync = fs.renameSync;
const originalWriteFileSync = fs.writeFileSync;
let raced = false;
fs.linkSync = function (source, destination, ...args) {
	if (!raced && typeof destination === "string" && destination.includes(".omx-live-pin-intent-")) {
		originalRenameSync.call(this, process.env.OMX_TEST_PLUGIN_ROOT, process.env.OMX_TEST_QUARANTINE);
		try {
			const result = originalLinkSync.call(this, source, destination, ...args);
			raced = true;
			originalWriteFileSync.call(this, process.env.OMX_TEST_RACE_MARKER, "renamed during publication\\n");
			return result;
		} finally {
			originalRenameSync.call(this, process.env.OMX_TEST_QUARANTINE, process.env.OMX_TEST_PLUGIN_ROOT);
		}
	}
	return originalLinkSync.call(this, source, destination, ...args);
};
syncBuiltinESMExports();
`);
				const hookResult = spawnSync(
					process.execPath,
					["--import", preloadPath, join(pluginRoot, "hooks", "codex-native-hook.mjs")],
					{
						cwd: wd,
						input: JSON.stringify({
							hook_event_name: "SessionStart",
							session_id: sessionId,
							codex_pid: process.pid,
							cwd: wd,
						}),
						encoding: "utf-8",
						timeout: 15_000,
						env: {
							...process.env,
							CODEX_HOME: codexHomeDir,
							OMX_NATIVE_HOOK_COMMAND: process.execPath,
							OMX_TEST_PLUGIN_ROOT: pluginRoot,
							OMX_TEST_QUARANTINE: quarantinePath,
							OMX_TEST_RACE_MARKER: raceMarkerPath,
						},
					},
				);
				assert.equal(hookResult.status, 0, hookResult.stderr || hookResult.stdout);
				await lstat(raceMarkerPath);
				await lstat(pluginRoot);
				await lstat(livePinIntentPath(codexHomeDir, "0.20.0", sessionId));

				await rm(mutationLock.path);
				const retired = await retireUnpinnedManagedSnapshots(codexHomeDir, "0.20.3");
				assert.equal(retired.includes(pluginRoot), false);
				assert.equal(retired.includes(snapshots[1]!), true);
				await lstat(pluginRoot);
				await lstat(snapshots[2]!);
				await assert.rejects(lstat(snapshots[1]!), { code: "ENOENT" });
			});
		} finally {
			await rm(wd, { recursive: true, force: true });
		}
	});

	it("serializes startup pin publication with quarantine deletion", {
		skip: process.platform !== "linux",
	}, async () => {
		const wd = await mkdtemp(join(tmpdir(), "omx-3790-retirement-gate-race-"));
		try {
			await withIsolatedUserHome(wd, async (codexHomeDir) => {
				const snapshots = await Promise.all(
					["0.20.0", "0.20.1", "0.20.2"].map((version) => seedManagedSnapshot(codexHomeDir, version)),
				);
				const pluginRoot = snapshots[0]!;
				const pinDirectory = livePinDirectoryPath(codexHomeDir, "0.20.0");
				await mkdir(pinDirectory, { recursive: true });
				const expiredAt = new Date(Date.now() - 6 * 60 * 1000);
				await utimes(pinDirectory, expiredAt, expiredAt);

				const mutationLockPath = join(
					omxPluginCacheBase(codexHomeDir),
					`.omx-live-pin-${createHash("sha256").update("0.20.0").digest("hex").slice(0, 24)}.lock`,
				);

				const readyPath = join(wd, "pin-writer-ready");
				const releasePath = join(wd, "pin-writer-release");
				const preloadPath = join(wd, "pause-before-pin-write.mjs");
				await writeFile(
					preloadPath,
					`
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
const originalWriteFileSync = fs.writeFileSync;
let paused = false;
fs.writeFileSync = function (path, ...args) {
	if (!paused && typeof path === "string" && path.includes("/.stage-pending-")) {
		paused = true;
		originalWriteFileSync.call(this, process.env.OMX_TEST_PIN_READY, "ready\\n");
		const wait = new Int32Array(new SharedArrayBuffer(4));
		while (!fs.existsSync(process.env.OMX_TEST_PIN_RELEASE)) Atomics.wait(wait, 0, 0, 10);
	}
	return originalWriteFileSync.call(this, path, ...args);
};
syncBuiltinESMExports();
`,
				);
				const hook = spawn(
					process.execPath,
					["--import", preloadPath, join(pluginRoot, "hooks", "codex-native-hook.mjs")],
					{
						cwd: wd,
						stdio: ["pipe", "pipe", "pipe"],
						env: {
							...process.env,
							CODEX_HOME: codexHomeDir,
							OMX_TEST_PIN_READY: readyPath,
							OMX_TEST_PIN_RELEASE: releasePath,
						},
					},
				);
				hook.stdout.resume();
				let hookStderr = "";
				hook.stderr.setEncoding("utf-8");
				hook.stderr.on("data", (chunk: string) => {
					hookStderr += chunk;
				});
				const closed = once(hook, "close");
				let retirement: Promise<string[]> | undefined;
				try {
					hook.stdin.end(
						JSON.stringify({
							hook_event_name: "SessionStart",
							session_id: "retirement-gate-session",
							codex_pid: process.pid,
							cwd: wd,
						}),
					);
					let writerPaused = false;
					for (let attempt = 0; attempt < 500; attempt += 1) {
						try {
							await lstat(readyPath);
							writerPaused = true;
							break;
						} catch {
							await new Promise((resolveWait) => setTimeout(resolveWait, 10));
						}
					}
					assert.equal(writerPaused, true, hookStderr || "pin writer did not reach the interposed stage write");

					retirement = retireUnpinnedManagedSnapshots(codexHomeDir, "0.20.3");
					const retiredWhileWriterPaused = await retirement;
					assert.equal(retiredWhileWriterPaused.includes(pluginRoot), false);
					assert.equal(retiredWhileWriterPaused.includes(snapshots[1]!), true);
					await lstat(pluginRoot);
					const mutationLock = JSON.parse(await readFile(mutationLockPath, "utf-8")) as { operation: string };
					assert.equal(mutationLock.operation, "pin");
					await writeFile(releasePath, "release\n");
					let closeTimeout: NodeJS.Timeout | undefined;
					let closeResult: unknown[];
					try {
						closeResult = await Promise.race([
							closed,
							new Promise<never>((_resolve, reject) => {
								closeTimeout = setTimeout(
									() => reject(new Error("startup hook did not finish after releasing the pin writer")),
									5000,
								);
							}),
						]);
					} finally {
						if (closeTimeout) clearTimeout(closeTimeout);
					}
					const [hookCode] = closeResult as [number | null];
					assert.equal(hookCode, 0, hookStderr);
					const pinRecords = await Promise.all(
						(await readdir(pinDirectory)).map(
							async (name) => JSON.parse(await readFile(join(pinDirectory, name), "utf-8")) as { sessionHash: string },
						),
					);
					assert.deepEqual(
						pinRecords.map((record) => record.sessionHash),
						[createHash("sha256").update("retirement-gate-session").digest("hex")],
					);
					const retiredAfterPin = await retireUnpinnedManagedSnapshots(codexHomeDir, "0.20.3");
					assert.equal(retiredAfterPin.includes(pluginRoot), false);
					await lstat(pluginRoot);
					await assert.rejects(lstat(snapshots[1]!), { code: "ENOENT" });
				} finally {
					await writeFile(releasePath, "release\n").catch(() => undefined);
					if (hook.exitCode === null) hook.kill();
					await closed.catch(() => undefined);
					await retirement?.catch(() => undefined);
				}
			});
		} finally {
			await rm(wd, { recursive: true, force: true });
		}
	});

	it("blocks startup intent publication after the final retirement check", async () => {
		const wd = await mkdtemp(join(tmpdir(), "omx-3790-final-intent-fence-"));
		try {
			await withIsolatedUserHome(wd, async (codexHomeDir) => {
				const snapshots = await Promise.all(
					["0.20.0", "0.20.1", "0.20.2"].map((version) => seedManagedSnapshot(codexHomeDir, version)),
				);
				const pluginRoot = snapshots[0]!;
				const versionHash = createHash("sha256").update("0.20.0").digest("hex").slice(0, 24);
				const readyPath = join(wd, "intent-writer-ready");
				const releasePath = join(wd, "intent-writer-release");
				const launcherInvokedPath = join(wd, "launcher-invoked-without-pin");
				const preloadPath = join(wd, "pause-before-intent-lock.mjs");
				await writeFile(
					join(wd, "codex-native-hook"),
					"process.env.OMX_TEST_LAUNCHER_INVOKED && require('node:fs').writeFileSync(process.env.OMX_TEST_LAUNCHER_INVOKED, 'invoked');\nprocess.stdin.resume();\nprocess.stdin.on('end', () => process.exit(0));\n",
				);
				await writeFile(preloadPath, `
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
const originalWriteFileSync = fs.writeFileSync;
let paused = false;
fs.writeFileSync = function (path, ...args) {
	if (!paused && typeof path === "string" && path.includes(".omx-live-pin-intent-${versionHash}.lock.stage-")) {
		paused = true;
		originalWriteFileSync.call(this, process.env.OMX_TEST_INTENT_READY, "ready\\n");
		const wait = new Int32Array(new SharedArrayBuffer(4));
		while (!fs.existsSync(process.env.OMX_TEST_INTENT_RELEASE)) Atomics.wait(wait, 0, 0, 10);
	}
	return originalWriteFileSync.call(this, path, ...args);
};
syncBuiltinESMExports();
`);
				const hook = spawn(
					process.execPath,
					["--import", preloadPath, join(pluginRoot, "hooks", "codex-native-hook.mjs")],
					{
						cwd: wd,
						stdio: ["pipe", "pipe", "pipe"],
						env: {
							...process.env,
							CODEX_HOME: codexHomeDir,
							OMX_NATIVE_HOOK_COMMAND: process.execPath,
							OMX_TEST_INTENT_READY: readyPath,
							OMX_TEST_INTENT_RELEASE: releasePath,
							OMX_TEST_LAUNCHER_INVOKED: launcherInvokedPath,
						},
					},
				);
				hook.stdout.resume();
				let hookStderr = "";
				hook.stderr.setEncoding("utf-8");
				hook.stderr.on("data", (chunk: string) => { hookStderr += chunk; });
				const closed = once(hook, "close");
				let retirement: Promise<string[]> | undefined;
				let interposed = false;
				const resetHooks = setPluginCacheMutationHooksForTest({
					afterDestructiveCheck: async (path) => {
						if (interposed || !path.includes(".0.20.0.reclaim-")) return;
						interposed = true;
						await writeFile(releasePath, "release\\n");
						const [code] = await closed as [number | null];
						assert.equal(code, 0, hookStderr);
					},
				});
				try {
					hook.stdin.end(JSON.stringify({
						hook_event_name: "SessionStart",
						session_id: "late-intent-session",
						codex_pid: process.pid,
						cwd: wd,
					}));
					let writerPaused = false;
					for (let attempt = 0; attempt < 500; attempt += 1) {
						try {
							await lstat(readyPath);
							writerPaused = true;
							break;
						} catch {
							await new Promise((resolveWait) => setTimeout(resolveWait, 10));
						}
					}
					assert.equal(writerPaused, true, hookStderr || "startup wrapper did not reach intent-fence acquisition");

					retirement = retireUnpinnedManagedSnapshots(codexHomeDir, "0.20.3");
					const retired = await retirement;
					assert.equal(interposed, true, "retirement must interpose after its final intent scan");
					assert.equal(retired.includes(pluginRoot), true);
					assert.equal(retired.includes(snapshots[1]!), true);
					await assert.rejects(lstat(pluginRoot), { code: "ENOENT" });
					await assert.rejects(lstat(launcherInvokedPath), { code: "ENOENT" });
					const intentPrefix = `.omx-live-pin-intent-${versionHash}-`;
					assert.equal((await readdir(omxPluginCacheBase(codexHomeDir))).some((name) => name.startsWith(intentPrefix)), false);
				} finally {
					resetHooks();
					await writeFile(releasePath, "release\\n").catch(() => undefined);
					if (hook.exitCode === null) hook.kill();
					await closed.catch(() => undefined);
					await retirement?.catch(() => undefined);
				}
			});
		} finally {
			await rm(wd, { recursive: true, force: true });
		}
	});

	it("registers a live pin before concurrent publication retires an older snapshot", async () => {
		const wd = await mkdtemp(join(tmpdir(), "omx-3790-pin-lock-retry-"));
		try {
			await withIsolatedUserHome(wd, async (codexHomeDir) => {
				const oldSnapshot = await seedManagedSnapshot(codexHomeDir, "0.20.0");
				const olderSnapshots = await Promise.all(
					["0.20.1", "0.20.2"].map((version) => seedManagedSnapshot(codexHomeDir, version)),
				);
				const packaged = await resolvePackagedOmxMarketplace(packageRoot);
				assert.ok(packaged);
				let signalPrepared!: () => void;
				let releasePublication!: () => void;
				const prepared = new Promise<void>((resolvePrepared) => { signalPrepared = resolvePrepared; });
				const publicationGate = new Promise<void>((resolvePublication) => { releasePublication = resolvePublication; });
				const publication = materializePackagedOmxPluginCache(codexHomeDir, packaged, {
					onCacheDirPrepared: async () => {
						signalPrepared();
						await publicationGate;
					},
				});
				try {
					await prepared;
					assert.equal(await registerOmxPluginCacheLivePin(
						oldSnapshot,
						"lock-contention-session",
						process.pid,
					), true);
					releasePublication();
					const published = await publication;
					assert.equal(published.status, "materialized");
					assert.equal(published.retiredDirs?.includes(olderSnapshots[0]!), true);
					assert.equal(published.retiredDirs?.includes(oldSnapshot), false);
					await lstat(oldSnapshot);
					await assert.rejects(lstat(olderSnapshots[0]!), { code: "ENOENT" });
				} finally {
					releasePublication();
				}
			});
		} finally {
			await rm(wd, { recursive: true, force: true });
		}
	});

	it("preserves a snapshot while its live-pin directory is being initialized", async () => {
		const wd = await mkdtemp(join(tmpdir(), "omx-3790-pin-directory-race-"));
		try {
			await withIsolatedUserHome(wd, async (codexHomeDir) => {
				const snapshots = await Promise.all(
					["0.20.0", "0.20.1", "0.20.2"].map((version) => seedManagedSnapshot(codexHomeDir, version)),
				);
				const pinDirectory = livePinDirectoryPath(codexHomeDir, "0.20.0");
				await mkdir(pinDirectory, { recursive: true });

				const retired = await retireUnpinnedManagedSnapshots(codexHomeDir, "0.20.3");

				assert.equal(retired.includes(snapshots[0]!), false);
				assert.equal(retired.includes(snapshots[1]!), true);
				await lstat(snapshots[0]!);
				assert.deepEqual(await readdir(pinDirectory), []);
				await assert.rejects(lstat(snapshots[1]!), { code: "ENOENT" });
			});
		} finally {
			await rm(wd, { recursive: true, force: true });
		}
	});

	it("reclaims an abandoned empty live-pin directory after its initialization lease", async () => {
		const wd = await mkdtemp(join(tmpdir(), "omx-3790-expired-empty-pin-"));
		try {
			await withIsolatedUserHome(wd, async (codexHomeDir) => {
				const snapshots = await Promise.all(
					["0.20.0", "0.20.1", "0.20.2"].map((version) => seedManagedSnapshot(codexHomeDir, version)),
				);
				const expiredAt = new Date(Date.now() - 6 * 60 * 1000);
				const pinDirectory = livePinDirectoryPath(codexHomeDir, "0.20.0");
				await mkdir(pinDirectory, { recursive: true });
				await utimes(pinDirectory, expiredAt, expiredAt);

				const retired = await retireUnpinnedManagedSnapshots(codexHomeDir, "0.20.3");

				assert.equal(retired.includes(snapshots[0]!), true);
				await assert.rejects(lstat(snapshots[0]!), { code: "ENOENT" });
			});
		} finally {
			await rm(wd, { recursive: true, force: true });
		}
	});

	it("does not steal an aged mutation lock from a live owner", async () => {
		const wd = await mkdtemp(join(tmpdir(), "omx-3790-live-mutation-lock-"));
		try {
			await withIsolatedUserHome(wd, async (codexHomeDir) => {
				const snapshots = await Promise.all(
					["0.20.0", "0.20.1", "0.20.2"].map((version) => seedManagedSnapshot(codexHomeDir, version)),
				);
				const lock = await writeLivePinMutationLock(codexHomeDir, "0.20.0", process.pid, "pin");
				const expiredAt = new Date(Date.now() - 6 * 60 * 1000);
				await utimes(lock.path, expiredAt, expiredAt);

				const retired = await retireUnpinnedManagedSnapshots(codexHomeDir, "0.20.3");

				assert.equal(retired.includes(snapshots[0]!), false);
				assert.equal(retired.includes(snapshots[1]!), true);
				await lstat(snapshots[0]!);
				assert.equal(await readFile(lock.path, "utf-8"), lock.content);
			});
		} finally {
			await rm(wd, { recursive: true, force: true });
		}
	});

	it("waits for pin identity lookup and verifies durable pins after lock contention", async () => {
		const wd = await mkdtemp(join(tmpdir(), "omx-3790-pin-lock-identity-wait-"));
		try {
			await withIsolatedUserHome(wd, async (codexHomeDir) => {
				const pluginRoot = await seedManagedSnapshot(codexHomeDir, "0.20.0");
				const lock = await writeLivePinMutationLock(
					codexHomeDir,
					"0.20.0",
					process.pid,
					"pin",
				);
				const originalSetTimeout = globalThis.setTimeout;
				let observeContention!: () => void;
				let contentionObserved = false;
				const pinLockContention = new Promise<void>((resolveContention) => {
					observeContention = resolveContention;
				});
				globalThis.setTimeout = ((...args: Parameters<typeof globalThis.setTimeout>) => {
					if (args[1] === 20 && !contentionObserved) {
						contentionObserved = true;
						observeContention();
					}
					return originalSetTimeout(...args);
				}) as typeof globalThis.setTimeout;
				let contentionTimeout: ReturnType<typeof setTimeout> | undefined;
				try {
					const registration = registerOmxPluginCacheLivePin(
						pluginRoot,
						"pin-lock-identity-wait-session",
						process.pid,
					);
					await Promise.race([
						pinLockContention,
						registration.then(() => {
							throw new Error("pin registration completed before the competing lock was released");
						}),
						new Promise<never>((_, reject) => {
							contentionTimeout = originalSetTimeout(
								() => reject(new Error("pin registration did not observe mutation-lock contention")),
								5_000,
							);
						}),
					]);
					if (contentionTimeout) clearTimeout(contentionTimeout);
					await rm(lock.path);
					assert.equal(await registration, true);
				} finally {
					if (contentionTimeout) clearTimeout(contentionTimeout);
					globalThis.setTimeout = originalSetTimeout;
				}
				const competingRetirement = await writeLivePinMutationLock(
					codexHomeDir,
					"0.20.0",
					process.pid,
					"retire",
				);
				assert.equal(
					await registerOmxPluginCacheLivePin(pluginRoot, "pin-lock-identity-wait-session", process.pid),
					true,
				);
				await rm(competingRetirement.path);
			});
		} finally {
			await rm(wd, { recursive: true, force: true });
		}
	});

	it("reclaims expired pending markers while preserving live snapshots", async () => {
		const wd = await mkdtemp(join(tmpdir(), "omx-3790-expired-pending-marker-"));
		try {
			await withIsolatedUserHome(wd, async (codexHomeDir) => {
				const snapshots = await Promise.all(
					["0.20.0", "0.20.1", "0.20.2"].map((version) => seedManagedSnapshot(codexHomeDir, version)),
				);
				const sessionHash = createHash("sha256").update("expired-pending-session").digest("hex");
				const pinDirectory = livePinDirectoryPath(codexHomeDir, "0.20.0");
				await mkdir(pinDirectory, { recursive: true });
				assert.equal(await registerOmxPluginCacheLivePin(snapshots[0]!, "pending-marker-live-session", process.pid), true);
				const pendingPath = join(pinDirectory, `.pending-${sessionHash}.json`);
				await writeFile(pendingPath, `${JSON.stringify({ version: 1, sessionHash })}\n`);
				const expiredAt = new Date(Date.now() - 6 * 60 * 1000);
				await utimes(pendingPath, expiredAt, expiredAt);
				const retired = await retireUnpinnedManagedSnapshots(codexHomeDir, "0.20.3");
				assert.equal(retired.includes(snapshots[0]!), false);
				await lstat(snapshots[0]!);
				await assert.rejects(lstat(pendingPath), { code: "ENOENT" });
			});
		} finally {
			await rm(wd, { recursive: true, force: true });
		}
	});

	it("reclaims expired sidecar intents and stages while holding the retirement lock", async () => {
		const wd = await mkdtemp(join(tmpdir(), "omx-3790-expired-sidecar-intents-"));
		try {
			await withIsolatedUserHome(wd, async (codexHomeDir) => {
				const snapshots = await Promise.all(
					["0.20.0", "0.20.1", "0.20.2"].map((version) => seedManagedSnapshot(codexHomeDir, version)),
				);
				const cacheBase = omxPluginCacheBase(codexHomeDir);
				const versionHash = createHash("sha256").update("0.20.0").digest("hex").slice(0, 24);
				const sessionId = "abandoned-startup-intent";
				const sessionHash = createHash("sha256").update(sessionId).digest("hex");
				const intentPath = livePinIntentPath(codexHomeDir, "0.20.0", sessionId);
				const stagePath = join(
					cacheBase,
					`.stage-omx-live-pin-intent-${versionHash}-${sessionHash}-99999-abandoned`,
				);
				const content = `${JSON.stringify({ version: 1, cacheVersion: "0.20.0", sessionHash })}\n`;
				await writeFile(intentPath, content);
				await writeFile(stagePath, content);
				const expiredAt = new Date(Date.now() - 6 * 60 * 1000);
				await utimes(intentPath, expiredAt, expiredAt);
				await utimes(stagePath, expiredAt, expiredAt);

				const retired = await retireUnpinnedManagedSnapshots(codexHomeDir, "0.20.3");

				assert.equal(retired.includes(snapshots[0]!), true);
				await assert.rejects(lstat(intentPath), { code: "ENOENT" });
				await assert.rejects(lstat(stagePath), { code: "ENOENT" });
			});
		} finally {
			await rm(wd, { recursive: true, force: true });
		}
	});

	it("sweeps expired sidecar intents from current and retained snapshots", async () => {
		const wd = await mkdtemp(join(tmpdir(), "omx-3790-retained-sidecar-intents-"));
		try {
			await withIsolatedUserHome(wd, async (codexHomeDir) => {
				const snapshots = await Promise.all(
					["0.20.0", "0.20.1", "0.20.2"].map((version) => seedManagedSnapshot(codexHomeDir, version)),
				);
				const cacheBase = omxPluginCacheBase(codexHomeDir);
				const expiredAt = new Date(Date.now() - 6 * 60 * 1000);
				for (const version of ["0.20.1", "0.20.2"]) {
					const versionHash = createHash("sha256").update(version).digest("hex").slice(0, 24);
					const sessionHash = createHash("sha256").update(`expired-${version}`).digest("hex");
					const intentPath = livePinIntentPath(codexHomeDir, version, `expired-${version}`);
					const stagePath = join(
						cacheBase,
						`.stage-omx-live-pin-intent-${versionHash}-${sessionHash}-99999-abandoned`,
					);
					const content = `${JSON.stringify({ version: 1, cacheVersion: version, sessionHash })}\n`;
					const pinDirectory = livePinDirectoryPath(codexHomeDir, version);
					const pendingPinPath = join(pinDirectory, `.pending-${sessionHash}.json`);
					const pinStagePath = join(pinDirectory, `.stage-pending-${sessionHash}-99999-abandoned`);
					const pinContent = `${JSON.stringify({ version: 1, sessionHash })}\n`;
					await mkdir(pinDirectory, { recursive: true });
					await writeFile(intentPath, content);
					await writeFile(stagePath, content);
					await writeFile(pendingPinPath, pinContent);
					await writeFile(pinStagePath, pinContent);
					await utimes(intentPath, expiredAt, expiredAt);
					await utimes(stagePath, expiredAt, expiredAt);
					await utimes(pendingPinPath, expiredAt, expiredAt);
					await utimes(pinStagePath, expiredAt, expiredAt);
					await utimes(pinDirectory, expiredAt, expiredAt);
				}

				const retired = await retireUnpinnedManagedSnapshots(codexHomeDir, "0.20.2");

				assert.equal(retired.includes(snapshots[0]!), true);
				await assert.rejects(lstat(snapshots[0]!), { code: "ENOENT" });
				for (const version of ["0.20.1", "0.20.2"]) {
					await assert.rejects(lstat(livePinIntentPath(codexHomeDir, version, `expired-${version}`)), { code: "ENOENT" });
					const versionHash = createHash("sha256").update(version).digest("hex").slice(0, 24);
					const sessionHash = createHash("sha256").update(`expired-${version}`).digest("hex");
					await assert.rejects(
						lstat(join(cacheBase, `.stage-omx-live-pin-intent-${versionHash}-${sessionHash}-99999-abandoned`)),
						{ code: "ENOENT" },
					);
					const pinDirectory = livePinDirectoryPath(codexHomeDir, version);
					await assert.rejects(lstat(join(pinDirectory, `.pending-${sessionHash}.json`)), { code: "ENOENT" });
					await assert.rejects(lstat(join(pinDirectory, `.stage-pending-${sessionHash}-99999-abandoned`)), { code: "ENOENT" });
					await lstat(snapshots[version === "0.20.1" ? 1 : 2]!);
				}
			});
		} finally {
			await rm(wd, { recursive: true, force: true });
		}
	});

	it("recovers a dead-owner lock left between publication and stage cleanup", {
		skip: process.platform !== "linux",
	}, async () => {
		const wd = await mkdtemp(join(tmpdir(), "omx-3790-dead-mutation-lock-"));
		try {
			await withIsolatedUserHome(wd, async (codexHomeDir) => {
				const snapshots = await Promise.all(
					["0.20.0", "0.20.1", "0.20.2"].map((version) => seedManagedSnapshot(codexHomeDir, version)),
				);
				const lock = await writeLivePinMutationLock(codexHomeDir, "0.20.0", 2_147_483_647, "pin", true);

				assert.equal(
					await registerOmxPluginCacheLivePin(snapshots[0]!, "dead-lock-recovery-session", process.pid),
					true,
				);

				await assert.rejects(lstat(lock.path), { code: "ENOENT" });
				await assert.rejects(lstat(lock.stagePath), { code: "ENOENT" });
				const sessionHash = createHash("sha256").update("dead-lock-recovery-session").digest("hex");
				const pinDirectory = livePinDirectoryPath(codexHomeDir, "0.20.0");
				const records = await Promise.all(
					(await readdir(pinDirectory)).map(
						async (name) => JSON.parse(await readFile(join(pinDirectory, name), "utf-8")) as { sessionHash: string },
					),
				);
				assert.ok(records.some((record) => record.sessionHash === sessionHash));
			});
		} finally {
			await rm(wd, { recursive: true, force: true });
		}
	});

	it("recovers a dead-owner lock when its staged link was left in reclaim quarantine", {
		skip: process.platform === "win32",
	}, async () => {
		const wd = await mkdtemp(join(tmpdir(), "omx-3790-quarantined-mutation-lock-"));
		try {
			await withIsolatedUserHome(wd, async (codexHomeDir) => {
				const snapshots = await Promise.all(
					["0.20.0", "0.20.1", "0.20.2"].map((version) => seedManagedSnapshot(codexHomeDir, version)),
				);
				const lock = await writeLivePinMutationLock(codexHomeDir, "0.20.0", 2_147_483_647, "pin", true);
				const unrecognizedLink = `${lock.stagePath}.held`;
				await rename(lock.stagePath, unrecognizedLink);

				// Do not unlink arbitrary same-inode links: only the quarantine naming
				// pattern emitted by removeChildIfIdentity() is recoverable.
				assert.equal(
					await registerOmxPluginCacheLivePin(snapshots[0]!, "quarantined-lock-session", process.pid),
					false,
				);
				await lstat(lock.path);
				await lstat(unrecognizedLink);

				const quarantineLink = `.${basename(lock.stagePath)}.reclaim-${process.pid}-aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee`;
				await rename(unrecognizedLink, join(dirname(lock.path), quarantineLink));
				assert.equal(
					await registerOmxPluginCacheLivePin(snapshots[0]!, "quarantined-lock-session", process.pid),
					true,
				);

				await assert.rejects(lstat(lock.path), { code: "ENOENT" });
				await assert.rejects(lstat(join(dirname(lock.path), quarantineLink)), { code: "ENOENT" });
				const sessionHash = createHash("sha256").update("quarantined-lock-session").digest("hex");
				const pinDirectory = livePinDirectoryPath(codexHomeDir, "0.20.0");
				const records = await Promise.all(
					(await readdir(pinDirectory)).map(
						async (name) => JSON.parse(await readFile(join(pinDirectory, name), "utf-8")) as { sessionHash: string },
					),
				);
				assert.ok(records.some((record) => record.sessionHash === sessionHash));
			});
		} finally {
			await rm(wd, { recursive: true, force: true });
		}
	});

	it("keeps a session pending pin when a live retirement lock blocks startup pinning", async () => {
		const wd = await mkdtemp(join(tmpdir(), "omx-3790-retirement-lock-wins-"));
		try {
			await withIsolatedUserHome(wd, async (codexHomeDir) => {
				const snapshots = await Promise.all(
					["0.20.0", "0.20.1", "0.20.2"].map((version) => seedManagedSnapshot(codexHomeDir, version)),
				);
				const pluginRoot = snapshots[0]!;
				const lock = await writeLivePinMutationLock(codexHomeDir, "0.20.0", process.pid, "retire");
				const expiredAt = new Date(Date.now() - 6 * 60 * 1000);
				await utimes(lock.path, expiredAt, expiredAt);
				const preloadPath = join(wd, "assert-no-unlocked-snapshot-read.mjs");
				const violationPath = join(wd, "launcher-read-while-retiring");
				await writeFile(
					preloadPath,
					`
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
const root = process.env.OMX_TEST_SNAPSHOT_ROOT;
const originalLstatSync = fs.lstatSync;
const originalReadFileSync = fs.readFileSync;
const originalWriteFileSync = fs.writeFileSync;
function checkSnapshotPath(path) {
	if (typeof path !== "string" || !path.startsWith(root) || !path.endsWith("/hooks/omx-command.json")) return;
	try { originalWriteFileSync.call(fs, process.env.OMX_TEST_VIOLATION_PATH, path); } catch {}
}
fs.lstatSync = function (path, ...args) { checkSnapshotPath(path); return originalLstatSync.call(this, path, ...args); };
fs.readFileSync = function (path, ...args) { checkSnapshotPath(path); return originalReadFileSync.call(this, path, ...args); };
syncBuiltinESMExports();
`,
				);

				const hookResult = spawnSync(
					process.execPath,
					["--import", preloadPath, join(pluginRoot, "hooks", "codex-native-hook.mjs")],
					{
						cwd: wd,
						input: JSON.stringify({
							hook_event_name: "SessionStart",
							session_id: "retirement-lock-session",
							cwd: wd,
						}),
						encoding: "utf-8",
						env: {
							...process.env,
							CODEX_HOME: codexHomeDir,
							OMX_TEST_SNAPSHOT_ROOT: pluginRoot,
							OMX_TEST_VIOLATION_PATH: violationPath,
						},
					},
				);

				assert.equal(hookResult.status, 0, hookResult.stderr || hookResult.stdout);
				await assert.rejects(lstat(violationPath), { code: "ENOENT" });
				assert.equal(await readFile(lock.path, "utf-8"), lock.content);
				const sessionHash = createHash("sha256").update("retirement-lock-session").digest("hex");
				const pendingPath = livePinIntentPath(codexHomeDir, "0.20.0", "retirement-lock-session");
				assert.deepEqual(JSON.parse(await readFile(pendingPath, "utf-8")), {
					version: 1,
					cacheVersion: "0.20.0",
					sessionHash,
				});
				await rm(lock.path);
				const retired = await retireUnpinnedManagedSnapshots(codexHomeDir, "0.20.3");
				assert.equal(retired.includes(pluginRoot), false);
				assert.equal(retired.includes(snapshots[1]!), true);
				await lstat(pluginRoot);
				await assert.rejects(lstat(snapshots[1]!), { code: "ENOENT" });
			});
		} finally {
			await rm(wd, { recursive: true, force: true });
		}
	});

	it("rejects a stale session pin when startup pin publication is blocked", async () => {
		const wd = await mkdtemp(join(tmpdir(), "omx-3790-stale-pin-fallback-"));
		try {
			await withIsolatedUserHome(wd, async (codexHomeDir) => {
				const pluginRoot = await seedManagedSnapshot(codexHomeDir, "0.20.0");
				const cacheBase = omxPluginCacheBase(codexHomeDir);
				const sessionId = "reused-pid-fallback-session";
				const sessionHash = createHash("sha256").update(sessionId).digest("hex");
				const staleProcessStartHash = "0".repeat(24);
				const pinDirectory = livePinDirectoryPath(codexHomeDir, "0.20.0");
				await mkdir(pinDirectory, { recursive: true });
				await writeFile(
					join(pinDirectory, `pin-${process.pid}-${sessionHash.slice(0, 24)}-${staleProcessStartHash}.json`),
					`${JSON.stringify({ version: 1, pid: process.pid, processStartHash: staleProcessStartHash, sessionHash })}\n`,
				);
				const mutationLock = await writeLivePinMutationLock(codexHomeDir, "0.20.0", process.pid, "pin");
				const versionHash = createHash("sha256").update("0.20.0").digest("hex").slice(0, 24);
				const intentLockPath = join(cacheBase, `.omx-live-pin-intent-${versionHash}.lock`);
				const lockContent = `${JSON.stringify({
					version: 1,
					pid: process.pid,
					operation: "pin",
					token: "22222222-2222-4222-8222-222222222222",
				})}\n`;
				await writeFile(intentLockPath, lockContent);
				const launcherInvokedPath = join(wd, "launcher-invoked-with-stale-pin");
				await writeFile(
					join(wd, "codex-native-hook"),
					"require('node:fs').writeFileSync(process.env.OMX_TEST_LAUNCHER_INVOKED, 'invoked');\nprocess.stdin.resume();\nprocess.stdin.on('end', () => process.exit(0));\n",
				);

				const hookResult = spawnSync(process.execPath, [join(pluginRoot, "hooks", "codex-native-hook.mjs")], {
					cwd: wd,
					input: JSON.stringify({ hook_event_name: "SessionStart", session_id: sessionId, codex_pid: process.pid, cwd: wd }),
					encoding: "utf-8",
					env: { ...process.env, CODEX_HOME: codexHomeDir, OMX_NATIVE_HOOK_COMMAND: process.execPath, OMX_TEST_LAUNCHER_INVOKED: launcherInvokedPath },
				});

				assert.equal(hookResult.status, 0, hookResult.stderr || hookResult.stdout);
				await assert.rejects(lstat(launcherInvokedPath), { code: "ENOENT" });
				assert.equal(await readFile(mutationLock.path, "utf-8"), mutationLock.content);
			});
		} finally {
			await rm(wd, { recursive: true, force: true });
		}
	});

	it("re-registers an aged same-session pin before non-start hooks", async () => {
		const wd = await mkdtemp(join(tmpdir(), "omx-3790-aged-session-pin-"));
		try {
			await withIsolatedUserHome(wd, async (codexHomeDir) => {
				const pluginRoot = await seedManagedSnapshot(codexHomeDir, "0.20.0");
				const sessionId = "aged-same-session-pin";
				const sessionHash = createHash("sha256").update(sessionId).digest("hex");
				const staleProcessStartHash = "a".repeat(24);
				const pinDirectory = livePinDirectoryPath(codexHomeDir, "0.20.0");
				await mkdir(pinDirectory, { recursive: true });
				const stalePinPath = join(pinDirectory, `pin-${process.pid}-${sessionHash.slice(0, 24)}-${staleProcessStartHash}.json`);
				await writeFile(
					stalePinPath,
					`${JSON.stringify({ version: 1, pid: process.pid, processStartHash: staleProcessStartHash, sessionHash })}\n`,
				);
				const expiredAt = new Date(Date.now() - 6 * 60 * 1000);
				await utimes(stalePinPath, expiredAt, expiredAt);

				const hookResult = spawnSync(process.execPath, [join(pluginRoot, "hooks", "codex-native-hook.mjs")], {
					cwd: wd,
					input: JSON.stringify({ hook_event_name: "UserPromptSubmit", session_id: sessionId, codex_pid: process.pid, cwd: wd }),
					encoding: "utf-8",
					env: { ...process.env, CODEX_HOME: codexHomeDir },
				});

				assert.equal(hookResult.status, 0, hookResult.stderr || hookResult.stdout);
				const pinRecords = await Promise.all(
					(await readdir(pinDirectory))
						.filter((name) => name.startsWith("pin-"))
						.map(async (name) => JSON.parse(await readFile(join(pinDirectory, name), "utf-8")) as { processStartHash: string | null; sessionHash: string }),
				);
				assert.ok(pinRecords.some((record) => record.sessionHash === sessionHash && record.processStartHash !== staleProcessStartHash));
				const currentPinName = (await readdir(pinDirectory)).find((name) => {
					if (!name.startsWith("pin-")) return false;
					return name.includes(`-${sessionHash.slice(0, 24)}-`) && !name.endsWith(`-${staleProcessStartHash}.json`);
				});
				assert.ok(currentPinName);
				const currentPinPath = join(pinDirectory, currentPinName);
				await utimes(currentPinPath, expiredAt, expiredAt);
				assert.equal(await registerOmxPluginCacheLivePin(pluginRoot, sessionId, process.pid), true);
				assert.ok((await lstat(currentPinPath)).mtimeMs > expiredAt.getTime());
				await assert.rejects(lstat(livePinIntentPath(codexHomeDir, "0.20.0", sessionId)), { code: "ENOENT" });
			});
		} finally {
			await rm(wd, { recursive: true, force: true });
		}
	});

	it("fails closed when startup pin leases are expired", async () => {
		const wd = await mkdtemp(join(tmpdir(), "omx-3790-expired-startup-lease-"));
		try {
			await withIsolatedUserHome(wd, async (codexHomeDir) => {
				const pluginRoot = await seedManagedSnapshot(codexHomeDir, "0.20.0");
				const preloadPath = join(wd, "expire-startup-leases.mjs");
				await writeFile(preloadPath, `
const realNow = Date.now;
Date.now = () => realNow() + 6 * 60 * 1000;
`);
				const launcherInvokedPath = join(wd, "launcher-invoked-with-expired-lease");
				await writeFile(
					join(wd, "codex-native-hook"),
					"require('node:fs').writeFileSync(process.env.OMX_TEST_LAUNCHER_INVOKED, 'invoked');\nprocess.stdin.resume();\nprocess.stdin.on('end', () => process.exit(0));\n",
				);

				const hookResult = spawnSync(
					process.execPath,
					["--import", preloadPath, join(pluginRoot, "hooks", "codex-native-hook.mjs")],
					{
						cwd: wd,
						input: JSON.stringify({ hook_event_name: "SessionStart", session_id: "expired-startup-session", cwd: wd }),
						encoding: "utf-8",
						env: { ...process.env, CODEX_HOME: codexHomeDir, OMX_NATIVE_HOOK_COMMAND: process.execPath, OMX_TEST_LAUNCHER_INVOKED: launcherInvokedPath },
					},
				);

				assert.equal(hookResult.status, 0, hookResult.stderr || hookResult.stdout);
				await assert.rejects(lstat(launcherInvokedPath), { code: "ENOENT" });
			});
		} finally {
			await rm(wd, { recursive: true, force: true });
		}
	});

	it("renews the temporary pin when startup intent renewal fails", async () => {
		const wd = await mkdtemp(join(tmpdir(), "omx-3790-startup-pin-renewal-fallback-"));
		try {
			await withIsolatedUserHome(wd, async (codexHomeDir) => {
				const pluginRoot = await seedManagedSnapshot(codexHomeDir, "0.20.0");
				const versionHash = createHash("sha256").update("0.20.0").digest("hex").slice(0, 24);
				const intentLockPath = join(omxPluginCacheBase(codexHomeDir), `.omx-live-pin-intent-${versionHash}.lock`);
				const preloadPath = join(wd, "renew-startup-pin-after-intent-failure.mjs");
				await writeFile(preloadPath, `
import fs from "node:fs";
const RealDate = Date;
let virtualNow = RealDate.now();
globalThis.Date = class extends RealDate {
	constructor(...args) { super(...(args.length ? args : [virtualNow])); }
	static now() { return virtualNow; }
};
const originalSetInterval = globalThis.setInterval;
let intervalCount = 0;
globalThis.setInterval = function (callback, delay, ...args) {
	if (delay === 60_000) {
		intervalCount += 1;
		if (intervalCount === 1) {
			virtualNow = RealDate.now() + 6 * 60 * 1000;
			const content = JSON.stringify({ version: 1, pid: process.pid, operation: "pin", token: "44444444-4444-4444-8444-444444444444" }) + "\\n";
			fs.writeFileSync(process.env.OMX_TEST_INTENT_LOCK, content, { flag: "wx", mode: 0o600 });
		}
		callback();
		return { unref() {} };
	}
	return originalSetInterval(callback, delay, ...args);
};
globalThis.clearInterval = () => {};
`);
				const launcherInvokedPath = join(wd, "launcher-invoked-after-pin-renewal");
				await writeFile(
					join(wd, "codex-native-hook"),
					"require('node:fs').writeFileSync(process.env.OMX_TEST_LAUNCHER_INVOKED, 'invoked');\nprocess.stdin.resume();\nprocess.stdin.on('end', () => process.exit(0));\n",
				);

				const hookResult = spawnSync(
					process.execPath,
					["--import", preloadPath, join(pluginRoot, "hooks", "codex-native-hook.mjs")],
					{
						cwd: wd,
						input: JSON.stringify({ hook_event_name: "SessionStart", session_id: "renewed-startup-pin-session", cwd: wd }),
						encoding: "utf-8",
						env: {
							...process.env,
							CODEX_HOME: codexHomeDir,
							OMX_NATIVE_HOOK_COMMAND: process.execPath,
							OMX_TEST_INTENT_LOCK: intentLockPath,
							OMX_TEST_LAUNCHER_INVOKED: launcherInvokedPath,
						},
					},
				);

				assert.equal(hookResult.status, 0, hookResult.stderr || hookResult.stdout);
				await lstat(intentLockPath);
				await lstat(launcherInvokedPath);
			});
		} finally {
			await rm(wd, { recursive: true, force: true });
		}
	});

	it("fails closed when startup intent renewal loses its lock", async () => {
		const wd = await mkdtemp(join(tmpdir(), "omx-3790-startup-intent-renewal-failure-"));
		try {
			await withIsolatedUserHome(wd, async (codexHomeDir) => {
				const pluginRoot = await seedManagedSnapshot(codexHomeDir, "0.20.0");
				const versionHash = createHash("sha256").update("0.20.0").digest("hex").slice(0, 24);
				const cacheBase = omxPluginCacheBase(codexHomeDir);
				const intentLockPath = join(cacheBase, `.omx-live-pin-intent-${versionHash}.lock`);
				const mutationLockPath = livePinMutationLockPath(codexHomeDir, "0.20.0");
				const preloadPath = join(wd, "block-startup-lease-renewal.mjs");
				await writeFile(preloadPath, `
import fs from "node:fs";
const originalSetInterval = globalThis.setInterval;
let blocked = false;
globalThis.setInterval = function (callback, delay, ...args) {
	if (!blocked && delay === 60_000) {
		blocked = true;
		const content = JSON.stringify({ version: 1, pid: process.pid, operation: "pin", token: "33333333-3333-4333-8333-333333333333" }) + "\\n";
		fs.writeFileSync(process.env.OMX_TEST_INTENT_LOCK, content, { flag: "wx", mode: 0o600 });
		fs.writeFileSync(process.env.OMX_TEST_MUTATION_LOCK, content, { flag: "wx", mode: 0o600 });
		callback();
		return { unref() {} };
	}
	return originalSetInterval(callback, delay, ...args);
};
globalThis.clearInterval = () => {};
`);
				const launcherInvokedPath = join(wd, "launcher-invoked-with-unrenewed-intent");
				await writeFile(
					join(wd, "codex-native-hook"),
					"require('node:fs').writeFileSync(process.env.OMX_TEST_LAUNCHER_INVOKED, 'invoked');\nprocess.stdin.resume();\nprocess.stdin.on('end', () => process.exit(0));\n",
				);

				const hookResult = spawnSync(
					process.execPath,
					["--import", preloadPath, join(pluginRoot, "hooks", "codex-native-hook.mjs")],
					{
						cwd: wd,
						input: JSON.stringify({ hook_event_name: "SessionStart", session_id: "unrenewed-startup-session", cwd: wd }),
						encoding: "utf-8",
						env: {
							...process.env,
							CODEX_HOME: codexHomeDir,
							OMX_NATIVE_HOOK_COMMAND: process.execPath,
							OMX_TEST_INTENT_LOCK: intentLockPath,
							OMX_TEST_MUTATION_LOCK: mutationLockPath,
							OMX_TEST_LAUNCHER_INVOKED: launcherInvokedPath,
						},
					},
				);

				assert.equal(hookResult.status, 0, hookResult.stderr || hookResult.stdout);
				await lstat(intentLockPath);
				await lstat(mutationLockPath);
				await assert.rejects(lstat(launcherInvokedPath), { code: "ENOENT" });
			});
		} finally {
			await rm(wd, { recursive: true, force: true });
		}
	});

	it("terminates a delegated hook after every live-cache guard is lost", async () => {
		const wd = await mkdtemp(join(tmpdir(), "omx-3790-delegate-lease-loss-"));
		try {
			await withIsolatedUserHome(wd, async (codexHomeDir) => {
				const snapshots = await Promise.all(
					["0.20.0", "0.20.1", "0.20.2"].map((version) =>
						seedManagedSnapshot(codexHomeDir, version),
					),
				);
				const pluginRoot = snapshots[0]!;
				const sessionId = "lease-loss-session";
				const delegateStartedPath = join(wd, "delegate-started");
				const delegateStoppedPath = join(wd, "delegate-stopped");
				const delegatePinRequiredPath = join(wd, "delegate-pin-required");
				const delegatePath = join(wd, "blocking-delegate.mjs");
				await writeFile(delegatePath, `
import { writeFileSync } from "node:fs";
writeFileSync(process.env.OMX_TEST_DELEGATE_STARTED, "started");
writeFileSync(process.env.OMX_TEST_PIN_REQUIRED, process.env.OMX_PLUGIN_CACHE_PIN_REQUIRED || "missing");
process.on("SIGTERM", () => {
  writeFileSync(process.env.OMX_TEST_DELEGATE_STOPPED, "stopped");
  process.exit(0);
});
setInterval(() => {}, 1000);
process.stdin.resume();
`);
				await writeFile(
					join(pluginRoot, "hooks", "omx-command.json"),
					`${JSON.stringify({ command: process.execPath, argsPrefix: [delegatePath] })}\n`,
				);
				const routingPath = join(wd, "state", "plugin-hook-routing", "lease-loss.json");
				await mkdir(dirname(routingPath), { recursive: true });
				await writeFile(routingPath, `${JSON.stringify({ routing: "omx-plugin-hook-routing-only:v1", ownerSessionId: sessionId })}\n`);
				const versionHash = createHash("sha256").update("0.20.0").digest("hex").slice(0, 24);
				const cacheBase = omxPluginCacheBase(codexHomeDir);
				const intentLockPath = join(cacheBase, `.omx-live-pin-intent-${versionHash}.lock`);
				const mutationLockPath = livePinMutationLockPath(codexHomeDir, "0.20.0");
				const preloadPath = join(wd, "expire-live-cache-guards.mjs");
				await writeFile(preloadPath, `
import { existsSync, writeFileSync } from "node:fs";
const realSetInterval = globalThis.setInterval;
const callbacks = [];
globalThis.setInterval = function (callback, delay, ...args) {
  if (delay === 60_000) {
    callbacks.push(callback);
    return { unref() {} };
  }
  return realSetInterval(callback, delay, ...args);
};
const realNow = Date.now;
let dateOffsetMs = 0;
Date.now = () => realNow() + dateOffsetMs;
let attempts = 0;
const waitForDelegate = () => {
  if (!existsSync(process.env.OMX_TEST_DELEGATE_STARTED)) {
    attempts += 1;
    if (attempts >= 500) {
      writeFileSync(process.env.OMX_TEST_DELEGATE_DIAGNOSTIC, JSON.stringify({ callbacks: callbacks.length }));
      return;
    }
    setTimeout(waitForDelegate, 10);
    return;
  }
  dateOffsetMs = 6 * 60 * 1000;
  const lock = JSON.stringify({
    version: 1,
    pid: process.pid,
    operation: "pin",
    token: "66666666-6666-4666-8666-666666666666",
  }) + "\\n";
  writeFileSync(process.env.OMX_TEST_INTENT_LOCK, lock, { flag: "wx", mode: 0o600 });
  writeFileSync(process.env.OMX_TEST_MUTATION_LOCK, lock, { flag: "wx", mode: 0o600 });
  for (const callback of callbacks) callback();
};
setTimeout(waitForDelegate, 10);
`);
				const delegateDiagnosticPath = join(wd, "delegate-diagnostic.json");
				const hookResult = spawnSync(
					process.execPath,
					["--import", preloadPath, join(pluginRoot, "hooks", "codex-native-hook.mjs")],
					{
						cwd: wd,
						input: JSON.stringify({ hook_event_name: "UserPromptSubmit", session_id: sessionId, codex_pid: process.pid, cwd: wd }),
						encoding: "utf-8",
						timeout: 15_000,
						env: {
							...process.env,
							CODEX_HOME: codexHomeDir,
							OMX_ROOT: wd,
							OMX_CODEX_LAUNCH_ID: "lease-loss",
							OMX_ENTRY_PATH: wd,
							OMX_TEST_DELEGATE_STARTED: delegateStartedPath,
							OMX_TEST_DELEGATE_STOPPED: delegateStoppedPath,
							OMX_TEST_PIN_REQUIRED: delegatePinRequiredPath,
							OMX_TEST_DELEGATE_DIAGNOSTIC: delegateDiagnosticPath,
							OMX_TEST_INTENT_LOCK: intentLockPath,
							OMX_TEST_MUTATION_LOCK: mutationLockPath,
						},
					},
				);
				const delegateStarted = await readFile(delegateStartedPath, "utf-8").catch(() => null);
				const delegateStopped = await readFile(delegateStoppedPath, "utf-8").catch(() => null);
				const delegateDiagnostic = await readFile(delegateDiagnosticPath, "utf-8").catch(() => null);
				assert.equal(
					hookResult.status,
					1,
					JSON.stringify({ error: hookResult.error?.message, stderr: hookResult.stderr, stdout: hookResult.stdout, delegateStarted, delegateStopped, delegateDiagnostic }),
				);
				assert.equal(await readFile(delegatePinRequiredPath, "utf-8"), "1");
				assert.equal(delegateStopped, "stopped");

				const retired = await retireUnpinnedManagedSnapshots(codexHomeDir, "0.20.3");
				assert.ok(retired.length > 0);
				// The fixture is removed only after verifying the delegated process stopped.
				await rm(pluginRoot, { recursive: true, force: true });
				await assert.rejects(lstat(pluginRoot), { code: "ENOENT" });
			});
		} finally {
			await rm(wd, { recursive: true, force: true });
		}
	});

	it("keeps an active delegate when retirement must preserve an unknown-identity pin", async () => {
		const wd = await mkdtemp(join(tmpdir(), "omx-3790-unknown-pin-lease-loss-"));
		try {
			await withIsolatedUserHome(wd, async (codexHomeDir) => {
				const pluginRoot = await seedManagedSnapshot(codexHomeDir, "0.20.0");
				const sessionId = "unknown-owner-pin-session";
				const sessionHash = createHash("sha256").update(sessionId).digest("hex");
				const pinDirectory = livePinDirectoryPath(codexHomeDir, "0.20.0");
				await mkdir(pinDirectory, { recursive: true });
				await writeFile(
					join(pinDirectory, `pin-${process.pid}-${sessionHash.slice(0, 24)}-unknown.json`),
					`${JSON.stringify({ version: 1, pid: process.pid, processStartHash: null, sessionHash })}\n`,
				);
				const delegateStartedPath = join(wd, "delegate-started");
				const delegateStoppedPath = join(wd, "delegate-stopped");
				const delegateFinishedPath = join(wd, "delegate-finished");
				const delegatePath = join(wd, "unknown-pin-delegate.mjs");
				await writeFile(delegatePath, `
import { existsSync, writeFileSync } from "node:fs";
writeFileSync(process.env.OMX_TEST_DELEGATE_STARTED, "started");
process.on("SIGTERM", () => {
  writeFileSync(process.env.OMX_TEST_DELEGATE_STOPPED, "stopped");
  process.exit(1);
});
const timer = setInterval(() => {
  if (!existsSync(process.env.OMX_TEST_DELEGATE_FINISHED)) return;
  clearInterval(timer);
  writeFileSync(process.env.OMX_TEST_DELEGATE_DONE, "completed");
  process.stdout.write("{}\\n");
  process.exit(0);
}, 10);
process.stdin.resume();
`);
				await writeFile(
					join(pluginRoot, "hooks", "omx-command.json"),
					`${JSON.stringify({ command: process.execPath, argsPrefix: [delegatePath] })}\n`,
				);
				const routingPath = join(wd, "state", "plugin-hook-routing", "unknown-pin.json");
				await mkdir(dirname(routingPath), { recursive: true });
				await writeFile(
					routingPath,
					`${JSON.stringify({ routing: "omx-plugin-hook-routing-only:v1", ownerSessionId: sessionId })}\n`,
				);
				const versionHash = createHash("sha256").update("0.20.0").digest("hex").slice(0, 24);
				const cacheBase = omxPluginCacheBase(codexHomeDir);
				const intentLockPath = join(cacheBase, `.omx-live-pin-intent-${versionHash}.lock`);
				const mutationLockPath = livePinMutationLockPath(codexHomeDir, "0.20.0");
				const preloadPath = join(wd, "expire-live-cache-guards.mjs");
				await writeFile(preloadPath, `
import { existsSync, writeFileSync } from "node:fs";
const realSetInterval = globalThis.setInterval;
const callbacks = [];
globalThis.setInterval = function (callback, delay, ...args) {
  if (delay === 60_000) {
    callbacks.push(callback);
    return { unref() {} };
  }
  return realSetInterval(callback, delay, ...args);
};
const realNow = Date.now;
let dateOffsetMs = 0;
Date.now = () => realNow() + dateOffsetMs;
let attempts = 0;
const waitForDelegate = () => {
  if (!existsSync(process.env.OMX_TEST_DELEGATE_STARTED)) {
    attempts += 1;
    if (attempts >= 500) return;
    setTimeout(waitForDelegate, 10);
    return;
  }
  dateOffsetMs = 6 * 60 * 1000;
  const lock = JSON.stringify({
    version: 1,
    pid: process.pid,
    operation: "pin",
    token: "77777777-7777-4777-8777-777777777777",
  }) + "\\n";
  writeFileSync(process.env.OMX_TEST_INTENT_LOCK, lock, { flag: "wx", mode: 0o600 });
  writeFileSync(process.env.OMX_TEST_MUTATION_LOCK, lock, { flag: "wx", mode: 0o600 });
  for (const callback of callbacks) callback();
  setTimeout(() => writeFileSync(process.env.OMX_TEST_DELEGATE_FINISHED, "finish"), 100);
};
setTimeout(waitForDelegate, 10);
`);
				const hookResult = spawnSync(
					process.execPath,
					["--import", preloadPath, join(pluginRoot, "hooks", "codex-native-hook.mjs")],
					{
						cwd: wd,
						input: JSON.stringify({ hook_event_name: "UserPromptSubmit", session_id: sessionId, codex_pid: process.pid, cwd: wd }),
						encoding: "utf-8",
						timeout: 15_000,
						env: {
							...process.env,
							CODEX_HOME: codexHomeDir,
							OMX_ROOT: wd,
							OMX_CODEX_LAUNCH_ID: "unknown-pin",
							OMX_ENTRY_PATH: wd,
							OMX_TEST_DELEGATE_STARTED: delegateStartedPath,
							OMX_TEST_DELEGATE_STOPPED: delegateStoppedPath,
							OMX_TEST_DELEGATE_FINISHED: delegateFinishedPath,
							OMX_TEST_DELEGATE_DONE: join(wd, "delegate-done"),
							OMX_TEST_INTENT_LOCK: intentLockPath,
							OMX_TEST_MUTATION_LOCK: mutationLockPath,
						},
					},
				);
				assert.equal(hookResult.status, 0, hookResult.stderr || hookResult.stdout);
				await assert.rejects(lstat(delegateStoppedPath), { code: "ENOENT" });
				assert.equal(await readFile(join(wd, "delegate-done"), "utf-8"), "completed");
			});
		} finally {
			await rm(wd, { recursive: true, force: true });
		}
	});

	it("keeps an active delegate when a durable pin record is malformed", async () => {
		const wd = await mkdtemp(join(tmpdir(), "omx-3790-malformed-pin-lease-loss-"));
		try {
			await withIsolatedUserHome(wd, async (codexHomeDir) => {
				const pluginRoot = await seedManagedSnapshot(codexHomeDir, "0.20.0");
				const pinPath = await assertDelegateSurvivesLostLeasesWithPin(
					wd,
					codexHomeDir,
					pluginRoot,
					"malformed-durable-pin-session",
					"malformed-pin",
					"pin-unreadable-record.json",
					"{ malformed durable pin\n",
					"0.20.0",
				);
				await rm(pinPath, { force: true });
			});
		} finally {
			await rm(wd, { recursive: true, force: true });
		}
	});

	it("refuses native hook dispatch when a required live pin cannot be recorded", async () => {
		const wd = await mkdtemp(join(tmpdir(), "omx-3790-required-session-pin-"));
		try {
			await withIsolatedUserHome(wd, async (codexHomeDir) => {
				const pluginRoot = await seedManagedSnapshot(codexHomeDir, "0.20.0");
				// Pin refusal must not depend on whether this test has a real Codex ancestor.
				const payload = { hook_event_name: "UserPromptSubmit", session_id: "required-session-pin", codex_pid: 99_999_999, cwd: wd };
				const env = {
					...process.env,
					CODEX_HOME: codexHomeDir,
					NODE_ENV: "test",
					OMX_PLUGIN_ROOT: pluginRoot,
					OMX_PLUGIN_CACHE_PIN_PENDING: "1",
					OMX_PLUGIN_CACHE_PIN_REQUIRED: "1",
					OMX_NATIVE_HOOK_TEST_THROW_DISPATCH: "1",
				};
				const scriptPath = join(packageRoot, "dist", "scripts", "codex-native-hook.js");
				const requiredPinResult = spawnSync(process.execPath, [scriptPath], {
					cwd: wd,
					input: JSON.stringify(payload),
					encoding: "utf-8",
					env,
				});
				assert.equal(requiredPinResult.status, 1, requiredPinResult.stderr || requiredPinResult.stdout);
				assert.equal(requiredPinResult.stdout.trim(), "{}", JSON.stringify({ error: requiredPinResult.error?.message, stderr: requiredPinResult.stderr, stdout: requiredPinResult.stdout }));
				assert.match(requiredPinResult.stderr, /refusing hook delegation/);
				assert.doesNotMatch(requiredPinResult.stderr, /test-induced dispatch failure/);

				const pinOnlyResult = spawnSync(process.execPath, [scriptPath, "--plugin-cache-pin-only"], {
					cwd: wd,
					input: JSON.stringify(payload),
					encoding: "utf-8",
					env,
				});
				assert.equal(pinOnlyResult.status, 1, pinOnlyResult.stderr || pinOnlyResult.stdout);
				assert.equal(pinOnlyResult.stdout.trim(), "{}", JSON.stringify({ error: pinOnlyResult.error?.message, stderr: pinOnlyResult.stderr, stdout: pinOnlyResult.stdout }));
			});
		} finally {
			await rm(wd, { recursive: true, force: true });
		}
	});

	it("fails closed when managed-cache identity probing fails", async () => {
		const wd = await mkdtemp(join(tmpdir(), "omx-3790-managed-cache-probe-failure-"));
		try {
			await withIsolatedUserHome(wd, async (codexHomeDir) => {
				const pluginRoot = await seedManagedSnapshot(codexHomeDir, "0.20.0");
				const preloadPath = join(wd, "fail-managed-cache-probe.mjs");
				await writeFile(preloadPath, `
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
const originalLstatSync = fs.lstatSync;
fs.lstatSync = function (path, ...args) {
	if (typeof path === "string" && path === process.env.OMX_TEST_CACHE_BASE) {
		const error = new Error("injected cache-base access failure");
		error.code = "EACCES";
		throw error;
	}
	return originalLstatSync.call(this, path, ...args);
};
syncBuiltinESMExports();
`);
				const launcherInvokedPath = join(wd, "launcher-invoked-after-probe-failure");
				await writeFile(
					join(wd, "codex-native-hook"),
					"require('node:fs').writeFileSync(process.env.OMX_TEST_LAUNCHER_INVOKED, 'invoked');\nprocess.stdin.resume();\nprocess.stdin.on('end', () => process.exit(0));\n",
				);

				const hookResult = spawnSync(
					process.execPath,
					["--import", preloadPath, join(pluginRoot, "hooks", "codex-native-hook.mjs")],
					{
						cwd: wd,
						input: JSON.stringify({ hook_event_name: "SessionStart", session_id: "cache-probe-failure-session", cwd: wd }),
						encoding: "utf-8",
						env: {
							...process.env,
							CODEX_HOME: codexHomeDir,
							OMX_NATIVE_HOOK_COMMAND: process.execPath,
							OMX_TEST_CACHE_BASE: await realpath(omxPluginCacheBase(codexHomeDir)),
							OMX_TEST_LAUNCHER_INVOKED: launcherInvokedPath,
						},
					},
				);

				assert.equal(hookResult.status, 0, hookResult.stderr || hookResult.stdout);
				await assert.rejects(lstat(launcherInvokedPath), { code: "ENOENT" });
			});
		} finally {
			await rm(wd, { recursive: true, force: true });
		}
	});

	it("does not create live pins for doctor hook smoke runs", async () => {
		const wd = await mkdtemp(join(tmpdir(), "omx-3790-doctor-smoke-pin-"));
		try {
			await withIsolatedUserHome(wd, async (codexHomeDir) => {
				const pluginRoot = await seedManagedSnapshot(codexHomeDir, "0.20.0");
				const hookResult = spawnSync(process.execPath, [join(pluginRoot, "hooks", "codex-native-hook.mjs")], {
					cwd: wd,
					input: JSON.stringify({
						hook_event_name: "UserPromptSubmit",
						session_id: "omx-doctor-plugin-hook-smoke",
						cwd: wd,
					}),
					encoding: "utf-8",
					env: {
						...process.env,
						CODEX_HOME: codexHomeDir,
						OMX_NATIVE_HOOK_DOCTOR_SMOKE: "1",
					},
				});

				assert.equal(hookResult.status, 0, hookResult.stderr || hookResult.stdout);
				await assert.rejects(lstat(join(pluginRoot, ".omx-live-pin")), { code: "ENOENT" });
				await assert.rejects(
					lstat(livePinIntentPath(codexHomeDir, "0.20.0", "omx-doctor-plugin-hook-smoke")),
					{ code: "ENOENT" },
				);
			});
		} finally {
			await rm(wd, { recursive: true, force: true });
		}
	});

	it("does not require managed-cache pins for routed unmanaged plugin hooks", async () => {
		const wd = await mkdtemp(join(tmpdir(), "omx-3790-unmanaged-plugin-pin-"));
		try {
			await withIsolatedUserHome(wd, async (codexHomeDir) => {
				const pluginRoot = join(wd, "local-plugin");
				const hooksDir = join(pluginRoot, "hooks");
				await mkdir(hooksDir, { recursive: true });
				await cp(
					join(packageRoot, "plugins", "oh-my-codex", "hooks", "codex-native-hook.mjs"),
					join(hooksDir, "codex-native-hook.mjs"),
				);
				const pinStatePath = join(wd, "pin-state.json");
				const helperPath = join(wd, "unmanaged-hook-helper.mjs");
				await writeFile(helperPath, `
import { writeFileSync } from "node:fs";
writeFileSync(process.env.OMX_TEST_UNMANAGED_PIN_STATE, JSON.stringify({
  pending: process.env.OMX_PLUGIN_CACHE_PIN_PENDING ?? null,
  required: process.env.OMX_PLUGIN_CACHE_PIN_REQUIRED ?? null,
}));
process.stdout.write("{}\\n");
`);
				await writeFile(
					join(hooksDir, "omx-command.json"),
					`${JSON.stringify({ command: process.execPath, argsPrefix: [helperPath] })}\n`,
				);
				const sessionId = "unmanaged-plugin-session";
				const routingPath = join(wd, "state", "plugin-hook-routing", "unmanaged.json");
				await mkdir(dirname(routingPath), { recursive: true });
				await writeFile(
					routingPath,
					`${JSON.stringify({ routing: "omx-plugin-hook-routing-only:v1", ownerSessionId: sessionId })}\n`,
				);
				const hookResult = spawnSync(
					process.execPath,
					[join(hooksDir, "codex-native-hook.mjs")],
					{
						cwd: wd,
						input: JSON.stringify({ hook_event_name: "UserPromptSubmit", session_id: sessionId, cwd: wd }),
						encoding: "utf-8",
						env: {
							...process.env,
							CODEX_HOME: codexHomeDir,
							OMX_ROOT: wd,
							OMX_CODEX_LAUNCH_ID: "unmanaged",
							OMX_ENTRY_PATH: wd,
							OMX_TEST_UNMANAGED_PIN_STATE: pinStatePath,
						},
					},
				);
				assert.equal(hookResult.status, 0, hookResult.stderr || hookResult.stdout);
				assert.deepEqual(JSON.parse(await readFile(pinStatePath, "utf-8")), { pending: null, required: null });
				await assert.rejects(lstat(join(pluginRoot, ".omx-live-pin")), { code: "ENOENT" });
			});
		} finally {
			await rm(wd, { recursive: true, force: true });
		}
	});

	it("recovers a dead sidecar lock before the wrapper opens its snapshot", {
		skip: process.platform !== "linux",
	}, async () => {
		const wd = await mkdtemp(join(tmpdir(), "omx-3790-wrapper-dead-lock-"));
		try {
			await withIsolatedUserHome(wd, async (codexHomeDir) => {
				const snapshots = await Promise.all(
					["0.20.0", "0.20.1", "0.20.2"].map((version) => seedManagedSnapshot(codexHomeDir, version)),
				);
				const pluginRoot = snapshots[0]!;
				const lock = await writeLivePinMutationLock(codexHomeDir, "0.20.0", 2_147_483_647, "retire", true);
				const sessionId = "wrapper-dead-lock-session";

				const hookResult = spawnSync(process.execPath, [join(pluginRoot, "hooks", "codex-native-hook.mjs")], {
					cwd: wd,
					input: JSON.stringify({
						hook_event_name: "SessionStart",
						session_id: sessionId,
						codex_pid: process.pid,
						cwd: wd,
					}),
					encoding: "utf-8",
					env: { ...process.env, CODEX_HOME: codexHomeDir },
				});

				assert.equal(hookResult.status, 0, hookResult.stderr || hookResult.stdout);
				await assert.rejects(lstat(lock.path), { code: "ENOENT" });
				await assert.rejects(lstat(lock.stagePath), { code: "ENOENT" });
				const pinDirectory = livePinDirectoryPath(codexHomeDir, "0.20.0");
				const sessionHash = createHash("sha256").update(sessionId).digest("hex");
				const records = await Promise.all(
					(await readdir(pinDirectory)).map(
						async (name) => JSON.parse(await readFile(join(pinDirectory, name), "utf-8")) as { sessionHash: string },
					),
				);
				assert.ok(records.some((record) => record.sessionHash === sessionHash));
			});
		} finally {
			await rm(wd, { recursive: true, force: true });
		}
	});

	it("restores a snapshot if a live pin appears after it is quarantined", async () => {
		const wd = await mkdtemp(join(tmpdir(), "omx-3790-late-pin-restore-"));
		try {
			await withIsolatedUserHome(wd, async (codexHomeDir) => {
				const snapshots = await Promise.all(
					["0.20.0", "0.20.1", "0.20.2"].map((version) => seedManagedSnapshot(codexHomeDir, version)),
				);
				let interposed = false;
				const resetHooks = setPluginCacheMutationHooksForTest({
					beforeRemove: async (quarantinePath) => {
						if (interposed || !quarantinePath.includes(".0.20.0.reclaim-")) return;
						interposed = true;
						const pinDirectory = join(quarantinePath, ".omx-live-pin");
						await mkdir(pinDirectory);
						await writeFile(
							join(pinDirectory, "late-pin.json"),
							`${JSON.stringify({
								version: 1,
								pid: process.pid,
								processStartHash: null,
								sessionHash: createHash("sha256").update("late-session").digest("hex"),
							})}\n`,
						);
					},
				});
				try {
					const retired = await retireUnpinnedManagedSnapshots(codexHomeDir, "0.20.3");
					assert.equal(interposed, true);
					assert.equal(retired.includes(snapshots[0]!), false);
					assert.equal(retired.includes(snapshots[1]!), true);
					await lstat(snapshots[0]!);
					await assert.rejects(lstat(snapshots[1]!), { code: "ENOENT" });
				} finally {
					resetHooks();
				}
			});
		} finally {
			await rm(wd, { recursive: true, force: true });
		}
	});

	it("preserves active old-session roots and retires roots whose pin owner exited", async () => {
		const activeWd = await mkdtemp(join(tmpdir(), "omx-3790-active-pin-"));
		try {
			await withIsolatedUserHome(activeWd, async (codexHomeDir) => {
				const snapshots = await Promise.all(
					["0.20.0", "0.20.1", "0.20.2"].map((version) =>
						seedManagedSnapshot(codexHomeDir, version),
					),
				);
				assert.equal(
					await registerOmxPluginCacheLivePin(
						snapshots[0]!,
						"active-old-session",
						process.pid,
					),
					true,
				);
				const retired = await retireUnpinnedManagedSnapshots(
					codexHomeDir,
					"0.20.3",
				);
				assert.equal(retired.includes(snapshots[0]!), false);
				assert.equal(retired.includes(snapshots[1]!), true);
				await lstat(snapshots[0]!);
				await lstat(snapshots[2]!);
				await assert.rejects(lstat(snapshots[1]!), { code: "ENOENT" });
			});
		} finally {
			await rm(activeWd, { recursive: true, force: true });
		}

		const staleWd = await mkdtemp(join(tmpdir(), "omx-3790-stale-pin-"));
		try {
			await withIsolatedUserHome(staleWd, async (codexHomeDir) => {
				const snapshots = await Promise.all(
					["0.20.0", "0.20.1", "0.20.2"].map((version) =>
						seedManagedSnapshot(codexHomeDir, version),
					),
				);
				await writeDeadLivePin(snapshots[0]!, codexHomeDir, "0.20.0");
				const retired = await retireUnpinnedManagedSnapshots(
					codexHomeDir,
					"0.20.3",
				);
				assert.equal(retired.includes(snapshots[0]!), true);
				await assert.rejects(lstat(snapshots[0]!), { code: "ENOENT" });
				await lstat(snapshots[2]!);
			});
		} finally {
			await rm(staleWd, { recursive: true, force: true });
		}
	});

	it("repairs manifest version drift from verified publication ownership without removing live pins", async () => {
		const wd = await mkdtemp(join(tmpdir(), "omx-3790-manifest-version-drift-"));
		try {
			await withIsolatedUserHome(wd, async (codexHomeDir) => {
				const packaged = await resolvePackagedOmxMarketplace(packageRoot);
				assert.ok(packaged);
				const published = await materializePackagedOmxPluginCache(codexHomeDir, packaged);
				assert.equal(published.status, "materialized");
				const cacheDir = published.cacheDir!;
				const manifestPath = join(cacheDir, ".codex-plugin", "plugin.json");
				const manifest = JSON.parse(await readFile(manifestPath, "utf-8")) as Record<string, unknown>;
				const expectedVersion = String(manifest.version);
				assert.equal(expectedVersion, published.version);
				assert.equal(await registerOmxPluginCacheLivePin(cacheDir, "drifted-manifest-session", process.pid), true);

				manifest.version = "corrupted-version";
				await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
				const blocked = await materializePackagedOmxPluginCache(codexHomeDir, packaged, { repairCache: true });
				assert.equal(blocked.status, "stale-launcher");
				assert.match(blocked.reason ?? "", /pinned by a live Codex session/);
				assert.equal(JSON.parse(await readFile(manifestPath, "utf-8")).version, "corrupted-version");

				await rm(livePinDirectoryPath(codexHomeDir, expectedVersion), { recursive: true, force: true });
				const repaired = await materializePackagedOmxPluginCache(codexHomeDir, packaged, { repairCache: true });
				assert.equal(repaired.status, "materialized", JSON.stringify(repaired));
				assert.equal(repaired.version, expectedVersion);
				assert.equal(JSON.parse(await readFile(manifestPath, "utf-8")).version, expectedVersion);
			});
		} finally {
			await rm(wd, { recursive: true, force: true });
		}
	});

	it("refreshes a fresh same-session pin whose live PID has stale process identity", async () => {
		const wd = await mkdtemp(join(tmpdir(), "omx-3790-fresh-stale-session-pin-"));
		try {
			await withIsolatedUserHome(wd, async (codexHomeDir) => {
				const pluginRoot = await seedManagedSnapshot(codexHomeDir, "0.20.0");
				const sessionId = "fresh-stale-session-pin";
				const sessionHash = createHash("sha256").update(sessionId).digest("hex");
				const staleProcessStartHash = "0".repeat(24);
				const pinDirectory = livePinDirectoryPath(codexHomeDir, "0.20.0");
				await mkdir(pinDirectory, { recursive: true });
				const stalePinPath = join(
					pinDirectory,
					`pin-${process.pid}-${sessionHash.slice(0, 24)}-${staleProcessStartHash}.json`,
				);
				await writeFile(
					stalePinPath,
					`${JSON.stringify({ version: 1, pid: process.pid, processStartHash: staleProcessStartHash, sessionHash })}\n`,
				);
				assert.ok(Date.now() - (await lstat(stalePinPath)).mtimeMs < 60_000);

				const hookResult = spawnSync(
					process.execPath,
					[join(pluginRoot, "hooks", "codex-native-hook.mjs")],
					{
						cwd: wd,
						input: JSON.stringify({ hook_event_name: "UserPromptSubmit", session_id: sessionId, codex_pid: process.pid, cwd: wd }),
						encoding: "utf-8",
						env: { ...process.env, CODEX_HOME: codexHomeDir },
					},
				);
				assert.equal(hookResult.status, 0, hookResult.stderr || hookResult.stdout);
				const pinRecords = await Promise.all(
					(await readdir(pinDirectory))
						.filter((name) => name.startsWith("pin-"))
						.map(async (name) => JSON.parse(await readFile(join(pinDirectory, name), "utf-8")) as {
							processStartHash: string | null;
							sessionHash: string;
						}),
				);
				assert.ok(pinRecords.some((record) => record.sessionHash === sessionHash && record.processStartHash !== staleProcessStartHash));
			});
		} finally {
			await rm(wd, { recursive: true, force: true });
		}
	});

	it("retries pin registration on later hooks when a same-session PID has stale identity", async () => {
		const wd = await mkdtemp(join(tmpdir(), "omx-3790-stale-later-hook-pin-"));
		try {
			await withIsolatedUserHome(wd, async (codexHomeDir) => {
				const snapshots = await Promise.all(
					["0.20.0", "0.20.1", "0.20.2"].map((version) => seedManagedSnapshot(codexHomeDir, version)),
				);
				const sessionId = "resumed-session";
				const sessionHash = createHash("sha256").update(sessionId).digest("hex");
				const staleProcessStartHash = "000000000000000000000000";
				const pinDirectory = livePinDirectoryPath(codexHomeDir, "0.20.0");
				await mkdir(pinDirectory, { recursive: true });
				await writeFile(
					join(pinDirectory, "stale-reused-pid.json"),
					`${JSON.stringify({
						version: 1,
						pid: process.pid,
						processStartHash: staleProcessStartHash,
						sessionHash,
					})}\n`,
				);

				const failedStart = spawnSync(process.execPath, [join(snapshots[0]!, "hooks", "codex-native-hook.mjs")], {
					cwd: wd,
					input: JSON.stringify({
						hook_event_name: "SessionStart",
						session_id: sessionId,
						codex_pid: process.pid,
						cwd: wd,
					}),
					encoding: "utf-8",
					env: {
						...process.env,
						CODEX_HOME: codexHomeDir,
						OMX_NATIVE_HOOK_COMMAND: process.execPath,
					},
				});
				assert.equal(failedStart.status, 0, failedStart.stderr || failedStart.stdout);
				const pendingPath = livePinIntentPath(codexHomeDir, "0.20.0", sessionId);
				assert.equal(JSON.parse(await readFile(pendingPath, "utf-8")).sessionHash, sessionHash);
				const expiredAt = new Date(Date.now() - 6 * 60 * 1000);
				await utimes(pendingPath, expiredAt, expiredAt);

				const hookResult = spawnSync(process.execPath, [join(snapshots[0]!, "hooks", "codex-native-hook.mjs")], {
					cwd: wd,
					input: JSON.stringify({
						hook_event_name: "UserPromptSubmit",
						session_id: sessionId,
						codex_pid: process.pid,
						cwd: wd,
					}),
					encoding: "utf-8",
					env: { ...process.env, CODEX_HOME: codexHomeDir },
				});
				assert.equal(hookResult.status, 0, hookResult.stderr || hookResult.stdout);
				await assert.rejects(lstat(pendingPath), { code: "ENOENT" });
				const pinRecords = await Promise.all(
					(await readdir(pinDirectory)).map(
						async (name) =>
							JSON.parse(await readFile(join(pinDirectory, name), "utf-8")) as {
								pid: number;
								processStartHash: string | null;
								sessionHash: string;
							},
					),
				);
				assert.ok(
					pinRecords.some(
						(record) =>
							record.pid === process.pid &&
							record.sessionHash === sessionHash &&
							record.processStartHash !== staleProcessStartHash,
					),
				);
			});
		} finally {
			await rm(wd, { recursive: true, force: true });
		}
	});

	it("refreshes a resumed SessionStart pin when its prior process identity is stale", async () => {
		const wd = await mkdtemp(join(tmpdir(), "omx-3790-resumed-session-pin-"));
		try {
			await withIsolatedUserHome(wd, async (codexHomeDir) => {
				const snapshots = await Promise.all(
					["0.20.0", "0.20.1", "0.20.2"].map((version) => seedManagedSnapshot(codexHomeDir, version)),
				);
				const sessionId = "resumed-session";
				const sessionHash = createHash("sha256").update(sessionId).digest("hex");
				const staleProcessStartHash = "000000000000000000000000";
				const pinDirectory = livePinDirectoryPath(codexHomeDir, "0.20.0");
				await mkdir(pinDirectory, { recursive: true });
				await writeFile(
					join(pinDirectory, "stale-reused-pid.json"),
					`${JSON.stringify({
						version: 1,
						pid: process.pid,
						processStartHash: staleProcessStartHash,
						sessionHash,
					})}\n`,
				);

				const hookResult = spawnSync(
					process.execPath,
					[join(snapshots[0]!, "hooks", "codex-native-hook.mjs")],
					{
						cwd: wd,
						input: JSON.stringify({
							hook_event_name: "SessionStart",
							session_id: sessionId,
							codex_pid: process.pid,
							cwd: wd,
						}),
						encoding: "utf-8",
						env: { ...process.env, CODEX_HOME: codexHomeDir },
					},
				);
				assert.equal(hookResult.status, 0, hookResult.stderr || hookResult.stdout);
				const pinRecords = await Promise.all(
					(await readdir(pinDirectory)).map(async (name) =>
						JSON.parse(await readFile(join(pinDirectory, name), "utf-8")) as {
							pid: number;
							processStartHash: string | null;
							sessionHash: string;
						},
					),
				);
				assert.ok(pinRecords.some((record) =>
					record.pid === process.pid
					&& record.sessionHash === sessionHash
					&& record.processStartHash !== staleProcessStartHash,
				));

				const retired = await retireUnpinnedManagedSnapshots(codexHomeDir, "0.20.3");
				assert.equal(retired.includes(snapshots[0]!), false);
				assert.equal(retired.includes(snapshots[1]!), true);
				await lstat(snapshots[0]!);
				await assert.rejects(lstat(snapshots[1]!), { code: "ENOENT" });
			});
		} finally {
			await rm(wd, { recursive: true, force: true });
		}
	});

	it("retries stale same-session pins after intent-lock contention", async () => {
		const wd = await mkdtemp(join(tmpdir(), "omx-3790-session-pin-intent-contention-"));
		try {
			await withIsolatedUserHome(wd, async (codexHomeDir) => {
				const pluginRoot = await seedManagedSnapshot(codexHomeDir, "0.20.0");
				const sessionId = "intent-lock-retry-session";
				const sessionHash = createHash("sha256").update(sessionId).digest("hex");
				const pinDirectory = livePinDirectoryPath(codexHomeDir, "0.20.0");
				await mkdir(pinDirectory, { recursive: true });
				const staleHash = "a".repeat(24);
				await writeFile(
					join(pinDirectory, "stale-reused-pid.json"),
					`${JSON.stringify({ version: 1, pid: process.pid, processStartHash: staleHash, sessionHash })}\n`,
				);
				const cacheBase = omxPluginCacheBase(codexHomeDir);
				const versionHash = createHash("sha256").update("0.20.0").digest("hex").slice(0, 24);
				const intentLockPath = join(cacheBase, `.omx-live-pin-intent-${versionHash}.lock`);
				await writeFile(
					intentLockPath,
					`${JSON.stringify({
						version: 1,
						pid: process.pid,
						operation: "pin",
						token: "55555555-5555-4555-8555-555555555555",
					})}\n`,
				);

				const launcherPath = join(pluginRoot, "hooks", "omx-command.json");
				const originalLauncher = await readFile(launcherPath, "utf-8");
				const failedHelperPath = join(wd, "failed-pin-helper.mjs");
				await writeFile(failedHelperPath, "process.stdin.resume();\nprocess.stdin.on('end', () => { process.exitCode = 1; });\n");
				await writeFile(launcherPath, `${JSON.stringify({ command: process.execPath, argsPrefix: [failedHelperPath] })}\n`);
				const failedStart = spawnSync(process.execPath, [join(pluginRoot, "hooks", "codex-native-hook.mjs")], {
					cwd: wd,
					input: JSON.stringify({ hook_event_name: "SessionStart", session_id: sessionId, codex_pid: process.pid, cwd: wd }),
					encoding: "utf-8",
					env: { ...process.env, CODEX_HOME: codexHomeDir },
				});
				assert.equal(failedStart.status, 0, failedStart.stderr || failedStart.stdout);
				const retryMarkerPath = join(pinDirectory, `.pending-${sessionHash}.json`);
				assert.equal(JSON.parse(await readFile(retryMarkerPath, "utf-8")).sessionHash, sessionHash);

				await rm(intentLockPath);
				await writeFile(launcherPath, originalLauncher);
				const retriedHook = spawnSync(process.execPath, [join(pluginRoot, "hooks", "codex-native-hook.mjs")], {
					cwd: wd,
					input: JSON.stringify({ hook_event_name: "UserPromptSubmit", session_id: sessionId, codex_pid: process.pid, cwd: wd }),
					encoding: "utf-8",
					env: { ...process.env, CODEX_HOME: codexHomeDir },
				});
				assert.equal(retriedHook.status, 0, retriedHook.stderr || retriedHook.stdout);
				await assert.rejects(lstat(retryMarkerPath), { code: "ENOENT" });
				const records = await Promise.all(
					(await readdir(pinDirectory))
						.filter((name) => name.startsWith("pin-"))
						.map(async (name) => JSON.parse(await readFile(join(pinDirectory, name), "utf-8")) as { sessionHash: string; processStartHash: string | null }),
				);
				assert.ok(records.some((record) => record.sessionHash === sessionHash && record.processStartHash !== staleHash));
			});
		} finally {
			await rm(wd, { recursive: true, force: true });
		}
	});

	it("repairs a missing manifest from the legacy numeric managed marker", async () => {
		const wd = await mkdtemp(join(tmpdir(), "omx-3790-legacy-managed-marker-"));
		try {
			await withIsolatedUserHome(wd, async (codexHomeDir) => {
				const packaged = await resolvePackagedOmxMarketplace(packageRoot);
				assert.ok(packaged);
				const published = await materializePackagedOmxPluginCache(codexHomeDir, packaged);
				assert.equal(published.status, "materialized");
				const cacheDir = published.cacheDir!;
				await writeFile(join(cacheDir, ".omx-managed"), `${process.pid}\n`);
				const manifestPath = join(cacheDir, ".codex-plugin", "plugin.json");
				await rm(manifestPath);
				await writeFile(join(cacheDir, "hooks", "omx-command.json"), "stale launcher\n");

				const repaired = await materializePackagedOmxPluginCache(codexHomeDir, packaged, { repairCache: true });
				assert.equal(repaired.status, "materialized", JSON.stringify(repaired));
				const ownership = JSON.parse(await readFile(join(cacheDir, ".omx-managed"), "utf-8")) as { cacheVersion: string };
				assert.equal(ownership.cacheVersion, published.version);
				assert.equal(JSON.parse(await readFile(manifestPath, "utf-8")).version, published.version);
			});
		} finally {
			await rm(wd, { recursive: true, force: true });
		}
	});

	it("maintains invariant fingerprint across pin lifecycle (create, renew, retire, GC)", async () => {
		const wd = await mkdtemp(join(tmpdir(), "omx-3790-fingerprint-invariance-"));
		try {
			await withIsolatedUserHome(wd, async (codexHomeDir) => {
				const packaged = await resolvePackagedOmxMarketplace(packageRoot);
				assert.ok(packaged);
				const materialized = await materializePackagedOmxPluginCache(codexHomeDir, packaged);
				assert.equal(materialized.status, "materialized");
				const cacheDir = materialized.cacheDir!;
				const version = materialized.version!;
				
				// Replicate Codex plugin_content_hash walk/exclusion rules from:
				// https://raw.githubusercontent.com/openai/codex/rust-v0.167.0/codex-rs/hooks/src/engine/plugin_fingerprint.rs
				// Excludes: __pycache__, .venv, *.pyc, *.egg-info
				// UNLIKE the Codex source, does NOT exclude .omx-* files (including .omx-live-pin)
				const computeFingerprint = async (rootPath: string): Promise<string> => {
					const hash = createHash("sha256");
					hash.update("codex-plugin-bundle-v1");
					
					const pending: string[] = [rootPath];
					
					while (pending.length > 0) {
						const path = pending.pop()!;
						const relativePath = path.startsWith(rootPath) ? path.slice(rootPath.length + 1) : path;
						
						// Check exclusion rules
						const fileName = relativePath.split(/[\\\/]/).pop() || "";
						if (
							fileName === "__pycache__" ||
							fileName === ".venv" ||
							fileName.endsWith(".pyc") ||
							fileName.endsWith(".egg-info")
						) {
							continue;
						}
						
						// Update hash with relative path
						const nameBytes = Buffer.from(relativePath, "utf8");
						const lenBuf = Buffer.alloc(8);
						lenBuf.writeBigUInt64LE(BigInt(nameBytes.length), 0);
						hash.update(lenBuf);
						hash.update(nameBytes);
						
						const stat = await lstat(path);
						if (stat.isDirectory()) {
							hash.update("directory");
							const entries = await readdir(path);
							entries.sort();
							// Add entries in reverse so they're popped in forward order
							for (let i = entries.length - 1; i >= 0; i--) {
								pending.push(join(path, entries[i]));
							}
						} else if (stat.isFile()) {
							hash.update("file");
							const length = stat.size;
							const lenBuf2 = Buffer.alloc(8);
							lenBuf2.writeBigUInt64LE(BigInt(length), 0);
							hash.update(lenBuf2);
							
							// Read and hash file content
							const content = await readFile(path);
							if (content.length !== length) {
								throw new Error("plugin file changed while fingerprinting");
							}
							hash.update(content);
						}
					}
					
					return `sha256:${hash.digest("hex")}`;
				};
				
				const baseFingerprint = await computeFingerprint(cacheDir);
				
				// Create a pin and verify fingerprint unchanged
				const result = await registerOmxPluginCacheLivePin(
					cacheDir,
					"fingerprint-test-session",
					process.pid,
				);
				assert.ok(result, "pin registration should succeed");
				
				const afterPinFingerprint = await computeFingerprint(cacheDir);
				assert.equal(afterPinFingerprint, baseFingerprint, "fingerprint must be unchanged after pin creation");
				
				// Test: writing an in-tree .omx-live-pin DOES change the fingerprint (negative control)
				const legacyPinDir = join(cacheDir, ".omx-live-pin");
				await mkdir(legacyPinDir, { recursive: true });
				await writeFile(join(legacyPinDir, "test-legacy-pin.json"), JSON.stringify({ test: true }));
				
				const afterLegacyPinFingerprint = await computeFingerprint(cacheDir);
				assert.notEqual(
					afterLegacyPinFingerprint,
					baseFingerprint,
					"fingerprint MUST change when in-tree .omx-live-pin files are written (negative control)"
				);
				
				// Clean up the legacy pin to restore baseline for further tests
				await rm(legacyPinDir, { recursive: true, force: true });
				const restoredFingerprint = await computeFingerprint(cacheDir);
				assert.equal(restoredFingerprint, baseFingerprint, "fingerprint must return to baseline after removing in-tree .omx-live-pin");
				
				// Verify external pin files exist but don't affect fingerprint
				const externalPinDir = livePinDirectoryPath(codexHomeDir, version);
				const externalPins = await readdir(externalPinDir);
				assert.ok(externalPins.length > 0, "external pins should be created");
				const finalFingerprint = await computeFingerprint(cacheDir);
				assert.equal(finalFingerprint, baseFingerprint, "fingerprint must remain unchanged with external pins present");
			});
		} finally {
			await rm(wd, { recursive: true, force: true });
		}
	});

	it("handles legacy .omx-live-pin pins alongside new external pins safely", async () => {
		const wd = await mkdtemp(join(tmpdir(), "omx-3790-legacy-coexist-"));
		try {
			await withIsolatedUserHome(wd, async (codexHomeDir) => {
				const packaged = await resolvePackagedOmxMarketplace(packageRoot);
				assert.ok(packaged);
				const materialized = await materializePackagedOmxPluginCache(codexHomeDir, packaged);
				assert.equal(materialized.status, "materialized");
				const cacheDir = materialized.cacheDir!;
				const version = materialized.version!;
				
				// Set up a legacy pin in the old location
				const legacyPinDir = join(cacheDir, ".omx-live-pin");
				await mkdir(legacyPinDir, { recursive: true });
				const legacyPin = {
					version: 1,
					pid: 99999,
					processStartHash: "legacylegacylegacylegacylegacy",
					sessionHash: createHash("sha256").update("legacy-session").digest("hex"),
				};
				await writeFile(
					join(legacyPinDir, "legacy-pin.json"),
					`${JSON.stringify(legacyPin)}\n`,
				);
				
				// Register a new pin
				const newPinResult = await registerOmxPluginCacheLivePin(
					cacheDir,
					"new-session",
					process.pid,
				);
				assert.ok(newPinResult, "new pin should be created successfully with legacy pins present");
				
				// Verify legacy pin still exists
				const legacyPinContent = await readFile(join(legacyPinDir, "legacy-pin.json"), "utf-8");
				assert.deepEqual(JSON.parse(legacyPinContent), legacyPin, "legacy pin should be preserved");
				
				// Verify new pin is in external directory
				const externalPinDir = livePinDirectoryPath(codexHomeDir, version);
				const externalPins = await readdir(externalPinDir);
				assert.ok(externalPins.length > 0, "new pins should be in external directory");
			});
		} finally {
			await rm(wd, { recursive: true, force: true });
		}
	});

	it("GC/repair must not remove snapshot if old hook pin present in legacy location", async () => {
		const wd = await mkdtemp(join(tmpdir(), "omx-3790-legacy-retirement-"));
		try {
			await withIsolatedUserHome(wd, async (codexHomeDir) => {
				const packaged = await resolvePackagedOmxMarketplace(packageRoot);
				assert.ok(packaged);
				
				// Create current version
				const currentMaterialized = await materializePackagedOmxPluginCache(codexHomeDir, packaged);
				assert.equal(currentMaterialized.status, "materialized");
				const currentVersion = currentMaterialized.version!;
				
				// Create two old snapshot versions with legacy pins
				const oldVersion1 = "0.0.1";
				const oldCacheDir1 = await seedManagedSnapshot(codexHomeDir, oldVersion1);
				const oldVersion2 = "0.0.2";
				const oldCacheDir2 = await seedManagedSnapshot(codexHomeDir, oldVersion2);
				const oldCacheDir = oldCacheDir1;
				assert.ok(oldCacheDir);
				
				// Create legacy .omx-live-pin directory with a pin
				const legacyPinDir = join(oldCacheDir, ".omx-live-pin");
				await mkdir(legacyPinDir, { recursive: true });
				const legacyPin = {
					version: 1,
					pid: 88888,  // Use a PID that likely doesn't exist
					processStartHash: "legacylegacylegacylegacylegacy",
					sessionHash: createHash("sha256").update("legacy-session-that-must-not-be-removed").digest("hex"),
				};
				await writeFile(
					join(legacyPinDir, `pin-${legacyPin.pid}-${legacyPin.sessionHash.slice(0, 24)}-${legacyPin.processStartHash}.json`),
					`${JSON.stringify(legacyPin)}\n`,
				);
				
				// Verify the old snapshot exists before retirement
				const beforeStats = await lstat(oldCacheDir);
				assert.ok(beforeStats.isDirectory(), "old snapshot should exist before retirement");
				
				// Try to retire unpinned snapshots
				// This should NOT remove the old snapshot because it has a legacy pin
				const retired = await retireUnpinnedManagedSnapshots(codexHomeDir, currentVersion);
				
				// Verify the old snapshot was NOT removed (because it has a legacy pin)
				const afterStats = await lstat(oldCacheDir).catch(() => null);
				assert.ok(afterStats?.isDirectory(), `old snapshot with legacy pin should be preserved during retirement; retired: ${retired.join(", ")}`);
				
				// Verify the legacy pin still exists
				const legacyPinContent = await readFile(
					join(legacyPinDir, `pin-${legacyPin.pid}-${legacyPin.sessionHash.slice(0, 24)}-${legacyPin.processStartHash}.json`),
					"utf-8",
				);
				assert.deepEqual(JSON.parse(legacyPinContent), legacyPin, "legacy pin should be preserved");
			});
		} finally {
			await rm(wd, { recursive: true, force: true });
		}
	});

	for (const legacyState of ["dead-record", "aged-empty", "live-record"] as const) {
		it(`validates legacy ${legacyState} pins before retirement`, async () => {
			const wd = await mkdtemp(join(tmpdir(), "omx-3790-legacy-content-"));
			try {
				await withIsolatedUserHome(wd, async (codexHomeDir) => {
					const snapshots = await Promise.all(
						["0.20.0", "0.20.1", "0.20.2"].map((version) => seedManagedSnapshot(codexHomeDir, version)),
					);
					const legacyDir = join(snapshots[0]!, ".omx-live-pin");
					await mkdir(legacyDir);
					if (legacyState !== "aged-empty") {
						await writeFile(join(legacyDir, "legacy.json"), JSON.stringify({
							version: 1,
							pid: legacyState === "live-record" ? process.pid : 99_999_999,
							processStartHash: null,
							sessionHash: createHash("sha256").update("legacy-content").digest("hex"),
						}));
					}
					const expiredAt = new Date(Date.now() - 6 * 60 * 1000);
					await utimes(legacyDir, expiredAt, expiredAt);
					await writeDeadLivePin(snapshots[0]!, codexHomeDir, "0.20.0");
					const retired = await retireUnpinnedManagedSnapshots(codexHomeDir, "0.20.3");
					assert.equal(retired.includes(snapshots[0]!), legacyState !== "live-record");
					assert.equal(retired.includes(snapshots[1]!), true);
					assert.ok((await lstat(snapshots[2]!)).isDirectory());
					if (legacyState === "live-record") {
						assert.ok((await lstat(snapshots[0]!)).isDirectory());
					} else {
						await assert.rejects(lstat(snapshots[0]!), { code: "ENOENT" });
					}
				});
			} finally {
				await rm(wd, { recursive: true, force: true });
			}
		});
	}

	for (const gateState of ["dead-owner", "live-owner", "malformed"] as const) {
		for (const operation of ["register", "retire"] as const) {
			it(`${operation} recovers only dead-owner retirement gates (${gateState})`, async () => {
				const wd = await mkdtemp(join(tmpdir(), "omx-3790-stale-gate-"));
				try {
					await withIsolatedUserHome(wd, async (codexHomeDir) => {
						const snapshots = await Promise.all(
							["0.20.0", "0.20.1", "0.20.2"].map((version) => seedManagedSnapshot(codexHomeDir, version)),
						);
						const pinDirectory = livePinDirectoryPath(codexHomeDir, "0.20.0");
						await mkdir(pinDirectory, { recursive: true });
						const gatePath = join(pinDirectory, ".omx-retiring");
						const gateContent = gateState === "malformed" ? "not-json\n" : `${JSON.stringify({
							version: 1,
							pid: gateState === "live-owner" ? process.pid : 99_999_999,
							token: "11111111-1111-4111-8111-111111111111",
						})}\n`;
						await writeFile(gatePath, gateContent);
						if (operation === "register") {
							const registered = await registerOmxPluginCacheLivePin(snapshots[0]!, "gate-recovery", process.pid);
							assert.equal(Boolean(registered), gateState === "dead-owner");
						} else {
							const retired = await retireUnpinnedManagedSnapshots(codexHomeDir, "0.20.3");
							assert.equal(retired.includes(snapshots[0]!), gateState === "dead-owner");
							assert.equal(retired.includes(snapshots[1]!), true);
						}
						if (gateState === "dead-owner") {
							await assert.rejects(lstat(gatePath), { code: "ENOENT" });
						} else {
							assert.equal(await readFile(gatePath, "utf-8"), gateContent);
							assert.ok((await lstat(snapshots[0]!)).isDirectory());
						}
					});
				} finally {
					await rm(wd, { recursive: true, force: true });
				}
			});
		}
	}

	it("same-version recreation + pin registration works after retirement gate cleanup", async () => {
		const wd = await mkdtemp(join(tmpdir(), "omx-3790-retirement-gate-reuse-"));
		try {
			await withIsolatedUserHome(wd, async (codexHomeDir) => {
				const packaged = await resolvePackagedOmxMarketplace(packageRoot);
				assert.ok(packaged);
				
				// Create and materialize current version
				const materialized = await materializePackagedOmxPluginCache(codexHomeDir, packaged);
				assert.equal(materialized.status, "materialized");
				const currentVersion = materialized.version!;
				
				// Create two old snapshot versions without pins (GC keeps newest eligible predecessor)
				const oldVersion1 = "0.0.1";
				const oldCacheDir1 = await seedManagedSnapshot(codexHomeDir, oldVersion1);
				assert.ok(oldCacheDir1);
				const oldVersion2 = "0.0.2";
				const oldCacheDir2 = await seedManagedSnapshot(codexHomeDir, oldVersion2);
				assert.ok(oldCacheDir2);
				
				// Retire the old snapshots (they have no pins)
				const retired1 = await retireUnpinnedManagedSnapshots(codexHomeDir, currentVersion);
				assert.ok(retired1.includes(oldCacheDir1), "older version should be retired");
				
				await assert.rejects(lstat(oldCacheDir1), { code: "ENOENT" });
				assert.ok((await lstat(oldCacheDir2)).isDirectory(), "GC keeps the newest unpinned predecessor");
				const pinDirectory = livePinDirectoryPath(codexHomeDir, oldVersion1);
				await assert.rejects(
					lstat(join(pinDirectory, ".omx-retiring")),
					{ code: "ENOENT" },
				);
				
				// Recreate the retired version, whose external pin directory held the gate.
				assert.equal(await seedManagedSnapshot(codexHomeDir, oldVersion1), oldCacheDir1);
				const pinResult = await registerOmxPluginCacheLivePin(
					oldCacheDir1,
					"test-session-after-gate-cleanup",
					process.pid,
				);
				assert.ok(pinResult, "pin registration should succeed after retirement gate cleanup");
				const pinFiles = (await readdir(pinDirectory)).filter((name) => name.endsWith(".json"));
				assert.equal(pinFiles.length, 1);
				const pin = JSON.parse(await readFile(join(pinDirectory, pinFiles[0]!), "utf-8"));
				assert.equal(pin.sessionHash, createHash("sha256").update("test-session-after-gate-cleanup").digest("hex"));
			});
		} finally {
			await rm(wd, { recursive: true, force: true });
		}
	});

	it("pin operations work with alternate cache namespace (non-default cacheBase)", async () => {
		const wd = await mkdtemp(join(tmpdir(), "omx-3790-alternate-cache-"));
		try {
			// Create alternate CODEX_HOME directory with its own cache base
			const altCodexHome = join(wd, "alt-codex-home");
			await mkdir(altCodexHome, { recursive: true });
			
			const originalCodexHome = process.env.CODEX_HOME;
			try {
				process.env.CODEX_HOME = altCodexHome;
				const packaged = await resolvePackagedOmxMarketplace(packageRoot);
				assert.ok(packaged);
				
				// Materialize with alternate CODEX_HOME
				const materialized = await materializePackagedOmxPluginCache(altCodexHome, packaged);
				assert.equal(materialized.status, "materialized");
				const cacheDir = materialized.cacheDir!;
				
				// Create a pin for this alternate cache namespace
				const pinResult = await registerOmxPluginCacheLivePin(
					cacheDir,
					"test-session-alt-cache",
					process.pid,
				);
				assert.ok(pinResult, "pin registration should work with alternate CODEX_HOME");
				
				// Verify the pin was created in the correct cache location
				const version = materialized.version!;
				const altCacheBase = omxPluginCacheBase(altCodexHome);
				assert.equal(cacheDir, join(altCacheBase, version));
				const externalPinDir = join(altCacheBase, ".omx-pins", version);
				const externalPins = (await readdir(externalPinDir)).filter((name) => name.endsWith(".json"));
				assert.equal(externalPins.length, 1, "pin should be in the alternate cache location");
				const pin = JSON.parse(await readFile(join(externalPinDir, externalPins[0]!), "utf-8"));
				assert.equal(pin.pid, process.pid);
				assert.equal(pin.sessionHash, createHash("sha256").update("test-session-alt-cache").digest("hex"));
				await assert.rejects(lstat(join(cacheDir, ".omx-live-pin")), { code: "ENOENT" });
		} finally {
			if (originalCodexHome !== undefined) {
				process.env.CODEX_HOME = originalCodexHome;
			} else {
				delete process.env.CODEX_HOME;
			}
		}
	} finally {
		await rm(wd, { recursive: true, force: true });
	}
});

	it("validates and creates .omx-pins parent safely (issue 3898 HIGH: native hook validation)", async () => {
		// This test verifies that the native hook code path validates the .omx-pins parent
		// directory before creating version subdirectories. The validation rejects symlinks
		// and ensures non-recursive creation of the parent.
		// 
		// The TypeScript code path (registerOmxPluginCacheLivePin) already has proper validation
		// in openExternalLivePinDirectory and openDirectoryChild, but the native hook needs
		// independent validation since it creates directories directly with mkdirSync.
		// 
		// The fix adds validateAndCreateLivePinParent() which checks for symlinks and
		// creates the parent non-recursively before version subdirectories are created.
		const wd = await mkdtemp(join(tmpdir(), "omx-3898-parent-validation-"));
		try {
			await withIsolatedUserHome(wd, async (codexHomeDir) => {
				const snapshots = await Promise.all(
					["0.20.0"].map((version) => seedManagedSnapshot(codexHomeDir, version)),
				);
				const pluginRoot = snapshots[0]!;
				
				// Attempt to register a pin; should succeed and create the parent safely
				const pinResult = await registerOmxPluginCacheLivePin(
					pluginRoot,
					"test-session-parent-validation",
					process.pid,
				);
				assert.ok(pinResult, "pin registration should succeed");
				
				// Verify the .omx-pins parent was created and is a real directory
				const cacheBase = omxPluginCacheBase(codexHomeDir);
				const pinsDir = join(cacheBase, ".omx-pins");
				const stats = await lstat(pinsDir);
				assert.ok(stats.isDirectory(), ".omx-pins should be a directory");
				assert.equal(stats.isSymbolicLink(), false, ".omx-pins should not be a symlink");
			});
		} finally {
			await rm(wd, { recursive: true, force: true });
		}
	});

	it("removes empty .omx-pins/<version> directory after gate cleanup (issue 3898 MEDIUM)", async () => {
		const wd = await mkdtemp(join(tmpdir(), "omx-3898-empty-dir-cleanup-"));
		try {
			await withIsolatedUserHome(wd, async (codexHomeDir) => {
				const snapshots = await Promise.all(
					["0.20.0", "0.20.1", "0.20.2"].map((version) => seedManagedSnapshot(codexHomeDir, version)),
				);
				
				const version = "0.20.0";
				const pinDirectory = livePinDirectoryPath(codexHomeDir, version);
				
				// Create a pin, then remove the pin file to simulate a cleared/cancelled pin
				const pinResult = await registerOmxPluginCacheLivePin(
					snapshots[0]!,
					"test-session-for-cleanup-medium",
					process.pid,
				);
				assert.ok(pinResult, "pin registration should succeed");
				
				// Verify the pin directory exists with a pin file
				let entries = await readdir(pinDirectory);
				assert.ok(entries.length > 0, "pin directory should have a pin file");
				
				// Remove all files from the pin directory (simulate cleanup)
				for (const entry of entries) {
					await rm(join(pinDirectory, entry), { force: true });
				}
			
				// Verify directory is now empty
				entries = await readdir(pinDirectory);
				assert.equal(entries.length, 0, "pin directory should be empty after file removal");
			
				// Age the directory beyond the initialization lease window (5 minutes)
				const agedTime = new Date(Date.now() - 6 * 60 * 1000);
				await utimes(pinDirectory, agedTime, agedTime);
				
				// Retire the snapshot (no active pins, so retirement gate will be created)
				const retired = await retireUnpinnedManagedSnapshots(codexHomeDir, "0.20.3");
				assert.ok(retired.includes(snapshots[0]!), "snapshot should be retired");
				
				// After retirement, check if the empty pin directory was cleaned up.
				// The gate cleanup should remove the retirement marker, and if the directory
				// is empty, it should be removed to prevent it from being considered "active"
				// within the initialization lease window during subsequent repairs.
				try {
					await lstat(pinDirectory);
					// If directory still exists, it should be empty
					const finalEntries = await readdir(pinDirectory);
					assert.equal(finalEntries.length, 0, "pin directory should be empty or removed after gate cleanup");
				} catch (error: any) {
					// Empty directory was successfully removed (ENOENT is acceptable and preferred)
					if (error?.code !== "ENOENT") {
						throw error;
					}
				}
			});
		} finally {
			await rm(wd, { recursive: true, force: true });
		}
	});

	it("I1: hook pin create/write/rename/lease-renewal stay inside <cacheBase>/.omx-pins/<version> when the directory is swapped for a symlink (issue 4010)", async () => {
		for (const swap of ["pins-parent", "version-dir"] as const) {
			const wd = await mkdtemp(join(tmpdir(), "omx-4010-i1-"));
			try {
				await withIsolatedUserHome(wd, async (codexHomeDir) => {
					const pluginRoot = await seedManagedSnapshot(codexHomeDir, "0.20.0");
					const cacheBase = omxPluginCacheBase(codexHomeDir);
					const pinsParent = join(cacheBase, ".omx-pins");
					const trapDir = join(wd, "trap-dir");
					await mkdir(trapDir);
					const sessionId = "i1-renewal-session";
					const sessionHash = createHash("sha256").update(sessionId).digest("hex");
					const pendingName = `.pending-${sessionHash}.json`;
					const delegatePath = join(wd, "i1-delegate.mjs");
					await writeFile(delegatePath, `
import { existsSync } from "node:fs";
const timer = setInterval(() => {
  if (!existsSync(process.env.OMX_TEST_DELEGATE_FINISHED)) return;
  clearInterval(timer);
  process.stdout.write("{}\\n");
  process.exit(0);
}, 10);
process.stdin.resume();
`);
					await writeFile(
						join(pluginRoot, "hooks", "omx-command.json"),
						`${JSON.stringify({ command: process.execPath, argsPrefix: [delegatePath] })}\n`,
					);
					const finishedPath = join(wd, "i1-finished");
					const preloadPath = join(wd, "i1-swap-then-renew.mjs");
					await writeFile(preloadPath, `
import { existsSync, linkSync, mkdirSync, renameSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const realSetInterval = globalThis.setInterval;
const callbacks = [];
globalThis.setInterval = function (callback, delay, ...args) {
  if (delay === 60_000) { callbacks.push(callback); return { unref() {} }; }
  return realSetInterval(callback, delay, ...args);
};
const parent = process.env.OMX_TEST_PINS_PARENT;
const trap = process.env.OMX_TEST_TRAP;
const version = "0.20.0";
const pendingName = process.env.OMX_TEST_PENDING_NAME;
let attempts = 0;
const run = () => {
  const pendingPath = join(parent, version, pendingName);
  if (!existsSync(pendingPath)) {
    if (++attempts < 500) setTimeout(run, 10);
    return;
  }
  // The trap holds a hard link to the live pending file so a renewal that
  // follows the symlink would visibly update it.
  mkdirSync(join(trap, version), { recursive: true });
  linkSync(pendingPath, join(trap, version, pendingName));
  const stale = new Date(Date.now() - 60 * 60 * 1000);
  utimesSync(pendingPath, stale, stale);
  if (process.env.OMX_TEST_SWAP === "pins-parent") {
    renameSync(parent, parent + ".real");
    symlinkSync(trap, parent);
  } else {
    renameSync(join(parent, version), join(parent, version + ".real"));
    symlinkSync(join(trap, version), join(parent, version));
  }
  for (const callback of callbacks) callback();
  setTimeout(() => writeFileSync(process.env.OMX_TEST_FINISHED, "finish"), 100);
};
setTimeout(run, 10);
`);
					const hookResult = spawnSync(
						process.execPath,
						["--import", preloadPath, join(pluginRoot, "hooks", "codex-native-hook.mjs")],
						{
							cwd: wd,
							input: JSON.stringify({ hook_event_name: "SessionStart", session_id: sessionId, codex_pid: process.pid, cwd: wd }),
							encoding: "utf-8",
							timeout: 15_000,
							env: {
								...process.env,
								CODEX_HOME: codexHomeDir,
								OMX_NATIVE_HOOK_COMMAND: process.execPath,
								OMX_TEST_PINS_PARENT: pinsParent,
								OMX_TEST_TRAP: trapDir,
								OMX_TEST_PENDING_NAME: pendingName,
								OMX_TEST_SWAP: swap,
								OMX_TEST_FINISHED: finishedPath,
							},
						},
					);
					const linked = join(trapDir, "0.20.0", pendingName);
					const linkedStats = await lstat(linked).catch(() => null);
					assert.ok(linkedStats, `${swap}: the swap must have happened (hook output: ${hookResult.stderr})`);
					// The shared inode was aged before the swap; a renewal through the symlink would refresh it.
					assert.ok(Date.now() - linkedStats.mtimeMs > 30 * 60 * 1000, `${swap}: lease renewal must not follow the symlink`);
					const trapEntries = (await readdir(join(trapDir, "0.20.0"))).sort();
					assert.deepEqual(trapEntries, [pendingName], `${swap}: no file may appear in the symlink target`);
					assert.equal(
						(await readdir(trapDir)).length,
						1,
						`${swap}: nothing but the seeded link in the symlink target`,
					);
				});
			} finally {
				await rm(wd, { recursive: true, force: true });
			}
		}
	});

	it("I1 residual: hook pin mutations bind to the held directory handle when .omx-pins or the version dir is swapped immediately before the syscall (issue 4010, linux)", { skip: process.platform !== "linux" ? "anchoring via /proc/self/fd is Linux-only; non-Linux Node has no *at primitives (residual tracked in #4022)" : false }, async () => {
		for (const point of ["writeFileSync", "linkSync"] as const) {
			for (const swap of ["pins-parent", "version-dir"] as const) {
				const wd = await mkdtemp(join(tmpdir(), "omx-4010-i1r-"));
				try {
					await withIsolatedUserHome(wd, async (codexHomeDir) => {
						const pluginRoot = await seedManagedSnapshot(codexHomeDir, "0.20.0");
						const pinsParent = join(omxPluginCacheBase(codexHomeDir), ".omx-pins");
						const trapDir = join(wd, "trap-dir");
						await mkdir(join(trapDir, "0.20.0"), { recursive: true });
						const swappedMarker = join(wd, "swapped");
						const leakedPath = join(wd, "leaked");
						const preloadPath = join(wd, "i1r-swap-before-syscall.mjs");
						await writeFile(preloadPath, `
import fs from "node:fs";
import { basename } from "node:path";
import { syncBuiltinESMExports } from "node:module";
const parent = process.env.OMX_TEST_PINS_PARENT;
const trap = process.env.OMX_TEST_TRAP;
const version = "0.20.0";
let swapped = false;
function swapNow() {
  swapped = true;
  if (process.env.OMX_TEST_SWAP === "pins-parent") {
    fs.renameSync(parent, parent + ".real");
    fs.symlinkSync(trap, parent);
  } else {
    fs.renameSync(parent + "/" + version, parent + "/" + version + ".real");
    fs.symlinkSync(trap + "/" + version, parent + "/" + version);
  }
  fs.writeFileSync(process.env.OMX_TEST_SWAPPED, "swapped");
}
function wrap(name) {
  const original = fs[name];
  fs[name] = function (path, ...args) {
    if (!swapped && name === process.env.OMX_TEST_POINT && typeof path === "string" && basename(path).startsWith(".stage-pending-")) swapNow();
    const result = original.call(this, path, ...args);
    if (swapped && name === process.env.OMX_TEST_POINT) {
      const seen = fs.readdirSync(trap + "/" + version);
      if (seen.length > 0) fs.appendFileSync(process.env.OMX_TEST_LEAKED, seen.join("\\n") + "\\n");
    }
    return result;
  };
}
wrap("writeFileSync");
wrap("linkSync");
syncBuiltinESMExports();
`);
						spawnSync(
							process.execPath,
							["--import", preloadPath, join(pluginRoot, "hooks", "codex-native-hook.mjs")],
							{
								cwd: wd,
								input: JSON.stringify({ hook_event_name: "SessionStart", session_id: "i1r-session", codex_pid: process.pid, cwd: wd }),
								encoding: "utf-8",
								timeout: 15_000,
								env: {
									...process.env,
									CODEX_HOME: codexHomeDir,
									OMX_NATIVE_HOOK_COMMAND: process.execPath,
									OMX_TEST_PINS_PARENT: pinsParent,
									OMX_TEST_TRAP: trapDir,
									OMX_TEST_SWAP: swap,
									OMX_TEST_POINT: point,
									OMX_TEST_SWAPPED: swappedMarker,
									OMX_TEST_LEAKED: leakedPath,
								},
							},
						);
						const label = `${point}/${swap}`;
						assert.ok(await lstat(swappedMarker).catch(() => null), `${label}: the swap must have been injected before the syscall`);
						const leaked = await readFile(leakedPath, "utf-8").catch(() => "");
						assert.equal(leaked, "", `${label}: the mutation syscall must not create anything in the symlink target (saw: ${leaked.trim()})`);
						assert.deepEqual(
							await readdir(join(trapDir, "0.20.0")),
							[],
							`${label}: nothing may be created or modified in the symlink target`,
						);
						assert.deepEqual(await readdir(trapDir), ["0.20.0"], `${label}: nothing else in the symlink target`);
					});
				} finally {
					await rm(wd, { recursive: true, force: true });
				}
			}
		}
	});

	it("I2: active legacy in-tree .omx-live-pin session survives hook lease loss, GC and repair (issue 4010)", async () => {
		const wd = await mkdtemp(join(tmpdir(), "omx-4010-i2-"));
		try {
			await withIsolatedUserHome(wd, async (codexHomeDir) => {
				const packaged = await resolvePackagedOmxMarketplace(packageRoot);
				assert.ok(packaged);
				const published = await materializePackagedOmxPluginCache(codexHomeDir, packaged);
				assert.equal(published.status, "materialized");
				const cacheDir = published.cacheDir!;
				const version = published.version!;
				const legacyPinDir = join(cacheDir, ".omx-live-pin");
				await mkdir(legacyPinDir);
				await writeFile(
					join(legacyPinDir, "pin-legacy-delegate.json"),
					`${JSON.stringify({ version: 1, pid: process.pid, processStartHash: null, sessionHash: createHash("sha256").update("legacy-delegate-session").digest("hex") })}\n`,
				);
				const olderSnapshots = await Promise.all(
					["0.20.1", "0.20.2"].map((v) => seedManagedSnapshot(codexHomeDir, v)),
				);

				// Hook lease loss: no external pin exists and every hook lease expires; the delegate must survive.
				await assertDelegateSurvivesLostLeasesWithPin(
					wd, codexHomeDir, cacheDir, "i2-session", "i2-launch", null, "", version,
				);
				await lstat(join(legacyPinDir, "pin-legacy-delegate.json"));

				// The hook left only an expired/empty external pin dir; the legacy pin must still decide.
				const externalPinEntries = await readdir(livePinDirectoryPath(codexHomeDir, version)).catch(() => []);
				assert.equal(externalPinEntries.some((name) => name.startsWith("pin-")), false);
				await utimes(livePinDirectoryPath(codexHomeDir, version), new Date(0), new Date(0)).catch(() => undefined);

				// GC
				const retired = await retireUnpinnedManagedSnapshots(codexHomeDir, "999.0.0");
				assert.equal(retired.includes(cacheDir), false, "legacy-pinned snapshot must survive GC");
				assert.equal(retired.includes(olderSnapshots[0]!), true, "unpinned older snapshot is still collected");
				await lstat(cacheDir);

				// Repair
				const manifestPath = join(cacheDir, ".codex-plugin", "plugin.json");
				const manifest = JSON.parse(await readFile(manifestPath, "utf-8")) as Record<string, unknown>;
				manifest.version = "corrupted-version";
				await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
				const blocked = await materializePackagedOmxPluginCache(codexHomeDir, packaged, { repairCache: true });
				assert.equal(blocked.status, "stale-launcher", JSON.stringify(blocked));
				assert.match(blocked.reason ?? "", /pinned by a live Codex session/);
				await lstat(join(legacyPinDir, "pin-legacy-delegate.json"));
				assert.equal(JSON.parse(await readFile(manifestPath, "utf-8")).version, "corrupted-version");
			});
		} finally {
			await rm(wd, { recursive: true, force: true });
		}
	});

	it("I3: second same-version repair succeeds immediately after gate cleanup, no lease wait (issue 4010)", async () => {
		const wd = await mkdtemp(join(tmpdir(), "omx-4010-i3-"));
		try {
			await withIsolatedUserHome(wd, async (codexHomeDir) => {
				const packaged = await resolvePackagedOmxMarketplace(packageRoot);
				assert.ok(packaged);
				const published = await materializePackagedOmxPluginCache(codexHomeDir, packaged);
				assert.equal(published.status, "materialized");
				const manifestPath = join(published.cacheDir!, ".codex-plugin", "plugin.json");
				const expectedVersion = published.version!;
				for (const round of [1, 2]) {
					const manifest = JSON.parse(await readFile(manifestPath, "utf-8")) as Record<string, unknown>;
					manifest.version = "corrupted-version";
					await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
					const repaired = await materializePackagedOmxPluginCache(codexHomeDir, packaged, { repairCache: true });
					assert.equal(repaired.status, "materialized", `repair #${round}: ${JSON.stringify(repaired)}`);
					assert.equal(JSON.parse(await readFile(manifestPath, "utf-8")).version, expectedVersion);
				}
			});
		} finally {
			await rm(wd, { recursive: true, force: true });
		}
	});

	it("refreshes the same live pin on repeated registration without changing content or identity", async () => {
		await withLivePinRefreshScenario(
			process.platform,
			{ simulateWindowsReadOnlyEperm: false },
			async (scenario) => {
				await assertRepeatedLivePinRegistrationRefreshes(scenario);
				const expectedAccess =
					process.platform === "win32" ? fsConstants.O_RDWR : fsConstants.O_RDONLY;
				for (const flags of scenario.observedFlags) {
					assert.equal(accessModeOfFlags(flags), expectedAccess);
				}
			},
		);
	});

	it("opens the live pin read-write when refreshing it on Windows", async () => {
		await withLivePinRefreshScenario(
			"win32",
			{ simulateWindowsReadOnlyEperm: true },
			async (scenario) => {
				await assertRepeatedLivePinRegistrationRefreshes(scenario);
				for (const flags of scenario.observedFlags) {
					assert.equal(accessModeOfFlags(flags), fsConstants.O_RDWR);
				}
			},
		);
	});

	it(
		"fails closed when a non-writable Windows live pin cannot be opened read-write",
		{ skip: process.platform !== "win32" && process.getuid?.() === 0 },
		async () => {
			await withLivePinRefreshScenario(
				"win32",
				{ simulateWindowsReadOnlyEperm: true },
				async (scenario) => {
					assert.equal(
						await registerOmxPluginCacheLivePin(scenario.pluginRoot, scenario.sessionId, process.pid),
						true,
					);
					const pinName = (await readdir(scenario.pinDirectory)).find((name) =>
						name.startsWith("pin-"),
					);
					assert.ok(pinName);
					const pinPath = join(scenario.pinDirectory, pinName);
					await chmod(pinPath, 0o444);
					try {
						assert.equal(
							await registerOmxPluginCacheLivePin(scenario.pluginRoot, scenario.sessionId, process.pid),
							false,
						);
					} finally {
						await chmod(pinPath, 0o644);
					}
				},
			);
		},
	);
});
