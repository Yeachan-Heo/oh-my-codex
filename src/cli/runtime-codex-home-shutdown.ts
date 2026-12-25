import { existsSync } from "node:fs";
import { readFile, realpath, rm } from "node:fs/promises";
import { join } from "node:path";
import { spawnPlatformCommandSync } from "../utils/platform-command.js";

const CODEX_DAEMON_STATE_DIR_NAME = "app-server-daemon";
const CODEX_DAEMON_CONTROL_DIR_NAME = "app-server-control";
const CODEX_DAEMON_UPDATER_PID_FILES = ["daemon-updater.pid", "app-server-updater.pid"] as const;
const CODEX_DAEMON_RELEASE_ROOTS = [
  ["packages", "app-server-daemon", "releases"],
  ["packages", "standalone", "releases"],
] as const;
const CODEX_DAEMON_STOP_TIMEOUT_MS = 15_000;
const WINDOWS_PROCESS_INSPECTION_TIMEOUT_MS = 5_000;
const POSIX_PROCESS_INSPECTION_TIMEOUT_MS = 2_000;
const PROCESS_EXIT_POLL_MS = 50;
const PROCESS_EXIT_TIMEOUT_MS = 5_000;
const PROCESS_FORCE_EXIT_TIMEOUT_MS = 2_000;
const WINDOWS_REMOVE_MAX_RETRIES = 5;
const WINDOWS_REMOVE_RETRY_DELAY_MS = 100;
const WINDOWS_RETRIABLE_REMOVE_CODES = new Set(["EBUSY", "EMFILE", "ENFILE", "ENOTEMPTY", "EPERM"]);

export interface RuntimeCodexHomeProcessObservation {
  pid: number;
  processStartTime: string;
  executablePath: string;
  processIdentity?: {
    bootId: string;
    startTicks: string;
  };
}

export interface CleanupRuntimeCodexHomeDependencies {
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  stopManagedCodexDaemon?: (
    runtimeCodexHome: string,
    env: NodeJS.ProcessEnv,
    platform: NodeJS.Platform,
  ) => void | Promise<void>;
  readFileText?: (path: string) => Promise<string>;
  inspectProcess?: (
    pid: number,
    platform: NodeJS.Platform,
    env: NodeJS.ProcessEnv,
  ) => RuntimeCodexHomeProcessObservation | null | Promise<RuntimeCodexHomeProcessObservation | null>;
  terminateProcess?: (pid: number, signal: NodeJS.Signals) => void;
  isProcessAlive?: (pid: number) => boolean;
  sleep?: (ms: number) => Promise<void>;
  realpathPath?: (path: string) => Promise<string>;
  removeDirectory?: (path: string, options: { recursive: true; force: true }) => Promise<void>;
}

interface ParsedUpdaterPidRecord {
  pid: number;
  processStartTime?: string;
  processIdentity?: {
    bootId: string;
    startTicks: string;
  };
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isProcessAlive(pid: number): boolean {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

function buildDaemonStopEnv(env: NodeJS.ProcessEnv, runtimeCodexHome: string): NodeJS.ProcessEnv {
  const next: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(env)) {
    if (key.toLowerCase() === "codex_home") continue;
    next[key] = value;
  }
  next.CODEX_HOME = runtimeCodexHome;
  return next;
}

function hasManagedCodexDaemonState(runtimeCodexHome: string): boolean {
  return existsSync(join(runtimeCodexHome, CODEX_DAEMON_STATE_DIR_NAME))
    || existsSync(join(runtimeCodexHome, CODEX_DAEMON_CONTROL_DIR_NAME));
}

function defaultStopManagedCodexDaemon(
  runtimeCodexHome: string,
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
): void {
  if (!hasManagedCodexDaemonState(runtimeCodexHome)) return;
  const stopEnv = buildDaemonStopEnv(env, runtimeCodexHome);
  try {
    spawnPlatformCommandSync(
      "codex",
      ["app-server", "daemon", "stop"],
      {
        encoding: "utf-8",
        timeout: CODEX_DAEMON_STOP_TIMEOUT_MS,
        stdio: ["ignore", "pipe", "pipe"],
        env: stopEnv,
      },
      platform,
      stopEnv,
    );
  } catch {
    // Best effort: unsupported or unavailable Codex CLIs must not block cleanup.
  }
}

function parseUpdaterPidRecord(raw: string): ParsedUpdaterPidRecord | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const record = parsed as Record<string, unknown>;
  const rawPid = record.pid;
  const pid = typeof rawPid === "number"
    ? rawPid
    : typeof rawPid === "string" && /^\d+$/.test(rawPid.trim())
      ? Number(rawPid.trim())
      : Number.NaN;
  if (!Number.isSafeInteger(pid) || pid <= 0) return null;

