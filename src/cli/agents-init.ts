import { existsSync } from "node:fs";
import {
  mkdir,
  readdir,
  readFile,
  stat,
  writeFile,
  copyFile,
} from "node:fs/promises";
import { basename, dirname, join, relative, resolve } from "node:path";
import { getPackageRoot } from "../utils/package.js";
import { readSessionState, isSessionStale } from "../hooks/session.js";
import { renderAgentsTemplate, type SetupInstallMode, type SetupTeamMode } from "./setup.js";
import { readPersistedSetupPreferencesSync } from "./setup-preferences.js";
import {
  extractUserOmxPolicyBlocks,
  managedAgentsDelimiterError,
  userPolicyDelimiterError,
} from "../utils/agents-md.js";

export const AGENTS_INIT_USAGE = [
  "Usage: omx agents-init [path] [--dry-run] [--force] [--verbose]",
  "       omx deepinit [path] [--dry-run] [--force] [--verbose]",
  "",
  "Bootstrap lightweight AGENTS.md files for the target directory and its direct child directories.",
  "",
  "Options:",
  "  --dry-run   Show planned file updates without writing files",
  "  --force     Overwrite existing unmanaged AGENTS.md files after taking a backup",
  "  --verbose   Print per-file actions and skip reasons",
  "  --help      Show this message",
].join("\n");

const MANAGED_MARKER = "<!-- OMX:AGENTS-INIT:MANAGED -->";
const MANUAL_START = "<!-- OMX:AGENTS-INIT:MANUAL:START -->";
const MANUAL_END = "<!-- OMX:AGENTS-INIT:MANUAL:END -->";
const DEFAULT_LIST_LIMIT = 12;
const IGNORE_DIRECTORY_NAMES = new Set([
  ".git",
  ".omx",
  ".codex",
  "node_modules",
  "dist",
  "build",
  "coverage",
  ".next",
  ".nuxt",
  ".turbo",
  ".cache",
  "__pycache__",
  "vendor",
  "target",
  "tmp",
  "temp",
]);

interface AgentsInitOptions {
  dryRun?: boolean;
  force?: boolean;
  verbose?: boolean;
  targetPath?: string;
}

interface AgentsInitSummary {
  updated: number;
  unchanged: number;
  skipped: number;
  backedUp: number;
}

interface ManagedFileDecision {
  action: "updated" | "unchanged" | "skipped";
  reason?: string;
  backedUp: boolean;
}

interface DirectorySnapshot {
  files: string[];
  directories: string[];
}

function createEmptySummary(): AgentsInitSummary {
  return {
    updated: 0,
    unchanged: 0,
    skipped: 0,
    backedUp: 0,
  };
}

function isManagedAgentsInitFile(content: string): boolean {
  return content.includes(MANAGED_MARKER);
}

function hasValidManualBlock(content: string): boolean {
  const start = content.indexOf(MANUAL_START);
  const end = content.indexOf(MANUAL_END);
  return (
    start > content.indexOf(MANAGED_MARKER) &&
    end > start &&
    start === content.lastIndexOf(MANUAL_START) &&
    end === content.lastIndexOf(MANUAL_END)
  );
}

function extractManualSection(
  existingContent: string | undefined,
  fallbackBody: string,
): string {
  if (existingContent) {
    const start = existingContent.indexOf(MANUAL_START);
    const end = existingContent.indexOf(MANUAL_END);
    if (start !== -1 && end > start) {
      // The user owns all whitespace between the markers, even an empty body.
      return existingContent.slice(start + MANUAL_START.length, end);
    }
  }
  return `\n${fallbackBody}\n`;
}

function wrapManagedContent(body: string, manualBody: string): string {
  return `${MANAGED_MARKER}\n${body.trimEnd()}\n\n${MANUAL_START}${manualBody}${MANUAL_END}\n`;
}

// Keep explicit user policy blocks byte-for-byte even when they sit in the
// generated body; malformed policy boundaries are skipped before writing.
function preserveUserPolicyBlocks(
  existingContent: string | undefined,
  body: string,
  manualBody: string,
): string {
  if (!existingContent || userPolicyDelimiterError(existingContent)) return body;
  const wrapped = wrapManagedContent(body, manualBody);
  const missing = extractUserOmxPolicyBlocks(existingContent).filter(
    (block) => !wrapped.includes(block),
  );
  if (missing.length === 0) return body;
  return `${body.trimEnd()}\n\n${missing.join("\n\n")}`;
}

