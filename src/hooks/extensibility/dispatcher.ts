import { existsSync } from "fs";
import { appendFile, mkdir, mkdtemp, rm, writeFile } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import { runProcessTreeWithTimeout } from "../../runtime/process-tree.js";
import { getPackageRoot } from "../../utils/package.js";
import { omxRoot } from "../../utils/paths.js";
import { getBaseStateDir } from "../../mcp/state-paths.js";
import {
	claimLifecycleHookBroadcast,
	completeLifecycleHookBroadcast,
	createLifecycleBroadcastFingerprint,
	renewLifecycleHookBroadcastClaim,
	releaseLifecycleHookBroadcast,
} from "../../notifications/lifecycle-dedupe.js";
import {
	discoverHookPlugins,
	isHookPluginsEnabled,
	resolveHookPluginTimeoutMs,
} from "./loader.js";
import type {
	HookDispatchOptions,
	HookDispatchResult,
	HookEventEnvelope,
	HookPluginDispatchResult,
} from "./types.js";

interface RunnerResult {
	ok: boolean;
	plugin: string;
	reason: string;
	error?: string;
}

const RESULT_PREFIX = "__OMX_PLUGIN_RESULT__ ";
const RUNNER_SIGTERM_GRACE_MS = 250;
const LIFECYCLE_CLAIM_RENEW_INTERVAL_MS = 15_000;
const DEDUPED_NATIVE_SESSION_EVENTS = new Set(["session-start", "stop", "session-end", "keyword-detector"]);

function hooksLogPath(cwd: string): string {
	const day = new Date().toISOString().slice(0, 10);
	return join(omxRoot(cwd), "logs", `hooks-${day}.jsonl`);
}

async function appendHooksLog(
	cwd: string,
	payload: Record<string, unknown>,
): Promise<void> {
	await mkdir(join(omxRoot(cwd), "logs"), { recursive: true });
	await appendFile(
		hooksLogPath(cwd),
		`${JSON.stringify({ timestamp: new Date().toISOString(), ...payload })}\n`,
	).catch((error: unknown) => {
		console.warn("[omx] warning: failed to append hook dispatch log entry", {
			cwd,
			error: error instanceof Error ? error.message : String(error),
		});
	});
}

function isTeamWorker(env: NodeJS.ProcessEnv): boolean {
	return (
		typeof env.OMX_TEAM_WORKER === "string" && env.OMX_TEAM_WORKER.trim() !== ""
	);
}

