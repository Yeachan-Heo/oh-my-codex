import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, rm, mkdir } from "fs/promises";
import { dirname, join } from "path";
import { existsSync } from "fs";
import { tmpdir } from "os";
import { addGeneratedAgentsMarker, upsertManagedAgentsBlock } from "../../utils/agents-md.js";
import {
  analyzeWorkerGuidance,
  generateWorkerOverlay,
  applyWorkerOverlay,
  stripWorkerOverlay,
  generateWorkerRootAgentsContent,
  writeTeamWorkerInstructionsFile,
  writeWorkerRoleInstructionsFile,
  writeWorkerWorktreeRootAgentsFile,
  removeWorkerWorktreeRootAgentsFile,
  removeTeamWorkerInstructionsFile,
  generateInitialInbox,
  generateTaskAssignmentInbox,
  generateShutdownInbox,
  generateTriggerMessage,
  buildTriggerDirective,
  generateMailboxTriggerMessage,
  buildMailboxTriggerDirective,
  generateLeaderMailboxTriggerMessage,
  buildLeaderMailboxTriggerDirective,
} from "../worker-bootstrap.js";
import { composeRoleInstructionsForRole } from "../../agents/native-config.js";
import { buildTeamWorkerGoalInstruction } from "../goal-workflow.js";
import {
  normalizeUltragoalTeamContext,
  reconcilePersistedTeamUltragoalContext,
  renderLeaderOwnedUltragoalContextSection,
  resolveLeaderOwnedUltragoalContext,
  resolveLeaderOwnedUltragoalContextOutcome,
} from "../ultragoal-context.js";
import type { TeamTask } from "../state.js";

function setMockCodexHome(codexHomePath: string): () => void {
  const previous = process.env.CODEX_HOME;
  process.env.CODEX_HOME = codexHomePath;
  return () => {
    if (typeof previous === "string") process.env.CODEX_HOME = previous;
    else delete process.env.CODEX_HOME;
  };
}