async function readProjectRootTemplate(pkgRoot: string): Promise<string> {
  const templatePath = join(pkgRoot, "templates", "AGENTS.md");
  return readFile(templatePath, "utf-8");
}

interface AgentsInitCapabilities {
  installMode: SetupInstallMode;
  teamMode: SetupTeamMode;
}

function resolveAgentsInitCapabilities(cwd: string): AgentsInitCapabilities {
  const preferences = readPersistedSetupPreferencesSync(cwd);
  const projectPreferences =
    preferences && (!preferences.scope || preferences.scope === "project")
      ? preferences
      : undefined;
  return {
    installMode:
      preferences?.scope === "project" && preferences.installMode === "plugin"
        ? "plugin"
        : "legacy",
    teamMode: projectPreferences?.teamMode === "disabled" ? "disabled" : "enabled",
  };
}

export async function renderManagedProjectRootAgents(
  existingContent?: string,
  capabilities: Partial<AgentsInitCapabilities> = resolveAgentsInitCapabilities(process.cwd()),
): Promise<string> {
  const pkgRoot = getPackageRoot();
  const { markdown: template } = renderAgentsTemplate(
    await readProjectRootTemplate(pkgRoot),
    "project",
    capabilities.installMode ?? "legacy",
    capabilities.teamMode ?? "enabled",
    { packageRoot: pkgRoot },
  );
  const manual = extractManualSection(
    existingContent,
    `## Local Notes\n- Add repo-specific architecture notes, workflow conventions, and verification commands here.\n- This block is preserved by \`omx agents-init\` refreshes.`,
  );
  return wrapManagedContent(
    preserveUserPolicyBlocks(existingContent, template, manual),
    manual,
  );
}

function formatList(
  items: string[],
  suffix = "",
  limit = DEFAULT_LIST_LIMIT,
): string[] {
  if (items.length === 0) return ["- None"];
  const visible = items.slice(0, limit).map((item) => `- \`${item}${suffix}\``);
  if (items.length > limit) {
    visible.push(`- ...and ${items.length - limit} more`);
  }
  return visible;
}

async function snapshotDirectory(dir: string): Promise<DirectorySnapshot> {
  const entries = await readdir(dir, { withFileTypes: true });
  const files: string[] = [];
  const directories: string[] = [];

  for (const entry of entries) {
    if (entry.name === "AGENTS.md") continue;
    if (entry.isDirectory()) {
      if (IGNORE_DIRECTORY_NAMES.has(entry.name)) continue;
      directories.push(entry.name);
      continue;
    }
    if (entry.isFile()) {
      files.push(entry.name);
    }
  }

  files.sort((a, b) => a.localeCompare(b));
  directories.sort((a, b) => a.localeCompare(b));
  return { files, directories };
}

function renderParentReference(
  dir: string,
  assumeParentAgents = false,
): string {
  const parentAgentsPath = join(dirname(dir), "AGENTS.md");
  if (!assumeParentAgents && !existsSync(parentAgentsPath)) return "";
  const relativePath = relative(dir, parentAgentsPath).replaceAll("\\", "/");
  return `<!-- Parent: ${relativePath} -->\n`;
}

export async function renderManagedDirectoryAgents(
  dir: string,
  existingContent?: string,
  assumeParentAgents = false,
): Promise<string> {
  const snapshot = await snapshotDirectory(dir);
  const manual = extractManualSection(
    existingContent,
    `## Local Notes\n- Add subtree-specific constraints, ownership notes, and test commands here.\n- Keep notes scoped to this directory and its children.`,
  );
  const title = basename(dir);
  const relativeDir = relative(process.cwd(), dir).replaceAll("\\", "/") || ".";
  const parentReference = renderParentReference(dir, assumeParentAgents);
  const body = `${parentReference}# ${title}\n\nThis AGENTS.md scopes guidance to \`${relativeDir}\`. Parent AGENTS guidance still applies unless this file narrows it for this subtree.\n\n## Bootstrap Guardrails\n- This is a lightweight scaffold generated by \`omx agents-init\`.\n- Refresh updates the layout summary below and preserves the manual notes block.\n- Keep only directory-specific guidance here; do not duplicate the root orchestration brain.\n\n## Current Layout\n\n### Files\n${formatList(snapshot.files).join("\n")}\n\n### Subdirectories\n${formatList(snapshot.directories, "/").join("\n")}`;
  return wrapManagedContent(
    preserveUserPolicyBlocks(existingContent, body, manual),
    manual,
  );
}

