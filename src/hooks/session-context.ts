/**
 * Session context builders for the native SessionStart hook channel.
 *
 * OMX no longer injects a session-scoped model_instructions_file. Session
 * state that the durable AGENTS.md template cannot own is assembled by the
 * SessionStart hook instead, and launch-only state is persisted once at launch
 * so startup/resume/clear/compact/fork events can rebuild the same context.
 */

import { existsSync } from "fs";
import { mkdir, readFile, rm, writeFile } from "fs/promises";
import { dirname, join } from "path";
import { isPlanningComplete, readPlanningArtifacts } from "../planning/artifacts.js";
import {
  getAuthoritativeActiveStateDirs,
  getAuthoritativeActiveStatePaths,
  getStateDir,
} from "../mcp/state-paths.js";
import { omxNotepadPath, packageRoot } from "../utils/paths.js";
import {
  listActiveSkills,
  readVisibleSkillActiveStateForStateDir,
} from "../state/skill-active.js";

export const DIRTY_WORKTREE_GUIDANCE = [
  "## Session start: dirty worktree detected",
  "",
  "This worktree had uncommitted changes before this session started. Treat them as the user's existing work.",
  "Review them with `git status` and `git diff`, and ask the user before committing, stashing, or discarding them.",
  "Do not commit, stash, or discard these changes on your own.",
].join("\n");

export const DELEGATED_CONTEXT_BRIEF_GUIDANCE =
  "Before spawning a native subagent or assigning a Team worker, put the relevant project memory, priority notes, and wiki facts in the brief or task; native subagents and Team workers do not receive those automatically.";

export interface ActiveSessionMode {
  skill: string;
  phase?: string;
  iteration?: number;
  maxIterations?: number;
  teamName?: string;
}

export interface SessionLaunchContext {
  version: 1;
  launchAppendix?: string;
  dirtyWorktree?: boolean;
}

export function getNativeSubagentRoutingInstructions(): string {
  return [
    "When the native surface exposes `agent_type` role routing, set `agent_type` to an installed OMX role and never omit it for OMX work.",
    "On that routing-capable surface, use the most specific role (`architect`, `code-reviewer`, `critic`, `planner`, `debugger`, etc.); use `executor` only for generic implementation work.",
    "When it reports `role_routing_unavailable` and adapted Ralplan authority is requested, do not fabricate `agent_type`; run `omx ralplan preflight --json` and stop on `unsupported_documented_leader_proof`. Ordinary work remains under its own workflow gates. Never fake the role via a prompt label or infer authority from session/thread/pointer/transcript/cwd state.",
  ].join("\n");
}

export function getCompactionInstructions(): string {
  return [
    "Before the next context compaction, preserve critical state:",
    "1. Write progress checkpoint via `omx state write --input '<json>' --json`",
    "2. Save key decisions via `omx notepad write-working --input '<json>' --json`",
    "3. Before large Team work near compaction, reload `.omx/state/team/<team>/preflight-context.json`",
    "4. If context is >80% full, proactively checkpoint state",
  ].join("\n");
}

export async function readTeamOrchestratorOverlay(): Promise<string> {
  const overlayPath = join(packageRoot(), "prompts", "team-orchestrator.md");
  try {
    return (await readFile(overlayPath, "utf-8")).trim();
  } catch {
    return "";
  }
}

async function readCanonicalActiveEntries(
  cwd: string,
  sessionId?: string,
) {
  const [baseStateDir] = await getAuthoritativeActiveStateDirs(cwd, sessionId);
  const canonicalState = await readVisibleSkillActiveStateForStateDir(
    sessionId ? dirname(dirname(baseStateDir)) : baseStateDir,
    sessionId,
  );
  return listActiveSkills(canonicalState ?? {}).sort((a, b) =>
    a.skill.localeCompare(b.skill),
  );
}

