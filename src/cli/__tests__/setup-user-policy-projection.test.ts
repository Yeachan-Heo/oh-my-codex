import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { setup } from "../setup.js";
import { uninstall } from "../uninstall.js";
import {
  agentsGuidanceRecordPath,
  agentsUserPolicySourcePath,
  OMX_MANAGED_AGENTS_END_MARKER,
  OMX_MANAGED_AGENTS_START_MARKER,
  OMX_USER_POLICY_PROJECTION_END_MARKER,
  OMX_USER_POLICY_PROJECTION_START_MARKER,
  serializeAgentsGuidanceRecord,
} from "../../utils/agents-md.js";
import {
  OMX_MODELS_END_MARKER,
  OMX_MODELS_START_MARKER,
} from "../../utils/agents-model-table.js";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

const TEST_CODEX_PROBES = {
  installMode: "legacy",
  codexFeaturesProbe: () => null,
  codexVersionProbe: () => null,
} satisfies Parameters<typeof setup>[0];

async function withIsolatedHome<T>(
  wd: string,
  run: (codexHome: string) => Promise<T>,
): Promise<T> {
  const previousHome = process.env.HOME;
  const previousCodexHome = process.env.CODEX_HOME;
  const previousCwd = process.cwd();
  const codexHome = join(wd, "codex-home");
  process.env.HOME = wd;
  process.env.CODEX_HOME = codexHome;
  process.chdir(wd);
  try {
    return await run(codexHome);
  } finally {
    process.chdir(previousCwd);
    if (typeof previousHome === "string") process.env.HOME = previousHome;
    else delete process.env.HOME;
    if (typeof previousCodexHome === "string") process.env.CODEX_HOME = previousCodexHome;
    else delete process.env.CODEX_HOME;
  }
}

async function runSetup(cwd: string, scope: "user" | "project" = "user"): Promise<void> {
  const previousCwd = process.cwd();
  process.chdir(cwd);
  try {
    await setup({ ...TEST_CODEX_PROBES, scope });
  } finally {
    process.chdir(previousCwd);
  }
}

async function runSetupWithOptions(
  cwd: string,
  options: Parameters<typeof setup>[0],
): Promise<void> {
  const previousCwd = process.cwd();
  process.chdir(cwd);
  try {
    await setup(options);
  } finally {
    process.chdir(previousCwd);
  }
}

