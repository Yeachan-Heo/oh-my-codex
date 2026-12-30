import { describe, it, before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, mkdir, writeFile, readFile, access } from "fs/promises";
import { join } from "path";
import { tmpdir } from "os";
import { dispatchCodexNativeHook } from "../../scripts/codex-native-hook.js";
import { syncCanonicalSkillStateForMode } from "../../state/skill-active.js";
import {
  DIRTY_WORKTREE_GUIDANCE,
  formatActiveSessionModes,
  getCompactionInstructions,
  getNativeSubagentRoutingInstructions,
  readActiveSessionModes,
  readSessionLaunchContext,
  removeSessionLaunchContext,
  sessionLaunchContextPath,
  writeSessionLaunchContext,
} from "../session-context.js";

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "omx-session-context-test-"));
  await mkdir(join(dir, ".omx", "state"), { recursive: true });
  return dir;
}

async function sessionContext(
  cwd: string,
  sessionId: string,
  source?: string,
): Promise<string> {
  const transcriptPath = join(cwd, ".omx", "state", `${sessionId}.session-meta.jsonl`);
  await writeFile(transcriptPath, `${JSON.stringify({
    type: "session_meta",
    payload: { id: sessionId, source: "cli" },
  })}\n`);
  const result = await dispatchCodexNativeHook(
    {
      hook_event_name: "SessionStart",
      cwd,
      session_id: sessionId,
      transcript_path: transcriptPath,
      ...(source === undefined ? {} : { source }),
    },
    { cwd, sessionOwnerPid: process.pid },
  );
  return String(
    (result.outputJson as { hookSpecificOutput?: { additionalContext?: string } } | null)
      ?.hookSpecificOutput?.additionalContext ?? "",
  );
}

async function writeSkillActive(
  cwd: string,
  sessionId: string,
  entries: Array<Record<string, unknown>>,
): Promise<string> {
  const sessionDir = join(cwd, ".omx", "state", "sessions", sessionId);
  await mkdir(sessionDir, { recursive: true });
  await mkdir(join(cwd, ".omx", "state"), { recursive: true });
  const primary = entries[0] ?? { skill: "team", phase: "running" };
  await writeFile(
    join(sessionDir, "skill-active-state.json"),
    JSON.stringify({
      version: 1,
      active: true,
      skill: primary.skill,
      phase: primary.phase,
      session_id: sessionId,
      active_skills: entries.map((entry) => ({
        active: true,
        session_id: sessionId,
        ...entry,
      })),
    }),
  );
  return sessionDir;
}