  const rawStartTime = record.processStartTime ?? record.process_start_time;
  const processStartTime = typeof rawStartTime === "string" ? rawStartTime.trim() : undefined;
  const rawIdentity = record.processIdentity
    ?? record.linuxProcessIdentity
    ?? record.linux_process_identity;
  const processIdentity = parseProcessIdentity(rawIdentity);
  if (!processStartTime && !processIdentity) return null;
  return {
    pid,
    ...(processStartTime ? { processStartTime } : {}),
    ...(processIdentity ? { processIdentity } : {}),
  };
}

function parseProcessIdentity(
  value: unknown,
): ParsedUpdaterPidRecord["processIdentity"] | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const identity = value as Record<string, unknown>;
  const rawBootId = identity.bootId ?? identity.boot_id;
  if (typeof rawBootId !== "string") return undefined;
  const rawStartTicks = identity.startTicks ?? identity.start_ticks;
  const startTicks = typeof rawStartTicks === "number"
    ? String(rawStartTicks)
    : typeof rawStartTicks === "string" && /^\d+$/.test(rawStartTicks.trim())
      ? rawStartTicks.trim()
      : undefined;
  if (!rawBootId || !startTicks) return undefined;
  return { bootId: rawBootId, startTicks };
}

function parseWindowsProcessInspectionOutput(
  pid: number,
  stdout: string,
): RuntimeCodexHomeProcessObservation | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout.trim());
  } catch {
    return null;
  }
  const value = Array.isArray(parsed) ? parsed[0] : parsed;
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const rawStartTime = record.processStartTime ?? record.ProcessStartTime;
  const rawExecutablePath = record.executablePath ?? record.ExecutablePath;
  const processStartTime = typeof rawStartTime === "string" ? rawStartTime.trim() : "";
  const executablePath = typeof rawExecutablePath === "string" ? rawExecutablePath.trim() : "";
  if (!/^\d+$/.test(processStartTime) || !executablePath) return null;
  const reportedPid = record.pid ?? record.ProcessId;
  if (reportedPid !== undefined && Number(reportedPid) !== pid) return null;
  return { pid, processStartTime, executablePath };
}

function inspectWindowsProcess(
  pid: number,
  env: NodeJS.ProcessEnv,
): RuntimeCodexHomeProcessObservation | null {
  const script = [
    "$ErrorActionPreference = 'Stop'",
    `$p = Get-Process -Id ${pid} -ErrorAction Stop`,
    "$path = $null",
    "try { $path = $p.Path } catch { }",
    `if (-not $path) { $path = (Get-CimInstance Win32_Process -Filter "ProcessId = ${pid}").ExecutablePath }`,
    "[PSCustomObject]@{ processStartTime = $p.StartTime.ToFileTimeUtc().ToString([System.Globalization.CultureInfo]::InvariantCulture); executablePath = $path } | ConvertTo-Json -Compress",
  ].join("; ");
  try {
    const { result } = spawnPlatformCommandSync(
      "powershell.exe",
      ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script],
      {
        encoding: "utf-8",
        timeout: WINDOWS_PROCESS_INSPECTION_TIMEOUT_MS,
        stdio: ["ignore", "pipe", "ignore"],
        env,
      },
      "win32",
      env,
    );
    if (result.error || result.status !== 0 || !result.stdout) return null;
    return parseWindowsProcessInspectionOutput(pid, result.stdout);
  } catch {
    return null;
  }
}