export async function readActiveSessionModes(
  cwd: string,
  sessionId?: string,
): Promise<ActiveSessionMode[]> {
  const entries = await readCanonicalActiveEntries(cwd, sessionId);
  const modes: ActiveSessionMode[] = [];

  for (const entry of entries) {
    try {
      const [detailPath] = await getAuthoritativeActiveStatePaths(
        entry.skill,
        cwd,
        sessionId,
      );
      const data = detailPath && existsSync(detailPath)
        ? JSON.parse(await readFile(detailPath, "utf-8")) as Record<string, unknown>
        : null;
      const iteration = typeof data?.iteration === "number"
        ? data.iteration
        : undefined;
      const maxIterations = typeof data?.max_iterations === "number"
        ? data.max_iterations
        : undefined;
      const phase = typeof data?.current_phase === "string" && data.current_phase.trim()
        ? data.current_phase.trim()
        : entry.phase;
      const teamName = entry.skill === "team" && typeof data?.team_name === "string"
        ? data.team_name.trim() || undefined
        : undefined;
      modes.push({
        skill: entry.skill,
        ...(phase ? { phase } : {}),
        ...(iteration !== undefined ? { iteration } : {}),
        ...(maxIterations !== undefined ? { maxIterations } : {}),
        ...(teamName ? { teamName } : {}),
      });
    } catch {
      modes.push({
        skill: entry.skill,
        ...(entry.phase ? { phase: entry.phase } : {}),
      });
    }
  }

  return modes;
}

export function formatActiveSessionModes(modes: ActiveSessionMode[]): string {
  return modes
    .map((mode) => {
      const details: string[] = [];
      if (mode.iteration !== undefined) {
        details.push(`iteration ${mode.iteration}/${mode.maxIterations ?? "?"}`);
      }
      if (mode.phase) details.push(`phase: ${mode.phase}`);
      const label = `${mode.skill}${mode.teamName ? ` (${mode.teamName})` : ""}`;
      return `- ${label}: ${details.join(", ") || "active"}`;
    })
    .join("\n");
}

export async function isRalphActive(
  cwd: string,
  sessionId?: string,
): Promise<boolean> {
  const entries = await readCanonicalActiveEntries(cwd, sessionId);
  return entries.some((entry) => entry.skill === "ralph");
}

export async function readRalphPlanningArtifacts(
  cwd: string,
): Promise<{ hasPrd: boolean; hasTestSpec: boolean; complete: boolean }> {
  const artifacts = readPlanningArtifacts(cwd);
  return {
    hasPrd: artifacts.prdPaths.length > 0,
    hasTestSpec: artifacts.testSpecPaths.length > 0,
    complete: isPlanningComplete(artifacts),
  };
}

export async function readNotepadPriority(cwd: string): Promise<string> {
  const notePath = omxNotepadPath(cwd);
  if (!existsSync(notePath)) return "";

  try {
    const content = await readFile(notePath, "utf-8");
    const header = "## PRIORITY";
    const idx = content.indexOf(header);
    if (idx < 0) return "";
    const nextHeader = content.indexOf("\n## ", idx + header.length);
    const section =
      nextHeader < 0
        ? content.slice(idx + header.length).trim()
        : content.slice(idx + header.length, nextHeader).trim();
    return section
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .join(" ");
  } catch {
    return "";
  }
}

export function sessionLaunchContextPath(
  cwd: string,
  sessionId: string,
): string {
  return join(getStateDir(cwd, sessionId), "launch-context.json");
}

export async function writeSessionLaunchContext(
  cwd: string,
  sessionId: string,
  context: SessionLaunchContext,
): Promise<string> {
  const path = sessionLaunchContextPath(cwd, sessionId);
  const normalized: SessionLaunchContext = {
    version: 1,
    ...(context.launchAppendix?.trim()
      ? { launchAppendix: context.launchAppendix.trim() }
      : {}),
    ...(context.dirtyWorktree ? { dirtyWorktree: true } : {}),
  };
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(normalized, null, 2)}\n`);
  return path;
}

export async function readSessionLaunchContext(
  cwd: string,
  sessionId: string,
): Promise<SessionLaunchContext | null> {
  const path = sessionLaunchContextPath(cwd, sessionId);
  try {
    const parsed = JSON.parse(await readFile(path, "utf-8")) as unknown;
    if (!parsed || typeof parsed !== "object") return null;
    const record = parsed as Record<string, unknown>;
    if (record.version !== 1) return null;
    return {
      version: 1,
      ...(typeof record.launchAppendix === "string" && record.launchAppendix.trim()
        ? { launchAppendix: record.launchAppendix }
        : {}),
      ...(record.dirtyWorktree === true ? { dirtyWorktree: true } : {}),
    };
  } catch {
    return null;
  }
}

export async function removeSessionLaunchContext(
  cwd: string,
  sessionId: string,
): Promise<void> {
  await rm(sessionLaunchContextPath(cwd, sessionId), { force: true });
}