describe("native SessionStart session context", () => {
  let tempDir: string;
  before(async () => {
    tempDir = await makeTempDir();
  });
  afterEach(async () => {
    await rm(join(tempDir, ".omx"), { recursive: true, force: true });
    await mkdir(join(tempDir, ".omx", "state"), { recursive: true });
  });
  after(async () => {
    await rm(tempDir, { recursive: true, force: true });
  });

  it("delivers base hook context required for a stock session", async () => {
    const context = await sessionContext(tempDir, "test-session-1");
    assert.ok(context.length > 0);
    assert.match(context, /\*\*Compaction Protocol:\*\*/);
    assert.ok(context.includes(getCompactionInstructions()));
    assert.match(context, /\*\*Native Subagent Routing:\*\*/);
    assert.ok(context.includes(getNativeSubagentRoutingInstructions()));
    assert.match(
      context,
      /When the native surface exposes `agent_type` role routing, set `agent_type` to an installed OMX role and never omit it for OMX work/i,
    );
    assert.match(context, /omx ralplan preflight --json/i);
    assert.match(context, /unsupported_documented_leader_proof/i);
    assert.doesNotMatch(
      context,
      /before Ralplan planning, state, HUD, runtime, or delegation work, run `omx ralplan preflight --json`/i,
    );
  });

  it("does not duplicate the template-owned repository lookup routing", async () => {
    const context = await sessionContext(tempDir, "explore-routing-default");
    assert.doesNotMatch(context, /\*\*Repository Lookup Routing:\*\*/);
    assert.doesNotMatch(context, /omx explore/i);
    assert.doesNotMatch(context, /USE_OMX_EXPLORE_CMD/);
  });

  it("includes the team orchestrator overlay only when team mode is active", async () => {
    const teamSession = await writeSkillActive(tempDir, "team-session", [
      { skill: "team", phase: "running" },
    ]);
    await writeFile(
      join(teamSession, "team-state.json"),
      JSON.stringify({ active: true, current_phase: "running" }),
    );
    const teamContext = await sessionContext(tempDir, "team-session");
    assert.match(teamContext, /\*\*Orchestration Mode:\*\* team/);
    assert.match(teamContext, /<team_orchestrator_brain>/);
    assert.match(teamContext, /supervised, high-overhead coordination surface/i);
    assert.match(teamContext, /<\/team_orchestrator_brain>/);

    const defaultContext = await sessionContext(tempDir, "default-session");
    assert.doesNotMatch(defaultContext, /\*\*Orchestration Mode:\*\* team/);
  });

  it("withholds the Team orchestrator overlay from belonging native subagent SessionStart", async () => {
    const cwd = await makeTempDir();
    try {
      await dispatchCodexNativeHook(
        { hook_event_name: "SessionStart", cwd, session_id: "root-native" },
        { cwd, sessionOwnerPid: process.pid },
      );
      await syncCanonicalSkillStateForMode({
        cwd,
        mode: "team",
        active: true,
        sessionId: "root-native",
        currentPhase: "executing",
      });

      const rootContext = await sessionContext(cwd, "root-native", "startup");
      assert.match(rootContext, /\*\*Orchestration Mode:\*\* team/);

      const transcriptPath = join(cwd, "agent-child.jsonl");
      await writeFile(
        transcriptPath,
        `${JSON.stringify({
          type: "session_meta",
          payload: {
            id: "child-native",
            source: {
              subagent: {
                thread_spawn: { parent_thread_id: "root-native", agent_role: "explorer" },
              },
            },
          },
        })}\n`,
      );
      const childResult = await dispatchCodexNativeHook(
        {
          hook_event_name: "SessionStart",
          cwd,
          session_id: "child-native",
          source: "startup",
          transcript_path: transcriptPath,
        },
        { cwd, sessionOwnerPid: process.pid },
      );
      const childContext = String(
        (childResult.outputJson as { hookSpecificOutput?: { additionalContext?: string } } | null)
          ?.hookSpecificOutput?.additionalContext ?? "",
      );
      assert.match(childContext, /\*\*Native Subagent Routing:\*\*/);
      assert.doesNotMatch(childContext, /\*\*Orchestration Mode:\*\* team/);
      assert.doesNotMatch(childContext, /<team_orchestrator_brain>/);
      assert.doesNotMatch(childContext, /You are in team orchestration mode/i);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it("includes active mode iteration and phase details", async () => {
    const sessionId = "test-session-2";
    const sessionDir = await writeSkillActive(tempDir, sessionId, [
      { skill: "ralph", phase: "executing" },
    ]);
    await writeFile(
      join(sessionDir, "ralph-state.json"),
      JSON.stringify({
        active: true,
        iteration: 3,
        max_iterations: 10,
        current_phase: "executing",
      }),
    );
    const context = await sessionContext(tempDir, sessionId);
    assert.match(context, /- ralph: iteration 3\/10, phase: executing/);
  });

  it("uses session-scoped active modes for the current session", async () => {
    const sessionId = "sess1";
    const sessionDir = await writeSkillActive(tempDir, sessionId, [
      { skill: "team", phase: "running" },
    ]);
    await writeFile(
      join(sessionDir, "team-state.json"),
      JSON.stringify({
        active: true,
        iteration: 1,
        max_iterations: 5,
        current_phase: "running",
      }),
    );
    const context = await sessionContext(tempDir, sessionId);
    assert.match(context, /- team: iteration 1\/5, phase: running/);
  });

  it("does not inherit stale root active modes into a fresh session context", async () => {
    await writeFile(
      join(tempDir, ".omx", "state", "ralph-state.json"),
      JSON.stringify({
        active: true,
        iteration: 9,
        max_iterations: 10,
        current_phase: "executing",
      }),
    );
    const context = await sessionContext(tempDir, "fresh-session-isolation");
    assert.doesNotMatch(context, /- ralph:/);
  });

  it("lists both approved combined workflow members from canonical skill state", async () => {
    const sessionId = "combined-session";
    const sessionDir = await writeSkillActive(tempDir, sessionId, [
      { skill: "team", phase: "running" },
      { skill: "ralph", phase: "executing" },
    ]);
    await writeFile(
      join(sessionDir, "team-state.json"),
      JSON.stringify({ active: true, current_phase: "running" }),
    );
    await writeFile(
      join(sessionDir, "ralph-state.json"),
      JSON.stringify({
        active: true,
        iteration: 2,
        max_iterations: 5,
        current_phase: "executing",
      }),
    );
    const context = await sessionContext(tempDir, sessionId);
    assert.match(context, /- team: phase: running/);
    assert.match(context, /- ralph: iteration 2\/5, phase: executing/);
  });

  it("delivers priority notes and full project memory without duplicating directives", async () => {
    const cwd = await makeTempDir();
    try {
      const priority = `Focus on auth module refactor. ${"P".repeat(1200)}`;
      await writeFile(
        join(cwd, ".omx", "notepad.md"),
        `## PRIORITY\n${priority}\n\n## WORKING\nSome working notes.`,
      );
      await writeFile(
        join(cwd, ".omx", "project-memory.json"),
        JSON.stringify({
          techStack: "TypeScript + Node.js",
          conventions: "ESM modules, strict mode",
          build: "npx tsc",
          directives: [
            { directive: "Always use strict TypeScript", priority: "high" },
            { directive: "Low priority thing", priority: "normal" },
          ],
        }),
      );
      const context = await sessionContext(cwd, "test-session-4");
      assert.ok(context.includes("TypeScript + Node.js"));
      assert.ok(context.includes("ESM modules, strict mode"));
      assert.ok(context.includes("npx tsc"));
      assert.equal(context.match(/Always use strict TypeScript/g)?.length, 1);
      assert.doesNotMatch(context, /Low priority thing/);
      assert.match(context, /\[Priority notes\]/);
      assert.ok(context.includes(priority));
      assert.doesNotMatch(context, /Some working notes/);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it("does not silently truncate priority notes, directives, or Team/Ralph launch content", async () => {
    const cwd = await makeTempDir();
    try {
      const sessionId = "no-truncation";
      const sessionDir = await writeSkillActive(cwd, sessionId, [
        { skill: "team", phase: "running" },
        { skill: "ralph", phase: "starting" },
      ]);
      await writeFile(
        join(sessionDir, "team-state.json"),
        JSON.stringify({ active: true, current_phase: "running" }),
      );
      const longPriority = `PRIORITY-START-${"N".repeat(5000)}-PRIORITY-END`;
      await writeFile(
        join(cwd, ".omx", "notepad.md"),
        `## PRIORITY\n${longPriority}\n`,
      );
      const directives = Array.from({ length: 5 }, (_, index) => ({
        directive: `DIRECTIVE-${index}-${"D".repeat(240)}-END-${index}`,
        priority: "high",
        timestamp: new Date(Date.parse("2026-01-01T00:00:00Z") + index * 1000).toISOString(),
      }));
      await writeFile(
        join(cwd, ".omx", "project-memory.json"),
        JSON.stringify({
          techStack: "T".repeat(9000),
          conventions: "C".repeat(9000),
          directives,
        }),
      );
      const appendix = `APPENDIX-START-${"A".repeat(4000)}-APPENDIX-END`;
      await writeSessionLaunchContext(cwd, sessionId, {
        version: 1,
        launchAppendix: appendix,
        dirtyWorktree: true,
      });

      const first = await sessionContext(cwd, sessionId, "startup");
      const second = await sessionContext(cwd, sessionId, "startup");

      assert.equal(first, second);
      assert.ok(first.includes(longPriority));
      for (const directive of directives) {
        assert.equal(
          first.match(new RegExp(directive.directive.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g"))?.length,
          1,
        );
      }
      assert.ok(first.includes(appendix));
      assert.ok(first.includes(DIRTY_WORKTREE_GUIDANCE));
      assert.match(first, /\*\*Orchestration Mode:\*\* team/);
      assert.match(first, /<team_orchestrator_brain>/);
      assert.match(first, /<\/team_orchestrator_brain>/);
      assert.match(first, /\*\*Ralph Ralplan-First Gate:\*\* BLOCKED/);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it("skips inactive modes", async () => {
    const cwd = await makeTempDir();
    try {
      const sessionDir = join(cwd, ".omx", "state", "sessions", "test-session-6");
      await mkdir(sessionDir, { recursive: true });
      await writeFile(
        join(cwd, ".omx", "state", "autopilot-state.json"),
        JSON.stringify({ active: false, current_phase: "cancelled" }),
      );
      const context = await sessionContext(cwd, "test-session-6");
      assert.doesNotMatch(context, /- autopilot:/);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it("adds a blocked ralph planning gate when PRD/test spec are missing", async () => {
    const cwd = await makeTempDir();
    try {
      const sessionId = "ralph-gate-blocked";
      const sessionDir = await writeSkillActive(cwd, sessionId, [
        { skill: "ralph", phase: "starting" },
      ]);
      await writeFile(
        join(sessionDir, "ralph-state.json"),
        JSON.stringify({ active: true, iteration: 0, max_iterations: 50, current_phase: "starting" }),
      );
      await mkdir(join(cwd, ".omx", "plans"), { recursive: true });
      const context = await sessionContext(cwd, sessionId);
      assert.match(context, /\*\*Ralph Ralplan-First Gate:\*\* BLOCKED/);
      assert.match(context, /`prd-\*\.md`/);
      assert.match(context, /`test-spec-\*\.md`/);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it("does not activate the ralph planning gate from stale detail-only session state", async () => {
    const cwd = await makeTempDir();
    try {
      const sessionId = "ralph-gate-stale-detail";
      const sessionDir = await writeSkillActive(cwd, sessionId, [
        { skill: "team", phase: "running" },
      ]);
      await writeFile(
        join(sessionDir, "ralph-state.json"),
        JSON.stringify({ active: true, iteration: 0, max_iterations: 50, current_phase: "starting" }),
      );
      const context = await sessionContext(cwd, sessionId);
      assert.doesNotMatch(context, /Ralph Ralplan-First Gate/);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it("unlocks the ralph planning gate when PRD and test spec exist", async () => {
    const cwd = await makeTempDir();
    try {
      const sessionId = "ralph-gate-unlocked";
      const sessionDir = await writeSkillActive(cwd, sessionId, [
        { skill: "ralph", phase: "starting" },
      ]);
      await writeFile(
        join(sessionDir, "ralph-state.json"),
        JSON.stringify({ active: true, iteration: 1, max_iterations: 50, current_phase: "starting" }),
      );
      const plansDir = join(cwd, ".omx", "plans");
      await mkdir(plansDir, { recursive: true });
      await writeFile(join(plansDir, "prd-issue-259.md"), "# PRD\n");
      await writeFile(join(plansDir, "test-spec-issue-259.md"), "# Test Spec\n");
      const context = await sessionContext(cwd, sessionId);
      assert.match(context, /\*\*Ralph Ralplan-First Gate:\*\* UNLOCKED/);
      assert.match(context, /Planning artifacts present: PRD \+ test spec/);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it("uses session-scoped canonical skill state for orchestration mode decisions", async () => {
    const rootCwd = await makeTempDir();
    try {
      const rootStatePath = join(rootCwd, ".omx", "state", "skill-active-state.json");
      await writeFile(rootStatePath, JSON.stringify({ active: true, skill: "team" }));
      assert.doesNotMatch(
        await sessionContext(rootCwd, "sess-root-fallback"),
        /\*\*Orchestration Mode:\*\* team/,
      );
    } finally {
      await rm(rootCwd, { recursive: true, force: true });
    }

    const teamCwd = await makeTempDir();
    try {
      const sessionId = "sess-team";
      await writeSkillActive(teamCwd, sessionId, [{ skill: "team", phase: "running" }]);
      assert.match(
        await sessionContext(teamCwd, sessionId),
        /\*\*Orchestration Mode:\*\* team/,
      );
    } finally {
      await rm(teamCwd, { recursive: true, force: true });
    }

    const inactiveCwd = await makeTempDir();
    try {
      const inactiveSession = "sess-team-complete";
      const inactiveDir = join(inactiveCwd, ".omx", "state", "sessions", inactiveSession);
      await mkdir(inactiveDir, { recursive: true });
      await writeFile(
        join(inactiveDir, "skill-active-state.json"),
        JSON.stringify({ active: false, skill: "team", phase: "completing" }),
      );
      assert.doesNotMatch(
        await sessionContext(inactiveCwd, inactiveSession),
        /\*\*Orchestration Mode:\*\* team/,
      );
    } finally {
      await rm(inactiveCwd, { recursive: true, force: true });
    }

    const nonTeamCwd = await makeTempDir();
    try {
      const nonTeamSession = "sess-autopilot";
      await writeSkillActive(nonTeamCwd, nonTeamSession, [{ skill: "autopilot", phase: "running" }]);
      assert.doesNotMatch(
        await sessionContext(nonTeamCwd, nonTeamSession),
        /\*\*Orchestration Mode:\*\* team/,
      );
    } finally {
      await rm(nonTeamCwd, { recursive: true, force: true });
    }
  });

  it("follows canonical session skill state instead of stale root mode files", async () => {
    const cwd = await makeTempDir();
    try {
      const sessionId = "sess-active-summary";
      const rootStateDir = join(cwd, ".omx", "state");
      const sessionDir = await writeSkillActive(cwd, sessionId, [
        { skill: "team", phase: "running" },
      ]);
      await writeFile(
        join(rootStateDir, "ralph-state.json"),
        JSON.stringify({ active: true, iteration: 9, max_iterations: 10, current_phase: "stale-root" }),
      );
      await writeFile(
        join(sessionDir, "team-state.json"),
        JSON.stringify({ active: true, team_name: "delta" }),
      );

      const context = await sessionContext(cwd, sessionId);
      assert.ok(context.includes("- team (delta): phase: running"));
      assert.equal(context.includes("- ralph:"), false);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it("suppresses stale autoresearch mode files when canonical session skill state excludes it", async () => {
    const cwd = await makeTempDir();
    try {
      const sessionId = "sess-autoresearch-summary";
      const rootStateDir = join(cwd, ".omx", "state");
      const sessionDir = await writeSkillActive(cwd, sessionId, [
        { skill: "team", phase: "running" },
      ]);
      await writeFile(
        join(rootStateDir, "autoresearch-state.json"),
        JSON.stringify({ active: true, current_phase: "running" }),
      );
      await writeFile(
        join(sessionDir, "team-state.json"),
        JSON.stringify({ active: true, team_name: "delta" }),
      );
      const context = await sessionContext(cwd, sessionId);
      assert.ok(context.includes("- team (delta): phase: running"));
      assert.equal(context.includes("- autoresearch:"), false);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it("reads canonical active mode state from OMX_TEAM_STATE_ROOT", async () => {
    const cwd = await makeTempDir();
    const sessionId = "sess-team-root";
    const teamStateRoot = join(cwd, "team-state-root");
    const sessionDir = join(teamStateRoot, "sessions", sessionId);
    const previousTeamStateRoot = process.env.OMX_TEAM_STATE_ROOT;
    try {
      process.env.OMX_TEAM_STATE_ROOT = teamStateRoot;
      await mkdir(sessionDir, { recursive: true });
      await writeFile(
        join(sessionDir, "skill-active-state.json"),
        JSON.stringify({
          active: true,
          skill: "team",
          phase: "team-exec",
          session_id: sessionId,
          active_skills: [{ skill: "team", phase: "team-exec", active: true, session_id: sessionId }],
        }),
      );
      await writeFile(
        join(sessionDir, "team-state.json"),
        JSON.stringify({ active: true, team_name: "rooted" }),
      );

      const context = await sessionContext(cwd, sessionId);
      assert.ok(context.includes("- team (rooted): phase: team-exec"));
    } finally {
      if (typeof previousTeamStateRoot === "string") process.env.OMX_TEAM_STATE_ROOT = previousTeamStateRoot;
      else delete process.env.OMX_TEAM_STATE_ROOT;
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it("delivers the launch appendix on every source but dirty guidance only on startup", async () => {
    const cwd = await makeTempDir();
    try {
      const sessionId = "sources-session";
      const appendix = `RALPH_LAUNCH_APPENDIX\n${"R".repeat(3000)}`;
      await writeSessionLaunchContext(cwd, sessionId, {
        version: 1,
        launchAppendix: appendix,
        dirtyWorktree: true,
      });

      const contexts = new Map<string, string>();
      for (const source of ["startup", "resume", "clear", "compact", "fork"] as const) {
        const context = await sessionContext(cwd, sessionId, source);
        contexts.set(source, context);
        assert.ok(context.includes(appendix), source);
        assert.equal(context.match(/RALPH_LAUNCH_APPENDIX/g)?.length, 1, source);
        assert.equal(context.match(/\*\*Native Subagent Routing:\*\*/g)?.length, 1, source);
        assert.equal(context.match(/\*\*Compaction Protocol:\*\*/g)?.length, 1, source);
        if (source === "startup") {
          assert.ok(context.includes(DIRTY_WORKTREE_GUIDANCE), source);
          assert.equal(context.match(/## Session start: dirty worktree detected/g)?.length, 1, source);
        } else {
          assert.equal(context.includes(DIRTY_WORKTREE_GUIDANCE), false, source);
          assert.equal(context.match(/## Session start: dirty worktree detected/g), null, source);
        }
      }
      const startupContext = contexts.get("startup") ?? "";
      assert.match(startupContext, /ask the user before committing, stashing, or discarding/i);
      assert.match(startupContext, /user's existing work/i);
      assert.doesNotMatch(startupContext, /Commit, stash, or discard changes as appropriate/i);
      assert.ok([...contexts.values()].every((context) => context.length > 0));
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it("frames compaction guidance for the next compaction on post-compact SessionStart", async () => {
    const cwd = await makeTempDir();
    try {
      const context = await sessionContext(cwd, "post-compact-session", "compact");
      assert.match(context, /\*\*Compaction Protocol:\*\*/);
      assert.match(context, /Before the next context compaction, preserve critical state:/);
      assert.doesNotMatch(context, /Before context compaction,/);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it("writes, reads, and removes the launch context artifact without touching project AGENTS.md", async () => {
    const cwd = await makeTempDir();
    try {
      const projectAgentsMd = join(cwd, "AGENTS.md");
      const projectContent = "# Keep me unchanged\n";
      await writeFile(projectAgentsMd, projectContent);
      const writtenPath = await writeSessionLaunchContext(cwd, "session-c", {
        version: 1,
        launchAppendix: "Launch appendix body",
        dirtyWorktree: true,
      });
      assert.equal(writtenPath, sessionLaunchContextPath(cwd, "session-c"));
      assert.match(writtenPath, /launch-context\.json$/);
      assert.deepEqual(await readSessionLaunchContext(cwd, "session-c"), {
        version: 1,
        launchAppendix: "Launch appendix body",
        dirtyWorktree: true,
      });
      await removeSessionLaunchContext(cwd, "session-c");
      assert.equal(await readSessionLaunchContext(cwd, "session-c"), null);
      await assert.rejects(access(writtenPath));
      assert.equal(await readFile(projectAgentsMd, "utf-8"), projectContent);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it("withholds leader-only context, memory, ralph gate and launch appendix from native explorer children", async () => {
    const cwd = await makeTempDir();
    try {
      const rootSessionId = "root-native";
      await sessionContext(cwd, rootSessionId, "startup");
      await writeSkillActive(cwd, rootSessionId, [
        { skill: "team", phase: "running" },
        { skill: "ralph", phase: "starting" },
      ]);
      await writeFile(
        join(cwd, ".omx", "project-memory.json"),
        JSON.stringify({
          techStack: "ROOT_VISIBLE_MEMORY",
          directives: [{
            directive: "Keep leader scope",
            priority: "high",
            timestamp: new Date().toISOString(),
          }],
        }),
      );
      await writeFile(
        join(cwd, ".omx", "notepad.md"),
        "## PRIORITY\nROOT_VISIBLE_PRIORITY\n",
      );
      await mkdir(join(cwd, ".omx", "wiki"), { recursive: true });
      await writeFile(
        join(cwd, ".omx", "wiki", "legacy.md"),
        "# Legacy wiki page\n",
      );
      const appendix = "LEADER_ONLY_LAUNCH_APPENDIX";
      await writeSessionLaunchContext(cwd, rootSessionId, {
        version: 1,
        launchAppendix: appendix,
        dirtyWorktree: true,
      });

      const rootContext = await sessionContext(cwd, rootSessionId, "startup");
      assert.ok(rootContext.includes(appendix));
      assert.match(rootContext, /\*\*Ralph Ralplan-First Gate:\*\*/);
      assert.match(rootContext, /\*\*Orchestration Mode:\*\* team/);
      assert.match(rootContext, /\[Project memory\]/);
      assert.match(rootContext, /ROOT_VISIBLE_MEMORY/);
      assert.match(rootContext, /\[Priority notes\]/);
      assert.match(rootContext, /ROOT_VISIBLE_PRIORITY/);
      assert.match(rootContext, /\[OMX Wiki:/);

      const transcriptPath = join(cwd, "agent-child.jsonl");
      await writeFile(
        transcriptPath,
        `${JSON.stringify({
          type: "session_meta",
          payload: {
            id: "child-native",
            source: {
              subagent: {
                thread_spawn: { parent_thread_id: rootSessionId, agent_role: "explorer" },
              },
            },
          },
        })}\n`,
      );
      const childResult = await dispatchCodexNativeHook(
        {
          hook_event_name: "SessionStart",
          cwd,
          session_id: "child-native",
          source: "startup",
          transcript_path: transcriptPath,
        },
        { cwd, sessionOwnerPid: process.pid },
      );
      const childContext = String(
        (childResult.outputJson as { hookSpecificOutput?: { additionalContext?: string } } | null)
          ?.hookSpecificOutput?.additionalContext ?? "",
      );

      assert.match(childContext, /\*\*Native Subagent Routing:\*\*/);
      assert.match(childContext, /\*\*Standing Directives:\*\*/);
      assert.match(childContext, /Keep leader scope/);
      assert.equal(childContext.includes("[Project memory]"), false);
      assert.equal(childContext.includes("ROOT_VISIBLE_MEMORY"), false);
      assert.equal(childContext.includes("[Priority notes]"), false);
      assert.equal(childContext.includes("ROOT_VISIBLE_PRIORITY"), false);
      assert.equal(childContext.includes("[OMX Wiki:"), false);
      assert.equal(
        childContext.includes("Before spawning a native subagent or assigning a Team worker, put the relevant project memory"),
        false,
      );
      assert.equal(childContext.includes(appendix), false);
      assert.equal(childContext.includes("Ralph Ralplan-First Gate"), false);
      assert.equal(childContext.includes("**Orchestration Mode:** team"), false);
      assert.equal(childContext.includes(DIRTY_WORKTREE_GUIDANCE), false);
      assert.match(
        rootContext,
        /Before spawning a native subagent or assigning a Team worker, put the relevant project memory, priority notes, and wiki facts in the brief or task; native subagents and Team workers do not receive those automatically\./,
      );
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it("withholds leader-only active subagent summary from native children", async () => {
    const cwd = await makeTempDir();
    try {
      const rootSessionId = "root-native";
      await sessionContext(cwd, rootSessionId, "startup");
      const transcriptPath = join(cwd, "agent-child.jsonl");
      await writeFile(
        transcriptPath,
        `${JSON.stringify({
          type: "session_meta",
          payload: {
            id: "child-native",
            source: {
              subagent: {
                thread_spawn: { parent_thread_id: rootSessionId, agent_role: "explorer" },
              },
            },
          },
        })}\n`,
      );
      const childResult = await dispatchCodexNativeHook(
        {
          hook_event_name: "SessionStart",
          cwd,
          session_id: "child-native",
          source: "startup",
          transcript_path: transcriptPath,
        },
        { cwd, sessionOwnerPid: process.pid },
      );
      const childContext = String(
        (childResult.outputJson as { hookSpecificOutput?: { additionalContext?: string } } | null)
          ?.hookSpecificOutput?.additionalContext ?? "",
      );
      assert.match(childContext, /\*\*Native Subagent Routing:\*\*/);
      assert.equal(childContext.includes("[Subagents]"), false);

      const leaderContext = await sessionContext(cwd, rootSessionId, "resume");
      assert.match(leaderContext, /\[Subagents\]\n- active subagent threads: 1/);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it("does not repeat stale dirty-worktree guidance after the worktree is clean", async () => {
    const cwd = await makeTempDir();
    try {
      const git = (...args: string[]) => execFileSync("git", args, { cwd, stdio: "ignore" });
      git("init");
      git("config", "user.email", "test@example.com");
      git("config", "user.name", "Test User");

      const sessionId = "dirty-recheck-session";
      await writeSessionLaunchContext(cwd, sessionId, {
        version: 1,
        dirtyWorktree: true,
      });
      await writeFile(join(cwd, "tracked.txt"), "dirty change\n");
      git("add", "tracked.txt");

      const dirtyContext = await sessionContext(cwd, sessionId, "startup");
      assert.ok(dirtyContext.includes(DIRTY_WORKTREE_GUIDANCE));

      git("commit", "-m", "resolve dirty state");

      for (const source of ["startup", "resume", "clear", "compact", "fork"] as const) {
        const cleanContext = await sessionContext(cwd, sessionId, source);
        assert.equal(cleanContext.includes(DIRTY_WORKTREE_GUIDANCE), false, source);
        assert.equal(
          cleanContext.includes("## Session start: dirty worktree detected"),
          false,
          source,
        );
      }
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it("formats active session modes deterministically for hook assembly", async () => {
    const cwd = await makeTempDir();
    try {
      const sessionId = "format-modes";
      const sessionDir = await writeSkillActive(cwd, sessionId, [
        { skill: "team", phase: "running" },
        { skill: "ralph", phase: "executing" },
      ]);
      await writeFile(
        join(sessionDir, "ralph-state.json"),
        JSON.stringify({ active: true, iteration: 2, max_iterations: 5, current_phase: "executing" }),
      );
      const modes = await readActiveSessionModes(cwd, sessionId);
      assert.equal(
        formatActiveSessionModes(modes),
        ["- ralph: iteration 2/5, phase: executing", "- team: phase: running"].join("\n"),
      );
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
});