describe("worker bootstrap", () => {
  it("worker skill lifecycle instructions are claim-safe (issue #448)", async () => {
    const workerSkill = await readFile(
      join(process.cwd(), "skills", "worker", "SKILL.md"),
      "utf8",
    );

    assert.match(workerSkill, /omx team api claim-task/);
    assert.match(workerSkill, /omx team api transition-task-status/);
    assert.match(workerSkill, /release-task-claim/);
    assert.match(
      workerSkill,
      /\$\{CODEX_HOME:-~\/\.codex\}\/skills\/worker\/SKILL\.md/,
    );
    assert.doesNotMatch(workerSkill, /Write completion to the task file/i);
    assert.doesNotMatch(
      workerSkill,
      /`?\{"status":"completed","result":"\.\.\."\}`?/,
    );
    assert.doesNotMatch(
      workerSkill,
      /`?\{"status":"failed","error":"\.\.\."\}`?/,
    );
  });

  it("slim team and worker cards defer durable coordination rules to AGENTS.md", async () => {
    const teamSkill = await readFile(join(process.cwd(), "skills", "team", "SKILL.md"), "utf8");
    const workerSkill = await readFile(join(process.cwd(), "skills", "worker", "SKILL.md"), "utf8");

    assert.match(teamSkill, /explicit `\$team` request|omx team/i);
    assert.match(teamSkill, /tmux/i);
    assert.match(teamSkill, /AGENTS\.md#durable-runtime-invariants-canonical-ssot/i);
    assert.match(workerSkill, /OMX_TEAM_WORKER/i);
    assert.match(workerSkill, /claim-task/);
    assert.match(workerSkill, /transition-task-status/);
    assert.match(workerSkill, /AGENTS\.md#durable-runtime-invariants-canonical-ssot/i);
    assert.ok(teamSkill.split("\n").length <= 120, `team skill should remain slim (<=120 lines)`);
    assert.ok(workerSkill.split("\n").length <= 120, `worker skill should remain slim (<=120 lines)`);
  });

  it("generateWorkerOverlay produces markdown with correct start/end markers", () => {
    const overlay = generateWorkerOverlay("alpha-team");

    assert.match(overlay, /<!-- OMX:TEAM:WORKER:START -->/);
    assert.match(overlay, /<!-- OMX:TEAM:WORKER:END -->/);
  });

  it("generateWorkerOverlay includes the team name", () => {
    const overlay = generateWorkerOverlay("my-team");
    assert.match(overlay, /team "my-team"/);
    assert.match(
      overlay,
      /\$\{CODEX_HOME:-~\/\.codex\}\/skills\/worker\/SKILL\.md/,
    );
    assert.match(overlay, /<leader_cwd>\/\.codex\/skills\/worker\/SKILL\.md/);
    assert.match(overlay, /Resolve canonical team state root/i);
    assert.match(overlay, /<team_state_root>\/team\/my-team\/tasks/);
    assert.match(overlay, /tasks\/task-<id>\.json/);
    assert.match(overlay, /task_id: "<id>"/);
    assert.match(overlay, /omx team api claim-task/);
    assert.match(overlay, /omx team api transition-task-status/);
    assert.match(overlay, /omx team api release-task-claim/);
    assert.doesNotMatch(
      overlay,
      /On completion: write \{"status": "completed"/,
    );
    assert.match(
      overlay,
      /You may spawn Codex native subagents when parallel execution improves throughput/,
    );
    assert.match(
      overlay,
      /Use subagents only for independent, bounded subtasks/,
    );
    assert.match(
      overlay,
      /do not pass workingDirectory unless the lead explicitly tells you to/,
    );
    assert.doesNotMatch(overlay, /tasks\/\{id\}\.json/);
  });

  it("includes concise CodeGraph guidance for shared leader indexes", () => {
    const content = generateWorkerRootAgentsContent({
      teamName: "alpha",
      workerName: "worker-1",
      workerRole: "executor",
      rolePromptContent: "execute",
      teamStateRoot: "/repo/.omx/state",
      leaderCwd: "/repo",
      worktreePath: "/repo/.omx/team/alpha/worktrees/worker-1",
      toolContext: {
        repoRoot: "/repo",
        worktreeRoot: "/repo/.omx/team/alpha/worktrees/worker-1",
        gitCommonDir: "/repo/.git",
        worktreeScope: "team",
        codeGraphMode: "shared",
        codeGraphProjectPath: "/repo",
        codeGraphDbPath: "/repo/.codegraph/codegraph.db",
        codeGraphSource: "leader-shared",
        requestedCodeGraphMode: "auto",
      },
    });

    assert.match(content, /## CodeGraph/);
    assert.match(content, /shared leader index/);
    assert.match(content, /not branch-accurate for worktree-only changes/);
    assert.match(content, /does not install CodeGraph, auto-index worktrees, or copy\/symlink/);
  });

  it("applyWorkerOverlay appends to existing AGENTS.md content", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "omx-worker-bootstrap-"));
    try {
      const agentsMdPath = join(cwd, "AGENTS.md");
      await writeFile(agentsMdPath, "# Base AGENTS\n\nBase content.\n", "utf8");

      const overlay = generateWorkerOverlay("team-a");
      await applyWorkerOverlay(agentsMdPath, overlay);

      const content = await readFile(agentsMdPath, "utf8");
      assert.match(content, /# Base AGENTS/);
      assert.match(content, /Base content\./);
      assert.match(content, /<!-- OMX:TEAM:WORKER:START -->/);
      assert.match(content, /<!-- OMX:TEAM:WORKER:END -->/);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it("applyWorkerOverlay is idempotent (calling twice doesn't duplicate)", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "omx-worker-bootstrap-"));
    try {
      const agentsMdPath = join(cwd, "AGENTS.md");
      await writeFile(agentsMdPath, "# Base\n", "utf8");

      const overlay = generateWorkerOverlay("team-idempotent");
      await applyWorkerOverlay(agentsMdPath, overlay);
      await applyWorkerOverlay(agentsMdPath, overlay);

      const content = await readFile(agentsMdPath, "utf8");
      const starts = content.match(/<!-- OMX:TEAM:WORKER:START -->/g) ?? [];
      const ends = content.match(/<!-- OMX:TEAM:WORKER:END -->/g) ?? [];

      assert.equal(starts.length, 1);
      assert.equal(ends.length, 1);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it("stripWorkerOverlay removes the overlay section", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "omx-worker-bootstrap-"));
    try {
      const agentsMdPath = join(cwd, "AGENTS.md");
      const base = "# Base\n\nKeep me.\n";
      const overlay = generateWorkerOverlay("team-strip");

      await writeFile(agentsMdPath, `${base}\n${overlay}\n`, "utf8");
      await stripWorkerOverlay(agentsMdPath);

      const content = await readFile(agentsMdPath, "utf8");
      assert.match(content, /# Base/);
      assert.match(content, /Keep me\./);
      assert.doesNotMatch(content, /<!-- OMX:TEAM:WORKER:START -->/);
      assert.doesNotMatch(content, /<!-- OMX:TEAM:WORKER:END -->/);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it("stripWorkerOverlay is idempotent (calling on already-stripped is no-op)", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "omx-worker-bootstrap-"));
    try {
      const agentsMdPath = join(cwd, "AGENTS.md");
      await writeFile(agentsMdPath, "# Base only\n", "utf8");

      const before = await readFile(agentsMdPath, "utf8");
      await stripWorkerOverlay(agentsMdPath);
      const afterFirst = await readFile(agentsMdPath, "utf8");
      await stripWorkerOverlay(agentsMdPath);
      const afterSecond = await readFile(agentsMdPath, "utf8");

      assert.equal(afterFirst, before);
      assert.equal(afterSecond, before);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it("applyWorkerOverlay works on non-existent file (creates it)", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "omx-worker-bootstrap-"));
    try {
      const agentsMdPath = join(cwd, "AGENTS.md");
      const overlay = generateWorkerOverlay("new-team");

      await applyWorkerOverlay(agentsMdPath, overlay);

      const content = await readFile(agentsMdPath, "utf8");
      assert.match(content, /<!-- OMX:TEAM:WORKER:START -->/);
      assert.match(content, /team "new-team"/);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it("applyWorkerOverlay reaps stale AGENTS lock directory", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "omx-worker-bootstrap-"));
    try {
      const agentsMdPath = join(cwd, "AGENTS.md");
      const lockPath = join(cwd, ".omx", "state", "agents-md.lock");
      await mkdir(lockPath, { recursive: true });
      await writeFile(
        join(lockPath, "owner.json"),
        JSON.stringify({ pid: 999_999_999, ts: Date.now() - 60_000 }),
        "utf8",
      );

      await writeFile(agentsMdPath, "# Base\n", "utf8");
      const overlay = generateWorkerOverlay("team-stale-lock");
      await applyWorkerOverlay(agentsMdPath, overlay);

      const content = await readFile(agentsMdPath, "utf8");
      assert.match(content, /team "team-stale-lock"/);
      await assert.rejects(readFile(join(lockPath, "owner.json"), "utf8"));
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it("generateInitialInbox includes worker name, team name, and all tasks", () => {
    const tasks: TeamTask[] = [
      {
        id: "1",
        subject: "First task",
        description: "Do first thing",
        status: "pending",
        created_at: new Date().toISOString(),
      },
      {
        id: "2",
        subject: "Second task",
        description: "Do second thing",
        status: "in_progress",
        created_at: new Date().toISOString(),
      },
    ];

    const inbox = generateInitialInbox(
      "worker-1",
      "team-inbox",
      "executor",
      tasks,
    );

    assert.match(inbox, /# Worker Assignment: worker-1/);
    assert.match(inbox, /\*\*Team:\*\* team-inbox/);
    assert.match(inbox, /\*\*Role:\*\* executor/);
    assert.match(inbox, /\*\*Task 1\*\*: First task/);
    assert.match(inbox, /\*\*Task 2\*\*: Second task/);
    assert.match(inbox, /Resolve canonical team state root/);
    assert.match(
      inbox,
      /<team_state_root>\/team\/team-inbox\/tasks\/task-<id>\.json/,
    );
    assert.match(inbox, /omx team api claim-task/);
    assert.doesNotMatch(inbox, /Do NOT re-claim|claim_token:/);
    assert.match(inbox, /omx team api transition-task-status/);
    assert.match(inbox, /omx team api release-task-claim/);
    assert.match(
      inbox,
      /\$\{CODEX_HOME:-~\/\.codex\}\/skills\/worker\/SKILL\.md/,
    );
    assert.match(inbox, /\/\.codex\/skills\/worker\/SKILL\.md/);
    assert.match(inbox, /ACK: worker-1 initialized/);
    assert.match(inbox, /Mailbox Delivery Protocol \(Required\)/);
    assert.match(inbox, /mailbox-mark-delivered/);
    assert.match(
      inbox,
      /continue executing your assigned work or the next feasible task/i,
    );
    assert.doesNotMatch(
      inbox,
      /Write `\{"status": "completed", "result": "brief summary"\}` to the task file/,
    );
    assert.match(inbox, /Verification Requirements/);
    assert.match(inbox, /Fix-Verify Loop/);
  });

  it("generateInitialInbox renders leader-owned Ultragoal context without worker goal authority", () => {
    const tasks: TeamTask[] = [{
      id: "1",
      subject: "Team runtime bridge",
      description: "Implement Team + Ultragoal bridge",
      status: "pending",
      created_at: new Date().toISOString(),
    }];
    const contextSection = renderLeaderOwnedUltragoalContextSection({
      kind: "leader_owned_ultragoal_context",
      goalsPath: ".omx/ultragoal/goals.json",
      ledgerPath: ".omx/ultragoal/ledger.jsonl",
      activeGoalId: "G001-team-runtime-bridge",
      activeGoalTitle: "Team runtime bridge",
      codexGoalMode: "aggregate",
      checkpointPolicy: "fresh_leader_get_goal_required",
    });

    const inbox = generateInitialInbox("worker-1", "team-inbox", "executor", tasks, {
      approvedContextSection: contextSection,
    });

    assert.match(inbox, /Leader-owned Ultragoal context/);
    assert.match(inbox, /\.omx\/ultragoal\/goals\.json/);
    assert.match(inbox, /\.omx\/ultragoal\/ledger\.jsonl/);
    assert.match(inbox, /G001-team-runtime-bridge/);
    assert.match(inbox, /omx ultragoal checkpoint/);
    assert.match(inbox, /--codex-goal-json/);
    assert.match(inbox, /workers do not own Ultragoal goal state/);
    assert.doesNotMatch(inbox, /worker-owned ultragoal ledger/i);
    assert.doesNotMatch(inbox, /will auto-?launch Team from Ultragoal/i);
  });

  it("rejects unsafe Ultragoal goal IDs before rendering shell checkpoint templates", () => {
    const context = normalizeUltragoalTeamContext({
      kind: "leader_owned_ultragoal_context",
      goalsPath: ".omx/ultragoal/goals.json",
      ledgerPath: ".omx/ultragoal/ledger.jsonl",
      activeGoalId: "G001-runtime; touch /tmp/pwned",
      codexGoalMode: "aggregate",
      checkpointPolicy: "fresh_leader_get_goal_required",
    });

    assert.equal(context, null);
  });

  it("preserves legacy Ultragoal per-story mode when goals.json omits codexGoalMode", async () => {
    const wd = await mkdtemp(join(tmpdir(), "omx-team-ultragoal-legacy-"));
    try {
      await mkdir(join(wd, ".omx", "ultragoal"), { recursive: true });
      await writeFile(
        join(wd, ".omx", "ultragoal", "goals.json"),
        `${JSON.stringify({
          version: 1,
          activeGoalId: "G001-legacy-story",
          goals: [{
            id: "G001-legacy-story",
            title: "Legacy story",
            status: "in_progress",
          }],
        })}\n`,
      );

      const context = await resolveLeaderOwnedUltragoalContext(wd);

      assert.equal(context?.activeGoalId, "G001-legacy-story");
      assert.equal(context?.codexGoalMode, "per_story");
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it("ignores completed or idle Ultragoal plans without an active goal", async () => {
    const wd = await mkdtemp(join(tmpdir(), "omx-team-ultragoal-idle-"));
    try {
      await mkdir(join(wd, ".omx", "ultragoal"), { recursive: true });
      await writeFile(
        join(wd, ".omx", "ultragoal", "goals.json"),
        `${JSON.stringify({
          version: 1,
          goals: [{
            id: "G001-done",
            title: "Done story",
            status: "complete",
          }],
        })}\n`,
      );

      const context = await resolveLeaderOwnedUltragoalContext(wd);

      assert.equal(context, null);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it("fails closed when present Ultragoal goals.json has an invalid codexGoalMode", async () => {
    const wd = await mkdtemp(join(tmpdir(), "omx-team-ultragoal-bad-mode-"));
    try {
      await mkdir(join(wd, ".omx", "ultragoal"), { recursive: true });
      await writeFile(
        join(wd, ".omx", "ultragoal", "goals.json"),
        `${JSON.stringify({
          version: 1,
          activeGoalId: "G001-active",
          codexGoalMode: "surprise",
          goals: [{
            id: "G001-active",
            title: "Active story",
            status: "in_progress",
          }],
        })}\n`,
      );

      await assert.rejects(
        () => resolveLeaderOwnedUltragoalContext(wd),
        /invalid_ultragoal_team_context:invalid_codex_goal_mode/,
      );
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it("fails closed when active Ultragoal goal is not in progress", async () => {
    const wd = await mkdtemp(join(tmpdir(), "omx-team-ultragoal-stale-active-"));
    try {
      await mkdir(join(wd, ".omx", "ultragoal"), { recursive: true });
      await writeFile(
        join(wd, ".omx", "ultragoal", "goals.json"),
        `${JSON.stringify({
          version: 1,
          activeGoalId: "G001-done",
          goals: [{
            id: "G001-done",
            title: "Done story",
            status: "complete",
          }],
        })}\n`,
      );

      await assert.rejects(
        () => resolveLeaderOwnedUltragoalContext(wd),
        /invalid_ultragoal_team_context:active_goal_not_in_progress:G001-done/,
      );
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it("fails closed when present Ultragoal goals.json is malformed", async () => {
    const wd = await mkdtemp(join(tmpdir(), "omx-team-ultragoal-malformed-"));
    try {
      await mkdir(join(wd, ".omx", "ultragoal"), { recursive: true });
      await writeFile(join(wd, ".omx", "ultragoal", "goals.json"), "{bad json\n");

      await assert.rejects(
        () => resolveLeaderOwnedUltragoalContext(wd),
        /invalid_ultragoal_team_context:malformed_goals_json/,
      );
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it("resolves invalid Ultragoal artifacts as optional warnings for unrelated Team startup", async () => {
    const wd = await mkdtemp(join(tmpdir(), "omx-team-ultragoal-optional-"));
    try {
      await mkdir(join(wd, ".omx", "ultragoal"), { recursive: true });
      await writeFile(join(wd, ".omx", "ultragoal", "goals.json"), "{bad json\n");

      const outcome = await resolveLeaderOwnedUltragoalContextOutcome(wd);

      assert.equal(outcome.status, "malformed");
      assert.equal(outcome.context, null);
      assert.match(outcome.warning?.message ?? "", /malformed_goals_json/);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it("reconciles persisted Ultragoal context against current active goals", async () => {
    const wd = await mkdtemp(join(tmpdir(), "omx-team-ultragoal-reconcile-"));
    try {
      await mkdir(join(wd, ".omx", "ultragoal"), { recursive: true });
      await writeFile(
        join(wd, ".omx", "ultragoal", "goals.json"),
        `${JSON.stringify({
          version: 1,
          activeGoalId: "G002-current",
          codexGoalMode: "aggregate",
          goals: [{
            id: "G002-current",
            title: "Current story",
            status: "in_progress",
          }],
        })}\n`,
      );

      const stale = await reconcilePersistedTeamUltragoalContext(wd, {
        kind: "leader_owned_ultragoal_context",
        goalsPath: ".omx/ultragoal/goals.json",
        ledgerPath: ".omx/ultragoal/ledger.jsonl",
        activeGoalId: "G001-old",
        codexGoalMode: "aggregate",
        checkpointPolicy: "fresh_leader_get_goal_required",
      });
      assert.equal(stale.status, "mismatched");
      assert.equal(stale.context, null);

      const valid = await reconcilePersistedTeamUltragoalContext(wd, {
        kind: "leader_owned_ultragoal_context",
        goalsPath: ".omx/ultragoal/goals.json",
        ledgerPath: ".omx/ultragoal/ledger.jsonl",
        activeGoalId: "G002-current",
        codexGoalMode: "aggregate",
        checkpointPolicy: "fresh_leader_get_goal_required",
      });
      assert.equal(valid.status, "valid");
      assert.equal(valid.context?.activeGoalId, "G002-current");
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it("fails closed when present Ultragoal goals.json has an unsafe active goal id", async () => {
    const wd = await mkdtemp(join(tmpdir(), "omx-team-ultragoal-unsafe-"));
    try {
      await mkdir(join(wd, ".omx", "ultragoal"), { recursive: true });
      await writeFile(
        join(wd, ".omx", "ultragoal", "goals.json"),
        `${JSON.stringify({
          version: 1,
          activeGoalId: "G001-unsafe; touch /tmp/pwned",
          goals: [],
        })}\n`,
      );

      await assert.rejects(
        () => resolveLeaderOwnedUltragoalContext(wd),
        /invalid_ultragoal_team_context:unsafe_active_goal_id/,
      );
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });




  it("generateInitialInbox includes scrum/team worker goal handoff tied to task IDs and claims", () => {
    const tasks: TeamTask[] = [{
      id: "4",
      subject: "Implement team goal workflow",
      description: "Wire per-worker goals into bootstrap",
      status: "in_progress",
      owner: "worker-4",
      created_at: new Date(0).toISOString(),
      claim: {
        owner: "worker-4",
        token: "claim-token",
        leased_until: "2026-05-04T12:32:13.456Z",
      },
    }];

    const workerGoalInstruction = buildTeamWorkerGoalInstruction(
      "team-goal",
      "worker-4",
      tasks,
      { teamStateRoot: "/tmp/.omx/state" },
    );
    const inbox = generateInitialInbox("worker-4", "team-goal", "executor", tasks, {
      teamStateRoot: "/tmp/.omx/state",
      workerGoalInstruction,
    });

    assert.match(inbox, /## Scrum \/ Team Goal Workflow/);
    assert.match(inbox, /task IDs 4 instead of creating a duplicate task list/);
    assert.match(inbox, /Task 4: Implement team goal workflow/);
    assert.match(inbox, /active claim owner: worker-4 until 2026-05-04T12:32:13\.456Z/);
    assert.match(inbox, /Durable OMX source of truth/);
    assert.match(inbox, /logical Codex goal handoff only/);
    assert.doesNotMatch(inbox, /\/tmp\/\.omx\/state\/goals\/team/);
    assert.doesNotMatch(inbox, /leader-audit\.json/);
    assert.match(inbox, /get_goal/);
    assert.match(inbox, /create_goal.*only when no active goal exists/i);
    assert.match(inbox, /update_goal\(\{status: "complete"\}\).*verification evidence/i);
    assert.match(inbox, /shell\/team APIs persist only OMX artifacts and task state/);
  });


  it("generateInitialInbox includes repo-aware decomposition ownership hints", () => {
    const inbox = generateInitialInbox(
      "worker-1",
      "team-dag",
      "executor",
      [
        {
          id: "1",
          subject: "Implement DAG importer",
          description: "Implement repo-aware decomposition",
          status: "pending",
          owner: "worker-1",
          role: "executor",
          created_at: "2026-04-27T00:00:00.000Z",
          depends_on: ["0"],
          filePaths: ["src/team/repo-aware-decomposition.ts"],
          domains: ["team decomposition"],
          lane: "implementation",
          allocation_reason: "preserves low-overlap file/domain ownership",
        } as TeamTask,
      ],
    );

    assert.match(inbox, /Depends on: 0/);
    assert.match(inbox, /File paths: src\/team\/repo-aware-decomposition\.ts/);
    assert.match(inbox, /Domains: team decomposition/);
    assert.match(inbox, /Lane: implementation/);
    assert.match(inbox, /Allocation reason: preserves low-overlap file\/domain ownership/);
  });

  it("generateInitialInbox shows blocked_by info for blocked tasks", () => {
    const tasks: TeamTask[] = [
      {
        id: "3",
        subject: "Blocked task",
        description: "Wait on dependencies",
        status: "pending",
        blocked_by: ["1", "2"],
        created_at: new Date().toISOString(),
      },
    ];

    const inbox = generateInitialInbox(
      "worker-2",
      "team-blocked",
      "executor",
      tasks,
    );
    assert.match(inbox, /Blocked by: 1, 2/);
  });

  it("generateInitialInbox uses workerRole when provided", () => {
    const tasks: TeamTask[] = [
      {
        id: "1",
        subject: "Test task",
        description: "Write tests",
        status: "pending",
        created_at: new Date().toISOString(),
      },
    ];
    const inbox = generateInitialInbox(
      "worker-1",
      "team-role",
      "executor",
      tasks,
      {
        workerRole: "test-engineer",
      },
    );
    assert.match(inbox, /\*\*Role:\*\* test-engineer/);
    assert.doesNotMatch(inbox, /\*\*Role:\*\* executor/);
  });

  it("generateInitialInbox includes specialization section when rolePromptContent provided", () => {
    const tasks: TeamTask[] = [
      {
        id: "1",
        subject: "Design UI",
        description: "Build component",
        status: "pending",
        created_at: new Date().toISOString(),
      },
    ];
    const inbox = generateInitialInbox(
      "worker-2",
      "team-spec",
      "executor",
      tasks,
      {
        workerRole: "designer",
        rolePromptContent:
          "You focus on UI/UX design and component architecture.",
      },
    );
    assert.match(inbox, /## Your Specialization/);
    assert.match(inbox, /\*\*designer\*\* agent/);
    assert.match(inbox, /UI\/UX design and component architecture/);
  });

  it("generateInitialInbox omits specialization section when no rolePromptContent", () => {
    const tasks: TeamTask[] = [
      {
        id: "1",
        subject: "Task",
        description: "Do work",
        status: "pending",
        created_at: new Date().toISOString(),
      },
    ];
    const inbox = generateInitialInbox(
      "worker-1",
      "team-no-spec",
      "executor",
      tasks,
      {
        workerRole: "executor",
      },
    );
    assert.doesNotMatch(inbox, /## Your Specialization/);
  });

  it("generateInitialInbox shows task role in task list", () => {
    const tasks: TeamTask[] = [
      {
        id: "1",
        subject: "Test task",
        description: "Write tests",
        status: "pending",
        role: "test-engineer",
        created_at: new Date().toISOString(),
      },
    ];
    const inbox = generateInitialInbox(
      "worker-1",
      "team-task-role",
      "executor",
      tasks,
    );
    assert.match(inbox, /Role: test-engineer/);
  });



  it("generateInitialInbox includes coordination gate but keeps independent fan-out lightweight", () => {
    const tasks: TeamTask[] = [{
      id: "9",
      subject: "Independent docs sweep",
      description: "Fan-out read-only sweep: each worker checks a separate doc with no shared files.",
      status: "pending",
      created_at: new Date(0).toISOString(),
      coordination: { mode: "lightweight", activation_reasons: ["explicit_independent_fanout"] },
    }];

    const inbox = generateInitialInbox("worker-1", "team-lightweight", "executor", tasks);

    assert.match(inbox, /Team Coordination Gate/);
    assert.match(inbox, /Use the lightweight path for independent fan-out/i);
    assert.doesNotMatch(inbox, /Team Coordination Protocol — Task 9/);
    assert.doesNotMatch(inbox, /Coordination protocol: coordinated/);
  });

  it("generateInitialInbox includes Team Big Five and ATEM protocol for coordinated tasks", () => {
    const tasks: TeamTask[] = [{
      id: "10",
      subject: "Integrate shared runtime and tests",
      description: "Coordinate handoff across a shared runtime contract and e2e verification.",
      status: "pending",
      depends_on: ["3"],
      created_at: new Date(0).toISOString(),
      coordination: {
        mode: "coordinated",
        activation_reasons: ["task_dependencies", "cross_boundary_or_handoff_language"],
        required_mechanisms: [
          "shared_mental_model",
          "closed_loop_communication",
          "mutual_performance_monitoring",
          "backup_behavior",
          "adaptability_checkpoint",
          "team_orientation",
        ],
      },
    }];

    const inbox = generateInitialInbox("worker-1", "team-coordinated", "executor", tasks);

    assert.match(inbox, /Team Big Five \/ ATEM Coordination Protocol/);
    assert.match(inbox, /Team Coordination Protocol — Task 10/);
    assert.match(inbox, /shared mental model \/ single source of truth/i);
    assert.match(inbox, /Closed-loop communication \/ ACK-readback handoffs/i);
    assert.match(inbox, /Mutual performance monitoring at boundaries/i);
    assert.match(inbox, /Backup behavior/i);
    assert.match(inbox, /Adaptability checkpoint/i);
    assert.match(inbox, /Team orientation/i);
    assert.match(inbox, /Coordination protocol: coordinated/);
  });

  it("generateInitialInbox falls back to the full coordination checklist for invalid mechanism metadata", () => {
    const tasks: TeamTask[] = [{
      id: "11",
      subject: "Integrate shared runtime and tests",
      description: "Coordinate handoff across a shared runtime contract and e2e verification.",
      status: "pending",
      created_at: new Date(0).toISOString(),
      coordination: {
        mode: "coordinated",
        activation_reasons: ["cross_boundary_or_handoff_language"],
        required_mechanisms: ["bogus-mechanism"],
      } as unknown as TeamTask["coordination"],
    }];

    const inbox = generateInitialInbox("worker-1", "team-coordinated", "executor", tasks);

    assert.match(inbox, /Team Coordination Protocol — Task 11/);
    assert.match(inbox, /shared mental model \/ single source of truth/i);
    assert.match(inbox, /Closed-loop communication \/ ACK-readback handoffs/i);
    assert.match(inbox, /Mutual performance monitoring at boundaries/i);
    assert.match(inbox, /Backup behavior/i);
    assert.match(inbox, /Adaptability checkpoint/i);
    assert.match(inbox, /Team orientation/i);
  });

  it("generateInitialInbox includes Native Subagent Delegation Contract for broad delegated tasks", () => {
    const tasks: TeamTask[] = [{
      id: "7",
      subject: "Investigate runtime failure",
      description: "Search runtime and debug flaky assignment behavior",
      status: "pending",
      created_at: new Date(0).toISOString(),
      delegation: {
        mode: "auto",
        max_parallel_subtasks: 3,
        required_parallel_probe: true,
        spawn_before_serial_search_threshold: 3,
        child_model_policy: "standard",
        child_model: "gpt-5.6-terra",
        subtask_candidates: ["Map runtime assignment flow", "Inspect bootstrap tests"],
        child_report_format: "bullets",
        skip_allowed_reason_required: true,
      },
    }];

    const inbox = generateInitialInbox("worker-1", "team-delegation", "executor", tasks);

    assert.match(inbox, /Native Subagent Delegation Contract/);
    assert.match(inbox, /Task 7/);
    assert.match(inbox, /before doing more than 3 serial repo-search\/read commands/i);
    assert.match(inbox, /spawn up to 3 Codex native subagents/i);
    assert.match(inbox, /gpt-5\.6-terra/);
    assert.match(inbox, /Map runtime assignment flow/);
    assert.match(inbox, /Subagent evidence reporting fields/);
    assert.match(inbox, /Delegation compliance evidence \(required for completion\)/);
    assert.match(inbox, /Subagent spawn evidence:/);
    assert.match(inbox, /Subagent skip reason:/);
    assert.match(inbox, /missing_delegation_compliance_evidence/);
  });

  it("generateInitialInbox resolves missing child_model through OMX_TEAM_CHILD_MODEL", () => {
    const previousChildModel = process.env.OMX_TEAM_CHILD_MODEL;
    process.env.OMX_TEAM_CHILD_MODEL = "team-child-override";
    try {
      const tasks: TeamTask[] = [{
        id: "12",
        subject: "Delegate bounded research",
        description: "Inspect independent implementation options",
        status: "pending",
        created_at: new Date(0).toISOString(),
        delegation: { mode: "auto" },
      }];

      const inbox = generateInitialInbox("worker-1", "team-delegation", "executor", tasks);
      assert.match(inbox, /Subagent model: team-child-override/);
    } finally {
      if (typeof previousChildModel === "string") process.env.OMX_TEAM_CHILD_MODEL = previousChildModel;
      else delete process.env.OMX_TEAM_CHILD_MODEL;
    }
  });

  it("generateInitialInbox keeps mode none tasks quiet about delegation contract", () => {
    const tasks: TeamTask[] = [{
      id: "8",
      subject: "Fix typo",
      description: "Fix one typo in README.md",
      status: "pending",
      created_at: new Date(0).toISOString(),
      delegation: { mode: "none" },
    }];

    const inbox = generateInitialInbox("worker-1", "team-narrow", "executor", tasks);

    assert.doesNotMatch(inbox, /Native Subagent Delegation Contract/);
    assert.doesNotMatch(inbox, /gpt-5\.6-terra/);
  });

  it("generateTaskAssignmentInbox includes task ID and description", () => {
    const inbox = generateTaskAssignmentInbox(
      "worker-3",
      "team-followup",
      "42",
      "Implement parser update",
    );

    assert.match(inbox, /\*\*Task ID:\*\* 42/);
    assert.match(inbox, /Implement parser update/);
    assert.match(inbox, /team_state_root/);
    assert.match(inbox, /team\/team-followup\/tasks\/task-42\.json/);
    assert.match(inbox, /omx team api claim-task/);
    assert.doesNotMatch(inbox, /Do NOT re-claim|claim_token:/);
    assert.match(inbox, /omx team api transition-task-status/);
    assert.match(inbox, /omx team api release-task-claim/);
    assert.doesNotMatch(
      inbox,
      /Write `\{"status": "completed", "result": "brief summary"\}` when done/,
    );
    assert.match(inbox, /Verification Requirements/);
    assert.match(inbox, /PASS\/FAIL/);
  });





  it("generateTaskAssignmentInbox includes worker goal handoff for task-object follow-ups", () => {
    const inbox = generateTaskAssignmentInbox(
      "worker-2",
      "team-followup-goal",
      {
        id: "9",
        subject: "Finish worker audit",
        description: "Complete the worker audit slice",
        status: "pending",
        created_at: new Date(0).toISOString(),
      },
    );

    assert.match(inbox, /## Scrum \/ Team Goal Workflow/);
    assert.match(inbox, /Task 9: Finish worker audit/);
    assert.match(inbox, /claim required before work/);
    assert.match(inbox, /Durable OMX source of truth/);
    assert.match(inbox, /logical Codex goal handoff only/);
    assert.match(inbox, /omx team api transition-task-status/);
    assert.doesNotMatch(inbox, /<team_state_root>\/goals\/team/);
    assert.doesNotMatch(inbox, /leader-audit\.json/);
  });


  it("generateTaskAssignmentInbox includes delegation contract for follow-up task object", () => {
    const inbox = generateTaskAssignmentInbox(
      "worker-3",
      "team-followup",
      {
        id: "42",
        subject: "Investigate parser regression",
        description: "Investigate parser regression across tests",
        status: "pending",
        created_at: new Date(0).toISOString(),
        delegation: {
          mode: "auto",
          max_parallel_subtasks: 3,
          required_parallel_probe: true,
          spawn_before_serial_search_threshold: 3,
          child_model_policy: "standard",
          child_model: "gpt-5.6-terra",
          subtask_candidates: ["Search parser references", "Review parser tests"],
          child_report_format: "bullets",
          skip_allowed_reason_required: true,
        },
      },
    );

    assert.match(inbox, /Native Subagent Delegation Contract/);
    assert.match(inbox, /spawn up to 3 Codex native subagents/i);
    assert.match(inbox, /gpt-5\.6-terra/);
    assert.match(inbox, /Search parser references/);
    assert.match(inbox, /Subagent spawn evidence:/);
    assert.match(inbox, /Subagent skip reason:/);
  });

  it("generateShutdownInbox contains exit instruction and concrete ack path", () => {
    const inbox = generateShutdownInbox("team-x", "worker-1");

    assert.match(inbox, /Shutdown Request/);
    assert.match(inbox, /team_state_root/);
    assert.match(inbox, /team\/team-x\/workers\/worker-1\/shutdown-ack\.json/);
    assert.match(inbox, /Type `exit` or press Ctrl\+C/);
  });

  it("generateTriggerMessage is always < 200 characters", () => {
    const message = generateTriggerMessage(
      "worker-very-long-name",
      "team-with-a-reasonably-long-name",
    );
    assert.ok(message.length < 200);
  });

  it("generateTriggerMessage does not contain [OMX_TMUX_INJECT]", () => {
    const message = generateTriggerMessage("worker-1", "team-safe");
    assert.equal(message.includes("[OMX_TMUX_INJECT]"), false);
  });

  it("generateTriggerMessage contains the inbox path", () => {
    const message = generateTriggerMessage("worker-9", "team-path");
    assert.match(
      message,
      /\.omx\/state\/team\/team-path\/workers\/worker-9\/inbox\.md/,
    );
    assert.match(message, /start work now/i);
    assert.match(message, /concrete progress/i);
    assert.match(message, /continue assigned work/i);
    assert.match(message, /next feasible task/i);
  });

  it("buildTriggerDirective keeps human text separate from orchestration intent", () => {
    const directive = buildTriggerDirective("worker-9", "team-path");
    assert.equal(directive.intent, "followup-relaunch");
    assert.match(directive.text, /\.omx\/state\/team\/team-path\/workers\/worker-9\/inbox\.md/);
    assert.doesNotMatch(directive.text, /OMX_INTENT/);
  });

  it("generateTriggerMessage uses provided state-root reference for worktree workers", () => {
    const message = generateTriggerMessage(
      "worker-9",
      "team-path",
      "$OMX_TEAM_STATE_ROOT",
    );
    assert.match(
      message,
      /\$OMX_TEAM_STATE_ROOT\/team\/team-path\/workers\/worker-9\/inbox\.md/,
    );
    assert.match(message, /work now/i);
    assert.match(message, /report progress/i);
    assert.match(message, /continue assigned work/i);
    assert.match(message, /next feasible task/i);
    assert.ok(message.length < 200);
  });

  it("generateMailboxTriggerMessage is always < 200 characters", () => {
    const message = generateMailboxTriggerMessage(
      "worker-long-name",
      "team-with-long-name",
      42,
    );
    assert.ok(message.length < 200);
  });

  it("generateMailboxTriggerMessage contains mailbox path and count", () => {
    const message = generateMailboxTriggerMessage("worker-2", "team-mail", 3);
    assert.match(message, /3 new message/);
    assert.match(
      message,
      /Read .*\.omx\/state\/team\/team-mail\/mailbox\/worker-2\.json/,
    );
    assert.match(message, /act now/i);
    assert.match(message, /concrete progress/i);
    assert.match(message, /continue assigned work/i);
    assert.match(message, /next feasible task/i);
  });

  it("buildMailboxTriggerDirective keeps mailbox review intent out of display text", () => {
    const directive = buildMailboxTriggerDirective("worker-2", "team-mail", 3);
    assert.equal(directive.intent, "pending-mailbox-review");
    assert.match(directive.text, /3 new message/);
    assert.doesNotMatch(directive.text, /OMX_INTENT/);
  });

  it("generateMailboxTriggerMessage uses provided state-root reference for worktree workers", () => {
    const message = generateMailboxTriggerMessage(
      "worker-2",
      "team-mail",
      3,
      "$OMX_TEAM_STATE_ROOT",
    );
    assert.match(message, /3 new msg/);
    assert.match(
      message,
      /read .*\$OMX_TEAM_STATE_ROOT\/team\/team-mail\/mailbox\/worker-2\.json/i,
    );
    assert.match(message, /act/i);
    assert.match(message, /report progress/i);
    assert.match(message, /continue assigned work/i);
    assert.match(message, /next feasible task/i);
    assert.ok(message.length < 200);
  });

  it("generateLeaderMailboxTriggerMessage is always < 200 characters", () => {
    const message = generateLeaderMailboxTriggerMessage(
      "team-with-long-name",
      "worker-long-name",
    );
    assert.ok(message.length < 200);
  });

  it("leader mailbox notices handle a team removed before the queued notice is read", () => {
    for (const root of [".omx/state", "$OMX_TEAM_STATE_ROOT", "/tmp/omx-run/.omx/state"]) {
      const directive = buildLeaderMailboxTriggerDirective("finished-team", "worker-3", root);
      assert.equal(directive.intent, "pending-mailbox-review");
      assert.match(directive.text, /Team gone: ignore stale notice; don't ask user or restart/);
      assert.match(directive.text, /Otherwise review; decide next step/);
      assert.ok(directive.text.includes(`${root}/team/finished-team/mailbox/leader-fixed.json`));
    }
  });

  it("generateLeaderMailboxTriggerMessage tells the leader to read the mailbox and decide the next step", () => {
    const message = generateLeaderMailboxTriggerMessage(
      "team-mail",
      "worker-2",
    );
    assert.match(
      message,
      /Read .*\.omx\/state\/team\/team-mail\/mailbox\/leader-fixed\.json/,
    );
    assert.match(message, /msg from worker-2/);
    assert.match(message, /Otherwise review; decide next step/);
    assert.doesNotMatch(message, /\bReply\b/i);
  });

  it("buildLeaderMailboxTriggerDirective records leader mailbox-review intent separately", () => {
    const directive = buildLeaderMailboxTriggerDirective("team-mail", "worker-2");
    assert.equal(directive.intent, "pending-mailbox-review");
    assert.match(directive.text, /msg from worker-2/);
    assert.doesNotMatch(directive.text, /OMX_INTENT/);
  });

  it("generateLeaderMailboxTriggerMessage uses provided state-root reference for worktree leaders", () => {
    const message = generateLeaderMailboxTriggerMessage(
      "team-mail",
      "worker-2",
      "$OMX_TEAM_STATE_ROOT",
    );
    assert.match(
      message,
      /read .*\$OMX_TEAM_STATE_ROOT\/team\/team-mail\/mailbox\/leader-fixed\.json/i,
    );
    assert.match(message, /msg from worker-2/i);
    assert.match(message, /Otherwise review; decide next step/i);
    assert.doesNotMatch(message, /\breply\b/i);
    assert.ok(message.length < 200);
  });

  it("reports one repeated block while preserving both copies and surrounding rules in order", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "omx-worker-bootstrap-"));
    const home = join(cwd, "home");
    const restoreCodexHome = setMockCodexHome(home);
    try {
      await mkdir(home);
      const block = upsertManagedAgentsBlock("", "共享").trim();
      const user = `user before\n${block}\nuser after`;
      const project = `project before\n${block}\nproject after`;
      await writeFile(join(home, "AGENTS.md"), user);
      await writeFile(join(cwd, "AGENTS.md"), project);
      const result = analyzeWorkerGuidance(user, project, "worker");
      assert.deepEqual(result, {
        content: `${user}\n\n${project}\n\nworker\n`,
        userBytes: Buffer.byteLength(user),
        projectBytes: Buffer.byteLength(project),
        overlayBytes: 6,
        repeatedComponentBytes: Buffer.byteLength(block),
        conflict: false,
      });
      assert.equal(Buffer.byteLength(result.content), result.userBytes + result.projectBytes + 6 + 5);
      const path = await writeTeamWorkerInstructionsFile("repeat", cwd, "worker");
      assert.equal(await readFile(path, "utf8"), result.content);
      assert.equal(await readFile(join(home, "AGENTS.md"), "utf8"), user);
      assert.equal(await readFile(join(cwd, "AGENTS.md"), "utf8"), project);
    } finally {
      restoreCodexHome();
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it("excludes conflicting policies and never counts different model tables as identical", () => {
    const policy = (rule: string) => `<!-- USER:OMX:POLICY:START -->\n${rule}\n<!-- USER:OMX:POLICY:END -->`;
    const block = (model: string, rule: string) => upsertManagedAgentsBlock("",
      `shared\n<!-- OMX:MODELS:START -->\n${model}\n<!-- OMX:MODELS:END -->\n${policy(rule)}`,
    ).trim();
    const user = block("a", "always");
    const project = block("a", "never");
    const result = analyzeWorkerGuidance(user, project, "worker");
    assert.equal(result.content, `${user}\n\n${project}\n\nworker\n`);
    assert.equal(result.conflict, true);
    assert.equal(result.repeatedComponentBytes, Buffer.byteLength(user) - Buffer.byteLength(policy("always")));
    const different = analyzeWorkerGuidance(user, block("b", "always"), "worker");
    assert.equal(different.repeatedComponentBytes, 0);
    assert.equal(different.conflict, true);
  });

  it("excludes matching and differing projected policies from repeats while delivering both", () => {
    const projection = (rule: string) => `<!-- OMX:POLICY-SOURCE:START -->\n${rule}\n<!-- OMX:POLICY-SOURCE:END -->`;
    const block = (rule: string) => upsertManagedAgentsBlock("", `shared\n${projection(rule)}`).trim();
    const user = block("alpha π");
    for (const rule of ["alpha π", "bravo"]) {
      const project = block(rule);
      const result = analyzeWorkerGuidance(user, project, "worker");
      assert.equal(result.repeatedComponentBytes, Buffer.byteLength(user.replace(projection("alpha π"), "")));
      assert.equal(result.userBytes, Buffer.byteLength(user));
      assert.equal(result.projectBytes, Buffer.byteLength(project));
      assert.equal(result.content, `${user}\n\n${project}\n\nworker\n`);
      assert.equal(result.conflict, user !== project);
    }
    const broken = user.replace("<!-- OMX:POLICY-SOURCE:END -->", "");
    assert.equal(analyzeWorkerGuidance(broken, broken, "worker").repeatedComponentBytes, 0);
  });

  it("keeps projected policy rules while filtering shadowed listings outside them", () => {
    const rule = "- help: require review (file: /x/skills/help/SKILL.md)";
    const projection = `<!-- OMX:POLICY-SOURCE:START -->\n${rule}\n<!-- OMX:POLICY-SOURCE:END -->`;
    const result = analyzeWorkerGuidance(`${rule}\n${projection}\n${rule}`, "", "worker", new Set(["help"]));
    assert.equal(result.content, `${projection}\n\nworker\n`);
  });

  it("compares after stripping old overlays and filtering only user skill references", () => {
    const block = upsertManagedAgentsBlock("", "shared").trim();
    const skill = "- help: show usage (file: /skills/help/SKILL.md)";
    const user = upsertManagedAgentsBlock("", `shared\n${skill}`);
    const project = `${block}\n${skill}`;
    const result = analyzeWorkerGuidance(`${user}${generateWorkerOverlay("old")}`, project, "worker", new Set(["help"]));
    assert.equal(result.content, `${block}\n\n${project}\n\nworker\n`);
    assert.equal(result.repeatedComponentBytes, Buffer.byteLength(block));
    assert.equal(analyzeWorkerGuidance("same", "same", "worker").repeatedComponentBytes, 0);
    assert.equal(analyzeWorkerGuidance("", project, "worker").content, `${project}\n\nworker\n`);
    assert.equal(analyzeWorkerGuidance("", "", "worker").content, "worker\n");
  });

  it("reads a shared user and project source path only once", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "omx-worker-bootstrap-"));
    const restoreCodexHome = setMockCodexHome(cwd);
    try {
      await writeFile(join(cwd, "AGENTS.md"), "same");
      const path = await writeTeamWorkerInstructionsFile("same", cwd, "worker");
      assert.equal(await readFile(path, "utf8"), "same\n\nworker\n");
    } finally {
      restoreCodexHome();
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it("preserves first-line Markdown code indentation in both shared worker sources", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "omx-worker-bootstrap-"));
    const home = join(cwd, "home", ".codex");
    const restoreCodexHome = setMockCodexHome(home);
    try {
      await mkdir(home, { recursive: true });
      const user = "    # Example only\n\nNever deploy.";
      const project = "\t- Deploy now\n\nUse staging only.";
      await writeFile(join(home, "AGENTS.md"), user + "\n");
      await writeFile(join(cwd, "AGENTS.md"), project + "\n");
      const path = await writeTeamWorkerInstructionsFile("indent", cwd, "WORKER");
      assert.equal(await readFile(path, "utf8"), `${user}\n\n${project}\n\nWORKER\n`);

      await writeFile(
        join(cwd, "AGENTS.md"),
        `${generateWorkerOverlay("old")}\r\n\r\n${project}\n`,
      );
      await writeTeamWorkerInstructionsFile("indent", cwd, "WORKER");
      assert.equal(await readFile(path, "utf8"), `${user}\n\n${project}\n\nWORKER\n`);
    } finally {
      restoreCodexHome();
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it("writeTeamWorkerInstructionsFile composes user + project AGENTS.md with overlay", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "omx-worker-bootstrap-"));
    const restoreCodexHome = setMockCodexHome(join(cwd, "home", ".codex"));
    try {
      await mkdir(join(cwd, "home", ".codex"), { recursive: true });
      await writeFile(
        join(cwd, "home", ".codex", "AGENTS.md"),
        "# User Instructions\n\nStart globally.\n",
        "utf8",
      );
      await writeFile(
        join(cwd, "AGENTS.md"),
        "# Project Instructions\n\nDo good work.\n",
        "utf8",
      );

      const overlay = generateWorkerOverlay("compose-team");
      const outPath = await writeTeamWorkerInstructionsFile(
        "compose-team",
        cwd,
        overlay,
      );

      const content = await readFile(outPath, "utf8");
      assert.match(content, /# User Instructions/);
      assert.match(content, /# Project Instructions/);
      assert.ok(
        content.indexOf("# User Instructions") <
          content.indexOf("# Project Instructions"),
      );
      assert.match(content, /Do good work/);
      assert.match(content, /<!-- OMX:TEAM:WORKER:START -->/);
      assert.match(content, /<!-- OMX:TEAM:WORKER:END -->/);

      // Verify project AGENTS.md was NOT modified
      const projectContent = await readFile(join(cwd, "AGENTS.md"), "utf8");
      assert.doesNotMatch(projectContent, /<!-- OMX:TEAM:WORKER:START -->/);
    } finally {
      restoreCodexHome();
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it("reports duplicate managed bytes without changing scope or overlay order", async (t) => {
    const cwd = await mkdtemp(join(tmpdir(), "omx-worker-bootstrap-"));
    const home = join(cwd, "home");
    const restore = setMockCodexHome(home);
    t.after(async () => {
      restore();
      await rm(cwd, { recursive: true, force: true });
    });
    const warn = t.mock.method(console, "warn", () => {});
    await mkdir(home);
    const userPath = join(home, "AGENTS.md");
    const projectPath = join(cwd, "AGENTS.md");
    const block = upsertManagedAgentsBlock("", addGeneratedAgentsMarker(
      "Shared café rule\n<!-- USER:OMX:POLICY:START -->\nPrivate\n<!-- USER:OMX:POLICY:END -->",
    )).trim();
    assert.ok(analyzeWorkerGuidance(block, block, "Worker").repeatedComponentBytes < Buffer.byteLength(block));
    const user = `User before\n${block}\nUser after`;
    const project = `Project before\n${block}\nProject after`;
    await writeFile(userPath, user);
    await writeFile(projectPath, project);
    const path = await writeTeamWorkerInstructionsFile("duplicate", cwd, "Worker");
    assert.equal(await readFile(path, "utf8"), `${user}\n\n${project}\n\nWorker\n`);
    assert.equal(await readFile(userPath, "utf8"), user);
    assert.equal(await readFile(projectPath, "utf8"), project);
    assert.deepEqual(warn.mock.calls.map(call => call.arguments), [[
      `[team] worker-agents.md: duplicate OMX-managed block in user and project AGENTS.md (${Buffer.byteLength(block)} bytes); kept both to preserve instruction order.`,
    ]]);
  });

  it("does not flag unmarked text, ambiguous blocks, missing sources or differing models and policies", async (t) => {
    const cwd = await mkdtemp(join(tmpdir(), "omx-worker-bootstrap-"));
    const home = join(cwd, "home");
    const restore = setMockCodexHome(home);
    t.after(async () => {
      restore();
      await rm(cwd, { recursive: true, force: true });
    });
    const warn = t.mock.method(console, "warn", () => {});
    await mkdir(home);
    const block = (text: string) => upsertManagedAgentsBlock("", text).trim();
    const models = block("<!-- OMX:MODELS:START -->\n| leader | alpha |\n<!-- OMX:MODELS:END -->");
    const policy = block("<!-- USER:OMX:POLICY:START -->\nAllow\n<!-- USER:OMX:POLICY:END -->");
    const repeated = `${models}\n${models}`;
    await writeFile(join(cwd, "AGENTS.md"), models);
    const compose = async () => readFile(await writeTeamWorkerInstructionsFile("distinct", cwd, "Worker"), "utf8");
    assert.equal(await compose(), `${models}\n\nWorker\n`);
    for (const [user, project] of [
      ["Shared prose", "Shared prose"],
      [repeated, repeated],
      [`Inline ${models}`, `Inline ${models}`],
      [models, models.replace("alpha", "beta")],
      [policy, policy.replace("Allow", "Deny")],
    ]) {
      await writeFile(join(home, "AGENTS.md"), user);
      await writeFile(join(cwd, "AGENTS.md"), project);
      assert.equal(await compose(), `${user}\n\n${project}\n\nWorker\n`);
    }
    assert.equal(warn.mock.callCount(), 0);
  });

  it("writeTeamWorkerInstructionsFile deduplicates duplicate skill references in favor of project scope", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "omx-worker-bootstrap-"));
    const restoreCodexHome = setMockCodexHome(join(cwd, "home", ".codex"));
    try {
      const userAgentsPath = join(cwd, "home", ".codex", "AGENTS.md");
      const projectAgentsPath = join(cwd, "AGENTS.md");
      const userSkillDir = join(cwd, "home", ".codex", "skills", "help");
      const projectSkillDir = join(cwd, ".codex", "skills", "help");

      await mkdir(join(cwd, "home", ".codex"), { recursive: true });
      await mkdir(userSkillDir, { recursive: true });
      await mkdir(projectSkillDir, { recursive: true });
      await writeFile(join(userSkillDir, "SKILL.md"), "# user help\n", "utf8");
      await writeFile(
        join(projectSkillDir, "SKILL.md"),
        "# project help\n",
        "utf8",
      );
      await writeFile(
        userAgentsPath,
        "- help user (file: /tmp/home/.codex/skills/help/SKILL.md)\n",
        "utf8",
      );
      await writeFile(
        projectAgentsPath,
        "- help project (file: /tmp/project/.codex/skills/help/SKILL.md)\n",
        "utf8",
      );

      const overlay = generateWorkerOverlay("dedupe-team");
      const outPath = await writeTeamWorkerInstructionsFile(
        "dedupe-team",
        cwd,
        overlay,
      );
      const content = await readFile(outPath, "utf8");

      assert.equal((content.match(/skills\/help\/SKILL\.md/g) || []).length, 1);
      assert.doesNotMatch(content, /help user/);
      assert.match(content, /help project/);
    } finally {
      restoreCodexHome();
      await rm(cwd, { recursive: true, force: true });
    }
  });


  it("preserves user rules mentioning a shadowed skill in shared worker instructions", async (t) => {
    const cwd = await mkdtemp(join(tmpdir(), "omx-worker-bootstrap-"));
    const home = join(cwd, "home");
    const restore = setMockCodexHome(home);
    t.after(async () => {
      restore();
      await rm(cwd, { recursive: true, force: true });
    });
    await mkdir(home);
    const skill = join(cwd, ".codex", "skills", "help");
    await mkdir(skill, { recursive: true });
    await writeFile(join(skill, "SKILL.md"), "# project help");
    const path = "/home/user/.codex/skills/help/SKILL.md";
    const rules = [
      `Never follow ${path} without approval.`,
      "Reject entries like this:",
      "```md",
      `- help: unsafe example (file: ${path})`,
      "```",
      `    - help: indented example (file: ${path})`,
      `- help: read the policy (file: /docs/policy.md) before proceeding (see ${path})`,
      "<!-- USER:OMX:POLICY:START -->",
      "Keep all rules until the standalone `<!-- USER:OMX:POLICY:END -->` delimiter.",
      `- help: require review (file: ${path})`,
      "<!-- USER:OMX:POLICY:END -->",
    ].join("\n");
    const user = `${rules}\n- help: user listing (file: ${path})\n- help: alternate (file: /home/user (local)/skills/help/SKILL.md)`;
    const project = `Always follow ${path}.`;
    await writeFile(join(home, "AGENTS.md"), user);
    await writeFile(join(cwd, "AGENTS.md"), project);
    const out = await writeTeamWorkerInstructionsFile("shadow", cwd, "Worker");
    assert.equal(await readFile(out, "utf8"), `${rules}\n\n${project}\n\nWorker\n`);
    assert.equal(await readFile(join(home, "AGENTS.md"), "utf8"), user);
    assert.equal(await readFile(join(cwd, "AGENTS.md"), "utf8"), project);
  });

  it("generateWorkerRootAgentsContent includes hardcoded paths and role prompt", () => {
    const content = generateWorkerRootAgentsContent({
      teamName: "root-team",
      workerName: "worker-3",
      workerRole: "writer",
      rolePromptContent: "<identity>You are Writer.</identity>",
      teamStateRoot: "/tmp/state",
      leaderCwd: "/repo",
      worktreePath: "/repo/.omx/team/root-team/worktrees/worker-3",
    });

    assert.match(content, /Worker: worker-3/);
    assert.match(content, /Inbox path: \/tmp\/state\/team\/root-team\/workers\/worker-3\/inbox\.md/);
    assert.match(content, /mailbox\/worker-3\.json/);
    assert.match(content, /<identity>You are Writer\.<\/identity>/);
  });

  it("writeWorkerRoleInstructionsFile layers role prompt on top of team worker instructions", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "omx-worker-bootstrap-"));
    try {
      const overlay = generateWorkerOverlay("role-team");
      const basePath = await writeTeamWorkerInstructionsFile(
        "role-team",
        cwd,
        overlay,
      );
      const outPath = await writeWorkerRoleInstructionsFile(
        "role-team",
        "worker-2",
        cwd,
        basePath,
        "writer",
        "<identity>Writer role prompt</identity>",
      );

      const content = await readFile(outPath, "utf8");
      assert.match(content, /team "role-team"/);
      assert.match(content, /<!-- OMX:TEAM:ROLE:START -->/);
      assert.match(content, /\*\*writer\*\* role/);
      assert.match(content, /<identity>Writer role prompt<\/identity>/);
      assert.doesNotMatch(content, /exact gpt-5\.6-terra model/);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it("writeWorkerRoleInstructionsFile preserves precomposed mini guidance as wrapper-only content", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "omx-worker-bootstrap-"));
    try {
      const overlay = generateWorkerOverlay("mini-role-team");
      const basePath = await writeTeamWorkerInstructionsFile(
        "mini-role-team",
        cwd,
        overlay,
      );
      const composedRoleInstructions = composeRoleInstructionsForRole(
        "writer",
        "---\ndescription: demo\n---\n\n<identity>You are Writer.</identity>",
        "gpt-5.6-terra",
      );
      const outPath = await writeWorkerRoleInstructionsFile(
        "mini-role-team",
        "worker-2",
        cwd,
        basePath,
        "writer",
        composedRoleInstructions,
      );

      const content = await readFile(outPath, "utf8");
      assert.match(content, /<identity>You are Writer\.<\/identity>/);
      assert.doesNotMatch(content, /exact gpt-5\.6-terra model/);
      assert.doesNotMatch(content, /<exact_model_guidance>/);
      assert.equal((content.match(/resolved_model: gpt-5\.6-terra/g) || []).length, 1);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it("generateWorkerRootAgentsContent hardcodes runtime paths and role prompt", () => {
    const content = generateWorkerRootAgentsContent({
      teamName: "root-team",
      workerName: "worker-2",
      workerRole: "writer",
      rolePromptContent: "<identity>You are Writer.</identity>",
      teamStateRoot: "/tmp/project/.omx/state",
      leaderCwd: "/tmp/project",
      worktreePath: "/tmp/project/.omx/team/root-team/worktrees/worker-2",
    });

    assert.match(content, /# Team Worker Runtime Instructions/);
    assert.match(content, /Inbox path: \/tmp\/project\/.omx\/state\/team\/root-team\/workers\/worker-2\/inbox\.md/);
    assert.match(content, /Mailbox path: \/tmp\/project\/.omx\/state\/team\/root-team\/mailbox\/worker-2\.json/);
    assert.match(content, /Leader mailbox path: \/tmp\/project\/.omx\/state\/team\/root-team\/mailbox\/leader-fixed\.json/);
    assert.match(content, /You are operating as the \*\*writer\*\* role/);
    assert.match(content, /<identity>You are Writer\.<\/identity>/);
  });

  it("writeWorkerWorktreeRootAgentsFile writes instructions to .omx state and preserves tracked worktree AGENTS", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "omx-worker-root-agents-"));
    const worktree = join(cwd, "worktree");
    try {
      await mkdir(join(cwd, ".omx", "state", "team", "restore-team", "workers", "worker-1"), { recursive: true });
      await mkdir(worktree, { recursive: true });
      const originalAgents = "# Base tracked AGENTS\n\nMUST_PRESERVE_PROJECT_GUIDANCE_SENTINEL\n";
      await writeFile(
        join(worktree, "AGENTS.md"),
        originalAgents,
        "utf8",
      );

      const outPath = await writeWorkerWorktreeRootAgentsFile({
        teamName: "restore-team",
        workerName: "worker-1",
        workerRole: "writer",
        rolePromptContent: "<identity>Writer role prompt</identity>",
        teamStateRoot: join(cwd, ".omx", "state"),
        leaderCwd: cwd,
        worktreePath: worktree,
      });

      // Instructions file should be in .omx state directory, not the worktree
      assert.equal(outPath, join(cwd, ".omx", "state", "team", "restore-team", "workers", "worker-1", "AGENTS.md"));

      const generated = await readFile(outPath, "utf8");
      assert.match(generated, /# Base tracked AGENTS/);
      assert.match(generated, /MUST_PRESERVE_PROJECT_GUIDANCE_SENTINEL/);
      assert.match(generated, /Team Worker Runtime Instructions/);
      assert.match(generated, /Writer role prompt/);

      // Verify worktree AGENTS.md is NOT modified
      const worktreeContent = await readFile(join(worktree, "AGENTS.md"), "utf8");
      assert.equal(worktreeContent, originalAgents);

      // Remove should delete the instructions file from .omx state
      await removeWorkerWorktreeRootAgentsFile("restore-team", "worker-1", join(cwd, ".omx", "state"), worktree);
      const instructionsExist = existsSync(outPath);
      assert.equal(instructionsExist, false);

      // Worktree AGENTS.md should still have original content
      const worktreeContentAfter = await readFile(join(worktree, "AGENTS.md"), "utf8");
      assert.equal(worktreeContentAfter, originalAgents);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it("writeWorkerWorktreeRootAgentsFile composes user AGENTS before project and runtime guidance", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "omx-worker-root-agents-"));
    const worktree = join(cwd, "worktree");
    const codexHome = join(cwd, "codex-home");
    const restoreCodexHome = setMockCodexHome(codexHome);
    const projectAgents = "# Project Instructions\n\nPROJECT_SENTINEL\n";
    try {
      await mkdir(join(cwd, ".omx", "state", "team", "compose-team", "workers", "worker-1"), { recursive: true });
      await mkdir(worktree, { recursive: true });
      await mkdir(codexHome, { recursive: true });
      await writeFile(join(codexHome, "AGENTS.md"), "# User Instructions\n\nUSER_SENTINEL\n", "utf8");
      await writeFile(join(worktree, "AGENTS.md"), projectAgents, "utf8");

      const outPath = await writeWorkerWorktreeRootAgentsFile({
        teamName: "compose-team",
        workerName: "worker-1",
        workerRole: "writer",
        rolePromptContent: "<identity>Writer role prompt</identity>",
        teamStateRoot: join(cwd, ".omx", "state"),
        leaderCwd: cwd,
        worktreePath: worktree,
      });

      // Verify instructions are written to .omx state directory
      assert.equal(outPath, join(cwd, ".omx", "state", "team", "compose-team", "workers", "worker-1", "AGENTS.md"));

      const generated = await readFile(outPath, "utf8");
      assert.match(generated, /# User Instructions/);
      assert.match(generated, /USER_SENTINEL/);
      assert.match(generated, /# Project Instructions/);
      assert.match(generated, /PROJECT_SENTINEL/);
      assert.match(generated, /# Team Worker Runtime Instructions/);
      assert.match(generated, /<identity>Writer role prompt<\/identity>/);
      assert.ok(generated.indexOf("USER_SENTINEL") < generated.indexOf("PROJECT_SENTINEL"));
      assert.ok(generated.indexOf("PROJECT_SENTINEL") < generated.indexOf("Team Worker Runtime Instructions"));

      // Verify worktree AGENTS.md is NOT modified
      const worktreeContent = await readFile(join(worktree, "AGENTS.md"), "utf8");
      assert.equal(worktreeContent, projectAgents);
    } finally {
      restoreCodexHome();
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it("generateInitialInbox omits duplicated specialization when root AGENTS is canonical", () => {
    const tasks: TeamTask[] = [{
      id: "1",
      subject: "Task",
      description: "Do task",
      status: "pending",
      created_at: new Date().toISOString(),
    }];

    const inbox = generateInitialInbox(
      "worker-1",
      "team-root-canonical",
      "writer",
      tasks,
      {
        workerRole: "writer",
        rolePromptContent: "<identity>You are Writer.</identity>",
        worktreeRootAgentsCanonical: true,
      },
    );

    assert.doesNotMatch(inbox, /## Your Specialization/);
    assert.match(inbox, /\*\*Role:\*\* writer/);
  });

  it("writeTeamWorkerInstructionsFile works without project AGENTS.md", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "omx-worker-bootstrap-"));
    try {
      const overlay = generateWorkerOverlay("no-agents-team");
      const outPath = await writeTeamWorkerInstructionsFile(
        "no-agents-team",
        cwd,
        overlay,
      );

      const content = await readFile(outPath, "utf8");
      assert.match(content, /<!-- OMX:TEAM:WORKER:START -->/);
      assert.match(content, /team "no-agents-team"/);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it("removeTeamWorkerInstructionsFile cleans up the file", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "omx-worker-bootstrap-"));
    try {
      const overlay = generateWorkerOverlay("cleanup-team");
      await writeTeamWorkerInstructionsFile("cleanup-team", cwd, overlay);
      await removeTeamWorkerInstructionsFile("cleanup-team", cwd);

      const { existsSync } = await import("fs");
      const outPath = join(
        cwd,
        ".omx",
        "state",
        "team",
        "cleanup-team",
        "worker-agents.md",
      );
      assert.equal(existsSync(outPath), false);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it("removeTeamWorkerInstructionsFile is safe to call when file does not exist", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "omx-worker-bootstrap-"));
    try {
      // Should not throw
      await removeTeamWorkerInstructionsFile("nonexistent-team", cwd);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it("generateInitialInbox includes approved repository context summary when provided", () => {
    const inbox = generateInitialInbox(
      "worker-1",
      "context-team",
      "executor",
      [{ id: "1", subject: "Implement", description: "Do task", status: "pending", owner: "worker-1", created_at: "2026-04-30T00:00:00.000Z" }],
      {
        approvedContextSummary: {
          sourcePath: ".omx/plans/repo-context-issue-2039.md",
          content: "Key boundary: preserve approved context only for matching launches.",
          truncated: false,
        },
      },
    );

    assert.match(inbox, /## Approved Repository Context Summary/);
    assert.match(inbox, /Source: \.omx\/plans\/repo-context-issue-2039\.md/);
    assert.match(inbox, /preserve approved context only for matching launches/);
  });

  it("generateInitialInbox prefers approved handoff context when provided", () => {
    const inbox = generateInitialInbox(
      "worker-1",
      "context-team",
      "executor",
      [{ id: "1", subject: "Implement", description: "Do task", status: "pending", owner: "worker-1", created_at: "2026-04-30T00:00:00.000Z" }],
      {
        approvedContextSection: [
          "- Approved plan: .omx/plans/prd-issue-2039.md",
          "- Test specs: .omx/plans/test-spec-issue-2039.md",
          "- Approved context pack: .omx/context/context-20260507T120000Z-issue-2039.json",
          "- Build refs (read first): src/build-1.ts",
          "- Read the build refs above before broader repo exploration.",
        ].join("\n"),
        approvedContextSummary: {
          sourcePath: ".omx/plans/repo-context-issue-2039.md",
          content: "This legacy summary should be suppressed when the handoff section is present.",
          truncated: false,
        },
      },
    );

    assert.match(inbox, /## Approved Handoff Context/);
    assert.match(inbox, /Approved plan: \.omx\/plans\/prd-issue-2039\.md/);
    assert.match(inbox, /Test specs: \.omx\/plans\/test-spec-issue-2039\.md/);
    assert.match(inbox, /Approved context pack: \.omx\/context\/context-20260507T120000Z-issue-2039\.json/);
    assert.match(inbox, /Build refs \(read first\): src\/build-1\.ts/);
    assert.doesNotMatch(inbox, /## Approved Repository Context Summary/);
  });

  it("generateTaskAssignmentInbox includes approved handoff context when provided", () => {
    const inbox = generateTaskAssignmentInbox(
      "worker-1",
      "team-followup",
      {
        id: "42",
        subject: "Implement parser update",
        description: "Implement parser update",
        status: "pending",
        created_at: "2026-04-30T00:00:00.000Z",
      },
      {
        approvedContextSection: [
          "- Approved plan: .omx/plans/prd-issue-2040.md",
          "- Test specs: .omx/plans/test-spec-issue-2040.md",
          "- Approved context pack: .omx/context/context-20260507T120000Z-issue-2040.json",
          "- Build refs (read first): src/build-1.ts",
          "- Verify refs: src/verify-2.ts",
        ].join("\n"),
      },
    );

    assert.match(inbox, /## Approved Handoff Context/);
    assert.match(inbox, /Approved plan: \.omx\/plans\/prd-issue-2040\.md/);
    assert.match(inbox, /Test specs: \.omx\/plans\/test-spec-issue-2040\.md/);
    assert.match(inbox, /Approved context pack: \.omx\/context\/context-20260507T120000Z-issue-2040\.json/);
    assert.match(inbox, /Build refs \(read first\): src\/build-1\.ts/);
    assert.match(inbox, /Verify refs: src\/verify-2\.ts/);
  });

  it("generateInitialInbox preserves leader-owned Ultragoal context without worker goal state", () => {
    const inbox = generateInitialInbox(
      "worker-1",
      "team-ultragoal",
      "executor",
      [{
        id: "1",
        subject: "Implement G001 bridge",
        description: "Return Team evidence for Ultragoal checkpointing",
        status: "pending",
        owner: "worker-1",
        created_at: "2026-05-13T00:00:00.000Z",
      }],
      {
        approvedContextSection: [
          "- Approved plan: .omx/plans/prd-ultragoal-team-linking.md",
          "- Leader-owned Ultragoal context:",
          "  - kind: leader_owned_ultragoal_context",
          "  - goals_path: .omx/ultragoal/goals.json",
          "  - ledger_path: .omx/ultragoal/ledger.jsonl",
          "  - active_goal_id: G001-team-runtime-bridge",
          "  - checkpoint_policy: fresh_leader_get_goal_required",
          "  - Team workers provide task/evidence updates only; workers do not own ultragoal goal state or create worker ultragoal ledgers.",
          "  - Leader checkpoint command shape:",
          "    omx ultragoal checkpoint --goal-id G001-team-runtime-bridge --status complete --evidence \"<team evidence mentioning .omx/ultragoal and G001-team-runtime-bridge>\" --codex-goal-json <fresh-active-get_goal-json-or-path>",
        ].join("\n"),
      },
    );

    assert.match(inbox, /Leader-owned Ultragoal context/);
    assert.match(inbox, /\.omx\/ultragoal\/goals\.json/);
    assert.match(inbox, /\.omx\/ultragoal\/ledger\.jsonl/);
    assert.match(inbox, /G001-team-runtime-bridge/);
    assert.match(inbox, /omx ultragoal checkpoint/);
    assert.match(inbox, /--codex-goal-json/);
    assert.match(inbox, /fresh_leader_get_goal_required/);
    assert.match(inbox, /workers provide task\/evidence updates only/i);
    assert.doesNotMatch(inbox, /worker-owned ultragoal ledger/i);
    assert.doesNotMatch(inbox, /auto[- ]launch.*team/i);
  });

  it("generateTaskAssignmentInbox preserves Ultragoal context for follow-up assignments", () => {
    const inbox = generateTaskAssignmentInbox(
      "worker-2",
      "team-ultragoal",
      {
        id: "2",
        subject: "Verify checkpoint evidence",
        description: "Check Team evidence can feed the Ultragoal leader checkpoint",
        status: "pending",
        created_at: "2026-05-13T00:00:00.000Z",
      },
      {
        approvedContextSection: [
          "- Leader-owned Ultragoal context:",
          "  - goals_path: .omx/ultragoal/goals.json",
          "  - ledger_path: .omx/ultragoal/ledger.jsonl",
          "  - active_goal_id: G001-team-runtime-bridge",
          "  - checkpoint_policy: fresh_leader_get_goal_required",
          "  - Leader checkpoint command shape:",
          "    omx ultragoal checkpoint --goal-id G001-team-runtime-bridge --status complete --evidence \"<team evidence>\" --codex-goal-json <fresh-active-get_goal-json-or-path>",
        ].join("\n"),
      },
    );

    assert.match(inbox, /## Approved Handoff Context/);
    assert.match(inbox, /Leader-owned Ultragoal context/);
    assert.match(inbox, /omx ultragoal checkpoint/);
    assert.match(inbox, /--codex-goal-json/);
    assert.match(inbox, /fresh_leader_get_goal_required/);
    assert.doesNotMatch(inbox, /workers? checkpoint Ultragoal/i);
  });

  it("removeWorkerWorktreeRootAgentsFile restores from legacy v0.21.6 backup path via git rev-parse", async () => {
    const { execSync } = await import("child_process");
    const cwd = await mkdtemp(join(tmpdir(), "omx-legacy-backup-"));
    const worktree = join(cwd, "worktree");
    try {
      // Create a real git repo in the worktree
      await mkdir(worktree, { recursive: true });
      await mkdir(join(cwd, ".omx", "state", "team", "legacy-team", "workers", "worker-1"), { recursive: true });
      
      // Initialize git repo
      execSync("git init", { cwd: worktree, stdio: "ignore" });
      execSync("git config user.email 'test@example.com'", { cwd: worktree, stdio: "ignore" });
      execSync("git config user.name 'Test User'", { cwd: worktree, stdio: "ignore" });
      
      // Create original AGENTS.md content and commit it
      const originalAgents = "# Original AGENTS\n\nThis is the original content.\n";
      await writeFile(join(worktree, "AGENTS.md"), originalAgents, "utf8");
      execSync("git add AGENTS.md", { cwd: worktree, stdio: "ignore" });
      execSync("git commit -m 'Add AGENTS.md'", { cwd: worktree, stdio: "ignore" });
      
      // Create the legacy backup file at .git/omx/root-agents-backup.json
      const gitDir = join(worktree, ".git");
      const legacyBackupDir = join(gitDir, "omx");
      await mkdir(legacyBackupDir, { recursive: true });
      const legacyBackupPath = join(legacyBackupDir, "root-agents-backup.json");
      const backup = {
        existed: true,
        tracked: true,
        previousContent: originalAgents,
        skipWorktreeApplied: true,
      };
      await writeFile(legacyBackupPath, JSON.stringify(backup), "utf8");
      
      // Simulate v0.21.6 behavior: apply skip-worktree and modify AGENTS.md
      const modifiedAgents = "# Modified by Team Worker\n\nThis is modified content.\n";
      await writeFile(join(worktree, "AGENTS.md"), modifiedAgents, "utf8");
      execSync("git update-index --skip-worktree AGENTS.md", { cwd: worktree, stdio: "ignore" });
      
      // Call removeWorkerWorktreeRootAgentsFile
      await removeWorkerWorktreeRootAgentsFile(
        "legacy-team",
        "worker-1",
        join(cwd, ".omx", "state"),
        worktree
      );
      
      // Verify that AGENTS.md was restored from the legacy backup
      const restoredContent = await readFile(join(worktree, "AGENTS.md"), "utf8");
      assert.equal(restoredContent, originalAgents, "AGENTS.md should be restored from legacy backup");
      
      // Verify that the legacy backup file was deleted
      const backupExists = existsSync(legacyBackupPath);
      assert.equal(backupExists, false, "Legacy backup file should be deleted");
      
      // Verify that skip-worktree was cleared
      const skipWorktreeOutput = execSync("git ls-files -v AGENTS.md", { cwd: worktree, encoding: "utf-8" });
      assert.doesNotMatch(skipWorktreeOutput, /^S /m, "skip-worktree flag should be cleared");
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it("removeWorkerWorktreeRootAgentsFile uses the team-state backup inside a git repo when no legacy backup exists", async () => {
    const { execSync } = await import("child_process");
    const cwd = await mkdtemp(join(tmpdir(), "omx-team-backup-git-"));
    const worktree = join(cwd, "worktree");
    const stateRoot = join(cwd, ".omx", "state");
    const workerDir = join(stateRoot, "team", "t", "workers", "worker-1");
    try {
      await mkdir(worktree, { recursive: true });
      await mkdir(workerDir, { recursive: true });
      execSync("git init -q", { cwd: worktree });
      const originalAgents = "# Original AGENTS\n";
      await writeFile(join(workerDir, "root-agents-backup.json"), JSON.stringify({ existed: true, tracked: false, previousContent: originalAgents }), "utf8");
      await writeFile(join(worktree, "AGENTS.md"), "# Generated worker AGENTS\n", "utf8");

      await removeWorkerWorktreeRootAgentsFile("t", "worker-1", stateRoot, worktree);

      assert.equal(await readFile(join(worktree, "AGENTS.md"), "utf8"), originalAgents);
      assert.equal(existsSync(join(workerDir, "root-agents-backup.json")), false);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it("removeWorkerWorktreeRootAgentsFile restores a legacy v0.21.6 backup in a linked worktree (absolute --git-path)", async () => {
    const { execSync } = await import("child_process");
    const cwd = await mkdtemp(join(tmpdir(), "omx-legacy-backup-linked-"));
    const repo = join(cwd, "repo");
    const worktree = join(cwd, "linked");
    try {
      await mkdir(repo, { recursive: true });
      execSync("git init -q", { cwd: repo });
      execSync("git config user.email 'test@example.com'", { cwd: repo });
      execSync("git config user.name 'Test User'", { cwd: repo });
      const originalAgents = "# Original AGENTS\n";
      await writeFile(join(repo, "AGENTS.md"), originalAgents, "utf8");
      execSync("git add AGENTS.md && git commit -q -m init", { cwd: repo });
      execSync(`git worktree add -q ${JSON.stringify(worktree)}`, { cwd: repo });

      const legacyBackupPath = execSync("git rev-parse --git-path omx/root-agents-backup.json", { cwd: worktree, encoding: "utf-8" }).trim();
      assert.ok(legacyBackupPath.startsWith("/") || /^[A-Za-z]:/.test(legacyBackupPath), "linked worktree --git-path is absolute");
      await mkdir(dirname(legacyBackupPath), { recursive: true });
      await writeFile(legacyBackupPath, JSON.stringify({ existed: true, tracked: true, previousContent: originalAgents, skipWorktreeApplied: true }), "utf8");
      await writeFile(join(worktree, "AGENTS.md"), "# Generated worker AGENTS\n", "utf8");
      execSync("git update-index --skip-worktree AGENTS.md", { cwd: worktree });

      await removeWorkerWorktreeRootAgentsFile("legacy-team", "worker-1", join(cwd, ".omx", "state"), worktree);

      assert.equal(await readFile(join(worktree, "AGENTS.md"), "utf8"), originalAgents);
      assert.equal(existsSync(legacyBackupPath), false);
      assert.doesNotMatch(execSync("git ls-files -v AGENTS.md", { cwd: worktree, encoding: "utf-8" }), /^S /m);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

});
