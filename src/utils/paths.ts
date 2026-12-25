/**
 * Path utilities for oh-my-codex
 * Resolves Codex CLI config, skills, prompts, and state directories
 */

import { createHash } from "crypto";
import { existsSync, realpathSync } from "fs";
import { readdir, readFile, realpath } from "fs/promises";
import { basename, dirname, isAbsolute, join, resolve } from "path";
import { homedir, tmpdir } from "os";
import { fileURLToPath } from "url";

/** Codex CLI home directory (~/.codex/) */
export function codexHome(): string {
  return process.env.CODEX_HOME || join(homedir(), ".codex");
}

export const OMX_ENTRY_PATH_ENV = "OMX_ENTRY_PATH";
export const OMX_STARTUP_CWD_ENV = "OMX_STARTUP_CWD";

export function resolveOmxRootCandidate(raw?: string): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  return isAbsolute(trimmed) ? trimmed : resolve(trimmed);
}

/** Optional override root for OMX runtime files. */
export function omxRoot(projectRoot?: string): string {
  const override =
    resolveOmxRootCandidate(process.env.OMX_ROOT)
    ?? resolveOmxRootCandidate(process.env.OMX_STATE_ROOT);
  if (override) return join(override, ".omx");
  return join(projectRoot || process.cwd(), ".omx");
}

export const RUNTIME_CODEX_HOME_DIR_NAMES = ["codex-home", "ch"] as const;
export type RuntimeCodexHomeDirName = (typeof RUNTIME_CODEX_HOME_DIR_NAMES)[number];

/** Path recorded by Codex's managed app-server under CODEX_HOME. */
export const APP_SERVER_CONTROL_SOCKET_RELATIVE_PATH = join(
  "app-server-control",
  "app-server-control.sock",
);

/** sockaddr_un sun_path is 108 bytes including the NUL terminator. */
export const WINDOWS_UNIX_SOCKET_PATH_LIMIT_BYTES = 108;

export function runtimeCodexHomeSocketPath(runtimeCodexHome: string): string {
  return join(runtimeCodexHome, APP_SERVER_CONTROL_SOCKET_RELATIVE_PATH);
}

export interface RuntimeCodexHomePathOptions {
  platform?: NodeJS.Platform;
  socketPathLimitBytes?: number;
}

const RUNTIME_CODEX_HOME_FALLBACK_PREFIX = "omx-rh-";
const RUNTIME_CODEX_HOME_FALLBACK_HASH_LENGTHS = [16, 12, 8] as const;

function fallbackRuntimeCodexHomeLayouts(runtimeRoot: string, sessionId: string): string[] {
  const digest = createHash("sha256")
    .update(`${resolve(runtimeRoot)}\0${sessionId}`, "utf8")
    .digest("hex");
  const fallbackRoot = tmpdir();
  return RUNTIME_CODEX_HOME_FALLBACK_HASH_LENGTHS.map((length) =>
    join(fallbackRoot, `${RUNTIME_CODEX_HOME_FALLBACK_PREFIX}${digest.slice(0, length)}`),
  );
}

export function selectRuntimeCodexHomePath(
  cwd: string,
  sessionId: string,
  options: RuntimeCodexHomePathOptions = {},
): string {
  const runtimeRoot = join(omxRoot(cwd), "runtime");
  const layouts = RUNTIME_CODEX_HOME_DIR_NAMES.map((name) => join(runtimeRoot, name, sessionId));
  const platform = options.platform ?? process.platform;
  if (platform !== "win32") return layouts[0];

  const limit = options.socketPathLimitBytes ?? WINDOWS_UNIX_SOCKET_PATH_LIMIT_BYTES;
  const candidates = [...layouts, ...fallbackRuntimeCodexHomeLayouts(runtimeRoot, sessionId)];
  for (const candidate of candidates) {
    const socketPath = runtimeCodexHomeSocketPath(candidate);
    if (Buffer.byteLength(socketPath, "utf8") < limit) return candidate;
  }

  const attempts = candidates
    .map((candidate) => {
      const socketPath = runtimeCodexHomeSocketPath(candidate);
      return `${socketPath} (${Buffer.byteLength(socketPath, "utf8")} bytes)`;
    })
    .join("; ");
  throw new Error(
    `[omx] Windows managed app-server socket path exceeds the ${limit}-byte SUN_LEN limit: ${attempts}. ` +
      "Set OMX_ROOT or TMP/TEMP to a shorter directory, or move the checkout to a shorter path.",
  );
}


