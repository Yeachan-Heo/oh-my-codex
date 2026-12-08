import { spawn } from "child_process";
import { once } from "events";
import { existsSync } from "fs";
import { appendFile, mkdir } from "fs/promises";
import { join } from "path";
import type { Duplex } from "stream";
import { setTimeout as delay } from "timers/promises";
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
const RUNNER_GROUP_EXIT_WAIT_MS = 250;
const RUNNER_GROUP_POLL_MS = 25;
// The control process keeps the group reserved and detects caller exit.
// The outer shell reports runner exit and reaps the control process on
// success. The runner inherits only its standard streams.
const RUNNER_GROUP_LAUNCHER = `
trap ':' TERM
(
  trap '' TERM INT HUP
  if IFS= read -r command && [ "$command" = release ]; then
    exit 0
  fi
  kill -s TERM 0
  /bin/sleep "${RUNNER_SIGTERM_GRACE_MS / 1000}"
  kill -s KILL 0
) <&3 >/dev/null 2>&1 &
control_pid=$!
# Only the runner writes to the caller's stderr pipe.
exec 4>&2 2>/dev/null
(exec "$@" 2>&4 3>&- 4>&-)
runner_status=$?
trap '' TERM PIPE
exec 0<&- 1>&- 4>&-
printf 1 >&3
exec 3>&-
wait "$control_pid"
exit "$runner_status"
`;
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

async function waitForRunnerGroupExit(pid: number): Promise<void> {
	const deadline = performance.now() + RUNNER_SIGTERM_GRACE_MS + RUNNER_GROUP_EXIT_WAIT_MS;
	for (;;) {
		try {
			process.kill(-pid, 0);
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code === "ESRCH") return;
		}
		// Unreaped group members may keep the group visible after they exit.
		const remainingMs = deadline - performance.now();
		if (remainingMs <= 0) return;
		await delay(Math.min(RUNNER_GROUP_POLL_MS, remainingMs));
	}
}

async function runPluginRunner(
	plugin: { id: string; path: string; file: string },
	event: HookEventEnvelope,
	options: Required<Pick<HookDispatchOptions, "cwd">> & HookDispatchOptions,
	sideEffectsEnabled: boolean,
): Promise<HookPluginDispatchResult> {
	const started = Date.now();
	const runnerPath = join(
		getPackageRoot(),
		"dist",
		"hooks",
		"extensibility",
		"plugin-runner.js",
	);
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

	return await new Promise<HookPluginDispatchResult>((resolve) => {
		const ownsProcessGroup = process.platform !== "win32";
		const command = ownsProcessGroup ? "/bin/sh" : process.execPath;
		const args = ownsProcessGroup
			? ["-c", RUNNER_GROUP_LAUNCHER, "omx-hook-runner", process.execPath, runnerPath]
			: [runnerPath];
		const child = spawn(command, args, {
			cwd: options.cwd,
			detached: ownsProcessGroup,
			stdio: ownsProcessGroup ? ["pipe", "pipe", "pipe", "pipe"] : ["pipe", "pipe", "pipe"],
			windowsHide: true,
			env: {
				...process.env,
				...(options.env || {}),
			},
		});

		let stdout = "";
		let stderr = "";
		let timedOut = false;
		const groupControl = child.stdio[3] as Duplex | undefined;

		const onStdoutData = (chunk: string) => {
			if (!timedOut) stdout += chunk;
		};
		const onStderrData = (chunk: string) => {
			if (!timedOut) stderr += chunk;
		};
		const settle = (result: HookPluginDispatchResult) => {
			clearTimeout(timer);
			child.stdout?.off("data", onStdoutData);
			child.stderr?.off("data", onStderrData);
			child.off("error", onError);
			child.off("close", onClose);
			resolve(result);
		};

		const timer = setTimeout(async () => {
			timedOut = true;
			const duration = Date.now() - started;
			if (ownsProcessGroup && child.pid !== undefined) {
				// Signal through the supervisor, which stays in the group.
				// A numeric PGID can be reused after the group disappears.
				groupControl?.end();
				await waitForRunnerGroupExit(child.pid);
				groupControl?.destroy();
				child.stdin?.destroy();
				child.stdout?.destroy();
				child.stderr?.destroy();
				child.unref();
			} else {
				// Windows signals the direct runner.
				const killRunner = (signal: NodeJS.Signals) => {
					try {
						child.kill(signal);
					} catch {
						// Ignore if the runner already exited.
					}
				};
				killRunner("SIGTERM");
				setTimeout(() => killRunner("SIGKILL"), RUNNER_SIGTERM_GRACE_MS);
			}
			settle({
				plugin: plugin.id,
				path: plugin.path,
				file: plugin.file,
				plugin_id: plugin.id,
				ok: false,
				status: "timeout",
				reason: "timeout",
				durationMs: duration,
				duration_ms: duration,
			});
		}, timeoutMs);

		child.stdout?.setEncoding("utf8").on("data", onStdoutData);
		child.stderr?.setEncoding("utf8").on("data", onStderrData);

		const onError = (error: Error) => {
			if (timedOut) return;
			const duration = Date.now() - started;
			settle({
				plugin: plugin.id,
				path: plugin.path,
				file: plugin.file,
				plugin_id: plugin.id,
				ok: false,
				status: "runner_error",
				reason: "spawn_failed",
				error: error.message,
				durationMs: duration,
				duration_ms: duration,
			});
		};
		child.on("error", onError);

		if (groupControl && child.stdout && child.stderr) {
			groupControl.on("error", () => {});
			// The runner may close its stdio early, and descendants may
			// keep it open. Check for both runner exit and drained output.
			void Promise.all([
				once(groupControl, "data"),
				once(child.stdout, "close"),
				once(child.stderr, "close"),
			]).then(() => {
				if (timedOut) return;
				clearTimeout(timer);
				groupControl.end("release\n");
			}, () => {
				// Keep the timeout active if an output stream errors.
			});
		}

		const onClose = () => {
			if (timedOut) return;
			const duration = Date.now() - started;

			const lines = stdout
				.split("\n")
				.map((line) => line.trim())
				.filter(Boolean);
			const rawResult = [...lines]
				.reverse()
				.find((line) => line.startsWith(RESULT_PREFIX));
			let parsed: RunnerResult | null = null;
			if (rawResult) {
				try {
					parsed = JSON.parse(
						rawResult.slice(RESULT_PREFIX.length),
					) as RunnerResult;
				} catch {
					parsed = null;
				}
			}

			if (parsed?.ok) {
				settle({
					plugin: plugin.id,
					path: plugin.path,
					file: plugin.file,
					plugin_id: plugin.id,
					ok: true,
					status: "ok",
					reason: parsed.reason || "ok",
					durationMs: duration,
					duration_ms: duration,
				});
				return;
			}

			const reason = parsed?.reason || "plugin_error";
			settle({
				plugin: plugin.id,
				path: plugin.path,
				file: plugin.file,
				plugin_id: plugin.id,
				ok: false,
				status: reason === "invalid_export" ? "invalid_export" : "error",
				reason,
				error: parsed?.error || stderr.trim() || undefined,
				durationMs: duration,
				duration_ms: duration,
			});
		};
		child.on("close", onClose);

		child.stdin?.write(
			JSON.stringify({
				cwd: options.cwd,
				pluginId: plugin.id,
				pluginPath: plugin.path,
				event,
				sideEffectsEnabled,
				stateRoot: options.stateRoot ?? getBaseStateDir(options.cwd),
			}),
		);
		child.stdin?.end();
	});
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
