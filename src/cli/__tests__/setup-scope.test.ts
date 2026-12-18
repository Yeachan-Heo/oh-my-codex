import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  agentsGuidanceRecordPath,
  serializeAgentsGuidanceRecord,
} from "../../utils/agents-md.js";

function runOmx(
  cwd: string,
  argv: string[],
  envOverrides: Record<string, string> = {},
): { status: number | null; stdout: string; stderr: string; error: string } {
  const testDir = dirname(fileURLToPath(import.meta.url));
  const repoRoot = join(testDir, "..", "..", "..");
  const omxBin = join(repoRoot, "dist", "cli", "omx.js");
  const resolvedHome = envOverrides.HOME ?? process.env.HOME;
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ...(resolvedHome && !envOverrides.CODEX_HOME
      ? { CODEX_HOME: join(resolvedHome, ".codex") }
      : {}),
    ...envOverrides,
  };
  delete env.OMX_SESSION_ID;
  delete env.OMX_RUN_ID;
  delete env.OMX_ROOT;
  delete env.OMX_STATE_ROOT;
  delete env.OMX_ACTIVE_SESSION_PID;
  delete env.TMUX_PANE;
  const result = spawnSync(process.execPath, [omxBin, ...argv], {
    cwd,
    encoding: "utf-8",
    env,
  });
  return {
    status: result.status,
    stdout: result.stdout || "",
    stderr: result.stderr || "",
    error: result.error?.message || "",
  };
}

function shouldSkipForSpawnPermissions(err: string): boolean {
  return typeof err === "string" && /(EPERM|EACCES)/i.test(err);
}

const MINIMAL_OMX_AGENTS_CONTRACT = [
  "<!-- omx:generated:agents-md -->",
  "# oh-my-codex - Intelligent Multi-Agent Orchestration",
  "AGENTS.md is the top-level operating contract for the workspace.",
  "",
].join("\n");