function resolveLauncherPath(rawPath: string, baseCwd: string): string {
  const absolutePath = isAbsolute(rawPath) ? rawPath : resolve(baseCwd, rawPath);
  if (!existsSync(absolutePath)) return absolutePath;
  try {
    return typeof realpathSync.native === "function"
      ? realpathSync.native(absolutePath)
      : realpathSync(absolutePath);
  } catch {
    return absolutePath;
  }
}

export function canonicalizeComparablePath(rawPath: string): string {
  const absolutePath = resolve(rawPath);
  let existingPath = absolutePath;
  const missingSegments: string[] = [];
  while (!existsSync(existingPath)) {
    const parent = dirname(existingPath);
    if (parent === existingPath) return absolutePath;
    missingSegments.unshift(basename(existingPath));
    existingPath = parent;
  }
  try {
    const canonicalExistingPath = typeof realpathSync.native === "function"
      ? realpathSync.native(existingPath)
      : realpathSync(existingPath);
    return resolve(canonicalExistingPath, ...missingSegments);
  } catch {
    return absolutePath;
  }
}

export function sameFilePath(leftPath: string, rightPath: string): boolean {
  return canonicalizeComparablePath(leftPath) === canonicalizeComparablePath(rightPath);
}

export function resolveOmxEntryPath(
  options: {
    argv1?: string | null;
    cwd?: string;
    env?: NodeJS.ProcessEnv;
  } = {},
): string | null {
  const { cwd = process.cwd(), env = process.env } = options;
  const hasExplicitArgv1 = Object.prototype.hasOwnProperty.call(options, "argv1");
  const argv1 = hasExplicitArgv1 ? options.argv1 : process.argv[1];
  const rawPath = typeof argv1 === "string" ? argv1.trim() : "";
  if (hasExplicitArgv1 && rawPath !== "") {
    const startupCwd = String(env[OMX_STARTUP_CWD_ENV] ?? "").trim() || cwd;
    return resolveLauncherPath(rawPath, startupCwd);
  }

  const fromEnv = String(env[OMX_ENTRY_PATH_ENV] ?? "").trim();
  if (fromEnv !== "") {
    const startupCwd = String(env[OMX_STARTUP_CWD_ENV] ?? "").trim() || cwd;
    return resolveLauncherPath(fromEnv, startupCwd);
  }

  if (rawPath === "") return null;

  const startupCwd = String(env[OMX_STARTUP_CWD_ENV] ?? "").trim() || cwd;
  return resolveLauncherPath(rawPath, startupCwd);
}

function isOmxCliEntryPath(value: string | null | undefined): boolean {
  if (typeof value !== "string") return false;
  const normalized = value.trim().replace(/\\/g, "/");
  return normalized.endsWith('/dist/cli/omx.js') || normalized.endsWith('/omx.js')
}

export function resolveOmxCliEntryPath(
  options: {
    argv1?: string | null;
    cwd?: string;
    env?: NodeJS.ProcessEnv;
    packageRootDir?: string;
  } = {},
): string | null {
  const entry = resolveOmxEntryPath(options);
  if (isOmxCliEntryPath(entry)) return entry;

  const packageRootDir = options.packageRootDir || packageRoot();
  const fallback = resolveLauncherPath(join(packageRootDir, 'dist', 'cli', 'omx.js'), options.cwd || process.cwd());
  return existsSync(fallback) ? fallback : entry;
}

export function rememberOmxLaunchContext(
  options: {
    argv1?: string | null;
    cwd?: string;
    env?: NodeJS.ProcessEnv;
  } = {},
): void {
  const { cwd = process.cwd(), env = process.env } = options;
  if (String(env[OMX_STARTUP_CWD_ENV] ?? "").trim() === "") {
    env[OMX_STARTUP_CWD_ENV] = cwd;
  }
  const hasExplicitArgv1 = Object.prototype.hasOwnProperty.call(options, "argv1");
  const explicitArgv1 = typeof options.argv1 === "string" ? options.argv1.trim() : "";
  if (String(env[OMX_ENTRY_PATH_ENV] ?? "").trim() !== "" && (!hasExplicitArgv1 || explicitArgv1 === "")) return;

  const resolved = hasExplicitArgv1
    ? resolveOmxEntryPath({
      argv1: options.argv1,
      cwd,
      env,
    })
    : resolveOmxEntryPath({
      cwd,
      env,
    });
  if (resolved) {
    env[OMX_ENTRY_PATH_ENV] = resolved;
  }
}

