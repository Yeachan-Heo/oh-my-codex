import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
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
  OMX_USER_POLICY_PROJECTION_END_MARKER,
  OMX_USER_POLICY_PROJECTION_START_MARKER,
} from "../../utils/agents-md.js";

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