async function readAgentsFile(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

async function ensureBackup(
  destinationPath: string,
  backupRoot: string,
  dryRun: boolean,
): Promise<boolean> {
  if (!existsSync(destinationPath)) return false;
  const relativePath = relative(process.cwd(), destinationPath);
  const safeRelativePath =
    relativePath.startsWith("..") || relativePath === ""
      ? destinationPath.replace(/^[/]+/, "")
      : relativePath;
  const backupPath = join(backupRoot, safeRelativePath);
  if (!dryRun) {
    await mkdir(dirname(backupPath), { recursive: true });
    try {
      await copyFile(destinationPath, backupPath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT" && !existsSync(destinationPath)) {
        return false;
      }
      throw error;
    }
  }
  return true;
}

function resolveTargetDirectories(targetDir: string): Promise<string[]> {
  return readdir(targetDir, { withFileTypes: true }).then((entries) => {
    const childDirs = entries
      .filter((entry) => entry.isDirectory())
      .filter((entry) => !IGNORE_DIRECTORY_NAMES.has(entry.name))
      .map((entry) => join(targetDir, entry.name))
      .sort((a, b) => a.localeCompare(b));
    return [targetDir, ...childDirs];
  });
}

async function syncManagedAgentsFile(
  destinationPath: string,
  renderedFrom: string | undefined,
  content: string,
  options: Required<Pick<AgentsInitOptions, "dryRun" | "force" | "verbose">>,
  summary: AgentsInitSummary,
  backupRoot: string,
  skipReason?: string,
): Promise<ManagedFileDecision> {
  if (skipReason) {
    summary.skipped += 1;
    return { action: "skipped", reason: skipReason, backedUp: false };
  }

  const skipChanged = (backedUp: boolean): ManagedFileDecision => {
    summary.skipped += 1;
    return {
      action: "skipped",
      reason: "AGENTS.md changed during refresh; review and retry",
      backedUp,
    };
  };
  const existingContent = await readAgentsFile(destinationPath);
  if (existingContent !== renderedFrom) return skipChanged(false);

  if (existingContent === undefined) {
    if (!options.dryRun) {
      await mkdir(dirname(destinationPath), { recursive: true });
      try {
        await writeFile(destinationPath, content, { flag: "wx" });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "EEXIST") {
          return skipChanged(false);
        }
        throw error;
      }
    }
    summary.updated += 1;
    return { action: "updated", backedUp: false };
  }

  if (existingContent === content) {
    summary.unchanged += 1;
    return { action: "unchanged", backedUp: false };
  }

  const delimiterError =
    managedAgentsDelimiterError(existingContent) ??
    userPolicyDelimiterError(existingContent);
  if (delimiterError) {
    summary.skipped += 1;
    return { action: "skipped", reason: delimiterError, backedUp: false };
  }

  const managed = isManagedAgentsInitFile(existingContent);
  if (managed && existingContent.lastIndexOf(MANAGED_MARKER) !== 0) {
    summary.skipped += 1;
    return {
      action: "skipped",
      reason: "restore one MANAGED header at the start and move local notes inside the manual block",
      backedUp: false,
    };
  }

  if (managed && !hasValidManualBlock(existingContent)) {
    summary.skipped += 1;
    return {
      action: "skipped",
      reason: "restore one ordered MANUAL:START / MANUAL:END pair around local notes",
      backedUp: false,
    };
  }

  // The renderer carries forward only the body before the first closing marker.
  if (managed) {
    const end = existingContent.indexOf(MANUAL_END);
    if (end !== -1 && existingContent.slice(end + MANUAL_END.length).trim()) {
      summary.skipped += 1;
      return {
        action: "skipped",
        reason: "review text after MANUAL:END and move local notes inside the manual block",
        backedUp: false,
      };
    }
  }

  if (!managed && !options.force) {
    summary.skipped += 1;
    return {
      action: "skipped",
      reason: "existing unmanaged AGENTS.md (re-run with --force to adopt it)",
      backedUp: false,
    };
  }

  const backedUp = await ensureBackup(
    destinationPath,
    backupRoot,
    options.dryRun,
  );
  if (!backedUp) return skipChanged(false);
  summary.backedUp += 1;

  if (!options.dryRun) {
    // Backup can take long enough for an editor to save another revision.
    if ((await readAgentsFile(destinationPath)) !== renderedFrom) {
      return skipChanged(backedUp);
    }
    await writeFile(destinationPath, content);
  }
  summary.updated += 1;
  return { action: "updated", backedUp };
}

