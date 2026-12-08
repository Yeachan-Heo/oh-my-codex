import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { constants, existsSync, type Stats } from "node:fs";
import { access, lstat, mkdir, open, readFile, readdir, readlink, realpath, rename, rm, rmdir, stat, writeFile } from "node:fs/promises";
import { hostname } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { nativeHookClaimJournalPath } from "../cli/native-hook-claim-journal.js";
import { syncRegularFile } from "../utils/file-durability.js";
import { canonicalizeComparablePath } from "../utils/paths.js";

const CONFIG_SIDECAR_PREFIX = ".omx-config-";
const LOCK_WAIT_MS = 10_000;
const currentHost = hostname();
const execFileAsync = promisify(execFile);

export function isCodexConfigSidecar(name: string): boolean {
  return name.startsWith(CONFIG_SIDECAR_PREFIX);
}

function configLockPath(configPath: string): string {
  return join(dirname(configPath), `${CONFIG_SIDECAR_PREFIX}${basename(configPath)}.lock`);
}

function errorCode(error: unknown): string | undefined {
  return (error as NodeJS.ErrnoException).code;
}

async function configStat(path: string): Promise<Stats | null> {
  try {
    return await lstat(path);
  } catch (error) {
    if (errorCode(error) === "ENOENT") return null;
    throw error;
  }
}

async function removeEmptyLock(path: string): Promise<void> {
  try {
    await rmdir(path);
  } catch (error) {
    if (!["ENOENT", "ENOTEMPTY", "EEXIST"].includes(errorCode(error) ?? "")) throw error;
  }
}

function localProcessIsDead(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return errorCode(error) === "ESRCH";
  }
}

// A held lock directory is nonempty. A reaper only removes the dead owner's
// unique entry, so neither rmdir nor a competing rename can evict a successor.
async function reapCodexConfigLock(path: string): Promise<void> {
  try {
    const entries = await readdir(path);
    if (entries.length === 1) {
      const owner = entries[0];
      const pid = Number(/^([1-9]\d*)-[0-9a-f-]{36}$/.exec(owner)?.[1]);
      if (!Number.isSafeInteger(pid) || pid > 0x7fffffff || !localProcessIsDead(pid)) return;
      const ownerDirectory = join(path, owner);
      if (!(await configStat(ownerDirectory))?.isDirectory()) return;
      const hostFile = join(ownerDirectory, "host");
      const hostStat = await configStat(hostFile);
      if (!hostStat?.isFile() || hostStat.size !== Buffer.byteLength(currentHost)) return;
      if (await readFile(hostFile, "utf8") !== currentHost) return;
      await rm(ownerDirectory, { recursive: true, force: true });
    } else if (entries.length !== 0) {
      return;
    }
    await removeEmptyLock(path);
  } catch (error) {
    if (errorCode(error) !== "ENOENT") throw error;
  }
}

async function releaseCodexConfigLock(lockPath: string, ownerDirectory: string): Promise<void> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await rm(ownerDirectory, { recursive: true, force: true });
      await removeEmptyLock(lockPath);
      return;
    } catch (error) {
      if (attempt === 3) {
        console.warn(`[omx] Could not release Codex config lock ${lockPath}: ${String(error)}`);
        return;
      }
      await delay(25);
    }
  }
}

export async function withCodexConfigLock<T>(configPath: string, operation: (ownerDirectory: string) => Promise<T>): Promise<T> {
  const directory = dirname(configPath);
  const parent = await lstat(directory);
  if (!parent.isDirectory()) {
    throw new Error(`Refusing config transaction: ancestor ${directory} is a symbolic link or is not a directory.`);
  }
  const lockPath = configLockPath(join(await realpath(directory), basename(configPath)));
  const owner = `${process.pid}-${randomUUID()}`;
  const pending = lockPath + "-" + owner;
  const ownerDirectory = join(lockPath, owner);
  await mkdir(pending, { mode: 0o700 });
  const deadline = performance.now() + LOCK_WAIT_MS;
  let acquired = false;
  try {
    const pendingOwner = join(pending, owner);
    await mkdir(pendingOwner, { mode: 0o700 });
    await writeFile(join(pendingOwner, "host"), currentHost, { flag: "wx", mode: 0o600 });
    for (;;) {
      try {
        await rename(pending, lockPath);
        acquired = true;
        break;
      } catch (error) {
        const code = errorCode(error);
        // Windows can report access denied when the destination directory exists.
        if (code !== "ENOTEMPTY" && code !== "EEXIST" &&
          !(process.platform === "win32" && (code === "EPERM" || code === "EACCES"))) throw error;
        const existing = await configStat(lockPath);
        if (existing && !existing.isDirectory()) throw new Error(`Unsafe Codex config lock: ${lockPath}`);
        if (existing) await reapCodexConfigLock(lockPath);
        if (performance.now() >= deadline) throw new Error(`Timed out waiting for Codex config lock: ${lockPath}`);
        await delay(25);
      }
    }
    return await operation(ownerDirectory);
  } finally {
    if (acquired) await releaseCodexConfigLock(lockPath, ownerDirectory);
    else await rm(pending, { recursive: true, force: true });
  }
}

