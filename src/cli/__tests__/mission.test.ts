import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, sep } from "node:path";
import { HELP } from "../index.js";
import { missionCommand, parseMissionTasks } from "../mission.js";

async function withTempDir<T>(run: (cwd: string) => Promise<T>): Promise<T> {
  const cwd = await mkdtemp(join(tmpdir(), "omx-mission-"));
  try {
    return await run(cwd);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

describe("omx mission", () => {
  it("parses simple prompt lists and markdown checklists", () => {
    const tasks = parseMissionTasks([
      "# Mission",
      "",
      "- [ ] Inspect the failure",
      "- [x] Keep the passing behavior",
      "1. Write focused tests",
      "<!-- comment -->",
      "Plain prompt",
    ].join("\n"));

    assert.deepEqual(tasks.map((task) => [task.id, task.source_line, task.prompt]), [
      ["task-001", 3, "Inspect the failure"],
      ["task-002", 4, "Keep the passing behavior"],
      ["task-003", 5, "Write focused tests"],
      ["task-004", 7, "Plain prompt"],
    ]);
  });

  it("ignores multiline comments and preserves task source lines", () => {
    const tasks = parseMissionTasks([
      "# Release",
      "  <!--",
      "- Publish the old release",
      "",
      "1. Announce the old release",
      "-->",
      "- Audit the new release",
      "<!-- Another comment",
      "- Ignore this task too",
      "--> - Verify the new release",
    ].join("\n"));

    assert.deepEqual(tasks.map((task) => [task.source_line, task.prompt]), [
      [7, "Audit the new release"],
      [10, "Verify the new release"],
    ]);
  });

  it("keeps adjacent comment blocks hidden when they share a boundary line", () => {
    const tasks = parseMissionTasks([
      "<!-- first",
      "--> <!-- second",
      "- Publish the old release",
      "--> - [ ] Audit the new release",
      "<!-- note --> <!-- unclosed",
      "- Never execute this task",
    ].join("\r\n"));

    assert.deepEqual(tasks, [
      { id: "task-001", index: 1, prompt: "Audit the new release", source_line: 4, status: "pending" },
    ]);
  });

  it("keeps visible text between comments after a multiline block", () => {
    const tasks = parseMissionTasks([
      "<!-- first",
      "--> <!-- note --> Audit <!-- inline -->",
      "<!-- note --> <!-- second -->",
    ].join("\n"));

    assert.deepEqual(tasks.map((task) => [task.source_line, task.prompt]), [
      [2, "Audit <!-- inline -->"],
    ]);
  });

  it("treats a heading after leading comments as a heading, not a task", () => {
    const tasks = parseMissionTasks([
      "<!-- hidden --> # Heading",
      "<!-- a --><!-- b --> ## Sub heading",
      "<!-- hidden --> - Run this",
    ].join("\n"));

    assert.deepEqual(tasks.map((task) => [task.source_line, task.prompt]), [
      [3, "Run this"],
    ]);
  });

  it("excludes leading comments from the prompt before a list marker", () => {
    const tasks = parseMissionTasks([
      "<!-- - Publish the old release --> - Audit the new release",
      "<!-- a --><!-- b --> - [ ] Verify <!-- keep --> it",
    ].join("\n"));

    assert.deepEqual(tasks.map((task) => [task.source_line, task.prompt]), [
      [1, "Audit the new release"],
      [2, "Verify <!-- keep --> it"],
    ]);
  });

  it("preserves comments inside task text and ignores an unclosed comment", () => {
    const tasks = parseMissionTasks([
      "- Keep <!-- inline --> text",
      "- Explain the literal <!-- marker",
      "<!-- single-line comment -->",
      "<!-- single-line comment --> trailing text",
      "<!-- Unclosed comment",
      "",
      "- Never execute this task",
    ].join("\n"));

    assert.deepEqual(tasks.map((task) => [task.source_line, task.prompt]), [
      [1, "Keep <!-- inline --> text"],
      [2, "Explain the literal <!-- marker"],
      [4, "trailing text"],
    ]);
  });

  it("writes a dry-run summary and ledger without executing tasks", async () => {
    await withTempDir(async (cwd) => {
      await writeFile(join(cwd, "mission.md"), "- [ ] First prompt\n- [ ] Second prompt\n", "utf-8");
      const out: string[] = [];
      let runCount = 0;

      await missionCommand(["mission.md", "--dry-run", "--slug", "demo"], {
        cwd,
        now: () => new Date("2026-07-06T00:00:00.000Z"),
        stdout: (line) => out.push(line),
        runTask: async () => {
          runCount += 1;
          return 0;
        },
      });

      assert.equal(runCount, 0);
      assert.match(out.join("\n"), /mission planned: demo \(2 tasks\)/);
      const summary = JSON.parse(await readFile(join(cwd, ".omx", "missions", "demo", "summary.json"), "utf-8"));
      assert.equal(summary.status, "planned");
      assert.equal(summary.counts.total, 2);
      assert.equal(summary.counts.planned, 2);
      assert.deepEqual(summary.tasks.map((task: { status: string }) => task.status), ["planned", "planned"]);
      const ledger = await readFile(join(cwd, ".omx", "missions", "demo", "ledger.jsonl"), "utf-8");
      assert.match(ledger, /mission_planned/);
    });
  });

  it("runs tasks sequentially, records failures, and skips remaining tasks by default", async () => {
    await withTempDir(async (cwd) => {
      await writeFile(join(cwd, "mission.md"), "First\nSecond\nThird\n", "utf-8");
      const seen: Array<{ prompt: string; args: string[] }> = [];
      const exits = [0, 7];

      await missionCommand(["run", "mission.md", "--slug", "demo", "--", "--model", "gpt-5"], {
        cwd,
        stdout: () => undefined,
        runTask: async (prompt, args) => {
          seen.push({ prompt, args });
          return exits.shift() ?? 0;
        },
      });

      assert.deepEqual(seen, [
        { prompt: "First", args: ["--model", "gpt-5"] },
        { prompt: "Second", args: ["--model", "gpt-5"] },
      ]);
      const summary = JSON.parse(await readFile(join(cwd, ".omx", "missions", "demo", "summary.json"), "utf-8"));
      assert.equal(summary.status, "failed");
      assert.deepEqual(summary.tasks.map((task: { status: string }) => task.status), ["passed", "failed", "skipped"]);
      assert.equal(summary.counts.failed, 1);
      assert.equal(summary.counts.skipped, 1);
      process.exitCode = undefined;
    });
  });

  it("reports status from an existing summary by file or slug", async () => {
    await withTempDir(async (cwd) => {
      await writeFile(join(cwd, "mission.md"), "First\nSecond\n", "utf-8");
      await missionCommand(["mission.md", "--dry-run", "--slug", "demo"], { cwd, stdout: () => undefined });

      const byFile: string[] = [];
      await missionCommand(["status", "mission.md", "--slug", "demo"], { cwd, stdout: (line) => byFile.push(line) });
      assert.match(byFile.join("\n"), /mission status: demo \[planned\]/);
      assert.match(byFile.join("\n"), /\[planned\] task-001 line 1: First/);

      const bySlug: string[] = [];
      await missionCommand(["status", "demo"], { cwd, stdout: (line) => bySlug.push(line) });
      assert.match(bySlug.join("\n"), /summary: .*\.omx.*missions.*demo.*summary\.json/);
    });
  });

  it("reports invalid summary JSON as a mission error", async () => {
    await withTempDir(async (cwd) => {
      const summaryPath = join(cwd, "summary.json");
      await writeFile(summaryPath, "{not json", "utf-8");

      const err: string[] = [];
      await missionCommand(["status", "demo", "--summary", summaryPath], {
        cwd,
        stdout: () => undefined,
        stderr: (line) => err.push(line),
      });

      assert.deepEqual(err, [`[mission] Invalid mission summary at ${summaryPath}.`]);
      assert.equal(process.exitCode, 1);
      process.exitCode = undefined;
    });
  });

  const inputCollisions = [
    {
      name: "same basename in different directories",
      original: "a/tasks.md",
      other: "b/tasks.md",
      slug: "tasks",
    },
    {
      name: "a retargeted input directory symlink",
      original: "a/tasks.md",
      other: "b/tasks.md",
      alias: "current/tasks.md",
      slug: "tasks",
    },
    {
      name: "different basenames that normalize to the same slug",
      original: "Release Jobs!.md",
      other: "release_jobs.md",
      slug: "release-jobs",
    },
    {
      name: "explicit slugs that normalize to the same slug",
      original: "first.md",
      other: "second.md",
      slug: "release-jobs",
      planFlags: ["--slug", "Release Jobs!"],
      recoveryFlags: ["--slug", "release_jobs"],
    },
    {
      name: "an explicitly selected summary",
      original: "first.md",
      other: "second.md",
      slug: "first",
      summaryFile: "saved.json",
      planFlags: ["--summary", "saved.json"],
      recoveryFlags: ["--summary", "saved.json"],
    },
  ];

  for (const collision of inputCollisions) {
    it(`rejects resume and rerun for ${collision.name} without touching artifacts`, async () => {
      await withTempDir(async (cwd) => {
        const originalInput = join(cwd, collision.original);
        const otherInput = join(cwd, collision.other);
        await mkdir(dirname(originalInput), { recursive: true });
        await mkdir(dirname(otherInput), { recursive: true });
        await writeFile(originalInput, "Only execute job A\n", "utf-8");
        await writeFile(otherInput, "Only execute job B\n", "utf-8");
        const plannedInput = collision.alias ?? collision.original;
        const aliasDir = collision.alias ? dirname(join(cwd, collision.alias)) : undefined;
        if (aliasDir) await symlink(dirname(originalInput), aliasDir, "junction");
        await missionCommand(["plan", plannedInput, ...(collision.planFlags ?? [])], {
          cwd,
          stdout: () => undefined,
        });
        if (aliasDir) {
          await rm(aliasDir);
          await symlink(dirname(otherInput), aliasDir, "junction");
        }

        const missionRoot = join(cwd, ".omx", "missions", collision.slug);
        const summaryPath = collision.summaryFile
          ? join(cwd, collision.summaryFile)
          : join(missionRoot, "summary.json");
        const ledgerPath = join(missionRoot, "ledger.jsonl");
        const summaryBefore = await readFile(summaryPath);
        const ledgerBefore = await readFile(ledgerPath);

        for (const action of [["resume"], ["rerun", "--task", "task-001"]]) {
          const errors: string[] = [];
          const seen: string[] = [];
          await missionCommand([...action, collision.other, ...(collision.recoveryFlags ?? [])], {
            cwd,
            stdout: () => undefined,
            stderr: (line) => errors.push(line),
            runTask: async (prompt) => {
              seen.push(prompt);
              return 0;
            },
          });
          const exitCode = process.exitCode;
          process.exitCode = undefined;

          assert.deepEqual(seen, []);
          assert.equal(exitCode, 1);
          assert.equal(errors.length, 1);
          assert.match(errors[0] ?? "", /mission input mismatch/i);
          assert.ok(errors[0]?.includes(join(cwd, plannedInput)));
          assert.ok(errors[0]?.includes(otherInput));
          assert.deepEqual(await readFile(summaryPath), summaryBefore);
          assert.deepEqual(await readFile(ledgerPath), ledgerBefore);
        }
        if (collision.summaryFile) {
          await assert.rejects(readFile(join(cwd, ".omx", "missions", "second", "ledger.jsonl")), { code: "ENOENT" });
        }
      });
    });
  }

  it("recovers a version 1 snapshot after editing and removing the original input", async () => {
    await withTempDir(async (cwd) => {
      const input = join(cwd, "mission.md");
      const summaryPath = join(cwd, "saved.json");
      const flags = ["--summary", summaryPath, "--slug", "snapshot"];
      await writeFile(input, "Saved prompt\n", "utf-8");
      await missionCommand(["plan", "mission.md", ...flags], { cwd, stdout: () => undefined });
      await writeFile(input, "Edited prompt\n", "utf-8");

      const seen: string[] = [];
      const options = {
        cwd,
        stdout: () => undefined,
        runTask: async (prompt: string) => {
          seen.push(prompt);
          return 0;
        },
      };
      await missionCommand(["resume", `${cwd}${sep}.${sep}mission.md`, ...flags], options);
      const resumed = JSON.parse(await readFile(summaryPath, "utf-8"));
      assert.equal(resumed.input_path, input);
      await rm(input);
      await missionCommand(["rerun", input, "--task", "task-001", ...flags], options);

      assert.deepEqual(seen, ["Saved prompt", "Saved prompt"]);
      const summary = JSON.parse(await readFile(summaryPath, "utf-8"));
      assert.equal(summary.version, 1);
      assert.equal(summary.input_path, input);
      assert.equal(summary.status, "passed");
    });
  });

  it("rejects a legacy summary without a verifiable input path", async () => {
    await withTempDir(async (cwd) => {
      await writeFile(join(cwd, "mission.md"), "Saved prompt\n", "utf-8");
      await missionCommand(["plan", "mission.md"], { cwd, stdout: () => undefined });
      const summaryPath = join(cwd, ".omx", "missions", "mission", "summary.json");
      const ledgerPath = join(cwd, ".omx", "missions", "mission", "ledger.jsonl");
      const summary = JSON.parse(await readFile(summaryPath, "utf-8"));
      delete summary.input_path;
      const summaryBefore = Buffer.from(JSON.stringify(summary));
      await writeFile(summaryPath, summaryBefore);
      const ledgerBefore = await readFile(ledgerPath);
      const errors: string[] = [];
      const seen: string[] = [];

      await missionCommand(["resume", "mission.md"], {
        cwd,
        stdout: () => undefined,
        stderr: (line) => errors.push(line),
        runTask: async (prompt) => {
          seen.push(prompt);
          return 0;
        },
      });
      const exitCode = process.exitCode;
      process.exitCode = undefined;

      assert.deepEqual(seen, []);
      assert.equal(exitCode, 1);
      assert.match(errors.join("\n"), /absolute input_path/);
      assert.deepEqual(await readFile(summaryPath), summaryBefore);
      assert.deepEqual(await readFile(ledgerPath), ledgerBefore);
    });
  });

  it("resumes durable summaries by skipping passed tasks and retrying stale running work", async () => {
    await withTempDir(async (cwd) => {
      await writeFile(join(cwd, "mission.md"), "First\nSecond\nThird\n", "utf-8");
      await missionCommand(["run", "mission.md", "--slug", "demo", "--continue-on-error"], {
        cwd,
        stdout: () => undefined,
        runTask: async (prompt) => prompt === "First" ? 0 : 9,
      });
      process.exitCode = undefined;

      const summaryPath = join(cwd, ".omx", "missions", "demo", "summary.json");
      const interrupted = JSON.parse(await readFile(summaryPath, "utf-8"));
      interrupted.status = "running";
      interrupted.completed_at = undefined;
      interrupted.tasks[1].status = "running";
      interrupted.tasks[1].completed_at = undefined;
      await writeFile(summaryPath, `${JSON.stringify(interrupted, null, 2)}\n`, "utf-8");

      const seen: string[] = [];
      await missionCommand(["resume", "mission.md", "--slug", "demo", "--continue-on-error"], {
        cwd,
        stdout: () => undefined,
        runTask: async (prompt) => {
          seen.push(prompt);
          return 0;
        },
      });

      assert.deepEqual(seen, ["Second", "Third"]);
      const resumed = JSON.parse(await readFile(summaryPath, "utf-8"));
      assert.equal(resumed.status, "passed");
      assert.deepEqual(resumed.tasks.map((task: { status: string }) => task.status), ["passed", "passed", "passed"]);
      const ledger = await readFile(join(cwd, ".omx", "missions", "demo", "ledger.jsonl"), "utf-8");
      assert.match(ledger, /mission_resumed/);
    });
  });

  it("reruns one requested task from the existing summary", async () => {
    await withTempDir(async (cwd) => {
      await writeFile(join(cwd, "mission.md"), "First\nSecond\nThird\n", "utf-8");
      await missionCommand(["run", "mission.md", "--slug", "demo", "--continue-on-error"], {
        cwd,
        stdout: () => undefined,
        runTask: async (prompt) => prompt === "Second" ? 4 : 0,
      });
      process.exitCode = undefined;

      const seen: string[] = [];
      await missionCommand(["rerun", "mission.md", "--slug", "demo", "--task", "task-002"], {
        cwd,
        stdout: () => undefined,
        runTask: async (prompt) => {
          seen.push(prompt);
          return 0;
        },
      });

      assert.deepEqual(seen, ["Second"]);
      const summary = JSON.parse(await readFile(join(cwd, ".omx", "missions", "demo", "summary.json"), "utf-8"));
      assert.equal(summary.status, "passed");
      assert.deepEqual(summary.tasks.map((task: { status: string }) => task.status), ["passed", "passed", "passed"]);
    });
  });

  it("marks blocked and needs-human-review tasks in status counts", async () => {
    await withTempDir(async (cwd) => {
      await writeFile(join(cwd, "mission.md"), "First\nSecond\nThird\n", "utf-8");
      await missionCommand(["run", "mission.md", "--slug", "demo"], {
        cwd,
        stdout: () => undefined,
        runTask: async () => 0,
      });

      await missionCommand(["mark", "demo", "--task", "task-002", "--status", "blocked"], { cwd, stdout: () => undefined });
      await missionCommand(["mark", "demo", "--task", "task-003", "--status", "needs-human-review"], { cwd, stdout: () => undefined });

      const out: string[] = [];
      await missionCommand(["status", "demo"], { cwd, stdout: (line) => out.push(line) });
      const status = out.join("\n");
      assert.match(status, /mission status: demo \[blocked\]/);
      assert.match(status, /1\/3 passed, 0 failed, 0 skipped, 1 blocked, 1 needs-human-review, 0 planned/);
      assert.match(status, /\[blocked\] task-002 line 2: Second/);
      assert.match(status, /\[needs-human-review\] task-003 line 3: Third/);

      const summary = JSON.parse(await readFile(join(cwd, ".omx", "missions", "demo", "summary.json"), "utf-8"));
      assert.equal(summary.status, "blocked");
      assert.equal(summary.counts.blocked, 1);
      assert.equal(summary.counts["needs-human-review"], 1);
      const ledger = await readFile(join(cwd, ".omx", "missions", "demo", "ledger.jsonl"), "utf-8");
      assert.match(ledger, /task_marked/);
    });
  });

  it("leaves operator-marked tasks on resume and allows explicit rerun", async () => {
    await withTempDir(async (cwd) => {
      await writeFile(join(cwd, "mission.md"), "First\nSecond\nThird\n", "utf-8");
      await missionCommand(["run", "mission.md", "--slug", "demo"], {
        cwd,
        stdout: () => undefined,
        runTask: async () => 0,
      });
      await missionCommand(["mark", "mission.md", "--slug", "demo", "--task", "task-002", "--status", "blocked"], { cwd, stdout: () => undefined });
      await missionCommand(["mark", "mission.md", "--slug", "demo", "--task", "task-003", "--status", "needs-human-review"], { cwd, stdout: () => undefined });

      const resumedPrompts: string[] = [];
      await missionCommand(["resume", "mission.md", "--slug", "demo"], {
        cwd,
        stdout: () => undefined,
        runTask: async (prompt) => {
          resumedPrompts.push(prompt);
          return 0;
        },
      });
      assert.deepEqual(resumedPrompts, []);
      assert.equal(process.exitCode, 1);
      process.exitCode = undefined;

      const rerunPrompts: string[] = [];
      await missionCommand(["rerun", "mission.md", "--slug", "demo", "--task", "task-002"], {
        cwd,
        stdout: () => undefined,
        runTask: async (prompt) => {
          rerunPrompts.push(prompt);
          return 0;
        },
      });
      assert.deepEqual(rerunPrompts, ["Second"]);

      const summary = JSON.parse(await readFile(join(cwd, ".omx", "missions", "demo", "summary.json"), "utf-8"));
      assert.equal(summary.status, "needs-human-review");
      assert.deepEqual(summary.tasks.map((task: { status: string }) => task.status), ["passed", "passed", "needs-human-review"]);
      assert.equal(process.exitCode, 1);
      process.exitCode = undefined;
    });
  });

  it("warns in mission help that inline openers leave later tasks runnable", async () => {
    const out: string[] = [];
    await missionCommand(["--help"], { stdout: (line) => out.push(line) });
    assert.ok(out.join("\n").includes("Inline <!-- does not disable later tasks"));
    const tasks = parseMissionTasks("- Do first <!-- hidden\n- Do second\n-->");
    assert.equal(tasks[1]?.prompt, "Do second");
  });

  it("keeps missions with non-ASCII file names in separate directories", async () => {
    await withTempDir(async (cwd) => {
      const names = ["결제-개선", "로그인-개선", "支付优化", "ログイン改善"];
      for (const name of names) {
        await writeFile(join(cwd, `${name}.md`), `Task for ${name}\n`, "utf-8");
        await missionCommand(["plan", `${name}.md`], { cwd, stdout: () => undefined });
      }

      for (const name of names) {
        const summary = JSON.parse(await readFile(join(cwd, ".omx", "missions", name, "summary.json"), "utf-8"));
        assert.equal(summary.slug, name);
        assert.deepEqual(summary.tasks.map((task: { prompt: string }) => task.prompt), [`Task for ${name}`]);

        const output: string[] = [];
        await missionCommand(["status", name], { cwd, stdout: (line) => output.push(line) });
        assert.match(output.join("\n"), new RegExp(`Task for ${name}`));
      }
    });
  });

  it("documents mission in top-level help", () => {
    assert.match(HELP, /omx mission <file>/);
    assert.match(HELP, /prompt\/checklist file sequentially through omx exec/);
  });
});