async function readLinuxProcessIdentity(pid: number): Promise<RuntimeCodexHomeProcessObservation["processIdentity"] | undefined> {
  try {
    const [stat, bootId] = await Promise.all([
      readFile(`/proc/${pid}/stat`, "utf8"),
      readFile("/proc/sys/kernel/random/boot_id", "utf8"),
    ]);
    const close = stat.lastIndexOf(")");
    if (close < 0) return undefined;
    const fields = stat.slice(close + 1).trim().split(/\s+/);
    const startTicks = fields[19];
    const normalizedBootId = bootId.trim();
    if (!startTicks || !/^\d+$/.test(startTicks) || !normalizedBootId) return undefined;
    return { bootId: normalizedBootId, startTicks };
  } catch {
    return undefined;
  }
}

async function inspectPosixProcess(
  pid: number,
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv,
  realpathImpl: (path: string) => Promise<string>,
): Promise<RuntimeCodexHomeProcessObservation | null> {
  let processStartTime: string;
  try {
    const { result } = spawnPlatformCommandSync(
      "ps",
      ["-p", String(pid), "-o", "stat=", "-o", "lstart="],
      {
        encoding: "utf-8",
        timeout: POSIX_PROCESS_INSPECTION_TIMEOUT_MS,
        stdio: ["ignore", "pipe", "ignore"],
        env,
      },
      platform,
      env,
    );
    if (result.error || result.status !== 0 || !result.stdout) return null;
    const details = result.stdout.trim();
    const match = details.match(/^(\S+)\s+(.+)$/);
    if (!match) return null;
    const state = match[1] ?? "";
    processStartTime = match[2]?.trim() ?? "";
    if (!processStartTime || state.startsWith("Z")) return null;
  } catch {
    return null;
  }

  let executablePath: string;
  try {
    if (platform === "linux") {
      executablePath = await realpathImpl(`/proc/${pid}/exe`);
    } else {
      const { result } = spawnPlatformCommandSync(
        "ps",
        ["-p", String(pid), "-o", "comm="],
        {
          encoding: "utf-8",
          timeout: POSIX_PROCESS_INSPECTION_TIMEOUT_MS,
          stdio: ["ignore", "pipe", "ignore"],
          env,
        },
        platform,
        env,
      );
      const commandPath = result.stdout?.trim() ?? "";
      if (result.error || result.status !== 0 || !commandPath) return null;
      executablePath = await realpathImpl(commandPath);
    }
  } catch {
    return null;
  }

  const processIdentity = platform === "linux"
    ? await readLinuxProcessIdentity(pid)
    : undefined;
  return {
    pid,
    processStartTime,
    executablePath,
    ...(processIdentity ? { processIdentity } : {}),
  };
}

function defaultInspectProcess(
  pid: number,
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv,
  realpathImpl: (path: string) => Promise<string>,
): Promise<RuntimeCodexHomeProcessObservation | null> | RuntimeCodexHomeProcessObservation | null {
  if (!Number.isSafeInteger(pid) || pid <= 0) return null;
  if (platform === "win32") return inspectWindowsProcess(pid, env);
  if (platform === "linux" || platform === "darwin") {
    return inspectPosixProcess(pid, platform, env, realpathImpl);
  }
  return null;
}

function processObservationMatchesRecord(
  record: ParsedUpdaterPidRecord,
  observation: RuntimeCodexHomeProcessObservation,
  platform: NodeJS.Platform,
): boolean {
  if (record.pid !== observation.pid) return false;
  if (platform === "win32") {
    return record.processStartTime !== undefined
      && record.processStartTime === observation.processStartTime;
  }
  let compared = false;
  if (record.processStartTime !== undefined) {
    compared = true;
    if (record.processStartTime !== observation.processStartTime) return false;
  }
  if (record.processIdentity !== undefined) {
    compared = true;
    if (
      !observation.processIdentity
      || observation.processIdentity.bootId !== record.processIdentity.bootId
      || observation.processIdentity.startTicks !== record.processIdentity.startTicks
    ) return false;
  }
  return compared;
}