/** Codex config file path (~/.codex/config.toml) */
export function codexConfigPath(): string {
  return join(codexHome(), "config.toml");
}

/** Codex prompts directory (~/.codex/prompts/) */
export function codexPromptsDir(): string {
  return join(codexHome(), "prompts");
}

/** Codex native agents directory (~/.codex/agents/) */
export function codexAgentsDir(codexHomeDir?: string): string {
  return join(codexHomeDir || codexHome(), "agents");
}

/** Project-level Codex native agents directory (.codex/agents/) */
export function projectCodexAgentsDir(projectRoot?: string): string {
  return join(projectRoot || process.cwd(), ".codex", "agents");
}

/** User-level skills directory ($CODEX_HOME/skills, defaults to ~/.codex/skills/) */
export function userSkillsDir(): string {
  return join(codexHome(), "skills");
}

/** Project-level skills directory (.codex/skills/) */
export function projectSkillsDir(projectRoot?: string): string {
  return join(projectRoot || process.cwd(), ".codex", "skills");
}

/** Historical legacy user-level skills directory (~/.agents/skills/) */
export function legacyUserSkillsDir(): string {
  return join(homedir(), ".agents", "skills");
}

export type InstalledSkillScope = "project" | "user";

export interface InstalledSkillDirectory {
  name: string;
  path: string;
  scope: InstalledSkillScope;
}

export interface SkillRootOverlapReport {
  canonicalDir: string;
  legacyDir: string;
  canonicalExists: boolean;
  legacyExists: boolean;
  canonicalResolvedDir: string | null;
  legacyResolvedDir: string | null;
  sameResolvedTarget: boolean;
  canonicalSkillCount: number;
  legacySkillCount: number;
  overlappingSkillNames: string[];
  mismatchedSkillNames: string[];
}

async function readInstalledSkillsFromDir(
  dir: string,
  scope: InstalledSkillScope,
): Promise<InstalledSkillDirectory[]> {
  if (!existsSync(dir)) return [];

  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  return entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => ({
      name: entry.name,
      path: join(dir, entry.name),
      scope,
    }))
    .filter((entry) => existsSync(join(entry.path, "SKILL.md")))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Installed skill directories in scope-precedence order.
 * Project skills win over user-level skills with the same directory basename.
 */
export async function listInstalledSkillDirectories(
  projectRoot?: string,
): Promise<InstalledSkillDirectory[]> {
  const orderedDirs: Array<{ dir: string; scope: InstalledSkillScope }> = [
    { dir: projectSkillsDir(projectRoot), scope: "project" },
    { dir: userSkillsDir(), scope: "user" },
  ];

  const deduped: InstalledSkillDirectory[] = [];
  const seenNames = new Set<string>();

  for (const { dir, scope } of orderedDirs) {
    const skills = await readInstalledSkillsFromDir(dir, scope);
    for (const skill of skills) {
      if (seenNames.has(skill.name)) continue;
      seenNames.add(skill.name);
      deduped.push(skill);
    }
  }

  return deduped;
}

export async function detectLegacySkillRootOverlap(
  canonicalDir = userSkillsDir(),
  legacyDir = legacyUserSkillsDir(),
): Promise<SkillRootOverlapReport> {
  const canonicalExists = existsSync(canonicalDir);
  const legacyExists = existsSync(legacyDir);
  const [canonicalSkills, legacySkills, canonicalResolvedDir, legacyResolvedDir] = await Promise.all([
    readInstalledSkillsFromDir(canonicalDir, "user"),
    readInstalledSkillsFromDir(legacyDir, "user"),
    canonicalExists ? realpath(canonicalDir).catch(() => null) : Promise.resolve(null),
    legacyExists ? realpath(legacyDir).catch(() => null) : Promise.resolve(null),
  ]);

  const canonicalHashes = await hashSkillDirectory(canonicalSkills);
  const legacyHashes = await hashSkillDirectory(legacySkills);
  const canonicalNames = new Set(canonicalSkills.map((skill) => skill.name));
  const legacyNames = new Set(legacySkills.map((skill) => skill.name));
  const overlappingSkillNames = [...canonicalNames]
    .filter((name) => legacyNames.has(name))
    .sort((a, b) => a.localeCompare(b));
  const mismatchedSkillNames = overlappingSkillNames.filter(
    (name) => canonicalHashes.get(name) !== legacyHashes.get(name),
  );
  const sameResolvedTarget =
    canonicalResolvedDir !== null &&
    legacyResolvedDir !== null &&
    canonicalResolvedDir === legacyResolvedDir;

  return {
    canonicalDir,
    legacyDir,
    canonicalExists,
    legacyExists,
    canonicalResolvedDir,
    legacyResolvedDir,
    sameResolvedTarget,
    canonicalSkillCount: canonicalSkills.length,
    legacySkillCount: legacySkills.length,
    overlappingSkillNames,
    mismatchedSkillNames,
  };
}