describe("external user policy source projection", () => {
  it("projects $CODEX_HOME/omx/user-policy.md into user AGENTS.md and refreshes it from the source", async () => {
    const wd = await mkdtemp(join(await realpath(tmpdir()), "omx-user-policy-"));
    try {
      await withIsolatedHome(wd, async (codexHome) => {
        const sourcePath = agentsUserPolicySourcePath(codexHome);
        await mkdir(dirname(sourcePath), { recursive: true });
        const source = "# Personal policy\n\nAlways run targeted tests.\n";
        await writeFile(sourcePath, source);

        await runSetup(wd);
        const agentsPath = join(codexHome, "AGENTS.md");
        const agents = await readFile(agentsPath, "utf8");
        assert.ok(agents.includes(OMX_USER_POLICY_PROJECTION_START_MARKER));
        assert.ok(agents.includes(OMX_USER_POLICY_PROJECTION_END_MARKER));
        assert.ok(agents.includes("Always run targeted tests."));
        assert.equal(await readFile(sourcePath, "utf8"), source);

        const record = JSON.parse(
          await readFile(agentsGuidanceRecordPath(agentsPath), "utf8"),
        ) as { managedSections: Array<{ id: string }> };
        assert.ok(
          record.managedSections.some((section) => section.id === "external-policy-projection"),
        );

        const updatedSource = "# Personal policy\n\nPrefer dry-run first.\n";
        await writeFile(sourcePath, updatedSource);
        await runSetup(wd);
        const refreshed = await readFile(agentsPath, "utf8");
        assert.match(refreshed, /Prefer dry-run first\./);
        assert.doesNotMatch(refreshed, /Always run targeted tests\./);
        assert.equal(await readFile(sourcePath, "utf8"), updatedSource);
      });
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it("refreshes a verified projection inside a plugin-mode user wrapper without discarding the wrapper", async () => {
    const wd = await mkdtemp(join(await realpath(tmpdir()), "omx-user-policy-plugin-wrapper-"));
    try {
      await withIsolatedHome(wd, async (codexHome) => {
        const sourcePath = agentsUserPolicySourcePath(codexHome);
        await mkdir(dirname(sourcePath), { recursive: true });
        await writeFile(sourcePath, "Rule from external source.\n");

        const agentsPath = join(codexHome, "AGENTS.md");
        const existing = [
          "# Custom user wrapper",
          "",
          "Keep this user wrapper.",
          "",
          OMX_USER_POLICY_PROJECTION_START_MARKER,
          "Rule from external source.",
          OMX_USER_POLICY_PROJECTION_END_MARKER,
          "",
          "Footer guidance.",
          "",
        ].join("\n");
        await writeFile(agentsPath, existing);
        const recordPath = agentsGuidanceRecordPath(agentsPath);
        await mkdir(dirname(recordPath), { recursive: true });
        const baseline = serializeAgentsGuidanceRecord(existing, "user");
        assert.ok(baseline);
        await writeFile(recordPath, baseline);

        const pluginOptions = {
          ...TEST_CODEX_PROBES,
          installMode: "plugin" as const,
          scope: "user" as const,
          teamMode: "disabled" as const,
          pluginDeveloperInstructionsPrompt: async () => false,
          pluginAgentsMdPrompt: async () => true,
        };
        await runSetupWithOptions(wd, pluginOptions);
        assert.match(await readFile(agentsPath, "utf8"), /Keep this user wrapper\./);

        await writeFile(sourcePath, "Updated external rule.\n");
        await runSetupWithOptions(wd, pluginOptions);
        const refreshed = await readFile(agentsPath, "utf8");
        assert.match(refreshed, /# Custom user wrapper/);
        assert.match(refreshed, /Keep this user wrapper\./);
        assert.match(refreshed, /Footer guidance\./);
        assert.match(refreshed, /Updated external rule\./);
        assert.doesNotMatch(refreshed, /Rule from external source\./);
        assert.doesNotMatch(refreshed, /<!-- omx:generated:agents-md -->/);
        assert.equal(
          refreshed.split(OMX_USER_POLICY_PROJECTION_START_MARKER).length - 1,
          1,
        );
      });
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it("refreshes a projection in place inside a CRLF user wrapper without moving wrapper content", async () => {
    const wd = await mkdtemp(join(await realpath(tmpdir()), "omx-user-policy-wrapper-placement-"));
    try {
      await withIsolatedHome(wd, async (codexHome) => {
        const sourcePath = agentsUserPolicySourcePath(codexHome);
        await mkdir(dirname(sourcePath), { recursive: true });
        await writeFile(sourcePath, "Rule from external source.\n");

        const pluginOptions = {
          ...TEST_CODEX_PROBES,
          installMode: "plugin" as const,
          scope: "user" as const,
          teamMode: "disabled" as const,
          pluginDeveloperInstructionsPrompt: async () => false,
          pluginAgentsMdPrompt: async () => true,
        };
        await runSetupWithOptions(wd, pluginOptions);

        const agentsPath = join(codexHome, "AGENTS.md");
        const generated = await readFile(agentsPath, "utf8");
        const modelBlock = generated.match(
          new RegExp(`${OMX_MODELS_START_MARKER}[\\s\\S]*?${OMX_MODELS_END_MARKER}`),
        )?.[0];
        assert.ok(modelBlock);
        const existing = [
          "# Custom user wrapper",
          "",
          "Keep this user wrapper.",
          "",
          modelBlock.replace(/\r?\n/g, "\r\n"),
          "",
          OMX_USER_POLICY_PROJECTION_START_MARKER,
          "Rule from external source.",
          OMX_USER_POLICY_PROJECTION_END_MARKER,
          "",
          "Footer guidance.",
          "",
        ].join("\r\n");
        await writeFile(agentsPath, existing);
        const recordPath = agentsGuidanceRecordPath(agentsPath);
        await mkdir(dirname(recordPath), { recursive: true });
        const baseline = serializeAgentsGuidanceRecord(existing, "user");
        assert.ok(baseline);
        await writeFile(recordPath, baseline);

        await writeFile(sourcePath, "Updated external rule.\n");
        await runSetupWithOptions(wd, pluginOptions);

        const refreshed = await readFile(agentsPath, "utf8");
        assert.equal(
          refreshed,
          existing.replace("Rule from external source.", "Updated external rule."),
        );
      });
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it("removes the projected section when the external source is deleted", async () => {
    const wd = await mkdtemp(join(await realpath(tmpdir()), "omx-user-policy-delete-"));
    try {
      await withIsolatedHome(wd, async (codexHome) => {
        const sourcePath = agentsUserPolicySourcePath(codexHome);
        await mkdir(dirname(sourcePath), { recursive: true });
        await writeFile(sourcePath, "Rule that should not leak after deletion.\n");

        const agentsPath = join(codexHome, "AGENTS.md");
        await writeFile(agentsPath, [
          "# User wrapper",
          "",
          OMX_MODELS_START_MARKER,
          "| Old model table |",
          OMX_MODELS_END_MARKER,
          "",
          "Keep this footer.",
          "",
        ].join("\n"));

        await runSetup(wd);
        const projected = await readFile(agentsPath, "utf8");
        assert.match(projected, /Rule that should not leak after deletion\./);

        await rm(sourcePath);
        await runSetup(wd);
        const refreshed = await readFile(agentsPath, "utf8");
        assert.equal(refreshed.includes(OMX_USER_POLICY_PROJECTION_START_MARKER), false);
        assert.equal(refreshed.includes(OMX_USER_POLICY_PROJECTION_END_MARKER), false);
        assert.equal(refreshed.includes("Rule that should not leak after deletion."), false);
        assert.match(refreshed, /# User wrapper/);
        assert.match(refreshed, /Keep this footer\./);
        assert.match(refreshed, new RegExp(OMX_MODELS_START_MARKER));

        const record = JSON.parse(
          await readFile(agentsGuidanceRecordPath(agentsPath), "utf8"),
        ) as { managedSections: Array<{ id: string }> };
        assert.equal(
          record.managedSections.some((section) => section.id === "external-policy-projection"),
          false,
        );
      });
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it("preserves an edited projected copy and flags it in read-only inspection", async () => {
    const wd = await mkdtemp(join(await realpath(tmpdir()), "omx-user-policy-edit-"));
    try {
      await withIsolatedHome(wd, async (codexHome) => {
        const sourcePath = agentsUserPolicySourcePath(codexHome);
        await mkdir(dirname(sourcePath), { recursive: true });
        await writeFile(sourcePath, "Rule from external source.\n");

        await runSetup(wd);
        const agentsPath = join(codexHome, "AGENTS.md");
        const original = await readFile(agentsPath, "utf8");
        const edited = original.replace("Rule from external source.", "Local edit to the projection.");
        assert.notEqual(edited, original);
        await writeFile(agentsPath, edited);

        const previousLog = console.log;
        const logs: string[] = [];
        console.log = (...args: unknown[]) => {
          logs.push(args.map(String).join(" "));
        };
        try {
          await runSetup(wd);
        } finally {
          console.log = previousLog;
        }
        assert.equal(await readFile(agentsPath, "utf8"), edited);
        assert.match(logs.join("\n"), /Local edits detected/);

        const inspected = spawnSync(
          process.execPath,
          [join(repoRoot, "dist", "cli", "omx.js"), "guidance", "inspect", "--json", "--scope", "user"],
          {
            cwd: wd,
            env: { ...process.env, HOME: wd, CODEX_HOME: codexHome, OMX_AUTO_UPDATE: "0" },
            encoding: "utf8",
            timeout: 15_000,
            maxBuffer: 4 * 1024 * 1024,
          },
        );
        assert.ifError(inspected.error);
        assert.notEqual(inspected.status, 1, inspected.stderr);
        const report = JSON.parse(inspected.stdout) as {
          findings: Array<{ code: string }>;
        };
        assert.ok(
          report.findings.some((finding) => finding.code === "ownership-record-mismatch"),
        );
        assert.ok(
          report.findings.some((finding) => finding.code === "policy-projection"),
        );
      });
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it("preserves an edited projected copy when the ownership baseline is missing", async () => {
    const wd = await mkdtemp(join(await realpath(tmpdir()), "omx-user-policy-edit-no-baseline-"));
    try {
      await withIsolatedHome(wd, async (codexHome) => {
        const sourcePath = agentsUserPolicySourcePath(codexHome);
        await mkdir(dirname(sourcePath), { recursive: true });
        await writeFile(sourcePath, "Rule from external source.\n");

        await runSetup(wd);
        const agentsPath = join(codexHome, "AGENTS.md");
        const original = await readFile(agentsPath, "utf8");
        const edited = original.replace("Rule from external source.", "Local edit to the projection.");
        assert.notEqual(edited, original);
        await writeFile(agentsPath, edited);
        await rm(agentsGuidanceRecordPath(agentsPath));

        const previousLog = console.log;
        const logs: string[] = [];
        console.log = (...args: unknown[]) => {
          logs.push(args.map(String).join(" "));
        };
        try {
          await runSetup(wd);
        } finally {
          console.log = previousLog;
        }
        assert.equal(await readFile(agentsPath, "utf8"), edited);
        assert.match(
          logs.join("\n"),
          /External user policy projection has no recorded ownership baseline/,
        );
        assert.equal(existsSync(agentsGuidanceRecordPath(agentsPath)), false);
      });
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it("preserves an edited projected copy in a wrapper-only AGENTS.md when the ownership baseline is missing", async () => {
    const wd = await mkdtemp(join(await realpath(tmpdir()), "omx-user-policy-projection-only-edit-"));
    try {
      await withIsolatedHome(wd, async (codexHome) => {
        const sourcePath = agentsUserPolicySourcePath(codexHome);
        await mkdir(dirname(sourcePath), { recursive: true });
        await writeFile(sourcePath, "Rule from external source.\n");

        const agentsPath = join(codexHome, "AGENTS.md");
        const original = [
          "# Custom user wrapper",
          "",
          OMX_USER_POLICY_PROJECTION_START_MARKER,
          "Local edit to the projection.",
          OMX_USER_POLICY_PROJECTION_END_MARKER,
          "",
          "Footer guidance.",
          "",
        ].join("\n");
        await writeFile(agentsPath, original);

        const previousLog = console.log;
        const logs: string[] = [];
        console.log = (...args: unknown[]) => {
          logs.push(args.map(String).join(" "));
        };
        try {
          await runSetup(wd);
        } finally {
          console.log = previousLog;
        }

        assert.equal(await readFile(agentsPath, "utf8"), original);
        assert.match(
          logs.join("\n"),
          /External user policy projection has no recorded ownership baseline/,
        );
        assert.equal(existsSync(agentsGuidanceRecordPath(agentsPath)), false);
        assert.equal(await readFile(`${agentsPath}.bak`, "utf8"), original);
      });
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it("preserves an edited projected copy on uninstall when the ownership baseline is missing", async () => {
    const wd = await mkdtemp(join(await realpath(tmpdir()), "omx-user-policy-uninstall-edit-no-baseline-"));
    try {
      await withIsolatedHome(wd, async (codexHome) => {
        const sourcePath = agentsUserPolicySourcePath(codexHome);
        await mkdir(dirname(sourcePath), { recursive: true });
        const source = "Rule from external source.\n";
        await writeFile(sourcePath, source);

        await runSetup(wd);
        const agentsPath = join(codexHome, "AGENTS.md");
        const original = await readFile(agentsPath, "utf8");
        const edited = original.replace("Rule from external source.", "Local edit to the projection.");
        assert.notEqual(edited, original);
        await writeFile(agentsPath, edited);
        await rm(agentsGuidanceRecordPath(agentsPath));

        for (const dryRun of [true, false]) {
          const previousLog = console.log;
          const logs: string[] = [];
          console.log = (...args: unknown[]) => {
            logs.push(args.map(String).join(" "));
          };
          try {
            await uninstall({ scope: "user", keepConfig: true, dryRun });
          } finally {
            console.log = previousLog;
          }
          assert.equal(await readFile(agentsPath, "utf8"), edited);
          assert.equal(await readFile(sourcePath, "utf8"), source);
          assert.match(logs.join("\n"), /(?:Would skip|Skipped) AGENTS\.md.*ownership baseline/i);
          assert.doesNotMatch(logs.join("\n"), /Local edit to the projection/);
        }
        assert.match(await readFile(agentsPath, "utf8"), /Local edit to the projection/);
      });
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it("removes an unmodified projected copy on uninstall when the ownership baseline is missing", async () => {
    const wd = await mkdtemp(join(await realpath(tmpdir()), "omx-user-policy-uninstall-clean-no-baseline-"));
    try {
      await withIsolatedHome(wd, async (codexHome) => {
        const sourcePath = agentsUserPolicySourcePath(codexHome);
        await mkdir(dirname(sourcePath), { recursive: true });
        const source = "Rule from external source.\n";
        await writeFile(sourcePath, source);

        await runSetup(wd);
        const agentsPath = join(codexHome, "AGENTS.md");
        await rm(agentsGuidanceRecordPath(agentsPath));

        await uninstall({ scope: "user", keepConfig: true });
        assert.equal(existsSync(agentsPath), false);
        assert.equal(await readFile(sourcePath, "utf8"), source);
      });
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it("removes a verified projection from a wrapper-only AGENTS.md on uninstall without a baseline", async () => {
    const wd = await mkdtemp(join(await realpath(tmpdir()), "omx-user-policy-wrapper-uninstall-no-baseline-"));
    try {
      await withIsolatedHome(wd, async (codexHome) => {
        const sourcePath = agentsUserPolicySourcePath(codexHome);
        await mkdir(dirname(sourcePath), { recursive: true });
        const source = "Rule from external source.\n";
        await writeFile(sourcePath, source);

        const agentsPath = join(codexHome, "AGENTS.md");
        await writeFile(agentsPath, [
          "# Custom user wrapper",
          "",
          OMX_USER_POLICY_PROJECTION_START_MARKER,
          "Rule from external source.",
          OMX_USER_POLICY_PROJECTION_END_MARKER,
          "",
          "Footer guidance.",
          "",
        ].join("\n"));

        await uninstall({ scope: "user", keepConfig: true });
        const remaining = await readFile(agentsPath, "utf8");
        assert.equal(remaining.includes(OMX_USER_POLICY_PROJECTION_START_MARKER), false);
        assert.equal(remaining.includes(OMX_USER_POLICY_PROJECTION_END_MARKER), false);
        assert.equal(remaining.includes("Rule from external source."), false);
        assert.match(remaining, /# Custom user wrapper/);
        assert.match(remaining, /Footer guidance\./);
        assert.equal(await readFile(sourcePath, "utf8"), source);
        assert.equal(existsSync(agentsGuidanceRecordPath(agentsPath)), false);
      });
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it("removes a projection-only AGENTS.md on uninstall without a baseline", async () => {
    const wd = await mkdtemp(join(await realpath(tmpdir()), "omx-user-policy-only-uninstall-no-baseline-"));
    try {
      await withIsolatedHome(wd, async (codexHome) => {
        const sourcePath = agentsUserPolicySourcePath(codexHome);
        await mkdir(dirname(sourcePath), { recursive: true });
        const source = "Rule from external source.\n";
        await writeFile(sourcePath, source);

        const agentsPath = join(codexHome, "AGENTS.md");
        await writeFile(agentsPath, [
          OMX_USER_POLICY_PROJECTION_START_MARKER,
          "Rule from external source.",
          OMX_USER_POLICY_PROJECTION_END_MARKER,
          "",
        ].join("\n"));

        await uninstall({ scope: "user", keepConfig: true });
        assert.equal(existsSync(agentsPath), false);
        assert.equal(await readFile(sourcePath, "utf8"), source);
      });
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it("skips a wrapper with a verified projection and locally edited model table on uninstall without a baseline", async () => {
    const wd = await mkdtemp(join(await realpath(tmpdir()), "omx-user-policy-wrapper-uninstall-edited-model-"));
    try {
      await withIsolatedHome(wd, async (codexHome) => {
        const sourcePath = agentsUserPolicySourcePath(codexHome);
        await mkdir(dirname(sourcePath), { recursive: true });
        const source = "Rule from external source.\n";
        await writeFile(sourcePath, source);

        const agentsPath = join(codexHome, "AGENTS.md");
        const original = [
          "# Custom user wrapper",
          "",
          OMX_USER_POLICY_PROJECTION_START_MARKER,
          "Rule from external source.",
          OMX_USER_POLICY_PROJECTION_END_MARKER,
          "",
          OMX_MODELS_START_MARKER,
          "| Role | Tier | Model | Reasoning Effort | Use Case |",
          "| --- | --- | --- | --- | --- |",
          "| `planner` | frontier | `local-edit` | high | Local user edit. |",
          OMX_MODELS_END_MARKER,
          "",
          "Footer guidance.",
          "",
        ].join("\n");
        await writeFile(agentsPath, original);

        const previousLog = console.log;
        const logs: string[] = [];
        console.log = (...args: unknown[]) => {
          logs.push(args.map(String).join(" "));
        };
        try {
          await uninstall({ scope: "user", keepConfig: true });
        } finally {
          console.log = previousLog;
        }
        assert.equal(await readFile(agentsPath, "utf8"), original);
        assert.match(logs.join("\n"), /Skipped AGENTS\.md.*known pristine/i);
        assert.equal(await readFile(sourcePath, "utf8"), source);
      });
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it("removes a projected section outside managed regions on uninstall while preserving wrapper guidance", async () => {
    const wd = await mkdtemp(join(await realpath(tmpdir()), "omx-user-policy-wrapper-uninstall-"));
    try {
      await withIsolatedHome(wd, async (codexHome) => {
        const sourcePath = agentsUserPolicySourcePath(codexHome);
        await mkdir(dirname(sourcePath), { recursive: true });
        const source = "External rule survives only in the source.\n";
        await writeFile(sourcePath, source);

        const agentsPath = join(codexHome, "AGENTS.md");
        await writeFile(agentsPath, [
          "# My user guidance",
          "",
          OMX_MODELS_START_MARKER,
          "| Old model table |",
          OMX_MODELS_END_MARKER,
          "",
          "Keep this footer.",
          "",
        ].join("\n"));

        await runSetup(wd);
        const generated = await readFile(agentsPath, "utf8");
        assert.match(generated, /External rule survives only in the source\./);
        assert.match(generated, /# My user guidance/);

        const previousCwd = process.cwd();
        process.chdir(wd);
        try {
          await uninstall({ scope: "user" });
        } finally {
          process.chdir(previousCwd);
        }

        const remaining = await readFile(agentsPath, "utf8");
        assert.equal(remaining.includes(OMX_USER_POLICY_PROJECTION_START_MARKER), false);
        assert.equal(remaining.includes(OMX_USER_POLICY_PROJECTION_END_MARKER), false);
        assert.equal(remaining.includes("External rule survives only in the source."), false);
        assert.equal(remaining.includes(OMX_MODELS_START_MARKER), false);
        assert.match(remaining, /# My user guidance/);
        assert.match(remaining, /Keep this footer\./);
        assert.equal(await readFile(sourcePath, "utf8"), source);
      });
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it("removes nested model and projection sections from a merged AGENTS.md on uninstall", async () => {
    const wd = await mkdtemp(join(await realpath(tmpdir()), "omx-user-policy-merged-uninstall-"));
    try {
      await withIsolatedHome(wd, async (codexHome) => {
        const sourcePath = agentsUserPolicySourcePath(codexHome);
        await mkdir(dirname(sourcePath), { recursive: true });
        const source = "Merged external rule.\n";
        await writeFile(sourcePath, source);

        const agentsPath = join(codexHome, "AGENTS.md");
        await writeFile(agentsPath, "# User wrapper\n\nKeep this wrapper.\n");

        const previousCwd = process.cwd();
        process.chdir(wd);
        try {
          await setup({ ...TEST_CODEX_PROBES, scope: "user", mergeAgents: true });
        } finally {
          process.chdir(previousCwd);
        }

        const merged = await readFile(agentsPath, "utf8");
        assert.match(merged, /Merged external rule\./);
        assert.ok(merged.indexOf(OMX_MANAGED_AGENTS_START_MARKER) < merged.indexOf(OMX_MODELS_START_MARKER));
        assert.ok(merged.indexOf(OMX_MODELS_END_MARKER) < merged.indexOf(OMX_MANAGED_AGENTS_END_MARKER));

        process.chdir(wd);
        try {
          await uninstall({ scope: "user" });
        } finally {
          process.chdir(previousCwd);
        }

        const remaining = await readFile(agentsPath, "utf8");
        assert.match(remaining, /# User wrapper/);
        assert.match(remaining, /Keep this wrapper\./);
        for (const marker of [
          OMX_MANAGED_AGENTS_START_MARKER,
          OMX_MANAGED_AGENTS_END_MARKER,
          OMX_MODELS_START_MARKER,
          OMX_MODELS_END_MARKER,
          OMX_USER_POLICY_PROJECTION_START_MARKER,
          OMX_USER_POLICY_PROJECTION_END_MARKER,
        ]) {
          assert.equal(remaining.includes(marker), false, marker);
        }
        assert.equal(remaining.includes("Merged external rule."), false);
        assert.equal(await readFile(sourcePath, "utf8"), source);
      });
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it("preserves the projected copy when the external source is a symlink", async () => {
    const wd = await mkdtemp(join(await realpath(tmpdir()), "omx-user-policy-symlink-"));
    try {
      await withIsolatedHome(wd, async (codexHome) => {
        const sourcePath = agentsUserPolicySourcePath(codexHome);
        await mkdir(dirname(sourcePath), { recursive: true });
        await writeFile(sourcePath, "Keep the projected rule.\n");

        await runSetup(wd);
        const agentsPath = join(codexHome, "AGENTS.md");
        const projected = await readFile(agentsPath, "utf8");
        assert.match(projected, /Keep the projected rule\./);

        const target = join(wd, "outside-policy.md");
        const replacement = "Replacement rule that must not be projected.\n";
        await writeFile(target, replacement);
        await rm(sourcePath);
        await symlink(target, sourcePath);

        const previousLog = console.log;
        const previousWarn = console.warn;
        const logs: string[] = [];
        console.log = (...args: unknown[]) => {
          logs.push(args.map(String).join(" "));
        };
        console.warn = (...args: unknown[]) => {
          logs.push(args.map(String).join(" "));
        };
        try {
          await runSetup(wd);
        } finally {
          console.log = previousLog;
          console.warn = previousWarn;
        }

        assert.equal(await readFile(agentsPath, "utf8"), projected);
        assert.match(logs.join("\n"), /must be a regular file/i);
        assert.doesNotMatch(logs.join("\n"), /Replacement rule/);
        assert.equal(await readFile(target, "utf8"), replacement);
      });
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it("refuses to project an external policy source containing live OMX delimiters", async () => {
    const wd = await mkdtemp(join(await realpath(tmpdir()), "omx-user-policy-marker-"));
    try {
      await withIsolatedHome(wd, async (codexHome) => {
        const sourcePath = agentsUserPolicySourcePath(codexHome);
        await mkdir(dirname(sourcePath), { recursive: true });
        const invalidSource = [
          "Secret policy text that must not be echoed.",
          "<!-- OMX:USER-POLICY:PROJECTION:END -->",
        ].join("\n");
        await writeFile(sourcePath, invalidSource);

        const previousLog = console.log;
        const previousWarn = console.warn;
        const logs: string[] = [];
        console.log = (...args: unknown[]) => {
          logs.push(args.map(String).join(" "));
        };
        console.warn = (...args: unknown[]) => {
          logs.push(args.map(String).join(" "));
        };
        try {
          await runSetup(wd);
        } finally {
          console.log = previousLog;
          console.warn = previousWarn;
        }

        const agentsPath = join(codexHome, "AGENTS.md");
        assert.equal(existsSync(agentsPath), false);
        assert.match(logs.join("\n"), /reserved OMX marker/);
        assert.match(logs.join("\n"), /Remove or fence/);
        assert.doesNotMatch(logs.join("\n"), /Secret policy text/);
        assert.equal(await readFile(sourcePath, "utf8"), invalidSource);

        const safeSource = [
          "Safe external rule.",
          "",
          "```md",
          "<!-- OMX:USER-POLICY:PROJECTION:END -->",
          "```",
          "",
        ].join("\n");
        await writeFile(sourcePath, safeSource);
        await runSetup(wd);
        const agents = await readFile(agentsPath, "utf8");
        assert.match(agents, /Safe external rule\./);
        assert.ok(agents.includes(OMX_USER_POLICY_PROJECTION_START_MARKER));
        assert.ok(agents.includes(OMX_USER_POLICY_PROJECTION_END_MARKER));
      });
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it("normalizes a multi-line external source to CRLF when refreshing a CRLF AGENTS.md", async () => {
    const wd = await mkdtemp(join(await realpath(tmpdir()), "omx-user-policy-crlf-"));
    try {
      await withIsolatedHome(wd, async (codexHome) => {
        const sourcePath = agentsUserPolicySourcePath(codexHome);
        await mkdir(dirname(sourcePath), { recursive: true });
        await writeFile(sourcePath, "Rule alpha\n");

        await runSetup(wd);
        const agentsPath = join(codexHome, "AGENTS.md");
        const generated =
          (await readFile(agentsPath, "utf8")).replace(/\r?\n/g, "\r\n");
        await writeFile(agentsPath, generated);
        const recordPath = agentsGuidanceRecordPath(agentsPath);
        const record = serializeAgentsGuidanceRecord(generated, "user");
        assert.ok(record);
        await writeFile(recordPath, record);

        await writeFile(sourcePath, "Rule alpha\nRule beta\n");
        await runSetup(wd);
        const refreshed = await readFile(agentsPath, "utf8");
        assert.equal(/(^|[^\r])\n/.test(refreshed), false);
        assert.match(refreshed, /Rule alpha\r\nRule beta\r\n/);
        assert.equal(await readFile(sourcePath, "utf8"), "Rule alpha\nRule beta\n");
      });
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it("removes projected generated guidance on uninstall while preserving the external source", async () => {
    const wd = await mkdtemp(join(await realpath(tmpdir()), "omx-user-policy-uninstall-"));
    try {
      await withIsolatedHome(wd, async (codexHome) => {
        const sourcePath = agentsUserPolicySourcePath(codexHome);
        await mkdir(dirname(sourcePath), { recursive: true });
        const source = "Keep this source across uninstall.\n";
        await writeFile(sourcePath, source);

        await runSetup(wd);
        const agentsPath = join(codexHome, "AGENTS.md");
        assert.equal(existsSync(agentsPath), true);

        const previousCwd = process.cwd();
        process.chdir(wd);
        try {
          await uninstall({ scope: "user" });
        } finally {
          process.chdir(previousCwd);
        }
        assert.equal(existsSync(agentsPath), false);
        assert.equal(await readFile(sourcePath, "utf8"), source);
      });
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });
});