async function runPluginRunner(
	plugin: { id: string; path: string; file: string },
	event: HookEventEnvelope,
	options: Required<Pick<HookDispatchOptions, "cwd">> & HookDispatchOptions,
	sideEffectsEnabled: boolean,
): Promise<HookPluginDispatchResult> {
	const started = Date.now();
	const runnerDir = join(
		getPackageRoot(),
		"dist",
		"hooks",
		"extensibility",
	);
	const runnerPath = join(runnerDir, "plugin-runner.js");
	const timeoutMs =
		options.timeoutMs ?? resolveHookPluginTimeoutMs(options.env);

	if (!existsSync(runnerPath)) {
		const duration = Date.now() - started;
		return {
			plugin: plugin.id,
			path: plugin.path,
			file: plugin.file,
			plugin_id: plugin.id,
			ok: false,
			status: "runner_error",
			skipped: true,
			reason: "runner_missing",
			durationMs: duration,
			duration_ms: duration,
		};
	}

	const requestDir = await mkdtemp(join(tmpdir(), "omx-plugin-request-"));
	const requestPath = join(requestDir, "request.json");
	try {
		await writeFile(
			requestPath,
			JSON.stringify({
				cwd: options.cwd,
				pluginId: plugin.id,
				pluginPath: plugin.path,
				event,
				sideEffectsEnabled,
				stateRoot: options.stateRoot ?? getBaseStateDir(options.cwd),
			}),
		);
		const run = await runProcessTreeWithTimeout(
			process.execPath,
			[runnerPath, requestPath],
			{
				cwd: options.cwd,
				env: { ...process.env, ...options.env },
				timeoutMs,
				sigkillGraceMs: RUNNER_SIGTERM_GRACE_MS,
				cleanupOnParentExit: true,
			},
		);
		const duration = Date.now() - started;
		const base = {
			plugin: plugin.id,
			path: plugin.path,
			file: plugin.file,
			plugin_id: plugin.id,
			durationMs: duration,
			duration_ms: duration,
		};
		if (run.timedOut) {
			return { ...base, ok: false, status: "timeout", reason: "timeout" };
		}
		if (run.error) {
			return {
				...base,
				ok: false,
				status: "runner_error",
				reason: "spawn_failed",
				error: run.error.message,
			};
		}

		const rawResult = run.stdout
			.split("\n")
			.map((line) => line.trim())
			.reverse()
			.find((line) => line.startsWith(RESULT_PREFIX));
		let parsed: RunnerResult | null = null;
		if (rawResult) {
			try {
				parsed = JSON.parse(rawResult.slice(RESULT_PREFIX.length)) as RunnerResult;
			} catch {
				parsed = null;
			}
		}
		if (parsed?.ok) {
			return { ...base, ok: true, status: "ok", reason: parsed.reason || "ok" };
		}
		const reason = parsed?.reason || "plugin_error";
		return {
			...base,
			ok: false,
			status: reason === "invalid_export" ? "invalid_export" : "error",
			reason,
			error: parsed?.error || run.stderr.trim() || undefined,
		};
	} finally {
		await rm(requestDir, { recursive: true, force: true });
	}
}

export function isHookPluginFeatureEnabled(
	env: NodeJS.ProcessEnv = process.env,
): boolean {
	return isHookPluginsEnabled(env);
}

function shouldForceEnableRuntimeHookDispatch(
	event: HookEventEnvelope,
): boolean {
	return event.source === "native" || event.source === "derived";
}

function getHookEventDedupeIdentity(event: HookEventEnvelope) {
	if (event.source !== "native") return null;
	if (event.event === "subagent-stop" || (event.event === "stop" && event.context.is_subagent_stop === true)) {
		const threadId = event.thread_id?.trim();
		const turnId = event.turn_id?.trim();
		if (!threadId || !turnId) return null;
		// Legacy Stop and SubagentStop can carry different session aliases.
		return {
			sessionId: threadId,
			eventKey: `subagent-stop:${JSON.stringify([threadId, turnId])}`,
			fingerprint: createLifecycleBroadcastFingerprint({
				event: "subagent-completion",
				source: event.source,
				thread_id: threadId,
				turn_id: turnId,
			}),
		};
	}
	if (!event.session_id || !DEDUPED_NATIVE_SESSION_EVENTS.has(event.event)) {
		return null;
	}
	return {
		sessionId: event.session_id,
		eventKey: event.event,
		fingerprint: createLifecycleBroadcastFingerprint({
			event: event.event,
			source: event.source,
			session_id: event.session_id,
			thread_id: event.thread_id || "",
			turn_id: event.turn_id || "",
			mode: event.mode || "",
			context: event.context,
		}),
	};
}

