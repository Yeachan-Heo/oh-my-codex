import { existsSync, mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { parse as parseToml } from "@iarna/toml";
import { findGitLayout } from "../utils/git-layout.js";

export interface StateIsolationConfig {
  parent: string;
  sourcePath: string;
}

export interface StateIsolationConfigOptions {
  cwd: string;
  homeDir?: string;
}

export interface StateIsolationConfigCandidate {
  path: string;
  precedence: "project-omx" | "project-root" | "user";
}

type StateIsolationConfigReadResult =
  | { status: "missing" }
  | { status: "malformed" }
  | { status: "no-table" }
  | { status: "table"; table: Record<string, unknown> };

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function warningMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function extractStateIsolationTable(parsed: unknown): Record<string, unknown> | null {
  if (!isRecord(parsed) || !isRecord(parsed.omx) || !isRecord(parsed.omx.stateIsolation)) {
    return null;
  }
  return parsed.omx.stateIsolation;
}

function readStateIsolationConfigTable(configPath: string): StateIsolationConfigReadResult {
  if (!existsSync(configPath)) return { status: "missing" };

  try {
    const table = extractStateIsolationTable(parseToml(readFileSync(configPath, "utf-8")) as unknown);
    return table ? { status: "table", table } : { status: "no-table" };
  } catch (error) {
    console.warn(`[omx] warning: ignoring malformed state isolation config at ${configPath}: ${warningMessage(error)}`);
    return { status: "malformed" };
  }
}

function expandHomePath(rawPath: string, homeDir: string): string {
  if (rawPath === "~") return homeDir;
  if (rawPath.startsWith("~/") || rawPath.startsWith("~\\")) {
    return join(homeDir, rawPath.slice(2));
  }
  return rawPath;
}

function resolveStateIsolationParent(rawParent: string, cwd: string, homeDir: string): string {
  const expanded = expandHomePath(rawParent.trim(), homeDir);
  return isAbsolute(expanded) ? resolve(expanded) : resolve(cwd, expanded);
}

export function getStateIsolationConfigCandidatePaths(
  options: Pick<StateIsolationConfigOptions, "cwd" | "homeDir">,
): StateIsolationConfigCandidate[] {
  const home = options.homeDir || homedir();
  const projectRoot = findGitLayout(options.cwd)?.worktreeRoot ?? options.cwd;
  const candidates: StateIsolationConfigCandidate[] = [
    { path: join(options.cwd, ".omx", "config.toml"), precedence: "project-omx" },
    { path: join(options.cwd, "omx.toml"), precedence: "project-root" },
  ];
  if (projectRoot !== options.cwd) {
    candidates.push(
      { path: join(projectRoot, ".omx", "config.toml"), precedence: "project-omx" },
      { path: join(projectRoot, "omx.toml"), precedence: "project-root" },
    );
  }
  candidates.push({ path: join(home, ".omx", "config.toml"), precedence: "user" });

  const seen = new Set<string>();
  return candidates.filter((candidate) => {
    if (seen.has(candidate.path)) return false;
    seen.add(candidate.path);
    return true;
  });
}

export function resolveStateIsolationConfig(
  options: StateIsolationConfigOptions,
): StateIsolationConfig | null {
  const homeDir = options.homeDir || homedir();
  for (const candidate of getStateIsolationConfigCandidatePaths(options)) {
    const result = readStateIsolationConfigTable(candidate.path);
    if (result.status === "missing" || result.status === "no-table") continue;
    if (result.status === "malformed") return null;

    const rawParent = result.table.parent;
    if (typeof rawParent !== "string" || rawParent.trim() === "" || rawParent.includes("\0")) {
      console.warn(
        `[omx] warning: ignoring state isolation config at ${candidate.path}: "omx.stateIsolation.parent" must be a non-empty path string`,
      );
      return null;
    }

    return {
      parent: resolveStateIsolationParent(rawParent, options.cwd, homeDir),
      sourcePath: candidate.path,
    };
  }

  return null;
}

export function allocateIsolatedStateRoot(parent: string): string {
  mkdirSync(parent, { recursive: true });
  return mkdtempSync(join(parent, "omx-"));
}