function normalizeComparablePath(value: string, platform: NodeJS.Platform): string {
  let normalized = value.replace(/\\/g, "/");
  if (normalized.startsWith("//?/")) normalized = normalized.slice(4);
  else if (normalized.startsWith("//./")) normalized = normalized.slice(4);
  normalized = normalized.replace(/\/+/g, "/");
  if (normalized.length > 1 && normalized.endsWith("/")) normalized = normalized.slice(0, -1);
  return platform === "win32" ? normalized.toLowerCase() : normalized;
}

function isPathWithin(candidate: string, root: string): boolean {
  return candidate === root || candidate.startsWith(`${root}/`);
}

async function executablePathIsUnderRuntimeHomeReleases(
  executablePath: string,
  runtimeCodexHome: string,
  platform: NodeJS.Platform,
  realpathImpl: (path: string) => Promise<string>,
): Promise<boolean> {
  let canonicalExecutable: string;
  let canonicalHome: string;
  try {
    canonicalExecutable = await realpathImpl(executablePath);
    canonicalHome = await realpathImpl(runtimeCodexHome);
  } catch {
    return false;
  }
  const normalizedExecutable = normalizeComparablePath(canonicalExecutable, platform);
  const normalizedHome = normalizeComparablePath(canonicalHome, platform);
  if (!isPathWithin(normalizedExecutable, normalizedHome)) return false;

  for (const segments of CODEX_DAEMON_RELEASE_ROOTS) {
    const releasesPath = join(runtimeCodexHome, ...segments);
    let canonicalReleases: string;
    try {
      canonicalReleases = await realpathImpl(releasesPath);
    } catch {
      continue;
    }
    const normalizedReleases = normalizeComparablePath(canonicalReleases, platform);
    if (!isPathWithin(normalizedReleases, normalizedHome)) continue;
    if (normalizedExecutable !== normalizedReleases && isPathWithin(normalizedExecutable, normalizedReleases)) {
      return true;
    }
  }
  return false;
}

async function waitForVerifiedProcessExit(
  pid: number,
  timeoutMs: number,
  isAlive: (pid: number) => boolean,
  sleep: (ms: number) => Promise<void>,
): Promise<boolean> {
  if (!isAlive(pid)) return true;
  const attempts = Math.max(1, Math.ceil(timeoutMs / PROCESS_EXIT_POLL_MS));
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    await sleep(PROCESS_EXIT_POLL_MS);
    if (!isAlive(pid)) return true;
  }
  return !isAlive(pid);
}

async function terminateVerifiedUpdaterProcess(
  pid: number,
  stillVerified: () => Promise<boolean>,
  dependencies: CleanupRuntimeCodexHomeDependencies,
): Promise<void> {
  const terminate = dependencies.terminateProcess ?? ((target: number, signal: NodeJS.Signals) => {
    process.kill(target, signal);
  });
  const isAlive = dependencies.isProcessAlive ?? isProcessAlive;
  const sleep = dependencies.sleep ?? defaultSleep;

  if (!isAlive(pid)) return;
  try {
    terminate(pid, "SIGTERM");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ESRCH") return;
    throw error;
  }
  if (await waitForVerifiedProcessExit(pid, PROCESS_EXIT_TIMEOUT_MS, isAlive, sleep)) return;
  if (!(await stillVerified())) return;
  try {
    terminate(pid, "SIGKILL");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ESRCH") return;
    throw error;
  }
  await waitForVerifiedProcessExit(pid, PROCESS_FORCE_EXIT_TIMEOUT_MS, isAlive, sleep);
}

