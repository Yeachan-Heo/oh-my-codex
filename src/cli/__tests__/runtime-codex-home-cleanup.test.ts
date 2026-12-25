import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { chmod, copyFile, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { delimiter, join } from "node:path";
import { tmpdir } from "node:os";
import { cleanupRuntimeCodexHome } from "../index.js";
import type {
  CleanupRuntimeCodexHomeDependencies,
  RuntimeCodexHomeProcessObservation,
} from "../runtime-codex-home-shutdown.js";

const temporaryRoots: string[] = [];
const children: ChildProcess[] = [];
const linuxSleepPath = ["/usr/bin/sleep", "/bin/sleep"].find((path) => existsSync(path));

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  temporaryRoots.push(dir);
  return dir;
}

function trackChild(child: ChildProcess): ChildProcess {
  children.push(child);
  return child;
}

function waitForExit(child: ChildProcess, timeoutMs = 5_000): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`child process ${child.pid ?? "unknown"} did not exit`));
    }, timeoutMs);
    child.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

function waitForChildSpawn(child: ChildProcess): Promise<void> {
  if (child.pid !== undefined) return Promise.resolve();
  return new Promise((resolve, reject) => {
    child.once("spawn", () => resolve());
    child.once("error", reject);
  });
}

async function waitForProcessExecutable(pid: number, expectedPath: string): Promise<void> {
  const deadline = Date.now() + 2_000;
  while (Date.now() < deadline) {
    try {
      if (await realpath(`/proc/${pid}/exe`) === expectedPath) return;
    } catch {
      // Process may not have completed exec yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`process ${pid} did not execute ${expectedPath}`);
}

function withPath(env: NodeJS.ProcessEnv, binDir: string): NodeJS.ProcessEnv {
  const pathValue = `${binDir}${delimiter}${env.PATH ?? env.Path ?? ""}`;
  const next: NodeJS.ProcessEnv = { ...env, PATH: pathValue };
  if (process.platform === "win32" || "Path" in next) next.Path = pathValue;
  return next;
}

async function installFakeCodex(wd: string, binDir: string): Promise<{ logPath: string }> {
  await mkdir(binDir, { recursive: true });
  const scriptPath = join(wd, "fake-codex.mjs");
  const logPath = join(wd, "fake-codex.log");
  await writeFile(scriptPath, [
    'import { appendFileSync, existsSync, readFileSync } from "node:fs";',
    'import { join } from "node:path";',
    'const codexHome = process.env.CODEX_HOME;',
    'const logPath = process.env.FAKE_CODEX_LOG;',
    'if (logPath) appendFileSync(logPath, JSON.stringify({ argv: process.argv.slice(2), codexHome: codexHome ?? null }) + "\\n");',
    'if (codexHome) {',
    '  const targetPath = join(codexHome, "stop-target.pid");',
    '  if (existsSync(targetPath)) {',
    '    const pid = Number(readFileSync(targetPath, "utf8").trim());',
    '    if (Number.isSafeInteger(pid) && pid > 0) {',
    '      try { process.kill(pid, "SIGTERM"); } catch {}',
    '    }',
    '  }',
    '}',
    '',
  ].join("\n"));
  const posixWrapper = join(binDir, "codex");
  await writeFile(posixWrapper, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(scriptPath)} "$@"\n`);
  await chmod(posixWrapper, 0o755);
  const windowsWrapper = join(binDir, "codex.cmd");
  await writeFile(windowsWrapper, `@echo off\r\n"${process.execPath}" "${scriptPath}" %*\r\n`);
  return { logPath };
}

async function createSleepingNodeProcess(): Promise<ChildProcess> {
  const child = trackChild(spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], {
    stdio: "ignore",
    windowsHide: true,
  }));
  await waitForChildSpawn(child);
  return child;
}

function assertChildAlive(child: ChildProcess): void {
  assert.notEqual(child.pid, undefined);
  assert.equal(child.exitCode, null);
  process.kill(child.pid!, 0);
}

afterEach(async () => {
  for (const child of children.splice(0)) {
    if (child.exitCode === null && child.signalCode === null) {
      try { child.kill("SIGKILL"); } catch {}
      await waitForExit(child, 2_000).catch(() => undefined);
    }
  }
  await Promise.all(temporaryRoots.splice(0).map((root) =>
    rm(root, { recursive: true, force: true }).catch(() => undefined)));
});

describe("disposable runtime CODEX_HOME cleanup coordination", () => {
  it("stops only the managed daemon for the disposable home through Codex", async () => {
    const wd = await makeTempDir("omx-runtime-cleanup-daemon-");
    const binDir = join(wd, "bin");
    const { logPath } = await installFakeCodex(wd, binDir);
    const runtimeHome = join(wd, "runtime-home");
    const sharedHome = join(wd, "shared-home");
    await mkdir(join(runtimeHome, "app-server-daemon"), { recursive: true });
    await mkdir(sharedHome, { recursive: true });
    const runtimeDaemon = await createSleepingNodeProcess();
    const sharedDaemon = await createSleepingNodeProcess();
    await writeFile(join(runtimeHome, "stop-target.pid"), String(runtimeDaemon.pid));
    await writeFile(join(sharedHome, "stop-target.pid"), String(sharedDaemon.pid));
    const runtimeExit = waitForExit(runtimeDaemon);

    await cleanupRuntimeCodexHome(runtimeHome, undefined, {
      env: {
        ...withPath(process.env, binDir),
        CODEX_HOME: sharedHome,
        FAKE_CODEX_LOG: logPath,
      },
    });

    await runtimeExit;
    assertChildAlive(sharedDaemon);
    assert.equal(existsSync(runtimeHome), false);
    const entries = (await readFile(logPath, "utf8"))
      .trim()
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line) => JSON.parse(line) as { argv: string[]; codexHome: string | null });
    assert.deepEqual(entries, [
      { argv: ["app-server", "daemon", "stop"], codexHome: runtimeHome },
    ]);
  });

  it("coordinates shutdown before persisting runtime history and removing the home", async () => {
    const wd = await makeTempDir("omx-runtime-cleanup-order-");
    const runtimeHome = join(wd, "runtime-home");
    const projectCodexHome = join(wd, "project-codex-home");
    const runtimeHistory = '{"session_id":"runtime-order"}\n';
    const projectHistory = join(projectCodexHome, "history.jsonl");
    await mkdir(runtimeHome, { recursive: true });
    await mkdir(projectCodexHome, { recursive: true });
    await writeFile(join(runtimeHome, "history.jsonl"), runtimeHistory);

    const events: string[] = [];
    await cleanupRuntimeCodexHome(runtimeHome, projectCodexHome, {
      stopManagedCodexDaemon: async (home) => {
        assert.equal(home, runtimeHome);
        assert.equal(existsSync(projectHistory), false, "shutdown must precede history persistence");
        events.push("shutdown");
      },
      removeDirectory: async (path, options) => {
        assert.equal(await readFile(projectHistory, "utf8"), runtimeHistory, "removal must follow persistence");
        events.push("remove");
        await rm(path, options);
      },
    });

    assert.deepEqual(events, ["shutdown", "remove"]);
    assert.equal(await readFile(projectHistory, "utf8"), runtimeHistory);
    assert.equal(existsSync(runtimeHome), false);
  });

  it("retains the runtime home for recovery when history persistence is incomplete", async () => {
    const wd = await makeTempDir("omx-runtime-cleanup-recovery-");
    const runtimeHome = join(wd, "runtime-home");
    const projectCodexHome = join(wd, "project-codex-home");
    const projectHistory = join(projectCodexHome, "history.jsonl");
    const runtimeHistory = '{"session_id":"recoverable"}\n';
    await mkdir(join(runtimeHome, "app-server-daemon"), { recursive: true });
    await mkdir(projectCodexHome, { recursive: true });
    await writeFile(join(runtimeHome, "history.jsonl"), runtimeHistory);
    await symlink(join(projectCodexHome, "missing-history.jsonl"), projectHistory, "file");

    let shutdownCalls = 0;
    const dependencies: CleanupRuntimeCodexHomeDependencies = {
      stopManagedCodexDaemon: async () => {
        shutdownCalls += 1;
      },
    };
    await cleanupRuntimeCodexHome(runtimeHome, projectCodexHome, dependencies);

    assert.equal(shutdownCalls, 1);
    assert.equal(existsSync(runtimeHome), true);
    assert.equal(await readFile(join(runtimeHome, "history.jsonl"), "utf8"), runtimeHistory);

    await rm(projectHistory);
    await cleanupRuntimeCodexHome(runtimeHome, projectCodexHome, dependencies);
    assert.equal(shutdownCalls, 2);
    assert.equal(await readFile(projectHistory, "utf8"), runtimeHistory);
    assert.equal(existsSync(runtimeHome), false);
  });

  it("bounds Windows removal retries to five after the initial attempt", async () => {
    const wd = await makeTempDir("omx-runtime-cleanup-retries-");
    const runtimeHome = join(wd, "runtime-home");
    await mkdir(runtimeHome, { recursive: true });
    await writeFile(join(runtimeHome, "sentinel"), "retry");

    let attempts = 0;
    await cleanupRuntimeCodexHome(runtimeHome, undefined, {
      platform: "win32",
      stopManagedCodexDaemon: async () => {},
      sleep: async () => {},
      removeDirectory: async (path, options) => {
        attempts += 1;
        if (attempts <= 5) {
          throw Object.assign(new Error("resource busy or locked"), { code: "EBUSY" });
        }
        await rm(path, options);
      },
    });

    assert.equal(attempts, 6);
    assert.equal(existsSync(runtimeHome), false);
  });

  it("fails after five bounded Windows removal retries and retains the home", async () => {
    const wd = await makeTempDir("omx-runtime-cleanup-retries-exhausted-");
    const runtimeHome = join(wd, "runtime-home");
    await mkdir(runtimeHome, { recursive: true });

    let attempts = 0;
    await assert.rejects(
      () => cleanupRuntimeCodexHome(runtimeHome, undefined, {
        platform: "win32",
        stopManagedCodexDaemon: async () => {},
        sleep: async () => {},
        removeDirectory: async () => {
          attempts += 1;
          throw Object.assign(new Error("resource busy or locked"), { code: "EBUSY" });
        },
      }),
      /resource busy or locked/,
    );
    assert.equal(attempts, 6);
    assert.equal(existsSync(runtimeHome), true);
  });

  it("does not retry removal failures on non-Windows platforms", async () => {
    const wd = await makeTempDir("omx-runtime-cleanup-nonwindows-");
    const runtimeHome = join(wd, "runtime-home");
    await mkdir(runtimeHome, { recursive: true });

    let attempts = 0;
    await assert.rejects(
      () => cleanupRuntimeCodexHome(runtimeHome, undefined, {
        platform: "linux",
        stopManagedCodexDaemon: async () => {},
        sleep: async () => {},
        removeDirectory: async () => {
          attempts += 1;
          throw Object.assign(new Error("resource busy or locked"), { code: "EBUSY" });
        },
      }),
      /resource busy or locked/,
    );
    assert.equal(attempts, 1);
  });

  it("terminates a Windows updater only when creation time and release path both match", async () => {
    const wd = await makeTempDir("omx-runtime-cleanup-windows-updater-");
    const runtimeHome = join(wd, "runtime-home");
    const releasesBin = join(
      runtimeHome,
      "packages",
      "app-server-daemon",
      "releases",
      "0.180.0-x86_64-pc-windows-msvc",
      "bin",
    );
    await mkdir(join(runtimeHome, "app-server-daemon"), { recursive: true });
    await mkdir(releasesBin, { recursive: true });
    const executablePath = join(releasesBin, "codex.exe");
    await writeFile(executablePath, "fake-windows-codex");
    const expectedStartTime = "134000000000000000";
    const updaterPid = 424242;
    await writeFile(
      join(runtimeHome, "app-server-daemon", "daemon-updater.pid"),
      JSON.stringify({ pid: updaterPid, processStartTime: expectedStartTime }),
    );

    let alive = true;
    const terminated: Array<{ pid: number; signal: NodeJS.Signals }> = [];
    const observation: RuntimeCodexHomeProcessObservation = {
      pid: updaterPid,
      processStartTime: expectedStartTime,
      executablePath,
    };
    await cleanupRuntimeCodexHome(runtimeHome, undefined, {
      platform: "win32",
      stopManagedCodexDaemon: async () => {},
      inspectProcess: () => observation,
      terminateProcess: (pid, signal) => {
        terminated.push({ pid, signal });
        alive = false;
      },
      isProcessAlive: () => alive,
      sleep: async () => {},
    });

    assert.deepEqual(terminated, [{ pid: updaterPid, signal: "SIGTERM" }]);
    assert.equal(alive, false);
    assert.equal(existsSync(runtimeHome), false);
  });

  it("waits for a verified Windows updater to exit before removing the home", async () => {
    const wd = await makeTempDir("omx-runtime-cleanup-windows-updater-wait-");
    const runtimeHome = join(wd, "runtime-home");
    const releasesBin = join(
      runtimeHome,
      "packages",
      "app-server-daemon",
      "releases",
      "0.180.0-x86_64-pc-windows-msvc",
      "bin",
    );
    await mkdir(join(runtimeHome, "app-server-daemon"), { recursive: true });
    await mkdir(releasesBin, { recursive: true });
    const executablePath = join(releasesBin, "codex.exe");
    await writeFile(executablePath, "fake-windows-codex");
    const expectedStartTime = "134000000000000003";
    const updaterPid = 424245;
    await writeFile(
      join(runtimeHome, "app-server-daemon", "daemon-updater.pid"),
      JSON.stringify({ pid: updaterPid, processStartTime: expectedStartTime }),
    );

    const terminated: Array<{ pid: number; signal: NodeJS.Signals }> = [];
    let aliveChecksAfterTerminate = 0;
    let exited = false;
    let sleepCalls = 0;
    await cleanupRuntimeCodexHome(runtimeHome, undefined, {
      platform: "win32",
      stopManagedCodexDaemon: async () => {},
      inspectProcess: () => ({
        pid: updaterPid,
        processStartTime: expectedStartTime,
        executablePath,
      }),
      terminateProcess: (pid, signal) => {
        terminated.push({ pid, signal });
      },
      isProcessAlive: () => {
        if (terminated.length === 0) return true;
        aliveChecksAfterTerminate += 1;
        if (aliveChecksAfterTerminate >= 4) exited = true;
        return !exited;
      },
      sleep: async () => {
        sleepCalls += 1;
      },
      removeDirectory: async (path, options) => {
        assert.equal(exited, true, "removal must wait for the updater to exit");
        await rm(path, options);
      },
    });

    assert.deepEqual(terminated, [{ pid: updaterPid, signal: "SIGTERM" }]);
    assert.ok(sleepCalls >= 2);
    assert.equal(existsSync(runtimeHome), false);
  });

  it("does not terminate a Windows updater with a mismatched creation time", async () => {
    const wd = await makeTempDir("omx-runtime-cleanup-windows-start-mismatch-");
    const runtimeHome = join(wd, "runtime-home");
    const releasesBin = join(
      runtimeHome,
      "packages",
      "app-server-daemon",
      "releases",
      "0.180.0-x86_64-pc-windows-msvc",
      "bin",
    );
    await mkdir(join(runtimeHome, "app-server-daemon"), { recursive: true });
    await mkdir(releasesBin, { recursive: true });
    const executablePath = join(releasesBin, "codex.exe");
    await writeFile(executablePath, "fake-windows-codex");
    const updaterPid = 424243;
    await writeFile(
      join(runtimeHome, "app-server-daemon", "daemon-updater.pid"),
      JSON.stringify({ pid: updaterPid, processStartTime: "134000000000000000" }),
    );

    let alive = true;
    const terminated: number[] = [];
    await cleanupRuntimeCodexHome(runtimeHome, undefined, {
      platform: "win32",
      stopManagedCodexDaemon: async () => {},
      inspectProcess: () => ({
        pid: updaterPid,
        processStartTime: "134000000000000001",
        executablePath,
      }),
      terminateProcess: (pid) => {
        terminated.push(pid);
        alive = false;
      },
      isProcessAlive: () => alive,
      sleep: async () => {},
    });

    assert.deepEqual(terminated, []);
    assert.equal(alive, true);
    assert.equal(existsSync(runtimeHome), false);
  });

  it("does not terminate a Windows updater whose executable is outside the runtime home releases", async () => {
    const wd = await makeTempDir("omx-runtime-cleanup-windows-path-mismatch-");
    const runtimeHome = join(wd, "runtime-home");
    const otherHome = join(wd, "other-home");
    await mkdir(join(runtimeHome, "app-server-daemon"), { recursive: true });
    await mkdir(join(runtimeHome, "packages", "app-server-daemon", "releases", "current", "bin"), { recursive: true });
    const otherExecutable = join(
      otherHome,
      "packages",
      "app-server-daemon",
      "releases",
      "0.180.0-x86_64-pc-windows-msvc",
      "bin",
      "codex.exe",
    );
    await mkdir(join(otherHome, "packages", "app-server-daemon", "releases", "0.180.0-x86_64-pc-windows-msvc", "bin"), { recursive: true });
    await writeFile(otherExecutable, "unrelated-codex");
    const expectedStartTime = "134000000000000002";
    const updaterPid = 424244;
    await writeFile(
      join(runtimeHome, "app-server-daemon", "daemon-updater.pid"),
      JSON.stringify({ pid: updaterPid, processStartTime: expectedStartTime }),
    );

    let alive = true;
    const terminated: number[] = [];
    await cleanupRuntimeCodexHome(runtimeHome, undefined, {
      platform: "win32",
      stopManagedCodexDaemon: async () => {},
      inspectProcess: () => ({
        pid: updaterPid,
        processStartTime: expectedStartTime,
        executablePath: otherExecutable,
      }),
      terminateProcess: (pid) => {
        terminated.push(pid);
        alive = false;
      },
      isProcessAlive: () => alive,
      sleep: async () => {},
    });

    assert.deepEqual(terminated, []);
    assert.equal(alive, true);
    assert.equal(existsSync(runtimeHome), false);
  });

  it("verifies and terminates a real Linux updater process under the runtime home releases", {
    skip: process.platform !== "linux" || !linuxSleepPath,
  }, async () => {
    const sleepPath = linuxSleepPath;
    if (!sleepPath) return;
    const wd = await makeTempDir("omx-runtime-cleanup-linux-updater-");
    const runtimeHome = join(wd, "runtime-home");
    const releasesBin = join(
      runtimeHome,
      "packages",
      "app-server-daemon",
      "releases",
      "0.180.0-x86_64-unknown-linux-gnu",
      "bin",
    );
    await mkdir(join(runtimeHome, "app-server-daemon"), { recursive: true });
    await mkdir(releasesBin, { recursive: true });
    // Keep the applet's own basename: multicall sleep implementations (uutils/busybox)
    // dispatch on argv[0] and exit immediately when copied under another name.
    const executablePath = join(releasesBin, "sleep");
    await copyFile(sleepPath, executablePath);
    await chmod(executablePath, 0o755);
    const child = trackChild(spawn(executablePath, ["30"], { stdio: "ignore" }));
    await waitForChildSpawn(child);
    await waitForProcessExecutable(child.pid!, executablePath);

    const detailsResult = spawnSync("ps", ["-p", String(child.pid), "-o", "stat=", "-o", "lstart="], {
      encoding: "utf-8",
    });
    assert.equal(detailsResult.status, 0);
    const details = detailsResult.stdout.trim();
    const detailsMatch = details.match(/^(\S+)\s+(.+)$/);
    assert.ok(detailsMatch);
    const processStartTime = detailsMatch[2]!.trim();
    const [statContent, bootId] = await Promise.all([
      readFile(`/proc/${child.pid}/stat`, "utf8"),
      readFile("/proc/sys/kernel/random/boot_id", "utf8"),
    ]);
    const close = statContent.lastIndexOf(")");
    assert.ok(close >= 0);
    const startTicks = statContent.slice(close + 1).trim().split(/\s+/)[19]!;
    assert.match(startTicks, /^\d+$/);
    await writeFile(
      join(runtimeHome, "app-server-daemon", "daemon-updater.pid"),
      JSON.stringify({
        pid: child.pid,
        processStartTime,
        processIdentity: { bootId: bootId.trim(), startTicks: Number(startTicks) },
      }),
    );
    const childExit = waitForExit(child);

    await cleanupRuntimeCodexHome(runtimeHome, undefined, {
      stopManagedCodexDaemon: async () => {},
    });

    await childExit;
    assert.equal(existsSync(runtimeHome), false);
  });

  it("keeps an unrelated Linux process running when its executable is outside the releases directory", {
    skip: process.platform !== "linux" || !linuxSleepPath,
  }, async () => {
    const sleepPath = linuxSleepPath;
    if (!sleepPath) return;
    const wd = await makeTempDir("omx-runtime-cleanup-linux-unrelated-");
    const runtimeHome = join(wd, "runtime-home");
    await mkdir(join(runtimeHome, "app-server-daemon"), { recursive: true });
    await mkdir(join(runtimeHome, "packages", "app-server-daemon", "releases", "current", "bin"), { recursive: true });
    const child = trackChild(spawn(sleepPath, ["30"], { stdio: "ignore" }));
    await waitForChildSpawn(child);
    const detailsResult = spawnSync("ps", ["-p", String(child.pid), "-o", "stat=", "-o", "lstart="], {
      encoding: "utf-8",
    });
    assert.equal(detailsResult.status, 0);
    const detailsMatch = detailsResult.stdout.trim().match(/^(\S+)\s+(.+)$/);
    assert.ok(detailsMatch);
    await writeFile(
      join(runtimeHome, "app-server-daemon", "daemon-updater.pid"),
      JSON.stringify({
        pid: child.pid,
        processStartTime: detailsMatch[2]!.trim(),
      }),
    );

    await cleanupRuntimeCodexHome(runtimeHome, undefined, {
      stopManagedCodexDaemon: async () => {},
    });

    assertChildAlive(child);
    assert.equal(existsSync(runtimeHome), false);
  });
});