async function hashSkillDirectory(
  skills: InstalledSkillDirectory[],
): Promise<Map<string, string>> {
  const hashes = new Map<string, string>();

  for (const skill of skills) {
    try {
      const content = await readFile(join(skill.path, "SKILL.md"), "utf-8");
      hashes.set(skill.name, createHash("sha256").update(content).digest("hex"));
    } catch {
      // Ignore unreadable SKILL.md files; existence is enough for overlap detection.
    }
  }

  return hashes;
}

/** oh-my-codex state directory (.omx/state/) */
export function omxStateDir(projectRoot?: string): string {
  return join(omxRoot(projectRoot), "state");
}

/** oh-my-codex project memory file (.omx/project-memory.json) */
export function omxProjectMemoryPath(projectRoot?: string): string {
  return join(omxRoot(projectRoot), "project-memory.json");
}

/** Repository-visible project memory file used as canonical startup context. */
export function canonicalProjectMemoryPath(projectRoot?: string): string {
  return join(projectRoot || process.cwd(), "project-memory.json");
}

/** CLI-compatible repository-local project memory file (.omx/project-memory.json). */
export function repoLocalProjectMemoryPath(projectRoot?: string): string {
  return join(projectRoot || process.cwd(), ".omx", "project-memory.json");
}

/**
 * Project memory read order for startup context.
 *
 * Keep the repository-visible root file first for existing SessionStart compatibility,
 * then include the CLI/MCP project-memory location before boxed OMX runtime memory.
 */
export function projectMemoryPathCandidates(projectRoot?: string): string[] {
  const candidates = [
    canonicalProjectMemoryPath(projectRoot),
    repoLocalProjectMemoryPath(projectRoot),
    omxProjectMemoryPath(projectRoot),
  ];
  return candidates.filter((path, index) => candidates.indexOf(path) === index);
}

/** First readable project memory path, preferring repository-visible canonical memory. */
export function resolveProjectMemoryPath(projectRoot?: string): string | null {
  for (const path of projectMemoryPathCandidates(projectRoot)) {
    if (existsSync(path)) return path;
  }
  return null;
}

/** oh-my-codex notepad file (.omx/notepad.md) */
export function omxNotepadPath(projectRoot?: string): string {
  return join(omxRoot(projectRoot), "notepad.md");
}

/** oh-my-codex wiki directory (repository-root omx_wiki/) */
export function omxWikiDir(projectRoot?: string): string {
  return join(projectRoot || process.cwd(), "omx_wiki");
}

/** Legacy project-local wiki directory used before wiki pages became repository-tracked. */
export function omxLegacyWikiDir(projectRoot?: string): string {
  return join(projectRoot || process.cwd(), ".omx", "wiki");
}

/** oh-my-codex plans directory (.omx/plans/) */
export function omxPlansDir(projectRoot?: string): string {
  return join(omxRoot(projectRoot), "plans");
}

/** oh-my-codex adapters directory (.omx/adapters/) */
export function omxAdaptersDir(projectRoot?: string): string {
  return join(omxRoot(projectRoot), "adapters");
}

/** oh-my-codex logs directory (.omx/logs/) */
export function omxLogsDir(projectRoot?: string): string {
  return join(omxRoot(projectRoot), "logs");
}

/** User-scope install/update stamp path ($CODEX_HOME/.omx/install-state.json) */
export function omxUserInstallStampPath(codexHomeDir?: string): string {
  return join(codexHomeDir || codexHome(), ".omx", "install-state.json");
}

/** Get the package root directory (where agents/, skills/, prompts/ live) */
export function packageRoot(): string {
  try {
    const __filename = fileURLToPath(import.meta.url);
    const __dirname = dirname(__filename);
    const candidate = join(__dirname, "..", "..");
    if (existsSync(join(candidate, "package.json"))) {
      return candidate;
    }
    const candidate2 = join(__dirname, "..");
    if (existsSync(join(candidate2, "package.json"))) {
      return candidate2;
    }
  } catch {
    // fall through to cwd fallback
  }
  return process.cwd();
}