export async function agentsInit(
  options: AgentsInitOptions = {},
): Promise<void> {
  const dryRun = options.dryRun === true;
  const force = options.force === true;
  const verbose = options.verbose === true;
  const cwd = process.cwd();
  const requestedTarget = options.targetPath ?? ".";
  const targetDir = resolve(cwd, requestedTarget);
  const relativeTarget = relative(cwd, targetDir);

  if (relativeTarget.startsWith("..")) {
    throw new Error(
      `agents-init target must stay inside the current working directory: ${requestedTarget}`,
    );
  }

  const targetStat = await stat(targetDir).catch(() => null);
  if (!targetStat)
    throw new Error(`agents-init target not found: ${requestedTarget}`);
  if (!targetStat.isDirectory())
    throw new Error(
      `agents-init target must be a directory: ${requestedTarget}`,
    );

  const summary = createEmptySummary();
  const capabilities = resolveAgentsInitCapabilities(cwd);
  const plannedDirs = await resolveTargetDirectories(targetDir);
  const backupRoot = join(
    cwd,
    ".omx",
    "backups",
    "agents-init",
    new Date().toISOString().replaceAll(":", "-"),
  );
  const activeSession = await readSessionState(cwd);
  const rootSessionGuardActive = Boolean(
    activeSession && !isSessionStale(activeSession),
  );

  console.log("oh-my-codex AGENTS bootstrap");
  console.log("===========================\n");
  console.log(`Target: ${requestedTarget}`);
  console.log(
    `Scope: target directory + ${Math.max(plannedDirs.length - 1, 0)} direct child director${plannedDirs.length === 2 ? "y" : "ies"}\n`,
  );

  for (let index = 0; index < plannedDirs.length; index += 1) {
    const dir = plannedDirs[index];
    const destinationPath = join(dir, "AGENTS.md");
    const existingContent = await readAgentsFile(destinationPath);
    const isRootTarget = index === 0;
    const relativeDir = relative(cwd, dir).replaceAll("\\", "/") || ".";

    const content =
      isRootTarget && targetDir === cwd
        ? await renderManagedProjectRootAgents(existingContent, capabilities)
        : await renderManagedDirectoryAgents(
            dir,
            existingContent,
            dirname(dir) === targetDir,
          );

    const rootOverlayRisk =
      rootSessionGuardActive &&
      dir === cwd &&
      existsSync(destinationPath) &&
      existingContent !== content;

    const decision = await syncManagedAgentsFile(
      destinationPath,
      existingContent,
      content,
      { dryRun, force, verbose },
      summary,
      backupRoot,
      rootOverlayRisk
        ? "active omx session detected for project root AGENTS.md"
        : undefined,
    );

    if (verbose || decision.action !== "unchanged") {
      const label =
        decision.action === "updated"
          ? dryRun
            ? "would update"
            : "updated"
          : decision.action === "unchanged"
            ? "unchanged"
            : "skipped";
      const reason = decision.reason ? ` (${decision.reason})` : "";
      console.log(`  ${label} ${relativeDir}/AGENTS.md${reason}`);
    }
  }

  console.log("\nGuardrails:");
  console.log(
    "- Generates the target directory and its direct child directories only.",
  );
  console.log(
    "- Skips generated/vendor/build directories via a fixed exclusion list.",
  );
  console.log(
    "- Preserves manual notes only for files already managed by omx agents-init.",
  );
  console.log(
    "- Never overwrites unmanaged AGENTS.md files unless you pass --force.",
  );
  console.log(
    "- Avoids rewriting project-root AGENTS.md while an active omx session is running.\n",
  );

  console.log("Summary:");
  console.log(
    `  updated=${summary.updated}, unchanged=${summary.unchanged}, backed_up=${summary.backedUp}, skipped=${summary.skipped}`,
  );
}

export async function agentsInitCommand(args: string[]): Promise<void> {
  if (args.includes("--help") || args.includes("-h")) {
    console.log(AGENTS_INIT_USAGE);
    return;
  }

  const allowedFlags = new Set(["--dry-run", "--force", "--verbose"]);
  for (const arg of args) {
    if (!arg.startsWith("-")) continue;
    if (!allowedFlags.has(arg)) {
      throw new Error(
        `Unknown agents-init option: ${arg}\n${AGENTS_INIT_USAGE}`,
      );
    }
  }

  const positionals = args.filter((arg) => !arg.startsWith("-"));
  if (positionals.length > 1) {
    throw new Error(
      `agents-init accepts at most one path argument.\n${AGENTS_INIT_USAGE}`,
    );
  }

  await agentsInit({
    targetPath: positionals[0],
    dryRun: args.includes("--dry-run"),
    force: args.includes("--force"),
    verbose: args.includes("--verbose"),
  });
}