export async function dispatchHookEvent(
	event: HookEventEnvelope,
	options: HookDispatchOptions = {},
): Promise<HookDispatchResult> {
	const cwd = options.cwd || process.cwd();
	const env = options.env || process.env;

	// Opt-in Herdr lifecycle/status bridge (issue #3241). This is the single seam
	// every dispatch path funnels through, so it covers native, derived, team,
	// and notify events. Gated on a cheap env check so there is zero import cost
	// outside a Herdr pane; best-effort and non-blocking — a Herdr failure never
	// affects the OMX run and it runs regardless of plugin enablement.
	if (env.HERDR_ENV === "1") {
		try {
			const { reportHerdrLifecycleEvent } = await import(
				"../../adapt/herdr/wiring.js"
			);
			await reportHerdrLifecycleEvent({ cwd, event });
		} catch {
			// swallow: opt-in best-effort bridge
		}
	}
	const stateRoot = options.stateRoot ?? getBaseStateDir(cwd, env);
	const runtimeHookDispatchEnabled =
		shouldForceEnableRuntimeHookDispatch(event) || isHookPluginsEnabled(env);
	const enabled = options.enabled ?? runtimeHookDispatchEnabled;

	const summary: HookDispatchResult = {
		enabled,
		reason: enabled ? "ok" : "disabled",
		event: event.event,
		source: event.source,
		plugin_count: 0,
		results: [],
	};

	if (!enabled) {
		await appendHooksLog(cwd, {
			type: "hook_dispatch",
			event: event.event,
			source: event.source,
			enabled: false,
			reason: "plugins_disabled",
		});
		return summary;
	}

	const plugins = await discoverHookPlugins(options.pluginDiscoveryCwd ?? cwd);
	if (plugins.length === 0) return summary;

	const dedupe = getHookEventDedupeIdentity(event);
	let dedupeClaimId: string | undefined;
	if (dedupe) {
		const claim = claimLifecycleHookBroadcast(
			stateRoot,
			dedupe.sessionId,
			dedupe.eventKey,
			dedupe.fingerprint,
		);
		if (!claim.acquired) {
			summary.reason = claim.reason === "duplicate" ? "deduped" : "dedupe_unavailable";
			await appendHooksLog(cwd, {
				type: "hook_dispatch",
				event: event.event,
				source: event.source,
				enabled: true,
				reason: summary.reason,
				session_id: event.session_id || null,
				thread_id: event.thread_id || null,
				turn_id: event.turn_id || null,
			});
			return summary;
		}
		dedupeClaimId = claim.claimId;
	}

	let dedupeClaimRenewalFailed = false;
	let dedupeClaimRenewalTimer: ReturnType<typeof setInterval> | undefined;
	try {
		const claimId = dedupeClaimId;
		if (dedupe && claimId) {
			dedupeClaimRenewalTimer = setInterval(() => {
				if (!renewLifecycleHookBroadcastClaim(
					stateRoot,
					dedupe.sessionId,
					dedupe.eventKey,
					dedupe.fingerprint,
					claimId,
				)) {
					dedupeClaimRenewalFailed = true;
				}
			}, LIFECYCLE_CLAIM_RENEW_INTERVAL_MS);
		}
		summary.plugin_count = plugins.length;

		const inTeamWorker = isTeamWorker(env);
		const allowTeamSideEffects =
			options.allowTeamWorkerSideEffects ?? options.allowInTeamWorker ?? false;
		const sideEffectsEnabled =
			options.sideEffectsEnabled ?? (!inTeamWorker || allowTeamSideEffects);

		for (const plugin of plugins) {
			if (dedupeClaimRenewalFailed) break;
			const result = await runPluginRunner(
				plugin,
				event,
				{ ...options, cwd, env, stateRoot },
				sideEffectsEnabled,
			);
			summary.results.push(result);

			await appendHooksLog(cwd, {
				type: "hook_plugin_dispatch",
				event: event.event,
				source: event.source,
				plugin: plugin.id,
				file: plugin.file,
				ok: result.ok,
				status: result.status,
				reason: result.reason,
				error: result.error,
				duration_ms: result.duration_ms,
			});
		}

		if (dedupeClaimRenewalFailed) summary.reason = "dedupe_unavailable";
		return summary;
	} finally {
		if (dedupeClaimRenewalTimer) clearInterval(dedupeClaimRenewalTimer);
		if (dedupe && dedupeClaimId) {
			const finalizeClaim = summary.results.some((result) => result.ok)
				? completeLifecycleHookBroadcast
				: releaseLifecycleHookBroadcast;
			finalizeClaim(
				stateRoot,
				dedupe.sessionId,
				dedupe.eventKey,
				dedupe.fingerprint,
				dedupeClaimId,
			);
		}
	}
}