async function cleanupRemainingVerifiedUpdater(
  record: ParsedUpdaterPidRecord,
  runtimeCodexHome: string,
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv,
  dependencies: CleanupRuntimeCodexHomeDependencies,
): Promise<void> {
  const realpathImpl = dependencies.realpathPath ?? ((path: string) => realpath(path));
  const inspect = dependencies.inspectProcess
    ?? ((pid, runtimePlatform, runtimeEnv) => defaultInspectProcess(pid, runtimePlatform, runtimeEnv, realpathImpl));
  const observation = await inspect(record.pid, platform, env);
  if (!observation) return;
  if (!processObservationMatchesRecord(record, observation, platform)) return;
  if (!(await executablePathIsUnderRuntimeHomeReleases(
    observation.executablePath,
    runtimeCodexHome,
    platform,
    realpathImpl,
  ))) return;

  const stillVerified = async (): Promise<boolean> => {
    try {
      const latest = await inspect(record.pid, platform, env);
      if (!latest || !processObservationMatchesRecord(record, latest, platform)) return false;
      return await executablePathIsUnderRuntimeHomeReleases(
        latest.executablePath,
        runtimeCodexHome,
        platform,
        realpathImpl,
      );
    } catch {
      return false;
    }
  };

  await terminateVerifiedUpdaterProcess(record.pid, stillVerified, dependencies);
}

export async function coordinateRuntimeCodexHomeShutdown(
  runtimeCodexHome: string,
  dependencies: CleanupRuntimeCodexHomeDependencies = {},
): Promise<void> {
  const platform = dependencies.platform ?? process.platform;
  const env = dependencies.env ?? process.env;
  const stopManagedCodexDaemon = dependencies.stopManagedCodexDaemon ?? defaultStopManagedCodexDaemon;
  try {
    await stopManagedCodexDaemon(runtimeCodexHome, env, platform);
  } catch {
    // Best effort: shutdown coordination must not block persistence recovery or removal.
  }

  const readFileText = dependencies.readFileText ?? ((path: string) => readFile(path, "utf8"));
  const seenPids = new Set<number>();
  for (const pidFileName of CODEX_DAEMON_UPDATER_PID_FILES) {
    const pidPath = join(runtimeCodexHome, CODEX_DAEMON_STATE_DIR_NAME, pidFileName);
    let raw: string;
    try {
      raw = await readFileText(pidPath);
    } catch {
      continue;
    }
    const record = parseUpdaterPidRecord(raw);
    if (!record || seenPids.has(record.pid)) continue;
    seenPids.add(record.pid);
    try {
      await cleanupRemainingVerifiedUpdater(record, runtimeCodexHome, platform, env, dependencies);
    } catch {
      // Best effort: an unverified or inaccessible process must not be terminated.
    }
  }
}

function isRetriableWindowsRemoveError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" && WINDOWS_RETRIABLE_REMOVE_CODES.has(code);
}

export async function removeRuntimeCodexHomeForCleanup(
  runtimeCodexHome: string,
  dependencies: CleanupRuntimeCodexHomeDependencies = {},
): Promise<void> {
  const platform = dependencies.platform ?? process.platform;
  const removeDirectory = dependencies.removeDirectory
    ?? ((path: string, options: { recursive: true; force: true }) => rm(path, options));
  const sleep = dependencies.sleep ?? defaultSleep;

  if (platform !== "win32") {
    await removeDirectory(runtimeCodexHome, { recursive: true, force: true });
    return;
  }

  for (let attempt = 0; attempt <= WINDOWS_REMOVE_MAX_RETRIES; attempt += 1) {
    try {
      await removeDirectory(runtimeCodexHome, { recursive: true, force: true });
      return;
    } catch (error) {
      if (attempt === WINDOWS_REMOVE_MAX_RETRIES || !isRetriableWindowsRemoveError(error)) {
        throw error;
      }
      await sleep(WINDOWS_REMOVE_RETRY_DELAY_MS * (attempt + 1));
    }
  }
}