interface ConfigSnapshot {
  bytes: Buffer;
  stat: Stats;
}

function sameFileState(a: Stats, b: Stats): boolean {
  return a.dev === b.dev && a.ino === b.ino && a.nlink === b.nlink &&
    a.mode === b.mode && a.uid === b.uid && a.gid === b.gid &&
    a.size === b.size && a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs;
}

async function readConfigSnapshot(path: string): Promise<ConfigSnapshot | null> {
  const before = await configStat(path);
  if (!before) return null;
  if (!before.isFile()) {
    throw new Error(`Refusing to edit Codex config: expected a regular file at ${path}`);
  }
  const bytes = await readFile(path);
  const after = await configStat(path);
  if (!after || !sameFileState(before, after)) {
    throw new Error(`Codex config changed while reading ${path}`);
  }
  return { bytes, stat: after };
}

export async function readCodexConfig(path: string): Promise<string | null> {
  try {
    if (!(await stat(path)).isFile()) throw new Error(`Expected a regular Codex config file at ${path}`);
    return await readFile(path, "utf8");
  } catch (error) {
    if (errorCode(error) === "ENOENT") return null;
    throw error;
  }
}

// Setup can briefly park the referent while it holds the lock. Preserve the
// resolved target even during that gap so a config symlink shares the lock.
async function resolveCodexConfigTarget(path: string): Promise<string> {
  let target = path;
  const seen = new Set<string>();
  for (;;) {
    const parent = canonicalizeComparablePath(dirname(target));
    const canonical = join(parent, basename(target));
    if (seen.has(canonical)) throw new Error(`Symbolic link loop while resolving Codex config at ${path}`);
    seen.add(canonical);
    if (!(await configStat(canonical))?.isSymbolicLink()) return canonical;
    target = resolve(parent, await readlink(canonical));
  }
}

export async function updateCodexConfig(
  path: string,
  update: (content: string | null) => string | null,
): Promise<{ content: string | null; changed: boolean }> {
  const initial = await readCodexConfig(path);
  const target = await resolveCodexConfigTarget(path);
  const proposed = update(initial);
  if ((proposed === null || proposed === initial) && !existsSync(configLockPath(target))) {
    return { content: initial, changed: false };
  }

  return withCodexConfigLock(target, async (ownerDirectory) => {
    if (await resolveCodexConfigTarget(path) !== target) {
      throw new Error(`Codex config target changed at ${path}`);
    }
    const before = await readConfigSnapshot(target);
    const content = before?.bytes.toString("utf8") ?? null;
    const next = update(content);
    if (next === null || next === content) return { content, changed: false };
    if (existsSync(nativeHookClaimJournalPath(dirname(target)))) {
      throw new Error(`Codex config has a pending native-hook transaction at ${path}. Run omx setup or uninstall to recover it.`);
    }
    if (before && content !== null) {
      if (before.stat.nlink !== 1) throw new Error(`Refusing to replace hard-linked Codex config at ${target}`);
      if (!Buffer.from(content, "utf8").equals(before.bytes)) {
        throw new Error(`Refusing to edit Codex config with invalid UTF-8 at ${path}`);
      }
      await access(target, constants.W_OK);
    }

    const staging = join(ownerDirectory, "config.tmp");
    // POSIX cp -p carries the source ACL and ownership onto the private
    // stage. The mode alone would turn an ACL mask into owning-group bits.
    const copyMetadata = before !== null && process.platform !== "win32";
    if (copyMetadata) await execFileAsync("cp", ["-p", target, staging]);
    const handle = await open(staging, copyMetadata ? "r+" : "wx", 0o600);
    try {
      if (copyMetadata) {
        const temporary = await handle.stat();
        if (temporary.uid !== before.stat.uid || temporary.gid !== before.stat.gid) {
          throw new Error(`Could not preserve Codex config ownership at ${path}`);
        }
        await handle.truncate(0);
      }
      await handle.writeFile(next, "utf8");
      if (before) await handle.chmod(before.stat.mode & 0o7777);
      await syncRegularFile(handle);
    } finally {
      await handle.close();
    }

    // Best effort for editors outside the lock protocol. They can still
    // write between this check and rename.
    const current = await readConfigSnapshot(target);
    const matches = before && current
      ? sameFileState(before.stat, current.stat) && before.bytes.equals(current.bytes)
      : before === current;
    if (!matches || await resolveCodexConfigTarget(path) !== target) {
      throw new Error(`Codex config changed before publication at ${path}`);
    }
    await rename(staging, target);
    return { content: next, changed: true };
  });
}