describe("omx setup scope behavior", () => {
  it("accepts --scope project form", async () => {
    const wd = await mkdtemp(join(tmpdir(), "omx-setup-scope-"));
    try {
      const home = join(wd, "home");
      await mkdir(home, { recursive: true });
      const bySeparateArg = runOmx(
        wd,
        ["setup", "--dry-run", "--scope", "project"],
        { HOME: home },
      );
      if (shouldSkipForSpawnPermissions(bySeparateArg.error)) return;
      assert.equal(
        bySeparateArg.status,
        0,
        bySeparateArg.stderr || bySeparateArg.stdout,
      );
      assert.match(bySeparateArg.stdout, /Using setup scope: project/);

      const byEqualsArg = runOmx(wd, ["setup", "--dry-run", "--scope=user"], {
        HOME: home,
      });
      if (shouldSkipForSpawnPermissions(byEqualsArg.error)) return;
      assert.equal(
        byEqualsArg.status,
        0,
        byEqualsArg.stderr || byEqualsArg.stdout,
      );
      assert.match(byEqualsArg.stdout, /Using setup scope: user/);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it("uses persisted setup scope when --scope is omitted", async () => {
    const wd = await mkdtemp(join(tmpdir(), "omx-setup-scope-"));
    try {
      const omxDir = join(wd, ".omx");
      const home = join(wd, "home");
      await mkdir(omxDir, { recursive: true });
      await mkdir(home, { recursive: true });
      await writeFile(
        join(omxDir, "setup-scope.json"),
        JSON.stringify({ scope: "project" }),
      );

      const res = runOmx(wd, ["setup", "--dry-run"], { HOME: home });
      if (shouldSkipForSpawnPermissions(res.error)) return;
      assert.equal(res.status, 0, res.stderr || res.stdout);
      assert.match(
        res.stdout,
        /Using setup scope: project \(from \.omx\/setup-scope\.json\)/,
      );
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it("doctor respects persisted project setup scope paths", async () => {
    const wd = await mkdtemp(join(tmpdir(), "omx-doctor-scope-"));
    try {
      const home = join(wd, "home");
      await mkdir(home, { recursive: true });
      await mkdir(join(wd, ".omx"), { recursive: true });
      await writeFile(
        join(wd, ".omx", "setup-scope.json"),
        JSON.stringify({ scope: "project" }),
      );

      await mkdir(join(wd, ".codex", "prompts"), { recursive: true });
      await mkdir(join(wd, ".codex", "skills", "sample-skill"), {
        recursive: true,
      });
      await mkdir(join(wd, ".omx", "state"), { recursive: true });
      await writeFile(
        join(wd, ".codex", "prompts", "executor.md"),
        "# executor\n",
      );
      await writeFile(
        join(wd, ".codex", "skills", "sample-skill", "SKILL.md"),
        "# skill\n",
      );
      await writeFile(
        join(wd, ".codex", "config.toml"),
        'omx_enabled = true\n[mcp_servers.omx_state]\ncommand = "node"\n',
      );

      const res = runOmx(wd, ["doctor"], { HOME: home });
      if (shouldSkipForSpawnPermissions(res.error)) return;
      assert.equal(res.status, 0, res.stderr || res.stdout);
      assert.match(
        res.stdout,
        /Resolved setup scope: project \(from \.omx\/setup-scope\.json\)/,
      );
      assert.match(
        res.stdout,
        new RegExp(
          `Codex home: (?:/private)?${wd.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/\\.codex`,
        ),
      );
      assert.doesNotMatch(res.stdout, /Codex home: .*\/home\/\.codex/);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it("does not persist setup scope on --dry-run", async () => {
    const wd = await mkdtemp(join(tmpdir(), "omx-setup-scope-"));
    try {
      const home = join(wd, "home");
      await mkdir(home, { recursive: true });
      const res = runOmx(wd, ["setup", "--scope", "project", "--dry-run"], {
        HOME: home,
      });
      if (shouldSkipForSpawnPermissions(res.error)) return;
      assert.equal(res.status, 0, res.stderr || res.stdout);
      assert.equal(existsSync(join(wd, ".omx", "setup-scope.json")), false);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it("project scope writes prompts/skills/config/native-agents under cwd", async () => {
    const wd = await mkdtemp(join(tmpdir(), "omx-setup-scope-"));
    try {
      const home = join(wd, "home");
      await mkdir(home, { recursive: true });
      const res = runOmx(wd, ["setup", "--scope", "project"], { HOME: home });
      if (shouldSkipForSpawnPermissions(res.error)) return;
      assert.equal(res.status, 0, res.stderr || res.stdout);

      const localPrompts = join(wd, ".codex", "prompts");
      const localSkills = join(wd, ".codex", "skills");
      const localConfig = join(wd, ".codex", "config.toml");
      const localHooks = join(wd, ".codex", "hooks.json");
      const localAgents = join(wd, ".codex", "agents");
      const scopeFile = join(wd, ".omx", "setup-scope.json");
      const agentsMdPath = join(wd, "AGENTS.md");

      assert.equal(existsSync(localPrompts), true);
      assert.equal(existsSync(localSkills), true);
      assert.equal(existsSync(localConfig), true);
      assert.equal(existsSync(localHooks), true);
      assert.equal(existsSync(localAgents), true);
      assert.equal(existsSync(join(localAgents, "executor.toml")), true);
      assert.equal(
        existsSync(join(localSkills, "omx-setup", "SKILL.md")),
        true,
      );
      assert.equal(
        existsSync(join(localSkills, "ask", "SKILL.md")),
        true,
      );
      assert.equal(
        existsSync(join(localSkills, "ask-claude", "SKILL.md")),
        false,
      );
      assert.equal(
        existsSync(join(localSkills, "ask-gemini", "SKILL.md")),
        false,
      );
      assert.ok(
        (await readdir(localPrompts)).length > 0,
        "local prompts should be installed",
      );
      assert.equal(existsSync(agentsMdPath), true);

      const configToml = await readFile(localConfig, "utf-8");
      assert.doesNotMatch(configToml, /^\[agents\]$/m);
      assert.doesNotMatch(configToml, /^multi_agent\s*=/m);
      assert.doesNotMatch(configToml, /^max_threads\s*=/m);
      assert.doesNotMatch(configToml, /^max_depth\s*=/m);
      assert.doesNotMatch(configToml, /^\[env\]$/m);
      assert.match(configToml, /^\[shell_environment_policy\.set\]$/m);
      assert.match(configToml, /^USE_OMX_EXPLORE_CMD = "0"$/m);
      assert.match(configToml, /^hooks = true$/m);
      assert.match(configToml, /^goals = true$/m);
      assert.match(
        configToml,
        /^\[hooks\.state\.".*\/\.codex\/hooks\.json:session_start:0:0"\]$/m,
      );
      assert.match(configToml, /^trusted_hash = "sha256:[a-f0-9]{64}"$/m);
      const hooksJson = JSON.parse(await readFile(localHooks, "utf-8")) as {
        hooks?: Record<string, unknown>;
      };
      assert.ok(hooksJson.hooks, "hooks.json should include a hooks object");
      assert.ok(hooksJson.hooks?.SessionStart, "hooks.json should register SessionStart");
      assert.ok(hooksJson.hooks?.UserPromptSubmit, "hooks.json should register UserPromptSubmit");
      assert.ok(hooksJson.hooks?.Stop, "hooks.json should register Stop");
      const agentsMd = await readFile(agentsMdPath, "utf-8");
      assert.match(agentsMd, /prompts\/\*\.md/);
      assert.match(agentsMd, /\.\/\.codex\/skills/);
      const persistedScope = JSON.parse(await readFile(scopeFile, "utf-8")) as {
        scope: string;
      };
      assert.equal(persistedScope.scope, "project");
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it("setup preserves user hooks while replacing stale OMX wrappers", async () => {
    const wd = await mkdtemp(join(tmpdir(), "omx-setup-scope-"));
    try {
      const home = join(wd, "home");
      const codexDir = join(wd, ".codex");
      await mkdir(home, { recursive: true });
      await mkdir(codexDir, { recursive: true });
      await writeFile(
        join(codexDir, "hooks.json"),
        JSON.stringify(
          {
            hooks: {
              SessionStart: [
                {
                  matcher: "startup|resume|clear",
                  hooks: [
                    {
                      type: "command",
                      command: 'node "/old/dist/scripts/codex-native-hook.js"',
                    },
                    { type: "command", command: "echo keep-me" },
                  ],
                },
              ],
              Stop: [
                {
                  hooks: [
                    {
                      type: "command",
                      command: 'node "/old/dist/scripts/codex-native-hook.js"',
                    },
                  ],
                },
              ],
            },
          },
          null,
          2,
        ) + "\n",
      );
      await writeFile(
        join(codexDir, "config.toml"),
        [
          "[features]",
          "multi_agent = false",
          "custom_feature = true",
          "",
          "[agents]",
          "max_threads = 17",
          "max_depth = 5",
          "",
          "[agents.custom_role]",
          'description = "keep me"',
          "",
          "[hooks.state.\"custom:/hooks.json:stop:0:0\"]",
          "trusted_hash = \"sha256:user\"",
          "enabled = false",
          "",
        ].join("\n"),
      );

      const setupResult = runOmx(wd, ["setup", "--scope", "project"], { HOME: home });
      if (shouldSkipForSpawnPermissions(setupResult.error)) return;
      assert.equal(setupResult.status, 0, setupResult.stderr || setupResult.stdout);

      const hooksJson = JSON.parse(
        await readFile(join(codexDir, "hooks.json"), "utf-8"),
      ) as {
        hooks: Record<string, Array<{ hooks?: Array<{ command?: string }> }>>;
      };
      const sessionStartHooks = hooksJson.hooks.SessionStart.flatMap((entry) =>
        entry.hooks ?? []
      );
      const stopHooks = hooksJson.hooks.Stop.flatMap((entry) => entry.hooks ?? []);

      assert.equal(
        sessionStartHooks.filter((hook) =>
          String(hook.command ?? "").includes("codex-native-hook.js")
        ).length,
        1,
      );
      assert.equal(
        stopHooks.filter((hook) =>
          String(hook.command ?? "").includes("codex-native-hook.js")
        ).length,
        1,
      );
      assert.match(JSON.stringify(sessionStartHooks), /echo keep-me/);
      assert.doesNotMatch(
        JSON.stringify(hooksJson),
        /\/old\/dist\/scripts\/codex-native-hook\.js/,
      );
      const configToml = await readFile(join(codexDir, "config.toml"), "utf-8");
      assert.match(
        configToml,
        /^\[hooks\.state\."custom:\/hooks\.json:stop:0:0"\]$/m,
      );
      assert.match(configToml, /^enabled = false$/m);
      assert.match(
        configToml,
        /^\[hooks\.state\.".*\/\.codex\/hooks\.json:stop:0:0"\]$/m,
      );
      assert.match(configToml, /^multi_agent = false$/m);
      assert.match(configToml, /^custom_feature = true$/m);
      assert.match(configToml, /^\[agents\]$/m);
      assert.match(configToml, /^max_threads = 17$/m);
      assert.match(configToml, /^max_depth = 5$/m);
      assert.match(configToml, /^\[agents\.custom_role\]$/m);
      assert.match(configToml, /^description = "keep me"$/m);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it("migrates legacy hooks.json state to config.toml and removes Codex-incompatible top-level state", async () => {
    const wd = await mkdtemp(join(tmpdir(), "omx-setup-hooks-state-migration-"));
    try {
      const home = join(wd, "home");
      const codexDir = join(wd, ".codex");
      await mkdir(home, { recursive: true });
      await mkdir(codexDir, { recursive: true });
      await writeFile(
        join(codexDir, "hooks.json"),
        JSON.stringify(
          {
            state: {
              "custom:/hooks.json:stop:0:0": {
                trusted_hash: "sha256:user",
                enabled: false,
              },
            },
            hooks: {
              Stop: [
                {
                  hooks: [
                    {
                      type: "command",
                      command: 'node "/old/dist/scripts/codex-native-hook.js"',
                    },
                  ],
                },
              ],
            },
          },
          null,
          2,
        ) + "\n",
      );
      await writeFile(join(codexDir, "config.toml"), "omx_enabled = true\n");

      const res = runOmx(wd, ["setup", "--scope", "project"], { HOME: home });
      if (shouldSkipForSpawnPermissions(res.error)) return;
      assert.equal(res.status, 0, res.stderr || res.stdout);

      const hooksJson = JSON.parse(
        await readFile(join(codexDir, "hooks.json"), "utf-8"),
      ) as {
        state?: unknown;
        hooks?: Record<string, unknown>;
      };
      assert.equal(Object.hasOwn(hooksJson, "state"), false);
      assert.equal(Object.hasOwn(hooksJson.hooks ?? {}, "state"), false);
      assert.ok(hooksJson.hooks?.Stop, "managed setup should preserve Stop coverage");

      const configToml = await readFile(join(codexDir, "config.toml"), "utf-8");
      assert.match(
        configToml,
        /^\[hooks\.state\."custom:\/hooks\.json:stop:0:0"\]$/m,
      );
      assert.match(configToml, /^trusted_hash = "sha256:user"$/m);
      assert.match(configToml, /^enabled = false$/m);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it("defaults to user scope in non-interactive runs when no scope is persisted", async () => {
    const wd = await mkdtemp(join(tmpdir(), "omx-setup-scope-"));
    try {
      const home = join(wd, "home");
      const existingAgents = "# keep my project agents instructions\n";
      await mkdir(home, { recursive: true });
      await writeFile(join(wd, "AGENTS.md"), existingAgents);
      const res = runOmx(wd, ["setup"], { HOME: home });
      if (shouldSkipForSpawnPermissions(res.error)) return;
      assert.equal(res.status, 0, res.stderr || res.stdout);
      assert.match(res.stdout, /Using setup scope: user/);
      assert.match(
        res.stdout,
        /User scope leaves project AGENTS\.md unchanged\./,
      );

      assert.equal(existsSync(join(home, ".codex", "prompts")), true);
      assert.equal(existsSync(join(home, ".codex", "skills")), true);
      assert.equal(existsSync(join(home, ".codex", "agents")), true);
      assert.equal(existsSync(join(home, ".codex", "hooks.json")), true);
      assert.equal(existsSync(join(home, ".codex", "AGENTS.md")), true);
      assert.equal(existsSync(join(wd, ".omx", "setup-scope.json")), true);
      const persistedScope = JSON.parse(
        await readFile(join(wd, ".omx", "setup-scope.json"), "utf-8"),
      ) as { scope: string };
      assert.equal(persistedScope.scope, "user");
      const agentsMd = await readFile(
        join(home, ".codex", "AGENTS.md"),
        "utf-8",
      );
      assert.match(agentsMd, /~\/\.codex\/skills/);
      const userConfigToml = await readFile(join(home, ".codex", "config.toml"), "utf-8");
      assert.doesNotMatch(userConfigToml, /^multi_agent\s*=/m);
      assert.doesNotMatch(userConfigToml, /^\[agents\]$/m);
      assert.doesNotMatch(userConfigToml, /^max_threads\s*=/m);
      assert.doesNotMatch(userConfigToml, /^max_depth\s*=/m);
      assert.equal(
        await readFile(join(wd, "AGENTS.md"), "utf-8"),
        existingAgents,
      );
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it("doctor does not warn about missing project AGENTS.md for user scope", async () => {
    const wd = await mkdtemp(join(tmpdir(), "omx-doctor-user-scope-"));
    try {
      const home = join(wd, "home");
      await mkdir(join(home, ".codex", "prompts"), { recursive: true });
      await mkdir(join(home, ".codex", "skills", "sample-skill"), {
        recursive: true,
      });
      await mkdir(join(home, ".codex", "agents"), { recursive: true });
      await mkdir(join(wd, ".omx", "state"), { recursive: true });
      await writeFile(
        join(wd, ".omx", "setup-scope.json"),
        JSON.stringify({ scope: "user" }),
      );
      const userAgentsPath = join(home, ".codex", "AGENTS.md");
      await writeFile(userAgentsPath, MINIMAL_OMX_AGENTS_CONTRACT);
      const userBaseline = serializeAgentsGuidanceRecord(
        MINIMAL_OMX_AGENTS_CONTRACT,
        "user",
      );
      assert.ok(userBaseline);
      const userRecordPath = agentsGuidanceRecordPath(userAgentsPath);
      await mkdir(dirname(userRecordPath), { recursive: true });
      await writeFile(userRecordPath, userBaseline);
      await writeFile(
        join(home, ".codex", "prompts", "executor.md"),
        "# executor\n",
      );
      await writeFile(
        join(home, ".codex", "skills", "sample-skill", "SKILL.md"),
        "# skill\n",
      );
      await writeFile(
        join(home, ".codex", "config.toml"),
        'omx_enabled = true\n[mcp_servers.omx_state]\ncommand = "node"\n',
      );

      const res = runOmx(wd, ["doctor"], {
        HOME: home,
        CODEX_HOME: join(home, ".codex"),
      });
      if (shouldSkipForSpawnPermissions(res.error)) return;
      assert.equal(res.status, 0, res.stderr || res.stdout);
      assert.match(
        res.stdout,
        /Resolved setup scope: user \(from \.omx\/setup-scope\.json\)/,
      );
      assert.match(
        res.stdout,
        /\[OK\] AGENTS\.md: found OMX contract in .*home\/\.codex\/AGENTS\.md/,
      );
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('migrates legacy "project-local" persisted scope to "project"', async () => {
    const wd = await mkdtemp(join(tmpdir(), "omx-setup-scope-"));
    try {
      const omxDir = join(wd, ".omx");
      const home = join(wd, "home");
      await mkdir(omxDir, { recursive: true });
      await mkdir(home, { recursive: true });
      // Write the legacy scope value
      await writeFile(
        join(omxDir, "setup-scope.json"),
        JSON.stringify({ scope: "project-local" }),
      );

      const res = runOmx(wd, ["setup", "--dry-run"], { HOME: home });
      if (shouldSkipForSpawnPermissions(res.error)) return;
      assert.equal(res.status, 0, res.stderr || res.stdout);
      // Should migrate and use "project"
      assert.match(res.stdout, /Using setup scope: project/);
      // Should log migration warning to stderr
      assert.match(
        res.stderr,
        /Migrating persisted setup scope "project-local"/,
      );
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it("skips overwriting existing AGENTS.md in non-interactive runs without --force", async () => {
    const wd = await mkdtemp(join(tmpdir(), "omx-setup-scope-"));
    try {
      const home = join(wd, "home");
      const existingAgents = "# custom agents instructions\n\nkeep this file\n";
      await mkdir(home, { recursive: true });
      await writeFile(join(wd, "AGENTS.md"), existingAgents);

      const res = runOmx(wd, ["setup", "--scope=project"], { HOME: home });
      if (shouldSkipForSpawnPermissions(res.error)) return;
      assert.equal(res.status, 0, res.stderr || res.stdout);
      const refreshed = await readFile(join(wd, "AGENTS.md"), "utf-8");
      assert.match(res.stdout, /Skipped AGENTS\.md overwrite/);
      assert.equal(refreshed, existingAgents);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it("still refreshes existing AGENTS.md with --force", async () => {
    const wd = await mkdtemp(join(tmpdir(), "omx-setup-scope-"));
    try {
      const home = join(wd, "home");
      await mkdir(home, { recursive: true });
      await writeFile(join(wd, "AGENTS.md"), "# old custom file\n");

      const res = runOmx(wd, ["setup", "--scope=project", "--force"], {
        HOME: home,
      });
      if (shouldSkipForSpawnPermissions(res.error)) return;
      assert.equal(res.status, 0, res.stderr || res.stdout);

      const overwritten = await readFile(join(wd, "AGENTS.md"), "utf-8");
      assert.match(overwritten, /^<!-- AUTONOMY DIRECTIVE — DO NOT REMOVE -->/);
      assert.match(
        overwritten,
        /# oh-my-codex - Intelligent Multi-Agent Orchestration/,
      );
      assert.doesNotMatch(overwritten, /# old custom file/);
      assert.match(
        res.stdout,
        /Force mode: enabled additional destructive maintenance/,
      );
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });
});

describe("omx setup merge policy CLI persistence", () => {
  it("persists explicit true and false per project root without changing the default when absent", async () => {
    const wd = await mkdtemp(join(tmpdir(), "omx-setup-merge-policy-"));
    const otherRoot = await mkdtemp(join(tmpdir(), "omx-setup-merge-policy-other-"));
    try {
      const home = join(wd, "home");
      await mkdir(home, { recursive: true });
      for (const [root, flag, expected] of [
        [wd, "--merge-agents", true],
        [otherRoot, "--no-merge-agents", false],
      ] as const) {
        const result = runOmx(root, ["setup", "--scope", "user", flag], { HOME: home });
        if (shouldSkipForSpawnPermissions(result.error)) return;
        assert.equal(result.status, 0, result.stderr || result.stdout);
        const persisted = JSON.parse(await readFile(join(root, ".omx", "setup-scope.json"), "utf-8")) as { mergeAgents?: boolean };
        assert.equal(persisted.mergeAgents, expected);
      }
      assert.notEqual(
        await readFile(join(wd, ".omx", "setup-scope.json"), "utf-8"),
        await readFile(join(otherRoot, ".omx", "setup-scope.json"), "utf-8"),
        "roots retain independent merge policy records",
      );
    } finally {
      await rm(wd, { recursive: true, force: true });
      await rm(otherRoot, { recursive: true, force: true });
    }
  });

  it("rejects conflicting merge selectors before setup creates state", async () => {
    const wd = await mkdtemp(join(tmpdir(), "omx-setup-merge-policy-conflict-"));
    try {
      const home = join(wd, "home");
      await mkdir(home, { recursive: true });
      const result = runOmx(wd, ["setup", "--scope", "project", "--merge-agents", "--no-merge-agents"], { HOME: home });
      if (shouldSkipForSpawnPermissions(result.error)) return;
      assert.notEqual(result.status, 0);
      assert.match(result.stderr || result.stdout, /Conflicting.*merge.*policy/i);
      assert.equal(existsSync(join(wd, ".omx", "setup-scope.json")), false);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });
});
